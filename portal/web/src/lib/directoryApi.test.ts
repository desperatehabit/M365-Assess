import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearDirectoryClientCache,
  fetchDirectoryGroups,
  fetchDirectoryUsers,
  resolveDirectoryIds,
  resolveWellKnownDirectoryId,
} from "./directoryApi";

afterEach(() => {
  clearDirectoryClientCache();
});

describe("directoryApi", () => {
  it("resolves well-known roles, apps, and tokens synchronously", () => {
    expect(resolveWellKnownDirectoryId("62e90394-69f5-4237-9190-012177145e10")?.displayName).toBe(
      "Global Administrator",
    );
    expect(resolveWellKnownDirectoryId("00000003-0000-0000-c000-000000000000")?.displayName).toBe(
      "Microsoft Graph",
    );
    expect(resolveWellKnownDirectoryId("GuestsOrExternalUsers")?.displayName).toBe(
      "Guests or external users",
    );
  });

  it("batches tenant GUID resolution and caches responses", async () => {
    const uid = "11111111-1111-1111-1111-111111111111";
    const fetcher = vi.fn(async () =>
      new Response(
        JSON.stringify({
          tenantId: "t-1",
          items: [{ id: uid, type: "user", displayName: "Jane Admin", subtitle: "jane@contoso.com" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    ) as unknown as typeof fetch;

    const first = await resolveDirectoryIds("t-1", ["All", uid], { fetcher });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(first["all"]?.displayName).toBe("All");
    expect(first[uid]?.displayName).toBe("Jane Admin");

    // Second call hits cache
    const second = await resolveDirectoryIds("t-1", [uid], { fetcher });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(second[uid]?.displayName).toBe("Jane Admin");
  });

  it("caches fetched users and groups and warms the ID resolution cache", async () => {
    const gid = "22222222-2222-2222-2222-222222222222";
    const fetcher = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes("/groups")) {
        return new Response(
          JSON.stringify({
            items: [{ id: gid, displayName: "Breakglass Group", type: "security", membershipCount: 2 }],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          items: [{ id: "33333333-3333-3333-3333-333333333333", displayName: "Alice", userPrincipalName: "alice@contoso.com" }],
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const groups = await fetchDirectoryGroups("t-1", { fetcher });
    expect(groups).toHaveLength(1);
    expect(groups[0]?.label).toBe("Breakglass Group");

    // Resolving gid now hits the warmed cache without a POST /directory/resolve call!
    const resolved = await resolveDirectoryIds("t-1", [gid], { fetcher });
    expect(resolved[gid]?.displayName).toBe("Breakglass Group");
    expect(fetcher).toHaveBeenCalledTimes(1);

    const users = await fetchDirectoryUsers("t-1", { fetcher });
    expect(users).toHaveLength(1);
    expect(users[0]?.sublabel).toBe("alice@contoso.com");
  });
});
