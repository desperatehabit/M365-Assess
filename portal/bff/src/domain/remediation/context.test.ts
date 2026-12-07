import { describe, expect, it } from "vitest";
import {
  buildRemediationContextCatalog,
  loadRemediationContextCatalog,
  parseScriptCommentHelp,
  pickerKindForParameter,
} from "./context.js";

describe("remediation context catalog (T-0992)", () => {
  it("parses script .DESCRIPTION (without triage/validation boilerplate) and .PARAMETER blocks", () => {
    const sample = `<#
.SYNOPSIS
    Remediates TEST-001: Example control
.DESCRIPTION
    Restricts external sharing to members of the chosen security group.

    Desired state: External sharing limited to -SecurityGroupId
    Requires: SharePoint Online.

    Everyone outside the group loses the ability to share externally.

    Triage bucket: Needs decision.
    Validation status: UNVALIDATED.
.PARAMETER SecurityGroupId
    Object IDs of the Entra security groups allowed to share externally.
.PARAMETER Mode
    Audit or Enforce.
.EXAMPLE
    PS> ./TEST-001.ps1
#>`;

    const parsed = parseScriptCommentHelp(sample);
    expect(parsed.summary).toContain("Restricts external sharing to members");
    expect(parsed.summary).toContain("Everyone outside the group loses the ability");
    expect(parsed.summary).not.toContain("Triage bucket");
    expect(parsed.summary).not.toContain("Validation status");
    expect(parsed.summary).not.toContain("Requires:");
    expect(parsed.parameters["SecurityGroupId"]).toBe(
      "Object IDs of the Entra security groups allowed to share externally.",
    );
    expect(parsed.parameters["Mode"]).toBe("Audit or Enforce.");
  });

  it("classifies group, user, mailbox, site, and domain parameters for pickers", () => {
    expect(pickerKindForParameter("AssignToGroupId")).toBe("group");
    expect(pickerKindForParameter("SecurityGroupId")).toBe("group");
    expect(pickerKindForParameter("AllowedGroupId")).toBe("group");
    expect(pickerKindForParameter("IncludeGroupId")).toBe("group");
    expect(pickerKindForParameter("BreakGlassAccountId")).toBe("user");
    expect(pickerKindForParameter("OwnerId")).toBe("user");
    expect(pickerKindForParameter("KeepOwnerId")).toBe("user");
    expect(pickerKindForParameter("BreakGlassUpn")).toBe("user-upn");
    expect(pickerKindForParameter("Reviewer")).toBe("user-upn");
    expect(pickerKindForParameter("PriorityUser")).toBe("user-upn");
    expect(pickerKindForParameter("ExcludeMailbox")).toBe("shared-mailbox-upn");
    expect(pickerKindForParameter("AllowMailbox")).toBe("mailbox-upn");
    expect(pickerKindForParameter("AdminAddress")).toBe("mailbox-upn");
    expect(pickerKindForParameter("NotifyAddress")).toBe("mailbox-upn");
    expect(pickerKindForParameter("MonitoredGroup")).toBe("group-mail");
    expect(pickerKindForParameter("ExcludeSiteUrl")).toBe("site-url");
    expect(pickerKindForParameter("SiteUrl")).toBe("site-url");
    expect(pickerKindForParameter("DomainName")).toBe("domain");
    expect(pickerKindForParameter("RecipientDomain")).toBe("domain");
    expect(pickerKindForParameter("SensitiveInformationType")).toBe("sensitive-info-type");
    // External partner domains and free-text enum params stay without a tenant picker
    expect(pickerKindForParameter("AllowedDomain")).toBeNull();
    expect(pickerKindForParameter("BlockedDomain")).toBeNull();
    expect(pickerKindForParameter("Action")).toBeNull();
  });

  it("loads the shipped registry and script help for real checks", () => {
    const catalog = loadRemediationContextCatalog();
    const intune = catalog.get("INTUNE-SECURITY-001.1");
    expect(intune).toBeDefined();
    expect(intune?.checkInfo.name).toBeTruthy();
    expect(intune?.checkInfo.remediationSummary).toContain("Windows compliance policy");
    expect(intune?.parameterDescriptions["AssignToGroupId"]).toContain("group");

    const ca = catalog.get("CA-LEGACYAUTH-001");
    expect(ca?.checkInfo.cisControlId).toBe("5.2.2.3");
    expect(ca?.checkInfo.rationale).toContain("Legacy authentication");
    expect(ca?.checkInfo.impact).toBeTruthy();
    expect(ca?.checkInfo.disruptionRisk).toBe(true);
    expect(ca?.checkInfo.disruptionNote).not.toContain("Sprint 4");

    const bookings = catalog.get("ENTRA-ORGSETTING-004.1");
    expect(bookings?.scriptPreview).toContain("Set-OwaMailboxPolicy -Identity 'OwaMailboxPolicy-Default'");
    expect(bookings?.scriptPreview).toContain("BookingsMailboxCreationEnabled = $false");
    expect(bookings?.scriptPreview).not.toContain(".SYNOPSIS");
    expect(bookings?.scriptPreview).not.toContain("RemediationScriptHelper.ps1");
  });

  it("handles sub-numbered check keys when looking up entries", () => {
    const catalog = buildRemediationContextCatalog([
      {
        checkId: "SPO-SHARING-008",
        name: "Ensure external sharing is restricted by security group",
        collector: "SharePoint",
        impactRating: { severity: "Medium" },
        frameworks: { "cis-m365-v6": { controlId: "7.2.8", profiles: ["E3-L2"] } },
        rationale: "Limits who can share outside the org.",
        impact: "Unrestricted users may share sensitive files externally.",
        effort: { disruptionRisk: true, overrideReason: "Restricts external sharing. Sprint 2: note" },
      },
    ]);
    const entry = catalog.get("SPO-SHARING-008.1");
    expect(entry?.checkInfo.cisControlId).toBe("7.2.8");
    expect(entry?.checkInfo.disruptionNote).toBe("Restricts external sharing.");
  });
});
