"use client";

// Framework-neutral inline remediation workspace for one compliance control (CIS, CMMC/SSP, etc.).
// Brings together:
//   - Check context ("what this fix changes", rationale, impact, disruption risk)
//   - Optional per-tenant allowlist toggle (preserving all other allowed checks)
//   - Inline tenant/check remediation inputs with live directory & SIT pickers
//   - Command & script preview, Dry run + preview diff, Apply, Before -> After diff, Verify, & Re-assess
//   - Inline ManualSteps for manual or unvalidated checks
// Zero colour literals: report theme tokens only.

import React, { useEffect, useMemo, useState, type CSSProperties, type ReactElement } from "react";
import type { CisCheckContext } from "@m365-assess/contracts/cis";
import {
  SHARED_INPUT_CHECK,
  fetchRemediationInstruction,
  formatTransition,
  inputKind,
  inputValueToText,
  registryCheckOf,
  saveRemediationInput,
  textToInputValue,
  type Fetcher,
  type RemediationActionInputs,
  type RemediationActionItem,
  type RemediationCheckContext,
  type RemediationInputPicker,
  type RemediationInstruction,
  type RemediationResolvedInput,
} from "../../lib/remediationApi";
import { CheckContextDetails, disruptionBadgeStyle } from "../remediation/CheckContextDetails";
import { ManualSteps } from "../remediation/ManualSteps";
import { EMPTY_DIR, RemediationValueEditor } from "../remediation/RemediationInputControl";
import type { DirectoryMap, WorksheetRemediationFeedback, WorksheetRemediationItem } from "./types";

export interface InlineRemediationPanelProps {
  readonly tenantId: string;
  readonly item: WorksheetRemediationItem;
  readonly planId: string | null;
  readonly planStale?: boolean;
  readonly planGenerating: boolean;
  readonly actions: readonly RemediationActionItem[];
  readonly actionInputsByCheck: ReadonlyMap<string, RemediationActionInputs>;
  readonly allowedChecks?: ReadonlySet<string>;
  readonly showAllowlistToggle?: boolean;
  readonly canPlan: boolean;
  readonly canApply: boolean;
  readonly canCreateRun: boolean;
  readonly directories: DirectoryMap;
  readonly onEnsureDirectory: (picker: RemediationInputPicker) => void;
  readonly onRetryDirectory: (picker: RemediationInputPicker) => void;
  readonly onGeneratePlan: () => Promise<void>;
  readonly onToggleAllowlist?: (check: string, allowed: boolean) => Promise<void>;
  readonly onInputSaved: () => Promise<void>;
  readonly onOpenApply: (actions: readonly RemediationActionItem[], dryRun: boolean) => void;
  readonly onVerifyAction?: (action: RemediationActionItem, section: string) => Promise<void>;
  readonly verifyingActionId?: string | null;
  readonly pendingActions?: ReadonlyMap<string, "dryrun" | "apply" | "verify">;
  readonly feedback?: WorksheetRemediationFeedback | null;
  readonly onReassessSections: (sections: readonly string[]) => Promise<void>;
  readonly reassessing: boolean;
  readonly onExcludeControl?: () => void;
  readonly excludeButtonLabel?: string;
  readonly testIdPrefix?: string;
  readonly fetcher?: Fetcher;
}

interface DryRunStep {
  readonly target: string | null;
  readonly status: string | null;
  readonly message: string | null;
  readonly before: unknown;
  readonly desired: unknown;
  readonly after: unknown;
}

interface DryRunPreview {
  readonly ranAt: string | null;
  readonly state: string;
  readonly before: unknown;
  readonly intendedChange: unknown;
  readonly steps: readonly DryRunStep[];
  readonly error: string | null;
}

function readDryRunPreview(action: RemediationActionItem): DryRunPreview | null {
  const raw = action.result?.["dryRunPreview"];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const rawSteps = Array.isArray(rec["steps"]) ? (rec["steps"] as unknown[]) : [];
  const steps: DryRunStep[] = rawSteps
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"))
    .map((step) => ({
      target: typeof (step["Target"] ?? step["target"]) === "string" ? String(step["Target"] ?? step["target"]) : null,
      status: typeof (step["Status"] ?? step["status"]) === "string" ? String(step["Status"] ?? step["status"]) : null,
      message: typeof (step["Message"] ?? step["message"]) === "string" ? String(step["Message"] ?? step["message"]) : null,
      before: step["Before"] ?? step["before"] ?? null,
      desired: step["Desired"] ?? step["desired"] ?? null,
      after: step["After"] ?? step["after"] ?? null,
    }));
  return {
    ranAt: typeof rec["ranAt"] === "string" ? rec["ranAt"] : null,
    state: typeof rec["state"] === "string" ? rec["state"] : "dryrun",
    before: rec["before"] ?? null,
    intendedChange: rec["intendedChange"] ?? null,
    steps,
    error: typeof rec["error"] === "string" && rec["error"] !== "" ? rec["error"] : null,
  };
}

function formatCompactValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function formatLiveState(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  const formatOne = (entry: unknown): string => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return formatCompactValue(entry);
    const rec = entry as Record<string, unknown>;
    const displayName = rec["Name"] ?? rec["displayName"] ?? rec["DisplayName"];
    const principal = rec["PrincipalId"] ?? rec["userPrincipalName"] ?? rec["UserPrincipalName"];
    if (typeof displayName === "string" && displayName.trim() !== "") {
      return typeof principal === "string" && principal.trim() !== ""
        ? `${displayName} (${principal})`
        : displayName;
    }
    const entries = Object.entries(rec).filter(([, v]) => v !== null && v !== undefined && v !== "");
    if (entries.length === 0) return "(none)";
    if (entries.every(([, v]) => typeof v !== "object")) {
      return entries.map(([k, v]) => `${k}: ${String(v)}`).join("\n");
    }
    return formatCompactValue(rec);
  };
  if (Array.isArray(value)) {
    if (value.length === 0) return "(none)";
    return value.map(formatOne).join("\n");
  }
  return formatOne(value);
}

const BOILERPLATE_WHATIF_MESSAGE = /^change not applied \(whatif or declined\)\.?$/i;

function readAutoPopulatedInputs(
  result: Record<string, unknown> | null | undefined,
): { readonly ids: readonly string[]; readonly upns: readonly string[] } | null {
  if (!result || typeof result !== "object") return null;
  const raw = result["autoPopulatedInputs"];
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const ids = Array.isArray(rec["BreakGlassAccountId"])
    ? rec["BreakGlassAccountId"].map((v) => String(v)).filter((v) => v.length > 0)
    : [];
  const upns = Array.isArray(rec["BreakGlassUpn"])
    ? rec["BreakGlassUpn"].map((v) => String(v)).filter((v) => v.length > 0)
    : [];
  if (ids.length === 0 && upns.length === 0) return null;
  return { ids, upns };
}

function dryRunStepLabel(status: string | null): { text: string; tone: "ok" | "warn" | "danger" | "accent" | "neutral" } {
  const s = (status ?? "").toLowerCase();
  if (s === "whatif" || s === "wouldchange" || s === "dryrun") return { text: "Would change", tone: "accent" };
  if (s === "alreadycompliant") return { text: "Already compliant", tone: "ok" };
  if (s === "failed" || s === "verifyfailed") return { text: status ?? "Failed", tone: "danger" };
  return { text: status ?? "Preview", tone: "neutral" };
}

const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveInputDisplay(input: RemediationResolvedInput, directories: DirectoryMap): string {
  if (input.value === null) return "—";
  const dir = input.picker ? directories[input.picker]?.items ?? null : null;
  const labelOf = (raw: string): string => {
    const match = dir?.find((entry) => entry.id.toLowerCase() === raw.toLowerCase());
    if (!match) return raw;
    if (match.label.toLowerCase() === raw.toLowerCase()) return match.label;
    return `${match.label} (${GUID_PATTERN.test(raw) ? `${raw.slice(0, 8)}…` : raw})`;
  };
  if (Array.isArray(input.value)) {
    return input.value.map((entry) => labelOf(String(entry))).join(", ");
  }
  return labelOf(String(input.value));
}

function formatInvocationPreview(command: string, inputs: readonly RemediationResolvedInput[]): string {
  const args: string[] = [];
  for (const input of inputs) {
    if (input.value === null) continue;
    if (typeof input.value === "boolean") {
      if (input.value) args.push(`-${input.name}`);
      continue;
    }
    if (Array.isArray(input.value)) {
      if (input.value.length === 0) continue;
      const quoted = input.value.map((v) => `'${String(v).replace(/'/g, "''")}'`).join(", ");
      args.push(`-${input.name} @(${quoted})`);
      continue;
    }
    if (typeof input.value === "number") {
      args.push(`-${input.name} ${input.value}`);
      continue;
    }
    args.push(`-${input.name} '${String(input.value).replace(/'/g, "''")}'`);
  }
  return args.length > 0 ? `${command} ${args.join(" ")}` : command;
}

const sectionBoxStyle: CSSProperties = {
  border: "1px solid var(--border)",
  borderRadius: "8px",
  background: "var(--surface)",
  padding: "12px 14px",
  display: "flex",
  flexDirection: "column",
  gap: "12px",
};

const checkCardStyle: CSSProperties = {
  border: "1px solid var(--border)",
  borderRadius: "6px",
  background: "var(--bg-elev)",
  padding: "12px",
  display: "flex",
  flexDirection: "column",
  gap: "10px",
};

const mutedStyle: CSSProperties = { fontSize: "12px", color: "var(--text-soft)", margin: 0 };

const buttonStyle: CSSProperties = {
  font: "inherit",
  fontSize: "13px",
  fontWeight: 600,
  padding: "6px 12px",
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

const disabledButtonStyle: CSSProperties = {
  ...buttonStyle,
  opacity: 0.45,
  cursor: "not-allowed",
};

const codeBlockStyle: CSSProperties = {
  fontFamily: "var(--font-mono, monospace)",
  fontSize: "12px",
  background: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  padding: "8px 10px",
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
  margin: "6px 0 0",
};

function pillStyle(tone: "ok" | "warn" | "danger" | "accent" | "neutral"): CSSProperties {
  const base: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    padding: "2px 8px",
    borderRadius: "999px",
    fontSize: "11px",
    fontWeight: 600,
    whiteSpace: "nowrap",
  };
  if (tone === "ok") return { ...base, background: "var(--success-soft)", color: "var(--success-text)", border: "1px solid var(--success)" };
  if (tone === "danger") return { ...base, background: "var(--danger-soft)", color: "var(--danger-text)", border: "1px solid var(--danger)" };
  if (tone === "warn") return { ...base, background: "var(--warn-soft, var(--surface))", color: "var(--warn-text, var(--text))", border: "1px solid var(--warn, var(--border))" };
  if (tone === "accent") return { ...base, background: "var(--accent-soft)", color: "var(--accent-text)", border: "1px solid var(--accent)" };
  return { ...base, background: "var(--chip, var(--surface))", color: "var(--text-soft)", border: "1px solid var(--border)" };
}

function toCheckContext(ctx: CisCheckContext): RemediationCheckContext {
  return {
    checkId: ctx.checkId,
    name: ctx.name,
    collector: ctx.collector,
    severity: ctx.severity,
    cisControlId: null,
    cisProfiles: [],
    rationale: ctx.rationale,
    impact: ctx.impact,
    disruptionRisk: ctx.disruptionRisk,
    disruptionNote: ctx.disruptionNote,
    remediationSummary: ctx.remediationSummary,
  };
}

const CHECK_SPECIFIC_INPUT_PATTERN = /^(PolicyName|RuleName|DisplayName|PolicyIdentity|Name)$/i;

function defaultInputScope(input: RemediationResolvedInput): "tenant" | "check" {
  if (input.source === "check") return "check";
  if (input.source === "tenant") return "tenant";
  return CHECK_SPECIFIC_INPUT_PATTERN.test(input.name) ? "check" : "tenant";
}

function InlineInputRow({
  tenantId,
  checkId,
  input,
  canEdit,
  directories,
  onEnsureDirectory,
  onRetryDirectory,
  onSaved,
  testIdPrefix,
  fetcher,
}: {
  readonly tenantId: string;
  readonly checkId: string;
  readonly input: RemediationResolvedInput;
  readonly canEdit: boolean;
  readonly directories: DirectoryMap;
  readonly onEnsureDirectory: (picker: RemediationInputPicker) => void;
  readonly onRetryDirectory: (picker: RemediationInputPicker) => void;
  readonly onSaved: () => Promise<void>;
  readonly testIdPrefix: string;
  readonly fetcher?: Fetcher;
}): ReactElement {
  const kind = inputKind(input);
  const storedText = inputValueToText(input.value);
  const [text, setText] = useState(storedText);
  const [scope, setScope] = useState<"tenant" | "check">(() => defaultInputScope(input));
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const isCheckSpecificName = CHECK_SPECIFIC_INPUT_PATTERN.test(input.name);

  useEffect(() => {
    setText(storedText);
  }, [storedText]);

  useEffect(() => {
    if (!canEdit || !input.picker) return;
    onEnsureDirectory(input.picker);
  }, [canEdit, input.picker, onEnsureDirectory]);

  const parsedValue = textToInputValue(text, kind, input.picker);
  const dirty = JSON.stringify(parsedValue) !== JSON.stringify(input.value);
  const isAlternative = (input.sets ?? []).length > 0;
  const activePicker = input.picker ?? null;
  const activeDir = activePicker ? (directories[activePicker] ?? EMPTY_DIR) : undefined;

  const handleSave = async (): Promise<void> => {
    setSaving(true);
    setStatus(null);
    try {
      await saveRemediationInput(
        tenantId,
        {
          check: scope === "tenant" ? SHARED_INPUT_CHECK : checkId,
          name: input.name,
          value: parsedValue,
        },
        fetcher,
      );
      setStatus(parsedValue === null ? "Cleared." : "Saved.");
      await onSaved();
    } catch (err) {
      setStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "6px",
        padding: "8px 10px",
        border: "1px solid var(--border)",
        borderRadius: "6px",
        background: "var(--surface)",
      }}
      data-testid={`${testIdPrefix}-input-${checkId}-${input.name}`}
    >
      <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
        <code style={{ fontFamily: "var(--font-mono, monospace)", fontWeight: 700, fontSize: "13px" }}>
          {input.name}
        </code>
        {input.mandatory && input.value === null && <span style={pillStyle("warn")}>Required</span>}
        {!input.mandatory && isAlternative && input.value === null && <span style={pillStyle("warn")}>One required</span>}
        {input.value !== null && (
          <span style={pillStyle(isCheckSpecificName && input.source === "tenant" ? "warn" : "ok")}>
            Set ({input.source === "check" ? "this check" : "tenant-wide"})
          </span>
        )}
        {input.value !== null && isCheckSpecificName && input.source === "tenant" && (
          <span style={mutedStyle}>Inherited from another check — override for this check if needed.</span>
        )}
      </div>
      {input.description && <p style={mutedStyle}>{input.description}</p>}
      <RemediationValueEditor
        id={`${testIdPrefix}-input-${checkId}-${input.name}`}
        label={`${input.name} for ${checkId}`}
        kind={kind}
        validValues={input.validValues}
        picker={activePicker}
        directory={activeDir}
        onRetryDirectory={activePicker ? () => onRetryDirectory(activePicker) : undefined}
        text={text}
        disabled={!canEdit || saving}
        onText={(next) => {
          setStatus(null);
          setText(next);
        }}
      />
      {canEdit && (
        <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            style={dirty && !saving ? primaryButtonStyle : disabledButtonStyle}
            disabled={!dirty || saving}
            onClick={() => void handleSave()}
            data-testid={`${testIdPrefix}-input-save-${checkId}-${input.name}`}
          >
            {saving ? "Saving…" : scope === "tenant" ? "Save for tenant" : "Save for this check"}
          </button>
          <label style={{ display: "inline-flex", alignItems: "center", gap: "5px", fontSize: "12px", color: "var(--text-soft)" }}>
            <input
              type="checkbox"
              checked={scope === "tenant"}
              onChange={(e) => setScope(e.target.checked ? "tenant" : "check")}
            />
            Reuse across all checks needing {input.name}
          </label>
          {status && (
            <span style={mutedStyle} role="status">
              {status}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function InlineManualInstructions({
  checkId,
  fallbackTarget,
  fetcher,
}: {
  readonly checkId: string;
  readonly fallbackTarget: string | null;
  readonly fetcher?: Fetcher;
}): ReactElement {
  const [instruction, setInstruction] = useState<RemediationInstruction | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void (async () => {
      try {
        const result = await fetchRemediationInstruction(checkId, fetcher);
        if (active) setInstruction(result);
      } catch {
        if (active) setInstruction(null);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [checkId, fetcher]);

  if (loading) return <p style={mutedStyle}>Loading manual steps for {checkId}…</p>;
  return (
    <ManualSteps
      portalPath={instruction?.portalPath ?? fallbackTarget ?? null}
      steps={instruction?.steps ?? []}
      notes={instruction?.notes ?? null}
    />
  );
}

export function InlineRemediationPanel({
  tenantId,
  item,
  planId,
  planStale = false,
  planGenerating,
  actions,
  actionInputsByCheck,
  allowedChecks,
  showAllowlistToggle = false,
  canPlan,
  canApply,
  canCreateRun,
  directories,
  onEnsureDirectory,
  onRetryDirectory,
  onGeneratePlan,
  onToggleAllowlist,
  onInputSaved,
  onOpenApply,
  onVerifyAction,
  verifyingActionId = null,
  pendingActions,
  feedback = null,
  onReassessSections,
  reassessing,
  onExcludeControl,
  excludeButtonLabel = "Accept risk / Exclude…",
  testIdPrefix = "worksheet",
  fetcher,
}: InlineRemediationPanelProps): ReactElement | null {
  const [showOptionalFor, setShowOptionalFor] = useState<ReadonlySet<string>>(new Set());
  const [togglingAllowlist, setTogglingAllowlist] = useState<string | null>(null);

  const contextByCheck = useMemo(() => {
    const map = new Map<string, RemediationCheckContext>();
    for (const ctx of item.checkContexts ?? []) {
      map.set(registryCheckOf(ctx.checkId), toCheckContext(ctx));
    }
    return map;
  }, [item.checkContexts]);

  const sections = item.assessmentSections ?? [];
  const hasActions = actions.length > 0;
  const hasContexts = contextByCheck.size > 0;
  const needsRemediation = item.needsRemediation;
  const excluded = item.excluded ?? null;

  const uniqueActions = useMemo(() => {
    const byBase = new Map<string, RemediationActionItem>();
    for (const action of actions) {
      const base = registryCheckOf(action.check);
      const existing = byBase.get(base);
      if (!existing || (existing.mode !== "auto" && action.mode === "auto") || (existing.state !== "applied" && action.state === "applied")) {
        byBase.set(base, action);
      }
    }
    return [...byBase.values()];
  }, [actions]);

  const contextOnlyChecks = useMemo(() => {
    if (uniqueActions.length > 0) return [];
    return item.checkIds
      .map((checkId) => contextByCheck.get(registryCheckOf(checkId)))
      .filter((ctx): ctx is RemediationCheckContext => ctx !== undefined);
  }, [uniqueActions.length, item.checkIds, contextByCheck]);

  const hasNewlyScriptedAction = useMemo(
    () => uniqueActions.some((action) => !action.command && Boolean(action.scriptPreview)),
    [uniqueActions],
  );
  const needsPlanRefresh = Boolean(
    planId && !planGenerating && !reassessing && (hasNewlyScriptedAction || (planStale && needsRemediation)),
  );

  if (!needsRemediation && !hasActions && !hasContexts && !feedback) return null;

  if (excluded) {
    return (
      <div style={sectionBoxStyle} data-testid={`${testIdPrefix}-remediation-excluded-${item.controlId}`}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
          <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ fontSize: "13px", fontWeight: 700 }}>Remediation skipped</span>
            <span style={pillStyle(excluded.tone)}>{excluded.label}</span>
          </div>
          {sections.length > 0 && canCreateRun && (
            <button
              type="button"
              style={reassessing ? disabledButtonStyle : buttonStyle}
              disabled={reassessing}
              onClick={() => void onReassessSections(sections)}
              data-testid={`${testIdPrefix}-reassess-${item.controlId}`}
            >
              {reassessing ? "Re-assessing…" : `Re-assess ${sections.join(", ")}`}
            </button>
          )}
        </div>
        <p style={mutedStyle}>{excluded.description}</p>
      </div>
    );
  }

  const openFindings = item.findings.filter((f) => {
    const s = f.status.toLowerCase();
    return s === "fail" || s === "warning";
  });

  const handleAllowlistToggle = async (baseCheck: string, nextAllowed: boolean): Promise<void> => {
    if (!onToggleAllowlist) return;
    setTogglingAllowlist(baseCheck);
    try {
      await onToggleAllowlist(baseCheck, nextAllowed);
    } finally {
      setTogglingAllowlist(null);
    }
  };

  return (
    <div style={sectionBoxStyle} data-testid={`${testIdPrefix}-remediation-${item.controlId}`}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
        <div style={{ fontSize: "13px", fontWeight: 700 }}>Remediation &amp; context</div>
        <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
          {needsRemediation && onExcludeControl && (
            <button
              type="button"
              style={buttonStyle}
              onClick={onExcludeControl}
              data-testid={`${testIdPrefix}-exclude-shortcut-${item.controlId}`}
            >
              {excludeButtonLabel}
            </button>
          )}
          {sections.length > 0 && canCreateRun && (
            <button
              type="button"
              style={reassessing ? disabledButtonStyle : buttonStyle}
              disabled={reassessing}
              onClick={() => void onReassessSections(sections)}
              data-testid={`${testIdPrefix}-reassess-${item.controlId}`}
            >
              {reassessing ? "Re-assessing…" : `Re-assess ${sections.join(", ")}`}
            </button>
          )}
          {!planId && canPlan && needsRemediation && (
            <button
              type="button"
              style={planGenerating ? disabledButtonStyle : primaryButtonStyle}
              disabled={planGenerating}
              onClick={() => void onGeneratePlan()}
              data-testid={`${testIdPrefix}-prepare-plan-${item.controlId}`}
            >
              {planGenerating ? "Preparing plan…" : "Prepare remediation plan"}
            </button>
          )}
          {needsPlanRefresh && canPlan && (
            <button
              type="button"
              style={planGenerating ? disabledButtonStyle : primaryButtonStyle}
              disabled={planGenerating}
              onClick={() => void onGeneratePlan()}
              data-testid={`${testIdPrefix}-refresh-plan-inline-${item.controlId}`}
            >
              {planGenerating ? "Refreshing plan…" : "Refresh remediation plan"}
            </button>
          )}
        </div>
      </div>

      {feedback?.phase === "queued-reassess" && (
        <div
          role="status"
          style={{
            padding: "8px 10px",
            borderRadius: "6px",
            border: "1px solid var(--accent)",
            background: "var(--accent-soft)",
            color: "var(--accent-text)",
            fontSize: "12px",
            fontWeight: 600,
          }}
          data-testid={`${testIdPrefix}-feedback-${item.controlId}`}
        >
          Fix applied — waiting for {feedback.pendingCount} remaining queued fix{feedback.pendingCount === 1 ? "" : "es"} before running one combined re-assessment…
        </div>
      )}

      {feedback?.phase === "ready-reassess" && (
        <div
          role="status"
          style={{
            padding: "8px 10px",
            borderRadius: "6px",
            border: "1px solid var(--accent)",
            background: "var(--accent-soft)",
            color: "var(--accent-text)",
            fontSize: "12px",
            fontWeight: 600,
          }}
          data-testid={`${testIdPrefix}-feedback-${item.controlId}`}
        >
          Fix applied — click &ldquo;Re-assess now&rdquo; in the banner when you&apos;re done applying fixes ({feedback.sections.join(", ")}).
        </div>
      )}

      {feedback?.phase === "reassessing" && (
        <div
          role="status"
          style={{
            padding: "8px 10px",
            borderRadius: "6px",
            border: "1px solid var(--accent)",
            background: "var(--accent-soft)",
            color: "var(--accent-text)",
            fontSize: "12px",
            fontWeight: 600,
          }}
          data-testid={`${testIdPrefix}-feedback-${item.controlId}`}
        >
          Fix applied — re-assessing {feedback.sections.join(", ")} automatically to confirm this control passes…
        </div>
      )}

      {feedback?.phase === "passed" && (
        <div
          role="status"
          style={{
            padding: "8px 10px",
            borderRadius: "6px",
            border: "1px solid var(--success)",
            background: "var(--success-soft)",
            color: "var(--success-text)",
            fontSize: "12px",
            fontWeight: 600,
          }}
          data-testid={`${testIdPrefix}-feedback-${item.controlId}`}
        >
          Confirmed passing — re-assessment verified {feedback.checkId} is now in place.
        </div>
      )}

      {feedback?.phase === "still-open" && (
        <div
          role="status"
          style={{
            padding: "8px 10px",
            borderRadius: "6px",
            border: "1px solid var(--warn, var(--border))",
            background: "var(--warn-soft, var(--surface))",
            color: "var(--warn-text, var(--text))",
            fontSize: "12px",
            display: "flex",
            flexDirection: "column",
            gap: "4px",
          }}
          data-testid={`${testIdPrefix}-feedback-${item.controlId}`}
        >
          <strong>
            Fix ran for {feedback.checkId}, but re-assessment still reports{" "}
            {item.stillOpenStatusLabel ?? "Not in place"}.
          </strong>
          {openFindings.length > 0 ? (
            <span>
              Remaining non-passing check{openFindings.length === 1 ? "" : "s"}:{" "}
              {openFindings
                .map((f) => `${f.setting || f.controlName || f.checkId} (${f.status}${f.currentValue ? `: ${f.currentValue}` : ""})`)
                .join(" · ")}
            </span>
          ) : (
            <span>Microsoft 365 settings can take a few minutes to replicate. Re-assess again shortly if the change was just applied.</span>
          )}
        </div>
      )}

      {!planId && needsRemediation && (
        <p style={mutedStyle}>
          No remediation plan is loaded for this tenant yet. Prepare a plan to enter required inputs, preview changes, and apply validated fixes inline.
        </p>
      )}

      {needsPlanRefresh && (
        <div
          role="status"
          style={{
            padding: "8px 10px",
            borderRadius: "6px",
            border: "1px solid var(--warn, var(--border))",
            background: "var(--warn-soft, var(--surface))",
            color: "var(--warn-text, var(--text))",
            fontSize: "12px",
          }}
          data-testid={`${testIdPrefix}-plan-stale-notice-${item.controlId}`}
        >
          {hasNewlyScriptedAction
            ? "An automated remediation script is now available for this check, but the loaded plan was created before it was added. Refresh the remediation plan to load it."
            : "The loaded remediation plan is from an older assessment run. Refresh the remediation plan to sync with the latest findings and scripts."}
        </div>
      )}

      {contextOnlyChecks.map((info) => (
        <div key={info.checkId} style={checkCardStyle}>
          <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
            <code style={{ fontFamily: "var(--font-mono, monospace)", fontWeight: 700, fontSize: "13px" }}>
              {info.checkId}
            </code>
            <span style={{ fontSize: "13px", fontWeight: 600 }}>{info.name}</span>
            {info.disruptionRisk && <span style={disruptionBadgeStyle}>User-impacting</span>}
          </div>
          <CheckContextDetails info={info} />
        </div>
      ))}

      {uniqueActions.map((action) => {
        const baseCheck = registryCheckOf(action.check);
        const info = action.checkInfo ?? contextByCheck.get(baseCheck) ?? null;
        const validated = action.result?.["validated"] === true;
        const isAuto = action.mode === "auto" && action.classification !== "undetermined" && validated;
        const actionInputs = actionInputsByCheck.get(baseCheck) ?? null;
        const requiredInputs = (actionInputs?.inputs ?? []).filter(
          (entry) => entry.mandatory || (entry.sets ?? []).length > 0,
        );
        const optionalInputs = (actionInputs?.inputs ?? []).filter(
          (entry) => !entry.mandatory && (entry.sets ?? []).length === 0,
        );
        const missingRequired = (actionInputs?.missing.length ?? 0) > 0 || (actionInputs?.missingOneOf?.length ?? 0) > 0;
        const verifiedStatus =
          action.result && typeof action.result["verifiedStatus"] === "string"
            ? String(action.result["verifiedStatus"])
            : null;
        const isAllowed = allowedChecks?.has(baseCheck) ?? false;
        const canRunFix = Boolean(planId && canApply && isAuto && !missingRequired);
        const disabledReason = !canApply
          ? "Requires Remediation.Apply permission."
          : missingRequired
            ? "Fill in and save the required input(s) above before running."
            : null;
        const showOptional = showOptionalFor.has(baseCheck);
        const pendingKind = pendingActions?.get(action.id) ?? null;
        const dryRunPreview = readDryRunPreview(action);
        const autoPopulated = readAutoPopulatedInputs(action.result);
        const verifySection = sections[0] ?? null;

        return (
          <div key={action.id} style={checkCardStyle} data-testid={`${testIdPrefix}-action-${baseCheck}`}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
              <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                <code style={{ fontFamily: "var(--font-mono, monospace)", fontWeight: 700, fontSize: "13px" }}>
                  {baseCheck}
                </code>
                {isAuto && <span style={pillStyle("accent")}>Automated</span>}
                {!isAuto && <span style={pillStyle("neutral")}>{action.classification === "undetermined" ? "Triage required" : "Manual"}</span>}
                {action.state === "applied" && <span style={pillStyle("ok")}>Applied</span>}
                {action.state === "failed" && <span style={pillStyle("danger")}>Apply failed</span>}
                {verifiedStatus && (
                  <span style={pillStyle(verifiedStatus.toLowerCase() === "pass" ? "ok" : "warn")}>
                    Verified: {verifiedStatus}
                  </span>
                )}
                {info?.disruptionRisk && <span style={disruptionBadgeStyle}>User-impacting</span>}
              </div>
              <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                {showAllowlistToggle && isAuto && canPlan && onToggleAllowlist && (
                  <label
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "5px",
                      fontSize: "12px",
                      color: "var(--text-soft)",
                      cursor: togglingAllowlist === baseCheck ? "wait" : "pointer",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={isAllowed}
                      disabled={togglingAllowlist === baseCheck}
                      onChange={(e) => void handleAllowlistToggle(baseCheck, e.target.checked)}
                      data-testid={`${testIdPrefix}-allowlist-${baseCheck}`}
                    />
                    Allowlisted
                  </label>
                )}
                {info?.severity && <span style={pillStyle("neutral")}>{info.severity}</span>}
              </div>
            </div>

            {info && <CheckContextDetails info={info} />}

            {isAuto && (
              <>
                {requiredInputs.length > 0 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                    <div style={{ fontSize: "12px", fontWeight: 700, color: "var(--text-soft)", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                      Required tenant inputs
                    </div>
                    {requiredInputs.map((input) => (
                      <InlineInputRow
                        key={`${baseCheck}:${input.name}`}
                        tenantId={tenantId}
                        checkId={baseCheck}
                        input={input}
                        canEdit={canPlan}
                        directories={directories}
                        onEnsureDirectory={onEnsureDirectory}
                        onRetryDirectory={onRetryDirectory}
                        onSaved={onInputSaved}
                        testIdPrefix={testIdPrefix}
                        fetcher={fetcher}
                      />
                    ))}
                  </div>
                )}

                {optionalInputs.length > 0 && (
                  <div>
                    <button
                      type="button"
                      style={{ ...buttonStyle, fontSize: "12px", padding: "4px 10px" }}
                      onClick={() =>
                        setShowOptionalFor((prev) => {
                          const next = new Set(prev);
                          if (next.has(baseCheck)) next.delete(baseCheck);
                          else next.add(baseCheck);
                          return next;
                        })
                      }
                      data-testid={`${testIdPrefix}-optional-toggle-${baseCheck}`}
                    >
                      {showOptional ? "Hide" : "Show"} optional parameters ({optionalInputs.map((entry) => entry.name).join(", ")})
                    </button>
                    {showOptional && (
                      <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "8px" }}>
                        {optionalInputs.map((input) => (
                          <InlineInputRow
                            key={`${baseCheck}:${input.name}`}
                            tenantId={tenantId}
                            checkId={baseCheck}
                            input={input}
                            canEdit={canPlan}
                            directories={directories}
                            onEnsureDirectory={onEnsureDirectory}
                            onRetryDirectory={onRetryDirectory}
                            onSaved={onInputSaved}
                            testIdPrefix={testIdPrefix}
                            fetcher={fetcher}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {(action.command || action.scriptPreview) && (
                  <details data-testid={`${testIdPrefix}-command-preview-${baseCheck}`}>
                    <summary style={{ cursor: "pointer", fontSize: "12px", fontWeight: 600, color: "var(--accent-text)" }}>
                      Command preview
                    </summary>
                    {action.command && (
                      <pre style={codeBlockStyle}>
                        {formatInvocationPreview(action.command, actionInputs?.inputs ?? [])}
                      </pre>
                    )}
                    {action.scriptPreview && (
                      <div style={{ marginTop: "6px" }}>
                        <div style={{ fontSize: "11px", fontWeight: 600, color: "var(--text-soft)", marginBottom: "2px" }}>
                          PowerShell executed by this remediation
                        </div>
                        <pre style={{ ...codeBlockStyle, margin: 0, maxHeight: "320px", overflowY: "auto" }}>
                          {action.scriptPreview}
                        </pre>
                      </div>
                    )}
                  </details>
                )}

                <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    style={canRunFix && !pendingKind ? buttonStyle : disabledButtonStyle}
                    disabled={!canRunFix || pendingKind !== null}
                    onClick={() => onOpenApply([action], true)}
                    data-testid={`${testIdPrefix}-dryrun-${baseCheck}`}
                  >
                    {pendingKind === "dryrun" ? "Running dry run…" : "Dry run"}
                  </button>
                  <button
                    type="button"
                    style={canRunFix && !pendingKind ? primaryButtonStyle : disabledButtonStyle}
                    disabled={!canRunFix || pendingKind !== null}
                    onClick={() => onOpenApply([action], false)}
                    data-testid={`${testIdPrefix}-apply-${baseCheck}`}
                  >
                    {pendingKind === "apply" ? "Applying…" : "Apply fix"}
                  </button>
                  {action.state === "applied" && onVerifyAction && verifySection && canCreateRun && (
                    <button
                      type="button"
                      style={pendingKind || verifyingActionId === action.id ? disabledButtonStyle : buttonStyle}
                      disabled={pendingKind !== null || verifyingActionId === action.id}
                      onClick={() => void onVerifyAction(action, verifySection)}
                      data-testid={`${testIdPrefix}-verify-${baseCheck}`}
                    >
                      {pendingKind === "verify" || verifyingActionId === action.id ? "Verifying…" : "Verify"}
                    </button>
                  )}
                  {pendingKind && (
                    <span style={mutedStyle} role="status" data-testid={`${testIdPrefix}-pending-${baseCheck}`}>
                      {pendingKind === "dryrun"
                        ? "Connecting to tenant and checking what would change (typically 15–45s)…"
                        : pendingKind === "apply"
                          ? "Applying change to tenant (typically 20–60s)…"
                          : "Re-collecting setting from tenant…"}
                    </span>
                  )}
                  {!pendingKind && disabledReason && <span style={mutedStyle}>{disabledReason}</span>}
                </div>
              </>
            )}

            {dryRunPreview && (
              <div
                style={{
                  padding: "10px 12px",
                  borderRadius: "6px",
                  border: "1px solid var(--accent)",
                  background: "var(--surface)",
                  display: "flex",
                  flexDirection: "column",
                  gap: "8px",
                  fontSize: "12px",
                }}
                data-testid={`${testIdPrefix}-dryrun-preview-${baseCheck}`}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                  <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                    <strong>Dry run preview (no changes made)</strong>
                    <span style={pillStyle(dryRunPreview.error ? "danger" : "accent")}>
                      {dryRunPreview.error ? "Blocked / Error" : dryRunPreview.state === "skipped" ? "Skipped" : "Preview ready"}
                    </span>
                  </div>
                  {dryRunPreview.ranAt && (
                    <span style={mutedStyle}>
                      Checked {dryRunPreview.ranAt.slice(0, 19).replace("T", " ")} UTC
                    </span>
                  )}
                </div>

                {dryRunPreview.error && (
                  <div
                    role="alert"
                    style={{
                      padding: "6px 8px",
                      borderRadius: "6px",
                      border: "1px solid var(--danger)",
                      background: "var(--danger-soft)",
                      color: "var(--danger-text)",
                    }}
                  >
                    {dryRunPreview.error}
                  </div>
                )}

                {dryRunPreview.steps.length > 0 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                    {dryRunPreview.steps.map((step, idx) => {
                      const badge = dryRunStepLabel(step.status);
                      const liveBefore = step.before !== null ? step.before : idx === 0 ? dryRunPreview.before : null;
                      const customMessage =
                        step.message && !BOILERPLATE_WHATIF_MESSAGE.test(step.message.trim()) ? step.message : null;
                      const configuredInputs = (actionInputs?.inputs ?? []).filter((entry) => entry.value !== null);
                      return (
                        <div
                          key={`${baseCheck}-step-${idx}`}
                          style={{
                            padding: "8px 10px",
                            borderRadius: "6px",
                            border: "1px solid var(--border)",
                            background: "var(--bg-elev)",
                            display: "flex",
                            flexDirection: "column",
                            gap: "6px",
                          }}
                        >
                          <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                            <span style={pillStyle(badge.tone)}>{badge.text}</span>
                            {step.target && <strong style={{ fontSize: "13px" }}>{step.target}</strong>}
                          </div>
                          {customMessage && <div style={{ color: "var(--text)" }}>{customMessage}</div>}
                          {(liveBefore !== null || step.desired !== null || configuredInputs.length > 0) && (
                            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "8px", marginTop: "2px" }}>
                              {liveBefore !== null && (
                                <div>
                                  <div style={{ fontWeight: 600, color: "var(--text-soft)", marginBottom: "2px" }}>Current (live on tenant)</div>
                                  <div style={{ ...codeBlockStyle, margin: 0, fontFamily: "inherit" }}>
                                    {formatLiveState(liveBefore)}
                                  </div>
                                </div>
                              )}
                              {(step.desired !== null || configuredInputs.length > 0) && (
                                <div>
                                  <div style={{ fontWeight: 600, color: "var(--text-soft)", marginBottom: "2px" }}>Target / planned change</div>
                                  <div style={{ ...codeBlockStyle, margin: 0, fontFamily: typeof step.desired === "object" && step.desired !== null ? "var(--font-mono, monospace)" : "inherit" }}>
                                    {step.desired !== null && <div>{formatCompactValue(step.desired)}</div>}
                                    {configuredInputs.length > 0 && (
                                      <div style={{ marginTop: step.desired !== null ? "6px" : 0, paddingTop: step.desired !== null ? "6px" : 0, borderTop: step.desired !== null ? "1px solid var(--border)" : "none" }}>
                                        {configuredInputs.map((inp) => (
                                          <div key={inp.name}>
                                            <strong>{inp.name}:</strong> {resolveInputDisplay(inp, directories)}
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {dryRunPreview.steps.length === 0 && (dryRunPreview.before !== null || dryRunPreview.intendedChange !== null) && (
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "8px" }}>
                    {dryRunPreview.before !== null && (
                      <div>
                        <div style={{ fontWeight: 600, color: "var(--text-soft)", marginBottom: "2px" }}>Current (live on tenant)</div>
                        <div style={{ ...codeBlockStyle, margin: 0, fontFamily: "inherit" }}>
                          {formatLiveState(dryRunPreview.before)}
                        </div>
                      </div>
                    )}
                    {dryRunPreview.intendedChange !== null && (
                      <div>
                        <div style={{ fontWeight: 600, color: "var(--text-soft)", marginBottom: "2px" }}>Planned change</div>
                        <pre style={{ ...codeBlockStyle, margin: 0 }}>{formatCompactValue(dryRunPreview.intendedChange)}</pre>
                      </div>
                    )}
                  </div>
                )}

                {!dryRunPreview.error && canRunFix && !pendingKind && (
                  <div>
                    <button
                      type="button"
                      style={primaryButtonStyle}
                      onClick={() => onOpenApply([action], false)}
                      data-testid={`${testIdPrefix}-dryrun-proceed-${baseCheck}`}
                    >
                      Looks good — Apply fix
                    </button>
                  </div>
                )}
              </div>
            )}

            {autoPopulated && (
              <div
                style={{
                  padding: "8px 10px",
                  borderRadius: "6px",
                  border: "1px solid var(--success)",
                  background: "var(--success-soft)",
                  color: "var(--success-text)",
                  fontSize: "12px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "4px",
                }}
                data-testid={`${testIdPrefix}-autopopulated-${baseCheck}`}
              >
                <strong>Break-glass inputs saved tenant-wide</strong>
                <span>
                  {autoPopulated.upns.length > 0 ? autoPopulated.upns.join(", ") : `${autoPopulated.ids.length} account(s)`} — now pre-filled on every Conditional Access &amp; Entra remediation that requires break-glass exclusions.
                </span>
                <span>
                  Next step: reset these account passwords and enroll FIDO2/hardware MFA in the Microsoft Entra admin center.
                </span>
              </div>
            )}

            {(action.before || action.after) && (
              <div
                style={{
                  padding: "8px 10px",
                  borderRadius: "6px",
                  border: "1px solid var(--border)",
                  background: "var(--surface)",
                  fontSize: "12px",
                }}
                data-testid={`${testIdPrefix}-transition-${baseCheck}`}
              >
                <strong>Observed change (before → after): </strong>
                <span style={{ fontFamily: "var(--font-mono, monospace)" }}>
                  {formatTransition(action.before ?? null, action.after ?? null)}
                </span>
              </div>
            )}

            {action.error && action.error !== "not-allowlisted" && (
              <div
                role="alert"
                style={{
                  padding: "8px 10px",
                  borderRadius: "6px",
                  border: "1px solid var(--danger)",
                  background: "var(--danger-soft)",
                  color: "var(--danger-text)",
                  fontSize: "12px",
                }}
              >
                {action.error}
              </div>
            )}

            {!isAuto && (
              <InlineManualInstructions
                checkId={baseCheck}
                fallbackTarget={action.target}
                fetcher={fetcher}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
