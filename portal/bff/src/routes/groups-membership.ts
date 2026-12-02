// Group membership read API (EPIC-014 SPEC.md §3.1).
// Exposes GET /v1/tenants/:tenantId/groups/:groupId/membership: the owners and members of
// one group, read live when the detail drawer opens. The groups list carries counts only.
// Requires RBAC `Identity.Group.Read` and tenant in caller scope.
import { AppError, ErrorCodes } from "../errors.js";
import { requireTenantInScope, type Caller } from "../rbac/authorize.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";
import { GROUPS_READ_PERMISSION } from "./groups-list.js";

export const GROUP_MEMBERSHIP_PATH = "/v1/tenants/:tenantId/groups/:groupId/membership";
export const GROUP_MEMBERSHIP_UNAUTHENTICATED = "request.unauthenticated";

/** Rows returned for each of owners and members when the caller gives no limit. */
export const GROUP_MEMBERSHIP_DEFAULT_LIMIT = 200;
export const GROUP_MEMBERSHIP_MAX_LIMIT = 999;

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type GroupPrincipalType = "user" | "group" | "device" | "servicePrincipal" | "contact" | "unknown";

export interface GroupPrincipal {
  readonly id: string;
  readonly displayName: string;
  readonly userPrincipalName: string | null;
  readonly mail: string | null;
  readonly type: GroupPrincipalType;
}

export interface GroupMembership {
  readonly tenantId: string;
  readonly groupId: string;
  readonly owners: readonly GroupPrincipal[];
  /** Total owners; null when rows were left out and Graph could not count them. */
  readonly ownerCount: number | null;
  readonly ownersTruncated: boolean;
  readonly members: readonly GroupPrincipal[];
  /** Total members; null when rows were left out and Graph could not count them. */
  readonly membershipCount: number | null;
  readonly membersTruncated: boolean;
}

export interface GroupMembershipProvider {
  getMembership(tenantId: string, groupId: string, limit: number): Promise<GroupMembership>;
}

export interface GroupMembershipCaller extends Caller {
  readonly userId?: string;
}

export type GroupMembershipAuthorizer = (
  caller: GroupMembershipCaller,
  permission: string,
) => void | Promise<void>;

export interface GroupMembershipRouteOptions {
  readonly provider: GroupMembershipProvider;
  readonly resolveCaller: (ctx: RequestContext) => GroupMembershipCaller | undefined;
  readonly authorize?: GroupMembershipAuthorizer;
}

function validationError(message: string, field: string, reason = "invalid"): AppError {
  return new AppError(ErrorCodes.validationFailed, message, 400, [{ field, reason }]);
}

function requireParam(ctx: RequestContext, name: string): string {
  const value = ctx.params[name];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw validationError(`${name} is required`, name, "required");
  }
  return value.trim();
}

function parseLimit(query: URLSearchParams): number {
  const raw = query.get("limit");
  if (raw === null || raw.length === 0) {
    return GROUP_MEMBERSHIP_DEFAULT_LIMIT;
  }
  const limit = Number(raw);
  if (!Number.isInteger(limit) || limit < 1 || limit > GROUP_MEMBERSHIP_MAX_LIMIT) {
    throw validationError(`limit must be a whole number from 1 to ${GROUP_MEMBERSHIP_MAX_LIMIT}`, "limit");
  }
  return limit;
}

export function createGroupMembershipRoute(options: GroupMembershipRouteOptions): Route {
  return {
    method: "GET",
    path: GROUP_MEMBERSHIP_PATH,
    handler: async (ctx: RequestContext): Promise<RouteResponse> => {
      const caller = options.resolveCaller(ctx);
      if (caller === undefined) {
        throw new AppError(GROUP_MEMBERSHIP_UNAUTHENTICATED, "authentication required", 401);
      }
      const tenantId = requireParam(ctx, "tenantId");
      const groupId = requireParam(ctx, "groupId");

      requireTenantInScope(caller, tenantId);

      if (options.authorize) {
        await options.authorize(caller, GROUPS_READ_PERMISSION);
      } else {
        const permissions = caller.permissions ?? [];
        if (!permissions.includes(GROUPS_READ_PERMISSION) && !permissions.includes("*")) {
          throw new AppError(ErrorCodes.forbidden, "forbidden: missing groups.read", 403);
        }
      }

      // The id becomes part of a Graph path in the worker, so only an object id is accepted.
      if (!GUID.test(groupId)) {
        throw validationError("groupId must be a group object id", "groupId");
      }

      const membership = await options.provider.getMembership(tenantId, groupId, parseLimit(ctx.query));

      return {
        status: 200,
        headers: { "content-type": "application/json" },
        body: membership,
      };
    },
  };
}

export const GROUP_MEMBERSHIP_OPENAPI = {
  paths: {
    "/tenants/{tenantId}/groups/{groupId}/membership": {
      get: {
        operationId: "getTenantsTenantIdGroupsGroupIdMembership",
        summary: "List the owners and members of one group",
        permission: GROUPS_READ_PERMISSION,
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: "tenantId", in: "path", required: true, schema: { type: "string" } },
          { name: "groupId", in: "path", required: true, schema: { type: "string", format: "uuid" } },
          {
            name: "limit",
            in: "query",
            required: false,
            schema: {
              type: "integer",
              minimum: 1,
              maximum: GROUP_MEMBERSHIP_MAX_LIMIT,
              default: GROUP_MEMBERSHIP_DEFAULT_LIMIT,
            },
          },
        ],
        responses: {
          "200": { description: "Owners and members of the group, with totals and whether rows were left out." },
          "400": { description: "The group id is not an object id, or the limit is out of range." },
          "401": { description: "Authentication required." },
          "403": { description: "Caller lacks Identity.Group.Read or tenant is outside scope." },
        },
      },
    },
  },
} as const;
