// CIS worksheet adapters over real SQLite repositories (T-0990).
import { SqliteCisWorksheetRepository, SqliteRepository, loadMigrations, runMigrations } from "@m365-assess/db";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { createCisRunSource, createCisStore } from "./cis.js";

async function setup() {
  const db = new Database(":memory:");
  const version = runMigrations(db, loadMigrations());
  const repo = new SqliteRepository(db, version, "memory");
  for (const id of ["t-a", "t-b"]) {
    await repo.upsertTenant({ id, displayName: `Tenant ${id}`, defaultDomain: null, initialDomain: null, source: "direct", status: "active", excluded: false, lastRunAt: null, errorCount: 0 });
  }
  return { db, repo, cis: new SqliteCisWorksheetRepository(db, version) };
}

const baseRun = {
  tenantId: "t-a",
  parentRunId: null,
  trigger: "manual" as const,
  sections: ["Identity"],
  options: null,
  startedAt: null,
  artifactPath: null,
  summaryCounts: null,
  provenance: null,
};

describe("createCisRunSource (T-0990)", () => {
  it("lists finished runs newest first, and leaves out unfinished runs and parent runs", async () => {
    const { repo } = await setup();
    await repo.createRun({ ...baseRun, id: "old", status: "succeeded", finishedAt: "2026-11-20T00:00:00.000Z" });
    await repo.createRun({ ...baseRun, id: "partial", status: "partial", finishedAt: "2026-11-25T00:00:00.000Z", sections: ["Collaboration"] });
    await repo.createRun({ ...baseRun, id: "failed", status: "failed", finishedAt: "2026-11-26T00:00:00.000Z" });
    await repo.createRun({ ...baseRun, id: "running", status: "running", finishedAt: null });
    await repo.createRun({ ...baseRun, id: "parent", status: "succeeded", finishedAt: "2026-11-28T00:00:00.000Z" });
    await repo.createRun({ ...baseRun, id: "child", parentRunId: "parent", status: "succeeded", finishedAt: "2026-11-28T00:00:01.000Z" });
    await repo.createRun({ ...baseRun, id: "other-tenant", tenantId: "t-b", status: "succeeded", finishedAt: "2026-11-29T00:00:00.000Z" });

    const source = createCisRunSource(repo);
    expect(await source.listRuns("t-a")).toEqual([
      { id: "child", finishedAt: "2026-11-28T00:00:01.000Z", sections: ["Identity"] },
      { id: "partial", finishedAt: "2026-11-25T00:00:00.000Z", sections: ["Collaboration"] },
      { id: "old", finishedAt: "2026-11-20T00:00:00.000Z", sections: ["Identity"] },
    ]);
    expect(await source.listRuns("t-none")).toEqual([]);
  });

  it("reads a run's findings", async () => {
    const { repo } = await setup();
    await repo.createRun({ ...baseRun, id: "run-1", status: "succeeded", finishedAt: "2026-11-20T00:00:00.000Z" });
    await repo.replaceRunFindings("t-a", "run-1", [
      {
        id: "run-1:0",
        runId: "run-1",
        tenantId: "t-a",
        checkId: "SPO-SHARING-006.1",
        controlName: "Reauthentication with Verification Code",
        category: "Sharing",
        collector: "SharePoint",
        status: "Warning",
        severity: "Medium",
        currentValue: "Enabled (30 days)",
        recommendedValue: "Enabled (15 days or less)",
        evidence: null,
        frameworkRefs: ["cis-m365-v6"],
        remediationMode: null,
        createdAt: "2026-11-20T00:00:00.000Z",
        updatedAt: "2026-11-20T00:00:00.000Z",
      },
    ]);
    const findings = await createCisRunSource(repo).listFindings("t-a", "run-1");
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ checkId: "SPO-SHARING-006.1", status: "Warning", controlName: "Reauthentication with Verification Code", currentValue: "Enabled (30 days)" });
  });
});

describe("createCisStore (T-0990)", () => {
  it("stores decisions for the benchmark and returns them in the contract shape", async () => {
    const { cis } = await setup();
    const store = createCisStore(cis);
    const saved = await store.upsertDecision({
      tenantId: "t-a",
      recommendationId: "1.3.8",
      decision: "accepted-risk",
      justification: "Sway is shared with partners.",
      evidence: ["Board minutes 2026-11"],
      owner: "IT manager",
      reviewDate: "2027-06-01",
      updatedBy: "consultant-1",
      updatedAt: "2026-11-29T12:00:00.000Z",
    });
    expect(saved).toEqual({
      tenantId: "t-a",
      recommendationId: "1.3.8",
      decision: "accepted-risk",
      justification: "Sway is shared with partners.",
      evidence: ["Board minutes 2026-11"],
      owner: "IT manager",
      reviewDate: "2027-06-01",
      updatedBy: "consultant-1",
      updatedAt: "2026-11-29T12:00:00.000Z",
    });
    expect(await store.listDecisions("t-a")).toEqual([saved]);
    expect(await store.listDecisions("t-b")).toEqual([]);
    expect((await cis.listDecisions("t-a", "cis-m365-v6"))[0]?.benchmark).toBe("cis-m365-v6");

    expect(await store.deleteDecision("t-a", "1.3.8", "consultant-2")).toBe(true);
    expect(await store.deleteDecision("t-a", "1.3.8", "consultant-2")).toBe(false);
    expect(await store.listDecisions("t-a")).toEqual([]);
  });

  it("leaves out a stored decision this version does not know", async () => {
    const { cis } = await setup();
    await cis.upsertDecision({
      tenantId: "t-a",
      benchmark: "cis-m365-v6",
      recommendationId: "1.1.1",
      decision: "compensating-control",
      justification: "",
      evidence: [],
      owner: null,
      reviewDate: null,
      updatedBy: "someone",
    });
    expect(await createCisStore(cis).listDecisions("t-a")).toEqual([]);
  });

  it("keeps the baseline per tenant, with null meaning the default", async () => {
    const { cis } = await setup();
    const store = createCisStore(cis);
    expect(await store.getBaselineRunId("t-a")).toBeNull();
    await store.setBaselineRunId("t-a", "run-2", "consultant-1");
    expect(await store.getBaselineRunId("t-a")).toBe("run-2");
    expect(await store.getBaselineRunId("t-b")).toBeNull();
    await store.setBaselineRunId("t-a", null, "consultant-1");
    expect(await store.getBaselineRunId("t-a")).toBeNull();
  });
});
