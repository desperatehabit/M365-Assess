"use client";

// CaConditionBuilder — Builder for Conditional Access conditions (EPIC-015 SPEC.md §3.3; T-0284).
// Manages users/groups/roles, applications, client app types, platforms, locations, and risk.
import React, { type CSSProperties } from "react";
import type { CaPolicyConditions, CaPolicyUsersTargeted, CaPolicyAppsTargeted } from "../../lib/caApi";
import { GroupPicker, RolePicker, UserPicker } from "../shared";

export interface CaConditionBuilderProps {
  readonly tenantId?: string;
  readonly users: CaPolicyUsersTargeted;
  readonly apps: CaPolicyAppsTargeted;
  readonly conditions: CaPolicyConditions;
  readonly onChangeUsers: (users: CaPolicyUsersTargeted) => void;
  readonly onChangeApps: (apps: CaPolicyAppsTargeted) => void;
  readonly onChangeConditions: (conditions: CaPolicyConditions) => void;
  readonly onQuickAddBreakGlass?: () => void;
}

const cardStyle: CSSProperties = {
  padding: "16px",
  borderRadius: "8px",
  border: "1px solid var(--border)",
  backgroundColor: "var(--bg-elev)",
  color: "var(--text)",
  display: "flex",
  flexDirection: "column",
  gap: "14px",
};

const labelStyle: CSSProperties = {
  fontSize: "13px",
  fontWeight: 600,
  color: "var(--text)",
  display: "block",
};

const subLabelStyle: CSSProperties = {
  fontSize: "12px",
  fontWeight: 600,
  color: "var(--text-soft, var(--text))",
};

const mutedStyle: CSSProperties = {
  fontSize: "12px",
  color: "var(--muted)",
};

function computeUsersSummary(next: CaPolicyUsersTargeted): string {
  const incUsers = next.includeUsers ?? [];
  const incGroups = next.includeGroups ?? [];
  const incRoles = next.includeRoles ?? [];
  const excCount =
    (next.excludeUsers?.length ?? 0) +
    (next.excludeGroups?.length ?? 0) +
    (next.excludeRoles?.length ?? 0);

  const parts: string[] = [];
  if (incUsers.includes("All")) {
    parts.push("All users");
  } else if (incUsers.length > 0) {
    parts.push(`${incUsers.length} user${incUsers.length === 1 ? "" : "s"}`);
  }
  if (incGroups.length > 0) {
    parts.push(`${incGroups.length} group${incGroups.length === 1 ? "" : "s"}`);
  }
  if (incRoles.length > 0) {
    parts.push(`${incRoles.length} role${incRoles.length === 1 ? "" : "s"}`);
  }
  const base = parts.length > 0 ? parts.join(", ") : "None";
  return excCount > 0 ? `${base} (excludes ${excCount})` : base;
}

export const CaConditionBuilder: React.FC<CaConditionBuilderProps> = ({
  tenantId,
  users,
  apps,
  conditions,
  onChangeUsers,
  onChangeApps,
  onChangeConditions,
  onQuickAddBreakGlass,
}) => {
  const includeUsers = users.includeUsers ?? [];
  const excludeUsers = users.excludeUsers ?? [];
  const includeGroups = users.includeGroups ?? [];
  const excludeGroups = users.excludeGroups ?? [];
  const includeRoles = users.includeRoles ?? [];
  const excludeRoles = users.excludeRoles ?? [];

  const isAllUsers = includeUsers.includes("All");

  const updateUsers = (patch: Partial<CaPolicyUsersTargeted>) => {
    const next: CaPolicyUsersTargeted = { ...users, ...patch };
    onChangeUsers({ ...next, summary: computeUsersSummary(next) });
  };

  const toggleAllUsers = (checked: boolean) => {
    updateUsers({ includeUsers: checked ? ["All"] : [] });
  };

  const isAllApps = (apps.includeApplications || []).includes("All");
  const toggleAllApps = (checked: boolean) => {
    if (checked) {
      onChangeApps({
        ...apps,
        includeApplications: ["All"],
        summary: "All cloud apps",
      });
    } else {
      onChangeApps({
        ...apps,
        includeApplications: [],
        summary: "None",
      });
    }
  };

  const clientApps = conditions.clientAppTypes || [];
  const toggleClientApp = (type: string, checked: boolean) => {
    const next = checked ? [...clientApps, type] : clientApps.filter((t) => t !== type);
    onChangeConditions({
      ...conditions,
      clientAppTypes: next,
      summary: next.length ? "Client apps: " + next.join(", ") : "Any",
    });
  };

  const signInRisks = conditions.signInRiskLevels || [];
  const toggleSignInRisk = (level: string, checked: boolean) => {
    const next = checked ? [...signInRisks, level] : signInRisks.filter((l) => l !== level);
    onChangeConditions({
      ...conditions,
      signInRiskLevels: next,
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }} data-testid="ca-condition-builder">
      {/* Users and groups */}
      <div style={cardStyle}>
        <div>
          <span style={labelStyle}>Users, Groups, and Directory Roles</span>
          <span style={mutedStyle}>
            Select which users, groups, or Entra directory roles this policy includes or excludes.
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <input
            type="checkbox"
            id="ca-include-all-users"
            checked={isAllUsers}
            onChange={(e) => toggleAllUsers(e.target.checked)}
            data-testid="ca-include-all-users"
          />
          <label htmlFor="ca-include-all-users" style={{ fontSize: "13px", cursor: "pointer" }}>
            Target <strong>All users</strong>
          </label>
        </div>

        {!isAllUsers && (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "12px",
              padding: "12px",
              borderRadius: "6px",
              border: "1px solid var(--border)",
              backgroundColor: "var(--surface)",
            }}
          >
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <span style={subLabelStyle}>Included Users</span>
              <UserPicker
                tenantId={tenantId}
                values={includeUsers.filter((u) => u !== "All")}
                onChange={(next) => updateUsers({ includeUsers: next })}
                placeholder="Search users to include…"
                ariaLabel="Included users"
                testId="ca-include-users-picker"
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <span style={subLabelStyle}>Included Groups</span>
              <GroupPicker
                tenantId={tenantId}
                values={includeGroups}
                onChange={(next) => updateUsers({ includeGroups: next })}
                placeholder="Search groups to include…"
                ariaLabel="Included groups"
                testId="ca-include-groups-picker"
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              <span style={subLabelStyle}>Included Directory Roles</span>
              <RolePicker
                values={includeRoles}
                onChange={(next) => updateUsers({ includeRoles: next })}
                placeholder="Search Entra roles to include…"
                ariaLabel="Included roles"
                testId="ca-include-roles-picker"
              />
            </div>
          </div>
        )}

        {/* Exclusions & Break-glass pickers */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "12px",
            marginTop: "4px",
            padding: "12px",
            borderRadius: "6px",
            border: "1px solid var(--border)",
            backgroundColor: "var(--surface)",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <span style={subLabelStyle}>Excluded Users / Break-Glass Accounts</span>
            {onQuickAddBreakGlass ? (
              <button
                type="button"
                style={{
                  background: "var(--accent-soft, var(--surface))",
                  border: "1px solid var(--accent)",
                  color: "var(--accent-text, var(--text))",
                  borderRadius: "4px",
                  padding: "3px 10px",
                  fontSize: "11px",
                  fontWeight: 600,
                  cursor: "pointer",
                  fontFamily: "inherit",
                }}
                onClick={onQuickAddBreakGlass}
                data-testid="quick-add-breakglass-btn"
              >
                + Exclude Global Administrator role
              </button>
            ) : null}
          </div>

          <div data-testid="exclude-users-chips">
            <UserPicker
              tenantId={tenantId}
              values={excludeUsers}
              onChange={(next) => updateUsers({ excludeUsers: next })}
              placeholder="Search users to exclude (e.g. break-glass accounts)…"
              ariaLabel="Excluded users"
              testId="ca-exclude-users-picker"
              manualInputTestId="ca-add-exclude-user-input"
              manualPlaceholder="Type UPN or user ID to exclude and press Enter…"
            />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <span style={subLabelStyle}>Excluded Groups</span>
            <GroupPicker
              tenantId={tenantId}
              values={excludeGroups}
              onChange={(next) => updateUsers({ excludeGroups: next })}
              placeholder="Search groups to exclude…"
              ariaLabel="Excluded groups"
              testId="ca-exclude-groups-picker"
            />
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <span style={subLabelStyle}>Excluded Directory Roles</span>
            <RolePicker
              values={excludeRoles}
              onChange={(next) => updateUsers({ excludeRoles: next })}
              placeholder="Search Entra roles to exclude…"
              ariaLabel="Excluded roles"
              testId="ca-exclude-roles-picker"
            />
          </div>
        </div>
      </div>

      {/* Target resources / Cloud apps */}
      <div style={cardStyle}>
        <div>
          <span style={labelStyle}>Target Resources (Cloud Apps)</span>
          <span style={mutedStyle}>
            Select which cloud applications this policy applies to.
          </span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <input
            type="checkbox"
            id="ca-include-all-apps"
            checked={isAllApps}
            onChange={(e) => toggleAllApps(e.target.checked)}
            data-testid="ca-include-all-apps"
          />
          <label htmlFor="ca-include-all-apps" style={{ fontSize: "13px", cursor: "pointer" }}>
            Target <strong>All cloud apps</strong>
          </label>
        </div>
      </div>

      {/* Client App Types */}
      <div style={cardStyle}>
        <div>
          <span style={labelStyle}>Client Apps</span>
          <span style={mutedStyle}>
            Select which client application types trigger this policy.
          </span>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "16px" }}>
          <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "13px" }}>
            <input
              type="checkbox"
              checked={clientApps.includes("browser")}
              onChange={(e) => toggleClientApp("browser", e.target.checked)}
              data-testid="ca-client-browser"
            />
            Browser
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "13px" }}>
            <input
              type="checkbox"
              checked={clientApps.includes("mobileAppsAndDesktopClients")}
              onChange={(e) => toggleClientApp("mobileAppsAndDesktopClients", e.target.checked)}
              data-testid="ca-client-mobile"
            />
            Mobile apps &amp; desktop clients
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "13px" }}>
            <input
              type="checkbox"
              checked={clientApps.includes("exchangeActiveSync")}
              onChange={(e) => toggleClientApp("exchangeActiveSync", e.target.checked)}
              data-testid="ca-client-eas"
            />
            Exchange ActiveSync
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "13px" }}>
            <input
              type="checkbox"
              checked={clientApps.includes("other")}
              onChange={(e) => toggleClientApp("other", e.target.checked)}
              data-testid="ca-client-other"
            />
            Other legacy clients
          </label>
        </div>
      </div>

      {/* Risk levels */}
      <div style={cardStyle}>
        <div>
          <span style={labelStyle}>Sign-in Risk</span>
          <span style={mutedStyle}>
            Filter by user risk or sign-in risk levels.
          </span>
        </div>

        <div style={{ display: "flex", gap: "16px" }}>
          {["high", "medium", "low"].map((lvl) => (
            <label key={lvl} style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "13px", textTransform: "capitalize" }}>
              <input
                type="checkbox"
                checked={signInRisks.includes(lvl)}
                onChange={(e) => toggleSignInRisk(lvl, e.target.checked)}
                data-testid={`ca-risk-${lvl}`}
              />
              {lvl} risk
            </label>
          ))}
        </div>
      </div>
    </div>
  );
};
