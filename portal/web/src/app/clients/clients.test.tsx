import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ClientsPage from "./page";
import ClientDetailPage from "./[id]/page";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const SAMPLE_CLIENT = {
  id: "cli_acme",
  displayName: "Acme Defense Corp",
  legalName: "Acme Defense Corp LLC",
  status: "active",
  serviceTier: "CMMC L2",
  industry: "Aerospace",
  primaryContactName: "Jane Doe",
  primaryContactEmail: "jane@acme.example",
  primaryContactPhone: "555-0100",
  securityContactName: "Bob Sec",
  securityContactEmail: "sec@acme.example",
  defaultPolicyApproverName: "Jane Doe",
  defaultPolicyApproverTitle: "VP Ops",
  sites: [{ id: "hq", name: "HQ Plant", cityState: "Huntsville, AL", isPrimary: true }],
  tags: ["cmmc-l2"],
  notes: "Commercial + GCC High enclave.",
  createdBy: "admin",
  createdAt: "2026-12-14T12:00:00.000Z",
  updatedAt: "2026-12-14T12:00:00.000Z",
  deletedAt: null,
  tenants: [
    {
      clientId: "cli_acme",
      tenantId: "t-comm",
      label: "Corporate M365",
      role: "commercial",
      isPrimary: true,
      inComplianceScope: true,
      isCuiBoundary: false,
      linkedBy: "admin",
      linkedAt: "2026-12-14T12:00:00.000Z",
      updatedAt: "2026-12-14T12:00:00.000Z",
      displayName: "Acme Commercial",
      defaultDomain: "acme.com",
      environment: "global",
    },
    {
      clientId: "cli_acme",
      tenantId: "t-gcch",
      label: "GCC High CUI Enclave",
      role: "gcc-high",
      isPrimary: false,
      inComplianceScope: true,
      isCuiBoundary: true,
      linkedBy: "admin",
      linkedAt: "2026-12-14T12:00:00.000Z",
      updatedAt: "2026-12-14T12:00:00.000Z",
      displayName: "Acme GCC High",
      defaultDomain: "acmegov.us",
      environment: "gcc-high",
    },
  ],
  frameworkScopes: [],
  counts: {
    tenantCount: 2,
    deviceCount: 14,
    agentCount: 4,
    activeAgentCount: 4,
    rmmMapCount: 1,
    enrolledFrameworkCount: 2,
    policyCount: 10,
    openPoamCount: 3,
    evidenceCount: 25,
  },
};

describe("Clients pages", () => {
  it("renders multi-tenant clients and CUI enclave badges in the Clients directory", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ items: [SAMPLE_CLIENT], total: 1 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    render(<ClientsPage />);
    await waitFor(() => expect(screen.getByTestId("client-row-cli_acme")).toBeDefined());
    expect(screen.getByText("Acme Defense Corp")).toBeDefined();
    expect(screen.getByText("Corporate M365")).toBeDefined();
    expect(screen.getByText("GCC High CUI Enclave")).toBeDefined();
    expect(screen.getByText(/GCC High · CUI/)).toBeDefined();
  });

  it("renders the Client Hub and switches to the M365 Tenants & Enclaves tab", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/v1/clients/cli_acme")) {
          return new Response(JSON.stringify(SAMPLE_CLIENT), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (url.includes("/v1/clients")) {
          return new Response(JSON.stringify({ items: [SAMPLE_CLIENT], total: 1 }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );

    render(<ClientDetailPage params={{ id: "cli_acme" }} />);
    await waitFor(() => expect(screen.getByTestId("client-detail-page")).toBeDefined());

    fireEvent.click(screen.getByRole("tab", { name: /M365 Tenants & Enclaves/ }));
    expect(screen.getByTestId("linked-tenant-t-comm")).toBeDefined();
    expect(screen.getByTestId("linked-tenant-t-gcch")).toBeDefined();
    expect(screen.getByTestId("onboard-tenant-into-client")).toBeDefined();
  });
});
