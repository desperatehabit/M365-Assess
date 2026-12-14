// Browser API helpers for First-Class MSP Clients (1 Client -> 0..N M365 Tenants).
import type {
  ClientDetailView,
  ClientFrameworkScopeRecord,
  ClientSite,
  ClientStatus,
  ClientTenantLink,
  ClientTenantRole,
} from "@m365-assess/contracts/clients";
import type { Fetcher } from "./remediationApi";

async function parseJsonOrThrow<T>(res: Response, fallback: string): Promise<T> {
  if (!res.ok) {
    let detail = res.statusText || fallback;
    try {
      const body = (await res.json()) as { message?: string; code?: string };
      if (body?.message) detail = body.code ? `${body.code}: ${body.message}` : body.message;
    } catch {
      // non-JSON error body
    }
    throw new Error(`HTTP ${res.status}: ${detail}`);
  }
  return (await res.json()) as T;
}

export async function fetchClients(
  filter?: { status?: ClientStatus; search?: string },
  fetcher: Fetcher = fetch,
): Promise<{ items: ClientDetailView[]; total: number }> {
  const qs = new URLSearchParams();
  if (filter?.status) qs.set("status", filter.status);
  if (filter?.search) qs.set("search", filter.search);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  const res = await fetcher(`/v1/clients${suffix}`);
  return parseJsonOrThrow(res, "Failed to load clients");
}

export async function fetchClient(
  clientId: string,
  fetcher: Fetcher = fetch,
): Promise<ClientDetailView> {
  const res = await fetcher(`/v1/clients/${encodeURIComponent(clientId)}`);
  return parseJsonOrThrow(res, "Failed to load client");
}

export interface CreateClientPayload {
  readonly displayName: string;
  readonly legalName?: string | null;
  readonly status?: ClientStatus;
  readonly serviceTier?: string | null;
  readonly industry?: string | null;
  readonly primaryContactName?: string | null;
  readonly primaryContactEmail?: string | null;
  readonly primaryContactPhone?: string | null;
  readonly securityContactName?: string | null;
  readonly securityContactEmail?: string | null;
  readonly defaultPolicyApproverName?: string | null;
  readonly defaultPolicyApproverTitle?: string | null;
  readonly sites?: readonly ClientSite[];
  readonly tags?: readonly string[];
  readonly notes?: string;
  readonly initialTenants?: readonly {
    readonly tenantId: string;
    readonly label?: string;
    readonly role?: ClientTenantRole;
    readonly isPrimary?: boolean;
    readonly inComplianceScope?: boolean;
    readonly isCuiBoundary?: boolean;
  }[];
}

export async function createClient(
  payload: CreateClientPayload,
  fetcher: Fetcher = fetch,
): Promise<ClientDetailView> {
  const res = await fetcher("/v1/clients", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res, "Failed to create client");
}

export async function updateClient(
  clientId: string,
  payload: Partial<Omit<CreateClientPayload, "initialTenants">>,
  fetcher: Fetcher = fetch,
): Promise<ClientDetailView> {
  const res = await fetcher(`/v1/clients/${encodeURIComponent(clientId)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res, "Failed to update client");
}

export async function deleteClient(
  clientId: string,
  fetcher: Fetcher = fetch,
): Promise<void> {
  const res = await fetcher(`/v1/clients/${encodeURIComponent(clientId)}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: Failed to delete client`);
  }
}

export async function linkTenantToClient(
  clientId: string,
  payload: {
    readonly tenantId: string;
    readonly label?: string;
    readonly role?: ClientTenantRole;
    readonly isPrimary?: boolean;
    readonly inComplianceScope?: boolean;
    readonly isCuiBoundary?: boolean;
  },
  fetcher: Fetcher = fetch,
): Promise<ClientTenantLink> {
  const res = await fetcher(`/v1/clients/${encodeURIComponent(clientId)}/tenants`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res, "Failed to link tenant to client");
}

export async function updateClientTenantLink(
  clientId: string,
  tenantId: string,
  payload: {
    readonly label?: string;
    readonly role?: ClientTenantRole;
    readonly isPrimary?: boolean;
    readonly inComplianceScope?: boolean;
    readonly isCuiBoundary?: boolean;
  },
  fetcher: Fetcher = fetch,
): Promise<ClientTenantLink> {
  const res = await fetcher(
    `/v1/clients/${encodeURIComponent(clientId)}/tenants/${encodeURIComponent(tenantId)}`,
    {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  return parseJsonOrThrow(res, "Failed to update tenant link");
}

export async function unlinkTenantFromClient(
  clientId: string,
  tenantId: string,
  fetcher: Fetcher = fetch,
): Promise<void> {
  const res = await fetcher(
    `/v1/clients/${encodeURIComponent(clientId)}/tenants/${encodeURIComponent(tenantId)}`,
    { method: "DELETE" },
  );
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: Failed to unlink tenant`);
  }
}

export async function saveClientFrameworkScope(
  clientId: string,
  frameworkId: string,
  payload: {
    readonly tenantIds: readonly string[];
    readonly enclaveOnly: boolean;
  },
  fetcher: Fetcher = fetch,
): Promise<ClientFrameworkScopeRecord> {
  const res = await fetcher(
    `/v1/clients/${encodeURIComponent(clientId)}/framework-scopes/${encodeURIComponent(frameworkId)}`,
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    },
  );
  return parseJsonOrThrow(res, "Failed to save framework scope");
}

export async function resetClientFrameworkScope(
  clientId: string,
  frameworkId: string,
  fetcher: Fetcher = fetch,
): Promise<void> {
  const res = await fetcher(
    `/v1/clients/${encodeURIComponent(clientId)}/framework-scopes/${encodeURIComponent(frameworkId)}`,
    { method: "DELETE" },
  );
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: Failed to reset framework scope`);
  }
}
