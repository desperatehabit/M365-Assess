// Per-client framework enrolment store (migration 0141_tenant_framework_enrolments.sql).
//
// Tracks which compliance frameworks each client is actively enrolled in (and their
// optional target profile, such as IG1/IG2 or CMMC L2) for both the per-client hub
// and the cross-client Fleet Compliance matrix. Every write appends an audit_events row.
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

export interface FrameworkEnrolmentRow {
  tenantId: string;
  frameworkId: string;
  targetProfile: string | null;
  scopeNote: string;
  enrolledBy: string;
  enrolledAt: string;
  updatedBy: string;
  updatedAt: string;
}

export interface FrameworkEnrolmentUpsert {
  tenantId: string;
  frameworkId: string;
  targetProfile: string | null;
  scopeNote: string;
  actor: string;
  timestamp?: string;
}

export interface FrameworkEnrolmentsRepository {
  readonly schemaVersion: number;
  close(): void;
  listEnrolments(tenantId?: string): Promise<FrameworkEnrolmentRow[]>;
  getEnrolment(tenantId: string, frameworkId: string): Promise<FrameworkEnrolmentRow | undefined>;
  upsertEnrolment(input: FrameworkEnrolmentUpsert): Promise<FrameworkEnrolmentRow>;
  deleteEnrolment(tenantId: string, frameworkId: string, actor: string): Promise<boolean>;
}

function nowIso(): string {
  return new Date().toISOString();
}

function nullable(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

export class SqliteFrameworkEnrolmentsRepository implements FrameworkEnrolmentsRepository {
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

  private mapRow(row: Row): FrameworkEnrolmentRow {
    return {
      tenantId: String(row["tenantId"]),
      frameworkId: String(row["frameworkId"]),
      targetProfile: nullable(row["targetProfile"]),
      scopeNote: String(row["scopeNote"] ?? ""),
      enrolledBy: String(row["enrolledBy"]),
      enrolledAt: String(row["enrolledAt"]),
      updatedBy: String(row["updatedBy"]),
      updatedAt: String(row["updatedAt"]),
    };
  }

  private readOne(tenantId: string, frameworkId: string): FrameworkEnrolmentRow | undefined {
    const row = this.db
      .prepare("SELECT * FROM tenant_framework_enrolments WHERE tenantId = ? AND frameworkId = ?")
      .get(tenantId, frameworkId) as Row | undefined;
    return row ? this.mapRow(row) : undefined;
  }

  private writeAudit(
    action: string,
    tenantId: string,
    actor: string,
    frameworkId: string,
    before: unknown,
    after: unknown,
    timestamp: string,
  ): void {
    this.db
      .prepare(
        `INSERT INTO audit_events
           (id, timestamp, actorUserId, actorType, tenantId, action, targetType, targetId, before, after, result, error, source, correlationId, createdAt)
         VALUES (?, ?, ?, 'user', ?, ?, 'framework_enrolment', ?, ?, ?, 'success', NULL, 'request', NULL, ?)`,
      )
      .run(
        randomUUID(),
        timestamp,
        actor,
        tenantId,
        action,
        frameworkId,
        before === undefined || before === null ? null : JSON.stringify(before),
        after === undefined || after === null ? null : JSON.stringify(after),
        timestamp,
      );
  }

  async listEnrolments(tenantId?: string): Promise<FrameworkEnrolmentRow[]> {
    const rows = tenantId
      ? (this.db
          .prepare("SELECT * FROM tenant_framework_enrolments WHERE tenantId = ? ORDER BY frameworkId")
          .all(tenantId) as Row[])
      : (this.db
          .prepare("SELECT * FROM tenant_framework_enrolments ORDER BY tenantId, frameworkId")
          .all() as Row[]);
    return rows.map((row) => this.mapRow(row));
  }

  async getEnrolment(tenantId: string, frameworkId: string): Promise<FrameworkEnrolmentRow | undefined> {
    return this.readOne(tenantId, frameworkId);
  }

  async upsertEnrolment(input: FrameworkEnrolmentUpsert): Promise<FrameworkEnrolmentRow> {
    const timestamp = input.timestamp ?? nowIso();
    const write = this.db.transaction(() => {
      const before = this.readOne(input.tenantId, input.frameworkId);
      this.db
        .prepare(
          `INSERT INTO tenant_framework_enrolments
             (tenantId, frameworkId, targetProfile, scopeNote, enrolledBy, enrolledAt, updatedBy, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(tenantId, frameworkId) DO UPDATE SET
             targetProfile = excluded.targetProfile,
             scopeNote = excluded.scopeNote,
             updatedBy = excluded.updatedBy,
             updatedAt = excluded.updatedAt`,
        )
        .run(
          input.tenantId,
          input.frameworkId,
          input.targetProfile,
          input.scopeNote,
          before?.enrolledBy ?? input.actor,
          before?.enrolledAt ?? timestamp,
          input.actor,
          timestamp,
        );
      const after = this.readOne(input.tenantId, input.frameworkId)!;
      this.writeAudit("framework.enrolment.upsert", input.tenantId, input.actor, input.frameworkId, before, after, timestamp);
      return after;
    });
    return write();
  }

  async deleteEnrolment(tenantId: string, frameworkId: string, actor: string): Promise<boolean> {
    const write = this.db.transaction(() => {
      const before = this.readOne(tenantId, frameworkId);
      if (!before) return false;
      this.db
        .prepare("DELETE FROM tenant_framework_enrolments WHERE tenantId = ? AND frameworkId = ?")
        .run(tenantId, frameworkId);
      this.writeAudit("framework.enrolment.delete", tenantId, actor, frameworkId, before, null, nowIso());
      return true;
    });
    return write();
  }
}

export async function openSqliteFrameworkEnrolmentsRepository(
  options: OpenSqliteRepositoryOptions,
): Promise<SqliteFrameworkEnrolmentsRepository> {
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
    return new SqliteFrameworkEnrolmentsRepository(db, applied);
  } catch (error) {
    db.close();
    throw error;
  }
}
