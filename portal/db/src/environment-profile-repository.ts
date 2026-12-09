// Per-client Environment Profile store (migration 0139_tenant_environment_profile.sql).
//
// Persists each customer tenant's active infrastructure surfaces and vendor stack
// (firewalls, switching/wireless, hypervisors, Windows/Linux servers, endpoint
// management mode, office count, regulated flags). Each write appends an
// audit_events row with before/after JSON so scoping changes are attributable.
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

export interface TenantEnvironmentProfileRecord {
  tenantId: string;
  surfaces: string[];
  endpointManagement: string;
  hasOnPremServers: boolean;
  serverOs: string;
  hypervisor: string;
  firewallVendor: string;
  networkWirelessVendor: string;
  officeCount: number;
  regulatedFlags: string[];
  notes: string;
  updatedBy: string;
  updatedAt: string;
}

export type TenantEnvironmentProfileUpsert = Omit<TenantEnvironmentProfileRecord, "updatedAt"> & {
  updatedAt?: string;
};

export interface EnvironmentProfileRepository {
  readonly schemaVersion: number;
  close(): void;
  getProfile(tenantId: string): Promise<TenantEnvironmentProfileRecord | undefined>;
  upsertProfile(input: TenantEnvironmentProfileUpsert): Promise<TenantEnvironmentProfileRecord>;
}

function nowIso(): string {
  return new Date().toISOString();
}

function parseStringArray(value: unknown): string[] {
  if (typeof value !== "string" || value === "") return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export class SqliteEnvironmentProfileRepository implements EnvironmentProfileRepository {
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

  private mapRow(row: Row): TenantEnvironmentProfileRecord {
    return {
      tenantId: String(row["tenantId"]),
      surfaces: parseStringArray(row["surfaces"]),
      endpointManagement: String(row["endpointManagement"] ?? "intune-only"),
      hasOnPremServers: Number(row["hasOnPremServers"] ?? 0) === 1,
      serverOs: String(row["serverOs"] ?? "none"),
      hypervisor: String(row["hypervisor"] ?? "none"),
      firewallVendor: String(row["firewallVendor"] ?? "sonicwall"),
      networkWirelessVendor: String(row["networkWirelessVendor"] ?? "unifi"),
      officeCount: Math.max(1, Number(row["officeCount"] ?? 1)),
      regulatedFlags: parseStringArray(row["regulatedFlags"]),
      notes: String(row["notes"] ?? ""),
      updatedBy: String(row["updatedBy"]),
      updatedAt: String(row["updatedAt"]),
    };
  }

  private readProfile(tenantId: string): TenantEnvironmentProfileRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM tenant_environment_profile WHERE tenantId = ?")
      .get(tenantId) as Row | undefined;
    return row ? this.mapRow(row) : undefined;
  }

  private writeAudit(
    tenantId: string,
    actor: string,
    before: unknown,
    after: unknown,
    timestamp: string,
  ): void {
    this.db
      .prepare(
        `INSERT INTO audit_events
           (id, timestamp, actorUserId, actorType, tenantId, action, targetType, targetId, before, after, result, error, source, correlationId, createdAt)
         VALUES (?, ?, ?, 'user', ?, 'tenant.environment_profile.update', 'tenant_environment_profile', ?, ?, ?, 'success', NULL, 'request', NULL, ?)`,
      )
      .run(
        randomUUID(),
        timestamp,
        actor,
        tenantId,
        tenantId,
        before === undefined || before === null ? null : JSON.stringify(before),
        after === undefined || after === null ? null : JSON.stringify(after),
        timestamp,
      );
  }

  async getProfile(tenantId: string): Promise<TenantEnvironmentProfileRecord | undefined> {
    return this.readProfile(tenantId);
  }

  async upsertProfile(input: TenantEnvironmentProfileUpsert): Promise<TenantEnvironmentProfileRecord> {
    const updatedAt = input.updatedAt ?? nowIso();
    const write = this.db.transaction(() => {
      const before = this.readProfile(input.tenantId);
      this.db
        .prepare(
          `INSERT INTO tenant_environment_profile
             (tenantId, surfaces, endpointManagement, hasOnPremServers, serverOs, hypervisor, firewallVendor, networkWirelessVendor, officeCount, regulatedFlags, notes, updatedBy, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(tenantId) DO UPDATE SET
             surfaces = excluded.surfaces,
             endpointManagement = excluded.endpointManagement,
             hasOnPremServers = excluded.hasOnPremServers,
             serverOs = excluded.serverOs,
             hypervisor = excluded.hypervisor,
             firewallVendor = excluded.firewallVendor,
             networkWirelessVendor = excluded.networkWirelessVendor,
             officeCount = excluded.officeCount,
             regulatedFlags = excluded.regulatedFlags,
             notes = excluded.notes,
             updatedBy = excluded.updatedBy,
             updatedAt = excluded.updatedAt`,
        )
        .run(
          input.tenantId,
          JSON.stringify(input.surfaces),
          input.endpointManagement,
          input.hasOnPremServers ? 1 : 0,
          input.serverOs,
          input.hypervisor,
          input.firewallVendor,
          input.networkWirelessVendor,
          input.officeCount,
          JSON.stringify(input.regulatedFlags),
          input.notes,
          input.updatedBy,
          updatedAt,
        );
      const after = this.readProfile(input.tenantId)!;
      this.writeAudit(input.tenantId, input.updatedBy, before, after, updatedAt);
      return after;
    });
    return write();
  }
}

export async function openSqliteEnvironmentProfileRepository(
  options: OpenSqliteRepositoryOptions,
): Promise<SqliteEnvironmentProfileRepository> {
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
    return new SqliteEnvironmentProfileRepository(db, applied);
  } catch (error) {
    db.close();
    throw error;
  }
}
