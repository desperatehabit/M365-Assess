"use client";

import React, { use, useEffect, useState, type CSSProperties, type ReactElement } from "react";
import {
  CLIENT_STATUSES,
  CLIENT_STATUS_LABELS,
  CLIENT_TENANT_ROLES,
  CLIENT_TENANT_ROLE_LABELS,
  type ClientDetailView,
  type ClientSite,
  type ClientStatus,
  type ClientTenantLink,
  type ClientTenantRole,
} from "@m365-assess/contracts/clients";
import type { AgentRecord, CreatedAgentEnrolmentToken } from "@m365-assess/contracts/fleet-devices";
import { TenantEnvironmentProfilePanel } from "../../../components/TenantEnvironmentProfilePanel";
import { setCurrentClientId } from "../../../lib/client-preference";
import {
  fetchClient,
  fetchClients,
  linkTenantToClient,
  resetClientFrameworkScope,
  saveClientFrameworkScope,
  unlinkTenantFromClient,
  updateClient,
  updateClientTenantLink,
} from "../../../lib/clientsApi";
import { createTenantAgentToken, fetchTenantAgents } from "../../../lib/fleetDevicesApi";
import { setCurrentTenantId } from "../../../lib/tenant-preference";

type ClientTab = "profile" | "tenants" | "environment" | "agents";

interface RawTenantOption {
  readonly id: string;
  readonly displayName: string | null;
  readonly defaultDomain: string | null;
  readonly environment: string;
}

const COMMON_FRAMEWORKS = [
  { id: "cis-controls-v8", label: "CIS Controls v8 (IG1/IG2)" },
  { id: "cmmc", label: "CMMC 2.0 Level 2 (NIST 800-171)" },
  { id: "cis-m365", label: "CIS Microsoft 365 Benchmark" },
  { id: "hipaa", label: "HIPAA Security Rule" },
  { id: "pci-dss", label: "PCI DSS v4" },
  { id: "soc2", label: "SOC 2 Type II" },
  { id: "iso-27001", label: "ISO 27001 / 27002" },
] as const;

const pageStyle: CSSProperties = {
  padding: "32px",
  maxWidth: "1260px",
  margin: "0 auto",
  fontFamily: "var(--font-sans, system-ui, sans-serif)",
  color: "var(--text)",
  display: "flex",
  flexDirection: "column",
  gap: "24px",
};

const cardStyle: CSSProperties = {
  background: "var(--bg-elev)",
  border: "1px solid var(--border)",
  borderRadius: "10px",
  padding: "22px",
  display: "flex",
  flexDirection: "column",
  gap: "16px",
  boxShadow: "var(--shadow-card)",
};

const gridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
  gap: "14px",
};

const labelStyle: CSSProperties = {
  display: "block",
  fontSize: "12px",
  fontWeight: 600,
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: "var(--text-soft)",
  marginBottom: "5px",
};

const inputStyle: CSSProperties = {
  width: "100%",
  padding: "8px 10px",
  borderRadius: "6px",
  border: "1px solid var(--border)",
  background: "var(--bg)",
  color: "var(--text)",
  fontSize: "14px",
  boxSizing: "border-box",
};

const primaryBtnStyle: CSSProperties = {
  padding: "8px 16px",
  background: "var(--accent)",
  color: "var(--on-accent)",
  border: "1px solid var(--accent)",
  borderRadius: "6px",
  fontSize: "13px",
  fontWeight: 600,
  cursor: "pointer",
  textDecoration: "none",
  display: "inline-flex",
  alignItems: "center",
  gap: "6px",
};

const secondaryBtnStyle: CSSProperties = {
  padding: "7px 12px",
  background: "var(--surface)",
  color: "var(--text)",
  border: "1px solid var(--border)",
  borderRadius: "6px",
  fontSize: "13px",
  fontWeight: 500,
  cursor: "pointer",
  textDecoration: "none",
  display: "inline-flex",
  alignItems: "center",
  gap: "6px",
};

const tabBtnStyle = (active: boolean): CSSProperties => ({
  padding: "10px 18px",
  background: "none",
  border: "none",
  borderBottom: active ? "2px solid var(--accent)" : "2px solid transparent",
  color: active ? "var(--accent-text, var(--accent))" : "var(--text-soft)",
  fontWeight: active ? 600 : 500,
  fontSize: "14px",
  cursor: "pointer",
});

export default function ClientDetailPage({
  params,
}: {
  params?: Promise<{ id?: string }> | { id?: string };
} = {}): ReactElement {
  const resolved =
    params && typeof (params as Promise<{ id?: string }>).then === "function"
      ? use(params as Promise<{ id?: string }>)
      : (params as { id?: string } | undefined);
  const clientId = resolved?.id ?? "";

  const [activeTab, setActiveTab] = useState<ClientTab>("profile");
  const [client, setClient] = useState<ClientDetailView | null>(null);
  const [unlinkedTenants, setUnlinkedTenants] = useState<RawTenantOption[]>([]);
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Editable profile state
  const [displayName, setDisplayName] = useState("");
  const [legalName, setLegalName] = useState("");
  const [status, setStatus] = useState<ClientStatus>("active");
  const [serviceTier, setServiceTier] = useState("");
  const [industry, setIndustry] = useState("");
  const [primaryContactName, setPrimaryContactName] = useState("");
  const [primaryContactEmail, setPrimaryContactEmail] = useState("");
  const [primaryContactPhone, setPrimaryContactPhone] = useState("");
  const [securityContactName, setSecurityContactName] = useState("");
  const [securityContactEmail, setSecurityContactEmail] = useState("");
  const [defaultPolicyApproverName, setDefaultPolicyApproverName] = useState("");
  const [defaultPolicyApproverTitle, setDefaultPolicyApproverTitle] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [notes, setNotes] = useState("");
  const [sites, setSites] = useState<ClientSite[]>([]);
  const [savingProfile, setSavingProfile] = useState(false);

  // Link existing tenant state
  const [attachTenantId, setAttachTenantId] = useState("");
  const [attachLabel, setAttachLabel] = useState("");
  const [attachRole, setAttachRole] = useState<ClientTenantRole>("commercial");
  const [attachCui, setAttachCui] = useState(false);

  // Framework scope editor state
  const [scopeFrameworkId, setScopeFrameworkId] = useState<string>("cmmc");
  const [scopeTenantIds, setScopeTenantIds] = useState<string[]>([]);
  const [scopeEnclaveOnly, setScopeEnclaveOnly] = useState(false);

  // Agent enrolment token state
  const [tokenLabel, setTokenLabel] = useState("Client Server / Endpoint Rollout");
  const [tokenEnclaveTenantId, setTokenEnclaveTenantId] = useState("");
  const [tokenSiteLabel, setTokenSiteLabel] = useState("");
  const [tokenMaxUses, setTokenMaxUses] = useState(25);
  const [createdToken, setCreatedToken] = useState<CreatedAgentEnrolmentToken | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const requested = new URLSearchParams(window.location.search).get("tab");
    if (requested === "profile" || requested === "tenants" || requested === "environment" || requested === "agents") {
      setActiveTab(requested);
    }
  }, []);

  const hydrateForm = (data: ClientDetailView): void => {
    setDisplayName(data.displayName);
    setLegalName(data.legalName ?? "");
    setStatus(data.status);
    setServiceTier(data.serviceTier ?? "");
    setIndustry(data.industry ?? "");
    setPrimaryContactName(data.primaryContactName ?? "");
    setPrimaryContactEmail(data.primaryContactEmail ?? "");
    setPrimaryContactPhone(data.primaryContactPhone ?? "");
    setSecurityContactName(data.securityContactName ?? "");
    setSecurityContactEmail(data.securityContactEmail ?? "");
    setDefaultPolicyApproverName(data.defaultPolicyApproverName ?? "");
    setDefaultPolicyApproverTitle(data.defaultPolicyApproverTitle ?? "");
    setTagsText(data.tags.join(", "));
    setNotes(data.notes ?? "");
    setSites([...data.sites]);
  };

  const loadAll = async (): Promise<void> => {
    if (!clientId) return;
    setLoading(true);
    setError(null);
    try {
      const [detail, tenantsRes, clientsData, agentList] = await Promise.all([
        fetchClient(clientId),
        fetch("/v1/tenants?limit=200")
          .then((r) => (r.ok ? r.json() : { items: [] }))
          .catch(() => ({ items: [] })),
        fetchClients().catch(() => ({ items: [] })),
        fetchTenantAgents(clientId).catch(() => []),
      ]);
      setClient(detail);
      hydrateForm(detail);
      setAgents(agentList);

      const linkedEverywhere = new Set(clientsData.items.flatMap((c) => c.tenants.map((t) => t.tenantId)));
      const available = ((tenantsRes as { items?: RawTenantOption[] }).items ?? []).filter(
        (t) => !linkedEverywhere.has(t.id),
      );
      setUnlinkedTenants(available);
      if (!attachTenantId && available.length > 0) {
        setAttachTenantId(available[0]!.id);
      }

      const existingScope = detail.frameworkScopes.find((s) => s.frameworkId === scopeFrameworkId);
      setScopeTenantIds(existingScope ? [...existingScope.tenantIds] : []);
      setScopeEnclaveOnly(existingScope?.enclaveOnly ?? false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [clientId]);

  useEffect(() => {
    if (!client) return;
    const existingScope = client.frameworkScopes.find((s) => s.frameworkId === scopeFrameworkId);
    setScopeTenantIds(existingScope ? [...existingScope.tenantIds] : []);
    setScopeEnclaveOnly(existingScope?.enclaveOnly ?? false);
  }, [scopeFrameworkId, client]);

  const handleSetActiveClient = (): void => {
    if (!client) return;
    setCurrentClientId(client.id);
    const primary = client.tenants.find((t) => t.isPrimary)?.tenantId ?? client.tenants[0]?.tenantId ?? null;
    setCurrentTenantId(primary);
    setNotice(`"${client.displayName}" is now your active Client in the top bar.`);
  };

  const handleSaveProfile = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!client) return;
    setSavingProfile(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await updateClient(client.id, {
        displayName: displayName.trim(),
        legalName: legalName.trim() || null,
        status,
        serviceTier: serviceTier.trim() || null,
        industry: industry.trim() || null,
        primaryContactName: primaryContactName.trim() || null,
        primaryContactEmail: primaryContactEmail.trim() || null,
        primaryContactPhone: primaryContactPhone.trim() || null,
        securityContactName: securityContactName.trim() || null,
        securityContactEmail: securityContactEmail.trim() || null,
        defaultPolicyApproverName: defaultPolicyApproverName.trim() || null,
        defaultPolicyApproverTitle: defaultPolicyApproverTitle.trim() || null,
        sites: sites.filter((s) => s.name.trim().length > 0),
        tags: tagsText
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        notes,
      });
      setClient(updated);
      hydrateForm(updated);
      setNotice("Client profile saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAttachTenant = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!client || !attachTenantId) return;
    setError(null);
    setNotice(null);
    try {
      await linkTenantToClient(client.id, {
        tenantId: attachTenantId,
        label: attachLabel.trim(),
        role: attachRole,
        inComplianceScope: true,
        isCuiBoundary: attachCui,
      });
      setAttachLabel("");
      setAttachTenantId("");
      setNotice("M365 tenant attached to client.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePatchLink = async (
    link: ClientTenantLink,
    patch: { role?: ClientTenantRole; isPrimary?: boolean; inComplianceScope?: boolean; isCuiBoundary?: boolean },
  ): Promise<void> => {
    if (!client) return;
    setError(null);
    try {
      await updateClientTenantLink(client.id, link.tenantId, patch);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUnlinkTenant = async (tenantId: string): Promise<void> => {
    if (!client) return;
    if (!confirm("Unlink this M365 tenant from the client? The tenant itself is not deleted.")) return;
    setError(null);
    try {
      await unlinkTenantFromClient(client.id, tenantId);
      setNotice("Tenant unlinked.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveFrameworkScope = async (): Promise<void> => {
    if (!client) return;
    setError(null);
    setNotice(null);
    try {
      await saveClientFrameworkScope(client.id, scopeFrameworkId, {
        tenantIds: scopeTenantIds,
        enclaveOnly: scopeEnclaveOnly,
      });
      setNotice(`Saved M365 tenant scope for ${scopeFrameworkId}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleResetFrameworkScope = async (): Promise<void> => {
    if (!client) return;
    setError(null);
    try {
      await resetClientFrameworkScope(client.id, scopeFrameworkId);
      setNotice(`Reset ${scopeFrameworkId} scope back to default.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateToken = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!client || !tokenLabel.trim()) return;
    setError(null);
    setNotice(null);
    try {
      const created = await createTenantAgentToken(client.id, {
        label: tokenLabel.trim(),
        enclaveTenantId: tokenEnclaveTenantId || null,
        siteLabel: tokenSiteLabel || null,
        maxUses: tokenMaxUses,
        expiresInHours: 168,
      });
      setCreatedToken(created);
      setNotice("Agent enrolment token generated. Copy it now—it will not be shown again.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (loading && !client) {
    return <div style={pageStyle}>Loading client profile...</div>;
  }

  if (!client) {
    return (
      <div style={pageStyle}>
        <a href="/clients" style={{ color: "var(--text-soft)", textDecoration: "none" }}>
          ← Back to Clients
        </a>
        <div role="alert" style={{ color: "var(--danger, #dc2626)" }}>
          {error ?? "Client not found."}
        </div>
      </div>
    );
  }

  return (
    <div style={pageStyle} data-testid="client-detail-page">
      <div style={{ fontSize: "13px", color: "var(--text-soft)" }}>
        <a href="/clients" style={{ color: "var(--text-soft)", textDecoration: "none" }}>
          Clients
        </a>{" "}
        / <strong style={{ color: "var(--text)" }}>{client.displayName}</strong>
      </div>

      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          flexWrap: "wrap",
          gap: "12px",
          borderBottom: "1px solid var(--border)",
          paddingBottom: "18px",
        }}
      >
        <div>
          <h1 style={{ fontSize: "26px", fontWeight: 700, margin: "0 0 6px" }}>{client.displayName}</h1>
          <div style={{ fontSize: "13px", color: "var(--text-soft)", display: "flex", gap: "12px", flexWrap: "wrap" }}>
            <span>ID: <code>{client.id}</code></span>
            <span>Status: <strong>{CLIENT_STATUS_LABELS[client.status]}</strong></span>
            {client.serviceTier && <span>Tier: <strong>{client.serviceTier}</strong></span>}
            <span>{client.counts.tenantCount} M365 tenant{client.counts.tenantCount === 1 ? "" : "s"}</span>
            <span>{client.counts.deviceCount} devices · {client.counts.activeAgentCount} active agents</span>
          </div>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <button type="button" onClick={handleSetActiveClient} style={primaryBtnStyle}>
            Set as Active Client
          </button>
          <a href={`/frameworks?clientId=${encodeURIComponent(client.id)}`} style={secondaryBtnStyle}>
            Frameworks ({client.counts.enrolledFrameworkCount})
          </a>
          <a href={`/ssp?clientId=${encodeURIComponent(client.id)}`} style={secondaryBtnStyle}>
            CMMC SSP
          </a>
          <a href={`/policies?clientId=${encodeURIComponent(client.id)}`} style={secondaryBtnStyle}>
            Policies ({client.counts.policyCount})
          </a>
          <a href={`/poam?clientId=${encodeURIComponent(client.id)}`} style={secondaryBtnStyle}>
            POA&amp;M ({client.counts.openPoamCount})
          </a>
          <a href={`/evidence?clientId=${encodeURIComponent(client.id)}`} style={secondaryBtnStyle}>
            Evidence ({client.counts.evidenceCount})
          </a>
        </div>
      </div>

      {error && (
        <div role="alert" style={{ padding: "12px 16px", borderRadius: "8px", border: "1px solid var(--danger, #dc2626)", color: "var(--danger, #dc2626)" }}>
          {error}
        </div>
      )}
      {notice && (
        <div style={{ padding: "12px 16px", borderRadius: "8px", border: "1px solid var(--accent)", background: "var(--accent-soft)", color: "var(--accent-text, var(--text))" }}>
          {notice}
        </div>
      )}

      <div style={{ display: "flex", gap: "6px", borderBottom: "1px solid var(--border)", flexWrap: "wrap" }} role="tablist">
        <button type="button" role="tab" aria-selected={activeTab === "profile"} style={tabBtnStyle(activeTab === "profile")} onClick={() => setActiveTab("profile")}>
          Profile &amp; Sites
        </button>
        <button type="button" role="tab" aria-selected={activeTab === "tenants"} style={tabBtnStyle(activeTab === "tenants")} onClick={() => setActiveTab("tenants")}>
          M365 Tenants &amp; Enclaves ({client.tenants.length})
        </button>
        <button type="button" role="tab" aria-selected={activeTab === "environment"} style={tabBtnStyle(activeTab === "environment")} onClick={() => setActiveTab("environment")}>
          Environment Profile
        </button>
        <button type="button" role="tab" aria-selected={activeTab === "agents"} style={tabBtnStyle(activeTab === "agents")} onClick={() => setActiveTab("agents")}>
          Agents, RMM &amp; Network ({client.counts.agentCount})
        </button>
      </div>

      {activeTab === "profile" && (
        <form onSubmit={(e) => void handleSaveProfile(e)} style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
          <section style={cardStyle}>
            <h2 style={{ margin: 0, fontSize: "16px" }}>Organization Details</h2>
            <div style={gridStyle}>
              <div>
                <label style={labelStyle}>Client Name *</label>
                <input required value={displayName} onChange={(e) => setDisplayName(e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Legal Entity Name</label>
                <input value={legalName} onChange={(e) => setLegalName(e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Status</label>
                <select value={status} onChange={(e) => setStatus(e.target.value as ClientStatus)} style={inputStyle}>
                  {CLIENT_STATUSES.map((s) => (
                    <option key={s} value={s}>{CLIENT_STATUS_LABELS[s]}</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={labelStyle}>Service Tier</label>
                <input value={serviceTier} onChange={(e) => setServiceTier(e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Industry</label>
                <input value={industry} onChange={(e) => setIndustry(e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Tags (comma-separated)</label>
                <input value={tagsText} onChange={(e) => setTagsText(e.target.value)} style={inputStyle} />
              </div>
            </div>
          </section>

          <section style={cardStyle}>
            <h2 style={{ margin: 0, fontSize: "16px" }}>Contacts &amp; Policy Approver Defaults</h2>
            <div style={gridStyle}>
              <div>
                <label style={labelStyle}>Primary Contact</label>
                <input value={primaryContactName} onChange={(e) => setPrimaryContactName(e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Primary Email</label>
                <input type="email" value={primaryContactEmail} onChange={(e) => setPrimaryContactEmail(e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Primary Phone</label>
                <input value={primaryContactPhone} onChange={(e) => setPrimaryContactPhone(e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Security / CMMC Contact</label>
                <input value={securityContactName} onChange={(e) => setSecurityContactName(e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Security Email</label>
                <input type="email" value={securityContactEmail} onChange={(e) => setSecurityContactEmail(e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Default Policy Approver</label>
                <input value={defaultPolicyApproverName} onChange={(e) => setDefaultPolicyApproverName(e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Approver Title</label>
                <input value={defaultPolicyApproverTitle} onChange={(e) => setDefaultPolicyApproverTitle(e.target.value)} style={inputStyle} />
              </div>
            </div>
          </section>

          <section style={cardStyle}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 style={{ margin: 0, fontSize: "16px" }}>Physical Sites &amp; Offices</h2>
              <button
                type="button"
                onClick={() =>
                  setSites((prev) => [
                    ...prev,
                    { id: `site-${Date.now()}`, name: "", address: "", cityState: "", isPrimary: prev.length === 0, notes: "" },
                  ])
                }
                style={secondaryBtnStyle}
              >
                + Add Site
              </button>
            </div>
            {sites.length === 0 ? (
              <p style={{ margin: 0, fontSize: "13px", color: "var(--text-soft)" }}>No physical sites recorded yet.</p>
            ) : (
              sites.map((site, idx) => (
                <div key={site.id} style={{ ...gridStyle, padding: "12px", borderRadius: "8px", background: "var(--surface)", alignItems: "end" }}>
                  <div>
                    <label style={labelStyle}>Site Name</label>
                    <input
                      value={site.name}
                      onChange={(e) => setSites((prev) => prev.map((s, i) => (i === idx ? { ...s, name: e.target.value } : s)))}
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>City / State</label>
                    <input
                      value={site.cityState ?? ""}
                      onChange={(e) => setSites((prev) => prev.map((s, i) => (i === idx ? { ...s, cityState: e.target.value } : s)))}
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>Address</label>
                    <input
                      value={site.address ?? ""}
                      onChange={(e) => setSites((prev) => prev.map((s, i) => (i === idx ? { ...s, address: e.target.value } : s)))}
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <button
                      type="button"
                      onClick={() => setSites((prev) => prev.filter((_, i) => i !== idx))}
                      style={secondaryBtnStyle}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))
            )}
            <div>
              <label style={labelStyle}>Notes</label>
              <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} style={inputStyle} />
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button type="submit" disabled={savingProfile} style={primaryBtnStyle}>
                {savingProfile ? "Saving..." : "Save Profile"}
              </button>
            </div>
          </section>
        </form>
      )}

      {activeTab === "tenants" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
          <section style={cardStyle}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
              <div>
                <h2 style={{ margin: 0, fontSize: "16px" }}>Linked M365 Tenants &amp; Enclaves</h2>
                <p style={{ margin: "4px 0 0", fontSize: "13px", color: "var(--text-soft)" }}>
                  Attach 0, 1, or multiple M365 tenants (e.g. Commercial Corporate + GCC High CUI Enclave). Mark CUI boundary tenants so CMMC L2 automatically scopes to the enclave.
                </p>
              </div>
              <a
                href={`/tenants/new?clientId=${encodeURIComponent(client.id)}`}
                style={primaryBtnStyle}
                data-testid="onboard-tenant-into-client"
              >
                + Onboard New M365 Tenant
              </a>
            </div>

            {client.tenants.length === 0 ? (
              <p style={{ margin: 0, fontSize: "14px", color: "var(--text-soft)" }}>
                No M365 tenants attached yet. This client can still track on-prem servers, agents, firewalls, policies, and frameworks.
              </p>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "14px" }}>
                  <thead>
                    <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)", color: "var(--text-soft)", fontSize: "12px", textTransform: "uppercase" }}>
                      <th style={{ padding: "8px 10px" }}>Tenant / Label</th>
                      <th style={{ padding: "8px 10px" }}>Role / Enclave</th>
                      <th style={{ padding: "8px 10px" }}>Scope Flags</th>
                      <th style={{ padding: "8px 10px" }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {client.tenants.map((link) => (
                      <tr key={link.tenantId} style={{ borderBottom: "1px solid var(--border)" }} data-testid={`linked-tenant-${link.tenantId}`}>
                        <td style={{ padding: "12px 10px" }}>
                          <div style={{ fontWeight: 600 }}>
                            {link.label || link.displayName || link.defaultDomain || link.tenantId}
                            {link.isPrimary && (
                              <span style={{ marginLeft: "8px", fontSize: "11px", padding: "2px 6px", borderRadius: "999px", background: "var(--accent-soft)", color: "var(--accent-text, var(--accent))" }}>
                                Primary
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: "12px", color: "var(--text-soft)" }}>
                            {link.defaultDomain ?? link.tenantId} · {link.environment ?? "global"}
                          </div>
                        </td>
                        <td style={{ padding: "12px 10px" }}>
                          <select
                            value={link.role}
                            onChange={(e) => void handlePatchLink(link, { role: e.target.value as ClientTenantRole })}
                            style={{ ...inputStyle, width: "auto" }}
                          >
                            {CLIENT_TENANT_ROLES.map((r) => (
                              <option key={r} value={r}>{CLIENT_TENANT_ROLE_LABELS[r]}</option>
                            ))}
                          </select>
                        </td>
                        <td style={{ padding: "12px 10px" }}>
                          <div style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "13px" }}>
                            <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", cursor: "pointer" }}>
                              <input
                                type="checkbox"
                                checked={link.inComplianceScope}
                                onChange={(e) => void handlePatchLink(link, { inComplianceScope: e.target.checked })}
                              />
                              In Compliance Scope
                            </label>
                            <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", cursor: "pointer" }}>
                              <input
                                type="checkbox"
                                checked={link.isCuiBoundary}
                                onChange={(e) => void handlePatchLink(link, { isCuiBoundary: e.target.checked })}
                              />
                              CUI Assessment Boundary (CMMC)
                            </label>
                          </div>
                        </td>
                        <td style={{ padding: "12px 10px" }}>
                          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                            {!link.isPrimary && (
                              <button type="button" onClick={() => void handlePatchLink(link, { isPrimary: true })} style={secondaryBtnStyle}>
                                Make Primary
                              </button>
                            )}
                            <a href={`/tenants/${encodeURIComponent(link.tenantId)}`} style={secondaryBtnStyle}>
                              Credentials &amp; Access
                            </a>
                            <button type="button" onClick={() => void handleUnlinkTenant(link.tenantId)} style={secondaryBtnStyle}>
                              Unlink
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {unlinkedTenants.length > 0 && (
              <form
                onSubmit={(e) => void handleAttachTenant(e)}
                style={{
                  padding: "14px",
                  borderRadius: "8px",
                  background: "var(--surface)",
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                  gap: "12px",
                  alignItems: "end",
                }}
              >
                <div>
                  <label style={labelStyle}>Attach Existing Tenant</label>
                  <select value={attachTenantId} onChange={(e) => setAttachTenantId(e.target.value)} style={inputStyle}>
                    <option value="">Select unlinked tenant...</option>
                    {unlinkedTenants.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.displayName || t.defaultDomain || t.id} ({t.environment})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={labelStyle}>Display Label (Optional)</label>
                  <input value={attachLabel} onChange={(e) => setAttachLabel(e.target.value)} placeholder="e.g., GCC High Enclave" style={inputStyle} />
                </div>
                <div>
                  <label style={labelStyle}>Role</label>
                  <select value={attachRole} onChange={(e) => setAttachRole(e.target.value as ClientTenantRole)} style={inputStyle}>
                    {CLIENT_TENANT_ROLES.map((r) => (
                      <option key={r} value={r}>{CLIENT_TENANT_ROLE_LABELS[r]}</option>
                    ))}
                  </select>
                </div>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "13px", paddingBottom: "8px" }}>
                  <input type="checkbox" checked={attachCui} onChange={(e) => setAttachCui(e.target.checked)} />
                  CUI Boundary
                </label>
                <div>
                  <button type="submit" disabled={!attachTenantId} style={primaryBtnStyle}>
                    Attach Tenant
                  </button>
                </div>
              </form>
            )}
          </section>

          {client.tenants.length > 0 && (
            <section style={cardStyle}>
              <h2 style={{ margin: 0, fontSize: "16px" }}>Per-Framework M365 Tenant Scope</h2>
              <p style={{ margin: 0, fontSize: "13px", color: "var(--text-soft)" }}>
                By default, CMMC / NIST 800-171 automatically scopes to tenants marked <strong>CUI Boundary</strong> (if any), and other frameworks roll up all <strong>In Compliance Scope</strong> tenants (strictest-fails). Override any framework explicitly below:
              </p>
              <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "center" }}>
                <select
                  value={scopeFrameworkId}
                  onChange={(e) => setScopeFrameworkId(e.target.value)}
                  style={{ ...inputStyle, width: "auto", minWidth: "260px" }}
                >
                  {COMMON_FRAMEWORKS.map((fw) => (
                    <option key={fw.id} value={fw.id}>{fw.label}</option>
                  ))}
                </select>
                <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "13px" }}>
                  <input
                    type="checkbox"
                    checked={scopeEnclaveOnly}
                    onChange={(e) => setScopeEnclaveOnly(e.target.checked)}
                  />
                  CUI Boundary Enclave Tenants Only
                </label>
              </div>
              <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
                {client.tenants.map((t) => {
                  const checked = scopeTenantIds.includes(t.tenantId);
                  return (
                    <label
                      key={t.tenantId}
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "8px",
                        padding: "8px 12px",
                        borderRadius: "8px",
                        border: `1px solid ${checked ? "var(--accent)" : "var(--border)"}`,
                        background: checked ? "var(--accent-soft)" : "var(--surface)",
                        fontSize: "13px",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setScopeTenantIds((prev) =>
                            prev.includes(t.tenantId)
                              ? prev.filter((id) => id !== t.tenantId)
                              : [...prev, t.tenantId],
                          )
                        }
                      />
                      <span>
                        {t.label || t.displayName || t.defaultDomain || t.tenantId} ({CLIENT_TENANT_ROLE_LABELS[t.role]})
                      </span>
                    </label>
                  );
                })}
              </div>
              <div style={{ display: "flex", gap: "10px" }}>
                <button type="button" onClick={() => void handleSaveFrameworkScope()} style={primaryBtnStyle}>
                  Save Framework Scope
                </button>
                <button type="button" onClick={() => void handleResetFrameworkScope()} style={secondaryBtnStyle}>
                  Reset to Default
                </button>
              </div>
            </section>
          )}
        </div>
      )}

      {activeTab === "environment" && (
        <TenantEnvironmentProfilePanel tenantId={client.id} />
      )}

      {activeTab === "agents" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
          <section style={cardStyle}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
              <div>
                <h2 style={{ margin: 0, fontSize: "16px" }}>Quick Agent Enrolment Token (Client-Scoped)</h2>
                <p style={{ margin: "4px 0 0", fontSize: "13px", color: "var(--text-soft)" }}>
                  Generate a token to enrol Windows, Linux, or macOS posture agents directly into <strong>{client.displayName}</strong>—with optional Enclave/Tenant and Physical Site tags.
                </p>
              </div>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                <a href={`/devices/agents?clientId=${encodeURIComponent(client.id)}`} style={secondaryBtnStyle}>
                  Full Agents Console
                </a>
                <a href={`/devices/all?clientId=${encodeURIComponent(client.id)}`} style={secondaryBtnStyle}>
                  RMM &amp; Devices ({client.counts.deviceCount})
                </a>
                <a href={`/devices/network?clientId=${encodeURIComponent(client.id)}`} style={secondaryBtnStyle}>
                  Network &amp; Hypervisors
                </a>
              </div>
            </div>

            <form
              onSubmit={(e) => void handleCreateToken(e)}
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                gap: "12px",
                alignItems: "end",
                padding: "14px",
                borderRadius: "8px",
                background: "var(--surface)",
              }}
            >
              <div>
                <label style={labelStyle}>Token Label *</label>
                <input required value={tokenLabel} onChange={(e) => setTokenLabel(e.target.value)} style={inputStyle} />
              </div>
              <div>
                <label style={labelStyle}>Enclave / M365 Tenant Tag (Optional)</label>
                <select value={tokenEnclaveTenantId} onChange={(e) => setTokenEnclaveTenantId(e.target.value)} style={inputStyle}>
                  <option value="">Client-wide (no specific tenant)</option>
                  {client.tenants.map((t) => (
                    <option key={t.tenantId} value={t.tenantId}>
                      {t.label || t.displayName || t.tenantId} ({CLIENT_TENANT_ROLE_LABELS[t.role]})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label style={labelStyle}>Physical Site Tag (Optional)</label>
                <select value={tokenSiteLabel} onChange={(e) => setTokenSiteLabel(e.target.value)} style={inputStyle}>
                  <option value="">Any site</option>
                  {client.sites.map((s) => (
                    <option key={s.id} value={s.name}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={labelStyle}>Max Uses</label>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={tokenMaxUses}
                  onChange={(e) => setTokenMaxUses(Number(e.target.value) || 25)}
                  style={inputStyle}
                />
              </div>
              <div>
                <button type="submit" style={primaryBtnStyle}>
                  Generate Token
                </button>
              </div>
            </form>

            {createdToken && (
              <div style={{ padding: "14px", borderRadius: "8px", border: "1px solid var(--accent)", background: "var(--accent-soft)" }}>
                <div style={{ fontWeight: 600, marginBottom: "6px" }}>One-Time Enrolment Token (copy now):</div>
                <code style={{ display: "block", padding: "8px", background: "var(--bg)", borderRadius: "6px", wordBreak: "break-all", fontSize: "13px" }}>
                  m365-assess-agent enrol --server &lt;PORTAL_URL&gt; --token {createdToken.plaintextToken}
                </code>
              </div>
            )}
          </section>

          <section style={cardStyle}>
            <h2 style={{ margin: 0, fontSize: "16px" }}>Enrolled Posture Agents ({agents.length})</h2>
            {agents.length === 0 ? (
              <p style={{ margin: 0, fontSize: "13px", color: "var(--text-soft)" }}>
                No posture agents enrolled for this client yet.
              </p>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "14px" }}>
                  <thead>
                    <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border)", color: "var(--text-soft)", fontSize: "12px", textTransform: "uppercase" }}>
                      <th style={{ padding: "8px 10px" }}>Hostname</th>
                      <th style={{ padding: "8px 10px" }}>Platform / Version</th>
                      <th style={{ padding: "8px 10px" }}>Enclave / Site Tag</th>
                      <th style={{ padding: "8px 10px" }}>State</th>
                      <th style={{ padding: "8px 10px" }}>Last Check-In</th>
                    </tr>
                  </thead>
                  <tbody>
                    {agents.map((a) => {
                      const enclaveLink = a.enclaveTenantId
                        ? client.tenants.find((t) => t.tenantId === a.enclaveTenantId)
                        : null;
                      return (
                        <tr key={a.id} style={{ borderBottom: "1px solid var(--border)" }}>
                          <td style={{ padding: "10px", fontWeight: 600 }}>{a.hostname}</td>
                          <td style={{ padding: "10px" }}>
                            {a.platform} · v{a.version}
                          </td>
                          <td style={{ padding: "10px", fontSize: "13px", color: "var(--text-soft)" }}>
                            {[
                              enclaveLink ? enclaveLink.label || enclaveLink.displayName || enclaveLink.tenantId : a.enclaveTenantId,
                              a.siteLabel,
                            ]
                              .filter(Boolean)
                              .join(" · ") || "Client-wide"}
                          </td>
                          <td style={{ padding: "10px" }}>{a.state}</td>
                          <td style={{ padding: "10px", fontSize: "13px", color: "var(--text-soft)" }}>
                            {a.lastCheckInAt ?? "Never"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
