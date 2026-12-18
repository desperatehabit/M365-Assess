"use client";

import React, { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactElement } from "react";
import Link from "next/link";
import {
  DEVICE_FACT_KINDS,
  DEVICE_FACT_STATUSES,
  DEVICE_KINDS,
  DEVICE_PLATFORMS,
  DEVICE_SOURCE_KINDS,
  type DeviceFactKind,
  type DeviceFactStatus,
  type DeviceKind,
  type DevicePlatform,
  type DeviceReconciliationView,
  type DeviceSourceKind,
  type FleetDeviceView,
  type RmmConnectionRecord,
  type RmmDispatchRecord,
  type RmmScriptRecord,
  type RmmVendor,
} from "@m365-assess/contracts/fleet-devices";
import {
  createRmmConnection,
  dispatchDeviceRmmScript,
  fetchDeviceRmmDispatches,
  fetchRmmConnections,
  fetchRmmScripts,
  fetchTenantFleetDevices,
  fetchTenantReconciliation,
  recordTenantDeviceFact,
  setRmmConnectionSecret,
  setRmmScriptApproval,
  syncRmmConnection,
  syncRmmScripts,
  testRmmConnection,
  updateRmmConnection,
  upsertTenantFleetDevice,
} from "../../lib/fleetDevicesApi";
import type { Fetcher } from "../../lib/remediationApi";
import { RemoteControlPanel } from "./RemoteControlPanel";

export interface AllDevicesConsoleProps {
  readonly tenantId: string;
  readonly fetcher?: Fetcher;
}

// Write-only vendor credential fields (T-0996). The BFF mints the keystore reference for each
// connection; the UI never sees or sends a reference and never reads a credential back.
interface RmmSecretField {
  readonly key: string;
  readonly label: string;
  readonly secret: boolean;
}

const RMM_SECRET_FIELDS: Readonly<Record<RmmVendor, readonly RmmSecretField[]>> = {
  ninjaone: [
    { key: "clientId", label: "Client ID", secret: false },
    { key: "clientSecret", label: "Client Secret", secret: true },
  ],
  automate: [
    { key: "clientId", label: "Client ID", secret: false },
    { key: "username", label: "API Username", secret: false },
    { key: "password", label: "API Password", secret: true },
  ],
  auvik: [
    { key: "username", label: "API Username", secret: false },
    { key: "apiKey", label: "API Key", secret: true },
  ],
};

const RMM_URL_PLACEHOLDER: Readonly<Record<RmmVendor, string>> = {
  ninjaone: "https://app.ninjarmm.com",
  automate: "https://<instance>.hostedrmm.com",
  auvik: "https://auvikapi.us1.my.auvik.com",
};

function collectSecret(vendor: RmmVendor, values: Readonly<Record<string, string>>): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const field of RMM_SECRET_FIELDS[vendor]) {
    const v = (values[field.key] ?? "").trim();
    if (!v) return null;
    out[field.key] = v;
  }
  return out;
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

function badgeStyle(tone: "neutral" | "pass" | "fail" | "warn"): CSSProperties {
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

function factTone(status: DeviceFactStatus): "pass" | "fail" | "warn" | "neutral" {
  if (status === "pass") return "pass";
  if (status === "fail") return "fail";
  if (status === "warning" || status === "review") return "warn";
  return "neutral";
}

export function AllDevicesConsole({ tenantId, fetcher }: AllDevicesConsoleProps): ReactElement {
  const [tab, setTab] = useState<"inventory" | "reconciliation" | "connections" | "remote-control">("inventory");
  const [rcDeviceId, setRcDeviceId] = useState<string | null>(null);
  const [devices, setDevices] = useState<FleetDeviceView[]>([]);
  const [reconciliation, setReconciliation] = useState<DeviceReconciliationView | null>(null);
  const [connections, setConnections] = useState<RmmConnectionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [kindFilter, setKindFilter] = useState<string>("");
  const [sourceFilter, setSourceFilter] = useState<string>("");
  const [search, setSearch] = useState<string>("");

  // Add device form
  const [showAddDevice, setShowAddDevice] = useState(false);
  const [newHostname, setNewHostname] = useState("");
  const [newKind, setNewKind] = useState<DeviceKind>("workstation");
  const [newPlatform, setNewPlatform] = useState<DevicePlatform>("windows");
  const [newSource, setNewSource] = useState<DeviceSourceKind>("manual");
  const [newSerial, setNewSerial] = useState("");
  const [newOsName, setNewOsName] = useState("");

  // Record fact drawer
  const [factDevice, setFactDevice] = useState<FleetDeviceView | null>(null);
  const [factKind, setFactKind] = useState<DeviceFactKind>("disk-encryption");
  const [factCheckId, setFactCheckId] = useState("");

  // RMM Script Allow-List & Gated Dispatch state (Phase 7A)
  const [scriptConn, setScriptConn] = useState<RmmConnectionRecord | null>(null);
  const [connScripts, setConnScripts] = useState<RmmScriptRecord[]>([]);
  const [dispatchDevice, setDispatchDevice] = useState<FleetDeviceView | null>(null);
  const [dispatchConnId, setDispatchConnId] = useState("");
  const [dispatchScriptId, setDispatchScriptId] = useState("");
  const [dispatchCheckId, setDispatchCheckId] = useState("");
  const [approvedScripts, setApprovedScripts] = useState<RmmScriptRecord[]>([]);
  const [deviceDispatches, setDeviceDispatches] = useState<RmmDispatchRecord[]>([]);
  const [factStatus, setFactStatus] = useState<DeviceFactStatus>("pass");
  const [factSummary, setFactSummary] = useState("");

  // New RMM connection form
  const [connVendor, setConnVendor] = useState<RmmVendor>("ninjaone");
  const [connName, setConnName] = useState("");
  const [connUrl, setConnUrl] = useState("");
  const [connSecret, setConnSecret] = useState<Record<string, string>>({});
  // Re-enter / rotate the credential of an existing connection
  const [credConn, setCredConn] = useState<RmmConnectionRecord | null>(null);
  const [credValues, setCredValues] = useState<Record<string, string>>({});

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [devRes, reconRes, connRes] = await Promise.all([
        fetchTenantFleetDevices(tenantId, undefined, fetcher),
        fetchTenantReconciliation(tenantId, fetcher),
        fetchRmmConnections(fetcher),
      ]);
      setDevices(devRes.items);
      setReconciliation(reconRes);
      setConnections(connRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [tenantId, fetcher]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredDevices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return devices.filter((d) => {
      if (kindFilter && d.kind !== kindFilter) return false;
      if (sourceFilter && !d.sources.some((s) => s.source === sourceFilter)) return false;
      if (q) {
        const hay = `${d.hostname} ${d.serial ?? ""} ${d.osName ?? ""} ${d.vendor ?? ""} ${d.platform}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [devices, kindFilter, sourceFilter, search]);

  async function handleAddDevice(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!newHostname.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await upsertTenantFleetDevice(
        tenantId,
        {
          hostname: newHostname.trim(),
          kind: newKind,
          platform: newPlatform,
          source: newSource,
          serial: newSerial.trim() || null,
          osName: newOsName.trim() || null,
        },
        fetcher,
      );
      setNewHostname("");
      setNewSerial("");
      setNewOsName("");
      setShowAddDevice(false);
      setNotice("Device registered and reconciled.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRecordFact(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!factDevice || !factSummary.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await recordTenantDeviceFact(
        tenantId,
        factDevice.id,
        {
          factKind,
          checkId: factCheckId.trim() || null,
          status: factStatus,
          summary: factSummary.trim(),
          source: "manual",
        },
        fetcher,
      );
      setFactSummary("");
      setFactCheckId("");
      setFactDevice(null);
      setNotice("Posture fact recorded — mapped EPIC-042 compliance controls now reflect this state.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleAddConnection(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    const secret = collectSecret(connVendor, connSecret);
    if (!connName.trim() || !connUrl.trim() || !secret) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await createRmmConnection(
        {
          vendor: connVendor,
          displayName: connName.trim(),
          baseUrl: connUrl.trim(),
          secret,
        },
        fetcher,
      );
      setConnName("");
      setConnUrl("");
      setConnSecret({});
      setNotice("RMM / Network connection saved. The credential is stored server-side and cannot be read back.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveCredential(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!credConn) return;
    const secret = collectSecret(credConn.vendor, credValues);
    if (!secret) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await setRmmConnectionSecret(credConn.id, secret, fetcher);
      setNotice(`Credential updated for "${credConn.displayName}".`);
      setCredConn(null);
      setCredValues({});
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleTestConnection(connId: string): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await testRmmConnection(connId, fetcher);
      setNotice(`${res.ok ? "OK" : "FAILED"}: ${res.message}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleDispatch(conn: RmmConnectionRecord): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await updateRmmConnection(conn.id, { dispatchEnabled: !conn.dispatchEnabled }, fetcher);
      setNotice(
        updated.dispatchEnabled
          ? `Script dispatch enabled on "${updated.displayName}". Only allow-listed scripts can run.`
          : `Script dispatch disabled on "${updated.displayName}".`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncConnection(connectionId: string): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await syncRmmConnection(connectionId, fetcher);
      setNotice(`Synced ${res.syncedDevices} device(s) and ${res.syncedFacts} posture fact(s).`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenScripts(conn: RmmConnectionRecord): Promise<void> {
    setScriptConn(conn);
    setError(null);
    try {
      const items = await fetchRmmScripts(conn.id, false, fetcher);
      setConnScripts(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleSyncScripts(connectionId: string): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const items = await syncRmmScripts(connectionId, fetcher);
      setConnScripts(items);
      setNotice(`Synced ${items.length} script(s) from RMM (new scripts default to unapproved).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSetScriptApproval(connectionId: string, script: RmmScriptRecord): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await setRmmScriptApproval(connectionId, script.id, !script.approved, fetcher);
      const items = await fetchRmmScripts(connectionId, false, fetcher);
      setConnScripts(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenDispatch(device: FleetDeviceView): Promise<void> {
    const rmmLink = device.sources.find((s) => s.source === "ninjaone" || s.source === "automate");
    const conn =
      connections.find((c) => c.id === rmmLink?.connectionId) ??
      connections.find((c) => c.vendor === rmmLink?.source);
    if (!conn) return;
    setDispatchDevice(device);
    setDispatchConnId(conn.id);
    setDispatchScriptId("");
    setDispatchCheckId("");
    setError(null);
    try {
      const [scripts, dispatches] = await Promise.all([
        fetchRmmScripts(conn.id, true, fetcher),
        fetchDeviceRmmDispatches(tenantId, device.id, fetcher),
      ]);
      setApprovedScripts(scripts);
      setDeviceDispatches(dispatches);
      if (scripts.length > 0) setDispatchScriptId(scripts[0]!.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDispatchSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!dispatchDevice || !dispatchConnId || !dispatchScriptId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const rec = await dispatchDeviceRmmScript(
        tenantId,
        dispatchDevice.id,
        {
          connectionId: dispatchConnId,
          scriptId: dispatchScriptId,
          checkId: dispatchCheckId.trim() || undefined,
        },
        fetcher,
      );
      setNotice(
        `Dispatched "${rec.scriptName ?? rec.externalScriptId}" on ${dispatchDevice.hostname} (${rec.state})${rec.evidenceArtifactId ? ` — archived as Evidence ${rec.evidenceArtifactId}` : ""}.`,
      );
      const dispatches = await fetchDeviceRmmDispatches(tenantId, dispatchDevice.id, fetcher);
      setDeviceDispatches(dispatches);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={pageStyle}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: "24px", fontWeight: 700 }}>All Devices &amp; Fleet Inventory</h1>
          <p style={{ margin: "6px 0 0", color: "var(--text-soft)", fontSize: "14px" }}>
            Unified multi-surface inventory across Intune, Entra, NinjaOne, ConnectWise Automate, Auvik, First-Party Agents, and manual records. Posture facts feed{" "}
            <Link href={`/frameworks?tenantId=${encodeURIComponent(tenantId)}`} style={{ color: "var(--accent)" }}>
              Compliance Frameworks
            </Link>{" "}
            automatically.
          </p>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <Link
            href={`/devices/agents?tenantId=${encodeURIComponent(tenantId)}`}
            style={{
              padding: "8px 12px",
              borderRadius: "8px",
              border: "1px solid var(--border)",
              background: "var(--bg-elev)",
              color: "var(--text)",
              fontSize: "13px",
              textDecoration: "none",
              fontWeight: 600,
            }}
          >
            Portal Agents
          </Link>
          <button
            type="button"
            onClick={() => setShowAddDevice((prev) => !prev)}
            style={{
              padding: "8px 14px",
              borderRadius: "8px",
              border: "none",
              background: "var(--accent)",
              color: "#fff",
              fontWeight: 600,
              fontSize: "13px",
              cursor: "pointer",
            }}
          >
            {showAddDevice ? "Cancel" : "+ Register Device"}
          </button>
        </div>
      </div>

      {error && (
        <div style={{ ...cardStyle, borderColor: "var(--danger, #dc2626)", color: "var(--danger-text, #b91c1c)" }}>
          {error}
        </div>
      )}
      {notice && (
        <div style={{ ...cardStyle, borderColor: "var(--success)", color: "var(--success-text)" }}>
          {notice}
        </div>
      )}

      {/* KPI Strip */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "12px" }}>
        <div style={cardStyle}>
          <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>Total Unified Devices</div>
          <div style={{ fontSize: "24px", fontWeight: 700, marginTop: "4px" }}>{devices.length}</div>
        </div>
        <div style={cardStyle}>
          <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>Multi-Source Matched</div>
          <div style={{ fontSize: "24px", fontWeight: 700, marginTop: "4px" }}>
            {reconciliation?.summary.multiSourceDevices ?? 0}
          </div>
        </div>
        <div style={cardStyle}>
          <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>Reconciliation Gaps</div>
          <div style={{ fontSize: "24px", fontWeight: 700, marginTop: "4px", color: (reconciliation?.summary.gapCount ?? 0) > 0 ? "var(--warn-text, #b45309)" : "var(--success-text)" }}>
            {reconciliation?.summary.gapCount ?? 0}
          </div>
        </div>
        <div style={cardStyle}>
          <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>RMM / Network Connections</div>
          <div style={{ fontSize: "24px", fontWeight: 700, marginTop: "4px" }}>{connections.length}</div>
        </div>
      </div>

      {showAddDevice && (
        <form onSubmit={(e) => void handleAddDevice(e)} style={cardStyle}>
          <h2 style={{ margin: "0 0 12px", fontSize: "16px" }}>Register / Reconcile Device</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "10px" }}>
            <label style={{ fontSize: "12px" }}>
              Hostname *
              <input style={inputStyle} value={newHostname} onChange={(e) => setNewHostname(e.target.value)} placeholder="WKSTN-01.contoso.example" required />
            </label>
            <label style={{ fontSize: "12px" }}>
              Kind
              <select style={inputStyle} value={newKind} onChange={(e) => setNewKind(e.target.value as DeviceKind)}>
                {DEVICE_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </label>
            <label style={{ fontSize: "12px" }}>
              Platform
              <select style={inputStyle} value={newPlatform} onChange={(e) => setNewPlatform(e.target.value as DevicePlatform)}>
                {DEVICE_PLATFORMS.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
            <label style={{ fontSize: "12px" }}>
              Source
              <select style={inputStyle} value={newSource} onChange={(e) => setNewSource(e.target.value as DeviceSourceKind)}>
                {DEVICE_SOURCE_KINDS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <label style={{ fontSize: "12px" }}>
              Serial (optional)
              <input style={inputStyle} value={newSerial} onChange={(e) => setNewSerial(e.target.value)} placeholder="SN-123456" />
            </label>
            <label style={{ fontSize: "12px" }}>
              OS / Firmware
              <input style={inputStyle} value={newOsName} onChange={(e) => setNewOsName(e.target.value)} placeholder="Windows 11 Pro / SonicOS 7.1" />
            </label>
          </div>
          <div style={{ marginTop: "12px", display: "flex", justifyContent: "flex-end" }}>
            <button type="submit" disabled={busy} style={{ padding: "8px 14px", borderRadius: "8px", border: "none", background: "var(--accent)", color: "#fff", fontWeight: 600, cursor: "pointer" }}>
              Save Device
            </button>
          </div>
        </form>
      )}

      {factDevice && (
        <form onSubmit={(e) => void handleRecordFact(e)} style={cardStyle}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
            <h2 style={{ margin: 0, fontSize: "16px" }}>Record Posture Fact — {factDevice.hostname}</h2>
            <button type="button" onClick={() => setFactDevice(null)} style={{ background: "transparent", border: "none", color: "var(--text-soft)", cursor: "pointer" }}>Close</button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "10px" }}>
            <label style={{ fontSize: "12px" }}>
              Fact Kind
              <select style={inputStyle} value={factKind} onChange={(e) => setFactKind(e.target.value as DeviceFactKind)}>
                {DEVICE_FACT_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </label>
            <label style={{ fontSize: "12px" }}>
              Status
              <select style={inputStyle} value={factStatus} onChange={(e) => setFactStatus(e.target.value as DeviceFactStatus)}>
                {DEVICE_FACT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <label style={{ fontSize: "12px" }}>
              Check ID (optional, auto-mapped if blank)
              <input style={inputStyle} value={factCheckId} onChange={(e) => setFactCheckId(e.target.value)} placeholder="WIN-DISK-001 / LNX-SSH-001" />
            </label>
            <label style={{ fontSize: "12px" }}>
              Summary *
              <input style={inputStyle} value={factSummary} onChange={(e) => setFactSummary(e.target.value)} placeholder="BitLocker active on C: (XTS-AES 256)" required />
            </label>
          </div>
          <div style={{ marginTop: "12px", display: "flex", justifyContent: "flex-end" }}>
            <button type="submit" disabled={busy} style={{ padding: "8px 14px", borderRadius: "8px", border: "none", background: "var(--accent)", color: "#fff", fontWeight: 600, cursor: "pointer" }}>
              Save Posture Fact
            </button>
          </div>
        </form>
      )}

      {/* Tabs */}
      <div style={{ display: "flex", gap: "8px", borderBottom: "1px solid var(--border)", paddingBottom: "8px" }}>
        {(
          [
            ["inventory", `All Devices (${devices.length})`],
            ["reconciliation", `Reconciliation Gaps (${reconciliation?.summary.gapCount ?? 0})`],
            ["connections", `RMM & Network Connections (${connections.length})`],
            ["remote-control", "Remote Control (MeshCentral)"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            style={{
              padding: "7px 14px",
              borderRadius: "8px",
              border: tab === id ? "1px solid var(--accent)" : "1px solid var(--border)",
              background: tab === id ? "var(--accent-soft, rgba(37, 99, 235, 0.12))" : "var(--bg-elev)",
              color: tab === id ? "var(--accent)" : "var(--text)",
              fontWeight: 600,
              fontSize: "13px",
              cursor: "pointer",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <div style={cardStyle}>Loading fleet inventory...</div>
      ) : tab === "inventory" ? (
        <div style={cardStyle}>
          <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "14px" }}>
            <input
              style={{ ...inputStyle, maxWidth: "280px" }}
              placeholder="Search hostname, serial, OS, vendor..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select style={{ ...inputStyle, maxWidth: "180px" }} value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
              <option value="">All device kinds</option>
              {DEVICE_KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
            <select style={{ ...inputStyle, maxWidth: "180px" }} value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}>
              <option value="">All sources</option>
              {DEVICE_SOURCE_KINDS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>

          {filteredDevices.length === 0 ? (
            <p style={{ color: "var(--text-soft)", margin: 0 }}>
              No unified fleet devices recorded yet. Register a device manually, sync an RMM/Network connection, or enrol a Portal Agent.
            </p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)", color: "var(--text-soft)" }}>
                    <th style={{ padding: "8px" }}>Device</th>
                    <th style={{ padding: "8px" }}>Kind / Platform</th>
                    <th style={{ padding: "8px" }}>OS / Version</th>
                    <th style={{ padding: "8px" }}>Sources</th>
                    <th style={{ padding: "8px" }}>Latest Posture Facts</th>
                    <th style={{ padding: "8px" }}>Last Seen</th>
                    <th style={{ padding: "8px" }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredDevices.map((d) => (
                    <tr key={d.id} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "8px", fontWeight: 600 }}>
                        <div>{d.hostname}</div>
                        {d.serial && <div style={{ fontSize: "11px", color: "var(--text-soft)", fontWeight: 400 }}>SN: {d.serial}</div>}
                      </td>
                      <td style={{ padding: "8px" }}>
                        <span style={badgeStyle("neutral")}>{d.kind}</span>{" "}
                        <span style={{ color: "var(--text-soft)" }}>{d.platform}</span>
                      </td>
                      <td style={{ padding: "8px" }}>{[d.osName, d.osVersion].filter(Boolean).join(" ") || "—"}</td>
                      <td style={{ padding: "8px" }}>
                        <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
                          {d.sources.map((s) => (
                            <span key={s.id} style={badgeStyle("neutral")}>{s.source}</span>
                          ))}
                        </div>
                      </td>
                      <td style={{ padding: "8px" }}>
                        <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
                          {d.facts.length === 0 ? (
                            <span style={{ color: "var(--text-soft)" }}>No facts</span>
                          ) : (
                            d.facts.slice(0, 3).map((f) => (
                              <span key={f.id} style={badgeStyle(factTone(f.status))} title={f.summary}>
                                {f.checkId ?? f.factKind}: {f.status}
                              </span>
                            ))
                          )}
                        </div>
                      </td>
                      <td style={{ padding: "8px", color: "var(--text-soft)" }}>
                        {d.lastSeenAt ? d.lastSeenAt.slice(0, 10) : "—"}
                      </td>
                      <td style={{ padding: "8px" }}>
                        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                          <button
                            type="button"
                            onClick={() => setFactDevice(d)}
                            style={{
                              padding: "4px 8px",
                              borderRadius: "6px",
                              border: "1px solid var(--border)",
                              background: "var(--bg)",
                              color: "var(--text)",
                              fontSize: "12px",
                              cursor: "pointer",
                            }}
                          >
                            + Fact
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRcDeviceId(d.id);
                              setTab("remote-control");
                            }}
                            style={{
                              padding: "4px 8px",
                              borderRadius: "6px",
                              border: "1px solid var(--border)",
                              background: "var(--bg)",
                              color: "var(--text)",
                              fontSize: "12px",
                              cursor: "pointer",
                            }}
                          >
                            Remote Control
                          </button>
                          {d.sources.some((s) => s.source === "ninjaone" || s.source === "automate") && (
                            <button
                              type="button"
                              onClick={() => void handleOpenDispatch(d)}
                              style={{
                                padding: "4px 8px",
                                borderRadius: "6px",
                                border: "1px solid var(--border)",
                                background: "var(--bg)",
                                color: "var(--text)",
                                fontSize: "12px",
                                cursor: "pointer",
                              }}
                            >
                              Run Script
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {dispatchDevice && (
            <div style={{ marginTop: "14px", padding: "14px", borderRadius: "8px", border: "1px solid var(--border)", background: "var(--bg)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
                <strong>Gated RMM Script Dispatch — {dispatchDevice.hostname}</strong>
                <button type="button" onClick={() => setDispatchDevice(null)} style={{ padding: "4px 8px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg-elev)", color: "var(--text)", fontSize: "12px", cursor: "pointer" }}>
                  Close
                </button>
              </div>
              {approvedScripts.length === 0 ? (
                <p style={{ margin: "0 0 10px", fontSize: "13px", color: "var(--text-soft)" }}>
                  No approved allow-listed scripts for this connection. Approve scripts on the RMM &amp; Network Connections tab first.
                </p>
              ) : (
                <form onSubmit={(e) => void handleDispatchSubmit(e)} style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginBottom: "12px" }}>
                  <select aria-label="Approved RMM Script" style={{ ...inputStyle, maxWidth: "280px" }} value={dispatchScriptId} onChange={(e) => setDispatchScriptId(e.target.value)} required>
                    {approvedScripts.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                  <input aria-label="Optional Check ID" style={{ ...inputStyle, maxWidth: "180px" }} value={dispatchCheckId} onChange={(e) => setDispatchCheckId(e.target.value)} placeholder="Check ID (e.g. WIN-DISK-001)" />
                  <button type="submit" disabled={busy} style={{ padding: "7px 14px", borderRadius: "6px", border: "none", background: "var(--accent)", color: "#fff", fontWeight: 600, fontSize: "12px", cursor: "pointer" }}>
                    Confirm &amp; Dispatch
                  </button>
                </form>
              )}
              {deviceDispatches.length > 0 && (
                <div style={{ fontSize: "12px" }}>
                  <div style={{ fontWeight: 600, marginBottom: "4px" }}>Recent Audited Dispatches ({deviceDispatches.length})</div>
                  {deviceDispatches.slice(0, 5).map((rec) => (
                    <div key={rec.id} style={{ padding: "6px 0", borderTop: "1px solid var(--border)" }}>
                      <span style={badgeStyle(rec.state === "succeeded" ? "pass" : rec.state === "failed" ? "fail" : "warn")}>{rec.state}</span>{" "}
                      <strong>{rec.scriptName ?? rec.externalScriptId}</strong> by {rec.requestedBy} ({rec.requestedAt.slice(0, 16)}Z)
                      {rec.evidenceArtifactId ? ` | Evidence: ${rec.evidenceArtifactId}` : ""}
                      {rec.output ? <div style={{ color: "var(--text-soft)", marginTop: "2px", fontFamily: "monospace" }}>{rec.output.slice(0, 200)}</div> : null}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      ) : tab === "reconciliation" ? (
        <div style={cardStyle}>
          <h2 style={{ margin: "0 0 10px", fontSize: "16px" }}>Cross-Source Coverage Gaps</h2>
          {!reconciliation || reconciliation.gaps.length === 0 ? (
            <p style={{ color: "var(--text-soft)", margin: 0 }}>
              No reconciliation gaps detected across this tenant&apos;s assigned sources.
            </p>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)", color: "var(--text-soft)" }}>
                  <th style={{ padding: "8px" }}>Hostname</th>
                  <th style={{ padding: "8px" }}>Kind</th>
                  <th style={{ padding: "8px" }}>Present In</th>
                  <th style={{ padding: "8px" }}>Missing From</th>
                  <th style={{ padding: "8px" }}>Reason</th>
                </tr>
              </thead>
              <tbody>
                {reconciliation.gaps.map((g) => (
                  <tr key={g.deviceId} style={{ borderBottom: "1px solid var(--border)" }}>
                    <td style={{ padding: "8px", fontWeight: 600 }}>{g.hostname}</td>
                    <td style={{ padding: "8px" }}>{g.kind}</td>
                    <td style={{ padding: "8px" }}>{g.presentSources.join(", ") || "—"}</td>
                    <td style={{ padding: "8px" }}>
                      {g.missingSources.length > 0 ? (
                        <span style={badgeStyle("warn")}>{g.missingSources.join(", ")}</span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td style={{ padding: "8px", color: "var(--text-soft)" }}>{g.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
          <form onSubmit={(e) => void handleAddConnection(e)} style={cardStyle}>
            <h2 style={{ margin: "0 0 10px", fontSize: "16px" }}>Add RMM or Network Connection</h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "10px" }}>
              <label style={{ fontSize: "12px" }}>
                Vendor
                <select
                  style={inputStyle}
                  value={connVendor}
                  onChange={(e) => {
                    setConnVendor(e.target.value as RmmVendor);
                    setConnSecret({});
                  }}
                >
                  <option value="ninjaone">NinjaOne (Endpoints + Network)</option>
                  <option value="automate">ConnectWise Automate (Endpoints)</option>
                  <option value="auvik">Auvik (Network)</option>
                </select>
              </label>
              <label style={{ fontSize: "12px" }}>
                Display Name *
                <input style={inputStyle} value={connName} onChange={(e) => setConnName(e.target.value)} placeholder="Primary NinjaOne" required />
              </label>
              <label style={{ fontSize: "12px" }}>
                Base URL *
                <input style={inputStyle} value={connUrl} onChange={(e) => setConnUrl(e.target.value)} placeholder={RMM_URL_PLACEHOLDER[connVendor]} required />
              </label>
              {RMM_SECRET_FIELDS[connVendor].map((field) => (
                <label key={field.key} style={{ fontSize: "12px" }}>
                  {field.label} *
                  <input
                    style={inputStyle}
                    type={field.secret ? "password" : "text"}
                    autoComplete="off"
                    value={connSecret[field.key] ?? ""}
                    onChange={(e) => setConnSecret((prev) => ({ ...prev, [field.key]: e.target.value }))}
                    required
                  />
                </label>
              ))}
            </div>
            <p style={{ margin: "8px 0 0", fontSize: "12px", color: "var(--text-soft)" }}>
              Credentials are write-only: the portal stores them in its keystore under this connection and never shows them again. Base URLs must use https:// on the vendor&apos;s own domain; other hosts need an administrator.
            </p>
            <div style={{ marginTop: "10px", display: "flex", justifyContent: "flex-end" }}>
              <button type="submit" disabled={busy} style={{ padding: "8px 14px", borderRadius: "8px", border: "none", background: "var(--accent)", color: "#fff", fontWeight: 600, cursor: "pointer" }}>
                Add Connection
              </button>
            </div>
          </form>

          <div style={cardStyle}>
            <h2 style={{ margin: "0 0 10px", fontSize: "16px" }}>Configured Connections</h2>
            {connections.length === 0 ? (
              <p style={{ color: "var(--text-soft)", margin: 0 }}>No RMM or network connections configured yet.</p>
            ) : (
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)", color: "var(--text-soft)" }}>
                    <th style={{ padding: "8px" }}>Name</th>
                    <th style={{ padding: "8px" }}>Vendor</th>
                    <th style={{ padding: "8px" }}>Base URL</th>
                    <th style={{ padding: "8px" }}>Last Sync</th>
                    <th style={{ padding: "8px" }}>Script Dispatch</th>
                    <th style={{ padding: "8px" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {connections.map((c) => (
                    <tr key={c.id} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "8px", fontWeight: 600 }}>{c.displayName}</td>
                      <td style={{ padding: "8px" }}><span style={badgeStyle("neutral")}>{c.vendor}</span></td>
                      <td style={{ padding: "8px" }}>{c.baseUrl}</td>
                      <td style={{ padding: "8px", color: "var(--text-soft)" }}>{c.lastSyncStatus} ({c.deviceCount} devices)</td>
                      <td style={{ padding: "8px" }}>
                        <span style={badgeStyle(c.dispatchEnabled ? "warn" : "neutral")}>
                          {c.dispatchEnabled ? "Enabled" : "Off (default)"}
                        </span>
                      </td>
                      <td style={{ padding: "8px", display: "flex", gap: "6px", flexWrap: "wrap" }}>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleTestConnection(c.id)}
                          style={{ padding: "4px 10px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", cursor: "pointer", fontSize: "12px" }}
                        >
                          Test
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setCredConn(c);
                            setCredValues({});
                          }}
                          style={{ padding: "4px 10px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", cursor: "pointer", fontSize: "12px" }}
                        >
                          Update Credential
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSyncConnection(c.id)}
                          style={{ padding: "4px 10px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", cursor: "pointer", fontSize: "12px" }}
                        >
                          Sync
                        </button>
                        {c.vendor !== "auvik" && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleToggleDispatch(c)}
                              style={{ padding: "4px 10px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", cursor: "pointer", fontSize: "12px" }}
                            >
                              {c.dispatchEnabled ? "Disable Dispatch" : "Enable Dispatch"}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleOpenScripts(c)}
                              style={{ padding: "4px 10px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", cursor: "pointer", fontSize: "12px" }}
                            >
                              Script Allow-List
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {credConn && (
            <form onSubmit={(e) => void handleSaveCredential(e)} style={cardStyle} aria-label="Update connection credential">
              <h2 style={{ margin: "0 0 10px", fontSize: "16px" }}>Update Credential: {credConn.displayName}</h2>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "10px" }}>
                {RMM_SECRET_FIELDS[credConn.vendor].map((field) => (
                  <label key={field.key} style={{ fontSize: "12px" }}>
                    {field.label} *
                    <input
                      style={inputStyle}
                      type={field.secret ? "password" : "text"}
                      autoComplete="off"
                      value={credValues[field.key] ?? ""}
                      onChange={(e) => setCredValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                      required
                    />
                  </label>
                ))}
              </div>
              <div style={{ marginTop: "10px", display: "flex", justifyContent: "flex-end", gap: "8px" }}>
                <button
                  type="button"
                  onClick={() => {
                    setCredConn(null);
                    setCredValues({});
                  }}
                  style={{ padding: "8px 14px", borderRadius: "8px", border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", cursor: "pointer" }}
                >
                  Cancel
                </button>
                <button type="submit" disabled={busy} style={{ padding: "8px 14px", borderRadius: "8px", border: "none", background: "var(--accent)", color: "#fff", fontWeight: 600, cursor: "pointer" }}>
                  Save Credential
                </button>
              </div>
            </form>
          )}

          {scriptConn && (
            <div style={cardStyle}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px", flexWrap: "wrap", gap: "8px" }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: "15px" }}>Approved Script Allow-List — {scriptConn.displayName}</h3>
                  <p style={{ margin: "2px 0 0", fontSize: "12px", color: "var(--text-soft)" }}>
                    Synced scripts default to unapproved. Only explicitly approved scripts may be dispatched, with output archived into the Evidence Locker.
                  </p>
                </div>
                <div style={{ display: "flex", gap: "6px" }}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSyncScripts(scriptConn.id)}
                    style={{ padding: "6px 12px", borderRadius: "6px", border: "none", background: "var(--accent)", color: "#fff", fontSize: "12px", fontWeight: 600, cursor: "pointer" }}
                  >
                    Sync Script Catalog
                  </button>
                  <button
                    type="button"
                    onClick={() => setScriptConn(null)}
                    style={{ padding: "6px 10px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontSize: "12px", cursor: "pointer" }}
                  >
                    Close
                  </button>
                </div>
              </div>
              {connScripts.length === 0 ? (
                <p style={{ margin: 0, fontSize: "13px", color: "var(--text-soft)" }}>No scripts synced yet for this connection.</p>
              ) : (
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
                  <thead>
                    <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)", color: "var(--text-soft)" }}>
                      <th style={{ padding: "8px" }}>Script</th>
                      <th style={{ padding: "8px" }}>External ID</th>
                      <th style={{ padding: "8px" }}>Allow-List</th>
                      <th style={{ padding: "8px" }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {connScripts.map((s) => (
                      <tr key={s.id} style={{ borderBottom: "1px solid var(--border)" }}>
                        <td style={{ padding: "8px", fontWeight: 600 }}>
                          {s.name}
                          {s.description && <div style={{ fontSize: "11px", fontWeight: 400, color: "var(--text-soft)" }}>{s.description}</div>}
                        </td>
                        <td style={{ padding: "8px", fontFamily: "monospace", fontSize: "12px" }}>{s.externalScriptId}</td>
                        <td style={{ padding: "8px" }}>
                          <span style={badgeStyle(s.approved ? "pass" : "neutral")}>{s.approved ? "Approved" : "Unapproved"}</span>
                        </td>
                        <td style={{ padding: "8px" }}>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSetScriptApproval(scriptConn.id, s)}
                            style={{ padding: "4px 10px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontSize: "12px", cursor: "pointer" }}
                          >
                            {s.approved ? "Revoke" : "Approve"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      )}
      {tab === "remote-control" && (
        <RemoteControlPanel
          tenantId={tenantId}
          devices={devices}
          initialDeviceId={rcDeviceId}
          fetcher={fetcher}
        />
      )}
    </div>
  );
}
