import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { openSqliteCisWorksheetRepository, type CisDecisionUpsert } from "./cis-worksheet-repository.js";

const TENANT_A = "11111111-1111-1111-1111-111111111111";
const TENANT_B = "22222222-2222-2222-2222-222222222222";
const BENCHMARK = "cis-m365-v6";

const tempDirs: string[] = [];

function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "m365-cis-worksheet-"));
  tempDirs.push(dir);
  return join(dir, "portal.db");
}

afterEach(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
  tempDirs.length = 0;
});

function auditRows(filename: string): { action: string; actorUserId: string; targetId: string; before: string | null; after: string | null }[] {
  const raw = new Database(filename, { readonly: true });
  try {
    return raw
      .prepare("SELECT action, actorUserId, targetId, before, after FROM audit_events ORDER BY rowid")
      .all() as { action: string; actorUserId: string; targetId: string; before: string | null; after: string | null }[];
  } finally {
    raw.close();
  }
}

function decision(overrides: Partial<CisDecisionUpsert> = {}): CisDecisionUpsert {
  return {
    tenantId: TENANT_A,
    benchmark: BENCHMARK,
    recommendationId: "1.3.8",
    decision: "implemented",
    justification: "Checked in the Sway admin settings.",
    evidence: ["Screenshot 2026-11-29"],
    owner: null,
    reviewDate: null,
    updatedBy: "consultant-1",
    ...overrides,
  };
}

describe("SqliteCisWorksheetRepository", () => {
  it("starts with no decisions and no settings", async () => {
    const repo = await openSqliteCisWorksheetRepository({ filename: tempDbPath() });
    try {
      expect(await repo.listDecisions(TENANT_A, BENCHMARK)).toEqual([]);
      expect(await repo.getDecision(TENANT_A, BENCHMARK, "1.3.8")).toBeUndefined();
      expect(await repo.getSettings(TENANT_A, BENCHMARK)).toBeUndefined();
    } finally {
      repo.close();
    }
  });

  it("stores a decision and returns it as given", async () => {
    const repo = await openSqliteCisWorksheetRepository({ filename: tempDbPath() });
    try {
      const saved = await repo.upsertDecision(decision({ owner: "IT manager", reviewDate: "2027-06-01", updatedAt: "2026-11-29T10:00:00.000Z" }));
      expect(saved).toEqual({
        tenantId: TENANT_A,
        benchmark: BENCHMARK,
        recommendationId: "1.3.8",
        decision: "implemented",
        justification: "Checked in the Sway admin settings.",
        evidence: ["Screenshot 2026-11-29"],
        owner: "IT manager",
        reviewDate: "2027-06-01",
        updatedBy: "consultant-1",
        updatedAt: "2026-11-29T10:00:00.000Z",
      });
      expect(await repo.getDecision(TENANT_A, BENCHMARK, "1.3.8")).toEqual(saved);
    } finally {
      repo.close();
    }
  });

  it("replaces the decision for the same recommendation instead of adding a second", async () => {
    const repo = await openSqliteCisWorksheetRepository({ filename: tempDbPath() });
    try {
      await repo.upsertDecision(decision());
      await repo.upsertDecision(decision({ decision: "accepted-risk", justification: "Sway is used with partners.", evidence: [], updatedBy: "consultant-2" }));
      const all = await repo.listDecisions(TENANT_A, BENCHMARK);
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({ decision: "accepted-risk", justification: "Sway is used with partners.", evidence: [], updatedBy: "consultant-2" });
    } finally {
      repo.close();
    }
  });

  it("keeps tenants and benchmarks apart", async () => {
    const repo = await openSqliteCisWorksheetRepository({ filename: tempDbPath() });
    try {
      await repo.upsertDecision(decision());
      await repo.upsertDecision(decision({ tenantId: TENANT_B, decision: "not-applicable" }));
      await repo.upsertDecision(decision({ benchmark: "cis-m365-v7", decision: "not-implemented" }));
      expect((await repo.listDecisions(TENANT_A, BENCHMARK)).map((row) => row.decision)).toEqual(["implemented"]);
      expect((await repo.listDecisions(TENANT_B, BENCHMARK)).map((row) => row.decision)).toEqual(["not-applicable"]);
      expect((await repo.listDecisions(TENANT_A, "cis-m365-v7")).map((row) => row.decision)).toEqual(["not-implemented"]);
    } finally {
      repo.close();
    }
  });

  it("clears a decision, and says so when there was none", async () => {
    const repo = await openSqliteCisWorksheetRepository({ filename: tempDbPath() });
    try {
      await repo.upsertDecision(decision());
      expect(await repo.deleteDecision(TENANT_A, BENCHMARK, "1.3.8", "consultant-1")).toBe(true);
      expect(await repo.listDecisions(TENANT_A, BENCHMARK)).toEqual([]);
      expect(await repo.deleteDecision(TENANT_A, BENCHMARK, "1.3.8", "consultant-1")).toBe(false);
    } finally {
      repo.close();
    }
  });

  it("sets and clears the run the worksheet compares against", async () => {
    const repo = await openSqliteCisWorksheetRepository({ filename: tempDbPath() });
    try {
      expect(await repo.setBaselineRun(TENANT_A, BENCHMARK, "run-1", "consultant-1")).toMatchObject({ baselineRunId: "run-1", updatedBy: "consultant-1" });
      expect((await repo.getSettings(TENANT_A, BENCHMARK))?.baselineRunId).toBe("run-1");
      expect(await repo.getSettings(TENANT_B, BENCHMARK)).toBeUndefined();
      expect((await repo.setBaselineRun(TENANT_A, BENCHMARK, null, "consultant-2")).baselineRunId).toBeNull();
    } finally {
      repo.close();
    }
  });

  it("records who changed what, with the value before and after", async () => {
    const filename = tempDbPath();
    const repo = await openSqliteCisWorksheetRepository({ filename });
    try {
      await repo.upsertDecision(decision());
      await repo.upsertDecision(decision({ decision: "accepted-risk", updatedBy: "consultant-2" }));
      await repo.deleteDecision(TENANT_A, BENCHMARK, "1.3.8", "consultant-3");
      await repo.setBaselineRun(TENANT_A, BENCHMARK, "run-1", "consultant-1");
    } finally {
      repo.close();
    }
    const rows = auditRows(filename);
    expect(rows.map((row) => [row.action, row.actorUserId, row.targetId])).toEqual([
      ["cis.decision.update", "consultant-1", "cis-m365-v6/1.3.8"],
      ["cis.decision.update", "consultant-2", "cis-m365-v6/1.3.8"],
      ["cis.decision.clear", "consultant-3", "cis-m365-v6/1.3.8"],
      ["cis.baseline.set", "consultant-1", "cis-m365-v6"],
    ]);
    expect(rows[0]!.before).toBeNull();
    expect(JSON.parse(rows[1]!.before!)).toMatchObject({ decision: "implemented" });
    expect(JSON.parse(rows[1]!.after!)).toMatchObject({ decision: "accepted-risk" });
    expect(rows[2]!.after).toBeNull();
    expect(JSON.parse(rows[3]!.after!)).toEqual({ baselineRunId: "run-1" });
  });
});
