"use client";

// Generic searchable Entra directory picker supporting single & multi-select,
// theme-token-only dark/light mode styling, and an optional manual entry fallback.

import React, { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactElement } from "react";
import {
  isGuid,
  lookupResolvedDirectoryObject,
  type DirectoryOption,
  type ResolvedDirectoryObject,
} from "../../lib/directoryApi";

export type PickerValueField = "id" | "upn" | "mail";

export interface DirectoryEntityPickerProps {
  readonly options: readonly DirectoryOption[];
  readonly selectedValues: readonly string[];
  readonly onChange: (nextValues: string[]) => void;
  readonly multi?: boolean;
  readonly valueField?: PickerValueField;
  readonly loading?: boolean;
  readonly error?: string | null;
  readonly onRetry?: () => void;
  readonly disabled?: boolean;
  readonly placeholder?: string;
  readonly noun?: string;
  readonly ariaLabel?: string;
  readonly testId?: string;
  readonly allowManualEntry?: boolean;
  readonly manualPlaceholder?: string;
  readonly manualInputTestId?: string;
  readonly inputTestId?: string;
  readonly inputRef?: React.Ref<HTMLInputElement>;
  readonly syncInputOnChange?: boolean;
  readonly onOpen?: () => void;
  readonly resolvedMap?: Readonly<Record<string, ResolvedDirectoryObject>>;
  readonly compact?: boolean;
}

const containerStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "6px",
  width: "100%",
  position: "relative",
};

const chipListStyle: CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  gap: "6px",
};

const chipStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "6px",
  padding: "3px 8px",
  borderRadius: "999px",
  fontSize: "12px",
  backgroundColor: "var(--chip, var(--surface))",
  border: "1px solid var(--border)",
  color: "var(--text)",
  maxWidth: "100%",
};

const chipSubStyle: CSSProperties = {
  color: "var(--muted)",
  fontSize: "11px",
};

const chipRemoveStyle: CSSProperties = {
  border: "none",
  background: "transparent",
  color: "var(--muted)",
  cursor: "pointer",
  padding: "0 2px",
  fontSize: "14px",
  lineHeight: 1,
};

const inputStyle: CSSProperties = {
  width: "100%",
  padding: "7px 10px",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  backgroundColor: "var(--input-bg, var(--surface))",
  color: "var(--text)",
  fontSize: "13px",
  fontFamily: "inherit",
  boxSizing: "border-box",
};

const dropdownListStyle: CSSProperties = {
  maxHeight: "220px",
  overflowY: "auto",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  backgroundColor: "var(--bg-elev, var(--surface))",
  boxShadow: "0 8px 20px var(--shadow, rgba(0, 0, 0, 0.25))",
  zIndex: 40,
};

const rowStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "8px",
  padding: "7px 10px",
  borderBottom: "1px solid var(--border)",
  fontSize: "13px",
  cursor: "pointer",
  color: "var(--text)",
  backgroundColor: "transparent",
  width: "100%",
  textAlign: "left",
  borderLeft: "none",
  borderRight: "none",
  borderTop: "none",
  fontFamily: "inherit",
};

const selectedRowStyle: CSSProperties = {
  ...rowStyle,
  backgroundColor: "var(--accent-soft, var(--surface))",
};

const smallButtonStyle: CSSProperties = {
  padding: "4px 10px",
  borderRadius: "6px",
  border: "1px solid var(--border)",
  backgroundColor: "var(--surface)",
  color: "var(--text)",
  fontSize: "12px",
  fontWeight: 500,
  cursor: "pointer",
  fontFamily: "inherit",
};

const badgePillStyle: CSSProperties = {
  padding: "1px 6px",
  borderRadius: "999px",
  fontSize: "11px",
  backgroundColor: "var(--chip, var(--surface))",
  border: "1px solid var(--border)",
  color: "var(--muted)",
  whiteSpace: "nowrap",
};

export function optionValueForField(option: DirectoryOption, field: PickerValueField): string {
  if (field === "upn") return option.upn || option.mail || option.id;
  if (field === "mail") return option.mail || option.upn || option.id;
  return option.id;
}

export function DirectoryEntityPicker({
  options,
  selectedValues,
  onChange,
  multi = true,
  valueField = "id",
  loading = false,
  error = null,
  onRetry,
  disabled = false,
  placeholder,
  noun = "items",
  ariaLabel,
  testId,
  allowManualEntry = true,
  manualPlaceholder,
  manualInputTestId,
  inputTestId,
  inputRef,
  syncInputOnChange = false,
  onOpen,
  resolvedMap = {},
  compact = true,
}: DirectoryEntityPickerProps): ReactElement {
  const [search, setSearch] = useState(
    syncInputOnChange && !multi ? (selectedValues[0] ?? "") : "",
  );
  const [open, setOpen] = useState(!compact);
  const [manualText, setManualText] = useState("");
  const [showManual, setShowManual] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const openDropdown = () => {
    setOpen(true);
    onOpen?.();
  };

  useEffect(() => {
    if (!compact || !open) return;
    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [compact, open]);

  const normalizedSelected = useMemo(
    () => selectedValues.map((v) => v.trim()).filter((v) => v.length > 0),
    [selectedValues],
  );
  const selectedLowerSet = useMemo(
    () => new Set(normalizedSelected.map((v) => v.toLowerCase())),
    [normalizedSelected],
  );

  const optionByValueLower = useMemo(() => {
    const map = new Map<string, DirectoryOption>();
    for (const opt of options) {
      map.set(optionValueForField(opt, valueField).toLowerCase(), opt);
      map.set(opt.id.toLowerCase(), opt);
      if (opt.upn) map.set(opt.upn.toLowerCase(), opt);
      if (opt.mail) map.set(opt.mail.toLowerCase(), opt);
    }
    return map;
  }, [options, valueField]);

  const filteredOptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options.slice(0, 100);
    return options
      .filter(
        (opt) =>
          opt.label.toLowerCase().includes(q) ||
          opt.id.toLowerCase().includes(q) ||
          (opt.sublabel?.toLowerCase().includes(q) ?? false) ||
          (opt.upn?.toLowerCase().includes(q) ?? false) ||
          (opt.mail?.toLowerCase().includes(q) ?? false),
      )
      .slice(0, 100);
  }, [options, search]);

  const toggleValue = (val: string) => {
    if (disabled) return;
    const trimmed = val.trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();
    if (!multi) {
      if (selectedLowerSet.has(lower)) {
        onChange([]);
        if (syncInputOnChange) setSearch("");
      } else {
        onChange([trimmed]);
        setSearch(syncInputOnChange ? trimmed : "");
        if (compact) setOpen(false);
      }
      return;
    }
    if (selectedLowerSet.has(lower)) {
      onChange(normalizedSelected.filter((v) => v.toLowerCase() !== lower));
    } else {
      onChange([...normalizedSelected, trimmed]);
    }
  };

  const addManualValue = (raw: string) => {
    const tokens = raw
      .split(/[\n,;]/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    if (tokens.length === 0) return;
    if (!multi) {
      onChange([tokens[0]!]);
      setManualText("");
      return;
    }
    const existingLower = new Set(normalizedSelected.map((v) => v.toLowerCase()));
    const next = [...normalizedSelected];
    for (const tok of tokens) {
      if (!existingLower.has(tok.toLowerCase())) {
        existingLower.add(tok.toLowerCase());
        next.push(tok);
      }
    }
    onChange(next);
    setManualText("");
  };

  const displayChip = (val: string) => {
    const lower = val.toLowerCase();
    const opt = optionByValueLower.get(lower);
    if (opt) {
      const sub = opt.sublabel && opt.sublabel !== opt.label ? opt.sublabel : null;
      return {
        primary: opt.label,
        secondary: sub,
        tooltip: `${opt.label}${sub ? ` (${sub})` : ""} — ID: ${opt.id}`,
        mono: false,
      };
    }
    const resolved = lookupResolvedDirectoryObject(resolvedMap, val);
    if (resolved) {
      const sub = resolved.subtitle && resolved.subtitle !== resolved.displayName ? resolved.subtitle : null;
      return {
        primary: resolved.displayName,
        secondary: sub,
        tooltip: `${resolved.displayName}${sub ? ` (${sub})` : ""} — ID: ${val}`,
        mono: false,
      };
    }
    return {
      primary: val,
      secondary: null,
      tooltip: val,
      mono: isGuid(val),
    };
  };

  const listVisible = !disabled && (open || !compact);

  return (
    <div ref={rootRef} style={containerStyle} data-testid={testId}>
      {normalizedSelected.length > 0 && (
        <div style={chipListStyle} data-testid={testId ? `${testId}-chips` : undefined}>
          {normalizedSelected.map((val) => {
            const info = displayChip(val);
            return (
              <span key={val} style={chipStyle} title={info.tooltip}>
                <span
                  style={
                    info.mono
                      ? { fontFamily: "var(--font-mono, monospace)", fontSize: "11px" }
                      : { fontWeight: 500 }
                  }
                >
                  {info.primary}
                </span>
                {info.secondary ? <span style={chipSubStyle}>({info.secondary})</span> : null}
                {!disabled && (
                  <button
                    type="button"
                    style={chipRemoveStyle}
                    aria-label={`Remove ${info.primary}`}
                    onClick={() => toggleValue(val)}
                  >
                    ×
                  </button>
                )}
              </span>
            );
          })}
        </div>
      )}

      {!disabled && (
        <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
          <input
            ref={inputRef}
            type="search"
            style={inputStyle}
            value={search}
            aria-label={ariaLabel ?? `Search ${noun}`}
            placeholder={placeholder ?? `Search ${noun} by name, email, or ID…`}
            data-testid={inputTestId}
            onFocus={openDropdown}
            onChange={(e) => {
              const nextVal = e.target.value;
              setSearch(nextVal);
              if (syncInputOnChange) {
                if (!multi) {
                  onChange(nextVal ? [nextVal] : []);
                } else {
                  const tokens = nextVal
                    .split(/[\n,;\s]+/)
                    .map((t) => t.trim())
                    .filter((t) => t.length > 0);
                  if (tokens.length > 0 && tokens.every((t) => isGuid(t))) {
                    const existingLower = new Set(normalizedSelected.map((v) => v.toLowerCase()));
                    const merged = [...normalizedSelected];
                    for (const tok of tokens) {
                      if (!existingLower.has(tok.toLowerCase())) {
                        existingLower.add(tok.toLowerCase());
                        merged.push(tok);
                      }
                    }
                    onChange(merged);
                  }
                }
              }
              openDropdown();
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                setOpen(false);
              } else if (e.key === "Enter" && search.trim()) {
                e.preventDefault();
                if (filteredOptions.length === 1) {
                  toggleValue(optionValueForField(filteredOptions[0]!, valueField));
                  setSearch("");
                } else if (allowManualEntry) {
                  addManualValue(search);
                  setSearch("");
                }
              }
            }}
          />
          {compact && (
            <button
              type="button"
              style={smallButtonStyle}
              onClick={() => {
                if (open) setOpen(false);
                else openDropdown();
              }}
              aria-expanded={listVisible}
            >
              {listVisible ? "Hide" : "Browse"}
            </button>
          )}
        </div>
      )}

      {listVisible && (
        <div style={dropdownListStyle} role="listbox" aria-label={`Available ${noun}`}>
          {loading ? (
            <div style={{ padding: "10px", fontSize: "12px", color: "var(--muted)" }}>
              Loading {noun}…
            </div>
          ) : error ? (
            <div
              style={{
                padding: "10px",
                fontSize: "12px",
                color: "var(--warn-text, var(--muted))",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "8px",
              }}
            >
              <span>Could not load {noun}: {error}</span>
              {onRetry && (
                <button type="button" style={smallButtonStyle} onClick={onRetry}>
                  Retry
                </button>
              )}
            </div>
          ) : filteredOptions.length === 0 ? (
            <div style={{ padding: "10px", fontSize: "12px", color: "var(--muted)" }}>
              No matching {noun}.
              {allowManualEntry && search.trim() ? (
                <>
                  {" "}
                  <button
                    type="button"
                    style={{ ...smallButtonStyle, marginLeft: "6px" }}
                    onClick={() => {
                      addManualValue(search);
                      setSearch("");
                    }}
                  >
                    Use &ldquo;{search.trim()}&rdquo;
                  </button>
                </>
              ) : null}
            </div>
          ) : (
            filteredOptions.map((opt) => {
              const val = optionValueForField(opt, valueField);
              const isSelected = selectedLowerSet.has(val.toLowerCase());
              return (
                <button
                  key={`${opt.type}:${opt.id}`}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  style={isSelected ? selectedRowStyle : rowStyle}
                  onClick={() => toggleValue(val)}
                >
                  <span style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
                    <input
                      type={multi ? "checkbox" : "radio"}
                      readOnly
                      checked={isSelected}
                      tabIndex={-1}
                      style={{ margin: 0, pointerEvents: "none" }}
                    />
                    <span style={{ display: "flex", flexDirection: "column", minWidth: 0 }}>
                      <span style={{ fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis" }}>
                        {opt.label}
                      </span>
                      {opt.sublabel && opt.sublabel !== opt.label ? (
                        <span style={{ fontSize: "11px", color: "var(--muted)" }}>{opt.sublabel}</span>
                      ) : null}
                    </span>
                  </span>
                  {opt.badge ? <span style={badgePillStyle}>{opt.badge}</span> : null}
                </button>
              );
            })
          )}
        </div>
      )}

      {!disabled && allowManualEntry && (
        <div>
          <button
            type="button"
            style={{
              border: "none",
              background: "transparent",
              color: "var(--muted)",
              fontSize: "11px",
              padding: 0,
              cursor: "pointer",
              textDecoration: "underline",
              fontFamily: "inherit",
            }}
            onClick={() => setShowManual((v) => !v)}
          >
            {showManual ? "Hide manual entry" : `Or enter ${noun} ID / value manually`}
          </button>
          {showManual && (
            <div style={{ display: "flex", gap: "6px", marginTop: "6px" }}>
              <input
                type="text"
                style={{ ...inputStyle, flex: 1 }}
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                placeholder={manualPlaceholder ?? "Paste ID or UPN and press Enter…"}
                data-testid={manualInputTestId}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addManualValue(manualText);
                  }
                }}
              />
              <button
                type="button"
                style={smallButtonStyle}
                onClick={() => addManualValue(manualText)}
              >
                Add
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
