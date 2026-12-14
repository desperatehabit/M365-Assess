// Unified Multi-Surface Fleet Devices, RMM/Network Integrations & First-Party Agent Routes
// (Phases 6/7/8 — EPIC-044, EPIC-045, EPIC-047, EPIC-048).
import { createHash, randomUUID } from "node:crypto";
import {
  isAgentRole,
  isDeviceFactKind,
  isDeviceFactStatus,
  isDeviceKind,
  isDevicePlatform,
  isDeviceSourceKind,
  isRmmMapRole,
  isRmmVendor,
  isSourceAssignmentRole,
  type AgentCheckinResponse,
  type AgentEnrolResponse,
  type AgentEnrolmentTokenRecord,
  type AgentRecord,
  type CreatedAgentEnrolmentToken,
  type DeviceFactRecord,
  type DeviceKind,
  type DevicePlatform,
  type DeviceSourceKind,
  type FleetDeviceView,
  type RmmClientMapRecord,
  type RmmConnectionRecord,
  type TenantSourceAssignmentRecord,
} from "@m365-assess/contracts/fleet-devices";
import type { EvidenceLinkInput } from "@m365-assess/contracts/evidence";
import type { SqliteFleetDevicesRepository } from "@m365-assess/db";
import type { CredentialStore } from "../credentials/store.js";
import type { EvidenceBlobStore } from "../domain/evidence/storage.js";
import type { EvidenceStore } from "./evidence.js";
import {
  createDefaultAdapterRegistry,
  type FleetAdapterRegistry,
} from "../domain/fleet-devices/adapters.js";
import {
  generateAgentSecret,
  generateEnrolmentToken,
  hashAgentCredential,
  verifyHashConstantTime,
} from "../domain/fleet-devices/agent-auth.js";
import { reconcileTenantDevices } from "../domain/fleet-devices/reconciliation.js";
import { AppError, ErrorCodes } from "../errors.js";
import { requireTenantInScope, type Caller } from "../rbac/authorize.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";

export const RMM_CONNECTIONS_PATH = "/v1/integrations/rmm/connections";
export const RMM_CONNECTION_ITEM_PATH = "/v1/integrations/rmm/connections/:connectionId";
export const RMM_CONNECTION_TEST_PATH = "/v1/integrations/rmm/connections/:connectionId/test";
export const RMM_CONNECTION_SYNC_PATH = "/v1/integrations/rmm/connections/:connectionId/sync";
export const RMM_CONNECTION_CLIENT_MAP_PATH = "/v1/integrations/rmm/connections/:connectionId/client-map";
export const RMM_CONNECTION_SCRIPTS_PATH = "/v1/integrations/rmm/connections/:connectionId/scripts";
export const RMM_CONNECTION_SCRIPTS_SYNC_PATH = "/v1/integrations/rmm/connections/:connectionId/scripts/sync";
export const RMM_CONNECTION_SCRIPT_ITEM_PATH = "/v1/integrations/rmm/connections/:connectionId/scripts/:scriptId";

export const FLEET_DEVICES_RECONCILIATION_PATH = "/v1/tenants/:tenantId/fleet-devices/reconciliation";
export const FLEET_DEVICES_PATH = "/v1/tenants/:tenantId/fleet-devices";
export const FLEET_DEVICE_ITEM_PATH = "/v1/tenants/:tenantId/fleet-devices/:deviceId";
export const FLEET_DEVICE_FACTS_PATH = "/v1/tenants/:tenantId/fleet-devices/:deviceId/facts";
export const FLEET_DEVICE_RMM_DISPATCH_PATH = "/v1/tenants/:tenantId/fleet-devices/:deviceId/rmm-dispatch";
export const FLEET_DEVICE_RMM_DISPATCHES_PATH = "/v1/tenants/:tenantId/fleet-devices/:deviceId/rmm-dispatches";
export const TENANT_SOURCE_ASSIGNMENTS_PATH = "/v1/tenants/:tenantId/source-assignments";

export const TENANT_AGENTS_PATH = "/v1/tenants/:tenantId/agents";
export const TENANT_AGENT_TOKENS_PATH = "/v1/tenants/:tenantId/agents/enrolment-tokens";
export const TENANT_AGENT_REVOKE_PATH = "/v1/tenants/:tenantId/agents/:agentId/revoke";
export const TENANT_AGENT_ROLE_PATH = "/v1/tenants/:tenantId/agents/:agentId/role";

export const AGENT_ENROL_PATH = "/v1/agent/enrol";
export const AGENT_CHECKIN_PATH = "/v1/agent/checkin";
export const AGENT_EVIDENCE_PATH = "/v1/agent/evidence";
export const AGENT_RELEASES_PATH = "/v1/agent-releases";

export const FLEET_PERMISSIONS = {
  rmmRead: "Integrations.Rmm.Read",
  rmmWrite: "Integrations.Rmm.ReadWrite",
  fleetRead: "Endpoint.Fleet.Read",
  fleetWrite: "Endpoint.Fleet.ReadWrite",
  rmmDispatch: "Endpoint.RmmScriptDispatch.ReadWrite",
  agentsRead: "Endpoint.Agents.Read",
  agentsWrite: "Endpoint.Agents.ReadWrite",
} as const;

export const DEFAULT_CHECKIN_INTERVAL_SECONDS = 3600;
export const DEFAULT_CHECK_SET_VERSION = "1.0.0";

export interface FleetDevicesRouteOptions {
  readonly repo: SqliteFleetDevicesRepository;
  readonly adapters?: FleetAdapterRegistry;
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

function requireCaller(options: FleetDevicesRouteOptions, ctx: RequestContext): Caller {
  const caller = options.resolveCaller(ctx);
  if (!caller) throw new AppError("request.unauthenticated", "authentication required", 401);
  return caller;
}

async function authorize(
  options: FleetDevicesRouteOptions,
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

function requireString(body: Record<string, unknown>, field: string, maxLen = 500): string {
  const v = body[field];
  if (typeof v !== "string" || v.trim().length === 0 || v.length > maxLen) {
    throw invalid(field, `${field} must be a non-empty string (max ${maxLen} chars)`);
  }
  return v.trim();
}

function optionalString(body: Record<string, unknown>, field: string, maxLen = 500): string | null {
  const v = body[field];
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || v.length > maxLen) {
    throw invalid(field, `${field} must be a string up to ${maxLen} chars`);
  }
  return v.trim() || null;
}

function mapDeviceView(row: ReturnType<SqliteFleetDevicesRepository["listDevices"]>[number]): FleetDeviceView {
  return {
    ...row,
    kind: row.kind as DeviceKind,
    platform: row.platform as DevicePlatform,
    sources: row.sources.map((s) => ({ ...s, source: s.source as DeviceSourceKind })),
    facts: row.facts.map((f) => ({
      ...f,
      factKind: f.factKind as DeviceFactRecord["factKind"],
      status: f.status as DeviceFactRecord["status"],
      source: f.source as DeviceSourceKind,
    })),
  };
}

function mapTokenPublic(row: ReturnType<SqliteFleetDevicesRepository["listEnrolmentTokens"]>[number]): AgentEnrolmentTokenRecord {
  return {
    id: row.id,
    tenantId: row.tenantId,
    label: row.label,
    enclaveTenantId: row.enclaveTenantId,
    siteLabel: row.siteLabel,
    maxUses: row.maxUses,
    uses: row.uses,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  };
}

function mapAgentPublic(
  row: ReturnType<SqliteFleetDevicesRepository["listAgents"]>[number],
  nowIso: string,
): AgentRecord {
  let state: AgentRecord["state"] =
    row.revokedAt !== null || row.state === "revoked" ? "revoked" : "active";
  if (state === "active" && row.lastCheckInAt) {
    const ageMs = Date.parse(nowIso) - Date.parse(row.lastCheckInAt);
    if (Number.isFinite(ageMs) && ageMs > 48 * 60 * 60 * 1000) {
      state = "stale";
    }
  }
  return {
    id: row.id,
    deviceId: row.deviceId,
    tenantId: row.tenantId,
    hostname: row.hostname,
    platform: row.platform as DevicePlatform,
    osName: row.osName,
    osVersion: row.osVersion,
    version: row.version,
    role: (row.role === "collector" ? "collector" : "endpoint"),
    state,
    enclaveTenantId: row.enclaveTenantId,
    siteLabel: row.siteLabel,
    lastCheckInAt: row.lastCheckInAt,
    lastResultStatus: row.lastResultStatus,
    lastResultCount: row.lastResultCount,
    enrolledAt: row.enrolledAt,
    revokedAt: row.revokedAt,
  };
}

function mapFindingStatusToFactStatus(status: string): DeviceFactRecord["status"] {
  const s = status.trim().toLowerCase();
  if (s === "pass" || s === "passed") return "pass";
  if (s === "fail" || s === "failed") return "fail";
  if (s === "warning" || s === "warn") return "warning";
  return "review";
}

function headerValue(ctx: RequestContext, name: string): string | null {
  const raw = ctx.headers[name.toLowerCase()];
  if (Array.isArray(raw)) return raw[0]?.trim() || null;
  return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : null;
}

export function createFleetDevicesRoutes(options: FleetDevicesRouteOptions): Route[] {
  const adapters =
    options.adapters ??
    createDefaultAdapterRegistry(
      undefined,
      options.credentialStore ? { credentialStore: options.credentialStore, now: options.now } : undefined,
    );
  const now = options.now ?? (() => new Date().toISOString());

  // ---- RMM & Network Connections ----

  async function handleListConnections(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.rmmRead);
    const items = options.repo.listConnections() as unknown as RmmConnectionRecord[];
    return { status: 200, body: { items } };
  }

  async function handleCreateConnection(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.rmmWrite);
    const body = bodyRecord(ctx);
    const vendor = body["vendor"];
    if (!isRmmVendor(vendor)) {
      throw invalid("vendor", "vendor must be ninjaone, automate, or auvik");
    }
    const displayName = requireString(body, "displayName", 200);
    const baseUrl = requireString(body, "baseUrl", 500);
    const secretRef = requireString(body, "secretRef", 500);

    const saved = options.repo.upsertConnection({
      vendor,
      displayName,
      baseUrl,
      secretRef,
      enabled: body["enabled"] !== false,
      dispatchEnabled: body["dispatchEnabled"] === true,
      actor: caller.userId ?? "system",
      timestamp: now(),
    });
    return { status: 201, body: saved };
  }

  async function handleGetConnection(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.rmmRead);
    const id = requireParam(ctx, "connectionId");
    const conn = options.repo.getConnection(id);
    if (!conn) throw new AppError("rmm.connection_not_found", `connection '${id}' not found`, 404);
    return { status: 200, body: conn };
  }

  async function handleUpdateConnection(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.rmmWrite);
    const id = requireParam(ctx, "connectionId");
    const existing = options.repo.getConnection(id);
    if (!existing) throw new AppError("rmm.connection_not_found", `connection '${id}' not found`, 404);
    const body = bodyRecord(ctx);
    const vendor = body["vendor"] ?? existing.vendor;
    if (!isRmmVendor(vendor)) {
      throw invalid("vendor", "vendor must be ninjaone, automate, or auvik");
    }
    const saved = options.repo.upsertConnection({
      id,
      vendor,
      displayName: body["displayName"] !== undefined ? requireString(body, "displayName", 200) : existing.displayName,
      baseUrl: body["baseUrl"] !== undefined ? requireString(body, "baseUrl", 500) : existing.baseUrl,
      secretRef: body["secretRef"] !== undefined ? requireString(body, "secretRef", 500) : existing.secretRef,
      enabled: body["enabled"] !== undefined ? Boolean(body["enabled"]) : existing.enabled,
      dispatchEnabled:
        body["dispatchEnabled"] !== undefined ? Boolean(body["dispatchEnabled"]) : existing.dispatchEnabled,
      actor: caller.userId ?? "system",
      timestamp: now(),
    });
    return { status: 200, body: saved };
  }

  async function handleDeleteConnection(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.rmmWrite);
    const id = requireParam(ctx, "connectionId");
    const deleted = options.repo.deleteConnection(id, caller.userId ?? "system", now());
    if (!deleted) throw new AppError("rmm.connection_not_found", `connection '${id}' not found`, 404);
    return { status: 204 };
  }

  async function handleTestConnection(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.rmmWrite);
    const id = requireParam(ctx, "connectionId");
    const conn = options.repo.getConnection(id) as RmmConnectionRecord | null;
    if (!conn) throw new AppError("rmm.connection_not_found", `connection '${id}' not found`, 404);
    const adapter = adapters.get(conn.vendor);
    if (!adapter) {
      throw new AppError("rmm.adapter_unavailable", `no adapter registered for '${conn.vendor}'`, 501);
    }
    const result = await adapter.test(conn);
    return { status: 200, body: { connectionId: id, vendor: conn.vendor, ...result } };
  }

  async function handleSyncConnection(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.rmmWrite);
    const id = requireParam(ctx, "connectionId");
    const conn = options.repo.getConnection(id) as RmmConnectionRecord | null;
    if (!conn) throw new AppError("rmm.connection_not_found", `connection '${id}' not found`, 404);
    const adapter = adapters.get(conn.vendor);
    if (!adapter) {
      throw new AppError("rmm.adapter_unavailable", `no adapter registered for '${conn.vendor}'`, 501);
    }

    const maps = options.repo.listClientMaps(id);
    const timestamp = now();
    let syncedDevices = 0;
    let syncedFacts = 0;
    try {
      for (const m of maps) {
        requireTenantInScope(caller, m.tenantId);
        const externalDevices = await adapter.listDevices(conn, m.externalOrgId);
        for (const ext of externalDevices) {
          const saved = options.repo.upsertDeviceFromSource({
            tenantId: m.tenantId,
            source: adapter.source,
            externalId: ext.externalId,
            connectionId: conn.id,
            externalName: ext.externalName ?? ext.hostname,
            kind: ext.kind,
            platform: ext.platform,
            hostname: ext.hostname,
            serial: ext.serial ?? null,
            macAddress: ext.macAddress ?? null,
            osName: ext.osName ?? null,
            osVersion: ext.osVersion ?? null,
            vendor: ext.vendor ?? null,
            model: ext.model ?? null,
            ipAddress: ext.ipAddress ?? null,
            lastSeenAt: ext.lastSeenAt ?? timestamp,
            actor: caller.userId ?? "system",
            timestamp,
          });
          syncedDevices++;
          const facts = await adapter.getDeviceFacts(conn, ext.externalId);
          for (const f of facts) {
            options.repo.recordFact({
              deviceId: saved.id,
              tenantId: m.tenantId,
              factKind: f.factKind,
              checkId: f.checkId ?? null,
              status: f.status,
              summary: f.summary,
              currentValue: f.currentValue ?? null,
              recommendedValue: f.recommendedValue ?? null,
              source: adapter.source,
              observedAt: f.observedAt || timestamp,
              expiresAt: f.expiresAt ?? null,
              raw: f.raw ?? {},
            });
            syncedFacts++;
          }
        }
      }
      const updated = options.repo.updateConnectionSyncState(id, "ok", syncedDevices, null, timestamp);
      return {
        status: 200,
        body: {
          connection: updated,
          mappedOrgs: maps.length,
          syncedDevices,
          syncedFacts,
          syncedAt: timestamp,
        },
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      options.repo.updateConnectionSyncState(id, "error", syncedDevices, msg, timestamp);
      throw error;
    }
  }

  async function handleGetClientMap(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.rmmRead);
    const id = requireParam(ctx, "connectionId");
    const conn = options.repo.getConnection(id);
    if (!conn) throw new AppError("rmm.connection_not_found", `connection '${id}' not found`, 404);
    const items = options.repo.listClientMaps(id) as unknown as RmmClientMapRecord[];
    return { status: 200, body: { connectionId: id, items } };
  }

  async function handlePutClientMap(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.rmmWrite);
    const id = requireParam(ctx, "connectionId");
    const conn = options.repo.getConnection(id);
    if (!conn) throw new AppError("rmm.connection_not_found", `connection '${id}' not found`, 404);
    const body = bodyRecord(ctx);
    const rawItems = body["items"];
    if (!Array.isArray(rawItems)) {
      throw invalid("items", "items must be an array of client mappings");
    }
    const parsed = rawItems.map((entry, idx) => {
      if (typeof entry !== "object" || entry === null) {
        throw invalid(`items[${idx}]`, "mapping entry must be an object");
      }
      const r = entry as Record<string, unknown>;
      const tenantId = requireString(r, "tenantId", 120);
      requireTenantInScope(caller, tenantId);
      const role = r["role"] ?? "endpoint";
      if (!isRmmMapRole(role)) {
        throw invalid(`items[${idx}].role`, "role must be endpoint, network, or both");
      }
      return {
        externalOrgId: requireString(r, "externalOrgId", 200),
        externalOrgName: requireString(r, "externalOrgName", 200),
        tenantId,
        role,
        enclaveTenantId: optionalString(r, "enclaveTenantId", 120),
        siteLabel: optionalString(r, "siteLabel", 150),
        confidenceNote: optionalString(r, "confidenceNote", 400),
      };
    });
    const saved = options.repo.replaceClientMaps(id, parsed, caller.userId ?? "system", now());
    return { status: 200, body: { connectionId: id, items: saved } };
  }

  // ---- Unified Fleet Devices & Reconciliation ----

  async function handleListFleetDevices(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.fleetRead);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    const kind = ctx.query.get("kind") ?? undefined;
    const source = ctx.query.get("source") ?? undefined;
    const search = ctx.query.get("search") ?? undefined;
    if (kind && !isDeviceKind(kind)) throw invalid("kind", "invalid device kind");
    if (source && !isDeviceSourceKind(source)) throw invalid("source", "invalid device source");

    const items = options.repo
      .listDevices(tenantId, { kind, source, search })
      .map(mapDeviceView);
    return { status: 200, body: { tenantId, totalCount: items.length, items } };
  }

  async function handleUpsertFleetDevice(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.fleetWrite);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    const body = bodyRecord(ctx);
    const hostname = requireString(body, "hostname", 255);
    const kind = body["kind"] ?? "workstation";
    if (!isDeviceKind(kind)) throw invalid("kind", "invalid device kind");
    const platform = body["platform"] ?? "windows";
    if (!isDevicePlatform(platform)) throw invalid("platform", "invalid device platform");
    const source = body["source"] ?? "manual";
    if (!isDeviceSourceKind(source)) throw invalid("source", "invalid device source");
    const externalId = optionalString(body, "externalId", 255) ?? `${source}:${hostname.toLowerCase()}`;

    const saved = options.repo.upsertDeviceFromSource({
      tenantId,
      source,
      externalId,
      connectionId: optionalString(body, "connectionId", 120),
      externalName: optionalString(body, "externalName", 255) ?? hostname,
      kind,
      platform,
      hostname,
      serial: optionalString(body, "serial", 200),
      macAddress: optionalString(body, "macAddress", 64),
      osName: optionalString(body, "osName", 200),
      osVersion: optionalString(body, "osVersion", 200),
      vendor: optionalString(body, "vendor", 200),
      model: optionalString(body, "model", 200),
      ipAddress: optionalString(body, "ipAddress", 100),
      lastSeenAt: optionalString(body, "lastSeenAt", 64) ?? now(),
      actor: caller.userId ?? "system",
      timestamp: now(),
    });
    return { status: 201, body: mapDeviceView(saved) };
  }

  async function handleGetFleetDevice(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.fleetRead);
    const tenantId = requireParam(ctx, "tenantId");
    const deviceId = requireParam(ctx, "deviceId");
    requireTenantInScope(caller, tenantId);

    const device = options.repo.getDevice(tenantId, deviceId);
    if (!device) throw new AppError("fleet.device_not_found", `device '${deviceId}' not found`, 404);
    return { status: 200, body: mapDeviceView(device) };
  }

  async function handleUpdateFleetDevice(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.fleetWrite);
    const tenantId = requireParam(ctx, "tenantId");
    const deviceId = requireParam(ctx, "deviceId");
    requireTenantInScope(caller, tenantId);

    const body = bodyRecord(ctx);
    if (body["kind"] !== undefined && !isDeviceKind(body["kind"])) throw invalid("kind", "invalid device kind");
    if (body["platform"] !== undefined && !isDevicePlatform(body["platform"])) {
      throw invalid("platform", "invalid device platform");
    }

    const updated = options.repo.updateDevice(
      tenantId,
      deviceId,
      {
        kind: body["kind"] as string | undefined,
        platform: body["platform"] as string | undefined,
        hostname: body["hostname"] !== undefined ? requireString(body, "hostname", 255) : undefined,
        serial: body["serial"] !== undefined ? optionalString(body, "serial", 200) : undefined,
        macAddress: body["macAddress"] !== undefined ? optionalString(body, "macAddress", 64) : undefined,
        osName: body["osName"] !== undefined ? optionalString(body, "osName", 200) : undefined,
        osVersion: body["osVersion"] !== undefined ? optionalString(body, "osVersion", 200) : undefined,
        vendor: body["vendor"] !== undefined ? optionalString(body, "vendor", 200) : undefined,
        model: body["model"] !== undefined ? optionalString(body, "model", 200) : undefined,
        ipAddress: body["ipAddress"] !== undefined ? optionalString(body, "ipAddress", 100) : undefined,
      },
      caller.userId ?? "system",
      now(),
    );
    if (!updated) throw new AppError("fleet.device_not_found", `device '${deviceId}' not found`, 404);
    return { status: 200, body: mapDeviceView(updated) };
  }

  async function handleDeleteFleetDevice(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.fleetWrite);
    const tenantId = requireParam(ctx, "tenantId");
    const deviceId = requireParam(ctx, "deviceId");
    requireTenantInScope(caller, tenantId);

    const deleted = options.repo.deleteDevice(tenantId, deviceId, caller.userId ?? "system", now());
    if (!deleted) throw new AppError("fleet.device_not_found", `device '${deviceId}' not found`, 404);
    return { status: 204 };
  }

  async function handleRecordDeviceFact(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.fleetWrite);
    const tenantId = requireParam(ctx, "tenantId");
    const deviceId = requireParam(ctx, "deviceId");
    requireTenantInScope(caller, tenantId);

    const device = options.repo.getDevice(tenantId, deviceId);
    if (!device) throw new AppError("fleet.device_not_found", `device '${deviceId}' not found`, 404);

    const body = bodyRecord(ctx);
    const factKind = body["factKind"];
    if (!isDeviceFactKind(factKind)) throw invalid("factKind", "invalid factKind");
    const status = body["status"];
    if (!isDeviceFactStatus(status)) throw invalid("status", "invalid fact status");
    const source = body["source"] ?? "manual";
    if (!isDeviceSourceKind(source)) throw invalid("source", "invalid source");
    const summary = requireString(body, "summary", 1000);

    const saved = options.repo.recordFact({
      deviceId,
      tenantId,
      factKind,
      checkId: optionalString(body, "checkId", 64),
      status,
      summary,
      currentValue: optionalString(body, "currentValue", 500),
      recommendedValue: optionalString(body, "recommendedValue", 500),
      source,
      observedAt: optionalString(body, "observedAt", 64) ?? now(),
      expiresAt: optionalString(body, "expiresAt", 64),
      raw:
        typeof body["raw"] === "object" && body["raw"] !== null && !Array.isArray(body["raw"])
          ? (body["raw"] as Record<string, unknown>)
          : {},
    });
    return { status: 201, body: saved };
  }

  async function handleReconciliation(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.fleetRead);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    const devices = options.repo.listDevices(tenantId).map(mapDeviceView);
    const assignments = options.repo.listSourceAssignments(tenantId) as unknown as TenantSourceAssignmentRecord[];
    const view = reconcileTenantDevices({
      tenantId,
      devices,
      assignments,
      now: now(),
    });
    return { status: 200, body: view };
  }

  async function handleGetSourceAssignments(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.fleetRead);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    const items = options.repo.listSourceAssignments(tenantId) as unknown as TenantSourceAssignmentRecord[];
    return { status: 200, body: { tenantId, items } };
  }

  async function handlePutSourceAssignments(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.fleetWrite);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    const body = bodyRecord(ctx);
    const rawItems = body["items"];
    if (!Array.isArray(rawItems)) throw invalid("items", "items must be an array");
    const parsed = rawItems.map((entry, idx) => {
      if (typeof entry !== "object" || entry === null) {
        throw invalid(`items[${idx}]`, "assignment must be an object");
      }
      const r = entry as Record<string, unknown>;
      const role = r["role"];
      if (!isSourceAssignmentRole(role)) throw invalid(`items[${idx}].role`, "role must be endpoint or network");
      const source = r["source"];
      if (!isDeviceSourceKind(source)) throw invalid(`items[${idx}].source`, "invalid source");
      return {
        role,
        source,
        connectionId: optionalString(r, "connectionId", 120),
        enabled: r["enabled"] !== false,
      };
    });
    const saved = options.repo.replaceSourceAssignments(tenantId, parsed, caller.userId ?? "system", now());
    return { status: 200, body: { tenantId, items: saved } };
  }

  // ---- Operator Agent Fleet Management ----

  async function handleListAgents(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.agentsRead);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);
    const nowIso = now();
    const items = options.repo.listAgents(tenantId).map((a) => mapAgentPublic(a, nowIso));
    return { status: 200, body: { tenantId, items } };
  }

  async function handleListEnrolmentTokens(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.agentsRead);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);
    const items = options.repo.listEnrolmentTokens(tenantId).map(mapTokenPublic);
    return { status: 200, body: { tenantId, items } };
  }

  async function handleCreateEnrolmentToken(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.agentsWrite);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    const body = bodyRecord(ctx);
    const label = requireString(body, "label", 200);
    const maxUses = typeof body["maxUses"] === "number" ? Math.floor(body["maxUses"]) : 25;
    if (!Number.isFinite(maxUses) || maxUses < 1 || maxUses > 1000) {
      throw invalid("maxUses", "maxUses must be an integer between 1 and 1000");
    }
    const expiresInHours = typeof body["expiresInHours"] === "number" ? body["expiresInHours"] : 72;
    if (!Number.isFinite(expiresInHours) || expiresInHours < 1 || expiresInHours > 24 * 90) {
      throw invalid("expiresInHours", "expiresInHours must be between 1 and 2160");
    }

    const nowIso = now();
    const expiresAt = new Date(Date.parse(nowIso) + expiresInHours * 60 * 60 * 1000).toISOString();
    const generated = generateEnrolmentToken();
    const saved = options.repo.createEnrolmentToken({
      tenantId,
      label,
      enclaveTenantId: optionalString(body, "enclaveTenantId", 120),
      siteLabel: optionalString(body, "siteLabel", 150),
      tokenHash: generated.hash,
      maxUses,
      expiresAt,
      actor: caller.userId ?? "system",
      timestamp: nowIso,
    });
    const response: CreatedAgentEnrolmentToken = {
      token: mapTokenPublic(saved),
      plaintextToken: generated.plaintext,
    };
    return { status: 201, body: response };
  }

  async function handleRevokeAgent(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.agentsWrite);
    const tenantId = requireParam(ctx, "tenantId");
    const agentId = requireParam(ctx, "agentId");
    requireTenantInScope(caller, tenantId);
    const nowIso = now();
    const revoked = options.repo.revokeAgent(tenantId, agentId, caller.userId ?? "system", nowIso);
    if (!revoked) throw new AppError("agents.not_found", `agent '${agentId}' not found`, 404);
    return { status: 200, body: mapAgentPublic(revoked, nowIso) };
  }

  async function handleSetAgentRole(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.agentsWrite);
    const tenantId = requireParam(ctx, "tenantId");
    const agentId = requireParam(ctx, "agentId");
    requireTenantInScope(caller, tenantId);
    const body = bodyRecord(ctx);
    const role = body["role"];
    if (!isAgentRole(role)) throw invalid("role", "role must be endpoint or collector");
    const nowIso = now();
    const updated = options.repo.setAgentRole(tenantId, agentId, role, caller.userId ?? "system", nowIso);
    if (!updated) throw new AppError("agents.not_found", `agent '${agentId}' not found`, 404);
    return { status: 200, body: mapAgentPublic(updated, nowIso) };
  }

  // ---- Agent Machine-to-Machine Protocol (EPIC-048) ----

  async function handleAgentEnrol(ctx: RequestContext): Promise<RouteResponse> {
    const body = bodyRecord(ctx);
    const enrolmentToken = requireString(body, "enrolmentToken", 256);
    const hostname = requireString(body, "hostname", 255);
    const platform = body["platform"];
    if (!isDevicePlatform(platform)) throw invalid("platform", "invalid platform");
    const kind = body["kind"] ?? (platform === "linux" ? "server" : "workstation");
    if (!isDeviceKind(kind)) throw invalid("kind", "invalid kind");
    const agentVersion = requireString(body, "agentVersion", 64);

    const nowIso = now();
    const tokenHash = hashAgentCredential(enrolmentToken);
    const consumed = options.repo.consumeEnrolmentToken(tokenHash, nowIso);
    if (!consumed) {
      throw new AppError("agent.invalid_enrolment_token", "invalid, expired, or exhausted enrolment token", 401);
    }

    const serial = optionalString(body, "serial", 200);
    const macAddress = optionalString(body, "macAddress", 64);
    const externalId = serial ? `agent:${serial.toLowerCase()}` : `agent:${hostname.toLowerCase()}:${randomUUID().slice(0, 8)}`;

    const device = options.repo.upsertDeviceFromSource({
      tenantId: consumed.tenantId,
      source: "agent",
      externalId,
      externalName: hostname,
      kind,
      platform,
      hostname,
      serial,
      macAddress,
      osName: optionalString(body, "osName", 200),
      osVersion: optionalString(body, "osVersion", 200),
      enclaveTenantId: consumed.enclaveTenantId,
      siteLabel: consumed.siteLabel,
      lastSeenAt: nowIso,
      actor: "portal-agent",
      timestamp: nowIso,
    });

    const secret = generateAgentSecret();
    const agent = options.repo.registerAgent({
      deviceId: device.id,
      tenantId: consumed.tenantId,
      version: agentVersion,
      role: "endpoint",
      enclaveTenantId: consumed.enclaveTenantId,
      siteLabel: consumed.siteLabel,
      credentialHash: secret.hash,
      timestamp: nowIso,
    });

    const response: AgentEnrolResponse = {
      agentId: agent.id,
      deviceId: device.id,
      tenantId: consumed.tenantId,
      agentSecret: secret.plaintext,
      role: "endpoint",
      checkInIntervalSeconds: DEFAULT_CHECKIN_INTERVAL_SECONDS,
      checkSetVersion: DEFAULT_CHECK_SET_VERSION,
    };
    return { status: 201, body: response };
  }

  async function handleAgentCheckin(ctx: RequestContext): Promise<RouteResponse> {
    const token = headerValue(ctx, "x-agent-token");
    if (!token) {
      throw new AppError("agent.unauthenticated", "missing X-Agent-Token header", 401);
    }
    const body = bodyRecord(ctx);
    const agentId = requireString(body, "agentId", 120);
    const agentVersion = requireString(body, "agentVersion", 64);

    const agent = options.repo.getAgentById(agentId);
    if (
      !agent ||
      agent.revokedAt !== null ||
      agent.state === "revoked" ||
      !verifyHashConstantTime(agent.credentialHash, token)
    ) {
      throw new AppError("agent.unauthenticated", "invalid or revoked agent credential", 401);
    }

    const nowIso = now();
    const hostname = optionalString(body, "hostname", 255);
    const osName = optionalString(body, "osName", 200);
    const osVersion = optionalString(body, "osVersion", 200);
    const ipAddress = optionalString(body, "ipAddress", 100);
    if (hostname || osName || osVersion || ipAddress) {
      options.repo.updateDevice(
        agent.tenantId,
        agent.deviceId,
        {
          ...(hostname ? { hostname } : {}),
          ...(osName ? { osName } : {}),
          ...(osVersion ? { osVersion } : {}),
          ...(ipAddress ? { ipAddress } : {}),
        },
        `agent:${agent.id}`,
        nowIso,
      );
    }

    let acceptedFacts = 0;
    let acceptedFindings = 0;
    let failCount = 0;

    if (Array.isArray(body["facts"])) {
      for (const rawFact of body["facts"]) {
        if (typeof rawFact !== "object" || rawFact === null) continue;
        const f = rawFact as Record<string, unknown>;
        if (!isDeviceFactKind(f["factKind"]) || !isDeviceFactStatus(f["status"])) continue;
        const summary = typeof f["summary"] === "string" && f["summary"].trim() ? f["summary"].trim() : f["factKind"];
        if (f["status"] === "fail") failCount++;
        options.repo.recordFact({
          deviceId: agent.deviceId,
          tenantId: agent.tenantId,
          factKind: f["factKind"],
          checkId: optionalString(f, "checkId", 64),
          status: f["status"],
          summary,
          currentValue: optionalString(f, "currentValue", 500),
          recommendedValue: optionalString(f, "recommendedValue", 500),
          source: "agent",
          observedAt: optionalString(f, "observedAt", 64) ?? nowIso,
          raw:
            typeof f["raw"] === "object" && f["raw"] !== null && !Array.isArray(f["raw"])
              ? (f["raw"] as Record<string, unknown>)
              : {},
        });
        acceptedFacts++;
      }
    }

    if (Array.isArray(body["findings"])) {
      for (const rawFinding of body["findings"]) {
        if (typeof rawFinding !== "object" || rawFinding === null) continue;
        const f = rawFinding as Record<string, unknown>;
        const checkId = typeof f["checkId"] === "string" ? f["checkId"].trim() : "";
        const statusStr = typeof f["status"] === "string" ? f["status"].trim() : "";
        if (!checkId || !statusStr) continue;
        const factStatus = mapFindingStatusToFactStatus(statusStr);
        if (factStatus === "fail") failCount++;
        options.repo.recordFact({
          deviceId: agent.deviceId,
          tenantId: agent.tenantId,
          factKind: "custom",
          checkId,
          status: factStatus,
          summary:
            (typeof f["setting"] === "string" && f["setting"].trim()) ||
            `${checkId}: ${statusStr}`,
          currentValue: optionalString(f, "currentValue", 500),
          recommendedValue: optionalString(f, "recommendedValue", 500),
          source: "agent",
          observedAt: nowIso,
          raw:
            typeof f["evidence"] === "object" && f["evidence"] !== null && !Array.isArray(f["evidence"])
              ? (f["evidence"] as Record<string, unknown>)
              : {},
        });
        acceptedFindings++;
      }
    }

    const totalResults = acceptedFacts + acceptedFindings;
    const resultStatus = totalResults === 0 ? "heartbeat" : failCount > 0 ? "findings-fail" : "findings-pass";
    options.repo.recordAgentCheckin(agent.id, agentVersion, resultStatus, totalResults, nowIso);

    const response: AgentCheckinResponse = {
      agentId: agent.id,
      deviceId: agent.deviceId,
      tenantId: agent.tenantId,
      role: agent.role === "collector" ? "collector" : "endpoint",
      checkInIntervalSeconds: DEFAULT_CHECKIN_INTERVAL_SECONDS,
      acceptedFacts,
      acceptedFindings,
      serverTime: nowIso,
    };
    return { status: 200, body: response };
  }

  // ---- Approved RMM Script Allow-List & Gated Dispatch (Phase 7A / EPIC-045 §8, §9) ----

  async function handleListConnectionScripts(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.rmmRead);
    const connectionId = requireParam(ctx, "connectionId");
    const conn = options.repo.getConnection(connectionId);
    if (!conn) throw new AppError("rmm.connection_not_found", `connection '${connectionId}' not found`, 404);
    const approvedOnly = ctx.query?.get("approvedOnly") === "true";
    return { status: 200, body: { items: options.repo.listRmmScripts(connectionId, { approvedOnly }) } };
  }

  async function handleSyncConnectionScripts(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.rmmWrite);
    const connectionId = requireParam(ctx, "connectionId");
    const conn = options.repo.getConnection(connectionId) as RmmConnectionRecord | null;
    if (!conn) throw new AppError("rmm.connection_not_found", `connection '${connectionId}' not found`, 404);
    const adapter = adapters.get(conn.vendor);
    if (!adapter || !adapter.supportsScriptDispatch) {
      throw new AppError("rmm.scripts_unsupported", `vendor '${conn.vendor}' does not support script dispatch`, 400);
    }

    const body = ctx.body ? bodyRecord(ctx) : {};
    const externalScripts = Array.isArray(body["scripts"])
      ? (body["scripts"] as Array<{ externalScriptId: string; name: string; description?: string }>)
      : adapter.listScripts
        ? await adapter.listScripts(conn)
        : [];

    const items = options.repo.upsertRmmScripts(connectionId, externalScripts, now());
    return { status: 200, body: { items, syncedCount: externalScripts.length } };
  }

  async function handleSetScriptApproval(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.rmmWrite);
    const connectionId = requireParam(ctx, "connectionId");
    const scriptId = requireParam(ctx, "scriptId");
    const body = bodyRecord(ctx);
    if (typeof body["approved"] !== "boolean") {
      throw invalid("approved", "approved must be a boolean");
    }
    const updated = options.repo.setRmmScriptApproval(
      connectionId,
      scriptId,
      body["approved"],
      caller.userId ?? "system",
      now(),
    );
    if (!updated) throw new AppError("rmm.script_not_found", `script '${scriptId}' not found`, 404);
    return { status: 200, body: updated };
  }

  async function handleListDeviceDispatches(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.fleetRead);
    const tenantId = requireParam(ctx, "tenantId");
    const deviceId = requireParam(ctx, "deviceId");
    requireTenantInScope(caller, tenantId);
    return { status: 200, body: { items: options.repo.listRmmDispatches(tenantId, deviceId) } };
  }

  async function handleDispatchRmmScript(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    // Dedicated separate permission — cannot be invoked with general RMM or fleet write alone!
    await authorize(options, caller, FLEET_PERMISSIONS.rmmDispatch);
    const tenantId = requireParam(ctx, "tenantId");
    const deviceId = requireParam(ctx, "deviceId");
    requireTenantInScope(caller, tenantId);

    const body = bodyRecord(ctx);
    const connectionId = requireString(body, "connectionId", 200);
    const scriptId = requireString(body, "scriptId", 200);
    const rawParams = body["params"];
    const params: Record<string, unknown> =
      rawParams && typeof rawParams === "object" && !Array.isArray(rawParams)
        ? (rawParams as Record<string, unknown>)
        : {};
    // Reject prototype-pollution keys and oversized parameter blobs (Phase 11 security hardening).
    const FORBIDDEN_PARAM_KEYS = new Set(["__proto__", "constructor", "prototype"]);
    const checkParamSafety = (node: unknown, depth = 0): void => {
      if (depth > 8) throw invalid("params", "params nesting depth exceeds maximum of 8");
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        for (const item of node) checkParamSafety(item, depth + 1);
        return;
      }
      for (const key of Object.keys(node as Record<string, unknown>)) {
        if (FORBIDDEN_PARAM_KEYS.has(key)) {
          throw new AppError(ErrorCodes.forbidden, `disallowed parameter key '${key}'`, 403);
        }
        checkParamSafety((node as Record<string, unknown>)[key], depth + 1);
      }
    };
    checkParamSafety(params);
    if (Buffer.byteLength(JSON.stringify(params), "utf8") > 16_384) {
      throw invalid("params", "params payload exceeds 16 KB limit");
    }

    const checkId = optionalString(body, "checkId", 64);
    if (checkId && !/^[A-Za-z0-9._-]+$/.test(checkId)) {
      throw invalid("checkId", "checkId contains invalid characters");
    }

    // Reject any attempt to supply arbitrary script text (EPIC-045 §8).
    if (body["scriptText"] !== undefined || body["command"] !== undefined || body["code"] !== undefined) {
      throw new AppError(
        ErrorCodes.forbidden,
        "arbitrary script text is forbidden; only approved RMM script IDs may be dispatched",
        403,
      );
    }

    const conn = options.repo.getConnection(connectionId) as RmmConnectionRecord | null;
    if (!conn) throw new AppError("rmm.connection_not_found", `connection '${connectionId}' not found`, 404);
    if (!conn.enabled) {
      throw new AppError(ErrorCodes.forbidden, "RMM connection is disabled", 403);
    }
    if (!conn.dispatchEnabled) {
      throw new AppError(
        ErrorCodes.forbidden,
        "script dispatch is disabled for this RMM connection (off by default per EPIC-045)",
        403,
      );
    }

    // Enforce tenant-to-connection isolation when explicit RMM source assignments exist for this tenant.
    const assignments = options.repo.listSourceAssignments(tenantId);
    const assignedConnectionIds = assignments
      .filter((a) => a.enabled && a.connectionId && a.source === conn.vendor)
      .map((a) => a.connectionId);
    if (assignedConnectionIds.length > 0 && !assignedConnectionIds.includes(conn.id)) {
      throw new AppError(
        ErrorCodes.forbidden,
        `RMM connection '${conn.displayName}' is not assigned for tenant '${tenantId}'`,
        403,
      );
    }

    const script = options.repo.getRmmScript(connectionId, scriptId);
    if (!script) throw new AppError("rmm.script_not_found", `script '${scriptId}' not found`, 404);
    if (!script.approved) {
      throw new AppError(
        ErrorCodes.forbidden,
        `script '${script.name}' is not on the approved allow-list for this connection`,
        403,
      );
    }

    const device = options.repo.getDevice(tenantId, deviceId);
    if (!device) throw new AppError("fleet.device_not_found", `device '${deviceId}' not found`, 404);
    const sourceLink = device.sources.find(
      (s) => s.source === conn.vendor && (s.connectionId === null || s.connectionId === conn.id),
    );
    if (!sourceLink) {
      throw new AppError(
        "rmm.device_not_linked",
        `device '${device.hostname}' is not linked to RMM connection '${conn.displayName}'`,
        400,
      );
    }

    const adapter = adapters.get(conn.vendor);
    if (!adapter || !adapter.supportsScriptDispatch || !adapter.runScript) {
      throw new AppError("rmm.dispatch_unsupported", `vendor '${conn.vendor}' does not support script dispatch`, 400);
    }

    const requestedAt = now();
    let runRef: string | null = null;
    let state: "queued" | "running" | "succeeded" | "failed" = "queued";
    let output = "";
    let completedAt: string | null = null;

    try {
      const run = await adapter.runScript(conn, sourceLink.externalId, script.externalScriptId, params);
      runRef = run.runRef;
      if (adapter.getScriptResult) {
        const res = await adapter.getScriptResult(conn, runRef);
        state = res.state;
        output = res.output;
        if (state === "succeeded" || state === "failed") completedAt = now();
      }
    } catch (err) {
      state = "failed";
      output = err instanceof Error ? err.message : String(err);
      completedAt = now();
    }

    // Archive audited script output into the Evidence Locker (EPIC-043 + EPIC-045 §3.4)
    let evidenceArtifactId: string | null = null;
    if (options.evidenceStore && options.evidenceBlobs) {
      const artifactPayload = Buffer.from(
        JSON.stringify(
          {
            tenantId,
            deviceId: device.id,
            hostname: device.hostname,
            connectionId: conn.id,
            vendor: conn.vendor,
            scriptId: script.id,
            externalScriptId: script.externalScriptId,
            scriptName: script.name,
            runRef,
            state,
            requestedBy: caller.userId ?? "system",
            requestedAt,
            completedAt,
            output,
          },
          null,
          2,
        ),
        "utf8",
      );
      const stored = await options.evidenceBlobs.putBlob(tenantId, artifactPayload);
      const links: EvidenceLinkInput[] = checkId
        ? [{ frameworkId: "cis-controls-v8", controlId: checkId, checkId: checkId.toUpperCase(), findingId: null }]
        : [];
      const artifact = await options.evidenceStore.createArtifact({
        tenantId,
        filename: `rmm-dispatch-${device.hostname.replace(/[^a-zA-Z0-9._-]/g, "_")}-${script.externalScriptId}.json`,
        title: `RMM Script Dispatch: ${script.name} on ${device.hostname}`,
        description: `Audited ${conn.vendor} allow-listed script dispatch (${state}).`,
        sha256: stored.sha256,
        mediaType: "application/json",
        sizeBytes: stored.sizeBytes,
        source: "remediation-after",
        sourceRef: `rmm-dispatch:${runRef ?? script.id}`,
        collectedAt: completedAt ?? requestedAt,
        collectedBy: caller.userId ?? "system",
        storageRef: stored.storageRef,
        links,
      });
      evidenceArtifactId = artifact.id;
    }

    const saved = options.repo.createRmmDispatch({
      tenantId,
      deviceId: device.id,
      connectionId: conn.id,
      scriptId: script.id,
      externalDeviceId: sourceLink.externalId,
      externalScriptId: script.externalScriptId,
      runRef,
      params,
      state,
      output,
      evidenceArtifactId,
      requestedBy: caller.userId ?? "system",
      requestedAt,
      completedAt,
    });
    return { status: 201, body: saved };
  }

  // ---- Agent On-Device Evidence Upload & Signed Release Channels (Phase 7B / EPIC-048) ----

  async function handleAgentEvidenceUpload(ctx: RequestContext): Promise<RouteResponse> {
    const token = headerValue(ctx, "x-agent-token");
    if (!token) {
      throw new AppError("agent.unauthenticated", "X-Agent-Token header is required", 401);
    }
    const body = bodyRecord(ctx);
    const agentId = requireString(body, "agentId", 200);
    const agent = options.repo.getAgentById(agentId);
    if (!agent || agent.revokedAt !== null || agent.state === "revoked") {
      throw new AppError("agent.unauthenticated", "invalid or revoked agent credential", 401);
    }
    if (!verifyHashConstantTime(agent.credentialHash, token)) {
      throw new AppError("agent.unauthenticated", "invalid agent credential", 401);
    }

    if (!options.evidenceStore || !options.evidenceBlobs) {
      throw new AppError("evidence.unavailable", "Evidence Locker is not configured on this server", 503);
    }

    const filename = requireString(body, "filename", 255).replace(/[\\/]/g, "_");
    const title = optionalString(body, "title", 250) ?? `Agent Evidence: ${filename} (${agent.hostname})`;
    const description =
      optionalString(body, "description", 1000) ??
      `Read-only on-device artifact uploaded by portal agent ${agent.id} (${agent.hostname}).`;
    const mediaType = optionalString(body, "mediaType", 120) ?? "application/json";
    const expectedSha256 = optionalString(body, "expectedSha256", 128)?.toLowerCase() ?? null;

    let bytes: Buffer;
    if (typeof body["contentBase64"] === "string" && body["contentBase64"].length > 0) {
      bytes = Buffer.from(body["contentBase64"], "base64");
    } else if (typeof body["contentText"] === "string" && body["contentText"].length > 0) {
      bytes = Buffer.from(body["contentText"], "utf8");
    } else {
      throw invalid("contentBase64", "either contentBase64 or contentText is required");
    }
    if (bytes.length === 0 || bytes.length > 10 * 1024 * 1024) {
      throw invalid("contentBase64", "artifact size must be between 1 byte and 10 MB");
    }

    const actualSha256 = createHash("sha256").update(bytes).digest("hex");
    if (expectedSha256 && expectedSha256 !== actualSha256) {
      throw invalid("expectedSha256", "uploaded artifact SHA-256 does not match expectedSha256");
    }

    const checkIds = Array.isArray(body["checkIds"])
      ? Array.from(
          new Set(
            (body["checkIds"] as unknown[])
              .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
              .map((x) => x.trim().toUpperCase()),
          ),
        )
      : [];

    const uploadedAt = now();
    const stored = await options.evidenceBlobs.putBlob(agent.tenantId, bytes);
    const links: EvidenceLinkInput[] = checkIds.map((cid) => ({
      frameworkId: "cis-controls-v8",
      controlId: cid,
      checkId: cid,
      findingId: null,
    }));

    const artifact = await options.evidenceStore.createArtifact({
      tenantId: agent.tenantId,
      filename,
      title,
      description,
      sha256: stored.sha256,
      mediaType,
      sizeBytes: stored.sizeBytes,
      source: "scheduled-collect",
      sourceRef: `portal-agent:${agent.id}`,
      collectedAt: uploadedAt,
      collectedBy: `agent:${agent.hostname}`,
      storageRef: stored.storageRef,
      links,
    });

    const upload = options.repo.recordAgentEvidenceUpload({
      agentId: agent.id,
      tenantId: agent.tenantId,
      deviceId: agent.deviceId,
      evidenceArtifactId: artifact.id,
      filename,
      sha256: stored.sha256,
      checkIds,
      uploadedAt,
    });

    return {
      status: 201,
      body: {
        uploadId: upload.id,
        artifactId: artifact.id,
        tenantId: agent.tenantId,
        deviceId: agent.deviceId,
        filename,
        sha256: stored.sha256,
        sizeBytes: stored.sizeBytes,
        checkIds,
        uploadedAt,
      },
    };
  }

  async function handleListAgentReleases(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.agentsRead);
    return {
      status: 200,
      body: {
        channels: options.repo.listAgentReleases(),
        history: options.repo.listAgentReleaseHistory(30),
      },
    };
  }

  async function handlePutAgentRelease(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, FLEET_PERMISSIONS.agentsWrite);
    const body = bodyRecord(ctx);
    const actor = caller.userId ?? "system";
    const timestamp = now();

    // Support one-click promotion: { promoteFrom: "pilot", channel: "all", releaseNotes? }
    if (body["promoteFrom"] === "pilot" && (body["channel"] === "all" || body["channel"] === undefined)) {
      const promoted = options.repo.promotePilotReleaseToAll(
        actor,
        optionalString(body, "releaseNotes", 2000) ?? undefined,
        timestamp,
      );
      if (!promoted) {
        throw new AppError("agent_releases.pilot_missing", "no pilot release exists to promote to all", 404);
      }
      return { status: 200, body: promoted };
    }

    const channel = body["channel"];
    if (channel !== "pilot" && channel !== "all") {
      throw invalid("channel", "channel must be 'pilot' or 'all'");
    }
    const version = requireString(body, "version", 64);
    const rawArtifacts = body["artifacts"];
    if (!rawArtifacts || typeof rawArtifacts !== "object" || Array.isArray(rawArtifacts)) {
      throw invalid("artifacts", "artifacts object with signed windows and/or linux entries is required");
    }
    const artifactsObj = rawArtifacts as Record<string, unknown>;
    const parsedArtifacts: {
      windows?: { url: string; sha256: string; signature: string };
      linux?: { url: string; sha256: string; signature: string };
    } = {};

    for (const plat of ["windows", "linux"] as const) {
      const entry = artifactsObj[plat];
      if (!entry) continue;
      if (typeof entry !== "object" || Array.isArray(entry)) {
        throw invalid(`artifacts.${plat}`, `artifacts.${plat} must be an object`);
      }
      const rec = entry as Record<string, unknown>;
      const url = requireString(rec, "url", 1000);
      const sha256 = requireString(rec, "sha256", 128).toLowerCase();
      const signature = requireString(rec, "signature", 4000);
      if (!/^[a-f0-9]{64}$/.test(sha256)) {
        throw invalid(`artifacts.${plat}.sha256`, "sha256 must be a 64-character hex digest");
      }
      if (!url.startsWith("https://")) {
        throw invalid(`artifacts.${plat}.url`, "release artifact URL must use https://");
      }
      parsedArtifacts[plat] = { url, sha256, signature };
    }

    if (!parsedArtifacts.windows && !parsedArtifacts.linux) {
      throw invalid("artifacts", "at least one signed platform artifact (windows or linux) is required");
    }

    const saved = options.repo.upsertAgentRelease({
      channel,
      version,
      artifacts: parsedArtifacts,
      minSupportedVersion: optionalString(body, "minSupportedVersion", 64),
      releaseNotes: optionalString(body, "releaseNotes", 2000) ?? "",
      promotedFrom: null,
      action: "published",
      actor,
      now: timestamp,
    });
    return { status: 200, body: saved };
  }

  return [
    // RMM / Network Connections
    { method: "GET", path: RMM_CONNECTIONS_PATH, handler: handleListConnections },
    { method: "POST", path: RMM_CONNECTIONS_PATH, handler: handleCreateConnection },
    { method: "GET", path: RMM_CONNECTION_ITEM_PATH, handler: handleGetConnection },
    { method: "PUT", path: RMM_CONNECTION_ITEM_PATH, handler: handleUpdateConnection },
    { method: "DELETE", path: RMM_CONNECTION_ITEM_PATH, handler: handleDeleteConnection },
    { method: "POST", path: RMM_CONNECTION_TEST_PATH, handler: handleTestConnection },
    { method: "POST", path: RMM_CONNECTION_SYNC_PATH, handler: handleSyncConnection },
    { method: "GET", path: RMM_CONNECTION_CLIENT_MAP_PATH, handler: handleGetClientMap },
    { method: "PUT", path: RMM_CONNECTION_CLIENT_MAP_PATH, handler: handlePutClientMap },
    { method: "GET", path: RMM_CONNECTION_SCRIPTS_PATH, handler: handleListConnectionScripts },
    { method: "POST", path: RMM_CONNECTION_SCRIPTS_SYNC_PATH, handler: handleSyncConnectionScripts },
    { method: "PUT", path: RMM_CONNECTION_SCRIPT_ITEM_PATH, handler: handleSetScriptApproval },
    // Fleet Devices (mount static /reconciliation BEFORE /:deviceId)
    { method: "GET", path: FLEET_DEVICES_RECONCILIATION_PATH, handler: handleReconciliation },
    { method: "GET", path: FLEET_DEVICES_PATH, handler: handleListFleetDevices },
    { method: "POST", path: FLEET_DEVICES_PATH, handler: handleUpsertFleetDevice },
    { method: "GET", path: FLEET_DEVICE_ITEM_PATH, handler: handleGetFleetDevice },
    { method: "PUT", path: FLEET_DEVICE_ITEM_PATH, handler: handleUpdateFleetDevice },
    { method: "DELETE", path: FLEET_DEVICE_ITEM_PATH, handler: handleDeleteFleetDevice },
    { method: "POST", path: FLEET_DEVICE_FACTS_PATH, handler: handleRecordDeviceFact },
    { method: "GET", path: FLEET_DEVICE_RMM_DISPATCHES_PATH, handler: handleListDeviceDispatches },
    { method: "POST", path: FLEET_DEVICE_RMM_DISPATCH_PATH, handler: handleDispatchRmmScript },
    { method: "GET", path: TENANT_SOURCE_ASSIGNMENTS_PATH, handler: handleGetSourceAssignments },
    { method: "PUT", path: TENANT_SOURCE_ASSIGNMENTS_PATH, handler: handlePutSourceAssignments },
    // Operator Agent Management
    { method: "GET", path: TENANT_AGENTS_PATH, handler: handleListAgents },
    { method: "GET", path: TENANT_AGENT_TOKENS_PATH, handler: handleListEnrolmentTokens },
    { method: "POST", path: TENANT_AGENT_TOKENS_PATH, handler: handleCreateEnrolmentToken },
    { method: "POST", path: TENANT_AGENT_REVOKE_PATH, handler: handleRevokeAgent },
    { method: "PUT", path: TENANT_AGENT_ROLE_PATH, handler: handleSetAgentRole },
    // Agent Machine-to-Machine Protocol
    { method: "POST", path: AGENT_ENROL_PATH, handler: handleAgentEnrol },
    { method: "POST", path: AGENT_CHECKIN_PATH, handler: handleAgentCheckin },
    { method: "POST", path: AGENT_EVIDENCE_PATH, handler: handleAgentEvidenceUpload },
    // Signed Agent Release Channels (pilot -> all)
    { method: "GET", path: AGENT_RELEASES_PATH, handler: handleListAgentReleases },
    { method: "PUT", path: AGENT_RELEASES_PATH, handler: handlePutAgentRelease },
  ];
}

const errorResponse = { content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };
const tenantParam = { name: "tenantId", in: "path", required: true, schema: { type: "string" } };
const connectionParam = { name: "connectionId", in: "path", required: true, schema: { type: "string" } };
const deviceParam = { name: "deviceId", in: "path", required: true, schema: { type: "string" } };
const agentParam = { name: "agentId", in: "path", required: true, schema: { type: "string" } };
const scriptParam = { name: "scriptId", in: "path", required: true, schema: { type: "string" } };

/** OpenAPI fragment (paths omit `/v1` prefix); permission registry derives route permissions from it. */
export const FLEET_DEVICES_OPENAPI = {
  "/integrations/rmm/connections": {
    get: {
      tags: ["Fleet & RMM"],
      operationId: "listRmmConnections",
      summary: "List configured RMM and network monitoring connections (NinjaOne, Automate, Auvik).",
      permission: FLEET_PERMISSIONS.rmmRead,
      security: [{ bearerAuth: [] }],
      responses: {
        "200": { description: "RMM/network connections." },
        "403": { description: "Missing permission.", ...errorResponse },
      },
    },
    post: {
      tags: ["Fleet & RMM"],
      operationId: "createRmmConnection",
      summary: "Register a new RMM or network monitoring connection with credentials stored by reference.",
      permission: FLEET_PERMISSIONS.rmmWrite,
      security: [{ bearerAuth: [] }],
      responses: {
        "201": { description: "Connection created." },
        "400": { description: "Invalid payload.", ...errorResponse },
      },
    },
  },
  "/integrations/rmm/connections/{connectionId}": {
    get: {
      tags: ["Fleet & RMM"],
      operationId: "getRmmConnection",
      summary: "Get one RMM or network monitoring connection.",
      permission: FLEET_PERMISSIONS.rmmRead,
      security: [{ bearerAuth: [] }],
      parameters: [connectionParam],
      responses: {
        "200": { description: "Connection record." },
        "404": { description: "Connection not found.", ...errorResponse },
      },
    },
    put: {
      tags: ["Fleet & RMM"],
      operationId: "updateRmmConnection",
      summary: "Update an existing RMM or network monitoring connection.",
      permission: FLEET_PERMISSIONS.rmmWrite,
      security: [{ bearerAuth: [] }],
      parameters: [connectionParam],
      responses: {
        "200": { description: "Updated connection." },
        "404": { description: "Connection not found.", ...errorResponse },
      },
    },
    delete: {
      tags: ["Fleet & RMM"],
      operationId: "deleteRmmConnection",
      summary: "Delete an RMM or network monitoring connection.",
      permission: FLEET_PERMISSIONS.rmmWrite,
      security: [{ bearerAuth: [] }],
      parameters: [connectionParam],
      responses: {
        "204": { description: "Deleted." },
        "404": { description: "Connection not found.", ...errorResponse },
      },
    },
  },
  "/integrations/rmm/connections/{connectionId}/test": {
    post: {
      tags: ["Fleet & RMM"],
      operationId: "testRmmConnection",
      summary: "Test an RMM or network monitoring connection via its registered vendor adapter.",
      permission: FLEET_PERMISSIONS.rmmWrite,
      security: [{ bearerAuth: [] }],
      parameters: [connectionParam],
      responses: {
        "200": { description: "Test result." },
        "404": { description: "Connection not found.", ...errorResponse },
      },
    },
  },
  "/integrations/rmm/connections/{connectionId}/sync": {
    post: {
      tags: ["Fleet & RMM"],
      operationId: "syncRmmConnection",
      summary: "Sync devices and posture facts for all mapped tenants on an RMM or network connection.",
      permission: FLEET_PERMISSIONS.rmmWrite,
      security: [{ bearerAuth: [] }],
      parameters: [connectionParam],
      responses: {
        "200": { description: "Sync summary." },
        "404": { description: "Connection not found.", ...errorResponse },
      },
    },
  },
  "/integrations/rmm/connections/{connectionId}/client-map": {
    get: {
      tags: ["Fleet & RMM"],
      operationId: "getRmmClientMap",
      summary: "List external organisation to portal tenant mappings for an RMM/network connection.",
      permission: FLEET_PERMISSIONS.rmmRead,
      security: [{ bearerAuth: [] }],
      parameters: [connectionParam],
      responses: {
        "200": { description: "Client mappings." },
        "404": { description: "Connection not found.", ...errorResponse },
      },
    },
    put: {
      tags: ["Fleet & RMM"],
      operationId: "putRmmClientMap",
      summary: "Replace external organisation to portal tenant mappings for an RMM/network connection.",
      permission: FLEET_PERMISSIONS.rmmWrite,
      security: [{ bearerAuth: [] }],
      parameters: [connectionParam],
      responses: {
        "200": { description: "Saved client mappings." },
        "400": { description: "Invalid payload.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/fleet-devices/reconciliation": {
    get: {
      tags: ["Fleet & RMM"],
      operationId: "getTenantFleetReconciliation",
      summary: "Cross-source device reconciliation report comparing linked device sources against assigned tenant sources.",
      permission: FLEET_PERMISSIONS.fleetRead,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "200": { description: "Reconciliation report." },
        "403": { description: "Forbidden.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/fleet-devices": {
    get: {
      tags: ["Fleet & RMM"],
      operationId: "listTenantFleetDevices",
      summary: "List unified multi-surface fleet devices (workstations, servers, hypervisors, network, wireless) with sources and posture facts.",
      permission: FLEET_PERMISSIONS.fleetRead,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "200": { description: "Fleet device list." },
        "403": { description: "Forbidden.", ...errorResponse },
      },
    },
    post: {
      tags: ["Fleet & RMM"],
      operationId: "upsertTenantFleetDevice",
      summary: "Register or reconcile a multi-surface device from any source (manual, Intune, RMM, Auvik, agent).",
      permission: FLEET_PERMISSIONS.fleetWrite,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "201": { description: "Reconciled device." },
        "400": { description: "Invalid payload.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/fleet-devices/{deviceId}": {
    get: {
      tags: ["Fleet & RMM"],
      operationId: "getTenantFleetDevice",
      summary: "Get one unified fleet device with all source links and posture facts.",
      permission: FLEET_PERMISSIONS.fleetRead,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, deviceParam],
      responses: {
        "200": { description: "Fleet device detail." },
        "404": { description: "Device not found.", ...errorResponse },
      },
    },
    put: {
      tags: ["Fleet & RMM"],
      operationId: "updateTenantFleetDevice",
      summary: "Update metadata on a unified fleet device.",
      permission: FLEET_PERMISSIONS.fleetWrite,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, deviceParam],
      responses: {
        "200": { description: "Updated device." },
        "404": { description: "Device not found.", ...errorResponse },
      },
    },
    delete: {
      tags: ["Fleet & RMM"],
      operationId: "deleteTenantFleetDevice",
      summary: "Delete a unified fleet device and its source links and facts.",
      permission: FLEET_PERMISSIONS.fleetWrite,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, deviceParam],
      responses: {
        "204": { description: "Deleted." },
        "404": { description: "Device not found.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/fleet-devices/{deviceId}/facts": {
    post: {
      tags: ["Fleet & RMM"],
      operationId: "recordTenantFleetDeviceFact",
      summary: "Record a posture fact against a fleet device (feeds EPIC-042 framework rollup automatically).",
      permission: FLEET_PERMISSIONS.fleetWrite,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, deviceParam],
      responses: {
        "201": { description: "Recorded posture fact." },
        "404": { description: "Device not found.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/source-assignments": {
    get: {
      tags: ["Fleet & RMM"],
      operationId: "getTenantSourceAssignments",
      summary: "Get per-tenant assigned endpoint and network device sources.",
      permission: FLEET_PERMISSIONS.fleetRead,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "200": { description: "Assigned sources." },
      },
    },
    put: {
      tags: ["Fleet & RMM"],
      operationId: "putTenantSourceAssignments",
      summary: "Replace per-tenant assigned endpoint and network device sources.",
      permission: FLEET_PERMISSIONS.fleetWrite,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "200": { description: "Saved source assignments." },
      },
    },
  },
  "/tenants/{tenantId}/agents": {
    get: {
      tags: ["Portal Agents"],
      operationId: "listTenantAgents",
      summary: "List enrolled first-party portal agents and fleet check-in health for a tenant.",
      permission: FLEET_PERMISSIONS.agentsRead,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "200": { description: "Enrolled agents." },
      },
    },
  },
  "/tenants/{tenantId}/agents/enrolment-tokens": {
    get: {
      tags: ["Portal Agents"],
      operationId: "listTenantAgentTokens",
      summary: "List agent enrolment tokens for a tenant (hashes are never returned).",
      permission: FLEET_PERMISSIONS.agentsRead,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "200": { description: "Enrolment token metadata." },
      },
    },
    post: {
      tags: ["Portal Agents"],
      operationId: "createTenantAgentToken",
      summary: "Create a time-limited, use-capped agent enrolment token (plaintext returned once).",
      permission: FLEET_PERMISSIONS.agentsWrite,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "201": { description: "Created enrolment token." },
      },
    },
  },
  "/tenants/{tenantId}/agents/{agentId}/revoke": {
    post: {
      tags: ["Portal Agents"],
      operationId: "revokeTenantAgent",
      summary: "Immediately revoke a portal agent's per-device credential.",
      permission: FLEET_PERMISSIONS.agentsWrite,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, agentParam],
      responses: {
        "200": { description: "Revoked agent." },
        "404": { description: "Agent not found.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/agents/{agentId}/role": {
    put: {
      tags: ["Portal Agents"],
      operationId: "setTenantAgentRole",
      summary: "Set an agent's role (endpoint or network collector).",
      permission: FLEET_PERMISSIONS.agentsWrite,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, agentParam],
      responses: {
        "200": { description: "Updated agent." },
        "404": { description: "Agent not found.", ...errorResponse },
      },
    },
  },
  "/integrations/rmm/connections/{connectionId}/scripts": {
    get: {
      tags: ["Fleet & RMM"],
      operationId: "listRmmConnectionScripts",
      summary: "List discovered and allow-listed RMM scripts for a connection.",
      permission: FLEET_PERMISSIONS.rmmRead,
      security: [{ bearerAuth: [] }],
      parameters: [connectionParam],
      responses: { "200": { description: "RMM scripts list." } },
    },
  },
  "/integrations/rmm/connections/{connectionId}/scripts/sync": {
    post: {
      tags: ["Fleet & RMM"],
      operationId: "syncRmmConnectionScripts",
      summary: "Sync script catalog from the RMM vendor (all new scripts default to unapproved).",
      permission: FLEET_PERMISSIONS.rmmWrite,
      security: [{ bearerAuth: [] }],
      parameters: [connectionParam],
      responses: { "200": { description: "Synced RMM scripts." } },
    },
  },
  "/integrations/rmm/connections/{connectionId}/scripts/{scriptId}": {
    put: {
      tags: ["Fleet & RMM"],
      operationId: "setRmmScriptApproval",
      summary: "Approve or revoke an RMM script on the connection's allow-list.",
      permission: FLEET_PERMISSIONS.rmmWrite,
      security: [{ bearerAuth: [] }],
      parameters: [connectionParam, scriptParam],
      responses: {
        "200": { description: "Updated script allow-list state." },
        "404": { description: "Script not found.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/fleet-devices/{deviceId}/rmm-dispatches": {
    get: {
      tags: ["Fleet & RMM"],
      operationId: "listDeviceRmmDispatches",
      summary: "List audited RMM script dispatches and Evidence Locker artifact links for a device.",
      permission: FLEET_PERMISSIONS.fleetRead,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, deviceParam],
      responses: { "200": { description: "Device RMM dispatch history." } },
    },
  },
  "/tenants/{tenantId}/fleet-devices/{deviceId}/rmm-dispatch": {
    post: {
      tags: ["Fleet & RMM"],
      operationId: "dispatchDeviceRmmScript",
      summary: "Dispatch an approved allow-listed RMM script to a device (gated by connection toggle, allow-list, and separate RBAC permission; archives output in Evidence Locker).",
      permission: FLEET_PERMISSIONS.rmmDispatch,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, deviceParam],
      responses: {
        "201": { description: "Script dispatched and audited." },
        "403": { description: "Dispatch disabled, script unapproved, or missing permission.", ...errorResponse },
      },
    },
  },
  "/agent/enrol": {
    post: {
      tags: ["Portal Agents"],
      operationId: "enrolPortalAgent",
      summary: "Exchange a tenant-scoped enrolment token for a per-device agent credential (EPIC-048).",
      permission: "Public",
      responses: {
        "201": { description: "Agent enrolled and per-device secret issued." },
        "401": { description: "Invalid, expired, or exhausted token.", ...errorResponse },
      },
    },
  },
  "/agent/checkin": {
    post: {
      tags: ["Portal Agents"],
      operationId: "checkinPortalAgent",
      summary: "Submit read-only endpoint/server posture facts and findings using X-Agent-Token credential (EPIC-048).",
      permission: "Public",
      responses: {
        "200": { description: "Check-in accepted." },
        "401": { description: "Invalid or revoked agent credential.", ...errorResponse },
      },
    },
  },
  "/agent/evidence": {
    post: {
      tags: ["Portal Agents"],
      operationId: "uploadPortalAgentEvidence",
      summary: "Upload a read-only on-device evidence artifact straight into the tenant's Evidence Locker using X-Agent-Token (EPIC-048).",
      permission: "Public",
      responses: {
        "201": { description: "Evidence artifact archived with SHA-256 integrity." },
        "400": { description: "Validation or SHA-256 mismatch.", ...errorResponse },
        "401": { description: "Invalid or revoked agent credential.", ...errorResponse },
      },
    },
  },
  "/agent-releases": {
    get: {
      tags: ["Portal Agents"],
      operationId: "listPortalAgentReleases",
      summary: "List signed portal agent release channels (pilot and all) and promotion history.",
      permission: FLEET_PERMISSIONS.agentsRead,
      security: [{ bearerAuth: [] }],
      responses: {
        "200": { description: "Release channels and history." },
      },
    },
    put: {
      tags: ["Portal Agents"],
      operationId: "putPortalAgentRelease",
      summary: "Publish a signed agent release to a channel or promote pilot -> all.",
      permission: FLEET_PERMISSIONS.agentsWrite,
      security: [{ bearerAuth: [] }],
      responses: {
        "200": { description: "Updated release channel." },
        "400": { description: "Invalid or unsigned artifact.", ...errorResponse },
      },
    },
  },
} as const;
