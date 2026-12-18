"use client";

import React, { useEffect, useState, type CSSProperties, type ReactElement } from "react";
import { TenantTable, type TenantItem } from "../../components/TenantTable";
import { ApiWriteError, readWriteResult } from "../../lib/apiWrite";

/** The first failing service's reason from a test-connection body (`{ success, services[] }`). */
function connectionFailureReason(err: unknown): string {
  if (err instanceof ApiWriteError) {
    const services = (err.body as { services?: Array<{ service?: string; error?: string | null; connected?: boolean }> } | undefined)
      ?.services;
    const failed = services?.find((s) => s.connected === false || (typeof s.error === "string" && s.error !== ""));
    if (failed) return `${failed.service ?? "service"}: ${failed.error ?? "not connected"}`;
  }
  return err instanceof Error ? err.message : String(err);
}

const pageStyle: CSSProperties = {
  padding: "32px",
  maxWidth: "1400px",
  margin: "0 auto",
  fontFamily: "var(--font-sans, system-ui, sans-serif)",
  color: "var(--text)",
  display: "flex",
  flexDirection: "column",
  gap: "24px",
};

const headerStyle: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  borderBottom: "1px solid var(--border)",
  paddingBottom: "16px",
};

const titleStyle: CSSProperties = {
  fontSize: "24px",
  fontWeight: 700,
  margin: 0,
  fontFamily: "var(--font-display, var(--font-sans))",
};

const primaryButtonStyle: CSSProperties = {
  padding: "10px 18px",
  background: "var(--accent)",
  color: "var(--on-accent)",
  border: "1px solid var(--accent)",
  borderRadius: "6px",
  fontWeight: 600,
  fontSize: "14px",
  textDecoration: "none",
  display: "inline-flex",
  alignItems: "center",
  gap: "8px",
};

export default function TenantsPage(): ReactElement {
  const [tenants, setTenants] = useState<TenantItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Outcome of the last row action (T-1003): failures are alerts, never silent.
  const [notice, setNotice] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  const fetchTenants = async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/v1/tenants");
      if (!res.ok) {
        throw new Error(`Failed to load tenants: ${res.statusText}`);
      }
      const data = await res.json();
      setTenants(data.items ?? data ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchTenants();
  }, []);

  const handleTestCredential = async (tenant: TenantItem): Promise<void> => {
    const label = tenant.displayName ?? tenant.id;
    try {
      await readWriteResult(
        await fetch(`/v1/tenants/${tenant.id}/test-connection`, { method: "POST" }),
        "Test connection failed",
      );
      setNotice({ kind: "success", text: `Connection to ${label} succeeded.` });
    } catch (err) {
      setNotice({ kind: "error", text: `Test connection failed for ${label}: ${connectionFailureReason(err)}` });
    }
    await fetchTenants();
  };

  const handleToggleExclude = async (tenant: TenantItem): Promise<void> => {
    try {
      const excluded = tenant.status !== "excluded";
      await readWriteResult(
        await fetch(`/v1/tenants/${tenant.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ excluded }),
        }),
        "Failed to update tenant status",
      );
      setNotice({ kind: "success", text: `${tenant.displayName ?? tenant.id} ${excluded ? "excluded" : "included"}.` });
      await fetchTenants();
    } catch (err) {
      setNotice({ kind: "error", text: `Failed to update tenant status: ${err instanceof Error ? err.message : String(err)}` });
    }
  };

  const handleRemove = async (tenant: TenantItem): Promise<void> => {
    if (!confirm(`Are you sure you want to remove tenant ${tenant.displayName ?? tenant.id}?`)) {
      return;
    }
    try {
      await readWriteResult(await fetch(`/v1/tenants/${tenant.id}`, { method: "DELETE" }), "Failed to delete tenant");
      setNotice({ kind: "success", text: `Tenant ${tenant.displayName ?? tenant.id} removed.` });
      await fetchTenants();
    } catch (err) {
      setNotice({ kind: "error", text: `Failed to delete tenant: ${err instanceof Error ? err.message : String(err)}` });
    }
  };

  return (
    <div style={pageStyle} data-testid="tenants-page">
      <div style={headerStyle}>
        <div>
          <h1 style={titleStyle}>Tenants</h1>
          <p style={{ margin: "4px 0 0", color: "var(--text-soft)", fontSize: "14px" }}>
            Manage registered Microsoft 365 tenants, credentials, and connectivity.
          </p>
        </div>
        <a href="/tenants/new" style={primaryButtonStyle} data-testid="add-tenant-btn">
          Add tenant
        </a>
      </div>

      {notice && (
        <div
          role={notice.kind === "error" ? "alert" : "status"}
          data-testid="tenants-notice"
          style={{
            padding: "10px 16px",
            borderRadius: "6px",
            fontSize: "13px",
            border: `1px solid ${notice.kind === "error" ? "var(--danger-border)" : "var(--border)"}`,
            background: notice.kind === "error" ? "var(--danger-soft)" : "var(--bg-elev)",
            color: notice.kind === "error" ? "var(--danger-text)" : "var(--text-soft)",
          }}
        >
          {notice.text}
        </div>
      )}

      <TenantTable
        tenants={tenants}
        loading={loading}
        error={error}
        onView={(t) => {
          window.location.href = `/tenants/${t.id}`;
        }}
        onTestCredential={handleTestCredential}
        onToggleExclude={handleToggleExclude}
        onRemove={handleRemove}
      />
    </div>
  );
}
