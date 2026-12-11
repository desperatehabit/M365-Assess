// Embedded MeshCentral remote control & RustDesk fallback contracts (ADR-0021 + 2026-12-11 defaults).
//
// Remote control stays strictly outside the read-only posture agent (`agent/`).
// Access is gated behind portal sign-in, dedicated RBAC permissions, per-client
// opt-in policies (off by default), and full session auditing with Evidence Locker
// recording archival.

export const REMOTE_CONTROL_PROVIDERS = ["meshcentral", "rustdesk"] as const;
export type RemoteControlProvider = (typeof REMOTE_CONTROL_PROVIDERS)[number];

export const REMOTE_CONTROL_MODES = ["attended", "unattended"] as const;
export type RemoteControlMode = (typeof REMOTE_CONTROL_MODES)[number];

export const REMOTE_CONTROL_CAPABILITIES = ["desktop", "terminal", "files"] as const;
export type RemoteControlCapability = (typeof REMOTE_CONTROL_CAPABILITIES)[number];

export const REMOTE_CONTROL_DEPLOYMENT_METHODS = ["intune", "rmm", "manual"] as const;
export type RemoteControlDeploymentMethod = (typeof REMOTE_CONTROL_DEPLOYMENT_METHODS)[number];

export const REMOTE_CONTROL_SESSION_STATUSES = ["active", "ended", "revoked", "failed"] as const;
export type RemoteControlSessionStatus = (typeof REMOTE_CONTROL_SESSION_STATUSES)[number];

export function isRemoteControlProvider(value: unknown): value is RemoteControlProvider {
  return typeof value === "string" && (REMOTE_CONTROL_PROVIDERS as readonly string[]).includes(value);
}

export function isRemoteControlMode(value: unknown): value is RemoteControlMode {
  return typeof value === "string" && (REMOTE_CONTROL_MODES as readonly string[]).includes(value);
}

export function isRemoteControlCapability(value: unknown): value is RemoteControlCapability {
  return typeof value === "string" && (REMOTE_CONTROL_CAPABILITIES as readonly string[]).includes(value);
}

export function isRemoteControlDeploymentMethod(value: unknown): value is RemoteControlDeploymentMethod {
  return typeof value === "string" && (REMOTE_CONTROL_DEPLOYMENT_METHODS as readonly string[]).includes(value);
}

export interface RemoteControlConfigRecord {
  readonly id: string;
  readonly enabled: boolean;
  readonly provider: RemoteControlProvider;
  readonly meshcentralUrl: string | null;
  readonly meshcentralDomain: string;
  /** Reference into the portal OS credential store (secret value never exposed over API). */
  readonly meshcentralLoginTokenKeyRef: string | null;
  readonly meshcentralUser: string;
  readonly rustdeskServerUrl: string | null;
  readonly tokenTtlSeconds: number;
  readonly defaultRecordSessions: boolean;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

export interface TenantRemoteControlPolicyRecord {
  readonly tenantId: string;
  readonly enabled: boolean;
  readonly providerOverride: RemoteControlProvider | null;
  readonly meshGroupId: string | null;
  readonly meshGroupName: string | null;
  readonly allowAttended: boolean;
  readonly allowUnattended: boolean;
  readonly unattendedApprovedBy: string | null;
  readonly unattendedApprovedAt: string | null;
  readonly recordSessions: boolean;
  readonly requireReason: boolean;
  readonly deploymentMethod: RemoteControlDeploymentMethod;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

export interface DeviceRemoteControlLinkRecord {
  readonly tenantId: string;
  readonly deviceId: string;
  readonly meshNodeId: string | null;
  readonly meshGroupId: string | null;
  readonly rustdeskId: string | null;
  readonly meshAgentVersion: string | null;
  readonly online: boolean;
  readonly lastSeenAt: string | null;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

export interface RemoteControlSessionRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly deviceId: string;
  readonly hostname: string;
  readonly provider: RemoteControlProvider;
  readonly meshNodeId: string | null;
  readonly rustdeskId: string | null;
  readonly mode: RemoteControlMode;
  readonly capability: RemoteControlCapability;
  readonly reason: string;
  readonly operatorUserId: string;
  readonly status: RemoteControlSessionStatus;
  readonly recordingExpected: boolean;
  readonly recordingArtifactId: string | null;
  readonly recordingFilename: string | null;
  readonly recordingSha256: string | null;
  readonly recordingDurationSeconds: number | null;
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly endedBy: string | null;
}

export interface LaunchedRemoteControlSession {
  readonly session: RemoteControlSessionRecord;
  /** Short-lived brokered MeshCentral embed URL or RustDesk deep link (never persisted in DB). */
  readonly launchUrl: string;
  /** True when launchUrl can be embedded inside the portal iframe (MeshCentral); false for RustDesk external link. */
  readonly embeddable: boolean;
  readonly expiresAt: string;
  readonly consentRequired: boolean;
}

export interface MeshAgentDeployScriptView {
  readonly tenantId: string;
  readonly deploymentMethod: RemoteControlDeploymentMethod;
  readonly meshcentralUrl: string | null;
  readonly meshGroupId: string | null;
  readonly windowsPowerShellScript: string;
  readonly linuxShellScript: string;
  readonly intuneDetectionScript: string;
}

export function defaultRemoteControlConfig(): RemoteControlConfigRecord {
  return {
    id: "default",
    enabled: false,
    provider: "meshcentral",
    meshcentralUrl: null,
    meshcentralDomain: "",
    meshcentralLoginTokenKeyRef: null,
    meshcentralUser: "portal-broker",
    rustdeskServerUrl: null,
    tokenTtlSeconds: 300,
    defaultRecordSessions: true,
    updatedBy: "system",
    updatedAt: "",
  };
}

export function defaultTenantRemoteControlPolicy(tenantId: string): TenantRemoteControlPolicyRecord {
  return {
    tenantId,
    enabled: false,
    providerOverride: null,
    meshGroupId: null,
    meshGroupName: null,
    allowAttended: true,
    allowUnattended: false,
    unattendedApprovedBy: null,
    unattendedApprovedAt: null,
    recordSessions: true,
    requireReason: true,
    deploymentMethod: "intune",
    updatedBy: "system",
    updatedAt: "",
  };
}
