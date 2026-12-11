import { describe, expect, it } from "vitest";
import { defaultTenantEnvironmentProfile } from "@m365-assess/contracts/environment-profile";
import { SSP_OBJECTIVES } from "@m365-assess/contracts/ssp";
import { buildFrameworkCatalogs } from "./catalog.js";
import { buildFrameworkWorksheet, requiresDualSourceCorroboration } from "./rollup.js";
import { buildSspView } from "../ssp/merge.js";
import { renderSspHtml } from "../ssp/document-html.js";
import { renderSspDocx } from "../ssp/document-docx.js";
import { createSspRoutes } from "../../routes/ssp.js";
import { createFrameworksRoutes } from "../../routes/frameworks.js";
import { createPoliciesPoamRoutes } from "../../routes/policies-poam.js";
import type { RequestContext, Route } from "../../server.js";
import { AppError } from "../../errors.js";
import { ALL_TENANTS } from "../../rbac/scope.js";

function sampleCatalog(frameworkId: string) {
  return buildFrameworkCatalogs({
    frameworkFiles: [
      {
        frameworkId,
        label: frameworkId === "cmmc" ? "CMMC 2.0 Level 2" : "CIS Controls v8",
        version: "1.0",
        controls: { "1": "Group 1", AC: "Access Control" },
      },
    ],
    registryChecks: [
      {
        checkId: "INTUNE-BITLOCKER-001",
        name: "BitLocker Disk Encryption",
        collector: "Intune",
        severity: "High",
        hasAutomatedCheck: true,
        frameworks: {
          [frameworkId]: { controlId: "1.1", title: "Disk Encryption" },
        },
      },
      {
        checkId: "ENTRA-PHYS-001",
        name: "Datacenter Physical Controls",
        collector: "Entra",
        severity: "Medium",
        hasAutomatedCheck: false,
        frameworks: {
          [frameworkId]: { controlId: "1.2", title: "Physical Facility Protection" },
        },
      },
    ],
    manualControls: [],
  })[0]!;
}

describe("2026-12-11 compliance model decisions", () => {
  it("treats inherited control state as distinct and counts it as satisfied in readiness rollups", () => {
    const catalog = sampleCatalog("cis-controls-v8");
    const profile = defaultTenantEnvironmentProfile("t1");
    const ws = buildFrameworkWorksheet({
      catalog,
      tenantId: "t1",
      tenantName: "Contoso",
      environmentProfile: profile,
      runs: [
        {
          run: { id: "r1", finishedAt: "2026-12-11T10:00:00Z", sections: ["Intune"] },
          findings: [
            {
              checkId: "INTUNE-BITLOCKER-001",
              status: "Pass",
              controlName: "BitLocker",
              currentValue: "Encrypted",
              collector: "Intune",
            },
          ],
        },
      ],
      decisions: [
        {
          tenantId: "t1",
          frameworkId: "cis-controls-v8",
          controlId: "1.2",
          decision: "inherited",
          justification: "Inherited from Microsoft 365 datacenters.",
          inheritedProvider: "Microsoft 365 (FedRAMP High)",
          crmReference: "Microsoft 365 CRM §PE.L2-3.10.1",
          evidence: ["msft-crm-2026.pdf"],
          owner: "Security Lead",
          reviewDate: "2027-12-11",
          metadata: {},
          updatedBy: "operator-1",
          updatedAt: "2026-12-11T12:00:00Z",
        },
      ],
      now: "2026-12-11T12:00:00Z",
    });

    const inheritedItem = ws.items.find((i) => i.id === "1.2")!;
    expect(inheritedItem.effectiveStatus).toBe("inherited");
    expect(inheritedItem.decision?.inheritedProvider).toBe("Microsoft 365 (FedRAMP High)");
    expect(inheritedItem.decision?.crmReference).toBe("Microsoft 365 CRM §PE.L2-3.10.1");
    expect(ws.summary.inPlace).toBe(1);
    expect(ws.summary.inherited).toBe(1);
    expect(ws.summary.applicableTotal).toBe(2);
    expect(ws.summary.readinessPercent).toBe(100);
  });

  it("enforces dual-source endpoint corroboration (strictest-fails) for regulated/CMMC clients while allowing Intune-only for standard MSP clients", () => {
    const standardProfile = {
      ...defaultTenantEnvironmentProfile("t-std"),
      regulatedFlags: [],
    };
    const cmmcProfile = {
      ...defaultTenantEnvironmentProfile("t-cmmc"),
      regulatedFlags: ["cmmc" as const],
    };
    const cisCatalog = sampleCatalog("cis-controls-v8");
    const intunePassRun = [
      {
        run: { id: "r1", finishedAt: "2026-12-11T10:00:00Z", sections: ["Intune"] },
        findings: [
          {
            checkId: "INTUNE-BITLOCKER-001",
            status: "Pass",
            controlName: "BitLocker",
            currentValue: "Policy assigned & compliant",
            collector: "Intune",
          },
        ],
      },
    ];

    // 1. Standard client: Intune-only Pass suffices
    expect(requiresDualSourceCorroboration(standardProfile, "cis-controls-v8")).toBe(false);
    const stdWs = buildFrameworkWorksheet({
      catalog: cisCatalog,
      tenantId: "t-std",
      tenantName: "Standard MSP",
      environmentProfile: standardProfile,
      runs: intunePassRun,
      decisions: [],
      now: "2026-12-11T12:00:00Z",
    });
    const stdItem = stdWs.items.find((i) => i.id === "1.1")!;
    expect(stdWs.corroborationMode).toBe("standard");
    expect(stdItem.effectiveStatus).toBe("in-place");
    expect(stdItem.checks[0]?.corroboration?.status).toBe("intune-only-ok");

    // 2. Regulated CMMC client: Intune-only Pass requires on-device corroboration -> degrades to Review / needs-decision
    expect(requiresDualSourceCorroboration(cmmcProfile, "cis-controls-v8")).toBe(true);
    const missingAgentWs = buildFrameworkWorksheet({
      catalog: cisCatalog,
      tenantId: "t-cmmc",
      tenantName: "Defense Contractor",
      environmentProfile: cmmcProfile,
      runs: intunePassRun,
      decisions: [],
      now: "2026-12-11T12:00:00Z",
    });
    const missingItem = missingAgentWs.items.find((i) => i.id === "1.1")!;
    expect(missingAgentWs.corroborationMode).toBe("regulated-strictest-fails");
    expect(missingItem.effectiveStatus).toBe("needs-decision");
    expect(missingItem.checks[0]?.corroboration?.status).toBe("missing-on-device");

    // 3. Regulated CMMC client with Intune Pass + Agent Fail -> strictest-fails => failed (conflict)
    const conflictWs = buildFrameworkWorksheet({
      catalog: cisCatalog,
      tenantId: "t-cmmc",
      tenantName: "Defense Contractor",
      environmentProfile: cmmcProfile,
      runs: intunePassRun,
      deviceFindings: [
        {
          checkId: "INTUNE-BITLOCKER-001",
          status: "Fail",
          source: "agent",
          collector: "PortalAgent",
          setting: "BitLocker",
          currentValue: "2/10 devices have BitLocker suspended",
          recommendedValue: "All devices encrypted",
          collectedAt: "2026-12-11T11:30:00Z",
          deviceCount: 10,
          passingDevices: 8,
          failingDevices: 2,
          staleDevices: 0,
          sampleFailures: ["WS-04: BitLocker suspended"],
        },
      ],
      decisions: [],
      now: "2026-12-11T12:00:00Z",
    });
    const conflictItem = conflictWs.items.find((i) => i.id === "1.1")!;
    expect(conflictItem.effectiveStatus).toBe("failed");
    expect(conflictItem.checks[0]?.corroboration?.status).toBe("conflict");

    // 4. Regulated CMMC client with Intune Pass + Agent Pass -> corroborated => in-place
    const corroboratedWs = buildFrameworkWorksheet({
      catalog: cisCatalog,
      tenantId: "t-cmmc",
      tenantName: "Defense Contractor",
      environmentProfile: cmmcProfile,
      runs: intunePassRun,
      deviceFindings: [
        {
          checkId: "INTUNE-BITLOCKER-001",
          status: "Pass",
          source: "agent",
          collector: "PortalAgent",
          setting: "BitLocker",
          currentValue: "10/10 devices passing",
          recommendedValue: "All devices encrypted",
          collectedAt: "2026-12-11T11:30:00Z",
          deviceCount: 10,
          passingDevices: 10,
          failingDevices: 0,
          staleDevices: 0,
          sampleFailures: [],
        },
      ],
      decisions: [],
      now: "2026-12-11T12:00:00Z",
    });
    const corroboratedItem = corroboratedWs.items.find((i) => i.id === "1.1")!;
    expect(corroboratedItem.effectiveStatus).toBe("in-place");
    expect(corroboratedItem.checks[0]?.corroboration?.status).toBe("corroborated");
  });

  it("tracks all 320 NIST SP 800-171A objectives in SSP view, enforces all-or-nothing rollup, and exports them to HTML and DOCX", () => {
    const view = buildSspView({
      tenantId: "t-cmmc",
      tenantName: "Defense Contractor",
      practiceChecks: new Map([["3.1.2", ["ENTRA-RBAC-001"]]]),
      findings: [
        {
          checkId: "ENTRA-RBAC-001",
          status: "Pass",
          controlName: "RBAC Least Privilege",
          currentValue: "Pass",
        },
      ],
      runId: "run-1",
      responses: [],
      objectiveResponses: [
        // Mark all 2 objectives of 3.1.2, with [b] not-met -> should block automated Pass under all-or-nothing rule
        {
          tenantId: "t-cmmc",
          objectiveId: "3.1.2[a]",
          practiceId: "3.1.2",
          status: "met",
          notes: "Functions defined in RBAC matrix",
          evidence: ["rbac-matrix.xlsx"],
          assessedBy: "assessor-1",
          assessedAt: "2026-12-11T12:00:00Z",
          updatedBy: "assessor-1",
          updatedAt: "2026-12-11T12:00:00Z",
        },
        {
          tenantId: "t-cmmc",
          objectiveId: "3.1.2[b]",
          practiceId: "3.1.2",
          status: "not-met",
          notes: "Legacy ERP lacks transaction limits",
          evidence: [],
          assessedBy: "assessor-1",
          assessedAt: "2026-12-11T12:00:00Z",
          updatedBy: "assessor-1",
          updatedAt: "2026-12-11T12:00:00Z",
        },
        // Mark single-objective practice 3.4.4 as met -> practice rolls up to implemented
        {
          tenantId: "t-cmmc",
          objectiveId: "3.4.4",
          practiceId: "3.4.4",
          status: "met",
          notes: "CAB security impact checklist reviewed",
          evidence: ["cab-checklist.pdf"],
          assessedBy: "assessor-1",
          assessedAt: "2026-12-11T12:00:00Z",
          updatedBy: "assessor-1",
          updatedAt: "2026-12-11T12:00:00Z",
        },
      ],
      profile: null,
      now: () => "2026-12-11T12:00:00Z",
    });

    expect(view.summary.objectives?.total).toBe(SSP_OBJECTIVES.length);
    expect(view.summary.objectives?.total).toBe(320);
    expect(view.summary.objectives?.met).toBe(2);
    expect(view.summary.objectives?.notMet).toBe(1);

    const p312 = view.practices.find((p) => p.practice.id === "3.1.2")!;
    expect(p312.effectiveStatus).toBe("partially-implemented");
    expect(p312.objectives?.total).toBe(2);
    expect(p312.objectives?.met).toBe(1);
    expect(p312.objectives?.notMet).toBe(1);

    const p344 = view.practices.find((p) => p.practice.id === "3.4.4")!;
    expect(p344.effectiveStatus).toBe("implemented");
    expect(p344.objectives?.total).toBe(1);
    expect(p344.objectives?.met).toBe(1);

    const html = renderSspHtml(view);
    expect(html).toContain("NIST SP 800-171A assessment objectives");
    expect(html).toContain("3.1.2[b]");
    expect(html).toContain("Legacy ERP lacks transaction limits");
    expect(html).toContain("cab-checklist.pdf");

    const docx = renderSspDocx(view);
    expect(docx.byteLength).toBeGreaterThan(1000);
  });

  it("enforces route validation for inherited decisions, 800-171A objectives, and operator-recorded policy approval", async () => {
    const adminCaller = { userId: "op-admin", permissions: ["*"], tenantScope: ALL_TENANTS };
    const ctxOf = (params: Record<string, string>, body?: unknown): RequestContext =>
      ({
        method: "PUT",
        path: "/",
        params,
        query: new URLSearchParams(),
        headers: {},
        body,
      }) as unknown as RequestContext;

    // 1. Frameworks route: inherited requires inheritedProvider
    const storedDecisions = new Map<string, any>();
    const fwRoutes = createFrameworksRoutes({
      store: {
        listDecisions: async () => [...storedDecisions.values()],
        upsertDecision: async (d) => {
          storedDecisions.set(d.controlId, d);
          return d;
        },
        deleteDecision: async (_, __, cid) => storedDecisions.delete(cid),
      },
      runs: { listRuns: async () => [], listFindings: async () => [] },
      getEnvironmentProfile: async (tid) => defaultTenantEnvironmentProfile(tid),
      catalogs: () => [sampleCatalog("cis-controls-v8")],
      resolveCaller: () => adminCaller,
      now: () => "2026-12-11T12:00:00Z",
    });
    const putCtrl = fwRoutes.find((r) => r.method === "PUT" && r.path.endsWith("/:controlId")) as Route;

    await expect(
      putCtrl.handler(ctxOf({ tenantId: "t1", frameworkId: "cis-controls-v8", controlId: "1.2" }, { decision: "inherited" })),
    ).rejects.toThrow(AppError);

    const savedCtrl = await putCtrl.handler(
      ctxOf(
        { tenantId: "t1", frameworkId: "cis-controls-v8", controlId: "1.2" },
        {
          decision: "inherited",
          inheritedProvider: "Microsoft 365",
          crmReference: "CRM §3.10.1",
        },
      ),
    );
    expect(savedCtrl.status).toBe(200);
    expect((savedCtrl.body as any).inheritedProvider).toBe("Microsoft 365");
    expect((savedCtrl.body as any).crmReference).toBe("CRM §3.10.1");

    // 2. SSP objectives routes: PUT single, PUT bulk, DELETE
    const objStore = new Map<string, any>();
    const sspRoutes = createSspRoutes({
      store: {
        getProfile: async () => undefined,
        upsertProfile: async (p) => p,
        listPracticeResponses: async () => [],
        upsertPracticeResponse: async (r) => r,
        deletePracticeResponse: async () => false,
        listObjectiveResponses: async () => [...objStore.values()],
        upsertObjectiveResponse: async (r) => {
          objStore.set(r.objectiveId, r);
          return r;
        },
        deleteObjectiveResponse: async (_, oid) => objStore.delete(oid),
      },
      findings: { latestRunId: async () => null, listFindings: async () => [] },
      practiceChecks: () => new Map(),
      resolveCaller: () => adminCaller,
      now: () => "2026-12-11T12:00:00Z",
    });
    const putObj = sspRoutes.find((r) => r.method === "PUT" && r.path.endsWith("/:objectiveId")) as Route;
    const bulkObj = sspRoutes.find((r) => r.method === "PUT" && r.path.endsWith("/objectives")) as Route;
    const delObj = sspRoutes.find((r) => r.method === "DELETE" && r.path.endsWith("/:objectiveId")) as Route;

    const r1 = await putObj.handler(
      ctxOf(
        { tenantId: "t1", objectiveId: encodeURIComponent("3.1.1[a]") },
        { status: "met", notes: "Verified user directory", evidence: ["entra-users.csv"] },
      ),
    );
    expect(r1.status).toBe(200);
    expect((r1.body as any).response.practiceId).toBe("3.1.1");

    const rBulk = await bulkObj.handler(
      ctxOf({ tenantId: "t1" }, { objectiveIds: ["3.1.1[b]", "3.1.1[c]"], status: "met" }),
    );
    expect(rBulk.status).toBe(200);
    expect((rBulk.body as any).updated).toBe(2);
    expect(objStore.size).toBe(3);

    const rDel = await delObj.handler(ctxOf({ tenantId: "t1", objectiveId: encodeURIComponent("3.1.1[a]") }));
    expect(rDel.status).toBe(204);
    expect(objStore.size).toBe(2);

    // 3. Policies publish route: operator-recorded client approval + inline signed PDF uploaded to Evidence Locker
    const archivedArtifacts: any[] = [];
    let publishedPayload: any = null;
    const policyRoutes = createPoliciesPoamRoutes({
      store: {
        listPolicies: async () => [],
        getPolicy: async () => ({
          id: "pol-1",
          tenantId: "t1",
          templateId: "access-control",
          title: "Access Control Policy",
          category: "Access Control",
          state: "in-review",
          owner: "CISO",
          body: "# Access Control Policy\nAll users must use MFA.",
          currentVersion: 0,
          approvedBy: null,
          approvedAt: null,
          nextReviewDate: "2027-12-11",
          checkIds: ["DOC-AC-001"],
          controls: [{ frameworkId: "cmmc", controlId: "3.1.1" }],
          updatedBy: "op-admin",
          updatedAt: "2026-12-11T11:00:00Z",
          createdAt: "2026-12-11T10:00:00Z",
        }),
        listVersions: async () => [],
        countVersionsByDoc: async () => new Map(),
        createPolicy: async () => { throw new Error("unused"); },
        updatePolicy: async () => undefined,
        publishPolicy: async (input) => {
          publishedPayload = input;
          return {
            document: {
              id: "pol-1",
              tenantId: "t1",
              templateId: "access-control",
              title: "Access Control Policy",
              category: "Access Control",
              state: "published",
              owner: "CISO",
              body: "# Access Control Policy",
              currentVersion: 1,
              approvedBy: input.approvedBy,
              approvedAt: input.approvedAt,
              approvalEvidenceArtifactId: input.approvalEvidenceArtifactId,
              approvalNotes: input.approvalNotes,
              approvedRecordedBy: input.approvedRecordedBy,
              nextReviewDate: input.nextReviewDate,
              checkIds: ["DOC-AC-001"],
              controls: [{ frameworkId: "cmmc", controlId: "3.1.1" }],
              updatedBy: input.actor,
              updatedAt: input.timestamp ?? "2026-12-11T12:00:00Z",
              createdAt: "2026-12-11T10:00:00Z",
            },
            version: {
              id: "ver-1",
              documentId: "pol-1",
              versionNumber: 1,
              body: "# Access Control Policy",
              sha256: input.sha256,
              approvedBy: input.approvedBy,
              approvedAt: input.approvedAt,
              evidenceArtifactId: input.evidenceArtifactId,
              approvalEvidenceArtifactId: input.approvalEvidenceArtifactId,
              approvalNotes: input.approvalNotes,
              approvedRecordedBy: input.approvedRecordedBy,
              createdBy: input.actor,
              createdAt: input.timestamp ?? "2026-12-11T12:00:00Z",
            },
          };
        },
        listPoamItems: async () => [],
        getPoamItem: async () => undefined,
        createPoamItem: async () => { throw new Error("unused"); },
        updatePoamItem: async () => undefined,
      },
      templates: () => [],
      catalogs: () => [sampleCatalog("cmmc")],
      getEnvironmentProfile: async (tid) => defaultTenantEnvironmentProfile(tid),
      runs: { listRuns: async () => [], listFindings: async () => [] },
      decisions: {
        listDecisions: async () => [],
        upsertDecision: async (d) => d,
        deleteDecision: async () => false,
      },
      evidenceStore: {
        createArtifact: async (a: any) => {
          const id = `ev-${archivedArtifacts.length + 1}`;
          archivedArtifacts.push({ id, ...a });
          return { id, ...a } as any;
        },
      } as any,
      evidenceBlobs: {
        putBlob: async (_tid: string, buf: Buffer) => ({
          sha256: "a".repeat(64),
          sizeBytes: buf.byteLength,
          storageRef: "blob://test",
        }),
      } as any,
      resolveCaller: () => adminCaller,
      now: () => "2026-12-11T12:00:00Z",
    });

    const pubRoute = policyRoutes.find((r) => r.method === "POST" && r.path.endsWith("/publish")) as Route;
    const pubRes = await pubRoute.handler(
      ctxOf(
        { tenantId: "t1", docId: "pol-1" },
        {
          approvedBy: "Jane Smith, VP Ops",
          approvedAt: "2026-12-11",
          approvalNotes: "Signed PDF emailed by VP Ops",
          approvalEvidenceFile: {
            filename: "access-control-signed-approval.pdf",
            mediaType: "application/pdf",
            contentBase64: Buffer.from("%PDF-1.4 signed approval").toString("base64"),
          },
        },
      ),
    );
    expect(pubRes.status).toBe(200);
    expect(archivedArtifacts).toHaveLength(2);
    expect(archivedArtifacts[0].filename).toBe("access-control-signed-approval.pdf");
    expect(publishedPayload.approvalEvidenceArtifactId).toBe("ev-1");
    expect(publishedPayload.evidenceArtifactId).toBe("ev-2");
    expect(publishedPayload.approvedRecordedBy).toBe("op-admin");
    expect(publishedPayload.approvalNotes).toBe("Signed PDF emailed by VP Ops");
  });
});
