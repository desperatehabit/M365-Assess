// Client API helpers for the Immutable Evidence Locker (EPIC-043, Phase 5).
import type {
  EvidenceArtifactView,
  EvidenceExportRecord,
  EvidenceLibraryView,
  EvidenceLinkInput,
  EvidencePolicyRecord,
  EvidenceSource,
} from "@m365-assess/contracts/evidence";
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

export async function fetchEvidenceLibrary(
  tenantId: string,
  filters: { frameworkId?: string; controlId?: string; source?: string; freshness?: string } = {},
  fetcher: Fetcher = fetch,
): Promise<EvidenceLibraryView> {
  const qs = new URLSearchParams();
  if (filters.frameworkId) qs.set("frameworkId", filters.frameworkId);
  if (filters.controlId) qs.set("controlId", filters.controlId);
  if (filters.source) qs.set("source", filters.source);
  if (filters.freshness) qs.set("freshness", filters.freshness);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/evidence${suffix}`);
  return parseJsonOrThrow<EvidenceLibraryView>(res, "Failed to load evidence locker");
}

export async function uploadEvidenceArtifact(
  tenantId: string,
  input: {
    readonly filename: string;
    readonly title: string;
    readonly description?: string;
    readonly mediaType: string;
    readonly contentBase64?: string;
    readonly contentText?: string;
    readonly source?: EvidenceSource;
    readonly links: readonly EvidenceLinkInput[];
  },
  fetcher: Fetcher = fetch,
): Promise<EvidenceArtifactView> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/evidence`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<EvidenceArtifactView>(res, "Failed to upload evidence artifact");
}

export async function collectTenantEvidenceNow(
  tenantId: string,
  fetcher: Fetcher = fetch,
): Promise<{ runsProcessed: number; createdCount: number; deduplicatedCount: number; linkedControlsCount: number }> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/evidence/collect`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  return parseJsonOrThrow(res, "Failed to collect evidence from runs");
}

export async function saveEvidencePolicy(
  tenantId: string,
  input: { readonly frameworkId: string; readonly controlId: string; readonly intervalDays: number },
  fetcher: Fetcher = fetch,
): Promise<EvidencePolicyRecord> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/evidence/policy`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<EvidencePolicyRecord>(res, "Failed to save freshness policy");
}

export async function createEvidenceExport(
  tenantId: string,
  input: {
    readonly frameworkId: string;
    readonly periodStart?: string | null;
    readonly periodEnd?: string | null;
    readonly includeSuperseded?: boolean;
  },
  fetcher: Fetcher = fetch,
): Promise<EvidenceExportRecord> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/evidence/exports`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<EvidenceExportRecord>(res, "Failed to build auditor export package");
}

export function artifactDownloadUrl(tenantId: string, artifactId: string): string {
  return `/v1/tenants/${encodeURIComponent(tenantId)}/evidence/${encodeURIComponent(artifactId)}?download=1`;
}

export function exportDownloadUrl(tenantId: string, exportId: string): string {
  return `/v1/tenants/${encodeURIComponent(tenantId)}/evidence/exports/${encodeURIComponent(exportId)}`;
}
