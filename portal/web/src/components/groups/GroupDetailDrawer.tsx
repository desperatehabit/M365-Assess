"use client";

// GroupDetailDrawer — off-canvas drawer showing members, owners, and settings (EPIC-014 SPEC.md §3.1; T-0263).
import React, { useEffect, useState, type CSSProperties } from "react";
import {
  getGroupMembership,
  type GroupItem,
  type GroupMembership,
  type GroupPrincipal,
} from "../../lib/groupsApi";

export interface GroupDetailDrawerProps {
  readonly group: GroupItem | null;
  readonly open: boolean;
  readonly onClose: () => void;
  /**
   * Tenant the group belongs to. When given, owners and members that did not come with the
   * list payload are read when the drawer opens.
   */
  readonly tenantId?: string;
  /** Reads the membership; replaceable in tests. */
  readonly loadMembership?: (tenantId: string, groupId: string) => Promise<GroupMembership>;
}

type MembershipState =
  | { readonly status: "idle" }
  | { readonly status: "loading" }
  | { readonly status: "loaded"; readonly membership: GroupMembership }
  | { readonly status: "error"; readonly message: string };

const KIND_LABELS: Readonly<Record<string, string>> = {
  group: "Group",
  device: "Device",
  servicePrincipal: "App",
  contact: "Contact",
};

const overlayStyle: CSSProperties = {
  position: "fixed",
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  backgroundColor: "rgba(0, 0, 0, 0.5)",
  zIndex: 1000,
  display: "flex",
  justifyContent: "flex-end",
};

const drawerStyle: CSSProperties = {
  width: "480px",
  maxWidth: "90vw",
  height: "100%",
  background: "var(--bg-elev, #ffffff)",
  color: "var(--text, #111827)",
  borderLeft: "1px solid var(--border, #e5e7eb)",
  padding: "24px",
  display: "flex",
  flexDirection: "column",
  gap: "20px",
  overflowY: "auto",
  boxShadow: "-4px 0 16px rgba(0, 0, 0, 0.1)",
};

const headerStyle: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  borderBottom: "1px solid var(--border, #e5e7eb)",
  paddingBottom: "12px",
};

const sectionStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "8px",
};

const labelStyle: CSSProperties = {
  fontSize: "12px",
  fontWeight: 600,
  color: "var(--text-muted, #6b7280)",
  textTransform: "uppercase",
  letterSpacing: "0.05em",
};

const valueStyle: CSSProperties = {
  fontSize: "14px",
  color: "var(--text, #111827)",
};

const mutedStyle: CSSProperties = {
  fontSize: "13px",
  color: "var(--text-muted, #6b7280)",
};

function PrincipalList({
  title,
  testId,
  noun,
  emptyText,
  listed,
  listCount,
  loaded,
  loadedCount,
  truncated,
  state,
}: {
  readonly title: string;
  readonly testId: string;
  readonly noun: string;
  readonly emptyText: string;
  /** Rows that came with the list payload, if any. */
  readonly listed: readonly GroupPrincipal[] | undefined;
  readonly listCount: number;
  /** Rows read for the drawer, once they arrive. */
  readonly loaded: readonly GroupPrincipal[] | undefined;
  readonly loadedCount: number | null | undefined;
  readonly truncated: boolean;
  readonly state: MembershipState;
}): React.ReactElement {
  const rows = loaded ?? listed;
  // A fresh read beats the list's count, which can be minutes old.
  const total = loaded !== undefined ? (loadedCount ?? null) : listCount;
  const heading = total === null ? `${title} (${rows?.length ?? 0}+)` : `${title} (${total})`;
  const waiting = rows === undefined && state.status === "loading";
  const failed = rows === undefined && state.status === "error";

  return (
    <div style={sectionStyle} data-testid={testId}>
      <div style={labelStyle}>{heading}</div>
      {waiting && (
        <div style={mutedStyle} role="status" data-testid={`${testId}-loading`}>
          Loading {noun}s…
        </div>
      )}
      {failed && state.status === "error" && (
        <div style={{ fontSize: "13px", color: "var(--danger)" }} role="alert" data-testid={`${testId}-error`}>
          Could not load {noun}s: {state.message}
        </div>
      )}
      {rows !== undefined && rows.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: "20px", fontSize: "14px" }}>
          {rows.map((principal) => {
            const signIn = principal.userPrincipalName || principal.mail;
            const kind = principal.type ? KIND_LABELS[principal.type] : undefined;
            return (
              <li key={principal.id}>
                {principal.displayName}
                {signIn ? ` (${signIn})` : ""}
                {kind ? <span style={mutedStyle}> · {kind}</span> : null}
              </li>
            );
          })}
        </ul>
      )}
      {rows !== undefined && truncated && (
        <div style={mutedStyle} data-testid={`${testId}-truncated`}>
          {total === null
            ? `Showing the first ${rows.length} ${noun}s.`
            : `Showing the first ${rows.length} of ${total} ${noun}s.`}
        </div>
      )}
      {rows !== undefined && rows.length === 0 && <div style={mutedStyle}>{emptyText}</div>}
      {rows === undefined && !waiting && !failed && (
        <div style={mutedStyle}>{listCount > 0 ? `${listCount} ${noun}(s)` : emptyText}</div>
      )}
    </div>
  );
}

export function GroupDetailDrawer({
  group,
  open,
  onClose,
  tenantId,
  loadMembership = getGroupMembership,
}: GroupDetailDrawerProps): React.ReactElement | null {
  const [state, setState] = useState<MembershipState>({ status: "idle" });

  const groupId = group?.id;
  // Rows already in the list payload are shown as they are; only the missing side is read.
  const needsLoad =
    open && group !== null && Boolean(tenantId) && (group.owners === undefined || group.members === undefined);

  useEffect(() => {
    if (!needsLoad || !tenantId || !groupId) {
      setState({ status: "idle" });
      return;
    }
    let active = true;
    setState({ status: "loading" });
    loadMembership(tenantId, groupId)
      .then((membership) => {
        if (active) setState({ status: "loaded", membership });
      })
      .catch((error: unknown) => {
        if (active) {
          setState({ status: "error", message: error instanceof Error ? error.message : String(error) });
        }
      });
    return () => {
      active = false;
    };
  }, [needsLoad, tenantId, groupId, loadMembership]);

  if (!open || !group) return null;

  const membership = state.status === "loaded" ? state.membership : undefined;

  return (
    <div style={overlayStyle} onClick={onClose} data-testid="group-detail-drawer-overlay">
      <div
        style={drawerStyle}
        onClick={(e) => e.stopPropagation()}
        data-testid="group-detail-drawer"
        role="dialog"
        aria-label="Group Details"
      >
        <div style={headerStyle}>
          <div>
            <h2 style={{ margin: 0, fontSize: "18px", fontWeight: 600 }}>{group.name}</h2>
            <span style={{ fontSize: "13px", color: "var(--text-muted, #6b7280)" }}>
              {group.type}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: "none",
              border: "none",
              fontSize: "20px",
              cursor: "pointer",
              color: "var(--text, #111827)",
            }}
            data-testid="drawer-close-btn"
          >
            ×
          </button>
        </div>

        {/* Group Settings */}
        <div style={sectionStyle} data-testid="drawer-settings-section">
          <div style={labelStyle}>Settings</div>
          <div style={valueStyle}>
            <strong>ID:</strong> <code style={{ fontFamily: "monospace" }}>{group.id}</code>
          </div>
          {group.mail && (
            <div style={valueStyle}>
              <strong>Email:</strong> {group.mail}
            </div>
          )}
          {group.description && (
            <div style={valueStyle}>
              <strong>Description:</strong> {group.description}
            </div>
          )}
          <div style={valueStyle}>
            <strong>Hidden from GAL:</strong> {group.hiddenFromAddressListsEnabled ? "Yes" : "No"}
          </div>
          <div style={valueStyle}>
            <strong>Delivery Management:</strong> {group.deliveryManagementEnabled ? "Enabled" : "Disabled"}
          </div>
          {group.isDynamic && (
            <div style={valueStyle}>
              <strong>Dynamic Rule:</strong>{" "}
              <code style={{ fontFamily: "monospace", display: "block", marginTop: "4px", background: "var(--surface)", padding: "4px 8px", borderRadius: "4px" }}>
                {group.dynamicRule || "(no rule specified)"}
              </code>
            </div>
          )}
        </div>

        <PrincipalList
          title="Owners"
          testId="drawer-owners-section"
          noun="owner"
          emptyText="No owners"
          listed={group.owners}
          listCount={group.ownerCount}
          loaded={group.owners === undefined ? membership?.owners : undefined}
          loadedCount={membership?.ownerCount}
          truncated={group.owners === undefined && Boolean(membership?.ownersTruncated)}
          state={state}
        />

        <PrincipalList
          title="Members"
          testId="drawer-members-section"
          noun="member"
          emptyText="No members"
          listed={group.members}
          listCount={group.membershipCount}
          loaded={group.members === undefined ? membership?.members : undefined}
          loadedCount={membership?.membershipCount}
          truncated={group.members === undefined && Boolean(membership?.membersTruncated)}
          state={state}
        />
      </div>
    </div>
  );
}
