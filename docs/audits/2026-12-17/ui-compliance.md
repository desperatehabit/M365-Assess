# UI-CMP audit: compliance, frameworks, runs, test packs and secure score pages

Auditor scope: frameworks, frameworks/[frameworkId] (all 15 frameworks), frameworks/coverage-gaps, frameworks/fleet, cis-benchmark, remediation, remediation/history, evidence, poam, policies, ssp, runs, runs/[id], runs/new, test-packs, test-packs/[id], custom-tests, secure-score, secure-score/[tenantId], catalog.

Method: static read-only review of `portal/web/src/app/**`, `portal/web/src/components/**`, `portal/web/src/lib/**`, the BFF mounts in `portal/bff/src/app.ts`, the route and domain modules, the db repositories, migration `0153_clients.sql`, the framework JSON files in `src/M365-Assess/controls/`, and EPIC-042/043/046 plus MASTER_PLAN. I did not start or call any server. I generated the catalog statistics in §5 with a throwaway node script in the scratchpad that mirrors `buildFrameworkCatalogs()`. That script read the control JSON files and changed nothing.

Legend: **[V]** = verified by reading the code or data. **[I]** = inference (a likely runtime result I did not execute).

---

## 1. Per-page table

| Route | Purpose | Actions present | Backend wired? | Issues |
|---|---|---|---|---|
| `/frameworks` | Hub with 15 framework cards: readiness, counts, surfaces, enrolment | Search, filter (all/enrolled/MSP core/gaps), Enrol/Unenrol, target-profile select, Open worksheet, dedicated-view link (CIS M365 → `/cis-benchmark`, CMMC → `/ssp`), Fleet link | Yes. `GET /v1/tenants/:id/frameworks`, `PUT/DELETE .../frameworks/enrolments/:fw` (frameworks.ts, mounted app.ts:1793) | 01, 04, 05, 09, 14, 22, 23, 24, 31 |
| `/frameworks/[frameworkId]` | Multi-surface control worksheet per framework | Filters (profile, surface, mode, group, status, search), walkthrough, per-control decision (implemented/inherited/not-implemented/accepted-risk/N/A, justification, owner, review date, free-text evidence, HIPAA/PCI/ISO meta note), Clear decision, bulk apply/clear, inline remediation (plan/apply/verify), re-assess, finding drawer, links to POA&M and Evidence | Yes. `GET/PUT/DELETE .../frameworks/:fw[/controls[/:id]]`. Remediation through `/v1/remediation/*` and `/v1/runs` | 01, 03, 04, 05, 09, 10, 11, 12, 13, 14, 22, 23, 24, 26, 27 |
| `/frameworks/coverage-gaps` | Fleet automated vs manual coverage per surface for one framework | Framework select, surface tiles, search, sort, gaps-only, links to worksheet and to `/devices/*`, `/intune/cis-baselines`, `/policies` (all routes exist) | Yes. `GET /v1/frameworks/coverage-gaps` | 05, 22, 27 |
| `/frameworks/fleet` | Matrix of clients × frameworks with readiness | Column presets, search, sort, enrolled-only, cell → worksheet | Yes. `GET /v1/frameworks/fleet` | 05, 15, 22, 27 |
| `/cis-benchmark` | CIS M365 v6 worksheet (separate decision store) | Decisions, bulk, baseline, inline remediation, Word/HTML/CSV/JSON report | Yes. `/v1/tenants/:id/cis*` (app.ts:1765). Not client-aware | 04, 11, 12 |
| `/remediation` | Remediation plan for the shell tenant | Generate/refresh plan, inputs, allowlist, apply (reason, dry-run default, batch confirm), verify, export JSON/CSV/MD, link to history | Yes. `/v1/remediation/plans*`, apply, verify, instructions | 25 (ignores `?check=`); no rollback (gap) |
| `/remediation/history` | Append-only remediation audit log | Load more | Route exists (`GET /v1/remediation/history`), **but the page never calls it** | 06 |
| `/evidence` | Immutable Evidence Locker | Filters, Collect from runs, Upload (file or text, one control link), freshness policy, Build auditor ZIP, download artifact/export | Yes. `/v1/tenants/:id/evidence*` (app.ts:1903) | 01, 02, 22, 23, 26, 29 |
| `/poam` | POA&M register | Propose from failing controls, New item, state change, Close, Word/CSV export, filters | Yes. `/v1/tenants/:id/poam*` | 01, 16, 19, 23, 24, 29 |
| `/policies` | Policy library (20 templates) | Generate starter set, New from template, open/edit (title/owner/review date/body), Save draft, Publish (approver, date, notes, approval file or artifact id), docx/html/md download | Yes. `/v1/policy-templates`, `/v1/tenants/:id/policies*` | 01, 18, 23, 29 |
| `/ssp` | CMMC L2 SSP questionnaire (110 practices, 320 objectives), SPRS, guided remediation | Profile edit, practice answers, objective met/not-met, bulk, clear, remediation, Word/HTML SSP | Yes. `/v1/tenants/:id/ssp*` (app.ts:1699) | 01, 03, 05, 11, 12, 17, 23 |
| `/runs` | All runs, fleet-wide | Filters (client-side), View, Cancel, Retry, Download artifacts, Compare, New run | Partly. `GET /v1/runs` returns page 1 only; Compare target ignores its parameter | 20, 24 |
| `/runs/[id]` | Run detail tabs: findings, artifacts, issues, remediation | Cancel, Retry, open report/artifacts, apply/verify from findings, link to `/remediation` | Yes | Enhancement only (no links to framework/evidence views) |
| `/runs/new` | New run with templates | Tenants/groups, sections, options (quick scan, skip Purview, redact, evidence, AutoBaseline), template CRUD | Yes. `POST /v1/runs`, `/v1/run-templates*` | 21 |
| `/test-packs` | Compliance test packs | Run, View report, Configure | Routes mounted, **page unusable** | 07 |
| `/test-packs/[id]` | Pack run report | Back | Needs `runId`. Normal navigation never supplies it | 07 |
| `/custom-tests` | Author custom tests | New, edit (append version), versions, enable, alerts, delete (confirmed), "Save to GitHub" (disabled) | CRUD mounted. **Execution route not mounted** | 08 |
| `/secure-score` | Fleet Secure Score | Sortable table, link per tenant | Yes. `GET /v1/secure-score/fleet` | — |
| `/secure-score/[tenantId]` | Tenant score, categories, actions, peer marker | Fix links (remediation, standard, or the Microsoft portal) | Yes (score + peers). Trend route exists but is unused here | 25 |
| `/catalog` | Community template repositories | Type chips, Add repo, Remove repo | Yes. `/v1/template-repos*` | 24, 28 |

**Verified positives.** Readiness, counts and surface breakdowns on the hub, worksheet, fleet and coverage pages come from real data: newest findings per check across runs, device and agent facts, Intune baseline drift, network posture, published policies, and recorded decisions (`domain/frameworks/rollup.ts`). These pages show no mock or sample numbers (demo mode is explicit opt-in and has no compliance routes). Loading, error and empty states exist on the hub, worksheet, fleet, coverage, evidence, policies, POA&M, SSP, runs, secure score and catalog. Remediation apply is well guarded: it requires a reason, defaults to dry-run, and asks a second time before a batch apply.

---

## 2. Findings

### UI-CMP-01 — Critical — Selecting a Client hides all existing compliance data recorded per tenant
- **Location:** `portal/web/src/lib/useCurrentClient.ts:27-31`; `portal/web/src/components/shell/TenantBar.tsx:98-107`; `portal/db/migrations/0153_clients.sql` (backfill section); `portal/db/src/framework-decisions-repository.ts:146-158`
- **Evidence [V]:** The Frameworks, Evidence, POA&M, Policies and SSP pages resolve scope as `?clientId` / `?tenantId`, then the **current client ID**, then the tenant ID. Picking a tenant in the TenantBar auto-selects its owning client (`setCurrentClientId(owner.id)`). Migration 0153 wraps every existing tenant in a client `cli_<tenantId>`. It moves **no** compliance rows: framework decisions, enrolments, environment profile, evidence artifacts/policies/exports, policies, POA&M and SSP answers all stay keyed by the raw tenant ID. Every repository filters `WHERE tenantId = ?` on an exact match.
- **Impact [I]:** After upgrade, an operator who selects a tenant is moved to `cli_<id>`. Every compliance page then shows default or empty state: no enrolments, no attestations, an empty locker, empty policies/POA&M/SSP, and a "Default stack" environment profile. New work is written under the client ID, so the data is now split across two keys.
- **Recommendation:** Add a forward migration that re-keys these tables from `tenantId` to `cli_<tenantId>` for 1:1 clients. Alternatively, have the stores read the union of the client ID and its linked tenant IDs. Add a regression test that seeds pre-0153 data and loads the hub as a client.

### UI-CMP-02 — High — Auto-captured run evidence does not appear in a client-scoped Evidence Locker
- **Location:** `portal/bff/src/domain/evidence/capture.ts:264-283` (stored under `envelope.tenantId`); `portal/bff/src/routes/evidence.ts:153-170` (lists by scope ID only)
- **Evidence [V]:** `withEvidenceCapture` writes artifacts under the M365 tenant ID. The library lists artifacts for the exact scope ID (`cli_*`). "Collect from runs" (`evidence.ts:315-345`) captures again under the client ID.
- **Impact:** This breaks the MASTER_PLAN Phase 5 exit criterion ("evidence with no operator action") whenever a client is selected. Collecting again stores the same artifacts under a second key.
- **Recommendation:** Make the evidence store client-aware (list the union of the client's in-scope tenants), or capture under the owning client ID.

### UI-CMP-03 — High — Remediation and re-assess from client-scoped worksheets send the client ID as `tenantId`
- **Location:** `components/compliance-worksheet/useWorksheetRemediation.ts:199-307`; `lib/remediationApi.ts:140-219`; `app/frameworks/[frameworkId]/page.tsx:26-34`; `app/ssp/page.tsx:27-34`; `bff/src/domain/run-plan.ts:73-110`
- **Evidence [V]:** The worksheet and SSP pass the client scope ID into the remediation hook. That hook calls `/v1/remediation/plans?tenantId=cli_…`, `POST /v1/remediation/plans {tenantId: cli_…}` and `POST /v1/runs {tenantId: cli_…}`. `buildRunPlan` does not check that the tenant exists, and neither the remediation routes nor runs-create resolve client IDs.
- **Impact [I]:** Plans are empty. Re-assess queues a run for a tenant that does not exist, and it fails in the worker. For multi-tenant clients it is also unclear which tenant should be remediated.
- **Recommendation:** Resolve the client to an in-scope M365 tenant (with a picker when there are several) before calling the remediation and run APIs, or make those APIs client-aware.

### UI-CMP-04 — High — Links pass client IDs to tenant-only pages
- **Location:** `components/frameworks/FrameworksHub.tsx:226,462,522`; `FrameworkWorksheet.tsx:609-611`; `components/EnvironmentProfileChip.tsx:71-72`; `app/cis-benchmark/page.tsx:18`; `bff/src/app.ts:1765-1786`
- **Evidence [V]:** "CIS M365 view" opens `/cis-benchmark?tenantId=cli_…`, but the CIS routes use `createCisRunSource(repo)` and `tenantStore`, which have no client awareness. "Edit environment profile →" opens `/tenants/cli_…?tab=environment`. The client profile is edited at `/clients/[id]`, so the profile edited on `/tenants/[id]` (tenant key) and the one the hub reads (client key) are separate records.
- **Recommendation:** Pass the primary M365 tenant to `/cis-benchmark`. Point the chip at `/clients/{id}?tab=environment` when the scope is a client. Merge or retire the tenant-keyed environment profile.

### UI-CMP-05 — High — RBAC tenant-scope checks do not understand client IDs
- **Location:** `bff/src/routes/frameworks.ts:313` (and every handler), and the same pattern in evidence.ts, policies-poam.ts and ssp.ts; `bff/src/rbac/scope.ts:19-21`; compare `bff/src/routes/clients.ts:156-172`
- **Evidence [V]:** Compliance routes call `requireTenantInScope(caller, clientId)`, a plain `tenantIds.includes`. The clients routes instead treat a client as visible when any linked tenant is in scope. The fleet and coverage handlers filter rows with `isTenantAllowed(scope, t.id)`, where `t.id` is a client ID for every linked tenant. Going the other way, `resolveClientM365TenantIds` does not intersect the linked tenants with the caller's scope.
- **Impact [I]:** Operators with a scoped (non-`all`) assignment can open a client in `/clients` but get 403 on its Frameworks, Evidence, Policies, POA&M and SSP pages, and their fleet matrix shows no client rows. If an admin adds the client ID to a scope, that caller reads findings from all linked tenants, including ones outside their tenant scope.
- **Recommendation:** Add a `requireScopeAccess(caller, scopeId)` helper shared with clients.ts. Intersect the resolved tenant IDs with the caller's scope.

### UI-CMP-06 — High — Remediation History never loads
- **Location:** `app/remediation/history/page.tsx:43-55`
- **Evidence [V]:** `tenantId` is a component prop that defaults to `""`. Next.js app-router pages do not receive it, and the page reads neither `useSearchParams` nor the shell tenant, so `load()` returns at once. Links to `?tenantId=` (`RemediationView.tsx:535`) and `?check=` (`ApplyActionDialog.tsx:253`, `components/audit/CoverageTable.tsx:32`) are ignored.
- **Impact:** The nav item "Remediation history" always shows an empty table. There is no in-portal audit trail of applies or verifications.
- **Recommendation:** Resolve the tenant like `/remediation` does (query, then shell tenant, inside `RequireTenant`), and support a `check` filter.

### UI-CMP-07 — High — Test Packs do not work end to end
- **Location:** `app/test-packs/page.tsx:53,84-113`; `app/test-packs/[id]/page.tsx:35,42-45`; `bff/src/test-packs/run.ts:68-85,104-121`; `bff/src/app.ts:2563-2569`
- **Evidence [V]:**
  1. The tenant is hard-coded to the placeholder `"tenant-current"` and never read from the shell or query.
  2. `POST /v1/test-packs/:id/run` starts a full default-section engine run, then polls for at most 5 s (`maxWaitMs ?? 5000`, not overridden in app.ts) and returns 504. A real assessment takes minutes, so it effectively always 504s and leaves an orphaned full run.
  3. "Configure" only sets a status message.
  4. "View report" opens `/test-packs/:id` without a `runId`, which always shows "No test run selected".
  5. No endpoint or UI lists past test runs.
- **Recommendation:** Resolve the tenant properly. Make the pack run asynchronous (return the engine run ID, then compute the score when the run settles) and limit it to the pack's sections. Add a test-run list per pack. Remove or implement Configure.

### UI-CMP-08 — High — Custom tests can be authored but never run, and write failures look like successes
- **Location:** `bff/src/custom-tests/run.ts:314` (`createCustomTestRunRoute`) and `bff/src/adapters/automation.ts:911` (`createCustomTestDispatcher`) are not imported or mounted in `app.ts` (only `createCustomTestsRoutes` at app.ts:2570). `app/custom-tests/page.tsx:171-218,228-250,417-423`
- **Evidence [V]:** No run route is mounted, so "Last run" is always "Never". The toggle, alerts, delete and append-version calls never check `res.ok`, so 400/403 responses still show "enabled" / "deleted" / "Version saved". Create closes the editor silently when it fails. "Save to GitHub" is a permanently disabled stub ("pending EPIC-039").
- **Recommendation:** Mount the run route with the sandbox dispatcher and add a Run action (dry-run first). Check `res.ok` everywhere. Hide the GitHub button until EPIC-039 ships.

### UI-CMP-09 — High — Framework readiness covers only controls that have a mapping, and the page does not say so
- **Location:** `bff/src/domain/frameworks/catalog.ts:281-430` (controls exist only if a registry or manual check maps to them); `totalCatalogControls` (catalog.ts:418) is never displayed (no web reference)
- **Evidence [V]** (from the control JSON files):

| Framework | Framework total | Controls in worksheet |
|---|---|---|
| CIS v8 | 153 | 106 |
| NIST 800-53 r5 | 1189 | 244 |
| FedRAMP | 325 | 153 |
| CISA SCuBA | 134 | 47 |
| DISA STIG | 148 | 20 |
| ISO 27001 | 93 | 74 |
| NIST CSF | 106 | 73 |
| HIPAA | 59 | 192 |
| SOC 2 | 11 | 201 |
| PCI DSS | 63 | 202 |
| MITRE ATT&CK | 201 | 476 |

  HIPAA includes Privacy Rule paragraphs (164.512 has 70, 164.514 has 47). SOC 2 counts Points of Focus as separate controls. PCI counts sub-requirements. MITRE counts sub-techniques.
- **Impact:** "Readiness %" is measured against an arbitrary denominator. An operator could present 80% of 106 mapped CIS safeguards as 80% CIS v8 readiness. This contradicts the MASTER_PLAN Phase 4B exit ("shows every … control") and the EPIC-042 acceptance criterion ("every control with a derived status").
- **Recommendation:** Load the authoritative control list from the framework JSON, show unmapped controls as "No source / manual". Show "mapped X of Y" on cards and worksheets. Normalise sub-items (HIPAA paragraphs, SOC 2 POF, PCI sub-requirements) into their parent control.

### UI-CMP-10 — High — The CMMC framework worksheet catalog is malformed and disagrees with `/ssp`
- **Location:** `catalog.ts:405` reads only `scoring.profiles`, but `cmmc.json` uses `scoring.maturityLevels` (L1/L2/L3). The registry CMMC mappings are the source of the bad IDs.
- **Evidence [V]:** `/frameworks/cmmc` has 158 "controls":
  - 60 L1 IDs, mostly FAR-clause sub-objectives such as `AC.L1-B.1.I[a]`, plus one malformed ID `AC.L1-B.1.Ic]`
  - 89 L2 practices
  - 9 L3 practices (`*.L3-3.x.xE`)

  `/ssp` uses the correct 110 practices and 320 objectives. CMMC has no profiles, so the enrolment target-level dropdown and the worksheet level filter do not appear. Essential Eight has the same problem (its `maturityLevels` are ignored).
- **Recommendation:** Build the CMMC worksheet from the same practice and objective catalog as the SSP. Map `maturityLevels` to profiles. Fix the registry IDs upstream.

### UI-CMP-11 — High — The same framework is attested in two disconnected places
- **Evidence [V]:**
  - `/frameworks/cmmc` writes `framework_control_decisions`. `/ssp` writes `sspRepo` (no framework decisions are passed to `createSspRoutes`, app.ts:1699-1762).
  - `/frameworks/cis-m365-v6` writes `framework_control_decisions`. `/cis-benchmark` writes `cisRepo` (app.ts:1765-1767).
  - POA&M "Propose" for `cmmc` reads framework decisions, not SSP answers.
  - The SSP document's POA&M section comes from SSP practice statuses (`domain/ssp/document-content.ts:44,228-258`), not from the POA&M register.
- **Impact:** Double data entry and contradictory status across pages, SSP and POA&M. An assessor can get an SSP that lists different gaps from the POA&M export.
- **Recommendation:** Pick one source of truth per framework. Either make the dedicated pages views over `framework_control_decisions` with framework-specific fields, or have the worksheet read and write through to the dedicated store. Generate the SSP POA&M appendix from the POA&M register.

### UI-CMP-12 — Medium — The same finding gets different statuses on different pages
- **Evidence [V]:**

| Raw status | Frameworks worksheet | CIS benchmark | SSP |
|---|---|---|---|
| `Info` | review → "Needs decision" (`rollup.ts:143`) | ignored (`cis-benchmark/merge.ts:101`) | counted as **pass** (`ssp/merge.ts:97`) |
| `Warning` | fail | fail | partial |
| `Skipped` | not-applicable | review | review |
| Fail + Pass | partial (`rollup.ts:196`) | — | — |

  For Fail + Pass, EPIC-042 §5.1 says "fail if any in-scope finding fails".

  The labels also differ by page:
  - Frameworks: In place / Inherited / Open-Failed / Partial / Needs decision / Accepted risk / Not applicable / Not licensed / Not assessed
  - CIS: pass / attested / fail / partial / accepted-risk / not-applicable / not-licensed / needs-answer
  - SSP: implemented / partially-implemented / planned / not-implemented / not-applicable, with responsibility customer / shared / inherited, and objectives met / not-met / N/A / not-assessed
  - POA&M: open / in-progress / proposed-closure / closed / deferred
  - Policies: draft / in-review / approved / published / retired
  - Test packs: Pass / Fail only

  "Inherited" is a decision on frameworks, a responsibility on SSP, and missing from CIS. The "Needs decision" KPI also counts `not-assessed` controls, which need a run, not a decision.
- **Recommendation:** One shared status-normalisation module in contracts and one shared label/badge component. Align roll-up with the spec or update the spec.

### UI-CMP-13 — Medium — Framework-specific adapters are missing or wrong
- **Location:** `catalog.ts:129-167,238-271,378`
- **Evidence [V]:**
  - **SCuBA:** the directive is always "Should", because registry SCuBA mappings carry no `profiles`.
  - **STIG:** CAT I/II/III is inferred from the check's severity, not from STIG data. All `V-*` rules land in one group titled "V".
  - **Essential Eight:** grouped as ML1/ML2/ML3, not by the eight strategies. The fallback titles keyed PA/POS/… never match. There is no ML target filter.
  - **Group titles:** catalog.ts reads `fw.controls`, but 13 of 15 framework files define `groups`. CMMC, NIST 800-53, FedRAMP, SCuBA, STIG and MITRE therefore show raw prefixes ("AC", "MS.AAD", "T1001").
  - **Filtering:** `frameworkMeta` (Required/Addressable, CAT, ML, Shall/Should) appears only as chips and cannot be filtered.
  - **ISO 27001:** an SoA rationale is captured, but there is no SoA export.
  - **PCI:** "compensating control" is a free-text reference only.
  - **HIPAA:** the Addressable rationale is never required.
- **Recommendation:** Fix group-name loading (`fw.groups`). Carry the SCuBA directive and STIG CAT from source data. Add meta filters and an ISO SoA export (CSV/Word). Require a rationale when an Addressable spec is marked N/A or not-implemented.

### UI-CMP-14 — Medium — The enrolment target profile is saved but does not affect scoring
- **Evidence [V]:** `buildFrameworkWorksheet` and `buildFrameworkHubCards` take no enrolment or targetProfile input (`rollup.ts:445-810`). The worksheet profile filter starts at "all" (`FrameworkWorksheet.tsx:262,306`). The fleet matrix shows `targetProfile` as text only. FedRAMP has profiles in its framework file but none in its mappings, so picking Low/Moderate/High would filter every row out [I].
- **Recommendation:** Score cards and fleet cells against the enrolled profile. Default the worksheet filter to it.

### UI-CMP-15 — Medium — The fleet matrix ignores per-framework client scope and has no trend or export
- **Location:** `bff/src/routes/frameworks.ts:617,620`
- **Evidence [V]:** The fleet handler loads runs and devices without `frameworkId`. The hub and worksheet scope per framework, which honours CUI-enclave tenant scope. CMMC readiness in the fleet can therefore differ from the client hub. EPIC-042 §3.4 asks for a trend; there is none, and no CSV/XLSX export.
- **Recommendation:** Use per-framework scope for each fleet cell. Snapshot readiness daily for the trend. Add an export.

### UI-CMP-16 — Medium — POA&M proposals differ from what the worksheet shows
- **Location:** `bff/src/routes/policies-poam.ts:783-806`; `app.ts:1930`
- **Evidence [V]:** Propose builds the worksheet **without device findings**, with `createClientAwareRunSource()` and no frameworkId (so enclave scope is ignored), and with the newest finding per check across mixed tenants instead of strictest-fails.
- **Impact:** Failing endpoint, server and network controls are never proposed. Tenants outside the enclave can mask failures, or add false ones.
- **Recommendation:** Call the same function the worksheet uses (`loadScopedRuns` plus `getDeviceFindings(scope, fw)`).

### UI-CMP-17 — Medium — SSP uses a different scope key from the Client Hub
- **Evidence [V]:** SSP resolves tenants with `"cmmc-2.0-l2"` (app.ts:1735-1741). The Client Hub saves the framework scope as `"cmmc"` (`app/clients/[id]/page.tsx:42,184`). An explicit CMMC tenant scope set by the operator is therefore ignored on `/ssp`, which falls back to the CUI-boundary heuristic (`db/src/clients-repository.ts:776-779`).
- **Recommendation:** Use one constant framework ID (`cmmc`) everywhere.

### UI-CMP-18 — Medium — Editing a published policy silently un-publishes it
- **Location:** `components/policies/PoliciesConsole.tsx:142,197-223`; `bff/src/domain/policies/rollup-bridge.ts:99`
- **Evidence [V]:** Opening a published policy sets `editState = "in-review"`, and "Save draft" sends `state: "in-review"`. `publishedPolicyFindings` keeps only `published` documents, so every mapped documentation control loses credit until someone re-publishes, with no warning. The UI also has:
  - no state selector (approve, send for review, retire)
  - no "Upload existing" (EPIC-046 §3.1)
  - no delete
- **Recommendation:** Keep the published version live while a new draft revision is edited. Add explicit lifecycle actions.

### UI-CMP-19 — Medium — POA&M console is incomplete
- **Location:** `components/poam/PoamConsole.tsx:30-41,243-248,448-452`
- **Evidence [V]:**
  - The framework list is hard-coded to 10 frameworks. SCuBA, Essential Eight, FedRAMP, ISO 27002 and MITRE are missing.
  - Weakness, plan, severity, owner, due date and milestones cannot be edited after creation, even though `updatePoamItem` supports all of them. The header copy promises milestones.
  - HTML export exists in the API but not in the UI.
  - "Close" has no confirmation and no evidence link (EPIC-046 US-7).
- **Recommendation:** Load frameworks from the hub. Add an edit drawer with a milestones editor. Require evidence or a passing status to close.

### UI-CMP-20 — Medium — Runs list is truncated, unscoped, and Compare loses context
- **Location:** `app/runs/page.tsx:60-76,96-128`; `bff/src/pagination.ts:5`
- **Evidence [V]:**
  - Only the first page is fetched (default limit 100), `nextCursor` is ignored, and the client-side filters run on that subset only.
  - The list is not scoped to the selected client.
  - Compare opens `/drift?baseRunId=…`, but nothing reads `baseRunId`.
  - Cancel has no confirmation, and errors appear as `alert()`.
- **Recommendation:** Use server-side filters with cursor paging, scope to the client by default, and fix the Compare deep link.

### UI-CMP-21 — Medium — New Run ignores current context
- **Location:** `app/runs/new/page.tsx:284-298`; `components/NewRunDialog.tsx:116,311,328,563-570`
- **Evidence [V]:** `NewRunDialog` supports `initialTenantId`, but the page never passes it (neither from the query nor from the shell). There is no "all in-scope tenants of this client" or "sections required by enrolled frameworks" option. Template Delete has no confirmation.
- **Recommendation:** Pre-fill from the shell and query, add a client target and a "framework-driven sections" preset, and confirm deletes.

### UI-CMP-22 — Medium — Exports are uneven, and the "assessor package" holds evidence only
- **Evidence [V]:** The CIS page has Word/HTML/CSV/JSON. SSP has Word/HTML. POA&M has Word/CSV. Policies have docx/html/md. Evidence has a ZIP. The framework worksheet, hub, fleet and coverage pages have **no export**. The evidence ZIP (`domain/evidence/export.ts`) contains artifacts, `manifest.json`, `index.csv` and a README only: no control status, attestations/justifications, SSP, POA&M or policies. The MASTER_PLAN line 491 ("produce the assessor package") is still unchecked.
- **Recommendation:** Add per-framework worksheet export (CSV/XLSX/Word, plus the SoA for ISO) and one "Assessor package" action. That package should bundle the worksheet status with decisions, the SSP, the POA&M, published policies with approval records, and the evidence ZIP, with one manifest.

### UI-CMP-23 — Medium — Compliance write actions have no UI permission gating
- **Evidence [V]:** None of the frameworks, evidence, POA&M, policies, SSP or CIS components check `Compliance.*.ReadWrite` / `Compliance.Ssp.ReadWrite`. The pages gate only remediation and run permissions. Read-only roles see Enrol, Save decision, Upload, Publish and Propose, and get a 403 after clicking.
- **Recommendation:** Use `usePermission` for each `*.ReadWrite`, and hide or disable those actions with a tooltip.

### UI-CMP-24 — Medium — Destructive actions without confirmation
- **Evidence [V]:**
  - Unenrol (`FrameworksHub.tsx:475-499`), which deletes the enrolment, target profile and scope note
  - Bulk "Clear decisions" (`FrameworkWorksheet.tsx:953-967`) and "Clear decision" (1636-1650)
  - POA&M Close (`PoamConsole.tsx:448-452`)
  - Catalog Remove repo (`app/catalog/page.tsx:231-239`)
  - Run Cancel (`app/runs/page.tsx:96-108`)
  - Template Delete (`NewRunDialog.tsx:563-570`)

  For contrast, custom-test delete does confirm.
- **Recommendation:** Add a confirmation dialog that shows the count and what will be lost. Offer undo for decision clears.

### UI-CMP-25 — Low/Medium — Secure Score "Fix" link drops tenant and check; trend unused
- **Location:** `app/secure-score/[tenantId]/page.tsx:63-65`
- **Evidence [V]:** The link is `/remediation?check=X` with no tenant. The remediation page ignores `check` and uses the shell tenant, which may differ from the score page's tenant. `/v1/tenants/:id/secure-score/trend` is used only by the report builder, not by this page.
- **Recommendation:** Include `tenantId`, support a `check` filter, and add a trend chart.

### UI-CMP-26 — Low — Evidence is not connected to decisions
- **Evidence [V]:**
  - Decision "evidence" is a free-text list (`FrameworkWorksheet.tsx:449-452,1619-1621`), not linked to Evidence Locker artifacts.
  - The worksheet shows no evidence count or freshness per control (EPIC-042 §3.2).
  - Upload links a single control, although the API allows 100. The control ID is free text with no catalog validation.
  - There is no client-side size check against the 15 MiB limit (`evidence.ts:52`), and base64 JSON adds about 33%.
- **Recommendation:** Add an artifact picker in the decision form, an evidence badge on each control row, a multi-control link picker, and size validation before upload.

### UI-CMP-27 — Low — Large lists and request-time cost
- **Evidence:** The worksheet renders every filtered control with no paging, virtualisation or sort [V]. For scale: MITRE 476, NIST 244, PCI 202, SOC 2 201. The fleet and coverage endpoints rebuild worksheets for every tenant × framework on every request, reading up to 20 runs with all findings per tenant (`frameworks.ts:617`, `CIS_MAX_RUNS_READ=20`), with no caching [I: slow at MSP scale].
- **Recommendation:** Virtualise rows, add sort, and cache per-tenant roll-ups keyed by the latest run ID and decision version.

### UI-CMP-28 — Low — Catalog repositories cannot be browsed
- **Evidence [V]:** `GET /v1/template-repos/:id/templates` has no web consumer. Repo cards link only to the external URL.
- **Recommendation:** Link each card to `/templates?repo=`.

### UI-CMP-29 — Low — Download links have no error handling
- **Evidence [V]:** Policy, POA&M, SSP, CIS and evidence downloads are plain `<a href>`. A 403 or 500 response downloads or opens raw JSON.
- **Recommendation:** Fetch the file as a blob, then show errors inline.

### UI-CMP-30 — Low — Demo mode has no compliance fixtures
- **Evidence [V]:** `data/demo-dataset.ts` has no handlers for frameworks, evidence, POA&M, policies, SSP or CIS. [I] These pages show errors or empty states in demo mode.

### UI-CMP-31 — Low — Hub cards miss EPIC-042 §3.1 fields
- **Evidence [V]:** No last-assessed time, no "controls with no source" count, and the hub ignores `latestRun`.

---

## 3. Operator journey gap walk

1. **Enrol client:** `/clients/new` works. It sets the current client, and from then on every compliance page uses the client ID, which triggers 01, 02 and 05 straight away. Data from before 0153 is not visible.
2. **Set environment profile:** this lives on `/clients/[id]` (client key) **and** `/tenants/[id]` (tenant key), so there are two profiles. The hub chip links to the wrong one (04). Awkward.
3. **Enrol frameworks:** the hub toggle works. The target profile does nothing to scoring (14). CMMC and Essential Eight have no level selection (10). Unenrol is unconfirmed (24).
4. **Run assessment:** `/runs/new` is not pre-filled for the client (21). There is no "client" target and no framework-driven section preset. Re-assess from a client worksheet targets the client ID (03). Test packs are broken (07). Custom tests cannot run (08).
5. **Review gaps:** readiness is computed over mapped controls only (09). Group titles are raw for 6 frameworks, and the SCuBA and STIG adapters are wrong (13). CMMC differs between `/frameworks/cmmc` and `/ssp` (10, 11). Status semantics differ across pages (12). There is no worksheet export (22).
6. **Remediate:** this works on `/remediation` and `/cis-benchmark` for the M365 tenant. It fails from client-scoped worksheets and the SSP (03). History is always empty (06). There is no rollback (only before/after evidence capture). The Secure Score "Fix" link loses context (25).
7. **Attest manual controls:** works on the worksheet (decision, inherited with provider/CRM, review date, bulk). There is no artifact linkage (26). The parallel stores need double entry (11). The UI does not gate on permissions (23).
8. **Collect evidence:** upload and collect work. Auto-captured evidence is hidden under client scope (02), and there is no per-control evidence view on the worksheet.
9. **Publish policies:** generate, edit and publish work, with approval-file archiving. Editing later silently un-publishes (18). There is no retire or upload-existing.
10. **Generate SSP and POA&M:** an SSP exists for CMMC only (EPIC-046 §3.2 asks for it per framework). POA&M proposals skip device findings and enclave scope (16). The SSP POA&M appendix is separate from the register (11). POA&M items cannot be edited and have no milestones UI (19).
11. **Export assessor package:** not possible in one step. The evidence ZIP has no statuses, SSP, POA&M or policies (22). Completing it means downloading about 5 files from 4 pages and building the bundle outside the portal.

---

## 4. UI enhancement ideas

1. **Client compliance cockpit** (`/clients/[id]/compliance`): one page with enrolled frameworks, readiness trend sparklines, open POA&M, stale evidence, policies due for review, and a "Next best action" list (reusing `recommendTenantAction`).
2. **One-click "Assessor package" wizard:** pick the framework and period, preview its contents (worksheet status and decisions CSV/XLSX, SoA for ISO, SSP Word, POA&M Word/CSV, published policies with approval artifacts, evidence ZIP), and sign everything with a single manifest hash.
3. **Unified status chip component** with a legend popover, used by all worksheets, SSP, CIS and fleet (fixes 12 visually).
4. **Control drawer, "Evidence" tab:** list linked artifacts with freshness, attach from the locker or upload inline, and set a freshness policy for the control.
5. **Coverage honesty bar** on every framework card: "mapped automated / manual / unmapped of N total".
6. **Framework-adapter filters:** HIPAA Required/Addressable, STIG CAT, E8 ML target, SCuBA Shall/Should, ISO SoA include/exclude, saved as views.
7. **Client-aware tenant picker** inside remediation and re-assess when a client has more than one M365 tenant (CUI enclave first).
8. **Readiness trend and diff since the last run** on the hub and worksheet ("12 controls changed: 8 fixed, 4 regressed").
9. **POA&M Kanban** (open → in progress → proposed closure → closed) with milestone timelines, due-date heatmap, and auto-close proposals linked to the passing run and evidence.
10. **Policy lifecycle timeline** (draft → review → approved → published → next review) with reminders, a "send for client approval" email or link, and a revision diff.
11. **Run-from-gap:** from a filtered worksheet, "Re-assess just these sections" with progress inline (partly exists; extend it to the client's tenants and test packs).
12. **Remediation rollback** using the captured `remediation-before` artifact where the command supports it, at least as guided manual steps.
13. **Keyboard-driven walkthrough** (J/K to move, 1–5 to set a decision) for long manual attestation sessions; virtualised rows.
14. **Fleet matrix:** CSV/XLSX export, framework column pinning, per-cell delta badges, and a drill-down to that client's open gaps.

---

## 5. Appendix: catalog statistics (verified via `buildFrameworkCatalogs` logic)

| frameworkId | file total | registry checks mapped | manual checks mapped | catalog controls | profiles in file | notes |
|---|---|---|---|---|---|---|
| cis-controls-v8 | 153 | 257 | 41 | 106 | IG1/IG2/IG3 | group names from `controls` (only file that has it) |
| cis-m365-v6 | 139 | 166 | 0 | 139 | E3/E5 L1/L2 | dedicated `/cis-benchmark` (separate store) |
| cisa-scuba | 134 | 52 | 0 | 47 | none | directive always "Should" |
| cmmc | 110 | 285 | 41 | 158 | none (`maturityLevels` ignored) | mixed L1 sub-objectives/L2/L3; dedicated `/ssp` |
| essential-eight | 24 | 140 | 3 | 28 | none (`maturityLevels` ignored) | groups ML1/2/3 |
| fedramp | 325 | 291 | 1 | 153 | 4 | mappings carry no profiles |
| hipaa | 59 | 167 | 36 | 192 | none | includes Privacy Rule 164.5xx |
| iso-27001 / iso-27002 | 93 | 272 / 271 | 39 | 74 | none | SoA note only |
| mitre-attack | 201 | 274 | 0 | 476 | none | 151 technique groups |
| nist-800-53 | 1189 | 292 | 41 | 244 | 4 | raw group titles |
| nist-csf | 106 | 257 | 40 | 73 | none | includes bare function IDs (e.g. "DE") |
| pci-dss | 63 | 277 | 36 | 202 | none | sub-requirements as controls |
| soc2 | 11 | 292 | 38 | 201 | none | Points of Focus as controls |
| stig | 148 | 13 | 10 | 20 | none | groups V/WN11/WN22/RHEL/NET; CAT from severity |

All 15 render through the same `FrameworkWorksheet` path. The route accepts any catalog `frameworkId` and returns 404 for unknown IDs. Only `cis-m365-v6` and `cmmc` also have dedicated pages.
