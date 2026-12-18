// Client <-> M365 tenant scope resolution for the compliance routes (T-0998).
//
// Compliance pages (Frameworks, Evidence, Policies, POA&M, SSP, environment profile) key
// their records on a *scope ID*: the owning Client ID when a tenant belongs to a client,
// otherwise the M365 tenant ID. M365 data (runs, remediation, CIS benchmark) is always
// keyed by the real tenant ID. This module is the one place that maps between the two:
//
//   canonicalScopeId  linked tenant ID -> its client ID (storage key for compliance rows)
//   canAccess         RBAC: a client is reachable when the caller holds the client ID or
//                     any of its tenants; a tenant is reachable directly or via its client
//   m365TenantIds     client -> in-scope M365 tenants, intersected with the caller's scope
//   dataScopeIds      every key a client's legacy tenant-keyed rows may sit under
//   m365TenantOptions picker data for "which tenant do I remediate / re-assess"
import {
  pickDefaultM365TenantId,
  type ClientTenantRole,
  type ScopeM365TenantOption,
  type ScopeM365TenantsView,
} from "@m365-assess/contracts/clients";
import type { Caller } from "../../rbac/authorize.js";
import { isTenantAllowed } from "../../rbac/scope.js";

export interface ClientScopeLink {
  readonly tenantId: string;
  readonly label: string;
  readonly role: ClientTenantRole | string;
  readonly isPrimary: boolean;
  readonly isCuiBoundary: boolean;
  readonly inComplianceScope: boolean;
  readonly displayName?: string | null;
  readonly defaultDomain?: string | null;
}

/** The subset of the clients repository the resolver needs. */
export interface ClientScopeDirectory {
  clientExists(clientId: string): boolean;
  findOwningClientId(tenantId: string): string | undefined;
  listClientTenants(clientId: string): readonly ClientScopeLink[];
  resolveInScopeTenantIds(clientId: string, frameworkId?: string): string[];
}

export interface ClientScopeResolver {
  isClient(scopeId: string): boolean;
  /** The key compliance rows are stored under: the owning client for a linked tenant. */
  canonicalScopeId(scopeId: string): string;
  canAccess(caller: Caller, scopeId: string): boolean;
  /** M365 tenants whose runs feed this scope; a plain tenant ID resolves to itself. */
  m365TenantIds(scopeId: string, frameworkId?: string, caller?: Caller): string[];
  /** The scope key plus every linked tenant key (for tables that are still tenant-keyed). */
  dataScopeIds(scopeId: string, caller?: Caller): string[];
  m365TenantOptions(scopeId: string, caller: Caller, frameworkId?: string): ScopeM365TenantsView;
}

export function createClientScopeResolver(directory: ClientScopeDirectory): ClientScopeResolver {
  const isClient = (scopeId: string): boolean => scopeId.length > 0 && directory.clientExists(scopeId);

  /** True when the caller's scope covers every tenant of the client (all-scope or the client itself). */
  const coversWholeClient = (caller: Caller | undefined, clientId: string): boolean =>
    !caller || caller.tenantScope.all || isTenantAllowed(caller.tenantScope, clientId);

  const visibleLinks = (clientId: string, caller: Caller | undefined): ClientScopeLink[] => {
    const links = directory.listClientTenants(clientId);
    if (coversWholeClient(caller, clientId)) return [...links];
    return links.filter((l) => isTenantAllowed(caller!.tenantScope, l.tenantId));
  };

  const resolver: ClientScopeResolver = {
    isClient,

    canonicalScopeId(scopeId) {
      if (!scopeId || isClient(scopeId)) return scopeId;
      return directory.findOwningClientId(scopeId) ?? scopeId;
    },

    canAccess(caller, scopeId) {
      const scope = caller.tenantScope;
      if (scope.all || isTenantAllowed(scope, scopeId)) return true;
      if (isClient(scopeId)) {
        return directory.listClientTenants(scopeId).some((l) => isTenantAllowed(scope, l.tenantId));
      }
      const owner = directory.findOwningClientId(scopeId);
      return owner !== undefined && isTenantAllowed(scope, owner);
    },

    m365TenantIds(scopeId, frameworkId, caller) {
      if (!isClient(scopeId)) return scopeId ? [scopeId] : [];
      const ids = directory.resolveInScopeTenantIds(scopeId, frameworkId);
      if (coversWholeClient(caller, scopeId)) return ids;
      return ids.filter((id) => isTenantAllowed(caller!.tenantScope, id));
    },

    dataScopeIds(scopeId, caller) {
      const canonical = resolver.canonicalScopeId(scopeId);
      const ids = new Set<string>([canonical]);
      if (canonical !== scopeId) ids.add(scopeId);
      if (isClient(canonical)) {
        for (const link of visibleLinks(canonical, caller)) ids.add(link.tenantId);
      }
      return [...ids];
    },

    m365TenantOptions(scopeId, caller, frameworkId) {
      if (!isClient(scopeId)) {
        const tenants: ScopeM365TenantOption[] = scopeId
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
          : [];
        return { scopeId, kind: "tenant", clientId: null, tenants, defaultTenantId: tenants[0]?.tenantId ?? null };
      }
      const tenants: ScopeM365TenantOption[] = visibleLinks(scopeId, caller).map((l) => ({
        tenantId: l.tenantId,
        label: l.label,
        displayName: l.displayName ?? null,
        defaultDomain: l.defaultDomain ?? null,
        role: (l.role as ClientTenantRole) ?? null,
        isPrimary: l.isPrimary,
        isCuiBoundary: l.isCuiBoundary,
        inComplianceScope: l.inComplianceScope,
      }));
      // Prefer the tenants the framework is scoped to (e.g. the CUI enclave for CMMC).
      const frameworkScoped = new Set(resolver.m365TenantIds(scopeId, frameworkId, caller));
      const preferred = tenants.filter((t) => frameworkScoped.has(t.tenantId));
      const defaultTenantId = pickDefaultM365TenantId(preferred.length > 0 ? preferred : tenants);
      return { scopeId, kind: "client", clientId: scopeId, tenants, defaultTenantId };
    },
  };
  return resolver;
}
