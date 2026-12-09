// Shared multi-surface compliance framework roll-up engine (MASTER_PLAN Phase 4A/4B, EPIC-042).
//
// Pure, source-neutral roll-up combining:
//   1. Automated findings from assessment runs (M365, Intune, and any future RMM/Auvik/agent source),
//   2. Manual-first multi-surface controls evaluated against the tenant's Environment Profile
//      (auto-scoping irrelevant controls to `not-applicable` with an explainable reason and
//      picking vendor-tailored playbooks), and
//   3. Recorded operator decisions/attestations (with review-date expiry tracking).
//
// When any automated collector later emits a finding for a manual control's `checkId`
// (e.g. `WIN-DISK-001` or `LNX-SSH-001`), the check upgrades cleanly from `manual` to
// `automated` without changing control IDs or losing recorded customer history.
import type { CisAutomatedOutcome, CisCheckContext, CisFinding, CisRunRef } from "@m365-assess/contracts/cis";
import {
  ENVIRONMENT_SURFACES,
  ENVIRONMENT_SURFACE_LABELS,
  FIREWALL_VENDOR_LABELS,
  REGULATED_FLAG_LABELS,
  vendorKeysForSurface,
  type EnvironmentSurface,
  type TenantEnvironmentProfile,
} from "@m365-assess/contracts/environment-profile";
import type {
  ControlCollectionMode,
  ControlFindingSource,
  FleetComplianceCell,
  FleetComplianceTenantRow,
  FleetComplianceView,
  FrameworkControlCheck,
  FrameworkControlDecisionRecord,
  FrameworkControlItem,
  FrameworkCountsSummary,
  FrameworkEffectiveStatus,
  FrameworkEnrolmentRecord,
  FrameworkHubCard,
  FrameworkWorksheetView,
  SurfaceCoverageSummary,
} from "@m365-assess/contracts/frameworks";
import { baseCheckId, type CisFindingInput, type CisRunFindings } from "../cis-benchmark/merge.js";
import type { LoadedFrameworkCatalog, ManualApplicabilityRule, UnifiedCatalogCheck } from "./catalog.js";
import type { PublishedPolicyFinding } from "../policies/rollup-bridge.js";
import type { DeviceAutomatedFinding } from "../fleet-devices/rollup-bridge.js";

/** Evaluates a control's Environment Profile applicability rule. Returns null if applicable, or a clear reason if not. */
export function evaluateApplicabilityRule(
  rule: ManualApplicabilityRule | null,
  profile: TenantEnvironmentProfile,
): string | null {
  if (!rule) return null;

  if (rule.requiresSurface && !profile.surfaces.includes(rule.requiresSurface)) {
    const label = ENVIRONMENT_SURFACE_LABELS[rule.requiresSurface] ?? rule.requiresSurface;
    return `Environment Profile does not include ${label}`;
  }

  if (rule.requiresAnySurface && rule.requiresAnySurface.length > 0) {
    const anyEnabled = rule.requiresAnySurface.some((s) => profile.surfaces.includes(s));
    if (!anyEnabled) {
      const labels = rule.requiresAnySurface.map((s) => ENVIRONMENT_SURFACE_LABELS[s] ?? s).join(" or ");
      return `Environment Profile does not include ${labels}`;
    }
  }

  if (rule.requiresOnPremServers && !profile.hasOnPremServers) {
    return "Environment Profile indicates no on-premises servers";
  }

  if (rule.requiresHypervisor && profile.hypervisor === "none") {
    return "Environment Profile indicates no on-premises hypervisor";
  }

  if (rule.requiresRegulatedFlag && !profile.regulatedFlags.includes(rule.requiresRegulatedFlag)) {
    const label = REGULATED_FLAG_LABELS[rule.requiresRegulatedFlag] ?? rule.requiresRegulatedFlag;
    return `Environment Profile does not enable the ${label} overlay`;
  }

  if (rule.requiresFirewallVendor && rule.requiresFirewallVendor.length > 0) {
    if (!rule.requiresFirewallVendor.includes(profile.firewallVendor)) {
      const required = rule.requiresFirewallVendor.map((v) => FIREWALL_VENDOR_LABELS[v] ?? v).join(" / ");
      const current = FIREWALL_VENDOR_LABELS[profile.firewallVendor] ?? profile.firewallVendor;
      return `Applies to ${required} (client firewall is ${current})`;
    }
  }

  return null;
}

/** Selects the best matching vendor playbook for a manual check based on the tenant's Environment Profile. */
export function selectVendorPlaybook(
  check: UnifiedCatalogCheck,
  profile: TenantEnvironmentProfile,
): { vendor: string | null; steps: readonly string[] } {
  const keys = vendorKeysForSurface(profile, check.surface);
  for (const key of keys) {
    const steps = check.vendorPlaybooks[key];
    if (steps && steps.length > 0) {
      return { vendor: key, steps };
    }
  }
  const fallbackEntry = Object.entries(check.vendorPlaybooks).find(([, steps]) => steps.length > 0);
  if (fallbackEntry) {
    return { vendor: fallbackEntry[0], steps: fallbackEntry[1] };
  }
  return { vendor: null, steps: [] };
}

/** Collects newest finding per base checkId across runs (runs must be ordered newest-first). */
export function newestFindingsByCheck(runs: readonly CisRunFindings[]): Map<string, CisFinding> {
  const byBase = new Map<string, CisFinding>();
  for (const entry of runs) {
    for (const f of entry.findings) {
      const key = baseCheckId(f.checkId);
      if (byBase.has(key)) continue;
      byBase.set(key, {
        checkId: f.checkId,
        status: f.status,
        setting: f.controlName ?? null,
        currentValue: f.currentValue ?? null,
        recommendedValue: f.recommendedValue ?? null,
        collector: f.collector ?? null,
        severity: f.severity ?? null,
        category: f.category ?? null,
        remediationMode: f.remediationMode ?? null,
        runId: entry.run.id,
        collectedAt: entry.run.finishedAt,
        evidence: (f.evidence ?? null) as CisFinding["evidence"],
      });
    }
  }
  return byBase;
}

function classifyFindingStatus(status: string): "pass" | "fail" | "review" | "not-licensed" | "not-applicable" | "other" {
  const s = status.trim().toLowerCase();
  if (s === "pass" || s === "passed") return "pass";
  if (s === "fail" || s === "failed" || s === "warning" || s === "warn") return "fail";
  if (s === "review" || s === "manual" || s === "info") return "review";
  if (s === "notlicensed" || s === "not-licensed" || s === "unlicensed") return "not-licensed";
  if (s === "notapplicable" || s === "not-applicable" || s === "skipped") return "not-applicable";
  return "other";
}

function rollupOutcome(checks: readonly FrameworkControlCheck[]): {
  outcome: CisAutomatedOutcome;
  autoNotApplicable: boolean;
  autoScopeReason: string | null;
} {
  if (checks.length === 0) {
    return { outcome: "not-assessed", autoNotApplicable: false, autoScopeReason: null };
  }

  const inScope = checks.filter((c) => c.autoScopeReason === null);
  if (inScope.length === 0) {
    const reasons = Array.from(new Set(checks.map((c) => c.autoScopeReason).filter((r): r is string => Boolean(r))));
    return {
      outcome: "not-applicable",
      autoNotApplicable: true,
      autoScopeReason: reasons.join("; "),
    };
  }

  const withFindings = inScope.filter((c) => c.finding !== null);
  if (withFindings.length === 0) {
    // Purely manual checks with no live findings yet -> review (needs operator attestation).
    const allManual = inScope.every((c) => c.collectionMode === "manual");
    return {
      outcome: allManual ? "review" : "not-assessed",
      autoNotApplicable: false,
      autoScopeReason: null,
    };
  }

  let passCount = 0;
  let failCount = 0;
  let reviewCount = 0;
  let notLicensedCount = 0;
  let notApplicableCount = 0;

  for (const c of withFindings) {
    const bucket = classifyFindingStatus(c.finding!.status);
    if (bucket === "pass") passCount++;
    else if (bucket === "fail") failCount++;
    else if (bucket === "review") reviewCount++;
    else if (bucket === "not-licensed") notLicensedCount++;
    else if (bucket === "not-applicable") notApplicableCount++;
  }

  const missingManual = inScope.some((c) => c.finding === null && c.collectionMode === "manual");

  if (failCount > 0 && passCount > 0) return { outcome: "partial", autoNotApplicable: false, autoScopeReason: null };
  if (failCount > 0) return { outcome: "fail", autoNotApplicable: false, autoScopeReason: null };
  if (passCount > 0 && (missingManual || reviewCount > 0)) {
    return { outcome: "partial", autoNotApplicable: false, autoScopeReason: null };
  }
  if (passCount > 0) return { outcome: "pass", autoNotApplicable: false, autoScopeReason: null };
  if (reviewCount > 0 || missingManual) return { outcome: "review", autoNotApplicable: false, autoScopeReason: null };
  if (notLicensedCount === withFindings.length) {
    return { outcome: "not-licensed", autoNotApplicable: false, autoScopeReason: null };
  }
  if (notApplicableCount === withFindings.length) {
    return { outcome: "not-applicable", autoNotApplicable: false, autoScopeReason: null };
  }
  return { outcome: "not-assessed", autoNotApplicable: false, autoScopeReason: null };
}

function isDecisionExpired(decision: FrameworkControlDecisionRecord | null, nowIso: string): boolean {
  if (!decision?.reviewDate) return false;
  const today = nowIso.slice(0, 10);
  return decision.reviewDate < today;
}

function deriveEffectiveStatus(
  outcome: CisAutomatedOutcome,
  decision: FrameworkControlDecisionRecord | null,
  expired: boolean,
): FrameworkEffectiveStatus {
  if (decision && !expired) {
    switch (decision.decision) {
      case "implemented":
        return "in-place";
      case "not-implemented":
        return "failed";
      case "accepted-risk":
        return "accepted-risk";
      case "not-applicable":
        return "not-applicable";
    }
  }
  switch (outcome) {
    case "pass":
      return "in-place";
    case "fail":
      return "failed";
    case "partial":
      return "partial";
    case "review":
      return "needs-decision";
    case "not-licensed":
      return "not-licensed";
    case "not-applicable":
      return "not-applicable";
    case "not-assessed":
      return "not-assessed";
  }
}

function summarizeItems(items: readonly FrameworkControlItem[]): {
  summary: FrameworkCountsSummary;
  surfaceBreakdown: readonly SurfaceCoverageSummary[];
} {
  let inPlace = 0;
  let failed = 0;
  let partial = 0;
  let needsDecision = 0;
  let acceptedRisk = 0;
  let notApplicable = 0;
  let autoNotApplicable = 0;
  let notLicensed = 0;
  let notAssessed = 0;
  let automatedControls = 0;
  let hybridControls = 0;
  let manualControls = 0;

  const surfaceAcc = new Map<
    EnvironmentSurface,
    {
      total: number;
      automated: number;
      hybrid: number;
      manual: number;
      inPlace: number;
      failed: number;
      notApplicable: number;
      unanswered: number;
    }
  >();

  for (const item of items) {
    if (item.collectionMode === "automated") automatedControls++;
    else if (item.collectionMode === "hybrid") hybridControls++;
    else manualControls++;

    if (item.autoNotApplicable && item.effectiveStatus === "not-applicable") {
      autoNotApplicable++;
    }

    switch (item.effectiveStatus) {
      case "in-place":
        inPlace++;
        break;
      case "failed":
        failed++;
        break;
      case "partial":
        partial++;
        break;
      case "needs-decision":
        needsDecision++;
        break;
      case "accepted-risk":
        acceptedRisk++;
        break;
      case "not-applicable":
        notApplicable++;
        break;
      case "not-licensed":
        notLicensed++;
        break;
      case "not-assessed":
        notAssessed++;
        break;
    }

    for (const surface of item.surfaces) {
      const bucket = surfaceAcc.get(surface) ?? {
        total: 0,
        automated: 0,
        hybrid: 0,
        manual: 0,
        inPlace: 0,
        failed: 0,
        notApplicable: 0,
        unanswered: 0,
      };
      bucket.total++;
      if (item.collectionMode === "automated") bucket.automated++;
      else if (item.collectionMode === "hybrid") bucket.hybrid++;
      else bucket.manual++;

      if (item.effectiveStatus === "in-place") bucket.inPlace++;
      else if (item.effectiveStatus === "failed" || item.effectiveStatus === "partial") bucket.failed++;
      else if (item.effectiveStatus === "not-applicable" || item.effectiveStatus === "not-licensed") {
        bucket.notApplicable++;
      } else {
        bucket.unanswered++;
      }
      surfaceAcc.set(surface, bucket);
    }
  }

  const applicableTotal = Math.max(0, items.length - notApplicable - notLicensed);
  const readinessPercent = applicableTotal > 0 ? Math.round((inPlace / applicableTotal) * 100) : 0;

  const surfaceBreakdown: SurfaceCoverageSummary[] = ENVIRONMENT_SURFACES.filter((s) => surfaceAcc.has(s)).map((s) => ({
    surface: s,
    ...surfaceAcc.get(s)!,
  }));

  return {
    summary: {
      total: items.length,
      inPlace,
      failed,
      partial,
      needsDecision,
      acceptedRisk,
      notApplicable,
      autoNotApplicable,
      notLicensed,
      notAssessed,
      automatedControls,
      hybridControls,
      manualControls,
      applicableTotal,
      readinessPercent,
    },
    surfaceBreakdown,
  };
}

export interface BuildFrameworkWorksheetInput {
  readonly catalog: LoadedFrameworkCatalog;
  readonly tenantId: string;
  readonly tenantName: string | null;
  readonly environmentProfile: TenantEnvironmentProfile;
  readonly runs: readonly CisRunFindings[];
  readonly decisions: readonly FrameworkControlDecisionRecord[];
  readonly policyFindings?: readonly PublishedPolicyFinding[];
  readonly deviceFindings?: readonly DeviceAutomatedFinding[];
  readonly checkContext?: (checkId: string) => CisCheckContext | undefined;
  readonly now?: string;
}

export function buildFrameworkWorksheet(input: BuildFrameworkWorksheetInput): FrameworkWorksheetView {
  const nowIso = input.now ?? new Date().toISOString();
  const findingsByCheck = newestFindingsByCheck(input.runs);
  const decisionByControl = new Map(input.decisions.map((d) => [d.controlId, d]));
  const latestRun: CisRunRef | null = input.runs[0]?.run ?? null;
  const policiesByCheck = new Map<string, PublishedPolicyFinding>();
  const policiesByControl = new Map<string, PublishedPolicyFinding[]>();
  const deviceFindingsByCheck = new Map<string, DeviceAutomatedFinding>();
  for (const df of input.deviceFindings ?? []) {
    const key = baseCheckId(df.checkId).toUpperCase();
    if (!deviceFindingsByCheck.has(key)) deviceFindingsByCheck.set(key, df);
  }
  for (const pf of input.policyFindings ?? []) {
    for (const cid of pf.checkIds) {
      const key = baseCheckId(cid).toUpperCase();
      if (!policiesByCheck.has(key)) policiesByCheck.set(key, pf);
    }
    for (const link of pf.controls) {
      if (link.frameworkId !== input.catalog.meta.frameworkId) continue;
      const list = policiesByControl.get(link.controlId) ?? [];
      list.push(pf);
      policiesByControl.set(link.controlId, list);
    }
  }

  const items: FrameworkControlItem[] = [];
  const checkContexts: Record<string, CisCheckContext> = {};
  const sectionSet = new Set<string>();
  const groupOrder = new Map<string, string>();

  for (const control of input.catalog.controls) {
    if (!groupOrder.has(control.groupId)) {
      groupOrder.set(control.groupId, control.groupTitle);
    }

    const evaluatedChecks: FrameworkControlCheck[] = control.checks.map((c) => {
      const liveFinding = findingsByCheck.get(baseCheckId(c.checkId)) ?? null;
      const matchedDevice = deviceFindingsByCheck.get(baseCheckId(c.checkId).toUpperCase()) ?? null;
      const deviceFinding: CisFinding | null =
        !liveFinding && matchedDevice
          ? {
              checkId: c.checkId,
              status: matchedDevice.status,
              setting: matchedDevice.setting,
              currentValue: matchedDevice.currentValue,
              recommendedValue: matchedDevice.recommendedValue,
              collector: matchedDevice.collector,
              severity: c.severity,
              category: matchedDevice.collector,
              remediationMode: c.remediationMode,
              runId: `fleet-${matchedDevice.source}`,
              collectedAt: matchedDevice.collectedAt,
              evidence: null,
            }
          : null;
      const matchedPolicy = policiesByCheck.get(baseCheckId(c.checkId).toUpperCase()) ?? null;
      const policyFinding: CisFinding | null =
        !liveFinding && !deviceFinding && matchedPolicy
          ? {
              checkId: c.checkId,
              status: matchedPolicy.isReviewOverdue ? "Warning" : "Pass",
              setting: matchedPolicy.title,
              currentValue: matchedPolicy.isReviewOverdue
                ? `Published v${matchedPolicy.version} (review overdue since ${matchedPolicy.nextReviewDate ?? "unknown"})`
                : `Published v${matchedPolicy.version} (approved by ${matchedPolicy.approvedBy ?? "client"} on ${matchedPolicy.approvedAt ?? "recorded"})`,
              recommendedValue: "Published policy within annual review cycle",
              collector: "Policy",
              severity: c.severity,
              category: "Policy",
              remediationMode: "manual",
              runId: matchedPolicy.documentId,
              collectedAt: matchedPolicy.approvedAt,
              evidence: null,
            }
          : null;
      const finding = liveFinding ?? deviceFinding ?? policyFinding;
      const autoScopeReason = evaluateApplicabilityRule(c.applicabilityRule, input.environmentProfile);
      const playbook = selectVendorPlaybook(c, input.environmentProfile);
      // Seamless manual -> automated upgrade whenever any live collector, device posture fact, or published policy emits a finding.
      const collectionMode: "automated" | "manual" =
        finding !== null ? "automated" : c.defaultCollectionMode;
      const source: ControlFindingSource =
        deviceFinding !== null && matchedDevice
          ? matchedDevice.source
          : policyFinding !== null
            ? "policy"
            : liveFinding !== null && c.defaultSource === "manual"
              ? "agent"
              : c.defaultSource;

      if (input.checkContext) {
        const ctx = input.checkContext(c.checkId);
        if (ctx) {
          checkContexts[c.checkId] = ctx;
          if (ctx.collector) sectionSet.add(ctx.collector);
        }
      }

      return {
        checkId: c.checkId,
        name: c.name,
        surface: c.surface,
        source,
        collectionMode,
        remediationMode: c.remediationMode,
        collector: c.collector,
        severity: c.severity,
        finding,
        autoScopeReason,
        verificationSteps: c.verificationSteps,
        evidencePrompt: c.evidencePrompt,
        playbookVendor: playbook.vendor,
        playbookSteps: playbook.steps,
      };
    });

    // If a published policy maps directly to this (frameworkId, controlId) without an explicit checkId,
    // append a synthetic `policy` finding check so documentation controls reflect published policies.
    const directPolicies = policiesByControl.get(control.id) ?? [];
    for (const pf of directPolicies) {
      const alreadyRepresented = evaluatedChecks.some(
        (ck) => ck.source === "policy" && ck.finding?.runId === pf.documentId,
      );
      if (alreadyRepresented) continue;
      evaluatedChecks.push({
        checkId: `POLICY-${pf.documentId.slice(0, 8).toUpperCase()}`,
        name: pf.title,
        surface: "documentation",
        source: "policy",
        collectionMode: "automated",
        remediationMode: "manual",
        collector: "Policy",
        severity: "Medium",
        finding: {
          checkId: `POLICY-${pf.documentId.slice(0, 8).toUpperCase()}`,
          status: pf.isReviewOverdue ? "Warning" : "Pass",
          setting: pf.title,
          currentValue: pf.isReviewOverdue
            ? `Published v${pf.version} (review overdue since ${pf.nextReviewDate ?? "unknown"})`
            : `Published v${pf.version} (approved by ${pf.approvedBy ?? "client"} on ${pf.approvedAt ?? "recorded"})`,
          recommendedValue: "Published policy within review cycle",
          collector: "Policy",
          severity: "Medium",
          category: "Policy",
          remediationMode: "manual",
          runId: pf.documentId,
          collectedAt: pf.approvedAt,
          evidence: null,
        },
        autoScopeReason: null,
        verificationSteps: [],
        evidencePrompt: null,
        playbookVendor: "documentation",
        playbookSteps: [],
      });
    }

    const surfaces = Array.from(new Set(evaluatedChecks.map((c) => c.surface)));
    const sources = Array.from(new Set(evaluatedChecks.map((c) => c.source)));
    const hasAuto = evaluatedChecks.some((c) => c.collectionMode === "automated");
    const hasManual = evaluatedChecks.some((c) => c.collectionMode === "manual");
    const collectionMode: ControlCollectionMode =
      hasAuto && hasManual ? "hybrid" : hasAuto ? "automated" : "manual";

    const { outcome, autoNotApplicable, autoScopeReason } = rollupOutcome(evaluatedChecks);
    const decision = decisionByControl.get(control.id) ?? null;
    const expired = isDecisionExpired(decision, nowIso);
    const effectiveStatus = deriveEffectiveStatus(outcome, decision, expired);

    items.push({
      id: control.id,
      title: control.title,
      groupId: control.groupId,
      groupTitle: control.groupTitle,
      profiles: control.profiles,
      surfaces,
      sources,
      collectionMode,
      outcome,
      autoNotApplicable,
      autoScopeReason,
      effectiveStatus,
      checkIds: evaluatedChecks.map((c) => c.checkId),
      checks: evaluatedChecks,
      decision,
      decisionExpired: expired,
      frameworkMeta: control.frameworkMeta,
    });
  }

  const { summary, surfaceBreakdown } = summarizeItems(items);

  return {
    framework: input.catalog.meta,
    tenantId: input.tenantId,
    tenantName: input.tenantName,
    environmentProfile: input.environmentProfile,
    latestRun,
    groups: [...groupOrder.entries()].map(([id, title]) => ({ id, title })),
    summary,
    surfaceBreakdown,
    items,
    checkContexts,
    assessmentSections: [...sectionSet].sort(),
  };
}

export function buildFrameworkHubCards(input: {
  readonly catalogs: readonly LoadedFrameworkCatalog[];
  readonly tenantId: string;
  readonly tenantName: string | null;
  readonly environmentProfile: TenantEnvironmentProfile;
  readonly runs: readonly CisRunFindings[];
  readonly allDecisions: readonly FrameworkControlDecisionRecord[];
  readonly enrolments?: readonly FrameworkEnrolmentRecord[];
  readonly policyFindings?: readonly PublishedPolicyFinding[];
  readonly deviceFindings?: readonly DeviceAutomatedFinding[];
  readonly now?: string;
}): readonly FrameworkHubCard[] {
  const byFramework = new Map<string, FrameworkControlDecisionRecord[]>();
  for (const d of input.allDecisions) {
    const arr = byFramework.get(d.frameworkId) ?? [];
    arr.push(d);
    byFramework.set(d.frameworkId, arr);
  }
  const enrolmentByFramework = new Map((input.enrolments ?? []).map((e) => [e.frameworkId, e]));

  return input.catalogs.map((catalog) => {
    const view = buildFrameworkWorksheet({
      catalog,
      tenantId: input.tenantId,
      tenantName: input.tenantName,
      environmentProfile: input.environmentProfile,
      runs: input.runs,
      decisions: byFramework.get(catalog.meta.frameworkId) ?? [],
      policyFindings: input.policyFindings,
      deviceFindings: input.deviceFindings,
      now: input.now,
    });
    const enrolment = enrolmentByFramework.get(catalog.meta.frameworkId) ?? null;
    return {
      framework: view.framework,
      enrolled: enrolment !== null,
      enrolment,
      summary: view.summary,
      surfaceBreakdown: view.surfaceBreakdown,
    };
  });
}

export interface FleetTenantInput {
  readonly tenantId: string;
  readonly tenantName: string;
  readonly defaultDomain: string | null;
  readonly environmentProfile: TenantEnvironmentProfile;
  readonly runs: readonly CisRunFindings[];
  readonly decisions: readonly FrameworkControlDecisionRecord[];
  readonly enrolments: readonly FrameworkEnrolmentRecord[];
  readonly policyFindings?: readonly PublishedPolicyFinding[];
  readonly deviceFindings?: readonly DeviceAutomatedFinding[];
}

export function buildFleetComplianceView(input: {
  readonly catalogs: readonly LoadedFrameworkCatalog[];
  readonly tenants: readonly FleetTenantInput[];
  readonly now?: string;
}): FleetComplianceView {
  const rows: FleetComplianceTenantRow[] = [];
  let enrolledTenants = 0;
  let fleetReadinessSum = 0;
  let fleetReadinessDenom = 0;
  let totalOpenGaps = 0;

  for (const tenant of input.tenants) {
    const cards = buildFrameworkHubCards({
      catalogs: input.catalogs,
      tenantId: tenant.tenantId,
      tenantName: tenant.tenantName,
      environmentProfile: tenant.environmentProfile,
      runs: tenant.runs,
      allDecisions: tenant.decisions,
      enrolments: tenant.enrolments,
      policyFindings: tenant.policyFindings,
      deviceFindings: tenant.deviceFindings,
      now: input.now,
    });

    const frameworks: Record<string, FleetComplianceCell> = {};
    let enrolledCount = 0;
    let tenantOpenGaps = 0;
    const enrolledScores: number[] = [];
    const allScores: number[] = [];

    for (const card of cards) {
      const openGaps = card.summary.failed + card.summary.partial;
      const unanswered = card.summary.needsDecision + card.summary.notAssessed;
      frameworks[card.framework.frameworkId] = {
        frameworkId: card.framework.frameworkId,
        enrolled: card.enrolled,
        targetProfile: card.enrolment?.targetProfile ?? null,
        readinessPercent: card.summary.readinessPercent,
        inPlace: card.summary.inPlace,
        applicableTotal: card.summary.applicableTotal,
        openGaps,
        unanswered,
        automatedControls: card.summary.automatedControls + card.summary.hybridControls,
        manualControls: card.summary.manualControls,
      };
      allScores.push(card.summary.readinessPercent);
      if (card.enrolled) {
        enrolledCount++;
        enrolledScores.push(card.summary.readinessPercent);
        tenantOpenGaps += openGaps;
      }
    }

    // If the tenant has not enrolled explicitly yet, use CIS Controls v8 (or all) for sorting/gaps.
    const basisScores = enrolledScores.length > 0 ? enrolledScores : allScores.slice(0, 1);
    const averageReadinessPercent =
      basisScores.length > 0 ? Math.round(basisScores.reduce((a, b) => a + b, 0) / basisScores.length) : 0;
    if (enrolledCount === 0) {
      const anchor = frameworks["cis-controls-v8"];
      if (anchor) tenantOpenGaps = anchor.openGaps;
    } else {
      enrolledTenants++;
    }

    fleetReadinessSum += averageReadinessPercent;
    fleetReadinessDenom++;
    totalOpenGaps += tenantOpenGaps;

    rows.push({
      tenantId: tenant.tenantId,
      tenantName: tenant.tenantName,
      defaultDomain: tenant.defaultDomain,
      environmentProfile: tenant.environmentProfile,
      latestRunAt: tenant.runs[0]?.run.finishedAt ?? null,
      enrolledCount,
      averageReadinessPercent,
      totalOpenGaps: tenantOpenGaps,
      frameworks,
    });
  }

  return {
    frameworks: input.catalogs.map((c) => c.meta),
    tenants: rows,
    summary: {
      totalTenants: rows.length,
      enrolledTenants,
      averageReadinessPercent: fleetReadinessDenom > 0 ? Math.round(fleetReadinessSum / fleetReadinessDenom) : 0,
      totalOpenGaps,
    },
  };
}

export type { CisFindingInput };
