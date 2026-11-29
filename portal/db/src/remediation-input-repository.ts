// Per-tenant remediation inputs (migration 0136_tenant_remediation_inputs.sql, T-0983).
//
// One row is one value a remediation needs from the tenant: the break-glass
// accounts to exclude, an allowed domain, a notification address. `checkId` is a
// registry check id, or '*' for a value shared by every check that takes an
// input of that name. Values are validated by the BFF; this layer stores the
// JSON it is given. Each write records an audit_events row with the before and
// after value, so who set an input is attributable.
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

/** The check id that marks a value as shared by every check in the tenant. */
export const REMEDIATION_INPUT_SHARED = "*";

export type RemediationInputValue = string | number | boolean | string[];

export interface RemediationInputRecord {
  tenantId: string;
  checkId: string;
  name: string;
  value: RemediationInputValue;
  updatedBy: string;
  updatedAt: string;
}

export type RemediationInputUpsert = Omit<RemediationInputRecord, "updatedAt"> & { updatedAt?: string };

export interface RemediationInputRepository {
  readonly schemaVersion: number;
  close(): void;
  listInputs(tenantId: string): Promise<RemediationInputRecord[]>;
  getInput(tenantId: string, checkId: string, name: string): Promise<RemediationInputRecord | undefined>;
  upsertInput(input: RemediationInputUpsert): Promise<RemediationInputRecord>;
  deleteInput(tenantId: string, checkId: string, name: string, actor: string): Promise<boolean>;
}

function nowIso(): string {
  return new Date().toISOString();
}

function parseValue(raw: unknown): RemediationInputValue {
  try {
    const parsed: unknown = JSON.parse(String(raw));
    if (typeof parsed === "string" || typeof parsed === "number" || typeof parsed === "boolean") return parsed;
    if (Array.isArray(parsed)) return parsed.map((item) => String(item));
  } catch {
    // A row that is not JSON is returned as the text that was stored.
  }
  return String(raw ?? "");
}

export class SqliteRemediationInputRepository implements RemediationInputRepository {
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

  private mapRow(row: Row): RemediationInputRecord {
    return {
      tenantId: String(row["tenantId"]),
      checkId: String(row["checkId"]),
      name: String(row["name"]),
      value: parseValue(row["value"]),
      updatedBy: String(row["updatedBy"]),
      updatedAt: String(row["updatedAt"]),
    };
  }

  private writeAudit(
    action: string,
    tenantId: string,
    actor: string,
    targetId: string,
    before: unknown,
    after: unknown,
  ): void {
    const timestamp = nowIso();
    this.db
      .prepare(
        `INSERT INTO audit_events
           (id, timestamp, actorUserId, actorType, tenantId, action, targetType, targetId, before, after, result, error, source, correlationId, createdAt)
         VALUES (?, ?, ?, 'user', ?, ?, 'remediation_input', ?, ?, ?, 'success', NULL, 'request', NULL, ?)`,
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

  async listInputs(tenantId: string): Promise<RemediationInputRecord[]> {
    const rows = this.db
      .prepare("SELECT * FROM tenant_remediation_inputs WHERE tenantId = ? ORDER BY checkId, name")
      .all(tenantId) as Row[];
    return rows.map((row) => this.mapRow(row));
  }

  async getInput(tenantId: string, checkId: string, name: string): Promise<RemediationInputRecord | undefined> {
    const row = this.db
      .prepare("SELECT * FROM tenant_remediation_inputs WHERE tenantId = ? AND checkId = ? AND name = ?")
      .get(tenantId, checkId, name) as Row | undefined;
    return row ? this.mapRow(row) : undefined;
  }

  async upsertInput(input: RemediationInputUpsert): Promise<RemediationInputRecord> {
    const updatedAt = input.updatedAt ?? nowIso();
    const before = await this.getInput(input.tenantId, input.checkId, input.name);
    const write = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO tenant_remediation_inputs (tenantId, checkId, name, value, updatedBy, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(tenantId, checkId, name) DO UPDATE SET
             value = excluded.value,
             updatedBy = excluded.updatedBy,
             updatedAt = excluded.updatedAt`,
        )
        .run(input.tenantId, input.checkId, input.name, JSON.stringify(input.value), input.updatedBy, updatedAt);
      const after = this.mapRow(
        this.db
          .prepare("SELECT * FROM tenant_remediation_inputs WHERE tenantId = ? AND checkId = ? AND name = ?")
          .get(input.tenantId, input.checkId, input.name) as Row,
      );
      this.writeAudit(
        "remediation.input.set",
        input.tenantId,
        input.updatedBy,
        `${input.checkId}/${input.name}`,
        before ? { value: before.value } : null,
        { value: after.value },
      );
      return after;
    });
    return write();
  }

  async deleteInput(tenantId: string, checkId: string, name: string, actor: string): Promise<boolean> {
    const before = await this.getInput(tenantId, checkId, name);
    if (before === undefined) return false;
    const write = this.db.transaction(() => {
      this.db
        .prepare("DELETE FROM tenant_remediation_inputs WHERE tenantId = ? AND checkId = ? AND name = ?")
        .run(tenantId, checkId, name);
      this.writeAudit("remediation.input.clear", tenantId, actor, `${checkId}/${name}`, { value: before.value }, null);
    });
    write();
    return true;
  }
}

export async function openSqliteRemediationInputRepository(
  options: OpenSqliteRepositoryOptions,
): Promise<SqliteRemediationInputRepository> {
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
    return new SqliteRemediationInputRepository(db, applied);
  } catch (error) {
    db.close();
    throw error;
  }
}
