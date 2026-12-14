// First-class MSP Client contracts (1 Client -> 0..N M365 Tenants).
//
// Supports:
//   - Non-M365 / pre-M365 clients (on-prem servers, network, agents, policies)
//   - Multi-tenant clients (e.g., Commercial + GCC High CMMC CUI enclave, parent + subsidiary)
//   - Per-framework M365 tenant scoping (e.g., CIS v8 across all tenants; CMMC L2 scoped to GCC High)
//   - Central MSP client profile (legal name, contacts, default policy approver, physical sites)

export const CLIENT_STATUSES = ["active", "onboarding", "paused", "archived"] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number];

export const CLIENT_STATUS_LABELS: Readonly<Record<ClientStatus, string>> = Object.freeze({
  active: "Active",
  onboarding: "Onboarding",
  paused: "Paused",
  archived: "Archived",
});

export const CLIENT_TENANT_ROLES = [
  "primary",
  "commercial",
  "gcc-high",
  "cui-enclave",
  "subsidiary",
  "lab",
  "other",
] as const;
export type ClientTenantRole = (typeof CLIENT_TENANT_ROLES)[number];

export const CLIENT_TENANT_ROLE_LABELS: Readonly<Record<ClientTenantRole, string>> = Object.freeze({
  primary: "Primary M365",
  commercial: "Commercial Corporate",
  "gcc-high": "GCC High",
  "cui-enclave": "CUI Enclave",
  subsidiary: "Subsidiary",
  lab: "Test / Lab",
  other: "Other",
});

export function isClientStatus(value: unknown): value is ClientStatus {
  return typeof value === "string" && (CLIENT_STATUSES as readonly string[]).includes(value);
}

export function isClientTenantRole(value: unknown): value is ClientTenantRole {
  return typeof value === "string" && (CLIENT_TENANT_ROLES as readonly string[]).includes(value);
}

export interface ClientSite {
  readonly id: string;
  readonly name: string;
  readonly address?: string | null;
  readonly cityState?: string | null;
  readonly isPrimary?: boolean;
  readonly notes?: string | null;
}

export interface ClientTenantLink {
  readonly clientId: string;
  readonly tenantId: string;
  readonly label: string;
  readonly role: ClientTenantRole;
  readonly isPrimary: boolean;
  readonly inComplianceScope: boolean;
  readonly isCuiBoundary: boolean;
  readonly linkedBy: string;
  readonly linkedAt: string;
  readonly updatedAt: string;
  /** Hydrated from `tenants` when available. */
  readonly displayName?: string | null;
  readonly defaultDomain?: string | null;
  readonly initialDomain?: string | null;
  readonly environment?: string | null;
  readonly tenantStatus?: string | null;
}

export interface ClientFrameworkScopeRecord {
  readonly clientId: string;
  readonly frameworkId: string;
  /** Explicit linked M365 tenant IDs in scope for this framework. Empty + !enclaveOnly means all `inComplianceScope` tenants. */
  readonly tenantIds: readonly string[];
  /** When true, restrict M365 automated rollup for this framework to linked tenants marked `isCuiBoundary`. */
  readonly enclaveOnly: boolean;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

export interface ClientRecord {
  readonly id: string;
  readonly displayName: string;
  readonly legalName: string | null;
  readonly status: ClientStatus;
  readonly serviceTier: string | null;
  readonly industry: string | null;
  readonly primaryContactName: string | null;
  readonly primaryContactEmail: string | null;
  readonly primaryContactPhone: string | null;
  readonly securityContactName: string | null;
  readonly securityContactEmail: string | null;
  readonly defaultPolicyApproverName: string | null;
  readonly defaultPolicyApproverTitle: string | null;
  readonly sites: readonly ClientSite[];
  readonly tags: readonly string[];
  readonly notes: string;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly deletedAt: string | null;
}

export interface ClientSummaryCounts {
  readonly tenantCount: number;
  readonly deviceCount: number;
  readonly agentCount: number;
  readonly activeAgentCount: number;
  readonly rmmMapCount: number;
  readonly enrolledFrameworkCount: number;
  readonly policyCount: number;
  readonly openPoamCount: number;
  readonly evidenceCount: number;
}

export interface ClientDetailView extends ClientRecord {
  readonly tenants: readonly ClientTenantLink[];
  readonly frameworkScopes: readonly ClientFrameworkScopeRecord[];
  readonly counts: ClientSummaryCounts;
}
