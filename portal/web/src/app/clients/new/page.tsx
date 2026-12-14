"use client";

import React, { useEffect, useState, type CSSProperties, type ReactElement } from "react";
import {
  CLIENT_STATUSES,
  CLIENT_STATUS_LABELS,
  CLIENT_TENANT_ROLES,
  CLIENT_TENANT_ROLE_LABELS,
  type ClientSite,
  type ClientStatus,
  type ClientTenantRole,
} from "@m365-assess/contracts/clients";
import { setCurrentClientId } from "../../../lib/client-preference";
import { createClient, fetchClients } from "../../../lib/clientsApi";
import { setCurrentTenantId } from "../../../lib/tenant-preference";

interface RawTenantOption {
  readonly id: string;
  readonly displayName: string | null;
  readonly defaultDomain: string | null;
  readonly environment: string;
}

interface PendingTenantLink {
  tenantId: string;
  label: string;
  role: ClientTenantRole;
  isPrimary: boolean;
  inComplianceScope: boolean;
  isCuiBoundary: boolean;
}

const pageStyle: CSSProperties = {
  padding: "32px",
  maxWidth: "960px",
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
  padding: "24px",
  display: "flex",
  flexDirection: "column",
  gap: "16px",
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
  marginBottom: "6px",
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

export default function NewClientPage(): ReactElement {
  const [displayName, setDisplayName] = useState("");
  const [legalName, setLegalName] = useState("");
  const [status, setStatus] = useState<ClientStatus>("onboarding");
  const [serviceTier, setServiceTier] = useState("Managed Compliance");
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
  const [sites, setSites] = useState<ClientSite[]>([
    { id: "hq", name: "Main Office / HQ", address: "", cityState: "", isPrimary: true, notes: "" },
  ]);

  const [availableTenants, setAvailableTenants] = useState<RawTenantOption[]>([]);
  const [selectedTenants, setSelectedTenants] = useState<PendingTenantLink[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [tenantsRes, clientsData] = await Promise.all([
          fetch("/v1/tenants?limit=200").then((r) => (r.ok ? r.json() : { items: [] })),
          fetchClients().catch(() => ({ items: [] })),
        ]);
        const alreadyLinked = new Set(clientsData.items.flatMap((c) => c.tenants.map((t) => t.tenantId)));
        const allTenants = ((tenantsRes as { items?: RawTenantOption[] }).items ?? []).filter(
          (t) => !alreadyLinked.has(t.id),
        );
        setAvailableTenants(allTenants);
      } catch {
        // Non-blocking
      }
    })();
  }, []);

  const toggleTenant = (t: RawTenantOption): void => {
    setSelectedTenants((prev) => {
      if (prev.some((x) => x.tenantId === t.id)) {
        return prev.filter((x) => x.tenantId !== t.id);
      }
      const isGov = (t.environment ?? "").toLowerCase().includes("gcc") || (t.environment ?? "").toLowerCase().includes("usgov");
      return [
        ...prev,
        {
          tenantId: t.id,
          label: t.displayName ?? t.defaultDomain ?? t.id,
          role: isGov ? "gcc-high" : prev.length === 0 ? "primary" : "commercial",
          isPrimary: prev.length === 0,
          inComplianceScope: true,
          isCuiBoundary: isGov,
        },
      ];
    });
  };

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!displayName.trim()) {
      setError("Client display name is required.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const cleanSites = sites
        .filter((s) => s.name.trim().length > 0)
        .map((s) => ({ ...s, name: s.name.trim() }));
      const tags = tagsText
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);

      const created = await createClient({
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
        sites: cleanSites,
        tags,
        notes,
        initialTenants: selectedTenants,
      });

      setCurrentClientId(created.id);
      const primaryTenant = created.tenants.find((t) => t.isPrimary)?.tenantId ?? created.tenants[0]?.tenantId ?? null;
      setCurrentTenantId(primaryTenant);
      window.location.href = `/clients/${encodeURIComponent(created.id)}`;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  return (
    <div style={pageStyle} data-testid="new-client-page">
      <div>
        <a href="/clients" style={{ color: "var(--text-soft)", fontSize: "14px", textDecoration: "none" }}>
          ← Back to Clients
        </a>
        <h1 style={{ fontSize: "24px", fontWeight: 700, margin: "8px 0 4px" }}>Create MSP Client</h1>
        <p style={{ margin: 0, color: "var(--text-soft)", fontSize: "14px" }}>
          Set up a client profile first—even with zero M365 tenants. You can attach 0, 1, or multiple M365 tenants (e.g. Commercial + GCC High), enrol agents, and map RMM/network gear inside the client hub.
        </p>
      </div>

      {error && (
        <div role="alert" style={{ padding: "12px 16px", borderRadius: "8px", border: "1px solid var(--danger, #dc2626)", color: "var(--danger, #dc2626)" }}>
          {error}
        </div>
      )}

      <form onSubmit={(e) => void handleSubmit(e)} style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
        <section style={cardStyle}>
          <h2 style={{ margin: 0, fontSize: "16px" }}>1. Organization &amp; Profile</h2>
          <div style={gridStyle}>
            <div>
              <label htmlFor="client-display-name" style={labelStyle}>Client Name *</label>
              <input
                id="client-display-name"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g., Acme Defense Corp"
                style={inputStyle}
              />
            </div>
            <div>
              <label htmlFor="client-legal-name" style={labelStyle}>Legal Entity Name (for Policies &amp; SSP)</label>
              <input
                id="client-legal-name"
                value={legalName}
                onChange={(e) => setLegalName(e.target.value)}
                placeholder="e.g., Acme Defense Corporation LLC"
                style={inputStyle}
              />
            </div>
            <div>
              <label htmlFor="client-status" style={labelStyle}>Status</label>
              <select
                id="client-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as ClientStatus)}
                style={inputStyle}
              >
                {CLIENT_STATUSES.map((s) => (
                  <option key={s} value={s}>{CLIENT_STATUS_LABELS[s]}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="client-tier" style={labelStyle}>Service Tier</label>
              <input
                id="client-tier"
                value={serviceTier}
                onChange={(e) => setServiceTier(e.target.value)}
                placeholder="e.g., CMMC L2 Managed / CIS IG2"
                style={inputStyle}
              />
            </div>
            <div>
              <label htmlFor="client-industry" style={labelStyle}>Industry</label>
              <input
                id="client-industry"
                value={industry}
                onChange={(e) => setIndustry(e.target.value)}
                placeholder="e.g., Aerospace / Healthcare"
                style={inputStyle}
              />
            </div>
            <div>
              <label htmlFor="client-tags" style={labelStyle}>Tags (comma-separated)</label>
              <input
                id="client-tags"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="cmmc-l2, dib, multi-tenant"
                style={inputStyle}
              />
            </div>
          </div>
        </section>

        <section style={cardStyle}>
          <h2 style={{ margin: 0, fontSize: "16px" }}>2. Contacts &amp; Policy Approver Defaults</h2>
          <div style={gridStyle}>
            <div>
              <label style={labelStyle}>Primary Contact Name</label>
              <input value={primaryContactName} onChange={(e) => setPrimaryContactName(e.target.value)} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Primary Contact Email</label>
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
              <label style={labelStyle}>Security Contact Email</label>
              <input type="email" value={securityContactEmail} onChange={(e) => setSecurityContactEmail(e.target.value)} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Default Policy Approver</label>
              <input value={defaultPolicyApproverName} onChange={(e) => setDefaultPolicyApproverName(e.target.value)} placeholder="Approver Name" style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Approver Title</label>
              <input value={defaultPolicyApproverTitle} onChange={(e) => setDefaultPolicyApproverTitle(e.target.value)} placeholder="e.g., VP Operations / CISO" style={inputStyle} />
            </div>
          </div>
        </section>

        <section style={cardStyle}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h2 style={{ margin: 0, fontSize: "16px" }}>3. Physical Offices / Sites</h2>
            <button
              type="button"
              onClick={() =>
                setSites((prev) => [
                  ...prev,
                  { id: `site-${Date.now()}`, name: "", address: "", cityState: "", isPrimary: false, notes: "" },
                ])
              }
              style={{ ...inputStyle, width: "auto", cursor: "pointer", fontWeight: 600 }}
            >
              + Add Site
            </button>
          </div>
          {sites.map((site, idx) => (
            <div key={site.id} style={{ ...gridStyle, padding: "12px", borderRadius: "8px", background: "var(--surface)" }}>
              <div>
                <label style={labelStyle}>Site Name</label>
                <input
                  value={site.name}
                  onChange={(e) =>
                    setSites((prev) => prev.map((s, i) => (i === idx ? { ...s, name: e.target.value } : s)))
                  }
                  placeholder="e.g., HQ Plant"
                  style={inputStyle}
                />
              </div>
              <div>
                <label style={labelStyle}>City / State</label>
                <input
                  value={site.cityState ?? ""}
                  onChange={(e) =>
                    setSites((prev) => prev.map((s, i) => (i === idx ? { ...s, cityState: e.target.value } : s)))
                  }
                  placeholder="e.g., Huntsville, AL"
                  style={inputStyle}
                />
              </div>
              <div>
                <label style={labelStyle}>Street Address</label>
                <input
                  value={site.address ?? ""}
                  onChange={(e) =>
                    setSites((prev) => prev.map((s, i) => (i === idx ? { ...s, address: e.target.value } : s)))
                  }
                  style={inputStyle}
                />
              </div>
            </div>
          ))}
        </section>

        {availableTenants.length > 0 && (
          <section style={cardStyle}>
            <h2 style={{ margin: 0, fontSize: "16px" }}>4. Attach Existing Unlinked M365 Tenants (Optional)</h2>
            <p style={{ margin: 0, fontSize: "13px", color: "var(--text-soft)" }}>
              Select any already-onboarded M365 tenants to attach now, or leave blank and onboard/link tenants from the Client Hub later.
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              {availableTenants.map((t) => {
                const link = selectedTenants.find((x) => x.tenantId === t.id);
                return (
                  <div
                    key={t.id}
                    style={{
                      padding: "12px",
                      borderRadius: "8px",
                      border: `1px solid ${link ? "var(--accent)" : "var(--border)"}`,
                      background: "var(--surface)",
                      display: "flex",
                      flexWrap: "wrap",
                      gap: "12px",
                      alignItems: "center",
                    }}
                  >
                    <label style={{ display: "inline-flex", alignItems: "center", gap: "8px", fontWeight: 600, cursor: "pointer" }}>
                      <input type="checkbox" checked={Boolean(link)} onChange={() => toggleTenant(t)} />
                      <span>{t.displayName || t.defaultDomain || t.id}</span>
                    </label>
                    {link && (
                      <>
                        <select
                          value={link.role}
                          onChange={(e) =>
                            setSelectedTenants((prev) =>
                              prev.map((x) =>
                                x.tenantId === t.id ? { ...x, role: e.target.value as ClientTenantRole } : x,
                              ),
                            )
                          }
                          style={{ ...inputStyle, width: "auto" }}
                        >
                          {CLIENT_TENANT_ROLES.map((r) => (
                            <option key={r} value={r}>{CLIENT_TENANT_ROLE_LABELS[r]}</option>
                          ))}
                        </select>
                        <label style={{ display: "inline-flex", alignItems: "center", gap: "6px", fontSize: "13px" }}>
                          <input
                            type="checkbox"
                            checked={link.isCuiBoundary}
                            onChange={(e) =>
                              setSelectedTenants((prev) =>
                                prev.map((x) =>
                                  x.tenantId === t.id ? { ...x, isCuiBoundary: e.target.checked } : x,
                                ),
                              )
                            }
                          />
                          CUI Boundary
                        </label>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <section style={cardStyle}>
          <label htmlFor="client-notes" style={labelStyle}>Operational &amp; Scoping Notes</label>
          <textarea
            id="client-notes"
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Boundary notes, enclave separation details, MSP onboarding notes..."
            style={inputStyle}
          />
        </section>

        <div style={{ display: "flex", gap: "12px", justifyContent: "flex-end" }}>
          <a href="/clients" style={{ ...inputStyle, width: "auto", textDecoration: "none", fontWeight: 600 }}>
            Cancel
          </a>
          <button
            type="submit"
            disabled={saving}
            data-testid="create-client-submit"
            style={{
              padding: "10px 20px",
              borderRadius: "6px",
              border: "1px solid var(--accent)",
              background: "var(--accent)",
              color: "var(--on-accent)",
              fontWeight: 600,
              fontSize: "14px",
              cursor: saving ? "wait" : "pointer",
            }}
          >
            {saving ? "Creating Client..." : "Create Client"}
          </button>
        </div>
      </form>
    </div>
  );
}
