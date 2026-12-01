// Power BI / Fabric access check (T-0978).
// POST /v1/tenants/{id}/power-bi-access-check signs in to Power BI as the tenant's
// reader app (and its operator app, when it has one), reads the Fabric tenant
// settings, and reports whether the tenant has opened its Fabric admin API to them.
//
// Read-only against the tenant. Unlike the connection test it never changes the
// tenant's status or error count: a tenant that has not set up Power BI is not a
// tenant with a broken connection. No secret material is handled here; only the
// credential references reach the worker.

import { AppError, ErrorCodes } from "../errors.js";
import { requireTenantInScope, type Caller } from "../rbac/authorize.js";
import type { RequestContext, Route } from "../server.js";
import type { CredentialRecord, CredentialStoreRow } from "./credentials.js";
import type { TenantStore } from "./tenants.js";

export const POWER_BI_ACCESS_PATH = "/v1/tenants/:id/power-bi-access-check";
export const POWER_BI_ACCESS_PERMISSION = "Tenant.Administration.Read";

export const POWER_BI_ACCESS_TENANT_NOT_FOUND = "tenant.not_found";
export const POWER_BI_ACCESS_CREDENTIAL_NOT_FOUND = "credential.not_found";
export const POWER_BI_ACCESS_UNAUTHENTICATED = "request.unauthenticated";

export interface PowerBiAppAccess {
  readonly clientId: string;
  readonly canRead: boolean;
  readonly error: string | null;
}

export interface PowerBiOperatorAccess extends PowerBiAppAccess {
  /** Worked out from the tenant settings and group membership; nothing is changed to test it. */
  readonly canUpdate: "yes" | "no" | "unknown";
  readonly updateDetail: string;
}

export interface PowerBiAdminApiSetting {
  readonly title: string;
  readonly found: boolean;
  readonly enabled: boolean;
  readonly groups: readonly { readonly id: string; readonly name: string }[];
}

export interface PowerBiAccessResult {
  readonly tenantId: string;
  readonly testedAt: string;
  /** Assessment can read, and (when the tenant has an operator app) remediation can change. */
  readonly ready: boolean;
  readonly summary: string;
  readonly reader: PowerBiAppAccess;
  readonly operator: PowerBiOperatorAccess | null;
  readonly settings: {
    readonly readOnly: PowerBiAdminApiSetting;
    readonly update: PowerBiAdminApiSetting;
  } | null;
}

export type PowerBiAccessRunner = (
  tenantId: string,
  reader: CredentialRecord,
  operator?: CredentialRecord,
) => Promise<PowerBiAccessResult>;

export interface PowerBiAccessCaller extends Caller {
  readonly userId?: string;
}

export type PowerBiAccessAuthorizer = (
  caller: PowerBiAccessCaller,
  permission: string,
) => void | Promise<void>;

export interface PowerBiAccessRouteOptions {
  readonly tenantStore: Pick<TenantStore, "getTenant">;
  readonly credentialStore: Pick<CredentialStoreRow, "getCredential">;
  readonly runner: PowerBiAccessRunner;
  readonly resolveCaller: (ctx: RequestContext) => PowerBiAccessCaller | undefined;
  readonly authorize?: PowerBiAccessAuthorizer;
}

function extractTenantId(ctx: RequestContext): string {
  const rawId = ctx.params["id"] ?? ctx.params["tenantId"];
  if (typeof rawId !== "string" || rawId.trim().length === 0) {
    throw new AppError(ErrorCodes.validationFailed, "tenant id is required", 400);
  }
  return rawId.trim();
}

export function createPowerBiAccessRoutes(options: PowerBiAccessRouteOptions): Route[] {
  const authorize: PowerBiAccessAuthorizer =
    options.authorize ??
    ((caller, perm) => {
      if (!caller.roles.includes("admin") && !caller.roles.includes("operator")) {
        throw new AppError("rbac.forbidden", `permission ${perm} required`, 403);
      }
    });

  return [
    {
      method: "POST",
      path: POWER_BI_ACCESS_PATH,
      handler: async (ctx: RequestContext) => {
        const caller = options.resolveCaller(ctx);
        if (caller === undefined) {
          throw new AppError(POWER_BI_ACCESS_UNAUTHENTICATED, "authentication required", 401);
        }
        const tenantId = extractTenantId(ctx);
        requireTenantInScope(caller, tenantId);
        await authorize(caller, POWER_BI_ACCESS_PERMISSION);

        const tenant = await options.tenantStore.getTenant(tenantId);
        if (tenant === undefined || tenant.deletedAt !== null) {
          throw new AppError(
            POWER_BI_ACCESS_TENANT_NOT_FOUND,
            `tenant ${tenantId} was not found`,
            404,
          );
        }

        const reader = await options.credentialStore.getCredential(tenantId, "reader");
        if (reader === undefined) {
          throw new AppError(
            POWER_BI_ACCESS_CREDENTIAL_NOT_FOUND,
            `tenant ${tenantId} has no credential configured`,
            404,
          );
        }
        // The operator app is optional. Without it only the assessment side is checked.
        const operator = await options.credentialStore.getCredential(tenantId, "operator");

        const result = await options.runner(tenantId, reader, operator);
        return { status: 200, body: result };
      },
    },
  ];
}

export const POWER_BI_ACCESS_OPENAPI = {
  paths: {
    "/v1/tenants/{id}/power-bi-access-check": {
      post: {
        operationId: "checkTenantPowerBiAccess",
        summary: "Check whether a tenant has opened its Fabric admin API to the portal's apps",
        permission: POWER_BI_ACCESS_PERMISSION,
        security: [{ bearerAuth: [] }],
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: {
          "200": {
            description:
              "Per-app result. Read-only: the tenant's connection state is not changed.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/PowerBiAccessResult" },
              },
            },
          },
          "401": { description: "Authentication required." },
          "403": { description: "Tenant is outside caller scope." },
          "404": { description: "Tenant or reader credential not found." },
        },
      },
    },
  },
  schemas: {
    PowerBiAppAccess: {
      type: "object",
      required: ["clientId", "canRead"],
      properties: {
        clientId: { type: "string" },
        canRead: { type: "boolean" },
        error: { type: ["string", "null"] },
        canUpdate: { type: "string", enum: ["yes", "no", "unknown"] },
        updateDetail: { type: "string" },
      },
    },
    PowerBiAdminApiSetting: {
      type: "object",
      required: ["title", "found", "enabled", "groups"],
      properties: {
        title: { type: "string" },
        found: { type: "boolean" },
        enabled: { type: "boolean" },
        groups: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "name"],
            properties: { id: { type: "string" }, name: { type: "string" } },
          },
        },
      },
    },
    PowerBiAccessResult: {
      type: "object",
      required: ["tenantId", "testedAt", "ready", "summary", "reader"],
      properties: {
        tenantId: { type: "string" },
        testedAt: { type: "string", format: "date-time" },
        ready: { type: "boolean" },
        summary: { type: "string" },
        reader: { $ref: "#/components/schemas/PowerBiAppAccess" },
        operator: {
          oneOf: [{ $ref: "#/components/schemas/PowerBiAppAccess" }, { type: "null" }],
        },
        settings: {
          oneOf: [
            {
              type: "object",
              required: ["readOnly", "update"],
              properties: {
                readOnly: { $ref: "#/components/schemas/PowerBiAdminApiSetting" },
                update: { $ref: "#/components/schemas/PowerBiAdminApiSetting" },
              },
            },
            { type: "null" },
          ],
        },
      },
    },
  },
} as const;
