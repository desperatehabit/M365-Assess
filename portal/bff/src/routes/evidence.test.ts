import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import type {
  EvidenceArtifactRecord,
  EvidenceExportRecord,
  EvidenceLibraryView,
  EvidencePolicyRecord,
  EvidenceSource,
} from "@m365-assess/contracts/evidence";
import { createMemoryEvidenceBlobStore } from "../domain/evidence/storage.js";
import { loadAllFrameworkCatalogs } from "../domain/frameworks/catalog.js";
import { ALL_TENANTS } from "../rbac/scope.js";
import type { Caller } from "../rbac/authorize.js";
import { buildServer, type RequestContext, type Route } from "../server.js";
import {
  EVIDENCE_ARTIFACT_PATH,
  EVIDENCE_COLLECT_PATH,
  EVIDENCE_EXPORTS_PATH,
  EVIDENCE_EXPORT_DOWNLOAD_PATH,
  EVIDENCE_LIBRARY_PATH,
  EVIDENCE_PERMISSIONS,
  EVIDENCE_POLICY_PATH,
  createEvidenceRoutes,
  type EvidenceStore,
} from "./evidence.js";

function memoryEvidenceStore(): EvidenceStore {
  const artifacts: EvidenceArtifactRecord[] = [];
  const policies = new Map<string, EvidencePolicyRecord>();
  const exportsList: EvidenceExportRecord[] = [];
  let seq = 1;

  return {
    async createArtifact(input) {
      const id = `art-${seq++}`;
      const rec: EvidenceArtifactRecord = {
        id,
        tenantId: input.tenantId,
        filename: input.filename,
        title: input.title,
        description: input.description,
        sha256: input.sha256,
        mediaType: input.mediaType,
        sizeBytes: input.sizeBytes,
        source: input.source as EvidenceSource,
        sourceRef: input.sourceRef,
        collectedAt: input.collectedAt ?? "2026-12-08T12:00:00.000Z",
        collectedBy: input.collectedBy,
        storageRef: input.storageRef,
        links: input.links.map((l) => ({
          artifactId: id,
          frameworkId: l.frameworkId,
          controlId: l.controlId,
          checkId: l.checkId ?? null,
          findingId: l.findingId ?? null,
        })),
      };
      artifacts.unshift(rec);
      return rec;
    },
    async addLinks(tenantId, artifactId, links) {
      const idx = artifacts.findIndex((a) => a.tenantId === tenantId && a.id === artifactId);
      if (idx < 0) return undefined;
      const cur = artifacts[idx]!;
      const merged = [...cur.links];
      for (const l of links) {
        if (!merged.some((x) => x.frameworkId === l.frameworkId && x.controlId === l.controlId)) {
          merged.push({
            artifactId,
            frameworkId: l.frameworkId,
            controlId: l.controlId,
            checkId: l.checkId ?? null,
            findingId: l.findingId ?? null,
          });
        }
      }
      const next = { ...cur, links: merged };
      artifacts[idx] = next;
      return next;
    },
    async getArtifact(tenantId, artifactId) {
      return artifacts.find((a) => a.tenantId === tenantId && a.id === artifactId);
    },
    async findArtifactByHashAndSource(tenantId, sha256, source, sourceRef) {
      return artifacts.find(
        (a) => a.tenantId === tenantId && a.sha256 === sha256 && a.source === source && a.sourceRef === sourceRef,
      );
    },
    async listArtifacts(tenantId, filter = {}) {
      return artifacts.filter((a) => {
        if (a.tenantId !== tenantId) return false;
        if (filter.source && a.source !== filter.source) return false;
        if (filter.frameworkId && !a.links.some((l) => l.frameworkId === filter.frameworkId)) return false;
        if (filter.controlId && !a.links.some((l) => l.controlId === filter.controlId)) return false;
        return true;
      });
    },
    async listPolicies(tenantId) {
      return [...policies.values()].filter((p) => p.tenantId === tenantId);
    },
    async upsertPolicy(input) {
      const rec: EvidencePolicyRecord = {
        tenantId: input.tenantId,
        frameworkId: input.frameworkId,
        controlId: input.controlId,
        intervalDays: input.intervalDays,
        updatedBy: input.actor,
        updatedAt: input.updatedAt ?? "2026-12-08T12:00:00.000Z",
      };
      policies.set(`${input.tenantId}::${input.frameworkId}::${input.controlId}`, rec);
      return rec;
    },
    async createExport(input) {
      const rec: EvidenceExportRecord = {
        ...input,
        id: input.id ?? `exp-${seq++}`,
        createdAt: input.createdAt ?? "2026-12-08T12:00:00.000Z",
      };
      exportsList.unshift(rec);
      return rec;
    },
    async getExport(tenantId, exportId) {
      return exportsList.find((e) => e.tenantId === tenantId && e.id === exportId);
    },
    async listExports(tenantId) {
      return exportsList.filter((e) => e.tenantId === tenantId);
    },
  };
}

function findHandler(routes: Route[], method: string, path: string) {
  const match = routes.find((r) => r.method === method && r.path === path);
  if (!match) throw new Error(`Missing route ${method} ${path}`);
  return match.handler;
}

function ctx(params: Record<string, string>, body?: unknown, query?: string): RequestContext {
  return {
    method: "GET",
    url: "/",
    headers: {},
    params,
    query: new URLSearchParams(query ?? ""),
    body,
    correlationId: "corr-1",
  } as unknown as RequestContext;
}

describe("evidence routes", () => {
  const caller: Caller = {
    roles: ["admin"],
    userId: "op-1",
    permissions: [EVIDENCE_PERMISSIONS.read, EVIDENCE_PERMISSIONS.write],
    tenantScope: ALL_TENANTS,
  };

  it("uploads, verifies download, collects from runs, sets freshness policy, and exports a verified ZIP", async () => {
    const store = memoryEvidenceStore();
    const blobs = createMemoryEvidenceBlobStore();
    const routes = createEvidenceRoutes({
      store,
      blobs,
      runs: {
        listRuns: async () => [{ id: "run-11111111", finishedAt: "2026-12-08T10:00:00.000Z", sections: ["Security"] }],
        listFindings: async () => [
          {
            checkId: "WIN-DISK-001.1",
            status: "Pass",
            controlName: "BitLocker Status",
            currentValue: "Encrypted",
          },
        ],
      },
      catalogs: () => loadAllFrameworkCatalogs(),
      tenantName: async () => "Acme Corp",
      resolveCaller: () => caller,
      now: () => "2026-12-08T12:00:00.000Z",
    });

    // 1. Manual upload
    const uploaded = await findHandler(routes, "POST", EVIDENCE_LIBRARY_PATH)(
      ctx(
        { tenantId: "t-1" },
        {
          filename: "sonicwall-fips.txt",
          title: "SonicWall FIPS Mode Verification",
          description: "Verified FIPS 140-3 self-test passed",
          mediaType: "text/plain",
          contentText: "FIPS Mode: Enabled",
          links: [{ frameworkId: "cis-controls-v8", controlId: "12.6", checkId: "NET-FIPS-001" }],
        },
      ),
    );
    expect(uploaded.status).toBe(201);
    const art = uploaded.body as EvidenceArtifactRecord;
    expect(art.sha256).toHaveLength(64);

    // 2. Verified download
    const downloaded = await findHandler(routes, "GET", EVIDENCE_ARTIFACT_PATH)(
      ctx({ tenantId: "t-1", artifactId: art.id }, undefined, "download=1"),
    );
    expect(downloaded.status).toBe(200);
    expect(downloaded.contentType).toBe("text/plain");
    expect((downloaded.raw as Buffer).toString("utf8")).toBe("FIPS Mode: Enabled");
    expect(downloaded.headers?.["X-Evidence-Sha256"]).toBe(art.sha256);

    // 3. Collect from recent runs
    const collected = await findHandler(routes, "POST", EVIDENCE_COLLECT_PATH)(ctx({ tenantId: "t-1" }));
    expect(collected.status).toBe(200);
    expect((collected.body as { createdCount: number }).createdCount).toBe(1);

    // 4. Policy update
    const pol = await findHandler(routes, "PUT", EVIDENCE_POLICY_PATH)(
      ctx({ tenantId: "t-1" }, { frameworkId: "cis-controls-v8", controlId: "12.6", intervalDays: 30 }),
    );
    expect(pol.status).toBe(200);

    // 5. Library view
    const lib = await findHandler(routes, "GET", EVIDENCE_LIBRARY_PATH)(ctx({ tenantId: "t-1" }));
    expect(lib.status).toBe(200);
    const libBody = lib.body as EvidenceLibraryView;
    expect(libBody.summary.totalArtifacts).toBe(2);
    expect(libBody.policies).toHaveLength(1);

    // 6. Export ZIP & download
    const exp = await findHandler(routes, "POST", EVIDENCE_EXPORTS_PATH)(
      ctx({ tenantId: "t-1" }, { frameworkId: "cis-controls-v8", includeSuperseded: true }),
    );
    expect(exp.status).toBe(201);
    const expRec = exp.body as EvidenceExportRecord;
    expect(expRec.artifactCount).toBe(2);

    const expDl = await findHandler(routes, "GET", EVIDENCE_EXPORT_DOWNLOAD_PATH)(
      ctx({ tenantId: "t-1", exportId: expRec.id }),
    );
    expect(expDl.status).toBe(200);
    expect(expDl.contentType).toBe("application/zip");
    expect((expDl.raw as Buffer).subarray(0, 2).toString("ascii")).toBe("PK");

    // 7. End-to-end HTTP server verification (ensures server.ts streams raw bytes, not JSON)
    const server = buildServer({ routes });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const port = (server.address() as AddressInfo).port;
      const artHttp = await fetch(`http://127.0.0.1:${port}/v1/tenants/t-1/evidence/${art.id}?download=1`);
      expect(artHttp.status).toBe(200);
      expect(artHttp.headers.get("content-type")).toBe("text/plain");
      expect(artHttp.headers.get("x-evidence-sha256")).toBe(art.sha256);
      expect(await artHttp.text()).toBe("FIPS Mode: Enabled");

      const zipHttp = await fetch(`http://127.0.0.1:${port}/v1/tenants/t-1/evidence/exports/${expRec.id}`);
      expect(zipHttp.status).toBe(200);
      expect(zipHttp.headers.get("content-type")).toBe("application/zip");
      const zipBuf = Buffer.from(await zipHttp.arrayBuffer());
      expect(zipBuf.length).toBeGreaterThan(100);
      expect(zipBuf.subarray(0, 2).toString("ascii")).toBe("PK");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
