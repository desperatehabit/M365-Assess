// Generic framework control decisions store (migration 0140_framework_control_decisions.sql).
//
// Persists operator attestations and decisions per (tenantId, frameworkId, controlId)
// for CIS Controls v8 and all other shipped compliance frameworks, appending an
// audit_events row with before/after JSON on every change.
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

export interface FrameworkControlDecisionRow {
  tenantId: string;
  frameworkId: string;
  controlId: string;
  decision: string;
  justification: string;
  evidence: string[];
  owner: string | null;
  reviewDate: string | null;
  inheritedProvider?: string | null;
  crmReference?: string | null;
  metadata: Record<string, unknown>;
  updatedBy: string;
  updatedAt: string;
}

export type FrameworkControlDecisionUpsert = Omit<FrameworkControlDecisionRow, "updatedAt"> & {
  updatedAt?: string;
};

export interface FrameworkDecisionsRepository {
  readonly schemaVersion: number;
  close(): void;
  listDecisions(tenantId: string, frameworkId?: string): Promise<FrameworkControlDecisionRow[]>;
  getDecision(tenantId: string, frameworkId: string, controlId: string): Promise<FrameworkControlDecisionRow | undefined>;
  upsertDecision(input: FrameworkControlDecisionUpsert): Promise<FrameworkControlDecisionRow>;
  deleteDecision(tenantId: string, frameworkId: string, controlId: string, actor: string): Promise<boolean>;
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

function parseMetadata(value: unknown): Record<string, unknown> {
  if (typeof value !== "string" || value === "") return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function nullable(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

export class SqliteFrameworkDecisionsRepository implements FrameworkDecisionsRepository {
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

  private mapRow(row: Row): FrameworkControlDecisionRow {
    return {
      tenantId: String(row["tenantId"]),
      frameworkId: String(row["frameworkId"]),
      controlId: String(row["controlId"]),
      decision: String(row["decision"]),
      justification: String(row["justification"] ?? ""),
      evidence: parseEvidence(row["evidence"]),
      owner: nullable(row["owner"]),
      reviewDate: nullable(row["reviewDate"]),
      inheritedProvider: nullable(row["inheritedProvider"]),
      crmReference: nullable(row["crmReference"]),
      metadata: parseMetadata(row["metadata"]),
      updatedBy: String(row["updatedBy"]),
      updatedAt: String(row["updatedAt"]),
    };
  }

  private readOne(tenantId: string, frameworkId: string, controlId: string): FrameworkControlDecisionRow | undefined {
    const row = this.db
      .prepare(
        "SELECT * FROM framework_control_decisions WHERE tenantId = ? AND frameworkId = ? AND controlId = ?",
      )
      .get(tenantId, frameworkId, controlId) as Row | undefined;
    return row ? this.mapRow(row) : undefined;
  }

  private writeAudit(
    action: string,
    tenantId: string,
    actor: string,
    targetId: string,
    before: unknown,
    after: unknown,
    timestamp: string,
  ): void {
    this.db
      .prepare(
        `INSERT INTO audit_events
           (id, timestamp, actorUserId, actorType, tenantId, action, targetType, targetId, before, after, result, error, source, correlationId, createdAt)
         VALUES (?, ?, ?, 'user', ?, ?, 'framework_control_decision', ?, ?, ?, 'success', NULL, 'request', NULL, ?)`,
      )
      .run(
        randomUUID(),
        timestamp,
        actor,
        tenantId,
        action,
        targetId,
        before === undefined || before === null ? null : JSON.stringify(before),
        after === undefined || after === null ? null : JSON.stringify(after),
        timestamp,
      );
  }

  async listDecisions(tenantId: string, frameworkId?: string): Promise<FrameworkControlDecisionRow[]> {
    const rows = frameworkId
      ? (this.db
          .prepare(
            "SELECT * FROM framework_control_decisions WHERE tenantId = ? AND frameworkId = ? ORDER BY controlId",
          )
          .all(tenantId, frameworkId) as Row[])
      : (this.db
          .prepare(
            "SELECT * FROM framework_control_decisions WHERE tenantId = ? ORDER BY frameworkId, controlId",
          )
          .all(tenantId) as Row[]);
    return rows.map((row) => this.mapRow(row));
  }

  async getDecision(
    tenantId: string,
    frameworkId: string,
    controlId: string,
  ): Promise<FrameworkControlDecisionRow | undefined> {
    return this.readOne(tenantId, frameworkId, controlId);
  }

  async upsertDecision(input: FrameworkControlDecisionUpsert): Promise<FrameworkControlDecisionRow> {
    const updatedAt = input.updatedAt ?? nowIso();
    const write = this.db.transaction(() => {
      const before = this.readOne(input.tenantId, input.frameworkId, input.controlId);
      this.db
        .prepare(
          `INSERT INTO framework_control_decisions
             (tenantId, frameworkId, controlId, decision, justification, evidence, owner, reviewDate, inheritedProvider, crmReference, metadata, updatedBy, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(tenantId, frameworkId, controlId) DO UPDATE SET
             decision = excluded.decision,
             justification = excluded.justification,
             evidence = excluded.evidence,
             owner = excluded.owner,
             reviewDate = excluded.reviewDate,
             inheritedProvider = excluded.inheritedProvider,
             crmReference = excluded.crmReference,
             metadata = excluded.metadata,
             updatedBy = excluded.updatedBy,
             updatedAt = excluded.updatedAt`,
        )
        .run(
          input.tenantId,
          input.frameworkId,
          input.controlId,
          input.decision,
          input.justification,
          JSON.stringify(input.evidence),
          input.owner,
          input.reviewDate,
          input.inheritedProvider ?? null,
          input.crmReference ?? null,
          JSON.stringify(input.metadata ?? {}),
          input.updatedBy,
          updatedAt,
        );
      const after = this.readOne(input.tenantId, input.frameworkId, input.controlId)!;
      this.writeAudit(
        "framework.decision.update",
        input.tenantId,
        input.updatedBy,
        `${input.frameworkId}/${input.controlId}`,
        before,
        after,
        updatedAt,
      );
      return after;
    });
    return write();
  }

  async deleteDecision(
    tenantId: string,
    frameworkId: string,
    controlId: string,
    actor: string,
  ): Promise<boolean> {
    const write = this.db.transaction(() => {
      const before = this.readOne(tenantId, frameworkId, controlId);
      if (!before) return false;
      this.db
        .prepare(
          "DELETE FROM framework_control_decisions WHERE tenantId = ? AND frameworkId = ? AND controlId = ?",
        )
        .run(tenantId, frameworkId, controlId);
      this.writeAudit(
        "framework.decision.clear",
        tenantId,
        actor,
        `${frameworkId}/${controlId}`,
        before,
        null,
        nowIso(),
      );
      return true;
    });
    return write();
  }
}

export async function openSqliteFrameworkDecisionsRepository(
  options: OpenSqliteRepositoryOptions,
): Promise<SqliteFrameworkDecisionsRepository> {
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
    return new SqliteFrameworkDecisionsRepository(db, applied);
  } catch (error) {
    db.close();
    throw error;
  }
}
