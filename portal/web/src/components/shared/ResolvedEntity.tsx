"use client";

// Theme-token-safe read-only display components for resolved Entra directory IDs.
// Displays human-readable display names (with optional UPN/subtitle) and keeps the
// raw GUID in a tooltip rather than cluttering the UI.

import React, { type CSSProperties, type ReactElement } from "react";
import {
  isGuid,
  lookupResolvedDirectoryObject,
  type ResolvedDirectoryObject,
} from "../../lib/directoryApi";

export interface ResolvedEntityProps {
  readonly id: string;
  readonly resolved?: Readonly<Record<string, ResolvedDirectoryObject>>;
  readonly showSubtitle?: boolean;
  readonly style?: CSSProperties;
}

const badgeStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "5px",
  padding: "2px 8px",
  borderRadius: "999px",
  fontSize: "12px",
  lineHeight: 1.4,
  backgroundColor: "var(--chip, var(--surface))",
  color: "var(--text)",
  border: "1px solid var(--border)",
  maxWidth: "100%",
};

const subtitleStyle: CSSProperties = {
  color: "var(--muted)",
  fontSize: "11px",
  fontWeight: 400,
};

const monoFallbackStyle: CSSProperties = {
  fontFamily: "var(--font-mono, monospace)",
  fontSize: "11px",
};

export function ResolvedEntityBadge({
  id,
  resolved = {},
  showSubtitle = false,
  style,
}: ResolvedEntityProps): ReactElement {
  const match = lookupResolvedDirectoryObject(resolved, id);
  const label = match?.displayName ?? id;
  const sub = showSubtitle && match?.subtitle && match.subtitle !== label ? match.subtitle : null;
  const isRawGuid = !match && isGuid(id);

  const tooltip = match
    ? `${match.displayName}${match.subtitle ? ` (${match.subtitle})` : ""} — ID: ${id}`
    : id;

  return (
    <span style={{ ...badgeStyle, ...style }} title={tooltip}>
      <span style={isRawGuid ? monoFallbackStyle : { fontWeight: 500 }}>{label}</span>
      {sub ? <span style={subtitleStyle}>({sub})</span> : null}
    </span>
  );
}

export function ResolvedEntityText({
  id,
  resolved = {},
  showSubtitle = true,
  style,
}: ResolvedEntityProps): ReactElement {
  const match = lookupResolvedDirectoryObject(resolved, id);
  const label = match?.displayName ?? id;
  const sub = showSubtitle && match?.subtitle && match.subtitle !== label ? match.subtitle : null;
  const isRawGuid = !match && isGuid(id);

  const tooltip = match
    ? `${match.displayName}${match.subtitle ? ` (${match.subtitle})` : ""} — ID: ${id}`
    : id;

  return (
    <span
      title={tooltip}
      style={{
        display: "inline-flex",
        flexDirection: "column",
        gap: "1px",
        lineHeight: 1.3,
        ...style,
      }}
    >
      <span style={isRawGuid ? monoFallbackStyle : { fontWeight: 500, color: "var(--text)" }}>
        {label}
      </span>
      {sub ? <span style={subtitleStyle}>{sub}</span> : null}
    </span>
  );
}

export interface ResolvedEntityListProps {
  readonly ids: readonly string[];
  readonly resolved?: Readonly<Record<string, ResolvedDirectoryObject>>;
  readonly showSubtitle?: boolean;
  readonly emptyText?: string;
}

export function ResolvedEntityList({
  ids,
  resolved = {},
  showSubtitle = false,
  emptyText = "None",
}: ResolvedEntityListProps): ReactElement {
  if (ids.length === 0) {
    return <span style={{ color: "var(--muted)", fontSize: "12px" }}>{emptyText}</span>;
  }
  return (
    <span style={{ display: "inline-flex", flexWrap: "wrap", gap: "5px", verticalAlign: "middle" }}>
      {ids.map((id) => (
        <ResolvedEntityBadge
          key={id}
          id={id}
          resolved={resolved}
          showSubtitle={showSubtitle}
        />
      ))}
    </span>
  );
}
