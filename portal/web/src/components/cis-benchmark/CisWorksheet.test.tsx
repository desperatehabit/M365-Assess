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
    fireEvent.change(card.querySelector("select")!, { target: { value: "accepted-risk" } });
    const save = screen.getByText("Save decision") as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(card.textContent).toContain("Reason (required)");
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
    fireEvent.click(Array.from(teams.querySelectorAll("button")).find((button) => button.textContent === "Save decision")!);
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
});
