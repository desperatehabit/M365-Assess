"use client";

// Shared page-header tenant control: when the shell TenantBar already provides
// an active tenant, hides the redundant raw "Tenant id..." text box and renders
// a clean Refresh action instead. When no tenant is selected in the shell (e.g.
// "All tenants" mode or isolated tests), falls back cleanly with preserved
// test IDs and accessibility labels.

import React, { type CSSProperties, type ReactElement } from "react";

export interface TenantHeaderControlProps {
  readonly currentTenant: string | null | undefined;
  readonly tenantId: string;
  readonly onChangeTenantId: (next: string) => void;
  readonly onLoad?: () => void;
  readonly loadLabel?: string;
  readonly refreshLabel?: string;
  readonly inputTestId?: string;
  readonly buttonTestId?: string;
  readonly ariaLabel?: string;
  readonly disabled?: boolean;
}

const inputStyle: CSSProperties = {
  padding: "8px 12px",
  background: "var(--input-bg, var(--bg))",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  color: "var(--text)",
  fontSize: "14px",
};

const buttonStyle: CSSProperties = {
  padding: "8px 14px",
  background: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  color: "var(--text)",
  fontSize: "14px",
  fontWeight: 500,
  cursor: "pointer",
};

export function TenantHeaderControl({
  currentTenant,
  tenantId,
  onChangeTenantId,
  onLoad,
  loadLabel = "Load",
  refreshLabel = "Refresh",
  inputTestId,
  buttonTestId,
  ariaLabel = "Tenant id",
  disabled = false,
}: TenantHeaderControlProps): ReactElement | null {
  const hasShellTenant = Boolean(currentTenant && currentTenant.trim().length > 0);

  if (hasShellTenant) {
    if (!onLoad) return null;
    return (
      <button
        type="button"
        style={buttonStyle}
        onClick={onLoad}
        disabled={disabled}
        data-testid={buttonTestId}
      >
        {refreshLabel}
      </button>
    );
  }

  return (
    <>
      <input
        type="text"
        placeholder="Select a tenant above or enter ID…"
        value={tenantId}
        onChange={(e) => onChangeTenantId(e.target.value)}
        style={inputStyle}
        aria-label={ariaLabel}
        data-testid={inputTestId}
        disabled={disabled}
      />
      {onLoad && (
        <button
          type="button"
          style={buttonStyle}
          onClick={onLoad}
          disabled={disabled}
          data-testid={buttonTestId}
        >
          {loadLabel}
        </button>
      )}
    </>
  );
}
