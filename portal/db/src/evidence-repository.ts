// Immutable Evidence Locker repository (migration 0142_evidence_locker.sql, EPIC-043).
//
// Artifacts are write-once and never modified or deleted through the repository API.
// Every artifact creation, policy change, and auditor export appends an audit_events row.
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

export interface EvidenceLinkDbRow {
  artifactId: string;
  frameworkId: string;
  controlId: string;
  checkId: string | null;
  findingId: string | null;
}

export interface EvidenceArtifactDbRow {
  id: string;
  tenantId: string;
  filename: string;
  title: string;
  description: string;
  sha256: string;
  mediaType: string;
  sizeBytes: number;
  source: string;
  sourceRef: string | null;
  collectedAt: string;
  collectedBy: string;
  storageRef: string;
  links: EvidenceLinkDbRow[];
}

export interface EvidenceArtifactCreateInput {
  id?: string;
  tenantId: string;
  filename: string;
  title: string;
  description: string;
  sha256: string;
  mediaType: string;
  sizeBytes: number;
  source: string;
  sourceRef: string | null;
  collectedAt?: string;
  collectedBy: string;
  storageRef: string;
  links: Array<{
    frameworkId: string;
    controlId: string;
    checkId?: string | null;
    findingId?: string | null;
  }>;
}

export interface EvidencePolicyDbRow {
  tenantId: string;
  frameworkId: string;
  controlId: string;
  intervalDays: number;
  retentionDays: number;
  updatedBy: string;
  updatedAt: string;
}

export interface EvidenceExportDbRow {
  id: string;
  tenantId: string;
  frameworkId: string;
  periodStart: string | null;
  periodEnd: string | null;
  includeSuperseded: boolean;
  artifactCount: number;
  sha256: string;
  sizeBytes: number;
  storageRef: string;
  createdBy: string;
  createdAt: string;
}

export interface EvidenceRepository {
  readonly schemaVersion: number;
  close(): void;
  createArtifact(input: EvidenceArtifactCreateInput): Promise<EvidenceArtifactDbRow>;
  addLinks(
    tenantId: string,
    artifactId: string,
    links: Array<{ frameworkId: string; controlId: string; checkId?: string | null; findingId?: string | null }>,
  ): Promise<EvidenceArtifactDbRow | undefined>;
  getArtifact(tenantId: string, artifactId: string): Promise<EvidenceArtifactDbRow | undefined>;
  findArtifactByHashAndSource(
    tenantId: string,
    sha256: string,
    source: string,
    sourceRef: string | null,
  ): Promise<EvidenceArtifactDbRow | undefined>;
  listArtifacts(tenantId: string, filter?: { frameworkId?: string; controlId?: string; source?: string }): Promise<EvidenceArtifactDbRow[]>;
  listPolicies(tenantId: string): Promise<EvidencePolicyDbRow[]>;
  upsertPolicy(input: {
    tenantId: string;
    frameworkId: string;
    controlId: string;
    intervalDays: number;
    actor: string;
    updatedAt?: string;
  }): Promise<EvidencePolicyDbRow>;
  createExport(input: {
    id?: string;
    tenantId: string;
    frameworkId: string;
    periodStart: string | null;
    periodEnd: string | null;
    includeSuperseded: boolean;
    artifactCount: number;
    sha256: string;
    sizeBytes: number;
    storageRef: string;
    createdBy: string;
    createdAt?: string;
  }): Promise<EvidenceExportDbRow>;
  getExport(tenantId: string, exportId: string): Promise<EvidenceExportDbRow | undefined>;
  listExports(tenantId: string): Promise<EvidenceExportDbRow[]>;
}

function nowIso(): string {
  return new Date().toISOString();
}

function nullable(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

export class SqliteEvidenceRepository implements EvidenceRepository {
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

  private readLinks(artifactIds: readonly string[]): Map<string, EvidenceLinkDbRow[]> {
    const out = new Map<string, EvidenceLinkDbRow[]>();
    if (artifactIds.length === 0) return out;
    const placeholders = artifactIds.map(() => "?").join(", ");
    const rows = this.db
      .prepare(
        `SELECT artifactId, frameworkId, controlId, checkId, findingId
         FROM evidence_links
         WHERE artifactId IN (${placeholders})
         ORDER BY frameworkId, controlId`,
      )
      .all(...artifactIds) as Row[];
    for (const row of rows) {
      const artifactId = String(row["artifactId"]);
      const list = out.get(artifactId) ?? [];
      list.push({
        artifactId,
        frameworkId: String(row["frameworkId"]),
        controlId: String(row["controlId"]),
        checkId: nullable(row["checkId"]),
        findingId: nullable(row["findingId"]),
      });
      out.set(artifactId, list);
    }
    return out;
  }

  private mapArtifact(row: Row, links: EvidenceLinkDbRow[]): EvidenceArtifactDbRow {
    return {
      id: String(row["id"]),
      tenantId: String(row["tenantId"]),
      filename: String(row["filename"]),
      title: String(row["title"]),
      description: String(row["description"] ?? ""),
      sha256: String(row["sha256"]),
      mediaType: String(row["mediaType"]),
      sizeBytes: Number(row["sizeBytes"] ?? 0),
      source: String(row["source"]),
      sourceRef: nullable(row["sourceRef"]),
      collectedAt: String(row["collectedAt"]),
      collectedBy: String(row["collectedBy"]),
      storageRef: String(row["storageRef"]),
      links,
    };
  }

  private mapPolicy(row: Row): EvidencePolicyDbRow {
    const rawRetention = Number(row["retentionDays"]);
    return {
      tenantId: String(row["tenantId"]),
      frameworkId: String(row["frameworkId"]),
      controlId: String(row["controlId"]),
      intervalDays: Number(row["intervalDays"]),
      retentionDays: Number.isFinite(rawRetention) && rawRetention > 0 ? rawRetention : 2190,
      updatedBy: String(row["updatedBy"]),
      updatedAt: String(row["updatedAt"]),
    };
  }

  private mapExport(row: Row): EvidenceExportDbRow {
    return {
      id: String(row["id"]),
      tenantId: String(row["tenantId"]),
      frameworkId: String(row["frameworkId"]),
      periodStart: nullable(row["periodStart"]),
      periodEnd: nullable(row["periodEnd"]),
      includeSuperseded: Number(row["includeSuperseded"] ?? 0) === 1,
      artifactCount: Number(row["artifactCount"] ?? 0),
      sha256: String(row["sha256"]),
      sizeBytes: Number(row["sizeBytes"] ?? 0),
      storageRef: String(row["storageRef"]),
      createdBy: String(row["createdBy"]),
      createdAt: String(row["createdAt"]),
    };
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

  async createArtifact(input: EvidenceArtifactCreateInput): Promise<EvidenceArtifactDbRow> {
    const id = input.id ?? randomUUID();
    const collectedAt = input.collectedAt ?? nowIso();

    const write = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO evidence_artifacts
             (id, tenantId, filename, title, description, sha256, mediaType, sizeBytes, source, sourceRef, collectedAt, collectedBy, storageRef)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.tenantId,
          input.filename,
          input.title,
          input.description,
          input.sha256,
          input.mediaType,
          input.sizeBytes,
          input.source,
          input.sourceRef,
          collectedAt,
          input.collectedBy,
          input.storageRef,
        );

      const insertLink = this.db.prepare(
        `INSERT OR IGNORE INTO evidence_links (artifactId, frameworkId, controlId, checkId, findingId)
         VALUES (?, ?, ?, ?, ?)`,
      );
      for (const link of input.links) {
        insertLink.run(id, link.frameworkId, link.controlId, link.checkId ?? null, link.findingId ?? null);
      }

      const row = this.db.prepare("SELECT * FROM evidence_artifacts WHERE id = ?").get(id) as Row;
      const links = this.readLinks([id]).get(id) ?? [];
      const created = this.mapArtifact(row, links);
      this.writeAudit(
        "evidence.artifact.store",
        input.tenantId,
        input.collectedBy,
        "evidence_artifact",
        id,
        null,
        { id, sha256: input.sha256, source: input.source, linksCount: links.length },
        collectedAt,
      );
      return created;
    });

    return write();
  }

  async addLinks(
    tenantId: string,
    artifactId: string,
    links: Array<{ frameworkId: string; controlId: string; checkId?: string | null; findingId?: string | null }>,
  ): Promise<EvidenceArtifactDbRow | undefined> {
    const existing = this.db
      .prepare("SELECT * FROM evidence_artifacts WHERE tenantId = ? AND id = ?")
      .get(tenantId, artifactId) as Row | undefined;
    if (!existing) return undefined;

    const write = this.db.transaction(() => {
      const insertLink = this.db.prepare(
        `INSERT OR IGNORE INTO evidence_links (artifactId, frameworkId, controlId, checkId, findingId)
         VALUES (?, ?, ?, ?, ?)`,
      );
      for (const link of links) {
        insertLink.run(artifactId, link.frameworkId, link.controlId, link.checkId ?? null, link.findingId ?? null);
      }
      return this.mapArtifact(existing, this.readLinks([artifactId]).get(artifactId) ?? []);
    });
    return write();
  }

  async getArtifact(tenantId: string, artifactId: string): Promise<EvidenceArtifactDbRow | undefined> {
    const row = this.db
      .prepare("SELECT * FROM evidence_artifacts WHERE tenantId = ? AND id = ?")
      .get(tenantId, artifactId) as Row | undefined;
    if (!row) return undefined;
    return this.mapArtifact(row, this.readLinks([artifactId]).get(artifactId) ?? []);
  }

  async findArtifactByHashAndSource(
    tenantId: string,
    sha256: string,
    source: string,
    sourceRef: string | null,
  ): Promise<EvidenceArtifactDbRow | undefined> {
    const row = (
      sourceRef === null
        ? this.db
            .prepare(
              "SELECT * FROM evidence_artifacts WHERE tenantId = ? AND sha256 = ? AND source = ? AND sourceRef IS NULL LIMIT 1",
            )
            .get(tenantId, sha256, source)
        : this.db
            .prepare(
              "SELECT * FROM evidence_artifacts WHERE tenantId = ? AND sha256 = ? AND source = ? AND sourceRef = ? LIMIT 1",
            )
            .get(tenantId, sha256, source, sourceRef)
    ) as Row | undefined;
    if (!row) return undefined;
    const id = String(row["id"]);
    return this.mapArtifact(row, this.readLinks([id]).get(id) ?? []);
  }

  async listArtifacts(
    tenantId: string,
    filter: { frameworkId?: string; controlId?: string; source?: string } = {},
  ): Promise<EvidenceArtifactDbRow[]> {
    const where: string[] = ["a.tenantId = ?"];
    const params: unknown[] = [tenantId];

    if (filter.source) {
      where.push("a.source = ?");
      params.push(filter.source);
    }
    if (filter.frameworkId && filter.controlId) {
      where.push(
        "EXISTS (SELECT 1 FROM evidence_links l WHERE l.artifactId = a.id AND l.frameworkId = ? AND l.controlId = ?)",
      );
      params.push(filter.frameworkId, filter.controlId);
    } else if (filter.frameworkId) {
      where.push("EXISTS (SELECT 1 FROM evidence_links l WHERE l.artifactId = a.id AND l.frameworkId = ?)");
      params.push(filter.frameworkId);
    } else if (filter.controlId) {
      where.push("EXISTS (SELECT 1 FROM evidence_links l WHERE l.artifactId = a.id AND l.controlId = ?)");
      params.push(filter.controlId);
    }

    const rows = this.db
      .prepare(`SELECT a.* FROM evidence_artifacts a WHERE ${where.join(" AND ")} ORDER BY a.collectedAt DESC, a.id DESC`)
      .all(...params) as Row[];

    const ids = rows.map((r) => String(r["id"]));
    const linksMap = this.readLinks(ids);
    return rows.map((r) => this.mapArtifact(r, linksMap.get(String(r["id"])) ?? []));
  }

  async listPolicies(tenantId: string): Promise<EvidencePolicyDbRow[]> {
    const rows = this.db
      .prepare("SELECT * FROM evidence_policies WHERE tenantId = ? ORDER BY frameworkId, controlId")
      .all(tenantId) as Row[];
    return rows.map((r) => this.mapPolicy(r));
  }

  async upsertPolicy(input: {
    tenantId: string;
    frameworkId: string;
    controlId: string;
    intervalDays: number;
    retentionDays?: number;
    actor: string;
    updatedAt?: string;
  }): Promise<EvidencePolicyDbRow> {
    const updatedAt = input.updatedAt ?? nowIso();
    const write = this.db.transaction(() => {
      const beforeRow = this.db
        .prepare("SELECT * FROM evidence_policies WHERE tenantId = ? AND frameworkId = ? AND controlId = ?")
        .get(input.tenantId, input.frameworkId, input.controlId) as Row | undefined;
      const before = beforeRow ? this.mapPolicy(beforeRow) : null;
      const retentionDays = input.retentionDays ?? before?.retentionDays ?? 2190;

      this.db
        .prepare(
          `INSERT INTO evidence_policies (tenantId, frameworkId, controlId, intervalDays, retentionDays, updatedBy, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(tenantId, frameworkId, controlId) DO UPDATE SET
             intervalDays = excluded.intervalDays,
             retentionDays = excluded.retentionDays,
             updatedBy = excluded.updatedBy,
             updatedAt = excluded.updatedAt`,
        )
        .run(
          input.tenantId,
          input.frameworkId,
          input.controlId,
          input.intervalDays,
          retentionDays,
          input.actor,
          updatedAt,
        );

      const afterRow = this.db
        .prepare("SELECT * FROM evidence_policies WHERE tenantId = ? AND frameworkId = ? AND controlId = ?")
        .get(input.tenantId, input.frameworkId, input.controlId) as Row;
      const after = this.mapPolicy(afterRow);

      this.writeAudit(
        "evidence.policy.update",
        input.tenantId,
        input.actor,
        "evidence_policy",
        `${input.frameworkId}/${input.controlId}`,
        before,
        after,
        updatedAt,
      );
      return after;
    });
    return write();
  }

  async createExport(input: {
    id?: string;
    tenantId: string;
    frameworkId: string;
    periodStart: string | null;
    periodEnd: string | null;
    includeSuperseded: boolean;
    artifactCount: number;
    sha256: string;
    sizeBytes: number;
    storageRef: string;
    createdBy: string;
    createdAt?: string;
  }): Promise<EvidenceExportDbRow> {
    const id = input.id ?? randomUUID();
    const createdAt = input.createdAt ?? nowIso();

    const write = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO evidence_exports
             (id, tenantId, frameworkId, periodStart, periodEnd, includeSuperseded, artifactCount, sha256, sizeBytes, storageRef, createdBy, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.tenantId,
          input.frameworkId,
          input.periodStart,
          input.periodEnd,
          input.includeSuperseded ? 1 : 0,
          input.artifactCount,
          input.sha256,
          input.sizeBytes,
          input.storageRef,
          input.createdBy,
          createdAt,
        );

      const row = this.db.prepare("SELECT * FROM evidence_exports WHERE id = ?").get(id) as Row;
      const created = this.mapExport(row);
      this.writeAudit(
        "evidence.export.create",
        input.tenantId,
        input.createdBy,
        "evidence_export",
        id,
        null,
        { id, frameworkId: input.frameworkId, artifactCount: input.artifactCount, sha256: input.sha256 },
        createdAt,
      );
      return created;
    });
    return write();
  }

  async getExport(tenantId: string, exportId: string): Promise<EvidenceExportDbRow | undefined> {
    const row = this.db
      .prepare("SELECT * FROM evidence_exports WHERE tenantId = ? AND id = ?")
      .get(tenantId, exportId) as Row | undefined;
    return row ? this.mapExport(row) : undefined;
  }

  async listExports(tenantId: string): Promise<EvidenceExportDbRow[]> {
    const rows = this.db
      .prepare("SELECT * FROM evidence_exports WHERE tenantId = ? ORDER BY createdAt DESC, id DESC")
      .all(tenantId) as Row[];
    return rows.map((r) => this.mapExport(r));
  }
}

export async function openSqliteEvidenceRepository(
  options: OpenSqliteRepositoryOptions,
): Promise<SqliteEvidenceRepository> {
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
    return new SqliteEvidenceRepository(db, applied);
  } catch (error) {
    db.close();
    throw error;
  }
}
