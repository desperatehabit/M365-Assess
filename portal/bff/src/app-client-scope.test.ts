// T-0998: compliance data written under an M365 tenant ID shows up under the owning
// Client, through the real app (router, store adapters, client scope resolver).
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { createApp, type App } from "./app.js";
import { loadConfig } from "./config.js";
import { buildServer } from "./server.js";

const opened: { server: Server; app: App; artifactRoot: string }[] = [];

afterEach(async () => {
  for (const { server, app, artifactRoot } of opened.splice(0)) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    app.close();
    rmSync(artifactRoot, { recursive: true, force: true });
  }
});

async function serve(): Promise<string> {
  const artifactRoot = mkdtempSync(join(tmpdir(), "m365-client-scope-"));
  const app = createApp(
    { ...loadConfig({}), devIdentityRole: "admin", artifactPath: artifactRoot },
    { db: new Database(":memory:"), workerRunner: async <T>(): Promise<T> => ({}) as T },
  );
  const server = buildServer({ routes: app.routes, authenticators: app.authenticators });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  opened.push({ server, app, artifactRoot });
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

async function call(base: string, method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${base}${path}`, {
    method,
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
}

async function seedClient(base: string): Promise<string> {
  for (const id of ["tenant-comm", "tenant-enclave"]) {
    const created = await call(base, "POST", "/v1/tenants", { id, displayName: id });
    expect(created.status).toBe(201);
  }
  const client = await call(base, "POST", "/v1/clients", {
    displayName: "Acme",
    initialTenants: [
      { tenantId: "tenant-comm", role: "commercial", isPrimary: true },
      { tenantId: "tenant-enclave", role: "gcc-high", isCuiBoundary: true },
    ],
  });
  expect(client.status).toBe(201);
  return ((await client.json()) as { id: string }).id;
}

describe("client-scoped compliance data (T-0998)", () => {
  it("lists evidence captured under a linked tenant ID in the client's Evidence Locker", async () => {
    const base = await serve();
    const clientId = await seedClient(base);

    // Auto-capture and agent/remote-control uploads write through the same evidence store
    // adapter with the M365 tenant ID; an upload addressed to the tenant exercises that path.
    const upload = await call(base, "POST", "/v1/tenants/tenant-enclave/evidence", {
      filename: "mfa.json",
      title: "MFA snapshot",
      mediaType: "application/json",
      source: "assessment-run",
      contentText: "{\"checkId\":\"CA-MFA-ALL-001\"}",
    });
    expect(upload.status).toBe(201);

    const locker = await call(base, "GET", `/v1/tenants/${encodeURIComponent(clientId)}/evidence`);
    expect(locker.status).toBe(200);
    const view = (await locker.json()) as { artifacts: Array<{ title: string; tenantId: string }> };
    expect(view.artifacts.map((a) => a.title)).toEqual(["MFA snapshot"]);
    expect(view.artifacts[0]!.tenantId).toBe(clientId);
  });

  it("edits one environment profile whether addressed by the tenant page or the client hub", async () => {
    const base = await serve();
    const clientId = await seedClient(base);

    const put = await call(base, "PUT", "/v1/tenants/tenant-comm/environment-profile", {
      surfaces: ["m365", "network"],
      endpointManagement: "hybrid",
      hasOnPremServers: false,
      serverOs: "none",
      hypervisor: "none",
      firewallVendor: "fortigate",
      networkWirelessVendor: "aruba",
      officeCount: 4,
      regulatedFlags: [],
      notes: "",
    });
    expect(put.status).toBe(200);

    const hub = await call(base, "GET", `/v1/tenants/${encodeURIComponent(clientId)}/frameworks`);
    expect(hub.status).toBe(200);
    const body = (await hub.json()) as { environmentProfile: { firewallVendor: string; isDefault: boolean } };
    expect(body.environmentProfile.firewallVendor).toBe("fortigate");
    expect(body.environmentProfile.isDefault).toBe(false);
  });

  it("resolves a client scope to real M365 tenants, CUI enclave first", async () => {
    const base = await serve();
    const clientId = await seedClient(base);

    const res = await call(base, "GET", `/v1/scopes/${encodeURIComponent(clientId)}/m365-tenants`);
    expect(res.status).toBe(200);
    const view = (await res.json()) as { kind: string; tenants: Array<{ tenantId: string }>; defaultTenantId: string };
    expect(view.kind).toBe("client");
    expect(view.tenants.map((t) => t.tenantId).sort()).toEqual(["tenant-comm", "tenant-enclave"]);
    expect(view.defaultTenantId).toBe("tenant-enclave");
    expect(view.defaultTenantId.startsWith("cli_")).toBe(false);
  });
});
