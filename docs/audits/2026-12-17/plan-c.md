# PLAN-C audit: MASTER_PLAN Phases 7–11, first-class Clients (#115), remote control (#106/#112/#117)

Audit date: 2026-12-17. HEAD `3df2ef98` (main). This was a read-only audit: no repo files were changed.

**Method**
- I read code with grep and Read across `portal/bff`, `portal/web`, `portal/db`, `agent/`, `deploy/meshcentral`, `src/M365-Assess/Network`, `src/M365-Assess/controls/policy-templates` and `docs/`.
- I ran two read-only Node probes against the built `portal/bff/dist`, from the scratchpad:
  - `check-policy-map.mjs`: policy-template control IDs against the portal framework catalog.
  - `check-rbac.mjs`: which built-in roles hold the sensitive permissions.
- Go is **not installed** on this host, so `go vet` and `go test` were not run. CI (`agent-ci.yml:65-82`) runs gofmt, vet, test and `-race` on Ubuntu and Windows.
- Two sub-reviews were delegated and spot-checked: the Go agent, and the EPIC-045…048 spec gap analysis. I re-verified every claim marked "verified" below that came from them.

**Legend**
- **Verified** means I read the code at the cited line, or the probe produced the result.
- **Inference** means a reasoned conclusion that I did not execute, or that depends on third-party behaviour such as MeshCentral or vendor APIs.

---

## 1. Per-item verification table

| # | Plan item (MASTER_PLAN line) | Claimed | Verified | Evidence |
|---|---|---|---|---|
| 7A.1 | Gather NinjaOne/Automate access (400) | `[ ]` | Not done (consistent) | No live vendor test anywhere. Every adapter test is a hand-written `vi.fn` fetch mock (`portal/bff/src/domain/fleet-devices/vendor-adapters.test.ts:37-205`, 4 tests). |
| 7A.2 | RMM adapter interface + per-client source assignment "APIs and UI" (402) | `[x]` | **Overstated** | The interface (`domain/fleet-devices/adapters.ts:63`) and the API (`routes/fleet-devices.ts:1421-1422`) exist. **There is no UI.** `saveTenantSourceAssignments` (`web/src/lib/fleetDevicesApi.ts:112`) is never imported by any component. Grepping `source-assignments\|assignedSources` in web components/app finds nothing. |
| 7A.3 | NinjaOne adapter: connect, test, **map organisations**, sync (404) | `[x]` | **Partial / Overstated** | The HTTP client is real (`vendor-adapters.ts:126-415`) and wired, because `app.ts:1955` passes `credentialStore`. But: <br>• `listOrganisations` is never exposed by a route. <br>• The web never calls `client-map`. <br>• Sync iterates only over the client maps (`fleet-devices.ts:351`). <br>So **from the UI a sync always syncs 0 devices.** No UI or API writes the vendor secret either (finding PLAN-C-05). "Recorded fixture contract tests" are synthetic mocks, not recordings. |
| 7A.4 | Unified device list + posture facts incl. **local admins, software** (406) | `[x]` | Partial | `/devices/all` and `buildDeviceFactFindings` are real (`rollup-bridge.ts:173`). The RMM adapters emit only `os-patch`, `disk-encryption` and `av-edr` (`vendor-adapters.ts:287,313,337,591,601,611`). There are no local-admin or software facts from RMM. |
| 7A.5 | ConnectWise Automate adapter (408) | `[x]` | Done (code); unverified live | `vendor-adapters.ts:418+`. The endpoint paths were not checked against vendor docs, and there is no live test. |
| 7A.6 | Reconciliation across Intune, Entra and RMM (409) | `[x]` | **Overstated** | `reconcileTenantDevices` (`reconciliation.ts:28-110`) only compares a device's sources against *assigned* sources, and assignments cannot be set in the UI. **Nothing ingests Intune or Entra devices into `fleet_devices`.** `upsertDeviceFromSource` is called only from RMM sync, manual POST, agent enrol and network import (grep). In practice the view reports only stale devices. |
| 7A.7 | Script dispatch: allow-list, **separate permission**, off by default, audited, evidence (410) | `[x]` | **Partial / Overstated** | What exists: the allow-list, off by default, the 16 KB limit and prototype-key rejection, and evidence capture (`fleet-devices.ts:1012-1206`). What is wrong: <br>• The "separate permission" is granted to the built-in **editor** role through `*.ReadWrite` (verified with `check-rbac.mjs`). <br>• The tenant-to-connection check **fails open** when no assignments exist, which is always the case from the UI (`:1076-1088`). <br>• The result is read once and never polled, so in-flight runs stay `queued`/`running` forever. <br>• There is no per-dispatch approval. |
| 7B.1 | ADR, **mTLS**/enrolment auth, **signed binaries**, independent review (414) | `[x]` | **Overstated** | ADR-0020 is still "Proposed". Agent auth is a bearer `X-Agent-Token`: **no mTLS, no pinning** (`agent/internal/portal/client.go:85-165`). No Authenticode or notarisation. The release workflow never embeds a signing key in published builds (PLAN-C-09). The text itself admits "independent security review pending". |
| 7B.2 | Read-only posture collector (Win/Linux) (417) | `[x]` | Done | 19 real checks (8 WIN, 5 SVR, 5 LNX, 1 MAC), each with tests and a constant command allowlist (`agent/internal/checks/*.go`, `probe/commands.go:195-249`). See §4. |
| 7B.3 | Gated remote remediation runner (421) | `[ ]` | Not done (consistent) | There is no command channel or runner in `agent/`. |
| 8.1 | Network source adapter interface (435) | `[x]` | Done | `adapters.ts` `NetworkSourceAdapter`, registry `:184+`. |
| 8.2 | NinjaOne network data (436) | `[x]` | Done (code) | `mapNinjaNodeClass` (`vendor-adapters.ts:90-120`). It inherits the mapping and credential gaps from 7A.3. |
| 8.3 | Auvik adapter: connect, **map sites**, sync (437) | `[x]` | Partial | The client is real (`vendor-adapters.ts:683+`), but site mapping is API-only, there is no site discovery route, and there is no UI (same gap as 7A.3). |
| 8.4 | Vendor-direct collectors (UniFi, SonicWall/FortiGate, **VMware vCenter**/Hyper-V) (439) | `[x]` | Partial | UniFi, firewall and Hyper-V collectors exist: 5,112 lines with Pester suites (`src/M365-Assess/Network/*.ps1`, `tests/Network/*`). **There is no VMware vCenter/ESXi collector.** Collectors are operator-run; there is no scheduled portal worker. Report import works but is capped by the 1 MB JSON body limit (PLAN-C-07). |
| 8.5 | Cross-source matching, both badges, conflicts shown (441) | `[x]` | Partial | The match order is serial, then MAC, then hostname, with `LIMIT 1` (`db/src/fleet-devices-repository.ts:656-700`). Ambiguous matches are **merged silently** where the SPEC says "shown, not merged". Hostname-only matching merges unrelated hosts (for example several `ubuntu` hosts). Conflicting facts are shown (`evaluate.ts:97-111`). |
| 8.6 | Firmware/EoS findings (442) | `[x]` | Done (logic); catalog empty | `evaluate.ts:115-160,252-280`. `firmware_references` has no seed rows, so every device evaluates to Review until an operator fills the catalog. |
| 8.7 | Exposure check limited to confirmed addresses (443) | `[x]` | Done, with caveats | A real TCP connect probe (`exposure-probe.ts:28-82`). Caveats: <br>• Scope entries are confirmed by the same operator who saves them. <br>• There is no public-IP check, so the BFF can port-scan internal or loopback addresses. <br>• It runs synchronously in the request. <br>• No schedule and no alert on new exposure. |
| 8.8 | Manual devices + attestation; boundary + diagram (444) | `[x]` | Partial | Attestation works, but expiry gives Review rather than `not-assessed` as the SPEC requires. The diagram upload exists in the API but **not in the UI** (`NetworkPostureConsole.tsx:266` saves only description and device IDs). The SSP boundary ignores this record. |
| 9.1 | 20 policy templates (content) (455) | `[x]` | **Done: real content** | All 20 files are present, 97–148 lines each, 2,244 lines in total. They are substantive and original (sampled `incident-response-plan.md` and `physical-protection-policy.md`): numbered sections, concrete "shall" statements, and severities and timelines. There are no TODO/TBD/lorem placeholders. `index.json` carries provenance (MIT, original text). |
| 9.2 | Per-client policy docs, versions, approval, publish (456) | `[x]` | Done | Migration 0143, publish with a required `approvedBy`, SHA-256 versions archived to the Evidence Locker. There are no separate `policies.publish` / `poam.manage` permissions. |
| 9.3 | Policy-to-control mapping satisfies doc controls (457) | `[x]` | **Partial** | `check-policy-map.mjs` found that **only 249 of 427 template→control mappings (58%) resolve to a control in the portal catalog.** Examples of the 178 that do not: NIST `PL-1`, `PM-1`, `IA-1`, `AT-1`; PCI `12.1.1`; HIPAA `164.316(a)`; CMMC `MA.L2-3.7.1`; ISO `5.2`. Many of these are exactly the "-1 policy and procedures" documentation controls the feature exists to satisfy. |
| 9.4 | SSP from live control status (458) | `[x]` | **Partial** | CMMC L2 / 800-171 only. Status comes from the latest M365 run plus the questionnaire (`routes/ssp.ts:235-236`), **not** from the EPIC-042 rollup, so device, network, Intune and policy findings never reach the SSP. There are no evidence-locker counts or policy links. |
| 9.5 | POA&M from failing controls; closure when passing (459) | `[x]` | Partial | `handleProposePoam` (`policies-poam.ts:766+`) builds its worksheet from runs and policies only; it has no `deviceFindings`. Endpoint, network and Intune failures therefore never open POA&M items or drive closure. The milestones API exists, but the UI only mentions milestones. |
| 9.6 | Export policies/SSP/POA&M (460) | `[x]` | Done | docx, html, md and csv routes (`policies-poam.ts:657-692`). No PDF. |
| 10.1 | Coverage-gaps dashboard (470) | `[x]` | Done, with a scope defect | `frameworks.ts:644-700` is a real computation. But it filters `isTenantAllowed(scope, t.id)` where `t.id` is now a **Client ID** (`app.ts:1812-1828`), so tenant-scoped operators see nothing (PLAN-C-04). It recomputes the full rollup for every client on every request. |
| 10.2 | Agent expansion decision + ADR (472) | `[x]` | Done (decision) | ADR-0021 and the plan text. ADR-0020 is still "Proposed"; the EPIC-048 SPEC is still "PARKED" and out of sync. |
| 10.3 | Security review + code-signing audit (481) | `[ ]` | Not done (consistent) | No `signtool`, `Set-AuthenticodeSignature`, cosign or notarytool in any workflow or script (grep). |
| 11.1 | Security review of whole portal "Completed" (485) | `[x]` | **Overstated** | The evidence is `security-audit.test.ts`: **3 tests** (`:62,214,224`) plus a runbook checklist. This is a self-review. It missed PLAN-C-01 (cross-tenant secret exfiltration via RMM `secretRef`), PLAN-C-02 (editor holds the dispatch permission) and PLAN-C-03 (remote-control isolation). The runbook claim "every tenant route enforces requireTenantInScope" is false for the global `/v1/integrations/rmm/*` routes. |
| 11.2 | Hosting + backup/restore (487) | `[x]` | Done, with caveats | `backup/portal-snapshot.ts` (`VACUUM INTO`, SHA-256 manifest), the admin routes, and the CLI `portal/scripts/portal-backup.mjs`. Caveats: <br>• Restore is CLI-only, by design. <br>• There is no web UI for snapshots (grep finds none). <br>• `routes/portal-snapshots.ts` has no route test file. <br>• Archives are unencrypted ZIPs of all client data, and the "tamper detection" is an unkeyed SHA-256, which gives integrity but not authenticity. |
| 11.3 | Decide public/private repo (488) | `[x]` | Done (decision); split not executed | `docs/portal/PRIVATE-REPO-SPLIT-GUIDE.md` and `prepare-private-split.mjs`. |
| 11.4 | Runbook (489) | `[x]` | Done (112 lines), contains inaccurate claims | `docs/portal/PRODUCTION-READINESS-RUNBOOK.md` §2: see PLAN-C-12. |
| 11.5 | Real-client dry run (490) | `[ ]` | Not done (consistent) | HANDOFF records only a test-tenant dry run (#109). |
| — | First-class Clients (#115, migration 0153) | Not tracked in MASTER_PLAN | Partial; regression risk | See §3 and PLAN-C-04 and PLAN-C-06. MASTER_PLAN has no item for it, there is no spec or ADR, and HANDOFF still lists it as an *open* PR. |
| — | Remote control (#106/#112/#117) | Done per HANDOFF | Partial; isolation not enforced | See PLAN-C-03, PLAN-C-07 and PLAN-C-10. |

---

## 2. Findings

### PLAN-C-01: Critical. Any RMM-write operator can exfiltrate any secret in the portal keystore, across tenants
- **Location:**
  - `portal/bff/src/routes/fleet-devices.ts:258-280` (create) and `:282-315` (update)
  - `portal/bff/src/domain/fleet-devices/vendor-adapters.ts:38-66,132-146,195`
  - `portal/bff/src/credentials/store.ts:65-90`
  - `portal/bff/src/routes/remote-control.ts:250-255`
- **Evidence (verified):**
  - `secretRef` on an RMM connection is any operator-supplied string (`requireString(body,"secretRef",500)`).
  - The keystore has one global namespace keyed by `sha256(ref)`, and `requireRef` only checks that the ref is non-empty.
  - `resolveJsonSecret` falls back to `{ token: raw }` when the secret is not JSON. NinjaOne then sends `Authorization: Bearer <raw secret>` to the operator-chosen `baseUrl`, and `normalizeBaseUrl` also allows `http://`.
  - Tenant credential `secretRef`s are returned by the credentials API (`routes/credentials.ts:279`).
  - The MeshCentral login-token key is stored at the fixed ref `remote-control:meshcentral:login-token-key`.
  - RMM connection routes are global, with no tenant scope.
- **Impact:** an operator with `Integrations.Rmm.ReadWrite` can create a connection with `secretRef` set to another tenant's app secret, or the MeshCentral key, and a `baseUrl` they control. Pressing **Test** delivers the secret to them.
  - The built-in **editor** role holds this permission.
  - The MeshCentral key lets them mint login tokens for the shared broker account, which means remote control of every client device. That last step is an inference about MeshCentral behaviour.
- **Recommendation:**
  - Mint RMM secret refs on the server under a namespace such as `rmm/<connectionId>`.
  - Add a write-secret route so the UI never handles refs.
  - Reject client-supplied refs outside that namespace.
  - Allow-list vendor hostnames or require `https` plus an operator-admin permission.
  - Never fall back to sending a raw secret as a bearer token.

### PLAN-C-02: High. The "separate" RMM script-dispatch permission is held by every editor, and the tenant binding fails open
- **Location:** `portal/bff/src/rbac/base-roles.ts:44-49`; `routes/fleet-devices.ts:75-83,1076-1088`.
- **Evidence (verified with `check-rbac.mjs`):** `editor` is allowed `Endpoint.RmmScriptDispatch.ReadWrite`, `Integrations.Rmm.ReadWrite`, `Endpoint.Agents.ReadWrite` (global agent-release publishing) and `Endpoint.Network.ReadWrite`. The isolation check runs only `if (assignedConnectionIds.length > 0)`, and assignments cannot be created from the UI.
- **Impact:** the MASTER_PLAN, runbook and `security-audit.test.ts` claims of a "dedicated separate permission" and "tenant-to-connection assignment enforced" do not hold for default role assignments.
- **Recommendation:**
  - Rename the dispatch, agent-release and remote-control permissions outside the `*.ReadWrite` pattern, for example to `CIPP.Admin.*`, or add them to the editor's excludes.
  - Make the connection-to-tenant binding fail closed, deriving it from `rmm_client_maps`.
  - Add tests that use the editor role.

### PLAN-C-03: High. Remote-control tenant isolation and attended consent are advisory, not enforced
- **Location:** `portal/bff/src/routes/remote-control.ts:257-260,555-600`; `domain/remote-control/meshcentral.ts:118-135`.
- **Evidence (verified, portal side):**
  - Every operator gets a login token for one shared MeshCentral account (`meshUser: config.meshcentralUser`, default `portal-broker`).
  - Node scoping is a `gotonode` URL parameter. `hide=31` hides MeshCentral's chrome. Attended consent is a client-side `consent=1` URL parameter.
  - The group-isolation check applies only when both `policy.meshGroupId` and `link.meshGroupId` are set.
  - Device-to-node links are typed by the operator and not verified.
  - The portal's `tokenTtlSeconds` (30–900) is not encoded in the token, which carries only `time`, so MeshCentral's own login-token window applies.
- **Inference (MeshCentral behaviour):** the browser holding the token is signed in as the broker account. The operator can edit the URL or open other nodes or groups across all clients, and can drop `consent=1`. Session attribution inside MeshCentral is one shared identity.
- **Recommendation:**
  - Use one MeshCentral user per operator, or per client device group, with group-level rights.
  - Enforce consent through device-group `userConsentFlags`.
  - Make `meshGroupId` mandatory and verified.
  - Verify the token lifetime against MeshCentral.
  - Document the residual risk in ADR-0021.

### PLAN-C-04: High. The Clients feature breaks tenant-scoped operators on every compliance page
- **Location:**
  - `portal/web/src/lib/useCurrentClient.ts:27-31`
  - `web/src/components/shell/TenantBar.tsx:99-108`
  - `bff/src/rbac/scope.ts:19-21`
  - `bff/src/routes/policies-poam.ts:299` (and every `requireTenantInScope` in fleet-devices, network-posture, evidence, ssp, frameworks and remote-control)
  - `bff/src/routes/frameworks.ts:588,650`
- **Evidence (verified by reading the code; not executed):**
  - The 9 compliance pages send the **Client ID** (`cli_<tenantId>`) as `:tenantId`: devices/all, agents, network, policies, poam, ssp, evidence, frameworks and frameworks/[id].
  - Choosing any tenant in the top bar also sets the owning client (`TenantBar.tsx:104`), so this path is the default.
  - `isTenantAllowed` checks `scope.tenantIds.includes(id)` literally, and no route maps client IDs to the tenant IDs they contain. Only `routes/clients.ts:156-173` understands that mapping.
  - A caller scoped to `[tenantX]` therefore gets 403 on `cli_tenantX` across all compliance routes, and sees an empty coverage-gaps and fleet matrix (`frameworks.ts:588,650`).
  - `clients.test.ts` has 4 tests, all with `tenantScope.all: true`.
- **Recommendation:** add a central `requireScopeAccess(caller, scopeId)` that resolves a Client to its tenants with `every`/`some` semantics, use it in all scope-keyed routes, and add tests with scoped operators.

### PLAN-C-05: High. RMM and Auvik onboarding cannot be completed from the UI, so "live HTTP client" is overstated
- **Location:** `web/src/components/fleet-devices/AllDevicesConsole.tsx:257-270,848`; `web/src/lib/fleetDevicesApi.ts` (no client-map function); `bff/src/routes/fleet-devices.ts:341-420`.
- **Evidence (verified):**
  - **Credentials:** the UI accepts a free-text `secretRef` (placeholder `keystore://rmm/...`), but no route writes RMM secrets. `writeSecret` is called only in `credentials.ts`, `onboard.ts`, `remote-control.ts` and `connector-secret.ts`.
  - **Organisation/site discovery:** no route calls `listOrganisations`, and no web code calls `/client-map`.
  - **Sync:** it iterates over client maps, so it syncs nothing until a map is created by hand-written API calls. There is no scheduled sync (no RMM timer in `scheduler/system-timers.ts`), no paging or `since` parameter, no backoff, and all vendor calls run inside the HTTP request.
- **Recommendation:**
  - Add a "set credential" flow that mints the ref (this also fixes PLAN-C-01).
  - Add an organisations/sites discovery route and a mapping UI with suggested matches.
  - Add a source-assignment UI.
  - Move sync to the job queue with a schedule.

### PLAN-C-06: High. Clients migration 0153 strands compliance data recorded before it under the M365 tenant ID
- **Location:** `portal/db/migrations/0153_clients.sql:92-130`; `bff/src/app.ts:945-951,1812-1828`; `web/src/app/clients/[id]/page.tsx:872`.
- **Evidence (verified):**
  - The migration wraps each tenant in a `cli_<tenantId>` client, but **does not re-key** any data that is keyed by scope ID:
    - policies and POA&M
    - evidence artifacts
    - framework decisions and enrolments
    - environment profile
    - fleet devices and agents
    - network posture
    - remote-control policies
  - Only `clients-repository.ts` reads `client_tenants` (grep). Only runs and Intune drift are resolved client-aware (`resolveClientM365TenantIds`).
  - The Client hub edits the environment profile under the client ID (`TenantEnvironmentProfilePanel tenantId={client.id}`), while `/tenants/[id]` edits it under the tenant ID, so the two profiles diverge.
- **Inference:** after the upgrade, policies, evidence and devices that already existed vanish from the compliance pages, and readiness drops.
- **Recommendation:** add a forward migration (0154) that re-keys scope-keyed rows from `tenantId` to `cli_<tenantId>`, or have repositories union over the client's tenants. Pick one canonical key for the environment profile.

### PLAN-C-07: Medium. The 1 MB JSON body cap makes advertised upload limits unreachable
- **Location:** `portal/bff/src/server.ts:18,260`.
- **Evidence (verified):** there is no route-level `maxBodyBytes` override, and none of these routes uses `rawBody`. The base64 JSON uploads advertise:

| Upload | Advertised limit | Location |
|---|---|---|
| Remote-session recordings | 50 MB | `remote-control.ts:73` |
| Evidence Locker | 15 MiB | `evidence.ts:52` |
| Policy approval PDFs | 10 MB | `policies-poam.ts:567` |
| Agent evidence | 10 MB | `fleet-devices.ts:1242` |
| Firewall config | 5 MB | `network-posture.ts:78` |

  The real ceiling for all of them is about 750 KB of decoded content.
- **Impact:** inference: session recording archival (an ADR-0021 decision) fails for any realistic recording.
- **Recommendation:** use `rawBody` streaming uploads, or per-route body limits.

### PLAN-C-08: Medium. Policy-to-control mapping misses 42% of its targets
- **Location:** `src/M365-Assess/controls/policy-templates/index.json`; `portal/bff/src/domain/policies/templates.ts:86-238`; catalog `bff/src/domain/frameworks/catalog.ts:439`.
- **Evidence (verified with `check-policy-map.mjs`):** for each framework, the number of template mappings that resolve to a catalog control:

| Framework | Resolved / mapped |
|---|---|
| cis-v8 | 32/39 |
| cmmc | 46/63 |
| hipaa | 35/77 |
| pci | 29/57 |
| nist-800-53 | 37/95 |
| soc2 | 34/42 |
| iso | 36/54 |

  Unresolved IDs satisfy nothing. `information-security-policy` has `cmmc: []` where the SPEC says "all".
- **Recommendation:**
  - Add the documentation-only controls to `manual-controls.json`, or remap the templates to IDs the catalog contains.
  - Add a CI test asserting that every template control ID resolves.

### PLAN-C-09: High. Agent release signing does nothing in shipped builds, and the BFF does not verify signatures
- **Location:**
  - `.github/workflows/agent-release.yml:11-14,44,57-60,103-104,115-124`
  - `agent/internal/version/version.go:31`
  - `agent/internal/app/update.go:119-121`
  - `portal/bff/src/routes/fleet-devices.ts:1325-1385`
- **Evidence (verified by the sub-review; spot-checked):**
  - Keys are injected only on `workflow_dispatch`, but publishing happens only on tag pushes, so published binaries carry no key and `update --check` fails closed with exit 5.
  - The manifest signature is the placeholder `<BASE64_ED25519_SIGNATURE_OVER_STATEMENT>`.
  - `update` checks but never installs.
  - The BFF `PUT /v1/agent-releases` accepts any non-empty `signature` string, is global, and is open to anyone with `agentsWrite`, which includes editor.
  - `minSupportedVersion` is unsigned.
  - There is no Authenticode, notarisation, SBOM, MSI/deb/rpm, or Windows service installer.
- **Recommendation:**
  - Settle custody of the signing key and sign in a protected job.
  - Verify Ed25519 on the server at PUT.
  - Restrict publishing to a platform-admin permission.

### PLAN-C-10: Medium. #117 MeshAgent/RustDesk ID discovery is half-built
- **Location:** `agent/internal/checks/remotecontrol.go:20-108`, `agent/internal/probe/commands.go:224-235`; BFF check-in `fleet-devices.ts:831-958`.
- **Evidence (verified):**
  - The agent sends `remoteControl` on every check-in. The BFF never reads it: grepping `remoteControl` in `fleet-devices.ts` finds nothing, and #117 touched no portal file. Device-to-node links remain manual (`remote-control.ts:430-440`).
  - The agent now runs third-party binaries (`meshagent -nodeid`, `rustdesk --get-id`) as root or SYSTEM. This breaks the agent's "system tools only" premise.
  - README and ADR were not updated.
- **Recommendation:** read the IDs from files instead of running the binaries, implement BFF ingestion with validation (this would also allow verified links for PLAN-C-03), and update the docs.

### PLAN-C-11: High. Agent check-ins can pin control results and hijack device records
- **Location:** `fleet-devices.ts:784-805,880-895`; `domain/fleet-devices/rollup-bridge.ts:153-200`; `db/src/fleet-devices-repository.ts:656-700`.
- **Evidence (verified):**
  - `observedAt` is taken from the client.
  - The "newest" comparison is a plain string `>`.
  - A fact whose timestamp does not parse, or lies in the future, is never stale.
  - `checkId` is any string up to 64 characters, so one forged fact such as `observedAt:"9999…", status:pass` overrides later honest results for that device and check.
  - Enrolment matches an existing device by client-supplied serial, then MAC, then hostname, and does not revoke the prior agent.
  - Enrolment tokens allow 25 uses by default (up to 1000) and last up to 90 days, although ADR-0020 says "one-time".
  - There is no rate limiting on anonymous agent endpoints (`auth/rate-limit.ts:80-108`).
- **Recommendation:**
  - Use server receipt time and clamp future timestamps.
  - Restrict `checkId` to the agent's catalog.
  - Do not match agent enrolments by hostname alone.
  - Revoke earlier agents on re-enrol.
  - Rate-limit agent endpoints and cap facts per check-in.

### PLAN-C-12: Medium. Runbook and MASTER_PLAN contain inaccurate security assertions
- **Location:** `docs/portal/PRODUCTION-READINESS-RUNBOOK.md:29-35`; `MASTER_PLAN.md:402-416,485`.
- **Evidence (verified):**
  - "Every tenant route enforces requireTenantInScope" is false: RMM connections are global (`fleet-devices.ts:1399-1410`).
  - "Requires dedicated `Endpoint.RmmScriptDispatch.ReadWrite`" is granted to editor.
  - "Tenant-to-connection assignment enforced" fails open.
  - "Signed releases … detached signature" is unverified.
  - MASTER_PLAN 7B claims mTLS and signed binaries.
  - The 7A.2 "UI" does not exist.
  - 11.1 is labelled "Completed" while being a 3-test self-review.
- **Recommendation:** downgrade these boxes to `[~]` with the gaps listed. Treat 11.1 as open until an external review is done.

### PLAN-C-13: Medium. RMM connections and evidence are not tenant-scoped
- **Location:** `fleet-devices.ts:248-325`; `fleet-devices.ts:1183-1186`.
- **Evidence (verified):**
  - Any tenant-scoped operator with `Integrations.Rmm.Read` lists every client's RMM connections and their sync errors. With write access they can edit or delete them, or switch on `dispatchEnabled`.
  - Dispatch evidence is filed under `frameworkId:"cis-controls-v8", controlId:<checkId>`, which links a check ID as if it were a CIS safeguard ID.
- **Recommendation:** scope connections to clients, for example through their client maps, or require global scope for connection CRUD. Fix the evidence link mapping.

### PLAN-C-14: Medium. SSP and POA&M ignore non-M365 telemetry
Covered under items 9.4 and 9.5 above (`routes/ssp.ts:235-236`, `policies-poam.ts:766-805`).
- **Recommendation:** feed `getDeviceFindings` and `getPolicyFindings` into both SSP and POA&M proposals, using the same worksheet the frameworks page uses.

### PLAN-C-15: Low. Exposure probe can be pointed at internal addresses
- **Location:** `domain/network-posture/exposure-probe.ts:45-82`.
- **Evidence (verified):** scope entries are confirmed by the operator who saves them, with no public-IP or RFC1918, loopback or link-local block.
- **Recommendation:** refuse private, loopback and link-local targets, require a second confirmer, and move scanning to a worker.

### PLAN-C-16: Low. Documentation and tracking drift
- HANDOFF still lists `feat/first-class-clients` as an open PR (merged as #115) and gives agent 0.3.0 (now 0.3.1).
- MASTER_PLAN has no item for the Clients feature.
- The EPIC-045…048 SPECs are all "Drafted", EPIC-048 is "PARKED", and none has child tickets.
- On the agent side:
  - Agent README says "sixteen checks" and "macOS is not a target".
  - ADR-0020 cites check set 1.1.0.
  - The BFF announces `DEFAULT_CHECK_SET_VERSION = "1.0.0"` (`fleet-devices.ts:86`) against agent check set 1.2.0, so every enrolment prints a mismatch warning.
- **Recommendation:** reconcile these documents.

---

## 3. Clients feature (#115): how far it reaches

| Surface | Client-aware? | Evidence |
|---|---|---|
| Top bar | Yes. Client selector plus a Tenant/Enclave sub-selector; picking a tenant auto-selects its client | `TenantBar.tsx` |
| Compliance pages: devices/all, agents, network, policies, poam, ssp, evidence, frameworks, frameworks/[id] | Yes. They use `useCurrentClientScopeId`, which **prefers the Client ID** | grep `useCurrentClientScopeId` (9 pages) |
| Frameworks rollup: runs, Intune drift, enclave strictest-fails | Yes. `resolveClientM365TenantIds`, `createClientAwareRunSource` | `app.ts:945-972,1855-1866` |
| Policies variable substitution | Yes. `getTenantInfo` resolves the client | `app.ts:1918-1928` |
| Fleet/coverage matrix (`/frameworks/fleet`, `/frameworks/coverage-gaps`) | Partly. Lists clients instead of linked tenants, but scope filtering breaks for scoped operators | `app.ts:1812-1828`, `frameworks.ts:588,650` |
| SSP | Partly. Runs resolve through the client (`app.ts:1735`); profile and responses are keyed by client ID | — |
| ~119 M365 pages (Intune, Exchange, Entra, Defender, SharePoint, alerts, drift, remediation, scripts…) | No. They use `useCurrentTenantId`, which is the client's primary or enclave tenant. This is acceptable for M365-native pages | grep `useCurrentTenantId` |
| `TenantSelector` direct users: dashboard, standards/alignment, NewRunDialog | Tenant only | grep `TenantSelector` |
| RMM connection mapping (`enclaveTenantId`, `siteLabel`) | API only, no UI | `fleet-devices.ts:446-455` |
| RBAC for scoped operators | **Broken** outside `/v1/clients` | PLAN-C-04 |
| Existing data under tenant IDs | **Not migrated** | PLAN-C-06 |

**Conclusion:** the Clients feature is integrated into the top bar and the compliance pages, but not into RBAC scope resolution or the data model. M365 pages correctly stay tenant-level.

---

## 4. Go posture agent (`agent/`): summary

- **Checks (verified):**

| Group | Count | Checks |
|---|---|---|
| WIN | 8 | DISK, ADMIN with LAPS, EDR, PATCH, FIREWALL, LOCK, USB, DNS |
| SVR | 5 | PATCH, HARDEN (SMB signing / RDP NLA), LOGGING, BACKUP (never passes; best is review), STIG sample (never passes) |
| LNX | 5 | SSH (`sshd -T` + ciphers), PATCH, FW (ufw/firewalld/nft), AUDIT (auditd/sudoers/rsyslog), SERVICES (port-only grading) |
| MAC | 1 | BASE (FileVault, firewall, Gatekeeper, MDM); built in CI but never run on a Mac |

  No stubs or always-pass checks. All commands come from a constant allowlist and run through `exec.CommandContext` without a shell, so I found no injection path.
- **Enrolment:**
  - `agtok_` tokens are stored hashed, used inside a transaction, and limited by use count and expiry.
  - `agsec_` per-agent secrets are stored as SHA-256 and compared in constant time.
  - On disk the secret file is 0600 on Linux and has a protected DACL on Windows (no DPAPI).
  - TLS 1.2 minimum, no redirects.
  - **No mTLS and no pinning.**
- **Check-in and evidence:**
  - Tenant and device are derived on the server from the agent record, so isolation is sound.
  - `observedAt` and `checkId` are trusted (PLAN-C-11).
  - There is no replay protection or rate limiting.
  - The advertised 10 MB evidence limit is capped at 1 MB.
- **Release:** Ed25519 verification of a manifest statement, `update --check` only, no self-update or rollback (PLAN-C-09).
- **Remaining gaps:**
  - Remote remediation runner: not built.
  - Independent security review: none found.
  - No Windows service installer, MSI or intunewin; a Linux systemd unit only.
  - The collector role is a stored flag only.
  - The log file grows without bound in a long-running service.
  - The `caCertFile` permissions are not checked.

---

## 5. Spec gap analysis: EPIC-045…048 acceptance criteria not implemented

All four SPECs are still "Drafted" with their §10 acceptance boxes unchecked. EPIC-048 is "PARKED" even though the agent is built.

**EPIC-045 (RMM)**
- No organisation→tenant mapping UI with suggested matches, and no route to list organisations.
- No source-assignment UI.
- No scheduled or incremental sync, no paging or backoff.
- No local-admin or software facts from RMM.
- No automatic Intune or Entra ingestion for reconciliation.
- Ambiguous matches are merged rather than shown.
- Dispatch has no completion polling and no verify step, no per-dispatch approval or second approver, and no `rmm-script` remediation step kind.
- No RMM credential entry path.

**EPIC-046 (policies, SSP, POA&M)**
- No template library POST/PUT; templates are files only.
- No Word upload of an existing policy.
- No separate `policies.publish` / `poam.manage` permissions.
- SSP is CMMC only, is not built from the EPIC-042 rollup, has no evidence-locker counts or policy links, and has no `/compliance/{framework}/ssp`.
- POA&M ignores device, network and Intune failures.
- Closure does not auto-attach evidence.
- No milestones UI.
- No PDF via the EPIC-005 pipeline.

**EPIC-047 (network)**
- Auvik site mapping UI and site discovery.
- Firmware/EoS catalog seeding: empty by design, so every device sits at Review.
- Expired attestations should become `not-assessed` (they become Review).
- No UI for diagram upload.
- No alert on new unaccepted exposure.
- No scheduled exposure scan, no separate `network.scan` permission, no public-IP validation.
- No alert on stale config backups.
- No VMware collector.

**EPIC-048 (agent)**
- No signed self-update with rollback.
- No Intune/RMM packaging (MSI, intunewin).
- No working collector role.
- No `agent_runs` table.
- The check-in response does not return target or check-set version.
- No separate `agents.release` permission.
- No independent security review.
- The SPEC's "remote control out of scope" statement contradicts ADR-0021 and should be updated.

---

## 6. Verified facts vs inference

**Verified** (code read at the cited line, or produced by a probe):
- PLAN-C-01: the secretRef path, the global keystore namespace, the bearer fallback and the editor grant.
- PLAN-C-02: the RBAC grants and the fail-open check.
- PLAN-C-04 and PLAN-C-06: code paths only, not executed.
- PLAN-C-05: the absence of the UI, routes and timers.
- PLAN-C-07: the body cap.
- PLAN-C-08: the probe output.
- PLAN-C-09, PLAN-C-10, PLAN-C-11: confirmed by sub-review and spot-checked.
- The content quality of the policy templates.

**Inference:**
- MeshCentral's behaviour with a shared broker token and the `consent` parameter (PLAN-C-03).
- The user-visible effect of PLAN-C-06 on existing data. I did not run an upgrade.
- The vendor endpoint paths match the real NinjaOne, Automate and Auvik APIs: not checked.
- Recordings over 750 KB failing in practice.
