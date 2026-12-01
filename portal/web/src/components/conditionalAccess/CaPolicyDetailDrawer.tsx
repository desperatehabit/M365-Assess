"use client";

// CaPolicyDetailDrawer — Full inspection drawer for a Conditional Access policy (EPIC-015 SPEC.md §3.1; T-0283).
import React, { useMemo, type CSSProperties } from "react";
import { asStringArray, type CaPolicyItem } from "../../lib/caApi";
import { useResolvedDirectoryIds } from "../../lib/directoryApi";
import { ResolvedEntityList } from "../shared/ResolvedEntity";

export interface CaPolicyDetailDrawerProps {
  readonly policy: CaPolicyItem | null;
  readonly tenantId?: string;
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly onAction?: (action: string, policy: CaPolicyItem) => void;
}

const overlayStyle: CSSProperties = {
  position: "fixed",
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  backgroundColor: "rgba(0, 0, 0, 0.55)",
  zIndex: 1000,
  display: "flex",
  justifyContent: "flex-end",
};

const drawerStyle: CSSProperties = {
  width: "100%",
  maxWidth: "560px",
  height: "100%",
  backgroundColor: "var(--bg)",
  color: "var(--text)",
  borderLeft: "1px solid var(--border)",
  boxShadow: "-8px 0 28px var(--shadow, rgba(0, 0, 0, 0.4))",
  display: "flex",
  flexDirection: "column",
  zIndex: 1001,
  overflowY: "auto",
};

const headerStyle: CSSProperties = {
  padding: "20px 24px",
  borderBottom: "1px solid var(--border)",
  display: "flex",
  alignItems: "flex-start",
  justifyContent: "space-between",
  gap: "12px",
  backgroundColor: "var(--bg-elev)",
};

const titleStyle: CSSProperties = {
  margin: 0,
  fontSize: "18px",
  fontWeight: 700,
  color: "var(--text)",
};

const closeButtonStyle: CSSProperties = {
  background: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  fontSize: "18px",
  lineHeight: 1,
  cursor: "pointer",
  color: "var(--text-soft)",
  padding: "4px 9px",
};

const contentStyle: CSSProperties = {
  padding: "20px 24px",
  display: "flex",
  flexDirection: "column",
  gap: "14px",
  flex: 1,
};

const sectionStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "8px",
  padding: "14px 16px",
  borderRadius: "8px",
  border: "1px solid var(--border)",
  backgroundColor: "var(--bg-elev)",
  color: "var(--text-soft)",
};

const sectionTitleStyle: CSSProperties = {
  margin: 0,
  fontSize: "11px",
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.06em",
  color: "var(--muted)",
};

const badgeBaseStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  padding: "3px 10px",
  borderRadius: "999px",
  fontSize: "12px",
  fontWeight: 600,
  whiteSpace: "nowrap",
};

const rowLineStyle: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: "8px",
  marginTop: "6px",
  flexWrap: "wrap",
};

const rowLabelStyle: CSSProperties = {
  fontSize: "12px",
  fontWeight: 600,
  color: "var(--muted)",
  minWidth: "60px",
  paddingTop: "3px",
};

function getStateBadge(state: string) {
  const s = state.toLowerCase();
  if (s === "enabled" || s === "on") {
    return (
      <span
        style={{
          ...badgeBaseStyle,
          backgroundColor: "var(--success-soft)",
          color: "var(--success-text)",
          border: "1px solid color-mix(in oklab, var(--success) 35%, transparent)",
        }}
      >
        Enabled
      </span>
    );
  }
  if (s === "enabledforreportingbutnotenforced" || s === "report-only" || s === "reportonly") {
    return (
      <span
        style={{
          ...badgeBaseStyle,
          backgroundColor: "var(--warn-soft)",
          color: "var(--warn-text)",
          border: "1px solid color-mix(in oklab, var(--warn) 35%, transparent)",
        }}
      >
        Report-only
      </span>
    );
  }
  return (
    <span
      style={{
        ...badgeBaseStyle,
        backgroundColor: "var(--chip, var(--surface))",
        color: "var(--muted)",
        border: "1px solid var(--border)",
      }}
    >
      Disabled
    </span>
  );
}

const footerStyle: CSSProperties = {
  padding: "16px 24px",
  borderTop: "1px solid var(--border)",
  display: "flex",
  flexWrap: "wrap",
  gap: "8px",
  backgroundColor: "var(--bg-elev)",
};

const buttonStyle: CSSProperties = {
  padding: "7px 12px",
  borderRadius: "6px",
  fontSize: "13px",
  fontWeight: 600,
  fontFamily: "inherit",
  cursor: "pointer",
  border: "1px solid var(--border-strong, var(--border))",
  backgroundColor: "var(--surface)",
  color: "var(--text)",
};

export const CaPolicyDetailDrawer: React.FC<CaPolicyDetailDrawerProps> = ({
  policy,
  tenantId,
  isOpen,
  onClose,
  onAction,
}) => {
  const users = policy?.usersTargeted || {};
  const apps = policy?.apps || {};
  const grant = policy?.grantControls || {};
  const conds = policy?.conditions || {};

  const includeUsers = useMemo(() => asStringArray(users.includeUsers), [users.includeUsers]);
  const excludeUsers = useMemo(() => asStringArray(users.excludeUsers), [users.excludeUsers]);
  const includeGroups = useMemo(() => asStringArray(users.includeGroups), [users.includeGroups]);
  const excludeGroups = useMemo(() => asStringArray(users.excludeGroups), [users.excludeGroups]);
  const includeRoles = useMemo(() => asStringArray(users.includeRoles), [users.includeRoles]);
  const excludeRoles = useMemo(() => asStringArray(users.excludeRoles), [users.excludeRoles]);
  const includeApps = useMemo(() => asStringArray(apps.includeApplications), [apps.includeApplications]);
  const excludeApps = useMemo(() => asStringArray(apps.excludeApplications), [apps.excludeApplications]);
  const clientAppTypes = useMemo(() => asStringArray(conds.clientAppTypes), [conds.clientAppTypes]);
  const signInRiskLevels = useMemo(() => asStringArray(conds.signInRiskLevels), [conds.signInRiskLevels]);
  const userRiskLevels = useMemo(() => asStringArray(conds.userRiskLevels), [conds.userRiskLevels]);
  const builtInControls = useMemo(() => asStringArray(grant.builtInControls), [grant.builtInControls]);

  const locationsObj = (conds.locations ?? null) as
    | { includeLocations?: unknown; excludeLocations?: unknown }
    | null;
  const includeLocations = useMemo(
    () => asStringArray(locationsObj?.includeLocations),
    [locationsObj?.includeLocations],
  );
  const excludeLocations = useMemo(
    () => asStringArray(locationsObj?.excludeLocations),
    [locationsObj?.excludeLocations],
  );

  const platformsObj = (conds.platforms ?? null) as
    | { includePlatforms?: unknown; excludePlatforms?: unknown }
    | null;
  const includePlatforms = useMemo(
    () => asStringArray(platformsObj?.includePlatforms),
    [platformsObj?.includePlatforms],
  );
  const excludePlatforms = useMemo(
    () => asStringArray(platformsObj?.excludePlatforms),
    [platformsObj?.excludePlatforms],
  );

  const allResolvableIds = useMemo(
    () =>
      isOpen && policy
        ? [
            ...includeUsers,
            ...excludeUsers,
            ...includeGroups,
            ...excludeGroups,
            ...includeRoles,
            ...excludeRoles,
            ...includeApps,
            ...excludeApps,
            ...includeLocations,
            ...excludeLocations,
          ]
        : [],
    [
      isOpen,
      policy,
      includeUsers,
      excludeUsers,
      includeGroups,
      excludeGroups,
      includeRoles,
      excludeRoles,
      includeApps,
      excludeApps,
      includeLocations,
      excludeLocations,
    ],
  );

  const resolved = useResolvedDirectoryIds(tenantId, allResolvableIds, {
    includeNamedLocations: includeLocations.length > 0 || excludeLocations.length > 0,
  });

  if (!isOpen || !policy) {
    return null;
  }

  return (
    <div style={overlayStyle} onClick={onClose} data-testid="ca-drawer-overlay">
      <div
        style={drawerStyle}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ca-drawer-title"
      >
        <div style={headerStyle}>
          <div style={{ minWidth: 0 }}>
            <h2 id="ca-drawer-title" style={titleStyle}>
              {policy.displayName || policy.name}
            </h2>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", marginTop: "8px", flexWrap: "wrap" }}>
              {getStateBadge(policy.state)}
              <span style={{ fontSize: "12px", color: "var(--muted)", fontFamily: "var(--font-mono, monospace)" }}>
                ID: {policy.id}
              </span>
            </div>
          </div>
          <button type="button" style={closeButtonStyle} onClick={onClose} aria-label="Close drawer">
            ×
          </button>
        </div>

        <div style={contentStyle}>
          {/* Metadata */}
          <div style={sectionStyle}>
            <h3 style={sectionTitleStyle}>Modification Details</h3>
            <div style={{ fontSize: "13px", display: "flex", flexDirection: "column", gap: "4px" }}>
              <div><strong style={{ color: "var(--text)" }}>Modified:</strong> {policy.modifiedDateTime ? new Date(policy.modifiedDateTime).toLocaleString() : "Unknown"}</div>
              <div><strong style={{ color: "var(--text)" }}>Modified By:</strong> {policy.modifiedBy || "—"}</div>
              <div><strong style={{ color: "var(--text)" }}>Created:</strong> {policy.createdDateTime ? new Date(policy.createdDateTime).toLocaleString() : "Unknown"}</div>
            </div>
          </div>

          {/* Assignments / Users */}
          <div style={sectionStyle}>
            <h3 style={sectionTitleStyle}>Users &amp; Groups Targeted</h3>
            <div style={{ fontSize: "13px" }}>
              <div><strong style={{ color: "var(--text)" }}>Summary:</strong> {users.summary || "None"}</div>
              {(includeUsers.length > 0 || includeGroups.length > 0 || includeRoles.length > 0) ? (
                <div style={{ marginTop: "8px" }}>
                  <strong style={{ color: "var(--text)" }}>Include</strong>
                  {includeUsers.length > 0 && (
                    <div style={rowLineStyle}>
                      <span style={rowLabelStyle}>Users:</span>
                      <ResolvedEntityList ids={includeUsers} resolved={resolved} showSubtitle={true} />
                    </div>
                  )}
                  {includeGroups.length > 0 && (
                    <div style={rowLineStyle}>
                      <span style={rowLabelStyle}>Groups:</span>
                      <ResolvedEntityList ids={includeGroups} resolved={resolved} />
                    </div>
                  )}
                  {includeRoles.length > 0 && (
                    <div style={rowLineStyle}>
                      <span style={rowLabelStyle}>Roles:</span>
                      <ResolvedEntityList ids={includeRoles} resolved={resolved} />
                    </div>
                  )}
                </div>
              ) : null}
              {(excludeUsers.length > 0 || excludeGroups.length > 0 || excludeRoles.length > 0) ? (
                <div style={{ marginTop: "10px", paddingTop: "8px", borderTop: "1px solid var(--border)" }}>
                  <strong style={{ color: "var(--text)" }}>Exclude</strong>
                  {excludeUsers.length > 0 && (
                    <div style={rowLineStyle}>
                      <span style={rowLabelStyle}>Users:</span>
                      <ResolvedEntityList ids={excludeUsers} resolved={resolved} showSubtitle={true} />
                    </div>
                  )}
                  {excludeGroups.length > 0 && (
                    <div style={rowLineStyle}>
                      <span style={rowLabelStyle}>Groups:</span>
                      <ResolvedEntityList ids={excludeGroups} resolved={resolved} />
                    </div>
                  )}
                  {excludeRoles.length > 0 && (
                    <div style={rowLineStyle}>
                      <span style={rowLabelStyle}>Roles:</span>
                      <ResolvedEntityList ids={excludeRoles} resolved={resolved} />
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          </div>

          {/* Cloud Apps */}
          <div style={sectionStyle}>
            <h3 style={sectionTitleStyle}>Target Resources (Cloud Apps)</h3>
            <div style={{ fontSize: "13px" }}>
              <div><strong style={{ color: "var(--text)" }}>Summary:</strong> {apps.summary || "None"}</div>
              {includeApps.length > 0 ? (
                <div style={rowLineStyle}>
                  <span style={rowLabelStyle}>Include:</span>
                  <ResolvedEntityList ids={includeApps} resolved={resolved} />
                </div>
              ) : null}
              {excludeApps.length > 0 ? (
                <div style={rowLineStyle}>
                  <span style={rowLabelStyle}>Exclude:</span>
                  <ResolvedEntityList ids={excludeApps} resolved={resolved} />
                </div>
              ) : null}
            </div>
          </div>

          {/* Conditions */}
          <div style={sectionStyle}>
            <h3 style={sectionTitleStyle}>Conditions</h3>
            <div style={{ fontSize: "13px" }}>
              <div><strong style={{ color: "var(--text)" }}>Summary:</strong> {conds.summary || "Any"}</div>
              {includeLocations.length > 0 ? (
                <div style={rowLineStyle}>
                  <span style={rowLabelStyle}>Locations:</span>
                  <ResolvedEntityList ids={includeLocations} resolved={resolved} />
                </div>
              ) : null}
              {excludeLocations.length > 0 ? (
                <div style={rowLineStyle}>
                  <span style={rowLabelStyle}>Excl. loc:</span>
                  <ResolvedEntityList ids={excludeLocations} resolved={resolved} />
                </div>
              ) : null}
              {includePlatforms.length > 0 ? (
                <div style={{ marginTop: "6px" }}>
                  <strong style={{ color: "var(--text)" }}>Platforms:</strong> {includePlatforms.join(", ")}
                  {excludePlatforms.length > 0 ? ` (excludes ${excludePlatforms.join(", ")})` : ""}
                </div>
              ) : null}
              {clientAppTypes.length > 0 ? (
                <div style={{ marginTop: "6px" }}>
                  <strong style={{ color: "var(--text)" }}>Client apps:</strong> {clientAppTypes.join(", ")}
                </div>
              ) : null}
              {signInRiskLevels.length > 0 ? (
                <div style={{ marginTop: "6px" }}>
                  <strong style={{ color: "var(--text)" }}>Sign-in risk:</strong> {signInRiskLevels.join(", ")}
                </div>
              ) : null}
              {userRiskLevels.length > 0 ? (
                <div style={{ marginTop: "6px" }}>
                  <strong style={{ color: "var(--text)" }}>User risk:</strong> {userRiskLevels.join(", ")}
                </div>
              ) : null}
            </div>
          </div>

          {/* Access Controls */}
          <div style={sectionStyle}>
            <h3 style={sectionTitleStyle}>Access Controls (Grant)</h3>
            <div style={{ fontSize: "13px" }}>
              <div><strong style={{ color: "var(--text)" }}>Summary:</strong> {grant.summary || "None"}</div>
              <div><strong style={{ color: "var(--text)" }}>Operator:</strong> {grant.operator || "OR"}</div>
              {builtInControls.length > 0 ? (
                <div style={{ marginTop: "4px" }}>
                  <strong style={{ color: "var(--text)" }}>Controls:</strong> {builtInControls.join(", ")}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div style={footerStyle}>
          <button type="button" style={buttonStyle} onClick={() => onAction?.("edit", policy)}>
            Edit
          </button>
          <button type="button" style={buttonStyle} onClick={() => onAction?.("clone", policy)}>
            Clone
          </button>
          <button
            type="button"
            style={buttonStyle}
            onClick={() =>
              onAction?.(
                policy.state === "enabled" ? "disable" : "enable",
                policy,
              )
            }
          >
            {policy.state === "enabled" ? "Disable" : "Enable"}
          </button>
          <button type="button" style={buttonStyle} onClick={() => onAction?.("setReportOnly", policy)}>
            Set report-only
          </button>
          <button
            type="button"
            style={{
              ...buttonStyle,
              color: "var(--danger-text)",
              borderColor: "var(--danger-border, var(--border))",
              backgroundColor: "var(--danger-soft, var(--surface))",
            }}
            onClick={() => onAction?.("delete", policy)}
          >
            Delete
          </button>
        </div>
      </div>
    </div>
  );
};
