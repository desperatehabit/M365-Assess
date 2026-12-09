// Network, Wireless & Hypervisor Posture repository (migration 0145_network_posture.sql, EPIC-047).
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

export interface NetworkScopeDbRow {
  id: string;
  tenantId: string;
  address: string;
  label: string | null;
  confirmedBy: string;
  confirmedAt: string;
  createdAt: string;
}

export interface ExposureFindingDbRow {
  id: string;
  tenantId: string;
  address: string;
  port: number;
  protocol: "tcp" | "udp";
  service: string;
  state: "open" | "closed";
  firstSeenAt: string;
  lastSeenAt: string;
  accepted: boolean;
  reason: string | null;
  acceptedBy: string | null;
  acceptedAt: string | null;
}

export interface FirmwareReferenceDbRow {
  id: string;
  vendor: string;
  model: string;
  latestVersion: string;
  endOfSupportAt: string | null;
  source: string;
  verifiedAt: string;
  updatedBy: string;
  updatedAt: string;
}

export interface NetworkBoundaryDbRow {
  tenantId: string;
  description: string;
  diagramArtifactId: string | null;
  boundaryDeviceIds: string[];
  updatedBy: string | null;
  updatedAt: string | null;
}

function optionalText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseStringArray(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function mapScopeRow(row: Row): NetworkScopeDbRow {
  return {
    id: String(row["id"]),
    tenantId: String(row["tenant_id"]),
    address: String(row["address"]),
    label: row["label"] == null ? null : String(row["label"]),
    confirmedBy: String(row["confirmed_by"]),
    confirmedAt: String(row["confirmed_at"]),
    createdAt: String(row["created_at"]),
  };
}

function mapExposureRow(row: Row): ExposureFindingDbRow {
  return {
    id: String(row["id"]),
    tenantId: String(row["tenant_id"]),
    address: String(row["address"]),
    port: Number(row["port"]),
    protocol: String(row["protocol"]) === "udp" ? "udp" : "tcp",
    service: String(row["service"]),
    state: String(row["state"]) === "closed" ? "closed" : "open",
    firstSeenAt: String(row["first_seen_at"]),
    lastSeenAt: String(row["last_seen_at"]),
    accepted: Number(row["accepted"]) !== 0,
    reason: row["reason"] == null ? null : String(row["reason"]),
    acceptedBy: row["accepted_by"] == null ? null : String(row["accepted_by"]),
    acceptedAt: row["accepted_at"] == null ? null : String(row["accepted_at"]),
  };
}

function mapFirmwareRow(row: Row): FirmwareReferenceDbRow {
  return {
    id: String(row["id"]),
    vendor: String(row["vendor"]),
    model: String(row["model"]),
    latestVersion: String(row["latest_version"]),
    endOfSupportAt: row["end_of_support_at"] == null ? null : String(row["end_of_support_at"]),
    source: String(row["source"]),
    verifiedAt: String(row["verified_at"]),
    updatedBy: String(row["updated_by"]),
    updatedAt: String(row["updated_at"]),
  };
}

export class SqliteNetworkPostureRepository {
  private readonly db: Database.Database;
  private readonly ownsDb: boolean;

  constructor(db: Database.Database, ownsDb = false) {
    this.db = db;
    this.ownsDb = ownsDb;
    const hasTable = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'network_scope'")
      .get();
    if (!hasTable) {
      throw new SchemaVersionError(0, 145);
    }
  }

  static open(
    filename: string,
    options: Partial<OpenSqliteRepositoryOptions> = {},
  ): SqliteNetworkPostureRepository {
    const db = new Database(filename);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    const migrations = options.migrations ?? loadMigrations(options.migrationsDir);
    db.exec(SCHEMA_VERSIONS_TABLE);
    runMigrations(db, migrations);
    return new SqliteNetworkPostureRepository(db, true);
  }

  close(): void {
    if (this.ownsDb) this.db.close();
  }

  private writeAudit(
    action: string,
    targetType: string,
    targetId: string,
    actor: string,
    tenantId: string,
    before: unknown,
    after: unknown,
    timestamp: string,
  ): void {
    const hasAudit = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'audit_events'")
      .get();
    if (!hasAudit) return;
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

  // ---- Confirmed Exposure Scope ----

  listScope(tenantId: string): NetworkScopeDbRow[] {
    const rows = this.db
      .prepare("SELECT * FROM network_scope WHERE tenant_id = ? ORDER BY address ASC")
      .all(tenantId) as Row[];
    return rows.map(mapScopeRow);
  }

  replaceScope(
    tenantId: string,
    entries: readonly { address: string; label?: string | null }[],
    actor: string,
    timestamp?: string,
  ): NetworkScopeDbRow[] {
    const now = timestamp ?? new Date().toISOString();
    const before = this.listScope(tenantId);
    const tx = this.db.transaction(() => {
      this.db.prepare("DELETE FROM network_scope WHERE tenant_id = ?").run(tenantId);
      const stmt = this.db.prepare(
        `INSERT INTO network_scope (id, tenant_id, address, label, confirmed_by, confirmed_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      const seen = new Set<string>();
      for (const e of entries) {
        const addr = e.address.trim().toLowerCase();
        if (!addr || seen.has(addr)) continue;
        seen.add(addr);
        stmt.run(randomUUID(), tenantId, addr, optionalText(e.label), actor, now, now);
      }
    });
    tx();
    const after = this.listScope(tenantId);
    this.writeAudit("network_scope.replaced", "tenant", tenantId, actor, tenantId, before, after, now);
    return after;
  }

  // ---- Exposure Findings ----

  listExposureFindings(tenantId: string): ExposureFindingDbRow[] {
    const rows = this.db
      .prepare("SELECT * FROM exposure_findings WHERE tenant_id = ? ORDER BY state DESC, accepted ASC, address ASC, port ASC")
      .all(tenantId) as Row[];
    return rows.map(mapExposureRow);
  }

  getExposureFinding(tenantId: string, findingId: string): ExposureFindingDbRow | null {
    const row = this.db
      .prepare("SELECT * FROM exposure_findings WHERE tenant_id = ? AND id = ?")
      .get(tenantId, findingId) as Row | undefined;
    return row ? mapExposureRow(row) : null;
  }

  recordExposureScan(
    tenantId: string,
    scannedAddresses: readonly string[],
    openObservations: readonly { address: string; port: number; protocol?: "tcp" | "udp"; service: string }[],
    actor: string,
    timestamp?: string,
  ): { openFindings: ExposureFindingDbRow[]; newUnacceptedCount: number } {
    const now = timestamp ?? new Date().toISOString();
    const openKeys = new Set<string>();
    let newUnacceptedCount = 0;

    const tx = this.db.transaction(() => {
      for (const obs of openObservations) {
        const addr = obs.address.trim().toLowerCase();
        const proto = obs.protocol ?? "tcp";
        const key = `${addr}|${obs.port}|${proto}`;
        openKeys.add(key);

        const existing = this.db
          .prepare(
            "SELECT * FROM exposure_findings WHERE tenant_id = ? AND address = ? AND port = ? AND protocol = ?",
          )
          .get(tenantId, addr, obs.port, proto) as Row | undefined;

        if (existing) {
          this.db
            .prepare(
              "UPDATE exposure_findings SET service = ?, state = 'open', last_seen_at = ? WHERE id = ?",
            )
            .run(obs.service, now, String(existing["id"]));
          if (Number(existing["accepted"]) === 0 && String(existing["state"]) === "closed") {
            newUnacceptedCount++;
          }
        } else {
          this.db
            .prepare(
              `INSERT INTO exposure_findings
               (id, tenant_id, address, port, protocol, service, state, first_seen_at, last_seen_at, accepted)
               VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, 0)`,
            )
            .run(randomUUID(), tenantId, addr, obs.port, proto, obs.service, now, now);
          newUnacceptedCount++;
        }
      }

      // Close previously-open findings on scanned addresses that are no longer open.
      const scannedSet = new Set(scannedAddresses.map((a) => a.trim().toLowerCase()));
      const currentOpen = this.db
        .prepare("SELECT * FROM exposure_findings WHERE tenant_id = ? AND state = 'open'")
        .all(tenantId) as Row[];
      for (const row of currentOpen) {
        const addr = String(row["address"]).toLowerCase();
        if (!scannedSet.has(addr)) continue;
        const key = `${addr}|${Number(row["port"])}|${String(row["protocol"])}`;
        if (!openKeys.has(key)) {
          this.db
            .prepare("UPDATE exposure_findings SET state = 'closed', last_seen_at = ? WHERE id = ?")
            .run(now, String(row["id"]));
        }
      }
    });
    tx();

    const openFindings = this.listExposureFindings(tenantId).filter((f) => f.state === "open");
    this.writeAudit(
      "network_exposure.scanned",
      "tenant",
      tenantId,
      actor,
      tenantId,
      null,
      { scannedAddresses, openCount: openFindings.length, newUnacceptedCount },
      now,
    );
    return { openFindings, newUnacceptedCount };
  }

  updateExposureAcceptance(
    tenantId: string,
    findingId: string,
    accepted: boolean,
    reason: string | null,
    actor: string,
    timestamp?: string,
  ): ExposureFindingDbRow | null {
    const existing = this.getExposureFinding(tenantId, findingId);
    if (!existing) return null;
    const now = timestamp ?? new Date().toISOString();
    this.db
      .prepare(
        `UPDATE exposure_findings
         SET accepted = ?, reason = ?, accepted_by = ?, accepted_at = ?
         WHERE tenant_id = ? AND id = ?`,
      )
      .run(
        accepted ? 1 : 0,
        optionalText(reason),
        accepted ? actor : null,
        accepted ? now : null,
        tenantId,
        findingId,
      );
    const updated = this.getExposureFinding(tenantId, findingId)!;
    this.writeAudit(
      "network_exposure.updated",
      "exposure_finding",
      findingId,
      actor,
      tenantId,
      existing,
      updated,
      now,
    );
    return updated;
  }

  // ---- Firmware & End-of-Support References ----

  listFirmwareReferences(): FirmwareReferenceDbRow[] {
    const rows = this.db
      .prepare("SELECT * FROM firmware_references ORDER BY lower(vendor) ASC, lower(model) ASC")
      .all() as Row[];
    return rows.map(mapFirmwareRow);
  }

  upsertFirmwareReference(input: {
    vendor: string;
    model: string;
    latestVersion: string;
    endOfSupportAt?: string | null;
    source: string;
    verifiedAt?: string;
    actor: string;
    timestamp?: string;
  }): FirmwareReferenceDbRow {
    const now = input.timestamp ?? new Date().toISOString();
    const vendor = input.vendor.trim();
    const model = input.model.trim();
    const verifiedAt = optionalText(input.verifiedAt) ?? now;
    const existingRow = this.db
      .prepare("SELECT * FROM firmware_references WHERE lower(vendor) = lower(?) AND lower(model) = lower(?)")
      .get(vendor, model) as Row | undefined;

    let id: string;
    if (existingRow) {
      id = String(existingRow["id"]);
      this.db
        .prepare(
          `UPDATE firmware_references
           SET vendor = ?, model = ?, latest_version = ?, end_of_support_at = ?, source = ?, verified_at = ?, updated_by = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          vendor,
          model,
          input.latestVersion.trim(),
          optionalText(input.endOfSupportAt),
          input.source.trim(),
          verifiedAt,
          input.actor,
          now,
          id,
        );
    } else {
      id = randomUUID();
      this.db
        .prepare(
          `INSERT INTO firmware_references
           (id, vendor, model, latest_version, end_of_support_at, source, verified_at, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          vendor,
          model,
          input.latestVersion.trim(),
          optionalText(input.endOfSupportAt),
          input.source.trim(),
          verifiedAt,
          input.actor,
          now,
        );
    }

    const saved = mapFirmwareRow(
      this.db.prepare("SELECT * FROM firmware_references WHERE id = ?").get(id) as Row,
    );
    this.writeAudit(
      existingRow ? "firmware_reference.updated" : "firmware_reference.created",
      "firmware_reference",
      id,
      input.actor,
      "global",
      existingRow ? mapFirmwareRow(existingRow) : null,
      saved,
      now,
    );
    return saved;
  }

  deleteFirmwareReference(id: string, actor: string, timestamp?: string): boolean {
    const existing = this.db.prepare("SELECT * FROM firmware_references WHERE id = ?").get(id) as Row | undefined;
    if (!existing) return false;
    const now = timestamp ?? new Date().toISOString();
    const res = this.db.prepare("DELETE FROM firmware_references WHERE id = ?").run(id);
    if (res.changes > 0) {
      this.writeAudit(
        "firmware_reference.deleted",
        "firmware_reference",
        id,
        actor,
        "global",
        mapFirmwareRow(existing),
        null,
        now,
      );
      return true;
    }
    return false;
  }

  // ---- Boundary Record ----

  getBoundary(tenantId: string): NetworkBoundaryDbRow {
    const row = this.db
      .prepare("SELECT * FROM network_boundaries WHERE tenant_id = ?")
      .get(tenantId) as Row | undefined;
    if (!row) {
      return {
        tenantId,
        description: "",
        diagramArtifactId: null,
        boundaryDeviceIds: [],
        updatedBy: null,
        updatedAt: null,
      };
    }
    return {
      tenantId: String(row["tenant_id"]),
      description: String(row["description"] ?? ""),
      diagramArtifactId: row["diagram_artifact_id"] == null ? null : String(row["diagram_artifact_id"]),
      boundaryDeviceIds: parseStringArray(row["boundary_device_ids_json"]),
      updatedBy: String(row["updated_by"]),
      updatedAt: String(row["updated_at"]),
    };
  }

  upsertBoundary(input: {
    tenantId: string;
    description: string;
    diagramArtifactId?: string | null;
    boundaryDeviceIds: readonly string[];
    actor: string;
    timestamp?: string;
  }): NetworkBoundaryDbRow {
    const now = input.timestamp ?? new Date().toISOString();
    const before = this.getBoundary(input.tenantId);
    const diagramId =
      input.diagramArtifactId !== undefined ? optionalText(input.diagramArtifactId) : before.diagramArtifactId;
    const uniqueDeviceIds = Array.from(new Set(input.boundaryDeviceIds.map((d) => d.trim()).filter(Boolean)));

    this.db
      .prepare(
        `INSERT INTO network_boundaries (tenant_id, description, diagram_artifact_id, boundary_device_ids_json, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(tenant_id) DO UPDATE SET
           description = excluded.description,
           diagram_artifact_id = excluded.diagram_artifact_id,
           boundary_device_ids_json = excluded.boundary_device_ids_json,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.tenantId,
        input.description.trim(),
        diagramId,
        JSON.stringify(uniqueDeviceIds),
        input.actor,
        now,
      );

    const after = this.getBoundary(input.tenantId);
    this.writeAudit(
      "network_boundary.updated",
      "tenant",
      input.tenantId,
      input.actor,
      input.tenantId,
      before,
      after,
      now,
    );
    return after;
  }
}
