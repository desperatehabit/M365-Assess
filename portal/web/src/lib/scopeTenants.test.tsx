/** @vitest-environment jsdom */
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  dedicatedRouteHref,
  environmentProfileHref,
  pickDefaultM365TenantId,
  useScopeM365Tenant,
} from "./scopeTenants";

const link = (tenantId: string, extra: Partial<{ isPrimary: boolean; isCuiBoundary: boolean; inComplianceScope: boolean }> = {}) => ({
  tenantId,
  isPrimary: false,
  isCuiBoundary: false,
  inComplianceScope: true,
  ...extra,
});

describe("scope tenant helpers (T-0998)", () => {
  it("prefers the in-scope CUI enclave, then the primary tenant", () => {
    expect(pickDefaultM365TenantId([link("a", { isPrimary: true }), link("b", { isCuiBoundary: true })])).toBe("b");
    expect(
      pickDefaultM365TenantId([link("a", { isPrimary: true }), link("b", { isCuiBoundary: true, inComplianceScope: false })]),
    ).toBe("a");
    expect(pickDefaultM365TenantId([])).toBeNull();
  });

  it("links the environment profile to the Client Hub for a client scope", () => {
    expect(environmentProfileHref("cli_acme")).toBe("/clients/cli_acme?tab=environment");
    expect(environmentProfileHref("tenant-1")).toBe("/tenants/tenant-1?tab=environment");
  });

  it("sends /cis-benchmark a real tenant and other dedicated pages the scope", () => {
    expect(dedicatedRouteHref("/cis-benchmark", "cli_acme", "tenant-1")).toBe("/cis-benchmark?tenantId=tenant-1");
    expect(dedicatedRouteHref("/cis-benchmark", "cli_acme", "")).toBe("/cis-benchmark");
    expect(dedicatedRouteHref("/ssp", "cli_acme", "tenant-1")).toBe("/ssp?tenantId=cli_acme");
  });

  it("resolves a plain tenant scope to itself without a request", () => {
    const fetcher = vi.fn();
    const { result } = renderHook(() => useScopeM365Tenant("tenant-1", { fetcher: fetcher as unknown as typeof fetch }));
    expect(result.current.tenantId).toBe("tenant-1");
    expect(result.current.needsChoice).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("never yields a Client ID, even if the server lists one", async () => {
    const fetcher = vi.fn(async () =>
      new Response(
        JSON.stringify({
          scopeId: "cli_acme",
          kind: "client",
          clientId: "cli_acme",
          tenants: [
            { ...link("cli_acme", { isPrimary: true }), label: "", displayName: null, defaultDomain: null, role: null },
          ],
          defaultTenantId: "cli_acme",
        }),
        { status: 200 },
      ),
    );
    const { result } = renderHook(() => useScopeM365Tenant("cli_acme", { fetcher: fetcher as unknown as typeof fetch }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.tenantId).toBe("");
    expect(result.current.tenants).toEqual([]);
  });

  it("leaves remediation unresolved when the lookup fails", async () => {
    const fetcher = vi.fn(async () => new Response("{}", { status: 403 }));
    const { result } = renderHook(() => useScopeM365Tenant("cli_acme", { fetcher: fetcher as unknown as typeof fetch }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.tenantId).toBe("");
    expect(result.current.error).toMatch(/403/);
  });
});
