// T-1003 / UI-ID-23: tenant writes the server refused are surfaced, and a
// successful connection test says so.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import TenantsPage from "./page";

const TENANT = {
  id: "tenant-1",
  displayName: "Test Tenant",
  defaultDomain: null,
  source: "direct",
  status: "active",
  errorCount: 0,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function stubFetch(write: (init: RequestInit) => Response) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if ((init?.method ?? "GET") !== "GET") return write(init!);
      return json({ items: [TENANT] });
    }),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function clickRowAction(action: "test" | "exclude" | "remove"): Promise<void> {
  fireEvent.click(await screen.findByTestId(`action-${action}-tenant-1`));
}

describe("Tenants page write outcomes (T-1003)", () => {
  it("a refused exclude shows the BFF reason as an alert", async () => {
    stubFetch(() => json({ code: "forbidden", message: "not permitted to perform this action" }, 403));
    render(<TenantsPage />);

    await clickRowAction("exclude");

    const notice = await screen.findByTestId("tenants-notice");
    expect(notice.getAttribute("role")).toBe("alert");
    expect(notice.textContent).toMatch(/not permitted to perform this action/);
  });

  it("a refused delete is not silent", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    stubFetch(() => json({ code: "tenant.in_use", message: "tenant has scheduled runs" }, 409));
    render(<TenantsPage />);

    await clickRowAction("remove");

    expect((await screen.findByTestId("tenants-notice")).textContent).toMatch(/tenant has scheduled runs/);
  });

  it("a failed connection test (HTTP 200, success: false) names the failing service", async () => {
    stubFetch(() =>
      json({
        tenantId: "tenant-1",
        success: false,
        testedAt: "2026-12-17T00:00:00.000Z",
        services: [{ service: "graph", status: "fail", connected: false, error: "AADSTS700027" }],
      }),
    );
    render(<TenantsPage />);

    await clickRowAction("test");

    const notice = await screen.findByTestId("tenants-notice");
    expect(notice.getAttribute("role")).toBe("alert");
    expect(notice.textContent).toMatch(/graph: AADSTS700027/);
  });

  it("a successful connection test is reported", async () => {
    stubFetch(() => json({ tenantId: "tenant-1", success: true, testedAt: "2026-12-17T00:00:00.000Z", services: [] }));
    render(<TenantsPage />);

    await clickRowAction("test");

    const notice = await screen.findByTestId("tenants-notice");
    expect(notice.getAttribute("role")).toBe("status");
    expect(notice.textContent).toMatch(/Connection to Test Tenant succeeded/);
  });
});
