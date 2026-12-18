"use client";

import React, { type ReactElement } from "react";
import Link from "next/link";
import { environmentProfileHref } from "../lib/scopeTenants";
import {
  ENDPOINT_MANAGEMENT_LABELS,
  FIREWALL_VENDOR_LABELS,
  HYPERVISOR_VENDOR_LABELS,
  NETWORK_WIRELESS_VENDOR_LABELS,
  SERVER_OS_LABELS,
  type TenantEnvironmentProfile,
} from "@m365-assess/contracts/environment-profile";

export interface EnvironmentProfileChipProps {
  readonly profile: TenantEnvironmentProfile;
}

/**
 * Compact one-line summary of the tenant's Environment Profile for compliance
 * worksheets, with a direct link to edit the stack: the Client Hub for a Client scope,
 * Tenant Settings for a tenant that belongs to no client (T-0998).
 */
export function EnvironmentProfileChip({ profile }: EnvironmentProfileChipProps): ReactElement {
  const parts: string[] = [
    `${profile.surfaces.length} surfaces`,
    ENDPOINT_MANAGEMENT_LABELS[profile.endpointManagement],
    `FW: ${FIREWALL_VENDOR_LABELS[profile.firewallVendor]}`,
    `Net/Wi-Fi: ${NETWORK_WIRELESS_VENDOR_LABELS[profile.networkWirelessVendor]}`,
  ];
  if (profile.hasOnPremServers && profile.serverOs !== "none") {
    parts.push(SERVER_OS_LABELS[profile.serverOs]);
  }
  if (profile.hypervisor !== "none") {
    parts.push(HYPERVISOR_VENDOR_LABELS[profile.hypervisor]);
  }

  return (
    <div
      data-testid="env-profile-chip"
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: "10px",
        padding: "8px 12px",
        borderRadius: "8px",
        border: "1px solid var(--border)",
        background: "var(--bg-elev)",
        fontSize: "12.5px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
        <strong style={{ color: "var(--text)" }}>Environment:</strong>
        {profile.isDefault && (
          <span
            style={{
              padding: "1px 7px",
              borderRadius: "999px",
              fontSize: "11px",
              fontWeight: 600,
              background: "var(--warn-soft, rgba(217, 119, 6, 0.14))",
              color: "var(--warn-text, #b45309)",
              border: "1px solid var(--warn, #d97706)",
            }}
          >
            Default stack
          </span>
        )}
        <span style={{ color: "var(--text-soft)" }}>{parts.join(" · ")}</span>
      </div>
      <Link
        href={environmentProfileHref(profile.tenantId)}
        style={{
          color: "var(--accent-text, var(--accent))",
          fontWeight: 600,
          textDecoration: "none",
        }}
      >
        Edit environment profile →
      </Link>
    </div>
  );
}
