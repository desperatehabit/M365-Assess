// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { clearDirectoryClientCache } from "../../lib/directoryApi";
import { DevicePicker, GroupPicker, ResolvedEntityBadge, RolePicker, UserPicker } from "./index";

afterEach(() => {
  cleanup();
  clearDirectoryClientCache();
});

describe("Shared DirectoryPickers & ResolvedEntity", () => {
  it("UserPicker fetches tenant users, filters by name, and emits selected IDs", async () => {
    const uid = "11111111-1111-1111-1111-111111111111";
    const fetcher = vi.fn(async () =>
      new Response(
        JSON.stringify({
          items: [
            { id: uid, displayName: "Breakglass Admin", userPrincipalName: "bg@contoso.com" },
            { id: "22222222-2222-2222-2222-222222222222", displayName: "Bob User", userPrincipalName: "bob@contoso.com" },
          ],
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;

    const onChange = vi.fn();
    render(
      <UserPicker
        tenantId="tenant-1"
        values={[]}
        onChange={onChange}
        compact={false}
        fetcher={fetcher}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Breakglass Admin")).toBeDefined();
    });

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "breakglass" } });
    expect(screen.queryByText("Bob User")).toBeNull();

    fireEvent.click(screen.getByRole("option", { name: /Breakglass Admin/i }));
    expect(onChange).toHaveBeenCalledWith([uid]);
  });

  it("GroupPicker supports single-select mode and emits group object ID", async () => {
    const gid = "33333333-3333-3333-3333-333333333333";
    const fetcher = vi.fn(async () =>
      new Response(
        JSON.stringify({
          items: [{ id: gid, displayName: "Intune Pilot Devices", type: "security", membershipCount: 12 }],
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;

    const onChange = vi.fn();
    render(
      <GroupPicker
        tenantId="tenant-1"
        multi={false}
        value=""
        onChange={onChange}
        compact={false}
        fetcher={fetcher}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Intune Pilot Devices")).toBeDefined();
    });

    fireEvent.click(screen.getByRole("option", { name: /Intune Pilot Devices/i }));
    expect(onChange).toHaveBeenCalledWith(gid);
  });

  it("RolePicker resolves built-in Entra roles without network requests", () => {
    const onChange = vi.fn();
    render(
      <RolePicker
        multi={false}
        value="62e90394-69f5-4237-9190-012177145e10"
        onChange={onChange}
        compact={false}
      />,
    );

    expect(screen.getAllByText("Global Administrator").length).toBeGreaterThan(0);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "Security Admin" } });
    fireEvent.click(screen.getByRole("option", { name: /^Security Administrator/i }));
    expect(onChange).toHaveBeenCalledWith("194ae4cb-b126-40b2-bd5b-6091b380977d");
  });

  it("ResolvedEntityBadge renders human-readable well-known role and puts raw ID in title", () => {
    render(<ResolvedEntityBadge id="62e90394-69f5-4237-9190-012177145e10" />);
    const el = screen.getByText("Global Administrator");
    expect(el.closest("span[title]")?.getAttribute("title")).toContain(
      "62e90394-69f5-4237-9190-012177145e10",
    );
  });

  it("DevicePicker fetches managed devices and emits the selected device ID", async () => {
    const devId = "44444444-4444-4444-4444-444444444444";
    const fetcher = vi.fn(async () =>
      new Response(
        JSON.stringify({
          items: [
            { id: devId, deviceName: "CORP-LAPTOP-01", ownerUpn: "alice@contoso.com", platform: "Windows" },
          ],
        }),
        { status: 200 },
      ),
    ) as unknown as typeof fetch;

    const onChange = vi.fn();
    render(
      <DevicePicker
        tenantId="tenant-1"
        multi={false}
        value=""
        onChange={onChange}
        compact={false}
        fetcher={fetcher}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("CORP-LAPTOP-01")).toBeDefined();
    });

    fireEvent.click(screen.getByRole("option", { name: /CORP-LAPTOP-01/i }));
    expect(onChange).toHaveBeenCalledWith(devId);
  });
});
