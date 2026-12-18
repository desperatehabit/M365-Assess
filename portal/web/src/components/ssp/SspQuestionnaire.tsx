"use client";

// CMMC Level 2 SSP questionnaire & guided remediation workspace.
// Lists all 110 NIST SP 800-171 practices with their automated M365-Assess evidence,
// SPRS weights, inline guided remediation (live tenant pickers, allowlist toggle,
// dry-run/apply/verify, manual steps), finding detail drawer, batched post-fix
// re-assessment banner, walkthrough mode, bulk actions, system profile editor,
// and Word/HTML SSP export. Zero colour literals: report theme tokens only.

import React, { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import {
  SSP_FAMILIES,
  SSP_IMPLEMENTATION_STATUSES,
  SSP_OBJECTIVE_STATUS_LABELS,
  SSP_RESPONSIBILITIES,
  SSP_SPRS_WEIGHTS,
  type SspAutomatedFinding,
  type SspDocumentView,
  type SspFamily,
  type SspImplementationStatus,
  type SspObjectiveStatus,
  type SspPracticeObjectiveSummary,
  type SspPracticeResponseInput,
  type SspPracticeView,
  type SspResponsibility,
  type SspSystemProfileInput,
} from "@m365-assess/contracts/ssp";
import {
  registryCheckOf,
  type RemediationActionInputs,
  type RemediationActionItem,
  type RemediationInputPicker,
} from "../../lib/remediationApi";
import { useScopeM365Tenant } from "../../lib/scopeTenants";
import { M365TenantPicker } from "../compliance-worksheet/M365TenantPicker";
import {
  clearSspObjective,
  clearSspPractice,
  getSsp,
  saveSspObjective,
  saveSspObjectivesBulk,
  saveSspPractice,
  saveSspPracticesBulk,
  saveSspProfile,
  sspDocumentHref,
  type Fetcher,
} from "../../lib/sspApi";
import { FindingDetailDrawer } from "../compliance-worksheet/FindingDetailDrawer";
import { InlineRemediationPanel } from "../compliance-worksheet/InlineRemediationPanel";
import { PendingReassessBanner } from "../compliance-worksheet/PendingReassessBanner";
import type {
  DirectoryMap,
  WorksheetDecisionSummary,
  WorksheetRemediationFeedback,
  WorksheetRemediationItem,
} from "../compliance-worksheet/types";
import { useWorksheetRemediation } from "../compliance-worksheet/useWorksheetRemediation";
import { ApplyActionDialog } from "../remediation/ApplyActionDialog";

export const STATUS_LABELS: Readonly<Record<SspImplementationStatus | "not-assessed", string>> = {
  implemented: "Implemented",
  "partially-implemented": "Partially implemented",
  planned: "Planned",
  "not-implemented": "Not implemented",
  "not-applicable": "Not applicable",
  "not-assessed": "Not yet assessed",
};

const RESPONSIBILITY_LABELS: Readonly<Record<SspResponsibility, string>> = {
  customer: "Customer",
  shared: "Shared",
  inherited: "Inherited (Microsoft)",
};

const OUTCOME_LABELS: Readonly<Record<string, string>> = {
  pass: "Automated: passing",
  fail: "Automated: failing",
  partial: "Automated: partial",
  review: "Automated: needs review",
  "not-licensed": "Automated: not licensed",
  "not-applicable": "Automated: not applicable",
  "not-assessed": "Automated: not in latest run",
  none: "No automated check",
};

const PROFILE_FIELDS: readonly { key: keyof SspSystemProfileInput; label: string; multiline?: boolean; hint?: string }[] = [
  { key: "organizationName", label: "Organization" },
  { key: "systemName", label: "System name" },
  { key: "systemOwner", label: "System owner" },
  { key: "securityContact", label: "Security contact" },
  { key: "cuiCategories", label: "CUI categories", hint: "For example Controlled Technical Information, Export Controlled" },
  { key: "description", label: "System description", multiline: true },
  { key: "boundary", label: "Authorization boundary", multiline: true, hint: "Tenant, endpoints, on-premises systems, and networks in scope" },
  { key: "environment", label: "Operating environment", multiline: true, hint: "Locations, number of users and devices, remote work" },
  { key: "interconnections", label: "Interconnections and service providers", multiline: true },
];

const EMPTY_PROFILE: SspSystemProfileInput = {
  organizationName: "",
  systemName: "",
  systemOwner: "",
  securityContact: "",
  description: "",
  boundary: "",
  environment: "",
  interconnections: "",
  cuiCategories: "",
};

const GAP_STATUSES: readonly string[] = ["partially-implemented", "planned", "not-implemented", "not-assessed"];

export type PracticeFilter =
  | "all"
  | "needs-answer"
  | "gaps"
  | "auto-fixable"
  | "needs-inputs"
  | "not-licensed"
  | "answered";

export type LevelFilter = "all" | "l1" | "l2-only";

export interface FilterPracticesOptions {
  readonly search?: string;
  readonly level?: LevelFilter;
  readonly autoFixChecks?: ReadonlySet<string>;
  readonly missingInputChecks?: ReadonlySet<string>;
}

/** Applies the family, status, level, and search filters to the practice list. */
export function filterPractices(
  practices: readonly SspPracticeView[],
  family: SspFamily | "all",
  filter: PracticeFilter,
  options: FilterPracticesOptions = {},
): readonly SspPracticeView[] {
  const query = (options.search ?? "").trim().toLowerCase();
  const level = options.level ?? "all";
  const autoFixChecks = options.autoFixChecks;
  const missingInputChecks = options.missingInputChecks;

  return practices.filter((view) => {
    if (family !== "all" && view.practice.family !== family) return false;
    if (level === "l1" && !view.practice.level1Id) return false;
    if (level === "l2-only" && view.practice.level1Id) return false;
    if (query) {
      const idMatch = view.practice.id.toLowerCase().includes(query);
      const cmmcMatch = view.practice.cmmcId.toLowerCase().includes(query);
      const reqMatch = view.practice.requirement.toLowerCase().includes(query);
      const checkMatch = view.automated.checkIds.some((c) => c.toLowerCase().includes(query));
      const findingMatch = view.automated.findings.some((f) => (f.controlName ?? "").toLowerCase().includes(query));
      if (!idMatch && !cmmcMatch && !reqMatch && !checkMatch && !findingMatch) return false;
    }
    if (filter === "needs-answer") return view.statusSource === "none";
    if (filter === "answered") return view.statusSource === "response";
    if (filter === "gaps") return GAP_STATUSES.includes(view.effectiveStatus);
    if (filter === "not-licensed") {
      return (
        view.automated.outcome === "not-licensed" ||
        view.automated.findings.some((f) => f.status.toLowerCase() === "notlicensed")
      );
    }
    if (filter === "auto-fixable") {
      return (
        GAP_STATUSES.includes(view.effectiveStatus) &&
        Boolean(autoFixChecks && view.automated.checkIds.some((id) => autoFixChecks.has(registryCheckOf(id))))
      );
    }
    if (filter === "needs-inputs") {
      return Boolean(
        missingInputChecks && view.automated.checkIds.some((id) => missingInputChecks.has(registryCheckOf(id))),
      );
    }
    return true;
  });
}

/** The form's starting values: the recorded answer, or defaults from the automated result. */
export function initialAnswer(view: SspPracticeView): SspPracticeResponseInput {
  if (view.response) {
    const { implementationStatus, responsibility, narrative, evidence, owner, plannedCompletion } = view.response;
    return { implementationStatus, responsibility, narrative, evidence, owner, plannedCompletion };
  }
  return {
    implementationStatus: view.effectiveStatus === "not-assessed" ? "not-implemented" : view.effectiveStatus,
    responsibility: view.effectiveResponsibility,
    narrative: "",
    evidence: [],
    owner: null,
    plannedCompletion: null,
  };
}

function checkRollupText(findings: readonly SspAutomatedFinding[]): string {
  if (findings.length === 0) return "";
  let pass = 0;
  let fail = 0;
  let review = 0;
  let notLicensed = 0;
  for (const f of findings) {
    const s = f.status.toLowerCase();
    if (s === "pass") pass += 1;
    else if (s === "fail" || s === "warning") fail += 1;
    else if (s === "notlicensed") notLicensed += 1;
    else if (s !== "info" && s !== "notapplicable") review += 1;
  }
  const parts: string[] = [];
  if (pass > 0) parts.push(`${pass} pass`);
  if (fail > 0) parts.push(`${fail} fail`);
  if (review > 0) parts.push(`${review} review`);
  if (notLicensed > 0) parts.push(`${notLicensed} not licensed`);
  return parts.join(" · ");
}

const pageStyle: CSSProperties = {
  padding: "32px",
  maxWidth: "1280px",
  margin: "0 auto",
  display: "flex",
  flexDirection: "column",
  gap: "20px",
  color: "var(--text)",
  fontFamily: "var(--font-sans, system-ui, sans-serif)",
};
const cardStyle: CSSProperties = {
  background: "var(--bg-elev)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius, 10px)",
  boxShadow: "var(--shadow-card)",
  padding: "16px 20px",
};
const mutedStyle: CSSProperties = { color: "var(--text-soft)", fontSize: "13px" };
const labelStyle: CSSProperties = { display: "flex", flexDirection: "column", gap: "4px", fontSize: "13px", fontWeight: 600 };
const inputStyle: CSSProperties = {
  font: "inherit",
  fontWeight: 400,
  padding: "6px 8px",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  background: "var(--surface)",
  color: "var(--text)",
};
const buttonStyle: CSSProperties = {
  font: "inherit",
  fontSize: "13px",
  fontWeight: 600,
  padding: "7px 14px",
  borderRadius: "6px",
  border: "1px solid var(--border)",
  background: "var(--surface)",
  color: "var(--text)",
  cursor: "pointer",
};
const primaryButtonStyle: CSSProperties = {
  ...buttonStyle,
  background: "var(--accent)",
  color: "var(--on-accent)",
  border: "1px solid var(--accent)",
};
const linkButtonStyle: CSSProperties = { ...buttonStyle, textDecoration: "none", display: "inline-block" };
const gridStyle: CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "12px" };
const tileGridStyle: CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: "10px" };
const noticeStyle: CSSProperties = { borderLeft: "3px solid var(--accent)", paddingLeft: "12px" };

type PillTone = "ok" | "warn" | "danger" | "accent" | "neutral";

function pillStyle(tone: PillTone): CSSProperties {
  const base: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    padding: "2px 8px",
    borderRadius: "999px",
    fontSize: "12px",
    fontWeight: 600,
    whiteSpace: "nowrap",
  };
  if (tone === "ok") return { ...base, background: "var(--success-soft)", color: "var(--success-text)", border: "1px solid var(--success)" };
  if (tone === "danger") return { ...base, background: "var(--danger-soft)", color: "var(--danger-text)", border: "1px solid var(--danger)" };
  if (tone === "warn") return { ...base, background: "var(--warn-soft, var(--surface))", color: "var(--warn-text, var(--text))", border: "1px solid var(--warn, var(--border))" };
  if (tone === "accent") return { ...base, background: "var(--accent-soft)", color: "var(--accent-text)", border: "1px solid var(--accent)" };
  return { ...base, background: "var(--surface)", color: "var(--text-soft)", border: "1px solid var(--border)" };
}

function statusTone(status: SspImplementationStatus | "not-assessed"): PillTone {
  switch (status) {
    case "implemented":
      return "ok";
    case "partially-implemented":
    case "planned":
      return "warn";
    case "not-implemented":
      return "danger";
    default:
      return "neutral";
  }
}

function findingStatusTone(status: string): PillTone {
  const s = status.toLowerCase();
  if (s === "pass") return "ok";
  if (s === "fail") return "danger";
  if (s === "warning" || s === "notlicensed" || s === "review") return "warn";
  return "neutral";
}

function Tile({ label, value, sub }: { readonly label: string; readonly value: string; readonly sub?: string | null }): ReactElement {
  return (
    <div style={{ ...cardStyle, padding: "12px 14px" }} data-testid={`ssp-tile-${label}`}>
      <div style={{ fontSize: "12px", color: "var(--text-soft)", fontWeight: 600 }}>{label}</div>
      <div style={{ fontSize: "20px", fontWeight: 700, marginTop: "2px", fontVariantNumeric: "tabular-nums" }}>{value}</div>
      {sub && <div style={{ fontSize: "11px", color: "var(--text-soft)", marginTop: "2px" }}>{sub}</div>}
    </div>
  );
}

interface SspRemediationBridge {
  readonly enabled: boolean;
  /** The real M365 tenant remediation targets (never the Client scope ID). */
  readonly m365TenantId: string;
  readonly planId: string | null;
  readonly planStale: boolean;
  readonly planGenerating: boolean;
  readonly actionsByCheck: ReadonlyMap<string, readonly RemediationActionItem[]>;
  readonly actionInputsByCheck: ReadonlyMap<string, RemediationActionInputs>;
  readonly allowedChecks: ReadonlySet<string>;
  readonly autoFixChecks: ReadonlySet<string>;
  readonly canPlan: boolean;
  readonly canApply: boolean;
  readonly canCreateRun: boolean;
  readonly directories: DirectoryMap;
  readonly onEnsureDirectory: (picker: RemediationInputPicker) => void;
  readonly onRetryDirectory: (picker: RemediationInputPicker) => void;
  readonly onGeneratePlan: () => Promise<void>;
  readonly onToggleAllowlist: (check: string, allowed: boolean) => Promise<void>;
  readonly onInputSaved: () => Promise<void>;
  readonly onOpenApply: (actions: readonly RemediationActionItem[], dryRun: boolean) => void;
  readonly onVerifyAction: (action: RemediationActionItem, section: string) => Promise<void>;
  readonly verifyingActionId: string | null;
  readonly pendingActions: ReadonlyMap<string, "dryrun" | "apply" | "verify">;
  readonly feedbackByPractice: ReadonlyMap<string, WorksheetRemediationFeedback>;
  readonly onReassessSections: (sections: readonly string[]) => Promise<void>;
  readonly reassessing: boolean;
}

interface SspFindingDrawerSelection {
  readonly view: SspPracticeView;
  readonly finding: SspAutomatedFinding;
}

function ProfileEditor({
  tenantId,
  initial,
  fetcher,
  onSaved,
}: {
  readonly tenantId: string;
  readonly initial: SspSystemProfileInput;
  readonly fetcher?: Fetcher;
  readonly onSaved: () => void;
}): ReactElement {
  const [values, setValues] = useState<SspSystemProfileInput>(initial);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const hasProfileData = Boolean(initial.organizationName || initial.systemName || initial.boundary);
  const [open, setOpen] = useState(!hasProfileData);

  useEffect(() => {
    setValues(initial);
  }, [initial]);

  async function save(): Promise<void> {
    setSaving(true);
    setMessage(null);
    try {
      await saveSspProfile(tenantId, values, fetcher);
      setMessage("Saved.");
      onSaved();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section style={cardStyle} aria-labelledby="ssp-profile-heading">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
        <div>
          <h2 id="ssp-profile-heading" style={{ fontSize: "17px", margin: 0 }}>System profile</h2>
          {!open && (
            <p style={{ ...mutedStyle, margin: "4px 0 0" }}>
              {[values.organizationName, values.systemName, values.systemOwner].filter(Boolean).join(" · ") || "Not filled in yet"}
            </p>
          )}
        </div>
        <button
          type="button"
          style={{ ...buttonStyle, fontSize: "12px", padding: "5px 10px" }}
          onClick={() => setOpen((prev) => !prev)}
          data-testid="ssp-profile-toggle"
        >
          {open ? "Collapse profile" : "Edit system profile"}
        </button>
      </div>
      {open && (
        <div style={{ marginTop: "12px" }}>
          <div style={gridStyle}>
            {PROFILE_FIELDS.filter((field) => !field.multiline).map((field) => (
              <label key={field.key} style={labelStyle}>
                {field.label}
                <input
                  style={inputStyle}
                  value={values[field.key]}
                  placeholder={field.hint}
                  onChange={(event) => setValues({ ...values, [field.key]: event.target.value })}
                />
              </label>
            ))}
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginTop: "12px" }}>
            {PROFILE_FIELDS.filter((field) => field.multiline).map((field) => (
              <label key={field.key} style={labelStyle}>
                {field.label}
                <textarea
                  style={{ ...inputStyle, minHeight: "64px", resize: "vertical" }}
                  value={values[field.key]}
                  placeholder={field.hint}
                  onChange={(event) => setValues({ ...values, [field.key]: event.target.value })}
                />
              </label>
            ))}
          </div>
          <div style={{ display: "flex", gap: "12px", alignItems: "center", marginTop: "12px" }}>
            <button type="button" style={primaryButtonStyle} disabled={saving} onClick={() => void save()}>
              {saving ? "Saving…" : "Save profile"}
            </button>
            {message && <span style={mutedStyle} role="status">{message}</span>}
          </div>
        </div>
      )}
    </section>
  );
}

function objectiveTone(status: SspObjectiveStatus): PillTone {
  if (status === "met") return "ok";
  if (status === "not-met") return "danger";
  return "neutral";
}

function SspObjectivesPanel({
  tenantId,
  practiceId,
  summary,
  fetcher,
  onSaved,
}: {
  readonly tenantId: string;
  readonly practiceId: string;
  readonly summary: SspPracticeObjectiveSummary;
  readonly fetcher?: Fetcher;
  readonly onSaved: () => void;
}): ReactElement {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState<Record<string, string>>({});
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const setOneStatus = async (objectiveId: string, status: SspObjectiveStatus, existingNotes: string, existingEvidence: readonly string[]): Promise<void> => {
    setBusyId(objectiveId);
    setStatusMessage(null);
    try {
      const notes = notesDraft[objectiveId] !== undefined ? notesDraft[objectiveId]! : existingNotes;
      await saveSspObjective(tenantId, objectiveId, { status, notes, evidence: existingEvidence }, fetcher);
      onSaved();
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const clearOne = async (objectiveId: string): Promise<void> => {
    setBusyId(objectiveId);
    setStatusMessage(null);
    try {
      await clearSspObjective(tenantId, objectiveId, fetcher);
      onSaved();
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const markAllMet = async (): Promise<void> => {
    setBusyId("__bulk__");
    setStatusMessage(null);
    try {
      await saveSspObjectivesBulk(
        tenantId,
        { objectiveIds: summary.items.map((item) => item.objective.id), status: "met" },
        fetcher,
      );
      setStatusMessage(`Marked all ${summary.total} objective(s) of ${practiceId} as Met.`);
      onSaved();
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      data-testid={`ssp-objectives-${practiceId}`}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "8px",
        padding: "12px",
        borderRadius: "8px",
        border: "1px solid var(--border)",
        background: "var(--surface)",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
        <div>
          <strong style={{ fontSize: "13px" }}>
            NIST SP 800-171A Assessment Objectives ({summary.met}/{summary.total} met)
          </strong>
          <div style={{ ...mutedStyle, fontSize: "12px" }}>
            C3PAO all-or-nothing rule: every objective below must be Met or N/A for this practice to pass assessment.
          </div>
        </div>
        <button
          type="button"
          style={{ ...buttonStyle, fontSize: "12px", padding: "4px 10px" }}
          disabled={busyId !== null}
          onClick={() => void markAllMet()}
          data-testid={`ssp-objectives-mark-all-${practiceId}`}
        >
          {busyId === "__bulk__" ? "Updating…" : "Mark all Met"}
        </button>
      </div>

      {statusMessage && (
        <div role="status" style={{ fontSize: "12px", color: "var(--text-soft)" }}>
          {statusMessage}
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        {summary.items.map((item) => {
          const objId = item.objective.id;
          const noteVal = notesDraft[objId] !== undefined ? notesDraft[objId]! : item.response?.notes ?? "";
          const isBusy = busyId === objId || busyId === "__bulk__";
          return (
            <div
              key={objId}
              data-testid={`ssp-objective-row-${objId}`}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "6px",
                padding: "8px 10px",
                borderRadius: "6px",
                border: "1px solid var(--border)",
                background: "var(--bg-elev)",
                fontSize: "12.5px",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "10px", flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 320px" }}>
                  <span style={{ fontFamily: "var(--font-mono, monospace)", fontWeight: 700, marginRight: "8px" }}>
                    {objId}
                  </span>
                  <span>Determine if {item.objective.statement}</span>
                </div>
                <div style={{ display: "flex", gap: "4px", alignItems: "center", flexWrap: "wrap" }}>
                  <span style={pillStyle(objectiveTone(item.effectiveStatus))}>
                    {SSP_OBJECTIVE_STATUS_LABELS[item.effectiveStatus]}
                  </span>
                  {(["met", "not-met", "not-applicable"] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      disabled={isBusy}
                      data-testid={`ssp-obj-${objId}-${st}`}
                      onClick={() => void setOneStatus(objId, st, item.response?.notes ?? "", item.response?.evidence ?? [])}
                      style={{
                        ...buttonStyle,
                        fontSize: "11px",
                        padding: "3px 8px",
                        borderColor: item.effectiveStatus === st ? "var(--accent)" : "var(--border)",
                        background: item.effectiveStatus === st ? "var(--accent-soft)" : "var(--surface)",
                        color: item.effectiveStatus === st ? "var(--accent-text)" : "var(--text)",
                      }}
                    >
                      {st === "not-applicable" ? "N/A" : SSP_OBJECTIVE_STATUS_LABELS[st]}
                    </button>
                  ))}
                  {item.response && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void clearOne(objId)}
                      style={{ ...buttonStyle, fontSize: "11px", padding: "3px 7px" }}
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                <input
                  type="text"
                  aria-label={`Notes for ${objId}`}
                  placeholder="Assessor note / artifact reference for this objective…"
                  value={noteVal}
                  onChange={(e) => setNotesDraft((prev) => ({ ...prev, [objId]: e.target.value }))}
                  style={{ ...inputStyle, flex: "1 1 auto", fontSize: "12px", padding: "4px 8px" }}
                />
                {notesDraft[objId] !== undefined && notesDraft[objId] !== (item.response?.notes ?? "") && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      void setOneStatus(
                        objId,
                        item.effectiveStatus === "not-assessed" ? "met" : item.effectiveStatus,
                        item.response?.notes ?? "",
                        item.response?.evidence ?? [],
                      )
                    }
                    style={{ ...primaryButtonStyle, fontSize: "11.5px", padding: "4px 9px" }}
                  >
                    Save note
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PracticeCard({
  tenantId,
  view,
  fetcher,
  onSaved,
  alwaysOpen = false,
  onSaveAndNext,
  selected = false,
  onToggleSelect,
  onOpenFindingDetail,
  remediation,
}: {
  readonly tenantId: string;
  readonly view: SspPracticeView;
  readonly fetcher?: Fetcher;
  readonly onSaved: () => void;
  readonly alwaysOpen?: boolean;
  readonly onSaveAndNext?: () => void;
  readonly selected?: boolean;
  readonly onToggleSelect?: (practiceId: string, shiftKey: boolean) => void;
  readonly onOpenFindingDetail?: (selection: SspFindingDrawerSelection) => void;
  readonly remediation?: SspRemediationBridge;
}): ReactElement {
  const [open, setOpen] = useState(alwaysOpen);
  const [answer, setAnswer] = useState<SspPracticeResponseInput>(() => initialAnswer(view));
  const [evidenceText, setEvidenceText] = useState(() => initialAnswer(view).evidence.join("\n"));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const formRef = useRef<HTMLDivElement | null>(null);
  const { practice, automated } = view;
  const isOpen = alwaysOpen || open;
  const sprsWeight = SSP_SPRS_WEIGHTS[practice.id] ?? 0;

  useEffect(() => {
    const next = initialAnswer(view);
    setAnswer(next);
    setEvidenceText(next.evidence.join("\n"));
  }, [view]);

  const practiceActions = useMemo(() => {
    if (!remediation?.enabled) return [];
    const collected: RemediationActionItem[] = [];
    for (const rawId of automated.checkIds) {
      const list = remediation.actionsByCheck.get(registryCheckOf(rawId));
      if (list) collected.push(...list);
    }
    return collected;
  }, [remediation, automated.checkIds]);

  const hasAutoFix = useMemo(
    () =>
      Boolean(
        remediation?.enabled &&
          GAP_STATUSES.includes(view.effectiveStatus) &&
          automated.checkIds.some((id) => remediation.autoFixChecks.has(registryCheckOf(id))),
      ),
    [remediation, view.effectiveStatus, automated.checkIds],
  );

  const remediationItem = useMemo<WorksheetRemediationItem>(() => {
    const isExcluded = view.effectiveStatus === "not-applicable";
    return {
      controlId: practice.id,
      checkIds: automated.checkIds,
      findings: automated.findings,
      checkContexts: view.checkContexts,
      assessmentSections: view.assessmentSections,
      needsRemediation: GAP_STATUSES.includes(view.effectiveStatus) && automated.checkIds.length > 0,
      excluded: isExcluded
        ? {
            label: "Not applicable",
            tone: "neutral",
            description:
              "This CMMC practice is marked Not applicable for this tenant. Clear or change the status below to re-enable guided remediation.",
          }
        : null,
      stillOpenStatusLabel: STATUS_LABELS[view.effectiveStatus],
    };
  }, [practice.id, automated, view.checkContexts, view.assessmentSections, view.effectiveStatus]);

  async function save(advanceAfter = false): Promise<void> {
    setSaving(true);
    setMessage(null);
    try {
      const evidence = evidenceText.split("\n").map((line) => line.trim()).filter((line) => line !== "");
      await saveSspPractice(tenantId, practice.id, { ...answer, evidence }, fetcher);
      setMessage("Saved.");
      onSaved();
      if (advanceAfter && onSaveAndNext) onSaveAndNext();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  async function clear(): Promise<void> {
    setSaving(true);
    setMessage(null);
    try {
      await clearSspPractice(tenantId, practice.id, fetcher);
      onSaved();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  const rollup = checkRollupText(automated.findings);
  const feedback = remediation?.feedbackByPractice.get(practice.id) ?? null;

  return (
    <article
      style={{
        ...cardStyle,
        ...(selected ? { border: "1px solid var(--accent)" } : {}),
      }}
      data-testid={`practice-${practice.id}`}
    >
      <div style={{ display: "flex", gap: "10px", alignItems: "flex-start", width: "100%" }}>
        {onToggleSelect && (
          <input
            type="checkbox"
            checked={selected}
            aria-label={`Select ${practice.cmmcId}`}
            data-testid={`ssp-select-${practice.id}`}
            style={{ marginTop: "3px", cursor: "pointer" }}
            onChange={(event) => onToggleSelect(practice.id, (event.nativeEvent as MouseEvent).shiftKey)}
          />
        )}
        <button
          type="button"
          onClick={() => !alwaysOpen && setOpen(!open)}
          aria-expanded={isOpen}
          style={{
            all: "unset",
            cursor: alwaysOpen ? "default" : "pointer",
            display: "flex",
            gap: "12px",
            alignItems: "flex-start",
            width: "100%",
            flexWrap: "wrap",
          }}
        >
          <span style={{ fontFamily: "var(--font-mono, monospace)", fontWeight: 700, minWidth: "120px" }}>
            {practice.cmmcId}
          </span>
          <span style={{ flex: "1 1 320px" }}>{practice.requirement}</span>
          <span style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center" }}>
            <span style={pillStyle(statusTone(view.effectiveStatus))} data-testid={`ssp-status-${practice.id}`}>
              {STATUS_LABELS[view.effectiveStatus]}
            </span>
            {sprsWeight > 0 && (
              <span style={pillStyle(sprsWeight === 5 ? "warn" : "neutral")} data-testid={`ssp-weight-${practice.id}`}>
                {sprsWeight} pt{sprsWeight === 1 ? "" : "s"}
              </span>
            )}
            {practice.level1Id && <span style={pillStyle("accent")}>Level 1</span>}
            {hasAutoFix && <span style={pillStyle("accent")}>Auto-fix</span>}
            {automated.outcome === "not-licensed" && <span style={pillStyle("warn")}>Not licensed</span>}
            {rollup && (
              <span style={{ fontSize: "12px", color: "var(--text-soft)" }} data-testid={`ssp-rollup-${practice.id}`}>
                {rollup}
              </span>
            )}
            <span style={pillStyle("neutral")}>{RESPONSIBILITY_LABELS[view.effectiveResponsibility]}</span>
            {view.objectives && view.objectives.total > 0 && (
              <span
                style={pillStyle(
                  view.objectives.notMet > 0
                    ? "danger"
                    : view.objectives.met === view.objectives.total
                      ? "ok"
                      : "neutral",
                )}
                data-testid={`ssp-objectives-pill-${practice.id}`}
              >
                800-171A: {view.objectives.met}/{view.objectives.total}
              </span>
            )}
            {view.statusSource === "response" && <span style={pillStyle("neutral")}>Answered</span>}
          </span>
        </button>
      </div>

      {isOpen && (
        <div style={{ marginTop: "14px", display: "flex", flexDirection: "column", gap: "14px" }}>
          {practice.question && (
            <div style={noticeStyle}>
              <div style={{ fontWeight: 600 }}>{practice.question}</div>
              {practice.evidenceHint && <div style={mutedStyle}>Evidence: {practice.evidenceHint}</div>}
            </div>
          )}
          {practice.inheritanceNote && <div style={mutedStyle}>Inheritance: {practice.inheritanceNote}</div>}

          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <div style={{ fontSize: "13px", fontWeight: 600 }}>{OUTCOME_LABELS[automated.outcome] ?? automated.outcome}</div>
            {automated.findings.length > 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                {automated.findings.map((finding) => (
                  <div
                    key={`${finding.runId ?? "run"}:${finding.checkId}`}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      gap: "10px",
                      flexWrap: "wrap",
                      padding: "8px 10px",
                      border: "1px solid var(--border)",
                      borderRadius: "6px",
                      background: "var(--surface)",
                      fontSize: "13px",
                    }}
                  >
                    <div style={{ display: "flex", flexDirection: "column", gap: "3px", flex: "1 1 280px" }}>
                      <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                        <span style={{ fontFamily: "var(--font-mono, monospace)", fontWeight: 700 }}>{finding.checkId}</span>
                        <span style={pillStyle(findingStatusTone(finding.status))}>{finding.status}</span>
                        {finding.controlName && <span style={{ fontWeight: 600 }}>{finding.controlName}</span>}
                      </div>
                      {finding.currentValue && (
                        <div style={mutedStyle}>Current: {finding.currentValue}</div>
                      )}
                      {finding.recommendedValue && (
                        <div style={mutedStyle}>Recommended: {finding.recommendedValue}</div>
                      )}
                    </div>
                    {onOpenFindingDetail && (
                      <button
                        type="button"
                        style={{ ...buttonStyle, fontSize: "12px", padding: "4px 10px" }}
                        onClick={() => onOpenFindingDetail({ view, finding })}
                        data-testid={`ssp-finding-detail-${finding.checkId}`}
                      >
                        Details &amp; evidence
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ) : automated.checkIds.length > 0 ? (
              <div style={mutedStyle}>Mapped checks: {automated.checkIds.join(", ")}. Run an assessment to see results.</div>
            ) : null}
          </div>

          {remediation?.enabled && (
            <InlineRemediationPanel
              tenantId={remediation.m365TenantId}
              item={remediationItem}
              planId={remediation.planId}
              planStale={remediation.planStale}
              planGenerating={remediation.planGenerating}
              actions={practiceActions}
              actionInputsByCheck={remediation.actionInputsByCheck}
              allowedChecks={remediation.allowedChecks}
              showAllowlistToggle
              canPlan={remediation.canPlan}
              canApply={remediation.canApply}
              canCreateRun={remediation.canCreateRun}
              directories={remediation.directories}
              onEnsureDirectory={remediation.onEnsureDirectory}
              onRetryDirectory={remediation.onRetryDirectory}
              onGeneratePlan={remediation.onGeneratePlan}
              onToggleAllowlist={remediation.onToggleAllowlist}
              onInputSaved={remediation.onInputSaved}
              onOpenApply={remediation.onOpenApply}
              onVerifyAction={remediation.onVerifyAction}
              verifyingActionId={remediation.verifyingActionId}
              pendingActions={remediation.pendingActions}
              feedback={feedback}
              onReassessSections={remediation.onReassessSections}
              reassessing={remediation.reassessing}
              onExcludeControl={() => {
                setAnswer((prev) => ({ ...prev, implementationStatus: "not-applicable" }));
                formRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
              }}
              excludeButtonLabel="Mark Not Applicable / POA&M…"
              testIdPrefix="ssp"
              fetcher={fetcher}
            />
          )}

          {view.objectives && view.objectives.items.length > 0 && (
            <SspObjectivesPanel
              tenantId={tenantId}
              practiceId={practice.id}
              summary={view.objectives}
              fetcher={fetcher}
              onSaved={onSaved}
            />
          )}

          <div ref={formRef} style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            <div style={gridStyle}>
              <label style={labelStyle}>
                Implementation status
                <select
                  style={inputStyle}
                  value={answer.implementationStatus}
                  onChange={(event) => setAnswer({ ...answer, implementationStatus: event.target.value as SspImplementationStatus })}
                >
                  {SSP_IMPLEMENTATION_STATUSES.map((status) => (
                    <option key={status} value={status}>{STATUS_LABELS[status]}</option>
                  ))}
                </select>
              </label>
              <label style={labelStyle}>
                Responsibility
                <select
                  style={inputStyle}
                  value={answer.responsibility}
                  onChange={(event) => setAnswer({ ...answer, responsibility: event.target.value as SspResponsibility })}
                >
                  {SSP_RESPONSIBILITIES.map((value) => (
                    <option key={value} value={value}>{RESPONSIBILITY_LABELS[value]}</option>
                  ))}
                </select>
              </label>
              <label style={labelStyle}>
                Owner
                <input style={inputStyle} value={answer.owner ?? ""} onChange={(event) => setAnswer({ ...answer, owner: event.target.value || null })} />
              </label>
              <label style={labelStyle}>
                Planned completion (POA&amp;M)
                <input
                  type="date"
                  style={inputStyle}
                  value={answer.plannedCompletion ?? ""}
                  onChange={(event) => setAnswer({ ...answer, plannedCompletion: event.target.value || null })}
                />
              </label>
            </div>
            <label style={labelStyle}>
              How this practice is implemented
              <textarea
                style={{ ...inputStyle, minHeight: "90px", resize: "vertical" }}
                value={answer.narrative}
                onChange={(event) => setAnswer({ ...answer, narrative: event.target.value })}
              />
            </label>
            <label style={labelStyle}>
              Evidence (one reference per line)
              <textarea
                style={{ ...inputStyle, minHeight: "56px", resize: "vertical" }}
                value={evidenceText}
                onChange={(event) => setEvidenceText(event.target.value)}
              />
            </label>
            <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
              <button type="button" style={primaryButtonStyle} disabled={saving} onClick={() => void save(false)}>
                {saving ? "Saving…" : "Save answer"}
              </button>
              {onSaveAndNext && (
                <button
                  type="button"
                  style={buttonStyle}
                  disabled={saving}
                  onClick={() => void save(true)}
                  data-testid={`ssp-save-next-${practice.id}`}
                >
                  {saving ? "Saving…" : "Save & next gap →"}
                </button>
              )}
              {view.response && (
                <button type="button" style={buttonStyle} disabled={saving} onClick={() => void clear()}>
                  Clear answer
                </button>
              )}
              {message && <span style={mutedStyle} role="status">{message}</span>}
            </div>
          </div>
        </div>
      )}
    </article>
  );
}

export interface SspQuestionnaireProps {
  readonly tenantId: string;
  readonly fetcher?: Fetcher;
  readonly canPlan?: boolean;
  readonly canApply?: boolean;
  readonly canCreateRun?: boolean;
  readonly enableRemediation?: boolean;
}

export function SspQuestionnaire({
  tenantId,
  fetcher,
  canPlan = false,
  canApply = false,
  canCreateRun = false,
  enableRemediation = false,
}: SspQuestionnaireProps): ReactElement {
  const [view, setView] = useState<SspDocumentView | null>(null);
  const viewRef = useRef<SspDocumentView | null>(null);
  viewRef.current = view;
  const [error, setError] = useState<string | null>(null);
  const [family, setFamily] = useState<SspFamily | "all">("all");
  const [level, setLevel] = useState<LevelFilter>("all");
  const [filter, setFilter] = useState<PracticeFilter>("all");
  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"list" | "walkthrough">("list");
  const [activePracticeId, setActivePracticeId] = useState<string | null>(null);
  const [detailDrawer, setDetailDrawer] = useState<SspFindingDrawerSelection | null>(null);

  // Bulk selection state
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const lastClickedIdRef = useRef<string | null>(null);
  const [bulkStatus, setBulkStatus] = useState<SspImplementationStatus | "clear">("implemented");
  const [bulkResponsibility, setBulkResponsibility] = useState<SspResponsibility | "keep">("keep");
  const [bulkOwner, setBulkOwner] = useState("");
  const [bulkPlannedDate, setBulkPlannedDate] = useState("");
  const [bulkNarrative, setBulkNarrative] = useState("");
  const [bulkSaving, setBulkSaving] = useState(false);
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);

  const load = useCallback(async (): Promise<SspDocumentView | null> => {
    try {
      setError(null);
      const loaded = await getSsp(tenantId, fetcher);
      setView(loaded);
      return loaded;
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
      return null;
    }
  }, [tenantId, fetcher]);

  useEffect(() => {
    setDetailDrawer(null);
    setSelectedIds(new Set());
    void load();
  }, [load]);

  const remediationRequested = enableRemediation || canPlan || canApply || canCreateRun;
  // `tenantId` is the SSP scope (often a Client ID); remediation plans and re-assess runs
  // target a real M365 tenant of that scope, the CUI enclave first (T-0998).
  const m365 = useScopeM365Tenant(tenantId, { frameworkId: "cmmc", fetcher });
  const remediationEnabled = remediationRequested && Boolean(m365.tenantId);

  const rem = useWorksheetRemediation<SspDocumentView>({
    tenantId: m365.tenantId,
    enabled: remediationEnabled,
    canPlan,
    canApply,
    canCreateRun,
    latestRunId: view?.latestRunId ?? null,
    fetcher,
    onReloadWorksheet: load,
    resolveAffectedControls: (checkId) => {
      const practices = viewRef.current?.practices ?? [];
      return practices
        .filter((item) => item.automated.checkIds.some((id) => registryCheckOf(id) === checkId))
        .map((item) => ({
          controlId: item.practice.id,
          assessmentSections: item.assessmentSections ?? [],
        }));
    },
    resolvePostReassessOutcome: (tracked, updatedView) => {
      const entry = updatedView.practices.find((item) => item.practice.id === tracked.controlId);
      if (!entry) return null;
      const passed = entry.effectiveStatus === "implemented" || entry.automated.outcome === "pass";
      return {
        passed,
        summaryText: passed
          ? `${entry.practice.cmmcId} confirmed passing.`
          : `${entry.practice.cmmcId} still reports ${STATUS_LABELS[entry.effectiveStatus]} — expand card to see remaining check(s).`,
      };
    },
  });

  const profile = useMemo<SspSystemProfileInput>(() => {
    if (!view?.profile) return EMPTY_PROFILE;
    const { tenantId: _tenant, updatedAt: _at, updatedBy: _by, ...rest } = view.profile;
    return rest;
  }, [view?.profile]);

  const shown = useMemo(
    () =>
      view
        ? filterPractices(view.practices, family, filter, {
            search,
            level,
            autoFixChecks: rem.autoFixChecks,
            missingInputChecks: rem.missingInputChecks,
          })
        : [],
    [view, family, filter, search, level, rem.autoFixChecks, rem.missingInputChecks],
  );

  const activeIndex = useMemo(() => {
    if (shown.length === 0) return -1;
    if (!activePracticeId) return 0;
    const found = shown.findIndex((item) => item.practice.id === activePracticeId);
    return found >= 0 ? found : 0;
  }, [shown, activePracticeId]);

  const stepTo = (index: number): void => {
    if (index >= 0 && index < shown.length) {
      setActivePracticeId(shown[index]!.practice.id);
    }
  };

  const stepToNextGap = (): void => {
    if (shown.length === 0) return;
    for (let offset = 1; offset <= shown.length; offset += 1) {
      const idx = (Math.max(activeIndex, 0) + offset) % shown.length;
      if (GAP_STATUSES.includes(shown[idx]!.effectiveStatus)) {
        setActivePracticeId(shown[idx]!.practice.id);
        return;
      }
    }
    if (activeIndex + 1 < shown.length) stepTo(activeIndex + 1);
  };

  if (error) return <div style={pageStyle} role="alert">{error}</div>;
  if (!view) return <div style={pageStyle}>Loading the SSP questionnaire…</div>;

  const { summary } = view;
  const resolvedCount = summary.byStatus.implemented + summary.byStatus["not-applicable"];
  const resolvedPct = summary.total > 0 ? Math.round((resolvedCount / summary.total) * 100) : 0;
  const latestRunId = view.latestRunId ?? view.practices.find((p) => p.automated.runId)?.automated.runId ?? null;

  const remediationBridge: SspRemediationBridge = {
    enabled: rem.enabled,
    m365TenantId: m365.tenantId,
    planId: rem.planId,
    planStale: rem.planStale,
    planGenerating: rem.planGenerating,
    actionsByCheck: rem.actionsByCheck,
    actionInputsByCheck: rem.actionInputsByCheck,
    allowedChecks: rem.allowedChecks,
    autoFixChecks: rem.autoFixChecks,
    canPlan,
    canApply,
    canCreateRun,
    directories: rem.directories,
    onEnsureDirectory: rem.ensureDirectory,
    onRetryDirectory: rem.retryDirectory,
    onGeneratePlan: rem.handleGeneratePlan,
    onToggleAllowlist: rem.handleToggleAllowlist,
    onInputSaved: rem.handleInputSaved,
    onOpenApply: (actions, dryRun) => rem.setApplyModal({ actions, dryRun }),
    onVerifyAction: rem.handleVerifyAction,
    verifyingActionId: rem.verifyingActionId,
    pendingActions: rem.pendingActionsMap,
    feedbackByPractice: rem.remediationFeedback,
    onReassessSections: rem.handleReassessSections,
    reassessing: rem.activeReassess !== null,
  };

  const toggleSelectPractice = (practiceId: string, shiftKey: boolean): void => {
    setBulkMessage(null);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastClickedIdRef.current) {
        const startIdx = shown.findIndex((item) => item.practice.id === lastClickedIdRef.current);
        const endIdx = shown.findIndex((item) => item.practice.id === practiceId);
        if (startIdx >= 0 && endIdx >= 0) {
          const [lo, hi] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
          for (let i = lo; i <= hi; i += 1) next.add(shown[i]!.practice.id);
          lastClickedIdRef.current = practiceId;
          return next;
        }
      }
      if (next.has(practiceId)) next.delete(practiceId);
      else next.add(practiceId);
      lastClickedIdRef.current = practiceId;
      return next;
    });
  };

  const shownGapIds = shown.filter((item) => GAP_STATUSES.includes(item.effectiveStatus)).map((item) => item.practice.id);
  const shownAutoFixIds = shown
    .filter(
      (item) =>
        GAP_STATUSES.includes(item.effectiveStatus) &&
        item.automated.checkIds.some((id) => rem.autoFixChecks.has(registryCheckOf(id))),
    )
    .map((item) => item.practice.id);

  const selectedAutoActions: RemediationActionItem[] = [];
  let selectedMissingInputCount = 0;
  if (remediationEnabled && selectedIds.size > 0) {
    const seenChecks = new Set<string>();
    for (const item of view.practices) {
      if (!selectedIds.has(item.practice.id) || !GAP_STATUSES.includes(item.effectiveStatus)) continue;
      let practiceHasMissing = false;
      for (const rawCheck of item.automated.checkIds) {
        const base = registryCheckOf(rawCheck);
        if (seenChecks.has(base)) continue;
        const list = rem.actionsByCheck.get(base) ?? [];
        const autoAction = list.find(
          (a) => a.mode === "auto" && a.classification !== "undetermined" && a.result?.["validated"] === true,
        );
        if (!autoAction) continue;
        if (rem.pendingActionsMap.has(autoAction.id)) continue;
        if (rem.missingInputChecks.has(base)) {
          practiceHasMissing = true;
          continue;
        }
        seenChecks.add(base);
        selectedAutoActions.push(autoAction);
      }
      if (practiceHasMissing) selectedMissingInputCount += 1;
    }
  }

  async function applyBulkUpdate(): Promise<void> {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    setBulkSaving(true);
    setBulkMessage(null);
    try {
      if (bulkStatus === "clear") {
        await saveSspPracticesBulk(tenantId, { practiceIds: ids, implementationStatus: null }, fetcher);
        setBulkMessage(`Cleared recorded answers on ${ids.length} practice${ids.length === 1 ? "" : "s"}.`);
      } else {
        await saveSspPracticesBulk(
          tenantId,
          {
            practiceIds: ids,
            implementationStatus: bulkStatus,
            ...(bulkResponsibility !== "keep" ? { responsibility: bulkResponsibility } : {}),
            ...(bulkNarrative.trim() !== "" ? { narrative: bulkNarrative.trim() } : {}),
            ...(bulkOwner.trim() !== "" ? { owner: bulkOwner.trim() } : {}),
            ...(bulkPlannedDate !== "" ? { plannedCompletion: bulkPlannedDate } : {}),
          },
          fetcher,
        );
        setBulkMessage(`Updated ${ids.length} practice${ids.length === 1 ? "" : "s"} to "${STATUS_LABELS[bulkStatus]}".`);
      }
      setSelectedIds(new Set());
      setBulkOwner("");
      setBulkPlannedDate("");
      setBulkNarrative("");
      await load();
    } catch (bulkError) {
      setBulkMessage(bulkError instanceof Error ? bulkError.message : String(bulkError));
    } finally {
      setBulkSaving(false);
    }
  }

  const activeItem = activeIndex >= 0 ? shown[activeIndex] ?? null : null;

  const drawerDecisionSummary: WorksheetDecisionSummary | null = detailDrawer?.view.response
    ? {
        title: "Recorded SSP answer",
        statusLabel: STATUS_LABELS[detailDrawer.view.response.implementationStatus],
        updatedBy: detailDrawer.view.response.updatedBy,
        updatedAt: detailDrawer.view.response.updatedAt,
        noteLabel: "Implementation narrative",
        note: detailDrawer.view.response.narrative || null,
        evidence: detailDrawer.view.response.evidence,
        owner: detailDrawer.view.response.owner,
        extraRows: [
          ["Responsibility", RESPONSIBILITY_LABELS[detailDrawer.view.response.responsibility]],
          ...(detailDrawer.view.response.plannedCompletion
            ? [["Planned completion (POA&M)", detailDrawer.view.response.plannedCompletion] as const]
            : []),
        ],
      }
    : null;

  return (
    <div style={pageStyle}>
      <header style={{ display: "flex", justifyContent: "space-between", gap: "16px", flexWrap: "wrap", alignItems: "flex-end" }}>
        <div>
          <h1 style={{ fontSize: "24px", margin: 0 }}>CMMC Level 2 System Security Plan</h1>
          <p style={{ ...mutedStyle, margin: "4px 0 0" }} data-testid="ssp-headline">
            {view.tenantName ? `${view.tenantName} · ` : ""}
            NIST SP 800-171 Rev. 2 · {summary.byStatus.implemented} of {summary.total} implemented ·{" "}
            {summary.unanswered} need an answer · Level 1: {summary.level1Implemented} of {summary.level1Total}
          </p>
        </div>
        <div data-testid="sprs-score" style={{ ...cardStyle, padding: "10px 16px", display: "flex", gap: "14px", alignItems: "baseline" }}>
          <span style={{ fontSize: "26px", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{summary.sprs.score}</span>
          <span style={mutedStyle}>
            SPRS score of 110 ·{" "}
            {summary.sprs.meetsConditionalThreshold ? "meets" : "below"} the CMMC threshold of {summary.sprs.conditionalThreshold}
            {summary.sprs.unassessedPoints > 0 ? ` · ${summary.sprs.unassessedPoints} pts from unassessed practices` : ""}
          </span>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <a style={primaryButtonStyle as CSSProperties} href={sspDocumentHref(tenantId, "docx")} download>
            Download SSP (Word)
          </a>
          <a style={linkButtonStyle} href={sspDocumentHref(tenantId, "html")} target="_blank" rel="noreferrer">
            Open SSP (HTML)
          </a>
          {remediationRequested && <M365TenantPicker state={m365} testIdPrefix="ssp" />}
        </div>
      </header>

      {latestRunId === null && (
        <div style={{ ...cardStyle, ...noticeStyle }} role="note">
          This tenant has no finished assessment yet. Run one to populate automated M365 evidence; process, physical, and inherited practices can be recorded below.
        </div>
      )}

      <section aria-labelledby="ssp-summary-heading" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <h2 id="ssp-summary-heading" style={{ fontSize: "17px", margin: 0 }}>Readiness overview</h2>
        <div style={tileGridStyle}>
          <Tile label="Implemented" value={`${summary.byStatus.implemented} of ${summary.total}`} />
          {summary.objectives && (
            <Tile
              label="800-171A Objectives"
              value={`${summary.objectives.met} / ${summary.objectives.total}`}
              sub={`${summary.objectives.completionPercent}% met · ${summary.objectives.notMet} not met`}
            />
          )}
          <Tile label="Partially implemented" value={String(summary.byStatus["partially-implemented"])} />
          <Tile label="Planned (POA&M)" value={String(summary.byStatus.planned)} />
          <Tile label="Not implemented" value={String(summary.byStatus["not-implemented"])} />
          <Tile label="Needs an answer" value={String(summary.unanswered)} />
          <Tile label="Not applicable" value={String(summary.byStatus["not-applicable"])} />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: "12px", color: "var(--text-soft)" }}>
            <span>CMMC practice coverage (implemented + not applicable)</span>
            <span style={{ fontVariantNumeric: "tabular-nums", fontWeight: 600 }}>
              {resolvedCount} of {summary.total} ({resolvedPct}%)
            </span>
          </div>
          <div
            style={{
              height: "8px",
              borderRadius: "999px",
              background: "var(--track, var(--surface))",
              border: "1px solid var(--border)",
              overflow: "hidden",
            }}
            aria-label={`CMMC practice coverage: ${resolvedPct}%`}
          >
            <div
              style={{
                width: `${resolvedPct}%`,
                height: "100%",
                background: "var(--accent)",
                transition: "width 0.2s ease",
              }}
            />
          </div>
        </div>

        {remediationEnabled && latestRunId !== null && (
          <div
            style={{ display: "flex", gap: "12px", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}
            data-testid="ssp-plan-bar"
          >
            <span style={mutedStyle}>
              {rem.planGenerating || rem.activeReassess
                ? rem.activeReassess
                  ? `Re-assessing ${rem.activeReassess.sections.join(", ")} — remediation plan will sync automatically…`
                  : "Syncing remediation plan with latest assessment…"
                : rem.plan
                  ? `${rem.planStale ? "Remediation plan out of date" : "Remediation plan ready"} (${rem.plan.plan.createdAt.slice(0, 16).replace("T", " ")} UTC) · ${rem.autoFixChecks.size} validated auto-fix${rem.autoFixChecks.size === 1 ? "" : "es"}${
                      rem.planInputs && rem.planInputs.missingCount > 0 ? ` · ${rem.planInputs.missingCount} waiting on inputs` : ""
                    }`
                  : "No remediation plan loaded yet"}
            </span>
            <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
              {canCreateRun && (
                <label
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    fontSize: "12px",
                    color: "var(--text-soft)",
                    cursor: "pointer",
                    userSelect: "none",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={rem.autoReassess}
                    onChange={(event) => rem.setAutoReassess(event.target.checked)}
                    data-testid="ssp-auto-reassess-toggle"
                  />
                  Auto re-assess after fixes
                </label>
              )}
              {canPlan && (
                <button
                  type="button"
                  style={(!rem.plan || rem.planStale) && !rem.activeReassess && !rem.planGenerating ? primaryButtonStyle : buttonStyle}
                  disabled={rem.planGenerating || rem.activeReassess !== null}
                  onClick={() => void rem.handleGeneratePlan()}
                  data-testid="ssp-refresh-plan-button"
                >
                  {rem.planGenerating ? "Syncing plan…" : rem.plan ? "Refresh remediation plan" : "Prepare remediation plan"}
                </button>
              )}
            </div>
          </div>
        )}

        {rem.remediationNotice && (
          <div style={{ ...cardStyle, ...noticeStyle, padding: "10px 14px" }} role="status" data-testid="ssp-remediation-notice">
            {rem.remediationNotice}
          </div>
        )}
      </section>

      {remediationEnabled && canCreateRun && rem.pendingReassess && rem.pendingReassess.sections.length > 0 && !rem.activeReassess && (
        <PendingReassessBanner
          sections={rem.pendingReassess.sections}
          trackedChecks={rem.pendingReassess.trackedChecks}
          canPlan={canPlan}
          disabled={rem.hasPendingApply}
          onReassessNow={() => void rem.handleReassessPending()}
          onDismiss={rem.clearPendingReassess}
          testIdPrefix="ssp"
        />
      )}

      <ProfileEditor tenantId={tenantId} initial={profile} fetcher={fetcher} onSaved={() => void load()} />

      <section aria-labelledby="ssp-practices-heading" style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "flex-end" }}>
          <h2 id="ssp-practices-heading" style={{ fontSize: "17px", margin: 0, flex: "1 1 auto" }}>
            Practices ({shown.length})
          </h2>

          <div style={{ display: "flex", gap: "4px" }} role="group" aria-label="View mode">
            <button
              type="button"
              style={viewMode === "list" ? primaryButtonStyle : buttonStyle}
              onClick={() => setViewMode("list")}
              data-testid="mode-list"
            >
              List view
            </button>
            <button
              type="button"
              style={viewMode === "walkthrough" ? primaryButtonStyle : buttonStyle}
              onClick={() => {
                setViewMode("walkthrough");
                if (shown.length > 0 && !activePracticeId) {
                  const firstGap = shown.find((item) => GAP_STATUSES.includes(item.effectiveStatus)) ?? shown[0];
                  if (firstGap) setActivePracticeId(firstGap.practice.id);
                }
              }}
              data-testid="mode-walkthrough"
            >
              Walkthrough
            </button>
          </div>

          <label style={labelStyle}>
            Search
            <input
              type="search"
              style={{ ...inputStyle, minWidth: "180px" }}
              placeholder="CMMC ID, requirement, check…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <label style={labelStyle}>
            Family
            <select style={inputStyle} value={family} onChange={(event) => setFamily(event.target.value as SspFamily | "all")}>
              <option value="all">All families</option>
              {(Object.keys(SSP_FAMILIES) as SspFamily[]).map((key) => (
                <option key={key} value={key}>{`${key} — ${SSP_FAMILIES[key]}`}</option>
              ))}
            </select>
          </label>
          <label style={labelStyle}>
            Level
            <select style={inputStyle} value={level} onChange={(event) => setLevel(event.target.value as LevelFilter)}>
              <option value="all">All levels</option>
              <option value="l1">Level 1 (FAR 52.204-21)</option>
              <option value="l2-only">Level 2 only</option>
            </select>
          </label>
          <label style={labelStyle}>
            Show
            <select style={inputStyle} value={filter} onChange={(event) => setFilter(event.target.value as PracticeFilter)}>
              <option value="all">All practices</option>
              <option value="needs-answer">Needs an answer</option>
              <option value="gaps">Gaps (POA&amp;M)</option>
              <option value="auto-fixable">Has validated automated fix</option>
              <option value="needs-inputs">Needs tenant inputs</option>
              <option value="not-licensed">Not licensed</option>
              <option value="answered">Answered</option>
            </select>
          </label>
        </div>

        {shown.length === 0 && <div style={mutedStyle}>No practice matches this filter.</div>}

        {viewMode === "walkthrough" && activeItem && (
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }} data-testid="ssp-walkthrough-view">
            <div
              style={{
                ...cardStyle,
                padding: "10px 16px",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "12px",
                flexWrap: "wrap",
              }}
            >
              <span style={{ fontSize: "13px", fontWeight: 600, fontVariantNumeric: "tabular-nums" }} data-testid="walkthrough-counter">
                {activeIndex + 1} of {shown.length} · {activeItem.practice.family} ({SSP_FAMILIES[activeItem.practice.family]})
              </span>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  style={buttonStyle}
                  disabled={activeIndex <= 0}
                  onClick={() => stepTo(activeIndex - 1)}
                  data-testid="walkthrough-prev"
                >
                  ← Previous
                </button>
                <button
                  type="button"
                  style={buttonStyle}
                  disabled={activeIndex >= shown.length - 1}
                  onClick={() => stepTo(activeIndex + 1)}
                  data-testid="walkthrough-next"
                >
                  Next →
                </button>
                <button
                  type="button"
                  style={primaryButtonStyle}
                  onClick={stepToNextGap}
                  data-testid="walkthrough-next-open"
                >
                  Next gap →
                </button>
              </div>
            </div>

            <PracticeCard
              key={activeItem.practice.id}
              tenantId={tenantId}
              view={activeItem}
              fetcher={fetcher}
              onSaved={() => void load()}
              alwaysOpen
              onSaveAndNext={stepToNextGap}
              onOpenFindingDetail={setDetailDrawer}
              remediation={remediationBridge}
            />
          </div>
        )}

        {viewMode === "list" && shown.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
            <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }} data-testid="ssp-select-toolbar">
              <button
                type="button"
                style={{ ...buttonStyle, fontSize: "12px", padding: "4px 10px" }}
                onClick={() => {
                  setBulkMessage(null);
                  setSelectedIds(new Set(shown.map((item) => item.practice.id)));
                }}
                data-testid="ssp-bulk-select-all"
              >
                Select all shown ({shown.length})
              </button>
              {shownGapIds.length > 0 && (
                <button
                  type="button"
                  style={{ ...buttonStyle, fontSize: "12px", padding: "4px 10px" }}
                  onClick={() => {
                    setBulkMessage(null);
                    setSelectedIds(new Set(shownGapIds));
                  }}
                  data-testid="ssp-bulk-select-gaps"
                >
                  Select gaps ({shownGapIds.length})
                </button>
              )}
              {remediationEnabled && shownAutoFixIds.length > 0 && (
                <button
                  type="button"
                  style={{ ...buttonStyle, fontSize: "12px", padding: "4px 10px" }}
                  onClick={() => {
                    setBulkMessage(null);
                    setSelectedIds(new Set(shownAutoFixIds));
                  }}
                  data-testid="ssp-bulk-select-autofix"
                >
                  Select auto-fixable ({shownAutoFixIds.length})
                </button>
              )}
              {selectedIds.size > 0 && (
                <button
                  type="button"
                  style={{ ...buttonStyle, fontSize: "12px", padding: "4px 10px" }}
                  onClick={() => setSelectedIds(new Set())}
                  data-testid="ssp-bulk-clear-selection"
                >
                  Clear selection ({selectedIds.size})
                </button>
              )}
              <span style={mutedStyle}>Tip: tick boxes (or Shift-click) to update multiple practices at once.</span>
            </div>

            {selectedIds.size > 0 && (
              <div
                style={{
                  ...cardStyle,
                  border: "1px solid var(--accent)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "10px",
                }}
                data-testid="ssp-bulk-bar"
              >
                <strong style={{ fontSize: "14px" }}>
                  Bulk update for {selectedIds.size} selected practice{selectedIds.size === 1 ? "" : "s"}
                </strong>

                <div style={gridStyle}>
                  <label style={labelStyle}>
                    Status
                    <select
                      style={inputStyle}
                      value={bulkStatus}
                      onChange={(event) => setBulkStatus(event.target.value as SspImplementationStatus | "clear")}
                      data-testid="ssp-bulk-status-select"
                    >
                      {SSP_IMPLEMENTATION_STATUSES.map((status) => (
                        <option key={status} value={status}>{STATUS_LABELS[status]}</option>
                      ))}
                      <option value="clear">Clear recorded answers</option>
                    </select>
                  </label>
                  {bulkStatus !== "clear" && (
                    <>
                      <label style={labelStyle}>
                        Responsibility
                        <select
                          style={inputStyle}
                          value={bulkResponsibility}
                          onChange={(event) => setBulkResponsibility(event.target.value as SspResponsibility | "keep")}
                          data-testid="ssp-bulk-responsibility-select"
                        >
                          <option value="keep">Keep existing / default</option>
                          {SSP_RESPONSIBILITIES.map((val) => (
                            <option key={val} value={val}>{RESPONSIBILITY_LABELS[val]}</option>
                          ))}
                        </select>
                      </label>
                      <label style={labelStyle}>
                        Owner (optional)
                        <input
                          type="text"
                          style={inputStyle}
                          placeholder="Leave blank to keep existing"
                          value={bulkOwner}
                          onChange={(event) => setBulkOwner(event.target.value)}
                          data-testid="ssp-bulk-owner-input"
                        />
                      </label>
                      <label style={labelStyle}>
                        Planned completion (optional)
                        <input
                          type="date"
                          style={inputStyle}
                          value={bulkPlannedDate}
                          onChange={(event) => setBulkPlannedDate(event.target.value)}
                          data-testid="ssp-bulk-date-input"
                        />
                      </label>
                    </>
                  )}
                </div>

                {bulkStatus !== "clear" && (
                  <label style={labelStyle}>
                    Implementation narrative (optional)
                    <input
                      type="text"
                      style={inputStyle}
                      placeholder="Leave blank to keep existing narratives"
                      value={bulkNarrative}
                      onChange={(event) => setBulkNarrative(event.target.value)}
                      data-testid="ssp-bulk-narrative-input"
                    />
                  </label>
                )}

                <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    style={bulkSaving ? { ...primaryButtonStyle, opacity: 0.45, cursor: "not-allowed" } : primaryButtonStyle}
                    disabled={bulkSaving}
                    onClick={() => void applyBulkUpdate()}
                    data-testid="ssp-bulk-apply-button"
                  >
                    {bulkSaving
                      ? `Updating ${selectedIds.size}…`
                      : bulkStatus === "clear"
                        ? `Clear answers on ${selectedIds.size} practice${selectedIds.size === 1 ? "" : "s"}`
                        : `Apply to ${selectedIds.size} practice${selectedIds.size === 1 ? "" : "s"}`}
                  </button>
                </div>

                {remediationEnabled && canApply && rem.planId && (selectedAutoActions.length > 0 || selectedMissingInputCount > 0) && (
                  <div
                    style={{
                      display: "flex",
                      gap: "10px",
                      alignItems: "center",
                      flexWrap: "wrap",
                      paddingTop: "10px",
                      borderTop: "1px solid var(--border)",
                    }}
                    data-testid="ssp-bulk-remediation-row"
                  >
                    <span style={{ fontSize: "13px", fontWeight: 600 }}>
                      Automated fixes ({selectedAutoActions.length} ready)
                    </span>
                    {selectedAutoActions.length > 0 && (
                      <>
                        <button
                          type="button"
                          style={buttonStyle}
                          onClick={() => rem.setApplyModal({ actions: selectedAutoActions, dryRun: true })}
                          data-testid="ssp-bulk-dryrun-fixes"
                        >
                          Dry run fixes ({selectedAutoActions.length})
                        </button>
                        <button
                          type="button"
                          style={primaryButtonStyle}
                          onClick={() => rem.setApplyModal({ actions: selectedAutoActions, dryRun: false })}
                          data-testid="ssp-bulk-apply-fixes"
                        >
                          Apply fixes ({selectedAutoActions.length})
                        </button>
                      </>
                    )}
                    {selectedMissingInputCount > 0 && (
                      <span style={mutedStyle}>
                        {selectedMissingInputCount} selected practice{selectedMissingInputCount === 1 ? "" : "s"} still need required tenant inputs before applying.
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            {bulkMessage && (
              <div
                role="status"
                style={{
                  ...cardStyle,
                  padding: "10px 14px",
                  border: "1px solid var(--success)",
                  background: "var(--success-soft)",
                  color: "var(--success-text)",
                  fontSize: "13px",
                  fontWeight: 600,
                }}
                data-testid="ssp-bulk-status"
              >
                {bulkMessage}
              </div>
            )}
          </div>
        )}

        {viewMode === "list" &&
          shown.map((practiceView) => (
            <PracticeCard
              key={practiceView.practice.id}
              tenantId={tenantId}
              view={practiceView}
              fetcher={fetcher}
              onSaved={() => void load()}
              selected={selectedIds.has(practiceView.practice.id)}
              onToggleSelect={toggleSelectPractice}
              onOpenFindingDetail={setDetailDrawer}
              remediation={remediationBridge}
            />
          ))}
      </section>

      {detailDrawer && (
        <FindingDetailDrawer
          controlBadge={`CMMC ${detailDrawer.view.practice.cmmcId}`}
          controlTitle={detailDrawer.view.practice.requirement}
          fileSlug={`CMMC-${detailDrawer.view.practice.id}`}
          finding={detailDrawer.finding}
          allFindings={detailDrawer.view.automated.findings}
          runs={view.runs}
          decisionSummary={drawerDecisionSummary}
          decisionPayload={detailDrawer.view.response}
          actionsByCheck={rem.actionsByCheck}
          showManualSteps
          canLoadLive={remediationEnabled}
          directories={rem.directories}
          onEnsureDirectory={rem.ensureDirectory}
          onRetryDirectory={rem.retryDirectory}
          onClose={() => setDetailDrawer(null)}
          testIdPrefix="ssp"
          fetcher={fetcher}
        />
      )}

      {rem.applyModal && rem.planId && (
        <ApplyActionDialog
          planId={rem.planId}
          tenantId={m365.tenantId}
          actions={rem.applyModal.actions}
          initialDryRun={rem.applyModal.dryRun}
          fetcher={fetcher}
          onBeforeSubmit={async (actions) => {
            await rem.ensureChecksAllowed(actions.map((a) => registryCheckOf(a.check)));
          }}
          onApplied={(result) => {
            const count = rem.applyModal?.actions.length ?? 0;
            rem.handleApplySubmitted(result.planId, rem.applyModal?.actions ?? [], result.dryRun);
            if (count > 1) setSelectedIds(new Set());
          }}
          onClose={() => rem.setApplyModal(null)}
        />
      )}
    </div>
  );
}
