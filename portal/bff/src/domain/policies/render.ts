// Policy variable substitution and Word / HTML / CSV rendering for Policies & POA&M (EPIC-046).
import {
  ENDPOINT_MANAGEMENT_LABELS,
  FIREWALL_VENDOR_LABELS,
  HYPERVISOR_VENDOR_LABELS,
  NETWORK_WIRELESS_VENDOR_LABELS,
  type TenantEnvironmentProfile,
} from "@m365-assess/contracts/environment-profile";
import {
  POAM_STATE_LABELS,
  POLICY_STATE_LABELS,
  type PoamLibraryView,
  type PolicyDocumentRecord,
} from "@m365-assess/contracts/policies";
import type { SspBlock } from "../ssp/document-content.js";

export function buildDefaultPolicyVariables(input: {
  readonly tenantName: string | null;
  readonly tenantDomain: string | null;
  readonly environmentProfile: TenantEnvironmentProfile;
  readonly securityOfficer?: string | null;
  readonly effectiveDate?: string;
  readonly reviewCadenceDays?: number;
  readonly customVariables?: Readonly<Record<string, string>>;
}): Record<string, string> {
  const profile = input.environmentProfile;
  const days = input.reviewCadenceDays ?? 365;
  const cadenceLabel = days === 365 ? "12 months (annually)" : `${days} days`;
  return {
    clientName: input.tenantName ?? input.tenantDomain ?? "Client Organization",
    m365TenantDomain: input.tenantDomain ?? "tenant.example",
    effectiveDate: input.effectiveDate ?? new Date().toISOString().slice(0, 10),
    securityOfficer: input.securityOfficer ?? "Information Security Officer",
    reviewCadence: cadenceLabel,
    firewallVendor: FIREWALL_VENDOR_LABELS[profile.firewallVendor],
    networkWirelessVendor: NETWORK_WIRELESS_VENDOR_LABELS[profile.networkWirelessVendor],
    hypervisor: HYPERVISOR_VENDOR_LABELS[profile.hypervisor],
    endpointManagement: ENDPOINT_MANAGEMENT_LABELS[profile.endpointManagement],
    ...(input.customVariables ?? {}),
  };
}

/** Replaces `{{varName}}` placeholders with provided values, leaving unknown placeholders untouched. */
export function substitutePolicyVariables(
  markdown: string,
  variables: Readonly<Record<string, string>>,
): string {
  return markdown.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (match, key: string) => {
    const val = variables[key];
    return val !== undefined ? val : match;
  });
}

/** Converts simple Markdown (headings, bullet/numbered lists, paragraphs) into SspBlock[] for DOCX/HTML export. */
export function markdownToBlocks(markdown: string): SspBlock[] {
  const blocks: SspBlock[] = [];
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let listBuf: string[] = [];
  let paraBuf: string[] = [];

  const flushList = () => {
    if (listBuf.length > 0) {
      blocks.push({ kind: "list", items: [...listBuf] });
      listBuf = [];
    }
  };
  const flushPara = () => {
    if (paraBuf.length > 0) {
      blocks.push({ kind: "paragraph", text: paraBuf.join(" ").trim() });
      paraBuf = [];
    }
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      flushList();
      flushPara();
      continue;
    }
    const hMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (hMatch) {
      flushList();
      flushPara();
      const level = Math.min(3, Math.max(1, hMatch[1]!.length)) as 1 | 2 | 3;
      blocks.push({ kind: "heading", level, text: hMatch[2]!.trim() });
      continue;
    }
    const liMatch = /^(?:[-*]|\d+\.)\s+(.+)$/.exec(line);
    if (liMatch) {
      flushPara();
      listBuf.push(liMatch[1]!.replace(/\*\*(.+?)\*\*/g, "$1").trim());
      continue;
    }
    flushList();
    paraBuf.push(line.replace(/\*\*(.+?)\*\*/g, "$1"));
  }
  flushList();
  flushPara();
  return blocks;
}

export function buildPolicyDocBlocks(doc: PolicyDocumentRecord, tenantName: string | null): SspBlock[] {
  const subtitle: string[] = [
    tenantName ? `Organization: ${tenantName}` : `Tenant: ${doc.tenantId}`,
    `Status: ${POLICY_STATE_LABELS[doc.state]} · Version ${doc.currentVersion || 0}`,
  ];
  const blocks: SspBlock[] = [
    { kind: "title", text: doc.title, subtitle },
    {
      kind: "fields",
      rows: [
        ["Category", doc.category],
        ["Status", POLICY_STATE_LABELS[doc.state]],
        ["Version", doc.currentVersion > 0 ? `v${doc.currentVersion}` : "Draft (unpublished)"],
        ["Owner", doc.owner ?? "Unassigned"],
        ["Approved By", doc.approvedBy ?? "Not yet approved"],
        ["Approved Date", doc.approvedAt ?? "—"],
        ["Next Review Date", doc.nextReviewDate ?? "—"],
        ["Mapped Controls", doc.controls.map((c) => `${c.frameworkId}:${c.controlId}`).join(", ") || "None"],
      ],
    },
    ...markdownToBlocks(doc.body),
  ];
  return blocks;
}

export function buildPoamDocBlocks(view: PoamLibraryView): SspBlock[] {
  const subtitle = [
    view.tenantName ? `Organization: ${view.tenantName}` : `Tenant: ${view.tenantId}`,
    `Generated: ${new Date().toISOString().slice(0, 10)} · ${view.summary.total} item(s)`,
  ];
  const blocks: SspBlock[] = [
    { kind: "title", text: "Plan of Action and Milestones (POA&M)", subtitle },
    {
      kind: "fields",
      rows: [
        ["Total Items", String(view.summary.total)],
        ["Open / In Progress", String(view.summary.open + view.summary.inProgress)],
        ["Proposed Closure", String(view.summary.proposedClosure)],
        ["Closed", String(view.summary.closed)],
        ["Overdue", String(view.summary.overdue)],
      ],
    },
    { kind: "heading", level: 1, text: "POA&M Register" },
    {
      kind: "table",
      header: ["Framework", "Control", "Severity", "State", "Owner", "Due Date", "Weakness", "Remediation Plan"],
      rows: view.items.map((item) => [
        item.frameworkId,
        item.controlId,
        item.severity.toUpperCase(),
        POAM_STATE_LABELS[item.state],
        item.owner ?? "Unassigned",
        item.dueDate ?? "—",
        item.weakness,
        item.remediationPlan || "—",
      ]),
    },
  ];
  return blocks;
}

function csvCell(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function renderPoamCsv(view: PoamLibraryView): string {
  const header = [
    "Id",
    "Framework",
    "ControlId",
    "ControlTitle",
    "Severity",
    "State",
    "Owner",
    "DueDate",
    "OverdueDays",
    "Weakness",
    "RemediationPlan",
    "MilestonesDone",
    "MilestonesTotal",
    "EvidenceArtifactId",
    "ClosedAt",
  ].join(",");

  const rows = view.items.map((item) => {
    const done = item.milestones.filter((m) => Boolean(m.doneAt)).length;
    return [
      csvCell(item.id),
      csvCell(item.frameworkId),
      csvCell(item.controlId),
      csvCell(item.controlTitle),
      csvCell(item.severity),
      csvCell(item.state),
      csvCell(item.owner),
      csvCell(item.dueDate),
      csvCell(item.daysOverdue),
      csvCell(item.weakness),
      csvCell(item.remediationPlan),
      csvCell(done),
      csvCell(item.milestones.length),
      csvCell(item.evidenceArtifactId),
      csvCell(item.closedAt),
    ].join(",");
  });

  return [header, ...rows].join("\n");
}
