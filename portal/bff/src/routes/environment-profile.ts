// Per-client Environment Profile routes (MASTER_PLAN Phase 4A):
//
//   GET /v1/tenants/:tenantId/environment-profile   read saved profile (or MSP defaults)
//   PUT /v1/tenants/:tenantId/environment-profile   save active surfaces & vendor stack
//
// Reads require Tenant.Administration.Read and writes require Tenant.Administration.ReadWrite,
// both intersected with the caller's tenant scope.
import {
  defaultTenantEnvironmentProfile,
  isEndpointManagementMode,
  isEnvironmentSurface,
  isFirewallVendor,
  isHypervisorVendor,
  isNetworkWirelessVendor,
  isRegulatedFlag,
  isServerOsMode,
  type EnvironmentSurface,
  type RegulatedFlag,
  type TenantEnvironmentProfile,
} from "@m365-assess/contracts/environment-profile";
import { AppError, ErrorCodes } from "../errors.js";
import { requireScopeAccess, type Caller, type ScopeAccessCheck } from "../rbac/authorize.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";

export const ENVIRONMENT_PROFILE_PATH = "/v1/tenants/:tenantId/environment-profile";

export const ENVIRONMENT_PROFILE_PERMISSIONS = {
  read: "Tenant.Administration.Read",
  write: "Tenant.Administration.ReadWrite",
} as const;

export const ENVIRONMENT_PROFILE_UNAUTHENTICATED = "request.unauthenticated";

const MAX_NOTES_LENGTH = 4_000;
const MAX_OFFICE_COUNT = 10_000;

export interface EnvironmentProfileStoreRecord {
  readonly tenantId: string;
  readonly surfaces: readonly string[];
  readonly endpointManagement: string;
  readonly hasOnPremServers: boolean;
  readonly serverOs: string;
  readonly hypervisor: string;
  readonly firewallVendor: string;
  readonly networkWirelessVendor: string;
  readonly officeCount: number;
  readonly regulatedFlags: readonly string[];
  readonly notes: string;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

export interface EnvironmentProfileStore {
  getProfile(tenantId: string): Promise<EnvironmentProfileStoreRecord | undefined>;
  upsertProfile(input: {
    tenantId: string;
    surfaces: string[];
    endpointManagement: string;
    hasOnPremServers: boolean;
    serverOs: string;
    hypervisor: string;
    firewallVendor: string;
    networkWirelessVendor: string;
    officeCount: number;
    regulatedFlags: string[];
    notes: string;
    updatedBy: string;
    updatedAt?: string;
  }): Promise<EnvironmentProfileStoreRecord>;
}

export interface EnvironmentProfileRouteOptions {
  /** Client-aware scope guard (T-0998): accepts a Client ID the caller reaches via any of its tenants. */
  readonly canAccessScope?: ScopeAccessCheck;
  readonly store: EnvironmentProfileStore;
  readonly resolveCaller: (ctx: RequestContext) => Caller | undefined;
  readonly authorize?: (caller: Caller, permission: string) => void | Promise<void>;
  readonly now?: () => string;
}

function requireCaller(options: EnvironmentProfileRouteOptions, ctx: RequestContext): Caller {
  const caller = options.resolveCaller(ctx);
  if (!caller) throw new AppError(ENVIRONMENT_PROFILE_UNAUTHENTICATED, "authentication required", 401);
  return caller;
}

async function authorize(
  options: EnvironmentProfileRouteOptions,
  caller: Caller,
  permission: string,
): Promise<void> {
  if (options.authorize) {
    await options.authorize(caller, permission);
    return;
  }
  const permissions = caller.permissions ?? [];
  if (!permissions.includes(permission) && !permissions.includes("*")) {
    throw new AppError(ErrorCodes.forbidden, `forbidden: missing ${permission}`, 403);
  }
}

function invalid(field: string, message: string): AppError {
  return new AppError(ErrorCodes.validationFailed, message, 400, [{ field, reason: "invalid" }]);
}

function requireParam(ctx: RequestContext, name: string): string {
  const value = ctx.params[name];
  if (!value) throw invalid(name, `missing route parameter '${name}'`);
  return value;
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

export function hydrateEnvironmentProfile(
  tenantId: string,
  record: EnvironmentProfileStoreRecord | undefined,
): TenantEnvironmentProfile {
  const fallback = defaultTenantEnvironmentProfile(tenantId);
  if (!record) return fallback;
  const surfaces = record.surfaces.filter(isEnvironmentSurface);
  const regulatedFlags = record.regulatedFlags.filter(isRegulatedFlag);
  return {
    tenantId,
    surfaces: surfaces.length > 0 ? surfaces : fallback.surfaces,
    endpointManagement: isEndpointManagementMode(record.endpointManagement)
      ? record.endpointManagement
      : fallback.endpointManagement,
    hasOnPremServers: Boolean(record.hasOnPremServers),
    serverOs: isServerOsMode(record.serverOs) ? record.serverOs : fallback.serverOs,
    hypervisor: isHypervisorVendor(record.hypervisor) ? record.hypervisor : fallback.hypervisor,
    firewallVendor: isFirewallVendor(record.firewallVendor) ? record.firewallVendor : fallback.firewallVendor,
    networkWirelessVendor: isNetworkWirelessVendor(record.networkWirelessVendor)
      ? record.networkWirelessVendor
      : fallback.networkWirelessVendor,
    officeCount: Number.isInteger(record.officeCount) && record.officeCount >= 1 ? record.officeCount : 1,
    regulatedFlags,
    notes: record.notes ?? "",
    isDefault: false,
    updatedBy: record.updatedBy,
    updatedAt: record.updatedAt,
  };
}

export function createEnvironmentProfileRoutes(options: EnvironmentProfileRouteOptions): Route[] {
  const now = options.now ?? (() => new Date().toISOString());

  async function handleGet(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, ENVIRONMENT_PROFILE_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const record = await options.store.getProfile(tenantId);
    return { status: 200, body: hydrateEnvironmentProfile(tenantId, record) };
  }

  async function handlePut(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, ENVIRONMENT_PROFILE_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    requireScopeAccess(caller, tenantId, options.canAccessScope);

    const body = bodyRecord(ctx);

    if (!Array.isArray(body["surfaces"]) || body["surfaces"].length === 0) {
      throw invalid("surfaces", "surfaces must be a non-empty array of environment surfaces");
    }
    const surfaceSet = new Set<EnvironmentSurface>();
    for (const item of body["surfaces"]) {
      if (!isEnvironmentSurface(item)) {
        throw invalid("surfaces", `unknown environment surface: ${String(item)}`);
      }
      surfaceSet.add(item);
    }

    if (!isEndpointManagementMode(body["endpointManagement"])) {
      throw invalid("endpointManagement", "invalid endpointManagement mode");
    }
    if (typeof body["hasOnPremServers"] !== "boolean") {
      throw invalid("hasOnPremServers", "hasOnPremServers must be a boolean");
    }
    if (!isServerOsMode(body["serverOs"])) {
      throw invalid("serverOs", "invalid serverOs mode");
    }
    if (!isHypervisorVendor(body["hypervisor"])) {
      throw invalid("hypervisor", "invalid hypervisor vendor");
    }
    if (!isFirewallVendor(body["firewallVendor"])) {
      throw invalid("firewallVendor", "invalid firewallVendor");
    }
    if (!isNetworkWirelessVendor(body["networkWirelessVendor"])) {
      throw invalid("networkWirelessVendor", "invalid networkWirelessVendor");
    }

    const rawOfficeCount = body["officeCount"] ?? 1;
    if (
      typeof rawOfficeCount !== "number" ||
      !Number.isInteger(rawOfficeCount) ||
      rawOfficeCount < 1 ||
      rawOfficeCount > MAX_OFFICE_COUNT
    ) {
      throw invalid("officeCount", `officeCount must be an integer between 1 and ${MAX_OFFICE_COUNT}`);
    }

    const rawFlags = body["regulatedFlags"] ?? [];
    if (!Array.isArray(rawFlags)) {
      throw invalid("regulatedFlags", "regulatedFlags must be an array");
    }
    const flagSet = new Set<RegulatedFlag>();
    for (const item of rawFlags) {
      if (!isRegulatedFlag(item)) {
        throw invalid("regulatedFlags", `unknown regulated flag: ${String(item)}`);
      }
      flagSet.add(item);
    }

    const rawNotes = body["notes"] ?? "";
    if (typeof rawNotes !== "string" || rawNotes.length > MAX_NOTES_LENGTH) {
      throw invalid("notes", `notes must be a string up to ${MAX_NOTES_LENGTH} characters`);
    }

    // Keep server/hypervisor surface flags coherent with explicit toggles so downstream
    // scoping rules never disagree with the saved toggles.
    const hasOnPremServers = body["hasOnPremServers"];
    const serverOs = hasOnPremServers ? body["serverOs"] : "none";
    if (hasOnPremServers) {
      if (serverOs === "windows" || serverOs === "both") surfaceSet.add("server-windows");
      if (serverOs === "linux" || serverOs === "both") surfaceSet.add("server-linux");
      if (serverOs === "windows") surfaceSet.delete("server-linux");
      if (serverOs === "linux") surfaceSet.delete("server-windows");
    } else {
      surfaceSet.delete("server-windows");
      surfaceSet.delete("server-linux");
    }
    if (body["hypervisor"] !== "none") {
      surfaceSet.add("hypervisor");
    } else {
      surfaceSet.delete("hypervisor");
    }

    const saved = await options.store.upsertProfile({
      tenantId,
      surfaces: Array.from(surfaceSet),
      endpointManagement: body["endpointManagement"],
      hasOnPremServers,
      serverOs,
      hypervisor: body["hypervisor"],
      firewallVendor: body["firewallVendor"],
      networkWirelessVendor: body["networkWirelessVendor"],
      officeCount: rawOfficeCount,
      regulatedFlags: Array.from(flagSet),
      notes: rawNotes.trim(),
      updatedBy: caller.userId ?? "system",
      updatedAt: now(),
    });

    return { status: 200, body: hydrateEnvironmentProfile(tenantId, saved) };
  }

  return [
    { method: "GET", path: ENVIRONMENT_PROFILE_PATH, handler: handleGet },
    { method: "PUT", path: ENVIRONMENT_PROFILE_PATH, handler: handlePut },
  ];
}

const errorResponse = { content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };
const tenantParam = { name: "tenantId", in: "path", required: true, schema: { type: "string" } };

/** OpenAPI fragment; permission registry derives route permissions from it. */
export const ENVIRONMENT_PROFILE_OPENAPI = {
  "/tenants/{tenantId}/environment-profile": {
    get: {
      tags: ["Tenants"],
      operationId: "getTenantEnvironmentProfile",
      summary: "Get the tenant's Environment Profile (active surfaces and vendor stack), or MSP defaults if not yet saved.",
      permission: ENVIRONMENT_PROFILE_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "200": { description: "Tenant Environment Profile." },
        "403": { description: "Missing permission or tenant out of scope.", ...errorResponse },
      },
    },
    put: {
      tags: ["Tenants"],
      operationId: "putTenantEnvironmentProfile",
      summary: "Save the tenant's Environment Profile (active surfaces, firewall/wireless/hypervisor vendors, server OS, regulated flags).",
      permission: ENVIRONMENT_PROFILE_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "200": { description: "Saved Environment Profile." },
        "400": { description: "Invalid field.", ...errorResponse },
        "403": { description: "Missing permission or tenant out of scope.", ...errorResponse },
      },
    },
  },
} as const;
