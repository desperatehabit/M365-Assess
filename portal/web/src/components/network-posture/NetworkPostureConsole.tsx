"use client";

import React, { useCallback, useEffect, useState, type CSSProperties, type ReactElement } from "react";
import Link from "next/link";
import type { DevicePlatform } from "@m365-assess/contracts/fleet-devices";
import type {
  BoundaryRecord,
  ExposureFindingRecord,
  FirewallConfigFormat,
  FirmwareReferenceRecord,
  FirmwareStatus,
  NetworkPostureImportResult,
  NetworkPostureInventoryView,
  NetworkScopeEntry,
} from "@m365-assess/contracts/network-posture";
import {
  addManualNetworkDevice,
  fetchExposureFindings,
  fetchFirmwareReferences,
  fetchNetworkBoundary,
  fetchNetworkPostureInventory,
  fetchNetworkScope,
  importNetworkPostureReport,
  parseFirewallConfig,
  runExposureScan,
  saveNetworkBoundary,
  saveNetworkScope,
  updateExposureFinding,
  upsertFirmwareReference,
} from "../../lib/networkPostureApi";
import type { Fetcher } from "../../lib/remediationApi";

export interface NetworkPostureConsoleProps {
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

function statusPill(tone: "pass" | "fail" | "warn" | "neutral"): CSSProperties {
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

function firmwareTone(status: FirmwareStatus): "pass" | "fail" | "warn" | "neutral" {
  if (status === "current") return "pass";
  if (status === "end-of-support") return "fail";
  if (status === "outdated") return "warn";
  return "neutral";
}

export function NetworkPostureConsole({ tenantId, fetcher }: NetworkPostureConsoleProps): ReactElement {
  const [tab, setTab] = useState<"devices" | "collectors" | "exposure" | "boundary" | "firmware">("devices");
  const [inventory, setInventory] = useState<NetworkPostureInventoryView | null>(null);
  const [scope, setScope] = useState<NetworkScopeEntry[]>([]);
  const [exposures, setExposures] = useState<ExposureFindingRecord[]>([]);
  const [boundary, setBoundary] = useState<BoundaryRecord | null>(null);
  const [firmwareRefs, setFirmwareRefs] = useState<FirmwareReferenceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Collectors & offline firewall backup import state
  const [reportJsonText, setReportJsonText] = useState("");
  const [fwFormat, setFwFormat] = useState<FirewallConfigFormat>("Auto");
  const [fwFilename, setFwFilename] = useState("");
  const [fwConfigText, setFwConfigText] = useState("");
  const [lastImportResult, setLastImportResult] = useState<NetworkPostureImportResult | null>(null);

  // Manual network/hypervisor device form
  const [showAddDevice, setShowAddDevice] = useState(false);
  const [devHostname, setDevHostname] = useState("");
  const [devKind, setDevKind] = useState<"network" | "wireless" | "hypervisor">("network");
  const [devPlatform, setDevPlatform] = useState<DevicePlatform>("sonicwall");
  const [devVendor, setDevVendor] = useState("SonicWall");
  const [devModel, setDevModel] = useState("");
  const [devVersion, setDevVersion] = useState("");

  // Scope form
  const [newScopeAddr, setNewScopeAddr] = useState("");
  const [newScopeLabel, setNewScopeLabel] = useState("");
  const [acceptReasons, setAcceptReasons] = useState<Record<string, string>>({});

  // Boundary form
  const [boundaryDesc, setBoundaryDesc] = useState("");
  const [boundaryDeviceIds, setBoundaryDeviceIds] = useState<string[]>([]);

  // Firmware reference form
  const [refVendor, setRefVendor] = useState("");
  const [refModel, setRefModel] = useState("");
  const [refLatest, setRefLatest] = useState("");
  const [refEos, setRefEos] = useState("");
  const [refSource, setRefSource] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [inv, sc, exp, bnd, refs] = await Promise.all([
        fetchNetworkPostureInventory(tenantId, fetcher),
        fetchNetworkScope(tenantId, fetcher),
        fetchExposureFindings(tenantId, fetcher),
        fetchNetworkBoundary(tenantId, fetcher),
        fetchFirmwareReferences(fetcher),
      ]);
      setInventory(inv);
      setScope(sc);
      setExposures(exp);
      setBoundary(bnd);
      setBoundaryDesc(bnd.description);
      setBoundaryDeviceIds([...bnd.boundaryDeviceIds]);
      setFirmwareRefs(refs);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [tenantId, fetcher]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleAddDevice(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!devHostname.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await addManualNetworkDevice(
        tenantId,
        {
          hostname: devHostname.trim(),
          kind: devKind,
          platform: devPlatform,
          vendor: devVendor.trim() || null,
          model: devModel.trim() || null,
          osVersion: devVersion.trim() || null,
        },
        fetcher,
      );
      setDevHostname("");
      setDevModel("");
      setDevVersion("");
      setShowAddDevice(false);
      setNotice("Infrastructure device recorded and evaluated against firmware references.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleAddScope(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!newScopeAddr.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = [
        ...scope.map((s) => ({ address: s.address, label: s.label })),
        { address: newScopeAddr.trim(), label: newScopeLabel.trim() || null },
      ];
      await saveNetworkScope(tenantId, next, fetcher);
      setNewScopeAddr("");
      setNewScopeLabel("");
      setNotice("Confirmed public address added to external exposure scope.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRunScan(): Promise<void> {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await runExposureScan(tenantId, fetcher);
      setNotice(
        `Scanned ${res.scannedAddresses.length} confirmed address(es) across ${res.portsChecked.length} ports — ${res.openFindings.length} open port(s) (${res.newUnacceptedCount} newly unaccepted).`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleAcceptExposure(findingId: string, accepted: boolean): Promise<void> {
    const reason = (acceptReasons[findingId] ?? "").trim();
    if (accepted && !reason) {
      setError("Please enter a documented reason before accepting an external exposure.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await updateExposureFinding(tenantId, findingId, { accepted, reason: accepted ? reason : null }, fetcher);
      setNotice(accepted ? "External exposure accepted with reason." : "Exposure acceptance revoked.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveBoundary(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await saveNetworkBoundary(tenantId, { description: boundaryDesc, boundaryDeviceIds }, fetcher);
      setNotice("Network boundary record saved (feeds SSP & compliance documentation).");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveFirmwareRef(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!refVendor.trim() || !refModel.trim() || !refLatest.trim() || !refSource.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await upsertFirmwareReference(
        {
          vendor: refVendor.trim(),
          model: refModel.trim(),
          latestVersion: refLatest.trim(),
          endOfSupportAt: refEos.trim() || null,
          source: refSource.trim(),
        },
        fetcher,
      );
      setRefVendor("");
      setRefModel("");
      setRefLatest("");
      setRefEos("");
      setRefSource("");
      setNotice("Firmware & End-of-Support reference saved.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleImportReport(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!reportJsonText.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const parsed = JSON.parse(reportJsonText) as unknown;
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw new Error("Collector report must be a JSON object.");
      }
      const res = await importNetworkPostureReport(tenantId, parsed as Record<string, unknown>, true, fetcher);
      setLastImportResult(res);
      setReportJsonText("");
      setNotice(
        `Imported ${res.collectorKind} report: ${res.devicesUpserted} device(s), ${res.factsRecorded} fact(s), checks ${res.checkIdsUpdated.join(", ") || "none"}.`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleParseFirewall(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!fwConfigText.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await parseFirewallConfig(
        tenantId,
        {
          configContent: fwConfigText,
          format: fwFormat,
          filename: fwFilename || undefined,
          archiveEvidence: true,
        },
        fetcher,
      );
      setLastImportResult(res);
      setFwConfigText("");
      setFwFilename("");
      setNotice(
        `Parsed ${res.collectorKind} firewall backup: ${res.devicesUpserted} device(s), ${res.factsRecorded} fact(s), checks ${res.checkIdsUpdated.join(", ") || "none"}.`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleReadTextFile(
    file: File | undefined,
    onLoaded: (content: string, filename: string) => void,
  ): Promise<void> {
    if (!file) return;
    const text = await file.text();
    onLoaded(text, file.name);
  }

  return (
    <div style={pageStyle}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: "24px", fontWeight: 700 }}>Network, Wireless &amp; Hypervisor Posture</h1>
          <p style={{ margin: "6px 0 0", color: "var(--text-soft)", fontSize: "14px" }}>
            Firewalls, switches, wireless APs, and VMware/Hyper-V hosts from Auvik, NinjaOne, or manual attestation. Firmware EoS and unaccepted WAN exposures feed{" "}
            <Link href={`/frameworks?tenantId=${encodeURIComponent(tenantId)}`} style={{ color: "var(--accent)" }}>
              Compliance Frameworks
            </Link>{" "}
            automatically.
          </p>
        </div>
        <div style={{ display: "flex", gap: "8px" }}>
          <Link
            href={`/devices/all?tenantId=${encodeURIComponent(tenantId)}`}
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
            All Devices
          </Link>
          <button
            type="button"
            onClick={() => setShowAddDevice((p) => !p)}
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
            {showAddDevice ? "Cancel" : "+ Add Network / Hypervisor"}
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
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "12px" }}>
        <div style={cardStyle}>
          <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>Infrastructure Devices</div>
          <div style={{ fontSize: "24px", fontWeight: 700, marginTop: "4px" }}>{inventory?.summary.totalDevices ?? 0}</div>
        </div>
        <div style={cardStyle}>
          <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>Outdated / End-of-Support</div>
          <div style={{ fontSize: "24px", fontWeight: 700, marginTop: "4px", color: ((inventory?.summary.outdatedFirmware ?? 0) + (inventory?.summary.endOfSupport ?? 0)) > 0 ? "var(--danger-text, #b91c1c)" : "var(--success-text)" }}>
            {(inventory?.summary.outdatedFirmware ?? 0) + (inventory?.summary.endOfSupport ?? 0)}
          </div>
        </div>
        <div style={cardStyle}>
          <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>Unaccepted WAN Exposures</div>
          <div style={{ fontSize: "24px", fontWeight: 700, marginTop: "4px", color: (inventory?.summary.unacceptedExposures ?? 0) > 0 ? "var(--danger-text, #b91c1c)" : "var(--success-text)" }}>
            {inventory?.summary.unacceptedExposures ?? 0}
          </div>
        </div>
        <div style={cardStyle}>
          <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>Stale Config Backups</div>
          <div style={{ fontSize: "24px", fontWeight: 700, marginTop: "4px" }}>{inventory?.summary.staleConfigBackups ?? 0}</div>
        </div>
      </div>

      {showAddDevice && (
        <form onSubmit={(e) => void handleAddDevice(e)} style={cardStyle}>
          <h2 style={{ margin: "0 0 10px", fontSize: "16px" }}>Register Manual Network, Wireless, or Hypervisor Device</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "10px" }}>
            <label style={{ fontSize: "12px" }}>
              Hostname *
              <input style={inputStyle} value={devHostname} onChange={(e) => setDevHostname(e.target.value)} placeholder="FW-HQ-01.contoso.example" required />
            </label>
            <label style={{ fontSize: "12px" }}>
              Role
              <select style={inputStyle} value={devKind} onChange={(e) => setDevKind(e.target.value as "network" | "wireless" | "hypervisor")}>
                <option value="network">Network (Firewall / Switch)</option>
                <option value="wireless">Wireless AP / Controller</option>
                <option value="hypervisor">Hypervisor (VMware / Hyper-V)</option>
              </select>
            </label>
            <label style={{ fontSize: "12px" }}>
              Platform
              <select style={inputStyle} value={devPlatform} onChange={(e) => setDevPlatform(e.target.value as DevicePlatform)}>
                <option value="sonicwall">SonicWall</option>
                <option value="fortigate">FortiGate</option>
                <option value="cisco">Cisco</option>
                <option value="unifi">UniFi</option>
                <option value="aruba">HP Aruba</option>
                <option value="vmware-esxi">VMware ESXi</option>
                <option value="hyper-v">Hyper-V</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label style={{ fontSize: "12px" }}>
              Vendor
              <input style={inputStyle} value={devVendor} onChange={(e) => setDevVendor(e.target.value)} placeholder="SonicWall / VMware" />
            </label>
            <label style={{ fontSize: "12px" }}>
              Model
              <input style={inputStyle} value={devModel} onChange={(e) => setDevModel(e.target.value)} placeholder="TZ470 / ESXi-8" />
            </label>
            <label style={{ fontSize: "12px" }}>
              Firmware / Build Version
              <input style={inputStyle} value={devVersion} onChange={(e) => setDevVersion(e.target.value)} placeholder="7.1.3-7015" />
            </label>
          </div>
          <div style={{ marginTop: "10px", display: "flex", justifyContent: "flex-end" }}>
            <button type="submit" disabled={busy} style={{ padding: "8px 14px", borderRadius: "8px", border: "none", background: "var(--accent)", color: "#fff", fontWeight: 600, cursor: "pointer" }}>
              Save Device
            </button>
          </div>
        </form>
      )}

      {/* Tabs */}
      <div style={{ display: "flex", gap: "8px", borderBottom: "1px solid var(--border)", paddingBottom: "8px", flexWrap: "wrap" }}>
        {(
          [
            ["devices", `Network & Hypervisors (${inventory?.summary.totalDevices ?? 0})`],
            ["collectors", "Collectors & Import"],
            ["exposure", `External Exposure (${exposures.filter((e) => e.state === "open").length})`],
            ["boundary", "Boundary & Diagram"],
            ["firmware", `Firmware & EoS Catalog (${firmwareRefs.length})`],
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
        <div style={cardStyle}>Loading network posture...</div>
      ) : tab === "devices" ? (
        <div style={cardStyle}>
          {!inventory || inventory.items.length === 0 ? (
            <p style={{ color: "var(--text-soft)", margin: 0 }}>
              No network, wireless, or hypervisor devices recorded yet. Connect Auvik/NinjaOne or add a manual device above.
            </p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)", color: "var(--text-soft)" }}>
                    <th style={{ padding: "8px" }}>Device</th>
                    <th style={{ padding: "8px" }}>Role / Vendor</th>
                    <th style={{ padding: "8px" }}>Firmware</th>
                    <th style={{ padding: "8px" }}>Support Status</th>
                    <th style={{ padding: "8px" }}>Config Backup</th>
                    <th style={{ padding: "8px" }}>Sources / Conflicts</th>
                  </tr>
                </thead>
                <tbody>
                  {inventory.items.map((item) => (
                    <tr key={item.device.id} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "8px", fontWeight: 600 }}>
                        <div>{item.device.hostname}</div>
                        <div style={{ fontSize: "11px", color: "var(--text-soft)", fontWeight: 400 }}>
                          {[item.device.vendor, item.device.model].filter(Boolean).join(" ") || item.device.platform}
                        </div>
                      </td>
                      <td style={{ padding: "8px" }}>{item.device.kind}</td>
                      <td style={{ padding: "8px" }}>{item.device.osVersion ?? "—"}</td>
                      <td style={{ padding: "8px" }}>
                        <span style={statusPill(firmwareTone(item.firmwareStatus))} title={item.firmwareNote}>
                          {item.firmwareStatus}
                        </span>
                        <div style={{ fontSize: "11px", color: "var(--text-soft)", marginTop: "2px" }}>{item.firmwareNote}</div>
                      </td>
                      <td style={{ padding: "8px" }}>
                        <span style={statusPill(item.configBackupStatus === "fresh" ? "pass" : item.configBackupStatus === "stale" ? "warn" : "neutral")}>
                          {item.configBackupStatus}
                        </span>
                      </td>
                      <td style={{ padding: "8px" }}>
                        <div style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
                          {item.device.sources.map((s) => (
                            <span key={s.id} style={statusPill("neutral")}>{s.source}</span>
                          ))}
                        </div>
                        {item.sourceDisagreements.length > 0 && (
                          <div style={{ marginTop: "4px", fontSize: "11px", color: "var(--warn-text, #b45309)" }}>
                            Source conflict:{" "}
                            {item.sourceDisagreements[0]!.values
                              .map((v) => `${v.source}=${v.status} (${v.observedAt.slice(0, 10)})`)
                              .join(" vs ")}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : tab === "exposure" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
          <form onSubmit={(e) => void handleAddScope(e)} style={cardStyle}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px", marginBottom: "10px" }}>
              <h2 style={{ margin: 0, fontSize: "16px" }}>Operator-Confirmed Public Scope ({scope.length})</h2>
              <button
                type="button"
                disabled={busy || scope.length === 0}
                onClick={() => void handleRunScan()}
                style={{ padding: "7px 14px", borderRadius: "8px", border: "none", background: "var(--accent)", color: "#fff", fontWeight: 600, fontSize: "13px", cursor: "pointer" }}
              >
                Run Exposure Scan
              </button>
            </div>
            <p style={{ margin: "0 0 10px", fontSize: "12px", color: "var(--text-soft)" }}>
              The exposure scanner refuses any IP or hostname not explicitly confirmed here (EPIC-047 §9).
            </p>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "12px" }}>
              <input style={{ ...inputStyle, maxWidth: "240px" }} value={newScopeAddr} onChange={(e) => setNewScopeAddr(e.target.value)} placeholder="198.51.100.10 or vpn.contoso.example" required />
              <input style={{ ...inputStyle, maxWidth: "240px" }} value={newScopeLabel} onChange={(e) => setNewScopeLabel(e.target.value)} placeholder="Label (e.g. HQ SonicWall WAN)" />
              <button type="submit" disabled={busy} style={{ padding: "7px 12px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontWeight: 600, cursor: "pointer" }}>
                Confirm Address
              </button>
            </div>
            {scope.length > 0 && (
              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                {scope.map((s) => (
                  <span key={s.id} style={statusPill("neutral")}>
                    {s.address}{s.label ? ` (${s.label})` : ""} — confirmed by {s.confirmedBy}
                  </span>
                ))}
              </div>
            )}
          </form>

          <div style={cardStyle}>
            <h2 style={{ margin: "0 0 10px", fontSize: "16px" }}>External Exposure Findings ({exposures.length})</h2>
            {exposures.length === 0 ? (
              <p style={{ color: "var(--text-soft)", margin: 0 }}>No external exposure findings recorded yet.</p>
            ) : (
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)", color: "var(--text-soft)" }}>
                    <th style={{ padding: "8px" }}>Address / Port</th>
                    <th style={{ padding: "8px" }}>Service</th>
                    <th style={{ padding: "8px" }}>State</th>
                    <th style={{ padding: "8px" }}>Accepted</th>
                    <th style={{ padding: "8px" }}>Reason / Action</th>
                  </tr>
                </thead>
                <tbody>
                  {exposures.map((f) => (
                    <tr key={f.id} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "8px", fontWeight: 600 }}>{f.address}:{f.port}</td>
                      <td style={{ padding: "8px" }}>{f.service}</td>
                      <td style={{ padding: "8px" }}><span style={statusPill(f.state === "open" ? (f.accepted ? "warn" : "fail") : "pass")}>{f.state}</span></td>
                      <td style={{ padding: "8px" }}>{f.accepted ? `Yes (${f.acceptedBy ?? "operator"})` : "No"}</td>
                      <td style={{ padding: "8px" }}>
                        {f.accepted ? (
                          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                            <span>{f.reason}</span>
                            <button type="button" disabled={busy} onClick={() => void handleAcceptExposure(f.id, false)} style={{ padding: "3px 8px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontSize: "12px", cursor: "pointer" }}>
                              Revoke
                            </button>
                          </div>
                        ) : (
                          <div style={{ display: "flex", gap: "6px" }}>
                            <input
                              style={{ ...inputStyle, maxWidth: "240px" }}
                              placeholder="Reason for accepting exposure..."
                              value={acceptReasons[f.id] ?? ""}
                              onChange={(e) => setAcceptReasons((prev) => ({ ...prev, [f.id]: e.target.value }))}
                            />
                            <button type="button" disabled={busy} onClick={() => void handleAcceptExposure(f.id, true)} style={{ padding: "4px 10px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", fontSize: "12px", cursor: "pointer" }}>
                              Accept
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : tab === "collectors" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
          {lastImportResult && (
            <div style={{ ...cardStyle, borderColor: "var(--success)" }}>
              <div style={{ fontWeight: 700, marginBottom: "6px" }}>
                Last Collector Import ({lastImportResult.collectorKind})
              </div>
              <div style={{ fontSize: "13px", display: "flex", gap: "16px", flexWrap: "wrap" }}>
                <span>Devices upserted: <strong>{lastImportResult.devicesUpserted}</strong></span>
                <span>Facts recorded: <strong>{lastImportResult.factsRecorded}</strong></span>
                <span>Checks updated: <strong>{lastImportResult.checkIdsUpdated.join(", ") || "—"}</strong></span>
                {lastImportResult.evidenceArtifactId && (
                  <Link href={`/evidence?tenantId=${encodeURIComponent(tenantId)}`} style={{ color: "var(--accent)", fontWeight: 600 }}>
                    Evidence Locker ({lastImportResult.evidenceArtifactId.slice(0, 8)})
                  </Link>
                )}
              </div>
              {lastImportResult.warnings.length > 0 && (
                <ul style={{ margin: "8px 0 0", paddingLeft: "18px", fontSize: "12px", color: "var(--warn-text, #b45309)" }}>
                  {lastImportResult.warnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              )}
              {lastImportResult.failures.length > 0 && (
                <ul style={{ margin: "8px 0 0", paddingLeft: "18px", fontSize: "12px", color: "var(--danger-text, #b91c1c)" }}>
                  {lastImportResult.failures.map((f, idx) => (
                    <li key={idx}>
                      {f.externalId ?? "row"} {f.checkId ? `(${f.checkId})` : ""}: {f.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: "14px" }}>
            <form onSubmit={(e) => void handleImportReport(e)} style={cardStyle}>
              <h2 style={{ margin: "0 0 8px", fontSize: "16px" }}>Import Collector JSON Report</h2>
              <p style={{ margin: "0 0 10px", fontSize: "13px", color: "var(--text-soft)" }}>
                Upload or paste a <code>schemaVersion 1.0.0</code> report produced by{" "}
                <code>Get-HyperVPosture.ps1</code>, <code>Get-UniFiPosture.ps1</code>, or{" "}
                <code>Get-FirewallPosture.ps1</code>. Devices and facts automatically upgrade matching CIS v8, CMMC, and HIPAA controls and archive sanitized evidence.
              </p>
              <label style={{ fontSize: "12px", display: "block", marginBottom: "8px" }}>
                Load .json file
                <input
                  type="file"
                  accept=".json,application/json"
                  style={{ display: "block", marginTop: "4px", fontSize: "12px" }}
                  onChange={(e) =>
                    void handleReadTextFile(e.target.files?.[0], (content) => setReportJsonText(content))
                  }
                />
              </label>
              <label style={{ fontSize: "12px", display: "block", marginBottom: "10px" }}>
                Report JSON
                <textarea
                  style={{ ...inputStyle, minHeight: "120px", marginTop: "4px", fontFamily: "monospace", fontSize: "12px" }}
                  value={reportJsonText}
                  onChange={(e) => setReportJsonText(e.target.value)}
                  placeholder='{"schemaVersion":"1.0.0","collectorKind":"unifi","devices":[...],"facts":[...]}'
                />
              </label>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="submit"
                  disabled={busy || !reportJsonText.trim()}
                  style={{
                    padding: "8px 14px",
                    borderRadius: "8px",
                    border: "none",
                    background: "var(--accent)",
                    color: "#fff",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Import Collector Report
                </button>
              </div>
            </form>

            <form onSubmit={(e) => void handleParseFirewall(e)} style={cardStyle}>
              <h2 style={{ margin: "0 0 8px", fontSize: "16px" }}>Parse Offline Firewall Backup</h2>
              <p style={{ margin: "0 0 10px", fontSize: "13px", color: "var(--text-soft)" }}>
                Upload an offline FortiGate (<code>.conf</code>) or SonicWall (<code>.exp</code>) configuration backup. Parsed strictly offline via <code>Get-FirewallPosture.ps1</code> against your Firmware Reference catalog — passwords and keys are never retained.
              </p>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", marginBottom: "8px" }}>
                <label style={{ fontSize: "12px" }}>
                  Format
                  <select
                    style={{ ...inputStyle, marginTop: "4px" }}
                    value={fwFormat}
                    onChange={(e) => setFwFormat(e.target.value as FirewallConfigFormat)}
                  >
                    <option value="Auto">Auto-detect (.conf / .exp)</option>
                    <option value="FortiGateConfig">FortiGate (.conf)</option>
                    <option value="SonicWallExport">SonicWall (.exp)</option>
                  </select>
                </label>
                <label style={{ fontSize: "12px" }}>
                  Backup file
                  <input
                    type="file"
                    accept=".conf,.exp,.txt"
                    style={{ display: "block", marginTop: "6px", fontSize: "12px" }}
                    onChange={(e) =>
                      void handleReadTextFile(e.target.files?.[0], (content, name) => {
                        setFwConfigText(content);
                        setFwFilename(name);
                      })
                    }
                  />
                </label>
              </div>
              <label style={{ fontSize: "12px", display: "block", marginBottom: "10px" }}>
                Firewall config text {fwFilename ? `(${fwFilename})` : ""}
                <textarea
                  style={{ ...inputStyle, minHeight: "100px", marginTop: "4px", fontFamily: "monospace", fontSize: "12px" }}
                  value={fwConfigText}
                  onChange={(e) => setFwConfigText(e.target.value)}
                  placeholder="Select a FortiGate .conf or SonicWall .exp file above, or paste sanitized config text..."
                />
              </label>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="submit"
                  disabled={busy || !fwConfigText.trim()}
                  style={{
                    padding: "8px 14px",
                    borderRadius: "8px",
                    border: "none",
                    background: "var(--accent)",
                    color: "#fff",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Parse &amp; Ingest Firewall Backup
                </button>
              </div>
            </form>
          </div>

          <div style={cardStyle}>
            <h2 style={{ margin: "0 0 8px", fontSize: "16px" }}>On-Site Read-Only Collector Commands</h2>
            <p style={{ margin: "0 0 10px", fontSize: "13px", color: "var(--text-soft)" }}>
              Run these read-only PowerShell collectors on a client jump box or collector host, then either push directly with{" "}
              <code>Send-NetworkPostureReport.ps1</code> or upload the output JSON above:
            </p>
            <pre
              style={{
                margin: 0,
                padding: "12px",
                borderRadius: "8px",
                background: "var(--bg)",
                border: "1px solid var(--border)",
                fontSize: "12px",
                overflowX: "auto",
              }}
            >{`# 1. Hyper-V host posture (HYP-PATCH-001, HYP-HARDEN-001, HYP-VMSEC-001)
.\\Network\\Get-HyperVPosture.ps1 -OutputPath .\\hyperv-posture.json

# 2. UniFi wireless & switch posture (WIFI-CORP-001, WIFI-GUEST-001, NET-FW-PATCH-001)
.\\Network\\Get-UniFiPosture.ps1 -Uri 'https://unifi.local' -ApiKey $apiKey -OutputPath .\\unifi-posture.json

# 3. FortiGate / SonicWall firewall posture (NET-WANMGMT-001, NET-MFA-001, NET-FIPS-001, NET-FW-PATCH-001)
.\\Network\\Get-FirewallPosture.ps1 -InputPath .\\firewall-backup.conf -OutputPath .\\firewall-posture.json

# 4. Push directly to this tenant (or upload the .json file above)
.\\Network\\Send-NetworkPostureReport.ps1 -PortalUrl '<portal-url>' -TenantId '${tenantId}' -AccessToken $token -InputPath .\\unifi-posture.json`}</pre>
          </div>
        </div>
      ) : tab === "boundary" ? (
        <form onSubmit={(e) => void handleSaveBoundary(e)} style={cardStyle}>
          <h2 style={{ margin: "0 0 10px", fontSize: "16px" }}>Network Boundary Record &amp; Diagram</h2>
          <p style={{ margin: "0 0 12px", fontSize: "13px", color: "var(--text-soft)" }}>
            Documents the client&apos;s perimeter architecture and boundary devices for SSP export (EPIC-046).
            {boundary?.diagramArtifactId && (
              <>
                {" "}Current diagram archived in{" "}
                <Link href={`/evidence?tenantId=${encodeURIComponent(tenantId)}`} style={{ color: "var(--accent)" }}>
                  Evidence Locker ({boundary.diagramArtifactId.slice(0, 8)})
                </Link>.
              </>
            )}
          </p>
          <label style={{ fontSize: "12px", display: "block", marginBottom: "12px" }}>
            Boundary Description
            <textarea
              style={{ ...inputStyle, minHeight: "110px", marginTop: "4px", fontFamily: "inherit" }}
              value={boundaryDesc}
              onChange={(e) => setBoundaryDesc(e.target.value)}
              placeholder="Describe WAN firewalls, VLAN segmentation (Corp / Voice / Guest / Mgmt), wireless SSID isolation, and hypervisor management isolation..."
            />
          </label>
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button type="submit" disabled={busy} style={{ padding: "8px 14px", borderRadius: "8px", border: "none", background: "var(--accent)", color: "#fff", fontWeight: 600, cursor: "pointer" }}>
              Save Boundary Record
            </button>
          </div>
        </form>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
          <form onSubmit={(e) => void handleSaveFirmwareRef(e)} style={cardStyle}>
            <h2 style={{ margin: "0 0 10px", fontSize: "16px" }}>Add / Update Firmware &amp; End-of-Support Reference</h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: "10px" }}>
              <label style={{ fontSize: "12px" }}>
                Vendor *
                <input style={inputStyle} value={refVendor} onChange={(e) => setRefVendor(e.target.value)} placeholder="SonicWall" required />
              </label>
              <label style={{ fontSize: "12px" }}>
                Model *
                <input style={inputStyle} value={refModel} onChange={(e) => setRefModel(e.target.value)} placeholder="TZ470" required />
              </label>
              <label style={{ fontSize: "12px" }}>
                Latest Approved Version *
                <input style={inputStyle} value={refLatest} onChange={(e) => setRefLatest(e.target.value)} placeholder="7.1.3-7015" required />
              </label>
              <label style={{ fontSize: "12px" }}>
                End-of-Support Date (YYYY-MM-DD)
                <input style={inputStyle} value={refEos} onChange={(e) => setRefEos(e.target.value)} placeholder="2029-12-31" />
              </label>
              <label style={{ fontSize: "12px" }}>
                Reference Source *
                <input style={inputStyle} value={refSource} onChange={(e) => setRefSource(e.target.value)} placeholder="SonicWall MySonicWall Advisory" required />
              </label>
            </div>
            <div style={{ marginTop: "10px", display: "flex", justifyContent: "flex-end" }}>
              <button type="submit" disabled={busy} style={{ padding: "8px 14px", borderRadius: "8px", border: "none", background: "var(--accent)", color: "#fff", fontWeight: 600, cursor: "pointer" }}>
                Save Reference
              </button>
            </div>
          </form>

          <div style={cardStyle}>
            <h2 style={{ margin: "0 0 10px", fontSize: "16px" }}>Firmware References ({firmwareRefs.length})</h2>
            {firmwareRefs.length === 0 ? (
              <p style={{ color: "var(--text-soft)", margin: 0 }}>No firmware references configured yet.</p>
            ) : (
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)", color: "var(--text-soft)" }}>
                    <th style={{ padding: "8px" }}>Vendor / Model</th>
                    <th style={{ padding: "8px" }}>Latest Version</th>
                    <th style={{ padding: "8px" }}>End-of-Support</th>
                    <th style={{ padding: "8px" }}>Source</th>
                    <th style={{ padding: "8px" }}>Verified</th>
                  </tr>
                </thead>
                <tbody>
                  {firmwareRefs.map((r) => (
                    <tr key={r.id} style={{ borderBottom: "1px solid var(--border)" }}>
                      <td style={{ padding: "8px", fontWeight: 600 }}>{r.vendor} {r.model}</td>
                      <td style={{ padding: "8px" }}>{r.latestVersion}</td>
                      <td style={{ padding: "8px" }}>{r.endOfSupportAt ?? "Active"}</td>
                      <td style={{ padding: "8px", color: "var(--text-soft)" }}>{r.source}</td>
                      <td style={{ padding: "8px", color: "var(--text-soft)" }}>{r.verifiedAt.slice(0, 10)}</td>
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
