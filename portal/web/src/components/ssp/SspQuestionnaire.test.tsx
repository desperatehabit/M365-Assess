/** @vitest-environment jsdom */

// CMMC Level 2 SSP questionnaire: renders the practices with their automated
// evidence, filters them, and saves an answer (evidence split one per line).

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SSP_PRACTICES, type SspDocumentView, type SspPracticeView } from "@m365-assess/contracts/ssp";
import { SspQuestionnaire, filterPractices, initialAnswer } from "./SspQuestionnaire";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const TENANT = "11111111-1111-1111-1111-111111111111";

function practiceView(id: string, overrides: Partial<SspPracticeView> = {}): SspPracticeView {
  const practice = SSP_PRACTICES.find((entry) => entry.id === id)!;
  return {
    practice,
    automated: { checkIds: [], findings: [], outcome: "none", runId: null },
    response: null,
    effectiveStatus: "not-assessed",
    effectiveResponsibility: practice.defaultResponsibility ?? "customer",
    statusSource: "none",
    ...overrides,
  };
}

function documentView(): SspDocumentView {
  return {
    tenantId: TENANT,
    profile: null,
    generatedAt: "2026-11-04T12:00:00.000Z",
    practices: [
      practiceView("3.1.1", {
        automated: {
          checkIds: ["CA-MFA-ALL-001"],
          findings: [{ checkId: "CA-MFA-ALL-001.1", status: "Pass", controlName: "MFA", currentValue: "Yes" }],
          outcome: "pass",
          runId: "run-1",
        },
        effectiveStatus: "implemented",
        statusSource: "automated",
      }),
      practiceView("3.10.1"),
    ],
    summary: {
      total: 2,
      byStatus: { implemented: 1, "partially-implemented": 0, planned: 0, "not-implemented": 0, "not-applicable": 0, "not-assessed": 1 },
      unanswered: 1,
      level1Implemented: 1,
      level1Total: 2,
      sprs: {
        score: 105,
        maxScore: 110,
        minScore: -203,
        deductions: [{ practiceId: "3.10.1", cmmcId: "PE.L2-3.10.1", points: 5, status: "not-assessed", poamEligible: false }],
        unassessedPoints: 5,
        conditionalThreshold: 88,
        meetsConditionalThreshold: true,
        poamIneligible: ["3.10.1"],
        sspMissing: true,
      },
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("SSP questionnaire helpers", () => {
  const views = documentView().practices;
  it("filters by family and by what still needs an answer", () => {
    expect(filterPractices(views, "PE", "all").map((view) => view.practice.id)).toEqual(["3.10.1"]);
    expect(filterPractices(views, "all", "needs-answer").map((view) => view.practice.id)).toEqual(["3.10.1"]);
    expect(filterPractices(views, "all", "gaps").map((view) => view.practice.id)).toEqual(["3.10.1"]);
  });

  it("starts the form from the automated result and the catalog responsibility", () => {
    expect(initialAnswer(views[0]!)).toMatchObject({ implementationStatus: "implemented", responsibility: "customer" });
    expect(initialAnswer(views[1]!)).toMatchObject({ implementationStatus: "not-implemented", responsibility: "shared" });
  });
});

describe("SspQuestionnaire", () => {
  it("shows the practices and the questionnaire prompt, and saves an answer", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (init?.method === "PUT") return jsonResponse({ response: {} });
      return jsonResponse(documentView());
    }) as unknown as typeof fetch;

    render(<SspQuestionnaire tenantId={TENANT} fetcher={fetcher} />);
    await screen.findByText("CMMC Level 2 System Security Plan");
    expect(screen.getByText(/1 need an answer/)).toBeTruthy();
    expect(screen.getByTestId("sprs-score").textContent).toContain("105");
    expect(screen.getByTestId("sprs-score").textContent).toContain("meets the CMMC threshold of 88");
    expect(screen.getByText("Download SSP (Word)").getAttribute("href")).toBe(`/v1/tenants/${TENANT}/ssp/document?format=docx`);

    fireEvent.click(screen.getByText(/Limit physical access to organizational systems/));
    expect(screen.getByText(/How is physical access to offices/)).toBeTruthy();

    const card = screen.getByTestId("practice-3.10.1");
    fireEvent.change(card.querySelector("textarea")!, { target: { value: "Badge readers on every entrance." } });
    fireEvent.change(card.querySelectorAll("textarea")[1]!, { target: { value: "Access policy v3\n\nBadge roster" } });
    fireEvent.click(screen.getByText("Save answer"));

    await waitFor(() => expect(calls.some((call) => call.init?.method === "PUT")).toBe(true));
    const put = calls.find((call) => call.init?.method === "PUT")!;
    expect(put.url).toBe(`/v1/tenants/${TENANT}/ssp/practices/3.10.1`);
    expect(JSON.parse(String(put.init?.body))).toMatchObject({
      implementationStatus: "not-implemented",
      responsibility: "shared",
      narrative: "Badge readers on every entrance.",
      evidence: ["Access policy v3", "Badge roster"],
    });
  });

  it("shows a load error inline", async () => {
    const fetcher = vi.fn(async () => jsonResponse({ error: { message: "tenant is outside the caller scope" } }, 403)) as unknown as typeof fetch;
    render(<SspQuestionnaire tenantId={TENANT} fetcher={fetcher} />);
    expect((await screen.findByRole("alert")).textContent).toContain("tenant is outside the caller scope");
  });

  it("supports walkthrough mode, bulk status updates, and the finding detail drawer with NotLicensed state", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const base = documentView();
    const richView: SspDocumentView = {
      ...base,
      latestRunId: "run-1",
      runs: [{ id: "run-1", finishedAt: "2026-12-08T10:00:00.000Z", sections: ["Identity"] }],
      practices: [
        ...base.practices,
        practiceView("3.1.5", {
          automated: {
            checkIds: ["ENTRA-PIM-001"],
            findings: [
              {
                checkId: "ENTRA-PIM-001.1",
                status: "NotLicensed",
                controlName: "PIM active roles",
                currentValue: "0 assigned seats for AAD_PREMIUM_P2",
                recommendedValue: "Use eligible PIM assignments",
                collector: "Entra",
                runId: "run-1",
              },
            ],
            outcome: "not-licensed",
            runId: "run-1",
          },
          effectiveStatus: "not-assessed",
          statusSource: "none",
          assessmentSections: ["Identity"],
        }),
      ],
    };

    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      calls.push({ url: target, init });
      if (target.includes("/remediation/instructions/")) {
        return jsonResponse({ portalPath: "Entra > PIM", steps: ["Assign Entra ID P2"], notes: null });
      }
      if (init?.method === "PUT" && target.endsWith("/ssp/practices")) {
        return jsonResponse({ updated: 2, cleared: 0 });
      }
      return jsonResponse(richView);
    }) as unknown as typeof fetch;

    render(<SspQuestionnaire tenantId={TENANT} fetcher={fetcher} />);
    await screen.findByText("CMMC Level 2 System Security Plan");

    // Open finding detail drawer for NotLicensed practice
    fireEvent.click(screen.getByText(/Employ the principle of least privilege/));
    fireEvent.click(screen.getByTestId("ssp-finding-detail-ENTRA-PIM-001.1"));
    expect(screen.getByTestId("ssp-finding-drawer")).toBeTruthy();
    expect(screen.getByTestId("ssp-finding-drawer-not-licensed")).toBeTruthy();
    fireEvent.click(screen.getByTestId("ssp-finding-drawer-close"));
    expect(screen.queryByTestId("ssp-finding-drawer")).toBeNull();

    // Switch to Walkthrough mode
    fireEvent.click(screen.getByTestId("mode-walkthrough"));
    expect(screen.getByTestId("ssp-walkthrough-view")).toBeTruthy();
    expect(screen.getByTestId("walkthrough-counter").textContent).toContain("of 3");

    // Return to List view and perform bulk update
    fireEvent.click(screen.getByTestId("mode-list"));
    fireEvent.click(screen.getByTestId("ssp-bulk-select-gaps"));
    expect(screen.getByTestId("ssp-bulk-bar")).toBeTruthy();
    fireEvent.change(screen.getByTestId("ssp-bulk-status-select"), { target: { value: "planned" } });
    fireEvent.change(screen.getByTestId("ssp-bulk-owner-input"), { target: { value: "SecOps" } });
    fireEvent.click(screen.getByTestId("ssp-bulk-apply-button"));

    await waitFor(() =>
      expect(calls.some((call) => call.init?.method === "PUT" && call.url.endsWith("/ssp/practices"))).toBe(true),
    );
    const bulkCall = calls.find((call) => call.init?.method === "PUT" && call.url.endsWith("/ssp/practices"))!;
    expect(JSON.parse(String(bulkCall.init?.body))).toMatchObject({
      practiceIds: ["3.10.1", "3.1.5"],
      implementationStatus: "planned",
      owner: "SecOps",
    });
  });

  it("renders inline guided remediation, allowlist toggle, SIT picker, and opt-in auto re-assess toggle", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const dlpView: SspDocumentView = {
      ...documentView(),
      latestRunId: "run-1",
      practices: [
        practiceView("3.1.3", {
          automated: {
            checkIds: ["COMPLIANCE-DLP-001"],
            findings: [
              {
                checkId: "COMPLIANCE-DLP-001.1",
                status: "Fail",
                controlName: "DLP policies enabled",
                currentValue: "0 active DLP policies",
                recommendedValue: "At least one enabled DLP policy",
                collector: "Compliance",
                runId: "run-1",
              },
            ],
            outcome: "fail",
            runId: "run-1",
          },
          effectiveStatus: "not-implemented",
          statusSource: "automated",
          assessmentSections: ["Security"],
          checkContexts: [
            {
              checkId: "COMPLIANCE-DLP-001",
              name: "Enable DLP policy",
              collector: "Compliance",
              severity: "High",
              rationale: "Prevents CUI leakage.",
              impact: "Creates DLP policy.",
              disruptionRisk: false,
              disruptionNote: null,
              remediationSummary: "Creates a Purview DLP policy for selected SITs.",
            },
          ],
        }),
      ],
    };

    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      calls.push({ url: target, init });
      if (target.endsWith("/ssp")) return jsonResponse(dlpView);
      if (target.includes("/remediation/plans?tenantId=")) {
        return jsonResponse({
          items: [{ id: "plan-1", tenantId: TENANT, runId: "run-1", createdAt: "2026-12-08T10:00:00.000Z" }],
        });
      }
      if (target.endsWith("/remediation/plans/plan-1")) {
        return jsonResponse({
          plan: { id: "plan-1", tenantId: TENANT, runId: "run-1", createdAt: "2026-12-08T10:00:00.000Z" },
          actions: [
            {
              id: "act-1",
              planId: "plan-1",
              check: "COMPLIANCE-DLP-001",
              mode: "auto",
              classification: "safe",
              state: "pending",
              command: "Invoke-Remediation -Check COMPLIANCE-DLP-001",
              target: "Purview DLP",
              result: { validated: true },
            },
          ],
        });
      }
      if (target.endsWith("/remediation/plans/plan-1/inputs")) {
        return jsonResponse({
          planId: "plan-1",
          missingCount: 1,
          actions: [
            {
              check: "COMPLIANCE-DLP-001",
              missing: ["SensitiveInfoTypes"],
              missingOneOf: [],
              inputs: [
                {
                  name: "SensitiveInfoTypes",
                  type: "string[]",
                  mandatory: true,
                  value: null,
                  source: null,
                  picker: "sensitive-info-type",
                  description: "Select Purview SITs to protect CUI.",
                },
              ],
            },
          ],
        });
      }
      if (target.includes("/remediation-allowlist")) {
        if (init?.method === "PUT") {
          return jsonResponse({ checks: [{ check: "COMPLIANCE-DLP-001" }] });
        }
        return jsonResponse({ checks: [] });
      }
      if (target.includes("/purview/sits")) {
        return jsonResponse({
          items: [{ id: "U.S. Social Security Number (SSN)", name: "U.S. Social Security Number (SSN)", publisher: "Microsoft" }],
        });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    render(
      <SspQuestionnaire
        tenantId={TENANT}
        fetcher={fetcher}
        canPlan
        canApply
        canCreateRun
        enableRemediation
      />,
    );

    await screen.findByTestId("ssp-plan-bar");
    await waitFor(() => expect(screen.getByTestId("ssp-plan-bar").textContent).toContain("1 validated auto-fix"));
    expect((screen.getByTestId("ssp-auto-reassess-toggle") as HTMLInputElement).checked).toBe(false);

    fireEvent.click(screen.getByText(/Control the flow of CUI/));
    await screen.findByTestId("ssp-action-COMPLIANCE-DLP-001");
    expect(screen.getByTestId("ssp-input-COMPLIANCE-DLP-001-SensitiveInfoTypes")).toBeTruthy();

    // Toggle per-check allowlist inline
    fireEvent.click(screen.getByTestId("ssp-allowlist-COMPLIANCE-DLP-001"));
    await waitFor(() =>
      expect(calls.some((call) => call.url.includes("/remediation-allowlist") && call.init?.method === "PUT")).toBe(true),
    );
    await waitFor(() =>
      expect((screen.getByTestId("ssp-allowlist-COMPLIANCE-DLP-001") as HTMLInputElement).checked).toBe(true),
    );
  });

  it("renders NIST SP 800-171A assessment objectives and saves per-objective status", async () => {
    const calls: { url: string; method?: string; body?: string }[] = [];
    const base = documentView();
    const withObjectives: SspDocumentView = {
      ...base,
      summary: {
        ...base.summary,
        objectives: {
          total: 320,
          met: 1,
          notMet: 0,
          notApplicable: 0,
          notAssessed: 319,
          completionPercent: 0,
        },
      },
      practices: [
        practiceView("3.1.2", {
          objectives: {
            total: 2,
            met: 1,
            notMet: 0,
            notApplicable: 0,
            notAssessed: 1,
            items: [
              {
                objective: {
                  id: "3.1.2[a]",
                  practiceId: "3.1.2",
                  label: "[a]",
                  statement: "the types of transactions and functions that authorized users are permitted to execute are defined.",
                },
                response: null,
                effectiveStatus: "met",
              },
              {
                objective: {
                  id: "3.1.2[b]",
                  practiceId: "3.1.2",
                  label: "[b]",
                  statement: "system access is limited to the defined types of transactions and functions for authorized users.",
                },
                response: null,
                effectiveStatus: "not-assessed",
              },
            ],
          },
        }),
      ],
    };

    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      calls.push({ url: target, method: init?.method, body: typeof init?.body === "string" ? init.body : undefined });
      if (target.endsWith("/ssp")) return jsonResponse(withObjectives);
      if (target.includes("/ssp/objectives/")) return jsonResponse({ response: { objectiveId: "3.1.2[b]", status: "met" } });
      return jsonResponse({});
    }) as unknown as typeof fetch;

    render(<SspQuestionnaire tenantId={TENANT} fetcher={fetcher} />);

    const tile = await screen.findByTestId("ssp-tile-800-171A Objectives");
    expect(tile.textContent).toContain("1 / 320");
    expect(screen.getByTestId("ssp-objectives-pill-3.1.2").textContent).toContain("800-171A: 1/2");

    fireEvent.click(screen.getByText(/Limit system access to the types of transactions/));
    await screen.findByTestId("ssp-objectives-3.1.2");
    fireEvent.click(screen.getByTestId("ssp-obj-3.1.2[b]-met"));

    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "PUT" &&
            c.url.includes("/ssp/objectives/3.1.2%5Bb%5D") &&
            c.body?.includes('"status":"met"'),
        ),
      ).toBe(true),
    );
  });
});

describe("SSP questionnaire under a Client scope (T-0998)", () => {
  it("remediates the client's CUI enclave tenant and never sends the Client ID as a tenant", async () => {
    const client = "cli_acme";
    const requests: Array<{ url: string; body: string }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, body: typeof init?.body === "string" ? init.body : "" });
      if (url.startsWith(`/v1/scopes/${client}/m365-tenants`)) {
        expect(url).toContain("frameworkId=cmmc");
        return jsonResponse({
          scopeId: client,
          kind: "client",
          clientId: client,
          tenants: [
            { tenantId: "tenant-comm", label: "Corporate", displayName: null, defaultDomain: null, role: "commercial", isPrimary: true, isCuiBoundary: false, inComplianceScope: true },
            { tenantId: "tenant-gcch", label: "Enclave", displayName: null, defaultDomain: null, role: "gcc-high", isPrimary: false, isCuiBoundary: true, inComplianceScope: true },
          ],
          defaultTenantId: "tenant-gcch",
        });
      }
      if (url.startsWith(`/v1/tenants/${client}/ssp`)) return jsonResponse({ ...documentView(), tenantId: client });
      if (url.startsWith("/v1/remediation/plans?")) return jsonResponse({ items: [] });
      if (url.includes("/remediation-allowlist")) return jsonResponse({ tenantId: "x", checks: [] });
      return jsonResponse({});
    });

    render(<SspQuestionnaire tenantId={client} fetcher={fetcher} canPlan canApply canCreateRun enableRemediation />);

    await waitFor(() =>
      expect(requests.some((r) => r.url === "/v1/remediation/plans?tenantId=tenant-gcch&limit=1")).toBe(true),
    );
    expect(screen.getByTestId("ssp-m365-tenant-select")).toBeTruthy();
    const tenantOnly = requests.filter(
      (r) => r.url.startsWith("/v1/remediation") || r.url.startsWith("/v1/runs") || r.url.includes("/remediation-"),
    );
    for (const r of tenantOnly) {
      expect(r.url).not.toContain("cli_");
      expect(r.body).not.toContain("cli_");
    }
  });
});
