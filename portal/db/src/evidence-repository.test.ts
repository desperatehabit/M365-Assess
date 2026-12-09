import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { openSqliteEvidenceRepository } from "./evidence-repository.js";

describe("SqliteEvidenceRepository (migration 0142)", () => {
  const handles: Array<{ close(): void }> = [];

  afterEach(() => {
    for (const h of handles.splice(0)) h.close();
  });

  it("stores immutable artifacts with multi-control links, policies, exports, and audit events", async () => {
    const repo = await openSqliteEvidenceRepository({ filename: ":memory:" });
    handles.push(repo);
    expect(repo.schemaVersion).toBeGreaterThanOrEqual(142);

    const art = await repo.createArtifact({
      tenantId: "t-1",
      filename: "bitlocker-status.json",
      title: "BitLocker Status Snapshot",
      description: "Observed OS volume encryption states",
      sha256: "a".repeat(64),
      mediaType: "application/json",
      sizeBytes: 512,
      source: "manual-upload",
      sourceRef: null,
      collectedAt: "2026-12-08T12:00:00.000Z",
      collectedBy: "op-1",
      storageRef: "evidence/t-1/blobs/aa/" + "a".repeat(64),
      links: [
        { frameworkId: "cis-controls-v8", controlId: "3.6", checkId: "WIN-DISK-001" },
        { frameworkId: "hipaa", controlId: "164.312(a)(2)(iv)", checkId: "WIN-DISK-001" },
      ],
    });

    expect(art.links).toHaveLength(2);
    expect((await repo.listArtifacts("t-1", { frameworkId: "hipaa" })).map((a) => a.id)).toEqual([art.id]);
    expect((await repo.listArtifacts("t-1", { frameworkId: "cmmc" }))).toHaveLength(0);

    // Adding an extra link is idempotent and preserves immutability.
    const linked = await repo.addLinks("t-1", art.id, [
      { frameworkId: "cmmc", controlId: "SC.L2-3.13.16", checkId: "WIN-DISK-001" },
    ]);
    expect(linked?.links).toHaveLength(3);

    const policy = await repo.upsertPolicy({
      tenantId: "t-1",
      frameworkId: "cis-controls-v8",
      controlId: "3.6",
      intervalDays: 30,
      actor: "op-1",
    });
    expect(policy.intervalDays).toBe(30);
    expect(await repo.listPolicies("t-1")).toHaveLength(1);

    const exp = await repo.createExport({
      tenantId: "t-1",
      frameworkId: "cis-controls-v8",
      periodStart: "2026-01-01",
      periodEnd: "2026-12-31",
      includeSuperseded: false,
      artifactCount: 1,
      sha256: "b".repeat(64),
      sizeBytes: 1024,
      storageRef: "evidence/t-1/exports/exp-1.zip",
      createdBy: "op-1",
    });
    expect((await repo.getExport("t-1", exp.id))?.sha256).toBe("b".repeat(64));
    expect(await repo.listExports("t-1")).toHaveLength(1);

    const rawDb = (repo as unknown as { db: Database.Database }).db;
    const actions = (
      rawDb
        .prepare("SELECT action FROM audit_events WHERE tenantId = ? ORDER BY timestamp")
        .all("t-1") as Array<{ action: string }>
    ).map((r) => r.action);
    expect(actions).toEqual([
      "evidence.artifact.store",
      "evidence.policy.update",
      "evidence.export.create",
    ]);
  });
});
