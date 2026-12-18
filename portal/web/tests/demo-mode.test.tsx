/** @vitest-environment jsdom */

// System-wide demo mode (T-0892, T-1002).
// Verifies: admin-only, confirmed, session-scoped opt-in; the legacy localStorage flag is
// ignored and removed; sign-out ends demo mode; demo IDs are purged from recents; the
// network guard answers every /v1 call locally (fixture or "not available in demo
// mode"), including EventSource streams and /v1 links; dataset coverage; theme tokens
// and PII safety.

import React, { useEffect, useState } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DEMO_DASHBOARD_PAYLOAD, DEMO_FLEET_PAYLOAD } from "../src/data/dashboard-demo";
import { DEMO_WRITE_MESSAGE, resolveDemoResponse } from "../src/data/demo-dataset";
import {
  DEMO_SESSION_KEY,
  DEMO_UNAVAILABLE_CODE,
  DEMO_UNAVAILABLE_EVENT,
  LEGACY_DEMO_MODE_STORAGE_KEY,
  SIGN_OUT_EVENT,
  fetchDemoCallerIdentity,
  hasDemoQueryParam,
  installDemoFetchInterceptor,
  isDemoFetchInterceptorInstalled,
  isDemoModeEnabled,
  navigateToApiUrl,
  notifySignOut,
  readDemoSession,
  shouldEndDemoSession,
  uninstallDemoFetchInterceptor,
  writeDemoModePreference,
  type DemoCallerCheck,
} from "../src/lib/demo-mode";
import { DemoBanner } from "../src/components/shell/DemoBanner";
import { DemoProvider, useDemoMode } from "../src/components/shell/DemoProvider";
import {
  CURRENT_TENANT_KEY,
  FAVORITE_TENANTS_KEY,
  RECENT_TENANTS_KEY,
  getCurrentTenantId,
  getRecentTenantIds,
  setCurrentTenantId,
} from "../src/lib/tenant-preference";
import { CURRENT_CLIENT_KEY } from "../src/lib/client-preference";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

import { TenantBar } from "../src/components/shell/TenantBar";

const ADMIN: DemoCallerCheck = {
  status: "ok",
  identity: { id: "demo-admin-01", roles: ["admin"], isAdmin: true },
};
const OPERATOR: DemoCallerCheck = {
  status: "ok",
  identity: { id: "demo-operator-01", roles: ["operator"], isAdmin: false },
};

let baselineFetch: ReturnType<typeof vi.fn>;
let meRoles: string[];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function resetStorage(): void {
  window.localStorage.clear();
  window.sessionStorage.clear();
}

beforeEach(() => {
  uninstallDemoFetchInterceptor();
  meRoles = ["admin"];
  baselineFetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url === "/v1/me") {
      return jsonResponse({ id: "demo-admin-01", roles: meRoles, permissions: [] });
    }
    return jsonResponse({ live: true, items: [] });
  });
  window.fetch = baselineFetch as unknown as typeof fetch;
  globalThis.fetch = baselineFetch as unknown as typeof fetch;
  resetStorage();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  uninstallDemoFetchInterceptor();
  resetStorage();
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
});

function apiCallsToNetwork(): string[] {
  return baselineFetch.mock.calls
    .map(([input]) => (typeof input === "string" ? input : input instanceof URL ? input.toString() : (input as Request).url))
    .filter((url) => url.includes("/v1"));
}

function renderShell(props: { reload?: () => void; checkCaller?: () => Promise<DemoCallerCheck> } = {}) {
  const reload = props.reload ?? vi.fn();
  render(
    <DemoProvider reload={reload} checkCaller={props.checkCaller}>
      <TenantBar />
      <DemoBanner />
    </DemoProvider>,
  );
  return { reload };
}

describe("Demo mode toggle: admin-only, confirmed, session-scoped (T-1002)", () => {
  it("never engages implicitly and never intercepts fetch in live mode", async () => {
    expect(hasDemoQueryParam()).toBe(false);
    expect(isDemoModeEnabled()).toBe(false);
    renderShell();
    await waitFor(() => expect(baselineFetch).toHaveBeenCalledWith("/v1/tenants?limit=200"));
    expect(isDemoFetchInterceptorInstalled()).toBe(false);
    expect(screen.queryByTestId("demo-banner")).toBeNull();
  });

  it("shows the toggle to an admin and hides it from a non-admin", async () => {
    renderShell({ checkCaller: async () => ADMIN });
    expect(await screen.findByTestId("demo-mode-toggle")).toBeTruthy();
    cleanup();

    renderShell({ checkCaller: async () => OPERATOR });
    await waitFor(() => expect(baselineFetch).toHaveBeenCalledWith("/v1/tenants?limit=200"));
    await act(async () => {});
    expect(screen.queryByTestId("demo-mode-toggle")).toBeNull();
  });

  it("reads the admin role from the real GET /v1/me", async () => {
    meRoles = ["operator"];
    expect(await fetchDemoCallerIdentity()).toEqual({
      status: "ok",
      identity: { id: "demo-admin-01", roles: ["operator"], isAdmin: false },
    });
    meRoles = ["superadmin"];
    const check = await fetchDemoCallerIdentity();
    expect(check.status === "ok" && check.identity.isAdmin).toBe(true);
    const signedOut = await fetchDemoCallerIdentity(vi.fn(async () => jsonResponse({}, 401)) as unknown as typeof fetch);
    expect(signedOut.status).toBe("unauthenticated");
  });

  it("refuses to turn demo mode on for a non-admin, even when asked through the context", async () => {
    let controls: ReturnType<typeof useDemoMode> | null = null;
    function Grab(): null {
      controls = useDemoMode();
      return null;
    }
    const reload = vi.fn();
    render(
      <DemoProvider reload={reload} checkCaller={async () => OPERATOR}>
        <Grab />
      </DemoProvider>,
    );
    act(() => controls!.setEnabled(true));
    expect((await screen.findByTestId("demo-confirm-denied")).textContent).toContain("Only portal admins");
    expect(screen.queryByTestId("demo-confirm-enable")).toBeNull();
    fireEvent.click(screen.getByTestId("demo-confirm-cancel"));
    expect(readDemoSession()).toBeNull();
    expect(isDemoFetchInterceptorInstalled()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("asks for confirmation, then stores the flag in sessionStorage only and reloads", async () => {
    const { reload } = renderShell({ checkCaller: async () => ADMIN });
    fireEvent.click(await screen.findByTestId("demo-mode-toggle"));

    expect(await screen.findByTestId("demo-confirm-body")).toBeTruthy();
    expect(readDemoSession()).toBeNull();
    expect(isDemoFetchInterceptorInstalled()).toBe(false);

    fireEvent.click(screen.getByTestId("demo-confirm-enable"));

    expect(readDemoSession()?.userId).toBe("demo-admin-01");
    expect(window.sessionStorage.getItem(DEMO_SESSION_KEY)).not.toBeNull();
    expect(window.localStorage.getItem(LEGACY_DEMO_MODE_STORAGE_KEY)).toBeNull();
    expect(isDemoFetchInterceptorInstalled()).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId("demo-banner")).toBeTruthy();

    // The demo tenant selection lives in sessionStorage, never in shared localStorage.
    expect(getCurrentTenantId()).toBe(DEMO_DASHBOARD_PAYLOAD.tenantId);
    expect(window.localStorage.getItem(CURRENT_TENANT_KEY)).toBeNull();
    expect(window.localStorage.getItem(RECENT_TENANTS_KEY)).toBeNull();
  });

  it("does nothing when the confirmation is cancelled", async () => {
    const { reload } = renderShell({ checkCaller: async () => ADMIN });
    fireEvent.click(await screen.findByTestId("demo-mode-toggle"));
    fireEvent.click(await screen.findByTestId("demo-confirm-cancel"));
    expect(readDemoSession()).toBeNull();
    expect(isDemoFetchInterceptorInstalled()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("ignores and removes a legacy localStorage demo flag", async () => {
    window.localStorage.setItem(LEGACY_DEMO_MODE_STORAGE_KEY, "true");
    expect(isDemoModeEnabled()).toBe(false);
    renderShell({ checkCaller: async () => ADMIN });
    expect(window.localStorage.getItem(LEGACY_DEMO_MODE_STORAGE_KEY)).toBeNull();
    expect(isDemoFetchInterceptorInstalled()).toBe(false);
    expect(screen.queryByTestId("demo-banner")).toBeNull();
    await waitFor(() => expect(baselineFetch).toHaveBeenCalledWith("/v1/tenants?limit=200"));
  });

  it("restores a demo session in the same tab with the guard installed before child effects", async () => {
    writeDemoModePreference(true, "demo-admin-01");
    function ChildProbe(): React.ReactElement {
      const [header, setHeader] = useState<string | null>(null);
      useEffect(() => {
        void fetch("/v1/runs").then((res) => setHeader(res.headers.get("X-M365-Demo")));
      }, []);
      return <span data-testid="child-demo-header">{header ?? "pending"}</span>;
    }
    const checkCaller = vi.fn(async () => ADMIN);
    render(
      <DemoProvider reload={vi.fn()} checkCaller={checkCaller}>
        <DemoBanner />
        <ChildProbe />
      </DemoProvider>,
    );
    expect(isDemoFetchInterceptorInstalled()).toBe(true);
    await waitFor(() => expect(screen.getByTestId("child-demo-header").textContent).toBe("true"));
    await waitFor(() => expect(checkCaller).toHaveBeenCalled());
    expect(readDemoSession()).not.toBeNull();
    expect(apiCallsToNetwork()).toEqual([]);
  });
});

describe("?demo=1 is a request, not a switch (T-1002)", () => {
  it("guards the network at once, asks for confirmation, and returns to live data on cancel", async () => {
    window.history.replaceState(null, "", "/runs?demo=1");
    function ChildProbe(): React.ReactElement {
      const [header, setHeader] = useState<string | null>(null);
      useEffect(() => {
        void fetch("/v1/runs").then((res) => setHeader(res.headers.get("X-M365-Demo")));
      }, []);
      return <span data-testid="child-demo-header">{header ?? "pending"}</span>;
    }
    const reload = vi.fn();
    render(
      <DemoProvider reload={reload} checkCaller={async () => ADMIN}>
        <ChildProbe />
      </DemoProvider>,
    );
    expect(isDemoModeEnabled()).toBe(false);
    expect(isDemoFetchInterceptorInstalled()).toBe(true);
    await waitFor(() => expect(screen.getByTestId("child-demo-header").textContent).toBe("true"));
    expect(await screen.findByTestId("demo-confirm-body")).toBeTruthy();

    fireEvent.click(screen.getByTestId("demo-confirm-cancel"));
    expect(isDemoFetchInterceptorInstalled()).toBe(false);
    expect(window.location.search).not.toContain("demo=1");
    expect(readDemoSession()).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(apiCallsToNetwork()).toEqual([]);
  });

  it("turns demo on after confirmation and drops the parameter", async () => {
    window.history.replaceState(null, "", "/dashboard?demo=1");
    const reload = vi.fn();
    render(
      <DemoProvider reload={reload} checkCaller={async () => ADMIN}>
        <DemoBanner />
      </DemoProvider>,
    );
    fireEvent.click(await screen.findByTestId("demo-confirm-enable"));
    expect(readDemoSession()).not.toBeNull();
    expect(window.location.search).not.toContain("demo=1");
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe("Leaving demo mode: sign-out and recents (T-1002)", () => {
  function seedDemoLeftovers(): void {
    window.localStorage.setItem(CURRENT_TENANT_KEY, "demo-tenant-sample-02");
    window.localStorage.setItem(
      RECENT_TENANTS_KEY,
      JSON.stringify(["demo-tenant-sample-02", "11111111-2222-3333-4444-555555555555", "demo-tenant-sample-01"]),
    );
    window.localStorage.setItem(FAVORITE_TENANTS_KEY, JSON.stringify(["demo-tenant-sample-03"]));
    window.localStorage.setItem("fleet-view-demo-tenant-sample-01", JSON.stringify({ tab: "x" }));
    window.localStorage.setItem(CURRENT_CLIENT_KEY, "cli_demo_contoso");
  }

  it("ends demo mode on sign-out and purges demo IDs", async () => {
    writeDemoModePreference(true, "demo-admin-01");
    setCurrentTenantId("demo-tenant-sample-01"); // session-scoped in demo mode
    seedDemoLeftovers();
    renderShell({ checkCaller: async () => ADMIN });
    expect(await screen.findByTestId("demo-banner")).toBeTruthy();

    act(() => {
      window.dispatchEvent(new CustomEvent(SIGN_OUT_EVENT));
    });

    expect(readDemoSession()).toBeNull();
    expect(window.sessionStorage.getItem(DEMO_SESSION_KEY)).toBeNull();
    expect(isDemoFetchInterceptorInstalled()).toBe(false);
    expect(screen.queryByTestId("demo-banner")).toBeNull();
    expect(window.sessionStorage.getItem(CURRENT_TENANT_KEY)).toBeNull();
    expect(window.localStorage.getItem(CURRENT_TENANT_KEY)).toBeNull();
    expect(getRecentTenantIds()).toEqual(["11111111-2222-3333-4444-555555555555"]);
  });

  it("notifySignOut clears the session flag even with no provider mounted", () => {
    writeDemoModePreference(true, "demo-admin-01");
    notifySignOut();
    expect(isDemoModeEnabled()).toBe(false);
  });

  it("ends a restored session when /v1/me says the user signed out", async () => {
    writeDemoModePreference(true, "demo-admin-01");
    const reload = vi.fn();
    renderShell({ reload, checkCaller: async () => ({ status: "unauthenticated" }) });
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(readDemoSession()).toBeNull();
    expect(isDemoFetchInterceptorInstalled()).toBe(false);
  });

  it("ends a restored session for a different or non-admin user, keeps it when the BFF is unreachable", () => {
    const session = { userId: "demo-admin-01", enabledAt: "2026-01-01T00:00:00.000Z" };
    expect(shouldEndDemoSession({ status: "unauthenticated" }, session)).toBe(true);
    expect(shouldEndDemoSession(OPERATOR, session)).toBe(true);
    expect(
      shouldEndDemoSession({ status: "ok", identity: { id: "demo-admin-02", roles: ["admin"], isAdmin: true } }, session),
    ).toBe(true);
    expect(shouldEndDemoSession(ADMIN, session)).toBe(false);
    expect(shouldEndDemoSession({ status: "unavailable" }, session)).toBe(false);
  });

  it("purges demo tenant IDs from recents, favourites and the current tenant on Exit demo mode", async () => {
    writeDemoModePreference(true, "demo-admin-01");
    seedDemoLeftovers();
    const { reload } = renderShell({ checkCaller: async () => ADMIN });
    fireEvent.click(await screen.findByTestId("exit-demo-mode-button"));

    expect(readDemoSession()).toBeNull();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(isDemoFetchInterceptorInstalled()).toBe(false);
    expect(window.fetch).toBe(baselineFetch);
    expect(getRecentTenantIds()).toEqual(["11111111-2222-3333-4444-555555555555"]);
    expect(window.localStorage.getItem(FAVORITE_TENANTS_KEY)).toBeNull();
    expect(window.localStorage.getItem(CURRENT_TENANT_KEY)).toBeNull();
    expect(window.localStorage.getItem("fleet-view-demo-tenant-sample-01")).toBeNull();
    expect(window.localStorage.getItem(CURRENT_CLIENT_KEY)).toBeNull();
  });

  it("purges demo leftovers on load in live mode", async () => {
    seedDemoLeftovers();
    renderShell({ checkCaller: async () => OPERATOR });
    expect(getRecentTenantIds()).toEqual(["11111111-2222-3333-4444-555555555555"]);
    expect(window.localStorage.getItem(CURRENT_TENANT_KEY)).toBeNull();
    await waitFor(() => expect(baselineFetch).toHaveBeenCalledWith("/v1/tenants?limit=200"));
  });
});

describe("Demo network guard (T-1002)", () => {
  it.each([
    "/v1/frameworks/coverage-gaps",
    "/v1/remediation/plans",
    "/v1/integrations/rmm/connections",
    "/v1/audit",
    "/v1/tenants/demo-tenant-sample-01/evidence",
    "/v1/tenants/demo-tenant-sample-01/poam",
  ])("answers unmatched GET %s locally with a 'not available in demo mode' result", async (path) => {
    installDemoFetchInterceptor();
    const events: string[] = [];
    const onUnavailable = (event: Event): void => {
      events.push((event as CustomEvent<{ path: string }>).detail.path);
    };
    window.addEventListener(DEMO_UNAVAILABLE_EVENT, onUnavailable);
    const res = await window.fetch(path);
    window.removeEventListener(DEMO_UNAVAILABLE_EVENT, onUnavailable);
    expect(res.status).toBe(404);
    expect(res.headers.get("X-M365-Demo")).toBe("true");
    expect(res.headers.get("X-M365-Demo-Unavailable")).toBe("true");
    const body = (await res.json()) as { code: string; message: string };
    expect(body.code).toBe(DEMO_UNAVAILABLE_CODE);
    expect(body.message).toContain("Not available in demo mode");
    expect(events).toEqual([path]);
    expect(baselineFetch).not.toHaveBeenCalled();
  });

  it("answers the shell job tray with an empty queue", async () => {
    installDemoFetchInterceptor();
    const res = await window.fetch("/v1/jobs");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ activeCount: 0, queuedCount: 0, active: [], queued: [], recent: [] });
    expect(baselineFetch).not.toHaveBeenCalled();
  });

  it("serves the compliance overview fixtures (frameworks hub and fleet matrix)", async () => {
    installDemoFetchInterceptor();
    const fleet = await window.fetch("/v1/frameworks/fleet?frameworkIds=cmmc");
    expect(fleet.status).toBe(200);
    const fleetBody = (await fleet.json()) as { tenants: Array<{ tenantId: string }>; frameworks: unknown[] };
    expect(fleetBody.tenants.map((t) => t.tenantId)).toEqual(DEMO_FLEET_PAYLOAD.items.map((t) => t.tenantId));
    expect(fleetBody.frameworks.length).toBeGreaterThan(0);

    const hub = await window.fetch("/v1/tenants/cli_demo_contoso/frameworks");
    expect(hub.status).toBe(200);
    const hubBody = (await hub.json()) as { tenantId: string; frameworks: unknown[] };
    expect(hubBody.tenantId).toBe("cli_demo_contoso");
    expect(hubBody.frameworks.length).toBe(2);
    expect(baselineFetch).not.toHaveBeenCalled();
  });

  it("intercepts relative, absolute, URL and Request inputs; non-/v1 requests pass through", async () => {
    installDemoFetchInterceptor();
    const relRes = await window.fetch("/v1/tenants");
    expect(relRes.headers.get("X-M365-Demo")).toBe("true");
    const absRes = await window.fetch("http://127.0.0.1:8080/v1/dashboard");
    expect(await absRes.json()).toEqual(DEMO_FLEET_PAYLOAD);
    const urlObjRes = await window.fetch(new URL("http://localhost:3000/v1/health"));
    expect(urlObjRes.headers.get("X-M365-Demo")).toBe("true");
    const reqRes = await window.fetch(new Request("http://localhost:3000/v1/does-not-exist", { method: "GET" }));
    expect(reqRes.status).toBe(404);
    expect(apiCallsToNetwork()).toEqual([]);

    const nonApiRes = await window.fetch("/api/auth/session");
    expect(baselineFetch).toHaveBeenCalledWith("/api/auth/session", undefined);
    expect(await nonApiRes.json()).toEqual({ live: true, items: [] });

    uninstallDemoFetchInterceptor();
    expect(window.fetch).toBe(baselineFetch);
  });

  it("keeps every write method and unusual methods off the network", async () => {
    installDemoFetchInterceptor();
    const writeCases: Array<{ url: string; method: string; expectedStatus: number }> = [
      { url: "/v1/tenants", method: "POST", expectedStatus: 200 },
      { url: "/v1/runs", method: "POST", expectedStatus: 202 },
      { url: "/v1/settings", method: "PUT", expectedStatus: 200 },
      { url: "/v1/baselines/bl-demo-001", method: "PATCH", expectedStatus: 200 },
      { url: "/v1/custom-tests/ct-demo-01", method: "DELETE", expectedStatus: 200 },
      { url: "http://127.0.0.1:8080/v1/remediation/plans", method: "POST", expectedStatus: 202 },
    ];
    for (const testCase of writeCases) {
      const res = testCase.url.startsWith("http")
        ? await window.fetch(new Request(testCase.url, { method: testCase.method }))
        : await window.fetch(testCase.url, { method: testCase.method });
      expect(res.status).toBe(testCase.expectedStatus);
      expect(res.headers.get("X-M365-Demo")).toBe("true");
      const body = (await res.json()) as { demo: boolean; persisted: boolean; message: string };
      expect(body.demo).toBe(true);
      expect(body.persisted).toBe(false);
      expect(body.message).toBe(DEMO_WRITE_MESSAGE);
    }
    const options = await window.fetch("/v1/tenants", { method: "OPTIONS" });
    expect(options.status).toBe(404);
    const head = await window.fetch("/v1/tenants", { method: "HEAD" });
    expect(head.headers.get("X-M365-Demo")).toBe("true");
    expect(baselineFetch).not.toHaveBeenCalled();
  });

  it("replaces /v1 EventSource streams with an inert stand-in", () => {
    const opened: string[] = [];
    class FakeEventSource {
      constructor(readonly url: string) {
        opened.push(url);
      }
      close(): void {}
    }
    (window as unknown as { EventSource: unknown }).EventSource = FakeEventSource;
    installDemoFetchInterceptor();
    const stream = new window.EventSource("/v1/runs/run-demo-sample-001/events");
    expect(stream.readyState).toBe(0);
    stream.close();
    expect(stream.readyState).toBe(2);
    new window.EventSource("https://events.example.invalid/feed");
    expect(opened).toEqual(["https://events.example.invalid/feed"]);
    uninstallDemoFetchInterceptor();
    expect((window as unknown as { EventSource: unknown }).EventSource).toBe(FakeEventSource);
    delete (window as unknown as { EventSource?: unknown }).EventSource;
  });

  it("cancels clicks on /v1 download links but not on other links", () => {
    installDemoFetchInterceptor();
    const api = document.createElement("a");
    api.href = "/v1/reports/rpt-demo-01/download";
    const other = document.createElement("a");
    other.href = "#reports";
    document.body.append(api, other);
    const apiClick = new MouseEvent("click", { bubbles: true, cancelable: true });
    api.dispatchEvent(apiClick);
    expect(apiClick.defaultPrevented).toBe(true);
    const otherClick = new MouseEvent("click", { bubbles: true, cancelable: true });
    other.dispatchEvent(otherClick);
    expect(otherClick.defaultPrevented).toBe(false);
    api.remove();
    other.remove();
  });

  it("does not navigate to /v1 download URLs in demo mode", () => {
    const assign = vi.fn();
    navigateToApiUrl("/v1/backups/bk-demo-01/download", assign);
    expect(assign).toHaveBeenCalledTimes(1);
    writeDemoModePreference(true, "demo-admin-01");
    assign.mockClear();
    navigateToApiUrl("/v1/backups/bk-demo-01/download", assign);
    expect(assign).not.toHaveBeenCalled();
  });

  it("shows a 'not available in demo mode' notice on the banner", async () => {
    writeDemoModePreference(true, "demo-admin-01");
    renderShell({ checkCaller: async () => ADMIN });
    expect(await screen.findByTestId("demo-banner")).toBeTruthy();
    await act(async () => {
      await window.fetch("/v1/tenants/demo-tenant-sample-01/ssp");
    });
    expect((await screen.findByTestId("demo-unavailable-notice")).textContent).toContain(
      "not available in demo mode",
    );
  });

  it("provides safe defaults (toggle hidden) when TenantBar renders outside DemoProvider", async () => {
    function Probe(): React.ReactElement {
      const demo = useDemoMode();
      return <span data-testid="probe">{String(demo.enabled)}</span>;
    }
    render(
      <>
        <Probe />
        <TenantBar />
      </>,
    );
    expect(screen.getByTestId("probe").textContent).toBe("false");
    await waitFor(() => expect(baselineFetch).toHaveBeenCalledWith("/v1/tenants?limit=200"));
    expect(screen.queryByTestId("demo-mode-toggle")).toBeNull();
  });
});

describe("Demo dataset route coverage across AppNav areas (T-0892)", () => {
  it("reuses DEMO_DASHBOARD_PAYLOAD and DEMO_FLEET_PAYLOAD directly", () => {
    const fleet = resolveDemoResponse("/v1/dashboard", "GET");
    expect(fleet?.status).toBe(200);
    expect(fleet?.body).toBe(DEMO_FLEET_PAYLOAD);

    const tenantDash = resolveDemoResponse(`/v1/dashboard/${DEMO_DASHBOARD_PAYLOAD.tenantId}`, "GET");
    expect(tenantDash?.status).toBe(200);
    expect(tenantDash?.body).toBe(DEMO_DASHBOARD_PAYLOAD);
  });

  it("returns null for non-/v1/* URLs", () => {
    expect(resolveDemoResponse("/dashboard", "GET")).toBeNull();
    expect(resolveDemoResponse("/_next/static/chunk.js", "GET")).toBeNull();
    expect(resolveDemoResponse("https://example.org/other", "POST")).toBeNull();
  });

  it.each([
    // Overview
    "/v1/dashboard",
    "/v1/dashboard/layout",
    "/v1/dashboard/widgets",
    "/v1/dashboard/demo-tenant-sample-01",
    // Tenants
    "/v1/tenants",
    "/v1/tenants/demo-tenant-sample-01",
    "/v1/tenants/demo-tenant-sample-01/credential",
    "/v1/tenants/demo-tenant-sample-01/variables",
    "/v1/tenants/demo-tenant-sample-01/audit",
    "/v1/tenant-groups",
    "/v1/tenant-variables",
    "/v1/variables",
    "/v1/gdap",
    "/v1/gdap/relationships",
    // Assessments
    "/v1/runs",
    "/v1/runs/run-demo-sample-001",
    "/v1/runs/run-demo-sample-001/results",
    "/v1/runs/run-demo-sample-001/artifacts",
    "/v1/reports",
    "/v1/report-templates",
    "/v1/remediation/plans/plan-demo-001",
    "/v1/remediation/instructions/ENTRA-MFA-001",
    "/v1/remediation/history?tenantId=demo-tenant-sample-01",
    // Standards & drift
    "/v1/standards/templates",
    "/v1/standards/catalog",
    "/v1/standards/alignment?view=summary",
    "/v1/standards/compare/demo-tenant-sample-01",
    "/v1/drift/demo-tenant-sample-01",
    "/v1/drift/demo-tenant-sample-01/report",
    "/v1/baselines",
    "/v1/baselines/fleet",
    "/v1/baselines/catalog",
    "/v1/baselines/bl-demo-001",
    // Identity
    "/v1/tenants/demo-tenant-sample-01/users",
    "/v1/user-templates",
    "/v1/tenants/demo-tenant-sample-01/groups",
    "/v1/tenants/demo-tenant-sample-01/groups/usage?inactiveDaysThreshold=90",
    "/v1/group-templates",
    "/v1/tenants/demo-tenant-sample-01/mfa-report",
    "/v1/tenants/demo-tenant-sample-01/auth-methods-policy",
    "/v1/tenants/demo-tenant-sample-01/registration-campaign",
    "/v1/tenants/demo-tenant-sample-01/role-assignments",
    "/v1/tenants/demo-tenant-sample-01/pim",
    "/v1/pim-settings-templates",
    "/v1/tenants/demo-tenant-sample-01/jit-grants",
    "/v1/jit-templates",
    // Conditional Access
    "/v1/tenants/demo-tenant-sample-01/ca/policies",
    "/v1/ca-templates",
    "/v1/tenants/demo-tenant-sample-01/ca/report-only",
    "/v1/tenants/demo-tenant-sample-01/ca/coverage",
    "/v1/tenants/demo-tenant-sample-01/ca/history",
    "/v1/tenants/demo-tenant-sample-01/ca/named-locations",
    // Intune & Devices
    "/v1/tenants/demo-tenant-sample-01/intune/configuration",
    "/v1/tenants/demo-tenant-sample-01/intune/compliance",
    "/v1/tenants/demo-tenant-sample-01/intune/app-protection",
    "/v1/tenants/demo-tenant-sample-01/intune/compare?left=a&right=b",
    "/v1/intune-templates",
    "/v1/tenants/demo-tenant-sample-01/intune/assignment-filters",
    "/v1/intune-assignment-filter-templates",
    "/v1/tenants/demo-tenant-sample-01/intune/reusable-settings",
    "/v1/intune-reusable-setting-templates",
    "/v1/tenants/demo-tenant-sample-01/devices",
    "/v1/tenants/demo-tenant-sample-01/devices/dev-demo-01",
    "/v1/tenants/demo-tenant-sample-01/apps",
    "/v1/tenants/demo-tenant-sample-01/apps/queue",
    "/v1/app-templates",
    "/v1/tenants/demo-tenant-sample-01/autopilot/devices",
    "/v1/tenants/demo-tenant-sample-01/autopilot/profiles",
    "/v1/tenants/demo-tenant-sample-01/enrollment-profiles",
    "/v1/tenants/demo-tenant-sample-01/apps/status?view=all",
    // Automation
    "/v1/schedules",
    "/v1/schedules/system",
    "/v1/scripts",
    "/v1/health",
    "/v1/diagnostics",
    // Defender
    "/v1/tenants/demo-tenant-sample-01/defender/status",
    "/v1/tenants/demo-tenant-sample-01/defender/mde-onboarding",
    "/v1/tenants/demo-tenant-sample-01/defender/vulnerabilities",
    "/v1/tenants/demo-tenant-sample-01/defender/cve-exceptions",
    // Email
    "/v1/tenants/demo-tenant-sample-01/mailboxes",
    "/v1/tenants/demo-tenant-sample-01/deleted-mailboxes",
    "/v1/tenants/demo-tenant-sample-01/mailbox-reports?report=statistics",
    "/v1/tenants/demo-tenant-sample-01/retention/policies",
    "/v1/tenants/demo-tenant-sample-01/retention/tags",
    "/v1/tenants/demo-tenant-sample-01/vacation-schedules",
    "/v1/tenants/demo-tenant-sample-01/connectors",
    "/v1/tenants/demo-tenant-sample-01/transport-rules",
    "/v1/tenants/demo-tenant-sample-01/filters/spam",
    "/v1/tenants/demo-tenant-sample-01/quarantine-policies",
    "/v1/tenants/demo-tenant-sample-01/quarantine",
    "/v1/tenants/demo-tenant-sample-01/allow-block",
    "/v1/tenants/demo-tenant-sample-01/contacts",
    "/v1/tenants/demo-tenant-sample-01/resources/rooms",
    "/v1/tenants/demo-tenant-sample-01/mail/encryption",
    // Collaboration
    "/v1/tenants/demo-tenant-sample-01/sharepoint/sites",
    "/v1/tenants/demo-tenant-sample-01/sharepoint/recyclebin",
    "/v1/tenants/demo-tenant-sample-01/sharepoint/sites/spo-site-demo-01/browse",
    "/v1/tenants/demo-tenant-sample-01/sharepoint/sites/spo-site-demo-01/storage",
    "/v1/tenants/demo-tenant-sample-01/onedrive",
    "/v1/tenants/demo-tenant-sample-01/teams",
    "/v1/tenants/demo-tenant-sample-01/teams/activity",
    "/v1/tenants/demo-tenant-sample-01/teams/lis",
    "/v1/tenants/demo-tenant-sample-01/teams/voice/numbers",
    "/v1/tenants/demo-tenant-sample-01/sharing/report",
    "/v1/tenants/demo-tenant-sample-01/sharing/permissions",
    "/v1/tenants/demo-tenant-sample-01/sharing/external-users",
    "/v1/tenants/demo-tenant-sample-01/mailbox-permissions",
    // Security & compliance
    "/v1/tenants/demo-tenant-sample-01/purview/dlp",
    "/v1/tenants/demo-tenant-sample-01/purview/labels",
    "/v1/tenants/demo-tenant-sample-01/purview/retention",
    "/v1/tenants/demo-tenant-sample-01/safelinks",
    "/v1/tenants/demo-tenant-sample-01/purview/sits",
    "/v1/compliance-templates",
    "/v1/secure-score/fleet",
    "/v1/tenants/demo-tenant-sample-01/secure-score",
    "/v1/tenants/demo-tenant-sample-01/audit/directory",
    "/v1/tenants/demo-tenant-sample-01/audit/coverage",
    "/v1/tenants/demo-tenant-sample-01/webhooks",
    "/v1/tenants/demo-tenant-sample-01/audit/exclusion-windows",
    "/v1/incidents",
    "/v1/tenants/demo-tenant-sample-01/alerts",
    "/v1/check-alerts",
    "/v1/test-packs",
    "/v1/custom-tests",
    "/v1/template-repos",
    // Administration
    "/v1/alert-rules",
    "/v1/alert-events",
    "/v1/notifications",
    "/v1/tenants/demo-tenant-sample-01/licenses",
    "/v1/license-pricing",
    "/v1/tenants/demo-tenant-sample-01/domains",
    "/v1/backups",
    "/v1/backup-settings",
    "/v1/settings",
    "/v1/branding",
    "/v1/feature-flags",
    "/v1/logbook",
    "/v1/preferences",
    "/v1/me",
    "/v1/users",
    "/v1/roles",
    "/v1/api-clients",
    "/v1/openapi.json",
    "/v1/template-library",
    "/v1/graph-presets",
    "/v1/tenant-lookup?domain=contoso.demo.example.com",
    "/v1/domain-check?domain=contoso.demo.example.com",
    "/v1/geoip/192.0.2.1",
    "/v1/tenants/demo-tenant-sample-01/consent-requests",
    "/v1/tenants/demo-tenant-sample-01/copilot/settings",
    "/v1/tenants/demo-tenant-sample-01/shadow-ai",
    "/v1/integrations",
  ])("resolves GET %s with status 200", (endpoint) => {
    const resolved = resolveDemoResponse(endpoint, "GET");
    expect(resolved, `missing demo handler for ${endpoint}`).not.toBeNull();
    expect(resolved!.status).toBe(200);
    expect(resolved!.body).toBeDefined();
  });
});

describe("Theme tokens and PII safety (T-0892)", () => {
  it("contains zero hardcoded colour literals in all demo-mode UI and data modules", () => {
    const files = [
      "src/data/demo-dataset.ts",
      "src/data/demo-compliance.ts",
      "src/lib/demo-mode.ts",
      "src/lib/demo-session.ts",
      "src/components/shell/DemoProvider.tsx",
      "src/components/shell/DemoBanner.tsx",
      "src/components/shell/TenantBar.tsx",
      "src/app/layout.tsx",
    ];
    const rootDir = process.cwd();
    for (const file of files) {
      const code = readFileSync(join(rootDir, file), "utf8");
      expect(code, `${file} contains hex color literal`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(code, `${file} contains rgb color literal`).not.toMatch(/\brgba?\s*\(/i);
      expect(code, `${file} contains hsl color literal`).not.toMatch(/\bhsla?\s*\(/i);
    }
  });

  it("uses only reserved documentation domains in demo-dataset.ts", () => {
    const content = readFileSync(join(process.cwd(), "src/data/demo-dataset.ts"), "utf8");
    const emailMatches = content.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) ?? [];
    expect(emailMatches.length).toBeGreaterThan(0);
    for (const email of emailMatches) {
      expect(email).toMatch(/\.(example|example\.com|invalid)$/);
    }
  });
});
