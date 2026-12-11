// Persistent warm PowerShell host pool for feature workers.
//
// Keeps one long-lived pwsh host (portal/workers/worker-host.ps1) per
// (tenantId, credential purpose) pair so repeated page loads and actions reuse
// the loaded PowerShell runtime and authenticated session instead of paying a
// cold process startup and sign-in handshake on every HTTP request.
//
// Entrypoints that stream progress, test fresh connections, run arbitrary user
// scripts, or load incompatible modules (Teams/Purview/remediation) bypass the
// pool and run in an isolated one-shot process via runFeatureWorker.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  DEFAULT_FEATURE_TIMEOUT_MS,
  FeatureWorkerError,
  parseWorkerOutput,
  runFeatureWorker,
  type FeatureJob,
  type RunFeatureWorkerOptions,
} from "./feature-worker.js";
import { JobCancelledError, JobTimeoutError } from "./supervisor.js";

export const DEFAULT_POOL_IDLE_TIMEOUT_MS = 10 * 60 * 1000;
export const DEFAULT_POOL_MAX_HOSTS = 8;
export const DEFAULT_MAX_HOSTS_PER_TENANT = 2;
export const DEFAULT_HOST_STARTUP_TIMEOUT_MS = 30_000;

const REPORT_ENTRYPOINT_PATTERN = /(^|-)reports?\.ps1$/i;

const ENTRYPOINT_PATTERN = /^[a-z0-9][a-z0-9-]*\.ps1$/;
const HOST_SCRIPT_NAME = "worker-host.ps1";
const READY_SENTINEL = "__M365_HOST_READY__";
const RESP_PREFIX = "__M365_HOST_RESP__";

/** Entrypoints that always run in an isolated one-shot process rather than the warm pool. */
export const UNPOOLED_ENTRYPOINTS: ReadonlySet<string> = new Set([
  "onboard-tenant.ps1",
  "onboarding-preflight.ps1",
  "test-tenant-connection.ps1",
  "test-powerbi-access.ps1",
  "invoke-teams-voice.ps1",
  "start-historical-search.ps1",
  "search-audit.ps1",
  "apply-remediation.ps1",
  "plan-remediation.ps1",
  "verify-remediation.ps1",
  "run-custom-script.ps1",
  "run-tenant.ps1",
  "run-baseline.ps1",
  "run-drift.ps1",
  "run-standards.ps1",
  "render-report.ps1",
  "parse-firewall-config.ps1",
]);

export interface FeatureWorkerPoolOptions {
  /** Absolute path of portal/workers. */
  readonly workersDir: string;
  readonly pwshPath?: string;
  readonly timeoutMs?: number;
  readonly tempRoot?: string;
  /** How long an idle warm host stays alive before shutting down. Defaults to 10 minutes. */
  readonly idleTimeoutMs?: number;
  /** Maximum number of concurrent warm hosts across tenants/purposes. Defaults to 8. */
  readonly maxHosts?: number;
  /** Maximum parallel warm hosts per (tenant, purpose, lane). Defaults to 2 (least-busy routing). */
  readonly maxHostsPerTenant?: number;
  /** Startup timeout waiting for worker-host.ps1 readiness. Defaults to 30 seconds. */
  readonly startupTimeoutMs?: number;
}

interface HostResponse {
  readonly id: string;
  readonly exitCode: number;
  readonly stderrTail?: string;
}

interface PendingRequest {
  readonly id: string;
  readonly resolve: (resp: HostResponse) => void;
  readonly reject: (err: Error) => void;
}

interface HostSlot {
  readonly key: string;
  child: ChildProcess | null;
  ready: Promise<void> | null;
  pending: PendingRequest | null;
  tail: Promise<void>;
  busyCount: number;
  lastUsedAt: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
  stderrTail: string;
}

function killHostTree(child: ChildProcess): void {
  const pid = child.pid;
  if (pid !== undefined) {
    if (process.platform === "win32") {
      try {
        spawn("taskkill", ["/pid", String(pid), "/t", "/f"], { windowsHide: true });
      } catch {
        // fall through to child.kill
      }
    } else {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        // group already gone
      }
    }
  }
  try {
    child.kill("SIGKILL");
  } catch {
    // already exited
  }
}

function laneForEntrypoint(entrypoint: string): "report" | "interactive" {
  return REPORT_ENTRYPOINT_PATTERN.test(entrypoint) ? "report" : "interactive";
}

function poolGroupKeyForJob(entrypoint: string, job: FeatureJob): string {
  const tenantId = typeof job.tenantId === "string" ? job.tenantId : "";
  const cred = job["credential"] as { purpose?: unknown } | undefined;
  const purpose = typeof cred?.purpose === "string" && cred.purpose.length > 0 ? cred.purpose : "reader";
  const lane = laneForEntrypoint(entrypoint);
  return `${tenantId}::${purpose}::${lane}`;
}

function waitForTurn(previous: Promise<void>, signal: AbortSignal | undefined, jobId: string): Promise<void> {
  if (!signal) return previous;
  if (signal.aborted) return Promise.reject(new JobCancelledError(jobId));
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      reject(new JobCancelledError(jobId));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    previous.then(
      () => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

export class FeatureWorkerPool {
  private readonly workersDir: string;
  private readonly hostScriptPath: string;
  private readonly pwshPath: string;
  private readonly defaultTimeoutMs: number;
  private readonly tempRoot: string | undefined;
  private readonly idleTimeoutMs: number;
  private readonly maxHosts: number;
  private readonly maxHostsPerTenant: number;
  private readonly startupTimeoutMs: number;
  private readonly slots = new Map<string, HostSlot>();
  private closed = false;

  constructor(options: FeatureWorkerPoolOptions) {
    this.workersDir = options.workersDir;
    this.hostScriptPath = path.join(options.workersDir, HOST_SCRIPT_NAME);
    this.pwshPath = options.pwshPath ?? "pwsh";
    this.defaultTimeoutMs = options.timeoutMs ?? DEFAULT_FEATURE_TIMEOUT_MS;
    this.tempRoot = options.tempRoot;
    this.idleTimeoutMs = options.idleTimeoutMs ?? DEFAULT_POOL_IDLE_TIMEOUT_MS;
    this.maxHosts = Math.max(1, options.maxHosts ?? DEFAULT_POOL_MAX_HOSTS);
    this.maxHostsPerTenant = Math.max(
      1,
      Math.min(this.maxHosts, options.maxHostsPerTenant ?? DEFAULT_MAX_HOSTS_PER_TENANT),
    );
    this.startupTimeoutMs = options.startupTimeoutMs ?? DEFAULT_HOST_STARTUP_TIMEOUT_MS;
  }

  /** Number of currently alive warm hosts (for observability and tests). */
  get activeHostCount(): number {
    let count = 0;
    for (const slot of this.slots.values()) {
      if (slot.child !== null) count += 1;
    }
    return count;
  }

  /** True when this entrypoint and call options can run inside a pooled warm host. */
  canPool(entrypoint: string, overrides?: Pick<RunFeatureWorkerOptions, "onProgressLine">): boolean {
    if (this.closed) return false;
    if (overrides?.onProgressLine !== undefined) return false;
    if (UNPOOLED_ENTRYPOINTS.has(entrypoint)) return false;
    if (!existsSync(this.hostScriptPath)) return false;
    return true;
  }

  async run<T = unknown>(
    entrypoint: string,
    job: FeatureJob,
    overrides?: Pick<RunFeatureWorkerOptions, "onProgressLine" | "timeoutMs" | "signal" | "jobId">,
  ): Promise<T> {
    if (!ENTRYPOINT_PATTERN.test(entrypoint)) {
      throw new FeatureWorkerError("worker.invalid_entrypoint", `'${entrypoint}' is not a worker entrypoint name`);
    }

    if (!this.canPool(entrypoint, overrides)) {
      return runFeatureWorker<T>(entrypoint, job, {
        workersDir: this.workersDir,
        pwshPath: this.pwshPath,
        timeoutMs: overrides?.timeoutMs ?? this.defaultTimeoutMs,
        ...(this.tempRoot !== undefined ? { tempRoot: this.tempRoot } : {}),
        ...(overrides?.onProgressLine !== undefined ? { onProgressLine: overrides.onProgressLine } : {}),
        ...(overrides?.signal !== undefined ? { signal: overrides.signal } : {}),
        ...(overrides?.jobId !== undefined ? { jobId: overrides.jobId } : {}),
      });
    }

    const jobId = overrides?.jobId ?? globalThis.crypto.randomUUID();
    const timeoutMs = overrides?.timeoutMs ?? this.defaultTimeoutMs;
    const signal = overrides?.signal;
    const isAborted = (): boolean => signal?.aborted === true;
    if (isAborted()) {
      throw new JobCancelledError(jobId);
    }

    const groupKey = poolGroupKeyForJob(entrypoint, job);
    const slot = this.pickLeastBusySlot(groupKey);
    slot.busyCount += 1;
    if (slot.idleTimer !== null) {
      clearTimeout(slot.idleTimer);
      slot.idleTimer = null;
    }

    // Serialize execution per host slot; aborting while queued drops out immediately without
    // waiting for the slow job ahead or blocking jobs behind it.
    const previous = slot.tail;
    let releaseQueue!: () => void;
    slot.tail = new Promise<void>((resolve) => {
      releaseQueue = resolve;
    });

    try {
      await waitForTurn(previous, signal, jobId);
      if (this.closed) {
        throw new FeatureWorkerError("worker.failed", "worker pool is closed");
      }
      if (isAborted()) {
        throw new JobCancelledError(jobId);
      }
      return await this.executeOnSlot<T>(slot, entrypoint, job, jobId, timeoutMs, signal);
    } finally {
      slot.busyCount -= 1;
      slot.lastUsedAt = Date.now();
      if (slot.busyCount === 0 && slot.child !== null && !this.closed) {
        this.armIdleTimer(slot);
      }
      releaseQueue();
    }
  }

  close(): void {
    this.closed = true;
    for (const slot of [...this.slots.values()]) {
      this.teardownSlot(slot, true);
    }
    this.slots.clear();
  }

  private pickLeastBusySlot(groupKey: string): HostSlot {
    const prefix = `${groupKey}#`;
    const groupSlots: HostSlot[] = [];
    for (const [k, s] of this.slots.entries()) {
      if (k.startsWith(prefix)) groupSlots.push(s);
    }

    // Prefer an idle warm host first so sequential requests stay on one warm runspace.
    const idle = groupSlots.find((s) => s.busyCount === 0);
    if (idle) return idle;

    // If all slots in this group are busy and we have room under maxHostsPerTenant, spawn another warm host.
    if (groupSlots.length < this.maxHostsPerTenant) {
      this.evictIdleIfFull();
      let idx = 0;
      while (this.slots.has(`${prefix}${idx}`)) idx += 1;
      const key = `${prefix}${idx}`;
      const slot: HostSlot = {
        key,
        child: null,
        ready: null,
        pending: null,
        tail: Promise.resolve(),
        busyCount: 0,
        lastUsedAt: Date.now(),
        idleTimer: null,
        stderrTail: "",
      };
      this.slots.set(key, slot);
      return slot;
    }

    // Otherwise pick the least-busy slot in the group.
    let best = groupSlots[0]!;
    for (const candidate of groupSlots) {
      if (candidate.busyCount < best.busyCount) best = candidate;
    }
    return best;
  }

  private evictIdleIfFull(): void {
    if (this.slots.size < this.maxHosts) return;
    let oldestIdle: HostSlot | null = null;
    for (const candidate of this.slots.values()) {
      if (candidate.busyCount === 0) {
        if (oldestIdle === null || candidate.lastUsedAt < oldestIdle.lastUsedAt) {
          oldestIdle = candidate;
        }
      }
    }
    if (oldestIdle !== null) {
      this.teardownSlot(oldestIdle, true);
      this.slots.delete(oldestIdle.key);
    }
  }

  private armIdleTimer(slot: HostSlot): void {
    if (slot.idleTimer !== null) {
      clearTimeout(slot.idleTimer);
    }
    slot.idleTimer = setTimeout(() => {
      slot.idleTimer = null;
      if (slot.busyCount === 0) {
        this.teardownSlot(slot, true);
        this.slots.delete(slot.key);
      }
    }, this.idleTimeoutMs);
    if (typeof slot.idleTimer.unref === "function") {
      slot.idleTimer.unref();
    }
  }

  private ensureHostRunning(slot: HostSlot): Promise<void> {
    if (slot.child !== null && slot.ready !== null) {
      return slot.ready;
    }

    const child = spawn(
      this.pwshPath,
      ["-NoProfile", "-NonInteractive", "-File", this.hostScriptPath],
      {
        detached: process.platform !== "win32",
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    slot.child = child;
    slot.stderrTail = "";

    let carried = "";
    let resolveReady!: () => void;
    let rejectReady!: (err: Error) => void;
    let isReady = false;

    const readyPromise = new Promise<void>((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    slot.ready = readyPromise;

    const startupTimer = setTimeout(() => {
      if (!isReady) {
        const err = new FeatureWorkerError(
          "worker.failed",
          `worker host failed to start within ${this.startupTimeoutMs}ms`,
          null,
          slot.stderrTail,
        );
        this.teardownSlot(slot, false);
        rejectReady(err);
      }
    }, this.startupTimeoutMs);
    if (typeof startupTimer.unref === "function") {
      startupTimer.unref();
    }

    const handleLine = (line: string): void => {
      if (!isReady && line === READY_SENTINEL) {
        isReady = true;
        clearTimeout(startupTimer);
        resolveReady();
        return;
      }
      if (line.startsWith(RESP_PREFIX)) {
        const payload = line.slice(RESP_PREFIX.length);
        try {
          const parsed = JSON.parse(payload) as HostResponse;
          const pending = slot.pending;
          if (pending !== null && parsed.id === pending.id) {
            slot.pending = null;
            pending.resolve(parsed);
          }
        } catch {
          // ignore malformed lines
        }
      }
    };

    child.stdout?.on("data", (chunk: unknown) => {
      carried += String(chunk);
      const lines = carried.split(/\r?\n/);
      carried = lines.pop() ?? "";
      for (const raw of lines) {
        const trimmed = raw.trim();
        if (trimmed.length > 0) handleLine(trimmed);
      }
    });

    child.stderr?.on("data", (chunk: unknown) => {
      slot.stderrTail = `${slot.stderrTail}${String(chunk)}`.slice(-2048);
    });

    const handleTermination = (reason: string, exitCode: number | null): void => {
      clearTimeout(startupTimer);
      if (slot.child === child) {
        slot.child = null;
        slot.ready = null;
      }
      if (!isReady) {
        isReady = true;
        rejectReady(new FeatureWorkerError("worker.failed", reason, exitCode, slot.stderrTail));
      }
      const pending = slot.pending;
      if (pending !== null) {
        slot.pending = null;
        pending.reject(new FeatureWorkerError("worker.failed", reason, exitCode, slot.stderrTail));
      }
    };

    child.once("error", (err: Error) => {
      handleTermination(`worker host spawn error: ${err.message}`, null);
    });
    child.once("exit", (code: number | null) => {
      handleTermination(`worker host exited unexpectedly with code ${code ?? "unknown"}`, code);
    });

    return readyPromise;
  }

  private teardownSlot(slot: HostSlot, graceful: boolean): void {
    if (slot.idleTimer !== null) {
      clearTimeout(slot.idleTimer);
      slot.idleTimer = null;
    }
    const child = slot.child;
    slot.child = null;
    slot.ready = null;

    if (child !== null) {
      if (graceful && child.stdin && !child.stdin.destroyed) {
        try {
          child.stdin.write(`${JSON.stringify({ op: "shutdown" })}\n`);
          child.stdin.end();
        } catch {
          killHostTree(child);
        }
        const forceKill = setTimeout(() => {
          if (child.exitCode === null) killHostTree(child);
        }, 2_000);
        if (typeof forceKill.unref === "function") forceKill.unref();
      } else {
        killHostTree(child);
      }
    }
  }

  private async executeOnSlot<T>(
    slot: HostSlot,
    entrypoint: string,
    job: FeatureJob,
    jobId: string,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<T> {
    await this.ensureHostRunning(slot);

    const dir = await mkdtemp(path.join(this.tempRoot ?? tmpdir(), "m365-job-"));
    try {
      await chmod(dir, 0o700);
      const jobFile = path.join(dir, "job.json");
      const resultFile = path.join(dir, "result.txt");
      await writeFile(jobFile, JSON.stringify({ jobId, ...job }), { mode: 0o600 });

      const resp = await this.dispatchRequest(
        slot,
        {
          id: jobId,
          entrypoint,
          jobFile,
          resultFile,
        },
        timeoutMs,
        signal,
      );

      if (resp.exitCode !== 0) {
        throw new FeatureWorkerError(
          "worker.failed",
          `${entrypoint} exited with code ${resp.exitCode}`,
          resp.exitCode,
          resp.stderrTail ?? "",
        );
      }

      const stdout = await readFile(resultFile, "utf8").catch(() => "");
      const parsed = parseWorkerOutput(stdout);
      if (parsed === undefined) {
        throw new FeatureWorkerError(
          "worker.bad_output",
          `${entrypoint} printed no JSON result`,
          resp.exitCode,
          resp.stderrTail ?? "",
        );
      }
      return parsed as T;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  private dispatchRequest(
    slot: HostSlot,
    request: {
      readonly id: string;
      readonly entrypoint: string;
      readonly jobFile: string;
      readonly resultFile: string;
    },
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<HostResponse> {
    const child = slot.child;
    if (child === null || !child.stdin || child.stdin.destroyed) {
      return Promise.reject(new FeatureWorkerError("worker.failed", "worker host stdin unavailable"));
    }

    return new Promise<HostResponse>((resolve, reject) => {
      let settled = false;

      const finish = (fn: () => void): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        fn();
      };

      const timer = setTimeout(() => {
        finish(() => {
          if (slot.pending?.id === request.id) slot.pending = null;
          this.teardownSlot(slot, false);
          reject(new JobTimeoutError(request.id, timeoutMs));
        });
      }, timeoutMs);
      if (typeof timer.unref === "function") timer.unref();

      const onAbort = (): void => {
        finish(() => {
          if (slot.pending?.id === request.id) slot.pending = null;
          this.teardownSlot(slot, false);
          reject(new JobCancelledError(request.id));
        });
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      slot.pending = {
        id: request.id,
        resolve: (resp) => finish(() => resolve(resp)),
        reject: (err) => finish(() => reject(err)),
      };

      child.stdin!.write(`${JSON.stringify(request)}\n`, (err) => {
        if (err) {
          finish(() => {
            if (slot.pending?.id === request.id) slot.pending = null;
            this.teardownSlot(slot, false);
            reject(new FeatureWorkerError("worker.failed", `failed to write to worker host: ${err.message}`));
          });
        }
      });
    });
  }
}
