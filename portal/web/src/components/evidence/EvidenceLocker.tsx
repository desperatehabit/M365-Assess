"use client";

import React, { useCallback, useEffect, useState, type CSSProperties, type ReactElement } from "react";
import Link from "next/link";
import {
  EVIDENCE_SOURCES,
  EVIDENCE_SOURCE_LABELS,
  type EvidenceFreshnessState,
  type EvidenceLibraryView,
} from "@m365-assess/contracts/evidence";
import {
  artifactDownloadUrl,
  collectTenantEvidenceNow,
  createEvidenceExport,
  exportDownloadUrl,
  fetchEvidenceLibrary,
  saveEvidencePolicy,
  uploadEvidenceArtifact,
} from "../../lib/evidenceApi";
import type { Fetcher } from "../../lib/remediationApi";

export interface EvidenceLockerProps {
  readonly tenantId: string;
  readonly initialFrameworkId?: string;
  readonly initialControlId?: string;
  readonly fetcher?: Fetcher;
}

const KNOWN_FRAMEWORKS = [
  { id: "cis-controls-v8", label: "CIS Controls v8.1" },
  { id: "cis-m365-v6", label: "CIS M365 v6.0.1" },
  { id: "cmmc", label: "CMMC 2.0" },
  { id: "hipaa", label: "HIPAA" },
  { id: "pci-dss", label: "PCI DSS v4.0.1" },
  { id: "nist-800-53", label: "NIST SP 800-53 Rev 5" },
  { id: "nist-csf", label: "NIST CSF 2.0" },
  { id: "soc2", label: "SOC 2" },
  { id: "iso-27001", label: "ISO/IEC 27001:2022" },
  { id: "iso-27002", label: "ISO/IEC 27002:2022" },
  { id: "cisa-scuba", label: "CISA SCuBA" },
  { id: "fedramp", label: "FedRAMP Rev 5" },
  { id: "essential-eight", label: "ASD Essential Eight" },
  { id: "stig", label: "DISA STIG" },
  { id: "mitre-attack", label: "MITRE ATT&CK" },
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

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function freshnessBadgeStyle(state: EvidenceFreshnessState): CSSProperties {
  const base: CSSProperties = {
    display: "inline-flex",
    padding: "2px 8px",
    borderRadius: "999px",
    fontSize: "11px",
    fontWeight: 600,
    whiteSpace: "nowrap",
  };
  if (state === "fresh") {
    return { ...base, background: "var(--success-soft)", color: "var(--success-text)", border: "1px solid var(--success)" };
  }
  if (state === "expiring-soon") {
    return {
      ...base,
      background: "var(--warn-soft, rgba(217, 119, 6, 0.14))",
      color: "var(--warn-text, #b45309)",
      border: "1px solid var(--warn, #d97706)",
    };
  }
  return { ...base, background: "var(--danger-soft)", color: "var(--danger-text)", border: "1px solid var(--danger)" };
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

export function EvidenceLocker({
  tenantId,
  initialFrameworkId = "",
  initialControlId = "",
  fetcher,
}: EvidenceLockerProps): ReactElement {
  const [view, setView] = useState<EvidenceLibraryView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [frameworkFilter, setFrameworkFilter] = useState(initialFrameworkId);
  const [controlFilter, setControlFilter] = useState(initialControlId);
  const [sourceFilter, setSourceFilter] = useState("");
  const [freshnessFilter, setFreshnessFilter] = useState<"" | EvidenceFreshnessState>("");

  // Active drawer/panel
  const [activePanel, setActivePanel] = useState<"none" | "upload" | "export" | "policy">("none");
  const [busy, setBusy] = useState(false);

  // Upload state
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadFilename, setUploadFilename] = useState("");
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadDesc, setUploadDesc] = useState("");
  const [uploadText, setUploadText] = useState("");
  const [uploadFw, setUploadFw] = useState(initialFrameworkId || "cis-controls-v8");
  const [uploadControlId, setUploadControlId] = useState(initialControlId);

  // Export state
  const [exportFw, setExportFw] = useState(initialFrameworkId || "cis-controls-v8");
  const [exportStart, setExportStart] = useState("");
  const [exportEnd, setExportEnd] = useState("");
  const [exportSuperseded, setExportSuperseded] = useState(false);

  // Policy state
  const [policyFw, setPolicyFw] = useState("*");
  const [policyControl, setPolicyControl] = useState("*");
  const [policyDays, setPolicyDays] = useState("90");

  const loadLibrary = useCallback(async (): Promise<void> => {
    setError(null);
    try {
      const data = await fetchEvidenceLibrary(
        tenantId,
        {
          frameworkId: frameworkFilter || undefined,
          controlId: controlFilter.trim() || undefined,
          source: sourceFilter || undefined,
          freshness: freshnessFilter || undefined,
        },
        fetcher,
      );
      setView(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [tenantId, frameworkFilter, controlFilter, sourceFilter, freshnessFilter, fetcher]);

  useEffect(() => {
    setLoading(true);
    void loadLibrary();
  }, [loadLibrary]);

  const handleCollectNow = async (): Promise<void> => {
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const summary = await collectTenantEvidenceNow(tenantId, fetcher);
      setNotice(
        `Collected evidence across ${summary.runsProcessed} run(s): ${summary.createdCount} new artifact(s), ${summary.deduplicatedCount} deduplicated, covering ${summary.linkedControlsCount} control(s).`,
      );
      await loadLibrary();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      let contentBase64: string | undefined;
      let contentText: string | undefined;
      let filename = uploadFilename.trim();
      let mediaType = "text/plain";

      if (uploadFile) {
        contentBase64 = await fileToBase64(uploadFile);
        filename = filename || uploadFile.name;
        mediaType = uploadFile.type || "application/octet-stream";
      } else if (uploadText.trim()) {
        contentText = uploadText;
        filename = filename || "evidence-note.txt";
        mediaType = "text/plain";
      } else {
        throw new Error("Choose a file or enter text/configuration evidence to store.");
      }

      const links =
        uploadFw && uploadControlId.trim()
          ? [{ frameworkId: uploadFw, controlId: uploadControlId.trim() }]
          : [];

      const created = await uploadEvidenceArtifact(
        tenantId,
        {
          filename,
          title: uploadTitle.trim() || filename,
          description: uploadDesc.trim(),
          mediaType,
          contentBase64,
          contentText,
          links,
        },
        fetcher,
      );
      setNotice(`Stored immutable artifact '${created.title}' (SHA-256: ${created.sha256.slice(0, 12)}...).`);
      setUploadFile(null);
      setUploadFilename("");
      setUploadTitle("");
      setUploadDesc("");
      setUploadText("");
      setActivePanel("none");
      await loadLibrary();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleExportSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const exp = await createEvidenceExport(
        tenantId,
        {
          frameworkId: exportFw,
          periodStart: exportStart || null,
          periodEnd: exportEnd || null,
          includeSuperseded: exportSuperseded,
        },
        fetcher,
      );
      setNotice(
        `Auditor package built (${exp.artifactCount} artifact(s), SHA-256: ${exp.sha256.slice(0, 12)}...). Ready to download below.`,
      );
      setActivePanel("none");
      await loadLibrary();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handlePolicySubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    setError(null);
    try {
      const intervalDays = Number.parseInt(policyDays, 10);
      await saveEvidencePolicy(
        tenantId,
        {
          frameworkId: policyFw || "*",
          controlId: policyControl.trim() || "*",
          intervalDays,
        },
        fetcher,
      );
      setNotice(`Saved freshness interval (${intervalDays} days) for ${policyFw}/${policyControl.trim() || "*"}.`);
      setActivePanel("none");
      await loadLibrary();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (loading && !view) {
    return (
      <div style={pageStyle} data-testid="evidence-locker-loading">
        <p style={{ color: "var(--text-soft)" }}>Loading Evidence Locker...</p>
      </div>
    );
  }

  return (
    <div style={pageStyle} data-testid="evidence-locker">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: "24px", fontWeight: 700 }}>Evidence Locker</h1>
          <p style={{ margin: "4px 0 0", fontSize: "13.5px", color: "var(--text-soft)" }}>
            Immutable, SHA-256-hashed evidence artifacts for{" "}
            <strong style={{ color: "var(--text)" }}>{view?.tenantName ?? tenantId}</strong> — automatically captured
            from assessment runs &amp; remediations, plus manual uploads and offline-verifiable auditor ZIP exports.
          </p>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleCollectNow()}
            data-testid="evidence-collect-btn"
            style={{
              padding: "8px 13px",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              background: "var(--bg-elev)",
              color: "var(--text)",
              fontSize: "13px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Collect from runs
          </button>
          <button
            type="button"
            onClick={() => setActivePanel(activePanel === "upload" ? "none" : "upload")}
            data-testid="evidence-upload-toggle"
            style={{
              padding: "8px 13px",
              borderRadius: "6px",
              border: "none",
              background: "var(--accent)",
              color: "var(--on-accent)",
              fontSize: "13px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Upload evidence
          </button>
          <button
            type="button"
            onClick={() => setActivePanel(activePanel === "export" ? "none" : "export")}
            data-testid="evidence-export-toggle"
            style={{
              padding: "8px 13px",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              background: "var(--bg-elev)",
              color: "var(--text)",
              fontSize: "13px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Export auditor ZIP
          </button>
          <button
            type="button"
            onClick={() => setActivePanel(activePanel === "policy" ? "none" : "policy")}
            data-testid="evidence-policy-toggle"
            style={{
              padding: "8px 13px",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              background: "var(--bg-elev)",
              color: "var(--text)",
              fontSize: "13px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Freshness policy
          </button>
        </div>
      </div>

      {error && (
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
          {error}
        </div>
      )}

      {notice && (
        <div
          role="status"
          data-testid="evidence-notice"
          style={{
            padding: "10px 14px",
            borderRadius: "8px",
            background: "var(--success-soft)",
            border: "1px solid var(--success)",
            color: "var(--success-text)",
            fontSize: "13px",
          }}
        >
          {notice}
        </div>
      )}

      {/* KPI Strip */}
      {view && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "10px" }}>
          {[
            { label: "Total Artifacts", value: String(view.summary.totalArtifacts), sub: formatBytes(view.summary.totalBytes) },
            { label: "Fresh", value: String(view.summary.freshCount), sub: `Within ${view.defaultIntervalDays}d default` },
            { label: "Expiring Soon", value: String(view.summary.expiringSoonCount), sub: "Within 14 days" },
            { label: "Stale", value: String(view.summary.staleCount), sub: "Past freshness window" },
            { label: "Linked Controls", value: String(view.summary.linkedControlsCount), sub: "Across frameworks" },
            { label: "Auditor Exports", value: String(view.exports.length), sub: "Hashed ZIP packages" },
          ].map((kpi) => (
            <div key={kpi.label} style={{ ...cardStyle, padding: "12px 14px" }}>
              <div style={{ fontSize: "11px", textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-soft)", fontWeight: 600 }}>
                {kpi.label}
              </div>
              <div style={{ fontSize: "22px", fontWeight: 700, marginTop: "2px" }}>{kpi.value}</div>
              <div style={{ fontSize: "11.5px", color: "var(--text-soft)" }}>{kpi.sub}</div>
            </div>
          ))}
        </div>
      )}

      {/* Upload Form */}
      {activePanel === "upload" && (
        <form onSubmit={handleUploadSubmit} style={{ ...cardStyle, borderColor: "var(--accent)", display: "flex", flexDirection: "column", gap: "12px" }} data-testid="evidence-upload-form">
          <h3 style={{ margin: 0, fontSize: "15px" }}>Upload Immutable Evidence Artifact</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "12px" }}>
            <div>
              <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Title</label>
              <input
                type="text"
                aria-label="Artifact title"
                style={inputStyle}
                placeholder="e.g. SonicWall VLAN Segmentation Screenshot"
                value={uploadTitle}
                onChange={(e) => setUploadTitle(e.target.value)}
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Filename</label>
              <input
                type="text"
                aria-label="Artifact filename"
                style={inputStyle}
                placeholder="e.g. sonicwall-vlans.png"
                value={uploadFilename}
                onChange={(e) => setUploadFilename(e.target.value)}
              />
            </div>
            <div>
              <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Framework</label>
              <select aria-label="Upload framework" style={inputStyle} value={uploadFw} onChange={(e) => setUploadFw(e.target.value)}>
                {KNOWN_FRAMEWORKS.map((fw) => (
                  <option key={fw.id} value={fw.id}>
                    {fw.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Control ID</label>
              <input
                type="text"
                aria-label="Upload control ID"
                style={inputStyle}
                placeholder="e.g. 12.2 or 3.6 or 164.312(a)(2)(iv)"
                value={uploadControlId}
                onChange={(e) => setUploadControlId(e.target.value)}
              />
            </div>
          </div>
          <div>
            <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Attach file (screenshot, PDF, CSV, config export — up to 15 MB)</label>
            <input type="file" onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)} />
          </div>
          <div>
            <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Or paste text / CLI verification output</label>
            <textarea
              rows={3}
              aria-label="Evidence text content"
              style={inputStyle}
              placeholder="Paste sanitized command output (e.g. sshd -T, ufw status verbose, manage-bde -status)..."
              value={uploadText}
              onChange={(e) => setUploadText(e.target.value)}
            />
          </div>
          <div>
            <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Description / Auditor Notes</label>
            <input type="text" style={inputStyle} value={uploadDesc} onChange={(e) => setUploadDesc(e.target.value)} />
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <button type="button" onClick={() => setActivePanel("none")} style={{ padding: "7px 12px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", cursor: "pointer" }}>
              Cancel
            </button>
            <button type="submit" disabled={busy} data-testid="evidence-upload-submit" style={{ padding: "7px 14px", borderRadius: "6px", border: "none", background: "var(--accent)", color: "var(--on-accent)", fontWeight: 600, cursor: "pointer" }}>
              {busy ? "Storing..." : "Store hashed artifact"}
            </button>
          </div>
        </form>
      )}

      {/* Export Form */}
      {activePanel === "export" && (
        <form onSubmit={handleExportSubmit} style={{ ...cardStyle, borderColor: "var(--accent)", display: "flex", flexDirection: "column", gap: "12px" }} data-testid="evidence-export-form">
          <h3 style={{ margin: 0, fontSize: "15px" }}>Build Auditor Export Package (ZIP)</h3>
          <p style={{ margin: 0, fontSize: "12.5px", color: "var(--text-soft)" }}>
            Packages SHA-256-verified artifacts with <code>manifest.json</code>, <code>index.csv</code>, and{" "}
            <code>README.txt</code> for offline assessor verification.
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "12px" }}>
            <div>
              <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Framework</label>
              <select aria-label="Export framework" style={inputStyle} value={exportFw} onChange={(e) => setExportFw(e.target.value)}>
                {KNOWN_FRAMEWORKS.map((fw) => (
                  <option key={fw.id} value={fw.id}>
                    {fw.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Period Start (optional)</label>
              <input type="date" style={inputStyle} value={exportStart} onChange={(e) => setExportStart(e.target.value)} />
            </div>
            <div>
              <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Period End (optional)</label>
              <input type="date" style={inputStyle} value={exportEnd} onChange={(e) => setExportEnd(e.target.value)} />
            </div>
          </div>
          <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "13px" }}>
            <input type="checkbox" checked={exportSuperseded} onChange={(e) => setExportSuperseded(e.target.checked)} />
            Include superseded (older) artifacts per control
          </label>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <button type="button" onClick={() => setActivePanel("none")} style={{ padding: "7px 12px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", cursor: "pointer" }}>
              Cancel
            </button>
            <button type="submit" disabled={busy} data-testid="evidence-export-submit" style={{ padding: "7px 14px", borderRadius: "6px", border: "none", background: "var(--accent)", color: "var(--on-accent)", fontWeight: 600, cursor: "pointer" }}>
              {busy ? "Building ZIP..." : "Build Auditor Package"}
            </button>
          </div>
        </form>
      )}

      {/* Freshness Policy Form */}
      {activePanel === "policy" && (
        <form onSubmit={handlePolicySubmit} style={{ ...cardStyle, borderColor: "var(--accent)", display: "flex", flexDirection: "column", gap: "12px" }} data-testid="evidence-policy-form">
          <h3 style={{ margin: 0, fontSize: "15px" }}>Evidence Freshness Policy</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "12px" }}>
            <div>
              <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Framework (* = tenant default)</label>
              <select style={inputStyle} value={policyFw} onChange={(e) => setPolicyFw(e.target.value)}>
                <option value="*">All frameworks (*)</option>
                {KNOWN_FRAMEWORKS.map((fw) => (
                  <option key={fw.id} value={fw.id}>
                    {fw.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Control ID (* = framework default)</label>
              <input type="text" style={inputStyle} value={policyControl} onChange={(e) => setPolicyControl(e.target.value)} />
            </div>
            <div>
              <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>Freshness Interval (days)</label>
              <input type="number" min={1} max={3650} style={inputStyle} value={policyDays} onChange={(e) => setPolicyDays(e.target.value)} />
            </div>
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <button type="button" onClick={() => setActivePanel("none")} style={{ padding: "7px 12px", borderRadius: "6px", border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", cursor: "pointer" }}>
              Cancel
            </button>
            <button type="submit" disabled={busy} style={{ padding: "7px 14px", borderRadius: "6px", border: "none", background: "var(--accent)", color: "var(--on-accent)", fontWeight: 600, cursor: "pointer" }}>
              Save policy
            </button>
          </div>
        </form>
      )}

      {/* Filter Bar */}
      <div style={{ ...cardStyle, display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
        <select
          aria-label="Filter evidence by framework"
          value={frameworkFilter}
          onChange={(e) => setFrameworkFilter(e.target.value)}
          style={{ ...inputStyle, width: "auto", minWidth: "180px" }}
        >
          <option value="">All frameworks</option>
          {KNOWN_FRAMEWORKS.map((fw) => (
            <option key={fw.id} value={fw.id}>
              {fw.label}
            </option>
          ))}
        </select>
        <input
          type="search"
          placeholder="Control ID (e.g. 3.6, 12.2)..."
          value={controlFilter}
          onChange={(e) => setControlFilter(e.target.value)}
          style={{ ...inputStyle, width: "auto", minWidth: "200px" }}
        />
        <select
          aria-label="Filter evidence by source"
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
          style={{ ...inputStyle, width: "auto", minWidth: "160px" }}
        >
          <option value="">All sources</option>
          {EVIDENCE_SOURCES.map((s) => (
            <option key={s} value={s}>
              {EVIDENCE_SOURCE_LABELS[s]}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter evidence by freshness"
          value={freshnessFilter}
          onChange={(e) => setFreshnessFilter(e.target.value as "" | EvidenceFreshnessState)}
          style={{ ...inputStyle, width: "auto", minWidth: "150px" }}
        >
          <option value="">All freshness</option>
          <option value="fresh">Fresh</option>
          <option value="expiring-soon">Expiring soon</option>
          <option value="stale">Stale</option>
        </select>
      </div>

      {/* Artifacts Table */}
      <div style={{ ...cardStyle, padding: 0, overflowX: "auto" }}>
        {!view || view.artifacts.length === 0 ? (
          <div style={{ padding: "28px", textAlign: "center", color: "var(--text-soft)" }} data-testid="evidence-empty">
            No evidence artifacts stored yet. Click <strong>Collect from runs</strong> to capture snapshots from recent
            assessments, or <strong>Upload evidence</strong> to store manual artifacts.
          </div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
            <thead>
              <tr>
                <th style={{ textAlign: "left", padding: "11px 14px", borderBottom: "1px solid var(--border)" }}>Artifact</th>
                <th style={{ textAlign: "left", padding: "11px 12px", borderBottom: "1px solid var(--border)" }}>Linked Controls</th>
                <th style={{ textAlign: "left", padding: "11px 12px", borderBottom: "1px solid var(--border)" }}>Source</th>
                <th style={{ textAlign: "left", padding: "11px 12px", borderBottom: "1px solid var(--border)" }}>Collected</th>
                <th style={{ textAlign: "left", padding: "11px 12px", borderBottom: "1px solid var(--border)" }}>Freshness</th>
                <th style={{ textAlign: "left", padding: "11px 12px", borderBottom: "1px solid var(--border)" }}>SHA-256</th>
                <th style={{ textAlign: "right", padding: "11px 14px", borderBottom: "1px solid var(--border)" }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {view.artifacts.map((a) => (
                <tr key={a.id} data-testid={`evidence-row-${a.id}`}>
                  <td style={{ padding: "10px 14px", borderBottom: "1px solid var(--border)" }}>
                    <div style={{ fontWeight: 600 }}>{a.title}</div>
                    <div style={{ fontSize: "11.5px", color: "var(--text-soft)", fontFamily: "var(--font-mono)" }}>
                      {a.filename} · {formatBytes(a.sizeBytes)}
                    </div>
                  </td>
                  <td style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)" }}>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", maxWidth: "280px" }}>
                      {a.links.slice(0, 6).map((l) => (
                        <Link
                          key={`${l.frameworkId}:${l.controlId}`}
                          href={`/frameworks/${encodeURIComponent(l.frameworkId)}?tenantId=${encodeURIComponent(tenantId)}`}
                          style={{
                            padding: "1px 6px",
                            borderRadius: "4px",
                            border: "1px solid var(--border)",
                            background: "var(--bg)",
                            color: "var(--text)",
                            fontSize: "11px",
                            textDecoration: "none",
                          }}
                        >
                          {l.frameworkId}:{l.controlId}
                        </Link>
                      ))}
                      {a.links.length > 6 && (
                        <span style={{ fontSize: "11px", color: "var(--text-soft)" }}>+{a.links.length - 6} more</span>
                      )}
                    </div>
                  </td>
                  <td style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)", whiteSpace: "nowrap" }}>
                    {EVIDENCE_SOURCE_LABELS[a.source]}
                  </td>
                  <td style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)", fontSize: "12px", color: "var(--text-soft)" }}>
                    <div>{new Date(a.collectedAt).toLocaleString()}</div>
                    <div>{a.collectedBy}</div>
                  </td>
                  <td style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)" }}>
                    <span style={freshnessBadgeStyle(a.freshness)}>
                      {a.freshness === "fresh" ? "Fresh" : a.freshness === "expiring-soon" ? "Expiring soon" : "Stale"}
                    </span>
                    <div style={{ fontSize: "11px", color: "var(--text-soft)", marginTop: "2px" }}>
                      {a.ageDays}d / {a.intervalDays}d
                    </div>
                  </td>
                  <td style={{ padding: "10px 12px", borderBottom: "1px solid var(--border)", fontFamily: "var(--font-mono)", fontSize: "11.5px", color: "var(--text-soft)" }} title={a.sha256}>
                    {a.sha256.slice(0, 12)}…
                  </td>
                  <td style={{ padding: "10px 14px", borderBottom: "1px solid var(--border)", textAlign: "right", whiteSpace: "nowrap" }}>
                    <a
                      href={artifactDownloadUrl(tenantId, a.id)}
                      style={{
                        color: "var(--accent-text, var(--accent))",
                        fontWeight: 600,
                        textDecoration: "none",
                        fontSize: "12.5px",
                      }}
                    >
                      Download
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Auditor Exports History */}
      {view && view.exports.length > 0 && (
        <div style={cardStyle} data-testid="evidence-exports-list">
          <h3 style={{ margin: "0 0 12px", fontSize: "15px" }}>Auditor Export Packages</h3>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
              <thead>
                <tr>
                  <th style={{ textAlign: "left", padding: "8px", borderBottom: "1px solid var(--border)" }}>Framework</th>
                  <th style={{ textAlign: "left", padding: "8px", borderBottom: "1px solid var(--border)" }}>Period</th>
                  <th style={{ textAlign: "left", padding: "8px", borderBottom: "1px solid var(--border)" }}>Artifacts</th>
                  <th style={{ textAlign: "left", padding: "8px", borderBottom: "1px solid var(--border)" }}>Package SHA-256</th>
                  <th style={{ textAlign: "left", padding: "8px", borderBottom: "1px solid var(--border)" }}>Created</th>
                  <th style={{ textAlign: "right", padding: "8px", borderBottom: "1px solid var(--border)" }}>Download</th>
                </tr>
              </thead>
              <tbody>
                {view.exports.map((exp) => (
                  <tr key={exp.id}>
                    <td style={{ padding: "8px", fontWeight: 600 }}>{exp.frameworkId}</td>
                    <td style={{ padding: "8px", color: "var(--text-soft)" }}>
                      {exp.periodStart ?? "Beginning"} → {exp.periodEnd ?? "Present"}
                    </td>
                    <td style={{ padding: "8px" }}>
                      {exp.artifactCount} ({formatBytes(exp.sizeBytes)})
                    </td>
                    <td style={{ padding: "8px", fontFamily: "var(--font-mono)", fontSize: "11.5px", color: "var(--text-soft)" }} title={exp.sha256}>
                      {exp.sha256.slice(0, 12)}…
                    </td>
                    <td style={{ padding: "8px", fontSize: "12px", color: "var(--text-soft)" }}>
                      {new Date(exp.createdAt).toLocaleString()} · {exp.createdBy}
                    </td>
                    <td style={{ padding: "8px", textAlign: "right" }}>
                      <a
                        href={exportDownloadUrl(tenantId, exp.id)}
                        style={{ color: "var(--accent-text, var(--accent))", fontWeight: 600, textDecoration: "none" }}
                      >
                        Download ZIP
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
