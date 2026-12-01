import { describe, expect, it, vi } from "vitest";
import type { CredentialStoreRow } from "../routes/credentials.js";
import { createDirectoryResolveProvider } from "./directory-resolve.js";
import type { WorkerRunner } from "./workers.js";

const mockCreds: CredentialStoreRow = {
  getCredential: async (tenantId) => ({
    tenantId,
    authMethod: "certificate",
    clientId: "client-1",
    secretRef: null,
    thumbprint: "ABC123",
    environment: "commercial",
    purpose: "reader",
  }),
};

describe("createDirectoryResolveProvider", () => {
  it("resolves well-known roles, apps, and CA tokens without invoking the worker", async () => {
    const run = vi.fn<WorkerRunner>();
    const provider = createDirectoryResolveProvider(run, mockCreds);

    const res = await provider.resolveIds("tenant-1", {
      ids: [
        "All",
        "62e90394-69f5-4237-9190-012177145e10",
        "00000003-0000-0000-c000-000000000000",
      ],
    });

    expect(run).not.toHaveBeenCalled();
    expect(res.items.map((i) => i.displayName)).toEqual([
      "All",
      "Global Administrator",
      "Microsoft Graph",
    ]);
  });

  it("batches uncached tenant GUIDs to resolve-directory-objects.ps1 and caches results", async () => {
    const userId = "11111111-1111-1111-1111-111111111111";
    const groupId = "22222222-2222-2222-2222-222222222222";
    const run = vi.fn<WorkerRunner>(async () => ({
      tenantId: "tenant-1",
      items: [
        { id: userId, type: "user", displayName: "Jane Doe", subtitle: "jane@contoso.com" },
        { id: groupId, type: "group", displayName: "Breakglass Group", subtitle: null },
      ],
    })) as unknown as WorkerRunner;

    const provider = createDirectoryResolveProvider(run, mockCreds);

    const first = await provider.resolveIds("tenant-1", { ids: [userId, groupId] });
    expect(run).toHaveBeenCalledTimes(1);
    expect(first.items.map((i) => i.displayName)).toEqual(["Jane Doe", "Breakglass Group"]);

    // Second call hits DirectoryCache — zero worker invocations
    const second = await provider.resolveIds("tenant-1", { ids: [groupId, userId] });
    expect(run).toHaveBeenCalledTimes(1);
    expect(second.items.map((i) => i.displayName)).toEqual(["Breakglass Group", "Jane Doe"]);
  });
});
