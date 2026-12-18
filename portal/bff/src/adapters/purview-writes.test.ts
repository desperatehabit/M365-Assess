// T-0999 — Purview write queue, runner routing and outcome ingestion.
//
// The queue writes the job file with the tenant's operator credential block (carrying
// the stored initial domain, T-0964) and hands the job to the job queue; the remediation
// runner starts set-purview-policy.ps1 for it; and the ingestion wrapper moves the change
// history row from pending to applied, failed or dry_run. A dry run is never applied.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { EventEmitter } from "node:events";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { JobEnvelope, ResultEnvelope } from "@m365-assess/contracts";
import type { CredentialRecord, CredentialStoreRow } from "../routes/credentials.js";
import type { SpawnFn } from "../jobs/supervisor.js";
import {
  buildPurviewWriteEnvelope,
  PURVIEW_WRITE_OUTPUT_FILE,
  type PurviewChangeRequest,
} from "../domain/compliance/purview-write.js";
import {
  createPurviewWriteQueue,
  purviewWriteEntrypoint,
  PURVIEW_WRITE_OUTPUT_UNREADABLE,
  readPurviewWriteOutcome,
  withPurviewWriteIngestion,
} from "./purview-writes.js";
import { createRemediationWorkerRunner } from "./automation.js";

const TENANT = "11111111-2222-3333-4444-555555555555";
const DOMAIN = "contoso-test.onmicrosoft.com";

const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function tempRoot(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "purview-writes-"));
  tempDirs.push(dir);
  return dir;
}

function request(overrides: Partial<PurviewChangeRequest> = {}): PurviewChangeRequest {
  return {
    tenantId: TENANT,
    area: "dlp",
    action: "create",
    policyId: "",
    policyName: "ZZ Test",
    before: null,
    after: { name: "ZZ Test", locations: ["Exchange"] },
    dryRun: false,
    actor: "user-1",
    ...overrides,
  };
}

function envelope(overrides: Partial<PurviewChangeRequest> = {}): JobEnvelope {
  return buildPurviewWriteEnvelope(request(overrides), {
    jobId: "job-1",
    requestId: "req-1",
    changeId: "change-1",
    planId: "plan-1",
    correlationId: "corr-1",
    createdAt: "2026-12-17T00:00:00.000Z",
  });
}

function result(job: JobEnvelope, status: ResultEnvelope["status"] = "succeeded"): ResultEnvelope {
  return {
    schemaVersion: "v1",
    jobId: job.jobId,
    jobType: job.jobType,
    tenantId: job.tenantId,
    runId: job.runId,
    requestId: job.requestId,
    correlationId: job.correlationId,
    status,
    startedAt: "2026-12-17T00:00:00.000Z",
    finishedAt: "2026-12-17T00:01:00.000Z",
    exitCode: status === "succeeded" ? 0 : 1,
    artifactRefs: [],
    ...(status === "succeeded" ? {} : { error: { code: "purview.write_failed", message: "Remove failed: not found", retryable: false } }),
  };
}

function operatorRow(): CredentialRecord {
  return {
    id: "cred-op",
    tenantId: TENANT,
    authMethod: "certificate",
    clientId: "client-op",
    secretRef: "secret-op",
    thumbprint: "ABCDEF",
    environment: "commercial",
    expiresOn: null,
    lastValidated: null,
    purpose: "operator",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function credentialStore(options: { operator?: boolean; initialDomain?: string | null } = {}): CredentialStoreRow {
  const hasOperator = options.operator ?? true;
  return {
    getCredential: async (_tenantId, purpose) => (purpose === "operator" && hasOperator ? operatorRow() : undefined),
    listCredentials: async () => [],
    upsertCredential: async (input) => input,
    deleteCredential: async () => false,
    appendAuditEvent: async () => undefined,
    getInitialDomain: async () => (options.initialDomain === undefined ? DOMAIN : options.initialDomain),
  };
}

class FakeOutcomeRepository {
  readonly outcomes: Array<{ tenantId: string; id: string; status: string; detail: string | null | undefined }> = [];

  async recordPolicyChangeOutcome(
    tenantId: string,
    id: string,
    outcome: { status: "applied" | "failed" | "dry_run"; detail?: string | null },
  ): Promise<undefined> {
    this.outcomes.push({ tenantId, id, status: outcome.status, detail: outcome.detail });
    return undefined;
  }
}

describe("createPurviewWriteQueue", () => {
  it("writes the job file with the operator credential and initial domain, then queues the job", async () => {
    const root = await tempRoot();
    const queued: JobEnvelope[] = [];
    const queue = createPurviewWriteQueue({
      jobs: { enqueue: async (job) => (queued.push(job), job.jobId) },
      credentials: credentialStore(),
      storageRoot: root,
    });
    const job = envelope({ dryRun: true });

    await expect(queue.enqueue(job)).resolves.toBe("job-1");

    expect(queued).toHaveLength(1);
    expect(queued[0]!.payload).toMatchObject({
      credentialRef: `tenants/${TENANT}/operator-credential`,
      purpose: "operator",
      worker: "set-purview-policy.ps1",
      dryRun: true,
      planId: "plan-1",
      changeId: "change-1",
    });
    const written = JSON.parse(await readFile(path.join(root, job.payload.contextRef), "utf8")) as Record<string, unknown>;
    expect(written["jobId"]).toBe("job-1");
    expect(written["credential"]).toMatchObject({
      purpose: "operator",
      initialDomain: DOMAIN,
      record: { tenantId: TENANT, clientId: "client-op", thumbprint: "ABCDEF", purpose: "operator" },
    });
    expect((written["payload"] as Record<string, unknown>)["settings"]).toEqual({ name: "ZZ Test", locations: ["Exchange"] });
  });

  it("leaves the initial domain out when the tenant has none stored", async () => {
    const root = await tempRoot();
    const queue = createPurviewWriteQueue({
      jobs: { enqueue: async (job) => job.jobId },
      credentials: credentialStore({ initialDomain: null }),
      storageRoot: root,
    });
    const job = envelope();
    await queue.enqueue(job);
    const written = JSON.parse(await readFile(path.join(root, job.payload.contextRef), "utf8")) as {
      credential: Record<string, unknown>;
    };
    expect(written.credential).not.toHaveProperty("initialDomain");
  });

  it("refuses a tenant without an operator credential", async () => {
    const queue = createPurviewWriteQueue({
      jobs: { enqueue: async (job) => job.jobId },
      credentials: credentialStore({ operator: false }),
      storageRoot: await tempRoot(),
    });
    await expect(queue.enqueue(envelope())).rejects.toMatchObject({ status: 409 });
  });

  it("refuses an area without a write worker and jobs that are not Purview writes", async () => {
    const queue = createPurviewWriteQueue({
      jobs: { enqueue: async (job) => job.jobId },
      credentials: credentialStore(),
      storageRoot: await tempRoot(),
    });
    const safelinks = envelope();
    await expect(
      queue.enqueue({ ...safelinks, payload: { ...safelinks.payload, area: "safelinks" } as JobEnvelope["payload"] }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      queue.enqueue({ ...safelinks, payload: { ...safelinks.payload, writeKind: "other" } as JobEnvelope["payload"] }),
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe("Purview write routing", () => {
  it("maps every write area to set-purview-policy.ps1", () => {
    for (const area of ["dlp", "label", "sit", "retention"] as const) {
      expect(purviewWriteEntrypoint(envelope({ area }))).toBe("set-purview-policy.ps1");
    }
    const other = envelope();
    expect(purviewWriteEntrypoint({ ...other, payload: { ...other.payload, writeKind: undefined } as JobEnvelope["payload"] })).toBeUndefined();
  });

  it("starts set-purview-policy.ps1 with the job file and output folder", async () => {
    const job = envelope();
    const seen: { args?: readonly string[] } = {};
    const spawnImpl: SpawnFn = (_command, args) => {
      seen.args = args;
      const child = Object.assign(new EventEmitter(), {
        pid: undefined,
        stdout: new EventEmitter(),
        stderr: new EventEmitter(),
        kill: () => true,
      });
      setTimeout(() => child.emit("exit", 0, null), 0);
      return child;
    };
    const runner = createRemediationWorkerRunner({
      workersDir: "/workers",
      spawnImpl,
      readResultFile: async () => JSON.stringify(result(job)),
    });

    await expect(runner(job, new AbortController().signal)).resolves.toMatchObject({ status: "succeeded" });
    expect(seen.args).toEqual([
      "-NoProfile",
      "-NonInteractive",
      "-File",
      path.join("/workers", "set-purview-policy.ps1"),
      "-JobFile",
      job.payload.contextRef,
      "-OutputFolder",
      job.payload.outputRef,
    ]);
  });
});

describe("readPurviewWriteOutcome", () => {
  const output = (value: unknown) => ({ storageRoot: "/srv", readOutput: async () => JSON.stringify(value) });

  it("is applied only when the worker confirms an applied, non-dry-run write", async () => {
    const job = envelope();
    await expect(readPurviewWriteOutcome(job, result(job), output({ applied: true, dryRun: false }))).resolves.toEqual({
      status: "applied",
      detail: null,
    });
    await expect(readPurviewWriteOutcome(job, result(job), output({ applied: false }))).resolves.toMatchObject({
      status: "failed",
    });
  });

  it("is dry_run for a dry run, and failed if a dry run claims it applied", async () => {
    const job = envelope({ dryRun: true });
    await expect(readPurviewWriteOutcome(job, result(job), output({ applied: false, dryRun: true }))).resolves.toMatchObject({
      status: "dry_run",
    });
    await expect(readPurviewWriteOutcome(job, result(job), output({ applied: true, dryRun: true }))).resolves.toMatchObject({
      status: "failed",
    });
  });

  it("is failed for a failed job, with the worker's error", async () => {
    const job = envelope();
    await expect(readPurviewWriteOutcome(job, result(job, "failed"), output({}))).resolves.toEqual({
      status: "failed",
      detail: "Remove failed: not found",
    });
  });

  it("is failed when the output file is missing", async () => {
    const job = envelope();
    const outcome = await readPurviewWriteOutcome(job, result(job), {
      storageRoot: "/srv",
      readOutput: async () => {
        throw new Error("ENOENT");
      },
    });
    expect(outcome.status).toBe("failed");
    expect(outcome.detail).toContain(PURVIEW_WRITE_OUTPUT_FILE);
  });
});

describe("withPurviewWriteIngestion", () => {
  it("records applied on the change row", async () => {
    const repository = new FakeOutcomeRepository();
    const job = envelope();
    const run = withPurviewWriteIngestion(async () => result(job), {
      repository,
      storageRoot: "/srv",
      readOutput: async () => JSON.stringify({ applied: true, dryRun: false }),
    });
    await expect(run(job, new AbortController().signal)).resolves.toMatchObject({ status: "succeeded" });
    expect(repository.outcomes).toEqual([{ tenantId: TENANT, id: "change-1", status: "applied", detail: null }]);
  });

  it("records failed when the worker fails, and keeps the job failed", async () => {
    const repository = new FakeOutcomeRepository();
    const job = envelope({ action: "delete", policyId: "missing" });
    const run = withPurviewWriteIngestion(async () => result(job, "failed"), {
      repository,
      storageRoot: "/srv",
      readOutput: async () => "{}",
    });
    await expect(run(job, new AbortController().signal)).resolves.toMatchObject({ status: "failed" });
    expect(repository.outcomes[0]).toMatchObject({ status: "failed", detail: "Remove failed: not found" });
  });

  it("records failed and rethrows when the worker throws", async () => {
    const repository = new FakeOutcomeRepository();
    const job = envelope();
    const run = withPurviewWriteIngestion(
      async () => {
        throw new Error("pwsh exited 1");
      },
      { repository, storageRoot: "/srv" },
    );
    await expect(run(job, new AbortController().signal)).rejects.toThrow("pwsh exited 1");
    expect(repository.outcomes[0]).toMatchObject({ status: "failed", detail: "pwsh exited 1" });
  });

  it("turns an unconfirmed success into a failed job", async () => {
    const repository = new FakeOutcomeRepository();
    const job = envelope();
    const run = withPurviewWriteIngestion(async () => result(job), {
      repository,
      storageRoot: "/srv",
      readOutput: async () => JSON.stringify({ applied: false }),
    });
    const outcome = await run(job, new AbortController().signal);
    expect(outcome.status).toBe("failed");
    expect(outcome.error?.code).toBe(PURVIEW_WRITE_OUTPUT_UNREADABLE);
    expect(repository.outcomes[0]!.status).toBe("failed");
  });

  it("records dry_run for a dry run and never applied", async () => {
    const repository = new FakeOutcomeRepository();
    const job = envelope({ dryRun: true });
    const run = withPurviewWriteIngestion(async () => result(job), {
      repository,
      storageRoot: "/srv",
      readOutput: async () => JSON.stringify({ applied: false, dryRun: true }),
    });
    await expect(run(job, new AbortController().signal)).resolves.toMatchObject({ status: "succeeded" });
    expect(repository.outcomes).toEqual([
      { tenantId: TENANT, id: "change-1", status: "dry_run", detail: "dry run: no change was made" },
    ]);
  });

  it("passes other jobs through untouched", async () => {
    const repository = new FakeOutcomeRepository();
    const job = envelope();
    const other = { ...job, payload: { ...job.payload, writeKind: undefined } as JobEnvelope["payload"] };
    const run = withPurviewWriteIngestion(async () => result(other), { repository, storageRoot: "/srv" });
    await expect(run(other, new AbortController().signal)).resolves.toMatchObject({ status: "succeeded" });
    expect(repository.outcomes).toHaveLength(0);
  });
});
