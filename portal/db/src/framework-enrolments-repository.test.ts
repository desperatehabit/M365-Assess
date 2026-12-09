import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { openSqliteFrameworkEnrolmentsRepository } from "./framework-enrolments-repository.js";

describe("SqliteFrameworkEnrolmentsRepository (migration 0141)", () => {
  const handles: Array<{ close(): void }> = [];

  afterEach(() => {
    for (const h of handles.splice(0)) h.close();
  });

  it("enrols, updates, lists across tenants, deletes enrolments, and writes audit events", async () => {
    const repo = await openSqliteFrameworkEnrolmentsRepository({ filename: ":memory:" });
    handles.push(repo);
    expect(repo.schemaVersion).toBeGreaterThanOrEqual(141);

    const created = await repo.upsertEnrolment({
      tenantId: "t-1",
      frameworkId: "cis-controls-v8",
      targetProfile: "IG1",
      scopeNote: "Standard MSP baseline",
      actor: "op-1",
      timestamp: "2026-12-08T19:00:00.000Z",
    });
    expect(created.enrolledBy).toBe("op-1");
    expect(created.targetProfile).toBe("IG1");

    const updated = await repo.upsertEnrolment({
      tenantId: "t-1",
      frameworkId: "cis-controls-v8",
      targetProfile: "IG2",
      scopeNote: "Upgraded to IG2",
      actor: "op-2",
      timestamp: "2026-12-08T20:00:00.000Z",
    });
    // Preserves original enrolledBy / enrolledAt while updating targetProfile + updatedBy.
    expect(updated.enrolledBy).toBe("op-1");
    expect(updated.enrolledAt).toBe("2026-12-08T19:00:00.000Z");
    expect(updated.updatedBy).toBe("op-2");
    expect(updated.targetProfile).toBe("IG2");

    await repo.upsertEnrolment({
      tenantId: "t-2",
      frameworkId: "hipaa",
      targetProfile: null,
      scopeNote: "Clinic ePHI scope",
      actor: "op-1",
    });

    expect(await repo.listEnrolments("t-1")).toHaveLength(1);
    expect(await repo.listEnrolments()).toHaveLength(2);

    expect(await repo.deleteEnrolment("t-1", "cis-controls-v8", "op-2")).toBe(true);
    expect(await repo.deleteEnrolment("t-1", "cis-controls-v8", "op-2")).toBe(false);

    const rawDb = (repo as unknown as { db: Database.Database }).db;
    const events = rawDb
      .prepare("SELECT action, targetId FROM audit_events WHERE tenantId = ? ORDER BY timestamp")
      .all("t-1") as Array<{ action: string; targetId: string }>;
    expect(events.map((e) => e.action)).toEqual([
      "framework.enrolment.upsert",
      "framework.enrolment.upsert",
      "framework.enrolment.delete",
    ]);
  });
});
