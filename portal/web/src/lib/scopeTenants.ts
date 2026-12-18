"use client";

// Client -> M365 tenant resolution for client-scoped compliance pages (T-0998).
//
// Frameworks, SSP, Evidence, Policies and POA&M key their records on a scope ID that is a
// Client ID (`cli_…`) when a client is selected. Tenant-only APIs and pages (remediation
// plans, re-assess runs, `/cis-benchmark`, tenant settings) need a real M365 tenant ID.
// `useScopeM365Tenant` resolves one through `GET /v1/scopes/:scopeId/m365-tenants`
// (CUI enclave first, then the primary tenant) and lets the user pick another when the
// client has several. A Client ID is never returned as a tenant ID.

import { useEffect, useMemo, useState } from "react";
import {
  isClientScopeId,
  pickDefaultM365TenantId,
  type ScopeM365TenantOption,
  type ScopeM365TenantsView,
} from "@m365-assess/contracts/clients";

export type Fetcher = typeof fetch;

export { isClientScopeId, pickDefaultM365TenantId };

export async function fetchScopeM365Tenants(
  scopeId: string,
  options: { readonly frameworkId?: string; readonly fetcher?: Fetcher } = {},
): Promise<ScopeM365TenantsView> {
  const fetcher = options.fetcher ?? fetch;
  const query = options.frameworkId ? `?frameworkId=${encodeURIComponent(options.frameworkId)}` : "";
  const res = await fetcher(`/v1/scopes/${encodeURIComponent(scopeId)}/m365-tenants${query}`, {
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    throw new Error(`Could not resolve the M365 tenants for this client (${res.status}).`);
  }
  return (await res.json()) as ScopeM365TenantsView;
}

/** A plain tenant scope resolves to itself without a request. */
function tenantOnlyView(scopeId: string): ScopeM365TenantsView {
  return {
    scopeId,
    kind: "tenant",
    clientId: null,
    tenants: scopeId
      ? [
          {
            tenantId: scopeId,
            label: "",
            displayName: null,
            defaultDomain: null,
            role: null,
            isPrimary: true,
            isCuiBoundary: false,
            inComplianceScope: true,
          },
        ]
      : [],
    defaultTenantId: scopeId || null,
  };
}

/** Never hand a Client ID to a tenant-only API, whatever the server answered. */
function realTenants(view: ScopeM365TenantsView): readonly ScopeM365TenantOption[] {
  return view.tenants.filter((t) => t.tenantId && !isClientScopeId(t.tenantId));
}

export interface ScopeM365TenantState {
  /** The M365 tenants the user may pick from (empty while loading or when unresolved). */
  readonly tenants: readonly ScopeM365TenantOption[];
  /** The selected real M365 tenant ID, or "" when the scope has none (remediation disabled). */
  readonly tenantId: string;
  readonly setTenantId: (tenantId: string) => void;
  readonly loading: boolean;
  readonly error: string | null;
  /** True when the scope is a Client and the user should be offered a tenant choice. */
  readonly needsChoice: boolean;
}

export function useScopeM365Tenant(
  scopeId: string,
  options: { readonly frameworkId?: string; readonly fetcher?: Fetcher } = {},
): ScopeM365TenantState {
  const { frameworkId, fetcher } = options;
  const isClient = isClientScopeId(scopeId);
  const [view, setView] = useState<ScopeM365TenantsView | null>(() => (isClient ? null : tenantOnlyView(scopeId)));
  const [selected, setSelected] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSelected("");
    setError(null);
    if (!isClient) {
      setView(tenantOnlyView(scopeId));
      return;
    }
    setView(null);
    let cancelled = false;
    fetchScopeM365Tenants(scopeId, { frameworkId, fetcher })
      .then((loaded) => {
        if (!cancelled) setView(loaded);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setView({ scopeId, kind: "client", clientId: scopeId, tenants: [], defaultTenantId: null });
      });
    return () => {
      cancelled = true;
    };
  }, [scopeId, isClient, frameworkId, fetcher]);

  const tenants = useMemo(() => (view ? realTenants(view) : []), [view]);
  const tenantId = useMemo(() => {
    if (selected && tenants.some((t) => t.tenantId === selected)) return selected;
    const fallback =
      view?.defaultTenantId && tenants.some((t) => t.tenantId === view.defaultTenantId)
        ? view.defaultTenantId
        : pickDefaultM365TenantId(tenants);
    return fallback ?? "";
  }, [selected, tenants, view]);

  return {
    tenants,
    tenantId,
    setTenantId: setSelected,
    loading: view === null,
    error,
    needsChoice: isClient && tenants.length > 1,
  };
}

/** Label for a tenant option: link label, then tenant name, then domain, then ID. */
export function m365TenantLabel(tenant: ScopeM365TenantOption): string {
  const name = tenant.label || tenant.displayName || tenant.defaultDomain || tenant.tenantId;
  return tenant.isCuiBoundary ? `${name} (CUI enclave)` : name;
}

/** Link to the page that edits a scope's environment profile (Client Hub for a client). */
export function environmentProfileHref(scopeId: string): string {
  return isClientScopeId(scopeId)
    ? `/clients/${encodeURIComponent(scopeId)}?tab=environment`
    : `/tenants/${encodeURIComponent(scopeId)}?tab=environment`;
}

/**
 * Link to a framework's dedicated page. `/cis-benchmark` is tenant-only and gets the
 * resolved M365 tenant; the other dedicated pages (e.g. `/ssp`) take the scope ID.
 */
export function dedicatedRouteHref(route: string, scopeId: string, m365TenantId: string): string {
  if (route === "/cis-benchmark") {
    return m365TenantId ? `${route}?tenantId=${encodeURIComponent(m365TenantId)}` : route;
  }
  return `${route}?tenantId=${encodeURIComponent(scopeId)}`;
}
