// Purview write jobs (EPIC-030, T-0999).
//
// Every Purview change route (DLP, sensitivity labels and their publishing policies,
// sensitive information types, retention policies, compliance-template deploy) submits
// its change through `submitPurviewChange`:
//
//   1. the CompliancePolicyChange history row is recorded first, `pending`, with the
//      job id, so a change is never shown as applied before a worker confirms it;
//   2. a `remediation` apply job is queued whose payload carries the area, the action,
//      the target, the desired settings, the before state, the plan id and the dry-run
//      flag (the Purview write queue routes it to set-purview-policy.ps1);
//   3. if queueing fails, the row records `failed` with the reason and the error is
//      rethrown to the caller.
//
// The job's outcome later moves the row to `applied`, `failed` or `dry_run`
// (withPurviewWriteIngestion in adapters/purview-writes.ts).
import type { JobEnvelope } from "@m365-assess/contracts";
import type {
  CompliancePolicyChange,
  PurviewArea,
  PurviewComplianceRepository,
} from "../../repository/purview-compliance.js";

/** Areas with a Purview write worker. Safe Links writes run through their own route. */
export const PURVIEW_WRITE_AREAS = ["dlp", "label", "sit", "retention"] as const;

export type PurviewWriteArea = (typeof PURVIEW_WRITE_AREAS)[number];

/** The worker entrypoint per area: one worker with a handler per area. */
export const PURVIEW_WRITE_ENTRYPOINTS: Readonly<Record<PurviewWriteArea, string>> = {
  dlp: "set-purview-policy.ps1",
  label: "set-purview-policy.ps1",
  sit: "set-purview-policy.ps1",
  retention: "set-purview-policy.ps1",
};

/** The file set-purview-policy.ps1 writes next to result.json. */
export const PURVIEW_WRITE_OUTPUT_FILE = "purview-write.json";

/** Marks a remediation apply job as a Purview write (payload.writeKind). */
export const PURVIEW_WRITE_KIND = "purview";

export const PURVIEW_WRITE_STATUS_PENDING = "pending" as const;

export function isPurviewWriteArea(value: unknown): value is PurviewWriteArea {
  return typeof value === "string" && (PURVIEW_WRITE_AREAS as readonly string[]).includes(value);
}

/** True for a remediation apply job built by buildPurviewWriteEnvelope. */
export function isPurviewWriteJob(envelope: JobEnvelope): boolean {
  const payload = envelope.payload as unknown as Record<string, unknown>;
  return (
    envelope.jobType === "remediation" &&
    payload["operation"] === "apply" &&
    payload["writeKind"] === PURVIEW_WRITE_KIND &&
    isPurviewWriteArea(payload["area"])
  );
}

export interface PurviewChangeRequest {
  readonly tenantId: string;
  readonly area: PurviewWriteArea;
  /** create | edit | enable | disable | delete | publish | deploy */
  readonly action: string;
  /** The target's id; empty for a create. */
  readonly policyId: string;
  readonly policyName: string;
  /** History before/after (what the change history and audit show). */
  readonly before: Record<string, unknown> | null;
  readonly after: Record<string, unknown> | null;
  /** The desired settings the worker applies; defaults to `after`. */
  readonly settings?: Record<string, unknown> | null;
  readonly dryRun: boolean;
  readonly actor: string;
  readonly idempotencyKey?: string;
  /** Extra payload fields for the worker (publishing policy, template id, ...). */
  readonly extra?: Record<string, unknown>;
}

export interface PurviewChangeIds {
  readonly jobId: string;
  readonly requestId: string;
  readonly changeId: string;
  readonly planId: string;
  readonly correlationId: string;
  readonly createdAt: string;
}

/**
 * The remediation apply envelope for one Purview change. The runId is the plan id: the
 * envelope contract needs a non-empty run id, and a change has no assessment run.
 */
export function buildPurviewWriteEnvelope(request: PurviewChangeRequest, ids: PurviewChangeIds): JobEnvelope {
  const { tenantId } = request;
  const payload = {
    contextRef: `remediation/${tenantId}/${ids.jobId}/job.json`,
    outputRef: `remediation/${tenantId}/${ids.jobId}`,
    credentialRef: `tenants/${tenantId}/operator-credential`,
    sectionRefs: [],
    artifactRefs: [],
    operation: "apply",
    writeKind: PURVIEW_WRITE_KIND,
    purpose: "operator",
    area: request.area,
    action: request.action,
    ...(request.policyId.length > 0 ? { policyId: request.policyId } : {}),
    policyName: request.policyName,
    settings: request.settings ?? request.after,
    before: request.before,
    dryRun: request.dryRun,
    planId: ids.planId,
    changeId: ids.changeId,
    actor: request.actor,
    ...(request.idempotencyKey !== undefined ? { idempotencyKey: request.idempotencyKey } : {}),
    ...(request.extra ?? {}),
  } as JobEnvelope["payload"];

  return {
    schemaVersion: "v1",
    jobId: ids.jobId,
    jobType: "remediation",
    tenantId,
    runId: ids.planId,
    requestId: ids.requestId,
    correlationId: ids.correlationId,
    createdAt: ids.createdAt,
    payload,
  };
}

export interface PurviewWriteSubmitDeps {
  readonly queue: { enqueue(envelope: JobEnvelope): Promise<string> };
  readonly repository: Pick<PurviewComplianceRepository, "recordPolicyChange" | "recordPolicyChangeOutcome">;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Records the pending history row, then queues the write job. A queueing failure marks
 * the row failed and is rethrown, so the caller reports it instead of a success.
 */
export async function submitPurviewChange(
  deps: PurviewWriteSubmitDeps,
  request: PurviewChangeRequest,
  ids: PurviewChangeIds,
): Promise<CompliancePolicyChange> {
  const historyArea: PurviewArea = request.area;
  const change = await deps.repository.recordPolicyChange({
    id: ids.changeId,
    tenantId: request.tenantId,
    area: historyArea,
    // A create has no id yet; its name is the identity the worker creates.
    policyId: request.policyId.length > 0 ? request.policyId : request.policyName,
    at: ids.createdAt,
    by: request.actor,
    before: request.before,
    after: request.after,
    status: PURVIEW_WRITE_STATUS_PENDING,
    jobId: ids.jobId,
  });
  try {
    await deps.queue.enqueue(buildPurviewWriteEnvelope(request, ids));
  } catch (error) {
    await deps.repository.recordPolicyChangeOutcome(request.tenantId, change.id, {
      status: "failed",
      detail: `the write job could not be queued: ${messageOf(error)}`,
    });
    throw error;
  }
  return change;
}

/**
 * Replaces `{{name}}` placeholders in a template payload with deploy variables. A string
 * that is exactly one placeholder takes the variable's value as-is (number, list, ...).
 */
export function applyTemplateVariables(value: unknown, variables: Record<string, unknown>): unknown {
  if (typeof value === "string") {
    const whole = /^\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}$/.exec(value);
    if (whole && Object.prototype.hasOwnProperty.call(variables, whole[1]!)) {
      return variables[whole[1]!];
    }
    return value.replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g, (match, key: string) =>
      Object.prototype.hasOwnProperty.call(variables, key) ? String(variables[key]) : match,
    );
  }
  if (Array.isArray(value)) {
    return value.map((item) => applyTemplateVariables(item, variables));
  }
  if (typeof value === "object" && value !== null) {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      result[key] = applyTemplateVariables(item, variables);
    }
    return result;
  }
  return value;
}
