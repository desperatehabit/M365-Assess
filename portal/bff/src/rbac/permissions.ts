// Endpoint permission registry (EPIC-038 SPEC §4.1, §7). Every API endpoint
// resolves to exactly one permission; the completeness test in
// permissions.test.ts fails the build when an endpoint lacks one.
//
// The registry is projected from endpoint metadata owned by the route modules
// (path and permission constants plus the OpenAPI fragments the wiring ticket
// merges into portal.v1.yaml), so permission values are referenced, never
// retyped. The served contract document keeps `paths: {}` by design; the
// per-module fragments are the machine-readable source this file derives from.
import { OPENAPI_ROUTE } from "../server.js";
import {
  API_CLIENT_PATH,
  API_CLIENT_ROTATE_PATH,
  API_CLIENTS_OPENAPI,
  API_CLIENTS_PATH,
} from "../routes/api-clients.js";
import {
  BASELINES_CATALOG_PATH,
  BASELINES_CATALOG_PERMISSION,
} from "../routes/baselines-catalog.js";
import { CA_TEMPLATE_PERMISSIONS } from "../routes/ca-templates.js";
import {
  DASHBOARD_LAYOUT_OPENAPI,
  DASHBOARD_LAYOUT_PATH,
} from "../routes/dashboard-layout.js";
import {
  CVE_EXCEPTION_PATH,
  CVE_EXCEPTIONS_PATH,
  DEFENDER_READ_PERMISSION as CVE_EXCEPTION_READ_PERMISSION,
  DEFENDER_WRITE_PERMISSION as CVE_EXCEPTION_WRITE_PERMISSION,
} from "../routes/defender-cve-exceptions.js";
import {
  DEFENDER_TEMPLATE_PATH,
  DEFENDER_TEMPLATE_READ_PERMISSION,
  DEFENDER_TEMPLATE_WRITE_PERMISSION,
  DEFENDER_TEMPLATES_PATH,
} from "../routes/defender-templates.js";
import {
  DEFENDER_STATUS_PATH,
  DEFENDER_STATUS_READ_PERMISSION,
} from "../routes/defender-status.js";
import {
  DEFENDER_DEPLOY_PATH,
  DEFENDER_DEPLOY_WRITE_PERMISSION,
} from "../routes/defender-deploy.js";
import {
  VULNERABILITIES_PATH,
  VULNERABILITIES_READ_PERMISSION,
  VULNERABILITY_DEVICES_PATH,
} from "../routes/defender-vulnerabilities.js";
import {
  MDE_ONBOARDING_PATH,
  MDE_ONBOARDING_READ_PERMISSION,
} from "../routes/defender-mde-onboarding.js";
import {
  TRANSPORT_READ_PERMISSION,
  TRANSPORT_RULES_ITEM_PATH,
  TRANSPORT_RULES_PATH,
  TRANSPORT_WRITE_PERMISSION,
} from "../routes/transport-rules.js";
import {
  CONNECTOR_ITEM_PATH,
  CONNECTORS_PATH,
} from "../routes/connectors.js";
import {
  TRANSPORT_RULE_TEMPLATE_CLONE_PATH,
  TRANSPORT_RULE_TEMPLATE_DEPLOY_PATH,
  TRANSPORT_RULE_TEMPLATE_PATH,
  TRANSPORT_RULE_TEMPLATE_PERMISSIONS,
  TRANSPORT_RULE_TEMPLATES_PATH,
} from "../routes/transport-rule-templates.js";
import {
  CONNECTOR_TEMPLATE_CLONE_PATH,
  CONNECTOR_TEMPLATE_DEPLOY_PATH,
  CONNECTOR_TEMPLATE_PATH,
  CONNECTOR_TEMPLATE_PERMISSIONS,
  CONNECTOR_TEMPLATES_PATH,
} from "../routes/connector-templates.js";
import {
  ENCRYPTION_PATH,
  ENCRYPTION_READ_PERMISSION,
  ENCRYPTION_WRITE_PERMISSION,
} from "../routes/encryption.js";
import {
  HISTORICAL_SEARCH_CANCEL_PATH,
  HISTORICAL_SEARCH_JOB_PATH,
  HISTORICAL_SEARCH_PATH,
  HISTORICAL_SEARCH_PERMISSION,
} from "../routes/historical-search.js";
import {
  MAIL_RESTORE_JOB_PATH,
  MAIL_RESTORES_PATH,
  MAIL_RESTORE_PERMISSION,
} from "../routes/mail-restores.js";
import { MESSAGE_TRACE_PATH, MESSAGE_TRACE_READ_PERMISSION } from "../routes/message-trace.js";
import { MESSAGE_DETAIL_PATH, MESSAGES_READ_PERMISSION } from "../routes/messages.js";
import { TEAMS_PATH, TEAMS_READ_PERMISSION } from "../routes/teams.js";
import { TEAMS_CREATE_PATH, TEAMS_WRITE_PERMISSION } from "../routes/teams-create.js";
import {
  TEAMS_LIFECYCLE_ARCHIVE_PATH,
  TEAMS_LIFECYCLE_CLONE_PATH,
  TEAMS_LIFECYCLE_ITEM_PATH,
} from "../routes/teams-lifecycle.js";
import { TEAMS_ACTIVITY_PATH } from "../routes/teams-activity.js";
import {
  TEAMS_LIS_BASE_PATH,
  TEAMS_LIS_ITEM_PATH,
  TEAMS_VOICE_PERMISSION,
} from "../routes/teams-lis.js";
import {
  TEAMS_VOICE_NUMBERS_PATH,
  TEAMS_VOICE_NUMBER_ITEM_PATH,
  TEAMS_VOICE_POLICY_PATH,
  TEAMS_VOICE_READ_PERMISSION,
  TEAMS_VOICE_WRITE_PERMISSION,
} from "../routes/teams-voice.js";
import {
  SHARING_REPORT_PATH,
  SHARING_REPORT_READ_PERMISSION,
} from "../routes/sharing-report.js";
import {
  SHARING_PERMISSIONS_PATH,
  SHARING_READ_PERMISSION as SHARING_PERMISSIONS_READ_PERMISSION,
} from "../routes/sharing-permissions.js";
import {
  EXTERNAL_USER_ACCESS_PATH,
  EXTERNAL_USERS_PATH,
} from "../routes/sharing-external-users.js";
import {
  SHARING_LINKS_REMOVE_PATH,
  SHARING_WRITE_PERMISSION,
} from "../routes/sharing-links-remove.js";
import {
  DEVICE_ACTIONS_HISTORY_OPENAPI,
  DEVICE_ACTIONS_HISTORY_PATH,
} from "../routes/device-actions-history.js";
import {
  GROUP_TEMPLATE_ITEM_PATH,
  GROUP_TEMPLATES_PATH,
  GROUP_TEMPLATES_PERMISSION,
} from "../routes/group-templates.js";
import { HEALTH_PATH } from "../routes/health.js";
import { ONEDRIVE_OPENAPI } from "../routes/onedrive.js";
import { SHAREPOINT_BROWSE_OPENAPI } from "../routes/sharepoint-browse.js";
import { SHAREPOINT_SITE_LIFECYCLE_OPENAPI } from "../routes/sharepoint-site-lifecycle.js";
import { SHAREPOINT_SITES_OPENAPI } from "../routes/sharepoint-sites.js";
import {
  SHAREPOINT_SITES_BASE_PATH,
  SHAREPOINT_WRITE_PERMISSION as SHAREPOINT_CREATE_PERMISSION,
} from "../routes/sharepoint-sites-create.js";
import { SHAREPOINT_STORAGE_OPENAPI } from "../routes/sharepoint-storage.js";
import { INTUNE_TEMPLATE_PERMISSIONS } from "../routes/intune-templates.js";
import { CREDENTIALS_OPENAPI } from "../routes/credentials.js";
import { DEVICE_BITLOCKER_OPENAPI } from "../routes/device-bitlocker.js";
import { DEVICE_LAPS_OPENAPI } from "../routes/device-laps.js";
import { DEVICES_OPENAPI } from "../routes/devices.js";
import { DEVICE_DETAIL_OPENAPI } from "../routes/device-detail.js";
import { DEVICE_ACTIONS_OPENAPI } from "../routes/device-actions.js";
import {
  ASSIGNMENT_FILTER_PATH,
  ASSIGNMENT_FILTER_PERMISSIONS,
  ASSIGNMENT_FILTERS_PATH,
  FILTER_TEMPLATE_DEPLOY_PATH,
  FILTER_TEMPLATE_PATH,
  FILTER_TEMPLATES_PATH,
} from "../routes/intune-assignment-filters.js";
import { INTUNE_COMPARE_PATH, INTUNE_COMPARE_PERMISSION } from "../routes/intune-compare.js";
import { INTUNE_CRUD_BASE_PATH, INTUNE_CRUD_ITEM_PATH } from "../routes/intune-policies-crud.js";
import {
  INTUNE_POLICIES_PATH,
  INTUNE_POLICY_PATH,
  INTUNE_READ_PERMISSION,
  INTUNE_WRITE_PERMISSION,
} from "../routes/intune-policies.js";
import {
  REUSABLE_SETTING_TEMPLATE_PATH,
  REUSABLE_SETTING_TEMPLATES_PATH,
  REUSABLE_SETTINGS_PATH,
  REUSABLE_SETTINGS_PERMISSIONS,
  REUSABLE_SETTINGS_SYNC_PATH,
} from "../routes/intune-reusable-settings.js";
import { INTUNE_TEMPLATE_DEPLOY_PATH } from "../routes/intune-templates-deploy.js";
import { APP_PACKAGES_UPLOAD_PATH, APP_PACKAGE_DOWNLOAD_PATH } from "../routes/app-packages.js";
import { APP_TEMPLATES_PATH, APP_TEMPLATE_DEPLOY_PATH, APP_TEMPLATE_PATH } from "../routes/application-templates.js";
import {
  AUTOPILOT_DEVICES_PATH,
  AUTOPILOT_DEVICE_PATH,
  AUTOPILOT_IMPORT_PATH,
  AUTOPILOT_PROFILES_PATH,
  AUTOPILOT_READ_PERMISSION,
  AUTOPILOT_TEMPLATES_PATH,
  AUTOPILOT_TEMPLATE_PATH,
  AUTOPILOT_WRITE_PERMISSION,
} from "../routes/autopilot.js";
import {
  AUTOPILOT_PROFILES_WRITE_PATH,
  AUTOPILOT_PROFILE_ASSIGNMENTS_PATH,
  AUTOPILOT_PROFILE_WRITE_PATH,
  AUTOPILOT_TEMPLATE_DEPLOY_PATH,
} from "../routes/autopilot-profiles-write.js";
import {
  ENROLLMENT_PROFILES_PATH,
  ENROLLMENT_PROFILE_ASSIGN_PATH,
  ENROLLMENT_PROFILE_PATH,
  ENROLLMENT_TEMPLATES_PATH,
  ENROLLMENT_TEMPLATE_PATH,
} from "../routes/enrollment-profiles.js";
import { INTUNE_APP_STATUS_PATH } from "../routes/intune-app-status.js";
import { INTUNE_APPS_PATH, INTUNE_APPS_READ_PERMISSION, INTUNE_APPS_WRITE_PERMISSION } from "../routes/intune-apps.js";
import { INTUNE_APP_ASSIGN_PATH } from "../routes/intune-apps-assign.js";
import { INTUNE_APP_PATH } from "../routes/intune-apps-crud.js";
import { INTUNE_APPS_QUEUE_PATH, INTUNE_APPS_QUEUE_RERUN_PATH, INTUNE_APPS_UPLOAD_PATH } from "../routes/intune-apps-queue.js";
import { GDAP_OPENAPI } from "../routes/gdap.js";
import { ONBOARD_OPENAPI } from "../routes/onboard.js";
import { ONBOARDING_PREFLIGHT_OPENAPI } from "../routes/onboarding-preflight.js";
import { TENANT_GROUPS_OPENAPI } from "../routes/tenant-groups.js";
import { TENANT_VARIABLES_OPENAPI } from "../routes/tenant-variables.js";
import { TENANTS_OPENAPI } from "../routes/tenants.js";
import { TEST_CONNECTION_OPENAPI } from "../routes/test-connection.js";
import { POWER_BI_ACCESS_OPENAPI } from "../routes/power-bi-access.js";
import { REMEDIATION_INPUTS_OPENAPI } from "../routes/remediation-inputs.js";
import { REMEDIATION_ALLOWLIST_OPENAPI } from "../routes/remediation-allowlist.js";
import { REPORT_TEMPLATE_PERMISSIONS } from "../routes/report-templates.js";
import { REPORTS_PERMISSIONS } from "../routes/reports.js";
import { REMEDIATION_OPENAPI } from "../routes/remediation.js";
import { SCHEDULE_PERMISSIONS, SCHEDULE_SYSTEM_PATH, SCHEDULES_OPENAPI } from "../routes/schedules.js";
import { SCRIPTS_OPENAPI } from "../routes/scripts.js";
import { SSP_OPENAPI } from "../routes/ssp.js";
import { CIS_OPENAPI } from "../routes/cis.js";
import { ENVIRONMENT_PROFILE_OPENAPI } from "../routes/environment-profile.js";
import { FRAMEWORKS_OPENAPI } from "../routes/frameworks.js";
import { EVIDENCE_OPENAPI } from "../routes/evidence.js";
import { POLICIES_POAM_OPENAPI } from "../routes/policies-poam.js";
import { FLEET_DEVICES_OPENAPI } from "../routes/fleet-devices.js";
import { NETWORK_POSTURE_OPENAPI } from "../routes/network-posture.js";
import { INTUNE_BASELINES_OPENAPI } from "../routes/intune-baselines.js";
import { PORTAL_SNAPSHOTS_OPENAPI } from "../routes/portal-snapshots.js";
import { REMOTE_CONTROL_OPENAPI } from "../routes/remote-control.js";
import { CLIENTS_OPENAPI } from "../routes/clients.js";
import { JOBS_OPENAPI } from "../routes/jobs.js";
import { BASELINE_ADVANCE_PATH, BASELINE_ADVANCE_PERMISSION } from "../routes/baselines-advance.js";
import { BASELINE_ALIGNMENT_PATH, BASELINE_ALIGNMENT_PERMISSION } from "../routes/baselines-alignment.js";
import { BASELINES_FLEET_OPENAPI } from "../routes/baselines-fleet.js";
import { BASELINE_MIGRATE_PATH } from "../routes/baselines-migrate.js";
import { BASELINES_OPENAPI, BASELINES_PERMISSIONS } from "../routes/baselines.js";
import { DRIFT_BULK_OPENAPI } from "../routes/drift-bulk.js";
import { DRIFT_DENY_OPENAPI } from "../routes/drift-deny.js";
import { DRIFT_REPORT_OPENAPI } from "../routes/drift-report.js";
import { DRIFT_TRIAGE_OPENAPI } from "../routes/drift-triage.js";
import { DRIFT_OPENAPI } from "../routes/drift.js";
import { STANDARDS_ALIGNMENT_OPENAPI } from "../routes/standards-alignment.js";
import { STANDARDS_CATALOG_OPENAPI } from "../routes/standards-catalog.js";
import { STANDARDS_RUN_OPENAPI } from "../routes/standards-run.js";
import { STANDARDS_TEMPLATES_OPENAPI } from "../routes/standards-templates.js";
import {
  DASHBOARD_FLEET_PATH,
  DASHBOARD_READ_PERMISSION,
  DASHBOARD_TENANT_PATH,
  DASHBOARD_WIDGETS_PATH,
} from "../routes/dashboard.js";
import { CA_COVERAGE_PATH, CA_HISTORY_PATH, CA_READ_PERMISSION } from "../routes/ca-coverage.js";
import {
  CA_NAMED_LOCATIONS_BASE_PATH,
  CA_NAMED_LOCATIONS_ITEM_PATH,
  CA_WRITE_PERMISSION,
} from "../routes/ca-named-locations.js";
import { CA_POLICIES_BASE_PATH, CA_POLICIES_ITEM_PATH } from "../routes/ca-policies-crud.js";
import { CA_REPORT_ONLY_PATH } from "../routes/ca-report-only.js";
import { CA_DEPLOY_PERMISSION, CA_TEMPLATE_DEPLOY_PATH } from "../routes/ca-templates-deploy.js";
import { GROUP_TEMPLATE_DEPLOY_PATH } from "../routes/group-templates-deploy.js";
import {
  GROUPS_BASE_PATH,
  GROUPS_CONVERT_PATH,
  GROUPS_ITEM_PATH,
  GROUPS_WRITE_PERMISSION,
} from "../routes/groups-crud.js";
import { GROUP_DELIVERY_PATH, GROUP_GAL_PATH } from "../routes/groups-gal.js";
import { DIRECTORY_RESOLVE_OPENAPI } from "../routes/directory-resolve.js";
import { GROUPS_READ_PERMISSION } from "../routes/groups-list.js";
import { GROUP_MEMBERS_BULK_PATH, GROUP_OWNERS_BULK_PATH } from "../routes/groups-members.js";
import { GROUP_MEMBERSHIP_OPENAPI } from "../routes/groups-membership.js";
import { GROUP_USAGE_PATH } from "../routes/groups-usage.js";
import { BEC_OPENAPI } from "../routes/bec.js";
import { OFFBOARDING_OPENAPI } from "../routes/offboarding.js";
import { USER_TEMPLATES_OPENAPI } from "../routes/user-templates.js";
import { USERS_OPENAPI } from "../routes/users.js";
import { AUTH_METHODS_POLICY_OPENAPI } from "../routes/auth-methods-policy.js";
import { MFA_OPENAPI } from "../routes/mfa.js";
import {
  JIT_GRANT_EXTEND_PATH,
  JIT_GRANT_REVOKE_PATH,
  JIT_GRANTS_PATH,
  ROLES_READ_PERMISSION,
  ROLES_WRITE_PERMISSION,
} from "../routes/jit-grants.js";
import { JIT_TEMPLATE_ITEM_PATH, JIT_TEMPLATES_PATH } from "../routes/jit-templates.js";
import { PIM_ASSIGNMENTS_PATH } from "../routes/pim.js";
import { PIM_REQUEST_ITEM_PATH, PIM_REQUEST_TRANSITION_PATH, PIM_REQUESTS_PATH } from "../routes/pim-requests.js";
import {
  PIM_TEMPLATE_APPLY_PATH,
  PIM_TEMPLATE_COMPARE_PATH,
  PIM_TEMPLATE_ITEM_PATH,
  PIM_TEMPLATES_PATH,
  REMEDIATION_APPLY_PERMISSION as PIM_APPLY_PERMISSION,
} from "../routes/pim-settings-templates.js";
import { ROLE_ASSIGNMENTS_PATH } from "../routes/roles.js";
import { RUNS_CANCEL_PATH, RUNS_RETRY_PATH } from "../routes/runs-actions.js";
import { RUNS_ARTIFACTS_DOWNLOAD_PATH, RUNS_ARTIFACTS_LIST_PATH } from "../routes/runs-artifacts.js";
import { RUNS_CREATE_PATH } from "../routes/runs-create.js";
import { RUN_TEMPLATES_OPENAPI } from "../routes/run-templates.js";
import { RUNS_DETAIL_PATH, RUNS_RESULTS_PATH } from "../routes/runs-detail.js";
import { RUNS_EVENTS_PATH } from "../routes/runs-events.js";
import { RUNS_LIST_PATH } from "../routes/runs-list.js";
import {
  REGISTRATION_CAMPAIGN_PATH,
  REGISTRATION_CAMPAIGN_READ_PERMISSION,
  REGISTRATION_CAMPAIGN_WRITE_PERMISSION,
} from "../routes/registration-campaign.js";
import { MAILBOXES_OPENAPI, MAILBOXES_SETTINGS_OPENAPI, MAILBOXES_WRITE_OPENAPI } from "../routes/mailboxes.js";
import { MAILBOX_PERMISSIONS_OPENAPI, MAILBOX_PERMISSIONS_REPORT_OPENAPI } from "../routes/mailbox-permissions.js";
import { MAILBOX_REPORTS_OPENAPI } from "../routes/mailbox-reports.js";
import { MAILBOX_RULES_OPENAPI } from "../routes/mailbox-rules.js";
import { RETENTION_OPENAPI } from "../routes/retention.js";
import { VACATION_SCHEDULES_OPENAPI } from "../routes/vacation-schedules.js";
import { DELETED_MAILBOXES_OPENAPI } from "../routes/deleted-mailboxes.js";
import { DEVICE_DESTRUCTIVE_ACTIONS_OPENAPI } from "../routes/device-actions-destructive.js";
import { PURVIEW_DLP_OPENAPI } from "../routes/purview-dlp.js";
import { PURVIEW_DLP_WRITE_OPENAPI } from "../routes/purview-dlp-write.js";
import { PURVIEW_LABELS_OPENAPI } from "../routes/purview-labels.js";
import { PURVIEW_RETENTION_OPENAPI } from "../routes/purview-retention.js";
import { PURVIEW_CHANGES_OPENAPI } from "../routes/purview-changes.js";
import { SAFELINKS_OPENAPI } from "../routes/safelinks.js";
import {
  COMPLIANCE_TEMPLATE_DEPLOY_PATH,
  COMPLIANCE_TEMPLATE_ITEM_PATH,
  COMPLIANCE_TEMPLATES_PATH,
  PURVIEW_READ_PERMISSION as COMPLIANCE_READ_PERMISSION,
  PURVIEW_TEMPLATES_PERMISSION,
  PURVIEW_WRITE_PERMISSION as COMPLIANCE_DEPLOY_PERMISSION,
} from "../routes/compliance-templates.js";
import { PORTAL_USERS_OPENAPI } from "../routes/users.js";
import { ROLES_OPENAPI } from "../routes/roles.js";
// EPIC-028 Incidents & Alerts (T-0858).
import { INCIDENTS_OPENAPI, INCIDENTS_READ_PERMISSION } from "../routes/incidents.js";
import { INCIDENT_DETAIL_OPENAPI } from "../routes/incidents-detail.js";
import { INCIDENT_ACTIONS_OPENAPI } from "../routes/incidents-actions.js";
import { ALERTS_OPENAPI } from "../routes/alerts.js";
import { CHECK_ALERTS_PATH } from "../routes/check-alerts.js";
// EPIC-029 Alerting & notifications (T-0859).
import { ALERT_RULES_OPENAPI } from "../routes/alert-rules.js";
import { ALERT_RULES_TEST_OPENAPI } from "../routes/alert-rules-test.js";
import { ALERT_EVENTS_OPENAPI } from "../routes/alert-events.js";
import { NOTIFICATIONS_OPENAPI } from "../routes/notifications.js";
// EPIC-031 Secure Score (T-0861).
import { SECURE_SCORE_OPENAPI } from "../routes/secure-score.js";
import { SECURE_SCORE_FLEET_OPENAPI } from "../routes/secure-score-fleet.js";
import { SECURE_SCORE_PEERS_OPENAPI } from "../routes/secure-score-peers.js";
import { SECURE_SCORE_TREND_OPENAPI } from "../routes/secure-score-trend.js";
// EPIC-032 Audit Logs & Webhooks (T-0862).
import { AUDIT_SEARCH_OPENAPI } from "../routes/audit-search.js";
import { AUDIT_SEARCHES_OPENAPI } from "../routes/audit-searches.js";
import { AUDIT_COVERAGE_OPENAPI } from "../routes/audit-coverage.js";
import { AUDIT_EXCLUSION_WINDOWS_OPENAPI } from "../routes/audit-exclusion-windows.js";
import { WEBHOOKS_OPENAPI } from "../routes/webhooks.js";
import { WEBHOOK_NOTIFY_PATH } from "../routes/webhook-notify.js";
// EPIC-033 Licensing (T-0863).
import {
  LICENSES_OPENAPI,
} from "../routes/licenses.js";
import { LICENSE_ASSIGN_OPENAPI } from "../routes/license-assign.js";
import {
  LICENSE_OPTIMIZATION_OPENAPI,
} from "../routes/licenses-optimization.js";
import { LICENSE_PRICING_OPENAPI } from "../routes/license-pricing.js";
import {
  LICENSE_GATES_PATH,
  LICENSE_GATES_READ_PERMISSION,
} from "../routes/license-gates.js";
// EPIC-034 Domains & DNS (T-0864).
import { DOMAINS_OPENAPI } from "../routes/domains.js";
import { DOMAINS_ACTIONS_OPENAPI } from "../routes/domains-actions.js";
import { DOMAINS_DNS_OPENAPI } from "../routes/domains-dns.js";
import { DOMAINS_RECOMMENDATIONS_OPENAPI } from "../routes/domains-recommendations.js";
import { DOMAINS_SCHEDULE_OPENAPI } from "../routes/domains-schedule.js";
// EPIC-036 Compliance Test Packs and Custom Tests (T-0866).
import { TEST_PACKS_OPENAPI } from "../routes/test-packs.js";
import { CUSTOM_TESTS_OPENAPI } from "../routes/custom-tests.js";
// EPIC-037 Settings, Branding & Preferences (T-0867).
import { SETTINGS_OPENAPI } from "../routes/settings.js";
import { BRANDING_OPENAPI } from "../routes/branding.js";
import { FEATURE_FLAGS_OPENAPI } from "../routes/feature-flags.js";
import { PREFERENCES_OPENAPI } from "../routes/preferences.js";
import { LOGBOOK_OPENAPI } from "../routes/logbook.js";
import { DIAGNOSTICS_OPENAPI } from "../routes/diagnostics.js";
// EPIC-039 Template Library & Catalog (T-0869).
import {
  TEMPLATE_LIBRARY_PATH,
  TEMPLATE_LIBRARY_PERMISSIONS,
} from "../templates/library-routes.js";
import {
  TEMPLATE_REPOS_OPENAPI,
} from "../templates/repo-routes.js";
import {
  TEMPLATE_LIBRARY_CLONE_PATH,
  TEMPLATE_LIBRARY_CLONE_PERMISSION,
} from "../templates/clone-routes.js";
import {
  TEMPLATE_PACKAGES_PATH,
  TEMPLATE_PACKAGE_EXPORT_PATH,
  TEMPLATES_READ_PERMISSION,
  TEMPLATES_WRITE_PERMISSION,
} from "../templates/package-routes.js";
import { SAVE_TO_GITHUB_PATH, SAVE_TO_GITHUB_PERMISSION } from "../templates/save-to-github.js";
// EPIC-040 Graph Explorer & Admin Tools (T-0870).
import { GRAPH_EXPLORER_OPENAPI } from "../tools/graph-explorer-routes.js";
import { GRAPH_PRESET_OPENAPI } from "../tools/graph-preset-routes.js";
import { TENANT_LOOKUP_OPENAPI } from "../tools/tenant-lookup-routes.js";
import {
  BREACH_ADMIN_SCOPE,
  BREACH_LOOKUP_PATH,
} from "../tools/breach-lookup-routes.js";
import { APPROVAL_ADMIN_SCOPE, CONSENT_REQUESTS_PATH } from "../tools/app-approval-routes.js";
import { GEOIP_OPENAPI, DOMAIN_CHECK_OPENAPI } from "../tools/geoip-routes.js";
// EPIC-023 Contacts & Resources (T-0853).
import { CONTACTS_OPENAPI } from "../routes/contacts.js";
import { CONTACTS_CRUD_OPENAPI } from "../routes/contacts-crud.js";
import { CONTACTS_IMPORT_OPENAPI } from "../routes/contacts-import.js";
import { CONTACT_TEMPLATES_OPENAPI } from "../routes/contact-templates.js";
import { CONTACT_TEMPLATE_DEPLOY_OPENAPI } from "../routes/contact-templates-deploy.js";
import { RESOURCES_OPENAPI } from "../routes/resources.js";
import { RESOURCES_CRUD_OPENAPI } from "../routes/resources-crud.js";
// EPIC-035 Backup & Restore (T-0865).
import { BACKUPS_OPENAPI } from "../routes/backups.js";
import { BACKUP_SETTINGS_OPENAPI } from "../routes/backup-settings.js";
import {
  BACKUP_RESTORE_PATH,
  BACKUP_RESTORE_PERMISSION,
  BACKUP_RESTORE_PREVIEW_PATH,
} from "../routes/backups-restore.js";
// EPIC-025 SharePoint Templates (T-0896).
import { SHAREPOINT_TEMPLATES_OPENAPI } from "../routes/sharepoint-templates.js";
// EPIC-022 Spam, Quarantine & Allow/Block (T-0852).
import { QUARANTINE_OPENAPI } from "../routes/quarantine.js";
import { QUARANTINE_BULK_OPENAPI } from "../routes/quarantine-bulk.js";
import { QUARANTINE_POLICIES_OPENAPI } from "../routes/quarantine-policies.js";
import { ALLOW_BLOCK_OPENAPI } from "../routes/allow-block.js";
import { FILTERS_OPENAPI } from "../routes/filters.js";
import { FILTER_TEMPLATES_OPENAPI } from "../routes/filter-templates.js";

// `Public` bypasses permission evaluation (SPEC §4.1 item 4). It is the only
// single-segment value the registry may hold.
export const PUBLIC_PERMISSION = "Public" as const;

// The generated contract document is served at both paths (routes/openapi.ts re-exports
// them). They live here because openapi.ts reads this registry while it loads.
export const OPENAPI_JSON_PATH = "/openapi.json";
export const OPENAPI_VERSIONED_JSON_PATH = "/v1/openapi.json";

// Reserved caller defaults (SPEC §4.1 item 4). These describe how the caller
// authenticated, never what an endpoint requires, so no registry entry may
// use them.
export const RESERVED_PERMISSIONS = Object.freeze(["anonymous", "authenticated"] as const);

// Admin-surface endpoints whose route module declares paths and OpenAPI
// operations but no permission constant yet (SPEC §7: admin surface requires
// the CIPP.Admin family).
export const API_CLIENT_PERMISSIONS = {
  read: "CIPP.ApiClients.Read",
  readWrite: "CIPP.ApiClients.ReadWrite",
} as const;

/** An OpenAPI fragment whose operations carry `permission` (and usually `operationId`). */
export interface PermissionedOpenApiFragment {
  readonly paths: Readonly<
    Record<string, Readonly<Record<string, { readonly permission: string; readonly operationId?: string }>>>
  >;
}

/**
 * Registry entries projected from a route module's OpenAPI fragment, so mounted modules
 * register by reference: `/tenants/{id}` + get -> GET /v1/tenants/:id.
 */
export function registryEntriesFromOpenApi(fragment: PermissionedOpenApiFragment): PermissionRegistryEntry[] {
  const entries: PermissionRegistryEntry[] = [];
  for (const [openApiPath, operations] of Object.entries(fragment.paths)) {
    const routePath = openApiPath.replace(/\{([^/{}]+)\}/g, ":$1");
    // Most fragments key paths without the /v1 prefix; a few already include it.
    const path = routePath.startsWith("/v1/") ? routePath : `/v1${routePath}`;
    for (const [method, operation] of Object.entries(operations)) {
      entries.push({
        method: method.toUpperCase(),
        path,
        permission: operation.permission,
        ...(operation.operationId ? { operationId: operation.operationId } : {}),
      });
    }
  }
  return entries;
}

export interface PermissionRegistryEntry {
  readonly method: string;
  readonly path: string;
  readonly permission: string;
  readonly operationId?: string;
}

const API_CLIENTS_LIST_OPERATIONS = API_CLIENTS_OPENAPI.paths["/api-clients"];
const API_CLIENT_OPERATIONS = API_CLIENTS_OPENAPI.paths["/api-clients/{id}"];
const API_CLIENT_ROTATE_OPERATIONS = API_CLIENTS_OPENAPI.paths["/api-clients/{id}/rotate-secret"];
const DASHBOARD_LAYOUT_OPERATIONS = DASHBOARD_LAYOUT_OPENAPI.paths["/dashboard/layout"];
const DEVICE_ACTIONS_HISTORY_OPERATION =
  DEVICE_ACTIONS_HISTORY_OPENAPI.paths["/tenants/{tenantId}/devices/{deviceId}/actions"].get;

export const PermissionRegistry: readonly PermissionRegistryEntry[] = Object.freeze([
  { method: "GET", path: OPENAPI_ROUTE, permission: PUBLIC_PERMISSION },
  // Liveness probe: reports no tenant data (EPIC-001 SPEC §6).
  { method: "GET", path: HEALTH_PATH, permission: PUBLIC_PERMISSION },
  { method: "GET", path: BASELINES_CATALOG_PATH, permission: BASELINES_CATALOG_PERMISSION },
  { method: "GET", path: GROUP_TEMPLATES_PATH, permission: GROUP_TEMPLATES_PERMISSION },
  { method: "POST", path: GROUP_TEMPLATES_PATH, permission: GROUP_TEMPLATES_PERMISSION },
  { method: "GET", path: GROUP_TEMPLATE_ITEM_PATH, permission: GROUP_TEMPLATES_PERMISSION },
  { method: "PATCH", path: GROUP_TEMPLATE_ITEM_PATH, permission: GROUP_TEMPLATES_PERMISSION },
  { method: "DELETE", path: GROUP_TEMPLATE_ITEM_PATH, permission: GROUP_TEMPLATES_PERMISSION },
  {
    method: "GET",
    path: API_CLIENTS_PATH,
    permission: API_CLIENT_PERMISSIONS.read,
    operationId: API_CLIENTS_LIST_OPERATIONS.get.operationId,
  },
  {
    method: "POST",
    path: API_CLIENTS_PATH,
    permission: API_CLIENT_PERMISSIONS.readWrite,
    operationId: API_CLIENTS_LIST_OPERATIONS.post.operationId,
  },
  {
    method: "GET",
    path: API_CLIENT_PATH,
    permission: API_CLIENT_PERMISSIONS.read,
    operationId: API_CLIENT_OPERATIONS.get.operationId,
  },
  {
    method: "PATCH",
    path: API_CLIENT_PATH,
    permission: API_CLIENT_PERMISSIONS.readWrite,
    operationId: API_CLIENT_OPERATIONS.patch.operationId,
  },
  {
    method: "DELETE",
    path: API_CLIENT_PATH,
    permission: API_CLIENT_PERMISSIONS.readWrite,
    operationId: API_CLIENT_OPERATIONS.delete.operationId,
  },
  {
    method: "POST",
    path: API_CLIENT_ROTATE_PATH,
    permission: API_CLIENT_PERMISSIONS.readWrite,
    operationId: API_CLIENT_ROTATE_OPERATIONS.post.operationId,
  },
  { method: "GET", path: "/v1/ca-templates", permission: CA_TEMPLATE_PERMISSIONS.read },
  { method: "POST", path: "/v1/ca-templates", permission: CA_TEMPLATE_PERMISSIONS.deploy },
  { method: "GET", path: "/v1/ca-templates/:id", permission: CA_TEMPLATE_PERMISSIONS.read },
  { method: "PATCH", path: "/v1/ca-templates/:id", permission: CA_TEMPLATE_PERMISSIONS.deploy },
  { method: "DELETE", path: "/v1/ca-templates/:id", permission: CA_TEMPLATE_PERMISSIONS.deploy },
  {
    method: "GET",
    path: "/v1/ca-templates/:id/versions",
    permission: CA_TEMPLATE_PERMISSIONS.read,
  },
  {
    method: "GET",
    path: DASHBOARD_LAYOUT_PATH,
    permission: DASHBOARD_LAYOUT_OPERATIONS.get.permission,
    operationId: DASHBOARD_LAYOUT_OPERATIONS.get.operationId,
  },
  {
    method: "PUT",
    path: DASHBOARD_LAYOUT_PATH,
    permission: DASHBOARD_LAYOUT_OPERATIONS.put.permission,
    operationId: DASHBOARD_LAYOUT_OPERATIONS.put.operationId,
  },
  {
    method: "GET",
    path: DEFENDER_STATUS_PATH,
    permission: DEFENDER_STATUS_READ_PERMISSION,
  },
  {
    method: "POST",
    path: DEFENDER_DEPLOY_PATH,
    permission: DEFENDER_DEPLOY_WRITE_PERMISSION,
  },
  {
    method: "GET",
    path: VULNERABILITIES_PATH,
    permission: VULNERABILITIES_READ_PERMISSION,
  },
  {
    method: "GET",
    path: VULNERABILITY_DEVICES_PATH,
    permission: VULNERABILITIES_READ_PERMISSION,
  },
  {
    method: "GET",
    path: MDE_ONBOARDING_PATH,
    permission: MDE_ONBOARDING_READ_PERMISSION,
  },
  {
    method: "GET",
    path: DEFENDER_TEMPLATES_PATH,
    permission: DEFENDER_TEMPLATE_READ_PERMISSION,
  },  {
    method: "GET",
    path: DEFENDER_TEMPLATE_PATH,
    permission: DEFENDER_TEMPLATE_READ_PERMISSION,
  },
  {
    method: "POST",
    path: DEFENDER_TEMPLATES_PATH,
    permission: DEFENDER_TEMPLATE_WRITE_PERMISSION,
  },
  {
    method: "PATCH",
    path: DEFENDER_TEMPLATE_PATH,
    permission: DEFENDER_TEMPLATE_WRITE_PERMISSION,
  },
  {
    method: "DELETE",
    path: DEFENDER_TEMPLATE_PATH,
    permission: DEFENDER_TEMPLATE_WRITE_PERMISSION,
  },
  {
    method: "GET",
    path: CVE_EXCEPTIONS_PATH,
    permission: CVE_EXCEPTION_READ_PERMISSION,
  },
  {
    method: "POST",
    path: CVE_EXCEPTIONS_PATH,
    permission: CVE_EXCEPTION_WRITE_PERMISSION,
  },
  {
    method: "PATCH",
    path: CVE_EXCEPTION_PATH,
    permission: CVE_EXCEPTION_WRITE_PERMISSION,
  },
  {
    method: "DELETE",
    path: CVE_EXCEPTION_PATH,
    permission: CVE_EXCEPTION_WRITE_PERMISSION,
  },
  {
    method: "GET",
    path: TRANSPORT_RULES_PATH,
    permission: TRANSPORT_READ_PERMISSION,
  },
  {
    method: "POST",
    path: TRANSPORT_RULES_PATH,
    permission: TRANSPORT_WRITE_PERMISSION,
  },
  {
    method: "PATCH",
    path: TRANSPORT_RULES_ITEM_PATH,
    permission: TRANSPORT_WRITE_PERMISSION,
  },
  {
    method: "DELETE",
    path: TRANSPORT_RULES_ITEM_PATH,
    permission: TRANSPORT_WRITE_PERMISSION,
  },
  {
    method: "GET",
    path: CONNECTORS_PATH,
    permission: TRANSPORT_READ_PERMISSION,
  },
  {
    method: "POST",
    path: CONNECTORS_PATH,
    permission: TRANSPORT_WRITE_PERMISSION,
  },
  {
    method: "PATCH",
    path: CONNECTOR_ITEM_PATH,
    permission: TRANSPORT_WRITE_PERMISSION,
  },
  {
    method: "DELETE",
    path: CONNECTOR_ITEM_PATH,
    permission: TRANSPORT_WRITE_PERMISSION,
  },
  {
    method: "GET",
    path: TRANSPORT_RULE_TEMPLATES_PATH,
    permission: TRANSPORT_RULE_TEMPLATE_PERMISSIONS.read,
  },
  {
    method: "POST",
    path: TRANSPORT_RULE_TEMPLATES_PATH,
    permission: TRANSPORT_RULE_TEMPLATE_PERMISSIONS.write,
  },
  {
    method: "GET",
    path: TRANSPORT_RULE_TEMPLATE_PATH,
    permission: TRANSPORT_RULE_TEMPLATE_PERMISSIONS.read,
  },
  {
    method: "PATCH",
    path: TRANSPORT_RULE_TEMPLATE_PATH,
    permission: TRANSPORT_RULE_TEMPLATE_PERMISSIONS.write,
  },
  {
    method: "DELETE",
    path: TRANSPORT_RULE_TEMPLATE_PATH,
    permission: TRANSPORT_RULE_TEMPLATE_PERMISSIONS.write,
  },
  {
    method: "POST",
    path: TRANSPORT_RULE_TEMPLATE_CLONE_PATH,
    permission: TRANSPORT_RULE_TEMPLATE_PERMISSIONS.write,
  },
  {
    method: "POST",
    path: TRANSPORT_RULE_TEMPLATE_DEPLOY_PATH,
    permission: TRANSPORT_RULE_TEMPLATE_PERMISSIONS.write,
  },
  {
    method: "GET",
    path: CONNECTOR_TEMPLATES_PATH,
    permission: CONNECTOR_TEMPLATE_PERMISSIONS.read,
  },
  {
    method: "POST",
    path: CONNECTOR_TEMPLATES_PATH,
    permission: CONNECTOR_TEMPLATE_PERMISSIONS.write,
  },
  {
    method: "GET",
    path: CONNECTOR_TEMPLATE_PATH,
    permission: CONNECTOR_TEMPLATE_PERMISSIONS.read,
  },
  {
    method: "PATCH",
    path: CONNECTOR_TEMPLATE_PATH,
    permission: CONNECTOR_TEMPLATE_PERMISSIONS.write,
  },
  {
    method: "DELETE",
    path: CONNECTOR_TEMPLATE_PATH,
    permission: CONNECTOR_TEMPLATE_PERMISSIONS.write,
  },
  {
    method: "POST",
    path: CONNECTOR_TEMPLATE_CLONE_PATH,
    permission: CONNECTOR_TEMPLATE_PERMISSIONS.write,
  },
  {
    method: "POST",
    path: CONNECTOR_TEMPLATE_DEPLOY_PATH,
    permission: CONNECTOR_TEMPLATE_PERMISSIONS.write,
  },
  {
    method: "GET",
    path: DEVICE_ACTIONS_HISTORY_PATH,
    permission: DEVICE_ACTIONS_HISTORY_OPERATION.permission,
    operationId: DEVICE_ACTIONS_HISTORY_OPERATION.operationId,
  },
  { method: "GET", path: "/v1/intune-templates", permission: INTUNE_TEMPLATE_PERMISSIONS.read },
  {
    method: "POST",
    path: "/v1/intune-templates",
    permission: INTUNE_TEMPLATE_PERMISSIONS.templates,
  },
  {
    method: "GET",
    path: "/v1/intune-templates/:id",
    permission: INTUNE_TEMPLATE_PERMISSIONS.read,
  },
  {
    method: "PATCH",
    path: "/v1/intune-templates/:id",
    permission: INTUNE_TEMPLATE_PERMISSIONS.templates,
  },
  {
    method: "DELETE",
    path: "/v1/intune-templates/:id",
    permission: INTUNE_TEMPLATE_PERMISSIONS.templates,
  },
  {
    method: "GET",
    path: "/v1/report-templates",
    permission: REPORT_TEMPLATE_PERMISSIONS.read,
  },
  {
    method: "POST",
    path: "/v1/report-templates",
    permission: REPORT_TEMPLATE_PERMISSIONS.write,
  },
  {
    method: "GET",
    path: "/v1/report-templates/:templateId",
    permission: REPORT_TEMPLATE_PERMISSIONS.read,
  },
  {
    method: "PATCH",
    path: "/v1/report-templates/:templateId",
    permission: REPORT_TEMPLATE_PERMISSIONS.write,
  },
  {
    method: "DELETE",
    path: "/v1/report-templates/:templateId",
    permission: REPORT_TEMPLATE_PERMISSIONS.write,
  },
  {
    method: "POST",
    path: "/v1/report-templates/:templateId/clone",
    permission: REPORT_TEMPLATE_PERMISSIONS.write,
  },
  {
    method: "POST",
    path: "/v1/report-templates/:templateId/generate",
    permission: REPORT_TEMPLATE_PERMISSIONS.generate,
  },
  // EPIC-002 tenant area (T-0822), projected from each module's OpenAPI fragment.
  ...registryEntriesFromOpenApi(TENANTS_OPENAPI),
  ...registryEntriesFromOpenApi(TENANT_GROUPS_OPENAPI),
  ...registryEntriesFromOpenApi(TENANT_VARIABLES_OPENAPI),
  ...registryEntriesFromOpenApi(CREDENTIALS_OPENAPI),
  ...registryEntriesFromOpenApi(GDAP_OPENAPI),
  ...registryEntriesFromOpenApi(ONBOARD_OPENAPI),
  ...registryEntriesFromOpenApi(ONBOARDING_PREFLIGHT_OPENAPI),
  ...registryEntriesFromOpenApi(TEST_CONNECTION_OPENAPI),
  ...registryEntriesFromOpenApi(POWER_BI_ACCESS_OPENAPI),
  ...registryEntriesFromOpenApi(REMEDIATION_INPUTS_OPENAPI),
  ...registryEntriesFromOpenApi(REMEDIATION_ALLOWLIST_OPENAPI),
  // EPIC-016 Intune (T-0820). Specific /intune/* paths precede the generic /intune/:kind
  // entries, mirroring the mount order in app.ts. Deploy routes also require write
  // semantics; the registry records their template permission.
  { method: "GET", path: INTUNE_COMPARE_PATH, permission: INTUNE_COMPARE_PERMISSION },
  { method: "GET", path: REUSABLE_SETTINGS_PATH, permission: REUSABLE_SETTINGS_PERMISSIONS.read },
  { method: "POST", path: REUSABLE_SETTINGS_PATH, permission: REUSABLE_SETTINGS_PERMISSIONS.write },
  { method: "POST", path: REUSABLE_SETTINGS_SYNC_PATH, permission: REUSABLE_SETTINGS_PERMISSIONS.write },
  { method: "GET", path: REUSABLE_SETTING_TEMPLATES_PATH, permission: REUSABLE_SETTINGS_PERMISSIONS.read },
  { method: "POST", path: REUSABLE_SETTING_TEMPLATES_PATH, permission: REUSABLE_SETTINGS_PERMISSIONS.templates },
  { method: "GET", path: REUSABLE_SETTING_TEMPLATE_PATH, permission: REUSABLE_SETTINGS_PERMISSIONS.read },
  { method: "PATCH", path: REUSABLE_SETTING_TEMPLATE_PATH, permission: REUSABLE_SETTINGS_PERMISSIONS.templates },
  { method: "DELETE", path: REUSABLE_SETTING_TEMPLATE_PATH, permission: REUSABLE_SETTINGS_PERMISSIONS.templates },
  { method: "GET", path: ASSIGNMENT_FILTERS_PATH, permission: ASSIGNMENT_FILTER_PERMISSIONS.read },
  { method: "POST", path: ASSIGNMENT_FILTERS_PATH, permission: ASSIGNMENT_FILTER_PERMISSIONS.write },
  { method: "PATCH", path: ASSIGNMENT_FILTER_PATH, permission: ASSIGNMENT_FILTER_PERMISSIONS.write },
  { method: "DELETE", path: ASSIGNMENT_FILTER_PATH, permission: ASSIGNMENT_FILTER_PERMISSIONS.write },
  { method: "GET", path: FILTER_TEMPLATES_PATH, permission: ASSIGNMENT_FILTER_PERMISSIONS.read },
  { method: "POST", path: FILTER_TEMPLATES_PATH, permission: ASSIGNMENT_FILTER_PERMISSIONS.templates },
  { method: "GET", path: FILTER_TEMPLATE_PATH, permission: ASSIGNMENT_FILTER_PERMISSIONS.read },
  { method: "PATCH", path: FILTER_TEMPLATE_PATH, permission: ASSIGNMENT_FILTER_PERMISSIONS.templates },
  { method: "DELETE", path: FILTER_TEMPLATE_PATH, permission: ASSIGNMENT_FILTER_PERMISSIONS.templates },
  { method: "POST", path: FILTER_TEMPLATE_DEPLOY_PATH, permission: ASSIGNMENT_FILTER_PERMISSIONS.templates },
  { method: "POST", path: INTUNE_TEMPLATE_DEPLOY_PATH, permission: INTUNE_TEMPLATE_PERMISSIONS.templates },
  { method: "GET", path: INTUNE_POLICIES_PATH, permission: INTUNE_READ_PERMISSION },
  { method: "GET", path: INTUNE_POLICY_PATH, permission: INTUNE_READ_PERMISSION },
  { method: "POST", path: INTUNE_CRUD_BASE_PATH, permission: INTUNE_WRITE_PERMISSION },
  { method: "PATCH", path: INTUNE_CRUD_ITEM_PATH, permission: INTUNE_WRITE_PERMISSION },
  { method: "DELETE", path: INTUNE_CRUD_ITEM_PATH, permission: INTUNE_WRITE_PERMISSION },
  // EPIC-017 apps, Autopilot, and enrollment (T-0844), in mount order: fixed /apps/*
  // paths before /apps/:appId. The package download is authenticated by its signed URL,
  // not a caller; its entry records the data class it serves.
  { method: "POST", path: APP_PACKAGES_UPLOAD_PATH, permission: INTUNE_APPS_WRITE_PERMISSION },
  { method: "GET", path: APP_PACKAGE_DOWNLOAD_PATH, permission: INTUNE_APPS_READ_PERMISSION },
  { method: "POST", path: INTUNE_APPS_UPLOAD_PATH, permission: INTUNE_APPS_WRITE_PERMISSION },
  { method: "GET", path: INTUNE_APPS_QUEUE_PATH, permission: INTUNE_APPS_READ_PERMISSION },
  { method: "POST", path: INTUNE_APPS_QUEUE_RERUN_PATH, permission: INTUNE_APPS_WRITE_PERMISSION },
  { method: "GET", path: INTUNE_APP_STATUS_PATH, permission: INTUNE_APPS_READ_PERMISSION },
  { method: "GET", path: INTUNE_APPS_PATH, permission: INTUNE_APPS_READ_PERMISSION },
  { method: "POST", path: INTUNE_APP_ASSIGN_PATH, permission: INTUNE_APPS_WRITE_PERMISSION },
  { method: "GET", path: INTUNE_APP_PATH, permission: INTUNE_APPS_READ_PERMISSION },
  { method: "PATCH", path: INTUNE_APP_PATH, permission: INTUNE_APPS_WRITE_PERMISSION },
  { method: "DELETE", path: INTUNE_APP_PATH, permission: INTUNE_APPS_WRITE_PERMISSION },
  { method: "GET", path: APP_TEMPLATES_PATH, permission: INTUNE_APPS_READ_PERMISSION },
  { method: "POST", path: APP_TEMPLATES_PATH, permission: INTUNE_APPS_WRITE_PERMISSION },
  { method: "GET", path: APP_TEMPLATE_PATH, permission: INTUNE_APPS_READ_PERMISSION },
  { method: "PATCH", path: APP_TEMPLATE_PATH, permission: INTUNE_APPS_WRITE_PERMISSION },
  { method: "DELETE", path: APP_TEMPLATE_PATH, permission: INTUNE_APPS_WRITE_PERMISSION },
  { method: "POST", path: APP_TEMPLATE_DEPLOY_PATH, permission: INTUNE_APPS_WRITE_PERMISSION },
  { method: "GET", path: AUTOPILOT_DEVICES_PATH, permission: AUTOPILOT_READ_PERMISSION },
  { method: "GET", path: AUTOPILOT_DEVICE_PATH, permission: AUTOPILOT_READ_PERMISSION },
  { method: "GET", path: AUTOPILOT_PROFILES_PATH, permission: AUTOPILOT_READ_PERMISSION },
  { method: "POST", path: AUTOPILOT_IMPORT_PATH, permission: AUTOPILOT_WRITE_PERMISSION },
  { method: "GET", path: AUTOPILOT_TEMPLATES_PATH, permission: AUTOPILOT_READ_PERMISSION },
  { method: "POST", path: AUTOPILOT_TEMPLATES_PATH, permission: AUTOPILOT_WRITE_PERMISSION },
  { method: "GET", path: AUTOPILOT_TEMPLATE_PATH, permission: AUTOPILOT_READ_PERMISSION },
  { method: "PATCH", path: AUTOPILOT_TEMPLATE_PATH, permission: AUTOPILOT_WRITE_PERMISSION },
  { method: "DELETE", path: AUTOPILOT_TEMPLATE_PATH, permission: AUTOPILOT_WRITE_PERMISSION },
  { method: "POST", path: AUTOPILOT_PROFILES_WRITE_PATH, permission: AUTOPILOT_WRITE_PERMISSION },
  { method: "PATCH", path: AUTOPILOT_PROFILE_WRITE_PATH, permission: AUTOPILOT_WRITE_PERMISSION },
  { method: "DELETE", path: AUTOPILOT_PROFILE_WRITE_PATH, permission: AUTOPILOT_WRITE_PERMISSION },
  { method: "POST", path: AUTOPILOT_PROFILE_ASSIGNMENTS_PATH, permission: AUTOPILOT_WRITE_PERMISSION },
  { method: "POST", path: AUTOPILOT_TEMPLATE_DEPLOY_PATH, permission: AUTOPILOT_WRITE_PERMISSION },
  { method: "GET", path: ENROLLMENT_PROFILES_PATH, permission: AUTOPILOT_READ_PERMISSION },
  { method: "POST", path: ENROLLMENT_PROFILES_PATH, permission: AUTOPILOT_WRITE_PERMISSION },
  { method: "PATCH", path: ENROLLMENT_PROFILE_PATH, permission: AUTOPILOT_WRITE_PERMISSION },
  { method: "DELETE", path: ENROLLMENT_PROFILE_PATH, permission: AUTOPILOT_WRITE_PERMISSION },
  { method: "POST", path: ENROLLMENT_PROFILE_ASSIGN_PATH, permission: AUTOPILOT_WRITE_PERMISSION },
  { method: "GET", path: ENROLLMENT_TEMPLATES_PATH, permission: AUTOPILOT_READ_PERMISSION },
  { method: "POST", path: ENROLLMENT_TEMPLATES_PATH, permission: AUTOPILOT_WRITE_PERMISSION },
  { method: "GET", path: ENROLLMENT_TEMPLATE_PATH, permission: AUTOPILOT_READ_PERMISSION },
  { method: "PATCH", path: ENROLLMENT_TEMPLATE_PATH, permission: AUTOPILOT_WRITE_PERMISSION },
  { method: "DELETE", path: ENROLLMENT_TEMPLATE_PATH, permission: AUTOPILOT_WRITE_PERMISSION },
  // EPIC-004 dashboards and EPIC-005 reports (T-0823). /widgets precedes /:tenantId.
  { method: "GET", path: DASHBOARD_WIDGETS_PATH, permission: DASHBOARD_READ_PERMISSION },
  { method: "GET", path: DASHBOARD_TENANT_PATH, permission: DASHBOARD_READ_PERMISSION },
  { method: "GET", path: DASHBOARD_FLEET_PATH, permission: DASHBOARD_READ_PERMISSION },
  { method: "POST", path: "/v1/reports/executive", permission: REPORTS_PERMISSIONS.generate },
  { method: "POST", path: "/v1/reports/render", permission: REPORTS_PERMISSIONS.generate },
  { method: "GET", path: "/v1/reports", permission: REPORTS_PERMISSIONS.read },
  { method: "GET", path: "/v1/reports/:id/download", permission: REPORTS_PERMISSIONS.read },
  { method: "POST", path: "/v1/reports/:id/bundle", permission: REPORTS_PERMISSIONS.generate },
  // EPIC-006 remediation and EPIC-007 schedules and scripts (T-0824).
  ...registryEntriesFromOpenApi({ paths: REMEDIATION_OPENAPI }),
  ...registryEntriesFromOpenApi(SCHEDULES_OPENAPI),
  // System schedules are read-only; these writes exist only to refuse with 409.
  { method: "POST", path: SCHEDULE_SYSTEM_PATH, permission: SCHEDULE_PERMISSIONS.write },
  { method: "PATCH", path: SCHEDULE_SYSTEM_PATH, permission: SCHEDULE_PERMISSIONS.write },
  { method: "DELETE", path: SCHEDULE_SYSTEM_PATH, permission: SCHEDULE_PERMISSIONS.write },
  ...registryEntriesFromOpenApi({ paths: SCRIPTS_OPENAPI }),
  // CMMC Level 2 SSP questionnaire and document.
  ...registryEntriesFromOpenApi({ paths: SSP_OPENAPI }),
  // CIS Microsoft 365 benchmark worksheet and report (T-0990).
  ...registryEntriesFromOpenApi({ paths: CIS_OPENAPI }),
  // Per-client Environment Profile (MASTER_PLAN Phase 4A).
  ...registryEntriesFromOpenApi({ paths: ENVIRONMENT_PROFILE_OPENAPI }),
  // Unified multi-surface compliance frameworks hub & worksheets (MASTER_PLAN Phase 4A/4B).
  ...registryEntriesFromOpenApi({ paths: FRAMEWORKS_OPENAPI }),
  // Immutable Evidence Locker (MASTER_PLAN Phase 5, EPIC-043).
  ...registryEntriesFromOpenApi({ paths: EVIDENCE_OPENAPI }),
  // Policy Documentation & POA&M (MASTER_PLAN Phase 9, EPIC-046).
  ...registryEntriesFromOpenApi({ paths: POLICIES_POAM_OPENAPI }),
  ...registryEntriesFromOpenApi({ paths: FLEET_DEVICES_OPENAPI }),
  ...registryEntriesFromOpenApi({ paths: NETWORK_POSTURE_OPENAPI }),
  ...registryEntriesFromOpenApi({ paths: INTUNE_BASELINES_OPENAPI }),
  ...registryEntriesFromOpenApi({ paths: PORTAL_SNAPSHOTS_OPENAPI }),
  ...registryEntriesFromOpenApi({ paths: REMOTE_CONTROL_OPENAPI }),
  ...registryEntriesFromOpenApi({ paths: CLIENTS_OPENAPI }),
  // Live background job queue tray (GET /v1/jobs, POST /v1/jobs/:jobId/cancel).
  ...registryEntriesFromOpenApi({ paths: JOBS_OPENAPI }),
  // EPIC-008 standards, EPIC-009 drift, and EPIC-010 baselines (T-0825).
  ...registryEntriesFromOpenApi({ paths: STANDARDS_CATALOG_OPENAPI }),
  ...registryEntriesFromOpenApi({ paths: STANDARDS_TEMPLATES_OPENAPI }),
  ...registryEntriesFromOpenApi({ paths: STANDARDS_RUN_OPENAPI }),
  ...registryEntriesFromOpenApi({ paths: STANDARDS_ALIGNMENT_OPENAPI }),
  ...registryEntriesFromOpenApi({ paths: DRIFT_OPENAPI }),
  ...registryEntriesFromOpenApi({ paths: DRIFT_REPORT_OPENAPI }),
  ...registryEntriesFromOpenApi({ paths: DRIFT_TRIAGE_OPENAPI }),
  ...registryEntriesFromOpenApi({ paths: DRIFT_DENY_OPENAPI }),
  ...registryEntriesFromOpenApi({ paths: DRIFT_BULK_OPENAPI }),
  ...registryEntriesFromOpenApi({ paths: BASELINES_FLEET_OPENAPI }),
  ...registryEntriesFromOpenApi({ paths: BASELINES_OPENAPI }),
  // These fragments name the baseline parameter {id}; the routes mount :baselineId.
  { method: "POST", path: BASELINE_ADVANCE_PATH, permission: BASELINE_ADVANCE_PERMISSION },
  { method: "GET", path: BASELINE_ALIGNMENT_PATH, permission: BASELINE_ALIGNMENT_PERMISSION },
  { method: "POST", path: BASELINE_MIGRATE_PATH, permission: BASELINES_PERMISSIONS.write },
  // EPIC-001/003 runs (T-0821). The route modules check the EPIC-001 names (runs.read,
  // runs.create, runs.cancel, runs.retry), which app.ts translates to these.
  { method: "GET", path: RUNS_LIST_PATH, permission: "Tenant.Runs.Read" },
  { method: "POST", path: RUNS_CREATE_PATH, permission: "Tenant.Runs.ReadWrite" },
  { method: "GET", path: RUNS_DETAIL_PATH, permission: "Tenant.Runs.Read" },
  { method: "GET", path: RUNS_RESULTS_PATH, permission: "Tenant.Runs.Read" },
  { method: "POST", path: RUNS_CANCEL_PATH, permission: "Tenant.Runs.ReadWrite" },
  { method: "POST", path: RUNS_RETRY_PATH, permission: "Tenant.Runs.ReadWrite" },
  { method: "GET", path: RUNS_ARTIFACTS_LIST_PATH, permission: "Tenant.Runs.Read" },
  { method: "GET", path: RUNS_ARTIFACTS_DOWNLOAD_PATH, permission: "Tenant.Runs.Read" },
  { method: "GET", path: RUNS_EVENTS_PATH, permission: "Tenant.Runs.Read" },
  // EPIC-003 run starting points (T-0922). Built-ins are read-only; the fragment
  // carries every operation's permission.
  ...registryEntriesFromOpenApi({ paths: RUN_TEMPLATES_OPENAPI }),
  // EPIC-011 users, BEC, offboarding, and user templates (T-0818).
  ...registryEntriesFromOpenApi(USERS_OPENAPI),
  ...registryEntriesFromOpenApi(BEC_OPENAPI),
  ...registryEntriesFromOpenApi(OFFBOARDING_OPENAPI),
  ...registryEntriesFromOpenApi(USER_TEMPLATES_OPENAPI),
  // EPIC-012 MFA, authentication methods, and the registration campaign (T-0818).
  ...registryEntriesFromOpenApi(MFA_OPENAPI),
  ...registryEntriesFromOpenApi(AUTH_METHODS_POLICY_OPENAPI),
  { method: "GET", path: REGISTRATION_CAMPAIGN_PATH, permission: REGISTRATION_CAMPAIGN_READ_PERMISSION },
  { method: "PUT", path: REGISTRATION_CAMPAIGN_PATH, permission: REGISTRATION_CAMPAIGN_WRITE_PERMISSION },
  // EPIC-013 roles, PIM, and JIT (T-0818). Every module uses Identity.Role.Read and
  // Identity.Role.ReadWrite; applying a PIM settings template is a Remediation.Apply
  // write (its preview needs only read).
  { method: "GET", path: ROLE_ASSIGNMENTS_PATH, permission: ROLES_READ_PERMISSION },
  { method: "GET", path: PIM_ASSIGNMENTS_PATH, permission: ROLES_READ_PERMISSION },
  { method: "POST", path: PIM_REQUESTS_PATH, permission: ROLES_WRITE_PERMISSION },
  { method: "GET", path: PIM_REQUESTS_PATH, permission: ROLES_READ_PERMISSION },
  { method: "GET", path: PIM_REQUEST_ITEM_PATH, permission: ROLES_READ_PERMISSION },
  { method: "POST", path: PIM_REQUEST_TRANSITION_PATH, permission: ROLES_WRITE_PERMISSION },
  { method: "GET", path: PIM_TEMPLATES_PATH, permission: ROLES_READ_PERMISSION },
  { method: "POST", path: PIM_TEMPLATES_PATH, permission: ROLES_WRITE_PERMISSION },
  { method: "GET", path: PIM_TEMPLATE_ITEM_PATH, permission: ROLES_READ_PERMISSION },
  { method: "PATCH", path: PIM_TEMPLATE_ITEM_PATH, permission: ROLES_WRITE_PERMISSION },
  { method: "DELETE", path: PIM_TEMPLATE_ITEM_PATH, permission: ROLES_WRITE_PERMISSION },
  { method: "POST", path: PIM_TEMPLATE_COMPARE_PATH, permission: ROLES_READ_PERMISSION },
  { method: "POST", path: PIM_TEMPLATE_APPLY_PATH, permission: PIM_APPLY_PERMISSION },
  { method: "POST", path: JIT_GRANTS_PATH, permission: ROLES_WRITE_PERMISSION },
  { method: "GET", path: JIT_GRANTS_PATH, permission: ROLES_READ_PERMISSION },
  { method: "POST", path: JIT_GRANT_REVOKE_PATH, permission: ROLES_WRITE_PERMISSION },
  { method: "POST", path: JIT_GRANT_EXTEND_PATH, permission: ROLES_WRITE_PERMISSION },
  { method: "GET", path: JIT_TEMPLATES_PATH, permission: ROLES_READ_PERMISSION },
  { method: "POST", path: JIT_TEMPLATES_PATH, permission: ROLES_WRITE_PERMISSION },
  { method: "GET", path: JIT_TEMPLATE_ITEM_PATH, permission: ROLES_READ_PERMISSION },
  { method: "PATCH", path: JIT_TEMPLATE_ITEM_PATH, permission: ROLES_WRITE_PERMISSION },
  { method: "DELETE", path: JIT_TEMPLATE_ITEM_PATH, permission: ROLES_WRITE_PERMISSION },
  // EPIC-014 groups (T-0819). /groups/usage precedes /groups/:groupId, as in app.ts.
  // The template deploy route enforces the group write permission.
  { method: "GET", path: GROUP_USAGE_PATH, permission: GROUPS_READ_PERMISSION },
  { method: "GET", path: GROUPS_BASE_PATH, permission: GROUPS_READ_PERMISSION },
  ...registryEntriesFromOpenApi(GROUP_MEMBERSHIP_OPENAPI),
  { method: "POST", path: GROUPS_BASE_PATH, permission: GROUPS_WRITE_PERMISSION },
  { method: "PATCH", path: GROUPS_ITEM_PATH, permission: GROUPS_WRITE_PERMISSION },
  { method: "DELETE", path: GROUPS_ITEM_PATH, permission: GROUPS_WRITE_PERMISSION },
  { method: "POST", path: GROUPS_CONVERT_PATH, permission: GROUPS_WRITE_PERMISSION },
  { method: "POST", path: GROUP_GAL_PATH, permission: GROUPS_WRITE_PERMISSION },
  { method: "POST", path: GROUP_DELIVERY_PATH, permission: GROUPS_WRITE_PERMISSION },
  { method: "POST", path: GROUP_MEMBERS_BULK_PATH, permission: GROUPS_WRITE_PERMISSION },
  { method: "POST", path: GROUP_OWNERS_BULK_PATH, permission: GROUPS_WRITE_PERMISSION },
  { method: "POST", path: GROUP_TEMPLATE_DEPLOY_PATH, permission: GROUPS_WRITE_PERMISSION },
  // EPIC-015 Conditional Access (T-0819).
  { method: "GET", path: CA_POLICIES_BASE_PATH, permission: CA_READ_PERMISSION },
  { method: "POST", path: CA_POLICIES_BASE_PATH, permission: CA_WRITE_PERMISSION },
  { method: "PATCH", path: CA_POLICIES_ITEM_PATH, permission: CA_WRITE_PERMISSION },
  { method: "DELETE", path: CA_POLICIES_ITEM_PATH, permission: CA_WRITE_PERMISSION },
  { method: "GET", path: CA_COVERAGE_PATH, permission: CA_READ_PERMISSION },
  { method: "GET", path: CA_HISTORY_PATH, permission: CA_READ_PERMISSION },
  { method: "GET", path: CA_REPORT_ONLY_PATH, permission: CA_READ_PERMISSION },
  { method: "GET", path: CA_NAMED_LOCATIONS_BASE_PATH, permission: CA_READ_PERMISSION },
  { method: "POST", path: CA_NAMED_LOCATIONS_BASE_PATH, permission: CA_WRITE_PERMISSION },
  { method: "PATCH", path: CA_NAMED_LOCATIONS_ITEM_PATH, permission: CA_WRITE_PERMISSION },
  { method: "DELETE", path: CA_NAMED_LOCATIONS_ITEM_PATH, permission: CA_WRITE_PERMISSION },
  { method: "POST", path: CA_TEMPLATE_DEPLOY_PATH, permission: CA_DEPLOY_PERMISSION },
  // EPIC-018 device key reveal (T-0820).
  ...registryEntriesFromOpenApi(DEVICE_BITLOCKER_OPENAPI),
  ...registryEntriesFromOpenApi(DEVICE_LAPS_OPENAPI),
  // EPIC-018 device management (T-0341/T-0342/T-0344/T-0345). The destructive
  // actions route shares the sync/retire path, so one entry covers both.
  ...registryEntriesFromOpenApi(DEVICES_OPENAPI),
  ...registryEntriesFromOpenApi(DEVICE_DETAIL_OPENAPI),
  ...registryEntriesFromOpenApi(DEVICE_ACTIONS_OPENAPI),
  // EPIC-025 SharePoint & OneDrive (T-0855). The create route documents a single operation
  // without a permission, so its entry names the permission the route enforces.
  ...registryEntriesFromOpenApi(SHAREPOINT_SITES_OPENAPI),
  { method: "POST", path: SHAREPOINT_SITES_BASE_PATH, permission: SHAREPOINT_CREATE_PERMISSION },
  ...registryEntriesFromOpenApi(SHAREPOINT_SITE_LIFECYCLE_OPENAPI),
  ...registryEntriesFromOpenApi(SHAREPOINT_BROWSE_OPENAPI),
  ...registryEntriesFromOpenApi(SHAREPOINT_STORAGE_OPENAPI),
  ...registryEntriesFromOpenApi(ONEDRIVE_OPENAPI),
  // EPIC-038 portal users and roles (T-0868), mounted with their own OpenAPI fragments, and
  // the contract documents served at /openapi.json and /v1/openapi.json (T-0893). The
  // fragments carry each operation's permission, so the registry references them.
  ...registryEntriesFromOpenApi(PORTAL_USERS_OPENAPI),
  ...registryEntriesFromOpenApi(ROLES_OPENAPI),
  { method: "GET", path: OPENAPI_JSON_PATH, permission: PUBLIC_PERMISSION },
  { method: "GET", path: OPENAPI_VERSIONED_JSON_PATH, permission: PUBLIC_PERMISSION },
  // EPIC-020 mailboxes (T-0850), EPIC-018 destructive device actions, and EPIC-030 Purview and
  // Safe Links (T-0860) were mounted without registry entries (T-0893). Every operation's
  // permission comes from the route module's own OpenAPI fragment.
  ...registryEntriesFromOpenApi(MAILBOXES_OPENAPI),
  ...registryEntriesFromOpenApi(MAILBOXES_WRITE_OPENAPI),
  ...registryEntriesFromOpenApi(MAILBOXES_SETTINGS_OPENAPI),
  ...registryEntriesFromOpenApi(MAILBOX_PERMISSIONS_OPENAPI),
  ...registryEntriesFromOpenApi(MAILBOX_PERMISSIONS_REPORT_OPENAPI),
  ...registryEntriesFromOpenApi(MAILBOX_REPORTS_OPENAPI),
  ...registryEntriesFromOpenApi(MAILBOX_RULES_OPENAPI),
  ...registryEntriesFromOpenApi(RETENTION_OPENAPI),
  ...registryEntriesFromOpenApi(VACATION_SCHEDULES_OPENAPI),
  ...registryEntriesFromOpenApi(DELETED_MAILBOXES_OPENAPI),
  ...registryEntriesFromOpenApi(DEVICE_DESTRUCTIVE_ACTIONS_OPENAPI),
  ...registryEntriesFromOpenApi(PURVIEW_DLP_OPENAPI),
  ...registryEntriesFromOpenApi(PURVIEW_DLP_WRITE_OPENAPI),
  ...registryEntriesFromOpenApi(PURVIEW_LABELS_OPENAPI),
  ...registryEntriesFromOpenApi(PURVIEW_RETENTION_OPENAPI),
  ...registryEntriesFromOpenApi(PURVIEW_CHANGES_OPENAPI),
  ...registryEntriesFromOpenApi(SAFELINKS_OPENAPI),
  // Compliance templates publish no OpenAPI fragment. Reads need Purview read, template
  // changes need the template permission, and deploy is a Purview write.
  { method: "GET", path: COMPLIANCE_TEMPLATES_PATH, permission: COMPLIANCE_READ_PERMISSION },
  { method: "POST", path: COMPLIANCE_TEMPLATES_PATH, permission: PURVIEW_TEMPLATES_PERMISSION },
  { method: "GET", path: COMPLIANCE_TEMPLATE_ITEM_PATH, permission: COMPLIANCE_READ_PERMISSION },
  { method: "PATCH", path: COMPLIANCE_TEMPLATE_ITEM_PATH, permission: PURVIEW_TEMPLATES_PERMISSION },
  { method: "DELETE", path: COMPLIANCE_TEMPLATE_ITEM_PATH, permission: PURVIEW_TEMPLATES_PERMISSION },
  { method: "POST", path: COMPLIANCE_TEMPLATE_DEPLOY_PATH, permission: COMPLIANCE_DEPLOY_PERMISSION },
  // EPIC-028 Incidents & Alerts (T-0858). check-alerts documents no permission
  // because the factory only checks authentication; the app guards the mounted
  // route with the same read permission as the tenant alert list.
  ...registryEntriesFromOpenApi(INCIDENTS_OPENAPI),
  ...registryEntriesFromOpenApi(INCIDENT_DETAIL_OPENAPI),
  ...registryEntriesFromOpenApi(INCIDENT_ACTIONS_OPENAPI),
  ...registryEntriesFromOpenApi(ALERTS_OPENAPI),
  { method: "GET", path: CHECK_ALERTS_PATH, permission: INCIDENTS_READ_PERMISSION },
  // EPIC-029 Alerting & notifications (T-0859).
  ...registryEntriesFromOpenApi(ALERT_RULES_OPENAPI),
  ...registryEntriesFromOpenApi(ALERT_RULES_TEST_OPENAPI),
  ...registryEntriesFromOpenApi(ALERT_EVENTS_OPENAPI),
  ...registryEntriesFromOpenApi(NOTIFICATIONS_OPENAPI),
  // EPIC-024 Email Tools (T-0854). Trace and detail reads accept the mail-tools
  // read permission; historical search and restores require their elevated
  // permission; an OME template change is a mail-tools write.
  { method: "POST", path: MESSAGE_TRACE_PATH, permission: MESSAGE_TRACE_READ_PERMISSION },
  { method: "POST", path: HISTORICAL_SEARCH_PATH, permission: HISTORICAL_SEARCH_PERMISSION },
  { method: "GET", path: HISTORICAL_SEARCH_JOB_PATH, permission: HISTORICAL_SEARCH_PERMISSION },
  { method: "POST", path: HISTORICAL_SEARCH_CANCEL_PATH, permission: HISTORICAL_SEARCH_PERMISSION },
  { method: "GET", path: MESSAGE_DETAIL_PATH, permission: MESSAGES_READ_PERMISSION },
  { method: "POST", path: MAIL_RESTORES_PATH, permission: MAIL_RESTORE_PERMISSION },
  { method: "GET", path: MAIL_RESTORE_JOB_PATH, permission: MAIL_RESTORE_PERMISSION },
  { method: "GET", path: ENCRYPTION_PATH, permission: ENCRYPTION_READ_PERMISSION },
  { method: "PUT", path: ENCRYPTION_PATH, permission: ENCRYPTION_WRITE_PERMISSION },
  // EPIC-026 Teams & Voice (T-0856). /teams/activity and /teams/lis precede
  // /teams/:teamId, matching the mount order.
  { method: "GET", path: TEAMS_ACTIVITY_PATH, permission: TEAMS_READ_PERMISSION },
  { method: "GET", path: TEAMS_LIS_BASE_PATH, permission: TEAMS_READ_PERMISSION },
  { method: "POST", path: TEAMS_LIS_BASE_PATH, permission: TEAMS_VOICE_PERMISSION },
  { method: "PATCH", path: TEAMS_LIS_ITEM_PATH, permission: TEAMS_VOICE_PERMISSION },
  { method: "DELETE", path: TEAMS_LIS_ITEM_PATH, permission: TEAMS_VOICE_PERMISSION },
  { method: "GET", path: TEAMS_PATH, permission: TEAMS_READ_PERMISSION },
  { method: "POST", path: TEAMS_CREATE_PATH, permission: TEAMS_WRITE_PERMISSION },
  { method: "PATCH", path: TEAMS_LIFECYCLE_ITEM_PATH, permission: TEAMS_WRITE_PERMISSION },
  { method: "DELETE", path: TEAMS_LIFECYCLE_ITEM_PATH, permission: TEAMS_WRITE_PERMISSION },
  { method: "POST", path: TEAMS_LIFECYCLE_ARCHIVE_PATH, permission: TEAMS_WRITE_PERMISSION },
  { method: "POST", path: TEAMS_LIFECYCLE_CLONE_PATH, permission: TEAMS_WRITE_PERMISSION },
  { method: "GET", path: TEAMS_VOICE_NUMBERS_PATH, permission: TEAMS_VOICE_READ_PERMISSION },
  { method: "POST", path: TEAMS_VOICE_NUMBERS_PATH, permission: TEAMS_VOICE_WRITE_PERMISSION },
  { method: "DELETE", path: TEAMS_VOICE_NUMBER_ITEM_PATH, permission: TEAMS_VOICE_WRITE_PERMISSION },
  { method: "POST", path: TEAMS_VOICE_POLICY_PATH, permission: TEAMS_VOICE_WRITE_PERMISSION },
  // EPIC-027 Sharing & Permissions (T-0857).
  { method: "GET", path: SHARING_REPORT_PATH, permission: SHARING_REPORT_READ_PERMISSION },
  { method: "GET", path: SHARING_PERMISSIONS_PATH, permission: SHARING_PERMISSIONS_READ_PERMISSION },
  { method: "GET", path: EXTERNAL_USERS_PATH, permission: SHARING_PERMISSIONS_READ_PERMISSION },
  { method: "GET", path: EXTERNAL_USER_ACCESS_PATH, permission: SHARING_PERMISSIONS_READ_PERMISSION },
  { method: "POST", path: SHARING_LINKS_REMOVE_PATH, permission: SHARING_WRITE_PERMISSION },
  // EPIC-031 Secure Score (T-0861).
  ...registryEntriesFromOpenApi(SECURE_SCORE_OPENAPI),
  ...registryEntriesFromOpenApi(SECURE_SCORE_FLEET_OPENAPI),
  ...registryEntriesFromOpenApi(SECURE_SCORE_PEERS_OPENAPI),
  ...registryEntriesFromOpenApi(SECURE_SCORE_TREND_OPENAPI),
  // EPIC-032 Audit Logs & Webhooks (T-0862).
  ...registryEntriesFromOpenApi(AUDIT_SEARCH_OPENAPI),
  ...registryEntriesFromOpenApi(AUDIT_SEARCHES_OPENAPI),
  ...registryEntriesFromOpenApi(AUDIT_COVERAGE_OPENAPI),
  ...registryEntriesFromOpenApi(AUDIT_EXCLUSION_WINDOWS_OPENAPI),
  ...registryEntriesFromOpenApi(WEBHOOKS_OPENAPI),
  // The Graph notification receiver is unauthenticated by design (SPEC §4.3):
  // Graph cannot carry a portal session, so the subscription clientState is the
  // credential and the route verifies it against the stored hash (T-0905).
  { method: "POST", path: WEBHOOK_NOTIFY_PATH, permission: PUBLIC_PERMISSION },
  // EPIC-033 Licensing (T-0863). The gates route publishes no OpenAPI fragment,
  // so its mounted endpoint is registered directly.
  ...registryEntriesFromOpenApi(LICENSES_OPENAPI),
  ...registryEntriesFromOpenApi(LICENSE_ASSIGN_OPENAPI),
  ...registryEntriesFromOpenApi(LICENSE_OPTIMIZATION_OPENAPI),
  ...registryEntriesFromOpenApi(LICENSE_PRICING_OPENAPI),
  { method: "GET", path: LICENSE_GATES_PATH, permission: LICENSE_GATES_READ_PERMISSION },
  // EPIC-034 Domains & DNS (T-0864). The five fragments publish every mounted
  // endpoint: inventory read, the four writes, check-dns/history,
  // recommendations, and the analysis schedule (read + write).
  ...registryEntriesFromOpenApi(DOMAINS_OPENAPI),
  ...registryEntriesFromOpenApi(DOMAINS_ACTIONS_OPENAPI),
  ...registryEntriesFromOpenApi(DOMAINS_DNS_OPENAPI),
  ...registryEntriesFromOpenApi(DOMAINS_RECOMMENDATIONS_OPENAPI),
  ...registryEntriesFromOpenApi(DOMAINS_SCHEDULE_OPENAPI),
  // EPIC-036 Compliance Test Packs and Custom Tests (T-0866).
  ...registryEntriesFromOpenApi(TEST_PACKS_OPENAPI),
  ...registryEntriesFromOpenApi(CUSTOM_TESTS_OPENAPI),
  // EPIC-037 Settings, Branding & Preferences (T-0867).
  ...registryEntriesFromOpenApi(SETTINGS_OPENAPI),
  ...registryEntriesFromOpenApi(BRANDING_OPENAPI),
  ...registryEntriesFromOpenApi(FEATURE_FLAGS_OPENAPI),
  ...registryEntriesFromOpenApi(PREFERENCES_OPENAPI),
  ...registryEntriesFromOpenApi(LOGBOOK_OPENAPI),
  ...registryEntriesFromOpenApi(DIAGNOSTICS_OPENAPI),
  // EPIC-039 Template Library & Catalog (T-0869). Repos publish a fragment; the
  // other four modules declare their endpoints directly. Clone plans through the
  // owning epic and is gated on templates.clone.
  ...registryEntriesFromOpenApi({ paths: TEMPLATE_REPOS_OPENAPI }),
  { method: "GET", path: TEMPLATE_LIBRARY_PATH, permission: TEMPLATE_LIBRARY_PERMISSIONS.read },
  { method: "DELETE", path: `${TEMPLATE_LIBRARY_PATH}/:id`, permission: TEMPLATE_LIBRARY_PERMISSIONS.write },
  { method: "POST", path: TEMPLATE_LIBRARY_CLONE_PATH, permission: TEMPLATE_LIBRARY_CLONE_PERMISSION },
  { method: "POST", path: SAVE_TO_GITHUB_PATH, permission: SAVE_TO_GITHUB_PERMISSION },
  { method: "GET", path: TEMPLATE_PACKAGES_PATH, permission: TEMPLATES_READ_PERMISSION },
  { method: "POST", path: TEMPLATE_PACKAGES_PATH, permission: TEMPLATES_WRITE_PERMISSION },
  { method: "GET", path: TEMPLATE_PACKAGE_EXPORT_PATH, permission: TEMPLATES_READ_PERMISSION },
  // EPIC-040 Graph Explorer & Admin Tools (T-0870). The tools.read routes publish
  // fragments; approval and breach decisions are admin-family endpoints, registered
  // with concrete tokens because the wildcard scope is not a taxonomy value.
  ...registryEntriesFromOpenApi(GRAPH_EXPLORER_OPENAPI),
  ...registryEntriesFromOpenApi(GRAPH_PRESET_OPENAPI),
  ...registryEntriesFromOpenApi(TENANT_LOOKUP_OPENAPI),
  ...registryEntriesFromOpenApi(GEOIP_OPENAPI),
  ...registryEntriesFromOpenApi(DOMAIN_CHECK_OPENAPI),
  { method: "GET", path: CONSENT_REQUESTS_PATH, permission: APPROVAL_ADMIN_SCOPE },
  { method: "POST", path: CONSENT_REQUESTS_PATH, permission: APPROVAL_ADMIN_SCOPE },
  { method: "POST", path: BREACH_LOOKUP_PATH, permission: BREACH_ADMIN_SCOPE },
  // EPIC-023 Contacts & Resources (T-0853).
  ...registryEntriesFromOpenApi(CONTACTS_OPENAPI),
  ...registryEntriesFromOpenApi(CONTACTS_CRUD_OPENAPI),
  ...registryEntriesFromOpenApi(CONTACTS_IMPORT_OPENAPI),
  ...registryEntriesFromOpenApi(CONTACT_TEMPLATES_OPENAPI),
  ...registryEntriesFromOpenApi(CONTACT_TEMPLATE_DEPLOY_OPENAPI),
  ...registryEntriesFromOpenApi(RESOURCES_OPENAPI),
  ...registryEntriesFromOpenApi(RESOURCES_CRUD_OPENAPI),
  // EPIC-035 Backup & Restore (T-0865). Restore's OpenAPI fragment carries the
  // wildcard scope (`CIPP.Admin.*`), so register its concrete taxonomy token here.
  ...registryEntriesFromOpenApi(BACKUPS_OPENAPI),
  ...registryEntriesFromOpenApi(BACKUP_SETTINGS_OPENAPI),
  { method: "POST", path: BACKUP_RESTORE_PATH, permission: BACKUP_RESTORE_PERMISSION },
  { method: "POST", path: BACKUP_RESTORE_PREVIEW_PATH, permission: BACKUP_RESTORE_PERMISSION },
  // EPIC-025 SharePoint Templates (T-0896).
  ...registryEntriesFromOpenApi(SHAREPOINT_TEMPLATES_OPENAPI),
  // EPIC-022 Spam, Quarantine & Allow/Block (T-0852).
  ...registryEntriesFromOpenApi(QUARANTINE_BULK_OPENAPI),
  ...registryEntriesFromOpenApi(QUARANTINE_OPENAPI),
  ...registryEntriesFromOpenApi(QUARANTINE_POLICIES_OPENAPI),
  ...registryEntriesFromOpenApi(ALLOW_BLOCK_OPENAPI),
  ...registryEntriesFromOpenApi(FILTERS_OPENAPI),
  ...registryEntriesFromOpenApi(FILTER_TEMPLATES_OPENAPI),
  // Shared Entra directory ID-to-name resolution.
  ...registryEntriesFromOpenApi(DIRECTORY_RESOLVE_OPENAPI),
]);

// SPEC §11 item 2 taxonomy: `{Area}.{Resource}.{Action}` — two or three
// dot-separated segments. `Public` is the documented bypass marker and the
// only value allowed outside the taxonomy.
const PERMISSION_PATTERN = /^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*){1,2}$/;

export function isPermissionString(value: string): boolean {
  if (value === PUBLIC_PERMISSION) {
    return true;
  }
  return PERMISSION_PATTERN.test(value);
}

export function isPublicPermission(value: string): boolean {
  return value === PUBLIC_PERMISSION;
}

export function isReservedPermission(value: string): boolean {
  return (RESERVED_PERMISSIONS as readonly string[]).includes(value);
}

function splitPath(path: string): string[] {
  const withoutQuery = path.split("?")[0] ?? "";
  const trimmed = withoutQuery.trim();
  const rooted = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return rooted.split("/").filter((segment) => segment.length > 0);
}

function isPathParam(segment: string): boolean {
  return segment.startsWith(":") || /^\{[^/{}]+\}$/.test(segment);
}

// A registry pattern matches a concrete path when every segment is equal or
// the pattern side carries a parameter (`:id` server-side, `{id}` OpenAPI
// style). Lengths must agree so a prefix never matches a longer route.
function pathMatches(pattern: string, actual: string): boolean {
  const patternSegments = splitPath(pattern);
  const actualSegments = splitPath(actual);
  if (patternSegments.length !== actualSegments.length) {
    return false;
  }
  return patternSegments.every(
    (segment, index) =>
      segment === actualSegments[index] ||
      isPathParam(segment) ||
      isPathParam(actualSegments[index] as string),
  );
}

// Route modules mount every path beneath /v1 while their OpenAPI fragments
// publish the same path without the prefix; accept both spellings.
function withVersionPrefix(path: string): string | undefined {
  const segments = splitPath(path);
  if (segments.length === 0 || segments[0] === "v1") {
    return undefined;
  }
  return `/v1/${segments.join("/")}`;
}

function lookupPermission(method: string, path: string): string | undefined {
  const want = method.toUpperCase();
  const prefixed = withVersionPrefix(path);
  const candidates = prefixed === undefined ? [path] : [path, prefixed];
  for (const candidate of candidates) {
    for (const entry of PermissionRegistry) {
      if (entry.method.toUpperCase() === want && pathMatches(entry.path, candidate)) {
        return entry.permission;
      }
    }
  }
  return undefined;
}

export interface EndpointRef {
  readonly method: string;
  readonly path: string;
  readonly permission?: unknown;
}

// Maps an endpoint to its declared permission. A route object that already
// carries its own `permission` (the direction the template routes took: the
// permission travels with the route) resolves from that metadata; otherwise
// the lookup falls back to the registry table. Returns `undefined` when no
// permission is declared — the completeness test treats that as a failure.
export function permissionForEndpoint(route: EndpointRef): string | undefined;
export function permissionForEndpoint(method: string, path: string): string | undefined;
export function permissionForEndpoint(
  routeOrMethod: EndpointRef | string,
  path?: string,
): string | undefined {
  if (typeof routeOrMethod === "string") {
    return lookupPermission(routeOrMethod, path ?? "");
  }
  const carried = routeOrMethod.permission;
  if (typeof carried === "string" && carried.length > 0) {
    return carried;
  }
  return lookupPermission(routeOrMethod.method, routeOrMethod.path);
}
