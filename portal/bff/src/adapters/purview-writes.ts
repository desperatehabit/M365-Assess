// EPIC-030 Purview write queue and outcome ingestion (T-0999).
//
// Mirrors the spam/quarantine queue (adapters/spam-quarantine.ts): the Purview change
// routes get their own queue, which routes each area to its write worker
//
//   dlp        set-purview-policy.ps1   (New/Set/Remove-DlpCompliancePolicy)
//   label      set-purview-policy.ps1   (New/Set/Remove-Label, Set/New-LabelPolicy)
//   sit        set-purview-policy.ps1   (New/Set/Remove-DlpSensitiveInformationType)
//   retention  set-purview-policy.ps1   (New/Set/Remove-RetentionCompliancePolicy + rule)
//
// Unlike spam/quarantine, which waits for the worker inside the request, a Purview
// write is a job: the queue writes the job file with the tenant's operator credential
// block (which carries the stored initial domain, T-0964) and hands the envelope to the
// job queue, so it shows in the queue tray and serialises with other writes to the
// tenant. The remediation runner starts the worker (createRemediationWorkerRunner) and
// withPurviewWriteIngestion records the outcome on the change history row.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { JobEnvelope, ResultEnvelope } from "@m365-assess/contracts";
import { AppError, ErrorCodes } from "../errors.js";
import type { JobQueue, RunWorkerFn } from "../jobs/queue.js";
import type { CredentialStoreRow } from "../routes/credentials.js";
import type {
  PolicyChangeOutcome,
  PurviewComplianceRepository,
} from "../repository/purview-compliance.js";
import {
  isPurviewWriteArea,
  isPurviewWriteJob,
  PURVIEW_WRITE_ENTRYPOINTS,
  PURVIEW_WRITE_KIND,
  PURVIEW_WRITE_OUTPUT_FILE,
  type PurviewWriteArea,
} from "../domain/compliance/purview-write.js";
import { credentialBlock } from "./workers.js";

export const PURVIEW_WRITE_OUTPUT_UNREADABLE = "purview.write_output_unreadable";

export interface PurviewWriteQueueOptions {
  readonly jobs: Pick<JobQueue, "enqueue">;
  readonly credentials: CredentialStoreRow;
  readonly storageRoot: string;
}

export interface PurviewWriteQueue {
  enqueue(envelope: JobEnvelope): Promise<string>;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** The write worker for a queued Purview job, or undefined when it is not one. */
export function purviewWriteEntrypoint(envelope: JobEnvelope): string | undefined {
  if (!isPurviewWriteJob(envelope)) return undefined;
  const area = asRecord(envelope.payload)["area"] as PurviewWriteArea;
  return PURVIEW_WRITE_ENTRYPOINTS[area];
}

export function createPurviewWriteQueue(options: PurviewWriteQueueOptions): PurviewWriteQueue {
  const { jobs, credentials, storageRoot } = options;
  return {
    async enqueue(envelope: JobEnvelope): Promise<string> {
      const payload = asRecord(envelope.payload);
      const area = payload["area"];
      if (!isPurviewWriteArea(area)) {
        throw new AppError(ErrorCodes.validationFailed, `unsupported Purview write area '${String(area)}'`, 400, [
          { field: "area", reason: "invalid" },
        ]);
      }
      if (envelope.jobType !== "remediation" || payload["operation"] !== "apply" || payload["writeKind"] !== PURVIEW_WRITE_KIND) {
        throw new AppError(ErrorCodes.validationFailed, "the Purview write queue only accepts Purview apply jobs", 400, [
          { field: "operation", reason: "invalid" },
        ]);
      }
      // Writes sign in with the operator app, never the reader (T-0917); a tenant without
      // it fails here with a 409 rather than queueing a job that cannot sign in.
      const credential = await credentialBlock(credentials, envelope.tenantId, "operator");
      const queued: JobEnvelope = {
        ...envelope,
        payload: {
          ...envelope.payload,
          credentialRef: credential.credentialRef,
          purpose: "operator",
          worker: PURVIEW_WRITE_ENTRYPOINTS[area],
        },
      };
      await mkdir(path.resolve(storageRoot, queued.payload.outputRef), { recursive: true, mode: 0o700 });
      await writeFile(
        path.resolve(storageRoot, queued.payload.contextRef),
        JSON.stringify({ ...queued, credential }),
        { mode: 0o600 },
      );
      return jobs.enqueue(queued);
    },
  };
}

export interface PurviewWriteIngestionOptions {
  readonly repository: Pick<PurviewComplianceRepository, "recordPolicyChangeOutcome">;
  readonly storageRoot: string;
  readonly readOutput?: (filePath: string) => Promise<string>;
}

interface PurviewWriteOutcome {
  readonly status: PolicyChangeOutcome;
  readonly detail: string | null;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The change's outcome from the job result and purview-write.json. Only a succeeded job
 * whose output says the steps were applied is `applied`; a dry run is `dry_run` and is
 * never `applied`; everything else is `failed`.
 */
export async function readPurviewWriteOutcome(
  envelope: JobEnvelope,
  result: ResultEnvelope,
  options: Pick<PurviewWriteIngestionOptions, "storageRoot" | "readOutput">,
): Promise<PurviewWriteOutcome> {
  const requestedDryRun = asRecord(envelope.payload)["dryRun"] === true;
  if (result.status !== "succeeded") {
    const reason = result.error?.message ?? `the write job ${result.status === "cancelled" ? "was cancelled" : "failed"}`;
    return { status: "failed", detail: reason };
  }
  let output: Record<string, unknown>;
  try {
    const read = options.readOutput ?? ((file: string) => readFile(file, "utf8"));
    const raw = await read(path.resolve(options.storageRoot, envelope.payload.outputRef, PURVIEW_WRITE_OUTPUT_FILE));
    output = asRecord(JSON.parse(raw.replace(/^﻿/, "")));
  } catch (error) {
    return { status: "failed", detail: `the worker left no readable ${PURVIEW_WRITE_OUTPUT_FILE}: ${messageOf(error)}` };
  }
  const applied = output["applied"] === true;
  const dryRun = output["dryRun"] === true;
  if (requestedDryRun) {
    if (applied) {
      return { status: "failed", detail: "a dry run reported an applied change; check the tenant" };
    }
    return { status: "dry_run", detail: "dry run: no change was made" };
  }
  if (applied && !dryRun) {
    return { status: "applied", detail: null };
  }
  return { status: "failed", detail: "the worker did not confirm the change was applied" };
}

/**
 * Records each Purview write job's outcome on its change history row. A job the
 * worker reported as succeeded without confirming the write is turned into a failed
 * job, so the queue tray and the history agree.
 */
export function withPurviewWriteIngestion(runWorker: RunWorkerFn, options: PurviewWriteIngestionOptions): RunWorkerFn {
  return async (envelope, signal) => {
    if (!isPurviewWriteJob(envelope)) {
      return runWorker(envelope, signal);
    }
    const tenantId = envelope.tenantId;
    const changeId = String(asRecord(envelope.payload)["changeId"] ?? "");
    const record = async (outcome: PurviewWriteOutcome, at: string): Promise<void> => {
      if (changeId.length === 0) return;
      await options.repository.recordPolicyChangeOutcome(tenantId, changeId, {
        status: outcome.status,
        detail: outcome.detail,
        at,
      });
    };

    let result: ResultEnvelope;
    try {
      result = await runWorker(envelope, signal);
    } catch (error) {
      await record({ status: "failed", detail: messageOf(error) }, new Date().toISOString());
      throw error;
    }

    const outcome = await readPurviewWriteOutcome(envelope, result, options);
    await record(outcome, result.finishedAt ?? new Date().toISOString());
    if (outcome.status === "failed" && result.status === "succeeded") {
      return {
        ...result,
        status: "failed",
        exitCode: result.exitCode === 0 ? 1 : result.exitCode,
        error: { code: PURVIEW_WRITE_OUTPUT_UNREADABLE, message: outcome.detail ?? "write not confirmed", retryable: false },
      };
    }
    return result;
  };
}
