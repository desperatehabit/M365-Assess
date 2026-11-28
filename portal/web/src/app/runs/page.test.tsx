// T-0943 — the Runs list refreshes while a run is active so its section count advances.
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import RunsPage from "./page";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, statusText: "OK", json: async () => body } as unknown as Response;
}

function run(status: string, completed: number) {
  return {
    id: "run-1",
    tenantId: "tenant-1",
    status,
    trigger: "manual",
    sections: ["Tenant", "Identity", "Email"],
    createdAt: "2026-11-27T00:00:00.000Z",
    progress: { completed, total: 3, percent: Math.round((completed / 3) * 100) },
  };
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("RunsPage refresh (T-0943)", () => {
  it("refetches every few seconds while a run is running, and stops once it finishes", async () => {
    vi.useFakeTimers();
    const responses = [run("running", 1), run("running", 2), run("succeeded", 3)];
    const fetchMock = vi.fn(async () => jsonResponse({ items: [responses.shift() ?? run("succeeded", 3)] }));
    vi.stubGlobal("fetch", fetchMock);

    render(<RunsPage />);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("progress-label-run-1").textContent).toContain("1 / 3 sections");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("progress-label-run-1").textContent).toContain("2 / 3 sections");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // The run finished: no further refreshes.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("does not poll when no run is active", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => jsonResponse({ items: [run("succeeded", 3)] }));
    vi.stubGlobal("fetch", fetchMock);

    render(<RunsPage />);
    await flush();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
