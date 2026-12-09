import { describe, expect, it } from "vitest";
import { defaultTenantEnvironmentProfile } from "@m365-assess/contracts/environment-profile";
import type { PoamItemRecord, PolicyDocumentRecord } from "@m365-assess/contracts/policies";
import { loadAllFrameworkCatalogs } from "../frameworks/catalog.js";
import { buildFrameworkWorksheet } from "../frameworks/rollup.js";
import { renderBlocksDocx } from "../ssp/document-docx.js";
import { renderBlocksHtml } from "../ssp/document-html.js";
import {
  buildDefaultPolicyVariables,
  buildPoamDocBlocks,
  buildPolicyDocBlocks,
  renderPoamCsv,
  substitutePolicyVariables,
} from "./render.js";
import { enrichPoamViews, proposePoamFromWorksheet, publishedPolicyFindings } from "./rollup-bridge.js";
import { loadPolicyTemplates } from "./templates.js";

describe("Phase 9 Policies & POA&M domain", () => {
  it("loads all 20 EPIC-046 policy templates and substitutes client + Environment Profile variables", () => {
    const templates = loadPolicyTemplates();
    expect(templates.length).toBeGreaterThanOrEqual(20);
    const irp = templates.find((t) => t.id === "incident-response-plan")!;
    const isp = templates.find((t) => t.id === "information-security-policy")!;
    expect(irp).toBeDefined();
    expect(isp).toBeDefined();

    const vars = buildDefaultPolicyVariables({
      tenantName: "Contoso Health",
      tenantDomain: "contoso.example",
      environmentProfile: {
        ...defaultTenantEnvironmentProfile("t-1"),
        firewallVendor: "sonicwall-fips",
        networkWirelessVendor: "aruba",
      },
      securityOfficer: "Alex Rivera",
      effectiveDate: "2026-12-09",
    });
    const renderedIrp = substitutePolicyVariables(irp.body, vars);
    expect(renderedIrp).toContain("Contoso Health");
    expect(renderedIrp).toContain("Alex Rivera");

    const renderedIsp = substitutePolicyVariables(isp.body, vars);
    expect(renderedIsp).toContain("Contoso Health");
    expect(renderedIsp).toContain("SonicWall (FIPS mode)");
    expect(renderedIsp).toContain("HP Aruba");
  });

  it("feeds published policies into EPIC-042 rollup as source=policy and degrades overdue reviews", () => {
    const cisV8 = loadAllFrameworkCatalogs().find((c) => c.meta.frameworkId === "cis-controls-v8")!;
    const currentPolicy: PolicyDocumentRecord = {
      id: "doc-ir-1",
      tenantId: "t-1",
      templateId: "incident-response-plan",
      title: "Incident Response Plan",
      category: "Incident Response",
      state: "published",
      owner: "CISO",
      body: "# Incident Response Plan\nApproved",
      currentVersion: 1,
      approvedBy: "Jane Smith",
      approvedAt: "2026-12-01",
      nextReviewDate: "2027-12-01",
      checkIds: ["DOC-IR-001"],
      controls: [{ frameworkId: "cis-controls-v8", controlId: "17.7" }],
      updatedBy: "op-1",
      updatedAt: "2026-12-01T00:00:00.000Z",
      createdAt: "2026-12-01T00:00:00.000Z",
    };

    const viewCurrent = buildFrameworkWorksheet({
      catalog: cisV8,
      tenantId: "t-1",
      tenantName: "Contoso",
      environmentProfile: defaultTenantEnvironmentProfile("t-1"),
      runs: [],
      decisions: [],
      policyFindings: publishedPolicyFindings([currentPolicy], "2026-12-09T00:00:00.000Z"),
      now: "2026-12-09T00:00:00.000Z",
    });
    const sg177 = viewCurrent.items.find((i) => i.id === "17.7")!;
    expect(sg177.effectiveStatus).toBe("in-place");
    expect(sg177.sources).toContain("policy");

    // Overdue review degrades the control so it is no longer green.
    const overduePolicy: PolicyDocumentRecord = { ...currentPolicy, nextReviewDate: "2026-01-01" };
    const viewOverdue = buildFrameworkWorksheet({
      catalog: cisV8,
      tenantId: "t-1",
      tenantName: "Contoso",
      environmentProfile: defaultTenantEnvironmentProfile("t-1"),
      runs: [],
      decisions: [],
      policyFindings: publishedPolicyFindings([overduePolicy], "2026-12-09T00:00:00.000Z"),
      now: "2026-12-09T00:00:00.000Z",
    });
    const sg177Overdue = viewOverdue.items.find((i) => i.id === "17.7")!;
    expect(sg177Overdue.effectiveStatus).not.toBe("in-place");
  });

  it("proposes POA&M items from failing controls, suggests closure when controls pass, and renders DOCX/HTML/CSV", () => {
    const cisV8 = loadAllFrameworkCatalogs().find((c) => c.meta.frameworkId === "cis-controls-v8")!;
    const ws = buildFrameworkWorksheet({
      catalog: cisV8,
      tenantId: "t-1",
      tenantName: "Contoso",
      environmentProfile: defaultTenantEnvironmentProfile("t-1"),
      runs: [
        {
          run: { id: "run-1", finishedAt: "2026-12-09T00:00:00.000Z", sections: ["Endpoint"] },
          findings: [
            { checkId: "WIN-DISK-001.1", status: "Fail", controlName: "BitLocker", currentValue: "Disabled" },
          ],
        },
      ],
      decisions: [],
      now: "2026-12-09T00:00:00.000Z",
    });

    const proposals = proposePoamFromWorksheet(ws, []);
    expect(proposals.some((p) => p.controlId === "3.6")).toBe(true);

    const sampleItem: PoamItemRecord = {
      id: "poam-1",
      tenantId: "t-1",
      frameworkId: "cis-controls-v8",
      controlId: "3.6",
      controlTitle: "Encrypt data on end-user devices",
      weakness: "BitLocker disabled",
      remediationPlan: "Deploy Intune BitLocker policy",
      severity: "high",
      state: "open",
      owner: "SecOps",
      dueDate: "2026-12-01",
      remediationPlanId: null,
      evidenceArtifactId: null,
      closedAt: null,
      closedBy: null,
      milestones: [],
      createdBy: "op-1",
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedBy: "op-1",
      updatedAt: "2026-11-01T00:00:00.000Z",
    };

    const { views, summary } = enrichPoamViews(
      [sampleItem],
      new Set(["cis-controls-v8::3.6"]),
      "2026-12-09T00:00:00.000Z",
    );
    expect(views[0]!.isOverdue).toBe(true);
    expect(views[0]!.daysOverdue).toBe(8);
    expect(views[0]!.closureSuggested).toBe(true);
    expect(summary.overdue).toBe(1);

    const poamBlocks = buildPoamDocBlocks({ tenantId: "t-1", tenantName: "Contoso", summary, items: views });
    expect(renderBlocksHtml(poamBlocks, "POA&M")).toContain("BitLocker disabled");
    expect(renderBlocksDocx(poamBlocks, { title: "POA&M", created: "2026-12-09T00:00:00.000Z" }).subarray(0, 2).toString("ascii")).toBe("PK");
    expect(renderPoamCsv({ tenantId: "t-1", tenantName: "Contoso", summary, items: views })).toContain("BitLocker disabled");

    const policyBlocks = buildPolicyDocBlocks(
      {
        id: "p1",
        tenantId: "t-1",
        templateId: null,
        title: "Access Control Policy",
        category: "Access Control",
        state: "draft",
        owner: "CISO",
        body: "# Access Control Policy\n\n## Purpose\nLeast privilege.",
        currentVersion: 0,
        approvedBy: null,
        approvedAt: null,
        nextReviewDate: null,
        checkIds: [],
        controls: [],
        updatedBy: "op-1",
        updatedAt: "2026-12-09T00:00:00.000Z",
        createdAt: "2026-12-09T00:00:00.000Z",
      },
      "Contoso",
    );
    expect(renderBlocksDocx(policyBlocks, { title: "Access Control Policy", created: "2026-12-09T00:00:00.000Z" }).subarray(0, 2).toString("ascii")).toBe("PK");
  });
});
