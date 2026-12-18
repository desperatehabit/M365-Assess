"use client";

// CaDeployDrawer — Deploy drawer with CIPP parity for Conditional Access templates (EPIC-015 SPEC.md §3.2, §4.2; T-0287).
// T-1001 (MOCK-05): the break-glass field starts empty and takes the object ID of a real
// user, verified against the tenant directory before preview or deploy (the BFF checks
// again). The drawer never invents a plan or a deploy result when no handler is wired.
import React, { useState, type CSSProperties } from "react";
import type {
  CaTemplate,
  CaDeployDrawerOptions,
  CaDeployPlan,
  CaDeployResult,
} from "../../lib/caApi";
import { isGuid, resolveDirectoryIds } from "../../lib/directoryApi";

/** A verified break-glass account: an existing user in the tenant. */
export interface ResolvedBreakGlassAccount {
  readonly id: string;
  readonly displayName: string;
  readonly upn?: string | null;
}

export interface CaDeployDrawerProps {
  readonly template: CaTemplate | null;
  readonly tenantId: string;
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly onPreviewPlan?: (options: CaDeployDrawerOptions) => Promise<CaDeployPlan>;
  readonly onExecuteDeploy?: (options: CaDeployDrawerOptions) => Promise<CaDeployResult>;
  /** Resolves an object ID to an existing tenant user; defaults to POST /directory/resolve. */
  readonly resolveAccount?: (tenantId: string, objectId: string) => Promise<ResolvedBreakGlassAccount | null>;
}

async function resolveUserAccount(tenantId: string, objectId: string): Promise<ResolvedBreakGlassAccount | null> {
  const resolved = await resolveDirectoryIds(tenantId, [objectId], { types: ["user"] });
  const item = resolved[objectId.toLowerCase()];
  if (!item || item.type !== "user") return null;
  return { id: item.id, displayName: item.displayName, upn: item.upn ?? null };
}

type BreakGlassCheck =
  | { readonly state: "idle" }
  | { readonly state: "checking" }
  | { readonly state: "verified"; readonly account: ResolvedBreakGlassAccount }
  | { readonly state: "invalid"; readonly message: string };

const overlayStyle: CSSProperties = {
  position: "fixed",
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  backgroundColor: "rgba(0, 0, 0, 0.45)",
  zIndex: 1000,
  display: "flex",
  justifyContent: "flex-end",
};

const drawerStyle: CSSProperties = {
  width: "100%",
  maxWidth: "540px",
  height: "100%",
  backgroundColor: "var(--bg, #ffffff)",
  boxShadow: "-4px 0 20px rgba(0, 0, 0, 0.15)",
  display: "flex",
  flexDirection: "column",
  zIndex: 1001,
  overflowY: "auto",
};

const headerStyle: CSSProperties = {
  padding: "20px 24px",
  borderBottom: "1px solid var(--border, #e5e7eb)",
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  backgroundColor: "var(--bg-elev, #f9fafb)",
};

const contentStyle: CSSProperties = {
  padding: "24px",
  display: "flex",
  flexDirection: "column",
  gap: "20px",
  flex: 1,
};

const sectionStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "10px",
  padding: "16px",
  borderRadius: "8px",
  border: "1px solid var(--border, #e5e7eb)",
  backgroundColor: "var(--bg-elev, #f9fafb)",
};

const labelStyle: CSSProperties = {
  fontSize: "13px",
  fontWeight: 600,
  color: "var(--text, #111827)",
};

const inputStyle: CSSProperties = {
  padding: "8px 12px",
  background: "var(--bg, #ffffff)",
  border: "1px solid var(--border, #d1d5db)",
  borderRadius: "6px",
  color: "var(--text, #111827)",
  fontSize: "14px",
  width: "100%",
};

const calloutWarningStyle: CSSProperties = {
  padding: "12px 14px",
  borderRadius: "6px",
  backgroundColor: "var(--warn-soft)",
  border: "1px solid var(--warn)",
  color: "var(--warn-text)",
  fontSize: "13px",
  fontWeight: 500,
};

const footerStyle: CSSProperties = {
  padding: "16px 24px",
  borderTop: "1px solid var(--border)",
  display: "flex",
  justifyContent: "flex-end",
  gap: "10px",
  backgroundColor: "var(--bg-elev)",
};

const primaryButtonStyle: CSSProperties = {
  padding: "9px 18px",
  background: "var(--accent)",
  color: "var(--on-accent)",
  border: "none",
  borderRadius: "6px",
  fontWeight: 600,
  fontSize: "14px",
  cursor: "pointer",
};

const secondaryButtonStyle: CSSProperties = {
  padding: "9px 16px",
  background: "var(--surface)",
  color: "var(--text)",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  fontWeight: 600,
  fontSize: "14px",
  cursor: "pointer",
};

const diffBoxStyle: CSSProperties = {
  padding: "12px",
  backgroundColor: "var(--bg)",
  color: "var(--text)",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  fontFamily: "var(--font-mono, monospace)",
  fontSize: "12px",
  maxHeight: "180px",
  overflowY: "auto",
  display: "flex",
  flexDirection: "column",
  gap: "4px",
};

export const CaDeployDrawer: React.FC<CaDeployDrawerProps> = ({
  template,
  tenantId,
  isOpen,
  onClose,
  onPreviewPlan,
  onExecuteDeploy,
  resolveAccount = resolveUserAccount,
}) => {
  if (!isOpen || !template) return null;

  const [policyName, setPolicyName] = useState(template.name || "");
  // Default state radio to report-only (SPEC §3.2, §4.2, §11.1)
  const [policyState, setPolicyState] = useState<string>("enabledForReportingButNotEnforced");
  const [groupUserHandling, setGroupUserHandling] = useState<string>("all");
  const [overwrite, setOverwrite] = useState<boolean>(false);
  const [disableSecurityDefaults, setDisableSecurityDefaults] = useState<boolean>(false);
  const [createGroups, setCreateGroups] = useState<boolean>(false);
  // Empty by default: a break-glass exclusion must be a real, verified tenant user.
  const [breakGlassAccount, setBreakGlassAccount] = useState<string>("");
  const [breakGlassCheck, setBreakGlassCheck] = useState<BreakGlassCheck>({ state: "idle" });

  const [plan, setPlan] = useState<CaDeployPlan | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [deployLoading, setDeployLoading] = useState(false);
  const [deployResult, setDeployResult] = useState<CaDeployResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const getOptions = (isPreview: boolean): CaDeployDrawerOptions => ({
    tenantId,
    policyName: policyName.trim() || template.name,
    policyState,
    groupUserHandling,
    createGroups,
    overwrite,
    disableSecurityDefaults,
    breakGlassExclusions:
      breakGlassCheck.state === "verified" ? [breakGlassCheck.account.id] : [],
    preview: isPreview,
  });

  const breakGlassEntered = breakGlassAccount.trim().length > 0;
  // An entered but unverified value blocks preview and deploy; it is never sent.
  const breakGlassBlocking = breakGlassEntered && breakGlassCheck.state !== "verified";

  const verifyBreakGlass = async (): Promise<void> => {
    const value = breakGlassAccount.trim();
    if (!value) {
      setBreakGlassCheck({ state: "idle" });
      return;
    }
    if (!isGuid(value)) {
      setBreakGlassCheck({
        state: "invalid",
        message: "Enter the object ID of the break-glass user (a GUID), not a UPN or display name.",
      });
      return;
    }
    setBreakGlassCheck({ state: "checking" });
    try {
      const account = await resolveAccount(tenantId, value);
      setBreakGlassCheck(
        account
          ? { state: "verified", account }
          : { state: "invalid", message: "No user with this object ID exists in the tenant." },
      );
    } catch (err) {
      setBreakGlassCheck({
        state: "invalid",
        message: `Could not verify the account: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  };

  const handlePreview = async () => {
    setPreviewLoading(true);
    setError(null);
    try {
      if (breakGlassBlocking) {
        throw new Error("Verify the break-glass account before previewing.");
      }
      if (!onPreviewPlan) {
        throw new Error("Plan preview is not available here.");
      }
      const p = await onPreviewPlan(getOptions(true));
      setPlan(p);
    } catch (err: any) {
      setError(err.message || "Failed to generate plan");
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleDeploy = async () => {
    setDeployLoading(true);
    setError(null);
    try {
      if (breakGlassBlocking) {
        throw new Error("Verify the break-glass account before deploying.");
      }
      if (!onExecuteDeploy) {
        throw new Error("Deploy is not available here.");
      }
      const res = await onExecuteDeploy(getOptions(false));
      setDeployResult(res);
    } catch (err: any) {
      setError(err.message || "Deployment failed");
    } finally {
      setDeployLoading(false);
    }
  };

  return (
    <div style={overlayStyle} onClick={onClose} data-testid="ca-deploy-drawer-overlay">
      <div
        style={drawerStyle}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ca-deploy-title"
      >
        {/* Header */}
        <div style={headerStyle}>
          <div>
            <h2 id="ca-deploy-title" style={{ margin: 0, fontSize: "18px", fontWeight: 700 }}>
              Deploy CA Template
            </h2>
            <span style={{ fontSize: "13px", color: "var(--text-muted, #6b7280)" }}>
              Template: <strong>{template.name}</strong> · Tenant: <strong>{tenantId}</strong>
            </span>
          </div>
          <button
            style={{ background: "none", border: "none", fontSize: "20px", cursor: "pointer", color: "var(--muted)" }}
            onClick={onClose}
            aria-label="Close deploy drawer"
          >
            ×
          </button>
        </div>

        {/* Content */}
        <div style={contentStyle}>
          {error ? (
            <div style={{ padding: "12px", backgroundColor: "var(--danger-soft)", color: "var(--danger-text)", border: "1px solid var(--danger-border)", borderRadius: "6px", fontSize: "13px" }}>
              {error}
            </div>
          ) : null}

          {deployResult?.success ? (
            <div style={{ padding: "16px", backgroundColor: "var(--success-soft)", color: "var(--success-text)", borderRadius: "8px" }} data-testid="ca-deploy-success">
              <strong style={{ fontSize: "15px" }}>Deployment Succeeded!</strong>
              <div style={{ fontSize: "13px", marginTop: "4px" }}>
                Policy <strong>{policyName || template.name}</strong> was created in state{" "}
                <strong>{policyState}</strong>.
              </div>
            </div>
          ) : null}

          {/* Policy Name */}
          <div style={sectionStyle}>
            <label style={labelStyle} htmlFor="ca-deploy-policy-name">
              Policy Name in Target Tenant
            </label>
            <input
              id="ca-deploy-policy-name"
              style={inputStyle}
              type="text"
              value={policyName}
              onChange={(e) => setPolicyName(e.target.value)}
              data-testid="ca-deploy-name-input"
            />
          </div>

          {/* Group / User Handling Radio */}
          <div style={sectionStyle}>
            <span style={labelStyle}>Group & User Handling</span>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px" }}>
                <input
                  type="radio"
                  name="groupUserHandling"
                  value="all"
                  checked={groupUserHandling === "all"}
                  onChange={() => setGroupUserHandling("all")}
                  data-testid="handling-all"
                />
                Target All Users (standard template default)
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px" }}>
                <input
                  type="radio"
                  name="groupUserHandling"
                  value="assigned"
                  checked={groupUserHandling === "assigned"}
                  onChange={() => setGroupUserHandling("assigned")}
                  data-testid="handling-assigned"
                />
                Use Assigned Groups / Users specified in template
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px" }}>
                <input
                  type="radio"
                  name="groupUserHandling"
                  value="custom"
                  checked={groupUserHandling === "custom"}
                  onChange={() => setGroupUserHandling("custom")}
                  data-testid="handling-custom"
                />
                Custom scope
              </label>
            </div>
          </div>

          {/* Policy State Radio (Report-only recommended) */}
          <div style={sectionStyle}>
            <span style={labelStyle}>Policy State</span>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px" }}>
                <input
                  type="radio"
                  name="deployPolicyState"
                  value="enabledForReportingButNotEnforced"
                  checked={policyState === "enabledForReportingButNotEnforced"}
                  onChange={() => setPolicyState("enabledForReportingButNotEnforced")}
                  data-testid="state-reportonly"
                />
                <strong>Report-only</strong> (Recommended: test before enforcing)
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px" }}>
                <input
                  type="radio"
                  name="deployPolicyState"
                  value="enabled"
                  checked={policyState === "enabled"}
                  onChange={() => setPolicyState("enabled")}
                  data-testid="state-enabled"
                />
                On (Enforced immediately)
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px" }}>
                <input
                  type="radio"
                  name="deployPolicyState"
                  value="disabled"
                  checked={policyState === "disabled"}
                  onChange={() => setPolicyState("disabled")}
                  data-testid="state-disabled"
                />
                Off (Disabled)
              </label>
            </div>
          </div>

          {/* Toggles: Overwrite, Security Defaults, Create Groups */}
          <div style={sectionStyle}>
            <span style={labelStyle}>Deployment Switches</span>

            <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px" }}>
              <input
                type="checkbox"
                checked={overwrite}
                onChange={(e) => setOverwrite(e.target.checked)}
                data-testid="switch-overwrite"
              />
              Overwrite existing policy with the same name
            </label>

            <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px" }}>
              <input
                type="checkbox"
                checked={disableSecurityDefaults}
                onChange={(e) => setDisableSecurityDefaults(e.target.checked)}
                data-testid="switch-disable-security-defaults"
              />
              Disable Security Defaults in target tenant
            </label>

            {/* Explicit Callout when Disable Security Defaults is checked */}
            {disableSecurityDefaults ? (
              <div style={calloutWarningStyle} data-testid="security-defaults-callout">
                ⚠️ <strong>Explicit Callout:</strong> Disabling Security Defaults will allow custom
                Conditional Access policies to take effect, but turns off Microsoft-managed baseline
                protections. Ensure this policy provides adequate replacement security.
              </div>
            ) : null}

            <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px" }}>
              <input
                type="checkbox"
                checked={createGroups}
                onChange={(e) => setCreateGroups(e.target.checked)}
                data-testid="switch-create-groups"
              />
              Automatically create required targeting groups if missing
            </label>
          </div>

          {/* Break-glass Exclusion */}
          <div style={sectionStyle}>
            <label style={labelStyle} htmlFor="ca-deploy-breakglass">
              Break-Glass Exclusion Account (user object ID)
            </label>
            <div style={{ display: "flex", gap: "8px" }}>
              <input
                id="ca-deploy-breakglass"
                style={{ ...inputStyle, flex: 1 }}
                type="text"
                placeholder="Object ID of an existing emergency-access user"
                value={breakGlassAccount}
                onChange={(e) => {
                  setBreakGlassAccount(e.target.value);
                  setBreakGlassCheck({ state: "idle" });
                }}
                onBlur={() => void verifyBreakGlass()}
                data-testid="ca-deploy-breakglass-input"
              />
              <button
                type="button"
                style={secondaryButtonStyle}
                onClick={() => void verifyBreakGlass()}
                disabled={!breakGlassEntered || breakGlassCheck.state === "checking"}
                data-testid="ca-deploy-breakglass-verify"
              >
                {breakGlassCheck.state === "checking" ? "Checking..." : "Verify"}
              </button>
            </div>
            {breakGlassCheck.state === "verified" ? (
              <span style={{ fontSize: "12px", color: "var(--success-text)" }} data-testid="ca-deploy-breakglass-verified">
                Verified: {breakGlassCheck.account.displayName}
                {breakGlassCheck.account.upn ? ` (${breakGlassCheck.account.upn})` : ""}
              </span>
            ) : breakGlassCheck.state === "invalid" ? (
              <span style={{ fontSize: "12px", color: "var(--danger-text)" }} role="alert" data-testid="ca-deploy-breakglass-invalid">
                {breakGlassCheck.message}
              </span>
            ) : (
              <span style={{ fontSize: "12px", color: "var(--muted)" }}>
                Optional. Only an account that resolves to an existing user in this tenant is excluded; an
                &quot;All users&quot; block template is refused without one.
              </span>
            )}
          </div>

          {/* Plan Preview */}
          {plan ? (
            <div style={sectionStyle} data-testid="ca-deploy-plan-box">
              <span style={{ ...labelStyle, color: "var(--success-text)" }}>
                Plan Preview: {plan.action.toUpperCase()}
              </span>
              <div style={diffBoxStyle}>
                {plan.diff.map((line, idx) => (
                  <div
                    key={idx}
                    style={{
                      color: line.startsWith("+")
                        ? "var(--success-text)"
                        : line.startsWith("!")
                        ? "var(--warn-text)"
                        : line.startsWith("~")
                        ? "var(--accent-text)"
                        : "var(--text)",
                    }}
                  >
                    {line}
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div style={footerStyle}>
          <button style={secondaryButtonStyle} onClick={onClose}>
            Cancel
          </button>
          <button
            style={secondaryButtonStyle}
            onClick={handlePreview}
            disabled={previewLoading || deployLoading || breakGlassBlocking}
            data-testid="preview-deploy-btn"
          >
            {previewLoading ? "Generating plan..." : "Preview plan"}
          </button>
          <button
            style={primaryButtonStyle}
            onClick={handleDeploy}
            disabled={deployLoading || breakGlassBlocking}
            data-testid="execute-deploy-btn"
          >
            {deployLoading ? "Deploying..." : "Deploy policy"}
          </button>
        </div>
      </div>
    </div>
  );
};
