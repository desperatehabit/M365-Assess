"use client";

// Remediation inputs (T-0983).
// Some remediations need a value only the tenant can supply: the break-glass
// accounts a Conditional Access policy must exclude, an allowed domain, a
// notification address. This panel lists the inputs a plan's actions take,
// grouped by name, so a value is entered once and used by every check that
// takes it. A single check can be given its own value instead.
// Values are stored per tenant and sent with every apply. Nothing here changes
// the tenant. Zero colour literals: report theme tokens only.

import React, { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactElement } from "react";
import {
  SHARED_INPUT_CHECK,
  fetchRemediationPlanInputs,
  groupPlanInputs,
  inputKind,
  inputValueToText,
  saveRemediationInput,
  textToInputValue,
  type Fetcher,
  type RemediationInputGroup,
  type RemediationInputKind,
  type RemediationInputValue,
  type RemediationPlanInputs,
} from "../../lib/remediationApi";

export interface RemediationInputsPanelProps {
  readonly planId: string;
  /** True when the caller may plan remediation, which is what storing an input requires. */
  readonly canEdit?: boolean;
  readonly fetcher?: Fetcher;
  /** Called after a value is saved, with the refreshed inputs. */
  readonly onChange?: (inputs: RemediationPlanInputs) => void;
}

const cardStyle: CSSProperties = {
  padding: "16px",
  background: "var(--bg-elev)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius, 10px)",
  boxShadow: "var(--shadow-card)",
  display: "flex",
  flexDirection: "column",
  gap: "12px",
};

const headingStyle: CSSProperties = { margin: 0, fontSize: "16px", fontWeight: 700 };
const mutedStyle: CSSProperties = { margin: 0, fontSize: "13px", color: "var(--text-soft)" };

const groupStyle: CSSProperties = {
  borderTop: "1px solid var(--border)",
  paddingTop: "12px",
  display: "flex",
  flexDirection: "column",
  gap: "8px",
};

const fieldStyle: CSSProperties = {
  width: "100%",
  maxWidth: "640px",
  padding: "8px 10px",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  background: "var(--surface)",
  color: "var(--text)",
  fontSize: "14px",
  fontFamily: "inherit",
  boxSizing: "border-box",
};

const buttonStyle: CSSProperties = {
  padding: "6px 12px",
  background: "var(--surface)",
  color: "var(--text)",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  fontWeight: 600,
  fontSize: "13px",
  cursor: "pointer",
};

const primaryButtonStyle: CSSProperties = {
  ...buttonStyle,
  background: "var(--accent)",
  color: "var(--on-accent)",
  borderColor: "var(--accent)",
};

function badgeStyle(tone: "warn" | "ok"): CSSProperties {
  return {
    display: "inline-block",
    padding: "2px 8px",
    borderRadius: "999px",
    fontSize: "12px",
    fontWeight: 600,
    background: tone === "warn" ? "var(--warn-soft, var(--surface))" : "var(--success-soft, var(--surface))",
    color: tone === "warn" ? "var(--warn-text, var(--text))" : "var(--success-text, var(--text))",
    border: "1px solid var(--border)",
  };
}

const KIND_HINT: Record<RemediationInputKind, string> = {
  list: "One per line.",
  choice: "",
  switch: "",
  number: "A number.",
  text: "",
};

interface ValueEditorProps {
  readonly id: string;
  readonly label: string;
  readonly kind: RemediationInputKind;
  readonly validValues: readonly string[];
  readonly text: string;
  readonly disabled: boolean;
  readonly onText: (text: string) => void;
}

function ValueEditor({ id, label, kind, validValues, text, disabled, onText }: ValueEditorProps): ReactElement {
  if (kind === "list") {
    return (
      <textarea
        id={id}
        aria-label={label}
        style={{ ...fieldStyle, minHeight: "64px", resize: "vertical" }}
        value={text}
        disabled={disabled}
        onChange={(event) => onText(event.target.value)}
      />
    );
  }
  if (kind === "choice" || kind === "switch") {
    const options = kind === "switch" ? ["true", "false"] : validValues;
    return (
      <select id={id} aria-label={label} style={fieldStyle} value={text} disabled={disabled} onChange={(event) => onText(event.target.value)}>
        <option value="">Not set</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {kind === "switch" ? (option === "true" ? "Yes" : "No") : option}
          </option>
        ))}
      </select>
    );
  }
  return (
    <input
      id={id}
      aria-label={label}
      type="text"
      inputMode={kind === "number" ? "numeric" : undefined}
      style={fieldStyle}
      value={text}
      disabled={disabled}
      onChange={(event) => onText(event.target.value)}
    />
  );
}

function sameValue(a: RemediationInputValue | null, b: RemediationInputValue | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

interface GroupEditorProps {
  readonly group: RemediationInputGroup;
  readonly canEdit: boolean;
  readonly saving: boolean;
  readonly onSave: (check: string, name: string, value: RemediationInputValue | null) => Promise<void>;
}

/**
 * A value that changes whenever what is stored for a group changes. Used as the editor's
 * key, so a save shows what was stored and not what was typed, without an effect that
 * could reset the field after the first keystroke.
 */
function storedSignature(group: RemediationInputGroup): string {
  return JSON.stringify([group.name, group.tenantValue, group.checks.map((check) => [check.actionId, check.value, check.source])]);
}

function GroupEditor({ group, canEdit, saving, onSave }: GroupEditorProps): ReactElement {
  const kind = inputKind(group);
  const [text, setText] = useState(inputValueToText(group.tenantValue));
  const [showChecks, setShowChecks] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, string>>({});

  const pending = textToInputValue(text, kind);
  const dirty = !sameValue(pending, group.tenantValue);
  const fieldId = `remediation-input-${group.name}`;
  const hint = KIND_HINT[kind];

  return (
    <div style={groupStyle} data-testid={`input-group-${group.name}`}>
      <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
        <label htmlFor={fieldId} style={{ fontWeight: 600, fontSize: "14px" }}>
          {group.name}
        </label>
        {group.missingCount > 0 ? (
          <span style={badgeStyle("warn")} data-testid={`input-missing-${group.name}`}>
            Needed by {group.missingCount} {group.missingCount === 1 ? "action" : "actions"}
          </span>
        ) : group.required ? (
          <span style={badgeStyle("ok")}>Set</span>
        ) : (
          <span style={mutedStyle}>Optional</span>
        )}
      </div>
      <p style={mutedStyle}>
        Used by {group.checks.length} {group.checks.length === 1 ? "check" : "checks"} in this plan.
        {hint ? ` ${hint}` : ""}
        {group.alternatives.length > 0 && (
          <span data-testid={`input-alternatives-${group.name}`}>
            {" "}
            Set this or {group.alternatives.join(" or ")}, not both.
          </span>
        )}
      </p>
      <ValueEditor
        id={fieldId}
        label={`${group.name} for every check in this tenant`}
        kind={kind}
        validValues={group.validValues}
        text={text}
        disabled={!canEdit || saving}
        onText={setText}
      />
      {canEdit && (
        <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
          <button
            type="button"
            style={primaryButtonStyle}
            disabled={!dirty || saving}
            onClick={() => void onSave(SHARED_INPUT_CHECK, group.name, pending)}
            data-testid={`input-save-${group.name}`}
          >
            {saving ? "Saving…" : pending === null && group.tenantValue !== null ? "Clear" : "Save for every check"}
          </button>
          <button
            type="button"
            style={buttonStyle}
            aria-expanded={showChecks}
            onClick={() => setShowChecks((open) => !open)}
            data-testid={`input-checks-toggle-${group.name}`}
          >
            {showChecks ? "Hide checks" : "Set a different value for one check"}
          </button>
        </div>
      )}
      {showChecks && (
        <ul style={{ margin: 0, paddingLeft: "18px", display: "flex", flexDirection: "column", gap: "10px" }}>
          {group.checks.map((check) => {
            const own = check.source === "check" ? check.value : null;
            const draft = overrides[check.actionId] ?? inputValueToText(own);
            const draftValue = textToInputValue(draft, kind);
            const overrideId = `${fieldId}-${check.actionId}`;
            return (
              <li key={check.actionId} data-testid={`input-check-${group.name}-${check.check}`}>
                <label htmlFor={overrideId} style={{ fontSize: "13px", fontWeight: 600 }}>
                  {check.check}
                </label>
                <p style={mutedStyle}>
                  {check.source === "check"
                    ? "Has its own value."
                    : check.source === "tenant"
                      ? "Uses the value above."
                      : check.mandatory
                        ? "No value yet."
                        : "Optional; no value."}
                </p>
                <ValueEditor
                  id={overrideId}
                  label={`${group.name} for ${check.check} only`}
                  kind={kind}
                  validValues={group.validValues}
                  text={draft}
                  disabled={saving}
                  onText={(next) => setOverrides((current) => ({ ...current, [check.actionId]: next }))}
                />
                <button
                  type="button"
                  style={{ ...buttonStyle, marginTop: "6px" }}
                  disabled={saving || sameValue(draftValue, own)}
                  onClick={() => void onSave(check.check, group.name, draftValue)}
                >
                  {draftValue === null && own !== null ? "Use the tenant value" : "Save for this check"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function RemediationInputsPanel({
  planId,
  canEdit = false,
  fetcher,
  onChange,
}: RemediationInputsPanelProps): ReactElement | null {
  const [inputs, setInputs] = useState<RemediationPlanInputs | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savingName, setSavingName] = useState<string | null>(null);
  const [showOptional, setShowOptional] = useState(false);

  const load = useCallback(async (): Promise<RemediationPlanInputs | null> => {
    if (!planId) return null;
    try {
      const loaded = await fetchRemediationPlanInputs(planId, fetcher);
      setInputs(loaded);
      setError(null);
      return loaded;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return null;
    }
  }, [planId, fetcher]);

  useEffect(() => {
    setInputs(null);
    void load();
  }, [load]);

  const groups = useMemo(() => (inputs ? groupPlanInputs(inputs) : []), [inputs]);
  // Most inputs a script takes are optional settings with a sensible default. Only
  // the ones a fix cannot run without are shown until the operator asks for the rest.
  const requiredGroups = useMemo(() => groups.filter((group) => group.required), [groups]);
  const optionalGroups = useMemo(() => groups.filter((group) => !group.required), [groups]);

  const handleSave = async (check: string, name: string, value: RemediationInputValue | null): Promise<void> => {
    if (!inputs) return;
    setSavingName(name);
    setError(null);
    try {
      await saveRemediationInput(inputs.tenantId, { check, name, value }, fetcher);
      const refreshed = await load();
      if (refreshed) onChange?.(refreshed);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingName(null);
    }
  };

  if (!planId) return null;
  // A plan whose actions take no inputs shows nothing; most plans have a few.
  if (inputs && groups.length === 0 && !error) return null;
  if (!inputs && !error) return null;

  return (
    <section style={cardStyle} data-testid="remediation-inputs-panel" aria-label="Remediation inputs">
      <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
        <h2 style={headingStyle}>Inputs this plan needs</h2>
        {inputs && inputs.missingCount > 0 ? (
          <span style={badgeStyle("warn")} data-testid="inputs-missing-count">
            {inputs.missingCount} {inputs.missingCount === 1 ? "action" : "actions"} cannot run yet
          </span>
        ) : (
          inputs && <span style={badgeStyle("ok")}>All set</span>
        )}
      </div>
      <p style={mutedStyle}>
        Some fixes need a value only this tenant can supply, such as the break-glass accounts a Conditional Access policy
        must leave out. Enter each value once: it is stored for this tenant and used by every check that takes it. An
        action whose input is missing is refused when the plan is applied; the others still run.
      </p>
      {error && (
        <p role="alert" style={{ ...mutedStyle, color: "var(--danger-text, var(--text))" }}>
          {error}
        </p>
      )}
      {!canEdit && inputs && <p style={mutedStyle}>You can see these values but not change them.</p>}
      {requiredGroups.length === 0 && inputs && (
        <p style={mutedStyle}>No fix in this plan needs a value from the tenant.</p>
      )}
      {requiredGroups.map((group) => (
        <GroupEditor key={storedSignature(group)} group={group} canEdit={canEdit} saving={savingName === group.name} onSave={handleSave} />
      ))}
      {optionalGroups.length > 0 && (
        <div style={groupStyle}>
          <button
            type="button"
            style={{ ...buttonStyle, alignSelf: "flex-start" }}
            aria-expanded={showOptional}
            onClick={() => setShowOptional((open) => !open)}
            data-testid="inputs-optional-toggle"
          >
            {showOptional ? "Hide" : "Show"} {optionalGroups.length} optional{" "}
            {optionalGroups.length === 1 ? "setting" : "settings"}
          </button>
          {showOptional && (
            <p style={mutedStyle}>
              Each of these has a default. Set one only to change how a fix is applied, for example a policy name.
            </p>
          )}
        </div>
      )}
      {showOptional &&
        optionalGroups.map((group) => (
          <GroupEditor key={storedSignature(group)} group={group} canEdit={canEdit} saving={savingName === group.name} onSave={handleSave} />
        ))}
    </section>
  );
}
