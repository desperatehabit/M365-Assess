// Automatic Evidence Capture from Assessment Runs & Remediation Applies (EPIC-043).
//
// Captures structured JSON configuration snapshots (observed value, expected value,
// source cmdlet/API, timestamp, raw snapshot — never a bare pass/fail) into the
// content-addressed EvidenceBlobStore and links each artifact to every matching
// (frameworkId, controlId) across all 15 shipped compliance frameworks.
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { EvidenceArtifactRecord, EvidenceLinkInput, EvidenceSource } from "@m365-assess/contracts/evidence";
import type { JobEnvelope, ResultEnvelope } from "@m365-assess/contracts";
import type { RunWorkerFn } from "../../jobs/queue.js";
import { baseCheckId, type CisFindingInput } from "../cis-benchmark/merge.js";
import type { LoadedFrameworkCatalog } from "../frameworks/catalog.js";
import type { EvidenceBlobStore } from "./storage.js";

export interface EvidenceCaptureStore {
  createArtifact(input: {
    tenantId: string;
    filename: string;
    title: string;
    description: string;
    sha256: string;
    mediaType: string;
    sizeBytes: number;
    source: EvidenceSource;
    sourceRef: string | null;
    collectedAt?: string;
    collectedBy: string;
    storageRef: string;
    links: EvidenceLinkInput[];
  }): Promise<EvidenceArtifactRecord>;
  findArtifactByHashAndSource(
    tenantId: string,
    sha256: string,
    source: string,
    sourceRef: string | null,
  ): Promise<EvidenceArtifactRecord | undefined>;
  addLinks(tenantId: string, artifactId: string, links: EvidenceLinkInput[]): Promise<EvidenceArtifactRecord | undefined>;
}

/** Builds a fast lookup from base CheckId (uppercase) -> all mapped (frameworkId, controlId) targets. */
export function buildCheckControlIndex(
  catalogs: readonly LoadedFrameworkCatalog[],
): Map<string, Array<{ frameworkId: string; controlId: string }>> {
  const index = new Map<string, Array<{ frameworkId: string; controlId: string }>>();
  for (const catalog of catalogs) {
    const frameworkId = catalog.meta.frameworkId;
    for (const control of catalog.controls) {
      for (const ck of control.checks) {
        const key = baseCheckId(ck.checkId).toUpperCase();
        const list = index.get(key) ?? [];
        if (!list.some((x) => x.frameworkId === frameworkId && x.controlId === control.id)) {
          list.push({ frameworkId, controlId: control.id });
        }
        index.set(key, list);
      }
    }
  }
  return index;
}

export interface CaptureRunEvidenceInput {
  readonly tenantId: string;
  readonly runId: string;
  readonly finishedAt: string;
  readonly findings: readonly CisFindingInput[];
  readonly catalogs: readonly LoadedFrameworkCatalog[];
  readonly store: EvidenceCaptureStore;
  readonly blobs: EvidenceBlobStore;
  readonly collectedBy?: string;
  readonly source?: EvidenceSource;
}

export interface CaptureRunEvidenceSummary {
  readonly createdCount: number;
  readonly deduplicatedCount: number;
  readonly linkedControlsCount: number;
}

/**
 * Captures one structured configuration evidence artifact per distinct base checkId in a run,
 * linked to every compliance framework & control mapped to that check.
 */
export async function captureRunEvidence(input: CaptureRunEvidenceInput): Promise<CaptureRunEvidenceSummary> {
  const index = buildCheckControlIndex(input.catalogs);
  const byBase = new Map<string, CisFindingInput[]>();
  for (const f of input.findings) {
    const key = baseCheckId(f.checkId).toUpperCase();
    const list = byBase.get(key) ?? [];
    list.push(f);
    byBase.set(key, list);
  }

  let createdCount = 0;
  let deduplicatedCount = 0;
  const linkedControls = new Set<string>();
  const source: EvidenceSource = input.source ?? "assessment-run";
  const collectedBy = input.collectedBy ?? "system:assessment-run";

  for (const [baseId, findings] of byBase.entries()) {
    const targets = index.get(baseId) ?? [];
    if (targets.length === 0) continue;

    const first = findings[0]!;
    const snapshotPayload = {
      schemaVersion: "1.0",
      kind: "assessment-configuration-evidence",
      tenantId: input.tenantId,
      runId: input.runId,
      collectedAt: input.finishedAt,
      checkId: baseId,
      controlName: first.controlName ?? baseId,
      collector: first.collector ?? null,
      severity: first.severity ?? null,
      findings: findings.map((f) => ({
        checkId: f.checkId,
        status: f.status,
        controlName: f.controlName,
        observedValue: f.currentValue,
        expectedValue: f.recommendedValue ?? null,
        evidence: f.evidence ?? null,
      })),
    };

    const bytes = Buffer.from(JSON.stringify(snapshotPayload, null, 2), "utf8");
    const stored = await input.blobs.putBlob(input.tenantId, bytes);
    const links: EvidenceLinkInput[] = targets.map((t) => ({
      frameworkId: t.frameworkId,
      controlId: t.controlId,
      checkId: baseId,
      findingId: `${input.runId}:${first.checkId}`,
    }));
    for (const l of links) linkedControls.add(`${l.frameworkId}::${l.controlId}`);

    const existing = await input.store.findArtifactByHashAndSource(input.tenantId, stored.sha256, source, input.runId);
    if (existing) {
      await input.store.addLinks(input.tenantId, existing.id, links);
      deduplicatedCount++;
      continue;
    }

    await input.store.createArtifact({
      tenantId: input.tenantId,
      filename: `${baseId}-${input.runId.slice(0, 8)}.json`,
      title: `${baseId}: ${first.controlName ?? "Configuration Evidence"}`,
      description: `Automated configuration snapshot captured from assessment run ${input.runId} (${findings.length} finding${findings.length === 1 ? "" : "s"}).`,
      sha256: stored.sha256,
      mediaType: "application/json",
      sizeBytes: stored.sizeBytes,
      source,
      sourceRef: input.runId,
      collectedAt: input.finishedAt,
      collectedBy,
      storageRef: stored.storageRef,
      links,
    });
    createdCount++;
  }

  return {
    createdCount,
    deduplicatedCount,
    linkedControlsCount: linkedControls.size,
  };
}

export interface RemediationEvidenceStep {
  readonly checkId: string;
  readonly target?: string | null;
  readonly status?: string | null;
  readonly desired?: unknown;
  readonly before?: unknown;
  readonly after?: unknown;
  readonly message?: string | null;
}

export async function captureRemediationEvidence(input: {
  readonly tenantId: string;
  readonly planId: string;
  readonly jobId: string;
  readonly actor: string;
  readonly collectedAt: string;
  readonly steps: readonly RemediationEvidenceStep[];
  readonly catalogs: readonly LoadedFrameworkCatalog[];
  readonly store: EvidenceCaptureStore;
  readonly blobs: EvidenceBlobStore;
}): Promise<{ readonly createdCount: number }> {
  const index = buildCheckControlIndex(input.catalogs);
  let createdCount = 0;

  for (const step of input.steps) {
    const baseId = baseCheckId(step.checkId).toUpperCase();
    const targets = index.get(baseId) ?? [];
    if (targets.length === 0) continue;

    const links: EvidenceLinkInput[] = targets.map((t) => ({
      frameworkId: t.frameworkId,
      controlId: t.controlId,
      checkId: baseId,
      findingId: `${input.planId}:${input.jobId}`,
    }));

    const phases: Array<{ source: EvidenceSource; label: string; state: unknown }> = [
      { source: "remediation-before", label: "Before remediation", state: step.before ?? null },
      { source: "remediation-after", label: "After remediation", state: step.after ?? null },
    ];

    for (const phase of phases) {
      const payload = {
        schemaVersion: "1.0",
        kind: phase.source,
        tenantId: input.tenantId,
        planId: input.planId,
        jobId: input.jobId,
        checkId: baseId,
        target: step.target ?? null,
        status: step.status ?? null,
        desired: step.desired ?? null,
        observedState: phase.state,
        message: step.message ?? null,
        capturedAt: input.collectedAt,
      };
      const bytes = Buffer.from(JSON.stringify(payload, null, 2), "utf8");
      const stored = await input.blobs.putBlob(input.tenantId, bytes);
      const sourceRef = `${input.planId}:${input.jobId}`;
      const existing = await input.store.findArtifactByHashAndSource(input.tenantId, stored.sha256, phase.source, sourceRef);
      if (existing) {
        await input.store.addLinks(input.tenantId, existing.id, links);
        continue;
      }

      await input.store.createArtifact({
        tenantId: input.tenantId,
        filename: `${baseId}-${phase.source}-${input.jobId.slice(0, 8)}.json`,
        title: `${baseId}: ${phase.label}`,
        description: `Automated ${phase.label.toLowerCase()} state captured during remediation plan ${input.planId}.`,
        sha256: stored.sha256,
        mediaType: "application/json",
        sizeBytes: stored.sizeBytes,
        source: phase.source,
        sourceRef,
        collectedAt: input.collectedAt,
        collectedBy: input.actor,
        storageRef: stored.storageRef,
        links,
      });
      createdCount++;
    }
  }

  return { createdCount };
}

export interface EvidenceCaptureMiddlewareOptions {
  readonly listRunFindings: (tenantId: string, runId: string) => Promise<readonly CisFindingInput[]>;
  readonly catalogs: () => readonly LoadedFrameworkCatalog[];
  readonly store: EvidenceCaptureStore;
  readonly blobs: EvidenceBlobStore;
  /**
   * Root of the job artifact folders. A remediation apply job writes its per-action
   * results to `<storageRoot>/<payload.outputRef>/remediation-apply.json`; without a
   * root, before/after evidence cannot be read and remediation capture is skipped.
   */
  readonly storageRoot?: string;
  readonly onError?: (err: unknown, envelope: JobEnvelope) => void;
}

/** The file apply-remediation.ps1 writes into the apply job's output folder. */
export const REMEDIATION_APPLY_RESULTS_FILE = "remediation-apply.json";

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * Maps the `Results[]` of a `remediation-apply.json` (the shape Invoke-RemediationApply
 * writes: actionId, checkId, state, command, before, after, intendedChange, error) to
 * evidence steps. Only actions that really changed tenant state (`state: "applied"`,
 * not a dry run) produce before/after evidence; failed, skipped and dry-run rows do not.
 */
export function remediationStepsFromApplyOutput(output: unknown): RemediationEvidenceStep[] {
  if (!output || typeof output !== "object" || Array.isArray(output)) return [];
  const results = (output as Record<string, unknown>)["Results"];
  if (!Array.isArray(results)) return [];
  const steps: RemediationEvidenceStep[] = [];
  for (const item of results) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    if (r["dryRun"] === true) continue;
    if (r["state"] !== "applied") continue;
    const checkId = optionalString(r["checkId"]) ?? optionalString(r["check"]);
    if (!checkId) continue;
    steps.push({
      checkId,
      target: optionalString(r["target"]) ?? optionalString(r["actionId"]),
      status: "applied",
      desired: r["intendedChange"] ?? null,
      before: r["before"] ?? null,
      after: r["after"] ?? null,
      message: optionalString(r["command"]),
    });
  }
  return steps;
}

async function readApplyOutput(storageRoot: string, envelope: JobEnvelope): Promise<unknown | undefined> {
  const file = path.resolve(storageRoot, envelope.payload.outputRef, REMEDIATION_APPLY_RESULTS_FILE);
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch (err) {
    // A worker that failed before writing its results applied nothing to capture.
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw err;
  }
  return JSON.parse(raw.replace(/^﻿/, "")) as unknown;
}

/**
 * Middleware wrapping `runWorker` so completed assessment runs and live remediation applies
 * automatically write immutable hashed evidence artifacts without blocking the underlying job.
 */
export function withEvidenceCapture(
  runWorker: RunWorkerFn,
  options: EvidenceCaptureMiddlewareOptions,
): RunWorkerFn {
  return async (envelope: JobEnvelope, signal: AbortSignal): Promise<ResultEnvelope> => {
    const result = await runWorker(envelope, signal);

    try {
      if (envelope.jobType === "assessment") {
        if (result.status !== "succeeded") return result;
        const findings = await options.listRunFindings(envelope.tenantId, envelope.runId);
        if (findings.length > 0) {
          await captureRunEvidence({
            tenantId: envelope.tenantId,
            runId: envelope.runId,
            finishedAt: result.finishedAt ?? new Date().toISOString(),
            findings,
            catalogs: options.catalogs(),
            store: options.store,
            blobs: options.blobs,
          });
        }
      } else if (envelope.jobType === "remediation") {
        // buildRemediationEnvelope (routes/remediation.ts) sets `payload.operation`;
        // the same field withRemediationApplyIngestion reads.
        const payload = envelope.payload as unknown as Record<string, unknown>;
        const isApply = payload["operation"] === "apply";
        const dryRun = payload["dryRun"] !== false;
        // The apply worker reports `failed` when any action failed, but the actions that
        // were applied before it still changed the tenant, so both outcomes are captured.
        const finished = result.status === "succeeded" || result.status === "failed";
        if (isApply && !dryRun && finished && options.storageRoot) {
          const output = await readApplyOutput(options.storageRoot, envelope);
          const steps = remediationStepsFromApplyOutput(output);
          if (steps.length > 0) {
            await captureRemediationEvidence({
              tenantId: envelope.tenantId,
              planId: String(payload["planId"] ?? envelope.runId),
              jobId: envelope.jobId,
              actor: optionalString(payload["actor"]) ?? "system:remediation-apply",
              collectedAt: result.finishedAt ?? new Date().toISOString(),
              steps,
              catalogs: options.catalogs(),
              store: options.store,
              blobs: options.blobs,
            });
          }
        }
      }
    } catch (err) {
      options.onError?.(err, envelope);
    }

    return result;
  };
}
