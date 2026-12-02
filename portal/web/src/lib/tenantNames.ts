"use client";

// Tenant id to display name, for views that would otherwise print a tenant GUID. The
// tenant list is read once per page load and shared by every caller.

import { useEffect, useState } from "react";

interface TenantRow {
  readonly id: string;
  readonly displayName?: string | null;
}

let pending: Promise<ReadonlyMap<string, string>> | null = null;

async function loadTenantNames(): Promise<ReadonlyMap<string, string>> {
  const response = await fetch("/v1/tenants?limit=200");
  if (!response.ok) throw new Error(`tenants request failed (${response.status})`);
  const body = (await response.json()) as { items?: readonly TenantRow[] };
  const names = new Map<string, string>();
  for (const tenant of body.items ?? []) {
    if (tenant.displayName) names.set(tenant.id.toLowerCase(), tenant.displayName);
  }
  return names;
}

function tenantNames(): Promise<ReadonlyMap<string, string>> {
  if (pending === null) {
    pending = loadTenantNames().catch((error: unknown) => {
      // A failed read is not remembered, so the next caller asks again.
      pending = null;
      throw error;
    });
  }
  return pending;
}

/** Forget the cached tenant list (tests, or after a tenant is renamed). */
export function resetTenantNames(): void {
  pending = null;
}

/** The tenant's display name, or null while it is loading or when it is not known. */
export function useTenantName(tenantId: string | null | undefined): string | null {
  const [name, setName] = useState<string | null>(null);

  useEffect(() => {
    const id = tenantId?.trim().toLowerCase();
    if (!id) {
      setName(null);
      return;
    }
    let active = true;
    setName(null);
    tenantNames()
      .then((names) => {
        if (active) setName(names.get(id) ?? null);
      })
      .catch(() => {
        // The caller keeps showing the id.
      });
    return () => {
      active = false;
    };
  }, [tenantId]);

  return name;
}
