// Typed client for the CIS benchmark worksheet routes (bff/src/routes/cis.ts).
// A `fetcher` seam keeps it testable without a live BFF.
import type { CisDecisionInput, CisDecisionRecord, CisWorksheetView } from "@m365-assess/contracts/cis";

export type Fetcher = typeof fetch;

function base(tenantId: string): string {
  return `/v1/tenants/${encodeURIComponent(tenantId)}/cis`;
}

async function expectOk(response: Response, what: string): Promise<unknown> {
  if (!response.ok) {
    let detail = response.statusText;
    try {
      const body = (await response.json()) as { message?: string; error?: { message?: string } };
      detail = body?.error?.message ?? body?.message ?? detail;
    } catch {
      // non-JSON error body; keep the status text
    }
    throw new Error(`${what} failed: ${response.status} ${detail}`);
  }
  return response.status === 204 ? null : response.json();
}

export async function getCisWorksheet(tenantId: string, fetcher: Fetcher = fetch): Promise<CisWorksheetView> {
  return (await expectOk(await fetcher(base(tenantId)), "Load the CIS worksheet")) as CisWorksheetView;
}

export async function saveCisDecision(
  tenantId: string,
  recommendationId: string,
  decision: CisDecisionInput,
  fetcher: Fetcher = fetch,
): Promise<CisDecisionRecord> {
  const response = await fetcher(`${base(tenantId)}/recommendations/${encodeURIComponent(recommendationId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(decision),
  });
  return ((await expectOk(response, `Save the decision for ${recommendationId}`)) as { decision: CisDecisionRecord }).decision;
}

export async function clearCisDecision(tenantId: string, recommendationId: string, fetcher: Fetcher = fetch): Promise<void> {
  const response = await fetcher(`${base(tenantId)}/recommendations/${encodeURIComponent(recommendationId)}`, { method: "DELETE" });
  await expectOk(response, `Clear the decision for ${recommendationId}`);
}

export interface BulkCisDecisionInput {
  readonly recommendationIds: readonly string[];
  readonly decision: CisDecisionInput["decision"] | null;
  readonly justification?: string;
  readonly owner?: string | null;
  readonly reviewDate?: string | null;
  readonly evidence?: readonly string[];
}

export async function saveCisDecisionsBulk(
  tenantId: string,
  input: BulkCisDecisionInput,
  fetcher: Fetcher = fetch,
): Promise<{ count: number; cleared?: number; decisions: readonly CisDecisionRecord[] }> {
  const response = await fetcher(`${base(tenantId)}/recommendations`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await expectOk(response, `Update ${input.recommendationIds.length} CIS decisions`)) as {
    count: number;
    cleared?: number;
    decisions: readonly CisDecisionRecord[];
  };
}

/** Chooses the run the worksheet compares against; null goes back to the oldest run. */
export async function saveCisBaseline(tenantId: string, runId: string | null, fetcher: Fetcher = fetch): Promise<void> {
  const response = await fetcher(`${base(tenantId)}/baseline`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ runId }),
  });
  await expectOk(response, "Save the baseline");
}

export function cisReportHref(tenantId: string, format: "docx" | "html" | "csv" | "json"): string {
  return `${base(tenantId)}/report?format=${format}`;
}
