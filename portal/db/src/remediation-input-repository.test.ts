import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import {
  REMEDIATION_INPUT_SHARED,
  openSqliteRemediationInputRepository,
} from "./remediation-input-repository.js";

const TENANT_A = "11111111-1111-1111-1111-111111111111";
const TENANT_B = "22222222-2222-2222-2222-222222222222";

const tempDirs: string[] = [];

function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "m365-remediation-inputs-"));
  tempDirs.push(dir);
  return join(dir, "portal.db");
}

afterEach(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
  tempDirs.length = 0;
});

function auditRows(filename: string): { action: string; targetId: string; before: string | null; after: string | null }[] {
  const raw = new Database(filename, { readonly: true });
  try {
    return raw
      .prepare("SELECT action, targetId, before, after FROM audit_events ORDER BY rowid")
      .all() as { action: string; targetId: string; before: string | null; after: string | null }[];
  } finally {
    raw.close();
  }
}

describe("SqliteRemediationInputRepository", () => {
  it("stores each JSON value type and reads it back as the same type", async () => {
    const repo = await openSqliteRemediationInputRepository({ filename: tempDbPath() });
    try {
      const base = { tenantId: TENANT_A, updatedBy: "operator-1" };
      await repo.upsertInput({ ...base, checkId: REMEDIATION_INPUT_SHARED, name: "BreakGlassAccountId", value: ["id-1", "id-2"] });
      await repo.upsertInput({ ...base, checkId: "DEFENDER-OUTBOUND-001", name: "NotifyAddress", value: "soc@example.com" });
      await repo.upsertInput({ ...base, checkId: "TEAMS-EXTACCESS-003", name: "DisableFederation", value: true });
      await repo.upsertInput({ ...base, checkId: "SPO-SHARING-005", name: "Days", value: 30 });

      const byName = Object.fromEntries((await repo.listInputs(TENANT_A)).map((row) => [row.name, row.value]));
      expect(byName).toEqual({
        BreakGlassAccountId: ["id-1", "id-2"],
        NotifyAddress: "soc@example.com",
        DisableFederation: true,
        Days: 30,
      });
    } finally {
      repo.close();
    }
  });

  it("replaces a value on the same tenant, check and name", async () => {
    const repo = await openSqliteRemediationInputRepository({ filename: tempDbPath() });
    try {
      const key = { tenantId: TENANT_A, checkId: REMEDIATION_INPUT_SHARED, name: "BreakGlassAccountId" };
      await repo.upsertInput({ ...key, value: ["id-1"], updatedBy: "operator-1" });
      const updated = await repo.upsertInput({ ...key, value: ["id-1", "id-2"], updatedBy: "operator-2" });

      expect(updated.value).toEqual(["id-1", "id-2"]);
      expect(updated.updatedBy).toBe("operator-2");
      expect(await repo.listInputs(TENANT_A)).toHaveLength(1);
    } finally {
      repo.close();
    }
  });

  it("keeps a shared value and a check-specific value of the same name apart", async () => {
    const repo = await openSqliteRemediationInputRepository({ filename: tempDbPath() });
    try {
      const base = { tenantId: TENANT_A, name: "AllowedDomain", updatedBy: "operator-1" };
      await repo.upsertInput({ ...base, checkId: REMEDIATION_INPUT_SHARED, value: ["partner.example"] });
      await repo.upsertInput({ ...base, checkId: "SPO-SHARING-003", value: ["supplier.example"] });

      expect((await repo.getInput(TENANT_A, REMEDIATION_INPUT_SHARED, "AllowedDomain"))?.value).toEqual(["partner.example"]);
      expect((await repo.getInput(TENANT_A, "SPO-SHARING-003", "AllowedDomain"))?.value).toEqual(["supplier.example"]);
    } finally {
      repo.close();
    }
  });

  it("never returns another tenant's inputs", async () => {
    const repo = await openSqliteRemediationInputRepository({ filename: tempDbPath() });
    try {
      await repo.upsertInput({ tenantId: TENANT_A, checkId: REMEDIATION_INPUT_SHARED, name: "BreakGlassAccountId", value: ["a"], updatedBy: "operator-1" });
      await repo.upsertInput({ tenantId: TENANT_B, checkId: REMEDIATION_INPUT_SHARED, name: "BreakGlassAccountId", value: ["b"], updatedBy: "operator-1" });

      expect((await repo.listInputs(TENANT_A)).map((row) => row.value)).toEqual([["a"]]);
      expect(await repo.getInput(TENANT_B, REMEDIATION_INPUT_SHARED, "BreakGlassAccountId")).toMatchObject({ value: ["b"] });
    } finally {
      repo.close();
    }
  });

  it("deletes one input and reports whether it existed", async () => {
    const repo = await openSqliteRemediationInputRepository({ filename: tempDbPath() });
    try {
      await repo.upsertInput({ tenantId: TENANT_A, checkId: "DEFENDER-OUTBOUND-001", name: "NotifyAddress", value: "soc@example.com", updatedBy: "operator-1" });

      expect(await repo.deleteInput(TENANT_A, "DEFENDER-OUTBOUND-001", "NotifyAddress", "operator-2")).toBe(true);
      expect(await repo.deleteInput(TENANT_A, "DEFENDER-OUTBOUND-001", "NotifyAddress", "operator-2")).toBe(false);
      expect(await repo.listInputs(TENANT_A)).toEqual([]);
    } finally {
      repo.close();
    }
  });

  it("records who set and who cleared an input, with the value before and after", async () => {
    const filename = tempDbPath();
    const repo = await openSqliteRemediationInputRepository({ filename });
    try {
      const key = { tenantId: TENANT_A, checkId: REMEDIATION_INPUT_SHARED, name: "BreakGlassAccountId" };
      await repo.upsertInput({ ...key, value: ["id-1"], updatedBy: "operator-1" });
      await repo.upsertInput({ ...key, value: ["id-2"], updatedBy: "operator-1" });
      await repo.deleteInput(TENANT_A, key.checkId, key.name, "operator-2");
    } finally {
      repo.close();
    }

    const rows = auditRows(filename);
    expect(rows.map((row) => row.action)).toEqual([
      "remediation.input.set",
      "remediation.input.set",
      "remediation.input.clear",
    ]);
    expect(rows[0]).toMatchObject({ targetId: "*/BreakGlassAccountId", before: null, after: '{"value":["id-1"]}' });
    expect(rows[1]).toMatchObject({ before: '{"value":["id-1"]}', after: '{"value":["id-2"]}' });
    expect(rows[2]).toMatchObject({ before: '{"value":["id-2"]}', after: null });
  });
});
