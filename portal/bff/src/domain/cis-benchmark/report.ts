// The CIS benchmark report as a format-neutral list of blocks, and as CSV (T-0990).
//
// The blocks are the same model the SSP uses (domain/ssp/document-content.ts), so
// the Word and HTML renderers are shared and the two deliverables look alike.
// The report is the worksheet written out for a customer: where the tenant stood
// at the baseline, where it stands now, and the reason for everything that is
// not simply "pass".
import {
  CIS_DECISION_LABELS,
  CIS_OUTCOME_LABELS,
  CIS_SECTIONS,
  CIS_STATUS_LABELS,
  type CisRecommendationView,
  type CisRunRef,
  type CisWorksheetView,
} from "@m365-assess/contracts/cis";
import type { SspBlock } from "../ssp/document-content.js";

export type ReportBlock = SspBlock;

function day(value: string | null | undefined): string {
  return value ? value.slice(0, 10) : "unknown date";
}

function orDash(value: string | null | undefined): string {
  return value && value.trim() !== "" ? value : "—";
}

function runDate(runs: readonly CisRunRef[], runId: string | null): string | null {
  if (!runId) return null;
  return runs.find((run) => run.id === runId)?.finishedAt ?? null;
}

function percentText(compliant: number, inScope: number, percent: number | null): string {
  return percent === null ? `${compliant} of ${inScope}` : `${compliant} of ${inScope} (${percent}%)`;
}

function recordedBy(view: CisRecommendationView): string {
  return view.decision ? `${view.decision.updatedBy}, ${day(view.decision.updatedAt)}` : "—";
}

/** Automated evidence observed by the latest assessment for a recommendation. */
function automatedEvidence(view: CisRecommendationView): string {
  const all = view.current.findings;
  if (all.length === 0) return "";
  let relevant = all;
  if (view.status === "pass") {
    const passing = all.filter((finding) => finding.status.toLowerCase() === "pass");
    if (passing.length > 0) relevant = passing;
  } else if (view.status === "fail" || view.status === "partial") {
    const failing = all.filter((finding) => !["pass", "info"].includes(finding.status.toLowerCase()));
    if (failing.length > 0) relevant = failing;
  }
  return relevant
    .map((finding) => `${finding.setting ?? finding.checkId}: ${finding.currentValue ?? finding.status}`)
    .join("; ");
}

/** The short note or observed evidence beside a recommendation in the section tables. */
function note(view: CisRecommendationView): string {
  if (view.conflict) return view.conflict;
  if (view.decision && view.statusSource === "decision") {
    const reason = view.decision.justification.trim();
    return reason === "" ? CIS_DECISION_LABELS[view.decision.decision] : reason;
  }
  return automatedEvidence(view);
}

/** What the assessment found, for a recommendation that is still open. */
function openDetail(view: CisRecommendationView): string {
  if (view.decision?.decision === "not-implemented") {
    return orDash(view.decision.justification);
  }
  const failing = view.current.findings.filter((finding) => !["pass", "info"].includes(finding.status.toLowerCase()));
  if (failing.length === 0) {
    return view.status === "needs-answer" ? "No automated result. Needs to be checked by hand." : "—";
  }
  return failing
    .map((finding) => `${finding.setting ?? finding.checkId}: ${finding.currentValue ?? finding.status}`)
    .join("; ");
}

/** Formats the evidence source column for the Control evidence section. */
function evidenceSourceLabel(view: CisRecommendationView, runs: readonly CisRunRef[]): string {
  const hasAuto = view.current.findings.length > 0;
  const hasManual = view.decision !== null;
  const latestFindingRunId = view.current.findings[0]?.runId ?? null;
  const autoDate = latestFindingRunId ? day(runDate(runs, latestFindingRunId)) : null;
  const autoPart = hasAuto ? `Automated${autoDate && autoDate !== "unknown date" ? ` (${autoDate})` : ""}` : null;
  const manualPart = hasManual ? `Manual (${view.decision!.updatedBy}, ${day(view.decision!.updatedAt)})` : null;
  if (autoPart && manualPart) return `${autoPart}; ${manualPart}`;
  return autoPart ?? manualPart ?? "No evidence";
}

/** Detailed observed evidence (automated check findings + manual proof) for the Control evidence section. */
function detailedEvidence(view: CisRecommendationView): string {
  const parts: string[] = [];
  const beforeByCheck = new Map<string, string>();
  for (const bf of view.beforeFindings ?? []) {
    if (bf.currentValue) {
      beforeByCheck.set(bf.checkId, bf.currentValue);
    }
  }
  for (const finding of view.current.findings) {
    const label = finding.setting ? `${finding.checkId} (${finding.setting})` : finding.checkId;
    const observed = finding.currentValue ?? finding.status;
    const baselineVal = beforeByCheck.get(finding.checkId);
    const delta = baselineVal && baselineVal !== finding.currentValue ? ` [baseline: ${baselineVal}]` : "";
    const provenance: string[] = [];
    if (finding.evidence?.source) provenance.push(`source: ${finding.evidence.source}`);
    if (finding.evidence?.collectionMethod) provenance.push(`method: ${finding.evidence.collectionMethod}`);
    if (finding.collectedAt) provenance.push(`collected: ${finding.collectedAt.slice(0, 19).replace("T", " ")} UTC`);
    if (finding.runId) provenance.push(`run: ${finding.runId}`);
    const meta = provenance.length > 0 ? ` (${provenance.join(" · ")})` : "";
    parts.push(`${label} [${finding.status}]: ${observed}${delta}${meta}`);
  }
  if (view.decision) {
    const decisionBits: string[] = [];
    if (view.decision.justification.trim() !== "") {
      decisionBits.push(view.decision.justification.trim());
    }
    if (view.decision.evidence.length > 0) {
      decisionBits.push(`Proof: ${view.decision.evidence.join(", ")}`);
    }
    if (decisionBits.length > 0) {
      parts.push(`${CIS_DECISION_LABELS[view.decision.decision]}: ${decisionBits.join(" — ")}`);
    }
  }
  return parts.length > 0 ? parts.join("\n") : "No automated reading or manual evidence recorded.";
}

/** Expected / recommended target values across mapped checks for the Control evidence section. */
function recommendedTargets(view: CisRecommendationView): string {
  const values = view.current.findings
    .map((finding) => {
      if (!finding.recommendedValue || finding.recommendedValue.trim() === "") return null;
      return view.current.findings.length > 1
        ? `${finding.checkId}: ${finding.recommendedValue}`
        : finding.recommendedValue;
    })
    .filter((value): value is string => value !== null);
  return values.length > 0 ? Array.from(new Set(values)).join("\n") : "—";
}

export function cisReportTitle(view: CisWorksheetView): string {
  return `CIS Microsoft 365 Benchmark Report — ${view.tenantName ?? view.tenantId}`;
}

export function buildCisReportBlocks(view: CisWorksheetView): ReportBlock[] {
  const blocks: ReportBlock[] = [];
  const { summary } = view;
  const baselineDate = runDate(view.runs, view.baselineRunId);
  const latestDate = runDate(view.runs, view.latestRunId);

  blocks.push({
    kind: "title",
    text: "CIS Microsoft 365 Benchmark Report",
    subtitle: [
      view.tenantName ?? view.tenantId,
      view.benchmarkLabel,
      `Report date: ${day(view.generatedAt)}`,
      ...(view.baselineRunId ? [`Baseline assessment: ${day(baselineDate)}`] : []),
      ...(view.latestRunId ? [`Latest assessment: ${day(latestDate)}`] : []),
    ],
  });

  blocks.push({ kind: "heading", level: 1, text: "Summary" });
  if (!view.latestRunId) {
    blocks.push({
      kind: "paragraph",
      tone: "notice",
      text: "This tenant has no finished assessment yet. Every recommendation below is waiting for a result.",
    });
  }
  blocks.push({
    kind: "paragraph",
    text:
      `${summary.inScope} of the benchmark's ${summary.total} recommendations apply to this tenant. ` +
      `${percentText(summary.compliant, summary.inScope, summary.compliantPercent)} are in place.` +
      (summary.before && view.baselineRunId !== view.latestRunId
        ? ` At the baseline assessment ${percentText(summary.before.compliant, summary.before.inScope, summary.before.compliantPercent)} were in place; ${summary.improved} have been brought into place since.`
        : ""),
  });
  const before = summary.before;
  const row = (label: string, beforeValue: string, nowValue: string): readonly string[] =>
    before ? [label, beforeValue, nowValue] : [label, nowValue];
  blocks.push({
    kind: "table",
    header: before ? ["", "Baseline", "Now"] : ["", "Now"],
    rows: [
      row("Recommendations that apply", String(before?.inScope ?? ""), String(summary.inScope)),
      row(
        "In place",
        before ? percentText(before.compliant, before.inScope, before.compliantPercent) : "",
        percentText(summary.compliant, summary.inScope, summary.compliantPercent),
      ),
      row("  of which checked by hand", "—", String(summary.byStatus.attested)),
      row("Not in place", String(before?.byOutcome.fail ?? ""), String(summary.byStatus.fail)),
      row("Partly in place", String(before?.byOutcome.partial ?? ""), String(summary.byStatus.partial)),
      row(
        "Waiting for an answer",
        String((before?.byOutcome.review ?? 0) + (before?.byOutcome["not-assessed"] ?? 0)),
        String(summary.byStatus["needs-answer"]),
      ),
      row("Accepted risk", "—", String(summary.byStatus["accepted-risk"])),
      row("Not applicable", String(before?.byOutcome["not-applicable"] ?? ""), String(summary.byStatus["not-applicable"])),
      row("Not licensed", String(before?.byOutcome["not-licensed"] ?? ""), String(summary.byStatus["not-licensed"])),
    ],
  });

  blocks.push({ kind: "heading", level: 2, text: "How to read the results" });
  blocks.push({
    kind: "list",
    items: [
      "Pass: the assessment read the setting from the tenant and it meets the recommendation.",
      "Attested: the setting cannot be read automatically, or the assessment could not decide; a person checked it and recorded the result.",
      "Fail and Partial: the recommendation is not in place, or only some of its settings are.",
      "Accepted risk: the organisation chose not to implement the recommendation. The reason is recorded in this report.",
      "Not applicable: the recommendation does not apply to this tenant. The reason is recorded in this report.",
      "Not licensed: the control needs a licence this tenant does not hold.",
      "Needs an answer: there is no result yet, automatic or by hand.",
      "The Baseline column is the automatic result only; decisions recorded by a person apply to Now.",
    ],
  });

  const conflicts = view.recommendations.filter((item) => item.conflict);
  if (conflicts.length > 0) {
    blocks.push({ kind: "heading", level: 2, text: "Decisions to look at again" });
    blocks.push({
      kind: "paragraph",
      tone: "notice",
      text: "For these recommendations the recorded decision and the latest assessment disagree. The report shows the recorded decision.",
    });
    blocks.push({
      kind: "table",
      header: ["ID", "Recommendation", "What disagrees"],
      rows: conflicts.map((item) => [item.recommendation.id, item.recommendation.title, item.conflict ?? ""]),
    });
  }

  blocks.push({ kind: "pageBreak" });
  blocks.push({ kind: "heading", level: 1, text: "Results by section" });
  const sections = [...new Set(view.recommendations.map((item) => item.recommendation.section))];
  for (const section of sections) {
    const items = view.recommendations.filter((item) => item.recommendation.section === section);
    blocks.push({ kind: "heading", level: 2, text: `${section}. ${CIS_SECTIONS[section] ?? "Other"}` });
    blocks.push({
      kind: "table",
      header: ["ID", "Recommendation", "Level", "Baseline", "Now", "Evidence / Note"],
      rows: items.map((item) => [
        item.recommendation.id,
        item.recommendation.title,
        `L${item.recommendation.level}`,
        item.before === null ? "—" : CIS_OUTCOME_LABELS[item.before],
        CIS_STATUS_LABELS[item.status],
        note(item),
      ]),
    });
  }

  const byStatus = (status: CisRecommendationView["status"]): CisRecommendationView[] =>
    view.recommendations.filter((item) => item.status === status);

  const open = view.recommendations.filter((item) => ["fail", "partial", "needs-answer"].includes(item.status));
  blocks.push({ kind: "pageBreak" });
  blocks.push({ kind: "heading", level: 1, text: "Still open" });
  if (open.length === 0) {
    blocks.push({ kind: "paragraph", text: "Nothing is open: every recommendation that applies is in place or has a recorded decision." });
  } else {
    blocks.push({
      kind: "table",
      header: ["ID", "Recommendation", "Status", "What was found"],
      rows: open.map((item) => [item.recommendation.id, item.recommendation.title, CIS_STATUS_LABELS[item.status], openDetail(item)]),
    });
  }

  const acceptedRisk = byStatus("accepted-risk");
  blocks.push({ kind: "heading", level: 1, text: "Accepted risks" });
  if (acceptedRisk.length === 0) {
    blocks.push({ kind: "paragraph", text: "No recommendation is recorded as an accepted risk." });
  } else {
    blocks.push({
      kind: "table",
      header: ["ID", "Recommendation", "Reason", "Owner", "Review by", "Recorded by"],
      rows: acceptedRisk.map((item) => [
        item.recommendation.id,
        item.recommendation.title,
        orDash(item.decision?.justification),
        orDash(item.decision?.owner),
        orDash(item.decision?.reviewDate),
        recordedBy(item),
      ]),
    });
  }

  const attested = byStatus("attested");
  blocks.push({ kind: "heading", level: 1, text: "Checked by hand" });
  if (attested.length === 0) {
    blocks.push({ kind: "paragraph", text: "No recommendation relies on a check made by hand." });
  } else {
    blocks.push({
      kind: "table",
      header: ["ID", "Recommendation", "What was checked", "Evidence", "Recorded by"],
      rows: attested.map((item) => [
        item.recommendation.id,
        item.recommendation.title,
        orDash(item.decision?.justification),
        item.decision && item.decision.evidence.length > 0 ? item.decision.evidence.join("; ") : "—",
        recordedBy(item),
      ]),
    });
  }

  const notApplicable = byStatus("not-applicable");
  blocks.push({ kind: "heading", level: 1, text: "Not applicable" });
  if (notApplicable.length === 0) {
    blocks.push({ kind: "paragraph", text: "Every recommendation applies to this tenant or is covered above." });
  } else {
    blocks.push({
      kind: "table",
      header: ["ID", "Recommendation", "Reason", "Recorded by"],
      rows: notApplicable.map((item) => [
        item.recommendation.id,
        item.recommendation.title,
        item.decision ? orDash(item.decision.justification) : "The assessment found that the control does not apply.",
        recordedBy(item),
      ]),
    });
  }

  const notLicensed = byStatus("not-licensed");
  blocks.push({ kind: "heading", level: 1, text: "Not licensed" });
  if (notLicensed.length === 0) {
    blocks.push({ kind: "paragraph", text: "The tenant holds the licences every recommendation needs." });
  } else {
    blocks.push({
      kind: "paragraph",
      text: "These recommendations need a licence the tenant does not hold. They are left out of the totals above.",
    });
    blocks.push({
      kind: "table",
      header: ["ID", "Recommendation", "Written for"],
      rows: notLicensed.map((item) => [item.recommendation.id, item.recommendation.title, item.recommendation.profiles.join(", ")]),
    });
  }

  blocks.push({ kind: "pageBreak" });
  blocks.push({ kind: "heading", level: 1, text: "Control evidence" });
  blocks.push({
    kind: "paragraph",
    text: "Current observed evidence and expected target values for every recommendation, supporting whether each control is valid, failing, accepted, or verified by hand.",
  });
  for (const section of sections) {
    const items = view.recommendations.filter((item) => item.recommendation.section === section);
    blocks.push({ kind: "heading", level: 2, text: `${section}. ${CIS_SECTIONS[section] ?? "Other"}` });
    blocks.push({
      kind: "table",
      header: ["Control", "Status & source", "Current evidence", "Recommended target"],
      rows: items.map((item) => [
        `${item.recommendation.id}\n${item.recommendation.title}`,
        `${CIS_STATUS_LABELS[item.status]}\n${evidenceSourceLabel(item, view.runs)}`,
        detailedEvidence(item),
        recommendedTargets(item),
      ]),
    });
  }

  return blocks;
}

function csvCell(value: string): string {
  // A cell that starts with a formula character is text, not a formula, in a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export const CIS_CSV_HEADER = [
  "Recommendation",
  "Title",
  "Section",
  "Level",
  "Licence",
  "Baseline",
  "Status",
  "Automated result",
  "Decision",
  "Justification",
  "Evidence",
  "Owner",
  "Review by",
  "Recorded by",
  "Recorded at",
  "Note",
  "Checks",
] as const;

/** One row per recommendation, for a spreadsheet. */
export function renderCisCsv(view: CisWorksheetView): string {
  const rows = view.recommendations.map((item) => [
    item.recommendation.id,
    item.recommendation.title,
    `${item.recommendation.section}. ${CIS_SECTIONS[item.recommendation.section] ?? "Other"}`,
    `L${item.recommendation.level}`,
    item.recommendation.licence,
    item.before === null ? "" : CIS_OUTCOME_LABELS[item.before],
    CIS_STATUS_LABELS[item.status],
    CIS_OUTCOME_LABELS[item.current.outcome],
    item.decision ? CIS_DECISION_LABELS[item.decision.decision] : "",
    item.decision?.justification ?? "",
    item.decision && item.decision.evidence.length > 0 ? item.decision.evidence.join("; ") : automatedEvidence(item),
    item.decision?.owner ?? "",
    item.decision?.reviewDate ?? "",
    item.decision?.updatedBy ?? "",
    item.decision?.updatedAt ?? "",
    item.conflict ?? "",
    item.recommendation.checkIds.join("; "),
  ]);
  // The byte order mark makes Excel read the file as UTF-8.
  return `﻿${[CIS_CSV_HEADER, ...rows].map((row) => row.map((cell) => csvCell(cell)).join(",")).join("\r\n")}\r\n`;
}

/** Structured JSON evidence pack for auditors covering every CIS control. */
export function buildCisEvidenceBundle(view: CisWorksheetView): Record<string, unknown> {
  const runById = new Map(view.runs.map((run) => [run.id, run]));
  return {
    schemaVersion: "1.0",
    benchmark: view.benchmark,
    benchmarkLabel: view.benchmarkLabel,
    tenantId: view.tenantId,
    tenantName: view.tenantName,
    generatedAt: view.generatedAt,
    baselineRunId: view.baselineRunId,
    latestRunId: view.latestRunId,
    runs: view.runs,
    summary: view.summary,
    controls: view.recommendations.map((item) => {
      const beforeByCheck = new Map((item.beforeFindings ?? []).map((bf) => [bf.checkId, bf]));
      return {
        id: item.recommendation.id,
        title: item.recommendation.title,
        section: item.recommendation.section,
        sectionTitle: CIS_SECTIONS[item.recommendation.section] ?? "Other",
        level: item.recommendation.level,
        licence: item.recommendation.licence,
        profiles: item.recommendation.profiles,
        status: item.status,
        statusLabel: CIS_STATUS_LABELS[item.status],
        statusSource: item.statusSource,
        beforeOutcome: item.before,
        conflict: item.conflict,
        automatedEvidence: item.current.findings.map((finding) => {
          const bf = beforeByCheck.get(finding.checkId);
          const runRef = runById.get(finding.runId);
          return {
            checkId: finding.checkId,
            setting: finding.setting,
            status: finding.status,
            currentValue: finding.currentValue,
            recommendedValue: finding.recommendedValue ?? null,
            baselineStatus: bf?.status ?? null,
            baselineValue: bf?.currentValue ?? null,
            collector: finding.collector ?? null,
            category: finding.category ?? null,
            runId: finding.runId,
            collectedAt: finding.collectedAt ?? finding.evidence?.timestamp ?? runRef?.finishedAt ?? null,
            evidence: finding.evidence ?? null,
          };
        }),
        manualEvidence: item.decision
          ? {
              decision: item.decision.decision,
              decisionLabel: CIS_DECISION_LABELS[item.decision.decision],
              justification: item.decision.justification,
              evidence: item.decision.evidence,
              owner: item.decision.owner,
              reviewDate: item.decision.reviewDate,
              updatedBy: item.decision.updatedBy,
              updatedAt: item.decision.updatedAt,
            }
          : null,
      };
    }),
  };
}

/** Pretty-printed JSON representation of the CIS control evidence pack. */
export function renderCisEvidenceJson(view: CisWorksheetView): string {
  return `${JSON.stringify(buildCisEvidenceBundle(view), null, 2)}\n`;
}
