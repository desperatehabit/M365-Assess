"use client";

// Shared remediation input value editor & Entra directory picker (extracted from
// RemediationInputsPanel so both /remediation and /cis-benchmark share one control).
// Zero colour literals: report theme tokens only.

import React, { useMemo, useState, type CSSProperties, type ReactElement } from "react";
import type {
  RemediationInputKind,
  RemediationInputPicker,
  TenantDirectoryOption,
} from "../../lib/remediationApi";

export interface DirectoryState {
  readonly loading: boolean;
  readonly items: readonly TenantDirectoryOption[] | null;
  readonly error: string | null;
}

export const EMPTY_DIR: DirectoryState = { loading: false, items: null, error: null };

const mutedStyle: CSSProperties = { margin: 0, fontSize: "13px", color: "var(--text-soft)" };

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

const chipStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "6px",
  padding: "3px 8px",
  borderRadius: "999px",
  fontSize: "12px",
  background: "var(--surface)",
  border: "1px solid var(--border)",
  color: "var(--text)",
};

const chipRemoveStyle: CSSProperties = {
  border: "none",
  background: "transparent",
  color: "var(--text-soft)",
  cursor: "pointer",
  padding: 0,
  fontSize: "14px",
  lineHeight: 1,
};

const pickerListStyle: CSSProperties = {
  maxHeight: "200px",
  overflowY: "auto",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  background: "var(--surface)",
  maxWidth: "640px",
};

const pickerRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: "8px",
  padding: "7px 10px",
  borderBottom: "1px solid var(--border)",
  fontSize: "13px",
  cursor: "pointer",
};

function parseIdsFromText(text: string, picker?: RemediationInputPicker): string[] {
  const splitter = picker === "sensitive-info-type" ? /\r?\n/ : /[\n,;]/;
  return Array.from(
    new Set(
      text
        .split(splitter)
        .map((item) => item.trim())
        .filter((item) => item !== ""),
    ),
  );
}

export interface DirectoryPickerProps {
  readonly id: string;
  readonly label: string;
  readonly picker: RemediationInputPicker;
  readonly multi: boolean;
  readonly text: string;
  readonly disabled: boolean;
  readonly directory: DirectoryState;
  readonly onRetry: () => void;
  readonly onText: (text: string) => void;
}

interface PickerMeta {
  readonly plural: string;
  readonly singular: string;
  readonly valueKind: string;
  readonly searchHint: string;
}

const PICKER_META: Readonly<Record<RemediationInputPicker, PickerMeta>> = {
  group: { plural: "Entra groups", singular: "group", valueKind: "IDs", searchHint: "name or ID" },
  user: { plural: "Entra users", singular: "user", valueKind: "IDs", searchHint: "name, UPN, or ID" },
  "user-upn": { plural: "Entra users", singular: "user", valueKind: "UPNs", searchHint: "name or UPN" },
  "shared-mailbox-upn": { plural: "shared mailboxes", singular: "shared mailbox", valueKind: "UPNs", searchHint: "name or address" },
  "mailbox-upn": { plural: "mailboxes", singular: "mailbox", valueKind: "addresses", searchHint: "name or address" },
  "group-mail": { plural: "Entra groups", singular: "group", valueKind: "addresses", searchHint: "name or address" },
  "site-url": { plural: "SharePoint sites", singular: "site", valueKind: "URLs", searchHint: "name or URL" },
  domain: { plural: "tenant domains", singular: "domain", valueKind: "domains", searchHint: "domain name" },
  "sensitive-info-type": {
    plural: "sensitive information types",
    singular: "sensitive information type",
    valueKind: "names",
    searchHint: "name, type, or confidence",
  },
};

const GUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatChipValue(id: string): string {
  return GUID_PATTERN.test(id) ? `${id.slice(0, 8)}…` : id;
}

export function DirectoryPicker({
  id,
  label,
  picker,
  multi,
  text,
  disabled,
  directory,
  onRetry,
  onText,
}: DirectoryPickerProps): ReactElement {
  const [search, setSearch] = useState("");
  const [manualMode, setManualMode] = useState(false);

  const selectedIds = useMemo(() => parseIdsFromText(text, picker), [text, picker]);
  const selectedLowerSet = useMemo(() => new Set(selectedIds.map((v) => v.toLowerCase())), [selectedIds]);
  const optionByLowerId = useMemo(() => {
    const map = new Map<string, TenantDirectoryOption>();
    for (const item of directory.items ?? []) map.set(item.id.toLowerCase(), item);
    return map;
  }, [directory.items]);

  const filtered = useMemo(() => {
    const items = directory.items ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        (item.sublabel?.toLowerCase().includes(q) ?? false) ||
        (item.badge?.toLowerCase().includes(q) ?? false),
    );
  }, [directory.items, search]);

  const toggleId = (targetId: string): void => {
    if (disabled) return;
    const key = targetId.toLowerCase();
    if (!multi) {
      onText(selectedLowerSet.has(key) ? "" : targetId);
      return;
    }
    const next = selectedLowerSet.has(key)
      ? selectedIds.filter((existing) => existing.toLowerCase() !== key)
      : [...selectedIds, targetId];
    onText(next.join("\n"));
  };

  const selectAllFiltered = (): void => {
    if (disabled || !multi || filtered.length === 0) return;
    const merged = [...selectedIds];
    const seen = new Set(selectedLowerSet);
    for (const item of filtered) {
      const key = item.id.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(item.id);
      }
    }
    onText(merged.join("\n"));
  };

  const clearAll = (): void => {
    if (disabled) return;
    onText("");
  };

  const meta = PICKER_META[picker];
  const totalCount = directory.items?.length ?? 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px" }} data-testid={`directory-picker-${picker}`}>
      {selectedIds.length > 0 && (
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          {selectedIds.map((selectedId) => {
            const match = optionByLowerId.get(selectedId.toLowerCase());
            const sameAsLabel = match && match.label.toLowerCase() === selectedId.toLowerCase();
            return (
              <span key={selectedId} style={chipStyle}>
                <span>
                  {match ? (
                    <>
                      <strong>{match.label}</strong>
                      {!sameAsLabel && (
                        <>
                          {" "}
                          <span style={{ color: "var(--text-soft)", fontFamily: "var(--font-mono, monospace)", fontSize: "11px" }}>
                            ({formatChipValue(selectedId)})
                          </span>
                        </>
                      )}
                    </>
                  ) : (
                    <span style={{ fontFamily: "var(--font-mono, monospace)" }}>{selectedId}</span>
                  )}
                </span>
                {!disabled && (
                  <button
                    type="button"
                    style={chipRemoveStyle}
                    aria-label={`Remove ${match?.label ?? selectedId}`}
                    onClick={() => toggleId(selectedId)}
                  >
                    ×
                  </button>
                )}
              </span>
            );
          })}
        </div>
      )}

      {!disabled && !manualMode && (
        <>
          {directory.loading && <p style={mutedStyle}>Loading {meta.plural} from tenant…</p>}
          {directory.error && (
            <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
              <span style={{ fontSize: "12px", color: "var(--warn-text, var(--text-soft))" }}>
                Could not load {meta.plural} ({directory.error}). You can retry or enter {meta.valueKind} below.
              </span>
              <button type="button" style={buttonStyle} onClick={onRetry}>
                Retry
              </button>
            </div>
          )}
          {directory.items && directory.items.length > 0 && (
            <>
              <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", maxWidth: "640px" }}>
                <input
                  type="search"
                  style={{ ...fieldStyle, flex: "1 1 220px", fontSize: "13px", padding: "6px 10px" }}
                  placeholder={`Search ${meta.plural} by ${meta.searchHint}…`}
                  aria-label={`Search ${meta.plural} for ${label}`}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
                {multi && (
                  <div style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                    <span style={{ fontSize: "12px", color: "var(--text-soft)", fontVariantNumeric: "tabular-nums" }}>
                      {selectedIds.length} of {totalCount} selected
                    </span>
                    <button
                      type="button"
                      style={{ ...buttonStyle, fontSize: "12px", padding: "4px 8px" }}
                      disabled={filtered.length === 0}
                      onClick={selectAllFiltered}
                    >
                      Select all{search.trim() ? " shown" : ""}
                    </button>
                    {selectedIds.length > 0 && (
                      <button
                        type="button"
                        style={{ ...buttonStyle, fontSize: "12px", padding: "4px 8px" }}
                        onClick={clearAll}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                )}
              </div>
              <div style={pickerListStyle} role="listbox" aria-label={`${meta.plural} for ${label}`} aria-multiselectable={multi}>
                {filtered.length === 0 ? (
                  <div style={{ padding: "8px 10px", fontSize: "12px", color: "var(--text-soft)" }}>
                    No matching {meta.plural}.
                  </div>
                ) : (
                  filtered.map((item) => {
                    const checked = selectedLowerSet.has(item.id.toLowerCase());
                    const showCodeId = item.id.toLowerCase() !== item.label.toLowerCase();
                    const showSublabel = Boolean(item.sublabel && item.sublabel.toLowerCase() !== item.id.toLowerCase());
                    return (
                      <label key={item.id} style={pickerRowStyle}>
                        <input
                          type={multi ? "checkbox" : "radio"}
                          name={multi ? undefined : `${id}-picker-radio`}
                          checked={checked}
                          onChange={() => toggleId(item.id)}
                        />
                        <span style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 }}>
                          <span style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                            <strong>{item.label}</strong>
                            {item.badge && (
                              <span
                                style={{
                                  fontSize: "11px",
                                  padding: "1px 6px",
                                  borderRadius: "999px",
                                  border: "1px solid var(--border)",
                                  color: "var(--text-soft)",
                                }}
                              >
                                {item.badge}
                              </span>
                            )}
                          </span>
                          {(showSublabel || showCodeId) && (
                            <span style={{ fontSize: "11px", color: "var(--text-soft)", wordBreak: "break-all" }}>
                              {showSublabel ? `${item.sublabel}${showCodeId ? " · " : ""}` : ""}
                              {showCodeId && <code style={{ fontFamily: "var(--font-mono, monospace)" }}>{item.id}</code>}
                            </span>
                          )}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>
            </>
          )}
          {directory.items && directory.items.length === 0 && (
            <p style={mutedStyle}>No {meta.plural} were returned for this tenant.</p>
          )}
        </>
      )}

      {(manualMode || disabled || Boolean(directory.error) || (directory.items !== null && directory.items.length === 0)) &&
        (multi ? (
          <textarea
            id={id}
            aria-label={label}
            style={{ ...fieldStyle, minHeight: "64px", resize: "vertical" }}
            value={text}
            disabled={disabled}
            onChange={(event) => onText(event.target.value)}
          />
        ) : (
          <input
            id={id}
            aria-label={label}
            type="text"
            style={fieldStyle}
            value={text}
            disabled={disabled}
            onChange={(event) => onText(event.target.value)}
          />
        ))}

      {!disabled && !directory.error && directory.items && directory.items.length > 0 && (
        <div>
          <button
            type="button"
            style={{ ...buttonStyle, fontSize: "12px", padding: "4px 10px" }}
            onClick={() => setManualMode((value) => !value)}
          >
            {manualMode ? `Pick from ${meta.plural}` : `Edit ${meta.singular} ${meta.valueKind} manually`}
          </button>
        </div>
      )}
    </div>
  );
}

export interface RemediationValueEditorProps {
  readonly id: string;
  readonly label: string;
  readonly kind: RemediationInputKind;
  readonly validValues: readonly string[];
  readonly picker?: RemediationInputPicker | null;
  readonly directory?: DirectoryState;
  readonly onRetryDirectory?: () => void;
  readonly text: string;
  readonly disabled: boolean;
  readonly onText: (text: string) => void;
}

export function RemediationValueEditor({
  id,
  label,
  kind,
  validValues,
  picker,
  directory,
  onRetryDirectory,
  text,
  disabled,
  onText,
}: RemediationValueEditorProps): ReactElement {
  if (picker && directory && onRetryDirectory) {
    return (
      <DirectoryPicker
        id={id}
        label={label}
        picker={picker}
        multi={kind === "list"}
        text={text}
        disabled={disabled}
        directory={directory}
        onRetry={onRetryDirectory}
        onText={onText}
      />
    );
  }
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
      <select
        id={id}
        aria-label={label}
        style={fieldStyle}
        value={text}
        disabled={disabled}
        onChange={(event) => onText(event.target.value)}
      >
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
