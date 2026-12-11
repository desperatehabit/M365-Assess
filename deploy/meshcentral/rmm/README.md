# MeshAgent rollout from an RMM tool

Script templates for tools that run one script as SYSTEM or root on a device (NinjaOne, ConnectWise Automate and similar). Each template is a single self-contained file, because an RMM tool uploads one script, not a folder.

| Template | Platform | Purpose |
|---|---|---|
| `Deploy-MeshAgent.ps1` | Windows, Windows PowerShell 5.1 | Detect, install if missing, report the node ID |
| `deploy-meshagent-linux.sh` | Linux with systemd, x86_64 and aarch64 | Install if not active |
| `../intune/Uninstall-MeshAgent.ps1` | Windows | Remove the agent (also a single file) |
| `../intune/Test-MeshAgent.ps1` | Windows | Read-only check; prints the node ID |

None of these was run through an RMM tool or against a real agent. The Windows template was parsed, linted and unit-tested; the Linux template was syntax-checked only. Test on one machine first.

## Scope per client

The MeshCentral device group is the tenant boundary. Each client has one device group, and the portal refuses a device whose group does not match the client's remote-control policy.

- Keep the values below in **per-organisation variables** in the RMM tool (NinjaOne organisation custom fields or script variables, Automate client-level extra data fields, or the equivalent), never in the script body.
- Run the script from a policy or scheduled task that is scoped to that one client.
- Do not use a single global value for the device group ID.

How each RMM tool exposes its variables to a script differs, and none was tested here. The templates accept every value both as a parameter and as an environment variable, so either mechanism works.

## Values

Windows (`Deploy-MeshAgent.ps1`):

| Parameter | Environment variable | Value |
|---|---|---|
| `-ServerUrl` | `MESH_SERVER_URL` | `https://mesh.example.com` |
| `-MeshGroupId` | `MESH_GROUP_ID` | The client's 64-character device group ID (the portal's `meshGroupId`) |
| `-ExpectedSha256` | `MESH_INSTALLER_SHA256` | SHA-256 of the installer for that group and architecture |
| `-ExpectedSignerThumbprint` | `MESH_SIGNER_THUMBPRINT` | Optional; thumbprint of your own trusted code-signing certificate |

Linux (`deploy-meshagent-linux.sh`), environment variables only:

| Variable | Value |
|---|---|
| `MESH_SERVER_URL` | `https://mesh.example.com` |
| `MESH_GROUP_ID` | The client's 64-character device group ID |
| `MESH_AGENT_SHA256` | SHA-256 of the Linux agent binary for the machine's architecture |
| `MESH_FORCE` | `1` to reinstall an agent that is already active |

Treat the device group ID as sensitive. It lets a machine enrol into that client's group. The templates never print it.

## Getting the hashes

Verification is not optional: with no hash (and, on Windows, no signer thumbprint) the templates refuse to install.

- **Windows.** The installer differs per device group. Download it once, signed in to MeshCentral (device group, "Add Agent"), and run `Get-FileHash -Algorithm SHA256`. One hash per client and architecture.
- **Linux.** The agent binary is the same for every device group. Download `https://<server>/meshagents?id=6` (x86_64) or `?id=26` (aarch64) on a trusted machine and run `sha256sum`. One hash per architecture covers all clients.

Every hash changes when MeshCentral is upgraded. Update the RMM variables as part of the upgrade.

## What the templates do

1. Check that they run elevated, and validate the server URL (https only) and the device group ID.
2. Stop without changes when the agent is already installed for the same server.
3. Download over HTTPS with TLS 1.2 or newer and redirects refused. There is no fallback to plain HTTP.
4. Verify the download. A file that does not match is deleted and never run.
5. Install silently (`-fullinstall`) and wait for the service.
6. Exit 0 when the agent is installed and running, 1 otherwise.

The Windows template ends with one line for the RMM activity log:

```text
MeshAgent OK: service=Mesh Agent; status=Running; server=mesh.example.com; nodeIdHex=<96 hex characters>
```

Store `nodeIdHex` as the device's `meshNodeId` in the portal. Use the hex form: the base64 node ID shown in MeshCentral can contain `$`, which the portal rejects.

## Relation to the portal's generated scripts

The portal returns ready-made scripts for a client from `GET /v1/tenants/{tenantId}/remote-control/deploy-script`. They use the same server URL and device group ID, so the values are interchangeable. Prefer the templates here:

- The generated Windows script runs the installer without verifying it.
- The generated Linux script downloads MeshCentral's install script and runs it without the server URL and group ID it needs, so it installs nothing.

`lockAgentDownload` must be `false` on the MeshCentral server for any download-based rollout, including these templates.

## Not the posture agent

These templates deploy the MeshCentral agent, which gives remote control. The M365-Assess posture agent in `agent/` is a separate, read-only binary with its own install decision per machine. Do not combine the two rollouts into one script.
