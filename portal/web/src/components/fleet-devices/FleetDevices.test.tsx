import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AllDevicesConsole } from "./AllDevicesConsole";
import { AgentsConsole } from "./AgentsConsole";

afterEach(cleanup);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("AllDevicesConsole & AgentsConsole (Phases 6/7/8)", () => {
  it("renders unified fleet devices, reconciliation gaps, and RMM connections", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/fleet-devices/reconciliation")) {
        return jsonResponse({
          tenantId: "tenant-1",
          generatedAt: "2026-12-09T12:00:00.000Z",
          assignedSources: [],
          summary: {
            totalDevices: 1,
            multiSourceDevices: 1,
            singleSourceDevices: 0,
            gapCount: 1,
            staleDeviceCount: 0,
          },
          sourceCounts: { intune: 1, ninjaone: 1 },
          gaps: [
            {
              deviceId: "d1",
              hostname: "WKSTN-GAP.contoso.example",
              kind: "workstation",
              platform: "windows",
              presentSources: ["ninjaone"],
              missingSources: ["intune"],
              lastSeenAt: "2026-12-09T12:00:00.000Z",
              stale: false,
              reason: "Missing from assigned source(s): intune",
            },
          ],
        });
      }
      if (url.includes("/fleet-devices")) {
        return jsonResponse({
          tenantId: "tenant-1",
          totalCount: 1,
          items: [
            {
              id: "d1",
              tenantId: "tenant-1",
              kind: "workstation",
              platform: "windows",
              hostname: "WKSTN-01.contoso.example",
              serial: "SN-100",
              macAddress: null,
              osName: "Windows 11 Pro",
              osVersion: "10.0.26100",
              vendor: "Dell",
              model: null,
              ipAddress: null,
              lastSeenAt: "2026-12-09T12:00:00.000Z",
              createdAt: "2026-12-01T00:00:00.000Z",
              updatedAt: "2026-12-09T12:00:00.000Z",
              sources: [
                {
                  id: "l1",
                  deviceId: "d1",
                  tenantId: "tenant-1",
                  source: "ninjaone",
                  externalId: "n1",
                  connectionId: null,
                  externalName: null,
                  lastSyncedAt: "2026-12-09T12:00:00.000Z",
                  createdAt: "2026-12-01T00:00:00.000Z",
                },
              ],
              facts: [
                {
                  id: "f1",
                  deviceId: "d1",
                  tenantId: "tenant-1",
                  factKind: "disk-encryption",
                  checkId: "WIN-DISK-001",
                  status: "pass",
                  summary: "BitLocker enabled",
                  currentValue: "On",
                  recommendedValue: "On",
                  source: "ninjaone",
                  observedAt: "2026-12-09T12:00:00.000Z",
                  expiresAt: null,
                  raw: {},
                },
              ],
            },
          ],
        });
      }
      if (url.includes("/integrations/rmm/connections")) {
        return jsonResponse({ items: [] });
      }
      return jsonResponse({}, 404);
    });

    render(<AllDevicesConsole tenantId="tenant-1" fetcher={fetcher} />);

    await waitFor(() => {
      expect(screen.getByText("WKSTN-01.contoso.example")).toBeTruthy();
    });
    expect(screen.getByText("WIN-DISK-001: pass")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Reconciliation Gaps/i }));
    await waitFor(() => {
      expect(screen.getByText("WKSTN-GAP.contoso.example")).toBeTruthy();
    });
  });

  it("renders enrolled portal agents and generates an enrolment token", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/agent-releases") && init?.method === "PUT") {
        return jsonResponse({
          channel: "all",
          version: "0.2.0",
          artifacts: { windows: { url: "https://releases.example/a.exe", sha256: "a".repeat(64), signature: "sig" } },
          minSupportedVersion: "0.1.0",
          releaseNotes: "Promoted",
          promotedFrom: "pilot",
          publishedBy: "admin",
          publishedAt: "2026-12-09T12:00:00.000Z",
          updatedAt: "2026-12-09T12:00:00.000Z",
        });
      }
      if (url.includes("/agent-releases")) {
        return jsonResponse({
          channels: [
            {
              channel: "pilot",
              version: "0.2.0",
              artifacts: { windows: { url: "https://releases.example/a.exe", sha256: "a".repeat(64), signature: "sig" } },
              minSupportedVersion: "0.1.0",
              releaseNotes: "Pilot cut",
              promotedFrom: null,
              publishedBy: "admin",
              publishedAt: "2026-12-09T12:00:00.000Z",
              updatedAt: "2026-12-09T12:00:00.000Z",
            },
          ],
          history: [],
        });
      }
      if (url.includes("/agents/enrolment-tokens") && init?.method === "POST") {
        return jsonResponse(
          {
            token: {
              id: "tok-1",
              tenantId: "tenant-1",
              label: "Windows & Linux Pilot",
              maxUses: 25,
              uses: 0,
              expiresAt: "2026-12-12T12:00:00.000Z",
              revokedAt: null,
              createdBy: "admin",
              createdAt: "2026-12-09T12:00:00.000Z",
            },
            plaintextToken: "agtok_test_plaintext_token_123",
          },
          201,
        );
      }
      if (url.includes("/agents/enrolment-tokens")) {
        return jsonResponse({ tenantId: "tenant-1", items: [] });
      }
      if (url.includes("/agents")) {
        return jsonResponse({
          tenantId: "tenant-1",
          items: [
            {
              id: "ag-1",
              deviceId: "d1",
              tenantId: "tenant-1",
              hostname: "db-01.contoso.example",
              platform: "linux",
              osName: "Ubuntu 24.04",
              osVersion: "24.04",
              version: "0.1.0",
              role: "endpoint",
              state: "active",
              lastCheckInAt: "2026-12-09T12:00:00.000Z",
              lastResultStatus: "findings-pass",
              lastResultCount: 4,
              enrolledAt: "2026-12-09T10:00:00.000Z",
              revokedAt: null,
            },
          ],
        });
      }
      return jsonResponse({}, 404);
    });

    render(<AgentsConsole tenantId="tenant-1" fetcher={fetcher} />);

    await waitFor(() => {
      expect(screen.getByText("db-01.contoso.example")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Generate Token" }));
    await waitFor(() => {
      expect(screen.getByText("agtok_test_plaintext_token_123")).toBeTruthy();
    });
  });
});
