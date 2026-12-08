/** @vitest-environment jsdom */

// CIS benchmark worksheet: shows each recommendation with the assessment's result
// and the baseline, filters them, records and clears a decision, and changes the
// baseline run.

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CisDecisionRecord, CisRecommendationView, CisWorksheetView } from "@m365-assess/contracts/cis";
import { CisWorksheet, filterRecommendations, initialDecision, runLabel } from "./CisWorksheet";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const TENANT = "11111111-1111-1111-1111-111111111111";

function decision(recommendationId: string, value: CisDecisionRecord["decision"], overrides: Partial<CisDecisionRecord> = {}): CisDecisionRecord {
  return {
    tenantId: TENANT,
    recommendationId,
    decision: value,
    justification: "",
    evidence: [],
    owner: null,
    reviewDate: null,
    updatedBy: "consultant-1",
    updatedAt: "2026-11-29T12:00:00.000Z",
    ...overrides,
  };
}

function item(id: string, title: string, overrides: Partial<CisRecommendationView> = {}): CisRecommendationView {
  return {
    recommendation: { id, title, section: id.split(".")[0]!, level: 1, licence: "E3", profiles: ["E3-L1"], checkIds: [`CHECK-${id}`] },
    before: "not-assessed",
    current: { outcome: "not-assessed", findings: [] },
    decision: null,
    status: "needs-answer",
    statusSource: "none",
    conflict: null,
    ...overrides,
  };
}

function worksheet(overrides: Partial<CisWorksheetView> = {}): CisWorksheetView {
  const recommendations: CisRecommendationView[] = [
    item("1.1.1", "Ensure administrative accounts are cloud-only", {
      before: "fail",
      current: {
        outcome: "pass",
        findings: [{ checkId: "ENTRA-CLOUDADMIN-001.1", status: "Pass", setting: "Synced admins", currentValue: "0", runId: "run-2" }],
      },
      status: "pass",
      statusSource: "automated",
    }),
    item("1.3.8", "Ensure that Sways cannot be shared with people outside of your organization", {
      before: "review",
      current: {
        outcome: "review",
        findings: [{ checkId: "SPO-SWAY-001.1", status: "Review", setting: "Sway sharing", currentValue: "Not readable through any API", runId: "run-1" }],
      },
    }),
    item("7.2.10", "Ensure reauthentication with verification code is restricted", {
      before: "fail",
      current: {
        outcome: "fail",
        findings: [{ checkId: "SPO-SHARING-006.1", status: "Warning", setting: "Reauthentication", currentValue: "Enabled (30 days)", runId: "run-2" }],
      },
      decision: decision("7.2.10", "implemented", { justification: "Set to 15 days by hand." }),
      status: "attested",
      statusSource: "decision",
      conflict: "Recorded as implemented, but the latest assessment does not pass.",
    }),
    item("8.1.1", "Ensure external file sharing in Teams is limited", {
      before: "fail",
      current: {
        outcome: "fail",
        findings: [{ checkId: "TEAMS-FILES-001.1", status: "Fail", setting: "Cloud storage", currentValue: "Dropbox allowed", runId: "run-2" }],
      },
      decision: decision("8.1.1", "accepted-risk", { justification: "Design team uses Dropbox with clients.", owner: "IT manager", reviewDate: "2027-06-01" }),
      status: "accepted-risk",
      statusSource: "decision",
    }),
    item("5.2.2.6", "Ensure Identity Protection user risk policies are enabled", {
      before: "not-licensed",
      current: { outcome: "not-licensed", findings: [{ checkId: "CA-USERRISK-001.1", status: "NotLicensed", setting: "User risk", currentValue: null, runId: "run-2" }] },
      status: "not-licensed",
      statusSource: "automated",
    }),
  ];
  return {
    tenantId: TENANT,
    tenantName: "Contoso",
    benchmark: "cis-m365-v6",
    benchmarkLabel: "CIS Microsoft 365 Foundations Benchmark v6.0.1",
    baselineRunId: "run-1",
    baselineIsDefault: true,
    runs: [
      { id: "run-2", finishedAt: "2026-11-29T10:00:00.000Z", sections: ["Identity", "Collaboration"] },
      { id: "run-1", finishedAt: "2026-11-20T09:30:00.000Z", sections: ["Identity"] },
    ],
    latestRunId: "run-2",
    recommendations,
    summary: {
      total: 5,
      byStatus: { pass: 1, attested: 1, fail: 0, partial: 0, "accepted-risk": 1, "not-applicable": 0, "not-licensed": 1, "needs-answer": 1 },
      inScope: 4,
      compliant: 2,
      compliantPercent: 50,
      conflicts: 1,
      before: {
        byOutcome: { pass: 0, fail: 3, partial: 0, review: 1, "not-licensed": 1, "not-applicable": 0, "not-assessed": 0 },
        inScope: 4,
        compliant: 0,
        compliantPercent: 0,
      },
      improved: 2,
    },
    generatedAt: "2026-11-29T12:00:00.000Z",
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

interface Call {
  url: string;
  init?: RequestInit;
}

function fakeFetcher(view: () => CisWorksheetView = worksheet): { fetcher: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    if (init?.method === "PUT") return jsonResponse(String(url).endsWith("/baseline") ? { baselineRunId: null } : { decision: {} });
    return jsonResponse(view());
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

describe("CIS worksheet helpers", () => {
  const views = worksheet().recommendations;
  const ids = (list: readonly CisRecommendationView[]): string[] => list.map((view) => view.recommendation.id);

  it("filters by section", () => {
    expect(ids(filterRecommendations(views, "1", "all"))).toEqual(["1.1.1", "1.3.8"]);
    expect(ids(filterRecommendations(views, "all", "all"))).toHaveLength(5);
  });

  it("filters by what still needs doing", () => {
    expect(ids(filterRecommendations(views, "all", "needs-answer"))).toEqual(["1.3.8"]);
    expect(ids(filterRecommendations(views, "all", "open"))).toEqual(["1.3.8"]);
    expect(ids(filterRecommendations(views, "all", "decided"))).toEqual(["7.2.10", "8.1.1"]);
    expect(ids(filterRecommendations(views, "all", "conflicts"))).toEqual(["7.2.10"]);
    expect(ids(filterRecommendations(views, "all", "improved"))).toEqual(["1.1.1", "7.2.10"]);
  });

  it("starts the form from the recorded decision, or as checked by hand", () => {
    expect(initialDecision(views[3]!)).toEqual({
      decision: "accepted-risk",
      justification: "Design team uses Dropbox with clients.",
      evidence: [],
      owner: "IT manager",
      reviewDate: "2027-06-01",
    });
    expect(initialDecision(views[1]!)).toEqual({ decision: "implemented", justification: "", evidence: [], owner: null, reviewDate: null });
  });

  it("names a run by when it finished and how much it covered", () => {
    expect(runLabel({ id: "r", finishedAt: "2026-11-29T10:00:00.000Z", sections: ["Identity", "Collaboration"] })).toBe("2026-11-29 10:00 · 2 sections");
    expect(runLabel({ id: "r", finishedAt: "2026-11-20T09:30:00.000Z", sections: ["Identity"] })).toBe("2026-11-20 09:30 · 1 section");
    expect(runLabel({ id: "r", finishedAt: null, sections: [] })).toBe("unknown date · no sections recorded");
  });
});

describe("CisWorksheet", () => {
  it("shows where the tenant stands, now and at the baseline, and links the report", async () => {
    const { fetcher } = fakeFetcher();
    render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} />);
    await screen.findByText("CIS Microsoft 365 benchmark");

    expect(screen.getByTestId("cis-headline").textContent).toContain("2 of 4 that apply are in place (50%)");
    expect(screen.getByTestId("cis-headline").textContent).toContain("1 need an answer");
    expect(screen.getByTestId("tile-In place").textContent).toContain("2 of 4");
    expect(screen.getByTestId("tile-In place").textContent).toContain("Baseline: 0 of 4");
    expect(screen.getByTestId("tile-Not in place").textContent).toContain("Baseline: 3");
    expect(screen.getByTestId("tile-Not licensed").textContent).toContain("1");
    expect(screen.getByTestId("cis-improved").textContent).toContain("2 recommendations brought into place since the baseline.");
    expect(screen.getByTestId("cis-improved").textContent).toContain("1 recorded decision disagree with the latest assessment.");

    expect(screen.getByText("Download report (Word)").getAttribute("href")).toBe(`/v1/tenants/${TENANT}/cis/report?format=docx`);
    expect(screen.getByText("Open report (HTML)").getAttribute("href")).toBe(`/v1/tenants/${TENANT}/cis/report?format=html`);
    expect(screen.getByText("Download CSV").getAttribute("href")).toBe(`/v1/tenants/${TENANT}/cis/report?format=csv`);

    expect(screen.getByTestId("status-1.1.1").textContent).toBe("Pass");
    expect(screen.getByTestId("status-1.3.8").textContent).toBe("Needs an answer");
    expect(screen.getByTestId("status-7.2.10").textContent).toBe("Attested");
    expect(screen.getByTestId("status-8.1.1").textContent).toBe("Accepted risk");
    expect(screen.getByTestId("status-5.2.2.6").textContent).toBe("Not licensed");
  });

  it("shows what the assessment found and records a check made by hand", async () => {
    const { fetcher, calls } = fakeFetcher();
    render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} />);
    fireEvent.click(await screen.findByText(/Sways cannot be shared/));

    const card = screen.getByTestId("recommendation-1.3.8");
    expect(card.textContent).toContain("Assessment: Needs review");
    expect(card.textContent).toContain("at the baseline: Needs review");
    expect(card.textContent).toContain("SPO-SWAY-001.1");
    expect(card.textContent).toContain("Not readable through any API");

    const [reason, evidence] = Array.from(card.querySelectorAll("textarea"));
    fireEvent.change(reason!, { target: { value: "Sway external sharing is off in the admin center." } });
    fireEvent.change(evidence!, { target: { value: "Screenshot 12\n\n Ticket 4411 " } });
    fireEvent.click(screen.getByText("Save decision"));

    await waitFor(() => expect(calls.some((call) => call.init?.method === "PUT")).toBe(true));
    const put = calls.find((call) => call.init?.method === "PUT")!;
    expect(put.url).toBe(`/v1/tenants/${TENANT}/cis/recommendations/1.3.8`);
    expect(JSON.parse(String(put.init?.body))).toEqual({
      decision: "implemented",
      justification: "Sway external sharing is off in the admin center.",
      evidence: ["Screenshot 12", "Ticket 4411"],
      owner: null,
      reviewDate: null,
    });
    // The worksheet is read again after a save.
    await waitFor(() => expect(calls.filter((call) => !call.init?.method).length).toBe(2));
    expect(await screen.findByText("Saved.")).toBeTruthy();
  });

  it("will not save an accepted risk without the reason", async () => {
    const { fetcher, calls } = fakeFetcher();
    render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} />);
    fireEvent.click(await screen.findByText(/Sways cannot be shared/));

    const card = screen.getByTestId("recommendation-1.3.8");
    // Implemented hides Accepted by / Revisit on and shows Notes (optional).
    expect(card.textContent).not.toContain("Accepted by (optional)");
    expect(card.textContent).toContain("Notes (optional)");

    fireEvent.change(card.querySelector("select")!, { target: { value: "accepted-risk" } });
    const save = screen.getByText("Save decision") as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(card.textContent).toContain("Reason (required)");
    expect(card.textContent).toContain("Accepted by (optional)");
    expect(card.textContent).toContain("Revisit on (optional)");
    expect(card.textContent).toContain("Write the reason down to save this decision.");

    fireEvent.change(card.querySelector("textarea")!, { target: { value: "Marketing shares Sways with agencies." } });
    expect((screen.getByText("Save decision") as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByText("Save decision"));
    await waitFor(() => expect(calls.some((call) => call.init?.method === "PUT")).toBe(true));
    expect(JSON.parse(String(calls.find((call) => call.init?.method === "PUT")!.init?.body))).toMatchObject({
      decision: "accepted-risk",
      justification: "Marketing shares Sways with agencies.",
    });
  });

  it("says when a recorded decision and the assessment disagree, and clears the decision", async () => {
    const { fetcher, calls } = fakeFetcher();
    render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} />);
    fireEvent.click(await screen.findByText(/reauthentication with verification code/));

    const card = screen.getByTestId("recommendation-7.2.10");
    expect(card.textContent).toContain("Recorded as implemented, but the latest assessment does not pass.");
    expect(card.textContent).toContain("Recorded by consultant-1 on 2026-11-29.");
    expect((card.querySelector("textarea") as HTMLTextAreaElement).value).toBe("Set to 15 days by hand.");

    fireEvent.click(screen.getByText("Clear decision"));
    await waitFor(() => expect(calls.some((call) => call.init?.method === "DELETE")).toBe(true));
    expect(calls.find((call) => call.init?.method === "DELETE")!.url).toBe(`/v1/tenants/${TENANT}/cis/recommendations/7.2.10`);
  });

  it("keeps what is being typed in one card when another card is saved", async () => {
    const { fetcher, calls } = fakeFetcher();
    render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} />);
    fireEvent.click(await screen.findByText(/Sways cannot be shared/));
    fireEvent.click(screen.getByText(/external file sharing in Teams/));

    const sway = screen.getByTestId("recommendation-1.3.8");
    fireEvent.change(sway.querySelector("textarea")!, { target: { value: "Half-written note" } });

    const teams = screen.getByTestId("recommendation-8.1.1");
    // Already-saved decision starts disabled as "Saved ✓" until edited.
    const saveBtn = screen.getByTestId("save-decision-8.1.1") as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);
    expect(saveBtn.textContent).toBe("Saved ✓");

    // Editing the reason re-enables the button as "Save changes".
    fireEvent.change(teams.querySelector("textarea")!, { target: { value: "Design team uses Dropbox with clients (reviewed)." } });
    expect(saveBtn.disabled).toBe(false);
    expect(saveBtn.textContent).toBe("Save changes");
    fireEvent.click(saveBtn);
    await waitFor(() => expect(calls.filter((call) => !call.init?.method).length).toBe(2));

    expect((screen.getByTestId("recommendation-1.3.8").querySelector("textarea") as HTMLTextAreaElement).value).toBe("Half-written note");
  });

  it("filters the list", async () => {
    const { fetcher } = fakeFetcher();
    render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} />);
    await screen.findByText("Recommendations (5)");

    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "needs-answer" } });
    expect(screen.getByText("Recommendations (1)")).toBeTruthy();
    expect(screen.queryByTestId("recommendation-1.1.1")).toBeNull();
    expect(screen.getByTestId("recommendation-1.3.8")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Section"), { target: { value: "7" } });
    expect(screen.getByText("Recommendations (0)")).toBeTruthy();
    expect(screen.getByText("No recommendation matches this filter.")).toBeTruthy();
  });

  it("changes the run the worksheet compares against", async () => {
    const { fetcher, calls } = fakeFetcher();
    render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} />);
    const picker = (await screen.findByLabelText("Compare against (baseline)")) as HTMLSelectElement;
    expect(picker.value).toBe("");
    expect(Array.from(picker.options).map((option) => option.textContent)).toEqual([
      "Oldest assessment (default)",
      "2026-11-29 10:00 · 2 sections",
      "2026-11-20 09:30 · 1 section",
    ]);

    fireEvent.change(picker, { target: { value: "run-2" } });
    await waitFor(() => expect(calls.some((call) => call.url.endsWith("/cis/baseline"))).toBe(true));
    const put = calls.find((call) => call.url.endsWith("/cis/baseline"))!;
    expect(put.init?.method).toBe("PUT");
    expect(JSON.parse(String(put.init?.body))).toEqual({ runId: "run-2" });
    await waitFor(() => expect(calls.filter((call) => !call.init?.method).length).toBe(2));
  });

  it("shows the chosen baseline in the picker", async () => {
    const { fetcher } = fakeFetcher(() => worksheet({ baselineRunId: "run-2", baselineIsDefault: false }));
    render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} />);
    expect(((await screen.findByLabelText("Compare against (baseline)")) as HTMLSelectElement).value).toBe("run-2");
  });

  it("says so when the tenant has no assessment yet", async () => {
    const empty = worksheet({
      runs: [],
      baselineRunId: null,
      latestRunId: null,
      recommendations: [item("1.1.1", "Ensure administrative accounts are cloud-only", { before: null })],
      summary: {
        total: 1,
        byStatus: { pass: 0, attested: 0, fail: 0, partial: 0, "accepted-risk": 0, "not-applicable": 0, "not-licensed": 0, "needs-answer": 1 },
        inScope: 1,
        compliant: 0,
        compliantPercent: 0,
        conflicts: 0,
        before: null,
        improved: 0,
      },
    });
    const { fetcher } = fakeFetcher(() => empty);
    render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} />);
    expect((await screen.findByRole("note")).textContent).toContain("no finished assessment yet");
    expect(screen.queryByLabelText("Compare against (baseline)")).toBeNull();
    expect(screen.queryByTestId("cis-improved")).toBeNull();
    expect(screen.getByTestId("tile-In place").textContent).not.toContain("Baseline");

    fireEvent.click(screen.getByText(/administrative accounts are cloud-only/));
    expect(screen.getByTestId("recommendation-1.1.1").textContent).toContain("No result yet for CHECK-1.1.1.");
  });

  it("shows a failed save beside the form", async () => {
    const calls: Call[] = [];
    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (init?.method === "PUT") return jsonResponse({ error: { message: "forbidden: missing Compliance.Cis.ReadWrite" } }, 403);
      return jsonResponse(worksheet());
    }) as unknown as typeof fetch;
    render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} />);
    fireEvent.click(await screen.findByText(/Sways cannot be shared/));
    fireEvent.click(screen.getByText("Save decision"));
    expect((await screen.findByRole("status")).textContent).toContain("forbidden: missing Compliance.Cis.ReadWrite");
  });

  it("shows a load error inline", async () => {
    const fetcher = vi.fn(async () => jsonResponse({ error: { message: "tenant is outside the caller scope" } }, 403)) as unknown as typeof fetch;
    render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} />);
    expect((await screen.findByRole("alert")).textContent).toContain("tenant is outside the caller scope");
  });

  it("hides the manual decision form on controls that already pass automatically until override is requested", async () => {
    const { fetcher } = fakeFetcher();
    render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} />);
    fireEvent.click(await screen.findByText(/administrative accounts are cloud-only/));

    const card = screen.getByTestId("recommendation-1.1.1");
    expect(card.textContent).toContain("ENTRA-CLOUDADMIN-001.1");
    expect(card.textContent).toContain("Verified automatically by the assessment");
    expect(card.querySelector("textarea")).toBeNull();

    fireEvent.click(screen.getByTestId("override-toggle-1.1.1"));
    expect(card.querySelector("textarea")).not.toBeNull();
    expect((card.querySelector("select") as HTMLSelectElement).value).toBe("not-applicable");
  });

  it("displays check roll-up, recommended value, baseline diff, and check context inline", async () => {
    const enriched = worksheet({
      recommendations: [
        item("7.2.10", "Ensure reauthentication with verification code is restricted", {
          recommendation: {
            id: "7.2.10",
            title: "Ensure reauthentication with verification code is restricted",
            section: "7",
            level: 1,
            licence: "E3",
            profiles: ["E3-L1"],
            checkIds: ["SPO-SHARING-006"],
          },
          before: "fail",
          beforeFindings: [
            {
              checkId: "SPO-SHARING-006.1",
              status: "Fail",
              setting: "Reauthentication",
              currentValue: "30 days",
              recommendedValue: "<= 15 days",
              runId: "run-1",
            },
          ],
          current: {
            outcome: "fail",
            findings: [
              {
                checkId: "SPO-SHARING-006.1",
                status: "Warning",
                setting: "Reauthentication",
                currentValue: "20 days",
                recommendedValue: "<= 15 days",
                collector: "SharePoint",
                runId: "run-2",
              },
            ],
          },
          checkContexts: [
            {
              checkId: "SPO-SHARING-006",
              name: "Reauthentication verification code",
              collector: "SharePoint",
              severity: "Medium",
              rationale: "Limits guest access window.",
              impact: "Guests re-verify every 15 days.",
              disruptionRisk: true,
              disruptionNote: "External guests will receive verification codes more often.",
              remediationSummary: "Sets EmailAttestationReAuthenticationDays to 15.",
            },
          ],
          assessmentSections: ["Collaboration"],
          status: "fail",
          statusSource: "automated",
        }),
      ],
    });
    const { fetcher } = fakeFetcher(() => enriched);
    render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} />);
    fireEvent.click(await screen.findByText(/reauthentication with verification code/));

    const card = screen.getByTestId("recommendation-7.2.10");
    expect(screen.getByTestId("rollup-7.2.10").textContent).toContain("1 fail");
    expect(card.textContent).toContain("20 days");
    expect(card.textContent).toContain("Baseline: 30 days");
    expect(card.textContent).toContain("<= 15 days");
    expect(card.textContent).toContain("was Fail");
    expect(card.textContent).toContain("Sets EmailAttestationReAuthenticationDays to 15.");
    expect(card.textContent).toContain("External guests will receive verification codes more often.");
  });

  it("supports Walkthrough mode with Next/Previous, Search, and Level filters", async () => {
    const { fetcher } = fakeFetcher();
    render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} />);
    await screen.findByText("Recommendations (5)");

    // Search narrows by CIS ID or check id.
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "Sway" } });
    expect(screen.getByText("Recommendations (1)")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "" } });
    expect(screen.getByText("Recommendations (5)")).toBeTruthy();

    // Switch to Walkthrough mode: opens first open recommendation (1.3.8) expanded automatically.
    fireEvent.click(screen.getByTestId("mode-walkthrough"));
    expect(screen.getByTestId("cis-walkthrough-view")).toBeTruthy();
    expect(screen.getByTestId("walkthrough-counter").textContent).toContain("2 of 5");
    expect(screen.getByTestId("recommendation-1.3.8").textContent).toContain("SPO-SWAY-001.1");

    fireEvent.click(screen.getByTestId("walkthrough-prev"));
    expect(screen.getByTestId("walkthrough-counter").textContent).toContain("1 of 5");
    expect(screen.getByTestId("recommendation-1.1.1")).toBeTruthy();

    fireEvent.click(screen.getByTestId("walkthrough-next-open"));
    expect(screen.getByTestId("recommendation-1.3.8")).toBeTruthy();
  });

  it("loads remediation plan inline, toggles allowlist, saves tenant input, triggers apply/verify/re-assess, and shows manual steps", async () => {
    const calls: Call[] = [];
    let allowlistChecks: Array<{ check: string; addedBy: string; addedAt: string }> = [
      { check: "EXO-MAILTIPS-001", addedBy: "admin", addedAt: "2026-12-01T00:00:00.000Z" },
    ];
    let breakGlassValue: string[] | null = null;

    const enriched = worksheet({
      recommendations: [
        item("5.2.2.1", "Ensure MFA is enabled for all admins", {
          recommendation: {
            id: "5.2.2.1",
            title: "Ensure MFA is enabled for all admins",
            section: "5",
            level: 1,
            licence: "E3",
            profiles: ["E3-L1"],
            checkIds: ["CA-MFA-ADMIN-001"],
          },
          current: {
            outcome: "fail",
            findings: [
              {
                checkId: "CA-MFA-ADMIN-001.1",
                status: "Fail",
                setting: "Admin MFA CA policy",
                currentValue: "Not configured",
                recommendedValue: "Enabled for admin roles",
                collector: "CAEvaluator",
                runId: "run-2",
              },
            ],
          },
          assessmentSections: ["Identity"],
          status: "fail",
          statusSource: "automated",
        }),
        item("1.3.8", "Ensure Sways cannot be shared externally", {
          recommendation: {
            id: "1.3.8",
            title: "Ensure Sways cannot be shared externally",
            section: "1",
            level: 2,
            licence: "E3",
            profiles: ["E3-L2"],
            checkIds: ["SPO-SWAY-001"],
          },
          current: {
            outcome: "review",
            findings: [
              {
                checkId: "SPO-SWAY-001.1",
                status: "Review",
                setting: "Sway sharing",
                currentValue: "No API",
                runId: "run-2",
              },
            ],
          },
          status: "needs-answer",
          statusSource: "none",
        }),
      ],
    });

    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      calls.push({ url: target, init });

      if (target === `/v1/tenants/${TENANT}/cis`) return jsonResponse(enriched);
      if (target.startsWith("/v1/remediation/plans?")) {
        return jsonResponse({
          items: [
            {
              id: "plan-1",
              tenantId: TENANT,
              runId: "run-2",
              findingIds: ["CA-MFA-ADMIN-001.1", "SPO-SWAY-001.1"],
              mode: "mixed",
              createdAt: "2026-12-02T10:00:00.000Z",
              createdBy: "admin",
            },
          ],
        });
      }
      if (target === "/v1/remediation/plans/plan-1") {
        return jsonResponse({
          plan: {
            id: "plan-1",
            tenantId: TENANT,
            runId: "run-2",
            findingIds: ["CA-MFA-ADMIN-001.1", "SPO-SWAY-001.1"],
            mode: "mixed",
            createdAt: "2026-12-02T10:00:00.000Z",
            createdBy: "admin",
          },
          actions: [
            {
              id: "act-1",
              check: "CA-MFA-ADMIN-001.1",
              command: "Invoke-RemediationScript -CheckId CA-MFA-ADMIN-001",
              target: null,
              mode: "auto",
              classification: "automated",
              state: "applied",
              before: { policyCount: 0 },
              after: { policyCount: 1 },
              result: {
                validated: true,
                dryRunPreview: {
                  ranAt: "2026-12-02T12:30:00.000Z",
                  state: "dryrun",
                  before: { policyCount: 0 },
                  intendedChange: { displayName: "CIS - Require MFA for Admins", state: "enabledForReportingButNotEnforced" },
                  steps: [
                    {
                      Target: "Conditional Access",
                      Status: "WhatIf",
                      Message: "Would create report-only CA policy requiring MFA for all admin roles.",
                      Before: { policyCount: 0 },
                      Desired: { state: "enabledForReportingButNotEnforced" },
                    },
                  ],
                  error: null,
                },
              },
              checkInfo: {
                checkId: "CA-MFA-ADMIN-001",
                name: "Admin MFA CA Policy",
                collector: "CAEvaluator",
                severity: "High",
                cisControlId: "5.2.2.1",
                cisProfiles: ["E3-L1"],
                rationale: "Protects admin accounts with MFA.",
                impact: "Admins must satisfy MFA.",
                disruptionRisk: true,
                disruptionNote: "Exclude break-glass accounts.",
                remediationSummary: "Creates report-only Conditional Access policy requiring MFA for admins.",
              },
            },
            {
              id: "act-2",
              check: "SPO-SWAY-001.1",
              command: "",
              target: "M365 Admin Center > Org settings > Sway",
              mode: "manual",
              classification: "manual",
              state: "skipped",
              result: { mode: "manual" },
            },
          ],
        });
      }
      if (target === "/v1/remediation/plans/plan-1/inputs") {
        return jsonResponse({
          planId: "plan-1",
          tenantId: TENANT,
          missingCount: breakGlassValue ? 0 : 1,
          actions: [
            {
              actionId: "act-1",
              check: "CA-MFA-ADMIN-001.1",
              inputs: [
                {
                  name: "BreakGlassAccountId",
                  type: "String[]",
                  mandatory: true,
                  sets: [],
                  validValues: [],
                  value: breakGlassValue,
                  source: breakGlassValue ? "tenant" : null,
                  description: "Emergency access account object IDs excluded from CA policies.",
                  picker: null,
                },
              ],
              missing: breakGlassValue ? [] : ["BreakGlassAccountId"],
              missingOneOf: [],
            },
          ],
        });
      }
      if (target === `/v1/tenants/${TENANT}/remediation-allowlist`) {
        if (init?.method === "PUT") {
          const parsed = JSON.parse(String(init.body)) as { checks: string[] };
          allowlistChecks = parsed.checks.map((check) => ({ check, addedBy: "admin", addedAt: "2026-12-02T10:05:00.000Z" }));
        }
        return jsonResponse({ tenantId: TENANT, checks: allowlistChecks });
      }
      if (target === `/v1/tenants/${TENANT}/remediation-inputs` && init?.method === "PUT") {
        const parsed = JSON.parse(String(init.body)) as { value: string[] | null };
        breakGlassValue = parsed.value;
        return jsonResponse({ tenantId: TENANT, check: "*", name: "BreakGlassAccountId", value: breakGlassValue });
      }
      if (target === "/v1/remediation/actions/act-1/verify" && init?.method === "POST") {
        return jsonResponse({ actionId: "act-1", jobId: "job-verify-1", tenantId: TENANT, status: "queued" }, 202);
      }
      if (target === "/v1/runs" && init?.method === "POST") {
        return jsonResponse({ run: { id: "run-reassess-1", status: "succeeded" }, children: [] }, 201);
      }
      if (target === "/v1/runs/run-reassess-1") {
        return jsonResponse({ id: "run-reassess-1", status: "succeeded", finishedAt: "2026-12-02T10:10:00.000Z" });
      }
      if (target === "/v1/remediation/instructions/SPO-SWAY-001") {
        return jsonResponse({
          check: "SPO-SWAY-001",
          found: true,
          portalPath: "M365 Admin Center > Settings > Org settings > Sway",
          steps: ["Open Settings > Org settings > Sway.", "Uncheck 'Let people share Sways externally'."],
          notes: null,
        });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    render(
      <CisWorksheet
        tenantId={TENANT}
        fetcher={fetcher}
        canPlan
        canApply
        canCreateRun
        enableRemediation
      />,
    );

    await screen.findByTestId("cis-plan-bar");
    expect(screen.getByTestId("cis-plan-bar").textContent).toContain("1 validated auto-fix");

    // Expand 5.2.2.1: Apply is disabled only until required input is set (no redundant allowlist checkbox).
    fireEvent.click(screen.getByText(/Ensure MFA is enabled for all admins/));
    const applyBtn = (await screen.findByTestId("cis-apply-CA-MFA-ADMIN-001")) as HTMLButtonElement;
    expect(applyBtn.disabled).toBe(true);
    expect(screen.queryByTestId("cis-allow-toggle-CA-MFA-ADMIN-001")).toBeNull();
    expect(screen.getByTestId("cis-dryrun-preview-CA-MFA-ADMIN-001").textContent).toContain("Would create report-only CA policy requiring MFA for all admin roles.");
    expect(screen.getByTestId("cis-dryrun-preview-CA-MFA-ADMIN-001").textContent).toContain("Would change");
    expect(screen.getByTestId("cis-transition-CA-MFA-ADMIN-001").textContent).toContain("policyCount: 0");
    expect(screen.getByTestId("cis-transition-CA-MFA-ADMIN-001").textContent).toContain("policyCount: 1");

    // Enter BreakGlassAccountId and save tenant-wide -> Apply becomes enabled immediately without ticking allowlist.
    const inputBox = screen.getByLabelText("BreakGlassAccountId for CA-MFA-ADMIN-001");
    fireEvent.change(inputBox, { target: { value: "bg-user-1" } });
    fireEvent.click(screen.getByTestId("cis-input-save-CA-MFA-ADMIN-001-BreakGlassAccountId"));
    await waitFor(() =>
      expect(calls.some((c) => c.url.endsWith("/remediation-inputs") && c.init?.method === "PUT")).toBe(true),
    );
    await waitFor(() => expect((screen.getByTestId("cis-apply-CA-MFA-ADMIN-001") as HTMLButtonElement).disabled).toBe(false));

    // Clicking Apply fix opens ApplyActionDialog with dryRun unchecked, and confirming auto-allowlists + applies.
    fireEvent.click(screen.getByTestId("cis-apply-CA-MFA-ADMIN-001"));
    expect(screen.getByTestId("apply-action-dialog")).toBeTruthy();
    expect((screen.getByTestId("apply-dry-run") as HTMLInputElement).checked).toBe(false);
    fireEvent.change(screen.getByTestId("apply-reason"), { target: { value: "Enable admin MFA per CIS 5.2.2.1" } });
    fireEvent.click(screen.getByTestId("apply-confirm"));
    await waitFor(() =>
      expect(calls.some((c) => c.url.endsWith("/remediation-allowlist") && c.init?.method === "PUT")).toBe(true),
    );
    const allowPut = calls.find((c) => c.url.endsWith("/remediation-allowlist") && c.init?.method === "PUT")!;
    expect(JSON.parse(String(allowPut.init?.body))).toEqual({ checks: ["CA-MFA-ADMIN-001", "EXO-MAILTIPS-001"] });
    await screen.findByTestId("apply-done-close");
    fireEvent.click(screen.getByTestId("apply-done-close"));

    // Re-assess Identity posts to /v1/runs with sections: ["Identity"].
    fireEvent.click(screen.getByTestId("cis-reassess-5.2.2.1"));
    await waitFor(() => expect(calls.some((c) => c.url === "/v1/runs" && c.init?.method === "POST")).toBe(true));
    const runPost = calls.find((c) => c.url === "/v1/runs" && c.init?.method === "POST")!;
    expect(JSON.parse(String(runPost.init?.body))).toEqual({ tenantId: TENANT, sections: ["Identity"] });

    // Expand manual recommendation 1.3.8: renders ManualSteps inline.
    fireEvent.click(screen.getByText(/Ensure Sways cannot be shared externally/));
    expect(await screen.findByText(/Uncheck 'Let people share Sways externally'/)).toBeTruthy();
  });

  it("opens a side drawer for long/truncated current values and renders shared mailbox checkboxes for ExcludeMailbox", async () => {
    const savedWrites: Array<{ check: string; name: string; value: unknown }> = [];
    const ws = worksheet({
      recommendations: [
        item("1.2.2", "Ensure sign-in to shared mailboxes is blocked", {
          recommendation: {
            id: "1.2.2",
            title: "Ensure sign-in to shared mailboxes is blocked",
            section: "1",
            level: 1,
            licence: "E3",
            profiles: ["E3-L1"],
            checkIds: ["EXO-SHAREDMBX-001"],
          },
          current: {
            outcome: "fail",
            findings: [
              {
                checkId: "EXO-SHAREDMBX-001.1",
                status: "Fail",
                setting: "Shared Mailbox Sign-In Blocked",
                currentValue:
                  "15/20 enabled: info@contoso.example, sales@contoso.example, billing@contoso.example, hr@contoso.example, support@contoso.example (+10 more)",
                recommendedValue: "All shared mailbox accounts disabled",
                collector: "ExchangeOnline",
                runId: "run-2",
              },
            ],
          },
          status: "fail",
          statusSource: "automated",
        }),
      ],
    });

    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      if (target === `/v1/tenants/${TENANT}/cis`) return jsonResponse(ws);
      if (target.startsWith("/v1/remediation/plans?")) {
        return jsonResponse({
          items: [
            {
              id: "plan-mbx",
              tenantId: TENANT,
              runId: "run-2",
              findingIds: ["EXO-SHAREDMBX-001.1"],
              mode: "mixed",
              createdAt: "2026-12-02T10:00:00.000Z",
              createdBy: "admin",
            },
          ],
        });
      }
      if (target === "/v1/remediation/plans/plan-mbx") {
        return jsonResponse({
          plan: {
            id: "plan-mbx",
            tenantId: TENANT,
            runId: "run-2",
            findingIds: ["EXO-SHAREDMBX-001.1"],
            mode: "mixed",
            createdAt: "2026-12-02T10:00:00.000Z",
            createdBy: "admin",
          },
          actions: [
            {
              id: "act-mbx",
              check: "EXO-SHAREDMBX-001.1",
              command: "Scripts/ExchangeOnline/EXO-SHAREDMBX-001.ps1",
              scriptPreview: "Get-Mailbox -RecipientTypeDetails SharedMailbox\nInvoke-MgGraphRequest -Method PATCH",
              target: null,
              mode: "auto",
              classification: "automated",
              state: "planned",
              result: { validated: true },
            },
          ],
        });
      }
      if (target === "/v1/remediation/plans/plan-mbx/inputs") {
        return jsonResponse({
          planId: "plan-mbx",
          tenantId: TENANT,
          missingCount: 0,
          actions: [
            {
              actionId: "act-mbx",
              check: "EXO-SHAREDMBX-001.1",
              inputs: [
                {
                  name: "ExcludeMailbox",
                  type: "String[]",
                  mandatory: false,
                  sets: [],
                  validValues: [],
                  value: null,
                  source: null,
                  description: "User principal names of shared mailboxes to leave enabled.",
                  picker: "shared-mailbox-upn",
                },
              ],
              missing: [],
              missingOneOf: [],
            },
          ],
        });
      }
      if (target === `/v1/tenants/${TENANT}/remediation-allowlist`) {
        return jsonResponse({ tenantId: TENANT, checks: [] });
      }
      if (target.startsWith(`/v1/tenants/${TENANT}/mailboxes`)) {
        expect(target).toContain("type=shared");
        return jsonResponse({
          items: [
            { id: "m1", displayName: "General Info", primarySmtpAddress: "info@contoso.example", type: "shared" },
            { id: "m2", displayName: "Scanner Relay", primarySmtpAddress: "scanner@contoso.example", type: "shared" },
            { id: "m3", displayName: "Sales Team", primarySmtpAddress: "sales@contoso.example", type: "shared" },
          ],
        });
      }
      if (target === `/v1/tenants/${TENANT}/remediation-inputs` && init?.method === "PUT") {
        const write = JSON.parse(String(init.body)) as { check: string; name: string; value: unknown };
        savedWrites.push(write);
        return jsonResponse({ tenantId: TENANT, ...write });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} canPlan canApply enableRemediation />);

    fireEvent.click(await screen.findByText(/Ensure sign-in to shared mailboxes is blocked/));

    // Open the side drawer from the truncated Current value cell.
    fireEvent.click(screen.getByTestId("finding-detail-open-EXO-SHAREDMBX-001.1"));
    const drawer = screen.getByTestId("cis-finding-drawer");
    expect(drawer.textContent).toContain("15/20 enabled");
    expect(drawer.textContent).toContain("info@contoso.example");
    expect(screen.getByTestId("cis-finding-drawer-truncated").textContent).toContain("+10 more");

    // Load live shared mailboxes right inside the drawer.
    fireEvent.click(screen.getByTestId("cis-finding-drawer-load-live"));
    await waitFor(() =>
      expect(screen.getByTestId("cis-finding-drawer-live").textContent).toContain("scanner@contoso.example"),
    );

    // Close the drawer via Escape.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("cis-finding-drawer")).toBeNull();

    // Expand optional parameters -> ExcludeMailbox renders as searchable checkboxes (already cached!).
    fireEvent.click(screen.getByTestId("cis-optional-toggle-EXO-SHAREDMBX-001"));
    const listbox = await screen.findByRole("listbox", { name: /shared mailboxes/i });
    expect(listbox.textContent).toContain("Scanner Relay");
    expect(listbox.textContent).toContain("scanner@contoso.example");

    // Filter and check Scanner Relay, then save.
    fireEvent.change(screen.getByLabelText(/Search shared mailboxes/i), { target: { value: "Scanner" } });
    const checkbox = listbox.querySelector("input[type='checkbox']") as HTMLInputElement;
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByTestId("cis-input-save-EXO-SHAREDMBX-001-ExcludeMailbox"));

    await waitFor(() =>
      expect(savedWrites).toEqual([
        { check: "*", name: "ExcludeMailbox", value: ["scanner@contoso.example"] },
      ]),
    );

    // Command preview shows both the script path and the PowerShell body.
    const preview = screen.getByTestId("cis-command-preview-EXO-SHAREDMBX-001");
    expect(preview.textContent).toContain("Scripts/ExchangeOnline/EXO-SHAREDMBX-001.ps1");
    expect(preview.textContent).toContain("Get-Mailbox -RecipientTypeDetails SharedMailbox");
  });

  it("auto-refreshes inputs, starts Security re-assessment, and regenerates the merged plan after ENTRA-ADMIN-003 (CIS 1.1.2) applies", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let applied = false;
      let securityDone = false;
      let cisFetches = 0;
      let inputsFetches = 0;
      let userDirFetches = 0;
      const runPosts: Array<Record<string, unknown>> = [];
      const planPosts: Array<Record<string, unknown>> = [];

      const buildWorksheet = () =>
        worksheet({
          recommendations: [
            item("1.1.2", "Ensure two emergency access accounts have been defined", {
              recommendation: {
                id: "1.1.2",
                title: "Ensure two emergency access accounts have been defined",
                section: "1",
                level: 1,
                licence: "E3",
                profiles: ["E3-L1"],
                checkIds: ["ENTRA-ADMIN-003"],
              },
              status: securityDone ? "pass" : "fail",
              statusSource: "automated",
              assessmentSections: ["Security"],
              current: {
                outcome: securityDone ? "pass" : "fail",
                findings: [
                  {
                    checkId: "ENTRA-ADMIN-003.1",
                    status: securityDone ? "Pass" : "Fail",
                    setting: "Two emergency access accounts defined",
                    currentValue: securityDone ? "2 emergency access account(s) detected" : "0 emergency access account(s) detected",
                    recommendedValue: "At least 2 cloud-only emergency access accounts with Global Admin role",
                    collector: "StrykerReadiness",
                    runId: securityDone ? "run-sec-1" : "run-2",
                  },
                ],
              },
            }),
            item("5.2.2.1", "Ensure MFA is enabled for all admins", {
              recommendation: {
                id: "5.2.2.1",
                title: "Ensure MFA is enabled for all admins",
                section: "5",
                level: 1,
                licence: "E3",
                profiles: ["E3-L1"],
                checkIds: ["CA-MFA-ADMIN-001"],
              },
              status: "fail",
              statusSource: "automated",
              assessmentSections: ["Identity"],
              current: {
                outcome: "fail",
                findings: [
                  {
                    checkId: "CA-MFA-ADMIN-001.1",
                    status: "Fail",
                    setting: "CA MFA Admins",
                    currentValue: "No matching policy",
                    recommendedValue: "CA policy requiring MFA for admins",
                    collector: "ConditionalAccess",
                    runId: "run-2",
                  },
                ],
              },
            }),
          ],
        });

      const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const target = String(url);
        if (target === `/v1/tenants/${TENANT}/cis`) {
          cisFetches += 1;
          return jsonResponse(buildWorksheet());
        }
        if (target.startsWith("/v1/remediation/plans?")) {
          return jsonResponse({
            items: [
              {
                id: "plan-bg",
                tenantId: TENANT,
                runId: "run-2",
                findingIds: ["ENTRA-ADMIN-003.1", "CA-MFA-ADMIN-001.1"],
                mode: "mixed",
                createdAt: "2026-12-03T10:00:00.000Z",
                createdBy: "admin",
              },
            ],
          });
        }
        if (target === "/v1/remediation/plans" && init?.method === "POST") {
          planPosts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
          return jsonResponse({ planId: "plan-bg-2", jobId: "job-plan-2" }, 202);
        }
        if (target === "/v1/remediation/plans/plan-bg") {
          return jsonResponse({
            plan: {
              id: "plan-bg",
              tenantId: TENANT,
              runId: "run-2",
              findingIds: ["ENTRA-ADMIN-003.1", "CA-MFA-ADMIN-001.1"],
              mode: "mixed",
              createdAt: "2026-12-03T10:00:00.000Z",
              createdBy: "admin",
            },
            actions: [
              {
                id: "act-bg",
                check: "ENTRA-ADMIN-003.1",
                command: "Scripts/Entra/ENTRA-ADMIN-003.ps1",
                target: null,
                mode: "auto",
                classification: "automated",
                state: applied ? "applied" : "planned",
                result: applied
                  ? {
                      validated: true,
                      autoPopulatedInputs: {
                        BreakGlassAccountId: ["bg-id-1", "bg-id-2"],
                        BreakGlassUpn: ["BreakGlass01@contoso.onmicrosoft.com", "BreakGlass02@contoso.onmicrosoft.com"],
                      },
                    }
                  : { validated: true },
              },
              {
                id: "act-ca",
                check: "CA-MFA-ADMIN-001.1",
                command: "Scripts/ConditionalAccess/CA-MFA-ADMIN-001.ps1",
                target: null,
                mode: "auto",
                classification: "automated",
                state: "planned",
                result: { validated: true },
              },
            ],
          });
        }
        if (target === "/v1/remediation/plans/plan-bg-2") {
          return jsonResponse({
            plan: {
              id: "plan-bg-2",
              tenantId: TENANT,
              runId: "run-sec-1",
              findingIds: ["CA-MFA-ADMIN-001.1"],
              mode: "mixed",
              createdAt: "2026-12-03T10:05:00.000Z",
              createdBy: "admin",
            },
            actions: [
              {
                id: "act-ca-2",
                check: "CA-MFA-ADMIN-001.1",
                command: "Scripts/ConditionalAccess/CA-MFA-ADMIN-001.ps1",
                target: null,
                mode: "auto",
                classification: "automated",
                state: "planned",
                result: { validated: true },
              },
            ],
          });
        }
        if (target === "/v1/remediation/plans/plan-bg/inputs" || target === "/v1/remediation/plans/plan-bg-2/inputs") {
          inputsFetches += 1;
          return jsonResponse({
            planId: target.includes("plan-bg-2") ? "plan-bg-2" : "plan-bg",
            tenantId: TENANT,
            missingCount: applied ? 0 : 1,
            actions: [
              {
                actionId: target.includes("plan-bg-2") ? "act-ca-2" : "act-ca",
                check: "CA-MFA-ADMIN-001.1",
                inputs: [
                  {
                    name: "BreakGlassAccountId",
                    type: "String[]",
                    mandatory: true,
                    sets: [],
                    validValues: [],
                    value: applied ? ["bg-id-1", "bg-id-2"] : null,
                    source: applied ? "tenant" : null,
                    description: "Emergency access account object IDs to exclude.",
                    picker: "user",
                  },
                ],
                missing: applied ? [] : ["BreakGlassAccountId"],
                missingOneOf: [],
              },
            ],
          });
        }
        if (target === `/v1/tenants/${TENANT}/remediation-allowlist`) {
          return jsonResponse({
            tenantId: TENANT,
            checks: [{ check: "ENTRA-ADMIN-003" }, { check: "CA-MFA-ADMIN-001" }],
          });
        }
        if (target.startsWith(`/v1/tenants/${TENANT}/users`)) {
          userDirFetches += 1;
          return jsonResponse({
            items: applied
              ? [
                  { id: "bg-id-1", displayName: "Break Glass Admin 01", userPrincipalName: "BreakGlass01@contoso.onmicrosoft.com" },
                  { id: "bg-id-2", displayName: "Break Glass Admin 02", userPrincipalName: "BreakGlass02@contoso.onmicrosoft.com" },
                ]
              : [],
          });
        }
        if (target === "/v1/remediation/plans/plan-bg/apply" && init?.method === "POST") {
          applied = true;
          return jsonResponse({ jobId: "job-apply-bg", planId: "plan-bg", dryRun: false, status: "queued" }, 202);
        }
        if (target === "/v1/runs" && init?.method === "POST") {
          runPosts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
          return jsonResponse({ run: { id: "run-sec-1", status: "queued" } }, 202);
        }
        if (target === "/v1/runs/run-sec-1") {
          securityDone = true;
          return jsonResponse({ id: "run-sec-1", status: "succeeded" });
        }
        return jsonResponse({});
      }) as unknown as typeof fetch;

      render(
        <CisWorksheet
          tenantId={TENANT}
          fetcher={fetcher}
          canPlan
          canApply
          canCreateRun
          enableRemediation
        />,
      );

      // Expand both 1.1.2 (break-glass) and 5.2.2.1 (CA MFA) so user directory is cached & CA starts blocked.
      fireEvent.click(await screen.findByText(/Ensure two emergency access accounts have been defined/));
      fireEvent.click(screen.getByText(/Ensure MFA is enabled for all admins/));
      expect((await screen.findByTestId("cis-apply-CA-MFA-ADMIN-001") as HTMLButtonElement).disabled).toBe(true);
      await waitFor(() => expect(userDirFetches).toBe(1));

      // Apply ENTRA-ADMIN-003 via the confirmation dialog.
      fireEvent.click(screen.getByTestId("cis-apply-ENTRA-ADMIN-003"));
      fireEvent.change(screen.getByTestId("apply-reason"), { target: { value: "Provision standardized break-glass accounts" } });
      fireEvent.click(screen.getByTestId("apply-confirm"));
      await screen.findByTestId("apply-done-close");
      fireEvent.click(screen.getByTestId("apply-done-close"));

      // Advance poll timer so pendingJobs sees ENTRA-ADMIN-003 applied.
      await vi.advanceTimersByTimeAsync(3100);

      // Default mode batches re-assessment into the sticky banner instead of auto-starting a run.
      await screen.findByTestId("cis-pending-reassess-banner");
      expect(runPosts).toHaveLength(0);
      expect(screen.getByTestId("cis-autopopulated-ENTRA-ADMIN-003").textContent).toContain(
        "BreakGlass01@contoso.onmicrosoft.com",
      );
      expect(inputsFetches).toBeGreaterThanOrEqual(2);
      expect(userDirFetches).toBeGreaterThanOrEqual(2);
      expect((screen.getByTestId("cis-apply-CA-MFA-ADMIN-001") as HTMLButtonElement).disabled).toBe(false);

      // Clicking "Re-assess now" on the banner starts Security re-assessment.
      fireEvent.click(screen.getByTestId("cis-reassess-pending-button"));
      await waitFor(() => expect(runPosts).toEqual([{ tenantId: TENANT, sections: ["Security"] }]));

      // Advance poll timer so activeReassess sees Security run succeeded -> refreshes worksheet + merged plan.
      await vi.advanceTimersByTimeAsync(3100);

      await waitFor(() => expect(planPosts).toEqual([{ tenantId: TENANT, useLatestMerged: true }]));
      expect(cisFetches).toBeGreaterThanOrEqual(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("flags an outdated remediation plan when a newly added script is available and offers inline refresh", async () => {
    const planPosts: Array<Record<string, unknown>> = [];
    const ws = worksheet({
      recommendations: [
        item("1.1.2", "Ensure two emergency access accounts have been defined", {
          recommendation: {
            id: "1.1.2",
            title: "Ensure two emergency access accounts have been defined",
            section: "1",
            level: 1,
            licence: "E3",
            profiles: ["E3-L1"],
            checkIds: ["ENTRA-ADMIN-003"],
          },
          current: {
            outcome: "fail",
            findings: [
              {
                checkId: "ENTRA-ADMIN-003.1",
                status: "Fail",
                setting: "Emergency Access Accounts",
                currentValue: "0 emergency access account(s) detected",
                recommendedValue: "At least 2 emergency access accounts",
                collector: "Entra",
                runId: "run-2",
              },
            ],
          },
          status: "fail",
          statusSource: "automated",
        }),
      ],
    });

    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      if (target === `/v1/tenants/${TENANT}/cis`) return jsonResponse(ws);
      if (target.startsWith("/v1/remediation/plans?")) {
        return jsonResponse({
          items: [
            {
              id: "plan-old",
              tenantId: TENANT,
              runId: "run-1",
              findingIds: ["ENTRA-ADMIN-003.1"],
              mode: "mixed",
              createdAt: "2026-12-02T17:45:00.000Z",
              createdBy: "admin",
            },
          ],
        });
      }
      if (target === "/v1/remediation/plans/plan-old") {
        return jsonResponse({
          plan: {
            id: "plan-old",
            tenantId: TENANT,
            runId: "run-1",
            findingIds: ["ENTRA-ADMIN-003.1"],
            mode: "mixed",
            createdAt: "2026-12-02T17:45:00.000Z",
            createdBy: "admin",
          },
          actions: [
            {
              id: "act-old",
              check: "ENTRA-ADMIN-003.1",
              command: "",
              scriptPreview: "# ENTRA-ADMIN-003.ps1 body now exists on disk",
              target: null,
              mode: "manual",
              classification: "undetermined",
              state: "skipped",
              error: "undetermined: no remediation defined in the registry",
              result: { mode: "undetermined", bindingKind: "not-implemented" },
            },
          ],
        });
      }
      if (target === "/v1/remediation/plans" && init?.method === "POST") {
        planPosts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return jsonResponse({ planId: "plan-new", jobId: "job-new", tenantId: TENANT, runId: "run-2", status: "queued" }, 202);
      }
      if (target === "/v1/remediation/plans/plan-new") {
        return jsonResponse({
          plan: {
            id: "plan-new",
            tenantId: TENANT,
            runId: "run-2",
            findingIds: ["ENTRA-ADMIN-003.1"],
            mode: "mixed",
            createdAt: "2026-12-03T19:50:00.000Z",
            createdBy: "admin",
          },
          actions: [
            {
              id: "act-new",
              check: "ENTRA-ADMIN-003.1",
              command: "Scripts/Entra/ENTRA-ADMIN-003.ps1",
              scriptPreview: "# ENTRA-ADMIN-003.ps1 body now exists on disk",
              target: null,
              mode: "auto",
              classification: "automated",
              state: "planned",
              result: { validated: true },
            },
          ],
        });
      }
      if (target.endsWith("/inputs")) {
        return jsonResponse({ planId: target.includes("plan-new") ? "plan-new" : "plan-old", tenantId: TENANT, missingCount: 0, actions: [] });
      }
      if (target === `/v1/tenants/${TENANT}/remediation-allowlist`) {
        return jsonResponse({ tenantId: TENANT, checks: [] });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} canPlan canApply enableRemediation />);

    await waitFor(() =>
      expect(screen.getByTestId("cis-plan-bar").textContent).toContain("Remediation plan out of date"),
    );

    fireEvent.click(screen.getByText(/Ensure two emergency access accounts have been defined/));
    expect(await screen.findByTestId("cis-plan-stale-notice-1.1.2")).toBeTruthy();
    expect(screen.getByTestId("cis-plan-stale-notice-1.1.2").textContent).toContain(
      "An automated remediation script is now available for this check",
    );

    fireEvent.click(screen.getByTestId("cis-refresh-plan-inline-1.1.2"));

    await waitFor(() => expect(planPosts).toEqual([{ tenantId: TENANT, useLatestMerged: true }]));
    await waitFor(() => expect(screen.getByTestId("cis-apply-ENTRA-ADMIN-003")).toBeTruthy());
    expect(screen.queryByTestId("cis-plan-stale-notice-1.1.2")).toBeNull();
  });

  it("lets operators decline or exclude a failing automated control and hides remediation once excluded", async () => {
    let savedDecision: CisDecisionRecord | null = null;

    const makeWorksheet = (): CisWorksheetView =>
      worksheet({
        recommendations: [
          item("1.3.2", "Ensure 'Idle session timeout' is set to '3 hours (or less)' for unmanaged devices", {
            recommendation: {
              id: "1.3.2",
              title: "Ensure 'Idle session timeout' is set to '3 hours (or less)' for unmanaged devices",
              section: "1",
              level: 1,
              licence: "E3",
              profiles: ["E3-L1"],
              checkIds: ["SPO-SESSION-001"],
            },
            current: {
              outcome: "fail",
              findings: [
                {
                  checkId: "SPO-SESSION-001.1",
                  status: "Warning",
                  setting: "Idle Session Timeout Policy",
                  currentValue: "Not configured",
                  recommendedValue: "Configured (<= 3 hours)",
                  collector: "SharePoint",
                  runId: "run-2",
                },
              ],
            },
            decision: savedDecision,
            status: savedDecision ? (savedDecision.decision === "not-applicable" ? "not-applicable" : "accepted-risk") : "fail",
            statusSource: savedDecision ? "decision" : "automated",
          }),
        ],
      });

    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      if (target === `/v1/tenants/${TENANT}/cis`) return jsonResponse(makeWorksheet());
      if (target === `/v1/tenants/${TENANT}/cis/recommendations/1.3.2` && init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as {
          decision: CisDecisionRecord["decision"];
          justification: string;
          evidence: string[];
          owner: string | null;
          reviewDate: string | null;
        };
        savedDecision = {
          tenantId: TENANT,
          recommendationId: "1.3.2",
          ...body,
          updatedBy: "dev-user",
          updatedAt: "2026-12-04T06:00:00.000Z",
        };
        return jsonResponse({ decision: savedDecision });
      }
      if (target.startsWith("/v1/remediation/plans?")) {
        return jsonResponse({
          items: [
            {
              id: "plan-132",
              tenantId: TENANT,
              runId: "run-2",
              findingIds: ["SPO-SESSION-001.1"],
              mode: "mixed",
              createdAt: "2026-12-04T05:00:00.000Z",
              createdBy: "admin",
            },
          ],
        });
      }
      if (target === "/v1/remediation/plans/plan-132") {
        return jsonResponse({
          plan: {
            id: "plan-132",
            tenantId: TENANT,
            runId: "run-2",
            findingIds: ["SPO-SESSION-001.1"],
            mode: "mixed",
            createdAt: "2026-12-04T05:00:00.000Z",
            createdBy: "admin",
          },
          actions: [
            {
              id: "act-132",
              check: "SPO-SESSION-001.1",
              command: "Scripts/SharePoint/SPO-SESSION-001.ps1",
              target: null,
              mode: "auto",
              classification: "automated",
              state: "planned",
              result: { validated: true },
            },
          ],
        });
      }
      if (target.endsWith("/inputs")) {
        return jsonResponse({ planId: "plan-132", tenantId: TENANT, missingCount: 0, actions: [] });
      }
      if (target === `/v1/tenants/${TENANT}/remediation-allowlist`) {
        return jsonResponse({ tenantId: TENANT, checks: [] });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} canPlan canApply enableRemediation />);

    fireEvent.click(await screen.findByText(/Idle session timeout/));

    const card = screen.getByTestId("recommendation-1.3.2");
    // Failing automated checks default to accepted-risk and offer the exclude shortcut right in the remediation header.
    expect((card.querySelector("select") as HTMLSelectElement).value).toBe("accepted-risk");
    expect(screen.getByTestId("cis-exclude-shortcut-1.3.2")).toBeTruthy();
    expect(screen.getByTestId("cis-apply-SPO-SESSION-001")).toBeTruthy();

    fireEvent.click(screen.getByTestId("quick-not-applicable-1.3.2"));
    expect((card.querySelector("select") as HTMLSelectElement).value).toBe("not-applicable");

    fireEvent.change(card.querySelector("textarea")!, {
      target: { value: "Customer declined idle session timeout due to workflow disruption." },
    });
    fireEvent.click(screen.getByText("Save decision"));

    // After saving, remediation apply controls are replaced by the skipped banner and Save button becomes "Saved ✓".
    await waitFor(() => expect(screen.getByTestId("cis-remediation-excluded-1.3.2")).toBeTruthy());
    expect(screen.queryByTestId("cis-apply-SPO-SESSION-001")).toBeNull();
    const savedBtn = screen.getByTestId("save-decision-1.3.2") as HTMLButtonElement;
    expect(savedBtn.disabled).toBe(true);
    expect(savedBtn.textContent).toBe("Saved ✓");
    expect(screen.getByTestId("collapse-rec-1.3.2")).toBeTruthy();
  });

  it("supports bulk decision updates across multiple selected controls", async () => {
    const bulkPuts: Array<Record<string, unknown>> = [];
    const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const target = String(url);
      if (target === `/v1/tenants/${TENANT}/cis`) return jsonResponse(worksheet());
      if (target === `/v1/tenants/${TENANT}/cis/recommendations` && init?.method === "PUT") {
        bulkPuts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return jsonResponse({ count: 2, decisions: [] });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} />);
    await screen.findByTestId("cis-select-toolbar");

    fireEvent.click(screen.getByTestId("select-rec-1.3.8"));
    fireEvent.click(screen.getByTestId("select-rec-7.2.10"));
    expect(screen.getByTestId("cis-bulk-bar").textContent).toContain("Bulk decision for 2 selected controls");

    const applyBulk = screen.getByTestId("bulk-apply-button") as HTMLButtonElement;
    expect(applyBulk.disabled).toBe(true);

    fireEvent.change(screen.getByTestId("bulk-reason-input"), { target: { value: "Excluded per engagement scope." } });
    expect(applyBulk.disabled).toBe(false);
    fireEvent.click(applyBulk);

    await waitFor(() => expect(bulkPuts).toHaveLength(1));
    expect(bulkPuts[0]).toEqual({
      recommendationIds: ["1.3.8", "7.2.10"],
      decision: "not-applicable",
      justification: "Excluded per engagement scope.",
      owner: null,
      reviewDate: null,
      evidence: [],
    });
    expect(await screen.findByTestId("cis-bulk-status")).toBeTruthy();
  });

  it("auto-reassesses after applying any automated fix, refreshes the plan, and shows confirmed pass status", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let applied = false;
      let reassessed = false;
      const runPosts: Array<Record<string, unknown>> = [];
      const planPosts: Array<Record<string, unknown>> = [];

      const makeWs = (): CisWorksheetView =>
        worksheet({
          latestRunId: reassessed ? "run-sec-2" : "run-2",
          recommendations: [
            item("2.1.4", "Ensure Safe Attachments policy is enabled", {
              recommendation: {
                id: "2.1.4",
                title: "Ensure Safe Attachments policy is enabled",
                section: "2",
                level: 2,
                licence: "E5",
                profiles: ["E5-L2"],
                checkIds: ["DEFENDER-SAFEATTACH-001"],
              },
              assessmentSections: ["Security"],
              status: reassessed ? "pass" : "partial",
              statusSource: "automated",
              current: {
                outcome: reassessed ? "pass" : "partial",
                findings: [
                  {
                    checkId: "DEFENDER-SAFEATTACH-001.1",
                    status: reassessed ? "Pass" : "Warning",
                    setting: "Safe Attachments Policies",
                    currentValue: reassessed ? "True" : "None configured",
                    recommendedValue: "True",
                    collector: "Defender",
                    runId: reassessed ? "run-sec-2" : "run-2",
                  },
                ],
              },
            }),
          ],
        });

      const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const target = String(url);
        if (target === `/v1/tenants/${TENANT}/cis`) return jsonResponse(makeWs());
        if (target === `/v1/tenants/${TENANT}/remediation-allowlist`) {
          if (init?.method === "PUT") {
            return jsonResponse({ tenantId: TENANT, checks: [{ check: "DEFENDER-SAFEATTACH-001" }] });
          }
          return jsonResponse({ tenantId: TENANT, checks: [] });
        }
        if (target.startsWith("/v1/remediation/plans?")) {
          return jsonResponse({
            items: [
              { id: "plan-sa", tenantId: TENANT, runId: "run-2", findingIds: ["DEFENDER-SAFEATTACH-001.1"], mode: "mixed", createdAt: "2026-12-07T10:00:00.000Z", createdBy: "admin" },
            ],
          });
        }
        if (target === "/v1/remediation/plans/plan-sa") {
          return jsonResponse({
            plan: { id: "plan-sa", tenantId: TENANT, runId: "run-2", findingIds: ["DEFENDER-SAFEATTACH-001.1"], mode: "mixed", createdAt: "2026-12-07T10:00:00.000Z", createdBy: "admin" },
            actions: [
              {
                id: "act-sa",
                check: "DEFENDER-SAFEATTACH-001.1",
                command: "Scripts/Defender/DEFENDER-SAFEATTACH-001.ps1",
                target: null,
                mode: "auto",
                classification: "automated",
                state: applied ? "applied" : "planned",
                result: { validated: true },
              },
            ],
          });
        }
        if (target === "/v1/remediation/plans/plan-sa/apply" && init?.method === "POST") {
          return jsonResponse({ planId: "plan-sa", jobId: "job-sa", dryRun: false, status: "queued" }, 202);
        }
        if (target === "/v1/remediation/plans" && init?.method === "POST") {
          planPosts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
          return jsonResponse({ planId: "plan-sa-2", jobId: "job-plan-2", tenantId: TENANT, runId: "run-sec-2", status: "queued" }, 202);
        }
        if (target === "/v1/remediation/plans/plan-sa-2") {
          return jsonResponse({
            plan: { id: "plan-sa-2", tenantId: TENANT, runId: "run-sec-2", findingIds: [], mode: "mixed", createdAt: "2026-12-07T10:05:00.000Z", createdBy: "admin" },
            actions: [],
          });
        }
        if (target.endsWith("/inputs")) {
          return jsonResponse({
            planId: "plan-sa",
            tenantId: TENANT,
            missingCount: 0,
            actions: [
              {
                actionId: "act-sa",
                check: "DEFENDER-SAFEATTACH-001.1",
                missing: [],
                missingOneOf: [],
                inputs: [
                  { name: "PolicyName", type: "String", mandatory: false, validValues: [], value: null, source: null },
                ],
              },
            ],
          });
        }
        if (target === "/v1/runs" && init?.method === "POST") {
          runPosts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
          return jsonResponse({ run: { id: "run-sec-2", status: "queued" } }, 202);
        }
        if (target === "/v1/runs/run-sec-2") {
          reassessed = true;
          return jsonResponse({ id: "run-sec-2", status: "succeeded", finishedAt: "2026-12-07T10:04:00.000Z" });
        }
        return jsonResponse({});
      }) as unknown as typeof fetch;

      render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} canPlan canApply canCreateRun enableRemediation />);
      fireEvent.click(await screen.findByText(/Ensure Safe Attachments policy is enabled/));

      // Opt into automatic post-fix re-assessment via the toggle.
      fireEvent.click(screen.getByTestId("cis-auto-reassess-toggle"));

      // PolicyName optional input defaults to check scope ("Save for this check"), not tenant-wide.
      fireEvent.click(screen.getByTestId("cis-optional-toggle-DEFENDER-SAFEATTACH-001"));
      expect(screen.getByTestId("cis-input-save-DEFENDER-SAFEATTACH-001-PolicyName").textContent).toBe("Save for this check");

      // Apply fix directly without checking any allowlist box.
      fireEvent.click(screen.getByTestId("cis-apply-DEFENDER-SAFEATTACH-001"));
      fireEvent.change(screen.getByTestId("apply-reason"), { target: { value: "Enable Safe Attachments per CIS 2.1.4" } });
      fireEvent.click(screen.getByTestId("apply-confirm"));
      await screen.findByTestId("apply-done-close");
      fireEvent.click(screen.getByTestId("apply-done-close"));

      // Poll detects apply finished -> auto-starts Security re-assessment.
      applied = true;
      await vi.advanceTimersByTimeAsync(3100);
      await waitFor(() => expect(runPosts).toEqual([{ tenantId: TENANT, sections: ["Security"] }]));
      expect(screen.getByTestId("cis-feedback-2.1.4").textContent).toContain("re-assessing Security automatically");

      // Poll detects Security run succeeded -> refreshes worksheet + merged plan + shows Confirmed passing.
      await vi.advanceTimersByTimeAsync(3100);
      await waitFor(() => expect(planPosts).toEqual([{ tenantId: TENANT, useLatestMerged: true }]));
      await waitFor(() => expect(screen.getByTestId("cis-feedback-2.1.4").textContent).toContain("Confirmed passing"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("supports batch applying multiple selected auto-fixable controls and holds re-assessment until all queued fixes finish", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let fix1Done = false;
      let fix2Done = false;
      let reassessed = false;
      const allowPuts: string[][] = [];
      const applyPosts: Array<Record<string, unknown>> = [];
      const runPosts: Array<Record<string, unknown>> = [];
      const planPosts: Array<Record<string, unknown>> = [];

      const makeWs = (): CisWorksheetView =>
        worksheet({
          latestRunId: reassessed ? "run-combined" : "run-2",
          recommendations: [
            item("2.1.4", "Ensure Safe Attachments policy is enabled", {
              recommendation: {
                id: "2.1.4",
                title: "Ensure Safe Attachments policy is enabled",
                section: "2",
                level: 2,
                licence: "E5",
                profiles: ["E5-L2"],
                checkIds: ["DEFENDER-SAFEATTACH-001"],
              },
              assessmentSections: ["Security"],
              status: reassessed ? "pass" : "fail",
              statusSource: "automated",
              current: {
                outcome: reassessed ? "pass" : "fail",
                findings: [
                  { checkId: "DEFENDER-SAFEATTACH-001.1", status: reassessed ? "Pass" : "Fail", setting: "Safe Attachments", currentValue: reassessed ? "True" : "False", recommendedValue: "True", collector: "Defender", runId: reassessed ? "run-combined" : "run-2" },
                ],
              },
            }),
            item("6.1.1", "Ensure MailTips are enabled for end users", {
              recommendation: {
                id: "6.1.1",
                title: "Ensure MailTips are enabled for end users",
                section: "6",
                level: 1,
                licence: "E3",
                profiles: ["E3-L1"],
                checkIds: ["EXO-MAILTIPS-001"],
              },
              assessmentSections: ["Email"],
              status: reassessed ? "pass" : "fail",
              statusSource: "automated",
              current: {
                outcome: reassessed ? "pass" : "fail",
                findings: [
                  { checkId: "EXO-MAILTIPS-001.1", status: reassessed ? "Pass" : "Fail", setting: "MailTips", currentValue: reassessed ? "True" : "False", recommendedValue: "True", collector: "ExchangeOnline", runId: reassessed ? "run-combined" : "run-2" },
                ],
              },
            }),
          ],
        });

      const fetcher = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const target = String(url);
        if (target === `/v1/tenants/${TENANT}/cis`) return jsonResponse(makeWs());
        if (target === `/v1/tenants/${TENANT}/remediation-allowlist`) {
          if (init?.method === "PUT") {
            const checks = (JSON.parse(String(init.body)) as { checks: string[] }).checks;
            allowPuts.push(checks);
            return jsonResponse({ tenantId: TENANT, checks: checks.map((check) => ({ check })) });
          }
          return jsonResponse({ tenantId: TENANT, checks: [] });
        }
        if (target.startsWith("/v1/remediation/plans?")) {
          return jsonResponse({
            items: [{ id: "plan-batch", tenantId: TENANT, runId: "run-2", findingIds: [], mode: "mixed", createdAt: "2026-12-07T10:00:00.000Z", createdBy: "admin" }],
          });
        }
        if (target === "/v1/remediation/plans/plan-batch") {
          return jsonResponse({
            plan: { id: "plan-batch", tenantId: TENANT, runId: "run-2", findingIds: [], mode: "mixed", createdAt: "2026-12-07T10:00:00.000Z", createdBy: "admin" },
            actions: [
              { id: "act-1", check: "DEFENDER-SAFEATTACH-001.1", command: "Scripts/Defender/DEFENDER-SAFEATTACH-001.ps1", target: null, mode: "auto", classification: "automated", state: fix1Done ? "applied" : "planned", result: { validated: true } },
              { id: "act-2", check: "EXO-MAILTIPS-001.1", command: "Scripts/ExchangeOnline/EXO-MAILTIPS-001.ps1", target: null, mode: "auto", classification: "automated", state: fix2Done ? "applied" : "planned", result: { validated: true } },
            ],
          });
        }
        if (target === "/v1/remediation/plans/plan-batch/apply" && init?.method === "POST") {
          applyPosts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
          return jsonResponse({ planId: "plan-batch", jobId: "job-batch", dryRun: false, status: "queued" }, 202);
        }
        if (target === "/v1/remediation/plans" && init?.method === "POST") {
          planPosts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
          return jsonResponse({ planId: "plan-batch-2", jobId: "job-plan-2", tenantId: TENANT, runId: "run-combined", status: "queued" }, 202);
        }
        if (target === "/v1/remediation/plans/plan-batch-2") {
          return jsonResponse({
            plan: { id: "plan-batch-2", tenantId: TENANT, runId: "run-combined", findingIds: [], mode: "mixed", createdAt: "2026-12-07T10:05:00.000Z", createdBy: "admin" },
            actions: [],
          });
        }
        if (target.endsWith("/inputs")) {
          return jsonResponse({ planId: "plan-batch", tenantId: TENANT, missingCount: 0, actions: [] });
        }
        if (target === "/v1/runs" && init?.method === "POST") {
          runPosts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
          return jsonResponse({ run: { id: "run-combined", status: "queued" } }, 202);
        }
        if (target === "/v1/runs/run-combined") {
          reassessed = true;
          return jsonResponse({ id: "run-combined", status: "succeeded", finishedAt: "2026-12-07T10:04:00.000Z" });
        }
        return jsonResponse({});
      }) as unknown as typeof fetch;

      render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} canPlan canApply canCreateRun enableRemediation />);
      await screen.findByTestId("bulk-select-autofix");

      // Select all auto-fixable controls in one click and open batch apply.
      fireEvent.click(screen.getByTestId("bulk-select-autofix"));
      expect(screen.getByTestId("cis-bulk-remediation-row").textContent).toContain("Automated fixes (2 ready)");
      fireEvent.click(screen.getByTestId("bulk-apply-fixes"));

      fireEvent.change(screen.getByTestId("apply-reason"), { target: { value: "Apply CIS baseline fixes" } });
      expect((screen.getByTestId("apply-continue-on-failure") as HTMLInputElement).checked).toBe(true);
      // Step 1 advances to batch confirmation; step 2 submits.
      fireEvent.click(screen.getByTestId("apply-confirm"));
      expect(screen.getByTestId("batch-confirmation")).toBeTruthy();
      fireEvent.click(screen.getByTestId("apply-confirm"));
      await screen.findByTestId("apply-done-close");
      fireEvent.click(screen.getByTestId("apply-done-close"));

      expect(allowPuts).toEqual([["DEFENDER-SAFEATTACH-001", "EXO-MAILTIPS-001"]]);
      expect(applyPosts[0]).toMatchObject({
        dryRun: false,
        continueOnFailure: true,
        actionIds: ["act-1", "act-2"],
      });

      // Only fix 1 finishes first -> holds re-assessment while fix 2 is still running.
      fix1Done = true;
      await vi.advanceTimersByTimeAsync(3100);
      await waitFor(() =>
        expect(screen.getByTestId("cis-remediation-notice").textContent).toContain("Waiting for 1 remaining queued fix"),
      );
      expect(runPosts).toHaveLength(0);

      // Fix 2 finishes -> batches both sections into the sticky banner without auto-running /v1/runs.
      fix2Done = true;
      await vi.advanceTimersByTimeAsync(3100);
      const banner = await screen.findByTestId("cis-pending-reassess-banner");
      expect(banner.textContent).toContain("2 fixes applied");
      expect(banner.textContent).toContain("Security");
      expect(banner.textContent).toContain("Email");
      expect(runPosts).toHaveLength(0);

      // Clicking "Re-assess now" runs ONE combined re-assessment covering both Security and Email!
      fireEvent.click(screen.getByTestId("cis-reassess-pending-button"));
      await waitFor(() => expect(runPosts).toHaveLength(1));
      expect((runPosts[0]!["sections"] as string[]).sort()).toEqual(["Email", "Security"]);

      // Combined re-assessment finishes -> refreshes merged plan once and confirms both pass.
      await vi.advanceTimersByTimeAsync(3100);
      await waitFor(() => expect(planPosts).toEqual([{ tenantId: TENANT, useLatestMerged: true }]));
      expect(screen.getByTestId("cis-remediation-notice").textContent).toContain("CIS 2.1.4 confirmed passing.");
      expect(screen.getByTestId("cis-remediation-notice").textContent).toContain("CIS 6.1.1 confirmed passing.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens full control evidence drawer directly from a passing row with provenance and raw snapshot", async () => {
    const ws = worksheet({
      recommendations: [
        item("1.1.1", "Ensure Administrative accounts are cloud-only", {
          status: "pass",
          statusSource: "automated",
          before: "fail",
          beforeFindings: [
            { checkId: "ENTRA-CLOUDADMIN-001.1", status: "Fail", setting: "Cloud-only admins", currentValue: "1 synced admin", runId: "run-1", collectedAt: "2026-11-20T10:00:00.000Z" },
          ],
          current: {
            outcome: "pass",
            findings: [
              {
                checkId: "ENTRA-CLOUDADMIN-001.1",
                status: "Pass",
                setting: "Cloud-only admins",
                currentValue: "0 synced admins",
                recommendedValue: "0 synced admins",
                collector: "Entra",
                runId: "run-2",
                collectedAt: "2026-11-29T10:00:00.000Z",
                evidence: {
                  source: "/v1.0/directoryRoles/members",
                  collectionMethod: "Direct",
                  permissionRequired: "RoleManagement.Read.Directory",
                  raw: { OperationalAdmins: [{ UserPrincipalName: "admin@contoso.onmicrosoft.com" }] },
                },
              },
            ],
          },
        }),
      ],
    });
    const fetcher = vi.fn(async () => jsonResponse(ws));
    render(<CisWorksheet tenantId={TENANT} fetcher={fetcher} />);

    // Toolbar exposes structured JSON evidence download alongside Word/HTML/CSV.
    const evidenceDownload = await screen.findByTestId("cis-download-evidence-json");
    expect(evidenceDownload.getAttribute("href")).toBe(`/v1/tenants/${TENANT}/cis/report?format=json`);

    // Passing row exposes one-click Evidence button without needing to expand the card.
    fireEvent.click(screen.getByTestId("open-evidence-1.1.1"));
    const drawer = await screen.findByTestId("cis-finding-drawer");
    expect(drawer.textContent).toContain("Remediated from Fail");
    expect(screen.getByTestId("cis-finding-drawer-provenance").textContent).toContain("/v1.0/directoryRoles/members");
    expect(screen.getByTestId("cis-finding-drawer-provenance").textContent).toContain("run-2");
    expect(screen.getByTestId("cis-finding-drawer-raw-evidence").textContent).toContain("admin@contoso.onmicrosoft.com");
    expect(screen.getByTestId("cis-finding-drawer-baseline").textContent).toContain("1 synced admin");
  });
});
