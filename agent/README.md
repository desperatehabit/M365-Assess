# M365-Assess portal agent

A small read-only posture collector for Windows, Linux and macOS machines. It answers nineteen endpoint and server controls in the portal's compliance worksheets that no Microsoft 365 API can answer (disk encryption, local administrators and LAPS, host firewall, patch recency, removable storage, DNS/web protection, Windows Server STIG sample, backup recency, SSH hardening and algorithms, listening services, audit logging and sudoers, macOS baseline) and reports them to the M365-Assess portal. It can also file each answer in the portal's Evidence Locker.

It collects and reports. It cannot run a command the portal sends, open a shell, change a setting, accept a connection or update itself. The design and its trade-offs are in [ADR-0020](../docs/adr/ADR-0020-portal-agent.md).

- [Try it without a portal](#try-it-without-a-portal)
- [What it checks](#what-it-checks)
- [The read-only boundary](#the-read-only-boundary)
- [Privilege](#privilege)
- [Install and enrol](#install-and-enrol)
- [Evidence upload](#evidence-upload)
- [Release check](#release-check)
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
| `WIN-ADMIN-001` | Members of the local Administrators group and whether Windows LAPS or legacy Microsoft LAPS policy is in force | Only expected principals are in Administrators and LAPS policy is enabled | Members of nested groups; whether LAPS successfully escrowed a password |
| `WIN-EDR-001` | Microsoft Defender Antivirus real-time protection, tamper protection and definition age, or an enabled third-party antivirus registered with Windows Security Center | Real-time and tamper protection on, definitions at most 7 days old | EDR sensors that do not register as antivirus; whether the sensor reports to its console |
| `WIN-PATCH-001` | Install date of the newest Windows update; pending restart | Newest update within 49 days and no restart pending | Third-party application patching; update-ring policy |
| `WIN-FIREWALL-001` | Effective Defender Firewall state and default inbound action for the Domain, Private and Public profiles | All three on with inbound Block | Individual allow rules; whether users can change the firewall |
| `WIN-LOCK-001` | Machine inactivity limit from Group Policy or Intune device lock policy | 900 seconds or less | Per-user screen saver policy |
| `WIN-USB-001` | Machine policy that restricts removable storage, and whether AutoPlay is off for removable drives | A restriction is in force and AutoPlay is off for removable drives | The content of Defender Device Control rules; per-user policy; third-party device-control products; approved exceptions |
| `WIN-DNS-001` | Microsoft Defender Network Protection (block) or running DNSFilter / Cisco Umbrella / Cloudflare WARP client; Windows SmartScreen and Edge SmartScreen / Chrome Safe Browsing policy | DNS filtering and browser web protection are enforced | DNS filter category policy; non-Edge/Chrome browsers |

### Windows Server

| Check | Measures | Passes when | Not assessed |
|---|---|---|---|
| `SVR-PATCH-001` | Install date of the newest Windows update; pending restart | Newest update within 65 days and no restart pending | Whether the Windows Server release is still supported |
| `SVR-HARDEN-001` | SMBv1 server protocol, SMB server signing, TLS 1.0 and 1.1 for Schannel server role, Defender Firewall, and RDP Network Level Authentication | SMBv1 disabled, SMB signing required, TLS 1.0/1.1 disabled, firewall on, and RDP NLA required when RDP is enabled | Installed server roles; firewall rules |
| `SVR-LOGGING-001` | Windows Event Log service; PowerShell script block logging policy. The Security log size is recorded as evidence, not graded | Service running and script block logging enabled | Forwarding to a central collector; retention; audit policy; time synchronisation |
| `SVR-BACKUP-001` | Whether Windows Server Backup is installed, when it last ran and last succeeded; the newest volume shadow copy is recorded as evidence, not graded | Never: the best result is `review` | Backups taken by any other product; whether a copy is offsite, immutable or air-gapped; restore tests |
| `SVR-STIG-001` | Fixed Windows Server STIG sample (AutoPlay/AutoRun, Windows Installer elevation, WinRM auth/encryption, anonymous share access, SMB client signing, WDigest, RDP session security, Secure Boot, password/lockout policy, Credential Guard on domain members) | All sampled STIG settings pass | Full DISA STIG benchmark beyond the sampled controls |

### Linux server (Ubuntu, Debian, RHEL family)

| Check | Measures | Passes when | Not assessed |
|---|---|---|---|
| `LNX-SSH-001` | `PermitRootLogin`, `PasswordAuthentication`, and (as root via `sshd -T`) weak ciphers (CBC/RC4), MACs (MD5/truncated/RIPEMD-160), and SHA-1 DH key exchange | Root login and password auth disabled and no weak SSH algorithms configured | `Match` blocks; `AllowUsers`; whether port 22 is reachable from the Internet |
| `LNX-PATCH-001` | Whether unattended-upgrades (apt) or dnf-automatic (dnf) is set to install updates and its timer is active; on apt, the count of pending upgrades | Automatic installation enabled and its timer active | Patching by another tool (Ansible, an RMM); whether the release is still supported; reboot scheduling |
| `LNX-FW-001` | Whether ufw, firewalld or nftables is active; the ufw default inbound policy; as root, whether the loaded nftables ruleset has an input chain | A firewall is active and denies inbound by default | Individual rules and open ports; firewalld zone targets |
| `LNX-AUDIT-001` | Whether auditd is installed, running and enabled at boot; as root, loaded audit rules; `/etc/sudoers` and `/etc/sudoers.d/*` for passwordless `ALL`; rsyslog / `systemd-journal-upload` forwarding recorded as evidence | Running, enabled, rules loaded, and no blanket `NOPASSWD: ALL` / `Defaults !authenticate` | What the audit rules cover; remote syslog server health |
| `LNX-SERVICES-001` | Listening TCP and UDP sockets, by address and port | No port that conventionally carries a legacy service listens beyond loopback | Which process owns each socket; whether each remaining listener is needed; whether a firewall blocks the port |

### macOS workstation

| Check | Measures | Passes when | Not assessed |
|---|---|---|---|
| `MAC-BASE-001` | FileVault (`fdesetup status`), Application Firewall (`socketfilterfw --getglobalstate`), Gatekeeper (`spctl --status`), and MDM enrolment (`profiles status -type enrollment`) | FileVault on, Application Firewall on, Gatekeeper enabled, and enrolled in MDM | Recovery-key escrow; automatic security updates; EDR sensor; firewall stealth mode |

Thresholds worth knowing:

- **Patch recency** allows one monthly update cycle (35 days) plus a grace period: 14 days for workstations, 30 for servers.
- **TLS 1.0 / 1.1** are enabled by default on every released Windows version, so an absent registry value grades as not disabled.
- **Removable storage** counts as restricted when any of these is set in machine policy: all removable storage denied, write access to removable disks denied (Group Policy or Intune), write access limited to BitLocker-protected drives, installation of removable devices prevented, the USB storage driver disabled, or Microsoft Defender Device Control enabled with a default of deny. A restriction with AutoPlay still on is a `warning`. Device Control enabled without a default of deny is a `review`, because its rules are not read.
- **Backup recency** grades Windows Server Backup only. A last success more than 2 days old is a `warning` and more than 7 days old a `fail`, as is a server where it has run and never succeeded. A recent success is still a `review`: the control also asks for an offsite immutable copy and a restore test, which the agent cannot see. So is a server without Windows Server Backup, where another product may be doing the backups.
- **Listening services** are identified by port, not by process. FTP (21), Telnet (23), TFTP (69), rexec (512) and rlogin (513) listening beyond loopback are a `fail`. A `warning` covers ports for services a server rarely needs: echo, discard, daytime, chargen, time, finger, rpcbind (111), XDMCP, TCP 514 (rsh, but also syslog over TCP), the rsync daemon (873) and X11 (6000 to 6063). Every listener is recorded as evidence, up to 200.
- **A probe that cannot be read is `unknown`, never `pass`.** The portal treats `unknown` as needing attention.

Statuses sent to the portal: `pass`, `fail`, `warning`, `review`, `unknown`.

## The read-only boundary

`m365-assess-agent checks` prints everything below for the binary in hand: every check and every external command with its full arguments. `--output json` gives the same as data.

- **Commands.** Each external command is a compiled-in entry addressed by an ID; no code path takes a command line. Executables are resolved in fixed system directories, never through `PATH`, and nothing runs through a shell. The Windows PowerShell probes are constant scripts that call read-only cmdlets and print JSON.
- **Files and registry.** Reads go through allowlists in [`internal/probe/allowlist.go`](internal/probe/allowlist.go). Registry keys are opened query-only, under `HKEY_LOCAL_MACHINE`.
- **Portal input.** The agent reads an interval, a role and a version string from the portal's replies, and with `update --check` a release manifest. None of it reaches a command, a path or a registry key. The manifest is verified and reported on; nothing in it is downloaded or run.
- **Network.** Outbound HTTPS to the one portal URL the device enrolled with, on four paths: enrol, check-in, evidence upload and the release manifest. TLS 1.2 or later, no redirects followed, plain HTTP accepted only for loopback addresses. No listening socket.
- **Operator-named files.** `update --check` reads the two files an operator names on its command line: a saved manifest (`--manifest`) and a binary to hash (`--file`). They are read, never written or run.
- **Writes.** Its own state file, and its own log file if `--log-file` is given.
- **What leaves the machine.** Check results, and with evidence upload the same results again as documents. The agent reads no private key, password store or user file, so none can be sent. Its own device secret travels only in the `X-Agent-Token` header and is never part of a body.

Linux commands, all read-only: `systemctl show` for a fixed list of units, `sshd -T`, `nft list ruleset`, `auditctl -l`, `ss -H -l -n -t -u`, `apt-config dump` and `apt-get -s upgrade` (a simulation, with locking off and the package cache kept in memory, so nothing under `/var` is touched). The agent never refreshes package lists; the pending-upgrade count is as fresh as the machine's last `apt update`. `ss` is run without `-p`, so it lists sockets and never the processes that own them.

Windows probes added with the 1.1.0 check set: `Get-CimInstance` for the Defender Device Control state and for volume shadow copies, and `Get-WBSummary`, the read-only status cmdlet of Windows Server Backup, called only where `Get-Command` finds it. `WIN-USB-001` reads seven more registry keys under `HKEY_LOCAL_MACHINE`, all in the allowlist.

Tests pin the boundary: [`internal/probe/boundary_test.go`](internal/probe/boundary_test.go) checks the allowlists (no shell, no writing cmdlet or argument, no path escape) and [`internal/app/source_boundary_test.go`](internal/app/source_boundary_test.go) fails if code that starts a process, listens, or writes a file appears outside the few files allowed to.

## Privilege

The agent runs unprivileged and still reports. What it could not read comes back as `unknown` with `needsElevation` set, so the gap is visible.

| Check | Unprivileged | Elevated (SYSTEM / root) |
|---|---|---|
| `WIN-DISK-001` | `unknown`: BitLocker status needs elevation | Full |
| `WIN-ADMIN-001`, `WIN-EDR-001`, `WIN-PATCH-001`, `WIN-FIREWALL-001`, `WIN-LOCK-001`, `WIN-USB-001` | Full | Full |
| `SVR-PATCH-001`, `SVR-LOGGING-001` | Full | Full |
| `SVR-HARDEN-001` | Full where the SMB server configuration is readable; otherwise SMBv1 falls back to its explicit registry value, and is `unknown` if that is absent | Full |
| `SVR-BACKUP-001` | Reports whether Windows Server Backup is installed. Where it is, its status is `unknown`: it answers administrators and Backup Operators only. Shadow copies are not read | Full |
| `LNX-SSH-001` | Parses the global section of `sshd_config` and its `Include` files. A value that an unreadable `Include` file could override is reported as not determined, so the check is `unknown` where `sshd_config` is root-only (RHEL family) or a drop-in is (the cloud-init drop-in on Ubuntu cloud images) | Uses `sshd -T`, the effective configuration |
| `LNX-PATCH-001` | Full | Full |
| `LNX-FW-001` | Service state and ufw defaults; the nftables ruleset is not read | Also reads the loaded ruleset |
| `LNX-AUDIT-001` | Service state; loaded rules are not counted | Also counts loaded rules |
| `LNX-SERVICES-001` | Full | Full |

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

## Evidence upload

Off by default. With `--upload-evidence`, or `"uploadEvidence": true` in the configuration file, the agent follows each successful check-in by posting one posture extract per check to `POST /v1/agent/evidence`. The portal files it in the Evidence Locker against that check, for the device's client.

An extract is a small JSON document (`m365-assess-agent/posture-extract/v1`): the check's ID, status, summary and values, what the check measures and does not assess, the device's host name, kind, operating system and serial number, the agent and check-set versions, and the check's evidence fields. It is built from the check result alone. Producing it reads nothing more from the machine, so it cannot contain anything the check-in does not already send. The agent computes the SHA-256 of the exact bytes and sends it with the upload; the portal refuses a body that does not match, and the agent refuses a reply that reports a different digest.

The Evidence Locker keeps every upload for years, so the agent does not upload on every cycle. A check's extract is uploaded when:

- no upload is on record for it,
- its status has changed since the last upload, or
- the last upload is `evidenceRefreshDays` old (30 by default; the portal's own freshness window is 90).

A check that came back `unknown` has nothing to attest and is skipped. What was uploaded is recorded in the state file.

`run --once --upload-evidence` uploads every extract now, whatever is on record. Use it for an audit snapshot.

A failed upload never fails the check-in before it. The agent logs it, leaves the remaining extracts for the next cycle and tries again then. `run --once` exits with code 1 in that case, after printing the report.

To see exactly what would be sent, without sending it:

```text
m365-assess-agent run --dry-run --upload-evidence --output json
```

The `evidenceRequests` array holds each request body in full.

## Release check

```text
m365-assess-agent update --check
```

verifies the release manifest and says where this agent stands against it: up to date, update available, update required (older than the manifest's minimum supported version) or ahead. It is a check only. The agent has no code that downloads a release, replaces its binary or starts another program; updating remains replacing the binary and restarting the service.

A release is accepted only when all of this holds for the platform's artifact:

- the version is `MAJOR.MINOR.PATCH`,
- the URL is `https://` with a host and no embedded credentials,
- the digest is 64 hexadecimal characters,
- the signature is a valid Ed25519 signature, by a key compiled into this agent, over the release statement.

The statement is four lines, each ending in a line feed, where the platform is `windows` or `linux`:

```text
m365-assess-agent release v1
version=<version>
platform=<platform>
sha256=<lowercase hex digest of the binary>
```

Signing the version, platform and digest together means a signature cannot be moved to another version or another binary, and the check needs no download.

Anything else is a rejection: exit code 5 and the reason. The portal stores signatures without checking them, so the manifest is treated as untrusted input. A compromised portal can withhold a release or replay an old one; it cannot make an agent accept a binary the release key did not sign.

### Where the manifest comes from

By default the agent asks the portal it enrolled with (`GET /v1/agent-releases`). **The portal currently serves that endpoint to signed-in operators only**, so an agent's request is refused and the command exits with code 4. Until the portal accepts an agent credential there, save the manifest from the portal and check the file:

```text
m365-assess-agent update --check --manifest releases.json
m365-assess-agent update --check --manifest releases.json --file ./m365-assess-agent-next
```

`--manifest` needs no enrolment and no network. `--file` also hashes a downloaded binary and confirms it is the one the release names; run it before installing an update by hand. `--channel pilot` checks the pilot channel instead of `all`.

### Signing keys

The trusted public keys are compiled in. They are never read from the portal, the configuration file or the state file. **A build without a key verifies nothing**: every release check ends in exit code 5. The default build has no key, and the project has no release signing key or release pipeline yet.

To produce a release with OpenSSL 3:

```sh
# Once: the release key. Keep the private key offline.
openssl genpkey -algorithm ed25519 -out release-key.pem
pub=$(openssl pkey -in release-key.pem -pubout -outform DER | tail -c 32 | openssl base64 -A)

# Every build: compile the public key in.
go build -trimpath -o m365-assess-agent \
  -ldflags "-X github.com/desperatehabit/M365-Assess/agent/internal/version.ReleaseSigningKeys=$pub" \
  ./cmd/m365-assess-agent

# Every release, per platform: sign the statement.
digest=$(sha256sum < m365-assess-agent | cut -d' ' -f1)
printf 'm365-assess-agent release v1\nversion=%s\nplatform=%s\nsha256=%s\n' 0.3.0 linux "$digest" > statement.txt
openssl pkeyutl -sign -inkey release-key.pem -rawin -in statement.txt | openssl base64 -A
```

The last command prints the `signature` to enter in the portal's release record, next to the URL and the digest. To rotate a key, list both public keys separated by a comma until every agent in the field carries the new one.

## Configuration

Optional. `/etc/m365-assess-agent/config.json` on Linux, `%ProgramData%\M365-Assess\Agent\config.json` on Windows, or `--config <path>`. It holds no secret. Unknown keys are an error.

```json
{
  "portalUrl": "https://portal.example.com",
  "caCertFile": "/etc/m365-assess-agent/portal-ca.pem",
  "allowedLocalAdmins": ["CONTOSO\\Workstation Admins", "S-1-5-21-1111111111-2222222222-3333333333-1105"],
  "reportFindings": false,
  "uploadEvidence": true,
  "evidenceRefreshDays": 30
}
```

| Key | Meaning |
|---|---|
| `portalUrl` | Portal base URL used by `enrol` when `--portal-url` is not given |
| `caCertFile` | PEM bundle trusted in addition to the system roots, for a portal behind a private CA |
| `allowedLocalAdmins` | Accounts (`DOMAIN\name`, bare name or SID) expected in the local Administrators group. They stop `WIN-ADMIN-001` failing; they are still listed in the evidence |
| `reportFindings` | Also send each result in the protocol's `findings` array. Off by default, because the portal records a finding as a second fact for the same check |
| `uploadEvidence` | Upload posture extracts after each check-in, as `--upload-evidence` does. Off by default. See [Evidence upload](#evidence-upload) |
| `evidenceRefreshDays` | Age at which an unchanged extract is uploaded again. 1 to 365; 30 when absent |

The agent refuses a configuration or state file that an unprivileged account owns or can write to (anything but root on Linux; SYSTEM, Administrators or the account running the agent on Windows). `allowedLocalAdmins` could otherwise be used to hide an administrator.

## Commands and exit codes

```text
m365-assess-agent run   [--once] [--dry-run] [--upload-evidence] [--output text|json]
                        [--kind auto|workstation|server] [--config PATH] [--data-dir DIR] [--log-file PATH]
m365-assess-agent enrol --portal-url URL (--token-file PATH | --token TOKEN) [--force] [--dry-run]
m365-assess-agent update --check [--channel all|pilot] [--manifest PATH] [--file PATH] [--output text|json]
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
| 5 | `update --check` could not verify the release: no signing key in this build, a bad signature, a malformed manifest entry, or a file that is not the release's binary |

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

CI ([`agent-ci.yml`](../.github/workflows/agent-ci.yml)) runs all of the above on Ubuntu and Windows, then installs the real systemd unit and the real Windows service on the runners: enrolment against a loopback stand-in for the portal (`internal/ci/stubportal`, test tooling that is not part of the agent), a check-in with evidence upload, a check that the agent listens on nothing, and a clean stop. On Linux it also requires the sandboxed unit to produce the same results as an unsandboxed root run. A separate step generates a throwaway signing key, builds an agent that trusts it, and requires the release check to accept a correctly signed manifest and to refuse a relabelled one, the wrong file, and any manifest when the build has no key.

Layout:

| Path | Contents |
|---|---|
| `cmd/m365-assess-agent` | Entry point |
| `internal/app` | Command line, run loop, enrolment, service integration |
| `internal/checks` | The sixteen checks, written against the `probe.Host` interface |
| `internal/probe` | The only code that touches the OS: command, file and registry allowlists |
| `internal/portal` | Wire types and HTTP client for the agent endpoints, and the posture extract format |
| `internal/release` | Release manifest parsing and signature verification |
| `internal/state` | Credential storage and its permission checks |
| `internal/version` | Agent version, check-set version and the compiled-in release signing keys |
| `deploy/linux` | systemd unit |

### Versions

The agent version and the check-set version (`internal/version`) are independent of each other and of the PowerShell module version. Bump the check-set version when a check changes what it measures or how it grades; the portal states the version it expects at enrolment and the agent warns when they differ.

| Agent | Check set | Changes |
|---|---|---|
| 0.1.0 | 1.0.0 | Thirteen checks; enrol and check-in |
| 0.2.0 | 1.1.0 | `WIN-USB-001`, `SVR-BACKUP-001`, `LNX-SERVICES-001`; evidence upload; `update --check` |

The portal still expects check set 1.0.0, so a 0.2.0 agent reports at enrolment that it is newer than the portal expects. That is a notice, not an error. The check-in endpoint validates a fact's kind and status, not its check ID, so the three new checks are recorded like the others.

## Known limits

- Linux distributions are exercised in CI on Ubuntu only. The RHEL-family paths (dnf-automatic, firewalld) are covered by fixtures, not by a real host.
- No packaged installer, no code signing and no self-update. Updating is replacing the binary and restarting the service.
- No release signing key or release pipeline exists yet, so no published build can verify a release. `update --check` is tested with throwaway keys.
- The portal serves the release manifest to operators only, so `update --check` needs `--manifest` for now.
- `SVR-BACKUP-001` sees Windows Server Backup and nothing else. Its path on a server where Windows Server Backup is installed is covered by fixtures, not by a real host.
- `LNX-SERVICES-001` names a service by its conventional port. A service moved to another port is listed as a listener but not flagged.
- The Windows service has no sandbox comparable to the systemd unit's.
- `WIN-LOCK-001` sees machine policy only; a lock enforced per user reads as not configured.
- macOS is not a target. The code builds there and reports that no checks apply. `MAC-DISK-001` and `MAC-FW-001` are not implemented.
