# 0021 — Remote control is provided by embedding MeshCentral, not by the posture agent

- **Status:** Accepted
- **Date:** 2026-12-10

## Context

Phase 10 of `MASTER_PLAN.md` left one question open: whether the first-party agent should grow remote access (screen sharing, remote control, session recording) so that the portal can replace the remaining RMM dependencies. The owner wants that capability and does not want to depend on an RMM vendor's roadmap for it.

Two things make this a decision worth recording, not a feature to add when convenient:

- **The posture agent is defined by what it cannot do.** [ADR 0020](ADR-0020-portal-agent.md) makes the agent strictly read-only: no remote shell, no command execution on request, no inbound listener, and nothing from the portal reaches a command, a path, or a registry key. That boundary is why the agent is easy to deploy on a client's servers and easy to defend in a security review. Remote control is the opposite capability.
- **Remote control is the highest-risk surface an MSP tool can carry.** It is one-to-many, interactive, SYSTEM-level access to client machines. The Kaseya VSA incident (July 2021) and the ScreenConnect authentication bypass (CVE-2024-1709, February 2024) both turned a flaw in a remote-management product into simultaneous access to its customers' customers.

Writing the capture-and-stream code is the small part of building this. The cost is in the long tail: Windows session handling (a service cannot see the desktop; UAC prompts, the lock screen, session switching and RDP sessions each need their own handling), Wayland on Linux, relay servers for machines behind NAT, code signing and EDR reputation for a binary that behaves like remote-access malware, and owning the authentication path of a product that attackers target first.

Mature open-source engines already cover that tail. Tactical RMM, for example, does not implement remote desktop itself; it embeds MeshCentral.

## Decision

Remote control is **integrated, not built**, and it stays **outside the posture agent**.

Sub-parts:

- **MeshCentral is embedded first.** The portal presents MeshCentral's remote desktop, terminal and file access behind the portal's own sign-in and permissions. MeshCentral's own agent provides the capability on the machine.
- **RustDesk is the fallback, loosely integrated.** If MeshCentral proves insufficient, a self-hosted RustDesk deployment is stood up as a separate product and linked from the portal (a device page opens a session), the way ConnectWise Automate and ScreenConnect are two products with a link between them.
- **The posture agent's boundary does not change.** Nothing in `agent/` gains remote control, a listener, or command execution. Remote control is a separate binary with a separate install decision per machine, so a machine that only needs posture checks carries none of that surface.
- **No native engine for now.** A first-party capture, streaming and input implementation is built only if an embedded engine blocks a concrete need, and that would be a new ADR.

## Consequences

**Positive**

- Remote control is available without owning session handling, NAT traversal, or a streaming protocol.
- The read-only guarantee in ADR 0020 stays true and stays testable (`agent/internal/app/source_boundary_test.go`).
- A client can accept the posture agent without accepting remote control.
- Licensing is clean: MeshCentral is Apache 2.0 and can be embedded; RustDesk is AGPL-3.0, and keeping it a separately hosted product that the portal only links to keeps its licence away from portal code.

**Negative**

- Two agents on machines that want both capabilities, with two update channels and two things for EDR products to allowlist.
- The portal depends on an upstream project's release cadence and security fixes for its most sensitive feature.
- MeshCentral keeps its own device and user model; the portal must map its tenants and devices onto it and keep the two in step.
- The embedded interface will not look or behave exactly like the rest of the portal.

**Failure modes and mitigations**

- *A vulnerability in the embedded engine exposes every client at once* → the engine is never reachable without portal sign-in in front of it; it is patched on upstream's security releases; remote control is a separate permission, off by default per client, and every session is audited.
- *Remote control creeps into the posture agent "just this once"* → the source-boundary test fails the build if agent code starts a process anywhere but the allowlisted probe runner, opens a listener, writes a file outside its state and output code, or writes to the registry.
- *The engine's own accounts become a second way in* → operators do not hold standing MeshCentral or RustDesk credentials; access is brokered by the portal.
- *Upstream is abandoned or relicensed* → the integration is a thin seam (launch a session for a device, record that it happened); swapping MeshCentral for RustDesk or another engine does not touch the posture agent or the control model.

## Not decided here

- Where the MeshCentral server is hosted and how it is exposed.
- Whether unattended access is offered, or attended (user-consented) sessions only.
- Session recording: whether it is on, where recordings are kept, and for how long.
- How the MeshCentral agent is deployed (alongside the posture agent, or by Intune/RMM).
- Whether a first-party management agent with allow-listed script execution is built. That is a separate capability and needs its own decision.

## Alternatives considered

- **Add remote control to the posture agent.** Rejected: it voids the read-only boundary that ADR 0020 exists to protect, and puts the remote-control attack surface on every machine that only needs posture checks.
- **Build a native remote-control engine.** Rejected for now: the code is quick to write, but session handling, relays, signing and owning the security of the authentication path are not, and mature engines already exist.
- **Keep using an RMM vendor's remote control (ScreenConnect, NinjaOne).** Rejected as the long-term answer: the aim of Phase 10 is to remove those dependencies. It remains usable until the embedded engine is in place.
- **RustDesk first.** Not chosen as the first step: its AGPL licence rules out embedding in the portal, so it can only ever be a linked product. It is kept as the fallback.
- **Apache Guacamole (clientless RDP/VNC/SSH gateway).** Not chosen: it needs network reach from the gateway to each machine and has no agent for machines behind NAT.

---

## See also

- [`ADR-0020-portal-agent.md`](ADR-0020-portal-agent.md) — the read-only posture agent this decision leaves unchanged
- [`../../agent/internal/app/source_boundary_test.go`](../../agent/internal/app/source_boundary_test.go) — the test that pins the agent's boundary
- [`../../MASTER_PLAN.md`](../../MASTER_PLAN.md) — Phase 10, where this question was raised
- [`README.md`](README.md) — back to the ADR index

---

## Addendum — Operational defaults (2026-12-11)

- **Status:** Accepted
- **Date:** 2026-12-11

The decision above is unchanged. This addendum records the operational defaults that `MASTER_PLAN.md` decided on 2026-12-11 for four of the five items listed under "Not decided here", and where each is implemented. The fifth item, a first-party management agent with allow-listed script execution, is still undecided.

| Open question | Default |
|---|---|
| Where MeshCentral is hosted and how it is exposed | Self-hosted alongside the portal. It listens on a private port behind a TLS reverse proxy; port 443 on the proxy is the only public entry. Only the portal's origin may embed it. |
| Unattended or attended sessions | Attended by default: the user is prompted and must accept. Unattended access is a per-client opt-in that requires the client's approval (approver and date) to be recorded first. Every session is audited, and the user is notified in both modes. |
| Session recording | On for every session, recorded on the server. Recordings are archived to the Evidence Locker and kept under its retention policy; the copy on the MeshCentral host is a short-lived staging copy. |
| How the MeshCentral agent is deployed | By Intune (Win32 app) or by an RMM tool, per client. It is never bundled with, or installed by, the posture agent. |

How the defaults are carried out:

- **One MeshCentral device group per client.** The device group is the tenant boundary. Attended versus unattended is the group's user-consent setting: prompt on by default, turned off only for a client that has opted in.
- **Portal sign-in in front, no standing credentials.** The portal signs a single broker account in with a short-lived login token. Operators hold no MeshCentral accounts.
- **No hardcoded secrets.** The login-token key, session key and backup password are generated on the host and exist only in git-ignored files.
- **Verified agent installs.** Install scripts take the server and device group as parameters and check the installer's hash or signer before running it.

Where it is implemented:

- [`../../deploy/meshcentral/`](../../deploy/meshcentral/README.md) — the Docker Compose stack, configuration template, recording export script, and the Intune and RMM packaging. Its README is the operator runbook and lists what has not been verified.
- `portal/` — the token broker, the per-client policy with the unattended approval gate, the session audit, and the Evidence Locker upload (migration `0152`).

**Consequences found while implementing the defaults**

- The portal must be given the first 32 bytes of MeshCentral's login-token key (64 hex characters), not the whole key. With the whole key every token is rejected.
- MeshCentral accepts a login token for 60 minutes. The portal's shorter token lifetime is not enforced by MeshCentral.
- The consent prompt is produced by MeshCentral's device-group and device settings only. Nothing in the session URL can add or remove it, so the portal's attended and unattended modes and the group's consent setting have to be kept in step by the operator.
- All clients share the one broker account, so a signed-in browser session can reach every client group that account has rights on. The portal's permission check and audit trail, not MeshCentral, are what limit an operator to one device. The remote-control permission should be granted as if it were access to every enabled client.
- Recordings above the portal's request size limit cannot be archived to the Evidence Locker yet and stay on the MeshCentral host.
