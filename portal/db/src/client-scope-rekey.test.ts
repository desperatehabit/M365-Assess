// Migration 0154 (T-0998): compliance rows recorded under an M365 tenant ID before the
// Clients feature (0153) move to the owning client, without loss, and stay idempotent.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  CLIENT_SCOPED_COMPLIANCE_TABLES,
  SqliteClientsRepository,
  canonicalFrameworkId,
} from "./clients-repository.js";
import { SqliteEnvironmentProfileRepository } from "./environment-profile-repository.js";
import { SqliteEvidenceRepository } from "./evidence-repository.js";
import { SqliteFrameworkDecisionsRepository } from "./framework-decisions-repository.js";
import { SqliteFrameworkEnrolmentsRepository } from "./framework-enrolments-repository.js";
import { SqlitePoliciesPoamRepository } from "./policies-poam-repository.js";
import { SqliteSspRepository } from "./ssp-repository.js";
import { SCHEMA_VERSIONS_TABLE, loadMigrations, runMigrations } from "./sqlite-repository.js";

const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");
const T = "2026-11-01T00:00:00.000Z";
const TENANT = "tenant-legacy";
const CLIENT = `cli_${TENANT}`;

/** A database at schema 0152: the shape every deployment had before the Clients feature. */
function openPre0153Database(): Database.Database {
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA_VERSIONS_TABLE);
  runMigrations(
    db,
    loadMigrations(migrationsDir).filter((m) => m.version < 153),
  );
  return db;
}

function seedLegacyTenantData(db: Database.Database, tenantId: string): void {
  const id = (base: string): string => (tenantId === TENANT ? base : `${base}-${tenantId}`);
  db.prepare(
    "INSERT INTO tenants (id, displayName, defaultDomain, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?)",
  ).run(tenantId, "Legacy Tenant", "legacy.example", T, T);

  db.prepare(
    `INSERT INTO framework_control_decisions (tenantId, frameworkId, controlId, decision, justification, updatedBy, updatedAt)
     VALUES (?, 'cis-controls-v8', '1.1', 'implemented', 'Asset inventory in RMM', 'op', ?)`,
  ).run(tenantId, T);
  db.prepare(
    `INSERT INTO tenant_framework_enrolments (tenantId, frameworkId, targetProfile, scopeNote, enrolledBy, enrolledAt, updatedBy, updatedAt)
     VALUES (?, 'cmmc', 'L2', 'CUI enclave', 'op', ?, 'op', ?)`,
  ).run(tenantId, T, T);
  db.prepare(
    `INSERT INTO tenant_environment_profile (tenantId, firewallVendor, officeCount, updatedBy, updatedAt)
     VALUES (?, 'fortinet', 3, 'op', ?)`,
  ).run(tenantId, T);
  db.prepare(
    `INSERT INTO evidence_artifacts (id, tenantId, filename, title, sha256, mediaType, sizeBytes, source, collectedAt, collectedBy, storageRef)
     VALUES (?, ?, 'mfa.json', 'MFA snapshot', 'abc123', 'application/json', 10, 'assessment-run', ?, 'system', 'blob/abc123')`,
  ).run(id("ev-1"), tenantId, T);
  db.prepare(
    "INSERT INTO evidence_links (artifactId, frameworkId, controlId, checkId) VALUES (?, 'cis-controls-v8', '6.3', 'CA-MFA-ALL-001')",
  ).run(id("ev-1"));
  db.prepare(
    `INSERT INTO evidence_policies (tenantId, frameworkId, controlId, intervalDays, updatedBy, updatedAt)
     VALUES (?, '*', '*', 30, 'op', ?)`,
  ).run(tenantId, T);
  db.prepare(
    `INSERT INTO evidence_exports (id, tenantId, frameworkId, artifactCount, sha256, sizeBytes, storageRef, createdBy, createdAt)
     VALUES (?, ?, 'cmmc', 1, 'def456', 20, 'blob/def456', 'op', ?)`,
  ).run(id("exp-1"), tenantId, T);
  db.prepare(
    `INSERT INTO policy_documents (id, tenantId, title, state, body, currentVersion, updatedBy, updatedAt, createdAt)
     VALUES (?, ?, 'Access Control Policy', 'published', 'body', 1, 'op', ?, ?)`,
  ).run(id("pol-1"), tenantId, T, T);
  db.prepare(
    `INSERT INTO policy_versions (id, documentId, versionNumber, body, sha256, createdBy, createdAt)
     VALUES (?, ?, 1, 'body', 'aaa', 'op', ?)`,
  ).run(id("polv-1"), id("pol-1"), T);
  db.prepare(
    "INSERT INTO policy_control_map (documentId, frameworkId, controlId) VALUES (?, 'cmmc', 'AC.L2-3.1.1')",
  ).run(id("pol-1"));
  db.prepare(
    `INSERT INTO poam_items (id, tenantId, frameworkId, controlId, weakness, createdBy, createdAt, updatedBy, updatedAt)
     VALUES (?, ?, 'cmmc', 'AC.L2-3.1.1', 'No MFA for admins', 'op', ?, 'op', ?)`,
  ).run(id("poam-1"), tenantId, T, T);
  db.prepare(
    "INSERT INTO poam_milestones (id, itemId, description) VALUES (?, ?, 'Enable CA policy')",
  ).run(id("ms-1"), id("poam-1"));
  db.prepare(
    `INSERT INTO ssp_profiles (tenantId, organizationName, systemName, updatedBy, updatedAt)
     VALUES (?, 'Legacy Org', 'Legacy SSP', 'op', ?)`,
  ).run(tenantId, T);
  db.prepare(
    `INSERT INTO ssp_practice_responses (tenantId, practiceId, implementationStatus, responsibility, narrative, updatedBy, updatedAt)
     VALUES (?, 'AC.L2-3.1.1', 'implemented', 'customer', 'Entra ID CA', 'op', ?)`,
  ).run(tenantId, T);
  db.prepare(
    `INSERT INTO ssp_objective_responses (tenantId, objectiveId, practiceId, status, updatedBy, updatedAt)
     VALUES (?, '3.1.1[a]', 'AC.L2-3.1.1', 'met', 'op', ?)`,
  ).run(tenantId, T);
  // Tenant-level M365 data that must stay on the tenant key.
  db.prepare(
    `INSERT INTO cis_decisions (tenantId, benchmark, recommendationId, decision, updatedBy, updatedAt)
     VALUES (?, 'cis-m365', '1.1.1', 'accepted-risk', 'op', ?)`,
  ).run(tenantId, T);
}

function countRows(db: Database.Database, table: string, column: string, key: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS cnt FROM ${table} WHERE ${column} = ?`).get(key) as { cnt: number };
  return row.cnt;
}

function migrateToLatest(db: Database.Database): number {
  return runMigrations(db, loadMigrations(migrationsDir));
}

describe("migration 0154: re-key pre-0153 compliance data to the owning client", () => {
  it("shows the same decisions, enrolments, profile, evidence, policies, POA&M and SSP answers under the client", async () => {
    const db = openPre0153Database();
    try {
      seedLegacyTenantData(db, TENANT);
      const version = migrateToLatest(db);
      expect(version).toBeGreaterThanOrEqual(154);

      const clients = new SqliteClientsRepository(db, version);
      expect(clients.findOwningClientId(TENANT)).toBe(CLIENT);

      const decisions = await new SqliteFrameworkDecisionsRepository(db, version).listDecisions(CLIENT);
      expect(decisions.map((d) => [d.frameworkId, d.controlId, d.justification])).toEqual([
        ["cis-controls-v8", "1.1", "Asset inventory in RMM"],
      ]);

      const enrolments = await new SqliteFrameworkEnrolmentsRepository(db, version).listEnrolments(CLIENT);
      expect(enrolments.map((e) => e.frameworkId)).toEqual(["cmmc"]);

      const profile = await new SqliteEnvironmentProfileRepository(db, version).getProfile(CLIENT);
      expect(profile?.firewallVendor).toBe("fortinet");
      expect(profile?.officeCount).toBe(3);

      const evidence = new SqliteEvidenceRepository(db, version);
      const artifacts = await evidence.listArtifacts(CLIENT);
      expect(artifacts.map((a) => a.id)).toEqual(["ev-1"]);
      expect(artifacts[0]!.links.map((l) => l.controlId)).toEqual(["6.3"]);
      expect((await evidence.listPolicies(CLIENT)).map((p) => p.intervalDays)).toEqual([30]);
      expect((await evidence.listExports(CLIENT)).map((e) => e.id)).toEqual(["exp-1"]);

      const policiesPoam = new SqlitePoliciesPoamRepository(db, version);
      const policies = await policiesPoam.listPolicies(CLIENT);
      expect(policies.map((p) => p.title)).toEqual(["Access Control Policy"]);
      expect(await policiesPoam.listVersions("pol-1")).toHaveLength(1);
      const poam = await policiesPoam.listPoamItems(CLIENT);
      expect(poam.map((i) => i.weakness)).toEqual(["No MFA for admins"]);
      expect(countRows(db, "poam_milestones", "itemId", "poam-1")).toBe(1);

      const ssp = new SqliteSspRepository(db, version);
      expect((await ssp.getProfile(CLIENT))?.systemName).toBe("Legacy SSP");
      expect((await ssp.listPracticeResponses(CLIENT)).map((r) => r.narrative)).toEqual(["Entra ID CA"]);
      expect((await ssp.listObjectiveResponses(CLIENT)).map((r) => r.objectiveId)).toEqual(["3.1.1[a]"]);

      // Nothing client-level is left behind under the tenant key...
      for (const { table, column } of CLIENT_SCOPED_COMPLIANCE_TABLES) {
        expect(countRows(db, table, column, TENANT), table).toBe(0);
      }
      // ...and tenant-level M365 data is untouched.
      expect(countRows(db, "cis_decisions", "tenantId", TENANT)).toBe(1);
      expect(clients.getClientSummaryCounts(CLIENT)).toMatchObject({
        enrolledFrameworkCount: 1,
        policyCount: 1,
        openPoamCount: 1,
        evidenceCount: 1,
      });
    } finally {
      db.close();
    }
  });

  it("keeps a colliding tenant row instead of overwriting the client's row, and re-running is a no-op", () => {
    const db = openPre0153Database();
    try {
      seedLegacyTenantData(db, TENANT);
      // Apply 0153 only, then record a client-keyed profile as the post-0153 UI would have.
      runMigrations(db, loadMigrations(migrationsDir).filter((m) => m.version <= 153));
      db.prepare(
        `INSERT INTO tenant_environment_profile (tenantId, firewallVendor, officeCount, updatedBy, updatedAt)
         VALUES (?, 'sonicwall', 9, 'op', ?)`,
      ).run(CLIENT, "2026-12-15T00:00:00.000Z");

      migrateToLatest(db);
      const clientProfile = db
        .prepare("SELECT officeCount FROM tenant_environment_profile WHERE tenantId = ?")
        .get(CLIENT) as { officeCount: number };
      expect(clientProfile.officeCount).toBe(9);
      // The pre-0153 row is retained (not deleted) under the tenant key.
      expect(countRows(db, "tenant_environment_profile", "tenantId", TENANT)).toBe(1);
      // Everything without a collision moved.
      expect(countRows(db, "framework_control_decisions", "tenantId", CLIENT)).toBe(1);

      // Idempotent: replaying the 0154 SQL changes nothing.
      const sql = loadMigrations(migrationsDir).find((m) => m.version === 154)!.sql;
      db.exec(sql);
      expect(countRows(db, "framework_control_decisions", "tenantId", CLIENT)).toBe(1);
      expect(countRows(db, "tenant_environment_profile", "tenantId", TENANT)).toBe(1);
      expect(countRows(db, "tenant_environment_profile", "tenantId", CLIENT)).toBe(1);
    } finally {
      db.close();
    }
  });

  it("moves rows to the client the tenant is linked to, and leaves unlinked tenants alone", () => {
    const db = openPre0153Database();
    try {
      seedLegacyTenantData(db, TENANT);
      seedLegacyTenantData(db, "tenant-unlinked");
      runMigrations(db, loadMigrations(migrationsDir).filter((m) => m.version <= 153));
      // After 0153 an operator moved the tenant to a multi-tenant client and removed the
      // unlinked tenant's wrapper client.
      db.prepare("DELETE FROM client_tenants WHERE tenant_id = ?").run("tenant-unlinked");
      db.prepare(
        `INSERT INTO clients (id, display_name, created_by, created_at, updated_at) VALUES ('cli_acme', 'Acme', 'op', ?, ?)`,
      ).run(T, T);
      db.prepare("UPDATE client_tenants SET client_id = 'cli_acme' WHERE tenant_id = ?").run(TENANT);

      migrateToLatest(db);
      expect(countRows(db, "policy_documents", "tenantId", "cli_acme")).toBe(1);
      expect(countRows(db, "policy_documents", "tenantId", CLIENT)).toBe(0);
      expect(countRows(db, "policy_documents", "tenantId", "tenant-unlinked")).toBe(1);
    } finally {
      db.close();
    }
  });

  it("normalises legacy Client Hub framework-scope IDs to catalog IDs", () => {
    const db = openPre0153Database();
    try {
      seedLegacyTenantData(db, TENANT);
      runMigrations(db, loadMigrations(migrationsDir).filter((m) => m.version <= 153));
      for (const fw of ["cis-m365", "cmmc-2.0-l2"]) {
        db.prepare(
          `INSERT INTO client_framework_scopes (client_id, framework_id, tenant_ids_json, enclave_only, updated_by, updated_at)
           VALUES (?, ?, '[]', 1, 'op', ?)`,
        ).run(CLIENT, fw, T);
      }
      migrateToLatest(db);
      const ids = (
        db.prepare("SELECT framework_id FROM client_framework_scopes WHERE client_id = ? ORDER BY framework_id").all(CLIENT) as Array<{
          framework_id: string;
        }>
      ).map((r) => r.framework_id);
      expect(ids).toEqual(["cis-m365-v6", "cmmc"]);
      expect(canonicalFrameworkId("cis-m365")).toBe("cis-m365-v6");
      expect(canonicalFrameworkId("cmmc-2.0-l2")).toBe("cmmc");
      expect(canonicalFrameworkId("hipaa")).toBe("hipaa");
    } finally {
      db.close();
    }
  });
});

describe("SqliteClientsRepository.linkTenant adopts the tenant's compliance rows", () => {
  it("moves rows recorded under a tenant before it was linked, and reports retained collisions", async () => {
    const db = openPre0153Database();
    try {
      const version = migrateToLatest(db);
      const clients = new SqliteClientsRepository(db, version);
      // A tenant added after 0153 that is not wrapped in a client yet.
      seedLegacyTenantData(db, "tenant-late");
      const client = clients.createClient({ displayName: "Late Co", actor: "op" });
      db.prepare(
        `INSERT INTO ssp_profiles (tenantId, organizationName, systemName, updatedBy, updatedAt)
         VALUES (?, 'Late Co', 'Client SSP', 'op', ?)`,
      ).run(client.id, T);

      clients.linkTenant({ clientId: client.id, tenantId: "tenant-late", actor: "op" });

      const decisions = await new SqliteFrameworkDecisionsRepository(db, version).listDecisions(client.id);
      expect(decisions).toHaveLength(1);
      expect(countRows(db, "evidence_artifacts", "tenantId", client.id)).toBe(1);
      // The client's own SSP profile wins; the tenant's copy is kept, not deleted.
      expect((await new SqliteSspRepository(db, version).getProfile(client.id))?.systemName).toBe("Client SSP");
      expect(countRows(db, "ssp_profiles", "tenantId", "tenant-late")).toBe(1);

      const audit = db
        .prepare("SELECT after FROM audit_events WHERE action = 'client.tenant.adopt_compliance_data'")
        .get() as { after: string };
      const payload = JSON.parse(audit.after) as { moved: Record<string, number>; retained: Record<string, number> };
      expect(payload.moved["framework_control_decisions"]).toBe(1);
      expect(payload.retained["ssp_profiles"]).toBe(1);
      expect(clients.clientExists(client.id)).toBe(true);
      expect(clients.clientExists("tenant-late")).toBe(false);
    } finally {
      db.close();
    }
  });
});
