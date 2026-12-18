// Client API helpers for Unified Fleet Devices, RMM/Network Connections & First-Party Agents (Phases 6/7/8).
import type {
  AgentEnrolmentTokenRecord,
  AgentRecord,
  AgentReleaseChannelRecord,
  AgentReleaseHistoryEvent,
  AgentRole,
  CreatedAgentEnrolmentToken,
  DeviceFactKind,
  DeviceFactRecord,
  DeviceFactStatus,
  DeviceKind,
  DevicePlatform,
  DeviceReconciliationView,
  DeviceSourceKind,
  FleetDeviceView,
  RmmConnectionRecord,
  RmmDispatchRecord,
  RmmScriptRecord,
  RmmVendor,
  SourceAssignmentRole,
  TenantSourceAssignmentRecord,
} from "@m365-assess/contracts/fleet-devices";
import type { Fetcher } from "./remediationApi";

async function parseJsonOrThrow<T>(res: Response, fallback: string): Promise<T> {
  if (!res.ok) {
    let detail = res.statusText || fallback;
    try {
      const body = (await res.json()) as { message?: string; code?: string };
      if (body?.message) detail = body.code ? `${body.code}: ${body.message}` : body.message;
    } catch {
      // non-JSON
    }
    throw new Error(`HTTP ${res.status}: ${detail}`);
  }
  return (await res.json()) as T;
}

export async function fetchTenantFleetDevices(
  tenantId: string,
  filter?: { kind?: string; source?: string; search?: string },
  fetcher: Fetcher = fetch,
): Promise<{ tenantId: string; totalCount: number; items: FleetDeviceView[] }> {
  const qs = new URLSearchParams();
  if (filter?.kind) qs.set("kind", filter.kind);
  if (filter?.source) qs.set("source", filter.source);
  if (filter?.search) qs.set("search", filter.search);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/fleet-devices${suffix}`);
  return parseJsonOrThrow(res, "Failed to load fleet devices");
}

export async function upsertTenantFleetDevice(
  tenantId: string,
  input: {
    readonly hostname: string;
    readonly kind: DeviceKind;
    readonly platform: DevicePlatform;
    readonly source?: DeviceSourceKind;
    readonly serial?: string | null;
    readonly macAddress?: string | null;
    readonly osName?: string | null;
    readonly osVersion?: string | null;
    readonly vendor?: string | null;
    readonly model?: string | null;
    readonly ipAddress?: string | null;
  },
  fetcher: Fetcher = fetch,
): Promise<FleetDeviceView> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/fleet-devices`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow(res, "Failed to register fleet device");
}

export async function recordTenantDeviceFact(
  tenantId: string,
  deviceId: string,
  input: {
    readonly factKind: DeviceFactKind;
    readonly checkId?: string | null;
    readonly status: DeviceFactStatus;
    readonly summary: string;
    readonly currentValue?: string | null;
    readonly recommendedValue?: string | null;
    readonly source?: DeviceSourceKind;
  },
  fetcher: Fetcher = fetch,
): Promise<DeviceFactRecord> {
  const res = await fetcher(
    `/v1/tenants/${encodeURIComponent(tenantId)}/fleet-devices/${encodeURIComponent(deviceId)}/facts`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  return parseJsonOrThrow(res, "Failed to record posture fact");
}

export async function fetchTenantReconciliation(
  tenantId: string,
  fetcher: Fetcher = fetch,
): Promise<DeviceReconciliationView> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/fleet-devices/reconciliation`);
  return parseJsonOrThrow(res, "Failed to load device reconciliation");
}

export async function saveTenantSourceAssignments(
  tenantId: string,
  items: readonly {
    readonly role: SourceAssignmentRole;
    readonly source: DeviceSourceKind;
    readonly connectionId?: string | null;
    readonly enabled?: boolean;
  }[],
  fetcher: Fetcher = fetch,
): Promise<{ tenantId: string; items: TenantSourceAssignmentRecord[] }> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/source-assignments`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ items }),
  });
  return parseJsonOrThrow(res, "Failed to save source assignments");
}

export async function fetchRmmConnections(
  fetcher: Fetcher = fetch,
): Promise<RmmConnectionRecord[]> {
  const res = await fetcher("/v1/integrations/rmm/connections");
  const data = await parseJsonOrThrow<{ items: RmmConnectionRecord[] }>(res, "Failed to load RMM connections");
  return data.items;
}

/**
 * Vendor credential fields sent write-only to the BFF (T-0996). The BFF stores them under the
 * connection's own server-minted reference and never returns them; the UI never handles refs.
 */
export type RmmConnectionSecretInput = Readonly<Record<string, string>>;

export async function createRmmConnection(
  input: {
    readonly vendor: RmmVendor;
    readonly displayName: string;
    readonly baseUrl: string;
    readonly secret?: RmmConnectionSecretInput;
    readonly dispatchEnabled?: boolean;
  },
  fetcher: Fetcher = fetch,
): Promise<RmmConnectionRecord> {
  const res = await fetcher("/v1/integrations/rmm/connections", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow(res, "Failed to create RMM connection");
}

export async function setRmmConnectionSecret(
  connectionId: string,
  secret: RmmConnectionSecretInput,
  fetcher: Fetcher = fetch,
): Promise<{ connectionId: string; credentialStored: boolean }> {
  const res = await fetcher(`/v1/integrations/rmm/connections/${encodeURIComponent(connectionId)}/secret`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ secret }),
  });
  return parseJsonOrThrow(res, "Failed to store RMM connection credential");
}

export async function testRmmConnection(
  connectionId: string,
  fetcher: Fetcher = fetch,
): Promise<{ ok: boolean; message: string; capabilities: readonly string[] }> {
  const res = await fetcher(`/v1/integrations/rmm/connections/${encodeURIComponent(connectionId)}/test`, {
    method: "POST",
  });
  return parseJsonOrThrow(res, "Failed to test RMM connection");
}

export async function fetchTenantAgents(
  tenantId: string,
  fetcher: Fetcher = fetch,
): Promise<AgentRecord[]> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/agents`);
  const data = await parseJsonOrThrow<{ items: AgentRecord[] }>(res, "Failed to load portal agents");
  return data.items;
}

export async function fetchTenantAgentTokens(
  tenantId: string,
  fetcher: Fetcher = fetch,
): Promise<AgentEnrolmentTokenRecord[]> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/agents/enrolment-tokens`);
  const data = await parseJsonOrThrow<{ items: AgentEnrolmentTokenRecord[] }>(res, "Failed to load enrolment tokens");
  return data.items;
}

export async function createTenantAgentToken(
  tenantId: string,
  input: {
    readonly label: string;
    readonly enclaveTenantId?: string | null;
    readonly siteLabel?: string | null;
    readonly maxUses?: number;
    readonly expiresInHours?: number;
  },
  fetcher: Fetcher = fetch,
): Promise<CreatedAgentEnrolmentToken> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/agents/enrolment-tokens`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow(res, "Failed to create enrolment token");
}

export async function setTenantAgentRole(
  tenantId: string,
  agentId: string,
  role: AgentRole,
  fetcher: Fetcher = fetch,
): Promise<AgentRecord> {
  const res = await fetcher(
    `/v1/tenants/${encodeURIComponent(tenantId)}/agents/${encodeURIComponent(agentId)}/role`,
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ role }),
    },
  );
  return parseJsonOrThrow(res, "Failed to update agent role");
}

export async function revokeTenantAgent(
  tenantId: string,
  agentId: string,
  fetcher: Fetcher = fetch,
): Promise<AgentRecord> {
  const res = await fetcher(
    `/v1/tenants/${encodeURIComponent(tenantId)}/agents/${encodeURIComponent(agentId)}/revoke`,
    { method: "POST" },
  );
  return parseJsonOrThrow(res, "Failed to revoke agent");
}

export async function fetchAgentReleases(
  fetcher: Fetcher = fetch,
): Promise<{ channels: AgentReleaseChannelRecord[]; history: AgentReleaseHistoryEvent[] }> {
  const res = await fetcher("/v1/agent-releases");
  return parseJsonOrThrow(res, "Failed to load agent release channels");
}

export async function publishAgentRelease(
  payload: {
    readonly channel: "pilot" | "all";
    readonly version: string;
    readonly minSupportedVersion?: string;
    readonly releaseNotes?: string;
    readonly artifacts: {
      readonly windows?: { url: string; sha256: string; signature: string };
      readonly linux?: { url: string; sha256: string; signature: string };
    };
  },
  fetcher: Fetcher = fetch,
): Promise<AgentReleaseChannelRecord> {
  const res = await fetcher("/v1/agent-releases", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res, "Failed to publish signed agent release");
}

export async function promotePilotReleaseToAll(
  releaseNotes?: string,
  fetcher: Fetcher = fetch,
): Promise<AgentReleaseChannelRecord> {
  const res = await fetcher("/v1/agent-releases", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ promoteFrom: "pilot", channel: "all", releaseNotes }),
  });
  return parseJsonOrThrow(res, "Failed to promote pilot release to all");
}

export async function updateRmmConnection(
  connectionId: string,
  patch: { readonly enabled?: boolean; readonly dispatchEnabled?: boolean; readonly displayName?: string },
  fetcher: Fetcher = fetch,
): Promise<RmmConnectionRecord> {
  const res = await fetcher(`/v1/integrations/rmm/connections/${encodeURIComponent(connectionId)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
  return parseJsonOrThrow(res, "Failed to update RMM connection");
}

export async function syncRmmConnection(
  connectionId: string,
  fetcher: Fetcher = fetch,
): Promise<{ syncedDevices: number; syncedFacts: number }> {
  const res = await fetcher(`/v1/integrations/rmm/connections/${encodeURIComponent(connectionId)}/sync`, {
    method: "POST",
  });
  return parseJsonOrThrow(res, "Failed to sync RMM connection");
}

export async function fetchRmmScripts(
  connectionId: string,
  approvedOnly = false,
  fetcher: Fetcher = fetch,
): Promise<RmmScriptRecord[]> {
  const q = approvedOnly ? "?approvedOnly=true" : "";
  const res = await fetcher(`/v1/integrations/rmm/connections/${encodeURIComponent(connectionId)}/scripts${q}`);
  const data = await parseJsonOrThrow<{ items: RmmScriptRecord[] }>(res, "Failed to load RMM scripts");
  return data.items;
}

export async function syncRmmScripts(
  connectionId: string,
  fetcher: Fetcher = fetch,
): Promise<RmmScriptRecord[]> {
  const res = await fetcher(`/v1/integrations/rmm/connections/${encodeURIComponent(connectionId)}/scripts/sync`, {
    method: "POST",
  });
  const data = await parseJsonOrThrow<{ items: RmmScriptRecord[] }>(res, "Failed to sync RMM scripts");
  return data.items;
}

export async function setRmmScriptApproval(
  connectionId: string,
  scriptId: string,
  approved: boolean,
  fetcher: Fetcher = fetch,
): Promise<RmmScriptRecord> {
  const res = await fetcher(
    `/v1/integrations/rmm/connections/${encodeURIComponent(connectionId)}/scripts/${encodeURIComponent(scriptId)}`,
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ approved }),
    },
  );
  return parseJsonOrThrow(res, "Failed to update script approval");
}

export async function fetchDeviceRmmDispatches(
  tenantId: string,
  deviceId: string,
  fetcher: Fetcher = fetch,
): Promise<RmmDispatchRecord[]> {
  const res = await fetcher(
    `/v1/tenants/${encodeURIComponent(tenantId)}/fleet-devices/${encodeURIComponent(deviceId)}/rmm-dispatches`,
  );
  const data = await parseJsonOrThrow<{ items: RmmDispatchRecord[] }>(res, "Failed to load script dispatch history");
  return data.items;
}

export async function dispatchDeviceRmmScript(
  tenantId: string,
  deviceId: string,
  input: { readonly connectionId: string; readonly scriptId: string; readonly checkId?: string },
  fetcher: Fetcher = fetch,
): Promise<RmmDispatchRecord> {
  const res = await fetcher(
    `/v1/tenants/${encodeURIComponent(tenantId)}/fleet-devices/${encodeURIComponent(deviceId)}/rmm-dispatch`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  return parseJsonOrThrow(res, "Failed to dispatch RMM script");
}
