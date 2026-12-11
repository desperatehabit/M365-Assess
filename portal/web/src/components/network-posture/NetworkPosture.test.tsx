import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NetworkPostureConsole } from "./NetworkPostureConsole";

afterEach(cleanup);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("NetworkPostureConsole (Phase 8 / EPIC-047)", () => {
  it("renders network/hypervisor inventory with firmware status, source conflict, and external exposure tab", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/network/devices")) {
        return jsonResponse({
          tenantId: "tenant-1",
          generatedAt: "2026-12-09T12:00:00.000Z",
          summary: {
            totalDevices: 1,
            currentFirmware: 0,
            outdatedFirmware: 1,
            endOfSupport: 0,
            unverifiedFirmware: 0,
            staleConfigBackups: 1,
            disagreementDevices: 1,
            unacceptedExposures: 1,
          },
          items: [
            {
              device: {
                id: "fw-1",
                tenantId: "tenant-1",
                kind: "network",
                platform: "sonicwall",
                hostname: "FW-HQ-01.contoso.example",
                serial: "SW-100",
                macAddress: null,
                osName: "SonicOS",
                osVersion: "7.0.1-5050",
                vendor: "SonicWall",
                model: "TZ470",
                ipAddress: "192.0.2.1",
                lastSeenAt: "2026-12-09T12:00:00.000Z",
                createdAt: "2026-12-01T00:00:00.000Z",
                updatedAt: "2026-12-09T12:00:00.000Z",
                sources: [
                  {
                    id: "l1",
                    deviceId: "fw-1",
                    tenantId: "tenant-1",
                    source: "auvik",
                    externalId: "auv-1",
                    connectionId: null,
                    externalName: null,
                    lastSyncedAt: "2026-12-09T12:00:00.000Z",
                    createdAt: "2026-12-01T00:00:00.000Z",
                  },
                ],
                facts: [],
              },
              firmwareStatus: "outdated",
              firmwareNote: "Running 7.0.1-5050; latest approved is 7.1.3-7015",
              matchedReference: null,
              configBackupStatus: "stale",
              configBackupLastAt: "2026-10-01T00:00:00.000Z",
              sourceDisagreements: [
                {
                  factKind: "firmware",
                  checkId: "NET-FW-PATCH-001",
                  values: [
                    { source: "auvik", status: "fail", summary: "Outdated", observedAt: "2026-12-09T11:00:00.000Z" },
                    { source: "ninjaone", status: "pass", summary: "OK", observedAt: "2026-12-09T10:00:00.000Z" },
                  ],
                },
              ],
            },
          ],
        });
      }
      if (url.includes("/network/scope")) {
        return jsonResponse({
          tenantId: "tenant-1",
          items: [
            {
              id: "s1",
              tenantId: "tenant-1",
              address: "198.51.100.10",
              label: "HQ WAN",
              confirmedBy: "admin@contoso.example",
              confirmedAt: "2026-12-09T10:00:00.000Z",
              createdAt: "2026-12-09T10:00:00.000Z",
            },
          ],
        });
      }
      if (url.includes("/network/exposure")) {
        return jsonResponse({
          tenantId: "tenant-1",
          items: [
            {
              id: "ex-1",
              tenantId: "tenant-1",
              address: "198.51.100.10",
              port: 8443,
              protocol: "tcp",
              service: "Management HTTPS (8443)",
              state: "open",
              firstSeenAt: "2026-12-09T10:00:00.000Z",
              lastSeenAt: "2026-12-09T12:00:00.000Z",
              accepted: false,
              reason: null,
              acceptedBy: null,
              acceptedAt: null,
            },
          ],
        });
      }
      if (url.includes("/network/boundary")) {
        return jsonResponse({
          tenantId: "tenant-1",
          description: "HQ perimeter behind SonicWall TZ470",
          diagramArtifactId: null,
          boundaryDeviceIds: [],
          updatedBy: "admin",
          updatedAt: "2026-12-09T12:00:00.000Z",
        });
      }
      if (url.includes("/network/firmware-references")) {
        return jsonResponse({ items: [] });
      }
      if (url.includes("/network/import-report")) {
        return jsonResponse(
          {
            tenantId: "tenant-1",
            schemaVersion: "1.0.0",
            collectorKind: "unifi",
            collectedAt: "2026-12-11T18:00:00.000Z",
            devicesUpserted: 2,
            factsRecorded: 4,
            checkIdsUpdated: ["WIFI-CORP-001", "WIFI-GUEST-001"],
            warnings: [],
            failures: [],
            evidenceArtifactId: "ev-net-1234",
          },
          201,
        );
      }
      return jsonResponse({}, 404);
    });

    render(<NetworkPostureConsole tenantId="tenant-1" fetcher={fetcher} />);

    await waitFor(() => {
      expect(screen.getByText("FW-HQ-01.contoso.example")).toBeTruthy();
    });
    expect(screen.getByText("outdated")).toBeTruthy();
    expect(screen.getByText(/Source conflict: auvik=fail/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /External Exposure/i }));
    await waitFor(() => {
      expect(screen.getByText("198.51.100.10:8443")).toBeTruthy();
    });

    // Switch to Collectors & Import tab and submit a collector JSON report
    fireEvent.click(screen.getByRole("button", { name: /Collectors & Import/i }));
    const textarea = await screen.findByPlaceholderText(/schemaVersion/i);
    fireEvent.change(textarea, {
      target: {
        value: JSON.stringify({
          schemaVersion: "1.0.0",
          collectorKind: "unifi",
          devices: [],
          facts: [],
        }),
      },
    });
    fireEvent.click(screen.getByRole("button", { name: /Import Collector Report/i }));
    await waitFor(() => {
      expect(screen.getByText(/Last Collector Import \(unifi\)/i)).toBeTruthy();
      expect(screen.getByText(/Evidence Locker \(ev-net-1/i)).toBeTruthy();
    });
    expect(screen.getAllByText(/WIFI-CORP-001, WIFI-GUEST-001/i).length).toBeGreaterThanOrEqual(2);
  });
});
