"use client";

// Remediation plan table (EPIC-006 SPEC.md §3.2, T-0112).
// Renders the KPI strip, filters (search/mode/severity/collector/state/eligible-only),
// bulk selection & batch dry-run/apply controls, action table with inline per-check
// error summaries and live job status, and a pinned side detail drawer with check
// context, dry-run preview, before/after diff, manual steps, and quick actions.
// Zero colour literals: report theme tokens only.

import React, { useEffect, useMemo, useState, type CSSProperties, type ReactElement } from "react";
import {
  computeKpis,
  deriveCollector,
  fetchRemediationInstruction,
  formatTransition,
  isActionEligible,
  registryCheckOf,
  type Fetcher,
  type RemediationActionItem,
  type RemediationInstruction,
  type RemediationPlanResponse,
} from "../../lib/remediationApi";
import { CheckContextDetails, cisBadgeStyle, disruptionBadgeStyle } from "./CheckContextDetails";
import { ManualSteps } from "./ManualSteps";

export interface RemediationPlanTableProps {
  readonly plan?: RemediationPlanResponse | null;
  readonly loading?: boolean;
  readonly error?: string | null;
  /** True when the caller holds `Remediation.Apply`. */
  readonly canApply?: boolean;
  /** Active dry-run, apply, or verify jobs keyed by actionId. */
  readonly pendingActions?: ReadonlyMap<string, "dryrun" | "apply" | "verify">;
  /** Base check ids that still need required tenant inputs before applying. */
  readonly missingInputChecks?: ReadonlySet<string>;
  readonly onViewInstructions?: (action: RemediationActionItem) => void;
  readonly onDryRun?: (action: RemediationActionItem) => void;
  readonly onApply?: (action: RemediationActionItem) => void;
  readonly onBulkApply?: (actions: readonly RemediationActionItem[], dryRun: boolean) => void;
  readonly onSkip?: (action: RemediationActionItem) => void;
  readonly fetcher?: Fetcher;
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const containerStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "16px",
  width: "100%",
  fontFamily: "var(--font-sans, system-ui, sans-serif)",
  color: "var(--text)",
};

const kpiStripStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
  gap: "10px",
};

const kpiCardStyle: CSSProperties = {
  padding: "12px 16px",
  background: "var(--bg-elev)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius, 10px)",
  boxShadow: "var(--shadow-card)",
  display: "flex",
  flexDirection: "column",
  gap: "2px",
};

const kpiValueStyle: CSSProperties = {
  fontSize: "22px",
  fontWeight: 700,
  fontVariantNumeric: "tabular-nums",
  fontFamily: "var(--font-display, var(--font-sans))",
};

const kpiLabelStyle: CSSProperties = {
  fontSize: "11px",
  color: "var(--text-soft)",
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  fontWeight: 600,
};

const filterBarStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: "10px",
  alignItems: "center",
  padding: "12px 16px",
  background: "var(--bg-elev)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius, 10px)",
};

const inputStyle: CSSProperties = {
  padding: "6px 10px",
  background: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  color: "var(--text)",
  fontSize: "13px",
};

const selectStyle: CSSProperties = { ...inputStyle, cursor: "pointer" };

const tableWrapperStyle: CSSProperties = {
  overflowX: "auto",
  background: "var(--bg-elev)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius, 10px)",
  boxShadow: "var(--shadow-card)",
};

const tableStyle: CSSProperties = {
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "13px",
  textAlign: "left",
};

const thStyle: CSSProperties = {
  padding: "10px 14px",
  borderBottom: "1px solid var(--border)",
  background: "var(--surface)",
  color: "var(--text-soft)",
  fontWeight: 600,
  fontSize: "11px",
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  whiteSpace: "nowrap",
};

const tdStyle: CSSProperties = {
  padding: "10px 14px",
  borderBottom: "1px solid var(--border)",
  color: "var(--text)",
  verticalAlign: "top",
};

const monoStyle: CSSProperties = {
  fontFamily: "var(--font-mono, monospace)",
  fontSize: "12px",
};

const actionBtnStyle: CSSProperties = {
  padding: "5px 10px",
  background: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  color: "var(--text)",
  fontSize: "12px",
  fontWeight: 600,
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const primaryActionBtnStyle: CSSProperties = {
  ...actionBtnStyle,
  background: "var(--accent)",
  color: "var(--on-accent)",
  border: "1px solid var(--accent)",
};

const disabledActionBtnStyle: CSSProperties = {
  ...actionBtnStyle,
  opacity: 0.45,
  cursor: "not-allowed",
};

const badgeBaseStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  padding: "2px 8px",
  borderRadius: "999px",
  fontSize: "11px",
  fontWeight: 600,
  textTransform: "capitalize",
  whiteSpace: "nowrap",
};

export function statusBadgeStyle(state: string): CSSProperties {
  switch (state.toLowerCase()) {
    case "applied":
      return { ...badgeBaseStyle, background: "var(--success-soft)", color: "var(--success-text)", border: "1px solid var(--success)" };
    case "failed":
      return { ...badgeBaseStyle, background: "var(--danger-soft)", color: "var(--danger-text)", border: "1px solid var(--danger)" };
    case "planned":
    case "approved":
    case "dryrun":
    case "queued":
      return { ...badgeBaseStyle, background: "var(--accent-soft)", color: "var(--accent-text)", border: "1px solid var(--accent)" };
    case "skipped":
    default:
      return { ...badgeBaseStyle, background: "var(--surface)", color: "var(--text-soft)", border: "1px solid var(--border)" };
  }
}

export function severityBadgeStyle(severity: string): CSSProperties {
  switch (severity.toLowerCase()) {
    case "critical":
    case "high":
      return { ...badgeBaseStyle, background: "var(--danger-soft)", color: "var(--danger-text)", border: "1px solid var(--danger)" };
    case "medium":
      return { ...badgeBaseStyle, background: "var(--warning-soft)", color: "var(--warning-text)", border: "1px solid var(--warning)" };
    case "low":
    case "info":
      return { ...badgeBaseStyle, background: "var(--surface)", color: "var(--text-soft)", border: "1px solid var(--border)" };
    default:
      return { ...badgeBaseStyle, background: "var(--surface)", color: "var(--text)", border: "1px solid var(--border)" };
  }
}

// A side panel pinned to the viewport. Rendered inline it landed below the whole plan table, so a
// long plan put "View plan" detail far off-screen and the click looked like it did nothing.
const drawerStyle: CSSProperties = {
  position: "fixed",
  top: 0,
  right: 0,
  bottom: 0,
  width: "min(580px, 100vw)",
  zIndex: 50,
  overflowY: "auto",
  padding: "20px",
  background: "var(--bg-elev)",
  borderLeft: "1px solid var(--border)",
  boxShadow: "var(--shadow-card)",
  display: "flex",
  flexDirection: "column",
  gap: "14px",
};

const drawerGridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
  gap: "12px",
};

const codeBlockStyle: CSSProperties = {
  fontFamily: "var(--font-mono, monospace)",
  fontSize: "12px",
  background: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  padding: "8px 10px",
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
  margin: 0,
};

function JsonBlock({ value }: { readonly value: unknown }): ReactElement {
  if (value === null || value === undefined) {
    return <span style={{ color: "var(--text-soft)" }}>—</span>;
  }
  return <pre style={codeBlockStyle}>{JSON.stringify(value, null, 2)}</pre>;
}

function DrawerManualSteps({ checkId, fallbackTarget, fetcher }: { readonly checkId: string; readonly fallbackTarget: string | null; readonly fetcher?: Fetcher }): ReactElement {
  const [instruction, setInstruction] = useState<RemediationInstruction | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void (async () => {
      try {
        const res = await fetchRemediationInstruction(checkId, fetcher);
        if (active) setInstruction(res);
      } catch {
        if (active) setInstruction(null);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [checkId, fetcher]);

  if (loading) {
    return <p style={{ margin: 0, fontSize: "12px", color: "var(--text-soft)" }}>Loading manual steps…</p>;
  }
  return (
    <ManualSteps
      portalPath={instruction?.portalPath ?? fallbackTarget ?? null}
      steps={instruction?.steps ?? []}
      notes={instruction?.notes ?? null}
    />
  );
}

export function RemediationPlanTable({
  plan = null,
  loading = false,
  error = null,
  canApply = false,
  pendingActions,
  missingInputChecks,
  onViewInstructions,
  onDryRun,
  onApply,
  onBulkApply,
  onSkip,
  fetcher,
}: RemediationPlanTableProps): ReactElement {
  const [search, setSearch] = useState("");
  const [modeFilter, setModeFilter] = useState<string>("all");
  const [severityFilter, setSeverityFilter] = useState<string>("all");
  const [collectorFilter, setCollectorFilter] = useState<string>("all");
  const [stateFilter, setStateFilter] = useState<string>("all");
  const [eligibleOnly, setEligibleOnly] = useState<boolean>(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<ReadonlySet<string>>(new Set());

  const actions = plan?.actions ?? [];
  const kpis = useMemo(() => computeKpis(actions), [actions]);
  const failedCount = useMemo(() => actions.filter((a) => a.state === "failed").length, [actions]);
  const appliedCount = useMemo(() => actions.filter((a) => a.state === "applied").length, [actions]);

  useEffect(() => {
    setCheckedIds(new Set());
  }, [plan?.plan?.id]);

  const collectors = useMemo(() => {
    const set = new Set<string>();
    for (const action of actions) set.add(deriveCollector(action));
    return [...set].sort();
  }, [actions]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return actions.filter((action) => {
      if (modeFilter !== "all" && action.mode !== modeFilter) return false;
      if (severityFilter !== "all" && (action.severity ?? "").toLowerCase() !== severityFilter) return false;
      if (collectorFilter !== "all" && deriveCollector(action) !== collectorFilter) return false;
      if (stateFilter !== "all" && action.state !== stateFilter) return false;
      if (eligibleOnly && !isActionEligible(action)) return false;
      if (query) {
        const hay = [
          action.check,
          action.finding ?? "",
          action.target ?? "",
          action.checkInfo?.name ?? "",
          action.checkInfo?.cisControlId ?? "",
          action.error ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }, [actions, search, modeFilter, severityFilter, collectorFilter, stateFilter, eligibleOnly]);

  const eligibleFiltered = useMemo(
    () =>
      filtered.filter((a) => {
        if (!isActionEligible(a)) return false;
        if (pendingActions?.has(a.id)) return false;
        if (missingInputChecks?.has(registryCheckOf(a.check))) return false;
        return true;
      }),
    [filtered, pendingActions, missingInputChecks],
  );

  const selectedBatchActions = useMemo(
    () => actions.filter((a) => checkedIds.has(a.id) && isActionEligible(a) && !pendingActions?.has(a.id)),
    [actions, checkedIds, pendingActions],
  );

  const selectedAction = actions.find((a) => a.id === selected) ?? null;

  useEffect(() => {
    if (selected === null) return undefined;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selected]);

  const toggleChecked = (actionId: string): void => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(actionId)) next.delete(actionId);
      else next.add(actionId);
      return next;
    });
  };

  const showCheckboxes = Boolean(onBulkApply && canApply);

  return (
    <div style={containerStyle} data-testid="remediation-plan-table">
      {/* KPI strip */}
      <div style={kpiStripStyle} data-testid="remediation-kpi-strip">
        <div style={kpiCardStyle}>
          <span style={kpiValueStyle} data-testid="kpi-total">{kpis.total}</span>
          <span style={kpiLabelStyle}>Total actions</span>
        </div>
        <div style={kpiCardStyle}>
          <span style={kpiValueStyle} data-testid="kpi-automated">{kpis.automated}</span>
          <span style={kpiLabelStyle}>Automated</span>
        </div>
        <div style={kpiCardStyle}>
          <span style={kpiValueStyle} data-testid="kpi-manual">{kpis.manual}</span>
          <span style={kpiLabelStyle}>Manual</span>
        </div>
        <div style={kpiCardStyle}>
          <span style={kpiValueStyle} data-testid="kpi-gated">{kpis.gated}</span>
          <span style={kpiLabelStyle}>Gated / skipped</span>
        </div>
        {appliedCount > 0 && (
          <div style={kpiCardStyle}>
            <span style={kpiValueStyle} data-testid="kpi-applied">{appliedCount}</span>
            <span style={kpiLabelStyle}>Applied</span>
          </div>
        )}
        {failedCount > 0 && (
          <div style={{ ...kpiCardStyle, border: "1px solid var(--danger)" }}>
            <span style={{ ...kpiValueStyle, color: "var(--danger-text)" }} data-testid="kpi-failed">{failedCount}</span>
            <span style={kpiLabelStyle}>Failed</span>
          </div>
        )}
      </div>

      {/* Filters */}
      <div style={filterBarStyle}>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search check, finding, CIS ID, error…"
          aria-label="Search remediation actions"
          style={{ ...inputStyle, minWidth: "200px", flex: "1 1 200px" }}
          data-testid="filter-search"
        />

        <select
          value={modeFilter}
          onChange={(e) => setModeFilter(e.target.value)}
          style={selectStyle}
          aria-label="Filter by mode"
          data-testid="filter-mode"
        >
          <option value="all">All modes</option>
          <option value="auto">Auto</option>
          <option value="manual">Manual</option>
        </select>

        <select
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value)}
          style={selectStyle}
          aria-label="Filter by severity"
          data-testid="filter-severity"
        >
          <option value="all">All severities</option>
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>

        <select
          value={collectorFilter}
          onChange={(e) => setCollectorFilter(e.target.value)}
          style={selectStyle}
          aria-label="Filter by collector"
          data-testid="filter-collector"
        >
          <option value="all">All collectors</option>
          {collectors.map((collector) => (
            <option key={collector} value={collector}>{collector}</option>
          ))}
        </select>

        <select
          value={stateFilter}
          onChange={(e) => setStateFilter(e.target.value)}
          style={selectStyle}
          aria-label="Filter by state"
          data-testid="filter-state"
        >
          <option value="all">All states</option>
          <option value="planned">Planned</option>
          <option value="approved">Approved</option>
          <option value="applied">Applied</option>
          <option value="failed">Failed</option>
          <option value="skipped">Skipped</option>
        </select>

        <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "13px" }}>
          <input
            type="checkbox"
            checked={eligibleOnly}
            onChange={(e) => setEligibleOnly(e.target.checked)}
            aria-label="Eligible only"
            data-testid="filter-eligible-only"
          />
          Eligible only
        </label>
      </div>

      {/* Bulk action toolbar */}
      {showCheckboxes && actions.length > 0 && (
        <div
          style={{
            display: "flex",
            gap: "8px",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            padding: "10px 14px",
            background: "var(--bg-elev)",
            border: selectedBatchActions.length > 0 ? "1px solid var(--accent)" : "1px solid var(--border)",
            borderRadius: "var(--radius, 10px)",
          }}
          data-testid="remediation-bulk-bar"
        >
          <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
            <button
              type="button"
              style={actionBtnStyle}
              disabled={eligibleFiltered.length === 0}
              onClick={() => setCheckedIds(new Set(eligibleFiltered.map((a) => a.id)))}
              data-testid="remediation-select-eligible"
            >
              Select ready automated ({eligibleFiltered.length})
            </button>
            {checkedIds.size > 0 && (
              <button
                type="button"
                style={actionBtnStyle}
                onClick={() => setCheckedIds(new Set())}
                data-testid="remediation-clear-selection"
              >
                Clear selection ({checkedIds.size})
              </button>
            )}
          </div>
          {selectedBatchActions.length > 0 && onBulkApply && (
            <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
              <button
                type="button"
                style={actionBtnStyle}
                onClick={() => {
                  onBulkApply(selectedBatchActions, true);
                  setCheckedIds(new Set());
                }}
                data-testid="remediation-bulk-dryrun"
              >
                Dry run selected ({selectedBatchActions.length})
              </button>
              <button
                type="button"
                style={primaryActionBtnStyle}
                onClick={() => {
                  onBulkApply(selectedBatchActions, false);
                  setCheckedIds(new Set());
                }}
                data-testid="remediation-bulk-apply"
              >
                Apply selected ({selectedBatchActions.length})
              </button>
            </div>
          )}
        </div>
      )}

      {loading && (
        <div style={{ padding: "32px", textAlign: "center", color: "var(--text-soft)" }}>
          Loading remediation plan...
        </div>
      )}

      {error && (
        <div
          style={{
            padding: "14px 16px",
            borderRadius: "6px",
            background: "var(--danger-soft)",
            border: "1px solid var(--danger)",
            color: "var(--danger-text)",
          }}
          role="alert"
        >
          {error}
        </div>
      )}

      {!loading && !error && (
        <div style={tableWrapperStyle}>
          <table style={tableStyle} aria-label="Remediation plan actions">
            <thead>
              <tr>
                {showCheckboxes && <th style={{ ...thStyle, width: "32px" }} aria-label="Select" />}
                <th style={thStyle}>Check ID</th>
                <th style={thStyle}>Finding</th>
                <th style={thStyle}>Severity</th>
                <th style={thStyle}>Mode</th>
                <th style={thStyle}>Action state</th>
                <th style={thStyle}>License</th>
                <th style={thStyle}>Target</th>
                <th style={{ ...thStyle, textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td
                    style={{ ...tdStyle, textAlign: "center", color: "var(--text-soft)" }}
                    colSpan={showCheckboxes ? 9 : 8}
                    data-testid="empty-plan-state"
                  >
                    No remediation actions match the current filters.
                  </td>
                </tr>
              )}
              {filtered.map((action) => {
                const baseCheck = registryCheckOf(action.check);
                const missingInputs = missingInputChecks?.has(baseCheck) ?? false;
                const pendingKind = pendingActions?.get(action.id) ?? null;
                const applicable = action.state === "planned" && canApply && !pendingKind && !missingInputs;
                const batchEligible = isActionEligible(action) && !pendingKind && !missingInputs;
                const hasRealError = Boolean(action.error && action.error !== "not-allowlisted");
                const verifiedStatus =
                  action.result && typeof action.result["verifiedStatus"] === "string"
                    ? String(action.result["verifiedStatus"])
                    : null;

                return (
                  <tr key={action.id} data-testid={`plan-row-${action.id}`}>
                    {showCheckboxes && (
                      <td style={tdStyle}>
                        <input
                          type="checkbox"
                          checked={checkedIds.has(action.id)}
                          disabled={!batchEligible}
                          aria-label={`Select ${action.check}`}
                          data-testid={`select-action-${action.id}`}
                          onChange={() => toggleChecked(action.id)}
                        />
                      </td>
                    )}
                    <td style={tdStyle}>
                      <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                        <span style={{ ...monoStyle, fontWeight: 700 }} data-testid={`check-${action.id}`}>
                          {action.check}
                        </span>
                        <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
                          {action.checkInfo?.cisControlId && (
                            <span style={cisBadgeStyle}>CIS {action.checkInfo.cisControlId}</span>
                          )}
                          {action.checkInfo?.disruptionRisk && (
                            <span style={disruptionBadgeStyle}>User-impacting</span>
                          )}
                        </div>
                      </div>
                    </td>
                    <td style={tdStyle}>
                      <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                        <span>{action.finding ?? action.checkInfo?.name ?? "—"}</span>
                        {missingInputs && action.mode === "auto" && action.state === "planned" && (
                          <span style={{ fontSize: "12px", color: "var(--warning-text)" }} data-testid={`missing-input-${action.id}`}>
                            Waiting on required tenant input(s)
                          </span>
                        )}
                        {hasRealError && (
                          <span
                            style={{
                              fontSize: "12px",
                              color: "var(--danger-text)",
                              background: "var(--danger-soft)",
                              border: "1px solid var(--danger)",
                              borderRadius: "4px",
                              padding: "4px 8px",
                              wordBreak: "break-word",
                            }}
                            data-testid={`action-error-${action.id}`}
                          >
                            {action.error}
                          </span>
                        )}
                      </div>
                    </td>
                    <td style={tdStyle}>
                      {action.severity ? (
                        <span className="sev-badge" style={severityBadgeStyle(action.severity)}>
                          {action.severity}
                        </span>
                      ) : (
                        <span style={{ color: "var(--text-soft)" }}>—</span>
                      )}
                    </td>
                    <td style={tdStyle} data-testid={`mode-${action.id}`}>{action.mode}</td>
                    <td style={tdStyle}>
                      <div style={{ display: "flex", flexDirection: "column", gap: "4px", alignItems: "flex-start" }}>
                        <span className="status-badge" style={statusBadgeStyle(action.state)} data-testid={`state-${action.id}`}>
                          {action.state}
                        </span>
                        {pendingKind && (
                          <span style={{ fontSize: "11px", color: "var(--accent-text)", fontWeight: 600 }} data-testid={`pending-${action.id}`}>
                            {pendingKind === "dryrun" ? "Dry running…" : pendingKind === "apply" ? "Applying…" : "Verifying…"}
                          </span>
                        )}
                        {verifiedStatus && (
                          <span style={{ fontSize: "11px", color: "var(--text-soft)" }}>
                            Verified: {verifiedStatus}
                          </span>
                        )}
                      </div>
                    </td>
                    <td style={tdStyle}>{action.license ?? "—"}</td>
                    <td style={tdStyle}>{action.target ?? "—"}</td>
                    <td style={{ ...tdStyle, textAlign: "right" }}>
                      <div style={{ display: "inline-flex", gap: "6px", justifyContent: "flex-end", flexWrap: "wrap" }}>
                        <button
                          type="button"
                          style={actionBtnStyle}
                          onClick={() => setSelected(action.id)}
                          data-testid={`action-view-${action.id}`}
                        >
                          View plan
                        </button>
                        {onViewInstructions && (
                          <button
                            type="button"
                            style={actionBtnStyle}
                            onClick={() => onViewInstructions(action)}
                            data-testid={`action-instructions-${action.id}`}
                          >
                            View instructions
                          </button>
                        )}
                        {onDryRun && action.mode === "auto" && (
                          <button
                            type="button"
                            style={applicable ? actionBtnStyle : disabledActionBtnStyle}
                            disabled={!applicable}
                            onClick={() => applicable && onDryRun(action)}
                            title={
                              !canApply
                                ? "Requires remediation.apply"
                                : missingInputs
                                  ? "Fill in required tenant inputs first"
                                  : undefined
                            }
                            data-testid={`action-dryrun-${action.id}`}
                          >
                            Dry run
                          </button>
                        )}
                        {onApply && (
                          <button
                            type="button"
                            style={applicable ? primaryActionBtnStyle : disabledActionBtnStyle}
                            disabled={!applicable}
                            onClick={() => applicable && onApply(action)}
                            title={
                              !canApply
                                ? "Requires remediation.apply"
                                : missingInputs
                                  ? "Fill in required tenant inputs first"
                                  : undefined
                            }
                            data-testid={`action-apply-${action.id}`}
                          >
                            Apply
                          </button>
                        )}
                        {onSkip && (
                          <button
                            type="button"
                            style={action.state === "planned" ? actionBtnStyle : disabledActionBtnStyle}
                            disabled={action.state !== "planned"}
                            onClick={() => action.state === "planned" && onSkip(action)}
                            data-testid={`action-skip-${action.id}`}
                          >
                            Skip
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Row detail drawer */}
      {selectedAction && (
        <div style={drawerStyle} role="dialog" aria-label={`Remediation action ${selectedAction.check}`} data-testid="plan-detail-drawer">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
              <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                <h3 style={{ margin: 0, fontSize: "16px" }}>
                  <span style={monoStyle}>{selectedAction.check}</span>
                </h3>
                <span className="status-badge" style={statusBadgeStyle(selectedAction.state)}>
                  {selectedAction.state}
                </span>
                {selectedAction.checkInfo?.cisControlId && (
                  <span style={cisBadgeStyle}>CIS {selectedAction.checkInfo.cisControlId}</span>
                )}
                {selectedAction.checkInfo?.disruptionRisk && (
                  <span style={disruptionBadgeStyle}>User-impacting</span>
                )}
              </div>
              {(selectedAction.checkInfo?.name || selectedAction.finding) && (
                <div style={{ fontSize: "14px", fontWeight: 600 }}>
                  {selectedAction.checkInfo?.name ?? selectedAction.finding}
                </div>
              )}
            </div>
            <button type="button" style={actionBtnStyle} onClick={() => setSelected(null)} data-testid="drawer-close">
              Close
            </button>
          </div>

          {selectedAction.error && (
            <div
              role="alert"
              style={{
                padding: "10px 12px",
                borderRadius: "6px",
                border: "1px solid var(--danger)",
                background: "var(--danger-soft)",
                color: "var(--danger-text)",
                fontSize: "12px",
                wordBreak: "break-word",
              }}
              data-testid="drawer-error"
            >
              <strong>Remediation error:</strong> {selectedAction.error}
            </div>
          )}

          {canApply && selectedAction.state === "planned" && selectedAction.mode === "auto" && (onDryRun || onApply) && (
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              {onDryRun && (
                <button
                  type="button"
                  style={actionBtnStyle}
                  disabled={missingInputChecks?.has(registryCheckOf(selectedAction.check)) || pendingActions?.has(selectedAction.id)}
                  onClick={() => onDryRun(selectedAction)}
                >
                  Dry run
                </button>
              )}
              {onApply && (
                <button
                  type="button"
                  style={primaryActionBtnStyle}
                  disabled={missingInputChecks?.has(registryCheckOf(selectedAction.check)) || pendingActions?.has(selectedAction.id)}
                  onClick={() => onApply(selectedAction)}
                >
                  Apply fix
                </button>
              )}
            </div>
          )}

          <CheckContextDetails info={selectedAction.checkInfo} />

          <div style={drawerGridStyle}>
            <div>
              <div style={kpiLabelStyle}>Command</div>
              <pre style={codeBlockStyle}>{selectedAction.command || "—"}</pre>
            </div>
            <div>
              <div style={kpiLabelStyle}>Target</div>
              <pre style={codeBlockStyle}>{selectedAction.target || "—"}</pre>
            </div>
          </div>

          {selectedAction.scriptPreview && (
            <div>
              <div style={kpiLabelStyle}>PowerShell executed</div>
              <pre style={{ ...codeBlockStyle, maxHeight: "280px", overflowY: "auto" }}>
                {selectedAction.scriptPreview}
              </pre>
            </div>
          )}

          {(selectedAction.before || selectedAction.after) && (
            <div>
              <div style={kpiLabelStyle}>Observed change (before → after)</div>
              <pre style={codeBlockStyle}>{formatTransition(selectedAction.before ?? null, selectedAction.after ?? null)}</pre>
            </div>
          )}

          <div style={drawerGridStyle}>
            <div>
              <div style={kpiLabelStyle}>Before</div>
              <JsonBlock value={selectedAction.before} />
            </div>
            <div>
              <div style={kpiLabelStyle}>After</div>
              <JsonBlock value={selectedAction.after} />
            </div>
          </div>

          {selectedAction.mode !== "auto" && (
            <div>
              <div style={kpiLabelStyle}>Manual remediation steps</div>
              <DrawerManualSteps
                checkId={registryCheckOf(selectedAction.check)}
                fallbackTarget={selectedAction.target}
                fetcher={fetcher}
              />
            </div>
          )}

          <div>
            <div style={kpiLabelStyle}>Result / error</div>
            <JsonBlock value={selectedAction.error ?? selectedAction.result ?? null} />
          </div>
        </div>
      )}
    </div>
  );
}
