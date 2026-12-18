// Composition root (T-0817).
//
// Builds everything the HTTP server serves: one SQLite database, the shared
// authorizer, the authenticators, and the route list. Route modules stay free of
// wiring; this file is the only place that knows which store backs which route.
//
// Storage: the @m365-assess/db migrations run once on the shared connection, then the
// db repositories and the BFF's own repositories share it. Worker-backed runners call
// PowerShell entrypoints through runFeatureWorker (T-0815). Areas whose route stores
// had no implementation were mounted by T-0818..T-0825.
import { mkdirSync } from "node:fs";
import path from "node:path";
import {
  DEFAULT_STANDARDS_REGISTRY_PATH,
  SqliteAlertingRepository,
  SqliteBaselinesRepository,
  SqliteBecFindingRepository,
  SqliteCustomScriptRepository,
  SqliteDashboardLayoutRepository,
  SqliteDashboardRepository,
  SqliteDriftRepository,
  SqliteGraphPresetRepository,
  SqliteConsentDecisionRepository,
  SqliteIntegrationRepository,
  SqliteJitRepository,
  SqliteJitTemplatesRepository,
  SqliteOffboardingRepository,
  SqlitePimSettingsRepository,
  SqliteRbacRepository,
  SqliteRemediationAllowlistRepository,
  SqliteRemediationInputRepository,
  SqliteRemediationRepository,
  SqliteReportRepository,
  SqliteReportTemplateRepository,
  SqliteRepository,
  SqliteRoleRequestsRepository,
  SqliteRunTemplateRepository,
  SqliteScheduleRepository,
  SqliteSspRepository,
  SqliteCisWorksheetRepository,
  SqliteEnvironmentProfileRepository,
  SqliteFrameworkDecisionsRepository,
  SqliteFrameworkEnrolmentsRepository,
  SqliteEvidenceRepository,
  SqlitePoliciesPoamRepository,
  SqliteFleetDevicesRepository,
  SqliteNetworkPostureRepository,
  SqliteIntuneBaselinesRepository,
  SqliteRemoteControlRepository,
  SqliteClientsRepository,
  SqliteStandardsRepository,
  SqliteTapRecordRepository,
  SqliteTemplateRepository,
  SqliteTransportRuleTemplateRepository,
  SqliteConnectorTemplateRepository,
  SqliteUserTemplateRepository,
  SqliteFilterTemplateRepository,
  SqliteQuarantineActionRepository,
  loadMigrations,
  runMigrations,
} from "@m365-assess/db";
import type { JobType } from "@m365-assess/contracts";
import { parseReportTemplate } from "@m365-assess/contracts/reports";
import Database from "better-sqlite3";
import {
  createCredentialRowStore,
  createGdapRelationshipStore,
  createTenantGroupStore,
  createTenantStore,
  createTenantVariableStore,
} from "./adapters/tenants.js";
import { createAuditSink, type RecordAudit } from "./adapters/audit.js";
import {
  createJobBackedRemediationIdempotencyStore,
  createRemediationStore,
  createScheduleHistoryStore,
  createRemediationQueue,
  createRemediationWorkerRunner,
  withRemediationApplyIngestion,
  createRunnerValidatingScheduleStore,
  createScheduleJobStateStore,
  createScheduleRunQueue,
  createScriptSandbox,
  createCustomScriptCommand,
  createCustomScriptRunner,
  createTickScheduleStore,
  withRemediationPlanIngestion,
  withRemediationVerifyIngestion,
} from "./adapters/automation.js";
import {
  createBaselineAdvanceStore,
  createBaselineAlignmentStore,
  createBaselineEvaluationRunner,
  createBaselineHistory,
  createBaselinesFleetStore,
  createBaselinesMigrateStore,
  createBaselinesStore,
} from "./adapters/baselines.js";
import { createCaProviders } from "./adapters/conditional-access.js";
import { createPurviewProviders } from "./adapters/purview.js";
import { createSharePointProviders } from "./adapters/sharepoint.js";
import {
  createDriftDeletionPort,
  createDriftRefresh,
  createDriftStore,
  createDriftTriageStore,
  withDriftIngestion,
} from "./adapters/drift.js";
import { createDirectoryResolveProvider } from "./adapters/directory-resolve.js";
import { createGroupProviders } from "./adapters/groups.js";
import { createIntuneProviders } from "./adapters/intune.js";
import { createIntuneBaselinesProvider } from "./adapters/intune-baselines.js";
import {
  APP_UPLOAD_JOB_TYPE,
  createAppUploadQueue,
  createAppUploadRunner,
  createIntuneAppProviders,
  createTemplateVariableReader,
  unconfiguredPackageStore,
} from "./adapters/intune-apps.js";
import { SqliteAppDeploymentRepository } from "./repository/app-deployments.js";
import { SqliteApplicationTemplateRepository } from "./repository/application-templates.js";
import { SqliteAutopilotProfileTemplateRepository } from "./repository/autopilot-profiles.js";
import { SqliteEnrollmentProfileTemplateRepository } from "./repository/enrollment-profile-templates.js";
import { createAppPackageRoutes } from "./routes/app-packages.js";
import { createApplicationTemplateRoutes } from "./routes/application-templates.js";
import { createAutopilotRoutes } from "./routes/autopilot.js";
import { createAutopilotProfileWriteRoutes } from "./routes/autopilot-profiles-write.js";
import { createEnrollmentProfileRoutes } from "./routes/enrollment-profiles.js";
import { createIntuneAppStatusRoutes } from "./routes/intune-app-status.js";
import { createIntuneAppsRoutes } from "./routes/intune-apps.js";
import { createIntuneAppAssignRoute } from "./routes/intune-apps-assign.js";
import { createIntuneAppCrudRoutes } from "./routes/intune-apps-crud.js";
import { createIntuneAppsQueueRoutes } from "./routes/intune-apps-queue.js";
import { AppPackageStore } from "./storage/app-packages.js";
import {
  createApiClientStore,
  createPortalUserStore,
  createRolesStore,
} from "./adapters/rbac.js";
import {
  createGeneratedReportStore,
  createReportRunReader,
  createRenderQueue,
  createReportWorkerRunner,
  createTemplateRender,
  withReportCompletion,
} from "./adapters/reports.js";
import { createActiveGrantsResolver, createRoleProviders } from "./adapters/roles.js";
import {
  createMailboxProviders,
  createVacationJobScheduler,
  createVacationScheduleCommand,
} from "./adapters/mailboxes.js";
import {
  createStandardsAlignmentStore,
  createStandardsCatalogStore,
  createStandardsRunQueue,
  createStandardsRunStore,
  createStandardsTemplateStore,
  createStandardsVariableResolver,
  createTenantLicenseResolver,
  loadLicensingOverlaySync,
  withStandardsIngestion,
} from "./adapters/standards.js";
import {
  createJobPersistence,
  createRunGroupResolver,
  createRunQueue,
  createRunStore,
  withFindingsIngestion,
} from "./adapters/runs.js";
import {
  createAuthMethodsPolicyProvider,
  createMfaProviders,
  createRegistrationCampaignProvider,
  createTapRecordStore,
} from "./adapters/mfa.js";
import {
  createBecFindingStore,
  createBecProviders,
  createOffboardingRunner,
  createOffboardingStore,
  createUserProviders,
  createUserTemplateStore,
  type OffboardingRunner,
} from "./adapters/users.js";
import {
  createFirewallConfigParser,
  createGdapSyncRunner,
  createOnboardRunner,
  createEnvelopeWorker,
  createPooledWorkerRunner,
  createPowerBiAccessRunner,
  createTenantWorker,
  createTestConnectionRunner,
  type WorkerRunner,
} from "./adapters/workers.js";
import { createDevIdentityAuthenticator, ensureDevUser } from "./auth/dev-identity.js";
import type { BffConfig } from "./config.js";
import { createOsKeystoreCredentialStore, type CredentialStore } from "./credentials/store.js";
import { AppError } from "./errors.js";
import { createJobDispatcher } from "./jobs/dispatch.js";
import { JobQueue, type RunWorkerFn } from "./jobs/queue.js";
import { buildJobFileArgs, createSupervisorRunner } from "./jobs/supervisor.js";
import { createScheduler, type Scheduler } from "./scheduler/scheduler.js";
import {
  CREDENTIAL_EXPIRY_COMMAND,
  EVIDENCE_FRESHNESS_COMMAND,
  POLICY_REVIEW_COMMAND,
  PORTAL_CLEANUP_COMMAND,
  WEBHOOK_RENEWAL_COMMAND,
  createCleanupCommand,
  createCleanupPorts,
  createCredentialExpiryCommand,
  createEvidenceFreshnessCommand,
  createMaintenanceRunner,
  createPolicyReviewCommand,
  createSystemTimerStateStore,
  createWebhookRenewalCommand,
} from "./scheduler/maintenance.js";
// EPIC-028 Incidents & Alerts providers (T-0858).
import { createCheckAlertsProvider, createIncidentProviders } from "./adapters/incidents.js";
// EPIC-029 alerting stores (T-0859).
import { createAlertingStores } from "./adapters/alerting.js";
// EPIC-021 Transport & Connectors providers (T-0851).
import { createTransportProviders } from "./adapters/transport.js";
import { createTransportRulesRoute, createTransportRulesWriteRoutes, REMEDIATION_APPLY_PERMISSION as TRANSPORT_REMEDIATION_APPLY_PERMISSION } from "./routes/transport-rules.js";
import { createConnectorRoutes } from "./routes/connectors.js";
import { createTransportRuleTemplateRoutes } from "./routes/transport-rule-templates.js";
import { createConnectorTemplateRoutes } from "./routes/connector-templates.js";
import { createAlertRulesRoutes } from "./routes/alert-rules.js";
import { createAlertRulesTestRoutes } from "./routes/alert-rules-test.js";
import { createAlertEventRoutes } from "./routes/alert-events.js";
import { createNotificationRoutes } from "./routes/notifications.js";
import { createIncidentsRoutes } from "./routes/incidents.js";
import { createIncidentsDetailRoute } from "./routes/incidents-detail.js";
import { createIncidentsActionsRoute } from "./routes/incidents-actions.js";
import { createAlertActionsRoute, createAlertsRoutes } from "./routes/alerts.js";
import { createCheckAlertsRoutes } from "./routes/check-alerts.js";
// EPIC-024 Email Tools (T-0854).
import { createEmailToolsProviders } from "./adapters/email-tools.js";
import { createMessageTraceRoutes } from "./routes/message-trace.js";
import { createHistoricalSearchRoutes } from "./routes/historical-search.js";
import { createMessageRoutes } from "./routes/messages.js";
import { createMailRestoreRoutes } from "./routes/mail-restores.js";
import { createEncryptionRoutes, ENCRYPTION_APPLY_PERMISSION, ENCRYPTION_WRITE_PERMISSION } from "./routes/encryption.js";
// EPIC-026 Teams & Voice (T-0856).
import { createTeamsProviders } from "./adapters/teams.js";
import { createTeamsListRoute } from "./routes/teams.js";
import { createTeamsCreateRoute } from "./routes/teams-create.js";
import { createTeamsLifecycleRoutes } from "./routes/teams-lifecycle.js";
import { createTeamsActivityRoutes } from "./routes/teams-activity.js";
import { createLisLocationsRoutes } from "./routes/teams-lis.js";
import { createTeamsVoiceRoutes } from "./routes/teams-voice.js";
// EPIC-027 Sharing & Permissions (T-0857).
import { createSharingProviders } from "./adapters/sharing.js";
import { createSharingReportRoute } from "./routes/sharing-report.js";
import { createSharingPermissionsRoute } from "./routes/sharing-permissions.js";
import { createExternalUsersRoutes } from "./routes/sharing-external-users.js";
import { createSharingLinksRemoveRoutes } from "./routes/sharing-links-remove.js";
// EPIC-031 Secure Score (T-0861).
import {
  SECURE_SCORE_SNAPSHOT_COMMAND,
  SECURE_SCORE_SNAPSHOT_RETENTION_DAYS,
  SECURE_SCORE_SNAPSHOT_TIMER,
  createSecureScoreProviders,
  createSecureScoreSnapshotCommand,
} from "./adapters/secure-score.js";
import {
  createSecureScoreRoutes,
  type ProviderSecureScoreAction,
} from "./routes/secure-score.js";
import { createSecureScoreFleetRoutes } from "./routes/secure-score-fleet.js";
import { createSecureScorePeersRoutes } from "./routes/secure-score-peers.js";
import { createSecureScoreTrendRoutes } from "./routes/secure-score-trend.js";
import { SqliteSecureScoreRepository } from "./repository/secure-score.js";
import { persistResolvedMapping, resolveFixTarget } from "./domain/secure-score/mapping.js";
import { SYSTEM_TIMERS } from "./scheduler/system-timers.js";
// EPIC-032 Audit Logs & Webhooks (T-0862).
import { createAuditProviders } from "./adapters/audit-logs.js";
import {
  createAuditSearchRoutes as createAuditLogSearchRoutes,
} from "./routes/audit-search.js";
import {
  createAuditSearchRoutes as createSavedAuditSearchRoutes,
} from "./routes/audit-searches.js";
import { createAuditCoverageRoutes } from "./routes/audit-coverage.js";
import { createAuditExclusionWindowRoutes } from "./routes/audit-exclusion-windows.js";
import { createWebhooksRoutes } from "./routes/webhooks.js";
import {
  createWebhookNotifyRoute,
  type WebhookNotifyDispatcher,
  type WebhookNotifyStore,
} from "./routes/webhook-notify.js";
import { SqliteAuditRepository } from "@m365-assess/db";
// EPIC-033 Licensing (T-0863).
import { createLicensingProviders } from "./adapters/licensing.js";
import { createLicensesRoute } from "./routes/licenses.js";
import { createLicenseAssignRoutes } from "./routes/license-assign.js";
import { createLicenseOptimizationRoute } from "./routes/licenses-optimization.js";
import { createLicensePricingRoutes } from "./routes/license-pricing.js";
import { createLicenseGatesRoutes } from "./routes/license-gates.js";
import { SqliteLicensingRepository, SqliteDomainRepository, type DomainCheck } from "@m365-assess/db";
// EPIC-034 Domains & DNS (T-0864).
import {
  createDomainsProviders,
} from "./adapters/domains.js";
import { createDomainsRoute } from "./routes/domains.js";
import {
  createDomainsActionsRoutes,
  createMemoryDomainActionIdempotencyStore,
} from "./routes/domains-actions.js";
import { createDomainsDnsRoutes } from "./routes/domains-dns.js";
import { createDomainsRecommendationsRoutes } from "./routes/domains-recommendations.js";
import { createDomainsScheduleRoutes } from "./routes/domains-schedule.js";
import { DnsResultCache } from "./cache/dns-cache.js";
// EPIC-036 Compliance Test Packs and Custom Tests (T-0866).
import { createTestPacksRoutes } from "./routes/test-packs.js";
import { createCustomTestsRoutes } from "./routes/custom-tests.js";
// EPIC-037 Settings, Branding & Preferences (T-0867).
import { createSettingsStores } from "./adapters/settings.js";
import { createSettingsRoutes } from "./routes/settings.js";
import { createBrandingRoutes } from "./routes/branding.js";
import { createFeatureFlagRoutes } from "./routes/feature-flags.js";
import { createPreferencesRoutes } from "./routes/preferences.js";
import { createLogbookRoutes } from "./routes/logbook.js";
import { createDiagnosticsRoutes } from "./routes/diagnostics.js";
// EPIC-039 Template Library & Catalog (T-0869). The route factories live under
// templates/ and were never imported; the services bind to the SQLite template
// repository, and save-to-GitHub rides the EPIC-041 GitHub adapter.
import { createTemplateServices } from "./adapters/templates.js";
import { createTemplateLibraryRoutes } from "./templates/library-routes.js";
import { createTemplateRepoRoutes } from "./templates/repo-routes.js";
import { createTemplateLibraryCloneRoute } from "./templates/clone-routes.js";
import { createTemplatePackageRoutes } from "./templates/package-routes.js";
import { createSaveToGitHubRoute } from "./templates/save-to-github.js";
import { createGithubAdapter } from "./integrations/github/github-adapter.js";
// EPIC-040 Graph Explorer & Admin Tools (T-0870). The route factories live
// under tools/ and were never mounted; ConsentDecision now persists through
// SQLite and the Graph Explorer runs the new invoke-graph-request worker.
import {
  createConsentWritePort,
  createTenantLookupGraphClient,
} from "./adapters/tools.js";
import { createGraphExplorerRoutes } from "./tools/graph-explorer-routes.js";
import { createGraphExplorerWorkerExecutor } from "./tools/graph-explorer-service.js";
import { createGraphPresetRoutes } from "./tools/graph-preset-routes.js";
import { createGraphPresetService } from "./tools/graph-preset-service.js";
import { createTenantLookupRoutes } from "./tools/tenant-lookup-routes.js";
import { createTenantLookupService } from "./tools/tenant-lookup-service.js";
import { createAppApprovalRoutes } from "./tools/app-approval-routes.js";
import { createAppApprovalService } from "./tools/app-approval-service.js";
import { createBreachLookupRoutes } from "./tools/breach-lookup-routes.js";
import { createBreachLookupService } from "./tools/breach-lookup-service.js";
import { createDomainCheckRoutes, createGeoipRoutes } from "./tools/geoip-routes.js";
// EPIC-019 Defender & Vulnerabilities (T-0849).
import { createDefenderProviders } from "./adapters/defender.js";
import { CveExceptionRepository } from "./repository/cve-exceptions.js";
import { SqliteDefenderDeploymentTemplateRepository } from "./repository/defender-deployment-templates.js";
import {
  createDefenderCveExceptionRoutes,
  DEFENDER_READ_PERMISSION as DEFENDER_CVE_READ_PERMISSION,
  DEFENDER_WRITE_PERMISSION as DEFENDER_CVE_WRITE_PERMISSION,
} from "./routes/defender-cve-exceptions.js";
import { createDefenderDeployRoute, REMEDIATION_APPLY_PERMISSION as DEFENDER_DEPLOY_FALLBACK_PERMISSION } from "./routes/defender-deploy.js";
import { createMdeOnboardingRoutes } from "./routes/defender-mde-onboarding.js";
import { createDefenderStatusRoutes } from "./routes/defender-status.js";
import { createDefenderTemplateRoutes } from "./routes/defender-templates.js";
import { createDefenderVulnerabilitiesRoutes } from "./routes/defender-vulnerabilities.js";
import type { BaseRoleId } from "./rbac/base-roles.js";
import { PermissionRegistry, permissionForEndpoint } from "./rbac/permissions.js";
import { RbacErrorCodes, requireTenantInScope, type Caller } from "./rbac/authorize.js";
import { isTenantAllowed } from "./rbac/scope.js";
import { testPortalAccess } from "./rbac/test-portal-access.js";
import { SqliteCaTemplateRepository } from "./repository/ca-templates.js";
import { SqliteGroupTemplateRepository } from "./repository/group-templates.js";
import { SqliteDeviceActionRepository } from "./repository/device-actions.js";
import { SqliteDeviceActionPolicyRepository } from "./repository/device-action-policies.js";
import { SqliteIntuneTemplateRepository } from "./repository/intune-templates.js";
import { SqliteKeyAccessAuditRepository } from "./repository/key-access-audit.js";
import { SqlitePurviewComplianceRepository } from "./repository/purview-compliance.js";
import { SqliteReusableSettingTemplateRepository } from "./repository/reusable-setting-templates.js";
import { createAuthMethodsPolicyRoutes } from "./routes/auth-methods-policy.js";
import { createBaselinesAdvanceRoutes } from "./routes/baselines-advance.js";
import { createBaselinesAlignmentRoutes } from "./routes/baselines-alignment.js";
import { createBaselinesCatalogRoutes } from "./routes/baselines-catalog.js";
import { createBaselinesFleetRoutes } from "./routes/baselines-fleet.js";
import { createBaselinesMigrateRoutes } from "./routes/baselines-migrate.js";
import { createBaselinesRoutes } from "./routes/baselines.js";
import { createBecRoutes } from "./routes/bec.js";
import { createCaCoverageRoutes } from "./routes/ca-coverage.js";
import { createCaNamedLocationsRoutes } from "./routes/ca-named-locations.js";
import { createCaPoliciesCrudRoutes } from "./routes/ca-policies-crud.js";
import { createCaPoliciesRoute } from "./routes/ca-policies.js";
import { createCaReportOnlyRoutes } from "./routes/ca-report-only.js";
import { createCaTemplateDeployRoute } from "./routes/ca-templates-deploy.js";
import { createCaTemplateRoutes } from "./routes/ca-templates.js";
import { createComplianceTemplatesRoutes } from "./routes/compliance-templates.js";
import { createPurviewDlpRoutes } from "./routes/purview-dlp.js";
import { createPurviewDlpWriteRoutes } from "./routes/purview-dlp-write.js";
import { createPurviewLabelRoutes } from "./routes/purview-labels.js";
import { createPurviewRetentionRoutes } from "./routes/purview-retention.js";
import { createSafeLinksRoutes } from "./routes/safelinks.js";
import { createCredentialRoutes } from "./routes/credentials.js";
import { createDashboardLayoutRoutes } from "./routes/dashboard-layout.js";
import { createDashboardRoutes, type DashboardRoutesStore } from "./routes/dashboard.js";
import { DEVICE_ACTIONS_HISTORY_OPENAPI, createDeviceActionsHistoryRoute } from "./routes/device-actions-history.js";
import { DEVICE_ACTIONS_PERMISSION, createDeviceActionsRoute } from "./routes/device-actions.js";
import { DEVICE_DESTRUCTIVE_ACTIONS_PERMISSION, createDestructiveActionsRoute } from "./routes/device-actions-destructive.js";
import { DEVICE_BITLOCKER_PERMISSION, createDeviceBitLockerRoute } from "./routes/device-bitlocker.js";
import { DEVICE_DETAIL_READ_PERMISSION, createDeviceDetailRoute } from "./routes/device-detail.js";
import { DEVICE_LAPS_PERMISSION, createDeviceLapsRoute } from "./routes/device-laps.js";
import { DEVICES_READ_PERMISSION, createDevicesListRoute } from "./routes/devices.js";
import { DRIFT_BULK_PERMISSIONS, createDriftBulkRoutes } from "./routes/drift-bulk.js";
import { DRIFT_DENY_PERMISSIONS, createDriftDenyRoutes } from "./routes/drift-deny.js";
import { createDriftReportRoutes } from "./routes/drift-report.js";
import { createDriftTriageRoutes } from "./routes/drift-triage.js";
import { createDriftRoutes } from "./routes/drift.js";
import {
  SqliteAssignmentFilterTemplateRepository,
  createAssignmentFilterRoutes,
} from "./routes/intune-assignment-filters.js";
import { createIntuneCompareRoute } from "./routes/intune-compare.js";
import { createJitGrantsRoutes } from "./routes/jit-grants.js";
import { createJitTemplatesRoutes } from "./routes/jit-templates.js";
import { createIntuneCrudRoutes } from "./routes/intune-policies-crud.js";
import { createIntunePoliciesRoutes } from "./routes/intune-policies.js";
import { createReusableSettingsRoutes } from "./routes/intune-reusable-settings.js";
import { createIntuneTemplateDeployRoute } from "./routes/intune-templates-deploy.js";
import { createGdapRoutes } from "./routes/gdap.js";
import { createMfaRoutes } from "./routes/mfa.js";
import { createOffboardingRoutes } from "./routes/offboarding.js";
import { createOnboardRoutes } from "./routes/onboard.js";
import {
  createOnboardingPreflightRoutes,
  type OnboardingPreflightReport,
} from "./routes/onboarding-preflight.js";
import { createPimRequestsRoutes } from "./routes/pim-requests.js";
import { createPimSettingsTemplatesRoutes } from "./routes/pim-settings-templates.js";
import { createPimAssignmentsRoute } from "./routes/pim.js";
import { createRegistrationCampaignRoute } from "./routes/registration-campaign.js";
import { createAccessRoutes } from "./routes/access.js";
import { createApiClientRoutes } from "./routes/api-clients.js";
import { createMeRoutes } from "./routes/me.js";
import { createOpenApiRoutes } from "./routes/openapi.js";
import { createRemediationRoutes } from "./routes/remediation.js";
import { createRemediationInputRoutes, type RemediationInputStore } from "./routes/remediation-inputs.js";
import { createRemediationAllowlistRoutes, type RemediationAllowlistStore } from "./routes/remediation-allowlist.js";
import { loadRemediationContextCatalog } from "./domain/remediation/context.js";
import { createReportTemplateRoutes } from "./routes/report-templates.js";
import { createReportsRoutes, type ReportsAuthorizer } from "./routes/reports.js";
import { createRoleAssignmentsRoute, createRolesRoutes } from "./routes/roles.js";
import { createRunsActionsRoutes } from "./routes/runs-actions.js";
import { createRunsArtifactsRoutes } from "./routes/runs-artifacts.js";
import { createRunsCreateRoute } from "./routes/runs-create.js";
import { createRunTemplateRoutes } from "./routes/run-templates.js";
import { createRunsDetailRoutes } from "./routes/runs-detail.js";
import { createRunsEventsRoute } from "./routes/runs-events.js";
import { createRunsListRoute } from "./routes/runs-list.js";
import { CUSTOM_SCRIPT_COMMAND, createScheduleRoutes } from "./routes/schedules.js";
import { createScriptRoutes, type ScriptAuditPort } from "./routes/scripts.js";
import { createSspRoutes, SSP_FRAMEWORK_ID } from "./routes/ssp.js";
import { createCisRoutes } from "./routes/cis.js";
import { createEnvironmentProfileRoutes, hydrateEnvironmentProfile } from "./routes/environment-profile.js";
import { createFrameworksRoutes } from "./routes/frameworks.js";
import { createEvidenceRoutes } from "./routes/evidence.js";
import { createPoliciesPoamRoutes } from "./routes/policies-poam.js";
import { createFleetDevicesRoutes } from "./routes/fleet-devices.js";
import { createNetworkPostureRoutes } from "./routes/network-posture.js";
import { createIntuneBaselinesRoutes } from "./routes/intune-baselines.js";
import { createRemoteControlRoutes } from "./routes/remote-control.js";
import { createClientsRoutes } from "./routes/clients.js";
import { createPortalSnapshotsRoutes } from "./routes/portal-snapshots.js";
import { buildIntuneBaselineRollupFindings } from "./domain/intune-baselines/evaluate.js";
import { buildDeviceFactFindings } from "./domain/fleet-devices/rollup-bridge.js";
import {
  buildNetworkPostureFindings,
  evaluateNetworkPosture,
} from "./domain/network-posture/evaluate.js";
import type { FirmwareReferenceRecord } from "@m365-assess/contracts/network-posture";
import type {
  DeviceFactRecord,
  DeviceKind,
  DevicePlatform,
  DeviceSourceKind,
  FleetDeviceView,
} from "@m365-assess/contracts/fleet-devices";
import { withEvidenceCapture } from "./domain/evidence/capture.js";
import { createClientScopeResolver } from "./domain/clients/scope-resolver.js";
import { createFsEvidenceBlobStore } from "./domain/evidence/storage.js";
import { loadAllFrameworkCatalogs } from "./domain/frameworks/catalog.js";
import { loadPolicyTemplates } from "./domain/policies/templates.js";
import { publishedPolicyFindings } from "./domain/policies/rollup-bridge.js";
import type { CisDecision } from "@m365-assess/contracts/cis";
import type { EvidenceSource } from "@m365-assess/contracts/evidence";
import type { PoamSeverity, PoamState, PolicyState } from "@m365-assess/contracts/policies";
import { createJobRoutes } from "./routes/jobs.js";
import { createCisRunSource, createCisStore } from "./adapters/cis.js";
import { loadCisCatalog } from "./domain/cis-benchmark/catalog.js";
import { loadPracticeCheckMap } from "./domain/ssp/practice-map.js";
import type { SspImplementationStatus, SspObjectiveStatus, SspResponsibility } from "@m365-assess/contracts/ssp";
import type { FrameworkControlDecision } from "@m365-assess/contracts/frameworks";
import { createStandardsAlignmentRoutes } from "./routes/standards-alignment.js";
import { createStandardsCatalogRoutes } from "./routes/standards-catalog.js";
import { createStandardsRunRoutes } from "./routes/standards-run.js";
import { createStandardsTemplateRoutes } from "./routes/standards-templates.js";
import { createTenantGroupRoutes } from "./routes/tenant-groups.js";
import { createTenantVariableRoutes } from "./routes/tenant-variables.js";
import { createTenantRoutes } from "./routes/tenants.js";
import { createTestConnectionRoutes } from "./routes/test-connection.js";
import { createPowerBiAccessRoutes } from "./routes/power-bi-access.js";
import { createUserTemplateRoutes } from "./routes/user-templates.js";
import { createPortalUsersRoute, createTenantUsersRoute } from "./routes/users.js";
import { createGroupTemplatesDeployRoute } from "./routes/group-templates-deploy.js";
import { createGroupTemplatesRoutes } from "./routes/group-templates.js";
import { createGroupCrudRoutes } from "./routes/groups-crud.js";
import { createGroupGalDeliveryRoutes } from "./routes/groups-gal.js";
import { createDirectoryResolveRoutes } from "./routes/directory-resolve.js";
import { createGroupsListRoute } from "./routes/groups-list.js";
import { createGroupMembersRoutes } from "./routes/groups-members.js";
import { createGroupMembershipRoute } from "./routes/groups-membership.js";
import { createGroupUsageRoutes } from "./routes/groups-usage.js";
import { createHealthRoutes } from "./routes/health.js";
import {
  createMailboxRoutes,
  createMailboxSettingsRoutes,
  createMailboxWriteRoutes,
} from "./routes/mailboxes.js";
import {
  createMailboxPermissionRoutes,
  createMailboxPermissionsReportRoute,
} from "./routes/mailbox-permissions.js";
import { createMailboxReportsRoute } from "./routes/mailbox-reports.js";
import { createMailboxRuleRoutes } from "./routes/mailbox-rules.js";
import { createRetentionRoutes } from "./routes/retention.js";
import {
  VACATION_SCHEDULE_COMMAND,
  createVacationScheduleRoutes,
} from "./routes/vacation-schedules.js";
import { createDeletedMailboxRoutes } from "./routes/deleted-mailboxes.js";
import { createIntuneTemplateRoutes } from "./routes/intune-templates.js";
import { createOneDriveUsageRoutes } from "./routes/onedrive.js";
import { createSharePointBrowseRoute } from "./routes/sharepoint-browse.js";
import { createSharePointSiteLifecycleRoutes } from "./routes/sharepoint-site-lifecycle.js";
import { createSharePointSitesRoute } from "./routes/sharepoint-sites.js";
import { createSharePointSitesCreateRoutes } from "./routes/sharepoint-sites-create.js";
import { createSharePointStorageRoutes } from "./routes/sharepoint-storage.js";
import { createSharePointTemplateRoutes } from "./routes/sharepoint-templates.js";
// EPIC-023 Contacts & Resources (T-0853).
import { createContactsResourcesAdapters } from "./adapters/contacts-resources.js";
import { createContactsRoutes } from "./routes/contacts.js";
import {
  createContactsCrudRoutes,
  REMEDIATION_APPLY_PERMISSION as CONTACTS_REMEDIATION_APPLY_PERMISSION,
} from "./routes/contacts-crud.js";
import { createContactsImportRoutes } from "./routes/contacts-import.js";
import { createContactTemplateRoutes } from "./routes/contact-templates.js";
import { createContactTemplateDeployRoute } from "./routes/contact-templates-deploy.js";
import {
  createResourcesRoutes,
  CONTACTS_READ_PERMISSION as RESOURCES_CONTACT_READ_PERMISSION,
} from "./routes/resources.js";
import { createResourcesCrudRoutes } from "./routes/resources-crud.js";
// EPIC-035 Backup & Restore (T-0865).
import {
  BACKUP_MAINTENANCE_COMMAND,
  BACKUP_MAINTENANCE_TIMER,
  createBackupMaintenanceCommand,
  createBackupsArtifactTier,
  createBackupsStore,
} from "./adapters/backups.js";
import { createBackupRoutes } from "./routes/backups.js";
import { createBackupSettingsRoutes } from "./routes/backup-settings.js";
import { createBackupsRestoreRoutes } from "./routes/backups-restore.js";
// EPIC-022 Spam, Quarantine & Allow/Block (T-0852).
import { createSpamQuarantineAdapters } from "./adapters/spam-quarantine.js";
import { createQuarantineBulkRoutes } from "./routes/quarantine-bulk.js";
import {
  createQuarantineRoutes,
  REMEDIATION_APPLY_PERMISSION as QUARANTINE_REMEDIATION_APPLY_PERMISSION,
} from "./routes/quarantine.js";
import { createQuarantinePoliciesRoutes } from "./routes/quarantine-policies.js";
import { createAllowBlockRoutes } from "./routes/allow-block.js";
import { createFilterRoutes } from "./routes/filters.js";
import { createFilterTemplateRoutes } from "./routes/filter-templates.js";
import type { RequestAuthenticator, RequestCaller, RequestContext, Route } from "./server.js";
import { ProgressEventHub } from "./sse/hub.js";

export const DATABASE_FILE = "portal.db";
export const RUN_WORKER = "run-tenant.ps1";
export const STANDARDS_WORKER = "run-standards.ps1";
export const DRIFT_WORKER = "run-drift.ps1";
export const UNAUTHENTICATED = "auth.unauthenticated";

// ---- Authorization ---------------------------------------------------------

/**
 * EPIC-001 roles (rbac/roles.ts) mapped onto the EPIC-038 base roles, so portal users
 * and API clients are authorized one way. `operator` held only runs.read.
 */
export const LEGACY_ROLE_BASE_ROLES: Readonly<Record<string, BaseRoleId>> = {
  admin: "admin",
  operator: "readonly",
};

/** EPIC-001 run permissions under their EPIC-038 taxonomy names. */
export const LEGACY_PERMISSIONS: Readonly<Record<string, string>> = {
  "runs.read": "Tenant.Runs.Read",
  "runs.create": "Tenant.Runs.ReadWrite",
  "runs.cancel": "Tenant.Runs.ReadWrite",
  "runs.retry": "Tenant.Runs.ReadWrite",
  admin: "CIPP.Admin.Diagnostics",
};

const BASE_ROLE_IDS: ReadonlySet<string> = new Set(["readonly", "editor", "admin", "superadmin"]);

function baseRolesOf(caller: RequestCaller): BaseRoleId[] {
  const roles = new Set<BaseRoleId>();
  for (const role of caller.roles) {
    const base = LEGACY_ROLE_BASE_ROLES[role] ?? (BASE_ROLE_IDS.has(role) ? (role as BaseRoleId) : undefined);
    if (base) roles.add(base);
  }
  return [...roles];
}

/** Whether `caller` holds `permission` (EPIC-001 names are translated first). */
export function canAccess(caller: RequestCaller | null | undefined, permission: string): boolean {
  if (!caller) return false;
  return testPortalAccess({
    permission: LEGACY_PERMISSIONS[permission] ?? permission,
    roles: baseRolesOf(caller),
  }).allowed;
}

function unauthenticated(): AppError {
  return new AppError(UNAUTHENTICATED, "authentication required", 401);
}

function forbidden(permission: string): AppError {
  return new AppError(RbacErrorCodes.forbidden, `forbidden: requires ${permission}`, 403);
}

/** Authorizer for routes that take `(caller, permission) => void`. */
export function authorizeCaller(caller: RequestCaller | null | undefined, permission: string): void {
  if (!caller) throw unauthenticated();
  if (!canAccess(caller, permission)) throw forbidden(permission);
}

/**
 * Authorizer for routes that take `(ctx, permission) => boolean` and raise their own 403.
 * An anonymous request is a 401 here rather than a 403 from the route.
 */
export function authorizeContext(ctx: RequestContext, permission: string): boolean {
  if (!ctx.caller) throw unauthenticated();
  return canAccess(ctx.caller, permission);
}

/**
 * `resolveCaller` for routes: the server-resolved caller, or undefined when anonymous.
 * Portal users carry `id`; routes that stamp a creator read `userId`, so it is added.
 */
export function resolveCaller(ctx: RequestContext): (Caller & { userId?: string }) | undefined {
  // Route modules type the caller as the EPIC-001 Caller; RequestCaller has the same
  // fields with base-role ids allowed, which the authorizer above understands.
  if (!ctx.caller) return undefined;
  const id = (ctx.caller as { id?: unknown }).id;
  return (typeof id === "string" ? { ...ctx.caller, userId: id } : ctx.caller) as Caller & { userId?: string };
}

/**
 * Wrap a route whose module does no authorization of its own: require `permission`
 * and, when the path names a tenant, that the tenant is in the caller's scope.
 */
export function guardRoute(route: Route, permission: string): Route {
  return {
    ...route,
    handler: (ctx) => {
      authorizeCaller(ctx.caller, permission);
      const tenantId = ctx.params["tenantId"];
      if (tenantId) requireTenantInScope(ctx.caller as Caller, tenantId);
      return route.handler(ctx);
    },
  };
}

/** Whether the request's caller may act on `tenantId` (false when anonymous). */
function callerCanAccessTenant(ctx: RequestContext, tenantId: string): boolean {
  return ctx.caller ? isTenantAllowed(ctx.caller.tenantScope, tenantId) : false;
}

/** The reports module's per-request authorizer; anonymous requests are a 401. */
function reportsAuthorizer(ctx: RequestContext): ReportsAuthorizer {
  if (!ctx.caller) throw unauthenticated();
  const caller = ctx.caller;
  return {
    hasPermission: (permission) => canAccess(caller, permission),
    actorUserId: () => actorOf(ctx),
    canAccessTenant: (tenantId) => isTenantAllowed(caller.tenantScope, tenantId),
  };
}

/** The signed-in user's id for audit records. */
function actorOf(ctx: RequestContext): string {
  const caller = ctx.caller as { id?: unknown } | null | undefined;
  return typeof caller?.id === "string" ? caller.id : "unknown";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Record the audit events a worker-backed write returns in its response body
 * (`auditEvent`, or `auditEvents` for bulk and multi-tenant writes), stamped with the
 * signed-in actor. Used for routes whose modules hand events back instead of taking
 * an audit sink. Previews return plans and carry no events.
 */
export function recordResponseAudit(route: Route, recordAudit: RecordAudit): Route {
  return {
    ...route,
    handler: async (ctx) => {
      const response = await route.handler(ctx);
      const body: unknown = response.body;
      if (isRecord(body)) {
        const events = [
          ...(isRecord(body["auditEvent"]) ? [body["auditEvent"]] : []),
          ...(Array.isArray(body["auditEvents"]) ? body["auditEvents"].filter(isRecord) : []),
        ];
        for (const event of events) {
          await recordAudit({ actor: actorOf(ctx), ...event });
        }
      }
      return response;
    },
  };
}

// ---- Composition -----------------------------------------------------------

export interface App {
  readonly routes: readonly Route[];
  readonly authenticators: readonly RequestAuthenticator[];
  /** Assessment run jobs; `drain()` waits for the ones in flight. */
  readonly runs: JobQueue;
  /** Background offboarding runs; `idle()` waits for the ones in flight. */
  readonly offboarding: OffboardingRunner;
  /** The scheduler tick; started with the app, stopped by `close()`. */
  readonly scheduler: Scheduler;
  close(): void;
}

export interface CreateAppOptions {
  /** Use this database instead of opening `<storagePath>/portal.db` (tests pass ":memory:"). */
  readonly db?: Database.Database;
  /** Run worker entrypoints with this instead of pwsh (tests pass a fake). */
  readonly workerRunner?: WorkerRunner;
  /** Backend for client-secret and PFX material instead of the owner-only file store (tests pass in-memory). */
  readonly credentialStore?: CredentialStore;
  /** Run assessment jobs with this instead of supervising run-tenant.ps1 (tests pass a fake). */
  readonly runWorker?: ConstructorParameters<typeof JobQueue>[0]["runWorker"];
  /** How often the scheduler tick runs; tests pass a long interval. */
  readonly schedulerIntervalMs?: number;
  readonly version?: string;
}

function openDatabase(config: BffConfig): Database.Database {
  mkdirSync(config.storagePath, { recursive: true });
  const db = new Database(path.join(config.storagePath, DATABASE_FILE));
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  return db;
}

export function createApp(config: BffConfig, options: CreateAppOptions = {}): App {
  const db = options.db ?? openDatabase(config);

  const authenticators: RequestAuthenticator[] = [];
  if (config.devIdentityRole) {
    authenticators.push(createDevIdentityAuthenticator(config.devIdentityRole));
  }

  const schemaVersion = runMigrations(db, loadMigrations());
  if (config.devIdentityRole) ensureDevUser(db, config.devIdentityRole);
  const journalMode = String(db.pragma("journal_mode", { simple: true }) ?? "memory");
  const repo = new SqliteRepository(db, schemaVersion, journalMode);
  const pooledRunner = options.workerRunner
    ? null
    : createPooledWorkerRunner({ workersDir: config.workersDir });
  const run = options.workerRunner ?? pooledRunner!.run;

  const tenantStore = createTenantStore(repo);
  const recordAudit = createAuditSink(repo);
  const intuneTemplates = new SqliteIntuneTemplateRepository(db);
  const credentialRows = createCredentialRowStore(repo);
  // Client-secret and PFX material lives here (owner-only files the worker child reads, T-0827).
  const credentialSecrets = options.credentialStore ?? createOsKeystoreCredentialStore();
  const intune = createIntuneProviders(run, credentialRows);
  const keyAudit = new SqliteKeyAccessAuditRepository(db, schemaVersion);
  const caller = { resolveCaller, authorize: authorizeCaller };
  const groups = createGroupProviders(run, credentialRows);
  const directoryResolve = createDirectoryResolveProvider(run, credentialRows);
  const ca = createCaProviders(run, credentialRows, db);
  // EPIC-025 SharePoint & OneDrive (T-0855): every read and write runs the feature
  // workers through the tenant credential block; lifecycle writes also open and
  // close a SiteOperation row and record the worker's audit events.
  const sharepoint = createSharePointProviders(run, credentialRows);
  const caTemplates = new SqliteCaTemplateRepository(db);
  const groupTemplates = new SqliteGroupTemplateRepository(db);
  const audited = (route: Route) => recordResponseAudit(route, recordAudit);
  // Route modules type their audit events as interfaces; the sink takes any record.
  const routeAudit = (event: object) => recordAudit({ ...event });
  const envelope = createEnvelopeWorker(run, credentialRows);
  const users = createUserProviders(envelope);
  const bec = createBecProviders(envelope);
  const offboardingRepo = new SqliteOffboardingRepository(db, schemaVersion);
  const offboarding = createOffboardingRunner(envelope, offboardingRepo);
  const tenantWorker = createTenantWorker(run, credentialRows);
  // EPIC-028 (T-0858): worker-backed incident/alert providers plus the module
  // findings read that backs /v1/check-alerts.
  const incidents = createIncidentProviders(run, credentialRows, repo);
  const checkAlerts = createCheckAlertsProvider({ tenants: tenantStore, findings: repo });
  // EPIC-029 (T-0859): the alerting stores over migration 0037/0128. The built-in
  // catalog and notification channels seed on the first read.
  const alertingRepo = new SqliteAlertingRepository(db, schemaVersion);
  const alerting = createAlertingStores({ repo: alertingRepo, findings: repo });
  const mfa = createMfaProviders(envelope);
  const roles = createRoleProviders(tenantWorker);
  // EPIC-020 mailboxes (T-0850): every read and write runs a feature worker for the
  // tenant; only vacation schedule rows persist, through the shared connection.
  const mailboxes = createMailboxProviders(run, credentialRows, db);
  const jitRepo = new SqliteJitRepository(db, schemaVersion);

  // EPIC-017 Intune apps, Autopilot, and enrollment (T-0844). App uploads run on their own
  // queue so their lifecycle events stay out of the assessment-run progress hub; the Queued
  // Applications page reads the AppDeployment rows instead. Package routes answer 503 until
  // M365_BFF_APP_PACKAGE_SECRET is set.
  const intuneApps = createIntuneAppProviders(tenantWorker);
  const allows = (c: unknown, permission: string) => canAccess(c as RequestCaller, permission);
  const appDeployments = new SqliteAppDeploymentRepository(db, schemaVersion);
  const appPackages = config.appPackageSecret
    ? new AppPackageStore({
        artifactRoot: config.artifactPath,
        signingSecret: config.appPackageSecret,
        maxBytes: config.appPackageMaxBytes,
      })
    : unconfiguredPackageStore(config.appPackageMaxBytes);
  const appUploadJobs = new JobQueue({
    persistence: createJobPersistence(repo),
    poolSize: 1,
    runWorker: createJobDispatcher({
      [APP_UPLOAD_JOB_TYPE]: createAppUploadRunner({
        call: tenantWorker,
        repository: appDeployments,
        packages: appPackages,
        packageBaseUrl: config.workerBaseUrl,
        recordAudit,
      }),
    }),
  });
  const appUploadQueue = createAppUploadQueue(appUploadJobs);
  const autopilotTemplates = new SqliteAutopilotProfileTemplateRepository(db, schemaVersion);

  // EPIC-001/003 runs: the job queue supervises run-tenant.ps1 under the artifact root,
  // and every queue and worker progress event goes through the hub, which records run
  // and section state and serves the progress stream. A finished run's findings are
  // stored before the queue reports it finished.
  const remediationRepo = new SqliteRemediationRepository(db, schemaVersion);
  const runStore = createRunStore(repo, db);
  // Operator-saved run presets for the New run wizard (T-0922); built-ins live in
  // the route module and are never stored here.
  const runTemplates = new SqliteRunTemplateRepository(db, schemaVersion);
  const hub = new ProgressEventHub({ store: runStore });
  const publish = (event: unknown) => void hub.publish(event as Record<string, unknown>);
  const generatedReports = createGeneratedReportStore(
    new SqliteReportRepository(db, schemaVersion, repo),
    repo,
    db,
  );
  const scheduleRepo = new SqliteScheduleRepository(db, schemaVersion);
  // EPIC-020 vacation enable/revert rows ride the EPIC-007 custom-script scheduler (T-0894).
  const vacationScheduler = createVacationJobScheduler(scheduleRepo);
  const sspRepo = new SqliteSspRepository(db, schemaVersion);
  // CIS benchmark worksheet (T-0990): recorded decisions; results come from the runs.
  const cisRepo = new SqliteCisWorksheetRepository(db, schemaVersion);
  // Per-client Environment Profile (MASTER_PLAN Phase 4A): active surfaces and vendor stack.
  const environmentProfileRepo = new SqliteEnvironmentProfileRepository(db, schemaVersion);
  // Generic multi-surface framework control decisions (MASTER_PLAN Phase 4A/4B).
  const frameworkDecisionsRepo = new SqliteFrameworkDecisionsRepository(db, schemaVersion);
  // Per-client framework enrolments (MASTER_PLAN Phase 4B).
  const frameworkEnrolmentsRepo = new SqliteFrameworkEnrolmentsRepository(db, schemaVersion);
  // First-class MSP Clients (#115). Compliance records are keyed by a scope ID: the owning
  // client for a linked tenant, else the tenant itself (T-0998). `scopeKey` maps every
  // read and write of the client-level compliance stores below onto that one key, so data
  // written under an M365 tenant ID (auto-captured evidence, tenant pages, old links)
  // lands in the client's records. Migration 0154 moved the rows written before.
  const clientsRepo = new SqliteClientsRepository(db, schemaVersion);
  const clientScopes = createClientScopeResolver(clientsRepo);
  const scopeKey = (scopeId: string): string => clientScopes.canonicalScopeId(scopeId);
  const scoped = <T extends { tenantId: string }>(input: T): T => ({ ...input, tenantId: scopeKey(input.tenantId) });
  // Immutable Evidence Locker (MASTER_PLAN Phase 5, EPIC-043).
  const evidenceRepo = new SqliteEvidenceRepository(db, schemaVersion);
  const evidenceBlobs = createFsEvidenceBlobStore(config.artifactPath);
  const evidenceStoreAdapter = {
    createArtifact: async (input: Parameters<typeof evidenceRepo.createArtifact>[0]) => {
      const row = await evidenceRepo.createArtifact(scoped(input));
      return { ...row, source: row.source as EvidenceSource };
    },
    addLinks: async (
      tenantId: string,
      artifactId: string,
      links: Parameters<typeof evidenceRepo.addLinks>[2],
    ) => {
      const row = await evidenceRepo.addLinks(scopeKey(tenantId), artifactId, links);
      return row ? { ...row, source: row.source as EvidenceSource } : undefined;
    },
    getArtifact: async (tenantId: string, artifactId: string) => {
      const row = await evidenceRepo.getArtifact(scopeKey(tenantId), artifactId);
      return row ? { ...row, source: row.source as EvidenceSource } : undefined;
    },
    findArtifactByHashAndSource: async (
      tenantId: string,
      sha256: string,
      source: string,
      sourceRef: string | null,
    ) => {
      const row = await evidenceRepo.findArtifactByHashAndSource(scopeKey(tenantId), sha256, source, sourceRef);
      return row ? { ...row, source: row.source as EvidenceSource } : undefined;
    },
    listArtifacts: async (tenantId: string, filter?: { frameworkId?: string; controlId?: string; source?: string }) =>
      (await evidenceRepo.listArtifacts(scopeKey(tenantId), filter)).map((row) => ({
        ...row,
        source: row.source as EvidenceSource,
      })),
    listPolicies: (tenantId: string) => evidenceRepo.listPolicies(scopeKey(tenantId)),
    upsertPolicy: (input: Parameters<typeof evidenceRepo.upsertPolicy>[0]) => evidenceRepo.upsertPolicy(scoped(input)),
    createExport: (input: Parameters<typeof evidenceRepo.createExport>[0]) => evidenceRepo.createExport(scoped(input)),
    getExport: (tenantId: string, exportId: string) => evidenceRepo.getExport(scopeKey(tenantId), exportId),
    listExports: (tenantId: string) => evidenceRepo.listExports(scopeKey(tenantId)),
  };
  // Policies & POA&M (MASTER_PLAN Phase 9, EPIC-046).
  const policiesPoamRepo = new SqlitePoliciesPoamRepository(db, schemaVersion);
  const fleetDevicesRepo = new SqliteFleetDevicesRepository(db);
  const networkPostureRepo = new SqliteNetworkPostureRepository(db);
  const intuneBaselinesRepo = new SqliteIntuneBaselinesRepository(db);
  const remoteControlRepo = new SqliteRemoteControlRepository(db, schemaVersion);

  const resolveScopeDisplayName = async (scopeId: string): Promise<string | null> => {
    const client = clientsRepo.getClient(scopeId);
    if (client) return client.displayName;
    return (await tenantStore.getTenant(scopeId))?.displayName ?? null;
  };

  // Client -> in-scope M365 tenants, limited to the tenants the caller may see (T-0998).
  const resolveClientM365TenantIds = (scopeId: string, frameworkId?: string, caller?: Caller): string[] =>
    clientScopes.m365TenantIds(scopeId, frameworkId, caller);

  const baseCisRuns = createCisRunSource(repo);
  const createClientAwareRunSource = (defaultFrameworkId?: string) => ({
    listRuns: async (scopeId: string, caller?: Caller) => {
      const targetIds = resolveClientM365TenantIds(scopeId, defaultFrameworkId, caller);
      if (targetIds.length === 0) return [];
      if (targetIds.length === 1) return baseCisRuns.listRuns(targetIds[0]!);
      const lists = await Promise.all(targetIds.map((tid) => baseCisRuns.listRuns(tid)));
      return lists
        .flat()
        .sort((a, b) => (b.finishedAt ?? "").localeCompare(a.finishedAt ?? ""));
    },
    listFindings: async (scopeId: string, runId: string, caller?: Caller) => {
      const targetIds = resolveClientM365TenantIds(scopeId, defaultFrameworkId, caller);
      if (targetIds.length === 0) return [];
      if (targetIds.length === 1) return baseCisRuns.listFindings(targetIds[0]!, runId);
      for (const tid of targetIds) {
        const found = await baseCisRuns.listFindings(tid, runId);
        if (found.length > 0) return found;
      }
      return [];
    },
  });
  const policiesPoamStoreAdapter = {
    listPolicies: async (tenantId: string) =>
      (await policiesPoamRepo.listPolicies(scopeKey(tenantId))).map((d) => ({ ...d, state: d.state as PolicyState })),
    getPolicy: async (tenantId: string, docId: string) => {
      const d = await policiesPoamRepo.getPolicy(scopeKey(tenantId), docId);
      return d ? { ...d, state: d.state as PolicyState } : undefined;
    },
    listVersions: (documentId: string) => policiesPoamRepo.listVersions(documentId),
    countVersionsByDoc: (tenantId: string) => policiesPoamRepo.countVersionsByDoc(scopeKey(tenantId)),
    createPolicy: async (input: Parameters<typeof policiesPoamRepo.createPolicy>[0]) => {
      const d = await policiesPoamRepo.createPolicy(scoped(input));
      return { ...d, state: d.state as PolicyState };
    },
    updatePolicy: async (input: Parameters<typeof policiesPoamRepo.updatePolicy>[0]) => {
      const d = await policiesPoamRepo.updatePolicy(scoped(input));
      return d ? { ...d, state: d.state as PolicyState } : undefined;
    },
    publishPolicy: async (input: Parameters<typeof policiesPoamRepo.publishPolicy>[0]) => {
      const res = await policiesPoamRepo.publishPolicy(scoped(input));
      return res ? { ...res, document: { ...res.document, state: res.document.state as PolicyState } } : undefined;
    },
    listPoamItems: async (tenantId: string) =>
      (await policiesPoamRepo.listPoamItems(scopeKey(tenantId))).map((i) => ({
        ...i,
        severity: i.severity as PoamSeverity,
        state: i.state as PoamState,
      })),
    getPoamItem: async (tenantId: string, itemId: string) => {
      const i = await policiesPoamRepo.getPoamItem(scopeKey(tenantId), itemId);
      return i ? { ...i, severity: i.severity as PoamSeverity, state: i.state as PoamState } : undefined;
    },
    createPoamItem: async (input: Parameters<typeof policiesPoamRepo.createPoamItem>[0]) => {
      const i = await policiesPoamRepo.createPoamItem(scoped(input));
      return { ...i, severity: i.severity as PoamSeverity, state: i.state as PoamState };
    },
    updatePoamItem: async (input: Parameters<typeof policiesPoamRepo.updatePoamItem>[0]) => {
      const i = await policiesPoamRepo.updatePoamItem(scoped(input));
      return i ? { ...i, severity: i.severity as PoamSeverity, state: i.state as PoamState } : undefined;
    },
  };
  // Per-tenant remediation inputs (T-0983). The store names the check `check`, as
  // the remediation routes do; the db row calls it checkId.
  // Per-tenant remediation allowlist (T-0987): opt-in, so a tenant starts with nothing allowed.
  const remediationAllowlistRepo = new SqliteRemediationAllowlistRepository(db, schemaVersion);
  const toAllowed = (row: { checkId: string; addedBy: string; addedAt: string }) => ({
    check: row.checkId,
    addedBy: row.addedBy,
    addedAt: row.addedAt,
  });
  const remediationAllowlist: RemediationAllowlistStore = {
    listAllowed: async (tenantId) => (await remediationAllowlistRepo.listAllowed(tenantId)).map(toAllowed),
    replaceAllowed: async (tenantId, checks, actor) =>
      (await remediationAllowlistRepo.replaceAllowed(tenantId, checks, actor)).map(toAllowed),
  };
  const remediationInputRepo = new SqliteRemediationInputRepository(db, schemaVersion);
  const remediationInputs: RemediationInputStore = {
    listInputs: async (tenantId) =>
      (await remediationInputRepo.listInputs(tenantId)).map((row) => ({
        check: row.checkId,
        name: row.name,
        value: row.value,
        updatedBy: row.updatedBy,
        updatedAt: row.updatedAt,
      })),
    setInput: async (tenantId, input, actor) => {
      const row = await remediationInputRepo.upsertInput({
        tenantId,
        checkId: input.check,
        name: input.name,
        value: typeof input.value === "object" ? [...input.value] : input.value,
        updatedBy: actor,
      });
      return { check: row.checkId, name: row.name, value: row.value, updatedBy: row.updatedBy, updatedAt: row.updatedAt };
    },
    clearInput: (tenantId, check, name, actor) => remediationInputRepo.deleteInput(tenantId, check, name, actor),
  };
  const standardsRepo = new SqliteStandardsRepository(db, schemaVersion, DEFAULT_STANDARDS_REGISTRY_PATH);
  const driftRepo = new SqliteDriftRepository(db, schemaVersion, DEFAULT_STANDARDS_REGISTRY_PATH);
  const baselinesRepo = new SqliteBaselinesRepository(db, schemaVersion);
  const secureScoreRepo = new SqliteSecureScoreRepository(db, schemaVersion);
  const reportRuns = createReportRunReader(repo, config.artifactPath, {
    secureScore: secureScoreRepo,
  });
  const standardsOverlay = loadLicensingOverlaySync().checks;
  const contactsResources = createContactsResourcesAdapters(run, credentialRows);
  const backupsStore = createBackupsStore(db, repo);
  const backupsArtifacts = createBackupsArtifactTier(config.artifactPath);
  const backupInstanceVersion = options.version ?? "1.0.0";
  const authorizeContactsWrite = (callerArg: unknown, permission: string): void => {
    if (
      !canAccess(callerArg as RequestCaller, permission) &&
      !canAccess(callerArg as RequestCaller, CONTACTS_REMEDIATION_APPLY_PERMISSION)
    ) {
      throw forbidden(permission);
    }
  };
  const authorizeResourcesRead = (callerArg: unknown, permission: string): void => {
    if (
      !canAccess(callerArg as RequestCaller, permission) &&
      !canAccess(callerArg as RequestCaller, RESOURCES_CONTACT_READ_PERMISSION)
    ) {
      throw forbidden(permission);
    }
  };
  const authorizeResourcesWrite = (callerArg: unknown, permission: string): void => {
    if (
      !canAccess(callerArg as RequestCaller, permission) &&
      !canAccess(callerArg as RequestCaller, CONTACTS_REMEDIATION_APPLY_PERMISSION)
    ) {
      throw forbidden(permission);
    }
  };
  const spamQuarantine = createSpamQuarantineAdapters(run, credentialRows);
  const filterTemplateRepo = new SqliteFilterTemplateRepository(db, schemaVersion);
  const quarantineActionRepo = new SqliteQuarantineActionRepository(db, schemaVersion);
  const authorizeQuarantineWrite = (callerArg: unknown, permission: string): void => {
    if (
      !canAccess(callerArg as RequestCaller, permission) &&
      !canAccess(callerArg as RequestCaller, QUARANTINE_REMEDIATION_APPLY_PERMISSION)
    ) {
      throw forbidden(permission);
    }
  };

  // EPIC-007 scheduled custom scripts (T-0876): the script repository and sandbox are shared
  // by the script routes and the custom-script job runner.
  const customScripts = new SqliteCustomScriptRepository(db, schemaVersion);
  const scriptSandbox = createScriptSandbox({ run });
  const recordScriptAudit = (event: Parameters<NonNullable<ScriptAuditPort["record"]>>[0]) =>
    recordAudit({
      action: event.action,
      tenantId: event.tenantId ?? null,
      actorUserId: event.actorUserId,
      targetType: "script",
      targetId: event.resourceId,
      correlationId: event.correlationId,
    });

  // EPIC-031 Secure Score (T-0861). The current read, peers, trend, and fleet routes
  // run the Get-SecureScore worker (or the snapshot repository); the daily snapshot
  // timer records one trend point per tenant and prunes the retention window.
  // Improvement actions resolve through the shipped registry mapping (T-0603).
  const secureScore = createSecureScoreProviders(run, credentialRows);
  const secureScoreMapping = {
    resolve: (action: ProviderSecureScoreAction) =>
      resolveFixTarget({ actionId: action.id, name: action.title }),
    persist: async (target: Parameters<typeof persistResolvedMapping>[1], ctx: RequestContext) => {
      await persistResolvedMapping(secureScoreRepo, target, { by: actorOf(ctx), source: "request" });
    },
  };

  // EPIC-032 Audit Logs & Webhooks (T-0862). Searches, coverage, and directory
  // audits run their Graph/Purview workers; saved searches, coverage cache, and
  // exclusion windows persist through the audit repository (migration 0040).
  // Webhook lifecycle calls manage-webhooks.ps1 and mirrors each result into the
  // repository so delete/update survive (migration 0129).
  const auditRepo = new SqliteAuditRepository(db, schemaVersion);
  const audit = createAuditProviders(run, credentialRows, { webhookStore: auditRepo });
  const webhookNotificationUrl = `${config.workerBaseUrl}/v1/webhooks/notify`;
  // The notification receiver is unauthenticated by design (SPEC §4.3): Graph
  // cannot carry a portal session, so the per-subscription clientState is the
  // credential. Only its SHA-256 hash is stored (migration 0131); the route
  // hashes each callback and rejects a mismatch with 401. The app therefore
  // mounts it without resolveCaller/authorize — the explicit seam the route
  // module documents.
  const webhookNotifyStore: WebhookNotifyStore = {
    async getSubscription(subscriptionId: string) {
      const subscription = await auditRepo.getWebhookSubscriptionById(subscriptionId);
      if (
        subscription === undefined ||
        subscription.clientStateHash === null ||
        subscription.clientStateHash.length === 0
      ) {
        return undefined;
      }
      return {
        tenantId: subscription.tenantId,
        clientStateHash: subscription.clientStateHash,
        resource: subscription.resource,
      };
    },
    async recordNotification(reference) {
      await recordAudit({
        action: "webhook.notification.received",
        tenantId: reference.tenantId,
        targetType: "webhook_subscription",
        targetId: reference.subscriptionId,
        after: {
          resource: reference.resource,
          changeType: reference.changeType,
          receivedAt: reference.receivedAt,
        },
      });
    },
  };
  // Content bundles are deferred (SPEC §11.2) and alert/cache fan-out is the
  // EPIC-029 seam, so acceptance is recorded and dispatch stays a no-op here.
  const webhookNotifyDispatch: WebhookNotifyDispatcher = {
    async dispatch() {
      return undefined;
    },
  };

  // EPIC-033 Licensing (T-0863). Consumption, optimization, gates, and per-user
  // changes run their Graph workers; pricing and the append-only LicenseChange
  // rows persist through the licensing repository (migration 0056).
  const licensingRepo = new SqliteLicensingRepository(db, schemaVersion);
  const licensing = createLicensingProviders(run, credentialRows, {
    listLicensePricing: (tenantId: string) => licensingRepo.listLicensePricing(tenantId),
  });

  // EPIC-034 Domains & DNS (T-0864). Inventory and domain writes run their Graph
  // workers; the DNS analyser resolves publicly and needs no tenant credential.
  // DomainCheck history and the recommendations cache live over migration 0057,
  // and the domain-analysis schedule is an ordinary EPIC-007 schedule row.
  const domainsRepo = new SqliteDomainRepository(db, schemaVersion);
  const domains = createDomainsProviders(run, credentialRows, { checks: domainsRepo });
  const domainChecks = new DnsResultCache<DomainCheck>();
  // The route factory keeps one store per route set so an Idempotency-Key replay
  // returns the prior outcome; writes persist through their worker, not the store.
  const domainActionIdempotency = createMemoryDomainActionIdempotencyStore();

  // EPIC-037 Settings, Branding & Preferences (T-0867). The route factories were
  // never mounted and no adapter bridged the db repositories, so every §6
  // endpoint 404'd. Settings apply as one atomic audited batch; branding,
  // feature flags, and preferences persist through the same connection.
  const settingsStores = createSettingsStores(repo);

  // EPIC-039 Template Library & Catalog (T-0869). The route factories live under
  // templates/ and were never mounted; nothing bound the SQLite template
  // repository. Library, repo, clone, and package work persist through it, and
  // save-to-GitHub rides the EPIC-041 GitHub adapter (failing closed until the
  // integration row is enabled).
  const templateRepo = new SqliteTemplateRepository(db, schemaVersion);
  const integrationRepo = new SqliteIntegrationRepository(db, schemaVersion);
  const templates = createTemplateServices({
    repository: templateRepo,
    integrations: integrationRepo,
    github: createGithubAdapter({
      readSecret: (ref) => credentialSecrets.readSecret(ref),
      recordAudit: (event) => {
        routeAudit(event);
        return Promise.resolve();
      },
    }),
    audit: async (event) => {
      routeAudit(event);
    },
  });

  // EPIC-040 Graph Explorer & Admin Tools (T-0870). Presets and consent
  // decisions persist through SQLite; the Graph Explorer runs the new
  // invoke-graph-request worker with the tenant credential. Tenant lookup
  // resolves portal tenants locally and public domains through OpenID
  // configuration; breach lookup has no provider yet (EPIC-041) so it fails
  // closed; the domain check reuses the EPIC-034 DNS analyser.
  const graphPresets = new SqliteGraphPresetRepository(db, schemaVersion);
  const consentDecisions = new SqliteConsentDecisionRepository(db, schemaVersion);
  const graphExplorer = createGraphExplorerWorkerExecutor(run, credentialRows);
  const tenantLookup = createTenantLookupService({
    graph: createTenantLookupGraphClient({ store: tenantStore }),
    store: tenantStore,
  });
  const appApproval = createAppApprovalService({
    writePort: createConsentWritePort(),
    auditPort: { record: (event) => routeAudit(event) },
    decisions: consentDecisions,
  });
  const breachLookup = createBreachLookupService({
    auditPort: { record: (event) => routeAudit(event) },
  });
  const domainCheck = {
    async checkDomain(domain: string): Promise<Record<string, unknown>> {
      // The DNS analyser needs no tenant credential; its job envelope still
      // requires a non-empty tenant id, so use a portal-local marker.
      const result = await domains.dns.analyse("portal", domain);
      return { ...result };
    },
  };

  const workerRunners: Partial<Record<JobType, RunWorkerFn>> = {
    assessment: createSupervisorRunner({
      workerScriptPath: path.join(config.workersDir, RUN_WORKER),
      storageRoot: config.artifactPath,
      onProgress: publish,
    }),
    standards: createSupervisorRunner({
      workerScriptPath: path.join(config.workersDir, STANDARDS_WORKER),
      storageRoot: config.artifactPath,
      onProgress: publish,
      buildArgs: buildJobFileArgs,
    }),
    drift: createSupervisorRunner({
      workerScriptPath: path.join(config.workersDir, DRIFT_WORKER),
      storageRoot: config.artifactPath,
      onProgress: publish,
      buildArgs: buildJobFileArgs,
    }),
    baseline: createBaselineEvaluationRunner({
      workersDir: config.workersDir,
      storageRoot: config.artifactPath,
      baselines: baselinesRepo,
      tenants: tenantStore,
      findings: repo,
      latestRunId: reportRuns.latestRunId,
    }),
    remediation: createRemediationWorkerRunner({
      workersDir: config.workersDir,
      storageRoot: config.artifactPath,
    }),
    report: createReportWorkerRunner({
      workersDir: config.workersDir,
      storageRoot: config.artifactPath,
    }),
    "custom-script": createCustomScriptRunner({
      schedules: scheduleRepo,
      storageRoot: config.artifactPath,
      handlers: {
        [CUSTOM_SCRIPT_COMMAND]: createCustomScriptCommand({
          scripts: customScripts,
          sandbox: scriptSandbox,
          tenants: tenantStore,
          storageRoot: config.artifactPath,
          audit: { record: recordScriptAudit },
        }),
        [VACATION_SCHEDULE_COMMAND]: createVacationScheduleCommand({
          store: mailboxes.vacationStore,
          apply: mailboxes.vacationApply,
          scheduler: vacationScheduler,
          audit: { record: (event) => routeAudit(event) },
        }),
      },
    }),
    // EPIC-007 system timers that are not a tenant run (T-0902/T-0903): the tick
    // copies the timer's command into the job payload and this runner dispatches it.
    maintenance: createMaintenanceRunner({
      handlers: {
        [WEBHOOK_RENEWAL_COMMAND]: createWebhookRenewalCommand({
          tenants: tenantStore,
          manage: tenantWorker,
          onFailure: (failure) =>
            recordAudit({
              action: `webhook.${failure.action}_failed`,
              tenantId: failure.tenantId,
              targetType: "webhookSubscription",
              targetId: failure.subscriptionId,
              result: "failure",
              error: failure.reason,
              timestamp: new Date().toISOString(),
            }),
        }),
        [PORTAL_CLEANUP_COMMAND]: createCleanupCommand({
          retention: {
            artifactDays: config.cleanupArtifactRetentionDays,
            jobDays: config.cleanupJobRetentionDays,
            softDeleteDays: config.cleanupSoftDeleteRetentionDays,
          },
          ports: createCleanupPorts(db, config.artifactPath),
          storageRoot: config.artifactPath,
        }),
        [SECURE_SCORE_SNAPSHOT_COMMAND]: createSecureScoreSnapshotCommand({
          tenants: tenantStore,
          provider: secureScore.secureScore,
          store: secureScoreRepo,
          retentionDays: SECURE_SCORE_SNAPSHOT_RETENTION_DAYS,
        }),
        [CREDENTIAL_EXPIRY_COMMAND]: createCredentialExpiryCommand({
          tenants: repo,
          credentials: repo,
          alerting: alertingRepo,
        }),
        [EVIDENCE_FRESHNESS_COMMAND]: createEvidenceFreshnessCommand({
          tenants: repo,
          evidence: evidenceStoreAdapter,
          alerting: alertingRepo,
        }),
        [POLICY_REVIEW_COMMAND]: createPolicyReviewCommand({
          tenants: repo,
          policies: policiesPoamStoreAdapter,
          alerting: alertingRepo,
        }),
        [BACKUP_MAINTENANCE_COMMAND]: createBackupMaintenanceCommand({
          store: backupsStore,
          artifacts: backupsArtifacts,
          audit: recordAudit,
        }),
      },
    }),
  };
  const runJobs = new JobQueue({
    persistence: createJobPersistence(repo),
    poolSize: config.workerPoolSize,
    runWorker: withEvidenceCapture(
      withReportCompletion(
        withRemediationPlanIngestion(
          withRemediationApplyIngestion(
            withRemediationVerifyIngestion(
              withDriftIngestion(
                withStandardsIngestion(
                  withFindingsIngestion(
                    options.runWorker ?? createJobDispatcher(workerRunners),
                    { repo, storageRoot: config.artifactPath },
                  ),
                  { standards: standardsRepo, storageRoot: config.artifactPath },
                ),
                { drift: driftRepo, storageRoot: config.artifactPath },
              ),
              { remediation: remediationRepo, storageRoot: config.artifactPath },
            ),
            { remediation: remediationRepo, storageRoot: config.artifactPath, inputs: remediationInputs },
          ),
          { remediation: remediationRepo, storageRoot: config.artifactPath },
        ),
        { store: generatedReports },
      ),
      {
        listRunFindings: (tenantId, runId) => createCisRunSource(repo).listFindings(tenantId, runId),
        catalogs: () => loadAllFrameworkCatalogs(),
        store: evidenceStoreAdapter,
        blobs: evidenceBlobs,
      },
    ),
    onProgress: publish,
  });
  const runQueue = createRunQueue({
    queue: runJobs,
    storageRoot: config.artifactPath,
    tenants: tenantStore,
    credentials: credentialRows,
    repo,
  });
  const reportRenderQueue = createRenderQueue({
    store: generatedReports,
    jobs: runJobs,
    storageRoot: config.artifactPath,
  });
  // EPIC-007 scheduled runs (T-0840): only job types with a runner on the dispatcher can be
  // saved or run. Assessment jobs enqueue through the job queue with a run record and a
  // context.json; the tick starts and stops with the app and records outcomes.
  const runnableJobTypes = new Set<JobType>(Object.keys(workerRunners) as JobType[]);
  const scheduleQueue = createScheduleRunQueue({
    jobs: runJobs,
    repo,
    storageRoot: config.artifactPath,
    tenants: tenantStore,
    credentials: credentialRows,
    runnableTypes: runnableJobTypes,
  });
  const scheduleStore = createRunnerValidatingScheduleStore(scheduleRepo, runnableJobTypes, customScripts);
  const scheduleJobState = createScheduleJobStateStore(db);
  // Code-deployed system timers have no Schedule row; their nextRunAt lives here so
  // each runs on its cron instead of on every tick (T-0902/T-0903).
  const systemTimerState = createSystemTimerStateStore(db);
  const scheduler = createScheduler({
    queue: scheduleQueue,
    schedules: createTickScheduleStore(scheduleRepo, systemTimerState),
    isRunning: (scheduleId) => scheduleJobState.isRunning(scheduleId),
    lastFinishedJob: (scheduleId) => scheduleJobState.lastFinishedJob(scheduleId),
    systemTimerState: (name) => systemTimerState.get(name),
    // The registry is code-deployed; EPIC-031 and EPIC-035 add their daily maintenance timers here.
    systemTimers: [...SYSTEM_TIMERS, SECURE_SCORE_SNAPSHOT_TIMER, BACKUP_MAINTENANCE_TIMER],
    ...(options.schedulerIntervalMs !== undefined ? { intervalMs: options.schedulerIntervalMs } : {}),
  });
  scheduler.start();
  const driftTriage = createDriftTriageStore(driftRepo);

  // EPIC-030 Purview DLP, labels/SITs, retention, Safe Links, and compliance
  // templates (T-0860). Reads run the workers through the Purview adapter; writes
  // enqueue EPIC-006 gated remediation apply jobs on the run queue and record the
  // append-only CompliancePolicyChange rows plus audit events.
  const purview = createPurviewProviders(run, credentialRows);
  const purviewCompliance = new SqlitePurviewComplianceRepository(db, schemaVersion);

  // EPIC-019 Defender & Vulnerabilities (T-0849). Reads run the Defender/TVM/MDE
  // workers for the tenant; CVE exceptions and deployment templates are portal-local
  // records, the latter over migration 0022 rather than an in-memory store.
  const defender = createDefenderProviders(run, credentialRows);
  const defenderTemplates = new SqliteDefenderDeploymentTemplateRepository(db);
  const cveExceptions = new CveExceptionRepository(db);
  const authorizeDefender = (caller: unknown, permission: string): void => {
    if (!canAccess(caller as RequestCaller, permission)) throw forbidden(permission);
  };
  const authorizeDefenderDeploy = (caller: unknown, permission: string): void => {
    if (
      !canAccess(caller as RequestCaller, permission) &&
      !canAccess(caller as RequestCaller, DEFENDER_DEPLOY_FALLBACK_PERMISSION)
    ) {
      throw forbidden(permission);
    }
  };

  // EPIC-021 Transport & Connectors (T-0851). Reads and writes run their EXO
  // workers through the connector adapter; transport-rule and connector templates
  // persist through migrations 0027/0028 rather than an in-memory store.
  const transport = createTransportProviders(run, credentialRows);
  const transportRuleTemplates = new SqliteTransportRuleTemplateRepository(db, schemaVersion);
  const connectorTemplates = new SqliteConnectorTemplateRepository(db, schemaVersion);
  const authorizeTransport = (caller: unknown, permission: string): void => {
    if (!canAccess(caller as RequestCaller, permission)) throw forbidden(permission);
  };
  const authorizeTransportWrite = (caller: unknown, permission: string): void => {
    if (
      !canAccess(caller as RequestCaller, permission) &&
      !canAccess(caller as RequestCaller, TRANSPORT_REMEDIATION_APPLY_PERMISSION)
    ) {
      throw forbidden(permission);
    }
  };

  // EPIC-024 Email Tools (T-0854). Trace, historical search, message detail, and
  // encryption reads run their EXO workers; restores persist their RestoreJob
  // through the shared repository (migration 0032). Message data is never stored.
  const emailTools = createEmailToolsProviders(run, credentialRows, repo);
  // Trace reads accept the mail-tools read permission or the elevated search one,
  // matching the route module's own fallback.
  const authorizeMessageTrace = (caller: unknown, permission: string): void => {
    if (
      !canAccess(caller as RequestCaller, permission) &&
      !canAccess(caller as RequestCaller, "Exchange.MailSearch.Execute")
    ) {
      throw forbidden(permission);
    }
  };
  // An OME template change may be authorized by the mail-tools write permission or
  // by Remediation.Apply, as the route's own no-authorizer path allows.
  const authorizeEncryptionWrite = (caller: unknown, permission: string): void => {
    if (
      !canAccess(caller as RequestCaller, permission) &&
      !canAccess(caller as RequestCaller, ENCRYPTION_APPLY_PERMISSION)
    ) {
      throw forbidden(permission);
    }
  };

  // EPIC-026 Teams & Voice (T-0856). Reads run the Graph workers live; lifecycle,
  // LIS, and voice writes run their gated workers directly (the routes record the
  // TeamOperation and audit event), and the create/LIS routes' queue seams map
  // their envelopes onto new-team.ps1 / invoke-lis-location.ps1.
  const teams = createTeamsProviders(run, credentialRows);

  // EPIC-027 Sharing & Permissions (T-0857). Sharing reports read Graph live; bulk
  // link removal runs the Remove-SharingLinks worker per link and persists its
  // LinkRemovalJob through the shared repository (migration 0035).
  const sharing = createSharingProviders(run, credentialRows);



  // EPIC-038 RBAC & API clients (T-0868): portal users, custom roles, and API
  // clients persist through the shared SQLite connection rather than a test-only
  // in-memory store.
  const rbacRepo = new SqliteRbacRepository(db, schemaVersion);
  const portalUserStore = createPortalUserStore(rbacRepo);
  const rbacRolesStore = createRolesStore(rbacRepo);
  const apiClientStore = createApiClientStore(rbacRepo);

  // These routes read the raw body themselves; the server has already parsed it.
  const readBody = async (ctx: RequestContext) => (ctx.body === undefined ? "" : JSON.stringify(ctx.body));
  // EPIC-036 test-pack runs reuse the already-wired create-run route (T-0043), so
  // the pack service never duplicates check logic; EPIC-003 supersedes the
  // EPIC-001 runs module on every path.
  const runsCreateRoute = createRunsCreateRoute({
    store: runStore,
    queue: runQueue,
    groupResolver: createRunGroupResolver(createTenantGroupStore(repo)),
    readBody,
    ...caller,
  });

  const routes: Route[] = [
    ...createHealthRoutes({
      ...(options.version !== undefined ? { version: options.version } : {}),
      storage: {
        checkReachability: () => {
          try {
            db.prepare("SELECT 1").get();
            return true;
          } catch {
            return false;
          }
        },
      },
    }),
    ...createBaselinesCatalogRoutes({ resolveCaller, authorize: authorizeCaller }),
    ...createCaTemplateRoutes(caTemplates, { authorize: authorizeContext }),
    ...createIntuneTemplateRoutes(intuneTemplates, { authorize: authorizeContext }),
    ...createGroupTemplatesRoutes({
      repository: groupTemplates,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    // EPIC-001/003 runs (T-0821). runs.ts, the EPIC-001 version of these routes, is
    // superseded by the EPIC-003 modules on every path and is not mounted.
    createRunsListRoute({ store: runStore, ...caller }),
    runsCreateRoute,
    ...createRunsDetailRoutes({ store: runStore, ...caller }),
    ...createRunsActionsRoutes({ store: runStore, queue: runQueue, eventHub: hub, readBody, ...caller }),
    ...createRunsArtifactsRoutes({ store: runStore, artifactRoot: config.artifactPath, ...caller }),
    createRunsEventsRoute({ hub, store: runStore, ...caller }),

    // EPIC-003 run starting points (T-0922). Built-in templates are served locked and
    // saved templates persist through SQLite; no path overlaps /v1/runs.
    ...createRunTemplateRoutes({ store: runTemplates, ...caller }),

    // EPIC-004 dashboards (T-0823). The layout routes come first: /v1/dashboard/:tenantId
    // would otherwise capture /v1/dashboard/layout.
    ...createDashboardLayoutRoutes({
      store: new SqliteDashboardLayoutRepository(db, schemaVersion),
      resolveCaller: (ctx) => {
        const userId = resolveCaller(ctx)?.userId;
        return userId ? { userId } : undefined;
      },
    }),
    ...createDashboardRoutes({
      // The repository returns the route's payload; its widgets are typed as interfaces
      // where the route declares plain records, which TypeScript will not relate.
      store: new SqliteDashboardRepository(db, schemaVersion, {
        artifactRoot: config.artifactPath,
      }) as unknown as DashboardRoutesStore,
      hasPermission: (c, permission) => canAccess(c as RequestCaller, permission),
      ...caller,
    }),

    // EPIC-005 reports (T-0823, T-0835). Generation composes the HTML, enqueues a render
    // job, and moves the report to succeeded with its PDF when the job settles.
    ...(createReportTemplateRoutes({
      store: new SqliteReportTemplateRepository(db, schemaVersion),
      contract: { parse: (input) => parseReportTemplate(input) },
      render: createTemplateRender({ store: generatedReports, render: reportRenderQueue }),
      authorize: { requirePermission: (ctx, permission) => authorizeCaller(ctx.caller, permission) },
      resolveActor: (ctx) => (ctx.caller ? actorOf(ctx) : null),
      tenantAccess: callerCanAccessTenant,
    }) as Route[]),
    ...(createReportsRoutes({
      store: generatedReports,
      queue: reportRenderQueue,
      runs: reportRuns,
      audit: {
        record: (event) =>
          recordAudit({
            action: event.action,
            tenantId: event.tenantId,
            actorUserId: event.actorUserId,
            targetType: "report",
            targetId: event.resourceId,
            correlationId: event.correlationId,
          }),
      },
      authorizer: reportsAuthorizer,
      artifactRoot: config.artifactPath,
    }) as Route[]),

    // Caller identity and the permission preflight the UI's PermissionGate reads. Without
    // them every gated control stays hidden (it fails closed).
    ...createMeRoutes({ resolveCaller }),
    ...createAccessRoutes({ resolveCaller, recordAccess: recordAudit }),

    // EPIC-038 RBAC, portal users, and API clients (T-0868). The SPEC §6 surface was
    // implemented but never mounted; the stores bind to the SQLite rbac repository.
    ...createPortalUsersRoute({
      store: portalUserStore,
      resolveCaller,
      authorize: authorizeCaller,
      recordAudit: routeAudit,
    }),
    ...createRolesRoutes({
      store: rbacRolesStore,
      permissionRegistry: PermissionRegistry,
      resolveCaller,
      authorize: authorizeCaller,
      recordAudit: routeAudit,
    }),
    ...createApiClientRoutes(apiClientStore).map((route) => {
      const permission = permissionForEndpoint(route);
      if (permission === undefined) {
        throw new Error(`no permission is registered for ${route.method} ${route.path}`);
      }
      return guardRoute(route, permission);
    }),
    // GET /openapi.json and /v1/openapi.json serve the generated OpenAPI 3.1 document
    // (SPEC §3.5/§6); the server keeps serving /v1/openapi.yaml.
    ...createOpenApiRoutes(),

    // EPIC-006 remediation and EPIC-007 schedules and scripts (T-0824). Plans, schedules,
    // and scripts persist. Scheduled assessment jobs run through the job queue (T-0840).
    // Custom scripts run in the T-0126 sandbox through run-custom-script.ps1 (T-0837).
    ...createRemediationRoutes({
      store: createRemediationStore(remediationRepo),
      queue: createRemediationQueue({ jobs: runJobs, repo, credentials: credentialRows, storageRoot: config.artifactPath }),
      latestRunId: (tenantId) => reportRuns.latestRunId(tenantId),
      idempotency: createJobBackedRemediationIdempotencyStore(db),
      inputs: remediationInputs,
      allowlist: remediationAllowlist,
      catalog: loadRemediationContextCatalog(),
      ...caller,
    }),
    // Per-tenant remediation allowlist (T-0987): which fixes may be applied to which tenant.
    ...createRemediationAllowlistRoutes({
      allowlist: remediationAllowlist,
      tenantExists: async (tenantId) => {
        const tenant = await tenantStore.getTenant(tenantId);
        return tenant !== undefined && tenant.deletedAt === null;
      },
      ...caller,
    }),
    // Per-tenant remediation inputs (T-0983): values a remediation needs from the
    // tenant, stored once and sent with every apply that takes them.
    ...createRemediationInputRoutes({
      inputs: remediationInputs,
      plans: createRemediationStore(remediationRepo),
      catalog: loadRemediationContextCatalog(),
      tenantExists: async (tenantId) => {
        const tenant = await tenantStore.getTenant(tenantId);
        return tenant !== undefined && tenant.deletedAt === null;
      },
      ...caller,
    }),
    ...createScheduleRoutes({
      store: scheduleStore,
      history: createScheduleHistoryStore(db),
      queue: scheduleQueue,
      ...caller,
    }),
    // CMMC Level 2 SSP questionnaire and generated SSP (Word / HTML). Automated
    // evidence is merged newest-per-check across the tenant's finished runs; answers persist per tenant.
    ...createSspRoutes({
      store: {
        getProfile: (tenantId) => sspRepo.getProfile(scopeKey(tenantId)),
        upsertProfile: (profile) => sspRepo.upsertProfile(scoped(profile)),
        listPracticeResponses: async (tenantId) =>
          (await sspRepo.listPracticeResponses(scopeKey(tenantId))).map((row) => ({
            ...row,
            implementationStatus: row.implementationStatus as SspImplementationStatus,
            responsibility: row.responsibility as SspResponsibility,
          })),
        upsertPracticeResponse: async (response) => {
          const row = await sspRepo.upsertPracticeResponse(scoped({ ...response, evidence: [...response.evidence] }));
          return {
            ...row,
            implementationStatus: row.implementationStatus as SspImplementationStatus,
            responsibility: row.responsibility as SspResponsibility,
          };
        },
        deletePracticeResponse: (tenantId, practiceId, actor) =>
          sspRepo.deletePracticeResponse(scopeKey(tenantId), practiceId, actor),
        listObjectiveResponses: async (tenantId, practiceId) =>
          (await sspRepo.listObjectiveResponses(scopeKey(tenantId), practiceId)).map((row) => ({
            ...row,
            status: row.status as SspObjectiveStatus,
          })),
        upsertObjectiveResponse: async (response) => {
          const row = await sspRepo.upsertObjectiveResponse(scoped({ ...response, evidence: [...response.evidence] }));
          return {
            ...row,
            status: row.status as SspObjectiveStatus,
          };
        },
        deleteObjectiveResponse: (tenantId, objectiveId, actor) =>
          sspRepo.deleteObjectiveResponse(scopeKey(tenantId), objectiveId, actor),
      },
      // SSP rolls up the CMMC catalog framework; the Client Hub saves its tenant scope
      // under the same catalog ID (T-0998 / MOCK-12).
      findings: {
        latestRunId: async (tenantId, caller) => {
          const targets = resolveClientM365TenantIds(tenantId, SSP_FRAMEWORK_ID, caller);
          if (targets.length === 0) return null;
          if (targets.length === 1) return reportRuns.latestRunId(targets[0]!);
          const allRuns = await createClientAwareRunSource(SSP_FRAMEWORK_ID).listRuns(tenantId, caller);
          return allRuns[0]?.id ?? null;
        },
        listFindings: (tenantId, runId, caller) =>
          createClientAwareRunSource(SSP_FRAMEWORK_ID).listFindings(tenantId, runId, caller),
      },
      runs: createClientAwareRunSource(SSP_FRAMEWORK_ID),
      practiceChecks: () => loadPracticeCheckMap(),
      checkContext: (checkId) => {
        const info = loadRemediationContextCatalog().get(checkId)?.checkInfo;
        if (!info) return undefined;
        return {
          checkId: info.checkId,
          name: info.name,
          collector: info.collector,
          severity: info.severity,
          rationale: info.rationale,
          impact: info.impact,
          disruptionRisk: info.disruptionRisk,
          disruptionNote: info.disruptionNote,
          remediationSummary: info.remediationSummary,
        };
      },
      tenantName: resolveScopeDisplayName,
      canAccessScope: clientScopes.canAccess,
      ...caller,
    }),
    // CIS Microsoft 365 benchmark worksheet and report (T-0990). The assessment's
    // results are read from the tenant's runs; recorded decisions persist per tenant.
    ...createCisRoutes({
      store: createCisStore(cisRepo),
      runs: createCisRunSource(repo),
      catalog: () => loadCisCatalog(),
      checkContext: (checkId) => {
        const info = loadRemediationContextCatalog().get(checkId)?.checkInfo;
        if (!info) return undefined;
        return {
          checkId: info.checkId,
          name: info.name,
          collector: info.collector,
          severity: info.severity,
          rationale: info.rationale,
          impact: info.impact,
          disruptionRisk: info.disruptionRisk,
          disruptionNote: info.disruptionNote,
          remediationSummary: info.remediationSummary,
        };
      },
      tenantName: async (tenantId) => (await tenantStore.getTenant(tenantId))?.displayName ?? null,
      ...caller,
    }),
    // Per-client Environment Profile (MASTER_PLAN Phase 4A).
    ...createEnvironmentProfileRoutes({
      // One profile per client: the tenant page and the Client Hub edit the same record.
      store: {
        getProfile: (tenantId) => environmentProfileRepo.getProfile(scopeKey(tenantId)),
        upsertProfile: (input) => environmentProfileRepo.upsertProfile(scoped(input)),
      },
      canAccessScope: clientScopes.canAccess,
      ...caller,
    }),
    // Multi-surface compliance frameworks hub & worksheets (MASTER_PLAN Phase 4A/4B).
    ...createFrameworksRoutes({
      store: {
        listDecisions: async (tenantId, frameworkId) =>
          (await frameworkDecisionsRepo.listDecisions(scopeKey(tenantId), frameworkId)).map((row) => ({
            ...row,
            decision: row.decision as FrameworkControlDecision,
          })),
        upsertDecision: async (decision) => {
          const row = await frameworkDecisionsRepo.upsertDecision({
            ...scoped(decision),
            evidence: [...decision.evidence],
            metadata: { ...decision.metadata },
          });
          return { ...row, decision: row.decision as FrameworkControlDecision };
        },
        deleteDecision: (tenantId, frameworkId, controlId, actor) =>
          frameworkDecisionsRepo.deleteDecision(scopeKey(tenantId), frameworkId, controlId, actor),
      },
      enrolments: {
        listEnrolments: (tenantId) =>
          frameworkEnrolmentsRepo.listEnrolments(tenantId === undefined ? undefined : scopeKey(tenantId)),
        upsertEnrolment: (input) => frameworkEnrolmentsRepo.upsertEnrolment(scoped(input)),
        deleteEnrolment: (tenantId, frameworkId, actor) =>
          frameworkEnrolmentsRepo.deleteEnrolment(scopeKey(tenantId), frameworkId, actor),
      },
      listTenants: async () => {
        const clients = clientsRepo.listClients();
        const tenants = await tenantStore.listTenants();
        if (clients.length === 0) return tenants;
        const linkedTenantIds = new Set(clients.flatMap((c) => c.tenants.map((t) => t.tenantId)));
        const clientEntries = clients
          .filter((c) => c.status !== "archived")
          .map((c) => ({
            id: c.id,
            displayName: c.displayName,
            defaultDomain: c.tenants.find((t) => t.isPrimary)?.defaultDomain ?? c.tenants[0]?.defaultDomain ?? null,
            excluded: c.status === "paused",
            deletedAt: c.deletedAt,
          }));
        const unlinkedTenants = tenants.filter((t) => !linkedTenantIds.has(t.id));
        return [...clientEntries, ...unlinkedTenants];
      },
      resolveFrameworkTenantIds: (scopeId, frameworkId, scopedCaller) =>
        resolveClientM365TenantIds(scopeId, frameworkId, scopedCaller),
      scopeM365Tenants: (scopeId, scopedCaller, frameworkId) =>
        clientScopes.m365TenantOptions(scopeId, scopedCaller, frameworkId),
      canAccessScope: clientScopes.canAccess,
      getPolicyFindings: async (tenantId) =>
        publishedPolicyFindings(await policiesPoamStoreAdapter.listPolicies(tenantId)),
      getDeviceFindings: async (tenantId, frameworkId, scopedCaller) => {
        // Devices, agents and network exposures are still keyed by whichever ID enrolled
        // them (client or linked tenant), so read every key the scope covers.
        const deviceScopeIds = clientScopes.dataScopeIds(tenantId, scopedCaller);
        const devices: FleetDeviceView[] = deviceScopeIds.flatMap((sid) => fleetDevicesRepo.listDevices(sid)).map((row) => ({
          ...row,
          kind: row.kind as DeviceKind,
          platform: row.platform as DevicePlatform,
          sources: row.sources.map((s) => ({ ...s, source: s.source as DeviceSourceKind })),
          facts: row.facts.map((f) => ({
            ...f,
            factKind: f.factKind as DeviceFactRecord["factKind"],
            status: f.status as DeviceFactRecord["status"],
            source: f.source as DeviceSourceKind,
          })),
        }));
        const factFindings = buildDeviceFactFindings(devices);
        const exposures = deviceScopeIds.flatMap((sid) => networkPostureRepo.listExposureFindings(sid));
        const firmwareRefs = networkPostureRepo.listFirmwareReferences() as FirmwareReferenceRecord[];
        const netEval = evaluateNetworkPosture({
          tenantId,
          devices,
          firmwareReferences: firmwareRefs,
          exposures,
        });
        const netFindings = buildNetworkPostureFindings(netEval, exposures);
        // Preserve both on-device (agent/RMM) and Intune baseline findings for the same checkId so
        // buildFrameworkWorksheet() can evaluate dual-source endpoint corroboration (strictest-fails).
        const byCheckAndSource = new Map(factFindings.map((f) => [`${f.checkId}::${f.source}`, f]));
        const intuneScopeIds = resolveClientM365TenantIds(tenantId, frameworkId, scopedCaller);
        const intuneDriftRuns = intuneScopeIds.flatMap((tid) => intuneBaselinesRepo.listDriftRuns(tid));
        const intuneExceptions = intuneScopeIds.flatMap((tid) =>
          intuneBaselinesRepo.listExceptions(tid, {
            includeExpired: true,
            includeRevoked: false,
          }),
        );
        const intuneFindings = buildIntuneBaselineRollupFindings(intuneDriftRuns, intuneExceptions);
        for (const inf of intuneFindings) {
          const key = `${inf.checkId}::${inf.source}`;
          if (!byCheckAndSource.has(key)) byCheckAndSource.set(key, inf);
        }
        // Network posture evaluator supersedes raw fact findings for NET-*/HYP-* checks.
        for (const nf of netFindings) {
          for (const k of [...byCheckAndSource.keys()]) {
            if (k.startsWith(`${nf.checkId}::`)) byCheckAndSource.delete(k);
          }
          byCheckAndSource.set(`${nf.checkId}::${nf.source}`, nf);
        }
        return [...byCheckAndSource.values()];
      },
      runs: baseCisRuns,
      getEnvironmentProfile: async (tenantId) =>
        hydrateEnvironmentProfile(tenantId, await environmentProfileRepo.getProfile(scopeKey(tenantId))),
      catalogs: () => loadAllFrameworkCatalogs(),
      checkContext: (checkId) => {
        const info = loadRemediationContextCatalog().get(checkId)?.checkInfo;
        if (!info) return undefined;
        return {
          checkId: info.checkId,
          name: info.name,
          collector: info.collector,
          severity: info.severity,
          rationale: info.rationale,
          impact: info.impact,
          disruptionRisk: info.disruptionRisk,
          disruptionNote: info.disruptionNote,
          remediationSummary: info.remediationSummary,
        };
      },
      tenantName: resolveScopeDisplayName,
      ...caller,
    }),
    // Immutable Evidence Locker (MASTER_PLAN Phase 5, EPIC-043).
    ...createEvidenceRoutes({
      store: evidenceStoreAdapter,
      blobs: evidenceBlobs,
      runs: createClientAwareRunSource(),
      catalogs: () => loadAllFrameworkCatalogs(),
      tenantName: resolveScopeDisplayName,
      canAccessScope: clientScopes.canAccess,
      ...caller,
    }),
    // Policies & POA&M (MASTER_PLAN Phase 9, EPIC-046).
    ...createPoliciesPoamRoutes({
      store: policiesPoamStoreAdapter,
      templates: () => loadPolicyTemplates(),
      catalogs: () => loadAllFrameworkCatalogs(),
      getEnvironmentProfile: async (tenantId) =>
        hydrateEnvironmentProfile(tenantId, await environmentProfileRepo.getProfile(scopeKey(tenantId))),
      getTenantInfo: async (tenantId) => {
        const client = clientsRepo.getClient(scopeKey(tenantId));
        if (client) {
          const primaryLink = client.tenants.find((t) => t.isPrimary) ?? client.tenants[0];
          return {
            displayName: client.legalName ?? client.displayName,
            defaultDomain: primaryLink?.defaultDomain ?? null,
          };
        }
        const t = await tenantStore.getTenant(tenantId);
        return { displayName: t?.displayName ?? null, defaultDomain: t?.defaultDomain ?? null };
      },
      runs: createClientAwareRunSource(),
      decisions: {
        listDecisions: async (tenantId, frameworkId) =>
          (await frameworkDecisionsRepo.listDecisions(scopeKey(tenantId), frameworkId)).map((row) => ({
            ...row,
            decision: row.decision as FrameworkControlDecision,
          })),
        upsertDecision: async (decision) => {
          const row = await frameworkDecisionsRepo.upsertDecision({
            ...scoped(decision),
            evidence: [...decision.evidence],
            metadata: { ...decision.metadata },
          });
          return { ...row, decision: row.decision as FrameworkControlDecision };
        },
        deleteDecision: (tenantId, frameworkId, controlId, actor) =>
          frameworkDecisionsRepo.deleteDecision(scopeKey(tenantId), frameworkId, controlId, actor),
      },
      evidenceStore: evidenceStoreAdapter,
      evidenceBlobs,
      canAccessScope: clientScopes.canAccess,
      ...caller,
    }),
    // Unified Multi-Surface Fleet Devices, RMM/Network Connections & First-Party Agents (Phases 6/7/8).
    ...createFleetDevicesRoutes({
      repo: fleetDevicesRepo,
      credentialStore: credentialSecrets,
      evidenceStore: evidenceStoreAdapter,
      evidenceBlobs,
      ...caller,
    }),
    // Embedded MeshCentral & RustDesk Remote Control (ADR-0021 + 2026-12-11 operational defaults).
    ...createRemoteControlRoutes({
      repo: remoteControlRepo,
      devices: {
        getDeviceHostname: async (tenantId, deviceId) =>
          fleetDevicesRepo.listDevices(tenantId).find((d) => d.id === deviceId)?.hostname ?? null,
      },
      credentialStore: credentialSecrets,
      evidenceStore: evidenceStoreAdapter,
      evidenceBlobs,
      ...caller,
    }),
    // Phase 8 Network, Wireless & Hypervisor Posture (EPIC-047).
    ...createNetworkPostureRoutes({
      fleetRepo: fleetDevicesRepo,
      networkRepo: networkPostureRepo,
      evidenceStore: evidenceStoreAdapter,
      evidenceBlobs,
      catalogs: () => loadAllFrameworkCatalogs(),
      parseFirewallConfig: createFirewallConfigParser(run),
      ...caller,
    }),
    // Phase 6 Intune CIS & STIG Baseline Console (EPIC-044 + Phase 6B live Graph workers).
    ...createIntuneBaselinesRoutes({
      repo: intuneBaselinesRepo,
      liveProvider: createIntuneBaselinesProvider(run, credentialRows),
      evidenceStore: evidenceStoreAdapter,
      evidenceBlobs,
      ...caller,
    }),
    // Phase 11 Full Portal Self-Backup & Verification (SQLite DB + Evidence Locker blobs).
    ...createPortalSnapshotsRoutes({
      db,
      artifactRoot: config.artifactPath,
      instanceVersion: backupInstanceVersion,
      ...caller,
    }),
    ...createJobRoutes({
      queue: runJobs,
      tenantName: async (tenantId) => (await tenantStore.getTenant(tenantId))?.displayName ?? null,
      listPlanActionChecks: async (planId) => {
        const actions = await createRemediationStore(remediationRepo).listRemediationActions(planId);
        return new Map(actions.map((a) => [a.id, a.check]));
      },
      listPlanActionErrors: async (planId) => {
        const actions = await createRemediationStore(remediationRepo).listRemediationActions(planId);
        return new Map(actions.map((a) => [a.id, a.error ?? null]));
      },
      ...caller,
    }),
    ...createScriptRoutes({
      store: customScripts,
      sandbox: scriptSandbox,
      audit: { record: recordScriptAudit },
      ...caller,
    }),

    // EPIC-008 standards (T-0825, T-0877). Run-now enqueues a `standards` job (T-0841);
    // catalog resolves per-check tenant licences against licensing-overlay.json.
    ...createStandardsCatalogRoutes({
      catalog: createStandardsCatalogStore(standardsRepo),
      resolveTenantLicense: createTenantLicenseResolver(repo),
      overlay: standardsOverlay,
      ...caller,
    }),
    ...createStandardsTemplateRoutes({ store: createStandardsTemplateStore(standardsRepo), ...caller }),
    ...createStandardsRunRoutes({
      store: createStandardsRunStore(standardsRepo, scheduleRepo),
      queue: createStandardsRunQueue({
        jobs: runJobs,
        findings: repo,
        latestRunId: reportRuns.latestRunId,
        storageRoot: config.artifactPath,
      }),
      resolveVariables: createStandardsVariableResolver(createTenantVariableStore(repo)),
      audit: { record: routeAudit },
      ...caller,
    }),
    ...createStandardsAlignmentRoutes({ store: createStandardsAlignmentStore(standardsRepo), ...caller }),

    // EPIC-009 drift (T-0825). Refresh enqueues a `drift` job and a deny that
    // deletes queues the delete as a remediation apply job (T-0841; the apply
    // worker itself lands with T-0838).
    ...createDriftRoutes({
      store: createDriftStore(driftRepo),
      refresh: createDriftRefresh({
        jobs: runJobs,
        drift: driftRepo,
        findings: repo,
        latestRunId: reportRuns.latestRunId,
        storageRoot: config.artifactPath,
      }),
      ...caller,
    }),
    ...createDriftReportRoutes({ store: createDriftStore(driftRepo), ...caller }),
    ...createDriftTriageRoutes({ store: driftTriage, audit: { record: routeAudit }, ...caller }),
    ...createDriftDenyRoutes({
      store: driftTriage,
      remediation: createDriftDeletionPort({ jobs: runJobs }),
      audit: { record: routeAudit },
      ...caller,
    }),
    ...createDriftBulkRoutes({
      store: driftTriage,
      remediation: createDriftDeletionPort({ jobs: runJobs }),
      audit: { record: routeAudit },
      ...caller,
    }),

    // EPIC-010 baselines (T-0825). /baselines/fleet is mounted before the
    // /baselines/:baselineId routes so the id pattern cannot capture it.
    ...createBaselinesFleetRoutes({ store: createBaselinesFleetStore(baselinesRepo, driftRepo), ...caller }),
    ...createBaselinesRoutes({ store: createBaselinesStore(baselinesRepo), ...caller }),
    ...createBaselinesAdvanceRoutes({
      store: createBaselineAdvanceStore(baselinesRepo),
      history: createBaselineHistory(baselinesRepo),
      audit: { record: routeAudit },
      ...caller,
    }),
    ...createBaselinesAlignmentRoutes({ store: createBaselineAlignmentStore(baselinesRepo), ...caller }),
    ...createBaselinesMigrateRoutes({ store: createBaselinesMigrateStore(standardsRepo, baselinesRepo), ...caller }),

    // EPIC-002 tenants and onboarding (T-0822).
    ...createTenantRoutes({ store: tenantStore, ...caller }),
    // First-class MSP Clients (1 Client -> 0..N M365 Tenants, per-framework scoping).
    ...createClientsRoutes({ store: clientsRepo, ...caller }),
    ...createTenantGroupRoutes({ store: createTenantGroupStore(repo), ...caller }),
    ...createTenantVariableRoutes({ store: createTenantVariableStore(repo), ...caller }),
    ...createCredentialRoutes({
      records: credentialRows,
      secrets: credentialSecrets,
      ...caller,
    }),
    ...createGdapRoutes({
      enabled: config.gdapPartnerTenantId !== null,
      tenantStore,
      relationshipStore: createGdapRelationshipStore(repo),
      ...(config.gdapPartnerTenantId
        ? { runner: createGdapSyncRunner(run, credentialRows, config.gdapPartnerTenantId) }
        : {}),
      ...caller,
    }),
    ...createOnboardRoutes({ tenantStore, credentialStore: credentialRows, secrets: credentialSecrets, runner: createOnboardRunner(run), ...caller }),
    // Read-only preflight so the wizard reports missing worker modules before onboarding (T-0915).
    ...createOnboardingPreflightRoutes({
      runner: () => run<OnboardingPreflightReport>("onboarding-preflight.ps1", { tenantId: "system" }),
      ...caller,
    }),
    ...createTestConnectionRoutes({
      tenantStore,
      credentialStore: credentialRows,
      runner: createTestConnectionRunner(run),
      ...caller,
    }),
    // Power BI / Fabric access check (T-0978): read-only, and unlike the connection
    // test it leaves the tenant's status and error count alone.
    ...createPowerBiAccessRoutes({
      tenantStore,
      credentialStore: credentialRows,
      runner: createPowerBiAccessRunner(run),
      ...caller,
    }),

    // EPIC-016 Intune (T-0820). Order matters: the server takes the first match, and the
    // generic /intune/:kind policy routes would otherwise capture compare,
    // reusable-settings, and assignment-filters.
    createIntuneCompareRoute({
      provider: intune.compare,
      templates: intuneTemplates,
      baselinePackages: intuneBaselinesRepo,
      resolveCaller,
      authorize: authorizeContext,
    }),
    ...createReusableSettingsRoutes({
      repository: new SqliteReusableSettingTemplateRepository(db),
      provider: intune.reusableSettings,
      resolveCaller,
      authorize: authorizeContext,
      recordAudit,
    }),
    ...createAssignmentFilterRoutes({
      repository: new SqliteAssignmentFilterTemplateRepository(db),
      provider: intune.assignmentFilters,
      resolveCaller,
      authorize: authorizeContext,
      recordAudit,
    }),
    createIntuneTemplateDeployRoute({
      repository: intuneTemplates,
      provider: intune.deploy,
      resolveCaller,
      authorize: authorizeContext,
      recordAudit,
    }),
    ...createIntunePoliciesRoutes({ provider: intune.policies, ...caller }),
    ...createIntuneCrudRoutes({ provider: intune.crud, ...caller }),

    // EPIC-017 apps (T-0844). Fixed /apps/* paths come before /apps/:appId, which would
    // otherwise capture them.
    ...createAppPackageRoutes({ packages: appPackages, resolveCaller, authorize: allows, recordAudit }),
    ...createIntuneAppsQueueRoutes({
      repository: appDeployments,
      packages: appPackages,
      queue: appUploadQueue,
      resolveCaller,
      authorize: allows,
      recordAudit,
    }),
    ...createIntuneAppStatusRoutes({ provider: intuneApps.status, resolveCaller, authorize: allows }),
    ...createIntuneAppsRoutes({ provider: intuneApps.apps, ...caller }),
    createIntuneAppAssignRoute({ provider: intuneApps.assign, resolveCaller, authorize: allows, recordAudit }),
    ...createIntuneAppCrudRoutes({ provider: intuneApps.crud, resolveCaller, authorize: allows, recordAudit }),
    ...createApplicationTemplateRoutes({
      templates: new SqliteApplicationTemplateRepository(db, schemaVersion),
      deployments: appDeployments,
      packages: appPackages,
      queue: appUploadQueue,
      preflight: intuneApps.templatePreflight,
      variables: createTemplateVariableReader(createTenantVariableStore(repo)),
      resolveCaller,
      authorize: allows,
      recordAudit,
    }),
    // EPIC-017 Autopilot and enrollment (T-0844).
    ...createAutopilotRoutes({ provider: intuneApps.autopilot, templates: autopilotTemplates, resolveCaller, authorize: allows, recordAudit }),
    ...createAutopilotProfileWriteRoutes({
      provider: intuneApps.autopilotWrite,
      templates: autopilotTemplates,
      resolveCaller,
      authorize: allows,
      recordAudit,
    }),
    ...createEnrollmentProfileRoutes({
      provider: intuneApps.enrollment,
      templates: new SqliteEnrollmentProfileTemplateRepository(db, schemaVersion),
      resolveCaller,
      authorize: allows,
      recordAudit,
    }),

    // EPIC-011 users, offboarding, BEC, and user templates (T-0818).
    ...createTenantUsersRoute({
      provider: users.list,
      create: users.create,
      execute: users.execute,
      patch: users.patch,
      recordAudit: routeAudit,
      ...caller,
    }),
    ...createBecRoutes({
      provider: bec.check,
      remediate: bec.remediate,
      store: createBecFindingStore(new SqliteBecFindingRepository(db, schemaVersion)),
      recordAudit: routeAudit,
      ...caller,
    }),
    ...createOffboardingRoutes({
      store: createOffboardingStore(offboardingRepo),
      queue: offboarding,
      recordAudit: routeAudit,
      ...caller,
    }),
    ...createUserTemplateRoutes({
      store: createUserTemplateStore(new SqliteUserTemplateRepository(db, schemaVersion)),
      recordAudit: routeAudit,
      ...caller,
    }),

    // EPIC-012 MFA, authentication methods, and the registration campaign (T-0818).
    ...createMfaRoutes({
      report: mfa.report,
      reset: mfa.reset,
      tap: mfa.tap,
      tapRecords: createTapRecordStore(new SqliteTapRecordRepository(db)),
      actions: mfa.actions,
      recordAudit: routeAudit,
      ...caller,
    }),
    ...createAuthMethodsPolicyRoutes({
      provider: createAuthMethodsPolicyProvider(tenantWorker),
      recordAudit: routeAudit,
      ...caller,
    }),
    ...createRegistrationCampaignRoute({
      provider: createRegistrationCampaignProvider(tenantWorker),
      recordAudit: routeAudit,
      ...caller,
    }),

    // EPIC-013 roles, PIM, and JIT (T-0818).
    createRoleAssignmentsRoute({ provider: roles.roles, ...caller }),
    createPimAssignmentsRoute({ provider: roles.pim, ...caller }),
    ...createPimRequestsRoutes({
      repository: new SqliteRoleRequestsRepository(db, schemaVersion),
      submitProvider: roles.pimRequests,
      recordAudit: routeAudit,
      ...caller,
    }),
    ...createPimSettingsTemplatesRoutes({
      repository: new SqlitePimSettingsRepository(db, schemaVersion),
      liveSettingsProvider: roles.liveSettings,
      applyProvider: roles.applySettings,
      recordAudit: routeAudit,
      ...caller,
    }),
    ...createJitGrantsRoutes({ repository: jitRepo, executionProvider: roles.jit, recordAudit: routeAudit, ...caller }),
    ...createJitTemplatesRoutes({
      repository: new SqliteJitTemplatesRepository(db, schemaVersion),
      activeGrantsResolver: createActiveGrantsResolver(db, jitRepo),
      ...caller,
    }),

    // Shared Entra directory ID-to-name batch resolution (cached in DirectoryCache).
    ...createDirectoryResolveRoutes({ provider: directoryResolve, ...caller }),

    // EPIC-014 groups (T-0819). /groups/usage is mounted before the /groups/:groupId
    // routes so the id pattern cannot capture it.
    ...createGroupUsageRoutes({ provider: groups.usage, ...caller }),
    createGroupsListRoute({ provider: groups.list, ...caller }),
    createGroupMembershipRoute({ provider: groups.membership, ...caller }),
    ...createGroupCrudRoutes({ provider: groups.crud, ...caller }).map(audited),
    ...createGroupGalDeliveryRoutes({ provider: groups.gal, ...caller }).map(audited),
    ...createGroupMembersRoutes({ provider: groups.members, ...caller }).map(audited),
    audited(createGroupTemplatesDeployRoute({ repository: groupTemplates, provider: groups.templateDeploy, ...caller })),

    // EPIC-020 mailboxes (T-0850). Reads run their feature workers live from EXO; writes
    // run the mailbox, permission, rule, retention, and vacation workers through the
    // adapter. Write routes are wrapped with the audit sink, which records the worker's
    // auditEvent under the signed-in actor; retention and deleted-mailbox routes record
    // their own events through recordAudit.
    ...createMailboxRoutes({ provider: mailboxes.mailboxes, ...caller }),
    ...createMailboxWriteRoutes({ provider: mailboxes.mailboxWrite, ...caller }).map(audited),
    ...createMailboxSettingsRoutes({ provider: mailboxes.mailboxSettings, ...caller }).map(audited),
    ...createMailboxPermissionRoutes({ provider: mailboxes.mailboxPermissions, ...caller }).map(audited),
    createMailboxPermissionsReportRoute({ provider: mailboxes.mailboxPermissionsReport, ...caller }),
    createMailboxReportsRoute({ provider: mailboxes.mailboxReports, ...caller }),
    ...createMailboxRuleRoutes({ provider: mailboxes.mailboxRules, ...caller }).map(audited),
    ...createRetentionRoutes({ provider: mailboxes.retention, recordAudit: routeAudit, ...caller }),
    ...createVacationScheduleRoutes({
      store: mailboxes.vacationStore,
      apply: mailboxes.vacationApply,
      scheduler: vacationScheduler,
      ...caller,
    }).map(audited),
    ...createDeletedMailboxRoutes({ provider: mailboxes.deletedMailboxes, recordAudit: routeAudit, ...caller }),

    // EPIC-024 Email Tools (T-0854). The factories existed but were never mounted and
    // no adapter bound them, so every §6 endpoint 404'd. Trace/search/detail/encryption
    // reads run the EXO workers; restores persist their RestoreJob and record the
    // worker's audit event. Every message read is audited because it exposes metadata.
    ...createMessageTraceRoutes({
      provider: emailTools.messageTrace,
      resolveCaller,
      authorize: authorizeMessageTrace,
      recordAudit: routeAudit,
    }),
    ...createHistoricalSearchRoutes({
      provider: emailTools.historicalSearch,
      resolveCaller,
      authorize: authorizeCaller,
      recordAudit: routeAudit,
    }),
    ...createMessageRoutes({
      provider: emailTools.messages,
      resolveCaller,
      authorize: authorizeCaller,
      recordAudit: routeAudit,
    }),
    ...createMailRestoreRoutes({
      provider: emailTools.mailRestores,
      resolveCaller,
      authorize: authorizeCaller,
      recordAudit: routeAudit,
    }),
    ...createEncryptionRoutes({
      provider: emailTools.encryption,
      resolveCaller,
      authorize: (ctxCaller, permission) =>
        permission === ENCRYPTION_WRITE_PERMISSION
          ? authorizeEncryptionWrite(ctxCaller, permission)
          : authorizeCaller(ctxCaller, permission),
      recordAudit: routeAudit,
    }),

    // EPIC-026 Teams & Voice (T-0856). The factories existed but were never mounted
    // and no adapter bound them, so every §6 endpoint 404'd. /teams/activity and
    // /teams/lis are mounted before /teams/:teamId so the id pattern cannot capture
    // them. Lifecycle/LIS/voice writes run their gated workers and record the
    // TeamOperation and audit event; the create and LIS queue seams map their
    // envelopes onto the real workers.
    ...createTeamsActivityRoutes({ provider: teams.activity, resolveCaller, authorize: authorizeCaller }),
    ...createLisLocationsRoutes({
      provider: teams.lis,
      queue: { enqueue: teams.enqueueLis },
      teamOperations: repo,
      resolveCaller,
      authorize: authorizeCaller,
      recordAudit: routeAudit,
    }),
    createTeamsListRoute({ provider: teams.teams, resolveCaller, authorize: authorizeCaller }),
    createTeamsCreateRoute({
      teamTemplates: repo,
      queue: { enqueue: teams.enqueueCreate },
      teamOperations: repo,
      resolveCaller,
      authorize: authorizeCaller,
      recordAudit: routeAudit,
    }),
    ...createTeamsLifecycleRoutes({
      provider: teams.lifecycle,
      teamOperations: repo,
      resolveCaller,
      authorize: authorizeCaller,
      recordAudit: routeAudit,
    }),
    ...createTeamsVoiceRoutes({
      provider: teams.voice,
      resolveCaller,
      authorize: authorizeCaller,
      recordAudit: routeAudit,
      recordTeamOperation: async (operation) => {
        await repo.createTeamOperation(operation);
      },
    }),

    // EPIC-027 Sharing & Permissions (T-0857). The factories existed but were never
    // mounted and no adapter bound them, so every §6 endpoint 404'd. Reports run the
    // Graph workers live; bulk link removal runs Remove-SharingLinks per link, records
    // one audit event per attempt, and persists the LinkRemovalJob.
    createSharingReportRoute({ provider: sharing.sharingReport, resolveCaller, authorize: authorizeCaller }),
    createSharingPermissionsRoute({
      provider: sharing.permissionsReport,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createExternalUsersRoutes({
      provider: sharing.externalUsers,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createSharingLinksRemoveRoutes({
      provider: sharing.linkRemoval,
      jobs: repo,
      resolveCaller,
      authorize: authorizeCaller,
      recordAudit: (event) => recordAudit({ ...event }),
    }),

    // EPIC-031 Secure Score (T-0861). The factories existed but were never mounted
    // and no adapter bound them, so every §6 endpoint 404'd. Reads run the
    // Get-SecureScore worker; the trend/snapshot routes persist portal-local
    // snapshots; actions resolve through the registry mapping and are persisted as
    // the action→check mapping rows. The fleet route filters to caller scope.
    ...createSecureScoreRoutes({
      provider: secureScore.secureScore,
      resolveCaller,
      authorize: authorizeCaller,
      mapping: secureScoreMapping,
    }),
    ...createSecureScorePeersRoutes({
      provider: secureScore.peers,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createSecureScoreTrendRoutes({
      provider: secureScore.secureScore,
      store: secureScoreRepo,
      resolveCaller,
      authorize: authorizeCaller,
      retentionDays: SECURE_SCORE_SNAPSHOT_RETENTION_DAYS,
    }),
    ...createSecureScoreFleetRoutes({
      repository: secureScoreRepo,
      tenants: {
        listTenantIds: async () =>
          (await tenantStore.listTenants()).map((tenant) => tenant.id),
      },
      resolveCaller,
      authorize: authorizeCaller,
    }),

    // EPIC-032 Audit Logs & Webhooks (T-0862). The factories existed but were
    // never mounted and no adapter bound them, so every §6 endpoint 404'd.
    // Searches and coverage run their workers; saved searches and windows persist
    // through the audit repository; webhook writes run manage-webhooks.ps1 with a
    // configured notification URL (so create no longer answers 501).
    ...createAuditLogSearchRoutes({
      provider: audit.search,
      audit: repo,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createSavedAuditSearchRoutes({
      store: auditRepo,
      schedules: scheduleStore,
      search: audit.savedSearch,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createAuditCoverageRoutes({
      provider: audit.coverage,
      store: auditRepo,
      findings: repo,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createAuditExclusionWindowRoutes({
      store: auditRepo,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createWebhooksRoutes({
      provider: audit.webhooks,
      resolveCaller,
      authorize: authorizeCaller,
      notificationUrl: webhookNotificationUrl,
      readBody,
    }),
    ...createWebhookNotifyRoute({
      store: webhookNotifyStore,
      dispatch: webhookNotifyDispatch,
    }),

    // EPIC-033 Licensing (T-0863). The factories existed but were never mounted
    // and no adapter bound them, so every §6 endpoint 404'd. Consumption,
    // optimization, gates, and per-user changes run their Graph workers; pricing
    // and LicenseChange rows persist through the licensing repository.
    createLicensesRoute({
      provider: licensing.licenses,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createLicenseAssignRoutes({
      provider: licensing.licenseChanges,
      resolveCaller,
      authorize: (assignCaller, permission) =>
        canAccess(assignCaller as RequestCaller, permission),
      recordChange: async (change) => {
        await licensingRepo.appendLicenseChange(change);
      },
      recordAudit: async (event) => routeAudit(event),
    }),
    createLicenseOptimizationRoute({
      provider: licensing.optimization,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createLicensePricingRoutes({
      repository: licensingRepo,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createLicenseGatesRoutes({
      provider: licensing.gates,
      resolveCaller,
      authorize: authorizeCaller,
    }),

    // EPIC-034 Domains & DNS (T-0864). The factories existed but were never
    // mounted and no adapter bound them, so every §6 endpoint 404'd. Inventory
    // and add/verify/remove/default run their Graph workers (writes require
    // confirmation and an Idempotency-Key); the DNS analyser resolves publicly
    // and persists one append-only DomainCheck per check, served from the TTL
    // cache inside its window; recommendations are derived from the latest
    // stored records. The analysis schedule is a normal EPIC-007 schedule row.
    ...createDomainsScheduleRoutes({
      schedules: scheduleStore,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    createDomainsRoute({
      provider: domains.list,
      db,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createDomainsActionsRoutes({
      provider: domains.actions,
      resolveCaller,
      authorize: (actionCaller, permission) =>
        canAccess(actionCaller as RequestCaller, permission),
      recordAudit: async (event) => routeAudit(event),
      idempotency: domainActionIdempotency,
    }),
    ...createDomainsDnsRoutes({
      analyser: domains.dns,
      cache: domainChecks,
      checks: domainsRepo,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createDomainsRecommendationsRoutes({
      provider: domains.recommendations,
      resolveCaller,
      authorize: authorizeCaller,
    }),

    // EPIC-036 Compliance Test Packs and Custom Tests (T-0866). The factories
    // existed but were never mounted and no adapter bound the SQLite
    // TestPack/TestRun/CustomTest repository, so every §6 endpoint 404'd. Pack
    // runs reuse the create-run route; custom tests persist their authoring
    // records and immutable version history through the shared repository
    // (migrations 0044/0045).
    ...createTestPacksRoutes({
      store: repo,
      runRoute: runsCreateRoute,
      detailStore: runStore,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createCustomTestsRoutes({
      store: repo,
      resolveCaller,
      authorize: authorizeCaller,
    }),

    // EPIC-037 Settings, Branding & Preferences (T-0867). The factories existed
    // but were never mounted and no adapter bridged the db repositories, so every
    // §6 endpoint 404'd. Settings writes apply as one atomic audited batch;
    // branding, flags, and preferences persist through the same connection.
    // Logbook and diagnostics are the read-only admin surface; the seeded
    // diagnostic report is the full one rather than the EPIC-001 stub.
    ...createSettingsRoutes({
      store: settingsStores.settings,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createBrandingRoutes({
      store: settingsStores.branding,
      artifactRoot: config.artifactPath,
      resolveCaller,
      authorize: authorizeCaller,
      // The repository already audits the config write; only the asset upload
      // (which has no repository row) needs the route's audit port.
      audit: {
        record: (event) =>
          event["action"] === "branding.asset.upload" ? routeAudit(event) : undefined,
      },
    }),
    ...createFeatureFlagRoutes({
      store: settingsStores.featureFlags,
      resolveCaller,
      authorize: (flagCaller, permission) =>
        authorizeCaller(flagCaller as RequestCaller, permission),
    }),
    ...createPreferencesRoutes({
      store: settingsStores.preferences,
      resolveCaller: (ctx) => {
        const userId = resolveCaller(ctx)?.userId;
        return userId ? { userId } : undefined;
      },
    }),
    ...createLogbookRoutes({
      store: settingsStores.logbook,
      resolveCaller,
      authorize: (logbookCaller, permission) =>
        authorizeCaller(logbookCaller as RequestCaller, permission),
    }),
    ...createDiagnosticsRoutes({
      ...(options.version !== undefined ? { version: options.version } : {}),
      storage: {
        schemaVersion,
        checkReachability: () => {
          try {
            db.prepare("SELECT 1").get();
            return true;
          } catch {
            return false;
          }
        },
      },
      queue: { depth: runJobs.depth, poolSize: config.workerPoolSize },
      workerCount: config.workerPoolSize,
      resolveCaller,
      authorize: (diagnosticsCaller, permission) =>
        authorizeCaller(diagnosticsCaller as RequestCaller, permission),
      timers: {
        listTimerState: async () => {
          const timers = [...SYSTEM_TIMERS, SECURE_SCORE_SNAPSHOT_TIMER];
          return Promise.all(
            timers.map(async (timer) => {
              const state = await systemTimerState.get(timer.name);
              return {
                ...timer,
                lastRunAt: state?.lastRunAt ?? null,
                nextRunAt: state?.nextRunAt ?? null,
              };
            }),
          );
        },
      },
    }),

    // EPIC-039 Template Library & Catalog (T-0869). The factories existed but
    // were never mounted and no adapter bound them, so every §6 endpoint 404'd.
    // Browsing is read-only; clone plans through the owning epic's deploy flow;
    // package import/export and repo add/remove persist through SQLite;
    // save-to-GitHub fails closed until the GitHub integration is enabled.
    ...createTemplateLibraryRoutes(templates.library, { authorize: authorizeContext }),
    ...createTemplateRepoRoutes({
      service: templates.repos,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    createTemplateLibraryCloneRoute(templates.clone, { authorize: authorizeContext }),
    ...createTemplatePackageRoutes({
      service: templates.packages,
      resolveCaller,
      authorize: (packageCaller, permission) =>
        canAccess(packageCaller as RequestCaller, permission),
    }),
    createSaveToGitHubRoute(templates.saveToGitHub, { authorize: authorizeContext }),

    // EPIC-040 Graph Explorer & Admin Tools (T-0870). The factories existed but
    // were never mounted, so every §6 endpoint 404'd. Graph Explorer runs the
    // new worker (write methods stay admin-only inside the route); presets and
    // consent decisions persist through SQLite; tenant lookup uses the portal
    // store plus public OpenID discovery; breach lookup fails closed until
    // EPIC-041 registers a provider; the domain check reuses EPIC-034 DNS.
    ...createGraphExplorerRoutes({
      executor: graphExplorer,
      audit: repo,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createGraphPresetRoutes({
      service: createGraphPresetService({ store: graphPresets }),
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createTenantLookupRoutes({
      service: tenantLookup,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createAppApprovalRoutes({
      service: appApproval,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createBreachLookupRoutes({
      service: breachLookup,
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createGeoipRoutes({
      resolveCaller,
      authorize: authorizeCaller,
    }),
    ...createDomainCheckRoutes({
      provider: domainCheck,
      resolveCaller,
      authorize: authorizeCaller,
    }),

    // EPIC-015 Conditional Access (T-0819).
    createCaPoliciesRoute({ provider: ca.policies, ...caller }),
    ...createCaPoliciesCrudRoutes({ provider: ca.crud, ...caller }).map(audited),
    ...createCaCoverageRoutes({ provider: ca.coverage, ...caller }),
    ...createCaReportOnlyRoutes({ provider: ca.reportOnly, ...caller }),
    ...createCaNamedLocationsRoutes({ provider: ca.namedLocations, ...caller }).map(audited),
    audited(createCaTemplateDeployRoute({ repository: caTemplates, provider: ca.templateDeploy, ...caller })),

    // EPIC-018 devices (T-0820). These modules check permissions but not tenant scope,
    // and the history route checks neither, so each is guarded here.
    guardRoute(createDevicesListRoute({ provider: intune.devices, resolveCaller, authorize: authorizeCaller }), DEVICES_READ_PERMISSION),
    ...createDeviceDetailRoute({ provider: intune.deviceDetail, resolveCaller, authorize: authorizeCaller }).map((r) =>
      guardRoute(r, DEVICE_DETAIL_READ_PERMISSION),
    ),
    ...createDeviceActionsHistoryRoute({ store: new SqliteDeviceActionRepository(db, schemaVersion) }).map((r) =>
      guardRoute(r, DEVICE_ACTIONS_HISTORY_OPENAPI.paths["/tenants/{tenantId}/devices/{deviceId}/actions"].get.permission),
    ),
    ...createDeviceActionsRoute({
      provider: intune.deviceActions,
      store: new SqliteDeviceActionRepository(db, schemaVersion),
      resolveCaller,
      authorize: authorizeCaller,
    }).map((r) => guardRoute(r, DEVICE_ACTIONS_PERMISSION)),
    ...createDestructiveActionsRoute({
      provider: intune.destructiveActions,
      store: new SqliteDeviceActionRepository(db, schemaVersion),
      policyStore: new SqliteDeviceActionPolicyRepository(db, schemaVersion),
      resolveCaller,
      authorize: authorizeCaller,
    }).map((r) => guardRoute(r, DEVICE_DESTRUCTIVE_ACTIONS_PERMISSION)),
    ...createDeviceBitLockerRoute({ keys: intune.bitlocker, audit: keyAudit, authorize: authorizeContext, actor: actorOf }).map(
      (r) => guardRoute(r, DEVICE_BITLOCKER_PERMISSION),
    ),
    ...createDeviceLapsRoute({ credentials: intune.laps, audit: keyAudit, authorize: authorizeContext, actor: actorOf }).map(
      (r) => guardRoute(r, DEVICE_LAPS_PERMISSION),
    ),

    // EPIC-030 Purview and Safe Links (T-0860). Reads validate Purview.Compliance.Read + tenant
    // scope and serve the workers' live pages; changes validate Purview.Compliance.ReadWrite (or
    // Remediation.Apply) and enqueue EPIC-006 gated remediation apply jobs. Template
    // CRUD is gated on Purview.Template.ReadWrite; deploy applies per target with partial
    // failures reported.
    ...createPurviewDlpRoutes({ provider: purview.dlp, resolveCaller, authorize: authorizeCaller }),
    ...createPurviewDlpWriteRoutes({
      provider: purview.dlpWrite,
      queue: runJobs,
      repository: purviewCompliance,
      resolveCaller,
      authorize: authorizeCaller,
      recordAudit: routeAudit,
    }),
    ...createPurviewLabelRoutes({
      provider: purview.labels,
      queue: runJobs,
      repository: purviewCompliance,
      resolveCaller,
      authorize: authorizeCaller,
      recordAudit: routeAudit,
    }),
    ...createPurviewRetentionRoutes({
      provider: purview.retention,
      queue: runJobs,
      repository: purviewCompliance,
      resolveCaller,
      authorize: authorizeCaller,
      recordAudit: routeAudit,
    }),
    ...createSafeLinksRoutes({
      provider: purview.safelinks,
      resolveCaller,
      authorize: authorizeCaller,
      recordAudit: routeAudit,
      recordPolicyChange: (input) => purviewCompliance.recordPolicyChange(input),
    }),
    ...createComplianceTemplatesRoutes({
      repository: purviewCompliance,
      queue: runJobs,
      resolveCaller,
      authorize: authorizeCaller,
      recordAudit: routeAudit,
    }),

    // EPIC-019 Defender & Vulnerabilities (T-0849). The route factories existed but
    // were never imported here and no adapter bound them, so every §6 endpoint 404'd.
    // CVE exceptions and deployment templates are tenant-local repositories; the
    // template routes carry their own permission, so each is guarded here.
    ...createDefenderStatusRoutes({
      provider: defender.status,
      resolveCaller,
      authorize: authorizeDefender,
    }),
    createDefenderDeployRoute({
      provider: defender.deploy,
      resolveCaller,
      authorize: authorizeDefenderDeploy,
      recordAudit,
      templateRepository: defenderTemplates,
    }),
    ...createDefenderVulnerabilitiesRoutes({
      provider: defender.vulnerabilities,
      resolveCaller,
      authorize: authorizeDefender,
    }),
    ...createMdeOnboardingRoutes({
      provider: defender.mdeOnboarding,
      resolveCaller,
      authorize: authorizeDefender,
    }),
    ...createDefenderTemplateRoutes(defenderTemplates).map((route) =>
      guardRoute(route, route.permission),
    ),
    ...createDefenderCveExceptionRoutes({
      repository: cveExceptions,
      authorize: (ctx, permission) => authorizeContext(ctx, permission),
      audit: (event) => recordAudit({ ...event, targetType: "cveException" }),
      actor: (ctx) => actorOf(ctx),
    }).map((route) => {
      const permission =
        permissionForEndpoint(route) ??
        (route.method === "GET" ? DEFENDER_CVE_READ_PERMISSION : DEFENDER_CVE_WRITE_PERMISSION);
      return guardRoute(route, permission);
    }),

    // EPIC-021 Transport & Connectors (T-0851). The factories existed but were never
    // mounted and no adapter bound them, so every §6 endpoint 404'd. Reads and
    // writes run the EXO workers; the template routes persist through SQLite and
    // deploy one target per worker call through the EPIC-006 apply seam.
    createTransportRulesRoute({
      provider: transport.rules,
      resolveCaller,
      authorize: authorizeTransport,
    }),
    ...createTransportRulesWriteRoutes({
      provider: transport.rulesWrite,
      resolveCaller,
      authorize: authorizeTransportWrite,
    }),
    ...createConnectorRoutes({
      provider: transport.connectors,
      resolveCaller,
      authorize: authorizeTransportWrite,
      secrets: credentialSecrets,
    }),
    ...createTransportRuleTemplateRoutes({
      store: transportRuleTemplates,
      authorize: (ctx, permission) => authorizeContext(ctx, permission),
      readBody,
      resolveCaller,
      deployExecutor: transport.deploy,
      recordAudit: routeAudit,
    }),
    ...createConnectorTemplateRoutes({
      store: connectorTemplates,
      authorize: (ctx, permission) => authorizeContext(ctx, permission),
      readBody,
      resolveCaller,
      deployExecutor: transport.deploy,
      recordAudit: routeAudit,
    }),

    // EPIC-029 Alerting & notifications (T-0859). The route factories existed but were
    // never mounted and the entities had no store. The rules/events/notification
    // stores persist through SQLite (migrations 0037/0128); the dry-run evaluator
    // reads the tenant's latest finished run findings.
    ...createAlertRulesRoutes({
      store: alerting.rules,
      audit: { record: routeAudit },
      ...caller,
    }),
    ...createAlertRulesTestRoutes({
      store: alerting.ruleTests,
      evaluator: alerting.evaluator,
      ...caller,
    }),
    ...createAlertEventRoutes({
      store: alerting.events,
      audit: { record: routeAudit },
      ...caller,
    }),
    ...createNotificationRoutes({
      store: alerting.notifications,
      audit: { record: routeAudit },
      ...caller,
    }),

    // EPIC-028 Incidents & Alerts (T-0858). The factories existed but were never
    // mounted, so every §6 endpoint 404'd. The providers run the real workers and
    // the shared repository persists incident notes and alert state changes
    // (migration 0055). /v1/check-alerts has no permission in its own fragment, so
    // mount it behind the same read permission as the tenant alert list.
    ...createIncidentsRoutes({ provider: incidents.incidents, ...caller }),
    ...createIncidentsDetailRoute({ provider: incidents.detail, ...caller }),
    ...createIncidentsActionsRoute({
      execute: incidents.actions,
      store: repo,
      recordAudit: routeAudit,
      ...caller,
    }),
    ...createAlertsRoutes({ provider: incidents.alerts, ...caller }),
    ...createAlertActionsRoute({
      execute: incidents.alertActions,
      store: repo,
      recordAudit: routeAudit,
      ...caller,
    }),
    ...createCheckAlertsRoutes({ provider: checkAlerts, resolveCaller }).map((route) =>
      guardRoute(route, "Security.Incident.Read"),
    ),

    // EPIC-025 SharePoint & OneDrive (T-0855, T-0896).
    createSharePointSitesRoute({ provider: sharepoint.sites, ...caller }),
    ...createSharePointSitesCreateRoutes({ provider: sharepoint.sitesCreate, ...caller }),
    ...createSharePointSiteLifecycleRoutes({
      provider: sharepoint.lifecycle,
      siteOperations: repo,
      recordAudit: routeAudit,
      ...caller,
    }),
    createSharePointBrowseRoute({ provider: sharepoint.browse, ...caller }),
    ...createSharePointStorageRoutes({ provider: sharepoint.storage, ...caller }),
    ...createSharePointTemplateRoutes({
      store: repo,
      sitesCreate: sharepoint.sitesCreate,
      recordAudit: routeAudit,
      ...caller,
    }),
    ...createOneDriveUsageRoutes({ provider: sharepoint.onedrive, ...caller }),

    // EPIC-023 Contacts & Resources (T-0853).
    ...createContactsRoutes({ provider: contactsResources.contacts, ...caller }),
    ...createContactsImportRoutes({
      provider: contactsResources.contactsImport,
      resolveCaller,
      authorize: authorizeContactsWrite,
    }),
    ...createContactsCrudRoutes({
      provider: contactsResources.contactsCrud,
      resolveCaller,
      authorize: authorizeContactsWrite,
    }).map((route) => (route.method === "GET" ? route : audited(route))),
    ...createContactTemplateRoutes({
      store: repo,
      authorize: authorizeContext,
    }),
    createContactTemplateDeployRoute({
      store: repo,
      provider: contactsResources.contactTemplateDeploy,
      resolveCaller,
      authorize: authorizeContactsWrite,
    }),
    ...createResourcesRoutes({
      provider: contactsResources.resources,
      resolveCaller,
      authorize: authorizeResourcesRead,
    }),
    ...createResourcesCrudRoutes({
      provider: contactsResources.resourcesCrud,
      resolveCaller,
      authorize: authorizeResourcesWrite,
    }).map((route) => (route.method === "GET" ? route : audited(route))),

    // EPIC-035 Backup & Restore (T-0865).
    ...createBackupRoutes({
      store: backupsStore,
      artifacts: backupsArtifacts,
      instanceVersion: backupInstanceVersion,
      resolveCaller,
      authorize: authorizeCaller,
      recordAudit: routeAudit,
    }),
    ...createBackupSettingsRoutes({
      store: backupsStore,
      resolveCaller,
      authorize: authorizeCaller,
      recordAudit,
    }),
    ...createBackupsRestoreRoutes({
      store: backupsStore,
      artifacts: backupsArtifacts,
      instanceVersion: backupInstanceVersion,
      resolveCaller,
      authorize: authorizeCaller,
      recordAudit,
    }),

    // EPIC-022 Spam, Quarantine & Allow/Block (T-0852). Mount bulk before item
    // routes so `/quarantine/bulk` is not shadowed by `/quarantine/:messageId`.
    ...createQuarantineBulkRoutes({
      provider: spamQuarantine.quarantine,
      queue: spamQuarantine.queue,
      recordAction: async (entry) => {
        await quarantineActionRepo.createQuarantineAction(entry);
      },
      resolveCaller,
      authorize: authorizeQuarantineWrite,
      recordAudit: (event) => routeAudit(event),
    }),
    ...createQuarantineRoutes({
      provider: spamQuarantine.quarantine,
      submitProvider: spamQuarantine.submitProvider,
      queue: spamQuarantine.queue,
      recordAction: async (entry) => {
        await quarantineActionRepo.createQuarantineAction(entry);
      },
      updateAction: async (input) => {
        const existing = await quarantineActionRepo.listQuarantineActions(input.tenantId);
        const match = [...existing]
          .reverse()
          .find((item) => item.messageId === input.messageId && item.action === input.action);
        if (match) {
          await quarantineActionRepo.updateQuarantineAction(input.tenantId, match.id, {
            result: input.result,
          });
        }
      },
      resolveCaller,
      authorize: authorizeQuarantineWrite,
      recordAudit: (event) => routeAudit(event),
    }),
    ...createQuarantinePoliciesRoutes({
      provider: spamQuarantine.quarantinePolicies,
      queue: spamQuarantine.queue,
      resolveCaller,
      authorize: authorizeQuarantineWrite,
      recordAudit: async (event) => routeAudit(event),
    }),
    ...createAllowBlockRoutes({
      provider: spamQuarantine.allowBlock,
      queue: spamQuarantine.queue,
      resolveCaller,
      authorize: authorizeQuarantineWrite,
      recordAudit: async (event) => routeAudit(event),
    }),
    ...createFilterRoutes({
      provider: spamQuarantine.filters,
      queue: spamQuarantine.queue,
      resolveCaller,
      authorize: authorizeQuarantineWrite,
      recordAudit: async (event) => routeAudit(event),
    }),
    ...createFilterTemplateRoutes({
      store: filterTemplateRepo,
      provider: spamQuarantine.filters,
      queue: spamQuarantine.queue,
      resolveCaller,
      authorize: authorizeQuarantineWrite,
      recordAudit: async (event) => routeAudit(event),
    }),
  ];

  return {
    routes,
    authenticators,
    offboarding,
    runs: runJobs,
    scheduler,
    close: () => {
      scheduler.stop();
      pooledRunner?.close();
      if (!options.db) db.close();
    },
  };
}
