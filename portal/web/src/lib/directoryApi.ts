"use client";

// Shared Entra directory resolution + cached option fetching for the portal UI.
//
// Translates raw Entra GUIDs (users, groups, directory role templates, apps,
// CA named locations) into human-readable display names with subtitles, and
// provides TTL-cached user/group/role lists for reusable directory pickers.

import { useEffect, useMemo, useState } from "react";

export type ResolvedDirectoryObjectType =
  | "user"
  | "group"
  | "role"
  | "application"
  | "servicePrincipal"
  | "namedLocation"
  | "device"
  | "token"
  | "unknown";

export interface ResolvedDirectoryObject {
  readonly id: string;
  readonly type: ResolvedDirectoryObjectType;
  readonly displayName: string;
  readonly subtitle: string | null;
  readonly upn?: string | null;
  readonly mail?: string | null;
  readonly appId?: string | null;
}

export interface DirectoryOption {
  readonly id: string;
  readonly label: string;
  readonly sublabel?: string | null;
  readonly badge?: string | null;
  readonly upn?: string | null;
  readonly mail?: string | null;
  readonly type: "user" | "group" | "role" | "device";
}

export const GUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isGuid(value: string): boolean {
  return GUID_REGEX.test(value.trim());
}

export const WELL_KNOWN_CA_TOKENS: Readonly<Record<string, ResolvedDirectoryObject>> = Object.freeze({
  all: { id: "All", type: "token", displayName: "All", subtitle: null },
  none: { id: "None", type: "token", displayName: "None", subtitle: null },
  guestsorexternalusers: {
    id: "GuestsOrExternalUsers",
    type: "token",
    displayName: "Guests or external users",
    subtitle: null,
  },
  office365: {
    id: "Office365",
    type: "application",
    displayName: "Office 365",
    subtitle: "Microsoft 365 suite",
  },
  microsoftadminportals: {
    id: "MicrosoftAdminPortals",
    type: "application",
    displayName: "Microsoft Admin Portals",
    subtitle: "Admin centers",
  },
  alltrusted: {
    id: "AllTrusted",
    type: "namedLocation",
    displayName: "All trusted locations",
    subtitle: null,
  },
  all_users: {
    id: "all_users",
    type: "token",
    displayName: "All users",
    subtitle: null,
  },
});

export const WELL_KNOWN_ROLE_TEMPLATES: Readonly<Record<string, string>> = Object.freeze({
  "62e90394-69f5-4237-9190-012177145e10": "Global Administrator",
  "e8611ab8-c189-46e8-94e1-60213ab1f814": "Privileged Role Administrator",
  "7be44c8a-adaf-4e2a-84d6-ab2649e08a13": "Privileged Authentication Administrator",
  "194ae4cb-b126-40b2-bd5b-6091b380977d": "Security Administrator",
  "b1be1c3e-b65d-4f19-8427-f6fa0d97feb9": "Conditional Access Administrator",
  "fe930be7-5e62-47db-91af-98c3a49a38b1": "User Administrator",
  "29232cdf-9323-42fd-ade2-1d097af3e4de": "Exchange Administrator",
  "f28a1f50-f6e7-4571-818b-6a12f2af6b6c": "SharePoint Administrator",
  "3a2c62db-5318-420d-8d74-23affee5d9d5": "Intune Administrator",
  "69091246-20e8-4a56-aa4d-066075b2a7a8": "Teams Administrator",
  "729827e3-9c14-49f7-bb1b-9608f156bbb8": "Helpdesk Administrator",
  "c4e39bd9-1100-46d3-8c65-fb160da0071f": "Authentication Administrator",
  "9b895d92-2cd3-44c7-9d02-a6ac2d5ea5c3": "Application Administrator",
  "158c047a-c907-4556-b7ef-446551a6b5f7": "Cloud Application Administrator",
  "b0f54661-2d74-4c50-afa3-1ec803f12efe": "Billing Administrator",
  "f2ef992c-3afb-46b9-b7cf-a126ee74c451": "Global Reader",
  "5d6b6bb7-de71-4623-b4af-96380a352509": "Security Reader",
  "5f2222b1-57c3-48ba-8ad5-d4759f1fde6f": "Security Operator",
  "4a5d8f65-41da-4de4-8968-e035b65339cf": "Reports Reader",
  "966707d0-3269-4727-9be2-8c3a10f19b9d": "Password Administrator",
  "74ef975b-6605-40af-a5d2-b9539d836353": "Compliance Administrator",
  "17315797-102d-40b4-93e0-432062caca18": "Compliance Data Administrator",
  "4d6ac14f-3453-41d0-bef9-a3e0c569773a": "License Administrator",
  "7698a772-787b-4ac8-901f-60d6b08affd2": "Cloud Device Administrator",
  "d37c8bed-0711-4417-ba38-b4abe66ce4c2": "Network Administrator",
  "31392ffb-586c-42d1-9346-e59415a2cc4e": "Exchange Recipient Administrator",
  "11648597-926c-4cf3-9c36-bcebb0ba8dcc": "Power Platform Administrator",
  "44367163-eba1-44c3-98af-f5787879f96a": "Dynamics 365 Administrator",
  "2b745bdf-0803-4d80-aa65-822c4493daac": "Office Apps Administrator",
  "8ac3fc64-6eca-42ea-9e69-59f4c7b60eb2": "Hybrid Identity Administrator",
  "88d8e3e3-8f55-4a1e-953a-9b9898b8876b": "Directory Readers",
  "9360feb5-f418-4baa-8175-e2a00bac4301": "Directory Writers",
  "a9ea8996-122f-4c74-9520-8edcd192826c": "AI Administrator",
  "e3973bdf-4987-49ae-837a-ba8e231c7286": "Azure Information Protection Administrator",
  "9f06204d-73c1-4d4c-880a-6edb90606fd8": "Azure DevOps Administrator",
  "38a96431-2bdf-4b4c-8b6e-5d3d8abac1a4": "Desktop Analytics Administrator",
  "5c4f9dcd-47dc-4cf7-8c9a-9e4207cbfc91": "Attribute Definition Administrator",
  "58a13ea3-c632-46ae-9ee0-9c0d43cd7f3d": "Attribute Assignment Administrator",
  "fdd7a751-b60b-444a-984c-02652fe8fa1c": "Groups Administrator",
  "aaf43236-0c0d-4d5f-883a-6955382ac081": "Identity Governance Administrator",
  "25a516ed-2fa0-40ea-a2d0-12923a21473a": "Authentication Policy Administrator",
  "7495fdc4-34c4-4d15-a789-98ac56ea5b54": "Cloud App Security Administrator",
});

export const WELL_KNOWN_APPS: Readonly<Record<string, string>> = Object.freeze({
  "00000003-0000-0000-c000-000000000000": "Microsoft Graph",
  "00000002-0000-0ff1-ce00-000000000000": "Office 365 Exchange Online",
  "00000003-0000-0ff1-ce00-000000000000": "Office 365 SharePoint Online",
  "cc15fd57-2c6c-4117-a88c-83b1d56b4bbe": "Microsoft Teams Services",
  "1fec8e78-bce4-4aaf-ab1b-5451cc387264": "Microsoft Teams",
  "5e3ce6c0-2b1f-4285-8d4b-75ee78787346": "Microsoft Teams Web Client",
  "797f4846-ba00-4fd7-ba43-dac1f8f63013": "Windows Azure Service Management API",
  "c44b4083-3bb0-49c1-b47d-974e53cbdf3c": "Azure Portal",
  "0000000a-0000-0000-c000-000000000000": "Microsoft Intune",
  "d4ebce55-b97b-4cfd-9c83-3b5c490273e2": "Microsoft Intune Enrollment",
  "9ba1a5c7-f17a-4de9-a1f1-6178c8d51223": "Microsoft Intune Company Portal",
  "0000000c-0000-0000-c000-000000000000": "Microsoft App Access Panel",
  "499b84ac-1321-427f-aa17-267ca6975798": "Azure DevOps",
  "00000009-0000-0000-c000-000000000000": "Power BI Service",
  "47df08d3-85e6-4bd3-8c77-680fbe28162e": "Microsoft Defender for Cloud Apps",
  "00000002-0000-0000-c000-000000000000": "Windows Azure Active Directory (Legacy)",
  "ab9b8c07-8f02-4f72-87fa-80105867a763": "OneDrive SyncEngine",
  "d3590ed6-52b3-4102-aeff-aad2292ab01c": "Microsoft Office",
  "1b730954-1685-4b74-9bfd-dac224a7b894": "Azure Active Directory PowerShell",
  "14d82eec-204b-4c2f-b7e8-296a70dab67e": "Microsoft Graph Command Line Tools",
  "04b07795-8ddb-461a-bbee-02f9e1bf7b46": "Microsoft Azure CLI",
  "1950a258-227b-4e31-a9cf-717495945fc2": "Microsoft Azure PowerShell",
  "fb78d390-0c51-40cd-8e17-fdbfab77341b": "Microsoft Exchange REST API Based PowerShell",
  "a0c73c16-a7e3-4564-9a95-2bdf47383716": "Microsoft Exchange Online Remote PowerShell",
  "80ccca67-54bd-44ab-8625-4b79c4dc7775": "Microsoft 365 Security & Compliance Center",
  "a40d7d7d-59aa-447e-a655-679a4107e548": "Microsoft Authenticator App",
  "de8bc8b5-d9f9-48b1-a8ad-b748da725064": "Graph Explorer",
  "29d9ed98-a469-4536-ade2-f981bc1d605e": "Microsoft Authentication Broker",
});

export const ENTRA_ROLE_OPTIONS: readonly DirectoryOption[] = Object.freeze(
  Object.entries(WELL_KNOWN_ROLE_TEMPLATES)
    .map(([id, label]) => ({
      id,
      label,
      sublabel: null,
      badge: "Role",
      type: "role" as const,
    }))
    .sort((a, b) => a.label.localeCompare(b.label)),
);

export function resolveWellKnownDirectoryId(id: string): ResolvedDirectoryObject | undefined {
  const lower = id.trim().toLowerCase();
  const token = WELL_KNOWN_CA_TOKENS[lower];
  if (token) return token;

  const roleName = WELL_KNOWN_ROLE_TEMPLATES[lower];
  if (roleName) {
    return {
      id,
      type: "role",
      displayName: roleName,
      subtitle: "Entra Directory Role",
    };
  }

  const appName = WELL_KNOWN_APPS[lower];
  if (appName) {
    return {
      id,
      type: "application",
      displayName: appName,
      subtitle: "Microsoft App",
      appId: id,
    };
  }

  return undefined;
}

// ─── Client-side TTL cache ────────────────────────────────────────────────────

const CLIENT_CACHE_TTL_MS = 60_000;

interface TimedEntry<T> {
  readonly value: T;
  readonly expiresAt: number;
}

const resolvedCache = new Map<string, TimedEntry<ResolvedDirectoryObject | null>>();
const listCache = new Map<string, TimedEntry<readonly DirectoryOption[]>>();
const inflightLists = new Map<string, Promise<readonly DirectoryOption[]>>();
const inflightResolves = new Map<string, Promise<void>>();

export function clearDirectoryClientCache(): void {
  resolvedCache.clear();
  listCache.clear();
  inflightLists.clear();
  inflightResolves.clear();
}

function cacheKey(tenantId: string, id: string): string {
  return `${tenantId}\u0000${id.trim().toLowerCase()}`;
}

function getCachedResolved(tenantId: string, id: string): ResolvedDirectoryObject | null | undefined {
  const key = cacheKey(tenantId, id);
  const entry = resolvedCache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    resolvedCache.delete(key);
    return undefined;
  }
  return entry.value;
}

function setCachedResolved(tenantId: string, id: string, value: ResolvedDirectoryObject | null): void {
  resolvedCache.set(cacheKey(tenantId, id), {
    value,
    expiresAt: Date.now() + CLIENT_CACHE_TTL_MS,
  });
}

export type DirectoryFetcher = typeof fetch;

export interface ResolveDirectoryOptions {
  readonly types?: readonly string[];
  readonly includeNamedLocations?: boolean;
  readonly fetcher?: DirectoryFetcher;
}

export async function resolveDirectoryIds(
  tenantId: string,
  ids: readonly string[],
  options: ResolveDirectoryOptions = {},
): Promise<Readonly<Record<string, ResolvedDirectoryObject>>> {
  const result: Record<string, ResolvedDirectoryObject> = {};
  const missingGuids: string[] = [];
  const seen = new Set<string>();

  for (const raw of ids) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);

    const wellKnown = resolveWellKnownDirectoryId(trimmed);
    if (wellKnown) {
      result[lower] = wellKnown;
      continue;
    }

    if (!isGuid(trimmed)) continue;

    if (tenantId) {
      const cached = getCachedResolved(tenantId, trimmed);
      if (cached !== undefined) {
        if (cached !== null) result[lower] = cached;
        continue;
      }
      missingGuids.push(trimmed);
    }
  }

  if (tenantId && missingGuids.length > 0) {
    const reqKey = `${tenantId}:${[...missingGuids].map((x) => x.toLowerCase()).sort().join(",")}:${options.includeNamedLocations ? "loc" : ""}`;
    let pending = inflightResolves.get(reqKey);
    if (!pending) {
      const fn = options.fetcher ?? fetch;
      pending = (async () => {
        try {
          const res = await fn(`/v1/tenants/${encodeURIComponent(tenantId)}/directory/resolve`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ids: missingGuids,
              ...(options.types && options.types.length > 0 ? { types: options.types } : {}),
              ...(options.includeNamedLocations ? { includeNamedLocations: true } : {}),
            }),
          });
          if (!res.ok) return;
          const data = (await res.json()) as { items?: readonly ResolvedDirectoryObject[] };
          const returned = new Set<string>();
          for (const item of data.items ?? []) {
            if (!item || typeof item.id !== "string") continue;
            returned.add(item.id.toLowerCase());
            setCachedResolved(tenantId, item.id, item);
          }
          for (const guid of missingGuids) {
            if (!returned.has(guid.toLowerCase())) {
              setCachedResolved(tenantId, guid, null);
            }
          }
        } catch {
          // Non-fatal: callers degrade gracefully to showing the raw ID.
        }
      })().finally(() => {
        if (inflightResolves.get(reqKey) === pending) {
          inflightResolves.delete(reqKey);
        }
      });
      inflightResolves.set(reqKey, pending);
    }
    await pending;

    for (const guid of missingGuids) {
      const found = getCachedResolved(tenantId, guid);
      if (found) result[guid.toLowerCase()] = found;
    }
  }

  return result;
}

export function lookupResolvedDirectoryObject(
  map: Readonly<Record<string, ResolvedDirectoryObject>>,
  id: string,
): ResolvedDirectoryObject | undefined {
  const lower = id.trim().toLowerCase();
  return map[lower] ?? resolveWellKnownDirectoryId(id);
}

/**
 * React hook that synchronously resolves well-known/cached IDs and asynchronously
 * resolves any remaining Entra GUIDs via POST /v1/tenants/:tenantId/directory/resolve.
 */
export function useResolvedDirectoryIds(
  tenantId: string | null | undefined,
  ids: readonly string[],
  options: { readonly includeNamedLocations?: boolean; readonly types?: readonly string[] } = {},
): Readonly<Record<string, ResolvedDirectoryObject>> {
  const normalizedIds = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const raw of ids) {
      if (typeof raw !== "string") continue;
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      if (!seen.has(lower)) {
        seen.add(lower);
        out.push(trimmed);
      }
    }
    return out;
  }, [ids.join("\u0000")]);

  const syncResolved = useMemo(() => {
    const initial: Record<string, ResolvedDirectoryObject> = {};
    for (const id of normalizedIds) {
      const lower = id.toLowerCase();
      const wk = resolveWellKnownDirectoryId(id);
      if (wk) {
        initial[lower] = wk;
      } else if (tenantId) {
        const cached = getCachedResolved(tenantId, id);
        if (cached) initial[lower] = cached;
      }
    }
    return initial;
  }, [tenantId, normalizedIds]);

  const [asyncResolved, setAsyncResolved] = useState<Readonly<Record<string, ResolvedDirectoryObject>>>({});

  const typesKey = options.types?.join(",") ?? "";
  const includeLoc = options.includeNamedLocations === true;

  useEffect(() => {
    if (!tenantId || normalizedIds.length === 0) return;
    const needsNetwork = normalizedIds.some((id) => {
      const lower = id.toLowerCase();
      return !syncResolved[lower] && isGuid(id);
    });
    if (!needsNetwork) return;

    let cancelled = false;
    void resolveDirectoryIds(tenantId, normalizedIds, {
      includeNamedLocations: includeLoc,
      ...(typesKey ? { types: typesKey.split(",") } : {}),
    }).then((resolved) => {
      if (!cancelled) {
        setAsyncResolved(resolved);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [tenantId, normalizedIds, syncResolved, includeLoc, typesKey]);

  return useMemo(() => ({ ...syncResolved, ...asyncResolved }), [syncResolved, asyncResolved]);
}

// ─── Cached Users & Groups loaders for Pickers ────────────────────────────────

const GROUP_TYPE_LABELS: Record<string, string> = {
  m365: "Microsoft 365",
  security: "Security",
  mailEnabledSecurity: "Mail-enabled Security",
  distribution: "Distribution",
  dynamic: "Dynamic",
};

interface RawUserRow {
  readonly id?: string;
  readonly displayName?: string | null;
  readonly userPrincipalName?: string | null;
  readonly mail?: string | null;
  readonly userType?: string | null;
}

interface RawGroupRow {
  readonly id?: string;
  readonly displayName?: string | null;
  readonly name?: string | null;
  readonly mail?: string | null;
  readonly type?: string | null;
  readonly groupType?: string | null;
  readonly membershipCount?: number | null;
}

export async function fetchDirectoryUsers(
  tenantId: string,
  options: { readonly forceRefresh?: boolean; readonly fetcher?: DirectoryFetcher } = {},
): Promise<readonly DirectoryOption[]> {
  const key = `users:${tenantId}`;
  if (!options.forceRefresh) {
    const cached = listCache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
    const existing = inflightLists.get(key);
    if (existing) return existing;
  }

  const fn = options.fetcher ?? fetch;
  const load = (async (): Promise<readonly DirectoryOption[]> => {
    const allRows: RawUserRow[] = [];
    const seenCursors = new Set<string>();
    let cursor: string | null = null;
    for (let page = 0; page < 20; page++) {
      const qs = new URLSearchParams({ limit: "999" });
      if (cursor) qs.set("cursor", cursor);
      const res = await fn(`/v1/tenants/${encodeURIComponent(tenantId)}/users?${qs.toString()}`, {
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message || `Failed to load tenant users (HTTP ${res.status})`);
      }
      const data = (await res.json()) as { items?: readonly RawUserRow[]; nextCursor?: string | null };
      if (Array.isArray(data.items)) allRows.push(...data.items);
      const next = typeof data.nextCursor === "string" && data.nextCursor.trim() !== "" ? data.nextCursor.trim() : null;
      if (!next || seenCursors.has(next)) break;
      seenCursors.add(next);
      cursor = next;
    }
    const seenIds = new Set<string>();
    const optionsList: DirectoryOption[] = [];
    for (const row of allRows) {
      const id = String(row.id ?? "").trim();
      const upn = row.userPrincipalName ? String(row.userPrincipalName).trim() : null;
      if (!id && !upn) continue;
      const dedupeKey = (id || upn!).toLowerCase();
      if (seenIds.has(dedupeKey)) continue;
      seenIds.add(dedupeKey);
      const label = (row.displayName && String(row.displayName).trim()) || upn || id;
      const item: DirectoryOption = {
        id: id || upn!,
        label,
        sublabel: upn && upn !== label ? upn : row.mail ?? null,
        badge: row.userType === "guest" ? "Guest" : null,
        upn,
        mail: row.mail ?? null,
        type: "user",
      };
      optionsList.push(item);
      if (id && isGuid(id)) {
        setCachedResolved(tenantId, id, {
          id,
          type: "user",
          displayName: label,
          subtitle: upn,
          upn,
          mail: row.mail ?? null,
        });
      }
    }
    optionsList.sort((a, b) => a.label.localeCompare(b.label));
    listCache.set(key, { value: optionsList, expiresAt: Date.now() + CLIENT_CACHE_TTL_MS });
    return optionsList;
  })().finally(() => {
    if (inflightLists.get(key) === load) {
      inflightLists.delete(key);
    }
  });

  inflightLists.set(key, load);
  return load;
}

export async function fetchDirectoryGroups(
  tenantId: string,
  options: { readonly forceRefresh?: boolean; readonly fetcher?: DirectoryFetcher } = {},
): Promise<readonly DirectoryOption[]> {
  const key = `groups:${tenantId}`;
  if (!options.forceRefresh) {
    const cached = listCache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
    const existing = inflightLists.get(key);
    if (existing) return existing;
  }

  const fn = options.fetcher ?? fetch;
  const load = (async (): Promise<readonly DirectoryOption[]> => {
    const res = await fn(`/v1/tenants/${encodeURIComponent(tenantId)}/groups?limit=500`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(body.message || `Failed to load tenant groups (HTTP ${res.status})`);
    }
    const data = (await res.json()) as { items?: readonly RawGroupRow[] };
    const optionsList: DirectoryOption[] = [];
    for (const row of data.items ?? []) {
      const id = String(row.id ?? "").trim();
      if (!id) continue;
      const label =
        (row.displayName && String(row.displayName).trim()) ||
        (row.name && String(row.name).trim()) ||
        id;
      const rawType = row.type || row.groupType || "";
      const typeLabel = GROUP_TYPE_LABELS[rawType] ?? (rawType || null);
      const countText =
        typeof row.membershipCount === "number"
          ? `${row.membershipCount} member${row.membershipCount === 1 ? "" : "s"}`
          : null;
      const subParts = [row.mail ?? null, countText].filter(Boolean);
      const item: DirectoryOption = {
        id,
        label,
        sublabel: subParts.length > 0 ? subParts.join(" · ") : null,
        badge: typeLabel,
        mail: row.mail ?? null,
        type: "group",
      };
      optionsList.push(item);
      if (isGuid(id)) {
        setCachedResolved(tenantId, id, {
          id,
          type: "group",
          displayName: label,
          subtitle: row.mail ?? typeLabel,
          mail: row.mail ?? null,
        });
      }
    }
    optionsList.sort((a, b) => a.label.localeCompare(b.label));
    listCache.set(key, { value: optionsList, expiresAt: Date.now() + CLIENT_CACHE_TTL_MS });
    return optionsList;
  })().finally(() => {
    if (inflightLists.get(key) === load) {
      inflightLists.delete(key);
    }
  });

  inflightLists.set(key, load);
  return load;
}

interface RawDeviceRow {
  readonly id?: string;
  readonly deviceName?: string | null;
  readonly name?: string | null;
  readonly ownerUpn?: string | null;
  readonly platform?: string | null;
  readonly osVersion?: string | null;
  readonly serial?: string | null;
}

export async function fetchDirectoryDevices(
  tenantId: string,
  options: { readonly forceRefresh?: boolean; readonly fetcher?: DirectoryFetcher } = {},
): Promise<readonly DirectoryOption[]> {
  const key = `devices:${tenantId}`;
  if (!options.forceRefresh) {
    const cached = listCache.get(key);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value;
    }
    const existing = inflightLists.get(key);
    if (existing) return existing;
  }

  const fn = options.fetcher ?? fetch;
  const load = (async (): Promise<readonly DirectoryOption[]> => {
    const res = await fn(`/v1/tenants/${encodeURIComponent(tenantId)}/devices?limit=500`, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      throw new Error(body.message || `Failed to load tenant devices (HTTP ${res.status})`);
    }
    const data = (await res.json()) as { items?: readonly RawDeviceRow[] };
    const optionsList: DirectoryOption[] = [];
    for (const row of data.items ?? []) {
      const id = String(row.id ?? "").trim();
      if (!id) continue;
      const label =
        (row.deviceName && String(row.deviceName).trim()) ||
        (row.name && String(row.name).trim()) ||
        id;
      const subParts = [row.ownerUpn ?? null, row.osVersion ?? null, row.serial ?? null].filter(Boolean);
      const item: DirectoryOption = {
        id,
        label,
        sublabel: subParts.length > 0 ? subParts.join(" · ") : null,
        badge: row.platform ?? null,
        upn: row.ownerUpn ?? null,
        type: "device",
      };
      optionsList.push(item);
      if (isGuid(id)) {
        setCachedResolved(tenantId, id, {
          id,
          type: "device",
          displayName: label,
          subtitle: row.ownerUpn ?? row.platform ?? null,
        });
      }
    }
    optionsList.sort((a, b) => a.label.localeCompare(b.label));
    listCache.set(key, { value: optionsList, expiresAt: Date.now() + CLIENT_CACHE_TTL_MS });
    return optionsList;
  })().finally(() => {
    if (inflightLists.get(key) === load) {
      inflightLists.delete(key);
    }
  });

  inflightLists.set(key, load);
  return load;
}
