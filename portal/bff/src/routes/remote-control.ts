// Embedded MeshCentral & RustDesk Remote Control routes (ADR-0021 + 2026-12-11 operational defaults).
//
//   GET  /v1/admin/remote-control/config
//   PUT  /v1/admin/remote-control/config
//   GET  /v1/tenants/:tenantId/remote-control/policy
//   PUT  /v1/tenants/:tenantId/remote-control/policy
//   GET  /v1/tenants/:tenantId/remote-control/deploy-script
//   GET  /v1/tenants/:tenantId/remote-control/links
//   PUT  /v1/tenants/:tenantId/remote-control/devices/:deviceId/link
//   GET  /v1/tenants/:tenantId/remote-control/sessions
//   POST /v1/tenants/:tenantId/remote-control/devices/:deviceId/sessions
//   POST /v1/tenants/:tenantId/remote-control/sessions/:sessionId/end
//   POST /v1/tenants/:tenantId/remote-control/sessions/:sessionId/recording
//
// Security invariants (ADR-0021):
// - Separate permissions (`Endpoint.RemoteControl.Read`, `Connect`, `Admin`), never bundled into posture reads.
// - Off by default globally AND per tenant.
// - Unattended access is off by default per tenant and requires explicit client approval metadata.
// - Portal brokers short-lived AES-256-GCM login tokens; operators never hold standing MeshCentral credentials.
// - Every session launch, end/revocation, and recording archive is audited in `audit_events`.
// - Session recordings archive into the immutable Evidence Locker (6-year retention hold) with SHA-256 verification.
import {
  defaultRemoteControlConfig,
  defaultTenantRemoteControlPolicy,
  isRemoteControlCapability,
  isRemoteControlDeploymentMethod,
  isRemoteControlMode,
  isRemoteControlProvider,
  type DeviceRemoteControlLinkRecord,
  type LaunchedRemoteControlSession,
  type RemoteControlCapability,
  type RemoteControlConfigRecord,
  type RemoteControlDeploymentMethod,
  type RemoteControlMode,
  type RemoteControlProvider,
  type RemoteControlSessionRecord,
  type RemoteControlSessionStatus,
  type TenantRemoteControlPolicyRecord,
} from "@m365-assess/contracts/remote-control";
import type { SqliteRemoteControlRepository } from "@m365-assess/db";
import type { CredentialStore } from "../credentials/store.js";
import { sha256Hex, type EvidenceBlobStore } from "../domain/evidence/storage.js";
import {
  buildMeshAgentDeployScripts,
  buildMeshCentralEmbedUrl,
  buildRustDeskFallbackUrl,
  createMeshCentralLoginToken,
  normalizeHttpsUrl,
  validateMeshNodeId,
  validateRustDeskId,
} from "../domain/remote-control/meshcentral.js";
import { AppError, ErrorCodes } from "../errors.js";
import { requireTenantInScope, type Caller } from "../rbac/authorize.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";
import type { EvidenceStore } from "./evidence.js";

export const RC_CONFIG_PATH = "/v1/admin/remote-control/config";
export const RC_TENANT_POLICY_PATH = "/v1/tenants/:tenantId/remote-control/policy";
export const RC_TENANT_DEPLOY_SCRIPT_PATH = "/v1/tenants/:tenantId/remote-control/deploy-script";
export const RC_TENANT_LINKS_PATH = "/v1/tenants/:tenantId/remote-control/links";
export const RC_DEVICE_LINK_PATH = "/v1/tenants/:tenantId/remote-control/devices/:deviceId/link";
export const RC_TENANT_SESSIONS_PATH = "/v1/tenants/:tenantId/remote-control/sessions";
export const RC_DEVICE_LAUNCH_PATH = "/v1/tenants/:tenantId/remote-control/devices/:deviceId/sessions";
export const RC_SESSION_END_PATH = "/v1/tenants/:tenantId/remote-control/sessions/:sessionId/end";
export const RC_SESSION_RECORDING_PATH = "/v1/tenants/:tenantId/remote-control/sessions/:sessionId/recording";

export const REMOTE_CONTROL_PERMISSIONS = {
  read: "Endpoint.RemoteControl.Read",
  connect: "Endpoint.RemoteControl.Connect",
  admin: "CIPP.Admin.RemoteControl",
} as const;

const MAX_RECORDING_BYTES = 50 * 1024 * 1024; // 50 MB max session recording upload

/** Keystore namespace the MeshCentral login-token key may live in (T-0996: never a tenant or RMM secret). */
export const MESHCENTRAL_KEY_REF_NAMESPACE = "remote-control:meshcentral:";
export const DEFAULT_MESHCENTRAL_KEY_REF = `${MESHCENTRAL_KEY_REF_NAMESPACE}login-token-key`;

/**
 * Placeholder in `meshcentralUser` that selects a per-tenant MeshCentral broker account
 * (for example `portal-broker-{tenantId}`). Each account should hold rights only on that
 * client's device group, so a brokered login token cannot open another client's devices.
 */
export const MESH_USER_TENANT_PLACEHOLDER = "{tenantId}";

/** Resolves the MeshCentral account a login token is minted for, per tenant when configured. */
export function resolveMeshBrokerUser(meshcentralUser: string, tenantId: string): string {
  const template = meshcentralUser.trim() || "portal-broker";
  if (!template.includes(MESH_USER_TENANT_PLACEHOLDER)) return template;
  const tenantKey = tenantId.toLowerCase().replace(/[^a-z0-9._-]/g, "-");
  return template.split(MESH_USER_TENANT_PLACEHOLDER).join(tenantKey);
}

export function usesPerTenantMeshBroker(meshcentralUser: string): boolean {
  return meshcentralUser.includes(MESH_USER_TENANT_PLACEHOLDER);
}
const SHA256_RE = /^[0-9a-f]{64}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface RemoteControlDeviceLookup {
  getDeviceHostname(tenantId: string, deviceId: string): Promise<string | null>;
}

export interface RemoteControlRouteOptions {
  readonly repo: SqliteRemoteControlRepository;
  readonly devices?: RemoteControlDeviceLookup;
  readonly credentialStore?: CredentialStore;
  readonly evidenceStore?: EvidenceStore;
  readonly evidenceBlobs?: EvidenceBlobStore;
  readonly resolveCaller: (ctx: RequestContext) => Caller | undefined;
  readonly authorize?: (caller: Caller, permission: string) => void | Promise<void>;
  readonly now?: () => string;
}

function invalid(field: string, message: string): AppError {
  return new AppError(ErrorCodes.validationFailed, message, 400, [{ field, reason: "invalid" }]);
}

function requireCaller(options: RemoteControlRouteOptions, ctx: RequestContext): Caller {
  const caller = options.resolveCaller(ctx);
  if (!caller) throw new AppError("request.unauthenticated", "authentication required", 401);
  return caller;
}

async function authorize(
  options: RemoteControlRouteOptions,
  caller: Caller,
  permission: string,
): Promise<void> {
  if (options.authorize) {
    await options.authorize(caller, permission);
    return;
  }
  const perms = caller.permissions ?? [];
  if (!perms.includes(permission) && !perms.includes("*")) {
    throw new AppError(ErrorCodes.forbidden, `forbidden: missing ${permission}`, 403);
  }
}

function requireParam(ctx: RequestContext, name: string): string {
  const val = ctx.params[name];
  if (!val) throw invalid(name, `missing route parameter '${name}'`);
  return decodeURIComponent(val);
}

function bodyRecord(ctx: RequestContext): Record<string, unknown> {
  let body = ctx.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body) as unknown;
    } catch {
      throw invalid("body", "request body is not valid JSON");
    }
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw invalid("body", "request body must be a JSON object");
  }
  return body as Record<string, unknown>;
}

function optionalString(body: Record<string, unknown>, field: string, maxLen = 500): string | null {
  const v = body[field];
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || v.length > maxLen) {
    throw invalid(field, `${field} must be a string up to ${maxLen} characters`);
  }
  return v.trim() || null;
}

function mapConfig(row: ReturnType<SqliteRemoteControlRepository["getConfig"]>): RemoteControlConfigRecord {
  if (!row) return defaultRemoteControlConfig();
  return {
    ...row,
    provider: row.provider as RemoteControlProvider,
  };
}

function mapPolicy(
  tenantId: string,
  row: ReturnType<SqliteRemoteControlRepository["getTenantPolicy"]>,
): TenantRemoteControlPolicyRecord {
  if (!row) return defaultTenantRemoteControlPolicy(tenantId);
  return {
    ...row,
    providerOverride: (row.providerOverride as RemoteControlProvider | null) ?? null,
    deploymentMethod: row.deploymentMethod as RemoteControlDeploymentMethod,
  };
}

function mapSession(row: ReturnType<SqliteRemoteControlRepository["listSessions"]>[number]): RemoteControlSessionRecord {
  return {
    ...row,
    provider: row.provider as RemoteControlProvider,
    mode: row.mode as RemoteControlMode,
    capability: row.capability as RemoteControlCapability,
    status: row.status as RemoteControlSessionStatus,
  };
}

export function createRemoteControlRoutes(options: RemoteControlRouteOptions): Route[] {
  const now = options.now ?? (() => new Date().toISOString());

  async function resolveLoginTokenKey(secretRef: string | null): Promise<string | null> {
    if (!secretRef) return null;
    if (options.credentialStore && secretRef.startsWith(MESHCENTRAL_KEY_REF_NAMESPACE)) {
      const fromStore = await options.credentialStore.readSecret(secretRef);
      if (fromStore) return fromStore;
    }
    return process.env["MESHCENTRAL_LOGIN_TOKEN_KEY"]?.trim() || null;
  }

  return [
    {
      method: "GET",
      path: RC_CONFIG_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, REMOTE_CONTROL_PERMISSIONS.read);
        return { status: 200, body: mapConfig(options.repo.getConfig()) };
      },
    },
    {
      method: "PUT",
      path: RC_CONFIG_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, REMOTE_CONTROL_PERMISSIONS.admin);
        const body = bodyRecord(ctx);
        const existing = mapConfig(options.repo.getConfig());

        const enabled = typeof body["enabled"] === "boolean" ? body["enabled"] : existing.enabled;
        const providerRaw = body["provider"] ?? existing.provider;
        if (!isRemoteControlProvider(providerRaw)) {
          throw invalid("provider", "provider must be 'meshcentral' or 'rustdesk'");
        }

        let meshcentralUrl =
          body["meshcentralUrl"] !== undefined
            ? optionalString(body, "meshcentralUrl", 500)
            : existing.meshcentralUrl;
        if (meshcentralUrl) {
          try {
            meshcentralUrl = normalizeHttpsUrl(meshcentralUrl);
          } catch (err) {
            throw invalid("meshcentralUrl", err instanceof Error ? err.message : "Invalid https:// URL");
          }
        }

        let rustdeskServerUrl =
          body["rustdeskServerUrl"] !== undefined
            ? optionalString(body, "rustdeskServerUrl", 500)
            : existing.rustdeskServerUrl;
        if (rustdeskServerUrl) {
          try {
            rustdeskServerUrl = normalizeHttpsUrl(rustdeskServerUrl);
          } catch (err) {
            throw invalid("rustdeskServerUrl", err instanceof Error ? err.message : "Invalid https:// URL");
          }
        }

        const meshcentralDomain =
          body["meshcentralDomain"] !== undefined
            ? optionalString(body, "meshcentralDomain", 120) ?? ""
            : existing.meshcentralDomain;

        const meshcentralLoginTokenKeyRef =
          body["meshcentralLoginTokenKeyRef"] !== undefined
            ? optionalString(body, "meshcentralLoginTokenKeyRef", 200)
            : existing.meshcentralLoginTokenKeyRef;
        // T-0996: the key reference may not name another keystore entry (a tenant app secret
        // or an RMM credential); only the remote-control namespace is accepted.
        if (
          body["meshcentralLoginTokenKeyRef"] !== undefined &&
          meshcentralLoginTokenKeyRef !== null &&
          !meshcentralLoginTokenKeyRef.startsWith(MESHCENTRAL_KEY_REF_NAMESPACE)
        ) {
          throw invalid(
            "meshcentralLoginTokenKeyRef",
            `meshcentralLoginTokenKeyRef must start with '${MESHCENTRAL_KEY_REF_NAMESPACE}'`,
          );
        }

        // If caller supplies a raw loginTokenKeySecret once during setup, store it in OS credential store
        // and never persist plaintext in SQLite.
        const inlineSecret = optionalString(body, "loginTokenKeySecret", 512);
        let finalKeyRef = meshcentralLoginTokenKeyRef;
        if (inlineSecret && options.credentialStore) {
          finalKeyRef = finalKeyRef ?? DEFAULT_MESHCENTRAL_KEY_REF;
          await options.credentialStore.writeSecret(finalKeyRef, inlineSecret);
        }

        const meshcentralUser =
          body["meshcentralUser"] !== undefined
            ? optionalString(body, "meshcentralUser", 120) ?? "portal-broker"
            : existing.meshcentralUser;

        const rawTtl = body["tokenTtlSeconds"] ?? existing.tokenTtlSeconds;
        const tokenTtlSeconds = Number(rawTtl);
        if (!Number.isInteger(tokenTtlSeconds) || tokenTtlSeconds < 30 || tokenTtlSeconds > 900) {
          throw invalid("tokenTtlSeconds", "tokenTtlSeconds must be an integer between 30 and 900 seconds");
        }

        const defaultRecordSessions =
          typeof body["defaultRecordSessions"] === "boolean"
            ? body["defaultRecordSessions"]
            : existing.defaultRecordSessions;

        if (enabled && providerRaw === "meshcentral" && !meshcentralUrl) {
          throw invalid("meshcentralUrl", "meshcentralUrl (https://) is required when enabling MeshCentral");
        }

        const saved = options.repo.upsertConfig({
          enabled,
          provider: providerRaw,
          meshcentralUrl,
          meshcentralDomain,
          meshcentralLoginTokenKeyRef: finalKeyRef,
          meshcentralUser,
          rustdeskServerUrl,
          tokenTtlSeconds,
          defaultRecordSessions,
          updatedBy: caller.userId ?? "system",
          updatedAt: now(),
        });
        return { status: 200, body: mapConfig(saved) };
      },
    },
    {
      method: "GET",
      path: RC_TENANT_POLICY_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, REMOTE_CONTROL_PERMISSIONS.read);
        const tenantId = requireParam(ctx, "tenantId");
        requireTenantInScope(caller, tenantId);
        return {
          status: 200,
          body: mapPolicy(tenantId, options.repo.getTenantPolicy(tenantId)),
        };
      },
    },
    {
      method: "PUT",
      path: RC_TENANT_POLICY_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, REMOTE_CONTROL_PERMISSIONS.admin);
        const tenantId = requireParam(ctx, "tenantId");
        requireTenantInScope(caller, tenantId);
        const body = bodyRecord(ctx);
        const existing = mapPolicy(tenantId, options.repo.getTenantPolicy(tenantId));

        const enabled = typeof body["enabled"] === "boolean" ? body["enabled"] : existing.enabled;
        let providerOverride: RemoteControlProvider | null = existing.providerOverride;
        if (body["providerOverride"] !== undefined) {
          if (body["providerOverride"] === null || body["providerOverride"] === "") {
            providerOverride = null;
          } else if (isRemoteControlProvider(body["providerOverride"])) {
            providerOverride = body["providerOverride"];
          } else {
            throw invalid("providerOverride", "providerOverride must be 'meshcentral', 'rustdesk', or null");
          }
        }

        const meshGroupId =
          body["meshGroupId"] !== undefined ? optionalString(body, "meshGroupId", 160) : existing.meshGroupId;
        const meshGroupName =
          body["meshGroupName"] !== undefined ? optionalString(body, "meshGroupName", 200) : existing.meshGroupName;
        // T-0996: one MeshCentral device group belongs to exactly one client tenant.
        if (meshGroupId && meshGroupId !== existing.meshGroupId) {
          const claimed = options.repo
            .listTenantPolicies()
            .some((p) => p.tenantId !== tenantId && p.meshGroupId === meshGroupId);
          if (claimed) {
            throw new AppError(
              ErrorCodes.forbidden,
              "meshGroupId is already assigned to another client tenant",
              403,
              [{ field: "meshGroupId", reason: "assigned_to_other_tenant" }],
            );
          }
        }
        const allowAttended =
          typeof body["allowAttended"] === "boolean" ? body["allowAttended"] : existing.allowAttended;
        const allowUnattended =
          typeof body["allowUnattended"] === "boolean" ? body["allowUnattended"] : existing.allowUnattended;
        const unattendedApprovedBy =
          body["unattendedApprovedBy"] !== undefined
            ? optionalString(body, "unattendedApprovedBy", 200)
            : existing.unattendedApprovedBy;
        const unattendedApprovedAt =
          body["unattendedApprovedAt"] !== undefined
            ? optionalString(body, "unattendedApprovedAt", 40)
            : existing.unattendedApprovedAt;

        if (unattendedApprovedAt !== null && !ISO_DATE_RE.test(unattendedApprovedAt)) {
          throw invalid("unattendedApprovedAt", "unattendedApprovedAt must be YYYY-MM-DD");
        }
        if (allowUnattended && (!unattendedApprovedBy || !unattendedApprovedAt)) {
          throw invalid(
            "unattendedApprovedBy",
            "unattendedApprovedBy and unattendedApprovedAt (YYYY-MM-DD) are required to enable per-client unattended access",
          );
        }

        const recordSessions =
          typeof body["recordSessions"] === "boolean" ? body["recordSessions"] : existing.recordSessions;
        const requireReason =
          typeof body["requireReason"] === "boolean" ? body["requireReason"] : existing.requireReason;

        const deploymentMethodRaw = body["deploymentMethod"] ?? existing.deploymentMethod;
        if (!isRemoteControlDeploymentMethod(deploymentMethodRaw)) {
          throw invalid("deploymentMethod", "deploymentMethod must be 'intune', 'rmm', or 'manual'");
        }

        const saved = options.repo.upsertTenantPolicy({
          tenantId,
          enabled,
          providerOverride,
          meshGroupId,
          meshGroupName,
          allowAttended,
          allowUnattended,
          unattendedApprovedBy: allowUnattended ? unattendedApprovedBy : null,
          unattendedApprovedAt: allowUnattended ? unattendedApprovedAt : null,
          recordSessions,
          requireReason,
          deploymentMethod: deploymentMethodRaw,
          updatedBy: caller.userId ?? "system",
          updatedAt: now(),
        });
        return { status: 200, body: mapPolicy(tenantId, saved) };
      },
    },
    {
      method: "GET",
      path: RC_TENANT_DEPLOY_SCRIPT_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, REMOTE_CONTROL_PERMISSIONS.read);
        const tenantId = requireParam(ctx, "tenantId");
        requireTenantInScope(caller, tenantId);
        const config = mapConfig(options.repo.getConfig());
        const policy = mapPolicy(tenantId, options.repo.getTenantPolicy(tenantId));
        return {
          status: 200,
          body: buildMeshAgentDeployScripts({
            tenantId,
            deploymentMethod: policy.deploymentMethod,
            meshcentralUrl: config.meshcentralUrl,
            meshGroupId: policy.meshGroupId,
          }),
        };
      },
    },
    {
      method: "GET",
      path: RC_TENANT_LINKS_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, REMOTE_CONTROL_PERMISSIONS.read);
        const tenantId = requireParam(ctx, "tenantId");
        requireTenantInScope(caller, tenantId);
        const items: DeviceRemoteControlLinkRecord[] = options.repo.listDeviceLinks(tenantId);
        return { status: 200, body: { items } };
      },
    },
    {
      method: "PUT",
      path: RC_DEVICE_LINK_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, REMOTE_CONTROL_PERMISSIONS.admin);
        const tenantId = requireParam(ctx, "tenantId");
        const deviceId = requireParam(ctx, "deviceId");
        requireTenantInScope(caller, tenantId);
        const body = bodyRecord(ctx);

        let meshNodeId = optionalString(body, "meshNodeId", 160);
        if (meshNodeId) {
          try {
            meshNodeId = validateMeshNodeId(meshNodeId);
          } catch (err) {
            throw invalid("meshNodeId", err instanceof Error ? err.message : "Invalid meshNodeId");
          }
        }
        let rustdeskId = optionalString(body, "rustdeskId", 64);
        if (rustdeskId) {
          try {
            rustdeskId = validateRustDeskId(rustdeskId);
          } catch (err) {
            throw invalid("rustdeskId", err instanceof Error ? err.message : "Invalid rustdeskId");
          }
        }
        if (!meshNodeId && !rustdeskId) {
          throw invalid("meshNodeId", "Provide at least one of meshNodeId or rustdeskId");
        }

        const policy = mapPolicy(tenantId, options.repo.getTenantPolicy(tenantId));
        const meshGroupId = optionalString(body, "meshGroupId", 160) ?? policy.meshGroupId;
        if (policy.meshGroupId && meshGroupId && meshGroupId !== policy.meshGroupId) {
          throw new AppError(
            ErrorCodes.forbidden,
            "meshGroupId does not match this tenant's isolated MeshCentral device group",
            403,
          );
        }
        if (meshNodeId) {
          // T-0996 / PLAN-C-03: a MeshCentral node link needs the tenant's isolated device
          // group, and a node can belong to only one client device.
          if (!policy.meshGroupId) {
            throw invalid(
              "meshGroupId",
              "Set this tenant's isolated MeshCentral device group (meshGroupId) in the remote-control policy before linking MeshCentral nodes",
            );
          }
          const claimedElsewhere = options.repo
            .findDeviceLinksByMeshNodeId(meshNodeId)
            .some((l) => l.tenantId !== tenantId || l.deviceId !== deviceId);
          if (claimedElsewhere) {
            throw new AppError(
              ErrorCodes.forbidden,
              "This MeshCentral node is already linked to another device",
              403,
              [{ field: "meshNodeId", reason: "linked_elsewhere" }],
            );
          }
        }

        const saved = options.repo.upsertDeviceLink({
          tenantId,
          deviceId,
          meshNodeId,
          meshGroupId,
          rustdeskId,
          meshAgentVersion: optionalString(body, "meshAgentVersion", 60),
          online: typeof body["online"] === "boolean" ? body["online"] : true,
          lastSeenAt: optionalString(body, "lastSeenAt", 60) ?? now(),
          updatedBy: caller.userId ?? "system",
          updatedAt: now(),
        });
        return { status: 200, body: saved };
      },
    },
    {
      method: "GET",
      path: RC_TENANT_SESSIONS_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, REMOTE_CONTROL_PERMISSIONS.read);
        const tenantId = requireParam(ctx, "tenantId");
        requireTenantInScope(caller, tenantId);
        const deviceId = ctx.query?.get("deviceId")?.trim() || undefined;
        const limitRaw = ctx.query?.get("limit");
        const limit = limitRaw ? Number(limitRaw) : undefined;
        const items = options.repo
          .listSessions(tenantId, {
            ...(deviceId ? { deviceId } : {}),
            ...(limit && Number.isFinite(limit) ? { limit } : {}),
          })
          .map(mapSession);
        return { status: 200, body: { items } };
      },
    },
    {
      method: "POST",
      path: RC_DEVICE_LAUNCH_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, REMOTE_CONTROL_PERMISSIONS.connect);
        const tenantId = requireParam(ctx, "tenantId");
        const deviceId = requireParam(ctx, "deviceId");
        requireTenantInScope(caller, tenantId);

        const config = mapConfig(options.repo.getConfig());
        if (!config.enabled) {
          throw new AppError(
            ErrorCodes.forbidden,
            "Remote control is disabled globally. Enable it in portal remote-control settings first.",
            403,
          );
        }

        const policy = mapPolicy(tenantId, options.repo.getTenantPolicy(tenantId));
        if (!policy.enabled) {
          throw new AppError(
            ErrorCodes.forbidden,
            "Remote control is disabled for this client tenant (off by default per ADR-0021).",
            403,
          );
        }

        const body = bodyRecord(ctx);
        const modeRaw = body["mode"] ?? "attended";
        if (!isRemoteControlMode(modeRaw)) {
          throw invalid("mode", "mode must be 'attended' or 'unattended'");
        }
        if (modeRaw === "attended" && !policy.allowAttended) {
          throw new AppError(ErrorCodes.forbidden, "Attended remote sessions are disabled for this tenant", 403);
        }
        if (modeRaw === "unattended") {
          if (!policy.allowUnattended || !policy.unattendedApprovedBy) {
            throw new AppError(
              ErrorCodes.forbidden,
              "Unattended access is not opted-in for this client. Record client approval in tenant remote-control policy first.",
              403,
            );
          }
        }

        const capRaw = body["capability"] ?? "desktop";
        if (!isRemoteControlCapability(capRaw)) {
          throw invalid("capability", "capability must be 'desktop', 'terminal', or 'files'");
        }

        const reason = optionalString(body, "reason", 500) ?? "";
        if (policy.requireReason && reason.length === 0) {
          throw invalid("reason", "reason (ticket number or justification) is required before launching a remote session");
        }

        const providerRaw = body["provider"] ?? policy.providerOverride ?? config.provider;
        if (!isRemoteControlProvider(providerRaw)) {
          throw invalid("provider", "provider must be 'meshcentral' or 'rustdesk'");
        }

        const link = options.repo.getDeviceLink(tenantId, deviceId);
        if (!link) {
          throw new AppError(
            ErrorCodes.notFound,
            "Device is not linked to a MeshCentral node or RustDesk ID. Link the device first.",
            404,
          );
        }
        if (policy.meshGroupId && link.meshGroupId && link.meshGroupId !== policy.meshGroupId) {
          throw new AppError(
            ErrorCodes.forbidden,
            "Device MeshCentral group does not match this tenant's isolated device group",
            403,
          );
        }
        let meshBrokerUser: string | null = null;
        if (providerRaw === "meshcentral") {
          // T-0996 / PLAN-C-03: server-side scoping for the brokered MeshCentral login.
          // Fail closed unless the device sits in this tenant's own device group and the
          // node is not claimed by any other tenant's device.
          if (!policy.meshGroupId || link.meshGroupId !== policy.meshGroupId) {
            throw new AppError(
              ErrorCodes.forbidden,
              "MeshCentral sessions require the device to be linked inside this tenant's isolated device group",
              403,
            );
          }
          if (
            link.meshNodeId &&
            options.repo
              .findDeviceLinksByMeshNodeId(link.meshNodeId)
              .some((l) => l.tenantId !== tenantId || l.deviceId !== deviceId)
          ) {
            throw new AppError(
              ErrorCodes.forbidden,
              "This MeshCentral node is linked to more than one device; resolve the duplicate link first",
              403,
            );
          }
          // A shared broker account can open every client's devices once signed in, so it is
          // only allowed while a single client tenant has remote control enabled. Otherwise a
          // per-tenant broker account (`meshcentralUser` containing {tenantId}) is required.
          if (!usesPerTenantMeshBroker(config.meshcentralUser)) {
            const otherEnabled = options.repo
              .listTenantPolicies()
              .some((p) => p.tenantId !== tenantId && p.enabled);
            if (otherEnabled) {
              throw new AppError(
                ErrorCodes.forbidden,
                `Remote control is enabled for more than one client, so the shared MeshCentral broker account cannot isolate them. Configure per-client broker accounts by setting meshcentralUser to include ${MESH_USER_TENANT_PLACEHOLDER}.`,
                403,
                [{ field: "meshcentralUser", reason: "per_tenant_broker_required" }],
              );
            }
          }
          meshBrokerUser = resolveMeshBrokerUser(config.meshcentralUser, tenantId);
        }

        const startedAt = now();
        const expiresAt = new Date(Date.parse(startedAt) + config.tokenTtlSeconds * 1000).toISOString();
        let launchUrl: string;
        let embeddable = false;

        if (providerRaw === "meshcentral") {
          if (!config.meshcentralUrl) {
            throw invalid("meshcentralUrl", "MeshCentral server URL is not configured");
          }
          if (!link.meshNodeId) {
            throw invalid("meshNodeId", "Device does not have a linked MeshCentral node ID");
          }
          const keyMaterial = await resolveLoginTokenKey(config.meshcentralLoginTokenKeyRef);
          if (!keyMaterial) {
            throw new AppError(
              "remote_control.missing_key",
              "MeshCentral loginTokenKey is not configured in the portal credential store",
              503,
            );
          }
          const token = createMeshCentralLoginToken({
            keyMaterial,
            meshUser: meshBrokerUser ?? resolveMeshBrokerUser(config.meshcentralUser, tenantId),
            meshDomain: config.meshcentralDomain,
            nowEpochSeconds: Math.floor(Date.parse(startedAt) / 1000),
          });
          launchUrl = buildMeshCentralEmbedUrl({
            meshcentralUrl: config.meshcentralUrl,
            token,
            meshNodeId: link.meshNodeId,
            capability: capRaw,
            mode: modeRaw,
          });
          embeddable = true;
        } else {
          if (!link.rustdeskId) {
            throw invalid("rustdeskId", "Device does not have a linked RustDesk ID");
          }
          launchUrl = buildRustDeskFallbackUrl(link.rustdeskId);
          embeddable = false;
        }

        const hostname =
          (options.devices ? await options.devices.getDeviceHostname(tenantId, deviceId) : null) ??
          optionalString(body, "hostname", 200) ??
          deviceId;

        const session = mapSession(
          options.repo.createSession({
            tenantId,
            deviceId,
            hostname,
            provider: providerRaw,
            meshNodeId: link.meshNodeId,
            rustdeskId: link.rustdeskId,
            mode: modeRaw,
            capability: capRaw,
            reason,
            operatorUserId: caller.userId ?? "system",
            recordingExpected: policy.recordSessions,
            startedAt,
          }),
        );

        const payload: LaunchedRemoteControlSession = {
          session,
          launchUrl,
          embeddable,
          expiresAt,
          consentRequired: modeRaw === "attended",
        };
        return { status: 201, body: payload, headers: { "Cache-Control": "no-store" } };
      },
    },
    {
      method: "POST",
      path: RC_SESSION_END_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, REMOTE_CONTROL_PERMISSIONS.connect);
        const tenantId = requireParam(ctx, "tenantId");
        const sessionId = requireParam(ctx, "sessionId");
        requireTenantInScope(caller, tenantId);

        const body = ctx.body ? bodyRecord(ctx) : {};
        const statusRaw = body["status"] ?? "ended";
        if (statusRaw !== "ended" && statusRaw !== "revoked" && statusRaw !== "failed") {
          throw invalid("status", "status must be 'ended', 'revoked', or 'failed'");
        }

        const updated = options.repo.endSession({
          tenantId,
          sessionId,
          status: statusRaw,
          actor: caller.userId ?? "system",
          endedAt: now(),
        });
        if (!updated) {
          throw new AppError(ErrorCodes.notFound, `remote session '${sessionId}' not found`, 404);
        }
        return { status: 200, body: { session: mapSession(updated) } };
      },
    },
    {
      method: "POST",
      path: RC_SESSION_RECORDING_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, REMOTE_CONTROL_PERMISSIONS.connect);
        const tenantId = requireParam(ctx, "tenantId");
        const sessionId = requireParam(ctx, "sessionId");
        requireTenantInScope(caller, tenantId);

        const session = options.repo.getSession(tenantId, sessionId);
        if (!session) {
          throw new AppError(ErrorCodes.notFound, `remote session '${sessionId}' not found`, 404);
        }
        if (!options.evidenceStore || !options.evidenceBlobs) {
          throw new AppError("server.not_implemented", "Evidence Locker is not configured for recording archival", 501);
        }

        const body = bodyRecord(ctx);
        const filenameRaw = optionalString(body, "filename", 200);
        if (!filenameRaw) throw invalid("filename", "filename is required (e.g. session.mcrec or session.webm)");
        const safeFilename = filenameRaw.replace(/[/\\]/g, "_");
        const mediaType = optionalString(body, "mediaType", 120) ?? "application/octet-stream";
        const contentBase64 = typeof body["contentBase64"] === "string" ? body["contentBase64"].trim() : "";
        if (!contentBase64) throw invalid("contentBase64", "contentBase64 is required");

        const bytes = Buffer.from(contentBase64, "base64");
        if (bytes.byteLength === 0 || bytes.byteLength > MAX_RECORDING_BYTES) {
          throw invalid("contentBase64", `recording size must be between 1 byte and ${MAX_RECORDING_BYTES} bytes`);
        }

        const computedSha = sha256Hex(bytes);
        const expectedSha = optionalString(body, "expectedSha256", 64)?.toLowerCase() ?? null;
        if (expectedSha) {
          if (!SHA256_RE.test(expectedSha)) {
            throw invalid("expectedSha256", "expectedSha256 must be a 64-character lowercase hex digest");
          }
          if (expectedSha !== computedSha) {
            throw invalid("expectedSha256", "SHA-256 digest mismatch for session recording");
          }
        }

        const durationRaw = body["durationSeconds"];
        const durationSeconds =
          durationRaw === undefined || durationRaw === null
            ? null
            : Number.isInteger(Number(durationRaw)) && Number(durationRaw) >= 0
              ? Number(durationRaw)
              : (() => {
                  throw invalid("durationSeconds", "durationSeconds must be a non-negative integer");
                })();

        const stored = await options.evidenceBlobs.putBlob(tenantId, bytes);
        const artifact = await options.evidenceStore.createArtifact({
          tenantId,
          filename: safeFilename,
          title: `Remote Session Recording — ${session.hostname} (${session.mode} ${session.capability})`,
          description: `Session ${session.id} by ${session.operatorUserId} (${session.provider}). Reason: ${session.reason || "N/A"}.`,
          sha256: stored.sha256,
          mediaType,
          sizeBytes: stored.sizeBytes,
          source: "manual-upload",
          sourceRef: session.id,
          collectedAt: now(),
          collectedBy: caller.userId ?? "system",
          storageRef: stored.storageRef,
          links: [
            {
              frameworkId: "cmmc",
              controlId: "3.7.5",
              checkId: "REMOTE-SESSION-AUDIT",
              findingId: session.id,
            },
          ],
        });

        const updated = options.repo.attachSessionRecording({
          tenantId,
          sessionId,
          recordingArtifactId: artifact.id,
          recordingFilename: safeFilename,
          recordingSha256: stored.sha256,
          recordingDurationSeconds: durationSeconds,
          actor: caller.userId ?? "system",
          timestamp: now(),
        })!;

        return {
          status: 201,
          body: {
            session: mapSession(updated),
            artifactId: artifact.id,
            sha256: stored.sha256,
            sizeBytes: stored.sizeBytes,
          },
        };
      },
    },
  ];
}

const errorResponse = { content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };
const tenantParam = { name: "tenantId", in: "path", required: true, schema: { type: "string" } };
const deviceParam = { name: "deviceId", in: "path", required: true, schema: { type: "string" } };
const sessionParam = { name: "sessionId", in: "path", required: true, schema: { type: "string" } };

/** OpenAPI fragment; permission registry derives route permissions directly from this. */
export const REMOTE_CONTROL_OPENAPI = {
  "/admin/remote-control/config": {
    get: {
      tags: ["Remote Control"],
      operationId: "getRemoteControlConfig",
      summary: "Get global self-hosted MeshCentral / RustDesk remote-control configuration (secret refs only).",
      permission: REMOTE_CONTROL_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      responses: { "200": { description: "Global remote-control configuration." }, "403": { description: "Forbidden.", ...errorResponse } },
    },
    put: {
      tags: ["Remote Control"],
      operationId: "putRemoteControlConfig",
      summary: "Update global self-hosted MeshCentral / RustDesk remote-control configuration.",
      permission: REMOTE_CONTROL_PERMISSIONS.admin,
      security: [{ bearerAuth: [] }],
      responses: { "200": { description: "Updated remote-control configuration." }, "400": { description: "Validation failed.", ...errorResponse } },
    },
  },
  "/tenants/{tenantId}/remote-control/policy": {
    get: {
      tags: ["Remote Control"],
      operationId: "getTenantRemoteControlPolicy",
      summary: "Get per-client remote-control opt-in policy (attended/unattended, recording, MeshAgent deploy method).",
      permission: REMOTE_CONTROL_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Tenant remote-control policy." }, "403": { description: "Forbidden.", ...errorResponse } },
    },
    put: {
      tags: ["Remote Control"],
      operationId: "putTenantRemoteControlPolicy",
      summary: "Configure per-client remote-control opt-in policy and unattended access client approval.",
      permission: REMOTE_CONTROL_PERMISSIONS.admin,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Updated tenant policy." }, "400": { description: "Validation failed.", ...errorResponse } },
    },
  },
  "/tenants/{tenantId}/remote-control/deploy-script": {
    get: {
      tags: ["Remote Control"],
      operationId: "getTenantMeshAgentDeployScript",
      summary: "Generate tenant-scoped MeshAgent Intune / RMM deployment and detection scripts.",
      permission: REMOTE_CONTROL_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Deployment scripts." }, "403": { description: "Forbidden.", ...errorResponse } },
    },
  },
  "/tenants/{tenantId}/remote-control/links": {
    get: {
      tags: ["Remote Control"],
      operationId: "listTenantRemoteControlLinks",
      summary: "List FleetDevice to MeshCentral node / RustDesk ID links for a tenant.",
      permission: REMOTE_CONTROL_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Device remote-control links." } },
    },
  },
  "/tenants/{tenantId}/remote-control/devices/{deviceId}/link": {
    put: {
      tags: ["Remote Control"],
      operationId: "putDeviceRemoteControlLink",
      summary: "Link a FleetDevice to its tenant-isolated MeshCentral node ID and/or RustDesk ID.",
      permission: REMOTE_CONTROL_PERMISSIONS.admin,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, deviceParam],
      responses: { "200": { description: "Saved device link." }, "400": { description: "Invalid ID.", ...errorResponse }, "403": { description: "Cross-tenant meshGroupId rejected.", ...errorResponse } },
    },
  },
  "/tenants/{tenantId}/remote-control/sessions": {
    get: {
      tags: ["Remote Control"],
      operationId: "listTenantRemoteControlSessions",
      summary: "List audited remote-control sessions and Evidence Locker recording links for a tenant.",
      permission: REMOTE_CONTROL_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Audited remote-control sessions." } },
    },
  },
  "/tenants/{tenantId}/remote-control/devices/{deviceId}/sessions": {
    post: {
      tags: ["Remote Control"],
      operationId: "launchRemoteControlSession",
      summary: "Launch an audited, brokered MeshCentral embedded session (or RustDesk fallback link) for a device.",
      permission: REMOTE_CONTROL_PERMISSIONS.connect,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, deviceParam],
      responses: {
        "201": { description: "Brokered session launch URL and audit record." },
        "400": { description: "Validation failed.", ...errorResponse },
        "403": { description: "Disabled or unattended access not approved.", ...errorResponse },
        "404": { description: "Device not linked.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/remote-control/sessions/{sessionId}/end": {
    post: {
      tags: ["Remote Control"],
      operationId: "endRemoteControlSession",
      summary: "Mark an active remote-control session ended or revoked.",
      permission: REMOTE_CONTROL_PERMISSIONS.connect,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, sessionParam],
      responses: { "200": { description: "Updated session." }, "404": { description: "Session not found.", ...errorResponse } },
    },
  },
  "/tenants/{tenantId}/remote-control/sessions/{sessionId}/recording": {
    post: {
      tags: ["Remote Control"],
      operationId: "archiveRemoteControlSessionRecording",
      summary: "Archive a remote-control session recording into the immutable Evidence Locker with SHA-256 verification.",
      permission: REMOTE_CONTROL_PERMISSIONS.connect,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, sessionParam],
      responses: { "201": { description: "Recording archived in Evidence Locker." }, "400": { description: "Validation or SHA-256 mismatch.", ...errorResponse }, "404": { description: "Session not found.", ...errorResponse } },
    },
  },
} as const;
