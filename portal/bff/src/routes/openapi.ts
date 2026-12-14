// OpenAPI 3.1 publication (EPIC-038 SPEC §3.5, §6; T-0751).
//
// The document is assembled from the OpenAPI path items each route module owns
// (EPIC-001 SPEC §1): route tickets declare their paths and permission in their
// own module and never hand-edit the shared document, so the spec cannot drift
// from the implementation. This module merges those fragments with the endpoint
// permission registry, synthesizes the path items for endpoints that only
// declare a method/path/permission, validates the result as OpenAPI 3.1, and
// serves it at GET /openapi.json (and /v1/openapi.json behind the web proxy).
//
// `portal/contracts/openapi/portal.v1.yaml` is the checked-in rendering of the
// same document; a test asserts the served JSON and the checked-in YAML parse to
// the same object, so a stale file fails the build.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import {
  OPENAPI_JSON_PATH,
  OPENAPI_VERSIONED_JSON_PATH,
  PermissionRegistry,
  PUBLIC_PERMISSION,
  permissionForEndpoint,
} from "../rbac/permissions.js";
import type { Route, RouteResponse } from "../server.js";
import { ACCESS_CHECK_OPENAPI } from "./access.js";
import { API_CLIENTS_OPENAPI } from "./api-clients.js";
import { CREDENTIALS_OPENAPI } from "./credentials.js";
import { ONBOARD_OPENAPI } from "./onboard.js";
import { ME_OPENAPI } from "./me.js";
import { ROLES_OPENAPI } from "./roles.js";
import { PORTAL_USERS_OPENAPI } from "./users.js";
// EPIC-028 Incidents & Alerts (T-0858).
import { INCIDENTS_OPENAPI } from "./incidents.js";
import { INCIDENT_DETAIL_OPENAPI } from "./incidents-detail.js";
import { INCIDENT_ACTIONS_OPENAPI } from "./incidents-actions.js";
import { ALERTS_OPENAPI } from "./alerts.js";
import { CHECK_ALERTS_OPENAPI } from "./check-alerts.js";
// EPIC-029 Alerting & notifications (T-0859).
import { ALERT_RULES_OPENAPI } from "./alert-rules.js";
import { ALERT_RULES_TEST_OPENAPI } from "./alert-rules-test.js";
import { ALERT_EVENTS_OPENAPI } from "./alert-events.js";
import { NOTIFICATIONS_OPENAPI } from "./notifications.js";
// EPIC-019 Defender & Vulnerabilities (T-0849).
import { DEFENDER_STATUS_OPENAPI } from "./defender-status.js";
import { DEFENDER_DEPLOY_OPENAPI } from "./defender-deploy.js";
import { DEFENDER_VULNERABILITIES_OPENAPI } from "./defender-vulnerabilities.js";
import { MDE_ONBOARDING_OPENAPI } from "./defender-mde-onboarding.js";
import { ONBOARDING_PREFLIGHT_OPENAPI } from "./onboarding-preflight.js";
// EPIC-021 Transport & Connectors (T-0851).
import { TRANSPORT_RULES_OPENAPI } from "./transport-rules.js";
import { CONNECTORS_OPENAPI } from "./connectors.js";
import { TRANSPORT_RULE_TEMPLATES_OPENAPI } from "./transport-rule-templates.js";
import { CONNECTOR_TEMPLATES_OPENAPI } from "./connector-templates.js";
// EPIC-024 Email Tools (T-0854).
import { MESSAGE_TRACE_OPENAPI } from "./message-trace.js";
import { HISTORICAL_SEARCH_OPENAPI } from "./historical-search.js";
import { MESSAGES_OPENAPI } from "./messages.js";
import { MAIL_RESTORES_OPENAPI } from "./mail-restores.js";
import { ENCRYPTION_OPENAPI } from "./encryption.js";
// EPIC-026 Teams & Voice (T-0856).
import { TEAMS_OPENAPI } from "./teams.js";
import { TEAMS_CREATE_OPENAPI } from "./teams-create.js";
import { TEAMS_LIFECYCLE_OPENAPI } from "./teams-lifecycle.js";
import { TEAMS_ACTIVITY_OPENAPI } from "./teams-activity.js";
import { TEAMS_LIS_OPENAPI } from "./teams-lis.js";
import { TEAMS_VOICE_OPENAPI } from "./teams-voice.js";
// EPIC-027 Sharing & Permissions (T-0857).
import { SHARING_REPORT_OPENAPI } from "./sharing-report.js";
import { SHARING_PERMISSIONS_OPENAPI } from "./sharing-permissions.js";
import { SHARING_EXTERNAL_USERS_OPENAPI } from "./sharing-external-users.js";
import { SHARING_LINKS_REMOVE_OPENAPI } from "./sharing-links-remove.js";
// EPIC-031 Secure Score (T-0861).
import { SECURE_SCORE_OPENAPI } from "./secure-score.js";
import { SECURE_SCORE_FLEET_OPENAPI } from "./secure-score-fleet.js";
import { SECURE_SCORE_PEERS_OPENAPI } from "./secure-score-peers.js";
import { SECURE_SCORE_TREND_OPENAPI } from "./secure-score-trend.js";
// EPIC-032 Audit Logs & Webhooks (T-0862).
import { AUDIT_SEARCH_OPENAPI } from "./audit-search.js";
import { AUDIT_SEARCHES_OPENAPI } from "./audit-searches.js";
import { AUDIT_COVERAGE_OPENAPI } from "./audit-coverage.js";
import { AUDIT_EXCLUSION_WINDOWS_OPENAPI } from "./audit-exclusion-windows.js";
import { WEBHOOKS_OPENAPI } from "./webhooks.js";
import { WEBHOOK_NOTIFY_OPENAPI } from "./webhook-notify.js";
// EPIC-033 Licensing (T-0863).
import { LICENSES_OPENAPI } from "./licenses.js";
import { LICENSE_ASSIGN_OPENAPI } from "./license-assign.js";
import { LICENSE_OPTIMIZATION_OPENAPI } from "./licenses-optimization.js";
import { LICENSE_PRICING_OPENAPI } from "./license-pricing.js";
// EPIC-034 Domains & DNS (T-0864).
import { DOMAINS_OPENAPI } from "./domains.js";
import { DOMAINS_ACTIONS_OPENAPI } from "./domains-actions.js";
import { DOMAINS_DNS_OPENAPI } from "./domains-dns.js";
import { DOMAINS_RECOMMENDATIONS_OPENAPI } from "./domains-recommendations.js";
import { DOMAINS_SCHEDULE_OPENAPI } from "./domains-schedule.js";
// EPIC-036 Compliance Test Packs and Custom Tests (T-0866).
import { TEST_PACKS_OPENAPI } from "./test-packs.js";
import { CUSTOM_TESTS_OPENAPI } from "./custom-tests.js";
// EPIC-037 Settings, Branding & Preferences (T-0867).
import { SETTINGS_OPENAPI } from "./settings.js";
import { BRANDING_OPENAPI } from "./branding.js";
import { FEATURE_FLAGS_OPENAPI } from "./feature-flags.js";
import { PREFERENCES_OPENAPI } from "./preferences.js";
import { LOGBOOK_OPENAPI } from "./logbook.js";
import { DIAGNOSTICS_OPENAPI } from "./diagnostics.js";
// EPIC-039 Template Library & Catalog (T-0869).
import { TEMPLATE_REPOS_OPENAPI } from "../templates/repo-routes.js";
// EPIC-040 Graph Explorer & Admin Tools (T-0870).
import { GRAPH_EXPLORER_OPENAPI } from "../tools/graph-explorer-routes.js";
import { GRAPH_PRESET_OPENAPI } from "../tools/graph-preset-routes.js";
import { TENANT_LOOKUP_OPENAPI } from "../tools/tenant-lookup-routes.js";
import { GEOIP_OPENAPI, DOMAIN_CHECK_OPENAPI } from "../tools/geoip-routes.js";
import { BREACH_LOOKUP_OPENAPI } from "../tools/breach-lookup-routes.js";
// EPIC-023 Contacts & Resources (T-0853).
import { CONTACTS_OPENAPI } from "./contacts.js";
import { CONTACTS_CRUD_OPENAPI } from "./contacts-crud.js";
import { CONTACTS_IMPORT_OPENAPI } from "./contacts-import.js";
import { CONTACT_TEMPLATES_OPENAPI } from "./contact-templates.js";
import { CONTACT_TEMPLATE_DEPLOY_OPENAPI } from "./contact-templates-deploy.js";
import { RESOURCES_OPENAPI } from "./resources.js";
import { RESOURCES_CRUD_OPENAPI } from "./resources-crud.js";
// EPIC-035 Backup & Restore (T-0865).
import { BACKUPS_OPENAPI } from "./backups.js";
import { BACKUP_SETTINGS_OPENAPI } from "./backup-settings.js";
import { BACKUP_RESTORE_PERMISSION, BACKUPS_RESTORE_OPENAPI } from "./backups-restore.js";
// EPIC-025 SharePoint Templates (T-0896).
import { SHAREPOINT_TEMPLATES_OPENAPI } from "./sharepoint-templates.js";
// EPIC-014 Groups CRUD & Convert (T-0900).
import { GROUPS_CRUD_OPENAPI } from "./groups-crud.js";
// EPIC-022 Spam, Quarantine & Allow/Block (T-0852).
import { QUARANTINE_OPENAPI } from "./quarantine.js";
import { QUARANTINE_BULK_OPENAPI } from "./quarantine-bulk.js";
import { QUARANTINE_POLICIES_OPENAPI } from "./quarantine-policies.js";
import { ALLOW_BLOCK_OPENAPI } from "./allow-block.js";
import { FILTERS_OPENAPI } from "./filters.js";
import { FILTER_TEMPLATES_OPENAPI } from "./filter-templates.js";
// EPIC-003 run starting points (T-0922).
import { RUN_TEMPLATES_OPENAPI } from "./run-templates.js";
// Shared Entra directory ID-to-name resolution.
import { DIRECTORY_RESOLVE_OPENAPI } from "./directory-resolve.js";
import { GROUP_MEMBERSHIP_OPENAPI } from "./groups-membership.js";
// MASTER_PLAN Phase 4A/5/9: Environment Profile, Unified Compliance Frameworks, Evidence Locker & Policies/POA&M.
import { ENVIRONMENT_PROFILE_OPENAPI } from "./environment-profile.js";
import { FRAMEWORKS_OPENAPI } from "./frameworks.js";
import { EVIDENCE_OPENAPI } from "./evidence.js";
import { POLICIES_POAM_OPENAPI } from "./policies-poam.js";
import { FLEET_DEVICES_OPENAPI } from "./fleet-devices.js";
import { NETWORK_POSTURE_OPENAPI } from "./network-posture.js";
import { INTUNE_BASELINES_OPENAPI } from "./intune-baselines.js";
import { PORTAL_SNAPSHOTS_OPENAPI } from "./portal-snapshots.js";
import { REMOTE_CONTROL_OPENAPI } from "./remote-control.js";
import { CLIENTS_OPENAPI } from "./clients.js";

export type OpenApiOperation = Record<string, unknown>;

export interface OpenApiFragment {
  readonly paths: Readonly<Record<string, Readonly<Record<string, OpenApiOperation>>>>;
  readonly schemas?: Readonly<Record<string, unknown>>;
}

export interface OpenApiDocument {
  openapi: string;
  info: {
    title: string;
    version: string;
    description?: string;
  };
  servers?: readonly { url: string; description?: string }[];
  paths: Record<string, Record<string, OpenApiOperation>>;
  components: Record<string, unknown>;
}

export interface MountedEndpoint {
  readonly method: string;
  readonly path: string;
}

export interface OpenApiMetadata {
  readonly operation?: OpenApiOperation;
  readonly permission?: string;
}

export interface RouteMetadataSource extends MountedEndpoint {
  readonly operation: OpenApiOperation;
  readonly permission: string;
}

/** Raised when a mounted endpoint has no path item or no permission declaration. */
export class OpenApiMetadataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OpenApiMetadataError";
  }
}

const HTTP_METHODS = new Set(["get", "put", "post", "delete", "options", "head", "patch", "trace"]);

/**
 * Reserved caller default (SPEC §4.1 item 4) for routes that require a signed-in
 * caller but evaluate no specific permission (identity and access preflight).
 */
export const AUTHENTICATED_PERMISSION = "authenticated";

/**
 * The route modules that own EPIC-038 path items. T-0744 (users, me), T-0745
 * (roles), T-0747 (api-clients), and T-0750 (access/check) publish their
 * metadata here; the generator consumes it and fails if a mounted endpoint
 * declares neither a path item nor a permission.
 */
export const ROUTE_OPENAPI_FRAGMENTS: readonly OpenApiFragment[] = [
  PORTAL_USERS_OPENAPI as unknown as OpenApiFragment,
  ME_OPENAPI as unknown as OpenApiFragment,
  ROLES_OPENAPI as unknown as OpenApiFragment,
  API_CLIENTS_OPENAPI as unknown as OpenApiFragment,
  ACCESS_CHECK_OPENAPI as unknown as OpenApiFragment,
  // EPIC-002 tenant credentials and onboarding (T-0917, T-0942).
  CREDENTIALS_OPENAPI as unknown as OpenApiFragment,
  ONBOARD_OPENAPI as unknown as OpenApiFragment,
  // EPIC-028 Incidents & Alerts (T-0858).
  INCIDENTS_OPENAPI as unknown as OpenApiFragment,
  INCIDENT_DETAIL_OPENAPI as unknown as OpenApiFragment,
  INCIDENT_ACTIONS_OPENAPI as unknown as OpenApiFragment,
  ALERTS_OPENAPI as unknown as OpenApiFragment,
  CHECK_ALERTS_OPENAPI as unknown as OpenApiFragment,
  // EPIC-029 Alerting & notifications (T-0859).
  ALERT_RULES_OPENAPI as unknown as OpenApiFragment,
  ALERT_RULES_TEST_OPENAPI as unknown as OpenApiFragment,
  ALERT_EVENTS_OPENAPI as unknown as OpenApiFragment,
  NOTIFICATIONS_OPENAPI as unknown as OpenApiFragment,
  // EPIC-019 Defender & Vulnerabilities (T-0849).
  DEFENDER_STATUS_OPENAPI as unknown as OpenApiFragment,
  DEFENDER_DEPLOY_OPENAPI as unknown as OpenApiFragment,
  DEFENDER_VULNERABILITIES_OPENAPI as unknown as OpenApiFragment,
  MDE_ONBOARDING_OPENAPI as unknown as OpenApiFragment,
  // Onboarding prerequisites preflight (T-0915).
  ONBOARDING_PREFLIGHT_OPENAPI as unknown as OpenApiFragment,
  // EPIC-021 Transport & Connectors (T-0851).
  TRANSPORT_RULES_OPENAPI as unknown as OpenApiFragment,
  CONNECTORS_OPENAPI as unknown as OpenApiFragment,
  TRANSPORT_RULE_TEMPLATES_OPENAPI as unknown as OpenApiFragment,
  CONNECTOR_TEMPLATES_OPENAPI as unknown as OpenApiFragment,
  // EPIC-024 Email Tools (T-0854).
  MESSAGE_TRACE_OPENAPI as unknown as OpenApiFragment,
  HISTORICAL_SEARCH_OPENAPI as unknown as OpenApiFragment,
  MESSAGES_OPENAPI as unknown as OpenApiFragment,
  MAIL_RESTORES_OPENAPI as unknown as OpenApiFragment,
  ENCRYPTION_OPENAPI as unknown as OpenApiFragment,
  // EPIC-026 Teams & Voice (T-0856).
  TEAMS_OPENAPI as unknown as OpenApiFragment,
  TEAMS_CREATE_OPENAPI as unknown as OpenApiFragment,
  TEAMS_LIFECYCLE_OPENAPI as unknown as OpenApiFragment,
  TEAMS_ACTIVITY_OPENAPI as unknown as OpenApiFragment,
  TEAMS_LIS_OPENAPI as unknown as OpenApiFragment,
  TEAMS_VOICE_OPENAPI as unknown as OpenApiFragment,
  // EPIC-027 Sharing & Permissions (T-0857).
  SHARING_REPORT_OPENAPI as unknown as OpenApiFragment,
  SHARING_PERMISSIONS_OPENAPI as unknown as OpenApiFragment,
  SHARING_EXTERNAL_USERS_OPENAPI as unknown as OpenApiFragment,
  SHARING_LINKS_REMOVE_OPENAPI as unknown as OpenApiFragment,
  // EPIC-031 Secure Score (T-0861).
  SECURE_SCORE_OPENAPI as unknown as OpenApiFragment,
  SECURE_SCORE_FLEET_OPENAPI as unknown as OpenApiFragment,
  SECURE_SCORE_PEERS_OPENAPI as unknown as OpenApiFragment,
  SECURE_SCORE_TREND_OPENAPI as unknown as OpenApiFragment,
  // EPIC-032 Audit Logs & Webhooks (T-0862).
  AUDIT_SEARCH_OPENAPI as unknown as OpenApiFragment,
  AUDIT_SEARCHES_OPENAPI as unknown as OpenApiFragment,
  AUDIT_COVERAGE_OPENAPI as unknown as OpenApiFragment,
  AUDIT_EXCLUSION_WINDOWS_OPENAPI as unknown as OpenApiFragment,
  WEBHOOKS_OPENAPI as unknown as OpenApiFragment,
  WEBHOOK_NOTIFY_OPENAPI as unknown as OpenApiFragment,
  // EPIC-033 Licensing (T-0863).
  LICENSES_OPENAPI as unknown as OpenApiFragment,
  LICENSE_ASSIGN_OPENAPI as unknown as OpenApiFragment,
  LICENSE_OPTIMIZATION_OPENAPI as unknown as OpenApiFragment,
  LICENSE_PRICING_OPENAPI as unknown as OpenApiFragment,
  // EPIC-034 Domains & DNS (T-0864).
  DOMAINS_OPENAPI as unknown as OpenApiFragment,
  DOMAINS_ACTIONS_OPENAPI as unknown as OpenApiFragment,
  DOMAINS_DNS_OPENAPI as unknown as OpenApiFragment,
  DOMAINS_RECOMMENDATIONS_OPENAPI as unknown as OpenApiFragment,
  DOMAINS_SCHEDULE_OPENAPI as unknown as OpenApiFragment,
  // EPIC-036 Compliance Test Packs and Custom Tests (T-0866).
  TEST_PACKS_OPENAPI as unknown as OpenApiFragment,
  CUSTOM_TESTS_OPENAPI as unknown as OpenApiFragment,
  // EPIC-037 Settings, Branding & Preferences (T-0867).
  SETTINGS_OPENAPI as unknown as OpenApiFragment,
  BRANDING_OPENAPI as unknown as OpenApiFragment,
  FEATURE_FLAGS_OPENAPI as unknown as OpenApiFragment,
  PREFERENCES_OPENAPI as unknown as OpenApiFragment,
  LOGBOOK_OPENAPI as unknown as OpenApiFragment,
  DIAGNOSTICS_OPENAPI as unknown as OpenApiFragment,
  // EPIC-039 Template Library & Catalog (T-0869).
  { paths: TEMPLATE_REPOS_OPENAPI } as unknown as OpenApiFragment,
  // EPIC-040 Graph Explorer & Admin Tools (T-0870).
  GRAPH_EXPLORER_OPENAPI as unknown as OpenApiFragment,
  GRAPH_PRESET_OPENAPI as unknown as OpenApiFragment,
  TENANT_LOOKUP_OPENAPI as unknown as OpenApiFragment,
  GEOIP_OPENAPI as unknown as OpenApiFragment,
  DOMAIN_CHECK_OPENAPI as unknown as OpenApiFragment,
  BREACH_LOOKUP_OPENAPI as unknown as OpenApiFragment,
  // EPIC-023 Contacts & Resources (T-0853).
  CONTACTS_OPENAPI as unknown as OpenApiFragment,
  CONTACTS_CRUD_OPENAPI as unknown as OpenApiFragment,
  CONTACTS_IMPORT_OPENAPI as unknown as OpenApiFragment,
  CONTACT_TEMPLATES_OPENAPI as unknown as OpenApiFragment,
  CONTACT_TEMPLATE_DEPLOY_OPENAPI as unknown as OpenApiFragment,
  RESOURCES_OPENAPI as unknown as OpenApiFragment,
  RESOURCES_CRUD_OPENAPI as unknown as OpenApiFragment,
  // EPIC-035 Backup & Restore (T-0865).
  BACKUPS_OPENAPI as unknown as OpenApiFragment,
  BACKUP_SETTINGS_OPENAPI as unknown as OpenApiFragment,
  BACKUPS_RESTORE_OPENAPI as unknown as OpenApiFragment,
  // EPIC-025 SharePoint Templates (T-0896).
  SHAREPOINT_TEMPLATES_OPENAPI as unknown as OpenApiFragment,
  // EPIC-014 Groups CRUD & Convert (T-0900).
  GROUPS_CRUD_OPENAPI as unknown as OpenApiFragment,
  // EPIC-022 Spam, Quarantine & Allow/Block (T-0852).
  QUARANTINE_BULK_OPENAPI as unknown as OpenApiFragment,
  QUARANTINE_OPENAPI as unknown as OpenApiFragment,
  QUARANTINE_POLICIES_OPENAPI as unknown as OpenApiFragment,
  ALLOW_BLOCK_OPENAPI as unknown as OpenApiFragment,
  FILTERS_OPENAPI as unknown as OpenApiFragment,
  FILTER_TEMPLATES_OPENAPI as unknown as OpenApiFragment,
  // EPIC-003 run starting points (T-0922).
  { paths: RUN_TEMPLATES_OPENAPI } as unknown as OpenApiFragment,
  // Shared Entra directory ID-to-name resolution.
  DIRECTORY_RESOLVE_OPENAPI as unknown as OpenApiFragment,
  // MASTER_PLAN Phase 4A/5/9: Environment Profile, Unified Compliance Frameworks, Evidence Locker & Policies/POA&M.
  { paths: ENVIRONMENT_PROFILE_OPENAPI } as unknown as OpenApiFragment,
  { paths: FRAMEWORKS_OPENAPI } as unknown as OpenApiFragment,
  { paths: EVIDENCE_OPENAPI } as unknown as OpenApiFragment,
  { paths: POLICIES_POAM_OPENAPI } as unknown as OpenApiFragment,
  { paths: FLEET_DEVICES_OPENAPI } as unknown as OpenApiFragment,
  { paths: NETWORK_POSTURE_OPENAPI } as unknown as OpenApiFragment,
  { paths: INTUNE_BASELINES_OPENAPI } as unknown as OpenApiFragment,
  { paths: PORTAL_SNAPSHOTS_OPENAPI } as unknown as OpenApiFragment,
  { paths: REMOTE_CONTROL_OPENAPI } as unknown as OpenApiFragment,
  { paths: CLIENTS_OPENAPI } as unknown as OpenApiFragment,
  // EPIC-014 group owners and members for the detail drawer.
  GROUP_MEMBERSHIP_OPENAPI as unknown as OpenApiFragment,
];

// Fragment operations that carry no `permission` because they require only an
// authenticated caller. Everything else resolves through `permissionForEndpoint`.
const FRAGMENT_PERMISSION_OVERRIDES: Readonly<Record<string, string>> = {
  "GET /me": AUTHENTICATED_PERMISSION,
  "POST /access/check": AUTHENTICATED_PERMISSION,
  // The check-alerts factory only checks authentication; the app mounts it behind
  // the incident read permission (T-0858).
  "GET /check-alerts": "Security.Incident.Read",
  // Restore's OpenAPI fragment carries the wildcard scope; map it to the concrete
  // taxonomy token registered in PermissionRegistry (T-0865).
  "POST /backups/{id}/restore": BACKUP_RESTORE_PERMISSION,
  "POST /backups/{id}/restore/preview": BACKUP_RESTORE_PERMISSION,
};

export const OPENAPI_SKELETON: OpenApiDocument = {
  openapi: "3.1.0",
  info: {
    title: "M365-Assess Portal API",
    version: "1.0.0",
    description:
      "Versioned portal API (ADR-0014 thin BFF). Generated from per-route metadata: " +
      "route modules declare their path items and permission and this document is " +
      "assembled from them, so it cannot drift from the implementation. It owns the " +
      "shared error and cursor-pagination schemas, the shared query parameters, and " +
      "the security schemes. External callers authenticate with OAuth client " +
      "credentials against api://<appId>/.default.",
  },
  servers: [{ url: "/v1", description: "Versioned API root." }],
  paths: {},
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
        description: "Portal user session token or API client access token.",
      },
      apiKeyAuth: {
        type: "apiKey",
        "in": "header",
        name: "X-API-Key",
        description: "External API client key (EPIC-038).",
      },
    },
    parameters: {
      Cursor: {
        name: "cursor",
        "in": "query",
        required: false,
        description:
          "Opaque cursor returned as `nextCursor` by the previous page. Clients must " +
          "treat it as opaque and must not parse it.",
        schema: { type: "string" },
      },
      Limit: {
        name: "limit",
        "in": "query",
        required: false,
        description: "Page size. Defaults to 100; hard maximum is 1000.",
        schema: { type: "integer", minimum: 1, maximum: 1000, default: 100 },
      },
    },
    schemas: {
      ErrorDetail: {
        type: "object",
        additionalProperties: true,
        description:
          "A code-specific detail entry. The `code` on the parent error is stable; " +
          "detail shapes are documented per error code.",
        properties: { field: { type: "string" }, reason: { type: "string" } },
      },
      Error: {
        type: "object",
        additionalProperties: false,
        required: ["code", "message", "correlationId"],
        description:
          "Structured error body (05-programming.md §3). Stable machine-readable `code`, " +
          "a client-safe `message`, optional per-code `details`, and the `correlationId` " +
          "used to trace the request in server logs. Never includes stack traces or secrets.",
        properties: {
          code: {
            type: "string",
            description: "Stable machine-readable error code, e.g. `run.not_found`.",
            examples: ["run.not_found"],
          },
          message: { type: "string", description: "Human-readable message safe to show to the caller." },
          details: { type: "array", items: { $ref: "#/components/schemas/ErrorDetail" } },
          correlationId: { type: "string", description: "Correlates the response with server logs." },
        },
      },
      CursorPage: {
        type: "object",
        additionalProperties: false,
        required: ["items", "nextCursor"],
        description:
          "Cursor-paginated collection. Route tickets layer typed items onto this shape " +
          "with `allOf` (or `items` for a concrete collection) so pagination stays defined " +
          "in exactly one place.",
        properties: {
          items: { type: "array", description: "The page items.", items: {} },
          nextCursor: {
            type: ["string", "null"],
            description:
              "Opaque cursor for the next page, or `null` when this is the last page. " +
              "Clients pass it back as the `cursor` query parameter.",
          },
        },
      },
    },
    responses: {
      Error: {
        description: "Structured error response.",
        content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } },
      },
    },
  },
};

export function normalizeOpenApiPath(path: string): string {
  const rooted = path.startsWith("/") ? path : `/${path}`;
  const withoutVersion = rooted === "/v1" ? "/" : rooted.replace(/^\/v1(?=\/)/, "");
  return withoutVersion.replace(/:([A-Za-z0-9_]+)/g, "{$1}");
}

function operationKey(method: string, path: string): string {
  return `${method.toUpperCase()} ${normalizeOpenApiPath(path)}`;
}

function readPermission(operation: OpenApiOperation): string | undefined {
  const value = operation["permission"];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function isHttpMethod(method: string): boolean {
  return HTTP_METHODS.has(method.toLowerCase());
}

function camelCaseOperationId(method: string, path: string): string {
  const segments = normalizeOpenApiPath(path)
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) =>
      segment
        .replace(/[{}]/g, "")
        .split(/[^A-Za-z0-9]+/)
        .filter((part) => part.length > 0)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
        .join(""),
    );
  return `${method.toLowerCase()}${segments.join("")}`;
}

function uniqueOperationId(candidate: string, used: Set<string>): string {
  let id = candidate.length > 0 ? candidate : "operation";
  let suffix = 2;
  while (used.has(id)) {
    id = `${candidate}${suffix}`;
    suffix += 1;
  }
  used.add(id);
  return id;
}

function fragmentSchemas(): Record<string, unknown> {
  const schemas: Record<string, unknown> = {};
  for (const fragment of ROUTE_OPENAPI_FRAGMENTS) {
    if (fragment.schemas !== undefined) {
      Object.assign(schemas, fragment.schemas);
    }
  }
  return schemas;
}

/**
 * Every endpoint the document must cover: the path items route modules declare
 * plus every entry in the endpoint permission registry (the mounted endpoints).
 */
export function collectMountedEndpoints(): MountedEndpoint[] {
  const endpoints: MountedEndpoint[] = [];
  const seen = new Set<string>();
  for (const fragment of ROUTE_OPENAPI_FRAGMENTS) {
    for (const [path, methods] of Object.entries(fragment.paths)) {
      for (const method of Object.keys(methods)) {
        if (!isHttpMethod(method)) continue;
        const key = operationKey(method, path);
        if (seen.has(key)) continue;
        seen.add(key);
        endpoints.push({ method: method.toUpperCase(), path });
      }
    }
  }
  for (const entry of PermissionRegistry) {
    const key = operationKey(entry.method, entry.path);
    if (seen.has(key)) continue;
    seen.add(key);
    endpoints.push({ method: entry.method, path: entry.path });
  }
  return endpoints;
}

/**
 * Route metadata keyed by `METHOD /normalized-path`: the declared path item and
 * permission, if any. Registry-only endpoints get a synthesized operation so the
 * document still lists them; their permission comes from the registry.
 */
export function buildRouteMetadata(): Map<string, OpenApiMetadata> {
  const metadata = new Map<string, OpenApiMetadata>();
  const usedIds = new Set<string>();
  for (const fragment of ROUTE_OPENAPI_FRAGMENTS) {
    for (const [path, methods] of Object.entries(fragment.paths)) {
      for (const [method, operation] of Object.entries(methods)) {
        if (!isHttpMethod(method)) continue;
        const key = operationKey(method, path);
        const operationId = operation["operationId"];
        if (typeof operationId === "string") usedIds.add(operationId);
        const permission = FRAGMENT_PERMISSION_OVERRIDES[key] ?? readPermission(operation);
        metadata.set(key, permission === undefined ? { operation } : { operation, permission });
      }
    }
  }
  for (const entry of PermissionRegistry) {
    const key = operationKey(entry.method, entry.path);
    if (metadata.has(key)) continue;
    const operationId = uniqueOperationId(
      camelCaseOperationId(entry.method, normalizeOpenApiPath(entry.path)),
      usedIds,
    );
    metadata.set(key, {
      operation: {
        operationId,
        summary: `${entry.method.toUpperCase()} ${normalizeOpenApiPath(entry.path)}`,
        responses: { "200": { description: "Successful response." } },
      },
      permission: entry.permission,
    });
  }
  return metadata;
}

/**
 * Resolve each mounted endpoint to its path item and permission. Throws when a
 * mounted endpoint declares no path item, or no permission anywhere (neither on
 * the operation nor in the registry), so a route cannot silently ship undocumented.
 */
export function collectRouteMetadata(
  endpoints: readonly MountedEndpoint[],
  metadata: ReadonlyMap<string, OpenApiMetadata>,
  fallbackPermission: (method: string, path: string) => string | undefined = permissionForEndpoint,
): RouteMetadataSource[] {
  const seen = new Set<string>();
  const sources: RouteMetadataSource[] = [];
  for (const endpoint of endpoints) {
    const key = operationKey(endpoint.method, endpoint.path);
    if (seen.has(key)) continue;
    seen.add(key);
    const declared = metadata.get(key);
    if (declared?.operation === undefined) {
      throw new OpenApiMetadataError(
        `mounted endpoint ${endpoint.method.toUpperCase()} ${normalizeOpenApiPath(endpoint.path)} has no OpenAPI path item`,
      );
    }
    const permission = declared.permission ?? fallbackPermission(endpoint.method, endpoint.path);
    if (permission === undefined) {
      throw new OpenApiMetadataError(
        `mounted endpoint ${endpoint.method.toUpperCase()} ${normalizeOpenApiPath(endpoint.path)} has no permission declaration`,
      );
    }
    sources.push({
      method: endpoint.method.toUpperCase(),
      path: normalizeOpenApiPath(endpoint.path),
      operation: declared.operation,
      permission,
    });
  }
  return sources;
}

// OpenAPI 3.1 requires a `description` on every Response Object; route modules
// may publish a bare `{}` placeholder, so fill one in rather than emit an
// invalid document.
function withResponseDescriptions(operation: OpenApiOperation): OpenApiOperation {
  const responses = operation["responses"];
  if (typeof responses !== "object" || responses === null) {
    return operation;
  }
  const normalized: Record<string, unknown> = {};
  for (const [status, response] of Object.entries(responses as Record<string, unknown>)) {
    const record = typeof response === "object" && response !== null ? (response as Record<string, unknown>) : {};
    normalized[status] =
      typeof record["description"] === "string" ? record : { ...record, description: "Response." };
  }
  return { ...operation, responses: normalized };
}

function publishedOperation(source: RouteMetadataSource): OpenApiOperation {
  const operation: OpenApiOperation = withResponseDescriptions({ ...source.operation });
  delete operation["permission"];
  operation["x-permission"] = source.permission;
  if (source.permission !== PUBLIC_PERMISSION && operation["security"] === undefined) {
    operation["security"] = [{ bearerAuth: [] }];
  }
  return operation;
}

export interface BuildOpenApiOptions {
  readonly skeleton?: OpenApiDocument;
  readonly schemas?: Readonly<Record<string, unknown>>;
}

export function buildOpenApiDocument(
  sources: readonly RouteMetadataSource[],
  options: BuildOpenApiOptions = {},
): OpenApiDocument {
  const document: OpenApiDocument = structuredClone(options.skeleton ?? OPENAPI_SKELETON);
  for (const source of sources) {
    const path = normalizeOpenApiPath(source.path);
    const method = source.method.toLowerCase();
    const pathItem = document.paths[path] ?? {};
    pathItem[method] = publishedOperation(source);
    document.paths[path] = pathItem;
  }
  const schemas = { ...((document.components["schemas"] as Record<string, unknown> | undefined) ?? {}) };
  Object.assign(schemas, fragmentSchemas(), options.schemas ?? {});
  document.components["schemas"] = schemas;
  document.paths = Object.fromEntries(
    Object.entries(document.paths).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
  );
  assertValidOpenApi31(document);
  return document;
}

/**
 * Structural OpenAPI 3.1 validation: version, required info, path-item shape,
 * response objects, and security-scheme references. Kept dependency-free so the
 * generator validates every document it builds.
 */
export function assertValidOpenApi31(document: OpenApiDocument): void {
  if (!/^3\.1\.\d+$/.test(document.openapi)) {
    throw new OpenApiMetadataError(`unsupported OpenAPI version '${document.openapi}'`);
  }
  if (
    typeof document.info !== "object" ||
    document.info === null ||
    typeof document.info.title !== "string" ||
    typeof document.info.version !== "string"
  ) {
    throw new OpenApiMetadataError("info.title and info.version are required");
  }
  const schemes = new Set(
    Object.keys((document.components["securitySchemes"] as Record<string, unknown> | undefined) ?? {}),
  );
  for (const [path, pathItem] of Object.entries(document.paths)) {
    if (!path.startsWith("/")) {
      throw new OpenApiMetadataError(`path '${path}' must start with '/'`);
    }
    const methods = Object.keys(pathItem).filter((method) => isHttpMethod(method));
    if (methods.length === 0) {
      throw new OpenApiMetadataError(`path '${path}' declares no operations`);
    }
    for (const method of methods) {
      const operation = pathItem[method];
      if (typeof operation !== "object" || operation === null) {
        throw new OpenApiMetadataError(`operation ${method.toUpperCase()} ${path} is not an object`);
      }
      const responses = operation["responses"];
      if (typeof responses !== "object" || responses === null) {
        throw new OpenApiMetadataError(`operation ${method.toUpperCase()} ${path} has no responses`);
      }
      for (const [status, response] of Object.entries(responses as Record<string, unknown>)) {
        if (
          typeof response !== "object" ||
          response === null ||
          typeof (response as Record<string, unknown>)["description"] !== "string"
        ) {
          throw new OpenApiMetadataError(
            `response ${status} for ${method.toUpperCase()} ${path} has no description`,
          );
        }
      }
      const security = operation["security"];
      if (Array.isArray(security)) {
        for (const requirement of security) {
          for (const name of Object.keys(requirement as Record<string, unknown>)) {
            if (!schemes.has(name)) {
              throw new OpenApiMetadataError(
                `operation ${method.toUpperCase()} ${path} references unknown security scheme '${name}'`,
              );
            }
          }
        }
      }
    }
  }
}

const MOUNTED_ENDPOINTS = collectMountedEndpoints();
const ROUTE_METADATA = buildRouteMetadata();
const ROUTE_SOURCES = collectRouteMetadata(MOUNTED_ENDPOINTS, ROUTE_METADATA);

/** The generated document, served as JSON and rendered into portal.v1.yaml. */
export const OPENAPI_DOCUMENT: OpenApiDocument = buildOpenApiDocument(ROUTE_SOURCES);

export { OPENAPI_JSON_PATH, OPENAPI_VERSIONED_JSON_PATH };

// `yaml` is a tooling-only dependency (the served document is JSON), so it is
// imported lazily: the route never loads it, and generation/reading YAML does.
export async function renderOpenApiYaml(document: OpenApiDocument = OPENAPI_DOCUMENT): Promise<string> {
  const { stringify } = await import("yaml");
  return stringify(document, { lineWidth: 0 });
}

/** Read the checked-in portal.v1.yaml (the rendering drift-tested against the served document). */
export async function loadCheckedInOpenApiDocument(): Promise<OpenApiDocument> {
  const { parse } = await import("yaml");
  const require = createRequire(import.meta.url);
  const resolved = require.resolve("@m365-assess/contracts/openapi");
  return parse(readFileSync(resolved, "utf8")) as OpenApiDocument;
}

export function createOpenApiRoutes(document: OpenApiDocument = OPENAPI_DOCUMENT): Route[] {
  const handler = (): RouteResponse => ({ status: 200, body: document });
  return [
    { method: "GET", path: OPENAPI_JSON_PATH, handler },
    { method: "GET", path: OPENAPI_VERSIONED_JSON_PATH, handler },
  ];
}
