// CIS Microsoft 365 Foundations Benchmark worksheet contracts (T-0990).
//
// For each recommendation the portal merges two sources into one status:
//
//   1. automated evidence: M365-Assess findings mapped to the recommendation
//      through the module registry (controls/registry.json, framework key
//      "cis-m365-v6"), read from the tenant's runs, and
//   2. the recorded decision: what a person decided where the assessment cannot
//      answer or where the customer chose not to implement (attested by hand,
//      not implemented, accepted risk, not applicable), with the reason.
//
// The worksheet also shows the result at a baseline run, so the report can say
// what changed. The shape is shared by the BFF (storage, merge, report) and the
// web worksheet, so the status vocabulary cannot drift.

export const CIS_BENCHMARK = "cis-m365-v6";
export const CIS_BENCHMARK_LABEL = "CIS Microsoft 365 Foundations Benchmark v6.0.1";

/** Benchmark sections, by the first number of a recommendation id. */
export const CIS_SECTIONS: Readonly<Record<string, string>> = Object.freeze({
  "1": "Microsoft 365 admin center",
  "2": "Microsoft 365 Defender",
  "3": "Microsoft Purview",
  "4": "Microsoft Intune admin center",
  "5": "Microsoft Entra admin center",
  "6": "Exchange admin center",
  "7": "SharePoint admin center",
  "8": "Microsoft Teams admin center",
  "9": "Microsoft Fabric",
});

/** What a person can record for a recommendation. */
export const CIS_DECISIONS = ["implemented", "not-implemented", "accepted-risk", "not-applicable"] as const;
export type CisDecision = (typeof CIS_DECISIONS)[number];

export const CIS_DECISION_LABELS: Readonly<Record<CisDecision, string>> = Object.freeze({
  implemented: "Implemented (checked by hand)",
  "not-implemented": "Not implemented",
  "accepted-risk": "Accepted risk",
  "not-applicable": "Not applicable",
});

/** Decisions that are only meaningful with the reason written down. */
export const CIS_DECISIONS_NEEDING_JUSTIFICATION: readonly CisDecision[] = ["accepted-risk", "not-applicable"];

export function isCisDecision(value: unknown): value is CisDecision {
  return typeof value === "string" && (CIS_DECISIONS as readonly string[]).includes(value);
}

export function cisDecisionNeedsJustification(decision: CisDecision): boolean {
  return CIS_DECISIONS_NEEDING_JUSTIFICATION.includes(decision);
}

export interface CisRecommendation {
  /** Benchmark id, for example "7.2.10". */
  readonly id: string;
  readonly title: string;
  /** First number of the id; the key into CIS_SECTIONS. */
  readonly section: string;
  readonly level: 1 | 2;
  /** Lowest licence profile the recommendation is written for. */
  readonly licence: "E3" | "E5";
  readonly profiles: readonly string[];
  /** Registry checks that evidence the recommendation. */
  readonly checkIds: readonly string[];
}

export interface CisDecisionRecord {
  readonly tenantId: string;
  readonly recommendationId: string;
  readonly decision: CisDecision;
  /** Why: required for accepted risk and not applicable. */
  readonly justification: string;
  /** Where the proof is: a screenshot name, a ticket, a document. */
  readonly evidence: readonly string[];
  readonly owner: string | null;
  /** When the decision should be looked at again (YYYY-MM-DD). */
  readonly reviewDate: string | null;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

export type CisDecisionInput = Omit<CisDecisionRecord, "tenantId" | "recommendationId" | "updatedBy" | "updatedAt">;

/**
 * What the assessment says about a recommendation.
 *   pass          every mapped check passes
 *   fail          a mapped check fails or warns, and none passes
 *   partial       some mapped checks pass and some fail or warn
 *   review        the assessment ran but could not decide (needs a person)
 *   not-licensed  the tenant does not hold the licence the control needs
 *   not-applicable  the assessment found the control does not apply to the tenant
 *   not-assessed  no run has a result for it
 */
export type CisAutomatedOutcome =
  | "pass"
  | "fail"
  | "partial"
  | "review"
  | "not-licensed"
  | "not-applicable"
  | "not-assessed";

export const CIS_OUTCOMES: readonly CisAutomatedOutcome[] = [
  "pass",
  "fail",
  "partial",
  "review",
  "not-licensed",
  "not-applicable",
  "not-assessed",
];

/** Structured provenance and raw snapshot captured for one assessment finding. */
export interface CisFindingEvidence {
  readonly observedValue?: string | null;
  readonly expectedValue?: string | null;
  readonly source?: string | null;
  readonly timestamp?: string | null;
  readonly collectionMethod?: string | null;
  readonly permissionRequired?: string | null;
  readonly confidence?: number | null;
  readonly limitations?: string | null;
  readonly sourceFile?: string | null;
  readonly section?: string | null;
  readonly remediation?: string | null;
  readonly raw?: unknown;
}

export interface CisFinding {
  readonly checkId: string;
  readonly status: string;
  readonly setting: string | null;
  readonly currentValue: string | null;
  readonly recommendedValue?: string | null;
  readonly collector?: string | null;
  readonly severity?: string | null;
  readonly category?: string | null;
  readonly remediationMode?: string | null;
  /** The run this result was read from. */
  readonly runId: string;
  /** UTC ISO-8601 timestamp when this finding was collected (evidenceTimestamp or run finishedAt). */
  readonly collectedAt?: string | null;
  /** Structured provenance, API/cmdlet source, and raw snapshot when captured. */
  readonly evidence?: CisFindingEvidence | null;
}

/** Control and remediation context for one mapped check (rationale, impact, what the fix changes). */
export interface CisCheckContext {
  readonly checkId: string;
  readonly name: string;
  readonly collector: string | null;
  readonly severity: string | null;
  readonly rationale: string | null;
  readonly impact: string | null;
  readonly disruptionRisk: boolean;
  readonly disruptionNote: string | null;
  readonly remediationSummary: string | null;
}

const COLLECTOR_TO_RUN_SECTION: Readonly<Record<string, string>> = Object.freeze({
  Entra: "Identity",
  CAEvaluator: "Identity",
  Identity: "Identity",
  ExchangeOnline: "Email",
  DNS: "Email",
  Email: "Email",
  Defender: "Security",
  Compliance: "Security",
  StrykerReadiness: "Security",
  CriticalExposure: "Security",
  Security: "Security",
  Intune: "Intune",
  SharePoint: "Collaboration",
  Teams: "Collaboration",
  Forms: "Collaboration",
  Collaboration: "Collaboration",
  PowerBI: "PowerBI",
});

const PREFIX_TO_RUN_SECTION: Readonly<Record<string, string>> = Object.freeze({
  ENTRA: "Identity",
  CA: "Identity",
  EXO: "Email",
  DNS: "Email",
  DEFENDER: "Security",
  COMPLIANCE: "Security",
  PURVIEW: "Security",
  STRYKER: "Security",
  INTUNE: "Intune",
  SPO: "Collaboration",
  OD: "Collaboration",
  TEAMS: "Collaboration",
  FORMS: "Collaboration",
  POWERBI: "PowerBI",
  PBI: "PowerBI",
});

/** Maps a check's collector (or check-id prefix) to the M365-Assess run section that re-collects it. */
export function cisCollectorToRunSection(collector?: string | null, checkId?: string | null): string | null {
  if (collector && COLLECTOR_TO_RUN_SECTION[collector]) {
    return COLLECTOR_TO_RUN_SECTION[collector]!;
  }
  if (checkId) {
    const prefix = checkId.split(/[-_.]/)[0]?.toUpperCase() ?? "";
    if (PREFIX_TO_RUN_SECTION[prefix]) {
      return PREFIX_TO_RUN_SECTION[prefix]!;
    }
  }
  return null;
}

export interface CisEvidence {
  readonly outcome: CisAutomatedOutcome;
  readonly findings: readonly CisFinding[];
}

/**
 * The one status a recommendation has on the worksheet.
 *   pass            the assessment passes
 *   attested        a person checked it by hand and recorded that it is in place
 *   fail / partial  not in place, or only partly
 *   accepted-risk   the customer chose not to implement it, with the reason recorded
 *   not-applicable  it does not apply to this tenant, with the reason recorded
 *   not-licensed    the tenant does not hold the licence it needs
 *   needs-answer    neither the assessment nor a person has answered yet
 */
export const CIS_STATUSES = [
  "pass",
  "attested",
  "fail",
  "partial",
  "accepted-risk",
  "not-applicable",
  "not-licensed",
  "needs-answer",
] as const;
export type CisStatus = (typeof CIS_STATUSES)[number];

export const CIS_STATUS_LABELS: Readonly<Record<CisStatus, string>> = Object.freeze({
  pass: "Pass",
  attested: "Attested",
  fail: "Fail",
  partial: "Partial",
  "accepted-risk": "Accepted risk",
  "not-applicable": "Not applicable",
  "not-licensed": "Not licensed",
  "needs-answer": "Needs an answer",
});

export const CIS_OUTCOME_LABELS: Readonly<Record<CisAutomatedOutcome, string>> = Object.freeze({
  pass: "Pass",
  fail: "Fail",
  partial: "Partial",
  review: "Needs review",
  "not-licensed": "Not licensed",
  "not-applicable": "Not applicable",
  "not-assessed": "Not assessed",
});

export type CisStatusSource = "automated" | "decision" | "none";

/** One recommendation as the worksheet and the report show it. */
export interface CisRecommendationView {
  readonly recommendation: CisRecommendation;
  /** The assessment's result at the baseline run; null when there is no baseline. */
  readonly before: CisAutomatedOutcome | null;
  /** Findings from the baseline run for this recommendation, for before -> current diffs. */
  readonly beforeFindings?: readonly CisFinding[];
  /** The latest result the tenant's runs hold for each mapped check. */
  readonly current: CisEvidence;
  /** Control rationale, impact, disruption risk, and remediation summary per mapped check. */
  readonly checkContexts?: readonly CisCheckContext[];
  /** Assessment run sections that re-collect this recommendation's checks. */
  readonly assessmentSections?: readonly string[];
  readonly decision: CisDecisionRecord | null;
  readonly status: CisStatus;
  readonly statusSource: CisStatusSource;
  /** The recorded decision and the latest assessment disagree; null when they do not. */
  readonly conflict: string | null;
}

export interface CisRunRef {
  readonly id: string;
  readonly finishedAt: string | null;
  readonly sections: readonly string[];
}

export interface CisSummary {
  readonly total: number;
  readonly byStatus: Readonly<Record<CisStatus, number>>;
  /** Recommendations that apply: total less not licensed and not applicable. */
  readonly inScope: number;
  /** Pass plus attested. */
  readonly compliant: number;
  /** Compliant as a whole percentage of in scope; null when nothing is in scope. */
  readonly compliantPercent: number | null;
  readonly conflicts: number;
  /** The assessment's results at the baseline run; null when there is no baseline. */
  readonly before: {
    readonly byOutcome: Readonly<Record<CisAutomatedOutcome, number>>;
    readonly inScope: number;
    readonly compliant: number;
    readonly compliantPercent: number | null;
  } | null;
  /** Not compliant at the baseline, compliant now. */
  readonly improved: number;
}

export interface CisWorksheetView {
  readonly tenantId: string;
  readonly tenantName: string | null;
  readonly benchmark: string;
  readonly benchmarkLabel: string;
  /** The run compared against; null when the tenant has no finished run. */
  readonly baselineRunId: string | null;
  /** True when no baseline was chosen and the oldest finished run is used. */
  readonly baselineIsDefault: boolean;
  /** Finished runs, newest first: the choices for the baseline. */
  readonly runs: readonly CisRunRef[];
  /** The newest run the current results were read from. */
  readonly latestRunId: string | null;
  readonly recommendations: readonly CisRecommendationView[];
  readonly summary: CisSummary;
  readonly generatedAt: string;
}

/** Orders benchmark ids number by number, so "5.1.10" follows "5.1.9". */
export function compareCisIds(a: string, b: string): number {
  const left = a.split(".");
  const right = b.split(".");
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const l = Number(left[index] ?? -1);
    const r = Number(right[index] ?? -1);
    if (Number.isNaN(l) || Number.isNaN(r)) {
      const text = (left[index] ?? "").localeCompare(right[index] ?? "");
      if (text !== 0) return text;
      continue;
    }
    if (l !== r) return l - r;
  }
  return 0;
}
