import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { JobQueueTray, type QueueTraySnapshot } from "./JobQueueTray";

const STORAGE_KEY = "m365-assess.job-queue-tray.minimized";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeBusySnapshot(): QueueTraySnapshot {
  const now = new Date().toISOString();
  return {
    poolSize: 2,
    activeCount: 1,
    queuedCount: 1,
    active: [
      {
        jobId: "job-run-1",
        jobType: "remediation.apply",
        tenantId: "tenant-a",
        tenantName: "Contoso",
        runId: "run-1",
        state: "running",
        label: "Apply fix: ENTRA-BREAKGLASS-002",
        detail: "1 check",
        checks: ["ENTRA-BREAKGLASS-002"],
        sections: [],
        dryRun: false,
        createdAt: now,
        startedAt: now,
        finishedAt: null,
        error: null,
      },
    ],
    queued: [
      {
        jobId: "job-queue-2",
        jobType: "assessment.run",
        tenantId: "tenant-a",
        tenantName: "Contoso",
        runId: "run-2",
        state: "queued",
        label: "Re-assess Security, Identity",
        detail: null,
        checks: [],
        sections: ["Security", "Identity"],
        dryRun: false,
        createdAt: now,
        startedAt: null,
        finishedAt: null,
        error: null,
      },
    ],
    recent: [
      {
        jobId: "job-done-3",
        jobType: "remediation.apply",
        tenantId: "tenant-a",
        tenantName: "Contoso",
        runId: "run-0",
        state: "failed",
        label: "Apply fix: DEFENDER-SAFEATTACH-001",
        detail: null,
        checks: ["DEFENDER-SAFEATTACH-001"],
        sections: [],
        dryRun: false,
        createdAt: now,
        startedAt: now,
        finishedAt: now,
        error: "Permission denied by tenant policy",
      },
    ],
  };
}

function makeIdleSnapshot(): QueueTraySnapshot {
  return {
    poolSize: 2,
    activeCount: 0,
    queuedCount: 0,
    active: [],
    queued: [],
    recent: [],
  };
}

afterEach(() => {
  cleanup();
  window.localStorage.removeItem(STORAGE_KEY);
  vi.restoreAllMocks();
});

describe("JobQueueTray", () => {
  it("renders minimized idle pill and expands to show empty state on click", async () => {
    const fetcher = vi.fn(async () => jsonResponse(makeIdleSnapshot()));

    render(<JobQueueTray fetcher={fetcher} activePollMs={60000} idlePollMs={60000} />);

    await waitFor(() => expect(fetcher).toHaveBeenCalledWith("/v1/jobs"));
    const pill = screen.getByTestId("job-queue-pill");
    expect(pill.textContent).toContain("Queue · idle");

    fireEvent.click(pill);

    expect(screen.getByTestId("job-queue-empty")).toBeDefined();
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("false");
  });

  it("auto-expands when jobs are active and displays running, queued, and recent items", async () => {
    const fetcher = vi.fn(async () => jsonResponse(makeBusySnapshot()));

    render(<JobQueueTray fetcher={fetcher} activePollMs={60000} idlePollMs={60000} />);

    await waitFor(() => expect(screen.getByTestId("job-queue-workers-pill")).toBeDefined());

    expect(screen.getByTestId("job-queue-workers-pill").textContent).toBe("1/2 workers · 1 queued");
    expect(screen.getByTestId("job-queue-active").textContent).toContain("Apply fix: ENTRA-BREAKGLASS-002");
    expect(screen.getByTestId("job-queue-active").textContent).toContain("Contoso");
    expect(screen.getByTestId("job-queue-waiting").textContent).toContain("#1 · Re-assess Security, Identity");
    expect(screen.getByTestId("job-queue-recent").textContent).toContain("Permission denied by tenant policy");
  });

  it("minimizes to a live busy pill and persists preference in localStorage", async () => {
    const fetcher = vi.fn(async () => jsonResponse(makeBusySnapshot()));

    render(<JobQueueTray fetcher={fetcher} activePollMs={60000} idlePollMs={60000} />);

    await waitFor(() => expect(screen.getByTestId("job-queue-minimize")).toBeDefined());
    fireEvent.click(screen.getByTestId("job-queue-minimize"));

    const pill = screen.getByTestId("job-queue-pill");
    expect(pill.textContent).toContain("1 running · 1 queued");
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe("true");
  });

  it("cancels a queued job via POST /v1/jobs/:jobId/cancel and refreshes", async () => {
    let cancelled = false;
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/v1/jobs/job-queue-2/cancel" && init?.method === "POST") {
        cancelled = true;
        return jsonResponse({ jobId: "job-queue-2", cancelled: true });
      }
      const snap = makeBusySnapshot();
      if (cancelled) {
        return jsonResponse({ ...snap, queuedCount: 0, queued: [] });
      }
      return jsonResponse(snap);
    });

    render(<JobQueueTray fetcher={fetcher} activePollMs={60000} idlePollMs={60000} />);

    await waitFor(() => expect(screen.getByTestId("job-cancel-job-queue-2")).toBeDefined());
    fireEvent.click(screen.getByTestId("job-cancel-job-queue-2"));

    await waitFor(() => expect(screen.queryByTestId("job-queue-waiting")).toBeNull());
    expect(fetcher).toHaveBeenCalledWith("/v1/jobs/job-queue-2/cancel", { method: "POST" });
  });

  it("clears recent items when clicking Clear", async () => {
    const fetcher = vi.fn(async () => jsonResponse(makeBusySnapshot()));

    render(<JobQueueTray fetcher={fetcher} activePollMs={60000} idlePollMs={60000} />);

    await waitFor(() => expect(screen.getByTestId("job-queue-clear-recent")).toBeDefined());
    fireEvent.click(screen.getByTestId("job-queue-clear-recent"));

    expect(screen.queryByTestId("job-queue-recent")).toBeNull();
  });

  it("hides itself cleanly when the user is unauthenticated or lacks permission", async () => {
    const fetcher = vi.fn(async () => jsonResponse({ error: "unauthorized" }, 401));

    const { container } = render(<JobQueueTray fetcher={fetcher} activePollMs={60000} idlePollMs={60000} />);

    await waitFor(() => expect(fetcher).toHaveBeenCalledWith("/v1/jobs"));
    await waitFor(() => expect(container.innerHTML).toBe(""));
  });
});
