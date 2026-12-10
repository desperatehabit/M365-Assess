// Pure evidence freshness evaluation & library summary helpers (EPIC-043).
import {
  DEFAULT_EVIDENCE_INTERVAL_DAYS,
  DEFAULT_EVIDENCE_RETENTION_DAYS,
  EVIDENCE_EXPIRING_SOON_WINDOW_DAYS,
  type EvidenceArtifactRecord,
  type EvidenceArtifactView,
  type EvidenceFreshnessState,
  type EvidenceLibrarySummary,
  type EvidencePolicyRecord,
} from "@m365-assess/contracts/evidence";

const MS_PER_DAY = 86_400_000;

/**
 * Resolves the strictest applicable freshness interval (in days) for an artifact
 * based on its linked controls, falling back to framework default -> tenant default -> 90 days.
 */
export function resolveArtifactIntervalDays(
  artifact: Pick<EvidenceArtifactRecord, "links">,
  policies: readonly EvidencePolicyRecord[],
): number {
  const byKey = new Map<string, number>();
  for (const p of policies) {
    byKey.set(`${p.frameworkId}::${p.controlId}`, p.intervalDays);
  }
  const tenantDefault = byKey.get("*::*") ?? DEFAULT_EVIDENCE_INTERVAL_DAYS;

  if (artifact.links.length === 0) return tenantDefault;

  let strictest: number | null = null;
  for (const link of artifact.links) {
    const candidate =
      byKey.get(`${link.frameworkId}::${link.controlId}`) ??
      byKey.get(`${link.frameworkId}::*`) ??
      tenantDefault;
    if (strictest === null || candidate < strictest) {
      strictest = candidate;
    }
  }
  return strictest ?? tenantDefault;
}

export function computeArtifactFreshness(
  collectedAtIso: string,
  intervalDays: number,
  nowIso: string = new Date().toISOString(),
): {
  readonly freshness: EvidenceFreshnessState;
  readonly ageDays: number;
  readonly expiresAt: string;
} {
  const collectedMs = Date.parse(collectedAtIso);
  const nowMs = Date.parse(nowIso);
  const safeCollected = Number.isFinite(collectedMs) ? collectedMs : nowMs;
  const ageDays = Math.max(0, Math.floor((nowMs - safeCollected) / MS_PER_DAY));
  const expiresMs = safeCollected + intervalDays * MS_PER_DAY;
  const expiresAt = new Date(expiresMs).toISOString();
  const remainingDays = (expiresMs - nowMs) / MS_PER_DAY;

  let freshness: EvidenceFreshnessState;
  if (remainingDays <= 0) {
    freshness = "stale";
  } else if (remainingDays <= EVIDENCE_EXPIRING_SOON_WINDOW_DAYS) {
    freshness = "expiring-soon";
  } else {
    freshness = "fresh";
  }

  return { freshness, ageDays, expiresAt };
}

/**
 * Resolves the strictest (longest) applicable retention period in days for an artifact,
 * falling back to framework default -> tenant default -> 2,190 days (6 years).
 */
export function resolveArtifactRetentionDays(
  artifact: Pick<EvidenceArtifactRecord, "links">,
  policies: readonly EvidencePolicyRecord[],
): number {
  const byKey = new Map<string, number>();
  for (const p of policies) {
    if (typeof p.retentionDays === "number" && Number.isFinite(p.retentionDays) && p.retentionDays > 0) {
      byKey.set(`${p.frameworkId}::${p.controlId}`, p.retentionDays);
    }
  }
  const tenantDefault = byKey.get("*::*") ?? DEFAULT_EVIDENCE_RETENTION_DAYS;
  if (artifact.links.length === 0) return tenantDefault;

  let longest: number | null = null;
  for (const link of artifact.links) {
    const candidate =
      byKey.get(`${link.frameworkId}::${link.controlId}`) ??
      byKey.get(`${link.frameworkId}::*`) ??
      tenantDefault;
    if (longest === null || candidate > longest) {
      longest = candidate;
    }
  }
  return longest ?? tenantDefault;
}

export function enrichArtifactsWithFreshness(
  artifacts: readonly EvidenceArtifactRecord[],
  policies: readonly EvidencePolicyRecord[],
  nowIso: string = new Date().toISOString(),
): EvidenceArtifactView[] {
  const nowMs = Date.parse(nowIso);
  return artifacts.map((artifact) => {
    const intervalDays = resolveArtifactIntervalDays(artifact, policies);
    const { freshness, ageDays, expiresAt } = computeArtifactFreshness(artifact.collectedAt, intervalDays, nowIso);
    const retentionDays = resolveArtifactRetentionDays(artifact, policies);
    const collectedMs = Date.parse(artifact.collectedAt);
    const safeCollected = Number.isFinite(collectedMs) ? collectedMs : nowMs;
    const retentionExpiresMs = safeCollected + retentionDays * MS_PER_DAY;
    return {
      ...artifact,
      freshness,
      ageDays,
      intervalDays,
      expiresAt,
      retentionDays,
      retentionExpiresAt: new Date(retentionExpiresMs).toISOString(),
      underRetentionHold: retentionExpiresMs > nowMs,
    };
  });
}

export function summarizeEvidenceLibrary(artifacts: readonly EvidenceArtifactView[]): EvidenceLibrarySummary {
  let freshCount = 0;
  let expiringSoonCount = 0;
  let staleCount = 0;
  let totalBytes = 0;
  const linkedControls = new Set<string>();

  for (const a of artifacts) {
    if (a.freshness === "fresh") freshCount++;
    else if (a.freshness === "expiring-soon") expiringSoonCount++;
    else staleCount++;
    totalBytes += a.sizeBytes;
    for (const l of a.links) {
      linkedControls.add(`${l.frameworkId}::${l.controlId}`);
    }
  }

  return {
    totalArtifacts: artifacts.length,
    freshCount,
    expiringSoonCount,
    staleCount,
    linkedControlsCount: linkedControls.size,
    totalBytes,
  };
}
