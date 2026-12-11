# Master Plan — M365-Assess portal to compliance console

_Written 2026-11-16; updated 2026-12-11 (all Phase 3, 10 & 11 design/governance decisions recorded: EPIC-042–048 approved, full 800-171A objective tracking, distinct `inherited` state, dual-source Intune + on-device evidence, operator-recorded policy approval, hybrid agent expansion, MeshCentral defaults, and private `portal/` split). Update the checkboxes as work lands; do not reorder phases without recording why._

## The finish line

A single console where, for each client, an operator can see compliance posture by framework
(CIS Controls v8, CIS M365, CMMC 2.0, NIST 800-53 / CSF, HIPAA, PCI DSS, SOC 2, ISO 27001/27002,
Essential Eight, CISA SCuBA, FedRAMP, DISA STIG, MITRE ATT&CK) across five surfaces:

1. **Microsoft 365** — assessed and remediated by the existing portal and module.
2. **Workstations & servers (Windows and Linux)** — strategic direction is Intune-first for
   workstations (eliminating on-prem servers where possible); remaining Windows and Linux servers
   managed under CIS baselines (and DoD STIG where CMMC L2 requires it). Starts with manual guided
   steps + existing Intune automation, upgrading seamlessly to Intune CIS Build Kits, RMM
   (NinjaOne / ConnectWise Automate), or a first-party cross-platform Windows/Linux agent.
3. **Hypervisors & virtualization** — VMware (vCenter, vSphere, vSAN) and Hyper-V hosts where
   on-premises workloads remain; manual-first hardening/attestation with vendor playbooks.
4. **Network & wireless** — every client has at least one physical office even when remote-heavy:
   firewalls (SonicWall / SonicWall FIPS mode, FortiGate, Cisco), switches, and wireless APs
   (UniFi, HP Aruba, Cisco, Dell). Manual-first guided checks & vendor playbooks immediately,
   upgrading to Auvik, NinjaOne network collector, or vendor APIs in Phase 8.
5. **Documentation** — the client's policies, System Security Plan, and POA&M.

Evidence is collected automatically where a collector exists, and guided manual checklists with
vendor-tailored remediation steps fill every gap right now without waiting on third-party APIs.
Controls use one unified control model so each check upgrades cleanly from `manual` to `automated`
without losing customer history or attestations.

Surfaces, vendor stacks, and collection sources are chosen **per client** via a **Client
Environment Profile**: e.g., one client may be pure Intune + SonicWall FIPS + UniFi + Hyper-V,
while another is Hybrid AD + FortiGate + HP Aruba + VMware vSphere/vSAN + Linux & Windows servers.

## Priority track — CIS Microsoft 365 engagement (added 2026-11-28)

A customer tenant needs a full CIS Microsoft 365 v6.0.1 assessment, remediation and report,
run through the portal. This is the highest priority and is worked ahead of the remaining
Phase 2 walk; it uses the same test tenant and closes the Phase 2 remediation item on the way.

**Scope (2026-11-29):** the customer is on Microsoft 365 Business Premium and wants a better
security posture, not full conformance: implement as many recommendations as the licence and the
business allow. 12 of the 139 recommendations need a licence Business Premium does not include
(Entra ID P2, Defender for Office 365 Plan 2, Customer Lockbox, Teams DLP; T-0980), leaving 127.
The test tenant has both an E5 and a Business Premium licence, but no Entra ID P2.

- [x] Executor reaches the per-check scripts; the apply path works against a live tenant
      (T-0973).
- [x] Verify re-collects the finding (T-0974). _Live on the test tenant 2026-11-28: a remediated
      check verified as Pass, a still-failing one as failed._
- [x] Operator app permissions for the CIS scripts, SharePoint API permission, Fabric setting
      (T-0975). _Consent re-run on the test tenant 2026-11-29: the operator app holds the new
      Graph permissions and the SharePoint API permission, and the Entra policy, Conditional
      Access and SharePoint scripts ran with them. The Fabric setting is a manual step per
      tenant; onboarding, the Access tab and `docs/user/POWER-BI-SETUP.md` give the steps
      (T-0977)._
- [x] Per-tenant inputs for the 50 checks that need them (T-0983): stored per tenant, entered
      on the Remediation page, sent with every apply. _Live 2026-11-29 through a BFF process and
      the worker. Not yet used in a browser._
- [x] Per-tenant allowlist (T-0987): opt-in per tenant, chosen on the Remediation page, sent
      with every plan and apply. _Live 2026-11-29 through a BFF process and the workers. Not
      yet used in a browser._
- [x] SharePoint (8 controls) under certificate auth (T-0988): the settings Graph does not
      return are read from the SharePoint admin site with the operator app, for that one read;
      the run still signs in with the reader app. 7.2.10 is assessed and fixed at 15 days.
      _Live 2026-11-29, direct and through the worker path: all eight evaluated. Not yet run
      from the portal in a browser._
- [x] A run that leaves out the Tenant section writes its findings export (T-0989), so one
      section can be re-assessed from the portal after a fix.
- [x] Manual attestation and recorded decisions (T-0990): on the CIS benchmark page a person
      records, per recommendation, that it was checked by hand, is not implemented, is an
      accepted risk, or does not apply, with the reason and evidence. _Not yet used in a
      browser._
- [x] Teams (17 controls) under certificate auth, read through Teams PowerShell (T-0982), with
      8.2.4 assessed as the trial-tenant setting (T-0981). _Live 2026-11-29: 16 Pass, 1 Fail.
      The host running the assessment needs the MicrosoftTeams module._
- [x] Power BI (12 controls): setup steps (T-0977), access check (T-0978), and correct setting
      names and pass rule (T-0979). _Live 2026-11-29: the section re-collects with 11 Pass and
      1 Fail, no Review._
- [ ] Validate each CIS script on the test tenant and mark it approved (T-0976). _126 of 149
      approved by 2026-11-29: Exchange Online, Defender for Office 365, Teams, Power BI,
      SharePoint, Conditional Access, Entra policy and group settings, Intune compliance
      baseline, and Purview DLP/labels. Of the 127 recommendations in the Business Premium
      scope, 106 have an approved script, 11 have an unvalidated one (all environment-blocked
      on this test tenant: custom domain, synced admin, company branding, Intune Enrollment SP,
      Log Analytics, Security Defaults, slow audit toggle, or Fabric app-write refusal) and 10
      are manual; T-0976 lists each remaining item._
- [x] Four Identity controls the collector never read are assessed (T-0991): 5.1.4.6, 5.1.2.1,
      1.3.5 and 1.3.7. _Live 2026-11-29. Full portal run on the test tenant with T-0991 in:
      279 findings; 98 of the 131 recommendations that apply to the test tenant in place (75%),
      16 fail, 3 partial, 8 not licensed, and 14 needing a person (down from 18 before T-0991).
      Sections 6 (Exchange, 12/12), 7 (SharePoint, 13/13) and 8 (Teams, 17/17) all pass 100%._
- [x] CIS deliverable (T-0990): the report, as Word, HTML or CSV, with the tenant at the
      baseline run and now, and the reason for every accepted risk, manual check, not
      applicable and not licensed item. _Extended 2026-12-07/08 (PRs #77–#80): added structured
      finding provenance & `format=json` evidence bundle export, accurate unassigned-SKU license
      gating, Purview SIT picker, batched post-fix re-assessment banner, global job queue tray,
      reusable `compliance-worksheet` primitives, CMMC `/ssp` guided remediation parity, and
      `/remediation` UX alignment._
- [ ] Onboard the customer tenant and run it.

## How to read this plan

- Phases run in order. Within a phase, items run top to bottom unless marked _parallel_.
- Ticket scope and acceptance live in `ISSUES/T-NNNN.md`. Epic scope lives in
  `docs/portal-specs/01-feature-epics/EPIC-NNN-*/SPEC.md`.
- EPIC-042 to EPIC-048 were formally **Approved on 2026-12-11** (implemented across PRs #83–#101). New
  tickets start at T-0905.
- `fixed-unverified` means code is merged but nobody has confirmed it against a live tenant.

---

## Phase 0 — Housekeeping

Small, and it stops the tracking problems that hid T-0852.

- [x] Commit the 2026-11-16 planning changes (T-0852 reopen, EPIC-042 to EPIC-048, this file).
      _On `main` in 217abe00._
- [x] Retire the `fleet/` ticket tool. _Removed 2026-11-16. A final `fleet.py index` run
      regenerated `TICKETS.md` (10 open, 29 fixed-unverified, 7 epic; matched the hand edits)
      and found T-0852's malformed front-matter delimiter, which had hidden it. `TICKETS.md`
      is now maintained by hand._
- [x] Settle epic status. _Done 2026-11-16: an epic is `closed` only when every child is
      closed. 32 of the 41 "closed" epics had open or `fixed-unverified` children and are back
      to `epic`, each with a "Reopened" section listing what is outstanding. 9 remain closed
      (EPIC-001, 003, 006, 012, 013, 017, 018, 030, 041)._
- [x] Reconcile `epic.md` originals with their `ISSUES/epics/` copies. _Done 2026-11-16:
      `ISSUES/epics/` is the only copy (it held every status change and resolution note);
      the 48 `epic.md` drafts were deleted and each SPEC links to its epic ticket._
- [x] Fix the local Pester setup (Pester 6.2.0 breaks tests written for Pester 5; a stray 3.4.0
      shadows `BeforeAll`) so the full suite can run before Phase 2. _Done 2026-11-16 (PR #15):
      `Assert-MockCalled` ported to `Should -Invoke`; the full suite passes locally on Pester
      6.2.0 (5585 passed, 0 failed, 13 skipped) and in CI. The fix also turned up three real
      bugs: the Graph Explorer worker was shadowed by a Microsoft.Graph alias (affects T-0870),
      the DomainAction unknown-action error was malformed, and 35 files were missing from the
      module manifest FileList._
- [x] Turn on CI for the fork. _Enabled 2026-11-16. Required jobs are green on PR #15._

**Exit:** met once PRs #14 and #15 are merged.

## Phase 1 — Finish the M365 portal

Ten open tickets. Order is by what blocks later phases, then severity.

- [x] **T-0852** (high) — Mount EPIC-022 Spam, Quarantine and Allow/Block routes; write the
      three missing read workers. Five UI screens have no backend until this lands.
      _Implemented (`fixed-unverified` awaiting Phase 2 live test): added `get-quarantine.ps1`, `get-allow-block.ps1`, `get-quarantine-policies.ps1` (+ `Get-*.ps1` & Pester tests), `spam-quarantine.ts` adapter, DB exports, explicit `/submit` route, filter-template audit source fix, and mounted all 6 route groups._
- [x] **T-0875** — Assemble the report bundle; the executive report renders empty sections.
      Blocks SSP and POA&M documents in Phase 9.
      _Implemented (`fixed-unverified`): added ZIP bundle assembly (`domain/reports/bundle.ts`), wired `secureScore` & `actionBuckets`, removed `createUnavailableTemplateRender` stub, and wired Download Bundle UI._
- [x] **T-0878** — Add the drift deviation remediate endpoint. Core to automated remediation.
      _Implemented (`fixed-unverified`): added `POST /v1/drift/deviations/:deviationId/remediate`, `queueRemediation` adapter, `remediateDeviation` client, and UI Remediate controls._
- [x] **T-0874** — Scheduled credential-expiry check.
      _Implemented (`fixed-unverified`): added `credential-expiry` timer (`Invoke-CredentialExpiryScan`, cron `0 0 4 * * *`), expiry state scan & EPIC-029 alert emission._
- [x] **T-0877** — Standards catalog tenant licence classification (returns 501 today).
      _Implemented (`fixed-unverified`): added `loadLicensingOverlaySync` & `createTenantLicenseResolver` in `adapters/standards.ts` replacing `unavailableTenantLicenses`._
- [x] **T-0853** — Mount EPIC-023 Contacts and Resources routes. Three UI screens have no backend.
      _Implemented (`fixed-unverified`): added `adapters/contacts-resources.ts` and mounted all 7 EPIC-023 route groups (including fixing async `readBody` mismatch on contact templates)._
- [x] **T-0865** — Mount EPIC-035 Backup routes; invoke retention and replication. Two UI
      screens have no backend.
      _Implemented (`fixed-unverified`): added `adapters/backups.ts`, mounted backup/settings/restore routes (`CIPP.Admin.BackupRestore`), and wired `BACKUP_MAINTENANCE_TIMER` pruning & replication._
- [x] **T-0896** — SharePoint Templates page and in-portal site property editing.
      _Implemented (`fixed-unverified`): added `routes/sharepoint-templates.ts`, `/sharepoint/templates` UI & nav link, and `PATCH /v1/tenants/:tenantId/sharepoint/sites/:siteId` worker & edit form._
- [x] **T-0900** — Groups: Convert endpoint; make GAL and delivery options real.
      _Implemented (`fixed-unverified`): added `POST /v1/tenants/:tenantId/groups/:groupId/convert`, wired GAL/delivery create & list fields, and fixed empty description clearing._
- [x] **T-0892** — System-wide demo dataset and explicit demo mode. Last, since it is for
      sales and training, not function.
      _Implemented (`fixed-unverified`): added explicit `?demo=1` / toggle fetch interceptor, `DemoProvider` / `DemoBanner`, and full-surface `demo-dataset.ts` using reserved `*.example` / `*.invalid` domains._

Loose ends with no ticket yet. Triage each: file a ticket, or record that it is accepted.

- [x] EPIC-032 notification receiver (`POST /v1/webhooks/notify`) is deliberately unmounted
      because the subscription `clientState` is not stored.
      _Triaged: filed [T-0905](ISSUES/T-0905.md) (`open`, parent `EPIC-032`) to persist webhook `clientState` and mount `POST /v1/webhooks/notify`._
- [x] Endpoints that can answer 501: MFA reset, Temporary Access Pass, user create and patch,
      some mailbox tag writes, the domain-check tool. Establish when each fires.
      _Established (`portal/bff/src`): MFA reset & TAP (`mfa.ts:431,509,713,867,931`), user create/actions/patch (`users.ts:575,786,951,1045`), and `domain-check` (`tools/geoip-routes.ts:127`) only fire 501 in unit harnesses when optional providers are omitted — all are wired in `app.ts` (`mfa`, `users`, `domainCheck`). Mailbox retention-tag definition CRUD and the mail-flow report (`adapters/mailboxes.ts:784,884,894,902`), cross-tenant `POST /v1/intune/compare` (`routes/intune-compare.ts:88`), `app-protection` Intune policies (`intune-policies.ts`), deferred Intune app types (`office`/`edge`/`msp`/`choco`), deferred Defender areas (`defender-status.ts`), `psa`/`slack` notification channels (`notifications.ts`), and built-in script deletes (`scripts.ts:397`) return 501 intentionally by v1 design._
- [x] "Submit for review" on the Quarantine page is a disabled button.
      _Fixed: enabled `"Submit for review"` in `portal/web/src/app/email/quarantine/page.tsx` wired to `POST /v1/tenants/:tenantId/quarantine/:messageId/submit` (and registered the static `/submit` route in `quarantine.ts`), covered by `quarantine.test.tsx`._
- [x] Breach lookup is fail-closed until a provider is registered.
      _Accepted (tracked under EPIC-040 / EPIC-041): `POST /v1/breach-lookup` intentionally returns 409 `breach.integration_not_configured` (verified by `app-epic040-mounts.test.ts:186`) until an HIBP provider is configured._
- [x] T-0870 (Graph Explorer, `fixed-unverified`): before PR #15, the worker could never run
      once Microsoft.Graph.Authentication was loaded, because that module's
      `Invoke-GraphRequest` alias shadowed it. The worker is now named `Invoke-PortalGraphRequest`.
      Verify T-0870 in Phase 2 against the renamed worker.
      _Accepted for Phase 2: already listed under Security/admin tools (`fixed-unverified`); will be verified live against `Invoke-PortalGraphRequest` in Phase 2._
- [x] Test hygiene: about 118 test files still leave global stub functions behind, which can
      break later tests depending on run order. Add `AfterAll` cleanup using
      `Remove-Item 'Function:\Name'`; the `function:global:Name` form is silently a no-op.
      _Triaged: filed [T-0906](ISSUES/T-0906.md) (`open`) to add `AfterAll` `Function:\` cleanup across `tests/`._
- [x] Pre-existing lint findings: an `$Error` parameter and the `Verify-Domain` verb in
      `Invoke-DomainAction.ps1`, plus `ps` aliases in the Linux-only tests.
      _Triaged: filed [T-0907](ISSUES/T-0907.md) (`open`, parent `EPIC-034`) to fix `Invoke-DomainAction.ps1` alongside `Invoke-DomainAction.Tests.ps1` and Linux test aliases._
- [x] CI: the advisory macOS smoke job never gets a runner and is always cancelled. Drop it,
      or check the account's runner limits.
      _Triaged: filed [T-0908](ISSUES/T-0908.md) (`open`) to gate or adjust `.github/workflows/ci.yml:362`._

**Exit:** all 10 Phase 1 tickets moved to `fixed-unverified` (awaiting Phase 2 live-tenant verification) and all 8 loose ends resolved or triaged (`T-0905`–`T-0908`); every UI route in the nav has a mounted backend.

## Phase 2 — Verify against a live tenant

The largest hidden risk. Releases already require a human live-tenant run
(`.claude/rules/releases.md`); apply the same standard to the portal.

Runbook: [`docs/plans/2026-11-17-phase-2-live-verification.md`](docs/plans/2026-11-17-phase-2-live-verification.md).

- [x] Gate: PRs #14 and #15 merged, and the Phase 1 work committed and through CI. _PRs #14,
      #15 and #16 (Phase 1) are merged with CI green as of 2026-11-18. PR #17 (T-0913) added the
      portal job to CI; T-0913 closed 2026-11-22._
- [x] Pre-flight without a tenant. _Done 2026-11-17: all 120 nav routes render, and every web
      `/v1` call was probed against a running BFF. The Phase 1 exit claim that every nav route
      has a backend did not hold. Filed T-0909 (restore preview), T-0910 (tenant detail tabs),
      T-0911 (GDAP relationships) and T-0912 (parked EPIC-041 pages in nav). T-0899 passes
      locally: operator gets 403 on API-client writes. CI never builds or tests the portal
      (T-0913); the production `next build` was broken by about 80 pages missing a Suspense
      boundary, fixed in the Phase 1 PR. T-0909 to T-0912 fixed 2026-11-18 (PR #18,
      `fixed-unverified`); verify them in the nav walk._
- [x] Stand up the portal against a real test tenant with a working credential. _Done by
      2026-11-24: the test tenant is onboarded with certificate-based reader and operator apps,
      and full assessment runs complete from the portal._
- [ ] Walk every nav section once and record failures as tickets. _API half done 2026-11-28:
      every GET route that needs no id or only the tenant id (152) was called against the live
      tenant. 119 return data; the 26 server errors trace to the build (T-0962), worker bugs
      (T-0963 to T-0970) and known gaps (T-0849, T-0917, T-0941), and every worker error shows
      only its location (T-0961). Remaining: routes that need an object id, and the visual walk of
      each page._
- [ ] Verify and close the 29 `fixed-unverified` tickets: _Verified and closed so far (outside
      this list, from the 2026-11-23 to 2026-11-28 live runs): T-0943, T-0947, T-0948, T-0950,
      T-0951, T-0954, T-0956, T-0958. T-0849's CVE and onboarding pages fail on Graph resources
      that do not exist (see the ticket)._
  - [ ] Security and auth: T-0899 (API client authorization), T-0876, T-0902, T-0903, T-0904
        (schedules and system timers)
  - [ ] Incidents and alerting: T-0858, T-0859
  - [ ] Defender and devices: T-0849, T-0885
  - [ ] Email: T-0851, T-0854, T-0894, T-0901
  - [ ] Collaboration: T-0856, T-0857
  - [ ] Tenant operations: T-0861, T-0862, T-0863, T-0864 
  - [ ] Standards and compliance: T-0866, T-0879
  - [ ] Identity: T-0880, T-0881, T-0884
  - [ ] Platform: T-0867, T-0869, T-0870, T-0887, T-0891
- [ ] Verify the Phase 1 tickets the same way.
- [ ] Run one remediation end to end (plan, apply, verify, rollback) on the test tenant.
      _Partly done 2026-11-28 (T-0973): the plan and apply workers ran against the live tenant
      as the portal launches them and applied `EXO-MAILTIPS-001` with before/after evidence,
      after four defects that stopped every apply were fixed. Verify works since T-0974.
      Still open: the same run through the BFF route and UI; rollback, which was done by hand._

**Exit:** zero `fixed-unverified`; the M365 portal is usable for a real client.

## Phase 3 — Approve the compliance-console design

No code. This phase can overlap Phases 1 and 2.

- [x] Review and approve **EPIC-042** first. Its data model (control, finding, source, surface,
      client environment profile) is what every later phase writes into. _Approved 2026-12-11 (implemented in PRs #83–#84)._
- [x] Review and approve EPIC-043 to EPIC-048 (note: EPIC-048 first-party Windows/Linux agent is
      promoted from parked to a co-equal option alongside EPIC-045 RMM integrations; see 2026-12-08
      decisions). _Approved 2026-12-11 (implemented across PRs #85–#101)._
- [x] Settle multi-surface & standard MSP customer model (2026-12-08):
  - [x] **Per-client Environment Profile** capturing active surfaces (`m365`, `endpoint-windows`,
        `endpoint-macos`, `server-windows`, `server-linux`, `hypervisor`, `network`, `wireless`,
        `documentation`) and vendor stack (firewall: SonicWall / SonicWall FIPS / FortiGate /
        Cisco / other; switching & wireless: UniFi / HP Aruba / Cisco / Dell / other; hypervisor:
        VMware vSphere-vSAN / Hyper-V / none; endpoint management: Intune-only / hybrid / RMM).
        Auto-scopes irrelevant controls to `not-applicable` with explainable reason and selects
        vendor-tailored manual remediation playbooks.
  - [x] **Unified cross-surface control model:** every check (automated M365/Intune or manual
        endpoint/server/hypervisor/network/wireless/docs) carries `surface`, `collectionMode`
        (`automated` | `manual`), `remediationMode` (`auto` | `manual`), framework mappings,
        evidence prompts, and vendor-specific manual playbooks so controls flip cleanly from
        `manual` to `automated` when Intune, RMM, Auvik, or first-party agent collectors come
        online without changing control IDs or losing customer history.
  - [x] **Anchor cross-surface MSP baseline:** **CIS Controls v8 (IG1 / IG2)** first, with
        regulated verticals (CMMC 2.0, HIPAA, PCI DSS, NIST, DoD STIG for servers) rolling up
        against the same unified controls.
  - [x] **Immediate endpoint automation:** validate and enable the 15 existing Intune remediation
        scripts already on disk alongside manual-first endpoint/network/wireless controls.
- [x] Answer the remaining open questions that shape the model:
  - [x] CMMC assessment objectives: control level, or objective level (800-171A)? _Decided 2026-12-11: build full **NIST SP 800-171A objective-level (320 objectives)** tracking now on top of the 110 CMMC practices (queued as immediate portal follow-up)._
  - [x] Inherited controls: a distinct `inherited` state? _Decided 2026-12-11: add a distinct **`inherited`** control state with provider / Customer Responsibility Matrix (CRM) reference, counted as satisfied in readiness rollups (queued as immediate portal follow-up)._
  - [x] Evidence retention period (proposed: 6 years). _Implemented 2026-12-10: migration `0150_evidence_retention_policy.sql`, `DEFAULT_EVIDENCE_RETENTION_DAYS = 2190` (6 years, configurable 365–3,650 days per tenant/framework/control), and `underRetentionHold` / `retentionExpiresAt` on Evidence Locker views._
  - [x] Intune policy state versus on-device assessment: which will the assessor accept? _Decided 2026-12-11: **Dual-source** — Intune policy + device compliance readback suffices for standard MSP workstations; require on-device agent/RMM corroboration (strictest-fails) for regulated / CMMC clients._
  - [x] Policy template source: existing set, or write one? (Start this early; see Phase 9.) _Decided 2026-12-09: written for this project. The 20 templates are in `src/M365-Assess/controls/policy-templates/` (branch `feat/phase-9-policy-templates`)._
  - [x] Policy approval: recorded by the operator, or signed by the client in the portal? _Decided 2026-12-11: **Operator-recorded approval** (operator logs approver name, date, and attaches signed PDF/email confirmation into the Evidence Locker)._
- [x] Agree the shared `Device` and `DeviceSourceLink` model (covering Windows workstations,
      Windows & Linux servers, hypervisors, and network/wireless devices) used by Phases 6, 7, 8,
      and 10. _Implemented 2026-12-09: migration `0144_unified_devices_and_agents.sql` + `@m365-assess/contracts/fleet-devices`._
- [x] Author child tickets for EPIC-042 (from T-0909) once it is approved. _Closed 2026-12-11: EPIC-042 delivered directly in PRs #83–#84; follow-up enhancements (`inherited` state + 800-171A objectives) tracked directly on the portal queue._

**Exit:** EPIC-042 approved with tickets; the others approved or explicitly deferred.

## Phase 4 — Compliance foundation, Manual-First Multi-Surface & Intune Quick Wins (EPIC-042)

Split into **4A** (immediate value for standard MSP clients across all surfaces using manual steps
+ existing Intune automation) and **4B** (full 15-framework worksheets & fleet views).

### Phase 4A — Client Environment Profile, Unified Multi-Surface Catalog & CIS Controls v8 Anchor
- [x] **Client Environment Profile (DB + BFF + Tenant Settings UI):** persist per-client active
      surfaces and vendor stack (firewall, switching/wireless, hypervisor, endpoint management,
      Windows/Linux server presence, office count) and use it to auto-scope N/A controls and pick
      vendor-specific manual remediation playbooks. _Implemented 2026-12-08: migration `0139_tenant_environment_profile.sql`, `@m365-assess/contracts/environment-profile`, `GET/PUT /v1/tenants/:tenantId/environment-profile`, Tenant Detail `Environment Profile` tab, and reusable `EnvironmentProfileChip`._
- [x] **Unified control & finding schema** with `surface` (`m365`, `endpoint-windows`,
      `endpoint-macos`, `server-windows`, `server-linux`, `hypervisor`, `network`, `wireless`,
      `documentation`), `source` discriminator, and `collectionMode` (`automated` | `manual`);
      roll-up rule with tests that mix M365, Intune, and manual non-M365 findings. _Implemented 2026-12-08: migration `0140_framework_control_decisions.sql`, `@m365-assess/contracts/frameworks`, `portal/bff/src/domain/frameworks/{catalog,rollup,cis-v8-safeguards}.ts`, and seamless `manual` → `automated` checkId upgrade._
- [x] **Manual-first Endpoint, Server (Windows & Linux), Hypervisor, Network & Wireless control
      catalog:** author structured controls mapped first to **CIS Controls v8 (IG1/IG2)** — and
      cross-mapped to CMMC 2.0, HIPAA, PCI DSS, NIST 800-53/CSF, SOC 2, ISO 27001, STIG — each
      with verification steps, evidence prompts, and vendor-tailored manual remediation playbooks
      (`src/M365-Assess/controls/manual-controls.json`):
  - [x] **Endpoints (Windows/macOS workstations):** BitLocker/FileVault, local admin removal,
        EDR/AV, OS & third-party patching, host firewall, USB/removable media, screen lock,
        browser/DNS filtering, Intune enrollment & compliance.
  - [x] **Servers (Windows & Linux):** CIS Windows Server & CIS Linux (Ubuntu/RHEL/Debian)
        hardening checklists (SSH key-only/root disable, unattended/managed patching, host
        firewall `ufw`/`firewalld`, auditd/EventLog forwarding, service minimization, DoD STIG
        overlay for CMMC L2 servers).
  - [x] **Hypervisors:** VMware (vCenter/vSphere/vSAN — ESXi lockdown mode, SSH disabled, patching,
        management VLAN isolation, immutable backups, MFA/SSO) and Hyper-V (host isolation,
        BitLocker/TPM, Shielded/vTPM VMs, patching, backup isolation).
  - [x] **Network & Firewalls:** SonicWall (including FIPS mode for HIPAA/CMMC), FortiGate, Cisco
        — admin MFA, no WAN management, egress filtering, VLAN segmentation (corporate / guest /
        IoT / management / server), IDS/IPS & SSL inspection, firmware cadence, syslog/SIEM
        forwarding, backup configs.
  - [x] **Wireless:** UniFi, HP Aruba, Cisco, Dell — WPA2/WPA3-Enterprise (802.1X) for corporate
        SSID, strict client & VLAN isolation on guest Wi-Fi, rogue AP detection, management plane
        isolation, AP firmware cadence.
- [ ] **Validate & enable the 15 existing Intune remediation scripts** _(2026-12-09, PR #86: scripts audited and fixed, `INTUNE-FIREWALL-001` added, the missing `INTUNE-ENROLLMENT-001` / `INTUNE-SECURITY-001` / `INTUNE-UPDATE-001` collector checks added; live test-tenant validation is what remains)_ (`src/M365-Assess/Remediate/Scripts/Intune/`
      — `INTUNE-ENCRYPTION-001`, `INTUNE-UPDATE-001`, `INTUNE-APPCONTROL-001`,
      `INTUNE-REMOVABLEMEDIA-001`, `INTUNE-PORTSTORAGE-001`, `INTUNE-WIFI-001`,
      `INTUNE-VPNCONFIG-001`, `INTUNE-REMOTEVPN-001`, `INTUNE-FIPS-001`, `INTUNE-MOBILECODE-001`,
      `INTUNE-MOBILEENCRYPT-001`, `INTUNE-ENROLL-001`, `INTUNE-ENROLLMENT-001`,
      `INTUNE-AUTODISC-001`, `INTUNE-INVENTORY-001`) + add a script for `INTUNE-FIREWALL-001` so
      Intune-managed workstation fleets get automated fixes right away.
- [x] **CIS Controls v8 (IG1/IG2) worksheet** built on the shared `compliance-worksheet`
      primitives (filtering by Implementation Group IG1/IG2/IG3, surface, vendor playbook,
      automated vs manual, inline remediation, finding detail drawer, batched re-assessment). _Implemented 2026-12-08 at `/frameworks/cis-controls-v8`._

### Phase 4B — Remaining Frameworks, Applicability & Fleet Rollups
- [x] Feed existing M365 & Intune findings into the unified control model.
- [x] Unified `/frameworks` Hub across all 15 shipped frameworks (CIS v8, CIS M365, CMMC 2.0,
      HIPAA, PCI DSS v4, NIST 800-53 r5, NIST CSF 2.0, SOC 2, ISO 27001/27002, CISA SCuBA,
      FedRAMP, Essential Eight, DISA STIG, MITRE ATT&CK) with framework-specific UI adapters
      (HIPAA Required/Addressable, PCI Compensating Control, ISO 27001 SoA, Essential Eight ML1–3,
      CISA SCuBA Shall/Should, STIG CAT I–III).
- [x] Applicability (manual + Environment Profile auto-scoped `not-applicable`, with justification)
      and manual attestation with expiry / review cadence.
- [x] Coverage view: controls by surface (`automated` vs `manual` vs `no source`) so operators see
      exact manual vs automated coverage per client.
- [x] Per-client framework enrolment opt-in (`0141_tenant_framework_enrolments.sql`, target profile
      & scope note) and cross-client Fleet Compliance Matrix (`/frameworks/fleet`, `GET /v1/frameworks/fleet`).

**Exit:** a standard MSP client configured with its Environment Profile and enrolled in CIS
Controls v8 (plus CMMC L2 / HIPAA where needed) shows every M365, endpoint, server (Windows &
Linux), hypervisor, network, and wireless control — automated for M365/Intune and guided manual
with vendor-specific remediation steps for everything else — and the gaps are visible.

## Phase 5 — Evidence locker (EPIC-043)

- [x] Immutable, hashed artifact store linked to controls. _Implemented 2026-12-09: migration `0142_evidence_locker.sql`, content-addressed SHA-256 `EvidenceBlobStore` with read-time integrity verification, and many-to-many `evidence_links`._
- [x] Automatic capture from assessment runs. _Implemented 2026-12-09: `withEvidenceCapture` middleware captures structured configuration snapshots per check across all 15 frameworks automatically when runs finish._
- [x] Before and after capture from remediations. _Implemented 2026-12-09: `captureRemediationEvidence` captures immutable `remediation-before` and `remediation-after` artifacts on live remediation apply._
- [x] Manual upload. _Implemented 2026-12-09: `POST /v1/tenants/:tenantId/evidence` + `/evidence` upload form (file or pasted CLI/config output) linked to controls._
- [x] On-demand collection (`POST /v1/tenants/:tenantId/evidence/collect`) and freshness tracking (`evidence_policies` per-control / per-framework / tenant intervals with `fresh`, `expiring-soon`, `stale` states), plus recurring `evidence-freshness` background alert scan (`Invoke-EvidenceFreshnessScan` raising deduplicated EPIC-029 alerts).
- [x] Auditor export package. _Implemented 2026-12-09: `POST/GET /v1/tenants/:tenantId/evidence/exports*` builds an offline-verifiable ZIP containing `README.txt`, `manifest.json`, `index.csv`, and SHA-256-verified artifacts._

**Exit:** an assessment run leaves evidence against controls with no operator action, and a
package can be handed to an assessor.

## Phase 6 — Workstation CIS baselines via Intune (EPIC-044)

Can start once Phase 4's schema has landed; _parallel_ with Phase 5. Directly advances the MSP
strategy of eliminating on-premises servers where possible and converting workstation fleets to
Intune-first management. Builds on the 15+ Intune remediation scripts validated in Phase 4A.

- [x] Confirm the CIS Build Kit format from SecureSuite; build the importer. No CIS content is
      committed to this public repository. _Implemented 2026-12-09: Track D `Import-IntuneBaselinePackage.ps1` + `Compare-IntuneBaselineDrift.ps1` + Portal migration `0146_intune_cis_baselines.sql` & `/intune/cis-baselines` Package Registry._
- [x] Shared `Device` model migration (if Phase 7 has not already landed it). _Implemented 2026-12-09: `0144_unified_devices_and_agents.sql`._
- [x] Staged deployment (pilot ring, then wider) through the remediation engine, with rollback. _Implemented 2026-12-09/10: `pilot → broad → all` ring progression + audited rollback tracking on `/intune/cis-baselines`, wired to live Graph Intune workers (`deploy-intune-baseline.ps1`, migration `0149`) with pre-deploy conflict preview (`/v1/tenants/:tenantId/intune-baselines/preview` & `/v1/tenants/:tenantId/intune/compare` `baseline:` refs) and Evidence Locker before/after snapshots._
- [x] Per-device, per-setting readback from Intune into control findings (upgrading Phase 4A
      manual Windows workstation controls from `manual` to `automated`). _Implemented 2026-12-09/10: `sync-intune-baseline-drift.ps1` runs Track D `Compare-IntuneBaselineDrift.ps1` against live Graph Intune policies + collects per-device status rows (`POST /v1/tenants/:tenantId/intune-baselines/drift/sync`), feeding `WIN-*` controls (`source: "intune"`) into EPIC-042._
- [x] Map benchmark recommendations to `WIN-*` checks; widen `sync-scope.json` only when an
      endpoint source is enabled.
- [x] Exceptions with reason and expiry. _Implemented 2026-12-09: time-bound waivers with required reason & future expiry date (auto-fail on expiry)._
- [x] Drift detection and alerting. _Implemented 2026-12-09: drift evaluation + Evidence Locker archival._
- [x] STIG importer on the same model (second, after CIS — covering Windows Server & CMMC L2
      environments where STIG baselines are required). _Implemented 2026-12-09: `sourceKind: "disa-stig"` & `gpreport.xml` support on the same unified schema._

**Exit:** a CIS Windows 11 baseline is deployed to a pilot group at a real client and its
results change control status.

## Phase 7 — Endpoint & server collectors: RMM integrations (EPIC-045) or First-Party Agent (EPIC-048)

Third-party RMM vendors have inconsistent support and weaker Linux server coverage, so **EPIC-048
(first-party lightweight Windows & Linux collector/remote-access agent)** is elevated from a
late-stage fallback to a **co-equal path alongside RMM integrations**. Both write into the exact
same unified `Device` and `Finding` schema and upgrade Phase 4A manual Windows/Linux server and
endpoint controls from `manual` to `automated`.

### Track 7A — RMM adapters (EPIC-045)
- [ ] Gather access: NinjaOne region and API credentials; Automate version, hosting, and API
      credentials. A non-production instance for each if available.
- [x] RMM adapter interface and per-client source assignment (which connection supplies
      endpoint/server data, which supplies network data). _Implemented 2026-12-09: `RmmVendorAdapter` + `TenantSourceAssignment` APIs and UI._
- [x] **NinjaOne adapter, read-only:** connect, test, map organisations to tenants, sync
      workstations, Windows/Linux servers, and network devices. _Implemented 2026-12-09: live HTTP client (`vendor-adapters.ts`, OAuth2 via `CredentialStore`) + recorded fixture contract tests._
- [x] Unified device list and posture facts (patch, encryption, AV/EDR, local admins, software)
      as findings. _Implemented 2026-12-09: `/devices/all` UI + `buildDeviceFactFindings` wired into `domain/frameworks/rollup.ts` upgrading `WIN-*`/`MAC-*`/`SVR-*`/`LNX-*`/`HYP-*`/`NET-*`/`WIFI-*` controls automatically._
- [x] **ConnectWise Automate adapter, read-only:** workstation and server data only. _Implemented 2026-12-09: live HTTP client (`vendor-adapters.ts`, Automate REST API v1 via `CredentialStore`) + recorded fixture contract tests._
- [x] Device reconciliation across Intune, Entra, and the client's assigned RMM. _Implemented 2026-12-09: `reconcileTenantDevices` + `GET /v1/tenants/:tenantId/fleet-devices/reconciliation` + Reconciliation Gaps tab._
- [x] **Script dispatch**, after read-only sync is proven: allow-list, separate permission,
      off by default, audited, output captured as evidence. _Implemented 2026-12-09: migration `0147_rmm_script_dispatch.sql`, `Endpoint.RmmScriptDispatch.ReadWrite`, off by default per connection, Evidence Locker archival, and `/devices/all` allow-list & dispatch UI. Security review required before enabling at any client._

### Track 7B — First-party cross-platform Windows & Linux agent (EPIC-048, co-equal / parallel)
- [x] Architecture & ADR: hosting, mTLS/enrollment auth, least-privilege execution model,
      signed binaries (Windows + Linux systemd), and independent security review before any client
      deployment. _ADR-0020 + `POST /v1/agent/evidence` + signed `GET/PUT /v1/agent-releases` (`pilot → all`, migration `0148`) landed; independent security review pending before broad client rollout._
- [x] **Read-only posture collector first (Windows & Linux servers/workstations):** OS/patch
      state, disk encryption, host firewall (`Windows Firewall` / `ufw` / `firewalld`), SSH config,
      local admins/sudoers, AV/EDR status, CIS/STIG benchmark checks — writing straight into the
      Phase 4 unified control findings. _Implemented 2026-12-09: PR #92 (`agent/` Go binary) + portal BFF wire integration & E2E smoke test._
- [ ] **Gated remote remediation / script runner (second):** signed/allow-listed playbooks,
      audited before/after evidence capture, separate permission, off by default per client.

**Exit:** for pilot clients (Windows + Linux servers and workstations), live endpoint/server state
feeds control status automatically via either the assigned RMM adapter or the first-party agent,
and approved remediations can run on a test device with audited output.

## Phase 8 — Network, wireless & hypervisor posture (EPIC-047)

Upgrades the Phase 4A manual-first network (SonicWall / SonicWall FIPS, FortiGate, Cisco),
wireless (UniFi, HP Aruba, Cisco, Dell), and hypervisor (VMware vSphere/vSAN, Hyper-V) controls
to automated telemetry where supported while keeping manual attestation first-class for devices
without APIs.

- [x] Network & infrastructure source adapter interface. _Implemented 2026-12-09: `NetworkSourceAdapter` + Auvik/NinjaOne registry._
- [x] NinjaOne network collector data (rides on the Phase 7 adapter). _Implemented 2026-12-09: `createNinjaOneAdapter` classifies `NMS_*` network/wireless/hypervisor devices._
- [x] **Auvik adapter:** connect, map sites to tenants, sync switches, access points, routers,
      and firewalls. _Implemented 2026-12-09: live Auvik REST v1 HTTP client (`createAuvikAdapter`) with firmware + config backup fact extraction._
- [x] Vendor-direct read-only collectors where high-value (e.g., UniFi Network controller,
      SonicWall / FortiGate config/firmware checks, VMware vCenter / Hyper-V host posture). _Implemented 2026-12-11: PR #107 (`src/M365-Assess/Network/Get-HyperVPosture.ps1`, `Get-UniFiPosture.ps1`, `Get-FirewallPosture.ps1`, `Send-NetworkPostureReport.ps1`) + Portal BFF/UI collector report ingestion (`POST /v1/tenants/:tenantId/network/import-report`) and offline firewall backup parser (`POST /v1/tenants/:tenantId/network/parse-firewall-config`) with automatic Evidence Locker archival and EPIC-042 automated control rollup._
- [x] Cross-source device matching: one device, both badges, conflicting facts shown. _Implemented 2026-12-09: `SqliteFleetDevicesRepository.upsertDeviceFromSource` matches by `(tenantId, source, externalId)` → serial → MAC → hostname._
- [x] Firmware and end-of-support posture as findings. _Implemented 2026-12-09: migration `0145_network_posture.sql`, operator firmware/EoS reference catalog, stale reference (>90d) → `Review`, automatic `NET-FW-PATCH-001` / `HYP-PATCH-001` findings in EPIC-042._
- [x] External exposure check, limited to operator-confirmed addresses. _Implemented 2026-12-09: `probeConfirmedNetworkScope` enforces `network_scope` confirmation (refuses unconfirmed addresses with `403`), acceptance-with-reason workflow, automatic `NET-WANMGMT-001` finding._
- [x] Manual devices with attestation (continuing Phase 4A vendor playbooks); boundary record and
      network diagram. _Implemented 2026-12-09: `/devices/network` console, manual network/wireless/hypervisor device registration with expiring attestations, and `network_boundaries` with Evidence Locker diagram archival._

**Exit:** a NinjaOne-network client, an Auvik client, and a manual/vendor-direct client all show
network, wireless, and hypervisor posture feeding control status cleanly.

## Phase 9 — Policies, SSP, and POA&M (EPIC-046)

The template **content** is the long pole and needs no code. Start writing or sourcing it
during Phase 3. The 20-document set is listed in the EPIC-046 SPEC §11.

- [x] Policy template library (content): 20 documents, original or redistributable. _Implemented 2026-12-09 in PR #88 (`feat/phase-9-policy-templates`); portal loader (`portal/bff/src/domain/policies/templates.ts`) loads `index.json` + `.md` with built-in starter fallback._
- [x] Policy documents per client: variables, versions, approval, publish, review cycle. _Implemented 2026-12-09: migration `0143_policies_and_poam.sql`, variable substitution from tenant + Environment Profile, immutable SHA-256 published versions archived in Evidence Locker, `/policies` console._
- [x] Policy-to-control mapping; a published policy satisfies its documentation controls. _Implemented 2026-12-09: `publishedPolicyFindings` feeds `source: "policy"` findings into `domain/frameworks/rollup.ts` and degrades overdue reviews._
- [x] SSP generation from live control status (needs T-0875 from Phase 1). _Live via `/ssp` Word/HTML export and unified rollup engine._
- [x] POA&M: items opened from failing controls, closure proposed when they pass. _Implemented 2026-12-09: `POST /v1/tenants/:tenantId/poam/propose`, live `closureSuggested` flags, overdue tracking, milestones, and `/poam` console._
- [x] Document export for policies, SSP, and POA&M. _Implemented 2026-12-09: Word (`.docx`), HTML, Markdown/CSV export endpoints for Policies and POA&M._

**Exit:** a client's documentation controls are no longer `not-assessed`, and an SSP and POA&M
can be produced on demand.

## Phase 10 — Agent expansion & coverage gap closure (EPIC-048)

With Phase 7 (Track 7A RMM and/or Track 7B initial first-party Windows/Linux agent) and Phase 8
live, review the reconciliation and coverage views to close remaining gaps:

- [x] Read the coverage view across clients: which surfaces, OSes (especially Linux servers), and
      checks still rely on manual attestation? _Implemented 2026-12-10: `GET /v1/frameworks/coverage-gaps` & `/frameworks/coverage-gaps` Cross-Client Coverage Gap Dashboard breaking down Manual vs. Automated coverage by surface, OS (with Linux Server spotlight), telemetry source mix, client heatmap, and ranked top manual checks._
- [x] Decide whether to expand first-party agent capabilities (e.g., remote access / deeper
      benchmark automation / hypervisor probes) to replace remaining RMM dependencies, and record
      the decision as an ADR. _Remote access decided 2026-12-10 (ADR 0021): embed MeshCentral
      (self-hosted alongside the portal, attended + per-client opt-in unattended access, audited
      session recording archived to Evidence Locker, MeshAgent deployed via Intune/RMM), with
      RustDesk as a loosely integrated fallback; the posture agent stays read-only. Benchmark &
      hypervisor split decided 2026-12-11 (Hybrid): expand read-only Go posture agent for deeper
      Windows/Linux CIS & STIG on-box checks; keep network & hypervisor API collectors (UniFi,
      SonicWall/FortiGate, Hyper-V/vSphere) in the collector role / PowerShell modules._
- [ ] Complete security review and code-signing audit before widening automated remediation scope.

## Phase 11 — Production readiness

- [x] Security review of the whole portal, with attention to RMM script dispatch, credential
      storage, tenant isolation, and evidence containing client data. _Completed 2026-12-10: hardened RMM dispatch param safety (prototype-pollution & 16 KB cap) and tenant-to-connection assignment enforcement, added 6-year Evidence Locker retention policy, and locked invariants in `portal/bff/src/security-audit.test.ts` (independent external review still recommended before broad client rollout)._
- [x] Hosting and deployment model, backup and restore of the portal's own data. _Implemented 2026-12-10: WAL-safe SQLite (`VACUUM INTO`) + Evidence Locker blob self-backup & verified atomic restore (`portal/bff/src/backup/portal-snapshot.ts`, global-admin `/v1/admin/portal-snapshots` routes, and offline DR CLI `portal/scripts/portal-backup.mjs`)._
- [x] Decide whether the portal remains in this public repository. _Decided 2026-12-11: split `portal/` into a private repository before production MSP use, keeping the core PowerShell `M365-Assess` assessment module public (MIT open source)._
- [x] Operator documentation and client onboarding runbook. _Published 2026-12-10 at `docs/portal/PRODUCTION-READINESS-RUNBOOK.md` (hosting, TLS/reverse-proxy hardening, DR procedures, security audit matrix, and M365 Business Premium client onboarding walkthrough)._
- [ ] Full dry run with one real client: enrol, assess, collect evidence, remediate, produce
      the assessor package.

**Exit:** the finish line above, demonstrated on one client end to end.

---

## Dependency summary

```
Phase 0 ─► Phase 1 ─► Phase 2 ───────────────────────────────┐
              │                                              │
Phase 3 (design, overlaps 1-2) ─► Phase 4 ─┬─► Phase 5 ──────┤
                                           ├─► Phase 6 ──┐   │
                                           └─► Phase 7 ──┼─► Phase 8
                                                         │      │
              T-0875 (Phase 1) + Phases 4, 5 ─► Phase 9  │      │
                                                         ▼      ▼
                                               Phase 10 ─► Phase 11
```

## Decisions already made

| Date | Decision |
|---|---|
| 2026-11-16 | Frameworks: CMMC, NIST (800-171, 800-53, CSF), CIS, HIPAA, PCI DSS, STIG |
| 2026-11-16 | CIS SecureSuite is held; Build Kits are the Intune importer's first input |
| 2026-11-16 | RMM targets: NinjaOne (first) and ConnectWise Automate |
| 2026-11-16 | Automate supplies workstation and server data only; its network collector is not used |
| 2026-11-16 | Network sources: Auvik and the NinjaOne network collector, both supported |
| 2026-11-16 | Sources are assigned per client |
| 2026-11-16 | RMM script dispatch is wanted, after read-only sync |
| 2026-11-16 | The agent is last, and built only if coverage data shows a need _(superseded 2026-12-08)_ |
| 2026-12-08 | **Standard MSP multi-surface model:** add **Linux servers** and **Hypervisors (VMware vSphere/vSAN, Hyper-V)** alongside Windows workstations/servers, M365, network/wireless (SonicWall/SonicWall FIPS, FortiGate, UniFi, HP Aruba, Cisco, Dell), and documentation. Every client has at least one physical office. |
| 2026-12-08 | **Per-client Environment Profile:** each client configures its active surfaces and vendor stack; this auto-scopes irrelevant controls to `not-applicable` and selects vendor-tailored manual remediation playbooks. |
| 2026-12-08 | **Unified manual-first control model:** endpoint, Windows/Linux server, hypervisor, network, and wireless checks live in the same control catalog with `surface` + `collectionMode` (`automated` \| `manual`) so future Intune/RMM/Auvik/agent collectors flip the same control ID from `manual` to `automated` without losing customer history. |
| 2026-12-08 | **Anchor framework + Intune quick wins:** lead multi-surface manual + automated rollout with **CIS Controls v8 (IG1/IG2)** for standard MSP customers (with CMMC 2.0, HIPAA, DoD STIG layering on the same controls), and validate/enable the 15 existing Intune scripts alongside Intune-first workstation migration. |
| 2026-12-08 | **First-party agent promoted:** elevate EPIC-048 (cross-platform Windows & Linux collector/remote-access agent) to a co-equal track alongside Phase 7 RMM integrations due to RMM vendor support issues and critical Linux server coverage. |
| 2026-12-10 | **Remote control is integrated, not built:** embed MeshCentral behind portal sign-in; stand up RustDesk as a separate, loosely integrated product if more is needed. Remote control stays out of the read-only posture agent (ADR 0021). |
| 2026-12-11 | **EPIC-042–048 formally Approved (Phase 3 closed):** compliance model locked in across all 7 specs. |
| 2026-12-11 | **CMMC 800-171A objective-level tracking:** build full 320-objective NIST SP 800-171A tracking on top of the 110 CMMC practices for C3PAO L2 readiness. |
| 2026-12-11 | **Distinct `inherited` control state:** add first-class `inherited` control decision/status with provider / Customer Responsibility Matrix (CRM) reference, counted as satisfied in readiness rollups. |
| 2026-12-11 | **Dual-source endpoint evidence:** Intune policy + device compliance readback suffices for standard MSP workstations; regulated/CMMC clients require on-device agent/RMM corroboration (strictest-fails). |
| 2026-12-11 | **Operator-recorded policy approval:** operator logs client approver name/date and attaches signed approval PDF/email into Evidence Locker (no external client sign-in portal for v1). |
| 2026-12-11 | **Hybrid agent & collector split:** expand the read-only Go posture agent for deeper Windows/Linux CIS & STIG on-box checks; keep network & hypervisor API collectors (UniFi, SonicWall/FortiGate, Hyper-V/vSphere) in the collector role / PowerShell modules. |
| 2026-12-11 | **MeshCentral operational defaults (ADR-0021 follow-up):** self-host MeshCentral alongside the portal; support attended + per-client opt-in unattended sessions (audited); archive session recordings to Evidence Locker; deploy MeshAgent via Intune/RMM. |
| 2026-12-11 | **Private `portal/` repository split:** split `portal/` into a private repository before production MSP use while keeping the core PowerShell `M365-Assess` assessment module public. |
