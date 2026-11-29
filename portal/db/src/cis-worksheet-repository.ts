// CIS worksheet store (migration 0138_cis_worksheet.sql, T-0990).
//
// Holds what a person decided for a CIS recommendation on one tenant (attested by
// hand, not implemented, accepted risk, not applicable) and the run the worksheet
// compares against. The automated result is not stored: the BFF reads it from the
// tenant's runs. Values are validated by the BFF; this layer stores them as given.
// Each write records an audit_events row with the value before and after, so a
// decision made for a customer is attributable.
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import { SchemaVersionError } from "./repository.js";
import {
  SCHEMA_VERSIONS_TABLE,
  loadMigrations,
  runMigrations,
  type OpenSqliteRepositoryOptions,
} from "./sqlite-repository.js";

type Row = Record<string, unknown>;

export interface CisDecisionRecord {
  tenantId: string;
  benchmark: string;
  recommendationId: string;
  decision: string;
  justification: string;
  evidence: string[];
  owner: string | null;
  reviewDate: string | null;
  updatedBy: string;
  updatedAt: string;
}

export type CisDecisionUpsert = Omit<CisDecisionRecord, "updatedAt"> & { updatedAt?: string };

export interface CisWorksheetSettingsRecord {
  tenantId: string;
  benchmark: string;
  baselineRunId: string | null;
  updatedBy: string;
  updatedAt: string;
}

export interface CisWorksheetRepository {
  readonly schemaVersion: number;
  close(): void;
  listDecisions(tenantId: string, benchmark: string): Promise<CisDecisionRecord[]>;
  getDecision(tenantId: string, benchmark: string, recommendationId: string): Promise<CisDecisionRecord | undefined>;
  upsertDecision(input: CisDecisionUpsert): Promise<CisDecisionRecord>;
  deleteDecision(tenantId: string, benchmark: string, recommendationId: string, actor: string): Promise<boolean>;
  getSettings(tenantId: string, benchmark: string): Promise<CisWorksheetSettingsRecord | undefined>;
  /** Sets the run the worksheet compares against; null goes back to the default. */
  setBaselineRun(
    tenantId: string,
    benchmark: string,
    baselineRunId: string | null,
    actor: string,
  ): Promise<CisWorksheetSettingsRecord>;
}

function nowIso(): string {
  return new Date().toISOString();
}

function parseEvidence(value: unknown): string[] {
  if (typeof value !== "string" || value === "") return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function nullable(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

export class SqliteCisWorksheetRepository implements CisWorksheetRepository {
  readonly schemaVersion: number;

  constructor(
    private readonly db: Database.Database,
    schemaVersion: number,
  ) {
    this.schemaVersion = schemaVersion;
  }

  close(): void {
    this.db.close();
  }

  private mapDecision(row: Row): CisDecisionRecord {
    return {
      tenantId: String(row["tenantId"]),
      benchmark: String(row["benchmark"]),
      recommendationId: String(row["recommendationId"]),
      decision: String(row["decision"]),
      justification: String(row["justification"] ?? ""),
      evidence: parseEvidence(row["evidence"]),
      owner: nullable(row["owner"]),
      reviewDate: nullable(row["reviewDate"]),
      updatedBy: String(row["updatedBy"]),
      updatedAt: String(row["updatedAt"]),
    };
  }

  private mapSettings(row: Row): CisWorksheetSettingsRecord {
    return {
      tenantId: String(row["tenantId"]),
      benchmark: String(row["benchmark"]),
      baselineRunId: nullable(row["baselineRunId"]),
      updatedBy: String(row["updatedBy"]),
      updatedAt: String(row["updatedAt"]),
    };
  }

  private readDecision(tenantId: string, benchmark: string, recommendationId: string): CisDecisionRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM cis_decisions WHERE tenantId = ? AND benchmark = ? AND recommendationId = ?")
      .get(tenantId, benchmark, recommendationId) as Row | undefined;
    return row ? this.mapDecision(row) : undefined;
  }

  private readSettings(tenantId: string, benchmark: string): CisWorksheetSettingsRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM cis_worksheet_settings WHERE tenantId = ? AND benchmark = ?")
      .get(tenantId, benchmark) as Row | undefined;
    return row ? this.mapSettings(row) : undefined;
  }

  private writeAudit(
    action: string,
    tenantId: string,
    actor: string,
    targetType: string,
    targetId: string,
    before: unknown,
    after: unknown,
    timestamp: string,
  ): void {
    this.db
      .prepare(
        `INSERT INTO audit_events
           (id, timestamp, actorUserId, actorType, tenantId, action, targetType, targetId, before, after, result, error, source, correlationId, createdAt)
         VALUES (?, ?, ?, 'user', ?, ?, ?, ?, ?, ?, 'success', NULL, 'request', NULL, ?)`,
      )
      .run(
        randomUUID(),
        timestamp,
        actor,
        tenantId,
        action,
        targetType,
        targetId,
        before === undefined || before === null ? null : JSON.stringify(before),
        after === undefined || after === null ? null : JSON.stringify(after),
        timestamp,
      );
  }

  async listDecisions(tenantId: string, benchmark: string): Promise<CisDecisionRecord[]> {
    const rows = this.db
      .prepare("SELECT * FROM cis_decisions WHERE tenantId = ? AND benchmark = ? ORDER BY recommendationId")
      .all(tenantId, benchmark) as Row[];
    return rows.map((row) => this.mapDecision(row));
  }

  async getDecision(
    tenantId: string,
    benchmark: string,
    recommendationId: string,
  ): Promise<CisDecisionRecord | undefined> {
    return this.readDecision(tenantId, benchmark, recommendationId);
  }

  async upsertDecision(input: CisDecisionUpsert): Promise<CisDecisionRecord> {
    const updatedAt = input.updatedAt ?? nowIso();
    const write = this.db.transaction(() => {
      const before = this.readDecision(input.tenantId, input.benchmark, input.recommendationId);
      this.db
        .prepare(
          `INSERT INTO cis_decisions
             (tenantId, benchmark, recommendationId, decision, justification, evidence, owner, reviewDate, updatedBy, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(tenantId, benchmark, recommendationId) DO UPDATE SET
             decision = excluded.decision,
             justification = excluded.justification,
             evidence = excluded.evidence,
             owner = excluded.owner,
             reviewDate = excluded.reviewDate,
             updatedBy = excluded.updatedBy,
             updatedAt = excluded.updatedAt`,
        )
        .run(
          input.tenantId,
          input.benchmark,
          input.recommendationId,
          input.decision,
          input.justification,
          JSON.stringify(input.evidence),
          input.owner,
          input.reviewDate,
          input.updatedBy,
          updatedAt,
        );
      const after = this.readDecision(input.tenantId, input.benchmark, input.recommendationId)!;
      this.writeAudit(
        "cis.decision.update",
        input.tenantId,
        input.updatedBy,
        "cis_decision",
        `${input.benchmark}/${input.recommendationId}`,
        before,
        after,
        updatedAt,
      );
      return after;
    });
    return write();
  }

  async deleteDecision(tenantId: string, benchmark: string, recommendationId: string, actor: string): Promise<boolean> {
    const write = this.db.transaction(() => {
      const before = this.readDecision(tenantId, benchmark, recommendationId);
      if (before === undefined) return false;
      this.db
        .prepare("DELETE FROM cis_decisions WHERE tenantId = ? AND benchmark = ? AND recommendationId = ?")
        .run(tenantId, benchmark, recommendationId);
      this.writeAudit(
        "cis.decision.clear",
        tenantId,
        actor,
        "cis_decision",
        `${benchmark}/${recommendationId}`,
        before,
        null,
        nowIso(),
      );
      return true;
    });
    return write();
  }

  async getSettings(tenantId: string, benchmark: string): Promise<CisWorksheetSettingsRecord | undefined> {
    return this.readSettings(tenantId, benchmark);
  }

  async setBaselineRun(
    tenantId: string,
    benchmark: string,
    baselineRunId: string | null,
    actor: string,
  ): Promise<CisWorksheetSettingsRecord> {
    const updatedAt = nowIso();
    const write = this.db.transaction(() => {
      const before = this.readSettings(tenantId, benchmark);
      this.db
        .prepare(
          `INSERT INTO cis_worksheet_settings (tenantId, benchmark, baselineRunId, updatedBy, updatedAt)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(tenantId, benchmark) DO UPDATE SET
             baselineRunId = excluded.baselineRunId,
             updatedBy = excluded.updatedBy,
             updatedAt = excluded.updatedAt`,
        )
        .run(tenantId, benchmark, baselineRunId, actor, updatedAt);
      const after = this.readSettings(tenantId, benchmark)!;
      this.writeAudit(
        "cis.baseline.set",
        tenantId,
        actor,
        "cis_worksheet",
        benchmark,
        before ? { baselineRunId: before.baselineRunId } : null,
        { baselineRunId: after.baselineRunId },
        updatedAt,
      );
      return after;
    });
    return write();
  }
}

export async function openSqliteCisWorksheetRepository(
  options: OpenSqliteRepositoryOptions,
): Promise<SqliteCisWorksheetRepository> {
  const migrations = options.migrations ?? loadMigrations(options.migrationsDir);
  const target = migrations.reduce((max, migration) => Math.max(max, migration.version), 0);
  const db = new Database(options.filename);
  try {
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    db.exec(SCHEMA_VERSIONS_TABLE);
    const row = db.prepare("SELECT MAX(version) AS version FROM schema_versions").get() as
      | { version: number | null }
      | undefined;
    const existing = row?.version === null || row?.version === undefined ? 0 : Number(row.version);
    if (existing > target) {
      throw new SchemaVersionError(existing, target);
    }
    const applied = runMigrations(db, migrations);
    if (applied !== target) {
      throw new SchemaVersionError(applied, target);
    }
    return new SqliteCisWorksheetRepository(db, applied);
  } catch (error) {
    db.close();
    throw error;
  }
}
