// Policy review freshness + EPIC-042 framework rollup bridge & POA&M helpers (EPIC-046).
import type { FrameworkWorksheetView } from "@m365-assess/contracts/frameworks";
import type {
  PoamItemRecord,
  PoamItemView,
  PoamLibraryView,
  PoamSeverity,
  PoliciesLibraryView,
  PolicyDocumentRecord,
  PolicyDocumentView,
} from "@m365-assess/contracts/policies";

const MS_PER_DAY = 86_400_000;
const REVIEW_DUE_SOON_DAYS = 30;

export function enrichPolicyViews(
  docs: readonly PolicyDocumentRecord[],
  versionCounts: ReadonlyMap<string, number>,
  nowIso: string = new Date().toISOString(),
): { views: PolicyDocumentView[]; summary: PoliciesLibraryView["summary"] } {
  const today = nowIso.slice(0, 10);
  const nowMs = Date.parse(today);
  let published = 0;
  let draft = 0;
  let inReview = 0;
  let reviewOverdue = 0;
  let reviewDueSoon = 0;
  const coveredControls = new Set<string>();

  const views: PolicyDocumentView[] = docs.map((doc) => {
    let isReviewOverdue = false;
    let reviewDueSoonFlag = false;
    if (doc.state === "published" && doc.nextReviewDate) {
      const reviewMs = Date.parse(doc.nextReviewDate);
      if (Number.isFinite(reviewMs)) {
        const diffDays = Math.floor((reviewMs - nowMs) / MS_PER_DAY);
        if (diffDays < 0) isReviewOverdue = true;
        else if (diffDays <= REVIEW_DUE_SOON_DAYS) reviewDueSoonFlag = true;
      }
    }

    if (doc.state === "published") {
      published++;
      for (const c of doc.controls) coveredControls.add(`${c.frameworkId}::${c.controlId}`);
    } else if (doc.state === "draft") {
      draft++;
    } else if (doc.state === "in-review") {
      inReview++;
    }
    if (isReviewOverdue) reviewOverdue++;
    if (reviewDueSoonFlag) reviewDueSoon++;

    return {
      ...doc,
      isReviewOverdue,
      reviewDueSoon: reviewDueSoonFlag,
      versionsCount: versionCounts.get(doc.id) ?? doc.currentVersion,
    };
  });

  return {
    views,
    summary: {
      total: views.length,
      published,
      draft,
      inReview,
      reviewOverdue,
      reviewDueSoon,
      controlsCovered: coveredControls.size,
    },
  };
}

/**
 * Policy finding passed into the EPIC-042 framework rollup engine so published policies
 * satisfy their mapped documentation controls (and overdue reviews degrade to partial).
 */
export interface PublishedPolicyFinding {
  readonly documentId: string;
  readonly title: string;
  readonly version: number;
  readonly approvedBy: string | null;
  readonly approvedAt: string | null;
  readonly approvalEvidenceArtifactId?: string | null;
  readonly approvedRecordedBy?: string | null;
  readonly nextReviewDate: string | null;
  readonly isReviewOverdue: boolean;
  readonly checkIds: readonly string[];
  readonly controls: readonly { readonly frameworkId: string; readonly controlId: string }[];
}

export function publishedPolicyFindings(
  docs: readonly PolicyDocumentRecord[],
  nowIso: string = new Date().toISOString(),
): PublishedPolicyFinding[] {
  const { views } = enrichPolicyViews(docs, new Map(), nowIso);
  return views
    .filter((d) => d.state === "published")
    .map((d) => ({
      documentId: d.id,
      title: d.title,
      version: d.currentVersion,
      approvedBy: d.approvedBy,
      approvedAt: d.approvedAt,
      approvalEvidenceArtifactId: d.approvalEvidenceArtifactId ?? null,
      approvedRecordedBy: d.approvedRecordedBy ?? null,
      nextReviewDate: d.nextReviewDate,
      isReviewOverdue: d.isReviewOverdue,
      checkIds: d.checkIds,
      controls: d.controls,
    }));
}

// --- POA&M helpers ---

export function enrichPoamViews(
  items: readonly PoamItemRecord[],
  passingControlKeys: ReadonlySet<string>,
  nowIso: string = new Date().toISOString(),
): { views: PoamItemView[]; summary: PoamLibraryView["summary"] } {
  const todayMs = Date.parse(nowIso.slice(0, 10));
  let open = 0;
  let inProgress = 0;
  let proposedClosure = 0;
  let closed = 0;
  let deferred = 0;
  let overdue = 0;

  const views: PoamItemView[] = items.map((item) => {
    const isClosed = item.state === "closed" || item.state === "deferred";
    let daysOverdue = 0;
    if (!isClosed && item.dueDate) {
      const dueMs = Date.parse(item.dueDate);
      if (Number.isFinite(dueMs) && todayMs > dueMs) {
        daysOverdue = Math.floor((todayMs - dueMs) / MS_PER_DAY);
      }
    }
    const isOverdue = daysOverdue > 0;
    const closureSuggested =
      !isClosed && passingControlKeys.has(`${item.frameworkId}::${item.controlId}`);

    if (item.state === "open") open++;
    else if (item.state === "in-progress") inProgress++;
    else if (item.state === "proposed-closure") proposedClosure++;
    else if (item.state === "closed") closed++;
    else if (item.state === "deferred") deferred++;
    if (isOverdue) overdue++;

    return {
      ...item,
      isOverdue,
      daysOverdue,
      closureSuggested,
    };
  });

  return {
    views,
    summary: {
      total: views.length,
      open,
      inProgress,
      proposedClosure,
      closed,
      deferred,
      overdue,
    },
  };
}

export interface PoamProposalCandidate {
  readonly frameworkId: string;
  readonly controlId: string;
  readonly controlTitle: string;
  readonly weakness: string;
  readonly remediationPlan: string;
  readonly severity: PoamSeverity;
}

export function proposePoamFromWorksheet(
  worksheet: FrameworkWorksheetView,
  existingItems: readonly PoamItemRecord[],
): PoamProposalCandidate[] {
  const activeKeys = new Set(
    existingItems
      .filter((i) => i.state !== "closed")
      .map((i) => `${i.frameworkId}::${i.controlId}`),
  );

  const out: PoamProposalCandidate[] = [];
  for (const item of worksheet.items) {
    if (item.effectiveStatus !== "failed" && item.effectiveStatus !== "partial") continue;
    const key = `${worksheet.framework.frameworkId}::${item.id}`;
    if (activeKeys.has(key)) continue;

    const failedChecks = item.checks.filter((c) => c.finding && c.finding.status.toLowerCase() !== "pass");
    const highestSeverity = failedChecks.some((c) => c.severity.toLowerCase() === "critical")
      ? "critical"
      : failedChecks.some((c) => c.severity.toLowerCase() === "high")
        ? "high"
        : failedChecks.some((c) => c.severity.toLowerCase() === "medium")
          ? "medium"
          : "low";

    const weakness =
      failedChecks.length > 0
        ? failedChecks.map((c) => `${c.checkId}: ${c.finding?.currentValue ?? c.name}`).join("; ").slice(0, 600)
        : `Control ${item.id} (${item.title}) is ${item.effectiveStatus}.`;

    const remediationPlan =
      failedChecks
        .flatMap((c) => c.playbookSteps.slice(0, 1))
        .filter(Boolean)
        .join(" ") || `Remediate control ${item.id} and collect passing verification evidence.`;

    out.push({
      frameworkId: worksheet.framework.frameworkId,
      controlId: item.id,
      controlTitle: item.title,
      weakness,
      remediationPlan,
      severity: highestSeverity,
    });
  }
  return out;
}
