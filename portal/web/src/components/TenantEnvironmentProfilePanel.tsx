"use client";

import React, { useEffect, useState, type CSSProperties, type ReactElement } from "react";
import {
  ENDPOINT_MANAGEMENT_LABELS,
  ENDPOINT_MANAGEMENT_MODES,
  ENVIRONMENT_SURFACES,
  ENVIRONMENT_SURFACE_LABELS,
  FIREWALL_VENDORS,
  FIREWALL_VENDOR_LABELS,
  HYPERVISOR_VENDORS,
  HYPERVISOR_VENDOR_LABELS,
  NETWORK_WIRELESS_VENDORS,
  NETWORK_WIRELESS_VENDOR_LABELS,
  REGULATED_FLAGS,
  REGULATED_FLAG_LABELS,
  SERVER_OS_LABELS,
  SERVER_OS_MODES,
  defaultTenantEnvironmentProfile,
  type EndpointManagementMode,
  type EnvironmentSurface,
  type FirewallVendor,
  type HypervisorVendor,
  type NetworkWirelessVendor,
  type RegulatedFlag,
  type ServerOsMode,
  type TenantEnvironmentProfile,
} from "@m365-assess/contracts/environment-profile";

export interface TenantEnvironmentProfilePanelProps {
  readonly tenantId: string;
  readonly onSaved?: (profile: TenantEnvironmentProfile) => void;
}

const cardStyle: CSSProperties = {
  background: "var(--bg-elev)",
  border: "1px solid var(--border)",
  borderRadius: "var(--radius, 10px)",
  padding: "24px",
  display: "flex",
  flexDirection: "column",
  gap: "20px",
  boxShadow: "var(--shadow-card)",
};

const gridStyle: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
  gap: "16px",
};

const labelStyle: CSSProperties = {
  display: "block",
  fontSize: "12px",
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: "var(--text-soft)",
  marginBottom: "6px",
  fontWeight: 600,
};

const inputStyle: CSSProperties = {
  width: "100%",
  padding: "8px 10px",
  borderRadius: "6px",
  border: "1px solid var(--border)",
  background: "var(--bg)",
  color: "var(--text)",
  fontSize: "14px",
};

const chipStyle = (active: boolean): CSSProperties => ({
  display: "inline-flex",
  alignItems: "center",
  gap: "8px",
  padding: "7px 12px",
  borderRadius: "8px",
  border: `1px solid ${active ? "var(--accent)" : "var(--border)"}`,
  background: active ? "var(--accent-soft, rgba(37, 99, 235, 0.12))" : "var(--bg)",
  color: active ? "var(--accent-text, var(--accent))" : "var(--text)",
  fontSize: "13px",
  fontWeight: active ? 600 : 500,
  cursor: "pointer",
});

export function TenantEnvironmentProfilePanel({
  tenantId,
  onSaved,
}: TenantEnvironmentProfilePanelProps): ReactElement {
  const [profile, setProfile] = useState<TenantEnvironmentProfile>(() => defaultTenantEnvironmentProfile(tenantId));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setSavedNotice(null);
    void (async () => {
      try {
        const res = await fetch(`/v1/tenants/${encodeURIComponent(tenantId)}/environment-profile`);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} loading environment profile`);
        }
        const data = (await res.json()) as TenantEnvironmentProfile;
        if (active) setProfile(data);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [tenantId]);

  const toggleSurface = (surface: EnvironmentSurface): void => {
    setSavedNotice(null);
    setProfile((prev) => {
      const has = prev.surfaces.includes(surface);
      const next = has ? prev.surfaces.filter((s) => s !== surface) : [...prev.surfaces, surface];
      if (next.length === 0) return prev;
      let hasOnPremServers = prev.hasOnPremServers;
      let serverOs = prev.serverOs;
      let hypervisor = prev.hypervisor;
      if (surface === "server-windows" || surface === "server-linux") {
        const hasWin = next.includes("server-windows");
        const hasLnx = next.includes("server-linux");
        hasOnPremServers = hasWin || hasLnx;
        serverOs = hasWin && hasLnx ? "both" : hasWin ? "windows" : hasLnx ? "linux" : "none";
      }
      if (surface === "hypervisor") {
        hypervisor = next.includes("hypervisor") ? (prev.hypervisor === "none" ? "vmware" : prev.hypervisor) : "none";
      }
      return { ...prev, surfaces: next, hasOnPremServers, serverOs, hypervisor };
    });
  };

  const setServerOs = (serverOs: ServerOsMode): void => {
    setSavedNotice(null);
    setProfile((prev) => {
      const surfaces = new Set<EnvironmentSurface>(prev.surfaces);
      const hasOnPremServers = serverOs !== "none";
      if (serverOs === "windows" || serverOs === "both") surfaces.add("server-windows");
      else surfaces.delete("server-windows");
      if (serverOs === "linux" || serverOs === "both") surfaces.add("server-linux");
      else surfaces.delete("server-linux");
      return { ...prev, hasOnPremServers, serverOs, surfaces: Array.from(surfaces) };
    });
  };

  const setHypervisor = (hypervisor: HypervisorVendor): void => {
    setSavedNotice(null);
    setProfile((prev) => {
      const surfaces = new Set<EnvironmentSurface>(prev.surfaces);
      if (hypervisor === "none") surfaces.delete("hypervisor");
      else surfaces.add("hypervisor");
      return { ...prev, hypervisor, surfaces: Array.from(surfaces) };
    });
  };

  const toggleRegulatedFlag = (flag: RegulatedFlag): void => {
    setSavedNotice(null);
    setProfile((prev) => {
      const has = prev.regulatedFlags.includes(flag);
      return {
        ...prev,
        regulatedFlags: has ? prev.regulatedFlags.filter((f) => f !== flag) : [...prev.regulatedFlags, flag],
      };
    });
  };

  const handleSave = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      const res = await fetch(`/v1/tenants/${encodeURIComponent(tenantId)}/environment-profile`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          surfaces: profile.surfaces,
          endpointManagement: profile.endpointManagement,
          hasOnPremServers: profile.hasOnPremServers,
          serverOs: profile.serverOs,
          hypervisor: profile.hypervisor,
          firewallVendor: profile.firewallVendor,
          networkWirelessVendor: profile.networkWirelessVendor,
          officeCount: profile.officeCount,
          regulatedFlags: profile.regulatedFlags,
          notes: profile.notes,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message ?? `HTTP ${res.status} saving environment profile`);
      }
      const saved = (await res.json()) as TenantEnvironmentProfile;
      setProfile(saved);
      setSavedNotice("Environment profile saved. Compliance worksheets will now auto-scope controls and vendor playbooks.");
      onSaved?.(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div style={cardStyle} data-testid="env-profile-loading">
        <p style={{ margin: 0, color: "var(--text-soft)" }}>Loading client environment profile...</p>
      </div>
    );
  }

  return (
    <form style={cardStyle} onSubmit={handleSave} data-testid="env-profile-form">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "16px", flexWrap: "wrap" }}>
        <div>
          <h3 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Client Environment Profile</h3>
          <p style={{ margin: "4px 0 0", fontSize: "13px", color: "var(--text-soft)" }}>
            Define this client&apos;s active surfaces and vendor stack once so compliance worksheets automatically mark
            irrelevant controls Not Applicable and show vendor-specific remediation playbooks.
          </p>
        </div>
        {profile.updatedAt && (
          <span style={{ fontSize: "12px", color: "var(--text-soft)" }}>
            Last updated {new Date(profile.updatedAt).toLocaleString()}
          </span>
        )}
      </div>

      {profile.isDefault && (
        <div
          style={{
            padding: "10px 14px",
            borderRadius: "8px",
            background: "var(--warn-soft, rgba(217, 119, 6, 0.12))",
            border: "1px solid var(--warn, #d97706)",
            color: "var(--warn-text, var(--text))",
            fontSize: "13px",
          }}
          data-testid="env-profile-default-banner"
        >
          Using default MSP profile (M365, Intune-first Windows workstations, 1 office with SonicWall + UniFi). Confirm
          and save this client&apos;s actual stack.
        </div>
      )}

      {error && (
        <div
          role="alert"
          style={{
            padding: "10px 14px",
            borderRadius: "8px",
            background: "var(--danger-soft)",
            border: "1px solid var(--danger)",
            color: "var(--danger-text)",
            fontSize: "13px",
          }}
          data-testid="env-profile-error"
        >
          {error}
        </div>
      )}

      {savedNotice && (
        <div
          role="status"
          style={{
            padding: "10px 14px",
            borderRadius: "8px",
            background: "var(--success-soft)",
            border: "1px solid var(--success)",
            color: "var(--success-text)",
            fontSize: "13px",
          }}
          data-testid="env-profile-saved"
        >
          {savedNotice}
        </div>
      )}

      <div>
        <div style={labelStyle}>Active Compliance Surfaces</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
          {ENVIRONMENT_SURFACES.map((surface) => {
            const active = profile.surfaces.includes(surface);
            return (
              <label key={surface} style={chipStyle(active)}>
                <input
                  type="checkbox"
                  checked={active}
                  onChange={() => toggleSurface(surface)}
                  data-testid={`surface-${surface}`}
                />
                <span>{ENVIRONMENT_SURFACE_LABELS[surface]}</span>
              </label>
            );
          })}
        </div>
      </div>

      <div style={gridStyle}>
        <div>
          <label style={labelStyle} htmlFor="env-endpoint-mgmt">
            Endpoint Management
          </label>
          <select
            id="env-endpoint-mgmt"
            style={inputStyle}
            value={profile.endpointManagement}
            onChange={(e) => {
              setSavedNotice(null);
              setProfile((prev) => ({ ...prev, endpointManagement: e.target.value as EndpointManagementMode }));
            }}
          >
            {ENDPOINT_MANAGEMENT_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {ENDPOINT_MANAGEMENT_LABELS[mode]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label style={labelStyle} htmlFor="env-server-os">
            On-Premises Servers
          </label>
          <select
            id="env-server-os"
            style={inputStyle}
            value={profile.serverOs}
            onChange={(e) => setServerOs(e.target.value as ServerOsMode)}
          >
            {SERVER_OS_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {SERVER_OS_LABELS[mode]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label style={labelStyle} htmlFor="env-hypervisor">
            Hypervisor / Virtualization
          </label>
          <select
            id="env-hypervisor"
            style={inputStyle}
            value={profile.hypervisor}
            onChange={(e) => setHypervisor(e.target.value as HypervisorVendor)}
          >
            {HYPERVISOR_VENDORS.map((vendor) => (
              <option key={vendor} value={vendor}>
                {HYPERVISOR_VENDOR_LABELS[vendor]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label style={labelStyle} htmlFor="env-firewall">
            Firewall Vendor
          </label>
          <select
            id="env-firewall"
            style={inputStyle}
            value={profile.firewallVendor}
            onChange={(e) => {
              setSavedNotice(null);
              setProfile((prev) => ({ ...prev, firewallVendor: e.target.value as FirewallVendor }));
            }}
          >
            {FIREWALL_VENDORS.map((vendor) => (
              <option key={vendor} value={vendor}>
                {FIREWALL_VENDOR_LABELS[vendor]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label style={labelStyle} htmlFor="env-wireless">
            Switching &amp; Wireless Vendor
          </label>
          <select
            id="env-wireless"
            style={inputStyle}
            value={profile.networkWirelessVendor}
            onChange={(e) => {
              setSavedNotice(null);
              setProfile((prev) => ({ ...prev, networkWirelessVendor: e.target.value as NetworkWirelessVendor }));
            }}
          >
            {NETWORK_WIRELESS_VENDORS.map((vendor) => (
              <option key={vendor} value={vendor}>
                {NETWORK_WIRELESS_VENDOR_LABELS[vendor]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label style={labelStyle} htmlFor="env-office-count">
            Physical Offices
          </label>
          <input
            id="env-office-count"
            type="number"
            min={1}
            max={10000}
            style={inputStyle}
            value={profile.officeCount}
            onChange={(e) => {
              setSavedNotice(null);
              const parsed = Math.max(1, Number.parseInt(e.target.value || "1", 10) || 1);
              setProfile((prev) => ({ ...prev, officeCount: parsed }));
            }}
          />
        </div>
      </div>

      <div>
        <div style={labelStyle}>Regulated Verticals &amp; Overlays</div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
          {REGULATED_FLAGS.map((flag) => {
            const active = profile.regulatedFlags.includes(flag);
            return (
              <label key={flag} style={chipStyle(active)}>
                <input
                  type="checkbox"
                  checked={active}
                  onChange={() => toggleRegulatedFlag(flag)}
                  data-testid={`flag-${flag}`}
                />
                <span>{REGULATED_FLAG_LABELS[flag]}</span>
              </label>
            );
          })}
        </div>
      </div>

      <div>
        <label style={labelStyle} htmlFor="env-notes">
          Environment Notes
        </label>
        <textarea
          id="env-notes"
          rows={3}
          style={{ ...inputStyle, resize: "vertical" }}
          placeholder="Office locations, VLAN notes, vSphere/vSAN clusters, special scoping constraints..."
          value={profile.notes}
          onChange={(e) => {
            setSavedNotice(null);
            setProfile((prev) => ({ ...prev, notes: e.target.value }));
          }}
        />
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button
          type="submit"
          disabled={saving}
          data-testid="env-profile-save"
          style={{
            padding: "9px 18px",
            background: "var(--accent)",
            color: "var(--on-accent)",
            border: "1px solid var(--accent)",
            borderRadius: "6px",
            fontSize: "14px",
            fontWeight: 600,
            cursor: saving ? "wait" : "pointer",
          }}
        >
          {saving ? "Saving..." : "Save Environment Profile"}
        </button>
      </div>
    </form>
  );
}
