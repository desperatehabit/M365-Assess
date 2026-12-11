// Phase 8: Network, Wireless & Hypervisor Posture Routes (EPIC-047 §6).
import type { EvidenceLinkInput } from "@m365-assess/contracts/evidence";
import {
  isDeviceKind,
  isDevicePlatform,
  isDeviceSourceKind,
  type DeviceFactRecord,
  type DeviceKind,
  type DevicePlatform,
  type DeviceSourceKind,
  type FleetDeviceView,
} from "@m365-assess/contracts/fleet-devices";
import type {
  ExposureScanResult,
  FirewallConfigFormat,
  FirmwareReferenceRecord,
} from "@m365-assess/contracts/network-posture";
import type {
  SqliteFleetDevicesRepository,
  SqliteNetworkPostureRepository,
} from "@m365-assess/db";
import type { EvidenceBlobStore } from "../domain/evidence/storage.js";
import type { LoadedFrameworkCatalog } from "../domain/frameworks/catalog.js";
import type { EvidenceStore } from "./evidence.js";
import { evaluateNetworkPosture } from "../domain/network-posture/evaluate.js";
import {
  probeConfirmedNetworkScope,
  type TcpProbeFn,
} from "../domain/network-posture/exposure-probe.js";
import { importNetworkPostureReport } from "../domain/network-posture/import-report.js";
import { AppError, ErrorCodes } from "../errors.js";
import { requireTenantInScope, type Caller } from "../rbac/authorize.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";

export const NETWORK_DEVICES_PATH = "/v1/tenants/:tenantId/network/devices";
export const NETWORK_IMPORT_REPORT_PATH = "/v1/tenants/:tenantId/network/import-report";
export const NETWORK_PARSE_FIREWALL_PATH = "/v1/tenants/:tenantId/network/parse-firewall-config";
export const NETWORK_SCOPE_PATH = "/v1/tenants/:tenantId/network/scope";
export const NETWORK_EXPOSURE_SCAN_PATH = "/v1/tenants/:tenantId/network/exposure/scan";
export const NETWORK_EXPOSURE_PATH = "/v1/tenants/:tenantId/network/exposure";
export const NETWORK_EXPOSURE_ITEM_PATH = "/v1/tenants/:tenantId/network/exposure/:findingId";
export const NETWORK_BOUNDARY_PATH = "/v1/tenants/:tenantId/network/boundary";
export const FIRMWARE_REFERENCES_PATH = "/v1/network/firmware-references";
export const FIRMWARE_REFERENCE_ITEM_PATH = "/v1/network/firmware-references/:referenceId";

export const NETWORK_POSTURE_PERMISSIONS = {
  read: "Endpoint.Network.Read",
  write: "Endpoint.Network.ReadWrite",
} as const;

export type FirewallConfigParser = (input: {
  readonly tenantId: string;
  readonly configContent: string;
  readonly format: FirewallConfigFormat;
  readonly filename?: string;
  readonly exportedAt?: string | null;
  readonly firmwareReferences: readonly FirmwareReferenceRecord[];
}) => Promise<Record<string, unknown>>;

export interface NetworkPostureRouteOptions {
  readonly fleetRepo: SqliteFleetDevicesRepository;
  readonly networkRepo: SqliteNetworkPostureRepository;
  readonly evidenceStore?: EvidenceStore;
  readonly evidenceBlobs?: EvidenceBlobStore;
  readonly catalogs?: () => readonly LoadedFrameworkCatalog[];
  readonly parseFirewallConfig?: FirewallConfigParser;
  readonly tcpProbe?: TcpProbeFn;
  readonly resolveCaller: (ctx: RequestContext) => Caller | undefined;
  readonly authorize?: (caller: Caller, permission: string) => void | Promise<void>;
  readonly now?: () => string;
}

const ALLOWED_FIREWALL_FORMATS = new Set<FirewallConfigFormat>([
  "Auto",
  "FortiGateConfig",
  "SonicWallExport",
]);
const MAX_FIREWALL_CONFIG_BYTES = 5 * 1024 * 1024;

function invalid(field: string, message: string): AppError {
  return new AppError(ErrorCodes.validationFailed, message, 400, [{ field, reason: "invalid" }]);
}

function requireCaller(options: NetworkPostureRouteOptions, ctx: RequestContext): Caller {
  const caller = options.resolveCaller(ctx);
  if (!caller) throw new AppError("request.unauthenticated", "authentication required", 401);
  return caller;
}

async function authorize(
  options: NetworkPostureRouteOptions,
  caller: Caller,
  permission: string,
): Promise<void> {
  if (options.authorize) {
    await options.authorize(caller, permission);
    return;
  }
  const perms = caller.permissions ?? [];
  if (!perms.includes(permission) && !perms.includes("*")) {
    throw new AppError(ErrorCodes.forbidden, `forbidden: missing ${permission}`, 403);
  }
}

function requireParam(ctx: RequestContext, name: string): string {
  const val = ctx.params[name];
  if (!val) throw invalid(name, `missing route parameter '${name}'`);
  return decodeURIComponent(val);
}

function bodyRecord(ctx: RequestContext): Record<string, unknown> {
  let body = ctx.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body) as unknown;
    } catch {
      throw invalid("body", "request body is not valid JSON");
    }
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw invalid("body", "request body must be a JSON object");
  }
  return body as Record<string, unknown>;
}

function requireString(body: Record<string, unknown>, field: string, maxLen = 500): string {
  const v = body[field];
  if (typeof v !== "string" || v.trim().length === 0 || v.length > maxLen) {
    throw invalid(field, `${field} must be a non-empty string (max ${maxLen} chars)`);
  }
  return v.trim();
}

function optionalString(body: Record<string, unknown>, field: string, maxLen = 500): string | null {
  const v = body[field];
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || v.length > maxLen) {
    throw invalid(field, `${field} must be a string up to ${maxLen} chars`);
  }
  return v.trim() || null;
}

function mapFleetDevices(repo: SqliteFleetDevicesRepository, tenantId: string): FleetDeviceView[] {
  return repo.listDevices(tenantId).map((row) => ({
    ...row,
    kind: row.kind as DeviceKind,
    platform: row.platform as DevicePlatform,
    sources: row.sources.map((s) => ({ ...s, source: s.source as DeviceSourceKind })),
    facts: row.facts.map((f) => ({
      ...f,
      factKind: f.factKind as DeviceFactRecord["factKind"],
      status: f.status as DeviceFactRecord["status"],
      source: f.source as DeviceSourceKind,
    })),
  }));
}

export function createNetworkPostureRoutes(options: NetworkPostureRouteOptions): Route[] {
  const now = options.now ?? (() => new Date().toISOString());

  async function handleListNetworkDevices(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, NETWORK_POSTURE_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    const devices = mapFleetDevices(options.fleetRepo, tenantId);
    const firmwareReferences = options.networkRepo.listFirmwareReferences() as FirmwareReferenceRecord[];
    const exposures = options.networkRepo.listExposureFindings(tenantId);
    const view = evaluateNetworkPosture({
      tenantId,
      devices,
      firmwareReferences,
      exposures,
      now: now(),
    });
    return { status: 200, body: view };
  }

  async function handleAddManualNetworkDevice(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, NETWORK_POSTURE_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    const body = bodyRecord(ctx);
    const hostname = requireString(body, "hostname", 255);
    const kind = body["kind"] ?? "network";
    if (!isDeviceKind(kind) || (kind !== "network" && kind !== "wireless" && kind !== "hypervisor")) {
      throw invalid("kind", "kind must be network, wireless, or hypervisor");
    }
    const platform = body["platform"] ?? "sonicwall";
    if (!isDevicePlatform(platform)) throw invalid("platform", "invalid platform");
    const source = body["source"] ?? "manual";
    if (!isDeviceSourceKind(source)) throw invalid("source", "invalid source");

    const timestamp = now();
    const saved = options.fleetRepo.upsertDeviceFromSource({
      tenantId,
      source,
      externalId: optionalString(body, "externalId", 255) ?? `${source}:${hostname.toLowerCase()}`,
      externalName: hostname,
      kind,
      platform,
      hostname,
      serial: optionalString(body, "serial", 200),
      macAddress: optionalString(body, "macAddress", 64),
      osName: optionalString(body, "osName", 200),
      osVersion: optionalString(body, "osVersion", 200),
      vendor: optionalString(body, "vendor", 200),
      model: optionalString(body, "model", 200),
      ipAddress: optionalString(body, "ipAddress", 100),
      lastSeenAt: timestamp,
      actor: caller.userId ?? "system",
      timestamp,
    });

    // Optional manual attestation with expiry (EPIC-047 §4)
    const attestationSummary = optionalString(body, "attestationSummary", 1000);
    const attestationExpiresAt = optionalString(body, "attestationExpiresAt", 64);
    if (attestationSummary) {
      options.fleetRepo.recordFact({
        deviceId: saved.id,
        tenantId,
        factKind: "firmware",
        checkId: kind === "hypervisor" ? "HYP-PATCH-001" : "NET-FW-PATCH-001",
        status: "pass",
        summary: attestationSummary,
        currentValue: saved.osVersion,
        source,
        observedAt: timestamp,
        expiresAt: attestationExpiresAt,
      });
    }

    return { status: 201, body: options.fleetRepo.getDevice(tenantId, saved.id) };
  }

  async function handleGetScope(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, NETWORK_POSTURE_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);
    return { status: 200, body: { tenantId, items: options.networkRepo.listScope(tenantId) } };
  }

  async function handlePutScope(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, NETWORK_POSTURE_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);
    const body = bodyRecord(ctx);
    const rawItems = body["items"];
    if (!Array.isArray(rawItems)) throw invalid("items", "items must be an array of scope addresses");

    const parsed = rawItems.map((entry, idx) => {
      if (typeof entry !== "object" || entry === null) {
        throw invalid(`items[${idx}]`, "scope entry must be an object");
      }
      const r = entry as Record<string, unknown>;
      return {
        address: requireString(r, "address", 255),
        label: optionalString(r, "label", 200),
      };
    });

    const saved = options.networkRepo.replaceScope(tenantId, parsed, caller.userId ?? "system", now());
    return { status: 200, body: { tenantId, items: saved } };
  }

  async function handleListExposure(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, NETWORK_POSTURE_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);
    return {
      status: 200,
      body: { tenantId, items: options.networkRepo.listExposureFindings(tenantId) },
    };
  }

  async function handleScanExposure(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, NETWORK_POSTURE_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    const body = ctx.body !== undefined ? bodyRecord(ctx) : {};
    const requestedAddresses = Array.isArray(body["addresses"])
      ? (body["addresses"] as unknown[]).filter((a): a is string => typeof a === "string" && a.trim().length > 0)
      : undefined;

    const confirmedScope = options.networkRepo.listScope(tenantId);
    if (confirmedScope.length === 0 && (!requestedAddresses || requestedAddresses.length === 0)) {
      throw invalid("addresses", "no confirmed public addresses configured in network scope");
    }

    const probed = await probeConfirmedNetworkScope({
      confirmedScope,
      requestedAddresses,
      tcpProbe: options.tcpProbe,
    });

    const scannedAt = now();
    const recorded = options.networkRepo.recordExposureScan(
      tenantId,
      probed.scannedAddresses,
      probed.openObservations,
      caller.userId ?? "system",
      scannedAt,
    );

    const result: ExposureScanResult = {
      tenantId,
      scannedAt,
      scannedAddresses: probed.scannedAddresses,
      portsChecked: probed.portsChecked,
      openFindings: recorded.openFindings,
      newUnacceptedCount: recorded.newUnacceptedCount,
    };
    return { status: 200, body: result };
  }

  async function handleUpdateExposure(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, NETWORK_POSTURE_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    const findingId = requireParam(ctx, "findingId");
    requireTenantInScope(caller, tenantId);

    const body = bodyRecord(ctx);
    const accepted = Boolean(body["accepted"]);
    const reason = optionalString(body, "reason", 1000);
    if (accepted && !reason) {
      throw invalid("reason", "reason is required when accepting an external exposure finding");
    }

    const updated = options.networkRepo.updateExposureAcceptance(
      tenantId,
      findingId,
      accepted,
      reason,
      caller.userId ?? "system",
      now(),
    );
    if (!updated) throw new AppError("network.exposure_not_found", `exposure finding '${findingId}' not found`, 404);
    return { status: 200, body: updated };
  }

  async function handleGetBoundary(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, NETWORK_POSTURE_PERMISSIONS.read);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);
    return { status: 200, body: options.networkRepo.getBoundary(tenantId) };
  }

  async function handlePutBoundary(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, NETWORK_POSTURE_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    const body = bodyRecord(ctx);
    const description = typeof body["description"] === "string" ? body["description"] : "";
    const boundaryDeviceIds = Array.isArray(body["boundaryDeviceIds"])
      ? (body["boundaryDeviceIds"] as unknown[]).filter((x): x is string => typeof x === "string")
      : [];
    let diagramArtifactId =
      body["diagramArtifactId"] !== undefined ? optionalString(body, "diagramArtifactId", 200) : undefined;

    // Optional inline diagram upload archived into Evidence Locker (EPIC-043 + EPIC-047 §5)
    const diagramBase64 = optionalString(body, "diagramContentBase64", 10_000_000);
    const diagramFilename = optionalString(body, "diagramFilename", 255) ?? "network-boundary-diagram.png";
    const diagramMediaType = optionalString(body, "diagramMediaType", 120) ?? "image/png";
    if (diagramBase64 && options.evidenceStore && options.evidenceBlobs) {
      const bytes = Buffer.from(diagramBase64, "base64");
      const stored = await options.evidenceBlobs.putBlob(tenantId, bytes);
      const links: EvidenceLinkInput[] = [
        { frameworkId: "cis-controls-v8", controlId: "12.2", checkId: "NET-VLAN-001", findingId: null },
      ];
      const artifact = await options.evidenceStore.createArtifact({
        tenantId,
        filename: diagramFilename,
        title: `Network Boundary Diagram (${diagramFilename})`,
        description: description.slice(0, 400) || "Tenant network boundary diagram.",
        sha256: stored.sha256,
        mediaType: diagramMediaType,
        sizeBytes: stored.sizeBytes,
        source: "manual-upload",
        sourceRef: "network-boundary",
        collectedAt: now(),
        collectedBy: caller.userId ?? "system",
        storageRef: stored.storageRef,
        links,
      });
      diagramArtifactId = artifact.id;
    }

    const saved = options.networkRepo.upsertBoundary({
      tenantId,
      description,
      diagramArtifactId,
      boundaryDeviceIds,
      actor: caller.userId ?? "system",
      timestamp: now(),
    });
    return { status: 200, body: saved };
  }

  async function handleListFirmwareReferences(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, NETWORK_POSTURE_PERMISSIONS.read);
    return { status: 200, body: { items: options.networkRepo.listFirmwareReferences() } };
  }

  async function handlePutFirmwareReference(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, NETWORK_POSTURE_PERMISSIONS.write);
    const body = bodyRecord(ctx);
    const saved = options.networkRepo.upsertFirmwareReference({
      vendor: requireString(body, "vendor", 120),
      model: requireString(body, "model", 120),
      latestVersion: requireString(body, "latestVersion", 120),
      endOfSupportAt: optionalString(body, "endOfSupportAt", 32),
      source: requireString(body, "source", 300),
      verifiedAt: optionalString(body, "verifiedAt", 64) ?? now(),
      actor: caller.userId ?? "system",
      timestamp: now(),
    });
    return { status: 200, body: saved };
  }

  async function handleDeleteFirmwareReference(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, NETWORK_POSTURE_PERMISSIONS.write);
    const id = requireParam(ctx, "referenceId");
    const deleted = options.networkRepo.deleteFirmwareReference(id, caller.userId ?? "system", now());
    if (!deleted) throw new AppError("network.firmware_reference_not_found", `reference '${id}' not found`, 404);
    return { status: 204 };
  }

  async function handleImportReport(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, NETWORK_POSTURE_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    const body = bodyRecord(ctx);
    const reportObj =
      typeof body["report"] === "object" && body["report"] !== null && !Array.isArray(body["report"])
        ? (body["report"] as Record<string, unknown>)
        : body;
    const archiveEvidence = body["archiveEvidence"] !== false;

    const result = await importNetworkPostureReport({
      tenantId,
      report: reportObj,
      fleetRepo: options.fleetRepo,
      evidenceStore: options.evidenceStore,
      evidenceBlobs: options.evidenceBlobs,
      catalogs: options.catalogs ? options.catalogs() : undefined,
      archiveEvidence,
      actor: caller.userId ?? "system",
      now: now(),
    });
    return { status: 201, body: result };
  }

  async function handleParseFirewallConfig(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireCaller(options, ctx);
    await authorize(options, caller, NETWORK_POSTURE_PERMISSIONS.write);
    const tenantId = requireParam(ctx, "tenantId");
    requireTenantInScope(caller, tenantId);

    if (!options.parseFirewallConfig) {
      throw new AppError(
        "network.firewall_parser_unavailable",
        "offline firewall config parser worker is not configured on this server",
        503,
      );
    }

    const body = bodyRecord(ctx);
    const rawConfig = body["configContent"];
    if (typeof rawConfig !== "string" || rawConfig.trim().length === 0) {
      throw invalid("configContent", "configContent must be a non-empty string");
    }
    if (Buffer.byteLength(rawConfig, "utf8") > MAX_FIREWALL_CONFIG_BYTES) {
      throw invalid("configContent", `configContent exceeds ${MAX_FIREWALL_CONFIG_BYTES} bytes`);
    }

    const rawFormat = body["format"] ?? "Auto";
    if (typeof rawFormat !== "string" || !ALLOWED_FIREWALL_FORMATS.has(rawFormat as FirewallConfigFormat)) {
      throw invalid("format", "format must be Auto, FortiGateConfig, or SonicWallExport");
    }

    const filename = optionalString(body, "filename", 255) ?? undefined;
    const exportedAt = optionalString(body, "exportedAt", 64);
    const archiveEvidence = body["archiveEvidence"] !== false;
    const firmwareReferences = options.networkRepo.listFirmwareReferences() as FirmwareReferenceRecord[];

    const parsedReport = await options.parseFirewallConfig({
      tenantId,
      configContent: rawConfig,
      format: rawFormat as FirewallConfigFormat,
      filename,
      exportedAt,
      firmwareReferences,
    });

    if (typeof parsedReport !== "object" || parsedReport === null || Array.isArray(parsedReport)) {
      throw new AppError(
        "network.firewall_parse_failed",
        "firewall posture parser returned an invalid report envelope",
        502,
      );
    }

    const result = await importNetworkPostureReport({
      tenantId,
      report: parsedReport,
      fleetRepo: options.fleetRepo,
      evidenceStore: options.evidenceStore,
      evidenceBlobs: options.evidenceBlobs,
      catalogs: options.catalogs ? options.catalogs() : undefined,
      archiveEvidence,
      actor: caller.userId ?? "system",
      now: now(),
    });
    return { status: 201, body: result };
  }

  return [
    { method: "GET", path: NETWORK_DEVICES_PATH, handler: handleListNetworkDevices },
    { method: "POST", path: NETWORK_DEVICES_PATH, handler: handleAddManualNetworkDevice },
    { method: "POST", path: NETWORK_IMPORT_REPORT_PATH, handler: handleImportReport },
    { method: "POST", path: NETWORK_PARSE_FIREWALL_PATH, handler: handleParseFirewallConfig },
    { method: "GET", path: NETWORK_SCOPE_PATH, handler: handleGetScope },
    { method: "PUT", path: NETWORK_SCOPE_PATH, handler: handlePutScope },
    { method: "POST", path: NETWORK_EXPOSURE_SCAN_PATH, handler: handleScanExposure },
    { method: "GET", path: NETWORK_EXPOSURE_PATH, handler: handleListExposure },
    { method: "PUT", path: NETWORK_EXPOSURE_ITEM_PATH, handler: handleUpdateExposure },
    { method: "GET", path: NETWORK_BOUNDARY_PATH, handler: handleGetBoundary },
    { method: "PUT", path: NETWORK_BOUNDARY_PATH, handler: handlePutBoundary },
    { method: "GET", path: FIRMWARE_REFERENCES_PATH, handler: handleListFirmwareReferences },
    { method: "PUT", path: FIRMWARE_REFERENCES_PATH, handler: handlePutFirmwareReference },
    { method: "DELETE", path: FIRMWARE_REFERENCE_ITEM_PATH, handler: handleDeleteFirmwareReference },
  ];
}

const errorResponse = { content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };
const tenantParam = { name: "tenantId", in: "path", required: true, schema: { type: "string" } };
const findingParam = { name: "findingId", in: "path", required: true, schema: { type: "string" } };
const referenceParam = { name: "referenceId", in: "path", required: true, schema: { type: "string" } };

/** OpenAPI fragment (omits `/v1` prefix); permission registry derives route permissions from it. */
export const NETWORK_POSTURE_OPENAPI = {
  "/tenants/{tenantId}/network/devices": {
    get: {
      tags: ["Network Posture"],
      operationId: "listTenantNetworkDevices",
      summary: "List network, wireless, and hypervisor devices with firmware currency, EoS, backup freshness, and source disagreements.",
      permission: NETWORK_POSTURE_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Network posture inventory." } },
    },
    post: {
      tags: ["Network Posture"],
      operationId: "addManualNetworkDevice",
      summary: "Add or reconcile a manual network, wireless, or hypervisor device with optional firmware attestation.",
      permission: NETWORK_POSTURE_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "201": { description: "Saved device." },
        "400": { description: "Invalid payload.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/network/import-report": {
    post: {
      tags: ["Network Posture"],
      operationId: "importTenantNetworkPostureReport",
      summary: "Import a schemaVersion 1.0.0 network or hypervisor posture collector JSON report (Hyper-V, UniFi, FortiGate, SonicWall) and archive sanitized evidence.",
      permission: NETWORK_POSTURE_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "201": { description: "Imported devices, facts, and archived Evidence Locker artifact ID." },
        "400": { description: "Invalid report schema or payload.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/network/parse-firewall-config": {
    post: {
      tags: ["Network Posture"],
      operationId: "parseTenantFirewallConfig",
      summary: "Parse an offline FortiGate (.conf) or SonicWall (.exp) configuration export with Get-FirewallPosture.ps1 and ingest the sanitized posture report.",
      permission: NETWORK_POSTURE_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "201": { description: "Parsed and imported firewall posture report." },
        "400": { description: "Invalid config or format.", ...errorResponse },
        "503": { description: "Firewall config parser worker unavailable.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/network/scope": {
    get: {
      tags: ["Network Posture"],
      operationId: "getTenantNetworkScope",
      summary: "List operator-confirmed public addresses approved for external exposure probing.",
      permission: NETWORK_POSTURE_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Confirmed scope addresses." } },
    },
    put: {
      tags: ["Network Posture"],
      operationId: "putTenantNetworkScope",
      summary: "Replace operator-confirmed public addresses approved for external exposure probing.",
      permission: NETWORK_POSTURE_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Saved scope." } },
    },
  },
  "/tenants/{tenantId}/network/exposure/scan": {
    post: {
      tags: ["Network Posture"],
      operationId: "scanTenantNetworkExposure",
      summary: "Probe ONLY operator-confirmed public addresses for open external management ports (refuses unconfirmed addresses).",
      permission: NETWORK_POSTURE_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: {
        "200": { description: "Exposure scan result." },
        "403": { description: "Address not in confirmed scope.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/network/exposure": {
    get: {
      tags: ["Network Posture"],
      operationId: "listTenantNetworkExposure",
      summary: "List external exposure findings for a tenant.",
      permission: NETWORK_POSTURE_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Exposure findings." } },
    },
  },
  "/tenants/{tenantId}/network/exposure/{findingId}": {
    put: {
      tags: ["Network Posture"],
      operationId: "updateTenantExposureAcceptance",
      summary: "Accept or revoke acceptance of an external exposure finding with a documented reason.",
      permission: NETWORK_POSTURE_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam, findingParam],
      responses: {
        "200": { description: "Updated exposure finding." },
        "404": { description: "Finding not found.", ...errorResponse },
      },
    },
  },
  "/tenants/{tenantId}/network/boundary": {
    get: {
      tags: ["Network Posture"],
      operationId: "getTenantNetworkBoundary",
      summary: "Get the tenant's network boundary description, tagged boundary devices, and diagram artifact reference.",
      permission: NETWORK_POSTURE_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Boundary record." } },
    },
    put: {
      tags: ["Network Posture"],
      operationId: "putTenantNetworkBoundary",
      summary: "Update the tenant's network boundary record and optionally archive a diagram into the Evidence Locker.",
      permission: NETWORK_POSTURE_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [tenantParam],
      responses: { "200": { description: "Saved boundary record." } },
    },
  },
  "/network/firmware-references": {
    get: {
      tags: ["Network Posture"],
      operationId: "listFirmwareReferences",
      summary: "List operator-maintained firmware currency and end-of-support reference entries.",
      permission: NETWORK_POSTURE_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      responses: { "200": { description: "Firmware reference list." } },
    },
    put: {
      tags: ["Network Posture"],
      operationId: "upsertFirmwareReference",
      summary: "Create or update a vendor/model firmware and end-of-support reference entry.",
      permission: NETWORK_POSTURE_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      responses: { "200": { description: "Saved reference." } },
    },
  },
  "/network/firmware-references/{referenceId}": {
    delete: {
      tags: ["Network Posture"],
      operationId: "deleteFirmwareReference",
      summary: "Delete a firmware reference entry.",
      permission: NETWORK_POSTURE_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      parameters: [referenceParam],
      responses: {
        "204": { description: "Deleted." },
        "404": { description: "Reference not found.", ...errorResponse },
      },
    },
  },
} as const;
