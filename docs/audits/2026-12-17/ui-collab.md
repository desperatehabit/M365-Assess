# UI audit: Collaboration and messaging pages (UI-COL)

Scope: email/*, sharepoint/*, onedrive, teams/*, sharing/*, compliance/*, copilot/*, tools/*.
Method: static read of each page and its components, tracing each action from the web call to the BFF route (and whether app.ts mounts it), then the adapter, then the worker, then the Graph/EXO call. Nothing was run against the dev servers or a tenant.

Legend: **[V]** means verified in code (file:line cited). **[I]** means inferred, for example from Graph/EXO API semantics, and needs a live check.

Paths are relative to `C:\Projects\M365-Assess\portal\`.

---

## 0. Cross-cutting facts (apply to most pages)

- **RBAC gating in the UI does nothing [V].** Every View component takes `canWrite = true` as a default (e.g. `web/src/app/email/mailboxes/page.tsx:289`), and no default export in scope passes it. No page in scope imports `usePermission` or `PermissionGate`; `cis-benchmark/page.tsx:7` is the only user in the app. So every write button is always enabled. The "Requires X permission" titles and disabled styles never show. The BFF still authorises writes: routes get `authorize: authorizeCaller` in app.ts. A user without permission clicks, waits for a PowerShell plan preview, and then gets a 403.
- **No debounce on search [V].** Search inputs write to `filter` state, and a `useEffect([filter])` refetches on every keystroke. Each fetch is a PowerShell worker that signs in to EXO/Graph. Examples: mailboxes `page.tsx:338-340` and `:426`, resources `page.tsx:239-241`/`:330`, contacts, transport, compliance, sharing. The only debounce or setTimeout in scope is in tools/email/historical-search. Typing 15 characters can start 15 worker processes. That is a heavy load on the worker pool and on EXO throttling.
- **Tables do not sort [V].** Nothing in scope uses `aria-sort`, `onSort` or `sortBy`.
- **No CSV/XLSX export of list data [V].** "Export" exists only on the four template-library pages, and it exports template JSON. Mailboxes, quarantine, sharing, permissions, OneDrive, sites, external users and teams all have no export.
- **Modals are not accessible [V].** Overlays declare `role="dialog" aria-modal="true"`, but none handles Escape, traps focus or restores focus. `onKeyDown`/`Escape` appears only in tools/domain-check and tools/ip-database. The mailbox drawer renders a transparent overlay with `pointerEvents: none` (`mailboxes/page.tsx:600`), so it claims to be modal but is not.
- **Inline-style duplication [V].** Every page re-declares `buttonStyle`, `overlayStyle`, `dialogStyle` and so on. There is no shared `ActionDialog`, `PlanPreview` or `DataTable` component in email/compliance (transport/rules has a local `PlanPreview`). Behaviour drifts between pages as a result: race guards are inconsistent, as are cursor handling and notice wording.
- **Success messages overclaim [V].** Pages show "X applied." or "created." whenever the HTTP response is OK, even when the BFF answered **202 queued** (Purview, see UI-COL-01).

---

## 1. Per-page table

| Route | Purpose | Actions present | Backend wired? | Issues |
|---|---|---|---|---|
| email/mailboxes | List and act on mailboxes | Search, 6 filters, Load more; row: View (drawer), Convert to shared, Set quota, Enable archive, Litigation hold, Permissions, Rules, OoO | Yes: `/mailboxes` GET, PATCH, `/convert`, then get-mailboxes / set-mailbox(-settings).ps1 (EXO) | 03, 04, 05, 06, 20, 21, 22, 30 |
| email/mailboxes/[mailboxId] | Mailbox detail | Settings dialogs (convert, quota with free text, archive, hold); links to permissions and rules | Yes | 05, 07 |
| email/mailboxes/deleted | Soft-deleted mailboxes | Search, Restore (plan, then confirm), Load more | Yes: restore-mailbox.ps1 (list + restore) | 20 |
| email/mailboxes/permissions | Mailbox and calendar permissions | Add, Edit, Remove (plan, then confirm) | Yes: get/set-mailbox-permission.ps1 | 08 |
| email/mailboxes/reports | Mailbox reports (tabs) | Tab switch, search, Load more | Partial: the mail-flow tab returns 501 by design (`adapters/mailboxes.ts:803-810`) | 23 |
| email/mailboxes/retention | MRM tags and policies | Create tag, Edit tag, Assign tag (bulk) | **Broken**: tag list, create and edit all return 501 (`adapters/mailboxes.ts:917-944`); policies come from the *Purview* worker | 02 |
| email/mailboxes/rules | Inbox rules and forwarding | Add, Edit, Remove (name and forward-to only) | Yes: set-mailbox-rule.ps1; list via mailbox detail | 08, 09 |
| email/mailboxes/vacation | Vacation schedules | Add schedule (mailbox id typed as free text), End now (native confirm) | Yes: vacation-schedules route, custom-script scheduler, invoke-vacation-schedule.ps1 | 08 |
| email/quarantine | Quarantine (Email, Files, Teams tabs) | Filters; row: Preview, Release, Release to all, Download, Block sender, Delete, Submit; bulk Release/Delete | Yes: get-quarantine, invoke-quarantine-action/-bulk, submit, set-allow-block-entry | 24 |
| email/allow-block | Tenant allow/block list | Add, Edit, Remove (plan, then confirm) | Yes: get-allow-block, set-allow-block-entry.ps1 | — |
| email/spamfilter | Spam, phish, malware and connection filters, plus quarantine policies | New, View, Edit, Enable/Disable, Clone, Clone to template, Delete; quarantine-policy CRUD | Yes: get/set-filter, get/set-quarantine-policy | 25 |
| email/spamfilter/templates | Filter template library | View, Edit, Clone, Deploy, Export, Delete | Yes: `/v1/filter-templates` (+deploy) | 18, 26 |
| email/contacts | Mail contacts | Search, filters, Import CSV; row: View, Edit, Hide from GAL, Clone to template, Delete | Yes: get-contacts, invoke-contact-action, import-contacts | 11, 12 |
| email/contact-templates | Contact template library | New, Edit, Delete, Deploy | Yes | 12 |
| email/resources | Rooms, equipment, room lists | Tabs, search, Add, View, Edit, Add/Remove room-list member, Delete | **UI broken**: the backend exists (get-resources, invoke-resource-action) but the dialogs have no input fields | 10 |
| email/transport/rules | Transport rules | New rule (condition/action/exception builder), View, Edit, Enable/Disable, Set priority, Clone, Clone to template, Delete | **List broken** (T-0965 still present for rules); writes are wired | 13 |
| email/transport/rule-templates | Rule template library | View, Edit, Clone, Deploy (tenant IDs typed as free text), Export, Delete | Yes | 18, 26 |
| email/transport/connectors | Inbound/outbound connectors | New, View, Edit, Enable/Disable, Clone to template, Delete | Yes: get/set-connector (flat job, matches the worker) | — |
| email/transport/connector-templates | Connector template library | Same as rule templates | Yes | 18, 26 |
| sharepoint/sites | Site list | 5 filters, Active/Deleted toggle, Add site wizard (single or CSV); row: Browse, Edit, Permissions, External users, Delete, Restore, Recycle bin | Yes for the list (limit=100 only) | 15, 16, 17 |
| sharepoint/sites/[siteId]/browse | Libraries, items, storage, version cleanup | Storage panel, version cleanup (plan, typed count, apply) | Yes: get-site-browser, get-site-storage, invoke-version-cleanup | 14 |
| sharepoint/sites/[siteId]/edit | Edit site | Display name, sharing, lock state, add owners, Preview, Save, Delete, admin-center link | Wired, but the worker's Graph calls are doubtful [I] | 16 |
| sharepoint/sites/[siteId]/permissions | Site permissions | Read-only, plus a link to the permissions report | Wired, but **always empty** (app grants with a 403 swallowed) | 14 |
| sharepoint/sites/[siteId]/external-users | Site guests | Read-only | Same: **always empty** | 14 |
| sharepoint/recycle-bin | Deleted sites | Restore, Empty (confirmation panel) | Yes, but it only covers deleted M365 *groups* (`Invoke-SharePointSiteAction.ps1:295`) | 17 |
| sharepoint/templates | Site template library | CRUD and deploy | Yes | — |
| onedrive | OneDrive usage | Search, 3 filters, row and bulk "Remove links" | Yes (`?limit=100`, cursor ignored) | 15 |
| teams | Teams list | Filters, cursor paging (prev/next), Add team; row: View, Members, Edit, Archive, Clone, Delete | Yes: get-teams | 19 |
| teams/[id] | Team detail | Lifecycle actions (edit, archive, clone, delete) | Yes: invoke-team-action.ps1; detail found by scanning `?limit=1000` | 19 |
| teams/[id]/edit | Rename and change visibility | Save (no preview or confirm) | Yes: PATCH teams/{id} | 19 |
| teams/[id]/members | Members | **Counts only**, no list | No member API | 19 |
| teams/new | Create team | Wizard (name, owners, members, visibility); the template step never gets templates | Yes: new-team.ps1 | 19 |
| teams/activity | Usage report | Filters, drill-through | Yes: get-teams-activity | — |
| teams/lis | LIS emergency locations | CRUD | Yes: invoke-lis-location.ps1 | — |
| teams/voice | Phone numbers | Assign, Release, Policy; license gate | Yes: invoke-teams-voice.ps1 | — |
| sharing | Sharing-link report and risky links | Filters, Load more, row and bulk Remove links | Read yes; removal is wired (remove-sharing-links.ps1) | — |
| sharing/permissions | Tenant permissions report | Role and principal filters, Load more | Wired, but **always empty** (T-0971) | 14 |
| sharing/external-users | Guest access report | Search, drill-through, Load more | **502** (T-0971) | 14 |
| sharing/mailbox-permissions | Tenant-wide mailbox permissions report | Scope and search filters, Load more | Yes | — |
| compliance/dlp | DLP policies | New, View, Edit, Enable/Disable, Clone, Clone to template, Delete | Reads fail (T-0964); **writes never run** | 01, 27 |
| compliance/labels | Sensitivity labels | New, Edit, Delete, Publish, Clone to template | Reads fail (T-0964); **writes never run** | 01, 27 |
| compliance/retention | Purview retention | New, Edit, Delete, Clone to template | Reads fail (T-0964); **writes never run** | 01, 27 |
| compliance/sits | Sensitive info types | New, View, Edit and Delete (custom only), Clone to template | Reads fail (T-0964); **writes never run**; list truncated | 01, 27 |
| compliance/safelinks | Safe Links | New, Edit, Enable/Disable, Delete, Clone to template | Yes: get-safelinks.ps1 now gets `schemaVersion:"v1"` (`adapters/purview.ts:149-151`), so the T-0965 Safe Links half looks fixed in code | 27 |
| compliance/templates | Compliance template library | View, Edit, Clone, Deploy, Export, Delete | CRUD yes; **deploy runs through the same unhandled queue** | 01, 26 |
| copilot/settings | Copilot tenant settings | Read, Preview, Apply with reason | **404**: route module exists but is not mounted | 28 |
| copilot/shadow-ai | Shadow AI findings | List, acknowledge, dismiss | **404**: no route module at all | 28 |
| tools/app-approval | Admin consent requests | Approve, Deny (with reason) | **Stub**: list is always empty; writes always fail | 29 |
| tools/breach-lookup | Account breach lookup | Lookup | 501 by design (no provider). Not in nav | 18 |
| tools/tenant-breach-lookup | Same, for the current tenant | Lookup | 501. Not in nav | 18 |
| tools/domain-check | DNS posture check | Check | Yes: reuses the domains DNS analyser (app.ts:1246-1252) | — |
| tools/graph-explorer | Graph query tool | Run, presets | Yes: worker executor; non-GET gated and audited | — |
| tools/ip-database | GeoIP lookup | Lookup | **Hard-coded table of about 30 entries** | 31 |
| tools/tenant-lookup | Look up a tenant by domain or ID | Lookup | Yes: public OpenID config; an unknown GUID returns placeholder details | 32 |
| tools/email/message-trace | Message trace | Search form, results, link to viewer | Yes: get-message-trace.ps1 | — |
| tools/email/message-viewer | View one message | Load by ID | Yes: get-message-detail.ps1 | — |
| tools/email/historical-search | Historical search jobs | Start, poll, cancel | Yes: start-historical-search.ps1 | — |
| tools/email/mailbox-restores | Restore wizard | Start, status | Yes: start-mailbox-restore.ps1 | 20 |
| tools/email/encryption | OME/IRM config and templates | Template editor (plan, apply) | Yes: get-message-encryption.ps1 | — |

---

## 2. Findings

### UI-COL-01 — Critical — Purview writes (DLP, labels, label publish, SITs, retention, compliance-template deploy) never reach the tenant, but the UI reports success
- **Location:** `bff/src/routes/purview-dlp-write.ts:281-310, 384-394`, `routes/purview-labels.ts:690-698` (and 780/842/918/1025/1093), `routes/purview-retention.ts`, `routes/compliance-templates.ts`; wiring at `bff/src/app.ts:2758-2795` (`queue: runJobs`); runner at `bff/src/adapters/automation.ts:325-353`; worker `workers/apply-remediation.ps1:150-200`. UI: `web/src/app/compliance/dlp/page.tsx:437,484`, `labels/page.tsx:622,650,683`, `retention/page.tsx:470,503`, `sits/page.tsx:428,450`.
- **Evidence [V]:**
  - Each write enqueues `jobType: "remediation"`, `operation: "apply"`. The payload carries only `{area, action, policyId, policyName, changeId, idempotencyKey, actor}`, and for creates only `policyName`. It does not carry the desired policy settings, `planId`, `planOutputRef`, `dryRun` or `caller`.
  - The generic remediation runner sends every `apply` job to `apply-remediation.ps1`. That worker expects a plan artifact plus `actionIds`, and **defaults `dryRun` to true** (`apply-remediation.ps1:157`).
  - No worker in the repo handles `area: "dlp" | "label" | "retention" | "sit"`. The workers directory has no Purview write worker at all: only `get-purview-*.ps1`, plus `set-retention-tag.ps1` for MRM.
  - Spam/quarantine works by contrast: its routes get `spamQuarantine.queue`, a dispatcher keyed on `area` (`adapters/spam-quarantine.ts:490-600`). Purview was given the generic `runJobs`.
  - The route returns 202, records a "policy change" row, and the UI shows "DLP policy created." or "Sensitivity label updated.".
- **Impact:** Operators believe policies were created, changed or deleted when nothing happened. The change history also records changes that never occurred, which is a compliance-evidence integrity problem.
- **Recommendation:** Add Purview write workers (New/Set/Remove-DlpCompliancePolicy, Label, LabelPolicy, RetentionCompliancePolicy, DlpSensitiveInformationType). Wire a Purview area dispatcher the way spam-quarantine does, and carry the full `after` state in the payload. Until that exists, return 501 and disable the buttons. The UI should treat 202 as "queued, job X" and link to the job, not say "applied".

### UI-COL-02 — High — The Email retention page (MRM tags) does not work and mixes Purview policies with MRM
- **Location:** `bff/src/adapters/mailboxes.ts:891-944`; `web/src/app/email/mailboxes/retention/page.tsx:46-60, 357-358, 406`; `workers/M365Portal.Workers/Set-RetentionTag.ps1:344`.
- **Evidence [V]:**
  - `listTags`, `createTag` and `editTag` all throw 501, so the "Tags" table is always "Not available".
  - "Assign tag" is disabled because `tags.length === 0`.
  - "Create tag" stays enabled, and its preview always fails with 501.
  - `listPolicies` calls **`get-purview-retention.ps1`**, which returns Purview retention-compliance policies. It is also affected by T-0964.
  - Assignment eventually runs `Set-Mailbox -RetentionPolicy`, which takes an **MRM** retention policy, not a Purview policy [I: semantic mismatch].
- **Recommendation:** Add `get-retention-policy-tags.ps1` (Get-RetentionPolicyTag) and an MRM policy read (Get-RetentionPolicy), plus New/Set-RetentionPolicyTag writes. Keep Purview retention under /compliance. Hide "Create tag" until it is backed.

### UI-COL-03 — High — Mailbox write actions are hard-coded presets with no input, and are one-way only
- **Location:** `web/src/app/email/mailboxes/page.tsx:281-286, 344-357, 545-559`.
- **Evidence [V]:**
  - "Set quota" always sends `prohibitSendQuota: "50 GB", issueWarningQuota: "45 GB"` with no input.
  - "Enable archive" and "Litigation hold" can only turn the feature *on*. Nothing disables them or sets a hold duration.
  - "Convert to shared" is one-way. The BFF route has no reverse conversion either.
  - The buttons render for every row, including shared, room and equipment mailboxes, and mailboxes that already have the feature.
  - The BFF accepts many more settings (`routes/mailboxes.ts:600-645`): `prohibitSendReceiveQuota`, `autoExpandingArchiveEnabled`, `litigationHoldDurationDays`, `retentionHoldEnabled`, `locale`, `maxSend/ReceiveSizeKB`, `maxRecipientsPerMessage`, `calendarAutomateProcessing`, `hiddenFromAddressListsEnabled`. None has UI.
- **Recommendation:** Replace the presets with one "Edit mailbox" form that covers the SPEC §3.2 settings and shows the current values. Show toggles in their current state, and add conversion back to user.

### UI-COL-04 — High — No "Create shared mailbox", even though the BFF supports it
- **Location:** BFF `routes/mailboxes.ts:396, 431-436, 511` (POST `/mailboxes` with `displayName`, `alias`, `primarySmtpAddress`). The UI has no create button (`mailboxes/page.tsx`).
- **Evidence [V]:** The route and provider exist. Nothing in the UI calls them.
- **Recommendation:** Add a "New shared mailbox" dialog (plan, then apply) with optional initial Full Access / Send As grants.

### UI-COL-05 — Medium — Mailbox detail quota dialog applies a value that was never previewed
- **Location:** `web/src/app/email/mailboxes/[mailboxId]/page.tsx:135, 156-176, 178-194, 263-266`.
- **Evidence [V]:** The plan preview runs once when the dialog opens, using the default "50 GB". Editing the quota input does not re-run the preview. "Confirm and apply" then sends the *new* value. The same value goes to both `prohibitSendQuota` and `issueWarningQuota`, so the warning fires exactly at the send block.
- **Recommendation:** Re-preview on change (debounced), or add a Preview button and turn Confirm off until a preview matches the input. Use separate warning, send and send/receive fields.

### UI-COL-06 — Medium — The "Forwarding" row action and the "Rules & forwarding" page cannot see or edit mailbox-level SMTP forwarding
- **Location:** `mailboxes/page.tsx:383-386` (routes "forwarding" to the rules page); `mailboxes/rules/page.tsx` (no `ForwardingSmtpAddress` handling; grep count is 0).
- **Evidence [V]:** The rules page edits inbox rules (name and forward-to) only. The mailbox-level `ForwardingSmtpAddress`/`ForwardingAddress` (the main BEC vector, shown in the list's "Forwarding" column) cannot be viewed in detail or removed.
- **Recommendation:** Add a Forwarding panel (view, set, clear, "deliver and forward"), flagged as security-sensitive, backed by the settings PATCH.

### UI-COL-07 — Low — The mailbox detail page has fewer actions than the drawer and the SPEC
- **Location:** `mailboxes/[mailboxId]/page.tsx:217-228`.
- **Evidence [V]:** The page offers the same four presets only. Its notice reads "`hold` applied." (raw key). Its error path discards the BFF's message: `throw new Error(... HTTP ${status})` at line 33, where sibling pages read `body.message`.

### UI-COL-08 — Medium — Several per-mailbox pages need a mailbox ID in the URL and have no picker
- **Location:** `mailboxes/permissions/page.tsx:388` (`readOnly` input), `mailboxes/rules/page.tsx:357` (shows "—"), `mailboxes/vacation/page.tsx:335` (free-text "Mailbox id").
- **Evidence [V]:** Opening Permissions or Rules from the nav, or by URL without `mailboxId`, gives a dead page: Add is disabled and the field is read-only. Vacation expects the operator to type a raw mailbox ID.
- **Recommendation:** Add a mailbox search combobox (reuse the list API) to all three pages.

### UI-COL-09 — Medium — Rules page: a failed read looks like "No inbox rules", and the rule editor is very limited
- **Location:** `workers/M365Portal.Workers/Get-Mailboxes.ps1:495-513` (catch, then `Write-Verbose`, then an empty list); `mailboxes/rules/page.tsx:424-431`.
- **Evidence [V]:** When `Get-InboxRule` fails, the result is `rules: []`. For a BEC-investigation surface, that hides the failure (the same pattern as T-0971). The editor supports only Name and Forward-to. There are no conditions (from, subject, keywords), no move, delete or redirect actions (the worker supports `deleteMessage`), and no enable/disable toggle.
- **Recommendation:** Surface a per-slice warning. Expand the editor to cover the common conditions and actions, plus "Disable all forwarding rules" for incident response.

### UI-COL-10 — High — Resources page: Create, Edit, View and room-list membership do not work
- **Location:** `web/src/app/email/resources/page.tsx:277-323, 376-405`.
- **Evidence [V]:**
  - **View** is toast-only: `setNotice("Viewing …")`.
  - **Edit** opens a dialog with **no input fields**. It previews the row's current values unchanged, so it is always a no-op.
  - **Add resource** previews `displayName: ""` with no form. It cannot create anything and presumably fails validation.
  - **Add to / Remove from room list** sends `memberId: resource.id` against `resourceId = resource.id`. The room is added to itself and there is no room-list picker.
  - Delete works (plan, then confirm).
- **Recommendation:** Build a real resource form: name, alias, capacity, location, booking policy (AutoAccept, window, max duration), delegates, hidden from GAL. Add a room-list picker. Show View in a drawer.

### UI-COL-11 — Medium — Contacts: no "New contact", even though the BFF supports POST
- **Location:** `bff/src/routes/contacts-crud.ts:10, 156` (POST create); `components/contacts/ContactsTable.tsx` (Import CSV is the only add path).
- **Recommendation:** Add a single-contact create dialog.

### UI-COL-12 — Medium — "Clone to template" on contacts drops its source
- **Location:** `email/contacts/page.tsx:316-318` navigates with `?cloneFrom=`; `email/contact-templates/page.tsx` never reads `cloneFrom` (grep shows no matches).
- **Evidence [V]:** The user lands on the template list with nothing pre-filled.
- **Recommendation:** Open the editor pre-populated from the contact.

### UI-COL-13 — High — Transport rules list always fails (T-0965 still open for rules)
- **Location:** `bff/src/adapters/transport.ts:123-147` (plain `call` with flat `{search,state,top,cursor}`) against `workers/M365Portal.Workers/Get-TransportRules.ps1:235-247`, which requires `schemaVersion: 'v1'` and reads `payload.filters`.
- **Evidence [V]:** The page's well-built editor, priority and clone features cannot be used because the list never loads. Writes (`Set-TransportRule.ps1`, flat job) and connectors (`Get-Connectors.ps1`, flat) do match their workers. Safe Links was fixed in the adapter (`adapters/purview.ts:148-157`, passes `schemaVersion: "v1"` flat), but T-0965 is still marked open.
- **Recommendation:** Call get-transport-rules through `createEnvelopeWorker`. Add a contract test that checks the job shape against the worker. Update T-0965 to show the Safe Links half is done in code (pending a live check).

### UI-COL-14 — High — Site permissions, site external users, the tenant permissions report and the external-users report show nothing (extends T-0971)
- **Location:** `workers/M365Portal.Workers/Get-SiteBrowser.ps1:320-334` (`/sites/{id}/permissions`, 403 swallowed by `Write-Verbose`), `Get-ExternalUsers.ps1:162`, `Get-PermissionsReport.ps1:237`.
- **Evidence [V]:**
  - T-0971 covers the two /sharing reports.
  - The **site detail pages** `sharepoint/sites/[siteId]/permissions` and `/external-users` use the same endpoint through `Get-SiteBrowser`, and silently render empty tables.
  - External users is derived from those same permission rows (`Get-SiteBrowserExternalUsers -Permissions`).
  - The subtitles say "Who has access to this site" and "External identities with access", which is misleading.
- **Recommendation:** Add these two pages to T-0971's scope. Switch to drive-root permissions plus group membership (or SharePoint REST site users and groups). Show a "permission read denied" banner instead of an empty table.

### UI-COL-15 — High — SharePoint sites and OneDrive lists stop at 100 rows with no paging or notice
- **Location:** `web/src/lib/sharepointApi.ts:95-102` (`/sites?limit=100`, `nextCursor` ignored); `web/src/app/onedrive/page.tsx:87` (`?limit=100`, no cursor). The BFF supports `cursor` (`routes/onedrive.ts:158`).
- **Evidence [V]:** Any tenant with more than 100 sites or users is silently cut off, and the filters only apply to the first 100. `SiteEditView` also hydrates the site name from that first page (`SiteDetailViews.tsx:261-277`), so sites past 100 lose their display name. The sites table has no text search.
- **Recommendation:** Add cursor paging or "Load all" with a count, a search box, and server-side filtering.

### UI-COL-16 — Medium — Site edit: lock state and sharing apply with no confirmation, and the worker's Graph calls are doubtful
- **Location:** `components/sharepoint/SiteDetailViews.tsx:245-360` (Save submits straight away; Preview is optional); `workers/M365Portal.Workers/Invoke-SharePointSiteAction.ps1:1069` (`requiresConfirmation = $false`), `:1084-1097`, `:1108-1112`.
- **Evidence:**
  - [V] Setting lock state to **NoAccess** or **ReadOnly**, or changing external sharing, applies on Save with no confirmation step.
  - [V] The display-name field is pre-filled from the site list, so every save re-sends `displayName`.
  - [I] The worker PATCHes `/v1.0/sites/{id}` with `sharingCapability` and `lockState`. Graph v1.0 `site` does not expose these as writable properties; they are SPO admin (CSOM/REST) properties.
  - [I] Adding owners to non-group sites POSTs `/sites/{id}/permissions` with a *user* identity and `roles: ['owner']`. That endpoint manages application (Sites.Selected) grants, the same mistake as T-0971.
- **Recommendation:** Verify against a live tenant. Move lock, sharing and site-admin writes to SPO admin APIs (PnP or SPO REST `Set-SPOSite` equivalents). Require a typed confirmation for NoAccess and ReadOnly.

### UI-COL-17 — Medium — The "SharePoint Recycle Bin" and site delete only handle group-connected sites
- **Location:** `Invoke-SharePointSiteAction.ps1:295` (`/directory/deletedItems/microsoft.graph.group`), `:421` (`DELETE /groups/{id}`); `lib/sharepointApi.ts:104-123`.
- **Evidence [V]:** Deleted communication sites and classic sites never appear, and only M365-group deletion is implemented. Deleting a group-connected site through this path deletes the **whole M365 group** (Team, mailbox, Planner). The dialog should say so [I: consequence of DELETE /groups].
- **Recommendation:** Rename the page or extend it with SPO deleted-site APIs. Warn in the delete dialog that the group, Team and mailbox will be deleted.

### UI-COL-18 — Medium — Orphaned pages: no nav entry or inbound link
- **Evidence [V]:** `components/shell/AppNav.tsx` has no entries for `/email/spamfilter/templates`, `/email/transport/rule-templates`, `/email/transport/connector-templates`, `/tools/breach-lookup` or `/tools/tenant-breach-lookup`, and no page links to them (grep). `/email/contact-templates` is reachable only from the contacts row action.
- **Impact:** Template libraries that work fully (CRUD, deploy, export) cannot be found.
- **Recommendation:** Add "Templates" sub-items under Transport and Spamfilter, or tabs on the parent pages. Keep breach lookup hidden until a provider exists.

### UI-COL-19 — High — Teams: no member management; Clone, Archive and Delete row actions misroute; templates never offered
- **Location:** `web/src/app/teams/[id]/members/page.tsx:1-6, 59-75`; `teams/page.tsx:126-134`; `teams/[id]/page.tsx:149`; `teams/new/page.tsx:47-51`; `components/teams/teamLookup.ts:19-30`.
- **Evidence [V]:**
  - The **Members** page shows owner and member *counts* only, with no list and no add/remove (by design, per its header comment).
  - The list's **Clone** row action goes to `/teams/new?cloneFrom=`, and that page creates a *fresh* team (its header comment says so). The real clone (`TeamLifecycleActions`, `invoke-team-action.ps1` 'clone') exists only on the detail page.
  - **Archive** and **Delete** row actions go to `/teams/{id}?action=…`, and the detail page never reads `action`.
  - `/teams/new` never passes `templates` to `AddTeamWizard`, so the template step is empty.
  - The detail, edit and members pages find the team by loading `?limit=1000` and scanning.
  - Edit (name and visibility) saves straight away with no preview, even though Private→Public is a data-exposure change.
  - The worker has no **unarchive** action (`Invoke-TeamAction.ps1:19`).
- **Recommendation:** Add `GET /teams/{id}` plus members and channels routes (Graph `/teams/{id}/members`, `/channels`) with add/remove/promote. Make the row actions run the lifecycle dialogs directly. Add unarchive. Load team templates into the wizard.

### UI-COL-20 — Low — Duplicate and inconsistent mailbox-restore flows
- **Evidence [V]:** `email/mailboxes/deleted` (restore-mailbox.ps1) and `tools/email/mailbox-restores` (start-mailbox-restore.ps1) both "restore mailboxes", with different UX and no cross-links.
- **Recommendation:** Cross-link them, or merge into one flow ("Restore in place" vs "Restore into another mailbox").

### UI-COL-21 — Medium — Searching fires a worker per keystroke (see section 0)
- **Location:** e.g. `mailboxes/page.tsx:426, 338-340`; `resources/page.tsx:330, 239-241`.
- **Recommendation:** Debounce for 300–500 ms or search on submit. Push search server-side where the worker supports it.

### UI-COL-22 — Medium — RBAC gating is cosmetic (see section 0)
- **Recommendation:** Derive `canWrite` from `usePermission(<route permission>)` in every default export, using the permission names the BFF enforces: `Mailboxes.Mailbox.ReadWrite`, `Exchange.Quarantine.ReadWrite`, `Purview.Compliance.ReadWrite`, and so on.

### UI-COL-23 — Low — Mailbox reports: the mail-flow tab is permanently "Not available"
- **Location:** `adapters/mailboxes.ts:803-810`.
- **Evidence [V]:** No worker wraps `Get-MailFlowReport`. The tab is still shown.
- **Recommendation:** Hide or badge the tab, or add the worker (`Get-MailDetailATPReport` / `Get-MailflowStatusReport`).

### UI-COL-24 — Low — Quarantine "Download" saves the preview as .txt, not the original message
- **Location:** `email/quarantine/page.tsx:454-475`.
- **Evidence [V]:** It writes `preview.body` as text/plain `<id>.txt`. Admins expect `.eml` (`Export-QuarantineMessage`) for analysis. "Submit for review" has no confirmation, while the other actions do. The User-Reported tab is deferred by SPEC.
- **Recommendation:** Add an export-EML worker action, and a confirmation for Submit.

### UI-COL-25 — Low — The spamfilter policy editor is a raw key/value "settings builder"
- **Location:** `email/spamfilter/page.tsx` (`filter-settings-builder`).
- **Evidence [V]:** Operators must know EXO parameter names (for example `BulkThreshold`, `HighConfidenceSpamAction`). There are no typed fields, value lists or Microsoft "Standard/Strict" preset compare.
- **Recommendation:** Add typed forms for the 15–20 most-used settings, and a "compare to Standard/Strict preset" view.

### UI-COL-26 — Medium — Template deploy dialogs: tenant targets are free text, Deploy can skip preview, and there is no import
- **Location:** `email/transport/rule-templates/page.tsx:372-374, 415-416` (connector, filter and compliance templates match).
- **Evidence [V]:** "Target tenants (comma-separated)" is a free-text input with no tenant picker, client grouping or validation. "Deploy" stays enabled without running "Preview plan". Templates can be exported as JSON but not imported. Compliance-template deploy also hits UI-COL-01.
- **Recommendation:** Use a multi-select tenant/client picker, require a preview before Deploy, and add JSON import.

### UI-COL-27 — Medium — Compliance lists drop `nextCursor`, so only the first 100 show
- **Location:** `compliance/{dlp,labels,retention,safelinks,sits}/page.tsx` (each has `nextCursor` 3 times; it is parsed and never stored or used).
- **Evidence [V]:** SITs are hit hardest: Microsoft ships roughly 300 built-in SITs, so the list is truncated with no notice. All five reads also fail today because of T-0964 (`initialDomain` is still not in the feature-worker credential block: `adapters/workers.ts:78-95`; only the test-connection runner passes it, at `:268`).
- **Recommendation:** Add Load more or paging, and a "built-in / custom" toggle on SITs.

### UI-COL-28 — High — Copilot Settings and Shadow AI pages always 404
- **Location:** `bff/src/copilot/copilot-settings-routes.ts:29-30, 188` (`createCopilotSettingsRoutes`), imported nowhere (grep finds no reference outside `bff/src/copilot/`). `bff/src/copilot/shadow-ai-service.ts` has **no route module**; no `/v1/tenants/:id/shadow-ai` path exists in the BFF.
- **Evidence [V]:** Both pages are in the nav (`AppNav.tsx:849, 854`) and call `/v1/tenants/{id}/copilot/settings[/apply]` and `/v1/tenants/{id}/shadow-ai[/{findingId}]`.
- **Recommendation:** Mount the Copilot routes with a provider, and add a shadow-ai route module with a Defender for Cloud Apps or sign-in source. Until then, hide the nav items or show a "not available" state.

### UI-COL-29 — High — App approval is a stub: the list is always empty and decisions always fail
- **Location:** `bff/src/tools/app-approval-service.ts:131-141` (requests are an in-memory `Map` seeded from `options.requests`, which app.ts never supplies, at `app.ts:1238-1242`); `bff/src/adapters/tools.ts:133-141` (`createConsentWritePort` always returns `success:false, "not available in this build"`).
- **Evidence [V]:** The page shows "no pending requests" as if that were the tenant's real state. It never reads Graph `appConsentRequests`.
- **Recommendation:** Read `/identityGovernance/appConsent/appConsentRequests` (plus `userConsentRequests`) through a worker, and implement approve/deny. Until then, label the page "not connected".

### UI-COL-30 — Low — Mailboxes list: no bulk select, export or sort; the row action bar is overloaded
- **Evidence [V]:** Nine buttons per row (`mailboxes/page.tsx:539-563`). There is no column picker. "Last activity" is a raw string.
- **Recommendation:** Add a kebab menu, bulk actions (enable archive, set quota, hide from GAL), CSV export and sortable columns.

### UI-COL-31 — High — The "IP Database" tool is a hard-coded list of about 30 networks presented as a GeoIP database
- **Location:** `bff/src/tools/geoip-service.ts:95-125` (`GEOIP_DATABASE`: public DNS resolvers, documentation ranges, RFC1918, loopback); `app.ts:2705-2708` (no service injected, so this default is used).
- **Evidence [V]:** Almost any real sign-in IP returns "no GeoIP record … in the offline database". The page reads as a real lookup tool.
- **Recommendation:** Integrate MaxMind GeoLite2 or IPinfo (offline MMDB), or label the page clearly as a demo. Add bulk lookup and a link from sign-in logs.

### UI-COL-32 — Low — Tenant lookup invents details for an unknown tenant GUID
- **Location:** `bff/src/adapters/tools.ts:76-89`.
- **Evidence [V]:** For a GUID not in the portal store, it returns `displayName = tenantId`, `region: "Unknown"`, and empty domains. These are shown like real results.
- **Recommendation:** Show "Not a managed tenant; public metadata only", and resolve the GUID through `/tenantRelationships/findTenantInformationByTenantId` where permitted.

### UI-COL-33 — Low — Accessibility (see section 0)
- **Evidence [V]:** Dialogs have no Escape, focus trap or focus restore. The drawer is "modal" but non-blocking. Row actions are bare text buttons with no row context in their accessible names (e.g. "Edit" ×N; only data-testid carries the ID). The ⚠ emoji is used as a status indicator with no text alternative in some places.
- **Recommendation:** Build a shared accessible `Dialog`/`Drawer` primitive. Give row buttons `aria-label="Edit <name>"`.

---

## 3. Missing functions by area (MSP expectation and SPEC compared with what exists)

**Mailboxes (EPIC-020)**
- Create shared mailbox: BFF exists, no UI (UI-COL-04).
- Convert shared→user, room/equipment↔user.
- Edit mailbox form, per SPEC §3.2. These fields are BFF-supported with no UI: auto-expanding archive, retention hold, hold duration, locale, send/receive size limits, recipient limits, calendar processing, hide from GAL (UI-COL-03).
- Disable archive, remove litigation hold.
- Mailbox-level forwarding: view, set, clear (UI-COL-06).
- Aliases and proxy addresses: add, remove, set primary.
- Send As and Send on Behalf are present (`PERMISSION_TYPES` at `permissions/page.tsx:171`). What is missing is a principal picker and "copy permissions from another mailbox".
- Delete mailbox / remove license (SPEC row action `Delete`).
- Mailbox audit settings. Litigation-hold eDiscovery hand-off.
- Mobile devices (list, wipe, block). OWA/ActiveSync/MAPI/POP/IMAP protocol toggles.
- Message size and calendar delegate management.
- MRM retention tag CRUD and read (UI-COL-02).
- Mail-flow report (UI-COL-23).

**Transport (EPIC-021)**
- Rules list read (broken, UI-COL-13).
- Import transport rules from XML/JSON (Export-TransportRuleCollection round trip).
- Rule test mode ("Audit"/"AuditAndNotify") selection.
- Connector validation (Validate-InboundConnector / Validate-OutboundConnector).
- Accepted domains and remote domains pages (not in scope; usually adjacent).

**Spam / quarantine (EPIC-022)**
- EML export.
- User-reported tab (deferred).
- Preset security policies (Standard/Strict) view and assign.
- Anti-phish impersonation-protection UI (raw key/value only).
- Quarantine release requests queue (user "request release" approvals).

**Contacts / resources (EPIC-023)**
- Single contact create (UI-COL-11).
- Resource create and edit forms, booking policy, delegates, room-list picker, room-list create (UI-COL-10).
- Workspace resource type.

**SharePoint / OneDrive (EPIC-025)**
- Site paging and search (UI-COL-15).
- Storage quota set/warn (no field in the edit form or wizard).
- Site collection admins add/remove (owners only, doubtful) (UI-COL-16).
- Site-level sharing via SPO admin. Lock state via SPO admin.
- Deleted communication sites (UI-COL-17).
- Hub association. Sensitivity label apply.
- OneDrive: paging, set per-user quota, grant access to a departed user's OneDrive (an offboarding staple), OneDrive retention for deleted users.

**Teams (EPIC-026)**
- Members list, add/remove, promote/demote (UI-COL-19).
- Channels list/create/delete, private and shared channels.
- Unarchive.
- Team settings (guest permissions, member permissions, @mentions).
- Teams policies (messaging, meeting, app setup) assignment.
- Templates in the create wizard.
- Clone from the list (UI-COL-19).
- Teams phone: dial plans and call queues / auto attendants are not present (verify against SPEC §3.3 scope).

**Sharing (EPIC-027)**
- Correct permissions and external-user sources (UI-COL-14 / T-0971).
- Remove a guest from a site or tenant, revoke guest sessions, block guest sign-in.
- Tenant-level sharing settings view/edit.
- Expiring-link policy.

**Purview (EPIC-030)**
- All writes (UI-COL-01).
- Reads (T-0964).
- Label policy (publishing) list/edit.
- DLP rules (conditions/actions) editor, beyond policy-level state.
- Retention labels (distinct from retention policies).
- Paging (UI-COL-27).

**Copilot (EPIC-041)**
- Both pages are unbacked (UI-COL-28).

**Tools (EPIC-040/024)**
- App approval backend (UI-COL-29).
- A real GeoIP DB (UI-COL-31).
- Breach provider (501).
- The Graph explorer works. Missing: history, export results, share a preset across MSP staff (verify the preset scope).

---

## 4. Enhancement ideas by page

- **Mailboxes list:**
  - Saved views ("Forwarding on", "Over 90% quota", "Inactive 90d") as one-click chips.
  - A badge on forwarding to an external domain, with a red, distinct style.
  - Show size, item count and archive size in the drawer.
  - Bulk actions with a per-row result panel.
  - Kebab menu per row; CSV export.
  - Show a toggle's current state ("Disable archive" when already on).
  - Hide shared-only actions on room and equipment mailboxes.
- **Mailbox detail:**
  - Tabs: General, Permissions, Rules, Forwarding, Archive/Hold, Protocols, Devices, Audit.
  - Inline edit with a diff preview.
  - A "Last changed by portal" audit strip.
- **Permissions:**
  - Principal combobox with directory search (`directory-resolve` exists).
  - "Copy permissions from mailbox X".
- **Rules:**
  - A "BEC sweep" button: list every forwarding or delete rule in the tenant (reuse the mailbox-permissions report pattern).
  - Bulk disable of suspicious rules.
  - Show the rule description text the way EXO renders it.
- **Vacation:**
  - Mailbox picker, timezone display, a calendar view of upcoming schedules, OOF message editor (internal/external).
- **Quarantine:**
  - Group by sender/subject, a "release and allow sender" combo action, release-request queue, EML export.
  - Show the header analysis (SPF/DKIM/DMARC verdicts) in the preview drawer.
- **Allow/Block:**
  - Expiry presets (7/30/45 days), a warning when an allow entry has no expiry, and a bulk paste of senders/domains.
- **Spamfilter:**
  - Typed editors.
  - A Standard/Strict preset diff.
  - "Applies to" (recipient domains, groups) shown in the table.
- **Contacts/resources:**
  - Real forms; room-finder metadata (building, floor, capacity, AV equipment).
  - A booking-policy summary column.
- **Transport rules:**
  - Fix the read first.
  - Drag-to-reorder priority with a mail-flow warning.
  - Import/export of the rule collection.
  - "Test rule against message" (EXO rule test mode).
- **Template libraries:**
  - A single "Template library" hub with a type filter.
  - Tenant/client multi-select deploy with a required preview.
  - Version history, JSON import, and a "drift vs template" per tenant.
- **SharePoint sites:**
  - Search, paging, storage bar column, sort by storage.
  - A "sites with anonymous links" quick filter (join with the sharing report).
  - Storage quota and lock in the edit form, behind confirmation.
  - A site-admin manager.
- **OneDrive:**
  - Paging, per-user quota edit.
  - "Grant manager access" for leavers.
  - An inactive-OneDrive report with a delete-date countdown.
- **Teams:**
  - A real Members page: table, add, remove, role, guest flag.
  - A Channels tab; unarchive.
  - A row kebab running lifecycle dialogs in place.
  - Template selection in the wizard; a confirmation when switching to Public.
- **Sharing:**
  - Risky-link heat map by site.
  - "Remove all anonymous links older than N days" as a policy-driven bulk job.
  - External-user lifecycle (last sign-in, remove from all sites).
- **Purview pages:**
  - Until writes are real, make them read-only with a clear banner.
  - Then show job status ("queued → applied/failed") with a link to the job, instead of "applied".
  - Paging; built-in/custom filter on SITs; label-policy view.
- **Copilot:**
  - Hide the nav items until the routes are mounted.
  - Later: Copilot license usage, a readiness checklist (sensitivity labels, oversharing), and Shadow AI findings with a CA-block hand-off.
- **Tools:**
  - App approval: show requests with the permissions requested and the risk classification (app governance).
  - IP DB: bulk paste, and a map.
  - Tenant lookup: also show MX, SPF and DMARC, and whether the tenant is managed by this MSP.
  - Graph explorer: request history and result download.
- **Global:**
  - A shared `DataTable`: sort, column picker, CSV export, sticky header, row-count indicator ("showing 100 of N"), debounced search.
  - A shared accessible `ActionDialog` with preview-must-match-apply semantics.
  - Derive `canWrite` from RBAC.
  - Show the tenant name in page headers (some pages show only the ID).

---

## 5. Cross-check of known tickets

- **T-0964** (Purview connect): still present in code. The feature-worker `credentialBlock` (`adapters/workers.ts:78-95`) carries no `initialDomain`; only the test-connection runner passes it (`:268`). Pages affected: compliance/dlp, labels, sits, retention, and email/mailboxes/retention (policies).
- **T-0965** (schemaVersion):
  - The **transport rules** half is still present (`adapters/transport.ts:123-147`).
  - The **Safe Links** half looks fixed in the adapter (`adapters/purview.ts:148-157` passes `schemaVersion: "v1"` with flat filters, which matches `Get-SafeLinks.ps1:258-290`). Needs a live check, then the ticket can be split or closed.
- **T-0971** (external users and permissions): still present. Its scope should be widened to `Get-SiteBrowser.ps1` (the site permissions and site external-users pages, UI-COL-14), and to the owner-add path in `Invoke-SharePointSiteAction.ps1:1108-1112` (UI-COL-16).
- **New, not ticketed** (verified in code): UI-COL-01 (Purview writes never execute), UI-COL-28 (Copilot routes unmounted, Shadow AI has no route), UI-COL-29 (app approval stub), UI-COL-31 (hard-coded GeoIP), UI-COL-10 (resources UI non-functional), UI-COL-02 (MRM tags 501 and the policy source mismatch).
