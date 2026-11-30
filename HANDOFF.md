# Handoff — M365-Assess portal

_Last updated: 2026-11-30._

## Current Branch & Uncommitted Work

- Branch: `feat/remediation-inputs-context-picker` (working tree has uncommitted changes from the 2026-11-30 session — commit or branch cleanly before starting the next epic).
- Completed & verified in the 2026-11-30 session:
  1. **Warm PowerShell worker pool + session reuse:** Added `portal/workers/worker-host.ps1`, `portal/bff/src/jobs/worker-pool.ts`, pooled Graph/EXO session reuse in `Connect-WorkerTenant.ps1`, and single-pass `-ContinueOnError` in `get-groups.ps1`. Wired into `portal/bff/src/app.ts` with clean teardown in `app.close()`. Benchmarked dispatch overhead: 898ms cold → 14ms warm.
  2. **In-memory directory TTL cache:** Added `portal/bff/src/cache/directory-cache.ts` (2-min TTL, in-flight coalescing, automatic write invalidation, complete-list reuse across page limits) wired into `portal/bff/src/adapters/groups.ts` and `portal/bff/src/adapters/users.ts`.
  3. **Group membership user picker + UPN fix:** Replaced raw textarea-only UX in `BulkMembershipWizard.tsx` with a searchable multi-select tenant user picker (keeping manual/CSV in a collapsible fallback) and fixed UPN-to-object-ID resolution in `Invoke-GroupMembershipBulk.ps1`.
  4. **Sidebar navigation hierarchy:** Fixed inverted font sizes in `portal/web/src/app/portal.css` and `AppNav.tsx` (13.5px bold groups > 12.5px semibold sub-headings with accent pip & dividers > 12px indented links with tree rail).
  5. **Conditional Access Policies styling & crash fix:** Fixed black-on-navy invisible action buttons, hardcoded light-mode badges, and empty column clutter in `CaPolicyTable.tsx` / `CaPolicyDetailDrawer.tsx` / `policies/page.tsx`. Fixed PowerShell single-item array unrolling crash (`users.includeUsers.join is not a function`) via `asStringArray` / `normalizeCaPolicyItem` in `caApi.ts`, drawer, table, and `-Depth 10` in `get-ca-policies.ps1`.
  - Note: `portal/bff` `dist/` was rebuilt (`npm run build`), and all targeted web, BFF (including `guard.test.ts` and `app.test.ts`), Pester, and PSScriptAnalyzer checks passed.

---

## Next Session Goal: Portal End-User Friendliness Audit & Overhaul

**Problem statement:** Across the portal, several screens expose raw Entra/M365 GUIDs instead of human-readable names, ask admins to manually type/paste object IDs or UPNs instead of using pickers, or still have broken dark-mode styling from legacy hardcoded colors.

### Workstream 1 — Shared Directory Resolution (IDs → Human-Readable Names)

Build a reusable directory lookup/resolution layer (worker-side enrichment where practical + lightweight BFF/web cache backed by the new warm worker pool and `DirectoryCache`) so GUIDs are displayed as **Name (UPN / subtitle)** with the raw ID only as secondary metadata or tooltip.

**Priority screens currently displaying raw IDs:**
1. **Conditional Access detail drawer & editor** (`portal/web/src/components/conditionalAccess/CaPolicyDetailDrawer.tsx`, `CaConditionBuilder.tsx`, `portal/workers/M365Portal.Workers/Get-CaPolicies.ps1`):
   - `includeUsers` / `excludeUsers` → resolve user GUIDs to Display Name + UPN (keep well-known tokens like `All`, `None`, `GuestsOrExternalUsers`).
   - `includeGroups` / `excludeGroups` → resolve group GUIDs to Group Display Name.
   - `includeRoles` / `excludeRoles` → resolve Entra directory role template IDs to Role Name (e.g., `62e90394-69f5-4237-9190-012177145e10` → `Global Administrator`).
   - `includeApplications` / `excludeApplications` → resolve well-known app IDs (`All`, `Office365`, Microsoft first-party apps) and service principal GUIDs to App Display Name.
   - `locations` (`includeLocations` / `excludeLocations`) → resolve named location GUIDs to Location Name.
2. **JIT Grants & Roles** (`portal/web/src/components/roles/JitGrantsTable.tsx`, `RolesAssignmentsTable.tsx`):
   - `JitGrantsTable.tsx:251` renders raw `g.userId` instead of display name / UPN, and role IDs where unresolved.
3. **Users & Licensing** (`portal/web/src/components/users/UsersTable.tsx`, `portal/web/src/components/licensing/LicenseAssignDialog.tsx`, `PricingTable.tsx`):
   - `UsersTable.tsx` displays raw license `skuId` GUIDs from `Get-TenantUsers.ps1` instead of friendly product names (reuse SKU map from `src/M365-Assess/` or Graph `/subscribedSkus`).
   - `LicenseAssignDialog.tsx:258` shows raw `row.skuId` in result rows.
4. **Intune App Assignments & Profiles** (`portal/web/src/components/intune/AppAssignmentPanel.tsx`, `AutopilotProfiles.tsx`, `IntunePolicyDetailDrawer.tsx`):
   - Resolve target `groupId`s to group display names (not raw GUIDs).
5. **Group Detail Drawer & Bulk Membership page** (`portal/web/src/components/groups/GroupDetailDrawer.tsx`, `portal/web/src/app/identity/groups/[id]/bulk/page.tsx`):
   - `bulk/page.tsx` breadcrumb shows raw `{groupId}` and doesn't pass `groupName` to `BulkMembershipWizard`.
   - `GroupDetailDrawer.tsx` shows counts only unless members/owners are fetched on demand.
6. **Audit / Sharing / OneDrive / Defender**:
   - Spot-check `PermissionsTable.tsx`, `ExternalUsersTable.tsx`, `DirectoryAuditsTable.tsx`, `ChangeHistoryPanel.tsx` for any unresolved `principalId`, `objectId`, or `deviceId` values.

### Workstream 2 — Reusable Pickers (Replace Raw ID / UPN Text Inputs)

Extract the picker pattern already built in `RemediationInputsPanel.tsx` (`DirectoryPicker`) and `BulkMembershipWizard.tsx` into shared components under `portal/web/src/components/shared/` (e.g., `UserPicker`, `GroupPicker`, `RolePicker`, `DirectoryEntityPicker` supporting single & multi-select + optional manual/CSV fallback, backed by cached BFF reads):

**Screens currently requiring manual ID/UPN entry:**
1. **Conditional Access** (`CaConditionBuilder.tsx:221`, `CaPolicyEditor.tsx`) — break-glass user/group/role exclusions & inclusions currently ask `"Type UPN or user ID to exclude and press Enter..."`.
2. **MFA Registration Campaign** (`portal/web/src/components/mfa/RegistrationCampaignPanel.tsx:309`) — `"e.g. group-id-1, group-id-2"` raw comma-separated group IDs.
3. **Intune Assignments** (`AppAssignmentPanel.tsx:215` `"Group object ID"`, `AutopilotProfiles.tsx:188-189` `"Groups to add/remove"`, `IntunePolicyEditor.tsx:453` `"Group name or ID"`).
4. **Groups GAL / Delivery Management** (`GalDeliveryDialog.tsx:324`) — `grantSendOnBehalfTo` asks for manual `"user@example.com"`.
5. **Roles / JIT / PIM** (`JitGrantsTable.tsx:346`, `ScheduleRequestDialog.tsx:187`) — manual `userId` / `principalId` input.
6. **Incident / Alert Triage** (`AlertTriageDialog.tsx:170`, `BulkTriageDialog.tsx:188`, `TriagePanel.tsx:186`) — manual `"Analyst UPN"`.
7. **Mail / SharePoint / Audit / Defender** (`RestoreWizard.tsx:366` mailbox picker, `SiteDetailViews.tsx:502` site owner picker, `ManualSearchForm.tsx:384` audit UPN picker, `CveExceptionDialog.tsx:248` device picker).
8. **Redundant `Tenant id...` text inputs (25 pages):** Pages like `alerts/page.tsx`, `audit-logs/*/page.tsx`, `auth-methods/page.tsx`, `drift/page.tsx`, `incidents/page.tsx`, `mfa-report/page.tsx`, `onedrive/page.tsx`, `security/defender/*/page.tsx`, `sharepoint/sites/page.tsx`, `standards/alignment/page.tsx`, `users/page.tsx`, `users/reports/page.tsx`, and `OffboardingWizard.tsx` still render a raw `placeholder="Tenant id..."` input box instead of relying cleanly on the shell `TenantBar` (`RequireTenant` / `useCurrentTenantId`) or a tenant selector dropdown.

### Workstream 3 — Dark-Mode & Theme Token Sweep (Same Class of Bug as CA Policies)

Multiple components still use hardcoded light-mode hex values (`#dcfce7`, `#fef3c7`, `#f3f4f6`, `#fee2e2`), invalid CSS variables (`var(--text-muted)` instead of `var(--muted)`, `var(--primary)` instead of `var(--accent)`), or `<button>` styles missing `color:` (rendering black text on dark backgrounds).

**Top offenders by hit count (from 2026-11-30 scan):**
- `BulkMembershipWizard.tsx`, `GroupUsageReport.tsx`, `GroupsTable.tsx`, `GroupDetailDrawer.tsx`, `GroupForm.tsx`, `GroupTemplateTable.tsx`, `GalDeliveryDialog.tsx`
- `CoverageView.tsx`, `ReportOnlyPanel.tsx`, `CaDeployDrawer.tsx`, `CaConditionBuilder.tsx`, `CaPolicyEditor.tsx`, `CaTemplateTable.tsx`, `ChangeHistoryPanel.tsx`
- `IntunePolicyTable.tsx`, `IntunePolicyDetailDrawer.tsx`, `IntunePolicyEditor.tsx`, `IntuneTemplateTable.tsx`, `PolicyCompareView.tsx`, `DeviceOverviewTabs.tsx`, `DeviceActionHistory.tsx`, `DeviceTable.tsx`
- `TeamsActivityTable.tsx`, `LisLocations.tsx`, `DeployWizard.tsx`

### Suggested Execution Order for Next Session
1. **Commit or branch** the current 2026-11-30 work first (confirm with user).
2. **Directory lookup / resolution API + cache:** Add a lightweight BFF directory-resolution helper (or `/v1/tenants/:tenantId/directory/resolve` endpoint backed by Graph `/directoryObjects/getByIds` + well-known Entra role/SKU maps, cached in `DirectoryCache`).
3. **Build shared `DirectoryPicker` component(s)** (`portal/web/src/components/shared/`) reusing the cached Users/Groups/Roles endpoints.
4. **Roll out in vertical slices** (starting with Conditional Access drawer + editor, then Intune assignments, MFA/Roles/JIT, Groups/Users/Licensing, and cleaning up the redundant `Tenant id...` inputs + dark-mode CSS token sweep).

---

## Previous State (2026-11-20 Phase 2 batch)

- Previous branch: `fix/phase2-ticket-batch`, based on `main`.
- 119 active tickets: 69 `fixed-unverified`, 2 `open` (T-0917, T-0941),
  39 epics, 9 closed epics. T-0899, T-0906, T-0907, T-0908 and T-0913 were
  verified from CI/local checks and closed on 2026-11-22. T-0942 adds the
  per-tenant Access tab for write-access management; the remaining
  `fixed-unverified` tickets need the Phase 2 live walk.
- Batch highlights:
  - **Run validity:** EXO/Purview `-Organization` resolves to the initial domain;
    run options reach the worker and are validated; `partial` runs and
    `_Assessment-Issues` are served; Info is in every summary roll-up; duplicate
    single-tenant runs are collapsed; the Runs list shows tenant names.
  - **Collectors:** SharePoint/Forms read the documented and legacy property names
    and return Review when a property is unverifiable; Power BI uses the Fabric admin
    endpoint and a real sentinel id; licence gating records `NotLicensed`; collectors
    report `Complete | Partial | Skipped | Failed`; XLSX uses one strict pass rate;
    the Entra/CA spot-check items are fixed.
  - **Portal:** collapsible nav with per-item descriptions; styled report builder
    with data-bound blocks and built-in templates; run-screen remediation drawer,
    bulk apply and remediation tab; run templates and locked built-in templates;
    webhook `clientState` storage plus `POST /v1/webhooks/notify`.
  - **Onboarding:** module preflight before the wizard starts; `Agreement.Read.All`
    in the read set; device-code sign-in for a headless BFF; opt-in
    `M365-Assess-Operator` app with purpose-aware credentials. Remaining write
    adapters are T-0940; live runbook verification is T-0941.
- Verification (2026-11-20):
  - `npm run typecheck` at `portal/`: clean.
  - BFF: `385 files / 4501 tests` passed.
  - Web: `163 files / 1567 tests` passed.
  - DB: `46 files / 310 tests` passed.
  - Pester: 5811 passed, 2 failed (pre-existing Windows `chmod` limitation in
    `Invoke-ReportRender`), 14 skipped.
- T-0917 stays `open` until T-0941 verifies the runbook W rows on a live tenant.
  Every other ticket in the batch is `fixed-unverified`.

## Verification commands

```powershell
cd portal
npm run typecheck
npm test --workspace @m365-assess/db
npm test --workspace @m365-assess/bff
npm test --workspace @m365-assess/web
```

## Next issues up to bat

- **T-0941** - run the Phase 2 runbook W rows with the operator app; add the
  Security & Compliance and MicrosoftTeams connection paths or document the blockers.
- **T-0917** - close once T-0941 passes.
- Phase 2 live verification of the `fixed-unverified` batch, starting with the
  high-severity run-validity and write-path tickets.

## Compliance-console epics (drafted 2026-11-16)

The ordered checklist for everything that remains is in `MASTER_PLAN.md`.

EPIC-042 to EPIC-048 extend the portal from M365 management to a multi-source
compliance console (frameworks, evidence, Intune CIS baselines, ConnectWise
Automate and NinjaOne, policy documents, network posture, agent). SPECs are
**Drafted, not Approved**, and no child tickets exist yet; new children start at
T-0905. Epic tickets live only in `ISSUES/epics/` (the `epic.md` drafts were
removed 2026-11-16). An epic is `closed` only when every child is closed; 32
epics were reopened on that rule, so most EPIC-001 to EPIC-041 are `epic` until
their `fixed-unverified` children are verified in Phase 2.

Each ticket file under `ISSUES/` has the authoritative scope, SPEC link, and
acceptance criteria.

## Recipe for a “mount and deliver” ticket

1. Read the ticket and its `SPEC.md` §6. Confirm which route factories already
   exist under `portal/bff/src/routes/` and which are only in tests.
2. Add the worker-backed adapter under `portal/bff/src/adapters/` using
   `createTenantWorker` / `createEnvelopeWorker` from `adapters/workers.ts`.
   Check the worker’s `Read-*Job` function for exact job field names: several
   teams/sharing workers read flat top-level fields rather than the T-0007
   `payload`, and some read `action` at the envelope’s top level.
3. If a store is in-memory only, add a SQLite repository over the existing
   migration. Keep it in `portal/bff/src/repository/` when it implements a
   BFF-owned interface (see `defender-deployment-templates.ts`), or export a
   `@m365-assess/db` repository from `portal/db/src/index.ts` when it already
   lives there (see `transport-template-repository.ts`). After editing db
   sources run `npm run build` in `portal/db` — `dist/` is gitignored but BFF
   typecheck/tests resolve it.
4. Mount in `portal/bff/src/app.ts`: pass `resolveCaller`, the shared
   authorizer, tenant-scope guards, the audit sink, and any template store.
   Keep static paths before `:param` paths (`/teams/activity` and `/teams/lis`
   before `/teams/:teamId`).
5. Register every endpoint in `portal/bff/src/rbac/permissions.ts` and add the
   route module’s OpenAPI fragment to `ROUTE_OPENAPI_FRAGMENTS` in
   `portal/bff/src/routes/openapi.ts`. Regenerate the checked-in contract:

   ```powershell
   # temporary file under portal/bff/src, then delete it
   npx vitest run src/__regen-openapi.test.ts
   ```

   The temp test writes `portal/contracts/openapi/portal.v1.yaml` from
   `renderOpenApiYaml()`. The drift test fails if this is stale.
6. Add an adapter unit test and an `app-epic0XX-mounts.test.ts` that probes every
   endpoint through the real app (no credential gives 409; portal-local stores
   give 200/201; a domain 404 is allowed when the route reaches a store, but
   assert “not a router 404”).
7. For missing PowerShell entrypoints, add the wrapper under `portal/workers/`
   plus the implementation under `M365Portal.Workers/`, following the flat-job
   or T-0007-envelope convention of the neighbouring worker. Add a Pester test
   under `tests/Portal/Workers/`.
8. Update the ticket frontmatter (`status: fixed-unverified`, real `scope` and
   `tests` lists), tick acceptance, and add a `## Fix` section. Update the two
   rows and counts in `TICKETS.md`.

## Environment caveats

- The `fleet/` ticket tool was removed on 2026-11-16. `TICKETS.md` is
  maintained by hand: when a ticket's status changes, update its row and the
  counts in the same commit. Ticket format:
  `docs/portal-specs/99-reference/ticket-conventions.md`.
- The BFF guard test bans collector constructs, not finding data. `checkId`,
  `CheckID`, and action tokens such as `set-default` are allowed; do not
  reintroduce `securityconfighelper`, `Initialize-SecurityConfig`,
  `Add-Setting`, or real PowerShell cmdlet calls into `portal/bff/src`.
- Local full-suite Pester is unreliable with the installed **Pester 6.2.0**:
  several tests use the Pester 5 `Assert-MockCalled`, and
  `Get-LicenseReport.Tests.ps1` leaks a `global:Test-Path` mock into later
  files. Run only the worker test you touched:

  ```powershell
  pwsh -NoProfile -Command "Invoke-Pester -Path './tests/Portal/Workers/<Name>.Tests.ps1' -Output Detailed"
  ```

  The local `Pester 3.4.0` install also shadows `BeforeAll` when `#Requires
  -Module Pester` runs; explicit single-file runs avoid it.
- The web suite occasionally flakes on `src/components/settings/Settings.test.tsx`
  when the whole suite runs (a jsdom timing issue, not a code failure); rerun
  the file or the suite before treating it as a regression.
- SQLite migrations are forward-only. Add a new numbered migration; never edit
  an applied one.
- `portal/contracts/openapi/portal.v1.yaml` drift is enforced by
  `src/routes/openapi.test.ts`.
