"use client";

import React, { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactElement } from "react";
import Link from "next/link";
import type { FleetDeviceView } from "@m365-assess/contracts/fleet-devices";
import {
  REMOTE_CONTROL_CAPABILITIES,
  REMOTE_CONTROL_DEPLOYMENT_METHODS,
  type DeviceRemoteControlLinkRecord,
  type LaunchedRemoteControlSession,
  type MeshAgentDeployScriptView,
  type RemoteControlCapability,
  type RemoteControlConfigRecord,
  type RemoteControlDeploymentMethod,
  type RemoteControlMode,
  type RemoteControlProvider,
  type RemoteControlSessionRecord,
  type TenantRemoteControlPolicyRecord,
} from "@m365-assess/contracts/remote-control";
import {
  archiveRemoteControlRecording,
  endRemoteControlSession,
  fetchMeshAgentDeployScript,
  fetchRemoteControlConfig,
  fetchTenantRemoteControlLinks,
  fetchTenantRemoteControlPolicy,
  fetchTenantRemoteControlSessions,
  launchRemoteControlSession,
  saveDeviceRemoteControlLink,
  saveTenantRemoteControlPolicy,
} from "../../lib/remoteControlApi";
import type { Fetcher } from "../../lib/remediationApi";

export interface RemoteControlPanelProps {
  readonly tenantId: string;
  readonly devices: readonly FleetDeviceView[];
  readonly initialDeviceId?: string | null;
  readonly fetcher?: Fetcher;
}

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

const btnStyle: CSSProperties = {
  padding: "7px 12px",
  borderRadius: "6px",
  border: "1px solid var(--border)",
  background: "var(--bg)",
  color: "var(--text)",
  fontSize: "12.5px",
  fontWeight: 600,
  cursor: "pointer",
};

const primaryBtnStyle: CSSProperties = {
  ...btnStyle,
  border: "none",
  background: "var(--accent)",
  color: "var(--on-accent, #fff)",
};

function statusBadge(tone: "ok" | "warn" | "danger" | "neutral"): CSSProperties {
  const base: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    padding: "2px 8px",
    borderRadius: "999px",
    fontSize: "11px",
    fontWeight: 600,
    whiteSpace: "nowrap",
  };
  if (tone === "ok") {
    return { ...base, background: "var(--success-soft)", color: "var(--success-text)", border: "1px solid var(--success)" };
  }
  if (tone === "danger") {
    return { ...base, background: "var(--danger-soft)", color: "var(--danger-text)", border: "1px solid var(--danger)" };
  }
  if (tone === "warn") {
    return { ...base, background: "var(--warn-soft, rgba(217, 119, 6, 0.14))", color: "var(--warn-text, #b45309)", border: "1px solid var(--warn, #d97706)" };
  }
  return { ...base, background: "var(--surface, var(--bg))", color: "var(--text-soft)", border: "1px solid var(--border)" };
}

export function RemoteControlPanel({
  tenantId,
  devices,
  initialDeviceId = null,
  fetcher,
}: RemoteControlPanelProps): ReactElement {
  const [config, setConfig] = useState<RemoteControlConfigRecord | null>(null);
  const [policy, setPolicy] = useState<TenantRemoteControlPolicyRecord | null>(null);
  const [links, setLinks] = useState<DeviceRemoteControlLinkRecord[]>([]);
  const [sessions, setSessions] = useState<RemoteControlSessionRecord[]>([]);
  const [deployScript, setDeployScript] = useState<MeshAgentDeployScriptView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Policy draft
  const [polEnabled, setPolEnabled] = useState(false);
  const [polMeshGroupId, setPolMeshGroupId] = useState("");
  const [polMeshGroupName, setPolMeshGroupName] = useState("");
  const [polAllowAttended, setPolAllowAttended] = useState(true);
  const [polAllowUnattended, setPolAllowUnattended] = useState(false);
  const [polUnattendedApprover, setPolUnattendedApprover] = useState("");
  const [polUnattendedDate, setPolUnattendedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [polRecordSessions, setPolRecordSessions] = useState(true);
  const [polDeployMethod, setPolDeployMethod] = useState<RemoteControlDeploymentMethod>("intune");

  // Launch form
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>(initialDeviceId ?? "");
  const [launchMode, setLaunchMode] = useState<RemoteControlMode>("attended");
  const [launchCapability, setLaunchCapability] = useState<RemoteControlCapability>("desktop");
  const [launchProvider, setLaunchProvider] = useState<RemoteControlProvider>("meshcentral");
  const [launchReason, setLaunchReason] = useState("");

  // Link device form
  const [linkMeshNodeId, setLinkMeshNodeId] = useState("");
  const [linkRustDeskId, setLinkRustDeskId] = useState("");

  // Active embedded session
  const [activeLaunch, setActiveLaunch] = useState<LaunchedRemoteControlSession | null>(null);
  const [showDeployScripts, setShowDeployScripts] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cfg, pol, lnks, sess, scripts] = await Promise.all([
        fetchRemoteControlConfig(fetcher),
        fetchTenantRemoteControlPolicy(tenantId, fetcher),
        fetchTenantRemoteControlLinks(tenantId, fetcher),
        fetchTenantRemoteControlSessions(tenantId, undefined, fetcher),
        fetchMeshAgentDeployScript(tenantId, fetcher),
      ]);
      setConfig(cfg);
      setPolicy(pol);
      setLinks(lnks);
      setSessions(sess);
      setDeployScript(scripts);

      setPolEnabled(pol.enabled);
      setPolMeshGroupId(pol.meshGroupId ?? "");
      setPolMeshGroupName(pol.meshGroupName ?? "");
      setPolAllowAttended(pol.allowAttended);
      setPolAllowUnattended(pol.allowUnattended);
      setPolUnattendedApprover(pol.unattendedApprovedBy ?? "");
      setPolUnattendedDate(pol.unattendedApprovedAt ?? new Date().toISOString().slice(0, 10));
      setPolRecordSessions(pol.recordSessions);
      setPolDeployMethod(pol.deploymentMethod);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [tenantId, fetcher]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (initialDeviceId) {
      setSelectedDeviceId(initialDeviceId);
    } else if (!selectedDeviceId && devices.length > 0) {
      setSelectedDeviceId(devices[0]!.id);
    }
  }, [initialDeviceId, devices, selectedDeviceId]);

  const linkByDevice = useMemo(() => new Map(links.map((l) => [l.deviceId, l])), [links]);
  const selectedDevice = useMemo(
    () => devices.find((d) => d.id === selectedDeviceId) ?? null,
    [devices, selectedDeviceId],
  );
  const selectedLink = selectedDeviceId ? linkByDevice.get(selectedDeviceId) ?? null : null;

  useEffect(() => {
    setLinkMeshNodeId(selectedLink?.meshNodeId ?? "");
    setLinkRustDeskId(selectedLink?.rustdeskId ?? "");
  }, [selectedLink]);

  async function handleSavePolicy(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await saveTenantRemoteControlPolicy(
        tenantId,
        {
          enabled: polEnabled,
          meshGroupId: polMeshGroupId.trim() || null,
          meshGroupName: polMeshGroupName.trim() || null,
          allowAttended: polAllowAttended,
          allowUnattended: polAllowUnattended,
          unattendedApprovedBy: polAllowUnattended ? polUnattendedApprover.trim() || null : null,
          unattendedApprovedAt: polAllowUnattended ? polUnattendedDate.trim() || null : null,
          recordSessions: polRecordSessions,
          deploymentMethod: polDeployMethod,
        },
        fetcher,
      );
      setPolicy(saved);
      setNotice("Saved client remote-control policy.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveLink(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!selectedDeviceId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await saveDeviceRemoteControlLink(
        tenantId,
        selectedDeviceId,
        {
          meshNodeId: linkMeshNodeId.trim() || null,
          rustdeskId: linkRustDeskId.trim() || null,
          meshGroupId: policy?.meshGroupId ?? null,
        },
        fetcher,
      );
      setNotice(`Linked remote-control endpoints for ${selectedDevice?.hostname ?? selectedDeviceId}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleLaunch(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!selectedDeviceId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const launched = await launchRemoteControlSession(
        tenantId,
        selectedDeviceId,
        {
          mode: launchMode,
          capability: launchCapability,
          provider: launchProvider,
          reason: launchReason.trim(),
          hostname: selectedDevice?.hostname,
        },
        fetcher,
      );
      setActiveLaunch(launched);
      setNotice(
        `Launched audited ${launched.session.mode} ${launched.session.capability} session (${launched.session.provider}) for ${launched.session.hostname}.`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleEndSession(sessionId: string): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await endRemoteControlSession(tenantId, sessionId, "ended", fetcher);
      if (activeLaunch?.session.id === sessionId) setActiveLaunch(null);
      setNotice(`Closed remote session ${sessionId}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadRecording(sessionId: string, file: File): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = typeof reader.result === "string" ? reader.result : "";
          resolve(dataUrl.includes(",") ? dataUrl.split(",")[1] ?? "" : "");
        };
        reader.onerror = () => reject(new Error("Failed to read recording file"));
        reader.readAsDataURL(file);
      });
      const res = await archiveRemoteControlRecording(
        tenantId,
        sessionId,
        {
          filename: file.name,
          mediaType: file.type || "application/octet-stream",
          contentBase64: base64,
        },
        fetcher,
      );
      setNotice(`Archived recording ${file.name} to Evidence Locker (${res.artifactId}, SHA-256 ${res.sha256.slice(0, 12)}…).`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (loading && !policy) {
    return (
      <div style={cardStyle} data-testid="remote-control-loading">
        Loading remote control workspace…
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }} data-testid="remote-control-panel">
      {/* Architecture & Security Status Strip */}
      <div style={{ ...cardStyle, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px" }}>
        <div>
          <div style={{ fontSize: "16px", fontWeight: 700 }}>
            Embedded Remote Control (MeshCentral + RustDesk Fallback)
          </div>
          <div style={{ fontSize: "12.5px", color: "var(--text-soft)", marginTop: "3px" }}>
            ADR-0021: Portal brokers short-lived tokens behind separate RBAC (<code>Endpoint.RemoteControl.Connect</code>). Posture agent stays strictly read-only.
          </div>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
          <span style={statusBadge(config?.enabled ? "ok" : "warn")}>
            Global: {config?.enabled ? `Enabled (${config.provider})` : "Disabled"}
          </span>
          <span style={statusBadge(policy?.enabled ? "ok" : "neutral")}>
            Client: {policy?.enabled ? "Enabled" : "Off by default"}
          </span>
          <span style={statusBadge(policy?.allowUnattended ? "warn" : "neutral")}>
            Unattended: {policy?.allowUnattended ? `Opted in (${policy.unattendedApprovedBy})` : "Disabled"}
          </span>
          <span style={statusBadge(policy?.recordSessions ? "ok" : "neutral")}>
            Recording: {policy?.recordSessions ? "Evidence Locker" : "Off"}
          </span>
        </div>
      </div>

      {error && (
        <div role="alert" style={{ ...cardStyle, borderColor: "var(--danger)", color: "var(--danger-text)" }}>
          {error}
        </div>
      )}
      {notice && (
        <div role="status" style={{ ...cardStyle, borderColor: "var(--success)", color: "var(--success-text)" }}>
          {notice}
        </div>
      )}

      {/* Active Embedded MeshCentral Session Viewport */}
      {activeLaunch && (
        <div style={{ ...cardStyle, borderColor: "var(--accent)", display: "flex", flexDirection: "column", gap: "12px" }} data-testid="remote-control-active-session">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
            <div>
              <strong>
                Active Session: {activeLaunch.session.hostname} ({activeLaunch.session.mode} · {activeLaunch.session.capability})
              </strong>
              <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>
                Session ID: <code>{activeLaunch.session.id}</code> · Reason: {activeLaunch.session.reason} · Token expires{" "}
                {activeLaunch.expiresAt.slice(11, 19)} UTC
              </div>
            </div>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
              <a
                href={activeLaunch.launchUrl}
                target="_blank"
                rel="noreferrer"
                style={{ ...btnStyle, textDecoration: "none" }}
              >
                {activeLaunch.embeddable ? "Open in New Tab ↗" : "Launch RustDesk ↗"}
              </a>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleEndSession(activeLaunch.session.id)}
                data-testid="rc-end-session-btn"
                style={{ ...btnStyle, borderColor: "var(--danger)", color: "var(--danger-text)" }}
              >
                End Session
              </button>
            </div>
          </div>

          {activeLaunch.embeddable ? (
            <iframe
              title={`MeshCentral session — ${activeLaunch.session.hostname}`}
              src={activeLaunch.launchUrl}
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
              referrerPolicy="no-referrer"
              data-testid="rc-meshcentral-iframe"
              style={{
                width: "100%",
                height: "520px",
                border: "1px solid var(--border)",
                borderRadius: "8px",
                background: "var(--bg)",
              }}
            />
          ) : (
            <div style={{ padding: "14px", borderRadius: "8px", border: "1px solid var(--border)", background: "var(--bg)", fontSize: "13px" }}>
              RustDesk fallback link ready:{" "}
              <a href={activeLaunch.launchUrl} style={{ color: "var(--accent)", fontWeight: 600 }}>
                {activeLaunch.launchUrl}
              </a>
            </div>
          )}

          <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", fontSize: "12.5px" }}>
            <label style={{ fontWeight: 600 }}>Archive session recording to Evidence Locker:</label>
            <input
              type="file"
              aria-label="Upload session recording"
              accept=".mcrec,.webm,.mp4,.mkv"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleUploadRecording(activeLaunch.session.id, file);
              }}
            />
          </div>
        </div>
      )}

      {/* Two-Column Workspace: Session Launcher + Client Opt-In Policy */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))", gap: "16px" }}>
        {/* Left: Launch Session & Link Device */}
        <div style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: "14px" }}>
          <h3 style={{ margin: 0, fontSize: "15px" }}>Launch Audited Remote Session</h3>
          <form onSubmit={(e) => void handleLaunch(e)} style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <label style={{ fontSize: "12px" }}>
              Target Device
              <select
                aria-label="Target device"
                style={inputStyle}
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
              >
                <option value="">Select a fleet device…</option>
                {devices.map((d) => {
                  const lnk = linkByDevice.get(d.id);
                  return (
                    <option key={d.id} value={d.id}>
                      {d.hostname} ({d.platform}) {lnk?.meshNodeId ? "· MeshAgent linked" : lnk?.rustdeskId ? "· RustDesk linked" : "· Not linked"}
                    </option>
                  );
                })}
              </select>
            </label>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "8px" }}>
              <label style={{ fontSize: "12px" }}>
                Access Mode
                <select
                  aria-label="Access mode"
                  style={inputStyle}
                  value={launchMode}
                  onChange={(e) => setLaunchMode(e.target.value as RemoteControlMode)}
                >
                  <option value="attended">Attended (Consent)</option>
                  <option value="unattended" disabled={!policy?.allowUnattended}>
                    Unattended {!policy?.allowUnattended ? "(Not opted in)" : ""}
                  </option>
                </select>
              </label>
              <label style={{ fontSize: "12px" }}>
                Capability
                <select
                  aria-label="Capability"
                  style={inputStyle}
                  value={launchCapability}
                  onChange={(e) => setLaunchCapability(e.target.value as RemoteControlCapability)}
                >
                  {REMOTE_CONTROL_CAPABILITIES.map((cap) => (
                    <option key={cap} value={cap}>
                      {cap}
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ fontSize: "12px" }}>
                Provider
                <select
                  aria-label="Provider"
                  style={inputStyle}
                  value={launchProvider}
                  onChange={(e) => setLaunchProvider(e.target.value as RemoteControlProvider)}
                >
                  <option value="meshcentral">MeshCentral (Embedded)</option>
                  <option value="rustdesk">RustDesk (Fallback)</option>
                </select>
              </label>
            </div>

            <label style={{ fontSize: "12px" }}>
              Ticket / Justification Reason *
              <input
                type="text"
                aria-label="Session reason"
                required={policy?.requireReason ?? true}
                placeholder="e.g. TICKET-4012 Remediate BitLocker suspension"
                style={inputStyle}
                value={launchReason}
                onChange={(e) => setLaunchReason(e.target.value)}
              />
            </label>

            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button
                type="submit"
                disabled={busy || !selectedDeviceId}
                data-testid="rc-launch-btn"
                style={primaryBtnStyle}
              >
                {busy ? "Connecting…" : "Launch Remote Session"}
              </button>
            </div>
          </form>

          {/* Device Node Linking */}
          {selectedDeviceId && (
            <form
              onSubmit={(e) => void handleSaveLink(e)}
              style={{
                paddingTop: "12px",
                borderTop: "1px solid var(--border)",
                display: "flex",
                flexDirection: "column",
                gap: "8px",
              }}
            >
              <div style={{ fontSize: "12.5px", fontWeight: 700 }}>
                Device Node Mapping ({selectedDevice?.hostname ?? selectedDeviceId})
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                <label style={{ fontSize: "12px" }}>
                  MeshCentral Node ID
                  <input
                    type="text"
                    aria-label="MeshCentral Node ID"
                    placeholder="node//..."
                    style={inputStyle}
                    value={linkMeshNodeId}
                    onChange={(e) => setLinkMeshNodeId(e.target.value)}
                  />
                </label>
                <label style={{ fontSize: "12px" }}>
                  RustDesk ID (optional fallback)
                  <input
                    type="text"
                    aria-label="RustDesk ID"
                    placeholder="123456789"
                    style={inputStyle}
                    value={linkRustDeskId}
                    onChange={(e) => setLinkRustDeskId(e.target.value)}
                  />
                </label>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button type="submit" disabled={busy} data-testid="rc-save-link-btn" style={btnStyle}>
                  Save Node Link
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Right: Per-Client Opt-In Policy & Intune/RMM MeshAgent Deployment */}
        <div style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: "12px" }}>
          <h3 style={{ margin: 0, fontSize: "15px" }}>Client Opt-In Policy &amp; MeshAgent Rollout</h3>
          <form onSubmit={(e) => void handleSavePolicy(e)} style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={polEnabled}
                onChange={(e) => setPolEnabled(e.target.checked)}
                data-testid="rc-policy-enabled"
              />
              Enable remote control for this client tenant
            </label>

            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
              <label style={{ fontSize: "12px" }}>
                MeshCentral Device Group ID
                <input
                  type="text"
                  aria-label="MeshCentral Device Group ID"
                  placeholder="mesh//client-workstations"
                  style={inputStyle}
                  value={polMeshGroupId}
                  onChange={(e) => setPolMeshGroupId(e.target.value)}
                />
              </label>
              <label style={{ fontSize: "12px" }}>
                MeshAgent Deployment Method
                <select
                  aria-label="Deployment method"
                  style={inputStyle}
                  value={polDeployMethod}
                  onChange={(e) => setPolDeployMethod(e.target.value as RemoteControlDeploymentMethod)}
                >
                  {REMOTE_CONTROL_DEPLOYMENT_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m.toUpperCase()}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div style={{ display: "flex", gap: "16px", flexWrap: "wrap", fontSize: "12.5px" }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                <input type="checkbox" checked={polAllowAttended} onChange={(e) => setPolAllowAttended(e.target.checked)} />
                Allow attended (user consent)
              </label>
              <label style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                <input
                  type="checkbox"
                  checked={polAllowUnattended}
                  onChange={(e) => setPolAllowUnattended(e.target.checked)}
                  data-testid="rc-policy-unattended"
                />
                Allow unattended (per-client opt-in)
              </label>
              <label style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                <input type="checkbox" checked={polRecordSessions} onChange={(e) => setPolRecordSessions(e.target.checked)} />
                Record sessions to Evidence Locker
              </label>
            </div>

            {polAllowUnattended && (
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", padding: "10px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg)" }}>
                <label style={{ fontSize: "12px" }}>
                  Unattended Client Approver *
                  <input
                    type="text"
                    aria-label="Unattended client approver"
                    required
                    placeholder="e.g. Jane Smith, VP Ops"
                    style={inputStyle}
                    value={polUnattendedApprover}
                    onChange={(e) => setPolUnattendedApprover(e.target.value)}
                  />
                </label>
                <label style={{ fontSize: "12px" }}>
                  Client Approval Date *
                  <input
                    type="date"
                    aria-label="Unattended approval date"
                    required
                    style={inputStyle}
                    value={polUnattendedDate}
                    onChange={(e) => setPolUnattendedDate(e.target.value)}
                  />
                </label>
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={() => setShowDeployScripts((prev) => !prev)}
                data-testid="rc-toggle-deploy-scripts"
                style={btnStyle}
              >
                {showDeployScripts ? "Hide Intune/RMM Scripts" : "MeshAgent Intune/RMM Scripts"}
              </button>
              <button type="submit" disabled={busy} data-testid="rc-save-policy-btn" style={primaryBtnStyle}>
                Save Client Policy
              </button>
            </div>
          </form>

          {showDeployScripts && deployScript && (
            <div
              data-testid="rc-deploy-scripts"
              style={{ display: "flex", flexDirection: "column", gap: "8px", paddingTop: "10px", borderTop: "1px solid var(--border)" }}
            >
              <div style={{ fontSize: "12px", fontWeight: 700 }}>Windows Intune / RMM Installer (PowerShell)</div>
              <pre style={{ margin: 0, padding: "8px", borderRadius: "6px", background: "var(--bg)", border: "1px solid var(--border)", fontSize: "11px", overflowX: "auto" }}>
                {deployScript.windowsPowerShellScript}
              </pre>
              <div style={{ fontSize: "12px", fontWeight: 700 }}>Intune Win32 Detection Script</div>
              <pre style={{ margin: 0, padding: "8px", borderRadius: "6px", background: "var(--bg)", border: "1px solid var(--border)", fontSize: "11px", overflowX: "auto" }}>
                {deployScript.intuneDetectionScript}
              </pre>
            </div>
          )}
        </div>
      </div>

      {/* Audited Session Log */}
      <div style={cardStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
          <h3 style={{ margin: 0, fontSize: "15px" }}>Audited Remote Control Sessions ({sessions.length})</h3>
          <Link href={`/evidence?tenantId=${encodeURIComponent(tenantId)}`} style={{ fontSize: "12px", color: "var(--accent)", fontWeight: 600 }}>
            Open Evidence Locker →
          </Link>
        </div>
        {sessions.length === 0 ? (
          <p style={{ margin: 0, fontSize: "13px", color: "var(--text-soft)" }}>
            No remote-control sessions launched for this tenant yet.
          </p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12.5px" }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)", color: "var(--text-soft)" }}>
                  <th style={{ padding: "8px" }}>Started</th>
                  <th style={{ padding: "8px" }}>Device</th>
                  <th style={{ padding: "8px" }}>Operator</th>
                  <th style={{ padding: "8px" }}>Mode / Capability</th>
                  <th style={{ padding: "8px" }}>Reason</th>
                  <th style={{ padding: "8px" }}>Status</th>
                  <th style={{ padding: "8px" }}>Recording (Evidence Locker)</th>
                </tr>
              </thead>
              <tbody>
                {sessions.map((s) => (
                  <tr key={s.id} style={{ borderBottom: "1px solid var(--border)" }} data-testid={`rc-session-row-${s.id}`}>
                    <td style={{ padding: "8px", whiteSpace: "nowrap" }}>{s.startedAt.slice(0, 19).replace("T", " ")}</td>
                    <td style={{ padding: "8px", fontWeight: 600 }}>
                      {s.hostname} <span style={{ fontWeight: 400, color: "var(--text-soft)" }}>({s.provider})</span>
                    </td>
                    <td style={{ padding: "8px" }}>{s.operatorUserId}</td>
                    <td style={{ padding: "8px", textTransform: "capitalize" }}>
                      {s.mode} · {s.capability}
                    </td>
                    <td style={{ padding: "8px" }}>{s.reason}</td>
                    <td style={{ padding: "8px" }}>
                      <span style={statusBadge(s.status === "active" ? "warn" : s.status === "ended" ? "ok" : "danger")}>
                        {s.status}
                      </span>
                    </td>
                    <td style={{ padding: "8px" }}>
                      {s.recordingArtifactId ? (
                        <span style={statusBadge("ok")}>Archived ({s.recordingArtifactId.slice(0, 10)}…)</span>
                      ) : s.recordingExpected ? (
                        <span style={statusBadge("warn")}>Pending upload</span>
                      ) : (
                        <span style={{ color: "var(--text-soft)" }}>—</span>
                      )}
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
