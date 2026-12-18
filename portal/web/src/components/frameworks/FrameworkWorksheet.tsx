"use client";

import React, { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactElement } from "react";
import Link from "next/link";
import {
  cisCollectorToRunSection,
  type CisCheckContext,
} from "@m365-assess/contracts/cis";
import {
  ENVIRONMENT_SURFACE_LABELS,
  type EnvironmentSurface,
} from "@m365-assess/contracts/environment-profile";
import {
  FRAMEWORK_CONTROL_DECISIONS,
  FRAMEWORK_DECISION_LABELS,
  frameworkDecisionNeedsJustification,
  type ControlCollectionMode,
  type FrameworkControlCheck,
  type FrameworkControlDecision,
  type FrameworkControlItem,
  type FrameworkEffectiveStatus,
  type FrameworkWorksheetView,
} from "@m365-assess/contracts/frameworks";
import {
  bulkSaveFrameworkDecisions,
  deleteFrameworkControlDecision,
  fetchFrameworkWorksheet,
  saveFrameworkControlDecision,
} from "../../lib/frameworksApi";
import { registryCheckOf, type Fetcher, type RemediationActionItem } from "../../lib/remediationApi";
import { dedicatedRouteHref, useScopeM365Tenant } from "../../lib/scopeTenants";
import { EnvironmentProfileChip } from "../EnvironmentProfileChip";
import { FindingDetailDrawer } from "../compliance-worksheet/FindingDetailDrawer";
import { InlineRemediationPanel } from "../compliance-worksheet/InlineRemediationPanel";
import { M365TenantPicker } from "../compliance-worksheet/M365TenantPicker";
import { PendingReassessBanner } from "../compliance-worksheet/PendingReassessBanner";
import type { WorksheetFinding, WorksheetRemediationItem } from "../compliance-worksheet/types";
import { useWorksheetRemediation } from "../compliance-worksheet/useWorksheetRemediation";
import { ApplyActionDialog } from "../remediation/ApplyActionDialog";

export interface FrameworkWorksheetProps {
  readonly tenantId: string;
  readonly frameworkId: string;
  readonly canPlan?: boolean;
  readonly canApply?: boolean;
  readonly canCreateRun?: boolean;
  readonly enableRemediation?: boolean;
  readonly fetcher?: Fetcher;
}

const VENDOR_DISPLAY: Readonly<Record<string, string>> = Object.freeze({
  "sonicwall-fips": "SonicWall (FIPS mode)",
  sonicwall: "SonicWall",
  fortigate: "Fortinet FortiGate",
  cisco: "Cisco / Meraki",
  unifi: "Ubiquiti UniFi",
  aruba: "HP Aruba",
  dell: "Dell Networking",
  vmware: "VMware (vSphere / vSAN)",
  "hyper-v": "Microsoft Hyper-V",
  intune: "Microsoft Intune",
  windows: "Windows",
  macos: "macOS",
  "windows-server": "Windows Server",
  "windows-server-stig": "Windows Server (DoD STIG)",
  linux: "Linux Server",
  "linux-stig": "Linux Server (DoD STIG)",
  documentation: "Governance / Docs",
});

const STATUS_LABELS: Readonly<Record<FrameworkEffectiveStatus, string>> = Object.freeze({
  "in-place": "In place",
  inherited: "Inherited",
  failed: "Open / Failed",
  partial: "Partial",
  "needs-decision": "Needs decision",
  "accepted-risk": "Accepted risk",
  "not-applicable": "Not applicable",
  "not-licensed": "Not licensed",
  "not-assessed": "Not assessed",
});

function statusBadgeStyle(status: FrameworkEffectiveStatus): CSSProperties {
  const base: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    padding: "2px 9px",
    borderRadius: "999px",
    fontSize: "11.5px",
    fontWeight: 600,
    whiteSpace: "nowrap",
  };
  switch (status) {
    case "in-place":
      return {
        ...base,
        background: "var(--success-soft)",
        color: "var(--success-text)",
        border: "1px solid var(--success)",
      };
    case "inherited":
      return {
        ...base,
        background: "var(--accent-soft, rgba(37, 99, 235, 0.14))",
        color: "var(--accent-text, var(--accent))",
        border: "1px solid var(--accent)",
      };
    case "failed":
      return {
        ...base,
        background: "var(--danger-soft)",
        color: "var(--danger-text)",
        border: "1px solid var(--danger)",
      };
    case "partial":
    case "needs-decision":
    case "accepted-risk":
      return {
        ...base,
        background: "var(--warn-soft, rgba(217, 119, 6, 0.14))",
        color: "var(--warn-text, #b45309)",
        border: "1px solid var(--warn, #d97706)",
      };
    default:
      return {
        ...base,
        background: "var(--surface, var(--bg))",
        color: "var(--text-soft)",
        border: "1px solid var(--border)",
      };
  }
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

const pillBtn = (active: boolean): CSSProperties => ({
  padding: "5px 11px",
  borderRadius: "999px",
  border: `1px solid ${active ? "var(--accent)" : "var(--border)"}`,
  background: active ? "var(--accent-soft, rgba(37, 99, 235, 0.14))" : "var(--bg-elev)",
  color: active ? "var(--accent-text, var(--accent))" : "var(--text-soft)",
  fontSize: "12px",
  fontWeight: 600,
  cursor: "pointer",
});

function frameworkMetaFieldConfig(frameworkId: string): { key: string; label: string; placeholder: string } | null {
  if (frameworkId === "hipaa") {
    return {
      key: "hipaaAddressableRationale",
      label: "HIPAA Addressable Rationale / Equivalent Measure",
      placeholder: "Document why this implementation is reasonable and appropriate or describe equivalent safeguards...",
    };
  }
  if (frameworkId === "pci-dss") {
    return {
      key: "compensatingControlRef",
      label: "PCI DSS Compensating Control Reference",
      placeholder: "Compensating control worksheet ID or validation summary (if applicable)...",
    };
  }
  if (frameworkId === "iso-27001" || frameworkId === "iso-27002") {
    return {
      key: "soaRationale",
      label: "Statement of Applicability (SoA) Rationale",
      placeholder: "Record inclusion/exclusion justification for the ISO 27001 Statement of Applicability...",
    };
  }
  return null;
}

function toWorksheetFindings(checks: readonly FrameworkControlCheck[]): WorksheetFinding[] {
  const out: WorksheetFinding[] = [];
  for (const ck of checks) {
    if (!ck.finding) continue;
    out.push({
      checkId: ck.finding.checkId,
      status: ck.finding.status,
      setting: ck.finding.setting,
      controlName: ck.name,
      currentValue: ck.finding.currentValue,
      recommendedValue: ck.finding.recommendedValue,
      collector: ck.finding.collector ?? ck.collector,
      severity: ck.finding.severity ?? ck.severity,
      category: ck.finding.category,
      remediationMode: ck.finding.remediationMode,
      runId: ck.finding.runId,
      collectedAt: ck.finding.collectedAt,
      evidence: ck.finding.evidence,
    });
  }
  return out;
}

function sectionsForControl(
  item: FrameworkControlItem,
  checkContexts: Readonly<Record<string, CisCheckContext>>,
): string[] {
  const out = new Set<string>();
  for (const ck of item.checks) {
    const collector = ck.finding?.collector ?? checkContexts[ck.checkId]?.collector ?? ck.collector;
    const sec = cisCollectorToRunSection(collector);
    if (sec) out.add(sec);
  }
  return [...out].sort();
}

interface DecisionDraft {
  decision: FrameworkControlDecision;
  justification: string;
  evidenceText: string;
  owner: string;
  reviewDate: string;
  inheritedProvider: string;
  crmReference: string;
  metaNote: string;
}

function draftFromItem(item: FrameworkControlItem, metaKey: string | null): DecisionDraft {
  const d = item.decision;
  return {
    decision: d?.decision ?? "implemented",
    justification: d?.justification ?? "",
    evidenceText: (d?.evidence ?? []).join("\n"),
    owner: d?.owner ?? "",
    reviewDate: d?.reviewDate ?? "",
    inheritedProvider: d?.inheritedProvider ?? "",
    crmReference: d?.crmReference ?? "",
    metaNote: metaKey && d?.metadata && typeof d.metadata[metaKey] === "string" ? String(d.metadata[metaKey]) : "",
  };
}

export function FrameworkWorksheet({
  tenantId,
  frameworkId,
  canPlan = false,
  canApply = false,
  canCreateRun = false,
  enableRemediation = true,
  fetcher,
}: FrameworkWorksheetProps): ReactElement {
  const [view, setView] = useState<FrameworkWorksheetView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  // Filters
  const [profileFilter, setProfileFilter] = useState<string>("all");
  const [surfaceFilter, setSurfaceFilter] = useState<string>("all");
  const [modeFilter, setModeFilter] = useState<"all" | ControlCollectionMode>("all");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "open" | "in-place" | "inherited" | "needs-decision" | "auto-na" | "auto-fixable" | "needs-inputs"
  >("all");
  const [groupFilter, setGroupFilter] = useState<string>("all");
  const [search, setSearch] = useState<string>("");

  // Expand, walkthrough, bulk selection, drawer
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [walkthroughMode, setWalkthroughMode] = useState(false);
  const [walkthroughIdx, setWalkthroughIdx] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkDecision, setBulkDecision] = useState<FrameworkControlDecision>("implemented");
  const [bulkJustification, setBulkJustification] = useState("");
  const [bulkInheritedProvider, setBulkInheritedProvider] = useState("");
  const [bulkCrmReference, setBulkCrmReference] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [savingControlId, setSavingControlId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, DecisionDraft>>({});
  const [drawerState, setDrawerState] = useState<{
    item: FrameworkControlItem;
    finding: WorksheetFinding;
  } | null>(null);

  const metaField = useMemo(() => frameworkMetaFieldConfig(frameworkId), [frameworkId]);
  // `tenantId` is the compliance scope (often a Client ID). Remediation plans, re-assess
  // runs and tenant-only links need a real M365 tenant of that scope (T-0998).
  const m365 = useScopeM365Tenant(tenantId, { frameworkId, fetcher });
  const m365TenantId = m365.tenantId;

  const loadWorksheet = useCallback(async (): Promise<FrameworkWorksheetView | null> => {
    setError(null);
    try {
      const data = await fetchFrameworkWorksheet(tenantId, frameworkId, fetcher);
      setView(data);
      return data;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setLoading(false);
    }
  }, [tenantId, frameworkId, fetcher]);

  useEffect(() => {
    setLoading(true);
    setProfileFilter("all");
    setSurfaceFilter("all");
    setModeFilter("all");
    setStatusFilter("all");
    setGroupFilter("all");
    setSelectedIds(new Set());
    void loadWorksheet();
  }, [loadWorksheet]);

  const remediation = useWorksheetRemediation<FrameworkWorksheetView>({
    tenantId: m365TenantId,
    enabled: enableRemediation && Boolean(view) && Boolean(m365TenantId),
    canPlan,
    canApply,
    canCreateRun,
    latestRunId: view?.latestRun?.id ?? null,
    fetcher,
    onReloadWorksheet: loadWorksheet,
    resolveAffectedControls: (checkId) => {
      if (!view) return [];
      const base = registryCheckOf(checkId).toUpperCase();
      return view.items
        .filter((it) => it.checkIds.some((id) => registryCheckOf(id).toUpperCase() === base))
        .map((it) => ({
          controlId: it.id,
          assessmentSections: sectionsForControl(it, view.checkContexts),
        }));
    },
    resolvePostReassessOutcome: (tracked, updatedView) => {
      const match = updatedView.items.find((it) => it.id === tracked.controlId);
      if (!match) return null;
      const passed = match.effectiveStatus === "in-place" || match.outcome === "pass";
      return {
        passed,
        summaryText: passed
          ? `${match.id} verified in place after re-assessment.`
          : `${match.id} is still ${STATUS_LABELS[match.effectiveStatus]}.`,
      };
    },
  });

  const filteredItems = useMemo<readonly FrameworkControlItem[]>(() => {
    if (!view) return [];
    const q = search.trim().toLowerCase();
    return view.items.filter((item) => {
      if (profileFilter !== "all" && !item.profiles.includes(profileFilter)) return false;
      if (surfaceFilter !== "all" && !item.surfaces.includes(surfaceFilter as EnvironmentSurface)) return false;
      if (modeFilter !== "all" && item.collectionMode !== modeFilter) return false;
      if (groupFilter !== "all" && item.groupId !== groupFilter) return false;

      if (statusFilter === "open") {
        if (item.effectiveStatus !== "failed" && item.effectiveStatus !== "partial" && item.effectiveStatus !== "needs-decision" && item.effectiveStatus !== "not-assessed") {
          return false;
        }
      } else if (statusFilter === "in-place") {
        if (item.effectiveStatus !== "in-place") return false;
      } else if (statusFilter === "inherited") {
        if (item.effectiveStatus !== "inherited") return false;
      } else if (statusFilter === "needs-decision") {
        if (item.effectiveStatus !== "needs-decision" && item.effectiveStatus !== "not-assessed") return false;
      } else if (statusFilter === "auto-na") {
        if (!item.autoNotApplicable) return false;
      } else if (statusFilter === "auto-fixable") {
        if (!item.checkIds.some((id) => remediation.autoFixChecks.has(registryCheckOf(id).toUpperCase()))) {
          return false;
        }
      } else if (statusFilter === "needs-inputs") {
        if (!item.checkIds.some((id) => remediation.missingInputChecks.has(registryCheckOf(id).toUpperCase()))) {
          return false;
        }
      }

      if (q) {
        const hay = `${item.id} ${item.title} ${item.groupTitle} ${item.checkIds.join(" ")} ${item.checks.map((c) => c.name).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    view,
    profileFilter,
    surfaceFilter,
    modeFilter,
    groupFilter,
    statusFilter,
    search,
    remediation.autoFixChecks,
    remediation.missingInputChecks,
  ]);

  const walkthroughItems = useMemo(
    () =>
      filteredItems.filter(
        (it) =>
          it.effectiveStatus === "failed" ||
          it.effectiveStatus === "partial" ||
          it.effectiveStatus === "needs-decision" ||
          it.effectiveStatus === "not-assessed",
      ),
    [filteredItems],
  );

  const displayedItems = useMemo(() => {
    if (!walkthroughMode) return filteredItems;
    if (walkthroughItems.length === 0) return [];
    const safeIdx = Math.min(walkthroughIdx, walkthroughItems.length - 1);
    const active = walkthroughItems[safeIdx];
    return active ? [active] : [];
  }, [walkthroughMode, filteredItems, walkthroughItems, walkthroughIdx]);

  const toggleExpand = (controlId: string): void => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(controlId)) next.delete(controlId);
      else next.add(controlId);
      return next;
    });
  };

  const getDraft = (item: FrameworkControlItem): DecisionDraft => {
    return drafts[item.id] ?? draftFromItem(item, metaField?.key ?? null);
  };

  const updateDraft = (item: FrameworkControlItem, patch: Partial<DecisionDraft>): void => {
    setDrafts((prev) => ({
      ...prev,
      [item.id]: { ...(prev[item.id] ?? draftFromItem(item, metaField?.key ?? null)), ...patch },
    }));
  };

  const handleSaveDecision = async (item: FrameworkControlItem): Promise<void> => {
    const draft = getDraft(item);
    if (frameworkDecisionNeedsJustification(draft.decision) && !draft.justification.trim()) {
      setActionMessage(`Justification is required when recording '${FRAMEWORK_DECISION_LABELS[draft.decision]}' for ${item.id}.`);
      return;
    }
    if (draft.decision === "inherited" && !draft.inheritedProvider.trim()) {
      setActionMessage(`Provider name is required when recording 'Inherited' for ${item.id}.`);
      return;
    }
    setSavingControlId(item.id);
    setActionMessage(null);
    try {
      const evidence = draft.evidenceText
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const metadata: Record<string, unknown> = metaField && draft.metaNote.trim()
        ? { [metaField.key]: draft.metaNote.trim() }
        : {};
      await saveFrameworkControlDecision(
        tenantId,
        frameworkId,
        item.id,
        {
          decision: draft.decision,
          justification: draft.justification.trim(),
          evidence,
          owner: draft.owner.trim() || null,
          reviewDate: draft.reviewDate.trim() || null,
          inheritedProvider: draft.decision === "inherited" ? draft.inheritedProvider.trim() : null,
          crmReference: draft.decision === "inherited" ? draft.crmReference.trim() || null : null,
          metadata,
        },
        fetcher,
      );
      await loadWorksheet();
      setActionMessage(`Saved decision for control ${item.id}.`);
    } catch (err) {
      setActionMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingControlId(null);
    }
  };

  const handleClearDecision = async (item: FrameworkControlItem): Promise<void> => {
    setSavingControlId(item.id);
    setActionMessage(null);
    try {
      await deleteFrameworkControlDecision(tenantId, frameworkId, item.id, fetcher);
      await loadWorksheet();
      setActionMessage(`Cleared recorded decision for control ${item.id}.`);
    } catch (err) {
      setActionMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingControlId(null);
    }
  };

  const handleBulkSave = async (clear: boolean): Promise<void> => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    if (!clear && frameworkDecisionNeedsJustification(bulkDecision) && !bulkJustification.trim()) {
      setActionMessage("Enter a justification before applying Accepted Risk or Not Applicable in bulk.");
      return;
    }
    if (!clear && bulkDecision === "inherited" && !bulkInheritedProvider.trim()) {
      setActionMessage("Enter an Inherited Provider name before applying Inherited in bulk.");
      return;
    }
    setBulkBusy(true);
    setActionMessage(null);
    try {
      if (clear) {
        await bulkSaveFrameworkDecisions(tenantId, frameworkId, { controlIds: ids, decision: null }, fetcher);
        setActionMessage(`Cleared decisions on ${ids.length} control(s).`);
      } else {
        await bulkSaveFrameworkDecisions(
          tenantId,
          frameworkId,
          {
            controlIds: ids,
            decision: bulkDecision,
            justification: bulkJustification.trim(),
            evidence: [],
            owner: null,
            reviewDate: null,
            inheritedProvider: bulkDecision === "inherited" ? bulkInheritedProvider.trim() : null,
            crmReference: bulkDecision === "inherited" ? bulkCrmReference.trim() || null : null,
          },
          fetcher,
        );
        setActionMessage(`Updated ${ids.length} control(s) to ${FRAMEWORK_DECISION_LABELS[bulkDecision]}.`);
      }
      setSelectedIds(new Set());
      await loadWorksheet();
    } catch (err) {
      setActionMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBulkBusy(false);
    }
  };

  if (loading) {
    return (
      <div style={pageStyle} data-testid="framework-worksheet-loading">
        <p style={{ color: "var(--text-soft)" }}>Loading framework worksheet...</p>
      </div>
    );
  }

  if (error || !view) {
    return (
      <div style={pageStyle} data-testid="framework-worksheet-error">
        <div
          role="alert"
          style={{
            ...cardStyle,
            background: "var(--danger-soft)",
            borderColor: "var(--danger)",
            color: "var(--danger-text)",
          }}
        >
          <strong>Could not load worksheet</strong>
          <p style={{ margin: "6px 0 0" }}>{error ?? "Unknown error"}</p>
          <Link href="/frameworks" style={{ color: "var(--accent-text)", display: "inline-block", marginTop: "8px" }}>
            ← Return to Compliance Frameworks
          </Link>
        </div>
      </div>
    );
  }

  const { framework, summary } = view;

  return (
    <div style={pageStyle} data-testid="framework-worksheet">
      {/* Breadcrumb & Header */}
      <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", color: "var(--text-soft)" }}>
        <Link href={`/frameworks?tenantId=${encodeURIComponent(tenantId)}`} style={{ color: "var(--text-soft)", textDecoration: "none" }}>
          Compliance Frameworks
        </Link>
        <span>/</span>
        <span style={{ color: "var(--text)", fontWeight: 600 }}>{framework.label}</span>
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ margin: 0, fontSize: "24px", fontWeight: 700 }}>{framework.label}</h1>
          <p style={{ margin: "4px 0 0", fontSize: "13.5px", color: "var(--text-soft)", maxWidth: "780px" }}>
            {framework.description}
          </p>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "12.5px", color: "var(--text-soft)" }}>
            <input
              type="checkbox"
              checked={remediation.autoReassess}
              onChange={(e) => remediation.setAutoReassess(e.target.checked)}
            />
            Auto re-assess after fixes
          </label>
          <button
            type="button"
            onClick={() => {
              setWalkthroughMode((prev) => !prev);
              setWalkthroughIdx(0);
            }}
            style={pillBtn(walkthroughMode)}
            data-testid="walkthrough-toggle"
          >
            {walkthroughMode ? "Exit Walkthrough" : `Walkthrough (${walkthroughItems.length})`}
          </button>
          {framework.dedicatedRoute && (
            <Link
              href={dedicatedRouteHref(framework.dedicatedRoute, tenantId, m365TenantId)}
              style={{
                padding: "6px 12px",
                borderRadius: "6px",
                border: "1px solid var(--border)",
                background: "var(--bg-elev)",
                color: "var(--text)",
                fontSize: "12.5px",
                fontWeight: 600,
                textDecoration: "none",
              }}
            >
              Dedicated view →
            </Link>
          )}
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
        <EnvironmentProfileChip profile={view.environmentProfile} />
        {enableRemediation && <M365TenantPicker state={m365} testIdPrefix="framework" />}
        {view.corroborationMode === "regulated-strictest-fails" && (
          <span
            data-testid="dual-source-corroboration-banner"
            style={{
              padding: "4px 10px",
              borderRadius: "999px",
              border: "1px solid var(--accent)",
              background: "var(--accent-soft, rgba(37, 99, 235, 0.12))",
              color: "var(--accent-text, var(--accent))",
              fontSize: "12px",
              fontWeight: 600,
            }}
          >
            Dual-source endpoint corroboration active (Intune + on-device agent/RMM · strictest-fails)
          </span>
        )}
      </div>

      {/* Sticky Pending Re-assess Banner */}
      {remediation.pendingReassess && (
        <PendingReassessBanner
          sections={remediation.pendingReassess.sections}
          trackedChecks={remediation.pendingReassess.trackedChecks}
          canPlan={canPlan}
          disabled={Boolean(remediation.activeReassess)}
          onReassessNow={() => void remediation.handleReassessPending()}
          onDismiss={remediation.clearPendingReassess}
          testIdPrefix="framework"
        />
      )}

      {/* KPI Tiles */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "10px" }}>
        {[
          {
            label: "Readiness",
            value: `${summary.readinessPercent}%`,
            sub: `${summary.inPlace + (summary.inherited ?? 0)}/${summary.applicableTotal} satisfied`,
          },
          {
            label: "In place",
            value: String(summary.inPlace),
            sub: (summary.inherited ?? 0) > 0 ? `+ ${summary.inherited} inherited` : "Passing or attested",
          },
          { label: "Inherited", value: String(summary.inherited ?? 0), sub: "Provider / CRM satisfied" },
          { label: "Open / Gaps", value: String(summary.failed + summary.partial), sub: `${summary.failed} fail · ${summary.partial} partial` },
          { label: "Needs decision", value: String(summary.needsDecision + summary.notAssessed), sub: "Manual or unassessed" },
          { label: "Auto N/A", value: String(summary.autoNotApplicable), sub: "Scoped by Environment" },
          { label: "Sources", value: `${summary.automatedControls} / ${summary.manualControls}`, sub: `Auto / Manual (${summary.hybridControls} hybrid)` },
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

      {actionMessage && (
        <div
          role="status"
          style={{
            padding: "10px 14px",
            borderRadius: "8px",
            border: "1px solid var(--accent)",
            background: "var(--bg-elev)",
            fontSize: "13px",
          }}
          data-testid="framework-action-notice"
        >
          {actionMessage}
        </div>
      )}

      {/* Filter Bar */}
      <div style={{ ...cardStyle, display: "flex", flexDirection: "column", gap: "12px" }}>
        {/* Profile / IG filter pills (e.g. CIS v8 IG1 / IG2 / IG3) */}
        {framework.profiles.length > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
            <span style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-soft)", marginRight: "4px" }}>
              Profile:
            </span>
            <button
              type="button"
              onClick={() => setProfileFilter("all")}
              style={pillBtn(profileFilter === "all")}
              data-testid="profile-filter-all"
            >
              All ({view.items.length})
            </button>
            {framework.profiles.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setProfileFilter(p.id)}
                style={pillBtn(profileFilter === p.id)}
                data-testid={`profile-filter-${p.id}`}
              >
                {p.id}
              </button>
            ))}
          </div>
        )}

        {/* Status pills */}
        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
          <span style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-soft)", marginRight: "4px" }}>
            Status:
          </span>
          {(
            [
              ["all", "All"],
              ["open", "Open / Gaps"],
              ["in-place", "In place"],
              ["inherited", `Inherited (${summary.inherited ?? 0})`],
              ["needs-decision", "Needs decision"],
              ["auto-na", `Auto N/A (${summary.autoNotApplicable})`],
              ["auto-fixable", "Auto-fixable"],
              ["needs-inputs", "Needs inputs"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              style={pillBtn(statusFilter === key)}
              data-testid={`status-filter-${key}`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Dropdowns + search */}
        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
          <input
            type="search"
            placeholder="Search controls, check IDs..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{
              padding: "7px 10px",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              background: "var(--bg)",
              color: "var(--text)",
              fontSize: "13px",
              minWidth: "220px",
              flex: "1 1 220px",
            }}
            data-testid="framework-search"
          />

          <select
            aria-label="Filter by surface"
            value={surfaceFilter}
            onChange={(e) => setSurfaceFilter(e.target.value)}
            style={{
              padding: "7px 10px",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              background: "var(--bg)",
              color: "var(--text)",
              fontSize: "13px",
            }}
            data-testid="surface-filter"
          >
            <option value="all">All surfaces</option>
            {view.surfaceBreakdown.map((s) => (
              <option key={s.surface} value={s.surface}>
                {ENVIRONMENT_SURFACE_LABELS[s.surface]} ({s.total})
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by collection mode"
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value as "all" | ControlCollectionMode)}
            style={{
              padding: "7px 10px",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              background: "var(--bg)",
              color: "var(--text)",
              fontSize: "13px",
            }}
            data-testid="mode-filter"
          >
            <option value="all">Automated + Manual</option>
            <option value="automated">Automated only</option>
            <option value="hybrid">Hybrid (Auto + Manual)</option>
            <option value="manual">Manual only</option>
          </select>

          <select
            aria-label="Filter by group"
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            style={{
              padding: "7px 10px",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              background: "var(--bg)",
              color: "var(--text)",
              fontSize: "13px",
              maxWidth: "260px",
            }}
            data-testid="group-filter"
          >
            <option value="all">All groups ({view.groups.length})</option>
            {view.groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.id}: {g.title}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Bulk Action Bar */}
      {selectedIds.size > 0 && (
        <div
          data-testid="bulk-action-bar"
          style={{
            ...cardStyle,
            borderColor: "var(--accent)",
            display: "flex",
            flexWrap: "wrap",
            gap: "10px",
            alignItems: "center",
          }}
        >
          <strong>{selectedIds.size} selected</strong>
          <select
            aria-label="Bulk decision"
            value={bulkDecision}
            onChange={(e) => setBulkDecision(e.target.value as FrameworkControlDecision)}
            style={{
              padding: "6px 10px",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              background: "var(--bg)",
              color: "var(--text)",
              fontSize: "13px",
            }}
          >
            {FRAMEWORK_CONTROL_DECISIONS.map((d) => (
              <option key={d} value={d}>
                {FRAMEWORK_DECISION_LABELS[d]}
              </option>
            ))}
          </select>
          {bulkDecision === "inherited" && (
            <>
              <input
                type="text"
                placeholder="Inherited provider (required, e.g. Microsoft 365)"
                value={bulkInheritedProvider}
                onChange={(e) => setBulkInheritedProvider(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: "6px",
                  border: "1px solid var(--border)",
                  background: "var(--bg)",
                  color: "var(--text)",
                  fontSize: "13px",
                  minWidth: "200px",
                }}
              />
              <input
                type="text"
                placeholder="CRM reference (optional)"
                value={bulkCrmReference}
                onChange={(e) => setBulkCrmReference(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: "6px",
                  border: "1px solid var(--border)",
                  background: "var(--bg)",
                  color: "var(--text)",
                  fontSize: "13px",
                  minWidth: "160px",
                }}
              />
            </>
          )}
          <input
            type="text"
            placeholder="Shared justification (required for Accepted Risk / N/A)"
            value={bulkJustification}
            onChange={(e) => setBulkJustification(e.target.value)}
            style={{
              padding: "6px 10px",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              background: "var(--bg)",
              color: "var(--text)",
              fontSize: "13px",
              flex: "1 1 240px",
            }}
          />
          <button
            type="button"
            disabled={bulkBusy}
            onClick={() => void handleBulkSave(false)}
            data-testid="bulk-apply-btn"
            style={{
              padding: "6px 14px",
              borderRadius: "6px",
              background: "var(--accent)",
              color: "var(--on-accent)",
              border: "none",
              fontWeight: 600,
              fontSize: "13px",
              cursor: "pointer",
            }}
          >
            Apply to selected
          </button>
          <button
            type="button"
            disabled={bulkBusy}
            onClick={() => void handleBulkSave(true)}
            style={{
              padding: "6px 12px",
              borderRadius: "6px",
              background: "var(--bg)",
              color: "var(--text)",
              border: "1px solid var(--border)",
              fontSize: "13px",
              cursor: "pointer",
            }}
          >
            Clear decisions
          </button>
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            style={{ background: "none", border: "none", color: "var(--text-soft)", cursor: "pointer", fontSize: "12.5px" }}
          >
            Cancel
          </button>
        </div>
      )}

      {/* Walkthrough Header */}
      {walkthroughMode && (
        <div
          data-testid="walkthrough-bar"
          style={{
            ...cardStyle,
            borderColor: "var(--accent)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "10px",
          }}
        >
          <span>
            <strong>Walkthrough mode:</strong>{" "}
            {walkthroughItems.length === 0
              ? "All filtered controls are resolved."
              : `Reviewing open control ${Math.min(walkthroughIdx + 1, walkthroughItems.length)} of ${walkthroughItems.length}`}
          </span>
          {walkthroughItems.length > 0 && (
            <div style={{ display: "flex", gap: "8px" }}>
              <button
                type="button"
                disabled={walkthroughIdx <= 0}
                onClick={() => setWalkthroughIdx((i) => Math.max(0, i - 1))}
                style={pillBtn(false)}
              >
                ← Previous
              </button>
              <button
                type="button"
                disabled={walkthroughIdx >= walkthroughItems.length - 1}
                onClick={() => setWalkthroughIdx((i) => Math.min(walkthroughItems.length - 1, i + 1))}
                style={pillBtn(false)}
              >
                Next →
              </button>
            </div>
          )}
        </div>
      )}

      {/* Controls List */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "13px", color: "var(--text-soft)" }}>
        <span>
          Showing <strong style={{ color: "var(--text)" }}>{displayedItems.length}</strong> of{" "}
          <strong style={{ color: "var(--text)" }}>{view.items.length}</strong> controls
        </span>
        {!walkthroughMode && filteredItems.length > 0 && (
          <button
            type="button"
            onClick={() => {
              if (selectedIds.size === filteredItems.length) {
                setSelectedIds(new Set());
              } else {
                setSelectedIds(new Set(filteredItems.map((i) => i.id)));
              }
            }}
            style={{ background: "none", border: "none", color: "var(--accent-text, var(--accent))", cursor: "pointer", fontSize: "12.5px", fontWeight: 600 }}
          >
            {selectedIds.size === filteredItems.length ? "Deselect all visible" : `Select all ${filteredItems.length} visible`}
          </button>
        )}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        {displayedItems.map((item) => {
          const isExpanded = walkthroughMode || expandedIds.has(item.id);
          const draft = getDraft(item);
          const itemFindings = toWorksheetFindings(item.checks);
          const itemContexts = item.checkIds
            .map((id) => view.checkContexts[id])
            .filter((c): c is CisCheckContext => Boolean(c));
          const itemActions: RemediationActionItem[] = item.checkIds.flatMap(
            (id) => remediation.actionsByCheck.get(registryCheckOf(id).toUpperCase()) ?? [],
          );
          const hasAutomatedChecks = item.checks.some((c) => c.collectionMode === "automated");
          const needsRemediation =
            item.effectiveStatus === "failed" ||
            item.effectiveStatus === "partial" ||
            item.outcome === "fail" ||
            item.outcome === "partial";

          const remItem: WorksheetRemediationItem = {
            controlId: item.id,
            checkIds: item.checkIds,
            findings: itemFindings,
            checkContexts: itemContexts,
            assessmentSections: sectionsForControl(item, view.checkContexts),
            needsRemediation,
            stillOpenStatusLabel: STATUS_LABELS[item.effectiveStatus],
          };

          return (
            <div
              key={item.id}
              data-testid={`control-row-${item.id}`}
              style={{
                ...cardStyle,
                padding: "14px 16px",
                borderColor: item.effectiveStatus === "failed" ? "var(--danger)" : "var(--border)",
              }}
            >
              {/* Summary Row */}
              <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
                <div style={{ display: "flex", alignItems: "flex-start", gap: "10px", flex: "1 1 420px" }}>
                  <input
                    type="checkbox"
                    aria-label={`Select control ${item.id}`}
                    checked={selectedIds.has(item.id)}
                    onChange={(e) => {
                      setSelectedIds((prev) => {
                        const next = new Set(prev);
                        if (e.target.checked) next.add(item.id);
                        else next.delete(item.id);
                        return next;
                      });
                    }}
                    style={{ marginTop: "4px" }}
                  />
                  <div style={{ flex: 1 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      <button
                        type="button"
                        onClick={() => toggleExpand(item.id)}
                        data-testid={`control-toggle-${item.id}`}
                        style={{
                          background: "none",
                          border: "none",
                          padding: 0,
                          color: "var(--text)",
                          fontWeight: 700,
                          fontSize: "14.5px",
                          cursor: "pointer",
                          textAlign: "left",
                        }}
                      >
                        <span style={{ fontFamily: "var(--font-mono)", marginRight: "8px", color: "var(--accent-text, var(--accent))" }}>
                          {item.id}
                        </span>
                        {item.title}
                      </button>
                      {item.profiles.slice(0, 3).map((p) => (
                        <span
                          key={p}
                          style={{
                            padding: "1px 6px",
                            borderRadius: "4px",
                            fontSize: "11px",
                            fontWeight: 600,
                            border: "1px solid var(--border)",
                            background: "var(--bg)",
                            color: "var(--text-soft)",
                          }}
                        >
                          {p}
                        </span>
                      ))}
                      {Object.entries(item.frameworkMeta).map(([k, v]) => (
                        <span
                          key={k}
                          style={{
                            padding: "1px 7px",
                            borderRadius: "4px",
                            fontSize: "11px",
                            fontWeight: 600,
                            background: "var(--accent-soft, rgba(37, 99, 235, 0.12))",
                            color: "var(--accent-text, var(--accent))",
                          }}
                        >
                          {v}
                        </span>
                      ))}
                    </div>

                    <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "6px", fontSize: "11.5px", color: "var(--text-soft)" }}>
                      <span>{item.groupTitle}</span>
                      <span>·</span>
                      <span style={{ textTransform: "capitalize" }}>{item.collectionMode}</span>
                      {item.surfaces.map((s) => (
                        <span
                          key={s}
                          style={{
                            padding: "1px 6px",
                            borderRadius: "999px",
                            border: "1px solid var(--border)",
                            background: "var(--bg)",
                          }}
                        >
                          {ENVIRONMENT_SURFACE_LABELS[s]}
                        </span>
                      ))}
                      {item.effectiveStatus === "inherited" && item.decision?.inheritedProvider && (
                        <span
                          data-testid={`inherited-badge-${item.id}`}
                          style={{
                            padding: "1px 7px",
                            borderRadius: "999px",
                            border: "1px solid var(--accent)",
                            background: "var(--accent-soft, rgba(37, 99, 235, 0.12))",
                            color: "var(--accent-text, var(--accent))",
                            fontWeight: 600,
                          }}
                        >
                          Provider: {item.decision.inheritedProvider}
                          {item.decision.crmReference ? ` · ${item.decision.crmReference}` : ""}
                        </span>
                      )}
                      {item.autoNotApplicable && item.autoScopeReason && (
                        <span
                          data-testid={`auto-na-badge-${item.id}`}
                          style={{
                            padding: "1px 7px",
                            borderRadius: "999px",
                            border: "1px solid var(--border)",
                            background: "var(--surface, var(--bg))",
                            color: "var(--text-soft)",
                          }}
                        >
                          Auto N/A: {item.autoScopeReason}
                        </span>
                      )}
                      {item.decisionExpired && (
                        <span style={{ color: "var(--danger-text, var(--danger))", fontWeight: 600 }}>
                          Review overdue ({item.decision?.reviewDate})
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span style={statusBadgeStyle(item.effectiveStatus)}>{STATUS_LABELS[item.effectiveStatus]}</span>
                  <button
                    type="button"
                    onClick={() => toggleExpand(item.id)}
                    style={{
                      padding: "4px 10px",
                      borderRadius: "6px",
                      border: "1px solid var(--border)",
                      background: "var(--bg)",
                      color: "var(--text)",
                      fontSize: "12px",
                      cursor: "pointer",
                    }}
                  >
                    {isExpanded ? "Hide" : "Inspect"}
                  </button>
                </div>
              </div>

              {/* Expanded Multi-Surface Details */}
              {isExpanded && (
                <div
                  data-testid={`control-detail-${item.id}`}
                  style={{
                    marginTop: "14px",
                    paddingTop: "14px",
                    borderTop: "1px solid var(--border)",
                    display: "flex",
                    flexDirection: "column",
                    gap: "14px",
                  }}
                >
                  {/* Contributing Checks & Vendor Playbooks */}
                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    <div style={{ fontSize: "12px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-soft)" }}>
                      Contributing Checks ({item.checks.length})
                    </div>
                    {item.checks.map((ck) => (
                      <div
                        key={ck.checkId}
                        style={{
                          padding: "12px",
                          borderRadius: "8px",
                          border: "1px solid var(--border)",
                          background: "var(--bg)",
                          display: "flex",
                          flexDirection: "column",
                          gap: "8px",
                        }}
                      >
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                          <div>
                            <span style={{ fontFamily: "var(--font-mono)", fontSize: "12px", fontWeight: 600, marginRight: "8px" }}>
                              {ck.checkId}
                            </span>
                            <strong style={{ fontSize: "13.5px" }}>{ck.name}</strong>
                          </div>
                          <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                            <span style={{ fontSize: "11px", padding: "2px 7px", borderRadius: "999px", border: "1px solid var(--border)" }}>
                              {ENVIRONMENT_SURFACE_LABELS[ck.surface]}
                            </span>
                            <span style={{ fontSize: "11px", padding: "2px 7px", borderRadius: "999px", border: "1px solid var(--border)", textTransform: "capitalize" }}>
                              {ck.collectionMode} ({ck.source})
                            </span>
                            {ck.finding && (
                              <button
                                type="button"
                                onClick={() => {
                                  const match = itemFindings.find((f) => f.checkId === ck.finding!.checkId) ?? itemFindings[0];
                                  if (match) setDrawerState({ item, finding: match });
                                }}
                                style={{
                                  padding: "3px 9px",
                                  borderRadius: "6px",
                                  border: "1px solid var(--accent)",
                                  background: "transparent",
                                  color: "var(--accent-text, var(--accent))",
                                  fontSize: "11.5px",
                                  fontWeight: 600,
                                  cursor: "pointer",
                                }}
                              >
                                Finding details ({ck.finding.status})
                              </button>
                            )}
                          </div>
                        </div>

                        {ck.autoScopeReason && (
                          <div style={{ fontSize: "12.5px", color: "var(--text-soft)", fontStyle: "italic" }}>
                            Auto-scoped Not Applicable: {ck.autoScopeReason}
                          </div>
                        )}

                        {ck.finding && (
                          <div style={{ fontSize: "12.5px", color: "var(--text-soft)" }}>
                            <strong>Observed:</strong> {ck.finding.currentValue ?? "—"}
                            {ck.finding.recommendedValue && (
                              <>
                                {" · "}
                                <strong>Recommended:</strong> {ck.finding.recommendedValue}
                              </>
                            )}
                          </div>
                        )}

                        {ck.corroboration && (
                          <div
                            data-testid={`corroboration-${ck.checkId}`}
                            style={{
                              fontSize: "12px",
                              padding: "6px 10px",
                              borderRadius: "6px",
                              border: `1px solid ${
                                ck.corroboration.status === "conflict"
                                  ? "var(--danger)"
                                  : ck.corroboration.status === "missing-on-device"
                                    ? "var(--warn, #d97706)"
                                    : "var(--border)"
                              }`,
                              background: "var(--bg-elev)",
                              color:
                                ck.corroboration.status === "conflict"
                                  ? "var(--danger-text)"
                                  : "var(--text-soft)",
                            }}
                          >
                            <strong>Endpoint corroboration:</strong> {ck.corroboration.note}
                          </div>
                        )}

                        {!ck.autoScopeReason && ck.verificationSteps.length > 0 && (
                          <div style={{ fontSize: "12.5px" }}>
                            <div style={{ fontWeight: 600, marginBottom: "4px" }}>Verification steps</div>
                            <ol style={{ margin: 0, paddingLeft: "18px", color: "var(--text-soft)" }}>
                              {ck.verificationSteps.map((step, i) => (
                                <li key={i} style={{ marginBottom: "2px" }}>
                                  {step}
                                </li>
                              ))}
                            </ol>
                          </div>
                        )}

                        {!ck.autoScopeReason && ck.playbookSteps.length > 0 && (
                          <div
                            data-testid={`vendor-playbook-${ck.checkId}`}
                            style={{
                              padding: "10px 12px",
                              borderRadius: "6px",
                              border: "1px solid var(--accent)",
                              background: "var(--bg-elev)",
                              fontSize: "12.5px",
                            }}
                          >
                            <div style={{ fontWeight: 700, marginBottom: "4px", color: "var(--accent-text, var(--accent))" }}>
                              Vendor Remediation Playbook:{" "}
                              {ck.playbookVendor ? (VENDOR_DISPLAY[ck.playbookVendor] ?? ck.playbookVendor) : "Standard"}
                            </div>
                            <ol style={{ margin: 0, paddingLeft: "18px" }}>
                              {ck.playbookSteps.map((step, i) => (
                                <li key={i} style={{ marginBottom: "3px" }}>
                                  {step}
                                </li>
                              ))}
                            </ol>
                          </div>
                        )}

                        {!ck.autoScopeReason && ck.evidencePrompt && (
                          <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>
                            <strong>Evidence to collect:</strong> {ck.evidencePrompt}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  {/* Inline Guided Remediation for M365 / Intune Automated Checks */}
                  {enableRemediation && hasAutomatedChecks && (
                    <InlineRemediationPanel
                      tenantId={m365TenantId}
                      item={remItem}
                      planId={remediation.planId}
                      planStale={remediation.planStale}
                      planGenerating={remediation.planGenerating}
                      actions={itemActions}
                      actionInputsByCheck={remediation.actionInputsByCheck}
                      allowedChecks={remediation.allowedChecks}
                      showAllowlistToggle
                      canPlan={canPlan}
                      canApply={canApply}
                      canCreateRun={canCreateRun}
                      directories={remediation.directories}
                      onEnsureDirectory={remediation.ensureDirectory}
                      onRetryDirectory={remediation.retryDirectory}
                      onGeneratePlan={remediation.handleGeneratePlan}
                      onToggleAllowlist={remediation.handleToggleAllowlist}
                      onInputSaved={remediation.handleInputSaved}
                      onOpenApply={(actions, dryRun) => remediation.setApplyModal({ actions, dryRun })}
                      onVerifyAction={remediation.handleVerifyAction}
                      verifyingActionId={remediation.verifyingActionId}
                      pendingActions={remediation.pendingActionsMap}
                      feedback={remediation.remediationFeedback.get(item.id) ?? null}
                      onReassessSections={remediation.handleReassessSections}
                      reassessing={Boolean(remediation.activeReassess)}
                      testIdPrefix={`framework-${item.id}`}
                      fetcher={fetcher}
                    />
                  )}

                  {/* Operator Decision / Attestation Editor */}
                  <div
                    style={{
                      padding: "12px",
                      borderRadius: "8px",
                      border: "1px solid var(--border)",
                      background: "var(--bg)",
                      display: "flex",
                      flexDirection: "column",
                      gap: "10px",
                    }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      <div style={{ fontSize: "12px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-soft)" }}>
                        Recorded Decision / Attestation
                      </div>
                      <div style={{ display: "flex", gap: "12px", alignItems: "center" }}>
                        <Link
                          href={`/poam?tenantId=${encodeURIComponent(tenantId)}&frameworkId=${encodeURIComponent(frameworkId)}&controlId=${encodeURIComponent(item.id)}`}
                          style={{ fontSize: "12px", fontWeight: 600, color: "var(--text-soft)", textDecoration: "none" }}
                        >
                          Open POA&amp;M →
                        </Link>
                        <Link
                          href={`/evidence?tenantId=${encodeURIComponent(tenantId)}&frameworkId=${encodeURIComponent(frameworkId)}&controlId=${encodeURIComponent(item.id)}`}
                          style={{ fontSize: "12px", fontWeight: 600, color: "var(--accent-text, var(--accent))", textDecoration: "none" }}
                        >
                          Open Evidence Locker for {item.id} →
                        </Link>
                      </div>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: "10px" }}>
                      <div>
                        <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>
                          Decision
                        </label>
                        <select
                          aria-label={`Decision for ${item.id}`}
                          value={draft.decision}
                          onChange={(e) => updateDraft(item, { decision: e.target.value as FrameworkControlDecision })}
                          style={{
                            width: "100%",
                            padding: "6px 8px",
                            borderRadius: "6px",
                            border: "1px solid var(--border)",
                            background: "var(--bg-elev)",
                            color: "var(--text)",
                            fontSize: "13px",
                          }}
                        >
                          {FRAMEWORK_CONTROL_DECISIONS.map((d) => (
                            <option key={d} value={d}>
                              {FRAMEWORK_DECISION_LABELS[d]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>
                          Owner
                        </label>
                        <input
                          type="text"
                          value={draft.owner}
                          placeholder="e.g. NetOps / Security Lead"
                          onChange={(e) => updateDraft(item, { owner: e.target.value })}
                          style={{
                            width: "100%",
                            padding: "6px 8px",
                            borderRadius: "6px",
                            border: "1px solid var(--border)",
                            background: "var(--bg-elev)",
                            color: "var(--text)",
                            fontSize: "13px",
                          }}
                        />
                      </div>
                      <div>
                        <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>
                          Next Review Date (YYYY-MM-DD)
                        </label>
                        <input
                          type="date"
                          value={draft.reviewDate}
                          onChange={(e) => updateDraft(item, { reviewDate: e.target.value })}
                          style={{
                            width: "100%",
                            padding: "6px 8px",
                            borderRadius: "6px",
                            border: "1px solid var(--border)",
                            background: "var(--bg-elev)",
                            color: "var(--text)",
                            fontSize: "13px",
                          }}
                        />
                      </div>
                    </div>

                    {draft.decision === "inherited" && (
                      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "10px" }}>
                        <div>
                          <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>
                            Inherited Provider (required)
                          </label>
                          <input
                            type="text"
                            aria-label={`Inherited provider for ${item.id}`}
                            value={draft.inheritedProvider}
                            placeholder="e.g. Microsoft 365 (FedRAMP High), Azure, Colocation DC"
                            onChange={(e) => updateDraft(item, { inheritedProvider: e.target.value })}
                            style={{
                              width: "100%",
                              padding: "6px 8px",
                              borderRadius: "6px",
                              border: "1px solid var(--border)",
                              background: "var(--bg-elev)",
                              color: "var(--text)",
                              fontSize: "13px",
                            }}
                          />
                        </div>
                        <div>
                          <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>
                            Customer Responsibility Matrix (CRM) Reference
                          </label>
                          <input
                            type="text"
                            aria-label={`CRM reference for ${item.id}`}
                            value={draft.crmReference}
                            placeholder="e.g. Microsoft 365 CRM §PE.L2-3.10.1"
                            onChange={(e) => updateDraft(item, { crmReference: e.target.value })}
                            style={{
                              width: "100%",
                              padding: "6px 8px",
                              borderRadius: "6px",
                              border: "1px solid var(--border)",
                              background: "var(--bg-elev)",
                              color: "var(--text)",
                              fontSize: "13px",
                            }}
                          />
                        </div>
                      </div>
                    )}

                    <div>
                      <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>
                        Justification / Verification Notes
                      </label>
                      <textarea
                        rows={2}
                        aria-label={`Justification for ${item.id}`}
                        value={draft.justification}
                        placeholder="Record verification details, risk acceptance rationale, or N/A justification..."
                        onChange={(e) => updateDraft(item, { justification: e.target.value })}
                        style={{
                          width: "100%",
                          padding: "6px 8px",
                          borderRadius: "6px",
                          border: "1px solid var(--border)",
                          background: "var(--bg-elev)",
                          color: "var(--text)",
                          fontSize: "13px",
                        }}
                      />
                    </div>

                    {metaField && (
                      <div>
                        <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>
                          {metaField.label}
                        </label>
                        <input
                          type="text"
                          value={draft.metaNote}
                          placeholder={metaField.placeholder}
                          onChange={(e) => updateDraft(item, { metaNote: e.target.value })}
                          style={{
                            width: "100%",
                            padding: "6px 8px",
                            borderRadius: "6px",
                            border: "1px solid var(--border)",
                            background: "var(--bg-elev)",
                            color: "var(--text)",
                            fontSize: "13px",
                          }}
                        />
                      </div>
                    )}

                    <div>
                      <label style={{ display: "block", fontSize: "12px", marginBottom: "4px", color: "var(--text-soft)" }}>
                        Evidence References (one per line or comma-separated)
                      </label>
                      <input
                        type="text"
                        value={draft.evidenceText}
                        placeholder="e.g. bitlocker-export.csv, TICKET-1042, sonicwall-vlan.png"
                        onChange={(e) => updateDraft(item, { evidenceText: e.target.value })}
                        style={{
                          width: "100%",
                          padding: "6px 8px",
                          borderRadius: "6px",
                          border: "1px solid var(--border)",
                          background: "var(--bg-elev)",
                          color: "var(--text)",
                          fontSize: "13px",
                        }}
                      />
                    </div>

                    <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end" }}>
                      {item.decision && (
                        <button
                          type="button"
                          disabled={savingControlId === item.id}
                          onClick={() => void handleClearDecision(item)}
                          style={{
                            padding: "6px 12px",
                            borderRadius: "6px",
                            border: "1px solid var(--border)",
                            background: "var(--bg-elev)",
                            color: "var(--text)",
                            fontSize: "12.5px",
                            cursor: "pointer",
                          }}
                        >
                          Clear decision
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={savingControlId === item.id}
                        onClick={() => void handleSaveDecision(item)}
                        data-testid={`save-decision-${item.id}`}
                        style={{
                          padding: "6px 14px",
                          borderRadius: "6px",
                          border: "none",
                          background: "var(--accent)",
                          color: "var(--on-accent)",
                          fontSize: "12.5px",
                          fontWeight: 600,
                          cursor: "pointer",
                        }}
                      >
                        {savingControlId === item.id ? "Saving..." : "Save decision"}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Finding Detail Drawer */}
      {drawerState && (
        <FindingDetailDrawer
          controlBadge={`${framework.label} ${drawerState.item.id}`}
          controlTitle={drawerState.item.title}
          fileSlug={`${framework.frameworkId}-${drawerState.item.id}`}
          finding={drawerState.finding}
          allFindings={toWorksheetFindings(drawerState.item.checks)}
          runs={view.latestRun ? [view.latestRun] : []}
          decisionSummary={
            drawerState.item.decision
              ? {
                  title: "Recorded Decision",
                  statusLabel: FRAMEWORK_DECISION_LABELS[drawerState.item.decision.decision],
                  updatedBy: drawerState.item.decision.updatedBy,
                  updatedAt: drawerState.item.decision.updatedAt,
                  note: drawerState.item.decision.justification,
                  evidence: drawerState.item.decision.evidence,
                  owner: drawerState.item.decision.owner,
                }
              : null
          }
          decisionPayload={drawerState.item.decision}
          actionsByCheck={remediation.actionsByCheck}
          showManualSteps
          canLoadLive={canPlan}
          directories={remediation.directories}
          onEnsureDirectory={remediation.ensureDirectory}
          onRetryDirectory={remediation.retryDirectory}
          onClose={() => setDrawerState(null)}
          testIdPrefix="framework"
          fetcher={fetcher}
        />
      )}

      {/* Apply Remediation Modal */}
      {remediation.applyModal && remediation.planId && (
        <ApplyActionDialog
          tenantId={m365TenantId}
          planId={remediation.planId}
          actions={remediation.applyModal.actions}
          initialDryRun={remediation.applyModal.dryRun}
          fetcher={fetcher}
          onBeforeSubmit={async (actions) => {
            await remediation.ensureChecksAllowed(actions.map((a) => registryCheckOf(a.check)));
          }}
          onApplied={(result) => {
            remediation.handleApplySubmitted(result.planId, remediation.applyModal?.actions ?? [], result.dryRun);
          }}
          onClose={() => remediation.setApplyModal(null)}
        />
      )}
    </div>
  );
}
