# Handoff — M365-Assess Portal & Assessment Engine

_Last updated: 2026-12-07 (CIS guided remediation UX, license gating, Purview SIT picker, batch error visibility, and SharePoint MSAL ordering)._

## Completed & Merged Batch (2026-12-07)

All changes below are verified and merged to `main` (remember to restart `node scripts/dev.mjs` after pulling `main` so the BFF loads the rebuilt `portal/bff/dist`). Nothing in this batch bumps the module version.

### 1. Accurate License Gating & Unassigned SKU Handling
- **Unassigned / inactive SKU filtering (`src/M365-Assess/Common/Resolve-TenantLicenses.ps1`):** `Resolve-TenantLicenses` now skips inactive SKUs (`CapabilityStatus` not in `Enabled`/`Warning`) and user-assigned SKUs with `ConsumedUnits <= 0`, recording them in `UnassignedSkus`. Added `Test-PowerBILicensed` (checks `BI_AZURE_*`, `POWER_BI_*`, `PBI_*`, `FABRIC_*`; fails open if licenses were not resolved).
- **Power BI / Fabric gating (`src/M365-Assess/PowerBI/Get-PowerBISecurityConfig.ps1`, `Invoke-M365Assessment.ps1`, `RunContext.ps1`, `Connect-RequiredService.ps1`):** Resolved `$TenantLicenses` is stored on `$ctx.Services.TenantLicenses`. When the tenant lacks an assigned Power BI / Fabric license, `Get-PowerBISecurityConfig -NotLicensed` emits all 12 CIS 9.1.x checks as `NotLicensed` in-process without attempting Fabric admin auth or emitting a `POWERBI-COLLECTOR-000` error.
- **E5 / Purview / Defender licensing overlay (`src/M365-Assess/controls/licensing-overlay.json`, `Show-CheckProgress.ps1`, `Export-ComplianceOverview.ps1`):** Added missing E5-gated checks (`ENTRA-PIM-006/008/009/010`, `DEFENDER-VULNSCAN-001`, `DEFENDER-CFGDETECT-001`, `DEFENDER-CLOUDAPPS-001`) and friendly plan display names.
- **PIM & Access Reviews reliability (`src/M365-Assess/Entra/EntraAdminRoleChecks.ps1`):** Ignores unassigned `AAD_PREMIUM_P2` SKUs (`consumedUnits <= 0`) with explicit `0 assigned seats` messaging, and decouples Access Reviews `403` errors from `$pimAvailable` so `ENTRA-PIM-002`/`003` always populate `CurrentValue` and `ENTRA-PIM-004`/`005` still evaluate when PIM is licensed.

### 2. Guided Remediation UX, Live Tenant Pickers & Batched Re-Assessment
- **Live Purview Sensitive Information Types checkbox picker (`portal/bff/src/domain/remediation/context.ts`, `portal/web/src/lib/remediationApi.ts`, `RemediationInputControl.tsx`, `RemediationInputsPanel.tsx`, `CisInlineRemediation.tsx`, `CisFindingDetailDrawer.tsx`):** Added `"sensitive-info-type"` picker backed by `GET /v1/tenants/:tenantId/purview/sits?limit=1000` (with cursor paging) for `COMPLIANCE-DLP-001/002/003` and `COMPLIANCE-LABELS-002`. Uses newline-only splitting so SIT names containing commas stay intact.
- **Purview worker GUID sign-in (`portal/workers/M365Portal.Workers/Get-PurviewLabels.ps1`):** `Connect-WorkerPurview` connects Graph first when `TenantId` is a GUID so `Connect-IPPSSession` can resolve the tenant's `*.onmicrosoft.com` domain, then cleans up Graph on disconnect.
- **Batched post-fix re-assessment banner + opt-in auto toggle (`portal/web/src/components/cis-benchmark/CisWorksheet.tsx`, `CisInlineRemediation.tsx`):** Defaults to manual batching so applying multiple fixes does not re-assess twice per fix. Shows a sticky `cis-pending-reassess-banner` listing affected sections with `Re-assess ... now` and `Dismiss`, plus an opt-in `Auto re-assess after fixes` toggle (`cis-auto-reassess-toggle`).
- **CIS Worksheet enhancements (`CisWorksheet.tsx`, `portal/bff/src/routes/cis.ts`, `portal/bff/src/domain/cis-benchmark/merge.ts`):** Bulk decision updates (`POST /v1/tenants/:tenantId/cis/recommendations`), walkthrough mode, inline remediation guidance, and expanded remediation script bindings (`ENTRA-BREAKGLASS-002`, `DNS-DKIM-001`, `EXO-DKIM-001`, `ENTRA-PASSWORD-001`, `ENTRA-PIM-001`, `CA-INTUNE-001`).

### 3. Job Queue Visibility, Error Reporting & Worker Reliability
- **Global Job Queue Tray (`portal/bff/src/jobs/queue.ts`, `portal/bff/src/routes/jobs.ts`, `portal/web/src/components/shell/JobQueueTray.tsx`, `TenantBar.tsx`):** Live job queue drawer with `/v1/jobs` listing and `/v1/jobs/:jobId/cancel` cancellation, plus OpenAPI contract sync (`portal/contracts/openapi/portal.v1.yaml`).
- **Per-check remediation error reporting (`portal/bff/src/routes/jobs.ts`, `portal/workers/apply-remediation.ps1`):** Replaces generic `"one or more remediation actions failed"` job errors with concise `CHECK-ID: <reason>` per-action summaries in both worker `result.json` and the `/v1/jobs` response.
- **SharePoint MSAL assembly conflict fix (`portal/workers/M365Portal.Workers/Connect-WorkerTenant.ps1`):** Connects `Graph -> SharePoint -> Teams` before `ExchangeOnline`/`Purview` in mixed-workload remediation batches so `Microsoft.Identity.Client 4.82.0.0` binds before EXO's `4.66.1.0`.
- **Mandatory `-ReviewerId` (`src/M365-Assess/Remediate/Scripts/Entra/ENTRA-CONSENT-002.ps1`):** Marked `-ReviewerId` `[Parameter(Mandatory)]` + `[ValidateNotNullOrEmpty()]` so the remediation input panel always prompts for a reviewer before apply.
- **Dashboard & tenant switching fixes (`portal/db/src/dashboard-repository.ts`, `portal/web/src/app/dashboard/[tenantId]/page.tsx`, `portal/web/src/app/tenant/reports/license/**`):** Excludes parent orchestrator runs from fleet/tenant rollups, loads distinct per-tenant artifact telemetry, and guards against stale cross-tenant responses when switching tenants.

### Verification Snapshot (2026-12-07)
- `portal/` typecheck (`npm run typecheck`): **clean** across `contracts`, `db`, `bff`, `web`.
- `portal/db`: `dashboard-repository.test.ts` **7/7 passed**.
- `portal/bff`: `guard`, `jobs`, `queue`, `cis`, `context`, `remediation-inputs`, `openapi`, `purview`, `purview-labels` — **all passed**.
- `portal/web`: `JobQueueTray`, `shell`, `LicensingReport`, `RemediationInputsPanel`, `CisWorksheet`, `remediation/page` — **6 files / 89 tests passed**.
- Pester: `Resolve-TenantLicenses`, `Import-ControlRegistry`, `RunContext`, `Get-PowerBISecurityConfig`, `EntraAdminRoleChecks`, `registry-integrity`, `Get-LicenseGates`, `Get-DefenderSecureMonConfig`, `tests/Orchestrator`, `Get-PurviewLabels`, `Connect-WorkerTenant`, `ScriptBinding`, `Get-ExoSecurityConfig`, `Get-DefenderSecurityConfig`, `BreakGlassMonitor`, `DkimSigning` — **all passed**.
- PSScriptAnalyzer: **0 warnings** on modified PowerShell files.

---

## Next Session Priority Plan

Start fresh with these three tracks in order (track 1 and track 2 establish the reusable components/patterns that track 3 generalizes across all frameworks):

### Track 1: Bring CIS Guided Remediation & Worksheet UX to CMMC (`/ssp`)
**Goal:** Give the CMMC 2.0 System Security Plan worksheet the same guided assessment + remediation polish that `CisWorksheet.tsx` now has, while keeping every CMMC-specific field intact.

- **Reference implementation (CIS):**
  - UI: `portal/web/src/components/cis-benchmark/CisWorksheet.tsx`, `CisInlineRemediation.tsx`, `CisFindingDetailDrawer.tsx`
  - BFF: `portal/bff/src/routes/cis.ts`, `portal/bff/src/domain/cis-benchmark/{catalog,merge,report}.ts`
- **Target (CMMC / SSP):**
  - UI: `portal/web/src/app/ssp/page.tsx`, `portal/web/src/components/ssp/SspQuestionnaire.tsx`, `portal/web/src/lib/sspApi.ts`
  - BFF: `portal/bff/src/routes/ssp.ts`, `portal/bff/src/domain/ssp/{practice-map,merge,document-content,document-docx,document-html}.ts`
- **Key capabilities to bring over (ideally by extracting shared components rather than copy-pasting):**
  1. **Inline guided remediation** per mapped check inside each CMMC practice card (live tenant input pickers including SITs, users, groups, domains, policies; allowlist toggle; dry-run / apply / verify; remediation guidance drawer).
  2. **Sticky batched post-fix re-assessment banner** (`pendingReassessSections` + opt-in `Auto re-assess after fixes` toggle) so operators can remediate several CMMC practices and re-assess affected sections once.
  3. **Walkthrough / guided review mode & bulk actions** for triaging practices and updating status/responsibility/decisions in batches.
  4. **Finding detail drawer** showing check current/recommended values, licensing state (`NotLicensed`), manual remediation steps, and live remediation history.
  5. **Preserve CMMC-specific fields:** Practice family & SPRS weight, implementation status (`Implemented` / `Partially Implemented` / `Planned` / `Not Applicable`), responsibility (`Customer` / `Shared` / `Inherited`), implementation narrative, evidence references, owner, POA&M target date, and DOCX/HTML SSP export.

### Track 2: Bring the Remediation Page (`/remediation`) Up to Speed Style- & UX-Wise
**Goal:** Unify visual language and workflow between `/remediation`, `/cis-benchmark`, and `/ssp` so operators have one consistent remediation experience everywhere.

- **Target files:**
  - `portal/web/src/app/remediation/page.tsx`
  - `portal/web/src/components/remediation/RemediationView.tsx`
  - `portal/web/src/components/remediation/RemediationPlanTable.tsx`
  - `portal/web/src/components/remediation/ApplyActionDialog.tsx`
  - `portal/web/src/components/remediation/RemediationInputsPanel.tsx`
  - `portal/web/src/components/remediation/RemediationAllowlistPanel.tsx`
  - `portal/web/src/components/remediation/RemediationHistoryTable.tsx`
- **Improvements to make:**
  1. Align card/table typography, status pills, theme tokens, inline expandable remediation drawers, and live input pickers with `CisInlineRemediation.tsx`.
  2. Surface per-check failure messages cleanly (leveraging the new `/v1/jobs` per-check error summary) instead of opaque failures.
  3. Add the same batched post-fix re-assessment banner + opt-in auto toggle on `/remediation` after applying single or bulk actions.
  4. Keep bulk apply and plan-sync controls clear, fast, and aligned with the job queue tray.

### Track 3: Generalized Multi-Framework Rollup & Tailored Compliance Worksheets
**Goal:** Extend the check-to-control rollup and guided remediation experience to the remaining 13 shipped compliance frameworks in `src/M365-Assess/controls/frameworks/`, with a shared core engine and framework-specific interface adapters where frameworks differ.

- **All 15 shipped frameworks (`src/M365-Assess/controls/frameworks/`):**
  - *Already have dedicated worksheets:* `cis-m365-v6.json` (CIS M365 v6.0.1), `cmmc.json` (CMMC 2.0)
  - *Ready to light up:*
    - `hipaa.json` — HIPAA Security Rule (Safeguard categories: Administrative / Physical / Technical, Required vs. Addressable implementation specs, risk analysis/documentation notes)
    - `pci-dss-v4.json` — PCI DSS v4.0.1 (12 Requirement families, Compensating Control / Customized Approach notes, RoC evidence artifacts)
    - `nist-800-53-r5.json` — NIST SP 800-53 Rev 5 (Control families AC/AU/IA/SC/SI/etc., baseline tags Low/Moderate/High)
    - `nist-csf.json` — NIST CSF 2.0 (Functions GV/ID/PR/DE/RS/RC -> Categories -> Subcategories)
    - `soc2-tsc.json` — SOC 2 Trust Services Criteria (Security/Availability/Confidentiality/Processing Integrity/Privacy criteria, observation period evidence)
    - `iso-27001.json` & `iso-27002.json` — ISO/IEC 27001:2022 & 27002:2022 (Annex A themes: Organizational / People / Physical / Technological, Statement of Applicability rationale)
    - `cisa-scuba.json` — CISA SCuBA (Product baselines: AAD/EXO/Defender/SPO/Teams, Shall vs. Should criticality)
    - `fedramp.json` — FedRAMP Rev 5 (Baseline impact level + SSP/POA&M alignment)
    - `essential-eight.json` — ASD Essential Eight (Maturity Levels ML1/ML2/ML3 per mitigation strategy)
    - `cis-controls-v8.json` — CIS Controls v8.1 (Implementation Groups IG1/IG2/IG3)
    - `stig.json` — DISA STIG (CAT I / CAT II / CAT III severity rollups)
    - `mitre-attack.json` — MITRE ATT&CK (Tactic/Technique coverage matrix)
- **Suggested architecture to design at the start of Track 3 (consider `/plan` or `/grill-me` with the user first):**
  1. **Shared backend framework rollup engine (`portal/bff/src/domain/frameworks/`):** Auto-discover the 15 framework JSONs (mirroring how the PowerShell module loads `controls/frameworks/*.json`), merge the tenant's latest assessment findings + `NotLicensed` status + remediation plans + persisted per-framework control decisions/notes, and expose `GET /v1/tenants/:tenantId/frameworks` and `GET /v1/tenants/:tenantId/frameworks/:frameworkId` (plus decision/note PATCH & bulk endpoints).
  2. **Shared React worksheet primitives (`portal/web/src/components/compliance-worksheet/`):** Extract the common pieces from `CisWorksheet` / `SspQuestionnaire` — summary header & rollup progress bar, search/status/auto-fixable filter bar, collapsible section/family rollup cards, shared `InlineRemediationPanel`, shared `FindingDetailDrawer`, sticky batched re-assessment banner, and walkthrough mode.
  3. **Framework-specific profile/UI adapters (slot-based):** Let each framework type declare its own:
     - Grouping hierarchy & badge metadata (e.g., CIS L1/L2 + E3/E5; CMMC Domain + SPRS; HIPAA Required/Addressable; PCI Req Family + Customized Approach; Essential Eight ML1-3; STIG CAT I-III).
     - Tailored attestation/evidence form fields (e.g., CMMC SSP narrative + POA&M; HIPAA documentation/addressable rationale; PCI compensating control; ISO 27001 SoA justification; generic decision/notes for the rest).
     - Export actions (e.g., CIS report, CMMC SSP DOCX/HTML, generic compliance workbook/evidence export).
  4. **Navigation:** Add a unified Frameworks Hub (`/frameworks` or under Compliance) listing all enabled frameworks with rollup compliance bars, drilling into `/frameworks/[frameworkId]` (while keeping `/cis-benchmark` and `/ssp` working as first-class views or routes backed by the same shared primitives).

---

## Open Finding (Deferred): Single Warm Worker Host per Tenant

Still open from earlier smoke testing in `portal/bff/src/jobs/worker-pool.ts`:
- The pool keeps one PowerShell host per `(tenant, credential purpose)` running jobs FIFO, and HTTP disconnects do not cancel queued reads.
- Heavy report pages can queue behind one another and hit timeouts during rapid navigation.
- Options to revisit when needed: allow 2-3 hosts per tenant (pick least busy), propagate HTTP abort signals to drop abandoned reads, or isolate slow report workers into their own lane.

---

## Verification Commands

```powershell
cd portal
npm run typecheck
npm run build --workspace @m365-assess/db
npm run build --workspace @m365-assess/bff
npm test --workspace @m365-assess/db
npm test --workspace @m365-assess/bff
npm test --workspace @m365-assess/web
```

Targeted Pester (always use `pwsh`, never `powershell.exe`):
```powershell
pwsh -NoProfile -Command "Invoke-Pester -Path './tests/Portal/Workers/<Name>.Tests.ps1' -Output Detailed"
```

PSScriptAnalyzer lint:
```powershell
pwsh -NoProfile -Command "Invoke-ScriptAnalyzer -Path './src/M365-Assess' -Recurse -Severity Warning"
```

---

## Environment Caveats

- **OpenAPI contract drift:** `portal/contracts/openapi/portal.v1.yaml` is enforced by `portal/bff/src/routes/openapi.test.ts`. Whenever routes change in `portal/bff/src/routes/openapi.ts`, rebuild `@m365-assess/bff` and regenerate `portal.v1.yaml` via `renderOpenApiYaml()` from `portal/bff/dist/routes/openapi.js`.
- **Workspace builds:** After editing `portal/db/src`, run `npm run build --workspace @m365-assess/db` so `@m365-assess/bff` typechecks against updated declarations.
- **BFF guard test:** `portal/bff/src/guard.test.ts` bans collector constructs (`securityconfighelper`, `Initialize-SecurityConfig`, `Add-Setting`, raw PowerShell cmdlet calls) inside `portal/bff/src`.
- **Pester 6.2.0 / 3.4.0 locally:** Prefer targeted file/folder Pester runs; full-suite local runs can trip over legacy Pester 5 mocks or `Get-LicenseReport.Tests.ps1` global `Test-Path` mock leakage.
- **Web Vitest flake:** `src/components/settings/Settings.test.tsx` occasionally flakes under full-suite jsdom load; rerun the file before treating it as a regression.
- **SQLite migrations:** Forward-only — always add a new numbered migration rather than editing an applied one.
- **Git & privacy rules:** Never commit tenant names, domains, or UPNs; never bump module version without explicit user approval; never force-push `main` (always use a feature branch + PR).
