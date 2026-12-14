"use client";

import React, { useEffect, useState, type CSSProperties, type ReactElement } from "react";
import {
  CLIENT_STATUS_LABELS,
  CLIENT_TENANT_ROLE_LABELS,
  type ClientDetailView,
  type ClientStatus,
} from "@m365-assess/contracts/clients";
import { setCurrentClientId } from "../../lib/client-preference";
import { deleteClient, fetchClients } from "../../lib/clientsApi";
import { setCurrentTenantId } from "../../lib/tenant-preference";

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
  flexWrap: "wrap",
  gap: "12px",
  borderBottom: "1px solid var(--border)",
  paddingBottom: "16px",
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

const filterBarStyle: CSSProperties = {
  display: "flex",
  gap: "12px",
  flexWrap: "wrap",
  alignItems: "center",
};

const inputStyle: CSSProperties = {
  padding: "8px 12px",
  borderRadius: "6px",
  border: "1px solid var(--border)",
  background: "var(--bg-elev)",
  color: "var(--text)",
  fontSize: "14px",
};

const tableWrapperStyle: CSSProperties = {
  overflowX: "auto",
  background: "var(--bg-elev)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius, 10px)",
  boxShadow: "var(--shadow-card)",
};

const thStyle: CSSProperties = {
  padding: "12px 16px",
  borderBottom: "1px solid var(--border)",
  background: "var(--surface)",
  color: "var(--text-soft)",
  fontWeight: 600,
  fontSize: "12px",
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  textAlign: "left",
};

const tdStyle: CSSProperties = {
  padding: "14px 16px",
  borderBottom: "1px solid var(--border)",
  verticalAlign: "top",
  fontSize: "14px",
};

const badgeStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "4px",
  padding: "2px 8px",
  borderRadius: "999px",
  fontSize: "11px",
  fontWeight: 600,
  background: "var(--surface)",
  border: "1px solid var(--border)",
  color: "var(--text-soft)",
};

const cuiBadgeStyle: CSSProperties = {
  ...badgeStyle,
  background: "var(--accent-soft)",
  borderColor: "var(--accent-border, var(--accent))",
  color: "var(--accent-text, var(--accent))",
};

export default function ClientsPage(): ReactElement {
  const [clients, setClients] = useState<ClientDetailView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<ClientStatus | "">("");

  const loadClients = async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchClients({
        status: statusFilter || undefined,
        search: search.trim() || undefined,
      });
      setClients(data.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadClients();
  }, [statusFilter]);

  const handleSelectClient = (client: ClientDetailView): void => {
    setCurrentClientId(client.id);
    const primary = client.tenants.find((t) => t.isPrimary)?.tenantId ?? client.tenants[0]?.tenantId ?? null;
    setCurrentTenantId(primary);
    window.location.href = `/clients/${encodeURIComponent(client.id)}`;
  };

  const handleDelete = async (client: ClientDetailView): Promise<void> => {
    if (!confirm(`Archive and remove client "${client.displayName}"? Linked M365 tenants will be released.`)) {
      return;
    }
    try {
      await deleteClient(client.id);
      await loadClients();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div style={pageStyle} data-testid="clients-page">
      <div style={headerStyle}>
        <div>
          <h1 style={{ fontSize: "24px", fontWeight: 700, margin: 0 }}>Clients</h1>
          <p style={{ margin: "4px 0 0", color: "var(--text-soft)", fontSize: "14px" }}>
            Manage MSP client profiles, multi-tenant M365 enclaves (e.g., Commercial + GCC High), sites, agents, and compliance scope.
          </p>
        </div>
        <div style={{ display: "flex", gap: "10px" }}>
          <a href="/tenants" style={{ ...inputStyle, textDecoration: "none", fontWeight: 600 }}>
            Raw M365 Tenants
          </a>
          <a href="/clients/new" style={primaryButtonStyle} data-testid="add-client-btn">
            + Add Client
          </a>
        </div>
      </div>

      <div style={filterBarStyle}>
        <input
          type="search"
          placeholder="Search client name, legal entity, or industry..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void loadClients();
          }}
          style={{ ...inputStyle, minWidth: "280px", flex: "1 1 280px", maxWidth: "420px" }}
        />
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as ClientStatus | "")}
          style={inputStyle}
          aria-label="Filter by client status"
        >
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="onboarding">Onboarding</option>
          <option value="paused">Paused</option>
          <option value="archived">Archived</option>
        </select>
        <button
          type="button"
          onClick={() => void loadClients()}
          style={{ ...inputStyle, cursor: "pointer", fontWeight: 600 }}
        >
          Search
        </button>
      </div>

      {error && (
        <div
          role="alert"
          style={{
            padding: "12px 16px",
            borderRadius: "8px",
            border: "1px solid var(--danger, #dc2626)",
            color: "var(--danger, #dc2626)",
            background: "var(--bg-elev)",
          }}
        >
          {error}
        </div>
      )}

      {loading ? (
        <div style={{ color: "var(--text-soft)", fontSize: "14px" }}>Loading clients...</div>
      ) : clients.length === 0 ? (
        <div
          style={{
            padding: "40px 24px",
            textAlign: "center",
            background: "var(--bg-elev)",
            border: "1px solid var(--border)",
            borderRadius: "10px",
          }}
        >
          <p style={{ margin: "0 0 12px", fontSize: "16px", fontWeight: 600 }}>No clients configured yet</p>
          <p style={{ margin: "0 0 20px", color: "var(--text-soft)", fontSize: "14px" }}>
            Create a client profile to assign 0, 1, or multiple M365 tenants, enrol posture agents, and track multi-surface compliance.
          </p>
          <a href="/clients/new" style={primaryButtonStyle}>
            + Create First Client
          </a>
        </div>
      ) : (
        <div style={tableWrapperStyle}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={thStyle}>Client</th>
                <th style={thStyle}>Linked M365 Tenants &amp; Enclaves</th>
                <th style={thStyle}>Devices &amp; Agents</th>
                <th style={thStyle}>Compliance</th>
                <th style={thStyle}>Status</th>
                <th style={thStyle}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {clients.map((client) => (
                <tr key={client.id} data-testid={`client-row-${client.id}`}>
                  <td style={tdStyle}>
                    <div style={{ fontWeight: 600, fontSize: "15px" }}>
                      <a
                        href={`/clients/${encodeURIComponent(client.id)}`}
                        style={{ color: "var(--text)", textDecoration: "none" }}
                      >
                        {client.displayName}
                      </a>
                    </div>
                    {client.legalName && (
                      <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>{client.legalName}</div>
                    )}
                    <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "6px" }}>
                      {client.serviceTier && <span style={badgeStyle}>{client.serviceTier}</span>}
                      {client.sites.length > 0 && (
                        <span style={badgeStyle}>
                          {client.sites.length} {client.sites.length === 1 ? "site" : "sites"}
                        </span>
                      )}
                      {client.tags.map((tag) => (
                        <span key={tag} style={badgeStyle}>
                          #{tag}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td style={tdStyle}>
                    {client.tenants.length === 0 ? (
                      <span style={{ color: "var(--text-soft)", fontSize: "13px" }}>No M365 tenant attached</span>
                    ) : (
                      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                        {client.tenants.map((t) => (
                          <div key={t.tenantId} style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                            <span style={{ fontWeight: 500 }}>
                              {t.label || t.displayName || t.defaultDomain || t.tenantId}
                            </span>
                            <span style={t.isCuiBoundary ? cuiBadgeStyle : badgeStyle}>
                              {CLIENT_TENANT_ROLE_LABELS[t.role] ?? t.role}
                              {t.isCuiBoundary ? " · CUI" : ""}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </td>
                  <td style={tdStyle}>
                    <div>{client.counts.deviceCount} devices</div>
                    <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>
                      {client.counts.activeAgentCount}/{client.counts.agentCount} active agents · {client.counts.rmmMapCount} RMM maps
                    </div>
                  </td>
                  <td style={tdStyle}>
                    <div>{client.counts.enrolledFrameworkCount} frameworks</div>
                    <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>
                      {client.counts.policyCount} policies · {client.counts.openPoamCount} open POA&amp;M · {client.counts.evidenceCount} evidence
                    </div>
                  </td>
                  <td style={tdStyle}>
                    <span style={badgeStyle}>{CLIENT_STATUS_LABELS[client.status] ?? client.status}</span>
                  </td>
                  <td style={tdStyle}>
                    <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                      <button
                        type="button"
                        onClick={() => handleSelectClient(client)}
                        style={{
                          padding: "5px 10px",
                          fontSize: "12px",
                          fontWeight: 600,
                          borderRadius: "6px",
                          border: "1px solid var(--accent)",
                          background: "var(--accent)",
                          color: "var(--on-accent)",
                          cursor: "pointer",
                        }}
                      >
                        Open Hub
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(client)}
                        style={{
                          padding: "5px 10px",
                          fontSize: "12px",
                          borderRadius: "6px",
                          border: "1px solid var(--border)",
                          background: "var(--surface)",
                          color: "var(--text-soft)",
                          cursor: "pointer",
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
