import type { CisDecisionRecord, CisRecommendation, CisRunRef } from "@m365-assess/contracts/cis";
import { compareCisIds } from "@m365-assess/contracts/cis";
import { describe, expect, it } from "vitest";
import { renderBlocksHtml } from "../ssp/document-html.js";
import { renderBlocksDocumentXml } from "../ssp/document-docx.js";
import { buildCisCatalog, loadCisCatalog } from "./catalog.js";
import {
  buildCisWorksheet,
  cisOutcome,
  latestFindingsByCheck,
  resolveCisStatus,
  type CisFindingInput,
  type CisRunFindings,
} from "./merge.js";
import { CIS_CSV_HEADER, buildCisEvidenceBundle, buildCisReportBlocks, cisReportTitle, renderCisCsv } from "./report.js";

const NOW = "2026-11-29T12:00:00.000Z";

function recommendation(id: string, checkIds: string[], overrides: Partial<CisRecommendation> = {}): CisRecommendation {
  return {
    id,
    title: `Ensure ${id}`,
    section: id.split(".")[0]!,
    level: 1,
    licence: "E3",
    profiles: ["E3-L1", "E5-L1"],
    checkIds,
    ...overrides,
  };
}

function finding(checkId: string, status: string, currentValue = "value"): CisFindingInput {
  return { checkId, status, controlName: `Setting ${checkId}`, currentValue };
}

function run(id: string, finishedAt: string, findings: CisFindingInput[]): CisRunFindings {
  return { run: { id, finishedAt, sections: ["Identity"] }, findings };
}

function decision(recommendationId: string, value: CisDecisionRecord["decision"], overrides: Partial<CisDecisionRecord> = {}): CisDecisionRecord {
  return {
    tenantId: "t-a",
    recommendationId,
    decision: value,
    justification: "",
    evidence: [],
    owner: null,
    reviewDate: null,
    updatedBy: "consultant-1",
    updatedAt: NOW,
    ...overrides,
  };
}

describe("compareCisIds", () => {
  it("orders ids number by number", () => {
    expect(["5.1.10", "5.1.9", "10.1", "2.4.1", "5.1.2.1", "5.1.2"].sort(compareCisIds)).toEqual([
      "2.4.1",
      "5.1.2",
      "5.1.2.1",
      "5.1.9",
      "5.1.10",
      "10.1",
    ]);
  });
});

describe("buildCisCatalog", () => {
  const checks = [
    { checkId: "B-002", frameworks: { "cis-m365-v6": { controlId: "5.1.10", title: "Ten", profiles: ["E5-L2"] } } },
    { checkId: "A-001", frameworks: { "cis-m365-v6": { controlId: "1.1.1", title: "Cloud-only admins", profiles: ["E3-L1", "E5-L1"] } } },
    { checkId: "A-002", frameworks: { "cis-m365-v6": { controlId: "1.1.1", title: "Cloud-only admins", profiles: ["E3-L1", "E5-L1"] } } },
    { checkId: "C-003", frameworks: { "cis-m365-v6": { controlId: "5.1.9; 7.2.1", title: "Two at once", profiles: ["E3-L2", "E5-L2"] } } },
    { checkId: "D-004", frameworks: { cmmc: { controlId: "AC.L2-3.1.1" } } },
    { frameworks: { "cis-m365-v6": { controlId: "9.9.9" } } },
  ];

  it("lists each recommendation once, in benchmark order, with every check that evidences it", () => {
    const catalog = buildCisCatalog(checks);
    expect(catalog.map((entry) => entry.id)).toEqual(["1.1.1", "5.1.9", "5.1.10", "7.2.1"]);
    expect(catalog[0]).toEqual({
      id: "1.1.1",
      title: "Cloud-only admins",
      section: "1",
      level: 1,
      licence: "E3",
      profiles: ["E3-L1", "E5-L1"],
      checkIds: ["A-001", "A-002"],
    });
  });

  it("reads the level and the licence from the profiles", () => {
    const catalog = buildCisCatalog(checks);
    expect(catalog.find((entry) => entry.id === "5.1.10")).toMatchObject({ level: 2, licence: "E5" });
    expect(catalog.find((entry) => entry.id === "5.1.9")).toMatchObject({ level: 2, licence: "E3" });
  });

  it("reads the shipped registry: 139 recommendations, each with a title and a check", () => {
    const catalog = loadCisCatalog();
    expect(catalog).toHaveLength(139);
    expect(catalog.every((entry) => entry.title !== entry.id && entry.checkIds.length > 0)).toBe(true);
    expect(new Set(catalog.map((entry) => entry.section))).toEqual(new Set(["1", "2", "3", "4", "5", "6", "7", "8", "9"]));
    expect(catalog.find((entry) => entry.id === "7.2.10")?.checkIds).toEqual(["SPO-SHARING-006"]);
  });
});

describe("cisOutcome", () => {
  const cases: [string[], string][] = [
    [[], "not-assessed"],
    [["Pass"], "pass"],
    [["Pass", "Info"], "pass"],
    [["Fail"], "fail"],
    [["Warning"], "fail"],
    [["Pass", "Fail"], "partial"],
    [["Pass", "Warning"], "partial"],
    [["Review"], "review"],
    [["Skipped"], "review"],
    [["Unknown"], "review"],
    [["Pass", "Review"], "review"],
    [["Info"], "review"],
    [["NotLicensed"], "not-licensed"],
    [["NotLicensed", "Pass"], "pass"],
    [["NotLicensed", "Review"], "review"],
    [["NotApplicable"], "not-applicable"],
    [["Fail", "Review", "NotLicensed"], "fail"],
  ];
  it.each(cases)("%j is %s", (statuses, expected) => {
    expect(cisOutcome(statuses.map((status) => ({ status })))).toBe(expected);
  });
});

describe("resolveCisStatus", () => {
  it("uses the assessment when nobody recorded a decision", () => {
    expect(resolveCisStatus("pass", null)).toEqual({ status: "pass", statusSource: "automated", conflict: null });
    expect(resolveCisStatus("fail", null).status).toBe("fail");
    expect(resolveCisStatus("partial", null).status).toBe("partial");
    expect(resolveCisStatus("not-licensed", null).status).toBe("not-licensed");
    expect(resolveCisStatus("not-applicable", null).status).toBe("not-applicable");
    expect(resolveCisStatus("review", null)).toEqual({ status: "needs-answer", statusSource: "none", conflict: null });
    expect(resolveCisStatus("not-assessed", null)).toEqual({ status: "needs-answer", statusSource: "none", conflict: null });
  });

  it("lets a person attest what the assessment cannot decide", () => {
    expect(resolveCisStatus("review", decision("1.3.8", "implemented"))).toEqual({
      status: "attested",
      statusSource: "decision",
      conflict: null,
    });
    expect(resolveCisStatus("not-assessed", decision("1.3.8", "implemented")).status).toBe("attested");
  });

  it("shows a pass as a pass even when it was also attested", () => {
    expect(resolveCisStatus("pass", decision("1.1.1", "implemented"))).toEqual({
      status: "pass",
      statusSource: "automated",
      conflict: null,
    });
  });

  it("keeps the recorded decision and says so when the assessment disagrees", () => {
    expect(resolveCisStatus("fail", decision("1.1.1", "implemented"))).toMatchObject({
      status: "attested",
      conflict: expect.stringContaining("does not pass"),
    });
    expect(resolveCisStatus("partial", decision("1.1.1", "implemented")).conflict).not.toBeNull();
    expect(resolveCisStatus("pass", decision("1.1.1", "accepted-risk"))).toMatchObject({
      status: "accepted-risk",
      conflict: expect.stringContaining("passes"),
    });
    expect(resolveCisStatus("pass", decision("1.1.1", "not-implemented"))).toMatchObject({
      status: "fail",
      conflict: expect.stringContaining("passes"),
    });
  });

  it("records accepted risk, not applicable and not implemented without a conflict when the assessment agrees", () => {
    expect(resolveCisStatus("fail", decision("1.1.1", "accepted-risk"))).toEqual({ status: "accepted-risk", statusSource: "decision", conflict: null });
    expect(resolveCisStatus("fail", decision("1.1.1", "not-applicable"))).toEqual({ status: "not-applicable", statusSource: "decision", conflict: null });
    expect(resolveCisStatus("review", decision("1.1.1", "not-implemented"))).toEqual({ status: "fail", statusSource: "decision", conflict: null });
  });
});

describe("latestFindingsByCheck", () => {
  it("takes each check from the newest run that has it", () => {
    const latest = latestFindingsByCheck([
      run("run-3", "2026-11-29", [finding("SPO-001.1", "Pass")]),
      run("run-2", "2026-11-28", [finding("SPO-001.1", "Fail"), finding("EXO-001.1", "Fail"), finding("EXO-001.2", "Pass")]),
      run("run-1", "2026-11-20", [finding("EXO-001.1", "Pass"), finding("CA-001.1", "Review")]),
    ]);
    expect(latest.get("SPO-001")!.map((entry) => [entry.status, entry.runId])).toEqual([["Pass", "run-3"]]);
    expect(latest.get("EXO-001")!.map((entry) => [entry.status, entry.runId])).toEqual([
      ["Fail", "run-2"],
      ["Pass", "run-2"],
    ]);
    expect(latest.get("CA-001")!.map((entry) => entry.runId)).toEqual(["run-1"]);
  });
});

function worksheet() {
  const catalog = [
    recommendation("1.1.1", ["A-001", "A-002"]),
    recommendation("1.3.8", ["SWAY-001"]),
    recommendation("5.2.2.6", ["P2-001"], { level: 2, licence: "E5", profiles: ["E5-L2"] }),
    recommendation("7.2.10", ["SPO-006"]),
    recommendation("7.2.11", ["SPO-007"]),
    recommendation("8.1.1", ["TEAMS-001"]),
  ];
  const baseline = run("run-1", "2026-11-20T10:00:00.000Z", [
    finding("A-001.1", "Fail", "2 synced admins"),
    finding("A-002.1", "Pass"),
    finding("SWAY-001.1", "Review"),
    finding("P2-001.1", "NotLicensed"),
    finding("SPO-006.1", "Warning", "Enabled (30 days)"),
    finding("SPO-007.1", "Pass"),
    finding("TEAMS-001.1", "Fail", "Anyone can join"),
  ]);
  const latest = run("run-2", "2026-11-29T10:00:00.000Z", [
    finding("SPO-006.1", "Pass", "Enabled (15 days)"),
    finding("SPO-007.1", "Pass"),
    finding("A-001.1", "Pass", "0 synced admins"),
    finding("A-002.1", "Pass"),
  ]);
  const runs: CisRunRef[] = [latest.run, baseline.run];
  return buildCisWorksheet({
    tenantId: "t-a",
    tenantName: "Contoso",
    catalog,
    runs,
    current: [latest, baseline],
    baseline,
    baselineIsDefault: true,
    decisions: [
      decision("1.3.8", "implemented", { justification: "Sway sharing is off in the admin center.", evidence: ["Screenshot 12"] }),
      decision("8.1.1", "accepted-risk", { justification: "Customers join meetings without accounts.", owner: "IT manager", reviewDate: "2027-06-01" }),
    ],
    now: () => NOW,
  });
}

describe("buildCisWorksheet", () => {
  it("gives each recommendation one status from the newest results and the decisions", () => {
    const view = worksheet();
    expect(view.recommendations.map((item) => [item.recommendation.id, item.before, item.status])).toEqual([
      ["1.1.1", "partial", "pass"],
      ["1.3.8", "review", "attested"],
      ["5.2.2.6", "not-licensed", "not-licensed"],
      ["7.2.10", "fail", "pass"],
      ["7.2.11", "pass", "pass"],
      ["8.1.1", "fail", "accepted-risk"],
    ]);
  });

  it("keeps a check's older result when the newest run did not assess it", () => {
    const view = worksheet();
    const teams = view.recommendations.find((item) => item.recommendation.id === "8.1.1")!;
    expect(teams.current.findings.map((entry) => entry.runId)).toEqual(["run-1"]);
    expect(teams.current.outcome).toBe("fail");
  });

  it("counts compliance over what applies, before and now", () => {
    const { summary } = worksheet();
    expect(summary.total).toBe(6);
    expect(summary.inScope).toBe(5);
    expect(summary.compliant).toBe(4);
    expect(summary.compliantPercent).toBe(80);
    expect(summary.byStatus).toMatchObject({ pass: 3, attested: 1, "accepted-risk": 1, "not-licensed": 1, fail: 0, "needs-answer": 0 });
    expect(summary.before).toEqual({
      byOutcome: { pass: 1, fail: 2, partial: 1, review: 1, "not-licensed": 1, "not-applicable": 0, "not-assessed": 0 },
      inScope: 5,
      compliant: 1,
      compliantPercent: 20,
    });
    expect(summary.improved).toBe(3);
    expect(summary.conflicts).toBe(0);
  });

  it("names the baseline and the newest run", () => {
    const view = worksheet();
    expect(view).toMatchObject({ baselineRunId: "run-1", baselineIsDefault: true, latestRunId: "run-2", tenantName: "Contoso", generatedAt: NOW });
  });

  it("works for a tenant with no runs: everything needs an answer and there is no baseline", () => {
    const view = buildCisWorksheet({
      tenantId: "t-new",
      tenantName: null,
      catalog: [recommendation("1.1.1", ["A-001"])],
      runs: [],
      current: [],
      baseline: null,
      baselineIsDefault: true,
      decisions: [],
      now: () => NOW,
    });
    expect(view.recommendations[0]).toMatchObject({ before: null, status: "needs-answer", statusSource: "none" });
    expect(view.summary.before).toBeNull();
    expect(view.summary.compliantPercent).toBe(0);
    expect(view.baselineRunId).toBeNull();
    expect(view.latestRunId).toBeNull();
  });
});

describe("the report", () => {
  it("is titled for the tenant", () => {
    expect(cisReportTitle(worksheet())).toBe("CIS Microsoft 365 Benchmark Report — Contoso");
  });

  it("says where the tenant stood and stands, and gives the reason for every decision", () => {
    const html = renderBlocksHtml(buildCisReportBlocks(worksheet()), "CIS report");
    expect(html).toContain("5 of the benchmark&#39;s 6 recommendations apply to this tenant.");
    expect(html).toContain("4 of 5 (80%) are in place.");
    expect(html).toContain("At the baseline assessment 1 of 5 (20%) were in place; 3 have been brought into place since.");
    expect(html).toContain("Baseline assessment: 2026-11-20");
    expect(html).toContain("Latest assessment: 2026-11-29");
    expect(html).toContain("1. Microsoft 365 admin center");
    expect(html).toContain("Customers join meetings without accounts.");
    expect(html).toContain("IT manager");
    expect(html).toContain("2027-06-01");
    expect(html).toContain("Sway sharing is off in the admin center.");
    expect(html).toContain("Screenshot 12");
    expect(html).toContain("E5-L2");
    expect(html).toContain("Nothing is open");
    // Passing controls automatically carry their observed evidence into the section table.
    expect(html).toContain("Setting A-001.1: 0 synced admins");
    expect(html).toContain("Setting SPO-006.1: Enabled (15 days)");
    // Dedicated Control evidence appendix documents observed values, baseline changes, and manual proof.
    expect(html).toContain("Control evidence");
    expect(html).toContain("A-001.1 (Setting A-001.1) [Pass]: 0 synced admins [baseline: 2 synced admins]");
    expect(html).toContain("Proof: Screenshot 12");
    expect(html).toContain("Automated (2026-11-29)");
  });

  it("lists what is still open with what the assessment found", () => {
    const view = worksheet();
    const open = buildCisWorksheet({
      tenantId: "t-a",
      tenantName: "Contoso",
      catalog: view.recommendations.map((item) => item.recommendation),
      runs: view.runs,
      current: [run("run-1", "2026-11-20T10:00:00.000Z", [finding("TEAMS-001.1", "Fail", "Anyone can join")])],
      baseline: null,
      baselineIsDefault: true,
      decisions: [],
      now: () => NOW,
    });
    const html = renderBlocksHtml(buildCisReportBlocks(open), "CIS report");
    expect(html).toContain("Setting TEAMS-001.1: Anyone can join");
    expect(html).toContain("No automated result. Needs to be checked by hand.");
    expect(html).not.toContain("Baseline assessment:");
  });

  it("calls out a decision the latest assessment disagrees with", () => {
    const base = worksheet();
    const view = buildCisWorksheet({
      tenantId: "t-a",
      tenantName: "Contoso",
      catalog: base.recommendations.map((item) => item.recommendation),
      runs: base.runs,
      current: [run("run-2", "2026-11-29T10:00:00.000Z", [finding("SPO-006.1", "Fail", "Off")])],
      baseline: null,
      baselineIsDefault: true,
      decisions: [decision("7.2.10", "implemented", { justification: "Set by hand." })],
      now: () => NOW,
    });
    expect(view.summary.conflicts).toBe(1);
    const html = renderBlocksHtml(buildCisReportBlocks(view), "CIS report");
    expect(html).toContain("Decisions to look at again");
    expect(html).toContain("Recorded as implemented, but the latest assessment does not pass.");
  });

  it("renders as a Word document body too", () => {
    const xml = renderBlocksDocumentXml(buildCisReportBlocks(worksheet()));
    expect(xml).toContain("CIS Microsoft 365 Benchmark Report");
    expect(xml).toContain("Accepted risks");
  });

  it("escapes what people typed", () => {
    const base = worksheet();
    const view = buildCisWorksheet({
      tenantId: "t-a",
      tenantName: "<b>Contoso</b>",
      catalog: base.recommendations.map((item) => item.recommendation),
      runs: [],
      current: [],
      baseline: null,
      baselineIsDefault: true,
      decisions: [decision("8.1.1", "accepted-risk", { justification: "<script>alert(1)</script>" })],
      now: () => NOW,
    });
    const html = renderBlocksHtml(buildCisReportBlocks(view), cisReportTitle(view));
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>Contoso</b>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });
});

describe("renderCisCsv", () => {
  it("writes one row per recommendation under the header", () => {
    const lines = renderCisCsv(worksheet()).replace(/^﻿/, "").trimEnd().split("\r\n");
    expect(lines[0]).toBe(CIS_CSV_HEADER.join(","));
    expect(lines).toHaveLength(7);
    expect(lines[1]).toBe(
      "1.1.1,Ensure 1.1.1,1. Microsoft 365 admin center,L1,E3,Partial,Pass,Pass,,,Setting A-001.1: 0 synced admins; Setting A-002.1: value,,,,,,A-001; A-002",
    );
    expect(lines[6]).toContain(
      "Accepted risk,Fail,Accepted risk,Customers join meetings without accounts.,Setting TEAMS-001.1: Anyone can join,IT manager,2027-06-01,consultant-1",
    );
  });

  it("quotes commas and quotes, and stops a typed value being read as a formula", () => {
    const base = worksheet();
    const view = buildCisWorksheet({
      tenantId: "t-a",
      tenantName: null,
      catalog: [base.recommendations[0]!.recommendation],
      runs: [],
      current: [],
      baseline: null,
      baselineIsDefault: true,
      decisions: [
        decision("1.1.1", "accepted-risk", { justification: '=HYPERLINK("http://x","click"), then more', owner: "-cmd" }),
      ],
      now: () => NOW,
    });
    const csv = renderCisCsv(view);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"",""click""), then more"`);
    expect(csv).toContain(",'-cmd,");
  });
});

describe("control evidence propagation and JSON evidence bundle", () => {
  it("carries structured provenance and raw snapshots into worksheet findings and the JSON evidence pack", () => {
    const base = worksheet();
    const view = buildCisWorksheet({
      tenantId: "t-a",
      tenantName: "Contoso",
      catalog: base.recommendations.map((item) => item.recommendation),
      runs: base.runs,
      current: [
        run("run-2", "2026-11-29T10:00:00.000Z", [
          {
            checkId: "A-001.1",
            status: "Pass",
            controlName: "Setting A-001.1",
            currentValue: "0 synced admins",
            recommendedValue: "0 synced admins",
            collector: "Entra",
            evidence: {
              evidenceSource: "/v1.0/directoryRoles/members",
              evidenceTimestamp: "2026-11-29T09:58:12.000Z",
              collectionMethod: "Direct",
              permissionRequired: "RoleManagement.Read.Directory",
              raw: { syncedAdmins: [] },
            },
          },
        ]),
      ],
      baseline: run("run-1", "2026-11-20T10:00:00.000Z", [finding("A-001.1", "Fail", "2 synced admins")]),
      baselineIsDefault: true,
      decisions: [],
      now: () => NOW,
    });

    const first = view.recommendations.find((item) => item.recommendation.id === "1.1.1")!;
    expect(first.current.findings[0]?.collectedAt).toBe("2026-11-29T09:58:12.000Z");
    expect(first.current.findings[0]?.evidence).toMatchObject({
      source: "/v1.0/directoryRoles/members",
      collectionMethod: "Direct",
      permissionRequired: "RoleManagement.Read.Directory",
      raw: { syncedAdmins: [] },
    });

    const bundle = buildCisEvidenceBundle(view) as {
      schemaVersion: string;
      controls: Array<{
        id: string;
        automatedEvidence: Array<{
          checkId: string;
          baselineValue: string | null;
          evidence: { source?: string; raw?: unknown } | null;
        }>;
      }>;
    };
    expect(bundle.schemaVersion).toBe("1.0");
    const ctrl = bundle.controls.find((entry) => entry.id === "1.1.1")!;
    expect(ctrl.automatedEvidence[0]?.baselineValue).toBe("2 synced admins");
    expect(ctrl.automatedEvidence[0]?.evidence?.source).toBe("/v1.0/directoryRoles/members");
    expect(ctrl.automatedEvidence[0]?.evidence?.raw).toEqual({ syncedAdmins: [] });
  });
});
