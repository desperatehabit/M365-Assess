// Phase 11: Full Portal Self-Backup & Verified Restore Admin Routes.
//
//   GET  /v1/admin/portal-snapshots                  list stored SQLite + Evidence Locker snapshots
//   POST /v1/admin/portal-snapshots                  create a new consistent portal snapshot
//   POST /v1/admin/portal-snapshots/:snapshotId/verify   re-verify snapshot SQLite + every blob SHA-256
//   GET  /v1/admin/portal-snapshots/:snapshotId/download download verified snapshot ZIP
//
// Strictly restricted to callers with full-fleet tenantScope (`caller.tenantScope.all === true`)
// and backup permissions (`Tenant.Backup.Read` / `Tenant.Backup.ReadWrite`) because snapshots span
// all tenants' SQLite rows and Evidence Locker blobs.
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import {
  PORTAL_SNAPSHOTS_DIR,
  createPortalSnapshot,
  listPortalSnapshots,
  verifyPortalSnapshot,
} from "../backup/portal-snapshot.js";
import { AppError, ErrorCodes } from "../errors.js";
import type { Caller } from "../rbac/authorize.js";
import type { RequestContext, Route, RouteResponse } from "../server.js";

export const PORTAL_SNAPSHOTS_PATH = "/v1/admin/portal-snapshots";
export const PORTAL_SNAPSHOT_VERIFY_PATH = "/v1/admin/portal-snapshots/:snapshotId/verify";
export const PORTAL_SNAPSHOT_DOWNLOAD_PATH = "/v1/admin/portal-snapshots/:snapshotId/download";

export const PORTAL_SNAPSHOT_PERMISSIONS = {
  read: "Tenant.Backup.Read",
  write: "Tenant.Backup.ReadWrite",
} as const;

export interface PortalSnapshotsRouteOptions {
  readonly db: Database.Database;
  readonly artifactRoot: string;
  readonly snapshotsDir?: string;
  readonly instanceVersion: string;
  readonly resolveCaller: (ctx: RequestContext) => Caller | undefined;
  readonly authorize?: (caller: Caller, permission: string) => void | Promise<void>;
  readonly now?: () => string;
}

const SNAPSHOT_ID_PATTERN = /^psnap_[a-zA-Z0-9-]+$/;

function requireGlobalAdmin(options: PortalSnapshotsRouteOptions, ctx: RequestContext): Caller {
  const caller = options.resolveCaller(ctx);
  if (!caller) {
    throw new AppError("request.unauthenticated", "authentication required", 401);
  }
  if (!caller.tenantScope?.all) {
    throw new AppError(
      ErrorCodes.forbidden,
      "full-portal snapshots require global (all-tenants) scope",
      403,
    );
  }
  return caller;
}

async function authorize(
  options: PortalSnapshotsRouteOptions,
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

function requireSnapshotId(ctx: RequestContext): string {
  const raw = ctx.params["snapshotId"]?.trim() ?? "";
  if (!SNAPSHOT_ID_PATTERN.test(raw)) {
    throw new AppError(ErrorCodes.validationFailed, "invalid snapshotId", 400, [
      { field: "snapshotId", reason: "invalid" },
    ]);
  }
  return raw;
}

export function createPortalSnapshotsRoutes(options: PortalSnapshotsRouteOptions): Route[] {
  const snapshotsDir = path.resolve(options.snapshotsDir ?? path.join(options.artifactRoot, PORTAL_SNAPSHOTS_DIR));

  async function handleList(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireGlobalAdmin(options, ctx);
    await authorize(options, caller, PORTAL_SNAPSHOT_PERMISSIONS.read);
    const items = await listPortalSnapshots(snapshotsDir);
    return { status: 200, body: { items } };
  }

  async function handleCreate(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireGlobalAdmin(options, ctx);
    await authorize(options, caller, PORTAL_SNAPSHOT_PERMISSIONS.write);

    const body =
      ctx.body && typeof ctx.body === "object" && !Array.isArray(ctx.body)
        ? (ctx.body as Record<string, unknown>)
        : {};
    const includeExports = body["includeExports"] === true;

    const { summary } = await createPortalSnapshot({
      db: options.db,
      artifactRoot: options.artifactRoot,
      outputDir: snapshotsDir,
      instanceVersion: options.instanceVersion,
      createdBy: caller.userId ?? "system",
      includeExports,
      now: options.now,
    });
    return { status: 201, body: summary };
  }

  async function handleVerify(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireGlobalAdmin(options, ctx);
    await authorize(options, caller, PORTAL_SNAPSHOT_PERMISSIONS.read);
    const snapshotId = requireSnapshotId(ctx);
    const zipPath = path.join(snapshotsDir, `${snapshotId}.zip`);

    let bytes: Buffer;
    try {
      bytes = await fs.readFile(zipPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
        throw new AppError("portal_snapshot.not_found", `portal snapshot '${snapshotId}' not found`, 404);
      }
      throw err;
    }

    const result = verifyPortalSnapshot(bytes);
    return { status: result.valid ? 200 : 422, body: result };
  }

  async function handleDownload(ctx: RequestContext): Promise<RouteResponse> {
    const caller = requireGlobalAdmin(options, ctx);
    await authorize(options, caller, PORTAL_SNAPSHOT_PERMISSIONS.read);
    const snapshotId = requireSnapshotId(ctx);
    const zipPath = path.join(snapshotsDir, `${snapshotId}.zip`);

    let stat;
    try {
      stat = await fs.stat(zipPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
        throw new AppError("portal_snapshot.not_found", `portal snapshot '${snapshotId}' not found`, 404);
      }
      throw err;
    }

    return {
      status: 200,
      headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="${snapshotId}.zip"`,
        "content-length": String(stat.size),
      },
      stream: createReadStream(zipPath),
    };
  }

  return [
    { method: "GET", path: PORTAL_SNAPSHOTS_PATH, handler: handleList },
    { method: "POST", path: PORTAL_SNAPSHOTS_PATH, handler: handleCreate },
    { method: "POST", path: PORTAL_SNAPSHOT_VERIFY_PATH, handler: handleVerify },
    { method: "GET", path: PORTAL_SNAPSHOT_DOWNLOAD_PATH, handler: handleDownload },
  ];
}

const errorResponse = { content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };
const snapshotParam = { name: "snapshotId", in: "path", required: true, schema: { type: "string" } };

export const PORTAL_SNAPSHOTS_OPENAPI = {
  "/admin/portal-snapshots": {
    get: {
      tags: ["Backups & Disaster Recovery"],
      operationId: "listPortalSnapshots",
      summary: "List full portal self-backup snapshots (SQLite DB + Evidence Locker blobs). Requires global scope.",
      permission: PORTAL_SNAPSHOT_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      responses: {
        "200": { description: "List of portal snapshots." },
        "403": { description: "Global admin scope or backup permission required.", ...errorResponse },
      },
    },
    post: {
      tags: ["Backups & Disaster Recovery"],
      operationId: "createPortalSnapshot",
      summary: "Create a consistent WAL-safe SQLite + Evidence Locker self-backup ZIP (excludes OS keystore secrets).",
      permission: PORTAL_SNAPSHOT_PERMISSIONS.write,
      security: [{ bearerAuth: [] }],
      responses: {
        "201": { description: "Portal snapshot created." },
        "403": { description: "Global admin scope or backup permission required.", ...errorResponse },
      },
    },
  },
  "/admin/portal-snapshots/{snapshotId}/verify": {
    post: {
      tags: ["Backups & Disaster Recovery"],
      operationId: "verifyPortalSnapshot",
      summary: "Verify a stored portal snapshot's manifest, SQLite 3 header/SHA-256, and every Evidence Locker blob SHA-256.",
      permission: PORTAL_SNAPSHOT_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [snapshotParam],
      responses: {
        "200": { description: "Snapshot integrity verified." },
        "404": { description: "Snapshot not found.", ...errorResponse },
        "422": { description: "Snapshot integrity verification failed.", ...errorResponse },
      },
    },
  },
  "/admin/portal-snapshots/{snapshotId}/download": {
    get: {
      tags: ["Backups & Disaster Recovery"],
      operationId: "downloadPortalSnapshot",
      summary: "Download a portal self-backup ZIP archive.",
      permission: PORTAL_SNAPSHOT_PERMISSIONS.read,
      security: [{ bearerAuth: [] }],
      parameters: [snapshotParam],
      responses: {
        "200": { description: "Portal snapshot ZIP stream." },
        "404": { description: "Snapshot not found.", ...errorResponse },
      },
    },
  },
} as const;
