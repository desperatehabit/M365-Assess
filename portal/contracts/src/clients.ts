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

/**
 * Prefix of every Client ID (`cli_<uuid>`, or `cli_<tenantId>` for the 0153 backfill).
 * Compliance pages key their records on a scope ID that is either a Client ID or, for a
 * tenant that belongs to no client, the M365 tenant ID itself.
 */
export const CLIENT_ID_PREFIX = "cli_";

export function isClientScopeId(scopeId: string | null | undefined): boolean {
  return typeof scopeId === "string" && scopeId.startsWith(CLIENT_ID_PREFIX);
}

/** One M365 tenant a compliance scope resolves to, as returned by `GET /v1/scopes/:scopeId/m365-tenants`. */
export interface ScopeM365TenantOption {
  readonly tenantId: string;
  readonly label: string;
  readonly displayName: string | null;
  readonly defaultDomain: string | null;
  readonly role: ClientTenantRole | null;
  readonly isPrimary: boolean;
  readonly isCuiBoundary: boolean;
  readonly inComplianceScope: boolean;
}

/**
 * The M365 tenants behind a compliance scope that the caller may act on. Tenant-only
 * APIs (remediation plans, re-assess runs, `/cis-benchmark`) must receive one of these
 * tenant IDs, never the Client ID.
 */
export interface ScopeM365TenantsView {
  readonly scopeId: string;
  readonly kind: "client" | "tenant";
  readonly clientId: string | null;
  readonly tenants: readonly ScopeM365TenantOption[];
  /** CUI enclave first, then the primary tenant, then the first in-scope tenant; null when none. */
  readonly defaultTenantId: string | null;
}

/**
 * Picks the default M365 tenant for a Client: an in-scope CUI enclave first, then the
 * primary tenant, then the first in-scope tenant, then the first tenant.
 */
export function pickDefaultM365TenantId(
  tenants: readonly Pick<ScopeM365TenantOption, "tenantId" | "isPrimary" | "isCuiBoundary" | "inComplianceScope">[],
): string | null {
  return (
    tenants.find((t) => t.isCuiBoundary && t.inComplianceScope)?.tenantId ??
    tenants.find((t) => t.isPrimary)?.tenantId ??
    tenants.find((t) => t.inComplianceScope)?.tenantId ??
    tenants[0]?.tenantId ??
    null
  );
}
