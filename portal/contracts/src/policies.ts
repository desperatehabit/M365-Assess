// Policy Documentation & POA&M contracts (MASTER_PLAN Phase 9, EPIC-046).
//
// Manages per-client written security policies (draft -> in-review -> approved ->
// published -> retired, with immutable SHA-256-hashed published versions that feed
// `policy` findings into EPIC-042 documentation controls and archive into the
// EPIC-043 Evidence Locker) plus Plan of Action & Milestones (POA&M) tracking.

export const POLICY_STATES = ["draft", "in-review", "approved", "published", "retired"] as const;
export type PolicyState = (typeof POLICY_STATES)[number];

export const POLICY_STATE_LABELS: Readonly<Record<PolicyState, string>> = Object.freeze({
  draft: "Draft",
  "in-review": "In review",
  approved: "Approved",
  published: "Published",
  retired: "Retired",
});

export function isPolicyState(value: unknown): value is PolicyState {
  return typeof value === "string" && (POLICY_STATES as readonly string[]).includes(value);
}

export const POAM_STATES = ["open", "in-progress", "proposed-closure", "closed", "deferred"] as const;
export type PoamState = (typeof POAM_STATES)[number];

export const POAM_STATE_LABELS: Readonly<Record<PoamState, string>> = Object.freeze({
  open: "Open",
  "in-progress": "In progress",
  "proposed-closure": "Proposed closure",
  closed: "Closed",
  deferred: "Deferred",
});

export const POAM_SEVERITIES = ["critical", "high", "medium", "low"] as const;
export type PoamSeverity = (typeof POAM_SEVERITIES)[number];

export function isPoamState(value: unknown): value is PoamState {
  return typeof value === "string" && (POAM_STATES as readonly string[]).includes(value);
}

export function isPoamSeverity(value: unknown): value is PoamSeverity {
  return typeof value === "string" && (POAM_SEVERITIES as readonly string[]).includes(value);
}

export interface PolicyControlLink {
  readonly frameworkId: string;
  readonly controlId: string;
}

export interface PolicyTemplateMeta {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly version: string;
  readonly reviewCadenceDays: number;
  readonly summary: string;
  readonly variables: readonly string[];
  readonly checkIds: readonly string[];
  readonly frameworks: Readonly<Record<string, readonly string[]>>;
  readonly provenance: string;
}

export interface PolicyTemplateDetail extends PolicyTemplateMeta {
  readonly body: string;
}

export interface PolicyVersionRecord {
  readonly id: string;
  readonly documentId: string;
  readonly versionNumber: number;
  readonly body: string;
  readonly sha256: string;
  readonly approvedBy: string | null;
  readonly approvedAt: string | null;
  readonly evidenceArtifactId: string | null;
  /** Operator-recorded signed approval PDF/email artifact in Evidence Locker. */
  readonly approvalEvidenceArtifactId?: string | null;
  /** Operator-recorded approval note (e.g. email confirmation reference). */
  readonly approvalNotes?: string | null;
  /** Portal operator who recorded the client's approval. */
  readonly approvedRecordedBy?: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
}

export interface PolicyDocumentRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly templateId: string | null;
  readonly title: string;
  readonly category: string;
  readonly state: PolicyState;
  readonly owner: string | null;
  readonly body: string;
  readonly currentVersion: number;
  readonly approvedBy: string | null;
  readonly approvedAt: string | null;
  /** Operator-recorded signed approval PDF/email artifact in Evidence Locker. */
  readonly approvalEvidenceArtifactId?: string | null;
  /** Operator-recorded approval note (e.g. email confirmation reference). */
  readonly approvalNotes?: string | null;
  /** Portal operator who recorded the client's approval. */
  readonly approvedRecordedBy?: string | null;
  readonly nextReviewDate: string | null;
  readonly checkIds: readonly string[];
  readonly controls: readonly PolicyControlLink[];
  readonly updatedBy: string;
  readonly updatedAt: string;
  readonly createdAt: string;
}

export interface PolicyDocumentView extends PolicyDocumentRecord {
  readonly isReviewOverdue: boolean;
  readonly reviewDueSoon: boolean;
  readonly versionsCount: number;
}

export interface PolicyDocumentDetailView extends PolicyDocumentView {
  readonly versions: readonly PolicyVersionRecord[];
}

export interface PoliciesLibraryView {
  readonly tenantId: string;
  readonly tenantName: string | null;
  readonly summary: {
    readonly total: number;
    readonly published: number;
    readonly draft: number;
    readonly inReview: number;
    readonly reviewOverdue: number;
    readonly reviewDueSoon: number;
    readonly controlsCovered: number;
  };
  readonly documents: readonly PolicyDocumentView[];
}

export interface PoamMilestoneRecord {
  readonly id: string;
  readonly itemId: string;
  readonly description: string;
  readonly dueDate: string | null;
  readonly doneAt: string | null;
}

export interface PoamItemRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly frameworkId: string;
  readonly controlId: string;
  readonly controlTitle: string;
  readonly weakness: string;
  readonly remediationPlan: string;
  readonly severity: PoamSeverity;
  readonly state: PoamState;
  readonly owner: string | null;
  readonly dueDate: string | null;
  readonly remediationPlanId: string | null;
  readonly evidenceArtifactId: string | null;
  readonly closedAt: string | null;
  readonly closedBy: string | null;
  readonly milestones: readonly PoamMilestoneRecord[];
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

export interface PoamItemView extends PoamItemRecord {
  readonly isOverdue: boolean;
  readonly daysOverdue: number;
  readonly closureSuggested: boolean;
}

export interface PoamLibraryView {
  readonly tenantId: string;
  readonly tenantName: string | null;
  readonly summary: {
    readonly total: number;
    readonly open: number;
    readonly inProgress: number;
    readonly proposedClosure: number;
    readonly closed: number;
    readonly deferred: number;
    readonly overdue: number;
  };
  readonly items: readonly PoamItemView[];
}
