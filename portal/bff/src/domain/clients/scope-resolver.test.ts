import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { openSqliteClientsRepository, type SqliteClientsRepository } from "@m365-assess/db";
import { afterEach, describe, expect, it } from "vitest";
import type { Caller } from "../../rbac/authorize.js";
import { ALL_TENANTS, tenantScope } from "../../rbac/scope.js";
import { createClientScopeResolver } from "./scope-resolver.js";

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "db", "migrations");

const open: SqliteClientsRepository[] = [];
afterEach(() => {
  for (const repo of open.splice(0)) repo.close();
});

function seed() {
  const repo = openSqliteClientsRepository({ filename: ":memory:", migrationsDir });
  open.push(repo);
  const acme = repo.createClient({ id: "cli_acme", displayName: "Acme", actor: "op" });
  repo.linkTenant({ clientId: acme.id, tenantId: "tenant-comm", role: "commercial", isPrimary: true, actor: "op" });
  repo.linkTenant({ clientId: acme.id, tenantId: "tenant-gcch", role: "gcc-high", isCuiBoundary: true, actor: "op" });
  repo.createClient({ id: "cli_other", displayName: "Other", actor: "op" });
  repo.linkTenant({ clientId: "cli_other", tenantId: "tenant-other", actor: "op" });
  return { repo, resolver: createClientScopeResolver(repo) };
}

const scoped = (...tenantIds: string[]): Caller => ({ roles: ["operator"], tenantScope: tenantScope(tenantIds) });

describe("client scope resolver (T-0998)", () => {
  it("lets a tenant-scoped operator reach the client of any of its tenants, and nothing else", () => {
    const { resolver } = seed();
    const commOnly = scoped("tenant-comm");
    expect(resolver.canAccess(commOnly, "cli_acme")).toBe(true);
    expect(resolver.canAccess(commOnly, "tenant-comm")).toBe(true);
    expect(resolver.canAccess(commOnly, "cli_other")).toBe(false);
    expect(resolver.canAccess(commOnly, "tenant-gcch")).toBe(false);
    // An explicit client grant reaches the client and each of its tenants.
    const clientGrant = scoped("cli_acme");
    expect(resolver.canAccess(clientGrant, "cli_acme")).toBe(true);
    expect(resolver.canAccess(clientGrant, "tenant-gcch")).toBe(true);
    expect(resolver.canAccess(clientGrant, "tenant-other")).toBe(false);
    expect(resolver.canAccess({ roles: ["admin"], tenantScope: ALL_TENANTS }, "cli_other")).toBe(true);
  });

  it("maps a linked tenant to its client's storage key and leaves other IDs alone", () => {
    const { resolver } = seed();
    expect(resolver.canonicalScopeId("tenant-gcch")).toBe("cli_acme");
    expect(resolver.canonicalScopeId("cli_acme")).toBe("cli_acme");
    expect(resolver.canonicalScopeId("tenant-unlinked")).toBe("tenant-unlinked");
  });

  it("limits a client's M365 tenants to the ones the caller may see", () => {
    const { resolver } = seed();
    expect(resolver.m365TenantIds("cli_acme", "cis-controls-v8")).toEqual(["tenant-comm", "tenant-gcch"]);
    expect(resolver.m365TenantIds("cli_acme", "cis-controls-v8", scoped("tenant-comm"))).toEqual(["tenant-comm"]);
    expect(resolver.m365TenantIds("cli_acme", "cis-controls-v8", scoped("cli_acme"))).toEqual([
      "tenant-comm",
      "tenant-gcch",
    ]);
    // CMMC narrows to the CUI enclave by default, under its catalog ID and the legacy alias.
    expect(resolver.m365TenantIds("cli_acme", "cmmc")).toEqual(["tenant-gcch"]);
    expect(resolver.m365TenantIds("cli_acme", "cmmc-2.0-l2")).toEqual(["tenant-gcch"]);
    expect(resolver.m365TenantIds("tenant-comm")).toEqual(["tenant-comm"]);
  });

  it("offers caller-visible tenants with the CUI enclave as default, and a scoped caller only their own", () => {
    const { resolver } = seed();
    const all = resolver.m365TenantOptions("cli_acme", { roles: ["admin"], tenantScope: ALL_TENANTS });
    expect(all.kind).toBe("client");
    expect(all.tenants.map((t) => t.tenantId)).toEqual(["tenant-comm", "tenant-gcch"]);
    expect(all.defaultTenantId).toBe("tenant-gcch");

    const commOnly = resolver.m365TenantOptions("cli_acme", scoped("tenant-comm"));
    expect(commOnly.tenants.map((t) => t.tenantId)).toEqual(["tenant-comm"]);
    expect(commOnly.defaultTenantId).toBe("tenant-comm");

    const tenant = resolver.m365TenantOptions("tenant-unlinked", scoped("tenant-unlinked"));
    expect(tenant).toMatchObject({ kind: "tenant", clientId: null, defaultTenantId: "tenant-unlinked" });
  });

  it("includes the client key and caller-visible linked tenant keys for tenant-keyed device data", () => {
    const { resolver } = seed();
    expect(resolver.dataScopeIds("cli_acme").sort()).toEqual(["cli_acme", "tenant-comm", "tenant-gcch"]);
    expect(resolver.dataScopeIds("cli_acme", scoped("tenant-comm")).sort()).toEqual(["cli_acme", "tenant-comm"]);
  });
});
