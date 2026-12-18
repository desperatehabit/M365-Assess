// Compliance framework IDs as the catalog defines them (src/M365-Assess/controls/frameworks/*.json,
// `frameworkId`). Client Hub per-framework tenant scopes are saved and resolved under these IDs,
// so a hard-coded alias (`cis-m365`, `cmmc-2.0-l2`) would silently never match (T-0998 / MOCK-12).

export interface ComplianceFrameworkOption {
  readonly id: string;
  readonly label: string;
}

/** Frameworks offered for Client Hub tenant-scope overrides, most common first. */
export const CLIENT_SCOPE_FRAMEWORKS: readonly ComplianceFrameworkOption[] = Object.freeze([
  { id: "cmmc", label: "CMMC 2.0 Level 2 (NIST 800-171)" },
  { id: "cis-controls-v8", label: "CIS Controls v8.1 (IG1/IG2/IG3)" },
  { id: "cis-m365-v6", label: "CIS Microsoft 365 Foundations Benchmark v6" },
  { id: "hipaa", label: "HIPAA Security Rule" },
  { id: "pci-dss", label: "PCI DSS v4.0.1" },
  { id: "soc2", label: "SOC 2 Trust Services Criteria" },
  { id: "iso-27001", label: "ISO/IEC 27001:2022" },
  { id: "iso-27002", label: "ISO/IEC 27002:2022" },
  { id: "nist-800-53", label: "NIST SP 800-53 Rev 5" },
  { id: "nist-csf", label: "NIST Cybersecurity Framework 2.0" },
  { id: "fedramp", label: "FedRAMP Rev 5" },
  { id: "cisa-scuba", label: "CISA SCuBA" },
  { id: "essential-eight", label: "ASD Essential Eight" },
  { id: "stig", label: "DISA STIG" },
  { id: "mitre-attack", label: "MITRE ATT&CK" },
]);
