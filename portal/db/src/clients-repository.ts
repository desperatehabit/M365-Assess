// First-class MSP Clients repository (migration 0153_clients.sql).
//
// Manages top-level MSP Client profiles (1 Client -> 0..N M365 Tenants),
// tenant-to-client links with enclave/role metadata, per-framework M365 tenant
// scoping (e.g., Commercial + GCC High for CIS v8, GCC High only for CMMC L2),
// and cross-table client summary counts. Every mutation appends an audit_events row.
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import type {
  ClientDetailView,
  ClientFrameworkScopeRecord,
  ClientRecord,
  ClientSite,
  ClientStatus,
  ClientSummaryCounts,
  ClientTenantLink,
  ClientTenantRole,
} from "@m365-assess/contracts/clients";
import { SchemaVersionError } from "./repository.js";
import {
  SCHEMA_VERSIONS_TABLE,
  loadMigrations,
  runMigrations,
  type OpenSqliteRepositoryOptions,
} from "./sqlite-repository.js";

type Row = Record<string, unknown>;

export interface ClientListOptions {
  status?: ClientStatus;
  search?: string;
  includeDeleted?: boolean;
}

export interface ClientCreateInput {
  id?: string;
  displayName: string;
  legalName?: string | null;
  status?: ClientStatus;
  serviceTier?: string | null;
  industry?: string | null;
  primaryContactName?: string | null;
  primaryContactEmail?: string | null;
  primaryContactPhone?: string | null;
  securityContactName?: string | null;
  securityContactEmail?: string | null;
  defaultPolicyApproverName?: string | null;
  defaultPolicyApproverTitle?: string | null;
  sites?: readonly ClientSite[];
  tags?: readonly string[];
  notes?: string;
  actor: string;
  timestamp?: string;
}

export interface ClientUpdateInput {
  displayName?: string;
  legalName?: string | null;
  status?: ClientStatus;
  serviceTier?: string | null;
  industry?: string | null;
  primaryContactName?: string | null;
  primaryContactEmail?: string | null;
  primaryContactPhone?: string | null;
  securityContactName?: string | null;
  securityContactEmail?: string | null;
  defaultPolicyApproverName?: string | null;
  defaultPolicyApproverTitle?: string | null;
  sites?: readonly ClientSite[];
  tags?: readonly string[];
  notes?: string;
  actor: string;
  timestamp?: string;
}

export interface ClientTenantLinkInput {
  clientId: string;
  tenantId: string;
  label?: string;
  role?: ClientTenantRole;
  isPrimary?: boolean;
  inComplianceScope?: boolean;
  isCuiBoundary?: boolean;
  actor: string;
  timestamp?: string;
}

export interface ClientFrameworkScopeInput {
  clientId: string;
  frameworkId: string;
  tenantIds: readonly string[];
  enclaveOnly: boolean;
  actor: string;
  timestamp?: string;
}

export interface ClientsRepository {
  readonly schemaVersion: number;
  close(): void;
  listClients(options?: ClientListOptions): ClientDetailView[];
  getClient(clientId: string, options?: { includeDeleted?: boolean }): ClientDetailView | undefined;
  findClientByTenantId(tenantId: string): ClientDetailView | undefined;
  createClient(input: ClientCreateInput): ClientDetailView;
  updateClient(clientId: string, input: ClientUpdateInput): ClientDetailView | undefined;
  softDeleteClient(clientId: string, actor: string, timestamp?: string): boolean;
  listClientTenants(clientId: string): ClientTenantLink[];
  linkTenant(input: ClientTenantLinkInput): ClientTenantLink;
  unlinkTenant(clientId: string, tenantId: string, actor: string, timestamp?: string): boolean;
  listFrameworkScopes(clientId: string): ClientFrameworkScopeRecord[];
  upsertFrameworkScope(input: ClientFrameworkScopeInput): ClientFrameworkScopeRecord;
  deleteFrameworkScope(clientId: string, frameworkId: string, actor: string, timestamp?: string): boolean;
  resolveInScopeTenantIds(clientId: string, frameworkId?: string): string[];
  getClientSummaryCounts(clientId: string): ClientSummaryCounts;
  /** True when `clientId` names a live (not soft-deleted) client. Cheap: no hydration. */
  clientExists(clientId: string): boolean;
  /** The live client that owns an M365 tenant, if any. Cheap: no hydration. */
  findOwningClientId(tenantId: string): string | undefined;
  /** Moves a linked tenant's client-level compliance rows onto the client (see migration 0154). */
  adoptTenantComplianceData(clientId: string, tenantId: string): ComplianceAdoptionResult;
}

/**
 * Tables whose scope key is client-level once a tenant belongs to a client (migration 0154).
 * Child tables keyed by a parent row ID follow their parent and are not listed.
 */
export const CLIENT_SCOPED_COMPLIANCE_TABLES: readonly { readonly table: string; readonly column: string }[] =
  Object.freeze([
    { table: "ssp_profiles", column: "tenantId" },
    { table: "ssp_practice_responses", column: "tenantId" },
    { table: "ssp_objective_responses", column: "tenantId" },
    { table: "tenant_environment_profile", column: "tenantId" },
    { table: "framework_control_decisions", column: "tenantId" },
    { table: "tenant_framework_enrolments", column: "tenantId" },
    { table: "evidence_artifacts", column: "tenantId" },
    { table: "evidence_policies", column: "tenantId" },
    { table: "evidence_exports", column: "tenantId" },
    { table: "policy_documents", column: "tenantId" },
    { table: "poam_items", column: "tenantId" },
  ]);

export interface ComplianceAdoptionResult {
  /** Rows moved from the tenant key to the client key, per table. */
  readonly moved: Readonly<Record<string, number>>;
  /** Rows left under the tenant key because the client already held the same key. */
  readonly retained: Readonly<Record<string, number>>;
}

/**
 * Catalog framework IDs (src/M365-Assess/controls/frameworks/*.json) for IDs that earlier
 * builds stored or looked up. Client Hub saved `cis-m365`; SSP looked up `cmmc-2.0-l2`.
 */
const FRAMEWORK_ID_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  "cis-m365": "cis-m365-v6",
  "cmmc-2.0-l2": "cmmc",
  "cmmc-l2": "cmmc",
});

/** Maps a legacy or aliased framework ID onto its catalog ID; other IDs pass through trimmed. */
export function canonicalFrameworkId(frameworkId: string): string {
  const trimmed = frameworkId.trim();
  return FRAMEWORK_ID_ALIASES[trimmed.toLowerCase()] ?? trimmed;
}

function nowIso(): string {
  return new Date().toISOString();
}

function nullable(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function parseSites(raw: unknown): ClientSite[] {
  if (typeof raw !== "string" || raw.trim().length === 0) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: ClientSite[] = [];
    for (const item of parsed) {
      if (item && typeof item === "object" && typeof (item as Record<string, unknown>)["name"] === "string") {
        const obj = item as Record<string, unknown>;
        out.push({
          id: typeof obj["id"] === "string" && obj["id"].trim().length > 0 ? obj["id"] : randomUUID(),
          name: String(obj["name"]).trim(),
          address: typeof obj["address"] === "string" ? obj["address"] : null,
          cityState: typeof obj["cityState"] === "string" ? obj["cityState"] : null,
          isPrimary: Boolean(obj["isPrimary"]),
          notes: typeof obj["notes"] === "string" ? obj["notes"] : null,
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

function parseStringArray(raw: unknown): string[] {
  if (typeof raw !== "string" || raw.trim().length === 0) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

export class ClientTenantAlreadyLinkedError extends Error {
  readonly code = "client.tenant_already_linked";
  readonly existingClientId: string;

  constructor(tenantId: string, existingClientId: string) {
    super(`Tenant '${tenantId}' is already linked to client '${existingClientId}'.`);
    this.name = "ClientTenantAlreadyLinkedError";
    this.existingClientId = existingClientId;
  }
}

export class SqliteClientsRepository implements ClientsRepository {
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

  private mapClient(row: Row): ClientRecord {
    return {
      id: String(row["id"]),
      displayName: String(row["display_name"]),
      legalName: nullable(row["legal_name"]),
      status: String(row["status"] ?? "active") as ClientStatus,
      serviceTier: nullable(row["service_tier"]),
      industry: nullable(row["industry"]),
      primaryContactName: nullable(row["primary_contact_name"]),
      primaryContactEmail: nullable(row["primary_contact_email"]),
      primaryContactPhone: nullable(row["primary_contact_phone"]),
      securityContactName: nullable(row["security_contact_name"]),
      securityContactEmail: nullable(row["security_contact_email"]),
      defaultPolicyApproverName: nullable(row["default_policy_approver_name"]),
      defaultPolicyApproverTitle: nullable(row["default_policy_approver_title"]),
      sites: parseSites(row["sites_json"]),
      tags: parseStringArray(row["tags_json"]),
      notes: String(row["notes"] ?? ""),
      createdBy: String(row["created_by"]),
      createdAt: String(row["created_at"]),
      updatedAt: String(row["updated_at"]),
      deletedAt: nullable(row["deleted_at"]),
    };
  }

  private mapTenantLink(row: Row): ClientTenantLink {
    return {
      clientId: String(row["client_id"]),
      tenantId: String(row["tenant_id"]),
      label: String(row["label"] ?? ""),
      role: String(row["role"] ?? "primary") as ClientTenantRole,
      isPrimary: Number(row["is_primary"] ?? 0) === 1,
      inComplianceScope: Number(row["in_compliance_scope"] ?? 1) === 1,
      isCuiBoundary: Number(row["is_cui_boundary"] ?? 0) === 1,
      linkedBy: String(row["linked_by"]),
      linkedAt: String(row["linked_at"]),
      updatedAt: String(row["updated_at"]),
      displayName: nullable(row["tenant_display_name"]),
      defaultDomain: nullable(row["tenant_default_domain"]),
      initialDomain: nullable(row["tenant_initial_domain"]),
      environment: nullable(row["tenant_environment"]),
      tenantStatus: nullable(row["tenant_status"]),
    };
  }

  private mapFrameworkScope(row: Row): ClientFrameworkScopeRecord {
    return {
      clientId: String(row["client_id"]),
      frameworkId: String(row["framework_id"]),
      tenantIds: parseStringArray(row["tenant_ids_json"]),
      enclaveOnly: Number(row["enclave_only"] ?? 0) === 1,
      updatedBy: String(row["updated_by"]),
      updatedAt: String(row["updated_at"]),
    };
  }

  private writeAudit(
    action: string,
    clientId: string,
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
        clientId,
        action,
        targetType,
        targetId,
        before === undefined || before === null ? null : JSON.stringify(before),
        after === undefined || after === null ? null : JSON.stringify(after),
        timestamp,
      );
  }

  private countForScopes(table: string, col: string, scopeIds: readonly string[], extraWhere = ""): number {
    if (scopeIds.length === 0) return 0;
    const placeholders = scopeIds.map(() => "?").join(", ");
    const whereClause = extraWhere ? ` AND (${extraWhere})` : "";
    const row = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM ${table} WHERE ${col} IN (${placeholders})${whereClause}`)
      .get(...scopeIds) as { cnt?: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  /**
   * Scope IDs that hold data for this client: always includes `clientId`, plus
   * any legacy 1:1 backfilled tenant ID (`cli_<tenantId>` -> `<tenantId>`) so
   * existing single-tenant records remain visible seamlessly.
   */
  private legacyScopeIds(clientId: string, linkedTenants: readonly ClientTenantLink[]): string[] {
    const ids = new Set<string>([clientId]);
    if (clientId.startsWith("cli_")) {
      const legacyId = clientId.slice(4);
      if (linkedTenants.some((t) => t.tenantId === legacyId)) {
        ids.add(legacyId);
      }
    }
    return [...ids];
  }

  getClientSummaryCounts(clientId: string): ClientSummaryCounts {
    const tenants = this.listClientTenants(clientId);
    const scopeIds = this.legacyScopeIds(clientId, tenants);
    return {
      tenantCount: tenants.length,
      deviceCount: this.countForScopes("fleet_devices", "tenant_id", scopeIds),
      agentCount: this.countForScopes("portal_agents", "tenant_id", scopeIds),
      activeAgentCount: this.countForScopes("portal_agents", "tenant_id", scopeIds, "state = 'active'"),
      rmmMapCount: this.countForScopes("rmm_client_maps", "tenant_id", scopeIds),
      enrolledFrameworkCount: this.countForScopes("tenant_framework_enrolments", "tenantId", scopeIds),
      policyCount: this.countForScopes("policy_documents", "tenantId", scopeIds),
      openPoamCount: this.countForScopes("poam_items", "tenantId", scopeIds, "state IN ('open', 'in-progress')"),
      evidenceCount: this.countForScopes("evidence_artifacts", "tenantId", scopeIds),
    };
  }

  private hydrateClient(row: Row): ClientDetailView {
    const base = this.mapClient(row);
    const tenants = this.listClientTenants(base.id);
    const frameworkScopes = this.listFrameworkScopes(base.id);
    const counts = this.getClientSummaryCounts(base.id);
    return {
      ...base,
      tenants,
      frameworkScopes,
      counts,
    };
  }

  listClients(options: ClientListOptions = {}): ClientDetailView[] {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (!options.includeDeleted) {
      conditions.push("deleted_at IS NULL");
    }
    if (options.status) {
      conditions.push("status = ?");
      params.push(options.status);
    }
    if (options.search && options.search.trim().length > 0) {
      const q = `%${options.search.trim().toLowerCase()}%`;
      conditions.push(
        "(lower(display_name) LIKE ? OR lower(COALESCE(legal_name, '')) LIKE ? OR lower(COALESCE(industry, '')) LIKE ? OR lower(id) LIKE ?)",
      );
      params.push(q, q, q, q);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const rows = this.db
      .prepare(`SELECT * FROM clients ${where} ORDER BY lower(display_name) ASC, created_at ASC`)
      .all(...params) as Row[];
    return rows.map((r) => this.hydrateClient(r));
  }

  getClient(clientId: string, options: { includeDeleted?: boolean } = {}): ClientDetailView | undefined {
    const where = options.includeDeleted ? "id = ?" : "id = ? AND deleted_at IS NULL";
    const row = this.db.prepare(`SELECT * FROM clients WHERE ${where}`).get(clientId) as Row | undefined;
    return row ? this.hydrateClient(row) : undefined;
  }

  findClientByTenantId(tenantId: string): ClientDetailView | undefined {
    const link = this.db
      .prepare(
        `SELECT ct.client_id
         FROM client_tenants ct
         INNER JOIN clients c ON c.id = ct.client_id
         WHERE ct.tenant_id = ? AND c.deleted_at IS NULL`,
      )
      .get(tenantId) as { client_id?: string } | undefined;
    if (!link?.client_id) return undefined;
    return this.getClient(link.client_id);
  }

  createClient(input: ClientCreateInput): ClientDetailView {
    const id = input.id && input.id.trim().length > 0 ? input.id.trim() : `cli_${randomUUID()}`;
    const timestamp = input.timestamp ?? nowIso();
    const sites = (input.sites ?? []).map((s) => ({
      id: s.id && s.id.trim().length > 0 ? s.id.trim() : randomUUID(),
      name: s.name.trim(),
      address: s.address ?? null,
      cityState: s.cityState ?? null,
      isPrimary: Boolean(s.isPrimary),
      notes: s.notes ?? null,
    }));
    const tags = [...new Set((input.tags ?? []).map((t) => t.trim()).filter(Boolean))];

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO clients (
             id, display_name, legal_name, status, service_tier, industry,
             primary_contact_name, primary_contact_email, primary_contact_phone,
             security_contact_name, security_contact_email,
             default_policy_approver_name, default_policy_approver_title,
             sites_json, tags_json, notes,
             created_by, created_at, updated_at, deleted_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        )
        .run(
          id,
          input.displayName.trim(),
          input.legalName ?? null,
          input.status ?? "active",
          input.serviceTier ?? null,
          input.industry ?? null,
          input.primaryContactName ?? null,
          input.primaryContactEmail ?? null,
          input.primaryContactPhone ?? null,
          input.securityContactName ?? null,
          input.securityContactEmail ?? null,
          input.defaultPolicyApproverName ?? null,
          input.defaultPolicyApproverTitle ?? null,
          JSON.stringify(sites),
          JSON.stringify(tags),
          input.notes ?? "",
          input.actor,
          timestamp,
          timestamp,
        );
      const created = this.getClient(id)!;
      this.writeAudit("client.create", id, input.actor, "client", id, null, created, timestamp);
      return created;
    });
    return tx();
  }

  updateClient(clientId: string, input: ClientUpdateInput): ClientDetailView | undefined {
    const timestamp = input.timestamp ?? nowIso();
    const tx = this.db.transaction(() => {
      const before = this.getClient(clientId);
      if (!before) return undefined;

      const sites =
        input.sites !== undefined
          ? input.sites.map((s) => ({
              id: s.id && s.id.trim().length > 0 ? s.id.trim() : randomUUID(),
              name: s.name.trim(),
              address: s.address ?? null,
              cityState: s.cityState ?? null,
              isPrimary: Boolean(s.isPrimary),
              notes: s.notes ?? null,
            }))
          : before.sites;
      const tags =
        input.tags !== undefined
          ? [...new Set(input.tags.map((t) => t.trim()).filter(Boolean))]
          : before.tags;

      this.db
        .prepare(
          `UPDATE clients SET
             display_name = ?,
             legal_name = ?,
             status = ?,
             service_tier = ?,
             industry = ?,
             primary_contact_name = ?,
             primary_contact_email = ?,
             primary_contact_phone = ?,
             security_contact_name = ?,
             security_contact_email = ?,
             default_policy_approver_name = ?,
             default_policy_approver_title = ?,
             sites_json = ?,
             tags_json = ?,
             notes = ?,
             updated_at = ?
           WHERE id = ? AND deleted_at IS NULL`,
        )
        .run(
          input.displayName !== undefined ? input.displayName.trim() : before.displayName,
          input.legalName !== undefined ? input.legalName : before.legalName,
          input.status !== undefined ? input.status : before.status,
          input.serviceTier !== undefined ? input.serviceTier : before.serviceTier,
          input.industry !== undefined ? input.industry : before.industry,
          input.primaryContactName !== undefined ? input.primaryContactName : before.primaryContactName,
          input.primaryContactEmail !== undefined ? input.primaryContactEmail : before.primaryContactEmail,
          input.primaryContactPhone !== undefined ? input.primaryContactPhone : before.primaryContactPhone,
          input.securityContactName !== undefined ? input.securityContactName : before.securityContactName,
          input.securityContactEmail !== undefined ? input.securityContactEmail : before.securityContactEmail,
          input.defaultPolicyApproverName !== undefined
            ? input.defaultPolicyApproverName
            : before.defaultPolicyApproverName,
          input.defaultPolicyApproverTitle !== undefined
            ? input.defaultPolicyApproverTitle
            : before.defaultPolicyApproverTitle,
          JSON.stringify(sites),
          JSON.stringify(tags),
          input.notes !== undefined ? input.notes : before.notes,
          timestamp,
          clientId,
        );

      const after = this.getClient(clientId)!;
      this.writeAudit("client.update", clientId, input.actor, "client", clientId, before, after, timestamp);
      return after;
    });
    return tx();
  }

  softDeleteClient(clientId: string, actor: string, timestamp = nowIso()): boolean {
    const tx = this.db.transaction(() => {
      const before = this.getClient(clientId);
      if (!before) return false;
      const result = this.db
        .prepare("UPDATE clients SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL")
        .run(timestamp, timestamp, clientId);
      if (result.changes === 0) return false;
      // Release tenant links so linked M365 tenants can be reassigned to another client.
      this.db.prepare("DELETE FROM client_tenants WHERE client_id = ?").run(clientId);
      this.writeAudit("client.delete", clientId, actor, "client", clientId, before, { ...before, deletedAt: timestamp }, timestamp);
      return true;
    });
    return tx();
  }

  listClientTenants(clientId: string): ClientTenantLink[] {
    const rows = this.db
      .prepare(
        `SELECT
           ct.*,
           t.displayName AS tenant_display_name,
           t.defaultDomain AS tenant_default_domain,
           t.initialDomain AS tenant_initial_domain,
           t.environment AS tenant_environment,
           t.status AS tenant_status
         FROM client_tenants ct
         LEFT JOIN tenants t ON t.id = ct.tenant_id
         WHERE ct.client_id = ?
         ORDER BY ct.is_primary DESC, lower(COALESCE(NULLIF(ct.label, ''), t.displayName, ct.tenant_id)) ASC`,
      )
      .all(clientId) as Row[];
    return rows.map((r) => this.mapTenantLink(r));
  }

  linkTenant(input: ClientTenantLinkInput): ClientTenantLink {
    const timestamp = input.timestamp ?? nowIso();
    const tx = this.db.transaction(() => {
      const existingOwner = this.db
        .prepare("SELECT client_id FROM client_tenants WHERE tenant_id = ?")
        .get(input.tenantId) as { client_id?: string } | undefined;
      if (existingOwner?.client_id && existingOwner.client_id !== input.clientId) {
        throw new ClientTenantAlreadyLinkedError(input.tenantId, existingOwner.client_id);
      }

      const existingLink = this.db
        .prepare("SELECT * FROM client_tenants WHERE client_id = ? AND tenant_id = ?")
        .get(input.clientId, input.tenantId) as Row | undefined;

      const currentLinks = this.listClientTenants(input.clientId);
      const isPrimary =
        input.isPrimary !== undefined
          ? input.isPrimary
          : existingLink
            ? Number(existingLink["is_primary"] ?? 0) === 1
            : currentLinks.length === 0;

      if (isPrimary) {
        this.db
          .prepare("UPDATE client_tenants SET is_primary = 0 WHERE client_id = ? AND tenant_id != ?")
          .run(input.clientId, input.tenantId);
      }

      const role = input.role ?? (existingLink ? (String(existingLink["role"]) as ClientTenantRole) : "primary");
      const inComplianceScope =
        input.inComplianceScope !== undefined
          ? input.inComplianceScope
          : existingLink
            ? Number(existingLink["in_compliance_scope"] ?? 1) === 1
            : true;
      const isCuiBoundary =
        input.isCuiBoundary !== undefined
          ? input.isCuiBoundary
          : existingLink
            ? Number(existingLink["is_cui_boundary"] ?? 0) === 1
            : role === "gcc-high" || role === "cui-enclave";

      const label =
        input.label !== undefined
          ? input.label.trim()
          : existingLink
            ? String(existingLink["label"] ?? "")
            : "";

      this.db
        .prepare(
          `INSERT INTO client_tenants (
             client_id, tenant_id, label, role, is_primary, in_compliance_scope, is_cui_boundary,
             linked_by, linked_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(client_id, tenant_id) DO UPDATE SET
             label = excluded.label,
             role = excluded.role,
             is_primary = excluded.is_primary,
             in_compliance_scope = excluded.in_compliance_scope,
             is_cui_boundary = excluded.is_cui_boundary,
             updated_at = excluded.updated_at`,
        )
        .run(
          input.clientId,
          input.tenantId,
          label,
          role,
          isPrimary ? 1 : 0,
          inComplianceScope ? 1 : 0,
          isCuiBoundary ? 1 : 0,
          input.actor,
          existingLink ? String(existingLink["linked_at"]) : timestamp,
          timestamp,
        );

      const saved = this.listClientTenants(input.clientId).find((l) => l.tenantId === input.tenantId)!;
      // A newly linked tenant's compliance rows move to the client so they stay visible
      // under the client scope (same rule as migration 0154).
      const adoption = existingLink ? null : this.adoptTenantComplianceData(input.clientId, input.tenantId);
      if (adoption && (Object.keys(adoption.moved).length > 0 || Object.keys(adoption.retained).length > 0)) {
        this.writeAudit(
          "client.tenant.adopt_compliance_data",
          input.clientId,
          input.actor,
          "client_tenant",
          input.tenantId,
          null,
          adoption,
          timestamp,
        );
      }
      this.writeAudit(
        existingLink ? "client.tenant.update" : "client.tenant.link",
        input.clientId,
        input.actor,
        "client_tenant",
        input.tenantId,
        existingLink ?? null,
        saved,
        timestamp,
      );
      return saved;
    });
    return tx();
  }

  unlinkTenant(clientId: string, tenantId: string, actor: string, timestamp = nowIso()): boolean {
    const tx = this.db.transaction(() => {
      const before = this.listClientTenants(clientId).find((l) => l.tenantId === tenantId);
      if (!before) return false;
      const result = this.db
        .prepare("DELETE FROM client_tenants WHERE client_id = ? AND tenant_id = ?")
        .run(clientId, tenantId);
      if (result.changes === 0) return false;

      // If the primary tenant was removed, promote the next linked tenant (if any).
      if (before.isPrimary) {
        const remaining = this.listClientTenants(clientId);
        if (remaining.length > 0) {
          this.db
            .prepare("UPDATE client_tenants SET is_primary = 1, updated_at = ? WHERE client_id = ? AND tenant_id = ?")
            .run(timestamp, clientId, remaining[0]!.tenantId);
        }
      }

      // Remove this tenant from any explicit per-framework scopes on this client.
      const scopes = this.listFrameworkScopes(clientId);
      for (const scope of scopes) {
        if (scope.tenantIds.includes(tenantId)) {
          const nextIds = scope.tenantIds.filter((id) => id !== tenantId);
          this.db
            .prepare(
              "UPDATE client_framework_scopes SET tenant_ids_json = ?, updated_by = ?, updated_at = ? WHERE client_id = ? AND framework_id = ?",
            )
            .run(JSON.stringify(nextIds), actor, timestamp, clientId, scope.frameworkId);
        }
      }

      this.writeAudit("client.tenant.unlink", clientId, actor, "client_tenant", tenantId, before, null, timestamp);
      return true;
    });
    return tx();
  }

  listFrameworkScopes(clientId: string): ClientFrameworkScopeRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM client_framework_scopes WHERE client_id = ? ORDER BY framework_id ASC")
      .all(clientId) as Row[];
    return rows.map((r) => this.mapFrameworkScope(r));
  }

  upsertFrameworkScope(input: ClientFrameworkScopeInput): ClientFrameworkScopeRecord {
    const timestamp = input.timestamp ?? nowIso();
    const frameworkId = canonicalFrameworkId(input.frameworkId);
    const tx = this.db.transaction(() => {
      const before = this.db
        .prepare("SELECT * FROM client_framework_scopes WHERE client_id = ? AND framework_id = ?")
        .get(input.clientId, frameworkId) as Row | undefined;

      const linkedSet = new Set(this.listClientTenants(input.clientId).map((t) => t.tenantId));
      const cleanIds = [...new Set(input.tenantIds.map((id) => id.trim()).filter((id) => linkedSet.has(id)))];

      this.db
        .prepare(
          `INSERT INTO client_framework_scopes (client_id, framework_id, tenant_ids_json, enclave_only, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(client_id, framework_id) DO UPDATE SET
             tenant_ids_json = excluded.tenant_ids_json,
             enclave_only = excluded.enclave_only,
             updated_by = excluded.updated_by,
             updated_at = excluded.updated_at`,
        )
        .run(
          input.clientId,
          frameworkId,
          JSON.stringify(cleanIds),
          input.enclaveOnly ? 1 : 0,
          input.actor,
          timestamp,
        );

      const afterRow = this.db
        .prepare("SELECT * FROM client_framework_scopes WHERE client_id = ? AND framework_id = ?")
        .get(input.clientId, frameworkId) as Row;
      const after = this.mapFrameworkScope(afterRow);

      this.writeAudit(
        "client.framework_scope.update",
        input.clientId,
        input.actor,
        "client_framework_scope",
        frameworkId,
        before ? this.mapFrameworkScope(before) : null,
        after,
        timestamp,
      );
      return after;
    });
    return tx();
  }

  deleteFrameworkScope(clientId: string, rawFrameworkId: string, actor: string, timestamp = nowIso()): boolean {
    const frameworkId = canonicalFrameworkId(rawFrameworkId);
    const tx = this.db.transaction(() => {
      const beforeRow = this.db
        .prepare("SELECT * FROM client_framework_scopes WHERE client_id = ? AND framework_id = ?")
        .get(clientId, frameworkId) as Row | undefined;
      if (!beforeRow) return false;
      this.db
        .prepare("DELETE FROM client_framework_scopes WHERE client_id = ? AND framework_id = ?")
        .run(clientId, frameworkId);
      this.writeAudit(
        "client.framework_scope.delete",
        clientId,
        actor,
        "client_framework_scope",
        frameworkId,
        this.mapFrameworkScope(beforeRow),
        null,
        timestamp,
      );
      return true;
    });
    return tx();
  }

  clientExists(clientId: string): boolean {
    const row = this.db
      .prepare("SELECT 1 AS found FROM clients WHERE id = ? AND deleted_at IS NULL")
      .get(clientId) as { found?: number } | undefined;
    return row?.found === 1;
  }

  findOwningClientId(tenantId: string): string | undefined {
    const row = this.db
      .prepare(
        `SELECT ct.client_id
         FROM client_tenants ct
         INNER JOIN clients c ON c.id = ct.client_id
         WHERE ct.tenant_id = ? AND c.deleted_at IS NULL`,
      )
      .get(tenantId) as { client_id?: string } | undefined;
    return row?.client_id ?? undefined;
  }

  adoptTenantComplianceData(clientId: string, tenantId: string): ComplianceAdoptionResult {
    const moved: Record<string, number> = {};
    const retained: Record<string, number> = {};
    if (!clientId || !tenantId || clientId === tenantId) return { moved, retained };
    const tx = this.db.transaction(() => {
      for (const { table, column } of CLIENT_SCOPED_COMPLIANCE_TABLES) {
        // UPDATE OR IGNORE leaves a row in place when the client already holds the same key,
        // so nothing the client recorded is overwritten and nothing is deleted.
        const result = this.db
          .prepare(`UPDATE OR IGNORE ${table} SET ${column} = ? WHERE ${column} = ?`)
          .run(clientId, tenantId);
        if (result.changes > 0) moved[table] = result.changes;
        const left = this.db
          .prepare(`SELECT COUNT(*) AS cnt FROM ${table} WHERE ${column} = ?`)
          .get(tenantId) as { cnt?: number } | undefined;
        if (Number(left?.cnt ?? 0) > 0) retained[table] = Number(left?.cnt ?? 0);
      }
    });
    tx();
    return { moved, retained };
  }

  /**
   * Resolves which M365 tenant IDs contribute automated M365/Intune findings for a
   * client (and optionally a specific compliance framework):
   *   1. If an explicit `client_framework_scopes` record exists:
   *      - If `tenantIds` is non-empty, use those exact linked tenants.
   *      - Else if `enclaveOnly` is true, use linked tenants marked `isCuiBoundary`.
   *      - Else use all linked tenants marked `inComplianceScope`.
   *   2. If no explicit scope record exists:
   *      - For CMMC / NIST 800-171 (`cmmc*`, `nist-800-171`), if any linked tenant is
   *        marked `isCuiBoundary`, automatically default to the CUI boundary tenants!
   *      - Otherwise, include all linked tenants marked `inComplianceScope`.
   */
  resolveInScopeTenantIds(clientId: string, rawFrameworkId?: string): string[] {
    const frameworkId = rawFrameworkId ? canonicalFrameworkId(rawFrameworkId) : undefined;
    const links = this.listClientTenants(clientId);
    if (links.length === 0) return [];
    const linkedSet = new Set(links.map((l) => l.tenantId));

    if (frameworkId) {
      const scopeRow = this.db
        .prepare("SELECT * FROM client_framework_scopes WHERE client_id = ? AND framework_id = ?")
        .get(clientId, frameworkId) as Row | undefined;
      if (scopeRow) {
        const scope = this.mapFrameworkScope(scopeRow);
        if (scope.tenantIds.length > 0) {
          return scope.tenantIds.filter((id) => linkedSet.has(id));
        }
        if (scope.enclaveOnly) {
          return links.filter((l) => l.isCuiBoundary).map((l) => l.tenantId);
        }
        return links.filter((l) => l.inComplianceScope).map((l) => l.tenantId);
      }

      const lowerFw = frameworkId.toLowerCase();
      if (lowerFw.startsWith("cmmc") || lowerFw.includes("800-171")) {
        const cuiTenants = links.filter((l) => l.isCuiBoundary).map((l) => l.tenantId);
        if (cuiTenants.length > 0) return cuiTenants;
      }
    }

    return links.filter((l) => l.inComplianceScope).map((l) => l.tenantId);
  }
}

export function openSqliteClientsRepository(
  options: OpenSqliteRepositoryOptions,
): SqliteClientsRepository {
  const db = new Database(options.filename);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA_VERSIONS_TABLE);
  const migrations = loadMigrations(options.migrationsDir);
  const version = runMigrations(db, migrations);
  if (version < 153) {
    db.close();
    throw new SchemaVersionError(version, 153);
  }
  return new SqliteClientsRepository(db, version);
}
