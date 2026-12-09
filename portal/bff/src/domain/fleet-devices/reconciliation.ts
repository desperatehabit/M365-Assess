// Cross-source device reconciliation engine (EPIC-045 §3.3, §11.8; EPIC-047 §9).
//
// Evaluates every unified FleetDeviceView against the tenant's assigned endpoint
// and network sources so clients are judged ONLY against the tools they actually use
// (e.g., a NinjaOne-only client is never flagged for missing Automate).
import type {
  DeviceKind,
  DeviceReconciliationGap,
  DeviceReconciliationView,
  DeviceSourceKind,
  FleetDeviceView,
  TenantSourceAssignmentRecord,
} from "@m365-assess/contracts/fleet-devices";

export const DEFAULT_STALE_DEVICE_DAYS = 30;

const ENDPOINT_KINDS = new Set<DeviceKind>(["workstation", "server"]);
const NETWORK_KINDS = new Set<DeviceKind>(["network", "wireless"]);

function isStale(lastSeenAt: string | null, nowIso: string, staleDays: number): boolean {
  if (!lastSeenAt) return true;
  const seenMs = Date.parse(lastSeenAt);
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(seenMs) || !Number.isFinite(nowMs)) return false;
  return nowMs - seenMs > staleDays * 24 * 60 * 60 * 1000;
}

export function reconcileTenantDevices(input: {
  readonly tenantId: string;
  readonly devices: readonly FleetDeviceView[];
  readonly assignments: readonly TenantSourceAssignmentRecord[];
  readonly now?: string;
  readonly staleDays?: number;
}): DeviceReconciliationView {
  const nowIso = input.now ?? new Date().toISOString();
  const staleDays = input.staleDays ?? DEFAULT_STALE_DEVICE_DAYS;

  const activeEndpointSources = input.assignments
    .filter((a) => a.enabled && a.role === "endpoint")
    .map((a) => a.source);
  const activeNetworkSources = input.assignments
    .filter((a) => a.enabled && a.role === "network")
    .map((a) => a.source);

  const sourceCounts: Record<string, number> = {};
  const gaps: DeviceReconciliationGap[] = [];
  let multiSourceDevices = 0;
  let singleSourceDevices = 0;
  let staleDeviceCount = 0;

  for (const device of input.devices) {
    const present = Array.from(new Set(device.sources.map((s) => s.source))) as DeviceSourceKind[];
    for (const s of present) {
      sourceCounts[s] = (sourceCounts[s] ?? 0) + 1;
    }

    if (present.length >= 2) multiSourceDevices++;
    else singleSourceDevices++;

    const stale = isStale(device.lastSeenAt, nowIso, staleDays);
    if (stale) staleDeviceCount++;

    let expectedSources: DeviceSourceKind[] = [];
    if (ENDPOINT_KINDS.has(device.kind)) {
      // Intune applies primarily to workstations; servers are expected in RMM/Agent rather than Intune.
      expectedSources =
        device.kind === "server"
          ? activeEndpointSources.filter((s) => s !== "intune")
          : activeEndpointSources;
    } else if (NETWORK_KINDS.has(device.kind)) {
      expectedSources = activeNetworkSources;
    }

    const missingSources = expectedSources.filter((src) => !present.includes(src));
    if (missingSources.length > 0 || stale) {
      const reasons: string[] = [];
      if (missingSources.length > 0) {
        reasons.push(`Missing from assigned source(s): ${missingSources.join(", ")}`);
      }
      if (stale) {
        reasons.push(`Last seen more than ${staleDays} days ago`);
      }
      gaps.push({
        deviceId: device.id,
        hostname: device.hostname,
        kind: device.kind,
        platform: device.platform,
        presentSources: present,
        missingSources,
        lastSeenAt: device.lastSeenAt,
        stale,
        reason: reasons.join("; "),
      });
    }
  }

  return {
    tenantId: input.tenantId,
    generatedAt: nowIso,
    assignedSources: input.assignments,
    summary: {
      totalDevices: input.devices.length,
      multiSourceDevices,
      singleSourceDevices,
      gapCount: gaps.length,
      staleDeviceCount,
    },
    sourceCounts,
    gaps,
  };
}
