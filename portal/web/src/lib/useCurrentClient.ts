"use client";

import { useSyncExternalStore } from "react";
import { getCurrentClientId, onClientChange } from "./client-preference";
import { useCurrentTenantId } from "./useCurrentTenant";

function subscribe(onChange: () => void): () => void {
  const unsubscribe = onClientChange(() => onChange());
  window.addEventListener("storage", onChange);
  return () => {
    unsubscribe();
    window.removeEventListener("storage", onChange);
  };
}

export function useCurrentClientId(): string | null {
  return useSyncExternalStore(subscribe, getCurrentClientId, () => null);
}

/**
 * Resolves the active scope ID for Client-level pages (Frameworks, Policies, POA&M,
 * Evidence Locker, SSP, Agents, Fleet Devices, Network Posture):
 *   1. Explicit `?clientId=` or `?tenantId=` query parameter wins.
 *   2. Active MSP Client ID selected in the top bar.
 *   3. Fallback to active M365 Tenant ID for backward compatibility.
 */
export function useCurrentClientScopeId(queryScopeId?: string | null): string {
  const clientId = useCurrentClientId();
  const tenantId = useCurrentTenantId();
  return queryScopeId?.trim() || clientId || tenantId || "";
}
