import { describe, expect, it, vi } from "vitest";
import type { RmmConnectionRecord } from "@m365-assess/contracts/fleet-devices";
import { createInMemoryCredentialStore } from "../../credentials/store.js";
import {
  createAutomateAdapter,
  createAuvikAdapter,
  createNinjaOneAdapter,
  evaluateAutomatePatchSummary,
  evaluateAuvikConfigBackup,
  evaluateNinjaOnePatches,
  type HttpFetchFn,
} from "./vendor-adapters.js";

function jsonResp(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeConn(vendor: RmmConnectionRecord["vendor"], baseUrl: string, secretRef: string): RmmConnectionRecord {
  return {
    id: `conn-${vendor}`,
    vendor,
    displayName: `${vendor} prod`,
    baseUrl,
    secretRef,
    enabled: true,
    dispatchEnabled: true,
    lastSyncAt: null,
    lastSyncStatus: "never",
    lastSyncError: null,
    deviceCount: 0,
    createdBy: "admin@contoso.example",
    createdAt: "2026-12-09T00:00:00.000Z",
    updatedAt: "2026-12-09T00:00:00.000Z",
  };
}

describe("Live RMM & Network HTTP Vendor Adapters (recorded fixture contracts)", () => {
  it("NinjaOne: fetches OAuth token via CredentialStore, lists orgs, endpoints + network devices, facts, and scripts", async () => {
    const store = createInMemoryCredentialStore({
      "ref://rmm/ninja": JSON.stringify({ clientId: "ninja-cid", clientSecret: "ninja-csec" }),
    });
    const fetchMock: HttpFetchFn = vi.fn(async (input) => {
      const url = String(input);
      if (url.endsWith("/ws/oauth/token")) return jsonResp({ access_token: "tok-123", expires_in: 3600 });
      if (url.endsWith("/v2/organizations")) return jsonResp([{ id: 42, name: "Contoso HQ", description: "contoso.example" }]);
      if (url.includes("/v2/organization/42/devices-detailed")) {
        return jsonResp([
          {
            id: 101,
            systemName: "WKSTN-01",
            dnsName: "wkstn-01.contoso.example",
            nodeClass: "WINDOWS_WORKSTATION",
            os: { name: "Windows 11 Pro", buildNumber: "26100" },
            system: { manufacturer: "Dell", model: "Latitude 5440", serialNumber: "SN-DELL-1" },
            ipAddresses: ["192.0.2.10"],
            macAddresses: ["AA:BB:CC:DD:EE:01"],
          },
          {
            id: 102,
            systemName: "FW-EDGE-01",
            nodeClass: "NMS_FIREWALL",
            os: { name: "SonicWall SonicOS", buildNumber: "7.1.3" },
            system: { manufacturer: "SonicWall", model: "TZ470" },
            ipAddresses: ["192.0.2.1"],
          },
        ]);
      }
      if (url.includes("/v2/device/101/os-patches")) return jsonResp([{ status: "APPROVED", severity: "CRITICAL" }]);
      if (url.includes("/v2/device/101/volumes")) return jsonResp([{ name: "C:", bitLockerStatus: { protectionStatus: "ON" } }]);
      if (url.includes("/v2/device/101/antivirus-status")) return jsonResp([{ productName: "Microsoft Defender", productState: "ACTIVE" }]);
      if (url.endsWith("/v2/automation/scripts")) return jsonResp([{ id: 700, name: "Enable BitLocker", description: "Turns on BitLocker" }]);
      if (url.includes("/v2/device/101/script/run")) return jsonResp({ uid: "run-abc-1" });
      if (url.includes("/v2/device/script-run/run-abc-1")) return jsonResp({ status: "COMPLETED", output: "BitLocker enabled on C:" });
      return jsonResp({}, 404);
    });

    const adapter = createNinjaOneAdapter({ credentialStore: store, fetchFn: fetchMock, now: () => "2026-12-09T18:00:00.000Z" });
    const conn = makeConn("ninjaone", "https://app.ninjarmm.example", "ref://rmm/ninja");

    const testRes = await adapter.test(conn);
    expect(testRes.ok).toBe(true);
    expect(testRes.capabilities).toContain("network");

    const orgs = await adapter.listOrganisations(conn);
    expect(orgs[0]?.externalOrgId).toBe("42");

    const devices = await adapter.listDevices(conn, "42");
    expect(devices).toHaveLength(2);
    expect(devices[0]?.kind).toBe("workstation");
    expect(devices[1]?.kind).toBe("network");
    expect(devices[1]?.platform).toBe("sonicwall");

    const facts = await adapter.getDeviceFacts(conn, "101");
    expect(facts.find((f) => f.factKind === "os-patch")?.status).toBe("fail");
    expect(facts.find((f) => f.factKind === "disk-encryption")?.status).toBe("pass");
    expect(facts.find((f) => f.factKind === "av-edr")?.status).toBe("pass");

    const scripts = await adapter.listScripts!(conn);
    expect(scripts[0]?.externalScriptId).toBe("700");

    const run = await adapter.runScript!(conn, "101", "700", {});
    expect(run.runRef).toBe("run-abc-1");
    const result = await adapter.getScriptResult!(conn, run.runRef);
    expect(result.state).toBe("succeeded");
    expect(result.output).toContain("BitLocker");
  });

  it("ConnectWise Automate: authenticates via CredentialStore, syncs endpoints & facts, and dispatches scripts", async () => {
    const store = createInMemoryCredentialStore({
      "ref://rmm/cwa": JSON.stringify({ clientId: "cwa-cid", username: "svc-api", password: "secret-password" }),
    });
    const fetchMock: HttpFetchFn = vi.fn(async (input) => {
      const url = String(input);
      if (url.endsWith("/cwa/api/v1/apitoken")) return jsonResp({ AccessToken: "cwa-tok" });
      if (url.includes("/cwa/api/v1/clients")) return jsonResp([{ Id: 10, Name: "Fabrikam LLC" }]);
      if (url.includes("/cwa/api/v1/computers?")) {
        return jsonResp([
          {
            Id: 501,
            ComputerName: "SRV-DC01",
            DomainName: "fabrikam.local",
            OperatingSystemName: "Windows Server 2022 Standard",
            OperatingSystemVersion: "10.0.20348",
            Type: "Server",
            SerialNumber: "SN-SRV-1",
          },
        ]);
      }
      if (url.includes("/patchsummary")) return jsonResp({ MissingCriticalPatches: 0, MissingSecurityPatches: 0, AntivirusName: "Defender", AntivirusActive: true });
      if (url.endsWith("/cwa/api/v1/scripts")) return jsonResp([{ ScriptId: 99, ScriptName: "Force Patch Scan" }]);
      if (url.includes("/scriptexecute")) return jsonResp({ ScriptStateId: 888 });
      if (url.includes("/scriptstates/888")) return jsonResp({ Status: "Completed", Output: "Patch scan finished" });
      return jsonResp({}, 404);
    });

    const adapter = createAutomateAdapter({ credentialStore: store, fetchFn: fetchMock, now: () => "2026-12-09T18:00:00.000Z" });
    const conn = makeConn("automate", "https://automate.fabrikam.example", "ref://rmm/cwa");

    expect(adapter.supportsNetwork).toBe(false);
    expect((await adapter.test(conn)).ok).toBe(true);
    const devices = await adapter.listDevices(conn, "10");
    expect(devices[0]?.kind).toBe("server");
    const facts = await adapter.getDeviceFacts(conn, "501");
    expect(facts.find((f) => f.factKind === "os-patch")?.status).toBe("pass");
    const run = await adapter.runScript!(conn, "501", "99", {});
    expect(run.runRef).toBe("888");
    const res = await adapter.getScriptResult!(conn, "888");
    expect(res.state).toBe("succeeded");
  });

  it("Auvik: uses Basic Auth from CredentialStore and maps network devices, firmware, and config backups", async () => {
    const store = createInMemoryCredentialStore({
      "ref://net/auvik": JSON.stringify({ username: "api@msp.example", apiKey: "auvik-key" }),
    });
    const fetchMock: HttpFetchFn = vi.fn(async (input) => {
      const url = String(input);
      if (url.endsWith("/v1/tenants")) return jsonResp({ data: [{ id: "site-1", attributes: { domainPrefix: "contoso-hq" } }] });
      if (url.includes("/v1/inventory/device/info?tenants=site-1")) {
        return jsonResp({
          data: [
            {
              id: "auv-fw-1",
              attributes: {
                deviceName: "HQ-TZ470",
                deviceType: "firewall",
                vendorName: "SonicWall",
                makeModel: "TZ470",
                firmwareVersion: "7.1.3-7015",
                serialNumber: "SN-SW-1",
                ipAddresses: ["192.0.2.1"],
              },
            },
          ],
        });
      }
      if (url.includes("/v1/inventory/device/info/auv-fw-1")) {
        return jsonResp({ data: { attributes: { firmwareVersion: "7.1.3-7015" } } });
      }
      if (url.includes("/v1/inventory/configuration")) {
        return jsonResp({ data: [{ attributes: { backupTime: "2026-12-08T03:00:00.000Z" } }] });
      }
      return jsonResp({}, 404);
    });

    const adapter = createAuvikAdapter({ credentialStore: store, fetchFn: fetchMock, now: () => "2026-12-09T18:00:00.000Z" });
    const conn = makeConn("auvik", "https://auvikapi.us1.my.auvik.example", "ref://net/auvik");

    expect(adapter.supportsScriptDispatch).toBe(false);
    expect((await adapter.test(conn)).ok).toBe(true);
    const devices = await adapter.listNetworkDevices(conn, "site-1");
    expect(devices[0]?.kind).toBe("network");
    expect(devices[0]?.platform).toBe("sonicwall");
    const facts = await adapter.getNetworkFacts(conn, "auv-fw-1");
    expect(facts.find((f) => f.factKind === "firmware")?.currentValue).toBe("7.1.3-7015");
    expect(facts.find((f) => f.factKind === "config-backup")?.status).toBe("pass");
  });

  it("reports missing secretRef cleanly without leaking secrets", async () => {
    const store = createInMemoryCredentialStore({});
    const adapter = createNinjaOneAdapter({ credentialStore: store });
    const res = await adapter.test(makeConn("ninjaone", "https://app.ninjarmm.example", "ref://missing"));
    expect(res.ok).toBe(false);
    expect(res.message).toContain("ref://missing");
  });
});

// T-1003 (MOCK-10, MOCK-14): missing or empty RMM data is never a Pass.
describe("RMM patch and config-backup facts fail closed on missing data", () => {
  const NOW = "2026-12-09T18:00:00.000Z";

  it("Automate: a patch summary without the patch counts is Review, not Pass", async () => {
    const store = createInMemoryCredentialStore({
      "ref://rmm/cwa": JSON.stringify({ clientId: "cwa-cid", username: "svc-api", password: "secret-password" }),
    });
    const fetchMock: HttpFetchFn = vi.fn(async (input) => {
      const url = String(input);
      if (url.endsWith("/cwa/api/v1/apitoken")) return jsonResp({ AccessToken: "cwa-tok" });
      if (url.includes("/patchsummary")) return jsonResp({ AntivirusName: "Defender", AntivirusActive: true });
      return jsonResp({}, 404);
    });
    const adapter = createAutomateAdapter({ credentialStore: store, fetchFn: fetchMock, now: () => NOW });
    const facts = await adapter.getDeviceFacts(makeConn("automate", "https://automate.fabrikam.example", "ref://rmm/cwa"), "501");
    const patch = facts.find((f) => f.factKind === "os-patch");
    expect(patch?.status).toBe("review");
    expect(patch?.summary).not.toMatch(/Patched/);
  });

  it("Automate: evaluateAutomatePatchSummary covers partial and complete counts", () => {
    expect(evaluateAutomatePatchSummary({ MissingCriticalPatches: 0 }, NOW).status).toBe("review");
    expect(evaluateAutomatePatchSummary({ MissingSecurityPatches: 2 }, NOW).status).toBe("fail");
    expect(evaluateAutomatePatchSummary({ MissingCriticalPatches: "0", MissingSecurityPatches: 0 }, NOW).status).toBe("review");
    expect(evaluateAutomatePatchSummary(null, NOW).status).toBe("review");
    expect(evaluateAutomatePatchSummary({ MissingCriticalPatches: 0, MissingSecurityPatches: 0 }, NOW).status).toBe("pass");
    expect(evaluateAutomatePatchSummary({ MissingCriticalPatches: 1, MissingSecurityPatches: 0 }, NOW).status).toBe("fail");
  });

  it("NinjaOne: an empty os-patches list is Review, not Pass", async () => {
    const store = createInMemoryCredentialStore({
      "ref://rmm/ninja": JSON.stringify({ clientId: "ninja-cid", clientSecret: "ninja-csec" }),
    });
    const fetchMock: HttpFetchFn = vi.fn(async (input) => {
      const url = String(input);
      if (url.endsWith("/ws/oauth/token")) return jsonResp({ access_token: "tok-123", expires_in: 3600 });
      if (url.includes("/v2/device/101/os-patches")) return jsonResp([]);
      return jsonResp({}, 404);
    });
    const adapter = createNinjaOneAdapter({ credentialStore: store, fetchFn: fetchMock, now: () => NOW });
    const facts = await adapter.getDeviceFacts(makeConn("ninjaone", "https://app.ninjarmm.example", "ref://rmm/ninja"), "101");
    const patch = facts.find((f) => f.factKind === "os-patch");
    expect(patch?.status).toBe("review");
    expect(patch?.summary).not.toMatch(/All critical OS patches installed/);
  });

  it("NinjaOne: evaluateNinjaOnePatches passes only on returned rows with nothing critical pending", () => {
    expect(evaluateNinjaOnePatches(undefined, NOW).status).toBe("review");
    expect(evaluateNinjaOnePatches({}, NOW).status).toBe("review");
    expect(evaluateNinjaOnePatches([{ status: "INSTALLED", severity: "CRITICAL" }], NOW).status).toBe("pass");
    expect(evaluateNinjaOnePatches([{ status: "APPROVED", severity: "IMPORTANT" }], NOW).status).toBe("fail");
  });

  it("Auvik: a stale backup is Fail, an unreadable one is Review, a recent one is Pass, none is no fact", async () => {
    const backups: Record<string, unknown> = {
      "auv-old": { data: [{ attributes: { backupTime: "2026-09-01T03:00:00.000Z" } }] },
      "auv-bad": { data: [{ attributes: { backupTime: "not-a-date" } }] },
      "auv-new": { data: [{ attributes: { backupTime: "2026-10-01T03:00:00.000Z" } }, { attributes: { backupTime: "2026-12-08T03:00:00.000Z" } }] },
      "auv-none": { data: [] },
    };
    const store = createInMemoryCredentialStore({
      "ref://net/auvik": JSON.stringify({ username: "api@msp.example", apiKey: "auvik-key" }),
    });
    const fetchMock: HttpFetchFn = vi.fn(async (input) => {
      const url = decodeURIComponent(String(input));
      const match = /filter\[deviceId\]=([\w-]+)/.exec(url);
      if (url.includes("/v1/inventory/configuration") && match) return jsonResp(backups[match[1]!] ?? {});
      return jsonResp({}, 404);
    });
    const adapter = createAuvikAdapter({ credentialStore: store, fetchFn: fetchMock, now: () => NOW });
    const conn = makeConn("auvik", "https://auvikapi.us1.my.auvik.example", "ref://net/auvik");
    const backupOf = async (id: string) =>
      (await adapter.getNetworkFacts(conn, id)).find((f) => f.factKind === "config-backup");

    expect((await backupOf("auv-old"))?.status).toBe("fail");
    expect((await backupOf("auv-bad"))?.status).toBe("review");
    const fresh = await backupOf("auv-new");
    expect(fresh?.status).toBe("pass");
    expect(fresh?.observedAt).toBe("2026-12-08T03:00:00.000Z");
    expect(await backupOf("auv-none")).toBeUndefined();
  });

  it("Auvik: evaluateAuvikConfigBackup treats a future backup time as unverifiable", () => {
    expect(evaluateAuvikConfigBackup({ data: [{ attributes: { backupTime: "2027-06-01T00:00:00.000Z" } }] }, NOW)?.status).toBe("review");
    expect(evaluateAuvikConfigBackup(undefined, NOW)).toBeNull();
  });
});
