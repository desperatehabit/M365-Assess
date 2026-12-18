/** @vitest-environment jsdom */
// T-0998 (UI-CMP-03 / UI-CMP-04): a client-scoped worksheet, hub and SSP must never send a
// Client ID where a tenant ID is required, and must link tenant-only pages to a real tenant.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { defaultTenantEnvironmentProfile } from "@m365-assess/contracts/environment-profile";
import type { ScopeM365TenantsView } from "@m365-assess/contracts/clients";
import type { FrameworkCountsSummary, FrameworkHubView, FrameworkMeta, FrameworkWorksheetView } from "@m365-assess/contracts/frameworks";
import { FrameworksHub } from "./FrameworksHub";
import { FrameworkWorksheet } from "./FrameworkWorksheet";

const CLIENT = "cli_acme";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

afterEach(() => {
  cleanup();
});

const SUMMARY: FrameworkCountsSummary = {
  total: 0,
  inPlace: 0,
  inherited: 0,
  failed: 0,
  partial: 0,
  needsDecision: 0,
  acceptedRisk: 0,
  notApplicable: 0,
  autoNotApplicable: 0,
  notLicensed: 0,
  notAssessed: 0,
  automatedControls: 0,
  hybridControls: 0,
  manualControls: 0,
  applicableTotal: 0,
  readinessPercent: 0,
};

const CIS_M365: FrameworkMeta = {
  frameworkId: "cis-m365-v6",
  label: "CIS Microsoft 365 Foundations Benchmark v6.0.1",
  version: "6.0.1",
  description: "M365 benchmark.",
  scoringMethod: "profile-compliance",
  groupLabel: "section",
  totalCatalogControls: 0,
  profiles: [],
  dedicatedRoute: "/cis-benchmark",
};

const PROFILE = { ...defaultTenantEnvironmentProfile(CLIENT), isDefault: false };

const WORKSHEET: FrameworkWorksheetView = {
  framework: CIS_M365,
  tenantId: CLIENT,
  tenantName: "Acme",
  environmentProfile: PROFILE,
  latestRun: { id: "run-1", finishedAt: "2026-12-16T00:00:00.000Z", sections: ["Identity"] },
  groups: [],
  summary: SUMMARY,
  surfaceBreakdown: [],
  items: [],
  checkContexts: {},
  assessmentSections: ["Identity"],
};

const HUB: FrameworkHubView = {
  tenantId: CLIENT,
  tenantName: "Acme",
  environmentProfile: PROFILE,
  latestRun: null,
  frameworks: [
    {
      framework: CIS_M365,
      enrolled: false,
      enrolment: null,
      summary: SUMMARY,
      surfaceBreakdown: [],
    },
  ],
};

const SCOPE_TENANTS: ScopeM365TenantsView = {
  scopeId: CLIENT,
  kind: "client",
  clientId: CLIENT,
  tenants: [
    {
      tenantId: "tenant-comm",
      label: "Corporate M365",
      displayName: null,
      defaultDomain: null,
      role: "commercial",
      isPrimary: true,
      isCuiBoundary: false,
      inComplianceScope: true,
    },
    {
      tenantId: "tenant-gcch",
      label: "GCC High enclave",
      displayName: null,
      defaultDomain: null,
      role: "gcc-high",
      isPrimary: false,
      isCuiBoundary: true,
      inComplianceScope: true,
    },
  ],
  defaultTenantId: "tenant-gcch",
};

interface Recorded {
  readonly url: string;
  readonly body: string;
}

function recordingFetcher(routes: (url: string) => Response | undefined) {
  const requests: Recorded[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requests.push({ url, body: typeof init?.body === "string" ? init.body : "" });
    if (url.startsWith(`/v1/scopes/${CLIENT}/m365-tenants`)) return json(200, SCOPE_TENANTS);
    const routed = routes(url);
    if (routed) return routed;
    if (url.startsWith("/v1/remediation/plans?")) return json(200, { items: [] });
    if (url.includes("/remediation-allowlist")) return json(200, { tenantId: "x", checks: [] });
    return json(200, {});
  });
  return { fetcher, requests };
}

/** No tenant-only request may carry a Client ID. */
function expectNoClientIdAsTenant(requests: readonly Recorded[]): void {
  const tenantOnly = requests.filter(
    (r) => r.url.startsWith("/v1/remediation") || r.url.startsWith("/v1/runs") || r.url.includes("/remediation-"),
  );
  for (const r of tenantOnly) {
    expect(r.url, r.url).not.toContain("cli_");
    expect(r.body, r.url).not.toContain("cli_");
  }
}

describe("client-scoped compliance pages resolve real M365 tenants (T-0998)", () => {
  it("worksheet remediation targets the client's CUI enclave tenant, never the Client ID", async () => {
    const { fetcher, requests } = recordingFetcher((url) =>
      url.endsWith(`/frameworks/cis-m365-v6`) ? json(200, WORKSHEET) : undefined,
    );
    render(
      <FrameworkWorksheet tenantId={CLIENT} frameworkId="cis-m365-v6" canPlan canApply canCreateRun fetcher={fetcher} />,
    );

    await waitFor(() =>
      expect(requests.some((r) => r.url === "/v1/remediation/plans?tenantId=tenant-gcch&limit=1")).toBe(true),
    );
    expectNoClientIdAsTenant(requests);

    // Tenant-only links: the CIS benchmark gets the real tenant; the environment profile
    // is edited on the Client Hub.
    expect(screen.getByRole("link", { name: /Dedicated view/ }).getAttribute("href")).toBe(
      "/cis-benchmark?tenantId=tenant-gcch",
    );
    expect(screen.getByRole("link", { name: /Edit environment profile/ }).getAttribute("href")).toBe(
      `/clients/${CLIENT}?tab=environment`,
    );

    // A client with several tenants lets the user choose which one to remediate.
    fireEvent.change(screen.getByTestId("framework-m365-tenant-select"), { target: { value: "tenant-comm" } });
    await waitFor(() =>
      expect(requests.some((r) => r.url === "/v1/remediation/plans?tenantId=tenant-comm&limit=1")).toBe(true),
    );
    expect(screen.getByRole("link", { name: /Dedicated view/ }).getAttribute("href")).toBe(
      "/cis-benchmark?tenantId=tenant-comm",
    );
    expectNoClientIdAsTenant(requests);
  });

  it("disables remediation when the client resolves to no M365 tenant", async () => {
    const { fetcher, requests } = recordingFetcher((url) => {
      if (url.startsWith(`/v1/scopes/`)) return undefined;
      return url.endsWith(`/frameworks/cis-m365-v6`) ? json(200, WORKSHEET) : undefined;
    });
    const emptyFetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith(`/v1/scopes/${CLIENT}/m365-tenants`)) {
        return json(200, { ...SCOPE_TENANTS, tenants: [], defaultTenantId: null });
      }
      return fetcher(input, init);
    });
    render(
      <FrameworkWorksheet tenantId={CLIENT} frameworkId="cis-m365-v6" canPlan canApply canCreateRun fetcher={emptyFetcher} />,
    );
    expect(await screen.findByTestId("framework-m365-tenant-none")).toBeTruthy();
    expect(requests.some((r) => r.url.startsWith("/v1/remediation"))).toBe(false);
    expect(screen.getByRole("link", { name: /Dedicated view/ }).getAttribute("href")).toBe("/cis-benchmark");
  });

  it("hub links the CIS M365 dedicated view to a real tenant", async () => {
    const { fetcher } = recordingFetcher((url) => (url.endsWith(`/tenants/${CLIENT}/frameworks`) ? json(200, HUB) : undefined));
    render(<FrameworksHub tenantId={CLIENT} fetcher={fetcher} />);
    await waitFor(() => {
      const links = screen
        .getAllByRole("link")
        .map((a) => a.getAttribute("href") ?? "")
        .filter((href) => href.startsWith("/cis-benchmark"));
      expect(links).toEqual(["/cis-benchmark?tenantId=tenant-gcch"]);
    });
  });
});
