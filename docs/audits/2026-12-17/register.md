| ID | Severity | Area | Finding |
| --- | --- | --- | --- |
| MOCK-01 | Critical | Mock data | Tenant dashboard "Authentication Methods" widget is made up from finding counts |
| MOCK-02 | Critical | Mock data | "% admin MFA" is made up; the MFA card falls back to invented numbers |
| PLAN-C-01 | Critical | Plan Ph 7–11 | Any RMM-write operator can exfiltrate any secret in the portal keystore, across tenants |
| UI-CMP-01 | Critical | Compliance UI | Selecting a Client hides all existing compliance data recorded per tenant |
| UI-COL-01 | Critical | Collaboration UI | Purview writes (DLP, labels, label publish, SITs, retention, compliance-template deploy) never reach the tenant, but the UI reports success |
| FW-01 | High | Frameworks | No authoritative control catalogs. Unmapped controls are invisible |
| FW-02 | High | Frameworks | Coverage % overstated or meaningless |
| FW-03 | High | Frameworks | Wrong control titles in the portal catalog |
| FW-04 | High | Frameworks | 800-53 duplicate IDs (zero-padded vs not) |
| FW-05 | High | Frameworks | Five mapped frameworks are never surfaced |
| FW-06 | High | Frameworks | Stale or unspecified versions |
| MOCK-03 | High | Mock data | "Secure Score" card shows the assessment pass rate, not Microsoft Secure Score |
| MOCK-04 | High | Mock data | Group usage "Membership Growth" history is synthetic |
| MOCK-05 | High | Mock data | Fictitious break-glass account pre-filled in Conditional Access flows |
| MOCK-06 | High | Mock data | Demo mode passes unmatched GETs to the real BFF, mixing real data into the demo |
| PLAN-A-01 | High | Plan & tracking | The plan says EPIC-042 to EPIC-048 were "formally Approved", but every SPEC and epic ticket still says Drafted |
| PLAN-A-02 | High | Plan & tracking | Phases 4–11 were delivered with no tickets, so none of that work is tracked as `fixed-unverified` |
| PLAN-A-03 | High | Plan & tracking | Phase 2's "29 fixed-unverified" is stale: there are 99, and the list includes a closed ticket |
| PLAN-B-01 | High | Plan Ph 4–6 | Remediation before/after evidence capture never fires in production |
| PLAN-B-02 | High | Plan Ph 4–6 | Evidence freshness is per artifact, so every tenant goes permanently "stale" |
| PLAN-B-06 | High | Plan Ph 4–6 | Live baseline deploy/rollback can strip or delete a client's pre-existing Intune policy |
| PLAN-C-02 | High | Plan Ph 7–11 | The "separate" RMM script-dispatch permission is held by every editor, and the tenant binding fails open |
| PLAN-C-03 | High | Plan Ph 7–11 | Remote-control tenant isolation and attended consent are advisory, not enforced |
| PLAN-C-04 | High | Plan Ph 7–11 | The Clients feature breaks tenant-scoped operators on every compliance page |
| PLAN-C-05 | High | Plan Ph 7–11 | RMM and Auvik onboarding cannot be completed from the UI, so "live HTTP client" is overstated |
| PLAN-C-06 | High | Plan Ph 7–11 | Clients migration 0153 strands compliance data recorded before it under the M365 tenant ID |
| PLAN-C-09 | High | Plan Ph 7–11 | Agent release signing does nothing in shipped builds, and the BFF does not verify signatures |
| PLAN-C-11 | High | Plan Ph 7–11 | Agent check-ins can pin control results and hijack device records |
| QA-05 | High | Build & CI | Next.js 16.3.6 in the portal has 16 open advisories, including unauthenticated RCE; the fix is a lockfile-only bump |
| RUN-01 | High | Runtime sweep | Dashboard widgets show made-up numbers derived from check counts |
| RUN-03 | High | Runtime sweep | Worker reads fail when two calls for one tenant run at once; the host's sign-in state decides the result |
| RUN-04 | High | Runtime sweep | Worker scripts fail on bad cmdlet parameters or bad Graph queries |
| RUN-07 | High | Runtime sweep | CA report-only read hangs and blocks the tenant's worker pool |
| UI-CMP-02 | High | Compliance UI | Auto-captured run evidence does not appear in a client-scoped Evidence Locker |
| UI-CMP-03 | High | Compliance UI | Remediation and re-assess from client-scoped worksheets send the client ID as `tenantId` |
| UI-CMP-04 | High | Compliance UI | Links pass client IDs to tenant-only pages |
| UI-CMP-05 | High | Compliance UI | RBAC tenant-scope checks do not understand client IDs |
| UI-CMP-06 | High | Compliance UI | Remediation History never loads |
| UI-CMP-07 | High | Compliance UI | Test Packs do not work end to end |
| UI-CMP-08 | High | Compliance UI | Custom tests can be authored but never run, and write failures look like successes |
| UI-CMP-09 | High | Compliance UI | Framework readiness covers only controls that have a mapping, and the page does not say so |
| UI-CMP-10 | High | Compliance UI | The CMMC framework worksheet catalog is malformed and disagrees with `/ssp` |
| UI-CMP-11 | High | Compliance UI | The same framework is attested in two disconnected places |
| UI-COL-02 | High | Collaboration UI | The Email retention page (MRM tags) does not work and mixes Purview policies with MRM |
| UI-COL-03 | High | Collaboration UI | Mailbox write actions are hard-coded presets with no input, and are one-way only |
| UI-COL-04 | High | Collaboration UI | No "Create shared mailbox", even though the BFF supports it |
| UI-COL-10 | High | Collaboration UI | Resources page: Create, Edit, View and room-list membership do not work |
| UI-COL-13 | High | Collaboration UI | Transport rules list always fails (T-0965 still open for rules) |
| UI-COL-14 | High | Collaboration UI | Site permissions, site external users, the tenant permissions report and the external-users report show nothing (extends T-0971) |
| UI-COL-15 | High | Collaboration UI | SharePoint sites and OneDrive lists stop at 100 rows with no paging or notice |
| UI-COL-19 | High | Collaboration UI | Teams: no member management; Clone, Archive and Delete row actions misroute; templates never offered |
| UI-COL-28 | High | Collaboration UI | Copilot Settings and Shadow AI pages always 404 |
| UI-COL-29 | High | Collaboration UI | App approval is a stub: the list is always empty and decisions always fail |
| UI-COL-31 | High | Collaboration UI | The "IP Database" tool is a hard-coded list of about 30 networks presented as a GeoIP database |
| UI-ID-01 | High | Identity & admin UI | User detail page cannot load users by id |
| UI-ID-02 | High | Identity & admin UI | The one-time password for a new user is discarded |
| UI-ID-04 | High | Identity & admin UI | "Bulk patch" from Users is a dead end |
| UI-ID-05 | High | Identity & admin UI | Licence, MFA-reset and edit actions are disabled although their backends exist |
| UI-ID-07 | High | Identity & admin UI | Tenant detail "Groups" tab calls the Entra groups endpoint |
| UI-ID-08 | High | Identity & admin UI | Offboarding "Mailbox access" grants nothing and has no delegate picker |
| UI-ID-10 | High | Identity & admin UI | Group edit, delete and convert use Graph for mail-enabled groups; convert offers conversions Graph does not allow |
| UI-ID-12 | High | Identity & admin UI | Roles: dead buttons, and every keystroke starts a PowerShell worker |
| UI-ID-20 | High | Identity & admin UI | The CA policy editor covers only part of the schema; editing may wipe conditions |
| UI-ID-30 | High | Identity & admin UI | Demo mode passes unmocked GETs through to the real BFF while the banner says "Simulated tenant data" |
| UI-OPS-01 | High | Endpoint & ops UI | The Integrations page calls BFF routes that are not mounted, so the whole page fails |
| UI-OPS-01b | High | Endpoint & ops UI | Scheduler has no create or edit UI; "Add task" goes to a 404 and "Edit" opens a read-only view |
| UI-OPS-02 | High | Endpoint & ops UI | NinjaOne, ConnectWise Automate and Auvik credentials cannot be entered anywhere |
| UI-OPS-04 | High | Endpoint & ops UI | Device "Fresh start" always fails validation |
| UI-OPS-09 | High | Endpoint & ops UI | Defender Vulnerabilities and MDE Onboarding pages cannot work: the workers call Graph segments that do not exist |
| UI-OPS-11 | High | Endpoint & ops UI | Standards: Create, Edit and Clone-and-edit go to routes that do not exist |
| UI-OPS-12 | High | Endpoint & ops UI | "Run now" on Standards and "Run standard now" on Drift are dead in production; Standards "Set schedule" writes a fake schedule ID |
| FW-07 | Medium | Frameworks | Metadata count and label errors |
| FW-08 | Medium | Frameworks | Malformed or invalid control IDs |
| FW-09 | Medium | Frameworks | ISO clause and Annex A namespaces collide; 27001 and 27002 mapped near-identically |
| FW-10 | Medium | Frameworks | Over-mapping makes some frameworks meaningless |
| FW-11 | Medium | Frameworks | Framework-specific attributes missing or derived wrongly |
| FW-12 | Medium | Frameworks | Portal ignores the `groups`/`sections` maps in framework JSON |
| FW-13 | Medium | Frameworks | CIS v8 safeguard map incomplete |
| FW-14 | Medium | Frameworks | Policy-template mappings invisible when no check maps the control |
| FW-15 | Medium | Frameworks | Framework files are owned upstream; local fixes get overwritten |
| FW-16 | Medium | Frameworks | Copyrighted or licensed text in a public MIT PSGallery module, with no attribution |
| MOCK-07 | Medium | Mock data | Demo-mode persistence and reach |
| MOCK-08 | Medium | Mock data | "Alerts Overview" counts findings, not alerts |
| MOCK-09 | Medium | Mock data | EXO-SHAREDMBX-001 passes on lookup failure |
| MOCK-10 | Medium | Mock data | RMM facts made up from missing fields |
| MOCK-11 | Medium | Mock data | Stub surfaces visible in normal mode |
| MOCK-12 | Medium | Mock data | Hard-coded framework ID lists drift from the real catalog |
| PLAN-A-04 | Medium | Plan & tracking | Phase 3 checks off "validate and enable the 15 Intune scripts", but Phase 4A leaves the same item open and none of the 15 is approved |
| PLAN-A-05 | Medium | Plan & tracking | Remediation rollback does not exist in code, but the plan treats it as only "done by hand" |
| PLAN-A-06 | Medium | Plan & tracking | Priority-track T-0976 figures are stale |
| PLAN-A-07 | Medium | Plan & tracking | Phase 3 decision text understates what shipped and is stale |
| PLAN-A-08 | Medium | Plan & tracking | Phase 1 loose-end annotations are stale, and three links are broken |
| PLAN-A-09 | Medium | Plan & tracking | Three epics are `closed` with unclosed children, breaking the Phase 0 rule; EPIC-038 could be closed |
| PLAN-A-10 | Medium | Plan & tracking | Open live-sweep bugs undercut features the plan counts as delivered |
| PLAN-A-11 | Medium | Plan & tracking | Some open tickets are superseded by later work and need re-scoping |
| PLAN-A-12 | Medium | Plan & tracking | TICKETS.md counts are correct, but the Closed table is missing 27 rows and the file has not changed since 2026-12-02 |
| PLAN-A-13 | Medium | Plan & tracking | CLAUDE.md points to rule files that do not exist |
| PLAN-A-14 | Medium | Plan & tracking | CLAUDE.md registry and structure facts contradict each other and the repo |
| PLAN-A-15 | Medium | Plan & tracking | HANDOFF.md is stale |
| PLAN-B-03 | Medium | Plan Ph 4–6 | CISA SCuBA "Shall/Should" adapter always renders "Should" |
| PLAN-B-04 | Medium | Plan Ph 4–6 | STIG "CAT I–III" is a severity heuristic and STIG coverage is 20 of 148 IDs |
| PLAN-B-05 | Medium | Plan Ph 4–6 | Manual attestations can be permanent and can mask later automated failures |
| PLAN-B-07 | Medium | Plan Ph 4–6 | Worksheets omit controls with no mapped check; no "no source" count exists |
| PLAN-B-08 | Medium | Plan Ph 4–6 | CIS v8 IG1 filter includes IG2-only safeguards |
| PLAN-B-09 | Medium | Plan Ph 4–6 | Registry (M365/Intune) checks are never auto-scoped by the Environment Profile |
| PLAN-B-10 | Medium | Plan Ph 4–6 | Evidence retention is display-only; no enforcement or purge |
| PLAN-B-11 | Medium | Plan Ph 4–6 | Run evidence defeats content-address dedup, and the library is unpaginated |
| PLAN-B-12 | Medium | Plan Ph 4–6 | Manual upload can forge automated provenance; links are not validated |
| PLAN-B-13 | Medium | Plan Ph 4–6 | Deleting a global baseline package cascades away every tenant's deployment and drift history |
| PLAN-B-16 | Medium | Plan Ph 4–6 | Group-scoped baseline exceptions apply tenant-wide |
| PLAN-B-17 | Medium | Plan Ph 4–6 | Baseline evidence is unlinked or mislinked, so it is missing from auditor exports |
| PLAN-B-18 | Medium | Plan Ph 4–6 | Client-scope (PR #115) mismatch for the Evidence Locker |
| PLAN-C-07 | Medium | Plan Ph 7–11 | The 1 MB JSON body cap makes advertised upload limits unreachable |
| PLAN-C-08 | Medium | Plan Ph 7–11 | Policy-to-control mapping misses 42% of its targets |
| PLAN-C-10 | Medium | Plan Ph 7–11 | #117 MeshAgent/RustDesk ID discovery is half-built |
| PLAN-C-12 | Medium | Plan Ph 7–11 | Runbook and MASTER_PLAN contain inaccurate security assertions |
| PLAN-C-13 | Medium | Plan Ph 7–11 | RMM connections and evidence are not tenant-scoped |
| PLAN-C-14 | Medium | Plan Ph 7–11 | SSP and POA&M ignore non-M365 telemetry |
| QA-01 | Medium | Build & CI | CI cancels push runs on main, so many merge commits never get a full CI result |
| QA-02 | Medium | Build & CI | portal/workers PowerShell is not linted in CI and has 47 analyzer findings, 2 of them Error severity |
| QA-03 | Medium | Build & CI | the 65% coverage gate leaves out the largest and riskiest PowerShell, and portal TypeScript has no coverage at all |
| QA-04 | Medium | Build & CI | the XLSX matrix export and the main orchestrator have very low line coverage |
| RUN-02 | Medium | Runtime sweep | Message Encryption shows a stale 404 after a successful load |
| RUN-05 | Medium | Runtime sweep | The web calls BFF routes that are not registered |
| RUN-08 | Medium | Runtime sweep | The Tenants list shows wrong credential and last-run state |
| RUN-09 | Medium | Runtime sweep | Branding live preview always fails; colour inputs render as thin bars |
| RUN-11 | Medium | Runtime sweep | Framework scores disagree between pages |
| RUN-12 | Medium | Runtime sweep | Layout and selection issues on the dashboards |
| RUN-14 | Medium | Runtime sweep | User detail cannot open users from the Users list |
| UI-CMP-12 | Medium | Compliance UI | The same finding gets different statuses on different pages |
| UI-CMP-13 | Medium | Compliance UI | Framework-specific adapters are missing or wrong |
| UI-CMP-14 | Medium | Compliance UI | The enrolment target profile is saved but does not affect scoring |
| UI-CMP-15 | Medium | Compliance UI | The fleet matrix ignores per-framework client scope and has no trend or export |
| UI-CMP-16 | Medium | Compliance UI | POA&M proposals differ from what the worksheet shows |
| UI-CMP-17 | Medium | Compliance UI | SSP uses a different scope key from the Client Hub |
| UI-CMP-18 | Medium | Compliance UI | Editing a published policy silently un-publishes it |
| UI-CMP-19 | Medium | Compliance UI | POA&M console is incomplete |
| UI-CMP-20 | Medium | Compliance UI | Runs list is truncated, unscoped, and Compare loses context |
| UI-CMP-21 | Medium | Compliance UI | New Run ignores current context |
| UI-CMP-22 | Medium | Compliance UI | Exports are uneven, and the "assessor package" holds evidence only |
| UI-CMP-23 | Medium | Compliance UI | Compliance write actions have no UI permission gating |
| UI-CMP-24 | Medium | Compliance UI | Destructive actions without confirmation |
| UI-COL-05 | Medium | Collaboration UI | Mailbox detail quota dialog applies a value that was never previewed |
| UI-COL-06 | Medium | Collaboration UI | The "Forwarding" row action and the "Rules & forwarding" page cannot see or edit mailbox-level SMTP forwarding |
| UI-COL-08 | Medium | Collaboration UI | Several per-mailbox pages need a mailbox ID in the URL and have no picker |
| UI-COL-09 | Medium | Collaboration UI | Rules page: a failed read looks like "No inbox rules", and the rule editor is very limited |
| UI-COL-11 | Medium | Collaboration UI | Contacts: no "New contact", even though the BFF supports POST |
| UI-COL-12 | Medium | Collaboration UI | "Clone to template" on contacts drops its source |
| UI-COL-16 | Medium | Collaboration UI | Site edit: lock state and sharing apply with no confirmation, and the worker's Graph calls are doubtful |
| UI-COL-17 | Medium | Collaboration UI | The "SharePoint Recycle Bin" and site delete only handle group-connected sites |
| UI-COL-18 | Medium | Collaboration UI | Orphaned pages: no nav entry or inbound link |
| UI-COL-21 | Medium | Collaboration UI | Searching fires a worker per keystroke (see section 0) |
| UI-COL-22 | Medium | Collaboration UI | RBAC gating is cosmetic (see section 0) |
| UI-COL-26 | Medium | Collaboration UI | Template deploy dialogs: tenant targets are free text, Deploy can skip preview, and there is no import |
| UI-COL-27 | Medium | Collaboration UI | Compliance lists drop `nextCursor`, so only the first 100 show |
| UI-ID-03 | Medium | Identity & admin UI | Users, MFA, offboarding and reports read only the first 100 rows; every read enumerates the whole directory |
| UI-ID-06 | Medium | Identity & admin UI | User detail tabs are mostly placeholder prose |
| UI-ID-07b | Medium | Identity & admin UI | Tenant-groups "Preview" calls a non-existent path and invents success |
| UI-ID-07c | Medium | Identity & admin UI | Tenant-groups Edit and Edit Membership have no handler |
| UI-ID-09 | Medium | Identity & admin UI | Offboarding misses most SPEC options and ignores the `?userId=` preselect |
| UI-ID-11 | Medium | Identity & admin UI | Group row actions ignore group type; the list renders every group at once |
| UI-ID-13 | Medium | Identity & admin UI | MFA "Send push" calls a Graph endpoint that probably does not exist |
| UI-ID-14 | Medium | Identity & admin UI | PIM settings templates cannot be applied, created or edited |
| UI-ID-15 | Medium | Identity & admin UI | PIM requests can be submitted but never listed or approved |
| UI-ID-16 | Medium | Identity & admin UI | GDAP page misreports its state and invents status values |
| UI-ID-17 | Medium | Identity & admin UI | Buttons that are no-ops or only show a toast |
| UI-ID-18 | Medium | Identity & admin UI | Custom dashboard widgets show no data |
| UI-ID-19 | Medium | Identity & admin UI | Pages with no nav entry and no inbound link |
| UI-ID-22 | Medium | Identity & admin UI | Write controls are almost never gated with PermissionGate |
| UI-ID-23 | Medium | Identity & admin UI | Write failures are silent |
| UI-ID-24 | Medium | Identity & admin UI | Destructive or disruptive actions without confirmation |
| UI-ID-26 | Medium | Identity & admin UI | Bulk disable is sequential, ignores per-user failure and stops at the first error |
| UI-ID-29 | Medium | Identity & admin UI | Tenant lists are capped at 200 |
| UI-ID-32 | Medium | Identity & admin UI | Settings page loads forever on error |
| UI-ID-39 | Medium | Identity & admin UI | The feature-flags page says flags gate the nav; they do not |
| UI-ID-41 | Medium | Identity & admin UI | Most preferences are saved but used nowhere |
| UI-OPS-03 | Medium | Endpoint & ops UI | MeshCentral/RustDesk global configuration has no UI |
| UI-OPS-05 | Medium | Endpoint & ops UI | "Collect diagnostics" button does nothing |
| UI-OPS-06 | Medium | Endpoint & ops UI | Device actions report success even when Graph failed, and the two-person approval path is unreachable |
| UI-OPS-07 | Medium | Endpoint & ops UI | Device list refetches every Graph page on each search keystroke |
| UI-OPS-08 | Medium | Endpoint & ops UI | Device detail page has no actions; key reveals have weak empty and error states |
| UI-OPS-13 | Medium | Endpoint & ops UI | Lists silently cap at 100 rows |
| UI-OPS-14 | Medium | Endpoint & ops UI | Destructive actions without confirmation |
| UI-OPS-15 | Medium | Endpoint & ops UI | Toast-only buttons |
| UI-OPS-16 | Medium | Endpoint & ops UI | Intune policies are Windows-only and App protection is a 501 page in the nav |
| UI-OPS-18 | Medium | Endpoint & ops UI | Autopilot device management is read and import only |
| UI-OPS-19 | Medium | Endpoint & ops UI | Script Delete always fails with 501 |
| UI-OPS-20 | Medium | Endpoint & ops UI | Reports: "Schedule" links to a non-existent route; "Generate" has no tenant picker and no feedback |
| UI-OPS-21 | Medium | Endpoint & ops UI | No client-side RBAC on high-privilege writes |
| UI-OPS-22 | Medium | Endpoint & ops UI | Raw-ID inputs where pickers are expected |
| FW-17 | Low | Frameworks | HIPAA scope inflated; 164.314 unmapped |
| FW-18 | Low | Frameworks | CMMC L3 and edge L2 gaps |
| FW-19 | Low | Frameworks | CSF Govern and Recover communication essentially absent |
| FW-20 | Low | Frameworks | SCuBA coverage limited to 3 of 7 baselines |
| FW-21 | Low | Frameworks | `controls/README.md` and `CLAUDE.md` drift |
| MOCK-13 | Low | Mock data | Dashboard API returns made-up identity and device data |
| MOCK-14 | Low | Mock data | Auvik config-backup fact is always Pass |
| MOCK-15 | Low | Mock data | MeshAgent deploy scripts served with placeholders |
| MOCK-16 | Low | Mock data | Notification test-send uses a placeholder target |
| PLAN-A-16 | Low | Plan & tracking | Retention-hold fields are not shown in the UI |
| PLAN-A-17 | Low | Plan & tracking | Stale ticket-numbering note |
| PLAN-A-18 | Low | Plan & tracking | "Claude" appears in commit subjects, against a CLAUDE.md rule |
| PLAN-A-19 | Low | Plan & tracking | The Phase 1 exit claim was already known to be false |
| PLAN-B-14 | Low | Plan Ph 4–6 | `NET-FIPS-001` scoping hides FIPS gaps and makes its FortiGate playbook unreachable |
| PLAN-B-15 | Low | Plan Ph 4–6 | Environment Profile fields that are not used for scoping |
| PLAN-B-19 | Low | Plan Ph 4–6 | Phase 6 drift alerting and scheduled readback are absent |
| PLAN-B-20 | Low | Plan Ph 4–6 | Spec/epic hygiene and test depth |
| PLAN-B-21 | Low | Plan Ph 4–6 | Minor accuracy issues |
| PLAN-C-15 | Low | Plan Ph 7–11 | Exposure probe can be pointed at internal addresses |
| PLAN-C-16 | Low | Plan Ph 7–11 | Documentation and tracking drift |
| QA-06 | Low | Build & CI | web tests pass only with a CLI flag; running vitest directly gives 282 false failures |
| QA-07 | Low | Build & CI | the weekly scheduled CI run runs no tests, and the inline CheckID sync check always warns |
| QA-08 | Low | Build & CI | react/react-dom are declared as web devDependencies |
| QA-09 | Low | Build & CI | some portal areas have no tests |
| RUN-06 | Low | Runtime sweep | 501 "not yet supported" reads shown as red errors on navigable pages |
| RUN-10 | Low | Runtime sweep | Duplicate React keys on Defender Status |
| RUN-13 | Low | Runtime sweep | Another product's name appears in UI breadcrumbs |
| UI-CMP-25 | Low | Compliance UI | Secure Score "Fix" link drops tenant and check; trend unused |
| UI-CMP-26 | Low | Compliance UI | Evidence is not connected to decisions |
| UI-CMP-27 | Low | Compliance UI | Large lists and request-time cost |
| UI-CMP-28 | Low | Compliance UI | Catalog repositories cannot be browsed |
| UI-CMP-29 | Low | Compliance UI | Download links have no error handling |
| UI-CMP-30 | Low | Compliance UI | Demo mode has no compliance fixtures |
| UI-CMP-31 | Low | Compliance UI | Hub cards miss EPIC-042 §3.1 fields |
| UI-COL-07 | Low | Collaboration UI | The mailbox detail page has fewer actions than the drawer and the SPEC |
| UI-COL-20 | Low | Collaboration UI | Duplicate and inconsistent mailbox-restore flows |
| UI-COL-23 | Low | Collaboration UI | Mailbox reports: the mail-flow tab is permanently "Not available" |
| UI-COL-24 | Low | Collaboration UI | Quarantine "Download" saves the preview as .txt, not the original message |
| UI-COL-25 | Low | Collaboration UI | The spamfilter policy editor is a raw key/value "settings builder" |
| UI-COL-30 | Low | Collaboration UI | Mailboxes list: no bulk select, export or sort; the row action bar is overloaded |
| UI-COL-32 | Low | Collaboration UI | Tenant lookup invents details for an unknown tenant GUID |
| UI-COL-33 | Low | Collaboration UI | Accessibility (see section 0) |
| UI-ID-21 | Low | Identity & admin UI | Tabs lack ARIA semantics; dialogs lack focus management |
| UI-ID-25 | Low | Identity & admin UI | CA list actions use `alert()` for errors and give no success feedback |
| UI-ID-27 | Low | Identity & admin UI | Tenant context is handled inconsistently across sibling pages |
| UI-ID-28 | Low | Identity & admin UI | Group pages scan the full list to find one group |
| UI-ID-31 | Low | Identity & admin UI | Dashboard demo handling is duplicated |
| UI-ID-33 | Low | Identity & admin UI | Users table: no sort, export, column choice or saved views |
| UI-ID-34 | Low | Identity & admin UI | The BEC remediate action has no confirmation |
| UI-ID-35 | Low | Identity & admin UI | Group usage report is read-only with no follow-up actions |
| UI-ID-36 | Low | Identity & admin UI | Auth methods editor never shows the current policy |
| UI-ID-37 | Low | Identity & admin UI | The "Resolve" step in add-tenant only knows registered tenants |
| UI-ID-38 | Low | Identity & admin UI | Settings hand-off tabs have no links |
| UI-ID-40 | Low | Identity & admin UI | Notifications offers channels that cannot deliver |
| UI-ID-42 | Low | Identity & admin UI | Variables cannot be edited and the page shows only globals |
| UI-ID-43 | Low | Identity & admin UI | API docs has no search |
| UI-ID-44 | Low | Identity & admin UI | Domains "Check DNS" result is discarded |
| UI-ID-45 | Low | Identity & admin UI | Nav grouping is confusing in places |
| UI-ID-46 | Low | Identity & admin UI | Top bar: two tenant selectors and an unexplained "All tenants" mode |
| UI-ID-47 | Low | Identity & admin UI | Job tray shows only the run queue; cancel failures are swallowed |
| UI-OPS-10 | Low | Endpoint & ops UI | Orphaned pages are only reachable by typing the URL |
| UI-OPS-17 | Low | Endpoint & ops UI | App upload shows four disabled app types (Office, Edge, MSP, Choco) |
| UI-OPS-23 | Low | Endpoint & ops UI | Settings that are stored but probably never take effect, and paste-JSON workflows |
| UI-OPS-24 | Low | Endpoint & ops UI | Defender XDR "not provisioned" 403 shown as a raw error |
| UI-OPS-26 | Low | Endpoint & ops UI | Duplicate diagnostics pages and CIPP branding |
| UI-OPS-27 | Low | Endpoint & ops UI | Accessibility |
| QA-10 | Info | Build & CI | Go agent not verified locally; PR iterations often fail gofmt or tests first |
| QA-11 | Info | Build & CI | outdated dependencies |
| QA-12 | Info | Build & CI | test-output noise |
| RUN-15 | Info | Runtime sweep | Failures that come from test-tenant conditions, not portal bugs |
| RUN-16 | Info | Runtime sweep | Dev-only noise to keep in mind when reading this report |
| UI-OPS-25 | Info | Endpoint & ops UI | Backup covers portal configuration only |
