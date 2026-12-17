# PLAN-A audit: MASTER_PLAN Priority track and Phases 0–3, ticket hygiene, doc consistency

Audit date 2026-12-17, against `main` at 3df2ef98 (PR #118). Read-only. I checked claims against code with grep and file inspection. I did not run Pester, vitest or any live tenant calls, so "live" claims (for example "Live 2026-11-29: 16 Pass, 1 Fail") are **not re-verified**. Statements marked *(inference)* are my reading of the code, not something I proved.

Ticket data comes from a parser that reads the front-matter `status:` of every file in `ISSUES/`, `ISSUES/epics/`, `ISSUES/parked/` and `ISSUES_CLOSED/` and compares it with every row in `TICKETS.md`. The scripts are in the same scratchpad folder: `tickets.py`, `q.py` and `rows.json`.

---

## 1. Findings

### PLAN-A-01: High. The plan says EPIC-042 to EPIC-048 were "formally Approved", but every SPEC and epic ticket still says Drafted
- **Location:** MASTER_PLAN.md:106, 253–257 and 529; `docs/portal-specs/01-feature-epics/EPIC-04{2..8}-*/SPEC.md:3`; `ISSUES/epics/EPIC-042.md:19,38` (the same applies to 043–048)
- **Evidence:**
  - All seven SPEC.md files say `- **Status:** Drafted`. EPIC-048 says `Drafted (PARKED)`.
  - Each epic ticket's `scope_note` says "SPEC is Drafted, not Approved; no child tickets authored yet (new children start at T-0905)".
  - Each epic's acceptance box `[ ] SPEC.md sections 2-9 complete and approved` is unchecked.
  - Git last touched the EPIC-042 SPEC and epic ticket on 2026-11-16 (0a25dbc9).
  - EPIC-042 SPEC §11 "Open questions" still lists objective-level assessment and a distinct `inherited` state as open. MASTER_PLAN records both as decided on 2026-12-11.
- **Recommendation:** Either record the approval in each SPEC (status, date, and the 2026-12-11 decisions folded into §5/§11) and in each epic ticket, or soften the plan wording to "approved by decision log; SPEC not updated".

### PLAN-A-02: High. Phases 4–11 were delivered with no tickets, so none of that work is tracked as `fixed-unverified`
- **Location:** MASTER_PLAN.md:108 (the `fixed-unverified` convention), 287 (child tickets for EPIC-042) and 289 (Phase 3 exit "EPIC-042 approved with tickets")
- **Evidence:**
  - Child tickets by epic: EPIC-042, 044, 046, 047 and 048 have **0** children. EPIC-043 has only T-0995 (`open`). EPIC-045 has only T-0957 (`not-dispatchable`, parked).
  - Phase 3's "Author child tickets for EPIC-042 (from T-0909)" is checked "Closed 2026-12-11: delivered directly in PRs #83–#84".
  - T-0909 is the unrelated "Backup restore wizard calls an unmounted preview endpoint" ticket, so the "(from T-0909)" reference is wrong.
  - No ticket has been filed since T-0995 (2026-12-02), even though PRs #83–#118 added migrations 0139–0153 and dozens of routes.
- **Impact:** The convention "`fixed-unverified` = merged but not confirmed live" (line 108) never got applied to most of the compliance console. The Phase 2 "zero fixed-unverified" exit gate therefore cannot see it.
- **Recommendation:**
  - File at least one verification ticket per Phase 4–11 checkbox, with status `fixed-unverified` and parent set to the matching epic.
  - Alternatively, add an explicit "not live-verified" marker to each of those plan lines.

### PLAN-A-03: High. Phase 2's "29 fixed-unverified" is stale: there are 99, and the list includes a closed ticket
- **Location:** MASTER_PLAN.md:226–240 and the exit at :247
- **Evidence:**
  - Front-matter count is 99 `fixed-unverified`, which matches the TICKETS.md counts table.
  - The plan's sub-list covers 29 IDs.
  - T-0899 is in the list but was closed on 2026-11-22 (`ISSUES_CLOSED/T-0899.md`).
  - The other 28 are still `fixed-unverified`.
  - 71 `fixed-unverified` tickets are not in the list at all. These include T-0905, T-0909–T-0912, T-0915/0916/0918–0946 and all of the priority-track tickets T-0973–T-0994 (full grouping in §3.3).
  - "Verify the Phase 1 tickets the same way": all 10 Phase 1 tickets (T-0852, 0853, 0865, 0874, 0875, 0877, 0878, 0892, 0896, 0900) are still `fixed-unverified`.
- **Recommendation:** Rebuild the Phase 2 checklist from front-matter (grouping in §3.3) and remove T-0899.

### PLAN-A-04: Medium. Phase 3 checks off "validate and enable the 15 Intune scripts", but Phase 4A leaves the same item open and none of the 15 is approved
- **Location:** MASTER_PLAN.md:275–276 (`[x]`) vs :327 (`[ ]`); `docs/portal-specs/02-controls/remediation-matrix.csv`
- **Evidence:**
  - The matrix rows for the 15 named scripts (plus INTUNE-FIREWALL-001) are all `remediationMode=manual` and `specStatus=not-started`.
  - Only INTUNE-COMPLIANCE-001 and INTUNE-SECURITY-001 are `approved`, and neither is in the list of 15.
  - All 18 script files exist under `src/M365-Assess/Remediate/Scripts/Intune/`.
- **Recommendation:** Uncheck the Phase 3 sub-item, or reword it as "decision: Intune quick wins in scope". Leave live validation to Phase 4A.

### PLAN-A-05: Medium. Remediation rollback does not exist in code, but the plan treats it as only "done by hand"
- **Location:** MASTER_PLAN.md:241–245
- **Evidence:**
  - `portal/bff/src/routes/remediation.ts:46–51` exposes only plans, plan detail, apply, history, verify and instructions.
  - No BFF file outside Intune baselines and backups mentions "rollback".
  - `Invoke-RemediationApply.ps1` and `Invoke-RemediationAction.ps1` do not mention rollback.
  - `portal/web/src/lib/remediationApi.ts` has no rollback call.
- **Recommendation:** File a ticket for M365 remediation rollback (BFF route, worker and UI), or record that rollback is a manual runbook step and reword the Phase 2 item to match.

### PLAN-A-06: Medium. Priority-track T-0976 figures are stale
- **Location:** MASTER_PLAN.md:79–86
- **Evidence:**
  - The plan says "126 of 149 approved by 2026-11-29".
  - `ISSUES/T-0976.md` says "**130 of 147 CIS-mapped scripts approved** (2026-12-02)" with 17 environment-blocked scripts remaining. It also notes 3.1.1 was approved on 2026-12-08.
  - `remediation-matrix.csv` today has 144 `approved` and 149 `not-started` across all 293 checks.
- **Recommendation:** Copy the ticket's current numbers into the plan.

### PLAN-A-07: Medium. Phase 3 decision text understates what shipped and is stale
- **Location:** MASTER_PLAN.md:278–279 and 282
- **Evidence:**
  - The 800-171A and `inherited` decisions say "(queued as immediate portal follow-up)".
  - Both are implemented:
    - Migration `0151_compliance_model_decisions.sql` creates `ssp_objective_responses` and alters `framework_control_decisions`.
    - `portal/contracts/src/frameworks.ts:14,58` define `inherited`.
    - `portal/bff/src/domain/frameworks/rollup.ts:227` handles it.
    - `portal/contracts/src/ssp-objectives.test.ts:15–17` asserts 320 objectives. I did not run that test.
  - These shipped in PR #105.
  - The policy-template decision still points to "branch `feat/phase-9-policy-templates`" although it merged in PR #88. There are 20 `.md` files plus `index.json` in `src/M365-Assess/controls/policy-templates/`.
- **Recommendation:** Replace "queued" with "Implemented 2026-12-11 (PR #105, migration 0151)" and drop the branch reference.

### PLAN-A-08: Medium. Phase 1 loose-end annotations are stale, and three links are broken
- **Location:** MASTER_PLAN.md:173, 189, 192 and 195
- **Evidence:**
  - T-0905 is described as "(`open`)". It is now `fixed-unverified`, and `createWebhookNotifyRoute` is mounted at `portal/bff/src/app.ts:2478`.
  - T-0906, T-0907 and T-0908 are described as "(`open`)" and linked as `ISSUES/T-090x.md`.
  - All three are closed (2026-11-22, commit ad778082) and live in `ISSUES_CLOSED/`, so the links are broken.
  - The T-0908 fix is visible at `.github/workflows/ci.yml:365–369`.
- **Recommendation:** Update the statuses and point the links at `ISSUES_CLOSED/`.

### PLAN-A-09: Medium. Three epics are `closed` with unclosed children, breaking the Phase 0 rule; EPIC-038 could be closed
- **Location:** MASTER_PLAN.md:122–125; `ISSUES/epics/EPIC-001.md`, `EPIC-006.md`, `EPIC-041.md`
- **Evidence:**
  - Phase 0 rule: "an epic is `closed` only when every child is closed".
  - EPIC-001 is `closed` but has T-0920 and T-0921 `fixed-unverified`.
  - EPIC-006 (Remediation Engine, the priority-track epic) is `closed` but has 11 `fixed-unverified` children (T-0925, 0973, 0974, 0983, 0987–0992, 0994) and T-0976 `open`.
  - EPIC-041 is `closed` but has T-0912 `fixed-unverified`.
  - All three tick "[x] All children closed before this epic is considered done", which is false.
  - EPIC-038 (RBAC & API Clients) has all 16 children closed but is still `epic`, so it can be closed.
  - Phase 0's "9 remain closed (EPIC-001, 003, …)" is stale: EPIC-003 is now `epic`, and 8 epics are closed.
- **Recommendation:** Reopen EPIC-001, EPIC-006 and EPIC-041 to `epic` with a "Reopened" section, and close EPIC-038.

### PLAN-A-10: Medium. Open live-sweep bugs undercut features the plan counts as delivered
- **Location:** MASTER_PLAN.md:161–162 (T-0896), 156–157 (T-0853), Phase 2 at :220–225; `ISSUES/T-0964..T-0972.md`
- **Evidence (from code):**
  - **T-0972 (open):** `Invoke-SharePointSiteAction.ps1:868,885–893` still selects and reads `sharingCapability` and `lockState`. This means T-0896's in-portal site edit, which the plan marks Implemented, fails against live Graph.
  - **T-0969 (open):** `Get-Contacts.ps1:184–185` still passes `-Properties` to `Get-MailContact` and `Get-MailUser`. This breaks T-0853 Contacts.
  - **T-0966 (open):** `Get-GroupUsage.ps1:210` still expands owners and members in one request. The file has not changed since 2026-09-26.
  - **T-0968 (open):** `Restore-Mailbox.ps1:203` still requests `WhenDeleted`. Unchanged since 2026-09-28.
  - **T-0967 (open):** `Set-AuthMethodsPolicy.ps1:75` still GETs the `authenticationMethodConfigurations` collection.
  - **T-0965 (open):**
    - The Safe Links half appears fixed: `adapters/purview.ts:150` sends `schemaVersion: "v1"`, added in PR #78 on 2026-12-08.
    - Transport rules are still broken: `adapters/transport.ts:144` passes a plain filter, while `Get-TransportRules.ps1:235` throws unless `schemaVersion -eq 'v1'`.
    - The ticket has not been updated to reflect the partial fix.
  - **T-0964 (open):**
    - It affects the Purview pages under EPIC-030, which is `closed`.
    - The BFF now forwards `initialDomain` (`adapters/workers.ts:268`, PR #109).
    - `Connect-WorkerTenant.ps1` has no `initialDomain` handling, so it is unclear whether the Purview page workers are fixed *(inference)*.
  - 9 of the 16 open tickets have no `parent`: T-0960, T-0964–T-0968, T-0970–T-0972.
- **Recommendation:**
  - Fix or re-test these tickets before the Phase 2 walk.
  - Note T-0965's partial fix in the ticket.
  - Give the orphaned tickets parents.
  - Reopen EPIC-030 if T-0964 is still live.

### PLAN-A-11: Medium. Some open tickets are superseded by later work and need re-scoping
- **T-0995** (open, high, "upload screenshots/files as control evidence"):
  - Phase 5 shipped `POST /v1/tenants/:tenantId/evidence` with a file input (`portal/web/src/components/evidence/EvidenceLocker.tsx:509`).
  - `/cis-benchmark` still takes free-text evidence only (`portal/web/src/lib/cisApi.ts:54`, `evidence?: readonly string[]`), and the CIS components make no `/evidence` calls.
  - Re-scope the ticket to "link Evidence Locker artifacts from the CIS worksheet and report".
- **T-0959** (open, low, "QueueTracker never mounted"): still true, because `QueueTracker.tsx` is referenced only by itself. However, `components/shell/JobQueueTray.tsx` is mounted in `app/layout.tsx` (PRs #77–#80). Probably superseded: close it or re-scope it *(inference)*.
- **T-0957** (parked, "Ingest NinjaOne endpoint data into reports and the CMMC SSP"): Phase 7A claims NinjaOne adapters plus `buildDeviceFactFindings` rollup. Re-evaluate whether the ticket is done, partly done, or still parked.
- **T-0917** (open, high): the design was implemented on 2026-11-20, and T-0940 is complete. It now waits only on T-0941's live verification, so `fixed-unverified` fits better.

### PLAN-A-12: Medium. TICKETS.md counts are correct, but the Closed table is missing 27 rows and the file has not changed since 2026-12-02
- **Location:** TICKETS.md:3–17 and 189 onward
- **Evidence:**
  - Open-table rows: 164. All statuses and severities match front-matter (0 mismatches).
  - The counts table (epic 40, fixed-unverified 99, open 16, not-dispatchable 1, closed epics 8, total 164) matches the files exactly.
  - The Closed table has 443 rows against 470 files in `ISSUES_CLOSED/`. Missing: T-0024, T-0025, T-0029, T-0030, T-0031, T-0032, T-0041–T-0052 (12), T-0061, T-0062, T-0064–T-0070 (7).
  - The "470 closed" figure leaves out the 8 closed epics (478 closed overall).
  - The header still says "last regenerated 2026-11-22".
  - The last commit to the file is 173477e8 on 2026-12-02. Nothing from PRs #83–#118 is reflected, but no tickets were filed in that period either (see PLAN-A-02).
- **Recommendation:** Add the 27 missing closed rows, clarify the closed count, and refresh the header date.

### PLAN-A-13: Medium. CLAUDE.md points to rule files that do not exist
- **Location:** CLAUDE.md "Critical Rules" (`Version lives in 4 locations | See .claude/rules/versions.md`), "Pester test pattern" (`.claude/rules/pester.md`) and "Shell / Execution Rules"; `.claude/rules/releases.md` step 1
- **Evidence:** `.claude/rules/` contains only `powershell.md` and `releases.md`. `git ls-files .claude` confirms this. `versions.md` and `pester.md` are missing.
- **Impact:** The release procedure ("update all version locations listed in versions.md") cannot be followed as written.
- **Recommendation:** Restore both files or inline the content.

### PLAN-A-14: Medium. CLAUDE.md registry and structure facts contradict each other and the repo
- **Evidence (claim vs. actual):**
  - **Registry count:**
    - The tree says `registry.json # 293 M365-scoped checks (CheckID upstream + 6 local extensions)`.
    - The Key File Paths table says "253 entries, v2.0.0 schema".
    - Actual: 293 checks, `schemaVersion` **3.4.0**, `dataVersion` 2026-04-30.
    - "Adding a New Check" also says "v2.0.0 schema".
  - **Local extensions:**
    - The prose says "7 total"; the tree says "+ 6".
    - `local-extensions.json` has 7 entries. 6 of them are in `registry.json`; `POWERBI-COLLECTOR-000` is not. The sync workflow does read `local-extensions.json` (`.github/workflows/sync-checkid.yml:135`).
  - **Orchestrator and main script:**
    - "Invoke-M365Assessment.ps1 (~970 lines)": actually 2182 lines.
    - "Orchestrator/ 9 support modules": actually 12 `.ps1` files.
  - **Directory tree:**
    - It lists a `SharePoint/` directory, which does not exist. SPO and Teams collectors live in `Collaboration/`.
    - It omits ActiveDirectory, Backup, Collaboration, Intune, Inventory, Network, Networking, PowerBI, Remediate, SOC2, Setup, ValueOpportunity and Windows.
    - The `controls/` list omits `local-extensions.json`, `manual-controls.json`, `policy-templates/`, `remediation-allowlist.json` and others.
- **Recommendation:** Regenerate the CLAUDE.md structure block and counts. Decide whether POWERBI-COLLECTOR-000 belongs in the registry (it may be an intentional sentinel *(inference)*).

### PLAN-A-15: Medium. HANDOFF.md is stale
- **Location:** HANDOFF.md:3, 5, 28–30, 39–50 and 56
- **Evidence:**
  - Line 3 and lines 28–30 say "Open PR: `feat/first-class-clients`". It merged as PR #115 (a05e7f77), and that PR's own diff added the "Open PR" line, so the file went stale on merge.
  - PRs #115–#118 are not listed.
  - Track J ("Agent Release Build", optional next) already merged as #116.
  - The agent is still described as `v0.3.0`, but #118 bumped it to 0.3.1 (tag `agent-v0.3.1`).
  - Track G2 ("Recommended Next — T-0907, T-0908") covers tickets closed on 2026-11-22. It also gives the wrong path, `src/M365-Assess/Common/Invoke-DomainAction.ps1`; the file is at `portal/workers/M365Portal.Workers/Invoke-DomainAction.ps1`.
  - Line 56 marks the "live test-tenant end-to-end dry run" DONE. MASTER_PLAN still has the Phase 2 end-to-end remediation and the Phase 11 real-client dry run unchecked. The two documents describe different things with similar words.
  - The section header "Recently Merged (2026-12-09 – 2026-12-11)" ends on 12-11.
- **Recommendation:** Refresh HANDOFF: mark #115–#118 merged, remove completed tracks, and set the agent version to 0.3.1.

### PLAN-A-16: Low. Retention-hold fields are not shown in the UI
- **Location:** MASTER_PLAN.md:280
- **Evidence:**
  - The plan says `underRetentionHold` and `retentionExpiresAt` appear "on Evidence Locker views".
  - They are computed in `portal/bff/src/domain/evidence/freshness.ts:123–124` and typed in `portal/contracts/src/evidence.ts`.
  - No file under `portal/web/src` references either field.
  - `DEFAULT_EVIDENCE_RETENTION_DAYS = 2190` is confirmed (`contracts/src/evidence.ts:33`), and migration 0150 alters `evidence_policies`.
- **Recommendation:** Reword the claim to "API" or add the fields to the UI.

### PLAN-A-17: Low. Stale ticket-numbering note
- **Location:** MASTER_PLAN.md:106–107 ("New tickets start at T-0905") and every EPIC-042–048 scope_note
- **Evidence:** The highest ticket is T-0995, so the next one is T-0996.

### PLAN-A-18: Low. "Claude" appears in commit subjects, against a CLAUDE.md rule
- **Location:** CLAUDE.md rule "No 'claude' in branch names, PR titles/bodies, or commit messages"
- **Evidence:** 8c830538 "assign Claude Track F/H/I…", 0a647d55 "prep Claude Tracks E-G…" and 1161c26f "…for Claude + Antigravity". HANDOFF.md uses "Claude Track" throughout and is committed. The rule does not cover committed file contents, but this conflicts with its intent.
- **Recommendation:** Avoid it in future commit messages. History cannot be rewritten on protected `main`.

### PLAN-A-19: Low (information). The Phase 1 exit claim was already known to be false
- MASTER_PLAN.md:197 says "every UI route in the nav has a mounted backend". The Phase 2 pre-flight (:209–216) disproved this and filed T-0909–T-0912, all now `fixed-unverified`.
- The plan records this honestly, but the Phase 1 exit line still reads as met.

---

## 2. Per-item status table

### Priority track: CIS Microsoft 365 engagement

| Plan item | Claimed | Verified status | Evidence |
|---|---|---|---|
| Executor reaches per-check scripts (T-0973) | [x] | Done (code); live not re-verified | `portal/workers/apply-remediation.ps1` dot-sources `Invoke-RemediationApply.ps1`; 257 scripts under `src/M365-Assess/Remediate/Scripts/`; `POST /v1/remediation/plans/:planId/apply` exists and is called from `web/src/lib/remediationApi.ts:250`. T-0973 is `fixed-unverified` |
| Verify re-collects (T-0974) | [x] | Done (code) | `REMEDIATION_VERIFY_PATH` at `routes/remediation.ts:50`; `workers/verify-remediation.ps1`; web calls it at `remediationApi.ts:187`. T-0974 `fixed-unverified` |
| Operator app perms / SPO API / Fabric step (T-0975, T-0977) | [x] | Done (docs + UI); live not re-verified | `docs/user/POWER-BI-SETUP.md` exists; `PowerBiSetupGuide.tsx`, `TenantAccessPanel.tsx`; T-0975/T-0977 `fixed-unverified` |
| Per-tenant inputs (T-0983) | [x] | Done, wired | Migration 0136; `routes/remediation-inputs.ts` mounted at `app.ts:1681`; `RemediationInputsPanel.tsx` used in `RemediationView.tsx`. The plan's "not yet used in a browser" still holds: `fixed-unverified` |
| Per-tenant allowlist (T-0987) | [x] | Done, wired | Migration 0137; `createRemediationAllowlistRoutes` at `app.ts:1671`; `RemediationAllowlistPanel.tsx`. `fixed-unverified` |
| SharePoint 8 controls under cert auth (T-0988) | [x] | Plausible (code present) | `src/M365-Assess/Orchestrator/Get-SharePointAdminCollectorParameter.ps1` exists; collector logic not deep-checked. `fixed-unverified` |
| Run without Tenant section writes findings export (T-0989) | [x] | Not deep-verified | Ticket `fixed-unverified`; collector code not inspected |
| Manual attestation and decisions (T-0990) | [x] | Done, wired | Migration 0138 (`cis_decisions`, `cis_worksheet_settings`); `routes/cis.ts` (GET, bulk PUT, PUT/DELETE recommendation, baseline, report) mounted at `app.ts:1765`; `/cis-benchmark` in nav (`AppNav.tsx:156`); `CisWorksheet.tsx` calls `cisApi.ts`. `fixed-unverified` |
| Teams 17 controls under cert auth (T-0982, T-0981) | [x] | Plausible | `Common/Connect-Service.ps1` handles `Connect-MicrosoftTeams` with certificate; Teams collectors in `Collaboration/`. Both tickets `fixed-unverified` |
| Power BI 12 controls (T-0977/0978/0979) | [x] | Done (code) | `routes/power-bi-access.ts` mounted at `app.ts:2116`. All three tickets `fixed-unverified` |
| Validate each CIS script (T-0976) | [ ] | Partial; plan figures stale | Ticket: 130/147 approved (2026-12-02); matrix: 144 approved overall. PLAN-A-06 |
| Four Identity controls (T-0991) | [x] | Not deep-verified | `fixed-unverified` |
| CIS deliverable Word/HTML/CSV (+json) | [x] | Done | `routes/cis.ts:357–392` handles docx, html, csv and json; `JobQueueTray` in layout; `components/compliance-worksheet/*` exist; `/ssp` and `/remediation` pages exist |
| Onboard customer tenant and run | [ ] | Not done | No evidence (correctly unchecked) |

### Phase 0

| Plan item | Claimed | Verified status | Evidence |
|---|---|---|---|
| Commit planning changes (217abe00) | [x] | Done | Commit exists and is an ancestor of `main` |
| Retire `fleet/` | [x] | Done | `fleet/` is absent; TICKETS.md is maintained by hand (see PLAN-A-12) |
| Settle epic status | [x] | Done then, regressed | EPIC-001, 006 and 041 are closed with open children (PLAN-A-09) |
| Reconcile epic.md copies | [x] | Done | 0 `epic.md` files under `docs/portal-specs/01-feature-epics/` |
| Fix Pester setup | [x] | Not re-run | Claim of 5585 passing is historical; not executed here |
| CI for fork | [x] | Done | `ci.yml` has quality-gates, test, cross-platform-smoke, portal and ci-status jobs |

### Phase 1

| Plan item | Claimed | Verified status | Evidence |
|---|---|---|---|
| T-0852 Spam/Quarantine/Allow-Block | [x] fixed-unverified | Done (code) | `get-quarantine.ps1`, `get-allow-block.ps1`, `get-quarantine-policies.ps1` and `adapters/spam-quarantine.ts` exist; routes imported in `app.ts:576–583`; the Quarantine page calls `/submit` (`page.tsx:234`) |
| T-0875 Report bundle | [x] | Done (code) | `domain/reports/bundle.ts` exists; `createUnavailableTemplateRender` is gone |
| T-0878 Drift remediate | [x] | Done (code) | `DRIFT_REMEDIATE_PATH` at `routes/drift-deny.ts:30`; web calls it from `app/drift/page.tsx` and `lib/driftApi.ts` |
| T-0874 Credential-expiry timer | [x] | Done (code) | `scheduler/system-timers.ts:77–82` (cron `0 0 4 * * *`, `Invoke-CredentialExpiryScan` implemented as a TS command in `scheduler/maintenance.ts`) |
| T-0877 Licence classification | [x] | Done (code) | `loadLicensingOverlaySync` and `createTenantLicenseResolver` used in `app.ts:162–163`; the `unavailableTenantLicenses` export remains but is unused by `app.ts` |
| T-0853 Contacts and Resources | [x] | Done (code); live broken | Mounted at `app.ts:2944–2970`; T-0969 open (PLAN-A-10) |
| T-0865 Backup routes and timer | [x] | Done (code) | `adapters/backups.ts`; `BACKUP_MAINTENANCE_TIMER` in system timers (`app.ts:1435`) |
| T-0896 SPO templates and site edit | [x] | Partial: site edit broken live | `routes/sharepoint-templates.ts` mounted at `app.ts:2935`; `app/sharepoint/templates` exists; T-0972 open |
| T-0900 Group convert | [x] | Done (code) | `GROUPS_CONVERT_PATH` at `routes/groups-crud.ts:14` |
| T-0892 Demo mode | [x] | Done (code) | `DemoProvider.tsx` and `DemoBanner.tsx` in layout; `data/demo-dataset.ts` |
| Loose end: webhook notify (T-0905) | [x] "open" | Stale: now mounted | `app.ts:2478`; T-0905 `fixed-unverified` |
| Loose end: 501 endpoints | [x] | Accurate | `mfa.ts:432/510/714/868/932` throw 501 when the provider is absent |
| Loose end: Submit for review | [x] | Done | `quarantine/page.tsx:234`, `quarantine.test.tsx` |
| Loose end: breach lookup fail-closed | [x] | Done | `app-epic040-mounts.test.ts:186` |
| Loose end: T-0870 rename | [x] | Accepted | T-0870 `fixed-unverified` |
| Loose ends: T-0906/0907/0908 | [x] "open" | Stale: all closed 2026-11-22 | Broken links (PLAN-A-08) |
| Exit: every nav route has a backend | met | Overstated (known) | PLAN-A-19 |

### Phase 2

| Plan item | Claimed | Verified status | Evidence |
|---|---|---|---|
| Gate: PRs #14–#17, portal CI | [x] | Done | The `portal` job exists in `ci.yml:394` |
| Pre-flight | [x] | Done | T-0909–T-0912 `fixed-unverified` |
| Stand up against test tenant | [x] | Not re-verified (live) | — |
| Walk every nav section | [ ] | Partial | API half done; object-id routes and the visual walk remain; 10 live-sweep tickets still open (T-0960, 0964–0972) |
| Verify and close the "29" fixed-unverified | [ ] | Not done; scope stale | 99 actual; T-0899 already closed (PLAN-A-03) |
| Verify Phase 1 tickets | [ ] | Not done | All 10 still `fixed-unverified` |
| One remediation end to end incl. rollback | [ ] | Partial; rollback not implemented | PLAN-A-05 |

### Phase 3

| Plan item | Claimed | Verified status | Evidence |
|---|---|---|---|
| Approve EPIC-042 | [x] | Overstated | SPEC "Drafted"; epic acceptance unchecked (PLAN-A-01) |
| Approve EPIC-043–048 | [x] | Overstated | Same |
| Environment Profile decision | [x] | Done (decision + code) | Migration 0139; `contracts/src/environment-profile.ts` |
| Unified control model | [x] | Done | Migration 0140; `contracts/src/frameworks.ts`; `domain/frameworks/rollup.ts` |
| CIS v8 anchor | [x] | Done | `controls/frameworks/cis-controls-v8.json` |
| Immediate endpoint automation (15 Intune scripts) | [x] | Overstated / contradicted | 0 of the 15 approved; Phase 4A unchecked (PLAN-A-04) |
| 800-171A objective-level | [x] "queued" | Done (understated) | Migration 0151; 320-objective test (PLAN-A-07) |
| `inherited` state | [x] "queued" | Done (understated) | `contracts/frameworks.ts:14`; `rollup.ts:227` |
| Evidence retention 6 years | [x] | Done in API; UI not shown | PLAN-A-16 |
| Intune vs on-device (dual-source) | [x] decided | Decision recorded; implementation claimed in PR #105 | Not deep-verified |
| Policy template source | [x] | Done; branch ref stale | 20 templates plus `index.json` |
| Policy approval (operator-recorded) | [x] decided | Migration 0151 alters `policy_documents` and `policy_versions` | Not deep-verified |
| Device / DeviceSourceLink model | [x] | Done | Migration 0144 creates `fleet_devices` and `device_source_links`; `contracts/src/fleet-devices.ts` |
| Author EPIC-042 child tickets | [x] "Closed" | Not done (process) | 0 children; wrong "from T-0909" reference (PLAN-A-02) |
| Exit: "EPIC-042 approved with tickets" | implied met | Not met | PLAN-A-01, PLAN-A-02 |

---

## 3. Ticket hygiene detail

### 3.1 Real counts (front-matter)

| Status | Count | Location |
|---|---|---|
| fixed-unverified | 99 | ISSUES/ |
| open | 16 | ISSUES/ |
| not-dispatchable | 1 | ISSUES/parked/ (T-0957) |
| epic | 40 | ISSUES/epics/ |
| closed (epics) | 8 | ISSUES/epics/ (EPIC-001, 006, 012, 013, 017, 018, 030, 041) |
| closed (tickets) | 470 | ISSUES_CLOSED/ |

- There are no duplicates, no files missing front-matter, and no directory/status mismatches.
- The TICKETS.md counts table matches exactly.
- The Open table has 164 rows, all with matching status and severity.
- The Closed table is missing 27 rows (PLAN-A-12).
- The highest ticket ID is T-0995.

### 3.2 Open tickets (16 `open` plus 1 `not-dispatchable`)

| Ticket | Sev | Parent | Summary | Note |
|---|---|---|---|---|
| T-0917 | high | EPIC-002 | Onboarding grants read-only access, so portal writes fail | Design implemented; waits on T-0941. Candidate for `fixed-unverified` |
| T-0941 | medium | EPIC-002 | Prove runbook W rows with the operator app | Live verification task |
| T-0957 | medium | EPIC-045 | NinjaOne endpoint data into reports and CMMC SSP (parked) | Re-evaluate against Phase 7A |
| T-0959 | low | EPIC-003 | QueueTracker never mounted | Probably superseded by JobQueueTray |
| T-0960 | low | — | Aborted Graph request fails Teams inventory, no retry | No parent |
| T-0964 | high | — | Purview workers can't resolve initial domain; 5 pages fail | No parent; may be partly addressed by PR #109; re-test |
| T-0965 | high | — | Safe Links and transport rules omit schemaVersion | Safe Links looks fixed (#78); transport not |
| T-0966 | medium | — | Group usage expands owners and members in one request | Unfixed in code |
| T-0967 | medium | — | Auth methods policy reads a nonexistent collection path | Unfixed in code |
| T-0968 | medium | — | Deleted mailboxes: Get-EXOMailbox asked for WhenDeleted | Unfixed in code |
| T-0969 | medium | EPIC-023 | Contacts: Get-MailContact/Get-MailUser with -Properties | Unfixed in code |
| T-0970 | medium | — | Directory audits converter throws on null entry | Worker changed 2026-12-02; may be fixed, needs check |
| T-0971 | high | — | External users and permissions report read app grants, denied | Related to T-0857 |
| T-0972 | medium | — | Site edit/create use sharingCapability and lockState | Unfixed; breaks T-0896 |
| T-0976 | high | EPIC-006 | Validate CIS remediation scripts on test tenant | 130/147 per ticket |
| T-0993 | medium | EPIC-005 | Integrate standalone HTML report views into the portal | Not checked |
| T-0995 | high | EPIC-043 | Screenshot and file evidence uploads | Partly superseded by Evidence Locker |

### 3.3 `fixed-unverified` tickets (99) grouped by area (parent epic)

- **No parent (24):** T-0887, T-0930, T-0932, T-0933, T-0934, T-0935, T-0936, T-0937, T-0938, T-0939, T-0949, T-0952, T-0953, T-0955, T-0961, T-0962, T-0963, T-0979, T-0980, T-0981, T-0982, T-0984, T-0985, T-0986. Mostly assessment collector fixes and BFF/worker plumbing.
- **Platform, EPIC-001 (2):** T-0920, T-0921
- **Tenants & Onboarding, EPIC-002 (10):** T-0874, T-0910, T-0911, T-0915, T-0916, T-0940, T-0942, T-0975, T-0977, T-0978
- **Runs, EPIC-003 (10):** T-0918, T-0919, T-0922, T-0926 (critical), T-0927, T-0928, T-0929, T-0931, T-0945, T-0946
- **Dashboard, EPIC-004 (3):** T-0891, T-0892, T-0944
- **Reports, EPIC-005 (2):** T-0875, T-0923
- **Remediation, EPIC-006 (11; epic marked closed):** T-0925, T-0973, T-0974, T-0983, T-0987, T-0988, T-0989, T-0990, T-0991, T-0992, T-0994
- **Scheduler, EPIC-007 (4):** T-0876, T-0902, T-0903, T-0904
- **Standards, EPIC-008 (2):** T-0877, T-0924
- **One each:**
  - Drift, EPIC-009: T-0878
  - Baselines, EPIC-010: T-0879
  - Groups, EPIC-014: T-0900
  - CA, EPIC-015: T-0884
  - Intune, EPIC-016: T-0885
  - Defender, EPIC-019: T-0849
  - Transport, EPIC-021: T-0851
  - Spam/Quarantine, EPIC-022: T-0852
  - Contacts, EPIC-023: T-0853
  - Email Tools, EPIC-024: T-0854
  - SharePoint, EPIC-025: T-0896
  - Teams, EPIC-026: T-0856
  - Sharing, EPIC-027: T-0857
  - Incidents, EPIC-028: T-0858
  - Alerting, EPIC-029: T-0859
  - Secure Score, EPIC-031: T-0861
  - Licensing, EPIC-033: T-0863
  - Domains, EPIC-034: T-0864
  - Test Packs, EPIC-036: T-0866
  - Settings, EPIC-037: T-0867
  - Template Library, EPIC-039: T-0869
  - Graph Explorer, EPIC-040: T-0870
  - Integrations, EPIC-041 (epic closed): T-0912
- **Two each:**
  - Users, EPIC-011: T-0880, T-0881
  - Mailboxes, EPIC-020: T-0894, T-0901
  - Audit/Webhooks, EPIC-032: T-0862, T-0905
  - Backup, EPIC-035: T-0865, T-0909

### 3.4 Epic disposition

- **Closable now:** EPIC-038, whose 16 children are all closed.
- **Wrongly closed:** EPIC-001, EPIC-006 and EPIC-041 (PLAN-A-09).
- **Correctly closed:** EPIC-012, 013, 017, 018 and 030. EPIC-030's Purview pages are failing per T-0964, which has no parent; consider linking it.
- **No children (Phase 4–11 epics):** EPIC-042, 044, 046, 047 and 048. EPIC-043 has only T-0995; EPIC-045 has only T-0957 (PLAN-A-02).
- **One `fixed-unverified` child each** (these close as soon as that child is verified): EPIC-009, 010, 014, 015, 016, 019, 021, 022, 024, 025, 026, 027, 028, 029, 031, 033, 034, 036, 037, 039, 040.

### 3.5 Plan vs. ticket contradictions
- T-0905, T-0906, T-0907 and T-0908 are called "open" in the plan; the actual statuses are fixed-unverified and closed (PLAN-A-08).
- T-0899 is in the plan's fixed-unverified list but is closed (PLAN-A-03).
- The plan claims EPIC-042–048 are approved; the tickets say "Drafted, not Approved" (PLAN-A-01).
- T-0976 numbers differ between the plan and the ticket (PLAN-A-06).
- Every T-number in MASTER_PLAN exists. No references to missing tickets.

---

## 4. Doc consistency summary
- **CLAUDE.md:** two missing rule files (PLAN-A-13); stale registry counts, schema version, line count, Orchestrator count and directory tree (PLAN-A-14).
- **HANDOFF.md:** stale open PR, versions and tracks (PLAN-A-15).
- **docs/INDEX.md:** 37 links checked, 3 unresolved. All three are template placeholders in a "how to write an INDEX" example (`(path)`, `(path)`, `(../INDEX.md)` at lines 80–82), not real broken links. Low/no action.
- **MASTER_PLAN.md:** 3 broken links (T-0906/0907/0908, PLAN-A-08). TICKETS.md has 634 links and none are broken.
