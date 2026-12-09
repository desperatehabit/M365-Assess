/** @vitest-environment jsdom */
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { defaultTenantEnvironmentProfile } from "@m365-assess/contracts/environment-profile";
import { TenantEnvironmentProfilePanel } from "./TenantEnvironmentProfilePanel";
import { EnvironmentProfileChip } from "./EnvironmentProfileChip";

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("TenantEnvironmentProfilePanel", () => {
  it("loads default profile, updates vendors/servers/hypervisor, and saves via PUT", async () => {
    const putPayloads: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/v1/tenants/t-1/environment-profile" && (!init?.method || init.method === "GET")) {
          return json(200, defaultTenantEnvironmentProfile("t-1"));
        }
        if (url === "/v1/tenants/t-1/environment-profile" && init?.method === "PUT") {
          const body = JSON.parse(String(init.body));
          putPayloads.push(body);
          return json(200, {
            ...body,
            tenantId: "t-1",
            isDefault: false,
            updatedBy: "op-1",
            updatedAt: "2026-12-08T18:30:00.000Z",
          });
        }
        return json(404, { code: "not_found" });
      }),
    );

    const onSaved = vi.fn();
    render(<TenantEnvironmentProfilePanel tenantId="t-1" onSaved={onSaved} />);

    await screen.findByTestId("env-profile-default-banner");

    fireEvent.change(screen.getByLabelText("On-Premises Servers"), { target: { value: "both" } });
    fireEvent.change(screen.getByLabelText("Hypervisor / Virtualization"), { target: { value: "vmware" } });
    fireEvent.change(screen.getByLabelText("Firewall Vendor"), { target: { value: "sonicwall-fips" } });
    fireEvent.change(screen.getByLabelText("Switching & Wireless Vendor"), { target: { value: "aruba" } });
    fireEvent.click(screen.getByTestId("flag-hipaa"));
    fireEvent.click(screen.getByTestId("env-profile-save"));

    await screen.findByTestId("env-profile-saved");
    expect(putPayloads).toHaveLength(1);
    const payload = putPayloads[0] as Record<string, unknown>;
    expect(payload["firewallVendor"]).toBe("sonicwall-fips");
    expect(payload["networkWirelessVendor"]).toBe("aruba");
    expect(payload["hasOnPremServers"]).toBe(true);
    expect(payload["serverOs"]).toBe("both");
    expect(payload["hypervisor"]).toBe("vmware");
    expect(payload["surfaces"]).toEqual(expect.arrayContaining(["server-windows", "server-linux", "hypervisor"]));
    expect(payload["regulatedFlags"]).toEqual(["hipaa"]);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
});

describe("EnvironmentProfileChip", () => {
  it("renders summary and edit link to the environment tab", async () => {
    render(
      <EnvironmentProfileChip
        profile={{
          ...defaultTenantEnvironmentProfile("t-42"),
          firewallVendor: "fortigate",
          networkWirelessVendor: "cisco",
          hasOnPremServers: true,
          serverOs: "linux",
          hypervisor: "hyper-v",
          isDefault: false,
        }}
      />,
    );

    const chip = await waitFor(() => screen.getByTestId("env-profile-chip"));
    expect(chip.textContent).toContain("Fortinet FortiGate");
    expect(chip.textContent).toContain("Cisco / Meraki");
    expect(chip.textContent).toContain("Linux Server");
    expect(chip.textContent).toContain("Microsoft Hyper-V");
    const link = chip.querySelector("a");
    expect(link?.getAttribute("href")).toBe("/tenants/t-42?tab=environment");
  });
});
