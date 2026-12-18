// Live HTTP RMM & Network Vendor Adapters (Phase 7A — EPIC-045 / EPIC-047).
//
// Implements concrete HTTP clients for:
//   - NinjaOne (OAuth2 client_credentials / bearer token; endpoints + network + script dispatch)
//   - ConnectWise Automate (REST API /cwa/api/v1; endpoints + script dispatch; no network per EPIC-045 §11.7)
//   - Auvik (REST API v1 Basic Auth; network devices + firmware + config backup freshness)
//
// Security invariant: credentials are ALWAYS resolved via `CredentialStore.readSecret(connection.secretRef)`.
// Secret material is never returned, logged, or placed in error messages.
import type {
  DeviceKind,
  DevicePlatform,
  RmmConnectionRecord,
} from "@m365-assess/contracts/fleet-devices";
import type { CredentialStore } from "../../credentials/store.js";
import type {
  AdapterTestResult,
  ExternalDeviceFactPayload,
  ExternalDevicePayload,
  ExternalOrganisation,
  ExternalScriptSummary,
  NetworkSourceAdapter,
  RmmVendorAdapter,
} from "./adapters.js";

export type HttpFetchFn = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export interface LiveAdapterOptions {
  readonly credentialStore: CredentialStore;
  readonly fetchFn?: HttpFetchFn;
  readonly now?: () => string;
  readonly timeoutMs?: number;
}

function normalizeBaseUrl(raw: string): string {
  const parsed = new URL(raw);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("baseUrl must use https:// or http://");
  }
  return parsed.toString().replace(/\/+$/, "");
}

async function resolveJsonSecret(
  store: CredentialStore,
  secretRef: string,
): Promise<Record<string, unknown>> {
  if (!secretRef.trim()) {
    throw new Error("connection secretRef is empty");
  }
  const raw = await store.readSecret(secretRef);
  if (!raw) {
    throw new Error(`credential secret not found for reference '${secretRef}'`);
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { token: raw.trim() };
  } catch {
    return { token: raw.trim() };
  }
}

async function fetchJson<T>(
  fetchFn: HttpFetchFn,
  url: string,
  init: RequestInit = {},
  timeoutMs = 15_000,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      ...init,
      signal: init.signal ?? controller.signal,
    });
    if (!res.ok) {
      throw new Error(`vendor HTTP ${res.status} (${res.statusText || "error"})`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

function mapNinjaNodeClass(nodeClass: string | undefined, osName: string | undefined): {
  kind: DeviceKind;
  platform: DevicePlatform;
} {
  const nc = (nodeClass ?? "").toUpperCase();
  const os = (osName ?? "").toLowerCase();
  if (nc === "NMS_ACCESS_POINT" || nc === "WIFI_ACCESS_POINT") {
    return { kind: "wireless", platform: os.includes("unifi") ? "unifi" : "other" };
  }
  if (nc.startsWith("NMS_") || nc === "FIREWALL" || nc === "ROUTER" || nc === "SWITCH") {
    const platform: DevicePlatform = os.includes("sonicwall")
      ? "sonicwall"
      : os.includes("forti")
        ? "fortigate"
        : os.includes("cisco")
          ? "cisco"
          : os.includes("unifi")
            ? "unifi"
            : "other";
    return { kind: "network", platform };
  }
  if (nc === "VMWARE_VM_HOST" || nc === "HYPERV_VMM_HOST" || os.includes("esxi")) {
    return { kind: "hypervisor", platform: nc.includes("HYPERV") ? "hyper-v" : "vmware-esxi" };
  }
  const isServer = nc.includes("SERVER") || os.includes("server") || os.includes("ubuntu") || os.includes("rhel") || os.includes("debian");
  const platform: DevicePlatform = os.includes("mac") || nc.includes("MAC")
    ? "macos"
    : os.includes("linux") || os.includes("ubuntu") || os.includes("rhel") || os.includes("debian") || nc.includes("LINUX")
      ? "linux"
      : "windows";
  return { kind: isServer ? "server" : "workstation", platform };
}

// ============================================================================
// 1. NinjaOne Live HTTP Adapter (EPIC-045 §11.2, §11.3)
// ============================================================================
export function createNinjaOneAdapter(options: LiveAdapterOptions): RmmVendorAdapter {
  const fetchFn = options.fetchFn ?? fetch;
  const now = options.now ?? (() => new Date().toISOString());
  const timeoutMs = options.timeoutMs ?? 15_000;
  const tokenCache = new Map<string, { token: string; expiresAtMs: number }>();

  async function getAccessToken(connection: RmmConnectionRecord): Promise<{ baseUrl: string; token: string }> {
    const baseUrl = normalizeBaseUrl(connection.baseUrl);
    const cached = tokenCache.get(connection.secretRef);
    if (cached && cached.expiresAtMs > Date.now() + 30_000) {
      return { baseUrl, token: cached.token };
    }
    const secret = await resolveJsonSecret(options.credentialStore, connection.secretRef);
    const directToken = typeof secret["accessToken"] === "string"
      ? secret["accessToken"]
      : typeof secret["token"] === "string"
        ? secret["token"]
        : null;
    if (directToken) {
      return { baseUrl, token: directToken };
    }

    const clientId = typeof secret["clientId"] === "string" ? secret["clientId"] : "";
    const clientSecret = typeof secret["clientSecret"] === "string" ? secret["clientSecret"] : "";
    if (!clientId || !clientSecret) {
      throw new Error("NinjaOne credential must provide { clientId, clientSecret } or { accessToken }");
    }
    const scope = typeof secret["scope"] === "string" && secret["scope"].trim() ? secret["scope"] : "monitoring management";
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
      scope,
    });
    const tokenRes = await fetchJson<{ access_token?: string; expires_in?: number }>(
      fetchFn,
      `${baseUrl}/ws/oauth/token`,
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: body.toString(),
      },
      timeoutMs,
    );
    if (!tokenRes.access_token) {
      throw new Error("NinjaOne OAuth token response missing access_token");
    }
    const ttlSec = typeof tokenRes.expires_in === "number" ? tokenRes.expires_in : 3600;
    tokenCache.set(connection.secretRef, {
      token: tokenRes.access_token,
      expiresAtMs: Date.now() + ttlSec * 1000,
    });
    return { baseUrl, token: tokenRes.access_token };
  }

  return {
    vendor: "ninjaone",
    source: "ninjaone",
    supportsEndpoints: true,
    supportsNetwork: true,
    supportsScriptDispatch: true,

    async test(connection): Promise<AdapterTestResult> {
      const capabilities = ["endpoints", "network", "script-dispatch"];
      try {
        const { baseUrl, token } = await getAccessToken(connection);
        const orgs = await fetchJson<unknown[]>(
          fetchFn,
          `${baseUrl}/v2/organizations`,
          { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } },
          timeoutMs,
        );
        return {
          ok: true,
          message: `NinjaOne API reachable (${Array.isArray(orgs) ? orgs.length : 0} organisations visible).`,
          capabilities,
        };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : String(err),
          capabilities,
        };
      }
    },

    async listOrganisations(connection): Promise<readonly ExternalOrganisation[]> {
      const { baseUrl, token } = await getAccessToken(connection);
      const raw = await fetchJson<Array<{ id: number | string; name: string; description?: string }>>(
        fetchFn,
        `${baseUrl}/v2/organizations`,
        { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } },
        timeoutMs,
      );
      return (Array.isArray(raw) ? raw : []).map((o) => ({
        externalOrgId: String(o.id),
        externalOrgName: o.name,
        domainHint: o.description ?? null,
      }));
    },

    async listDevices(connection, externalOrgId, since): Promise<readonly ExternalDevicePayload[]> {
      const { baseUrl, token } = await getAccessToken(connection);
      const query = since ? `?after=${encodeURIComponent(since)}` : "";
      const raw = await fetchJson<
        Array<{
          id: number | string;
          systemName?: string;
          dnsName?: string;
          nodeClass?: string;
          lastContact?: number;
          os?: { name?: string; buildNumber?: string; releaseId?: string };
          system?: { manufacturer?: string; model?: string; serialNumber?: string; biosSerialNumber?: string };
          ipAddresses?: string[];
          macAddresses?: string[];
        }>
      >(
        fetchFn,
        `${baseUrl}/v2/organization/${encodeURIComponent(externalOrgId)}/devices-detailed${query}`,
        { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } },
        timeoutMs,
      );
      return (Array.isArray(raw) ? raw : []).map((d) => {
        const { kind, platform } = mapNinjaNodeClass(d.nodeClass, d.os?.name);
        return {
          externalId: String(d.id),
          externalName: d.systemName ?? d.dnsName ?? String(d.id),
          kind,
          platform,
          hostname: d.dnsName ?? d.systemName ?? `ninja-${d.id}`,
          serial: d.system?.serialNumber ?? d.system?.biosSerialNumber ?? null,
          macAddress: d.macAddresses?.[0] ?? null,
          osName: d.os?.name ?? null,
          osVersion: d.os?.buildNumber ?? d.os?.releaseId ?? null,
          vendor: d.system?.manufacturer ?? null,
          model: d.system?.model ?? null,
          ipAddress: d.ipAddresses?.[0] ?? null,
          lastSeenAt: typeof d.lastContact === "number" ? new Date(d.lastContact * 1000).toISOString() : now(),
        };
      });
    },

    async getDeviceFacts(connection, externalDeviceId): Promise<readonly ExternalDeviceFactPayload[]> {
      const { baseUrl, token } = await getAccessToken(connection);
      const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
      const observedAt = now();
      const facts: ExternalDeviceFactPayload[] = [];

      // 1. OS Patches
      try {
        const patches = await fetchJson<Array<{ status?: string; severity?: string }>>(
          fetchFn,
          `${baseUrl}/v2/device/${encodeURIComponent(externalDeviceId)}/os-patches`,
          { headers },
          timeoutMs,
        );
        facts.push(evaluateNinjaOnePatches(patches, observedAt));
      } catch {
        // Optional per-device endpoint
      }

      // 2. Volumes / BitLocker encryption
      try {
        const volumes = await fetchJson<Array<{ name?: string; bitLockerStatus?: { protectionStatus?: string; conversionStatus?: string } }>>(
          fetchFn,
          `${baseUrl}/v2/device/${encodeURIComponent(externalDeviceId)}/volumes`,
          { headers },
          timeoutMs,
        );
        if (Array.isArray(volumes) && volumes.length > 0) {
          const sysVol = volumes.find((v) => (v.name ?? "").toUpperCase().startsWith("C")) ?? volumes[0]!;
          const prot = (sysVol.bitLockerStatus?.protectionStatus ?? "UNKNOWN").toUpperCase();
          const encrypted = prot === "ON" || prot === "PROTECTED";
          facts.push({
            factKind: "disk-encryption",
            status: encrypted ? "pass" : "fail",
            summary: `BitLocker on ${sysVol.name ?? "OS volume"}: ${prot}`,
            currentValue: prot,
            recommendedValue: "BitLocker ProtectionStatus = ON",
            observedAt,
            raw: { volume: sysVol.name, bitLockerStatus: sysVol.bitLockerStatus },
          });
        }
      } catch {
        // Optional per-device endpoint
      }

      // 3. Antivirus / EDR status
      try {
        const av = await fetchJson<Array<{ productName?: string; productState?: string; state?: string }>>(
          fetchFn,
          `${baseUrl}/v2/device/${encodeURIComponent(externalDeviceId)}/antivirus-status`,
          { headers },
          timeoutMs,
        );
        if (Array.isArray(av) && av.length > 0) {
          const active = av.some((a) => /ACTIVE|ON|ENABLED/i.test(`${a.productState ?? ""} ${a.state ?? ""}`));
          facts.push({
            factKind: "av-edr",
            status: active ? "pass" : "fail",
            summary: active
              ? `AV/EDR active (${av.map((a) => a.productName).filter(Boolean).join(", ")})`
              : "No active AV/EDR product reported",
            currentValue: av.map((a) => `${a.productName ?? "AV"}:${a.productState ?? a.state ?? "unknown"}`).join(", "),
            recommendedValue: "Active AV/EDR protection",
            observedAt,
            raw: { products: av },
          });
        }
      } catch {
        // Optional per-device endpoint
      }

      return facts;
    },

    async listScripts(connection): Promise<readonly ExternalScriptSummary[]> {
      const { baseUrl, token } = await getAccessToken(connection);
      const raw = await fetchJson<Array<{ id: number | string; name: string; description?: string }>>(
        fetchFn,
        `${baseUrl}/v2/automation/scripts`,
        { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } },
        timeoutMs,
      );
      return (Array.isArray(raw) ? raw : []).map((s) => ({
        externalScriptId: String(s.id),
        name: s.name,
        description: s.description ?? null,
      }));
    },

    async runScript(connection, externalDeviceId, externalScriptId, params) {
      const { baseUrl, token } = await getAccessToken(connection);
      const res = await fetchJson<{ uid?: string; id?: string | number; runRef?: string }>(
        fetchFn,
        `${baseUrl}/v2/device/${encodeURIComponent(externalDeviceId)}/script/run`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            type: "SCRIPT",
            id: Number.isFinite(Number(externalScriptId)) ? Number(externalScriptId) : externalScriptId,
            parameters: params,
          }),
        },
        timeoutMs,
      );
      return { runRef: String(res.runRef ?? res.uid ?? res.id ?? `ninja-run-${Date.now()}`) };
    },

    async getScriptResult(connection, runRef) {
      const { baseUrl, token } = await getAccessToken(connection);
      const res = await fetchJson<{ status?: string; output?: string; message?: string }>(
        fetchFn,
        `${baseUrl}/v2/device/script-run/${encodeURIComponent(runRef)}`,
        { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } },
        timeoutMs,
      );
      const rawStatus = (res.status ?? "").toUpperCase();
      const state =
        rawStatus === "COMPLETED" || rawStatus === "SUCCEEDED" || rawStatus === "SUCCESS"
          ? "succeeded"
          : rawStatus === "FAILED" || rawStatus === "ERROR"
            ? "failed"
            : rawStatus === "RUNNING"
              ? "running"
              : "queued";
      return { state, output: res.output ?? res.message ?? "" };
    },
  };
}

// ============================================================================
// 2. ConnectWise Automate Live HTTP Adapter (EPIC-045 §11.7 — endpoints only)
// ============================================================================
export function createAutomateAdapter(options: LiveAdapterOptions): RmmVendorAdapter {
  const fetchFn = options.fetchFn ?? fetch;
  const now = options.now ?? (() => new Date().toISOString());
  const timeoutMs = options.timeoutMs ?? 15_000;
  const tokenCache = new Map<string, { token: string; clientId: string; expiresAtMs: number }>();

  async function getAuth(connection: RmmConnectionRecord): Promise<{ baseUrl: string; token: string; clientId: string }> {
    const baseUrl = normalizeBaseUrl(connection.baseUrl);
    const cached = tokenCache.get(connection.secretRef);
    if (cached && cached.expiresAtMs > Date.now() + 30_000) {
      return { baseUrl, token: cached.token, clientId: cached.clientId };
    }
    const secret = await resolveJsonSecret(options.credentialStore, connection.secretRef);
    const clientId = typeof secret["clientId"] === "string" ? secret["clientId"] : "";
    const directToken = typeof secret["token"] === "string"
      ? secret["token"]
      : typeof secret["accessToken"] === "string"
        ? secret["accessToken"]
        : null;
    if (directToken) {
      return { baseUrl, token: directToken, clientId };
    }
    const username = typeof secret["username"] === "string" ? secret["username"] : "";
    const password = typeof secret["password"] === "string" ? secret["password"] : "";
    if (!clientId || !username || !password) {
      throw new Error("ConnectWise Automate credential must provide { clientId, username, password } or { clientId, token }");
    }
    const res = await fetchJson<{ AccessToken?: string; ExpirationDate?: string }>(
      fetchFn,
      `${baseUrl}/cwa/api/v1/apitoken`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          ClientId: clientId,
        },
        body: JSON.stringify({ UserName: username, Password: password }),
      },
      timeoutMs,
    );
    if (!res.AccessToken) {
      throw new Error("ConnectWise Automate token response missing AccessToken");
    }
    const expiresAtMs = res.ExpirationDate ? Date.parse(res.ExpirationDate) : Date.now() + 30 * 60 * 1000;
    tokenCache.set(connection.secretRef, { token: res.AccessToken, clientId, expiresAtMs });
    return { baseUrl, token: res.AccessToken, clientId };
  }

  function authHeaders(token: string, clientId: string): Record<string, string> {
    return {
      Authorization: `Bearer ${token}`,
      ...(clientId ? { ClientId: clientId } : {}),
      Accept: "application/json",
    };
  }

  return {
    vendor: "automate",
    source: "automate",
    supportsEndpoints: true,
    supportsNetwork: false,
    supportsScriptDispatch: true,

    async test(connection): Promise<AdapterTestResult> {
      const capabilities = ["endpoints", "script-dispatch"];
      try {
        const { baseUrl, token, clientId } = await getAuth(connection);
        const clients = await fetchJson<unknown[]>(
          fetchFn,
          `${baseUrl}/cwa/api/v1/clients?pageSize=1`,
          { headers: authHeaders(token, clientId) },
          timeoutMs,
        );
        return {
          ok: true,
          message: `ConnectWise Automate API reachable (${Array.isArray(clients) ? clients.length : 0} sample client(s) read).`,
          capabilities,
        };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : String(err),
          capabilities,
        };
      }
    },

    async listOrganisations(connection): Promise<readonly ExternalOrganisation[]> {
      const { baseUrl, token, clientId } = await getAuth(connection);
      const raw = await fetchJson<Array<{ Id: number | string; Name: string; Company?: string }>>(
        fetchFn,
        `${baseUrl}/cwa/api/v1/clients`,
        { headers: authHeaders(token, clientId) },
        timeoutMs,
      );
      return (Array.isArray(raw) ? raw : []).map((c) => ({
        externalOrgId: String(c.Id),
        externalOrgName: c.Name,
        domainHint: c.Company ?? null,
      }));
    },

    async listDevices(connection, externalOrgId): Promise<readonly ExternalDevicePayload[]> {
      const { baseUrl, token, clientId } = await getAuth(connection);
      const raw = await fetchJson<
        Array<{
          Id: number | string;
          ComputerName?: string;
          DomainName?: string;
          OperatingSystemName?: string;
          OperatingSystemVersion?: string;
          Type?: string;
          SerialNumber?: string;
          MACAddress?: string;
          LocalIPAddress?: string;
          LastContact?: string;
          Manufacturer?: string;
          Model?: string;
        }>
      >(
        fetchFn,
        `${baseUrl}/cwa/api/v1/computers?condition=${encodeURIComponent(`Client.Id=${externalOrgId}`)}`,
        { headers: authHeaders(token, clientId) },
        timeoutMs,
      );
      return (Array.isArray(raw) ? raw : []).map((c) => {
        const os = (c.OperatingSystemName ?? "").toLowerCase();
        const isServer = (c.Type ?? "").toLowerCase().includes("server") || os.includes("server");
        const platform: DevicePlatform = os.includes("mac")
          ? "macos"
          : os.includes("linux") || os.includes("ubuntu") || os.includes("rhel")
            ? "linux"
            : "windows";
        return {
          externalId: String(c.Id),
          externalName: c.ComputerName ?? String(c.Id),
          kind: isServer ? "server" : "workstation",
          platform,
          hostname: c.DomainName ? `${c.ComputerName ?? c.Id}.${c.DomainName}` : (c.ComputerName ?? `cwa-${c.Id}`),
          serial: c.SerialNumber ?? null,
          macAddress: c.MACAddress ?? null,
          osName: c.OperatingSystemName ?? null,
          osVersion: c.OperatingSystemVersion ?? null,
          vendor: c.Manufacturer ?? null,
          model: c.Model ?? null,
          ipAddress: c.LocalIPAddress ?? null,
          lastSeenAt: c.LastContact ?? now(),
        };
      });
    },

    async getDeviceFacts(connection, externalDeviceId): Promise<readonly ExternalDeviceFactPayload[]> {
      const { baseUrl, token, clientId } = await getAuth(connection);
      const headers = authHeaders(token, clientId);
      const observedAt = now();
      const facts: ExternalDeviceFactPayload[] = [];

      try {
        const summary = await fetchJson<{
          MissingCriticalPatches?: number;
          MissingSecurityPatches?: number;
          AntivirusName?: string;
          AntivirusActive?: boolean;
          BitLockerEnabled?: boolean;
        }>(
          fetchFn,
          `${baseUrl}/cwa/api/v1/computers/${encodeURIComponent(externalDeviceId)}/patchsummary`,
          { headers },
          timeoutMs,
        );
        facts.push(evaluateAutomatePatchSummary(summary, observedAt));
        if (typeof summary.AntivirusActive === "boolean") {
          facts.push({
            factKind: "av-edr",
            status: summary.AntivirusActive ? "pass" : "fail",
            summary: summary.AntivirusActive ? `AV active (${summary.AntivirusName ?? "installed"})` : "AV/EDR inactive",
            currentValue: summary.AntivirusActive ? (summary.AntivirusName ?? "Active") : "Inactive",
            recommendedValue: "Active AV/EDR",
            observedAt,
          });
        }
        if (typeof summary.BitLockerEnabled === "boolean") {
          facts.push({
            factKind: "disk-encryption",
            status: summary.BitLockerEnabled ? "pass" : "fail",
            summary: summary.BitLockerEnabled ? "BitLocker enabled" : "BitLocker disabled",
            currentValue: summary.BitLockerEnabled ? "Enabled" : "Disabled",
            recommendedValue: "BitLocker enabled",
            observedAt,
          });
        }
      } catch {
        // Optional endpoint
      }

      return facts;
    },

    async listScripts(connection): Promise<readonly ExternalScriptSummary[]> {
      const { baseUrl, token, clientId } = await getAuth(connection);
      const raw = await fetchJson<Array<{ ScriptId?: number | string; Id?: number | string; ScriptName?: string; Name?: string; Notes?: string }>>(
        fetchFn,
        `${baseUrl}/cwa/api/v1/scripts`,
        { headers: authHeaders(token, clientId) },
        timeoutMs,
      );
      return (Array.isArray(raw) ? raw : []).map((s) => ({
        externalScriptId: String(s.ScriptId ?? s.Id ?? ""),
        name: s.ScriptName ?? s.Name ?? "Unnamed Script",
        description: s.Notes ?? null,
      }));
    },

    async runScript(connection, externalDeviceId, externalScriptId, params) {
      const { baseUrl, token, clientId } = await getAuth(connection);
      const res = await fetchJson<{ ScriptStateId?: number | string; Id?: number | string }>(
        fetchFn,
        `${baseUrl}/cwa/api/v1/computers/${encodeURIComponent(externalDeviceId)}/scriptexecute`,
        {
          method: "POST",
          headers: { ...authHeaders(token, clientId), "Content-Type": "application/json" },
          body: JSON.stringify({
            ScriptId: Number.isFinite(Number(externalScriptId)) ? Number(externalScriptId) : externalScriptId,
            Parameters: params,
          }),
        },
        timeoutMs,
      );
      return { runRef: String(res.ScriptStateId ?? res.Id ?? `cwa-run-${Date.now()}`) };
    },

    async getScriptResult(connection, runRef) {
      const { baseUrl, token, clientId } = await getAuth(connection);
      const res = await fetchJson<{ Status?: string; Output?: string }>(
        fetchFn,
        `${baseUrl}/cwa/api/v1/scriptstates/${encodeURIComponent(runRef)}`,
        { headers: authHeaders(token, clientId) },
        timeoutMs,
      );
      const s = (res.Status ?? "").toLowerCase();
      const state = s.includes("complete") || s.includes("success")
        ? "succeeded"
        : s.includes("fail") || s.includes("error")
          ? "failed"
          : s.includes("run")
            ? "running"
            : "queued";
      return { state, output: res.Output ?? "" };
    },
  };
}

// ============================================================================
// 3. Auvik Network Live HTTP Adapter (EPIC-047 §11.1 — network & hypervisors)
// ============================================================================
export function createAuvikAdapter(options: LiveAdapterOptions): RmmVendorAdapter & NetworkSourceAdapter {
  const fetchFn = options.fetchFn ?? fetch;
  const now = options.now ?? (() => new Date().toISOString());
  const timeoutMs = options.timeoutMs ?? 15_000;

  async function getAuth(connection: RmmConnectionRecord): Promise<{ baseUrl: string; authHeader: string }> {
    const baseUrl = normalizeBaseUrl(connection.baseUrl);
    const secret = await resolveJsonSecret(options.credentialStore, connection.secretRef);
    const username = typeof secret["username"] === "string" ? secret["username"] : "";
    const apiKey = typeof secret["apiKey"] === "string" ? secret["apiKey"] : "";
    if (!username || !apiKey) {
      throw new Error("Auvik credential must provide { username, apiKey }");
    }
    const encoded = Buffer.from(`${username}:${apiKey}`, "utf8").toString("base64");
    return { baseUrl, authHeader: `Basic ${encoded}` };
  }

  function mapAuvikDeviceType(deviceType: string | undefined, makeModel: string | undefined): {
    kind: DeviceKind;
    platform: DevicePlatform;
  } {
    const dt = (deviceType ?? "").toLowerCase();
    const mm = (makeModel ?? "").toLowerCase();
    const platform: DevicePlatform = mm.includes("sonicwall")
      ? "sonicwall"
      : mm.includes("forti")
        ? "fortigate"
        : mm.includes("cisco")
          ? "cisco"
          : mm.includes("unifi") || mm.includes("ubiquiti")
            ? "unifi"
            : mm.includes("aruba")
              ? "aruba"
              : mm.includes("vmware") || mm.includes("esxi")
                ? "vmware-esxi"
                : mm.includes("hyper-v")
                  ? "hyper-v"
                  : "other";
    if (dt.includes("accesspoint") || dt.includes("wireless")) return { kind: "wireless", platform };
    if (dt.includes("hypervisor") || platform === "vmware-esxi" || platform === "hyper-v") return { kind: "hypervisor", platform };
    return { kind: "network", platform };
  }

  async function listSitesImpl(connection: RmmConnectionRecord): Promise<readonly ExternalOrganisation[]> {
    const { baseUrl, authHeader } = await getAuth(connection);
    const res = await fetchJson<{ data?: Array<{ id: string; attributes?: { domainPrefix?: string; tenantType?: string } }> }>(
      fetchFn,
      `${baseUrl}/v1/tenants`,
      { headers: { Authorization: authHeader, Accept: "application/vnd.api+json" } },
      timeoutMs,
    );
    return (res.data ?? []).map((t) => ({
      externalOrgId: t.id,
      externalOrgName: t.attributes?.domainPrefix ?? t.id,
      domainHint: t.attributes?.domainPrefix ?? null,
    }));
  }

  async function listNetworkDevicesImpl(
    connection: RmmConnectionRecord,
    externalSiteId: string,
  ): Promise<readonly ExternalDevicePayload[]> {
    const { baseUrl, authHeader } = await getAuth(connection);
    const res = await fetchJson<{
      data?: Array<{
        id: string;
        attributes?: {
          deviceName?: string;
          deviceType?: string;
          makeModel?: string;
          vendorName?: string;
          firmwareVersion?: string;
          softwareVersion?: string;
          serialNumber?: string;
          ipAddresses?: string[];
          lastSeenTime?: string;
        };
      }>;
    }>(
      fetchFn,
      `${baseUrl}/v1/inventory/device/info?tenants=${encodeURIComponent(externalSiteId)}`,
      { headers: { Authorization: authHeader, Accept: "application/vnd.api+json" } },
      timeoutMs,
    );
    return (res.data ?? []).map((d) => {
      const attrs = d.attributes ?? {};
      const { kind, platform } = mapAuvikDeviceType(attrs.deviceType, `${attrs.vendorName ?? ""} ${attrs.makeModel ?? ""}`);
      return {
        externalId: d.id,
        externalName: attrs.deviceName ?? d.id,
        kind,
        platform,
        hostname: attrs.deviceName ?? d.id,
        serial: attrs.serialNumber ?? null,
        osName: attrs.makeModel ?? attrs.deviceType ?? null,
        osVersion: attrs.firmwareVersion ?? attrs.softwareVersion ?? null,
        vendor: attrs.vendorName ?? null,
        model: attrs.makeModel ?? null,
        ipAddress: attrs.ipAddresses?.[0] ?? null,
        lastSeenAt: attrs.lastSeenTime ?? now(),
      };
    });
  }

  async function getNetworkFactsImpl(
    connection: RmmConnectionRecord,
    externalDeviceId: string,
  ): Promise<readonly ExternalDeviceFactPayload[]> {
    const { baseUrl, authHeader } = await getAuth(connection);
    const headers = { Authorization: authHeader, Accept: "application/vnd.api+json" };
    const observedAt = now();
    const facts: ExternalDeviceFactPayload[] = [];

    try {
      const detail = await fetchJson<{
        data?: { attributes?: { firmwareVersion?: string; softwareVersion?: string; deviceName?: string } };
      }>(
        fetchFn,
        `${baseUrl}/v1/inventory/device/info/${encodeURIComponent(externalDeviceId)}`,
        { headers },
        timeoutMs,
      );
      const fw = detail.data?.attributes?.firmwareVersion ?? detail.data?.attributes?.softwareVersion;
      if (fw) {
        facts.push({
          factKind: "firmware",
          status: "review",
          summary: `Observed firmware ${fw} via Auvik`,
          currentValue: fw,
          recommendedValue: "Supported current firmware release",
          observedAt,
          raw: detail.data?.attributes as Record<string, unknown>,
        });
      }
    } catch {
      // Optional detail lookup
    }

    try {
      const configs = await fetchJson<{
        data?: Array<{ attributes?: { backupTime?: string; isRunning?: boolean } }>;
      }>(
        fetchFn,
        `${baseUrl}/v1/inventory/configuration?filter[deviceId]=${encodeURIComponent(externalDeviceId)}`,
        { headers },
        timeoutMs,
      );
      const backupFact = evaluateAuvikConfigBackup(configs, observedAt);
      if (backupFact) facts.push(backupFact);
    } catch {
      // Optional config backup lookup
    }

    return facts;
  }

  return {
    vendor: "auvik",
    source: "auvik",
    supportsEndpoints: false,
    supportsNetwork: true,
    supportsScriptDispatch: false,

    async test(connection): Promise<AdapterTestResult> {
      const capabilities = ["network"];
      try {
        const sites = await listSitesImpl(connection);
        return {
          ok: true,
          message: `Auvik API reachable (${sites.length} site(s) visible).`,
          capabilities,
        };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : String(err),
          capabilities,
        };
      }
    },

    listOrganisations: listSitesImpl,
    listSites: listSitesImpl,
    listDevices: (conn, orgId) => listNetworkDevicesImpl(conn, orgId),
    listNetworkDevices: listNetworkDevicesImpl,
    getDeviceFacts: getNetworkFactsImpl,
    getNetworkFacts: getNetworkFactsImpl,
  };
}

// ─── Patch & config-backup evaluation (T-1003: fail closed on missing data) ──
//
// An RMM response that does not carry the data a status needs is never a Pass.
// Missing counts, an empty patch list or an absent backup timestamp evaluate to
// Review ("could not verify"), so a device rollup or framework control is not
// credited with patch or backup compliance that was never observed.

/** Configuration backups older than this are stale (matches network-posture CONFIG_BACKUP_MAX_AGE_DAYS). */
export const AUVIK_CONFIG_BACKUP_MAX_AGE_DAYS = 30;

function finiteCount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** NinjaOne `/v2/device/{id}/os-patches`: Pass only when patch rows were returned and none critical/important is pending. */
export function evaluateNinjaOnePatches(patches: unknown, observedAt: string): ExternalDeviceFactPayload {
  if (!Array.isArray(patches) || patches.length === 0) {
    return {
      factKind: "os-patch",
      status: "review",
      summary: "OS patch status unknown: NinjaOne returned no patch data for this device",
      currentValue: "Unknown (no patch data)",
      recommendedValue: "0 pending critical OS patches",
      observedAt,
      raw: { totalPatches: Array.isArray(patches) ? 0 : null },
    };
  }
  const rows = patches as Array<{ status?: string; severity?: string } | null>;
  const pendingCritical = rows.filter(
    (p) =>
      (p?.status ?? "").toUpperCase() !== "INSTALLED" &&
      ["CRITICAL", "IMPORTANT"].includes((p?.severity ?? "").toUpperCase()),
  ).length;
  return {
    factKind: "os-patch",
    status: pendingCritical > 0 ? "fail" : "pass",
    summary: pendingCritical > 0 ? `${pendingCritical} critical/important OS patch(es) pending` : "All critical OS patches installed",
    currentValue: `${pendingCritical} pending critical`,
    recommendedValue: "0 pending critical OS patches",
    observedAt,
    raw: { totalPatches: rows.length, pendingCritical },
  };
}

/**
 * ConnectWise Automate `/computers/{id}/patchsummary`: Pass only when both
 * MissingCriticalPatches and MissingSecurityPatches are reported as 0. A count
 * above 0 is a Fail even when the other is missing; otherwise missing counts are Review.
 */
export function evaluateAutomatePatchSummary(summary: unknown, observedAt: string): ExternalDeviceFactPayload {
  const record = summary && typeof summary === "object" && !Array.isArray(summary) ? (summary as Record<string, unknown>) : {};
  const critical = finiteCount(record["MissingCriticalPatches"]);
  const security = finiteCount(record["MissingSecurityPatches"]);
  const known = (critical ?? 0) + (security ?? 0);
  const base = {
    factKind: "os-patch" as const,
    recommendedValue: "0 missing critical/security patches",
    observedAt,
    raw: record,
  };
  if (known > 0) {
    return {
      ...base,
      status: "fail",
      summary: `${known} security/critical patch(es) missing`,
      currentValue: critical === null || security === null ? `${known}+ missing (partial data)` : `${known} missing`,
    };
  }
  if (critical === null || security === null) {
    return {
      ...base,
      status: "review",
      summary: "Patch status unknown: Automate did not report missing critical/security patch counts",
      currentValue: "Unknown (patch counts not reported)",
    };
  }
  return {
    ...base,
    status: "pass",
    summary: "Patched (0 missing critical/security patches)",
    currentValue: "0 missing",
  };
}

/**
 * Auvik `/v1/inventory/configuration`: Pass only for a backup captured within
 * AUVIK_CONFIG_BACKUP_MAX_AGE_DAYS of `nowIso`; an older backup is a Fail; a backup
 * whose time cannot be read is Review. No backups at all returns no fact, which
 * network posture reports as "unknown".
 */
export function evaluateAuvikConfigBackup(
  configs: { data?: Array<{ attributes?: { backupTime?: string } } | null> } | null | undefined,
  nowIso: string,
): ExternalDeviceFactPayload | null {
  const times = (Array.isArray(configs?.data) ? configs!.data : [])
    .map((c) => c?.attributes?.backupTime)
    .filter((t): t is string => typeof t === "string" && t.trim() !== "");
  if (times.length === 0) return null;
  const recommendedValue = `Configuration backup within ${AUVIK_CONFIG_BACKUP_MAX_AGE_DAYS} days`;
  const nowMs = Date.parse(nowIso);
  const parsed = times
    .map((t) => ({ t, ms: Date.parse(t) }))
    .filter((x) => Number.isFinite(x.ms))
    .sort((a, b) => a.ms - b.ms);
  const newest = parsed.at(-1);
  if (!newest || !Number.isFinite(nowMs) || newest.ms > nowMs + 5 * 60_000) {
    return {
      factKind: "config-backup",
      status: "review",
      summary: "Configuration backup time could not be verified",
      currentValue: times[times.length - 1] ?? null,
      recommendedValue,
      observedAt: nowIso,
    };
  }
  const ageDays = (nowMs - newest.ms) / 86_400_000;
  const fresh = ageDays <= AUVIK_CONFIG_BACKUP_MAX_AGE_DAYS;
  return {
    factKind: "config-backup",
    status: fresh ? "pass" : "fail",
    summary: fresh
      ? `Latest configuration backup captured ${newest.t}`
      : `Latest configuration backup is ${Math.floor(ageDays)} days old (captured ${newest.t})`,
    currentValue: newest.t,
    recommendedValue,
    observedAt: newest.t,
  };
}
