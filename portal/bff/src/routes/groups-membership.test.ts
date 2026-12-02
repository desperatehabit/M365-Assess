import { describe, expect, it } from "vitest";
import { tenantScope } from "../rbac/scope.js";
import type { RequestContext } from "../server.js";
import { GROUPS_READ_PERMISSION } from "./groups-list.js";
import {
  GROUP_MEMBERSHIP_DEFAULT_LIMIT,
  GROUP_MEMBERSHIP_PATH,
  createGroupMembershipRoute,
  type GroupMembership,
  type GroupMembershipCaller,
  type GroupMembershipProvider,
} from "./groups-membership.js";

const TENANT = "tenant-test";
const GROUP = "11111111-2222-4333-8444-555555555555";

const MEMBERSHIP: GroupMembership = {
  tenantId: TENANT,
  groupId: GROUP,
  owners: [{ id: "o-1", displayName: "Olive Owner", userPrincipalName: "olive@example.com", mail: null, type: "user" }],
  ownerCount: 1,
  ownersTruncated: false,
  members: [
    { id: "m-1", displayName: "Mia Member", userPrincipalName: "mia@example.com", mail: "mia@example.com", type: "user" },
    { id: "g-1", displayName: "Nested", userPrincipalName: null, mail: null, type: "group" },
  ],
  membershipCount: 2,
  membersTruncated: false,
};

class FakeProvider implements GroupMembershipProvider {
  readonly calls: Array<{ tenantId: string; groupId: string; limit: number }> = [];

  async getMembership(tenantId: string, groupId: string, limit: number): Promise<GroupMembership> {
    this.calls.push({ tenantId, groupId, limit });
    return MEMBERSHIP;
  }
}

const reader: GroupMembershipCaller = {
  tenantScope: tenantScope([TENANT]),
  permissions: [GROUPS_READ_PERMISSION],
};

function request(groupId: string, query = ""): RequestContext {
  return {
    method: "GET",
    path: `/v1/tenants/${TENANT}/groups/${groupId}/membership`,
    params: { tenantId: TENANT, groupId },
    query: new URLSearchParams(query),
    headers: {},
  } as RequestContext;
}

describe("Group membership route", () => {
  it("exposes GET /v1/tenants/:tenantId/groups/:groupId/membership", () => {
    const route = createGroupMembershipRoute({ provider: new FakeProvider(), resolveCaller: () => reader });
    expect(route.method).toBe("GET");
    expect(route.path).toBe(GROUP_MEMBERSHIP_PATH);
  });

  it("returns the owners and members with the default limit", async () => {
    const provider = new FakeProvider();
    const route = createGroupMembershipRoute({ provider, resolveCaller: () => reader });

    const response = await route.handler(request(GROUP));

    expect(response.status).toBe(200);
    expect(response.body).toEqual(MEMBERSHIP);
    expect(provider.calls).toEqual([{ tenantId: TENANT, groupId: GROUP, limit: GROUP_MEMBERSHIP_DEFAULT_LIMIT }]);
  });

  it("passes a limit from the query", async () => {
    const provider = new FakeProvider();
    const route = createGroupMembershipRoute({ provider, resolveCaller: () => reader });

    await route.handler(request(GROUP, "limit=25"));

    expect(provider.calls[0]?.limit).toBe(25);
  });

  it.each(["0", "1000", "abc", "2.5"])("rejects limit=%s with 400", async (limit) => {
    const provider = new FakeProvider();
    const route = createGroupMembershipRoute({ provider, resolveCaller: () => reader });

    await expect(route.handler(request(GROUP, `limit=${limit}`))).rejects.toMatchObject({ status: 400 });
    expect(provider.calls).toHaveLength(0);
  });

  it("rejects a group id that is not an object id before reaching the worker", async () => {
    const provider = new FakeProvider();
    const route = createGroupMembershipRoute({ provider, resolveCaller: () => reader });

    await expect(route.handler(request("usage"))).rejects.toMatchObject({ status: 400 });
    await expect(route.handler(request("abc$count"))).rejects.toMatchObject({ status: 400 });
    expect(provider.calls).toHaveLength(0);
  });

  it("rejects unauthenticated requests with 401", async () => {
    const route = createGroupMembershipRoute({ provider: new FakeProvider(), resolveCaller: () => undefined });
    await expect(route.handler(request(GROUP))).rejects.toMatchObject({ status: 401 });
  });

  it("rejects a tenant outside the caller's scope with 403", async () => {
    const provider = new FakeProvider();
    const route = createGroupMembershipRoute({
      provider,
      resolveCaller: () => ({ tenantScope: tenantScope(["other-tenant"]), permissions: [GROUPS_READ_PERMISSION] }),
    });

    await expect(route.handler(request(GROUP))).rejects.toMatchObject({ status: 403 });
    expect(provider.calls).toHaveLength(0);
  });

  it("rejects callers without groups.read with 403", async () => {
    const provider = new FakeProvider();
    const route = createGroupMembershipRoute({
      provider,
      resolveCaller: () => ({ tenantScope: tenantScope([TENANT]), permissions: ["Identity.User.Read"] }),
    });

    await expect(route.handler(request(GROUP))).rejects.toMatchObject({ status: 403 });
    expect(provider.calls).toHaveLength(0);
  });

  it("uses the shared authorizer when one is given", async () => {
    const asked: string[] = [];
    const route = createGroupMembershipRoute({
      provider: new FakeProvider(),
      resolveCaller: () => ({ tenantScope: tenantScope([TENANT]), permissions: [] }),
      authorize: (_caller, permission) => {
        asked.push(permission);
      },
    });

    await route.handler(request(GROUP));

    expect(asked).toEqual([GROUPS_READ_PERMISSION]);
  });
});
