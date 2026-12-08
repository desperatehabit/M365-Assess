"use client";

// Right off-canvas detail drawer for inspecting long or truncated CIS finding
// current values (e.g., lists of UPNs, policies, or "+N more" truncated outputs).
// Zero colour literals: report theme tokens only.

import React, { useEffect, useMemo, useState, type CSSProperties, type ReactElement } from "react";
import { CIS_DECISION_LABELS, type CisDecisionRecord, type CisFinding, type CisRunRef } from "@m365-assess/contracts/cis";
import { registryCheckOf, type RemediationInputPicker } from "../../lib/remediationApi";
import { EMPTY_DIR } from "../remediation/RemediationInputControl";
import type { DirectoryMap } from "./CisInlineRemediation";

export interface ParsedCurrentValue {
  readonly raw: string;
  readonly summary: string | null;
  readonly items: readonly string[];
  readonly truncatedMoreCount: number | null;
}

const TRUNCATION_PATTERN = /\s*(?:\(\+(\d+)\s+more\)|\(and\s+(\d+)\s+more\))\s*$/i;

/** Parses a finding's currentValue into optional summary, individual items, and truncation count. */
export function parseFindingCurrentValue(raw: string | null | undefined): ParsedCurrentValue {
  const text = (raw ?? "").trim();
  if (!text) {
    return { raw: "", summary: null, items: [], truncatedMoreCount: null };
  }

  let working = text;
  let truncatedMoreCount: number | null = null;
  const truncMatch = TRUNCATION_PATTERN.exec(working);
  if (truncMatch) {
    const num = Number(truncMatch[1] ?? truncMatch[2]);
    if (Number.isFinite(num) && num > 0) truncatedMoreCount = num;
    working = working.slice(0, truncMatch.index).trim();
  }

  let summary: string | null = null;
  let listBody = working;
  const colonIdx = working.indexOf(":");
  if (colonIdx > 0 && colonIdx <= 80) {
    const candidatePrefix = working.slice(0, colonIdx).trim();
    const candidateRest = working.slice(colonIdx + 1).trim();
    // Avoid splitting URLs (https://...) or key=value pairs unless the right side looks like a list.
    if (!working.slice(colonIdx, colonIdx + 3).startsWith("://") && candidateRest.length > 0) {
      const hasMultiple = candidateRest.includes(",") || candidateRest.includes(";") || candidateRest.includes("\n");
      if (hasMultiple || truncatedMoreCount !== null) {
        summary = candidatePrefix;
        listBody = candidateRest;
      }
    }
  }

  let parts: string[] = [];
  if (listBody.includes("\n")) {
    parts = listBody.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  } else if (listBody.includes("; ")) {
    parts = listBody.split(/;\s+/).map((s) => s.trim()).filter(Boolean);
  } else if (listBody.includes(", ")) {
    parts = listBody.split(/,\s+/).map((s) => s.trim()).filter(Boolean);
  }

  // Only treat as a structured list when we got 2+ items (or 1+ item after a summary/truncation).
  const items = parts.length >= 2 || (parts.length === 1 && (summary !== null || truncatedMoreCount !== null))
    ? parts
    : [];

  return { raw: text, summary, items, truncatedMoreCount };
}

/** True when a finding's currentValue is long, multi-item, or truncated and benefits from the side drawer. */
export function shouldOfferDetailDrawer(raw: string | null | undefined): boolean {
  const text = (raw ?? "").trim();
  if (!text) return false;
  if (text.length > 90) return true;
  const parsed = parseFindingCurrentValue(text);
  return parsed.truncatedMoreCount !== null || parsed.items.length >= 3;
}

/** Returns a live tenant picker kind that can expand a truncated finding directly from the tenant. */
export function livePickerForFindingCheck(checkId: string): RemediationInputPicker | null {
  const base = registryCheckOf(checkId).toUpperCase();
  if (base === "EXO-SHAREDMBX-001") return "shared-mailbox-upn";
  if (base === "EXO-AUDIT-003" || base === "EXO-HIDDEN-001" || base === "EXO-AUTH-002") return "mailbox-upn";
  if (base.startsWith("ENTRA-ADMIN-") || base.startsWith("ENTRA-USER-") || base.startsWith("ENTRA-MFA-")) return "user-upn";
  if (base.startsWith("SPO-")) return "site-url";
  return null;
}

export interface CisFindingDetailDrawerProps {
  readonly recommendationId: string;
  readonly recommendationTitle: string;
  readonly finding: CisFinding;
  readonly baselineFinding?: CisFinding | null;
  readonly allFindings?: readonly CisFinding[];
  readonly beforeFindings?: readonly CisFinding[];
  readonly runs?: readonly CisRunRef[];
  readonly decision?: CisDecisionRecord | null;
  readonly canLoadLive: boolean;
  readonly directories: DirectoryMap;
  readonly onEnsureDirectory: (picker: RemediationInputPicker) => void;
  readonly onRetryDirectory: (picker: RemediationInputPicker) => void;
  readonly onClose: () => void;
}

function formatUtcTimestamp(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const trimmed = iso.trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return trimmed;
  return `${new Date(parsed).toISOString().slice(0, 19).replace("T", " ")} UTC`;
}

function formatRawEvidence(raw: unknown): string {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
      try {
        return JSON.stringify(JSON.parse(trimmed), null, 2);
      } catch {
        return raw;
      }
    }
    return raw;
  }
  try {
    return JSON.stringify(raw, null, 2);
  } catch {
    return String(raw);
  }
}

function buildEvidenceSummaryText(input: {
  recommendationId: string;
  recommendationTitle: string;
  finding: CisFinding;
  collectedAt: string | null;
  baselineFinding: CisFinding | null;
  decision: CisDecisionRecord | null;
}): string {
  const { recommendationId, recommendationTitle, finding, collectedAt, baselineFinding, decision } = input;
  const lines: string[] = [
    `CIS ${recommendationId} — ${recommendationTitle}`,
    `Check: ${finding.checkId}${finding.setting ? ` (${finding.setting})` : ""}`,
    `Status: ${finding.status}`,
  ];
  if (collectedAt) lines.push(`Collected: ${collectedAt}`);
  if (finding.runId) lines.push(`Assessment Run: ${finding.runId}`);
  if (finding.collector) lines.push(`Collector: ${finding.collector}${finding.evidence?.section ? ` (${finding.evidence.section})` : ""}`);
  if (finding.evidence?.source) lines.push(`API / Cmdlet Source: ${finding.evidence.source}`);
  if (finding.evidence?.collectionMethod) lines.push(`Collection Method: ${finding.evidence.collectionMethod}`);
  if (finding.evidence?.permissionRequired) lines.push(`Permission Used: ${finding.evidence.permissionRequired}`);
  if (finding.currentValue) lines.push(`Observed Value: ${finding.currentValue}`);
  if (finding.recommendedValue) lines.push(`Recommended Target: ${finding.recommendedValue}`);
  if (baselineFinding) {
    lines.push(`Baseline (${baselineFinding.status}): ${baselineFinding.currentValue ?? "—"}`);
  }
  if (decision) {
    lines.push(`Manual Decision: ${CIS_DECISION_LABELS[decision.decision]} (by ${decision.updatedBy} on ${decision.updatedAt.slice(0, 10)})`);
    if (decision.justification) lines.push(`Justification: ${decision.justification}`);
    if (decision.evidence.length > 0) lines.push(`Manual Proof: ${decision.evidence.join("; ")}`);
  }
  return lines.join("\n");
}

const backdropStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "var(--overlay, rgba(0, 0, 0, 0.45))",
  zIndex: 60,
  display: "flex",
  justifyContent: "flex-end",
};

const drawerStyle: CSSProperties = {
  width: "min(580px, 100vw)",
  height: "100vh",
  background: "var(--bg-elev)",
  borderLeft: "1px solid var(--border)",
  boxShadow: "var(--shadow-card)",
  color: "var(--text)",
  fontFamily: "var(--font-sans, system-ui, sans-serif)",
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
};

const headerStyle: CSSProperties = {
  padding: "16px 20px",
  borderBottom: "1px solid var(--border)",
  display: "flex",
  justifyContent: "space-between",
  alignItems: "flex-start",
  gap: "12px",
};

const bodyStyle: CSSProperties = {
  padding: "16px 20px",
  overflowY: "auto",
  flex: "1 1 auto",
  display: "flex",
  flexDirection: "column",
  gap: "16px",
};

const sectionTitleStyle: CSSProperties = {
  fontSize: "11px",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: "var(--text-soft)",
  margin: "0 0 6px",
};

const buttonStyle: CSSProperties = {
  font: "inherit",
  fontSize: "12px",
  fontWeight: 600,
  padding: "5px 10px",
  borderRadius: "6px",
  border: "1px solid var(--border)",
  background: "var(--surface)",
  color: "var(--text)",
  cursor: "pointer",
};

const inputStyle: CSSProperties = {
  font: "inherit",
  fontSize: "13px",
  padding: "6px 10px",
  borderRadius: "6px",
  border: "1px solid var(--border)",
  background: "var(--surface)",
  color: "var(--text)",
  width: "100%",
  boxSizing: "border-box",
};

const listBoxStyle: CSSProperties = {
  border: "1px solid var(--border)",
  borderRadius: "6px",
  background: "var(--surface)",
  maxHeight: "320px",
  overflowY: "auto",
};

const listRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  gap: "10px",
  padding: "7px 10px",
  borderBottom: "1px solid var(--border)",
  fontSize: "13px",
};

const codeWrapStyle: CSSProperties = {
  background: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  padding: "10px 12px",
  fontSize: "13px",
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
};

const LIVE_PICKER_LABEL: Readonly<Record<RemediationInputPicker, string>> = {
  group: "Entra groups",
  user: "Entra users",
  "user-upn": "Entra users",
  "shared-mailbox-upn": "shared mailboxes",
  "mailbox-upn": "mailboxes",
  "group-mail": "Entra groups",
  "site-url": "SharePoint sites",
  domain: "tenant domains",
  "sensitive-info-type": "sensitive information types",
};

const metaGridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(120px, 145px) 1fr",
  gap: "6px 12px",
  padding: "10px 12px",
  borderRadius: "6px",
  border: "1px solid var(--border)",
  background: "var(--surface)",
  fontSize: "12px",
};

const metaLabelStyle: CSSProperties = {
  color: "var(--text-soft)",
  fontWeight: 600,
};

const metaValueStyle: CSSProperties = {
  color: "var(--text)",
  wordBreak: "break-word",
};

const rawPreStyle: CSSProperties = {
  margin: 0,
  background: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  padding: "10px 12px",
  fontSize: "12px",
  fontFamily: "var(--font-mono, monospace)",
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
  maxHeight: "280px",
  overflowY: "auto",
};

export function CisFindingDetailDrawer({
  recommendationId,
  recommendationTitle,
  finding,
  baselineFinding,
  allFindings,
  beforeFindings,
  runs,
  decision = null,
  canLoadLive,
  directories,
  onEnsureDirectory,
  onRetryDirectory,
  onClose,
}: CisFindingDetailDrawerProps): ReactElement {
  const [selectedCheckKey, setSelectedCheckKey] = useState(`${finding.runId}:${finding.checkId}`);
  const [search, setSearch] = useState("");
  const [liveSearch, setLiveSearch] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [showLive, setShowLive] = useState(false);

  useEffect(() => {
    setSelectedCheckKey(`${finding.runId}:${finding.checkId}`);
    setSearch("");
    setLiveSearch("");
    setShowLive(false);
  }, [finding.runId, finding.checkId]);

  const findingsList = useMemo(
    () => (allFindings && allFindings.length > 0 ? allFindings : [finding]),
    [allFindings, finding],
  );

  const activeFinding = useMemo(
    () => findingsList.find((item) => `${item.runId}:${item.checkId}` === selectedCheckKey) ?? finding,
    [findingsList, selectedCheckKey, finding],
  );

  const activeBaseline = useMemo(() => {
    if (activeFinding.checkId === finding.checkId && baselineFinding !== undefined) {
      return baselineFinding;
    }
    const list = beforeFindings ?? [];
    return (
      list.find((bf) => bf.checkId === activeFinding.checkId) ??
      list.find((bf) => registryCheckOf(bf.checkId) === registryCheckOf(activeFinding.checkId)) ??
      null
    );
  }, [activeFinding, finding.checkId, baselineFinding, beforeFindings]);

  const runById = useMemo(() => new Map((runs ?? []).map((r) => [r.id, r])), [runs]);
  const activeRun = runById.get(activeFinding.runId) ?? null;
  const baselineRun = activeBaseline ? (runById.get(activeBaseline.runId) ?? null) : null;
  const collectedAtIso = activeFinding.evidence?.timestamp ?? activeFinding.collectedAt ?? activeRun?.finishedAt ?? null;
  const collectedAtLabel = formatUtcTimestamp(collectedAtIso);
  const baselineCollectedLabel = formatUtcTimestamp(
    activeBaseline?.evidence?.timestamp ?? activeBaseline?.collectedAt ?? baselineRun?.finishedAt ?? null,
  );
  const remediatedFromBaseline =
    activeBaseline !== null &&
    activeBaseline.status.toLowerCase() !== "pass" &&
    activeFinding.status.toLowerCase() === "pass";

  const parsed = useMemo(() => parseFindingCurrentValue(activeFinding.currentValue), [activeFinding.currentValue]);
  const livePicker = useMemo(() => livePickerForFindingCheck(activeFinding.checkId), [activeFinding.checkId]);
  const liveDir = livePicker ? (directories[livePicker] ?? EMPTY_DIR) : EMPTY_DIR;
  const formattedRaw = useMemo(
    () => (activeFinding.evidence?.raw !== undefined && activeFinding.evidence?.raw !== null ? formatRawEvidence(activeFinding.evidence.raw) : null),
    [activeFinding.evidence?.raw],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return parsed.items;
    return parsed.items.filter((item) => item.toLowerCase().includes(q));
  }, [parsed.items, search]);

  const filteredLive = useMemo(() => {
    const items = liveDir.items ?? [];
    const q = liveSearch.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        (item.sublabel?.toLowerCase().includes(q) ?? false),
    );
  }, [liveDir.items, liveSearch]);

  const copyText = async (text: string, label: string): Promise<void> => {
    try {
      await navigator.clipboard?.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setCopied("Copy unavailable");
      setTimeout(() => setCopied(null), 2000);
    }
  };

  const handleLoadLive = (): void => {
    if (!livePicker) return;
    setShowLive(true);
    onEnsureDirectory(livePicker);
  };

  const handleDownloadJson = (): void => {
    const payload = {
      recommendationId,
      recommendationTitle,
      checkId: activeFinding.checkId,
      setting: activeFinding.setting,
      status: activeFinding.status,
      collectedAt: collectedAtIso,
      runId: activeFinding.runId,
      collector: activeFinding.collector ?? null,
      category: activeFinding.category ?? null,
      currentValue: activeFinding.currentValue,
      recommendedValue: activeFinding.recommendedValue ?? null,
      evidence: activeFinding.evidence ?? null,
      baseline: activeBaseline
        ? {
            runId: activeBaseline.runId,
            collectedAt: activeBaseline.evidence?.timestamp ?? activeBaseline.collectedAt ?? baselineRun?.finishedAt ?? null,
            status: activeBaseline.status,
            currentValue: activeBaseline.currentValue,
          }
        : null,
      decision: decision ?? null,
    };
    const blob = new Blob([`${JSON.stringify(payload, null, 2)}\n`], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `evidence-CIS-${recommendationId}-${activeFinding.checkId}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      style={backdropStyle}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      data-testid="cis-finding-drawer-backdrop"
    >
      <aside
        style={drawerStyle}
        role="dialog"
        aria-modal="true"
        aria-label={`Control evidence for ${activeFinding.checkId}`}
        data-testid="cis-finding-drawer"
      >
        <div style={headerStyle}>
          <div style={{ display: "flex", flexDirection: "column", gap: "4px", minWidth: 0 }}>
            <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
              <code style={{ fontFamily: "var(--font-mono, monospace)", fontWeight: 700, fontSize: "13px" }}>
                {activeFinding.checkId}
              </code>
              <span
                style={{
                  fontSize: "11px",
                  fontWeight: 600,
                  padding: "2px 8px",
                  borderRadius: "999px",
                  border: "1px solid var(--border)",
                  background: "var(--surface)",
                }}
              >
                {activeFinding.status}
              </span>
              {remediatedFromBaseline && activeBaseline && (
                <span
                  style={{
                    fontSize: "11px",
                    fontWeight: 600,
                    padding: "2px 8px",
                    borderRadius: "999px",
                    border: "1px solid var(--success, var(--border))",
                    background: "var(--success-soft, var(--surface))",
                    color: "var(--success-text, var(--text))",
                  }}
                >
                  Remediated from {activeBaseline.status}
                </span>
              )}
              <span style={{ fontSize: "12px", color: "var(--text-soft)" }}>CIS {recommendationId}</span>
            </div>
            <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 700 }}>
              {activeFinding.setting || recommendationTitle}
            </h2>
            <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap", marginTop: "4px" }}>
              <button
                type="button"
                style={buttonStyle}
                onClick={() =>
                  void copyText(
                    buildEvidenceSummaryText({
                      recommendationId,
                      recommendationTitle,
                      finding: activeFinding,
                      collectedAt: collectedAtLabel,
                      baselineFinding: activeBaseline,
                      decision,
                    }),
                    "Copied evidence summary",
                  )
                }
                data-testid="cis-finding-drawer-copy-summary"
              >
                Copy evidence summary
              </button>
              <button
                type="button"
                style={buttonStyle}
                onClick={handleDownloadJson}
                data-testid="cis-finding-drawer-download-json"
              >
                Download JSON
              </button>
              {copied && <span style={{ fontSize: "11px", color: "var(--text-soft)" }}>{copied}</span>}
            </div>
          </div>
          <button
            type="button"
            style={buttonStyle}
            onClick={onClose}
            aria-label="Close detail drawer"
            data-testid="cis-finding-drawer-close"
          >
            Close ×
          </button>
        </div>

        <div style={bodyStyle}>
          {findingsList.length > 1 && (
            <section>
              <h3 style={sectionTitleStyle}>Mapped checks ({findingsList.length})</h3>
              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }} data-testid="cis-finding-drawer-check-tabs">
                {findingsList.map((item) => {
                  const key = `${item.runId}:${item.checkId}`;
                  const isActive = key === `${activeFinding.runId}:${activeFinding.checkId}`;
                  return (
                    <button
                      key={key}
                      type="button"
                      style={{
                        ...buttonStyle,
                        fontFamily: "var(--font-mono, monospace)",
                        fontSize: "11px",
                        ...(isActive
                          ? { background: "var(--accent)", color: "var(--accent-contrast, #fff)", border: "1px solid var(--accent)" }
                          : {}),
                      }}
                      onClick={() => {
                        setSelectedCheckKey(key);
                        setSearch("");
                        setLiveSearch("");
                        setShowLive(false);
                      }}
                    >
                      {item.checkId} ({item.status})
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <section data-testid="cis-finding-drawer-provenance">
            <h3 style={sectionTitleStyle}>Audit provenance</h3>
            <div style={metaGridStyle}>
              <span style={metaLabelStyle}>Collected</span>
              <span style={metaValueStyle}>{collectedAtLabel ?? "Unknown"}</span>

              <span style={metaLabelStyle}>Assessment run</span>
              <span style={{ ...metaValueStyle, fontFamily: "var(--font-mono, monospace)" }}>{activeFinding.runId}</span>

              {(activeFinding.collector || activeFinding.evidence?.section) && (
                <>
                  <span style={metaLabelStyle}>Collector / section</span>
                  <span style={metaValueStyle}>
                    {[activeFinding.collector, activeFinding.evidence?.section].filter(Boolean).join(" · ")}
                  </span>
                </>
              )}

              {activeFinding.evidence?.source && (
                <>
                  <span style={metaLabelStyle}>API / cmdlet source</span>
                  <span style={{ ...metaValueStyle, fontFamily: "var(--font-mono, monospace)" }}>
                    {activeFinding.evidence.source}
                  </span>
                </>
              )}

              {activeFinding.evidence?.collectionMethod && (
                <>
                  <span style={metaLabelStyle}>Collection method</span>
                  <span style={metaValueStyle}>
                    {activeFinding.evidence.collectionMethod}
                    {typeof activeFinding.evidence.confidence === "number"
                      ? ` (confidence ${Math.round(activeFinding.evidence.confidence * 100)}%)`
                      : ""}
                  </span>
                </>
              )}

              {activeFinding.evidence?.permissionRequired && (
                <>
                  <span style={metaLabelStyle}>Permission used</span>
                  <span style={{ ...metaValueStyle, fontFamily: "var(--font-mono, monospace)" }}>
                    {activeFinding.evidence.permissionRequired}
                  </span>
                </>
              )}

              {activeFinding.evidence?.sourceFile && (
                <>
                  <span style={metaLabelStyle}>Collector artifact</span>
                  <span style={{ ...metaValueStyle, fontFamily: "var(--font-mono, monospace)" }}>
                    {activeFinding.evidence.sourceFile}
                  </span>
                </>
              )}

              {activeFinding.evidence?.limitations && (
                <>
                  <span style={metaLabelStyle}>Limitations</span>
                  <span style={metaValueStyle}>{activeFinding.evidence.limitations}</span>
                </>
              )}
            </div>
          </section>

          <section>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", marginBottom: "6px", flexWrap: "wrap" }}>
              <h3 style={{ ...sectionTitleStyle, margin: 0 }}>
                Observed value{parsed.items.length > 0 ? ` (${parsed.items.length} shown)` : ""}
              </h3>
              <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                <button
                  type="button"
                  style={buttonStyle}
                  onClick={() =>
                    void copyText(
                      parsed.items.length > 0 ? parsed.items.join("\n") : parsed.raw,
                      parsed.items.length > 0 ? `Copied ${parsed.items.length} items` : "Copied",
                    )
                  }
                >
                  Copy {parsed.items.length > 0 ? "list" : "value"}
                </button>
              </div>
            </div>

            {parsed.summary && (
              <p style={{ margin: "0 0 8px", fontSize: "13px", fontWeight: 600 }}>{parsed.summary}</p>
            )}

            {parsed.items.length > 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                {parsed.items.length >= 5 && (
                  <input
                    type="search"
                    style={inputStyle}
                    placeholder="Filter captured values…"
                    aria-label="Filter captured values"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                  />
                )}
                <div style={listBoxStyle} data-testid="cis-finding-drawer-items">
                  {filteredItems.length === 0 ? (
                    <div style={{ padding: "10px", fontSize: "12px", color: "var(--text-soft)" }}>
                      No items match "{search}".
                    </div>
                  ) : (
                    filteredItems.map((item, idx) => (
                      <div
                        key={`${idx}-${item}`}
                        style={{
                          ...listRowStyle,
                          ...(idx === filteredItems.length - 1 ? { borderBottom: "none" } : {}),
                        }}
                      >
                        <span style={{ fontSize: "11px", color: "var(--text-soft)", minWidth: "24px", fontVariantNumeric: "tabular-nums" }}>
                          {idx + 1}.
                        </span>
                        <span style={{ fontFamily: "var(--font-mono, monospace)", fontSize: "12px", wordBreak: "break-all" }}>
                          {item}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : (
              <div style={codeWrapStyle}>{parsed.raw || "—"}</div>
            )}

            {parsed.truncatedMoreCount !== null && (
              <div
                style={{
                  marginTop: "10px",
                  padding: "10px 12px",
                  borderRadius: "6px",
                  border: "1px solid var(--warn, var(--border))",
                  background: "var(--warn-soft, var(--surface))",
                  color: "var(--warn-text, var(--text))",
                  fontSize: "12px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "8px",
                }}
                data-testid="cis-finding-drawer-truncated"
              >
                <div>
                  <strong>Assessment output truncated (+{parsed.truncatedMoreCount} more not saved in this snapshot).</strong>{" "}
                  Re-assessing this section will capture the full list, or you can inspect all live tenant{" "}
                  {livePicker ? LIVE_PICKER_LABEL[livePicker] : "objects"} below right now.
                </div>
                {canLoadLive && livePicker && !showLive && liveDir.items === null && (
                  <div>
                    <button
                      type="button"
                      style={buttonStyle}
                      onClick={handleLoadLive}
                      data-testid="cis-finding-drawer-load-live"
                    >
                      Load all live {LIVE_PICKER_LABEL[livePicker]} from tenant
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>

          {canLoadLive && livePicker && (showLive || liveDir.items !== null || liveDir.loading) && (
            <section data-testid="cis-finding-drawer-live">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", marginBottom: "6px", flexWrap: "wrap" }}>
                <h3 style={{ ...sectionTitleStyle, margin: 0 }}>
                  Live tenant {LIVE_PICKER_LABEL[livePicker]}
                  {liveDir.items ? ` (${liveDir.items.length})` : ""}
                </h3>
                {liveDir.items && liveDir.items.length > 0 && (
                  <button
                    type="button"
                    style={buttonStyle}
                    onClick={() =>
                      void copyText(
                        liveDir.items!.map((item) => item.id).join("\n"),
                        `Copied ${liveDir.items!.length} live items`,
                      )
                    }
                  >
                    Copy all live
                  </button>
                )}
              </div>

              {liveDir.loading && (
                <p style={{ margin: 0, fontSize: "13px", color: "var(--text-soft)" }}>
                  Loading live {LIVE_PICKER_LABEL[livePicker]} from tenant…
                </p>
              )}

              {liveDir.error && (
                <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", fontSize: "12px" }}>
                  <span style={{ color: "var(--danger-text, var(--text))" }}>{liveDir.error}</span>
                  <button type="button" style={buttonStyle} onClick={() => onRetryDirectory(livePicker)}>
                    Retry
                  </button>
                </div>
              )}

              {liveDir.items && liveDir.items.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  <input
                    type="search"
                    style={inputStyle}
                    placeholder={`Search live ${LIVE_PICKER_LABEL[livePicker]}…`}
                    aria-label={`Search live ${LIVE_PICKER_LABEL[livePicker]}`}
                    value={liveSearch}
                    onChange={(event) => setLiveSearch(event.target.value)}
                  />
                  <div style={listBoxStyle}>
                    {filteredLive.length === 0 ? (
                      <div style={{ padding: "10px", fontSize: "12px", color: "var(--text-soft)" }}>
                        No live items match "{liveSearch}".
                      </div>
                    ) : (
                      filteredLive.map((item, idx) => (
                        <div
                          key={item.id}
                          style={{
                            ...listRowStyle,
                            flexDirection: "column",
                            gap: "2px",
                            ...(idx === filteredLive.length - 1 ? { borderBottom: "none" } : {}),
                          }}
                        >
                          <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                            <strong>{item.label}</strong>
                            {item.badge && (
                              <span
                                style={{
                                  fontSize: "11px",
                                  padding: "1px 6px",
                                  borderRadius: "999px",
                                  border: "1px solid var(--border)",
                                  color: "var(--text-soft)",
                                }}
                              >
                                {item.badge}
                              </span>
                            )}
                          </div>
                          {item.id.toLowerCase() !== item.label.toLowerCase() && (
                            <code style={{ fontFamily: "var(--font-mono, monospace)", fontSize: "12px", color: "var(--text-soft)", wordBreak: "break-all" }}>
                              {item.id}
                            </code>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {liveDir.items && liveDir.items.length === 0 && (
                <p style={{ margin: 0, fontSize: "13px", color: "var(--text-soft)" }}>
                  No live {LIVE_PICKER_LABEL[livePicker]} were returned for this tenant.
                </p>
              )}
            </section>
          )}

          {activeFinding.evidence?.observedValue && activeFinding.evidence.observedValue !== activeFinding.currentValue && (
            <section>
              <h3 style={sectionTitleStyle}>Raw observed value</h3>
              <div style={{ ...codeWrapStyle, fontFamily: "var(--font-mono, monospace)", fontSize: "12px" }}>
                {activeFinding.evidence.observedValue}
              </div>
            </section>
          )}

          {(activeFinding.recommendedValue || activeFinding.evidence?.expectedValue) && (
            <section>
              <h3 style={sectionTitleStyle}>Recommended target</h3>
              <div style={codeWrapStyle}>
                {activeFinding.recommendedValue || activeFinding.evidence?.expectedValue}
              </div>
              {activeFinding.evidence?.expectedValue &&
                activeFinding.recommendedValue &&
                activeFinding.evidence.expectedValue !== activeFinding.recommendedValue && (
                  <div style={{ marginTop: "4px", fontSize: "12px", color: "var(--text-soft)" }}>
                    Expected machine value: <code>{activeFinding.evidence.expectedValue}</code>
                  </div>
                )}
            </section>
          )}

          {activeBaseline && (
            <section data-testid="cis-finding-drawer-baseline">
              <h3 style={sectionTitleStyle}>
                Baseline comparison ({activeBaseline.status}
                {baselineCollectedLabel ? ` · ${baselineCollectedLabel}` : ""})
              </h3>
              <div style={codeWrapStyle}>
                {activeBaseline.currentValue && activeBaseline.currentValue !== activeFinding.currentValue
                  ? activeBaseline.currentValue
                  : `${activeBaseline.currentValue || "—"} (unchanged since baseline)`}
              </div>
            </section>
          )}

          {formattedRaw && (
            <section data-testid="cis-finding-drawer-raw-evidence">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", marginBottom: "6px" }}>
                <h3 style={{ ...sectionTitleStyle, margin: 0 }}>Captured tenant evidence snapshot</h3>
                <button
                  type="button"
                  style={buttonStyle}
                  onClick={() => void copyText(formattedRaw, "Copied raw JSON")}
                >
                  Copy JSON
                </button>
              </div>
              <pre style={rawPreStyle}>{formattedRaw}</pre>
            </section>
          )}

          {decision && (
            <section data-testid="cis-finding-drawer-decision">
              <h3 style={sectionTitleStyle}>Manual decision &amp; proof</h3>
              <div style={metaGridStyle}>
                <span style={metaLabelStyle}>Decision</span>
                <span style={metaValueStyle}>{CIS_DECISION_LABELS[decision.decision]}</span>
                <span style={metaLabelStyle}>Recorded by</span>
                <span style={metaValueStyle}>
                  {decision.updatedBy} ({formatUtcTimestamp(decision.updatedAt) ?? decision.updatedAt})
                </span>
                {decision.justification && (
                  <>
                    <span style={metaLabelStyle}>Justification</span>
                    <span style={metaValueStyle}>{decision.justification}</span>
                  </>
                )}
                {decision.evidence.length > 0 && (
                  <>
                    <span style={metaLabelStyle}>Evidence refs</span>
                    <span style={metaValueStyle}>{decision.evidence.join("; ")}</span>
                  </>
                )}
                {decision.owner && (
                  <>
                    <span style={metaLabelStyle}>Owner</span>
                    <span style={metaValueStyle}>{decision.owner}</span>
                  </>
                )}
              </div>
            </section>
          )}
        </div>
      </aside>
    </div>
  );
}
