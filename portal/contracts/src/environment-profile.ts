// Per-client Environment Profile contracts (MASTER_PLAN Phase 4A).
//
// Captures each customer tenant's active infrastructure surfaces and vendor stack
// once so multi-surface compliance worksheets automatically scope irrelevant
// controls to `not-applicable` (with an explainable reason) and select
// vendor-tailored manual remediation playbooks.

export const ENVIRONMENT_SURFACES = [
  "m365",
  "endpoint-windows",
  "endpoint-macos",
  "server-windows",
  "server-linux",
  "hypervisor",
  "network",
  "wireless",
  "documentation",
] as const;
export type EnvironmentSurface = (typeof ENVIRONMENT_SURFACES)[number];

export const ENVIRONMENT_SURFACE_LABELS: Readonly<Record<EnvironmentSurface, string>> = Object.freeze({
  m365: "Microsoft 365",
  "endpoint-windows": "Windows Workstations",
  "endpoint-macos": "macOS Workstations",
  "server-windows": "Windows Servers",
  "server-linux": "Linux Servers",
  hypervisor: "Hypervisors & Virtualization",
  network: "Network & Firewalls",
  wireless: "Wireless / Wi-Fi",
  documentation: "Policies & Documentation",
});

export const DEFAULT_ENVIRONMENT_SURFACES: readonly EnvironmentSurface[] = Object.freeze([
  "m365",
  "endpoint-windows",
  "network",
  "wireless",
  "documentation",
]);

export const ENDPOINT_MANAGEMENT_MODES = ["intune-only", "hybrid", "rmm-only"] as const;
export type EndpointManagementMode = (typeof ENDPOINT_MANAGEMENT_MODES)[number];

export const ENDPOINT_MANAGEMENT_LABELS: Readonly<Record<EndpointManagementMode, string>> = Object.freeze({
  "intune-only": "Intune-only (cloud-native)",
  hybrid: "Hybrid (AD + Intune / co-managed)",
  "rmm-only": "RMM-managed (no Intune)",
});

export const SERVER_OS_MODES = ["none", "windows", "linux", "both"] as const;
export type ServerOsMode = (typeof SERVER_OS_MODES)[number];

export const SERVER_OS_LABELS: Readonly<Record<ServerOsMode, string>> = Object.freeze({
  none: "No on-premises servers",
  windows: "Windows Server",
  linux: "Linux Server (Ubuntu / RHEL / Debian)",
  both: "Windows & Linux Servers",
});

export const HYPERVISOR_VENDORS = ["none", "vmware", "hyper-v", "both", "other"] as const;
export type HypervisorVendor = (typeof HYPERVISOR_VENDORS)[number];

export const HYPERVISOR_VENDOR_LABELS: Readonly<Record<HypervisorVendor, string>> = Object.freeze({
  none: "None",
  vmware: "VMware (vCenter / vSphere / vSAN)",
  "hyper-v": "Microsoft Hyper-V",
  both: "VMware & Hyper-V",
  other: "Other hypervisor",
});

export const FIREWALL_VENDORS = ["sonicwall", "sonicwall-fips", "fortigate", "cisco", "other"] as const;
export type FirewallVendor = (typeof FIREWALL_VENDORS)[number];

export const FIREWALL_VENDOR_LABELS: Readonly<Record<FirewallVendor, string>> = Object.freeze({
  sonicwall: "SonicWall",
  "sonicwall-fips": "SonicWall (FIPS mode)",
  fortigate: "Fortinet FortiGate",
  cisco: "Cisco (Meraki / Firepower / ASA)",
  other: "Other firewall",
});

export const NETWORK_WIRELESS_VENDORS = ["unifi", "aruba", "cisco", "dell", "other"] as const;
export type NetworkWirelessVendor = (typeof NETWORK_WIRELESS_VENDORS)[number];

export const NETWORK_WIRELESS_VENDOR_LABELS: Readonly<Record<NetworkWirelessVendor, string>> = Object.freeze({
  unifi: "Ubiquiti UniFi",
  aruba: "HP Aruba",
  cisco: "Cisco / Meraki",
  dell: "Dell Networking",
  other: "Other switching / wireless",
});

export const REGULATED_FLAGS = [
  "hipaa",
  "cmmc-l2",
  "pci-dss",
  "stig-servers",
  "soc2",
  "iso-27001",
] as const;
export type RegulatedFlag = (typeof REGULATED_FLAGS)[number];

export const REGULATED_FLAG_LABELS: Readonly<Record<RegulatedFlag, string>> = Object.freeze({
  hipaa: "HIPAA",
  "cmmc-l2": "CMMC Level 2",
  "pci-dss": "PCI DSS v4",
  "stig-servers": "DoD STIG on Servers",
  soc2: "SOC 2",
  "iso-27001": "ISO 27001",
});

export interface TenantEnvironmentProfile {
  readonly tenantId: string;
  readonly surfaces: readonly EnvironmentSurface[];
  readonly endpointManagement: EndpointManagementMode;
  readonly hasOnPremServers: boolean;
  readonly serverOs: ServerOsMode;
  readonly hypervisor: HypervisorVendor;
  readonly firewallVendor: FirewallVendor;
  readonly networkWirelessVendor: NetworkWirelessVendor;
  readonly officeCount: number;
  readonly regulatedFlags: readonly RegulatedFlag[];
  readonly notes: string;
  /** True when the tenant has not saved a custom profile yet and defaults are shown. */
  readonly isDefault: boolean;
  readonly updatedBy: string | null;
  readonly updatedAt: string | null;
}

export type TenantEnvironmentProfileInput = Omit<
  TenantEnvironmentProfile,
  "tenantId" | "isDefault" | "updatedBy" | "updatedAt"
>;

export function isEnvironmentSurface(value: unknown): value is EnvironmentSurface {
  return typeof value === "string" && (ENVIRONMENT_SURFACES as readonly string[]).includes(value);
}

export function isEndpointManagementMode(value: unknown): value is EndpointManagementMode {
  return typeof value === "string" && (ENDPOINT_MANAGEMENT_MODES as readonly string[]).includes(value);
}

export function isServerOsMode(value: unknown): value is ServerOsMode {
  return typeof value === "string" && (SERVER_OS_MODES as readonly string[]).includes(value);
}

export function isHypervisorVendor(value: unknown): value is HypervisorVendor {
  return typeof value === "string" && (HYPERVISOR_VENDORS as readonly string[]).includes(value);
}

export function isFirewallVendor(value: unknown): value is FirewallVendor {
  return typeof value === "string" && (FIREWALL_VENDORS as readonly string[]).includes(value);
}

export function isNetworkWirelessVendor(value: unknown): value is NetworkWirelessVendor {
  return typeof value === "string" && (NETWORK_WIRELESS_VENDORS as readonly string[]).includes(value);
}

export function isRegulatedFlag(value: unknown): value is RegulatedFlag {
  return typeof value === "string" && (REGULATED_FLAGS as readonly string[]).includes(value);
}

/**
 * Default environment profile for a standard MSP client: Microsoft 365, Intune-first
 * Windows workstations, at least one physical office (network + wireless), and documentation.
 */
export function defaultTenantEnvironmentProfile(tenantId: string): TenantEnvironmentProfile {
  return {
    tenantId,
    surfaces: [...DEFAULT_ENVIRONMENT_SURFACES],
    endpointManagement: "intune-only",
    hasOnPremServers: false,
    serverOs: "none",
    hypervisor: "none",
    firewallVendor: "sonicwall",
    networkWirelessVendor: "unifi",
    officeCount: 1,
    regulatedFlags: [],
    notes: "",
    isDefault: true,
    updatedBy: null,
    updatedAt: null,
  };
}

/**
 * Returns the ordered list of vendor playbook keys that apply to a tenant's
 * Environment Profile for a given surface. Specific keys come before general
 * fallbacks (e.g., `sonicwall-fips` precedes `sonicwall`).
 */
export function vendorKeysForSurface(
  profile: TenantEnvironmentProfile,
  surface: EnvironmentSurface,
): readonly string[] {
  switch (surface) {
    case "network": {
      if (profile.firewallVendor === "sonicwall-fips") {
        return ["sonicwall-fips", "sonicwall", profile.networkWirelessVendor];
      }
      return Array.from(new Set([profile.firewallVendor, profile.networkWirelessVendor]));
    }
    case "wireless":
      return [profile.networkWirelessVendor];
    case "hypervisor":
      if (profile.hypervisor === "both") return ["vmware", "hyper-v"];
      if (profile.hypervisor === "none") return [];
      return [profile.hypervisor];
    case "endpoint-windows":
      return profile.endpointManagement === "rmm-only" ? ["windows", "rmm"] : ["intune", "windows"];
    case "endpoint-macos":
      return profile.endpointManagement === "rmm-only" ? ["macos", "rmm"] : ["intune", "macos"];
    case "server-windows":
      return profile.regulatedFlags.includes("stig-servers") ? ["windows-server-stig", "windows-server"] : ["windows-server"];
    case "server-linux":
      return profile.regulatedFlags.includes("stig-servers") ? ["linux-stig", "linux"] : ["linux"];
    case "m365":
      return ["m365"];
    case "documentation":
      return ["documentation"];
  }
}
