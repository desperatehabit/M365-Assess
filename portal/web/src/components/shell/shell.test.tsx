import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setCurrentTenantId } from "../../lib/tenant-preference";
import { resolveTenantId, useCurrentTenantId } from "../../lib/useCurrentTenant";
import { MODE_KEY, THEME_BOOT_SCRIPT, THEME_KEY, getStoredTheme } from "../../lib/theme";
import { NAV_GROUPS, activeHref } from "./AppNav";
import { RequireTenant } from "./RequireTenant";
import { ThemeSwitcher } from "./ThemeSwitcher";

const navMock = vi.hoisted(() => ({
  pathname: "/dashboard",
  push: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => navMock.pathname,
  useRouter: () => ({ push: navMock.push, replace: navMock.replace }),
}));

import { TenantBar } from "./TenantBar";

afterEach(() => {
  cleanup();
  setCurrentTenantId(null);
  navMock.pathname = "/dashboard";
  navMock.push.mockReset();
  navMock.replace.mockReset();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

describe("AppNav", () => {
  it("marks the longest matching item active", () => {
    expect(activeHref("/standards")).toBe("/standards");
    expect(activeHref("/standards/alignment")).toBe("/standards/alignment");
    expect(activeHref("/standards/tpl-1/edit")).toBe("/standards");
    expect(activeHref("/runs/new")).toBe("/runs");
    expect(activeHref("/runsx")).toBeNull();
  });

  it("links the EPIC-017 app pages, with the queue winning over its parent (T-0844)", () => {
    expect(activeHref("/intune/applications")).toBe("/intune/applications");
    expect(activeHref("/intune/applications/upload")).toBe("/intune/applications");
    expect(activeHref("/intune/applications/queue")).toBe("/intune/applications/queue");
    expect(activeHref("/intune/status")).toBe("/intune/status");
    expect(activeHref("/intune/applications/templates")).toBe("/intune/applications/templates");
    expect(activeHref("/intune/autopilot/add")).toBe("/intune/autopilot");
    expect(activeHref("/intune/autopilot/profiles")).toBe("/intune/autopilot/profiles");
    expect(activeHref("/intune/enrollment")).toBe("/intune/enrollment");
  });

  it("links each page once", () => {
    const hrefs = NAV_GROUPS.flatMap((group) => group.items.map((item) => item.href));
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("covers the post-EPIC-018 feature areas (T-0887)", () => {
    const byLabel = new Map(NAV_GROUPS.map((group) => [group.label, group.items]));
    const hrefs = (label: string): readonly string[] =>
      (byLabel.get(label) ?? []).map((item) => item.href);

    expect(hrefs("Defender")).toEqual(
      expect.arrayContaining([
        "/security/defender",
        "/security/defender/onboarding",
        "/security/defender/vulnerabilities",
        "/security/defender/cve",
      ]),
    );
    expect(hrefs("Intune")).toContain("/intune/reusable-settings");
    expect(hrefs("Email")).toEqual(
      expect.arrayContaining([
        "/email/mailboxes",
        "/email/mailboxes/deleted",
        "/email/transport/connectors",
        "/email/spamfilter",
        "/email/quarantine",
        "/email/contacts",
        "/email/resources",
        "/tools/email/message-trace",
      ]),
    );
    expect(hrefs("Collaboration")).toEqual(
      expect.arrayContaining([
        "/sharepoint/sites",
        "/teams",
        "/teams/voice",
        "/sharing/permissions",
      ]),
    );
    expect(hrefs("Security & compliance")).toEqual(
      expect.arrayContaining([
        "/compliance/dlp",
        "/compliance/labels",
        "/compliance/safelinks",
        "/secure-score",
        "/audit-logs/manual",
        "/incidents",
      ]),
    );
    expect(hrefs("Assessments")).toEqual(
      expect.arrayContaining(["/test-packs", "/custom-tests", "/catalog"]),
    );
    expect(hrefs("Tenant administration")).toEqual(
      expect.arrayContaining([
        "/tenant-administration/alerts",
        "/settings/notifications",
        "/tenant/reports/license",
        "/domains",
        "/backup",
      ]),
    );
    expect(hrefs("Platform admin")).toEqual(
      expect.arrayContaining([
        "/settings/branding",
        "/settings/features",
        "/logbook",
        "/preferences",
        "/portal-users",
        "/api-clients",
        "/api-docs",
        "/templates",
        "/tools/graph-explorer",
      ]),
    );
  });

  it("resolves active items in the new sections", () => {
    expect(activeHref("/intune/reusable-settings")).toBe("/intune/reusable-settings");
    expect(activeHref("/security/defender/onboarding")).toBe("/security/defender/onboarding");
    expect(activeHref("/email/mailboxes/deleted")).toBe("/email/mailboxes/deleted");
    expect(activeHref("/teams/voice")).toBe("/teams/voice");
    expect(activeHref("/audit-logs/webhooks")).toBe("/audit-logs/webhooks");
    expect(activeHref("/settings/branding")).toBe("/settings/branding");
  });
});

describe("tenant selection", () => {
  function Probe(): React.ReactElement {
    return <span data-testid="tenant">{useCurrentTenantId() ?? "none"}</span>;
  }

  it("follows the tenant chosen in the shell", () => {
    render(<Probe />);
    expect(screen.getByTestId("tenant").textContent).toBe("none");
    act(() => setCurrentTenantId("t-a"));
    expect(screen.getByTestId("tenant").textContent).toBe("t-a");
  });

  it("prefers ?tenantId= over the shell selection", () => {
    expect(resolveTenantId("t-query", "t-shell")).toBe("t-query");
    expect(resolveTenantId(null, "t-shell")).toBe("t-shell");
    expect(resolveTenantId("  ", null)).toBe("");
  });

  it("gates tenant content until a tenant is chosen", () => {
    const { rerender } = render(
      <RequireTenant tenantId="">
        <span data-testid="content" />
      </RequireTenant>,
    );
    expect(screen.getByTestId("require-tenant")).toBeDefined();
    expect(screen.queryByTestId("content")).toBeNull();
    rerender(
      <RequireTenant tenantId="t-a">
        <span data-testid="content" />
      </RequireTenant>,
    );
    expect(screen.getByTestId("content")).toBeDefined();
  });

  it("navigates TenantBar to the newly selected tenant on /dashboard/:tenantId", async () => {
    navMock.pathname = "/dashboard/tenant-a";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            items: [
              { id: "tenant-a", displayName: "Tenant A" },
              { id: "tenant-b", displayName: "Tenant B" },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
    );

    render(<TenantBar />);
    await waitFor(() => expect(screen.getByTestId("tenant-selector-trigger")).toBeDefined());

    fireEvent.click(screen.getByTestId("tenant-selector-trigger"));
    fireEvent.click(screen.getByTestId("tenant-item-tenant-b"));

    expect(navMock.push).toHaveBeenCalledWith("/dashboard/tenant-b");
  });

  it("updates ?tenantId= in the URL when switching tenants from TenantBar", async () => {
    navMock.pathname = "/tenant/reports/license";
    window.history.replaceState({}, "", "/tenant/reports/license?tenantId=tenant-a");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            items: [
              { id: "tenant-a", displayName: "Tenant A" },
              { id: "tenant-b", displayName: "Tenant B" },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
    );

    render(<TenantBar />);
    await waitFor(() => expect(screen.getByTestId("tenant-selector-trigger")).toBeDefined());

    fireEvent.click(screen.getByTestId("tenant-selector-trigger"));
    fireEvent.click(screen.getByTestId("tenant-item-tenant-b"));

    expect(navMock.replace).toHaveBeenCalledWith("/tenant/reports/license?tenantId=tenant-b");
  });
});

describe("theme", () => {
  afterEach(() => {
    window.localStorage.removeItem(THEME_KEY);
    window.localStorage.removeItem(MODE_KEY);
  });

  it("defaults to the blue Console theme in dark mode", () => {
    expect(getStoredTheme()).toEqual({ theme: "console", mode: "dark" });
    window.localStorage.setItem(THEME_KEY, "not-a-theme");
    expect(getStoredTheme().theme).toBe("console");
  });

  it("applies and remembers the chosen theme and mode", () => {
    render(<ThemeSwitcher />);
    fireEvent.click(screen.getByRole("button", { name: "Neon" }));
    expect(document.documentElement.dataset["theme"]).toBe("neon");
    fireEvent.click(screen.getByRole("button", { name: "Switch to light mode" }));
    expect(document.documentElement.dataset["mode"]).toBe("light");
    expect(getStoredTheme()).toEqual({ theme: "neon", mode: "light" });
  });

  it("boot script applies a stored theme and ignores unknown values", () => {
    window.localStorage.setItem(THEME_KEY, "saas");
    window.localStorage.setItem(MODE_KEY, "light");
    new Function(THEME_BOOT_SCRIPT)();
    expect(document.documentElement.dataset["theme"]).toBe("saas");
    expect(document.documentElement.dataset["mode"]).toBe("light");
    window.localStorage.setItem(THEME_KEY, "bogus");
    new Function(THEME_BOOT_SCRIPT)();
    expect(document.documentElement.dataset["theme"]).toBe("saas");
  });
});
