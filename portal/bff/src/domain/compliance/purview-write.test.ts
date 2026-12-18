// T-0999 — Purview write job shape and the pending-first submit flow.
import { describe, expect, it } from "vitest";
import { parseJobEnvelope, type JobEnvelope } from "@m365-assess/contracts";
import type { CompliancePolicyChange, PurviewComplianceRepository } from "../../repository/purview-compliance.js";
import {
  applyTemplateVariables,
  buildPurviewWriteEnvelope,
  isPurviewWriteJob,
  submitPurviewChange,
  type PurviewChangeRequest,
} from "./purview-write.js";

const IDS = {
  jobId: "job-1",
  requestId: "req-1",
  changeId: "change-1",
  planId: "plan-1",
  correlationId: "corr-1",
  createdAt: "2026-12-17T00:00:00.000Z",
};

function request(overrides: Partial<PurviewChangeRequest> = {}): PurviewChangeRequest {
  return {
    tenantId: "tenant-a",
    area: "retention",
    action: "edit",
    policyId: "policy-7",
    policyName: "Keep 7y",
    before: { name: "Keep 7y", enabled: true },
    after: { name: "Keep 7y", enabled: false },
    dryRun: true,
    actor: "user-1",
    ...overrides,
  };
}

class FakeRepo {
  readonly rows: CompliancePolicyChange[] = [];
  readonly events: string[] = [];

  async recordPolicyChange(input: Parameters<PurviewComplianceRepository["recordPolicyChange"]>[0]) {
    this.events.push(`record:${input.status}`);
    const row: CompliancePolicyChange = {
      id: input.id ?? "generated",
      tenantId: input.tenantId,
      area: input.area,
      policyId: input.policyId,
      at: input.at ?? "",
      by: input.by,
      before: (input.before as Record<string, unknown> | null) ?? null,
      after: (input.after as Record<string, unknown> | null) ?? null,
      status: input.status ?? "pending",
      jobId: input.jobId ?? null,
      statusDetail: null,
      statusAt: null,
    };
    this.rows.push(row);
    return row;
  }

  async recordPolicyChangeOutcome(tenantId: string, id: string, outcome: { status: "applied" | "failed" | "dry_run"; detail?: string | null }) {
    this.events.push(`outcome:${outcome.status}`);
    const row = this.rows.find((item) => item.tenantId === tenantId && item.id === id);
    if (!row) return undefined;
    row.status = outcome.status;
    row.statusDetail = outcome.detail ?? null;
    return row;
  }
}

describe("buildPurviewWriteEnvelope", () => {
  it("carries the settings, before state, plan id and dry-run flag, and passes the envelope contract", () => {
    const envelope = buildPurviewWriteEnvelope(request({ settings: { enabled: false } }), IDS);
    expect(() => parseJobEnvelope(envelope)).not.toThrow();
    expect(envelope).toMatchObject({ jobId: "job-1", jobType: "remediation", runId: "plan-1", tenantId: "tenant-a" });
    expect(envelope.payload).toMatchObject({
      operation: "apply",
      writeKind: "purview",
      purpose: "operator",
      area: "retention",
      action: "edit",
      policyId: "policy-7",
      policyName: "Keep 7y",
      settings: { enabled: false },
      before: { name: "Keep 7y", enabled: true },
      dryRun: true,
      planId: "plan-1",
      changeId: "change-1",
      credentialRef: "tenants/tenant-a/operator-credential",
      contextRef: "remediation/tenant-a/job-1/job.json",
      outputRef: "remediation/tenant-a/job-1",
    });
    expect(isPurviewWriteJob(envelope)).toBe(true);
  });

  it("defaults the settings to the after state and omits an empty policy id", () => {
    const envelope = buildPurviewWriteEnvelope(request({ action: "create", policyId: "" }), IDS);
    const payload = envelope.payload as unknown as Record<string, unknown>;
    expect(payload["settings"]).toEqual({ name: "Keep 7y", enabled: false });
    expect(payload).not.toHaveProperty("policyId");
  });

  it("is not a Purview write job without the write kind", () => {
    const envelope = buildPurviewWriteEnvelope(request(), IDS);
    const other: JobEnvelope = { ...envelope, payload: { ...envelope.payload, writeKind: "x" } as JobEnvelope["payload"] };
    expect(isPurviewWriteJob(other)).toBe(false);
  });
});

describe("submitPurviewChange", () => {
  it("records the row pending with the job id before queueing", async () => {
    const repository = new FakeRepo();
    const queued: JobEnvelope[] = [];
    const row = await submitPurviewChange(
      {
        repository,
        queue: {
          enqueue: async (envelope) => {
            repository.events.push("enqueue");
            queued.push(envelope);
            return envelope.jobId;
          },
        },
      },
      request({ action: "create", policyId: "" }),
      IDS,
    );
    expect(repository.events).toEqual(["record:pending", "enqueue"]);
    expect(row).toMatchObject({ id: "change-1", status: "pending", jobId: "job-1", policyId: "Keep 7y" });
    expect(queued).toHaveLength(1);
  });

  it("marks the row failed and rethrows when the job cannot be queued", async () => {
    const repository = new FakeRepo();
    await expect(
      submitPurviewChange(
        {
          repository,
          queue: {
            enqueue: async () => {
              throw new Error("no operator credential");
            },
          },
        },
        request(),
        IDS,
      ),
    ).rejects.toThrow("no operator credential");
    expect(repository.rows[0]).toMatchObject({ status: "failed" });
    expect(repository.rows[0]!.statusDetail).toContain("no operator credential");
  });
});

describe("applyTemplateVariables", () => {
  it("replaces placeholders, keeping whole-value types and unknown keys", () => {
    expect(
      applyTemplateVariables(
        { name: "Block {{partner}} mail", days: "{{days}}", list: ["{{partner}}"], keep: "{{missing}}" },
        { partner: "partner.example", days: 30 },
      ),
    ).toEqual({ name: "Block partner.example mail", days: 30, list: ["partner.example"], keep: "{{missing}}" });
  });
});
