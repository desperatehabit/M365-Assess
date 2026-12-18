"use client";

import React, { useCallback, useEffect, useState, type CSSProperties, type ReactElement } from "react";
import Link from "next/link";
import type {
  ImportIntuneBaselinePackageInput,
  IntuneBaselineConflictPreview,
  IntuneBaselineDeployedPolicyRef,
  IntuneBaselineDeploymentRecord,
  IntuneBaselineDeviceResultRecord,
  IntuneBaselineDriftRunRecord,
  IntuneBaselineExceptionRecord,
  IntuneBaselinePackageDetail,
  IntuneBaselinePackageSummary,
  IntuneBaselineRingStage,
} from "@m365-assess/contracts/intune-baselines";
import {
  advanceBaselineDeployment,
  createBaselineDeployment,
  createBaselineException,
  deleteBaselinePackage,
  fetchBaselineDeployments,
  fetchBaselineDevices,
  fetchBaselineDrift,
  fetchBaselineExceptions,
  fetchBaselinePackageDetail,
  fetchBaselinePackages,
  importBaselinePackage,
  previewBaselineConflicts,
  recordBaselineDrift,
  revokeBaselineException,
  rollbackBaselineDeployment,
  syncLiveBaselineDrift,
  type BaselineDriftRollupFindingView,
} from "../../lib/intuneBaselinesApi";
import type { Fetcher } from "../../lib/remediationApi";

export interface IntuneBaselinesConsoleProps {
  readonly tenantId: string;
  readonly fetcher?: Fetcher;
}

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

const buttonStyle: CSSProperties = {
  padding: "7px 14px",
  borderRadius: "6px",
  border: "1px solid var(--border)",
  background: "var(--bg-elev)",
  color: "var(--text)",
  fontSize: "13px",
  fontWeight: 600,
  cursor: "pointer",
};

const primaryButtonStyle: CSSProperties = {
  ...buttonStyle,
  background: "var(--accent, #2563eb)",
  borderColor: "var(--accent, #2563eb)",
  color: "#fff",
};

function pill(tone: "pass" | "fail" | "warn" | "neutral"): CSSProperties {
  const base: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    padding: "2px 8px",
    borderRadius: "999px",
    fontSize: "11px",
    fontWeight: 600,
    whiteSpace: "nowrap",
  };
  if (tone === "pass") {
    return { ...base, background: "var(--success-soft)", color: "var(--success-text)", border: "1px solid var(--success)" };
  }
  if (tone === "fail") {
    return { ...base, background: "var(--danger-soft, rgba(220, 38, 38, 0.14))", color: "var(--danger-text, #b91c1c)", border: "1px solid var(--danger, #dc2626)" };
  }
  if (tone === "warn") {
    return { ...base, background: "var(--warn-soft, rgba(217, 119, 6, 0.14))", color: "var(--warn-text, #b45309)", border: "1px solid var(--warn, #d97706)" };
  }
  return { ...base, background: "var(--surface, var(--bg))", color: "var(--text-soft)", border: "1px solid var(--border)" };
}

const SOURCE_LABELS: Record<string, string> = {
  "cis-intune-build-kit": "CIS Intune Build Kit",
  "microsoft-security-baseline": "Microsoft Security Baseline",
  "disa-stig": "DISA STIG",
  custom: "Custom Baseline",
};

const RING_ORDER: readonly IntuneBaselineRingStage[] = ["pilot", "broad", "all"];

/** How the deployment came to own a live policy (T-1000), in operator language. */
export function describePolicyOrigin(p: IntuneBaselineDeployedPolicyRef): string {
  if (p.origin === "overwritten" || p.actionTaken === "updated") {
    return p.originalSnapshot
      ? `Overwrote existing policy (original snapshotted ${p.originalSnapshot.capturedAt.slice(0, 16).replace("T", " ")} UTC)`
      : "Overwrote existing policy (no snapshot recorded)";
  }
  if (p.actionTaken === "created-alongside") return "Created alongside an existing policy with the same name";
  if (p.origin === "created" || p.actionTaken === "created") return "Created by this deployment";
  return "Origin not recorded";
}

/** What rollback did, or will do, to one policy (T-1000). */
export function describeRollbackOutcome(p: IntuneBaselineDeployedPolicyRef): string | null {
  const snapshotAssignments = p.originalSnapshot?.assignments.length ?? 0;
  switch (p.rollbackOutcome) {
    case "restored":
      return `Restored the original settings and ${snapshotAssignments} assignment(s)`;
    case "unassigned":
      return "Unassigned";
    case "deleted":
      return "Deleted (created by this deployment)";
    case "left-in-place":
      return "Left in place: no snapshot was recorded, review it manually";
    case "failed":
      return `Rollback failed${p.error ? `: ${p.error}` : ""}`;
    default:
      return null;
  }
}

function plannedRollback(p: IntuneBaselineDeployedPolicyRef, deletePolicies: boolean): string {
  if (p.origin === "overwritten" || p.actionTaken === "updated") {
    return p.originalSnapshot ? "restore original settings and assignments" : "leave in place (no snapshot)";
  }
  if (p.origin === "created" || p.actionTaken === "created" || p.actionTaken === "created-alongside") {
    return deletePolicies ? "unassign and delete" : "unassign";
  }
  return "unassign (never deleted: origin not recorded)";
}

export function IntuneBaselinesConsole({ tenantId, fetcher }: IntuneBaselinesConsoleProps): ReactElement {
  const [tab, setTab] = useState<"packages" | "deployments" | "drift" | "exceptions">("packages");
  const [packages, setPackages] = useState<IntuneBaselinePackageSummary[]>([]);
  const [selectedPkg, setSelectedPkg] = useState<IntuneBaselinePackageDetail | null>(null);
  const [deployments, setDeployments] = useState<IntuneBaselineDeploymentRecord[]>([]);
  const [driftRuns, setDriftRuns] = useState<IntuneBaselineDriftRunRecord[]>([]);
  const [rollupFindings, setRollupFindings] = useState<BaselineDriftRollupFindingView[]>([]);
  const [devices, setDevices] = useState<IntuneBaselineDeviceResultRecord[]>([]);
  const [exceptions, setExceptions] = useState<IntuneBaselineExceptionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Import package form state
  const [importJson, setImportJson] = useState("");

  // Start ring deployment form state
  const [depPackageId, setDepPackageId] = useState("");
  const [pilotGroupId, setPilotGroupId] = useState("");
  const [pilotGroupName, setPilotGroupName] = useState("");
  const [broadGroupId, setBroadGroupId] = useState("");
  const [broadGroupName, setBroadGroupName] = useState("");
  const [executeLiveDeploy, setExecuteLiveDeploy] = useState(false);
  // Per-policy choice for baseline policies whose name matches a live policy (T-1000).
  // Anything not listed here is created alongside the live policy.
  const [overwritePolicyKeys, setOverwritePolicyKeys] = useState<readonly string[]>([]);
  const [rollbackDeletePolicies, setRollbackDeletePolicies] = useState(false);
  const [conflictPreview, setConflictPreview] = useState<IntuneBaselineConflictPreview | null>(null);
  const [rollbackTargetId, setRollbackTargetId] = useState<string | null>(null);
  const [rollbackReason, setRollbackReason] = useState("");

  // Drift JSON ingest & live readback state
  const [driftPackageId, setDriftPackageId] = useState("");
  const [driftMatchBy, setDriftMatchBy] = useState<"Name" | "BestOverlap">("Name");
  const [driftJson, setDriftJson] = useState("");

  // Exception form state
  const [excPackageId, setExcPackageId] = useState("");
  const [excCheckId, setExcCheckId] = useState("WIN-DISK-001");
  const [excSettingKey, setExcSettingKey] = useState("");
  const [excGroupId, setExcGroupId] = useState("");
  const [excGroupName, setExcGroupName] = useState("");
  const [excReason, setExcReason] = useState("");
  const [excExpiresAt, setExcExpiresAt] = useState(() => {
    const dt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
    return dt.toISOString().slice(0, 10);
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [pkgs, deps, drift, devs, excs] = await Promise.all([
        fetchBaselinePackages(fetcher),
        fetchBaselineDeployments(tenantId, fetcher),
        fetchBaselineDrift(tenantId, fetcher),
        fetchBaselineDevices(tenantId, fetcher),
        fetchBaselineExceptions(tenantId, fetcher),
      ]);
      setPackages(pkgs);
      setDeployments(deps);
      setDriftRuns(drift.items);
      setRollupFindings(drift.rollupFindings);
      setDevices(devs);
      setExceptions(excs);
      if (pkgs.length > 0) {
        setDepPackageId((prev) => prev || pkgs[0]!.id);
        setDriftPackageId((prev) => prev || pkgs[0]!.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [tenantId, fetcher]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleInspectPackage(pkgId: string): Promise<void> {
    try {
      const detail = await fetchBaselinePackageDetail(pkgId, fetcher);
      setSelectedPkg(detail);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleImportSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const parsed = JSON.parse(importJson) as ImportIntuneBaselinePackageInput;
      const saved = await importBaselinePackage(parsed, fetcher);
      setImportJson("");
      setNotice(`Imported baseline package "${saved.name}" (${saved.policyCount} policies, ${saved.settingCount} settings).`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeletePackage(pkgId: string): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await deleteBaselinePackage(pkgId, fetcher);
      if (selectedPkg?.id === pkgId) setSelectedPkg(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewConflicts(): Promise<void> {
    if (!depPackageId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const preview = await previewBaselineConflicts(
        tenantId,
        { packageId: depPackageId, overwritePolicyKeys },
        fetcher,
      );
      setConflictPreview(preview);
      setNotice(
        `Scanned ${preview.livePolicyCount} live Intune policies: ${preview.conflicts.length} conflict/warning note(s), ${preview.policyDiffs.length} structural policy diff(s).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateDeployment(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const created = await createBaselineDeployment(
        tenantId,
        {
          packageId: depPackageId,
          pilotGroupId,
          pilotGroupName: pilotGroupName || undefined,
          broadGroupId: broadGroupId || undefined,
          broadGroupName: broadGroupName || undefined,
          executeLive: executeLiveDeploy,
          overwritePolicyKeys,
        },
        fetcher,
      );
      setPilotGroupId("");
      setPilotGroupName("");
      setBroadGroupId("");
      setBroadGroupName("");
      setConflictPreview(null);
      setOverwritePolicyKeys([]);
      const live = created.deployedPolicies ?? [];
      const overwrote = live.filter((p) => p.status === "deployed" && p.origin === "overwritten").length;
      const alongside = live.filter((p) => p.actionTaken === "created-alongside").length;
      setNotice(
        created.executionMode === "live"
          ? `Deployed ${live.filter((p) => p.status === "deployed").length} live Intune policies to pilot ring (${created.id}): ${overwrote} overwritten (snapshot kept for rollback), ${alongside} created alongside an existing policy.`
          : `Started staged deployment ${created.id} in pilot ring.`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleAdvance(dep: IntuneBaselineDeploymentRecord): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await advanceBaselineDeployment(
        tenantId,
        dep.id,
        { executeLive: dep.executionMode === "live" },
        fetcher,
      );
      setNotice(
        updated.executionMode === "live"
          ? `Advanced live Intune assignments to "${updated.stage}" ring.`
          : `Advanced deployment to "${updated.stage}" ring.`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmRollback(dep: IntuneBaselineDeploymentRecord): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const rolledBack = await rollbackBaselineDeployment(
        tenantId,
        dep.id,
        rollbackReason,
        fetcher,
        { executeLive: dep.executionMode === "live", deletePolicies: rollbackDeletePolicies },
      );
      setRollbackTargetId(null);
      setRollbackReason("");
      setRollbackDeletePolicies(false);
      const outcomes = rolledBack.deployedPolicies ?? [];
      const count = (o: string): number => outcomes.filter((p) => p.rollbackOutcome === o).length;
      setNotice(
        dep.executionMode === "live"
          ? `Rollback recorded: ${count("restored")} restored to their original settings and assignments, ${count("unassigned")} unassigned, ${count("deleted")} deleted, ${count("left-in-place")} left in place for review.`
          : "Deployment rolled back and recorded in stage history.",
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRunLiveDriftSync(): Promise<void> {
    if (!driftPackageId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await syncLiveBaselineDrift(
        tenantId,
        { packageId: driftPackageId, matchBy: driftMatchBy, includeDevices: true },
        fetcher,
      );
      setNotice(
        `Live Intune readback complete (${res.livePolicyCount} live policies, ${res.devicesCount} devices): ${res.driftRun.summary.aligned} aligned, ${res.driftRun.summary.drifted} drifted, ${res.driftRun.summary.missing} missing, ${res.driftRun.summary.waived} waived.`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleIngestDrift(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const parsed = JSON.parse(driftJson) as Record<string, unknown>;
      await recordBaselineDrift(tenantId, { packageId: driftPackageId, ...parsed }, fetcher);
      setDriftJson("");
      setNotice("Recorded baseline readback and updated WIN-* EPIC-042 compliance rollup.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateException(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const expiresIso = excExpiresAt.includes("T") ? excExpiresAt : `${excExpiresAt}T23:59:59.000Z`;
      await createBaselineException(
        tenantId,
        {
          packageId: excPackageId || undefined,
          checkId: excCheckId || undefined,
          settingKey: excSettingKey || undefined,
          groupId: excGroupId.trim() || undefined,
          groupName: excGroupName || undefined,
          reason: excReason,
          expiresAt: expiresIso,
        },
        fetcher,
      );
      setExcReason("");
      setExcSettingKey("");
      setNotice("Created time-bound expiring baseline exception.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeException(exceptionId: string): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await revokeBaselineException(tenantId, exceptionId, fetcher);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const activeExceptionsCount = exceptions.filter((e) => e.active).length;
  const activeDeploymentsCount = deployments.filter((d) => d.state === "active").length;
  const latestDrift = driftRuns[0] ?? null;

  return (
    <div style={pageStyle}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: "22px", fontWeight: 700 }}>Intune CIS &amp; STIG Baselines</h1>
          <p style={{ margin: "6px 0 0", color: "var(--text-soft)", fontSize: "13px" }}>
            Import your normalized CIS Build Kit, Microsoft Security Baseline, or DISA STIG packages, roll out via staged rings (pilot &rarr; broad &rarr; all), track expiring exceptions, and feed WIN-* compliance controls.
          </p>
        </div>
        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          <Link href="/frameworks/cis-controls-v8" style={{ ...buttonStyle, textDecoration: "none" }}>
            View CIS Controls v8 &rarr;
          </Link>
        </div>
      </div>

      {/* KPI summary */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: "12px" }}>
        <div style={cardStyle}>
          <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>Imported Packages</div>
          <div style={{ fontSize: "24px", fontWeight: 700, marginTop: "4px" }}>{packages.length}</div>
        </div>
        <div style={cardStyle}>
          <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>Active Ring Rollouts</div>
          <div style={{ fontSize: "24px", fontWeight: 700, marginTop: "4px" }}>{activeDeploymentsCount}</div>
        </div>
        <div style={cardStyle}>
          <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>WIN-* Controls Fed</div>
          <div style={{ fontSize: "24px", fontWeight: 700, marginTop: "4px" }}>{rollupFindings.length}</div>
        </div>
        <div style={cardStyle}>
          <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>Active Waivers</div>
          <div style={{ fontSize: "24px", fontWeight: 700, marginTop: "4px" }}>{activeExceptionsCount}</div>
        </div>
      </div>

      {error && (
        <div role="alert" style={{ ...cardStyle, borderColor: "var(--danger, #dc2626)", color: "var(--danger-text, #b91c1c)" }}>
          {error}
        </div>
      )}
      {notice && (
        <div role="status" style={{ ...cardStyle, borderColor: "var(--success)", color: "var(--success-text)" }}>
          {notice}
        </div>
      )}

      {/* Tabs */}
      <div role="tablist" style={{ display: "flex", gap: "8px", borderBottom: "1px solid var(--border)", paddingBottom: "8px" }}>
        {(
          [
            ["packages", `Packages (${packages.length})`],
            ["deployments", `Ring Deployments (${deployments.length})`],
            ["drift", `Readback & Devices (${driftRuns.length})`],
            ["exceptions", `Expiring Exceptions (${exceptions.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            role="tab"
            type="button"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            style={tab === key ? primaryButtonStyle : buttonStyle}
          >
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <div style={cardStyle}>Loading Intune baseline registry...</div>
      ) : null}

      {/* TAB 1: PACKAGES */}
      {!loading && tab === "packages" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div style={cardStyle}>
            <h2 style={{ margin: "0 0 8px", fontSize: "15px" }}>Package Registry (Portal-Wide)</h2>
            <p style={{ margin: "0 0 12px", fontSize: "12px", color: "var(--text-soft)" }}>
              Zero copyrighted CIS or DISA STIG benchmark content is shipped in this repository. Generate normalized JSON with <code>Import-IntuneBaselinePackage.ps1</code> from your licensed files and import it below.
            </p>
            {packages.length === 0 ? (
              <div style={{ color: "var(--text-soft)", fontSize: "13px" }}>No baseline packages imported yet.</div>
            ) : (
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)" }}>
                    <th style={{ padding: "8px" }}>Package</th>
                    <th style={{ padding: "8px" }}>Source</th>
                    <th style={{ padding: "8px" }}>Version / Level</th>
                    <th style={{ padding: "8px" }}>Policies / Settings</th>
                    <th style={{ padding: "8px" }}>SHA-256</th>
                    <th style={{ padding: "8px" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {packages.map((pkg) => (
                    <tr key={pkg.id} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "8px", fontWeight: 600 }}>{pkg.name}</td>
                      <td style={{ padding: "8px" }}>{SOURCE_LABELS[pkg.sourceKind] ?? pkg.sourceKind}</td>
                      <td style={{ padding: "8px" }}>
                        {pkg.benchmarkVersion}
                        {pkg.level ? ` (${pkg.level})` : ""}
                      </td>
                      <td style={{ padding: "8px" }}>
                        {pkg.policyCount} policies / {pkg.settingCount} settings
                      </td>
                      <td style={{ padding: "8px", fontFamily: "monospace", fontSize: "11px" }}>
                        {pkg.sha256.slice(0, 12)}&hellip;
                      </td>
                      <td style={{ padding: "8px", display: "flex", gap: "6px" }}>
                        <button type="button" style={buttonStyle} onClick={() => void handleInspectPackage(pkg.id)}>
                          Inspect
                        </button>
                        <button
                          type="button"
                          style={buttonStyle}
                          disabled={busy}
                          onClick={() => void handleDeletePackage(pkg.id)}
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {selectedPkg && (
            <div style={cardStyle}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <h3 style={{ margin: 0, fontSize: "14px" }}>
                  Policies in {selectedPkg.name} ({selectedPkg.policies.length})
                </h3>
                <button type="button" style={buttonStyle} onClick={() => setSelectedPkg(null)}>
                  Close
                </button>
              </div>
              <ul style={{ margin: "10px 0 0", paddingLeft: "18px", fontSize: "13px" }}>
                {selectedPkg.policies.map((p) => (
                  <li key={p.id} style={{ marginBottom: "6px" }}>
                    <strong>{p.name}</strong> ({p.policyType}, {p.settingCount} settings)
                  </li>
                ))}
              </ul>
            </div>
          )}

          <form style={cardStyle} onSubmit={(e) => void handleImportSubmit(e)}>
            <h2 style={{ margin: "0 0 8px", fontSize: "15px" }}>Import Normalized Baseline Package JSON</h2>
            <textarea
              aria-label="Baseline package JSON"
              rows={7}
              style={{ ...inputStyle, fontFamily: "monospace" }}
              placeholder='Paste JSON produced by Import-IntuneBaselinePackage.ps1 ({"schemaVersion":"1.0.0","name":"...","sourceKind":"cis-intune-build-kit","benchmarkVersion":"3.0.1","policies":[...]})'
              value={importJson}
              onChange={(e) => setImportJson(e.target.value)}
              required
            />
            <div style={{ marginTop: "10px", display: "flex", justifyContent: "flex-end" }}>
              <button type="submit" style={primaryButtonStyle} disabled={busy || !importJson.trim()}>
                Import Package
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 2: STAGED RING DEPLOYMENTS */}
      {!loading && tab === "deployments" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <form style={cardStyle} onSubmit={(e) => void handleCreateDeployment(e)}>
            <h2 style={{ margin: "0 0 8px", fontSize: "15px" }}>Start Staged Ring Deployment (Pilot Mandatory First)</h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "10px" }}>
              <label style={{ fontSize: "12px" }}>
                Baseline Package
                <select
                  aria-label="Baseline Package"
                  style={inputStyle}
                  value={depPackageId}
                  onChange={(e) => {
                    setDepPackageId(e.target.value);
                    setOverwritePolicyKeys([]);
                    setConflictPreview(null);
                  }}
                  required
                >
                  <option value="">Select package...</option>
                  {packages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.benchmarkVersion})
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ fontSize: "12px" }}>
                Pilot Ring Group ID *
                <input
                  aria-label="Pilot Ring Group ID"
                  style={inputStyle}
                  value={pilotGroupId}
                  onChange={(e) => setPilotGroupId(e.target.value)}
                  placeholder="Entra group GUID"
                  required
                />
              </label>
              <label style={{ fontSize: "12px" }}>
                Pilot Group Name
                <input
                  aria-label="Pilot Group Name"
                  style={inputStyle}
                  value={pilotGroupName}
                  onChange={(e) => setPilotGroupName(e.target.value)}
                  placeholder="IT Pilot Devices"
                />
              </label>
              <label style={{ fontSize: "12px" }}>
                Broad Ring Group ID
                <input
                  aria-label="Broad Ring Group ID"
                  style={inputStyle}
                  value={broadGroupId}
                  onChange={(e) => setBroadGroupId(e.target.value)}
                  placeholder="Optional until advancing to broad"
                />
              </label>
              <label style={{ fontSize: "12px" }}>
                Broad Group Name
                <input
                  aria-label="Broad Group Name"
                  style={inputStyle}
                  value={broadGroupName}
                  onChange={(e) => setBroadGroupName(e.target.value)}
                  placeholder="Staff Workstations"
                />
              </label>
            </div>
            <div style={{ marginTop: "10px", display: "flex", gap: "16px", flexWrap: "wrap", alignItems: "center", fontSize: "13px" }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={executeLiveDeploy}
                  onChange={(e) => setExecuteLiveDeploy(e.target.checked)}
                />
                Execute live in Microsoft Graph Intune (uses operator credential)
              </label>
              <span data-testid="overwrite-summary" style={{ color: "var(--text-soft)", fontSize: "12px" }}>
                {overwritePolicyKeys.length === 0
                  ? "Existing policies with matching names are left unchanged; the baseline is created alongside them. Preview conflicts to choose overwrite per policy."
                  : `Overwrite chosen for ${overwritePolicyKeys.length} existing polic${overwritePolicyKeys.length === 1 ? "y" : "ies"} (snapshotted first; rollback restores them). Others are created alongside.`}
              </span>
            </div>
            <div style={{ marginTop: "12px", display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <button
                type="button"
                style={buttonStyle}
                disabled={busy || !depPackageId}
                onClick={() => void handlePreviewConflicts()}
              >
                Preview Live Conflicts
              </button>
              <button type="submit" style={primaryButtonStyle} disabled={busy || !depPackageId || !pilotGroupId.trim()}>
                {executeLiveDeploy ? "Deploy Live to Pilot Ring" : "Deploy to Pilot Ring"}
              </button>
            </div>
          </form>

          {conflictPreview && (
            <div style={cardStyle}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                <h2 style={{ margin: 0, fontSize: "15px" }}>
                  Pre-Deploy Conflict Preview — {conflictPreview.packageName}{" "}
                  <span style={pill(conflictPreview.canDeploy ? "pass" : "fail")}>
                    {conflictPreview.canDeploy ? "Ready to Deploy" : "Conflicts Detected"}
                  </span>
                </h2>
                <button type="button" style={buttonStyle} onClick={() => setConflictPreview(null)}>
                  Dismiss
                </button>
              </div>
              <div style={{ fontSize: "12px", color: "var(--text-soft)", marginTop: "6px" }}>
                Scanned {conflictPreview.livePolicyCount} live Intune policies at {conflictPreview.previewedAt}.
              </div>
              {conflictPreview.conflicts.length === 0 ? (
                <div style={{ marginTop: "8px", fontSize: "13px", color: "var(--success-text)" }}>
                  No naming or setting conflicts detected against live tenant policies.
                </div>
              ) : (
                <ul style={{ margin: "10px 0 0", paddingLeft: "18px", fontSize: "13px" }}>
                  {conflictPreview.conflicts.map((c, idx) => (
                    <li key={`${c.policyKey}-${idx}`} style={{ marginBottom: "4px" }}>
                      <span style={pill(c.severity === "conflict" ? "fail" : c.severity === "warning" ? "warn" : "neutral")}>
                        {c.severity}
                      </span>{" "}
                      <strong>{c.existingPolicyName}</strong>: {c.message}
                    </li>
                  ))}
                </ul>
              )}
              {conflictPreview.policyDiffs.length > 0 && (
                <div style={{ marginTop: "12px", display: "flex", flexDirection: "column", gap: "8px" }}>
                  {conflictPreview.policyDiffs.map((pd) => (
                    <div key={pd.policyKey} style={{ border: "1px solid var(--border)", borderRadius: "6px", padding: "10px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "6px" }}>
                        <strong>{pd.baselineName}</strong>
                        <span style={{ fontSize: "12px", color: "var(--text-soft)" }}>
                          {pd.identical
                            ? "Identical settings"
                            : `+${pd.summary.added} added, -${pd.summary.removed} removed, ~${pd.summary.changed} changed`}
                        </span>
                      </div>
                      <label style={{ display: "flex", gap: "8px", alignItems: "center", fontSize: "12px", marginTop: "6px", flexWrap: "wrap" }}>
                        Existing policy &ldquo;{pd.livePolicyName}&rdquo;:
                        <select
                          aria-label={`Existing policy action for ${pd.baselineName}`}
                          style={{ ...inputStyle, width: "auto" }}
                          value={overwritePolicyKeys.includes(pd.policyKey) ? "overwrite" : "create-alongside"}
                          onChange={(e) =>
                            setOverwritePolicyKeys((prev) =>
                              e.target.value === "overwrite"
                                ? [...prev.filter((k) => k !== pd.policyKey), pd.policyKey]
                                : prev.filter((k) => k !== pd.policyKey),
                            )
                          }
                        >
                          <option value="create-alongside">Leave it unchanged, create the baseline alongside (default)</option>
                          <option value="overwrite">Overwrite it (snapshot first, rollback restores it)</option>
                        </select>
                      </label>
                      {overwritePolicyKeys.includes(pd.policyKey) && (
                        <div role="note" style={{ fontSize: "12px", color: "var(--warn-text, #b45309)", marginTop: "4px" }}>
                          The client&rsquo;s policy takes the baseline settings now, keeps its current assignments, and gains
                          the ring groups. Rollback puts its original settings and assignments back.
                        </div>
                      )}
                      <div style={{ fontSize: "11px", fontFamily: "monospace", color: "var(--text-soft)", marginTop: "4px" }}>
                        Compare refs: {pd.compareLeftRef} &harr; {pd.compareRightRef}
                      </div>
                      {pd.settings.length > 0 && (
                        <ul style={{ margin: "6px 0 0", paddingLeft: "18px", fontSize: "12px", fontFamily: "monospace" }}>
                          {pd.settings.slice(0, 12).map((s, sIdx) => (
                            <li key={`${s.path}-${sIdx}`}>
                              {s.kind === "added" ? "+" : s.kind === "removed" ? "-" : "~"} {s.path}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div style={cardStyle}>
            <h2 style={{ margin: "0 0 10px", fontSize: "15px" }}>Tenant Ring Rollouts</h2>
            {deployments.length === 0 ? (
              <div style={{ color: "var(--text-soft)", fontSize: "13px" }}>No baseline deployments recorded for this tenant.</div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                {deployments.map((dep) => {
                  const stageIndex = RING_ORDER.indexOf(dep.stage);
                  return (
                    <div key={dep.id} style={{ border: "1px solid var(--border)", borderRadius: "8px", padding: "12px" }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                        <div>
                          <strong>{dep.packageName ?? dep.packageId}</strong>{" "}
                          <span style={pill(dep.state === "active" ? "pass" : dep.state === "rolled-back" ? "warn" : "fail")}>
                            {dep.state}
                          </span>{" "}
                          <span style={pill(dep.executionMode === "live" ? "pass" : "neutral")}>
                            {dep.executionMode === "live" ? "Live Graph" : "Tracked"}
                          </span>
                        </div>
                        <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                          {RING_ORDER.map((r, i) => (
                            <span
                              key={r}
                              style={pill(i < stageIndex ? "pass" : i === stageIndex && dep.state === "active" ? "warn" : "neutral")}
                            >
                              {r}
                            </span>
                          ))}
                          {dep.state === "active" && dep.stage !== "all" && (
                            <button type="button" style={primaryButtonStyle} disabled={busy} onClick={() => void handleAdvance(dep)}>
                              Advance to {RING_ORDER[stageIndex + 1]}
                            </button>
                          )}
                          {dep.state !== "rolled-back" && (
                            <button
                              type="button"
                              style={buttonStyle}
                              disabled={busy}
                              onClick={() => setRollbackTargetId(dep.id)}
                            >
                              Rollback
                            </button>
                          )}
                        </div>
                      </div>
                      <div style={{ fontSize: "12px", color: "var(--text-soft)", marginTop: "6px" }}>
                        Pilot: {dep.pilotGroupName ?? dep.pilotGroupId}
                        {dep.broadGroupId ? ` | Broad: ${dep.broadGroupName ?? dep.broadGroupId}` : ""}
                        {dep.deployedPolicies && dep.deployedPolicies.length > 0
                          ? ` | Graph policies: ${dep.deployedPolicies.filter((p) => Boolean(p.graphPolicyId)).length}/${dep.deployedPolicies.length}`
                          : ""}
                        {dep.rollbackReason ? ` | Rollback reason: ${dep.rollbackReason}` : ""}
                      </div>
                      {(dep.deployedPolicies ?? []).length > 0 && (
                        <ul data-testid={`deployment-policies-${dep.id}`} style={{ margin: "6px 0 0", paddingLeft: "18px", fontSize: "12px" }}>
                          {(dep.deployedPolicies ?? []).map((p) => {
                            const outcome = describeRollbackOutcome(p);
                            return (
                              <li key={`${p.policyKey}-${p.graphPolicyId ?? "none"}`}>
                                <strong>{p.name}</strong>: {describePolicyOrigin(p)}
                                {outcome ? (
                                  <>
                                    {" "}
                                    <span style={pill(p.rollbackOutcome === "restored" || p.rollbackOutcome === "deleted" || p.rollbackOutcome === "unassigned" ? "pass" : "warn")}>
                                      {outcome}
                                    </span>
                                  </>
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>
                      )}

                      {rollbackTargetId === dep.id && dep.executionMode === "live" && (dep.deployedPolicies ?? []).length > 0 && (
                        <div data-testid="rollback-plan" style={{ marginTop: "10px", fontSize: "12px" }}>
                          Rollback will:
                          <ul style={{ margin: "4px 0 0", paddingLeft: "18px" }}>
                            {(dep.deployedPolicies ?? [])
                              .filter((p) => Boolean(p.graphPolicyId))
                              .map((p) => (
                                <li key={`plan-${p.policyKey}`}>
                                  {p.name}: {plannedRollback(p, rollbackDeletePolicies)}
                                </li>
                              ))}
                          </ul>
                          <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", marginTop: "6px", cursor: "pointer" }}>
                            <input
                              type="checkbox"
                              aria-label="Also delete policies this deployment created"
                              checked={rollbackDeletePolicies}
                              onChange={(e) => setRollbackDeletePolicies(e.target.checked)}
                            />
                            Also delete policies this deployment created (overwritten client policies are always restored, never deleted)
                          </label>
                        </div>
                      )}
                      {rollbackTargetId === dep.id && (
                        <div style={{ marginTop: "10px", display: "flex", gap: "8px", alignItems: "center" }}>
                          <input
                            aria-label="Rollback reason"
                            style={inputStyle}
                            placeholder="Document rollback reason (required)"
                            value={rollbackReason}
                            onChange={(e) => setRollbackReason(e.target.value)}
                          />
                          <button
                            type="button"
                            style={primaryButtonStyle}
                            disabled={busy || !rollbackReason.trim()}
                            onClick={() => void handleConfirmRollback(dep)}
                          >
                            Confirm Rollback
                          </button>
                          <button type="button" style={buttonStyle} onClick={() => setRollbackTargetId(null)}>
                            Cancel
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: READBACK & DEVICES */}
      {!loading && tab === "drift" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div style={cardStyle}>
            <h2 style={{ margin: "0 0 8px", fontSize: "15px" }}>Run Live Intune Drift &amp; Device Readback</h2>
            <p style={{ margin: "0 0 10px", fontSize: "12px", color: "var(--text-soft)" }}>
              Queries Microsoft Graph Intune policies (read-only), evaluates drift with <code>Compare-IntuneBaselineDrift.ps1</code>, applies active expiring exceptions, archives evidence to the Evidence Locker, and updates per-device compliance &amp; EPIC-042 <code>WIN-*</code> controls.
            </p>
            <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "flex-end" }}>
              <label style={{ fontSize: "12px", minWidth: "240px" }}>
                Baseline Package
                <select
                  aria-label="Live Readback Baseline Package"
                  style={inputStyle}
                  value={driftPackageId}
                  onChange={(e) => setDriftPackageId(e.target.value)}
                >
                  <option value="">Select package...</option>
                  {packages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.benchmarkVersion})
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ fontSize: "12px", minWidth: "160px" }}>
                Policy Matching
                <select
                  aria-label="Live Readback Match Mode"
                  style={inputStyle}
                  value={driftMatchBy}
                  onChange={(e) => setDriftMatchBy(e.target.value === "BestOverlap" ? "BestOverlap" : "Name")}
                >
                  <option value="Name">Exact Name</option>
                  <option value="BestOverlap">Best Setting Overlap</option>
                </select>
              </label>
              <button
                type="button"
                style={primaryButtonStyle}
                disabled={busy || !driftPackageId}
                onClick={() => void handleRunLiveDriftSync()}
              >
                Run Live Intune Readback
              </button>
            </div>
          </div>

          <div style={cardStyle}>
            <h2 style={{ margin: "0 0 8px", fontSize: "15px" }}>EPIC-042 WIN-* Controls Fed by Intune Baselines</h2>
            {rollupFindings.length === 0 ? (
              <div style={{ color: "var(--text-soft)", fontSize: "13px" }}>
                No baseline readbacks recorded yet. Ingest a readback below to populate WIN-* controls with source <code>intune</code>.
              </div>
            ) : (
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)" }}>
                    <th style={{ padding: "8px" }}>Check ID</th>
                    <th style={{ padding: "8px" }}>Status</th>
                    <th style={{ padding: "8px" }}>Source</th>
                    <th style={{ padding: "8px" }}>Summary</th>
                    <th style={{ padding: "8px" }}>Collected</th>
                  </tr>
                </thead>
                <tbody>
                  {rollupFindings.map((rf) => (
                    <tr key={rf.checkId} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "8px", fontFamily: "monospace", fontWeight: 600 }}>{rf.checkId}</td>
                      <td style={{ padding: "8px" }}>
                        <span style={pill(rf.status === "Pass" ? "pass" : "fail")}>{rf.status}</span>
                      </td>
                      <td style={{ padding: "8px" }}>{rf.source}</td>
                      <td style={{ padding: "8px" }}>{rf.currentValue}</td>
                      <td style={{ padding: "8px", fontSize: "12px", color: "var(--text-soft)" }}>{rf.collectedAt}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {latestDrift && (
            <div style={cardStyle}>
              <h2 style={{ margin: "0 0 8px", fontSize: "15px" }}>Latest Readback Summary ({latestDrift.comparedAt})</h2>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <span style={pill("pass")}>Aligned: {latestDrift.summary.aligned}</span>
                <span style={pill(latestDrift.summary.drifted > 0 ? "fail" : "neutral")}>Drifted: {latestDrift.summary.drifted}</span>
                <span style={pill(latestDrift.summary.missing > 0 ? "fail" : "neutral")}>Missing: {latestDrift.summary.missing}</span>
                <span style={pill(latestDrift.summary.waived > 0 ? "warn" : "neutral")}>Waived: {latestDrift.summary.waived}</span>
                <span style={pill("neutral")}>Extra: {latestDrift.summary.extra}</span>
              </div>
            </div>
          )}

          <div style={cardStyle}>
            <h2 style={{ margin: "0 0 8px", fontSize: "15px" }}>Per-Device Compliance Readback ({devices.length})</h2>
            {devices.length === 0 ? (
              <div style={{ color: "var(--text-soft)", fontSize: "13px" }}>No per-device compliance rows recorded yet.</div>
            ) : (
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)" }}>
                    <th style={{ padding: "8px" }}>Device</th>
                    <th style={{ padding: "8px" }}>User</th>
                    <th style={{ padding: "8px" }}>OS Build</th>
                    <th style={{ padding: "8px" }}>Pass Rate</th>
                    <th style={{ padding: "8px" }}>Pass / Fail / Waived</th>
                    <th style={{ padding: "8px" }}>Observed</th>
                  </tr>
                </thead>
                <tbody>
                  {devices.map((d) => (
                    <tr key={d.id} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "8px", fontWeight: 600 }}>{d.deviceName}</td>
                      <td style={{ padding: "8px" }}>{d.userPrincipalName ?? "—"}</td>
                      <td style={{ padding: "8px" }}>{d.osVersion ?? "—"}</td>
                      <td style={{ padding: "8px" }}>
                        <span style={pill(d.passRate >= 90 ? "pass" : d.passRate >= 70 ? "warn" : "fail")}>{d.passRate}%</span>
                      </td>
                      <td style={{ padding: "8px" }}>
                        {d.passCount} / {d.failCount} / {d.waivedCount}
                      </td>
                      <td style={{ padding: "8px", fontSize: "12px", color: "var(--text-soft)" }}>{d.observedAt}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <form style={cardStyle} onSubmit={(e) => void handleIngestDrift(e)}>
            <h2 style={{ margin: "0 0 8px", fontSize: "15px" }}>Evaluate Live Policies or Ingest Readback JSON</h2>
            <div style={{ marginBottom: "10px", maxWidth: "360px" }}>
              <select
                aria-label="Readback Baseline Package"
                style={inputStyle}
                value={driftPackageId}
                onChange={(e) => setDriftPackageId(e.target.value)}
                required
              >
                <option value="">Select package...</option>
                {packages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.benchmarkVersion})
                  </option>
                ))}
              </select>
            </div>
            <textarea
              aria-label="Readback JSON"
              rows={6}
              style={{ ...inputStyle, fontFamily: "monospace" }}
              placeholder='Paste Compare-IntuneBaselineDrift.ps1 output JSON or {"livePolicies":[...]}'
              value={driftJson}
              onChange={(e) => setDriftJson(e.target.value)}
              required
            />
            <div style={{ marginTop: "10px", display: "flex", justifyContent: "flex-end" }}>
              <button type="submit" style={primaryButtonStyle} disabled={busy || !driftPackageId || !driftJson.trim()}>
                Record Readback
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 4: EXPIRING EXCEPTIONS */}
      {!loading && tab === "exceptions" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <form style={cardStyle} onSubmit={(e) => void handleCreateException(e)}>
            <h2 style={{ margin: "0 0 8px", fontSize: "15px" }}>Create Time-Bound Expiring Exception</h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: "10px" }}>
              <label style={{ fontSize: "12px" }}>
                Package (Optional)
                <select
                  aria-label="Exception Package"
                  style={inputStyle}
                  value={excPackageId}
                  onChange={(e) => setExcPackageId(e.target.value)}
                >
                  <option value="">All packages</option>
                  {packages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ fontSize: "12px" }}>
                Check ID (e.g. WIN-DISK-001)
                <input
                  aria-label="Exception Check ID"
                  style={inputStyle}
                  value={excCheckId}
                  onChange={(e) => setExcCheckId(e.target.value)}
                />
              </label>
              <label style={{ fontSize: "12px" }}>
                Setting Key (Optional)
                <input
                  aria-label="Exception Setting Key"
                  style={inputStyle}
                  value={excSettingKey}
                  onChange={(e) => setExcSettingKey(e.target.value)}
                  placeholder="Exact settingKey"
                />
              </label>
              <label style={{ fontSize: "12px" }}>
                Target Device Group ID (Optional)
                <input
                  aria-label="Exception Group ID"
                  style={inputStyle}
                  value={excGroupId}
                  onChange={(e) => setExcGroupId(e.target.value)}
                  placeholder="Entra group GUID; blank = all devices"
                />
              </label>
              <label style={{ fontSize: "12px" }}>
                Target Device Group Name
                <input
                  aria-label="Exception Group Name"
                  style={inputStyle}
                  value={excGroupName}
                  onChange={(e) => setExcGroupName(e.target.value)}
                  placeholder="e.g. Factory Kiosks"
                />
              </label>
              <label style={{ fontSize: "12px" }}>
                Expiry Date *
                <input
                  aria-label="Exception Expiry Date"
                  type="date"
                  style={inputStyle}
                  value={excExpiresAt}
                  onChange={(e) => setExcExpiresAt(e.target.value)}
                  required
                />
              </label>
            </div>
            <label style={{ fontSize: "12px", display: "block", marginTop: "10px" }}>
              Business Justification / Reason *
              <input
                aria-label="Exception Reason"
                style={inputStyle}
                value={excReason}
                onChange={(e) => setExcReason(e.target.value)}
                placeholder="Document compensating control and remediation timeline"
                required
              />
            </label>
            <p style={{ margin: "8px 0 0", fontSize: "12px", color: "var(--text-soft)" }}>
              A group-scoped exception waives results only for devices in that group. It never waives tenant-wide policy drift.
            </p>
            <div style={{ marginTop: "12px" }}>
              <button
                type="submit"
                style={primaryButtonStyle}
                disabled={busy || !excReason.trim() || !excExpiresAt || (excGroupName.trim().length > 0 && !excGroupId.trim())}
              >
                Add Expiring Exception
              </button>
            </div>
          </form>

          <div style={cardStyle}>
            <h2 style={{ margin: "0 0 8px", fontSize: "15px" }}>Recorded Exceptions</h2>
            {exceptions.length === 0 ? (
              <div style={{ color: "var(--text-soft)", fontSize: "13px" }}>No baseline exceptions recorded.</div>
            ) : (
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)" }}>
                    <th style={{ padding: "8px" }}>Scope</th>
                    <th style={{ padding: "8px" }}>Group</th>
                    <th style={{ padding: "8px" }}>Reason</th>
                    <th style={{ padding: "8px" }}>Expires</th>
                    <th style={{ padding: "8px" }}>State</th>
                    <th style={{ padding: "8px" }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {exceptions.map((exc) => (
                    <tr key={exc.id} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "8px", fontFamily: "monospace", fontSize: "12px" }}>
                        {exc.checkId ?? exc.settingKey ?? exc.policyKey}
                      </td>
                      <td style={{ padding: "8px" }}>
                        {exc.groupId || exc.groupName ? `Only group ${exc.groupName ?? exc.groupId}` : "All devices"}
                      </td>
                      <td style={{ padding: "8px" }}>{exc.reason}</td>
                      <td style={{ padding: "8px", fontSize: "12px" }}>{exc.expiresAt.slice(0, 10)}</td>
                      <td style={{ padding: "8px" }}>
                        <span style={pill(exc.revokedAt ? "neutral" : exc.expired ? "fail" : "warn")}>
                          {exc.revokedAt ? "Revoked" : exc.expired ? "Expired" : "Active"}
                        </span>
                      </td>
                      <td style={{ padding: "8px" }}>
                        {!exc.revokedAt && (
                          <button
                            type="button"
                            style={buttonStyle}
                            disabled={busy}
                            onClick={() => void handleRevokeException(exc.id)}
                          >
                            Revoke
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
      )}
    </div>
  );
}
