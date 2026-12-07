"use client";

// Remediation inputs (T-0983, T-0992).
// Some remediations need a value only the tenant can supply: the break-glass
// accounts a Conditional Access policy must exclude, an allowed domain, a
// notification address. This panel lists the inputs a plan's actions take,
// grouped by name, with:
//   - which checks need each input and what each control changes and why,
//   - a searchable Entra group or user picker for ID-based inputs, and
//   - per-check overrides when one check needs its own value.
// Values are stored per tenant and sent with every apply. Nothing here changes
// the tenant. Zero colour literals: report theme tokens only.

import React, { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import {
  SHARED_INPUT_CHECK,
  fetchDirectoryOptionsForPicker,
  fetchRemediationPlanInputs,
  groupPlanInputs,
  inputKind,
  inputValueToText,
  saveRemediationInput,
  textToInputValue,
  type Fetcher,
  type RemediationInputGroup,
  type RemediationInputKind,
  type RemediationInputPicker,
  type RemediationInputValue,
  type RemediationPlanInputs,
} from "../../lib/remediationApi";
import { CheckContextDetails, cisBadgeStyle, disruptionBadgeStyle } from "./CheckContextDetails";
import {
  EMPTY_DIR,
  RemediationValueEditor as ValueEditor,
  type DirectoryState,
} from "./RemediationInputControl";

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
  paddingTop: "14px",
  display: "flex",
  flexDirection: "column",
  gap: "10px",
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

const checksBoxStyle: CSSProperties = {
  border: "1px solid var(--border)",
  borderRadius: "6px",
  background: "var(--bg)",
  padding: "8px 10px",
  display: "flex",
  flexDirection: "column",
  gap: "6px",
  maxHeight: "280px",
  overflowY: "auto",
};

const checkItemRowStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "6px",
  paddingBottom: "6px",
  borderBottom: "1px solid var(--border)",
};

const summaryStyle: CSSProperties = {
  cursor: "pointer",
  fontSize: "12px",
  fontWeight: 600,
  color: "var(--accent-text, var(--text-soft))",
  userSelect: "none",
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

function sameValue(a: RemediationInputValue | null, b: RemediationInputValue | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

interface GroupEditorProps {
  readonly group: RemediationInputGroup;
  readonly canEdit: boolean;
  readonly saving: boolean;
  readonly directory?: DirectoryState;
  readonly onRetryDirectory?: () => void;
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

function GroupEditor({ group, canEdit, saving, directory, onRetryDirectory, onSave }: GroupEditorProps): ReactElement {
  const kind = inputKind(group);
  const [text, setText] = useState(inputValueToText(group.tenantValue));
  const [showChecks, setShowChecks] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, string>>({});

  const pending = textToInputValue(text, kind, group.picker);
  const dirty = !sameValue(pending, group.tenantValue);
  const fieldId = `remediation-input-${group.name}`;
  const hint = KIND_HINT[kind];

  return (
    <div style={groupStyle} data-testid={`input-group-${group.name}`}>
      <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
        <label htmlFor={fieldId} style={{ fontWeight: 700, fontSize: "14px" }}>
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

      {group.description && (
        <p style={{ margin: 0, fontSize: "13px", color: "var(--text)" }} data-testid={`input-desc-${group.name}`}>
          {group.description}
        </p>
      )}

      <p style={mutedStyle}>
        Used by {group.checks.length} {group.checks.length === 1 ? "check" : "checks"} in this plan.
        {hint && !group.picker ? ` ${hint}` : ""}
        {group.alternatives.length > 0 && (
          <span data-testid={`input-alternatives-${group.name}`}>
            {" "}
            Set this or {group.alternatives.join(" or ")}, not both.
          </span>
        )}
      </p>

      {/* Always-visible summary of the checks requiring this input, with expandable control rationale & impact */}
      <div style={checksBoxStyle} data-testid={`input-used-by-${group.name}`}>
        {group.checks.map((check, idx) => {
          const info = check.checkInfo;
          const isLast = idx === group.checks.length - 1;
          return (
            <div
              key={check.actionId}
              style={{
                ...checkItemRowStyle,
                ...(isLast ? { borderBottom: "none", paddingBottom: 0 } : {}),
              }}
            >
              <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap", fontSize: "13px" }}>
                <code style={{ fontFamily: "var(--font-mono, monospace)", fontWeight: 600 }}>{check.check}</code>
                {info?.cisControlId && <span style={cisBadgeStyle}>CIS {info.cisControlId}</span>}
                {info?.name && <span>{info.name}</span>}
                {info?.disruptionRisk && <span style={disruptionBadgeStyle}>User-impacting</span>}
              </div>
              {(info || check.parameterDescription) && (
                <details>
                  <summary style={summaryStyle}>What this changes &amp; why</summary>
                  <div style={{ marginTop: "6px" }}>
                    <CheckContextDetails info={info} parameterDescription={check.parameterDescription} />
                  </div>
                </details>
              )}
            </div>
          );
        })}
      </div>

      <ValueEditor
        id={fieldId}
        label={`${group.name} for every check in this tenant`}
        kind={kind}
        validValues={group.validValues}
        picker={group.picker}
        directory={directory}
        onRetryDirectory={onRetryDirectory}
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
            const draftValue = textToInputValue(draft, kind, group.picker);
            const overrideId = `${fieldId}-${check.actionId}`;
            const info = check.checkInfo;
            return (
              <li key={check.actionId} data-testid={`input-check-${group.name}-${check.check}`}>
                <label htmlFor={overrideId} style={{ fontSize: "13px", fontWeight: 600 }}>
                  {check.check}
                  {info?.name ? ` — ${info.name}` : ""}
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
                  picker={group.picker}
                  directory={directory}
                  onRetryDirectory={onRetryDirectory}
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
  const [directories, setDirectories] = useState<Partial<Record<RemediationInputPicker, DirectoryState>>>({});
  const requestedPickersRef = useRef<Set<RemediationInputPicker>>(new Set());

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
    setDirectories({});
    requestedPickersRef.current = new Set();
    void load();
  }, [load]);

  const groups = useMemo(() => (inputs ? groupPlanInputs(inputs) : []), [inputs]);
  const requiredGroups = useMemo(() => groups.filter((group) => group.required), [groups]);
  const optionalGroups = useMemo(() => groups.filter((group) => !group.required), [groups]);

  // Only fetch picker directories for groups currently visible (required, or optional once expanded)
  // so hidden optional settings don't trigger unnecessary Exchange/SPO lookups on page load.
  const visiblePickers = useMemo(() => {
    const visible = showOptional ? groups : requiredGroups;
    const set = new Set<RemediationInputPicker>();
    for (const g of visible) {
      if (g.picker) set.add(g.picker);
    }
    return [...set];
  }, [groups, requiredGroups, showOptional]);

  const loadDirectory = useCallback(
    async (tenantId: string, picker: RemediationInputPicker): Promise<void> => {
      setDirectories((prev) => ({ ...prev, [picker]: { loading: true, items: null, error: null } }));
      try {
        const items = await fetchDirectoryOptionsForPicker(tenantId, picker, fetcher);
        setDirectories((prev) => ({ ...prev, [picker]: { loading: false, items, error: null } }));
      } catch (err) {
        setDirectories((prev) => ({
          ...prev,
          [picker]: {
            loading: false,
            items: null,
            error: err instanceof Error ? err.message : String(err),
          },
        }));
      }
    },
    [fetcher],
  );

  useEffect(() => {
    if (!inputs?.tenantId) return;
    for (const picker of visiblePickers) {
      if (requestedPickersRef.current.has(picker)) continue;
      requestedPickersRef.current.add(picker);
      void loadDirectory(inputs.tenantId, picker);
    }
  }, [inputs?.tenantId, visiblePickers, loadDirectory]);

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

  const directoryFor = (picker: RemediationInputPicker | null): DirectoryState | undefined =>
    picker ? (directories[picker] ?? EMPTY_DIR) : undefined;

  const retryFor = (picker: RemediationInputPicker | null): (() => void) | undefined => {
    if (!inputs?.tenantId || !picker) return undefined;
    return () => void loadDirectory(inputs.tenantId, picker);
  };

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
        must leave out or the Entra groups a policy targets. Review which checks use each input and what they change,
        then enter each value once to store it for this tenant.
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
        <GroupEditor
          key={storedSignature(group)}
          group={group}
          canEdit={canEdit}
          saving={savingName === group.name}
          directory={directoryFor(group.picker)}
          onRetryDirectory={retryFor(group.picker)}
          onSave={handleSave}
        />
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
          <GroupEditor
            key={storedSignature(group)}
            group={group}
            canEdit={canEdit}
            saving={savingName === group.name}
            directory={directoryFor(group.picker)}
            onRetryDirectory={retryFor(group.picker)}
            onSave={handleSave}
          />
        ))}
    </section>
  );
}
