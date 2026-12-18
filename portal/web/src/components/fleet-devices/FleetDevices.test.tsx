import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AllDevicesConsole } from "./AllDevicesConsole";
import { AgentsConsole } from "./AgentsConsole";
import { RemoteControlPanel } from "./RemoteControlPanel";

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

  // T-0996: the connection form sends write-only vendor credentials, never a keystore reference.
  it("creates RMM connections with write-only credential fields and no secret reference input", async () => {
    const posted: Array<{ url: string; body: Record<string, unknown> }> = [];
    const connection = {
      id: "c-1",
      vendor: "ninjaone",
      displayName: "Primary NinjaOne",
      baseUrl: "https://app.ninjarmm.com",
      secretRef: "rmm/c-1",
      enabled: true,
      dispatchEnabled: false,
      lastSyncAt: null,
      lastSyncStatus: "never",
      lastSyncError: null,
      deviceCount: 0,
      createdBy: "admin",
      createdAt: "2026-12-17T10:00:00.000Z",
      updatedAt: "2026-12-17T10:00:00.000Z",
    };
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST" || init?.method === "PUT") {
        posted.push({ url, body: JSON.parse(String(init.body ?? "{}")) as Record<string, unknown> });
        if (url.endsWith("/secret")) return jsonResponse({ connectionId: "c-1", credentialStored: true });
        return jsonResponse(connection, 201);
      }
      if (url.includes("/fleet-devices/reconciliation")) {
        return jsonResponse({
          tenantId: "tenant-1",
          generatedAt: "2026-12-17T10:00:00.000Z",
          assignedSources: [],
          summary: { totalDevices: 0, multiSourceDevices: 0, singleSourceDevices: 0, gapCount: 0, staleDeviceCount: 0 },
          sourceCounts: {},
          gaps: [],
        });
      }
      if (url.includes("/fleet-devices")) return jsonResponse({ tenantId: "tenant-1", totalCount: 0, items: [] });
      if (url.includes("/integrations/rmm/connections")) return jsonResponse({ items: [connection] });
      return jsonResponse({}, 404);
    });

    render(<AllDevicesConsole tenantId="tenant-1" fetcher={fetcher} />);
    fireEvent.click(await screen.findByRole("button", { name: /RMM & Network Connections/i }));

    expect(screen.queryByText(/Secret Reference/i)).toBeNull();
    const secretInput = screen.getByLabelText(/Client Secret/i) as HTMLInputElement;
    expect(secretInput.type).toBe("password");

    fireEvent.change(screen.getByLabelText(/Display Name/i), { target: { value: "Primary NinjaOne" } });
    fireEvent.change(screen.getByLabelText(/Base URL/i), { target: { value: "https://app.ninjarmm.com" } });
    fireEvent.change(screen.getByLabelText(/^Client ID/i), { target: { value: "cid-1" } });
    fireEvent.change(secretInput, { target: { value: "csec-1" } });
    fireEvent.click(screen.getByRole("button", { name: /Add Connection/i }));

    await waitFor(() => expect(posted.some((p) => p.url.endsWith("/integrations/rmm/connections"))).toBe(true));
    const create = posted.find((p) => p.url.endsWith("/integrations/rmm/connections"))!;
    expect(create.body["secretRef"]).toBeUndefined();
    expect(create.body["secret"]).toEqual({ clientId: "cid-1", clientSecret: "csec-1" });

    // Rotating an existing connection's credential goes through the write-only secret route.
    fireEvent.click(await screen.findByRole("button", { name: /Update Credential/i }));
    const form = screen.getByRole("form", { name: /Update connection credential/i });
    const inputs = form.querySelectorAll("input");
    fireEvent.change(inputs[0]!, { target: { value: "cid-2" } });
    fireEvent.change(inputs[1]!, { target: { value: "csec-2" } });
    fireEvent.click(screen.getByRole("button", { name: /Save Credential/i }));
    await waitFor(() => expect(posted.some((p) => p.url.endsWith("/connections/c-1/secret"))).toBe(true));
    expect(posted.find((p) => p.url.endsWith("/secret"))!.body).toEqual({ secret: { clientId: "cid-2", clientSecret: "csec-2" } });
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

  it("renders RemoteControlPanel, previews MeshAgent deploy scripts, and launches an embedded MeshCentral session", async () => {
    const postCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "POST" && url.includes("/remote-control/devices/d1/sessions")) {
        const body = JSON.parse(String(init.body ?? "{}")) as Record<string, unknown>;
        postCalls.push({ url, body });
        return jsonResponse(
          {
            session: {
              id: "rc_sess_1",
              tenantId: "tenant-1",
              deviceId: "d1",
              hostname: "WKSTN-01",
              provider: "meshcentral",
              meshNodeId: "node//abc123",
              rustdeskId: null,
              mode: "attended",
              capability: "desktop",
              reason: "TICKET-999",
              operatorUserId: "tech-1",
              status: "active",
              recordingExpected: true,
              recordingArtifactId: null,
              recordingFilename: null,
              recordingSha256: null,
              recordingDurationSeconds: null,
              startedAt: "2026-12-11T15:00:00.000Z",
              endedAt: null,
              endedBy: null,
            },
            launchUrl: "https://mesh.msp.example/?login=tok123&gotonode=node%2F%2Fabc123&viewmode=11&hide=31&consent=1",
            embeddable: true,
            expiresAt: "2026-12-11T15:05:00.000Z",
            consentRequired: true,
          },
          201,
        );
      }
      if (url.includes("/admin/remote-control/config")) {
        return jsonResponse({
          id: "default",
          enabled: true,
          provider: "meshcentral",
          meshcentralUrl: "https://mesh.msp.example",
          meshcentralDomain: "",
          meshcentralLoginTokenKeyRef: "remote-control:meshcentral:login-token-key",
          meshcentralUser: "portal-broker",
          rustdeskServerUrl: null,
          tokenTtlSeconds: 300,
          defaultRecordSessions: true,
          updatedBy: "admin",
          updatedAt: "2026-12-11T14:00:00.000Z",
        });
      }
      if (url.includes("/remote-control/policy")) {
        return jsonResponse({
          tenantId: "tenant-1",
          enabled: true,
          providerOverride: null,
          meshGroupId: "mesh//tenant-1",
          meshGroupName: "Tenant 1",
          allowAttended: true,
          allowUnattended: false,
          unattendedApprovedBy: null,
          unattendedApprovedAt: null,
          recordSessions: true,
          requireReason: true,
          deploymentMethod: "intune",
          updatedBy: "admin",
          updatedAt: "2026-12-11T14:00:00.000Z",
        });
      }
      if (url.includes("/remote-control/links")) {
        return jsonResponse({
          items: [
            {
              tenantId: "tenant-1",
              deviceId: "d1",
              meshNodeId: "node//abc123",
              meshGroupId: "mesh//tenant-1",
              rustdeskId: null,
              meshAgentVersion: "1.1.32",
              online: true,
              lastSeenAt: "2026-12-11T14:30:00.000Z",
              updatedBy: "admin",
              updatedAt: "2026-12-11T14:30:00.000Z",
            },
          ],
        });
      }
      if (url.includes("/remote-control/sessions")) {
        return jsonResponse({ items: [] });
      }
      if (url.includes("/remote-control/deploy-script")) {
        return jsonResponse({
          tenantId: "tenant-1",
          deploymentMethod: "intune",
          meshcentralUrl: "https://mesh.msp.example",
          meshGroupId: "mesh//tenant-1",
          windowsPowerShellScript: "# MeshAgent64.exe installer",
          linuxShellScript: "#!/usr/bin/env bash",
          intuneDetectionScript: "Get-Service -Name 'Mesh Agent'",
        });
      }
      return jsonResponse({}, 404);
    });

    render(
      <RemoteControlPanel
        tenantId="tenant-1"
        devices={[
          {
            id: "d1",
            tenantId: "tenant-1",
            hostname: "WKSTN-01",
            kind: "workstation",
            platform: "windows",
            serial: "SN-1",
            macAddress: null,
            osName: "Windows 11",
            osVersion: "24H2",
            vendor: "Dell",
            model: "Latitude",
            ipAddress: null,
            lastSeenAt: "2026-12-11T14:00:00.000Z",
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-11T14:00:00.000Z",
            sources: [],
            facts: [],
          },
        ]}
        initialDeviceId="d1"
        fetcher={fetcher}
      />,
    );

    await screen.findByTestId("remote-control-panel");

    fireEvent.click(screen.getByTestId("rc-toggle-deploy-scripts"));
    expect(screen.getByTestId("rc-deploy-scripts").textContent).toContain("MeshAgent64.exe");

    fireEvent.change(screen.getByLabelText("Session reason"), { target: { value: "TICKET-999" } });
    fireEvent.click(screen.getByTestId("rc-launch-btn"));

    const iframe = await screen.findByTestId("rc-meshcentral-iframe");
    expect(iframe.getAttribute("src")).toContain("https://mesh.msp.example/?");
    expect(iframe.getAttribute("src")).toContain("consent=1");
    expect(postCalls).toHaveLength(1);
    expect(postCalls[0]!.body).toMatchObject({ mode: "attended", capability: "desktop", reason: "TICKET-999" });
  });
});
