// Recurring compliance alert scans for the background scheduler:
//   - Evidence Freshness (EPIC-043): stale / expiring-soon evidence artifacts
//   - Policy Review Overdue (EPIC-046): published client policies past or approaching annual review date
//
// Both raise deduplicated EPIC-029 alert events in `alertingRepo` so operators see
// them in /alerts and receive configured webhook/email notifications without spam.
import type { AlertEventInsert, AlertEventQuery, AlertRuleSeverity } from "@m365-assess/db";
import type { EvidenceArtifactRecord, EvidencePolicyRecord } from "@m365-assess/contracts/evidence";
import type { PolicyDocumentRecord } from "@m365-assess/contracts/policies";
import { enrichArtifactsWithFreshness } from "../domain/evidence/freshness.js";
import { enrichPolicyViews } from "../domain/policies/rollup-bridge.js";

export const EVIDENCE_FRESHNESS_ALERT_RULE_ID = "evidence-freshness-overdue";
export const POLICY_REVIEW_OVERDUE_ALERT_RULE_ID = "policy-review-overdue";

const ALERT_PAGE_SIZE = 100;

export interface ComplianceScanTenant {
  readonly id: string;
  readonly displayName?: string | null;
  readonly excluded?: boolean;
  readonly status?: string;
  readonly deletedAt?: string | null;
}

export interface ComplianceAlertEvent {
  readonly id: string;
  readonly ruleId: string;
  readonly tenantId: string;
  readonly state: string;
  readonly payload: Record<string, unknown> | null;
  readonly deletedAt?: string | null;
}

export interface ComplianceAlertingPort {
  listEvents(query: AlertEventQuery): Promise<{ readonly items: readonly ComplianceAlertEvent[]; readonly nextCursor?: string | null }>;
  createEvent(insert: AlertEventInsert): Promise<unknown>;
}

function isExcludedTenant(t: ComplianceScanTenant): boolean {
  return t.excluded === true || t.status === "excluded" || (t.deletedAt !== undefined && t.deletedAt !== null);
}

async function hasOpenAlertForBucket(
  alerting: ComplianceAlertingPort,
  tenantId: string,
  ruleId: string,
  bucket: string,
): Promise<boolean> {
  let cursor: string | null = null;
  do {
    const page = await alerting.listEvents({
      tenantId,
      ruleId,
      cursor,
      limit: ALERT_PAGE_SIZE,
    });
    for (const ev of page.items) {
      if (ev.deletedAt !== undefined && ev.deletedAt !== null) continue;
      if (ev.tenantId !== tenantId || ev.ruleId !== ruleId) continue;
      if (ev.state === "resolved") continue;
      const detail = ev.payload?.["detail"] as Record<string, unknown> | undefined;
      if (detail?.["bucket"] === bucket) return true;
    }
    cursor = page.nextCursor ?? null;
  } while (cursor !== null);
  return false;
}

// ---------------------------------------------------------------------------
// 1. Evidence Freshness Scan (EPIC-043)
// ---------------------------------------------------------------------------
export interface EvidenceFreshnessScanDeps {
  readonly tenants: { listTenants(): Promise<readonly ComplianceScanTenant[]> };
  readonly evidence: {
    listArtifacts(tenantId: string): Promise<readonly EvidenceArtifactRecord[]>;
    listPolicies(tenantId: string): Promise<readonly EvidencePolicyRecord[]>;
  };
  readonly alerting: ComplianceAlertingPort;
  readonly now?: () => Date;
}

export interface EvidenceFreshnessScanResult {
  readonly scannedTenants: number;
  readonly staleArtifacts: number;
  readonly expiringSoonArtifacts: number;
  readonly alertsRaised: number;
}

export async function scanEvidenceFreshness(
  deps: EvidenceFreshnessScanDeps,
  signal?: AbortSignal,
): Promise<EvidenceFreshnessScanResult> {
  const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
  const tenants = await deps.tenants.listTenants();

  let scannedTenants = 0;
  let staleArtifacts = 0;
  let expiringSoonArtifacts = 0;
  let alertsRaised = 0;

  for (const tenant of tenants) {
    if (signal?.aborted) break;
    if (isExcludedTenant(tenant)) continue;
    scannedTenants += 1;

    const [artifacts, policies] = await Promise.all([
      deps.evidence.listArtifacts(tenant.id),
      deps.evidence.listPolicies(tenant.id),
    ]);
    if (artifacts.length === 0) continue;

    const views = enrichArtifactsWithFreshness(artifacts, policies, nowIso);
    const stale = views.filter((v) => v.freshness === "stale");
    const expiring = views.filter((v) => v.freshness === "expiring-soon");
    staleArtifacts += stale.length;
    expiringSoonArtifacts += expiring.length;

    const bucket = stale.length > 0 ? "stale" : expiring.length > 0 ? "expiring-soon" : null;
    if (!bucket) continue;

    if (await hasOpenAlertForBucket(deps.alerting, tenant.id, EVIDENCE_FRESHNESS_ALERT_RULE_ID, bucket)) {
      continue;
    }

    const label = tenant.displayName?.trim() || tenant.id;
    const severity: AlertRuleSeverity = bucket === "stale" ? "High" : "Medium";
    const title =
      bucket === "stale"
        ? `${stale.length} stale evidence artifact(s) require refresh for ${label}`
        : `${expiring.length} evidence artifact(s) expiring soon for ${label}`;

    await deps.alerting.createEvent({
      ruleId: EVIDENCE_FRESHNESS_ALERT_RULE_ID,
      tenantId: tenant.id,
      firedAt: nowIso,
      severity,
      state: "open",
      payload: {
        title,
        detail: {
          bucket,
          staleCount: stale.length,
          expiringSoonCount: expiring.length,
          sampleTitles: (bucket === "stale" ? stale : expiring).slice(0, 5).map((a) => a.title),
        },
      },
    });
    alertsRaised += 1;
  }

  return { scannedTenants, staleArtifacts, expiringSoonArtifacts, alertsRaised };
}

// ---------------------------------------------------------------------------
// 2. Policy Review Overdue Scan (EPIC-046)
// ---------------------------------------------------------------------------
export interface PolicyReviewScanDeps {
  readonly tenants: { listTenants(): Promise<readonly ComplianceScanTenant[]> };
  readonly policies: {
    listPolicies(tenantId: string): Promise<readonly PolicyDocumentRecord[]>;
  };
  readonly alerting: ComplianceAlertingPort;
  readonly now?: () => Date;
}

export interface PolicyReviewScanResult {
  readonly scannedTenants: number;
  readonly overduePolicies: number;
  readonly dueSoonPolicies: number;
  readonly alertsRaised: number;
}

export async function scanPolicyReviewOverdue(
  deps: PolicyReviewScanDeps,
  signal?: AbortSignal,
): Promise<PolicyReviewScanResult> {
  const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
  const tenants = await deps.tenants.listTenants();

  let scannedTenants = 0;
  let overduePolicies = 0;
  let dueSoonPolicies = 0;
  let alertsRaised = 0;

  for (const tenant of tenants) {
    if (signal?.aborted) break;
    if (isExcludedTenant(tenant)) continue;
    scannedTenants += 1;

    const docs = await deps.policies.listPolicies(tenant.id);
    if (docs.length === 0) continue;

    const { views } = enrichPolicyViews(docs, new Map(), nowIso);
    const overdue = views.filter((v) => v.isReviewOverdue);
    const dueSoon = views.filter((v) => v.reviewDueSoon);
    overduePolicies += overdue.length;
    dueSoonPolicies += dueSoon.length;

    const bucket = overdue.length > 0 ? "overdue" : dueSoon.length > 0 ? "due-soon" : null;
    if (!bucket) continue;

    if (await hasOpenAlertForBucket(deps.alerting, tenant.id, POLICY_REVIEW_OVERDUE_ALERT_RULE_ID, bucket)) {
      continue;
    }

    const label = tenant.displayName?.trim() || tenant.id;
    const severity: AlertRuleSeverity = bucket === "overdue" ? "High" : "Medium";
    const title =
      bucket === "overdue"
        ? `${overdue.length} published policy document(s) overdue for review for ${label}`
        : `${dueSoon.length} published policy document(s) due for annual review soon for ${label}`;

    await deps.alerting.createEvent({
      ruleId: POLICY_REVIEW_OVERDUE_ALERT_RULE_ID,
      tenantId: tenant.id,
      firedAt: nowIso,
      severity,
      state: "open",
      payload: {
        title,
        detail: {
          bucket,
          overdueCount: overdue.length,
          dueSoonCount: dueSoon.length,
          sampleTitles: (bucket === "overdue" ? overdue : dueSoon).slice(0, 5).map((p) => p.title),
        },
      },
    });
    alertsRaised += 1;
  }

  return { scannedTenants, overduePolicies, dueSoonPolicies, alertsRaised };
}
