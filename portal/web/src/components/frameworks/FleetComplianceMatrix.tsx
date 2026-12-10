"use client";

import React, { useEffect, useMemo, useState, type CSSProperties, type ReactElement } from "react";
import Link from "next/link";
import {
  FIREWALL_VENDOR_LABELS,
  HYPERVISOR_VENDOR_LABELS,
  NETWORK_WIRELESS_VENDOR_LABELS,
} from "@m365-assess/contracts/environment-profile";
import type { FleetComplianceCell, FleetComplianceTenantRow, FleetComplianceView } from "@m365-assess/contracts/frameworks";
import { fetchFleetCompliance } from "../../lib/frameworksApi";
import type { Fetcher } from "../../lib/remediationApi";

export interface FleetComplianceMatrixProps {
  readonly fetcher?: Fetcher;
}

const MSP_CORE_FRAMEWORKS = [
  "cis-controls-v8",
  "cis-m365-v6",
  "cmmc",
  "hipaa",
  "pci-dss",
  "nist-csf",
  "soc2",
] as const;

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

function cellColor(cell: FleetComplianceCell): { bg: string; fg: string; border: string } {
  if (!cell.enrolled) {
    return {
      bg: "var(--bg)",
      fg: "var(--text-soft)",
      border: "var(--border)",
    };
  }
  if (cell.readinessPercent >= 80) {
    return {
      bg: "var(--success-soft)",
      fg: "var(--success-text)",
      border: "var(--success)",
    };
  }
  if (cell.readinessPercent >= 50) {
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

function stackTagline(row: FleetComplianceTenantRow): string {
  const p = row.environmentProfile;
  const parts = [
    FIREWALL_VENDOR_LABELS[p.firewallVendor],
    NETWORK_WIRELESS_VENDOR_LABELS[p.networkWirelessVendor],
  ];
  if (p.hypervisor !== "none") parts.push(HYPERVISOR_VENDOR_LABELS[p.hypervisor]);
  if (p.hasOnPremServers && p.serverOs !== "none") parts.push(`Servers: ${p.serverOs}`);
  return parts.join(" · ");
}

export function FleetComplianceMatrix({ fetcher }: FleetComplianceMatrixProps): ReactElement {
  const [view, setView] = useState<FleetComplianceView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [columnPreset, setColumnPreset] = useState<"msp-core" | "all">("msp-core");
  const [enrolledOnlyRows, setEnrolledOnlyRows] = useState(false);
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<"readiness-asc" | "readiness-desc" | "gaps-desc" | "name">("readiness-asc");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const data = await fetchFleetCompliance(
          columnPreset === "msp-core" ? MSP_CORE_FRAMEWORKS : undefined,
          fetcher,
        );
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
  }, [columnPreset, fetcher]);

  const rows = useMemo(() => {
    if (!view) return [];
    const q = search.trim().toLowerCase();
    const filtered = view.tenants.filter((t) => {
      if (enrolledOnlyRows && t.enrolledCount === 0) return false;
      if (q) {
        const hay = `${t.tenantName} ${t.defaultDomain ?? ""} ${t.tenantId}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === "readiness-asc") return a.averageReadinessPercent - b.averageReadinessPercent;
      if (sortBy === "readiness-desc") return b.averageReadinessPercent - a.averageReadinessPercent;
      if (sortBy === "gaps-desc") return b.totalOpenGaps - a.totalOpenGaps;
      return a.tenantName.localeCompare(b.tenantName);
    });
  }, [view, search, enrolledOnlyRows, sortBy]);

  if (loading) {
    return (
      <div style={pageStyle} data-testid="fleet-compliance-loading">
        <p style={{ color: "var(--text-soft)" }}>Loading fleet compliance matrix...</p>
      </div>
    );
  }

  if (error || !view) {
    return (
      <div style={pageStyle} data-testid="fleet-compliance-error">
        <div
          role="alert"
          style={{
            ...cardStyle,
            background: "var(--danger-soft)",
            borderColor: "var(--danger)",
            color: "var(--danger-text)",
          }}
        >
          <strong>Could not load fleet compliance matrix</strong>
          <p style={{ margin: "6px 0 0" }}>{error ?? "Unknown error"}</p>
        </div>
      </div>
    );
  }

  return (
    <div style={pageStyle} data-testid="fleet-compliance-matrix">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: "24px", fontWeight: 700 }}>Fleet Compliance Matrix</h1>
          <p style={{ margin: "4px 0 0", fontSize: "13.5px", color: "var(--text-soft)" }}>
            Multi-surface compliance readiness ranked across all managed clients in your scope. Highlighted cells denote
            actively enrolled frameworks; click any cell to open that client&apos;s worksheet.
          </p>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <Link
            href="/frameworks/coverage-gaps"
            style={{
              padding: "8px 14px",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              background: "var(--bg-elev)",
              color: "var(--text)",
              fontSize: "13px",
              fontWeight: 600,
              textDecoration: "none",
            }}
          >
            Coverage gaps &rarr;
          </Link>
          <Link
            href="/frameworks"
            style={{
              padding: "8px 14px",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              background: "var(--bg-elev)",
              color: "var(--text)",
              fontSize: "13px",
              fontWeight: 600,
              textDecoration: "none",
            }}
          >
            Single-client hub →
          </Link>
        </div>
      </div>

      {/* KPI Strip */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "12px" }}>
        {[
          { label: "Managed Clients", value: String(view.summary.totalTenants), sub: "Active in caller scope" },
          { label: "Enrolled Clients", value: String(view.summary.enrolledTenants), sub: "With active framework enrolments" },
          { label: "Average Readiness", value: `${view.summary.averageReadinessPercent}%`, sub: "Across enrolled / baseline posture" },
          { label: "Total Open Gaps", value: String(view.summary.totalOpenGaps), sub: "Failing or partial controls" },
        ].map((kpi) => (
          <div key={kpi.label} style={{ ...cardStyle, padding: "12px 16px" }}>
            <div style={{ fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-soft)", fontWeight: 600 }}>
              {kpi.label}
            </div>
            <div style={{ fontSize: "22px", fontWeight: 700, marginTop: "2px" }}>{kpi.value}</div>
            <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>{kpi.sub}</div>
          </div>
        ))}
      </div>

      {/* Controls */}
      <div style={{ ...cardStyle, display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
        <input
          type="search"
          placeholder="Search clients..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          data-testid="fleet-search"
          style={{
            padding: "7px 10px",
            borderRadius: "6px",
            border: "1px solid var(--border)",
            background: "var(--bg)",
            color: "var(--text)",
            fontSize: "13px",
            minWidth: "220px",
          }}
        />
        <div style={{ display: "flex", gap: "6px" }}>
          {(
            [
              ["msp-core", "MSP Core (7)"],
              ["all", "All 15 Frameworks"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setColumnPreset(key)}
              style={{
                padding: "6px 12px",
                borderRadius: "999px",
                border: `1px solid ${columnPreset === key ? "var(--accent)" : "var(--border)"}`,
                background: columnPreset === key ? "var(--accent-soft, rgba(37, 99, 235, 0.14))" : "var(--bg)",
                color: columnPreset === key ? "var(--accent-text, var(--accent))" : "var(--text-soft)",
                fontSize: "12.5px",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <select
          aria-label="Sort clients"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
          style={{
            padding: "7px 10px",
            borderRadius: "6px",
            border: "1px solid var(--border)",
            background: "var(--bg)",
            color: "var(--text)",
            fontSize: "13px",
          }}
        >
          <option value="readiness-asc">Lowest readiness first</option>
          <option value="readiness-desc">Highest readiness first</option>
          <option value="gaps-desc">Most open gaps first</option>
          <option value="name">Client name (A–Z)</option>
        </select>
        <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "12.5px", color: "var(--text-soft)" }}>
          <input
            type="checkbox"
            checked={enrolledOnlyRows}
            onChange={(e) => setEnrolledOnlyRows(e.target.checked)}
          />
          Enrolled clients only
        </label>
      </div>

      {/* Matrix Table */}
      <div style={{ ...cardStyle, padding: 0, overflowX: "auto" }}>
        {rows.length === 0 ? (
          <div style={{ padding: "28px", textAlign: "center", color: "var(--text-soft)" }}>
            No clients match the current filters.
          </div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
            <thead>
              <tr>
                <th
                  style={{
                    textAlign: "left",
                    padding: "12px 14px",
                    borderBottom: "1px solid var(--border)",
                    position: "sticky",
                    left: 0,
                    background: "var(--bg-elev)",
                    minWidth: "240px",
                  }}
                >
                  Client
                </th>
                <th style={{ textAlign: "center", padding: "12px 10px", borderBottom: "1px solid var(--border)", whiteSpace: "nowrap" }}>
                  Avg Readiness
                </th>
                {view.frameworks.map((fw) => (
                  <th
                    key={fw.frameworkId}
                    style={{
                      textAlign: "center",
                      padding: "12px 10px",
                      borderBottom: "1px solid var(--border)",
                      minWidth: "110px",
                    }}
                  >
                    <div style={{ fontWeight: 700, fontSize: "12px" }}>{fw.label}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.tenantId} data-testid={`fleet-row-${row.tenantId}`}>
                  <td
                    style={{
                      padding: "12px 14px",
                      borderBottom: "1px solid var(--border)",
                      position: "sticky",
                      left: 0,
                      background: "var(--bg-elev)",
                    }}
                  >
                    <div style={{ fontWeight: 700 }}>
                      <Link
                        href={`/frameworks?tenantId=${encodeURIComponent(row.tenantId)}`}
                        style={{ color: "var(--text)", textDecoration: "none" }}
                      >
                        {row.tenantName}
                      </Link>
                    </div>
                    {row.defaultDomain && (
                      <div style={{ fontSize: "11.5px", color: "var(--text-soft)", fontFamily: "var(--font-mono)" }}>
                        {row.defaultDomain}
                      </div>
                    )}
                    <div style={{ fontSize: "11px", color: "var(--text-soft)", marginTop: "2px" }}>
                      {stackTagline(row)}
                    </div>
                  </td>
                  <td style={{ textAlign: "center", padding: "10px", borderBottom: "1px solid var(--border)" }}>
                    <div style={{ fontWeight: 700, fontSize: "15px" }}>{row.averageReadinessPercent}%</div>
                    <div style={{ fontSize: "11px", color: "var(--text-soft)" }}>
                      {row.enrolledCount} enrolled · {row.totalOpenGaps} open
                    </div>
                  </td>
                  {view.frameworks.map((fw) => {
                    const cell = row.frameworks[fw.frameworkId];
                    if (!cell) {
                      return (
                        <td key={fw.frameworkId} style={{ textAlign: "center", padding: "10px", borderBottom: "1px solid var(--border)" }}>
                          —
                        </td>
                      );
                    }
                    const tone = cellColor(cell);
                    return (
                      <td
                        key={fw.frameworkId}
                        style={{ textAlign: "center", padding: "8px", borderBottom: "1px solid var(--border)" }}
                      >
                        <Link
                          href={`/frameworks/${encodeURIComponent(fw.frameworkId)}?tenantId=${encodeURIComponent(row.tenantId)}`}
                          data-testid={`fleet-cell-${row.tenantId}-${fw.frameworkId}`}
                          style={{
                            display: "inline-flex",
                            flexDirection: "column",
                            alignItems: "center",
                            minWidth: "82px",
                            padding: "6px 8px",
                            borderRadius: "8px",
                            border: `1px solid ${tone.border}`,
                            background: tone.bg,
                            color: tone.fg,
                            textDecoration: "none",
                          }}
                        >
                          <span style={{ fontWeight: 700, fontSize: "13.5px" }}>{cell.readinessPercent}%</span>
                          <span style={{ fontSize: "10.5px", opacity: 0.9 }}>
                            {cell.enrolled ? (cell.targetProfile ? `${cell.targetProfile} · ` : "Enrolled · ") : ""}
                            {cell.openGaps} open
                          </span>
                        </Link>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
