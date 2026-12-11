// Client API helpers for Phase 8: Network, Wireless & Hypervisor Posture (EPIC-047).
import type { DevicePlatform } from "@m365-assess/contracts/fleet-devices";
import type {
  BoundaryRecord,
  ExposureFindingRecord,
  ExposureScanResult,
  FirewallConfigFormat,
  FirmwareReferenceRecord,
  NetworkPostureImportResult,
  NetworkPostureInventoryView,
  NetworkScopeEntry,
} from "@m365-assess/contracts/network-posture";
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

export async function fetchNetworkPostureInventory(
  tenantId: string,
  fetcher: Fetcher = fetch,
): Promise<NetworkPostureInventoryView> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/network/devices`);
  return parseJsonOrThrow(res, "Failed to load network posture inventory");
}

export async function addManualNetworkDevice(
  tenantId: string,
  input: {
    readonly hostname: string;
    readonly kind: "network" | "wireless" | "hypervisor";
    readonly platform: DevicePlatform;
    readonly vendor?: string | null;
    readonly model?: string | null;
    readonly osName?: string | null;
    readonly osVersion?: string | null;
    readonly ipAddress?: string | null;
    readonly attestationSummary?: string | null;
    readonly attestationExpiresAt?: string | null;
  },
  fetcher: Fetcher = fetch,
): Promise<unknown> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/network/devices`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow(res, "Failed to add network device");
}

export async function fetchNetworkScope(
  tenantId: string,
  fetcher: Fetcher = fetch,
): Promise<NetworkScopeEntry[]> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/network/scope`);
  const data = await parseJsonOrThrow<{ items: NetworkScopeEntry[] }>(res, "Failed to load network scope");
  return data.items;
}

export async function saveNetworkScope(
  tenantId: string,
  items: readonly { readonly address: string; readonly label?: string | null }[],
  fetcher: Fetcher = fetch,
): Promise<NetworkScopeEntry[]> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/network/scope`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ items }),
  });
  const data = await parseJsonOrThrow<{ items: NetworkScopeEntry[] }>(res, "Failed to save network scope");
  return data.items;
}

export async function fetchExposureFindings(
  tenantId: string,
  fetcher: Fetcher = fetch,
): Promise<ExposureFindingRecord[]> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/network/exposure`);
  const data = await parseJsonOrThrow<{ items: ExposureFindingRecord[] }>(res, "Failed to load exposure findings");
  return data.items;
}

export async function runExposureScan(
  tenantId: string,
  fetcher: Fetcher = fetch,
): Promise<ExposureScanResult> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/network/exposure/scan`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  return parseJsonOrThrow(res, "Failed to run exposure scan");
}

export async function updateExposureFinding(
  tenantId: string,
  findingId: string,
  input: { readonly accepted: boolean; readonly reason?: string | null },
  fetcher: Fetcher = fetch,
): Promise<ExposureFindingRecord> {
  const res = await fetcher(
    `/v1/tenants/${encodeURIComponent(tenantId)}/network/exposure/${encodeURIComponent(findingId)}`,
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  return parseJsonOrThrow(res, "Failed to update exposure finding");
}

export async function fetchNetworkBoundary(
  tenantId: string,
  fetcher: Fetcher = fetch,
): Promise<BoundaryRecord> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/network/boundary`);
  return parseJsonOrThrow(res, "Failed to load boundary record");
}

export async function saveNetworkBoundary(
  tenantId: string,
  input: {
    readonly description: string;
    readonly boundaryDeviceIds: readonly string[];
    readonly diagramContentBase64?: string;
    readonly diagramFilename?: string;
    readonly diagramMediaType?: string;
  },
  fetcher: Fetcher = fetch,
): Promise<BoundaryRecord> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/network/boundary`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow(res, "Failed to save boundary record");
}

export async function fetchFirmwareReferences(
  fetcher: Fetcher = fetch,
): Promise<FirmwareReferenceRecord[]> {
  const res = await fetcher("/v1/network/firmware-references");
  const data = await parseJsonOrThrow<{ items: FirmwareReferenceRecord[] }>(res, "Failed to load firmware references");
  return data.items;
}

export async function upsertFirmwareReference(
  input: {
    readonly vendor: string;
    readonly model: string;
    readonly latestVersion: string;
    readonly endOfSupportAt?: string | null;
    readonly source: string;
  },
  fetcher: Fetcher = fetch,
): Promise<FirmwareReferenceRecord> {
  const res = await fetcher("/v1/network/firmware-references", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow(res, "Failed to save firmware reference");
}

export async function importNetworkPostureReport(
  tenantId: string,
  report: Record<string, unknown>,
  archiveEvidence = true,
  fetcher: Fetcher = fetch,
): Promise<NetworkPostureImportResult> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/network/import-report`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ report, archiveEvidence }),
  });
  return parseJsonOrThrow(res, "Failed to import network posture collector report");
}

export async function parseFirewallConfig(
  tenantId: string,
  input: {
    readonly configContent: string;
    readonly format?: FirewallConfigFormat;
    readonly filename?: string;
    readonly exportedAt?: string | null;
    readonly archiveEvidence?: boolean;
  },
  fetcher: Fetcher = fetch,
): Promise<NetworkPostureImportResult> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/network/parse-firewall-config`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow(res, "Failed to parse offline firewall configuration");
}
