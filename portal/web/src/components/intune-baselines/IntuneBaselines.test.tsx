import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IntuneBaselinesConsole } from "./IntuneBaselinesConsole";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("IntuneBaselinesConsole", () => {
  it("renders packages, ring deployments, readbacks, and expiring exceptions", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/intune-baselines/packages")) {
        return mockJsonResponse({
          items: [
            {
              id: "pkg-1",
              name: "Synthetic Windows 11 CIS L1",
              sourceKind: "cis-intune-build-kit",
              benchmarkVersion: "3.0.1",
              platform: "windows10",
              level: "L1",
              schemaVersion: "1.0.0",
              sha256: "abcdef1234567890",
              sourceName: "synthetic.json",
              policyCount: 2,
              settingCount: 14,
              warnings: [],
              importedBy: "admin@contoso.example",
              importedAt: "2026-12-09T12:00:00.000Z",
              createdAt: "2026-12-09T12:00:00.000Z",
            },
          ],
        });
      }
      if (url.includes("/intune-baselines/deployments")) {
        return mockJsonResponse({
          items: [
            {
              id: "dep-1",
              tenantId: "tenant-1",
              packageId: "pkg-1",
              packageName: "Synthetic Windows 11 CIS L1",
              stage: "pilot",
              state: "active",
              pilotGroupId: "grp-pilot",
              pilotGroupName: "IT Pilot",
              broadGroupId: "grp-broad",
              broadGroupName: "Staff Devices",
              policyIds: ["p1"],
              conflictSummary: [],
              stageHistory: [],
              rollbackReason: null,
              rolledBackBy: null,
              rolledBackAt: null,
              createdBy: "admin@contoso.example",
              createdAt: "2026-12-09T12:05:00.000Z",
              updatedBy: "admin@contoso.example",
              updatedAt: "2026-12-09T12:05:00.000Z",
            },
          ],
        });
      }
      if (url.includes("/intune-baselines/drift")) {
        return mockJsonResponse({
          items: [],
          rollupFindings: [
            {
              checkId: "WIN-DISK-001",
              status: "Pass",
              source: "intune",
              collector: "IntuneBaseline",
              currentValue: "1 aligned, 0 drifted, 0 missing, 0 waived",
              recommendedValue: "All Intune CIS/STIG baseline settings aligned",
              collectedAt: "2026-12-09T12:10:00.000Z",
            },
          ],
        });
      }
      if (url.includes("/intune-baselines/devices")) {
        return mockJsonResponse({ items: [] });
      }
      if (url.includes("/intune-baselines/exceptions")) {
        return mockJsonResponse({
          items: [
            {
              id: "exc-1",
              tenantId: "tenant-1",
              packageId: "pkg-1",
              policyKey: null,
              settingKey: null,
              checkId: "WIN-LOCK-001",
              groupId: null,
              groupName: "Kiosks",
              reason: "Digital signage display",
              expiresAt: "2027-06-01T00:00:00.000Z",
              revokedAt: null,
              revokedBy: null,
              createdBy: "admin@contoso.example",
              createdAt: "2026-12-09T12:00:00.000Z",
              active: true,
              expired: false,
            },
          ],
        });
      }
      return mockJsonResponse({});
    });

    render(<IntuneBaselinesConsole tenantId="tenant-1" fetcher={fetcher} />);

    await waitFor(() => {
      expect(screen.getByText("Synthetic Windows 11 CIS L1")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("tab", { name: /Ring Deployments/i }));
    expect(screen.getByText(/Advance to broad/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: /Readback & Devices/i }));
    expect(screen.getByText("WIN-DISK-001")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: /Expiring Exceptions/i }));
    expect(screen.getByText("Digital signage display")).toBeTruthy();
  });
});
