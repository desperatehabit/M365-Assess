"use client";

// Shell top bar: theme switcher, Client-first selector (+ Tenant/Enclave sub-selector when
// a Client has 2+ linked M365 tenants), and global M365 Tenant selector fallback.

import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactElement } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  CLIENT_TENANT_ROLE_LABELS,
  type ClientDetailView,
} from "@m365-assess/contracts/clients";
import { setCurrentClientId } from "../../lib/client-preference";
import { setCurrentTenantId } from "../../lib/tenant-preference";
import { useCurrentClientId } from "../../lib/useCurrentClient";
import { useCurrentTenantId } from "../../lib/useCurrentTenant";
import { TenantSelector, type TenantItem } from "../TenantSelector";
import { useDemoMode } from "./DemoProvider";
import { ThemeSwitcher } from "./ThemeSwitcher";

const TENANT_DASHBOARD_PATTERN = /^\/dashboard\/(?!custom(?:\/|$))[^/]+$/;
const CLIENT_DETAIL_PATTERN = /^\/clients\/(?!new(?:\/|$))[^/]+$/;

const selectChipStyle: CSSProperties = {
  padding: "6px 10px",
  borderRadius: "var(--radius, 6px)",
  border: "1px solid var(--border)",
  background: "var(--bg-elev)",
  color: "var(--text)",
  fontSize: "13px",
  fontWeight: 500,
  fontFamily: "var(--font-sans, system-ui, sans-serif)",
  cursor: "pointer",
  maxWidth: "240px",
};

const subSelectChipStyle: CSSProperties = {
  ...selectChipStyle,
  background: "var(--accent-soft)",
  borderColor: "var(--accent-border, var(--border))",
  color: "var(--accent-text, var(--text))",
  fontSize: "12px",
  fontWeight: 600,
};

function isRealClientList(items: unknown): items is ClientDetailView[] {
  return (
    Array.isArray(items) &&
    items.length > 0 &&
    items.every(
      (item) =>
        typeof item === "object" &&
        item !== null &&
        typeof (item as { id?: unknown }).id === "string" &&
        Array.isArray((item as { tenants?: unknown }).tenants),
    )
  );
}

export function TenantBar(): ReactElement {
  const { enabled: demoEnabled, canEnable: canEnableDemo, toggle: toggleDemo } = useDemoMode();
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  const [tenants, setTenants] = useState<TenantItem[] | null>(null);
  const [clients, setClients] = useState<ClientDetailView[]>([]);
  const [error, setError] = useState<string | null>(null);

  const currentClientId = useCurrentClientId();
  const currentTenantId = useCurrentTenantId();

  const activeClient = useMemo(
    () => (currentClientId ? clients.find((c) => c.id === currentClientId) ?? null : null),
    [clients, currentClientId],
  );

  const syncTenantNavigation = useCallback(
    (nextTenantId: string | null) => {
      if (TENANT_DASHBOARD_PATTERN.test(pathname)) {
        router.push(nextTenantId ? `/dashboard/${encodeURIComponent(nextTenantId)}` : "/dashboard");
        return;
      }

      if (typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        if (params.has("tenantId")) {
          if (nextTenantId) {
            params.set("tenantId", nextTenantId);
          } else {
            params.delete("tenantId");
          }
          const qs = params.toString();
          router.replace(qs ? `${pathname}?${qs}` : pathname);
        }
      }
    },
    [pathname, router],
  );

  const handleTenantChange = useCallback(
    (nextTenantId: string | null) => {
      if (nextTenantId && clients.length > 0) {
        const owner = clients.find((c) => c.tenants.some((t) => t.tenantId === nextTenantId));
        if (owner && owner.id !== currentClientId) {
          setCurrentClientId(owner.id);
        }
      }
      syncTenantNavigation(nextTenantId);
    },
    [clients, currentClientId, syncTenantNavigation],
  );

  const handleClientChange = useCallback(
    (nextClientId: string) => {
      if (!nextClientId) {
        setCurrentClientId(null);
        return;
      }
      const nextClient = clients.find((c) => c.id === nextClientId) ?? null;
      setCurrentClientId(nextClientId);

      // Keep M365-specific pages pointed at the Client's primary M365 tenant (or clear if 0-tenant client).
      const primaryTenant =
        nextClient?.tenants.find((t) => t.isPrimary)?.tenantId ??
        nextClient?.tenants[0]?.tenantId ??
        null;
      setCurrentTenantId(primaryTenant);

      if (CLIENT_DETAIL_PATTERN.test(pathname)) {
        router.push(`/clients/${encodeURIComponent(nextClientId)}`);
        return;
      }
      if (primaryTenant) {
        syncTenantNavigation(primaryTenant);
      }
    },
    [clients, pathname, router, syncTenantNavigation],
  );

  const handleEnclaveTenantChange = useCallback(
    (nextTenantId: string) => {
      const normalized = nextTenantId.trim() || null;
      setCurrentTenantId(normalized);
      syncTenantNavigation(normalized);
    },
    [syncTenantNavigation],
  );

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setError(null);

    Promise.all([
      fetch("/v1/tenants?limit=200")
        .then(async (res) => {
          if (!res.ok) throw new Error(`tenants request failed (${res.status})`);
          const body = (await res.json()) as { items?: TenantItem[] };
          return body.items ?? [];
        })
        .catch((err: unknown) => {
          if (!cancelled) {
            setTenants(null);
            setError(err instanceof Error ? err.message : String(err));
          }
          return null;
        }),
      fetch("/v1/clients")
        .then(async (res) => {
          if (!res.ok) return [];
          const body = (await res.json()) as { items?: unknown };
          return isRealClientList(body.items) ? body.items : [];
        })
        .catch(() => []),
    ]).then(([tenantItems, clientItems]) => {
      if (cancelled) return;
      if (tenantItems !== null) setTenants(tenantItems);
      setClients(clientItems);
    });

    return () => {
      cancelled = true;
    };
  }, [demoEnabled]);

  const demoActive = mounted && demoEnabled;
  const activeClientTenants = activeClient?.tenants ?? [];
  const activeEnclaveTenantId =
    activeClientTenants.some((t) => t.tenantId === currentTenantId)
      ? currentTenantId ?? ""
      : activeClientTenants.find((t) => t.isPrimary)?.tenantId ?? activeClientTenants[0]?.tenantId ?? "";

  return (
    <div
      data-testid="tenant-bar"
      style={{
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        gap: "10px",
        padding: "12px 0",
        borderBottom: "1px solid var(--border)",
        minHeight: "58px",
      }}
    >
      <ThemeSwitcher />
      <div style={{ flex: 1 }} />
      {error && <span style={{ color: "var(--muted)", fontSize: "13px" }}>Tenants unavailable: {error}</span>}

      {/* Client-first selector when MSP Clients exist */}
      {mounted && clients.length > 0 && (
        <div style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
          <label
            htmlFor="global-client-selector"
            style={{ fontSize: "11px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-soft)" }}
          >
            Client
          </label>
          <select
            id="global-client-selector"
            data-testid="client-selector"
            aria-label="Active client"
            value={activeClient?.id ?? ""}
            onChange={(e) => handleClientChange(e.target.value)}
            style={selectChipStyle}
          >
            <option value="">All clients</option>
            {clients.map((c) => {
              const suffix =
                c.tenants.length === 0
                  ? " (no M365)"
                  : c.tenants.length > 1
                    ? ` (${c.tenants.length} tenants)`
                    : "";
              return (
                <option key={c.id} value={c.id}>
                  {c.displayName}
                  {suffix}
                </option>
              );
            })}
          </select>

          {/* Compact Tenant / Enclave sub-selector whenever the selected Client has 2+ M365 tenants */}
          {activeClient && activeClientTenants.length >= 2 && (
            <select
              data-testid="client-enclave-selector"
              aria-label="Active M365 tenant or enclave"
              value={activeEnclaveTenantId}
              onChange={(e) => handleEnclaveTenantChange(e.target.value)}
              style={subSelectChipStyle}
              title="Switch active M365 tenant / enclave for M365-specific pages"
            >
              {activeClientTenants.map((t) => {
                const roleLabel = CLIENT_TENANT_ROLE_LABELS[t.role] ?? t.role;
                const cuiTag = t.isCuiBoundary ? " · CUI" : "";
                return (
                  <option key={t.tenantId} value={t.tenantId}>
                    {t.label || t.displayName || t.defaultDomain || t.tenantId} ({roleLabel}
                    {cuiTag})
                  </option>
                );
              })}
            </select>
          )}
        </div>
      )}

      {/* Raw M365 Tenant selector (shown when no client is active or as direct tenant picker) */}
      {tenants && (!activeClient || activeClientTenants.length < 2) && (
        <TenantSelector
          tenants={tenants}
          showFleetOption
          fleetOptionLabel="All tenants"
          onTenantChange={handleTenantChange}
        />
      )}

      {/* Admin-only (T-1002): shown to admins, and to anyone while demo mode is on so they can leave it. */}
      {mounted && (demoActive || canEnableDemo === true) && (
        <button
          type="button"
          data-testid="demo-mode-toggle"
          title={demoActive ? "Exit demo mode" : "Turn on demo mode (asks for confirmation)"}
          aria-pressed={demoActive}
          onClick={toggleDemo}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "6px",
            padding: "6px 12px",
            background: demoActive ? "var(--accent-soft)" : "var(--surface)",
            color: demoActive ? "var(--accent-text)" : "var(--text-soft)",
            border: `1px solid ${demoActive ? "var(--accent-border)" : "var(--border)"}`,
            borderRadius: "var(--radius, 6px)",
            fontSize: "12px",
            fontWeight: 600,
            cursor: "pointer",
            fontFamily: "var(--font-sans, system-ui, sans-serif)",
          }}
        >
          <span>Demo mode</span>
          {demoActive && <span>On</span>}
        </button>
      )}
    </div>
  );
}
