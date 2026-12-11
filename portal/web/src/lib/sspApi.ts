// Typed client for the CMMC Level 2 SSP questionnaire routes (bff/src/routes/ssp.ts).
// A `fetcher` seam keeps it testable without a live BFF.
import type {
  SspDocumentView,
  SspObjectiveBulkInput,
  SspObjectiveResponse,
  SspObjectiveStatus,
  SspPracticeBulkInput,
  SspPracticeResponse,
  SspPracticeResponseInput,
  SspSystemProfile,
  SspSystemProfileInput,
} from "@m365-assess/contracts/ssp";

export type Fetcher = typeof fetch;

function base(tenantId: string): string {
  return `/v1/tenants/${encodeURIComponent(tenantId)}/ssp`;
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

export async function getSsp(tenantId: string, fetcher: Fetcher = fetch): Promise<SspDocumentView> {
  return (await expectOk(await fetcher(base(tenantId)), "Load SSP")) as SspDocumentView;
}

export async function saveSspProfile(
  tenantId: string,
  profile: SspSystemProfileInput,
  fetcher: Fetcher = fetch,
): Promise<SspSystemProfile> {
  const response = await fetcher(`${base(tenantId)}/profile`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(profile),
  });
  return ((await expectOk(response, "Save system profile")) as { profile: SspSystemProfile }).profile;
}

export async function saveSspPractice(
  tenantId: string,
  practiceId: string,
  answer: SspPracticeResponseInput,
  fetcher: Fetcher = fetch,
): Promise<SspPracticeResponse> {
  const response = await fetcher(`${base(tenantId)}/practices/${encodeURIComponent(practiceId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(answer),
  });
  return ((await expectOk(response, `Save practice ${practiceId}`)) as { response: SspPracticeResponse }).response;
}

export async function saveSspPracticesBulk(
  tenantId: string,
  input: SspPracticeBulkInput,
  fetcher: Fetcher = fetch,
): Promise<{ updated: number; cleared: number }> {
  const response = await fetcher(`${base(tenantId)}/practices`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await expectOk(response, "Bulk update practices")) as { updated: number; cleared: number };
}

export async function clearSspPractice(tenantId: string, practiceId: string, fetcher: Fetcher = fetch): Promise<void> {
  const response = await fetcher(`${base(tenantId)}/practices/${encodeURIComponent(practiceId)}`, { method: "DELETE" });
  await expectOk(response, `Clear practice ${practiceId}`);
}

export async function saveSspObjective(
  tenantId: string,
  objectiveId: string,
  input: { readonly status: SspObjectiveStatus; readonly notes?: string; readonly evidence?: readonly string[] },
  fetcher: Fetcher = fetch,
): Promise<SspObjectiveResponse> {
  const response = await fetcher(`${base(tenantId)}/objectives/${encodeURIComponent(objectiveId)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return ((await expectOk(response, `Save objective ${objectiveId}`)) as { response: SspObjectiveResponse }).response;
}

export async function saveSspObjectivesBulk(
  tenantId: string,
  input: SspObjectiveBulkInput,
  fetcher: Fetcher = fetch,
): Promise<{ updated: number; cleared: number }> {
  const response = await fetcher(`${base(tenantId)}/objectives`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await expectOk(response, "Bulk update objectives")) as { updated: number; cleared: number };
}

export async function clearSspObjective(tenantId: string, objectiveId: string, fetcher: Fetcher = fetch): Promise<void> {
  const response = await fetcher(`${base(tenantId)}/objectives/${encodeURIComponent(objectiveId)}`, { method: "DELETE" });
  await expectOk(response, `Clear objective ${objectiveId}`);
}

export function sspDocumentHref(tenantId: string, format: "docx" | "html"): string {
  return `${base(tenantId)}/document?format=${format}`;
}
