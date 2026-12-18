// T-1003 / UI-OPS-06: a device action the provider refused is shown as failed, never "applied".
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import DevicesPage from "./page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams("tenantId=tenant-1"),
}));

const DEVICE = {
  id: "dev-1",
  deviceName: "LAPTOP-01",
  name: "LAPTOP-01",
  ownerUpn: "owner@example.invalid",
  platform: "windows",
  compliance: "compliant",
  ownership: "corporate",
  lastCheckIn: "2026-12-16T00:00:00.000Z",
  enrolled: "2026-01-01T00:00:00.000Z",
  serial: "SN-1",
  encrypted: true,
  osVersion: "10.0.26100",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Lists one device; answers any action POST with `actionResponse`. */
function stubFetch(actionResponse: () => Response) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if ((init?.method ?? "GET") === "POST") return actionResponse();
    if (String(input).includes("/devices")) {
      return json({ tenantId: "tenant-1", totalCount: 1, items: [DEVICE], nextCursor: null });
    }
    return json({}, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Devices page action outcome (T-1003)", () => {
  it("shows a sync the provider reported as failed (HTTP 200, result: failed) as failed", async () => {
    stubFetch(() =>
      json({
        tenantId: "tenant-1",
        deviceId: "dev-1",
        action: "sync",
        reason: null,
        result: "failed",
        error: "Graph returned 403 Forbidden",
        appliedAt: "2026-12-17T00:00:00.000Z",
      }),
    );
    render(<DevicesPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Sync LAPTOP-01" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(document.querySelector('[data-state="failed"]')).not.toBeNull();
    });
    const notice = document.querySelector('[data-state="failed"]')!;
    expect(notice.textContent).toMatch(/sync failed on LAPTOP-01/);
    expect(notice.textContent).toMatch(/Graph returned 403 Forbidden/);
    expect(notice.getAttribute("role")).toBe("alert");
    expect(screen.queryByText(/applied to LAPTOP-01/)).toBeNull();
    // The dialog stays open and shows the reason too.
    expect(screen.getByRole("dialog")).toBeDefined();
  });

  it("shows a wipe refused with a non-2xx status as failed", async () => {
    stubFetch(() => json({ code: "forbidden", message: "forbidden: missing devices.actions" }, 403));
    render(<DevicesPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Wipe LAPTOP-01" }));
    fireEvent.change(screen.getByPlaceholderText("Enter a reason"), { target: { value: "lost device" } });
    fireEvent.change(screen.getByPlaceholderText("LAPTOP-01"), { target: { value: "LAPTOP-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => {
      expect(document.querySelector('[data-state="failed"]')?.textContent).toMatch(/missing devices\.actions/);
    });
    expect(screen.queryByText(/applied to LAPTOP-01/)).toBeNull();
  });

  it("shows a wipe held for two-person approval as pending, not applied", async () => {
    stubFetch(() =>
      json({
        tenantId: "tenant-1",
        deviceId: "dev-1",
        action: "wipe",
        reason: "lost device",
        state: "pending-approval",
        result: "pending",
        error: "",
        appliedAt: "2026-12-17T00:00:00.000Z",
      }),
    );
    render(<DevicesPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Wipe LAPTOP-01" }));
    fireEvent.change(screen.getByPlaceholderText("Enter a reason"), { target: { value: "lost device" } });
    fireEvent.change(screen.getByPlaceholderText("LAPTOP-01"), { target: { value: "LAPTOP-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    expect(await screen.findByText(/wipe on LAPTOP-01 is pending a second approval/)).toBeDefined();
    expect(screen.queryByText(/applied to LAPTOP-01/)).toBeNull();
  });

  it("shows a successful sync as applied", async () => {
    stubFetch(() =>
      json({
        tenantId: "tenant-1",
        deviceId: "dev-1",
        action: "sync",
        reason: null,
        result: "success",
        error: "",
        appliedAt: "2026-12-17T00:00:00.000Z",
      }),
    );
    render(<DevicesPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Sync LAPTOP-01" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));

    expect(await screen.findByText("sync applied to LAPTOP-01.")).toBeDefined();
  });
});
