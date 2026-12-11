# Self-hosted MeshCentral for the portal's remote control

This folder stands up the MeshCentral server that the portal embeds for remote desktop, terminal and file access ([ADR 0021](../../docs/adr/0021-remote-control-via-embedded-meshcentral.md)), and packages the MeshAgent for rollout through Intune or an RMM tool.

It implements the operational defaults decided on 2026-12-11: MeshCentral is self-hosted next to the portal, sessions are attended by default with unattended access as a per-client opt-in, every session is recorded and the recording is archived to the Evidence Locker, and the MeshAgent is deployed by Intune or RMM.

MeshCentral is a separate product from the M365-Assess posture agent in `agent/`. The posture agent is read-only and gains nothing from this folder.

> **Status.** Docker is not installed on the machine this was written on, so the compose stack has never been started. Config keys and URL formats were checked against the MeshCentral 1.3.2 source and schema, and the scripts are covered by `tests/Deploy/MeshCentral.Tests.ps1`. Read [What was not verified](#what-was-not-verified) before you rely on it.

## Contents

| Path | Purpose |
|---|---|
| `docker-compose.yml` | The MeshCentral service, pinned by tag and digest |
| `config.json.template` | MeshCentral configuration with `${NAME}` placeholders, no secrets |
| `.env.example` | Every variable, placeholder values only |
| `New-MeshCentralSecret.ps1` | Generates the secrets into `.env` |
| `New-MeshCentralConfig.ps1` | Renders `rendered/config.json` from the template and `.env` |
| `Export-MeshSessionRecording.ps1` | Lists recordings and uploads one to the portal's Evidence Locker |
| `reverse-proxy/nginx-meshcentral.conf.example` | Example TLS reverse proxy site |
| `intune/` | Install, detection and uninstall scripts for an Intune Win32 app |
| `rmm/` | Single-file rollout templates for RMM tools (Windows and Linux) |

`.env` and `rendered/` are git-ignored. Nothing in the repository holds a secret.

## Prerequisites

- A Linux host with Docker Engine and the Compose plugin, next to the portal.
- A DNS name for MeshCentral, such as `mesh.example.com`. Put it on the same registrable domain as the portal (`portal.example.com`). MeshCentral's session cookie is `SameSite=Lax`, which a browser only sends inside the portal's iframe when both sites share that domain.
- A TLS reverse proxy with a certificate from a public CA for that name. Agents and browsers reach MeshCentral on port 443 only.
- PowerShell 7 (`pwsh`) on the host for the three tooling scripts.
- Outbound HTTPS from the container. MeshCentral reads the proxy's certificate from `certUrl` at start-up, and may install optional npm modules the first time a feature needs them.

## First start

Run every command in this section as root, from this folder. The two scripts write `.env` and `rendered/config.json` with mode `600`. The container runs as root with every capability dropped, so it cannot read a file or write to a folder that another user owns: a configuration rendered by a non-root user makes MeshCentral fail at start-up.

1. Create the host folders for recordings and backups, owned by root.

   ```sh
   sudo install -d -o root -g root -m 0700 /srv/meshcentral/recordings /srv/meshcentral/backups
   ```

2. Create `.env` and fill in the non-secret values (`MESHCENTRAL_HOSTNAME`, `PORTAL_ORIGIN`, the two folders).

   ```sh
   sudo cp .env.example .env
   ```

3. Generate the secrets. The script replaces each `CHANGE_ME` in `.env` and prints the variable names, not the values.

   ```sh
   sudo pwsh ./New-MeshCentralSecret.ps1
   ```

4. Render the configuration. The script stops if a variable is missing or malformed.

   ```sh
   sudo pwsh ./New-MeshCentralConfig.ps1
   ```

5. Start the reverse proxy (next section), then MeshCentral.

   ```sh
   sudo docker compose up -d
   sudo docker compose logs -f meshcentral
   ```

   The log should show that the certificate was loaded from `certUrl` and that the web server runs on port 4430 with alias port 443.

6. Create the administrator account straight away. New account sign-up is off, but MeshCentral lets the first account be created while no account exists, and that account becomes site administrator. Until you do this, anyone who can reach the server can take it. Keep the proxy restricted to your own address until the account exists, then enrol a second factor for it.

7. Create the broker account the portal signs in as. Name it `portal-broker` (the portal's default `meshcentralUser`), give it a long random password and discard the password: nobody signs in with it. Do not make it a site administrator. Leave it without a second factor, because the portal's token sign-in cannot answer one.

## TLS reverse proxy

MeshCentral runs with TLS offload. It listens for plain HTTP on port 4430, published only on `MESHCENTRAL_BIND_ADDRESS` (loopback by default), and the proxy terminates HTTPS on 443.

| Setting | Value | Why |
|---|---|---|
| `settings.port` | `4430` | Internal listener, plain HTTP |
| `settings.aliasPort` | `443` | The port agents and browsers are told to use |
| `settings.redirPort` | `0` | MeshCentral's HTTP redirect listener is off; the proxy redirects 80 to 443 |
| `settings.tlsOffload` | `MESHCENTRAL_TRUSTED_PROXY` | Turns TLS off on 4430 and trusts `X-Forwarded-*` only from this address |
| `settings.sessionSecure` | `true` | Marks the session cookie `Secure` when the proxy reports HTTPS |
| `domains."".certUrl` | `https://<host>:443/` | MeshCentral reads the proxy's certificate so agents can check it |

`reverse-proxy/nginx-meshcentral.conf.example` is a starting point. Whatever proxy you use must pass web sockets, set `X-Forwarded-Host`, `X-Forwarded-For` and `X-Forwarded-Proto`, and keep idle timeouts above 300 seconds (`agentPong`).

`MESHCENTRAL_TRUSTED_PROXY` is the address MeshCentral sees the proxy connect from. With the proxy on the Docker host that is the compose network gateway (`MESHCENTRAL_GATEWAY`). If sign-in loops or the client address in MeshCentral's events is the proxy's, check the address in the container log and correct this value.

Restart MeshCentral after the proxy's certificate is renewed, unless you have confirmed that your version picks the new certificate up by itself.

The aliasPort is fixed at 443 in the template. To publish on another port, change `aliasPort` and `certUrl` in `config.json.template`.

## Portal login-token handoff

The portal never stores a MeshCentral password. For each session it mints a login token and opens `https://<mesh>/?login=<token>&gotonode=<node>&viewmode=<11|12|13>&hide=31` in an iframe (`portal/bff/src/domain/remote-control/meshcentral.ts`).

On the MeshCentral side this stack sets:

- `settings.allowLoginToken: true`, the documented switch for token sign-in.
- `settings.LoginCookieEncryptionKey`, so the key is known before the first start and survives a restore. Without it MeshCentral generates a key and keeps it in its database.
- `settings.allowedFramingOrigins: [PORTAL_ORIGIN]`, which lets only the portal embed MeshCentral (`Content-Security-Policy: frame-ancestors`). `allowFraming: true` would let any site embed it and is deliberately not used.

### The key the portal needs

MeshCentral's key is 80 bytes (160 hex characters). It encrypts tokens with AES-256-GCM using **the first 32 bytes**. The portal accepts either a 64-character hex string, which it uses as the raw 32-byte key, or any other string, which it hashes with SHA-256.

So the portal must be given **the first 64 hex characters** of `MESHCENTRAL_LOGIN_COOKIE_ENCRYPTION_KEY`. If you give it all 160 characters, it hashes them, every token is rejected, and the iframe shows the MeshCentral sign-in page.

```sh
sudo pwsh ./New-MeshCentralSecret.ps1 -EmitPortalTokenKey
```

The command writes that 64-character key to the pipeline. Pipe it to your clipboard or secret store; do not leave it in a terminal scrollback.

### Portal settings

Set these in the portal's remote-control settings (`PUT /v1/admin/remote-control/config`, permission `CIPP.Admin.RemoteControl`):

| Portal field | Value |
|---|---|
| `provider` | `meshcentral` |
| `meshcentralUrl` | `https://mesh.example.com` (https only, no trailing slash) |
| `meshcentralDomain` | empty string: this stack uses MeshCentral's default domain |
| `meshcentralUser` | `portal-broker` |
| `loginTokenKeySecret` | the 64-character key, sent once; the portal moves it to its credential store |
| `enabled` | `true`, last, once a test session works |

The portal can also read the key from the `MESHCENTRAL_LOGIN_TOKEN_KEY` environment variable of the portal process, but only when a key reference is configured and the credential store has no value for it. Prefer the credential store.

### Device identifiers

Two identifiers must be stored in the portal in the right form.

- **`meshNodeId` (device link).** Store the node ID as **96 hex characters**. MeshCentral's `gotonode` takes the part of the node ID after `node//`, as base64 or as hex. The base64 form can contain `$`, which the portal's node ID check rejects, so only the hex form works for every device. `intune/Test-MeshAgent.ps1` and `rmm/Deploy-MeshAgent.ps1` print it as `nodeIdHex`; `Export-MeshSessionRecording.ps1` shows it for each recording.
- **`meshGroupId` (client policy).** Store the 64-character group ID without the `mesh//` prefix. The portal puts it straight into the agent download URL as `meshid=`. In MeshCentral, open the device group and copy "Group Identifier", then drop the leading `mesh//`.

## Device-group model: attended, and per-client opt-in unattended

**One MeshCentral device group per client.** The portal holds one `meshGroupId` per client and refuses a device whose group differs, so the device group is the tenant boundary. Name groups with an internal client code, not the client's name: the group name appears in the agent installer's file name.

Give `portal-broker` rights on each client group for remote control, terminal and files only. Do not give it rights to edit the group or manage users.

Consent in MeshCentral is the union of four places: the domain, the device group, the device and the user. A flag set at any level applies. This stack uses them like this:

| Level | Setting | Effect |
|---|---|---|
| Domain (`userConsentFlags` in the template) | Notify for desktop, terminal and files; privacy bar on | No session is ever silent, including unattended ones |
| Device group (set in the MeshCentral UI, "User Consent") | **Prompt** for desktop, terminal and files | Attended: the user must accept each session |
| Device (optional, in the device's details) | Prompt | Keeps one machine attended inside an unattended group |

**Default, attended.** When you create a client's device group, turn on the three prompt options. With `consentMessages.autoAcceptOnTimeout: false`, a prompt nobody answers within 30 seconds is refused. An unanswered prompt on a server with nobody signed in is refused too.

**Opt-in, unattended.** Only after the client's approval is recorded in the portal policy (`allowUnattended` with `unattendedApprovedBy` and `unattendedApprovedAt`):

1. Turn the prompt options off on that client's device group. Notification and the privacy bar stay on from the domain setting.
2. For machines that should still ask, typically staff workstations, set prompt on the device itself.

To revoke, turn the group's prompt options back on and clear `allowUnattended` in the portal.

The portal decides whether an operator may start an attended or unattended session; MeshCentral decides whether the user is asked. Keep the two in step by hand. The portal adds `consent=1` to the URL for attended sessions, but MeshCentral 1.3.2 has no such URL argument, so the group and device settings above are the only thing that produces a prompt.

## Session recording and the export hook

`domains."".sessionRecording` records terminal, desktop and file sessions (`protocols` 1, 2, 5, 6, 8, 9) for every user and device group, on the server, where the operator cannot switch it off.

| Item | Value |
|---|---|
| Inside the container | `/opt/meshcentral/meshcentral-recordings` |
| On the host (export hook path) | `MESHCENTRAL_RECORDINGS_DIR` |
| File name | `relaysession-YYYY-MM-DD-HH-MM-SS-<user>-<device>-<id>.mcrec`, UTC |
| Local retention | `MESHCENTRAL_RECORDING_STAGING_DAYS` (default 30), then MeshCentral deletes the file |
| Long-term copy | The portal's Evidence Locker, under its own retention policy |

The host folder is a staging area. `Export-MeshSessionRecording.ps1` moves recordings from it into the Evidence Locker through the portal's `POST /v1/tenants/{tenantId}/remote-control/sessions/{sessionId}/recording` route.

```sh
# 1. See what is waiting, with the device and start time of each recording.
sudo pwsh ./Export-MeshSessionRecording.ps1 -RecordingsPath /srv/meshcentral/recordings |
  Where-Object IsComplete | Format-Table Name, StartedUtc, NodeIdHex, SizeBytes

# 2. Upload one recording for the portal session it belongs to.
export PORTAL_ACCESS_TOKEN='<bearer token for a caller with Endpoint.RemoteControl.Connect>'
sudo --preserve-env=PORTAL_ACCESS_TOKEN pwsh ./Export-MeshSessionRecording.ps1 \
  -Path /srv/meshcentral/recordings/<file>.mcrec \
  -PortalBaseUrl https://portal.example.com -TenantId <tenant id> -SessionId <session id>
```

After a successful upload the script checks that the portal stored the same SHA-256 and moves the file to `archived/`. MeshCentral's retention does not look inside `archived/`; prune it yourself.

Matching a recording to a portal session is manual: same device (`NodeIdHex` equals the session's `meshNodeId`) and a start time just after the session's `startedAt`. The portal does not correlate them.

If the recordings folder is not writable, MeshCentral starts the session without recording it and logs nothing to the operator. After the first test session, confirm that a `.mcrec` file appeared.

`localSessionRecording` stays on. It lets an operator record a desktop session in the browser, save it as a `.mcrec` file and upload it from the portal's session panel, which is the only upload path that needs no access to the server. It is a convenience, not the control: the server-side recording is the one the operator cannot skip.

### Limits to know about

- The portal route rejects a recording over 50 MB (`portal/bff/src/routes/remote-control.ts`).
- The portal's JSON body limit is 1 MiB by default (`portal/bff/src/server.ts`), and the recording route does not raise it. As shipped, a recording larger than about 780 KB is refused before it reaches the route. Most desktop recordings are larger. Until the portal raises that limit, keep such recordings in `archived/` under your own retention and note that in the session record.

## Backup

`settings.autoBackup` writes a password-protected ZIP of MeshCentral's data folder (the database, the certificates and the configuration) to `MESHCENTRAL_BACKUPS_DIR` every 24 hours and keeps 14 days. Open one backup and check what it contains before you rely on it; the contents were not verified here.

- Copy the ZIP files off the host. The password is `MESHCENTRAL_BACKUP_ZIP_PASSWORD`.
- Back up `.env` separately, in a secret store. It holds the keys needed to open the backups and to mint login tokens. Without the same `MESHCENTRAL_LOGIN_COOKIE_ENCRYPTION_KEY` after a restore, the portal's key stops working.
- Recordings are not in the backup. Their long-term copy is the Evidence Locker.
- To restore: stop the stack, restore the contents of `meshcentral-data` into the `meshcentral-data` volume, render `config.json` from the saved `.env`, and start it. The agent certificates in `meshcentral-data` are what let existing agents reconnect; losing them means reinstalling every agent.

Rehearse a restore before you depend on it.

## Upgrade

The image is pinned by tag and digest. Nothing updates by itself (`selfUpdate: false`, and the "My Server" upgrade button is off).

1. Read the release notes for the new version at <https://github.com/Ylianst/MeshCentral/releases>.
2. Take a backup.
3. Resolve the digest of the new tag:

   ```sh
   docker buildx imagetools inspect ghcr.io/ylianst/meshcentral:<new-tag>
   ```

   Use the top-level `Digest:` (the multi-architecture index).
4. Change the `image:` line in `docker-compose.yml` to `ghcr.io/ylianst/meshcentral:<new-tag>@sha256:<digest>` and the version in the `$schema` URL in `config.json.template`.
5. `sudo docker compose pull && sudo docker compose up -d`, then check the log and run a test session.
6. A new MeshCentral version ships new agent binaries. Agents update themselves from the server, but every pinned installer hash changes: recompute `-ExpectedSha256` for each Intune package and RMM policy (see `intune/README.md`).

To pin by digest only, drop the tag: `ghcr.io/ylianst/meshcentral@sha256:<digest>`. Keeping both, as the compose file does, shows the reader which version the digest is.

## Rotating the secrets

Set the value in `.env` back to `CHANGE_ME`, run `New-MeshCentralSecret.ps1`, then `New-MeshCentralConfig.ps1`, then `docker compose up -d --force-recreate`, all as root as in "First start".

- `MESHCENTRAL_SESSION_KEY`: signs everyone out.
- `MESHCENTRAL_LOGIN_COOKIE_ENCRYPTION_KEY`: give the portal the new 64-character key at the same time. Tokens minted with the old key stop working at once.
- `MESHCENTRAL_BACKUP_ZIP_PASSWORD`: older backups keep the old password.

## Hardening checklist

- [ ] Port 4430 is reachable from the reverse proxy only. Port 443 on the proxy is the only public entry.
- [ ] The first administrator account was created before the server was reachable from the internet, and has a second factor.
- [ ] `portal-broker` is not a site administrator, has rights on client device groups only, and its password is not kept anywhere.
- [ ] Operators have no MeshCentral accounts. Access goes through the portal.
- [ ] `PORTAL_ORIGIN` is the portal's exact origin. `allowFraming` is not set.
- [ ] Every client device group has the prompt options on, unless that client's unattended approval is recorded in the portal.
- [ ] A test session produced a `.mcrec` file in `MESHCENTRAL_RECORDINGS_DIR`.
- [ ] `.env`, `rendered/` and the backups folder are readable by root only, and `.env` is backed up in a secret store.
- [ ] Backups are copied off the host and a restore has been rehearsed.
- [ ] The image is pinned by digest and upgrades follow the steps above within days of an upstream security release.
- [ ] Agent installers are verified by hash or signer before they run (`intune/`, `rmm/`).
- [ ] If every agent is installed from a bundled Intune package, set `lockAgentDownload` to `true` in the template. It blocks anonymous agent downloads, and with them the download mode of the install scripts and the scripts the portal generates.
- [ ] Host disk encryption is on. The database in `meshcentral-data` is not encrypted at rest by this configuration.

Settings already applied by the template: new accounts off, guest sharing links off, agent invitation codes off, plugins off, WebRTC off, self-update off, alternative login tokens for user accounts off, a 14-character password policy, and a lockout after 10 failed sign-ins in 10 minutes.

Two-factor enforcement for all accounts (`passwordRequirements.force2factor`) is not set. With it, MeshCentral refuses device access to any account without a second factor, and `portal-broker` cannot have one.

## Known limitations

These come from how the portal and MeshCentral fit together. None is fixed by this folder.

- **Token lifetime.** MeshCentral accepts a login token for 60 minutes. The portal's `tokenTtlSeconds` (default 300) is what the portal displays, not what MeshCentral enforces, because the token carries no expiry of its own.
- **One broker account for all clients.** A login token signs the browser in as `portal-broker`, which can see every client group it has rights on. `hide=31` hides MeshCentral's navigation; it does not remove access. The portal's permission check and audit record are what tie an operator to one device. Treat `Endpoint.RemoteControl.Connect` as access to every enabled client.
- **Recording size.** See [Limits to know about](#limits-to-know-about).
- **Recording correlation.** Manual, as described above.
- **Portal-generated Linux script.** The portal's deploy-script endpoint returns a Linux script that downloads MeshCentral's install script and runs it with no arguments. That install script needs the server URL and group ID as arguments and does nothing without them. Use `rmm/deploy-meshagent-linux.sh`.
- **Portal-generated Windows script.** It downloads and runs the installer without verifying it. The scripts in `intune/` and `rmm/` use the same download URL and add verification.

## Where each setting was verified

Checked against the MeshCentral 1.3.2 tag (released 2026-11-25) on 2026-12-11.

| Setting or behaviour | Verified in |
|---|---|
| All `settings.*` and `domains.*` keys in the template except the one below | `meshcentral-config-schema.json` (name and type). The rendered file validates against that schema |
| `settings.LoginCookieEncryptionKey` (160 hex characters, 80 bytes) | `meshcentral.js`; **not in the schema** |
| Token format: 12-byte IV, 16-byte tag, ciphertext; AES-256-GCM with the first 32 key bytes; base64 with `@` and `$` | `meshcentral.js` (`encodeCookie`, `decodeCookieAESGCM`) |
| `?login=` accepted for 60 minutes when the token has `a: 3` and `u` in the request's domain | `webserver.js` |
| `gotonode` (base64 or 96 hex), `viewmode` 11/12/13, `hide` bit mask | `views/default.handlebars`, MeshCentral guide "Embedding MeshCentral" |
| `allowedFramingOrigins` sets `frame-ancestors` | `webserver.js` |
| Reverse proxy settings (`port`, `aliasPort`, `tlsOffload`, `certUrl`) | MeshCentral guide "NGINX Reverse-Proxy Setup", `webserver.js` |
| Consent is the union of domain, group, device and user flags | `meshuser.js` |
| Recording folder, file names, header block, retention keys | `meshrelay.js`, `meshdesktopmultiplex.js` |
| `/meshagents?id=<3|4|43>&meshid=<group>`, `/meshsettings?id=<group>` | `webserver.js`, `agenttypes.js` |
| Agent service name `Mesh Agent`, `-fullinstall`, `-fulluninstall`, registry values `NodeId` and `MeshServerUrl` | MeshAgent repository: `modules/agent-installer.js`, `meshcore/agentcore.c` |
| Image tag `1.3.2` and its digest | `ghcr.io` registry API |

Sources:

- <https://github.com/Ylianst/MeshCentral/tree/1.3.2> (`meshcentral.js`, `webserver.js`, `meshrelay.js`, `meshuser.js`, `agenttypes.js`, `meshcentral-config-schema.json`, `docker/`)
- <https://docs.meshcentral.com/meshcentral/> (source: <https://github.com/Ylianst/MeshCentralDocs>)
- <https://github.com/Ylianst/MeshAgent>
- <https://github.com/Ylianst/MeshCentral/releases>

## What was not verified

- **The stack has not been started.** `docker compose config` and `docker compose up` were never run. The compose file was checked only as YAML.
- Whether MeshCentral starts with `cap_drop: ALL` and `no-new-privileges`. If it fails to write to a volume or bind mount, check folder ownership first, then relax `cap_drop`.
- The health check (`curl http://127.0.0.1:4430/health.ashx` inside the container).
- That `MESHCENTRAL_TRUSTED_PROXY` equals the compose gateway address when the proxy is on the Docker host.
- The NGINX example.
- An end-to-end portal session: token sign-in, the iframe, a consent prompt, a recording. The token format was checked by reimplementing both sides from their source, not by running MeshCentral.
- Whether MeshCentral needs to install an npm module at first start for password-protected backups.
- Backup and restore.
- The MeshAgent install, detection and uninstall scripts against a real agent. They were parsed, linted and unit-tested; the detection script was run on a machine without MeshAgent. None was run under Windows PowerShell 5.1 or by Intune.
- `rmm/deploy-meshagent-linux.sh` was syntax-checked with `bash -n` only.
- Whether an Authenticode signature on a MeshCentral-signed agent validates on a device where Windows' certificate padding check is enabled. MeshCentral stores the group settings inside the signature block.
