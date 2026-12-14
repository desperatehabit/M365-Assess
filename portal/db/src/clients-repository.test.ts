import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  ClientTenantAlreadyLinkedError,
  openSqliteClientsRepository,
} from "./clients-repository.js";
import { SqliteFleetDevicesRepository } from "./fleet-devices-repository.js";

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

describe("SqliteClientsRepository (migration 0153)", () => {
  it("creates, updates, lists, and soft-deletes clients including 0-tenant clients", () => {
    const repo = openSqliteClientsRepository({ filename: ":memory:", migrationsDir });
    try {
      expect(repo.schemaVersion).toBeGreaterThanOrEqual(153);

      const created = repo.createClient({
        displayName: "Acme Defense Corp",
        legalName: "Acme Defense Corporation LLC",
        status: "onboarding",
        serviceTier: "CMMC Managed",
        industry: "Defense Manufacturing",
        primaryContactName: "Jane Doe",
        primaryContactEmail: "jane@acme.example",
        securityContactName: "Bob Sec",
        securityContactEmail: "sec@acme.example",
        defaultPolicyApproverName: "Jane Doe",
        defaultPolicyApproverTitle: "VP Operations",
        sites: [{ id: "hq", name: "HQ Plant", cityState: "Huntsville, AL", isPrimary: true }],
        tags: ["cmmc-l2", "dib"],
        notes: "Commercial + GCC High CUI enclave.",
        actor: "admin@msp.example",
      });

      expect(created.id.startsWith("cli_")).toBe(true);
      expect(created.tenants).toHaveLength(0);
      expect(created.counts.tenantCount).toBe(0);
      expect(created.sites).toHaveLength(1);
      expect(created.tags).toEqual(["cmmc-l2", "dib"]);

      const updated = repo.updateClient(created.id, {
        status: "active",
        sites: [
          { id: "hq", name: "HQ Plant", cityState: "Huntsville, AL", isPrimary: true },
          { id: "dc", name: "East Warehouse", cityState: "Norfolk, VA", isPrimary: false },
        ],
        actor: "admin@msp.example",
      });
      expect(updated?.status).toBe("active");
      expect(updated?.sites).toHaveLength(2);

      const listed = repo.listClients({ search: "defense" });
      expect(listed).toHaveLength(1);
      expect(listed[0]!.id).toBe(created.id);

      expect(repo.softDeleteClient(created.id, "admin@msp.example")).toBe(true);
      expect(repo.getClient(created.id)).toBeUndefined();
      expect(repo.listClients()).toHaveLength(0);
    } finally {
      repo.close();
    }
  });

  it("links multiple M365 tenants to one client, enforces unique tenant ownership, and resolves per-framework CMMC scopes", () => {
    const repo = openSqliteClientsRepository({ filename: ":memory:", migrationsDir });
    try {
      const acme = repo.createClient({
        displayName: "Acme Defense Corp",
        actor: "admin@msp.example",
      });
      const other = repo.createClient({
        displayName: "Other Co",
        actor: "admin@msp.example",
      });

      const comm = repo.linkTenant({
        clientId: acme.id,
        tenantId: "tenant-comm",
        label: "Corporate M365",
        role: "commercial",
        isPrimary: true,
        inComplianceScope: true,
        isCuiBoundary: false,
        actor: "admin@msp.example",
      });
      const gcch = repo.linkTenant({
        clientId: acme.id,
        tenantId: "tenant-gcch",
        label: "GCC High CUI Enclave",
        role: "gcc-high",
        inComplianceScope: true,
        isCuiBoundary: true,
        actor: "admin@msp.example",
      });

      expect(comm.isPrimary).toBe(true);
      expect(gcch.isPrimary).toBe(false);
      expect(gcch.isCuiBoundary).toBe(true);

      // Unique tenant ownership: linking tenant-gcch to another client fails cleanly
      expect(() =>
        repo.linkTenant({
          clientId: other.id,
          tenantId: "tenant-gcch",
          actor: "admin@msp.example",
        }),
      ).toThrow(ClientTenantAlreadyLinkedError);

      // Default resolution: CIS v8 includes both in-compliance-scope tenants
      expect(repo.resolveInScopeTenantIds(acme.id, "cis-controls-v8")).toEqual([
        "tenant-comm",
        "tenant-gcch",
      ]);
      // Default resolution for CMMC: automatically narrows to CUI boundary tenants when present
      expect(repo.resolveInScopeTenantIds(acme.id, "cmmc-2.0-l2")).toEqual(["tenant-gcch"]);

      // Explicit per-framework scope override
      const scope = repo.upsertFrameworkScope({
        clientId: acme.id,
        frameworkId: "cis-controls-v8",
        tenantIds: ["tenant-comm"],
        enclaveOnly: false,
        actor: "admin@msp.example",
      });
      expect(scope.tenantIds).toEqual(["tenant-comm"]);
      expect(repo.resolveInScopeTenantIds(acme.id, "cis-controls-v8")).toEqual(["tenant-comm"]);

      // Lookup client by linked tenant
      expect(repo.findClientByTenantId("tenant-gcch")?.id).toBe(acme.id);

      // Unlinking primary promotes remaining tenant and cleans explicit scopes
      expect(repo.unlinkTenant(acme.id, "tenant-comm", "admin@msp.example")).toBe(true);
      const remaining = repo.listClientTenants(acme.id);
      expect(remaining).toHaveLength(1);
      expect(remaining[0]!.tenantId).toBe("tenant-gcch");
      expect(remaining[0]!.isPrimary).toBe(true);
    } finally {
      repo.close();
    }
  });

  it("persists optional enclaveTenantId and siteLabel on agent enrolment tokens, agents, and devices", () => {
    const db = new Database(":memory:");
    const repo = openSqliteClientsRepository({ filename: ":memory:", migrationsDir });
    repo.close();
    db.close();

    // Open shared DB so both repos operate on the same connection
    const clients = openSqliteClientsRepository({ filename: ":memory:", migrationsDir });
    try {
      const client = clients.createClient({ displayName: "Enclave Co", actor: "admin@msp.example" });
      const rawDb = (clients as unknown as { db: Database.Database }).db;
      const fleet = new SqliteFleetDevicesRepository(rawDb, false);

      const token = fleet.createEnrolmentToken({
        tenantId: client.id,
        label: "GCC High Linux Servers",
        enclaveTenantId: "tenant-gcch",
        siteLabel: "HQ Plant",
        tokenHash: "hash_123",
        maxUses: 5,
        expiresAt: "2030-01-01T00:00:00.000Z",
        actor: "admin@msp.example",
      });
      expect(token.enclaveTenantId).toBe("tenant-gcch");
      expect(token.siteLabel).toBe("HQ Plant");

      const device = fleet.upsertDeviceFromSource({
        tenantId: client.id,
        source: "agent",
        externalId: "srv-01",
        kind: "server",
        platform: "linux",
        hostname: "srv-01.enclave.local",
        enclaveTenantId: token.enclaveTenantId,
        siteLabel: token.siteLabel,
        actor: "agent",
      });
      expect(device.enclaveTenantId).toBe("tenant-gcch");
      expect(device.siteLabel).toBe("HQ Plant");

      const agent = fleet.registerAgent({
        deviceId: device.id,
        tenantId: client.id,
        version: "0.3.0",
        enclaveTenantId: token.enclaveTenantId,
        siteLabel: token.siteLabel,
        credentialHash: "agent_hash_123",
      });
      expect(agent.enclaveTenantId).toBe("tenant-gcch");
      expect(agent.siteLabel).toBe("HQ Plant");

      const counts = clients.getClientSummaryCounts(client.id);
      expect(counts.deviceCount).toBe(1);
      expect(counts.agentCount).toBe(1);
      expect(counts.activeAgentCount).toBe(1);
    } finally {
      clients.close();
    }
  });
});
