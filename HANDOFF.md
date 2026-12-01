# Handoff — M365-Assess portal

_Last updated: 2026-11-30 (Portal End-User Friendliness Overhaul complete)._

## Current Branch & Uncommitted Work

- Branch: `feat/remediation-inputs-context-picker`
  - Commit `5af4aa98`: Warm PowerShell worker pool + session reuse, in-memory `DirectoryCache`, bulk membership user picker, sidebar nav hierarchy, and CA policies polish.
  - **Working tree (uncommitted, ready to review & commit):** Completed the full **Portal End-User Friendliness Audit & Overhaul** plus sticky sidebar tooltip fix:
    1. **Workstream 1 — Shared Directory ID-to-Name Resolution & Friendly License SKUs:**
       - Worker: `portal/workers/M365Portal.Workers/Resolve-DirectoryObjects.ps1` (`Resolve-DirectoryObject`) + `portal/workers/resolve-directory-objects.ps1` + Pester tests (`tests/Portal/Workers/Resolve-DirectoryObjects.Tests.ps1`, 3/3 passing, 0 PSScriptAnalyzer warnings). Uses Graph `POST /v1.0/directoryObjects/getByIds` with servicePrincipal `appId` and CA named-location fallbacks.
       - BFF: `POST /v1/tenants/:tenantId/directory/resolve` (`portal/bff/src/routes/directory-resolve.ts`, `portal/bff/src/adapters/directory-resolve.ts`), RBAC `Identity.Directory.Read`, `DirectoryCache` integration, well-known Entra role template / first-party app / CA token resolution, and regenerated `portal/contracts/openapi/portal.v1.yaml`.
       - Web: `portal/web/src/lib/directoryApi.ts` (`useResolvedDirectoryIds`, `resolveDirectoryIds`, `fetchDirectoryUsers`, `fetchDirectoryGroups`, `fetchDirectoryDevices`, 60s client TTL cache + coalescing) and `portal/web/src/components/shared/ResolvedEntity.tsx` (`ResolvedEntityBadge`, `ResolvedEntityText`, `ResolvedEntityList`).
       - Friendly Microsoft 365 license SKU resolution: generated `portal/web/src/lib/skuNames.ts` (610 SKU GUIDs, 609 part numbers from `src/M365-Assess/assets/sku-friendly-names.csv`) wired into `UsersTable.tsx`, `LicenseAssignDialog.tsx`, and `PricingTable.tsx`.
       - Wired ID resolution into Conditional Access (`CaPolicyDetailDrawer.tsx`, `CaPolicyTable.tsx`, `CaConditionBuilder.tsx`), Intune (`AppAssignmentPanel.tsx`, `AutopilotProfiles.tsx`, `IntunePolicyDetailDrawer.tsx`), Roles/JIT (`JitGrantsTable.tsx`, `RolesAssignmentsTable.tsx`), Group Bulk breadcrumb (`identity/groups/[id]/bulk/page.tsx`), and Directory Audits (`DirectoryAuditsTable.tsx`).
    2. **Workstream 2 — Reusable Directory Pickers & Redundant `Tenant id...` Cleanup:**
       - Shared pickers under `portal/web/src/components/shared/`: `DirectoryEntityPicker.tsx`, `DirectoryPickers.tsx` (`UserPicker`, `GroupPicker`, `RolePicker`, `DevicePicker`), and `TenantHeaderControl.tsx`.
       - Rolled out pickers across Conditional Access (`CaConditionBuilder.tsx`, `CaPolicyEditor.tsx`), Intune (`AppAssignmentPanel.tsx`, `AutopilotProfiles.tsx`, `IntunePolicyEditor.tsx`), MFA Registration Campaign (`RegistrationCampaignPanel.tsx`), Groups GAL/Delivery (`GalDeliveryDialog.tsx`), Roles/JIT/PIM (`JitGrantsTable.tsx`, `ScheduleRequestDialog.tsx`), Incident/Alert Triage (`AlertTriageDialog.tsx`, `BulkTriageDialog.tsx`, `TriagePanel.tsx`), Mailbox Restore (`email-tools/RestoreWizard.tsx`), SharePoint Site Permissions (`SiteDetailViews.tsx`), Audit Manual Search (`ManualSearchForm.tsx`), and Defender CVE Exceptions (`CveExceptionDialog.tsx`).
       - Replaced redundant raw `placeholder="Tenant id..."` inputs with `<TenantHeaderControl />` across 23 active pages + `OffboardingWizard.tsx` (hides raw input when shell `TenantBar` selects a tenant, falls back cleanly when in All-tenants mode).
    3. **Sidebar Nav Sticky Tooltip Fix:**
       - Fixed `portal/web/src/app/portal.css` and `portal/web/src/components/shell/AppNav.tsx` so clicking a sidebar nav item dismisses the tooltip and blurs focus (re-arming on `onMouseLeave` / keyboard `focus-visible`), with regression test in `AppNav.test.tsx`.
    4. **Workstream 3 — Dark-Mode & Theme Token Sweep:**
       - Added semantic CSS token aliases (`--text-muted`, `--text-secondary`, `--primary`, `--primary-contrast`, `--warning*`, `--error*`, `--overlay*`, `--bg-muted`, `--diff-*`, etc.), `[data-mode="dark"|"light"] { color-scheme: ... }`, and `button, input, select, textarea { color: inherit; font-family: inherit; }` to `portal/web/src/app/portal.css`.
       - Replaced all remaining bare hardcoded light-mode hex colors across 23 components/pages (CA `CoverageView`, `CaDeployDrawer`, `ReportOnlyPanel`, `ChangeHistoryPanel`, `NamedLocationEditor`, `CaPolicyEditor`, `CaTemplateTable`, CA pages; Groups `GroupUsageReport`, `GroupDeleteDialog`, `GroupsTable`, `GroupTemplateTable`, `identity/groups/page.tsx`; Intune & Devices `DeviceActionHistory`, `DeviceActionDialogs`, `DeviceTable`, `IntuneDeployDrawer`, `IntunePolicyTable`, `IntuneTemplateTable`, `AssignmentFilterTable`, `PolicyCompareView`, `devices/[deviceId]/page.tsx`).
  - **Verification (2026-11-30):**
    - `cd portal && npm run typecheck`: clean across all 4 workspaces (`contracts`, `db`, `bff`, `web`).
    - `npm run build --workspace @m365-assess/bff`: clean.
    - BFF core + new route tests (`guard`, `directory-resolve`, `permissions`, `openapi`, `app`): **5 files / 96 tests passed**.
    - Web full suite (`npm test --workspace @m365-assess/web`): **173 files / 1,689 tests passed**.
    - Pester (`tests/Portal/Workers/Resolve-DirectoryObjects.Tests.ps1`): **3/3 passed**.

---

## Next Session Goals

1. Commit the Portal End-User Friendliness Overhaul on `feat/remediation-inputs-context-picker` (or split into logical commits) and visually smoke-test against a live tenant (`npm run dev` in `portal/web` + BFF) in both dark and light themes.
2. Optional follow-ups from the audit:
   - On-demand member/owner loading inside `GroupDetailDrawer.tsx` when opening a group whose members weren't pre-populated in the list payload.
   - Clean up the two parked EPIC-041 pages (`copilot/settings/page.tsx`, `copilot/shadow-ai/page.tsx`) if/when EPIC-041 is unparked.
3. Resume Phase 2 live verification (`T-0941` / `T-0917` below).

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
