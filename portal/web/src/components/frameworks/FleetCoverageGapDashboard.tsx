"use client";

import React, { useEffect, useMemo, useState, type CSSProperties, type ReactElement } from "react";
import Link from "next/link";
import {
  ENVIRONMENT_SURFACES,
  ENVIRONMENT_SURFACE_LABELS,
  type EnvironmentSurface,
} from "@m365-assess/contracts/environment-profile";
import type {
  ControlFindingSource,
  FleetCoverageGapView,
  FleetCoverageTenantRow,
} from "@m365-assess/contracts/frameworks";
import { fetchFleetCoverageGaps } from "../../lib/frameworksApi";
import type { Fetcher } from "../../lib/remediationApi";

export interface FleetCoverageGapDashboardProps {
  readonly fetcher?: Fetcher;
}

const SOURCE_LABELS: Record<ControlFindingSource, string> = {
  m365: "M365",
  intune: "Intune",
  rmm: "RMM",
  network: "Network",
  agent: "Agent",
  policy: "Policy",
  manual: "Manual",
};

const SOURCE_ORDER: readonly ControlFindingSource[] = [
  "m365",
  "intune",
  "rmm",
  "agent",
  "network",
  "policy",
  "manual",
];

const SHORT_SURFACE_LABELS: Record<EnvironmentSurface, string> = {
  m365: "M365",
  "endpoint-windows": "Win PCs",
  "endpoint-macos": "macOS",
  "server-windows": "Win Srv",
  "server-linux": "Linux Srv",
  hypervisor: "Hypervisor",
  network: "Network",
  wireless: "Wireless",
  documentation: "Docs",
};

const pageStyle: CSSProperties = {
  padding: "24px",
  maxWidth: "1440px",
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

const buttonLinkStyle: CSSProperties = {
  padding: "8px 14px",
  borderRadius: "6px",
  border: "1px solid var(--border)",
  background: "var(--bg-elev)",
  color: "var(--text)",
  fontSize: "13px",
  fontWeight: 600,
  textDecoration: "none",
  whiteSpace: "nowrap",
};

function toneForPercent(pct: number): { bg: string; fg: string; border: string } {
  if (pct >= 80) {
    return {
      bg: "var(--success-soft)",
      fg: "var(--success-text)",
      border: "var(--success)",
    };
  }
  if (pct >= 30) {
    return {
      bg: "var(--warn-soft, rgba(217, 119, 6, 0.14))",
      fg: "var(--warn-text, #b45309)",
      border: "var(--warn, #d97706)",
    };
  }
  return {
    bg: "var(--danger-soft)",
    fg: "var(--danger-text)",
    border: "var(--danger)",
  };
}

function sourceBadgeStyle(source: ControlFindingSource): CSSProperties {
  const isManual = source === "manual";
  return {
    display: "inline-flex",
    alignItems: "center",
    padding: "2px 8px",
    borderRadius: "999px",
    fontSize: "11px",
    fontWeight: 600,
    background: isManual ? "var(--warn-soft, rgba(217, 119, 6, 0.14))" : "var(--accent-soft, rgba(37, 99, 235, 0.14))",
    color: isManual ? "var(--warn-text, #b45309)" : "var(--accent-text, var(--accent))",
    border: `1px solid ${isManual ? "var(--warn, #d97706)" : "var(--accent, #2563eb)"}`,
    whiteSpace: "nowrap",
  };
}

function severityBadgeStyle(severity: string): CSSProperties {
  const norm = severity.toLowerCase();
  const isHigh = norm === "critical" || norm === "high";
  return {
    display: "inline-flex",
    alignItems: "center",
    padding: "2px 8px",
    borderRadius: "999px",
    fontSize: "11px",
    fontWeight: 600,
    background: isHigh ? "var(--danger-soft)" : "var(--bg)",
    color: isHigh ? "var(--danger-text)" : "var(--text-soft)",
    border: `1px solid ${isHigh ? "var(--danger)" : "var(--border)"}`,
    whiteSpace: "nowrap",
  };
}

export function FleetCoverageGapDashboard({ fetcher }: FleetCoverageGapDashboardProps): ReactElement {
  const [frameworkId, setFrameworkId] = useState("cis-controls-v8");
  const [view, setView] = useState<FleetCoverageGapView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedSurface, setSelectedSurface] = useState<EnvironmentSurface | "all">("all");
  const [search, setSearch] = useState("");
  const [gapsOnly, setGapsOnly] = useState(false);
  const [sortBy, setSortBy] = useState<"automation-asc" | "manual-desc" | "automation-desc" | "name">("automation-asc");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const data = await fetchFleetCoverageGaps(frameworkId, fetcher);
        if (active) setView(data);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [frameworkId, fetcher]);

  const highestGapSurface = useMemo(() => {
    if (!view) return null;
    const candidates = view.surfaces.filter((s) => s.manualChecks > 0);
    if (candidates.length === 0) return null;
    return [...candidates].sort((a, b) => b.manualChecks - a.manualChecks)[0] ?? null;
  }, [view]);

  const filteredTenants = useMemo((): readonly FleetCoverageTenantRow[] => {
    if (!view) return [];
    const q = search.trim().toLowerCase();
    const filtered = view.tenants.filter((t) => {
      if (gapsOnly && t.manualChecks === 0) return false;
      if (selectedSurface !== "all") {
        const cell = t.surfaces[selectedSurface];
        if (!cell || cell.applicable === 0) return false;
        if (gapsOnly && cell.manual === 0) return false;
      }
      if (q) {
        const hay = `${t.tenantName} ${t.defaultDomain ?? ""} ${t.tenantId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (sortBy === "automation-asc") return a.automationPercent - b.automationPercent;
      if (sortBy === "automation-desc") return b.automationPercent - a.automationPercent;
      if (sortBy === "manual-desc") return b.manualChecks - a.manualChecks;
      return a.tenantName.localeCompare(b.tenantName);
    });
  }, [view, search, gapsOnly, selectedSurface, sortBy]);

  const filteredChecks = useMemo(() => {
    if (!view) return [];
    if (selectedSurface === "all") return view.topManualChecks;
    return view.topManualChecks.filter((c) => c.surface === selectedSurface);
  }, [view, selectedSurface]);

  if (loading) {
    return (
      <div style={pageStyle} data-testid="coverage-gaps-loading">
        <p style={{ color: "var(--text-soft)" }}>Loading cross-client coverage gap analysis...</p>
      </div>
    );
  }

  if (error || !view) {
    return (
      <div style={pageStyle} data-testid="coverage-gaps-error">
        <div
          role="alert"
          style={{
            ...cardStyle,
            background: "var(--danger-soft)",
            borderColor: "var(--danger)",
            color: "var(--danger-text)",
          }}
        >
          <strong>Could not load coverage gap dashboard</strong>
          <p style={{ margin: "6px 0 0" }}>{error ?? "Unknown error"}</p>
        </div>
      </div>
    );
  }

  return (
    <div style={pageStyle} data-testid="fleet-coverage-gap-dashboard">
      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: "24px", fontWeight: 700 }}>Cross-Client Coverage Gap Dashboard</h1>
          <p style={{ margin: "4px 0 0", fontSize: "13.5px", color: "var(--text-soft)" }}>
            Manual attestation vs. automated telemetry (M365, Intune, RMM, First-Party Agent, Auvik/Network, Policies)
            across every surface and OS in your client fleet.
          </p>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
          <select
            aria-label="Coverage framework"
            value={frameworkId}
            onChange={(e) => setFrameworkId(e.target.value)}
            style={{
              padding: "8px 10px",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              background: "var(--bg-elev)",
              color: "var(--text)",
              fontSize: "13px",
              fontWeight: 600,
            }}
          >
            {(view.availableFrameworks.length > 0
              ? view.availableFrameworks
              : [{ frameworkId: view.frameworkId, label: view.frameworkLabel, version: "" }]
            ).map((fw) => (
              <option key={fw.frameworkId} value={fw.frameworkId}>
                {fw.label}
              </option>
            ))}
          </select>
          <Link href="/frameworks/fleet" style={buttonLinkStyle}>
            Fleet compliance matrix &rarr;
          </Link>
          <Link href="/devices/agents" style={buttonLinkStyle}>
            Enrol agents &rarr;
          </Link>
        </div>
      </div>

      {/* KPI Strip */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: "12px" }}>
        <div style={{ ...cardStyle, padding: "14px 16px" }}>
          <div style={{ fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-soft)", fontWeight: 600 }}>
            Fleet Automation Rate
          </div>
          <div style={{ fontSize: "24px", fontWeight: 700, marginTop: "2px" }}>
            {view.summary.overallAutomationPercent}%
          </div>
          <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>
            {view.summary.automatedChecks} automated / {view.summary.manualChecks} manual checks across {view.summary.totalTenants} clients
          </div>
        </div>

        <div style={{ ...cardStyle, padding: "14px 16px" }}>
          <div style={{ fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-soft)", fontWeight: 600 }}>
            Linux Server Coverage
          </div>
          <div style={{ fontSize: "24px", fontWeight: 700, marginTop: "2px" }}>
            {view.summary.clientsWithLinuxServers > 0 ? `${view.summary.linuxServerAutomationPercent}%` : "N/A"}
          </div>
          <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>
            {view.summary.clientsWithLinuxServers > 0
              ? `${view.summary.clientsWithLinuxServers} client(s) running Linux servers`
              : "No clients configured with Linux servers"}
          </div>
        </div>

        <div style={{ ...cardStyle, padding: "14px 16px" }}>
          <div style={{ fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-soft)", fontWeight: 600 }}>
            Unanswered Manual Checks
          </div>
          <div style={{ fontSize: "24px", fontWeight: 700, marginTop: "2px" }}>
            {view.summary.unansweredManualChecks}
          </div>
          <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>
            Manual check instances with no active operator attestation
          </div>
        </div>

        <div style={{ ...cardStyle, padding: "14px 16px" }}>
          <div style={{ fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-soft)", fontWeight: 600 }}>
            Highest Manual Gap Surface
          </div>
          <div style={{ fontSize: "18px", fontWeight: 700, marginTop: "4px" }}>
            {highestGapSurface ? ENVIRONMENT_SURFACE_LABELS[highestGapSurface.surface] : "None"}
          </div>
          <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>
            {highestGapSurface
              ? `${highestGapSurface.manualChecks} manual checks (${highestGapSurface.automationPercent}% automated)`
              : "100% automated across active surfaces"}
          </div>
        </div>
      </div>

      {/* Telemetry Source Breakdown */}
      <div style={{ ...cardStyle, display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "10px" }}>
        <div style={{ fontSize: "13px", fontWeight: 600 }}>Telemetry Source Mix ({view.frameworkLabel})</div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          {SOURCE_ORDER.map((src) => {
            const count = view.summary.sourceCounts[src] ?? 0;
            return (
              <span key={src} style={sourceBadgeStyle(src)}>
                {SOURCE_LABELS[src]}: {count}
              </span>
            );
          })}
        </div>
      </div>

      {/* Surface Automation Grid */}
      <div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
          <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 700 }}>
            Coverage by Surface &amp; OS (click a surface to filter clients &amp; checks)
          </h2>
          {selectedSurface !== "all" && (
            <button
              type="button"
              onClick={() => setSelectedSurface("all")}
              style={{
                padding: "5px 10px",
                borderRadius: "6px",
                border: "1px solid var(--border)",
                background: "var(--bg-elev)",
                color: "var(--text)",
                fontSize: "12px",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Clear surface filter ({ENVIRONMENT_SURFACE_LABELS[selectedSurface]})
            </button>
          )}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(290px, 1fr))", gap: "12px" }}>
          {view.surfaces.map((surf) => {
            const active = selectedSurface === surf.surface;
            const tone = surf.totalChecks > 0 ? toneForPercent(surf.automationPercent) : null;
            return (
              <div
                key={surf.surface}
                onClick={() => setSelectedSurface(active ? "all" : surf.surface)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setSelectedSurface(active ? "all" : surf.surface);
                  }
                }}
                style={{
                  ...cardStyle,
                  cursor: "pointer",
                  borderColor: active ? "var(--accent, #2563eb)" : "var(--border)",
                  boxShadow: active ? "0 0 0 2px var(--accent-soft, rgba(37, 99, 235, 0.25))" : "var(--shadow-card)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "8px",
                }}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px" }}>
                  <strong style={{ fontSize: "14px" }}>{ENVIRONMENT_SURFACE_LABELS[surf.surface]}</strong>
                  {tone ? (
                    <span
                      style={{
                        padding: "2px 8px",
                        borderRadius: "999px",
                        fontSize: "11.5px",
                        fontWeight: 700,
                        background: tone.bg,
                        color: tone.fg,
                        border: `1px solid ${tone.border}`,
                      }}
                    >
                      {surf.automationPercent}% auto
                    </span>
                  ) : (
                    <span style={{ fontSize: "11.5px", color: "var(--text-soft)" }}>Not in scope</span>
                  )}
                </div>

                {/* Progress bar */}
                <div
                  style={{
                    height: "8px",
                    borderRadius: "999px",
                    background: "var(--bg)",
                    border: "1px solid var(--border)",
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      width: `${surf.totalChecks > 0 ? surf.automationPercent : 0}%`,
                      height: "100%",
                      background: surf.automationPercent >= 80 ? "var(--success)" : surf.automationPercent >= 30 ? "var(--warn, #d97706)" : "var(--danger)",
                    }}
                  />
                </div>

                <div style={{ fontSize: "12px", color: "var(--text-soft)", display: "flex", justifyContent: "space-between" }}>
                  <span>{surf.activeTenants} active client(s)</span>
                  <span>
                    {surf.automatedChecks} auto · {surf.manualChecks} manual
                  </span>
                </div>

                <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
                  {SOURCE_ORDER.filter((s) => (surf.sources[s] ?? 0) > 0).map((s) => (
                    <span key={s} style={sourceBadgeStyle(s)}>
                      {SOURCE_LABELS[s]} {surf.sources[s]}
                    </span>
                  ))}
                </div>

                {surf.manualChecks > 0 && (
                  <div style={{ fontSize: "12px", color: "var(--text-soft)", marginTop: "2px", display: "flex", justifyContent: "space-between", gap: "8px", alignItems: "center" }}>
                    <span>{surf.recommendedUpgradePath}</span>
                    <Link
                      href={surf.recommendedRoute}
                      onClick={(e) => e.stopPropagation()}
                      style={{ color: "var(--accent, #2563eb)", fontWeight: 600, textDecoration: "none", whiteSpace: "nowrap" }}
                    >
                      Configure &rarr;
                    </Link>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Client x Surface Heatmap */}
      <div style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: "12px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
          <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 700 }}>
            Client × Surface Automation Matrix ({filteredTenants.length})
          </h2>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
            <input
              type="search"
              placeholder="Search clients..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              data-testid="coverage-search"
              style={{
                padding: "6px 10px",
                borderRadius: "6px",
                border: "1px solid var(--border)",
                background: "var(--bg)",
                color: "var(--text)",
                fontSize: "13px",
                minWidth: "190px",
              }}
            />
            <select
              aria-label="Sort clients by coverage"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              style={{
                padding: "6px 10px",
                borderRadius: "6px",
                border: "1px solid var(--border)",
                background: "var(--bg)",
                color: "var(--text)",
                fontSize: "13px",
              }}
            >
              <option value="automation-asc">Lowest automation first</option>
              <option value="manual-desc">Most manual checks first</option>
              <option value="automation-desc">Highest automation first</option>
              <option value="name">Client name (A–Z)</option>
            </select>
            <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "12.5px", color: "var(--text-soft)" }}>
              <input type="checkbox" checked={gapsOnly} onChange={(e) => setGapsOnly(e.target.checked)} />
              Manual gaps only
            </label>
          </div>
        </div>

        <div style={{ overflowX: "auto" }}>
          {filteredTenants.length === 0 ? (
            <div style={{ padding: "24px", textAlign: "center", color: "var(--text-soft)" }}>
              No clients match the current coverage filters.
            </div>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12.5px" }}>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--border)", textAlign: "left" }}>
                  <th style={{ padding: "8px 10px", minWidth: "200px" }}>Client &amp; Active Telemetry</th>
                  <th style={{ padding: "8px 10px" }}>Overall</th>
                  {ENVIRONMENT_SURFACES.map((s) => (
                    <th key={s} style={{ padding: "8px 6px", textAlign: "center", whiteSpace: "nowrap" }}>
                      {SHORT_SURFACE_LABELS[s]}
                    </th>
                  ))}
                  <th style={{ padding: "8px 10px", minWidth: "240px" }}>Top Recommended Upgrade</th>
                </tr>
              </thead>
              <tbody>
                {filteredTenants.map((t) => {
                  const overallTone = toneForPercent(t.automationPercent);
                  return (
                    <tr key={t.tenantId} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "10px" }}>
                        <Link
                          href={`/frameworks/${encodeURIComponent(view.frameworkId)}?tenantId=${encodeURIComponent(t.tenantId)}`}
                          style={{ fontWeight: 700, color: "var(--text)", textDecoration: "none" }}
                        >
                          {t.tenantName}
                        </Link>
                        <div style={{ display: "flex", gap: "4px", flexWrap: "wrap", marginTop: "4px" }}>
                          {t.activeTelemetrySources.length > 0 ? (
                            t.activeTelemetrySources.map((src) => (
                              <span key={src} style={sourceBadgeStyle(src)}>
                                {SOURCE_LABELS[src]}
                              </span>
                            ))
                          ) : (
                            <span style={sourceBadgeStyle("manual")}>Manual only</span>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: "10px", whiteSpace: "nowrap" }}>
                        <span
                          style={{
                            padding: "3px 8px",
                            borderRadius: "999px",
                            fontWeight: 700,
                            background: overallTone.bg,
                            color: overallTone.fg,
                            border: `1px solid ${overallTone.border}`,
                          }}
                        >
                          {t.automationPercent}%
                        </span>
                        <div style={{ fontSize: "11px", color: "var(--text-soft)", marginTop: "3px" }}>
                          {t.automatedChecks}/{t.totalApplicableChecks}
                        </div>
                      </td>
                      {ENVIRONMENT_SURFACES.map((s) => {
                        const cell = t.surfaces[s];
                        if (!cell || cell.applicable === 0) {
                          return (
                            <td key={s} style={{ padding: "6px", textAlign: "center", color: "var(--text-soft)" }}>
                              —
                            </td>
                          );
                        }
                        const ct = toneForPercent(cell.automationPercent);
                        return (
                          <td key={s} style={{ padding: "6px", textAlign: "center" }}>
                            <div
                              title={`${ENVIRONMENT_SURFACE_LABELS[s]}: ${cell.automated} automated, ${cell.manual} manual`}
                              style={{
                                display: "inline-block",
                                padding: "3px 7px",
                                borderRadius: "6px",
                                background: ct.bg,
                                color: ct.fg,
                                border: `1px solid ${ct.border}`,
                                fontWeight: 700,
                                minWidth: "44px",
                              }}
                            >
                              {cell.automationPercent}%
                            </div>
                          </td>
                        );
                      })}
                      <td style={{ padding: "10px", fontSize: "12px", color: "var(--text-soft)" }}>
                        {t.topRecommendedAction}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Top Manual Checks Across Fleet */}
      <div style={cardStyle}>
        <h2 style={{ margin: "0 0 8px", fontSize: "16px", fontWeight: 700 }}>
          Top Checks Still Relying on Manual Attestation ({filteredChecks.length})
        </h2>
        <p style={{ margin: "0 0 12px", fontSize: "12.5px", color: "var(--text-soft)" }}>
          Checks ranked by how many active clients still require manual attestation. When an automated source is already
          covering the check on other clients, it appears under <strong>Proven Automated Source</strong>.
        </p>
        {filteredChecks.length === 0 ? (
          <div style={{ color: "var(--success-text)", fontSize: "13px" }}>
            No manual check gaps found for the selected filter.
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)" }}>
                  <th style={{ padding: "8px" }}>Check ID</th>
                  <th style={{ padding: "8px" }}>Control / Check</th>
                  <th style={{ padding: "8px" }}>Surface</th>
                  <th style={{ padding: "8px" }}>Severity</th>
                  <th style={{ padding: "8px" }}>Manual / Auto Clients</th>
                  <th style={{ padding: "8px" }}>Proven Automated Source</th>
                  <th style={{ padding: "8px" }}>Clients Needing Automation</th>
                </tr>
              </thead>
              <tbody>
                {filteredChecks.map((ck) => (
                  <tr key={ck.checkId} style={{ borderBottom: "1px solid var(--border)" }}>
                    <td style={{ padding: "8px", fontFamily: "monospace", fontWeight: 700, whiteSpace: "nowrap" }}>
                      {ck.checkId}
                    </td>
                    <td style={{ padding: "8px" }}>{ck.name}</td>
                    <td style={{ padding: "8px", whiteSpace: "nowrap" }}>{SHORT_SURFACE_LABELS[ck.surface]}</td>
                    <td style={{ padding: "8px" }}>
                      <span style={severityBadgeStyle(ck.severity)}>{ck.severity}</span>
                    </td>
                    <td style={{ padding: "8px", whiteSpace: "nowrap" }}>
                      <strong>{ck.manualTenants}</strong> manual / {ck.automatedTenants} auto
                    </td>
                    <td style={{ padding: "8px" }}>
                      <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
                        {ck.activeSources.length > 0 ? (
                          ck.activeSources.map((src) => (
                            <span key={src} style={sourceBadgeStyle(src)}>
                              {SOURCE_LABELS[src]}
                            </span>
                          ))
                        ) : (
                          <span style={{ fontSize: "12px", color: "var(--text-soft)" }}>Not yet automated in fleet</span>
                        )}
                      </div>
                    </td>
                    <td style={{ padding: "8px", fontSize: "12px", color: "var(--text-soft)" }}>
                      {ck.manualTenantNames.join(", ")}
                      {ck.manualTenants > ck.manualTenantNames.length
                        ? ` (+${ck.manualTenants - ck.manualTenantNames.length} more)`
                        : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
