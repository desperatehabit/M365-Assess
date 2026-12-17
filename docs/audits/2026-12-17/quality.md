# Quality / Test / CI Audit — M365-Assess (2026-12-17, main @ 3df2ef98)

Read-only audit. No repo files were changed. Raw outputs are next to this file in the scratch `audit/` directory
(`typecheck.txt`, `vitest_*.txt`, `pester/*.json`, `pester_summary.txt`, `lint_src.txt`, `lint_workers.txt`,
`npm_audit_*.json`, `web_untested_pages.txt`, `cov/coverage.xml`).

## 1. Results at a glance

| Suite | Command | Result | Duration |
|---|---|---|---|
| Portal typecheck (contracts, db, bff, web) | `(cd portal && npm run typecheck)` — every workspace script is `tsc --noEmit`; contracts/db `dist` is newer than src, so not stale | PASS, 0 errors | 19 s |
| contracts vitest | `npx vitest run` | 5 files / 55 tests PASS | 2.2 s |
| db vitest | `npx vitest run` | 61 files / 356 tests PASS | 14.9 s |
| bff vitest | `npx vitest run` | 425 files / 4,832 tests PASS (branding.test.ts did not flake) | 58.9 s |
| web vitest, as briefed | `npx vitest run` | 41 files / 282 tests FAIL, 143 files / 1,468 pass. Every failure is `ReferenceError: document/window/HTMLAnchorElement is not defined` (see QA-06) | 58.2 s |
| web vitest, as CI runs it | `npx vitest run --environment jsdom` (the package `test` script) | 184 files / 1,750 tests PASS (Settings.test.tsx did not flake) | 55.7 s |
| OpenAPI drift | `bff/src/routes/openapi.test.ts` | 10/10 PASS, including "does not drift from the checked-in portal.v1.yaml", "lists every mounted endpoint in the permission registry" and "lists every endpoint a route module declares" | 0.4 s |
| Pester (each tests/ folder, each root file and each tests/Common file in its own pwsh) | `Invoke-Pester -PassThru` | 11,044 tests: 11,020 passed, 0 failed, 24 skipped, 0 not run | about 15 min wall clock (Portal 183 s, Remediate 158 s, Entra 85 s, Smoke 76 s) |
| Pester tests/Common as one run (said to hang) | same | Did not hang: 806 tests, 805 passed, 1 skipped, 44 s with `-Output None`. The hang may happen only with Detailed output, or it has been fixed | 44 s |
| Go agent | `go vet ./... && go test ./...` | NOT RUN: Go is not installed on this machine. Agent CI on main is green (see section 6) | — |
| PSScriptAnalyzer src/M365-Assess | repo settings, Severity Warning | 0 findings | 94 s |
| PSScriptAnalyzer portal/workers | repo settings, Severity Warning | 47 findings (2 Error, 45 Warning), see QA-02 | 71 s |
| npm audit portal (`--omit=dev`) | | 1 critical (next), 1 high (source-map-js), 1 moderate (semver). All come in through next 16.3.6 | — |
| npm audit root (Babel report build) | | 0 with `--omit=dev`; 6 with dev deps included (4 moderate, 2 high) | — |

Skipped Pester tests by folder: Behavior 3, Deploy 8, Portal 8, Intune 1, Remediate 1, Setup 1, Smoke 1, Common/Connect-Service 1.
The last full CI Pester run (2026-12-11, PS 7.6) had 10,990 passed and 33 skipped. Line coverage was 17,574 / 21,333 lines (82.4%) against the 65% gate.

## 2. Findings

### QA-01 — Medium — CI cancels push runs on main, so many merge commits never get a full CI result
- **Location:** `.github/workflows/ci.yml` (`concurrency: group: ci-${{ github.ref }}`, `cancel-in-progress: true`). `agent-ci.yml` uses the same pattern.
- **Evidence:** 20 of the last 100 CI runs were cancelled. On main, the cancelled pushes include:
  - five merge commits (PRs #83, #84, #85, #87, #89) pushed between 19:05 and 19:06 on 2026-12-09
  - #92 and #98/#99 on 2026-12-10
  - "feat(agent): evidence upload…" and "feat(network): read-only Hyper-V…" at 23:18 on 2026-12-11, when the surviving run failed on `Connect-WorkerTenant (T-0826) … every Graph- or Exchange-calling entrypoint connects and disconnects its tenant`
  - "feat(deploy): self-hosted MeshCentral stack…" at 23:56 on 2026-12-11

  CI had 3 failures on main in the last 50 runs. Each was fixed by a later commit, but the cancelled commits in between were never verified.
- **Recommendation:** Cancel in-progress runs only for PRs: `cancel-in-progress: ${{ github.event_name == 'pull_request' }}`. Each main SHA then gets a result, which matters for bisecting and for picking a release commit.

### QA-02 — Medium — portal/workers PowerShell is not linted in CI and has 47 analyzer findings, 2 of them Error severity
- **Location:** `portal/workers/**`. The PSScriptAnalyzer step in `ci.yml` runs only on `./src/M365-Assess`.
- **Evidence (by rule):**

  | Count | Rule | Severity |
  |---|---|---|
  | 13 | PSAvoidAssignmentToAutomaticVariable (`$event`) | Warning |
  | 11 | PSAvoidUsingEmptyCatchBlock | Warning |
  | 8 | PSUseApprovedVerbs | Warning |
  | 5 | PSUseDeclaredVarsMoreThanAssignments | Warning |
  | 4 | PSAvoidUsingPlainTextForPassword | Warning |
  | 2 | PSAvoidAssignmentToAutomaticVariable (`$error`) | Error |
  | 2 | PSPossibleIncorrectComparisonWithNull | Warning |
  | 2 | PSUseSupportsShouldProcess | Warning |

  Where they are:
  - **`$error` (Error):** `M365Portal.Workers/Reset-UserMfa.ps1:173,176` (`$error = $null` / `$error = $failures -join '; '`). I checked this in pwsh 7: inside a function it creates a local variable and the returned value is correct. So this is a hazard, not a live bug.
  - **`$event`:** `run-baseline.ps1:86`, `run-standards.ps1:91,95`, `verify-remediation.ps1:139-140`, `Invoke-AlertEvaluation.ps1:429-471`, `Invoke-RemediationApply.ps1:276`, `Invoke-RemediationVerify.ps1:176-177`, `Invoke-Standard.ps1:213-214`.
  - **Empty catches:** `Deploy-CaTemplate.ps1:225,279`, `Get-RoleAssignments.ps1:154,200`, `Set-CaNamedLocation.ps1:302` and others. Swallowed errors in tenant-writing workers hide failures.
  - **Unapproved verbs:** `Render-Template`, `Inject-BrandingIntoHtml`, `Escape-Html`, `Calculate-GroupUsage`, `Extend-JitGrant`, `Sort-AuditSearchRows`.
  - **PlainTextForPassword:** `Test-TenantConnection.ps1` (`$CredentialRef`/`$CredentialRecord`). Probably false positives; suppress them with a justification.
- **Recommendation:** Add `./portal/workers` to the CI PSScriptAnalyzer step. Rename `$error`/`$event` (for example `$errorText`/`$evt`), and log or comment the empty catches. Rename the unapproved-verb helpers, or suppress with a reason.

### QA-03 — Medium — the 65% coverage gate leaves out the largest and riskiest PowerShell, and portal TypeScript has no coverage at all
- **Location:** `ci.yml` `test` job, `CodeCoverage.Path`. There is no portal coverage configuration.
- **Evidence:**
  - The gated paths are the orchestrator, Common, Entra, Exchange-Online, Security, Intune, Collaboration, PowerBI, Purview, SOC2, ActiveDirectory, Orchestrator, Inventory and Network.
  - These are excluded:
    - `src/M365-Assess/Remediate/`: 264 files, about 23.6k lines. This is the tenant-writing code and the largest folder.
    - `Setup/`: 3.5k lines
    - `Backup/`, `ValueOpportunity/`, `Windows/`, `Networking/`
    - all of `portal/workers` (163 module files plus about 160 entrypoint scripts)
  - The reported 82.4% covers only about 21k of roughly 50k+ lines of PowerShell.
  - Portal side: no workspace has a vitest config or a coverage provider (`@vitest/coverage-*` is not installed), and the `portal` CI job runs tests with no coverage threshold.
- **Recommendation:** Add `Remediate/`, `Setup/` and `portal/workers/M365Portal.Workers/` to the coverage paths. You can report them first and gate them later, or gate them per folder. Add `@vitest/coverage-v8` with a starting threshold for bff and web, at least as an advisory artifact.

### QA-04 — Medium — the XLSX matrix export and the main orchestrator have very low line coverage
- **Location:** `src/M365-Assess/Common/Export-ComplianceMatrix.ps1`, `src/M365-Assess/Invoke-M365Assessment.ps1`
- **Evidence:** CI coverage artifact (run 48900719169, 2026-12-11):

  | File | Lines covered | Coverage |
  |---|---|---|
  | `Export-ComplianceMatrix.ps1` | 34 / 459 | 7.4% |
  | `Invoke-M365Assessment.ps1` | 269 / 896 | 30.0% |
  | `Entra/Get-LicenseReport.ps1` | | 43.9% |
  | `Orchestrator/Test-ModuleCompatibility.ps1` | | 46.6% |
  | `Exchange-Online/Get-EmailSecurityReport.ps1` | | 50.0% |
  | `Orchestrator/Compare-M365Baseline.ps1` | | 57.0% |

  `releases.md` lists XLSX validation as a manual live-test step, so this artifact relies almost entirely on human checking.
- **Recommendation:** Add fixture-driven tests for `Export-ComplianceMatrix`. Assert the sheet names, the framework columns and the row counts. ImportExcel can read the file back, or open the zip XML directly. Add tests for the `Invoke-M365Assessment` section-dispatch and baseline/AutoBaseline paths, which the v2.9.0 post-mortem names as historic escape routes.

### QA-05 — High (exploitability probably reduced) — Next.js 16.3.6 in the portal has 16 open advisories, including unauthenticated RCE; the fix is a lockfile-only bump
- **Location:** `portal/web/package.json` (`"next": "^16.3.6"`), `portal/package-lock.json`
- **Evidence:** `npm audit --omit=dev` reports next 16.0.0–16.4.4 as critical. The advisories include:
  - GHSA-2464-fhr4-w9xw: unauthenticated RCE in Image Optimization with SVG
  - GHSA-673q-mjm6-r5xr: RCE in `use cache` functions returning typed arrays
  - GHSA-cjq9-62q9-8jv4: SSRF in Image Optimization
  - several cache-poisoning and disclosure issues, including GHSA-f3mh-rxg3-f5g2 (HttpOnly cookie exposure on Edge routes)

  Through next's dependency tree there are also `source-map-js` 1.2.1 (high, DoS) and `semver` 7.8.5 (moderate, ReDoS). `npm audit` reports a fix as available. Latest is next 16.5.3, which is inside the existing `^` range.

  Mitigating factors: `portal/web/src` does not import `next/image` and has no `"use cache"`. But the `/_next/image` optimizer route is still served by `next start` unless `images.unoptimized` is set.
- **Process gap:** the only `npm audit` step in CI (`quality-gates`, advisory) audits the root Babel package, not `portal/`. The `portal` job has no audit step.
- **Recommendation:** Run `npm update next` (or bump to `^16.5.3`) in `portal`, regenerate the lockfile and rerun the web tests. Consider `images: { unoptimized: true }` while no images are used. Add an advisory or blocking `npm audit --omit=dev --audit-level=high` step to the `portal` job.

### QA-06 — Low — web tests pass only with a CLI flag; running vitest directly gives 282 false failures
- **Location:** `portal/web/package.json` (`"test": "vitest run --environment jsdom"`). `portal/web` has no `vitest.config.*`.
- **Evidence:** `npx vitest run` in `portal/web` fails in 41 of 184 files: 237× `document is not defined`, 10× `window is not defined`, 2× `HTMLAnchorElement is not defined`. Only 133 test files carry an `@vitest-environment jsdom` docblock. Examples of failing files:
  - `src/components/PermissionGate.test.tsx`
  - `src/components/audit/AuditLogs.test.tsx`
  - `src/app/reports/ReportsSurfaces.test.tsx`
  - `src/app/remediation/page.test.tsx`

  Running a single file from an IDE, from an agent, or with `npx vitest run <file>` hits the same trap.
- **Recommendation:** Add `portal/web/vitest.config.ts` with `test: { environment: 'jsdom' }`, and drop the CLI flag. Optionally set `pool: 'vmThreads'` or `isolate: false`: vitest reports jsdom creation as 46% of tracked time (322 s across workers).

### QA-07 — Low — the weekly scheduled CI run runs no tests, and the inline CheckID sync check always warns
- **Location:** `ci.yml` (`schedule: cron '0 6 * * 1'`; the `changes` job has `if: github.event_name != 'schedule'`; the `sync-checkid` job)
- **Evidence:**
  - In the 2026-12-15 scheduled run, Detect Changes, Quality Gates, Pester, Cross-Platform and Portal were all skipped. Only "Sync CheckID Fallback Cache" ran, and the aggregate reported success.
  - That job:
    - picks `gh api …/tags --jq '.[0].name'`, which is not semver-sorted
    - curls the **unpartitioned** upstream registry over `controls/registry.json`
    - fetches 14 framework files, missing `iso-27002.json` (the repo has 15)
  - It then diffs against the partitioned local copy, so it always emits `::warning::CheckID data has updates` (it did on 2026-12-15 against v3.4.1). That makes the warning useless as a drift signal.
  - The real sync workflow `sync-checkid.yml` (repository_dispatch / manual) has never run in this repository.
- **Recommendation:**
  - Either let the schedule run the test jobs (treat schedule as "code changed"), or drop the cron.
  - Make the inline job apply the same `sync-scope.json` partition and local-extension merge before diffing, or have it only compare the pinned tag against the upstream latest release tag.

### QA-08 — Low — react/react-dom are declared as web devDependencies
- **Location:** `portal/web/package.json`. `dependencies` contains only `next` and `@m365-assess/contracts`; `react`/`react-dom` are in `devDependencies`.
- **Evidence:** next needs react at runtime as a peer dependency. `npm audit --omit=dev` and any `npm ci --omit=dev` (production install) leave them out. No deploy script currently uses `--omit=dev`, so this is latent.
- **Recommendation:** Move `react` and `react-dom` to `dependencies`.

### QA-09 — Low — some portal areas have no tests
- **BFF:** 210 route modules in `portal/bff/src/routes`. Only two have no test file and are never imported by a test, apart from the mount test (`app-epic034-mounts.test.ts`):
  - `domains-schedule.ts` (413 lines)
  - `drift-report.ts` (183 lines)
- **Web:** 186 `page.tsx` routes. These 12 have no co-located test, no test importing the page, and no test for any component the page imports:
  - `/api-clients`
  - `/api-docs`
  - `/catalog`
  - `/clients/new`
  - `/copilot/settings`
  - `/copilot/shadow-ai`
  - `/gdap`
  - `/tenant/conditional-access/templates`
  - `/tools/domain-check`
  - `/tools/ip-database`
  - `/tools/tenant-lookup`
  - `/variables`

  This is a heuristic: `/api-clients` has a table component test under `web/tests/`, but no test imports the page.
- **Recommendation:** Add route tests for `domains-schedule` (scheduler side effects) and `drift-report`, plus render or smoke tests for `/clients/new`, `/gdap` and `/copilot/*`. These are tenant- and client-scoping surfaces.

### QA-10 — Info — Go agent not verified locally; PR iterations often fail gofmt or tests first
- **Evidence:** Go is not installed here. Agent CI: 11 successes and 5 failures, all failures on PR branches. Main is green.
  - The latest failure (2026-12-16) was `gofmt needed on: internal/probe/commands.go`.
  - 2026-12-11: `TestConfigFile/portal_URL_and_findings_come_from_the_config`, plus Windows-only failures in `TestDryRunCollectsAndContactsNothing`, `TestEnrolThenCheckIn` and `TestChecksCommandDocumentsTheBoundary`.

  All were fixed before merge.
- **Recommendation:** Install Go locally (or in the dev container) and add a pre-commit `gofmt -l`. Windows-specific agent failures need a Windows runner, which CI already provides.

### QA-11 — Info — outdated dependencies
`npm outdated` in `portal`:
- **Major versions behind:**
  - `typescript` 5.9.3 → 7.1.2 (all workspaces)
  - `@types/node` 22 → 26 (CI runs Node 24, and `engines` is `>=20`, so the types lag the runtime)
  - `jsdom` 26 → 31
- **Minor/patch behind:**
  - `next` 16.3.6 → 16.5.3 (see QA-05)
  - `react`/`react-dom` 19.3.0 → 19.3.1
  - `vitest` 5.0.2 → 5.1.2
  - `better-sqlite3` 13.0.3 → 13.2.0

### QA-12 — Info — test-output noise
- 54 uses of the obsolete `Export-Csv -NoTypeInformation` in `src/M365-Assess`. Each one emits `WARNING: Parameter 'NoTypeInformation' is obsolete` in test output on PS 7.6. It is harmless, but it buries real WARN lines. The manifest's minimum is PS 7.0, so remove it only if 5.1 compatibility is truly irrelevant.
- `src/M365-Assess/Collaboration/Get-FormsSecurityConfig.ps1:39` writes a `Write-Error` record during the Pester run, as seen in the CI logs. Check that the test asserts on it rather than just leaking it.

## 3. CI health summary
- **Workflows:**

  | Workflow | Runs | Last run |
  |---|---|---|
  | `ci.yml` | 50 most recent: 42 success, 3 failure, 5 cancelled | 2026-12-16, success |
  | `agent-ci.yml` | 11 success, 5 failure (PR only) | |
  | `agent-release.yml` | 2 success | |
  | `release.yml` | never run | |
  | `release-candidate.yml` | never run | |
  | `sync-checkid.yml` | never run | |

- **Main is currently green.** The path filters work as intended: agent-only and portal-only merges skip the Pester job. The last full Pester and coverage run was on 2026-12-11, PR 48900719169: 10,990 passed and 82.4% line coverage.
- **Nothing is permanently failing.** The recurring problem is cancellation on main (QA-01).
- **Two cleanups:**
  - `cross-platform-smoke` is still advisory and not in the `ci-status` needs. Its comment says to promote it after one stable green run, and it has been green on every recent run.
  - The `ci-status` shell script has a missing line break (`]] && \ … [[ "$p" …` is on one line). It works, but it is fragile.
