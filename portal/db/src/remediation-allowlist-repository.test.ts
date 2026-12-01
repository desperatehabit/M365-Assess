import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { openSqliteRemediationAllowlistRepository } from "./remediation-allowlist-repository.js";

const TENANT_A = "11111111-1111-1111-1111-111111111111";
const TENANT_B = "22222222-2222-2222-2222-222222222222";

const tempDirs: string[] = [];

function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "m365-remediation-allowlist-"));
  tempDirs.push(dir);
  return join(dir, "portal.db");
}

afterEach(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
  tempDirs.length = 0;
});

function auditRows(filename: string): { action: string; actorUserId: string; before: string; after: string }[] {
  const raw = new Database(filename, { readonly: true });
  try {
    return raw
      .prepare("SELECT action, actorUserId, before, after FROM audit_events ORDER BY rowid")
      .all() as { action: string; actorUserId: string; before: string; after: string }[];
  } finally {
    raw.close();
  }
}

describe("SqliteRemediationAllowlistRepository", () => {
  it("starts with nothing allowed for a tenant", async () => {
    const repo = await openSqliteRemediationAllowlistRepository({ filename: tempDbPath() });
    try {
      expect(await repo.listAllowed(TENANT_A)).toEqual([]);
    } finally {
      repo.close();
    }
  });

  it("makes the list exactly what it is given, without repeats", async () => {
    const repo = await openSqliteRemediationAllowlistRepository({ filename: tempDbPath() });
    try {
      await repo.replaceAllowed(TENANT_A, ["EXO-MAILTIPS-001", "CA-MFA-ALL-001", "EXO-MAILTIPS-001"], "admin-1");
      expect((await repo.listAllowed(TENANT_A)).map((entry) => entry.checkId)).toEqual(["CA-MFA-ALL-001", "EXO-MAILTIPS-001"]);

      await repo.replaceAllowed(TENANT_A, ["CA-MFA-ALL-001", "SPO-AUTH-001"], "admin-2");
      expect((await repo.listAllowed(TENANT_A)).map((entry) => entry.checkId)).toEqual(["CA-MFA-ALL-001", "SPO-AUTH-001"]);
    } finally {
      repo.close();
    }
  });

  it("keeps who allowed a check when the list is saved again with it still on", async () => {
    const repo = await openSqliteRemediationAllowlistRepository({ filename: tempDbPath() });
    try {
      await repo.replaceAllowed(TENANT_A, ["CA-MFA-ALL-001"], "admin-1");
      const after = await repo.replaceAllowed(TENANT_A, ["CA-MFA-ALL-001", "SPO-AUTH-001"], "admin-2");
      expect(Object.fromEntries(after.map((entry) => [entry.checkId, entry.addedBy]))).toEqual({
        "CA-MFA-ALL-001": "admin-1",
        "SPO-AUTH-001": "admin-2",
      });
    } finally {
      repo.close();
    }
  });

  it("clears the list when given nothing", async () => {
    const repo = await openSqliteRemediationAllowlistRepository({ filename: tempDbPath() });
    try {
      await repo.replaceAllowed(TENANT_A, ["CA-MFA-ALL-001"], "admin-1");
      expect(await repo.replaceAllowed(TENANT_A, [], "admin-1")).toEqual([]);
    } finally {
      repo.close();
    }
  });

  it("never lets one tenant's list affect another's", async () => {
    const repo = await openSqliteRemediationAllowlistRepository({ filename: tempDbPath() });
    try {
      await repo.replaceAllowed(TENANT_A, ["CA-MFA-ALL-001"], "admin-1");
      await repo.replaceAllowed(TENANT_B, ["SPO-AUTH-001"], "admin-1");
      await repo.replaceAllowed(TENANT_A, [], "admin-1");

      expect(await repo.listAllowed(TENANT_A)).toEqual([]);
      expect((await repo.listAllowed(TENANT_B)).map((entry) => entry.checkId)).toEqual(["SPO-AUTH-001"]);
    } finally {
      repo.close();
    }
  });

  it("records each change with the list before and after, and nothing for a save that changes nothing", async () => {
    const filename = tempDbPath();
    const repo = await openSqliteRemediationAllowlistRepository({ filename });
    try {
      await repo.replaceAllowed(TENANT_A, ["CA-MFA-ALL-001"], "admin-1");
      await repo.replaceAllowed(TENANT_A, ["CA-MFA-ALL-001"], "admin-1");
      await repo.replaceAllowed(TENANT_A, ["SPO-AUTH-001"], "admin-2");
    } finally {
      repo.close();
    }

    const rows = auditRows(filename);
    expect(rows.map((row) => [row.action, row.actorUserId])).toEqual([
      ["remediation.allowlist.set", "admin-1"],
      ["remediation.allowlist.set", "admin-2"],
    ]);
    expect(JSON.parse(rows[1]!.before)).toEqual({ checks: ["CA-MFA-ALL-001"] });
    expect(JSON.parse(rows[1]!.after)).toEqual({ checks: ["SPO-AUTH-001"], added: ["SPO-AUTH-001"], removed: ["CA-MFA-ALL-001"] });
  });
});
