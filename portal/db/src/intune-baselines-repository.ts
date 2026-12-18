// Intune CIS & STIG Baseline Console repository (migration 0146_intune_cis_baselines.sql, EPIC-044).
import { randomUUID } from "node:crypto";
import Database from "better-sqlite3";
import type {
  IntuneBaselineConflictNote,
  IntuneBaselineControlFinding,
  IntuneBaselineDeployedPolicyRef,
  IntuneBaselineDeploymentRecord,
  IntuneBaselineDeploymentState,
  IntuneBaselineDeviceResultRecord,
  IntuneBaselineDeviceSettingState,
  IntuneBaselineDriftFinding,
  IntuneBaselineDriftPolicySummary,
  IntuneBaselineDriftRunRecord,
  IntuneBaselineDriftSummary,
  IntuneBaselineExceptionRecord,
  IntuneBaselineExecutionMode,
  IntuneBaselinePackageDetail,
  IntuneBaselinePackageSummary,
  IntuneBaselinePackageUsage,
  IntuneBaselinePolicyProvenance,
  IntuneBaselinePolicyRecord,
  IntuneBaselineRingStage,
  IntuneBaselineSourceKind,
  IntuneBaselineStageEvent,
  NormalizedIntuneBaselinePolicy,
  NormalizedIntuneBaselineSetting,
} from "@m365-assess/contracts/intune-baselines";
import { SchemaVersionError } from "./repository.js";
import {
  SCHEMA_VERSIONS_TABLE,
  loadMigrations,
  runMigrations,
  type OpenSqliteRepositoryOptions,
} from "./sqlite-repository.js";

type Row = Record<string, unknown>;

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function optionalText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function mapPackageSummary(row: Row): IntuneBaselinePackageSummary {
  return {
    id: String(row["id"]),
    name: String(row["name"]),
    sourceKind: String(row["source_kind"]) as IntuneBaselineSourceKind,
    benchmarkVersion: String(row["benchmark_version"]),
    platform: String(row["platform"] ?? "windows10"),
    level: row["level"] == null ? null : String(row["level"]),
    schemaVersion: String(row["schema_version"] ?? "1.0.0"),
    sha256: String(row["sha256"]),
    sourceName: row["source_name"] == null ? null : String(row["source_name"]),
    policyCount: Number(row["policy_count"] ?? 0),
    settingCount: Number(row["setting_count"] ?? 0),
    warnings: parseJson<string[]>(row["warnings_json"], []),
    importedBy: String(row["imported_by"]),
    importedAt: String(row["imported_at"]),
    createdAt: String(row["created_at"]),
  };
}

function mapPolicyRow(row: Row): IntuneBaselinePolicyRecord {
  return {
    id: String(row["id"]),
    packageId: String(row["package_id"]),
    policyKey: String(row["policy_key"]),
    name: String(row["name"]),
    description: String(row["description"] ?? ""),
    platform: String(row["platform"] ?? "windows10"),
    policyType: String(row["policy_type"] ?? "settingsCatalog"),
    format: String(row["format"] ?? "settingsCatalog"),
    technologies: String(row["technologies"] ?? "mdm"),
    policyJson: parseJson<Record<string, unknown>>(row["policy_json"], {}),
    settings: parseJson<NormalizedIntuneBaselineSetting[]>(row["settings_json"], []),
    settingCount: Number(row["setting_count"] ?? 0),
    contentHash: String(row["content_hash"] ?? ""),
    provenance: parseJson<IntuneBaselinePolicyProvenance>(row["provenance_json"], {}),
    checkIdMap: parseJson<Record<string, string>>(row["check_id_map_json"], {}),
  };
}

function mapDeploymentRow(row: Row): IntuneBaselineDeploymentRecord {
  const modeRaw = String(row["execution_mode"] ?? "tracked");
  const executionMode: IntuneBaselineExecutionMode = modeRaw === "live" ? "live" : "tracked";
  return {
    id: String(row["id"]),
    tenantId: String(row["tenant_id"]),
    packageId: String(row["package_id"]),
    ...(row["package_name"] != null ? { packageName: String(row["package_name"]) } : {}),
    stage: String(row["stage"]) as IntuneBaselineRingStage,
    state: String(row["state"]) as IntuneBaselineDeploymentState,
    executionMode,
    pilotGroupId: String(row["pilot_group_id"]),
    pilotGroupName: row["pilot_group_name"] == null ? null : String(row["pilot_group_name"]),
    broadGroupId: row["broad_group_id"] == null ? null : String(row["broad_group_id"]),
    broadGroupName: row["broad_group_name"] == null ? null : String(row["broad_group_name"]),
    policyIds: parseJson<string[]>(row["policy_ids_json"], []),
    deployedPolicies: parseJson<IntuneBaselineDeployedPolicyRef[]>(row["deployed_policies_json"], []),
    conflictSummary: parseJson<IntuneBaselineConflictNote[]>(row["conflict_summary_json"], []),
    stageHistory: parseJson<IntuneBaselineStageEvent[]>(row["stage_history_json"], []),
    rollbackReason: row["rollback_reason"] == null ? null : String(row["rollback_reason"]),
    rolledBackBy: row["rolled_back_by"] == null ? null : String(row["rolled_back_by"]),
    rolledBackAt: row["rolled_back_at"] == null ? null : String(row["rolled_back_at"]),
    lastExecutionAt: row["last_execution_at"] == null ? null : String(row["last_execution_at"]),
    createdBy: String(row["created_by"]),
    createdAt: String(row["created_at"]),
    updatedBy: String(row["updated_by"]),
    updatedAt: String(row["updated_at"]),
  };
}

function mapExceptionRow(row: Row, nowIso: string): IntuneBaselineExceptionRecord {
  const expiresAt = String(row["expires_at"]);
  const revokedAt = row["revoked_at"] == null ? null : String(row["revoked_at"]);
  const expired = expiresAt <= nowIso;
  return {
    id: String(row["id"]),
    tenantId: String(row["tenant_id"]),
    packageId: row["package_id"] == null ? null : String(row["package_id"]),
    policyKey: row["policy_key"] == null ? null : String(row["policy_key"]),
    settingKey: row["setting_key"] == null ? null : String(row["setting_key"]),
    checkId: row["check_id"] == null ? null : String(row["check_id"]),
    groupId: row["group_id"] == null ? null : String(row["group_id"]),
    groupName: row["group_name"] == null ? null : String(row["group_name"]),
    reason: String(row["reason"]),
    expiresAt,
    revokedAt,
    revokedBy: row["revoked_by"] == null ? null : String(row["revoked_by"]),
    createdBy: String(row["created_by"]),
    createdAt: String(row["created_at"]),
    expired,
    active: revokedAt === null && !expired,
  };
}

function mapDriftRunRow(row: Row): IntuneBaselineDriftRunRecord {
  const defaultSummary: IntuneBaselineDriftSummary = {
    aligned: 0,
    drifted: 0,
    missing: 0,
    extra: 0,
    waived: 0,
    policiesCompared: 0,
    policiesMissing: 0,
    livePoliciesUnmatched: 0,
    identical: true,
  };
  return {
    id: String(row["id"]),
    tenantId: String(row["tenant_id"]),
    packageId: String(row["package_id"]),
    deploymentId: row["deployment_id"] == null ? null : String(row["deployment_id"]),
    comparedAt: String(row["compared_at"]),
    matchBy: String(row["match_by"] ?? "Name") === "BestOverlap" ? "BestOverlap" : "Name",
    summary: { ...defaultSummary, ...parseJson<Partial<IntuneBaselineDriftSummary>>(row["summary_json"], {}) },
    policies: parseJson<IntuneBaselineDriftPolicySummary[]>(row["policies_json"], []),
    findings: parseJson<IntuneBaselineDriftFinding[]>(row["findings_json"], []),
    controlFindings: parseJson<IntuneBaselineControlFinding[]>(row["control_findings_json"], []),
    evidenceArtifactId: row["evidence_artifact_id"] == null ? null : String(row["evidence_artifact_id"]),
    recordedBy: String(row["recorded_by"]),
    createdAt: String(row["created_at"]),
  };
}

function mapDeviceResultRow(row: Row): IntuneBaselineDeviceResultRecord {
  return {
    id: String(row["id"]),
    tenantId: String(row["tenant_id"]),
    packageId: String(row["package_id"]),
    deploymentId: row["deployment_id"] == null ? null : String(row["deployment_id"]),
    deviceId: String(row["device_id"]),
    deviceName: String(row["device_name"]),
    userPrincipalName: row["user_principal_name"] == null ? null : String(row["user_principal_name"]),
    osVersion: row["os_version"] == null ? null : String(row["os_version"]),
    passCount: Number(row["pass_count"] ?? 0),
    failCount: Number(row["fail_count"] ?? 0),
    waivedCount: Number(row["waived_count"] ?? 0),
    notApplicableCount: Number(row["not_applicable_count"] ?? 0),
    passRate: Number(row["pass_rate"] ?? 0),
    settings: parseJson<IntuneBaselineDeviceSettingState[]>(row["settings_json"], []),
    observedAt: String(row["observed_at"]),
    updatedAt: String(row["updated_at"]),
  };
}

export interface CreateBaselinePackageDbInput {
  readonly id?: string;
  readonly name: string;
  readonly sourceKind: IntuneBaselineSourceKind;
  readonly benchmarkVersion: string;
  readonly platform: string;
  readonly level: string | null;
  readonly schemaVersion: string;
  readonly sha256: string;
  readonly sourceName: string | null;
  readonly warnings: readonly string[];
  readonly policies: readonly NormalizedIntuneBaselinePolicy[];
  readonly importedBy: string;
  readonly importedAt: string;
  readonly now?: string;
}

export type DeleteBaselinePackageResult =
  | { readonly deleted: true }
  | { readonly deleted: false; readonly reason: "not-found" }
  | { readonly deleted: false; readonly reason: "in-use"; readonly usage: IntuneBaselinePackageUsage };

export interface CreateBaselineDeploymentDbInput {
  readonly tenantId: string;
  readonly packageId: string;
  readonly executionMode?: IntuneBaselineExecutionMode;
  readonly state?: IntuneBaselineDeploymentState;
  readonly pilotGroupId: string;
  readonly pilotGroupName?: string | null;
  readonly broadGroupId?: string | null;
  readonly broadGroupName?: string | null;
  readonly policyIds?: readonly string[];
  readonly deployedPolicies?: readonly IntuneBaselineDeployedPolicyRef[];
  readonly conflictSummary?: readonly IntuneBaselineConflictNote[];
  readonly note?: string | null;
  readonly lastExecutionAt?: string | null;
  readonly actor: string;
  readonly now?: string;
}

export interface CreateBaselineExceptionDbInput {
  readonly tenantId: string;
  readonly packageId?: string | null;
  readonly policyKey?: string | null;
  readonly settingKey?: string | null;
  readonly checkId?: string | null;
  readonly groupId?: string | null;
  readonly groupName?: string | null;
  readonly reason: string;
  readonly expiresAt: string;
  readonly actor: string;
  readonly now?: string;
}

export interface RecordBaselineDriftDbInput {
  readonly tenantId: string;
  readonly packageId: string;
  readonly deploymentId?: string | null;
  readonly comparedAt: string;
  readonly matchBy: "Name" | "BestOverlap";
  readonly summary: IntuneBaselineDriftSummary;
  readonly policies: readonly IntuneBaselineDriftPolicySummary[];
  readonly findings: readonly IntuneBaselineDriftFinding[];
  readonly controlFindings: readonly IntuneBaselineControlFinding[];
  readonly evidenceArtifactId?: string | null;
  readonly recordedBy: string;
  readonly now?: string;
}

export interface UpsertDeviceBaselineResultDbInput {
  readonly tenantId: string;
  readonly packageId: string;
  readonly deploymentId?: string | null;
  readonly deviceId: string;
  readonly deviceName: string;
  readonly userPrincipalName?: string | null;
  readonly osVersion?: string | null;
  readonly passCount: number;
  readonly failCount: number;
  readonly waivedCount: number;
  readonly notApplicableCount: number;
  readonly passRate: number;
  readonly settings: readonly IntuneBaselineDeviceSettingState[];
  readonly observedAt: string;
  readonly now?: string;
}

const NEXT_STAGE: Record<IntuneBaselineRingStage, IntuneBaselineRingStage | null> = {
  pilot: "broad",
  broad: "all",
  all: null,
};

export class SqliteIntuneBaselinesRepository {
  private readonly db: Database.Database;
  private readonly ownsDb: boolean;

  constructor(db: Database.Database, ownsDb = false) {
    this.db = db;
    this.ownsDb = ownsDb;
    const hasTable = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'intune_baseline_packages'")
      .get();
    if (!hasTable) {
      throw new SchemaVersionError(0, 146);
    }
  }

  static open(
    filePath: string,
    options: Partial<OpenSqliteRepositoryOptions> = {},
  ): SqliteIntuneBaselinesRepository {
    const db = new Database(filePath);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    try {
      const migrations = options.migrations ?? loadMigrations(options.migrationsDir);
      db.exec(SCHEMA_VERSIONS_TABLE);
      runMigrations(db, migrations);
      return new SqliteIntuneBaselinesRepository(db, true);
    } catch (err) {
      db.close();
      throw err;
    }
  }

  close(): void {
    if (this.ownsDb) this.db.close();
  }

  // ---- Baseline Packages (Portal-wide) ----

  importPackage(input: CreateBaselinePackageDbInput): IntuneBaselinePackageDetail {
    const id = input.id ?? `ibpkg_${randomUUID()}`;
    const now = input.now ?? new Date().toISOString();
    const settingTotal = input.policies.reduce(
      (sum, p) => sum + (typeof p.settingCount === "number" ? p.settingCount : p.settings.length),
      0,
    );

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO intune_baseline_packages
            (id, name, source_kind, benchmark_version, platform, level, schema_version, sha256,
             source_name, policy_count, setting_count, warnings_json, imported_by, imported_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          input.name.trim(),
          input.sourceKind,
          input.benchmarkVersion.trim(),
          input.platform.trim() || "windows10",
          optionalText(input.level),
          input.schemaVersion.trim() || "1.0.0",
          input.sha256.trim(),
          optionalText(input.sourceName),
          input.policies.length,
          settingTotal,
          JSON.stringify(input.warnings ?? []),
          input.importedBy,
          input.importedAt,
          now,
        );

      const insertPolicy = this.db.prepare(
        `INSERT INTO intune_baseline_policies
          (id, package_id, policy_key, name, description, platform, policy_type, format,
           technologies, policy_json, settings_json, setting_count, content_hash, provenance_json, check_id_map_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );

      for (const policy of input.policies) {
        const policyId = `ibpol_${randomUUID()}`;
        const settings = policy.settings ?? [];
        insertPolicy.run(
          policyId,
          id,
          policy.policyKey.trim(),
          policy.name.trim(),
          policy.description ?? "",
          policy.platform ?? input.platform ?? "windows10",
          policy.policyType ?? "settingsCatalog",
          policy.format ?? "settingsCatalog",
          policy.technologies ?? "mdm",
          JSON.stringify(policy.policyJson ?? {}),
          JSON.stringify(settings),
          typeof policy.settingCount === "number" ? policy.settingCount : settings.length,
          policy.contentHash ?? "",
          JSON.stringify(policy.provenance ?? {}),
          JSON.stringify(policy.checkIdMap ?? {}),
        );
      }
    });

    tx();
    return this.getPackage(id)!;
  }

  listPackages(): IntuneBaselinePackageSummary[] {
    const rows = this.db
      .prepare(`SELECT * FROM intune_baseline_packages ORDER BY created_at DESC, name ASC`)
      .all() as Row[];
    return rows.map(mapPackageSummary);
  }

  getPackage(packageId: string): IntuneBaselinePackageDetail | null {
    const row = this.db
      .prepare(`SELECT * FROM intune_baseline_packages WHERE id = ?`)
      .get(packageId) as Row | undefined;
    if (!row) return null;
    const summary = mapPackageSummary(row);
    const policyRows = this.db
      .prepare(`SELECT * FROM intune_baseline_policies WHERE package_id = ? ORDER BY name ASC`)
      .all(packageId) as Row[];
    return {
      ...summary,
      policies: policyRows.map(mapPolicyRow),
    };
  }

  /** Counts the per-tenant history rows (across ALL tenants) that reference a package. */
  getPackageUsage(packageId: string): IntuneBaselinePackageUsage {
    const count = (table: string): number => {
      const row = this.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE package_id = ?`).get(packageId) as
        | { n: number }
        | undefined;
      return Number(row?.n ?? 0);
    };
    return {
      deployments: count("intune_baseline_deployments"),
      driftRuns: count("intune_baseline_drift_runs"),
      deviceResults: count("intune_baseline_device_results"),
      exceptions: count("intune_baseline_exceptions"),
    };
  }

  /**
   * Deletes a package only when no tenant has history for it (T-1000 / PLAN-B-13). A package
   * with deployments, drift runs, device results or exceptions is refused rather than
   * cascading those rows away; migration 0157 enforces the same rule in SQLite.
   */
  deletePackage(packageId: string): DeleteBaselinePackageResult {
    const tx = this.db.transaction((): DeleteBaselinePackageResult => {
      const exists = this.db.prepare(`SELECT 1 FROM intune_baseline_packages WHERE id = ?`).get(packageId);
      if (!exists) return { deleted: false, reason: "not-found" };
      const usage = this.getPackageUsage(packageId);
      if (usage.deployments + usage.driftRuns + usage.deviceResults + usage.exceptions > 0) {
        return { deleted: false, reason: "in-use", usage };
      }
      const result = this.db.prepare(`DELETE FROM intune_baseline_packages WHERE id = ?`).run(packageId);
      return result.changes > 0 ? { deleted: true } : { deleted: false, reason: "not-found" };
    });
    return tx();
  }

  // ---- Staged Ring Deployments (pilot -> broad -> all + rollback) ----

  createDeployment(input: CreateBaselineDeploymentDbInput): IntuneBaselineDeploymentRecord {
    const id = `ibdep_${randomUUID()}`;
    const now = input.now ?? new Date().toISOString();
    const initialHistory: IntuneBaselineStageEvent[] = [
      {
        stage: "pilot",
        action: "deployed",
        actor: input.actor,
        at: now,
        note: optionalText(input.note),
        groupId: input.pilotGroupId.trim(),
        groupName: optionalText(input.pilotGroupName),
      },
    ];

    this.db
      .prepare(
        `INSERT INTO intune_baseline_deployments
          (id, tenant_id, package_id, stage, state, execution_mode, pilot_group_id, pilot_group_name,
           broad_group_id, broad_group_name, policy_ids_json, deployed_policies_json, conflict_summary_json,
           stage_history_json, last_execution_at, created_by, created_at, updated_by, updated_at)
         VALUES (?, ?, ?, 'pilot', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.tenantId,
        input.packageId,
        input.state ?? "active",
        input.executionMode ?? "tracked",
        input.pilotGroupId.trim(),
        optionalText(input.pilotGroupName),
        optionalText(input.broadGroupId),
        optionalText(input.broadGroupName),
        JSON.stringify(input.policyIds ?? []),
        JSON.stringify(input.deployedPolicies ?? []),
        JSON.stringify(input.conflictSummary ?? []),
        JSON.stringify(initialHistory),
        optionalText(input.lastExecutionAt),
        input.actor,
        now,
        input.actor,
        now,
      );

    return this.getDeployment(input.tenantId, id)!;
  }

  listDeployments(tenantId: string): IntuneBaselineDeploymentRecord[] {
    const rows = this.db
      .prepare(
        `SELECT d.*, p.name AS package_name
         FROM intune_baseline_deployments d
         LEFT JOIN intune_baseline_packages p ON p.id = d.package_id
         WHERE d.tenant_id = ?
         ORDER BY d.updated_at DESC`,
      )
      .all(tenantId) as Row[];
    return rows.map(mapDeploymentRow);
  }

  getDeployment(tenantId: string, deploymentId: string): IntuneBaselineDeploymentRecord | null {
    const row = this.db
      .prepare(
        `SELECT d.*, p.name AS package_name
         FROM intune_baseline_deployments d
         LEFT JOIN intune_baseline_packages p ON p.id = d.package_id
         WHERE d.tenant_id = ? AND d.id = ?`,
      )
      .get(tenantId, deploymentId) as Row | undefined;
    return row ? mapDeploymentRow(row) : null;
  }

  advanceDeployment(
    tenantId: string,
    deploymentId: string,
    options: {
      actor: string;
      note?: string | null;
      broadGroupId?: string | null;
      broadGroupName?: string | null;
      deployedPolicies?: readonly IntuneBaselineDeployedPolicyRef[];
      executionMode?: IntuneBaselineExecutionMode;
      lastExecutionAt?: string | null;
      now?: string;
    },
  ): { deployment: IntuneBaselineDeploymentRecord | null; error?: string } {
    const existing = this.getDeployment(tenantId, deploymentId);
    if (!existing) return { deployment: null, error: "not-found" };
    if (existing.state !== "active" && existing.state !== "planned") {
      return { deployment: null, error: `cannot advance deployment in state '${existing.state}'` };
    }
    const nextStage = NEXT_STAGE[existing.stage];
    if (!nextStage) {
      return { deployment: null, error: "deployment is already at final stage 'all'" };
    }

    const now = options.now ?? new Date().toISOString();
    const broadGroupId = optionalText(options.broadGroupId) ?? existing.broadGroupId;
    const broadGroupName = optionalText(options.broadGroupName) ?? existing.broadGroupName;
    if (nextStage === "broad" && !broadGroupId) {
      return { deployment: null, error: "broadGroupId is required to advance to 'broad' ring" };
    }

    const history: IntuneBaselineStageEvent[] = [
      ...existing.stageHistory,
      {
        stage: nextStage,
        action: "advanced",
        actor: options.actor,
        at: now,
        note: optionalText(options.note),
        groupId: nextStage === "broad" ? broadGroupId : null,
        groupName: nextStage === "broad" ? broadGroupName : "All Devices",
      },
    ];

    const deployedPolicies = options.deployedPolicies ?? existing.deployedPolicies ?? [];
    const executionMode = options.executionMode ?? existing.executionMode ?? "tracked";
    const lastExecutionAt = options.lastExecutionAt !== undefined ? options.lastExecutionAt : existing.lastExecutionAt ?? null;

    this.db
      .prepare(
        `UPDATE intune_baseline_deployments
         SET stage = ?, state = 'active', execution_mode = ?, broad_group_id = ?, broad_group_name = ?,
             deployed_policies_json = ?, stage_history_json = ?, last_execution_at = ?, updated_by = ?, updated_at = ?
         WHERE tenant_id = ? AND id = ?`,
      )
      .run(
        nextStage,
        executionMode,
        broadGroupId,
        broadGroupName,
        JSON.stringify(deployedPolicies),
        JSON.stringify(history),
        lastExecutionAt,
        options.actor,
        now,
        tenantId,
        deploymentId,
      );

    return { deployment: this.getDeployment(tenantId, deploymentId)! };
  }

  rollbackDeployment(
    tenantId: string,
    deploymentId: string,
    options: {
      reason: string;
      actor: string;
      deployedPolicies?: readonly IntuneBaselineDeployedPolicyRef[];
      lastExecutionAt?: string | null;
      now?: string;
    },
  ): { deployment: IntuneBaselineDeploymentRecord | null; error?: string } {
    const existing = this.getDeployment(tenantId, deploymentId);
    if (!existing) return { deployment: null, error: "not-found" };
    if (existing.state === "rolled-back") {
      return { deployment: null, error: "deployment is already rolled back" };
    }
    const now = options.now ?? new Date().toISOString();
    const history: IntuneBaselineStageEvent[] = [
      ...existing.stageHistory,
      {
        stage: existing.stage,
        action: "rolled-back",
        actor: options.actor,
        at: now,
        note: options.reason.trim(),
      },
    ];

    const deployedPolicies = options.deployedPolicies ?? existing.deployedPolicies ?? [];
    const lastExecutionAt = options.lastExecutionAt !== undefined ? options.lastExecutionAt : existing.lastExecutionAt ?? null;

    this.db
      .prepare(
        `UPDATE intune_baseline_deployments
         SET state = 'rolled-back', rollback_reason = ?, rolled_back_by = ?, rolled_back_at = ?,
             deployed_policies_json = ?, stage_history_json = ?, last_execution_at = ?, updated_by = ?, updated_at = ?
         WHERE tenant_id = ? AND id = ?`,
      )
      .run(
        options.reason.trim(),
        options.actor,
        now,
        JSON.stringify(deployedPolicies),
        JSON.stringify(history),
        lastExecutionAt,
        options.actor,
        now,
        tenantId,
        deploymentId,
      );

    return { deployment: this.getDeployment(tenantId, deploymentId)! };
  }

  // ---- Time-Bound Expiring Exceptions ----

  createException(input: CreateBaselineExceptionDbInput): IntuneBaselineExceptionRecord {
    const id = `ibexc_${randomUUID()}`;
    const now = input.now ?? new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO intune_baseline_exceptions
          (id, tenant_id, package_id, policy_key, setting_key, check_id, group_id, group_name,
           reason, expires_at, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.tenantId,
        optionalText(input.packageId),
        optionalText(input.policyKey),
        optionalText(input.settingKey),
        optionalText(input.checkId)?.toUpperCase() ?? null,
        optionalText(input.groupId),
        optionalText(input.groupName),
        input.reason.trim(),
        input.expiresAt.trim(),
        input.actor,
        now,
      );

    const row = this.db
      .prepare(`SELECT * FROM intune_baseline_exceptions WHERE id = ?`)
      .get(id) as Row;
    return mapExceptionRow(row, now);
  }

  listExceptions(
    tenantId: string,
    options: { includeExpired?: boolean; includeRevoked?: boolean; now?: string } = {},
  ): IntuneBaselineExceptionRecord[] {
    const now = options.now ?? new Date().toISOString();
    const rows = this.db
      .prepare(`SELECT * FROM intune_baseline_exceptions WHERE tenant_id = ? ORDER BY created_at DESC`)
      .all(tenantId) as Row[];
    return rows
      .map((r) => mapExceptionRow(r, now))
      .filter((exc) => {
        if (!options.includeRevoked && exc.revokedAt !== null) return false;
        if (!options.includeExpired && exc.expired) return false;
        return true;
      });
  }

  revokeException(tenantId: string, exceptionId: string, actor: string, now?: string): boolean {
    const ts = now ?? new Date().toISOString();
    const result = this.db
      .prepare(
        `UPDATE intune_baseline_exceptions
         SET revoked_at = ?, revoked_by = ?
         WHERE tenant_id = ? AND id = ? AND revoked_at IS NULL`,
      )
      .run(ts, actor, tenantId, exceptionId);
    return result.changes > 0;
  }

  // ---- Drift Readbacks ----

  recordDriftRun(input: RecordBaselineDriftDbInput): IntuneBaselineDriftRunRecord {
    const id = `ibdrf_${randomUUID()}`;
    const now = input.now ?? new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO intune_baseline_drift_runs
          (id, tenant_id, package_id, deployment_id, compared_at, match_by,
           summary_json, policies_json, findings_json, control_findings_json,
           evidence_artifact_id, recorded_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.tenantId,
        input.packageId,
        optionalText(input.deploymentId),
        input.comparedAt,
        input.matchBy,
        JSON.stringify(input.summary),
        JSON.stringify(input.policies),
        JSON.stringify(input.findings),
        JSON.stringify(input.controlFindings),
        optionalText(input.evidenceArtifactId),
        input.recordedBy,
        now,
      );

    const row = this.db
      .prepare(`SELECT * FROM intune_baseline_drift_runs WHERE id = ?`)
      .get(id) as Row;
    return mapDriftRunRow(row);
  }

  listDriftRuns(tenantId: string, packageId?: string, limit = 25): IntuneBaselineDriftRunRecord[] {
    const rows = (
      packageId
        ? this.db
            .prepare(
              `SELECT * FROM intune_baseline_drift_runs
               WHERE tenant_id = ? AND package_id = ?
               ORDER BY compared_at DESC, created_at DESC
               LIMIT ?`,
            )
            .all(tenantId, packageId, limit)
        : this.db
            .prepare(
              `SELECT * FROM intune_baseline_drift_runs
               WHERE tenant_id = ?
               ORDER BY compared_at DESC, created_at DESC
               LIMIT ?`,
            )
            .all(tenantId, limit)
    ) as Row[];
    return rows.map(mapDriftRunRow);
  }

  // ---- Per-Device Compliance Readbacks ----

  upsertDeviceResults(items: readonly UpsertDeviceBaselineResultDbInput[]): IntuneBaselineDeviceResultRecord[] {
    const saved: IntuneBaselineDeviceResultRecord[] = [];
    const tx = this.db.transaction(() => {
      for (const item of items) {
        const now = item.now ?? new Date().toISOString();
        const existing = this.db
          .prepare(
            `SELECT id FROM intune_baseline_device_results
             WHERE tenant_id = ? AND package_id = ? AND device_id = ?`,
          )
          .get(item.tenantId, item.packageId, item.deviceId) as { id: string } | undefined;

        const id = existing?.id ?? `ibdev_${randomUUID()}`;
        this.db
          .prepare(
            `INSERT INTO intune_baseline_device_results
              (id, tenant_id, package_id, deployment_id, device_id, device_name,
               user_principal_name, os_version, pass_count, fail_count, waived_count,
               not_applicable_count, pass_rate, settings_json, observed_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(tenant_id, package_id, device_id) DO UPDATE SET
               deployment_id = excluded.deployment_id,
               device_name = excluded.device_name,
               user_principal_name = excluded.user_principal_name,
               os_version = excluded.os_version,
               pass_count = excluded.pass_count,
               fail_count = excluded.fail_count,
               waived_count = excluded.waived_count,
               not_applicable_count = excluded.not_applicable_count,
               pass_rate = excluded.pass_rate,
               settings_json = excluded.settings_json,
               observed_at = excluded.observed_at,
               updated_at = excluded.updated_at`,
          )
          .run(
            id,
            item.tenantId,
            item.packageId,
            optionalText(item.deploymentId),
            item.deviceId.trim(),
            item.deviceName.trim(),
            optionalText(item.userPrincipalName),
            optionalText(item.osVersion),
            item.passCount,
            item.failCount,
            item.waivedCount,
            item.notApplicableCount,
            item.passRate,
            JSON.stringify(item.settings ?? []),
            item.observedAt,
            now,
          );

        const row = this.db
          .prepare(`SELECT * FROM intune_baseline_device_results WHERE id = ?`)
          .get(id) as Row;
        saved.push(mapDeviceResultRow(row));
      }
    });
    tx();
    return saved;
  }

  listDeviceResults(tenantId: string, packageId?: string): IntuneBaselineDeviceResultRecord[] {
    const rows = (
      packageId
        ? this.db
            .prepare(
              `SELECT * FROM intune_baseline_device_results
               WHERE tenant_id = ? AND package_id = ?
               ORDER BY pass_rate ASC, device_name ASC`,
            )
            .all(tenantId, packageId)
        : this.db
            .prepare(
              `SELECT * FROM intune_baseline_device_results
               WHERE tenant_id = ?
               ORDER BY pass_rate ASC, device_name ASC`,
            )
            .all(tenantId)
    ) as Row[];
    return rows.map(mapDeviceResultRow);
  }
}
