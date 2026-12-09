# Handoff — M365-Assess Portal & Assessment Engine

_Last updated: 2026-12-09 (Phase 4A, 4B & Phase 5 Evidence Locker: PR #83, PR #84, and stacked branch `feat/phase-5-evidence-locker` adding the immutable content-addressed Evidence Locker with auto-capture from runs/remediations, freshness policies, and offline-verifiable Auditor Export ZIP packages)._

## Completed Batch (Phase 4A + Core 4B — `feat/phase-4a-environment-profile-and-frameworks`)

### 1. Per-Client Environment Profile (DB + BFF + Tenant Settings UI)
- **Contracts & Migration:** Added `portal/contracts/src/environment-profile.ts` (`@m365-assess/contracts/environment-profile`), forward-only migration `portal/db/migrations/0139_tenant_environment_profile.sql`, and `SqliteEnvironmentProfileRepository` with `audit_events` logging.
- **BFF & OpenAPI:** Mounted `GET`/`PUT /v1/tenants/:tenantId/environment-profile` (`portal/bff/src/routes/environment-profile.ts`), registered RBAC (`Tenant.Administration.Read` / `ReadWrite`) and OpenAPI (`portal.v1.yaml`).
- **UI:** Added `Environment Profile` tab to Tenant Detail (`portal/web/src/app/tenants/[id]/page.tsx` + `TenantEnvironmentProfilePanel.tsx`, honoring `?tab=environment`) and reusable `EnvironmentProfileChip.tsx` shown across compliance worksheets.

### 2. Multi-Surface Manual Control Catalog & Unified Rollup Engine
- **Catalog (`src/M365-Assess/controls/manual-controls.json`, added to `M365-Assess.psd1` `FileList`):** Authored 40 multi-surface controls across Windows/macOS endpoints (`WIN-*`, `MAC-*`), Windows & Linux servers (`SVR-*`, `LNX-*`), VMware & Hyper-V hypervisors (`HYP-*`), firewalls/switches (`NET-*` including SonicWall FIPS mode), wireless (`WIFI-*`), and governance docs (`DOC-*`), mapped to **CIS Controls v8 (IG1/IG2)** and cross-mapped across CMMC 2.0, HIPAA, PCI DSS, NIST 800-53/CSF, SOC 2, ISO 27001/27002, Essential Eight, and DISA STIG — each with applicability rules, verification steps, evidence prompts, and vendor-tailored playbooks.
- **Persistence & Rollup Engine:** Added migration `0140_framework_control_decisions.sql` (`SqliteFrameworkDecisionsRepository`), `@m365-assess/contracts/frameworks`, and `portal/bff/src/domain/frameworks/{catalog,cis-v8-safeguards,rollup}.ts` supporting Environment Profile auto-N/A scoping, vendor playbook resolution, decision review-date expiry, and seamless `manual` → `automated` checkId upgrades when future collectors emit findings.
- **BFF API:** Mounted `GET /v1/tenants/:tenantId/frameworks`, `GET /v1/tenants/:tenantId/frameworks/:frameworkId`, `PUT/DELETE .../controls/:controlId`, and bulk `PUT .../controls` (`Compliance.Frameworks.Read` / `ReadWrite`).

### 3. CIS Controls v8 (IG1/IG2) Worksheet, Enrolment & Cross-Client Fleet Matrix
- **Pages & Components (`portal/web/src/app/frameworks/`, `portal/web/src/components/frameworks/`):** Added `/frameworks` Hub card grid with per-framework readiness, surface coverage pills, and **Enrol / Unenrol + target profile** controls (`0141_tenant_framework_enrolments.sql`, `GET/PUT/DELETE /v1/tenants/:tenantId/frameworks/enrolments*`); `/frameworks/[frameworkId]` (featuring `/frameworks/cis-controls-v8`) built on shared `compliance-worksheet` primitives; and `/frameworks/fleet` (`GET /v1/frameworks/fleet`) cross-client Fleet Compliance Matrix ranked across caller-scoped tenants. Wired into `AppNav.tsx`.

### 4. Immutable Evidence Locker (`EPIC-043`, Phase 5 — `feat/phase-5-evidence-locker`)
- **Contracts & DB:** Added `@m365-assess/contracts/evidence`, migration `0142_evidence_locker.sql`, and `SqliteEvidenceRepository` (write-once `evidence_artifacts`, many-to-many `evidence_links`, `evidence_policies`, `evidence_exports`, plus `audit_events`).
- **Storage, Capture & Export (`portal/bff/src/domain/evidence/`):** Content-addressed SHA-256 `EvidenceBlobStore` with read-time tamper verification (`EvidenceIntegrityError`), `withEvidenceCapture` middleware capturing structured snapshots from assessment runs and before/after remediation applies across all 15 frameworks, freshness calculation (`fresh` / `expiring-soon` / `stale`), and offline-verifiable Auditor ZIP export (`README.txt`, `manifest.json`, `index.csv`, verified artifacts).
- **BFF & Web UI:** Mounted `/v1/tenants/:tenantId/evidence*` (`Compliance.Evidence.Read` / `ReadWrite`, deliberately no DELETE), synced `portal.v1.yaml`, added `/evidence` UI (`EvidenceLocker.tsx`) and nav item, and linked every control in `FrameworkWorksheet.tsx` directly to its filtered Evidence Locker view.

## Previously Completed & Merged Batch (2026-12-08)

All changes below are verified by CI and merged to `main` (remember to rebuild `portal` and restart `node scripts/dev.mjs` after pulling `main` so the BFF loads the rebuilt `portal/bff/dist`). Nothing in this batch bumps the module version.

### 1. Structured Finding Evidence, JSON Export & Collector Fixes (PR #78)
- **Structured finding provenance (`Export-AssessmentBridgeJson.ps1`, `portal/db/src/findings-import.ts`, `portal/contracts/src/cis.ts`, `portal/bff/src/domain/cis-benchmark/{merge,report}.ts`, `portal/bff/src/routes/cis.ts`, `CisFindingDetailDrawer.tsx`):** Captures observed/expected values, API/cmdlet source, timestamp, collection method, permissions, confidence, and raw snapshot; exposes `GET /v1/tenants/:tenantId/cis/report?format=json` evidence bundle export; expands `CisFindingDetailDrawer` with audit provenance, copyable summaries, and JSON download.
- **Licensing & audit log accuracy (`portal/bff/src/adapters/standards.ts`, `src/M365-Assess/controls/licensing-overlay.json`, `Get-AuditCoverage.ps1`, `Get-ComplianceSecurityConfig.ps1`):** Expanded E5 Defender/Purview service plan mappings (`THREAT_INTELLIGENCE`, `WINDEFATP`, `MTP`, `ADALLOM_S_*`, `M365_E5_SECURITY`, `IDENTITY_THREAT_PROTECTION`), gated `ENTRA-BREAKGLASS-002` on `MTP`, and fixed unified audit log detection (`COMPLIANCE-AUDIT-001` / `PURVIEW-AUDIT-001`) by querying via Exchange Online instead of IPPSSession.
- **Collector & remediation hardening:** Hardened `DEFENDER-ANTIMALWARE-001/002.ps1` (added `tests/Remediate/Scripts/AntiMalware.Tests.ps1`), `EntraPasswordAuthChecks.ps1`, `Get-StrykerIncidentReadiness.ps1` (also fixed T-0950 `IfAssignmentUnroll` + unused variable), `Get-HybridSyncReport.ps1`, and `Test-RemediationGate.ps1`.

### 2. Shared Compliance-Worksheet Primitives & CMMC `/ssp` Guided Remediation (PR #79)
- **Shared primitives (`portal/web/src/components/compliance-worksheet/`):** Extracted `types.ts`, `InlineRemediationPanel.tsx`, `FindingDetailDrawer.tsx`, `PendingReassessBanner.tsx`, and `useWorksheetRemediation.ts`. Refactored `CisInlineRemediation.tsx`, `CisFindingDetailDrawer.tsx`, and `CisWorksheet.tsx` to wrap these primitives with zero CIS regressions.
- **SSP backend & contracts (`portal/contracts/src/ssp.ts`, `portal/bff/src/domain/ssp/merge.ts`, `portal/bff/src/routes/ssp.ts`, `portal/bff/src/app.ts`, `portal/contracts/openapi/portal.v1.yaml`):** Added multi-run newest-result-per-check merging (so single-section re-assessments never blank other CMMC practices), enriched finding provenance, `NotLicensed` / `NotApplicable` outcomes (without falsely crediting SPRS), `checkContexts`, `assessmentSections`, and bulk practice update/clear (`PUT /v1/tenants/:tenantId/ssp/practices`).
- **CMMC `/ssp` UI (`portal/web/src/app/ssp/page.tsx`, `portal/web/src/components/ssp/SspQuestionnaire.tsx`, `portal/web/src/lib/sspApi.ts`):** Added inline guided remediation (live tenant pickers including Purview SITs, inline per-check allowlist toggle, dry-run/apply/verify, manual steps), sticky batched post-fix re-assessment banner + opt-in `Auto re-assess after fixes` toggle, readiness KPI tiles & progress bar, collapsible System Profile, rich filter bar, **Walkthrough mode**, **bulk selection & bulk status/responsibility/remediation bar**, and **Finding Detail Drawer** — preserving SPRS weights/scoring, Level 1 badges, responsibility, narrative, evidence, owner, POA&M target date, and Word/HTML export.

### 3. `/remediation` Page UX Alignment & Batched Re-Assessment (PR #80)
- **Unified workspace (`portal/web/src/app/remediation/page.tsx`, `RemediationView.tsx`, `RemediationPlanTable.tsx`, `ApplyActionDialog.tsx`, `RemediationHistoryTable.tsx`):** Auto-loads the tenant's latest remediation plan when `?planId=` is omitted; wires single & bulk Dry run / Apply through `ApplyActionDialog` with automatic check allowlisting; polls active jobs and surfaces concise `CHECK-ID: <reason>` error callouts inline on table rows, history rows, status banners, and the detail drawer; adds the shared sticky `PendingReassessBanner` + opt-in `Auto re-assess after fixes` toggle; adds search, bulk selection, Applied/Failed KPI tiles, disruption warnings, and inline `ManualSteps` in the detail drawer.

### 4. Multi-Surface MSP Roadmap Recorded in `MASTER_PLAN.md` (PR #81)
- Settled and documented the five-surface MSP model (M365, Windows/Linux Workstations & Servers, VMware/Hyper-V Hypervisors, Network & Wireless, Documentation), per-client **Environment Profile**, unified `manual` → `automated` control catalog anchored on **CIS Controls v8 (IG1/IG2)**, validating the 15 existing Intune scripts, and promoting the first-party Windows/Linux collector agent (`EPIC-048`) to a co-equal track alongside Phase 7 RMM integrations (`EPIC-045`).

---

## Next Session Priority Plan (`MASTER_PLAN.md` Phase 4A → 4B)

Start fresh in order below. Reference `MASTER_PLAN.md` (Phases 3, 4A, 4B, and the `2026-12-08` Decisions table) for full rationale.

### Priority 1: Per-Client Environment Profile (DB + BFF + Tenant Settings UI)
**Goal:** Let every customer tenant record its active infrastructure surfaces and vendor stack once so compliance worksheets automatically scope irrelevant controls to `not-applicable` (with explainable reason) and render vendor-tailored manual remediation playbooks.
- **Schema (`portal/db/` — add a new forward-only numbered migration):** Per-tenant `tenant_environment_profile` table storing:
  - Active surfaces: `m365`, `endpoint-windows`, `endpoint-macos`, `server-windows`, `server-linux`, `hypervisor`, `network`, `wireless`, `documentation` (every client has at least one office, so `network` & `wireless` default enabled).
  - Vendor & management stack:
    - `endpointManagement`: `intune-only` | `hybrid` | `rmm-only`
    - `hasOnPremServers`: boolean; `serverOs`: `windows` | `linux` | `both` | `none`
    - `hypervisor`: `vmware` (vCenter/vSphere/vSAN) | `hyper-v` | `both` | `none`
    - `firewallVendor`: `sonicwall` | `sonicwall-fips` | `fortigate` | `cisco` | `other`
    - `networkWirelessVendor`: `unifi` | `aruba` | `cisco` | `dell` | `other`
    - Optional notes (office count, regulated flags like HIPAA/CMMC L2/STIG-on-servers).
- **Contracts, BFF & OpenAPI:** `portal/contracts/src/environment-profile.ts`, `GET`/`PUT /v1/tenants/:tenantId/environment-profile`, and sync `portal/contracts/openapi/portal.v1.yaml`.
- **UI:** Clean editor in Tenant Settings / Profile (and quick summary chip + edit link inside compliance worksheets).

### Priority 2: Unified Multi-Surface Manual-First Control Catalog + Shared Framework Rollup Engine
**Goal:** Build the shared backend rollup engine (`portal/bff/src/domain/frameworks/`) and extend the control model so M365 automated checks, Intune checks, and manual Endpoint / Windows & Linux Server / Hypervisor / Network / Wireless checks all roll up into one consistent model.
- **Unified control shape (`surface`, `collectionMode: automated | manual`, `remediationMode: auto | manual`):**
  - Keep existing `src/M365-Assess/controls/registry.json` intact and add a structured multi-surface manual control catalog (e.g., `src/M365-Assess/controls/manual-controls.json` or modular per-surface JSON files) with stable check IDs (`WIN-*`, `LNX-*`, `HYP-*`, `NET-*`, `WIFI-*`) that map across **CIS Controls v8 (IG1/IG2)** first and cross-map to CMMC 2.0, HIPAA, PCI DSS, NIST 800-53/CSF, SOC 2, ISO 27001, and STIG.
  - Each manual control carries: `surface`, `applicabilityRule` (evaluated against the tenant's Environment Profile), `verificationSteps`, `evidencePrompt` (config export / screenshot / ticket), and `vendorPlaybooks` keyed by vendor (e.g., `sonicwall`, `sonicwall-fips`, `fortigate`, `unifi`, `aruba`, `cisco`, `dell`, `vmware`, `hyper-v`, `linux`, `windows`).
  - Future Intune, RMM, Auvik, or first-party Windows/Linux agent collectors will emit findings for these **same control IDs**, flipping them seamlessly from `manual` → `automated` without losing customer history or attestations.
- **Persistence (new forward-only SQLite migration):** Generic `framework_control_decisions` (keyed by `tenant_id`, `framework_id`, `control_id`) storing decision/status, justification, evidence refs, owner, review/expiry date, and optional framework-specific metadata JSON.
- **BFF API:** `GET /v1/tenants/:tenantId/frameworks`, `GET /v1/tenants/:tenantId/frameworks/:frameworkId`, `PUT/DELETE /v1/tenants/:tenantId/frameworks/:frameworkId/controls/:controlId`, and bulk `PUT /v1/tenants/:tenantId/frameworks/:frameworkId/controls`.

### Priority 3: CIS Controls v8 (IG1/IG2) Multi-Surface Worksheet & Unified `/frameworks` Hub
**Goal:** Light up **CIS Controls v8 (IG1/IG2)** first as the anchor standard MSP baseline, plus the `/frameworks` Hub and tailored worksheets for the remaining 12 shipped frameworks using `portal/web/src/components/compliance-worksheet/`.
- **CIS Controls v8 worksheet (`/frameworks/cis-controls-v8`):**
  - Filter by Implementation Group (`IG1`, `IG2`, `IG3`), `Surface` (M365, Endpoints, Windows Servers, Linux Servers, Hypervisors, Network, Wireless, Docs), `Automated vs Manual`, `Open / Gaps`, `Auto-fixable`, `Needs inputs`.
  - Renders vendor-tailored manual playbooks based on the tenant's Environment Profile, auto-scoped `Not applicable (from Environment Profile)` badges (overridable if needed), inline guided remediation (`InlineRemediationPanel`), `FindingDetailDrawer`, sticky `PendingReassessBanner`, Walkthrough mode, and Bulk actions.
- **Unified `/frameworks` Hub + remaining 12 frameworks (Phase 4B):**
  - Card grid with per-framework readiness progress bars, surface coverage breakdown (`automated` vs `manual` vs `unanswered`), drilling into `/frameworks/[frameworkId]` (keeping `/cis-benchmark` and `/ssp` as first-class views).
  - Tailored framework slot adapters: HIPAA (Required/Addressable + safeguards), PCI DSS v4 (12 reqs + Compensating Control), NIST 800-53 (baselines), NIST CSF 2.0 (Functions/Categories), SOC 2 TSC, ISO 27001/27002 (SoA rationale), CISA SCuBA (Shall/Should), FedRAMP, Essential Eight (ML1–3), DISA STIG (CAT I–III), MITRE ATT&CK.

### Priority 4: Validate & Enable the 15 Existing Intune Remediation Scripts (Live Tenant Track)
**Goal:** Unlock automated endpoint remediation immediately for Intune-managed workstation fleets (supporting the Intune-first migration strategy).
- **15 scripts already on disk (`src/M365-Assess/Remediate/Scripts/Intune/`), currently `not-started` in `docs/portal-specs/02-controls/remediation-matrix.csv`:**
  - `INTUNE-APPCONTROL-001`, `INTUNE-AUTODISC-001`, `INTUNE-ENCRYPTION-001`, `INTUNE-ENROLL-001`, `INTUNE-ENROLLMENT-001`, `INTUNE-FIPS-001`, `INTUNE-INVENTORY-001`, `INTUNE-MOBILECODE-001`, `INTUNE-MOBILEENCRYPT-001`, `INTUNE-PORTSTORAGE-001`, `INTUNE-REMOTEVPN-001`, `INTUNE-REMOVABLEMEDIA-001`, `INTUNE-UPDATE-001`, `INTUNE-VPNCONFIG-001`, `INTUNE-WIFI-001`.
  - Plus write a new remediation script for `INTUNE-FIREWALL-001` (currently check-only).
- Validate each script safely via `scripts/Invoke-RemediationValidation.ps1` against the test tenant (pilot device group where applicable) and record `approved` in `remediation-matrix.csv`.

---

## Open Finding (Deferred): Single Warm Worker Host per Tenant

Still open from earlier smoke testing in `portal/bff/src/jobs/worker-pool.ts`:
- The pool keeps one PowerShell host per `(tenant, credential purpose)` running jobs FIFO, and HTTP disconnects do not cancel queued reads.
- Heavy report pages can queue behind one another and hit timeouts during rapid navigation.
- Options to revisit when needed: allow 2–3 hosts per tenant (pick least busy), propagate HTTP abort signals to drop abandoned reads, or isolate slow report workers into their own lane.

---

## Verification Commands

```powershell
cd portal
npm run build --workspace @m365-assess/contracts
npm run build --workspace @m365-assess/db
npm run build --workspace @m365-assess/bff
npm run typecheck
npm test --workspace @m365-assess/db
npm test --workspace @m365-assess/bff
npm test --workspace @m365-assess/web
```

Targeted Pester (always use `pwsh`, never `powershell.exe`):
```powershell
pwsh -NoProfile -Command "Invoke-Pester -Path './tests/Common/IfAssignmentUnroll.Tests.ps1' -Output Detailed"
```

PSScriptAnalyzer lint (always include `-Settings './PSScriptAnalyzerSettings.psd1'`):
```powershell
pwsh -NoProfile -Command "Invoke-ScriptAnalyzer -Path './src/M365-Assess' -Recurse -Settings './PSScriptAnalyzerSettings.psd1' -Severity Warning"
```

---

## Environment Caveats

- **OpenAPI contract drift:** `portal/contracts/openapi/portal.v1.yaml` is enforced by `portal/bff/src/routes/openapi.test.ts`. Whenever routes change in `portal/bff/src/routes/openapi.ts`, rebuild `@m365-assess/bff` and regenerate `portal.v1.yaml` via `await renderOpenApiYaml()` from `portal/bff/dist/routes/openapi.js`.
- **Workspace builds:** After editing `portal/contracts/src` or `portal/db/src`, rebuild those workspaces so `@m365-assess/bff` and `@m365-assess/web` typecheck against updated declarations.
- **BFF guard test:** `portal/bff/src/guard.test.ts` bans collector constructs (`securityconfighelper`, `Initialize-SecurityConfig`, `Add-Setting`, raw PowerShell cmdlet calls) inside `portal/bff/src`.
- **T-0950 if-assignment unroll guard:** `tests/Common/IfAssignmentUnroll.Tests.ps1` fails CI if module PowerShell code assigns `$x = if (...) { @(...) }` and later counts/indexes `$x`; always wrap the whole statement as `$x = @(if (...) { ... })`.
- **Pester 6.2.0 / 3.4.0 locally:** Prefer targeted file/folder Pester runs; full-suite local runs can trip over legacy Pester 5 mocks or `Get-LicenseReport.Tests.ps1` global `Test-Path` mock leakage.
- **Web Vitest flake:** `src/components/settings/Settings.test.tsx` occasionally flakes under heavy jsdom load (both locally and in CI); rerun the file or failed CI job before treating it as a regression.
- **SQLite migrations:** Forward-only — always add a new numbered migration rather than editing an applied one.
- **Git & privacy rules:** Never commit tenant names, domains, or UPNs; never bump module version without explicit user approval; never force-push `main` (always use a feature branch + PR).
