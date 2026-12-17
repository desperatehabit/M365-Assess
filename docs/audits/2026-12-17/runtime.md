# M365-Assess portal: runtime sweep (headless Chrome)

Audit date 2026-12-17. Every `portal/web/src/app/**/page.tsx` route was loaded in a real browser. For each one the sweep recorded what rendered, console errors, uncaught exceptions, every `/v1` call (status and duration) and a screenshot. Tenant names, domains, UPNs and SharePoint hostnames are redacted. Ids are shown as `<tenantId>`, `<clientId>`, `<siteId>` and similar.

## Environment

- **Web:** the user's running Next.js 16.3.6 dev server on :3000, serving the working tree at `main` @ `3df2ef98`, clean. It runs in dev mode with React StrictMode, so most effects fire twice and many reads are sent twice (see RUN-03).
- **BFF:** a separate BFF started from the current `portal/bff/dist` on 127.0.0.1:8081. `dist` was checked against `src` and no source file is newer. It ran with `M365_BFF_DEV_IDENTITY=admin` and `M365_BFF_STORAGE_PATH` set to a scratch copy of the DB. The copy was made with `VACUUM INTO` from `portal/.dev-data/portal.db`, and `artifacts/` was copied alongside it.
  - In the copy, `system_timer_state.nextRunAt` was pushed to 2027 so the overdue timers (standards, drift, webhooks, cleanup, secure-score and others) did not fire against live tenants during the sweep.
  - The user's 8080 BFF was never called.
- **Browser:** Chrome `--headless=new` at 1440×900 over raw CDP, using a dependency-free script (`runtime/sweep.mjs`).
  - localStorage was set to: `m365_assess_mode=dark`, `m365_assess_theme=console`, `m365_assess_current_tenant=<tenantId>` (the onboarded test tenant, `*.onmicrosoft.com`), `m365_assess_current_client=cli_<tenantId>`. Demo mode was off.
  - `Fetch.enable` on `http://localhost:3000/v1/*` rewrote every call to `http://127.0.0.1:8081/v1/*`.
- **Procedure:** pages were visited one at a time.
  - Wait for `load`, then for `/v1` idle (1.5 s quiet, capped at 10 s), then screenshot and probe.
  - If calls were still in flight, wait up to another 35 s for them to settle, then take a `--settled` screenshot. This stops the next page queueing behind them in the BFF's FIFO worker pool.
  - No write buttons were clicked.
- **Live reads:** the worker-backed pages made real reads (Graph, EXO, Purview) against the **test tenant only**.
- **Coverage:** 186 page files plus 1 control route (an unknown path) = 187 loads.
  - **Static routes:** all 161 loaded.
  - **Dynamic routes:** 20 of 25 loaded with real ids taken from list responses or the DB copy:
    - clients, dashboard, secure-score, tenants
    - run, framework `cis-controls-v8`
    - baseline `builtin-baseline-identity-baseline`, standard `builtin-standard-identity`
    - test-pack `cis`, scheduler `system-standards`
    - mailbox, group (bulk/edit), Intune compliance policy, CA policy, user
    - SharePoint site ×4
  - **Placeholder ids:** 5 routes had no real object in the test tenant, so they were loaded with a placeholder id to exercise their error handling. They are `incidents/[incidentId]` (incident list is 403), `intune/devices/[deviceId]` (0 devices) and `teams/[id]`, `teams/[id]/edit`, `teams/[id]/members` (0 teams).
- **Cleanup:** the second BFF (and its pwsh worker hosts) and Chrome were stopped. The repo is unchanged (`git status` clean).

**Headline:**
- No page crashed to an error boundary or a blank screen. All 187 loads produced shell and content.
- 36 loads were **Partial**: a failed or hung `/v1` call, or wrong or stale data on screen.
- 1 load opened the Next dev overlay, for a console error about duplicate React keys.
- 27 distinct `/v1` failures were found: 1×400, 5×404, 2×501, 19×502.
- Some of the 502s are test-tenant licensing conditions, not portal bugs: Defender XDR not provisioned, and Graph 403 on external users. They are marked as such.

## Route table

Render values:
- **OK:** the page rendered its content.
- **Partial:** the page rendered, but a `/v1` call failed or hung, or the data on screen is wrong or stale.
- **OK (dev overlay):** rendered, but the Next dev overlay opened.
- **404 (expected):** the control route.

Some "Failed" words in the page text are only filter labels; those pages were reviewed and left as OK. Console errors exclude the browser's own "Failed to load resource" lines, which match the failed calls listed.

| # | Route | Render | Console errors | Failed /v1 calls (path → status) | Notes |
|---|---|---|---|---|---|
| 1 | `/` | OK | 0 | — | Fleet: Secure Score column = Compliance column for every tenant (RUN-01). |
| 2 | `advanced/diagnostics` | OK | 0 | — | Breadcrumb reads 'CIPP → Advanced → Diagnostics' (RUN-13). |
| 3 | `alerts` | Partial | 0 | /v1/tenants/:id/alerts → 502 | Alert list fails: Defender XDR not provisioned in test tenant (403 surfaced as 502). Rest of page renders. |
| 4 | `api-clients` | OK | 0 | — | Empty state: No API clients registered. |
| 5 | `api-docs` | OK | 0 | — | Breadcrumb reads 'CIPP → Advanced → API Docs' (RUN-13). |
| 6 | `audit-logs/coverage` | OK | 0 | — |  |
| 7 | `audit-logs/directory` | OK | 0 | — |  |
| 8 | `audit-logs/exclusion-windows` | OK | 0 | — | Empty state: No exclusion windows yet. |
| 9 | `audit-logs/manual` | OK | 0 | — |  |
| 10 | `audit-logs/searches` | OK | 0 | — | Empty state: No saved searches yet. |
| 11 | `audit-logs/webhooks` | OK | 0 | — | Empty state: No webhook subscriptions yet. |
| 12 | `auth-methods` | OK | 0 | — |  |
| 13 | `backup` | OK | 0 | — | Empty state: No backups found. |
| 14 | `backup/settings` | OK | 0 | — | Empty state: No schedule |
| 15 | `baselines` | OK | 0 | — |  |
| 16 | `catalog` | OK | 0 | — | Empty state: No community repositories yet. Use `Add repo` to index one. |
| 17 | `cis-benchmark` | OK | 0 | — |  |
| 18 | `clients` | OK | 0 | — |  |
| 19 | `clients/new` | OK | 0 | — |  |
| 20 | `compliance/dlp` | Partial | 0 | /v1/tenants/:id/purview/dlp → 502 | Dev double-fetch: 1st call 200, 2nd 502 (Purview connect could not resolve initial domain). Error banner AND list shown together (RUN-03). Sequential retry = 200. |
| 21 | `compliance/labels` | OK | 0 | — |  |
| 22 | `compliance/retention` | Partial | 0 | /v1/tenants/:id/purview/retention → 502 | Both calls 502 in browser (same Purview connect error); sequential curl = 200 empty list (RUN-03). |
| 23 | `compliance/safelinks` | OK | 0 | — |  |
| 24 | `compliance/sits` | OK | 0 | — |  |
| 25 | `compliance/templates` | OK | 0 | — | Empty state: No templates found for this area. |
| 26 | `copilot/settings` | Partial | 0 | /v1/tenants/:id/copilot/settings → 404 | Shows 'Coming Soon … parked'; still calls unrouted GET (RUN-05). |
| 27 | `copilot/shadow-ai` | Partial | 0 | /v1/tenants/:id/shadow-ai → 404 | Shows 'Coming Soon … parked'; still calls unrouted GET (RUN-05). |
| 28 | `custom-tests` | OK | 0 | — | Empty state: No custom tests found. Click "+ New Custom Test" to author one. |
| 29 | `dashboard` | OK | 0 | — |  |
| 30 | `dashboard/custom` | Partial | 0 | — | Defaults to a different tenant than the selected client/tenant; auth-method % up to 1086%, synthetic admin-MFA % (RUN-01, RUN-12). |
| 31 | `devices/agents` | OK | 0 | — | Empty state: No portal agents enrolled for this tenant yet. / No signed release published. |
| 32 | `devices/all` | OK | 0 | — | Empty state: No unified fleet devices recorded yet. Register a device manually, sync an RMM/Network connection, or enrol a Portal Agent. |
| 33 | `devices/network` | OK | 0 | — | Empty state: No network, wireless, or hypervisor devices recorded yet. Connect Auvik/NinjaOne or add a manual device above. |
| 34 | `diagnostics` | OK | 0 | — | Breadcrumb reads 'CIPP → Advanced → Diagnostics' (RUN-13). |
| 35 | `domains` | Partial | 0 | /v1/tenants/:id/domains → 502 | 'Authentication needed. Please call Connect-MgGraph' (RUN-03); retry returns a domain row with empty name. |
| 36 | `domains/analyser` | OK | 0 | — |  |
| 37 | `drift` | OK | 0 | — | Empty state: No deviations match the current filters. |
| 38 | `drift/report` | OK | 0 | — | Empty state: No drift report available for this tenant yet. |
| 39 | `email/allow-block` | OK | 0 | — | Empty state: No allow/block entries found. |
| 40 | `email/contact-templates` | OK | 0 | — | Empty state: No contact templates found. |
| 41 | `email/contacts` | Partial | 0 | /v1/tenants/:id/contacts → 502 | Worker param error 'Properties'; page also shows 'No contacts found' under the error (RUN-04). |
| 42 | `email/mailboxes` | OK | 0 | — |  |
| 43 | `email/mailboxes/deleted` | Partial | 0 | /v1/tenants/:id/deleted-mailboxes → 502 | Worker: invalid property WhenDeleted (RUN-04). |
| 44 | `email/mailboxes/permissions` | OK | 0 | — |  |
| 45 | `email/mailboxes/reports` | OK | 0 | — |  |
| 46 | `email/mailboxes/retention` | Partial | 0 | /v1/tenants/:id/retention/tags → 501 | Tags read returns 501 'no worker backs the read' (RUN-06). |
| 47 | `email/mailboxes/rules` | OK | 0 | — | Empty state: No inbox rules. |
| 48 | `email/mailboxes/vacation` | OK | 0 | — | Empty state: No vacation schedules. |
| 49 | `email/quarantine` | OK | 0 | — | Empty state: No quarantined messages found. |
| 50 | `email/resources` | Partial | 0 | /v1/tenants/:id/resources/rooms → 502 | Worker: invalid property Capacity (RUN-04). |
| 51 | `email/spamfilter` | OK | 0 | — |  |
| 52 | `email/spamfilter/templates` | OK | 0 | — | Empty state: No filter templates found. |
| 53 | `email/transport/connector-templates` | OK | 0 | — | Empty state: No connector templates found. |
| 54 | `email/transport/connectors` | OK | 0 | — | Empty state: No connectors found. |
| 55 | `email/transport/rule-templates` | OK | 0 | — | Empty state: No transport rule templates found. |
| 56 | `email/transport/rules` | Partial | 0 | /v1/tenants/:id/transport-rules → 502 | Worker: 'unsupported schemaVersion:' (empty) (RUN-04). |
| 57 | `evidence` | OK | 0 | — | Empty state: No evidence artifacts stored yet. Click Collect from runs to capture snapshots from recent assessments, or Upload evidence to store manual a |
| 58 | `frameworks` | OK | 0 | — | Renders 15 frameworks; per-framework % conflicts with run Framework Rollup (RUN-11). |
| 59 | `frameworks/coverage-gaps` | OK | 0 | — | Empty state: No clients configured with Linux servers |
| 60 | `frameworks/fleet` | OK | 0 | — |  |
| 61 | `gdap` | Partial | 0 | /v1/gdap/relationships → 404 | GDAP not-configured card renders; GET /v1/gdap/relationships has no route (RUN-05). |
| 62 | `identity/group-templates` | OK | 0 | — | Empty state: No templates created yet |
| 63 | `identity/groups` | OK | 0 | — |  |
| 64 | `identity/groups/new` | OK | 0 | — |  |
| 65 | `identity/groups/usage` | Partial | 0 | /v1/tenants/:id/groups/usage → 502 | Graph 400 'Only one property can be expanded' (RUN-04). |
| 66 | `incidents` | Partial | 0 | /v1/tenants/:id/incidents → 502 | Defender XDR not provisioned (tenant condition). |
| 67 | `integrations` | Partial | 0 | /v1/integrations → 404 | Shows 'Coming Soon'; GET /v1/integrations has no route (RUN-05). |
| 68 | `intune/applications` | OK | 0 | — | Empty state: No applications found. |
| 69 | `intune/applications/assign` | OK | 0 | — | Only 'Choose an app to assign from Applications' — low-contrast grey chip link. |
| 70 | `intune/applications/queue` | OK | 0 | — | Empty state: No uploads in the queue. |
| 71 | `intune/applications/templates` | OK | 0 | — | Empty state: No application templates yet. Create one here or use Clone to template on the Applications page. |
| 72 | `intune/applications/upload` | OK | 0 | — |  |
| 73 | `intune/assignment-filters` | OK | 0 | — | Empty state: No assignment filters. |
| 74 | `intune/autopilot` | OK | 0 | — | Empty state: No Autopilot devices match. |
| 75 | `intune/autopilot/add` | OK | 0 | — |  |
| 76 | `intune/autopilot/profiles` | OK | 0 | — | Empty state: No deployment profiles in this tenant. |
| 77 | `intune/cis-baselines` | OK | 0 | — | Empty state: No baseline packages imported yet. |
| 78 | `intune/devices` | OK | 0 | — | Empty state: No devices found. |
| 79 | `intune/enrollment` | OK | 0 | — | Empty state: No enrollment tokens. / No enrollment profiles. |
| 80 | `intune/policies/app-protection` | Partial | 0 | /v1/tenants/:id/intune/app-protection → 501 | 501 'kind app-protection not yet supported' shown as red error (RUN-06). |
| 81 | `intune/policies/compare` | OK | 0 | — | Empty state: No policies found |
| 82 | `intune/policies/compliance` | OK | 0 | — |  |
| 83 | `intune/policies/configuration` | OK | 0 | — | Empty state: No configuration policies found. |
| 84 | `intune/reusable-settings` | OK | 0 | — | Empty state: No reusable setting templates yet. Add one to sync it into the tenant. / No reusable settings are live in this tenant. |
| 85 | `intune/status` | OK | 0 | — | Empty state: No devices match. |
| 86 | `intune/templates` | OK | 0 | — | Empty state: No policy templates found. Use “Clone to template” on a policy to create one. |
| 87 | `jit-admins` | OK | 0 | — | Empty state: No JIT grants for this tenant. |
| 88 | `logbook` | OK | 0 | — |  |
| 89 | `mfa-report` | OK | 0 | — |  |
| 90 | `offboarding` | OK | 0 | — | Empty state: No jobs match this filter. |
| 91 | `onedrive` | OK | 0 | — |  |
| 92 | `poam` | OK | 0 | — | Empty state: No POA&M items found. Click Propose from failing controls to open items automatically. |
| 93 | `policies` | OK | 0 | — | Empty state: No policies yet. Click Generate starter set to create all 20 MSP policy drafts pre-filled with this client's Environment Profile variables. |
| 94 | `portal-users` | OK | 0 | — |  |
| 95 | `preferences` | OK | 0 | — |  |
| 96 | `remediation` | OK | 0 | — | Empty state: No break-glass emergency access account detected |
| 97 | `remediation/history` | OK | 0 | — |  |
| 98 | `reports` | OK | 0 | — | Empty state: No reports generated yet. |
| 99 | `reports/builder` | OK | 0 | — |  |
| 100 | `roles` | OK | 0 | — |  |
| 101 | `runs` | OK | 0 | — |  |
| 102 | `runs/new` | OK | 0 | — | Empty state: No saved templates yet. Finish a selection and save it on the review step. |
| 103 | `scheduler` | OK | 0 | — | Empty state: No scheduled tasks match the current filters. |
| 104 | `scripts` | OK | 0 | — | Empty state: No custom scripts yet. |
| 105 | `secure-score` | OK | 0 | — |  |
| 106 | `security/defender` | OK (dev overlay) | 4 | — | Renders; Next dev overlay opens for duplicate React key DEFENDER-ANTIMALWARE-001 / DEFENDER-ANTIPHISH-001 (RUN-10). |
| 107 | `security/defender/cve` | OK | 0 | — | Empty state: No CVE exceptions. Use Add exception to suppress a CVE until its expiry. |
| 108 | `security/defender/onboarding` | Partial | 0 | /v1/tenants/:id/defender/mde-onboarding → 502 | Graph 400 'Resource not found for segment mdeOnboardingState' (RUN-04). |
| 109 | `security/defender/setup` | OK | 0 | — |  |
| 110 | `security/defender/vulnerabilities` | Partial | 0 | /v1/tenants/:id/defender/vulnerabilities → 502 | Graph 400 'Resource not found for segment vulnerabilities' (RUN-04). |
| 111 | `settings` | OK | 0 | — |  |
| 112 | `settings/branding` | Partial | 0 | /v1/branding/preview → 400 | Live preview POST 400 "branding has an unknown field 'updatedAt'"; colour inputs render as thin bars (RUN-09). |
| 113 | `settings/features` | OK | 0 | — |  |
| 114 | `settings/notifications` | OK | 0 | — |  |
| 115 | `sharepoint/recycle-bin` | OK | 0 | — |  |
| 116 | `sharepoint/sites` | OK | 0 | — |  |
| 117 | `sharepoint/templates` | OK | 0 | — | Empty state: No SharePoint templates created yet. Create a template to reuse site configuration across tenants. |
| 118 | `sharing` | OK | 0 | — | Empty state: No sharing links found. |
| 119 | `sharing/external-users` | Partial | 0 | /v1/tenants/:id/sharing/external-users → 502 | Graph 403 accessDenied (permission gap). |
| 120 | `sharing/mailbox-permissions` | OK | 0 | — |  |
| 121 | `sharing/permissions` | OK | 0 | — | Empty state: No permissions found. |
| 122 | `ssp` | OK | 0 | — |  |
| 123 | `standards` | OK | 0 | — |  |
| 124 | `standards/alignment` | OK | 0 | — | Empty state: No standards match. |
| 125 | `teams` | OK | 0 | — | Empty state: No teams match the current filters. |
| 126 | `teams/activity` | OK | 0 | — | Empty state: No team activity recorded in this period. |
| 127 | `teams/lis` | Partial | 0 | /v1/tenants/:id/teams/lis → 502 | Graph 400 'Resource not found for segment lis' (RUN-04). |
| 128 | `teams/new` | OK | 0 | — | Empty state: No template |
| 129 | `teams/voice` | OK | 0 | — | Empty state: No phone numbers. |
| 130 | `templates` | OK | 0 | — | Empty state: No templates match the current selection. |
| 131 | `templates/package` | OK | 0 | — | Empty state: No template packages have been imported yet. |
| 132 | `tenant-administration/alerts` | OK | 0 | — |  |
| 133 | `tenant-administration/alerts/builder` | OK | 0 | — |  |
| 134 | `tenant-groups` | OK | 0 | — | Empty state: No tenant groups found. Click "Create Group" to add one. |
| 135 | `tenant/conditional-access/coverage` | Partial | 0 | /v1/tenants/:id/ca/history → 502 | ca/history 502 in browser (concurrent call); sequential curl = 200 (RUN-03). |
| 136 | `tenant/conditional-access/named-locations` | OK | 0 | — | Empty state: No named locations yet. Add one to use it in a Conditional Access policy. |
| 137 | `tenant/conditional-access/policies` | OK | 0 | — |  |
| 138 | `tenant/conditional-access/report-only` | Partial | 0 | /v1/tenants/:id/ca/report-only → pending >45 s | ca/report-only never returns (>170 s, worker timeout 300 s); page stuck 'Loading…' and blocks both pool slots (RUN-07). |
| 139 | `tenant/conditional-access/templates` | OK | 0 | — | Empty state: No CA templates found. |
| 140 | `tenant/reports/license` | OK | 0 | — | Empty state: no pricing	View usersAssignUnassign |
| 141 | `tenant/reports/license/optimization` | Partial | 0 | /v1/tenants/:id/licenses/optimization → pending >45 s | Queued behind report-only jobs; still pending after 45 s. Standalone call = 200 in 2.4 s (RUN-07). |
| 142 | `tenant/reports/license/pricing` | OK | 0 | — | Empty state: No licence pricing is set. |
| 143 | `tenants` | Partial | 0 | — | Every tenant shows Credential 'Missing' and Last run 'Never' despite credentials and runs existing (RUN-08). |
| 144 | `tenants/new` | OK | 0 | — |  |
| 145 | `test-packs` | OK | 0 | — |  |
| 146 | `tools/app-approval` | OK | 0 | — | Empty state: No pending consent requests. |
| 147 | `tools/breach-lookup` | OK | 0 | — |  |
| 148 | `tools/domain-check` | OK | 0 | — | Breadcrumb reads 'CIPP → Tools → …' (RUN-13). |
| 149 | `tools/email/encryption` | Partial | 0 | /v1/tenants//mail/encryption → 404 | Fetches /v1/tenants//mail/encryption before tenant hydrates; stale 404 error stays after the real 200 (RUN-02). |
| 150 | `tools/email/historical-search` | OK | 0 | — |  |
| 151 | `tools/email/mailbox-restores` | OK | 0 | — | Empty state: No restores have been started in this session. |
| 152 | `tools/email/message-trace` | OK | 0 | — |  |
| 153 | `tools/email/message-viewer` | OK | 0 | — |  |
| 154 | `tools/graph-explorer` | OK | 0 | — | Empty state: No saved presets yet. Run a request and add it to reuse it later. |
| 155 | `tools/ip-database` | OK | 0 | — | Breadcrumb reads 'CIPP → …' (RUN-13). |
| 156 | `tools/tenant-breach-lookup` | OK | 0 | — |  |
| 157 | `tools/tenant-lookup` | OK | 0 | — | Breadcrumb reads 'CIPP → Tools → …' (RUN-13). |
| 158 | `users` | OK | 0 | — |  |
| 159 | `users/reports` | OK | 0 | — |  |
| 160 | `users/templates` | OK | 0 | — | Empty state: No user templates yet. Add one to reuse onboarding defaults. |
| 161 | `variables` | OK | 0 | — | Empty state: No variables defined. Click "Add Variable" to create one. |
| 162 | `baselines/builtin-baseline-identity-baseline/edit` | OK | 0 | — |  |
| 163 | `clients/<clientId>` | OK | 0 | — | Renders; 'Frameworks (0)' while Frameworks page shows 15 with scores. |
| 164 | `dashboard/<tenantId>` | Partial | 0 | — | Horizontal overflow clips Tenant Overview values/metric cards; auth-method % up to 6867%; Secure Score = assessment pass rate (RUN-01, RUN-12). |
| 165 | `email/mailboxes/<mailboxId>` | OK | 0 | — | Empty state: No explicit permissions. / No inbox rules. |
| 166 | `frameworks/cis-controls-v8` | OK | 0 | — |  |
| 167 | `identity/groups/<groupId>/bulk` | OK | 0 | — |  |
| 168 | `identity/groups/<groupId>/edit` | OK | 0 | — |  |
| 169 | `intune/policies/compliance/<policyId>` | OK | 0 | — |  |
| 170 | `runs/<runId>` | OK | 0 | — | Renders; 'Retry Failed' offered on a completed run with 0 issues; rollup % conflicts with Frameworks page (RUN-11). |
| 171 | `scheduler/system-standards` | OK | 0 | — |  |
| 172 | `secure-score/<tenantId>` | OK | 0 | — |  |
| 173 | `sharepoint/sites/<siteId>/browse` | Partial | 0 | /v1/tenants/:id/sharepoint/sites/<siteId>/storage → 502 | Site storage read 502 (worker failed). |
| 174 | `sharepoint/sites/<siteId>/edit` | OK | 0 | — | Empty state: No additions / No access |
| 175 | `sharepoint/sites/<siteId>/external-users` | OK | 0 | — | Empty state: No external users. |
| 176 | `sharepoint/sites/<siteId>/permissions` | OK | 0 | — | Empty state: No permission grants. |
| 177 | `standards/builtin-standard-identity/edit` | OK | 0 | — |  |
| 178 | `tenant/conditional-access/policies/<caPolicyId>` | OK | 0 | — |  |
| 179 | `tenants/<tenantId>` | Partial | 0 | — | Last assessment run 'Never' (RUN-08). |
| 180 | `test-packs/cis` | OK | 0 | — | Empty state: No test run selected. Run a pack to produce a report. / No report to display. |
| 181 | `users/<userId>` | Partial | 0 | — | 'User … was not found' for a user taken from the Users list (RUN-14). |
| 182 | `incidents/nonexistent-audit-id` | Partial | 0 | /v1/tenants/:id/incidents/nonexistent-audit-id → 502 | Placeholder id (no incidents available): Defender not provisioned. |
| 183 | `intune/devices/<fakeId>` | Partial | 0 | /v1/tenants/:id/devices/:id → 502 | Placeholder id (0 devices): worker $select uses non-existent 'deviceType' → Graph 400, would fail for real devices too (RUN-04). |
| 184 | `teams/<fakeId>` | Partial | 0 | — | Placeholder id (0 teams): clean not-found message. |
| 185 | `teams/<fakeId>/edit` | Partial | 0 | — | Placeholder id: clean not-found message. |
| 186 | `teams/<fakeId>/members` | Partial | 0 | — | Placeholder id: clean not-found message. |
| 187 | `this-route-does-not-exist` | 404 (expected) | 0 | — | Control: Next 404 page inside shell. |

## Findings

### RUN-01 (High): Dashboard widgets show made-up numbers derived from check counts
- **Routes:** `/` (Fleet dashboard), `dashboard/<tenantId>`, `dashboard/custom`
- **Evidence:** `GET /v1/dashboard/<tenantId>` returns `authMethods: {phishingResistant:204, authenticatorApp:206, smsOrVoice:17, passwordOnly:42, totalUsers:3}`.
  - The card renders "204 … 6800%", "206 … 6867%", "17 … 567%", "42 … 1400%" for a 3-user tenant.
  - On `dashboard/custom` the same card shows 1057% / 1086% / 457% / 886%.
  - "88% admin MFA" and "55% admin MFA" are shown for tenants whose admin MFA was never measured.
  - The "Secure Score" card reads "78% / 78/100 pts", which is the assessment pass rate, not Microsoft Secure Score.
  - On the Fleet dashboard the Secure Score and Compliance columns are identical for every tenant (45/45, 63/63, 78/78).
- **Cause** (`portal/db/src/dashboard-repository.ts`):
  - About line 707: `phishingResistant: Math.max(0, passCount - 2)`, `authenticatorApp: passCount`, `smsOrVoice: warningCount`, `passwordOnly: failCount`.
  - Line 698: `adminMfaPercentage: headlineScore >= 80 ? 100 : Math.min(100, headlineScore + 10)`.
  - Line 645: `scoreWidget.current = headlineScore`.
  - Line 878: fleet `complianceRate: score` (the same value as `score`).
  - Real data exists but is not used: `secure_score_snapshots` has 43 rows.
- **Recommendation:**
  - Return `null` (the card shows "not collected") unless real per-user auth-method, admin-MFA and Secure Score telemetry exists.
  - Source the Secure Score card from `secure_score_snapshots`.
  - Clamp percentages at 100%.

### RUN-02 (Medium): Message Encryption shows a stale 404 after a successful load
- **Route:** `tools/email/encryption`
- **Evidence:** the request order was `GET /v1/tenants//mail/encryption` → 404 (×2), then `GET /v1/tenants/<tenantId>/mail/encryption` → 200 after 7.3 s. The final screen still reads "Read message encryption failed: HTTP 404".
- **Cause:** `useCurrentTenantId()` is `null` during hydration, so `resolveTenantId()` returns `""` and the effect fetches immediately. `<RequireTenant>` gates the children but not the parent's effect.
  - The 404s land after the real call has already cleared `error`.
  - Nothing clears `error` when the 200 arrives, and there is no stale-response guard.
- **Recommendation:**
  - Skip the fetch while `tenantId` is empty.
  - Use an `ignore` flag or `AbortController` per effect run.
  - Clear `error` on success.
  - This was the only page in the sweep that sent an empty tenant segment, but 84 pages use `resolveTenantId`, so the same guard is worth adding to the shared pattern.

### RUN-03 (High): Worker reads fail when two calls for one tenant run at once; the host's sign-in state decides the result
- **Routes:**
  - `compliance/dlp`, `compliance/retention`: 502 "Failed to connect Purview … only a tenant GUID was supplied. Connect to Microsoft Graph first so the domain can be resolved".
  - `domains`: 502 "Authentication needed. Please call Connect-MgGraph."
  - `tenant/conditional-access/coverage`: `ca/history` 502.
- **Evidence:**
  - On `compliance/dlp`, the dev double-fetch sent two identical calls. The first returned 200 after 25 s and the second 502 after 21 s.
  - The page then shows the red error banner *and* the policy list at the same time.
  - The same endpoints called one at a time with curl afterwards all returned 200: dlp (list), retention (empty list), ca/history (20 items), domains.
  - The domains reply was itself odd: one item with `domain: ""`.
- **Likely cause:** `Resolve-OrganizationDomain` → `Resolve-InitialDomain` in `src/M365-Assess/Common/Connect-Service.ps1` (lines ~166–217) resolves the initial domain with `Invoke-MgGraphRequest /v1.0/organization`, which only works when the host already holds a Graph context. A fresh or second pool host has none, so the GUID path throws.
  - `get-domains.ps1` does call `Connect-WorkerTenant -Service Graph`, but still hit "Authentication needed". This suggests a warm host whose Graph session was dropped, possibly by `Disconnect-WorkerTenant` in another job's `finally`.
- **Recommendation:**
  - Resolve and store the tenant's initial domain at onboarding (the `tenants.initialDomain` column exists) and pass it to EXO/Purview connects. Do not depend on ambient Graph state.
  - Make Graph connect idempotent per job.
  - In the UI, clear `error` when a later response succeeds.
  - Also investigate the empty `domain` value in the domains inventory.

### RUN-04 (High): Worker scripts fail on bad cmdlet parameters or bad Graph queries
These fail every time, independent of tenant licensing. Messages come straight from the 502 bodies.

| Route | Endpoint | Error |
|---|---|---|
| `email/contacts` | `GET …/contacts` | `get-contacts.ps1`: "A parameter cannot be found that matches parameter name 'Properties'" |
| `email/mailboxes/deleted` | `GET …/deleted-mailboxes` | `restore-mailbox.ps1`: "InvalidProperties = WhenDeleted" |
| `email/resources` | `GET …/resources/rooms` | `get-resources.ps1`: "InvalidProperties = Capacity" |
| `email/transport/rules` | `GET …/transport-rules` | `get-transport-rules.ps1`: "Transport rules job has unsupported schemaVersion:" (empty; the BFF envelope and the worker disagree) |
| `identity/groups/usage` | `GET …/groups/usage` | Graph 400 "Only one property can be expanded in a single query" |
| `security/defender/onboarding` | `GET …/defender/mde-onboarding` | Graph 400 "Resource not found for the segment 'mdeOnboardingState'" |
| `security/defender/vulnerabilities` | `GET …/defender/vulnerabilities` | Graph 400 "Resource not found for the segment 'vulnerabilities'" |
| `teams/lis` | `GET …/teams/lis` | Graph 400 "Resource not found for the segment 'lis'" |
| `intune/devices/[deviceId]` | `GET …/devices/:id` | Graph 400 "Could not find a property named 'deviceType' on type 'microsoft.graph.managedDevice'". The bad `$select` would also break real device ids. |

- On `email/contacts` the page shows "No contacts found." under the error banner, which reads like a real empty result.
- **Recommendation:**
  - Fix each worker (property names, Graph endpoint or version, `$expand` split, schemaVersion set).
  - Add a worker contract test that runs each read worker against a recorded Graph/EXO fixture.
  - Hide the empty-state row when the load errored.

### RUN-05 (Medium): The web calls BFF routes that are not registered
| Route | Call | BFF reply |
|---|---|---|
| `copilot/settings` | `GET /v1/tenants/:id/copilot/settings` | 404 `request.not_found` "No route for GET …" |
| `copilot/shadow-ai` | `GET /v1/tenants/:id/shadow-ai` | 404, no route |
| `integrations` | `GET /v1/integrations` | 404, no route |
| `gdap` | `GET /v1/gdap/relationships` | 404, no route |

- **Copilot settings:** `bff/src/copilot/copilot-settings-routes.ts` exports `createCopilotSettingsRoutes`, but nothing imports it, so the route was never added to `app.ts`.
- **Shadow AI:** there is a service (`shadow-ai-service.ts`) but no routes file.
- The copilot and integrations pages already show a "Coming Soon … parked" banner, yet still fire the request. GDAP shows a proper "Partner Center not configured" card while its list call 404s.
- **Recommendation:**
  - Either register the routes, or gate the fetch behind the same "parked" flag the banner uses.
  - For GDAP, return 200 with `configured:false` rather than a missing route.

### RUN-06 (Low): 501 "not yet supported" reads shown as red errors on navigable pages
- **Routes and replies:**
  - `email/mailboxes/retention`: `GET …/retention/tags` → 501 `mailboxes.retention_tag_read_unavailable` ("no worker backs the read").
  - `intune/policies/app-protection`: `GET …/intune/app-protection` → 501 `intune.kind.unsupported`.
- **Effect:** both are in the nav and present a capability gap as a failure.
- **Recommendation:** show a neutral "not available in v1" state and skip the call, or hide the nav entries.

### RUN-07 (High): CA report-only read hangs and blocks the tenant's worker pool
- **Route:** `tenant/conditional-access/report-only`
- **Evidence:**
  - `GET /v1/tenants/<tenantId>/ca/report-only` was still pending after 45 s in the browser. The page stayed on "Loading report-only signals and sign-in evaluations…" with zeros in the KPI cards.
  - A one-off curl gave up at 170 s.
  - The BFF log shows `JobTimeoutError … exceeded its timeout of 300000ms` (`worker.timeout`).
  - The dev double-fetch put both pool slots (pool size 2) on this job. The next page, `tenant/reports/license/optimization`, then sat pending for 45 s, although the same call alone returns 200 in 2.4 s.
  - This is the mechanism behind the known "wedges after ~60 page loads" behaviour of the 8080 BFF.
- **Recommendation:**
  - Bound `Get-CaReportOnly` (limit the sign-in time window, use `$top` with server-side filters, or precompute it on a timer).
  - Dedupe identical in-flight jobs per tenant in the pool.
  - Cancel a job when its HTTP client disconnects.
  - Show progress, or a timeout message, instead of an endless "Loading…".

### RUN-08 (Medium): The Tenants list shows wrong credential and last-run state
- **Routes:** `tenants`, `tenants/<tenantId>`
- **Evidence:**
  - Every tenant shows Credential "Missing" and Last run "Never". The detail page shows "Last assessment run: Never".
  - The DB copy has 6 `tenant_credentials` rows and 99 runs, including a succeeded run for the test tenant.
- **Cause:**
  - `TenantTable.tsx` (lines 246, 438, 564) uses `tenant.credentialState ?? "missing"`, but `credentialState` exists nowhere in contracts, bff or db, so it is always "missing".
  - `tenants.lastRunAt` is never updated when a run finishes. `GET /v1/tenants` returns `lastRunAt: null` for all three tenants; `dashboard-repository.ts` works around this by reading `runs`.
- **Recommendation:**
  - Add `credentialState` (and `lastValidated`) to the tenant list response.
  - Update `tenants.lastRunAt` on run completion, or derive it in the list query.
  - The "Credential" filter is also useless until this is fixed.

### RUN-09 (Medium): Branding live preview always fails; colour inputs render as thin bars
- **Route:** `settings/branding`
- **Evidence:**
  - On load, `POST /v1/branding/preview` → 400 "branding has an unknown field 'updatedAt'".
  - The page posts the stored branding record, including server-managed `updatedAt`, back to a strict validator. The preview panel shows the error above a fallback sample.
  - The Primary/Secondary colour `<input type=color>` fields render as 2–3 px horizontal bars, so the swatches are unreadable.
- **Recommendation:**
  - Strip server fields (`updatedAt`, ids) before the preview POST, or let the validator ignore read-only fields.
  - Give the colour inputs a fixed height and width.

### RUN-10 (Low): Duplicate React keys on Defender Status
- **Route:** `security/defender`
- **Evidence:** console error ×4, "Encountered two children with the same key `DEFENDER-ANTIMALWARE-001`" (also `DEFENDER-ANTIPHISH-001`) at `src/components/defender/DefenderStatusCards.tsx:234` (`key={finding.checkId}`). The Next dev overlay shows "2 Issues".
- **Cause:** findings are sub-numbered per setting, so one checkId appears several times.
- **Recommendation:** key on `checkId + setting` or the index.

### RUN-11 (Medium): Framework scores disagree between pages
- **Routes:** `frameworks`, `runs/<runId>`, `clients/<clientId>`
- **Evidence:**

  | Framework | Frameworks page | Run Summary "Framework Rollup" |
  |---|---|---|
  | CIS Controls v8.1 | 12% (12/103 in place) | 81% (191/235) |
  | MITRE ATT&CK | 0% (0/476) | 78% |
  | CMMC 2.0 | 10% | 76% |

  - The Client Hub shows "Frameworks (0)" and the Frameworks page shows "Enrolled (0)", yet all 15 frameworks display scores.
  - The run page offers "Retry Failed" on a Completed run with "Issues (0)".
- **Recommendation:**
  - Label the two metrics differently ("controls in place" vs "check pass rate"), or reconcile them.
  - Hide "Retry Failed" when nothing failed.

### RUN-12 (Medium): Layout and selection issues on the dashboards
- `dashboard/<tenantId>` overflows horizontally at 1440 px (`scrollWidth > innerWidth`).
  - The Tenant Overview values (Tenant Name, Onboarding Source, Status) and the right-hand Key Metrics cards are clipped off-screen, so those fields look blank.
- `dashboard/custom` ignores the selected client and tenant and loads the "Global Default Layout" for a different tenant (the first one in its own tenant picker).
- The floating "Queue · idle" tray overlaps right-aligned content on long pages (run Framework Rollup values, dashboard metric cards, client hub).
- **Recommendation:**
  - Use `min-width:0` / `minmax(0,1fr)` on the overview grid.
  - Default the custom dashboard to the current tenant.
  - Reserve bottom-right space for the tray, or make it collapse to an icon.

### RUN-13 (Low): Another product's name appears in UI breadcrumbs
- **Routes:** `tools/tenant-lookup`, `tools/domain-check`, `tools/ip-database`, `diagnostics`, `advanced/diagnostics`, `api-docs`
- **Evidence:** the breadcrumbs read "CIPP → Tools → …" / "CIPP → Advanced → …". `portal-users` also defines the permission string `CIPP.Admin.*`.
- **Recommendation:** replace with the portal's own name.

### RUN-14 (Medium): User detail cannot open users from the Users list
- **Route:** `users/<userId>`, with an id taken from `GET /v1/tenants/<tenantId>/users`.
- **Evidence:** the page shows "User <userId> was not found in tenant <tenantId>".
  - The page calls `GET …/users?search=<objectId>&limit=100`, which returns `{"items":[]}`.
  - Search matches display name and UPN, not object id.
- **Cause:** `app/users/[id]/page.tsx` (lines 92–96) looks up by search. It also falls back to `page.items[0]`, so a partial search hit would silently show the *wrong* user.
- **Recommendation:**
  - Add `GET /v1/tenants/:id/users/:userId` (Graph `/users/{id}`) and use it.
  - Remove the `items[0]` fallback.

### RUN-15 (Info): Failures that come from test-tenant conditions, not portal bugs
- **Defender XDR not provisioned:** `alerts`, `incidents`, `incidents/[id]`.
  - These return Graph 403 "Account is not provisioned", surfaced as 502 `worker.failed` with the raw PowerShell message.
  - Consider mapping upstream 403/401 to 403 or 424 with a friendly "Defender XDR not provisioned / missing permission" message.
- **Graph 403 accessDenied:** `sharing/external-users`. A permission gap for the reader app.
- **SharePoint site storage:** `sharepoint/sites/<siteId>/browse`, where `…/storage` returned 502.
- **Generic:** every worker failure currently returns HTTP 502 and the UI shows the raw `xxx.ps1 exited with code 1: …` text. That is useful for operators, but it is also what end users see.

### RUN-16 (Info): Dev-only noise to keep in mind when reading this report
- React StrictMode double-fires every effect in dev, so most worker reads ran twice; production does not. It is still the trigger for RUN-03 and RUN-07.
- The Next dev indicator ("N" badge) overlaps the bottom of the nav (the "Test packs" item). The dev tools label the build "Next.js 16.3.6 (stale)".
- No other uncaught exceptions, hydration errors or error boundaries were seen on any route.

## BFF routes returning 4xx/5xx during the sweep
(Grouped by status. `:id` = tenant or object id. Route = page that triggered it.)

**400**

- `POST /v1/branding/preview` — settings/branding

**404**

- `GET /v1/tenants/:id/copilot/settings` — copilot/settings
- `GET /v1/tenants/:id/shadow-ai` — copilot/shadow-ai
- `GET /v1/gdap/relationships` — gdap
- `GET /v1/integrations` — integrations
- `GET /v1/tenants//mail/encryption` — tools/email/encryption

**501**

- `GET /v1/tenants/:id/retention/tags` — email/mailboxes/retention
- `GET /v1/tenants/:id/intune/app-protection` — intune/policies/app-protection

**502**

- `GET /v1/tenants/:id/alerts` — alerts
- `GET /v1/tenants/:id/purview/dlp` — compliance/dlp
- `GET /v1/tenants/:id/purview/retention` — compliance/retention
- `GET /v1/tenants/:id/domains` — domains
- `GET /v1/tenants/:id/contacts` — email/contacts
- `GET /v1/tenants/:id/deleted-mailboxes` — email/mailboxes/deleted
- `GET /v1/tenants/:id/resources/rooms` — email/resources
- `GET /v1/tenants/:id/transport-rules` — email/transport/rules
- `GET /v1/tenants/:id/groups/usage` — identity/groups/usage
- `GET /v1/tenants/:id/incidents` — incidents
- `GET /v1/tenants/:id/defender/mde-onboarding` — security/defender/onboarding
- `GET /v1/tenants/:id/defender/vulnerabilities` — security/defender/vulnerabilities
- `GET /v1/tenants/:id/sharing/external-users` — sharing/external-users
- `GET /v1/tenants/:id/teams/lis` — teams/lis
- `GET /v1/tenants/:id/ca/history` — tenant/conditional-access/coverage
- `GET /v1/tenants/:id/sharepoint/sites/<siteId>/storage` — sharepoint/sites/<siteId>/browse
- `GET /v1/tenants/:id/incidents/nonexistent-audit-id` — incidents/nonexistent-audit-id
- `GET /v1/tenants/:id/devices/:id` — intune/devices/<fakeId>

