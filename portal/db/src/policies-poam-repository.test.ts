import { afterEach, describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { openSqlitePoliciesPoamRepository } from "./policies-poam-repository.js";

describe("SqlitePoliciesPoamRepository (migration 0143)", () => {
  const handles: Array<{ close(): void }> = [];

  afterEach(() => {
    for (const h of handles.splice(0)) h.close();
  });

  it("manages policy draft -> publish immutable versions and POA&M items with milestones + audit events", async () => {
    const repo = await openSqlitePoliciesPoamRepository({ filename: ":memory:" });
    handles.push(repo);
    expect(repo.schemaVersion).toBeGreaterThanOrEqual(143);

    const doc = await repo.createPolicy({
      tenantId: "t-1",
      templateId: "incident-response-plan",
      title: "Incident Response Plan",
      category: "Incident Response",
      owner: "CISO",
      body: "# Incident Response Plan\nDraft body",
      nextReviewDate: "2027-12-09",
      checkIds: ["DOC-IR-001"],
      controls: [
        { frameworkId: "cis-controls-v8", controlId: "17.1" },
        { frameworkId: "hipaa", controlId: "164.308(a)(6)(i)" },
      ],
      actor: "op-1",
    });
    expect(doc.state).toBe("draft");
    expect(doc.controls).toHaveLength(2);

    const published = await repo.publishPolicy({
      tenantId: "t-1",
      docId: doc.id,
      approvedBy: "Jane Smith (CEO)",
      approvedAt: "2026-12-09",
      nextReviewDate: "2027-12-09",
      sha256: "c".repeat(64),
      evidenceArtifactId: "art-99",
      actor: "op-1",
    });
    expect(published?.document.state).toBe("published");
    expect(published?.document.currentVersion).toBe(1);
    expect(published?.version.sha256).toBe("c".repeat(64));
    expect(await repo.listVersions(doc.id)).toHaveLength(1);

    const poam = await repo.createPoamItem({
      tenantId: "t-1",
      frameworkId: "cis-controls-v8",
      controlId: "12.2",
      controlTitle: "Maintain a secure network architecture",
      weakness: "Guest Wi-Fi not segmented onto isolated VLAN",
      remediationPlan: "Configure SonicWall Guest Zone and UniFi isolated Guest VLAN",
      severity: "high",
      owner: "NetOps",
      dueDate: "2027-01-15",
      milestones: [
        { description: "Create Guest VLAN on SonicWall", dueDate: "2026-12-20" },
        { description: "Enable UniFi Client Isolation", dueDate: "2027-01-05" },
      ],
      actor: "op-1",
    });
    expect(poam.milestones).toHaveLength(2);

    const closed = await repo.updatePoamItem({
      tenantId: "t-1",
      itemId: poam.id,
      state: "closed",
      evidenceArtifactId: "art-100",
      actor: "op-2",
    });
    expect(closed?.state).toBe("closed");
    expect(closed?.closedBy).toBe("op-2");
    expect(closed?.evidenceArtifactId).toBe("art-100");

    const rawDb = (repo as unknown as { db: Database.Database }).db;
    const actions = (
      rawDb.prepare("SELECT action FROM audit_events WHERE tenantId = ? ORDER BY timestamp").all("t-1") as Array<{
        action: string;
      }>
    ).map((r) => r.action);
    expect(actions).toEqual([
      "policy.document.create",
      "policy.document.publish",
      "poam.item.create",
      "poam.item.update",
    ]);
  });
});
