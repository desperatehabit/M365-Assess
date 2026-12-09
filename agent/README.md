# M365-Assess portal agent

A small read-only posture collector for Windows and Linux machines. It answers the thirteen endpoint and server controls in the portal's compliance worksheets that no Microsoft 365 API can answer (disk encryption, local administrators, host firewall, patch recency, SSH hardening, audit logging) and reports them to the M365-Assess portal.

It collects and reports. It cannot run a command the portal sends, open a shell, change a setting or accept a connection. The design and its trade-offs are in [ADR-0020](../docs/adr/ADR-0020-portal-agent.md).

- [Try it without a portal](#try-it-without-a-portal)
- [What it checks](#what-it-checks)
- [The read-only boundary](#the-read-only-boundary)
- [Privilege](#privilege)
- [Install and enrol](#install-and-enrol)
- [Configuration](#configuration)
- [Commands and exit codes](#commands-and-exit-codes)
- [Building and testing](#building-and-testing)
- [Known limits](#known-limits)

## Try it without a portal

A dry run collects on the local machine, prints what would be sent, contacts nothing and writes nothing:

```text
m365-assess-agent run --dry-run
m365-assess-agent run --dry-run --output json
```

`--output json` includes the exact request body the agent would post to the portal. On a workstation, add `--kind server` to see the server checks.

## What it checks

The check IDs, severities and scope match `src/M365-Assess/controls/manual-controls.json`; a test fails if they drift.

A pass means what the "Measures" column says and nothing more. The "Not assessed" column is the part of the control an operator still has to judge.

### Windows workstation

| Check | Measures | Passes when | Not assessed |
|---|---|---|---|
| `WIN-DISK-001` | BitLocker protection status of the OS volume and every fixed data volume | Protection is on for all of them | Recovery-key escrow |
| `WIN-ADMIN-001` | Members of the local Administrators group | Only the built-in Administrator, Domain Admins, Entra ID role principals and accounts listed in `allowedLocalAdmins` | Members of nested groups; whether Windows LAPS rotates the built-in account |
| `WIN-EDR-001` | Microsoft Defender Antivirus real-time protection, tamper protection and definition age, or an enabled third-party antivirus registered with Windows Security Center | Real-time and tamper protection on, definitions at most 7 days old | EDR sensors that do not register as antivirus; whether the sensor reports to its console |
| `WIN-PATCH-001` | Install date of the newest Windows update; pending restart | Newest update within 49 days and no restart pending | Third-party application patching; update-ring policy |
| `WIN-FIREWALL-001` | Effective Defender Firewall state and default inbound action for the Domain, Private and Public profiles | All three on with inbound Block | Individual allow rules; whether users can change the firewall |
| `WIN-LOCK-001` | Machine inactivity limit from Group Policy or Intune device lock policy | 900 seconds or less | Per-user screen saver policy |

### Windows Server

| Check | Measures | Passes when | Not assessed |
|---|---|---|---|
| `SVR-PATCH-001` | Install date of the newest Windows update; pending restart | Newest update within 65 days and no restart pending | Whether the Windows Server release is still supported |
| `SVR-HARDEN-001` | SMBv1 server protocol, TLS 1.0 and 1.1 for the Schannel server role, Defender Firewall | SMBv1 disabled, TLS 1.0 and 1.1 explicitly disabled, firewall on for every profile | RDP exposure and Network Level Authentication; SMB signing; installed roles |
| `SVR-LOGGING-001` | Windows Event Log service; PowerShell script block logging policy. The Security log size is recorded as evidence, not graded | Service running and script block logging enabled | Forwarding to a central collector; retention; audit policy; time synchronisation |

### Linux server (Ubuntu, Debian, RHEL family)

| Check | Measures | Passes when | Not assessed |
|---|---|---|---|
| `LNX-SSH-001` | `PermitRootLogin` and `PasswordAuthentication` | Both are `no` | `Match` blocks; ciphers and key exchange; `AllowUsers`; whether port 22 is reachable from the Internet |
| `LNX-PATCH-001` | Whether unattended-upgrades (apt) or dnf-automatic (dnf) is set to install updates and its timer is active; on apt, the count of pending upgrades | Automatic installation enabled and its timer active | Patching by another tool (Ansible, an RMM); whether the release is still supported; reboot scheduling |
| `LNX-FW-001` | Whether ufw, firewalld or nftables is active; the ufw default inbound policy; as root, whether the loaded nftables ruleset has an input chain | A firewall is active and denies inbound by default | Individual rules and open ports; firewalld zone targets |
| `LNX-AUDIT-001` | Whether auditd is installed, running and enabled at boot; as root, whether audit rules are loaded | Running, enabled, rules loaded | What the rules cover; log forwarding; sudoers content |

Thresholds worth knowing:

- **Patch recency** allows one monthly update cycle (35 days) plus a grace period: 14 days for workstations, 30 for servers.
- **TLS 1.0 / 1.1** are enabled by default on every released Windows version, so an absent registry value grades as not disabled.
- **A probe that cannot be read is `unknown`, never `pass`.** The portal treats `unknown` as needing attention.

Statuses sent to the portal: `pass`, `fail`, `warning`, `review`, `unknown`.

## The read-only boundary

`m365-assess-agent checks` prints everything below for the binary in hand: every check and every external command with its full arguments. `--output json` gives the same as data.

- **Commands.** Each external command is a compiled-in entry addressed by an ID; no code path takes a command line. Executables are resolved in fixed system directories, never through `PATH`, and nothing runs through a shell. The Windows PowerShell probes are constant scripts that call read-only cmdlets and print JSON.
- **Files and registry.** Reads go through allowlists in [`internal/probe/allowlist.go`](internal/probe/allowlist.go). Registry keys are opened query-only, under `HKEY_LOCAL_MACHINE`.
- **Portal input.** The agent reads an interval, a role and a version string from the portal's replies. None of it reaches a command, a path or a registry key.
- **Network.** Outbound HTTPS to the one portal URL the device enrolled with. TLS 1.2 or later, no redirects followed, plain HTTP accepted only for loopback addresses. No listening socket.
- **Writes.** Its own state file, and its own log file if `--log-file` is given.

Linux commands, all read-only: `systemctl show` for a fixed list of units, `sshd -T`, `nft list ruleset`, `auditctl -l`, `apt-config dump` and `apt-get -s upgrade` (a simulation, with locking off and the package cache kept in memory, so nothing under `/var` is touched). The agent never refreshes package lists; the pending-upgrade count is as fresh as the machine's last `apt update`.

Tests pin the boundary: [`internal/probe/boundary_test.go`](internal/probe/boundary_test.go) checks the allowlists (no shell, no writing cmdlet or argument, no path escape) and [`internal/app/source_boundary_test.go`](internal/app/source_boundary_test.go) fails if code that starts a process, listens, or writes a file appears outside the few files allowed to.

## Privilege

The agent runs unprivileged and still reports. What it could not read comes back as `unknown` with `needsElevation` set, so the gap is visible.

| Check | Unprivileged | Elevated (SYSTEM / root) |
|---|---|---|
| `WIN-DISK-001` | `unknown`: BitLocker status needs elevation | Full |
| `WIN-ADMIN-001`, `WIN-EDR-001`, `WIN-PATCH-001`, `WIN-FIREWALL-001`, `WIN-LOCK-001` | Full | Full |
| `SVR-PATCH-001`, `SVR-LOGGING-001` | Full | Full |
| `SVR-HARDEN-001` | Full where the SMB server configuration is readable; otherwise SMBv1 falls back to its explicit registry value, and is `unknown` if that is absent | Full |
| `LNX-SSH-001` | Parses the global section of `sshd_config` and its `Include` files. A value that an unreadable `Include` file could override is reported as not determined, so the check is `unknown` where `sshd_config` is root-only (RHEL family) or a drop-in is (the cloud-init drop-in on Ubuntu cloud images) | Uses `sshd -T`, the effective configuration |
| `LNX-PATCH-001` | Full | Full |
| `LNX-FW-001` | Service state and ufw defaults; the nftables ruleset is not read | Also reads the loaded ruleset |
| `LNX-AUDIT-001` | Service state; loaded rules are not counted | Also counts loaded rules |

As a service the agent runs as LocalSystem on Windows and as root on Linux. On Linux the systemd unit then removes most of what root can do: the file system is read-only apart from the state directory, it cannot gain privileges or load kernel modules, and four capabilities remain: `CAP_DAC_READ_SEARCH` (read any file), `CAP_NET_ADMIN` (needed by `nft list ruleset`), and `CAP_AUDIT_CONTROL` with `CAP_AUDIT_READ` (needed by `auditctl -l`). Linux has no read-only form of the last three, so the kernel would also let that process change firewall and audit rules; the agent contains no command that does.

## Install and enrol

Enrolment exchanges a one-time token, minted by an operator in the portal, for a per-device secret. The token is used once and never stored.

Prefer `--token-file` or the `M365_ASSESS_AGENT_ENROL_TOKEN` environment variable over `--token`: a command-line argument is visible to other users of the machine while the command runs.

### Linux (systemd)

```sh
sudo install -m 0755 m365-assess-agent /usr/local/bin/m365-assess-agent
sudo m365-assess-agent enrol --portal-url https://portal.example.com --token-file /root/enrol-token
sudo install -m 0644 deploy/linux/m365-assess-agent.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now m365-assess-agent
journalctl -u m365-assess-agent
```

State is `/var/lib/m365-assess-agent/state.json`, mode `0600`, in a `0700` directory.

### Windows (service)

From an elevated PowerShell prompt:

```powershell
$dir = "$env:ProgramFiles\M365-Assess\Agent"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Copy-Item .\m365-assess-agent.exe $dir

& "$dir\m365-assess-agent.exe" enrol --portal-url https://portal.example.com --token-file C:\path\to\enrol-token

New-Service -Name 'm365-assess-agent' -DisplayName 'M365-Assess Portal Agent' -StartupType Automatic `
    -BinaryPathName "`"$dir\m365-assess-agent.exe`" run --log-file `"$env:ProgramData\M365-Assess\Agent\agent.log`""
Start-Service -Name 'm365-assess-agent'
```

Enrol before starting the service: `run` exits with code 3 when there is no enrolment. State is `%ProgramData%\M365-Assess\Agent\state.json`, owned by Administrators, with an access control list that admits SYSTEM and Administrators only and does not inherit from `ProgramData`.

The service accepts stop and shutdown and has no other control channel.

### Intune or an RMM

Both run the same three steps as SYSTEM (or root): copy the binary, `enrol` with a token, register and start the service. Deliver the token through the tool's secret or script-variable mechanism into the environment variable or a file that is deleted afterwards. One token can be limited in the portal to a number of uses and an expiry; use a short one per rollout wave.

There is no packaged installer (MSI, `.intunewin`, deb or rpm) yet.

### Uninstall

Stop and remove the service (`Remove-Service` / `systemctl disable --now` and delete the unit), delete the binary and the state directory, and revoke the agent in the portal.

## Configuration

Optional. `/etc/m365-assess-agent/config.json` on Linux, `%ProgramData%\M365-Assess\Agent\config.json` on Windows, or `--config <path>`. It holds no secret. Unknown keys are an error.

```json
{
  "portalUrl": "https://portal.example.com",
  "caCertFile": "/etc/m365-assess-agent/portal-ca.pem",
  "allowedLocalAdmins": ["CONTOSO\\Workstation Admins", "S-1-5-21-1111111111-2222222222-3333333333-1105"],
  "reportFindings": false
}
```

| Key | Meaning |
|---|---|
| `portalUrl` | Portal base URL used by `enrol` when `--portal-url` is not given |
| `caCertFile` | PEM bundle trusted in addition to the system roots, for a portal behind a private CA |
| `allowedLocalAdmins` | Accounts (`DOMAIN\name`, bare name or SID) expected in the local Administrators group. They stop `WIN-ADMIN-001` failing; they are still listed in the evidence |
| `reportFindings` | Also send each result in the protocol's `findings` array. Off by default, because the portal records a finding as a second fact for the same check |

The agent refuses a configuration or state file that an unprivileged account owns or can write to (anything but root on Linux; SYSTEM, Administrators or the account running the agent on Windows). `allowedLocalAdmins` could otherwise be used to hide an administrator.

## Commands and exit codes

```text
m365-assess-agent run   [--once] [--dry-run] [--output text|json] [--kind auto|workstation|server]
                        [--config PATH] [--data-dir DIR] [--log-file PATH]
m365-assess-agent enrol --portal-url URL (--token-file PATH | --token TOKEN) [--force] [--dry-run]
m365-assess-agent checks [--output text|json]
m365-assess-agent version
```

`run` checks in immediately and then at the interval the portal gives (hourly by default; the agent keeps it between 5 minutes and 24 hours and adds up to 10% jitter). A failed check-in is retried after 1 minute, doubling up to the interval. A rejected credential is retried only once per interval.

| Exit code | Meaning |
|---|---|
| 0 | Success |
| 1 | Error |
| 2 | Usage error |
| 3 | Not enrolled |
| 4 | The portal rejected the credential (revoked, or the enrolment token was refused) |

## Building and testing

Requires the Go version in [`go.mod`](go.mod). From this directory:

```sh
go build -trimpath -o m365-assess-agent ./cmd/m365-assess-agent
GOOS=windows GOARCH=amd64 go build -trimpath -o m365-assess-agent.exe ./cmd/m365-assess-agent

go test ./...
go vet ./...
gofmt -l .
```

`go test ./...` touches nothing on the machine: every OS probe is replaced by a scripted fake (`internal/probe/probetest`), so the Windows checks are tested on Linux and the Linux checks on Windows.

One test does run the real probes, in dry-run mode, and is opt-in:

```sh
go test -tags smoke -run TestSmokeRealHost -v ./internal/app
```

CI ([`agent-ci.yml`](../.github/workflows/agent-ci.yml)) runs all of the above on Ubuntu and Windows, then installs the real systemd unit and the real Windows service on the runners: enrolment against a loopback stand-in for the portal (`internal/ci/stubportal`, test tooling that is not part of the agent), a check-in, a check that the agent listens on nothing, and a clean stop. On Linux it also requires the sandboxed unit to produce the same results as an unsandboxed root run.

Layout:

| Path | Contents |
|---|---|
| `cmd/m365-assess-agent` | Entry point |
| `internal/app` | Command line, run loop, enrolment, service integration |
| `internal/checks` | The thirteen checks, written against the `probe.Host` interface |
| `internal/probe` | The only code that touches the OS: command, file and registry allowlists |
| `internal/portal` | Wire types and HTTP client for the two agent endpoints |
| `internal/state` | Credential storage and its permission checks |
| `internal/version` | Agent version and check-set version |
| `deploy/linux` | systemd unit |

### Versions

The agent version and the check-set version (`internal/version`) are independent of each other and of the PowerShell module version. Bump the check-set version when a check changes what it measures or how it grades; the portal states the version it expects at enrolment and the agent warns when they differ.

## Known limits

- Linux distributions are exercised in CI on Ubuntu only. The RHEL-family paths (dnf-automatic, firewalld) are covered by fixtures, not by a real host.
- No packaged installer, no code signing and no self-update. Updating is replacing the binary and restarting the service.
- The Windows service has no sandbox comparable to the systemd unit's.
- `WIN-LOCK-001` sees machine policy only; a lock enforced per user reads as not configured.
- macOS is not a target. The code builds there and reports that no checks apply.
