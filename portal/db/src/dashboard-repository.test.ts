import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import {
  openSqliteDashboardRepository,
  SqliteDashboardRepository,
  type DashboardPayload,
  type FleetPayload,
} from "./dashboard-repository.js";
import { DASHBOARD_SCHEMA_VERSION } from "../../contracts/src/dashboard.js";

const NOW = "2026-09-26T10:00:00.000Z";
const tempDirs: string[] = [];

function tempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "m365-dashboard-repo-"));
  tempDirs.push(dir);
  return join(dir, "portal.db");
}

afterEach(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
  tempDirs.length = 0;
});

function seedTenantsAndRuns(
  dbFile: string,
  data: {
    tenants?: readonly { id: string; displayName?: string; defaultDomain?: string }[];
    runs?: readonly {
      id: string;
      tenantId: string;
      parentRunId?: string | null;
      status: string;
      finishedAt?: string;
      artifactPath?: string | null;
      summaryCounts?: Record<string, unknown>;
      provenance?: Record<string, unknown>;
    }[];
    findings?: readonly {
      id: string;
      runId: string;
      tenantId: string;
      checkId: string;
      status: string;
      severity?: string;
      category?: string;
    }[];
  }
): void {
  const raw = new Database(dbFile);
  try {
    const insertTenant = raw.prepare(
      `INSERT OR IGNORE INTO tenants (id, displayName, defaultDomain, source, status, excluded, errorCount, createdAt, updatedAt)
       VALUES (?, ?, ?, 'direct', 'active', 0, 0, ?, ?)`
    );
    for (const t of data.tenants || []) {
      insertTenant.run(t.id, t.displayName || t.id, t.defaultDomain || `${t.id}.onmicrosoft.com`, NOW, NOW);
    }

    const insertRun = raw.prepare(
      `INSERT OR IGNORE INTO runs (id, tenantId, parentRunId, trigger, status, finishedAt, artifactPath, summaryCounts, provenance, createdAt, updatedAt)
       VALUES (?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const r of data.runs || []) {
      insertRun.run(
        r.id,
        r.tenantId,
        r.parentRunId ?? null,
        r.status,
        r.finishedAt || NOW,
        r.artifactPath ?? null,
        r.summaryCounts ? JSON.stringify(r.summaryCounts) : null,
        r.provenance ? JSON.stringify(r.provenance) : null,
        NOW,
        NOW
      );
    }

    const insertFinding = raw.prepare(
      `INSERT OR IGNORE INTO findings (id, runId, tenantId, checkId, status, severity, category, createdAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const f of data.findings || []) {
      insertFinding.run(
        f.id,
        f.runId,
        f.tenantId,
        f.checkId,
        f.status,
        f.severity || "Medium",
        f.category || "Identity",
        NOW,
        NOW
      );
    }
  } finally {
    raw.close();
  }
}

describe("DashboardRepository", () => {
  it("returns explicit empty-state signal when a tenant has no completed run (not zeros)", async () => {
    const dbFile = tempDbPath();
    const repo = await openSqliteDashboardRepository({ filename: dbFile });

    seedTenantsAndRuns(dbFile, {
      tenants: [{ id: "tenant-empty", displayName: "Empty Tenant", defaultDomain: "empty.com" }],
      // A queued run is NOT a completed run
      runs: [{ id: "run-queued", tenantId: "tenant-empty", status: "queued" }],
    });

    const payload: DashboardPayload = await repo.getTenantDashboard("tenant-empty");

    expect(payload.schemaVersion).toBe(DASHBOARD_SCHEMA_VERSION);
    expect(payload.tenantId).toBe("tenant-empty");
    expect(payload.tenantInfo.displayName).toBe("Empty Tenant");

    // Acceptance criterion: A tenant with no completed run produces a payload that signals "empty" rather than zeros.
    expect(payload.isEmpty).toBe(true);
    expect(payload.emptyState).not.toBeNull();
    expect(payload.emptyState?.reason).toBe("no_completed_run");
    expect(payload.emptyState?.message).toContain("No completed assessment run");

    // Must be null, NOT zeros!
    expect(payload.score).toBeNull();
    expect(payload.assessment).toBeNull();
    expect(payload.metrics).toBeNull();
    expect(payload.alerts).toBeNull();
    expect(payload.authMethods).toBeNull();
    expect(payload.mfa).toBeNull();
    expect(payload.licenses).toBeNull();

    repo.close();
  });

  it("aggregates persisted runs and findings for a populated tenant", async () => {
    const dbFile = tempDbPath();
    const repo = await openSqliteDashboardRepository({ filename: dbFile });

    seedTenantsAndRuns(dbFile, {
      tenants: [{ id: "tenant-contoso", displayName: "Contoso Corp", defaultDomain: "contoso.com" }],
      runs: [
        {
          id: "run-contoso-001",
          tenantId: "tenant-contoso",
          status: "succeeded",
          finishedAt: "2026-09-26T10:15:00.000Z",
          summaryCounts: { pass: 18, fail: 2, warning: 1, review: 1, skipped: 0, notLicensed: 0, total: 22 },
        },
      ],
      findings: [
        { id: "f-1", runId: "run-contoso-001", tenantId: "tenant-contoso", checkId: "MFA-001", status: "Pass", severity: "High", category: "Identity" },
        { id: "f-2", runId: "run-contoso-001", tenantId: "tenant-contoso", checkId: "MFA-002", status: "Fail", severity: "Critical", category: "Identity" },
        { id: "f-3", runId: "run-contoso-001", tenantId: "tenant-contoso", checkId: "EXO-001", status: "Fail", severity: "High", category: "Email" },
        { id: "f-4", runId: "run-contoso-001", tenantId: "tenant-contoso", checkId: "INT-001", status: "Warning", severity: "Medium", category: "Intune" },
      ],
    });

    const payload: DashboardPayload = await repo.getTenantDashboard("tenant-contoso");

    expect(payload.isEmpty).toBe(false);
    expect(payload.emptyState).toBeNull();

    // Score: 18 pass / (18 + 2 + 1 evaluated) = 85.7% -> 86%
    expect(payload.score).not.toBeNull();
    expect(payload.score?.percentage).toBe(86);
    expect(payload.score?.max).toBe(100);

    // Assessment card
    expect(payload.assessment?.runId).toBe("run-contoso-001");
    expect(payload.assessment?.headlineScore).toBe(86);
    expect(payload.assessment?.summaryCounts.pass).toBe(18);
    expect(payload.assessment?.summaryCounts.fail).toBe(2);

    // Alerts: 1 critical, 1 high, 1 medium
    expect(payload.alerts).not.toBeNull();
    expect(payload.alerts?.critical).toBe(1);
    expect(payload.alerts?.high).toBe(1);
    expect(payload.alerts?.medium).toBe(1);
    expect(payload.alerts?.total).toBe(3);

    // Metrics grid has 6 metrics
    expect(payload.metrics?.metrics.length).toBe(6);

    repo.close();
  });

  it("keeps a partial run as the latest assessment but carries its status and issues (T-0944)", async () => {
    const dbFile = tempDbPath();
    const repo = await openSqliteDashboardRepository({ filename: dbFile });

    seedTenantsAndRuns(dbFile, {
      tenants: [{ id: "tenant-contoso" }],
      runs: [
        {
          id: "run-partial",
          tenantId: "tenant-contoso",
          status: "partial",
          finishedAt: "2026-11-23T15:28:00.000Z",
          summaryCounts: { pass: 5, fail: 1, warning: 0, total: 6 },
          provenance: {
            partial: true,
            issues: [
              { level: "WARNING", section: "Collaboration", message: "Teams checks skipped" },
              { level: "ERROR", section: "Power BI", message: "403 on /admin/tenantsettings" },
            ],
          },
        },
      ],
    });

    try {
      const payload = await repo.getTenantDashboard("tenant-contoso");
      expect(payload.assessment).toMatchObject({
        runId: "run-partial",
        status: "partial",
        issueCount: 2,
        errorCount: 1,
        firstError: "Power BI: 403 on /admin/tenantsettings",
      });
    } finally {
      repo.close();
    }
  });

  it("filters fleet dashboard strictly by caller tenant scope (preventing scope leakage)", async () => {
    const dbFile = tempDbPath();
    const repo = await openSqliteDashboardRepository({ filename: dbFile });

    seedTenantsAndRuns(dbFile, {
      tenants: [
        { id: "tenant-alpha", displayName: "Alpha Corp" },
        { id: "tenant-beta", displayName: "Beta Ltd" },
        { id: "tenant-secret", displayName: "Secret Tenant" },
      ],
      runs: [
        {
          id: "run-alpha-1",
          tenantId: "tenant-alpha",
          status: "succeeded",
          summaryCounts: { pass: 10, fail: 0, warning: 0, total: 10 },
        },
        {
          id: "run-beta-1",
          tenantId: "tenant-beta",
          status: "succeeded",
          summaryCounts: { pass: 8, fail: 2, warning: 0, total: 10 },
        },
        {
          id: "run-secret-1",
          tenantId: "tenant-secret",
          status: "succeeded",
          summaryCounts: { pass: 20, fail: 0, warning: 0, total: 20 },
        },
      ],
    });

    // 1. Caller with scope only for Alpha and Beta
    const restrictedFleet: FleetPayload = await repo.getFleetDashboard({
      all: false,
      tenantIds: ["tenant-alpha", "tenant-beta"],
    });

    expect(restrictedFleet.total).toBe(2);
    expect(restrictedFleet.items.map((i) => i.tenantId)).toEqual(["tenant-alpha", "tenant-beta"]);
    // Secret tenant MUST NOT be present
    expect(restrictedFleet.items.some((i) => i.tenantId === "tenant-secret")).toBe(false);

    // 2. Caller with scope all: true
    const allFleet: FleetPayload = await repo.getFleetDashboard({ all: true });
    expect(allFleet.total).toBe(3);
    expect(allFleet.items.some((i) => i.tenantId === "tenant-secret")).toBe(true);

    // 3. Array scope shorthand
    const singleFleet: FleetPayload = await repo.getFleetDashboard(["tenant-beta"]);
    expect(singleFleet.total).toBe(1);
    expect(singleFleet.items[0]!.tenantId).toBe("tenant-beta");

    // 4. Per-tenant call with forbidden scope rejects
    await expect(
      repo.getTenantDashboard("tenant-secret", { all: false, tenantIds: ["tenant-alpha"] })
    ).rejects.toThrow(/outside caller scope/);

    repo.close();
  });

  it("handles fleet items with and without completed runs accurately", async () => {
    const dbFile = tempDbPath();
    const repo = await openSqliteDashboardRepository({ filename: dbFile });

    seedTenantsAndRuns(dbFile, {
      tenants: [
        { id: "tenant-active", displayName: "Active Tenant" },
        { id: "tenant-new", displayName: "New Tenant" },
      ],
      runs: [
        {
          id: "run-active-1",
          tenantId: "tenant-active",
          status: "succeeded",
          summaryCounts: { pass: 15, fail: 5, warning: 0, total: 20 },
        },
      ],
    });

    const fleet = await repo.getFleetDashboard();
    expect(fleet.items.length).toBe(2);

    const activeItem = fleet.items.find((i) => i.tenantId === "tenant-active")!;
    expect(activeItem.hasCompletedRun).toBe(true);
    expect(activeItem.score).toBe(75);
    expect(activeItem.findingCounts?.pass).toBe(15);
    expect(activeItem.findingCounts?.fail).toBe(5);

    const newItem = fleet.items.find((i) => i.tenantId === "tenant-new")!;
    expect(newItem.hasCompletedRun).toBe(false);
    expect(newItem.score).toBeNull();
    expect(newItem.complianceRate).toBeNull();
    expect(newItem.findingCounts).toBeNull();

    repo.close();
  });

  it("excludes parent orchestrator runs from fleet and tenant dashboards even when parent id sorts after child id", async () => {
    const dbFile = tempDbPath();
    const repo = await openSqliteDashboardRepository({ filename: dbFile });

    // Parent run has NULL summaryCounts and 0 findings, shares exact finishedAt with child,
    // and has an id ('zzz-parent') that would win ORDER BY id DESC if not filtered out.
    seedTenantsAndRuns(dbFile, {
      tenants: [
        { id: "tenant-contoso", displayName: "Contoso Ltd" },
        { id: "tenant-fabrikam", displayName: "Fabrikam Inc" },
      ],
      runs: [
        {
          id: "zzz-parent-contoso",
          tenantId: "tenant-contoso",
          parentRunId: null,
          status: "succeeded",
          finishedAt: "2026-12-03T14:09:43.143Z",
        },
        {
          id: "000-child-contoso",
          tenantId: "tenant-contoso",
          parentRunId: "zzz-parent-contoso",
          status: "succeeded",
          finishedAt: "2026-12-03T14:09:43.143Z",
          summaryCounts: { pass: 35, fail: 38, warning: 18, total: 91 },
        },
        {
          id: "fff-parent-fabrikam",
          tenantId: "tenant-fabrikam",
          parentRunId: null,
          status: "partial",
          finishedAt: "2026-11-30T15:01:56.345Z",
        },
        {
          id: "111-child-fabrikam",
          tenantId: "tenant-fabrikam",
          parentRunId: "fff-parent-fabrikam",
          status: "partial",
          finishedAt: "2026-11-30T15:01:56.345Z",
          summaryCounts: { pass: 173, fail: 43, warning: 19, total: 235 },
        },
      ],
      findings: [
        { id: "fd-1", runId: "000-child-contoso", tenantId: "tenant-contoso", checkId: "ID-01", status: "Fail", severity: "Critical" },
        { id: "fd-2", runId: "000-child-contoso", tenantId: "tenant-contoso", checkId: "ID-02", status: "Fail", severity: "High" },
        { id: "ft-1", runId: "111-child-fabrikam", tenantId: "tenant-fabrikam", checkId: "ID-01", status: "Fail", severity: "High" },
      ],
    });

    try {
      const fleet = await repo.getFleetDashboard();
      const contoso = fleet.items.find((i) => i.tenantId === "tenant-contoso")!;
      expect(contoso.lastRunId).toBe("000-child-contoso");
      expect(contoso.score).toBe(38);
      expect(contoso.openAlerts.critical).toBe(1);
      expect(contoso.openAlerts.high).toBe(1);
      expect(contoso.openAlerts.total).toBe(2);

      const fabrikam = fleet.items.find((i) => i.tenantId === "tenant-fabrikam")!;
      expect(fabrikam.lastRunId).toBe("111-child-fabrikam");
      expect(fabrikam.score).toBe(74);
      expect(fabrikam.openAlerts.high).toBe(1);
      expect(fabrikam.openAlerts.total).toBe(1);

      const contosoDash = await repo.getTenantDashboard("tenant-contoso");
      expect(contosoDash.assessment?.runId).toBe("000-child-contoso");
      expect(contosoDash.score?.percentage).toBe(38);
      expect(contosoDash.alerts?.total).toBe(2);
    } finally {
      repo.close();
    }
  });

  it("loads distinct per-tenant license and user telemetry from run artifacts instead of hardcoded placeholders", async () => {
    const dbFile = tempDbPath();
    const artifactRoot = mkdtempSync(join(tmpdir(), "m365-dashboard-artifacts-"));
    tempDirs.push(artifactRoot);

    // Tenant A: earlier run has license CSV, latest narrow run has user CSV
    const aFullDir = join(artifactRoot, "runs", "tenant-a", "run-a-full", "Assessment_a");
    mkdirSync(aFullDir, { recursive: true });
    writeFileSync(
      join(aFullDir, "08-License-Summary.csv"),
      [
        '"License","SkuPartNumber","Total","Assigned","Available","Suspended","Warning"',
        '"Microsoft 365 Business Premium","SPB","31","30","1","0","0"',
        '"Microsoft 365 Business Basic","O365_BUSINESS_ESSENTIALS","14","10","4","0","0"',
      ].join("\n"),
      "utf8"
    );
    const aLatestDir = join(artifactRoot, "runs", "tenant-a", "run-a-latest", "Assessment_a2");
    mkdirSync(aLatestDir, { recursive: true });
    writeFileSync(
      join(aLatestDir, "02-User-Summary.csv"),
      [
        '"TotalUsers","Licensed","GuestUsers","DisabledUsers","SyncedFromOnPrem","CloudOnly","WithMFA","NeverSignedIn","StaleMember"',
        '"273","42","199","1","60","213","135","138","36"',
      ].join("\n"),
      "utf8"
    );

    // Tenant B: different licenses and user counts
    const bDir = join(artifactRoot, "runs", "tenant-b", "run-b-1", "Assessment_b");
    mkdirSync(bDir, { recursive: true });
    writeFileSync(
      join(bDir, "08-License-Summary.csv"),
      [
        '"License","SkuPartNumber","Total","Assigned","Available","Suspended","Warning"',
        '"Exchange Online (Plan 1)","EXCHANGESTANDARD","2","2","0","0","0"',
        '"Microsoft 365 Business Basic","O365_BUSINESS_ESSENTIALS","1","1","0","0","0"',
      ].join("\n"),
      "utf8"
    );
    writeFileSync(
      join(bDir, "02-User-Summary.csv"),
      [
        '"TotalUsers","Licensed","GuestUsers","DisabledUsers","SyncedFromOnPrem","CloudOnly","WithMFA","NeverSignedIn","StaleMember"',
        '"7","3","0","1","0","7","0","",""',
      ].join("\n"),
      "utf8"
    );

    const repo = await openSqliteDashboardRepository({ filename: dbFile, artifactRoot });
    seedTenantsAndRuns(dbFile, {
      tenants: [
        { id: "tenant-a", displayName: "Tenant A" },
        { id: "tenant-b", displayName: "Tenant B" },
        { id: "tenant-c", displayName: "Tenant C (no CSV)" },
      ],
      runs: [
        {
          id: "run-a-full",
          tenantId: "tenant-a",
          status: "succeeded",
          finishedAt: "2026-12-01T10:00:00.000Z",
          artifactPath: "runs/tenant-a/run-a-full",
          summaryCounts: { pass: 10, fail: 2, warning: 0, total: 12 },
        },
        {
          id: "run-a-latest",
          tenantId: "tenant-a",
          status: "succeeded",
          finishedAt: "2026-12-03T10:00:00.000Z",
          artifactPath: "runs/tenant-a/run-a-latest",
          summaryCounts: { pass: 8, fail: 2, warning: 0, total: 10 },
        },
        {
          id: "run-b-1",
          tenantId: "tenant-b",
          status: "succeeded",
          finishedAt: "2026-12-02T10:00:00.000Z",
          artifactPath: "runs/tenant-b/run-b-1",
          summaryCounts: { pass: 5, fail: 5, warning: 0, total: 10 },
        },
        {
          id: "run-c-1",
          tenantId: "tenant-c",
          status: "succeeded",
          finishedAt: "2026-12-02T10:00:00.000Z",
          summaryCounts: { pass: 5, fail: 0, warning: 0, total: 5 },
        },
      ],
    });

    try {
      const dashA = await repo.getTenantDashboard("tenant-a");
      expect(dashA.licenses?.totalAssigned).toBe(40);
      expect(dashA.licenses?.totalPurchased).toBe(45);
      expect(dashA.licenses?.topSkus[0]).toEqual({ name: "Microsoft 365 Business Premium", assigned: 30, total: 31 });
      expect(dashA.mfa?.totalUsers).toBe(273);
      expect(dashA.mfa?.registeredCount).toBe(135);

      const dashB = await repo.getTenantDashboard("tenant-b");
      expect(dashB.licenses?.totalAssigned).toBe(3);
      expect(dashB.licenses?.totalPurchased).toBe(3);
      expect(dashB.licenses?.topSkus[0]).toEqual({ name: "Exchange Online (Plan 1)", assigned: 2, total: 2 });
      expect(dashB.mfa?.totalUsers).toBe(7);
      expect(dashB.mfa?.registeredCount).toBe(0);

      // Tenant C has no license artifact -> null (never fabricated placeholder data)
      const dashC = await repo.getTenantDashboard("tenant-c");
      expect(dashC.licenses).toBeNull();
    } finally {
      repo.close();
    }
  });
});
