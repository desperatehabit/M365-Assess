/** @vitest-environment jsdom */
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { PoamLibraryView, PoliciesLibraryView } from "@m365-assess/contracts/policies";
import { PoamConsole } from "../poam/PoamConsole";
import { PoliciesConsole } from "./PoliciesConsole";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const POLICIES_FIXTURE: PoliciesLibraryView = {
  tenantId: "t-1",
  tenantName: "Contoso Health",
  summary: {
    total: 1,
    published: 0,
    draft: 1,
    inReview: 0,
    reviewOverdue: 0,
    reviewDueSoon: 0,
    controlsCovered: 0,
  },
  documents: [
    {
      id: "doc-1",
      tenantId: "t-1",
      templateId: "incident-response-plan",
      title: "Incident Response Plan",
      category: "Incident Response",
      state: "draft",
      owner: "CISO",
      body: "# Incident Response Plan\nDraft",
      currentVersion: 0,
      approvedBy: null,
      approvedAt: null,
      nextReviewDate: "2027-12-09",
      checkIds: ["DOC-IR-001"],
      controls: [{ frameworkId: "cis-controls-v8", controlId: "17.1" }],
      updatedBy: "op-1",
      updatedAt: "2026-12-09T10:00:00.000Z",
      createdAt: "2026-12-09T10:00:00.000Z",
      isReviewOverdue: false,
      reviewDueSoon: false,
      versionsCount: 0,
    },
  ],
};

const POAM_FIXTURE: PoamLibraryView = {
  tenantId: "t-1",
  tenantName: "Contoso Health",
  summary: { total: 1, open: 1, inProgress: 0, proposedClosure: 0, closed: 0, deferred: 0, overdue: 1 },
  items: [
    {
      id: "poam-1",
      tenantId: "t-1",
      frameworkId: "cis-controls-v8",
      controlId: "3.6",
      controlTitle: "Encrypt data on end-user devices",
      weakness: "BitLocker disabled on 3 laptops",
      remediationPlan: "Assign Intune BitLocker profile",
      severity: "high",
      state: "open",
      owner: "SecOps",
      dueDate: "2026-12-01",
      remediationPlanId: null,
      evidenceArtifactId: null,
      closedAt: null,
      closedBy: null,
      milestones: [],
      createdBy: "op-1",
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedBy: "op-1",
      updatedAt: "2026-11-01T00:00:00.000Z",
      isOverdue: true,
      daysOverdue: 8,
      closureSuggested: true,
    },
  ],
};

describe("PoliciesConsole & PoamConsole", () => {
  it("generates policy starter set, opens editor, and publishes a policy", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method });

      if (url === "/v1/policy-templates") {
        return json(200, {
          items: [
            {
              id: "incident-response-plan",
              title: "Incident Response Plan",
              category: "Incident Response",
              version: "1.0.0",
              reviewCadenceDays: 365,
              summary: "IRP",
              variables: [],
              checkIds: ["DOC-IR-001"],
              frameworks: {},
              provenance: "MIT",
            },
          ],
        });
      }
      if (url.endsWith("/policies/generate-set")) {
        return json(201, { createdCount: 20, skippedCount: 0, items: [] });
      }
      if (url.endsWith("/policies/doc-1") && method === "GET") {
        return json(200, { ...POLICIES_FIXTURE.documents[0], versions: [] });
      }
      if (url.endsWith("/policies/doc-1") && method === "PUT") {
        return json(200, POLICIES_FIXTURE.documents[0]);
      }
      if (url.endsWith("/policies/doc-1/publish")) {
        return json(200, {
          document: { ...POLICIES_FIXTURE.documents[0], state: "published", currentVersion: 1 },
          version: {
            id: "v1",
            documentId: "doc-1",
            versionNumber: 1,
            body: "",
            sha256: "a".repeat(64),
            approvedBy: "Jane CEO",
            approvedAt: "2026-12-09",
            evidenceArtifactId: "art-1",
            createdBy: "op-1",
            createdAt: "2026-12-09T12:00:00.000Z",
          },
        });
      }
      return json(200, POLICIES_FIXTURE);
    });

    render(<PoliciesConsole tenantId="t-1" fetcher={fetcher} />);

    const row = await screen.findByTestId("policy-row-doc-1");
    expect(row.textContent).toContain("Incident Response Plan");

    fireEvent.click(screen.getByTestId("policies-generate-set-btn"));
    await waitFor(() => expect(screen.getByTestId("policies-notice").textContent).toContain("20 policy draft(s)"));

    fireEvent.click(screen.getByTestId("policy-edit-doc-1"));
    await screen.findByTestId("policy-editor-panel");

    fireEvent.change(screen.getByLabelText("Client approver"), { target: { value: "Jane CEO" } });
    fireEvent.click(screen.getByTestId("policy-publish-btn"));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/policies/doc-1/publish"))).toBe(true));
  });

  it("renders POA&M items with closure suggestion badge, proposes items, and closes an item", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ url, method });
      if (url.endsWith("/poam/propose")) return json(201, { createdCount: 3, items: [] });
      if (url.endsWith("/poam/poam-1") && method === "PUT") return json(200, { ...POAM_FIXTURE.items[0], state: "closed" });
      return json(200, POAM_FIXTURE);
    });

    render(<PoamConsole tenantId="t-1" fetcher={fetcher} />);

    await screen.findByTestId("poam-row-poam-1");
    expect(screen.getByTestId("poam-closure-badge-poam-1").textContent).toContain("ready to close");

    fireEvent.click(screen.getByTestId("poam-propose-toggle"));
    fireEvent.click(screen.getByTestId("poam-propose-submit"));
    await waitFor(() => expect(screen.getByTestId("poam-notice").textContent).toContain("3 POA&M item(s)"));

    fireEvent.click(screen.getByTestId("poam-close-poam-1"));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/poam/poam-1") && c.method === "PUT")).toBe(true));
  });
});
