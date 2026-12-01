// Control and parameter context for remediation plans and inputs (T-0992).
//
// Reads check rationale, impact, CIS control mapping, and disruption metadata
// from the module registry, and per-script remediation descriptions and
// parameter help from comment-based help headers under Remediate/Scripts/.
// Pure read-only file parsing; cached once per process.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_REMEDIATION_REGISTRY_PATH = fileURLToPath(
  new URL("../../../../../src/M365-Assess/controls/registry.json", import.meta.url),
);

export const DEFAULT_REMEDIATION_SCRIPTS_DIR = fileURLToPath(
  new URL("../../../../../src/M365-Assess/Remediate/Scripts", import.meta.url),
);

export type RemediationInputPicker = "group" | "user";

export interface RemediationCheckContext {
  readonly checkId: string;
  readonly name: string;
  readonly collector: string | null;
  readonly severity: string | null;
  readonly cisControlId: string | null;
  readonly cisProfiles: readonly string[];
  readonly rationale: string | null;
  readonly impact: string | null;
  readonly disruptionRisk: boolean;
  readonly disruptionNote: string | null;
  readonly remediationSummary: string | null;
}

export interface RemediationCatalogEntry {
  readonly checkInfo: RemediationCheckContext;
  readonly parameterDescriptions: Readonly<Record<string, string>>;
}

export interface RemediationContextCatalog {
  get(checkId: string): RemediationCatalogEntry | undefined;
}

const GROUP_OBJECT_ID_PARAMETERS = new Set([
  "AssignToGroupId",
  "SecurityGroupId",
  "AllowedSecurityGroupId",
  "AllowedGroupId",
  "ApproverGroupId",
  "ExcludeGroupId",
  "ScopeGroupId",
  "SourceGroupId",
  "GroupId",
]);

const USER_OBJECT_ID_PARAMETERS = new Set([
  "BreakGlassAccountId",
  "OwnerId",
  "ReviewerId",
  "FallbackReviewerId",
  "UserId",
  "AddUserId",
  "RemoveUserId",
  "ExcludeUserId",
]);

/** Returns which directory object picker an input parameter can use, if any. */
export function pickerKindForParameter(name: string): RemediationInputPicker | null {
  if (GROUP_OBJECT_ID_PARAMETERS.has(name)) return "group";
  if (USER_OBJECT_ID_PARAMETERS.has(name)) return "user";
  return null;
}

interface ParsedScriptHelp {
  readonly summary: string | null;
  readonly parameters: Record<string, string>;
}

/**
 * Extracts plain-English remediation summary (.DESCRIPTION) and per-parameter
 * descriptions (.PARAMETER) from a script's comment-based help block.
 */
export function parseScriptCommentHelp(source: string): ParsedScriptHelp {
  const blockMatch = /<#([\s\S]*?)#>/.exec(source);
  if (!blockMatch) return { summary: null, parameters: {} };
  const block = blockMatch[1] ?? "";

  let summary: string | null = null;
  const descMatch = /\.DESCRIPTION\s*\r?\n([\s\S]*?)(?=\r?\n\s*\.(?:PARAMETER|EXAMPLE|OUTPUTS|NOTES|LINK|INPUTS)\b|$)/i.exec(
    block,
  );
  if (descMatch) {
    const rawLines = (descMatch[1] ?? "").split(/\r?\n/).map((line) => line.trim());
    const keptParagraphs: string[] = [];
    let current: string[] = [];
    const flush = (): void => {
      if (current.length === 0) return;
      const paragraph = current.join(" ").replace(/\s+/g, " ").trim();
      current = [];
      if (
        paragraph === "" ||
        /^Triage bucket:/i.test(paragraph) ||
        /^Validation status:/i.test(paragraph) ||
        /^Requires:/i.test(paragraph)
      ) {
        return;
      }
      keptParagraphs.push(paragraph);
    };
    for (const line of rawLines) {
      if (line === "") {
        flush();
      } else if (/^(?:Triage bucket:|Validation status:|Requires:)/i.test(line)) {
        flush();
        // Skip metadata lines inside the same paragraph block.
        current = [line];
        flush();
      } else {
        current.push(line);
      }
    }
    flush();
    if (keptParagraphs.length > 0) summary = keptParagraphs.join("\n\n");
  }

  const parameters: Record<string, string> = {};
  const paramPattern =
    /\.PARAMETER\s+([A-Za-z][A-Za-z0-9]*)\s*\r?\n([\s\S]*?)(?=\r?\n\s*\.(?:PARAMETER|EXAMPLE|OUTPUTS|NOTES|LINK|INPUTS)\b|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = paramPattern.exec(block)) !== null) {
    const paramName = match[1];
    const text = (match[2] ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== "")
      .join(" ");
    if (paramName && text !== "") {
      parameters[paramName] = text;
    }
  }

  return { summary, parameters };
}

function cleanDisruptionNote(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // Strip internal sprint planning trailing notes if present.
  const cleaned = raw.replace(/\s*Sprint\s+\d+:.*$/i, "").trim();
  return cleaned === "" ? null : cleaned;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim() !== "");
}

function loadScriptHelpMap(scriptsDir: string): Map<string, ParsedScriptHelp> {
  const map = new Map<string, ParsedScriptHelp>();
  if (!existsSync(scriptsDir)) return map;
  for (const collectorEntry of readdirSync(scriptsDir, { withFileTypes: true })) {
    if (!collectorEntry.isDirectory() || collectorEntry.name === "Common") continue;
    const collectorPath = path.join(scriptsDir, collectorEntry.name);
    for (const fileEntry of readdirSync(collectorPath, { withFileTypes: true })) {
      if (!fileEntry.isFile() || !fileEntry.name.endsWith(".ps1")) continue;
      const checkId = fileEntry.name.slice(0, -4);
      try {
        const content = readFileSync(path.join(collectorPath, fileEntry.name), "utf8");
        map.set(checkId, parseScriptCommentHelp(content));
      } catch {
        // Ignore unreadable files; metadata is best-effort.
      }
    }
  }
  return map;
}

/** Builds a check-id -> context catalog from registry JSON and remediation scripts. */
export function buildRemediationContextCatalog(
  registryChecks: readonly Record<string, unknown>[],
  scriptsDir?: string,
): RemediationContextCatalog {
  const scriptHelp = scriptsDir ? loadScriptHelpMap(scriptsDir) : new Map<string, ParsedScriptHelp>();
  const byCheck = new Map<string, RemediationCatalogEntry>();

  for (const raw of registryChecks) {
    const checkId = nonEmptyString(raw["checkId"]);
    if (!checkId) continue;

    const frameworks = raw["frameworks"] as Record<string, Record<string, unknown>> | undefined;
    const cis = frameworks?.["cis-m365-v6"];
    const impactRating = raw["impactRating"] as Record<string, unknown> | undefined;
    const effort = raw["effort"] as Record<string, unknown> | undefined;
    const help = scriptHelp.get(checkId);

    const checkInfo: RemediationCheckContext = {
      checkId,
      name: nonEmptyString(raw["name"]) ?? checkId,
      collector: nonEmptyString(raw["collector"]),
      severity: nonEmptyString(impactRating?.["severity"]),
      cisControlId: nonEmptyString(cis?.["controlId"]),
      cisProfiles: stringList(cis?.["profiles"]),
      rationale: nonEmptyString(raw["rationale"]),
      impact: nonEmptyString(raw["impact"]),
      disruptionRisk: effort?.["disruptionRisk"] === true,
      disruptionNote: cleanDisruptionNote(effort?.["overrideReason"]),
      remediationSummary: help?.summary ?? null,
    };

    byCheck.set(checkId, {
      checkInfo,
      parameterDescriptions: help?.parameters ?? {},
    });
  }

  return {
    get(checkId: string): RemediationCatalogEntry | undefined {
      const key = checkId.replace(/\.\d+$/, "");
      return byCheck.get(key);
    },
  };
}

let cachedCatalog: RemediationContextCatalog | undefined;

/** Loads the shipped registry + remediation scripts catalog once per process. */
export function loadRemediationContextCatalog(
  registryPath: string = DEFAULT_REMEDIATION_REGISTRY_PATH,
  scriptsDir: string = DEFAULT_REMEDIATION_SCRIPTS_DIR,
): RemediationContextCatalog {
  const isDefault =
    registryPath === DEFAULT_REMEDIATION_REGISTRY_PATH && scriptsDir === DEFAULT_REMEDIATION_SCRIPTS_DIR;
  if (isDefault && cachedCatalog) return cachedCatalog;
  let checks: Record<string, unknown>[] = [];
  if (existsSync(registryPath)) {
    const parsed = JSON.parse(readFileSync(registryPath, "utf8")) as { checks?: Record<string, unknown>[] };
    if (Array.isArray(parsed.checks)) checks = parsed.checks;
  }
  const catalog = buildRemediationContextCatalog(checks, scriptsDir);
  if (isDefault) cachedCatalog = catalog;
  return catalog;
}
