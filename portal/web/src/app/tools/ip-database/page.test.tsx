/** @vitest-environment jsdom */
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import IpDatabasePage from "./page";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("IP database page without a configured source (T-1001)", () => {
  it("shows the server's not-configured message and no invented lookup result", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      ok: false,
      status: 501,
      json: async () => ({
        code: "geoip.not_configured",
        message: "No GeoIP database is configured for this portal, so IP lookups are unavailable.",
      }),
    } as Response);

    render(<IpDatabasePage />);
    fireEvent.change(screen.getByTestId("ip-database-input"), { target: { value: "192.0.2.10" } });
    fireEvent.click(screen.getByTestId("ip-database-lookup-button"));

    await waitFor(() => {
      expect(screen.getByTestId("ip-database-error").textContent).toContain("No GeoIP database is configured");
    });
    expect(screen.queryByTestId("ip-database-results")).toBeNull();
  });
});
