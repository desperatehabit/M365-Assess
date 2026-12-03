"use client";

// CIS Microsoft 365 benchmark worksheet & guided remediation workspace.
// Lists every recommendation with what the assessment found (current vs baseline
// vs recommended values), what automated fixes change, inline allowlist/inputs/
// dry-run/apply/verify/re-assess, manual steps, and recorded customer decisions.
// Supports both List view and one-at-a-time Walkthrough mode.
// Zero colour literals: report theme tokens only.

import React, { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import {
  CIS_DECISIONS,
  CIS_DECISION_LABELS,
  CIS_OUTCOME_LABELS,
  CIS_SECTIONS,
  CIS_STATUS_LABELS,
  cisDecisionNeedsJustification,
  type CisDecision,
  type CisDecisionInput,
  type CisFinding,
  type CisRecommendationView,
  type CisRunRef,
  type CisStatus,
  type CisWorksheetView,
} from "@m365-assess/contracts/cis";
import {
  cisReportHref,
  clearCisDecision,
  getCisWorksheet,
  saveCisBaseline,
  saveCisDecision,
  type Fetcher,
} from "../../lib/cisApi";
import {
  fetchDirectoryOptionsForPicker,
  fetchLatestRemediationPlan,
  fetchRemediationAllowlist,
  fetchRemediationPlan,
  fetchRemediationPlanInputs,
  fetchRunStatus,
  generateRemediationPlan,
  registryCheckOf,
  saveRemediationAllowlist,
  startSectionReassessment,
  verifyRemediationAction,
  waitForRemediationPlan,
  type RemediationActionInputs,
  type RemediationActionItem,
  type RemediationInputPicker,
  type RemediationPlanInputs,
  type RemediationPlanResponse,
} from "../../lib/remediationApi";
import { ApplyActionDialog } from "../remediation/ApplyActionDialog";
import { type DirectoryState } from "../remediation/RemediationInputControl";
import { CisFindingDetailDrawer, shouldOfferDetailDrawer } from "./CisFindingDetailDrawer";
import { CisInlineRemediation, type DirectoryMap } from "./CisInlineRemediation";

export type RecommendationFilter =
  | "all"
  | "needs-answer"
  | "open"
  | "auto-fixable"
  | "needs-inputs"
  | "decided"
  | "conflicts"
  | "improved";

export type LevelFilter = "all" | "1" | "2";

const FILTER_LABELS: Readonly<Record<RecommendationFilter, string>> = {
  all: "All recommendations",
  "needs-answer": "Needs an answer",
  open: "Not in place yet",
  "auto-fixable": "Has validated automated fix",
  "needs-inputs": "Needs tenant inputs",
  decided: "Has a recorded decision",
  conflicts: "Decision and assessment disagree",
  improved: "Brought into place since the baseline",
};

const OPEN_STATUSES: readonly string[] = ["fail", "partial", "needs-answer"];
const IN_PLACE_STATUSES: readonly string[] = ["pass", "attested"];

export interface FilterRecommendationsOptions {
  readonly level?: LevelFilter;
  readonly search?: string;
  readonly autoFixChecks?: ReadonlySet<string>;
  readonly missingInputChecks?: ReadonlySet<string>;
}

/** Applies the section, status, level, and search filters to the recommendation list. */
export function filterRecommendations(
  recommendations: readonly CisRecommendationView[],
  section: string,
  filter: RecommendationFilter,
  options: FilterRecommendationsOptions = {},
): readonly CisRecommendationView[] {
  const level = options.level ?? "all";
  const query = (options.search ?? "").trim().toLowerCase();
  const autoFixChecks = options.autoFixChecks;
  const missingInputChecks = options.missingInputChecks;

  return recommendations.filter((view) => {
    if (section !== "all" && view.recommendation.section !== section) return false;
    if (level !== "all" && String(view.recommendation.level) !== level) return false;
    if (query) {
      const idMatch = view.recommendation.id.toLowerCase().includes(query);
      const titleMatch = view.recommendation.title.toLowerCase().includes(query);
      const checkMatch = view.recommendation.checkIds.some((c) => c.toLowerCase().includes(query));
      const settingMatch = view.current.findings.some((f) => (f.setting ?? "").toLowerCase().includes(query));
      if (!idMatch && !titleMatch && !checkMatch && !settingMatch) return false;
    }
    switch (filter) {
      case "needs-answer":
        return view.status === "needs-answer";
      case "open":
        return OPEN_STATUSES.includes(view.status);
      case "auto-fixable":
        return (
          OPEN_STATUSES.includes(view.status) &&
          Boolean(autoFixChecks && view.recommendation.checkIds.some((id) => autoFixChecks.has(registryCheckOf(id))))
        );
      case "needs-inputs":
        return Boolean(
          missingInputChecks && view.recommendation.checkIds.some((id) => missingInputChecks.has(registryCheckOf(id))),
        );
      case "decided":
        return view.decision !== null;
      case "conflicts":
        return view.conflict !== null;
      case "improved":
        return view.before !== null && view.before !== "pass" && IN_PLACE_STATUSES.includes(view.status);
      default:
        return true;
    }
  });
}

/** The form's starting values: the recorded decision, or a sensible default. */
export function initialDecision(view: CisRecommendationView): CisDecisionInput {
  if (view.decision) {
    const { decision, justification, evidence, owner, reviewDate } = view.decision;
    return { decision, justification, evidence, owner, reviewDate };
  }
  const defaultDecision: CisDecision = view.current.outcome === "pass" ? "not-applicable" : "implemented";
  return { decision: defaultDecision, justification: "", evidence: [], owner: null, reviewDate: null };
}

function isSettledAutomatically(view: CisRecommendationView): boolean {
  return (
    view.decision === null &&
    view.statusSource === "automated" &&
    (view.status === "pass" || view.status === "not-licensed" || view.status === "not-applicable")
  );
}

/** How a run reads in the baseline picker. */
export function runLabel(run: CisRunRef): string {
  const when = run.finishedAt ? run.finishedAt.slice(0, 16).replace("T", " ") : "unknown date";
  const count = run.sections.length;
  return `${when} · ${count === 0 ? "no sections recorded" : `${count} section${count === 1 ? "" : "s"}`}`;
}

/** Summarizes the check-level roll-up for a recommendation (e.g., "1 pass · 1 fail"). */
function checkRollupText(findings: readonly CisFinding[]): string {
  if (findings.length === 0) return "";
  let pass = 0;
  let fail = 0;
  let review = 0;
  let other = 0;
  for (const f of findings) {
    const s = f.status.toLowerCase();
    if (s === "pass") pass += 1;
    else if (s === "fail" || s === "warning") fail += 1;
    else if (s === "review") review += 1;
    else if (s !== "info") other += 1;
  }
  const parts: string[] = [];
  if (pass > 0) parts.push(`${pass} pass`);
  if (fail > 0) parts.push(`${fail} fail`);
  if (review > 0) parts.push(`${review} review`);
  if (other > 0) parts.push(`${other} other`);
  return parts.join(" · ");
}

const pageStyle: CSSProperties = {
  padding: "32px",
  maxWidth: "1280px",
  margin: "0 auto",
  display: "flex",
  flexDirection: "column",
  gap: "20px",
  color: "var(--text)",
  fontFamily: "var(--font-sans, system-ui, sans-serif)",
};
const cardStyle: CSSProperties = {
  background: "var(--bg-elev)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius, 10px)",
  boxShadow: "var(--shadow-card)",
  padding: "16px 20px",
};
const mutedStyle: CSSProperties = { color: "var(--text-soft)", fontSize: "13px" };
const labelStyle: CSSProperties = { display: "flex", flexDirection: "column", gap: "4px", fontSize: "13px", fontWeight: 600 };
const inputStyle: CSSProperties = {
  font: "inherit",
  fontWeight: 400,
  padding: "6px 8px",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  background: "var(--surface)",
  color: "var(--text)",
};
const buttonStyle: CSSProperties = {
  font: "inherit",
  fontSize: "13px",
  fontWeight: 600,
  padding: "7px 14px",
  borderRadius: "6px",
  border: "1px solid var(--border)",
  background: "var(--surface)",
  color: "var(--text)",
  cursor: "pointer",
};
const primaryButtonStyle: CSSProperties = {
  ...buttonStyle,
  background: "var(--accent)",
  color: "var(--on-accent)",
  border: "1px solid var(--accent)",
};
const linkButtonStyle: CSSProperties = { ...buttonStyle, textDecoration: "none", display: "inline-block" };
const chipStyle: CSSProperties = {
  display: "inline-block",
  padding: "2px 8px",
  borderRadius: "999px",
  fontSize: "12px",
  fontWeight: 600,
  border: "1px solid var(--border)",
  background: "var(--surface)",
  whiteSpace: "nowrap",
};
const gridStyle: CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "12px" };
const tileGridStyle: CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(145px, 1fr))", gap: "12px" };
const noticeStyle: CSSProperties = { borderLeft: "3px solid var(--accent)", paddingLeft: "10px", fontSize: "13px" };

const tableWrapStyle: CSSProperties = {
  overflowX: "auto",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  background: "var(--surface)",
  marginTop: "6px",
};
const checkTableStyle: CSSProperties = {
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "13px",
  textAlign: "left",
};
const checkThStyle: CSSProperties = {
  padding: "7px 10px",
  borderBottom: "1px solid var(--border)",
  color: "var(--text-soft)",
  fontSize: "11px",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  whiteSpace: "nowrap",
};
const checkTdStyle: CSSProperties = {
  padding: "8px 10px",
  borderBottom: "1px solid var(--border)",
  verticalAlign: "top",
};

function cisStatusChipStyle(status: CisStatus): CSSProperties {
  switch (status) {
    case "pass":
    case "attested":
      return { ...chipStyle, background: "var(--success-soft)", color: "var(--success-text)", border: "1px solid var(--success)" };
    case "fail":
      return { ...chipStyle, background: "var(--danger-soft)", color: "var(--danger-text)", border: "1px solid var(--danger)" };
    case "partial":
      return { ...chipStyle, background: "var(--warn-soft, var(--surface))", color: "var(--warn-text, var(--text))", border: "1px solid var(--warn, var(--border))" };
    case "needs-answer":
      return { ...chipStyle, background: "var(--accent-soft)", color: "var(--accent-text)", border: "1px solid var(--accent)" };
    case "accepted-risk":
      return { ...chipStyle, background: "var(--warn-soft, var(--surface))", color: "var(--warn-text, var(--text))", border: "1px solid var(--border)" };
    case "not-licensed":
      return { ...chipStyle, background: "var(--chip, var(--surface))", color: "var(--accent-text)", border: "1px solid var(--border)" };
    default:
      return { ...chipStyle, background: "var(--chip, var(--surface))", color: "var(--text-soft)", border: "1px solid var(--border)" };
  }
}

function findingStatusChipStyle(status: string): CSSProperties {
  switch (status.toLowerCase()) {
    case "pass":
      return { ...chipStyle, fontSize: "11px", background: "var(--success-soft)", color: "var(--success-text)", border: "1px solid var(--success)" };
    case "fail":
      return { ...chipStyle, fontSize: "11px", background: "var(--danger-soft)", color: "var(--danger-text)", border: "1px solid var(--danger)" };
    case "warning":
      return { ...chipStyle, fontSize: "11px", background: "var(--warn-soft, var(--surface))", color: "var(--warn-text, var(--text))", border: "1px solid var(--warn, var(--border))" };
    case "review":
      return { ...chipStyle, fontSize: "11px", background: "var(--accent-soft)", color: "var(--accent-text)", border: "1px solid var(--accent)" };
    default:
      return { ...chipStyle, fontSize: "11px", background: "var(--chip, var(--surface))", color: "var(--text-soft)", border: "1px solid var(--border)" };
  }
}

function Tile({ label, now, before }: { label: string; now: string; before?: string | null }): ReactElement {
  return (
    <div style={{ ...cardStyle, padding: "10px 14px" }} data-testid={`tile-${label}`}>
      <div style={mutedStyle}>{label}</div>
      <div style={{ fontSize: "22px", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{now}</div>
      {before !== undefined && before !== null && <div style={mutedStyle}>Baseline: {before}</div>}
    </div>
  );
}

interface RemediationBridge {
  readonly enabled: boolean;
  readonly planId: string | null;
  readonly planGenerating: boolean;
  readonly actionsByCheck: ReadonlyMap<string, readonly RemediationActionItem[]>;
  readonly actionInputsByCheck: ReadonlyMap<string, RemediationActionInputs>;
  readonly allowedChecks: ReadonlySet<string>;
  readonly canPlan: boolean;
  readonly canApply: boolean;
  readonly canCreateRun: boolean;
  readonly directories: DirectoryMap;
  readonly onEnsureDirectory: (picker: RemediationInputPicker) => void;
  readonly onRetryDirectory: (picker: RemediationInputPicker) => void;
  readonly onGeneratePlan: () => Promise<void>;
  readonly onToggleAllowlist: (check: string, allowed: boolean) => Promise<void>;
  readonly onInputSaved: () => Promise<void>;
  readonly onOpenApply: (actions: readonly RemediationActionItem[], dryRun: boolean) => void;
  readonly onVerifyAction: (action: RemediationActionItem, section: string) => Promise<void>;
  readonly verifyingActionId: string | null;
  readonly pendingActions: ReadonlyMap<string, "dryrun" | "apply" | "verify">;
  readonly onReassessSections: (sections: readonly string[]) => Promise<void>;
  readonly reassessing: boolean;
}

interface FindingDetailSelection {
  readonly recommendationId: string;
  readonly recommendationTitle: string;
  readonly finding: CisFinding;
  readonly baselineFinding: CisFinding | null;
}

function RecommendationCard({
  tenantId,
  view,
  fetcher,
  onSaved,
  defaultOpen = false,
  alwaysOpen = false,
  onSaveAndNext,
  onOpenFindingDetail,
  remediation,
}: {
  tenantId: string;
  view: CisRecommendationView;
  fetcher?: Fetcher;
  onSaved: () => void;
  defaultOpen?: boolean;
  alwaysOpen?: boolean;
  onSaveAndNext?: () => void;
  onOpenFindingDetail: (selection: FindingDetailSelection) => void;
  remediation: RemediationBridge;
}): ReactElement {
  const [open, setOpen] = useState(defaultOpen || alwaysOpen);
  const [showOverrideForm, setShowOverrideForm] = useState(false);
  const [answer, setAnswer] = useState<CisDecisionInput>(() => initialDecision(view));
  const [evidenceText, setEvidenceText] = useState(() => initialDecision(view).evidence.join("\n"));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const { recommendation, current } = view;
  const isExpanded = alwaysOpen || open;
  const settledAutomatically = isSettledAutomatically(view);
  const showForm = !settledAutomatically || showOverrideForm;

  // Start the form again from what is saved only when the saved decision itself
  // changed. Saving another recommendation reloads the whole worksheet, and that
  // must not throw away what is being typed here.
  const savedAt = view.decision?.updatedAt ?? null;
  const seenSavedAt = useRef(savedAt);
  useEffect(() => {
    if (seenSavedAt.current === savedAt) return;
    seenSavedAt.current = savedAt;
    const next = initialDecision(view);
    setAnswer(next);
    setEvidenceText(next.evidence.join("\n"));
  }, [savedAt, view]);

  const needsReason = cisDecisionNeedsJustification(answer.decision);
  const missingReason = needsReason && answer.justification.trim() === "";

  const recActions = useMemo(() => {
    const collected: RemediationActionItem[] = [];
    for (const checkId of recommendation.checkIds) {
      const list = remediation.actionsByCheck.get(registryCheckOf(checkId));
      if (list) collected.push(...list);
    }
    return collected;
  }, [recommendation.checkIds, remediation.actionsByCheck]);

  const hasValidatedAuto = useMemo(
    () => recActions.some((a) => a.mode === "auto" && a.result?.["validated"] === true),
    [recActions],
  );
  const hasAppliedAction = useMemo(() => recActions.some((a) => a.state === "applied"), [recActions]);
  const hasMissingInputs = useMemo(
    () =>
      hasValidatedAuto &&
      recommendation.checkIds.some((id) => {
        const entry = remediation.actionInputsByCheck.get(registryCheckOf(id));
        return Boolean(entry && (entry.missing.length > 0 || (entry.missingOneOf?.length ?? 0) > 0));
      }),
    [hasValidatedAuto, recommendation.checkIds, remediation.actionInputsByCheck],
  );

  const beforeByFindingKey = useMemo(() => {
    const map = new Map<string, CisFinding>();
    for (const bf of view.beforeFindings ?? []) {
      map.set(bf.checkId, bf);
      const base = registryCheckOf(bf.checkId);
      if (!map.has(base)) map.set(base, bf);
    }
    return map;
  }, [view.beforeFindings]);

  const rollup = useMemo(() => checkRollupText(current.findings), [current.findings]);

  async function save(advance = false): Promise<void> {
    setSaving(true);
    setMessage(null);
    try {
      const evidence = evidenceText.split("\n").map((line) => line.trim()).filter((line) => line !== "");
      const payload: CisDecisionInput = {
        ...answer,
        owner: answer.decision === "accepted-risk" ? answer.owner : null,
        reviewDate: answer.decision === "accepted-risk" ? answer.reviewDate : null,
        evidence,
      };
      await saveCisDecision(tenantId, recommendation.id, payload, fetcher);
      setMessage("Saved.");
      onSaved();
      if (advance) onSaveAndNext?.();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  async function clear(): Promise<void> {
    setSaving(true);
    setMessage(null);
    try {
      await clearCisDecision(tenantId, recommendation.id, fetcher);
      onSaved();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <article style={cardStyle} data-testid={`recommendation-${recommendation.id}`}>
      <button
        type="button"
        onClick={() => {
          if (!alwaysOpen) setOpen(!open);
        }}
        aria-expanded={isExpanded}
        style={{
          all: "unset",
          cursor: alwaysOpen ? "default" : "pointer",
          display: "flex",
          gap: "12px",
          alignItems: "flex-start",
          width: "100%",
          flexWrap: "wrap",
        }}
      >
        <span style={{ fontFamily: "var(--font-mono, monospace)", fontWeight: 700, minWidth: "72px" }}>{recommendation.id}</span>
        <span style={{ flex: "1 1 320px", fontWeight: isExpanded ? 600 : 400 }}>{recommendation.title}</span>
        <span style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
          <span style={cisStatusChipStyle(view.status)} data-testid={`status-${recommendation.id}`}>
            {CIS_STATUS_LABELS[view.status]}
          </span>
          <span style={chipStyle}>{`Level ${recommendation.level}`}</span>
          {remediation.enabled && hasValidatedAuto && OPEN_STATUSES.includes(view.status) && (
            <span style={{ ...chipStyle, background: "var(--accent-soft)", color: "var(--accent-text)", border: "1px solid var(--accent)" }}>
              Auto-fixable
            </span>
          )}
          {remediation.enabled && hasMissingInputs && OPEN_STATUSES.includes(view.status) && (
            <span style={{ ...chipStyle, background: "var(--warn-soft, var(--surface))", color: "var(--warn-text, var(--text))" }}>
              Needs input
            </span>
          )}
          {remediation.enabled && hasAppliedAction && (
            <span style={{ ...chipStyle, background: "var(--success-soft)", color: "var(--success-text)", border: "1px solid var(--success)" }}>
              Fix applied
            </span>
          )}
          {view.decision && <span style={chipStyle}>Decision recorded</span>}
          {view.conflict && (
            <span style={{ ...chipStyle, background: "var(--warn-soft, var(--surface))", color: "var(--warn-text, var(--text))" }}>
              Look again
            </span>
          )}
        </span>
      </button>

      {isExpanded && (
        <div style={{ marginTop: "14px", display: "flex", flexDirection: "column", gap: "14px" }}>
          {view.conflict && <div style={noticeStyle} role="note">{view.conflict}</div>}

          <div>
            <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
              <span style={{ fontSize: "13px", fontWeight: 600 }}>
                Assessment: {CIS_OUTCOME_LABELS[current.outcome]}
                {view.before !== null && ` · at the baseline: ${CIS_OUTCOME_LABELS[view.before]}`}
              </span>
              {rollup && (
                <span style={{ ...chipStyle, fontSize: "11px" }} data-testid={`rollup-${recommendation.id}`}>
                  Checks: {rollup}
                </span>
              )}
            </div>

            {current.findings.length > 0 ? (
              <div style={tableWrapStyle}>
                <table style={checkTableStyle} data-testid={`findings-table-${recommendation.id}`}>
                  <thead>
                    <tr>
                      <th style={checkThStyle}>Check</th>
                      <th style={checkThStyle}>Status</th>
                      <th style={checkThStyle}>Current value</th>
                      <th style={checkThStyle}>Recommended value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {current.findings.map((finding) => {
                      const beforeFinding =
                        beforeByFindingKey.get(finding.checkId) ??
                        beforeByFindingKey.get(registryCheckOf(finding.checkId));
                      const statusChanged =
                        beforeFinding && beforeFinding.status.toLowerCase() !== finding.status.toLowerCase();
                      const valueChanged =
                        beforeFinding &&
                        beforeFinding.currentValue &&
                        beforeFinding.currentValue !== finding.currentValue;
                      return (
                        <tr key={`${finding.runId}:${finding.checkId}`}>
                          <td style={checkTdStyle}>
                            <div style={{ fontFamily: "var(--font-mono, monospace)", fontWeight: 600, fontSize: "12px" }}>
                              {finding.checkId}
                            </div>
                            {finding.setting && <div style={{ marginTop: "2px" }}>{finding.setting}</div>}
                          </td>
                          <td style={checkTdStyle}>
                            <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                              <span style={findingStatusChipStyle(finding.status)}>{finding.status}</span>
                              {statusChanged && beforeFinding && (
                                <span style={{ fontSize: "11px", color: "var(--text-soft)" }}>
                                  was {beforeFinding.status}
                                </span>
                              )}
                            </div>
                          </td>
                          <td style={checkTdStyle}>
                            {(() => {
                              const raw = finding.currentValue || "";
                              const offerDrawer = shouldOfferDetailDrawer(raw);
                              const preview = raw.length > 130 ? `${raw.slice(0, 125).trimEnd()}…` : raw;
                              return (
                                <div style={{ display: "flex", flexDirection: "column", gap: "4px", alignItems: "flex-start" }}>
                                  <div>{preview || "—"}</div>
                                  {offerDrawer && (
                                    <button
                                      type="button"
                                      style={{ ...buttonStyle, fontSize: "11px", padding: "2px 8px" }}
                                      onClick={() =>
                                        onOpenFindingDetail({
                                          recommendationId: recommendation.id,
                                          recommendationTitle: recommendation.title,
                                          finding,
                                          baselineFinding: beforeFinding ?? null,
                                        })
                                      }
                                      data-testid={`finding-detail-open-${finding.checkId}`}
                                    >
                                      View full details →
                                    </button>
                                  )}
                                  {valueChanged && beforeFinding?.currentValue && (
                                    <div style={{ fontSize: "11px", color: "var(--text-soft)", marginTop: "2px" }}>
                                      Baseline:{" "}
                                      {beforeFinding.currentValue.length > 120
                                        ? `${beforeFinding.currentValue.slice(0, 115).trimEnd()}…`
                                        : beforeFinding.currentValue}
                                    </div>
                                  )}
                                </div>
                              );
                            })()}
                          </td>
                          <td style={checkTdStyle}>
                            <span style={{ color: finding.recommendedValue ? "var(--text)" : "var(--text-soft)" }}>
                              {finding.recommendedValue || "—"}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div style={{ ...mutedStyle, marginTop: "4px" }}>
                No result yet for {recommendation.checkIds.join(", ")}. Run an assessment, or check it by hand and record the result below.
              </div>
            )}
          </div>

          {(remediation.enabled || (view.checkContexts?.length ?? 0) > 0) && (
            <CisInlineRemediation
              tenantId={tenantId}
              view={view}
              planId={remediation.planId}
              planGenerating={remediation.planGenerating}
              actions={recActions}
              actionInputsByCheck={remediation.actionInputsByCheck}
              allowedChecks={remediation.allowedChecks}
              canPlan={remediation.canPlan}
              canApply={remediation.canApply}
              canCreateRun={remediation.canCreateRun}
              directories={remediation.directories}
              onEnsureDirectory={remediation.onEnsureDirectory}
              onRetryDirectory={remediation.onRetryDirectory}
              onGeneratePlan={remediation.onGeneratePlan}
              onToggleAllowlist={remediation.onToggleAllowlist}
              onInputSaved={remediation.onInputSaved}
              onOpenApply={remediation.onOpenApply}
              onVerifyAction={remediation.onVerifyAction}
              verifyingActionId={remediation.verifyingActionId}
              pendingActions={remediation.pendingActions}
              onReassessSections={remediation.onReassessSections}
              reassessing={remediation.reassessing}
              fetcher={fetcher}
            />
          )}

          {settledAutomatically && (
            <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", justifyContent: "space-between" }} data-testid={`auto-settled-${recommendation.id}`}>
              <span style={mutedStyle}>
                {view.status === "pass"
                  ? "Verified automatically by the assessment — this evidence is included in the report and no manual answer is needed."
                  : view.status === "not-licensed"
                    ? "Marked Not licensed by the assessment — no manual answer is needed unless you want to override it."
                    : "Marked Not applicable by the assessment — no manual answer is needed unless you want to override it."}
              </span>
              <button
                type="button"
                style={buttonStyle}
                onClick={() => setShowOverrideForm((visible) => !visible)}
                data-testid={`override-toggle-${recommendation.id}`}
              >
                {showOverrideForm ? "Hide override form" : "Record an override"}
              </button>
            </div>
          )}

          {showForm && (
            <div style={{ display: "flex", flexDirection: "column", gap: "10px", paddingTop: "8px", borderTop: "1px solid var(--border)" }}>
              <div style={{ fontSize: "13px", fontWeight: 700 }}>
                Customer decision &amp; manual attestation
              </div>
              <div style={gridStyle}>
                <label style={labelStyle}>
                  Decision
                  <select
                    style={inputStyle}
                    value={answer.decision}
                    onChange={(event) => setAnswer({ ...answer, decision: event.target.value as CisDecision })}
                  >
                    {CIS_DECISIONS.map((decision) => (
                      <option key={decision} value={decision}>{CIS_DECISION_LABELS[decision]}</option>
                    ))}
                  </select>
                </label>
                {answer.decision === "accepted-risk" && (
                  <>
                    <label style={labelStyle}>
                      Accepted by (optional)
                      <input
                        style={inputStyle}
                        placeholder="e.g. IT Manager or customer contact"
                        value={answer.owner ?? ""}
                        onChange={(event) => setAnswer({ ...answer, owner: event.target.value || null })}
                      />
                    </label>
                    <label style={labelStyle}>
                      Revisit on (optional)
                      <input
                        type="date"
                        style={inputStyle}
                        value={answer.reviewDate ?? ""}
                        onChange={(event) => setAnswer({ ...answer, reviewDate: event.target.value || null })}
                      />
                    </label>
                  </>
                )}
              </div>
              <label style={labelStyle}>
                {needsReason ? "Reason (required)" : "Notes (optional)"}
                <textarea
                  style={{ ...inputStyle, minHeight: "72px", resize: "vertical" }}
                  placeholder={
                    answer.decision === "accepted-risk"
                      ? "Why the customer is accepting this risk"
                      : answer.decision === "not-applicable"
                        ? "Why this recommendation does not apply to this tenant"
                        : answer.decision === "implemented"
                          ? "What you configured or verified in the admin center"
                          : "Context or next steps"
                  }
                  value={answer.justification}
                  onChange={(event) => setAnswer({ ...answer, justification: event.target.value })}
                />
              </label>
              <label style={labelStyle}>
                Evidence references (optional, one per line)
                <textarea
                  style={{ ...inputStyle, minHeight: "52px", resize: "vertical" }}
                  placeholder="e.g. Ticket #1234 or screenshot filename"
                  value={evidenceText}
                  onChange={(event) => setEvidenceText(event.target.value)}
                />
              </label>
              <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
                <button type="button" style={primaryButtonStyle} disabled={saving || missingReason} onClick={() => void save(false)}>
                  {saving ? "Saving…" : "Save decision"}
                </button>
                {onSaveAndNext && (
                  <button
                    type="button"
                    style={buttonStyle}
                    disabled={saving || missingReason}
                    onClick={() => void save(true)}
                    data-testid={`save-and-next-${recommendation.id}`}
                  >
                    Save &amp; next →
                  </button>
                )}
                {view.decision && (
                  <button type="button" style={buttonStyle} disabled={saving} onClick={() => void clear()}>
                    Clear decision
                  </button>
                )}
                {missingReason && <span style={mutedStyle}>Write the reason down to save this decision.</span>}
                {message && <span style={mutedStyle} role="status">{message}</span>}
              </div>
            </div>
          )}
          {view.decision && (
            <div style={mutedStyle}>
              Recorded by {view.decision.updatedBy} on {view.decision.updatedAt.slice(0, 10)}.
            </div>
          )}
        </div>
      )}
    </article>
  );
}

export interface CisWorksheetProps {
  readonly tenantId: string;
  readonly fetcher?: Fetcher;
  /** True when caller holds Remediation.Plan (generating plans, setting inputs, verifying). */
  readonly canPlan?: boolean;
  /** True when caller holds Remediation.Apply (allowlist toggles, dry run, apply). */
  readonly canApply?: boolean;
  /** True when caller holds runs.create (re-assessing sections inline). */
  readonly canCreateRun?: boolean;
  /** Enables loading remediation plan, allowlist, and inputs inline on the CIS page. */
  readonly enableRemediation?: boolean;
}

export function CisWorksheet({
  tenantId,
  fetcher,
  canPlan = false,
  canApply = false,
  canCreateRun = false,
  enableRemediation = false,
}: CisWorksheetProps): ReactElement {
  const remediationEnabled = enableRemediation || canPlan || canApply;

  const [view, setView] = useState<CisWorksheetView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [section, setSection] = useState("all");
  const [level, setLevel] = useState<LevelFilter>("all");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<RecommendationFilter>("all");
  const [viewMode, setViewMode] = useState<"list" | "walkthrough">("list");
  const [activeRecId, setActiveRecId] = useState<string | null>(null);
  const [baselineMessage, setBaselineMessage] = useState<string | null>(null);

  // Inline remediation state (loaded once per tenant when remediationEnabled).
  const [plan, setPlan] = useState<RemediationPlanResponse | null>(null);
  const [planInputs, setPlanInputs] = useState<RemediationPlanInputs | null>(null);
  const [allowedChecks, setAllowedChecks] = useState<ReadonlySet<string>>(new Set());
  const [planGenerating, setPlanGenerating] = useState(false);
  const [remediationNotice, setRemediationNotice] = useState<string | null>(null);
  const [applyModal, setApplyModal] = useState<{ actions: readonly RemediationActionItem[]; dryRun: boolean } | null>(null);
  const [verifyingActionId, setVerifyingActionId] = useState<string | null>(null);
  const [pendingJobs, setPendingJobs] = useState<
    ReadonlyArray<{
      readonly planId: string;
      readonly actionId: string;
      readonly mode: "dryrun" | "apply" | "verify";
      readonly prevStamp: string;
      readonly startedAt: number;
    }>
  >([]);
  const [activeReassess, setActiveReassess] = useState<{
    readonly runId: string;
    readonly sections: readonly string[];
    readonly status: string;
    readonly refreshPlanAfter?: boolean;
  } | null>(null);
  const activeReassessRef = useRef(activeReassess);
  activeReassessRef.current = activeReassess;
  const [detailDrawer, setDetailDrawer] = useState<FindingDetailSelection | null>(null);

  // Lazy directory cache for all tenant object pickers (groups, users, mailboxes, sites, domains).
  const [directories, setDirectories] = useState<Partial<Record<RemediationInputPicker, DirectoryState>>>({});
  const requestedDirsRef = useRef<Set<RemediationInputPicker>>(new Set());

  const load = useCallback(async () => {
    try {
      setError(null);
      setView(await getCisWorksheet(tenantId, fetcher));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    }
  }, [tenantId, fetcher]);

  const loadPlanInputs = useCallback(
    async (planId: string): Promise<void> => {
      try {
        setPlanInputs(await fetchRemediationPlanInputs(planId, fetcher));
      } catch {
        // Non-fatal: inputs panel falls back gracefully.
      }
    },
    [fetcher],
  );

  const loadRemediation = useCallback(async (): Promise<void> => {
    if (!remediationEnabled) return;
    const loadErrors: string[] = [];
    const [latestPlan, allowlist] = await Promise.all([
      fetchLatestRemediationPlan(tenantId, fetcher).catch((err: unknown) => {
        loadErrors.push(err instanceof Error ? err.message : String(err));
        return null;
      }),
      fetchRemediationAllowlist(tenantId, fetcher).catch((err: unknown) => {
        loadErrors.push(err instanceof Error ? err.message : String(err));
        return null;
      }),
    ]);
    setPlan(latestPlan);
    if (allowlist) {
      setAllowedChecks(new Set((allowlist.checks ?? []).map((entry) => entry.check)));
    }
    if (latestPlan?.plan?.id) {
      await loadPlanInputs(latestPlan.plan.id);
    } else {
      setPlanInputs(null);
    }
    if (loadErrors.length > 0) {
      setRemediationNotice(`Could not load remediation data: ${loadErrors.join(" · ")}`);
    }
  }, [remediationEnabled, tenantId, fetcher, loadPlanInputs]);

  useEffect(() => {
    requestedDirsRef.current = new Set();
    setDirectories({});
    setDetailDrawer(null);
    void load();
    void loadRemediation();
  }, [load, loadRemediation]);

  const fetchDirectory = useCallback(
    async (picker: RemediationInputPicker) => {
      setDirectories((prev) => ({
        ...prev,
        [picker]: { loading: true, items: prev[picker]?.items ?? null, error: null },
      }));
      try {
        const items = await fetchDirectoryOptionsForPicker(tenantId, picker, fetcher);
        setDirectories((prev) => ({
          ...prev,
          [picker]: { loading: false, items, error: null },
        }));
      } catch (err) {
        setDirectories((prev) => ({
          ...prev,
          [picker]: {
            loading: false,
            items: null,
            error: err instanceof Error ? err.message : String(err),
          },
        }));
      }
    },
    [tenantId, fetcher],
  );

  const ensureDirectory = useCallback(
    (picker: RemediationInputPicker) => {
      if (requestedDirsRef.current.has(picker)) return;
      requestedDirsRef.current.add(picker);
      void fetchDirectory(picker);
    },
    [fetchDirectory],
  );

  const retryDirectory = useCallback(
    (picker: RemediationInputPicker) => {
      requestedDirsRef.current.add(picker);
      void fetchDirectory(picker);
    },
    [fetchDirectory],
  );

  const refreshMergedPlan = useCallback(
    async (formatNotice?: (actionCount: number) => string): Promise<void> => {
      setPlanGenerating(true);
      if (!formatNotice) setRemediationNotice(null);
      try {
        const created = await generateRemediationPlan({ tenantId, useLatestMerged: true }, fetcher);
        const loaded = await waitForRemediationPlan(created.planId, fetcher);
        setPlan(loaded);
        await loadPlanInputs(loaded.plan.id);
        setRemediationNotice(
          formatNotice
            ? formatNotice(loaded.actions.length)
            : `Remediation plan ready (${loaded.actions.length} actions across latest findings).`,
        );
      } catch (err) {
        setRemediationNotice(err instanceof Error ? err.message : String(err));
      } finally {
        setPlanGenerating(false);
      }
    },
    [tenantId, fetcher, loadPlanInputs],
  );

  const handleGeneratePlan = useCallback((): Promise<void> => refreshMergedPlan(), [refreshMergedPlan]);

  // Poll active section re-assessment run until it finishes, then refresh worksheet & plan.
  useEffect(() => {
    if (!activeReassess) return;
    const terminal = ["succeeded", "partial", "failed", "cancelled"];
    if (terminal.includes(activeReassess.status.toLowerCase())) return;
    let active = true;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const next = await fetchRunStatus(activeReassess.runId, fetcher);
          if (!active) return;
          if (terminal.includes(next.status.toLowerCase())) {
            const { sections: doneSections, refreshPlanAfter } = activeReassess;
            const failed = next.status.toLowerCase() === "failed";
            setActiveReassess(null);
            setRemediationNotice(
              failed
                ? `Re-assessment of ${doneSections.join(", ")} failed. Check Runs for details.`
                : refreshPlanAfter && canPlan
                  ? `Re-assessment of ${doneSections.join(", ")} finished (${next.status}). Updating worksheet and remediation plan…`
                  : `Re-assessment of ${doneSections.join(", ")} finished (${next.status}). Worksheet updated.`,
            );
            await load();
            if (!failed && refreshPlanAfter && canPlan) {
              await refreshMergedPlan(
                (actionCount) =>
                  `Re-assessment of ${doneSections.join(", ")} finished (${next.status}). Worksheet and remediation plan updated (${actionCount} actions).`,
              );
            } else {
              await loadRemediation();
            }
          } else {
            setActiveReassess((prev) => (prev ? { ...prev, status: next.status } : null));
          }
        } catch {
          // Retry on next cycle.
        }
      })();
    }, 3000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [activeReassess, fetcher, load, loadRemediation, canPlan, refreshMergedPlan]);

  const handleToggleAllowlist = useCallback(
    async (check: string, allowed: boolean): Promise<void> => {
      const next = new Set(allowedChecks);
      if (allowed) next.add(check);
      else next.delete(check);
      const saved = await saveRemediationAllowlist(tenantId, [...next].sort(), fetcher);
      setAllowedChecks(new Set((saved.checks ?? []).map((entry) => entry.check)));
    },
    [allowedChecks, tenantId, fetcher],
  );

  const handleInputSaved = useCallback(async (): Promise<void> => {
    if (plan?.plan?.id) {
      await loadPlanInputs(plan.plan.id);
    }
  }, [plan?.plan?.id, loadPlanInputs]);

  const actionStamp = useCallback((action: RemediationActionItem | undefined): string => {
    if (!action) return "";
    const preview = action.result?.["dryRunPreview"] as { ranAt?: string } | undefined;
    return JSON.stringify([
      action.state,
      action.error ?? null,
      action.before ?? null,
      action.after ?? null,
      preview?.ranAt ?? null,
      action.result?.["verifiedStatus"] ?? null,
      action.result?.["autoPopulatedInputs"] ?? null,
    ]);
  }, []);

  const startReassessSections = useCallback(
    async (
      sections: readonly string[],
      options?: { readonly refreshPlanAfter?: boolean; readonly noticePrefix?: string },
    ): Promise<void> => {
      if (!options?.noticePrefix) setRemediationNotice(null);
      try {
        const started = await startSectionReassessment(tenantId, sections, fetcher);
        setActiveReassess({
          runId: started.runId,
          sections,
          status: started.status,
          refreshPlanAfter: options?.refreshPlanAfter,
        });
        const suffix = options?.refreshPlanAfter
          ? `Re-assessing ${sections.join(", ")}… the worksheet and remediation plan will refresh automatically when done.`
          : `Re-assessing ${sections.join(", ")}… the worksheet will refresh automatically when done.`;
        setRemediationNotice(options?.noticePrefix ? `${options.noticePrefix} ${suffix}` : suffix);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setRemediationNotice(
          options?.noticePrefix ? `${options.noticePrefix} Could not start re-assessment: ${message}` : message,
        );
      }
    },
    [tenantId, fetcher],
  );

  const handleReassessSections = useCallback(
    (sections: readonly string[]): Promise<void> => startReassessSections(sections),
    [startReassessSections],
  );

  const watchActions = useCallback(
    (planId: string, actions: readonly RemediationActionItem[], mode: "dryrun" | "apply" | "verify"): void => {
      const now = Date.now();
      setPendingJobs((prev) => {
        const ids = new Set(actions.map((a) => a.id));
        const kept = prev.filter((item) => !ids.has(item.actionId));
        return [
          ...kept,
          ...actions.map((a) => ({
            planId,
            actionId: a.id,
            mode,
            prevStamp: actionStamp(plan?.actions.find((existing) => existing.id === a.id) ?? a),
            startedAt: now,
          })),
        ];
      });
    },
    [actionStamp, plan?.actions],
  );

  // Poll the remediation plan while any dry-run, apply, or verify job is running (up to 3 min).
  useEffect(() => {
    if (pendingJobs.length === 0) return;
    let active = true;
    let inFlight = false;
    const poll = async (): Promise<void> => {
      if (inFlight || !active) return;
      inFlight = true;
      try {
        const planIds = [...new Set(pendingJobs.map((item) => item.planId))];
        const updatedByAction = new Map<string, RemediationActionItem>();
        for (const id of planIds) {
          try {
            const refreshed = await fetchRemediationPlan(id, fetcher);
            if (!active) return;
            if (id === plan?.plan?.id) setPlan(refreshed);
            for (const act of refreshed.actions) updatedByAction.set(act.id, act);
          } catch {
            // Keep polling on transient errors.
          }
        }
        if (!active) return;
        const now = Date.now();
        const finishedMessages: string[] = [];
        let changed = false;
        let breakGlassUpdated = false;
        const remaining = pendingJobs.filter((job) => {
          const current = updatedByAction.get(job.actionId);
          if (current && actionStamp(current) !== job.prevStamp) {
            changed = true;
            const check = registryCheckOf(current.check);
            const autoPop = current.result?.["autoPopulatedInputs"] as
              | { BreakGlassAccountId?: unknown; BreakGlassUpn?: unknown }
              | undefined;
            const autoPopIds = Array.isArray(autoPop?.BreakGlassAccountId) ? autoPop.BreakGlassAccountId : [];
            const autoPopUpns = Array.isArray(autoPop?.BreakGlassUpn) ? autoPop.BreakGlassUpn : [];
            const hasAutoPop = autoPopIds.length > 0 || autoPopUpns.length > 0;
            if (job.mode === "dryrun") {
              finishedMessages.push(`Dry run preview ready for ${check}.`);
            } else if (job.mode === "apply") {
              if ((check === "ENTRA-BREAKGLASS-001" || check === "ENTRA-ADMIN-003") && (current.state === "applied" || hasAutoPop)) {
                breakGlassUpdated = true;
                const count = autoPopUpns.length || autoPopIds.length;
                const populatedNote =
                  count > 0
                    ? ` Auto-populated BreakGlassAccountId and BreakGlassUpn (${count} account${count === 1 ? "" : "s"}) for all dependent controls.`
                    : "";
                finishedMessages.push(
                  `${current.state === "applied" ? `Applied ${check}.` : `${check} already compliant.`}${populatedNote} Reset break-glass passwords and enroll MFA in the Entra admin center.`,
                );
              } else {
                finishedMessages.push(
                  current.state === "applied"
                    ? `Applied ${check}. Review before → after below or re-assess the section.`
                    : `Remediation for ${check} finished (${current.state}).`,
                );
              }
            } else {
              finishedMessages.push(`Verification finished for ${check}.`);
            }
            return false;
          }
          if (now - job.startedAt >= 180_000) {
            changed = true;
            return false;
          }
          return true;
        });
        if (changed) {
          setPendingJobs(remaining);
        }
        if (breakGlassUpdated) {
          for (const picker of ["user", "user-upn"] as const) {
            if (requestedDirsRef.current.has(picker)) {
              void fetchDirectory(picker);
            }
          }
        }
        if (finishedMessages.length > 0) {
          const summaryMsg = finishedMessages.join(" ");
          setRemediationNotice(summaryMsg);
          if (plan?.plan?.id) await loadPlanInputs(plan.plan.id);
          if (breakGlassUpdated && canCreateRun && !activeReassessRef.current) {
            await startReassessSections(["Security"], {
              refreshPlanAfter: canPlan,
              noticePrefix: summaryMsg,
            });
          }
        }
      } finally {
        inFlight = false;
      }
    };
    const timer = setInterval(() => void poll(), 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [
    pendingJobs,
    fetcher,
    plan?.plan?.id,
    actionStamp,
    loadPlanInputs,
    fetchDirectory,
    canCreateRun,
    canPlan,
    startReassessSections,
  ]);

  const handleVerifyAction = useCallback(
    async (action: RemediationActionItem, targetSection: string): Promise<void> => {
      setVerifyingActionId(action.id);
      setRemediationNotice(null);
      try {
        await verifyRemediationAction(action.id, targetSection, fetcher);
        setRemediationNotice(`Verification queued for ${registryCheckOf(action.check)}. Waiting for result…`);
        if (plan?.plan?.id) watchActions(plan.plan.id, [action], "verify");
      } catch (err) {
        setRemediationNotice(err instanceof Error ? err.message : String(err));
      } finally {
        setVerifyingActionId(null);
      }
    },
    [fetcher, plan?.plan?.id, watchActions],
  );

  async function chooseBaseline(value: string): Promise<void> {
    setBaselineMessage(null);
    try {
      await saveCisBaseline(tenantId, value === "" ? null : value, fetcher);
      await load();
    } catch (saveError) {
      setBaselineMessage(saveError instanceof Error ? saveError.message : String(saveError));
    }
  }

  // Indexed remediation lookup maps (O(1) per recommendation).
  const actionsByCheck = useMemo(() => {
    const map = new Map<string, RemediationActionItem[]>();
    for (const action of plan?.actions ?? []) {
      const base = registryCheckOf(action.check);
      const list = map.get(base) ?? [];
      list.push(action);
      map.set(base, list);
    }
    return map;
  }, [plan]);

  const actionInputsByCheck = useMemo(() => {
    const map = new Map<string, RemediationActionInputs>();
    for (const entry of planInputs?.actions ?? []) {
      const base = registryCheckOf(entry.check);
      if (!map.has(base)) map.set(base, entry);
    }
    return map;
  }, [planInputs]);

  const autoFixChecks = useMemo(() => {
    const set = new Set<string>();
    for (const action of plan?.actions ?? []) {
      if (action.mode === "auto" && action.result?.["validated"] === true) {
        set.add(registryCheckOf(action.check));
      }
    }
    return set;
  }, [plan]);

  const missingInputChecks = useMemo(() => {
    const set = new Set<string>();
    for (const entry of planInputs?.actions ?? []) {
      const base = registryCheckOf(entry.check);
      if (!autoFixChecks.has(base)) continue;
      if (entry.missing.length > 0 || (entry.missingOneOf?.length ?? 0) > 0) {
        set.add(base);
      }
    }
    return set;
  }, [planInputs, autoFixChecks]);

  const shown = useMemo(
    () =>
      view
        ? filterRecommendations(view.recommendations, section, filter, {
            level,
            search,
            autoFixChecks,
            missingInputChecks,
          })
        : [],
    [view, section, filter, level, search, autoFixChecks, missingInputChecks],
  );

  // Walkthrough index derived cleanly from shown list and activeRecId.
  const activeIndex = useMemo(() => {
    if (shown.length === 0) return -1;
    if (!activeRecId) return 0;
    const found = shown.findIndex((item) => item.recommendation.id === activeRecId);
    return found >= 0 ? found : 0;
  }, [shown, activeRecId]);

  const stepTo = (index: number): void => {
    if (index >= 0 && index < shown.length) {
      setActiveRecId(shown[index]!.recommendation.id);
    }
  };

  const stepToNextOpen = (): void => {
    if (shown.length === 0) return;
    for (let offset = 1; offset <= shown.length; offset += 1) {
      const idx = (Math.max(activeIndex, 0) + offset) % shown.length;
      if (OPEN_STATUSES.includes(shown[idx]!.status)) {
        setActiveRecId(shown[idx]!.recommendation.id);
        return;
      }
    }
    // No open item left; advance sequentially if possible.
    if (activeIndex + 1 < shown.length) stepTo(activeIndex + 1);
  };

  const pendingActionsMap = useMemo(() => {
    const map = new Map<string, "dryrun" | "apply" | "verify">();
    for (const job of pendingJobs) map.set(job.actionId, job.mode);
    return map;
  }, [pendingJobs]);

  if (error) return <div style={pageStyle} role="alert">{error}</div>;
  if (!view) return <div style={pageStyle}>Loading the CIS worksheet…</div>;

  const { summary } = view;
  const before = summary.before;
  const sections = [...new Set(view.recommendations.map((item) => item.recommendation.section))];
  const percent = (value: number | null): string => (value === null ? "" : ` (${value}%)`);
  const resolvedCount = summary.compliant + summary.byStatus["accepted-risk"];
  const resolvedPct = summary.inScope > 0 ? Math.round((resolvedCount / summary.inScope) * 100) : 0;

  const remediationBridge: RemediationBridge = {
    enabled: remediationEnabled,
    planId: plan?.plan?.id ?? null,
    planGenerating,
    actionsByCheck,
    actionInputsByCheck,
    allowedChecks,
    canPlan,
    canApply,
    canCreateRun,
    directories,
    onEnsureDirectory: ensureDirectory,
    onRetryDirectory: retryDirectory,
    onGeneratePlan: handleGeneratePlan,
    onToggleAllowlist: handleToggleAllowlist,
    onInputSaved: handleInputSaved,
    onOpenApply: (actions, dryRun) => setApplyModal({ actions, dryRun }),
    onVerifyAction: handleVerifyAction,
    verifyingActionId,
    pendingActions: pendingActionsMap,
    onReassessSections: handleReassessSections,
    reassessing: activeReassess !== null,
  };

  const activeItem = activeIndex >= 0 ? shown[activeIndex] ?? null : null;

  return (
    <div style={pageStyle}>
      <header style={{ display: "flex", justifyContent: "space-between", gap: "16px", flexWrap: "wrap", alignItems: "flex-end" }}>
        <div>
          <h1 style={{ fontSize: "24px", margin: 0 }}>CIS Microsoft 365 benchmark</h1>
          <p style={{ ...mutedStyle, margin: "4px 0 0" }} data-testid="cis-headline">
            {view.tenantName ? `${view.tenantName} · ` : ""}
            {view.benchmarkLabel} · {summary.compliant} of {summary.inScope} that apply are in place{percent(summary.compliantPercent)} ·{" "}
            {summary.byStatus["needs-answer"]} need an answer
          </p>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <a style={primaryButtonStyle as CSSProperties} href={cisReportHref(tenantId, "docx")} download>
            Download report (Word)
          </a>
          <a style={linkButtonStyle} href={cisReportHref(tenantId, "html")} target="_blank" rel="noreferrer">
            Open report (HTML)
          </a>
          <a style={linkButtonStyle} href={cisReportHref(tenantId, "csv")} download>
            Download CSV
          </a>
        </div>
      </header>

      {view.latestRunId === null && (
        <div style={{ ...cardStyle, ...noticeStyle }} role="note">
          This tenant has no finished assessment yet. Run one to fill in what the assessment can read; the rest can be recorded by hand below.
        </div>
      )}

      <section aria-labelledby="cis-summary-heading" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <h2 id="cis-summary-heading" style={{ fontSize: "17px", margin: 0 }}>Where the tenant stands</h2>
        <div style={tileGridStyle}>
          <Tile
            label="In place"
            now={`${summary.compliant} of ${summary.inScope}`}
            before={before ? `${before.compliant} of ${before.inScope}` : null}
          />
          <Tile label="Checked by hand" now={String(summary.byStatus.attested)} />
          <Tile
            label="Not in place"
            now={String(summary.byStatus.fail + summary.byStatus.partial)}
            before={before ? String(before.byOutcome.fail + before.byOutcome.partial) : null}
          />
          <Tile
            label="Needs an answer"
            now={String(summary.byStatus["needs-answer"])}
            before={before ? String(before.byOutcome.review + before.byOutcome["not-assessed"]) : null}
          />
          <Tile label="Accepted risk" now={String(summary.byStatus["accepted-risk"])} />
          <Tile label="Not applicable" now={String(summary.byStatus["not-applicable"])} />
          <Tile label="Not licensed" now={String(summary.byStatus["not-licensed"])} />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "12px", color: "var(--text-soft)" }}>
            <span>Engagement progress (in place + accepted risk)</span>
            <span style={{ fontVariantNumeric: "tabular-nums", fontWeight: 600 }}>
              {resolvedCount} of {summary.inScope} ({resolvedPct}%)
            </span>
          </div>
          <div
            style={{
              height: "8px",
              borderRadius: "999px",
              background: "var(--track, var(--surface))",
              border: "1px solid var(--border)",
              overflow: "hidden",
            }}
            aria-label={`Engagement progress: ${resolvedPct}%`}
          >
            <div
              style={{
                width: `${resolvedPct}%`,
                height: "100%",
                background: "var(--accent)",
                transition: "width 0.2s ease",
              }}
            />
          </div>
        </div>

        {before && (
          <p style={{ ...mutedStyle, margin: 0 }} data-testid="cis-improved">
            {summary.improved} recommendation{summary.improved === 1 ? "" : "s"} brought into place since the baseline.
            {summary.conflicts > 0 ? ` ${summary.conflicts} recorded decision${summary.conflicts === 1 ? "" : "s"} disagree with the latest assessment.` : ""}
          </p>
        )}

        <div style={{ display: "flex", gap: "16px", flexWrap: "wrap", alignItems: "flex-end", justifyContent: "space-between" }}>
          {view.runs.length > 0 && (
            <label style={{ ...labelStyle, minWidth: "280px", maxWidth: "420px" }}>
              Compare against (baseline)
              <select
                style={inputStyle}
                value={view.baselineIsDefault ? "" : (view.baselineRunId ?? "")}
                onChange={(event) => void chooseBaseline(event.target.value)}
              >
                <option value="">Oldest assessment (default)</option>
                {view.runs.map((run) => (
                  <option key={run.id} value={run.id}>{runLabel(run)}</option>
                ))}
              </select>
            </label>
          )}

          {remediationEnabled && view.latestRunId !== null && (
            <div
              style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}
              data-testid="cis-plan-bar"
            >
              <span style={mutedStyle}>
                {plan
                  ? `Remediation plan ready (${plan.plan.createdAt.slice(0, 16).replace("T", " ")} UTC) · ${autoFixChecks.size} validated auto-fix${autoFixChecks.size === 1 ? "" : "es"}${
                      planInputs && planInputs.missingCount > 0 ? ` · ${planInputs.missingCount} waiting on inputs` : ""
                    }`
                  : "No remediation plan loaded yet"}
              </span>
              {canPlan && (
                <button
                  type="button"
                  style={plan ? buttonStyle : primaryButtonStyle}
                  disabled={planGenerating}
                  onClick={() => void handleGeneratePlan()}
                  data-testid="cis-refresh-plan-button"
                >
                  {planGenerating ? "Preparing plan…" : plan ? "Refresh remediation plan" : "Prepare remediation plan"}
                </button>
              )}
            </div>
          )}
        </div>

        {baselineMessage && <span style={mutedStyle} role="alert">{baselineMessage}</span>}
        {remediationNotice && (
          <div style={{ ...cardStyle, ...noticeStyle, padding: "10px 14px" }} role="status" data-testid="cis-remediation-notice">
            {remediationNotice}
          </div>
        )}
      </section>

      <section aria-labelledby="cis-recommendations-heading" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "flex-end" }}>
          <h2 id="cis-recommendations-heading" style={{ fontSize: "17px", margin: 0, flex: "1 1 auto" }}>
            Recommendations ({shown.length})
          </h2>

          <div style={{ display: "flex", gap: "4px" }} role="group" aria-label="View mode">
            <button
              type="button"
              style={viewMode === "list" ? primaryButtonStyle : buttonStyle}
              onClick={() => setViewMode("list")}
              data-testid="mode-list"
            >
              List view
            </button>
            <button
              type="button"
              style={viewMode === "walkthrough" ? primaryButtonStyle : buttonStyle}
              onClick={() => {
                setViewMode("walkthrough");
                if (shown.length > 0 && !activeRecId) {
                  const firstOpen = shown.find((item) => OPEN_STATUSES.includes(item.status)) ?? shown[0];
                  if (firstOpen) setActiveRecId(firstOpen.recommendation.id);
                }
              }}
              data-testid="mode-walkthrough"
            >
              Walkthrough
            </button>
          </div>

          <label style={labelStyle}>
            Search
            <input
              type="search"
              style={{ ...inputStyle, minWidth: "180px" }}
              placeholder="CIS ID, title, check…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <label style={labelStyle}>
            Section
            <select style={inputStyle} value={section} onChange={(event) => setSection(event.target.value)}>
              <option value="all">All sections</option>
              {sections.map((key) => (
                <option key={key} value={key}>{`${key}. ${CIS_SECTIONS[key] ?? "Other"}`}</option>
              ))}
            </select>
          </label>
          <label style={labelStyle}>
            Level
            <select style={inputStyle} value={level} onChange={(event) => setLevel(event.target.value as LevelFilter)}>
              <option value="all">All levels</option>
              <option value="1">Level 1</option>
              <option value="2">Level 2</option>
            </select>
          </label>
          <label style={labelStyle}>
            Show
            <select style={inputStyle} value={filter} onChange={(event) => setFilter(event.target.value as RecommendationFilter)}>
              {(Object.keys(FILTER_LABELS) as RecommendationFilter[]).map((key) => (
                <option key={key} value={key}>{FILTER_LABELS[key]}</option>
              ))}
            </select>
          </label>
        </div>

        {shown.length === 0 && <div style={mutedStyle}>No recommendation matches this filter.</div>}

        {viewMode === "walkthrough" && activeItem && (
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }} data-testid="cis-walkthrough-view">
            <div
              style={{
                ...cardStyle,
                padding: "10px 16px",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "12px",
                flexWrap: "wrap",
              }}
            >
              <span style={{ fontSize: "13px", fontWeight: 600, fontVariantNumeric: "tabular-nums" }} data-testid="walkthrough-counter">
                {activeIndex + 1} of {shown.length} · Section {activeItem.recommendation.section} ({CIS_SECTIONS[activeItem.recommendation.section] ?? "Other"})
              </span>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  style={buttonStyle}
                  disabled={activeIndex <= 0}
                  onClick={() => stepTo(activeIndex - 1)}
                  data-testid="walkthrough-prev"
                >
                  ← Previous
                </button>
                <button
                  type="button"
                  style={buttonStyle}
                  disabled={activeIndex >= shown.length - 1}
                  onClick={() => stepTo(activeIndex + 1)}
                  data-testid="walkthrough-next"
                >
                  Next →
                </button>
                <button
                  type="button"
                  style={primaryButtonStyle}
                  onClick={stepToNextOpen}
                  data-testid="walkthrough-next-open"
                >
                  Next open →
                </button>
              </div>
            </div>

            <RecommendationCard
              key={activeItem.recommendation.id}
              tenantId={tenantId}
              view={activeItem}
              fetcher={fetcher}
              onSaved={() => void load()}
              alwaysOpen
              onSaveAndNext={stepToNextOpen}
              onOpenFindingDetail={setDetailDrawer}
              remediation={remediationBridge}
            />
          </div>
        )}

        {viewMode === "list" &&
          shown.map((item) => (
            <RecommendationCard
              key={item.recommendation.id}
              tenantId={tenantId}
              view={item}
              fetcher={fetcher}
              onSaved={() => void load()}
              onOpenFindingDetail={setDetailDrawer}
              remediation={remediationBridge}
            />
          ))}
      </section>

      {detailDrawer && (
        <CisFindingDetailDrawer
          recommendationId={detailDrawer.recommendationId}
          recommendationTitle={detailDrawer.recommendationTitle}
          finding={detailDrawer.finding}
          baselineFinding={detailDrawer.baselineFinding}
          canLoadLive={remediationEnabled}
          directories={directories}
          onEnsureDirectory={ensureDirectory}
          onRetryDirectory={retryDirectory}
          onClose={() => setDetailDrawer(null)}
        />
      )}

      {applyModal && plan?.plan?.id && (
        <ApplyActionDialog
          planId={plan.plan.id}
          tenantId={tenantId}
          actions={applyModal.actions}
          initialDryRun={applyModal.dryRun}
          fetcher={fetcher}
          onApplied={(result) => {
            setRemediationNotice(
              result.dryRun
                ? "Dry run queued — connecting to tenant to preview changes (usually 15–45s). Preview will appear on the card automatically."
                : "Remediation apply queued — applying and verifying on tenant. Results will appear automatically.",
            );
            watchActions(result.planId, applyModal.actions, result.dryRun ? "dryrun" : "apply");
          }}
          onClose={() => setApplyModal(null)}
        />
      )}
    </div>
  );
}
