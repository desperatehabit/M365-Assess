// T-1003 / UI-CMP-08: custom-test writes the server refused are shown as failures.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import CustomTestsPage, { type CustomTestRow } from "./page";

const ROW: CustomTestRow = {
  id: "ct-1",
  name: "Mailbox retention check",
  category: "Exchange",
  enabled: true,
  alertsEnabled: false,
  currentVersionId: "v-1",
  lastRunAt: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function fetcherWithWrite(writeResponse: () => Response) {
  return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    if ((init?.method ?? "GET") !== "GET") return writeResponse();
    return json({ items: [ROW] });
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("CustomTestsPage write failures (T-1003)", () => {
  it("a refused disable shows the server's reason and reverts the toggle", async () => {
    const fetcher = fetcherWithWrite(() => json({ code: "forbidden", message: "missing customTests.write" }, 403));
    render(<CustomTestsPage fetcher={fetcher as unknown as typeof fetch} />);

    fireEvent.click(await screen.findByRole("button", { name: /^Disable test$/ }));

    const alert = await screen.findByTestId("custom-test-write-error");
    expect(alert.textContent).toMatch(/Failed to disable test 'Mailbox retention check': missing customTests\.write/);
    expect(screen.queryByText(/Test 'Mailbox retention check' disabled\./)).toBeNull();
    // The row is back to enabled.
    expect(screen.getByRole("button", { name: /^Disable test$/ })).toBeDefined();
  });

  it("a refused delete is not reported as deleted", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const fetcher = fetcherWithWrite(() => json({ code: "conflict", message: "test is in use" }, 409));
    render(<CustomTestsPage fetcher={fetcher as unknown as typeof fetch} />);

    fireEvent.click(await screen.findByRole("button", { name: /^Delete$/ }));

    await waitFor(() => {
      expect(screen.getByTestId("custom-test-write-error").textContent).toMatch(/test is in use/);
    });
    expect(screen.queryByText(/deleted\./)).toBeNull();
    expect(await screen.findByText("Mailbox retention check")).toBeDefined();
  });

  it("a successful alerts toggle is reported", async () => {
    const fetcher = fetcherWithWrite(() => json({ ...ROW, alertsEnabled: true }));
    render(<CustomTestsPage fetcher={fetcher as unknown as typeof fetch} />);

    fireEvent.click(await screen.findByRole("button", { name: /^Enable alerts$/ }));

    expect(await screen.findByText("Alerts for 'Mailbox retention check' enabled.")).toBeDefined();
    expect(screen.queryByTestId("custom-test-write-error")).toBeNull();
  });
});
