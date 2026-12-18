// Network, Wireless & Hypervisor Posture evaluator and EPIC-042 rollup bridge (EPIC-047).
//
// Evaluates firmware currency & end-of-support against operator-maintained references
// (stale reference > 90d -> review, never pass), surfaces cross-source fact disagreements
// with both values and timestamps, checks config-backup freshness (> 30d -> stale), and
// emits DeviceAutomatedFinding entries for NET-FW-PATCH-001, NET-WANMGMT-001, and HYP-PATCH-001.
import type { FleetDeviceView } from "@m365-assess/contracts/fleet-devices";
import type {
  ExposureFindingRecord,
  FirmwareReferenceRecord,
  FirmwareStatus,
  NetworkDevicePostureView,
  NetworkPostureInventoryView,
  SourceFactDisagreement,
} from "@m365-assess/contracts/network-posture";
import type { DeviceAutomatedFinding } from "../fleet-devices/rollup-bridge.js";

export const FIRMWARE_REFERENCE_MAX_AGE_DAYS = 90;
export const CONFIG_BACKUP_MAX_AGE_DAYS = 30;

const NETWORK_INFRA_KINDS = new Set(["network", "wireless", "hypervisor"]);

function ageDays(iso: string | null | undefined, nowIso: string): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  const now = Date.parse(nowIso);
  if (!Number.isFinite(t) || !Number.isFinite(now)) return null;
  return (now - t) / (24 * 60 * 60 * 1000);
}

/** Natural-ish version comparison for dot/dash separated firmware strings (e.g. 7.1.3-7015 vs 7.0.1-5050). */
export function compareFirmwareVersions(current: string, latest: string): number {
  const partsA = current.trim().split(/[^0-9A-Za-z]+/).filter(Boolean);
  const partsB = latest.trim().split(/[^0-9A-Za-z]+/).filter(Boolean);
  const maxLen = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < maxLen; i++) {
    const a = partsA[i] ?? "0";
    const b = partsB[i] ?? "0";
    const na = Number(a);
    const nb = Number(b);
    if (Number.isFinite(na) && Number.isFinite(nb)) {
      if (na !== nb) return na < nb ? -1 : 1;
    } else if (a !== b) {
      return a.localeCompare(b);
    }
  }
  return 0;
}

function matchFirmwareReference(
  device: FleetDeviceView,
  refs: readonly FirmwareReferenceRecord[],
): FirmwareReferenceRecord | null {
  const vendor = (device.vendor ?? device.platform ?? "").trim().toLowerCase();
  const model = (device.model ?? "").trim().toLowerCase();
  if (!vendor || !model) return null;
  return (
    refs.find(
      (r) => r.vendor.trim().toLowerCase() === vendor && r.model.trim().toLowerCase() === model,
    ) ?? null
  );
}

function detectDisagreements(device: FleetDeviceView): SourceFactDisagreement[] {
  // Group newest fact per (factKind, checkId, source)
  const grouped = new Map<
    string,
    Map<
      string,
      {
        source: FleetDeviceView["facts"][number]["source"];
        status: string;
        summary: string;
        observedAt: string;
      }
    >
  >();

  for (const fact of device.facts) {
    const key = `${fact.factKind}|${fact.checkId ?? ""}`;
    let perSource = grouped.get(key);
    if (!perSource) {
      perSource = new Map();
      grouped.set(key, perSource);
    }
    const existing = perSource.get(fact.source);
    if (!existing || fact.observedAt > existing.observedAt) {
      perSource.set(fact.source, {
        source: fact.source,
        status: fact.status,
        summary: fact.summary,
        observedAt: fact.observedAt,
      });
    }
  }

  const disagreements: SourceFactDisagreement[] = [];
  for (const [key, perSource] of grouped.entries()) {
    if (perSource.size < 2) continue;
    const values = [...perSource.values()];
    const distinctStatuses = new Set(values.map((v) => v.status));
    if (distinctStatuses.size > 1) {
      const [factKind, rawCheckId] = key.split("|");
      disagreements.push({
        factKind: factKind ?? "custom",
        checkId: rawCheckId || null,
        values: values.sort((a, b) => b.observedAt.localeCompare(a.observedAt)),
      });
    }
  }
  return disagreements;
}

function evaluateDeviceFirmware(
  device: FleetDeviceView,
  ref: FirmwareReferenceRecord | null,
  nowIso: string,
): { status: FirmwareStatus; note: string } {
  const version = device.osVersion?.trim() || null;
  if (!ref) {
    return {
      status: "unverified",
      note: version
        ? `Running ${version} (no firmware reference matched for ${device.vendor ?? device.platform} ${device.model ?? "unknown model"})`
        : "Firmware version and reference not yet recorded",
    };
  }

  const refAge = ageDays(ref.verifiedAt, nowIso);
  if (refAge !== null && refAge > FIRMWARE_REFERENCE_MAX_AGE_DAYS) {
    return {
      status: "unverified",
      note: `Firmware reference for ${ref.vendor} ${ref.model} is stale (${Math.floor(refAge)}d old; re-verify reference)`,
    };
  }

  if (ref.endOfSupportAt && ref.endOfSupportAt <= nowIso.slice(0, 10)) {
    return {
      status: "end-of-support",
      note: `${ref.vendor} ${ref.model} reached End-of-Support on ${ref.endOfSupportAt}`,
    };
  }

  if (!version) {
    return {
      status: "unverified",
      note: `Latest reference is ${ref.latestVersion}, but device firmware version is unknown`,
    };
  }

  const cmp = compareFirmwareVersions(version, ref.latestVersion);
  if (cmp < 0) {
    return {
      status: "outdated",
      note: `Running ${version}; latest approved is ${ref.latestVersion}`,
    };
  }

  return {
    status: "current",
    note: `Current (${version} >= ${ref.latestVersion})`,
  };
}

function evaluateConfigBackup(
  device: FleetDeviceView,
  nowIso: string,
): { status: "fresh" | "stale" | "unknown"; lastAt: string | null } {
  const backupFacts = device.facts
    .filter((f) => f.factKind === "config-backup")
    .sort((a, b) => b.observedAt.localeCompare(a.observedAt));
  const newest = backupFacts[0];
  if (!newest) return { status: "unknown", lastAt: null };
  const age = ageDays(newest.observedAt, nowIso);
  if (newest.status === "fail" || (age !== null && age > CONFIG_BACKUP_MAX_AGE_DAYS)) {
    return { status: "stale", lastAt: newest.observedAt };
  }
  // Only a backup the source positively reported as good is fresh (T-1003): a
  // review/unknown fact means the backup could not be verified.
  if (newest.status !== "pass") return { status: "unknown", lastAt: newest.observedAt };
  return { status: "fresh", lastAt: newest.observedAt };
}

export function evaluateNetworkPosture(input: {
  readonly tenantId: string;
  readonly devices: readonly FleetDeviceView[];
  readonly firmwareReferences: readonly FirmwareReferenceRecord[];
  readonly exposures: readonly ExposureFindingRecord[];
  readonly now?: string;
}): NetworkPostureInventoryView {
  const nowIso = input.now ?? new Date().toISOString();
  const infraDevices = input.devices.filter((d) => NETWORK_INFRA_KINDS.has(d.kind));

  let currentFirmware = 0;
  let outdatedFirmware = 0;
  let endOfSupport = 0;
  let unverifiedFirmware = 0;
  let staleConfigBackups = 0;
  let disagreementDevices = 0;

  const items: NetworkDevicePostureView[] = infraDevices.map((device) => {
    const matchedReference = matchFirmwareReference(device, input.firmwareReferences);
    const fw = evaluateDeviceFirmware(device, matchedReference, nowIso);
    if (fw.status === "current") currentFirmware++;
    else if (fw.status === "outdated") outdatedFirmware++;
    else if (fw.status === "end-of-support") endOfSupport++;
    else unverifiedFirmware++;

    const backup = evaluateConfigBackup(device, nowIso);
    if (backup.status === "stale") staleConfigBackups++;

    const sourceDisagreements = detectDisagreements(device);
    if (sourceDisagreements.length > 0) disagreementDevices++;

    return {
      device,
      firmwareStatus: fw.status,
      firmwareNote: fw.note,
      matchedReference,
      configBackupStatus: backup.status,
      configBackupLastAt: backup.lastAt,
      sourceDisagreements,
    };
  });

  const unacceptedExposures = input.exposures.filter((e) => e.state === "open" && !e.accepted).length;

  return {
    tenantId: input.tenantId,
    generatedAt: nowIso,
    summary: {
      totalDevices: items.length,
      currentFirmware,
      outdatedFirmware,
      endOfSupport,
      unverifiedFirmware,
      staleConfigBackups,
      disagreementDevices,
      unacceptedExposures,
    },
    items,
  };
}

/**
 * Translates evaluated network/hypervisor firmware posture & external exposure findings
 * into DeviceAutomatedFinding rows so EPIC-042 frameworks update automatically.
 */
export function buildNetworkPostureFindings(
  inventory: NetworkPostureInventoryView,
  exposures: readonly ExposureFindingRecord[],
): readonly DeviceAutomatedFinding[] {
  const findings: DeviceAutomatedFinding[] = [];

  // 1. Network / wireless firmware currency & EoS -> NET-FW-PATCH-001
  const netDevices = inventory.items.filter((i) => i.device.kind === "network" || i.device.kind === "wireless");
  if (netDevices.length > 0) {
    const failing = netDevices.filter(
      (i) => i.firmwareStatus === "outdated" || i.firmwareStatus === "end-of-support",
    );
    const unverified = netDevices.filter((i) => i.firmwareStatus === "unverified");
    const passing = netDevices.filter((i) => i.firmwareStatus === "current");

    let status: DeviceAutomatedFinding["status"] = "Pass";
    if (failing.length > 0) status = "Fail";
    else if (unverified.length > 0) status = "Review";

    findings.push({
      checkId: "NET-FW-PATCH-001",
      status,
      source: "network",
      collector: "NetworkPosture",
      setting: "Network Device Firmware Currency & Support Status",
      currentValue: `${passing.length}/${netDevices.length} current, ${failing.length} outdated/EoS, ${unverified.length} unverified`,
      recommendedValue: "All network/wireless devices running supported, current firmware",
      collectedAt: inventory.generatedAt,
      deviceCount: netDevices.length,
      passingDevices: passing.length,
      failingDevices: failing.length,
      staleDevices: unverified.length,
      sampleFailures: failing.slice(0, 5).map((i) => `${i.device.hostname}: ${i.firmwareNote}`),
    });
  }

  // 2. Hypervisor patching -> HYP-PATCH-001
  const hypDevices = inventory.items.filter((i) => i.device.kind === "hypervisor");
  if (hypDevices.length > 0) {
    const failing = hypDevices.filter(
      (i) => i.firmwareStatus === "outdated" || i.firmwareStatus === "end-of-support",
    );
    const unverified = hypDevices.filter((i) => i.firmwareStatus === "unverified");
    const passing = hypDevices.filter((i) => i.firmwareStatus === "current");

    let status: DeviceAutomatedFinding["status"] = "Pass";
    if (failing.length > 0) status = "Fail";
    else if (unverified.length > 0) status = "Review";

    findings.push({
      checkId: "HYP-PATCH-001",
      status,
      source: "network",
      collector: "HypervisorPosture",
      setting: "Hypervisor Patch Currency & Support Status",
      currentValue: `${passing.length}/${hypDevices.length} current, ${failing.length} outdated/EoS, ${unverified.length} unverified`,
      recommendedValue: "All VMware ESXi / Hyper-V hosts running supported, patched builds",
      collectedAt: inventory.generatedAt,
      deviceCount: hypDevices.length,
      passingDevices: passing.length,
      failingDevices: failing.length,
      staleDevices: unverified.length,
      sampleFailures: failing.slice(0, 5).map((i) => `${i.device.hostname}: ${i.firmwareNote}`),
    });
  }

  // 3. External WAN management exposure -> NET-WANMGMT-001
  if (exposures.length > 0) {
    const openUnaccepted = exposures.filter((e) => e.state === "open" && !e.accepted);
    findings.push({
      checkId: "NET-WANMGMT-001",
      status: openUnaccepted.length > 0 ? "Fail" : "Pass",
      source: "network",
      collector: "ExternalExposure",
      setting: "External Management Exposure Check",
      currentValue:
        openUnaccepted.length > 0
          ? `${openUnaccepted.length} unaccepted open port(s): ${openUnaccepted.slice(0, 3).map((e) => `${e.address}:${e.port} (${e.service})`).join(", ")}`
          : "No unaccepted open external ports on confirmed public addresses",
      recommendedValue: "Zero unaccepted WAN management interfaces exposed to the internet",
      collectedAt: inventory.generatedAt,
      deviceCount: new Set(exposures.map((e) => e.address)).size,
      passingDevices: openUnaccepted.length === 0 ? 1 : 0,
      failingDevices: openUnaccepted.length,
      staleDevices: 0,
      sampleFailures: openUnaccepted.slice(0, 5).map((e) => `${e.address}:${e.port} (${e.service})`),
    });
  }

  return findings;
}
