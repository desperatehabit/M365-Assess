# Handoff — M365-Assess Portal & Assessment Engine

_Last updated: 2026-12-09 (Merged on `main`: PRs **#83–#91** covering Phases 4A, 4B, 5, 8, 9 + Intune Quick Wins + Shared Devices/RMM/Agent foundation; in-flight: Claude Track C **PR #92** `agent/**`, Claude Track D `feat/phase-6-intune-baseline-importer` `src/M365-Assess/Intune/**`; active portal build: Phase 6 Intune CIS & STIG Baseline Console, Phase 7A Live RMM/Network Adapters & Script Allow-List, Phase 7B Agent Evidence Upload & Release Channels, and Scheduler/Worker-Pool Hardening)._

## Merged on `main` (PRs #83–#91)

1. **PR #83** (`feat/phase-4a-environment-profile-and-frameworks` — **MERGED**)
   - Per-client **Environment Profile** (`0139_tenant_environment_profile.sql`, `@m365-assess/contracts/environment-profile`, `GET/PUT /v1/tenants/:tenantId/environment-profile`, Tenant Detail `Environment Profile` tab, reusable `EnvironmentProfileChip`).
   - **40-control multi-surface manual catalog** (`src/M365-Assess/controls/manual-controls.json`, registered in `M365-Assess.psd1` `FileList`) covering Windows/macOS endpoints (`WIN-*`, `MAC-*`), Windows & Linux servers (`SVR-*`, `LNX-*`), VMware & Hyper-V hypervisors (`HYP-*`), firewalls/switches (`NET-*` incl. SonicWall FIPS), wireless (`WIFI-*`), and governance docs (`DOC-*`), mapped to **CIS Controls v8 (IG1/IG2/IG3)** and cross-mapped to CMMC 2.0, HIPAA, PCI DSS, NIST 800-53/CSF, SOC 2, ISO 27001/27002, Essential Eight, and DISA STIG.
   - **Unified rollup engine & API** (`0140_framework_control_decisions.sql`, `@m365-assess/contracts/frameworks`, `portal/bff/src/domain/frameworks/`, `/v1/tenants/:tenantId/frameworks*`), **CIS Controls v8 (IG1/IG2)** worksheet, and `/frameworks` Hub across all 15 shipped frameworks.
2. **PR #84** (`feat/phase-4b-enrolment-and-fleet` — **MERGED**)
   - Per-client **framework enrolment** (`0141_tenant_framework_enrolments.sql`, `GET/PUT/DELETE /v1/tenants/:tenantId/frameworks/enrolments*`).
   - Cross-client **Fleet Compliance Matrix** (`GET /v1/frameworks/fleet` + `/frameworks/fleet` UI).
3. **PR #85** (`feat/phase-5-evidence-locker` — **MERGED**)
   - **Immutable Evidence Locker (`EPIC-043`, Phase 5):** `0142_evidence_locker.sql`, write-once `SqliteEvidenceRepository`, content-addressed SHA-256 `EvidenceBlobStore` with tamper detection (`EvidenceIntegrityError`), `withEvidenceCapture` middleware, freshness policies, offline-verifiable Auditor ZIP export, and `/evidence` UI.
4. **PR #86** (`feat/intune-quick-wins-remediation`, Claude — **MERGED**)
   - New `INTUNE-FIREWALL-001.ps1` remediation script, hardening + Pester coverage for the 15 existing `INTUNE-*` scripts (`src/M365-Assess/Remediate/Scripts/Intune/`). Ready for live test-tenant validation via `scripts/Invoke-RemediationValidation.ps1`.
5. **PR #87** (`feat/phase-9-policies-and-poam` — **MERGED**)
   - **Phase 9 Track A (`EPIC-046` — Policies & POA&M Portal):** migration `0143_policies_and_poam.sql`, `@m365-assess/contracts/policies`, `SqlitePoliciesPoamRepository`, template loader, variable substitution, immutable SHA-256 published versions archived in the Evidence Locker (`source: "policy"`), POA&M auto-proposal + live closure suggestions, DOCX/HTML/Markdown/CSV exports, and `/policies` + `/poam` consoles.
6. **PR #88** (`feat/phase-9-policy-templates`, Claude — **MERGED**)
   - **Phase 9 Track B:** Complete 20-document original MSP policy template library (`src/M365-Assess/controls/policy-templates/*.md` + `index.json`), Pester tests, and `M365-Assess.psd1` `FileList` registration.
7. **PR #89** (`feat/phase-6-8-devices-rmm-agent-foundation` — **MERGED**)
   - **Phases 6/7/8 Shared Device, RMM, Network & First-Party Agent Foundation:** migration `0144_unified_devices_and_agents.sql`, `@m365-assess/contracts/fleet-devices`, `SqliteFleetDevicesRepository`, vendor-neutral `RmmVendorAdapter` / `NetworkSourceAdapter` registry, cross-source reconciliation engine, posture-fact → EPIC-042 rollup bridge, `/v1/agent/enrol` & `/v1/agent/checkin` protocol, and `/devices/all` + `/devices/agents` consoles.
8. **PR #90** (`feat/phase-8-network-posture` — **MERGED**)
   - **Phase 8 (`EPIC-047` — Network, Wireless & Hypervisor Posture):** migration `0145_network_posture.sql`, `@m365-assess/contracts/network-posture`, `SqliteNetworkPostureRepository`, firmware currency & End-of-Support evaluator, cross-source fact disagreement surfacing, config-backup freshness, strictly operator-scoped external exposure prober, network boundary record + Evidence Locker diagram archival, EPIC-042 rollup integration, and `/devices/network` console.
9. **PR #91** (`fix/policies-test-with-real-templates` — **MERGED**)
   - Aligned BFF policy variable substitution tests with the real merged 20-template library from PR #88.

> After pulling or merging PRs to `main`, rebuild `portal` and restart `node scripts/dev.mjs` so the BFF loads the rebuilt `portal/bff/dist`. Nothing in this batch bumps the module version.

---

## In-Flight Parallel Tracks

Zero-conflict file ownership across parallel worktrees:
- **Antigravity (`portal/**` + `HANDOFF.md` / `MASTER_PLAN.md`):** Exclusively owns `portal/**` (migrations `0146+`, contracts, DB repositories, BFF routes/engines, Web UI).
- **Claude (separate git worktrees off `origin/main`):** Exclusively owns non-portal directories (`src/M365-Assess/**`, `tests/**`, `agent/**`, `docs/adr/**`, `.github/workflows/agent-ci.yml`).

### Claude — Track C (PR #92 — **OPEN**, `feat/phase-7b-portal-agent-collector`)
- **Worktree:** `C:/Projects/M365-Assess-agent`
- **Ownership:** `agent/**`, `docs/adr/ADR-0020-portal-agent.md`, `.github/workflows/agent-ci.yml`.
- **Delivered:** Single static Go binary for Windows & Linux collecting all 13 endpoint/server controls (`WIN-DISK-001`, `WIN-ADMIN-001`, `WIN-EDR-001`, `WIN-PATCH-001`, `WIN-FIREWALL-001`, `WIN-LOCK-001`, `SVR-PATCH-001`, `SVR-HARDEN-001`, `SVR-LOGGING-001`, `LNX-SSH-001`, `LNX-PATCH-001`, `LNX-FW-001`, `LNX-AUDIT-001`) over the Portal Agent API (`POST /v1/agent/enrol`, `POST /v1/agent/checkin`), read-only compile-time command/path allowlist, `0600` / SYSTEM+Administrators ACL state storage, `--dry-run` / `--output json` local mode, and systemd/Windows service CI smoke tests.

### Claude — Track D (In-Flight — `feat/phase-6-intune-baseline-importer`)
- **Worktree:** `C:/Projects/M365-Assess-intune-baseline`
- **Ownership:** `src/M365-Assess/Intune/Import-IntuneBaselinePackage.ps1`, `Compare-IntuneBaselineDrift.ps1`, `IntuneBaselineHelper.ps1`, `tests/Intune/**`, synthetic `tests/Fixtures/Intune/*.example`, `src/M365-Assess/M365-Assess.psd1` `FileList`.
- **Delivered:** Read-only baseline importer (Settings Catalog, Endpoint Security intents, Compliance/Device Configuration JSON, Group Policy `gpreport.xml` inside folder/zip/single file; strips tenant IDs/assignments/secrets; emits normalized `schemaVersion: "1.0.0"` package with `sourceKind`, `benchmarkVersion`, `sha256`, `importedAt`) and drift comparer classifying settings as `Aligned`, `Drifted`, `Missing`, or `Extra` with `controlFindings` (`source: "intune"`). Zero copyrighted CIS/STIG content committed.

---

## Active Portal Build Queue (`portal/**`) — Completed on Stacked Feature Branches

1. **Phase 6 (`EPIC-044` — Migration `0146`, branch `feat/phase-6-intune-cis-baselines`):** Intune CIS & STIG Baseline Console (`@m365-assess/contracts/intune-baselines`, `SqliteIntuneBaselinesRepository`, Baseline Package Registry accepting Track D normalized JSON packages, Staged Ring Deployments `pilot → broad → all` with rollback tracking, Time-Bound Expiring Exceptions, Baseline Drift Readback feeding `WIN-*` controls in EPIC-042 with `source: "intune"`, and `/intune/cis-baselines` UI wired into `AppNav.tsx`).
2. **Phase 7A (`EPIC-045` / `EPIC-047` — Migration `0147`, branch `feat/phase-7a-rmm-live-adapters`):** Live HTTP client implementations behind `RmmVendorAdapter` / `NetworkSourceAdapter` for NinjaOne, ConnectWise Automate, and Auvik (with recorded fixture contract tests and credentials fetched via `CredentialStore` by `secretRef`), plus Approved Script Allow-List & Gated Dispatch (`rmm_scripts` / `rmm_dispatches`, off by default per connection, separate `Endpoint.RmmScriptDispatch.ReadWrite` RBAC permission, audited output archived into the Evidence Locker).
3. **Phase 7B (`EPIC-048` — Migration `0148`, branch `feat/phase-7b-agent-evidence-releases`):** `POST /v1/agent/evidence` (uploading on-device artifacts with SHA-256 verification straight into the Evidence Locker) and `GET/PUT /v1/agent-releases` (signed release channel promotion `pilot → all` on `/devices/agents`), plus end-to-end BFF integration test (`portal/bff/src/routes/agent-e2e.test.ts`) matching Claude's `agent/internal/portal/wire.go` structs confirming `WIN-*` / `SVR-*` / `LNX-*` controls flip in `/frameworks/cis-controls-v8` from `manual` → `automated`.
4. **Hardening & Closeout (branch `feat/phase-hardening-freshness-scheduler`):**
   - Wired daily `evidence-freshness` (`Invoke-EvidenceFreshnessScan`, EPIC-043) & `policy-review-overdue` (`Invoke-PolicyReviewScan`, EPIC-046) recurring background alert scans into `SYSTEM_TIMERS` & `maintenance.ts` (raising deduplicated EPIC-029 alerts).
   - Resolved the deferred single-warm-worker-host finding in `portal/bff/src/jobs/worker-pool.ts`: least-busy multi-host pool (`maxHostsPerTenant: 2`, `maxHosts: 8`), isolated `"report"` lane for slow report entrypoints, and immediate `JobCancelledError` cancellation when an `AbortSignal` fires while queued.
   - **Next operator live-tenant steps (require tenant credentials):**
     - Run `pwsh -NoProfile -File ./scripts/Invoke-RemediationValidation.ps1` against the pilot group on the test tenant to validate PR #86's 15+ `INTUNE-*` scripts and mark `approved` in `remediation-matrix.csv`.
     - Onboard the customer Business Premium tenant via `/tenants` → Onboarding Wizard, configure its Environment Profile, enrol in `cis-controls-v8` (IG1/IG2), and run initial assessment + baseline readback.

---

## Shared Wire Protocols

### Portal Agent API (Antigravity ↔ Claude Track C)
- **`POST /v1/agent/enrol`** (authenticated by one-time/limited `enrolmentToken`): returns `agentId`, `deviceId`, `tenantId`, `agentSecret`, `role`, `checkInIntervalSeconds`, `checkSetVersion`.
- **`POST /v1/agent/checkin`** (Header: `X-Agent-Token: agsec_...`): submits `facts[]` and `findings[]`, returns `acceptedFacts`, `acceptedFindings`, `serverTime`.
- **`POST /v1/agent/evidence`** (Phase 7B, Header: `X-Agent-Token: agsec_...`): uploads read-only on-device evidence artifacts (base64/UTF-8 content + `checkIds[]` + `kind` + `title`) straight into the tenant's Evidence Locker with SHA-256 verification.

### Intune Baseline Package & Drift Schema (Antigravity ↔ Claude Track D)
- **`schemaVersion`: `"1.0.0"`**, `sourceKind`: `"cis-intune-build-kit" | "microsoft-security-baseline" | "disa-stig" | "custom"`, `benchmarkVersion`, `level`, `sha256`, `importedAt`, `policies[]` (`policyKey`, `name`, `description`, `platform`, `policyType`, `format`, `technologies`, `policyJson`, `settings[]`, `settingCount`, `contentHash`, `provenance`).
- **Drift report:** `comparedAt`, `baseline`, `matchBy`, `summary` (`aligned`, `drifted`, `missing`, `extra`, `policiesCompared`, `policiesMissing`, `livePoliciesUnmatched`, `identical`), `policies[]`, `findings[]`, `controlFindings[]` (`source: "intune"`).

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
- **SQLite migrations:** Forward-only — always add a new numbered migration rather than editing an applied one (next migration is `0149_*` after `feat/phase-hardening-freshness-scheduler`).
- **Git & privacy rules:** Never commit tenant names, domains, or UPNs; never bump module version without explicit user approval; never force-push `main` (always use a feature branch + PR).
