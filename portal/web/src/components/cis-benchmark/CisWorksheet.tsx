"use client";

// CIS Microsoft 365 benchmark worksheet. Lists every recommendation with what the
// assessment found, what it found at the baseline run, and the decision a person
// recorded where the assessment cannot answer or the customer chose not to
// implement: checked by hand, not implemented, accepted risk, not applicable. The
// report downloads as Word or CSV, or opens as HTML. Zero colour literals: report
// theme tokens only.

import React, { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactElement } from "react";
import {
  CIS_DECISIONS,
  CIS_DECISION_LABELS,
  CIS_OUTCOME_LABELS,
  CIS_SECTIONS,
  CIS_STATUS_LABELS,
  cisDecisionNeedsJustification,
  type CisDecision,
  type CisDecisionInput,
  type CisRecommendationView,
  type CisRunRef,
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

export type RecommendationFilter = "all" | "needs-answer" | "open" | "decided" | "conflicts" | "improved";

const FILTER_LABELS: Readonly<Record<RecommendationFilter, string>> = {
  all: "All recommendations",
  "needs-answer": "Needs an answer",
  open: "Not in place yet",
  decided: "Has a recorded decision",
  conflicts: "Decision and assessment disagree",
  improved: "Brought into place since the baseline",
};

const OPEN_STATUSES: readonly string[] = ["fail", "partial", "needs-answer"];
const IN_PLACE_STATUSES: readonly string[] = ["pass", "attested"];

/** Applies the section and status filters to the recommendation list. */
export function filterRecommendations(
  recommendations: readonly CisRecommendationView[],
  section: string,
  filter: RecommendationFilter,
): readonly CisRecommendationView[] {
  return recommendations.filter((view) => {
    if (section !== "all" && view.recommendation.section !== section) return false;
    switch (filter) {
      case "needs-answer":
        return view.status === "needs-answer";
      case "open":
        return OPEN_STATUSES.includes(view.status);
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

const pageStyle: CSSProperties = {
  padding: "32px",
  maxWidth: "1200px",
  margin: "0 auto",
  display: "flex",
  flexDirection: "column",
  gap: "24px",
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
  fontWeight: 600,
  padding: "7px 14px",
  borderRadius: "6px",
  border: "1px solid var(--border)",
  background: "var(--surface)",
  color: "var(--text)",
  cursor: "pointer",
};
const primaryButtonStyle: CSSProperties = { ...buttonStyle, background: "var(--accent)", color: "var(--on-accent)", border: "1px solid var(--accent)" };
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
const gridStyle: CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "12px" };
const tileGridStyle: CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "12px" };
const noticeStyle: CSSProperties = { borderLeft: "3px solid var(--accent)", paddingLeft: "10px", fontSize: "13px" };

function Tile({ label, now, before }: { label: string; now: string; before?: string | null }): ReactElement {
  return (
    <div style={{ ...cardStyle, padding: "10px 14px" }} data-testid={`tile-${label}`}>
      <div style={mutedStyle}>{label}</div>
      <div style={{ fontSize: "22px", fontWeight: 700 }}>{now}</div>
      {before !== undefined && before !== null && <div style={mutedStyle}>Baseline: {before}</div>}
    </div>
  );
}

function RecommendationCard({
  tenantId,
  view,
  fetcher,
  onSaved,
}: {
  tenantId: string;
  view: CisRecommendationView;
  fetcher?: Fetcher;
  onSaved: () => void;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [showOverrideForm, setShowOverrideForm] = useState(false);
  const [answer, setAnswer] = useState<CisDecisionInput>(() => initialDecision(view));
  const [evidenceText, setEvidenceText] = useState(() => initialDecision(view).evidence.join("\n"));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const { recommendation, current } = view;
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

  async function save(): Promise<void> {
    setSaving(true);
    setMessage(null);
    try {
      const evidence = evidenceText.split("\n").map((line) => line.trim()).filter((line) => line !== "");
      await saveCisDecision(tenantId, recommendation.id, { ...answer, evidence }, fetcher);
      setMessage("Saved.");
      onSaved();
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
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        style={{ all: "unset", cursor: "pointer", display: "flex", gap: "12px", alignItems: "flex-start", width: "100%", flexWrap: "wrap" }}
      >
        <span style={{ fontFamily: "var(--font-mono, monospace)", fontWeight: 700, minWidth: "72px" }}>{recommendation.id}</span>
        <span style={{ flex: "1 1 320px" }}>{recommendation.title}</span>
        <span style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          <span style={chipStyle} data-testid={`status-${recommendation.id}`}>{CIS_STATUS_LABELS[view.status]}</span>
          <span style={chipStyle}>{`Level ${recommendation.level}`}</span>
          {view.decision && <span style={chipStyle}>Decision recorded</span>}
          {view.conflict && <span style={chipStyle}>Look again</span>}
        </span>
      </button>

      {open && (
        <div style={{ marginTop: "14px", display: "flex", flexDirection: "column", gap: "12px" }}>
          {view.conflict && <div style={noticeStyle} role="note">{view.conflict}</div>}

          <div>
            <div style={{ fontSize: "13px", fontWeight: 600 }}>
              Assessment: {CIS_OUTCOME_LABELS[current.outcome]}
              {view.before !== null && ` · at the baseline: ${CIS_OUTCOME_LABELS[view.before]}`}
            </div>
            {current.findings.length > 0 ? (
              <ul style={{ margin: "4px 0 0", paddingLeft: "18px", fontSize: "13px" }}>
                {current.findings.map((finding) => (
                  <li key={`${finding.runId}:${finding.checkId}`}>
                    <span style={{ fontFamily: "var(--font-mono, monospace)" }}>{finding.checkId}</span> {finding.status}
                    {finding.setting ? ` — ${finding.setting}` : ""}
                    {finding.currentValue ? `: ${finding.currentValue}` : ""}
                  </li>
                ))}
              </ul>
            ) : (
              <div style={mutedStyle}>
                No result yet for {recommendation.checkIds.join(", ")}. Run an assessment, or check it by hand and record the result below.
              </div>
            )}
          </div>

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
            <>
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
                <label style={labelStyle}>
                  Owner
                  <input style={inputStyle} value={answer.owner ?? ""} onChange={(event) => setAnswer({ ...answer, owner: event.target.value || null })} />
                </label>
                <label style={labelStyle}>
                  Review by
                  <input
                    type="date"
                    style={inputStyle}
                    value={answer.reviewDate ?? ""}
                    onChange={(event) => setAnswer({ ...answer, reviewDate: event.target.value || null })}
                  />
                </label>
              </div>
              <label style={labelStyle}>
                {needsReason ? "Reason (required)" : "What was checked, or why"}
                <textarea
                  style={{ ...inputStyle, minHeight: "80px", resize: "vertical" }}
                  value={answer.justification}
                  onChange={(event) => setAnswer({ ...answer, justification: event.target.value })}
                />
              </label>
              <label style={labelStyle}>
                Evidence (one reference per line)
                <textarea
                  style={{ ...inputStyle, minHeight: "56px", resize: "vertical" }}
                  value={evidenceText}
                  onChange={(event) => setEvidenceText(event.target.value)}
                />
              </label>
              <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
                <button type="button" style={primaryButtonStyle} disabled={saving || missingReason} onClick={() => void save()}>
                  {saving ? "Saving…" : "Save decision"}
                </button>
                {view.decision && (
                  <button type="button" style={buttonStyle} disabled={saving} onClick={() => void clear()}>
                    Clear decision
                  </button>
                )}
                {missingReason && <span style={mutedStyle}>Write the reason down to save this decision.</span>}
                {message && <span style={mutedStyle} role="status">{message}</span>}
              </div>
            </>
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
}

export function CisWorksheet({ tenantId, fetcher }: CisWorksheetProps): ReactElement {
  const [view, setView] = useState<CisWorksheetView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [section, setSection] = useState("all");
  const [filter, setFilter] = useState<RecommendationFilter>("all");
  const [baselineMessage, setBaselineMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      setView(await getCisWorksheet(tenantId, fetcher));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    }
  }, [tenantId, fetcher]);

  useEffect(() => {
    void load();
  }, [load]);

  async function chooseBaseline(value: string): Promise<void> {
    setBaselineMessage(null);
    try {
      await saveCisBaseline(tenantId, value === "" ? null : value, fetcher);
      await load();
    } catch (saveError) {
      setBaselineMessage(saveError instanceof Error ? saveError.message : String(saveError));
    }
  }

  if (error) return <div style={pageStyle} role="alert">{error}</div>;
  if (!view) return <div style={pageStyle}>Loading the CIS worksheet…</div>;

  const shown = filterRecommendations(view.recommendations, section, filter);
  const { summary } = view;
  const before = summary.before;
  const sections = [...new Set(view.recommendations.map((item) => item.recommendation.section))];
  const percent = (value: number | null): string => (value === null ? "" : ` (${value}%)`);

  return (
    <div style={pageStyle}>
      <header style={{ display: "flex", justifyContent: "space-between", gap: "16px", flexWrap: "wrap", alignItems: "flex-end" }}>
        <div>
          <h1 style={{ fontSize: "24px", margin: 0 }}>CIS Microsoft 365 benchmark</h1>
          <p style={{ ...mutedStyle, margin: "4px 0 0" }} data-testid="cis-headline">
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
        {before && (
          <p style={{ ...mutedStyle, margin: 0 }} data-testid="cis-improved">
            {summary.improved} recommendation{summary.improved === 1 ? "" : "s"} brought into place since the baseline.
            {summary.conflicts > 0 ? ` ${summary.conflicts} recorded decision${summary.conflicts === 1 ? "" : "s"} disagree with the latest assessment.` : ""}
          </p>
        )}
        {view.runs.length > 0 && (
          <label style={{ ...labelStyle, maxWidth: "420px" }}>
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
        {baselineMessage && <span style={mutedStyle} role="alert">{baselineMessage}</span>}
      </section>

      <section aria-labelledby="cis-recommendations-heading" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "flex-end" }}>
          <h2 id="cis-recommendations-heading" style={{ fontSize: "17px", margin: 0, flex: "1 1 auto" }}>
            Recommendations ({shown.length})
          </h2>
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
            Show
            <select style={inputStyle} value={filter} onChange={(event) => setFilter(event.target.value as RecommendationFilter)}>
              {(Object.keys(FILTER_LABELS) as RecommendationFilter[]).map((key) => (
                <option key={key} value={key}>{FILTER_LABELS[key]}</option>
              ))}
            </select>
          </label>
        </div>
        {shown.length === 0 && <div style={mutedStyle}>No recommendation matches this filter.</div>}
        {shown.map((item) => (
          <RecommendationCard
            key={item.recommendation.id}
            tenantId={tenantId}
            view={item}
            fetcher={fetcher}
            onSaved={() => void load()}
          />
        ))}
      </section>
    </div>
  );
}
