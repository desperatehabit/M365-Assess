// Shared contracts for Phases 6/7/8: Unified Multi-Surface Fleet Devices,
// RMM & Network Integrations, Cross-Source Reconciliation, and First-Party Agent
// (EPIC-044, EPIC-045, EPIC-047, EPIC-048).

export const DEVICE_KINDS = [
  "workstation",
  "server",
  "hypervisor",
  "network",
  "wireless",
  "other",
] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

export const DEVICE_PLATFORMS = [
  "windows",
  "macos",
  "linux",
  "vmware-esxi",
  "hyper-v",
  "sonicwall",
  "fortigate",
  "cisco",
  "unifi",
  "aruba",
  "other",
] as const;
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];

export const DEVICE_SOURCE_KINDS = [
  "intune",
  "entra",
  "ninjaone",
  "automate",
  "auvik",
  "agent",
  "network-collector",
  "manual",
] as const;
export type DeviceSourceKind = (typeof DEVICE_SOURCE_KINDS)[number];

export const DEVICE_FACT_KINDS = [
  "os-patch",
  "disk-encryption",
  "av-edr",
  "firewall",
  "local-admins",
  "ssh-hardening",
  "firmware",
  "support-status",
  "management-exposure",
  "config-backup",
  "hypervisor-patching",
  "wireless-encryption",
  "custom",
] as const;
export type DeviceFactKind = (typeof DEVICE_FACT_KINDS)[number];

export const DEVICE_FACT_STATUSES = [
  "pass",
  "fail",
  "warning",
  "review",
  "unknown",
] as const;
export type DeviceFactStatus = (typeof DEVICE_FACT_STATUSES)[number];

export const RMM_VENDORS = ["ninjaone", "automate", "auvik"] as const;
export type RmmVendor = (typeof RMM_VENDORS)[number];

export const SOURCE_ASSIGNMENT_ROLES = ["endpoint", "network"] as const;
export type SourceAssignmentRole = (typeof SOURCE_ASSIGNMENT_ROLES)[number];

export const RMM_MAP_ROLES = ["endpoint", "network", "both"] as const;
export type RmmMapRole = (typeof RMM_MAP_ROLES)[number];

export const AGENT_ROLES = ["endpoint", "collector"] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

export const AGENT_STATES = ["active", "stale", "revoked"] as const;
export type AgentState = (typeof AGENT_STATES)[number];

export function isDeviceKind(value: unknown): value is DeviceKind {
  return typeof value === "string" && (DEVICE_KINDS as readonly string[]).includes(value);
}

export function isDevicePlatform(value: unknown): value is DevicePlatform {
  return typeof value === "string" && (DEVICE_PLATFORMS as readonly string[]).includes(value);
}

export function isDeviceSourceKind(value: unknown): value is DeviceSourceKind {
  return typeof value === "string" && (DEVICE_SOURCE_KINDS as readonly string[]).includes(value);
}

export function isDeviceFactKind(value: unknown): value is DeviceFactKind {
  return typeof value === "string" && (DEVICE_FACT_KINDS as readonly string[]).includes(value);
}

export function isDeviceFactStatus(value: unknown): value is DeviceFactStatus {
  return typeof value === "string" && (DEVICE_FACT_STATUSES as readonly string[]).includes(value);
}

export function isRmmVendor(value: unknown): value is RmmVendor {
  return typeof value === "string" && (RMM_VENDORS as readonly string[]).includes(value);
}

export function isSourceAssignmentRole(value: unknown): value is SourceAssignmentRole {
  return typeof value === "string" && (SOURCE_ASSIGNMENT_ROLES as readonly string[]).includes(value);
}

export function isRmmMapRole(value: unknown): value is RmmMapRole {
  return typeof value === "string" && (RMM_MAP_ROLES as readonly string[]).includes(value);
}

export function isAgentRole(value: unknown): value is AgentRole {
  return typeof value === "string" && (AGENT_ROLES as readonly string[]).includes(value);
}

export interface FleetDeviceRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly kind: DeviceKind;
  readonly platform: DevicePlatform;
  readonly hostname: string;
  readonly serial: string | null;
  readonly macAddress: string | null;
  readonly osName: string | null;
  readonly osVersion: string | null;
  readonly vendor: string | null;
  readonly model: string | null;
  readonly ipAddress: string | null;
  readonly enclaveTenantId?: string | null;
  readonly siteLabel?: string | null;
  readonly lastSeenAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface DeviceSourceLinkRecord {
  readonly id: string;
  readonly deviceId: string;
  readonly tenantId: string;
  readonly source: DeviceSourceKind;
  readonly externalId: string;
  readonly connectionId: string | null;
  readonly externalName: string | null;
  readonly lastSyncedAt: string;
  readonly createdAt: string;
}

export interface DeviceFactRecord {
  readonly id: string;
  readonly deviceId: string;
  readonly tenantId: string;
  readonly factKind: DeviceFactKind;
  readonly checkId: string | null;
  readonly status: DeviceFactStatus;
  readonly summary: string;
  readonly currentValue: string | null;
  readonly recommendedValue: string | null;
  readonly source: DeviceSourceKind;
  readonly observedAt: string;
  readonly expiresAt: string | null;
  readonly raw: Record<string, unknown>;
}

export interface FleetDeviceView extends FleetDeviceRecord {
  readonly sources: readonly DeviceSourceLinkRecord[];
  readonly facts: readonly DeviceFactRecord[];
}

export interface RmmConnectionRecord {
  readonly id: string;
  readonly vendor: RmmVendor;
  readonly displayName: string;
  readonly baseUrl: string;
  readonly secretRef: string;
  readonly enabled: boolean;
  readonly dispatchEnabled: boolean;
  readonly lastSyncAt: string | null;
  readonly lastSyncStatus: "never" | "ok" | "error";
  readonly lastSyncError: string | null;
  readonly deviceCount: number;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RmmClientMapRecord {
  readonly id: string;
  readonly connectionId: string;
  readonly externalOrgId: string;
  readonly externalOrgName: string;
  readonly tenantId: string;
  readonly role: RmmMapRole;
  readonly enclaveTenantId?: string | null;
  readonly siteLabel?: string | null;
  readonly confidenceNote: string | null;
  readonly mappedBy: string;
  readonly updatedAt: string;
}

export interface TenantSourceAssignmentRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly role: SourceAssignmentRole;
  readonly source: DeviceSourceKind;
  readonly connectionId: string | null;
  readonly enabled: boolean;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

export interface DeviceReconciliationGap {
  readonly deviceId: string;
  readonly hostname: string;
  readonly kind: DeviceKind;
  readonly platform: DevicePlatform;
  readonly presentSources: readonly DeviceSourceKind[];
  readonly missingSources: readonly DeviceSourceKind[];
  readonly lastSeenAt: string | null;
  readonly stale: boolean;
  readonly reason: string;
}

export interface DeviceReconciliationView {
  readonly tenantId: string;
  readonly generatedAt: string;
  readonly assignedSources: readonly TenantSourceAssignmentRecord[];
  readonly summary: {
    readonly totalDevices: number;
    readonly multiSourceDevices: number;
    readonly singleSourceDevices: number;
    readonly gapCount: number;
    readonly staleDeviceCount: number;
  };
  readonly sourceCounts: Readonly<Record<string, number>>;
  readonly gaps: readonly DeviceReconciliationGap[];
}

export interface AgentEnrolmentTokenRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly label: string;
  readonly enclaveTenantId?: string | null;
  readonly siteLabel?: string | null;
  readonly maxUses: number;
  readonly uses: number;
  readonly expiresAt: string;
  readonly revokedAt: string | null;
  readonly createdBy: string;
  readonly createdAt: string;
}

export interface CreatedAgentEnrolmentToken {
  readonly token: AgentEnrolmentTokenRecord;
  /** Returned ONCE at creation time; only its SHA-256 hash is persisted. */
  readonly plaintextToken: string;
}

export interface AgentRecord {
  readonly id: string;
  readonly deviceId: string;
  readonly tenantId: string;
  readonly hostname: string;
  readonly platform: DevicePlatform;
  readonly osName: string | null;
  readonly osVersion: string | null;
  readonly version: string;
  readonly role: AgentRole;
  readonly state: AgentState;
  readonly enclaveTenantId?: string | null;
  readonly siteLabel?: string | null;
  readonly lastCheckInAt: string | null;
  readonly lastResultStatus: string | null;
  readonly lastResultCount: number;
  readonly enrolledAt: string;
  readonly revokedAt: string | null;
}

export interface AgentEnrolRequest {
  readonly enrolmentToken: string;
  readonly hostname: string;
  readonly serial?: string | null;
  readonly macAddress?: string | null;
  readonly kind?: DeviceKind;
  readonly platform: DevicePlatform;
  readonly osName?: string | null;
  readonly osVersion?: string | null;
  readonly agentVersion: string;
}

export interface AgentEnrolResponse {
  readonly agentId: string;
  readonly deviceId: string;
  readonly tenantId: string;
  readonly agentSecret: string;
  readonly role: AgentRole;
  readonly checkInIntervalSeconds: number;
  readonly checkSetVersion: string;
}

export interface AgentCheckinFactInput {
  readonly factKind: DeviceFactKind;
  readonly checkId?: string | null;
  readonly status: DeviceFactStatus;
  readonly summary: string;
  readonly currentValue?: string | null;
  readonly recommendedValue?: string | null;
  readonly observedAt?: string;
  readonly raw?: Record<string, unknown>;
}

export interface AgentCheckinFindingInput {
  readonly checkId: string;
  readonly status: "Pass" | "Fail" | "Warning" | "Review";
  readonly setting?: string;
  readonly currentValue?: string | null;
  readonly recommendedValue?: string | null;
  readonly severity?: string;
  readonly evidence?: Record<string, unknown>;
}

export interface AgentCheckinRequest {
  readonly agentId: string;
  readonly agentVersion: string;
  readonly hostname?: string;
  readonly osName?: string | null;
  readonly osVersion?: string | null;
  readonly ipAddress?: string | null;
  readonly facts?: readonly AgentCheckinFactInput[];
  readonly findings?: readonly AgentCheckinFindingInput[];
}

export interface AgentCheckinResponse {
  readonly agentId: string;
  readonly deviceId: string;
  readonly tenantId: string;
  readonly role: AgentRole;
  readonly checkInIntervalSeconds: number;
  readonly acceptedFacts: number;
  readonly acceptedFindings: number;
  readonly serverTime: string;
}

export const RMM_DISPATCH_STATES = ["queued", "running", "succeeded", "failed"] as const;
export type RmmDispatchState = (typeof RMM_DISPATCH_STATES)[number];

export interface RmmScriptRecord {
  readonly id: string;
  readonly connectionId: string;
  readonly externalScriptId: string;
  readonly name: string;
  readonly description: string | null;
  readonly approved: boolean;
  readonly approvedBy: string | null;
  readonly approvedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface RmmDispatchRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly deviceId: string;
  readonly connectionId: string;
  readonly scriptId: string;
  readonly scriptName?: string | null;
  readonly externalDeviceId: string;
  readonly externalScriptId: string;
  readonly runRef: string | null;
  readonly params: Readonly<Record<string, unknown>>;
  readonly state: RmmDispatchState;
  readonly output: string;
  readonly evidenceArtifactId: string | null;
  readonly requestedBy: string;
  readonly requestedAt: string;
  readonly completedAt: string | null;
}

export const AGENT_RELEASE_CHANNELS = ["pilot", "all"] as const;
export type AgentReleaseChannel = (typeof AGENT_RELEASE_CHANNELS)[number];

export interface AgentPlatformBinaryArtifact {
  readonly url: string;
  readonly sha256: string;
  readonly signature: string;
}

export interface AgentReleaseChannelRecord {
  readonly channel: AgentReleaseChannel;
  readonly version: string;
  readonly artifacts: Readonly<{
    readonly windows?: AgentPlatformBinaryArtifact;
    readonly linux?: AgentPlatformBinaryArtifact;
  }>;
  readonly minSupportedVersion: string | null;
  readonly releaseNotes: string;
  readonly promotedFrom: AgentReleaseChannel | null;
  readonly publishedBy: string;
  readonly publishedAt: string;
  readonly updatedAt: string;
}

export interface AgentReleaseHistoryEvent {
  readonly id: string;
  readonly channel: AgentReleaseChannel;
  readonly version: string;
  readonly action: "published" | "promoted" | "rolled-back";
  readonly actor: string;
  readonly at: string;
  readonly notes: string;
}

export interface AgentEvidenceUploadRequest {
  readonly agentId: string;
  readonly filename: string;
  readonly title?: string;
  readonly description?: string;
  readonly mediaType?: string;
  readonly contentBase64?: string;
  readonly contentText?: string;
  readonly expectedSha256?: string;
  readonly checkIds?: readonly string[];
}

export interface AgentEvidenceUploadResponse {
  readonly uploadId: string;
  readonly artifactId: string;
  readonly tenantId: string;
  readonly deviceId: string;
  readonly filename: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly checkIds: readonly string[];
  readonly uploadedAt: string;
}
