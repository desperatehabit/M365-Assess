// Worker-backed + cached directory ID-to-name resolution provider.
//
// Resolves well-known Entra directory role template IDs, Microsoft first-party
// application IDs, and Conditional Access special tokens synchronously in memory
// without spawning a worker, caches per-tenant GUID resolutions in DirectoryCache,
// and batches any remaining uncached GUIDs through `resolve-directory-objects.ps1`.
import { DirectoryCache, type DirectoryCacheOptions } from "../cache/directory-cache.js";
import type {
  DirectoryResolveProvider,
  ResolvedDirectoryObject,
} from "../routes/directory-resolve.js";
import type { CredentialStoreRow } from "../routes/credentials.js";
import { asArray, createTenantWorker, type WorkerRunner } from "./workers.js";

const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  "3d762c5a-1b6c-493f-843e-55a3b42923d4": "Groups Administrator",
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

export function resolveWellKnownId(id: string): ResolvedDirectoryObject | undefined {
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

interface WorkerResolveOutput {
  readonly tenantId?: string;
  readonly items?: ResolvedDirectoryObject | readonly ResolvedDirectoryObject[];
}

export function createDirectoryResolveProvider(
  run: WorkerRunner,
  credentials: CredentialStoreRow,
  cacheOptions?: DirectoryCacheOptions,
): DirectoryResolveProvider {
  const call = createTenantWorker(run, credentials);
  const objectCache = new DirectoryCache<ResolvedDirectoryObject | null>(cacheOptions);

  return {
    async resolveIds(tenantId, request) {
      const uniqueIds: string[] = [];
      const seen = new Set<string>();
      for (const raw of request.ids) {
        const trimmed = raw.trim();
        if (!trimmed) continue;
        const lower = trimmed.toLowerCase();
        if (!seen.has(lower)) {
          seen.add(lower);
          uniqueIds.push(trimmed);
        }
      }

      const resolvedMap = new Map<string, ResolvedDirectoryObject>();
      const uncachedGuids: string[] = [];

      for (const id of uniqueIds) {
        const lower = id.toLowerCase();
        const wellKnown = resolveWellKnownId(id);
        if (wellKnown) {
          resolvedMap.set(lower, wellKnown);
          continue;
        }
        if (!GUID_RE.test(id)) {
          continue;
        }
        const cached = objectCache.get(tenantId, lower);
        if (cached !== undefined) {
          if (cached !== null) {
            resolvedMap.set(lower, cached);
          }
          continue;
        }
        uncachedGuids.push(id);
      }

      if (uncachedGuids.length > 0) {
        const batchKey = `batch:${JSON.stringify({
          ids: [...uncachedGuids].map((x) => x.toLowerCase()).sort(),
          types: request.types ?? [],
          includeNamedLocations: request.includeNamedLocations === true,
        })}`;

        const output = await objectCache.getOrLoad(tenantId, batchKey, async () => {
          const workerResult = await call<WorkerResolveOutput>(
            "resolve-directory-objects.ps1",
            tenantId,
            {
              ids: uncachedGuids,
              ...(request.types && request.types.length > 0 ? { types: request.types } : {}),
              ...(request.includeNamedLocations ? { includeNamedLocations: true } : {}),
            },
          );
          const items = asArray<ResolvedDirectoryObject>(workerResult?.items);
          const returnedLower = new Set<string>();
          for (const item of items) {
            if (!item || typeof item.id !== "string") continue;
            const key = item.id.toLowerCase();
            returnedLower.add(key);
            objectCache.set(tenantId, key, item);
          }
          for (const guid of uncachedGuids) {
            const key = guid.toLowerCase();
            if (!returnedLower.has(key)) {
              objectCache.set(tenantId, key, null);
            }
          }
          return null;
        });
        void output;

        for (const guid of uncachedGuids) {
          const key = guid.toLowerCase();
          const item = objectCache.get(tenantId, key);
          if (item) {
            resolvedMap.set(key, item);
          }
        }
      }

      const items: ResolvedDirectoryObject[] = [];
      for (const id of uniqueIds) {
        const found = resolvedMap.get(id.toLowerCase());
        if (found) items.push(found);
      }

      return { tenantId, items };
    },
  };
}
