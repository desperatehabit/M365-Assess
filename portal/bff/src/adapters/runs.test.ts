import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import path from "node:path";
import { SqliteRepository, loadMigrations, runMigrations } from "@m365-assess/db";
import type { JobEnvelope, ResultEnvelope } from "@m365-assess/contracts";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { buildRunEnvelope } from "../domain/runs/run-lifecycle.js";
import { JobQueue } from "../jobs/queue.js";
import type { RunRecord } from "../routes/runs-create.js";
import {
  createJobPersistence,
  createRunGroupResolver,
  createRunQueue,
  createRunStore,
  deriveRunProgress,
  parseAssessmentIssues,
  parseAssessmentSummary,
  RUN_OUTPUT_UNREADABLE,
  tenantBaselineRoot,
  validateRunOptions,
  withFindingsIngestion,
} from "./runs.js";
import { createCredentialRowStore, createTenantGroupStore, createTenantStore } from "./tenants.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function setup() {
  const db = new Database(":memory:");
  const version = runMigrations(db, loadMigrations());
  const repo = new SqliteRepository(db, version, "memory");
  for (const id of ["t-a", "t-b"]) {
    await repo.upsertTenant({ id, displayName: `Tenant ${id}`, defaultDomain: null, initialDomain: null, source: "direct", status: "active", excluded: false, lastRunAt: null, errorCount: 0 });
  }
  return { db, repo, store: createRunStore(repo, db) };
}

function run(id: string, tenantId: string, overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    id,
    tenantId,
    parentRunId: null,
    trigger: "manual",
    sections: ["Identity"],
    options: null,
    startedAt: null,
    finishedAt: null,
    status: "queued",
    artifactPath: `runs/${tenantId}/${id}`,
    summaryCounts: null,
    provenance: null,
    createdAt: "2026-09-26T00:00:00.000Z",
    updatedAt: "2026-09-26T00:00:00.000Z",
    ...overrides,
  };
}

function envelope(tenantId: string, runId: string): JobEnvelope {
  return buildRunEnvelope({
    tenantId,
    runId,
    jobId: `job-${runId}`,
    requestId: `req-${runId}`,
    correlationId: "corr",
    sections: ["Identity", "Email"],
    createdAt: "2026-09-26T00:00:00.000Z",
  });
}

describe("run store (T-0821)", () => {
  it("creates parent and child runs and reads them back", async () => {
    const { store } = await setup();
    await store.createRunWithChildren!(run("p-1", "t-a"), [run("c-1", "t-a", { parentRunId: "p-1" }), run("c-2", "t-b", { parentRunId: "p-1" })]);
    expect((await store.getRunById("c-2"))!.tenantId).toBe("t-b");
    expect((await store.listRunsByParentId!("p-1")).map((r) => r.id).sort()).toEqual(["c-1", "c-2"]);
  });

  it("lists runs for one tenant or all, with durations", async () => {
    const { store } = await setup();
    await store.createRun!(run("r-a", "t-a", { status: "succeeded", startedAt: "2026-09-26T00:00:00.000Z", finishedAt: "2026-09-26T00:01:30.000Z" }));
    await store.createRun!(run("r-b", "t-b"));
    expect((await store.listRuns("t-a")).map((r) => [r.id, r.durationMs])).toEqual([["r-a", 90_000]]);
    expect((await store.listRuns()).map((r) => r.id).sort()).toEqual(["r-a", "r-b"]);
  });

  it("updates a run by id alone", async () => {
    const { store } = await setup();
    await store.createRun!(run("r-1", "t-a"));
    expect(await store.updateRunById!("r-1", { status: "cancelled" })).toMatchObject({ status: "cancelled" });
    expect(await store.updateRunById!("missing", { status: "cancelled" })).toBeUndefined();
  });

  it("rolls a parent run up from its children as they change", async () => {
    const { store } = await setup();
    await store.createRunWithChildren!(run("p-1", "t-a"), [run("c-1", "t-a", { parentRunId: "p-1" }), run("c-2", "t-b", { parentRunId: "p-1" })]);
    await store.updateRun!("t-a", "c-1", { status: "running", startedAt: "2026-09-26T00:00:01.000Z" });
    expect(await store.getRunById("p-1")).toMatchObject({ status: "running", startedAt: "2026-09-26T00:00:01.000Z" });
    await store.updateRun!("t-a", "c-1", { status: "succeeded", finishedAt: "2026-09-26T00:00:09.000Z" });
    expect((await store.getRunById("p-1"))!.status).toBe("running");
    await store.updateRunById!("c-2", { status: "failed", finishedAt: "2026-09-26T00:00:12.000Z" });
    expect(await store.getRunById("p-1")).toMatchObject({ status: "partial", finishedAt: "2026-09-26T00:00:12.000Z" });
  });

  it("keeps one section row per run section as progress arrives", async () => {
    const { store } = await setup();
    await store.createRun!(run("r-1", "t-a"));
    const base = { runId: "r-1", tenantId: "t-a", section: "Identity", createdAt: "2026-09-26T00:00:00.000Z" };
    await store.recordRunSection!({ ...base, id: "s-1", status: "running", startedAt: "2026-09-26T00:00:01.000Z", finishedAt: null, updatedAt: "2026-09-26T00:00:01.000Z" });
    await store.recordRunSection!({ ...base, id: "s-2", status: "succeeded", startedAt: null, finishedAt: "2026-09-26T00:00:09.000Z", updatedAt: "2026-09-26T00:00:09.000Z" });
    expect(await store.listRunSections("t-a", "r-1")).toEqual([
      expect.objectContaining({ id: "s-1", status: "succeeded", startedAt: "2026-09-26T00:00:01.000Z", finishedAt: "2026-09-26T00:00:09.000Z" }),
    ]);
  });

  it("rejects unknown or non-boolean run options before anything is created", async () => {
    const { store } = await setup();

    await expect(
      store.createRun!(run("r-bad", "t-a", { options: { quantum: true } })),
    ).rejects.toMatchObject({ code: "run.unknown_option", status: 400 });
    expect(await store.getRunById("r-bad")).toBeUndefined();

    await expect(
      store.createRunWithChildren!(run("p-bad", "t-a"), [
        run("c-bad", "t-a", { parentRunId: "p-bad", options: { redact: "yes" } }),
      ]),
    ).rejects.toMatchObject({ code: "run.invalid_options", status: 400 });
    expect(await store.getRunById("p-bad")).toBeUndefined();
    expect(await store.getRunById("c-bad")).toBeUndefined();
  });

  it("accepts the template provenance options on a run (T-0922)", async () => {
    const { store } = await setup();
    const options = {
      templateId: "builtin-email-security",
      templateName: "Email security",
      templateChanged: true,
    };

    await store.createRun!(run("r-template", "t-a", { options }));

    expect(await store.getRunById("r-template")).toMatchObject({ options });
  });

  it("rejects an empty template id or a non-boolean templateChanged", async () => {
    const { store } = await setup();

    await expect(
      store.createRun!(run("r-empty-template", "t-a", { options: { templateId: "" } })),
    ).rejects.toMatchObject({ code: "run.invalid_options", status: 400 });

    await expect(
      store.createRun!(run("r-bad-changed", "t-a", { options: { templateChanged: "yes" } })),
    ).rejects.toMatchObject({ code: "run.invalid_options", status: 400 });
  });
});

describe("job persistence (T-0821)", () => {
  it("backs the job queue with the jobs table", async () => {
    const { repo, store } = await setup();
    await store.createRun!(run("r-1", "t-a"));
    const env = envelope("t-a", "r-1");
    const queue = new JobQueue({
      persistence: createJobPersistence(repo),
      runWorker: async (job): Promise<ResultEnvelope> => ({
        schemaVersion: "v1",
        jobId: job.jobId,
        jobType: job.jobType,
        tenantId: job.tenantId,
        runId: job.runId,
        requestId: job.requestId,
        correlationId: job.correlationId,
        status: "succeeded",
        startedAt: "2026-09-26T00:00:00.000Z",
        finishedAt: "2026-09-26T00:00:05.000Z",
        exitCode: 0,
        artifactRefs: [],
        summary: { total: 0, byStatus: {} },
        error: null,
      } as unknown as ResultEnvelope),
    });
    await queue.enqueue(env);
    await queue.drain();
    expect(await queue.getState(env.jobId)).toBe("succeeded");
    expect((await repo.getJob(env.jobId))!.state).toBe("done");
  });

  it("stores the all-tenants wildcard as a null tenant so system-timer jobs satisfy the tenant foreign key", async () => {
    const { repo } = await setup();
    const persistence = createJobPersistence(repo);
    await persistence.createJob({
      id: "job-system",
      type: "maintenance",
      tenantId: "all",
      payload: { outputRef: "schedules/system-cleanup/run-1" },
      state: "queued",
      attempts: 0,
      progress: null,
    });
    expect((await repo.getJob("job-system"))?.tenantId).toBeNull();
  });
});

describe("run group resolver (T-0821)", () => {
  it("resolves a static tenant group's members", async () => {
    const { repo } = await setup();
    const groups = createTenantGroupStore(repo);
    await groups.upsertGroup({ id: "g-1", name: "Pilot", kind: "static", filter: null, description: null } as never);
    await groups.addMember({ groupId: "g-1", tenantId: "t-b" } as never);
    expect(await createRunGroupResolver(groups).resolveGroupMembers("g-1")).toEqual(["t-b"]);
    await expect(createRunGroupResolver(groups).resolveGroupMembers("nope")).rejects.toMatchObject({ status: 404 });
  });
});

describe("run queue (T-0821)", () => {
  async function queueSetup() {
    const ctx = await setup();
    const root = mkdtempSync(path.join(tmpdir(), "m365-runs-"));
    dirs.push(root);
    const enqueued: JobEnvelope[] = [];
    const jobs = { enqueue: async (e: JobEnvelope) => (enqueued.push(e), e.jobId), cancel: async () => true } as unknown as JobQueue;
    const credentials = createCredentialRowStore(ctx.repo);
    const queue = createRunQueue({ queue: jobs, storageRoot: root, tenants: createTenantStore(ctx.repo), credentials, repo: ctx.repo });
    return { ...ctx, root, enqueued, credentials, queue };
  }

  it("writes the run context with the thumbprint credential, then enqueues", async () => {
    const { root, enqueued, credentials, queue, store } = await queueSetup();
    await credentials.upsertCredential({
      id: "cred-a",
      tenantId: "t-a",
      authMethod: "certificate-thumbprint",
      clientId: "app-1",
      secretRef: "thumbprint://ABC",
      thumbprint: "ABC",
      environment: "gcc",
      expiresOn: null,
      lastValidated: null,
      createdAt: "",
      updatedAt: "",
    });
    await store.createRun!(run("r-1", "t-a"));
    const env = envelope("t-a", "r-1");
    expect(await queue.enqueue(env)).toBe("job-r-1");
    expect(enqueued).toEqual([env]);

    const contextFile = path.join(root, "runs/t-a/r-1/context.json");
    expect(JSON.parse(readFileSync(contextFile, "utf8"))).toEqual({
      SchemaVersion: 1,
      Tenant: { TenantId: "t-a", DisplayName: "Tenant t-a", DefaultDomain: null, InitialDomain: null },
      Auth: { Method: "Certificate", ClientId: "app-1", CertificateThumbprint: "ABC", M365Environment: "gcc" },
      Scope: { Sections: ["Identity", "Email"] },
      Output: { OutputFolder: path.join(root, "runs/t-a/r-1") },
    });
    if (process.platform !== "win32") expect(statSync(contextFile).mode & 0o777).toBe(0o600);
  });

  it("names the operator app for the SharePoint admin read, and still signs in as the reader (T-0988)", async () => {
    const { root, credentials, queue, store } = await queueSetup();
    const base = {
      tenantId: "t-a",
      authMethod: "certificate-thumbprint",
      environment: "commercial",
      expiresOn: null,
      lastValidated: null,
      createdAt: "",
      updatedAt: "",
    };
    await credentials.upsertCredential({ ...base, id: "cred-a", clientId: "app-1", secretRef: "thumbprint://ABC", thumbprint: "ABC" });
    await credentials.upsertCredential({
      ...base,
      id: "cred-op",
      clientId: "operator-app",
      secretRef: "thumbprint://OPERATOR",
      thumbprint: "OPERATOR",
      purpose: "operator",
    });
    await store.createRun!(run("r-spo", "t-a"));
    await queue.enqueue(envelope("t-a", "r-spo"));

    const context = JSON.parse(readFileSync(path.join(root, "runs/t-a/r-spo/context.json"), "utf8"));
    expect(context.Auth).toMatchObject({ ClientId: "app-1", CertificateThumbprint: "ABC" });
    expect(context.SharePointAdmin).toEqual({ ClientId: "operator-app", CertificateThumbprint: "OPERATOR" });
  });

  it("carries every run option into the context and records it in provenance", async () => {
    const { root, credentials, queue, store } = await queueSetup();
    await credentials.upsertCredential({
      id: "cred-a",
      tenantId: "t-a",
      authMethod: "certificate-thumbprint",
      clientId: "app-1",
      secretRef: "thumbprint://ABC",
      thumbprint: "ABC",
      environment: "gcc",
      expiresOn: null,
      lastValidated: null,
      createdAt: "",
      updatedAt: "",
    });
    const options = { quickScan: false, skipPurview: true, redact: false, evidence: true };
    await store.createRun!(run("r-opt", "t-a", { options }));

    await queue.enqueue(envelope("t-a", "r-opt"));

    const context = JSON.parse(readFileSync(path.join(root, "runs/t-a/r-opt/context.json"), "utf8"));
    expect(context.Scope).toEqual({ Sections: ["Identity", "Email"], QuickScan: false });
    expect(context.Options).toEqual({
      QuickScan: false,
      SkipPurview: true,
      Redact: false,
      Evidence: true,
      AutoBaseline: false,
    });
    expect((await store.getRunById("r-opt"))!.provenance).toMatchObject({ assessmentOptions: options });
  });

  it("passes autoBaseline with a per-tenant BaselineRoot under the storage root", async () => {
    const { root, credentials, queue, store } = await queueSetup();
    await credentials.upsertCredential({
      id: "cred-a",
      tenantId: "t-a",
      authMethod: "certificate-thumbprint",
      clientId: "app-1",
      secretRef: "thumbprint://ABC",
      thumbprint: "ABC",
      environment: "gcc",
      expiresOn: null,
      lastValidated: null,
      createdAt: "",
      updatedAt: "",
    });
    await store.createRun!(run("r-base", "t-a", { options: { autoBaseline: true } }));

    await queue.enqueue(envelope("t-a", "r-base"));

    const context = JSON.parse(readFileSync(path.join(root, "runs/t-a/r-base/context.json"), "utf8"));
    expect(context.Options.AutoBaseline).toBe(true);
    // One folder per tenant, shared by every run, so the next run finds this snapshot.
    expect(context.Options.BaselineRoot).toBe(path.resolve(root, "baselines", "t-a"));
    expect(tenantBaselineRoot(root, "../evil")).toBe(path.resolve(root, "baselines", "___evil"));
  });

  it("accepts autoBaseline as a run option", () => {
    expect(validateRunOptions({ autoBaseline: true })).toEqual({ autoBaseline: true });
  });

  it("sets Scope.QuickScan for a quick scan run", async () => {
    const { root, credentials, queue, store } = await queueSetup();
    await credentials.upsertCredential({
      id: "cred-a",
      tenantId: "t-a",
      authMethod: "certificate-thumbprint",
      clientId: "app-1",
      secretRef: "thumbprint://ABC",
      thumbprint: "ABC",
      environment: "gcc",
      expiresOn: null,
      lastValidated: null,
      createdAt: "",
      updatedAt: "",
    });
    await store.createRun!(run("r-quick", "t-a", { options: { quickScan: true } }));

    await queue.enqueue(envelope("t-a", "r-quick"));

    const context = JSON.parse(readFileSync(path.join(root, "runs/t-a/r-quick/context.json"), "utf8"));
    expect(context.Scope.QuickScan).toBe(true);
    expect(context.Options.QuickScan).toBe(true);
  });

  it("keeps template provenance out of the worker context (T-0922)", async () => {
    const { root, credentials, queue, store } = await queueSetup();
    await credentials.upsertCredential({
      id: "cred-a",
      tenantId: "t-a",
      authMethod: "certificate-thumbprint",
      clientId: "app-1",
      secretRef: "thumbprint://ABC",
      thumbprint: "ABC",
      environment: "gcc",
      expiresOn: null,
      lastValidated: null,
      createdAt: "",
      updatedAt: "",
    });
    await store.createRun!(
      run("r-template", "t-a", {
        options: {
          templateId: "builtin-full-assessment",
          templateName: "Full assessment",
          templateChanged: false,
        },
      }),
    );

    await queue.enqueue(envelope("t-a", "r-template"));

    const context = JSON.parse(readFileSync(path.join(root, "runs/t-a/r-template/context.json"), "utf8"));
    expect(context.Scope).toEqual({ Sections: ["Identity", "Email"] });
    expect(context.Options).toBeUndefined();
    expect((await store.getRunById("r-template"))!.provenance).toMatchObject({
      assessmentOptions: {},
    });
  });

  it("fails the run instead of enqueueing when the tenant has no usable credential", async () => {
    const { enqueued, credentials, queue, store } = await queueSetup();
    await store.createRun!(run("r-none", "t-a"));
    await queue.enqueue(envelope("t-a", "r-none"));
    expect(await store.getRunById("r-none")).toMatchObject({ status: "failed", summaryCounts: { error: expect.stringContaining("no credential") } });

    await credentials.upsertCredential({
      id: "cred-b",
      tenantId: "t-b",
      authMethod: "client-secret",
      clientId: "app-2",
      secretRef: "secrets://t-b",
      thumbprint: null,
      environment: "commercial",
      expiresOn: null,
      lastValidated: null,
      createdAt: "",
      updatedAt: "",
    });
    await store.createRun!(run("r-secret", "t-b"));
    await queue.enqueue(envelope("t-b", "r-secret"));
    expect(await store.getRunById("r-secret")).toMatchObject({ status: "failed", summaryCounts: { error: expect.stringContaining("client-secret") } });
    expect(enqueued).toEqual([]);
  });
});

describe("findings ingestion (T-0833)", () => {
  // The export fixture Export-AssessmentBridgeJson's Pester test keeps in step.
  const FIXTURE = fileURLToPath(new URL("../../../db/src/fixtures/assessment-bridge.json", import.meta.url));

  function result(env: JobEnvelope, status: "succeeded" | "failed", artifactRefs: string[], error?: string): ResultEnvelope {
    return {
      schemaVersion: "v1",
      jobId: env.jobId,
      jobType: env.jobType,
      tenantId: env.tenantId,
      runId: env.runId,
      requestId: env.requestId,
      correlationId: env.correlationId,
      status,
      startedAt: "2026-09-27T00:00:00.000Z",
      finishedAt: "2026-09-27T00:05:00.000Z",
      exitCode: status === "succeeded" ? 0 : 1,
      artifactRefs,
      ...(error ? { error: { code: "worker.assessment_failed", message: error, retryable: false } } : {}),
    };
  }

  async function ingestSetup() {
    const ctx = await setup();
    const root = mkdtempSync(path.join(tmpdir(), "m365-findings-"));
    dirs.push(root);
    await ctx.store.createRun!(run("r-1", "t-a"));
    const env = envelope("t-a", "r-1");
    const outputFolder = path.join(root, env.payload.outputRef);
    return { ...ctx, root, env, outputFolder };
  }

  it("stores a succeeded run's findings and counts from its export", async () => {
    const { repo, root, env, outputFolder } = await ingestSetup();
    mkdirSync(path.join(outputFolder, "Assessment_20260927"), { recursive: true });
    copyFileSync(FIXTURE, path.join(outputFolder, "Assessment_20260927", "_Assessment_fixture.json"));
    const refs = ["Assessment_20260927/_Assessment-Log_fixture.txt", "Assessment_20260927/_Assessment_fixture.json"];
    const worker = withFindingsIngestion(async (e) => result(e, "succeeded", refs), { repo, storageRoot: root });

    expect(await worker(env, new AbortController().signal)).toMatchObject({ status: "succeeded" });
    const findings = await repo.listFindings("t-a", "r-1");
    expect(findings.map((f) => [f.checkId, f.status])).toEqual([
      ["CA-REPORTONLY-001.1", "Warning"],
      ["EXO-AUDIT-001.1", "Pass"],
      ["SPO-SHARING-001.1", "Fail"],
      ["ENTRA-GUEST-001.1", "Review"],
    ]);
    expect((await repo.getRun("t-a", "r-1"))!.summaryCounts).toEqual({ pass: 1, fail: 1, warning: 1, review: 1, info: 0, skipped: 0, unknown: 0, notApplicable: 0, notLicensed: 0, total: 4 });

    // Ingesting the same run again replaces rather than duplicates.
    await worker(env, new AbortController().signal);
    expect(await repo.listFindings("t-a", "r-1")).toHaveLength(4);
  });

  const ISSUE_LOG = [
    "================================================================================",
    "  M365 Assessment Issue Report",
    "  Tenant:    contoso.example",
    "================================================================================",
    "",
    "--- Issue 1 / 2 --------------------------------------------------",
    "Severity:    ERROR",
    "Section:     Email",
    "Collector:   Exchange Online",
    "Description: Failed to connect to Exchange Online",
    "Error:       AADSTS700016: application not found",
    "Action:      Grant admin consent and retry.",
    "------------------------------------------------------------------------",
    "",
    "--- Issue 2 / 2 --------------------------------------------------",
    "Severity:    WARNING",
    "Section:     Collaboration",
    "Collector:   SharePoint",
    "Description: Graph throttled a request",
    "Error:       429 Too Many Requests",
    "Action:      Retry later.",
    "------------------------------------------------------------------------",
    "",
    "================================================================================",
    "  Summary: 1 errors, 1 warnings, 0 info",
    "================================================================================",
  ].join("\n");

  const SUMMARY_CSV = [
    "# M365-Assess v1.0.0 -- generated 2026-09-27T00:00:00.0000000Z",
    '"Section","Collector","FileName","Status","Items","Duration","Error"',
    '"Identity","Entra","Get-TenantInfo.csv","Complete","12","00:10",""',
    '"Email","Exchange Online","Get-EmailSecurityReport.csv","Skipped","0","00:00","ExchangeOnline not connected"',
    '"Collaboration","SharePoint","Get-SharePointSecurityConfig.csv","Complete","8","00:05",""',
  ].join("\n");

  it("parses the issue log and summary CSV into issues, section statuses, and a partial run", async () => {
    const { repo, store, root, env, outputFolder } = await ingestSetup();
    const folder = path.join(outputFolder, "Assessment_20260927");
    mkdirSync(folder, { recursive: true });
    copyFileSync(FIXTURE, path.join(folder, "_Assessment_fixture.json"));
    writeFileSync(path.join(folder, "_Assessment-Issues.log"), ISSUE_LOG);
    writeFileSync(path.join(folder, "_Assessment-Summary.csv"), SUMMARY_CSV);
    const refs = [
      "Assessment_20260927/_Assessment_fixture.json",
      "Assessment_20260927/_Assessment-Issues.log",
      "Assessment_20260927/_Assessment-Summary.csv",
    ];
    const worker = withFindingsIngestion(async (e) => result(e, "succeeded", refs), { repo, storageRoot: root });

    expect(await worker(env, new AbortController().signal)).toMatchObject({ status: "succeeded" });

    const run = await repo.getRun("t-a", "r-1");
    expect(run).toMatchObject({ status: "partial", provenance: { partial: true } });

    const issues = await store.listRunIssues!("t-a", "r-1");
    expect(issues.map((issue) => [issue.level, issue.section, issue.message])).toEqual([
      ["ERROR", "Email", "Failed to connect to Exchange Online"],
      ["WARNING", "Collaboration", "Graph throttled a request"],
    ]);
    expect(issues[0]?.exception).toContain("AADSTS700016");

    const sections = await store.listRunSections("t-a", "r-1");
    expect(Object.fromEntries(sections.map((section) => [section.section, section.status]))).toEqual({
      Identity: "succeeded",
      Email: "skipped",
      Collaboration: "succeeded",
    });

    // The queue's terminal succeeded event arrives after ingestion and must not
    // downgrade the partial run.
    await store.updateRunById!("r-1", { status: "succeeded", finishedAt: "2026-09-27T00:06:00.000Z" });
    expect(await repo.getRun("t-a", "r-1")).toMatchObject({
      status: "partial",
      finishedAt: "2026-09-27T00:06:00.000Z",
    });
  });

  it("keeps live section timing but takes the summary's status at ingestion (T-0943)", async () => {
    const { repo, store, root, env, outputFolder } = await ingestSetup();
    // Live progress events already wrote these rows while the run was going.
    await store.recordRunSection!({
      id: "live-identity", runId: "r-1", tenantId: "t-a", section: "Identity", collector: null,
      status: "succeeded", startedAt: "2026-09-27T00:01:00.000Z", finishedAt: "2026-09-27T00:02:00.000Z",
      createdAt: "2026-09-27T00:01:00.000Z", updatedAt: "2026-09-27T00:02:00.000Z",
    });
    await store.recordRunSection!({
      id: "live-email", runId: "r-1", tenantId: "t-a", section: "Email", collector: null,
      status: "succeeded", startedAt: "2026-09-27T00:02:00.000Z", finishedAt: "2026-09-27T00:03:00.000Z",
      createdAt: "2026-09-27T00:02:00.000Z", updatedAt: "2026-09-27T00:03:00.000Z",
    });
    const folder = path.join(outputFolder, "Assessment_20260927");
    mkdirSync(folder, { recursive: true });
    copyFileSync(FIXTURE, path.join(folder, "_Assessment_fixture.json"));
    writeFileSync(
      path.join(folder, "_Assessment-Summary.csv"),
      [
        '"Section","Collector","FileName","Status","Items","Duration","Error"',
        '"Identity","Entra","Get-TenantInfo.csv","Complete","12","00:10",""',
        '"Email","Exchange Online","Get-EmailSecurityReport.csv","Complete","3","00:10",""',
        '"Email","DNS","Get-DnsSecurityConfig.csv","Skipped","0","00:00","no domains"',
        '"Collaboration","SharePoint","Get-SharePointSecurityConfig.csv","Complete","8","00:05",""',
      ].join("\n"),
    );
    const refs = ["Assessment_20260927/_Assessment_fixture.json", "Assessment_20260927/_Assessment-Summary.csv"];
    const worker = withFindingsIngestion(async (e) => result(e, "succeeded", refs), { repo, storageRoot: root });

    await worker(env, new AbortController().signal);

    const sections = await store.listRunSections("t-a", "r-1");
    expect(sections.map((s) => [s.section, s.status, s.startedAt])).toEqual([
      ["Identity", "succeeded", "2026-09-27T00:01:00.000Z"],
      ["Email", "partial", "2026-09-27T00:02:00.000Z"],
      ["Collaboration", "succeeded", null],
    ]);
  });

  it("does not mark a run partial when the skips come from the operator's own options", async () => {
    const { repo, root, env, outputFolder } = await ingestSetup();
    await repo.updateRun("t-a", "r-1", { options: { skipPurview: true } });
    const folder = path.join(outputFolder, "Assessment_20260927");
    mkdirSync(folder, { recursive: true });
    copyFileSync(FIXTURE, path.join(folder, "_Assessment_fixture.json"));
    writeFileSync(
      path.join(folder, "_Assessment-Summary.csv"),
      [
        '"Section","Collector","FileName","Status","Items","Duration","Error"',
        '"Identity","Entra","Get-TenantInfo.csv","Complete","12","00:10",""',
        '"Security","Purview DLP","Get-DlpPolicyReport.csv","Skipped","0","00:00","Purview not connected"',
      ].join("\n"),
    );
    const refs = ["Assessment_20260927/_Assessment_fixture.json", "Assessment_20260927/_Assessment-Summary.csv"];
    const worker = withFindingsIngestion(async (e) => result(e, "succeeded", refs), { repo, storageRoot: root });

    await worker(env, new AbortController().signal);

    const run = await repo.getRun("t-a", "r-1");
    expect(run).toMatchObject({ provenance: { partial: false } });
    expect(run!.status).not.toBe("partial");

    await repo.updateRun("t-a", "r-1", { status: "succeeded" });
    expect((await repo.getRun("t-a", "r-1"))!.status).toBe("succeeded");
  });

  it("parses issue blocks and summary rows without depending on the file names", () => {
    const issues = parseAssessmentIssues(ISSUE_LOG);
    expect(issues).toHaveLength(2);
    expect(issues[1]).toMatchObject({
      level: "WARNING",
      section: "Collaboration",
      message: "Graph throttled a request",
    });

    const sections = parseAssessmentSummary(SUMMARY_CSV);
    expect(sections).toEqual([
      { section: "Identity", status: "succeeded", error: null },
      { section: "Email", status: "skipped", error: "ExchangeOnline not connected" },
      { section: "Collaboration", status: "succeeded", error: null },
    ]);
  });

  it("fails a succeeded run whose export is missing or unreadable, with the reason", async () => {
    const { repo, root, env, outputFolder } = await ingestSetup();
    const missing = withFindingsIngestion(async (e) => result(e, "succeeded", ["Assessment_1/report.html"]), { repo, storageRoot: root });
    expect(await missing(env, new AbortController().signal)).toMatchObject({ status: "failed", error: { code: RUN_OUTPUT_UNREADABLE } });
    expect((await repo.getRun("t-a", "r-1"))!.summaryCounts).toEqual({ error: expect.stringContaining("no findings export") });

    mkdirSync(outputFolder, { recursive: true });
    writeFileSync(path.join(outputFolder, "_Assessment.json"), "{ not json");
    const broken = withFindingsIngestion(async (e) => result(e, "succeeded", ["_Assessment.json"]), { repo, storageRoot: root });
    expect(await broken(env, new AbortController().signal)).toMatchObject({ status: "failed" });
    expect((await repo.getRun("t-a", "r-1"))!.summaryCounts).toEqual({ error: expect.stringContaining("not valid JSON") });

    const escape = withFindingsIngestion(async (e) => result(e, "succeeded", ["../../_Assessment.json"]), { repo, storageRoot: root });
    expect(await escape(env, new AbortController().signal)).toMatchObject({ status: "failed" });
    expect(await repo.listFindings("t-a", "r-1")).toEqual([]);
  });

  it("keeps a failed worker's error on the run and passes other job types through", async () => {
    const { repo, root, env } = await ingestSetup();
    const failed = withFindingsIngestion(async (e) => result(e, "failed", [], "Graph sign-in failed"), { repo, storageRoot: root });
    expect(await failed(env, new AbortController().signal)).toMatchObject({ status: "failed" });
    expect((await repo.getRun("t-a", "r-1"))!.summaryCounts).toEqual({ error: "Graph sign-in failed" });

    const other = { ...env, jobType: "remediation" } as JobEnvelope;
    const passthrough = withFindingsIngestion(async (e) => result(e, "succeeded", []), { repo, storageRoot: root });
    expect(await passthrough(other, new AbortController().signal)).toMatchObject({ status: "succeeded" });
  });
});

describe("section and run completion status (T-0944)", () => {
  it("classifies a section with Complete and Skipped collectors as partial, not failed", () => {
    const csv = [
      '"Section","Collector","FileName","Status","Items","Duration","Error"',
      '"Collaboration","SharePoint","21-SPO.csv","Complete","8","00:05",""',
      '"Collaboration","Teams","21b-Teams.csv","Skipped","4","00:01","Teams checks need delegated auth"',
      '"Identity","Entra","03-MFA.csv","Complete","3","00:02",""',
      '"Identity","CA","04-CA.csv","Partial","2","00:02","Throttled"',
      '"Power BI","PowerBI","22-PowerBI.csv","Complete","1","00:01",""',
      '"Power BI","Fabric","22b-Fabric.csv","Failed","0","00:01","403 /admin/tenantsettings"',
    ].join("\n");
    expect(parseAssessmentSummary(csv).map((s) => [s.section, s.status])).toEqual([
      ["Collaboration", "partial"],
      ["Identity", "partial"],
      ["Power BI", "failed"],
    ]);
  });

  it("derives progress from persisted sections without painting a partial or failed run as full", () => {
    const rows = [
      { section: "Identity", status: "succeeded" },
      { section: "Collaboration", status: "partial" },
      { section: "Power BI", status: "failed" },
    ];
    const requested = ["Identity", "Collaboration", "Power BI", "Email"];
    expect(deriveRunProgress("partial", requested, rows)).toEqual({ completed: 1, total: 4, percent: 25 });
    expect(deriveRunProgress("failed", requested, rows)).toEqual({ completed: 1, total: 4, percent: 25 });
    expect(deriveRunProgress("running", requested, rows)).toEqual({ completed: 3, total: 4, percent: 75 });
    // The latest row for a section wins.
    expect(deriveRunProgress("partial", ["Identity"], [{ section: "Identity", status: "running" }, { section: "Identity", status: "succeeded" }]))
      .toEqual({ completed: 1, total: 1, percent: 100 });
    expect(deriveRunProgress("succeeded", requested, rows)).toBeNull();
    expect(deriveRunProgress("queued", requested, [])).toBeNull();
    expect(deriveRunProgress("failed", requested, [])).toBeNull();
  });

  it("lists a partial run with section-derived progress and its issue count", async () => {
    const { store } = await setup();
    await store.createRun!(run("r-p", "t-a", {
      status: "partial",
      sections: ["Identity", "Collaboration"],
      provenance: { partial: true, issues: [{ level: "ERROR", message: "403" }, { level: "WARNING", message: "skipped" }] },
    }));
    const base = { runId: "r-p", tenantId: "t-a", startedAt: null, finishedAt: "2026-09-26T00:01:00.000Z", createdAt: "2026-09-26T00:00:00.000Z", updatedAt: "2026-09-26T00:01:00.000Z" };
    await store.recordRunSection!({ ...base, id: "s-1", section: "Identity", status: "succeeded" });
    await store.recordRunSection!({ ...base, id: "s-2", section: "Collaboration", status: "partial" });

    const [listed] = await store.listRuns("t-a");
    expect(listed).toMatchObject({ progress: { completed: 1, total: 2, percent: 50 }, issueCount: 2 });
    expect(await store.getRunById("r-p")).toMatchObject({ progress: { completed: 1, total: 2, percent: 50 }, issueCount: 2 });
  });
});
