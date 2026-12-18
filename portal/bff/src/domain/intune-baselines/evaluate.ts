// Phase 6: Intune CIS & STIG Baseline Package Normalizer, Drift Evaluator & EPIC-042 Rollup Bridge (EPIC-044).
//
// Compatible with Claude Track D's `Import-IntuneBaselinePackage.ps1` and
// `Compare-IntuneBaselineDrift.ps1` output schemas (`schemaVersion: "1.0.0"`).
// Zero copyrighted CIS/STIG content is stored in this module.
import { createHash } from "node:crypto";
import {
  INTUNE_BASELINE_SOURCE_KINDS,
  type ImportIntuneBaselinePackageInput,
  type IntuneBaselineControlFinding,
  type IntuneBaselineDeviceSettingState,
  type IntuneBaselineDriftFinding,
  type IntuneBaselineDriftPolicySummary,
  type IntuneBaselineDriftRunRecord,
  type IntuneBaselineDriftStatus,
  type IntuneBaselineDriftSummary,
  type IntuneBaselineExceptionRecord,
  type IntuneBaselinePackageDetail,
  type IntuneBaselineSourceKind,
  type NormalizedIntuneBaselinePolicy,
  type NormalizedIntuneBaselineSetting,
} from "@m365-assess/contracts/intune-baselines";
import type { DeviceAutomatedFinding } from "../fleet-devices/rollup-bridge.js";

export function isBaselineSourceKind(value: unknown): value is IntuneBaselineSourceKind {
  return typeof value === "string" && (INTUNE_BASELINE_SOURCE_KINDS as readonly string[]).includes(value);
}

/** Heuristic mapping from Intune setting keys / paths to EPIC-042 WIN-* check IDs when no explicit checkIdMap is supplied. */
export function inferWindowsCheckId(
  settingKey: string | null | undefined,
  path?: string | null,
  policyName?: string | null,
): string | null {
  const haystack = `${settingKey ?? ""} ${path ?? ""} ${policyName ?? ""}`.toLowerCase();
  if (haystack.includes("bitlocker") || haystack.includes("deviceencryption") || haystack.includes("fixeddriveencryption")) {
    return "WIN-DISK-001";
  }
  if (haystack.includes("firewall")) {
    return "WIN-FIREWALL-001";
  }
  if (haystack.includes("defender") || haystack.includes("antivirus") || haystack.includes("realtime") || haystack.includes("edr")) {
    return "WIN-EDR-001";
  }
  if (haystack.includes("windowsupdate") || haystack.includes("update_") || haystack.includes("patch") || haystack.includes("qualityupdate")) {
    return "WIN-PATCH-001";
  }
  if (haystack.includes("localusersandgroups") || haystack.includes("administrators") || haystack.includes("localadmin") || haystack.includes("laps")) {
    return "WIN-ADMIN-001";
  }
  if (haystack.includes("devicelock") || haystack.includes("inactivity") || haystack.includes("screensaver") || haystack.includes("screenlock")) {
    return "WIN-LOCK-001";
  }
  return null;
}

function slugifyPolicyKey(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return base || "policy";
}

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function stripTenantFields(obj: Record<string, unknown>): Record<string, unknown> {
  const forbidden = new Set([
    "id",
    "createdDateTime",
    "lastModifiedDateTime",
    "assignments",
    "roleScopeTagIds",
    "version",
    "@odata.context",
  ]);
  const cleaned: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (forbidden.has(key)) continue;
    cleaned[key] = val;
  }
  return cleaned;
}

export interface NormalizedPackageForStore {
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
  readonly importedAt: string;
}

/**
 * Validates and normalizes an operator-supplied baseline package JSON payload
 * (matching Track D `Import-IntuneBaselinePackage.ps1` output).
 */
export function normalizeBaselinePackageInput(
  input: ImportIntuneBaselinePackageInput,
  nowIso: string = new Date().toISOString(),
): { ok: true; value: NormalizedPackageForStore } | { ok: false; field: string; message: string } {
  const schemaVersion = (input.schemaVersion ?? "1.0.0").trim();
  if (!schemaVersion.startsWith("1.")) {
    return { ok: false, field: "schemaVersion", message: `unsupported baseline schemaVersion '${schemaVersion}' (expected 1.x)` };
  }
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > 200) {
    return { ok: false, field: "name", message: "name is required (1-200 characters)" };
  }
  if (!isBaselineSourceKind(input.sourceKind)) {
    return {
      ok: false,
      field: "sourceKind",
      message: `sourceKind must be one of: ${INTUNE_BASELINE_SOURCE_KINDS.join(", ")}`,
    };
  }
  const benchmarkVersion = typeof input.benchmarkVersion === "string" ? input.benchmarkVersion.trim() : "";
  if (!benchmarkVersion || benchmarkVersion.length > 80) {
    return { ok: false, field: "benchmarkVersion", message: "benchmarkVersion is required (1-80 characters)" };
  }
  if (!Array.isArray(input.policies) || input.policies.length === 0) {
    return { ok: false, field: "policies", message: "policies must be a non-empty array of normalized policies" };
  }
  if (input.policies.length > 500) {
    return { ok: false, field: "policies", message: "package exceeds maximum of 500 policies" };
  }

  const usedKeys = new Set<string>();
  const normalizedPolicies: NormalizedIntuneBaselinePolicy[] = [];

  for (let i = 0; i < input.policies.length; i++) {
    const rawPolicy = input.policies[i];
    if (!rawPolicy || typeof rawPolicy !== "object" || typeof rawPolicy.name !== "string" || !rawPolicy.name.trim()) {
      return { ok: false, field: `policies[${i}].name`, message: `policy at index ${i} must have a non-empty name` };
    }
    const baseKey =
      typeof rawPolicy.policyKey === "string" && rawPolicy.policyKey.trim()
        ? rawPolicy.policyKey.trim()
        : slugifyPolicyKey(rawPolicy.name);
    let policyKey = baseKey;
    let suffix = 2;
    while (usedKeys.has(policyKey)) {
      policyKey = `${baseKey}-${suffix++}`;
    }
    usedKeys.add(policyKey);

    const rawSettings = Array.isArray(rawPolicy.settings) ? rawPolicy.settings : [];
    const settings: NormalizedIntuneBaselineSetting[] = [];
    for (const s of rawSettings) {
      if (!s || typeof s !== "object" || typeof s.settingKey !== "string" || !s.settingKey.trim()) continue;
      const explicitCheckId =
        typeof s.checkId === "string" && s.checkId.trim()
          ? s.checkId.trim().toUpperCase()
          : rawPolicy.checkIdMap?.[s.settingKey] ??
            (s.settingDefinitionId ? rawPolicy.checkIdMap?.[s.settingDefinitionId] : undefined) ??
            inferWindowsCheckId(s.settingKey, s.path, rawPolicy.name);
      settings.push({
        settingKey: s.settingKey.trim().toLowerCase(),
        settingDefinitionId: s.settingDefinitionId ?? null,
        path: s.path ?? null,
        valueType: s.valueType ?? null,
        value: s.value,
        checkId: explicitCheckId ?? null,
      });
    }

    const cleanedPolicyJson =
      rawPolicy.policyJson && typeof rawPolicy.policyJson === "object"
        ? stripTenantFields(rawPolicy.policyJson)
        : {};
    const contentHash =
      typeof rawPolicy.contentHash === "string" && rawPolicy.contentHash.trim()
        ? rawPolicy.contentHash.trim()
        : sha256Hex(JSON.stringify({ name: rawPolicy.name.trim(), settings }));

    normalizedPolicies.push({
      policyKey,
      name: rawPolicy.name.trim(),
      description: typeof rawPolicy.description === "string" ? rawPolicy.description.trim() : "",
      platform: typeof rawPolicy.platform === "string" && rawPolicy.platform.trim() ? rawPolicy.platform.trim() : input.platform ?? "windows10",
      policyType: typeof rawPolicy.policyType === "string" && rawPolicy.policyType.trim() ? rawPolicy.policyType.trim() : "settingsCatalog",
      format: typeof rawPolicy.format === "string" && rawPolicy.format.trim() ? rawPolicy.format.trim() : "settingsCatalog",
      technologies: typeof rawPolicy.technologies === "string" && rawPolicy.technologies.trim() ? rawPolicy.technologies.trim() : "mdm",
      policyJson: cleanedPolicyJson,
      settings,
      settingCount: settings.length,
      contentHash,
      provenance: {
        sourceKind: input.sourceKind,
        benchmarkVersion,
        importedAt: input.importedAt ?? nowIso,
        ...(rawPolicy.provenance ?? {}),
      },
      checkIdMap: rawPolicy.checkIdMap ?? {},
    });
  }

  const sha256 =
    typeof input.sha256 === "string" && input.sha256.trim()
      ? input.sha256.trim().toLowerCase()
      : sha256Hex(normalizedPolicies.map((p) => p.contentHash).join("\n"));

  const firstPlatform = normalizedPolicies[0]?.platform ?? input.platform ?? "windows10";

  return {
    ok: true,
    value: {
      name,
      sourceKind: input.sourceKind,
      benchmarkVersion,
      platform: (input.platform ?? firstPlatform).trim() || "windows10",
      level: typeof input.level === "string" && input.level.trim() ? input.level.trim() : null,
      schemaVersion,
      sha256,
      sourceName: typeof input.sourceName === "string" && input.sourceName.trim() ? input.sourceName.trim() : null,
      warnings: Array.isArray(input.warnings) ? input.warnings.filter((w): w is string => typeof w === "string") : [],
      policies: normalizedPolicies,
      importedAt: input.importedAt ?? nowIso,
    },
  };
}

/** True when an exception names a device group (by id or, for older rows, only by name). */
export function isGroupScopedException(exc: Pick<IntuneBaselineExceptionRecord, "groupId" | "groupName">): boolean {
  return Boolean(exc.groupId?.trim() || exc.groupName?.trim());
}

/**
 * Finds the first active exception that waives a finding.
 *
 * Group scoping (T-1000 / PLAN-B-16): an exception that names a device group waives only
 * findings evaluated FOR that group, i.e. a per-device result whose `groupIds` contain the
 * exception's `groupId`. Tenant-wide policy drift has no group, so a group-scoped exception
 * never waives it. An exception that names a group only by `groupName` cannot be matched
 * to a device and therefore waives nothing.
 */
export function matchActiveException(
  finding: {
    packageId?: string | null;
    policyKey?: string | null;
    settingKey?: string | null;
    checkId?: string | null;
    groupIds?: readonly string[] | null;
  },
  activeExceptions: readonly IntuneBaselineExceptionRecord[],
): IntuneBaselineExceptionRecord | null {
  const findingGroups = new Set((finding.groupIds ?? []).map((g) => g.trim().toLowerCase()).filter(Boolean));
  for (const exc of activeExceptions) {
    if (isGroupScopedException(exc)) {
      const groupId = exc.groupId?.trim().toLowerCase();
      if (!groupId || !findingGroups.has(groupId)) continue;
    }
    if (exc.packageId && finding.packageId && exc.packageId !== finding.packageId) continue;
    const matchesPolicy = !exc.policyKey || (finding.policyKey && exc.policyKey.toLowerCase() === finding.policyKey.toLowerCase());
    const matchesSetting = !exc.settingKey || (finding.settingKey && exc.settingKey.toLowerCase() === finding.settingKey.toLowerCase());
    const matchesCheck = !exc.checkId || (finding.checkId && exc.checkId.toUpperCase() === finding.checkId.toUpperCase());
    // Must constrain at least one of policyKey / settingKey / checkId so a blank exception never waives everything
    if (!exc.policyKey && !exc.settingKey && !exc.checkId) continue;
    if (matchesPolicy && matchesSetting && matchesCheck) return exc;
  }
  return null;
}

function normalizeName(name: string): string {
  return name.replace(/\s+/g, " ").trim().toLowerCase();
}

function valuesEqual(expected: NormalizedIntuneBaselineSetting, observed: NormalizedIntuneBaselineSetting): boolean {
  if (expected.valueType === "secret" || expected.valueType === "reference") return true;
  if (observed.valueType === "secret" || observed.valueType === "reference") return true;
  if (expected.valueType === "choice" && typeof expected.value === "string" && typeof observed.value === "string") {
    return expected.value.toLowerCase() === observed.value.toLowerCase();
  }
  return JSON.stringify(expected.value) === JSON.stringify(observed.value);
}

function displayValue(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") return String(val);
  return JSON.stringify(val);
}

export interface LiveIntunePolicyInput {
  readonly id?: string | null;
  readonly name?: string | null;
  readonly displayName?: string | null;
  readonly settings?: readonly NormalizedIntuneBaselineSetting[];
}

export interface EvaluatedDriftResult {
  readonly comparedAt: string;
  readonly matchBy: "Name" | "BestOverlap";
  readonly summary: IntuneBaselineDriftSummary;
  readonly policies: readonly IntuneBaselineDriftPolicySummary[];
  readonly findings: readonly IntuneBaselineDriftFinding[];
  readonly controlFindings: readonly IntuneBaselineControlFinding[];
}

/**
 * Evaluates a normalized baseline package against live Intune policies and applies
 * active non-expired exceptions. Produces findings + WIN-* controlFindings (`source: "intune"`).
 */
export function evaluateBaselineDrift(input: {
  readonly pkg: IntuneBaselinePackageDetail;
  readonly livePolicies: readonly LiveIntunePolicyInput[];
  readonly exceptions: readonly IntuneBaselineExceptionRecord[];
  readonly matchBy?: "Name" | "BestOverlap";
  readonly nowIso?: string;
}): EvaluatedDriftResult {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const matchBy = input.matchBy ?? "Name";
  const activeExceptions = input.exceptions.filter((e) => e.revokedAt === null && e.expiresAt > nowIso);

  const livePool = input.livePolicies.map((lp, idx) => {
    const name = (lp.name ?? lp.displayName ?? `LivePolicy[${idx}]`).trim();
    const map = new Map<string, NormalizedIntuneBaselineSetting>();
    for (const s of lp.settings ?? []) {
      if (s?.settingKey) map.set(s.settingKey.trim().toLowerCase(), s);
    }
    return {
      id: lp.id ?? null,
      name,
      normName: normalizeName(name),
      settings: map,
      matched: false,
    };
  });

  const policyRows: IntuneBaselineDriftPolicySummary[] = [];
  const findings: IntuneBaselineDriftFinding[] = [];
  const totals = { Aligned: 0, Drifted: 0, Missing: 0, Extra: 0, Waived: 0 };

  for (const bp of input.pkg.policies) {
    const targetNorm = normalizeName(bp.name);
    let matchedLive = livePool.find((lp) => !lp.matched && lp.normName === targetNorm) ?? null;
    let matchedBy: string | null = matchedLive ? "Name" : null;

    if (!matchedLive && matchBy === "BestOverlap" && bp.settings.length > 0) {
      let bestScore = 0;
      for (const lp of livePool) {
        if (lp.matched) continue;
        let overlap = 0;
        for (const s of bp.settings) {
          if (lp.settings.has(s.settingKey.toLowerCase())) overlap++;
        }
        const ratio = overlap / bp.settings.length;
        if (ratio >= 0.6 && ratio > bestScore) {
          bestScore = ratio;
          matchedLive = lp;
          matchedBy = "BestOverlap";
        }
      }
    }
    if (matchedLive) matchedLive.matched = true;

    const counts = { Aligned: 0, Drifted: 0, Missing: 0, Extra: 0, Waived: 0 };
    const baselineKeys = new Set<string>();

    for (const expected of bp.settings) {
      const key = expected.settingKey.toLowerCase();
      baselineKeys.add(key);
      const observed = matchedLive?.settings.get(key) ?? null;
      const checkId =
        expected.checkId ??
        bp.checkIdMap[key] ??
        inferWindowsCheckId(key, expected.path, bp.name);

      let driftStatus: IntuneBaselineDriftStatus;
      if (!observed) driftStatus = "Missing";
      else if (valuesEqual(expected, observed)) driftStatus = "Aligned";
      else driftStatus = "Drifted";

      let waivedExc: IntuneBaselineExceptionRecord | null = null;
      if (driftStatus === "Drifted" || driftStatus === "Missing") {
        waivedExc = matchActiveException(
          { packageId: input.pkg.id, policyKey: bp.policyKey, settingKey: key, checkId },
          activeExceptions,
        );
        if (waivedExc) driftStatus = "Waived";
      }

      counts[driftStatus]++;
      totals[driftStatus]++;

      findings.push({
        scope: "setting",
        driftStatus,
        policyKey: bp.policyKey,
        baselinePolicyName: bp.name,
        livePolicyId: matchedLive?.id ?? null,
        livePolicyName: matchedLive?.name ?? null,
        settingKey: key,
        settingDefinitionId: expected.settingDefinitionId ?? null,
        path: expected.path ?? key,
        kind: driftStatus === "Aligned" ? "unchanged" : driftStatus === "Missing" ? "removed" : "changed",
        left: expected.value,
        right: observed ? observed.value : null,
        checkId: checkId ?? null,
        status: driftStatus === "Aligned" || driftStatus === "Waived" ? "Pass" : "Fail",
        currentValue: observed ? displayValue(observed.value) : "Not deployed",
        recommendedValue: displayValue(expected.value),
        waivedByExceptionId: waivedExc?.id ?? null,
        waivedReason: waivedExc?.reason ?? null,
      });
    }

    if (matchedLive) {
      for (const [key, obs] of matchedLive.settings.entries()) {
        if (baselineKeys.has(key)) continue;
        counts.Extra++;
        totals.Extra++;
        findings.push({
          scope: "setting",
          driftStatus: "Extra",
          policyKey: bp.policyKey,
          baselinePolicyName: bp.name,
          livePolicyId: matchedLive.id,
          livePolicyName: matchedLive.name,
          settingKey: key,
          settingDefinitionId: obs.settingDefinitionId ?? null,
          path: obs.path ?? key,
          kind: "added",
          left: null,
          right: obs.value,
          checkId: null,
          status: "Info",
          currentValue: displayValue(obs.value),
          recommendedValue: null,
        });
      }
    }

    const policyStatus: IntuneBaselineDriftPolicySummary["status"] = !matchedLive
      ? counts.Missing === 0 && counts.Waived > 0
        ? "Waived"
        : "Missing"
      : counts.Drifted + counts.Missing > 0
        ? "Drifted"
        : counts.Waived > 0 && counts.Aligned === 0
          ? "Waived"
          : "Aligned";

    policyRows.push({
      policyKey: bp.policyKey,
      baselinePolicyName: bp.name,
      policyType: bp.policyType,
      platform: bp.platform,
      livePolicyId: matchedLive?.id ?? null,
      livePolicyName: matchedLive?.name ?? null,
      matchedBy,
      status: policyStatus,
      aligned: counts.Aligned,
      drifted: counts.Drifted,
      missing: counts.Missing,
      extra: counts.Extra,
      waived: counts.Waived,
    });
  }

  const controlFindings = aggregateControlFindings(findings, nowIso);
  const policiesMissing = policyRows.filter((p) => p.status === "Missing").length;
  const unmatchedLive = livePool.filter((lp) => !lp.matched).length;

  return {
    comparedAt: nowIso,
    matchBy,
    summary: {
      aligned: totals.Aligned,
      drifted: totals.Drifted,
      missing: totals.Missing,
      extra: totals.Extra,
      waived: totals.Waived,
      policiesCompared: policyRows.length - policiesMissing,
      policiesMissing,
      livePoliciesUnmatched: unmatchedLive,
      identical: totals.Drifted === 0 && totals.Missing === 0 && totals.Extra === 0,
    },
    policies: policyRows,
    findings,
    controlFindings,
  };
}

/**
 * Applies active non-expired exceptions to an ingested Track D `Compare-IntuneBaselineDrift.ps1` report.
 */
export function applyExceptionsToTrackDDriftReport(input: {
  readonly packageId: string;
  readonly report: {
    readonly comparedAt?: string;
    readonly matchBy?: string;
    readonly policies?: readonly IntuneBaselineDriftPolicySummary[];
    readonly findings?: readonly IntuneBaselineDriftFinding[];
    readonly summary?: Partial<IntuneBaselineDriftSummary>;
  };
  readonly exceptions: readonly IntuneBaselineExceptionRecord[];
  readonly nowIso?: string;
}): EvaluatedDriftResult {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const comparedAt = input.report.comparedAt ?? nowIso;
  const matchBy = input.report.matchBy === "BestOverlap" ? "BestOverlap" : "Name";
  const activeExceptions = input.exceptions.filter((e) => e.revokedAt === null && e.expiresAt > nowIso);

  const totals = { Aligned: 0, Drifted: 0, Missing: 0, Extra: 0, Waived: 0 };
  const adjustedFindings: IntuneBaselineDriftFinding[] = (input.report.findings ?? []).map((f) => {
    const checkId = f.checkId?.trim().toUpperCase() || inferWindowsCheckId(f.settingKey, f.path, f.baselinePolicyName);
    let status = f.driftStatus;
    let waivedExc: IntuneBaselineExceptionRecord | null = null;
    if (status === "Drifted" || status === "Missing") {
      waivedExc = matchActiveException(
        { packageId: input.packageId, policyKey: f.policyKey, settingKey: f.settingKey, checkId },
        activeExceptions,
      );
      if (waivedExc) status = "Waived";
    }
    if (f.scope === "setting") {
      totals[status]++;
    }
    return {
      ...f,
      driftStatus: status,
      checkId: checkId ?? null,
      status: status === "Aligned" || status === "Waived" ? "Pass" : status === "Extra" ? "Info" : "Fail",
      waivedByExceptionId: waivedExc?.id ?? f.waivedByExceptionId ?? null,
      waivedReason: waivedExc?.reason ?? f.waivedReason ?? null,
    };
  });

  const controlFindings = aggregateControlFindings(adjustedFindings, comparedAt);
  const policies = input.report.policies ?? [];
  const policiesMissing = input.report.summary?.policiesMissing ?? policies.filter((p) => p.status === "Missing").length;

  return {
    comparedAt,
    matchBy,
    summary: {
      aligned: adjustedFindings.length > 0 ? totals.Aligned : (input.report.summary?.aligned ?? 0),
      drifted: adjustedFindings.length > 0 ? totals.Drifted : (input.report.summary?.drifted ?? 0),
      missing: adjustedFindings.length > 0 ? totals.Missing : (input.report.summary?.missing ?? 0),
      extra: adjustedFindings.length > 0 ? totals.Extra : (input.report.summary?.extra ?? 0),
      waived: totals.Waived,
      policiesCompared: input.report.summary?.policiesCompared ?? Math.max(0, policies.length - policiesMissing),
      policiesMissing,
      livePoliciesUnmatched: input.report.summary?.livePoliciesUnmatched ?? 0,
      identical: totals.Drifted === 0 && totals.Missing === 0 && totals.Extra === 0,
    },
    policies,
    findings: adjustedFindings,
    controlFindings,
  };
}

/**
 * Applies active exceptions to one device's per-setting results (T-1000 / PLAN-B-16).
 * `groupIds` are the device's group memberships; group-scoped exceptions waive a failing
 * setting only when the device is in the named group. Tenant-wide exceptions waive it on
 * every device. Returns the settings unchanged (same array) when nothing was waived.
 */
export function applyExceptionsToDeviceSettings(input: {
  readonly packageId: string;
  readonly groupIds?: readonly string[] | null;
  readonly settings: readonly IntuneBaselineDeviceSettingState[];
  readonly exceptions: readonly IntuneBaselineExceptionRecord[];
  readonly nowIso?: string;
}): { readonly settings: readonly IntuneBaselineDeviceSettingState[]; readonly waived: number } {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const active = input.exceptions.filter((e) => e.revokedAt === null && e.expiresAt > nowIso);
  if (active.length === 0) return { settings: input.settings, waived: 0 };
  let waived = 0;
  const settings = input.settings.map((s) => {
    if (s.status !== "fail") return s;
    const exc = matchActiveException(
      {
        packageId: input.packageId,
        policyKey: s.policyKey,
        settingKey: s.settingKey,
        checkId: s.checkId,
        groupIds: input.groupIds ?? [],
      },
      active,
    );
    if (!exc) return s;
    waived++;
    return { ...s, status: "waived" as const };
  });
  return waived > 0 ? { settings, waived } : { settings: input.settings, waived: 0 };
}

function aggregateControlFindings(
  findings: readonly IntuneBaselineDriftFinding[],
  collectedAt: string,
): IntuneBaselineControlFinding[] {
  const byCheck = new Map<
    string,
    { aligned: number; drifted: number; missing: number; waived: number; extra: number }
  >();

  for (const f of findings) {
    if (f.scope !== "setting" || !f.checkId) continue;
    const key = f.checkId.trim().toUpperCase();
    const bucket = byCheck.get(key) ?? { aligned: 0, drifted: 0, missing: 0, waived: 0, extra: 0 };
    if (f.driftStatus === "Aligned") bucket.aligned++;
    else if (f.driftStatus === "Drifted") bucket.drifted++;
    else if (f.driftStatus === "Missing") bucket.missing++;
    else if (f.driftStatus === "Waived") bucket.waived++;
    else if (f.driftStatus === "Extra") bucket.extra++;
    byCheck.set(key, bucket);
  }

  const results: IntuneBaselineControlFinding[] = [];
  for (const [checkId, counts] of byCheck.entries()) {
    const failing = counts.drifted + counts.missing;
    const status: IntuneBaselineControlFinding["status"] =
      failing > 0 ? "Fail" : counts.aligned + counts.waived > 0 ? "Pass" : "Info";
    results.push({
      checkId,
      status,
      setting: `Intune Baseline (${checkId})`,
      currentValue: `${counts.aligned} aligned, ${counts.drifted} drifted, ${counts.missing} missing, ${counts.waived} waived`,
      recommendedValue: "All baseline settings aligned (or covered by active time-bound exception)",
      source: "intune",
      collector: "IntuneBaseline",
      collectedAt,
      alignedCount: counts.aligned,
      driftedCount: counts.drifted,
      missingCount: counts.missing,
      waivedCount: counts.waived,
    });
  }
  return results.sort((a, b) => a.checkId.localeCompare(b.checkId));
}

/**
 * Translates latest recorded Intune baseline drift runs (re-evaluating active non-expired
 * exceptions at read time so expired waivers automatically resurface failures!) into
 * EPIC-042 `DeviceAutomatedFinding[]` with `source: "intune"`.
 */
export function buildIntuneBaselineRollupFindings(
  driftRuns: readonly IntuneBaselineDriftRunRecord[],
  exceptions: readonly IntuneBaselineExceptionRecord[],
  nowIso: string = new Date().toISOString(),
): readonly DeviceAutomatedFinding[] {
  // Take newest drift run per packageId
  const latestByPkg = new Map<string, IntuneBaselineDriftRunRecord>();
  for (const run of driftRuns) {
    const prev = latestByPkg.get(run.packageId);
    if (!prev || run.comparedAt > prev.comparedAt) {
      latestByPkg.set(run.packageId, run);
    }
  }

  const activeExceptions = exceptions.filter((e) => e.revokedAt === null && e.expiresAt > nowIso);
  const byCheck = new Map<
    string,
    {
      aligned: number;
      drifted: number;
      missing: number;
      waived: number;
      collectedAt: string;
      sampleFailures: string[];
    }
  >();

  for (const run of latestByPkg.values()) {
    // Re-evaluate findings against current active exceptions so expired exceptions stop waiving!
    const findingsToUse = run.findings;
    if (findingsToUse.length > 0) {
      for (const f of findingsToUse) {
        if (f.scope !== "setting") continue;
        const checkId = f.checkId?.trim().toUpperCase() || inferWindowsCheckId(f.settingKey, f.path, f.baselinePolicyName);
        if (!checkId) continue;

        let effectiveStatus = f.driftStatus;
        if (effectiveStatus === "Waived") {
          // Verify the waiver is still active and unexpired
          const stillActive = matchActiveException(
            { packageId: run.packageId, policyKey: f.policyKey, settingKey: f.settingKey, checkId },
            activeExceptions,
          );
          if (!stillActive) {
            effectiveStatus = f.right === null || f.right === undefined ? "Missing" : "Drifted";
          }
        } else if (effectiveStatus === "Drifted" || effectiveStatus === "Missing") {
          const exc = matchActiveException(
            { packageId: run.packageId, policyKey: f.policyKey, settingKey: f.settingKey, checkId },
            activeExceptions,
          );
          if (exc) effectiveStatus = "Waived";
        }

        const bucket = byCheck.get(checkId) ?? {
          aligned: 0,
          drifted: 0,
          missing: 0,
          waived: 0,
          collectedAt: run.comparedAt,
          sampleFailures: [],
        };
        if (run.comparedAt > bucket.collectedAt) bucket.collectedAt = run.comparedAt;
        if (effectiveStatus === "Aligned") bucket.aligned++;
        else if (effectiveStatus === "Drifted") {
          bucket.drifted++;
          if (bucket.sampleFailures.length < 5) {
            bucket.sampleFailures.push(`${f.baselinePolicyName ?? f.policyKey}: ${f.settingKey ?? "setting"} drifted`);
          }
        } else if (effectiveStatus === "Missing") {
          bucket.missing++;
          if (bucket.sampleFailures.length < 5) {
            bucket.sampleFailures.push(`${f.baselinePolicyName ?? f.policyKey}: ${f.settingKey ?? "setting"} missing`);
          }
        } else if (effectiveStatus === "Waived") {
          bucket.waived++;
        }
        byCheck.set(checkId, bucket);
      }
    } else {
      for (const cf of run.controlFindings) {
        const key = cf.checkId.trim().toUpperCase();
        const bucket = byCheck.get(key) ?? {
          aligned: 0,
          drifted: 0,
          missing: 0,
          waived: 0,
          collectedAt: cf.collectedAt || run.comparedAt,
          sampleFailures: [],
        };
        bucket.aligned += cf.alignedCount;
        bucket.drifted += cf.driftedCount;
        bucket.missing += cf.missingCount;
        bucket.waived += cf.waivedCount;
        byCheck.set(key, bucket);
      }
    }
  }

  const results: DeviceAutomatedFinding[] = [];
  for (const [checkId, b] of byCheck.entries()) {
    const failing = b.drifted + b.missing;
    const passing = b.aligned + b.waived;
    const total = passing + failing;
    if (total === 0) continue;
    const status: DeviceAutomatedFinding["status"] = failing > 0 ? "Fail" : "Pass";
    const summary = `${b.aligned} aligned, ${b.drifted} drifted, ${b.missing} missing, ${b.waived} waived`;
    results.push({
      checkId,
      status,
      source: "intune",
      collector: "IntuneBaseline",
      setting: `Intune Baseline (${checkId})`,
      currentValue: b.sampleFailures.length > 0 ? `${summary} (${b.sampleFailures.slice(0, 2).join("; ")})` : summary,
      recommendedValue: "All Intune CIS/STIG baseline settings aligned",
      collectedAt: b.collectedAt,
      deviceCount: total,
      passingDevices: passing,
      failingDevices: failing,
      staleDevices: 0,
      sampleFailures: b.sampleFailures,
    });
  }

  return results.sort((a, b) => a.checkId.localeCompare(b.checkId));
}
