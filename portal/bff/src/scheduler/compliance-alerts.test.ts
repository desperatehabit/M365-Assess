import { describe, expect, it } from "vitest";
import type { AlertEventInsert } from "@m365-assess/db";
import {
  EVIDENCE_FRESHNESS_ALERT_RULE_ID,
  POLICY_REVIEW_OVERDUE_ALERT_RULE_ID,
  scanEvidenceFreshness,
  scanPolicyReviewOverdue,
  type ComplianceAlertEvent,
} from "./compliance-alerts.js";

function createFakeAlerting() {
  const events: ComplianceAlertEvent[] = [];
  return {
    events,
    async listEvents() {
      return { items: events, nextCursor: null };
    },
    async createEvent(insert: AlertEventInsert) {
      events.push({
        id: `ev-${events.length + 1}`,
        ruleId: insert.ruleId,
        tenantId: insert.tenantId,
        state: insert.state ?? "open",
        payload: (insert.payload ?? null) as Record<string, unknown> | null,
      });
    },
  };
}

describe("Recurring Evidence Freshness & Policy Review Overdue scheduler scans", () => {
  it("raises deduplicated EPIC-029 alerts for stale evidence artifacts", async () => {
    const alerting = createFakeAlerting();
    const deps = {
      tenants: { listTenants: async () => [{ id: "t1", displayName: "Contoso" }] },
      evidence: {
        listArtifacts: async () => [
          {
            id: "art-1",
            tenantId: "t1",
            filename: "fw-config.json",
            title: "Firewall Config Export",
            description: "",
            sha256: "a".repeat(64),
            mediaType: "application/json",
            sizeBytes: 120,
            source: "manual-upload" as const,
            sourceRef: null,
            collectedAt: "2026-01-01T00:00:00.000Z",
            collectedBy: "admin",
            storageRef: "ref",
            links: [],
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        ],
        listPolicies: async () => [],
      },
      alerting,
      now: () => new Date("2026-12-09T12:00:00.000Z"),
    };

    const run1 = await scanEvidenceFreshness(deps);
    expect(run1.staleArtifacts).toBe(1);
    expect(run1.alertsRaised).toBe(1);
    expect(alerting.events[0]?.ruleId).toBe(EVIDENCE_FRESHNESS_ALERT_RULE_ID);

    // Second run deduplicates while alert stays open
    const run2 = await scanEvidenceFreshness(deps);
    expect(run2.alertsRaised).toBe(0);
  });

  it("raises deduplicated EPIC-029 alerts for overdue published policy reviews", async () => {
    const alerting = createFakeAlerting();
    const deps = {
      tenants: { listTenants: async () => [{ id: "t1", displayName: "Contoso" }] },
      policies: {
        listPolicies: async () => [
          {
            id: "pol-1",
            tenantId: "t1",
            templateId: "incident-response-plan",
            title: "Incident Response Plan",
            category: "Incident Response",
            state: "published" as const,
            currentVersion: 1,
            contentMarkdown: "# IRP",
            variables: {},
            reviewCadenceDays: 365,
            nextReviewDate: "2026-11-01",
            approvedBy: "ciso@contoso.example",
            approvedAt: "2025-11-01T00:00:00.000Z",
            publishedArtifactId: "art-pol-1",
            publishedSha256: "b".repeat(64),
            checkIds: ["DOC-IR-001"],
            controls: [{ frameworkId: "cis-controls-v8", controlId: "17.1" }],
            updatedBy: "admin",
            updatedAt: "2025-11-01T00:00:00.000Z",
            createdAt: "2025-11-01T00:00:00.000Z",
          },
        ],
      },
      alerting,
      now: () => new Date("2026-12-09T12:00:00.000Z"),
    };

    const run1 = await scanPolicyReviewOverdue(deps);
    expect(run1.overduePolicies).toBe(1);
    expect(run1.alertsRaised).toBe(1);
    expect(alerting.events[0]?.ruleId).toBe(POLICY_REVIEW_OVERDUE_ALERT_RULE_ID);

    // Second run deduplicates
    const run2 = await scanPolicyReviewOverdue(deps);
    expect(run2.alertsRaised).toBe(0);
  });
});
