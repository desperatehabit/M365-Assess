// Merges the assessment's results and the recorded decisions into one status per
// CIS recommendation (the worksheet view, T-0990).
//
// The assessment answers first. A recorded decision is for what the assessment
// cannot settle: a control with no API, a control the customer chose not to
// implement, a control that does not apply. Where both exist the decision sets
// the status, because the person recording it has seen the automated evidence,
// and the worksheet says so when the two disagree instead of hiding either.
//
// Current results are the newest result each check has across the tenant's runs,
// not one run's results: a run of one section after a fix must not blank the
// rest of the worksheet.
import {
  CIS_BENCHMARK,
  CIS_BENCHMARK_LABEL,
  CIS_OUTCOMES,
  CIS_STATUSES,
  cisCollectorToRunSection,
  type CisAutomatedOutcome,
  type CisCheckContext,
  type CisDecisionRecord,
  type CisFinding,
  type CisFindingEvidence,
  type CisRecommendation,
  type CisRecommendationView,
  type CisRunRef,
  type CisStatus,
  type CisStatusSource,
  type CisSummary,
  type CisWorksheetView,
} from "@m365-assess/contracts/cis";

export interface CisFindingInput {
  readonly checkId: string;
  readonly status: string;
  readonly controlName: string | null;
  readonly currentValue: string | null;
  readonly recommendedValue?: string | null;
  readonly collector?: string | null;
  readonly severity?: string | null;
  readonly category?: string | null;
  readonly remediationMode?: string | null;
  readonly evidence?: Record<string, unknown> | null;
}

/** One finished run with its findings. */
export interface CisRunFindings {
  readonly run: CisRunRef;
  readonly findings: readonly CisFindingInput[];
}

export interface BuildCisWorksheetInput {
  readonly tenantId: string;
  readonly tenantName: string | null;
  readonly catalog: readonly CisRecommendation[];
  /** Finished runs, newest first: the choices for the baseline. */
  readonly runs: readonly CisRunRef[];
  /**
   * Runs to read current results from, newest first. A check's current result is
   * taken from the first of these that has one.
   */
  readonly current: readonly CisRunFindings[];
  /** The baseline run and its findings; null when the tenant has no finished run. */
  readonly baseline: CisRunFindings | null;
  readonly baselineIsDefault: boolean;
  readonly decisions: readonly CisDecisionRecord[];
  /** Optional check-level context (rationale, impact, disruption, what the fix changes). */
  readonly checkContext?: (checkId: string) => CisCheckContext | undefined;
  readonly now?: () => string;
}

/** Finding check ids are sub-numbered per emitted row ("CA-LEGACYAUTH-001.1"). */
export function baseCheckId(checkId: string): string {
  return checkId.replace(/\.\d+$/, "");
}

/** What a set of findings says about one recommendation. */
export function cisOutcome(findings: readonly { readonly status: string }[]): CisAutomatedOutcome {
  if (findings.length === 0) return "not-assessed";
  let pass = 0;
  let fail = 0;
  let review = 0;
  let notLicensed = 0;
  let notApplicable = 0;
  for (const finding of findings) {
    switch (finding.status.toLowerCase()) {
      case "pass":
        pass += 1;
        break;
      // A Warning is a setting short of the recommendation: not compliant.
      case "fail":
      case "warning":
        fail += 1;
        break;
      case "notlicensed":
        notLicensed += 1;
        break;
      case "notapplicable":
        notApplicable += 1;
        break;
      // Info says nothing either way about compliance.
      case "info":
        break;
      default:
        review += 1;
    }
  }
  if (fail > 0) return pass > 0 ? "partial" : "fail";
  // A check nobody could decide keeps the recommendation open even when another passes.
  if (review > 0) return "review";
  if (pass > 0) return "pass";
  if (notLicensed > 0) return "not-licensed";
  if (notApplicable > 0) return "not-applicable";
  return "review";
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function extractFindingEvidence(raw: Record<string, unknown> | null | undefined): CisFindingEvidence | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const observedValue = nonEmptyString(raw["observedValue"]);
  const expectedValue = nonEmptyString(raw["expectedValue"]);
  const source = nonEmptyString(raw["evidenceSource"]) ?? nonEmptyString(raw["source"]);
  const timestamp = nonEmptyString(raw["evidenceTimestamp"]) ?? nonEmptyString(raw["timestamp"]);
  const collectionMethod = nonEmptyString(raw["collectionMethod"]);
  const permissionRequired = nonEmptyString(raw["permissionRequired"]);
  const confidence = typeof raw["confidence"] === "number" && Number.isFinite(raw["confidence"]) ? raw["confidence"] : undefined;
  const limitations = nonEmptyString(raw["limitations"]);
  const sourceFile = nonEmptyString(raw["sourceFile"]);
  const section = nonEmptyString(raw["section"]);
  const remediation = nonEmptyString(raw["remediation"]);
  const rawPayload = raw["raw"] !== undefined && raw["raw"] !== null ? raw["raw"] : undefined;

  const out: Record<string, unknown> = {};
  if (observedValue !== undefined) out["observedValue"] = observedValue;
  if (expectedValue !== undefined) out["expectedValue"] = expectedValue;
  if (source !== undefined) out["source"] = source;
  if (timestamp !== undefined) out["timestamp"] = timestamp;
  if (collectionMethod !== undefined) out["collectionMethod"] = collectionMethod;
  if (permissionRequired !== undefined) out["permissionRequired"] = permissionRequired;
  if (confidence !== undefined) out["confidence"] = confidence;
  if (limitations !== undefined) out["limitations"] = limitations;
  if (sourceFile !== undefined) out["sourceFile"] = sourceFile;
  if (section !== undefined) out["section"] = section;
  if (remediation !== undefined) out["remediation"] = remediation;
  if (rawPayload !== undefined) out["raw"] = rawPayload;
  return Object.keys(out).length > 0 ? (out as CisFindingEvidence) : undefined;
}

function groupByCheck(run: CisRunFindings): Map<string, CisFinding[]> {
  const byCheck = new Map<string, CisFinding[]>();
  for (const finding of run.findings) {
    const key = baseCheckId(finding.checkId);
    const list = byCheck.get(key) ?? [];
    const evidence = extractFindingEvidence(finding.evidence);
    const collectedAt = evidence?.timestamp ?? run.run.finishedAt ?? null;
    list.push({
      checkId: finding.checkId,
      status: finding.status,
      setting: finding.controlName,
      currentValue: finding.currentValue,
      ...(finding.recommendedValue !== undefined ? { recommendedValue: finding.recommendedValue } : {}),
      ...(finding.collector !== undefined ? { collector: finding.collector } : {}),
      ...(finding.severity !== undefined ? { severity: finding.severity } : {}),
      ...(finding.category !== undefined ? { category: finding.category } : {}),
      ...(finding.remediationMode !== undefined ? { remediationMode: finding.remediationMode } : {}),
      runId: run.run.id,
      ...(collectedAt ? { collectedAt } : {}),
      ...(evidence ? { evidence } : {}),
    });
    byCheck.set(key, list);
  }
  return byCheck;
}

/** For each check, its findings from the newest run that has any. */
export function latestFindingsByCheck(runs: readonly CisRunFindings[]): Map<string, CisFinding[]> {
  const latest = new Map<string, CisFinding[]>();
  for (const run of runs) {
    for (const [checkId, findings] of groupByCheck(run)) {
      if (!latest.has(checkId)) latest.set(checkId, findings);
    }
  }
  return latest;
}

const STATUS_FROM_OUTCOME: Readonly<Record<CisAutomatedOutcome, CisStatus>> = {
  pass: "pass",
  fail: "fail",
  partial: "partial",
  review: "needs-answer",
  "not-licensed": "not-licensed",
  "not-applicable": "not-applicable",
  "not-assessed": "needs-answer",
};

interface Resolved {
  readonly status: CisStatus;
  readonly statusSource: CisStatusSource;
  readonly conflict: string | null;
}

/** The status a recommendation has, given the assessment's outcome and any decision. */
export function resolveCisStatus(outcome: CisAutomatedOutcome, decision: CisDecisionRecord | null): Resolved {
  if (!decision) {
    const status = STATUS_FROM_OUTCOME[outcome];
    return { status, statusSource: status === "needs-answer" ? "none" : "automated", conflict: null };
  }
  switch (decision.decision) {
    case "implemented":
      if (outcome === "pass") return { status: "pass", statusSource: "automated", conflict: null };
      return {
        status: "attested",
        statusSource: "decision",
        conflict:
          outcome === "fail" || outcome === "partial"
            ? "Recorded as implemented, but the latest assessment does not pass."
            : null,
      };
    case "not-implemented":
      return {
        status: "fail",
        statusSource: "decision",
        conflict: outcome === "pass" ? "Recorded as not implemented, but the latest assessment passes." : null,
      };
    case "accepted-risk":
      return {
        status: "accepted-risk",
        statusSource: "decision",
        conflict: outcome === "pass" ? "Recorded as an accepted risk, but the latest assessment passes." : null,
      };
    case "not-applicable":
      return { status: "not-applicable", statusSource: "decision", conflict: null };
  }
}

function percent(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.round((part / whole) * 100);
}

const COMPLIANT: ReadonlySet<CisStatus> = new Set<CisStatus>(["pass", "attested"]);
const OUT_OF_SCOPE: ReadonlySet<CisStatus> = new Set<CisStatus>(["not-licensed", "not-applicable"]);

export function summarizeCis(views: readonly CisRecommendationView[], hasBaseline: boolean): CisSummary {
  const byStatus = Object.fromEntries(CIS_STATUSES.map((status) => [status, 0])) as Record<CisStatus, number>;
  const byOutcome = Object.fromEntries(CIS_OUTCOMES.map((outcome) => [outcome, 0])) as Record<CisAutomatedOutcome, number>;
  let conflicts = 0;
  let improved = 0;
  for (const view of views) {
    byStatus[view.status] += 1;
    if (view.conflict) conflicts += 1;
    if (view.before !== null) {
      byOutcome[view.before] += 1;
      if (view.before !== "pass" && COMPLIANT.has(view.status)) improved += 1;
    }
  }
  const inScope = views.filter((view) => !OUT_OF_SCOPE.has(view.status)).length;
  const compliant = byStatus.pass + byStatus.attested;
  const beforeInScope = views.length - byOutcome["not-licensed"] - byOutcome["not-applicable"];
  return {
    total: views.length,
    byStatus,
    inScope,
    compliant,
    compliantPercent: percent(compliant, inScope),
    conflicts,
    before: hasBaseline
      ? {
          byOutcome,
          inScope: beforeInScope,
          compliant: byOutcome.pass,
          compliantPercent: percent(byOutcome.pass, beforeInScope),
        }
      : null,
    improved: hasBaseline ? improved : 0,
  };
}

export function buildCisWorksheet(input: BuildCisWorksheetInput): CisWorksheetView {
  const current = latestFindingsByCheck(input.current);
  const baseline = input.baseline ? groupByCheck(input.baseline) : null;
  const decisions = new Map(input.decisions.map((decision) => [decision.recommendationId, decision]));

  const recommendations = input.catalog.map((recommendation): CisRecommendationView => {
    const findings = recommendation.checkIds.flatMap((checkId) => current.get(checkId) ?? []);
    const outcome = cisOutcome(findings);
    const decision = decisions.get(recommendation.id) ?? null;
    const beforeFindings = baseline
      ? recommendation.checkIds.flatMap((checkId) => baseline.get(checkId) ?? [])
      : [];
    const before = baseline ? cisOutcome(beforeFindings) : null;
    const checkContexts: CisCheckContext[] = [];
    const sectionSet = new Set<string>();
    for (const checkId of recommendation.checkIds) {
      const ctx = input.checkContext?.(checkId);
      if (ctx) checkContexts.push(ctx);
      const findingCollector = findings.find((f) => baseCheckId(f.checkId) === checkId)?.collector ?? null;
      const mapped =
        (ctx?.collector ? cisCollectorToRunSection(ctx.collector, null) : null) ??
        (findingCollector ? cisCollectorToRunSection(findingCollector, null) : null) ??
        cisCollectorToRunSection(null, checkId);
      if (mapped) sectionSet.add(mapped);
    }
    return {
      recommendation,
      before,
      ...(baseline ? { beforeFindings } : {}),
      current: { outcome, findings },
      ...(checkContexts.length > 0 ? { checkContexts } : {}),
      ...(sectionSet.size > 0 ? { assessmentSections: [...sectionSet].sort() } : {}),
      decision,
      ...resolveCisStatus(outcome, decision),
    };
  });

  return {
    tenantId: input.tenantId,
    tenantName: input.tenantName,
    benchmark: CIS_BENCHMARK,
    benchmarkLabel: CIS_BENCHMARK_LABEL,
    baselineRunId: input.baseline?.run.id ?? null,
    baselineIsDefault: input.baselineIsDefault,
    runs: input.runs,
    latestRunId: input.current[0]?.run.id ?? null,
    recommendations,
    summary: summarizeCis(recommendations, baseline !== null),
    generatedAt: (input.now ?? (() => new Date().toISOString()))(),
  };
}
