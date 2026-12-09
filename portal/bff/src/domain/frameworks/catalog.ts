// Unified multi-surface compliance framework catalog loader (MASTER_PLAN Phase 4A/4B).
//
// Reads all 15 shipped framework metadata files (`controls/frameworks/*.json`),
// merges automated M365/Intune checks from `controls/registry.json` with manual-first
// multi-surface controls from `controls/manual-controls.json`, and builds a clean,
// deterministic control catalog per framework.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { compareCisIds } from "@m365-assess/contracts/cis";
import type { EnvironmentSurface, FirewallVendor, RegulatedFlag } from "@m365-assess/contracts/environment-profile";
import type { ControlFindingSource, FrameworkMeta, FrameworkProfileMeta } from "@m365-assess/contracts/frameworks";
import { CIS_V8_SAFEGUARDS, cisV8ProfilesForMinIg } from "./cis-v8-safeguards.js";

export const DEFAULT_CONTROLS_DIR = fileURLToPath(
  new URL("../../../../../src/M365-Assess/controls", import.meta.url),
);

export interface ManualApplicabilityRule {
  readonly requiresSurface?: EnvironmentSurface;
  readonly requiresAnySurface?: readonly EnvironmentSurface[];
  readonly requiresOnPremServers?: boolean;
  readonly requiresHypervisor?: boolean;
  readonly requiresRegulatedFlag?: RegulatedFlag;
  readonly requiresFirewallVendor?: readonly FirewallVendor[];
}

export interface UnifiedCatalogCheck {
  readonly checkId: string;
  readonly name: string;
  readonly surface: EnvironmentSurface;
  readonly defaultSource: ControlFindingSource;
  readonly defaultCollectionMode: "automated" | "manual";
  readonly remediationMode: "auto" | "manual";
  readonly collector: string;
  readonly severity: string;
  readonly applicabilityRule: ManualApplicabilityRule | null;
  readonly verificationSteps: readonly string[];
  readonly evidencePrompt: string | null;
  readonly vendorPlaybooks: Readonly<Record<string, readonly string[]>>;
}

export interface FrameworkCatalogControl {
  readonly id: string;
  readonly title: string;
  readonly groupId: string;
  readonly groupTitle: string;
  readonly profiles: readonly string[];
  readonly checks: readonly UnifiedCatalogCheck[];
  readonly frameworkMeta: Readonly<Record<string, string>>;
}

export interface LoadedFrameworkCatalog {
  readonly meta: FrameworkMeta;
  readonly displayOrder: number;
  readonly registryKey: string;
  readonly groupNames: Readonly<Record<string, string>>;
  readonly controls: readonly FrameworkCatalogControl[];
}

interface RawFrameworkFile {
  frameworkId: string;
  label: string;
  version?: string;
  description?: string;
  totalControls?: number;
  registryKey?: string;
  displayOrder?: number;
  groupLabel?: string;
  scoring?: {
    method?: string;
    profiles?: Record<string, { label?: string; profileKey?: string }>;
  };
  controls?: Record<string, string>;
}

interface RawRegistryCheck {
  checkId?: string;
  name?: string;
  collector?: string;
  severity?: string;
  hasAutomatedCheck?: boolean;
  frameworks?: Record<string, { controlId?: string; title?: string; profiles?: string[] }>;
}

interface RawManualControl {
  checkId: string;
  name: string;
  surface: EnvironmentSurface;
  collectionMode?: "manual" | "automated";
  remediationMode?: "manual" | "auto";
  category?: string;
  severity?: string;
  applicabilityRule?: ManualApplicabilityRule;
  verificationSteps?: string[];
  evidencePrompt?: string;
  vendorPlaybooks?: Record<string, string[]>;
  frameworks?: Record<string, { controlId?: string; title?: string; profiles?: string[] }>;
}

const DEDICATED_ROUTES: Readonly<Record<string, string>> = Object.freeze({
  "cis-m365-v6": "/cis-benchmark",
  cmmc: "/ssp",
});

// HIPAA Addressable implementation specifications (all other 164.308/310/312 specs are Required).
const HIPAA_ADDRESSABLE_SPEC_PREFIXES = [
  "164.308(a)(3)(ii)",
  "164.308(a)(4)(ii)(B)",
  "164.308(a)(4)(ii)(C)",
  "164.308(a)(5)(ii)",
  "164.308(a)(7)(ii)(D)",
  "164.308(a)(7)(ii)(E)",
  "164.310(a)(2)",
  "164.310(d)(2)(iii)",
  "164.310(d)(2)(iv)",
  "164.312(a)(2)(iii)",
  "164.312(a)(2)(iv)",
  "164.312(c)(2)",
  "164.312(e)(2)",
];

function surfaceForRegistryCollector(collector: string): { surface: EnvironmentSurface; source: ControlFindingSource } {
  const normalized = collector.trim().toLowerCase();
  if (normalized === "intune") {
    return { surface: "endpoint-windows", source: "intune" };
  }
  return { surface: "m365", source: "m365" };
}

function deriveGroupId(frameworkId: string, controlId: string): string {
  if (frameworkId === "cis-controls-v8" || frameworkId === "cis-m365-v6" || frameworkId === "pci-dss") {
    return controlId.split(".")[0] ?? controlId;
  }
  if (frameworkId === "cmmc") {
    return controlId.split(".")[0] ?? controlId;
  }
  if (frameworkId === "hipaa") {
    if (controlId.startsWith("164.308")) return "164.308";
    if (controlId.startsWith("164.310")) return "164.310";
    if (controlId.startsWith("164.312")) return "164.312";
    if (controlId.startsWith("164.314")) return "164.314";
    if (controlId.startsWith("164.316")) return "164.316";
    return controlId.split("(")[0] ?? controlId;
  }
  if (frameworkId === "nist-800-53" || frameworkId === "fedramp") {
    return controlId.split("-")[0] ?? controlId;
  }
  if (frameworkId === "nist-csf") {
    return controlId.split(".")[0] ?? controlId;
  }
  if (frameworkId === "soc2") {
    return controlId.split(".")[0] ?? controlId;
  }
  if (frameworkId === "iso-27001" || frameworkId === "iso-27002") {
    return controlId.split(".")[0] ?? controlId;
  }
  if (frameworkId === "essential-eight") {
    return controlId.split("-")[0] ?? controlId;
  }
  if (frameworkId === "cisa-scuba") {
    const parts = controlId.split(".");
    return parts.slice(0, 2).join(".") || controlId;
  }
  if (frameworkId === "stig") {
    return controlId.split("-")[0] ?? controlId;
  }
  return controlId.split(/[.\-]/)[0] ?? controlId;
}

const FALLBACK_GROUP_TITLES: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({
  hipaa: {
    "164.308": "Administrative Safeguards (§164.308)",
    "164.310": "Physical Safeguards (§164.310)",
    "164.312": "Technical Safeguards (§164.312)",
    "164.314": "Organizational Requirements (§164.314)",
    "164.316": "Policies & Documentation (§164.316)",
  },
  "pci-dss": {
    "1": "Req 1 — Network Security Controls",
    "2": "Req 2 — Secure Configurations",
    "3": "Req 3 — Protect Stored Account Data",
    "4": "Req 4 — Strong Cryptography in Transit",
    "5": "Req 5 — Protect Against Malicious Software",
    "6": "Req 6 — Secure Systems and Software",
    "7": "Req 7 — Restrict Access by Need to Know",
    "8": "Req 8 — Identify Users and Authenticate Access",
    "9": "Req 9 — Restrict Physical Access",
    "10": "Req 10 — Log and Monitor All Access",
    "11": "Req 11 — Test Security Regularly",
    "12": "Req 12 — Organizational Policies and Programs",
  },
  "nist-csf": {
    GV: "Govern (GV)",
    ID: "Identify (ID)",
    PR: "Protect (PR)",
    DE: "Detect (DE)",
    RS: "Respond (RS)",
    RC: "Recover (RC)",
  },
  "iso-27001": {
    "5": "Clause A.5 — Organizational Controls",
    "6": "Clause A.6 — People Controls",
    "7": "Clause A.7 — Physical Controls",
    "8": "Clause A.8 — Technological Controls",
  },
  "iso-27002": {
    "5": "Theme 5 — Organizational Controls",
    "6": "Theme 6 — People Controls",
    "7": "Theme 7 — Physical Controls",
    "8": "Theme 8 — Technological Controls",
  },
  "essential-eight": {
    PA: "Patch Applications",
    POS: "Patch Operating Systems",
    MFA: "Multi-Factor Authentication",
    RA: "Restrict Administrative Privileges",
    AC: "Application Control",
    OM: "Configure Microsoft Office Macro Settings",
    UAH: "User Application Hardening",
    RB: "Regular Backups",
  },
  soc2: {
    CC1: "CC1 — Control Environment",
    CC2: "CC2 — Communication and Information",
    CC3: "CC3 — Risk Assessment",
    CC4: "CC4 — Monitoring Activities",
    CC5: "CC5 — Control Activities",
    CC6: "CC6 — Logical and Physical Access",
    CC7: "CC7 — System Operations",
    CC8: "CC8 — Change Management",
    CC9: "CC9 — Risk Mitigation",
    A1: "A1 — Availability",
    C1: "C1 — Confidentiality",
    PI1: "PI1 — Processing Integrity",
    P1: "P1 — Privacy",
  },
});

function deriveFrameworkMeta(
  frameworkId: string,
  controlId: string,
  profiles: readonly string[],
  checks: readonly UnifiedCatalogCheck[],
): Readonly<Record<string, string>> {
  if (frameworkId === "hipaa") {
    const isAddressable = HIPAA_ADDRESSABLE_SPEC_PREFIXES.some((prefix) => controlId.startsWith(prefix));
    const safeguard = controlId.startsWith("164.308")
      ? "Administrative"
      : controlId.startsWith("164.310")
        ? "Physical"
        : controlId.startsWith("164.312")
          ? "Technical"
          : "Organizational";
    return {
      specificationType: isAddressable ? "Addressable" : "Required",
      safeguard,
    };
  }
  if (frameworkId === "stig") {
    const hasHigh = checks.some((c) => c.severity.toLowerCase() === "high" || c.severity.toLowerCase() === "critical");
    const hasMed = checks.some((c) => c.severity.toLowerCase() === "medium");
    return { cat: hasHigh ? "CAT I" : hasMed ? "CAT II" : "CAT III" };
  }
  if (frameworkId === "essential-eight") {
    const match = controlId.match(/ML([1-3])/i);
    if (match) return { maturityLevel: `ML${match[1]}` };
  }
  if (frameworkId === "cisa-scuba") {
    return { directive: profiles.includes("Shall") ? "Shall" : "Should" };
  }
  return {};
}

function compareControlIds(a: string, b: string): number {
  const numLike = /^\d+(?:\.\d+)*$/;
  if (numLike.test(a) && numLike.test(b)) {
    return compareCisIds(a, b);
  }
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

export function buildFrameworkCatalogs(input: {
  readonly frameworkFiles: readonly RawFrameworkFile[];
  readonly registryChecks: readonly RawRegistryCheck[];
  readonly manualControls: readonly RawManualControl[];
}): readonly LoadedFrameworkCatalog[] {
  const results: LoadedFrameworkCatalog[] = [];

  for (const fw of input.frameworkFiles) {
    const registryKey = fw.registryKey ?? fw.frameworkId;
    const drafts = new Map<
      string,
      {
        title: string;
        profiles: Set<string>;
        checks: Map<string, UnifiedCatalogCheck>;
      }
    >();

    const addMapping = (
      controlIdRaw: string,
      titleHint: string,
      profiles: readonly string[],
      check: UnifiedCatalogCheck,
    ) => {
      for (const piece of controlIdRaw.split(";")) {
        const id = piece.trim();
        // Skip placeholder ".0" overview mappings when cleaner sub-safeguards exist,
        // unless it's the only ID on the check.
        if (!id || (fw.frameworkId === "cis-controls-v8" && id.endsWith(".0"))) continue;
        const draft = drafts.get(id) ?? {
          title: "",
          profiles: new Set<string>(),
          checks: new Map<string, UnifiedCatalogCheck>(),
        };
        if (draft.title === "" && titleHint.trim() !== "") {
          draft.title = titleHint.trim();
        }
        for (const p of profiles) {
          if (p) draft.profiles.add(p);
        }
        if (fw.frameworkId === "cis-controls-v8") {
          const sg = CIS_V8_SAFEGUARDS[id];
          if (sg) {
            draft.title = sg.title;
            for (const p of cisV8ProfilesForMinIg(sg.minIg)) draft.profiles.add(p);
          }
        }
        draft.checks.set(check.checkId, check);
        drafts.set(id, draft);
      }
    };

    for (const check of input.registryChecks) {
      if (!check.checkId) continue;
      const mapping = check.frameworks?.[registryKey];
      if (!mapping?.controlId) continue;
      const collector = check.collector ?? "M365";
      const { surface, source } = surfaceForRegistryCollector(collector);
      const unified: UnifiedCatalogCheck = {
        checkId: check.checkId,
        name: check.name ?? check.checkId,
        surface,
        defaultSource: source,
        defaultCollectionMode: check.hasAutomatedCheck === false ? "manual" : "automated",
        remediationMode: "auto",
        collector,
        severity: check.severity ?? "Medium",
        applicabilityRule: null,
        verificationSteps: [],
        evidencePrompt: null,
        vendorPlaybooks: {},
      };
      addMapping(mapping.controlId, mapping.title ?? "", mapping.profiles ?? [], unified);
    }

    for (const manual of input.manualControls) {
      const mapping = manual.frameworks?.[registryKey];
      if (!mapping?.controlId) continue;
      const unified: UnifiedCatalogCheck = {
        checkId: manual.checkId,
        name: manual.name,
        surface: manual.surface,
        defaultSource: "manual",
        defaultCollectionMode: manual.collectionMode ?? "manual",
        remediationMode: manual.remediationMode ?? "manual",
        collector: manual.category ?? "Manual",
        severity: manual.severity ?? "Medium",
        applicabilityRule: manual.applicabilityRule ?? null,
        verificationSteps: manual.verificationSteps ?? [],
        evidencePrompt: manual.evidencePrompt ?? null,
        vendorPlaybooks: manual.vendorPlaybooks ?? {},
      };
      addMapping(mapping.controlId, mapping.title ?? manual.name, mapping.profiles ?? [], unified);
    }

    const groupNames: Record<string, string> = {
      ...(FALLBACK_GROUP_TITLES[fw.frameworkId] ?? {}),
      ...(fw.controls ?? {}),
    };

    const controls: FrameworkCatalogControl[] = [...drafts.entries()]
      .map(([id, draft]) => {
        const groupId = deriveGroupId(fw.frameworkId, id);
        const groupTitle = groupNames[groupId] ?? groupId;
        const checks = [...draft.checks.values()].sort((a, b) => a.checkId.localeCompare(b.checkId));
        const profiles = [...draft.profiles].sort();
        const title =
          draft.title !== ""
            ? draft.title
            : checks.length === 1 && checks[0]
              ? checks[0].name
              : `${groupTitle} — ${id}`;
        return {
          id,
          title,
          groupId,
          groupTitle,
          profiles,
          checks,
          frameworkMeta: deriveFrameworkMeta(fw.frameworkId, id, profiles, checks),
        };
      })
      .sort((a, b) => compareControlIds(a.id, b.id));

    const profiles: FrameworkProfileMeta[] = Object.entries(fw.scoring?.profiles ?? {}).map(([id, p]) => ({
      id,
      label: p.label ?? id,
    }));

    results.push({
      meta: {
        frameworkId: fw.frameworkId,
        label: fw.label,
        version: fw.version ?? "",
        description: fw.description ?? "",
        scoringMethod: fw.scoring?.method ?? "control-coverage",
        groupLabel: fw.groupLabel ?? "family",
        totalCatalogControls: fw.totalControls ?? controls.length,
        profiles,
        dedicatedRoute: DEDICATED_ROUTES[fw.frameworkId] ?? null,
      },
      displayOrder: fw.displayOrder ?? 99,
      registryKey,
      groupNames,
      controls,
    });
  }

  // Keep CIS Controls v8 first as the anchor MSP baseline, then honour displayOrder.
  return results.sort((a, b) => {
    if (a.meta.frameworkId === "cis-controls-v8") return -1;
    if (b.meta.frameworkId === "cis-controls-v8") return 1;
    return a.displayOrder - b.displayOrder || a.meta.label.localeCompare(b.meta.label);
  });
}

let cachedCatalogs: readonly LoadedFrameworkCatalog[] | undefined;

export function loadAllFrameworkCatalogs(controlsDir: string = DEFAULT_CONTROLS_DIR): readonly LoadedFrameworkCatalog[] {
  if (controlsDir === DEFAULT_CONTROLS_DIR && cachedCatalogs) return cachedCatalogs;

  const frameworksDir = join(controlsDir, "frameworks");
  const frameworkFiles: RawFrameworkFile[] = readdirSync(frameworksDir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(frameworksDir, f), "utf8")) as RawFrameworkFile);

  const registryJson = JSON.parse(readFileSync(join(controlsDir, "registry.json"), "utf8")) as {
    checks?: RawRegistryCheck[];
  };

  let manualControls: RawManualControl[] = [];
  try {
    const manualJson = JSON.parse(readFileSync(join(controlsDir, "manual-controls.json"), "utf8")) as {
      controls?: RawManualControl[];
    };
    manualControls = manualJson.controls ?? [];
  } catch {
    manualControls = [];
  }

  const catalogs = buildFrameworkCatalogs({
    frameworkFiles,
    registryChecks: registryJson.checks ?? [],
    manualControls,
  });

  if (controlsDir === DEFAULT_CONTROLS_DIR) cachedCatalogs = catalogs;
  return catalogs;
}
