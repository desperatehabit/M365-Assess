// CIS worksheet adapters (T-0990): the decision store and the run source the
// routes read, over the SQLite repositories.
import { CIS_BENCHMARK, isCisDecision, type CisDecisionRecord, type CisRunRef } from "@m365-assess/contracts/cis";
import type { CisDecisionRecord as CisDecisionRow, CisWorksheetRepository, Finding, Run } from "@m365-assess/db";
import type { CisRunSource, CisStore } from "../routes/cis.js";

function toContract(row: CisDecisionRow): CisDecisionRecord | undefined {
  // A value this version does not know is left out instead of being shown as something else.
  if (!isCisDecision(row.decision)) return undefined;
  return {
    tenantId: row.tenantId,
    recommendationId: row.recommendationId,
    decision: row.decision,
    justification: row.justification,
    evidence: row.evidence,
    owner: row.owner,
    reviewDate: row.reviewDate,
    updatedBy: row.updatedBy,
    updatedAt: row.updatedAt,
  };
}

export function createCisStore(repo: CisWorksheetRepository, benchmark: string = CIS_BENCHMARK): CisStore {
  return {
    async listDecisions(tenantId) {
      return (await repo.listDecisions(tenantId, benchmark))
        .map(toContract)
        .filter((row): row is CisDecisionRecord => row !== undefined);
    },
    async upsertDecision(decision) {
      const row = await repo.upsertDecision({ ...decision, benchmark, evidence: [...decision.evidence] });
      return toContract(row) ?? decision;
    },
    deleteDecision: (tenantId, recommendationId, actor) => repo.deleteDecision(tenantId, benchmark, recommendationId, actor),
    async getBaselineRunId(tenantId) {
      return (await repo.getSettings(tenantId, benchmark))?.baselineRunId ?? null;
    },
    async setBaselineRunId(tenantId, runId, actor) {
      await repo.setBaselineRun(tenantId, benchmark, runId, actor);
    },
  };
}

export interface CisRunRepository {
  listRuns(tenantId: string): Promise<Run[]>;
  listRunsByParentId(parentRunId: string): Promise<Run[]>;
  listFindings(tenantId: string, runId: string): Promise<Finding[]>;
}

/**
 * The tenant's runs that hold results: finished (succeeded or partial), newest
 * first. A parent run only rolls up its per-tenant children, so it is left out.
 */
export function createCisRunSource(repo: CisRunRepository): CisRunSource {
  return {
    async listRuns(tenantId) {
      const finished = (await repo.listRuns(tenantId))
        .filter((run) => run.status === "succeeded" || run.status === "partial")
        .sort((a, b) => (b.finishedAt ?? "").localeCompare(a.finishedAt ?? ""));
      const refs: CisRunRef[] = [];
      for (const run of finished) {
        if ((await repo.listRunsByParentId(run.id)).length > 0) continue;
        refs.push({ id: run.id, finishedAt: run.finishedAt ?? null, sections: [...run.sections] });
      }
      return refs;
    },
    listFindings: (tenantId, runId) => repo.listFindings(tenantId, runId),
  };
}
