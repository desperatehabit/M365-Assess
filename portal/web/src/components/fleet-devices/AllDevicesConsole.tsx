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
  type RmmVendor,
} from "@m365-assess/contracts/fleet-devices";
import {
  createRmmConnection,
  fetchRmmConnections,
  fetchTenantFleetDevices,
  fetchTenantReconciliation,
  recordTenantDeviceFact,
  testRmmConnection,
  upsertTenantFleetDevice,
} from "../../lib/fleetDevicesApi";
import type { Fetcher } from "../../lib/remediationApi";

export interface AllDevicesConsoleProps {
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
  const [tab, setTab] = useState<"inventory" | "reconciliation" | "connections">("inventory");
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
  const [factStatus, setFactStatus] = useState<DeviceFactStatus>("pass");
  const [factSummary, setFactSummary] = useState("");

  // New RMM connection form
  const [connVendor, setConnVendor] = useState<RmmVendor>("ninjaone");
  const [connName, setConnName] = useState("");
  const [connUrl, setConnUrl] = useState("");
  const [connSecretRef, setConnSecretRef] = useState("");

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
    if (!connName.trim() || !connUrl.trim() || !connSecretRef.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await createRmmConnection(
        {
          vendor: connVendor,
          displayName: connName.trim(),
          baseUrl: connUrl.trim(),
          secretRef: connSecretRef.trim(),
        },
        fetcher,
      );
      setConnName("");
      setConnUrl("");
      setConnSecretRef("");
      setNotice("RMM / Network connection saved (credentials stored by reference).");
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
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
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
                <select style={inputStyle} value={connVendor} onChange={(e) => setConnVendor(e.target.value as RmmVendor)}>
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
                <input style={inputStyle} value={connUrl} onChange={(e) => setConnUrl(e.target.value)} placeholder="https://app.ninjarmm.example" required />
              </label>
              <label style={{ fontSize: "12px" }}>
                Secret Reference *
                <input style={inputStyle} value={connSecretRef} onChange={(e) => setConnSecretRef(e.target.value)} placeholder="keystore://rmm/ninjaone-primary" required />
              </label>
            </div>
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
                    <th style={{ padding: "8px" }}>Action</th>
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
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleTestConnection(c.id)}
                          style={{ padding: "4px 10px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", cursor: "pointer", fontSize: "12px" }}
                        >
                          Test
                        </button>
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
