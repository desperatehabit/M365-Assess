// Break-glass / exclusion resolution for Conditional Access writes (T-1001, MOCK-05).
//
// The CA lockout guardrail ("All users" + Block needs an exclusion) must only be
// satisfied by accounts that exist in the tenant. Graph's CA API takes object IDs in
// excludeUsers / excludeGroups, so a free-text value (a UPN, a placeholder address)
// either fails at Graph or excludes nobody. Every exclusion the guardrail relies on
// is resolved against the tenant directory before anything is sent to Graph.
import type { DirectoryResolveProvider } from "../routes/directory-resolve.js";

export const CA_BREAK_GLASS_UNRESOLVED = "ca.break_glass_unresolved";
export const CA_BREAK_GLASS_UNVERIFIABLE = "ca.break_glass_unverifiable";

/** The directory lookup the CA routes need: the shared directory-resolve provider. */
export type CaExclusionDirectory = Pick<DirectoryResolveProvider, "resolveIds">;

/** CA user tokens Graph accepts in excludeUsers that are not directory objects. */
const USER_TOKENS = new Set(["guestsorexternalusers"]);

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface UnresolvedExclusions {
  readonly users: readonly string[];
  readonly groups: readonly string[];
}

export function cleanIds(values: readonly unknown[] | undefined): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values ?? []) {
    const trimmed = String(value ?? "").trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

/**
 * Returns the exclusions that do not resolve to an existing object of the right
 * type in the tenant. A value that is not an object ID is unresolved by definition.
 */
export async function findUnresolvedExclusions(
  directory: CaExclusionDirectory,
  tenantId: string,
  input: { readonly users?: readonly string[]; readonly groups?: readonly string[]; readonly allowUserTokens?: boolean },
): Promise<UnresolvedExclusions> {
  const users = cleanIds(input.users).filter(
    (id) => !(input.allowUserTokens && USER_TOKENS.has(id.toLowerCase())),
  );
  const groups = cleanIds(input.groups);
  const lookup = [...users, ...groups].filter((id) => GUID_RE.test(id));

  const resolvedTypes = new Map<string, string>();
  if (lookup.length > 0) {
    const response = await directory.resolveIds(tenantId, { ids: lookup });
    for (const item of response.items) {
      resolvedTypes.set(item.id.toLowerCase(), item.type);
    }
  }

  return {
    users: users.filter((id) => resolvedTypes.get(id.toLowerCase()) !== "user"),
    groups: groups.filter((id) => resolvedTypes.get(id.toLowerCase()) !== "group"),
  };
}
