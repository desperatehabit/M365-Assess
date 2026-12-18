"use client";

// Lets the user choose which M365 tenant of a Client receives remediation plans and
// re-assess runs (T-0998). Renders nothing for a single-tenant scope; says so when a
// Client has no M365 tenant to act on.

import React, { type ReactElement } from "react";
import { m365TenantLabel, type ScopeM365TenantState } from "../../lib/scopeTenants";

export interface M365TenantPickerProps {
  readonly state: ScopeM365TenantState;
  readonly testIdPrefix?: string;
}

export function M365TenantPicker({ state, testIdPrefix = "worksheet" }: M365TenantPickerProps): ReactElement | null {
  if (state.loading) return null;
  if (state.tenants.length === 0) {
    return (
      <div
        data-testid={`${testIdPrefix}-m365-tenant-none`}
        style={{ fontSize: "12.5px", color: "var(--text-soft)" }}
      >
        Remediation and re-assess are unavailable: this client has no linked M365 tenant you can act on.
      </div>
    );
  }
  if (!state.needsChoice) return null;
  return (
    <label style={{ display: "inline-flex", alignItems: "center", gap: "8px", fontSize: "12.5px" }}>
      <span style={{ color: "var(--text-soft)", fontWeight: 600 }}>M365 tenant for remediation:</span>
      <select
        data-testid={`${testIdPrefix}-m365-tenant-select`}
        value={state.tenantId}
        onChange={(e) => state.setTenantId(e.target.value)}
        style={{
          padding: "4px 8px",
          borderRadius: "6px",
          border: "1px solid var(--border)",
          background: "var(--bg-elev)",
          color: "var(--text)",
          fontSize: "12.5px",
        }}
      >
        {state.tenants.map((t) => (
          <option key={t.tenantId} value={t.tenantId}>
            {m365TenantLabel(t)}
          </option>
        ))}
      </select>
    </label>
  );
}
