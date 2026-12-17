# UI audit — Identity, Conditional Access, Tenants/Clients, Platform admin, Dashboards, App shell (prefix UI-ID)

Scope: pages listed in the brief plus the app shell (AppNav, TenantBar Client/Tenant selector, JobQueueTray, DemoBanner/DemoProvider).
Method: static read of `portal/web/src/app/**/page.tsx`, their components and `lib/*Api.ts`, traced to `portal/bff/src/app.ts` route mounting, `portal/bff/src/routes/*`, `portal/bff/src/adapters/*` and `portal/workers/**`. Nothing was run; dev servers were not touched.

Legend: **[V]** = verified by reading code (file:line given). **[I]** = inference (Graph/runtime behaviour or intent not executed here; needs a live check).

Mounting check [V]: every route module in `portal/bff/src/routes` except `template-builtin.ts` (a helper, not a route) is imported by `app.ts`. Every BFF path the audited web clients call exists in the route set, with one exception (UI-ID-07). So the gaps are mostly in the UI layer, not 404s.

---

## 1. Per-page table

| Route | Purpose | Actions present | Backend wired? | Issues |
|---|---|---|---|---|
| `/` | Redirect to /dashboard | — | n/a | — |
| `/dashboard` | Fleet dashboard (GET /v1/dashboard, run-artifact read model) | Search fleet, open tenant, New run, View demo (?demo=1) | Yes (SQLite read model from run artifacts) | 31 |
| `/dashboard/[tenantId]` | Per-tenant dashboard cards | Back, New run | Yes (GET /v1/dashboard/:id) | 31 |
| `/dashboard/custom` | Custom widget layout | Add/move/resize/remove widget, reset, save layout | Layout persisted; **widget bodies are placeholders** | 18 |
| `/users` | Tenant user list + lifecycle | Add user, Add bulk (CSV), filters (client-side), row: View, Reset pwd, Require pwd change, Revoke sessions, Disable/Enable, BEC, Offboard; bulk Disable, bulk Patch; disabled: Edit, Reset MFA, Manage licences, Delete | List/create/actions real (Graph workers). PATCH + bulk-patch routes exist but unused | 01, 02, 03, 04, 05, 22, 26, 27, 29, 33 |
| `/users/[id]` | User detail tabs | Tabs View/Edit/Exchange/OneDrive/BEC/CA; Run BEC, Remediate finding | BEC real; user load is broken (search by GUID) | 01, 06, 21, 34 |
| `/users/reports` | Inactive / guest / sign-in reports | Inactive-days threshold, Load reports | Yes (3 parallel full-directory worker runs) | 03, 27, 29 |
| `/users/templates` | User template CRUD | Add, Edit, Delete (confirm) | Yes (/v1/user-templates) | 19 (orphan), 02 (templates not applied on create) |
| `/offboarding` | Offboarding wizard + past jobs | Tenant, user multi-select, 4 toggles, mailbox access mode, confirm, run, per-step re-run | Yes (invoke-user-offboarding.ps1, Graph+EXO) | 08, 09, 27, 33 |
| `/identity/groups` | Group list | Search/filters, Add group, row: View(drawer), Edit, Members, Owners, GAL, Delivery, Delete(dialog), Convert(dialog w/ preview) | Yes (Graph + EXO workers) | 10, 11, 27, 28 |
| `/identity/groups/new` | Create group | GroupForm create | Yes (Set-Group: Graph or EXO by type) | — |
| `/identity/groups/[id]/edit` | Edit group | GroupForm edit | Graph PATCH only | 10, 28 |
| `/identity/groups/[id]/bulk` | Bulk members/owners | Add/remove, CSV upload, plan, confirm | Yes (group-membership-bulk.ps1) | — |
| `/identity/groups/usage` | Group usage report | Inactivity window select, Refresh | Yes (get-group-usage.ps1) | 35 (no export / no actions) |
| `/identity/group-templates` | Group template CRUD + deploy | Create, Edit, Deploy wizard, Delete (confirm) | Yes | 23 (delete errors unhandled) |
| `/auth-methods` | Auth methods policy presets + registration campaign | Preset select, Preview diff, Apply (confirm checkbox), campaign save | Yes (GET/PUT routes) | 22, 36 |
| `/mfa-report` | MFA coverage + per-user actions | Filters, Reset MFA (single/bulk), TAP, Send push (single/bulk), Default method | Yes; push endpoint questionable | 13, 27 |
| `/roles` | Entra role assignments, PIM, PIM settings templates, **portal RBAC roles** | Filters (server-side per keystroke); row View/Activate/Extend (no handler), Remove (disabled); templates Compare/Clone/Delete | Reads real; writes mostly absent in UI | 12, 14, 15, 24, 30 |
| `/jit-admins` | JIT grants + templates + PIM schedule request | New grant, Revoke, Extend, Request activation, template CRUD | Yes (new-jit-grant.ps1, new-pim-request.ps1) | 15, 24 |
| `/gdap` | GDAP relationships | Sync from Partner Center | Only when env `M365_BFF_GDAP_PARTNER_TENANT_ID` set; otherwise 404 → "disabled" screen | 16 |
| `/tenant/conditional-access/policies` | CA policy list | Add policy, Deploy from template, Assess coverage, row View(drawer), Edit, Clone (**no-op**), Enable/Disable, Report-only, Delete (typed-name prompt) | Yes (set-ca-policy.ps1) | 07b, 17, 25, 29 |
| `/tenant/conditional-access/policies/[id]` | CA editor (new/edit) | Users/apps/client apps/sign-in risk, grant controls, Preview plan, Save | Yes; editor covers subset of CA schema | 20 |
| `/tenant/conditional-access/named-locations` | Named locations CRUD | Create/edit/delete (confirm), shows referencing policies | Yes | 19 (orphan) |
| `/tenant/conditional-access/report-only` | Report-only impact | Refresh | Yes (get-ca-report-only.ps1) | — |
| `/tenant/conditional-access/templates` | CA templates | Deploy drawer (plan→apply), Clone, Export, Delete (confirm); View/Edit **no-op**; no Create | Yes (/v1/ca-templates*) | 17 |
| `/tenant/conditional-access/coverage` | Coverage & change history | Tabs, Refresh | Yes (get-ca-coverage / get-ca-history) | — |
| `/tenants` | Tenant registry | Add tenant, View, Test connection, Exclude/Include, Remove (confirm) | Yes | 23, 29 |
| `/tenants/new` | Add-tenant wizard | Resolve, consent/onboard, test, link to Client | Yes (onboard.ts, onboard-tenant.ps1) | 37 |
| `/tenants/[id]` | Tenant detail | Test connection; tabs Overview/Environment/Access (grant/change/disable write access, Power BI check)/Groups/Variables/History | Mostly yes; **Groups tab hits wrong API** | 07 |
| `/tenant-groups` | Tenant groups (static/dynamic) | Create (static/dynamic rule), Preview members, Delete; Edit / Edit Membership **no handler** | CRUD routes exist; preview called at wrong path | 07c, 23 |
| `/tenant/reports/license` | Licence consumption | View users (link), Assign/Unassign **permanently disabled** | Read yes; assign/remove routes + worker exist but UI not wired | 05, 19 |
| `/tenant/reports/license/optimization` | Unused/overused licences | Inactivity days, Reload | Yes | 19 (orphan) |
| `/tenant/reports/license/pricing` | Pricing (PermissionGate) | Edit price rows | Yes | 19 (orphan) |
| `/tenant-administration/alerts` | Alert rules | Tabs config/snoozed/events; row View, Edit (**toast only**), Clone, Enable/Disable, Delete (**no confirm**), Test (dry run); Add alert (**toast only**) | Yes (/v1/alert-rules*) | 17, 24 |
| `/tenant-administration/alerts/builder` | Alert rule builder | Conditions, channels, script, Save | Yes (POST /v1/alert-rules) | 19 (orphan, unreachable from Add alert) |
| `/settings` | App settings (General/Security keys) + handoff tabs | Save | Yes (/v1/settings) | 32, 38 |
| `/settings/branding` | Branding edit/preview/upload | Preview, Upload, Save | Yes | — |
| `/settings/features` | Feature flags | Toggle (optimistic) | Yes (API) — nav claim false | 39 |
| `/settings/notifications` | Delivery channels | Save, Test-send per channel | Yes; PSA/Slack return "not supported" by design | 40 |
| `/preferences` | Per-user prefs | Theme/density/text scale, page size, view mode, bookmarks, portal links, Save | Saved via /v1/preferences; most fields consumed nowhere | 41 |
| `/variables` | Global variables | Add, Delete (confirm) | Yes; PATCH route exists but no Edit in UI | 23, 42 |
| `/portal-users` | Portal identities (PermissionGate) | Add, change role, edit scope, Disable, Remove (**no confirm**) | Yes | 24 |
| `/api-clients` | API clients | Add, Edit, Rotate secret (**no confirm**), Enable/Disable, Delete (confirm) | Yes | 24 |
| `/api-docs` | OpenAPI viewer | Links to json/yaml | Yes | 43 |
| `/domains` | Tenant domains | Add (wizard), Verify, Set default, Remove (**no confirm**), Check DNS (result discarded), View (→ /tools/domain-check) | Yes | 19, 24, 44 |
| `/domains/analyser` | DNS analyser + history | Run | Yes | 19 (orphan) |
| `/clients` | MSP Clients list | Search, Select active, Archive (confirm), Add | Yes (/v1/clients*) | 29 |
| `/clients/new` | Create client | Form, link tenants | Yes | 29 |
| `/clients/[id]` | Client hub | Profile save, link/unlink tenants (confirm), primary, framework scope save/reset, agents tokens, quick links | Yes | 29 |
| Shell: AppNav | Grouped nav with filter, Ctrl+K | — | n/a | 19, 39, 45 |
| Shell: TenantBar | Client selector + enclave sub-selector + tenant selector + Demo toggle | — | /v1/tenants?limit=200, /v1/clients | 29, 46 |
| Shell: JobQueueTray | Floating job queue | Minimise, Cancel | GET /v1/jobs (run queue only) | 47 |
| Shell: DemoBanner/DemoProvider | Global demo mode | Exit demo | Client-side fetch interceptor | 30b (see UI-ID-30) |

---

## 2. Findings

### UI-ID-01 — High — User detail page cannot load users by id
- Location: `portal/web/src/app/users/[id]/page.tsx:93-97`; worker search `portal/workers/M365Portal.Workers/Get-TenantUsers.ps1:474-479`.
- Evidence [V]: the page loads the user with `listTenantUsers(tenant, { search: userId, limit: 100 })`. The worker's search matches only `displayName + userPrincipalName`, never the object id. Every link into this page passes the object id (`/users/${user.id}?tab=bec` from `app/users/page.tsx:164`). With no match the page shows "User … was not found". If the search did return rows, `page.items[0]` is used as a fallback, so the page could show the **wrong user**.
- Recommendation: add `GET /v1/tenants/:tenantId/users/:userId` (Graph `/users/{id}`), or make the worker match `id`. Remove the `items[0]` fallback.

### UI-ID-02 — High — The one-time password for a new user is discarded
- Location: `portal/web/src/app/users/page.tsx:225-252`; `portal/web/src/lib/usersApi.ts:55-61`; BFF `portal/bff/src/routes/users.ts:625`; worker `New-TenantUser.ps1:227-229`.
- Evidence [V]: the worker generates a password when none is supplied. The BFF returns `password` on each create row. The web type `UserCreateRowResult` has no `password` field, and `handleCreate`/`handleBulkCreate` never show one. The operator never sees the initial credential, so the new user cannot sign in until someone resets the password. The Add-user dialog also has no password, licence, group or template fields, even though the CSV path accepts licences and groups and user templates exist.
- Recommendation: surface the per-row one-time password in the same one-time banner used by Reset password, and add licence/group/template pickers to Add user.

### UI-ID-03 — Medium — Users, MFA, offboarding and reports read only the first 100 rows; every read enumerates the whole directory
- Location: `app/users/page.tsx:126`, `app/users/reports/page.tsx:77-79`, `components/offboarding/OffboardingWizard.tsx:46`, `app/mfa-report/page.tsx` (no cursor passed), `lib/mfaApi.ts:51`; worker `Get-TenantUsers.ps1` (pages `/v1.0/users?$top=999` to completion on every call).
- Evidence [V]: `nextCursor` is never followed and there is no "Load more" or pager. Search and filters on `/users` are client-side over those 100 rows, so in a tenant with more than 100 users, searching for user #101 returns "No users found". The reports page starts 3 full-directory enumerations in parallel per click.
- Recommendation: pass search and filters to the server (the route already supports `search,status,type,license,mfaState,department`), add cursor paging, and cache the directory snapshot per tenant for a short TTL.

### UI-ID-04 — High — "Bulk patch" from Users is a dead end
- Location: `app/users/page.tsx:221-223`; `app/users/reports/page.tsx` (never reads `bulkPatch`); BFF `POST /v1/tenants/:tenantId/users/bulk-patch` (`routes/users.ts:860`).
- Evidence [V]: the bulk action navigates to `/users/reports?bulkPatch=…`, which ignores the parameter and shows the reports page. The SPEC §3.3 patch wizard does not exist, although the BFF route and the `set-tenant-user-properties.ps1` worker do.
- Recommendation: build the patch wizard (select properties → values → plan/diff → apply) against `bulk-patch`.

### UI-ID-05 — High — Licence, MFA-reset and edit actions are disabled although their backends exist
- Location: `components/users/UsersTable.tsx:306,318,319,322`; `components/licensing/LicenseTable.tsx:239-257`; unused `components/licensing/LicenseAssignDialog.tsx` (imported nowhere).
- Evidence [V]:
  - Users "Reset MFA" says "arrives with EPIC-012", but `/v1/tenants/:t/users/:u/mfa/reset` is mounted and used by `/mfa-report`.
  - "Manage licenses" and the licence page's Assign/Unassign say "arrives with T-0648", but `/licenses/assign` and `/licenses/remove` plus `update-user-license.ps1` exist.
  - "Edit" is disabled while `PATCH /v1/tenants/:t/users/:u` is mounted.
  - "Delete" has no backend.
- Recommendation: wire Reset MFA (reuse `ResetMfaDialog`), Manage licences (reuse `LicenseAssignDialog`), and single-user Edit to the existing routes. Add delete and restore (the worker already supports `restore`).

### UI-ID-06 — Medium — User detail tabs are mostly placeholder prose
- Location: `components/users/UserDetailTabs.tsx:138-185`.
- Evidence [V]: the Edit, Exchange, OneDrive and Conditional Access tabs render a sentence saying the feature "lives elsewhere" or "arrives with a later ticket". The page has no lifecycle actions: you must go back to the list to reset a password. It does not show group membership, licences/service plans, devices, sign-in logs, auth methods or mailbox settings.
- Recommendation: make the detail page the hub for a user — action bar, Groups, Licences, Auth methods (from the MFA routes), Devices, Mailbox (from the mailbox routes), and recent sign-ins/audit.

### UI-ID-07 — High — Tenant detail "Groups" tab calls the Entra groups endpoint
- Location: `app/tenants/[id]/page.tsx:254` (`fetch(/v1/tenants/${tenantId}/groups)`), heading "Assigned Tenant Groups" at `:506`.
- Evidence [V]: `/v1/tenants/:tenantId/groups` is the EPIC-014 Entra group list (`routes/groups-list.ts:11`), a live Graph/EXO worker run, not tenant-group membership (`/v1/tenant-groups/*`). The tab shows Entra security/M365 groups labelled as portal tenant groups, with `kind` undefined. The call is also awaited during `loadData`, so a slow group enumeration delays the whole tenant page.
- Recommendation: derive membership from `GET /v1/tenant-groups` (filter by member) or add `GET /v1/tenants/:id/tenant-groups`, and load tabs lazily.

### UI-ID-07b — Medium — Tenant-groups "Preview" calls a non-existent path and invents success
- Location: `app/tenant-groups/page.tsx:161-173`; BFF `routes/tenant-groups.ts:32,522-524` (`GET /v1/tenant-groups/:id/preview`).
- Evidence [V]: the UI sends `POST /v1/tenant-groups/preview`. No such route exists: it matches `/:id` with id "preview", which has no POST. On a non-OK response the UI shows "Preview calculated: Rule evaluated successfully.", and on an exception it shows "Preview calculated against local tenant cache." Both are fabricated. Preview of an unsaved rule in the create modal cannot work against an id-based route at all.
- Recommendation: add a POST preview-by-filter route or call `GET /:id/preview` for saved groups, and show real errors.

### UI-ID-07c — Medium — Tenant-groups Edit and Edit Membership have no handler
- Location: `app/tenant-groups/page.tsx` around `:350-356` (buttons without `onClick`).
- Evidence [V]: both buttons render and do nothing. Static groups therefore can never get members, although `POST/DELETE /v1/tenant-groups/:id/members[/:tenantId]` and `PATCH /:id` exist.
- Recommendation: add an edit drawer (name, rule) and a member picker.

### UI-ID-08 — High — Offboarding "Mailbox access" grants nothing and has no delegate picker
- Location: `components/offboarding/OffboardingWizard.tsx` (mailbox-access radios + Automap); worker `Invoke-UserOffboarding.ps1:124-126,247-248`.
- Evidence [V]: the worker docs say the access grant is "recorded on the result for verification". The step only stores `{mode, automap}` in the result object. No `Add-MailboxPermission`/`Add-RecipientPermission` call is made, and the UI has no field for who should receive access. The operator believes a manager was given access; nobody was.
- Recommendation: add a trustee picker and implement the grant in the convert-mailbox step, or remove the control.

### UI-ID-09 — Medium — Offboarding misses most SPEC options and ignores the `?userId=` preselect
- Location: `app/offboarding/page.tsx:42-46`; `OffboardingWizard.tsx:127-131,303-307,341`.
- Evidence [V]:
  - The project uses Next `^16.3.6`, where page `searchParams` is always a Promise. The page discards a Promise, so `preselected` is always empty and the Users row action "Offboard" (`/offboarding?userId=…`) preselects nothing.
  - Only 4 toggles exist (disable sign-in, remove licences, convert to shared, remove groups). SPEC §3.4 lists ~18: revoke sessions, reset password, hide from GAL, remove inbox rules, remove mobile devices, remove MFA, OneDrive/sharing-link handling, OOO, forwarding, delete user, and others. "Delete user" is permanently disabled.
  - Templates are only counted ("defaults available from N templates") and never applied.
  - The user picker is an unsearchable checkbox list of the first 100 users.
- Recommendation: `use(searchParams)`, apply template defaults, add the missing steps (most map to existing workers: revoke via invoke-user-action, MFA reset, mailbox settings, device actions), and add a searchable user picker.

### UI-ID-10 — High [I] — Group edit, delete and convert use Graph for mail-enabled groups; convert offers conversions Graph does not allow
- Location: `portal/workers/M365Portal.Workers/Set-Group.ps1:325-391,776-806`; UI options `app/identity/groups/page.tsx:21-27`.
- Evidence [V]: create routes distribution and mail-enabled security groups through EXO (`New-ExchangeMailGroup`). Edit, delete and convert always use Graph `PATCH`/`DELETE /v1.0/groups/{id}`. Convert PATCHes `groupTypes`, `mailEnabled` and `securityEnabled`.
- Inference [I]: Graph rejects updates and deletes of distribution and mail-enabled security groups. Graph also does not allow changing `mailEnabled`, or adding/removing `Unified`, on existing groups. Only static↔dynamic (`DynamicMembership`) is supported. Expect 400s for most of the five offered target types, and for edit/delete of DLs.
- Recommendation: route DL/MESG edit and delete through `Set-DistributionGroup`/`Remove-DistributionGroup`. Limit Convert to the supported paths: static↔dynamic, and DL→M365 via the EXO upgrade cmdlet. Hide invalid targets per source type.

### UI-ID-11 — Medium — Group row actions ignore group type; the list renders every group at once
- Location: `components/groups/GroupsTable.tsx:355-425`; `lib/groupsApi.ts:159-188`.
- Evidence [V]:
  - Eight buttons render for every row regardless of type: GAL and Delivery on non-mail security groups, Manage members on dynamic groups (which Graph rejects [I]), and Convert everywhere.
  - `listAllGroups` loads up to 20,000 groups into one unpaginated table.
  - The edit page and `getGroup` page through the whole list to find one group, because there is no single-group read.
  - There is no bulk selection and no export.
- Recommendation: gate actions by `group.type`/`isDynamic`, put them in an overflow menu, virtualise or paginate, and add `GET /groups/:id`.

### UI-ID-12 — High — Roles: dead buttons, and every keystroke starts a PowerShell worker
- Location: `components/roles/RolesAssignmentsTable.tsx:185` (search `onChange` → state), `:169-171` (effect re-fetches on every filter change), `:294-321` (View/Activate/Extend buttons with no `onClick`; Remove permanently disabled); adapter `bff/src/adapters/roles.ts:55,62` (no cache).
- Evidence [V]: each character typed in search, role, principal or scope runs `get-role-assignments.ps1`/`get-pim-assignments.ps1` live, with no debounce and no cache. View, Activate and Extend do nothing.
- Inference [I]: given the one-host-per-tenant worker pool, typing a name can queue many tenant jobs and stall other pages for that tenant.
- Recommendation: debounce (or filter client-side after one fetch), cache per tenant, and wire Activate (POST `/pim/requests`), Extend, and Remove (needs a write route).

### UI-ID-13 — Medium [I] — MFA "Send push" calls a Graph endpoint that probably does not exist
- Location: `portal/workers/M365Portal.Workers/Invoke-MfaAction.ps1:139` (`POST /v1.0/users/{id}/authentication/microsoftAuthenticatorMethods/{id}/push`); UI `app/mfa-report/page.tsx` (single and bulk push).
- Evidence [V]: that is the URL used. [I]: Microsoft Graph has no public API to send an ad-hoc Authenticator push, so this likely 404s or 400s. Bulk push also loops sequentially from the browser and only counts failures.
- Recommendation: verify against the live test tenant. If it fails, remove the action or replace it with a supported flow (TAP, or require re-registration).

### UI-ID-14 — Medium — PIM settings templates cannot be applied, created or edited
- Location: `components/roles/PimSettingsTemplatesTab.tsx` (rendered actions Compare, Clone, Delete only; header comment promises Edit/Apply); `lib/rolesApi.ts:213,261` (`updatePimSettingsTemplate`, `applyPimSettingsTemplate` unused).
- Evidence [V]: `POST /v1/pim-settings-templates/:id/apply` and `set-pim-role-settings.ps1` exist with no UI. The only way to create a template is to clone one.
- Recommendation: add Create/Edit and an Apply dialog (target roles → compare → confirm).

### UI-ID-15 — Medium — PIM requests can be submitted but never listed or approved
- Location: `components/roles/ScheduleRequestDialog.tsx:114`; BFF `/v1/tenants/:t/pim/requests` (GET), `/pim/requests/:id/transition`.
- Evidence [V]: no web code calls the list or transition routes. A request answered "pending" is never visible again, yet the nav describes JIT as "requests and approvals". Also, `+ Request Activation` on `/jit-admins` does nothing when no tenant is selected (`app/jit-admins/page.tsx:135`).
- Recommendation: add a Requests tab with approve/deny/cancel, and disable the button with a reason when no tenant is selected.

### UI-ID-16 — Medium — GDAP page misreports its state and invents status values
- Location: `app/gdap/page.tsx:95-104,141-160,237,241`; BFF `app.ts:2093-2100`, `config.ts:72,201`.
- Evidence [V]:
  - The "disabled" screen tells the user to "configure the GDAP feature flag", but enablement is the env var `M365_BFF_GDAP_PARTNER_TENANT_ID`, not a `/settings/features` flag.
  - Any non-404/501 error (403, 500) is treated as enabled with an empty list ("No GDAP relationships discovered yet").
  - Null `delegatedPrivilegeStatus` and `cpvConsentState` are rendered as "active", which fabricates healthy state.
  - The subtitle promises "approved security roles", but no roles column exists.
- Recommendation: show the real configuration hint and errors, render unknown as "Unknown", and add role/expiry columns, expiring-soon highlighting and links to the tenant.

### UI-ID-17 — Medium — Buttons that are no-ops or only show a toast
- Locations [V]:
  - CA policies "Clone": `components/conditionalAccess/CaPolicyTable.tsx:616` → `app/tenant/conditional-access/policies/page.tsx:43-91` has no `clone` branch.
  - CA templates "View" and "Edit": `CaTemplateTable.tsx:198-208` → `app/tenant/conditional-access/templates/page.tsx:47-71` handles only clone and delete. "Create template" is never shown because `onCreateTemplate` is not passed.
  - Alert configuration "Add alert" only sets a notice "Opening the alert builder…" and does not navigate (`app/tenant-administration/alerts/page.tsx:461`). "Edit" only sets "Editing X." (`:529`).
  - Roles View/Activate/Extend (UI-ID-12) and tenant-groups Edit/Edit Membership (UI-ID-07c).
  - Users "View" row action: `onView={() => undefined}` (`app/users/page.tsx:327`). The detail drawer does not exist and the action does not navigate to `/users/[id]`.
  - CA "View change history" is declared as a row action (`CaPolicyTable.tsx:17`) but not rendered.
- Recommendation: wire each button, or remove it. Add a lint rule or test that fails on `<button>` without `onClick` or `type="submit"`.

### UI-ID-18 — Medium — Custom dashboard widgets show no data
- Location: `components/dashboard/CustomDashboard.tsx:511-535`.
- Evidence [V]: each placed widget body renders "{widgetName} Content" plus its description. The page is a layout editor with no data binding, even though `/v1/dashboard/:tenantId` already returns the same card data used by `/dashboard/[tenantId]`.
- Recommendation: reuse the card components from `/dashboard/[tenantId]` keyed by widget id.

### UI-ID-19 — Medium — Pages with no nav entry and no inbound link
- Evidence [V] (grep for inbound hrefs):
  - `/users/templates` — the user template manager; the Add-user flow does not use templates.
  - `/tenant/conditional-access/named-locations` — SPEC US-4; missing from the Conditional Access nav group.
  - `/tenant-administration/alerts/builder` — the only way to create an alert rule, but "Add alert" does not link to it.
  - `/domains/analyser` — the Domains "View" action goes to `/tools/domain-check` instead.
  - `/tenant/reports/license/optimization` and `/tenant/reports/license/pricing`.
  - Reachable only from a parent page (acceptable): `/identity/groups/new`, `/tenants/new`, `/clients/new`.
  - Nav → missing page: none. `/frameworks/cis-controls-v8` resolves through `frameworks/[frameworkId]`.
- Recommendation: add nav items (CA → Named locations; Users → User templates; Licensing → Optimization and Pricing as sub-tabs), and link Add alert to the builder and Domains View to the analyser.

### UI-ID-20 — High [I] — The CA policy editor covers only part of the schema; editing may wipe conditions
- Location: `components/conditionalAccess/CaPolicyEditor.tsx:226-243`; worker `Set-CaPolicy.ps1:197-209,253-255`.
- Evidence [V]: the save payload contains only `users`, `applications`, `clientAppTypes`, `signInRiskLevels`, grant `operator` and `builtInControls`. The editor has no UI for platforms, locations, user risk, device filters, authentication strength, terms of use or session controls (`grep -c session` = 0). The worker merges at the top level only, so `conditions` from the editor replaces the existing `conditions` object, and that object is PATCHed to Graph.
- Inference [I]: editing a real policy that uses locations, platforms, user risk or device filters will drop those conditions or fail validation. Editing a policy with authentication strength or session controls may also change its grant semantics.
- Recommendation: until the editor is complete, deep-merge with the live policy and send only the changed sub-properties. Show a read-only notice listing unsupported conditions, and block save if any are present. Add the missing editors.

### UI-ID-21 — Low — Tabs lack ARIA semantics; dialogs lack focus management
- Evidence [V]:
  - Tabs are `<button>`s inside `<nav>` with no `role="tablist"`, `aria-selected` or `tabpanel` (`app/roles/page.tsx:86`, `app/jit-admins/page.tsx`, `app/tenants/[id]/page.tsx:324-373`, `app/tenant/conditional-access/coverage/page.tsx`).
  - `UserDetailTabs.tsx:109-118` uses `role="tab"` without a `tablist`.
  - Users Add/Bulk dialogs (`app/users/page.tsx:335-384`) and the group convert dialog set `role="dialog" aria-modal` but have no focus trap, no Escape handling and no initial focus. Inputs use placeholder-only labels (aria-label present).
  - Native `alert`/`confirm`/`prompt` are used ~25 times in the audited pages; CA delete uses a `prompt()` typed-name confirmation.
  - About 247 hex colour fallbacks exist in groups/CA components (e.g. `#6b7280`, `#dc2626`), against the "report tokens only" rule.
- Recommendation: use a shared Tabs/Dialog/ConfirmDialog primitive.

### UI-ID-22 — Medium — Write controls are almost never gated with PermissionGate
- Evidence [V]: `PermissionGate` is used only on portal-users, api-clients, roles editor, license pricing, alert builder, runs, remediation, SSP, frameworks and cis-benchmark. On users, groups, CA, MFA, auth-methods, JIT/PIM, tenants, tenant-groups, variables, domains and settings, write buttons show for every caller. `AuthMethodsPolicyEditor`/`RegistrationCampaignPanel` default `hasPolicyPermission = true` and the page never passes a real value.
- Inference [I]: the BFF enforces permissions (403), so this is UX, not an authorisation bypass. Operators still discover their limits by failure.
- Recommendation: wrap write actions in `PermissionGate` with the route's permission (e.g. `Identity.User.ReadWrite`).

### UI-ID-23 — Medium — Write failures are silent
- Evidence [V]:
  - `app/tenants/page.tsx:86-91,103` (Exclude PATCH and DELETE).
  - `app/tenant-groups/page.tsx:152` (DELETE).
  - `app/variables/page.tsx:149` (DELETE).
  - Each `fetch` ignores `res.ok` and just reloads, so a 403/409 looks like success.
  - Group-templates delete (`app/identity/group-templates/page.tsx` `handleDelete`) and create/update throw unhandled rejections with no UI error.
  - "Test connection" on `/tenants` shows nothing on success.
- Recommendation: check `res.ok` and surface the BFF error body consistently.

### UI-ID-24 — Medium — Destructive or disruptive actions without confirmation
- Evidence [V]:
  - Alert rule Delete: `alerts/page.tsx:372-380`.
  - Domain Remove: `app/domains/page.tsx:137-147`; DomainsTable has no confirm either.
  - JIT grant Revoke: `JitGrantsTable.tsx:296`.
  - JIT template and PIM template Delete: `JitTemplatesTab.tsx:233`, `PimSettingsTemplatesTab.tsx:205`.
  - Portal user Remove: `PortalUsersTable.tsx:505-512`.
  - Portal role Delete: `RoleEditor.tsx:758`.
  - API client "Rotate secret" (breaks integrations immediately): `ApiClientsTable.tsx:752`.
  - Job Cancel: `JobQueueTray.tsx:200`.
  - CA Enable/Disable/Report-only flip state on one click (`policies/page.tsx:52-73`). Enabling an untested policy is the classic tenant-lockout path. The worker guardrail only hard-blocks "All users + Block without break-glass".
- Recommendation: use a shared ConfirmDialog. For CA enable, show impact (report-only results if available) and require a typed confirmation.

### UI-ID-25 — Low — CA list actions use `alert()` for errors and give no success feedback
- Location: `app/tenant/conditional-access/policies/page.tsx:52-91`. [V]

### UI-ID-26 — Medium — Bulk disable is sequential, ignores per-user failure and stops at the first error
- Location: `app/users/page.tsx:201-219`.
- Evidence [V]: the loop awaits each call and ignores `result.status === "failed"`, then reports "Disabled N users". A thrown error aborts the rest with no partial report. The same pattern is used for MFA bulk push.
- Recommendation: run with bounded concurrency, collect per-row results, and show a results table.

### UI-ID-27 — Low/Medium — Tenant context is handled inconsistently across sibling pages
- Evidence [V]:
  - Users, user detail, user reports, MFA, auth-methods and the offboarding wizard use `TenantHeaderControl`. In "All tenants" mode this shows a raw "Tenant id" text box, and `/users` ignores `?tenantId=`.
  - Groups, CA, licences, domains and roles use `RequireTenant` with `?tenantId=` precedence.
  - The licence page's "View users" link (`LicenseTable.tsx:125-129`) sends `/users?tenantId=…&license=<skuId>`. Both parameters are ignored and `/users` has no per-SKU filter.
- Recommendation: standardise on `RequireTenant` + `resolveTenantId` and honour deep-link filters.

### UI-ID-28 — Low — Group pages scan the full list to find one group
- `getGroup` (`lib/groupsApi.ts:179-188`) pages up to 20 × 1000 groups for edit. [V] See UI-ID-11.

### UI-ID-29 — Medium — Tenant lists are capped at 200
- Location: `components/shell/TenantBar.tsx:157`, `app/clients/[id]/page.tsx:228`, `app/clients/new/page.tsx:109`.
- Evidence [V]: `fetch("/v1/tenants?limit=200")` with no paging. An MSP with more than 200 tenants cannot select or attach the rest. The tenant table also has no paging (client-side filters only).
- Recommendation: use a server-side search combobox.

### UI-ID-30 — High — Demo mode passes unmocked GETs through to the real BFF while the banner says "Simulated tenant data"
- Location: `portal/web/src/lib/demo-mode.ts:123-135`; `data/demo-dataset.ts` (`resolveDemoResponse` returns `null` for unmocked GETs; writes always return a `{}` marker).
- Evidence [V]: any GET path without a demo fixture goes to the live BFF. In demo mode, pages without fixtures show **real tenant data** under a banner reading "Simulated tenant data is displayed" (`DemoBanner.tsx:63`). The risk includes screenshots or demos to third parties. Writes return a generic `{}` success, so the UI reports success for actions that never happened. Pages that check a field (group convert expects `success: true`) show errors instead.
- Also [V]:
  - The fleet dashboard's "View demo" link (`?demo=1`) turns on the global interceptor for the session, which keeps two demo banners on screen.
  - The demo toggle is a single unconfirmed click in the top bar.
  - EventSource/SSE is not intercepted [I].
- Recommendation: in demo mode, return a 503/"not available in demo" response for any unmocked `/v1/*` instead of falling through, and mark those pages.

### UI-ID-31 — Low — Dashboard demo handling is duplicated
- `?demo=1` exists both as a dashboard-local view (`DemoDataBanner`) and as the global demo mode. Collapse to one. [V]

### UI-ID-32 — Medium — Settings page loads forever on error
- Location: `app/settings/page.tsx:158`.
- Evidence [V]: when `loadSettings()` fails, `loading` becomes false but `snapshot` stays null. The condition `loading || snapshot === null` keeps showing "Loading settings...", and the error (passed only to `SettingsTabs`) is never rendered.
- Recommendation: render the error state when `snapshot === null && !loading`.

### UI-ID-33 — Low — Users table: no sort, export, column choice or saved views
- Location: `components/users/UsersTable.tsx`. Also: bulk actions are limited to Disable and the dead Patch. SPEC lists bulk licence assign/remove and group add/remove. [V]

### UI-ID-34 — Low — The BEC remediate action has no confirmation
- Location: `app/users/[id]/page.tsx:136-152`.
- Evidence [V]: remediation removes inbox rules and similar items with one click per finding, and no bulk "remediate all" exists. [V]

### UI-ID-35 — Low — Group usage report is read-only with no follow-up actions
- The report lists ownerless and inactive groups but has no "assign owner", "archive/delete" or export. [V]

### UI-ID-36 — Low — Auth methods editor never shows the current policy
- Evidence [V]: `fetchAuthMethodsPolicy` (GET) is never called, and `currentPolicy` is accepted and ignored (`AuthMethodsPolicyEditor.tsx:150`). Only whole-policy presets can be applied; there is no per-method editing (include/exclude groups, FIDO2 key restrictions, TAP lifetime).

### UI-ID-37 — Low — The "Resolve" step in add-tenant only knows registered tenants
- Location: `app/tenants/new/page.tsx` `handleResolveTenant`.
- Evidence [V]: it calls `GET /v1/tenants/{input}`, which only finds tenants already registered. Otherwise it echoes the input back as the id and guesses the domain (`input.includes(".")`). A mounted tenant-lookup route exists (`GET /v1/tenant-lookup`, `bff/src/tools/tenant-lookup-routes.ts:13`, mounted at `app.ts:350`) and could resolve domain→tenant id. The onboard call falls back to path id `"new"` when no id is given.

### UI-ID-38 — Low — Settings hand-off tabs have no links
- Permissions, Notifications and Integrations are prose only (`SettingsTabs.tsx:64-84`). Integrations points at a parked epic hidden from the nav. [V]

### UI-ID-39 — Medium — The feature-flags page says flags gate the nav; they do not
- Location: `app/settings/features/page.tsx:181-182`; `components/shell/AppNav.tsx:5`.
- Evidence [V]: the features page claims "a disabled feature cannot appear in the nav". The nav header comment says "Not yet filtered by RBAC permissions or feature flags", and AppNav never reads flags. The "Navigation impact" preview is computed only inside the features page.

### UI-ID-40 — Low — Notifications offers channels that cannot deliver
- PSA and Slack channels can be configured but test-send returns "not yet supported" by design. Label them "coming soon" and disable saving. [V]

### UI-ID-41 — Medium — Most preferences are saved but used nowhere
- Location: `app/preferences/page.tsx:28-50`.
- Evidence [V]: no other file reads `tablePageSize`, `tableViewMode`, `persistFilters`, `defaultTestSuite`, `usageLocation`, `bookmarks`, `compactNav` or `portalLinks` (grep: only `preferences/page.tsx` and the demo dataset). Only the appearance settings (theme, density, text scale) have an effect.
- Recommendation: wire them (Add-user default usage location, table page size, nav bookmarks), or hide them.

### UI-ID-42 — Low — Variables cannot be edited and the page shows only globals
- Evidence [V]: Variables has Add and Delete only (PATCH `/v1/tenant-variables/:id` exists). Tenant-scoped variables are view-only on the tenant detail page.

### UI-ID-43 — Low — API docs has no search
- The page lists about 500 operations grouped by tag with no search and no "try it". [V]

### UI-ID-44 — Low — Domains "Check DNS" result is discarded
- Location: `app/domains/page.tsx:149-155`.
- Evidence [V]: the result is never shown and there is no success feedback. Separately, the write-warning banner text says "routed through the remediation engine (EPIC-006)" before the write runs. [V]

### UI-ID-45 — Low — Nav grouping is confusing in places
- Evidence [V]:
  - "Alerts" (`/alerts`) is described as "Alert rules and recently triggered alerts", but it is the Defender/tenant alert list. Alert rules live in "Alert configuration" under Tenant administration.
  - "Notifications" (portal-wide channels) sits under Tenant administration rather than Platform admin.
  - The Identity → "Roles" page has a fourth tab with portal RBAC roles (EPIC-038), which belongs with Portal users.
  - "Template library" (`/templates`) and "Template catalog" (`/catalog`) sit in different groups with similar names.
  - The Conditional Access group lacks Named locations; Users lacks User templates.
  - The Identity → Access group mixes tenant identity (MFA, roles) with portal concepts.

### UI-ID-46 — Low — Top bar: two tenant selectors and an unexplained "All tenants" mode
- Evidence [V]:
  - When a Client with 2+ tenants is active, the raw tenant selector hides and the enclave selector shows. With 0–1 tenants both the Client select and the tenant select show, so the tenant select can pick a tenant from another Client and silently switch the Client (`TenantBar.tsx:86-90`).
  - Selecting "All tenants" puts single-tenant pages into either a "Select a tenant" card or a raw tenant-id box (UI-ID-27).
  - Choosing a Client always navigates to the Client hub when on `/clients/*` pages (`TenantBar.tsx:129`).

### UI-ID-47 — Low/Medium — Job tray shows only the run queue; cancel failures are swallowed
- Location: `components/shell/JobQueueTray.tsx:159,200-208`; BFF `app.ts:1997` (`queue: runJobs`).
- Evidence [V]: offboarding jobs, group and CA template deploys, bulk membership, user creates and JIT grants are not in the tray, although they are the long identity operations. Cancel failures are swallowed with no feedback, rows do not link to the run or result, and failed jobs show no error text.
- Recommendation: publish identity jobs to the same job feed and add a "view" link per job.

---

## 3. Missing functions by area (compared with the epic SPECs and the Graph/EXO admin surface an MSP expects)

**Users (EPIC-011)**
- Present but disabled or dead in the UI, with backend ready: single-user edit (PATCH), the bulk patch wizard (bulk-patch), Reset MFA from Users, Manage licences (assign/remove), and restore of deleted users (the worker supports `restore`; no "Deleted users" view).
- Missing backend and UI:
  - Delete user, and a deleted-users list with restore.
  - Create with password, licence, groups or template; manager; extension attributes; per-user custom attributes.
  - Show the generated password (UI-ID-02).
  - TAP from the user page; convert to shared mailbox without full offboarding.
  - Set or clear manager; block/unblock sign-in schedule; sign-in logs; risky users (Entra ID Protection: dismiss/confirm compromised).
  - Per-user Authentication methods list and delete; per-user group membership add/remove; per-user devices.
  - Guest invite and re-send invitation; on-premises sync status / immutable ID clear.
  - User photo; mailbox quick settings (forwarding, OOO) on the detail page; CSV export of the user list.
- Offboarding: see UI-ID-09. Also missing: scheduled offboarding (run at a date), cancel or rollback of a running job, and real mailbox delegation (UI-ID-08).

**Groups (EPIC-014)**
- EXO-correct edit and delete for DLs and MESGs (UI-ID-10).
- Restore deleted M365 groups.
- Group expiration and naming policy.
- Owners management on M365 groups via the detail drawer (only the bulk page today).
- Team-enable an M365 group.
- Dynamic rule validation against Graph (`validateProperties`/rule preview).
- Export members; group-based licensing view/assignment.
- Single-group read endpoint.

**MFA / auth methods (EPIC-012)**
- Current-policy view and per-method config.
- Per-user method list and removal.
- Require re-registration as a distinct action (currently merged with reset).
- TAP policy settings.
- System-preferred MFA; Authenticator number matching and feature settings; SSPR registration status.
- Push needs verification (UI-ID-13).

**Roles / PIM / JIT (EPIC-013)**
- Assign and remove directory roles.
- Activate eligible assignments.
- List and approve PIM requests (UI-ID-15).
- Apply, create and edit PIM settings templates (UI-ID-14).
- Admin-unit scoped assignments view; role-assignable group management; export of privileged accounts.
- Break-glass account designation and monitoring.

**Conditional Access (EPIC-015)**
- Clone policy (dead button).
- Full editor: platforms, locations, user risk, device filters, auth strength, session controls, terms of use, guest/external user types.
- What-if evaluation (Graph `evaluate` beta or a local CAEvaluator against a chosen user/app).
- Per-policy change history (`viewChangeHistory`).
- Create template from an existing tenant policy (capture) and edit a template.
- Bulk enable/disable; JSON import/export of live policies.
- Security defaults status and toggle (the deploy drawer mentions it, but no standalone view).
- Authentication strengths and authentication context management.
- Named locations reachable from the nav.

**Tenants / onboarding / GDAP (EPIC-002)**
- Real tenant resolution by domain in the wizard.
- Per-tenant permission health (missing Graph app roles or Exchange RBAC versus required set) with a one-click re-consent.
- Credential expiry list and alerts across tenants (US-7; only per-tenant badges today).
- Tenant rename / display name edit.
- Bulk exclude/include; exclusion reason capture.
- Tenant-group membership editing (UI-ID-07c).
- GDAP:
  - Relationships with roles and expiry.
  - Create relationship invitations; extend or auto-extend; access assignments (security groups → roles).
  - Detect expiring relationships.
  - Map GDAP relationships to Clients.

**Licensing (EPIC-033)**
- Assign/remove (UI-ID-05).
- Per-SKU user list (link drops the filter).
- Service-plan-level enable/disable.
- Group-based licensing errors.
- Licence change history; CSP purchase (parked).
- Optimization and pricing missing from the nav.

**Alerts / settings / platform admin**
- Alert: create via the builder from the list page, and edit an existing rule (the builder cannot load one).
- Feature flags that actually gate the nav.
- Preferences that take effect.
- Variables edit.
- API-client scope review and last-used date.
- Portal user remove confirmation and "last sign-in".

**Dashboards**
- Data-bound custom widgets.
- Drill-through from fleet rows to identity pages (users without MFA, admins without PIM).

---

## 4. UI enhancement ideas (concrete, per page)

- **/users**:
  - Server-side search with debounce and cursor paging.
  - Column chooser and CSV export.
  - Row overflow menu instead of 12 inline items.
  - Selection bar with licence/group bulk actions.
  - Side drawer preview (SPEC "More info") with the "Open" link to `/users/[id]`.
  - Show a "last fetched" timestamp, since every list is a live Graph enumeration.
- **/users/[id]**: header action bar (reset password, revoke, disable, reset MFA, TAP, offboard), tabs backed by live data, and a "recent changes" audit strip from `/v1/logbook?tenant=&target=`.
- **/users/reports**: tabs instead of three stacked tables, an export per report, and row actions (disable inactive, remove guest) with multi-select.
- **/offboarding**: stepper UI with a per-step plan preview, template selector, scheduled date, searchable user picker, and an off-canvas job detail with step logs.
- **/identity/groups**: type-aware actions, virtualised table, saved filters, a members count column that links to the drawer, and an "ownerless" quick filter.
- **/identity/groups/usage**: "Assign owner" and "Archive" actions on ownerless and inactive rows, and CSV export.
- **/mfa-report**:
  - Paging with "Load all" for export.
  - Per-method chips.
  - Admins-without-phishing-resistant-MFA quick filter.
  - Bulk TAP generation with a CSV export of codes (shown once).
- **/auth-methods**: "Current vs preset" side-by-side diff with the current policy loaded first, and per-method toggles.
- **/roles**:
  - Debounced filters.
  - "Privileged roles only" toggle.
  - Permanent-assignment warnings (Global Admin count > 4, no PIM).
  - Move the portal RBAC "Roles" tab to `/portal-users`.
- **/jit-admins**: Requests tab with an approve/deny queue, countdown for active grants, and a revoke confirmation that shows remaining time.
- **/gdap**:
  - Roles column and expiry warnings (< 30 days).
  - "Create invitation" wizard.
  - Link each row to `/tenants/[id]` and to a Client.
  - Explain the env-var enablement.
- **CA policies**:
  - State filter chips (on/off/report-only).
  - Clone that opens the editor pre-filled.
  - Enable confirmation that shows report-only impact.
  - What-if panel.
  - Diff view against the last change in history.
- **CA editor**: read-only render of unsupported conditions, inline guardrail explanations, and JSON view/edit as an escape hatch.
- **CA templates**: Create/Edit dialog, "Capture from tenant policy", and multi-tenant deploy with per-tenant plan results.
- **/tenants**:
  - Server-side paging and search.
  - Health column (credential expiry, last test, permission gaps).
  - Bulk test connection.
  - Exclusion reason dialog.
- **/tenants/[id]**: lazy-load tabs, fix the Groups tab, add a "Permissions" health tab, inline variable edit.
- **/tenant-groups**: edit drawer, member picker, rule preview that lists matching tenants by name.
- **/tenant/reports/license**: sub-tabs Consumption / Optimization / Pricing, wire Assign/Unassign, and a working per-SKU "View users".
- **/tenant-administration/alerts**: "Add alert" → builder, Edit → builder with `?id=`, delete confirmation, and a last-fired sparkline.
- **/settings**: proper error state, links in hand-off tabs, and a "requires restart" badge where relevant.
- **/settings/features**: either wire the nav gate or drop the claim.
- **/preferences**: hide unimplemented fields or wire them; show where each preference takes effect.
- **/variables**: inline edit, scope filter (global/tenant), and a "used by" column listing templates that reference each variable.
- **/domains**: confirm Remove with typed domain, show Check DNS results inline (or route View to `/domains/analyser`), and add a "DNS health" column.
- **/api-docs**: search box, tag filter, copy-curl.
- **/api-clients**: confirm Rotate, show last-used time and expiry.
- **App shell**:
  - Nav: add missing pages, fix the "Alerts" description, move Notifications to Platform admin.
  - Tenant selector: replace the 200-cap list with a server-search combobox; show the active Client/tenant as a persistent breadcrumb chip on every tenant-scoped page.
  - Demo mode: block unmocked routes and confirm on toggle.
  - Job tray: include identity jobs, show errors, link to results.
