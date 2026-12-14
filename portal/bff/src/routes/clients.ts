// First-class MSP Clients routes (1 Client -> 0..N M365 Tenants).
//
//   GET    /v1/clients                                        list clients visible to caller
//   POST   /v1/clients                                        create a client (0..N linked M365 tenants)
//   GET    /v1/clients/:clientId                              client detail (profile, sites, tenants, scopes, counts)
//   PATCH  /v1/clients/:clientId                              update client profile, contacts, sites, status
//   DELETE /v1/clients/:clientId                              soft-delete client (releases tenant links)
//   POST   /v1/clients/:clientId/tenants                      link an M365 tenant (role, CUI boundary, compliance scope)
//   PATCH  /v1/clients/:clientId/tenants/:tenantId            update tenant link metadata
//   DELETE /v1/clients/:clientId/tenants/:tenantId            unlink tenant from client
//   PUT    /v1/clients/:clientId/framework-scopes/:frameworkId set per-framework M365 tenant scope
//   DELETE /v1/clients/:clientId/framework-scopes/:frameworkId reset per-framework M365 tenant scope
import {
  isClientStatus,
  isClientTenantRole,
  type ClientDetailView,
  type ClientFrameworkScopeRecord,
  type ClientSite,
  type ClientStatus,
  type ClientTenantLink,
  type ClientTenantRole,
} from "@m365-assess/contracts/clients";
import {
  ClientTenantAlreadyLinkedError,
  type ClientCreateInput,
  type ClientFrameworkScopeInput,
  type ClientListOptions,
  type ClientTenantLinkInput,
  type ClientUpdateInput,
} from "@m365-assess/db";
import { AppError, ErrorCodes } from "../errors.js";
import { requireTenantInScope, type Caller } from "../rbac/authorize.js";
import { isTenantAllowed } from "../rbac/scope.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";

export const CLIENTS_PATH = "/v1/clients";
export const CLIENT_PATH = "/v1/clients/:clientId";
export const CLIENT_TENANTS_PATH = "/v1/clients/:clientId/tenants";
export const CLIENT_TENANT_ITEM_PATH = "/v1/clients/:clientId/tenants/:tenantId";
export const CLIENT_FRAMEWORK_SCOPE_PATH = "/v1/clients/:clientId/framework-scopes/:frameworkId";

export const CLIENTS_PERMISSIONS = {
  read: "Tenant.Administration.Read",
  write: "Tenant.Administration.ReadWrite",
} as const;

export const CLIENT_NOT_FOUND = "client.not_found";
export const CLIENT_TENANT_CONFLICT = "client.tenant_already_linked";
export const CLIENTS_UNAUTHENTICATED = "request.unauthenticated";

export interface ClientsStore {
  listClients(options?: ClientListOptions): ClientDetailView[];
  getClient(clientId: string, options?: { includeDeleted?: boolean }): ClientDetailView | undefined;
  createClient(input: ClientCreateInput): ClientDetailView;
  updateClient(clientId: string, input: ClientUpdateInput): ClientDetailView | undefined;
  softDeleteClient(clientId: string, actor: string, timestamp?: string): boolean;
  linkTenant(input: ClientTenantLinkInput): ClientTenantLink;
  unlinkTenant(clientId: string, tenantId: string, actor: string, timestamp?: string): boolean;
  upsertFrameworkScope(input: ClientFrameworkScopeInput): ClientFrameworkScopeRecord;
  deleteFrameworkScope(clientId: string, frameworkId: string, actor: string, timestamp?: string): boolean;
}

export interface ClientsRouteOptions {
  readonly store: ClientsStore;
  readonly resolveCaller: (ctx: RequestContext) => Caller | undefined;
  readonly authorize?: (caller: Caller, permission: string) => void | Promise<void>;
  readonly readBody?: (ctx: RequestContext) => unknown;
  readonly now?: () => string;
}

type JsonObject = Record<string, unknown>;

function invalid(field: string, message: string): AppError {
  return new AppError(ErrorCodes.validationFailed, message, 400, [{ field, reason: "invalid" }]);
}

function requireCaller(options: ClientsRouteOptions, ctx: RequestContext): Caller {
  const caller = options.resolveCaller(ctx);
  if (!caller) throw new AppError(CLIENTS_UNAUTHENTICATED, "authentication required", 401);
  return caller;
}

async function authorize(options: ClientsRouteOptions, caller: Caller, permission: string): Promise<void> {
  if (options.authorize) {
    await options.authorize(caller, permission);
    return;
  }
  const perms = caller.permissions ?? [];
  if (!perms.includes(permission) && !perms.includes("*")) {
    throw new AppError(ErrorCodes.forbidden, `forbidden: missing ${permission}`, 403);
  }
}

function readJsonObject(ctx: RequestContext, readBody: (ctx: RequestContext) => unknown): JsonObject {
  let body = readBody(ctx);
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      throw invalid("body", "request body must be valid JSON");
    }
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw invalid("body", "request body must be a JSON object");
  }
  return body as JsonObject;
}

function parseOptionalText(value: unknown, field: string, maxLen = 500): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") throw invalid(field, `${field} must be a string`);
  const trimmed = value.trim();
  if (trimmed.length > maxLen) throw invalid(field, `${field} exceeds maximum length of ${maxLen}`);
  return trimmed.length === 0 ? null : trimmed;
}

function parseSites(value: unknown): ClientSite[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw invalid("sites", "sites must be an array");
  if (value.length > 50) throw invalid("sites", "at most 50 sites are allowed");
  return value.map((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw invalid(`sites[${idx}]`, "each site must be an object");
    }
    const obj = item as JsonObject;
    const name = typeof obj["name"] === "string" ? obj["name"].trim() : "";
    if (!name || name.length > 200) {
      throw invalid(`sites[${idx}].name`, "site name must be 1–200 characters");
    }
    return {
      id: typeof obj["id"] === "string" ? obj["id"].trim() : "",
      name,
      address: parseOptionalText(obj["address"], `sites[${idx}].address`, 300) ?? null,
      cityState: parseOptionalText(obj["cityState"], `sites[${idx}].cityState`, 120) ?? null,
      isPrimary: Boolean(obj["isPrimary"]),
      notes: parseOptionalText(obj["notes"], `sites[${idx}].notes`, 1000) ?? null,
    };
  });
}

function parseTags(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw invalid("tags", "tags must be an array of strings");
  if (value.length > 30) throw invalid("tags", "at most 30 tags are allowed");
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") throw invalid("tags", "each tag must be a string");
    const trimmed = item.trim();
    if (trimmed.length > 64) throw invalid("tags", "tag exceeds 64 characters");
    if (trimmed.length > 0) out.push(trimmed);
  }
  return out;
}

function isClientVisibleToCaller(caller: Caller, client: ClientDetailView): boolean {
  if (caller.tenantScope.all) return true;
  if (isTenantAllowed(caller.tenantScope, client.id)) return true;
  return client.tenants.some((t) => isTenantAllowed(caller.tenantScope, t.tenantId));
}

function requireClientAccess(caller: Caller, client: ClientDetailView, mode: "read" | "write"): void {
  if (caller.tenantScope.all) return;
  if (mode === "read") {
    if (isClientVisibleToCaller(caller, client)) return;
  } else {
    if (
      isTenantAllowed(caller.tenantScope, client.id) ||
      (client.tenants.length > 0 && client.tenants.every((t) => isTenantAllowed(caller.tenantScope, t.tenantId)))
    ) {
      return;
    }
  }
  throw new AppError(ErrorCodes.forbidden, `client '${client.id}' is outside caller scope`, 403);
}

function actorOf(caller: Caller): string {
  return caller.userId ?? "operator";
}

export function createClientsRoutes(options: ClientsRouteOptions): Route[] {
  const readBody = options.readBody ?? ((ctx) => (ctx as RequestContext & { body?: unknown }).body);
  const now = options.now ?? (() => new Date().toISOString());

  function requireExistingClient(clientId: string): ClientDetailView {
    if (!clientId || clientId.trim().length === 0) {
      throw new AppError(CLIENT_NOT_FOUND, "client not found", 404);
    }
    const client = options.store.getClient(clientId);
    if (!client) {
      throw new AppError(CLIENT_NOT_FOUND, `client '${clientId}' was not found`, 404);
    }
    return client;
  }

  return [
    {
      method: "GET",
      path: CLIENTS_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, CLIENTS_PERMISSIONS.read);
        const statusParam = ctx.query.get("status");
        let status: ClientStatus | undefined;
        if (statusParam && statusParam.length > 0) {
          if (!isClientStatus(statusParam)) {
            throw invalid("status", "status must be active, onboarding, paused, or archived");
          }
          status = statusParam;
        }
        const search = ctx.query.get("search") ?? undefined;
        const all = options.store.listClients({ status, search });
        const visible = all.filter((c) => isClientVisibleToCaller(caller, c));
        return { status: 200, body: { items: visible, total: visible.length } };
      },
    },
    {
      method: "POST",
      path: CLIENTS_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, CLIENTS_PERMISSIONS.write);
        if (!caller.tenantScope.all) {
          throw new AppError(ErrorCodes.forbidden, "creating a client requires global scope", 403);
        }
        const body = readJsonObject(ctx, readBody);
        const displayName = parseOptionalText(body["displayName"], "displayName", 200);
        if (!displayName) {
          throw invalid("displayName", "displayName is required");
        }
        let status: ClientStatus = "active";
        if (body["status"] !== undefined) {
          if (!isClientStatus(body["status"])) {
            throw invalid("status", "status must be active, onboarding, paused, or archived");
          }
          status = body["status"];
        }
        const notes = body["notes"] === undefined ? "" : parseOptionalText(body["notes"], "notes", 10_000) ?? "";
        const timestamp = now();
        const actor = actorOf(caller);

        const created = options.store.createClient({
          displayName,
          legalName: parseOptionalText(body["legalName"], "legalName", 250) ?? null,
          status,
          serviceTier: parseOptionalText(body["serviceTier"], "serviceTier", 100) ?? null,
          industry: parseOptionalText(body["industry"], "industry", 100) ?? null,
          primaryContactName: parseOptionalText(body["primaryContactName"], "primaryContactName", 150) ?? null,
          primaryContactEmail: parseOptionalText(body["primaryContactEmail"], "primaryContactEmail", 200) ?? null,
          primaryContactPhone: parseOptionalText(body["primaryContactPhone"], "primaryContactPhone", 60) ?? null,
          securityContactName: parseOptionalText(body["securityContactName"], "securityContactName", 150) ?? null,
          securityContactEmail: parseOptionalText(body["securityContactEmail"], "securityContactEmail", 200) ?? null,
          defaultPolicyApproverName:
            parseOptionalText(body["defaultPolicyApproverName"], "defaultPolicyApproverName", 150) ?? null,
          defaultPolicyApproverTitle:
            parseOptionalText(body["defaultPolicyApproverTitle"], "defaultPolicyApproverTitle", 150) ?? null,
          sites: parseSites(body["sites"]) ?? [],
          tags: parseTags(body["tags"]) ?? [],
          notes,
          actor,
          timestamp,
        });

        // Optionally link initial M365 tenants on create
        if (Array.isArray(body["initialTenants"])) {
          for (const rawLink of body["initialTenants"]) {
            if (!rawLink || typeof rawLink !== "object") continue;
            const linkObj = rawLink as JsonObject;
            const tenantId = typeof linkObj["tenantId"] === "string" ? linkObj["tenantId"].trim() : "";
            if (!tenantId) continue;
            const role: ClientTenantRole = isClientTenantRole(linkObj["role"]) ? linkObj["role"] : "primary";
            try {
              options.store.linkTenant({
                clientId: created.id,
                tenantId,
                label: typeof linkObj["label"] === "string" ? linkObj["label"].trim() : "",
                role,
                isPrimary: typeof linkObj["isPrimary"] === "boolean" ? linkObj["isPrimary"] : undefined,
                inComplianceScope:
                  typeof linkObj["inComplianceScope"] === "boolean" ? linkObj["inComplianceScope"] : true,
                isCuiBoundary: typeof linkObj["isCuiBoundary"] === "boolean" ? linkObj["isCuiBoundary"] : undefined,
                actor,
                timestamp,
              });
            } catch (err) {
              if (err instanceof ClientTenantAlreadyLinkedError) {
                throw new AppError(CLIENT_TENANT_CONFLICT, err.message, 409);
              }
              throw err;
            }
          }
        }

        return { status: 201, body: options.store.getClient(created.id) ?? created };
      },
    },
    {
      method: "GET",
      path: CLIENT_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, CLIENTS_PERMISSIONS.read);
        const client = requireExistingClient(ctx.params["clientId"] ?? "");
        requireClientAccess(caller, client, "read");
        return { status: 200, body: client };
      },
    },
    {
      method: "PATCH",
      path: CLIENT_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, CLIENTS_PERMISSIONS.write);
        const client = requireExistingClient(ctx.params["clientId"] ?? "");
        requireClientAccess(caller, client, "write");
        const body = readJsonObject(ctx, readBody);

        const update: ClientUpdateInput = {
          actor: actorOf(caller),
          timestamp: now(),
        };
        if (body["displayName"] !== undefined) {
          const dn = parseOptionalText(body["displayName"], "displayName", 200);
          if (!dn) throw invalid("displayName", "displayName cannot be empty");
          update.displayName = dn;
        }
        if (body["legalName"] !== undefined) {
          update.legalName = parseOptionalText(body["legalName"], "legalName", 250) ?? null;
        }
        if (body["status"] !== undefined) {
          if (!isClientStatus(body["status"])) {
            throw invalid("status", "status must be active, onboarding, paused, or archived");
          }
          update.status = body["status"];
        }
        if (body["serviceTier"] !== undefined) {
          update.serviceTier = parseOptionalText(body["serviceTier"], "serviceTier", 100) ?? null;
        }
        if (body["industry"] !== undefined) {
          update.industry = parseOptionalText(body["industry"], "industry", 100) ?? null;
        }
        if (body["primaryContactName"] !== undefined) {
          update.primaryContactName = parseOptionalText(body["primaryContactName"], "primaryContactName", 150) ?? null;
        }
        if (body["primaryContactEmail"] !== undefined) {
          update.primaryContactEmail =
            parseOptionalText(body["primaryContactEmail"], "primaryContactEmail", 200) ?? null;
        }
        if (body["primaryContactPhone"] !== undefined) {
          update.primaryContactPhone =
            parseOptionalText(body["primaryContactPhone"], "primaryContactPhone", 60) ?? null;
        }
        if (body["securityContactName"] !== undefined) {
          update.securityContactName =
            parseOptionalText(body["securityContactName"], "securityContactName", 150) ?? null;
        }
        if (body["securityContactEmail"] !== undefined) {
          update.securityContactEmail =
            parseOptionalText(body["securityContactEmail"], "securityContactEmail", 200) ?? null;
        }
        if (body["defaultPolicyApproverName"] !== undefined) {
          update.defaultPolicyApproverName =
            parseOptionalText(body["defaultPolicyApproverName"], "defaultPolicyApproverName", 150) ?? null;
        }
        if (body["defaultPolicyApproverTitle"] !== undefined) {
          update.defaultPolicyApproverTitle =
            parseOptionalText(body["defaultPolicyApproverTitle"], "defaultPolicyApproverTitle", 150) ?? null;
        }
        if (body["sites"] !== undefined) {
          update.sites = parseSites(body["sites"]);
        }
        if (body["tags"] !== undefined) {
          update.tags = parseTags(body["tags"]);
        }
        if (body["notes"] !== undefined) {
          update.notes = parseOptionalText(body["notes"], "notes", 10_000) ?? "";
        }

        const updated = options.store.updateClient(client.id, update);
        if (!updated) throw new AppError(CLIENT_NOT_FOUND, `client '${client.id}' was not found`, 404);
        return { status: 200, body: updated };
      },
    },
    {
      method: "DELETE",
      path: CLIENT_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, CLIENTS_PERMISSIONS.write);
        const client = requireExistingClient(ctx.params["clientId"] ?? "");
        requireClientAccess(caller, client, "write");
        const removed = options.store.softDeleteClient(client.id, actorOf(caller), now());
        if (!removed) throw new AppError(CLIENT_NOT_FOUND, `client '${client.id}' was not found`, 404);
        return { status: 204 };
      },
    },
    {
      method: "POST",
      path: CLIENT_TENANTS_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, CLIENTS_PERMISSIONS.write);
        const client = requireExistingClient(ctx.params["clientId"] ?? "");
        requireClientAccess(caller, client, "write");
        const body = readJsonObject(ctx, readBody);
        const tenantId = parseOptionalText(body["tenantId"], "tenantId", 128);
        if (!tenantId) throw invalid("tenantId", "tenantId is required");
        requireTenantInScope(caller, tenantId);

        let role: ClientTenantRole = "primary";
        if (body["role"] !== undefined) {
          if (!isClientTenantRole(body["role"])) {
            throw invalid("role", "invalid tenant role");
          }
          role = body["role"];
        }

        try {
          const link = options.store.linkTenant({
            clientId: client.id,
            tenantId,
            label: parseOptionalText(body["label"], "label", 150) ?? "",
            role,
            isPrimary: typeof body["isPrimary"] === "boolean" ? body["isPrimary"] : undefined,
            inComplianceScope:
              typeof body["inComplianceScope"] === "boolean" ? body["inComplianceScope"] : undefined,
            isCuiBoundary: typeof body["isCuiBoundary"] === "boolean" ? body["isCuiBoundary"] : undefined,
            actor: actorOf(caller),
            timestamp: now(),
          });
          return { status: 201, body: link };
        } catch (err) {
          if (err instanceof ClientTenantAlreadyLinkedError) {
            throw new AppError(CLIENT_TENANT_CONFLICT, err.message, 409);
          }
          throw err;
        }
      },
    },
    {
      method: "PATCH",
      path: CLIENT_TENANT_ITEM_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, CLIENTS_PERMISSIONS.write);
        const client = requireExistingClient(ctx.params["clientId"] ?? "");
        requireClientAccess(caller, client, "write");
        const tenantId = (ctx.params["tenantId"] ?? "").trim();
        if (!tenantId) throw invalid("tenantId", "tenantId is required");
        requireTenantInScope(caller, tenantId);
        if (!client.tenants.some((t) => t.tenantId === tenantId)) {
          throw new AppError(CLIENT_NOT_FOUND, `tenant '${tenantId}' is not linked to client '${client.id}'`, 404);
        }

        const body = readJsonObject(ctx, readBody);
        let role: ClientTenantRole | undefined;
        if (body["role"] !== undefined) {
          if (!isClientTenantRole(body["role"])) throw invalid("role", "invalid tenant role");
          role = body["role"];
        }

        const updated = options.store.linkTenant({
          clientId: client.id,
          tenantId,
          label: body["label"] !== undefined ? (parseOptionalText(body["label"], "label", 150) ?? "") : undefined,
          role,
          isPrimary: typeof body["isPrimary"] === "boolean" ? body["isPrimary"] : undefined,
          inComplianceScope:
            typeof body["inComplianceScope"] === "boolean" ? body["inComplianceScope"] : undefined,
          isCuiBoundary: typeof body["isCuiBoundary"] === "boolean" ? body["isCuiBoundary"] : undefined,
          actor: actorOf(caller),
          timestamp: now(),
        });
        return { status: 200, body: updated };
      },
    },
    {
      method: "DELETE",
      path: CLIENT_TENANT_ITEM_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, CLIENTS_PERMISSIONS.write);
        const client = requireExistingClient(ctx.params["clientId"] ?? "");
        requireClientAccess(caller, client, "write");
        const tenantId = (ctx.params["tenantId"] ?? "").trim();
        requireTenantInScope(caller, tenantId);
        const removed = options.store.unlinkTenant(client.id, tenantId, actorOf(caller), now());
        if (!removed) {
          throw new AppError(CLIENT_NOT_FOUND, `tenant '${tenantId}' is not linked to client '${client.id}'`, 404);
        }
        return { status: 204 };
      },
    },
    {
      method: "PUT",
      path: CLIENT_FRAMEWORK_SCOPE_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, CLIENTS_PERMISSIONS.write);
        const client = requireExistingClient(ctx.params["clientId"] ?? "");
        requireClientAccess(caller, client, "write");
        const frameworkId = (ctx.params["frameworkId"] ?? "").trim();
        if (!frameworkId) throw invalid("frameworkId", "frameworkId is required");

        const body = readJsonObject(ctx, readBody);
        const rawIds = body["tenantIds"];
        if (rawIds !== undefined && !Array.isArray(rawIds)) {
          throw invalid("tenantIds", "tenantIds must be an array of strings");
        }
        const tenantIds = (rawIds ?? []).filter((id): id is string => typeof id === "string" && id.trim().length > 0);
        const enclaveOnly = body["enclaveOnly"] === true;

        const saved = options.store.upsertFrameworkScope({
          clientId: client.id,
          frameworkId,
          tenantIds,
          enclaveOnly,
          actor: actorOf(caller),
          timestamp: now(),
        });
        return { status: 200, body: saved };
      },
    },
    {
      method: "DELETE",
      path: CLIENT_FRAMEWORK_SCOPE_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = requireCaller(options, ctx);
        await authorize(options, caller, CLIENTS_PERMISSIONS.write);
        const client = requireExistingClient(ctx.params["clientId"] ?? "");
        requireClientAccess(caller, client, "write");
        const frameworkId = (ctx.params["frameworkId"] ?? "").trim();
        options.store.deleteFrameworkScope(client.id, frameworkId, actorOf(caller), now());
        return { status: 204 };
      },
    },
  ];
}

export const CLIENTS_OPENAPI = {
  "/clients": {
    get: {
      operationId: "listClients",
      summary: "List MSP clients visible to the caller",
      permission: CLIENTS_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: "status", in: "query", required: false, schema: { type: "string" } },
        { name: "search", in: "query", required: false, schema: { type: "string" } },
      ],
      responses: {
        "200": { description: "List of clients with linked tenants, framework scopes, and summary counts." },
        "401": { description: "Authentication required." },
      },
    },
    post: {
      operationId: "createClient",
      summary: "Create a new MSP client profile (supports 0..N linked M365 tenants)",
      permission: CLIENTS_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      responses: {
        "201": { description: "Created client detail view." },
        "400": { description: "Validation failed." },
        "409": { description: "One of the initial tenants is already linked to another client." },
      },
    },
  },
  "/clients/{clientId}": {
    get: {
      operationId: "getClient",
      summary: "Get MSP client detail, linked M365 tenants, framework scopes, and resource counts",
      permission: CLIENTS_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [{ name: "clientId", in: "path", required: true, schema: { type: "string" } }],
      responses: {
        "200": { description: "Client detail view." },
        "404": { description: "Client not found." },
      },
    },
    patch: {
      operationId: "updateClient",
      summary: "Update MSP client profile, contacts, default policy approver, and sites",
      permission: CLIENTS_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [{ name: "clientId", in: "path", required: true, schema: { type: "string" } }],
      responses: {
        "200": { description: "Updated client detail view." },
        "404": { description: "Client not found." },
      },
    },
    delete: {
      operationId: "deleteClient",
      summary: "Soft-delete an MSP client and release its linked M365 tenants",
      permission: CLIENTS_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [{ name: "clientId", in: "path", required: true, schema: { type: "string" } }],
      responses: {
        "204": { description: "Client soft-deleted." },
        "404": { description: "Client not found." },
      },
    },
  },
  "/clients/{clientId}/tenants": {
    post: {
      operationId: "linkClientTenant",
      summary: "Link an M365 tenant to an MSP client with role, compliance scope, and CUI boundary metadata",
      permission: CLIENTS_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [{ name: "clientId", in: "path", required: true, schema: { type: "string" } }],
      responses: {
        "201": { description: "Linked tenant record." },
        "404": { description: "Client not found." },
        "409": { description: "Tenant is already linked to another client." },
      },
    },
  },
  "/clients/{clientId}/tenants/{tenantId}": {
    patch: {
      operationId: "updateClientTenantLink",
      summary: "Update role, label, primary status, compliance scope, or CUI boundary for a linked M365 tenant",
      permission: CLIENTS_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: "clientId", in: "path", required: true, schema: { type: "string" } },
        { name: "tenantId", in: "path", required: true, schema: { type: "string" } },
      ],
      responses: {
        "200": { description: "Updated tenant link." },
        "404": { description: "Client or tenant link not found." },
      },
    },
    delete: {
      operationId: "unlinkClientTenant",
      summary: "Unlink an M365 tenant from an MSP client",
      permission: CLIENTS_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: "clientId", in: "path", required: true, schema: { type: "string" } },
        { name: "tenantId", in: "path", required: true, schema: { type: "string" } },
      ],
      responses: {
        "204": { description: "Tenant unlinked." },
        "404": { description: "Client or tenant link not found." },
      },
    },
  },
  "/clients/{clientId}/framework-scopes/{frameworkId}": {
    put: {
      operationId: "upsertClientFrameworkScope",
      summary: "Configure which linked M365 tenants contribute automated findings to a specific compliance framework",
      permission: CLIENTS_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: "clientId", in: "path", required: true, schema: { type: "string" } },
        { name: "frameworkId", in: "path", required: true, schema: { type: "string" } },
      ],
      responses: {
        "200": { description: "Saved framework tenant scope." },
        "404": { description: "Client not found." },
      },
    },
    delete: {
      operationId: "deleteClientFrameworkScope",
      summary: "Reset a client's per-framework M365 tenant scope to default rules",
      permission: CLIENTS_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: "clientId", in: "path", required: true, schema: { type: "string" } },
        { name: "frameworkId", in: "path", required: true, schema: { type: "string" } },
      ],
      responses: {
        "204": { description: "Framework tenant scope reset." },
        "404": { description: "Client not found." },
      },
    },
  },
} as const;
