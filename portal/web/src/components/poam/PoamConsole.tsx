"use client";

import React, { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactElement } from "react";
import Link from "next/link";
import {
  POAM_SEVERITIES,
  POAM_STATES,
  POAM_STATE_LABELS,
  type PoamItemView,
  type PoamLibraryView,
  type PoamSeverity,
  type PoamState,
} from "@m365-assess/contracts/policies";
import {
  createPoamItem,
  fetchTenantPoam,
  poamExportUrl,
  proposePoamItems,
  updatePoamItem,
} from "../../lib/policiesPoamApi";
import type { Fetcher } from "../../lib/remediationApi";

export interface PoamConsoleProps {
  readonly tenantId: string;
  readonly initialFrameworkId?: string;
  readonly initialControlId?: string;
  readonly fetcher?: Fetcher;
}

const FRAMEWORKS = [
  { id: "cis-controls-v8", label: "CIS Controls v8.1" },
  { id: "cis-m365-v6", label: "CIS M365 v6.0.1" },
  { id: "cmmc", label: "CMMC 2.0" },
  { id: "hipaa", label: "HIPAA" },
  { id: "pci-dss", label: "PCI DSS v4.0.1" },
  { id: "nist-800-53", label: "NIST 800-53 r5" },
  { id: "nist-csf", label: "NIST CSF 2.0" },
  { id: "soc2", label: "SOC 2" },
  { id: "iso-27001", label: "ISO 27001" },
  { id: "stig", label: "DISA STIG" },
] as const;

const pageStyle: CSSProperties = {
  padding: "24px",
  maxWidth: "1360px",
  margin: "0 auto",
  display: "flex",
  flexDirection: "column",
  gap: "18px",
  color: "var(--text)",
};

const cardStyle: CSSProperties = {
  background: "var(--bg-elev)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius, 10px)",
  padding: "16px 18px",
  boxShadow: "var(--shadow-card)",
};

const inputStyle: CSSProperties = {
  width: "100%",
  padding: "7px 10px",
  borderRadius: "6px",
  border: "1px solid var(--border)",
  background: "var(--bg)",
  color: "var(--text)",
  fontSize: "13px",
};

export function PoamConsole({
  tenantId,
  initialFrameworkId = "",
  initialControlId = "",
  fetcher,
}: PoamConsoleProps): ReactElement {
  const [view, setView] = useState<PoamLibraryView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState(initialControlId);
  const [frameworkFilter, setFrameworkFilter] = useState(initialFrameworkId);
  const [stateFilter, setStateFilter] = useState<"" | PoamState>("");
  const [overdueOnly, setOverdueOnly] = useState(false);

  // Propose / New panels
  const [activePanel, setActivePanel] = useState<"none" | "propose" | "new">(
    initialControlId ? "new" : "none",
  );
  const [proposeFw, setProposeFw] = useState(initialFrameworkId || "cis-controls-v8");
  const [proposeOwner, setProposeOwner] = useState("");
  const [proposeDue, setProposeDue] = useState("");

  // New item state
  const [newFw, setNewFw] = useState(initialFrameworkId || "cis-controls-v8");
  const [newControlId, setNewControlId] = useState(initialControlId);
  const [newWeakness, setNewWeakness] = useState("");
  const [newPlan, setNewPlan] = useState("");
  const [newSeverity, setNewSeverity] = useState<PoamSeverity>("high");
  const [newOwner, setNewOwner] = useState("");
  const [newDue, setNewDue] = useState("");

  const loadPoam = useCallback(async (): Promise<void> => {
    setError(null);
    try {
      setView(await fetchTenantPoam(tenantId, fetcher));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [tenantId, fetcher]);

  useEffect(() => {
    setLoading(true);
    void loadPoam();
  }, [loadPoam]);

  const handlePropose = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await proposePoamItems(
        tenantId,
        {
          frameworkId: proposeFw,
          owner: proposeOwner.trim() || null,
          dueDate: proposeDue.trim() || null,
        },
        fetcher,
      );
      setNotice(`Opened ${res.createdCount} POA&M item(s) from failing controls in ${proposeFw}.`);
      setActivePanel("none");
      await loadPoam();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateNew = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await createPoamItem(
        tenantId,
        {
          frameworkId: newFw,
          controlId: newControlId.trim(),
          weakness: newWeakness.trim(),
          remediationPlan: newPlan.trim(),
          severity: newSeverity,
          owner: newOwner.trim() || null,
          dueDate: newDue.trim() || null,
        },
        fetcher,
      );
      setNotice(`Created POA&M item for ${newFw}:${newControlId.trim()}.`);
      setNewControlId("");
      setNewWeakness("");
      setNewPlan("");
      setActivePanel("none");
      await loadPoam();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStateChange = async (item: PoamItemView, state: PoamState): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await updatePoamItem(tenantId, item.id, { state }, fetcher);
      setNotice(`Updated ${item.frameworkId}:${item.controlId} to ${POAM_STATE_LABELS[state]}.`);
      await loadPoam();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const visibleItems = useMemo(() => {
    if (!view) return [];
    const q = search.trim().toLowerCase();
    return view.items.filter((i) => {
      if (frameworkFilter && i.frameworkId !== frameworkFilter) return false;
      if (stateFilter && i.state !== stateFilter) return false;
      if (overdueOnly && !i.isOverdue) return false;
      if (q && !`${i.controlId} ${i.controlTitle} ${i.weakness} ${i.owner ?? ""}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [view, search, frameworkFilter, stateFilter, overdueOnly]);

  if (loading && !view) {
    return (
      <div style={pageStyle} data-testid="poam-loading">
        <p style={{ color: "var(--text-soft)" }}>Loading POA&amp;M register...</p>
      </div>
    );
  }

  return (
    <div style={pageStyle} data-testid="poam-console">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: "24px", fontWeight: 700 }}>Plan of Action &amp; Milestones (POA&amp;M)</h1>
          <p style={{ margin: "4px 0 0", fontSize: "13.5px", color: "var(--text-soft)" }}>
            Track failing control weaknesses, owners, milestones, and due dates for{" "}
            <strong style={{ color: "var(--text)" }}>{view?.tenantName ?? tenantId}</strong>. Controls that pass
            automatically flag their POA&amp;M items for closure.
          </p>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <button
            type="button"
            onClick={() => setActivePanel(activePanel === "propose" ? "none" : "propose")}
            data-testid="poam-propose-toggle"
            style={{ padding: "8px 14px", borderRadius: "6px", border: "none", background: "var(--accent)", color: "var(--on-accent)", fontSize: "13px", fontWeight: 600, cursor: "pointer" }}
          >
            Propose from failing controls
          </button>
          <button
            type="button"
            onClick={() => setActivePanel(activePanel === "new" ? "none" : "new")}
            data-testid="poam-new-toggle"
            style={{ padding: "8px 13px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg-elev)", color: "var(--text)", fontSize: "13px", fontWeight: 600, cursor: "pointer" }}
          >
            New item
          </button>
          <a href={poamExportUrl(tenantId, "docx")} style={{ padding: "8px 12px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg-elev)", color: "var(--text)", fontSize: "13px", fontWeight: 600, textDecoration: "none" }}>
            Word
          </a>
          <a href={poamExportUrl(tenantId, "csv")} style={{ padding: "8px 12px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg-elev)", color: "var(--text)", fontSize: "13px", fontWeight: 600, textDecoration: "none" }}>
            CSV
          </a>
        </div>
      </div>

      {error && (
        <div role="alert" style={{ padding: "10px 14px", borderRadius: "8px", background: "var(--danger-soft)", border: "1px solid var(--danger)", color: "var(--danger-text)", fontSize: "13px" }}>
          {error}
        </div>
      )}
      {notice && (
        <div role="status" data-testid="poam-notice" style={{ padding: "10px 14px", borderRadius: "8px", background: "var(--success-soft)", border: "1px solid var(--success)", color: "var(--success-text)", fontSize: "13px" }}>
          {notice}
        </div>
      )}

      {view && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "10px" }}>
          {[
            { label: "Total Items", value: String(view.summary.total), sub: "Tracked weaknesses" },
            { label: "Open / In Progress", value: String(view.summary.open + view.summary.inProgress), sub: "Active remediation" },
            { label: "Overdue", value: String(view.summary.overdue), sub: "Past due date" },
            { label: "Proposed Closure", value: String(view.summary.proposedClosure), sub: "Ready for sign-off" },
            { label: "Closed", value: String(view.summary.closed), sub: "Verified resolved" },
          ].map((kpi) => (
            <div key={kpi.label} style={{ ...cardStyle, padding: "12px 14px" }}>
              <div style={{ fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-soft)", fontWeight: 600 }}>{kpi.label}</div>
              <div style={{ fontSize: "22px", fontWeight: 700, marginTop: "2px" }}>{kpi.value}</div>
              <div style={{ fontSize: "11.5px", color: "var(--text-soft)" }}>{kpi.sub}</div>
            </div>
          ))}
        </div>
      )}

      {activePanel === "propose" && (
        <form onSubmit={handlePropose} style={{ ...cardStyle, borderColor: "var(--accent)", display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "flex-end" }} data-testid="poam-propose-form">
          <div style={{ flex: "1 1 200px" }}>
            <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Framework</label>
            <select aria-label="Propose framework" style={inputStyle} value={proposeFw} onChange={(e) => setProposeFw(e.target.value)}>
              {FRAMEWORKS.map((fw) => (
                <option key={fw.id} value={fw.id}>{fw.label}</option>
              ))}
            </select>
          </div>
          <div style={{ flex: "1 1 180px" }}>
            <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Default Owner</label>
            <input type="text" style={inputStyle} placeholder="e.g. SecOps" value={proposeOwner} onChange={(e) => setProposeOwner(e.target.value)} />
          </div>
          <div style={{ flex: "1 1 160px" }}>
            <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Default Due Date</label>
            <input type="date" style={inputStyle} value={proposeDue} onChange={(e) => setProposeDue(e.target.value)} />
          </div>
          <button type="submit" disabled={busy} data-testid="poam-propose-submit" style={{ padding: "8px 14px", borderRadius: "6px", border: "none", background: "var(--accent)", color: "var(--on-accent)", fontWeight: 600, cursor: "pointer" }}>
            Generate POA&amp;M Items
          </button>
        </form>
      )}

      {activePanel === "new" && (
        <form onSubmit={handleCreateNew} style={{ ...cardStyle, borderColor: "var(--accent)", display: "flex", flexDirection: "column", gap: "10px" }} data-testid="poam-new-form">
          <h3 style={{ margin: 0, fontSize: "15px" }}>New POA&amp;M Item</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "10px" }}>
            <div>
              <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Framework</label>
              <select style={inputStyle} value={newFw} onChange={(e) => setNewFw(e.target.value)}>
                {FRAMEWORKS.map((fw) => <option key={fw.id} value={fw.id}>{fw.label}</option>)}
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Control ID</label>
              <input type="text" required aria-label="POA&M control ID" style={inputStyle} value={newControlId} onChange={(e) => setNewControlId(e.target.value)} placeholder="e.g. 12.2" />
            </div>
            <div>
              <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Severity</label>
              <select style={inputStyle} value={newSeverity} onChange={(e) => setNewSeverity(e.target.value as PoamSeverity)}>
                {POAM_SEVERITIES.map((s) => <option key={s} value={s}>{s.toUpperCase()}</option>)}
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Owner</label>
              <input type="text" style={inputStyle} value={newOwner} onChange={(e) => setNewOwner(e.target.value)} />
            </div>
            <div>
              <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Due Date</label>
              <input type="date" style={inputStyle} value={newDue} onChange={(e) => setNewDue(e.target.value)} />
            </div>
          </div>
          <div>
            <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Weakness Description</label>
            <input type="text" required aria-label="Weakness description" style={inputStyle} value={newWeakness} onChange={(e) => setNewWeakness(e.target.value)} />
          </div>
          <div>
            <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Planned Remediation</label>
            <input type="text" style={inputStyle} value={newPlan} onChange={(e) => setNewPlan(e.target.value)} />
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <button type="button" onClick={() => setActivePanel("none")} style={{ padding: "7px 12px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", cursor: "pointer" }}>Cancel</button>
            <button type="submit" disabled={busy} data-testid="poam-new-submit" style={{ padding: "7px 14px", borderRadius: "6px", border: "none", background: "var(--accent)", color: "var(--on-accent)", fontWeight: 600, cursor: "pointer" }}>Create Item</button>
          </div>
        </form>
      )}

      {/* Filter Bar */}
      <div style={{ ...cardStyle, display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
        <input type="search" placeholder="Search control, weakness, owner..." value={search} onChange={(e) => setSearch(e.target.value)} style={{ ...inputStyle, width: "auto", minWidth: "220px" }} />
        <select aria-label="Filter POA&M framework" value={frameworkFilter} onChange={(e) => setFrameworkFilter(e.target.value)} style={{ ...inputStyle, width: "auto" }}>
          <option value="">All frameworks</option>
          {FRAMEWORKS.map((fw) => <option key={fw.id} value={fw.id}>{fw.label}</option>)}
        </select>
        <select aria-label="Filter POA&M state" value={stateFilter} onChange={(e) => setStateFilter(e.target.value as "" | PoamState)} style={{ ...inputStyle, width: "auto" }}>
          <option value="">All states</option>
          {POAM_STATES.map((s) => <option key={s} value={s}>{POAM_STATE_LABELS[s]}</option>)}
        </select>
        <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "12.5px", color: "var(--text-soft)" }}>
          <input type="checkbox" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} />
          Overdue only
        </label>
      </div>

      {/* POA&M Table */}
      <div style={{ ...cardStyle, padding: 0, overflowX: "auto" }}>
        {visibleItems.length === 0 ? (
          <div style={{ padding: "28px", textAlign: "center", color: "var(--text-soft)" }}>
            No POA&amp;M items found. Click <strong>Propose from failing controls</strong> to open items automatically.
          </div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
            <thead>
              <tr>
                <th style={{ textAlign: "left", padding: "11px 14px", borderBottom: "1px solid var(--border)" }}>Control</th>
                <th style={{ textAlign: "left", padding: "11px 12px", borderBottom: "1px solid var(--border)" }}>Weakness &amp; Plan</th>
                <th style={{ textAlign: "left", padding: "11px 12px", borderBottom: "1px solid var(--border)" }}>Severity</th>
                <th style={{ textAlign: "left", padding: "11px 12px", borderBottom: "1px solid var(--border)" }}>Owner / Due</th>
                <th style={{ textAlign: "left", padding: "11px 12px", borderBottom: "1px solid var(--border)" }}>State</th>
                <th style={{ textAlign: "right", padding: "11px 14px", borderBottom: "1px solid var(--border)" }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {visibleItems.map((item) => (
                <tr key={item.id} data-testid={`poam-row-${item.id}`}>
                  <td style={{ padding: "10px 14px", borderBottom: "1px solid var(--border)", whiteSpace: "nowrap" }}>
                    <Link
                      href={`/frameworks/${encodeURIComponent(item.frameworkId)}?tenantId=${encodeURIComponent(tenantId)}`}
                      style={{ fontWeight: 700, color: "var(--accent-text, var(--accent))", textDecoration: "none" }}
                    >
                      {item.frameworkId}:{item.controlId}
                    </Link>
                    <div style={{ fontSize: "11.5px", color: "var(--text-soft)", maxWidth: "180px", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {item.controlTitle}
                    </div>
                  </td>
                  <td style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)", maxWidth: "420px" }}>
                    <div style={{ fontWeight: 600 }}>{item.weakness}</div>
                    {item.remediationPlan && (
                      <div style={{ fontSize: "12px", color: "var(--text-soft)", marginTop: "2px" }}>{item.remediationPlan}</div>
                    )}
                    {item.closureSuggested && (
                      <div
                        data-testid={`poam-closure-badge-${item.id}`}
                        style={{
                          marginTop: "4px",
                          display: "inline-block",
                          padding: "2px 8px",
                          borderRadius: "999px",
                          fontSize: "11px",
                          fontWeight: 600,
                          background: "var(--success-soft)",
                          color: "var(--success-text)",
                          border: "1px solid var(--success)",
                        }}
                      >
                        Control now passing — ready to close
                      </div>
                    )}
                  </td>
                  <td style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)", textTransform: "uppercase", fontWeight: 700, fontSize: "11.5px" }}>
                    {item.severity}
                  </td>
                  <td style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)", fontSize: "12px", color: "var(--text-soft)" }}>
                    <div>{item.owner ?? "Unassigned"}</div>
                    <div>{item.dueDate ?? "No due date"}</div>
                    {item.isOverdue && (
                      <div style={{ color: "var(--danger-text, var(--danger))", fontWeight: 600 }}>
                        {item.daysOverdue}d overdue
                      </div>
                    )}
                  </td>
                  <td style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)" }}>
                    <select
                      aria-label={`State for ${item.id}`}
                      value={item.state}
                      disabled={busy}
                      onChange={(e) => void handleStateChange(item, e.target.value as PoamState)}
                      style={{ ...inputStyle, width: "auto", padding: "4px 8px", fontSize: "12px" }}
                    >
                      {POAM_STATES.map((s) => (
                        <option key={s} value={s}>{POAM_STATE_LABELS[s]}</option>
                      ))}
                    </select>
                  </td>
                  <td style={{ padding: "10px 14px", borderBottom: "1px solid var(--border)", textAlign: "right", whiteSpace: "nowrap" }}>
                    {item.state !== "closed" && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleStateChange(item, "closed")}
                        data-testid={`poam-close-${item.id}`}
                        style={{
                          padding: "5px 10px",
                          borderRadius: "6px",
                          border: "1px solid var(--success)",
                          background: "var(--success-soft)",
                          color: "var(--success-text)",
                          fontSize: "12px",
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        Close
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
