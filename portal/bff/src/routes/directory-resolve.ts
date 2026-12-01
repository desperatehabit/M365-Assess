// Directory ID-to-name resolution API.
// Exposes POST /v1/tenants/:tenantId/directory/resolve so portal views can
// translate Entra user/group/role/app/named-location GUIDs into human-readable
// display names + subtitles without duplicating Graph lookup logic.
// Requires RBAC `Identity.Directory.Read` and tenant in caller scope.
import { AppError, ErrorCodes } from "../errors.js";
import { requireTenantInScope, type Caller } from "../rbac/authorize.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";

export const DIRECTORY_RESOLVE_PATH = "/v1/tenants/:tenantId/directory/resolve";
export const DIRECTORY_RESOLVE_PERMISSION = "Identity.Directory.Read";
export const DIRECTORY_RESOLVE_UNAUTHENTICATED = "request.unauthenticated";

export const MAX_RESOLVE_IDS = 500;

export type ResolvedDirectoryObjectType =
  | "user"
  | "group"
  | "role"
  | "application"
  | "servicePrincipal"
  | "namedLocation"
  | "device"
  | "token"
  | "unknown";

export interface ResolvedDirectoryObject {
  readonly id: string;
  readonly type: ResolvedDirectoryObjectType;
  readonly displayName: string;
  readonly subtitle: string | null;
  readonly upn?: string | null;
  readonly mail?: string | null;
  readonly appId?: string | null;
}

export interface DirectoryResolveRequest {
  readonly ids: readonly string[];
  readonly types?: readonly string[];
  readonly includeNamedLocations?: boolean;
}

export interface DirectoryResolveResponse {
  readonly tenantId: string;
  readonly items: readonly ResolvedDirectoryObject[];
}

export interface DirectoryResolveProvider {
  resolveIds(
    tenantId: string,
    request: DirectoryResolveRequest,
  ): Promise<DirectoryResolveResponse>;
}

export interface DirectoryResolveCaller extends Caller {
  readonly userId?: string;
}

export type DirectoryResolveAuthorizer = (
  caller: DirectoryResolveCaller,
  permission: string,
) => void | Promise<void>;

export type DirectoryResolveRequestContext = RequestContext & { body?: unknown };

export interface DirectoryResolveRouteOptions {
  readonly provider: DirectoryResolveProvider;
  readonly resolveCaller: (ctx: RequestContext) => DirectoryResolveCaller | undefined;
  readonly authorize?: DirectoryResolveAuthorizer;
  readonly readBody?: (ctx: DirectoryResolveRequestContext) => unknown;
}

export const DIRECTORY_RESOLVE_OPENAPI = {
  paths: {
    "/tenants/{tenantId}/directory/resolve": {
      post: {
        operationId: "resolveDirectoryObjects",
        summary: "Resolve Entra directory object IDs, role template IDs, application IDs, and named locations to human-readable names",
        permission: DIRECTORY_RESOLVE_PERMISSION,
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "tenantId", in: "path", required: true, schema: { type: "string" } },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["ids"],
                properties: {
                  ids: {
                    type: "array",
                    items: { type: "string" },
                    maxItems: MAX_RESOLVE_IDS,
                  },
                  types: {
                    type: "array",
                    items: { type: "string" },
                  },
                  includeNamedLocations: { type: "boolean" },
                },
              },
            },
          },
        },
        responses: {
          "200": { description: "Resolved directory objects for the requested IDs." },
          "400": { description: "Invalid request payload or too many IDs." },
          "401": { description: "Authentication required." },
          "403": { description: "Caller lacks Identity.Directory.Read or tenant is outside scope." },
        },
      },
    },
  },
} as const;

function readJsonBody(
  ctx: RequestContext,
  readBody: ((ctx: DirectoryResolveRequestContext) => unknown) | undefined,
): Record<string, unknown> {
  let body = readBody
    ? readBody(ctx as DirectoryResolveRequestContext)
    : (ctx as DirectoryResolveRequestContext).body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      throw new AppError(ErrorCodes.validationFailed, "request body is not valid JSON", 400, [
        { field: "body", reason: "invalid_json" },
      ]);
    }
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new AppError(ErrorCodes.validationFailed, "request body must be a JSON object", 400, [
      { field: "body", reason: "invalid" },
    ]);
  }
  return body as Record<string, unknown>;
}

function parseResolveRequest(body: Record<string, unknown>): DirectoryResolveRequest {
  const rawIds = body["ids"];
  if (!Array.isArray(rawIds)) {
    throw new AppError(ErrorCodes.validationFailed, "ids must be an array of strings", 400, [
      { field: "ids", reason: "invalid" },
    ]);
  }
  if (rawIds.length > MAX_RESOLVE_IDS) {
    throw new AppError(
      ErrorCodes.validationFailed,
      `ids cannot exceed ${MAX_RESOLVE_IDS} entries per request`,
      400,
      [{ field: "ids", reason: "too_many" }],
    );
  }
  const ids: string[] = [];
  for (const entry of rawIds) {
    if (typeof entry !== "string") {
      throw new AppError(ErrorCodes.validationFailed, "every entry in ids must be a string", 400, [
        { field: "ids", reason: "invalid" },
      ]);
    }
    const trimmed = entry.trim();
    if (trimmed.length > 0) ids.push(trimmed);
  }

  let types: string[] | undefined;
  if (body["types"] !== undefined) {
    if (!Array.isArray(body["types"]) || !body["types"].every((t) => typeof t === "string")) {
      throw new AppError(ErrorCodes.validationFailed, "types must be an array of strings", 400, [
        { field: "types", reason: "invalid" },
      ]);
    }
    types = (body["types"] as string[]).map((t) => t.trim()).filter((t) => t.length > 0);
  }

  let includeNamedLocations: boolean | undefined;
  if (body["includeNamedLocations"] !== undefined) {
    if (typeof body["includeNamedLocations"] !== "boolean") {
      throw new AppError(
        ErrorCodes.validationFailed,
        "includeNamedLocations must be a boolean",
        400,
        [{ field: "includeNamedLocations", reason: "invalid" }],
      );
    }
    includeNamedLocations = body["includeNamedLocations"];
  }

  return {
    ids,
    ...(types && types.length > 0 ? { types } : {}),
    ...(includeNamedLocations !== undefined ? { includeNamedLocations } : {}),
  };
}

export function createDirectoryResolveRoutes(options: DirectoryResolveRouteOptions): readonly Route[] {
  return [
    {
      method: "POST",
      path: DIRECTORY_RESOLVE_PATH,
      handler: async (ctx): Promise<RouteResponse> => {
        const caller = options.resolveCaller(ctx);
        if (caller === undefined) {
          throw new AppError(DIRECTORY_RESOLVE_UNAUTHENTICATED, "authentication required", 401);
        }
        const tenantId = ctx.params["tenantId"]?.trim();
        if (!tenantId) {
          throw new AppError(ErrorCodes.validationFailed, "tenantId is required", 400, [
            { field: "tenantId", reason: "required" },
          ]);
        }
        if (options.authorize) {
          await options.authorize(caller, DIRECTORY_RESOLVE_PERMISSION);
        }
        requireTenantInScope(caller, tenantId);

        const body = readJsonBody(ctx, options.readBody);
        const request = parseResolveRequest(body);
        const result = await options.provider.resolveIds(tenantId, request);
        return { status: 200, body: result };
      },
    },
  ];
}
