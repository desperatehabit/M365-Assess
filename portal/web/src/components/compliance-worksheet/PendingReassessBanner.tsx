"use client";

// Sticky batched post-fix re-assessment banner shared across CIS, CMMC/SSP, and /remediation.
// Zero colour literals: report theme tokens only.

import React, { type CSSProperties, type ReactElement } from "react";
import type { TrackedRemediationItem } from "./types";

export interface PendingReassessBannerProps {
  readonly sections: readonly string[];
  readonly trackedChecks: readonly TrackedRemediationItem[];
  readonly canPlan: boolean;
  readonly disabled?: boolean;
  readonly onReassessNow: () => void;
  readonly onDismiss: () => void;
  readonly testIdPrefix?: string;
}

const bannerStyle: CSSProperties = {
  background: "var(--bg-elev)",
  border: "1px solid var(--accent)",
  borderRadius: "var(--radius, 10px)",
  boxShadow: "var(--shadow-card)",
  position: "sticky",
  top: "8px",
  zIndex: 20,
  padding: "12px 16px",
  display: "flex",
  flexDirection: "row",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "12px",
};

const mutedStyle: CSSProperties = { color: "var(--text-soft)", fontSize: "13px" };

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

export function PendingReassessBanner({
  sections,
  trackedChecks,
  canPlan,
  disabled = false,
  onReassessNow,
  onDismiss,
  testIdPrefix = "worksheet",
}: PendingReassessBannerProps): ReactElement | null {
  if (sections.length === 0) return null;

  return (
    <div
      role="region"
      aria-label="Pending re-assessment"
      data-testid={`${testIdPrefix}-pending-reassess-banner`}
      style={bannerStyle}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: "220px", flex: "1 1 280px" }}>
        <strong style={{ fontSize: "14px", color: "var(--text)" }}>
          {trackedChecks.length > 0
            ? `${trackedChecks.length} fix${trackedChecks.length === 1 ? "" : "es"} applied — ready to re-assess ${sections.join(", ")}`
            : `Ready to re-assess ${sections.join(", ")}`}
        </strong>
        <span style={mutedStyle}>
          Keep applying fixes, then run one combined re-assessment{canPlan ? " and remediation plan sync" : ""} when ready.
          {trackedChecks.length > 0 && trackedChecks.length <= 5
            ? ` (${trackedChecks.map((item) => item.checkId).join(", ")})`
            : ""}
        </span>
      </div>
      <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
        <button
          type="button"
          style={disabled ? { ...primaryButtonStyle, opacity: 0.45, cursor: "not-allowed" } : primaryButtonStyle}
          disabled={disabled}
          onClick={onReassessNow}
          data-testid={`${testIdPrefix}-reassess-pending-button`}
        >
          Re-assess {sections.join(", ")} now
        </button>
        <button
          type="button"
          style={buttonStyle}
          onClick={onDismiss}
          data-testid={`${testIdPrefix}-reassess-pending-dismiss`}
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
