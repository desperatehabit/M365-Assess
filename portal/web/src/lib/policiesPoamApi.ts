// Client API helpers for Policy Documentation & POA&M (EPIC-046, Phase 9).
import type {
  PoamItemRecord,
  PoamLibraryView,
  PoamSeverity,
  PoamState,
  PoliciesLibraryView,
  PolicyDocumentDetailView,
  PolicyDocumentRecord,
  PolicyState,
  PolicyTemplateMeta,
  PolicyVersionRecord,
} from "@m365-assess/contracts/policies";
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

export async function fetchPolicyTemplates(fetcher: Fetcher = fetch): Promise<PolicyTemplateMeta[]> {
  const res = await fetcher("/v1/policy-templates");
  const data = await parseJsonOrThrow<{ items: PolicyTemplateMeta[] }>(res, "Failed to load policy templates");
  return data.items;
}

export async function fetchTenantPolicies(tenantId: string, fetcher: Fetcher = fetch): Promise<PoliciesLibraryView> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/policies`);
  return parseJsonOrThrow<PoliciesLibraryView>(res, "Failed to load policies");
}

export async function fetchPolicyDetail(
  tenantId: string,
  docId: string,
  fetcher: Fetcher = fetch,
): Promise<PolicyDocumentDetailView> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/policies/${encodeURIComponent(docId)}`);
  return parseJsonOrThrow<PolicyDocumentDetailView>(res, "Failed to load policy detail");
}

export async function createTenantPolicy(
  tenantId: string,
  input: {
    readonly templateId?: string;
    readonly title?: string;
    readonly category?: string;
    readonly owner?: string | null;
    readonly securityOfficer?: string | null;
    readonly body?: string;
  },
  fetcher: Fetcher = fetch,
): Promise<PolicyDocumentRecord> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/policies`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<PolicyDocumentRecord>(res, "Failed to create policy");
}

export async function generatePolicyStarterSet(
  tenantId: string,
  input: { readonly securityOfficer?: string | null; readonly templateIds?: readonly string[] },
  fetcher: Fetcher = fetch,
): Promise<{ createdCount: number; skippedCount: number; items: PolicyDocumentRecord[] }> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/policies/generate-set`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow(res, "Failed to generate policy starter set");
}

export async function updateTenantPolicy(
  tenantId: string,
  docId: string,
  input: {
    readonly title?: string;
    readonly state?: PolicyState;
    readonly owner?: string | null;
    readonly body?: string;
    readonly nextReviewDate?: string | null;
  },
  fetcher: Fetcher = fetch,
): Promise<PolicyDocumentRecord> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/policies/${encodeURIComponent(docId)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<PolicyDocumentRecord>(res, "Failed to update policy");
}

export async function publishTenantPolicy(
  tenantId: string,
  docId: string,
  input: {
    readonly approvedBy: string;
    readonly approvedAt?: string;
    readonly nextReviewDate?: string;
    readonly approvalNotes?: string;
    readonly approvalEvidenceArtifactId?: string;
    readonly approvalEvidenceFile?: {
      readonly filename: string;
      readonly mediaType: string;
      readonly contentBase64: string;
    };
  },
  fetcher: Fetcher = fetch,
): Promise<{ document: PolicyDocumentRecord; version: PolicyVersionRecord }> {
  const res = await fetcher(
    `/v1/tenants/${encodeURIComponent(tenantId)}/policies/${encodeURIComponent(docId)}/publish`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    },
  );
  return parseJsonOrThrow(res, "Failed to publish policy");
}

export function policyExportUrl(tenantId: string, docId: string, format: "docx" | "html" | "md"): string {
  return `/v1/tenants/${encodeURIComponent(tenantId)}/policies/${encodeURIComponent(docId)}/export?format=${format}`;
}

// --- POA&M ---

export async function fetchTenantPoam(tenantId: string, fetcher: Fetcher = fetch): Promise<PoamLibraryView> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/poam`);
  return parseJsonOrThrow<PoamLibraryView>(res, "Failed to load POA&M");
}

export async function createPoamItem(
  tenantId: string,
  input: {
    readonly frameworkId: string;
    readonly controlId: string;
    readonly controlTitle?: string;
    readonly weakness: string;
    readonly remediationPlan?: string;
    readonly severity?: PoamSeverity;
    readonly owner?: string | null;
    readonly dueDate?: string | null;
  },
  fetcher: Fetcher = fetch,
): Promise<PoamItemRecord> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/poam`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<PoamItemRecord>(res, "Failed to create POA&M item");
}

export async function proposePoamItems(
  tenantId: string,
  input: { readonly frameworkId: string; readonly owner?: string | null; readonly dueDate?: string | null },
  fetcher: Fetcher = fetch,
): Promise<{ createdCount: number; items: PoamItemRecord[] }> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/poam/propose`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow(res, "Failed to propose POA&M items");
}

export async function updatePoamItem(
  tenantId: string,
  itemId: string,
  input: {
    readonly weakness?: string;
    readonly remediationPlan?: string;
    readonly severity?: PoamSeverity;
    readonly state?: PoamState;
    readonly owner?: string | null;
    readonly dueDate?: string | null;
    readonly milestones?: ReadonlyArray<{ id?: string; description: string; dueDate?: string | null; doneAt?: string | null }>;
  },
  fetcher: Fetcher = fetch,
): Promise<PoamItemRecord> {
  const res = await fetcher(`/v1/tenants/${encodeURIComponent(tenantId)}/poam/${encodeURIComponent(itemId)}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow<PoamItemRecord>(res, "Failed to update POA&M item");
}

export function poamExportUrl(tenantId: string, format: "docx" | "html" | "csv"): string {
  return `/v1/tenants/${encodeURIComponent(tenantId)}/poam/export?format=${format}`;
}
