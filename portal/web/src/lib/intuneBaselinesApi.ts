// Web API client for Phase 6: Intune CIS & STIG Baseline Console (EPIC-044).
import type {
  ImportIntuneBaselinePackageInput,
  IntuneBaselineDeploymentRecord,
  IntuneBaselineDeviceResultRecord,
  IntuneBaselineDriftRunRecord,
  IntuneBaselineExceptionRecord,
  IntuneBaselinePackageDetail,
  IntuneBaselinePackageSummary,
} from "@m365-assess/contracts/intune-baselines";
import type { Fetcher } from "./remediationApi";

async function requestJson<T>(url: string, init: RequestInit = {}, fetcher: Fetcher = fetch): Promise<T> {
  const res = await fetcher(url, {
    credentials: "include",
    ...init,
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { error?: { message?: string }; message?: string };
      message = body?.error?.message ?? body?.message ?? message;
    } catch {
      // keep status message
    }
    throw new Error(message);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export async function fetchBaselinePackages(fetcher?: Fetcher): Promise<IntuneBaselinePackageSummary[]> {
  const data = await requestJson<{ items: IntuneBaselinePackageSummary[] }>("/api/intune-baselines/packages", {}, fetcher);
  return data.items ?? [];
}

export async function fetchBaselinePackageDetail(
  packageId: string,
  fetcher?: Fetcher,
): Promise<IntuneBaselinePackageDetail> {
  return requestJson<IntuneBaselinePackageDetail>(
    `/api/intune-baselines/packages/${encodeURIComponent(packageId)}`,
    {},
    fetcher,
  );
}

export async function importBaselinePackage(
  payload: ImportIntuneBaselinePackageInput,
  fetcher?: Fetcher,
): Promise<IntuneBaselinePackageDetail> {
  return requestJson<IntuneBaselinePackageDetail>(
    "/api/intune-baselines/packages",
    { method: "POST", body: JSON.stringify(payload) },
    fetcher,
  );
}

export async function deleteBaselinePackage(packageId: string, fetcher?: Fetcher): Promise<void> {
  await requestJson<void>(
    `/api/intune-baselines/packages/${encodeURIComponent(packageId)}`,
    { method: "DELETE" },
    fetcher,
  );
}

export async function fetchBaselineDeployments(
  tenantId: string,
  fetcher?: Fetcher,
): Promise<IntuneBaselineDeploymentRecord[]> {
  const data = await requestJson<{ items: IntuneBaselineDeploymentRecord[] }>(
    `/api/tenants/${encodeURIComponent(tenantId)}/intune-baselines/deployments`,
    {},
    fetcher,
  );
  return data.items ?? [];
}

export async function createBaselineDeployment(
  tenantId: string,
  payload: {
    packageId: string;
    pilotGroupId: string;
    pilotGroupName?: string;
    broadGroupId?: string;
    broadGroupName?: string;
    note?: string;
  },
  fetcher?: Fetcher,
): Promise<IntuneBaselineDeploymentRecord> {
  return requestJson<IntuneBaselineDeploymentRecord>(
    `/api/tenants/${encodeURIComponent(tenantId)}/intune-baselines/deployments`,
    { method: "POST", body: JSON.stringify(payload) },
    fetcher,
  );
}

export async function advanceBaselineDeployment(
  tenantId: string,
  deploymentId: string,
  payload: { note?: string; broadGroupId?: string; broadGroupName?: string },
  fetcher?: Fetcher,
): Promise<IntuneBaselineDeploymentRecord> {
  return requestJson<IntuneBaselineDeploymentRecord>(
    `/api/tenants/${encodeURIComponent(tenantId)}/intune-baselines/deployments/${encodeURIComponent(deploymentId)}/advance`,
    { method: "POST", body: JSON.stringify(payload) },
    fetcher,
  );
}

export async function rollbackBaselineDeployment(
  tenantId: string,
  deploymentId: string,
  reason: string,
  fetcher?: Fetcher,
): Promise<IntuneBaselineDeploymentRecord> {
  return requestJson<IntuneBaselineDeploymentRecord>(
    `/api/tenants/${encodeURIComponent(tenantId)}/intune-baselines/deployments/${encodeURIComponent(deploymentId)}/rollback`,
    { method: "POST", body: JSON.stringify({ reason }) },
    fetcher,
  );
}

export async function fetchBaselineExceptions(
  tenantId: string,
  fetcher?: Fetcher,
): Promise<IntuneBaselineExceptionRecord[]> {
  const data = await requestJson<{ items: IntuneBaselineExceptionRecord[] }>(
    `/api/tenants/${encodeURIComponent(tenantId)}/intune-baselines/exceptions?includeExpired=true&includeRevoked=true`,
    {},
    fetcher,
  );
  return data.items ?? [];
}

export async function createBaselineException(
  tenantId: string,
  payload: {
    packageId?: string;
    policyKey?: string;
    settingKey?: string;
    checkId?: string;
    groupId?: string;
    groupName?: string;
    reason: string;
    expiresAt: string;
  },
  fetcher?: Fetcher,
): Promise<IntuneBaselineExceptionRecord> {
  return requestJson<IntuneBaselineExceptionRecord>(
    `/api/tenants/${encodeURIComponent(tenantId)}/intune-baselines/exceptions`,
    { method: "POST", body: JSON.stringify(payload) },
    fetcher,
  );
}

export async function revokeBaselineException(
  tenantId: string,
  exceptionId: string,
  fetcher?: Fetcher,
): Promise<void> {
  await requestJson<void>(
    `/api/tenants/${encodeURIComponent(tenantId)}/intune-baselines/exceptions/${encodeURIComponent(exceptionId)}`,
    { method: "DELETE" },
    fetcher,
  );
}

export interface BaselineDriftRollupFindingView {
  readonly checkId: string;
  readonly status: string;
  readonly source: string;
  readonly collector: string;
  readonly currentValue: string;
  readonly recommendedValue: string;
  readonly collectedAt: string;
}

export async function fetchBaselineDrift(
  tenantId: string,
  fetcher?: Fetcher,
): Promise<{ items: IntuneBaselineDriftRunRecord[]; rollupFindings: BaselineDriftRollupFindingView[] }> {
  return requestJson<{ items: IntuneBaselineDriftRunRecord[]; rollupFindings: BaselineDriftRollupFindingView[] }>(
    `/api/tenants/${encodeURIComponent(tenantId)}/intune-baselines/drift`,
    {},
    fetcher,
  );
}

export async function recordBaselineDrift(
  tenantId: string,
  payload: Record<string, unknown>,
  fetcher?: Fetcher,
): Promise<IntuneBaselineDriftRunRecord> {
  return requestJson<IntuneBaselineDriftRunRecord>(
    `/api/tenants/${encodeURIComponent(tenantId)}/intune-baselines/drift`,
    { method: "POST", body: JSON.stringify(payload) },
    fetcher,
  );
}

export async function fetchBaselineDevices(
  tenantId: string,
  fetcher?: Fetcher,
): Promise<IntuneBaselineDeviceResultRecord[]> {
  const data = await requestJson<{ items: IntuneBaselineDeviceResultRecord[] }>(
    `/api/tenants/${encodeURIComponent(tenantId)}/intune-baselines/devices`,
    {},
    fetcher,
  );
  return data.items ?? [];
}
