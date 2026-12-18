// Dashboard repository aggregation queries (EPIC-004 SPEC.md §4.1, §5, §7, §9, §11.1, T-0061).
// Provides read-model aggregation queries over Run and Finding rows for per-tenant
// and all-tenants (fleet) views, enforcing caller tenant scope to prevent scope leakage.
// Explicit about empty-state signals when a tenant has no completed run.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { SchemaVersionError } from "./repository.js";
import {
  SCHEMA_VERSIONS_TABLE,
  loadMigrations,
  runMigrations,
  type OpenSqliteRepositoryOptions,
} from "./sqlite-repository.js";

export interface SqliteDashboardRepositoryOptions {
  /** Root directory containing persisted run artifacts (used to read per-tenant CSV telemetry). */
  readonly artifactRoot?: string;
}

export interface OpenSqliteDashboardRepositoryOptions
  extends OpenSqliteRepositoryOptions,
    SqliteDashboardRepositoryOptions {}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current);
  return fields;
}

function parseCsvRecords(content: string): Record<string, string>[] {
  const cleaned = content.replace(/^\uFEFF/, "");
  const lines = cleaned.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]!).map((h) => h.trim());
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const values = parseCsvLine(lines[i]!);
    const record: Record<string, string> = {};
    for (let j = 0; j < headers.length; j += 1) {
      const key = headers[j];
      if (key) record[key] = (values[j] ?? "").trim();
    }
    rows.push(record);
  }
  return rows;
}

function resolveRunArtifactDir(artifactRoot: string, artifactPath: string): string | null {
  const root = path.resolve(artifactRoot);
  const candidate = path.isAbsolute(artifactPath)
    ? path.resolve(artifactPath)
    : path.resolve(root, artifactPath);
  const rel = path.relative(root, candidate);
  if (!path.isAbsolute(artifactPath) && (rel.startsWith("..") || path.isAbsolute(rel))) {
    return null;
  }
  return existsSync(candidate) ? candidate : null;
}

function findArtifactCsv(runDir: string, fileName: string): string | null {
  const direct = path.join(runDir, fileName);
  if (existsSync(direct)) return direct;
  try {
    const entries = readdirSync(runDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const nested = path.join(runDir, entry.name, fileName);
      if (existsSync(nested)) return nested;
    }
  } catch {
    return null;
  }
  return null;
}

function parseLicenseSummaryCsv(filePath: string): LicenseWidget | null {
  try {
    const records = parseCsvRecords(readFileSync(filePath, "utf8"));
    if (records.length === 0) return null;

    const skus: LicenseSkuItem[] = [];
    let totalAssigned = 0;
    let totalPurchased = 0;

    for (const row of records) {
      const name = row["License"] || row["SkuPartNumber"] || "";
      if (!name) continue;
      const assigned = Math.max(0, Math.round(asNumber(row["Assigned"], 0)));
      const total = Math.max(0, Math.round(asNumber(row["Total"], 0)));
      if (assigned === 0 && total === 0) continue;
      skus.push({ name, assigned, total });
      totalAssigned += assigned;
      totalPurchased += total;
    }

    if (skus.length === 0) return null;

    skus.sort((a, b) => {
      if (b.assigned !== a.assigned) return b.assigned - a.assigned;
      if (a.total !== b.total) return a.total - b.total;
      return a.name.localeCompare(b.name);
    });

    return {
      topSkus: skus.slice(0, 5),
      totalAssigned,
      totalPurchased,
    };
  } catch {
    return null;
  }
}

/**
 * Per-user MFA registration totals from the MFA report collector's
 * `03-MFA-Report.csv` (Entra `userRegistrationDetails`, one row per user).
 * Every dashboard MFA and auth-method figure is derived from these rows only.
 */
export interface ParsedMfaRegistration {
  readonly totalUsers: number;
  readonly mfaRegistered: number;
  readonly phishingResistant: number;
  readonly standard: number;
  readonly weak: number;
  readonly none: number;
  readonly unclassified: number;
  readonly adminTotal: number;
  readonly adminMfaRegistered: number;
}

function csvTrue(value: string | undefined): boolean {
  return (value ?? "").trim().toLowerCase() === "true";
}

export function parseMfaReportCsv(filePath: string): ParsedMfaRegistration | null {
  try {
    const records = parseCsvRecords(readFileSync(filePath, "utf8"));
    if (records.length === 0) return null;
    // The collector always writes these columns; a file without them is not an MFA report.
    const first = records[0]!;
    if (!("IsMfaRegistered" in first) || !("MfaStrength" in first)) return null;

    let mfaRegistered = 0;
    let phishingResistant = 0;
    let standard = 0;
    let weak = 0;
    let none = 0;
    let unclassified = 0;
    let adminTotal = 0;
    let adminMfaRegistered = 0;

    for (const row of records) {
      const registered = csvTrue(row["IsMfaRegistered"]);
      if (registered) mfaRegistered += 1;
      switch ((row["MfaStrength"] ?? "").trim().toLowerCase()) {
        case "phishing-resistant":
          phishingResistant += 1;
          break;
        case "standard":
          standard += 1;
          break;
        case "weak":
          weak += 1;
          break;
        case "none":
          none += 1;
          break;
        default:
          unclassified += 1;
      }
      if (csvTrue(row["IsAdmin"])) {
        adminTotal += 1;
        if (registered) adminMfaRegistered += 1;
      }
    }

    return {
      totalUsers: records.length,
      mfaRegistered,
      phishingResistant,
      standard,
      weak,
      none,
      unclassified,
      adminTotal,
      adminMfaRegistered,
    };
  } catch {
    return null;
  }
}

function percentOf(part: number, whole: number): number {
  return whole > 0 ? Math.min(100, Math.round((part / whole) * 100)) : 0;
}

type Row = Record<string, unknown>;

function nowIso(): string {
  return new Date().toISOString();
}

function asString(val: unknown, fallback = ""): string {
  return typeof val === "string" ? val : fallback;
}

function asNullableString(val: unknown): string | null {
  return typeof val === "string" ? val : null;
}

function asNumber(val: unknown, fallback = 0): number {
  if (typeof val === "number" && !Number.isNaN(val)) return val;
  if (typeof val === "string") {
    const parsed = Number(val);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return fallback;
}

/** Issue totals from a run's provenance.issues, which ingestion parses from _Assessment-Issues. */
function summarizeRunIssues(
  provenance: Record<string, unknown> | null,
): { issueCount: number; errorCount: number; firstError: string | null } {
  const raw = provenance?.["issues"];
  const issues = Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [];
  const errors = issues.filter((issue) => String(issue?.["level"] ?? "").toUpperCase() === "ERROR");
  const first = errors[0];
  let firstError: string | null = null;
  if (first) {
    const section = asNullableString(first["section"]);
    const message = asString(first["message"]);
    firstError = section ? `${section}: ${message}` : message;
  }
  return { issueCount: issues.length, errorCount: errors.length, firstError };
}

function parseJsonRecord(val: unknown): Record<string, unknown> | null {
  if (typeof val !== "string" || val.trim().length === 0) return null;
  try {
    const parsed = JSON.parse(val);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

type SeverityBucket = "critical" | "high" | "medium" | "low" | "unrated";

function severityBucket(severity: string): SeverityBucket {
  if (severity === "critical" || severity === "high" || severity === "medium" || severity === "low") {
    return severity;
  }
  return "unrated";
}

export const DASHBOARD_SCHEMA_VERSION = "v1" as const;

export type DashboardSchemaVersion = typeof DASHBOARD_SCHEMA_VERSION;

export interface DashboardTenantScope {
  readonly all?: boolean;
  readonly tenantIds?: readonly string[];
}

export interface DashboardEmptyState {
  readonly isEmpty: true;
  readonly reason: "no_completed_run";
  readonly message: string;
}

export interface TenantInfoWidget {
  readonly tenantId: string;
  readonly displayName: string | null;
  readonly defaultDomain: string | null;
  readonly initialDomain: string | null;
  readonly status: string;
  readonly source: string;
  readonly lastRunAt: string | null;
}

/** Latest Microsoft Secure Score snapshot (secure_score_snapshots), never the assessment pass rate. */
export interface SecureScoreWidget {
  readonly current: number;
  readonly max: number;
  readonly percentage: number;
  /** When Microsoft reported the score (snapshot `at`). */
  readonly measuredAt: string;
}

export interface AssessmentSummaryCounts {
  readonly pass: number;
  readonly fail: number;
  readonly warning: number;
  readonly review: number;
  readonly skipped: number;
  readonly notLicensed: number;
  readonly total: number;
}

export interface AssessmentCardWidget {
  readonly runId: string;
  readonly finishedAt: string | null;
  readonly status: string;
  readonly headlineScore: number;
  readonly summaryCounts: AssessmentSummaryCounts;
  /** Issues logged for the run (T-0929); a partial run is not shown as a clean completion (T-0944). */
  readonly issueCount?: number;
  readonly errorCount?: number;
  /** The first ERROR-level issue, as "Section: message", or null. */
  readonly firstError?: string | null;
}

export interface TenantMetricItem {
  readonly id: string;
  readonly label: string;
  readonly value: number | string;
  readonly status?: "pass" | "fail" | "warn" | "neutral" | string;
}

export interface TenantMetricsGridWidget {
  readonly metrics: readonly TenantMetricItem[];
}

/**
 * Failed assessment checks by severity. These are check results, not Defender alerts:
 * the portal stores no security-alert data for the dashboard to count.
 */
export interface AlertsOverviewWidget {
  readonly critical: number;
  readonly high: number;
  readonly medium: number;
  readonly low: number;
  /** Failed checks with no severity; never folded into High. */
  readonly unrated: number;
  readonly total: number;
}

/** Users by strongest registered method, from the MFA report rows (03-MFA-Report.csv). */
export interface AuthMethodWidget {
  readonly phishingResistant: number;
  readonly authenticatorApp: number;
  /** SMS, voice or email (the collector's "Weak" class). */
  readonly smsOrVoice: number;
  /** No MFA method registered. */
  readonly passwordOnly: number;
  /** Users whose methods the collector could not classify. */
  readonly unclassified: number;
  readonly totalUsers: number;
}

/** MFA registration coverage from the MFA report rows (03-MFA-Report.csv). */
export interface MFAWidget {
  readonly enforcedPercentage: number;
  readonly registeredCount: number;
  readonly totalUsers: number;
  /** Omitted when the report has no admin rows; never estimated. */
  readonly adminMfaPercentage?: number;
  readonly adminCount?: number;
}

export interface LicenseSkuItem {
  readonly name: string;
  readonly assigned: number;
  readonly total: number;
}

export interface LicenseWidget {
  readonly topSkus: readonly LicenseSkuItem[];
  readonly totalAssigned: number;
  readonly totalPurchased: number;
}

/** Identity counts from the MFA report rows; null on the payload when that report is absent. */
export interface IdentityWidgetData {
  readonly mfaEnforcedCount: number;
  readonly adminCount: number;
  /** No risky-user source is persisted for the dashboard, so this is always null. */
  readonly riskyUserCount: number | null;
  readonly totalUsers: number;
}

export interface DeviceWidgetData {
  readonly compliantCount: number;
  readonly nonCompliantCount: number;
  readonly totalDevices: number;
}

export interface DashboardPayload {
  readonly schemaVersion: DashboardSchemaVersion;
  readonly tenantId: string;
  readonly tenantInfo: TenantInfoWidget;
  readonly isEmpty: boolean;
  readonly emptyState: DashboardEmptyState | null;
  readonly score: SecureScoreWidget | null;
  readonly assessment: AssessmentCardWidget | null;
  readonly metrics: TenantMetricsGridWidget | null;
  readonly alerts: AlertsOverviewWidget | null;
  readonly authMethods: AuthMethodWidget | null;
  readonly mfa: MFAWidget | null;
  readonly licenses: LicenseWidget | null;
  readonly identity: IdentityWidgetData | null;
  readonly devices: DeviceWidgetData | null;
  readonly generatedAt: string;
}

export interface FleetFindingCounts {
  readonly pass: number;
  readonly fail: number;
  readonly warning: number;
  readonly total: number;
}

export interface FleetTenantItem {
  readonly tenantId: string;
  readonly displayName: string | null;
  readonly defaultDomain: string | null;
  readonly status: string;
  readonly hasCompletedRun: boolean;
  /** Latest Microsoft Secure Score percentage, or null when no snapshot exists. */
  readonly score: number | null;
  /** Assessment pass rate of the latest run (pass / (pass + fail + warning)). */
  readonly complianceRate: number | null;
  readonly lastRunAt: string | null;
  readonly lastRunId: string | null;
  readonly lastRunStatus: string | null;
  readonly findingCounts: FleetFindingCounts | null;
  /** Failed checks by severity for the latest run (not Defender alerts). */
  readonly openAlerts: AlertsOverviewWidget;
}

export interface FleetPayload {
  readonly schemaVersion: DashboardSchemaVersion;
  readonly items: readonly FleetTenantItem[];
  readonly total: number;
  readonly generatedAt: string;
}

export interface DashboardRepository {
  readonly schemaVersion: number;
  close(): void;
  getTenantDashboard(
    tenantId: string,
    scope?: DashboardTenantScope | readonly string[]
  ): Promise<DashboardPayload>;
  getFleetDashboard(
    scope?: DashboardTenantScope | readonly string[]
  ): Promise<FleetPayload>;
}

export function isScopeAllowed(
  scope: DashboardTenantScope | readonly string[] | undefined,
  tenantId: string
): boolean {
  if (scope === undefined) return true;
  if (Array.isArray(scope)) {
    return scope.includes(tenantId);
  }
  const s = scope as DashboardTenantScope;
  if (s.all === true) return true;
  return Array.isArray(s.tenantIds) && s.tenantIds.includes(tenantId);
}

export class SqliteDashboardRepository implements DashboardRepository {
  private readonly artifactRoot: string | undefined;

  constructor(
    private readonly db: Database.Database,
    readonly schemaVersion: number = 0,
    options?: SqliteDashboardRepositoryOptions
  ) {
    this.artifactRoot = options?.artifactRoot;
  }

  close(): void {
    this.db.close();
  }

  /** Latest Microsoft Secure Score snapshot for the tenant, or null when none is stored. */
  private readLatestSecureScore(tenantId: string): SecureScoreWidget | null {
    const row = this.db
      .prepare(
        `SELECT current, max, percentage, at
         FROM secure_score_snapshots
         WHERE tenantId = ?
         ORDER BY at DESC
         LIMIT 1`
      )
      .get(tenantId) as Row | undefined;
    if (!row) return null;
    const max = asNumber(row["max"], 0);
    const current = asNumber(row["current"], 0);
    const stored = asNumber(row["percentage"], Number.NaN);
    const percentage = Number.isFinite(stored)
      ? Math.round(stored * 100) / 100
      : max > 0
        ? Math.round((current / max) * 10000) / 100
        : 0;
    return { current, max, percentage, measuredAt: asString(row["at"]) };
  }

  private readTenantArtifactTelemetry(tenantId: string): {
    readonly licenses: LicenseWidget | null;
    readonly mfaReport: ParsedMfaRegistration | null;
  } {
    if (!this.artifactRoot) {
      return { licenses: null, mfaReport: null };
    }

    // Scan recent completed leaf runs for this tenant (newest first) so a narrow
    // section run (e.g. Identity-only) still surfaces license telemetry from the
    // most recent run that collected 08-License-Summary.csv / 03-MFA-Report.csv.
    const recentRuns = this.db
      .prepare(
        `SELECT artifactPath
         FROM runs
         WHERE tenantId = ?
           AND status IN ('succeeded', 'partial')
           AND artifactPath IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM runs child WHERE child.parentRunId = runs.id)
         ORDER BY datetime(COALESCE(finishedAt, createdAt)) DESC, COALESCE(finishedAt, createdAt) DESC, id DESC
         LIMIT 10`
      )
      .all(tenantId) as Row[];

    let licenses: LicenseWidget | null = null;
    let mfaReport: ParsedMfaRegistration | null = null;

    for (const row of recentRuns) {
      const artifactPath = asNullableString(row["artifactPath"]);
      if (!artifactPath) continue;
      const runDir = resolveRunArtifactDir(this.artifactRoot, artifactPath);
      if (!runDir) continue;

      if (licenses === null) {
        const licenseCsv = findArtifactCsv(runDir, "08-License-Summary.csv");
        if (licenseCsv) {
          licenses = parseLicenseSummaryCsv(licenseCsv);
        }
      }

      if (mfaReport === null) {
        const mfaCsv = findArtifactCsv(runDir, "03-MFA-Report.csv");
        if (mfaCsv) {
          mfaReport = parseMfaReportCsv(mfaCsv);
        }
      }

      if (licenses !== null && mfaReport !== null) break;
    }

    return { licenses, mfaReport };
  }

  async getTenantDashboard(
    tenantId: string,
    scope?: DashboardTenantScope | readonly string[]
  ): Promise<DashboardPayload> {
    // 1. Enforce tenant scope
    if (!isScopeAllowed(scope, tenantId)) {
      throw new Error(`Tenant '${tenantId}' is outside caller scope`);
    }

    // 2. Fetch tenant info
    const tenantRow = this.db
      .prepare(
        "SELECT id, displayName, defaultDomain, initialDomain, status, source, lastRunAt FROM tenants WHERE id = ? AND deletedAt IS NULL"
      )
      .get(tenantId) as Row | undefined;

    const tenantInfo: TenantInfoWidget = tenantRow
      ? {
          tenantId: asString(tenantRow["id"]),
          displayName: asNullableString(tenantRow["displayName"]),
          defaultDomain: asNullableString(tenantRow["defaultDomain"]),
          initialDomain: asNullableString(tenantRow["initialDomain"]),
          status: asString(tenantRow["status"], "active"),
          source: asString(tenantRow["source"], "direct"),
          lastRunAt: asNullableString(tenantRow["lastRunAt"]),
        }
      : {
          tenantId,
          displayName: null,
          defaultDomain: null,
          initialDomain: null,
          status: "unknown",
          source: "direct",
          lastRunAt: null,
        };

    // 3. Find latest completed leaf run for this tenant
    // Runs with status 'succeeded' or 'partial' are usable assessment data. A partial
    // run stays eligible, but its status and issues are carried so the card does not
    // call it a clean completion (T-0944). Exclude parent orchestrator runs, which carry
    // no summaryCounts or findings of their own and share their child's finishedAt.
    const runRow = this.db
      .prepare(
        `SELECT id, tenantId, status, finishedAt, createdAt, summaryCounts, provenance
         FROM runs
         WHERE tenantId = ?
           AND status IN ('succeeded', 'partial')
           AND NOT EXISTS (SELECT 1 FROM runs child WHERE child.parentRunId = runs.id)
         ORDER BY datetime(COALESCE(finishedAt, createdAt)) DESC, COALESCE(finishedAt, createdAt) DESC, id DESC
         LIMIT 1`
      )
      .get(tenantId) as Row | undefined;

    // Microsoft Secure Score comes from its own snapshots, independent of assessment runs.
    const secureScore = this.readLatestSecureScore(tenantId);

    // 4. If no completed run exists, return explicit empty-state signal (not zeros)
    if (!runRow) {
      return {
        schemaVersion: DASHBOARD_SCHEMA_VERSION,
        tenantId,
        tenantInfo,
        isEmpty: true,
        emptyState: {
          isEmpty: true,
          reason: "no_completed_run",
          message:
            "No completed assessment run found for this tenant. Run an assessment to generate dashboard metrics.",
        },
        score: secureScore,
        assessment: null,
        metrics: null,
        alerts: null,
        authMethods: null,
        mfa: null,
        licenses: null,
        identity: null,
        devices: null,
        generatedAt: nowIso(),
      };
    }

    // 5. Run exists: read summary counts & findings
    const runId = asString(runRow["id"]);
    const rawCounts = parseJsonRecord(runRow["summaryCounts"]);

    // Fetch findings for this completed run
    const findings = (
      this.db
        .prepare(
          `SELECT id, status, severity, category, collector, checkId, controlName, currentValue, recommendedValue, evidence
           FROM findings
           WHERE runId = ?`
        )
        .all(runId) as Row[]
    );

    // Calculate aggregated counts
    let passCount = 0;
    let failCount = 0;
    let warningCount = 0;
    let reviewCount = 0;
    let skippedCount = 0;
    let notLicensedCount = 0;

    // Failed checks by severity. A check with no severity is "unrated", never High.
    const failedBySeverity = { critical: 0, high: 0, medium: 0, low: 0, unrated: 0 };

    for (const f of findings) {
      const status = asString(f["status"]).toLowerCase();
      const severity = asString(f["severity"]).toLowerCase();

      if (status === "pass") passCount += 1;
      else if (status === "fail") {
        failCount += 1;
        failedBySeverity[severityBucket(severity)] += 1;
      } else if (status === "warning") warningCount += 1;
      else if (status === "review") reviewCount += 1;
      else if (status === "skipped") skippedCount += 1;
      else if (status === "notlicensed" || status === "not_licensed") notLicensedCount += 1;
    }

    // If summaryCounts was stored on the run row, reconcile totals
    if (rawCounts) {
      passCount = asNumber(rawCounts["pass"], passCount);
      failCount = asNumber(rawCounts["fail"], failCount);
      warningCount = asNumber(rawCounts["warning"], warningCount);
      reviewCount = asNumber(rawCounts["review"], reviewCount);
      skippedCount = asNumber(rawCounts["skipped"], skippedCount);
      notLicensedCount = asNumber(
        rawCounts["notLicensed"] ?? rawCounts["not_licensed"],
        notLicensedCount
      );
    }

    const totalEvaluated = passCount + failCount + warningCount;
    const totalChecks = totalEvaluated + reviewCount + skippedCount + notLicensedCount;
    const headlineScore =
      totalEvaluated > 0
        ? Math.round((passCount / totalEvaluated) * 100)
        : passCount > 0
          ? 100
          : 0;

    const summaryCounts: AssessmentSummaryCounts = {
      pass: passCount,
      fail: failCount,
      warning: warningCount,
      review: reviewCount,
      skipped: skippedCount,
      notLicensed: notLicensedCount,
      total: totalChecks,
    };

    const assessmentWidget: AssessmentCardWidget = {
      runId,
      finishedAt: asNullableString(runRow["finishedAt"]) || asNullableString(runRow["createdAt"]),
      status: asString(runRow["status"]),
      headlineScore,
      summaryCounts,
      ...summarizeRunIssues(parseJsonRecord(runRow["provenance"])),
    };

    // When the stored summaryCounts disagree with the finding rows (e.g. findings not
    // ingested), the severity split cannot be trusted; report the stored fail total as unrated.
    const severityTotal =
      failedBySeverity.critical + failedBySeverity.high + failedBySeverity.medium + failedBySeverity.low + failedBySeverity.unrated;
    if (severityTotal < failCount) failedBySeverity.unrated += failCount - severityTotal;
    const alertsWidget: AlertsOverviewWidget = {
      ...failedBySeverity,
      total:
        failedBySeverity.critical + failedBySeverity.high + failedBySeverity.medium + failedBySeverity.low + failedBySeverity.unrated,
    };
    const criticalHighFailed = failedBySeverity.critical + failedBySeverity.high;

    const metricsWidget: TenantMetricsGridWidget = {
      metrics: [
        { id: "score", label: "Assessment pass rate", value: `${headlineScore}%`, status: headlineScore >= 80 ? "pass" : headlineScore >= 60 ? "warn" : "fail" },
        { id: "evaluated", label: "Evaluated Checks", value: totalEvaluated, status: "neutral" },
        { id: "passed", label: "Passed Checks", value: passCount, status: "pass" },
        { id: "failed", label: "Failed Checks", value: failCount, status: failCount === 0 ? "pass" : "fail" },
        { id: "critical-high", label: "Critical/High Failed Checks", value: criticalHighFailed, status: criticalHighFailed === 0 ? "pass" : "fail" },
        { id: "warnings", label: "Warnings & Review", value: warningCount + reviewCount, status: "warn" },
      ],
    };

    const telemetry = this.readTenantArtifactTelemetry(tenantId);
    const resolvedLastRunAt =
      tenantInfo.lastRunAt ??
      (asNullableString(runRow["finishedAt"]) || asNullableString(runRow["createdAt"]));
    const resolvedTenantInfo: TenantInfoWidget =
      resolvedLastRunAt === tenantInfo.lastRunAt
        ? tenantInfo
        : { ...tenantInfo, lastRunAt: resolvedLastRunAt };

    // MFA, auth-method and identity figures come only from the MFA report's per-user
    // registration rows. Without that report they are null, never derived from check counts.
    const mfaReport = telemetry.mfaReport;
    const mfaWidget: MFAWidget | null =
      mfaReport && mfaReport.totalUsers > 0
        ? {
            enforcedPercentage: percentOf(mfaReport.mfaRegistered, mfaReport.totalUsers),
            registeredCount: mfaReport.mfaRegistered,
            totalUsers: mfaReport.totalUsers,
            ...(mfaReport.adminTotal > 0
              ? {
                  adminMfaPercentage: percentOf(mfaReport.adminMfaRegistered, mfaReport.adminTotal),
                  adminCount: mfaReport.adminTotal,
                }
              : {}),
          }
        : null;

    const authMethodWidget: AuthMethodWidget | null =
      mfaReport && mfaReport.totalUsers > 0
        ? {
            phishingResistant: mfaReport.phishingResistant,
            authenticatorApp: mfaReport.standard,
            smsOrVoice: mfaReport.weak,
            passwordOnly: mfaReport.none,
            unclassified: mfaReport.unclassified,
            totalUsers: mfaReport.totalUsers,
          }
        : null;

    // Never return fabricated license numbers; surface real per-tenant CSV telemetry or null.
    const licenseWidget: LicenseWidget | null = telemetry.licenses;

    const identityWidget: IdentityWidgetData | null =
      mfaReport && mfaReport.totalUsers > 0
        ? {
            mfaEnforcedCount: mfaReport.mfaRegistered,
            adminCount: mfaReport.adminTotal,
            riskyUserCount: null,
            totalUsers: mfaReport.totalUsers,
          }
        : null;

    // No device-compliance source feeds the dashboard read model, so devices stay null.
    const deviceWidget: DeviceWidgetData | null = null;

    return {
      schemaVersion: DASHBOARD_SCHEMA_VERSION,
      tenantId,
      tenantInfo: resolvedTenantInfo,
      isEmpty: false,
      emptyState: null,
      score: secureScore,
      assessment: assessmentWidget,
      metrics: metricsWidget,
      alerts: alertsWidget,
      authMethods: authMethodWidget,
      mfa: mfaWidget,
      licenses: licenseWidget,
      identity: identityWidget,
      devices: deviceWidget,
      generatedAt: nowIso(),
    };
  }

  async getFleetDashboard(
    scope?: DashboardTenantScope | readonly string[]
  ): Promise<FleetPayload> {
    // 1. Fetch non-deleted tenants
    const tenantRows = this.db
      .prepare(
        "SELECT id, displayName, defaultDomain, status, lastRunAt FROM tenants WHERE deletedAt IS NULL ORDER BY displayName, id"
      )
      .all() as Row[];

    // 2. Filter tenants by scope (server-side scope enforcement)
    const inScopeTenants = tenantRows.filter((t) =>
      isScopeAllowed(scope, asString(t["id"]))
    );

    const items: FleetTenantItem[] = [];

    for (const t of inScopeTenants) {
      const tId = asString(t["id"]);

      // Query latest completed leaf run for this tenant (excluding parent orchestrator runs)
      const runRow = this.db
        .prepare(
          `SELECT id, status, finishedAt, createdAt, summaryCounts
           FROM runs
           WHERE tenantId = ?
             AND status IN ('succeeded', 'partial')
             AND NOT EXISTS (SELECT 1 FROM runs child WHERE child.parentRunId = runs.id)
           ORDER BY datetime(COALESCE(finishedAt, createdAt)) DESC, COALESCE(finishedAt, createdAt) DESC, id DESC
           LIMIT 1`
        )
        .get(tId) as Row | undefined;

      if (!runRow) {
        items.push({
          tenantId: tId,
          displayName: asNullableString(t["displayName"]),
          defaultDomain: asNullableString(t["defaultDomain"]),
          status: asString(t["status"], "active"),
          hasCompletedRun: false,
          score: this.readLatestSecureScore(tId)?.percentage ?? null,
          complianceRate: null,
          lastRunAt: asNullableString(t["lastRunAt"]),
          lastRunId: null,
          lastRunStatus: null,
          findingCounts: null,
          openAlerts: { critical: 0, high: 0, medium: 0, low: 0, unrated: 0, total: 0 },
        });
        continue;
      }

      const runId = asString(runRow["id"]);
      const rawCounts = parseJsonRecord(runRow["summaryCounts"]);

      let pass = 0;
      let fail = 0;
      let warning = 0;
      let total = 0;

      if (rawCounts) {
        pass = asNumber(rawCounts["pass"], 0);
        fail = asNumber(rawCounts["fail"], 0);
        warning = asNumber(rawCounts["warning"], 0);
        total = asNumber(rawCounts["total"], pass + fail + warning);
      } else {
        // Fallback: aggregate from findings
        const findings = this.db
          .prepare("SELECT status FROM findings WHERE runId = ?")
          .all(runId) as Row[];

        for (const f of findings) {
          const st = asString(f["status"]).toLowerCase();
          if (st === "pass") pass += 1;
          else if (st === "fail") fail += 1;
          else if (st === "warning") warning += 1;
        }
        total = pass + fail + warning;
      }

      // Failed checks by severity, from the finding rows. Unknown severity is "unrated".
      const failed = { critical: 0, high: 0, medium: 0, low: 0, unrated: 0 };
      const severityRows = this.db
        .prepare(
          `SELECT severity, count(*) as cnt
           FROM findings
           WHERE runId = ? AND LOWER(status) = 'fail'
           GROUP BY severity`
        )
        .all(runId) as { severity: string | null; cnt: number }[];
      for (const sr of severityRows) {
        failed[severityBucket(asString(sr.severity).toLowerCase())] += asNumber(sr.cnt, 0);
      }
      const severityTotal = failed.critical + failed.high + failed.medium + failed.low + failed.unrated;
      if (severityTotal < fail) failed.unrated += fail - severityTotal;

      const evaluated = pass + fail + warning;
      const score =
        evaluated > 0
          ? Math.round((pass / evaluated) * 100)
          : pass > 0
            ? 100
            : 0;

      items.push({
        tenantId: tId,
        displayName: asNullableString(t["displayName"]),
        defaultDomain: asNullableString(t["defaultDomain"]),
        status: asString(t["status"], "active"),
        hasCompletedRun: true,
        score: this.readLatestSecureScore(tId)?.percentage ?? null,
        complianceRate: score,
        lastRunAt: asNullableString(runRow["finishedAt"]) || asNullableString(runRow["createdAt"]),
        lastRunId: runId,
        lastRunStatus: asString(runRow["status"]),
        findingCounts: { pass, fail, warning, total },
        openAlerts: {
          ...failed,
          total: failed.critical + failed.high + failed.medium + failed.low + failed.unrated,
        },
      });
    }

    return {
      schemaVersion: DASHBOARD_SCHEMA_VERSION,
      items,
      total: items.length,
      generatedAt: nowIso(),
    };
  }
}

export async function openSqliteDashboardRepository(
  options: OpenSqliteDashboardRepositoryOptions
): Promise<SqliteDashboardRepository> {
  const migrations = options.migrations ?? loadMigrations(options.migrationsDir);
  const target = migrations.reduce((max, migration) => Math.max(max, migration.version), 0);
  const db = new Database(options.filename);
  try {
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    db.exec(SCHEMA_VERSIONS_TABLE);
    const row = db
      .prepare("SELECT MAX(version) AS version FROM schema_versions")
      .get() as { version: number | null } | undefined;
    const existing = row?.version === null || row?.version === undefined ? 0 : asNumber(row.version);
    if (existing > target) {
      throw new SchemaVersionError(existing, target);
    }
    const applied = runMigrations(db, migrations);
    if (applied !== target) {
      throw new SchemaVersionError(applied, target);
    }
    return new SqliteDashboardRepository(db, applied, {
      ...(options.artifactRoot !== undefined ? { artifactRoot: options.artifactRoot } : {}),
    });
  } catch (error) {
    db.close();
    throw error;
  }
}
