// Client API helpers for the unified multi-surface compliance frameworks hub and worksheets.
import type {
  FleetComplianceView,
  FleetCoverageGapView,
  FrameworkControlDecision,
  FrameworkControlDecisionRecord,
  FrameworkEnrolmentRecord,
  FrameworkHubView,
  FrameworkWorksheetView,
} from "@m365-assess/contracts/frameworks";
import type { Fetcher } from "./remediationApi";

async function parseJsonOrThrow<T>(res: Response, fallback: string): Promise<T> {
  if (!res.ok) {
    let detail = res.statusText || fallback;
    try {
      const body = (await res.json()) as { message?: string; code?: string };
      if (body?.message) detail = body.code ? `${body.code}: ${body.message}` : body.message;
    } catch {
      // non-JSON body
    }
    throw new Error(`HTTP ${res.status}: ${detail}`);
  }
  return (await res.json()) as T;
}

export async function fetchFrameworksHub(
  tenantId: string,
  fetcher: Fetcher = fetch,
): Promise<FrameworkHubView> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/frameworks`);
  return parseJsonOrThrow<FrameworkHubView>(res, "Failed to load compliance frameworks hub");
}

export async function fetchFleetCompliance(
  frameworkIds?: readonly string[],
  fetcher: Fetcher = fetch,
): Promise<FleetComplianceView> {
  const query =
    frameworkIds && frameworkIds.length > 0
      ? `?frameworkIds=${encodeURIComponent(frameworkIds.join(","))}`
      : "";
  const res = await fetcher(`/v1/frameworks/fleet${query}`);
  return parseJsonOrThrow<FleetComplianceView>(res, "Failed to load fleet compliance matrix");
}

export async function fetchFleetCoverageGaps(
  frameworkId?: string,
  fetcher: Fetcher = fetch,
): Promise<FleetCoverageGapView> {
  const query = frameworkId ? `?frameworkId=${encodeURIComponent(frameworkId)}` : "";
  const res = await fetcher(`/v1/frameworks/coverage-gaps${query}`);
  return parseJsonOrThrow<FleetCoverageGapView>(res, "Failed to load fleet coverage gap dashboard");
}

export async function enrolTenantFramework(
  tenantId: string,
  frameworkId: string,
  input: { readonly targetProfile?: string | null; readonly scopeNote?: string },
  fetcher: Fetcher = fetch,
): Promise<FrameworkEnrolmentRecord> {
  const res = await fetcher(
    `/v1/tenants/${encodeURIComponent(tenantId)}/frameworks/enrolments/${encodeURIComponent(frameworkId)}`,
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        targetProfile: input.targetProfile ?? null,
        scopeNote: input.scopeNote ?? "",
      }),
    },
  );
  return parseJsonOrThrow<FrameworkEnrolmentRecord>(res, "Failed to enrol framework");
}

export async function unenrolTenantFramework(
  tenantId: string,
  frameworkId: string,
  fetcher: Fetcher = fetch,
): Promise<void> {
  const res = await fetcher(
    `/v1/tenants/${encodeURIComponent(tenantId)}/frameworks/enrolments/${encodeURIComponent(frameworkId)}`,
    { method: "DELETE" },
  );
  if (!res.ok && res.status !== 204) {
    await parseJsonOrThrow<unknown>(res, "Failed to remove framework enrolment");
  }
}

export async function fetchFrameworkWorksheet(
  tenantId: string,
  frameworkId: string,
  fetcher: Fetcher = fetch,
): Promise<FrameworkWorksheetView> {
  const res = await fetcher(
    `/v1/tenants/${encodeURIComponent(tenantId)}/frameworks/${encodeURIComponent(frameworkId)}`,
  );
  return parseJsonOrThrow<FrameworkWorksheetView>(res, `Failed to load ${frameworkId} worksheet`);
}

export interface SaveFrameworkDecisionInput {
  readonly decision: FrameworkControlDecision;
  readonly justification: string;
  readonly evidence: readonly string[];
  readonly owner: string | null;
  readonly reviewDate: string | null;
  readonly inheritedProvider?: string | null;
  readonly crmReference?: string | null;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export async function saveFrameworkControlDecision(
  tenantId: string,
  frameworkId: string,
  controlId: string,
  input: SaveFrameworkDecisionInput,
  fetcher: Fetcher = fetch,
): Promise<FrameworkControlDecisionRecord> {
  const res = await fetcher(
    `/v1/tenants/${encodeURIComponent(tenantId)}/frameworks/${encodeURIComponent(frameworkId)}/controls/${encodeURIComponent(controlId)}`,
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  return parseJsonOrThrow<FrameworkControlDecisionRecord>(res, "Failed to save control decision");
}

export async function deleteFrameworkControlDecision(
  tenantId: string,
  frameworkId: string,
  controlId: string,
  fetcher: Fetcher = fetch,
): Promise<void> {
  const res = await fetcher(
    `/v1/tenants/${encodeURIComponent(tenantId)}/frameworks/${encodeURIComponent(frameworkId)}/controls/${encodeURIComponent(controlId)}`,
    { method: "DELETE" },
  );
  if (!res.ok && res.status !== 204) {
    await parseJsonOrThrow<unknown>(res, "Failed to clear control decision");
  }
}

export async function bulkSaveFrameworkDecisions(
  tenantId: string,
  frameworkId: string,
  input:
    | ({ readonly controlIds: readonly string[] } & SaveFrameworkDecisionInput)
    | { readonly controlIds: readonly string[]; readonly decision: null },
  fetcher: Fetcher = fetch,
): Promise<{ cleared: number; updated: number; items: FrameworkControlDecisionRecord[] }> {
  const res = await fetcher(
    `/v1/tenants/${encodeURIComponent(tenantId)}/frameworks/${encodeURIComponent(frameworkId)}/controls`,
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  return parseJsonOrThrow(res, "Failed to update controls in bulk");
}
