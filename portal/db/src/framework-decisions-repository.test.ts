import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { openSqliteFrameworkDecisionsRepository } from "./framework-decisions-repository.js";

describe("SqliteFrameworkDecisionsRepository (migration 0140)", () => {
  const handles: Array<{ close(): void }> = [];

  afterEach(() => {
    for (const h of handles.splice(0)) h.close();
  });

  it("upserts, lists, updates, deletes decisions and logs audit events", async () => {
    const repo = await openSqliteFrameworkDecisionsRepository({ filename: ":memory:" });
    handles.push(repo);
    expect(repo.schemaVersion).toBeGreaterThanOrEqual(140);

    const saved = await repo.upsertDecision({
      tenantId: "t-1",
      frameworkId: "cis-controls-v8",
      controlId: "12.2",
      decision: "implemented",
      justification: "SonicWall VLAN segmentation verified across Corporate/Guest/IoT/Server/Management",
      evidence: ["vlan-table.png", "TICKET-412"],
      owner: "NetOps",
      reviewDate: "2027-06-01",
      metadata: { verifiedVendor: "sonicwall-fips" },
      updatedBy: "op-1",
      updatedAt: "2026-12-08T19:00:00.000Z",
    });

    expect(saved.decision).toBe("implemented");
    expect(saved.metadata).toEqual({ verifiedVendor: "sonicwall-fips" });

    const listAll = await repo.listDecisions("t-1");
    expect(listAll).toHaveLength(1);
    expect(await repo.listDecisions("t-1", "hipaa")).toHaveLength(0);

    const deleted = await repo.deleteDecision("t-1", "cis-controls-v8", "12.2", "op-2");
    expect(deleted).toBe(true);
    expect(await repo.getDecision("t-1", "cis-controls-v8", "12.2")).toBeUndefined();
    expect(await repo.deleteDecision("t-1", "cis-controls-v8", "12.2", "op-2")).toBe(false);

    const rawDb = (repo as unknown as { db: Database.Database }).db;
    const events = rawDb
      .prepare("SELECT action, targetId FROM audit_events WHERE tenantId = ? ORDER BY timestamp")
      .all("t-1") as Array<{ action: string; targetId: string }>;
    expect(events.map((e) => e.action)).toEqual([
      "framework.decision.update",
      "framework.decision.clear",
    ]);
    expect(events[0].targetId).toBe("cis-controls-v8/12.2");
  });
});
