// Shared contracts for Phase 8: Network, Wireless & Hypervisor Posture (EPIC-047).
import type { DeviceSourceKind, FleetDeviceView } from "./fleet-devices.js";

export const FIRMWARE_STATUSES = [
  "current",
  "outdated",
  "end-of-support",
  "unverified",
] as const;
export type FirmwareStatus = (typeof FIRMWARE_STATUSES)[number];

export interface NetworkScopeEntry {
  readonly id: string;
  readonly tenantId: string;
  readonly address: string;
  readonly label: string | null;
  readonly confirmedBy: string;
  readonly confirmedAt: string;
  readonly createdAt: string;
}

export interface ExposureFindingRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly address: string;
  readonly port: number;
  readonly protocol: "tcp" | "udp";
  readonly service: string;
  readonly state: "open" | "closed";
  readonly firstSeenAt: string;
  readonly lastSeenAt: string;
  readonly accepted: boolean;
  readonly reason: string | null;
  readonly acceptedBy: string | null;
  readonly acceptedAt: string | null;
}

export interface FirmwareReferenceRecord {
  readonly id: string;
  readonly vendor: string;
  readonly model: string;
  readonly latestVersion: string;
  readonly endOfSupportAt: string | null;
  readonly source: string;
  readonly verifiedAt: string;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

export interface BoundaryRecord {
  readonly tenantId: string;
  readonly description: string;
  readonly diagramArtifactId: string | null;
  readonly boundaryDeviceIds: readonly string[];
  readonly updatedBy: string | null;
  readonly updatedAt: string | null;
}

export interface SourceFactDisagreement {
  readonly factKind: string;
  readonly checkId: string | null;
  readonly values: readonly {
    readonly source: DeviceSourceKind;
    readonly status: string;
    readonly summary: string;
    readonly observedAt: string;
  }[];
}

export interface NetworkDevicePostureView {
  readonly device: FleetDeviceView;
  readonly firmwareStatus: FirmwareStatus;
  readonly firmwareNote: string;
  readonly matchedReference: FirmwareReferenceRecord | null;
  readonly configBackupStatus: "fresh" | "stale" | "unknown";
  readonly configBackupLastAt: string | null;
  readonly sourceDisagreements: readonly SourceFactDisagreement[];
}

export interface NetworkPostureInventoryView {
  readonly tenantId: string;
  readonly generatedAt: string;
  readonly summary: {
    readonly totalDevices: number;
    readonly currentFirmware: number;
    readonly outdatedFirmware: number;
    readonly endOfSupport: number;
    readonly unverifiedFirmware: number;
    readonly staleConfigBackups: number;
    readonly disagreementDevices: number;
    readonly unacceptedExposures: number;
  };
  readonly items: readonly NetworkDevicePostureView[];
}

export interface ExposureScanResult {
  readonly tenantId: string;
  readonly scannedAt: string;
  readonly scannedAddresses: readonly string[];
  readonly portsChecked: readonly number[];
  readonly openFindings: readonly ExposureFindingRecord[];
  readonly newUnacceptedCount: number;
}

export const NETWORK_COLLECTOR_KINDS = [
  "hyper-v",
  "unifi",
  "fortigate",
  "sonicwall",
  "other",
] as const;
export type NetworkCollectorKind = (typeof NETWORK_COLLECTOR_KINDS)[number];

export const FIREWALL_CONFIG_FORMATS = [
  "Auto",
  "FortiGateConfig",
  "SonicWallExport",
] as const;
export type FirewallConfigFormat = (typeof FIREWALL_CONFIG_FORMATS)[number];

export interface NetworkPostureImportFailure {
  readonly externalId: string | null;
  readonly checkId: string | null;
  readonly reason: string;
}

export interface NetworkPostureImportResult {
  readonly tenantId: string;
  readonly schemaVersion: string;
  readonly collectorKind: string;
  readonly collectedAt: string;
  readonly devicesUpserted: number;
  readonly factsRecorded: number;
  readonly checkIdsUpdated: readonly string[];
  readonly warnings: readonly string[];
  readonly failures: readonly NetworkPostureImportFailure[];
  readonly evidenceArtifactId: string | null;
}

export interface NetworkPostureParseFirewallInput {
  readonly format?: FirewallConfigFormat;
  readonly filename?: string;
  readonly configContent: string;
  readonly exportedAt?: string | null;
  readonly archiveEvidence?: boolean;
}
