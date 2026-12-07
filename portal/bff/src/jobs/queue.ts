import { randomUUID } from "node:crypto";
import {
  parseJobEnvelope,
  type JobEnvelope,
  type ResultEnvelope,
} from "@m365-assess/contracts";
import {
  PROGRESS_EVENT_SCHEMA_VERSION,
  type ProgressEvent,
} from "@m365-assess/contracts/events";
import { DEFAULT_WORKER_POOL_SIZE } from "../config.js";
import { JobCancelledError } from "./supervisor.js";

export type QueuedJobState =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled";

export type PersistedJobState = "queued" | "running" | "done" | "failed";

export interface PersistedJobInput {
  readonly id: string;
  readonly type: string;
  readonly tenantId: string | null;
  readonly payload: Record<string, unknown>;
  readonly state: PersistedJobState;
  readonly attempts: number;
  readonly progress: Record<string, unknown> | null;
}

export interface PersistedJobStateUpdate {
  readonly progress?: Record<string, unknown> | null;
  readonly attempts?: number;
}

export interface PersistedJobRecord {
  readonly state: string;
  readonly progress: Record<string, unknown> | null;
}

// Minimal structural seam over the repository's job methods (T-0009). The
// real Repository satisfies this shape: createJob accepts this input,
// getJob returns state/progress, updateJobState takes this state/update.
// Depending on the seam instead of the engine keeps SQL out of the BFF.
export interface JobStatePersistence {
  createJob(input: PersistedJobInput): Promise<unknown>;
  getJob(jobId: string): Promise<PersistedJobRecord | undefined>;
  updateJobState(
    jobId: string,
    state: PersistedJobState,
    update?: PersistedJobStateUpdate,
  ): Promise<unknown>;
}

export type RunWorkerFn = (
  envelope: JobEnvelope,
  signal: AbortSignal,
) => Promise<ResultEnvelope>;

export interface JobQueueOptions {
  readonly persistence: JobStatePersistence;
  readonly runWorker: RunWorkerFn;
  readonly poolSize?: number;
  readonly onProgress?: (event: ProgressEvent) => void;
}

interface WaitingEntry {
  readonly envelope: JobEnvelope;
}

interface ActiveEntry {
  readonly envelope: JobEnvelope;
  readonly controller: AbortController;
  readonly startedAt: string;
}

export interface JobQueueItemSnapshot {
  readonly jobId: string;
  readonly jobType: string;
  readonly tenantId: string;
  readonly runId: string;
  readonly state: QueuedJobState;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly operation: string | null;
  readonly dryRun: boolean;
  readonly sections: readonly string[];
  readonly planId: string | null;
  readonly actionIds: readonly string[];
  readonly check: string | null;
  readonly reason: string | null;
  readonly error: string | null;
}

export interface JobQueueSnapshot {
  readonly poolSize: number;
  readonly active: readonly JobQueueItemSnapshot[];
  readonly queued: readonly JobQueueItemSnapshot[];
  readonly recent: readonly JobQueueItemSnapshot[];
}

const MAX_RECENT_JOBS = 25;

function snapshotFromEnvelope(
  envelope: JobEnvelope,
  state: QueuedJobState,
  timing: { startedAt: string | null; finishedAt: string | null; error?: string | null },
): JobQueueItemSnapshot {
  const payload = envelope.payload as Record<string, unknown>;
  const sections = Array.isArray(payload["sectionRefs"])
    ? payload["sectionRefs"].filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];
  const actionIds = Array.isArray(payload["actionIds"])
    ? payload["actionIds"].filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];
  return {
    jobId: envelope.jobId,
    jobType: envelope.jobType,
    tenantId: envelope.tenantId,
    runId: envelope.runId,
    state,
    createdAt: envelope.createdAt,
    startedAt: timing.startedAt,
    finishedAt: timing.finishedAt,
    operation: typeof payload["operation"] === "string" ? payload["operation"] : null,
    dryRun: payload["dryRun"] === true,
    sections,
    planId: typeof payload["planId"] === "string" ? payload["planId"] : null,
    actionIds,
    check: typeof payload["check"] === "string" ? payload["check"] : null,
    reason: typeof payload["reason"] === "string" ? payload["reason"] : null,
    error: timing.error ?? null,
  };
}

const TERMINAL_COLUMN: Record<PersistedJobState, QueuedJobState | null> = {
  queued: "queued",
  running: "running",
  done: "succeeded",
  failed: "failed",
};

function isQueuedJobState(value: unknown): value is QueuedJobState {
  return (
    value === "queued" ||
    value === "running" ||
    value === "succeeded" ||
    value === "failed" ||
    value === "cancelled"
  );
}

// The jobs table only carries queued/running/done/failed, so the canonical
// five-state lifecycle rides in progress.queueState with the column as a
// compatible projection (succeeded->done, cancelled->failed).
export function toPersistedState(state: QueuedJobState): PersistedJobState {
  switch (state) {
    case "queued":
      return "queued";
    case "running":
      return "running";
    case "succeeded":
      return "done";
    case "failed":
    case "cancelled":
      return "failed";
  }
}

export function fromPersistedRecord(
  record: PersistedJobRecord | undefined,
): QueuedJobState | undefined {
  if (record === undefined) {
    return undefined;
  }
  const marker = record.progress?.["queueState"];
  if (isQueuedJobState(marker)) {
    return marker;
  }
  return TERMINAL_COLUMN[record.state as PersistedJobState] ?? undefined;
}

export function normalizePoolSize(value: number | undefined): number {
  if (value === undefined || !Number.isInteger(value) || value < 1) {
    return DEFAULT_WORKER_POOL_SIZE;
  }
  return value;
}

/**
 * True for jobs that mutate live tenant configuration and must not run
 * concurrently against the same tenant (prevents EXO/SPO/Graph write races
 * and EXO remote session cap exhaustion).
 */
export function isTenantWriteJob(envelope: JobEnvelope): boolean {
  const payload = envelope.payload as Record<string, unknown>;
  return (
    envelope.jobType === "remediation" &&
    payload["operation"] === "apply" &&
    payload["dryRun"] !== true
  );
}

function errorCodeOf(error: unknown): string {
  if (error instanceof JobCancelledError) {
    return error.code;
  }
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code: unknown }).code === "string"
  ) {
    return (error as { code: string }).code;
  }
  return "worker.failed";
}

function errorMessageOf(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

export class JobQueue {
  private readonly persistence: JobStatePersistence;
  private readonly runWorker: RunWorkerFn;
  private readonly onProgress?: (event: ProgressEvent) => void;
  private readonly waiting: WaitingEntry[] = [];
  private readonly active = new Map<string, ActiveEntry>();
  private readonly poolSizeValue: number;
  private sequence = 0;
  private pumpScheduled = false;
  // Jobs dequeued but not yet terminally persisted. drain() waits on this
  // rather than active.size so the persist-then-start window is covered.
  private unfinished = 0;
  // Jobs cancelled after dequeue but before the worker started. startJob
  // honors this instead of clobbering the cancelled marker with running.
  private readonly preempted = new Set<string>();
  // Tenants that currently have a live write job starting or running.
  private readonly activeWriteTenants = new Set<string>();
  // Bounded newest-first ring buffer of recently finished jobs for the live queue tray.
  private readonly recent: JobQueueItemSnapshot[] = [];

  constructor(options: JobQueueOptions) {
    this.persistence = options.persistence;
    this.runWorker = options.runWorker;
    this.onProgress = options.onProgress;
    this.poolSizeValue = normalizePoolSize(options.poolSize);
  }

  get poolSize(): number {
    return this.poolSizeValue;
  }

  get depth(): number {
    return this.waiting.length;
  }

  get activeCount(): number {
    return this.active.size;
  }

  /** Point-in-time snapshot of running, waiting, and recently finished jobs. */
  snapshot(): JobQueueSnapshot {
    const active: JobQueueItemSnapshot[] = [];
    for (const entry of this.active.values()) {
      active.push(
        snapshotFromEnvelope(entry.envelope, "running", {
          startedAt: entry.startedAt,
          finishedAt: null,
        }),
      );
    }
    const queued: JobQueueItemSnapshot[] = this.waiting.map((entry) =>
      snapshotFromEnvelope(entry.envelope, "queued", {
        startedAt: null,
        finishedAt: null,
      }),
    );
    return {
      poolSize: this.poolSizeValue,
      active,
      queued,
      recent: [...this.recent],
    };
  }

  private recordRecent(item: JobQueueItemSnapshot): void {
    this.recent.unshift(item);
    if (this.recent.length > MAX_RECENT_JOBS) {
      this.recent.length = MAX_RECENT_JOBS;
    }
  }

  // Validates before persisting: a schema mismatch rejects without touching
  // the store or starting a worker.
  async enqueue(envelopeInput: unknown): Promise<string> {
    const envelope = parseJobEnvelope(envelopeInput);
    await this.persistence.createJob({
      id: envelope.jobId,
      type: envelope.jobType,
      tenantId: envelope.tenantId,
      payload: envelope.payload as unknown as Record<string, unknown>,
      state: "queued",
      attempts: 0,
      progress: { queueState: "queued", runId: envelope.runId },
    });
    this.waiting.push({ envelope });
    this.emitLifecycle(envelope, "queued");
    this.schedulePump();
    return envelope.jobId;
  }

  async getState(jobId: string): Promise<QueuedJobState | undefined> {
    if (this.active.has(jobId)) {
      return "running";
    }
    if (this.waiting.some((entry) => entry.envelope.jobId === jobId)) {
      return "queued";
    }
    return fromPersistedRecord(await this.persistence.getJob(jobId));
  }

  async cancel(jobId: string): Promise<boolean> {
    const index = this.waiting.findIndex(
      (entry) => entry.envelope.jobId === jobId,
    );
    if (index >= 0) {
      const [entry] = this.waiting.splice(index, 1);
      if (entry !== undefined) {
        await this.persistState(entry.envelope, "cancelled", {
          reason: "cancelled while queued",
        });
        this.recordRecent(
          snapshotFromEnvelope(entry.envelope, "cancelled", {
            startedAt: null,
            finishedAt: new Date().toISOString(),
            error: "Cancelled while queued",
          }),
        );
        this.emitLifecycle(entry.envelope, "cancelled");
      }
      return true;
    }
    const running = this.active.get(jobId);
    if (running !== undefined) {
      running.controller.abort();
      return true;
    }
    const state = fromPersistedRecord(await this.persistence.getJob(jobId));
    if (state === "queued") {
      const record = await this.persistence.getJob(jobId);
      if (record !== undefined) {
        await this.persistence.updateJobState(jobId, "failed", {
          progress: { ...(record.progress ?? {}), queueState: "cancelled" },
        });
      }
      this.preempted.add(jobId);
      return true;
    }
    return false;
  }

  // Test and shutdown hook: resolves once every enqueued job has reached
  // a persisted terminal state.
  async drain(): Promise<void> {
    while (this.waiting.length > 0 || this.unfinished > 0) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  private nextEligibleIndex(): number {
    for (let i = 0; i < this.waiting.length; i += 1) {
      const candidate = this.waiting[i]!;
      if (isTenantWriteJob(candidate.envelope) && this.activeWriteTenants.has(candidate.envelope.tenantId)) {
        continue;
      }
      return i;
    }
    return -1;
  }

  private schedulePump(): void {
    if (this.pumpScheduled) {
      return;
    }
    this.pumpScheduled = true;
    void this.pumpLoop().finally(() => {
      this.pumpScheduled = false;
      if (this.active.size < this.poolSizeValue && this.nextEligibleIndex() >= 0) {
        this.schedulePump();
      }
    });
  }

  private async pumpLoop(): Promise<void> {
    while (this.active.size < this.poolSizeValue) {
      const idx = this.nextEligibleIndex();
      if (idx < 0) {
        return;
      }
      const [next] = this.waiting.splice(idx, 1);
      if (next === undefined) {
        return;
      }
      const holdsTenantWriteLock = isTenantWriteJob(next.envelope);
      if (holdsTenantWriteLock) {
        this.activeWriteTenants.add(next.envelope.tenantId);
      }
      this.unfinished += 1;
      try {
        await this.startJob(next, holdsTenantWriteLock);
      } catch {
        if (holdsTenantWriteLock) {
          this.activeWriteTenants.delete(next.envelope.tenantId);
        }
        this.unfinished -= 1;
      }
    }
  }

  private async startJob(entry: WaitingEntry, holdsTenantWriteLock: boolean): Promise<void> {
    const { envelope } = entry;
    await this.persistState(envelope, "running", { attempts: 1 });
    if (this.preempted.has(envelope.jobId)) {
      this.preempted.delete(envelope.jobId);
      await this.persistState(envelope, "cancelled", {
        reason: "cancelled while starting",
      });
      this.emitLifecycle(envelope, "cancelled");
      if (holdsTenantWriteLock) {
        this.activeWriteTenants.delete(envelope.tenantId);
      }
      this.unfinished -= 1;
      return;
    }
    this.emitLifecycle(envelope, "running");
    // No await is allowed between registering active and invoking runWorker:
    // otherwise cancel() could abort before the worker observes the signal.
    const controller = new AbortController();
    const startedAt = new Date().toISOString();
    this.active.set(envelope.jobId, { envelope, controller, startedAt });

    const outcome = this.runWorker(envelope, controller.signal).then(
      async (result) => {
        const terminal =
          result.status === "succeeded"
            ? "succeeded"
            : result.status === "cancelled"
              ? "cancelled"
              : "failed";
        const errorText =
          result.error && typeof result.error.message === "string"
            ? result.error.message
            : terminal === "failed"
              ? `Worker exited with code ${result.exitCode ?? 1}`
              : null;
        await this.persistState(envelope, terminal, {
          exitCode: result.exitCode,
          artifactRefs: result.artifactRefs,
        });
        this.recordRecent(
          snapshotFromEnvelope(envelope, terminal, {
            startedAt,
            finishedAt: result.finishedAt ?? new Date().toISOString(),
            error: errorText,
          }),
        );
        this.emitLifecycle(envelope, terminal);
      },
      async (error: unknown) => {
        const terminal =
          error instanceof JobCancelledError ? "cancelled" : "failed";
        const message = errorMessageOf(error);
        await this.persistState(envelope, terminal, {
          code: errorCodeOf(error),
          error: message,
        });
        this.recordRecent(
          snapshotFromEnvelope(envelope, terminal, {
            startedAt,
            finishedAt: new Date().toISOString(),
            error: message,
          }),
        );
        this.emitLifecycle(envelope, terminal);
      },
    );

    void outcome
      .catch(() => undefined)
      .finally(() => {
        this.active.delete(envelope.jobId);
        if (holdsTenantWriteLock) {
          this.activeWriteTenants.delete(envelope.tenantId);
        }
        this.unfinished -= 1;
        this.schedulePump();
      });
  }

  private async persistState(
    envelope: JobEnvelope,
    state: QueuedJobState,
    detail?: Record<string, unknown> & { attempts?: number },
  ): Promise<void> {
    const { attempts, ...rest } = detail ?? {};
    const record = await this.persistence.getJob(envelope.jobId);
    const progress = {
      ...(record?.progress ?? {}),
      ...rest,
      queueState: state,
      runId: envelope.runId,
    };
    await this.persistence.updateJobState(
      envelope.jobId,
      toPersistedState(state),
      attempts === undefined
        ? { progress }
        : { progress, attempts },
    );
  }

  private emitLifecycle(envelope: JobEnvelope, state: QueuedJobState): void {
    if (this.onProgress === undefined) {
      return;
    }
    this.onProgress({
      schemaVersion: PROGRESS_EVENT_SCHEMA_VERSION,
      sequence: this.sequence++,
      eventId: randomUUID(),
      runId: envelope.runId,
      tenantId: envelope.tenantId,
      jobId: envelope.jobId,
      jobType: envelope.jobType,
      requestId: envelope.requestId,
      correlationId: envelope.correlationId,
      at: new Date().toISOString(),
      state,
      message: `job ${state}`,
    });
  }
}
