// Posture-Fact -> EPIC-042 ControlFinding rollup bridge (Phases 6/7/8).
//
// Translates DeviceFact rows (from NinjaOne, ConnectWise Automate, Auvik,
// First-Party Portal Agent, or Manual attestations) into aggregated per-checkId
// automated findings so Phase 4A manual controls (WIN-*, MAC-*, SVR-*, LNX-*,
// HYP-*, NET-*, WIFI-*) seamlessly upgrade from `manual` -> `automated`!
//
// Per EPIC-045 §11.7 and EPIC-047 §9, facts older than the freshness threshold
// yield `Review` rather than `Pass`.
import type { ControlFindingSource } from "@m365-assess/contracts/frameworks";
import type {
  DeviceFactKind,
  DeviceFactRecord,
  DeviceKind,
  DevicePlatform,
  DeviceSourceKind,
  FleetDeviceView,
} from "@m365-assess/contracts/fleet-devices";

export const DEFAULT_FACT_FRESHNESS_DAYS = 14;

/**
 * Largest clock skew tolerated between a fact's `observedAt` and server time (T-0996).
 * Ingestion clamps later timestamps to server time; rollup treats any fact still dated
 * beyond it (or unparseable) as stale, so a forged far-future result cannot pin a Pass.
 */
export const MAX_FACT_CLOCK_SKEW_MS = 5 * 60 * 1000;

/** Returns `observedAt` as a canonical ISO string, never later than `nowIso` + skew. */
export function clampObservedAt(observedAt: string | null | undefined, nowIso: string): string {
  const nowMs = Date.parse(nowIso);
  if (!observedAt) return nowIso;
  const obsMs = Date.parse(observedAt);
  if (!Number.isFinite(obsMs) || !Number.isFinite(nowMs)) return nowIso;
  if (obsMs > nowMs + MAX_FACT_CLOCK_SKEW_MS) return nowIso;
  return new Date(obsMs).toISOString();
}

export interface DeviceAutomatedFinding {
  readonly checkId: string;
  readonly status: "Pass" | "Fail" | "Warning" | "Review";
  readonly source: ControlFindingSource;
  readonly collector: string;
  readonly setting: string;
  readonly currentValue: string;
  readonly recommendedValue: string;
  readonly collectedAt: string;
  readonly deviceCount: number;
  readonly passingDevices: number;
  readonly failingDevices: number;
  readonly staleDevices: number;
  readonly sampleFailures: readonly string[];
}

/** Resolves a default manual-controls.json checkId when a fact omits an explicit checkId. */
export function resolveDefaultCheckId(
  factKind: DeviceFactKind,
  kind: DeviceKind,
  platform: DevicePlatform,
): string | null {
  if (kind === "server" && platform === "linux") {
    switch (factKind) {
      case "ssh-hardening":
        return "LNX-SSH-001";
      case "os-patch":
        return "LNX-PATCH-001";
      case "firewall":
        return "LNX-FW-001";
      default:
        return null;
    }
  }
  if (kind === "server" && platform === "windows") {
    switch (factKind) {
      case "os-patch":
        return "SVR-PATCH-001";
      case "firewall":
        return "SVR-HARDEN-001";
      case "config-backup":
        return "SVR-BACKUP-001";
      default:
        return null;
    }
  }
  if (kind === "hypervisor") {
    switch (factKind) {
      case "hypervisor-patching":
      case "os-patch":
      case "firmware":
        return "HYP-PATCH-001";
      case "config-backup":
        return "HYP-BACKUP-001";
      default:
        return null;
    }
  }
  if (kind === "wireless") {
    switch (factKind) {
      case "wireless-encryption":
        return "WIFI-CORP-001";
      default:
        return null;
    }
  }
  if (kind === "network") {
    switch (factKind) {
      case "firmware":
      case "support-status":
        return "NET-FW-PATCH-001";
      case "management-exposure":
        return "NET-WANMGMT-001";
      case "config-backup":
        return "NET-SYSLOG-001";
      default:
        return null;
    }
  }
  if (platform === "macos") {
    return "MAC-BASE-001";
  }
  // Default: Windows workstation checks
  switch (factKind) {
    case "disk-encryption":
      return "WIN-DISK-001";
    case "local-admins":
      return "WIN-ADMIN-001";
    case "av-edr":
      return "WIN-EDR-001";
    case "os-patch":
      return "WIN-PATCH-001";
    case "firewall":
      return "WIN-FIREWALL-001";
    default:
      return null;
  }
}

function mapSourceToControlSource(source: DeviceSourceKind): ControlFindingSource {
  switch (source) {
    case "ninjaone":
    case "automate":
      return "rmm";
    case "auvik":
    case "network-collector":
      return "network";
    case "agent":
      return "agent";
    case "intune":
    case "entra":
      return "intune";
    case "manual":
      return "manual";
  }
}

function collectorLabel(source: ControlFindingSource): string {
  switch (source) {
    case "rmm":
      return "RMM";
    case "agent":
      return "PortalAgent";
    case "network":
      return "Network";
    case "intune":
      return "Intune";
    default:
      return "DevicePosture";
  }
}

function isFactStale(fact: DeviceFactRecord, nowIso: string, maxAgeDays: number): boolean {
  if (fact.expiresAt && fact.expiresAt <= nowIso) return true;
  const obsMs = Date.parse(fact.observedAt);
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(nowMs)) return false;
  // T-0996: unparseable or future-dated facts never count as fresh evidence.
  if (!Number.isFinite(obsMs) || obsMs > nowMs + MAX_FACT_CLOCK_SKEW_MS) return true;
  return nowMs - obsMs > maxAgeDays * 24 * 60 * 60 * 1000;
}

interface DeviceFactObservation {
  readonly deviceId: string;
  readonly hostname: string;
  readonly fact: DeviceFactRecord;
  readonly stale: boolean;
}

/**
 * Aggregates the newest fact per (device, checkId) across the tenant's fleet into
 * one DeviceAutomatedFinding per checkId for consumption by buildFrameworkWorksheet().
 */
export function buildDeviceFactFindings(
  devices: readonly FleetDeviceView[],
  nowIso: string = new Date().toISOString(),
  freshnessDays: number = DEFAULT_FACT_FRESHNESS_DAYS,
): readonly DeviceAutomatedFinding[] {
  // Keep newest fact per (checkId, deviceId)
  const byCheck = new Map<string, Map<string, DeviceFactObservation>>();

  for (const device of devices) {
    for (const fact of device.facts) {
      const checkId =
        fact.checkId?.trim().toUpperCase() ||
        resolveDefaultCheckId(fact.factKind, device.kind, device.platform);
      if (!checkId) continue;

      let deviceMap = byCheck.get(checkId);
      if (!deviceMap) {
        deviceMap = new Map();
        byCheck.set(checkId, deviceMap);
      }

      const existing = deviceMap.get(device.id);
      if (!existing || fact.observedAt > existing.fact.observedAt) {
        deviceMap.set(device.id, {
          deviceId: device.id,
          hostname: device.hostname,
          fact,
          stale: isFactStale(fact, nowIso, freshnessDays),
        });
      }
    }
  }

  const results: DeviceAutomatedFinding[] = [];
  for (const [checkId, deviceMap] of byCheck.entries()) {
    const observations = [...deviceMap.values()];
    if (observations.length === 0) continue;

    let passing = 0;
    let failing = 0;
    let warning = 0;
    let review = 0;
    let staleCount = 0;
    let newestObserved = observations[0]!.fact.observedAt;
    let primarySource: ControlFindingSource = mapSourceToControlSource(observations[0]!.fact.source);
    let recommendedValue = observations[0]!.fact.recommendedValue ?? "All in-scope devices compliant";
    const sampleFailures: string[] = [];

    for (const obs of observations) {
      if (obs.fact.observedAt > newestObserved) {
        newestObserved = obs.fact.observedAt;
        primarySource = mapSourceToControlSource(obs.fact.source);
      }
      if (obs.fact.recommendedValue) recommendedValue = obs.fact.recommendedValue;

      if (obs.stale) {
        staleCount++;
        review++;
        continue;
      }

      switch (obs.fact.status) {
        case "pass":
          passing++;
          break;
        case "fail":
          failing++;
          if (sampleFailures.length < 5) {
            sampleFailures.push(`${obs.hostname}: ${obs.fact.summary}`);
          }
          break;
        case "warning":
          warning++;
          if (sampleFailures.length < 5) {
            sampleFailures.push(`${obs.hostname}: ${obs.fact.summary}`);
          }
          break;
        default:
          review++;
          break;
      }
    }

    let status: "Pass" | "Fail" | "Warning" | "Review";
    if (failing > 0) status = "Fail";
    else if (warning > 0) status = "Warning";
    else if (review > 0 || staleCount > 0) status = "Review";
    else status = "Pass";

    const total = observations.length;
    const summaryParts = [`${passing}/${total} device(s) passing`];
    if (failing > 0) summaryParts.push(`${failing} failing`);
    if (warning > 0) summaryParts.push(`${warning} warning`);
    if (staleCount > 0) summaryParts.push(`${staleCount} stale (> ${freshnessDays}d)`);
    if (sampleFailures.length > 0) summaryParts.push(`(${sampleFailures.slice(0, 2).join("; ")})`);

    results.push({
      checkId,
      status,
      source: primarySource,
      collector: collectorLabel(primarySource),
      setting: `Fleet Posture (${checkId})`,
      currentValue: summaryParts.join(", "),
      recommendedValue,
      collectedAt: newestObserved,
      deviceCount: total,
      passingDevices: passing,
      failingDevices: failing + warning,
      staleDevices: staleCount,
      sampleFailures,
    });
  }

  return results.sort((a, b) => a.checkId.localeCompare(b.checkId));
}
