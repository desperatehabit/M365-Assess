/** @vitest-environment jsdom */
// T-0977 — the Power BI / Fabric setup steps shown in onboarding and on the Access tab.
import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import {
  OPERATORS_GROUP_NAME,
  OPERATOR_APP_NAME,
  PowerBiSetupGuide,
  READERS_GROUP_NAME,
  READER_APP_NAME,
  READ_ONLY_SETTING,
  UPDATE_SETTING,
  fabricTenantSettingsUrl,
} from "./PowerBiSetupGuide";

afterEach(() => cleanup());

describe("PowerBiSetupGuide", () => {
  it("names the reader app, its group and the read-only setting for a read-only tenant", () => {
    render(<PowerBiSetupGuide hasOperator={false} defaultOpen />);

    const guide = screen.getByTestId("power-bi-setup-guide");
    expect(guide.textContent).toContain(READER_APP_NAME);
    expect(guide.textContent).toContain(READERS_GROUP_NAME);
    expect(guide.textContent).toContain(READ_ONLY_SETTING);
    expect(guide.textContent).toContain("docs/user/POWER-BI-SETUP.md");
    // Nothing about the operator app's group or the update setting as steps.
    expect(screen.queryByTestId("power-bi-setup-guide-operators-group")).toBeNull();
    expect(screen.queryByTestId("power-bi-setup-guide-update-setting")).toBeNull();
    expect(guide.textContent).not.toContain(OPERATORS_GROUP_NAME);
    // It does say what changes if write access is added later.
    expect(screen.getByTestId("power-bi-setup-guide-no-operator-note").textContent).toContain(UPDATE_SETTING);
  });

  it("adds the operator group and the update setting when the tenant has write access", () => {
    render(<PowerBiSetupGuide hasOperator defaultOpen />);

    const groups = screen.getByTestId("power-bi-setup-guide-groups");
    expect(groups.textContent).toContain(READER_APP_NAME);
    expect(groups.textContent).toContain(OPERATOR_APP_NAME);
    expect(screen.getByTestId("power-bi-setup-guide-operators-group").textContent).toContain(OPERATORS_GROUP_NAME);

    const update = screen.getByTestId("power-bi-setup-guide-update-setting");
    expect(update.textContent).toContain(UPDATE_SETTING);
    expect(update.textContent).toContain(OPERATORS_GROUP_NAME);
    expect(screen.queryByTestId("power-bi-setup-guide-no-operator-note")).toBeNull();
  });

  it("says what the operator sees until the step is done", () => {
    render(<PowerBiSetupGuide hasOperator defaultOpen />);
    const text = screen.getByTestId("power-bi-setup-guide").textContent ?? "";
    expect(text).toContain("Access denied (HTTP 403)");
    expect(text).toContain("Power BI remediation fails");
    expect(text).toContain("up to 15 minutes");
    // T-0978: the check step names the button on the Access tab.
    expect(text).toContain("Check Power BI access");
  });

  it("is collapsed unless asked to open", () => {
    render(<PowerBiSetupGuide hasOperator={false} />);
    expect((screen.getByTestId("power-bi-setup-guide") as HTMLDetailsElement).open).toBe(false);
  });

  it("links the Fabric admin portal for the tenant's cloud", () => {
    render(<PowerBiSetupGuide hasOperator={false} environment="gcchigh" defaultOpen />);
    expect(screen.getByTestId("power-bi-setup-guide-fabric-link").getAttribute("href")).toBe(
      "https://app.high.powerbigov.us/admin-portal/tenantSettings",
    );
  });
});

describe("fabricTenantSettingsUrl", () => {
  it("defaults to the commercial portal", () => {
    expect(fabricTenantSettingsUrl()).toBe("https://app.fabric.microsoft.com/admin-portal/tenantSettings");
    expect(fabricTenantSettingsUrl(null)).toBe("https://app.fabric.microsoft.com/admin-portal/tenantSettings");
    expect(fabricTenantSettingsUrl("commercial")).toBe(
      "https://app.fabric.microsoft.com/admin-portal/tenantSettings",
    );
  });

  it("maps each sovereign cloud to its portal", () => {
    expect(fabricTenantSettingsUrl("gcc")).toBe("https://app.powerbigov.us/admin-portal/tenantSettings");
    expect(fabricTenantSettingsUrl("GCCHigh")).toBe("https://app.high.powerbigov.us/admin-portal/tenantSettings");
    expect(fabricTenantSettingsUrl("dod")).toBe("https://app.mil.powerbigov.us/admin-portal/tenantSettings");
  });
});
