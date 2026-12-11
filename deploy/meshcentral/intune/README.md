# MeshAgent as an Intune Win32 app

Three scripts for rolling the MeshCentral MeshAgent out to one client's Windows devices with Intune. Build **one Win32 app per client device group**: the device group is the tenant boundary in MeshCentral, and an installer for one client must never be assigned to another client's devices.

| Script | Intune setting |
|---|---|
| `Install-MeshAgent.ps1` | Install command |
| `Uninstall-MeshAgent.ps1` | Uninstall command |
| `Test-MeshAgent.ps1` | Detection rule, custom script |

All three run under Windows PowerShell 5.1 as SYSTEM and use no PowerShell 7 syntax. They were parsed, linted and unit-tested, but have not been run by Intune or against a real agent (see the parent [README](../README.md#what-was-not-verified)).

The portal can also generate an install and detection script for a client (`GET /v1/tenants/{tenantId}/remote-control/deploy-script`). Those use the same download URL. The scripts here add what the generated ones leave out: the installer is verified before it runs, the device group ID is validated, and a repeated run changes nothing.

## What you need per client

- **Server URL**, for example `https://mesh.example.com`.
- **Device group ID.** In MeshCentral, open the client's device group and copy "Group Identifier". Drop the leading `mesh//`. The remaining 64 characters are the `meshGroupId` to store in the client's portal remote-control policy and to use here.
- **A way to verify the installer.** One of:
  - the SHA-256 of the installer for this device group (works with MeshCentral's default signing), or
  - the thumbprint of your own code-signing certificate, if MeshCentral signs agents with a certificate the devices trust (`agentsigningcert.pem` in MeshCentral's data folder).

## Option A: bundle the installer (recommended)

The device downloads nothing from MeshCentral at install time, and `lockAgentDownload` can be turned on.

1. Signed in to MeshCentral as an administrator, download the client's installer: device group, "Add Agent", Windows x86-64 (.exe). The file is specific to that device group.
2. Compute its hash on the machine you downloaded it to:

   ```powershell
   (Get-FileHash -Path .\meshagent64-ClientGroup.exe -Algorithm SHA256).Hash
   ```

3. Put the installer and the three scripts in an empty folder and package it with the Microsoft Win32 Content Prep Tool:

   ```text
   IntuneWinAppUtil.exe -c .\package -s Install-MeshAgent.ps1 -o .\out
   ```

4. Create the Win32 app in Intune.

   Install command:

   ```text
   %SystemRoot%\Sysnative\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File .\Install-MeshAgent.ps1 -InstallerPath .\meshagent64-ClientGroup.exe -ExpectedSha256 <sha256>
   ```

   Uninstall command:

   ```text
   %SystemRoot%\Sysnative\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File .\Uninstall-MeshAgent.ps1
   ```

   Install behaviour: System. Device restart behaviour: No specific action.

   Detection rule: "Use a custom detection script", upload `Test-MeshAgent.ps1`, "Run script as 32-bit process on 64-bit clients": No.

5. Assign the app to that client's device group only.

`Sysnative` starts 64-bit PowerShell from the 32-bit Intune Management Extension. The scripts read the 64-bit registry either way.

The bundled installer and the `.intunewin` file are git-ignored. Do not commit them: the installer embeds the device group ID, which lets a machine enrol into that client's group.

## Option B: download at install time

Use this when you would rather not carry the installer inside the package, and accept that devices fetch it from MeshCentral. `lockAgentDownload` must stay `false`.

Install command:

```text
%SystemRoot%\Sysnative\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File .\Install-MeshAgent.ps1 -ServerUrl https://mesh.example.com -MeshGroupId <group id> -ExpectedSha256 <sha256>
```

The hash is still required. Compute it from a copy of the installer you downloaded yourself, as in Option A. ARM64 and 32-bit devices get a different installer with a different hash; give them their own app, or sign agents with your own certificate and use `-ExpectedSignerThumbprint` instead.

The download is HTTPS only, uses TLS 1.2, and refuses redirects. A file that does not match is deleted without being run.

## After a MeshCentral upgrade

A new MeshCentral version ships new agent binaries, so the installer for each device group changes and its SHA-256 with it. Installed agents update themselves from the server and are not affected. For new installs, download the installer again, recompute the hash, and update the package (Option A) or the install command (Option B).

## Linking the device in the portal

`Test-MeshAgent.ps1` prints one line when the agent is installed:

```text
MeshAgent detected: service=Mesh Agent; status=Running; server=mesh.example.com; nodeIdHex=<96 hex characters>
```

`nodeIdHex` is the value to store as the device's `meshNodeId` in the portal (`PUT /v1/tenants/{tenantId}/remote-control/devices/{deviceId}/link`). Use the hex form, not the base64 node ID shown in MeshCentral: the base64 form can contain `$`, which the portal rejects. Intune does not surface a detection script's output, so run the script from an RMM tool or a remediation script to collect the value, or read it from `rmm/Deploy-MeshAgent.ps1`'s output.

## Exit codes and logs

| Script | 0 | 1 |
|---|---|---|
| `Install-MeshAgent.ps1` | Installed and running | Failed; nothing unverified was run |
| `Uninstall-MeshAgent.ps1` | Agent absent | Service still registered |
| `Test-MeshAgent.ps1` | Detected (one line on standard output) | Not detected (no output) |

Install and uninstall log to `%ProgramData%\MeshAgentDeploy\`. The device group ID is never logged.

## Notes

- The detection script counts a stopped agent as installed, so that Intune does not reinstall an agent an administrator stopped. The one-line detection script the portal generates requires the service to be running. Use `-RequireRunning` from an RMM tool when you want that check.
- If the MeshCentral server sets `agentCustomization.serviceName`, pass the same name with `-ServiceName` to all three scripts. Intune cannot pass arguments to a detection script, so in that case change the default value of `-ServiceName` in your copy of `Test-MeshAgent.ps1`.
- These scripts install the MeshCentral agent only. They have nothing to do with the read-only M365-Assess posture agent.
