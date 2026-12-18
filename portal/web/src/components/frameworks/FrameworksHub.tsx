"use client";

import React, { useEffect, useMemo, useState, type CSSProperties, type ReactElement } from "react";
import Link from "next/link";
import { ENVIRONMENT_SURFACE_LABELS } from "@m365-assess/contracts/environment-profile";
import type { FrameworkHubCard, FrameworkHubView } from "@m365-assess/contracts/frameworks";
import {
  enrolTenantFramework,
  fetchFrameworksHub,
  unenrolTenantFramework,
} from "../../lib/frameworksApi";
import type { Fetcher } from "../../lib/remediationApi";
import { dedicatedRouteHref, useScopeM365Tenant } from "../../lib/scopeTenants";
import { EnvironmentProfileChip } from "../EnvironmentProfileChip";

export interface FrameworksHubProps {
  readonly tenantId: string;
  readonly fetcher?: Fetcher;
}

const pageStyle: CSSProperties = {
  padding: "24px",
  maxWidth: "1360px",
  margin: "0 auto",
  display: "flex",
  flexDirection: "column",
  gap: "20px",
  color: "var(--text)",
};

const gridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))",
  gap: "16px",
};

const cardStyle: CSSProperties = {
  background: "var(--bg-elev)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius, 10px)",
  padding: "18px",
  display: "flex",
  flexDirection: "column",
  gap: "12px",
  boxShadow: "var(--shadow-card)",
};

function shortSurfaceLabel(surface: keyof typeof ENVIRONMENT_SURFACE_LABELS): string {
  switch (surface) {
    case "m365":
      return "M365";
    case "endpoint-windows":
      return "Win Endpoints";
    case "endpoint-macos":
      return "macOS";
    case "server-windows":
      return "Win Servers";
    case "server-linux":
      return "Linux Servers";
    case "hypervisor":
      return "Hypervisors";
    case "network":
      return "Network";
    case "wireless":
      return "Wi-Fi";
    case "documentation":
      return "Docs";
  }
}

export function FrameworksHub({ tenantId, fetcher }: FrameworksHubProps): ReactElement {
  const [hub, setHub] = useState<FrameworkHubView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filterMode, setFilterMode] = useState<"all" | "enrolled" | "msp-core" | "gaps">("all");
  const [enrolBusyId, setEnrolBusyId] = useState<string | null>(null);
  const [enrolError, setEnrolError] = useState<string | null>(null);
  // `/cis-benchmark` is tenant-only: a Client scope opens it on its CIS-scoped M365 tenant (T-0998).
  const cisTenant = useScopeM365Tenant(tenantId, { frameworkId: "cis-m365-v6", fetcher });

  const reloadHub = async (): Promise<void> => {
    const data = await fetchFrameworksHub(tenantId, fetcher);
    setHub(data);
  };

  const handleToggleEnrol = async (card: FrameworkHubCard): Promise<void> => {
    const fwId = card.framework.frameworkId;
    setEnrolBusyId(fwId);
    setEnrolError(null);
    try {
      if (card.enrolled) {
        await unenrolTenantFramework(tenantId, fwId, fetcher);
      } else {
        const defaultProfile =
          fwId === "cis-controls-v8"
            ? "IG1"
            : (card.framework.profiles[0]?.id ?? null);
        await enrolTenantFramework(tenantId, fwId, { targetProfile: defaultProfile }, fetcher);
      }
      await reloadHub();
    } catch (err) {
      setEnrolError(err instanceof Error ? err.message : String(err));
    } finally {
      setEnrolBusyId(null);
    }
  };

  const handleChangeProfile = async (card: FrameworkHubCard, targetProfile: string): Promise<void> => {
    const fwId = card.framework.frameworkId;
    setEnrolBusyId(fwId);
    setEnrolError(null);
    try {
      await enrolTenantFramework(
        tenantId,
        fwId,
        { targetProfile: targetProfile || null, scopeNote: card.enrolment?.scopeNote ?? "" },
        fetcher,
      );
      await reloadHub();
    } catch (err) {
      setEnrolError(err instanceof Error ? err.message : String(err));
    } finally {
      setEnrolBusyId(null);
    }
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const data = await fetchFrameworksHub(tenantId, fetcher);
        if (active) setHub(data);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [tenantId, fetcher]);

  const mspCoreIds = useMemo(
    () => new Set(["cis-controls-v8", "cis-m365-v6", "cmmc", "hipaa", "pci-dss", "nist-csf", "soc2", "stig"]),
    [],
  );

  const enrolledCount = useMemo(
    () => (hub ? hub.frameworks.filter((c) => c.enrolled).length : 0),
    [hub],
  );

  const visibleCards = useMemo<readonly FrameworkHubCard[]>(() => {
    if (!hub) return [];
    const q = search.trim().toLowerCase();
    return hub.frameworks
      .filter((card) => {
        if (filterMode === "enrolled" && !card.enrolled) return false;
        if (filterMode === "msp-core" && !mspCoreIds.has(card.framework.frameworkId)) return false;
        if (filterMode === "gaps" && card.summary.failed + card.summary.partial === 0) return false;
        if (q) {
          const hay = `${card.framework.label} ${card.framework.frameworkId} ${card.framework.description}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => Number(b.enrolled) - Number(a.enrolled));
  }, [hub, search, filterMode, mspCoreIds]);

  if (loading) {
    return (
      <div style={pageStyle} data-testid="frameworks-hub-loading">
        <p style={{ color: "var(--text-soft)" }}>Loading compliance frameworks...</p>
      </div>
    );
  }

  if (error || !hub) {
    return (
      <div style={pageStyle} data-testid="frameworks-hub-error">
        <div
          role="alert"
          style={{
            ...cardStyle,
            background: "var(--danger-soft)",
            borderColor: "var(--danger)",
            color: "var(--danger-text)",
          }}
        >
          <strong>Could not load compliance frameworks</strong>
          <span>{error ?? "Unknown error"}</span>
        </div>
      </div>
    );
  }

  return (
    <div style={pageStyle} data-testid="frameworks-hub">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: "24px", fontWeight: 700 }}>Compliance Frameworks</h1>
          <p style={{ margin: "4px 0 0", color: "var(--text-soft)", fontSize: "14px" }}>
            Multi-surface compliance posture for{" "}
            <strong style={{ color: "var(--text)" }}>{hub.tenantName ?? hub.tenantId}</strong> across Microsoft 365,
            endpoints, Windows &amp; Linux servers, hypervisors, network, wireless, and documentation.
          </p>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <Link
            href="/frameworks/fleet"
            style={{
              padding: "8px 14px",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              background: "var(--bg-elev)",
              color: "var(--text)",
              fontWeight: 600,
              fontSize: "13px",
              textDecoration: "none",
            }}
          >
            Fleet compliance matrix
          </Link>
          <Link
            href={`/frameworks/cis-controls-v8?tenantId=${encodeURIComponent(tenantId)}`}
            style={{
              padding: "8px 14px",
              borderRadius: "6px",
              background: "var(--accent)",
              color: "var(--on-accent)",
              fontWeight: 600,
              fontSize: "13px",
              textDecoration: "none",
            }}
          >
            Open CIS Controls v8 (IG1/IG2)
          </Link>
        </div>
      </div>

      <EnvironmentProfileChip profile={hub.environmentProfile} />

      {enrolError && (
        <div
          role="alert"
          style={{
            padding: "10px 14px",
            borderRadius: "8px",
            background: "var(--danger-soft)",
            border: "1px solid var(--danger)",
            color: "var(--danger-text)",
            fontSize: "13px",
          }}
        >
          {enrolError}
        </div>
      )}

      <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
        <input
          type="search"
          placeholder="Search frameworks..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{
            padding: "7px 12px",
            borderRadius: "6px",
            border: "1px solid var(--border)",
            background: "var(--bg-elev)",
            color: "var(--text)",
            fontSize: "13px",
            minWidth: "240px",
          }}
          data-testid="frameworks-search"
        />
        {(
          [
            ["all", `All (${hub.frameworks.length})`],
            ["enrolled", `Enrolled (${enrolledCount})`],
            ["msp-core", "MSP & Regulated Core"],
            ["gaps", "With Open Gaps"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilterMode(key)}
            style={{
              padding: "6px 12px",
              borderRadius: "999px",
              border: `1px solid ${filterMode === key ? "var(--accent)" : "var(--border)"}`,
              background: filterMode === key ? "var(--accent-soft, rgba(37, 99, 235, 0.14))" : "var(--bg-elev)",
              color: filterMode === key ? "var(--accent-text, var(--accent))" : "var(--text-soft)",
              fontSize: "12.5px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <div style={gridStyle}>
        {visibleCards.map((card) => {
          const { framework, summary, surfaceBreakdown } = card;
          const isAnchor = framework.frameworkId === "cis-controls-v8";
          return (
            <div
              key={framework.frameworkId}
              data-testid={`framework-card-${framework.frameworkId}`}
              style={{
                ...cardStyle,
                borderColor: isAnchor ? "var(--accent)" : "var(--border)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "10px" }}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                    <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 700 }}>{framework.label}</h2>
                    {card.enrolled && (
                      <span
                        data-testid={`enrolled-badge-${framework.frameworkId}`}
                        style={{
                          padding: "1px 8px",
                          borderRadius: "999px",
                          fontSize: "11px",
                          fontWeight: 600,
                          background: "var(--success-soft)",
                          color: "var(--success-text)",
                          border: "1px solid var(--success)",
                        }}
                      >
                        Enrolled{card.enrolment?.targetProfile ? ` · ${card.enrolment.targetProfile}` : ""}
                      </span>
                    )}
                    {isAnchor && (
                      <span
                        style={{
                          padding: "1px 8px",
                          borderRadius: "999px",
                          fontSize: "11px",
                          fontWeight: 600,
                          background: "var(--accent-soft, rgba(37, 99, 235, 0.15))",
                          color: "var(--accent-text, var(--accent))",
                        }}
                      >
                        MSP Baseline
                      </span>
                    )}
                  </div>
                  <p style={{ margin: "4px 0 0", fontSize: "12.5px", color: "var(--text-soft)", lineHeight: 1.4 }}>
                    {framework.description}
                  </p>
                </div>
                <div style={{ textAlign: "right", flexShrink: 0 }}>
                  <div style={{ fontSize: "20px", fontWeight: 700 }}>{summary.readinessPercent}%</div>
                  <div style={{ fontSize: "11px", color: "var(--text-soft)" }}>
                    {summary.inPlace}/{summary.applicableTotal} in place
                  </div>
                </div>
              </div>

              <div
                style={{
                  height: "7px",
                  borderRadius: "999px",
                  background: "var(--border)",
                  overflow: "hidden",
                }}
              >
                <div
                  style={{
                    width: `${summary.readinessPercent}%`,
                    height: "100%",
                    background: summary.readinessPercent >= 80 ? "var(--success)" : "var(--accent)",
                  }}
                />
              </div>

              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", fontSize: "12px", color: "var(--text-soft)" }}>
                <span>
                  <strong style={{ color: "var(--text)" }}>{summary.total}</strong> controls
                </span>
                <span>·</span>
                <span style={{ color: summary.failed + summary.partial > 0 ? "var(--danger-text, var(--danger))" : "var(--text-soft)" }}>
                  <strong>{summary.failed + summary.partial}</strong> open
                </span>
                <span>·</span>
                <span>
                  <strong>{summary.needsDecision + summary.notAssessed}</strong> unanswered
                </span>
                {summary.autoNotApplicable > 0 && (
                  <>
                    <span>·</span>
                    <span>
                      <strong>{summary.autoNotApplicable}</strong> auto N/A
                    </span>
                  </>
                )}
              </div>

              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", fontSize: "11px" }}>
                <span
                  style={{
                    padding: "2px 7px",
                    borderRadius: "4px",
                    border: "1px solid var(--border)",
                    background: "var(--bg)",
                  }}
                >
                  Auto: {summary.automatedControls}
                </span>
                {summary.hybridControls > 0 && (
                  <span
                    style={{
                      padding: "2px 7px",
                      borderRadius: "4px",
                      border: "1px solid var(--border)",
                      background: "var(--bg)",
                    }}
                  >
                    Hybrid: {summary.hybridControls}
                  </span>
                )}
                <span
                  style={{
                    padding: "2px 7px",
                    borderRadius: "4px",
                    border: "1px solid var(--border)",
                    background: "var(--bg)",
                  }}
                >
                  Manual: {summary.manualControls}
                </span>
              </div>

              {surfaceBreakdown.length > 0 && (
                <div style={{ display: "flex", gap: "5px", flexWrap: "wrap" }}>
                  {surfaceBreakdown.map((s) => (
                    <span
                      key={s.surface}
                      title={`${ENVIRONMENT_SURFACE_LABELS[s.surface]}: ${s.inPlace}/${s.total} in place (${s.automated} auto, ${s.manual} manual)`}
                      style={{
                        padding: "2px 7px",
                        borderRadius: "999px",
                        fontSize: "11px",
                        background: "var(--surface, var(--bg))",
                        border: "1px solid var(--border)",
                        color: "var(--text-soft)",
                      }}
                    >
                      {shortSurfaceLabel(s.surface)} ({s.total})
                    </span>
                  ))}
                </div>
              )}

              <div style={{ marginTop: "auto", paddingTop: "6px", display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                <Link
                  href={`/frameworks/${encodeURIComponent(framework.frameworkId)}?tenantId=${encodeURIComponent(tenantId)}`}
                  style={{
                    padding: "7px 12px",
                    borderRadius: "6px",
                    background: "var(--accent)",
                    color: "var(--on-accent)",
                    fontSize: "12.5px",
                    fontWeight: 600,
                    textDecoration: "none",
                  }}
                >
                  Open worksheet
                </Link>
                <button
                  type="button"
                  disabled={enrolBusyId === framework.frameworkId}
                  onClick={() => void handleToggleEnrol(card)}
                  data-testid={`enrol-btn-${framework.frameworkId}`}
                  style={{
                    padding: "7px 11px",
                    borderRadius: "6px",
                    border: "1px solid var(--border)",
                    background: card.enrolled ? "var(--bg)" : "var(--surface, var(--bg))",
                    color: "var(--text)",
                    fontSize: "12.5px",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {enrolBusyId === framework.frameworkId
                    ? "Saving..."
                    : card.enrolled
                      ? "Unenrol"
                      : "Enrol"}
                </button>
                {card.enrolled && framework.profiles.length > 0 && (
                  <select
                    aria-label={`Target profile for ${framework.label}`}
                    value={card.enrolment?.targetProfile ?? ""}
                    disabled={enrolBusyId === framework.frameworkId}
                    onChange={(e) => void handleChangeProfile(card, e.target.value)}
                    style={{
                      padding: "6px 8px",
                      borderRadius: "6px",
                      border: "1px solid var(--border)",
                      background: "var(--bg)",
                      color: "var(--text)",
                      fontSize: "12px",
                    }}
                  >
                    <option value="">All profiles</option>
                    {framework.profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.id}
                      </option>
                    ))}
                  </select>
                )}
                {framework.dedicatedRoute && (
                  <Link
                    href={dedicatedRouteHref(framework.dedicatedRoute, tenantId, cisTenant.tenantId)}
                    style={{
                      padding: "7px 12px",
                      borderRadius: "6px",
                      border: "1px solid var(--border)",
                      background: "var(--bg)",
                      color: "var(--text)",
                      fontSize: "12.5px",
                      fontWeight: 600,
                      textDecoration: "none",
                    }}
                  >
                    {framework.frameworkId === "cmmc" ? "CMMC SSP view" : "CIS M365 view"}
                  </Link>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
