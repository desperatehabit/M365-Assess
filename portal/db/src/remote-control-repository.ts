// Embedded MeshCentral & RustDesk Remote Control repository (migration 0152_remote_control.sql, ADR-0021).
//
// Stores global self-hosted remote-control settings (secretRef only; never plaintext keys),
// per-tenant opt-in policies (disabled by default; unattended requires explicit approval),
// device-to-node links, and fully audited remote sessions with Evidence Locker recording links.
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

export interface RemoteControlConfigRow {
  id: string;
  enabled: boolean;
  provider: string;
  meshcentralUrl: string | null;
  meshcentralDomain: string;
  meshcentralLoginTokenKeyRef: string | null;
  meshcentralUser: string;
  rustdeskServerUrl: string | null;
  tokenTtlSeconds: number;
  defaultRecordSessions: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface TenantRemoteControlPolicyRow {
  tenantId: string;
  enabled: boolean;
  providerOverride: string | null;
  meshGroupId: string | null;
  meshGroupName: string | null;
  allowAttended: boolean;
  allowUnattended: boolean;
  unattendedApprovedBy: string | null;
  unattendedApprovedAt: string | null;
  recordSessions: boolean;
  requireReason: boolean;
  deploymentMethod: string;
  updatedBy: string;
  updatedAt: string;
}

export interface DeviceRemoteControlLinkRow {
  tenantId: string;
  deviceId: string;
  meshNodeId: string | null;
  meshGroupId: string | null;
  rustdeskId: string | null;
  meshAgentVersion: string | null;
  online: boolean;
  lastSeenAt: string | null;
  updatedBy: string;
  updatedAt: string;
}

export interface RemoteControlSessionRow {
  id: string;
  tenantId: string;
  deviceId: string;
  hostname: string;
  provider: string;
  meshNodeId: string | null;
  rustdeskId: string | null;
  mode: string;
  capability: string;
  reason: string;
  operatorUserId: string;
  status: string;
  recordingExpected: boolean;
  recordingArtifactId: string | null;
  recordingFilename: string | null;
  recordingSha256: string | null;
  recordingDurationSeconds: number | null;
  startedAt: string;
  endedAt: string | null;
  endedBy: string | null;
}

function nowIso(): string {
  return new Date().toISOString();
}

function nullable(v: unknown): string | null {
  return v === null || v === undefined ? null : String(v);
}

function nullableNum(v: unknown): number | null {
  return v === null || v === undefined ? null : Number(v);
}

function asBool(v: unknown): boolean {
  return Number(v ?? 0) === 1;
}

export class SqliteRemoteControlRepository {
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

  private writeAudit(
    action: string,
    tenantId: string | null,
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

  private mapConfig(row: Row): RemoteControlConfigRow {
    return {
      id: String(row["id"]),
      enabled: asBool(row["enabled"]),
      provider: String(row["provider"] ?? "meshcentral"),
      meshcentralUrl: nullable(row["meshcentralUrl"]),
      meshcentralDomain: String(row["meshcentralDomain"] ?? ""),
      meshcentralLoginTokenKeyRef: nullable(row["secretRef"]),
      meshcentralUser: String(row["meshcentralUser"] ?? "portal-broker"),
      rustdeskServerUrl: nullable(row["rustdeskServerUrl"]),
      tokenTtlSeconds: Number(row["tokenTtlSeconds"] ?? 300),
      defaultRecordSessions: asBool(row["defaultRecordSessions"]),
      updatedBy: String(row["updatedBy"]),
      updatedAt: String(row["updatedAt"]),
    };
  }

  private mapPolicy(row: Row): TenantRemoteControlPolicyRow {
    return {
      tenantId: String(row["tenantId"]),
      enabled: asBool(row["enabled"]),
      providerOverride: nullable(row["providerOverride"]),
      meshGroupId: nullable(row["meshGroupId"]),
      meshGroupName: nullable(row["meshGroupName"]),
      allowAttended: asBool(row["allowAttended"]),
      allowUnattended: asBool(row["allowUnattended"]),
      unattendedApprovedBy: nullable(row["unattendedApprovedBy"]),
      unattendedApprovedAt: nullable(row["unattendedApprovedAt"]),
      recordSessions: asBool(row["recordSessions"]),
      requireReason: asBool(row["requireReason"]),
      deploymentMethod: String(row["deploymentMethod"] ?? "intune"),
      updatedBy: String(row["updatedBy"]),
      updatedAt: String(row["updatedAt"]),
    };
  }

  private mapLink(row: Row): DeviceRemoteControlLinkRow {
    return {
      tenantId: String(row["tenantId"]),
      deviceId: String(row["deviceId"]),
      meshNodeId: nullable(row["meshNodeId"]),
      meshGroupId: nullable(row["meshGroupId"]),
      rustdeskId: nullable(row["rustdeskId"]),
      meshAgentVersion: nullable(row["meshAgentVersion"]),
      online: asBool(row["online"]),
      lastSeenAt: nullable(row["lastSeenAt"]),
      updatedBy: String(row["updatedBy"]),
      updatedAt: String(row["updatedAt"]),
    };
  }

  private mapSession(row: Row): RemoteControlSessionRow {
    return {
      id: String(row["id"]),
      tenantId: String(row["tenantId"]),
      deviceId: String(row["deviceId"]),
      hostname: String(row["hostname"]),
      provider: String(row["provider"]),
      meshNodeId: nullable(row["meshNodeId"]),
      rustdeskId: nullable(row["rustdeskId"]),
      mode: String(row["mode"]),
      capability: String(row["capability"]),
      reason: String(row["reason"]),
      operatorUserId: String(row["operatorUserId"]),
      status: String(row["status"]),
      recordingExpected: asBool(row["recordingExpected"]),
      recordingArtifactId: nullable(row["recordingArtifactId"]),
      recordingFilename: nullable(row["recordingFilename"]),
      recordingSha256: nullable(row["recordingSha256"]),
      recordingDurationSeconds: nullableNum(row["recordingDurationSeconds"]),
      startedAt: String(row["startedAt"]),
      endedAt: nullable(row["endedAt"]),
      endedBy: nullable(row["endedBy"]),
    };
  }

  getConfig(): RemoteControlConfigRow | undefined {
    const row = this.db.prepare("SELECT * FROM remote_control_config WHERE id = 'default'").get() as Row | undefined;
    return row ? this.mapConfig(row) : undefined;
  }

  upsertConfig(input: Omit<RemoteControlConfigRow, "id" | "updatedAt"> & { updatedAt?: string }): RemoteControlConfigRow {
    const ts = input.updatedAt ?? nowIso();
    const write = this.db.transaction(() => {
      const before = this.getConfig();
      this.db
        .prepare(
          `INSERT INTO remote_control_config
             (id, enabled, provider, meshcentralUrl, meshcentralDomain, secretRef, meshcentralUser, rustdeskServerUrl, tokenTtlSeconds, defaultRecordSessions, updatedBy, updatedAt)
           VALUES ('default', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             enabled = excluded.enabled,
             provider = excluded.provider,
             meshcentralUrl = excluded.meshcentralUrl,
             meshcentralDomain = excluded.meshcentralDomain,
             secretRef = excluded.secretRef,
             meshcentralUser = excluded.meshcentralUser,
             rustdeskServerUrl = excluded.rustdeskServerUrl,
             tokenTtlSeconds = excluded.tokenTtlSeconds,
             defaultRecordSessions = excluded.defaultRecordSessions,
             updatedBy = excluded.updatedBy,
             updatedAt = excluded.updatedAt`,
        )
        .run(
          input.enabled ? 1 : 0,
          input.provider,
          input.meshcentralUrl,
          input.meshcentralDomain,
          input.meshcentralLoginTokenKeyRef,
          input.meshcentralUser,
          input.rustdeskServerUrl,
          input.tokenTtlSeconds,
          input.defaultRecordSessions ? 1 : 0,
          input.updatedBy,
          ts,
        );
      const after = this.getConfig()!;
      this.writeAudit("remote_control.config.update", null, input.updatedBy, "remote_control_config", "default", before, after, ts);
      return after;
    });
    return write();
  }

  getTenantPolicy(tenantId: string): TenantRemoteControlPolicyRow | undefined {
    const row = this.db
      .prepare("SELECT * FROM tenant_remote_control_policies WHERE tenantId = ?")
      .get(tenantId) as Row | undefined;
    return row ? this.mapPolicy(row) : undefined;
  }

  /** Every per-tenant policy row; used to detect shared-group or shared-broker isolation gaps (T-0996). */
  listTenantPolicies(): TenantRemoteControlPolicyRow[] {
    const rows = this.db
      .prepare("SELECT * FROM tenant_remote_control_policies ORDER BY tenantId")
      .all() as Row[];
    return rows.map((r) => this.mapPolicy(r));
  }

  upsertTenantPolicy(
    input: Omit<TenantRemoteControlPolicyRow, "updatedAt"> & { updatedAt?: string },
  ): TenantRemoteControlPolicyRow {
    const ts = input.updatedAt ?? nowIso();
    const write = this.db.transaction(() => {
      const before = this.getTenantPolicy(input.tenantId);
      this.db
        .prepare(
          `INSERT INTO tenant_remote_control_policies
             (tenantId, enabled, providerOverride, meshGroupId, meshGroupName, allowAttended, allowUnattended, unattendedApprovedBy, unattendedApprovedAt, recordSessions, requireReason, deploymentMethod, updatedBy, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(tenantId) DO UPDATE SET
             enabled = excluded.enabled,
             providerOverride = excluded.providerOverride,
             meshGroupId = excluded.meshGroupId,
             meshGroupName = excluded.meshGroupName,
             allowAttended = excluded.allowAttended,
             allowUnattended = excluded.allowUnattended,
             unattendedApprovedBy = excluded.unattendedApprovedBy,
             unattendedApprovedAt = excluded.unattendedApprovedAt,
             recordSessions = excluded.recordSessions,
             requireReason = excluded.requireReason,
             deploymentMethod = excluded.deploymentMethod,
             updatedBy = excluded.updatedBy,
             updatedAt = excluded.updatedAt`,
        )
        .run(
          input.tenantId,
          input.enabled ? 1 : 0,
          input.providerOverride,
          input.meshGroupId,
          input.meshGroupName,
          input.allowAttended ? 1 : 0,
          input.allowUnattended ? 1 : 0,
          input.unattendedApprovedBy,
          input.unattendedApprovedAt,
          input.recordSessions ? 1 : 0,
          input.requireReason ? 1 : 0,
          input.deploymentMethod,
          input.updatedBy,
          ts,
        );
      const after = this.getTenantPolicy(input.tenantId)!;
      this.writeAudit(
        "remote_control.policy.update",
        input.tenantId,
        input.updatedBy,
        "tenant_remote_control_policy",
        input.tenantId,
        before,
        after,
        ts,
      );
      return after;
    });
    return write();
  }

  listDeviceLinks(tenantId: string): DeviceRemoteControlLinkRow[] {
    const rows = this.db
      .prepare("SELECT * FROM device_remote_control_links WHERE tenantId = ? ORDER BY deviceId")
      .all(tenantId) as Row[];
    return rows.map((r) => this.mapLink(r));
  }

  getDeviceLink(tenantId: string, deviceId: string): DeviceRemoteControlLinkRow | undefined {
    const row = this.db
      .prepare("SELECT * FROM device_remote_control_links WHERE tenantId = ? AND deviceId = ?")
      .get(tenantId, deviceId) as Row | undefined;
    return row ? this.mapLink(row) : undefined;
  }

  /** Links that claim a MeshCentral node, across all tenants (T-0996 cross-tenant node check). */
  findDeviceLinksByMeshNodeId(meshNodeId: string): DeviceRemoteControlLinkRow[] {
    const rows = this.db
      .prepare("SELECT * FROM device_remote_control_links WHERE meshNodeId = ? ORDER BY tenantId, deviceId")
      .all(meshNodeId) as Row[];
    return rows.map((r) => this.mapLink(r));
  }

  upsertDeviceLink(
    input: Omit<DeviceRemoteControlLinkRow, "updatedAt"> & { updatedAt?: string },
  ): DeviceRemoteControlLinkRow {
    const ts = input.updatedAt ?? nowIso();
    const write = this.db.transaction(() => {
      const before = this.getDeviceLink(input.tenantId, input.deviceId);
      this.db
        .prepare(
          `INSERT INTO device_remote_control_links
             (tenantId, deviceId, meshNodeId, meshGroupId, rustdeskId, meshAgentVersion, online, lastSeenAt, updatedBy, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(tenantId, deviceId) DO UPDATE SET
             meshNodeId = excluded.meshNodeId,
             meshGroupId = excluded.meshGroupId,
             rustdeskId = excluded.rustdeskId,
             meshAgentVersion = excluded.meshAgentVersion,
             online = excluded.online,
             lastSeenAt = excluded.lastSeenAt,
             updatedBy = excluded.updatedBy,
             updatedAt = excluded.updatedAt`,
        )
        .run(
          input.tenantId,
          input.deviceId,
          input.meshNodeId,
          input.meshGroupId,
          input.rustdeskId,
          input.meshAgentVersion,
          input.online ? 1 : 0,
          input.lastSeenAt,
          input.updatedBy,
          ts,
        );
      const after = this.getDeviceLink(input.tenantId, input.deviceId)!;
      this.writeAudit(
        "remote_control.device_link.update",
        input.tenantId,
        input.updatedBy,
        "device_remote_control_link",
        input.deviceId,
        before,
        after,
        ts,
      );
      return after;
    });
    return write();
  }

  listSessions(tenantId: string, options?: { deviceId?: string; limit?: number }): RemoteControlSessionRow[] {
    const limit = Math.min(Math.max(options?.limit ?? 100, 1), 500);
    const rows = options?.deviceId
      ? (this.db
          .prepare(
            "SELECT * FROM remote_control_sessions WHERE tenantId = ? AND deviceId = ? ORDER BY startedAt DESC LIMIT ?",
          )
          .all(tenantId, options.deviceId, limit) as Row[])
      : (this.db
          .prepare("SELECT * FROM remote_control_sessions WHERE tenantId = ? ORDER BY startedAt DESC LIMIT ?")
          .all(tenantId, limit) as Row[]);
    return rows.map((r) => this.mapSession(r));
  }

  getSession(tenantId: string, sessionId: string): RemoteControlSessionRow | undefined {
    const row = this.db
      .prepare("SELECT * FROM remote_control_sessions WHERE tenantId = ? AND id = ?")
      .get(tenantId, sessionId) as Row | undefined;
    return row ? this.mapSession(row) : undefined;
  }

  createSession(input: {
    id?: string;
    tenantId: string;
    deviceId: string;
    hostname: string;
    provider: string;
    meshNodeId: string | null;
    rustdeskId: string | null;
    mode: string;
    capability: string;
    reason: string;
    operatorUserId: string;
    recordingExpected: boolean;
    startedAt?: string;
  }): RemoteControlSessionRow {
    const id = input.id ?? `rc_${randomUUID()}`;
    const ts = input.startedAt ?? nowIso();
    const write = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO remote_control_sessions
             (id, tenantId, deviceId, hostname, provider, meshNodeId, rustdeskId, mode, capability, reason, operatorUserId, status, recordingExpected, recordingArtifactId, recordingFilename, recordingSha256, recordingDurationSeconds, startedAt, endedAt, endedBy)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, NULL, NULL, NULL, NULL, ?, NULL, NULL)`,
        )
        .run(
          id,
          input.tenantId,
          input.deviceId,
          input.hostname,
          input.provider,
          input.meshNodeId,
          input.rustdeskId,
          input.mode,
          input.capability,
          input.reason,
          input.operatorUserId,
          input.recordingExpected ? 1 : 0,
          ts,
        );
      const created = this.getSession(input.tenantId, id)!;
      this.writeAudit(
        "remote_control.session.launch",
        input.tenantId,
        input.operatorUserId,
        "remote_control_session",
        id,
        null,
        {
          id,
          deviceId: input.deviceId,
          hostname: input.hostname,
          provider: input.provider,
          mode: input.mode,
          capability: input.capability,
          reason: input.reason,
          recordingExpected: input.recordingExpected,
        },
        ts,
      );
      return created;
    });
    return write();
  }

  endSession(input: {
    tenantId: string;
    sessionId: string;
    status: "ended" | "revoked" | "failed";
    actor: string;
    endedAt?: string;
  }): RemoteControlSessionRow | undefined {
    const ts = input.endedAt ?? nowIso();
    const write = this.db.transaction(() => {
      const before = this.getSession(input.tenantId, input.sessionId);
      if (!before) return undefined;
      this.db
        .prepare(
          `UPDATE remote_control_sessions
           SET status = ?, endedAt = COALESCE(endedAt, ?), endedBy = COALESCE(endedBy, ?)
           WHERE tenantId = ? AND id = ?`,
        )
        .run(input.status, ts, input.actor, input.tenantId, input.sessionId);
      const after = this.getSession(input.tenantId, input.sessionId)!;
      this.writeAudit(
        `remote_control.session.${input.status}`,
        input.tenantId,
        input.actor,
        "remote_control_session",
        input.sessionId,
        { status: before.status },
        { status: after.status, endedAt: after.endedAt },
        ts,
      );
      return after;
    });
    return write();
  }

  attachSessionRecording(input: {
    tenantId: string;
    sessionId: string;
    recordingArtifactId: string;
    recordingFilename: string;
    recordingSha256: string;
    recordingDurationSeconds: number | null;
    actor: string;
    timestamp?: string;
  }): RemoteControlSessionRow | undefined {
    const ts = input.timestamp ?? nowIso();
    const write = this.db.transaction(() => {
      const before = this.getSession(input.tenantId, input.sessionId);
      if (!before) return undefined;
      this.db
        .prepare(
          `UPDATE remote_control_sessions
           SET recordingArtifactId = ?,
               recordingFilename = ?,
               recordingSha256 = ?,
               recordingDurationSeconds = ?,
               status = CASE WHEN status = 'active' THEN 'ended' ELSE status END,
               endedAt = COALESCE(endedAt, ?),
               endedBy = COALESCE(endedBy, ?)
           WHERE tenantId = ? AND id = ?`,
        )
        .run(
          input.recordingArtifactId,
          input.recordingFilename,
          input.recordingSha256,
          input.recordingDurationSeconds,
          ts,
          input.actor,
          input.tenantId,
          input.sessionId,
        );
      const after = this.getSession(input.tenantId, input.sessionId)!;
      this.writeAudit(
        "remote_control.session.recording_archived",
        input.tenantId,
        input.actor,
        "remote_control_session",
        input.sessionId,
        { recordingArtifactId: before.recordingArtifactId },
        {
          recordingArtifactId: input.recordingArtifactId,
          recordingFilename: input.recordingFilename,
          recordingSha256: input.recordingSha256,
        },
        ts,
      );
      return after;
    });
    return write();
  }
}

export async function openSqliteRemoteControlRepository(
  options: OpenSqliteRepositoryOptions,
): Promise<SqliteRemoteControlRepository> {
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
    return new SqliteRemoteControlRepository(db, applied);
  } catch (error) {
    db.close();
    throw error;
  }
}
