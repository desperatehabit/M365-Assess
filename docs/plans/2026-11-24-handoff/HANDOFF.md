# Session handoff — 2026-11-24

Phase 2 of `MASTER_PLAN.md` (live-tenant verification). This session cleaned up the work in
flight, fixed portal run status and findings display, checked a live run's results against the
tenant, and filed tickets for everything found. This folder is **not committed**; the scripts
here are the read-only verification tools used for the result check.

## Open PRs and merge order

**All six merged to `main` on 2026-11-24** (merge commits). T-0944, T-0950 and T-0951 were
flipped to `fixed-unverified` in #29. #31 needed the #884 Review-emission ceiling raised 86 → 88
(`tests/Behavior/Status-Emission-Audit.Tests.ps1` + `docs/research/review-status-audit.md`).

**Later the same day:** #13 (remediation scripts) merged after two fixes: FileList entries
for the 230 new scripts, and the `-WhatIf` smoke test now fakes installed tenant cmdlets
(it ran the real `Get-MgContext`). #12 was 98 commits behind with 23 conflicts; it was
rebuilt as **#32** (cherry-picked onto `main`, #12 closed) and merged. #32 renumbered the
SSP migration to `0135_ssp.sql` and the NinjaOne ticket to T-0957, and added the
INTUNE-FIREWALL-001 SOC 2 mapping and a `coverage.json` exclusion. Its PR body lists the
items that need a live tenant run: Intune settings-catalog ids, `ServicePrincipalAccessGlobalAPIs`,
detection rules, backupRestore, branding, SPRS weights, and re-consent for the new scopes.

**Release:** #33 (`chore/release-v2.14.0`) bumps to 2.14.0 with a full CHANGELOG since 2.13.0.
It must not merge until the user reports a passing live tenant run; its body has the checklist.
This fork has no tags or releases (the release workflow targets upstream Galvnyz), so decide
where to tag. #34 (T-0955, app-registration credentials) merged and is in the 2.14.0 notes.
All stale remote branches were deleted; only `main` and the release branch remain.

Lesson: merging a PR with `--delete-branch` **closes** (does not retarget) a PR stacked on that
branch. Retarget stacked PRs to `main` *before* merging their base, then close/reopen them to
trigger CI (a base change alone does not start the workflow).

| PR | Branch | Contents | State |
|---|---|---|---|
| #26 | `fix/live-run-collector-outcome` | `Write-CollectorOutcome -IssueList` crash fix; Skipped collectors' findings kept in HTML/XLSX; SOC2 `IdentityRiskEvent.Read.All` + `SecurityAlert.Read.All`; tickets T-0943/T-0944 | Tests green, not live-verified |
| #27 | `fix/run-status-labels` | T-0944: "Completed with issues" for partial runs, no 100% bar for partial/failed, section `partial` status, dashboard issue count + first error, run detail issue chip | **Live-confirmed** by the user on run `b4d11871` |
| #28 | `fix/run-findings-pagination` | T-0945: run detail + report builder read every results page (`web/src/lib/runResultsApi.ts`); tickets T-0945–T-0949 | API confirmed 258/258; browser not yet checked |
| #29 | `docs/validation-findings` | Tickets T-0950–T-0956 from the result validation | Docs only |
| #30 | `fix/single-item-graph-unroll` (off `main`) | T-0950: 22 sites wrapped as `@(if ...)`, AST guard test, single-item tests. 46 uncounted instances left as follow-up | Tests green, not live-verified; flip T-0950 to `fixed-unverified` after #29 merges |
| #31 | `fix/device-join-local-admin` (off `main`) | T-0951: ENTRA-DEVICE-004 evaluates `localAdmins.registeringUsers`; fixtures use the real shape | Tests green; live response shape confirmed; flip T-0951 after #29 merges |

Next live run should verify T-0944, T-0945, T-0950 and T-0951 (all `fixed-unverified`).

## Waiting on the user

1. Browser check: run `b4d11871-d1c2-4857-8b91-b7c79282af21` should show `Findings (258)` (#28).
2. **Purview portal → Audit**: is unified audit logging really off? COMPLIANCE-AUDIT-001
   reports `False`, and both EXO and IPPS app-only report `UnifiedAuditLogIngestionEnabled =
   False`. If a "start recording" banner shows, the finding is right; otherwise file a ticket.
3. #26 is merged: re-grant consent for the reader app (`Grant-M365AssessConsent`) so the
   SOC2 alert and risk-detection checks stop failing.
4. Power BI 403: tenant configuration, not code. In the Fabric admin portal, allow service
   principals to use read-only admin APIs for a security group containing the reader app.
5. Version bump: none requested. Never bump without asking (`.claude/rules/releases.md`).

## Work queue (suggested order)

| Ticket | Sev | Notes |
|---|---|---|
| T-0952 | med | Read `(Get-TeamsProtectionPolicy).ZapEnabled`. |
| T-0953 | med | Use `Get-SupervisoryReviewPolicyV2`. |
| T-0954 | low | Count DLP policies with `Mode -eq 'Enable'`; report simulation separately. |
| T-0956 | low | DNS/CA-EXCLUSION/SOD/PASSWORD-005 status and wording. |
| T-0943 | high | Portal progress bridge never registered (`Register-RunProgressBridge` in the worker). #27 added BFF `deriveRunProgress` as the no-event fallback. |
| T-0946 | med | Artifacts indexer must recurse into the `Assessment_*` subfolder; download route must accept a relative path. |
| T-0947 | med | Onboarding uses `appDisplayName` as the tenant name (`bff/src/routes/onboard.ts` ~439); worker should return `/organization` displayName and domains. |
| T-0948/T-0949 | low | SOC2 error text loses HTTP status; AD prerequisite logged 4×. |

Then continue `MASTER_PLAN.md` Phase 2: walk every nav section, and verify the
`fixed-unverified` tickets.

## Environment facts that cost time

- **Portal (dev):** web `http://localhost:3000` (proxies `/v1`), BFF `http://localhost:8080`, DB
  `portal/.dev-data/portal.db` (better-sqlite3 from `portal/node_modules`), artifacts
  `portal/.dev-data/artifacts/runs/<tenantId>/<runId>/Assessment_*/`.
- **Portal tests:** run from the `portal` folder: `(cd web && npx vitest run --environment jsdom <files>)`,
  `(cd bff && npx vitest run <files>)`. Starting vitest with the shell already inside a workspace
  gave "Vitest failed to find the current suite" (likely drive-letter casing). Full suites:
  `npm test` per workspace; typecheck with `npm run typecheck`.
- **Pester:** the combined `tests/Common` run hung at zero CPU on 2026-11-24 (offending file not
  identified). Run files individually with `timeout`. Lint against `PSScriptAnalyzerSettings.psd1`
  and compare counts with `main` (pre-existing findings exist).
- **Git Bash mangles `$`** in inline PowerShell and in `node -e` strings with backticks; write
  scripts to files. Many files are CRLF; preserve line endings when editing via scripts.
- **Live tenant access:** delegated sign-in fails from the agent shell (device code flow is
  blocked by Conditional Access; WAM needs a window handle; `-DisableLoginByWAM` is ignored by
  Graph SDK 2.41.2). Use the portal's **reader** app certificate instead: client ID from
  `tenant_credentials` where `purpose = 'reader'`, certificate by thumbprint in
  `Cert:\CurrentUser\My`. Exchange/IPPS need `-Organization <initial *.onmicrosoft.com domain>`.
  Same identity as the collectors, so it validates data and logic, not permission gaps. Teams
  checks need a delegated session started by the user in their own terminal.
- **Repo rules:** no "claude" in branch names, PR titles/bodies or commit messages (trailer
  lines are added per the session's attribution reminder); no tenant names, domains or UPNs in
  commits, tickets or PRs; never force-push `main`.
- **Tickets:** one file per ticket in `ISSUES/` (copy T-0945's frontmatter). Add a row to
  `TICKETS.md` (sorted by severity, then ID), update the counts table and the header note, and
  list the ticket under its epic's `children:` when it has a parent. Watch for count strings
  like `| open | 8 |` that also match a ticket row.

## Scripts in this folder

- `verify-graph.ps1 -ClientId -TenantId -Thumbprint` — raw Graph reads for Entra, CA, auth
  methods, consent, device registration, Intune, SharePoint, Forms, Secure Score, app
  registrations.
- `verify-exo.ps1 -ClientId -Organization -Thumbprint` — EXO, Defender and Purview (IPPS) reads.
- `find-unroll-pattern.ps1` — run from `src/M365-Assess`; lists `= if (...) { @(...) }`
  assignments later used with `.Count`/`[n]` (22 hits on 2026-11-24).

Compare their output with the run's findings
(`SELECT checkId, status, currentValue FROM findings WHERE runId = ?`).
