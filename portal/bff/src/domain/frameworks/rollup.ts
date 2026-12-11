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
  EndpointCorroborationInfo,
  FleetComplianceCell,
  FleetComplianceTenantRow,
  FleetComplianceView,
  FleetCoverageCheckGap,
  FleetCoverageGapView,
  FleetCoverageSurfaceStat,
  FleetCoverageTenantRow,
  FleetCoverageTenantSurfaceCell,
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
      case "inherited":
        return "inherited";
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

const REGULATED_CORROBORATION_FLAGS = new Set(["cmmc", "nist-800-171", "itar", "hipaa"]);
const REGULATED_CORROBORATION_FRAMEWORKS = new Set(["cmmc", "stig", "nist-800-53", "fedramp"]);

/**
 * Dual-source endpoint evidence policy (decided 2026-12-11):
 * - Standard MSP workstations: Intune policy + device compliance readback suffices.
 * - Regulated / CMMC clients: require on-device agent or RMM corroboration (strictest-fails).
 */
export function requiresDualSourceCorroboration(
  profile: TenantEnvironmentProfile,
  frameworkId: string,
): boolean {
  if (REGULATED_CORROBORATION_FRAMEWORKS.has(frameworkId)) return true;
  return profile.regulatedFlags.some((flag) => REGULATED_CORROBORATION_FLAGS.has(flag));
}

function strictestStatusRank(status: string): number {
  const s = status.trim().toLowerCase();
  if (s === "fail" || s === "failed") return 4;
  if (s === "warning" || s === "warn") return 3;
  if (s === "review" || s === "manual" || s === "info") return 2;
  if (s === "pass" || s === "passed") return 1;
  return 0;
}

function toCisFindingFromDevice(checkId: string, severity: string, remediationMode: "auto" | "manual", df: DeviceAutomatedFinding): CisFinding {
  return {
    checkId,
    status: df.status,
    setting: df.setting,
    currentValue: df.currentValue,
    recommendedValue: df.recommendedValue,
    collector: df.collector,
    severity,
    category: df.collector,
    remediationMode,
    runId: `fleet-${df.source}`,
    collectedAt: df.collectedAt,
    evidence: null,
  };
}

function summarizeItems(items: readonly FrameworkControlItem[]): {
  summary: FrameworkCountsSummary;
  surfaceBreakdown: readonly SurfaceCoverageSummary[];
} {
  let inPlace = 0;
  let inherited = 0;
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
      inherited: number;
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
      case "inherited":
        inherited++;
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
        inherited: 0,
        failed: 0,
        notApplicable: 0,
        unanswered: 0,
      };
      bucket.total++;
      if (item.collectionMode === "automated") bucket.automated++;
      else if (item.collectionMode === "hybrid") bucket.hybrid++;
      else bucket.manual++;

      if (item.effectiveStatus === "in-place") bucket.inPlace++;
      else if (item.effectiveStatus === "inherited") {
        bucket.inherited++;
        bucket.inPlace++;
      } else if (item.effectiveStatus === "failed" || item.effectiveStatus === "partial") bucket.failed++;
      else if (item.effectiveStatus === "not-applicable" || item.effectiveStatus === "not-licensed") {
        bucket.notApplicable++;
      } else {
        bucket.unanswered++;
      }
      surfaceAcc.set(surface, bucket);
    }
  }

  const applicableTotal = Math.max(0, items.length - notApplicable - notLicensed);
  const satisfiedTotal = inPlace + inherited;
  const readinessPercent = applicableTotal > 0 ? Math.round((satisfiedTotal / applicableTotal) * 100) : 0;

  const surfaceBreakdown: SurfaceCoverageSummary[] = ENVIRONMENT_SURFACES.filter((s) => surfaceAcc.has(s)).map((s) => ({
    surface: s,
    ...surfaceAcc.get(s)!,
  }));

  return {
    summary: {
      total: items.length,
      inPlace,
      inherited,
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
  const dualSourceRequired = requiresDualSourceCorroboration(
    input.environmentProfile,
    input.catalog.meta.frameworkId,
  );
  const deviceFindingsByCheck = new Map<string, DeviceAutomatedFinding[]>();
  for (const df of input.deviceFindings ?? []) {
    const key = baseCheckId(df.checkId).toUpperCase();
    const list = deviceFindingsByCheck.get(key) ?? [];
    list.push(df);
    deviceFindingsByCheck.set(key, list);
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
      const matchedDevices = deviceFindingsByCheck.get(baseCheckId(c.checkId).toUpperCase()) ?? [];
      const intuneDeviceMatch = matchedDevices.find((d) => d.source === "intune") ?? null;
      const onDeviceMatch =
        matchedDevices.find((d) => d.source === "agent" || d.source === "rmm") ?? null;
      const otherDeviceMatch =
        matchedDevices.find((d) => d.source !== "intune" && d.source !== "agent" && d.source !== "rmm") ?? null;

      const isEndpointSurface = c.surface === "endpoint-windows" || c.surface === "endpoint-macos";
      const liveIsIntune =
        liveFinding !== null &&
        (c.defaultSource === "intune" || (liveFinding.collector ?? "").toLowerCase() === "intune");
      const intuneFinding: CisFinding | null = liveIsIntune
        ? liveFinding
        : intuneDeviceMatch
          ? toCisFindingFromDevice(c.checkId, c.severity, c.remediationMode, intuneDeviceMatch)
          : null;
      const onDeviceFinding: CisFinding | null = onDeviceMatch
        ? toCisFindingFromDevice(c.checkId, c.severity, c.remediationMode, onDeviceMatch)
        : null;

      let finding: CisFinding | null = null;
      let resolvedSource: ControlFindingSource = c.defaultSource;
      let corroboration: EndpointCorroborationInfo | null = null;

      if (isEndpointSurface && (intuneFinding || onDeviceFinding)) {
        if (intuneFinding && onDeviceFinding && onDeviceMatch) {
          const intuneRank = strictestStatusRank(intuneFinding.status);
          const onDeviceRank = strictestStatusRank(onDeviceFinding.status);
          const bothPass = intuneRank === 1 && onDeviceRank === 1;
          const winner = onDeviceRank >= intuneRank ? onDeviceFinding : intuneFinding;
          const status = bothPass ? "corroborated" : intuneRank !== onDeviceRank ? "conflict" : "corroborated";
          finding = {
            ...winner,
            currentValue: `Intune: ${intuneFinding.status} (${intuneFinding.currentValue ?? "observed"}) | ${onDeviceMatch.collector}: ${onDeviceFinding.status} (${onDeviceFinding.currentValue ?? "observed"})`,
          };
          resolvedSource = onDeviceRank >= intuneRank ? onDeviceMatch.source : "intune";
          corroboration = {
            required: dualSourceRequired,
            mode: dualSourceRequired ? "dual-source-strictest-fails" : "intune-sufficient",
            status,
            intuneStatus: intuneFinding.status,
            onDeviceStatus: onDeviceFinding.status,
            onDeviceSource: onDeviceMatch.source,
            note: bothPass
              ? `Corroborated: Intune and ${onDeviceMatch.collector} both pass.`
              : `Strictest-fails applied across Intune (${intuneFinding.status}) and ${onDeviceMatch.collector} (${onDeviceFinding.status}).`,
          };
        } else if (intuneFinding) {
          const intunePass = strictestStatusRank(intuneFinding.status) === 1;
          if (dualSourceRequired && intunePass) {
            finding = {
              ...intuneFinding,
              status: "Review",
              currentValue: `Intune: Pass (${intuneFinding.currentValue ?? "policy compliant"}) — awaiting on-device agent/RMM corroboration`,
            };
            corroboration = {
              required: true,
              mode: "dual-source-strictest-fails",
              status: "missing-on-device",
              intuneStatus: intuneFinding.status,
              onDeviceStatus: null,
              onDeviceSource: null,
              note: "Regulated/CMMC dual-source rule: Intune passes, but on-device agent or RMM corroboration is required.",
            };
          } else {
            finding = intuneFinding;
            corroboration = {
              required: dualSourceRequired,
              mode: dualSourceRequired ? "dual-source-strictest-fails" : "intune-sufficient",
              status: dualSourceRequired ? "missing-on-device" : "intune-only-ok",
              intuneStatus: intuneFinding.status,
              onDeviceStatus: null,
              onDeviceSource: null,
              note: dualSourceRequired
                ? "Intune reports non-passing status; on-device agent/RMM corroboration is also missing."
                : "Intune policy and device compliance readback suffices for standard MSP workstations.",
            };
          }
          resolvedSource = "intune";
        } else if (onDeviceFinding && onDeviceMatch) {
          finding = onDeviceFinding;
          resolvedSource = onDeviceMatch.source;
        }
      } else {
        const primaryDevice = onDeviceMatch ?? otherDeviceMatch ?? intuneDeviceMatch;
        const deviceFinding: CisFinding | null =
          !liveFinding && primaryDevice
            ? toCisFindingFromDevice(c.checkId, c.severity, c.remediationMode, primaryDevice)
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
        finding = liveFinding ?? deviceFinding ?? policyFinding;
        resolvedSource =
          deviceFinding !== null && primaryDevice
            ? primaryDevice.source
            : policyFinding !== null
              ? "policy"
              : liveFinding !== null && c.defaultSource === "manual"
                ? "agent"
                : c.defaultSource;
      }

      if (!finding) {
        const matchedPolicy = policiesByCheck.get(baseCheckId(c.checkId).toUpperCase()) ?? null;
        if (matchedPolicy) {
          finding = {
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
          };
          resolvedSource = "policy";
        }
      }

      const autoScopeReason = evaluateApplicabilityRule(c.applicabilityRule, input.environmentProfile);
      const playbook = selectVendorPlaybook(c, input.environmentProfile);
      // Seamless manual -> automated upgrade whenever any live collector, device posture fact, or published policy emits a finding.
      const collectionMode: "automated" | "manual" =
        finding !== null ? "automated" : c.defaultCollectionMode;
      const source: ControlFindingSource = resolvedSource;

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
        ...(corroboration ? { corroboration } : {}),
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
    corroborationMode: dualSourceRequired ? "regulated-strictest-fails" : "standard",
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
        inPlace: card.summary.inPlace + card.summary.inherited,
        inherited: card.summary.inherited,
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

const SURFACE_UPGRADE_GUIDANCE: Record<EnvironmentSurface, { path: string; route: string }> = {
  m365: {
    path: "Run scheduled M365 assessment scans against the tenant.",
    route: "/runs",
  },
  "endpoint-windows": {
    path: "Deploy Intune CIS/STIG Baselines, connect NinjaOne/Automate RMM, or enrol the Windows posture agent.",
    route: "/intune/cis-baselines",
  },
  "endpoint-macos": {
    path: "Connect NinjaOne/Automate RMM or Intune macOS compliance policies.",
    route: "/devices/all",
  },
  "server-windows": {
    path: "Enrol the read-only Windows Server posture agent or connect NinjaOne/Automate RMM.",
    route: "/devices/agents",
  },
  "server-linux": {
    path: "Deploy the read-only Linux systemd posture agent (covers SSH, firewall, patch, sudoers, auditd) or NinjaOne Linux.",
    route: "/devices/agents",
  },
  hypervisor: {
    path: "Record hypervisor posture or connect vendor/RMM hypervisor telemetry.",
    route: "/devices/network",
  },
  network: {
    path: "Connect Auvik or NinjaOne NMS and confirm WAN exposure scope.",
    route: "/devices/network",
  },
  wireless: {
    path: "Connect Auvik or NinjaOne NMS for AP firmware and SSID posture.",
    route: "/devices/network",
  },
  documentation: {
    path: "Generate and publish approved client policies from the 20-template library.",
    route: "/policies",
  },
};

function recommendTenantAction(
  profile: TenantEnvironmentProfile,
  surfaces: Readonly<Partial<Record<EnvironmentSurface, FleetCoverageTenantSurfaceCell>>>,
  manualGapSurfaces: readonly EnvironmentSurface[],
): string {
  if (manualGapSurfaces.length === 0) {
    return "All active surfaces have automated telemetry coverage.";
  }
  const linux = surfaces["server-linux"];
  if (linux && linux.manual > 0 && linux.automationPercent < 50) {
    return "Enrol Linux servers with the first-party posture agent (/devices/agents).";
  }
  const winEndpoint = surfaces["endpoint-windows"];
  if (winEndpoint && winEndpoint.manual > 0 && winEndpoint.automationPercent < 50) {
    return profile.endpointManagement === "intune-only"
      ? "Deploy an Intune CIS baseline & run live drift readback (/intune/cis-baselines)."
      : "Assign Intune CIS baselines, RMM sync, or Windows posture agent (/devices/all).";
  }
  const winServer = surfaces["server-windows"];
  if (winServer && winServer.manual > 0 && winServer.automationPercent < 50) {
    return "Enrol Windows servers with the posture agent or connect NinjaOne/Automate RMM.";
  }
  const net = surfaces["network"];
  const wifi = surfaces["wireless"];
  if ((net && net.manual > 0 && net.automationPercent < 50) || (wifi && wifi.manual > 0 && wifi.automationPercent < 50)) {
    return "Connect Auvik or NinjaOne NMS to automate firewall, switch, and wireless checks (/devices/network).";
  }
  const docs = surfaces["documentation"];
  if (docs && docs.manual > 0) {
    return "Publish approved client policies to satisfy documentation controls (/policies).";
  }
  const firstGap = manualGapSurfaces[0]!;
  return SURFACE_UPGRADE_GUIDANCE[firstGap].path;
}

/**
 * Phase 10: Cross-Client Coverage Gap rollup across all caller-scoped tenants.
 * Deduplicates checks per tenant by `checkId`, excludes Environment Profile auto-N/A
 * checks, and breaks down Automated vs. Manual attestation by surface, OS, telemetry
 * source, client, and individual checkId.
 */
export function buildFleetCoverageGapView(input: {
  readonly catalog: LoadedFrameworkCatalog;
  readonly allCatalogs: readonly LoadedFrameworkCatalog[];
  readonly tenants: readonly FleetTenantInput[];
  readonly now?: string;
}): FleetCoverageGapView {
  const generatedAt = input.now ?? new Date().toISOString();

  const surfaceAgg = new Map<
    EnvironmentSurface,
    {
      activeTenants: Set<string>;
      totalChecks: number;
      automatedChecks: number;
      manualChecks: number;
      unansweredManualChecks: number;
      sources: Partial<Record<ControlFindingSource, number>>;
    }
  >();
  for (const s of ENVIRONMENT_SURFACES) {
    surfaceAgg.set(s, {
      activeTenants: new Set<string>(),
      totalChecks: 0,
      automatedChecks: 0,
      manualChecks: 0,
      unansweredManualChecks: 0,
      sources: {},
    });
  }

  const checkAgg = new Map<
    string,
    {
      checkId: string;
      name: string;
      surface: EnvironmentSurface;
      severity: string;
      collector: string;
      applicableTenants: number;
      automatedTenants: number;
      manualTenants: number;
      unansweredTenants: number;
      manualTenantNames: string[];
      activeSources: Set<ControlFindingSource>;
    }
  >();

  const globalSources: Partial<Record<ControlFindingSource, number>> = {};
  let totalApplicableChecks = 0;
  let totalAutomatedChecks = 0;
  let totalManualChecks = 0;
  let totalUnansweredManual = 0;
  let clientsWithLinuxServers = 0;
  let linuxTotalChecks = 0;
  let linuxAutomatedChecks = 0;

  const tenantRows: FleetCoverageTenantRow[] = [];

  for (const tenant of input.tenants) {
    const fwDecisions = tenant.decisions.filter((d) => d.frameworkId === input.catalog.meta.frameworkId);
    const worksheet = buildFrameworkWorksheet({
      catalog: input.catalog,
      tenantId: tenant.tenantId,
      tenantName: tenant.tenantName,
      environmentProfile: tenant.environmentProfile,
      runs: tenant.runs,
      decisions: fwDecisions,
      policyFindings: tenant.policyFindings,
      deviceFindings: tenant.deviceFindings,
      now: generatedAt,
    });

    // Deduplicate applicable checks per tenant by checkId; remember whether any parent control has a manual decision.
    const uniqueChecks = new Map<
      string,
      {
        check: FrameworkControlCheck;
        hasManualDecision: boolean;
      }
    >();

    for (const item of worksheet.items) {
      if (item.effectiveStatus === "not-applicable" && item.autoNotApplicable) continue;
      const controlHasDecision = item.decision !== null && !item.decisionExpired;
      for (const ck of item.checks) {
        if (ck.autoScopeReason !== null) continue;
        const key = ck.checkId.toUpperCase();
        const existing = uniqueChecks.get(key);
        if (!existing) {
          uniqueChecks.set(key, { check: ck, hasManualDecision: controlHasDecision });
        } else {
          // Prefer automated instance if seen, and preserve decision presence
          const nextCheck =
            existing.check.collectionMode === "manual" && ck.collectionMode === "automated" ? ck : existing.check;
          uniqueChecks.set(key, {
            check: nextCheck,
            hasManualDecision: existing.hasManualDecision || controlHasDecision,
          });
        }
      }
    }

    const tenantSurfaceMap = new Map<
      EnvironmentSurface,
      {
        applicable: number;
        automated: number;
        manual: number;
        unansweredManual: number;
        activeSources: Set<ControlFindingSource>;
      }
    >();
    const tenantActiveSources = new Set<ControlFindingSource>();
    let tenantApplicable = 0;
    let tenantAutomated = 0;
    let tenantManual = 0;
    let tenantUnansweredManual = 0;

    for (const { check, hasManualDecision } of uniqueChecks.values()) {
      const isAuto = check.collectionMode === "automated";
      const src: ControlFindingSource = isAuto ? check.source : "manual";

      tenantApplicable++;
      totalApplicableChecks++;
      globalSources[src] = (globalSources[src] ?? 0) + 1;

      if (isAuto) {
        tenantAutomated++;
        totalAutomatedChecks++;
        if (src !== "manual") tenantActiveSources.add(src);
      } else {
        tenantManual++;
        totalManualChecks++;
        if (!hasManualDecision) {
          tenantUnansweredManual++;
          totalUnansweredManual++;
        }
      }

      // Per-tenant surface bucket
      let ts = tenantSurfaceMap.get(check.surface);
      if (!ts) {
        ts = { applicable: 0, automated: 0, manual: 0, unansweredManual: 0, activeSources: new Set() };
        tenantSurfaceMap.set(check.surface, ts);
      }
      ts.applicable++;
      if (isAuto) {
        ts.automated++;
        if (src !== "manual") ts.activeSources.add(src);
      } else {
        ts.manual++;
        if (!hasManualDecision) ts.unansweredManual++;
      }

      // Fleet surface bucket
      const sa = surfaceAgg.get(check.surface)!;
      sa.activeTenants.add(tenant.tenantId);
      sa.totalChecks++;
      sa.sources[src] = (sa.sources[src] ?? 0) + 1;
      if (isAuto) {
        sa.automatedChecks++;
      } else {
        sa.manualChecks++;
        if (!hasManualDecision) sa.unansweredManualChecks++;
      }

      // Fleet per-checkId bucket
      const ckKey = check.checkId.toUpperCase();
      let ca = checkAgg.get(ckKey);
      if (!ca) {
        ca = {
          checkId: check.checkId,
          name: check.name,
          surface: check.surface,
          severity: check.severity,
          collector: check.collector,
          applicableTenants: 0,
          automatedTenants: 0,
          manualTenants: 0,
          unansweredTenants: 0,
          manualTenantNames: [],
          activeSources: new Set(),
        };
        checkAgg.set(ckKey, ca);
      }
      ca.applicableTenants++;
      if (isAuto) {
        ca.automatedTenants++;
        if (src !== "manual") ca.activeSources.add(src);
      } else {
        ca.manualTenants++;
        if (!hasManualDecision) ca.unansweredTenants++;
        if (ca.manualTenantNames.length < 10) {
          ca.manualTenantNames.push(tenant.tenantName);
        }
      }
    }

    const surfacesRecord: Partial<Record<EnvironmentSurface, FleetCoverageTenantSurfaceCell>> = {};
    const manualGapSurfaces: EnvironmentSurface[] = [];
    for (const s of ENVIRONMENT_SURFACES) {
      const ts = tenantSurfaceMap.get(s);
      if (!ts || ts.applicable === 0) continue;
      const pct = Math.round((ts.automated / ts.applicable) * 100);
      surfacesRecord[s] = {
        applicable: ts.applicable,
        automated: ts.automated,
        manual: ts.manual,
        unansweredManual: ts.unansweredManual,
        automationPercent: pct,
        activeSources: [...ts.activeSources].sort(),
      };
      if (ts.manual > 0 && pct < 80) {
        manualGapSurfaces.push(s);
      }
    }

    const linuxCell = surfacesRecord["server-linux"];
    if (
      linuxCell ||
      (tenant.environmentProfile.hasOnPremServers &&
        (tenant.environmentProfile.serverOs === "linux" || tenant.environmentProfile.serverOs === "both"))
    ) {
      clientsWithLinuxServers++;
      if (linuxCell) {
        linuxTotalChecks += linuxCell.applicable;
        linuxAutomatedChecks += linuxCell.automated;
      }
    }

    tenantRows.push({
      tenantId: tenant.tenantId,
      tenantName: tenant.tenantName,
      defaultDomain: tenant.defaultDomain,
      environmentProfile: tenant.environmentProfile,
      latestRunAt: tenant.runs[0]?.run.finishedAt ?? null,
      totalApplicableChecks: tenantApplicable,
      automatedChecks: tenantAutomated,
      manualChecks: tenantManual,
      unansweredManualChecks: tenantUnansweredManual,
      automationPercent: tenantApplicable > 0 ? Math.round((tenantAutomated / tenantApplicable) * 100) : 100,
      activeTelemetrySources: [...tenantActiveSources].sort(),
      surfaces: surfacesRecord,
      manualGapSurfaces,
      topRecommendedAction: recommendTenantAction(tenant.environmentProfile, surfacesRecord, manualGapSurfaces),
    });
  }

  const surfaces: FleetCoverageSurfaceStat[] = ENVIRONMENT_SURFACES.map((surface) => {
    const sa = surfaceAgg.get(surface)!;
    const guidance = SURFACE_UPGRADE_GUIDANCE[surface];
    return {
      surface,
      activeTenants: sa.activeTenants.size,
      totalChecks: sa.totalChecks,
      automatedChecks: sa.automatedChecks,
      manualChecks: sa.manualChecks,
      unansweredManualChecks: sa.unansweredManualChecks,
      automationPercent: sa.totalChecks > 0 ? Math.round((sa.automatedChecks / sa.totalChecks) * 100) : 0,
      sources: sa.sources,
      recommendedUpgradePath: guidance.path,
      recommendedRoute: guidance.route,
    };
  });

  const topManualChecks: FleetCoverageCheckGap[] = [...checkAgg.values()]
    .filter((c) => c.manualTenants > 0)
    .sort((a, b) => {
      if (b.manualTenants !== a.manualTenants) return b.manualTenants - a.manualTenants;
      if (b.unansweredTenants !== a.unansweredTenants) return b.unansweredTenants - a.unansweredTenants;
      return a.checkId.localeCompare(b.checkId);
    })
    .slice(0, 60)
    .map((c) => ({
      checkId: c.checkId,
      name: c.name,
      surface: c.surface,
      severity: c.severity,
      collector: c.collector,
      applicableTenants: c.applicableTenants,
      automatedTenants: c.automatedTenants,
      manualTenants: c.manualTenants,
      unansweredTenants: c.unansweredTenants,
      manualTenantNames: c.manualTenantNames,
      activeSources: [...c.activeSources].sort(),
    }));

  return {
    frameworkId: input.catalog.meta.frameworkId,
    frameworkLabel: input.catalog.meta.label,
    availableFrameworks: input.allCatalogs.map((c) => ({
      frameworkId: c.meta.frameworkId,
      label: c.meta.label,
      version: c.meta.version,
    })),
    generatedAt,
    summary: {
      totalTenants: tenantRows.length,
      totalApplicableChecks,
      automatedChecks: totalAutomatedChecks,
      manualChecks: totalManualChecks,
      unansweredManualChecks: totalUnansweredManual,
      overallAutomationPercent:
        totalApplicableChecks > 0 ? Math.round((totalAutomatedChecks / totalApplicableChecks) * 100) : 0,
      clientsWithLinuxServers,
      linuxServerAutomationPercent:
        linuxTotalChecks > 0 ? Math.round((linuxAutomatedChecks / linuxTotalChecks) * 100) : 0,
      sourceCounts: globalSources,
    },
    surfaces,
    tenants: tenantRows,
    topManualChecks,
  };
}

export type { CisFindingInput };
