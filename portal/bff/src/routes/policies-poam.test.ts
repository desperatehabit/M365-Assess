import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { defaultTenantEnvironmentProfile } from "@m365-assess/contracts/environment-profile";
import type {
  PoamItemRecord,
  PoamLibraryView,
  PoliciesLibraryView,
  PolicyDocumentRecord,
  PolicyVersionRecord,
} from "@m365-assess/contracts/policies";
import { loadAllFrameworkCatalogs } from "../domain/frameworks/catalog.js";
import { loadPolicyTemplates } from "../domain/policies/templates.js";
import { ALL_TENANTS } from "../rbac/scope.js";
import type { Caller } from "../rbac/authorize.js";
import { buildServer, type RequestContext, type Route } from "../server.js";
import {
  POAM_EXPORT_PATH,
  POAM_ITEM_PATH,
  POAM_LIST_PATH,
  POAM_PROPOSE_PATH,
  POLICIES_GENERATE_SET_PATH,
  POLICIES_LIST_PATH,
  POLICIES_PERMISSIONS,
  POLICY_EXPORT_PATH,
  POLICY_PUBLISH_PATH,
  POLICY_TEMPLATES_PATH,
  createPoliciesPoamRoutes,
  type PoliciesPoamStore,
} from "./policies-poam.js";

function memoryPoliciesStore(): PoliciesPoamStore {
  const docs = new Map<string, PolicyDocumentRecord>();
  const versions = new Map<string, PolicyVersionRecord[]>();
  const poams = new Map<string, PoamItemRecord>();
  let seq = 1;

  return {
    async listPolicies(tenantId) {
      return [...docs.values()].filter((d) => d.tenantId === tenantId);
    },
    async getPolicy(tenantId, docId) {
      const d = docs.get(docId);
      return d && d.tenantId === tenantId ? d : undefined;
    },
    async listVersions(documentId) {
      return versions.get(documentId) ?? [];
    },
    async countVersionsByDoc(tenantId) {
      const m = new Map<string, number>();
      for (const d of docs.values()) {
        if (d.tenantId === tenantId) m.set(d.id, (versions.get(d.id) ?? []).length);
      }
      return m;
    },
    async createPolicy(input) {
      const id = `doc-${seq++}`;
      const ts = input.timestamp ?? "2026-12-09T12:00:00.000Z";
      const rec: PolicyDocumentRecord = {
        id,
        tenantId: input.tenantId,
        templateId: input.templateId,
        title: input.title,
        category: input.category,
        state: "draft",
        owner: input.owner,
        body: input.body,
        currentVersion: 0,
        approvedBy: null,
        approvedAt: null,
        nextReviewDate: input.nextReviewDate,
        checkIds: [...input.checkIds],
        controls: [...input.controls],
        updatedBy: input.actor,
        updatedAt: ts,
        createdAt: ts,
      };
      docs.set(id, rec);
      return rec;
    },
    async updatePolicy(input) {
      const cur = docs.get(input.docId);
      if (!cur || cur.tenantId !== input.tenantId) return undefined;
      const next: PolicyDocumentRecord = {
        ...cur,
        title: input.title ?? cur.title,
        category: input.category ?? cur.category,
        state: input.state ?? cur.state,
        owner: input.owner !== undefined ? input.owner : cur.owner,
        body: input.body ?? cur.body,
        nextReviewDate: input.nextReviewDate !== undefined ? input.nextReviewDate : cur.nextReviewDate,
        controls: input.controls !== undefined ? [...input.controls] : cur.controls,
        updatedBy: input.actor,
        updatedAt: input.timestamp ?? "2026-12-09T12:00:00.000Z",
      };
      docs.set(next.id, next);
      return next;
    },
    async publishPolicy(input) {
      const cur = docs.get(input.docId);
      if (!cur || cur.tenantId !== input.tenantId) return undefined;
      const nextVer = cur.currentVersion + 1;
      const ts = input.timestamp ?? "2026-12-09T12:00:00.000Z";
      const ver: PolicyVersionRecord = {
        id: `ver-${seq++}`,
        documentId: cur.id,
        versionNumber: nextVer,
        body: cur.body,
        sha256: input.sha256,
        approvedBy: input.approvedBy,
        approvedAt: input.approvedAt,
        evidenceArtifactId: input.evidenceArtifactId,
        createdBy: input.actor,
        createdAt: ts,
      };
      const nextDoc: PolicyDocumentRecord = {
        ...cur,
        state: "published",
        currentVersion: nextVer,
        approvedBy: input.approvedBy,
        approvedAt: input.approvedAt,
        nextReviewDate: input.nextReviewDate,
        updatedBy: input.actor,
        updatedAt: ts,
      };
      docs.set(cur.id, nextDoc);
      versions.set(cur.id, [ver, ...(versions.get(cur.id) ?? [])]);
      return { document: nextDoc, version: ver };
    },
    async listPoamItems(tenantId) {
      return [...poams.values()].filter((p) => p.tenantId === tenantId);
    },
    async getPoamItem(tenantId, itemId) {
      const p = poams.get(itemId);
      return p && p.tenantId === tenantId ? p : undefined;
    },
    async createPoamItem(input) {
      const id = `poam-${seq++}`;
      const ts = input.timestamp ?? "2026-12-09T12:00:00.000Z";
      const rec: PoamItemRecord = {
        id,
        tenantId: input.tenantId,
        frameworkId: input.frameworkId,
        controlId: input.controlId,
        controlTitle: input.controlTitle,
        weakness: input.weakness,
        remediationPlan: input.remediationPlan,
        severity: input.severity,
        state: "open",
        owner: input.owner,
        dueDate: input.dueDate,
        remediationPlanId: input.remediationPlanId ?? null,
        evidenceArtifactId: null,
        closedAt: null,
        closedBy: null,
        milestones: (input.milestones ?? []).map((m, idx) => ({
          id: `ms-${idx + 1}`,
          itemId: id,
          description: m.description,
          dueDate: m.dueDate ?? null,
          doneAt: null,
        })),
        createdBy: input.actor,
        createdAt: ts,
        updatedBy: input.actor,
        updatedAt: ts,
      };
      poams.set(id, rec);
      return rec;
    },
    async updatePoamItem(input) {
      const cur = poams.get(input.itemId);
      if (!cur || cur.tenantId !== input.tenantId) return undefined;
      const next: PoamItemRecord = {
        ...cur,
        weakness: input.weakness ?? cur.weakness,
        remediationPlan: input.remediationPlan ?? cur.remediationPlan,
        severity: input.severity ?? cur.severity,
        state: input.state ?? cur.state,
        owner: input.owner !== undefined ? input.owner : cur.owner,
        dueDate: input.dueDate !== undefined ? input.dueDate : cur.dueDate,
        closedAt: input.state === "closed" ? "2026-12-09T12:00:00.000Z" : cur.closedAt,
        closedBy: input.state === "closed" ? input.actor : cur.closedBy,
        updatedBy: input.actor,
        updatedAt: input.timestamp ?? "2026-12-09T12:00:00.000Z",
      };
      poams.set(next.id, next);
      return next;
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

describe("policies & poam routes", () => {
  const caller: Caller = {
    roles: ["admin"],
    userId: "op-1",
    permissions: [POLICIES_PERMISSIONS.read, POLICIES_PERMISSIONS.write],
    tenantScope: ALL_TENANTS,
  };

  it("generates policy set, publishes immutable version, exports DOCX, proposes POA&M items, and exports POA&M CSV", async () => {
    const store = memoryPoliciesStore();
    const routes = createPoliciesPoamRoutes({
      store,
      templates: () => loadPolicyTemplates(),
      catalogs: () => loadAllFrameworkCatalogs(),
      getEnvironmentProfile: async (tenantId) => defaultTenantEnvironmentProfile(tenantId),
      getTenantInfo: async () => ({ displayName: "Contoso Health", defaultDomain: "contoso.example" }),
      runs: {
        listRuns: async () => [{ id: "run-1", finishedAt: "2026-12-09T10:00:00.000Z", sections: ["Endpoint"] }],
        listFindings: async () => [
          { checkId: "WIN-DISK-001.1", status: "Fail", controlName: "BitLocker", currentValue: "Disabled" },
        ],
      },
      decisions: {
        listDecisions: async () => [],
        upsertDecision: async (d) => d,
        deleteDecision: async () => false,
      },
      resolveCaller: () => caller,
      now: () => "2026-12-09T12:00:00.000Z",
    });

    const tplRes = await findHandler(routes, "GET", POLICY_TEMPLATES_PATH)(ctx({}));
    expect(tplRes.status).toBe(200);
    expect((tplRes.body as { items: unknown[] }).items.length).toBeGreaterThanOrEqual(20);

    // Generate starter set (subset of 2)
    const genRes = await findHandler(routes, "POST", POLICIES_GENERATE_SET_PATH)(
      ctx({ tenantId: "t-1" }, { securityOfficer: "Alex Rivera", templateIds: ["incident-response-plan", "access-control-policy"] }),
    );
    expect(genRes.status).toBe(201);
    const createdDocs = (genRes.body as { items: PolicyDocumentRecord[] }).items;
    expect(createdDocs).toHaveLength(2);
    expect(createdDocs[0]!.body).toContain("Contoso Health");

    // Publish first policy
    const pubRes = await findHandler(routes, "POST", POLICY_PUBLISH_PATH)(
      ctx({ tenantId: "t-1", docId: createdDocs[0]!.id }, { approvedBy: "CEO Jane", approvedAt: "2026-12-09" }),
    );
    expect(pubRes.status).toBe(200);

    const listRes = await findHandler(routes, "GET", POLICIES_LIST_PATH)(ctx({ tenantId: "t-1" }));
    expect((listRes.body as PoliciesLibraryView).summary.published).toBe(1);

    // Export DOCX
    const docxRes = await findHandler(routes, "GET", POLICY_EXPORT_PATH)(
      ctx({ tenantId: "t-1", docId: createdDocs[0]!.id }, undefined, "format=docx"),
    );
    expect(docxRes.status).toBe(200);
    expect(docxRes.contentType).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect((docxRes.raw as Buffer).subarray(0, 2).toString("ascii")).toBe("PK");

    // Propose POA&M from failing CIS v8 controls
    const proposeRes = await findHandler(routes, "POST", POAM_PROPOSE_PATH)(
      ctx({ tenantId: "t-1" }, { frameworkId: "cis-controls-v8", owner: "SecOps" }),
    );
    expect(proposeRes.status).toBe(201);
    const createdPoam = (proposeRes.body as { items: PoamItemRecord[] }).items;
    expect(createdPoam.some((i) => i.controlId === "3.6")).toBe(true);

    // Close first POA&M item
    const closeRes = await findHandler(routes, "PUT", POAM_ITEM_PATH)(
      ctx({ tenantId: "t-1", itemId: createdPoam[0]!.id }, { state: "closed" }),
    );
    expect(closeRes.status).toBe(200);

    const poamList = await findHandler(routes, "GET", POAM_LIST_PATH)(ctx({ tenantId: "t-1" }));
    expect((poamList.body as PoamLibraryView).summary.closed).toBe(1);

    const csvRes = await findHandler(routes, "GET", POAM_EXPORT_PATH)(ctx({ tenantId: "t-1" }, undefined, "format=csv"));
    expect(csvRes.status).toBe(200);
    expect(csvRes.contentType).toBe("text/csv; charset=utf-8");
    expect(String(csvRes.raw)).toContain("cis-controls-v8");

    // End-to-end HTTP server verification (ensures server.ts streams raw DOCX/HTML/MD/CSV, not JSON)
    const server = buildServer({ routes });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const port = (server.address() as AddressInfo).port;
      const docId = createdDocs[0]!.id;

      const polDocx = await fetch(`http://127.0.0.1:${port}/v1/tenants/t-1/policies/${docId}/export?format=docx`);
      expect(polDocx.status).toBe(200);
      expect(polDocx.headers.get("content-type")).toBe(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      );
      const polDocxBuf = Buffer.from(await polDocx.arrayBuffer());
      expect(polDocxBuf.subarray(0, 2).toString("ascii")).toBe("PK");

      const polHtml = await fetch(`http://127.0.0.1:${port}/v1/tenants/t-1/policies/${docId}/export?format=html`);
      expect(polHtml.status).toBe(200);
      expect(polHtml.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(await polHtml.text()).toContain("Contoso Health");

      const polMd = await fetch(`http://127.0.0.1:${port}/v1/tenants/t-1/policies/${docId}/export?format=md`);
      expect(polMd.status).toBe(200);
      expect(polMd.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
      expect(await polMd.text()).toContain("Contoso Health");

      const poamCsv = await fetch(`http://127.0.0.1:${port}/v1/tenants/t-1/poam/export?format=csv`);
      expect(poamCsv.status).toBe(200);
      expect(poamCsv.headers.get("content-type")).toBe("text/csv; charset=utf-8");
      expect(await poamCsv.text()).toContain("cis-controls-v8");

      const poamDocx = await fetch(`http://127.0.0.1:${port}/v1/tenants/t-1/poam/export?format=docx`);
      expect(poamDocx.status).toBe(200);
      expect(poamDocx.headers.get("content-type")).toBe(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      );
      const poamDocxBuf = Buffer.from(await poamDocx.arrayBuffer());
      expect(poamDocxBuf.subarray(0, 2).toString("ascii")).toBe("PK");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
