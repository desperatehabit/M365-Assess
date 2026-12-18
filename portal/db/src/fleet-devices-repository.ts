// Unified multi-surface Fleet Devices, RMM/Network Connections, Source Assignments,
// and First-Party Agent repository (migration 0144_unified_devices_and_agents.sql).
//
// Shared persistence foundation for EPIC-044, EPIC-045, EPIC-047, and EPIC-048.
// Every mutating operation writes an audit_events entry. Cross-source device matching
// reconciles devices by (tenant_id, source, external_id) -> serial -> mac_address ->
// lowercase hostname without duplicating records.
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

export interface AgentReleaseDbRow {
  channel: "pilot" | "all";
  version: string;
  artifacts: {
    windows?: { url: string; sha256: string; signature: string };
    linux?: { url: string; sha256: string; signature: string };
  };
  minSupportedVersion: string | null;
  releaseNotes: string;
  promotedFrom: "pilot" | "all" | null;
  publishedBy: string;
  publishedAt: string;
  updatedAt: string;
}

export interface AgentReleaseHistoryDbRow {
  id: string;
  channel: "pilot" | "all";
  version: string;
  action: "published" | "promoted" | "rolled-back";
  actor: string;
  at: string;
  notes: string;
}

export interface AgentEvidenceUploadDbRow {
  id: string;
  agentId: string;
  tenantId: string;
  deviceId: string;
  evidenceArtifactId: string;
  filename: string;
  sha256: string;
  checkIds: string[];
  uploadedAt: string;
}

export interface RmmScriptDbRow {
  id: string;
  connectionId: string;
  externalScriptId: string;
  name: string;
  description: string | null;
  approved: boolean;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RmmDispatchDbRow {
  id: string;
  tenantId: string;
  deviceId: string;
  connectionId: string;
  scriptId: string;
  scriptName: string | null;
  externalDeviceId: string;
  externalScriptId: string;
  runRef: string | null;
  params: Record<string, unknown>;
  state: "queued" | "running" | "succeeded" | "failed";
  output: string;
  evidenceArtifactId: string | null;
  requestedBy: string;
  requestedAt: string;
  completedAt: string | null;
}

export interface FleetDeviceDbRow {
  id: string;
  tenantId: string;
  kind: string;
  platform: string;
  hostname: string;
  serial: string | null;
  macAddress: string | null;
  osName: string | null;
  osVersion: string | null;
  vendor: string | null;
  model: string | null;
  ipAddress: string | null;
  enclaveTenantId: string | null;
  siteLabel: string | null;
  lastSeenAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DeviceSourceLinkDbRow {
  id: string;
  deviceId: string;
  tenantId: string;
  source: string;
  externalId: string;
  connectionId: string | null;
  externalName: string | null;
  lastSyncedAt: string;
  createdAt: string;
}

export interface DeviceFactDbRow {
  id: string;
  deviceId: string;
  tenantId: string;
  factKind: string;
  checkId: string | null;
  status: string;
  summary: string;
  currentValue: string | null;
  recommendedValue: string | null;
  source: string;
  observedAt: string;
  expiresAt: string | null;
  raw: Record<string, unknown>;
}

export interface FleetDeviceAggregateDbRow extends FleetDeviceDbRow {
  sources: DeviceSourceLinkDbRow[];
  facts: DeviceFactDbRow[];
}

export interface RmmConnectionDbRow {
  id: string;
  vendor: string;
  displayName: string;
  baseUrl: string;
  secretRef: string;
  enabled: boolean;
  dispatchEnabled: boolean;
  lastSyncAt: string | null;
  lastSyncStatus: "never" | "ok" | "error";
  lastSyncError: string | null;
  deviceCount: number;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface RmmClientMapDbRow {
  id: string;
  connectionId: string;
  externalOrgId: string;
  externalOrgName: string;
  tenantId: string;
  role: string;
  enclaveTenantId: string | null;
  siteLabel: string | null;
  confidenceNote: string | null;
  mappedBy: string;
  updatedAt: string;
}

export interface TenantSourceAssignmentDbRow {
  id: string;
  tenantId: string;
  role: string;
  source: string;
  connectionId: string | null;
  enabled: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface AgentEnrolmentTokenDbRow {
  id: string;
  tenantId: string;
  label: string;
  enclaveTenantId: string | null;
  siteLabel: string | null;
  tokenHash: string;
  maxUses: number;
  uses: number;
  expiresAt: string;
  revokedAt: string | null;
  createdBy: string;
  createdAt: string;
}

export interface PortalAgentDbRow {
  id: string;
  deviceId: string;
  tenantId: string;
  hostname: string;
  platform: string;
  osName: string | null;
  osVersion: string | null;
  version: string;
  role: string;
  state: string;
  enclaveTenantId: string | null;
  siteLabel: string | null;
  credentialHash: string;
  lastCheckInAt: string | null;
  lastResultStatus: string | null;
  lastResultCount: number;
  enrolledAt: string;
  revokedAt: string | null;
}

export interface UpsertDeviceFromSourceInput {
  tenantId: string;
  source: string;
  externalId: string;
  connectionId?: string | null;
  externalName?: string | null;
  kind: string;
  platform: string;
  hostname: string;
  serial?: string | null;
  macAddress?: string | null;
  osName?: string | null;
  osVersion?: string | null;
  vendor?: string | null;
  model?: string | null;
  ipAddress?: string | null;
  enclaveTenantId?: string | null;
  siteLabel?: string | null;
  lastSeenAt?: string | null;
  actor: string;
  timestamp?: string;
  /**
   * When false, only an exact (tenantId, source, externalId) link match is
   * considered; serial, MAC and hostname matching are skipped so a new device is
   * created instead (T-0996: agent enrolment must not silently rebind devices).
   * Defaults to true.
   */
  fuzzyMatch?: boolean;
}

export type DeviceMatchKey = "link" | "serial" | "mac" | "hostname";

export interface DeviceMatchQuery {
  tenantId: string;
  source: string;
  externalId: string;
  hostname: string;
  serial?: string | null;
  macAddress?: string | null;
}

export interface DeviceMatchResult {
  device: FleetDeviceDbRow;
  matchedBy: DeviceMatchKey;
}

export interface RecordDeviceFactInput {
  deviceId: string;
  tenantId: string;
  factKind: string;
  checkId?: string | null;
  status: string;
  summary: string;
  currentValue?: string | null;
  recommendedValue?: string | null;
  source: string;
  observedAt?: string;
  expiresAt?: string | null;
  raw?: Record<string, unknown>;
}

export interface UpsertRmmConnectionInput {
  id?: string;
  vendor: string;
  displayName: string;
  baseUrl: string;
  secretRef: string;
  enabled?: boolean;
  dispatchEnabled?: boolean;
  actor: string;
  timestamp?: string;
}

export interface UpsertRmmClientMapInput {
  connectionId: string;
  externalOrgId: string;
  externalOrgName: string;
  tenantId: string;
  role: string;
  enclaveTenantId?: string | null;
  siteLabel?: string | null;
  confidenceNote?: string | null;
  actor: string;
  timestamp?: string;
}

export interface UpsertSourceAssignmentInput {
  tenantId: string;
  role: string;
  source: string;
  connectionId?: string | null;
  enabled?: boolean;
  actor: string;
  timestamp?: string;
}

export interface CreateAgentTokenInput {
  tenantId: string;
  label: string;
  enclaveTenantId?: string | null;
  siteLabel?: string | null;
  tokenHash: string;
  maxUses: number;
  expiresAt: string;
  actor: string;
  timestamp?: string;
}

export interface RegisterAgentInput {
  deviceId: string;
  tenantId: string;
  version: string;
  role?: string;
  enclaveTenantId?: string | null;
  siteLabel?: string | null;
  credentialHash: string;
  timestamp?: string;
}

function normalizeOptional(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeMac(value: string | null | undefined): string | null {
  const cleaned = normalizeOptional(value);
  if (!cleaned) return null;
  return cleaned.toLowerCase().replace(/-/g, ":");
}

function parseJsonObject(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "string" || raw.trim().length === 0) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function mapDeviceRow(row: Row): FleetDeviceDbRow {
  return {
    id: String(row["id"]),
    tenantId: String(row["tenant_id"]),
    kind: String(row["kind"]),
    platform: String(row["platform"]),
    hostname: String(row["hostname"]),
    serial: row["serial"] == null ? null : String(row["serial"]),
    macAddress: row["mac_address"] == null ? null : String(row["mac_address"]),
    osName: row["os_name"] == null ? null : String(row["os_name"]),
    osVersion: row["os_version"] == null ? null : String(row["os_version"]),
    vendor: row["vendor"] == null ? null : String(row["vendor"]),
    model: row["model"] == null ? null : String(row["model"]),
    ipAddress: row["ip_address"] == null ? null : String(row["ip_address"]),
    enclaveTenantId: row["enclave_tenant_id"] == null ? null : String(row["enclave_tenant_id"]),
    siteLabel: row["site_label"] == null ? null : String(row["site_label"]),
    lastSeenAt: row["last_seen_at"] == null ? null : String(row["last_seen_at"]),
    createdAt: String(row["created_at"]),
    updatedAt: String(row["updated_at"]),
  };
}

function mapSourceLinkRow(row: Row): DeviceSourceLinkDbRow {
  return {
    id: String(row["id"]),
    deviceId: String(row["device_id"]),
    tenantId: String(row["tenant_id"]),
    source: String(row["source"]),
    externalId: String(row["external_id"]),
    connectionId: row["connection_id"] == null ? null : String(row["connection_id"]),
    externalName: row["external_name"] == null ? null : String(row["external_name"]),
    lastSyncedAt: String(row["last_synced_at"]),
    createdAt: String(row["created_at"]),
  };
}

function mapFactRow(row: Row): DeviceFactDbRow {
  return {
    id: String(row["id"]),
    deviceId: String(row["device_id"]),
    tenantId: String(row["tenant_id"]),
    factKind: String(row["fact_kind"]),
    checkId: row["check_id"] == null ? null : String(row["check_id"]),
    status: String(row["status"]),
    summary: String(row["summary"]),
    currentValue: row["current_value"] == null ? null : String(row["current_value"]),
    recommendedValue: row["recommended_value"] == null ? null : String(row["recommended_value"]),
    source: String(row["source"]),
    observedAt: String(row["observed_at"]),
    expiresAt: row["expires_at"] == null ? null : String(row["expires_at"]),
    raw: parseJsonObject(row["raw_json"]),
  };
}

function mapConnectionRow(row: Row): RmmConnectionDbRow {
  const status = String(row["last_sync_status"]);
  return {
    id: String(row["id"]),
    vendor: String(row["vendor"]),
    displayName: String(row["display_name"]),
    baseUrl: String(row["base_url"]),
    secretRef: String(row["secretRef"]),
    enabled: Number(row["enabled"]) !== 0,
    dispatchEnabled: Number(row["dispatch_enabled"]) !== 0,
    lastSyncAt: row["last_sync_at"] == null ? null : String(row["last_sync_at"]),
    lastSyncStatus: status === "ok" || status === "error" ? status : "never",
    lastSyncError: row["last_sync_error"] == null ? null : String(row["last_sync_error"]),
    deviceCount: Number(row["device_count"] ?? 0),
    createdBy: String(row["created_by"]),
    createdAt: String(row["created_at"]),
    updatedAt: String(row["updated_at"]),
  };
}

function mapClientMapRow(row: Row): RmmClientMapDbRow {
  return {
    id: String(row["id"]),
    connectionId: String(row["connection_id"]),
    externalOrgId: String(row["external_org_id"]),
    externalOrgName: String(row["external_org_name"]),
    tenantId: String(row["tenant_id"]),
    role: String(row["role"]),
    enclaveTenantId: row["enclave_tenant_id"] == null ? null : String(row["enclave_tenant_id"]),
    siteLabel: row["site_label"] == null ? null : String(row["site_label"]),
    confidenceNote: row["confidence_note"] == null ? null : String(row["confidence_note"]),
    mappedBy: String(row["mapped_by"]),
    updatedAt: String(row["updated_at"]),
  };
}

function mapSourceAssignmentRow(row: Row): TenantSourceAssignmentDbRow {
  return {
    id: String(row["id"]),
    tenantId: String(row["tenant_id"]),
    role: String(row["role"]),
    source: String(row["source"]),
    connectionId: row["connection_id"] == null ? null : String(row["connection_id"]),
    enabled: Number(row["enabled"]) !== 0,
    updatedBy: String(row["updated_by"]),
    updatedAt: String(row["updated_at"]),
  };
}

function mapTokenRow(row: Row): AgentEnrolmentTokenDbRow {
  return {
    id: String(row["id"]),
    tenantId: String(row["tenant_id"]),
    label: String(row["label"]),
    enclaveTenantId: row["enclave_tenant_id"] == null ? null : String(row["enclave_tenant_id"]),
    siteLabel: row["site_label"] == null ? null : String(row["site_label"]),
    tokenHash: String(row["secretHash"]),
    maxUses: Number(row["max_uses"]),
    uses: Number(row["uses"]),
    expiresAt: String(row["expires_at"]),
    revokedAt: row["revoked_at"] == null ? null : String(row["revoked_at"]),
    createdBy: String(row["created_by"]),
    createdAt: String(row["created_at"]),
  };
}

function mapAgentRow(row: Row): PortalAgentDbRow {
  return {
    id: String(row["id"]),
    deviceId: String(row["device_id"]),
    tenantId: String(row["tenant_id"]),
    hostname: String(row["hostname"] ?? ""),
    platform: String(row["platform"] ?? "other"),
    osName: row["os_name"] == null ? null : String(row["os_name"]),
    osVersion: row["os_version"] == null ? null : String(row["os_version"]),
    version: String(row["version"]),
    role: String(row["role"]),
    state: String(row["state"]),
    enclaveTenantId: row["enclave_tenant_id"] == null ? null : String(row["enclave_tenant_id"]),
    siteLabel: row["site_label"] == null ? null : String(row["site_label"]),
    credentialHash: String(row["secretHash"]),
    lastCheckInAt: row["last_checkin_at"] == null ? null : String(row["last_checkin_at"]),
    lastResultStatus: row["last_result_status"] == null ? null : String(row["last_result_status"]),
    lastResultCount: Number(row["last_result_count"] ?? 0),
    enrolledAt: String(row["enrolled_at"]),
    revokedAt: row["revoked_at"] == null ? null : String(row["revoked_at"]),
  };
}

export class SqliteFleetDevicesRepository {
  private readonly db: Database.Database;
  private readonly ownsDb: boolean;

  constructor(db: Database.Database, ownsDb = false) {
    this.db = db;
    this.ownsDb = ownsDb;
    const hasTable = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'fleet_devices'")
      .get();
    if (!hasTable) {
      throw new SchemaVersionError(0, 144);
    }
  }

  static open(
    filename: string,
    options: Partial<OpenSqliteRepositoryOptions> = {},
  ): SqliteFleetDevicesRepository {
    const db = new Database(filename);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    const migrations = options.migrations ?? loadMigrations(options.migrationsDir);
    db.exec(SCHEMA_VERSIONS_TABLE);
    runMigrations(db, migrations);
    return new SqliteFleetDevicesRepository(db, true);
  }

  close(): void {
    if (this.ownsDb) this.db.close();
  }

  private writeAudit(
    action: string,
    targetType: string,
    targetId: string,
    actor: string,
    tenantId: string | null,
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
        tenantId ?? "global",
        action,
        targetType,
        targetId,
        before === undefined || before === null ? null : JSON.stringify(before),
        after === undefined || after === null ? null : JSON.stringify(after),
        timestamp,
      );
  }

  // ---- Devices, Source Links & Facts ----

  private hydrateDevices(rows: Row[]): FleetDeviceAggregateDbRow[] {
    if (rows.length === 0) return [];
    const devices = rows.map(mapDeviceRow);
    const ids = devices.map((d) => d.id);
    const placeholders = ids.map(() => "?").join(", ");

    const linkRows = this.db
      .prepare(
        `SELECT * FROM device_source_links WHERE device_id IN (${placeholders}) ORDER BY source ASC, last_synced_at DESC`,
      )
      .all(...ids) as Row[];

    const factRows = this.db
      .prepare(
        `SELECT * FROM device_facts WHERE device_id IN (${placeholders}) ORDER BY observed_at DESC`,
      )
      .all(...ids) as Row[];

    const linksByDevice = new Map<string, DeviceSourceLinkDbRow[]>();
    for (const row of linkRows) {
      const link = mapSourceLinkRow(row);
      const list = linksByDevice.get(link.deviceId) ?? [];
      list.push(link);
      linksByDevice.set(link.deviceId, list);
    }

    const factsByDevice = new Map<string, DeviceFactDbRow[]>();
    for (const row of factRows) {
      const fact = mapFactRow(row);
      const list = factsByDevice.get(fact.deviceId) ?? [];
      list.push(fact);
      factsByDevice.set(fact.deviceId, list);
    }

    return devices.map((device) => ({
      ...device,
      sources: linksByDevice.get(device.id) ?? [],
      facts: factsByDevice.get(device.id) ?? [],
    }));
  }

  listDevices(
    tenantId: string,
    filter?: { kind?: string; source?: string; search?: string },
  ): FleetDeviceAggregateDbRow[] {
    const clauses = ["d.tenant_id = ?"];
    const params: unknown[] = [tenantId];

    if (filter?.kind) {
      clauses.push("d.kind = ?");
      params.push(filter.kind);
    }
    if (filter?.source) {
      clauses.push(
        "EXISTS (SELECT 1 FROM device_source_links l WHERE l.device_id = d.id AND l.source = ?)",
      );
      params.push(filter.source);
    }
    if (filter?.search && filter.search.trim().length > 0) {
      const pattern = `%${filter.search.trim().toLowerCase()}%`;
      clauses.push(
        "(lower(d.hostname) LIKE ? OR lower(COALESCE(d.serial, '')) LIKE ? OR lower(COALESCE(d.os_name, '')) LIKE ? OR lower(COALESCE(d.vendor, '')) LIKE ?)",
      );
      params.push(pattern, pattern, pattern, pattern);
    }

    const rows = this.db
      .prepare(
        `SELECT d.* FROM fleet_devices d WHERE ${clauses.join(" AND ")} ORDER BY lower(d.hostname) ASC`,
      )
      .all(...params) as Row[];

    return this.hydrateDevices(rows);
  }

  getDevice(tenantId: string, deviceId: string): FleetDeviceAggregateDbRow | null {
    const row = this.db
      .prepare("SELECT * FROM fleet_devices WHERE tenant_id = ? AND id = ?")
      .get(tenantId, deviceId) as Row | undefined;
    if (!row) return null;
    return this.hydrateDevices([row])[0] ?? null;
  }

  private findSourceLink(tenantId: string, source: string, externalId: string): Row | undefined {
    return this.db
      .prepare("SELECT * FROM device_source_links WHERE tenant_id = ? AND source = ? AND external_id = ?")
      .get(tenantId, source, externalId) as Row | undefined;
  }

  private findDeviceMatchInternal(
    query: DeviceMatchQuery,
    existingLink: Row | undefined,
    fuzzy: boolean,
  ): DeviceMatchResult | null {
    // 1. Existing source link match
    if (existingLink) {
      const devRow = this.db
        .prepare("SELECT * FROM fleet_devices WHERE id = ? AND tenant_id = ?")
        .get(String(existingLink["device_id"]), query.tenantId) as Row | undefined;
      if (devRow) return { device: mapDeviceRow(devRow), matchedBy: "link" };
    }
    if (!fuzzy) return null;

    const serial = normalizeOptional(query.serial);
    const mac = normalizeMac(query.macAddress);
    const hostname = query.hostname.trim();

    // 2. Match by serial
    if (serial) {
      const devRow = this.db
        .prepare("SELECT * FROM fleet_devices WHERE tenant_id = ? AND lower(serial) = lower(?) LIMIT 1")
        .get(query.tenantId, serial) as Row | undefined;
      if (devRow) return { device: mapDeviceRow(devRow), matchedBy: "serial" };
    }

    // 3. Match by MAC
    if (mac) {
      const devRow = this.db
        .prepare("SELECT * FROM fleet_devices WHERE tenant_id = ? AND lower(mac_address) = lower(?) LIMIT 1")
        .get(query.tenantId, mac) as Row | undefined;
      if (devRow) return { device: mapDeviceRow(devRow), matchedBy: "mac" };
    }

    // 4. Match by hostname
    if (hostname) {
      const devRow = this.db
        .prepare("SELECT * FROM fleet_devices WHERE tenant_id = ? AND lower(hostname) = lower(?) LIMIT 1")
        .get(query.tenantId, hostname) as Row | undefined;
      if (devRow) return { device: mapDeviceRow(devRow), matchedBy: "hostname" };
    }
    return null;
  }

  /**
   * Read-only preview of the device `upsertDeviceFromSource` would bind to, and
   * which key matched. Lets callers refuse risky rebinds before writing (T-0996).
   */
  findDeviceMatch(query: DeviceMatchQuery): DeviceMatchResult | null {
    const existingLink = this.findSourceLink(query.tenantId, query.source, query.externalId);
    return this.findDeviceMatchInternal(query, existingLink, true);
  }

  /**
   * Matches an incoming device from any source (Intune, Entra, NinjaOne, Automate, Auvik, Agent, Manual)
   * against existing records in strict order:
   *   1. (tenantId, source, externalId) exact link match
   *   2. normalized serial number within tenant
   *   3. normalized MAC address within tenant
   *   4. case-insensitive hostname within tenant
   */
  upsertDeviceFromSource(input: UpsertDeviceFromSourceInput): FleetDeviceAggregateDbRow {
    const now = input.timestamp ?? new Date().toISOString();
    const hostname = input.hostname.trim();
    const serial = normalizeOptional(input.serial);
    const mac = normalizeMac(input.macAddress);
    const osName = normalizeOptional(input.osName);
    const osVersion = normalizeOptional(input.osVersion);
    const vendor = normalizeOptional(input.vendor);
    const model = normalizeOptional(input.model);
    const ipAddress = normalizeOptional(input.ipAddress);
    const enclaveTenantId = normalizeOptional(input.enclaveTenantId);
    const siteLabel = normalizeOptional(input.siteLabel);
    const lastSeenAt = normalizeOptional(input.lastSeenAt) ?? now;

    const tx = this.db.transaction((): string => {
      const existingLink = this.findSourceLink(input.tenantId, input.source, input.externalId);
      const match = this.findDeviceMatchInternal(
        { ...input, hostname, serial, macAddress: mac },
        existingLink,
        input.fuzzyMatch !== false,
      );
      const matchedDevice: FleetDeviceDbRow | null = match?.device ?? null;

      let deviceId: string;
      if (matchedDevice) {
        deviceId = matchedDevice.id;
        const newerLastSeen =
          !matchedDevice.lastSeenAt || lastSeenAt > matchedDevice.lastSeenAt
            ? lastSeenAt
            : matchedDevice.lastSeenAt;
        this.db
          .prepare(
            `UPDATE fleet_devices
             SET kind = ?, platform = ?, hostname = ?,
                 serial = COALESCE(?, serial),
                 mac_address = COALESCE(?, mac_address),
                 os_name = COALESCE(?, os_name),
                 os_version = COALESCE(?, os_version),
                 vendor = COALESCE(?, vendor),
                 model = COALESCE(?, model),
                 ip_address = COALESCE(?, ip_address),
                 enclave_tenant_id = COALESCE(?, enclave_tenant_id),
                 site_label = COALESCE(?, site_label),
                 last_seen_at = ?, updated_at = ?
             WHERE id = ?`,
          )
          .run(
            input.kind || matchedDevice.kind,
            input.platform || matchedDevice.platform,
            hostname || matchedDevice.hostname,
            serial,
            mac,
            osName,
            osVersion,
            vendor,
            model,
            ipAddress,
            enclaveTenantId,
            siteLabel,
            newerLastSeen,
            now,
            deviceId,
          );
      } else {
        deviceId = randomUUID();
        this.db
          .prepare(
            `INSERT INTO fleet_devices
             (id, tenant_id, kind, platform, hostname, serial, mac_address, os_name, os_version, vendor, model, ip_address, enclave_tenant_id, site_label, last_seen_at, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            deviceId,
            input.tenantId,
            input.kind,
            input.platform,
            hostname,
            serial,
            mac,
            osName,
            osVersion,
            vendor,
            model,
            ipAddress,
            enclaveTenantId,
            siteLabel,
            lastSeenAt,
            now,
            now,
          );
      }

      if (existingLink) {
        this.db
          .prepare(
            `UPDATE device_source_links
             SET device_id = ?, connection_id = COALESCE(?, connection_id), external_name = COALESCE(?, external_name), last_synced_at = ?
             WHERE id = ?`,
          )
          .run(
            deviceId,
            normalizeOptional(input.connectionId),
            normalizeOptional(input.externalName) ?? hostname,
            now,
            String(existingLink["id"]),
          );
      } else {
        this.db
          .prepare(
            `INSERT INTO device_source_links
             (id, device_id, tenant_id, source, external_id, connection_id, external_name, last_synced_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            randomUUID(),
            deviceId,
            input.tenantId,
            input.source,
            input.externalId,
            normalizeOptional(input.connectionId),
            normalizeOptional(input.externalName) ?? hostname,
            now,
            now,
          );
      }

      this.writeAudit(
        matchedDevice ? "fleet_device.updated" : "fleet_device.created",
        "fleet_device",
        deviceId,
        input.actor,
        input.tenantId,
        matchedDevice,
        { hostname, source: input.source, externalId: input.externalId, kind: input.kind },
        now,
      );

      return deviceId;
    });

    const id = tx();
    return this.getDevice(input.tenantId, id)!;
  }

  updateDevice(
    tenantId: string,
    deviceId: string,
    patch: {
      kind?: string;
      platform?: string;
      hostname?: string;
      serial?: string | null;
      macAddress?: string | null;
      osName?: string | null;
      osVersion?: string | null;
      vendor?: string | null;
      model?: string | null;
      ipAddress?: string | null;
    },
    actor: string,
    timestamp?: string,
  ): FleetDeviceAggregateDbRow | null {
    const existing = this.getDevice(tenantId, deviceId);
    if (!existing) return null;
    const now = timestamp ?? new Date().toISOString();

    this.db
      .prepare(
        `UPDATE fleet_devices
         SET kind = ?, platform = ?, hostname = ?, serial = ?, mac_address = ?,
             os_name = ?, os_version = ?, vendor = ?, model = ?, ip_address = ?, updated_at = ?
         WHERE tenant_id = ? AND id = ?`,
      )
      .run(
        patch.kind ?? existing.kind,
        patch.platform ?? existing.platform,
        patch.hostname !== undefined ? patch.hostname.trim() : existing.hostname,
        patch.serial !== undefined ? normalizeOptional(patch.serial) : existing.serial,
        patch.macAddress !== undefined ? normalizeMac(patch.macAddress) : existing.macAddress,
        patch.osName !== undefined ? normalizeOptional(patch.osName) : existing.osName,
        patch.osVersion !== undefined ? normalizeOptional(patch.osVersion) : existing.osVersion,
        patch.vendor !== undefined ? normalizeOptional(patch.vendor) : existing.vendor,
        patch.model !== undefined ? normalizeOptional(patch.model) : existing.model,
        patch.ipAddress !== undefined ? normalizeOptional(patch.ipAddress) : existing.ipAddress,
        now,
        tenantId,
        deviceId,
      );

    const updated = this.getDevice(tenantId, deviceId)!;
    this.writeAudit("fleet_device.updated", "fleet_device", deviceId, actor, tenantId, existing, updated, now);
    return updated;
  }

  deleteDevice(tenantId: string, deviceId: string, actor: string, timestamp?: string): boolean {
    const existing = this.getDevice(tenantId, deviceId);
    if (!existing) return false;
    const now = timestamp ?? new Date().toISOString();
    const res = this.db
      .prepare("DELETE FROM fleet_devices WHERE tenant_id = ? AND id = ?")
      .run(tenantId, deviceId);
    if (res.changes > 0) {
      this.writeAudit("fleet_device.deleted", "fleet_device", deviceId, actor, tenantId, existing, null, now);
      return true;
    }
    return false;
  }

  recordFact(input: RecordDeviceFactInput): DeviceFactDbRow {
    const id = randomUUID();
    const observedAt = input.observedAt ?? new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO device_facts
         (id, device_id, tenant_id, fact_kind, check_id, status, summary, current_value, recommended_value, source, observed_at, expires_at, raw_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.deviceId,
        input.tenantId,
        input.factKind,
        normalizeOptional(input.checkId),
        input.status,
        input.summary.trim(),
        normalizeOptional(input.currentValue),
        normalizeOptional(input.recommendedValue),
        input.source,
        observedAt,
        normalizeOptional(input.expiresAt),
        JSON.stringify(input.raw ?? {}),
      );

    // Keep device last_seen_at fresh when facts arrive.
    this.db
      .prepare(
        `UPDATE fleet_devices
         SET last_seen_at = CASE WHEN last_seen_at IS NULL OR last_seen_at < ? THEN ? ELSE last_seen_at END,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(observedAt, observedAt, observedAt, input.deviceId);

    const row = this.db.prepare("SELECT * FROM device_facts WHERE id = ?").get(id) as Row;
    return mapFactRow(row);
  }

  // ---- RMM / Network Connections & Client Mapping ----

  listConnections(): RmmConnectionDbRow[] {
    const rows = this.db
      .prepare("SELECT * FROM rmm_connections ORDER BY vendor ASC, display_name ASC")
      .all() as Row[];
    return rows.map(mapConnectionRow);
  }

  getConnection(id: string): RmmConnectionDbRow | null {
    const row = this.db.prepare("SELECT * FROM rmm_connections WHERE id = ?").get(id) as Row | undefined;
    return row ? mapConnectionRow(row) : null;
  }

  upsertConnection(input: UpsertRmmConnectionInput): RmmConnectionDbRow {
    const now = input.timestamp ?? new Date().toISOString();
    const existing = input.id ? this.getConnection(input.id) : null;
    const id = existing ? existing.id : input.id ?? randomUUID();

    if (existing) {
      this.db
        .prepare(
          `UPDATE rmm_connections
           SET vendor = ?, display_name = ?, base_url = ?, secretRef = ?, enabled = ?, dispatch_enabled = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          input.vendor,
          input.displayName.trim(),
          input.baseUrl.trim(),
          input.secretRef.trim(),
          input.enabled === false ? 0 : 1,
          input.dispatchEnabled === true ? 1 : 0,
          now,
          id,
        );
    } else {
      this.db
        .prepare(
          `INSERT INTO rmm_connections
           (id, vendor, display_name, base_url, secretRef, enabled, dispatch_enabled, last_sync_status, device_count, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'never', 0, ?, ?, ?)`,
        )
        .run(
          id,
          input.vendor,
          input.displayName.trim(),
          input.baseUrl.trim(),
          input.secretRef.trim(),
          input.enabled === false ? 0 : 1,
          input.dispatchEnabled === true ? 1 : 0,
          input.actor,
          now,
          now,
        );
    }

    const saved = this.getConnection(id)!;
    this.writeAudit(
      existing ? "rmm_connection.updated" : "rmm_connection.created",
      "rmm_connection",
      id,
      input.actor,
      null,
      existing,
      saved,
      now,
    );
    return saved;
  }

  updateConnectionSyncState(
    id: string,
    status: "ok" | "error",
    deviceCount: number,
    errorMessage: string | null,
    timestamp?: string,
  ): RmmConnectionDbRow | null {
    const existing = this.getConnection(id);
    if (!existing) return null;
    const now = timestamp ?? new Date().toISOString();
    this.db
      .prepare(
        `UPDATE rmm_connections
         SET last_sync_at = ?, last_sync_status = ?, last_sync_error = ?, device_count = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(now, status, errorMessage, deviceCount, now, id);
    return this.getConnection(id);
  }

  deleteConnection(id: string, actor: string, timestamp?: string): boolean {
    const existing = this.getConnection(id);
    if (!existing) return false;
    const now = timestamp ?? new Date().toISOString();
    const res = this.db.prepare("DELETE FROM rmm_connections WHERE id = ?").run(id);
    if (res.changes > 0) {
      this.writeAudit("rmm_connection.deleted", "rmm_connection", id, actor, null, existing, null, now);
      return true;
    }
    return false;
  }

  listClientMaps(connectionId: string): RmmClientMapDbRow[] {
    const rows = this.db
      .prepare("SELECT * FROM rmm_client_maps WHERE connection_id = ? ORDER BY external_org_name ASC")
      .all(connectionId) as Row[];
    return rows.map(mapClientMapRow);
  }

  listClientMapsForTenant(tenantId: string): RmmClientMapDbRow[] {
    const rows = this.db
      .prepare("SELECT * FROM rmm_client_maps WHERE tenant_id = ? ORDER BY external_org_name ASC")
      .all(tenantId) as Row[];
    return rows.map(mapClientMapRow);
  }

  replaceClientMaps(
    connectionId: string,
    entries: readonly Omit<UpsertRmmClientMapInput, "connectionId" | "actor" | "timestamp">[],
    actor: string,
    timestamp?: string,
  ): RmmClientMapDbRow[] {
    const now = timestamp ?? new Date().toISOString();
    const before = this.listClientMaps(connectionId);
    const tx = this.db.transaction(() => {
      this.db.prepare("DELETE FROM rmm_client_maps WHERE connection_id = ?").run(connectionId);
      const stmt = this.db.prepare(
        `INSERT INTO rmm_client_maps
         (id, connection_id, external_org_id, external_org_name, tenant_id, role, enclave_tenant_id, site_label, confidence_note, mapped_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const e of entries) {
        stmt.run(
          randomUUID(),
          connectionId,
          e.externalOrgId.trim(),
          e.externalOrgName.trim(),
          e.tenantId.trim(),
          e.role,
          normalizeOptional(e.enclaveTenantId),
          normalizeOptional(e.siteLabel),
          normalizeOptional(e.confidenceNote),
          actor,
          now,
        );
      }
    });
    tx();
    const after = this.listClientMaps(connectionId);
    this.writeAudit("rmm_client_map.replaced", "rmm_connection", connectionId, actor, null, before, after, now);
    return after;
  }

  // ---- Per-Tenant Source Assignments ----

  listSourceAssignments(tenantId: string): TenantSourceAssignmentDbRow[] {
    const rows = this.db
      .prepare("SELECT * FROM tenant_source_assignments WHERE tenant_id = ? ORDER BY role ASC, source ASC")
      .all(tenantId) as Row[];
    return rows.map(mapSourceAssignmentRow);
  }

  replaceSourceAssignments(
    tenantId: string,
    assignments: readonly Omit<UpsertSourceAssignmentInput, "tenantId" | "actor" | "timestamp">[],
    actor: string,
    timestamp?: string,
  ): TenantSourceAssignmentDbRow[] {
    const now = timestamp ?? new Date().toISOString();
    const before = this.listSourceAssignments(tenantId);
    const tx = this.db.transaction(() => {
      this.db.prepare("DELETE FROM tenant_source_assignments WHERE tenant_id = ?").run(tenantId);
      const stmt = this.db.prepare(
        `INSERT INTO tenant_source_assignments
         (id, tenant_id, role, source, connection_id, enabled, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const a of assignments) {
        stmt.run(
          randomUUID(),
          tenantId,
          a.role,
          a.source,
          normalizeOptional(a.connectionId),
          a.enabled === false ? 0 : 1,
          actor,
          now,
        );
      }
    });
    tx();
    const after = this.listSourceAssignments(tenantId);
    this.writeAudit("source_assignments.replaced", "tenant", tenantId, actor, tenantId, before, after, now);
    return after;
  }

  // ---- First-Party Portal Agents & Enrolment Tokens ----

  createEnrolmentToken(input: CreateAgentTokenInput): AgentEnrolmentTokenDbRow {
    const now = input.timestamp ?? new Date().toISOString();
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO agent_enrolment_tokens
         (id, tenant_id, label, enclave_tenant_id, site_label, secretHash, max_uses, uses, expires_at, revoked_at, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, ?, ?)`,
      )
      .run(
        id,
        input.tenantId,
        input.label.trim(),
        normalizeOptional(input.enclaveTenantId),
        normalizeOptional(input.siteLabel),
        input.tokenHash,
        input.maxUses,
        input.expiresAt,
        input.actor,
        now,
      );

    const saved = mapTokenRow(
      this.db.prepare("SELECT * FROM agent_enrolment_tokens WHERE id = ?").get(id) as Row,
    );
    this.writeAudit(
      "agent_token.created",
      "agent_enrolment_token",
      id,
      input.actor,
      input.tenantId,
      null,
      { id, label: saved.label, maxUses: saved.maxUses, expiresAt: saved.expiresAt },
      now,
    );
    return saved;
  }

  listEnrolmentTokens(tenantId: string): AgentEnrolmentTokenDbRow[] {
    const rows = this.db
      .prepare("SELECT * FROM agent_enrolment_tokens WHERE tenant_id = ? ORDER BY created_at DESC")
      .all(tenantId) as Row[];
    return rows.map(mapTokenRow);
  }

  consumeEnrolmentToken(tokenHash: string, nowIso: string): AgentEnrolmentTokenDbRow | null {
    const tx = this.db.transaction((): AgentEnrolmentTokenDbRow | null => {
      const row = this.db
        .prepare("SELECT * FROM agent_enrolment_tokens WHERE secretHash = ?")
        .get(tokenHash) as Row | undefined;
      if (!row) return null;
      const token = mapTokenRow(row);
      if (token.revokedAt !== null) return null;
      if (token.expiresAt <= nowIso) return null;
      if (token.uses >= token.maxUses) return null;

      this.db
        .prepare("UPDATE agent_enrolment_tokens SET uses = uses + 1 WHERE id = ?")
        .run(token.id);
      return { ...token, uses: token.uses + 1 };
    });
    return tx();
  }

  registerAgent(input: RegisterAgentInput): PortalAgentDbRow {
    const now = input.timestamp ?? new Date().toISOString();
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO portal_agents
         (id, device_id, tenant_id, version, role, state, enclave_tenant_id, site_label, secretHash, last_checkin_at, last_result_status, last_result_count, enrolled_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, NULL, 0, ?, NULL)`,
      )
      .run(
        id,
        input.deviceId,
        input.tenantId,
        input.version,
        input.role ?? "endpoint",
        normalizeOptional(input.enclaveTenantId),
        normalizeOptional(input.siteLabel),
        input.credentialHash,
        now,
        now,
      );

    this.writeAudit(
      "agent.enrolled",
      "portal_agent",
      id,
      `agent:${id}`,
      input.tenantId,
      null,
      { agentId: id, deviceId: input.deviceId, version: input.version },
      now,
    );
    return this.getAgentById(id)!;
  }

  getAgentById(agentId: string): PortalAgentDbRow | null {
    const row = this.db
      .prepare(
        `SELECT a.*, d.hostname, d.platform, d.os_name, d.os_version
         FROM portal_agents a
         JOIN fleet_devices d ON d.id = a.device_id
         WHERE a.id = ?`,
      )
      .get(agentId) as Row | undefined;
    return row ? mapAgentRow(row) : null;
  }

  getAgentByCredentialHash(credentialHash: string): PortalAgentDbRow | null {
    const row = this.db
      .prepare(
        `SELECT a.*, d.hostname, d.platform, d.os_name, d.os_version
         FROM portal_agents a
         JOIN fleet_devices d ON d.id = a.device_id
         WHERE a.secretHash = ?`,
      )
      .get(credentialHash) as Row | undefined;
    return row ? mapAgentRow(row) : null;
  }

  listAgents(tenantId: string): PortalAgentDbRow[] {
    const rows = this.db
      .prepare(
        `SELECT a.*, d.hostname, d.platform, d.os_name, d.os_version
         FROM portal_agents a
         JOIN fleet_devices d ON d.id = a.device_id
         WHERE a.tenant_id = ?
         ORDER BY lower(d.hostname) ASC`,
      )
      .all(tenantId) as Row[];
    return rows.map(mapAgentRow);
  }

  recordAgentCheckin(
    agentId: string,
    version: string,
    resultStatus: string | null,
    resultCount: number,
    timestamp?: string,
  ): PortalAgentDbRow | null {
    const now = timestamp ?? new Date().toISOString();
    this.db
      .prepare(
        `UPDATE portal_agents
         SET version = ?, last_checkin_at = ?, last_result_status = ?, last_result_count = ?,
             state = CASE WHEN revoked_at IS NULL THEN 'active' ELSE state END
         WHERE id = ?`,
      )
      .run(version, now, resultStatus, resultCount, agentId);
    return this.getAgentById(agentId);
  }

  setAgentRole(
    tenantId: string,
    agentId: string,
    role: string,
    actor: string,
    timestamp?: string,
  ): PortalAgentDbRow | null {
    const existing = this.getAgentById(agentId);
    if (!existing || existing.tenantId !== tenantId) return null;
    const now = timestamp ?? new Date().toISOString();
    this.db
      .prepare("UPDATE portal_agents SET role = ? WHERE id = ? AND tenant_id = ?")
      .run(role, agentId, tenantId);
    const updated = this.getAgentById(agentId)!;
    this.writeAudit(
      "agent.role_updated",
      "portal_agent",
      agentId,
      actor,
      tenantId,
      { role: existing.role },
      { role: updated.role },
      now,
    );
    return updated;
  }

  revokeAgent(
    tenantId: string,
    agentId: string,
    actor: string,
    timestamp?: string,
  ): PortalAgentDbRow | null {
    const existing = this.getAgentById(agentId);
    if (!existing || existing.tenantId !== tenantId) return null;
    const now = timestamp ?? new Date().toISOString();
    this.db
      .prepare("UPDATE portal_agents SET state = 'revoked', revoked_at = ? WHERE id = ? AND tenant_id = ?")
      .run(now, agentId, tenantId);
    const updated = this.getAgentById(agentId)!;
    this.writeAudit(
      "agent.revoked",
      "portal_agent",
      agentId,
      actor,
      tenantId,
      { state: existing.state },
      { state: "revoked", revokedAt: now },
      now,
    );
    return updated;
  }

  // ---- Approved RMM Script Allow-List & Gated Dispatches (migration 0147) ----

  upsertRmmScripts(
    connectionId: string,
    scripts: readonly { externalScriptId: string; name: string; description?: string | null }[],
    timestamp?: string,
  ): RmmScriptDbRow[] {
    const now = timestamp ?? new Date().toISOString();
    const tx = this.db.transaction(() => {
      for (const script of scripts) {
        const extId = script.externalScriptId.trim();
        const name = script.name.trim();
        if (!extId || !name) continue;
        const existing = this.db
          .prepare("SELECT id FROM rmm_scripts WHERE connection_id = ? AND external_script_id = ?")
          .get(connectionId, extId) as { id: string } | undefined;
        if (existing) {
          this.db
            .prepare("UPDATE rmm_scripts SET name = ?, description = ?, updated_at = ? WHERE id = ?")
            .run(name, script.description?.trim() || null, now, existing.id);
        } else {
          this.db
            .prepare(
              `INSERT INTO rmm_scripts
                (id, connection_id, external_script_id, name, description, approved, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
            )
            .run(`rmmscr_${randomUUID()}`, connectionId, extId, name, script.description?.trim() || null, now, now);
        }
      }
    });
    tx();
    return this.listRmmScripts(connectionId);
  }

  listRmmScripts(connectionId: string, options: { approvedOnly?: boolean } = {}): RmmScriptDbRow[] {
    const sql = options.approvedOnly
      ? "SELECT * FROM rmm_scripts WHERE connection_id = ? AND approved = 1 ORDER BY name ASC"
      : "SELECT * FROM rmm_scripts WHERE connection_id = ? ORDER BY approved DESC, name ASC";
    const rows = this.db.prepare(sql).all(connectionId) as Row[];
    return rows.map((row) => ({
      id: String(row["id"]),
      connectionId: String(row["connection_id"]),
      externalScriptId: String(row["external_script_id"]),
      name: String(row["name"]),
      description: row["description"] == null ? null : String(row["description"]),
      approved: Number(row["approved"] ?? 0) === 1,
      approvedBy: row["approved_by"] == null ? null : String(row["approved_by"]),
      approvedAt: row["approved_at"] == null ? null : String(row["approved_at"]),
      createdAt: String(row["created_at"]),
      updatedAt: String(row["updated_at"]),
    }));
  }

  getRmmScript(connectionId: string, scriptId: string): RmmScriptDbRow | null {
    const row = this.db
      .prepare("SELECT * FROM rmm_scripts WHERE connection_id = ? AND id = ?")
      .get(connectionId, scriptId) as Row | undefined;
    if (!row) return null;
    return {
      id: String(row["id"]),
      connectionId: String(row["connection_id"]),
      externalScriptId: String(row["external_script_id"]),
      name: String(row["name"]),
      description: row["description"] == null ? null : String(row["description"]),
      approved: Number(row["approved"] ?? 0) === 1,
      approvedBy: row["approved_by"] == null ? null : String(row["approved_by"]),
      approvedAt: row["approved_at"] == null ? null : String(row["approved_at"]),
      createdAt: String(row["created_at"]),
      updatedAt: String(row["updated_at"]),
    };
  }

  setRmmScriptApproval(
    connectionId: string,
    scriptId: string,
    approved: boolean,
    actor: string,
    timestamp?: string,
  ): RmmScriptDbRow | null {
    const existing = this.getRmmScript(connectionId, scriptId);
    if (!existing) return null;
    const now = timestamp ?? new Date().toISOString();
    this.db
      .prepare(
        `UPDATE rmm_scripts
         SET approved = ?, approved_by = ?, approved_at = ?, updated_at = ?
         WHERE connection_id = ? AND id = ?`,
      )
      .run(approved ? 1 : 0, approved ? actor : null, approved ? now : null, now, connectionId, scriptId);
    const updated = this.getRmmScript(connectionId, scriptId)!;
    this.writeAudit(
      approved ? "rmm_script.approved" : "rmm_script.revoked",
      "rmm_script",
      scriptId,
      actor,
      "_global",
      { approved: existing.approved },
      { approved: updated.approved },
      now,
    );
    return updated;
  }

  createRmmDispatch(input: {
    tenantId: string;
    deviceId: string;
    connectionId: string;
    scriptId: string;
    externalDeviceId: string;
    externalScriptId: string;
    runRef: string | null;
    params: Record<string, unknown>;
    state: "queued" | "running" | "succeeded" | "failed";
    output: string;
    evidenceArtifactId?: string | null;
    requestedBy: string;
    requestedAt?: string;
    completedAt?: string | null;
  }): RmmDispatchDbRow {
    const id = `rmmdsp_${randomUUID()}`;
    const now = input.requestedAt ?? new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO rmm_dispatches
          (id, tenant_id, device_id, connection_id, script_id, external_device_id, external_script_id,
           run_ref, params_json, state, output, evidence_artifact_id, requested_by, requested_at, completed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.tenantId,
        input.deviceId,
        input.connectionId,
        input.scriptId,
        input.externalDeviceId,
        input.externalScriptId,
        input.runRef,
        JSON.stringify(input.params ?? {}),
        input.state,
        input.output ?? "",
        input.evidenceArtifactId ?? null,
        input.requestedBy,
        now,
        input.completedAt ?? null,
      );
    this.writeAudit(
      "rmm_dispatch.executed",
      "rmm_dispatch",
      id,
      input.requestedBy,
      input.tenantId,
      null,
      {
        deviceId: input.deviceId,
        scriptId: input.scriptId,
        state: input.state,
        evidenceArtifactId: input.evidenceArtifactId ?? null,
      },
      now,
    );
    return this.getRmmDispatch(input.tenantId, id)!;
  }

  getRmmDispatch(tenantId: string, dispatchId: string): RmmDispatchDbRow | null {
    const row = this.db
      .prepare(
        `SELECT d.*, s.name AS script_name
         FROM rmm_dispatches d
         LEFT JOIN rmm_scripts s ON s.id = d.script_id
         WHERE d.tenant_id = ? AND d.id = ?`,
      )
      .get(tenantId, dispatchId) as Row | undefined;
    if (!row) return null;
    let params: Record<string, unknown> = {};
    try {
      params = JSON.parse(String(row["params_json"] ?? "{}")) as Record<string, unknown>;
    } catch {
      params = {};
    }
    return {
      id: String(row["id"]),
      tenantId: String(row["tenant_id"]),
      deviceId: String(row["device_id"]),
      connectionId: String(row["connection_id"]),
      scriptId: String(row["script_id"]),
      scriptName: row["script_name"] == null ? null : String(row["script_name"]),
      externalDeviceId: String(row["external_device_id"]),
      externalScriptId: String(row["external_script_id"]),
      runRef: row["run_ref"] == null ? null : String(row["run_ref"]),
      params,
      state: String(row["state"]) as RmmDispatchDbRow["state"],
      output: String(row["output"] ?? ""),
      evidenceArtifactId: row["evidence_artifact_id"] == null ? null : String(row["evidence_artifact_id"]),
      requestedBy: String(row["requested_by"]),
      requestedAt: String(row["requested_at"]),
      completedAt: row["completed_at"] == null ? null : String(row["completed_at"]),
    };
  }

  listRmmDispatches(tenantId: string, deviceId?: string): RmmDispatchDbRow[] {
    const rows = (
      deviceId
        ? this.db
            .prepare(
              `SELECT d.*, s.name AS script_name
               FROM rmm_dispatches d
               LEFT JOIN rmm_scripts s ON s.id = d.script_id
               WHERE d.tenant_id = ? AND d.device_id = ?
               ORDER BY d.requested_at DESC`,
            )
            .all(tenantId, deviceId)
        : this.db
            .prepare(
              `SELECT d.*, s.name AS script_name
               FROM rmm_dispatches d
               LEFT JOIN rmm_scripts s ON s.id = d.script_id
               WHERE d.tenant_id = ?
               ORDER BY d.requested_at DESC`,
            )
            .all(tenantId)
    ) as Row[];
    return rows.map((row) => {
      let params: Record<string, unknown> = {};
      try {
        params = JSON.parse(String(row["params_json"] ?? "{}")) as Record<string, unknown>;
      } catch {
        params = {};
      }
      return {
        id: String(row["id"]),
        tenantId: String(row["tenant_id"]),
        deviceId: String(row["device_id"]),
        connectionId: String(row["connection_id"]),
        scriptId: String(row["script_id"]),
        scriptName: row["script_name"] == null ? null : String(row["script_name"]),
        externalDeviceId: String(row["external_device_id"]),
        externalScriptId: String(row["external_script_id"]),
        runRef: row["run_ref"] == null ? null : String(row["run_ref"]),
        params,
        state: String(row["state"]) as RmmDispatchDbRow["state"],
        output: String(row["output"] ?? ""),
        evidenceArtifactId: row["evidence_artifact_id"] == null ? null : String(row["evidence_artifact_id"]),
        requestedBy: String(row["requested_by"]),
        requestedAt: String(row["requested_at"]),
        completedAt: row["completed_at"] == null ? null : String(row["completed_at"]),
      };
    });
  }

  // ---- Signed Agent Release Channels & Evidence Uploads (migration 0148) ----

  listAgentReleases(): AgentReleaseDbRow[] {
    const rows = this.db
      .prepare("SELECT * FROM agent_releases ORDER BY CASE channel WHEN 'pilot' THEN 0 ELSE 1 END")
      .all() as Row[];
    return rows.map((row) => ({
      channel: (String(row["channel"]) === "all" ? "all" : "pilot") as "pilot" | "all",
      version: String(row["version"]),
      artifacts: (() => {
        try {
          return JSON.parse(String(row["artifacts_json"] ?? "{}")) as AgentReleaseDbRow["artifacts"];
        } catch {
          return {};
        }
      })(),
      minSupportedVersion: row["min_supported_version"] == null ? null : String(row["min_supported_version"]),
      releaseNotes: String(row["release_notes"] ?? ""),
      promotedFrom: row["promoted_from"] == null ? null : (String(row["promoted_from"]) as "pilot" | "all"),
      publishedBy: String(row["published_by"]),
      publishedAt: String(row["published_at"]),
      updatedAt: String(row["updated_at"]),
    }));
  }

  getAgentRelease(channel: "pilot" | "all"): AgentReleaseDbRow | null {
    return this.listAgentReleases().find((r) => r.channel === channel) ?? null;
  }

  upsertAgentRelease(input: {
    channel: "pilot" | "all";
    version: string;
    artifacts: AgentReleaseDbRow["artifacts"];
    minSupportedVersion?: string | null;
    releaseNotes?: string;
    promotedFrom?: "pilot" | "all" | null;
    action?: "published" | "promoted" | "rolled-back";
    actor: string;
    now?: string;
  }): AgentReleaseDbRow {
    const now = input.now ?? new Date().toISOString();
    const existing = this.getAgentRelease(input.channel);
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO agent_releases
            (channel, version, artifacts_json, min_supported_version, release_notes, promoted_from,
             published_by, published_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(channel) DO UPDATE SET
             version = excluded.version,
             artifacts_json = excluded.artifacts_json,
             min_supported_version = excluded.min_supported_version,
             release_notes = excluded.release_notes,
             promoted_from = excluded.promoted_from,
             published_by = excluded.published_by,
             published_at = excluded.published_at,
             updated_at = excluded.updated_at`,
        )
        .run(
          input.channel,
          input.version.trim(),
          JSON.stringify(input.artifacts ?? {}),
          input.minSupportedVersion?.trim() || null,
          input.releaseNotes?.trim() ?? "",
          input.promotedFrom ?? null,
          input.actor,
          now,
          now,
        );

      this.db
        .prepare(
          `INSERT INTO agent_release_history (id, channel, version, action, actor, at, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          `agrel_${randomUUID()}`,
          input.channel,
          input.version.trim(),
          input.action ?? "published",
          input.actor,
          now,
          input.releaseNotes?.trim() ?? "",
        );
    });
    tx();
    const saved = this.getAgentRelease(input.channel)!;
    this.writeAudit(
      `agent_release.${input.action ?? "published"}`,
      "agent_release",
      input.channel,
      input.actor,
      "_global",
      existing ? { version: existing.version } : null,
      { channel: saved.channel, version: saved.version },
      now,
    );
    return saved;
  }

  promotePilotReleaseToAll(actor: string, notes?: string, timestamp?: string): AgentReleaseDbRow | null {
    const pilot = this.getAgentRelease("pilot");
    if (!pilot) return null;
    return this.upsertAgentRelease({
      channel: "all",
      version: pilot.version,
      artifacts: pilot.artifacts,
      minSupportedVersion: pilot.minSupportedVersion,
      releaseNotes: notes?.trim() || pilot.releaseNotes || `Promoted v${pilot.version} from pilot`,
      promotedFrom: "pilot",
      action: "promoted",
      actor,
      now: timestamp,
    });
  }

  listAgentReleaseHistory(limit = 30): AgentReleaseHistoryDbRow[] {
    const rows = this.db
      .prepare("SELECT * FROM agent_release_history ORDER BY at DESC LIMIT ?")
      .all(limit) as Row[];
    return rows.map((row) => ({
      id: String(row["id"]),
      channel: (String(row["channel"]) === "all" ? "all" : "pilot") as "pilot" | "all",
      version: String(row["version"]),
      action: String(row["action"]) as AgentReleaseHistoryDbRow["action"],
      actor: String(row["actor"]),
      at: String(row["at"]),
      notes: String(row["notes"] ?? ""),
    }));
  }

  recordAgentEvidenceUpload(input: {
    agentId: string;
    tenantId: string;
    deviceId: string;
    evidenceArtifactId: string;
    filename: string;
    sha256: string;
    checkIds: readonly string[];
    uploadedAt?: string;
  }): AgentEvidenceUploadDbRow {
    const id = `agev_${randomUUID()}`;
    const uploadedAt = input.uploadedAt ?? new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO agent_evidence_uploads
          (id, agent_id, tenant_id, device_id, evidence_artifact_id, filename, sha256, check_ids_json, uploaded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.agentId,
        input.tenantId,
        input.deviceId,
        input.evidenceArtifactId,
        input.filename,
        input.sha256,
        JSON.stringify(input.checkIds ?? []),
        uploadedAt,
      );
    return {
      id,
      agentId: input.agentId,
      tenantId: input.tenantId,
      deviceId: input.deviceId,
      evidenceArtifactId: input.evidenceArtifactId,
      filename: input.filename,
      sha256: input.sha256,
      checkIds: [...input.checkIds],
      uploadedAt,
    };
  }
}
