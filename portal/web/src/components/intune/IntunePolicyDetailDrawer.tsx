"use client";

// IntunePolicyDetailDrawer — Off-canvas detail panel for an Intune policy (EPIC-016 SPEC.md §3.1; T-0303).
// Shows settings and assignments with Entra group ID-to-name resolution. Provides Clone to template action.
import React, { useMemo, type CSSProperties } from "react";
import { useResolvedDirectoryIds } from "../../lib/directoryApi";
import type { IntunePolicyItem } from "../../lib/intuneApi";
import { ResolvedEntityBadge } from "../shared";
import type { IntunePolicyRowAction } from "./IntunePolicyTable";

export interface IntunePolicyDetailDrawerProps {
  readonly policy: IntunePolicyItem;
  readonly tenantId?: string;
  readonly onClose: () => void;
  readonly onAction?: (action: IntunePolicyRowAction) => void;
}

const overlayStyle: CSSProperties = {
  position: "fixed",
  inset: 0,
  background: "rgba(0,0,0,0.45)",
  zIndex: 200,
  display: "flex",
  justifyContent: "flex-end",
};

const drawerStyle: CSSProperties = {
  width: "440px",
  maxWidth: "90vw",
  height: "100%",
  background: "var(--bg)",
  color: "var(--text)",
  borderLeft: "1px solid var(--border)",
  boxShadow: "-4px 0 24px var(--shadow, rgba(0,0,0,0.35))",
  display: "flex",
  flexDirection: "column",
  overflow: "hidden",
};

const drawerHeaderStyle: CSSProperties = {
  padding: "20px 24px 16px",
  borderBottom: "1px solid var(--border)",
  background: "var(--bg-elev)",
  display: "flex",
  justifyContent: "space-between",
  alignItems: "flex-start",
};

const drawerBodyStyle: CSSProperties = {
  flex: 1,
  overflowY: "auto",
  padding: "20px 24px",
  display: "flex",
  flexDirection: "column",
  gap: "20px",
};

const sectionTitleStyle: CSSProperties = {
  fontSize: "12px",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.07em",
  color: "var(--muted)",
  marginBottom: "8px",
};

const metaGridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: "12px",
};

const metaItemStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "2px",
};

const metaLabelStyle: CSSProperties = {
  fontSize: "11px",
  color: "var(--muted)",
  fontWeight: 500,
};

const metaValueStyle: CSSProperties = {
  fontSize: "14px",
  fontWeight: 500,
  color: "var(--text)",
};

const closeBtnStyle: CSSProperties = {
  background: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  cursor: "pointer",
  fontSize: "18px",
  lineHeight: 1,
  color: "var(--text-soft, var(--muted))",
  padding: "4px 9px",
};

const actionBtnStyle: CSSProperties = {
  padding: "6px 12px",
  fontSize: "13px",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  background: "var(--surface)",
  cursor: "pointer",
  color: "var(--text)",
  fontWeight: 500,
};

const cloneBtnStyle: CSSProperties = {
  ...actionBtnStyle,
  background: "var(--accent)",
  color: "var(--on-accent, #ffffff)",
  border: "1px solid var(--accent)",
  fontWeight: 600,
};

const assignmentBadgeStyle: CSSProperties = {
  backgroundColor: "var(--accent-soft, var(--surface))",
  color: "var(--accent-text, var(--text))",
  border: "1px solid color-mix(in oklab, var(--accent) 35%, var(--border))",
};

function formatDate(dt: string | null | undefined): string {
  if (!dt) return "—";
  try {
    return new Date(dt).toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return dt;
  }
}

export function IntunePolicyDetailDrawer({
  policy,
  tenantId,
  onClose,
  onAction,
}: IntunePolicyDetailDrawerProps) {
  const assignmentIds = useMemo(
    () => policy.assignments.map((a) => a.target).filter(Boolean),
    [policy.assignments],
  );
  const resolved = useResolvedDirectoryIds(tenantId, assignmentIds, { types: ["group"] });

  return (
    <div style={overlayStyle} role="dialog" aria-modal="true" aria-label="Policy detail">
      <div style={drawerStyle}>
        {/* Header */}
        <div style={drawerHeaderStyle}>
          <div>
            <h3
              style={{ margin: 0, fontSize: "16px", fontWeight: 700, marginBottom: "4px", color: "var(--text)" }}
            >
              {policy.displayName || policy.name}
            </h3>
            <span style={{ fontSize: "12px", color: "var(--muted)" }}>
              {policy.policyType} · {policy.platform}
            </span>
          </div>
          <button type="button" style={closeBtnStyle} onClick={onClose} aria-label="Close drawer">
            ×
          </button>
        </div>

        {/* Body */}
        <div style={drawerBodyStyle}>
          {/* Meta */}
          <div>
            <div style={sectionTitleStyle}>Details</div>
            <div style={metaGridStyle}>
              <div style={metaItemStyle}>
                <span style={metaLabelStyle}>Platform</span>
                <span style={metaValueStyle}>{policy.platform}</span>
              </div>
              <div style={metaItemStyle}>
                <span style={metaLabelStyle}>Type</span>
                <span style={metaValueStyle}>{policy.policyType}</span>
              </div>
              <div style={metaItemStyle}>
                <span style={metaLabelStyle}>Last modified</span>
                <span style={metaValueStyle}>{formatDate(policy.lastModifiedDateTime)}</span>
              </div>
              <div style={metaItemStyle}>
                <span style={metaLabelStyle}>Modified by</span>
                <span style={metaValueStyle}>{policy.modifiedBy ?? "—"}</span>
              </div>
            </div>
          </div>

          {/* Assignments */}
          <div>
            <div style={sectionTitleStyle}>
              Assignments ({policy.assignedToCount})
            </div>
            {policy.assignments.length === 0 ? (
              <p style={{ margin: 0, color: "var(--muted)", fontSize: "13px" }}>
                No assignments.
              </p>
            ) : (
              <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                {policy.assignments.map((a) => (
                  <ResolvedEntityBadge
                    key={a.id}
                    id={a.target}
                    resolved={resolved}
                    style={assignmentBadgeStyle}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Settings summary */}
          {policy.settingsSummary && Object.keys(policy.settingsSummary).length > 0 && (
            <div>
              <div style={sectionTitleStyle}>Settings</div>
              <pre
                style={{
                  fontSize: "12px",
                  background: "var(--bg-elev)",
                  color: "var(--text)",
                  border: "1px solid var(--border)",
                  borderRadius: "6px",
                  padding: "12px",
                  overflowX: "auto",
                  margin: 0,
                }}
              >
                {JSON.stringify(policy.settingsSummary, null, 2)}
              </pre>
            </div>
          )}

          {/* Actions */}
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "4px" }}>
            <button
              type="button"
              style={cloneBtnStyle}
              onClick={() => onAction?.("cloneToTemplate")}
              aria-label="Clone to template"
            >
              Clone to template
            </button>
            <button
              type="button"
              style={actionBtnStyle}
              onClick={() => onAction?.("edit")}
              aria-label="Edit policy"
            >
              Edit
            </button>
            <button
              type="button"
              style={actionBtnStyle}
              onClick={() => onAction?.("assign")}
              aria-label="Assign policy"
            >
              Assign
            </button>
            <button
              type="button"
              style={actionBtnStyle}
              onClick={() => onAction?.("compare")}
              aria-label="Compare policy"
            >
              Compare
            </button>
            <button
              type="button"
              style={actionBtnStyle}
              onClick={() => onAction?.("export")}
              aria-label="Export policy"
            >
              Export
            </button>
            <button
              type="button"
              style={{
                ...actionBtnStyle,
                color: "var(--danger-text)",
                background: "var(--danger-soft, var(--surface))",
                borderColor: "var(--danger-border, var(--border))",
              }}
              onClick={() => onAction?.("delete")}
              aria-label="Delete policy"
            >
              Delete
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
