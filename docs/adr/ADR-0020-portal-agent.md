# 0020 — The portal agent is a read-only Go binary with a compiled-in check set

- **Status:** Proposed
- **Date:** 2026-12-09

## Context

The portal's compliance worksheets carry thirteen endpoint and server controls (`WIN-*`, `SVR-*`, `LNX-*` in `controls/manual-controls.json`) that no Microsoft 365 API can answer: BitLocker state, local Administrators membership, host firewall, patch recency, SSH hardening, auditd. Today an operator answers them by hand. Intune answers some of them for enrolled Windows workstations, and an RMM answers some for clients that have one; servers, Linux hosts and unmanaged machines are left over.

Phase 7B (EPIC-048) adds a first-party agent for those machines. An agent is the riskiest thing this project ships: it runs with high privilege on client machines the MSP does not own, and the portal that talks to it holds many clients' data. The decision that needed recording is what the agent is allowed to be.

Constraints set before design: strictly read-only (no remote shell, no command execution on request, no inbound listener, outbound HTTPS only); least privilege; Windows workstations and servers plus Ubuntu, Debian and RHEL-family servers; and an offline mode so it can be run and tested without a portal. The wire protocol (`POST /v1/agent/enrol`, `POST /v1/agent/checkin`) was agreed with the portal side and is implemented in `portal/bff`.

## Decision

**Runtime: Go, one static binary per platform.** No interpreter or runtime is installed on the client machine, the binary cross-compiles from one CI job, and its only dependency outside the standard library is `golang.org/x/sys`. It lives in `agent/` as its own Go module with its own CI workflow.

**Read-only boundary: the agent can do only what is compiled into it.**

- Every external command is an entry in a compile-time allowlist (`agent/internal/probe/commands.go`) addressed by an ID. No function takes a command line. Executables resolve to fixed system directories, never through `PATH`. There is no shell; the Windows PowerShell probes are constant scripts.
- File reads and registry reads go through path allowlists. Registry access is opened query-only.
- Nothing the portal sends reaches a command, a path or a registry key. The portal's replies carry an interval, a role and a version string, and that is all the agent reads from them.
- The agent opens no listening socket. It makes HTTPS requests to the one portal URL it enrolled with, does not follow redirects, and accepts plain HTTP only for loopback addresses.
- It writes two things: its own state file and, if asked, its own log file.
- `m365-assess-agent checks` prints the whole boundary (every check, every command with its arguments), so a client's security team can read it without reading Go.

**Enrolment and credential storage.** An operator mints a one-time enrolment token in the portal. `enrol` exchanges it for a per-device secret, which the agent stores in `state.json`: mode `0600` in a `0700` directory on Linux; on Windows a protected ACL granting SYSTEM, Administrators and the enrolling account only, applied before the secret is written. The agent refuses to load a state or configuration file that another account owns or can change, the way `ssh` refuses a loose private key. The enrolment token is never stored. Revoking the agent in the portal makes the next check-in fail with `401`; the agent logs it and keeps no other credential.

**Check-set versioning.** The check set has its own version (`1.0.0`), separate from the agent version and from the PowerShell module version, and it is compiled in: checks are never downloaded. The portal states the check-set version it expects at enrolment and the agent warns on a mismatch. Changing what a check measures or how it grades bumps the check-set version; new checks reach a machine only by shipping a new binary.

**Deployment.** Linux: a hardened systemd unit (`agent/deploy/linux/`), running as root inside a sandbox that leaves it read access plus its state directory. Windows: a service running as LocalSystem, installed by Intune, an RMM or by hand. Privilege per check is documented in `agent/README.md`; run unprivileged, the agent still reports, and marks the checks it could not read as `unknown` instead of guessing.

## Consequences

- **A new language and toolchain in the repository.** Contributors to the agent need Go; the PowerShell and portal toolchains are unaffected, and `agent-ci.yml` runs only for agent changes.
- **Adding or changing a check means a release and a redeploy.** That is the price of not accepting checks from the network, and it is deliberate: a portal compromise cannot become code execution on client machines.
- **The agent runs as root / SYSTEM.** Several checks need it (`sshd -T`, the nftables ruleset, audit rules, BitLocker status). The mitigation is the boundary above plus, on Linux, the systemd sandbox; CI runs the real unit and fails if the sandbox blinds a probe. Two of the capabilities the sandbox keeps (`CAP_NET_ADMIN`, `CAP_AUDIT_CONTROL`) have no read-only form in Linux. The Windows service has no equivalent sandbox.
- **A pass is narrower than the control text.** Each check states what it measures and what it does not assess (for example, `SVR-LOGGING-001` does not look at central log forwarding). The portal shows the agent's evidence; the operator still owns the control.
- **Windows probes cost a PowerShell start each.** Up to six short-lived `powershell.exe` processes per check-in, hourly by default. Acceptable at that cadence; native API calls can replace them one at a time without changing the checks.
- **No self-update and no signing yet.** Updates go through the same channel as installation. Release binaries are not yet code-signed or published; that needs a release pipeline decision before the first client deployment.
- **The device secret is a bearer credential on disk.** It can only submit posture for its own device, and it is revocable, but a local administrator can read it. Binding it to a TPM or the OS keystore is a possible later step.

## Alternatives considered

- **PowerShell agent (reuse the module's language).** Needs PowerShell 7 installed on every Linux server and Windows Server, and a script agent is far harder to bound: anything can be dot-sourced or invoked at run time.
- **Portal-pushed check definitions (scripts or a query DSL such as osquery packs).** Flexible, and exactly the remote-execution channel the constraints rule out.
- **osquery or an existing RMM agent only.** Both remain valid sources (EPIC-045 covers RMM adapters), but neither is first-party or present on every client, and osquery brings a general query surface the MSP would then have to lock down per client.
- **.NET or Rust single binary.** Either would work. Go was chosen for the smaller self-contained output than .NET and a simpler cross-compile and contributor path than Rust.
- **Agentless collection over WinRM / SSH from the portal.** Requires inbound management access and stored administrative credentials for every client machine: a larger blast radius than an outbound-only agent.

---

## See also

- [`../../agent/README.md`](../../agent/README.md) — build, usage, per-check detail and deployment
- [`../../agent/internal/probe/commands.go`](../../agent/internal/probe/commands.go) — the command allowlist
- [`../../agent/deploy/linux/m365-assess-agent.service`](../../agent/deploy/linux/m365-assess-agent.service) — the systemd unit
- [`../../.github/workflows/agent-ci.yml`](../../.github/workflows/agent-ci.yml) — agent CI
- [`0014-thin-bff-over-powershell-workers.md`](0014-thin-bff-over-powershell-workers.md) — the portal side the agent reports to
- [`README.md`](README.md) — back to the ADR index
