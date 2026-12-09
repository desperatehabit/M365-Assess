// Immutable Evidence Locker contracts (MASTER_PLAN Phase 5, EPIC-043).
//
// Artifacts are content-addressed by SHA-256 and never mutated in place. Each
// artifact links many-to-many to compliance framework controls, tracks freshness
// against configurable per-control or per-framework intervals, and can be
// bundled into an offline-verifiable Auditor Export ZIP package.

export const EVIDENCE_SOURCES = [
  "assessment-run",
  "remediation-before",
  "remediation-after",
  "manual-upload",
  "scheduled-collect",
  "policy",
] as const;
export type EvidenceSource = (typeof EVIDENCE_SOURCES)[number];

export const EVIDENCE_SOURCE_LABELS: Readonly<Record<EvidenceSource, string>> = Object.freeze({
  "assessment-run": "Assessment run",
  "remediation-before": "Remediation (before)",
  "remediation-after": "Remediation (after)",
  "manual-upload": "Manual upload",
  "scheduled-collect": "Scheduled collection",
  policy: "Policy document",
});

export const EVIDENCE_FRESHNESS_STATES = ["fresh", "expiring-soon", "stale"] as const;
export type EvidenceFreshnessState = (typeof EVIDENCE_FRESHNESS_STATES)[number];

export const DEFAULT_EVIDENCE_INTERVAL_DAYS = 90;
export const EVIDENCE_EXPIRING_SOON_WINDOW_DAYS = 14;

export function isEvidenceSource(value: unknown): value is EvidenceSource {
  return typeof value === "string" && (EVIDENCE_SOURCES as readonly string[]).includes(value);
}

export interface EvidenceLinkRecord {
  readonly artifactId: string;
  readonly frameworkId: string;
  readonly controlId: string;
  readonly checkId: string | null;
  readonly findingId: string | null;
}

export interface EvidenceLinkInput {
  readonly frameworkId: string;
  readonly controlId: string;
  readonly checkId?: string | null;
  readonly findingId?: string | null;
}

export interface EvidenceArtifactRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly filename: string;
  readonly title: string;
  readonly description: string;
  readonly sha256: string;
  readonly mediaType: string;
  readonly sizeBytes: number;
  readonly source: EvidenceSource;
  readonly sourceRef: string | null;
  readonly collectedAt: string;
  readonly collectedBy: string;
  readonly storageRef: string;
  readonly links: readonly EvidenceLinkRecord[];
}

export interface EvidenceArtifactView extends EvidenceArtifactRecord {
  readonly freshness: EvidenceFreshnessState;
  readonly ageDays: number;
  readonly intervalDays: number;
  readonly expiresAt: string;
}

export interface EvidencePolicyRecord {
  readonly tenantId: string;
  /** Framework ID, or "*" for a tenant-wide default interval. */
  readonly frameworkId: string;
  /** Control ID, or "*" for a framework-wide default interval. */
  readonly controlId: string;
  readonly intervalDays: number;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

export interface EvidenceExportRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly frameworkId: string;
  readonly periodStart: string | null;
  readonly periodEnd: string | null;
  readonly includeSuperseded: boolean;
  readonly artifactCount: number;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly storageRef: string;
  readonly createdBy: string;
  readonly createdAt: string;
}

export interface EvidenceLibrarySummary {
  readonly totalArtifacts: number;
  readonly freshCount: number;
  readonly expiringSoonCount: number;
  readonly staleCount: number;
  readonly linkedControlsCount: number;
  readonly totalBytes: number;
}

export interface EvidenceLibraryView {
  readonly tenantId: string;
  readonly tenantName: string | null;
  readonly defaultIntervalDays: number;
  readonly summary: EvidenceLibrarySummary;
  readonly artifacts: readonly EvidenceArtifactView[];
  readonly policies: readonly EvidencePolicyRecord[];
  readonly exports: readonly EvidenceExportRecord[];
}
