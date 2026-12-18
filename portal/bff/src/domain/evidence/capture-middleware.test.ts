// T-1003 / PLAN-B-01: remediation before/after evidence through the composed
// runWorker middleware, using the job envelope the apply route really enqueues
// and the remediation-apply.json the apply worker really writes.
import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { EvidenceArtifactRecord, EvidenceSource } from "@m365-assess/contracts/evidence";
import type { JobEnvelope, ResultEnvelope } from "@m365-assess/contracts";
import { ALL_TENANTS } from "../../rbac/scope.js";
import type { RequestContext } from "../../server.js";
import {
  REMEDIATION_APPLY_PATH,
  createRemediationRoutes,
  type RemediationActionRecord,
  type RemediationPlanRecord,
  type RemediationPlanStore,
  type RemediationQueue,
} from "../../routes/remediation.js";
import { withRemediationApplyIngestion } from "../../adapters/automation.js";
import type { RunWorkerFn } from "../../jobs/queue.js";
import { loadAllFrameworkCatalogs } from "../frameworks/catalog.js";
import {
  REMEDIATION_APPLY_RESULTS_FILE,
  remediationStepsFromApplyOutput,
  withEvidenceCapture,
  type EvidenceCaptureStore,
} from "./capture.js";
import { createMemoryEvidenceBlobStore } from "./storage.js";

const TENANT = "11111111-1111-1111-1111-111111111111";
const CHECK = "ENTRA-SECDEFAULT-001.1";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function memoryStore(): EvidenceCaptureStore & { items: EvidenceArtifactRecord[] } {
  const items: EvidenceArtifactRecord[] = [];
  return {
    items,
    async createArtifact(input) {
      const rec: EvidenceArtifactRecord = {
        id: `art-${items.length + 1}`,
        tenantId: input.tenantId,
        filename: input.filename,
        title: input.title,
        description: input.description,
        sha256: input.sha256,
        mediaType: input.mediaType,
        sizeBytes: input.sizeBytes,
        source: input.source as EvidenceSource,
        sourceRef: input.sourceRef,
        collectedAt: input.collectedAt ?? "",
        collectedBy: input.collectedBy,
        storageRef: input.storageRef,
        links: input.links.map((l) => ({
          artifactId: `art-${items.length + 1}`,
          frameworkId: l.frameworkId,
          controlId: l.controlId,
          checkId: l.checkId ?? null,
          findingId: l.findingId ?? null,
        })),
      };
      items.push(rec);
      return rec;
    },
    async findArtifactByHashAndSource(tenantId, sha256, source, sourceRef) {
      return items.find((a) => a.tenantId === tenantId && a.sha256 === sha256 && a.source === source && a.sourceRef === sourceRef);
    },
    async addLinks(_tenantId, artifactId) {
      return items.find((a) => a.id === artifactId);
    },
  };
}

class PlanStore implements RemediationPlanStore {
  async getRemediationPlan(planId: string): Promise<RemediationPlanRecord | undefined> {
    return {
      id: planId,
      tenantId: TENANT,
      runId: "run-1",
      findingIds: ["f1"],
      mode: "automated",
      createdAt: "2026-01-01T00:00:00.000Z",
      createdBy: "user-1",
    };
  }
  async listRemediationActions(planId: string): Promise<readonly RemediationActionRecord[]> {
    return [
      {
        id: "act-1",
        planId,
        check: CHECK,
        command: "Set-EntraSecurityDefaultsState",
        target: null,
        state: "planned",
        before: null,
        after: null,
        appliedAt: null,
        appliedBy: null,
        result: { mode: "automated" },
        error: null,
        correlationId: "corr-1",
      },
    ];
  }
  async listRemediationActionsForTenant(): Promise<readonly RemediationActionRecord[]> {
    return [];
  }
}

/** Enqueues through the real apply route and returns the envelope it built. */
async function realApplyEnvelope(dryRun: boolean): Promise<JobEnvelope> {
  const enqueued: JobEnvelope[] = [];
  const queue: RemediationQueue = {
    async enqueue(envelope) {
      enqueued.push(envelope);
      return envelope.jobId;
    },
  };
  let seq = 0;
  const route = createRemediationRoutes({
    store: new PlanStore(),
    queue,
    resolveCaller: () => ({ roles: ["admin"], tenantScope: ALL_TENANTS }),
    authorize: () => undefined,
    idGenerator: () => `job-${(seq += 1)}-0000-0000`,
    now: () => "2026-12-17T10:00:00.000Z",
  }).find((r) => r.method === "POST" && r.path === REMEDIATION_APPLY_PATH);
  if (!route) throw new Error("apply route not found");
  const ctx: RequestContext & { body?: unknown } = {
    correlationId: "corr-1",
    method: "POST",
    path: REMEDIATION_APPLY_PATH,
    query: new URLSearchParams(),
    headers: { "idempotency-key": `key-${dryRun}` },
    params: { planId: "plan-1" },
    body: { dryRun, continueOnFailure: true, reason: "ticket" },
  };
  await route.handler(ctx);
  expect(enqueued).toHaveLength(1);
  return enqueued[0]!;
}

function resultFor(envelope: JobEnvelope, status: ResultEnvelope["status"]): ResultEnvelope {
  return {
    schemaVersion: "v1",
    jobId: envelope.jobId,
    jobType: envelope.jobType,
    tenantId: envelope.tenantId,
    runId: envelope.runId,
    requestId: envelope.requestId,
    correlationId: envelope.correlationId,
    status,
    startedAt: "2026-12-17T10:00:01.000Z",
    finishedAt: "2026-12-17T10:00:05.000Z",
    exitCode: status === "succeeded" ? 0 : 1,
    artifactRefs: [REMEDIATION_APPLY_RESULTS_FILE],
  };
}

/** A fake apply worker that writes the file apply-remediation.ps1 writes. */
function fakeApplyWorker(root: string, results: unknown[], status: ResultEnvelope["status"] = "succeeded"): RunWorkerFn {
  return async (envelope) => {
    const folder = path.join(root, envelope.payload.outputRef);
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, REMEDIATION_APPLY_RESULTS_FILE),
      JSON.stringify({ PlanId: "plan-1", TenantId: envelope.tenantId, Results: results, Summary: {} }),
    );
    return resultFor(envelope, status);
  };
}

function composed(worker: RunWorkerFn, root: string, store: EvidenceCaptureStore) {
  const updates: Array<{ id: string; update: unknown }> = [];
  const errors: unknown[] = [];
  const run = withEvidenceCapture(
    withRemediationApplyIngestion(worker, {
      remediation: {
        async updateRemediationAction(id: string, update: unknown) {
          updates.push({ id, update });
          return undefined;
        },
      } as never,
      storageRoot: root,
    }),
    {
      listRunFindings: async () => [],
      catalogs: () => loadAllFrameworkCatalogs(),
      store,
      blobs: createMemoryEvidenceBlobStore(),
      storageRoot: root,
      onError: (err) => errors.push(err),
    },
  );
  return { run, updates, errors };
}

const APPLIED_ROW = {
  actionId: "act-1",
  checkId: CHECK,
  state: "applied",
  command: "Set-EntraSecurityDefaultsState",
  before: { isEnabled: false },
  after: { isEnabled: true },
  intendedChange: { isEnabled: true },
  appliedAt: "2026-12-17T10:00:04.000Z",
  actor: "user-1",
  error: null,
};

describe("withEvidenceCapture on remediation apply jobs (PLAN-B-01)", () => {
  it("the apply route's envelope carries operation=apply, not action/mode/kind", async () => {
    const envelope = await realApplyEnvelope(false);
    const payload = envelope.payload as Record<string, unknown>;
    expect(envelope.jobType).toBe("remediation");
    expect(payload["operation"]).toBe("apply");
    expect(payload["action"]).toBeUndefined();
    expect(payload["mode"]).toBeUndefined();
    expect(payload["kind"]).toBeUndefined();
  });

  it("a live apply produces remediation-before and remediation-after artifacts", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "t1003-capture-"));
    dirs.push(root);
    const envelope = await realApplyEnvelope(false);
    const store = memoryStore();
    const { run, updates, errors } = composed(fakeApplyWorker(root, [APPLIED_ROW]), root, store);

    const result = await run(envelope, new AbortController().signal);

    expect(result.error).toBeUndefined();
    expect(result.status).toBe("succeeded");
    expect(errors).toEqual([]);
    expect(updates.map((u) => u.id)).toEqual(["act-1"]);
    const sources = store.items.map((a) => a.source).sort();
    expect(sources).toEqual(["remediation-after", "remediation-before"]);
    for (const artifact of store.items) {
      expect(artifact.sourceRef).toBe(`plan-1:${envelope.jobId}`);
      expect(artifact.links.length).toBeGreaterThan(0);
      expect(artifact.links[0]!.checkId).toBe("ENTRA-SECDEFAULT-001");
    }
  });

  it("captures the applied actions of a partially failed apply, and none of the failed ones", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "t1003-capture-"));
    dirs.push(root);
    const envelope = await realApplyEnvelope(false);
    const store = memoryStore();
    const failedRow = { ...APPLIED_ROW, actionId: "act-2", checkId: "ENTRA-ADMIN-001.1", state: "failed", after: null, error: "boom" };
    const { run } = composed(fakeApplyWorker(root, [APPLIED_ROW, failedRow], "failed"), root, store);

    const result = await run(envelope, new AbortController().signal);

    expect(result.status).toBe("failed");
    expect(store.items).toHaveLength(2);
    expect(store.items.every((a) => a.links.every((l) => l.checkId === "ENTRA-SECDEFAULT-001"))).toBe(true);
  });

  it("a dry-run apply captures nothing", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "t1003-capture-"));
    dirs.push(root);
    const envelope = await realApplyEnvelope(true);
    const store = memoryStore();
    const { run } = composed(fakeApplyWorker(root, [{ ...APPLIED_ROW, state: "dryrun", dryRun: true }]), root, store);

    await run(envelope, new AbortController().signal);

    expect(store.items).toHaveLength(0);
  });

  it("a worker that wrote no results file captures nothing and reports no error", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "t1003-capture-"));
    dirs.push(root);
    const envelope = await realApplyEnvelope(false);
    const store = memoryStore();
    const { run, errors } = composed(async (e) => resultFor(e, "failed"), root, store);

    const result = await run(envelope, new AbortController().signal);

    expect(result.status).toBe("failed");
    expect(store.items).toHaveLength(0);
    expect(errors).toEqual([]);
  });
});

describe("remediationStepsFromApplyOutput", () => {
  it("maps applied rows and drops failed, skipped, dry-run and malformed rows", () => {
    const steps = remediationStepsFromApplyOutput({
      Results: [
        APPLIED_ROW,
        { ...APPLIED_ROW, state: "failed" },
        { ...APPLIED_ROW, state: "skipped" },
        { ...APPLIED_ROW, state: "dryrun", dryRun: true },
        { ...APPLIED_ROW, checkId: undefined },
        null,
      ],
    });
    expect(steps).toEqual([
      {
        checkId: CHECK,
        target: "act-1",
        status: "applied",
        desired: { isEnabled: true },
        before: { isEnabled: false },
        after: { isEnabled: true },
        message: "Set-EntraSecurityDefaultsState",
      },
    ]);
  });

  it("returns nothing for output without Results", () => {
    expect(remediationStepsFromApplyOutput(undefined)).toEqual([]);
    expect(remediationStepsFromApplyOutput({ data: { steps: [APPLIED_ROW] } })).toEqual([]);
  });
});
