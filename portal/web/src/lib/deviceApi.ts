// deviceApi.ts — Client API helpers for managed devices (EPIC-018 SPEC.md §3.1, §6; T-0348).
import { ApiWriteError, readWriteResult } from "./apiWrite";

export interface DeviceItem {
  readonly id: string;
  readonly deviceName: string;
  readonly name: string;
  readonly ownerUpn: string;
  readonly platform: string;
  readonly compliance: string;
  readonly ownership: string;
  readonly lastCheckIn: string;
  readonly enrolled: string;
  readonly serial: string;
  readonly encrypted: boolean;
  readonly osVersion: string;
}

export interface DevicesPage {
  readonly tenantId: string;
  readonly totalCount: number;
  readonly items: readonly DeviceItem[];
  readonly nextCursor: string | null;
}

export interface DevicesFilter {
  readonly platform?: string;
  readonly compliance?: string;
  readonly ownership?: string;
  readonly lastCheckIn?: "7d" | "30d" | "90d";
  readonly encrypted?: boolean;
  readonly search?: string;
  readonly cursor?: string | null;
  readonly limit?: number;
}

export class DeviceApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "DeviceApiError";
  }
}

async function throwApiError(res: Response, fallback: string): Promise<never> {
  const body = (await res.json().catch(() => ({}))) as { message?: string; code?: string };
  throw new DeviceApiError(body.message || `${fallback}: HTTP ${res.status}`, res.status, body.code);
}

export async function fetchDevices(
  tenantId: string,
  filter?: DevicesFilter,
  baseUrl = "",
): Promise<DevicesPage> {
  const params = new URLSearchParams();
  if (filter?.platform) params.set("platform", filter.platform);
  if (filter?.compliance) params.set("compliance", filter.compliance);
  if (filter?.ownership) params.set("ownership", filter.ownership);
  if (filter?.lastCheckIn) params.set("lastCheckIn", filter.lastCheckIn);
  if (filter?.encrypted !== undefined) params.set("encrypted", String(filter.encrypted));
  if (filter?.search) params.set("search", filter.search);
  if (filter?.cursor) params.set("cursor", filter.cursor);
  if (filter?.limit !== undefined) params.set("limit", String(filter.limit));

  const query = params.toString() ? `?${params.toString()}` : "";
  const res = await fetch(
    `${baseUrl}/v1/tenants/${encodeURIComponent(tenantId)}/devices${query}`,
  );
  if (!res.ok) await throwApiError(res, "Failed to list devices");
  return res.json() as Promise<DevicesPage>;
}

export interface DeviceOverview {
  readonly deviceName: string;
  readonly ownerUpn: string;
  readonly platform: string;
  readonly osVersion: string;
  readonly compliance: string;
  readonly ownership: string;
  readonly lastCheckIn: string;
  readonly enrolled: string;
  readonly serial: string;
  readonly encrypted: boolean;
  readonly deviceType: string;
  readonly managementState: string;
}

export interface DeviceHardware {
  readonly model: string;
  readonly manufacturer: string;
  readonly serialNumber: string;
  readonly storageSpace: number;
  readonly totalStorage: number;
  readonly phoneNumber: string;
  readonly imei: string;
}

export interface DeviceSoftware {
  readonly id: string;
  readonly displayName: string;
  readonly version: string;
  readonly publisher: string;
}

export interface DevicePolicy {
  readonly id: string;
  readonly displayName: string;
  readonly state: string;
  readonly lastReported: string;
  readonly type: string;
}

export interface DeviceEncryption {
  readonly encrypted: boolean;
  readonly keyType: string;
}

export interface DeviceDetail {
  readonly tenantId: string;
  readonly deviceId: string;
  readonly overview: DeviceOverview;
  readonly hardware: DeviceHardware;
  readonly software: readonly DeviceSoftware[];
  readonly policies: readonly DevicePolicy[];
  readonly encryption: DeviceEncryption;
  readonly retrievedAt: string;
}

export interface DeviceAction {
  readonly id: string;
  readonly tenantId: string;
  readonly deviceId: string;
  readonly action: string;
  readonly reason: string | null;
  readonly state: string;
  readonly appliedAt: string;
  readonly appliedBy: string;
  readonly result: string;
}

export async function fetchDeviceDetail(
  tenantId: string,
  deviceId: string,
  baseUrl = "",
): Promise<DeviceDetail> {
  const res = await fetch(
    `${baseUrl}/v1/tenants/${encodeURIComponent(tenantId)}/devices/${encodeURIComponent(deviceId)}`,
  );
  if (!res.ok) await throwApiError(res, "Failed to get device detail");
  return res.json() as Promise<DeviceDetail>;
}

export async function fetchDeviceActions(
  tenantId: string,
  deviceId: string,
  baseUrl = "",
): Promise<readonly DeviceAction[]> {
  const res = await fetch(
    `${baseUrl}/v1/tenants/${encodeURIComponent(tenantId)}/devices/${encodeURIComponent(deviceId)}/actions`,
  );
  if (!res.ok) await throwApiError(res, "Failed to get device actions");
  const body = (await res.json()) as { actions: DeviceAction[] };
  return body.actions ?? [];
}

export type DeviceActionKind = "sync" | "retire";
export type DestructiveDeviceActionKind = "wipe" | "fresh-start";

export interface DeviceActionResult {
  readonly tenantId: string;
  readonly deviceId: string;
  readonly action: string;
  readonly reason: string | null;
  readonly state?: string;
  readonly result: string;
  readonly error: string;
  readonly appliedAt: string;
}

/**
 * Reads a device action response. The BFF answers HTTP 200 with
 * `result: "failed"` and the provider's `error` when Graph refused the action
 * (T-1003), so a 200 alone is not success: both failure shapes throw a
 * DeviceApiError carrying the server's reason.
 */
async function readDeviceActionResult(res: Response): Promise<DeviceActionResult> {
  try {
    return await readWriteResult<DeviceActionResult>(res, "Failed to apply device action");
  } catch (err) {
    if (err instanceof ApiWriteError) throw new DeviceApiError(err.message, err.status, err.code);
    throw err;
  }
}

/** True when a destructive action was queued for a second approver instead of applied. */
export function isPendingApproval(result: DeviceActionResult): boolean {
  return result.state === "pending-approval" || result.result === "pending";
}

export async function applyDeviceAction(
  tenantId: string,
  deviceId: string,
  action: DeviceActionKind,
  reason: string,
  baseUrl = "",
): Promise<DeviceActionResult> {
  const res = await fetch(
    `${baseUrl}/v1/tenants/${encodeURIComponent(tenantId)}/devices/${encodeURIComponent(deviceId)}/actions/${encodeURIComponent(action)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason }),
    },
  );
  return readDeviceActionResult(res);
}

export interface DestructiveDeviceActionInput {
  readonly deviceName: string;
  readonly reason: string;
  readonly typedConfirmation: string;
}

export async function applyDestructiveDeviceAction(
  tenantId: string,
  deviceId: string,
  action: DestructiveDeviceActionKind,
  input: DestructiveDeviceActionInput,
  baseUrl = "",
): Promise<DeviceActionResult> {
  const res = await fetch(
    `${baseUrl}/v1/tenants/${encodeURIComponent(tenantId)}/devices/${encodeURIComponent(deviceId)}/device-actions/${encodeURIComponent(action)}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  return readDeviceActionResult(res);
}

export interface BitLockerKey {
  readonly keyId: string;
  readonly key: string;
  readonly keyType: string;
  readonly createdAt: string | null;
}

export interface BitLockerKeysResponse {
  readonly tenantId: string;
  readonly deviceId: string;
  readonly keys: readonly BitLockerKey[];
  readonly retrievedAt: string;
}

export interface LapsCredentialsResponse {
  readonly tenantId: string;
  readonly deviceId: string;
  readonly backend: string;
  readonly accountName: string | null;
  readonly password: string;
  readonly backedUpAt: string | null;
  readonly retrievedAt: string;
}

export async function fetchBitLockerKeys(
  tenantId: string,
  deviceId: string,
  baseUrl = "",
): Promise<BitLockerKeysResponse> {
  const res = await fetch(
    `${baseUrl}/v1/tenants/${encodeURIComponent(tenantId)}/devices/${encodeURIComponent(deviceId)}/bitlocker`,
  );
  if (!res.ok) await throwApiError(res, "Failed to reveal BitLocker keys");
  return res.json() as Promise<BitLockerKeysResponse>;
}

export async function fetchLapsCredentials(
  tenantId: string,
  deviceId: string,
  baseUrl = "",
): Promise<LapsCredentialsResponse> {
  const res = await fetch(
    `${baseUrl}/v1/tenants/${encodeURIComponent(tenantId)}/devices/${encodeURIComponent(deviceId)}/laps`,
  );
  if (!res.ok) await throwApiError(res, "Failed to reveal LAPS credentials");
  return res.json() as Promise<LapsCredentialsResponse>;
}
