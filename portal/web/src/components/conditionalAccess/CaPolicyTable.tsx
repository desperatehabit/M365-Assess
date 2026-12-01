"use client";

// CaPolicyTable — Conditional Access policies data table with filters, detail drawer,
// and row actions (EPIC-015 SPEC.md §3.1; T-0283). Uses report theme tokens throughout.
import React, { useMemo, useState, type CSSProperties } from "react";
import { asStringArray, type CaPolicyItem } from "../../lib/caApi";
import { CaPolicyDetailDrawer } from "./CaPolicyDetailDrawer";

export type CaPolicyRowAction =
  | "view"
  | "edit"
  | "clone"
  | "enable"
  | "disable"
  | "setReportOnly"
  | "delete"
  | "viewChangeHistory"
  | "assessCoverage";

export interface CaPolicyTableProps {
  readonly tenantId?: string;
  readonly policies?: readonly CaPolicyItem[];
  readonly loading?: boolean;
  readonly error?: string | null;
  readonly onAddPolicy?: () => void;
  readonly onDeployFromTemplate?: () => void;
  readonly onAssessCoverage?: () => void;
  readonly onAction?: (action: CaPolicyRowAction, policy: CaPolicyItem) => void;
}

const CONTROL_LABELS: Readonly<Record<string, string>> = {
  mfa: "MFA",
  block: "Block",
  compliantdevice: "Compliant device",
  domainjoineddevice: "Hybrid Entra joined",
  approvedapplication: "Approved app",
  compliantapplication: "App protection",
  passwordchange: "Password change",
};

function isReportOnlyState(state: string): boolean {
  const s = state.toLowerCase();
  return s === "enabledforreportingbutnotenforced" || s === "report-only" || s === "reportonly";
}

function isEnabledState(state: string): boolean {
  const s = state.toLowerCase();
  return s === "enabled" || s === "on";
}

function formatGrantSummary(policy: CaPolicyItem): string {
  const raw = policy.grantControls?.summary;
  if (!raw) return "None";
  return raw.replace(
    /\b(mfa|block|compliantDevice|domainJoinedDevice|approvedApplication|compliantApplication|passwordChange)\b/gi,
    (token) => CONTROL_LABELS[token.toLowerCase()] ?? token,
  );
}

const containerStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "16px",
  width: "100%",
  fontFamily: "var(--font-sans, system-ui, sans-serif)",
  color: "var(--text)",
};

const headerBarStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: "12px",
  alignItems: "center",
  justifyContent: "space-between",
  padding: "18px 20px",
  background: "var(--bg-elev)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius, 10px)",
  boxShadow: "var(--shadow-card)",
};

const filterBarStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: "10px",
  alignItems: "center",
  justifyContent: "space-between",
  padding: "12px 16px",
  background: "var(--bg-elev)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius, 10px)",
};

const filterGroupStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: "8px",
  alignItems: "center",
};

const inputStyle: CSSProperties = {
  padding: "7px 11px",
  background: "var(--input-bg, var(--bg))",
  border: "1px solid var(--border)",
  borderRadius: "7px",
  color: "var(--text)",
  fontSize: "13px",
  fontFamily: "inherit",
};

const primaryButtonStyle: CSSProperties = {
  padding: "8px 15px",
  background: "var(--accent)",
  color: "var(--on-accent, #ffffff)",
  border: "1px solid var(--accent)",
  borderRadius: "7px",
  fontWeight: 600,
  fontSize: "13px",
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const secondaryButtonStyle: CSSProperties = {
  padding: "8px 14px",
  background: "var(--surface)",
  color: "var(--text)",
  border: "1px solid var(--border-strong, var(--border))",
  borderRadius: "7px",
  fontWeight: 600,
  fontSize: "13px",
  cursor: "pointer",
  whiteSpace: "nowrap",
};

const actionBtnStyle: CSSProperties = {
  padding: "4px 9px",
  borderRadius: "6px",
  border: "1px solid var(--border)",
  background: "var(--surface)",
  color: "var(--text-soft)",
  fontSize: "12px",
  fontWeight: 500,
  fontFamily: "inherit",
  cursor: "pointer",
  whiteSpace: "nowrap",
  lineHeight: 1.3,
};

const disabledActionBtnStyle: CSSProperties = {
  ...actionBtnStyle,
  opacity: 0.4,
  cursor: "not-allowed",
};

const dangerActionBtnStyle: CSSProperties = {
  ...actionBtnStyle,
  color: "var(--danger-text)",
  borderColor: "var(--danger-border, var(--border))",
  background: "var(--danger-soft, var(--surface))",
};

const tableContainerStyle: CSSProperties = {
  overflowX: "auto",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius, 10px)",
  background: "var(--bg-elev)",
  boxShadow: "var(--shadow-card)",
};

const tableStyle: CSSProperties = {
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "13px",
  textAlign: "left",
};

const thStyle: CSSProperties = {
  padding: "11px 14px",
  background: "var(--surface)",
  borderBottom: "1px solid var(--border)",
  color: "var(--muted)",
  fontSize: "11px",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  whiteSpace: "nowrap",
};

const tdStyle: CSSProperties = {
  padding: "12px 14px",
  borderBottom: "1px solid var(--border)",
  color: "var(--text-soft)",
  verticalAlign: "middle",
  lineHeight: 1.4,
};

const badgeBaseStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  padding: "3px 10px",
  borderRadius: "999px",
  fontSize: "12px",
  fontWeight: 600,
  whiteSpace: "nowrap",
  lineHeight: 1.25,
};

function renderStateBadge(state: string) {
  if (isEnabledState(state)) {
    return (
      <span
        style={{
          ...badgeBaseStyle,
          backgroundColor: "var(--success-soft)",
          color: "var(--success-text)",
          border: "1px solid color-mix(in oklab, var(--success) 35%, transparent)",
        }}
      >
        Enabled
      </span>
    );
  }
  if (isReportOnlyState(state)) {
    return (
      <span
        style={{
          ...badgeBaseStyle,
          backgroundColor: "var(--warn-soft)",
          color: "var(--warn-text)",
          border: "1px solid color-mix(in oklab, var(--warn) 35%, transparent)",
        }}
      >
        Report-only
      </span>
    );
  }
  return (
    <span
      style={{
        ...badgeBaseStyle,
        backgroundColor: "var(--chip, var(--surface))",
        color: "var(--muted)",
        border: "1px solid var(--border)",
      }}
    >
      Disabled
    </span>
  );
}

export const CaPolicyTable: React.FC<CaPolicyTableProps> = ({
  tenantId,
  policies = [],
  loading = false,
  error = null,
  onAddPolicy,
  onDeployFromTemplate,
  onAssessCoverage,
  onAction,
}) => {
  const [selectedPolicy, setSelectedPolicy] = useState<CaPolicyItem | null>(null);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  const [search, setSearch] = useState("");
  const [stateFilter, setStateFilter] = useState("all");
  const [targetFilter, setTargetFilter] = useState("");
  const [controlFilter, setControlFilter] = useState("all");
  const [conditionFilter, setConditionFilter] = useState("all");

  const filteredPolicies = useMemo(() => {
    return policies.filter((p) => {
      if (search.trim()) {
        const q = search.toLowerCase();
        const nameMatch = (p.displayName || p.name || "").toLowerCase().includes(q);
        const idMatch = (p.id || "").toLowerCase().includes(q);
        if (!nameMatch && !idMatch) return false;
      }

      if (stateFilter !== "all") {
        const s = (p.state || "").toLowerCase();
        if (stateFilter === "enabled" && !isEnabledState(s)) return false;
        if (stateFilter === "disabled" && (isEnabledState(s) || isReportOnlyState(s))) return false;
        if (stateFilter === "report-only" && !isReportOnlyState(s)) return false;
      }

      if (targetFilter.trim()) {
        const q = targetFilter.toLowerCase();
        const userSummary = (p.usersTargeted?.summary || "").toLowerCase();
        const appSummary = (p.apps?.summary || "").toLowerCase();
        if (!userSummary.includes(q) && !appSummary.includes(q)) return false;
      }

      if (controlFilter !== "all") {
        const ctrl = controlFilter.toLowerCase();
        const grantSummary = (p.grantControls?.summary || "").toLowerCase();
        const builtIn = asStringArray(p.grantControls?.builtInControls).map((c) => c.toLowerCase());
        if (!grantSummary.includes(ctrl) && !builtIn.includes(ctrl)) return false;
      }

      if (conditionFilter !== "all") {
        const cond = conditionFilter.toLowerCase();
        const condSummary = (p.conditions?.summary || "").toLowerCase();
        if (!condSummary.includes(cond)) return false;
      }

      return true;
    });
  }, [policies, search, stateFilter, targetFilter, controlFilter, conditionFilter]);

  const showModified = useMemo(
    () => policies.some((p) => Boolean(p.modifiedDateTime)),
    [policies],
  );
  const showModifiedBy = useMemo(
    () => policies.some((p) => Boolean(p.modifiedBy)),
    [policies],
  );

  const counts = useMemo(() => {
    let enabled = 0;
    let reportOnly = 0;
    let disabled = 0;
    for (const p of policies) {
      if (isEnabledState(p.state)) enabled += 1;
      else if (isReportOnlyState(p.state)) reportOnly += 1;
      else disabled += 1;
    }
    return { enabled, reportOnly, disabled };
  }, [policies]);

  const colCount = 7 + (showModified ? 1 : 0) + (showModifiedBy ? 1 : 0);

  const handleOpenDrawer = (policy: CaPolicyItem) => {
    setSelectedPolicy(policy);
    setIsDrawerOpen(true);
    onAction?.("view", policy);
  };

  const handleCloseDrawer = () => {
    setIsDrawerOpen(false);
    setSelectedPolicy(null);
  };

  const handleAction = (action: CaPolicyRowAction, policy: CaPolicyItem) => {
    if (action === "view") {
      handleOpenDrawer(policy);
    } else {
      onAction?.(action, policy);
    }
  };

  return (
    <div style={containerStyle} data-testid="ca-policy-table-container">
      {/* Header bar */}
      <div style={headerBarStyle}>
        <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
          <h1 style={{ margin: 0, fontSize: "20px", fontWeight: 700, color: "var(--text)" }}>
            Conditional Access Policies
          </h1>
          <span style={{ fontSize: "13px", color: "var(--muted)" }}>
            Manage policies, enforcement states, controls, and guardrails
          </span>
        </div>
        <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
          {onAssessCoverage ? (
            <button
              type="button"
              style={secondaryButtonStyle}
              onClick={onAssessCoverage}
              data-testid="assess-coverage-btn"
            >
              Assess coverage
            </button>
          ) : null}
          {onDeployFromTemplate ? (
            <button
              type="button"
              style={secondaryButtonStyle}
              onClick={onDeployFromTemplate}
              data-testid="deploy-template-btn"
            >
              Deploy from template
            </button>
          ) : null}
          {onAddPolicy ? (
            <button
              type="button"
              style={primaryButtonStyle}
              onClick={onAddPolicy}
              data-testid="add-policy-btn"
            >
              Add policy
            </button>
          ) : null}
        </div>
      </div>

      {/* Filter bar */}
      <div style={filterBarStyle}>
        <div style={filterGroupStyle}>
          <input
            style={{ ...inputStyle, width: "220px" }}
            type="search"
            placeholder="Search by name or ID…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            data-testid="ca-search-input"
          />

          <select
            style={inputStyle}
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            data-testid="ca-state-select"
          >
            <option value="all">All States</option>
            <option value="enabled">Enabled</option>
            <option value="report-only">Report-only</option>
            <option value="disabled">Disabled</option>
          </select>

          <input
            style={{ ...inputStyle, width: "160px" }}
            type="search"
            placeholder="Filter by target…"
            value={targetFilter}
            onChange={(e) => setTargetFilter(e.target.value)}
            data-testid="ca-target-input"
          />

          <select
            style={inputStyle}
            value={controlFilter}
            onChange={(e) => setControlFilter(e.target.value)}
            data-testid="ca-control-select"
          >
            <option value="all">All Controls</option>
            <option value="mfa">MFA</option>
            <option value="block">Block</option>
            <option value="compliantdevice">Compliant Device</option>
          </select>

          <select
            style={inputStyle}
            value={conditionFilter}
            onChange={(e) => setConditionFilter(e.target.value)}
            data-testid="ca-condition-select"
          >
            <option value="all">All Conditions</option>
            <option value="locations">Locations</option>
            <option value="platforms">Platforms</option>
            <option value="client apps">Client apps</option>
            <option value="risk">Risk</option>
          </select>
        </div>

        {!loading && policies.length > 0 ? (
          <div style={{ fontSize: "12px", color: "var(--muted)", whiteSpace: "nowrap" }}>
            Showing <strong style={{ color: "var(--text)" }}>{filteredPolicies.length}</strong> of{" "}
            {policies.length} ({counts.enabled} enabled · {counts.reportOnly} report-only ·{" "}
            {counts.disabled} disabled)
          </div>
        ) : null}
      </div>

      {/* Loading & Error States */}
      {loading ? (
        <div
          style={{
            padding: "40px",
            textAlign: "center",
            color: "var(--muted)",
            background: "var(--bg-elev)",
            border: "1px solid var(--border)",
            borderRadius: "var(--radius, 10px)",
          }}
        >
          Loading Conditional Access policies…
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          style={{
            padding: "14px 16px",
            backgroundColor: "var(--danger-soft)",
            color: "var(--danger-text)",
            border: "1px solid var(--danger-border)",
            borderRadius: "8px",
            fontSize: "13px",
          }}
        >
          {error}
        </div>
      ) : null}

      {/* Main Table */}
      {!loading && !error ? (
        <div style={tableContainerStyle}>
          <table style={tableStyle} aria-label="Conditional Access Policies Table">
            <thead>
              <tr>
                <th style={{ ...thStyle, minWidth: "240px" }}>Name</th>
                <th style={thStyle}>State</th>
                <th style={thStyle}>Users targeted</th>
                <th style={thStyle}>Apps</th>
                <th style={thStyle}>Grant / block controls</th>
                <th style={thStyle}>Conditions</th>
                {showModified ? <th style={thStyle}>Modified</th> : null}
                {showModifiedBy ? <th style={thStyle}>Modified by</th> : null}
                <th style={{ ...thStyle, textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredPolicies.length === 0 ? (
                <tr>
                  <td
                    colSpan={colCount}
                    style={{
                      ...tdStyle,
                      textAlign: "center",
                      padding: "36px",
                      color: "var(--muted)",
                      borderBottom: "none",
                    }}
                  >
                    No Conditional Access policies found matching criteria.
                  </td>
                </tr>
              ) : (
                filteredPolicies.map((p, idx) => {
                  const isLast = idx === filteredPolicies.length - 1;
                  const cellStyle: CSSProperties = isLast
                    ? { ...tdStyle, borderBottom: "none" }
                    : tdStyle;
                  const alreadyReportOnly = isReportOnlyState(p.state);
                  const enabled = isEnabledState(p.state);

                  return (
                    <tr key={p.id} data-testid={`ca-policy-row-${p.id}`}>
                      <td style={{ ...cellStyle, fontWeight: 600 }}>
                        <button
                          type="button"
                          style={{
                            background: "none",
                            border: "none",
                            padding: 0,
                            color: "var(--accent-text, var(--accent))",
                            fontWeight: 600,
                            fontSize: "13px",
                            fontFamily: "inherit",
                            cursor: "pointer",
                            textAlign: "left",
                            lineHeight: 1.4,
                          }}
                          onClick={() => handleAction("view", p)}
                        >
                          {p.displayName || p.name}
                        </button>
                      </td>
                      <td style={{ ...cellStyle, whiteSpace: "nowrap" }}>
                        {renderStateBadge(p.state)}
                      </td>
                      <td style={{ ...cellStyle, whiteSpace: "nowrap" }}>
                        {p.usersTargeted?.summary || "None"}
                      </td>
                      <td style={{ ...cellStyle, whiteSpace: "nowrap" }}>
                        {p.apps?.summary || "None"}
                      </td>
                      <td style={cellStyle}>{formatGrantSummary(p)}</td>
                      <td style={{ ...cellStyle, whiteSpace: "nowrap" }}>
                        {p.conditions?.summary || "Any"}
                      </td>
                      {showModified ? (
                        <td style={{ ...cellStyle, whiteSpace: "nowrap", color: "var(--muted)" }}>
                          {p.modifiedDateTime
                            ? new Date(p.modifiedDateTime).toLocaleDateString()
                            : "—"}
                        </td>
                      ) : null}
                      {showModifiedBy ? (
                        <td style={{ ...cellStyle, whiteSpace: "nowrap", color: "var(--muted)" }}>
                          {p.modifiedBy || "—"}
                        </td>
                      ) : null}
                      <td style={{ ...cellStyle, textAlign: "right", whiteSpace: "nowrap" }}>
                        <div
                          style={{
                            display: "inline-flex",
                            gap: "5px",
                            alignItems: "center",
                            justifyContent: "flex-end",
                            flexWrap: "nowrap",
                          }}
                        >
                          <button
                            type="button"
                            style={actionBtnStyle}
                            onClick={() => handleAction("view", p)}
                            data-testid={`action-view-${p.id}`}
                          >
                            View
                          </button>
                          <button
                            type="button"
                            style={actionBtnStyle}
                            onClick={() => handleAction("edit", p)}
                            data-testid={`action-edit-${p.id}`}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            style={actionBtnStyle}
                            onClick={() => handleAction("clone", p)}
                            data-testid={`action-clone-${p.id}`}
                          >
                            Clone
                          </button>
                          <button
                            type="button"
                            style={actionBtnStyle}
                            onClick={() =>
                              handleAction(enabled ? "disable" : "enable", p)
                            }
                            data-testid={`action-toggle-${p.id}`}
                          >
                            {enabled ? "Disable" : "Enable"}
                          </button>
                          <button
                            type="button"
                            style={alreadyReportOnly ? disabledActionBtnStyle : actionBtnStyle}
                            disabled={alreadyReportOnly}
                            title={alreadyReportOnly ? "Policy is already in report-only mode" : "Switch to report-only mode"}
                            onClick={() => handleAction("setReportOnly", p)}
                            data-testid={`action-reportonly-${p.id}`}
                          >
                            Report-only
                          </button>
                          <button
                            type="button"
                            style={dangerActionBtnStyle}
                            onClick={() => handleAction("delete", p)}
                            data-testid={`action-delete-${p.id}`}
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      ) : null}

      {/* Detail Drawer */}
      <CaPolicyDetailDrawer
        policy={selectedPolicy}
        tenantId={tenantId}
        isOpen={isDrawerOpen}
        onClose={handleCloseDrawer}
        onAction={(action, policy) => handleAction(action as CaPolicyRowAction, policy)}
      />
    </div>
  );
};
