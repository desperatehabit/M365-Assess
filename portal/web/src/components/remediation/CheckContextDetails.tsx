"use client";

// Shared control context card (T-0992): shows what a check is for, why it should
// be set, its business/security impact, and what the automated fix changes.
// Zero colour literals: report theme tokens only.

import React, { type CSSProperties, type ReactElement } from "react";
import type { RemediationCheckContext } from "../../lib/remediationApi";

const blockStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "8px",
  padding: "10px 12px",
  background: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  fontSize: "13px",
  lineHeight: 1.5,
};

const rowStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "150px 1fr",
  gap: "8px",
  alignItems: "start",
};

const labelStyle: CSSProperties = {
  fontWeight: 600,
  color: "var(--text-soft)",
  fontSize: "12px",
};

const valueStyle: CSSProperties = {
  margin: 0,
  color: "var(--text)",
  whiteSpace: "pre-line",
};

const disruptionBannerStyle: CSSProperties = {
  padding: "8px 10px",
  borderRadius: "6px",
  background: "var(--warn-soft, var(--surface))",
  color: "var(--warn-text, var(--text))",
  border: "1px solid var(--border)",
  fontSize: "12px",
};

export const cisBadgeStyle: CSSProperties = {
  display: "inline-block",
  padding: "1px 7px",
  borderRadius: "999px",
  fontSize: "11px",
  fontWeight: 600,
  background: "var(--info-soft, var(--surface))",
  color: "var(--info-text, var(--text))",
  border: "1px solid var(--border)",
};

export const disruptionBadgeStyle: CSSProperties = {
  display: "inline-block",
  padding: "1px 7px",
  borderRadius: "999px",
  fontSize: "11px",
  fontWeight: 600,
  background: "var(--warn-soft, var(--surface))",
  color: "var(--warn-text, var(--text))",
  border: "1px solid var(--border)",
};

export function CheckContextDetails({
  info,
  parameterDescription,
}: {
  readonly info: RemediationCheckContext | null | undefined;
  readonly parameterDescription?: string | null;
}): ReactElement | null {
  if (!info && !parameterDescription) return null;
  const hasAny =
    Boolean(parameterDescription) ||
    Boolean(info?.remediationSummary) ||
    Boolean(info?.rationale) ||
    Boolean(info?.impact) ||
    Boolean(info?.disruptionNote);
  if (!hasAny) return null;

  return (
    <div style={blockStyle} data-testid={`check-context-${info?.checkId ?? "detail"}`}>
      {parameterDescription && (
        <div style={rowStyle}>
          <span style={labelStyle}>Input purpose</span>
          <p style={valueStyle}>{parameterDescription}</p>
        </div>
      )}
      {info?.remediationSummary && (
        <div style={rowStyle}>
          <span style={labelStyle}>What this fix changes</span>
          <p style={valueStyle}>{info.remediationSummary}</p>
        </div>
      )}
      {info?.rationale && (
        <div style={rowStyle}>
          <span style={labelStyle}>Why it should be set</span>
          <p style={valueStyle}>{info.rationale}</p>
        </div>
      )}
      {info?.impact && (
        <div style={rowStyle}>
          <span style={labelStyle}>Security &amp; business impact</span>
          <p style={valueStyle}>{info.impact}</p>
        </div>
      )}
      {info?.disruptionRisk && (
        <div style={disruptionBannerStyle}>
          <strong>User-impacting change: </strong>
          {info.disruptionNote ?? "Review scope and exclusions before applying to production users."}
        </div>
      )}
    </div>
  );
}
