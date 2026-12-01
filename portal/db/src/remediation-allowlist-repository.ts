// Per-tenant remediation allowlist (migration 0137_tenant_remediation_allowlist.sql, T-0987).
//
// One row is one check that may be applied to one tenant. The list is opt-in: a
// tenant with no rows has nothing allowed. Check ids are validated by the BFF;
// this layer stores them as given. The list is replaced as a whole, and each
// replacement records one audit_events row with the list before and after, so
// who allowed what for a customer is attributable.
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

export interface RemediationAllowlistEntry {
  tenantId: string;
  checkId: string;
  addedBy: string;
  addedAt: string;
}

export interface RemediationAllowlistRepository {
  readonly schemaVersion: number;
  close(): void;
  listAllowed(tenantId: string): Promise<RemediationAllowlistEntry[]>;
  /**
   * Makes the tenant's list exactly `checkIds`. Checks already on the list keep who
   * added them and when; the actor is recorded only on the ones added now.
   */
  replaceAllowed(tenantId: string, checkIds: readonly string[], actor: string): Promise<RemediationAllowlistEntry[]>;
}

function nowIso(): string {
  return new Date().toISOString();
}

export class SqliteRemediationAllowlistRepository implements RemediationAllowlistRepository {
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

  private read(tenantId: string): RemediationAllowlistEntry[] {
    const rows = this.db
      .prepare("SELECT * FROM tenant_remediation_allowlist WHERE tenantId = ? ORDER BY checkId")
      .all(tenantId) as Row[];
    return rows.map((row) => ({
      tenantId: String(row["tenantId"]),
      checkId: String(row["checkId"]),
      addedBy: String(row["addedBy"]),
      addedAt: String(row["addedAt"]),
    }));
  }

  async listAllowed(tenantId: string): Promise<RemediationAllowlistEntry[]> {
    return this.read(tenantId);
  }

  async replaceAllowed(
    tenantId: string,
    checkIds: readonly string[],
    actor: string,
  ): Promise<RemediationAllowlistEntry[]> {
    const wanted = Array.from(new Set(checkIds));
    const write = this.db.transaction(() => {
      const before = this.read(tenantId).map((entry) => entry.checkId);
      const added = wanted.filter((checkId) => !before.includes(checkId));
      const removed = before.filter((checkId) => !wanted.includes(checkId));
      if (added.length === 0 && removed.length === 0) return this.read(tenantId);

      const timestamp = nowIso();
      const remove = this.db.prepare("DELETE FROM tenant_remediation_allowlist WHERE tenantId = ? AND checkId = ?");
      for (const checkId of removed) remove.run(tenantId, checkId);
      const insert = this.db.prepare(
        "INSERT INTO tenant_remediation_allowlist (tenantId, checkId, addedBy, addedAt) VALUES (?, ?, ?, ?)",
      );
      for (const checkId of added) insert.run(tenantId, checkId, actor, timestamp);

      const after = this.read(tenantId);
      this.db
        .prepare(
          `INSERT INTO audit_events
             (id, timestamp, actorUserId, actorType, tenantId, action, targetType, targetId, before, after, result, error, source, correlationId, createdAt)
           VALUES (?, ?, ?, 'user', ?, 'remediation.allowlist.set', 'remediation_allowlist', ?, ?, ?, 'success', NULL, 'request', NULL, ?)`,
        )
        .run(
          randomUUID(),
          timestamp,
          actor,
          tenantId,
          tenantId,
          JSON.stringify({ checks: before }),
          JSON.stringify({ checks: after.map((entry) => entry.checkId), added, removed }),
          timestamp,
        );
      return after;
    });
    return write();
  }
}

export async function openSqliteRemediationAllowlistRepository(
  options: OpenSqliteRepositoryOptions,
): Promise<SqliteRemediationAllowlistRepository> {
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
    return new SqliteRemediationAllowlistRepository(db, applied);
  } catch (error) {
    db.close();
    throw error;
  }
}
