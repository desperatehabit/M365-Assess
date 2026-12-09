// Policy Template Library loader (MASTER_PLAN Phase 9, EPIC-046).
//
// Reads the 20 original Markdown policy templates from
// `src/M365-Assess/controls/policy-templates/index.json` when present on disk,
// falling back seamlessly to built-in starter templates matching EPIC-046 §11.5
// so the portal works identically before and after Track B merges.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PolicyTemplateDetail, PolicyTemplateMeta } from "@m365-assess/contracts/policies";

export const DEFAULT_POLICY_TEMPLATES_DIR = fileURLToPath(
  new URL("../../../../../src/M365-Assess/controls/policy-templates", import.meta.url),
);

interface RawIndexEntry {
  id: string;
  title: string;
  category: string;
  version?: string;
  file: string;
  reviewCadenceDays?: number;
  summary?: string;
  variables?: string[];
  checkIds?: string[];
  frameworks?: Record<string, string[]>;
}

interface RawIndexFile {
  schemaVersion?: string;
  provenance?: string;
  templates?: RawIndexEntry[];
}

const DEFAULT_VARS = [
  "clientName",
  "m365TenantDomain",
  "effectiveDate",
  "securityOfficer",
  "reviewCadence",
] as const;

function fallbackBody(title: string, summary: string, category: string): string {
  return [
    `# ${title}`,
    "",
    `**Organization:** {{clientName}} ({{m365TenantDomain}})`,
    `**Policy Owner:** {{securityOfficer}}`,
    `**Category:** ${category}`,
    `**Effective Date:** {{effectiveDate}}`,
    `**Review Cadence:** {{reviewCadence}}`,
    "",
    "## 1. Purpose",
    summary,
    "",
    "## 2. Scope",
    "This policy applies to all {{clientName}} personnel, contractors, Microsoft 365 cloud services, managed endpoints ({{endpointManagement}}), network infrastructure ({{firewallVendor}} / {{networkWirelessVendor}}), and virtualization hosts ({{hypervisor}}).",
    "",
    "## 3. Roles and Responsibilities",
    "- **Security Officer ({{securityOfficer}}):** Maintains this policy, oversees annual reviews, and approves documented exceptions.",
    "- **IT / Managed Service Provider:** Implements technical controls, collects compliance evidence, and escalates policy violations.",
    "- **All Workforce Members:** Follow the requirements of this policy and promptly report suspected security incidents.",
    "",
    "## 4. Policy Statements",
    `- {{clientName}} shall maintain documented standards and technical safeguards supporting ${title}.`,
    "- Configuration changes and administrative access shall follow least privilege and be logged centrally.",
    "- Exceptions require written risk acceptance with compensating controls and an expiration date.",
    "",
    "## 5. Review and Approval",
    "This policy shall be reviewed at least every {{reviewCadence}} and after material architectural or regulatory changes.",
  ].join("\n");
}

const BUILTIN_SPECS: ReadonlyArray<{
  id: string;
  title: string;
  category: string;
  summary: string;
  checkIds: readonly string[];
  frameworks: Readonly<Record<string, readonly string[]>>;
}> = [
  {
    id: "information-security-policy",
    title: "Information Security Policy",
    category: "Governance",
    summary: "Establishes the overarching information security governance program, roles, risk management principles, and compliance obligations for {{clientName}}.",
    checkIds: ["DOC-INV-001"],
    frameworks: { "cis-controls-v8": ["1.1", "3.1"], cmmc: ["AC.L2-3.1.1"], hipaa: ["164.316(a)"], "pci-dss": ["12.1.1"], "nist-800-53": ["PL-1"], soc2: ["CC1.1"], "iso-27001": ["5.1"] },
  },
  {
    id: "access-control-policy",
    title: "Access Control Policy",
    category: "Access Control",
    summary: "Defines least-privilege access provisioning, remote access controls, role-based access, and timely deprovisioning across cloud and on-premises assets.",
    checkIds: [],
    frameworks: { "cis-controls-v8": ["5.4", "6.1", "6.2"], cmmc: ["AC.L2-3.1.1", "AC.L2-3.1.5"], hipaa: ["164.312(a)(1)"], "pci-dss": ["7.1.1", "7.2.2"], "nist-800-53": ["AC-1"], soc2: ["CC6.1"], "iso-27001": ["5.15"] },
  },
  {
    id: "identification-authentication-policy",
    title: "Identification and Authentication Policy",
    category: "Identity",
    summary: "Establishes multi-factor authentication, passwordless/strong credential requirements, and account lifecycle standards.",
    checkIds: [],
    frameworks: { "cis-controls-v8": ["5.1", "6.3", "6.4", "6.5"], cmmc: ["IA.L2-3.5.1", "IA.L2-3.5.3"], hipaa: ["164.312(d)"], "pci-dss": ["8.1.1", "8.4.2"], "nist-800-53": ["IA-1"], soc2: ["CC6.1"], "iso-27001": ["5.16"] },
  },
  {
    id: "acceptable-use-policy",
    title: "Acceptable Use Policy",
    category: "Workforce",
    summary: "Defines authorized and prohibited uses of {{clientName}} devices, Microsoft 365 accounts, networks, and data.",
    checkIds: [],
    frameworks: { "cis-controls-v8": ["14.1"], cmmc: ["AC.L2-3.1.1"], hipaa: ["164.310(b)"], "pci-dss": ["12.2.1"], "nist-800-53": ["PL-4"], soc2: ["CC1.4"], "iso-27001": ["5.10"] },
  },
  {
    id: "security-awareness-training-policy",
    title: "Security Awareness and Training Policy",
    category: "Workforce",
    summary: "Mandates onboarding and annual security awareness training, phishing simulations, and role-based security education.",
    checkIds: ["DOC-TRAIN-001"],
    frameworks: { "cis-controls-v8": ["14.1", "14.2"], cmmc: ["AT.L2-3.2.1", "AT.L2-3.2.2"], hipaa: ["164.308(a)(5)(i)"], "pci-dss": ["12.6.1"], "nist-800-53": ["AT-1", "AT-2"], soc2: ["CC1.4"], "iso-27001": ["6.3"] },
  },
  {
    id: "audit-logging-monitoring-policy",
    title: "Audit Logging and Monitoring Policy",
    category: "Logging & Monitoring",
    summary: "Establishes audit log collection, centralized SIEM retention, time synchronization, and periodic log review standards.",
    checkIds: [],
    frameworks: { "cis-controls-v8": ["8.1", "8.2", "8.9"], cmmc: ["AU.L2-3.3.1", "AU.L2-3.3.2"], hipaa: ["164.312(b)"], "pci-dss": ["10.1.1", "10.2.1"], "nist-800-53": ["AU-1", "AU-2"], soc2: ["CC7.2"], "iso-27001": ["8.15"] },
  },
  {
    id: "configuration-change-management-policy",
    title: "Configuration and Change Management Policy",
    category: "Configuration Management",
    summary: "Establishes hardened baseline standards (CIS Benchmarks / DoD STIG where regulated), asset inventory, and formal change control.",
    checkIds: ["DOC-INV-001"],
    frameworks: { "cis-controls-v8": ["1.1", "2.1", "4.1"], cmmc: ["CM.L2-3.4.1", "CM.L2-3.4.2"], "pci-dss": ["2.1.1", "6.5.1"], "nist-800-53": ["CM-1", "CM-6"], soc2: ["CC8.1"], "iso-27001": ["8.9"] },
  },
  {
    id: "incident-response-plan",
    title: "Incident Response Plan",
    category: "Incident Response",
    summary: "Defines incident detection, triage, containment, eradication, breach notification, escalation contacts, and annual tabletop exercises.",
    checkIds: ["DOC-IR-001"],
    frameworks: { "cis-controls-v8": ["17.1", "17.2", "17.3", "17.7"], cmmc: ["IR.L2-3.6.1", "IR.L2-3.6.3"], hipaa: ["164.308(a)(6)(i)"], "pci-dss": ["12.10.1", "12.10.2"], "nist-800-53": ["IR-1", "IR-3", "IR-8"], soc2: ["CC7.4"], "iso-27001": ["5.24"] },
  },
  {
    id: "system-maintenance-policy",
    title: "System Maintenance Policy",
    category: "Operations",
    summary: "Governs authorized maintenance windows, remote maintenance supervision, tool approval, and patching of endpoints, servers, and network appliances.",
    checkIds: [],
    frameworks: { "cis-controls-v8": ["7.3", "12.1"], cmmc: ["MA.L2-3.7.1", "MA.L2-3.7.2"], "nist-800-53": ["MA-1"], soc2: ["CC7.1"], "iso-27001": ["7.13"] },
  },
  {
    id: "media-protection-disposal-policy",
    title: "Media Protection and Disposal Policy",
    category: "Data Protection",
    summary: "Defines encryption, handling, removable-media restrictions, and cryptographic sanitization/destruction of digital and physical media.",
    checkIds: [],
    frameworks: { "cis-controls-v8": ["3.5", "3.6", "3.9"], cmmc: ["MP.L2-3.8.1", "MP.L2-3.8.3", "MP.L2-3.8.7"], hipaa: ["164.310(d)(1)"], "pci-dss": ["3.5.1", "9.4.6"], "nist-800-53": ["MP-1", "MP-6"], soc2: ["CC6.5"], "iso-27001": ["7.10"] },
  },
  {
    id: "personnel-security-policy",
    title: "Personnel Security Policy",
    category: "Workforce",
    summary: "Establishes background screening, onboarding authorization, role-transfer reviews, and immediate access revocation on termination.",
    checkIds: [],
    frameworks: { "cis-controls-v8": ["5.3", "6.2"], cmmc: ["PS.L2-3.9.1", "PS.L2-3.9.2"], hipaa: ["164.308(a)(3)(i)"], "pci-dss": ["12.7.1"], "nist-800-53": ["PS-1"], soc2: ["CC1.4"], "iso-27001": ["6.1"] },
  },
  {
    id: "physical-protection-policy",
    title: "Physical Protection Policy",
    category: "Physical Security",
    summary: "Defines physical access controls, visitor escort/logging, server closet protection, and environmental safeguards across all client offices.",
    checkIds: [],
    frameworks: { "cis-controls-v8": ["1.1"], cmmc: ["PE.L2-3.10.1", "PE.L2-3.10.3"], hipaa: ["164.310(a)(1)"], "pci-dss": ["9.1.1"], "nist-800-53": ["PE-1"], soc2: ["CC6.4"], "iso-27001": ["7.1"] },
  },
  {
    id: "risk-assessment-management-policy",
    title: "Risk Assessment and Management Policy",
    category: "Risk Management",
    summary: "Establishes periodic risk analyses, vulnerability scanning cadence, risk register tracking, and risk acceptance sign-off.",
    checkIds: ["DOC-PENTEST-001"],
    frameworks: { "cis-controls-v8": ["7.1", "7.5", "7.6"], cmmc: ["RA.L2-3.11.1", "RA.L2-3.11.2"], hipaa: ["164.308(a)(1)(ii)(A)"], "pci-dss": ["12.3.1"], "nist-800-53": ["RA-1", "RA-3"], soc2: ["CC3.2"], "iso-27001": ["5.7"] },
  },
  {
    id: "security-assessment-monitoring-policy",
    title: "Security Assessment and Monitoring Policy",
    category: "Compliance",
    summary: "Defines continuous compliance monitoring, periodic penetration testing, SSP maintenance, and POA&M tracking.",
    checkIds: ["DOC-PENTEST-001"],
    frameworks: { "cis-controls-v8": ["18.1", "18.2"], cmmc: ["CA.L2-3.12.1", "CA.L2-3.12.2", "CA.L2-3.12.3"], hipaa: ["164.308(a)(8)"], "pci-dss": ["11.3.1", "11.4.1"], "nist-800-53": ["CA-1", "CA-2", "CA-5"], soc2: ["CC4.1"], "iso-27001": ["5.35"] },
  },
  {
    id: "system-communications-protection-policy",
    title: "System and Communications Protection Policy",
    category: "Network & Cryptography",
    summary: "Mandates perimeter firewall hardening, VLAN segmentation, wireless security, TLS/VPN encryption, and FIPS cryptography where regulated.",
    checkIds: [],
    frameworks: { "cis-controls-v8": ["3.10", "12.2", "12.6"], cmmc: ["SC.L2-3.13.1", "SC.L2-3.13.11"], hipaa: ["164.312(e)(1)"], "pci-dss": ["1.1.1", "4.2.1"], "nist-800-53": ["SC-1", "SC-7"], soc2: ["CC6.6"], "iso-27001": ["8.20"] },
  },
  {
    id: "system-information-integrity-policy",
    title: "System and Information Integrity Policy",
    category: "Malware & Vulnerability",
    summary: "Establishes flaw remediation SLAs, managed EDR/anti-malware coverage, email filtering, and security alert monitoring.",
    checkIds: [],
    frameworks: { "cis-controls-v8": ["7.2", "9.5", "10.1"], cmmc: ["SI.L2-3.14.1", "SI.L2-3.14.2"], hipaa: ["164.308(a)(5)(ii)(B)"], "pci-dss": ["5.1.1", "6.3.3"], "nist-800-53": ["SI-1", "SI-2", "SI-3"], soc2: ["CC6.8"], "iso-27001": ["8.7", "8.8"] },
  },
  {
    id: "contingency-backup-recovery-policy",
    title: "Contingency, Backup, and Recovery Policy",
    category: "Resilience",
    summary: "Defines automated immutable backups (3-2-1-1-0), RPO/RTO targets, isolated backup credentials, and quarterly restore testing.",
    checkIds: [],
    frameworks: { "cis-controls-v8": ["11.1", "11.2", "11.4", "11.5"], cmmc: ["CP.L2-3.8.9"], hipaa: ["164.308(a)(7)(i)"], "nist-800-53": ["CP-1", "CP-9"], soc2: ["A1.2"], "iso-27001": ["8.13"] },
  },
  {
    id: "third-party-vendor-management-policy",
    title: "Third-Party and Vendor Management Policy",
    category: "Third-Party Risk",
    summary: "Establishes the service provider inventory, BAA/DPA & SOC 2 review requirements, contractual security terms, and vendor offboarding.",
    checkIds: ["DOC-VENDOR-001"],
    frameworks: { "cis-controls-v8": ["15.1", "15.2", "15.4"], cmmc: ["RA.L2-3.11.1"], hipaa: ["164.308(b)(1)"], "pci-dss": ["12.8.1", "12.8.2"], "nist-800-53": ["SA-9", "SR-1"], soc2: ["CC9.2"], "iso-27001": ["5.19"] },
  },
  {
    id: "data-classification-handling-policy",
    title: "Data Classification and Handling Policy",
    category: "Data Protection",
    summary: "Defines sensitivity tiers (Public, Internal, Confidential, Restricted/ePHI/CUI), labeling, retention, and sharing rules.",
    checkIds: [],
    frameworks: { "cis-controls-v8": ["3.1", "3.4", "3.7"], cmmc: ["MP.L2-3.8.4"], hipaa: ["164.514"], "pci-dss": ["3.1.1"], "nist-800-53": ["RA-2"], soc2: ["C1.1"], "iso-27001": ["5.12"] },
  },
  {
    id: "hipaa-privacy-breach-sanctions-policy",
    title: "HIPAA Privacy, Breach Notification, and Sanctions Policy",
    category: "Regulated Privacy",
    summary: "Establishes ePHI minimum-necessary rules, HIPAA Breach Notification timelines (60 days), and workforce sanction procedures for healthcare clients.",
    checkIds: [],
    frameworks: { hipaa: ["164.308(a)(1)(ii)(C)", "164.316(b)(1)", "164.404"], "nist-800-53": ["IR-6", "PS-8"], "iso-27001": ["5.34"] },
  },
];

function buildFallbackTemplates(): PolicyTemplateDetail[] {
  const provenance = "Original M365-Assess redistributable MSP policy starter templates (MIT).";
  return BUILTIN_SPECS.map((spec) => ({
    id: spec.id,
    title: spec.title,
    category: spec.category,
    version: "1.0.0",
    reviewCadenceDays: 365,
    summary: spec.summary,
    variables: [...DEFAULT_VARS, "firewallVendor", "networkWirelessVendor", "hypervisor", "endpointManagement"],
    checkIds: spec.checkIds,
    frameworks: spec.frameworks,
    provenance,
    body: fallbackBody(spec.title, spec.summary, spec.category),
  }));
}

let cachedTemplates: readonly PolicyTemplateDetail[] | undefined;

export function loadPolicyTemplates(dir: string = DEFAULT_POLICY_TEMPLATES_DIR): readonly PolicyTemplateDetail[] {
  if (dir === DEFAULT_POLICY_TEMPLATES_DIR && cachedTemplates) return cachedTemplates;

  const indexPath = path.join(dir, "index.json");
  let templates: PolicyTemplateDetail[] = [];

  if (existsSync(indexPath)) {
    try {
      const parsed = JSON.parse(readFileSync(indexPath, "utf8")) as RawIndexFile;
      const provenance = parsed.provenance ?? "Original M365-Assess redistributable MSP policy templates.";
      for (const entry of parsed.templates ?? []) {
        const mdPath = path.join(dir, entry.file);
        const body = existsSync(mdPath)
          ? readFileSync(mdPath, "utf8")
          : fallbackBody(entry.title, entry.summary ?? "", entry.category);
        templates.push({
          id: entry.id,
          title: entry.title,
          category: entry.category,
          version: entry.version ?? "1.0.0",
          reviewCadenceDays: entry.reviewCadenceDays ?? 365,
          summary: entry.summary ?? "",
          variables: entry.variables ?? [...DEFAULT_VARS],
          checkIds: entry.checkIds ?? [],
          frameworks: entry.frameworks ?? {},
          provenance,
          body,
        });
      }
    } catch {
      templates = [];
    }
  }

  if (templates.length === 0) {
    templates = buildFallbackTemplates();
  }

  if (dir === DEFAULT_POLICY_TEMPLATES_DIR) cachedTemplates = templates;
  return templates;
}

export function stripTemplateBody(t: PolicyTemplateDetail): PolicyTemplateMeta {
  const { body: _body, ...meta } = t;
  return meta;
}
