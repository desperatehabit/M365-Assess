import { describe, expect, it, vi } from "vitest";
import { buildServer } from "../server.js";
import {
  createDirectoryResolveRoutes,
  DIRECTORY_RESOLVE_PERMISSION,
  type DirectoryResolveProvider,
} from "./directory-resolve.js";

describe("POST /v1/tenants/:tenantId/directory/resolve", () => {
  it("resolves directory IDs for authorized callers in tenant scope", async () => {
    const resolveIds = vi.fn<DirectoryResolveProvider["resolveIds"]>(async (tenantId, req) => ({
      tenantId,
      items: req.ids.map((id) => ({
        id,
        type: "user",
        displayName: "Alice Admin",
        subtitle: "alice@contoso.com",
      })),
    }));
    const authorize = vi.fn();

    const routes = createDirectoryResolveRoutes({
      provider: { resolveIds },
      resolveCaller: () => ({ userId: "u-1", tenantScope: { all: true, tenantIds: [] } }),
      authorize,
    });

    const server = buildServer({ routes });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;

    try {
      const res = await fetch(`http://127.0.0.1:${port}/v1/tenants/t-1/directory/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ids: ["11111111-1111-1111-1111-111111111111"],
          includeNamedLocations: true,
        }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { tenantId: string; items: { displayName: string }[] };
      expect(body.tenantId).toBe("t-1");
      expect(body.items[0]?.displayName).toBe("Alice Admin");
      expect(authorize).toHaveBeenCalledWith(
        expect.objectContaining({ userId: "u-1" }),
        DIRECTORY_RESOLVE_PERMISSION,
      );
      expect(resolveIds).toHaveBeenCalledWith("t-1", {
        ids: ["11111111-1111-1111-1111-111111111111"],
        includeNamedLocations: true,
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("rejects non-array ids with 400", async () => {
    const routes = createDirectoryResolveRoutes({
      provider: { resolveIds: vi.fn() },
      resolveCaller: () => ({ userId: "u-1", tenantScope: { all: true, tenantIds: [] } }),
    });
    const server = buildServer({ routes });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;

    try {
      const res = await fetch(`http://127.0.0.1:${port}/v1/tenants/t-1/directory/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: "not-an-array" }),
      });
      expect(res.status).toBe(400);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
