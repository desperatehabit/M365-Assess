// The CIS Microsoft 365 recommendations, read from the module registry's
// "cis-m365-v6" framework mappings (T-0990).
//
// The registry is the one place that says which check evidences which
// recommendation, so the catalog is derived from it and cannot drift from what
// the assessment reports. A recommendation several checks map to appears once,
// with every check listed.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CIS_BENCHMARK, compareCisIds, type CisRecommendation } from "@m365-assess/contracts/cis";

export const DEFAULT_CIS_REGISTRY_PATH = fileURLToPath(
  new URL("../../../../../src/M365-Assess/controls/registry.json", import.meta.url),
);

export interface RegistryCheckLike {
  readonly checkId?: unknown;
  readonly frameworks?: unknown;
}

interface Draft {
  title: string;
  profiles: Set<string>;
  checkIds: Set<string>;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item !== "");
}

/** Builds the recommendation catalog, ordered by benchmark id. */
export function buildCisCatalog(checks: readonly RegistryCheckLike[]): readonly CisRecommendation[] {
  const drafts = new Map<string, Draft>();
  for (const check of checks) {
    if (typeof check.checkId !== "string") continue;
    const frameworks = check.frameworks as Record<string, Record<string, unknown>> | undefined;
    const mapping = frameworks?.[CIS_BENCHMARK];
    if (!mapping || typeof mapping["controlId"] !== "string") continue;
    const title = typeof mapping["title"] === "string" ? mapping["title"] : "";
    for (const raw of mapping["controlId"].split(";")) {
      const id = raw.trim();
      if (id === "") continue;
      const draft = drafts.get(id) ?? { title: "", profiles: new Set<string>(), checkIds: new Set<string>() };
      if (draft.title === "" && title !== "") draft.title = title;
      for (const profile of stringList(mapping["profiles"])) draft.profiles.add(profile);
      draft.checkIds.add(check.checkId);
      drafts.set(id, draft);
    }
  }
  return [...drafts]
    .map(([id, draft]): CisRecommendation => {
      const profiles = [...draft.profiles].sort();
      return {
        id,
        title: draft.title === "" ? id : draft.title,
        section: id.split(".")[0] ?? "",
        // Level 1 when any profile is Level 1: a Level 1 recommendation is also in the
        // Level 2 profile, never the other way round.
        level: profiles.some((profile) => profile.endsWith("L1")) ? 1 : 2,
        licence: profiles.length === 0 || profiles.some((profile) => profile.startsWith("E3")) ? "E3" : "E5",
        profiles,
        checkIds: [...draft.checkIds].sort(),
      };
    })
    .sort((a, b) => compareCisIds(a.id, b.id));
}

let cached: readonly CisRecommendation[] | undefined;

/** The catalog for the shipped registry, read once. */
export function loadCisCatalog(registryPath: string = DEFAULT_CIS_REGISTRY_PATH): readonly CisRecommendation[] {
  if (registryPath === DEFAULT_CIS_REGISTRY_PATH && cached) return cached;
  const parsed = JSON.parse(readFileSync(registryPath, "utf8")) as { checks?: RegistryCheckLike[] };
  const catalog = buildCisCatalog(parsed.checks ?? []);
  if (registryPath === DEFAULT_CIS_REGISTRY_PATH) cached = catalog;
  return catalog;
}
