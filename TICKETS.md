# M365-Assess — ticket register

_Maintained by hand (last regenerated 2026-11-22; T-0909 to T-0913 added 2026-11-17;
T-0914 to T-0916 added 2026-11-18; T-0917 to T-0939 added 2026-11-19; T-0940 and
T-0941 added 2026-11-20; T-0943 and T-0944 added 2026-11-23; T-0945 to T-0958 added 2026-11-24;
T-0899/T-0906/T-0907/T-0908/T-0913 verified and closed
2026-11-22; T-0958 verified and closed 2026-11-24; T-0943 fixed 2026-11-27; T-0954 fixed 2026-11-28; T-0956 fixed 2026-11-28; T-0947 fixed 2026-11-28; T-0948 fixed 2026-11-28; T-0949 fixed 2026-11-28; T-0943, T-0947, T-0950, T-0951, T-0954, T-0956 verified and closed 2026-11-28; T-0959 added 2026-11-28; T-0948 verified and closed 2026-11-28; T-0960 to T-0970 added 2026-11-28 from the live API sweep; T-0961 and T-0962 fixed 2026-11-28; T-0963 fixed 2026-11-28; T-0971 and T-0972 added 2026-11-28; T-0973 to T-0975 added 2026-11-28 from the first live remediation; T-0974 and T-0975 fixed 2026-11-28; T-0976 added 2026-11-28; T-0977 and T-0978 added and fixed 2026-11-28; T-0979 and T-0980 added and fixed 2026-11-29; T-0981 added 2026-11-29; T-0982 added and fixed 2026-11-29, T-0981 fixed with it; T-0983 added and fixed 2026-11-29; T-0984 to T-0987 added and fixed 2026-11-29; T-0988 and T-0989 added and fixed 2026-11-29; T-0990 and T-0991 added and fixed 2026-11-29; T-0992 added and fixed 2026-11-30; T-0993 added 2026-11-30; T-0994 added and fixed 2026-11-30; T-0995 added 2026-12-02; T-0996 to T-1021 added 2026-12-17 from the full audit in docs/audits/2026-12-17/). When a ticket's `status` changes, update its row and the counts below in
the same commit. The ticket file is the source of truth._

**190 open · 470 closed**

| Status | Count |
|---|---|
| epic | 43 |
| fixed-unverified | 99 |
| open | 42 |
| not-dispatchable | 1 |
| closed | 5 |

## Open

| Ticket | Sev | Status | Scope | Title |
|---|---|---|---|---|
| [EPIC-001](ISSUES/epics/EPIC-001.md) | critical | epic | 0 | Platform Foundation |
| [EPIC-002](ISSUES/epics/EPIC-002.md) | critical | epic | 0 | Tenants & Onboarding |
| [EPIC-006](ISSUES/epics/EPIC-006.md) | critical | closed | 0 | Remediation Engine |
| [EPIC-008](ISSUES/epics/EPIC-008.md) | critical | epic | 0 | Standards Templates |
| [EPIC-038](ISSUES/epics/EPIC-038.md) | critical | epic | 0 | RBAC & API Clients |
| [EPIC-042](ISSUES/epics/EPIC-042.md) | critical | epic | 0 | Compliance Frameworks Console |
| [T-0926](ISSUES/T-0926.md) | critical | fixed-unverified | 3 | Exchange Online and Purview connections pass the tenant GUID as `-Organization`, so 10 collectors never run |
| [T-0996](ISSUES/T-0996.md) | critical | open | 8 | Close the cross-tenant secret exfiltration path and harden RMM, remote-control and agent trust boundaries |
| [T-0998](ISSUES/T-0998.md) | critical | open | 14 | Repair client scoping: re-key pre-0153 compliance data and resolve client vs tenant IDs everywhere |
| [T-0999](ISSUES/T-0999.md) | critical | open | 6 | Make Purview writes real: route DLP, label, SIT, retention and template deploys to write workers |
| [T-1001](ISSUES/T-1001.md) | critical | open | 7 | Remove invented data: dashboard MFA/auth-method/Secure Score/alerts figures, group history, IP database, App Approval, CA placeholder |
| [EPIC-003](ISSUES/epics/EPIC-003.md) | high | epic | 0 | Assessment Runs & Queue |
| [EPIC-004](ISSUES/epics/EPIC-004.md) | high | epic | 0 | Dashboard & Widgets |
| [EPIC-005](ISSUES/epics/EPIC-005.md) | high | epic | 0 | Executive/PDF Reports & Report Builder |
| [EPIC-007](ISSUES/epics/EPIC-007.md) | high | epic | 0 | Scheduler & Custom Scripts |
| [EPIC-009](ISSUES/epics/EPIC-009.md) | high | epic | 0 | Drift Management |
| [EPIC-011](ISSUES/epics/EPIC-011.md) | high | epic | 0 | Users & Offboarding |
| [EPIC-012](ISSUES/epics/EPIC-012.md) | high | closed | 0 | MFA & Auth Methods |
| [EPIC-013](ISSUES/epics/EPIC-013.md) | high | closed | 0 | Roles, PIM & JIT |
| [EPIC-015](ISSUES/epics/EPIC-015.md) | high | epic | 0 | Conditional Access |
| [EPIC-016](ISSUES/epics/EPIC-016.md) | high | epic | 0 | Intune Policies |
| [EPIC-020](ISSUES/epics/EPIC-020.md) | high | epic | 0 | Mailboxes |
| [EPIC-022](ISSUES/epics/EPIC-022.md) | high | epic | 0 | Spam, Quarantine & Allow/Block |
| [EPIC-025](ISSUES/epics/EPIC-025.md) | high | epic | 0 | SharePoint & OneDrive |
| [EPIC-028](ISSUES/epics/EPIC-028.md) | high | epic | 0 | Incidents & Alerts Triage |
| [EPIC-029](ISSUES/epics/EPIC-029.md) | high | epic | 0 | Alerting & Notifications |
| [EPIC-030](ISSUES/epics/EPIC-030.md) | high | epic | 0 | Purview, DLP & Labels |
| [EPIC-043](ISSUES/epics/EPIC-043.md) | high | epic | 0 | Evidence Locker & Automated Collection |
| [EPIC-044](ISSUES/epics/EPIC-044.md) | high | epic | 0 | Workstation CIS Baselines via Intune |
| [EPIC-045](ISSUES/epics/EPIC-045.md) | high | epic | 0 | RMM Integrations (ConnectWise Automate, NinjaOne) |
| [EPIC-046](ISSUES/epics/EPIC-046.md) | high | epic | 0 | Policy Documentation, SSP & POA&M |
| [T-0852](ISSUES/T-0852.md) | high | fixed-unverified | 17 | Mount and deliver EPIC-022 Spam, Quarantine & Allow/Block routes and workers |
| [T-0858](ISSUES/T-0858.md) | high | fixed-unverified | 21 | Mount and deliver EPIC-028 Incidents & Alerts routes and bulk triage |
| [T-0859](ISSUES/T-0859.md) | high | fixed-unverified | 12 | Mount EPIC-029 alerting routes and persist alerting entities |
| [T-0876](ISSUES/T-0876.md) | high | fixed-unverified | 9 | Custom-script schedules and system timers enqueue job types with no runner |
| [T-0917](ISSUES/T-0917.md) | high | open | 18 | Onboarding grants read-only access, so every portal write fails |
| [T-0919](ISSUES/T-0919.md) | high | fixed-unverified | 4 | Each run appears twice in the Runs list, and only one copy has findings |
| [T-0927](ISSUES/T-0927.md) | high | fixed-unverified | 2 | Run options chosen in the portal never reach the assessment |
| [T-0928](ISSUES/T-0928.md) | high | fixed-unverified | 2 | Remediation jobs overwrite the assessment run's status and timestamps |
| [T-0929](ISSUES/T-0929.md) | high | fixed-unverified | 4 | A run with failed sections reports `succeeded`, and the portal never shows its issues |
| [T-0940](ISSUES/T-0940.md) | high | fixed-unverified | 23 | Remaining portal write routes still use the reader credential |
| [T-0944](ISSUES/T-0944.md) | high | fixed-unverified | 5 | A partial or failed run is rendered as 100% and "Completed" |
| [T-0945](ISSUES/T-0945.md) | high | fixed-unverified | 3 | Run detail and report builder show only the first 100 findings |
| [T-0955](ISSUES/T-0955.md) | high | fixed-unverified | 1 | App credential checks read only service principals and miss app registration secrets and certificates |
| [T-0961](ISSUES/T-0961.md) | high | fixed-unverified | 2 | A failed worker shows the operator only the error location, not the reason |
| [T-0962](ISSUES/T-0962.md) | high | fixed-unverified | 3 | The BFF build leaves out its JSON data files, so the baseline catalog and Secure Score return 500 |
| [T-0963](ISSUES/T-0963.md) | high | fixed-unverified | 1 | The SharePoint site list selects sharingCapability, which Graph rejects, so four pages fail |
| [T-0964](ISSUES/T-0964.md) | high | open | 3 | Purview workers fail to connect: the initial domain is not resolved, so five pages fail |
| [T-0965](ISSUES/T-0965.md) | high | open | 2 | Safe Links and transport rules always fail: the adapters omit schemaVersion the workers require |
| [T-0971](ISSUES/T-0971.md) | high | open | 2 | External users and the permissions report read app grants, not site access, and are denied |
| [T-0973](ISSUES/T-0973.md) | high | fixed-unverified | 13 | The portal's gated apply cannot change a tenant, and only six checks have a binding |
| [T-0974](ISSUES/T-0974.md) | high | fixed-unverified | 2 | Verify never re-collects the finding, then marks an applied action failed |
| [T-0975](ISSUES/T-0975.md) | high | fixed-unverified | 2 | The operator app lacks write permissions the CIS remediation scripts need |
| [T-0976](ISSUES/T-0976.md) | high | open | 8 | Validate the CIS remediation scripts on the test tenant |
| [T-0979](ISSUES/T-0979.md) | high | fixed-unverified | 4 | Half the Power BI checks read settings that do not exist, and three read the wrong one |
| [T-0982](ISSUES/T-0982.md) | high | fixed-unverified | 9 | Teams checks are all Skipped when the portal signs in with a certificate |
| [T-0983](ISSUES/T-0983.md) | high | fixed-unverified | 22 | A fix that needs a value from the tenant cannot be applied from the portal |
| [T-0984](ISSUES/T-0984.md) | high | fixed-unverified | 6 | Password protection checks read a Graph path that does not exist |
| [T-0986](ISSUES/T-0986.md) | high | fixed-unverified | 1 | User consent fails on a tenant that has it turned off |
| [T-0987](ISSUES/T-0987.md) | high | fixed-unverified | 15 | One file on the portal host decides which fixes run on every tenant |
| [T-0988](ISSUES/T-0988.md) | high | fixed-unverified | 15 | Eight SharePoint CIS controls cannot be assessed under certificate sign-in |
| [T-0989](ISSUES/T-0989.md) | high | fixed-unverified | 2 | A run without the Tenant section writes no findings export |
| [T-0990](ISSUES/T-0990.md) | high | fixed-unverified | 20 | There is nowhere to record a manual check or an accepted risk, and no CIS report |
| [T-0995](ISSUES/T-0995.md) | high | open | 9 | Support uploading screenshots and file attachments as control evidence |
| [T-0997](ISSUES/T-0997.md) | high | open | 3 | Patch Next.js to 16.5.3 and audit portal dependencies in CI |
| [T-1000](ISSUES/T-1000.md) | high | open | 5 | Make Intune baseline rollback safe: restore pre-existing policies and stop destructive cascades |
| [T-1002](ISSUES/T-1002.md) | high | open | 3 | Isolate demo mode: never pass unmocked reads to the real BFF |
| [T-1003](ISSUES/T-1003.md) | high | open | 6 | No false success: read write results, fail closed on missing data, fix remediation evidence capture |
| [T-1004](ISSUES/T-1004.md) | high | open | 3 | Licensed framework content clean-up and attributions |
| [T-1006](ISSUES/T-1006.md) | high | open | 5 | Integrations onboarding: mount the integrations routes and add credential, discovery, mapping and source-assignment UI |
| [T-1007](ISSUES/T-1007.md) | high | open | 10 | Operations flows and worker reliability: standards, scheduler, reports, run-now, device actions, worker hangs |
| [T-1008](ISSUES/T-1008.md) | high | open | 11 | Identity flows: user detail, one-time password, disabled actions, tenant groups, offboarding delegation, roles/PIM, full CA editor |
| [T-1009](ISSUES/T-1009.md) | high | open | 11 | Collaboration flows: MRM retention, mailbox edit and shared mailbox, resources, transport rules, site permissions, paging, Teams members, Copilot routes |
| [T-1010](ISSUES/T-1010.md) | high | open | 8 | Compliance console correctness: history, test packs, custom tests, honest coverage, one CMMC catalog, one status vocabulary, evidence freshness, attestation review |
| [T-1011](ISSUES/T-1011.md) | high | open | 6 | Framework foundation: authoritative catalogs, mapping hygiene gate and one coverage formula |
| [EPIC-010](ISSUES/epics/EPIC-010.md) | medium | epic | 0 | Baselines & Rollouts |
| [EPIC-014](ISSUES/epics/EPIC-014.md) | medium | epic | 0 | Groups |
| [EPIC-017](ISSUES/epics/EPIC-017.md) | medium | closed | 0 | Intune Apps & Autopilot |
| [EPIC-018](ISSUES/epics/EPIC-018.md) | medium | epic | 0 | Device Actions & BitLocker |
| [EPIC-019](ISSUES/epics/EPIC-019.md) | medium | epic | 0 | Defender & Vulnerabilities |
| [EPIC-021](ISSUES/epics/EPIC-021.md) | medium | epic | 0 | Transport & Connectors |
| [EPIC-024](ISSUES/epics/EPIC-024.md) | medium | epic | 0 | Email Tools |
| [EPIC-026](ISSUES/epics/EPIC-026.md) | medium | epic | 0 | Teams & Voice |
| [EPIC-027](ISSUES/epics/EPIC-027.md) | medium | epic | 0 | Sharing & Permissions Reports |
| [EPIC-031](ISSUES/epics/EPIC-031.md) | medium | epic | 0 | Secure Score |
| [EPIC-032](ISSUES/epics/EPIC-032.md) | medium | epic | 0 | Audit Logs & Webhooks |
| [EPIC-033](ISSUES/epics/EPIC-033.md) | medium | epic | 0 | Licensing |
| [EPIC-034](ISSUES/epics/EPIC-034.md) | medium | epic | 0 | Domains & DNS |
| [EPIC-036](ISSUES/epics/EPIC-036.md) | medium | epic | 0 | Compliance Test Packs |
| [EPIC-037](ISSUES/epics/EPIC-037.md) | medium | epic | 0 | Settings & Branding |
| [EPIC-039](ISSUES/epics/EPIC-039.md) | medium | epic | 0 | Template Library & Catalog |
| [EPIC-040](ISSUES/epics/EPIC-040.md) | medium | epic | 0 | Graph Explorer & Admin Tools |
| [EPIC-047](ISSUES/epics/EPIC-047.md) | medium | epic | 0 | Network Device Posture |
| [EPIC-048](ISSUES/epics/EPIC-048.md) | medium | epic | 0 | Portal Agent |
| [T-0849](ISSUES/T-0849.md) | medium | fixed-unverified | 18 | Mount and deliver EPIC-019 Defender routes with real storage |
| [T-0851](ISSUES/T-0851.md) | medium | fixed-unverified | 14 | Mount and deliver EPIC-021 Transport & Connectors routes and workers |
| [T-0854](ISSUES/T-0854.md) | medium | fixed-unverified | 18 | Mount and deliver EPIC-024 Email Tools routes and Message Viewer |
| [T-0856](ISSUES/T-0856.md) | medium | fixed-unverified | 17 | Mount and deliver EPIC-026 Teams & Voice routes and UI |
| [T-0857](ISSUES/T-0857.md) | medium | fixed-unverified | 15 | Mount and wire EPIC-027 Sharing & Permissions routes |
| [T-0861](ISSUES/T-0861.md) | medium | fixed-unverified | 17 | Mount and deliver EPIC-031 Secure Score routes |
| [T-0862](ISSUES/T-0862.md) | medium | fixed-unverified | 21 | Mount and deliver EPIC-032 Audit Logs & Webhooks routes |
| [T-0863](ISSUES/T-0863.md) | medium | fixed-unverified | 18 | Mount and deliver EPIC-033 Licensing routes and workers |
| [T-0864](ISSUES/T-0864.md) | medium | fixed-unverified | 18 | Mount and deliver EPIC-034 Domains & DNS routes and worker |
| [T-0866](ISSUES/T-0866.md) | medium | fixed-unverified | 12 | Mount EPIC-036 Compliance Test Packs and Custom Tests routes |
| [T-0867](ISSUES/T-0867.md) | medium | fixed-unverified | 20 | Mount EPIC-037 Settings, Branding & Preferences routes |
| [T-0869](ISSUES/T-0869.md) | medium | fixed-unverified | 12 | Mount EPIC-039 Template Library & Catalog routes |
| [T-0870](ISSUES/T-0870.md) | medium | fixed-unverified | 12 | Mount EPIC-040 Graph Explorer & Admin Tools routes |
| [T-0874](ISSUES/T-0874.md) | medium | fixed-unverified | 6 | No scheduled credential-expiry check |
| [T-0875](ISSUES/T-0875.md) | medium | fixed-unverified | 7 | Report bundle is not assembled and the executive report renders empty sections |
| [T-0877](ISSUES/T-0877.md) | medium | fixed-unverified | 5 | Standards catalog tenant license classification returns 501 |
| [T-0878](ISSUES/T-0878.md) | medium | fixed-unverified | 11 | Drift deviation remediate endpoint is missing |
| [T-0879](ISSUES/T-0879.md) | medium | fixed-unverified | 4 | Baseline stage advance is not reachable from the UI |
| [T-0880](ISSUES/T-0880.md) | medium | fixed-unverified | 4 | Single-user PATCH (edit) route is missing |
| [T-0881](ISSUES/T-0881.md) | medium | fixed-unverified | 4 | User Templates management page is missing |
| [T-0884](ISSUES/T-0884.md) | medium | fixed-unverified | 3 | Conditional Access named locations UI is missing |
| [T-0885](ISSUES/T-0885.md) | medium | fixed-unverified | 3 | Intune Reusable Settings page is missing |
| [T-0887](ISSUES/T-0887.md) | medium | fixed-unverified | 2 | Add navigation sections for post-EPIC-018 feature areas |
| [T-0891](ISSUES/T-0891.md) | medium | fixed-unverified | 4 | Wire the dashboard demo dataset behind an explicit toggle |
| [T-0892](ISSUES/T-0892.md) | medium | fixed-unverified | 5 | Add a system-wide demo dataset and explicit demo mode |
| [T-0894](ISSUES/T-0894.md) | medium | fixed-unverified | 5 | Vacation schedules never enable or revert on their own; revert does not restore prior state |
| [T-0896](ISSUES/T-0896.md) | medium | fixed-unverified | 3 | SharePoint Templates page and in-portal site property editing have no backing endpoints |
| [T-0900](ISSUES/T-0900.md) | medium | fixed-unverified | 4 | Groups: Convert has no endpoint, create form GAL/delivery options are decorative, and worker limits |
| [T-0902](ISSUES/T-0902.md) | medium | fixed-unverified | 14 | Implement the webhooks system timer (Graph subscription renewal) |
| [T-0903](ISSUES/T-0903.md) | medium | fixed-unverified | 14 | Implement the cleanup system timer |
| [T-0904](ISSUES/T-0904.md) | medium | fixed-unverified | 4 | Implement or retire the token-refresh system timer |
| [T-0905](ISSUES/T-0905.md) | medium | fixed-unverified | 9 | Persist webhook clientState and mount POST /v1/webhooks/notify |
| [T-0909](ISSUES/T-0909.md) | medium | fixed-unverified | 4 | Backup restore wizard calls an unmounted preview endpoint |
| [T-0911](ISSUES/T-0911.md) | medium | fixed-unverified | 3 | GDAP page always shows "disabled" because it probes a route that does not exist |
| [T-0912](ISSUES/T-0912.md) | medium | fixed-unverified | 3 | Parked EPIC-041 pages are in the nav with no backend |
| [T-0915](ISSUES/T-0915.md) | medium | fixed-unverified | 9 | Onboarding reports a missing PowerShell module only after the operator starts it |
| [T-0916](ISSUES/T-0916.md) | medium | fixed-unverified | 6 | In-portal onboarding needs someone at the BFF machine's desktop |
| [T-0918](ISSUES/T-0918.md) | medium | fixed-unverified | 3 | Runs list shows the tenant ID instead of the tenant's name |
| [T-0920](ISSUES/T-0920.md) | medium | fixed-unverified | 2 | The sidebar lists about 120 pages with no collapsing, so it takes four screens to scroll |
| [T-0922](ISSUES/T-0922.md) | medium | fixed-unverified | 17 | There are no pre-defined assessment templates when starting a run |
| [T-0923](ISSUES/T-0923.md) | medium | fixed-unverified | 11 | Report builder has no styling, few block types and no ready-made components |
| [T-0924](ISSUES/T-0924.md) | medium | fixed-unverified | 24 | Built-in standards, baselines and other templates can be edited in place |
| [T-0925](ISSUES/T-0925.md) | medium | fixed-unverified | 7 | Findings can't be remediated from the run screen; remediation is a separate page |
| [T-0930](ISSUES/T-0930.md) | medium | fixed-unverified | 4 | Sentinel rows with no CheckId are dropped from the HTML, JSON, XLSX and portal |
| [T-0931](ISSUES/T-0931.md) | medium | fixed-unverified | 6 | Portal summary counts drop Info findings, so the buckets don't add up to the total |
| [T-0932](ISSUES/T-0932.md) | medium | fixed-unverified | 1 | Forms checks read property names the API doesn't return (one false Fail, one possible false Pass) |
| [T-0933](ISSUES/T-0933.md) | medium | fixed-unverified | 2 | SharePoint collector reads wrong property names and reports "could not verify" as Warning |
| [T-0935](ISSUES/T-0935.md) | medium | fixed-unverified | 5 | Licence gating doesn't reach finding status, so unlicensed checks report Fail |
| [T-0936](ISSUES/T-0936.md) | medium | fixed-unverified | 1 | All 11 Power BI checks are Review after a 404, and the message blames the wrong cause |
| [T-0937](ISSUES/T-0937.md) | medium | fixed-unverified | 10 | Collectors that skipped or failed are logged as `Complete` |
| [T-0941](ISSUES/T-0941.md) | medium | open | 6 | Prove the runbook W rows with the operator app |
| [T-0942](ISSUES/T-0942.md) | medium | fixed-unverified | 20 | Manage portal write access for an already-onboarded tenant |
| [T-0946](ISSUES/T-0946.md) | medium | fixed-unverified | 3 | Run artifacts list is empty because the assessment writes into a subfolder |
| [T-0952](ISSUES/T-0952.md) | medium | fixed-unverified | 1 | DEFENDER-ZAP-001 reports NotLicensed because it reads Teams ZAP from the wrong policy |
| [T-0953](ISSUES/T-0953.md) | medium | fixed-unverified | 1 | COMPLIANCE-COMMS-001 can never run: it calls a cmdlet that does not exist |
| [T-0957](ISSUES/parked/T-0957.md) | medium | not-dispatchable | 3 | Ingest NinjaOne endpoint data into reports and the CMMC SSP |
| [T-0966](ISSUES/T-0966.md) | medium | open | 1 | Group usage fails: the query expands owners and members in one request |
| [T-0967](ISSUES/T-0967.md) | medium | open | 1 | Authentication methods policy fails: the read uses a collection path Graph does not have |
| [T-0968](ISSUES/T-0968.md) | medium | open | 1 | Deleted mailboxes fail: Get-EXOMailbox is asked for WhenDeleted |
| [T-0969](ISSUES/T-0969.md) | medium | open | 1 | Contacts fail: Get-MailContact and Get-MailUser are called with -Properties |
| [T-0970](ISSUES/T-0970.md) | medium | open | 1 | Directory audits fail: the converter throws on a null entry |
| [T-0972](ISSUES/T-0972.md) | medium | open | 2 | Site edit and create read and patch sharingCapability and lockState, which Graph's site does not have |
| [T-0977](ISSUES/T-0977.md) | medium | fixed-unverified | 11 | Power BI needs a manual step in every tenant, and nothing tells the operator |
| [T-0978](ISSUES/T-0978.md) | medium | fixed-unverified | 11 | Check Power BI access from the tenant's Access tab |
| [T-0980](ISSUES/T-0980.md) | medium | fixed-unverified | 1 | Priority account protection is gated on Defender for Office 365 Plan 1 |
| [T-0981](ISSUES/T-0981.md) | medium | fixed-unverified | 1 | CIS 8.2.4 is still assessed as the retired Skype setting |
| [T-0985](ISSUES/T-0985.md) | medium | fixed-unverified | 4 | The Fabric Administrator role is listed under an id that does not exist |
| [T-0991](ISSUES/T-0991.md) | medium | fixed-unverified | 2 | Four CIS controls always report Review although Graph can answer them |
| [T-0992](ISSUES/T-0992.md) | medium | fixed-unverified | 10 | Remediation inputs show generic labels without control context or Entra group/user pickers |
| [T-0993](ISSUES/T-0993.md) | medium | open | 3 | Integrate standalone HTML Assessment Report views natively into the portal |
| [T-0994](ISSUES/T-0994.md) | medium | fixed-unverified | 4 | Teams Access skips under certificate auth, cloud-only hybrid checks show Open, and Accept Risk cannot be undone |
| [T-1005](ISSUES/T-1005.md) | medium | open | 3 | Shared UI building blocks: DataTable with server paging, permission-aware actions, confirm dialog, accessible dialogs, one context picker, nav clean-up |
| [T-1012](ISSUES/T-1012.md) | medium | open | 9 | Tracking reset: specs, tickets for Phases 4–11, MASTER_PLAN/HANDOFF/CLAUDE.md accuracy, epic status, CI hardening |
| [T-1013](ISSUES/T-1013.md) | medium | open | 5 | RMM and agent completion: Intune/Entra reconciliation, scheduled sync, richer facts, code signing, remote-control IDs, VMware collector |
| [T-1014](ISSUES/T-1014.md) | medium | open | 7 | SSP, POA&M and assessor package from the unified rollup |
| [T-1015](ISSUES/T-1015.md) | medium | open | 3 | Defender via the Defender for Endpoint API: vulnerabilities, onboarding, isolation, scans, recommendations |
| [T-1016](ISSUES/T-1016.md) | medium | open | 3 | Missing MSP identity functions: user lifecycle, auth methods, risky users, CA what-if, GDAP, permission health, licences |
| [T-1017](ISSUES/T-1017.md) | medium | open | 3 | Missing MSP collaboration functions: mailbox settings, SharePoint admin, OneDrive, Teams, sharing, Purview depth |
| [T-1018](ISSUES/T-1018.md) | medium | open | 3 | Missing MSP endpoint functions: device actions, Autopilot, non-Windows policies, app protection, app types |
| [T-1019](ISSUES/T-1019.md) | medium | open | 3 | Framework attributes, version refresh and hidden frameworks |
| [EPIC-023](ISSUES/epics/EPIC-023.md) | low | epic | 0 | Contacts & Resources |
| [EPIC-035](ISSUES/epics/EPIC-035.md) | low | epic | 0 | Backup & Restore |
| [EPIC-041](ISSUES/epics/EPIC-041.md) | low | closed | 0 | Integrations, Copilot & Shadow AI |
| [T-0853](ISSUES/T-0853.md) | low | fixed-unverified | 12 | Mount EPIC-023 Contacts & Resources routes |
| [T-0865](ISSUES/T-0865.md) | low | fixed-unverified | 10 | Mount EPIC-035 Backup routes and invoke retention/replication |
| [T-0901](ISSUES/T-0901.md) | low | fixed-unverified | 1 | Mailbox rule edit form shows an empty forwarding field for rules with several recipients |
| [T-0910](ISSUES/T-0910.md) | low | fixed-unverified | 1 | Tenant detail Variables and History tabs call routes that do not exist |
| [T-0921](ISSUES/T-0921.md) | low | fixed-unverified | 3 | Nav items do not say what their pages do (for example Drift and Standards alignment) |
| [T-0934](ISSUES/T-0934.md) | low | fixed-unverified | 1 | SPO-ACCESS-001 reports zero CA policies as "CA policies unavailable" |
| [T-0938](ISSUES/T-0938.md) | low | fixed-unverified | 1 | XLSX pass rates use three different formulas |
| [T-0939](ISSUES/T-0939.md) | low | fixed-unverified | 6 | Small check-logic and label problems in Entra and CA findings |
| [T-0949](ISSUES/T-0949.md) | low | fixed-unverified | 2 | A missing ActiveDirectory module logs one identical issue per collector |
| [T-0959](ISSUES/T-0959.md) | low | open | 1 | QueueTracker is never mounted, so finished runs do not stay visible in a queue |
| [T-0960](ISSUES/T-0960.md) | low | open | 2 | An aborted Graph request fails the Teams inventory with no retry |
| [T-1020](ISSUES/T-1020.md) | low | open | 1 | Framework depth fill and new MSP frameworks (CJIS, Cyber Essentials, 800-171 r3, NYDFS, DORA, CSA CCM) |
| [T-1021](ISSUES/T-1021.md) | low | open | 3 | Client compliance cockpit and UX enhancements |

## Closed

| Ticket | Closed | Title |
|---|---|---|
| [T-0001](ISSUES_CLOSED/T-0001.md) | 2026-09-24 | RunContext type and New-RunContext factory |
| [T-0002](ISSUES_CLOSED/T-0002.md) | 2026-09-24 | Connect-RequiredService accepts -Context with a legacy compatibility shim |
| [T-0003](ISSUES_CLOSED/T-0003.md) | 2026-09-24 | Orchestrator builds and threads a RunContext |
| [T-0004](ISSUES_CLOSED/T-0004.md) | 2026-09-25 | Shared helper and connector state moves into RunContext |
| [T-0005](ISSUES_CLOSED/T-0005.md) | 2026-09-25 | Stop the PowerBI temp-script credential write |
| [T-0006](ISSUES_CLOSED/T-0006.md) | 2026-09-25 | Per-tenant worker entrypoint (run-tenant.ps1) |
| [T-0007](ISSUES_CLOSED/T-0007.md) | 2026-09-24 | Portal workspace, versioned job/result envelope, and OpenAPI skeleton |
| [T-0008](ISSUES_CLOSED/T-0008.md) | 2026-09-24 | Thin BFF skeleton (HTTP, config, structured errors, OpenAPI serving) |
| [T-0009](ISSUES_CLOSED/T-0009.md) | 2026-09-24 | SQLite repository interface and migration bootstrap |
| [T-0010](ISSUES_CLOSED/T-0010.md) | 2026-09-25 | Job queue, worker pool, and child-process supervisor |
| [T-0011](ISSUES_CLOSED/T-0011.md) | 2026-09-25 | Resolve and materialize tenant credentials inside the child process |
| [T-0012](ISSUES_CLOSED/T-0012.md) | 2026-09-25 | Run lifecycle API and persistence |
| [T-0013](ISSUES_CLOSED/T-0013.md) | 2026-09-25 | Minimal built-in RBAC and portal authentication seam |
| [T-0014](ISSUES_CLOSED/T-0014.md) | 2026-09-26 | Diagnostics stub page and progress event contract |
| [T-0015](ISSUES_CLOSED/T-0015.md) | 2026-09-25 | Guard test: the BFF contains no M365 SDK calls or domain logic |
| [T-0016](ISSUES_CLOSED/T-0016.md) | 2026-09-26 | GET /v1/health reports service, storage, queue, and workers |
| [T-0017](ISSUES_CLOSED/T-0017.md) | 2026-09-25 | Make migration version numbers unique and loudly guarded |
| [T-0021](ISSUES_CLOSED/T-0021.md) | 2026-09-24 | Tenant, credential, group, variable, and GDAP schema and repository |
| [T-0022](ISSUES_CLOSED/T-0022.md) | 2026-09-25 | Tenant CRUD API with exclude and error states |
| [T-0023](ISSUES_CLOSED/T-0023.md) | 2026-09-25 | Credential store, set/rotate, and expiry states |
| [T-0024](ISSUES_CLOSED/T-0024.md) |  | Test-connection endpoint and worker |
| [T-0025](ISSUES_CLOSED/T-0025.md) |  | Onboarding worker wrapping Grant-M365AssessConsent |
| [T-0026](ISSUES_CLOSED/T-0026.md) | 2026-09-25 | Tenant groups CRUD, membership, and dynamic filter resolution |
| [T-0027](ISSUES_CLOSED/T-0027.md) | 2026-09-25 | Tenant variables and %var% substitution |
| [T-0028](ISSUES_CLOSED/T-0028.md) | 2026-09-25 | ITenantSource seam and DirectTenantSource |
| [T-0029](ISSUES_CLOSED/T-0029.md) |  | GdapTenantSource behind a feature flag |
| [T-0030](ISSUES_CLOSED/T-0030.md) |  | Tenants list and tenant detail UI |
| [T-0031](ISSUES_CLOSED/T-0031.md) |  | Add-tenant wizard UI |
| [T-0032](ISSUES_CLOSED/T-0032.md) |  | Tenant groups, variables, and GDAP management UI |
| [T-0041](ISSUES_CLOSED/T-0041.md) |  | Extend the Run model with parent/child runs and options |
| [T-0042](ISSUES_CLOSED/T-0042.md) |  | Runs list API with filters and pagination |
| [T-0043](ISSUES_CLOSED/T-0043.md) |  | Create-run API for single and bulk/group runs |
| [T-0044](ISSUES_CLOSED/T-0044.md) |  | Progress SSE stream and event fan-out |
| [T-0045](ISSUES_CLOSED/T-0045.md) |  | Worker emits section progress and a check counter |
| [T-0046](ISSUES_CLOSED/T-0046.md) |  | Run detail and results API |
| [T-0047](ISSUES_CLOSED/T-0047.md) |  | Cancel and retry API |
| [T-0048](ISSUES_CLOSED/T-0048.md) |  | Artifact indexing and streaming download |
| [T-0049](ISSUES_CLOSED/T-0049.md) |  | Runs list and history UI |
| [T-0050](ISSUES_CLOSED/T-0050.md) |  | New-run dialog and multi-tenant wizard UI |
| [T-0051](ISSUES_CLOSED/T-0051.md) |  | QueueTracker component and live progress client |
| [T-0052](ISSUES_CLOSED/T-0052.md) |  | Run detail page with tabs and cancel/retry actions |
| [T-0061](ISSUES_CLOSED/T-0061.md) |  | Dashboard read-model contracts and repository queries |
| [T-0062](ISSUES_CLOSED/T-0062.md) |  | Dashboard payload routes and RBAC-filtered widget registry |
| [T-0063](ISSUES_CLOSED/T-0063.md) | 2026-09-25 | Dashboard layout persistence and load/save endpoints |
| [T-0064](ISSUES_CLOSED/T-0064.md) |  | Dashboard grid shell and stock overview widgets |
| [T-0065](ISSUES_CLOSED/T-0065.md) |  | Identity/Devices tabs and identity widget set |
| [T-0066](ISSUES_CLOSED/T-0066.md) |  | Per-tenant dashboard and all-tenants fleet view pages |
| [T-0067](ISSUES_CLOSED/T-0067.md) |  | Tenant switcher and per-tenant view preference |
| [T-0068](ISSUES_CLOSED/T-0068.md) |  | Custom dashboard tab and layout editing |
| [T-0069](ISSUES_CLOSED/T-0069.md) |  | Widget drill-through to the findings table |
| [T-0070](ISSUES_CLOSED/T-0070.md) |  | Dashboard demo dataset and tutorial markers |
| [T-0081](ISSUES_CLOSED/T-0081.md) | 2026-09-24 | Report block and template contracts |
| [T-0082](ISSUES_CLOSED/T-0082.md) | 2026-09-25 | Headless Chromium PDF render worker over the existing HTML report |
| [T-0083](ISSUES_CLOSED/T-0083.md) | 2026-09-25 | Generated report metadata and artifact-tier storage |
| [T-0084](ISSUES_CLOSED/T-0084.md) | 2026-09-26 | Reports API: executive render, custom render, history, download, bundle |
| [T-0085](ISSUES_CLOSED/T-0085.md) | 2026-09-25 | Report template CRUD and generate-from-template |
| [T-0086](ISSUES_CLOSED/T-0086.md) | 2026-09-26 | Branding injection at render time |
| [T-0087](ISSUES_CLOSED/T-0087.md) | 2026-09-26 | Report block data binding resolver |
| [T-0088](ISSUES_CLOSED/T-0088.md) | 2026-09-25 | Report Builder page |
| [T-0089](ISSUES_CLOSED/T-0089.md) | 2026-09-26 | Executive report button, preview dialog, and report history surfaces |
| [T-0090](ISSUES_CLOSED/T-0090.md) | 2026-09-26 | Scheduled report generation and delivery hand-off |
| [T-0101](ISSUES_CLOSED/T-0101.md) | 2026-09-24 | Remediate folder scaffold and read-only boundary guard |
| [T-0102](ISSUES_CLOSED/T-0102.md) | 2026-09-24 | Resolve-Remediation classification with sub-number stripping |
| [T-0103](ISSUES_CLOSED/T-0103.md) | 2026-09-25 | RemediationPlan, RemediationAction, and ManualInstruction entities |
| [T-0104](ISSUES_CLOSED/T-0104.md) | 2026-09-25 | Remediation gate evaluation and audited allowlist governance |
| [T-0105](ISSUES_CLOSED/T-0105.md) | 2026-09-26 | Plan generation worker and remediation plans API |
| [T-0106](ISSUES_CLOSED/T-0106.md) | 2026-09-26 | Manual instruction rendering from 02-controls/manual |
| [T-0107](ISSUES_CLOSED/T-0107.md) | 2026-09-25 | Typed gated executor with -WhatIf and dry-run |
| [T-0108](ISSUES_CLOSED/T-0108.md) | 2026-09-26 | Gated apply API with Idempotency-Key and audit trail |
| [T-0109](ISSUES_CLOSED/T-0109.md) | 2026-09-26 | Verify after apply and flip the finding |
| [T-0110](ISSUES_CLOSED/T-0110.md) | 2026-09-25 | 62-command validation harness (hard gate before apply) |
| [T-0111](ISSUES_CLOSED/T-0111.md) | 2026-09-26 | Finding remediation panel (automated + manual tabs) |
| [T-0112](ISSUES_CLOSED/T-0112.md) | 2026-09-26 | Remediation plan page |
| [T-0113](ISSUES_CLOSED/T-0113.md) | 2026-09-26 | Apply confirmation dialog and remediation history view |
| [T-0121](ISSUES_CLOSED/T-0121.md) | 2026-09-24 | 6-field cron parser with TZOffset and schedule contracts |
| [T-0122](ISSUES_CLOSED/T-0122.md) | 2026-09-25 | Schedule storage and repository |
| [T-0123](ISSUES_CLOSED/T-0123.md) | 2026-09-25 | Scheduler tick, system-timer registry, and single-flight enqueue |
| [T-0124](ISSUES_CLOSED/T-0124.md) | 2026-09-25 | Schedule CRUD, run-now, history, and system-timer API |
| [T-0125](ISSUES_CLOSED/T-0125.md) | 2026-09-25 | Custom script registration and immutable version storage |
| [T-0126](ISSUES_CLOSED/T-0126.md) | 2026-09-25 | Sandboxed custom-script execution |
| [T-0127](ISSUES_CLOSED/T-0127.md) | 2026-09-26 | Custom script CRUD, versions, and dry-run/run API |
| [T-0128](ISSUES_CLOSED/T-0128.md) | 2026-09-26 | Custom-script output rendering via markdown template |
| [T-0129](ISSUES_CLOSED/T-0129.md) | 2026-09-26 | Scheduler UI (tasks, task detail, system timers) |
| [T-0130](ISSUES_CLOSED/T-0130.md) | 2026-09-26 | Custom Scripts UI (editor, versions, dry run) |
| [T-0141](ISSUES_CLOSED/T-0141.md) | 2026-09-26 | StandardDefinition model derived from the control registry |
| [T-0142](ISSUES_CLOSED/T-0142.md) | 2026-09-26 | StandardTemplate, TemplateAssignment, and three-tier resolution |
| [T-0143](ISSUES_CLOSED/T-0143.md) | 2026-09-26 | Standards template CRUD, clone, and convert APIs |
| [T-0144](ISSUES_CLOSED/T-0144.md) | 2026-09-26 | Standards catalog API and licence gating |
| [T-0145](ISSUES_CLOSED/T-0145.md) | 2026-09-26 | Standard execution worker (report, alert, remediate) |
| [T-0146](ISSUES_CLOSED/T-0146.md) | 2026-09-26 | Standards templates list UI |
| [T-0147](ISSUES_CLOSED/T-0147.md) | 2026-09-26 | Standards template builder UI |
| [T-0148](ISSUES_CLOSED/T-0148.md) | 2026-09-26 | Alignment report and per-tenant standards report |
| [T-0149](ISSUES_CLOSED/T-0149.md) | 2026-09-26 | Scheduled standards enforcement with dedupe and change-detection |
| [T-0150](ISSUES_CLOSED/T-0150.md) | 2026-09-26 | Run-template-now, schedule set/clear, and variable substitution |
| [T-0161](ISSUES_CLOSED/T-0161.md) | 2026-09-26 | Drift template (one per tenant) with clone-to-seed |
| [T-0162](ISSUES_CLOSED/T-0162.md) | 2026-09-26 | DriftDeviation entity and triage-state-preserving upsert |
| [T-0163](ISSUES_CLOSED/T-0163.md) | 2026-09-26 | Drift detection worker (in-template mismatch + extra policy) |
| [T-0164](ISSUES_CLOSED/T-0164.md) | 2026-09-26 | Drift read API, breakdown, and refresh |
| [T-0165](ISSUES_CLOSED/T-0165.md) | 2026-09-26 | Accept and customer-specific override triage |
| [T-0166](ISSUES_CLOSED/T-0166.md) | 2026-09-26 | Deny deviation and queued deletion with confirm and delay |
| [T-0167](ISSUES_CLOSED/T-0167.md) | 2026-09-26 | Bulk drift triage |
| [T-0168](ISSUES_CLOSED/T-0168.md) | 2026-09-26 | Manage Drift UI and triage dialogs |
| [T-0169](ISSUES_CLOSED/T-0169.md) | 2026-09-26 | Per-setting drift auto-remediation |
| [T-0170](ISSUES_CLOSED/T-0170.md) | 2026-09-26 | Executive drift report |
| [T-0181](ISSUES_CLOSED/T-0181.md) | 2026-09-26 | Baseline and BaselineStage entities and repository |
| [T-0182](ISSUES_CLOSED/T-0182.md) | 2026-09-26 | Baseline CRUD, assignment, and save gate |
| [T-0183](ISSUES_CLOSED/T-0183.md) | 2026-09-26 | Baseline builder UI |
| [T-0184](ISSUES_CLOSED/T-0184.md) | 2026-09-26 | Baseline state collectors and gated apply via EPIC-006 |
| [T-0185](ISSUES_CLOSED/T-0185.md) | 2026-09-26 | Baseline rollout evaluation and BaselineRollout state |
| [T-0186](ISSUES_CLOSED/T-0186.md) | 2026-09-26 | Manual stage advance |
| [T-0187](ISSUES_CLOSED/T-0187.md) | 2026-09-26 | Fleet overview and baselines list |
| [T-0188](ISSUES_CLOSED/T-0188.md) | 2026-09-26 | Baseline history, run events, and trend sampling |
| [T-0189](ISSUES_CLOSED/T-0189.md) | 2026-09-26 | Migrate from standards |
| [T-0190](ISSUES_CLOSED/T-0190.md) | 2026-09-26 | Local baseline catalog |
| [T-0201](ISSUES_CLOSED/T-0201.md) | 2026-09-25 | User directory read API with filters and built-in reports |
| [T-0202](ISSUES_CLOSED/T-0202.md) | 2026-09-26 | User create and CSV bulk create with schema and validation |
| [T-0203](ISSUES_CLOSED/T-0203.md) | 2026-09-26 | Bulk patch wizard API and diff preview |
| [T-0204](ISSUES_CLOSED/T-0204.md) | 2026-09-26 | User lifecycle actions API |
| [T-0205](ISSUES_CLOSED/T-0205.md) | 2026-09-25 | Offboarding job/step model and v1 plan builder |
| [T-0206](ISSUES_CLOSED/T-0206.md) | 2026-09-26 | Offboarding run worker with per-step progress and re-run |
| [T-0207](ISSUES_CLOSED/T-0207.md) | 2026-09-26 | BEC check worker and per-finding remediation |
| [T-0208](ISSUES_CLOSED/T-0208.md) | 2026-09-26 | User templates and per-tenant offboarding defaults |
| [T-0209](ISSUES_CLOSED/T-0209.md) | 2026-09-26 | Users list, filters, row actions, and user reports |
| [T-0210](ISSUES_CLOSED/T-0210.md) | 2026-09-26 | User detail, BEC review tab, and offboarding wizard UI |
| [T-0221](ISSUES_CLOSED/T-0221.md) | 2026-09-26 | MFA report read API and aggregation |
| [T-0222](ISSUES_CLOSED/T-0222.md) | 2026-09-26 | Reset MFA, single and gated bulk |
| [T-0223](ISSUES_CLOSED/T-0223.md) | 2026-09-26 | Temporary Access Pass creation (shown once, never stored) |
| [T-0224](ISSUES_CLOSED/T-0224.md) | 2026-09-26 | Send push notification and set default MFA method |
| [T-0225](ISSUES_CLOSED/T-0225.md) | 2026-09-26 | Authentication methods policy with plan preview and v1 presets |
| [T-0226](ISSUES_CLOSED/T-0226.md) | 2026-09-26 | Registration campaign toggle with groups and exclusions |
| [T-0227](ISSUES_CLOSED/T-0227.md) | 2026-09-25 | Auth-method contracts and phishing-resistant classifier |
| [T-0228](ISSUES_CLOSED/T-0228.md) | 2026-09-26 | MFA report page with KPI strip, table, and filters |
| [T-0229](ISSUES_CLOSED/T-0229.md) | 2026-09-26 | Per-user MFA action dialogs |
| [T-0230](ISSUES_CLOSED/T-0230.md) | 2026-09-26 | Authentication methods policy and registration campaign UI |
| [T-0241](ISSUES_CLOSED/T-0241.md) | 2026-09-26 | Directory role assignments read API |
| [T-0242](ISSUES_CLOSED/T-0242.md) | 2026-09-26 | PIM eligible/active view and Entra ID P2 license gate |
| [T-0243](ISSUES_CLOSED/T-0243.md) | 2026-09-26 | PIM role settings templates CRUD and compare |
| [T-0244](ISSUES_CLOSED/T-0244.md) | 2026-09-26 | PIM role settings apply with plan preview |
| [T-0245](ISSUES_CLOSED/T-0245.md) | 2026-09-26 | Role change requests with native pending-approval state |
| [T-0246](ISSUES_CLOSED/T-0246.md) | 2026-09-26 | JIT admin grants: advisory and bounded |
| [T-0247](ISSUES_CLOSED/T-0247.md) | 2026-09-26 | JIT admin/role templates CRUD |
| [T-0248](ISSUES_CLOSED/T-0248.md) | 2026-09-26 | Roles & Assignments page with PIM and templates tabs |
| [T-0249](ISSUES_CLOSED/T-0249.md) | 2026-09-26 | JIT admin, JIT templates, and schedule request UI |
| [T-0261](ISSUES_CLOSED/T-0261.md) | 2026-09-26 | Groups read API: list, search, filter, and type discrimination |
| [T-0262](ISSUES_CLOSED/T-0262.md) | 2026-09-26 | Group CRUD worker and API with dynamic-rule validation |
| [T-0263](ISSUES_CLOSED/T-0263.md) | 2026-09-26 | Groups list page with filters and detail drawer |
| [T-0264](ISSUES_CLOSED/T-0264.md) | 2026-09-26 | Group create/edit form with raw dynamic-rule editor |
| [T-0265](ISSUES_CLOSED/T-0265.md) | 2026-09-26 | GroupTemplate persistence and template CRUD API |
| [T-0266](ISSUES_CLOSED/T-0266.md) | 2026-09-26 | Group template deploy worker and API |
| [T-0267](ISSUES_CLOSED/T-0267.md) | 2026-09-26 | Group templates page, deploy wizard, and naming policy |
| [T-0268](ISSUES_CLOSED/T-0268.md) | 2026-09-26 | Bulk membership and owners, end to end |
| [T-0269](ISSUES_CLOSED/T-0269.md) | 2026-09-26 | Hide-from-GAL and delivery management via EXO |
| [T-0270](ISSUES_CLOSED/T-0270.md) | 2026-09-26 | Group usage report (membership, activity, ownerless/inactive) |
| [T-0281](ISSUES_CLOSED/T-0281.md) | 2026-09-26 | Conditional Access policy read API |
| [T-0282](ISSUES_CLOSED/T-0282.md) | 2026-09-26 | CA policy CRUD with plan preview and guardrail validation |
| [T-0283](ISSUES_CLOSED/T-0283.md) | 2026-09-26 | Conditional Access policies list page |
| [T-0284](ISSUES_CLOSED/T-0284.md) | 2026-09-26 | Conditional Access policy editor |
| [T-0285](ISSUES_CLOSED/T-0285.md) | 2026-09-25 | CaTemplate persistence and template CRUD API |
| [T-0286](ISSUES_CLOSED/T-0286.md) | 2026-09-26 | CA template deploy worker and API |
| [T-0287](ISSUES_CLOSED/T-0287.md) | 2026-09-26 | CA templates page and deploy drawer |
| [T-0288](ISSUES_CLOSED/T-0288.md) | 2026-09-26 | Named locations CRUD (IP and country) |
| [T-0289](ISSUES_CLOSED/T-0289.md) | 2026-09-26 | Report-only evaluation surface |
| [T-0290](ISSUES_CLOSED/T-0290.md) | 2026-09-26 | Coverage gaps and per-policy change history |
| [T-0301](ISSUES_CLOSED/T-0301.md) | 2026-09-26 | Intune policy-type registry and policy list API |
| [T-0302](ISSUES_CLOSED/T-0302.md) | 2026-09-26 | Intune policy CRUD worker and API |
| [T-0303](ISSUES_CLOSED/T-0303.md) | 2026-09-26 | Intune policy list pages |
| [T-0304](ISSUES_CLOSED/T-0304.md) | 2026-09-26 | Intune policy editor (settings editor + JSON mode) |
| [T-0305](ISSUES_CLOSED/T-0305.md) | 2026-09-25 | IntuneTemplate persistence and template CRUD API |
| [T-0306](ISSUES_CLOSED/T-0306.md) | 2026-09-26 | Intune template deploy worker and API |
| [T-0307](ISSUES_CLOSED/T-0307.md) | 2026-09-26 | Intune templates page and deploy drawer |
| [T-0308](ISSUES_CLOSED/T-0308.md) | 2026-09-26 | Reusable settings: list, templates, and sync |
| [T-0309](ISSUES_CLOSED/T-0309.md) | 2026-09-26 | Assignment filters: CRUD, templates, and deploy |
| [T-0310](ISSUES_CLOSED/T-0310.md) | 2026-09-26 | Policy compare (policy↔policy and policy↔template) |
| [T-0321](ISSUES_CLOSED/T-0321.md) | 2026-09-28 | Intune app-type registry and app / detected-app list API |
| [T-0322](ISSUES_CLOSED/T-0322.md) | 2026-09-28 | AppDeployment persistence and package storage with signed short-lived URLs |
| [T-0323](ISSUES_CLOSED/T-0323.md) | 2026-09-28 | App upload queue worker and queue status API |
| [T-0324](ISSUES_CLOSED/T-0324.md) | 2026-09-28 | App assignment with plan preview and audit |
| [T-0325](ISSUES_CLOSED/T-0325.md) | 2026-09-28 | Applications list and detected-apps UI |
| [T-0326](ISSUES_CLOSED/T-0326.md) | 2026-09-28 | App upload wizard and Queued Applications page |
| [T-0327](ISSUES_CLOSED/T-0327.md) | 2026-09-28 | ApplicationTemplate persistence, CRUD, and variable-substituted deploy |
| [T-0328](ISSUES_CLOSED/T-0328.md) | 2026-09-28 | Autopilot devices, add-device import, and profile templates |
| [T-0329](ISSUES_CLOSED/T-0329.md) | 2026-09-28 | Enrollment profiles (Apple ADE / Android) with token expiry |
| [T-0330](ISSUES_CLOSED/T-0330.md) | 2026-09-28 | Deployment and enrollment status pages |
| [T-0341](ISSUES_CLOSED/T-0341.md) | 2026-09-28 | Managed device list, search, and filter API |
| [T-0342](ISSUES_CLOSED/T-0342.md) | 2026-09-28 | Device detail API (overview, hardware, software, policies, encryption) |
| [T-0343](ISSUES_CLOSED/T-0343.md) | 2026-09-25 | DeviceAction persistence, append-only history |
| [T-0344](ISSUES_CLOSED/T-0344.md) | 2026-09-28 | Sync and retire device actions |
| [T-0345](ISSUES_CLOSED/T-0345.md) | 2026-09-28 | Wipe and fresh-start with typed confirmation and optional two-person rule |
| [T-0346](ISSUES_CLOSED/T-0346.md) | 2026-09-25 | BitLocker recovery key search with audited reveal |
| [T-0347](ISSUES_CLOSED/T-0347.md) | 2026-09-25 | LAPS / local-admin credential retrieval (Windows LAPS and legacy) |
| [T-0348](ISSUES_CLOSED/T-0348.md) | 2026-09-28 | Devices list page with filters and danger-styled actions |
| [T-0349](ISSUES_CLOSED/T-0349.md) | 2026-09-28 | Device detail page, tabs, and action history |
| [T-0350](ISSUES_CLOSED/T-0350.md) | 2026-09-28 | Device action dialogs and key-reveal auto-hide component |
| [T-0361](ISSUES_CLOSED/T-0361.md) | 2026-09-28 | Defender policy-area registry and status API |
| [T-0362](ISSUES_CLOSED/T-0362.md) | 2026-09-28 | Defender Status page UI |
| [T-0363](ISSUES_CLOSED/T-0363.md) | 2026-09-25 | DefenderDeploymentTemplate persistence and CRUD API |
| [T-0364](ISSUES_CLOSED/T-0364.md) | 2026-09-28 | Defender setup deploy worker and API |
| [T-0365](ISSUES_CLOSED/T-0365.md) | 2026-09-28 | Defender setup wizard UI |
| [T-0366](ISSUES_CLOSED/T-0366.md) | 2026-09-28 | TVM vulnerabilities read API |
| [T-0367](ISSUES_CLOSED/T-0367.md) | 2026-09-28 | Vulnerabilities page with filters and drill-through |
| [T-0368](ISSUES_CLOSED/T-0368.md) | 2026-09-25 | CveException persistence, CRUD, expiry, and re-surface |
| [T-0369](ISSUES_CLOSED/T-0369.md) | 2026-09-28 | CVE Management page |
| [T-0370](ISSUES_CLOSED/T-0370.md) | 2026-09-28 | MDE onboarding coverage API and UI |
| [T-0381](ISSUES_CLOSED/T-0381.md) | 2026-09-28 | Mailbox list, detail, and reports read API |
| [T-0382](ISSUES_CLOSED/T-0382.md) | 2026-09-28 | Shared-mailbox create/convert with operation records |
| [T-0383](ISSUES_CLOSED/T-0383.md) | 2026-09-28 | Mailbox settings: quotas, archive, and holds |
| [T-0384](ISSUES_CLOSED/T-0384.md) | 2026-09-28 | Mailbox and calendar permissions |
| [T-0385](ISSUES_CLOSED/T-0385.md) | 2026-09-28 | Mailbox rules and forwarding |
| [T-0386](ISSUES_CLOSED/T-0386.md) | 2026-09-28 | Vacation mode schedules with auto-revert |
| [T-0387](ISSUES_CLOSED/T-0387.md) | 2026-09-28 | Retention policies, tags, and assignment |
| [T-0388](ISSUES_CLOSED/T-0388.md) | 2026-09-28 | Soft-deleted mailbox view and restore |
| [T-0389](ISSUES_CLOSED/T-0389.md) | 2026-09-28 | Mailbox administration UI |
| [T-0401](ISSUES_CLOSED/T-0401.md) | 2026-09-28 | Transport rules read API |
| [T-0402](ISSUES_CLOSED/T-0402.md) | 2026-09-30 | Transport rule CRUD, enable/disable, and priority |
| [T-0403](ISSUES_CLOSED/T-0403.md) | 2026-09-30 | Transport rule template storage and CRUD |
| [T-0404](ISSUES_CLOSED/T-0404.md) | 2026-09-30 | Connectors read, write, enable/disable, and secret handling |
| [T-0405](ISSUES_CLOSED/T-0405.md) | 2026-09-30 | Connector template storage and CRUD |
| [T-0406](ISSUES_CLOSED/T-0406.md) | 2026-10-01 | Template deploy with variables and partial-failure reporting |
| [T-0407](ISSUES_CLOSED/T-0407.md) | 2026-09-30 | Transport rules and connectors UI |
| [T-0408](ISSUES_CLOSED/T-0408.md) | 2026-10-01 | Transport rule and connector template UI with deploy |
| [T-0421](ISSUES_CLOSED/T-0421.md) | 2026-09-28 | Spam, anti-phish, malware, and connection filter read API |
| [T-0422](ISSUES_CLOSED/T-0422.md) | 2026-09-29 | Filter edit/create/delete/enable with plan preview |
| [T-0423](ISSUES_CLOSED/T-0423.md) | 2026-09-30 | Filter template storage, CRUD, and deploy |
| [T-0424](ISSUES_CLOSED/T-0424.md) | 2026-09-30 | Quarantine list, preview, release, and delete |
| [T-0425](ISSUES_CLOSED/T-0425.md) | 2026-10-01 | Bulk quarantine release and delete with a cap |
| [T-0426](ISSUES_CLOSED/T-0426.md) | 2026-10-01 | Quarantine submit-for-review with tracked status |
| [T-0427](ISSUES_CLOSED/T-0427.md) | 2026-10-01 | Tenant allow/block list read, writes, and expiry |
| [T-0428](ISSUES_CLOSED/T-0428.md) | 2026-09-30 | Quarantine notification and permission policies |
| [T-0429](ISSUES_CLOSED/T-0429.md) | 2026-10-01 | Spamfilter, quarantine, and allow/block UI |
| [T-0441](ISSUES_CLOSED/T-0441.md) | 2026-09-30 | ContactTemplate persistence and repository methods |
| [T-0442](ISSUES_CLOSED/T-0442.md) | 2026-09-30 | Contacts list worker and read API |
| [T-0443](ISSUES_CLOSED/T-0443.md) | 2026-09-30 | Contact create, edit, hide-from-GAL, and delete |
| [T-0444](ISSUES_CLOSED/T-0444.md) | 2026-09-30 | Bulk contact CSV import with per-row results and duplicate detection |
| [T-0445](ISSUES_CLOSED/T-0445.md) | 2026-10-01 | Contacts management page and bulk import dialog |
| [T-0446](ISSUES_CLOSED/T-0446.md) | 2026-10-01 | Contact template CRUD worker, API, and editor |
| [T-0447](ISSUES_CLOSED/T-0447.md) | 2026-10-01 | Contact template deploy with variables and partial-failure reporting |
| [T-0448](ISSUES_CLOSED/T-0448.md) | 2026-09-30 | Rooms, equipment, and room-list read worker and API |
| [T-0449](ISSUES_CLOSED/T-0449.md) | 2026-10-01 | Resource CRUD, room-list membership, and management page |
| [T-0461](ISSUES_CLOSED/T-0461.md) | 2026-09-30 | RestoreJob persistence and repository methods |
| [T-0462](ISSUES_CLOSED/T-0462.md) | 2026-09-30 | Message trace worker and API within the EXO trace window |
| [T-0463](ISSUES_CLOSED/T-0463.md) | 2026-09-30 | Message Trace page with CSV export |
| [T-0464](ISSUES_CLOSED/T-0464.md) | 2026-09-28 | Message viewer: delivery timeline, headers, and gated body |
| [T-0465](ISSUES_CLOSED/T-0465.md) | 2026-09-28 | Historical search as a cancellable EXO compliance-search job |
| [T-0466](ISSUES_CLOSED/T-0466.md) | 2026-10-01 | Historical Search page with progress, cancel, and download |
| [T-0467](ISSUES_CLOSED/T-0467.md) | 2026-09-30 | Mailbox restore worker and progress API with plan preview |
| [T-0468](ISSUES_CLOSED/T-0468.md) | 2026-10-01 | Mailbox Restores page and restore wizard |
| [T-0469](ISSUES_CLOSED/T-0469.md) | 2026-09-30 | Message encryption (IRM/OME) read, config page, and gated template changes |
| [T-0481](ISSUES_CLOSED/T-0481.md) | 2026-09-25 | SharePointTemplate and SiteOperation persistence |
| [T-0482](ISSUES_CLOSED/T-0482.md) | 2026-09-30 | SharePoint site list worker and API with filters |
| [T-0483](ISSUES_CLOSED/T-0483.md) | 2026-09-30 | SharePoint Sites page with filters and deleted view |
| [T-0484](ISSUES_CLOSED/T-0484.md) | 2026-09-28 | Create SharePoint sites (single and bulk CSV) with per-row results |
| [T-0485](ISSUES_CLOSED/T-0485.md) | 2026-09-30 | Site delete, restore, and recycle-bin operations |
| [T-0486](ISSUES_CLOSED/T-0486.md) | 2026-09-30 | Add-site wizard, delete confirmation, and recycle-bin UI |
| [T-0487](ISSUES_CLOSED/T-0487.md) | 2026-09-30 | Storage composition and age-threshold version cleanup |
| [T-0488](ISSUES_CLOSED/T-0488.md) | 2026-09-30 | Site browser: libraries, permissions, external users, admin-center link |
| [T-0489](ISSUES_CLOSED/T-0489.md) | 2026-09-30 | OneDrive usage and sharing overview |
| [T-0501](ISSUES_CLOSED/T-0501.md) | 2026-09-25 | TeamTemplate and TeamOperation persistence |
| [T-0502](ISSUES_CLOSED/T-0502.md) | 2026-09-30 | Teams list worker and API with filters |
| [T-0503](ISSUES_CLOSED/T-0503.md) | 2026-09-30 | Teams page with filters and row actions |
| [T-0504](ISSUES_CLOSED/T-0504.md) | 2026-09-30 | Create team with local template expansion |
| [T-0505](ISSUES_CLOSED/T-0505.md) | 2026-09-30 | Team edit, archive, clone, and delete operations |
| [T-0506](ISSUES_CLOSED/T-0506.md) | 2026-09-30 | Add-team wizard and lifecycle dialogs |
| [T-0507](ISSUES_CLOSED/T-0507.md) | 2026-09-30 | Teams activity report (worker, API, and page) |
| [T-0508](ISSUES_CLOSED/T-0508.md) | 2026-09-30 | Business voice phone numbers and policy assignment (license-gated) |
| [T-0509](ISSUES_CLOSED/T-0509.md) | 2026-09-30 | LIS location CRUD |
| [T-0521](ISSUES_CLOSED/T-0521.md) | 2026-09-30 | Sharing links report worker and API |
| [T-0522](ISSUES_CLOSED/T-0522.md) | 2026-09-30 | Sharing Report page with a dedicated risky/anonymous-link view |
| [T-0523](ISSUES_CLOSED/T-0523.md) | 2026-10-01 | Permissions report worker and API |
| [T-0524](ISSUES_CLOSED/T-0524.md) | 2026-10-01 | Permissions Report page |
| [T-0525](ISSUES_CLOSED/T-0525.md) | 2026-09-30 | External users report (worker, API, and page) |
| [T-0526](ISSUES_CLOSED/T-0526.md) | 2026-09-25 | LinkRemovalJob persistence |
| [T-0527](ISSUES_CLOSED/T-0527.md) | 2026-09-28 | Bulk sharing-link removal with plan preview |
| [T-0528](ISSUES_CLOSED/T-0528.md) | 2026-09-28 | Remove-links dialog with plan preview and count confirmation |
| [T-0529](ISSUES_CLOSED/T-0529.md) | 2026-10-01 | Mailbox and calendar permission report |
| [T-0541](ISSUES_CLOSED/T-0541.md) | 2026-09-25 | IncidentNote and AlertStateChange persistence |
| [T-0542](ISSUES_CLOSED/T-0542.md) | 2026-09-25 | Normalized alert model across Defender, MDO, and Graph |
| [T-0543](ISSUES_CLOSED/T-0543.md) | 2026-09-28 | Incident list worker and API with cross-tenant aggregation |
| [T-0544](ISSUES_CLOSED/T-0544.md) | 2026-09-30 | Incidents page with filters, severity badge, and bulk actions |
| [T-0545](ISSUES_CLOSED/T-0545.md) | 2026-09-28 | Incident detail worker and API |
| [T-0546](ISSUES_CLOSED/T-0546.md) | 2026-09-30 | Incident assign, status, classify, and comment actions |
| [T-0547](ISSUES_CLOSED/T-0547.md) | 2026-09-30 | Incident detail tabs and triage actions UI |
| [T-0548](ISSUES_CLOSED/T-0548.md) | 2026-10-01 | Alert list and triage worker and API |
| [T-0549](ISSUES_CLOSED/T-0549.md) | 2026-10-01 | Alerts page and check-alerts view |
| [T-0561](ISSUES_CLOSED/T-0561.md) | 2026-09-25 | Alerting storage: rules, events, channel config, and webhooks |
| [T-0562](ISSUES_CLOSED/T-0562.md) | 2026-09-30 | Curated v1 built-in alert catalog and alert-rule CRUD API |
| [T-0563](ISSUES_CLOSED/T-0563.md) | 2026-10-01 | Custom alert criteria model, operators, and script-mode gating contract |
| [T-0564](ISSUES_CLOSED/T-0564.md) | 2026-10-01 | Batched per-tenant alert evaluation with dry-run and sandboxed script mode |
| [T-0565](ISSUES_CLOSED/T-0565.md) | 2026-10-01 | Email and webhook delivery adapters with retry and meta-alert |
| [T-0566](ISSUES_CLOSED/T-0566.md) | 2026-10-01 | Notification channel configuration API and test-send |
| [T-0567](ISSUES_CLOSED/T-0567.md) | 2026-10-01 | Alert queue/history API with snooze and auto-return |
| [T-0568](ISSUES_CLOSED/T-0568.md) | 2026-10-01 | Alert Configuration and Snoozed Alerts UI |
| [T-0569](ISSUES_CLOSED/T-0569.md) | 2026-10-01 | Custom alert builder and Notification settings UI |
| [T-0581](ISSUES_CLOSED/T-0581.md) | 2026-09-25 | Compliance template and policy-change storage |
| [T-0582](ISSUES_CLOSED/T-0582.md) | 2026-10-01 | Purview session seam and DLP list/detail API |
| [T-0583](ISSUES_CLOSED/T-0583.md) | 2026-10-01 | DLP policy change API via the remediation engine |
| [T-0584](ISSUES_CLOSED/T-0584.md) | 2026-09-29 | Retention policy read and change API |
| [T-0585](ISSUES_CLOSED/T-0585.md) | 2026-09-29 | Safe Links policy read and change API |
| [T-0586](ISSUES_CLOSED/T-0586.md) | 2026-09-28 | Mailbox permission strings violate the EPIC-038 taxonomy |
| [T-0587](ISSUES_CLOSED/T-0587.md) | 2026-09-30 | Sensitivity labels and SITs API with second-reviewer encryption gate |
| [T-0588](ISSUES_CLOSED/T-0588.md) | 2026-10-01 | Purview Compliance UI: DLP, Retention, and Safe Links |
| [T-0589](ISSUES_CLOSED/T-0589.md) | 2026-10-01 | Purview Compliance UI: labels, SITs, and templates |
| [T-0601](ISSUES_CLOSED/T-0601.md) | 2026-09-30 | Secure score snapshot and action-mapping storage |
| [T-0602](ISSUES_CLOSED/T-0602.md) | 2026-10-01 | Secure score read worker and current-score API |
| [T-0603](ISSUES_CLOSED/T-0603.md) | 2026-10-01 | Improvement action to registry check mapping with curated overrides |
| [T-0604](ISSUES_CLOSED/T-0604.md) | 2026-10-01 | Daily secure-score snapshot job and trend API |
| [T-0605](ISSUES_CLOSED/T-0605.md) | 2026-10-01 | Peer comparison API with graceful absence |
| [T-0606](ISSUES_CLOSED/T-0606.md) | 2026-10-01 | Fleet secure score API |
| [T-0607](ISSUES_CLOSED/T-0607.md) | 2026-10-01 | Tenant Secure Score report UI with Fix linkage |
| [T-0608](ISSUES_CLOSED/T-0608.md) | 2026-10-01 | Secure score trend chart and peer comparison UI |
| [T-0609](ISSUES_CLOSED/T-0609.md) | 2026-10-01 | Fleet Secure Score overview UI |
| [T-0621](ISSUES_CLOSED/T-0621.md) | 2026-09-25 | Audit search, coverage, webhook, and exclusion-window entities |
| [T-0622](ISSUES_CLOSED/T-0622.md) | 2026-09-29 | Audit search worker with per-workload routing, manual search and directory audit |
| [T-0623](ISSUES_CLOSED/T-0623.md) | 2026-09-29 | Saved search CRUD, re-run, and scheduling |
| [T-0624](ISSUES_CLOSED/T-0624.md) | 2026-09-30 | Audit search coverage API |
| [T-0625](ISSUES_CLOSED/T-0625.md) | 2026-09-29 | Graph webhook subscription lifecycle, renewal, and notification dispatch |
| [T-0626](ISSUES_CLOSED/T-0626.md) | 2026-09-30 | Audit exclusion windows and scheduled-search suppression |
| [T-0627](ISSUES_CLOSED/T-0627.md) | 2026-09-30 | Manual search and saved searches UI |
| [T-0628](ISSUES_CLOSED/T-0628.md) | 2026-10-01 | Search coverage and directory audits UI |
| [T-0629](ISSUES_CLOSED/T-0629.md) | 2026-10-01 | Webhooks and exclusion windows UI |
| [T-0641](ISSUES_CLOSED/T-0641.md) | 2026-09-25 | Licence pricing and change entities, migration, and repository |
| [T-0642](ISSUES_CLOSED/T-0642.md) | 2026-09-30 | Licence consumption report API and worker |
| [T-0643](ISSUES_CLOSED/T-0643.md) | 2026-09-30 | Licence optimization (unused and overused) API |
| [T-0644](ISSUES_CLOSED/T-0644.md) | 2026-09-30 | Licence pricing API and global seed with per-tenant override |
| [T-0645](ISSUES_CLOSED/T-0645.md) | 2026-10-01 | Per-user licence assign and remove through the remediation engine |
| [T-0646](ISSUES_CLOSED/T-0646.md) | 2026-09-30 | Licence gate endpoint backed by licensing-overlay.json |
| [T-0647](ISSUES_CLOSED/T-0647.md) | 2026-10-01 | Licence report and pricing pages |
| [T-0648](ISSUES_CLOSED/T-0648.md) | 2026-10-01 | Licence optimization, gate state, and assign/remove dialogs |
| [T-0661](ISSUES_CLOSED/T-0661.md) | 2026-09-25 | DomainCheck history entity, migration, and repository |
| [T-0662](ISSUES_CLOSED/T-0662.md) | 2026-09-30 | Domain inventory API and worker |
| [T-0663](ISSUES_CLOSED/T-0663.md) | 2026-09-30 | Domain add, verify, remove, and set-default through the remediation engine |
| [T-0664](ISSUES_CLOSED/T-0664.md) | 2026-09-30 | DNS analysis worker (MX/SPF/DKIM/DMARC/MTA-STS/TLS-RPT) with selector discovery |
| [T-0665](ISSUES_CLOSED/T-0665.md) | 2026-10-01 | DNS check API with result TTL cache and domain history |
| [T-0666](ISSUES_CLOSED/T-0666.md) | 2026-10-01 | Actionable DNS recommendations |
| [T-0667](ISSUES_CLOSED/T-0667.md) | 2026-10-01 | Scheduled domain analysis and DNS change detection |
| [T-0668](ISSUES_CLOSED/T-0668.md) | 2026-10-01 | Domains page with add/verify flow |
| [T-0669](ISSUES_CLOSED/T-0669.md) | 2026-10-01 | Domain Analyser UI |
| [T-0681](ISSUES_CLOSED/T-0681.md) | 2026-10-01 | Backup and BackupConfig schema and repository |
| [T-0682](ISSUES_CLOSED/T-0682.md) | 2026-10-01 | Versioned JSON backup archive with manifest and checksum |
| [T-0683](ISSUES_CLOSED/T-0683.md) | 2026-10-01 | Instance configuration backup collection |
| [T-0684](ISSUES_CLOSED/T-0684.md) | 2026-10-01 | Tenant-scoped portal configuration backup |
| [T-0685](ISSUES_CLOSED/T-0685.md) | 2026-10-01 | Backups API: list, create, download, delete |
| [T-0686](ISSUES_CLOSED/T-0686.md) | 2026-10-01 | Restore preview: schema validation and change diff |
| [T-0687](ISSUES_CLOSED/T-0687.md) | 2026-10-01 | Restore apply with rollback, pre-restore backup, and audit |
| [T-0688](ISSUES_CLOSED/T-0688.md) | 2026-10-01 | Retention pruning, replication, and backup settings API |
| [T-0689](ISSUES_CLOSED/T-0689.md) | 2026-10-01 | Backups page, restore wizard, and backup settings UI |
| [T-0701](ISSUES_CLOSED/T-0701.md) | 2026-09-30 | Pack catalog derived from module framework JSONs and shared scoring |
| [T-0702](ISSUES_CLOSED/T-0702.md) | 2026-09-30 | TestPack and TestRun schema and repository |
| [T-0703](ISSUES_CLOSED/T-0703.md) | 2026-10-01 | Pack run service and API (list packs, run, get report) |
| [T-0704](ISSUES_CLOSED/T-0704.md) | 2026-10-01 | CustomTest and immutable CustomTestVersion schema and repository |
| [T-0705](ISSUES_CLOSED/T-0705.md) | 2026-10-01 | Custom-test parameter schema and validation |
| [T-0706](ISSUES_CLOSED/T-0706.md) | 2026-10-01 | Custom test CRUD, versions, and enable/disable API |
| [T-0707](ISSUES_CLOSED/T-0707.md) | 2026-10-01 | Sandboxed custom-test dry-run/run and markdown output rendering |
| [T-0708](ISSUES_CLOSED/T-0708.md) | 2026-10-01 | Custom-test failure alert hand-off |
| [T-0709](ISSUES_CLOSED/T-0709.md) | 2026-10-01 | Compliance Test Packs and Custom Tests UI |
| [T-0721](ISSUES_CLOSED/T-0721.md) | 2026-09-30 | Typed application settings schema and AppSetting repository |
| [T-0722](ISSUES_CLOSED/T-0722.md) | 2026-10-01 | Application settings API (GET/PUT) with audit |
| [T-0723](ISSUES_CLOSED/T-0723.md) | 2026-09-25 | Branding schema, repository, and upload validation |
| [T-0724](ISSUES_CLOSED/T-0724.md) | 2026-09-30 | Branding API (GET/PUT), asset upload, and live preview |
| [T-0725](ISSUES_CLOSED/T-0725.md) | 2026-09-30 | Feature flag schema, repository, API, and enforcement seam |
| [T-0726](ISSUES_CLOSED/T-0726.md) | 2026-09-30 | User preferences schema, repository, and API |
| [T-0727](ISSUES_CLOSED/T-0727.md) | 2026-09-30 | Logbook and diagnostics API |
| [T-0728](ISSUES_CLOSED/T-0728.md) | 2026-10-01 | Application Settings, Features, and Preferences UI |
| [T-0729](ISSUES_CLOSED/T-0729.md) | 2026-10-01 | Branding page with live preview, Logbook, and Diagnostics UI |
| [T-0741](ISSUES_CLOSED/T-0741.md) | 2026-09-24 | RBAC entities, migration, and base-role presets |
| [T-0742](ISSUES_CLOSED/T-0742.md) | 2026-09-25 | Endpoint permission registry and completeness test |
| [T-0743](ISSUES_CLOSED/T-0743.md) | 2026-09-25 | Test-PortalAccess include/exclude resolution |
| [T-0744](ISSUES_CLOSED/T-0744.md) | 2026-09-30 | Portal users CRUD, base-role assignment, and /v1/me |
| [T-0745](ISSUES_CLOSED/T-0745.md) | 2026-09-30 | Custom roles CRUD with include/exclude patterns |
| [T-0746](ISSUES_CLOSED/T-0746.md) | 2026-09-30 | UserScope tenant/group scoping and intersection enforcement |
| [T-0747](ISSUES_CLOSED/T-0747.md) | 2026-09-25 | API client CRUD, secret hashing, and rotation |
| [T-0748](ISSUES_CLOSED/T-0748.md) | 2026-09-25 | API client client_credentials authentication and IP allow-list |
| [T-0749](ISSUES_CLOSED/T-0749.md) | 2026-09-30 | Per-client rate limiting (100 req / 10 s default) |
| [T-0750](ISSUES_CLOSED/T-0750.md) | 2026-10-01 | Access audit of every allow/deny and /v1/access/check |
| [T-0751](ISSUES_CLOSED/T-0751.md) | 2026-10-01 | OpenAPI 3.1 publication at /openapi.json |
| [T-0752](ISSUES_CLOSED/T-0752.md) | 2026-09-30 | Portal Users page and nav/action permission filtering |
| [T-0753](ISSUES_CLOSED/T-0753.md) | 2026-09-30 | Roles page with pattern editor and API Clients page |
| [T-0761](ISSUES_CLOSED/T-0761.md) | 2026-09-25 | Template library entities, migration, and repository |
| [T-0762](ISSUES_CLOSED/T-0762.md) | 2026-09-30 | Local template library API and page |
| [T-0763](ISSUES_CLOSED/T-0763.md) | 2026-10-01 | Community template repos API and Catalog page |
| [T-0764](ISSUES_CLOSED/T-0764.md) | 2026-10-01 | Community template trust model (signed/reviewed bundles, admin opt-in) |
| [T-0765](ISSUES_CLOSED/T-0765.md) | 2026-09-30 | Clone template into a tenant via the EPIC-006 plan path |
| [T-0766](ISSUES_CLOSED/T-0766.md) | 2026-10-01 | Template package manager with versioned JSON bundle format |
| [T-0767](ISSUES_CLOSED/T-0767.md) | 2026-10-01 | Save template to GitHub (opt-in, deferred behind the EPIC-041 GitHub integration |
| [T-0781](ISSUES_CLOSED/T-0781.md) | 2026-09-30 | Graph Explorer request execution API |
| [T-0782](ISSUES_CLOSED/T-0782.md) | 2026-10-01 | Graph Explorer page (request editor and response viewer) |
| [T-0783](ISSUES_CLOSED/T-0783.md) | 2026-10-01 | Graph presets persistence and CRUD API |
| [T-0784](ISSUES_CLOSED/T-0784.md) | 2026-10-01 | Graph Explorer preset list UI |
| [T-0785](ISSUES_CLOSED/T-0785.md) | 2026-10-01 | Tenant lookup API and page |
| [T-0786](ISSUES_CLOSED/T-0786.md) | 2026-09-30 | Application approval (consent requests) API and page |
| [T-0787](ISSUES_CLOSED/T-0787.md) | 2026-10-01 | GeoIP database lookup and individual domain check |
| [T-0788](ISSUES_CLOSED/T-0788.md) | 2026-10-01 | Breach lookup provider seam (deferred to EPIC-041) |
| [T-0801](ISSUES_CLOSED/T-0801.md) | 2026-10-01 | Integration framework and config store |
| [T-0802](ISSUES_CLOSED/T-0802.md) | 2026-10-01 | GitHub integration adapter (opt-in for EPIC-039) |
| [T-0803](ISSUES_CLOSED/T-0803.md) | 2026-10-01 | SIEM export (webhook-first) |
| [T-0804](ISSUES_CLOSED/T-0804.md) | 2026-10-01 | PSA/RMM vendor adapter (deferred) |
| [T-0805](ISSUES_CLOSED/T-0805.md) | 2026-10-01 | CSP licensing adapter (deferred) |
| [T-0806](ISSUES_CLOSED/T-0806.md) | 2026-10-01 | Copilot settings with standards-style apply |
| [T-0807](ISSUES_CLOSED/T-0807.md) | 2026-10-01 | Shadow AI discovery (Defender for Cloud Apps first) |
| [T-0808](ISSUES_CLOSED/T-0808.md) | 2026-10-01 | Integrations page (config, test, sync status) |
| [T-0809](ISSUES_CLOSED/T-0809.md) | 2026-09-26 | Baseline alignment: stage progress and run events |
| [T-0810](ISSUES_CLOSED/T-0810.md) | 2026-09-26 | Assignment filters and policy compare pages |
| [T-0811](ISSUES_CLOSED/T-0811.md) | 2026-09-26 | Request pipeline: JSON bodies and caller resolution |
| [T-0812](ISSUES_CLOSED/T-0812.md) | 2026-09-26 | Apply the Intune policy list filters in the worker |
| [T-0813](ISSUES_CLOSED/T-0813.md) | 2026-09-26 | Define ErrorCodes.forbidden and ErrorCodes.notFound |
| [T-0814](ISSUES_CLOSED/T-0814.md) | 2026-09-30 | Verify EPIC-016 Graph calls against a live tenant |
| [T-0815](ISSUES_CLOSED/T-0815.md) | 2026-09-26 | Feature worker runner on the job supervisor |
| [T-0816](ISSUES_CLOSED/T-0816.md) | 2026-09-26 | Align route permission strings with the EPIC-038 taxonomy |
| [T-0817](ISSUES_CLOSED/T-0817.md) | 2026-09-26 | Composition root core: app, authorization, and self-contained routes |
| [T-0818](ISSUES_CLOSED/T-0818.md) | 2026-09-26 | Mount the Identity routes with worker-backed providers |
| [T-0819](ISSUES_CLOSED/T-0819.md) | 2026-09-26 | Mount the Groups and Conditional Access routes with worker-backed providers |
| [T-0820](ISSUES_CLOSED/T-0820.md) | 2026-09-26 | Mount the Intune and devices routes with worker-backed providers |
| [T-0821](ISSUES_CLOSED/T-0821.md) | 2026-09-26 | Mount the Runs and progress routes on real storage |
| [T-0822](ISSUES_CLOSED/T-0822.md) | 2026-09-26 | Mount the Tenants and onboarding routes on real storage |
| [T-0823](ISSUES_CLOSED/T-0823.md) | 2026-09-26 | Mount the Dashboards and reports routes on real storage |
| [T-0824](ISSUES_CLOSED/T-0824.md) | 2026-09-27 | Mount the Remediation, schedules, and scripts routes on real storage |
| [T-0825](ISSUES_CLOSED/T-0825.md) | 2026-09-27 | Mount the Standards, drift, and baselines routes on real storage |
| [T-0826](ISSUES_CLOSED/T-0826.md) | 2026-09-26 | Feature workers connect to their tenant |
| [T-0827](ISSUES_CLOSED/T-0827.md) | 2026-10-01 | Persistent backend for client-secret and PFX credentials |
| [T-0828](ISSUES_CLOSED/T-0828.md) | 2026-10-01 | Tenant license inventory for SKU-filtered tenant groups |
| [T-0829](ISSUES_CLOSED/T-0829.md) | 2026-09-26 | Load a policy's settings into the editor |
| [T-0830](ISSUES_CLOSED/T-0830.md) | 2026-10-01 | Merge Entra directory audits into CA change history |
| [T-0831](ISSUES_CLOSED/T-0831.md) | 2026-10-01 | PIM request approval is not connected to Entra |
| [T-0832](ISSUES_CLOSED/T-0832.md) | 2026-10-01 | Stream run progress instead of buffering it |
| [T-0833](ISSUES_CLOSED/T-0833.md) | 2026-09-27 | Record findings and summary counts from a finished run |
| [T-0834](ISSUES_CLOSED/T-0834.md) | 2026-09-30 | Remove the superseded EPIC-001 run routes |
| [T-0835](ISSUES_CLOSED/T-0835.md) | 2026-09-30 | Build and render generated reports |
| [T-0836](ISSUES_CLOSED/T-0836.md) | 2026-09-27 | Dispatch queued jobs to the worker for their type |
| [T-0837](ISSUES_CLOSED/T-0837.md) | 2026-10-01 | Run custom scripts in the sandbox |
| [T-0838](ISSUES_CLOSED/T-0838.md) | 2026-09-30 | Run remediation apply jobs and store their results |
| [T-0839](ISSUES_CLOSED/T-0839.md) | 2026-10-01 | Give remediation verify a worker entrypoint |
| [T-0840](ISSUES_CLOSED/T-0840.md) | 2026-10-01 | Run scheduled jobs: run-now, the scheduler tick, and run records |
| [T-0841](ISSUES_CLOSED/T-0841.md) | 2026-10-01 | Run standards, drift, and baseline jobs |
| [T-0842](ISSUES_CLOSED/T-0842.md) | 2026-09-28 | App package ingest and signed download routes |
| [T-0843](ISSUES_CLOSED/T-0843.md) | 2026-09-28 | Application row actions: assignment page, update, delete, clone to template |
| [T-0844](ISSUES_CLOSED/T-0844.md) | 2026-09-28 | Mount the EPIC-017 routes and add the Intune Apps nav |
| [T-0845](ISSUES_CLOSED/T-0845.md) | 2026-09-28 | Deploy, edit, and assign Autopilot deployment profiles |
| [T-0846](ISSUES_CLOSED/T-0846.md) | 2026-09-28 | Application templates, Autopilot, and enrollment pages |
| [T-0847](ISSUES_CLOSED/T-0847.md) | 2026-09-30 | Verify EPIC-017 Graph calls against a live tenant |
| [T-0848](ISSUES_CLOSED/T-0848.md) | 2026-10-01 | Verify EPIC-018 Graph calls against a live tenant |
| [T-0850](ISSUES_CLOSED/T-0850.md) | 2026-10-04 | Mount and deliver EPIC-020 Mailboxes routes with real storage |
| [T-0855](ISSUES_CLOSED/T-0855.md) | 2026-10-04 | Mount and deliver EPIC-025 SharePoint & OneDrive routes and UI |
| [T-0860](ISSUES_CLOSED/T-0860.md) | 2026-10-04 | Mount EPIC-030 Purview routes and add missing compliance-templates endpoint |
| [T-0868](ISSUES_CLOSED/T-0868.md) | 2026-10-04 | Mount EPIC-038 RBAC, Portal Users & API Clients routes |
| [T-0871](ISSUES_CLOSED/T-0871.md) | 2026-10-04 | Destructive device actions are shadowed and unreachable |
| [T-0872](ISSUES_CLOSED/T-0872.md) | 2026-10-04 | MFA reset web client path does not match the BFF route |
| [T-0873](ISSUES_CLOSED/T-0873.md) | 2026-10-04 | DELETE /v1/scripts/:id always returns 501 |
| [T-0882](ISSUES_CLOSED/T-0882.md) | 2026-10-04 | MFA report actions are placeholders and dialogs are orphaned |
| [T-0883](ISSUES_CLOSED/T-0883.md) | 2026-10-05 | Groups row actions are broken or no-ops |
| [T-0886](ISSUES_CLOSED/T-0886.md) | 2026-10-04 | Device actions and BitLocker/LAPS reveal UI are not wired |
| [T-0888](ISSUES_CLOSED/T-0888.md) | 2026-10-04 | Remove fabricated sample data from the test-packs and custom-tests pages |
| [T-0889](ISSUES_CLOSED/T-0889.md) | 2026-10-04 | Remove the default custom-test dispatcher that fabricates a Pass result |
| [T-0890](ISSUES_CLOSED/T-0890.md) | 2026-10-04 | Implement or remove the Invoke-M365Remediation module stub |
| [T-0893](ISSUES_CLOSED/T-0893.md) | 2026-10-05 | RBAC registry and permission taxonomy cover the newly mounted Purview, SharePoin |
| [T-0895](ISSUES_CLOSED/T-0895.md) | 2026-10-05 | Mailbox rule recipients are mangled and the Mailboxes list ignores paging |
| [T-0897](ISSUES_CLOSED/T-0897.md) | 2026-10-05 | Workers use an invalid `$Var?` string interpolation in Graph URLs |
| [T-0898](ISSUES_CLOSED/T-0898.md) | 2026-10-05 | Test runs write generated files into portal/bff/data/artifacts and one report is |
| [T-0914](ISSUES_CLOSED/T-0914.md) | 2026-11-18 | In-portal tenant onboarding fails on Windows |
| [T-0899](ISSUES_CLOSED/T-0899.md) | 2026-11-22 | /v1/api-clients CRUD and rotate-secret perform no authorization check |
| [T-0906](ISSUES_CLOSED/T-0906.md) | 2026-11-22 | Clean up global stub functions in Pester test files |
| [T-0907](ISSUES_CLOSED/T-0907.md) | 2026-11-22 | Fix pre-existing PowerShell lint findings in Invoke-DomainAction and Linux-only tests |
| [T-0908](ISSUES_CLOSED/T-0908.md) | 2026-11-22 | Resolve macos-latest CI smoke job runner-quota cancellations |
| [T-0913](ISSUES_CLOSED/T-0913.md) | 2026-11-22 | CI does not build or test the portal |
| [T-0943](ISSUES_CLOSED/T-0943.md) | 2026-11-28 | Run progress never receives live section events, so the bar is static and shows no step counts |
| [T-0947](ISSUES_CLOSED/T-0947.md) | 2026-11-28 | An onboarded tenant is named after the app registration |
| [T-0948](ISSUES_CLOSED/T-0948.md) | 2026-11-28 | SOC2 Graph failures report the request URL but not the HTTP status or reason |
| [T-0950](ISSUES_CLOSED/T-0950.md) | 2026-11-28 | A single-item Graph result unrolls to a hashtable, so counts and indexing are wrong |
| [T-0951](ISSUES_CLOSED/T-0951.md) | 2026-11-28 | ENTRA-DEVICE-004 always passes because it reads a property Graph does not return |
| [T-0954](ISSUES_CLOSED/T-0954.md) | 2026-11-28 | COMPLIANCE-DLP-001 counts simulation-mode DLP policies as enabled |
| [T-0956](ISSUES_CLOSED/T-0956.md) | 2026-11-28 | Status and wording fixes from the live result validation |
| [T-0958](ISSUES_CLOSED/T-0958.md) | 2026-11-24 | The exchange write group assigns Security Operator instead of a Purview role |
