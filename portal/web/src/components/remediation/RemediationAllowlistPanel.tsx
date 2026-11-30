"use client";

// Fixes allowed for a tenant (T-0987).
// A remediation is applied to a tenant only when its check is on that tenant's
// list. The list is opt-in: a tenant starts with nothing allowed, so nothing is
// changed in a customer's tenant unless someone chose it for that customer.
// This panel lists the automated fixes in the current plan, shows which are
// allowed, and saves the choice. Being allowed is necessary, not sufficient: a
// fix that has not been validated cannot be applied, and is shown as such.
// Nothing here changes the tenant. Zero colour literals: report theme tokens only.

import React, { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactElement } from "react";
import {
  allowlistCandidates,
  fetchRemediationAllowlist,
  saveRemediationAllowlist,
  type Fetcher,
  type RemediationPlanResponse,
} from "../../lib/remediationApi";
import { CheckContextDetails, cisBadgeStyle, disruptionBadgeStyle } from "./CheckContextDetails";

export interface RemediationAllowlistPanelProps {
  readonly tenantId: string;
  readonly plan: RemediationPlanResponse | null;
  /** True when the caller holds `Remediation.Apply`, which changing the list requires. */
  readonly canEdit?: boolean;
  readonly fetcher?: Fetcher;
  /** Called after the list is saved, with the checks now allowed. */
  readonly onSaved?: (checks: readonly string[]) => void;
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

const badgeStyle: CSSProperties = {
  display: "inline-block",
  padding: "2px 8px",
  borderRadius: "999px",
  fontSize: "12px",
  fontWeight: 600,
  background: "var(--surface)",
  border: "1px solid var(--border)",
};

const listStyle: CSSProperties = {
  margin: 0,
  padding: 0,
  listStyle: "none",
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(360px, 1fr))",
  gap: "10px 16px",
  alignItems: "start",
};

const detailsSummaryStyle: CSSProperties = {
  cursor: "pointer",
  fontSize: "12px",
  color: "var(--accent-text, var(--text-soft))",
  fontWeight: 600,
};

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const item of a) if (!b.has(item)) return false;
  return true;
}

export function RemediationAllowlistPanel({
  tenantId,
  plan,
  canEdit = false,
  fetcher,
  onSaved,
}: RemediationAllowlistPanelProps): ReactElement | null {
  const [stored, setStored] = useState<ReadonlySet<string> | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNote, setSavedNote] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    if (!tenantId) return;
    try {
      const loaded = await fetchRemediationAllowlist(tenantId, fetcher);
      const checks = new Set((Array.isArray(loaded?.checks) ? loaded.checks : []).map((entry) => entry.check));
      setStored(checks);
      setChosen(new Set(checks));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [tenantId, fetcher]);

  useEffect(() => {
    setStored(null);
    setSavedNote(false);
    void load();
  }, [load]);

  const candidates = useMemo(() => allowlistCandidates(plan), [plan]);
  const candidateChecks = useMemo(() => new Set(candidates.map((candidate) => candidate.check)), [candidates]);
  // Checks allowed for the tenant that this plan has no action for. They stay on the
  // list when it is saved: a plan from another run may use them.
  const elsewhere = useMemo(
    () => (stored ? Array.from(stored).filter((check) => !candidateChecks.has(check)).sort() : []),
    [stored, candidateChecks],
  );

  if (!tenantId || !plan) return null;
  if (stored === null && !error) return null;

  const allowedInPlan = candidates.filter((candidate) => chosen.has(candidate.check)).length;
  const dirty = stored !== null && !sameSet(stored, chosen);

  const toggle = (check: string): void => {
    setSavedNote(false);
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(check)) next.delete(check);
      else next.add(check);
      return next;
    });
  };

  const allowValidated = (): void => {
    setSavedNote(false);
    setChosen((current) => {
      const next = new Set(current);
      for (const candidate of candidates) if (candidate.validated) next.add(candidate.check);
      return next;
    });
  };

  const clearPlan = (): void => {
    setSavedNote(false);
    setChosen((current) => {
      const next = new Set(current);
      for (const candidate of candidates) next.delete(candidate.check);
      return next;
    });
  };

  const handleSave = async (): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      const saved = await saveRemediationAllowlist(tenantId, Array.from(chosen).sort(), fetcher);
      const checks = new Set((Array.isArray(saved?.checks) ? saved.checks : []).map((entry) => entry.check));
      setStored(checks);
      setChosen(new Set(checks));
      setSavedNote(true);
      onSaved?.(Array.from(checks).sort());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section style={cardStyle} data-testid="remediation-allowlist-panel" aria-label="Fixes allowed for this tenant">
      <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
        <h2 style={headingStyle}>Fixes allowed for this tenant</h2>
        <span style={badgeStyle} data-testid="allowlist-count">
          {allowedInPlan} of {candidates.length} in this plan
        </span>
      </div>
      <p style={mutedStyle}>
        A fix is applied to this tenant only if it is ticked here. Nothing is allowed until you choose it, and the choice
        is kept for this tenant alone. A fix that has not been validated cannot be applied even when ticked.
      </p>
      {error && (
        <p role="alert" style={{ ...mutedStyle, color: "var(--danger-text, var(--text))" }}>
          {error}
        </p>
      )}
      {candidates.length === 0 && <p style={mutedStyle}>This plan has no automated fixes to allow.</p>}
      {!canEdit && stored !== null && <p style={mutedStyle}>You can see the list but not change it.</p>}

      {candidates.length > 0 && (
        <ul style={listStyle}>
          {candidates.map((candidate) => {
            const id = `allow-${candidate.check}`;
            const info = candidate.checkInfo;
            const hasContext = Boolean(
              info?.remediationSummary || info?.rationale || info?.impact || info?.disruptionNote,
            );
            return (
              <li key={candidate.check} data-testid={`allowlist-item-${candidate.check}`}>
                <label htmlFor={id} style={{ display: "flex", gap: "8px", alignItems: "flex-start", fontSize: "13px" }}>
                  <input
                    id={id}
                    type="checkbox"
                    checked={chosen.has(candidate.check)}
                    disabled={!canEdit || saving}
                    onChange={() => toggle(candidate.check)}
                  />
                  <span style={{ display: "flex", flexDirection: "column", gap: "3px" }}>
                    <span style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                      <span style={{ fontWeight: 600, fontFamily: "var(--font-mono, monospace)" }}>{candidate.check}</span>
                      {info?.cisControlId && <span style={cisBadgeStyle}>CIS {info.cisControlId}</span>}
                      {info?.disruptionRisk && <span style={disruptionBadgeStyle}>User-impacting</span>}
                    </span>
                    {(candidate.finding || info?.name) && (
                      <span>{candidate.finding || info?.name}</span>
                    )}
                    {!candidate.validated && (
                      <span style={{ color: "var(--text-soft)" }} data-testid={`allowlist-unvalidated-${candidate.check}`}>
                        (not validated yet; cannot be applied)
                      </span>
                    )}
                  </span>
                </label>
                {hasContext && (
                  <details style={{ marginLeft: "24px", marginTop: "4px" }} data-testid={`allowlist-context-${candidate.check}`}>
                    <summary style={detailsSummaryStyle}>Why &amp; what this changes</summary>
                    <div style={{ marginTop: "6px" }}>
                      <CheckContextDetails info={info} />
                    </div>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {elsewhere.length > 0 && (
        <p style={mutedStyle} data-testid="allowlist-elsewhere">
          Also allowed for this tenant, with no action in this plan: {elsewhere.join(", ")}.
        </p>
      )}

      {canEdit && (
        <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
          <button type="button" style={primaryButtonStyle} disabled={!dirty || saving} onClick={() => void handleSave()} data-testid="allowlist-save">
            {saving ? "Saving…" : "Save"}
          </button>
          <button type="button" style={buttonStyle} disabled={saving || candidates.length === 0} onClick={allowValidated} data-testid="allowlist-allow-validated">
            Tick all validated
          </button>
          <button type="button" style={buttonStyle} disabled={saving || allowedInPlan === 0} onClick={clearPlan} data-testid="allowlist-clear">
            Untick all
          </button>
          {dirty && <span style={mutedStyle}>Not saved yet.</span>}
        </div>
      )}
      {savedNote && (
        <p style={mutedStyle} data-testid="allowlist-saved-note">
          Saved. The plan below was made with the previous list: generate it again to see what can now be applied.
        </p>
      )}
    </section>
  );
}
