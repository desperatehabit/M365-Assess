"use client";

// BulkMembershipWizard — Wizard for adding/removing members and owners with a searchable
// Entra user picker, optional manual/CSV input, preview diff, and per-row results
// (EPIC-014 SPEC.md §3.3, §4.3; T-0268).
import React, { useEffect, useMemo, useState, type CSSProperties } from "react";
import {
  invokeBulkMembership,
  type BulkMembershipExecutionResult,
  type BulkMembershipPlanResult,
} from "../../lib/groupsApi";
import { listTenantUsers, type Fetcher, type TenantUser } from "../../lib/usersApi";

export interface BulkMembershipWizardProps {
  readonly tenantId: string;
  readonly groupId: string;
  readonly groupName?: string;
  readonly initialRole?: "members" | "owners";
  readonly onDone?: () => void;
  readonly onApplied?: (result: BulkMembershipExecutionResult) => void;
  readonly fetcher?: Fetcher;
}

const containerStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "20px",
  maxWidth: "740px",
  width: "100%",
  background: "var(--bg-elev, #ffffff)",
  border: "1px solid var(--border, #e5e7eb)",
  borderRadius: "var(--radius, 10px)",
  padding: "24px",
  fontFamily: "var(--font-sans, system-ui, sans-serif)",
  color: "var(--text, #111827)",
};

const stepNavStyle: CSSProperties = {
  display: "flex",
  gap: "12px",
  fontSize: "13px",
  fontWeight: 600,
  borderBottom: "1px solid var(--border, #e5e7eb)",
  paddingBottom: "12px",
};

const fieldStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: "6px",
};

const labelStyle: CSSProperties = {
  fontSize: "13px",
  fontWeight: 600,
  color: "var(--text, #111827)",
};

const inputStyle: CSSProperties = {
  padding: "8px 12px",
  background: "var(--input-bg, var(--bg, #ffffff))",
  border: "1px solid var(--border, #d1d5db)",
  borderRadius: "6px",
  color: "var(--text, #111827)",
  fontSize: "14px",
};

const primaryButtonStyle: CSSProperties = {
  padding: "8px 16px",
  background: "var(--primary, #2563eb)",
  color: "var(--primary-contrast, #ffffff)",
  border: "none",
  borderRadius: "6px",
  fontWeight: 600,
  fontSize: "14px",
  cursor: "pointer",
};

const secondaryButtonStyle: CSSProperties = {
  padding: "8px 16px",
  background: "var(--surface, #f3f4f6)",
  border: "1px solid var(--border, #d1d5db)",
  borderRadius: "6px",
  fontWeight: 500,
  fontSize: "14px",
  cursor: "pointer",
  color: "var(--text, #111827)",
};

const smallButtonStyle: CSSProperties = {
  padding: "4px 10px",
  background: "var(--surface, #f3f4f6)",
  border: "1px solid var(--border, #d1d5db)",
  borderRadius: "6px",
  fontWeight: 500,
  fontSize: "12px",
  cursor: "pointer",
  color: "var(--text, #111827)",
};

const chipStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "6px",
  padding: "3px 10px",
  borderRadius: "999px",
  fontSize: "12px",
  background: "var(--surface, #f3f4f6)",
  border: "1px solid var(--border, #d1d5db)",
  color: "var(--text, #111827)",
};

const chipRemoveStyle: CSSProperties = {
  border: "none",
  background: "transparent",
  color: "var(--text-muted, #6b7280)",
  cursor: "pointer",
  padding: 0,
  fontSize: "14px",
  lineHeight: 1,
};

const pickerListStyle: CSSProperties = {
  maxHeight: "260px",
  overflowY: "auto",
  border: "1px solid var(--border, #d1d5db)",
  borderRadius: "6px",
  background: "var(--surface, #f9fafb)",
};

const pickerRowStyle: CSSProperties = {
  display: "flex",
  alignItems: "flex-start",
  gap: "10px",
  padding: "8px 12px",
  borderBottom: "1px solid var(--border, #e5e7eb)",
  fontSize: "13px",
  cursor: "pointer",
};

const badgeStyle: CSSProperties = {
  fontSize: "11px",
  padding: "1px 6px",
  borderRadius: "999px",
  border: "1px solid var(--border, #d1d5db)",
  color: "var(--text-muted, #6b7280)",
};

function parseManualIdentifiers(raw: string): string[] {
  return raw
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function BulkMembershipWizard({
  tenantId,
  groupId,
  groupName,
  initialRole = "members",
  onDone,
  onApplied,
  fetcher,
}: BulkMembershipWizardProps): React.ReactElement {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [role, setRole] = useState<"members" | "owners">(initialRole);
  const [operation, setOperation] = useState<"add" | "remove">("add");
  const [usersInput, setUsersInput] = useState<string>("");
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [userSearch, setUserSearch] = useState<string>("");
  const [manualOpen, setManualOpen] = useState<boolean>(false);

  const [directoryUsers, setDirectoryUsers] = useState<readonly TenantUser[] | null>(null);
  const [directoryLoading, setDirectoryLoading] = useState<boolean>(false);
  const [directoryError, setDirectoryError] = useState<string | null>(null);
  const [directoryReloadKey, setDirectoryReloadKey] = useState<number>(0);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [planResult, setPlanResult] = useState<BulkMembershipPlanResult | null>(null);
  const [execResult, setExecResult] = useState<BulkMembershipExecutionResult | null>(null);

  useEffect(() => {
    if (!tenantId.trim()) {
      setDirectoryUsers(null);
      setDirectoryError(null);
      setDirectoryLoading(false);
      return;
    }
    let active = true;
    setDirectoryLoading(true);
    setDirectoryError(null);
    listTenantUsers(tenantId, { limit: 200 }, fetcher)
      .then((page) => {
        if (!active) return;
        const sorted = [...page.items].sort((a, b) =>
          (a.displayName || a.userPrincipalName).localeCompare(b.displayName || b.userPrincipalName),
        );
        setDirectoryUsers(sorted);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setDirectoryUsers(null);
        setDirectoryError(err instanceof Error ? err.message : "Failed to load tenant users");
        setManualOpen(true);
      })
      .finally(() => {
        if (active) setDirectoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tenantId, directoryReloadKey, fetcher]);

  const userById = useMemo(() => {
    const map = new Map<string, TenantUser>();
    for (const user of directoryUsers ?? []) {
      map.set(user.id.toLowerCase(), user);
    }
    return map;
  }, [directoryUsers]);

  const userByUpn = useMemo(() => {
    const map = new Map<string, TenantUser>();
    for (const user of directoryUsers ?? []) {
      if (user.userPrincipalName) {
        map.set(user.userPrincipalName.toLowerCase(), user);
      }
    }
    return map;
  }, [directoryUsers]);

  const selectedIdSet = useMemo(
    () => new Set(selectedUserIds.map((id) => id.toLowerCase())),
    [selectedUserIds],
  );

  const filteredDirectoryUsers = useMemo(() => {
    const items = directoryUsers ?? [];
    const q = userSearch.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (user) =>
        (user.displayName?.toLowerCase().includes(q) ?? false) ||
        user.userPrincipalName.toLowerCase().includes(q) ||
        user.id.toLowerCase().includes(q) ||
        (user.department?.toLowerCase().includes(q) ?? false),
    );
  }, [directoryUsers, userSearch]);

  const manualIdentifiers = useMemo(() => parseManualIdentifiers(usersInput), [usersInput]);

  // Combine picker selections (object IDs) with any manual/CSV entries, deduplicating
  // exact matches and UPNs that match a user already selected in the picker.
  const combinedUsers = useMemo(() => {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const id of selectedUserIds) {
      const key = id.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const user = userById.get(key);
      if (user?.userPrincipalName) {
        seen.add(user.userPrincipalName.toLowerCase());
      }
      result.push(id);
    }
    for (const raw of manualIdentifiers) {
      const key = raw.toLowerCase();
      if (seen.has(key)) continue;
      const byUpn = userByUpn.get(key);
      if (byUpn && seen.has(byUpn.id.toLowerCase())) continue;
      seen.add(key);
      result.push(raw);
    }
    return result;
  }, [selectedUserIds, manualIdentifiers, userById, userByUpn]);

  const togglePickerUser = (userId: string) => {
    setSelectedUserIds((prev) =>
      prev.some((id) => id.toLowerCase() === userId.toLowerCase())
        ? prev.filter((id) => id.toLowerCase() !== userId.toLowerCase())
        : [...prev, userId],
    );
  };

  const selectAllVisible = () => {
    setSelectedUserIds((prev) => {
      const existing = new Set(prev.map((id) => id.toLowerCase()));
      const additions = filteredDirectoryUsers
        .map((u) => u.id)
        .filter((id) => !existing.has(id.toLowerCase()));
      return [...prev, ...additions];
    });
  };

  const clearSelection = () => {
    setSelectedUserIds([]);
    setUsersInput("");
  };

  const lookupUser = (identifier: string): TenantUser | undefined => {
    const key = identifier.toLowerCase();
    return userById.get(key) ?? userByUpn.get(key);
  };

  const formatDiffLine = (line: string): string => {
    if (!directoryUsers || directoryUsers.length === 0) return line;
    let formatted = line;
    for (const user of directoryUsers) {
      if (formatted.includes(user.id)) {
        const friendly = user.displayName
          ? `${user.displayName} (${user.userPrincipalName})`
          : user.userPrincipalName;
        formatted = formatted.replace(user.id, friendly);
      }
    }
    return formatted;
  };

  const handleCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const content = String(event.target?.result || "");
      const extracted = content
        .split(/[\r\n]+/)
        .map((line) => {
          const parts = line.split(",");
          return parts[0]?.trim();
        })
        .filter((val) => val && !val.toLowerCase().startsWith("user") && !val.toLowerCase().startsWith("upn"));
      setUsersInput((prev) => (prev ? `${prev}\n${extracted.join("\n")}` : extracted.join("\n")));
    };
    reader.readAsText(file);
  };

  const handlePreview = async () => {
    if (combinedUsers.length === 0) {
      setError("Please select at least one user, enter user identifiers, or upload a CSV.");
      return;
    }

    try {
      setLoading(true);
      setError(null);
      const res = (await invokeBulkMembership(tenantId, groupId, role, {
        operation,
        users: combinedUsers,
        preview: true,
      })) as BulkMembershipPlanResult;
      setPlanResult(res);
      setStep(2);
    } catch (err: any) {
      setError(err.message || "Failed to generate preview diff");
    } finally {
      setLoading(false);
    }
  };

  const handleApply = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = (await invokeBulkMembership(tenantId, groupId, role, {
        operation,
        users: combinedUsers,
        preview: false,
      })) as BulkMembershipExecutionResult;
      setExecResult(res);
      setStep(3);
      onApplied?.(res);
    } catch (err: any) {
      setError(err.message || "Failed to apply bulk membership changes");
    } finally {
      setLoading(false);
    }
  };

  const unselectedVisibleCount = filteredDirectoryUsers.filter(
    (u) => !selectedIdSet.has(u.id.toLowerCase()),
  ).length;

  return (
    <div style={containerStyle} data-testid="bulk-membership-wizard">
      <div>
        <h2 style={{ margin: 0, fontSize: "20px", fontWeight: 700 }}>
          {role === "members" ? "Group Membership" : "Group Owners"} Management
        </h2>
        {groupName && (
          <div style={{ fontSize: "14px", color: "var(--text-muted, #6b7280)", marginTop: "4px" }}>
            Target Group: <strong>{groupName}</strong> ({groupId})
          </div>
        )}
      </div>

      <div style={stepNavStyle}>
        <span style={{ color: step === 1 ? "var(--primary)" : "var(--text-muted)" }}>1. Select Users</span>
        <span>&gt;</span>
        <span style={{ color: step === 2 ? "var(--primary)" : "var(--text-muted)" }}>2. Preview Diff</span>
        <span>&gt;</span>
        <span style={{ color: step === 3 ? "var(--primary)" : "var(--text-muted)" }}>3. Results</span>
      </div>

      {error && (
        <div style={{ color: "var(--danger, #dc2626)", fontSize: "14px" }} data-testid="bulk-wizard-error">
          {error}
        </div>
      )}

      {/* Step 1 */}
      {step === 1 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }} data-testid="bulk-step-1">
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
            <div style={fieldStyle}>
              <label style={labelStyle} htmlFor="bulk-role-select">Target Role</label>
              <select
                id="bulk-role-select"
                value={role}
                onChange={(e) => setRole(e.target.value as "members" | "owners")}
                style={inputStyle}
                data-testid="select-bulk-role"
              >
                <option value="members">Members</option>
                <option value="owners">Owners</option>
              </select>
            </div>

            <div style={fieldStyle}>
              <label style={labelStyle} htmlFor="bulk-operation-select">Action</label>
              <select
                id="bulk-operation-select"
                value={operation}
                onChange={(e) => setOperation(e.target.value as "add" | "remove")}
                style={inputStyle}
                data-testid="select-bulk-operation"
              >
                <option value="add">Add</option>
                <option value="remove">Remove</option>
              </select>
            </div>
          </div>

          {/* Selected users chips */}
          {combinedUsers.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }} data-testid="bulk-selected-users">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={labelStyle}>
                  Selected ({combinedUsers.length})
                </span>
                <button
                  type="button"
                  style={smallButtonStyle}
                  onClick={clearSelection}
                  data-testid="btn-bulk-clear-selection"
                >
                  Clear all
                </button>
              </div>
              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                {combinedUsers.map((identifier) => {
                  const match = lookupUser(identifier);
                  const isFromPicker = selectedIdSet.has(identifier.toLowerCase());
                  return (
                    <span key={identifier} style={chipStyle} data-testid={`selected-chip-${identifier}`}>
                      <span>
                        {match ? (
                          <>
                            <strong>{match.displayName || match.userPrincipalName}</strong>
                            {match.displayName && (
                              <span style={{ color: "var(--text-muted, #6b7280)", marginLeft: "4px", fontFamily: "monospace", fontSize: "11px" }}>
                                {match.userPrincipalName}
                              </span>
                            )}
                          </>
                        ) : (
                          <span style={{ fontFamily: "monospace" }}>{identifier}</span>
                        )}
                      </span>
                      {isFromPicker && (
                        <button
                          type="button"
                          style={chipRemoveStyle}
                          aria-label={`Remove ${match?.displayName || match?.userPrincipalName || identifier}`}
                          onClick={() => togglePickerUser(identifier)}
                        >
                          ×
                        </button>
                      )}
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          {/* Entra User Picker */}
          <div style={fieldStyle} data-testid="bulk-user-picker">
            <label style={labelStyle} htmlFor="bulk-user-search">
              Pick Users from Tenant Directory
            </label>

            {directoryLoading && (
              <div style={{ fontSize: "13px", color: "var(--text-muted, #6b7280)" }} data-testid="bulk-users-loading">
                Loading tenant users…
              </div>
            )}

            {directoryError && (
              <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }} data-testid="bulk-users-error">
                <span style={{ fontSize: "13px", color: "var(--text-muted, #6b7280)" }}>
                  Could not load tenant users ({directoryError}). You can retry or enter identifiers below.
                </span>
                <button
                  type="button"
                  style={smallButtonStyle}
                  onClick={() => setDirectoryReloadKey((k) => k + 1)}
                  data-testid="btn-bulk-retry-users"
                >
                  Retry
                </button>
              </div>
            )}

            {directoryUsers && directoryUsers.length > 0 && (
              <>
                <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
                  <input
                    id="bulk-user-search"
                    type="search"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Search users by name, UPN, or department…"
                    style={{ ...inputStyle, flex: 1 }}
                    data-testid="input-bulk-user-search"
                  />
                  {unselectedVisibleCount > 0 && (
                    <button
                      type="button"
                      style={smallButtonStyle}
                      onClick={selectAllVisible}
                      data-testid="btn-bulk-select-visible"
                    >
                      Select visible ({unselectedVisibleCount})
                    </button>
                  )}
                </div>

                <div style={{ fontSize: "12px", color: "var(--text-muted, #6b7280)" }}>
                  Showing {filteredDirectoryUsers.length} of {directoryUsers.length} users
                </div>

                <div
                  style={pickerListStyle}
                  role="listbox"
                  aria-label="Tenant users"
                  aria-multiselectable="true"
                  data-testid="bulk-user-picker-list"
                >
                  {filteredDirectoryUsers.length === 0 ? (
                    <div style={{ padding: "12px", fontSize: "13px", color: "var(--text-muted, #6b7280)" }}>
                      No matching users.
                    </div>
                  ) : (
                    filteredDirectoryUsers.map((user) => {
                      const checked = selectedIdSet.has(user.id.toLowerCase());
                      return (
                        <label
                          key={user.id}
                          style={pickerRowStyle}
                          data-testid={`picker-user-${user.id}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => togglePickerUser(user.id)}
                            data-testid={`checkbox-user-${user.id}`}
                          />
                          <span style={{ display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 }}>
                            <span style={{ display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
                              <strong>{user.displayName || user.userPrincipalName}</strong>
                              {user.userType === "guest" && <span style={badgeStyle}>guest</span>}
                              {user.status === "disabled" && <span style={badgeStyle}>disabled</span>}
                              {user.department && <span style={badgeStyle}>{user.department}</span>}
                            </span>
                            <span style={{ fontSize: "12px", color: "var(--text-muted, #6b7280)", fontFamily: "monospace" }}>
                              {user.userPrincipalName}
                            </span>
                          </span>
                        </label>
                      );
                    })
                  )}
                </div>
              </>
            )}

            {directoryUsers && directoryUsers.length === 0 && (
              <div style={{ fontSize: "13px", color: "var(--text-muted, #6b7280)" }}>
                No users were returned for this tenant.
              </div>
            )}
          </div>

          {/* Optional Manual / CSV Fallback */}
          <details
            open={manualOpen}
            onToggle={(e) => setManualOpen((e.currentTarget as HTMLDetailsElement).open)}
            style={{
              border: "1px solid var(--border, #e5e7eb)",
              borderRadius: "6px",
              padding: "10px 12px",
              background: "var(--surface, #f9fafb)",
            }}
            data-testid="bulk-manual-entry"
          >
            <summary style={{ cursor: "pointer", fontSize: "13px", fontWeight: 600, userSelect: "none" }}>
              Or enter UPNs / IDs manually or upload CSV
              {manualIdentifiers.length > 0 ? ` (${manualIdentifiers.length} entered)` : ""}
            </summary>

            <div style={{ display: "flex", flexDirection: "column", gap: "12px", marginTop: "12px" }}>
              <div style={fieldStyle}>
                <label style={labelStyle} htmlFor="bulk-users-input">
                  User Identifiers (one per line or comma-separated UPNs / IDs):
                </label>
                <textarea
                  id="bulk-users-input"
                  value={usersInput}
                  onChange={(e) => setUsersInput(e.target.value)}
                  placeholder="user1@example.com&#10;user2@example.com"
                  rows={4}
                  style={{ ...inputStyle, resize: "vertical", fontFamily: "monospace" }}
                  data-testid="input-bulk-users"
                />
              </div>

              <div style={fieldStyle}>
                <label style={labelStyle} htmlFor="bulk-csv-upload">Upload CSV:</label>
                <input
                  id="bulk-csv-upload"
                  type="file"
                  accept=".csv,.txt"
                  onChange={handleCsvUpload}
                  data-testid="input-bulk-csv"
                />
              </div>
            </div>
          </details>

          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "10px" }}>
            <button
              type="button"
              style={primaryButtonStyle}
              disabled={loading}
              onClick={handlePreview}
              data-testid="btn-bulk-preview"
            >
              {loading
                ? "Calculating..."
                : combinedUsers.length > 0
                  ? `Preview Diff (${combinedUsers.length})`
                  : "Preview Diff"}
            </button>
          </div>
        </div>
      )}

      {/* Step 2: Preview Diff */}
      {step === 2 && planResult && (
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }} data-testid="bulk-step-2">
          <div
            style={{
              padding: "16px",
              background: "var(--surface, #f9fafb)",
              border: "1px solid var(--border, #e5e7eb)",
              borderRadius: "8px",
            }}
          >
            <div style={{ fontWeight: 600, fontSize: "14px", marginBottom: "8px" }}>Diff Summary:</div>
            <div style={{ display: "flex", gap: "20px", fontSize: "14px" }}>
              <div>Total requested: <strong>{planResult.total}</strong></div>
              <div style={{ color: "var(--success, #16a34a)" }}>
                {operation === "add" ? "To add" : "To remove"}: <strong>{operation === "add" ? planResult.toAdd : planResult.toRemove}</strong>
              </div>
              <div style={{ color: "var(--text-muted, #6b7280)" }}>
                To skip: <strong>{planResult.toSkip}</strong>
              </div>
            </div>
          </div>

          <div style={{ fontSize: "14px", fontWeight: 600 }}>Planned Changes:</div>
          <ul style={{ margin: 0, paddingLeft: "20px", fontSize: "13px" }} data-testid="bulk-diff-list">
            {planResult.diff.length === 0 ? (
              <li>No changes needed (all items skipped).</li>
            ) : (
              planResult.diff.map((item, idx) => <li key={idx}>{formatDiffLine(item)}</li>)
            )}
          </ul>

          <div style={{ display: "flex", justifyContent: "space-between", marginTop: "12px" }}>
            <button
              type="button"
              style={secondaryButtonStyle}
              onClick={() => setStep(1)}
              data-testid="btn-bulk-back"
            >
              Back
            </button>
            <button
              type="button"
              style={{ ...primaryButtonStyle, background: "var(--success, #16a34a)" }}
              disabled={loading}
              onClick={handleApply}
              data-testid="btn-bulk-confirm"
            >
              {loading ? "Applying..." : "Confirm & Apply"}
            </button>
          </div>
        </div>
      )}

      {/* Step 3: Results */}
      {step === 3 && execResult && (
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }} data-testid="bulk-step-3">
          <div style={{ fontWeight: 600, fontSize: "15px" }}>Per-Row Results:</div>
          <div
            style={{
              maxHeight: "300px",
              overflowY: "auto",
              border: "1px solid var(--border)",
              borderRadius: "6px",
            }}
          >
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
              <thead>
                <tr style={{ background: "var(--surface)", borderBottom: "1px solid var(--border)" }}>
                  <th style={{ padding: "8px 12px", textAlign: "left" }}>User</th>
                  <th style={{ padding: "8px 12px", textAlign: "left" }}>Status</th>
                  <th style={{ padding: "8px 12px", textAlign: "left" }}>Detail</th>
                </tr>
              </thead>
              <tbody>
                {execResult.results.map((row, idx) => {
                  const match = lookupUser(row.user);
                  return (
                    <tr
                      key={idx}
                      style={{ borderBottom: "1px solid var(--border)" }}
                      data-testid={`row-result-${row.user}`}
                    >
                      <td style={{ padding: "8px 12px" }}>
                        {match ? (
                          <div>
                            <div style={{ fontWeight: 600 }}>{match.displayName || match.userPrincipalName}</div>
                            {match.displayName && (
                              <div style={{ fontFamily: "monospace", fontSize: "12px", color: "var(--text-muted, #6b7280)" }}>
                                {match.userPrincipalName}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span style={{ fontFamily: "monospace" }}>{row.user}</span>
                        )}
                      </td>
                      <td style={{ padding: "8px 12px", fontWeight: 600, textTransform: "capitalize" }}>
                        <span
                          style={{
                            color:
                              row.status === "added" || row.status === "removed"
                                ? "var(--success, #16a34a)"
                                : row.status === "skipped"
                                ? "var(--text-muted, #6b7280)"
                                : "var(--danger, #dc2626)",
                          }}
                        >
                          {row.status}
                        </span>
                      </td>
                      <td style={{ padding: "8px 12px", color: "var(--text-muted)" }}>
                        {row.error || row.reason || "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "10px" }}>
            <button
              type="button"
              style={primaryButtonStyle}
              onClick={onDone}
              data-testid="btn-bulk-done"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
