// Merges automated findings, the customer questionnaire, and inheritance hints
// into one status per practice (the SSP view).
//
// Precedence: a recorded answer always wins, because the consultant has seen
// the automated evidence and the customer's context. Without one, the automated
// outcome sets the status: all mapped findings passing is "implemented", any
// failure with no pass is "not-implemented", and a mix (or a Warning) is
// "partially-implemented". Review-only or missing results stay "not-assessed",
// which the questionnaire surfaces as needing an answer.
import {
  cisCollectorToRunSection,
  type CisCheckContext,
  type CisFindingEvidence,
  type CisRunRef,
} from "@m365-assess/contracts/cis";
import {
  SSP_IMPLEMENTATION_STATUSES,
  computeSprsScore,
  SSP_PRACTICES,
  type SspAutomatedEvidence,
  type SspAutomatedFinding,
  type SspAutomatedOutcome,
  type SspDocumentView,
  type SspImplementationStatus,
  type SspPractice,
  type SspPracticeResponse,
  type SspPracticeView,
  type SspSummary,
  type SspSystemProfile,
} from "@m365-assess/contracts/ssp";

export interface SspFindingInput {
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

/** One finished run with its findings (newest first when passed as `current`). */
export interface SspRunFindings {
  readonly run: CisRunRef;
  readonly findings: readonly SspFindingInput[];
}

export interface BuildSspViewInput {
  readonly tenantId: string;
  readonly tenantName?: string | null;
  readonly practiceChecks: ReadonlyMap<string, readonly string[]>;
  readonly findings: readonly SspFindingInput[];
  readonly runId: string | null;
  /** Optional multi-run findings (newest first). When set, each check takes its newest result across runs. */
  readonly current?: readonly SspRunFindings[];
  /** Finished runs (newest first) for provenance and detail drawer context. */
  readonly runs?: readonly CisRunRef[];
  readonly responses: readonly SspPracticeResponse[];
  readonly profile: SspSystemProfile | null;
  /** Optional check-level context (rationale, impact, disruption, what the fix changes). */
  readonly checkContext?: (checkId: string) => CisCheckContext | undefined;
  readonly now?: () => string;
  readonly practices?: readonly SspPractice[];
}

/** Finding check ids are sub-numbered per emitted row ("CA-LEGACYAUTH-001.1"). */
export function baseCheckId(checkId: string): string {
  return checkId.replace(/\.\d+$/, "");
}

export function automatedOutcome(
  checkIds: readonly string[],
  findings: readonly SspAutomatedFinding[],
): SspAutomatedOutcome {
  if (checkIds.length === 0) return "none";
  if (findings.length === 0) return "not-assessed";
  let pass = 0;
  let fail = 0;
  let warning = 0;
  let review = 0;
  let notLicensed = 0;
  let notApplicable = 0;
  for (const finding of findings) {
    const status = finding.status.toLowerCase();
    if (status === "pass" || status === "info") pass += 1;
    else if (status === "fail") fail += 1;
    else if (status === "warning") warning += 1;
    else if (status === "notlicensed") notLicensed += 1;
    else if (status === "notapplicable") notApplicable += 1;
    else review += 1;
  }
  if (fail > 0) return pass > 0 ? "partial" : "fail";
  if (warning > 0) return "partial";
  if (review > 0) return "review";
  if (pass > 0) return "pass";
  if (notLicensed > 0) return "not-licensed";
  if (notApplicable > 0) return "not-applicable";
  return "review";
}

const STATUS_FROM_OUTCOME: Readonly<Record<SspAutomatedOutcome, SspImplementationStatus | "not-assessed">> = {
  pass: "implemented",
  fail: "not-implemented",
  partial: "partially-implemented",
  review: "not-assessed",
  "not-licensed": "not-assessed",
  "not-applicable": "not-applicable",
  "not-assessed": "not-assessed",
  none: "not-assessed",
};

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

function toAutomatedFinding(
  finding: SspFindingInput,
  runId: string | null,
  runFinishedAt: string | null,
): SspAutomatedFinding {
  const evidence = extractFindingEvidence(finding.evidence);
  const collectedAt = evidence?.timestamp ?? runFinishedAt ?? null;
  return {
    checkId: finding.checkId,
    status: finding.status,
    controlName: finding.controlName,
    currentValue: finding.currentValue,
    ...(finding.recommendedValue !== undefined ? { recommendedValue: finding.recommendedValue } : {}),
    ...(finding.collector !== undefined ? { collector: finding.collector } : {}),
    ...(finding.severity !== undefined ? { severity: finding.severity } : {}),
    ...(finding.category !== undefined ? { category: finding.category } : {}),
    ...(finding.remediationMode !== undefined ? { remediationMode: finding.remediationMode } : {}),
    ...(runId ? { runId } : {}),
    ...(collectedAt ? { collectedAt } : {}),
    ...(evidence ? { evidence } : {}),
  };
}

function groupFindingsByCheck(
  findings: readonly SspFindingInput[],
  runId: string | null,
  runFinishedAt: string | null,
): Map<string, SspAutomatedFinding[]> {
  const byCheck = new Map<string, SspAutomatedFinding[]>();
  for (const finding of findings) {
    const key = baseCheckId(finding.checkId);
    const list = byCheck.get(key) ?? [];
    list.push(toAutomatedFinding(finding, runId, runFinishedAt));
    byCheck.set(key, list);
  }
  return byCheck;
}

function latestFindingsByCheck(runs: readonly SspRunFindings[]): Map<string, SspAutomatedFinding[]> {
  const latest = new Map<string, SspAutomatedFinding[]>();
  for (const entry of runs) {
    for (const [checkId, findings] of groupFindingsByCheck(entry.findings, entry.run.id, entry.run.finishedAt)) {
      if (!latest.has(checkId)) latest.set(checkId, findings);
    }
  }
  return latest;
}

export function buildSspView(input: BuildSspViewInput): SspDocumentView {
  const practices = input.practices ?? SSP_PRACTICES;
  const findingsByCheck = input.current
    ? latestFindingsByCheck(input.current)
    : groupFindingsByCheck(input.findings, input.runId, null);
  const responses = new Map(input.responses.map((response) => [response.practiceId, response]));

  const views: SspPracticeView[] = practices.map((practice) => {
    const checkIds = input.practiceChecks.get(practice.id) ?? [];
    const findings = checkIds.flatMap((checkId) => findingsByCheck.get(checkId) ?? []);
    const outcome = automatedOutcome(checkIds, findings);
    const findingRunId = findings[0]?.runId ?? input.runId;
    const automated: SspAutomatedEvidence = { checkIds, findings, outcome, runId: findingRunId };
    const response = responses.get(practice.id) ?? null;
    const automatedStatus = STATUS_FROM_OUTCOME[outcome];

    const checkContexts: CisCheckContext[] = [];
    const sectionSet = new Set<string>();
    if (input.checkContext) {
      for (const checkId of checkIds) {
        const ctx = input.checkContext(checkId);
        if (ctx) {
          checkContexts.push(ctx);
          const sec = cisCollectorToRunSection(ctx.collector);
          if (sec) sectionSet.add(sec);
        }
      }
    }
    for (const finding of findings) {
      const sec = cisCollectorToRunSection(finding.collector);
      if (sec) sectionSet.add(sec);
    }

    return {
      practice,
      automated,
      response,
      effectiveStatus: response ? response.implementationStatus : automatedStatus,
      effectiveResponsibility: response?.responsibility ?? practice.defaultResponsibility ?? "customer",
      statusSource: response ? "response" : automatedStatus === "not-assessed" ? "none" : "automated",
      ...(checkContexts.length > 0 ? { checkContexts } : {}),
      ...(sectionSet.size > 0 ? { assessmentSections: [...sectionSet] } : {}),
    };
  });

  const latestRunId = input.runs?.[0]?.id ?? input.runId;
  return {
    tenantId: input.tenantId,
    ...(input.tenantName !== undefined ? { tenantName: input.tenantName } : {}),
    latestRunId,
    ...(input.runs !== undefined ? { runs: input.runs } : {}),
    profile: input.profile,
    practices: views,
    summary: summarize(views),
    generatedAt: (input.now ?? (() => new Date().toISOString()))(),
  };
}

export function summarize(views: readonly SspPracticeView[]): SspSummary {
  const byStatus = Object.fromEntries(
    [...SSP_IMPLEMENTATION_STATUSES, "not-assessed"].map((status) => [status, 0]),
  ) as Record<SspImplementationStatus | "not-assessed", number>;
  let unanswered = 0;
  let level1Total = 0;
  let level1Implemented = 0;
  for (const view of views) {
    byStatus[view.effectiveStatus] += 1;
    if (view.statusSource === "none") unanswered += 1;
    if (view.practice.level1Id) {
      level1Total += 1;
      if (view.effectiveStatus === "implemented" || view.effectiveStatus === "not-applicable") level1Implemented += 1;
    }
  }
  return { total: views.length, byStatus, unanswered, level1Implemented, level1Total, sprs: computeSprsScore(views) };
}
