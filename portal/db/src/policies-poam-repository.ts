// Policy Documentation & POA&M repository (migration 0143_policies_and_poam.sql, EPIC-046).
//
// Manages per-tenant policy documents, immutable SHA-256-hashed published versions,
// policy-to-control mappings, and POA&M items with milestones. Every write appends
// an audit_events row with before/after JSON.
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

export interface PolicyControlLinkDbRow {
  frameworkId: string;
  controlId: string;
}

export interface PolicyVersionDbRow {
  id: string;
  documentId: string;
  versionNumber: number;
  body: string;
  sha256: string;
  approvedBy: string | null;
  approvedAt: string | null;
  evidenceArtifactId: string | null;
  approvalEvidenceArtifactId?: string | null;
  approvalNotes?: string | null;
  approvedRecordedBy?: string | null;
  createdBy: string;
  createdAt: string;
}

export interface PolicyDocumentDbRow {
  id: string;
  tenantId: string;
  templateId: string | null;
  title: string;
  category: string;
  state: string;
  owner: string | null;
  body: string;
  currentVersion: number;
  approvedBy: string | null;
  approvedAt: string | null;
  approvalEvidenceArtifactId?: string | null;
  approvalNotes?: string | null;
  approvedRecordedBy?: string | null;
  nextReviewDate: string | null;
  checkIds: string[];
  controls: PolicyControlLinkDbRow[];
  updatedBy: string;
  updatedAt: string;
  createdAt: string;
}

export interface PoamMilestoneDbRow {
  id: string;
  itemId: string;
  description: string;
  dueDate: string | null;
  doneAt: string | null;
}

export interface PoamItemDbRow {
  id: string;
  tenantId: string;
  frameworkId: string;
  controlId: string;
  controlTitle: string;
  weakness: string;
  remediationPlan: string;
  severity: string;
  state: string;
  owner: string | null;
  dueDate: string | null;
  remediationPlanId: string | null;
  evidenceArtifactId: string | null;
  closedAt: string | null;
  closedBy: string | null;
  milestones: PoamMilestoneDbRow[];
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
}

function nowIso(): string {
  return new Date().toISOString();
}

function nullable(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function parseStringArray(value: unknown): string[] {
  if (typeof value !== "string" || value === "") return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export class SqlitePoliciesPoamRepository {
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

  private readControls(docIds: readonly string[]): Map<string, PolicyControlLinkDbRow[]> {
    const out = new Map<string, PolicyControlLinkDbRow[]>();
    if (docIds.length === 0) return out;
    const placeholders = docIds.map(() => "?").join(", ");
    const rows = this.db
      .prepare(
        `SELECT documentId, frameworkId, controlId
         FROM policy_control_map
         WHERE documentId IN (${placeholders})
         ORDER BY frameworkId, controlId`,
      )
      .all(...docIds) as Row[];
    for (const r of rows) {
      const id = String(r["documentId"]);
      const list = out.get(id) ?? [];
      list.push({ frameworkId: String(r["frameworkId"]), controlId: String(r["controlId"]) });
      out.set(id, list);
    }
    return out;
  }

  private mapPolicy(row: Row, controls: PolicyControlLinkDbRow[]): PolicyDocumentDbRow {
    return {
      id: String(row["id"]),
      tenantId: String(row["tenantId"]),
      templateId: nullable(row["templateId"]),
      title: String(row["title"]),
      category: String(row["category"] ?? "Governance"),
      state: String(row["state"] ?? "draft"),
      owner: nullable(row["owner"]),
      body: String(row["body"] ?? ""),
      currentVersion: Number(row["currentVersion"] ?? 0),
      approvedBy: nullable(row["approvedBy"]),
      approvedAt: nullable(row["approvedAt"]),
      approvalEvidenceArtifactId: nullable(row["approvalEvidenceArtifactId"]),
      approvalNotes: nullable(row["approvalNotes"]),
      approvedRecordedBy: nullable(row["approvedRecordedBy"]),
      nextReviewDate: nullable(row["nextReviewDate"]),
      checkIds: parseStringArray(row["checkIds"]),
      controls,
      updatedBy: String(row["updatedBy"]),
      updatedAt: String(row["updatedAt"]),
      createdAt: String(row["createdAt"]),
    };
  }

  private mapVersion(row: Row): PolicyVersionDbRow {
    return {
      id: String(row["id"]),
      documentId: String(row["documentId"]),
      versionNumber: Number(row["versionNumber"]),
      body: String(row["body"]),
      sha256: String(row["sha256"]),
      approvedBy: nullable(row["approvedBy"]),
      approvedAt: nullable(row["approvedAt"]),
      evidenceArtifactId: nullable(row["evidenceArtifactId"]),
      approvalEvidenceArtifactId: nullable(row["approvalEvidenceArtifactId"]),
      approvalNotes: nullable(row["approvalNotes"]),
      approvedRecordedBy: nullable(row["approvedRecordedBy"]),
      createdBy: String(row["createdBy"]),
      createdAt: String(row["createdAt"]),
    };
  }

  async listPolicies(tenantId: string): Promise<PolicyDocumentDbRow[]> {
    const rows = this.db
      .prepare("SELECT * FROM policy_documents WHERE tenantId = ? ORDER BY title COLLATE NOCASE")
      .all(tenantId) as Row[];
    const controlsMap = this.readControls(rows.map((r) => String(r["id"])));
    return rows.map((r) => this.mapPolicy(r, controlsMap.get(String(r["id"])) ?? []));
  }

  async getPolicy(tenantId: string, docId: string): Promise<PolicyDocumentDbRow | undefined> {
    const row = this.db
      .prepare("SELECT * FROM policy_documents WHERE tenantId = ? AND id = ?")
      .get(tenantId, docId) as Row | undefined;
    if (!row) return undefined;
    return this.mapPolicy(row, this.readControls([docId]).get(docId) ?? []);
  }

  async listVersions(documentId: string): Promise<PolicyVersionDbRow[]> {
    const rows = this.db
      .prepare("SELECT * FROM policy_versions WHERE documentId = ? ORDER BY versionNumber DESC")
      .all(documentId) as Row[];
    return rows.map((r) => this.mapVersion(r));
  }

  async countVersionsByDoc(tenantId: string): Promise<Map<string, number>> {
    const rows = this.db
      .prepare(
        `SELECT v.documentId, COUNT(*) AS cnt
         FROM policy_versions v
         JOIN policy_documents d ON d.id = v.documentId
         WHERE d.tenantId = ?
         GROUP BY v.documentId`,
      )
      .all(tenantId) as Array<{ documentId: string; cnt: number }>;
    return new Map(rows.map((r) => [String(r.documentId), Number(r.cnt)]));
  }

  async createPolicy(input: {
    id?: string;
    tenantId: string;
    templateId: string | null;
    title: string;
    category: string;
    owner: string | null;
    body: string;
    nextReviewDate: string | null;
    checkIds: readonly string[];
    controls: readonly PolicyControlLinkDbRow[];
    actor: string;
    timestamp?: string;
  }): Promise<PolicyDocumentDbRow> {
    const id = input.id ?? randomUUID();
    const ts = input.timestamp ?? nowIso();

    const write = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO policy_documents
             (id, tenantId, templateId, title, category, state, owner, body, currentVersion, approvedBy, approvedAt, nextReviewDate, checkIds, updatedBy, updatedAt, createdAt)
           VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, 0, NULL, NULL, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.tenantId,
          input.templateId,
          input.title,
          input.category,
          input.owner,
          input.body,
          input.nextReviewDate,
          JSON.stringify(input.checkIds),
          input.actor,
          ts,
          ts,
        );

      const insControl = this.db.prepare(
        "INSERT OR IGNORE INTO policy_control_map (documentId, frameworkId, controlId) VALUES (?, ?, ?)",
      );
      for (const c of input.controls) {
        insControl.run(id, c.frameworkId, c.controlId);
      }

      const row = this.db.prepare("SELECT * FROM policy_documents WHERE id = ?").get(id) as Row;
      const created = this.mapPolicy(row, this.readControls([id]).get(id) ?? []);
      this.writeAudit(
        "policy.document.create",
        input.tenantId,
        input.actor,
        "policy_document",
        id,
        null,
        { id, title: input.title, templateId: input.templateId },
        ts,
      );
      return created;
    });
    return write();
  }

  async updatePolicy(input: {
    tenantId: string;
    docId: string;
    title?: string;
    category?: string;
    state?: string;
    owner?: string | null;
    body?: string;
    nextReviewDate?: string | null;
    checkIds?: readonly string[];
    controls?: readonly PolicyControlLinkDbRow[];
    actor: string;
    timestamp?: string;
  }): Promise<PolicyDocumentDbRow | undefined> {
    const existing = await this.getPolicy(input.tenantId, input.docId);
    if (!existing) return undefined;
    const ts = input.timestamp ?? nowIso();

    const write = this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE policy_documents SET
             title = ?,
             category = ?,
             state = ?,
             owner = ?,
             body = ?,
             nextReviewDate = ?,
             checkIds = ?,
             updatedBy = ?,
             updatedAt = ?
           WHERE tenantId = ? AND id = ?`,
        )
        .run(
          input.title ?? existing.title,
          input.category ?? existing.category,
          input.state ?? existing.state,
          input.owner !== undefined ? input.owner : existing.owner,
          input.body ?? existing.body,
          input.nextReviewDate !== undefined ? input.nextReviewDate : existing.nextReviewDate,
          JSON.stringify(input.checkIds ?? existing.checkIds),
          input.actor,
          ts,
          input.tenantId,
          input.docId,
        );

      if (input.controls !== undefined) {
        this.db.prepare("DELETE FROM policy_control_map WHERE documentId = ?").run(input.docId);
        const ins = this.db.prepare(
          "INSERT OR IGNORE INTO policy_control_map (documentId, frameworkId, controlId) VALUES (?, ?, ?)",
        );
        for (const c of input.controls) {
          ins.run(input.docId, c.frameworkId, c.controlId);
        }
      }

      const row = this.db.prepare("SELECT * FROM policy_documents WHERE id = ?").get(input.docId) as Row;
      const after = this.mapPolicy(row, this.readControls([input.docId]).get(input.docId) ?? []);
      this.writeAudit(
        "policy.document.update",
        input.tenantId,
        input.actor,
        "policy_document",
        input.docId,
        { title: existing.title, state: existing.state, owner: existing.owner },
        { title: after.title, state: after.state, owner: after.owner },
        ts,
      );
      return after;
    });
    return write();
  }

  async publishPolicy(input: {
    tenantId: string;
    docId: string;
    approvedBy: string;
    approvedAt: string;
    nextReviewDate: string;
    sha256: string;
    evidenceArtifactId: string | null;
    approvalEvidenceArtifactId?: string | null;
    approvalNotes?: string | null;
    approvedRecordedBy?: string | null;
    actor: string;
    timestamp?: string;
  }): Promise<{ document: PolicyDocumentDbRow; version: PolicyVersionDbRow } | undefined> {
    const existing = await this.getPolicy(input.tenantId, input.docId);
    if (!existing) return undefined;
    const ts = input.timestamp ?? nowIso();
    const approvalEvidenceArtifactId = input.approvalEvidenceArtifactId ?? null;
    const approvalNotes = input.approvalNotes ?? null;
    const approvedRecordedBy = input.approvedRecordedBy ?? input.actor;

    const write = this.db.transaction(() => {
      const nextVer = existing.currentVersion + 1;
      const verId = randomUUID();
      this.db
        .prepare(
          `INSERT INTO policy_versions
             (id, documentId, versionNumber, body, sha256, approvedBy, approvedAt, evidenceArtifactId, approvalEvidenceArtifactId, approvalNotes, approvedRecordedBy, createdBy, createdAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          verId,
          input.docId,
          nextVer,
          existing.body,
          input.sha256,
          input.approvedBy,
          input.approvedAt,
          input.evidenceArtifactId,
          approvalEvidenceArtifactId,
          approvalNotes,
          approvedRecordedBy,
          input.actor,
          ts,
        );

      this.db
        .prepare(
          `UPDATE policy_documents SET
             state = 'published',
             currentVersion = ?,
             approvedBy = ?,
             approvedAt = ?,
             approvalEvidenceArtifactId = ?,
             approvalNotes = ?,
             approvedRecordedBy = ?,
             nextReviewDate = ?,
             updatedBy = ?,
             updatedAt = ?
           WHERE tenantId = ? AND id = ?`,
        )
        .run(
          nextVer,
          input.approvedBy,
          input.approvedAt,
          approvalEvidenceArtifactId,
          approvalNotes,
          approvedRecordedBy,
          input.nextReviewDate,
          input.actor,
          ts,
          input.tenantId,
          input.docId,
        );

      const docRow = this.db.prepare("SELECT * FROM policy_documents WHERE id = ?").get(input.docId) as Row;
      const verRow = this.db.prepare("SELECT * FROM policy_versions WHERE id = ?").get(verId) as Row;
      const document = this.mapPolicy(docRow, this.readControls([input.docId]).get(input.docId) ?? []);
      const version = this.mapVersion(verRow);
      this.writeAudit(
        "policy.document.publish",
        input.tenantId,
        input.actor,
        "policy_document",
        input.docId,
        { state: existing.state, version: existing.currentVersion },
        {
          state: "published",
          version: nextVer,
          approvedBy: input.approvedBy,
          approvedRecordedBy,
          approvalEvidenceArtifactId,
          sha256: input.sha256,
        },
        ts,
      );
      return { document, version };
    });
    return write();
  }

  // --- POA&M ---

  private readMilestones(itemIds: readonly string[]): Map<string, PoamMilestoneDbRow[]> {
    const out = new Map<string, PoamMilestoneDbRow[]>();
    if (itemIds.length === 0) return out;
    const placeholders = itemIds.map(() => "?").join(", ");
    const rows = this.db
      .prepare(
        `SELECT id, itemId, description, dueDate, doneAt
         FROM poam_milestones
         WHERE itemId IN (${placeholders})
         ORDER BY dueDate ASC, id ASC`,
      )
      .all(...itemIds) as Row[];
    for (const r of rows) {
      const id = String(r["itemId"]);
      const list = out.get(id) ?? [];
      list.push({
        id: String(r["id"]),
        itemId: id,
        description: String(r["description"]),
        dueDate: nullable(r["dueDate"]),
        doneAt: nullable(r["doneAt"]),
      });
      out.set(id, list);
    }
    return out;
  }

  private mapPoam(row: Row, milestones: PoamMilestoneDbRow[]): PoamItemDbRow {
    return {
      id: String(row["id"]),
      tenantId: String(row["tenantId"]),
      frameworkId: String(row["frameworkId"]),
      controlId: String(row["controlId"]),
      controlTitle: String(row["controlTitle"] ?? ""),
      weakness: String(row["weakness"]),
      remediationPlan: String(row["remediationPlan"] ?? ""),
      severity: String(row["severity"] ?? "medium"),
      state: String(row["state"] ?? "open"),
      owner: nullable(row["owner"]),
      dueDate: nullable(row["dueDate"]),
      remediationPlanId: nullable(row["remediationPlanId"]),
      evidenceArtifactId: nullable(row["evidenceArtifactId"]),
      closedAt: nullable(row["closedAt"]),
      closedBy: nullable(row["closedBy"]),
      milestones,
      createdBy: String(row["createdBy"]),
      createdAt: String(row["createdAt"]),
      updatedBy: String(row["updatedBy"]),
      updatedAt: String(row["updatedAt"]),
    };
  }

  async listPoamItems(tenantId: string): Promise<PoamItemDbRow[]> {
    const rows = this.db
      .prepare("SELECT * FROM poam_items WHERE tenantId = ? ORDER BY dueDate ASC, createdAt DESC")
      .all(tenantId) as Row[];
    const milestonesMap = this.readMilestones(rows.map((r) => String(r["id"])));
    return rows.map((r) => this.mapPoam(r, milestonesMap.get(String(r["id"])) ?? []));
  }

  async getPoamItem(tenantId: string, itemId: string): Promise<PoamItemDbRow | undefined> {
    const row = this.db
      .prepare("SELECT * FROM poam_items WHERE tenantId = ? AND id = ?")
      .get(tenantId, itemId) as Row | undefined;
    if (!row) return undefined;
    return this.mapPoam(row, this.readMilestones([itemId]).get(itemId) ?? []);
  }

  async createPoamItem(input: {
    id?: string;
    tenantId: string;
    frameworkId: string;
    controlId: string;
    controlTitle: string;
    weakness: string;
    remediationPlan: string;
    severity: string;
    owner: string | null;
    dueDate: string | null;
    remediationPlanId?: string | null;
    milestones?: ReadonlyArray<{ description: string; dueDate?: string | null }>;
    actor: string;
    timestamp?: string;
  }): Promise<PoamItemDbRow> {
    const id = input.id ?? randomUUID();
    const ts = input.timestamp ?? nowIso();

    const write = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO poam_items
             (id, tenantId, frameworkId, controlId, controlTitle, weakness, remediationPlan, severity, state, owner, dueDate, remediationPlanId, evidenceArtifactId, closedAt, closedBy, createdBy, createdAt, updatedBy, updatedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, NULL, NULL, NULL, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.tenantId,
          input.frameworkId,
          input.controlId,
          input.controlTitle,
          input.weakness,
          input.remediationPlan,
          input.severity,
          input.owner,
          input.dueDate,
          input.remediationPlanId ?? null,
          input.actor,
          ts,
          input.actor,
          ts,
        );

      const insMilestone = this.db.prepare(
        "INSERT INTO poam_milestones (id, itemId, description, dueDate, doneAt) VALUES (?, ?, ?, ?, NULL)",
      );
      for (const m of input.milestones ?? []) {
        insMilestone.run(randomUUID(), id, m.description, m.dueDate ?? null);
      }

      const row = this.db.prepare("SELECT * FROM poam_items WHERE id = ?").get(id) as Row;
      const created = this.mapPoam(row, this.readMilestones([id]).get(id) ?? []);
      this.writeAudit(
        "poam.item.create",
        input.tenantId,
        input.actor,
        "poam_item",
        id,
        null,
        { id, frameworkId: input.frameworkId, controlId: input.controlId, severity: input.severity },
        ts,
      );
      return created;
    });
    return write();
  }

  async updatePoamItem(input: {
    tenantId: string;
    itemId: string;
    weakness?: string;
    remediationPlan?: string;
    severity?: string;
    state?: string;
    owner?: string | null;
    dueDate?: string | null;
    remediationPlanId?: string | null;
    evidenceArtifactId?: string | null;
    milestones?: ReadonlyArray<{ id?: string; description: string; dueDate?: string | null; doneAt?: string | null }>;
    actor: string;
    timestamp?: string;
  }): Promise<PoamItemDbRow | undefined> {
    const existing = await this.getPoamItem(input.tenantId, input.itemId);
    if (!existing) return undefined;
    const ts = input.timestamp ?? nowIso();

    const nextState = input.state ?? existing.state;
    const closedAt = nextState === "closed" ? (existing.closedAt ?? ts) : null;
    const closedBy = nextState === "closed" ? (existing.closedBy ?? input.actor) : null;

    const write = this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE poam_items SET
             weakness = ?,
             remediationPlan = ?,
             severity = ?,
             state = ?,
             owner = ?,
             dueDate = ?,
             remediationPlanId = ?,
             evidenceArtifactId = ?,
             closedAt = ?,
             closedBy = ?,
             updatedBy = ?,
             updatedAt = ?
           WHERE tenantId = ? AND id = ?`,
        )
        .run(
          input.weakness ?? existing.weakness,
          input.remediationPlan ?? existing.remediationPlan,
          input.severity ?? existing.severity,
          nextState,
          input.owner !== undefined ? input.owner : existing.owner,
          input.dueDate !== undefined ? input.dueDate : existing.dueDate,
          input.remediationPlanId !== undefined ? input.remediationPlanId : existing.remediationPlanId,
          input.evidenceArtifactId !== undefined ? input.evidenceArtifactId : existing.evidenceArtifactId,
          closedAt,
          closedBy,
          input.actor,
          ts,
          input.tenantId,
          input.itemId,
        );

      if (input.milestones !== undefined) {
        this.db.prepare("DELETE FROM poam_milestones WHERE itemId = ?").run(input.itemId);
        const ins = this.db.prepare(
          "INSERT INTO poam_milestones (id, itemId, description, dueDate, doneAt) VALUES (?, ?, ?, ?, ?)",
        );
        for (const m of input.milestones) {
          ins.run(m.id ?? randomUUID(), input.itemId, m.description, m.dueDate ?? null, m.doneAt ?? null);
        }
      }

      const row = this.db.prepare("SELECT * FROM poam_items WHERE id = ?").get(input.itemId) as Row;
      const after = this.mapPoam(row, this.readMilestones([input.itemId]).get(input.itemId) ?? []);
      this.writeAudit(
        "poam.item.update",
        input.tenantId,
        input.actor,
        "poam_item",
        input.itemId,
        { state: existing.state, dueDate: existing.dueDate, owner: existing.owner },
        { state: after.state, dueDate: after.dueDate, owner: after.owner },
        ts,
      );
      return after;
    });
    return write();
  }
}

export async function openSqlitePoliciesPoamRepository(
  options: OpenSqliteRepositoryOptions,
): Promise<SqlitePoliciesPoamRepository> {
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
    return new SqlitePoliciesPoamRepository(db, applied);
  } catch (error) {
    db.close();
    throw error;
  }
}
