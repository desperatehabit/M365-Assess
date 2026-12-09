# Handoff — M365-Assess Portal & Assessment Engine

_Last updated: 2026-12-09 (Open PR train: **#83** Phase 4A Environment Profile + Multi-Surface Controls + CIS v8/Frameworks Hub, **#84** Phase 4B Enrolment + Fleet Compliance Matrix, **#85** Phase 5 Immutable Evidence Locker, **#86** Phase 4A Intune Quick Wins, and **#87** Phase 9 Policies Lifecycle + POA&M Console)._

## Active PR Train (Ready for Review / Merge)

Merge order (zero conflicts between the portal train and the PowerShell Intune PR):
1. **PR #83** (`feat/phase-4a-environment-profile-and-frameworks` → `main`, **all CI checks green**)
   - Per-client **Environment Profile** (`0139_tenant_environment_profile.sql`, `@m365-assess/contracts/environment-profile`, `GET/PUT /v1/tenants/:tenantId/environment-profile`, Tenant Detail `Environment Profile` tab, reusable `EnvironmentProfileChip`).
   - **40-control multi-surface manual catalog** (`src/M365-Assess/controls/manual-controls.json`, added to `M365-Assess.psd1` `FileList`) covering Windows/macOS endpoints (`WIN-*`, `MAC-*`), Windows & Linux servers (`SVR-*`, `LNX-*`), VMware & Hyper-V hypervisors (`HYP-*`), firewalls/switches (`NET-*` incl. SonicWall FIPS), wireless (`WIFI-*`), and governance docs (`DOC-*`), mapped to **CIS Controls v8 (IG1/IG2/IG3)** and cross-mapped to CMMC 2.0, HIPAA, PCI DSS, NIST 800-53/CSF, SOC 2, ISO 27001/27002, Essential Eight, and DISA STIG — with applicability rules, verification steps, evidence prompts, and vendor playbooks.
   - **Unified rollup engine & API** (`0140_framework_control_decisions.sql`, `@m365-assess/contracts/frameworks`, `portal/bff/src/domain/frameworks/`, `/v1/tenants/:tenantId/frameworks*`), **CIS Controls v8 (IG1/IG2)** worksheet, and `/frameworks` Hub across all 15 shipped frameworks.
2. **PR #84** (`feat/phase-4b-enrolment-and-fleet`, stacked on #83)
   - Per-client **framework enrolment** (`0141_tenant_framework_enrolments.sql`, `GET/PUT/DELETE /v1/tenants/:tenantId/frameworks/enrolments*`, Enrol/Unenrol + target profile on `/frameworks`).
   - Cross-client **Fleet Compliance Matrix** (`GET /v1/frameworks/fleet` + `/frameworks/fleet` UI, caller-scoped, vendor stack summary, MSP Core vs All 15 toggle).
3. **PR #85** (`feat/phase-5-evidence-locker`, stacked on #84)
   - **Immutable Evidence Locker (`EPIC-043`, Phase 5):** `0142_evidence_locker.sql`, write-once `SqliteEvidenceRepository`, content-addressed SHA-256 `EvidenceBlobStore` with read-time tamper detection (`EvidenceIntegrityError`), `withEvidenceCapture` middleware automatically capturing structured configuration snapshots from completed assessment runs & `remediation-before`/`remediation-after` applies across all 15 frameworks, freshness policies (`fresh` / `expiring-soon` / `stale`), offline-verifiable Auditor ZIP export (`README.txt`, `manifest.json`, `index.csv`, verified blobs), `/evidence` UI, and direct control-to-evidence links from `FrameworkWorksheet.tsx`.
4. **PR #86** (`feat/intune-quick-wins-remediation` → `main`, **Claude**)
   - New `INTUNE-FIREWALL-001.ps1` remediation script, hardening + Pester coverage for the 15 existing `INTUNE-*` scripts (`src/M365-Assess/Remediate/Scripts/Intune/`). Ready for live test-tenant validation via `scripts/Invoke-RemediationValidation.ps1`.
5. **PR #87** (`feat/phase-9-policies-and-poam`, stacked on #85)
   - **Phase 9 (`EPIC-046` — Policies & POA&M Portal):** migration `0143_policies_and_poam.sql`, `@m365-assess/contracts/policies`, `SqlitePoliciesPoamRepository`, template loader reading `src/M365-Assess/controls/policy-templates/index.json` (with 20-template fallback until Track B merges), variable substitution from tenant + Environment Profile, immutable SHA-256 published versions archived in the Evidence Locker (`source: "policy"`) and feeding `policy` findings into EPIC-042 rollup, POA&M auto-proposal from failing controls + live closure suggestions, Word/HTML/Markdown/CSV exports, and `/policies` + `/poam` consoles wired into `AppNav.tsx`.

> After merging PRs to `main`, rebuild `portal` and restart `node scripts/dev.mjs` so the BFF loads the rebuilt `portal/bff/dist`. Nothing in this batch bumps the module version.

---

## Active Parallel Sprint — Phase 9 (`EPIC-046`: Policies, SSP & POA&M)

Two non-overlapping parallel tracks with **zero file overlap** and one agreed JSON contract:

### Track A — Antigravity (`portal/**`, branch `feat/phase-9-policies-and-poam` stacked on #85)
**Exclusive ownership:** `portal/**` only (migrations `0143+`, contracts, BFF, Web UI).
1. **Contracts & Migration (`0143_policies_and_poam.sql`):**
   - `policy_documents`, `policy_versions` (immutable once published, SHA-256 hashed), `policy_control_map`
   - `poam_items` & `poam_milestones` (linked to `(frameworkId, controlId)`, remediation plans, and evidence artifacts)
2. **Policy Engine & Rollup Integration (`portal/bff/src/domain/policies/`):**
   - Loads `src/M365-Assess/controls/policy-templates/index.json` + `.md` files (with a clean fallback catalog until Track B merges so PRs test independently!).
   - Substitutes per-client variables (`{{clientName}}`, `{{m365TenantDomain}}`, `{{effectiveDate}}`, `{{securityOfficer}}`, `{{reviewCadence}}`, `{{firewallVendor}}`, `{{networkWirelessVendor}}`, `{{hypervisor}}`, plus custom tenant variables).
   - Publishing a policy freezes a SHA-256-hashed version, stores it in the Evidence Locker (`source: "policy"`), and feeds `policy` findings into `portal/bff/src/domain/frameworks/rollup.ts` so mapped documentation controls turn `in-place` (and overdue reviews degrade cleanly to `partial`).
3. **POA&M Engine & Exports (`portal/bff/src/domain/poam/`):**
   - Auto-proposes POA&M items from failing/partial controls across any framework; proposes closure with newest passing evidence attached when the control passes.
   - Exports Policies and POA&M as HTML & Word (`.docx`) using existing `document-html.ts` / `document-docx.ts`.
4. **BFF Routes, OpenAPI & Web UI:**
   - `/v1/policy-templates`, `/v1/tenants/:tenantId/policies*`, `/v1/tenants/:tenantId/poam*`
   - `/policies` (`PoliciesConsole.tsx`) and `/poam` (`PoamConsole.tsx`), wired into `AppNav.tsx` and linked from `FrameworkWorksheet.tsx`.

### Track B — Claude (`src/M365-Assess/controls/policy-templates/**` + `tests/controls/`, fresh worktree off `origin/main`)
**Exclusive ownership:** `src/M365-Assess/controls/policy-templates/**`, `tests/controls/policy-templates.Tests.ps1`, and adding those paths to `src/M365-Assess/M365-Assess.psd1` `FileList` (do **not** touch `portal/**`, `MASTER_PLAN.md`, or `HANDOFF.md`).
- Author the **20 original, redistributable Markdown MSP Policy Templates** listed in `docs/portal-specs/01-feature-epics/EPIC-046-policy-ssp-poam/SPEC.md` §11.5:
  1. `information-security-policy.md` — Information Security Policy (umbrella)
  2. `access-control-policy.md` — Access Control (incl. remote access)
  3. `identification-authentication-policy.md` — Identification & Authentication
  4. `acceptable-use-policy.md` — Acceptable Use
  5. `security-awareness-training-policy.md` — Security Awareness & Training
  6. `audit-logging-monitoring-policy.md` — Audit Logging & Monitoring
  7. `configuration-change-management-policy.md` — Configuration & Change Management (referencing CIS / STIG baselines)
  8. `incident-response-plan.md` — Incident Response Plan
  9. `system-maintenance-policy.md` — System Maintenance
  10. `media-protection-disposal-policy.md` — Media Protection & Disposal
  11. `personnel-security-policy.md` — Personnel Security
  12. `physical-protection-policy.md` — Physical Protection
  13. `risk-assessment-management-policy.md` — Risk Assessment & Management
  14. `security-assessment-monitoring-policy.md` — Security Assessment & Monitoring
  15. `system-communications-protection-policy.md` — System & Communications Protection
  16. `system-information-integrity-policy.md` — System & Information Integrity
  17. `contingency-backup-recovery-policy.md` — Contingency, Backup & Recovery
  18. `third-party-vendor-management-policy.md` — Third-Party & Vendor Management
  19. `data-classification-handling-policy.md` — Data Classification & Handling
  20. `hipaa-privacy-breach-sanctions-policy.md` — HIPAA Privacy, Breach Notification & Sanctions

#### Shared Contract: `src/M365-Assess/controls/policy-templates/index.json`
Both Track A (Portal loader) and Track B (Template library) agree on this exact JSON schema:
```json
{
  "schemaVersion": "1.0.0",
  "provenance": "Original M365-Assess redistributable MSP policy starter templates (MIT).",
  "templates": [
    {
      "id": "incident-response-plan",
      "title": "Incident Response Plan",
      "category": "Incident Response",
      "version": "1.0.0",
      "file": "incident-response-plan.md",
      "reviewCadenceDays": 365,
      "summary": "Establishes incident detection, escalation, containment, notification, and annual tabletop testing.",
      "variables": ["clientName", "effectiveDate", "securityOfficer", "m365TenantDomain", "reviewCadence"],
      "checkIds": ["DOC-IR-001"],
      "frameworks": {
        "cis-controls-v8": ["17.1", "17.2", "17.3", "17.4", "17.7"],
        "cmmc": ["IR.L2-3.6.1", "IR.L2-3.6.2", "IR.L2-3.6.3"],
        "hipaa": ["164.308(a)(6)(i)", "164.308(a)(6)(ii)"],
        "pci-dss": ["12.10.1", "12.10.2"],
        "nist-800-53": ["IR-1", "IR-3", "IR-8"],
        "soc2": ["CC7.4"],
        "iso-27001": ["5.24"]
      }
    }
  ]
}
```
- **Standard template variables** (double curly braces): `{{clientName}}`, `{{m365TenantDomain}}`, `{{effectiveDate}}`, `{{securityOfficer}}`, `{{reviewCadence}}`, `{{firewallVendor}}`, `{{networkWirelessVendor}}`, `{{hypervisor}}`, `{{endpointManagement}}`.
- Add a Pester validation test `tests/controls/policy-templates.Tests.ps1` verifying all 20 entries in `index.json` resolve to existing `.md` files, have valid non-empty sections, declare only valid variable names, have non-empty framework mappings, and match `M365-Assess.psd1` `FileList`.

---

## Upcoming Tracks (After Phase 9)

1. **Live-Tenant Intune Validation (Operator + PR #86):** Validate the 15+ Intune scripts via `scripts/Invoke-RemediationValidation.ps1` against the pilot group on the test tenant and mark `approved` in `remediation-matrix.csv`.
2. **Phases 6, 7 & 8 Shared `Device` & `DeviceSourceLink` Model:** Unlocks Intune CIS Build Kit importer (`EPIC-044`), RMM adapters (`EPIC-045` — NinjaOne / Automate), First-Party Windows & Linux Collector Agent (`EPIC-048` — co-equal track), and Network/Wireless/Hypervisor collectors (`EPIC-047` — Auvik / UniFi / SonicWall / VMware / Hyper-V).
3. **Phase 2 & Priority Track Closeout:** Finish live-tenant verification of remaining `fixed-unverified` tickets and onboard the customer Business Premium tenant.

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

- **OpenAPI contract drift:** `portal/contracts/openapi/portal.v1.yaml` is enforced by `portal/bff/src/routes/openapi.test.ts`. Whenever routes change in `portal/bff/src/routes/openapi.ts`, rebuild `@m365-assess/bff` and regenerate `portal.v1.yaml` via `await renderOpenApiYaml()` from `portal/bff/dist/routes/openapi.js`. OpenAPI fragment path keys omit the `/v1` prefix.
- **Workspace builds:** After editing `portal/contracts/src` or `portal/db/src`, rebuild those workspaces so `@m365-assess/bff` and `@m365-assess/web` typecheck against updated declarations.
- **BFF guard test:** `portal/bff/src/guard.test.ts` bans collector constructs (`securityconfighelper`, `Initialize-SecurityConfig`, `Add-Setting`, raw PowerShell cmdlet calls) inside `portal/bff/src`.
- **T-0950 if-assignment unroll guard:** `tests/Common/IfAssignmentUnroll.Tests.ps1` fails CI if module PowerShell code assigns `$x = if (...) { @(...) }` and later counts/indexes `$x`; always wrap the whole statement as `$x = @(if (...) { ... })`.
- **Pester 6.2.0 / 3.4.0 locally:** Prefer targeted file/folder Pester runs; full-suite local runs can trip over legacy Pester 5 mocks or `Get-LicenseReport.Tests.ps1` global `Test-Path` mock leakage.
- **Web Vitest flake:** `src/components/settings/Settings.test.tsx` occasionally flakes under heavy jsdom load (both locally and in CI); rerun the file or failed CI job before treating it as a regression.
- **SQLite migrations:** Forward-only — always add a new numbered migration rather than editing an applied one (next migration is `0143_*` on `feat/phase-9-policies-and-poam`).
- **Git & privacy rules:** Never commit tenant names, domains, or UPNs; never bump module version without explicit user approval; never force-push `main` (always use a feature branch + PR).
