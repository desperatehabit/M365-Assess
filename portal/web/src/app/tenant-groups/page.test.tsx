/** @vitest-environment jsdom */
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import TenantGroupsPage from "./page";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const DYNAMIC_GROUP = {
  id: "grp-1",
  name: "Dynamic group",
  kind: "dynamic",
  filter: { combinator: "and", rules: [] },
};

function mockFetch(preview: { ok: boolean; status: number; body: unknown }) {
  return vi.spyOn(global, "fetch").mockImplementation(async (url) => {
    const u = String(url);
    if (u === "/v1/tenant-groups") {
      return { ok: true, status: 200, json: async () => ({ items: [DYNAMIC_GROUP] }) } as Response;
    }
    return { ok: preview.ok, status: preview.status, json: async () => preview.body } as Response;
  });
}

describe("Tenant group preview (UI-ID-07b, T-1001)", () => {
  it("calls the real preview endpoint and reports the matched count", async () => {
    const fetchSpy = mockFetch({ ok: true, status: 200, body: { items: ["t-a", "t-b"], total: 2 } });
    render(<TenantGroupsPage />);

    fireEvent.click(await screen.findByTestId("preview-btn-grp-1"));

    await waitFor(() => {
      expect(screen.getByTestId("preview-message-banner").textContent).toContain("Rule matches 2 tenants");
    });
    expect(fetchSpy).toHaveBeenCalledWith("/v1/tenant-groups/grp-1/preview");
    expect(screen.getByTestId("preview-message-banner").getAttribute("role")).toBe("status");
  });

  it("shows the failure instead of reporting success when the preview call fails", async () => {
    mockFetch({ ok: false, status: 403, body: { message: "Missing permission" } });
    render(<TenantGroupsPage />);

    fireEvent.click(await screen.findByTestId("preview-btn-grp-1"));

    await waitFor(() => {
      expect(screen.getByTestId("preview-message-banner").textContent).toContain("Preview failed: Missing permission");
    });
    expect(screen.getByTestId("preview-message-banner").getAttribute("role")).toBe("alert");
    expect(screen.queryByText(/Rule matches/)).toBeNull();
  });
});
