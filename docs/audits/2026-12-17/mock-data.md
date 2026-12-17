# MOCK audit: mock, fake, placeholder and stub data in production paths

Auditor scope: portal/web/src, portal/bff/src, portal/workers, portal/contracts/src, portal/db/src (+ db/migrations), src/M365-Assess.
Excluded: *.test.*, *.spec.*, __tests__, tests/, Pester *.Tests.ps1, node_modules, dist.
Requirement under test: every number, list and status the portal shows must come from real tenant, device or DB data. The opt-in demo mode is acceptable only if it can never leak into normal use.
Method: keyword sweeps (mock, fake, dummy, sample, placeholder, lorem, contoso, fabrikam, example.com, Math.random, faker, simulated, estimate, TODO, FIXME, HACK, XXX, not implemented, 501, coming soon); a PowerShell AST scan of every hashtable carrying `CheckId` plus a literal `Status = 'Pass'` in src/M365-Assess (70 hits, 0 unconditional); a scan of web constant arrays (108 constants reviewed); a migration INSERT review (99 migrations); and a runtime probe of the demo resolver. The probe transpiled `demo-dataset.ts` with the repo's TypeScript into the scratchpad and called `resolveDemoResponse` for every `/v1` path literal in the web code.

Legend: **[V]** = verified by reading code or executing it. **[I]** = inference, not executed against a live tenant.

---

## Summary table

| ID | Sev | Title | Primary location |
|----|-----|-------|------------------|
| MOCK-01 | Critical | Tenant dashboard "Authentication Methods" widget is made up from finding counts | portal/db/src/dashboard-repository.ts:707-713 |
| MOCK-02 | Critical | "% admin MFA" is made up from the headline score; the MFA card also falls back to invented numbers | portal/db/src/dashboard-repository.ts:690-705 |
| MOCK-03 | High | "Secure Score / Microsoft Secure Score posture" card shows the assessment pass rate, not Microsoft Secure Score | dashboard-repository.ts:626-648; web/src/components/dashboard/SecureScoreCard.tsx:37-38 |
| MOCK-04 | High | Group usage "Membership Growth" history is synthetic (85/90/96% of today's count) | portal/workers/M365Portal.Workers/Get-GroupUsage.ps1:156-161 |
| MOCK-05 | High | CA deploy and editor pre-fill a fictitious break-glass account `breakglass@contoso.com` that satisfies the lockout guardrail | web/src/components/conditionalAccess/CaDeployDrawer.tsx:161; CaPolicyEditor.tsx:207-222 |
| MOCK-06 | High | Demo mode passes unmatched GETs to the real BFF, so real data shows up under the "Demo data" banner | web/src/lib/demo-mode.ts:131-132; web/src/data/demo-dataset.ts:2840-3929 |
| MOCK-07 | Medium | Demo mode persists in localStorage, syncs across tabs, has a one-click toggle for every user, and leaves demo tenant IDs behind | web/src/lib/demo-mode.ts:28-50; components/shell/DemoProvider.tsx; TenantBar.tsx:283-302 |
| MOCK-08 | Medium | "Alerts Overview: open security alerts" counts failed or warning findings, not alerts; unknown severity defaults to High | dashboard-repository.ts:584-596, 660-667; AlertsOverviewCard.tsx:56-57 |
| MOCK-09 | Medium | EXO-SHAREDMBX-001 reports Pass ("all N shared mailbox accounts disabled") when the Graph lookups fail | src/M365-Assess/Exchange-Online/Get-ExoSecurityConfig.ps1:569-597 |
| MOCK-10 | Medium | RMM facts made up from missing fields: Automate patch summary `?? 0` gives Pass; NinjaOne empty patch list gives Pass | portal/bff/src/domain/fleet-devices/vendor-adapters.ts:589-596, 282-294 |
| MOCK-11 | Medium | Stub surfaces in normal mode: Devices tab and Custom tab are static text; /dashboard/custom widgets render "{name} Content" | web/src/app/dashboard/[tenantId]/page.tsx:282, 298; components/dashboard/CustomDashboard.tsx:530-533 |
| MOCK-12 | Medium | Hard-coded framework ID lists drift from the real catalog, so client scope overrides are silently ignored | web/src/app/clients/[id]/page.tsx:40-48; bff/src/app.ts:1738-1743 |
| MOCK-13 | Low | The dashboard API returns made-up identity and device widget data (not rendered today) | dashboard-repository.ts:718-730 |
| MOCK-14 | Low | Auvik config-backup fact is always `status: "pass"` whatever the backup's age | bff/src/domain/fleet-devices/vendor-adapters.ts:821-843 |
| MOCK-15 | Low | MeshAgent deploy scripts are served with a placeholder host and group ID when MeshCentral is not configured | bff/src/domain/remote-control/meshcentral.ts:161-162; routes/remote-control.ts:386-398 |
| MOCK-16 | Low | Notification test-send falls back to a placeholder recipient, not the configured target | bff/src/routes/notifications.ts:100-104, 248-251 |

Counts: TODO/FIXME/HACK/XXX markers in scope = **0** (portal web/bff/workers/contracts/db/migrations and src/M365-Assess). Production uses of `faker` or `Math.random()` for data = **0**. `Math.random` appears only in client-side request-ID generators. Seeded tenants, findings or devices in migrations = **0**.

---

## Findings

### MOCK-01 (Critical): Tenant dashboard "Authentication Methods" widget is made up from finding counts
- **Location:** portal/db/src/dashboard-repository.ts:707-713 (served by `GET /v1/dashboard/:tenantId` via bff/src/routes/dashboard.ts:258 → `SqliteDashboardRepository`, wired at bff/src/app.ts:1590). Rendered by web/src/components/dashboard/AuthMethodCard.tsx.
- **Evidence [V]:**
  ```ts
  const authMethodWidget: AuthMethodWidget = {
    phishingResistant: Math.max(0, passCount - 2),
    authenticatorApp: passCount,
    smsOrVoice: warningCount,
    passwordOnly: failCount,
    totalUsers: telemetry.userSummary?.totalUsers ?? Math.max(1, passCount + failCount),
  };
  ```
  The card labels these "Phishing-Resistant (FIDO2 / CBA)", "Authenticator App (Push / TOTP)", "SMS / Voice", "Password Only (No MFA)" (AuthMethodCard.tsx:46-73) as a per-user "Method Distribution".
- **User-visible impact:** every non-demo tenant dashboard (`/dashboard/<tenantId>`, Overview and Identity tabs) shows user counts per auth method. These are really counts of passing, warning and failing *checks*; the "-2" is arbitrary. A tenant with 250 passing checks appears to have 248 FIDO2 users.
- **Recommendation:** source the widget from real registration data, such as the MFA report worker (`get-mfa-report.ps1` / Graph `reports/authenticationMethods/userRegistrationDetails`) or the run's MFA CSV telemetry already read by `readTenantArtifactTelemetry`. Return `null` (empty state) when that data is absent. Never derive it from check counts.

### MOCK-02 (Critical): "% admin MFA" is made up; the MFA card falls back to invented numbers
- **Location:** portal/db/src/dashboard-repository.ts:690-705; rendered by web/src/components/dashboard/MFACard.tsx:119-133 ("{n}% admin MFA" pill, green at 100%).
- **Evidence [V]:**
  ```ts
  adminMfaPercentage: headlineScore >= 80 ? 100 : Math.min(100, headlineScore + 10),   // both branches
  ...
  : { enforcedPercentage: headlineScore,
      registeredCount: mfaEnforcedCount,                       // count of passing identity/mfa *checks*
      totalUsers: mfaEnforcedCount + (failCount > 0 ? 1 : 0),  // invented denominator
  ```
- **User-visible impact:** the tenant dashboard shows "100% admin MFA" (green) for any tenant whose overall pass rate is 80% or higher, even with no admin MFA data at all. This is a security-relevant claim and it is fabricated. When the run has no user-summary telemetry, the "MFA Adoption" percentage equals the headline pass rate and "registered / total users" are check counts.
- **Recommendation:** compute admin MFA from real data, such as admin-role members joined to `userRegistrationDetails`, or the module's admin-MFA check result (for example the `ENTRA-ADMIN*` / phishing-resistant admin findings). Omit the pill when that data is absent. Make the no-telemetry branch return `null` so the card shows its empty state.

### MOCK-03 (High): "Secure Score" card shows the assessment pass rate, not Microsoft Secure Score
- **Location:** dashboard-repository.ts:626-648 (`headlineScore = pass / (pass+fail+warning)`, `scoreWidget = { current: headlineScore, max: 100, ... }`); web/src/components/dashboard/SecureScoreCard.tsx:37-38 (`title="Secure Score"`, `subtitle="Microsoft Secure Score posture"`).
- **Evidence [V]:** see above. The portal does collect the real Microsoft Secure Score (`get-secure-score.ps1`, bff/src/adapters/secure-score.ts, routes/secure-score-fleet.ts, `/secure-score` pages), but the dashboard card does not use it.
- **User-visible impact:** on `/dashboard/<tenantId>`, an M365-Assess check pass rate is presented as Microsoft's Secure Score. It disagrees with the `/secure-score/<tenantId>` page for the same tenant.
- **Recommendation:** either feed the card from the latest secure-score snapshot (current/max/percentage), or rename it "Assessment pass rate" and drop the "Microsoft" subtitle.

### MOCK-04 (High): Group usage "Membership Growth" history is synthetic
- **Location:** portal/workers/M365Portal.Workers/Get-GroupUsage.ps1:156-161; rendered by web/src/components/groups/GroupUsageReport.tsx:234-252 ("Membership Growth & Activity" table) on `/identity/groups/usage`.
- **Evidence [V]:**
  ```powershell
  # Membership growth (simulated/computed buckets: 90d ago, 60d ago, 30d ago, current)
  [pscustomobject]@{ period = ...AddDays(-90)...; memberCount = [int]($totalMembers * 0.85) }
  [pscustomobject]@{ period = ...AddDays(-60)...; memberCount = [int]($totalMembers * 0.90) }
  [pscustomobject]@{ period = ...AddDays(-30)...; memberCount = [int]($totalMembers * 0.96) }
  ```
- **Related problems in the same worker [V]:**
  - `lastActivityDate` is really `renewedDateTime` or `createdDateTime` (line 240). "Inactive groups" and `daysInactive` therefore measure time since creation or renewal, not activity, but are labelled as activity.
  - The Graph read (line 216) uses `$top=999` and never follows `@odata.nextLink`, so tenants with more than 999 groups are truncated without warning.
  - [I] Graph caps `$expand=members` at 20 items, so `membershipCount`, `guestCount` and all totals are under-counted for groups with more than 20 members.
- **User-visible impact:** every tenant shows a smooth, invented upward membership trend for the last three months.
- **Recommendation:** remove the growth series until there is real history. One source is daily snapshots persisted by the BFF, with the series built from stored snapshots and empty until two exist. Use `getOffice365GroupsActivityDetail` (Reports API) for real last-activity data. Page groups and use `members/$count` (ConsistencyLevel eventual) for counts.

### MOCK-05 (High): Fictitious break-glass account pre-filled in Conditional Access flows
- **Location:**
  - web/src/components/conditionalAccess/CaDeployDrawer.tsx:161: `useState<string>("breakglass@contoso.com")`, sent as `breakGlassExclusions` (line 177).
  - web/src/components/conditionalAccess/CaPolicyEditor.tsx:207-222: the "quick add break-glass" button adds `"breakglass@contoso.com"` to `excludeUsers`.
- **Evidence [V]:** the deploy drawer's input is pre-populated with the contoso value, not left empty; the placeholder attribute is a different string, `breakglass@domain.com`. In the editor, the hard-block guardrail (`isHardBlocked = isAllUsersTargeted && isBlock && !hasExclusion`, lines 197-201) is satisfied by any non-empty `excludeUsers`, so the fictitious UPN clears the lockout guardrail. The BFF (bff/src/routes/ca-templates-deploy.ts:171-190) and worker (workers/M365Portal.Workers/Deploy-CaTemplate.ps1:190-200) pass the string straight into `conditions.users.excludeUsers` without resolving it.
- **Impact:** an operator who accepts the default deploys an "All users" policy whose only "break-glass" exclusion is a non-existent account. The UI guardrail reports it as safe. [I] Graph's CA API expects object IDs in `excludeUsers`, so the write most likely fails with a 400, or (if it were resolved) excludes nobody. Either way the real emergency account is not excluded.
- **Recommendation:** default to empty. Resolve break-glass accounts from the tenant (a directory picker via `/directory/resolve`, or a tenant variable) to object IDs. Validate server-side that every exclusion resolves to an existing user or group before deploy. Do not count unresolved strings toward the guardrail.

### MOCK-06 (High): Demo mode passes unmatched GETs to the real BFF, mixing real data into the demo
- **Location:** web/src/lib/demo-mode.ts:122-132; web/src/data/demo-dataset.ts:2840-2852 (writes always intercepted), 3929 (`return null` for an unmatched GET).
- **Evidence [V]:** writes (POST/PUT/PATCH/DELETE) on `/v1/*` are always answered by `resolveWriteResponse`, so they never reach the server. Unmatched GETs fall through to the original `fetch` with the caller's cookies (`original.call(win ?? globalThis, input, init)`). The runtime probe (391 unique non-test `/v1` path literals in the web code: 173 resolved by the demo dataset, 218 unresolved, many of them write-only and therefore still intercepted) confirmed that these real-BFF GETs are not intercepted:
  `/v1/frameworks/fleet`, `/v1/frameworks/coverage-gaps`, `/v1/jobs`, `/v1/remediation/plans`, `/v1/integrations/rmm/connections`, `/v1/agent-releases`, `/v1/admin/remote-control/config`, `/v1/policy-templates`, `/v1/sharepoint/templates`, `/v1/intune-baselines/packages`, `/v1/network/firmware-references`, `/v1/branding/assets`, `/v1/onboarding/preflight`, `/v1/audit`. Tenant-scoped routes such as `/v1/tenants/<demo id>/fleet-devices|frameworks|evidence|cis|agents` also pass through, but they carry a demo tenant ID and so return errors.
- **Impact:** in a sales demo run from a signed-in browser, the "Demo data active" banner sits over pages that show the operator's real fleet compliance matrix (`/frameworks`), real job queue, remediation plans, RMM connections and audit data, which may belong to real customers. In the other direction, a page can mix demo and real figures.
- **Recommendation:** in demo mode, fail closed. Answer every unmatched `/v1/*` GET with an empty, demo-marked payload or a 404, and never call the network. Also cover `EventSource` (lib/useRunEvents.ts, components/QueueTracker.tsx) and download `href`s, which bypass `fetch`. Add a test that walks every `/v1` literal in web/src and asserts that the resolver handles it.

### MOCK-07 (Medium): Demo-mode persistence and reach
- **Location:** web/src/lib/demo-mode.ts:28-50 (localStorage `m365-assess.demo-mode`), components/shell/DemoProvider.tsx:51-125 (cross-tab `storage` sync), components/shell/TenantBar.tsx:283-302 (toggle shown to every user), app/dashboard/page.tsx:132-151 ("View demo" link on the production fleet dashboard), lib/tenant-preference.ts:26-33 (demo tenant IDs written to current and recent tenants).
- **Evidence [V]:**
  - Toggling demo on writes a persistent localStorage flag. It survives reloads, sign-out and sign-in, and browser restarts, and it propagates to every open tab.
  - Only the "Exit demo mode" button clears it. Exiting clears the *current* tenant only if it starts with `demo-tenant-`; demo IDs stay in `m365_assess_recent_tenants`.
  - If demo was entered via `?demo=1` and left by reloading without the parameter, the current-tenant key keeps a demo ID, so real-mode pages then request `/v1/tenants/demo-tenant-…`.
  - The mitigation is solid: a persistent shell banner (DemoBanner.tsx, mounted in app/layout.tsx:31) and `X-M365-Demo` response headers. Writes return `{demo:true, persisted:false}` markers. The BFF has zero demo code paths (grep of bff/contracts/db/workers for "demo" returns nothing).
- **Impact:** demo cannot silently replace data. However, a technician on a shared browser can unknowingly work in demo mode for days. Their "remediations", "deploys" and "offboardings" return success markers and do nothing, with only the banner as a cue.
- **Recommendation:** make demo session-scoped (sessionStorage or the URL parameter only). Gate the toggle behind a role or feature flag. Clear demo IDs from recents and favourites on exit. Show the demo marker on every success toast for intercepted writes.

### MOCK-08 (Medium): "Alerts Overview" counts findings, not alerts
- **Location:** dashboard-repository.ts:584-596 (counting), 660-667 (`alertsWidget`), fleet equivalent 805-890 (`openAlerts`); web/src/components/dashboard/AlertsOverviewCard.tsx:56-57 (`"{total} open security alert(s) requiring attention"`, "All alerts →"), TenantMetricsGrid "Critical/High Alerts", FleetTable "With Alerts" filter.
- **Evidence [V]:**
  - `else highAlerts += 1; // Default fail severity`: a failed finding with no severity counts as a High alert.
  - Warnings are added to `highAlerts` or `mediumAlerts`.
  - No Defender alert or incident data is read, although the portal has real alert routes (`get-alerts.ps1`, `/v1/tenants/:id/alerts`).
- **Impact:** the dashboard says "N open security alerts requiring attention" when the number is really failed or warning check counts. It disagrees with the real Alerts page.
- **Recommendation:** rename the card and metric "Failed checks by severity", or source it from the alerts provider. Do not default an unknown severity to High; report it as "unrated".

### MOCK-09 (Medium): EXO-SHAREDMBX-001 passes on lookup failure
- **Location:** src/M365-Assess/Exchange-Online/Get-ExoSecurityConfig.ps1:569-597.
- **Evidence [V]:** each shared mailbox's `accountEnabled` is read with `ErrorAction = 'SilentlyContinue'` inside try/catch. Any failure (missing `User.Read.All`, throttling, UPN not found) leaves the account out of `$enabledAccounts`. With zero enabled accounts collected, the check emits `Status = 'Pass'`, `CurrentValue = "All $($sharedMailboxes.Count) shared mailbox accounts disabled"`.
- **Impact:** the HTML/XLSX report and the portal findings show a Pass with a specific factual claim that was never read from the tenant. It feeds CIS/CMMC mappings.
- **Recommendation:** count lookup failures separately. If any lookup failed, emit `Review` with "N of M could not be verified"; Pass only when every account was positively read as disabled.

### MOCK-10 (Medium): RMM facts made up from missing fields
- **Location:** portal/bff/src/domain/fleet-devices/vendor-adapters.ts:589-596 (ConnectWise Automate), 282-294 (NinjaOne).
- **Evidence [V]:**
  - Automate: `const missing = (summary.MissingCriticalPatches ?? 0) + (summary.MissingSecurityPatches ?? 0);` then `status: missing > 0 ? "fail" : "pass"`, "Patched (0 missing critical/security patches)". [I] Any Automate response that lacks those fields (an API version difference, or an agent that has not reported) becomes a fresh Pass with `observedAt = now`.
  - NinjaOne: an empty array from `/os-patches` becomes "All critical OS patches installed" (Pass). [I] Empty can also mean "no patch data".
  - These facts flow into device rollups and framework controls (bff/src/domain/fleet-devices/rollup-bridge.ts:233-258).
- **Impact:** the fleet devices page, device facts, and framework control evidence show patch compliance that was not observed.
- **Recommendation:** treat absent fields as `review` / "unknown", not 0. For NinjaOne, require a positive signal such as a last-scan timestamp before passing.

### MOCK-11 (Medium): Stub surfaces visible in normal mode
- **Location:**
  - web/src/app/dashboard/[tenantId]/page.tsx:282: Devices tab is static text, "Endpoint compliance & Defender device posture will populate upon Intune collector execution." It never populates, even after Intune runs, although `payload.devices` is returned.
  - page.tsx:298: Custom tab is static text, "Customizable widget canvas: drag, resize, and configure widgets."
  - web/src/components/dashboard/CustomDashboard.tsx:530-533: every widget on `/dashboard/custom` renders the literal "{widgetName} Content" plus the catalog description. No widget shows data.
- **Impact:** the pages look like features but display no tenant data. The Devices text implies that running Intune will fill it.
- **Recommendation:** wire the widgets to their real data sources, or hide the tabs and the custom canvas behind a feature flag until they are implemented.

### MOCK-12 (Medium): Hard-coded framework ID lists drift from the real catalog
- **Location:** web/src/app/clients/[id]/page.tsx:40-48 (`COMMON_FRAMEWORKS`, used for per-framework tenant scope overrides at line 809); bff/src/app.ts:1738-1743 (SSP uses `createClientAwareRunSource("cmmc-2.0-l2")`); db/src/clients-repository.ts:761-764 (exact `framework_id` match).
- **Evidence [V]:** the real framework IDs (src/M365-Assess/controls/frameworks/*.json) are `cis-controls-v8, cis-m365-v6, cisa-scuba, cmmc, essential-eight, fedramp, hipaa, iso-27001, iso-27002, mitre-attack, nist-800-53, nist-csf, pci-dss, soc2, stig`. The client page offers `cis-m365` (no such framework). The SSP lookup uses `cmmc-2.0-l2`, while the UI saves overrides as `cmmc`. Other hard-coded lists also differ from each other: FleetComplianceMatrix.tsx:18 `MSP_CORE_FRAMEWORKS`, PoamConsole.tsx:30 `FRAMEWORKS`, EvidenceLocker.tsx:29 `KNOWN_FRAMEWORKS`.
- **Impact:** a CMMC or CIS-M365 scope override saved on the Client Hub is silently ignored. [I] SSP/CMMC scoring then rolls up the default tenant set rather than the operator's chosen CUI enclave.
- **Recommendation:** load framework choices from `GET /v1/frameworks`, which comes from the catalog, and use the same canonical ID in the BFF consumers.

### MOCK-13 (Low): Dashboard API returns made-up identity and device data
- **Location:** dashboard-repository.ts:718-730.
- **Evidence [V]:**
  - `adminCount: Math.max(1, adminCount)`: at least one admin, where `adminCount` counts *checks* whose ID contains "admin".
  - `totalUsers: ... ?? Math.max(1, mfaEnforcedCount + failCount)`.
  - `compliantCount` / `nonCompliantCount` = numbers of passing or failing device-category *checks*.
- **Impact:** not rendered by the current web pages (no consumer of `payload.identity` / `payload.devices` was found). It is still returned by `GET /v1/dashboard/:tenantId` and described in OpenAPI, so any API consumer or future widget receives invented user, admin and device counts.
- **Recommendation:** return `null` until the data comes from real sources (role assignments, managed devices).

### MOCK-14 (Low): Auvik config-backup fact is always Pass
- **Location:** bff/src/domain/fleet-devices/vendor-adapters.ts:821-843.
- **Evidence [V]:** any backup timestamp yields `status: "pass"`, while `recommendedValue` is "within 30 days".
- **Mitigation [V]:** `observedAt` is set to the backup time, so rollup-bridge's `isFactStale` (rollup-bridge.ts:154-160) and network-posture `CONFIG_BACKUP_MAX_AGE_DAYS` turn old backups into Review or stale. The raw fact row still says "pass".
- **Recommendation:** compute the status against the age threshold at ingest.

### MOCK-15 (Low): MeshAgent deploy scripts served with placeholders
- **Location:** bff/src/domain/remote-control/meshcentral.ts:161-162; route bff/src/routes/remote-control.ts:386-398 (no configured-check).
- **Evidence [V]:** when nothing is configured, the generated scripts contain `https://mesh.example.invalid` and `REPLACE_WITH_MESH_GROUP_ID`.
- **Impact:** an operator can download and push an installer script that cannot work.
- **Recommendation:** return 409 "MeshCentral not configured" when `meshcentralUrl` or `meshGroupId` is null.

### MOCK-16 (Low): Notification test-send uses a placeholder target
- **Location:** bff/src/routes/notifications.ts:100-104, 248-251; web/src/app/settings/notifications/page.tsx:88.
- **Evidence [V]:** when the target field is blank, the test goes to `portal-test@example.invalid` or `https://portal-test.example.invalid/notifications` rather than the configured channel target.
- **Impact:** [I] the result ("Delivered" or "Failed") says nothing about the real configured recipient. An SMTP relay that accepts the message would report "Delivered".
- **Recommendation:** default to the saved channel target, and refuse the test when none is configured.

---

## Verified clean (no finding)

- **501 / "not wired" responses:** users create/actions/patch, BEC remediate, MFA reset/TAP/actions, alert and incident actions, sharing-link removal, and domain check all throw 501 only when the dependency is undefined. Every one is wired in bff/src/app.ts (2202-2234, 2401, 2710). These are honest failures, not canned success.
- **`unavailable*` providers:** `unavailableTenantLicenses` (bff/src/adapters/standards.ts:263) is dead code, not wired. System timers carry no `unavailableReason`.
- **RMM vendor fixtures:** none. `createStubVendorAdapter` (bff/src/domain/fleet-devices/adapters.ts:121-170) returns empty lists and an "adapter configured" test message. It is used only when no `credentialStore` is passed. app.ts:1953-1955 always passes `credentialSecrets`, so production uses the live NinjaOne/Automate/Auvik adapters. Missing secrets throw ("credential secret not found"); they do not fall back to fixtures. `bff/src/adapters/__fixtures__/worker-stderr` and `db/src/fixtures/*.json` are not imported by runtime code.
- **DB migrations:** the INSERTs are schema_versions, `backup_config` defaults, `branding_config` default colours, built-in RBAC roles, and 0153 backfilling clients from *existing* tenants. No seeded tenants, findings, devices or users.
- **PowerShell collectors:** AST scan of every `CheckId` hashtable with a literal `'Pass'` found 70, all inside conditionals, with CurrentValue interpolated from tenant data. No TODO, stub or placeholder CurrentValue. MOCK-09 is the one fail-open found.
- **Module HTML report (assets/report-app.jsx):** no sample data. The "peer average" comes from Microsoft's `AverageComparativeScore`.

## Appendix: notable hits judged legitimate

| Hit | Location | Why legitimate |
|-----|----------|----------------|
| Demo datasets (3,930 + 367 lines, contoso/fabrikam `.example` data) | web/src/data/demo-dataset.ts, dashboard-demo.ts | Imported only by lib/demo-mode.ts (interceptor, opt-in) and dashboard pages under `searchParams.get("demo") === "1"`; always shown with a DemoBanner or DemoDataBanner (see MOCK-06/07 for leak caveats) |
| `DEFAULT_METRICS` with "—" values | web/src/components/dashboard/TenantMetricsGrid.tsx:31-38 | Empty-state dashes, not numbers |
| Framework, area and app-type catalogs (DEFENDER_SETUP_AREAS, intune-app-types, intune-policy-types, FEATURE_CATALOG, REPORTS, RULE_CONDITIONS, WRITE_GROUPS, ...) | web/src/components/*, bff/src/domain/* | Reference catalogs or UI options, not tenant data (MOCK-12 covers ID drift) |
| "Not yet supported in v1" Defender areas, Intune app types and policy kinds | DefenderStatusCards.tsx:217, AppUploadWizard.tsx:37-40, bff/src/domain/*-types.ts | Explicit, honest unsupported markers (structured 501) |
| `License pricing seed` CSV (E5 $57, etc.) | bff/src/domain/license-pricing-seed.ts | `seedLicensePricing` has no production call site (dead code); licences route reports "no pricing" for unpriced SKUs |
| Synthetic `POLICY-xxxx` finding | bff/src/domain/frameworks/rollup.ts:665-700 | Derived from real published-policy DB rows (approval and review dates) |
| `Math.random()` | compliance/dlp, labels, AddTenantWizard, LicenseAssignDialog, ApplyActionDialog, routes/messages.ts, message-trace.ts | Idempotency or request-ID generation only |
| `Get-Random` in group template deploy | workers/M365Portal.Workers/Deploy-GroupTemplate.ps1:290 | Name-collision suffix |
| contoso / example.com strings | Many `.EXAMPLE` comment blocks in workers and src/M365-Assess | Help text only |
| "sampled mailboxes" / "first 100 sites" Pass results | Get-ExoSecurityConfig.ps1:519; Get-SharePointSecurityConfig.ps1:1028,1070 | Real reads; the CurrentValue discloses the sample size |
| Report placeholders ("Findings are resolved when the report renders…") | bff/src/domain/reports/html.ts:219-486 | Honest empty-state text, not data |
| Network-posture manual attestation `status: "pass"` | bff/src/routes/network-posture.ts:221-231 | An operator-supplied attestation with expiry; provenance kept (`source`). Consider labelling it "attested" in the UI |
| Notification channel `.invalid` defaults | bff/src/routes/notifications.ts:100 | Reserved domains (MOCK-16 covers the UX gap) |

Scratch artifacts used for verification (not repo files): `docs/audits/2026-12-17/scan-pass.ps1`, `.../audit/pass-scan.txt`, `.../audit/demo-probe/` (transpiled resolver, probe.mjs, probe-out.txt).
