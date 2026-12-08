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
  type CisDecisionRecord,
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
  saveCisDecisionsBulk,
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
import { CisFindingDetailDrawer } from "./CisFindingDetailDrawer";
import { CisInlineRemediation, type CisRemediationFeedback, type DirectoryMap } from "./CisInlineRemediation";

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
  const defaultDecision: CisDecision =
    view.current.outcome === "pass"
      ? "not-applicable"
      : view.current.outcome === "fail" || view.current.outcome === "partial"
        ? "accepted-risk"
        : "implemented";
  return { decision: defaultDecision, justification: "", evidence: [], owner: null, reviewDate: null };
}

function isSettledAutomatically(view: CisRecommendationView): boolean {
  return (
    view.decision === null &&
    view.statusSource === "automated" &&
    (view.status === "pass" || view.status === "not-licensed" || view.status === "not-applicable")
  );
}

function normalizeEvidence(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

function isDecisionDirty(
  answer: CisDecisionInput,
  evidenceText: string,
  saved: CisRecommendationView["decision"],
): boolean {
  if (!saved) return true;
  if (answer.decision !== saved.decision) return true;
  if (answer.justification.trim() !== saved.justification.trim()) return true;
  const owner = answer.decision === "accepted-risk" ? (answer.owner?.trim() ?? "") : "";
  if (owner !== (saved.owner ?? "")) return true;
  const reviewDate = answer.decision === "accepted-risk" ? (answer.reviewDate ?? "") : "";
  if (reviewDate !== (saved.reviewDate ?? "")) return true;
  const evidence = normalizeEvidence(evidenceText);
  if (evidence.length !== saved.evidence.length) return true;
  return evidence.some((line, index) => line !== saved.evidence[index]);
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
const savedButtonStyle: CSSProperties = {
  ...buttonStyle,
  background: "var(--success-soft)",
  color: "var(--success-text)",
  border: "1px solid var(--success)",
  cursor: "default",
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
  readonly planStale: boolean;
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
  readonly feedbackByRec: ReadonlyMap<string, CisRemediationFeedback>;
  readonly onReassessSections: (sections: readonly string[]) => Promise<void>;
  readonly reassessing: boolean;
}

interface FindingDetailSelection {
  readonly recommendationId: string;
  readonly recommendationTitle: string;
  readonly finding: CisFinding;
  readonly baselineFinding: CisFinding | null;
  readonly allFindings: readonly CisFinding[];
  readonly beforeFindings: readonly CisFinding[];
  readonly decision: CisDecisionRecord | null;
}

function RecommendationCard({
  tenantId,
  view,
  fetcher,
  onSaved,
  defaultOpen = false,
  alwaysOpen = false,
  selected = false,
  onToggleSelect,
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
  selected?: boolean;
  onToggleSelect?: (recommendationId: string, shiftKey: boolean) => void;
  onSaveAndNext?: () => void;
  onOpenFindingDetail: (selection: FindingDetailSelection) => void;
  remediation: RemediationBridge;
}): ReactElement {
  const [open, setOpen] = useState(defaultOpen || alwaysOpen);
  const [showOverrideForm, setShowOverrideForm] = useState(false);
  const [answer, setAnswer] = useState<CisDecisionInput>(() => initialDecision(view));
  const [evidenceText, setEvidenceText] = useState(() => initialDecision(view).evidence.join("\n"));
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const decisionFormRef = useRef<HTMLDivElement | null>(null);
  const reasonInputRef = useRef<HTMLTextAreaElement | null>(null);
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
  const dirty = isDecisionDirty(answer, evidenceText, view.decision);
  const isUnchangedSaved = justSaved || (view.decision !== null && !dirty);
  const saveDisabled = saving || missingReason || isUnchangedSaved;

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
  const activePendingKind = useMemo(() => {
    for (const act of recActions) {
      const kind = remediation.pendingActions.get(act.id);
      if (kind) return kind;
    }
    return null;
  }, [recActions, remediation.pendingActions]);
  const recFeedback = remediation.feedbackByRec.get(recommendation.id) ?? null;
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
      const evidence = normalizeEvidence(evidenceText);
      const payload: CisDecisionInput = {
        ...answer,
        owner: answer.decision === "accepted-risk" ? answer.owner : null,
        reviewDate: answer.decision === "accepted-risk" ? answer.reviewDate : null,
        evidence,
      };
      await saveCisDecision(tenantId, recommendation.id, payload, fetcher);
      setJustSaved(true);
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
      setJustSaved(false);
      onSaved();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  const updateAnswer = (next: CisDecisionInput): void => {
    setJustSaved(false);
    setMessage(null);
    setAnswer(next);
  };

  return (
    <article
      style={{
        ...cardStyle,
        ...(selected ? { border: "1px solid var(--accent)", boxShadow: "0 0 0 1px var(--accent)" } : {}),
        ...(view.status === "not-applicable" && !isExpanded ? { opacity: 0.85 } : {}),
      }}
      data-testid={`recommendation-${recommendation.id}`}
    >
      <div style={{ display: "flex", gap: "10px", alignItems: "flex-start", width: "100%" }}>
        {onToggleSelect && !alwaysOpen && (
          <input
            type="checkbox"
            checked={selected}
            aria-label={`Select ${recommendation.id}`}
            data-testid={`select-rec-${recommendation.id}`}
            style={{ marginTop: "4px", cursor: "pointer", flexShrink: 0 }}
            onClick={(event) => {
              event.stopPropagation();
              onToggleSelect(recommendation.id, event.shiftKey);
            }}
            onChange={() => {
              // Handled in onClick so shiftKey is available for range selection.
            }}
          />
        )}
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
            {remediation.enabled && activePendingKind === "apply" && (
              <span style={{ ...chipStyle, background: "var(--accent-soft)", color: "var(--accent-text)", border: "1px solid var(--accent)" }}>
                Applying fix…
              </span>
            )}
            {remediation.enabled && activePendingKind === "dryrun" && (
              <span style={{ ...chipStyle, background: "var(--accent-soft)", color: "var(--accent-text)", border: "1px solid var(--accent)" }}>
                Dry run…
              </span>
            )}
            {remediation.enabled && recFeedback?.phase === "queued-reassess" && (
              <span style={{ ...chipStyle, background: "var(--accent-soft)", color: "var(--accent-text)", border: "1px solid var(--accent)" }}>
                Applied (re-assess queued)
              </span>
            )}
            {remediation.enabled && recFeedback?.phase === "ready-reassess" && (
              <span style={{ ...chipStyle, background: "var(--accent-soft)", color: "var(--accent-text)", border: "1px solid var(--accent)" }}>
                Applied (ready to re-assess)
              </span>
            )}
            {remediation.enabled && recFeedback?.phase === "reassessing" && (
              <span style={{ ...chipStyle, background: "var(--accent-soft)", color: "var(--accent-text)", border: "1px solid var(--accent)" }}>
                Re-assessing…
              </span>
            )}
            {remediation.enabled && recFeedback?.phase === "passed" && (
              <span style={{ ...chipStyle, background: "var(--success-soft)", color: "var(--success-text)", border: "1px solid var(--success)" }}>
                Confirmed pass
              </span>
            )}
            {remediation.enabled && recFeedback?.phase === "still-open" && (
              <span style={{ ...chipStyle, background: "var(--warn-soft, var(--surface))", color: "var(--warn-text, var(--text))", border: "1px solid var(--warn, var(--border))" }}>
                Still open after fix
              </span>
            )}
            {remediation.enabled && hasValidatedAuto && OPEN_STATUSES.includes(view.status) && !activePendingKind && !recFeedback && (
              <span style={{ ...chipStyle, background: "var(--accent-soft)", color: "var(--accent-text)", border: "1px solid var(--accent)" }}>
                Auto-fixable
              </span>
            )}
            {remediation.enabled && hasMissingInputs && OPEN_STATUSES.includes(view.status) && (
              <span style={{ ...chipStyle, background: "var(--warn-soft, var(--surface))", color: "var(--warn-text, var(--text))" }}>
                Needs input
              </span>
            )}
            {remediation.enabled && hasAppliedAction && !recFeedback && !activePendingKind && OPEN_STATUSES.includes(view.status) && (
              <span style={{ ...chipStyle, background: "var(--warn-soft, var(--surface))", color: "var(--warn-text, var(--text))", border: "1px solid var(--warn, var(--border))" }}>
                Fix applied (re-assess pending)
              </span>
            )}
            {view.decision && view.status !== "not-applicable" && view.status !== "accepted-risk" && (
              <span style={chipStyle}>Decision recorded</span>
            )}
            {view.conflict && (
              <span style={{ ...chipStyle, background: "var(--warn-soft, var(--surface))", color: "var(--warn-text, var(--text))" }}>
                Look again
              </span>
            )}
          </span>
        </button>
        {current.findings.length > 0 && (
          <button
            type="button"
            style={{ ...buttonStyle, fontSize: "12px", padding: "3px 10px", flexShrink: 0 }}
            onClick={(event) => {
              event.stopPropagation();
              const primary = current.findings[0]!;
              const beforePrimary =
                beforeByFindingKey.get(primary.checkId) ??
                beforeByFindingKey.get(registryCheckOf(primary.checkId)) ??
                null;
              onOpenFindingDetail({
                recommendationId: recommendation.id,
                recommendationTitle: recommendation.title,
                finding: primary,
                baselineFinding: beforePrimary,
                allFindings: current.findings,
                beforeFindings: view.beforeFindings ?? [],
                decision: view.decision,
              });
            }}
            data-testid={`open-evidence-${recommendation.id}`}
          >
            Evidence{current.findings.length > 1 ? ` (${current.findings.length})` : ""}
          </button>
        )}
      </div>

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
                            {(finding.collectedAt || finding.evidence?.source) && (
                              <div style={{ marginTop: "2px", fontSize: "11px", color: "var(--text-soft)" }}>
                                {[
                                  finding.collectedAt
                                    ? `Collected ${finding.collectedAt.slice(0, 16).replace("T", " ")} UTC`
                                    : null,
                                  finding.evidence?.source ? `Source: ${finding.evidence.source}` : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </div>
                            )}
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
                              const preview = raw.length > 130 ? `${raw.slice(0, 125).trimEnd()}…` : raw;
                              return (
                                <div style={{ display: "flex", flexDirection: "column", gap: "4px", alignItems: "flex-start" }}>
                                  <div>{preview || "—"}</div>
                                  <button
                                    type="button"
                                    style={{ ...buttonStyle, fontSize: "11px", padding: "2px 8px" }}
                                    onClick={() =>
                                      onOpenFindingDetail({
                                        recommendationId: recommendation.id,
                                        recommendationTitle: recommendation.title,
                                        finding,
                                        baselineFinding: beforeFinding ?? null,
                                        allFindings: current.findings,
                                        beforeFindings: view.beforeFindings ?? [],
                                        decision: view.decision,
                                      })
                                    }
                                    data-testid={`finding-detail-open-${finding.checkId}`}
                                  >
                                    {finding.evidence?.raw !== undefined ? "Inspect evidence →" : "View evidence →"}
                                  </button>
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
              planStale={remediation.planStale}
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
              feedback={recFeedback}
              onReassessSections={remediation.onReassessSections}
              reassessing={remediation.reassessing}
              onExcludeControl={(decision) => {
                setShowOverrideForm(true);
                updateAnswer({ ...answer, decision });
                setTimeout(() => {
                  decisionFormRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
                  reasonInputRef.current?.focus();
                }, 0);
              }}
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
            <div
              ref={decisionFormRef}
              style={{ display: "flex", flexDirection: "column", gap: "10px", paddingTop: "8px", borderTop: "1px solid var(--border)" }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                <div style={{ fontSize: "13px", fontWeight: 700 }}>
                  Customer decision &amp; exclusions
                </div>
                <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    style={
                      answer.decision === "accepted-risk"
                        ? { ...buttonStyle, fontSize: "12px", padding: "4px 10px", border: "1px solid var(--accent)", background: "var(--accent-soft)", color: "var(--accent-text)" }
                        : { ...buttonStyle, fontSize: "12px", padding: "4px 10px" }
                    }
                    onClick={() => {
                      updateAnswer({ ...answer, decision: "accepted-risk" });
                      reasonInputRef.current?.focus();
                    }}
                    data-testid={`quick-accept-risk-${recommendation.id}`}
                  >
                    Accept risk (customer declined)
                  </button>
                  <button
                    type="button"
                    style={
                      answer.decision === "not-applicable"
                        ? { ...buttonStyle, fontSize: "12px", padding: "4px 10px", border: "1px solid var(--accent)", background: "var(--accent-soft)", color: "var(--accent-text)" }
                        : { ...buttonStyle, fontSize: "12px", padding: "4px 10px" }
                    }
                    onClick={() => {
                      updateAnswer({ ...answer, decision: "not-applicable" });
                      reasonInputRef.current?.focus();
                    }}
                    data-testid={`quick-not-applicable-${recommendation.id}`}
                  >
                    Exclude (Not applicable)
                  </button>
                </div>
              </div>
              <p style={{ ...mutedStyle, margin: 0 }}>
                {answer.decision === "accepted-risk"
                  ? "Accepted risk documents that the customer chose not to implement this control, clears it from the open work queue, and includes the reason in the CIS report."
                  : answer.decision === "not-applicable"
                    ? "Not applicable excludes this control from this tenant's in-scope compliance score and clears it from the open work queue."
                    : answer.decision === "implemented"
                      ? "Implemented attests that this control was configured or verified manually outside automated checks."
                      : "Not implemented records that the control remains open."}
              </p>
              <div style={gridStyle}>
                <label style={labelStyle}>
                  Decision
                  <select
                    style={inputStyle}
                    value={answer.decision}
                    onChange={(event) => updateAnswer({ ...answer, decision: event.target.value as CisDecision })}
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
                        onChange={(event) => updateAnswer({ ...answer, owner: event.target.value || null })}
                      />
                    </label>
                    <label style={labelStyle}>
                      Revisit on (optional)
                      <input
                        type="date"
                        style={inputStyle}
                        value={answer.reviewDate ?? ""}
                        onChange={(event) => updateAnswer({ ...answer, reviewDate: event.target.value || null })}
                      />
                    </label>
                  </>
                )}
              </div>
              <label style={labelStyle}>
                {needsReason ? "Reason (required)" : "Notes (optional)"}
                <textarea
                  ref={reasonInputRef}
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
                  onChange={(event) => updateAnswer({ ...answer, justification: event.target.value })}
                />
              </label>
              <label style={labelStyle}>
                Evidence references (optional, one per line)
                <textarea
                  style={{ ...inputStyle, minHeight: "52px", resize: "vertical" }}
                  placeholder="e.g. Ticket #1234 or screenshot filename"
                  value={evidenceText}
                  onChange={(event) => {
                    setJustSaved(false);
                    setMessage(null);
                    setEvidenceText(event.target.value);
                  }}
                />
              </label>
              <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
                <button
                  type="button"
                  style={
                    isUnchangedSaved
                      ? savedButtonStyle
                      : saving || missingReason
                        ? { ...primaryButtonStyle, opacity: 0.45, cursor: "not-allowed" }
                        : primaryButtonStyle
                  }
                  disabled={saveDisabled}
                  onClick={() => void save(false)}
                  data-testid={`save-decision-${recommendation.id}`}
                >
                  {saving
                    ? "Saving…"
                    : isUnchangedSaved
                      ? "Saved ✓"
                      : view.decision
                        ? "Save changes"
                        : "Save decision"}
                </button>
                {onSaveAndNext && (
                  <button
                    type="button"
                    style={saving || missingReason ? { ...buttonStyle, opacity: 0.45, cursor: "not-allowed" } : buttonStyle}
                    disabled={saving || missingReason}
                    onClick={() => void save(true)}
                    data-testid={`save-and-next-${recommendation.id}`}
                  >
                    Save &amp; next →
                  </button>
                )}
                {!alwaysOpen && isUnchangedSaved && (
                  <button
                    type="button"
                    style={buttonStyle}
                    onClick={() => setOpen(false)}
                    data-testid={`collapse-rec-${recommendation.id}`}
                  >
                    Collapse
                  </button>
                )}
                {view.decision && (
                  <button type="button" style={buttonStyle} disabled={saving} onClick={() => void clear()}>
                    Clear decision
                  </button>
                )}
                {missingReason && <span style={mutedStyle}>Write the reason down to save this decision.</span>}
                {message && (
                  <span
                    style={
                      message === "Saved."
                        ? { ...chipStyle, background: "var(--success-soft)", color: "var(--success-text)", border: "1px solid var(--success)" }
                        : mutedStyle
                    }
                    role="status"
                  >
                    {message}
                  </span>
                )}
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
  const viewRef = useRef(view);
  viewRef.current = view;
  const [error, setError] = useState<string | null>(null);
  const [section, setSection] = useState("all");
  const [level, setLevel] = useState<LevelFilter>("all");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<RecommendationFilter>("all");
  const [viewMode, setViewMode] = useState<"list" | "walkthrough">("list");
  const [activeRecId, setActiveRecId] = useState<string | null>(null);
  const [baselineMessage, setBaselineMessage] = useState<string | null>(null);

  // Bulk decision selection & action bar state (list view).
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const lastClickedIdRef = useRef<string | null>(null);
  const [bulkDecision, setBulkDecision] = useState<CisDecision | "clear">("not-applicable");
  const [bulkReason, setBulkReason] = useState("");
  const [bulkOwner, setBulkOwner] = useState("");
  const [bulkReviewDate, setBulkReviewDate] = useState("");
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);

  // Inline remediation state (loaded once per tenant when remediationEnabled).
  const [plan, setPlan] = useState<RemediationPlanResponse | null>(null);
  const [planInputs, setPlanInputs] = useState<RemediationPlanInputs | null>(null);
  const [allowedChecks, setAllowedChecks] = useState<ReadonlySet<string>>(new Set());
  const allowedChecksRef = useRef<ReadonlySet<string>>(allowedChecks);
  allowedChecksRef.current = allowedChecks;
  const allowlistMutexRef = useRef<Promise<void>>(Promise.resolve());
  const [planGenerating, setPlanGenerating] = useState(false);
  const [remediationNotice, setRemediationNotice] = useState<string | null>(null);
  const [remediationFeedback, setRemediationFeedback] = useState<ReadonlyMap<string, CisRemediationFeedback>>(new Map());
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
  const pendingJobsRef = useRef(pendingJobs);
  pendingJobsRef.current = pendingJobs;
  // Accumulates finished applies so multiple queued fixes trigger ONE combined re-assessment.
  const completedApplyBatchRef = useRef<{
    sections: Set<string>;
    trackedChecks: Map<string, { readonly recommendationId: string; readonly checkId: string }>;
    messages: string[];
  }>({ sections: new Set(), trackedChecks: new Map(), messages: [] });
  // Holds sections/checks that finished applying while an earlier re-assessment was already running.
  const queuedReassessRef = useRef<{
    sections: Set<string>;
    trackedChecks: Map<string, { readonly recommendationId: string; readonly checkId: string }>;
    messages: string[];
  }>({ sections: new Set(), trackedChecks: new Map(), messages: [] });
  const [activeReassess, setActiveReassess] = useState<{
    readonly runId: string;
    readonly sections: readonly string[];
    readonly status: string;
    readonly refreshPlanAfter?: boolean;
    readonly trackedChecks?: ReadonlyArray<{ readonly recommendationId: string; readonly checkId: string }>;
  } | null>(null);
  const activeReassessRef = useRef(activeReassess);
  activeReassessRef.current = activeReassess;
  // Opt-in auto re-assessment after applying fixes; defaults to false so applying multiple fixes
  // sequentially never triggers back-to-back full section assessments until the operator clicks Re-assess.
  const [autoReassess, setAutoReassess] = useState(false);
  const autoReassessRef = useRef(autoReassess);
  autoReassessRef.current = autoReassess;
  const [pendingReassess, setPendingReassess] = useState<{
    readonly sections: readonly string[];
    readonly trackedChecks: ReadonlyArray<{ readonly recommendationId: string; readonly checkId: string }>;
  } | null>(null);
  const pendingReassessRef = useRef(pendingReassess);
  pendingReassessRef.current = pendingReassess;
  const [detailDrawer, setDetailDrawer] = useState<FindingDetailSelection | null>(null);

  // Lazy directory cache for all tenant object pickers (groups, users, mailboxes, sites, domains).
  const [directories, setDirectories] = useState<Partial<Record<RemediationInputPicker, DirectoryState>>>({});
  const requestedDirsRef = useRef<Set<RemediationInputPicker>>(new Set());

  const load = useCallback(async (): Promise<CisWorksheetView | null> => {
    try {
      setError(null);
      const loaded = await getCisWorksheet(tenantId, fetcher);
      setView(loaded);
      return loaded;
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
      return null;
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

  const startReassessSections = useCallback(
    async (
      sections: readonly string[],
      options?: {
        readonly refreshPlanAfter?: boolean;
        readonly noticePrefix?: string;
        readonly trackedChecks?: ReadonlyArray<{ readonly recommendationId: string; readonly checkId: string }>;
      },
    ): Promise<void> => {
      if (!options?.noticePrefix) setRemediationNotice(null);
      try {
        const started = await startSectionReassessment(tenantId, sections, fetcher);
        setActiveReassess({
          runId: started.runId,
          sections,
          status: started.status,
          refreshPlanAfter: options?.refreshPlanAfter,
          trackedChecks: options?.trackedChecks,
        });
        if (options?.trackedChecks && options.trackedChecks.length > 0) {
          setRemediationFeedback((prev) => {
            const nextMap = new Map(prev);
            for (const tracked of options.trackedChecks!) {
              nextMap.set(tracked.recommendationId, { phase: "reassessing", sections });
            }
            return nextMap;
          });
        }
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
            const { sections: doneSections, refreshPlanAfter, trackedChecks } = activeReassess;
            const failed = next.status.toLowerCase() === "failed";
            setActiveReassess(null);
            setRemediationNotice(
              failed
                ? `Re-assessment of ${doneSections.join(", ")} failed. Check Runs for details.`
                : refreshPlanAfter && canPlan
                  ? `Re-assessment of ${doneSections.join(", ")} finished (${next.status}). Updating worksheet and syncing remediation plan…`
                  : `Re-assessment of ${doneSections.join(", ")} finished (${next.status}). Worksheet updated.`,
            );
            const updatedView = await load();
            const outcomeSummaries: string[] = [];
            if (!failed && trackedChecks && trackedChecks.length > 0 && updatedView) {
              const updates: Array<readonly [string, CisRemediationFeedback]> = [];
              for (const tracked of trackedChecks) {
                const rec = updatedView.recommendations.find((r) => r.recommendation.id === tracked.recommendationId);
                if (!rec) continue;
                if (rec.status === "pass" || rec.current.outcome === "pass") {
                  updates.push([tracked.recommendationId, { phase: "passed", checkId: tracked.checkId }]);
                  outcomeSummaries.push(`CIS ${rec.recommendation.id} confirmed passing.`);
                } else {
                  updates.push([tracked.recommendationId, { phase: "still-open", checkId: tracked.checkId }]);
                  outcomeSummaries.push(
                    `CIS ${rec.recommendation.id} still reports ${CIS_STATUS_LABELS[rec.status]} — expand card to see remaining check(s).`,
                  );
                }
              }
              setRemediationFeedback((prev) => {
                const nextMap = new Map(prev);
                for (const [recId, fb] of updates) nextMap.set(recId, fb);
                return nextMap;
              });
            } else if (failed && trackedChecks && trackedChecks.length > 0) {
              setRemediationFeedback((prev) => {
                const nextMap = new Map(prev);
                for (const tracked of trackedChecks) nextMap.delete(tracked.recommendationId);
                return nextMap;
              });
            }
            const outcomePrefix = outcomeSummaries.length > 0 ? `${outcomeSummaries.join(" ")} ` : "";
            const hasMorePendingApplies = pendingJobsRef.current.some((job) => job.mode === "apply");
            const queuedFollowUp = queuedReassessRef.current;
            if (!failed && !hasMorePendingApplies && queuedFollowUp.sections.size > 0 && canCreateRun) {
              const followSections = [...queuedFollowUp.sections];
              const followTracked = [...queuedFollowUp.trackedChecks.values()];
              const followPrefix = [outcomePrefix.trim(), ...queuedFollowUp.messages].filter(Boolean).join(" ");
              queuedReassessRef.current = { sections: new Set(), trackedChecks: new Map(), messages: [] };
              await startReassessSections(followSections, {
                refreshPlanAfter: canPlan,
                noticePrefix: followPrefix || undefined,
                trackedChecks: followTracked,
              });
            } else if (!failed && !hasMorePendingApplies && refreshPlanAfter && canPlan) {
              await refreshMergedPlan(
                (actionCount) =>
                  `${outcomePrefix}Re-assessment of ${doneSections.join(", ")} finished (${next.status}). Worksheet and remediation plan updated (${actionCount} actions).`,
              );
            } else {
              if (outcomePrefix) {
                setRemediationNotice(
                  `${outcomePrefix}Re-assessment of ${doneSections.join(", ")} finished (${next.status}). Worksheet updated.`,
                );
              }
              if (!hasMorePendingApplies) {
                await loadRemediation();
              }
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
  }, [activeReassess, fetcher, load, loadRemediation, canPlan, canCreateRun, refreshMergedPlan, startReassessSections]);

  const ensureChecksAllowed = useCallback(
    async (checks: readonly string[]): Promise<void> => {
      const run = async (): Promise<void> => {
        const current = allowedChecksRef.current;
        const missing = checks.filter((check) => !current.has(check));
        if (missing.length === 0) return;
        const next = new Set(current);
        for (const check of missing) next.add(check);
        const saved = await saveRemediationAllowlist(tenantId, [...next].sort(), fetcher);
        const updated = new Set((saved.checks ?? []).map((entry) => entry.check));
        allowedChecksRef.current = updated;
        setAllowedChecks(updated);
      };
      const chained = allowlistMutexRef.current.then(run, run);
      allowlistMutexRef.current = chained.catch(() => undefined);
      return chained;
    },
    [tenantId, fetcher],
  );

  const handleToggleAllowlist = useCallback(
    async (check: string, allowed: boolean): Promise<void> => {
      const run = async (): Promise<void> => {
        const next = new Set(allowedChecksRef.current);
        if (allowed) next.add(check);
        else next.delete(check);
        const saved = await saveRemediationAllowlist(tenantId, [...next].sort(), fetcher);
        const updated = new Set((saved.checks ?? []).map((entry) => entry.check));
        allowedChecksRef.current = updated;
        setAllowedChecks(updated);
      };
      const chained = allowlistMutexRef.current.then(run, run);
      allowlistMutexRef.current = chained.catch(() => undefined);
      return chained;
    },
    [tenantId, fetcher],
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

  const handleReassessSections = useCallback(
    (sections: readonly string[]): Promise<void> => {
      const currentPending = pendingReassessRef.current;
      let trackedFromPending: ReadonlyArray<{ readonly recommendationId: string; readonly checkId: string }> | undefined;
      if (currentPending) {
        const ran = new Set(sections);
        const remainingSections = currentPending.sections.filter((sec) => !ran.has(sec));
        trackedFromPending = currentPending.trackedChecks;
        setPendingReassess(
          remainingSections.length === 0 ? null : { sections: remainingSections, trackedChecks: currentPending.trackedChecks },
        );
      }
      return startReassessSections(sections, {
        refreshPlanAfter: canPlan,
        ...(trackedFromPending && trackedFromPending.length > 0 ? { trackedChecks: trackedFromPending } : {}),
      });
    },
    [startReassessSections, canPlan],
  );

  const handleReassessPending = useCallback(async (): Promise<void> => {
    if (!pendingReassess || pendingReassess.sections.length === 0) return;
    const { sections: pendingSections, trackedChecks } = pendingReassess;
    setPendingReassess(null);
    await startReassessSections(pendingSections, {
      refreshPlanAfter: canPlan,
      trackedChecks,
    });
  }, [pendingReassess, startReassessSections, canPlan]);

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
        const appliedChecks: string[] = [];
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
              const appliedOk =
                current.state === "applied" || (current.state === "skipped" && current.error === "already-compliant");
              if (appliedOk) appliedChecks.push(check);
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
                    ? `Applied ${check}.`
                    : current.state === "skipped" && current.error === "already-compliant"
                      ? `${check} is already compliant on the tenant.`
                      : `Remediation for ${check} finished (${current.state}${current.error ? `: ${current.error}` : ""}).`,
                );
              }
            } else {
              finishedMessages.push(`Verification finished for ${check}.`);
            }
            return false;
          }
          if (now - job.startedAt >= 600_000) {
            changed = true;
            return false;
          }
          return true;
        });
        if (changed) {
          pendingJobsRef.current = remaining;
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
          if (plan?.plan?.id) await loadPlanInputs(plan.plan.id);

          const batch = completedApplyBatchRef.current;
          const newlyAffectedRecIds: string[] = [];
          if (appliedChecks.length > 0 || breakGlassUpdated) {
            if (breakGlassUpdated) batch.sections.add("Security");
            const currentRecs = viewRef.current?.recommendations ?? [];
            for (const check of appliedChecks) {
              for (const rec of currentRecs) {
                if (rec.recommendation.checkIds.some((id) => registryCheckOf(id) === check)) {
                  batch.trackedChecks.set(rec.recommendation.id, {
                    recommendationId: rec.recommendation.id,
                    checkId: check,
                  });
                  newlyAffectedRecIds.push(rec.recommendation.id);
                  for (const sec of rec.assessmentSections ?? []) batch.sections.add(sec);
                }
              }
            }
            batch.messages.push(summaryMsg);
          }

          const remainingApplies = remaining.filter((job) => job.mode === "apply").length;
          if (remainingApplies > 0) {
            if (newlyAffectedRecIds.length > 0) {
              setRemediationFeedback((prev) => {
                const nextMap = new Map(prev);
                for (const recId of newlyAffectedRecIds) {
                  nextMap.set(recId, { phase: "queued-reassess", pendingCount: remainingApplies });
                }
                return nextMap;
              });
            }
            setRemediationNotice(
              autoReassessRef.current
                ? `${summaryMsg} Waiting for ${remainingApplies} remaining queued fix${remainingApplies === 1 ? "" : "es"} before running one combined re-assessment…`
                : `${summaryMsg} Waiting for ${remainingApplies} remaining queued fix${remainingApplies === 1 ? "" : "es"}…`,
            );
          } else if (batch.sections.size > 0 && canCreateRun) {
            const sectionsToRun = [...batch.sections];
            const trackedChecks = [...batch.trackedChecks.values()];
            const combinedNotice = batch.messages.join(" ");
            completedApplyBatchRef.current = { sections: new Set(), trackedChecks: new Map(), messages: [] };
            if (!autoReassessRef.current) {
              // Batch fixes into the sticky banner instead of launching back-to-back section assessments.
              setPendingReassess((prev) => {
                const mergedSections = new Set(prev?.sections ?? []);
                for (const sec of sectionsToRun) mergedSections.add(sec);
                const mergedTracked = new Map(
                  (prev?.trackedChecks ?? []).map((item) => [item.recommendationId, item] as const),
                );
                for (const tc of trackedChecks) mergedTracked.set(tc.recommendationId, tc);
                return {
                  sections: [...mergedSections],
                  trackedChecks: [...mergedTracked.values()],
                };
              });
              setRemediationFeedback((prev) => {
                const nextMap = new Map(prev);
                for (const tc of trackedChecks) {
                  nextMap.set(tc.recommendationId, { phase: "ready-reassess", sections: sectionsToRun });
                }
                return nextMap;
              });
              setRemediationNotice(
                `${combinedNotice} Ready to re-assess ${sectionsToRun.join(", ")} when you're done applying fixes.`,
              );
            } else if (activeReassessRef.current) {
              for (const sec of sectionsToRun) queuedReassessRef.current.sections.add(sec);
              for (const tc of trackedChecks) queuedReassessRef.current.trackedChecks.set(tc.recommendationId, tc);
              if (combinedNotice) queuedReassessRef.current.messages.push(combinedNotice);
              setRemediationFeedback((prev) => {
                const nextMap = new Map(prev);
                for (const tc of trackedChecks) {
                  nextMap.set(tc.recommendationId, { phase: "queued-reassess", pendingCount: 1 });
                }
                return nextMap;
              });
              setRemediationNotice(
                `${combinedNotice} A re-assessment is already running — will re-assess ${sectionsToRun.join(", ")} automatically right after it finishes.`,
              );
            } else {
              await startReassessSections(sectionsToRun, {
                refreshPlanAfter: canPlan,
                noticePrefix: combinedNotice,
                trackedChecks,
              });
            }
          } else {
            setRemediationNotice(summaryMsg);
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

  const planBehindLatestRun = Boolean(plan && view.latestRunId && plan.plan.runId !== view.latestRunId);
  const planHasNewlyScriptedChecks = Boolean(
    plan && plan.actions.some((action) => !action.command && Boolean(action.scriptPreview)),
  );
  const planStale = planBehindLatestRun || planHasNewlyScriptedChecks;

  const remediationBridge: RemediationBridge = {
    enabled: remediationEnabled,
    planId: plan?.plan?.id ?? null,
    planStale,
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
    feedbackByRec: remediationFeedback,
    onReassessSections: handleReassessSections,
    reassessing: activeReassess !== null,
  };

  const toggleSelectRec = (recommendationId: string, shiftKey: boolean): void => {
    setBulkMessage(null);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastClickedIdRef.current) {
        const startIdx = shown.findIndex((item) => item.recommendation.id === lastClickedIdRef.current);
        const endIdx = shown.findIndex((item) => item.recommendation.id === recommendationId);
        if (startIdx >= 0 && endIdx >= 0) {
          const [lo, hi] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
          for (let i = lo; i <= hi; i += 1) {
            next.add(shown[i]!.recommendation.id);
          }
          lastClickedIdRef.current = recommendationId;
          return next;
        }
      }
      if (next.has(recommendationId)) next.delete(recommendationId);
      else next.add(recommendationId);
      lastClickedIdRef.current = recommendationId;
      return next;
    });
  };

  const bulkNeedsReason = bulkDecision !== "clear" && cisDecisionNeedsJustification(bulkDecision);
  const bulkMissingReason = bulkNeedsReason && bulkReason.trim() === "";
  const shownOpenIds = shown.filter((item) => OPEN_STATUSES.includes(item.status)).map((item) => item.recommendation.id);
  const shownAutoFixIds = shown
    .filter(
      (item) =>
        OPEN_STATUSES.includes(item.status) &&
        item.recommendation.checkIds.some((id) => autoFixChecks.has(registryCheckOf(id))),
    )
    .map((item) => item.recommendation.id);

  // Deduplicated validated auto-fixable actions across currently selected open controls.
  const selectedAutoActions: RemediationActionItem[] = [];
  let selectedMissingInputCount = 0;
  if (remediationEnabled && selectedIds.size > 0) {
    const seenChecks = new Set<string>();
    for (const item of view.recommendations) {
      if (!selectedIds.has(item.recommendation.id) || !OPEN_STATUSES.includes(item.status)) continue;
      let recHasMissingInput = false;
      for (const rawCheck of item.recommendation.checkIds) {
        const base = registryCheckOf(rawCheck);
        if (seenChecks.has(base)) continue;
        const list = actionsByCheck.get(base) ?? [];
        const autoAction = list.find(
          (a) => a.mode === "auto" && a.classification !== "undetermined" && a.result?.["validated"] === true,
        );
        if (!autoAction) continue;
        if (pendingActionsMap.has(autoAction.id)) continue;
        if (missingInputChecks.has(base)) {
          recHasMissingInput = true;
          continue;
        }
        seenChecks.add(base);
        selectedAutoActions.push(autoAction);
      }
      if (recHasMissingInput) selectedMissingInputCount += 1;
    }
  }

  async function applyBulkDecision(): Promise<void> {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    setBulkSaving(true);
    setBulkMessage(null);
    try {
      if (bulkDecision === "clear") {
        await saveCisDecisionsBulk(tenantId, { recommendationIds: ids, decision: null }, fetcher);
        setBulkMessage(`Cleared decisions on ${ids.length} control${ids.length === 1 ? "" : "s"}.`);
      } else {
        await saveCisDecisionsBulk(
          tenantId,
          {
            recommendationIds: ids,
            decision: bulkDecision,
            justification: bulkReason.trim(),
            owner: bulkDecision === "accepted-risk" && bulkOwner.trim() !== "" ? bulkOwner.trim() : null,
            reviewDate: bulkDecision === "accepted-risk" && bulkReviewDate !== "" ? bulkReviewDate : null,
            evidence: [],
          },
          fetcher,
        );
        setBulkMessage(
          `Saved "${CIS_DECISION_LABELS[bulkDecision]}" on ${ids.length} control${ids.length === 1 ? "" : "s"}.`,
        );
      }
      setSelectedIds(new Set());
      setBulkReason("");
      setBulkOwner("");
      setBulkReviewDate("");
      await load();
    } catch (bulkError) {
      setBulkMessage(bulkError instanceof Error ? bulkError.message : String(bulkError));
    } finally {
      setBulkSaving(false);
    }
  }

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
          <a
            style={linkButtonStyle}
            href={cisReportHref(tenantId, "json")}
            download
            data-testid="cis-download-evidence-json"
          >
            Download evidence (JSON)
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
                {planGenerating || activeReassess
                  ? activeReassess
                    ? `Re-assessing ${activeReassess.sections.join(", ")} — remediation plan will sync automatically…`
                    : "Syncing remediation plan with latest assessment…"
                  : plan
                    ? `${planStale ? "Remediation plan out of date" : "Remediation plan ready"} (${plan.plan.createdAt.slice(0, 16).replace("T", " ")} UTC) · ${autoFixChecks.size} validated auto-fix${autoFixChecks.size === 1 ? "" : "es"}${
                        planInputs && planInputs.missingCount > 0 ? ` · ${planInputs.missingCount} waiting on inputs` : ""
                      }${
                        planHasNewlyScriptedChecks
                          ? " · new remediation scripts available"
                          : planBehindLatestRun
                            ? " · newer assessment available"
                            : ""
                      }`
                    : "No remediation plan loaded yet"}
              </span>
              {canCreateRun && (
                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    fontSize: "12px",
                    color: "var(--text-soft)",
                    cursor: "pointer",
                    userSelect: "none",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={autoReassess}
                    onChange={(event) => setAutoReassess(event.target.checked)}
                    data-testid="cis-auto-reassess-toggle"
                  />
                  Auto re-assess after fixes
                </label>
              )}
              {canPlan && (
                <button
                  type="button"
                  style={(!plan || planStale) && !activeReassess && !planGenerating ? primaryButtonStyle : buttonStyle}
                  disabled={planGenerating || activeReassess !== null}
                  onClick={() => void handleGeneratePlan()}
                  data-testid="cis-refresh-plan-button"
                >
                  {planGenerating ? "Syncing plan…" : plan ? "Refresh remediation plan" : "Prepare remediation plan"}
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

      {remediationEnabled && canCreateRun && pendingReassess && pendingReassess.sections.length > 0 && !activeReassess && (
        <div
          role="region"
          aria-label="Pending re-assessment"
          data-testid="cis-pending-reassess-banner"
          style={{
            ...cardStyle,
            position: "sticky",
            top: "8px",
            zIndex: 20,
            padding: "12px 16px",
            border: "1px solid var(--accent)",
            background: "var(--bg-elev)",
            display: "flex",
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "12px",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: "220px", flex: "1 1 280px" }}>
            <strong style={{ fontSize: "14px", color: "var(--text)" }}>
              {pendingReassess.trackedChecks.length > 0
                ? `${pendingReassess.trackedChecks.length} fix${pendingReassess.trackedChecks.length === 1 ? "" : "es"} applied — ready to re-assess ${pendingReassess.sections.join(", ")}`
                : `Ready to re-assess ${pendingReassess.sections.join(", ")}`}
            </strong>
            <span style={mutedStyle}>
              Keep applying fixes, then run one combined re-assessment{canPlan ? " and remediation plan sync" : ""} when ready.
              {pendingReassess.trackedChecks.length > 0 && pendingReassess.trackedChecks.length <= 5
                ? ` (${pendingReassess.trackedChecks.map((item) => item.checkId).join(", ")})`
                : ""}
            </span>
          </div>
          <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
            <button
              type="button"
              style={primaryButtonStyle}
              disabled={pendingJobs.some((job) => job.mode === "apply")}
              onClick={() => void handleReassessPending()}
              data-testid="cis-reassess-pending-button"
            >
              Re-assess {pendingReassess.sections.join(", ")} now
            </button>
            <button
              type="button"
              style={buttonStyle}
              onClick={() => setPendingReassess(null)}
              data-testid="cis-reassess-pending-dismiss"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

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

        {viewMode === "list" && shown.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }} data-testid="cis-select-toolbar">
              <button
                type="button"
                style={{ ...buttonStyle, fontSize: "12px", padding: "4px 10px" }}
                onClick={() => {
                  setBulkMessage(null);
                  setSelectedIds(new Set(shown.map((item) => item.recommendation.id)));
                }}
                data-testid="bulk-select-all"
              >
                Select all shown ({shown.length})
              </button>
              {shownOpenIds.length > 0 && (
                <button
                  type="button"
                  style={{ ...buttonStyle, fontSize: "12px", padding: "4px 10px" }}
                  onClick={() => {
                    setBulkMessage(null);
                    setSelectedIds(new Set(shownOpenIds));
                  }}
                  data-testid="bulk-select-open"
                >
                  Select open ({shownOpenIds.length})
                </button>
              )}
              {remediationEnabled && shownAutoFixIds.length > 0 && (
                <button
                  type="button"
                  style={{ ...buttonStyle, fontSize: "12px", padding: "4px 10px" }}
                  onClick={() => {
                    setBulkMessage(null);
                    setSelectedIds(new Set(shownAutoFixIds));
                  }}
                  data-testid="bulk-select-autofix"
                >
                  Select auto-fixable ({shownAutoFixIds.length})
                </button>
              )}
              {selectedIds.size > 0 && (
                <button
                  type="button"
                  style={{ ...buttonStyle, fontSize: "12px", padding: "4px 10px" }}
                  onClick={() => setSelectedIds(new Set())}
                  data-testid="bulk-clear-selection"
                >
                  Clear selection ({selectedIds.size})
                </button>
              )}
              <span style={mutedStyle}>Tip: tick boxes (or Shift-click) to update multiple controls at once.</span>
            </div>

            {selectedIds.size > 0 && (
              <div
                style={{
                  ...cardStyle,
                  border: "1px solid var(--accent)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "10px",
                }}
                data-testid="cis-bulk-bar"
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                  <strong style={{ fontSize: "14px" }}>
                    Bulk decision for {selectedIds.size} selected control{selectedIds.size === 1 ? "" : "s"}
                  </strong>
                  <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      style={
                        bulkDecision === "not-applicable"
                          ? { ...buttonStyle, fontSize: "12px", padding: "4px 10px", border: "1px solid var(--accent)", background: "var(--accent-soft)", color: "var(--accent-text)" }
                          : { ...buttonStyle, fontSize: "12px", padding: "4px 10px" }
                      }
                      onClick={() => setBulkDecision("not-applicable")}
                      data-testid="bulk-quick-exclude"
                    >
                      Exclude (Not applicable)
                    </button>
                    <button
                      type="button"
                      style={
                        bulkDecision === "accepted-risk"
                          ? { ...buttonStyle, fontSize: "12px", padding: "4px 10px", border: "1px solid var(--accent)", background: "var(--accent-soft)", color: "var(--accent-text)" }
                          : { ...buttonStyle, fontSize: "12px", padding: "4px 10px" }
                      }
                      onClick={() => setBulkDecision("accepted-risk")}
                      data-testid="bulk-quick-accept-risk"
                    >
                      Accept risk
                    </button>
                  </div>
                </div>

                <div style={gridStyle}>
                  <label style={labelStyle}>
                    Action
                    <select
                      style={inputStyle}
                      value={bulkDecision}
                      onChange={(event) => setBulkDecision(event.target.value as CisDecision | "clear")}
                      data-testid="bulk-decision-select"
                    >
                      {CIS_DECISIONS.map((decision) => (
                        <option key={decision} value={decision}>
                          {CIS_DECISION_LABELS[decision]}
                        </option>
                      ))}
                      <option value="clear">Clear recorded decisions</option>
                    </select>
                  </label>
                  {bulkDecision !== "clear" && (
                    <label style={{ ...labelStyle, gridColumn: "span 2" }}>
                      {bulkNeedsReason ? "Reason (required)" : "Notes (optional)"}
                      <input
                        type="text"
                        style={inputStyle}
                        placeholder={
                          bulkDecision === "not-applicable"
                            ? "e.g. Level 2 out of scope for this customer engagement"
                            : bulkDecision === "accepted-risk"
                              ? "Why the customer is accepting risk on these controls"
                              : "Optional note applied to selected controls"
                        }
                        value={bulkReason}
                        onChange={(event) => setBulkReason(event.target.value)}
                        data-testid="bulk-reason-input"
                      />
                    </label>
                  )}
                  {bulkDecision === "accepted-risk" && (
                    <>
                      <label style={labelStyle}>
                        Accepted by (optional)
                        <input
                          type="text"
                          style={inputStyle}
                          placeholder="e.g. IT Manager"
                          value={bulkOwner}
                          onChange={(event) => setBulkOwner(event.target.value)}
                        />
                      </label>
                      <label style={labelStyle}>
                        Revisit on (optional)
                        <input
                          type="date"
                          style={inputStyle}
                          value={bulkReviewDate}
                          onChange={(event) => setBulkReviewDate(event.target.value)}
                        />
                      </label>
                    </>
                  )}
                </div>

                <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    style={bulkSaving || bulkMissingReason ? { ...primaryButtonStyle, opacity: 0.45, cursor: "not-allowed" } : primaryButtonStyle}
                    disabled={bulkSaving || bulkMissingReason}
                    onClick={() => void applyBulkDecision()}
                    data-testid="bulk-apply-button"
                  >
                    {bulkSaving
                      ? `Applying to ${selectedIds.size}…`
                      : bulkDecision === "clear"
                        ? `Clear decisions on ${selectedIds.size} control${selectedIds.size === 1 ? "" : "s"}`
                        : `Apply to ${selectedIds.size} control${selectedIds.size === 1 ? "" : "s"}`}
                  </button>
                  {bulkMissingReason && <span style={mutedStyle}>Enter a reason to apply this decision.</span>}
                </div>

                {remediationEnabled && canApply && plan?.plan?.id && (selectedAutoActions.length > 0 || selectedMissingInputCount > 0) && (
                  <div
                    style={{
                      display: "flex",
                      gap: "10px",
                      alignItems: "center",
                      flexWrap: "wrap",
                      paddingTop: "10px",
                      borderTop: "1px solid var(--border)",
                    }}
                    data-testid="cis-bulk-remediation-row"
                  >
                    <span style={{ fontSize: "13px", fontWeight: 600 }}>
                      Automated fixes ({selectedAutoActions.length} ready)
                    </span>
                    {selectedAutoActions.length > 0 && (
                      <>
                        <button
                          type="button"
                          style={buttonStyle}
                          onClick={() => setApplyModal({ actions: selectedAutoActions, dryRun: true })}
                          data-testid="bulk-dryrun-fixes"
                        >
                          Dry run fixes ({selectedAutoActions.length})
                        </button>
                        <button
                          type="button"
                          style={primaryButtonStyle}
                          onClick={() => setApplyModal({ actions: selectedAutoActions, dryRun: false })}
                          data-testid="bulk-apply-fixes"
                        >
                          Apply fixes ({selectedAutoActions.length})
                        </button>
                      </>
                    )}
                    {selectedMissingInputCount > 0 && (
                      <span style={mutedStyle}>
                        {selectedMissingInputCount} selected control{selectedMissingInputCount === 1 ? "" : "s"} still need required tenant inputs before applying.
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {bulkMessage && (
              <div
                role="status"
                style={{
                  ...cardStyle,
                  padding: "10px 14px",
                  border: "1px solid var(--success)",
                  background: "var(--success-soft)",
                  color: "var(--success-text)",
                  fontSize: "13px",
                  fontWeight: 600,
                }}
                data-testid="cis-bulk-status"
              >
                {bulkMessage}
              </div>
            )}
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
              selected={selectedIds.has(item.recommendation.id)}
              onToggleSelect={toggleSelectRec}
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
          allFindings={detailDrawer.allFindings}
          beforeFindings={detailDrawer.beforeFindings}
          runs={view.runs}
          decision={detailDrawer.decision}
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
          onBeforeSubmit={async (actions) => {
            await ensureChecksAllowed(actions.map((a) => registryCheckOf(a.check)));
          }}
          onApplied={(result) => {
            const count = applyModal.actions.length;
            setRemediationNotice(
              result.dryRun
                ? `Dry run queued for ${count} fix${count === 1 ? "" : "es"} — connecting to tenant to preview changes. Previews will appear on each card automatically.`
                : autoReassessRef.current
                  ? `Remediation apply queued for ${count} fix${count === 1 ? "" : "es"} — running sequentially on tenant and will automatically run one combined re-assessment when all queued fixes finish.`
                  : `Remediation apply queued for ${count} fix${count === 1 ? "" : "es"} — running sequentially on tenant. Re-assess changed sections together from the banner when ready.`,
            );
            watchActions(result.planId, applyModal.actions, result.dryRun ? "dryrun" : "apply");
            if (count > 1) setSelectedIds(new Set());
          }}
          onClose={() => setApplyModal(null)}
        />
      )}
    </div>
  );
}
