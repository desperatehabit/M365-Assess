# UI-OPS audit: Intune, Devices, Defender, Incidents/Alerts, Drift/Standards/Baselines, Templates, Scheduler/Scripts, Backup, Audit logs, Reports, Integrations, Logbook, Diagnostics

Auditor scope: portal/web/src/app routes listed in the brief, their components and lib API clients, BFF routes (portal/bff/src/routes, mounted from portal/bff/src/app.ts), adapters and workers.
Method: static read only. No dev server was started or called. "Verified" means confirmed by reading code on main @ 3df2ef98. "Inference" means likely but not proven by execution.

Paths below are relative to `C:\Projects\M365-Assess\portal\` unless stated.

---

## 0. Cross-cutting patterns (they cause many per-page findings)

1. **Page props used as test seams.** Many `page.tsx` default exports take props such as `fetcher`, `tenantId`, `templateId`, `githubEnabled`, `canWrite` and `onClone`. Next.js app router never passes these props, so the production page always runs on the defaults. As a result, some buttons are dead in production even though their tests pass, because the tests inject the props (verified: standards, drift, template library, integrations).
2. **No client-side RBAC gating.** Of the pages in scope, only `IntegrationCard` and `RemoteControlPanel` use `PermissionGate`. Every other write button (device wipe/retire, policy delete, schedule delete, script delete, baseline delete, etc.) is shown to every user. The server does enforce permissions; for devices this was verified in `app.ts:2725-2750` via `guardRoute`. `ApplicationsPage` documents "undefined permissions shows every action", and the page never passes permissions (`components/intune/ApplicationTable.tsx:322`, `app/intune/applications/page.tsx`).
3. **Two tenant-selection idioms.** The Intune pages use `RequireTenant` plus `useCurrentTenantId`. Defender, Incidents, Alerts, Drift, Standards alignment, Scripts and Audit-logs use `TenantHeaderControl`, a free-text tenant ID box with a Load button. `assignment-filters` and `policies/[kind]/[id]` render a bare "No tenant selected." instead.
4. **Silent truncation at 100 rows.** The BFF `DEFAULT_PAGE_LIMIT = 100` (`bff/src/pagination.ts:5`). Incidents, Alerts, Logbook, Generated Reports and Report Templates read `body.items` and ignore `nextCursor`, so anything after the first 100 is hidden with no indication.
5. **No sortable columns** in any table in scope. Grepping for `aria-sort`/`onSort`/`sortKey` returns nothing.
6. **Destructive actions often run without confirmation.** See UI-OPS-14.
7. **Error UX uses `window.alert` / `window.prompt`.** This happens in Scheduler, Scripts, Intune policy/app delete and Saved searches. It is not themeable, a typed confirmation inside `prompt()` is poor for accessibility, and a cancelled prompt cannot be told apart from an empty one.
8. **Modals are not accessible.** Most custom overlays lack `role="dialog"`, `aria-modal`, focus trapping and Escape-to-close. Only `components/intune/DetectedAppsDrawer.tsx` handles Escape.
9. **"CIPP" branding leaks into breadcrumbs.** `app/diagnostics/page.tsx:62` and `app/advanced/diagnostics/page.tsx:175` show "CIPP → Advanced → Diagnostics", even though the product is M365-Assess.
10. **Orphaned routes** (no nav entry or in-app link, outside tests): `/security/defender/setup`, `/advanced/diagnostics`, `/backup/settings`, `/templates/package`. `components/CloneToTenantDrawer.tsx` is not imported anywhere.

---

## 1. Per-page table

Backend column key: **Y** = route mounted and backed by a real worker or SQLite; **P** = partially (some actions 501, stub, or broken); **N** = not wired or broken.

| Route | Purpose | Actions present | Backend wired? | Issues |
|---|---|---|---|---|
| /intune/devices | Managed device list | Filters (platform, compliance, ownership, check-in, encrypted, search); row: View, Sync, Retire, Wipe, Fresh start, BitLocker key, Collect diagnostics | P: list, sync, retire and wipe are real workers (`invoke-device-action.ps1`, `invoke-device-wipe.ps1`); Fresh start is broken; Collect diagnostics is a no-op | 04, 05, 06, 07, 21 |
| /intune/devices/[deviceId] | Device detail | Tabs (Overview, Hardware, Software, Policies, Encryption, Actions); Reveal BitLocker; Reveal LAPS | Y (`get-managed-device.ps1`, `get-bitlocker-keys.ps1`, `get-laps-credentials.ps1`) | 08 (no device actions on the detail page; a null LAPS result shows nothing) |
| /intune/applications | App catalogue | Search, type/assigned filters, Detected apps drawer, Add app; row: View, Assign, Update, Clone to template, Delete (typed prompt), View detected | Y (win32/store only; other types counted as "unsupported") | 02-pattern, 21, 22 |
| /intune/applications/assign | Assign one app | Group/All users/All devices targets, intent, plan preview, apply | Y | 22 (group object-ID GUID entry, no picker) |
| /intune/applications/queue | Upload queue | Expand, Re-run, Assign | Y | none |
| /intune/applications/templates | App templates CRUD | Create/edit (JSON), delete (confirm) | Y | JSON-only editing |
| /intune/applications/upload | Add app wizard | Type, Source, Rules, Assignment, Confirm | P: Win32 and Store only; Office, Edge, MSP and Choco shown disabled ("Not yet supported", 501 server-side) | 17 |
| /intune/assignment-filters | Filters and filter templates | CRUD, deploy template, delete (typed prompt) | Y (`createAssignmentFilterRoutes`, `app.ts:2140`) | bare "No tenant selected." |
| /intune/autopilot | Autopilot devices | Search, open detail, Add devices | Y read and import | 18 (no delete, assign user, assign profile, sync or Autopilot reset) |
| /intune/autopilot/add | Import CSV of hashes | Wizard | Y (`import-autopilot-devices.ps1`) | none |
| /intune/autopilot/profiles | Deployment profiles and templates | CRUD, delete (typed prompt), template delete (confirm) | Y | none |
| /intune/cis-baselines | Intune CIS/STIG baseline packages, rollouts, drift, exceptions | Import package (paste JSON), inspect, delete, preview conflicts, deploy to pilot, advance, rollback, live drift sync, record readback (paste JSON), exceptions | P: live endpoints return 501 if no live worker (it is configured in `app.ts:1985`) | 14 (package delete and exception revoke unconfirmed), 22 (pilot group as free-text ID), 23 |
| /intune/enrollment | Enrollment profiles and templates | CRUD, typed delete | Y | none |
| /intune/policies/configuration, /compliance | Policy lists | Filter; row: View, Edit, Clone, Assign, Compare, Export, Delete (typed prompt), Clone to template; Create | Y for Windows only | 16 |
| /intune/policies/app-protection | App protection list | Same as above | N: list returns 501 ("not yet supported in v1"); nav still advertises it | 16 |
| /intune/policies/[kind]/[id] | Policy editor (new, clone, edit, assignments section) | Settings editor, assignments, save | Y for Windows config/compliance | none |
| /intune/policies/compare | Same-tenant compare | Pick right side, diff | P: cross-tenant compare returns 501 by design (`routes/intune-compare.ts:102`) | none |
| /intune/reusable-settings | Reusable settings and templates | CRUD, sync, delete (confirm) | Y (`sync-reusable-settings.ps1`) | none |
| /intune/status | App deployment and enrollment status | Tabs, state chips, paging | Y | none |
| /intune/templates | Policy template library (global) | Deploy (multi-tenant drawer), Edit, Clone, Export, Delete (confirm) | Y | no "Import JSON" or create-from-scratch, only clone/export |
| /devices/all | Unified fleet (Intune, RMM, agents), reconciliation, RMM connections, remote control | Add manual device, facts drawer, RMM dispatch, Connections tab (add, test, sync, toggle dispatch, scripts sync/approve), Remote control panel | P: vendor adapters are real HTTP (`domain/fleet-devices/vendor-adapters.ts`), but credentials cannot be entered (see 02); remote-control global config has no UI (03) | 02, 03, 14 |
| /devices/agents | First-party agents | Enrolment tokens, toggle role, Revoke, Promote pilot, publish release | Y | 14 (Revoke unconfirmed) |
| /devices/network | Network/hypervisor posture | Add device, scope, Run exposure scan (real TCP probe), accept exposure, boundary, firmware refs, import report, parse firewall config | Y | none major |
| /security/defender | Defender status cards | Load | Y (returns 200 per T-0849 sweep) | 03-pattern (manual tenant box) |
| /security/defender/setup | Deploy AV/EDR/ASR | Area select, scope, preview, apply, save-as-template | P: compliance, firewall and exclusions return 501 by design | 10 (orphan route) |
| /security/defender/vulnerabilities | TVM CVE list and affected devices | Filters, drill-through | **N**: worker calls the non-existent Graph `/v1.0/security/vulnerabilities` | 09 |
| /security/defender/onboarding | MDE onboarding coverage | Load | **N**: worker calls the non-existent Graph `/v1.0/security/mdeOnboardingState` | 09 |
| /security/defender/cve | CVE exceptions CRUD | Create, edit, delete (confirm) | Y (SQLite) | 09b (nav text says "CVE exposure across the fleet" but the page manages exceptions) |
| /incidents | Incident queue (tenant or all tenants) | Filters, select, bulk triage hand-off to detail | Y (Defender XDR; the test tenant returns 403 "not provisioned") | 13 (100-row truncation), 24 |
| /incidents/[incidentId] | Incident detail and triage | Assign, status, classify, comment, bulk | Y (`createIncidentsActionsRoute`, `app.ts:2907`) | none major |
| /alerts | Tenant Defender alerts and module check alerts | View detail, triage dialog (status, assign, comment, create incident) | Y | 13, 24 |
| /drift | Drift deviations | Refresh, Generate report, Edit template, **Run standard now**, row accept/override/deny/remediate, bulk | P: everything is wired except Run standard now, which is dead | 12 |
| /drift/report | Executive drift report | Load, Download PDF (via /v1/reports/render) | Y | none |
| /standards | Standards template list | **Create**, **Edit**, **Clone & edit** (all 404), Make copy, drift clone, convert, **Run now** (dead), **Set schedule** (fake), Delete (unconfirmed), Save to GitHub (toast) | P | 11, 12, 14 |
| /standards/[id]/edit | Template builder | Name, assign, add standards, save, make copy, unsaved-changes guard | Y | none major |
| /standards/alignment | Scorecard and per-tenant report | View switch, logs drawer, Run report (free-text template ID), compare | Y | 22 |
| /baselines | Baseline list and fleet overview | Add, Migrate from standards, Browse catalog, View/Edit, **Run now (toast-only)**, Delete (unconfirmed), Export, Make copy | P | 14, 15 |
| /baselines/[id]/edit | Baseline builder | Details, alerting toggle, stages, assignments, save | P: alerting flag is stored but appears unconsumed (inference) | 23 |
| /templates | Template library | Type filters, view, Export, **Clone (toast-only)**, Delete (confirm; shown to all users because `canWrite` defaults to true); Community source disabled | P | 15 |
| /templates/package | Package import/export | Import JSON bundle, list, export | Y | 10 (orphan) |
| /scheduler | Scheduled tasks and system timers | **Add task (404)**, View, **Edit (read-only)**, Run now (confirm), Enable/Disable, Clone, Delete (unconfirmed) | P | 01b, 14 |
| /scheduler/[id] | Task detail, history, parameters | Tabs only | Y read-only | 01b |
| /scripts | Custom scripts | New, Edit (versions), View versions, Enable/Disable, Alerts toggle, Run now (dry run only), **Delete (always 501)**, Save to GitHub (permanently disabled) | P | 19, 14 |
| /backup | Portal-config backups | New backup, Download, Restore wizard, Delete (confirm) | Y | 25 (portal config only, not M365 tenant config) |
| /backup/settings | Retention, replication, schedule link | Save | Y | 10 (orphan) |
| /audit-logs/manual | Unified audit search | Search, detail, Export CSV, Save search | Y | none |
| /audit-logs/searches | Saved searches | Run, Edit (prompt), Schedule (prompt asking for 6-field cron), Delete (confirm) | Y | cron typed into a `prompt()` |
| /audit-logs/directory | Directory audits | Category/date filters | Y | none |
| /audit-logs/coverage | Ingestion coverage | Gap links to remediation | Y | none |
| /audit-logs/exclusion-windows | Exclusion windows | Create (start < end) | Y | no edit/delete seen (not verified in depth) |
| /audit-logs/webhooks | Graph subscriptions | Renew, Recreate, **Delete (unconfirmed)**, Test | Y | 14 |
| /reports | Generated reports and templates | Download, bundle, Edit, Clone, **Delete (unconfirmed)**, **Generate (no tenant picker, no feedback)** | P | 13, 14, 20 |
| /reports/builder | Report builder | Save template, **Schedule (links to /schedules, which is 404)**, preview/PDF | P | 20 |
| /integrations | Connector registry | Enable, mapping JSON, Save, Test, Sync | **N**: `GET /v1/integrations` is not mounted, so the page errors | 01 |
| /logbook | Portal audit log | Filters, detail, CSV export | Y | 13 (first 100 only) |
| /diagnostics | Health card (/v1/health) | Refresh | Y | 26 (duplicate page, CIPP breadcrumb) |
| /advanced/diagnostics | Full diagnostics (/v1/diagnostics) | Refresh | Y | 10, 26 |

---

## 2. Findings

### UI-OPS-01: High. The Integrations page calls BFF routes that are not mounted, so the whole page fails
- **Location:** `web/src/app/integrations/page.tsx:86`; `web/src/components/IntegrationCard.tsx:6-15, 51, 288`
- **Evidence (verified):** the page fetches `GET /v1/integrations`, and each card uses `GET/PUT /v1/integrations/{kind}` and `POST .../test|sync`. Searching every `.ts` file under `bff/src` finds no `"/v1/integrations"` path and no `integrations/:kind` route. `IntegrationRegistry` (`bff/src/integrations/integration-registry.ts`) is only referenced by `github-routes.ts` and `psa-adapter.ts`, and `app.ts` imports neither `github-routes` nor the PSA adapter routes (it only imports `github-adapter` and `save-to-github`). The page therefore always lands in its error branch ("Loading integrations failed (HTTP 404)").
- **Also:** even if it were mounted, the card shows `secretRef` as read-only text (`IntegrationCard.tsx:370-376`). There is no field to enter or rotate a credential, and the card titles show the raw `kind` slug.
- **Recommendation:** mount a registry route (list, get/put config, test, sync), register the GitHub, PSA and CSP adapters, and add a write-only secret field that calls `credentialStore.writeSecret`, as `remote-control.ts:248-254` already does. Merge the RMM connections (now hidden under /devices/all → Connections) into this page so there is one place for external systems.

### UI-OPS-01b: High. Scheduler has no create or edit UI; "Add task" goes to a 404 and "Edit" opens a read-only view
- **Location:** `web/src/app/scheduler/page.tsx:226-237`; `web/src/app/scheduler/[id]/page.tsx:165-169`
- **Evidence (verified):** `onAddTask` navigates to `/scheduler/new`. That route is the `[id]` page, which fetches `GET /v1/schedules/new` and `/history`, so it fails with "Failed to load task". The `[id]` page has no `<form>`, `<input>`, PATCH or PUT. "Edit" goes to `?tab=definition` of the same read-only view. The only ways to make a task are Clone (which copies an existing one) and the API (`POST /v1/schedules` is mounted).
- **Impact:** report scheduling (EPIC-005 US-6), backup scheduling (backup/settings "links out" to the scheduler) and standards scheduling all depend on this.
- **Recommendation:** build a task create/edit form: name, type, target scope (tenant/group/all picker), command (validated against runnable job types), a 6-field cron builder with timezone and next-run preview, and a parameters JSON editor.

### UI-OPS-02: High. NinjaOne, ConnectWise Automate and Auvik credentials cannot be entered anywhere
- **Location:** `web/src/components/fleet-devices/AllDevicesConsole.tsx:826-857` (Add RMM or Network Connection form); `bff/src/routes/fleet-devices.ts:268`; `bff/src/domain/fleet-devices/vendor-adapters.ts:8, 48-55`
- **Evidence (verified):** the form only takes Vendor, Display name, Base URL and a "Secret Reference" string (placeholder `keystore://rmm/ninjaone-primary`). Vendor adapters resolve the actual JSON secret with `CredentialStore.readSecret(secretRef)` and throw "credential secret not found" if it is absent. No route writes a secret for RMM: `writeSecret` is only called from `credentials.ts` (tenant app credentials), `onboard.ts` and `remote-control.ts`. An operator must therefore put JSON into the OS credential store by hand before Test or Sync can work. The connections UI also lives under Devices → All → Connections, not under Integrations.
- **Recommendation:** add vendor-specific credential fields to the form (NinjaOne client ID/secret/region; Automate server, client ID, user and password or integrator token; Auvik user and API key, region). They should be write-only, stored with `writeSecret` under a generated ref, and support "Replace secret" and "Test before save". Gate the Connections tab with `PermissionGate`.

### UI-OPS-03: Medium. MeshCentral/RustDesk global configuration has no UI
- **Location:** `web/src/lib/remoteControlApi.ts:35-45` (`saveRemoteControlConfig`); `bff/src/routes/remote-control.ts:57, 248-254`
- **Evidence (verified):** `saveRemoteControlConfig` (PUT `/v1/admin/remote-control/config`, which accepts an inline `loginTokenKeySecret`) has no caller in `web/src`. Only `fetchRemoteControlConfig` is used, in `RemoteControlPanel.tsx:146`. The MeshCentral server URL, login-token key and RustDesk relay can only be set through the API.
- **Recommendation:** add an admin "Remote control" settings card (server URL, domain, write-only login token key, RustDesk ID server/relay/key, recording policy) behind `PermissionGate`, with a connection test.

### UI-OPS-04: High. Device "Fresh start" always fails validation
- **Location:** `web/src/components/devices/DeviceActionDialogs.tsx:116-117, 145-155`; `bff/src/routes/device-actions-destructive.ts:121-125`
- **Evidence (verified):** the dialog sets `needsReason = action === "retire" || action === "wipe"`, so Fresh start has no Reason field and sends `reason: ""`. The BFF requires a non-empty reason for every destructive action (`"reason is required"`, 400). The test only checks that the dialog renders (`DeviceActionDialogs.test.tsx:70`).
- **Recommendation:** include `fresh-start` in `needsReason`, add a wiring test that posts a fresh-start request, and offer the "keep user data" option that Graph `cleanWindowsDevice` supports.

### UI-OPS-05: Medium. "Collect diagnostics" button does nothing
- **Location:** `web/src/components/devices/DeviceTable.tsx:178-184`; `web/src/app/intune/devices/page.tsx:22-27, 74-84`
- **Evidence (verified):** the row button emits `collect-diagnostics`. `handleAction` only handles `view`, `bitlocker-key` and the `DIALOG_ACTIONS` set (sync, retire, wipe, fresh-start), so the click is silently ignored. The BFF action enums are `sync|retire` and `wipe|fresh-start`. There is no diagnostics route or worker.
- **Recommendation:** either hide the button or implement `createDeviceLogCollectionRequest` with a download of the resulting zip.

### UI-OPS-06: Medium/High. Device actions report success even when Graph failed, and the two-person approval path is unreachable
- **Location:** `web/src/app/intune/devices/page.tsx:89-107`; `bff/src/routes/device-actions-destructive.ts:110-150, 205-209`
- **Evidence (verified):** the destructive route returns HTTP 200 with `result: "failed"` when the provider fails, and it is designed to return `state: "pending-approval"` under a two-person rule. The page ignores the response body and always shows "`wipe` applied to <device>." Nothing exposes approve or reject: the only `pending-approval` consumer is `DeviceActionHistory.tsx`. Nothing can set `twoPersonRule` either: `SqliteDeviceActionPolicyRepository` is only constructed in `app.ts:2741` for `getPolicy`, and its upsert has no route.
- **Recommendation:** render the result state (Applied / Failed + error / Pending approval). Add a per-tenant device-action policy UI and an approval queue for pending wipes. Consider requiring two-person approval for bulk or MSP-wide wipes by default.

### UI-OPS-07: Medium. Device list refetches every Graph page on each search keystroke
- **Location:** `web/src/app/intune/devices/page.tsx:45-72`; `web/src/components/devices/DeviceFilters.tsx:59`
- **Evidence (verified):** `search` is a dependency of `load`. `load` loops over every cursor page (100 at a time) through a PowerShell worker, and the input has no debounce. `ApplicationsPage` has the same pattern (`ApplicationTable.tsx:616-640`).
- **Recommendation:** debounce by about 300 ms or search on Enter, cancel in-flight requests with AbortController, and paginate in the UI instead of draining every page.

### UI-OPS-08: Medium. Device detail page has no actions; key reveals have weak empty and error states
- **Location:** `web/src/app/intune/devices/[deviceId]/page.tsx:106-139`
- **Evidence (verified):** the detail page has only Reveal BitLocker and Reveal LAPS. Sync, Retire, Wipe, Fresh start and Rename are only on list rows. If LAPS returns `null` (no LAPS backup), nothing renders. There is no "No LAPS password found" message.
- **Recommendation:** add an action bar on the detail page that reuses `DeviceActionDialogs`, plus explicit "no key or no LAPS" messages.

### UI-OPS-09: High. Defender Vulnerabilities and MDE Onboarding pages cannot work: the workers call Graph segments that do not exist
- **Location:** `workers/M365Portal.Workers/Get-TvmVulnerabilities.ps1:247, 317` (`/v1.0/security/vulnerabilities`); `workers/M365Portal.Workers/Get-MdeOnboarding.ps1` (`/v1.0/security/mdeOnboardingState`); ticket `ISSUES/T-0849.md` (status `fixed-unverified`)
- **Evidence (verified):** the code still targets those URIs. The ticket's live sweep (2026-11-28) recorded 400 "Resource not found for the segment". TVM data lives in the Defender for Endpoint API (`api.securitycenter.microsoft.com` / `api.security.microsoft.com`: `/api/vulnerabilities`, `/api/machines/{id}/vulnerabilities`, `/api/machines` with `onboardingStatus`), not in Graph v1.0. Both pages are in the nav ("Vulnerabilities", "Defender onboarding").
- **Recommendation:** add an MDE API token path to the worker (resource `https://api.securitycenter.microsoft.com`, app permissions `Vulnerability.Read.All` and `Machine.Read.All`), or label the pages "Requires Defender for Endpoint API" and hide them until then. Show a specific empty state for "Defender XDR not provisioned" (403) rather than the raw error.
- **UI-OPS-09b (Low):** the nav label "CVE exposure: Exposure to tracked CVEs across the fleet" (`components/shell/AppNav.tsx:455-458`) does not match the page, which is CVE *exception* management. Vulnerabilities has no "Create exception" row action that links to `/security/defender/cve`, so a CVE ID has to be retyped.

### UI-OPS-10: Low. Orphaned pages are only reachable by typing the URL
- **Evidence (verified by grep of app/components, excluding tests):** there are no links to `/security/defender/setup`, `/advanced/diagnostics`, `/backup/settings` or `/templates/package`. Defender Setup is the only UI for deploying AV/EDR/ASR policy.
- **Recommendation:** add nav entries, or header buttons on the parent pages (Defender → "Deploy recommended policies", Backup → "Settings", Templates → "Packages").

### UI-OPS-11: High. Standards: Create, Edit and Clone-and-edit go to routes that do not exist
- **Location:** `web/src/app/standards/page.tsx:118, 207, 213`
- **Evidence (verified):** the only standards routes are `app/standards/page.tsx`, `app/standards/[id]/edit/page.tsx` and `app/standards/alignment/page.tsx`. The list navigates to `/standards/new`, `/standards/{id}` and (after clone) `/standards/{cloneId}`, and all three 404. The builder itself expects `/standards/new/edit` (it checks `templateId === "new"`, `[id]/edit/page.tsx:137`). "Make a copy" works because it uses `/edit`. The same bad pattern appears in `app/secure-score/[tenantId]/page.tsx:69` (outside this scope).
- **Recommendation:** change the targets to `/standards/new/edit` and `/standards/{id}/edit`, or add an `[id]/page.tsx` that redirects. Use `router.push` instead of `window.location.href`.

### UI-OPS-12: High. "Run now" on Standards and "Run standard now" on Drift are dead in production; Standards "Set schedule" writes a fake schedule ID
- **Location:** `web/src/app/standards/page.tsx:86-90, 156-177`; `web/src/app/drift/page.tsx:117-125, 204-216`; `bff/src/routes/standards-run.ts:308-312`
- **Evidence (verified):** both pages read `tenantId`/`templateId` from page props, which Next never supplies, so they are always `""`. Standards "Run now" always shows "Enter a tenant id before running a template." The standards page has no tenant input. Drift "Run standard now" always shows "needs a template id". `handleSetSchedule` posts `{ scheduleId: "schedule-enabled" }`. The BFF "links an existing schedule by id" without validating it, so the template looks scheduled but nothing runs. The list also hard-codes `lastRunAt: null` and `assignedTo: []` (`standards/page.tsx:71-82`), so the Assigned and Last run columns are always empty.
- **Recommendation:** read the tenant from `useCurrentTenantId()`/`RequireTenant`, add a template picker on Drift, replace the schedule toggle with a cron dialog that posts `{ cron, timezone }` (the BFF already supports this), and populate assignment and last-run data from the API.

### UI-OPS-13: Medium. Lists silently cap at 100 rows
- **Location:** `web/src/app/incidents/page.tsx:79-91`; `web/src/app/alerts/page.tsx:87-105`; `web/src/app/logbook/page.tsx:39` (the `nextCursor` type exists but is unused); `web/src/app/reports/page.tsx:71-76, 186-191`
- **Evidence (verified):** `DEFAULT_PAGE_LIMIT = 100` (`bff/src/pagination.ts:5`), and these clients return `body.items` only. For an MSP running the "all tenants" incident view, 100 is easily exceeded.
- **Recommendation:** add cursor paging ("Load more" or page controls) and show "showing N of M+".

### UI-OPS-14: Medium. Destructive actions without confirmation
- **Evidence (verified):**
  - Standards template delete: `standards/page.tsx:179-186`
  - Baseline delete: `baselines/page.tsx:213-219`
  - Scheduler task delete: `scheduler/page.tsx:192-199`
  - Script delete: `scripts/page.tsx:219-227`
  - Report template delete: `reports/page.tsx:~199-207`
  - Webhook subscription delete: `audit-logs/webhooks/page.tsx:68-69` (no confirm in `WebhooksTable.tsx` either)
  - Agent revoke: `components/fleet-devices/AgentsConsole.tsx:154-162`
  - Intune CIS baseline package delete and exception revoke: `IntuneBaselinesConsole.tsx:223, 417`
  - RMM script approval toggle and dispatch toggle (these change what can execute on endpoints): `AllDevicesConsole.tsx:292, 352`
- **Recommendation:** use a shared themed `ConfirmDialog` (typed confirmation for tenant-impacting actions) instead of none or `window.confirm`/`prompt`.

### UI-OPS-15: Medium. Toast-only buttons
- **Evidence (verified):**
  - Baselines "Run now" shows "Baseline runs are driven by the baseline system timer" (`baselines/page.tsx:473-481`).
  - Template Library "Clone" shows "Clone to tenant opens with the clone drawer (T-0765)." (`templates/page.tsx:271-278`). `components/CloneToTenantDrawer.tsx` exists but is not imported anywhere, and the BFF clone route is mounted (`app.ts:2664`).
  - Standards "Save to GitHub" is toast-only (hidden because `githubEnabled` defaults to false).
  - Scripts "Save to GitHub" is permanently disabled with the tooltip "Available in EPIC-039" (`scripts/page.tsx:396`).
- **Recommendation:** wire `CloneToTenantDrawer` into `/templates`, implement baseline run-now as a job enqueue (or remove the button), and hide the GitHub buttons until the integration is mounted (see 01).

### UI-OPS-16: Medium. Intune policies are Windows-only and App protection is a 501 page in the nav
- **Location:** `bff/src/routes/intune-policies.ts:189-196` ("supported kinds in v1: configuration (windows), compliance (windows)"); `components/shell/AppNav.tsx:318-321`; `components/intune/IntunePolicyTable.tsx:492-493`
- **Evidence (verified):** App protection always shows "App protection are not yet supported in v1" (also a grammar error). Config and compliance for iOS, Android and macOS are unsupported for both list and write.
- **Recommendation:** hide the nav item or show a designed "not yet available" state. Prioritise MAM (iOS/Android app protection) and macOS/iOS compliance, which most MSP tenants need.

### UI-OPS-17: Low/Medium. App upload shows four disabled app types (Office, Edge, MSP, Choco)
- **Location:** `components/intune/AppUploadWizard.tsx:37-40`; `bff/src/routes/intune-apps-queue.ts:196-201` (501)
- **Recommendation:** Microsoft 365 Apps and Edge are among the most common MSP deployments. Implement them (Graph `officeSuiteApp`, `windowsMicrosoftEdgeApp`) before the MSP/Choco wrappers, or hide them.

### UI-OPS-18: Medium. Autopilot device management is read and import only
- **Location:** `components/intune/AutopilotDevices.tsx:90-160`
- **Evidence (verified):** the only actions are open detail and Add (import). There is no delete (deregister), assign user, set group tag, assign profile, sync with Windows Autopilot service, or Autopilot reset.

### UI-OPS-19: Medium. Script Delete always fails with 501
- **Location:** `web/src/app/scripts/page.tsx:219-227`; `bff/src/routes/scripts.ts:388-398`
- **Evidence (verified):** the route throws 501 when `store.deleteScript` is undefined. `app.ts:1101` passes `SqliteCustomScriptRepository`, and the only `deleteScript` match in `bff/src` is the optional property in `routes/scripts.ts`, so the repository does not implement it. The UI shows `alert("Delete failed: Not Implemented")` with no confirmation first. Run now is dry-run only and needs a free-text tenant ID. There is no real run and no run history in the UI.
- **Recommendation:** implement soft delete in the repository (scripts referenced by schedules should be blocked or warned), add a confirm dialog, and add a gated "Run" (non-dry) with history.

### UI-OPS-20: Medium. Reports: "Schedule" links to a non-existent route; "Generate" has no tenant picker and no feedback
- **Location:** `web/src/app/reports/builder/page.tsx:32, 633-637` (`SCHEDULER_HREF = "/schedules?type=report"`; there is no `app/schedules` folder); `web/src/app/reports/page.tsx:220-229`; `bff/src/routes/report-templates.ts:567-590`
- **Evidence (verified):** Schedule leads to a 404. Generate posts with no body, so a template without a stored `tenantId` gets 400 `tenantRequired` (inference for built-in templates). On success nothing is shown and the Generated tab is not refreshed. Generated rows show raw tenant and template IDs rather than names.
- **Recommendation:** add a Generate dialog (tenant/client picker, format), a toast with a link to the queued job, auto-refresh, and a Schedule dialog that creates an EPIC-007 `report` schedule with EPIC-029 delivery recipients (email/Teams).

### UI-OPS-21: Medium. No client-side RBAC on high-privilege writes
- **Evidence (verified):** see pattern 2. Device wipe, retire and fresh start, BitLocker/LAPS reveal, policy delete and app delete are visible to read-only users. They get a 403 only after acting; the server-side guard is verified for devices.
- **Recommendation:** wrap write and reveal controls in `PermissionGate` (`Endpoint.Device.ReadWrite`, `Endpoint.DeviceKeys.Reveal`, etc.), and pass resolved permissions into `ApplicationsPage`/`IntunePolicyListPage`.

### UI-OPS-22: Medium. Raw-ID inputs where pickers are expected
- **Evidence (verified):**
  - App assignment requires the group object ID GUID (`AppAssignmentPanel.tsx:92`).
  - Intune CIS rollout requires a pilot group ID as free text (`IntuneBaselinesConsole.tsx:138, 633`).
  - Standards alignment "Run report" requires a template ID as free text (`standards/alignment/page.tsx:368-375`).
  - Defender, Incidents, Alerts, Drift, Scripts and Audit pages take a typed tenant ID (`TenantHeaderControl`).
  - Saved-search schedule asks for a 6-field cron in `window.prompt` (`audit-logs/searches/page.tsx:129`).
- **Recommendation:** use the existing `useResolvedDirectoryIds`/directory resolve API to build a group search picker; use template dropdowns, the tenant context, and a cron builder.

### UI-OPS-23: Low/Medium. Settings that are stored but probably never take effect, and paste-JSON workflows
- **Evidence:** the Baseline builder "Alert on stage drift (EPIC-029)" is persisted (`routes/baselines.ts:60, 368`), but no consumer of `alerting.enabled` was found in `bff/src` (inference; the file header says "stored, delivered later"). Intune CIS drift "Record Readback" requires pasting `Compare-IntuneBaselineDrift.ps1` output JSON (`IntuneBaselinesConsole.tsx:1001-1006`), although a live drift sync button exists.
- **Recommendation:** disable or label the alerting toggle until delivery is wired. Make live drift sync the primary path and the paste option an "Advanced / offline" choice.

### UI-OPS-24: Low. Defender XDR "not provisioned" 403 shown as a raw error
- **Location:** `incidents/page.tsx`, `alerts/page.tsx` (`throwApiError`)
- **Evidence:** there is no special handling. Per memory and T-0849 the test tenant returns 403 "Account is not provisioned".
- **Recommendation:** detect this code and show "Defender XDR is not provisioned for this tenant" with a link to the docs, and keep check alerts visible.

### UI-OPS-25: Info/gap. Backup covers portal configuration only
- EPIC-035 explicitly scopes backup to portal configuration. MSP admins coming from CIPP will expect tenant configuration backup and restore (Intune policies, CA, EXO/Defender policies, scheduled snapshots, per-item restore and diff). This should be called out in the UI subtitle and tracked as a separate epic.

### UI-OPS-26: Low. Duplicate diagnostics pages and CIPP branding
- `/diagnostics` (health from `/v1/health`) and `/advanced/diagnostics` (`/v1/diagnostics`) overlap. Only the first is in the nav, and both breadcrumbs read "CIPP → Advanced → Diagnostics".
- **Recommendation:** merge into one page (health summary plus detailed timers and workers) and fix the breadcrumb.

### UI-OPS-27: Low. Accessibility
- **Evidence (verified):** no sortable headers anywhere; overlays lack focus trap and Escape (alignment, drift, scripts, alerts, AllDevicesConsole); typed confirmations use `window.prompt`; status messages are mostly `role="status"`, but errors in Scheduler and Scripts use `alert()`. `AllDevicesConsole` and `NetworkPostureConsole` use the literal `#fff` against the "tokens only" rule. Each row action in the devices table is its own button, so there are seven buttons per row with no overflow menu, which makes keyboard tab order long.
- **Recommendation:** use a shared `DataTable` (sort, paging, column chooser, sticky header, row overflow menu) and a shared `Dialog` primitive.

---

## 3. Missing functions per area (versus specs and MSP admin expectations)

**Intune devices (EPIC-018)**
- Missing: restart/reboot, rename, Defender quick/full scan, Defender signature update, locate, lost mode (iOS), BitLocker key rotation, LAPS password rotation, Autopilot reset, collect diagnostics (button exists but is dead), delete stale device record, bulk actions (multi-select sync/retire), CSV export of the device list.
- BitLocker Search (SPEC §3.4 nav item: find a key by recovery key ID across devices) is absent.
- Two-person approval for wipe is modelled but cannot be configured or approved.
- No device actions on the detail page.

**Intune policies (EPIC-016)**
- Missing: non-Windows configuration/compliance, app protection (MAM), app configuration policies, Settings Catalog search for new policies (verify), import of policy JSON, cross-tenant compare (501 by design), assignment report (which devices/users get it), per-policy device status (succeeded/error/conflict).

**Apps and Autopilot (EPIC-017)**
- Missing: M365 Apps, Edge, MSP/Choco app types, winget update, app uninstall intent shortcuts, supersedence and dependencies, per-app install status drill-down from the list.
- Autopilot: delete, assign user, group tag edit, profile assignment, sync with the Autopilot service.

**Defender (EPIC-019)**
- TVM vulnerabilities and MDE onboarding need the MDE API (broken today).
- Missing: remediation activities and security recommendations, "create exception from CVE" link, device isolation, AV scan, collect investigation package, and policy deploy for firewall, exclusions and compliance (501).

**Incidents and alerts (EPIC-028)**
- Present: assign, status, classify, comment.
- Missing: tags, linked-alert/evidence/entity views (verify detail tabs), automated investigation status, pagination past 100, export, SLA/age column, and saved views per MSP technician.

**Scheduler and scripts (EPIC-007)**
- Missing: create/edit task UI, cron builder, run history filters, failure notifications per task.
- Scripts: real (non-dry) run, delete (501), parameters UI for runs, per-tenant run results, and GitHub sync.

**Reports (EPIC-005)**
- Missing: schedule (404), email/Teams delivery recipients, tenant/client picker on Generate, multi-tenant batch generate, report history filters, and pagination.

**Standards, drift and baselines (EPIC-008/009/010)**
- Broken: create, edit, run-now and schedule on standards; run-now on drift and baselines.
- Missing: assignment and last-run display, baseline drift alerts (stored, not delivered).

**Integrations (EPIC-041/045)**
- The registry page is broken.
- No credential entry for NinjaOne, Automate or Auvik, or for MeshCentral/RustDesk global config.
- PSA (ConnectWise/Autotask/HaloPSA) ticket sync and Slack/PSA notification channels are not mounted.

**Audit logs (EPIC-032)**
- Missing: themed scheduling of saved searches (cron in a prompt today), delete confirmation for webhooks, and edit/delete for exclusion windows (to verify).

**Backup (EPIC-035)**
- Tenant M365 configuration backup and restore is out of scope today and is the main MSP expectation gap.

---

## 4. UI enhancement ideas (per page or area)

- **/intune/devices:** a shared DataTable with sort, server paging and a column chooser; multi-select with a bulk action bar (Sync, Restart, Retire); compliance/encryption/stale chips as quick filters; a debounced search; a row overflow menu ("…") to replace the seven inline buttons; a "last action" status column; CSV export.
- **/intune/devices/[id]:** an action bar (Sync, Restart, Rename, Retire, Wipe, Fresh start, Collect diagnostics, Rotate LAPS, Rotate BitLocker); a timeline that merges action history and compliance changes; a "copy key" flow with an audit note.
- **Intune policies:** a platform selector with clear unsupported badges; an assignment summary column (groups, filters); a "deployed to N devices / errors M" status column; a JSON import button next to Export; a single "Deploy to tenants" call to action that reuses `IntuneDeployDrawer`.
- **Applications:** a group picker in Assign, inline install-status bars, and an "Update available (winget)" badge.
- **Autopilot:** row actions (assign user, group tag, delete), a bulk group-tag edit, and an import template download.
- **CIS baselines:** a rollout timeline visual (pilot → broad → complete), a group picker, typed confirm for rollback and package delete, and live drift sync as the primary path.
- **/devices/all:** move Connections to /integrations; give each vendor a card with a credential form, Test and Sync buttons and a last-sync badge; show "source coverage" (Intune / RMM / agent) per device as icons.
- **/devices/agents:** confirm on revoke; a release-publish wizard that verifies the SHA/signature format client-side; show the agent version distribution.
- **Defender:** a single Defender hub with tabs (Status, Setup, Vulnerabilities, Onboarding, Exceptions); a "Create exception" row action on vulnerabilities; exposure score and top recommendations; a tailored empty state for "MDE API not connected" or "XDR not provisioned".
- **Incidents/Alerts:** severity/age SLA chips, saved filters, keyboard triage (j/k, a = assign), "assign to me", Load more, CSV export, and an all-tenants roll-up with a tenant column and tenant filter.
- **Drift:** a template picker and tenant context instead of free-text props; a per-deviation diff view (current vs expected) with a one-click "remediate selected".
- **Standards:** fix the routes; show Assigned tenants and Last run/Result; a cron schedule dialog; a confirm on delete; open the builder in-app with `router.push`.
- **Baselines:** a real Run now (enqueue) or remove it; a confirm on delete; label the alerting toggle "delivery not yet enabled".
- **Template library:** wire `CloneToTenantDrawer`; derive `canWrite` from `/v1/me`; link to Packages; preview with diff against the tenant's current state.
- **Scheduler:** a create/edit form with a cron builder (human-readable preview, next five runs), a target picker, and command-specific parameter forms; replace `alert()` with inline errors; confirm on delete; history filtering.
- **Scripts:** confirm on delete and a working delete; run against tenant(s) with a parameter form; output history per run; a version diff view.
- **Reports:** a Generate dialog with a tenant/client picker, a toast linking to the job, auto-refresh, a Schedule dialog with recipients, tenant/template names instead of IDs, and pagination.
- **Integrations:** a mounted registry; per-connector forms with write-only secrets, Test, last sync and error log; an "Enabled" toggle behind `integrations.manage`.
- **Logbook:** paging, a date-range picker, and quick filters for "destructive actions" (wipe, delete, reveal key).
- **Diagnostics:** merge the two pages; drop the CIPP breadcrumb; add worker queue depth and a per-tenant credential health row.

---

## 5. Verification notes and limits

- Verified by code reading: every finding marked "verified", including route existence (`grep` over `bff/src`) and factory invocation in `app.ts`.
- Not executed: no live calls were made (the dev servers belong to the user). The Defender Graph 400s come from the T-0849 live sweep recorded in the ticket.
- Inferences: built-in report templates having a null `tenantId` (UI-OPS-20); baseline alerting not consumed (UI-OPS-23); exclusion-window edit/delete absence (not read in depth).
