// Phase 8: Network & Hypervisor Collector Report Importer (EPIC-047).
//
// Ingests normalized schemaVersion "1.0.0" reports produced by the read-only
// PowerShell collectors (Get-HyperVPosture.ps1, Get-UniFiPosture.ps1,
// Get-FirewallPosture.ps1):
//   - Validates every device and fact row against portal contracts & field limits
//   - Strips secret-named keys recursively from raw payloads as defense-in-depth
//   - Upserts devices (source = "network-collector") with cross-source reconciliation
//   - Records device facts (upgrading matching manual checks -> automated in EPIC-042)
//   - Optionally archives the sanitized report JSON into the Evidence Locker linked
//     to every matching framework control.
import type { EvidenceLinkInput } from "@m365-assess/contracts/evidence";
import {
  isDeviceFactKind,
  isDeviceFactStatus,
  isDeviceKind,
  isDevicePlatform,
  type DeviceFactKind,
  type DeviceFactStatus,
  type DeviceKind,
  type DevicePlatform,
} from "@m365-assess/contracts/fleet-devices";
import type {
  NetworkPostureImportFailure,
  NetworkPostureImportResult,
} from "@m365-assess/contracts/network-posture";
import type { SqliteFleetDevicesRepository } from "@m365-assess/db";
import type { EvidenceBlobStore } from "../evidence/storage.js";
import type { LoadedFrameworkCatalog } from "../frameworks/catalog.js";
import type { EvidenceStore } from "../../routes/evidence.js";
import { AppError, ErrorCodes } from "../../errors.js";

const MAX_DEVICES_PER_REPORT = 2_000;
const MAX_FACTS_PER_REPORT = 10_000;
const MAX_WARNINGS_PER_REPORT = 500;
const SECRET_KEY_PATTERN = /(password|passwd|secret|token|apikey|api_key|privatekey|private_key|passphrase|credential|community|preshared|pre_shared|sharedkey|shared_key|psk)/i;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function clip(value: unknown, maxLen: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

/** Recursively strips secret-named and prototype-pollution keys from arbitrary JSON metadata. */
export function sanitizeCollectorMetadata(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 200).map((item) => sanitizeCollectorMetadata(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(key) || SECRET_KEY_PATTERN.test(key)) continue;
      out[key] = sanitizeCollectorMetadata(val, depth + 1);
    }
    return out;
  }
  return null;
}

function resolveEvidenceLinks(
  checkIds: readonly string[],
  catalogs?: readonly LoadedFrameworkCatalog[],
): EvidenceLinkInput[] {
  const links: EvidenceLinkInput[] = [];
  const seen = new Set<string>();
  const wanted = new Set(checkIds.map((c) => c.toUpperCase()));
  if (wanted.size === 0) return links;

  if (catalogs && catalogs.length > 0) {
    for (const catalog of catalogs) {
      for (const control of catalog.controls) {
        for (const check of control.checks) {
          const cid = check.checkId.toUpperCase();
          if (!wanted.has(cid)) continue;
          const key = `${catalog.meta.frameworkId}::${control.id}::${cid}`;
          if (seen.has(key)) continue;
          seen.add(key);
          links.push({
            frameworkId: catalog.meta.frameworkId,
            controlId: control.id,
            checkId: cid,
            findingId: null,
          });
        }
      }
    }
  }

  return links;
}

export interface ImportNetworkPostureOptions {
  readonly tenantId: string;
  readonly report: Record<string, unknown>;
  readonly fleetRepo: SqliteFleetDevicesRepository;
  readonly evidenceStore?: EvidenceStore;
  readonly evidenceBlobs?: EvidenceBlobStore;
  readonly catalogs?: readonly LoadedFrameworkCatalog[];
  readonly archiveEvidence?: boolean;
  readonly actor: string;
  readonly now: string;
}

export async function importNetworkPostureReport(
  options: ImportNetworkPostureOptions,
): Promise<NetworkPostureImportResult> {
  const { tenantId, report, fleetRepo, actor, now } = options;

  const schemaVersion = clip(report["schemaVersion"], 32) ?? "1.0.0";
  if (schemaVersion !== "1.0.0") {
    throw new AppError(
      ErrorCodes.validationFailed,
      `unsupported network posture report schemaVersion '${schemaVersion}' (expected '1.0.0')`,
      400,
      [{ field: "schemaVersion", reason: "unsupported" }],
    );
  }

  const collectorKind = clip(report["collectorKind"], 64) ?? "other";
  const collectedAt = clip(report["collectedAt"], 64) ?? now;

  const rawDevices = report["devices"];
  if (!Array.isArray(rawDevices)) {
    throw new AppError(
      ErrorCodes.validationFailed,
      "report.devices must be an array",
      400,
      [{ field: "devices", reason: "invalid" }],
    );
  }
  if (rawDevices.length > MAX_DEVICES_PER_REPORT) {
    throw new AppError(
      ErrorCodes.validationFailed,
      `report exceeds maximum of ${MAX_DEVICES_PER_REPORT} devices`,
      400,
      [{ field: "devices", reason: "too_large" }],
    );
  }

  const rawFacts = report["facts"] ?? [];
  if (!Array.isArray(rawFacts)) {
    throw new AppError(
      ErrorCodes.validationFailed,
      "report.facts must be an array",
      400,
      [{ field: "facts", reason: "invalid" }],
    );
  }
  if (rawFacts.length > MAX_FACTS_PER_REPORT) {
    throw new AppError(
      ErrorCodes.validationFailed,
      `report exceeds maximum of ${MAX_FACTS_PER_REPORT} facts`,
      400,
      [{ field: "facts", reason: "too_large" }],
    );
  }

  const rawWarnings = Array.isArray(report["warnings"]) ? report["warnings"] : [];
  const warnings: string[] = rawWarnings
    .slice(0, MAX_WARNINGS_PER_REPORT)
    .map((w) => (typeof w === "string" ? w.trim() : String(w ?? "").trim()))
    .filter((w) => w.length > 0);

  const failures: NetworkPostureImportFailure[] = [];
  const deviceIdByExternalId = new Map<string, string>();
  const sanitizedDevices: Record<string, unknown>[] = [];
  let devicesUpserted = 0;

  for (const entry of rawDevices) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      failures.push({ externalId: null, checkId: null, reason: "device entry must be an object" });
      continue;
    }
    const row = entry as Record<string, unknown>;
    const externalId = clip(row["externalId"], 255);
    const hostname = clip(row["hostname"], 255);
    const kind = row["kind"];
    const platform = row["platform"];

    if (!externalId) {
      failures.push({ externalId: null, checkId: null, reason: "device is missing externalId" });
      continue;
    }
    if (!hostname) {
      failures.push({ externalId, checkId: null, reason: "device is missing hostname" });
      continue;
    }
    if (!isDeviceKind(kind)) {
      failures.push({ externalId, checkId: null, reason: `invalid device kind '${String(kind)}'` });
      continue;
    }
    if (!isDevicePlatform(platform)) {
      failures.push({ externalId, checkId: null, reason: `invalid device platform '${String(platform)}'` });
      continue;
    }

    const saved = fleetRepo.upsertDeviceFromSource({
      tenantId,
      source: "network-collector",
      externalId,
      externalName: clip(row["externalName"], 255) ?? hostname,
      kind: kind as DeviceKind,
      platform: platform as DevicePlatform,
      hostname,
      serial: clip(row["serial"], 200),
      macAddress: clip(row["macAddress"], 64),
      osName: clip(row["osName"], 200),
      osVersion: clip(row["osVersion"], 200),
      vendor: clip(row["vendor"], 200),
      model: clip(row["model"], 200),
      ipAddress: clip(row["ipAddress"], 100),
      lastSeenAt: clip(row["lastSeenAt"], 64) ?? collectedAt,
      actor,
      timestamp: now,
    });
    deviceIdByExternalId.set(externalId.toLowerCase(), saved.id);
    devicesUpserted++;
    sanitizedDevices.push({
      externalId,
      hostname,
      kind,
      platform,
      serial: saved.serial,
      macAddress: saved.macAddress,
      osName: saved.osName,
      osVersion: saved.osVersion,
      vendor: saved.vendor,
      model: saved.model,
      ipAddress: saved.ipAddress,
      lastSeenAt: saved.lastSeenAt,
    });
  }

  const checkIdsSet = new Set<string>();
  const sanitizedFacts: Record<string, unknown>[] = [];
  let factsRecorded = 0;

  for (const entry of rawFacts) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      failures.push({ externalId: null, checkId: null, reason: "fact entry must be an object" });
      continue;
    }
    const row = entry as Record<string, unknown>;
    const deviceExternalId = clip(row["deviceExternalId"], 255);
    const checkId = clip(row["checkId"], 64)?.toUpperCase() ?? null;
    const factKind = row["factKind"];
    const status = row["status"];
    const summary = clip(row["summary"], 1000);

    if (!deviceExternalId) {
      failures.push({ externalId: null, checkId, reason: "fact is missing deviceExternalId" });
      continue;
    }
    const deviceId = deviceIdByExternalId.get(deviceExternalId.toLowerCase());
    if (!deviceId) {
      failures.push({
        externalId: deviceExternalId,
        checkId,
        reason: `fact references unknown deviceExternalId '${deviceExternalId}'`,
      });
      continue;
    }
    if (!isDeviceFactKind(factKind)) {
      failures.push({ externalId: deviceExternalId, checkId, reason: `invalid factKind '${String(factKind)}'` });
      continue;
    }
    if (!isDeviceFactStatus(status)) {
      failures.push({ externalId: deviceExternalId, checkId, reason: `invalid status '${String(status)}'` });
      continue;
    }
    if (!summary) {
      failures.push({ externalId: deviceExternalId, checkId, reason: "fact is missing summary" });
      continue;
    }

    const sanitizedRaw = sanitizeCollectorMetadata(row["raw"]);
    const rawRecord =
      sanitizedRaw !== null && typeof sanitizedRaw === "object" && !Array.isArray(sanitizedRaw)
        ? (sanitizedRaw as Record<string, unknown>)
        : undefined;

    fleetRepo.recordFact({
      deviceId,
      tenantId,
      factKind: factKind as DeviceFactKind,
      checkId,
      status: status as DeviceFactStatus,
      summary,
      currentValue: clip(row["currentValue"], 500),
      recommendedValue: clip(row["recommendedValue"], 500),
      source: "network-collector",
      observedAt: clip(row["observedAt"], 64) ?? collectedAt,
      expiresAt: clip(row["expiresAt"], 64),
      ...(rawRecord ? { raw: rawRecord } : {}),
    });
    factsRecorded++;
    if (checkId) checkIdsSet.add(checkId);
    sanitizedFacts.push({
      deviceExternalId,
      factKind,
      checkId,
      status,
      summary,
      currentValue: clip(row["currentValue"], 500),
      recommendedValue: clip(row["recommendedValue"], 500),
      observedAt: clip(row["observedAt"], 64) ?? collectedAt,
      raw: sanitizedRaw,
    });
  }

  const checkIdsUpdated = [...checkIdsSet].sort();
  let evidenceArtifactId: string | null = null;

  if (
    options.archiveEvidence !== false &&
    options.evidenceStore &&
    options.evidenceBlobs &&
    (devicesUpserted > 0 || factsRecorded > 0)
  ) {
    const sanitizedPayload = {
      schemaVersion,
      collectorKind,
      collectedAt,
      importedAt: now,
      devices: sanitizedDevices,
      facts: sanitizedFacts,
      warnings,
    };
    const bytes = Buffer.from(JSON.stringify(sanitizedPayload, null, 2), "utf8");
    const stored = await options.evidenceBlobs.putBlob(tenantId, bytes);
    const stamp = now.slice(0, 10);
    const safeKind = collectorKind.replace(/[^a-z0-9_-]/gi, "-").toLowerCase() || "network";
    const links = resolveEvidenceLinks(checkIdsUpdated, options.catalogs);
    const artifact = await options.evidenceStore.createArtifact({
      tenantId,
      filename: `network-posture-${safeKind}-${stamp}.json`,
      title: `Network Posture Collector Report (${collectorKind})`,
      description: `Read-only ${collectorKind} posture report: ${devicesUpserted} device(s), ${factsRecorded} fact(s), checks ${checkIdsUpdated.join(", ") || "none"}.`,
      sha256: stored.sha256,
      mediaType: "application/json",
      sizeBytes: stored.sizeBytes,
      source: "assessment-run",
      sourceRef: `network-collector:${safeKind}`,
      collectedAt,
      collectedBy: actor,
      storageRef: stored.storageRef,
      links,
    });
    evidenceArtifactId = artifact.id;
  }

  return {
    tenantId,
    schemaVersion,
    collectorKind,
    collectedAt,
    devicesUpserted,
    factsRecorded,
    checkIdsUpdated,
    warnings,
    failures,
    evidenceArtifactId,
  };
}
