// Typed client for Embedded MeshCentral & RustDesk Remote Control routes (ADR-0021).
import type {
  DeviceRemoteControlLinkRecord,
  LaunchedRemoteControlSession,
  MeshAgentDeployScriptView,
  RemoteControlCapability,
  RemoteControlConfigRecord,
  RemoteControlDeploymentMethod,
  RemoteControlMode,
  RemoteControlProvider,
  RemoteControlSessionRecord,
  TenantRemoteControlPolicyRecord,
} from "@m365-assess/contracts/remote-control";
import type { Fetcher } from "./remediationApi";

async function parseJsonOrThrow<T>(res: Response, fallback: string): Promise<T> {
  if (!res.ok) {
    let detail = res.statusText || fallback;
    try {
      const body = (await res.json()) as { message?: string; error?: { message?: string } };
      detail = body?.error?.message ?? body?.message ?? detail;
    } catch {
      // non-JSON
    }
    throw new Error(`HTTP ${res.status}: ${detail}`);
  }
  return (await res.json()) as T;
}

export async function fetchRemoteControlConfig(fetcher: Fetcher = fetch): Promise<RemoteControlConfigRecord> {
  const res = await fetcher("/v1/admin/remote-control/config");
  return parseJsonOrThrow<RemoteControlConfigRecord>(res, "Failed to load remote-control config");
}

export async function saveRemoteControlConfig(
  input: Partial<RemoteControlConfigRecord> & { readonly loginTokenKeySecret?: string },
  fetcher: Fetcher = fetch,
): Promise<RemoteControlConfigRecord> {
  const res = await fetcher("/v1/admin/remote-control/config", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<RemoteControlConfigRecord>(res, "Failed to save remote-control config");
}

export async function fetchTenantRemoteControlPolicy(
  tenantId: string,
  fetcher: Fetcher = fetch,
): Promise<TenantRemoteControlPolicyRecord> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/remote-control/policy`);
  return parseJsonOrThrow<TenantRemoteControlPolicyRecord>(res, "Failed to load tenant remote-control policy");
}

export async function saveTenantRemoteControlPolicy(
  tenantId: string,
  input: {
    readonly enabled?: boolean;
    readonly providerOverride?: RemoteControlProvider | null;
    readonly meshGroupId?: string | null;
    readonly meshGroupName?: string | null;
    readonly allowAttended?: boolean;
    readonly allowUnattended?: boolean;
    readonly unattendedApprovedBy?: string | null;
    readonly unattendedApprovedAt?: string | null;
    readonly recordSessions?: boolean;
    readonly requireReason?: boolean;
    readonly deploymentMethod?: RemoteControlDeploymentMethod;
  },
  fetcher: Fetcher = fetch,
): Promise<TenantRemoteControlPolicyRecord> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/remote-control/policy`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<TenantRemoteControlPolicyRecord>(res, "Failed to save tenant remote-control policy");
}

export async function fetchMeshAgentDeployScript(
  tenantId: string,
  fetcher: Fetcher = fetch,
): Promise<MeshAgentDeployScriptView> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/remote-control/deploy-script`);
  return parseJsonOrThrow<MeshAgentDeployScriptView>(res, "Failed to load MeshAgent deployment scripts");
}

export async function fetchTenantRemoteControlLinks(
  tenantId: string,
  fetcher: Fetcher = fetch,
): Promise<DeviceRemoteControlLinkRecord[]> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/remote-control/links`);
  const data = await parseJsonOrThrow<{ items: DeviceRemoteControlLinkRecord[] }>(
    res,
    "Failed to load device remote-control links",
  );
  return data.items;
}

export async function saveDeviceRemoteControlLink(
  tenantId: string,
  deviceId: string,
  input: {
    readonly meshNodeId?: string | null;
    readonly meshGroupId?: string | null;
    readonly rustdeskId?: string | null;
    readonly meshAgentVersion?: string | null;
    readonly online?: boolean;
  },
  fetcher: Fetcher = fetch,
): Promise<DeviceRemoteControlLinkRecord> {
  const res = await fetcher(
    `/v1/tenants/${encodeURIComponent(tenantId)}/remote-control/devices/${encodeURIComponent(deviceId)}/link`,
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  return parseJsonOrThrow<DeviceRemoteControlLinkRecord>(res, "Failed to link device to remote control");
}

export async function fetchTenantRemoteControlSessions(
  tenantId: string,
  deviceId?: string,
  fetcher: Fetcher = fetch,
): Promise<RemoteControlSessionRecord[]> {
  const query = deviceId ? `?deviceId=${encodeURIComponent(deviceId)}` : "";
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/remote-control/sessions${query}`);
  const data = await parseJsonOrThrow<{ items: RemoteControlSessionRecord[] }>(
    res,
    "Failed to load remote-control sessions",
  );
  return data.items;
}

export async function launchRemoteControlSession(
  tenantId: string,
  deviceId: string,
  input: {
    readonly mode: RemoteControlMode;
    readonly capability: RemoteControlCapability;
    readonly reason: string;
    readonly provider?: RemoteControlProvider;
    readonly hostname?: string;
  },
  fetcher: Fetcher = fetch,
): Promise<LaunchedRemoteControlSession> {
  const res = await fetcher(
    `/v1/tenants/${encodeURIComponent(tenantId)}/remote-control/devices/${encodeURIComponent(deviceId)}/sessions`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  return parseJsonOrThrow<LaunchedRemoteControlSession>(res, "Failed to launch remote-control session");
}

export async function endRemoteControlSession(
  tenantId: string,
  sessionId: string,
  status: "ended" | "revoked" | "failed" = "ended",
  fetcher: Fetcher = fetch,
): Promise<RemoteControlSessionRecord> {
  const res = await fetcher(
    `/v1/tenants/${encodeURIComponent(tenantId)}/remote-control/sessions/${encodeURIComponent(sessionId)}/end`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status }),
    },
  );
  const data = await parseJsonOrThrow<{ session: RemoteControlSessionRecord }>(
    res,
    "Failed to end remote-control session",
  );
  return data.session;
}

export async function archiveRemoteControlRecording(
  tenantId: string,
  sessionId: string,
  input: {
    readonly filename: string;
    readonly mediaType?: string;
    readonly contentBase64: string;
    readonly durationSeconds?: number;
  },
  fetcher: Fetcher = fetch,
): Promise<{ session: RemoteControlSessionRecord; artifactId: string; sha256: string; sizeBytes: number }> {
  const res = await fetcher(
    `/v1/tenants/${encodeURIComponent(tenantId)}/remote-control/sessions/${encodeURIComponent(sessionId)}/recording`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  return parseJsonOrThrow(res, "Failed to archive session recording");
}
