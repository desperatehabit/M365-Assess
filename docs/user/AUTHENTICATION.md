# Authentication

M365 Assess supports multiple authentication methods for connecting to Microsoft 365 services.

> **Recommended for unattended assessments:** certificate-based authentication. Client secret authentication is supported only where the underlying Microsoft module supports it (Microsoft Graph, Power BI). Exchange Online and Purview reject client-secret auth by design — use `-CertificateThumbprint` for non-interactive runs against those services.

## Cmdlet categories — read before connecting

M365 Assess exports two distinct kinds of cmdlets. **They behave fundamentally differently against your tenant** — read this section before choosing what to run.

### Assessment cmdlets — read-only

These cmdlets only call `Get-*` Graph endpoints and read-only EXO/Purview operations. They never mutate tenant configuration, never create or modify objects, never grant permissions. CI gates this guarantee per `scripts/Test-CollectorReadOnly.ps1`.

- `Invoke-M365Assessment` — main entry point; runs collectors, generates reports
- `Compare-M365Baseline` — drift comparison against a saved baseline
- `Get-M365CASecurityConfig`, `Get-M365EntraSecurityConfig`, `Get-M365ExoSecurityConfig`, …  — individual collector wrappers
- `Get-M365ConnectionProfile` — read a saved connection profile

### Setup cmdlets — tenant-mutating

These cmdlets modify your tenant or local configuration. They use `[CmdletBinding(SupportsShouldProcess, ConfirmImpact='High')]` and prompt for confirmation by default. Pass `-Force` to bypass the prompt in scripted scenarios where confirmation is consented out of band.

- `Grant-M365AssessConsent` — creates app registration, assigns API permissions, grants admin consent, adds directory-role and Exchange-RBAC group memberships. **Run once per tenant by a Global / Application Administrator.** All subsequent assessment runs use the resulting service principal in read-only mode.
- `New-M365ConnectionProfile`, `Set-M365ConnectionProfile`, `Remove-M365ConnectionProfile` — manage local connection profiles (writes / mutates `.m365assess.json` in user app-data, no tenant changes)

The two categories are visibly separated in the manifest's `FunctionsToExport` and discoverable via `Get-Command -Module M365-Assess`. If you're ever unsure: assessment cmdlets start with `Invoke-`, `Compare-`, or `Get-`; setup cmdlets start with `Grant-`, `New-`, `Set-`, or `Remove-`.

## Interactive (Default)

A browser window opens for each service (Graph, Exchange Online, etc.). Best for one-time or ad-hoc assessments.

```powershell
Invoke-M365Assessment -TenantId 'contoso.onmicrosoft.com'
```

## Interactive with UPN

Specifying `-UserPrincipalName` avoids WAM (Web Account Manager) broker errors that can occur on some Windows systems, particularly when multiple accounts are signed in.

```powershell
Invoke-M365Assessment -TenantId 'contoso.onmicrosoft.com' `
    -UserPrincipalName 'admin@contoso.onmicrosoft.com'
```

## Device Code Flow

For environments where a browser cannot open (headless servers, remote SSH sessions), use device code flow. You'll be given a URL and code to enter on any device with a browser.

```powershell
Invoke-M365Assessment -TenantId 'contoso.onmicrosoft.com' -UseDeviceCode
```

## Certificate-Based (App-Only)

For unattended or scheduled runs using an Entra ID App Registration with certificate credentials. Requires pre-configured API permissions.

### Quick Start (Auto-Create)

If you don't have an App Registration yet, the setup script creates everything from scratch -- app registration, self-signed certificate, and all permissions in one command:

```powershell
.\Setup\Add-M365AssessmentPermissions.txt `
    -TenantId 'contoso.onmicrosoft.com' `
    -AdminUpn 'admin@contoso.onmicrosoft.com' `
    -CreateNew
```

This creates an app named "M365-Assess-Reader" with a 2-year certificate and assigns all required Graph permissions, compliance directory roles, and Exchange RBAC role groups. The script prints the `ClientId` and `CertificateThumbprint` to use with the assessment.

### Running the Assessment

```powershell
Invoke-M365Assessment -TenantId 'contoso.onmicrosoft.com' `
    -ClientId '00000000-0000-0000-0000-000000000000' `
    -CertificateThumbprint 'ABC123DEF456'
```

### Required API Permissions

> The full per-section permissions matrix lives at [`PERMISSIONS.md`](../reference/PERMISSIONS.md). It is generated from `AssessmentMaps.ps1` + `PermissionDefinitions.ps1` and CI fails any PR that modifies those sources without regenerating the doc.


The App Registration needs these Microsoft Graph **application** permissions:

| Permission | Used By |
|-----------|---------|
| `User.Read.All` | User summary, MFA report |
| `UserAuthenticationMethod.Read.All` | MFA method details |
| `Directory.Read.All` | Admin roles, groups, org settings |
| `Policy.Read.All` | Conditional Access, auth methods |
| `Application.Read.All` | App registrations |
| `SecurityEvents.Read.All` | Secure Score |
| `DeviceManagementConfiguration.Read.All` | Intune policies |
| `DeviceManagementManagedDevices.Read.All` | Device inventory |
| `Sites.Read.All` | SharePoint/OneDrive |
| `TeamSettings.Read.All` | Teams configuration |

For Exchange Online, add the **Exchange.ManageAsApp** application role and assign the **Exchange Administrator** or **Global Reader** directory role to the service principal.

See [`Setup/`](Setup/) for App Registration provisioning scripts.

### SharePoint settings Microsoft Graph does not return

Eight CIS SharePoint recommendations are settings Microsoft Graph does not carry, so a certificate run reports them as **Review**:

| CIS | Setting |
|-----|---------|
| 7.2.2 | SharePoint and OneDrive integration with Entra B2B |
| 7.2.4 | OneDrive external sharing level |
| 7.2.7 | Default sharing link type |
| 7.2.8 | External sharing limited to chosen security groups |
| 7.2.9 | Guest access expiry |
| 7.2.10 | Reauthentication with a verification code (15 days or less) |
| 7.2.11 | Default sharing link permission |
| 7.3.1 | Infected files cannot be downloaded |

They are on the SharePoint admin site. To have them evaluated, name an app that may read it:

```powershell
Invoke-M365Assessment -TenantId 'contoso.onmicrosoft.com' `
    -ClientId '00000000-0000-0000-0000-000000000000' `
    -CertificateThumbprint 'ABC123DEF456' `
    -SharePointAdminClientId '11111111-1111-1111-1111-111111111111'
```

- The app needs the **SharePoint** application permission `Sites.FullControl.All`, with admin consent. SharePoint has no read-only permission for its tenant administration settings. The assessment only reads with it (one `GET`).
- It can be a separate app, so the app the run signs in with stays read-only. In the portal this is the tenant's operator app, and the portal passes it for you.
- It signs in with a certificate: the one named by `-SharePointAdminCertificateThumbprint`, or the run's own certificate when that is left out.
- If the read is refused, the run continues, the eight checks stay Review, and the reason is in the assessment log.

## Client Secret Authentication

Client secret authentication is supported for **Microsoft Graph** and **Power BI** only. Exchange Online and Purview require certificate-based authentication for app-only access.

```powershell
# Create a SecureString from your client secret
$secret = ConvertTo-SecureString 'your-client-secret' -AsPlainText -Force

# Or prompt interactively (recommended - secret never visible in terminal)
$secret = Read-Host -AsSecureString -Prompt 'Client Secret'

Invoke-M365Assessment -TenantId 'contoso.onmicrosoft.com' `
    -ClientId '00000000-0000-0000-0000-000000000000' `
    -ClientSecret $secret `
    -Section Tenant,Identity,Licensing
```

> **Note:** Client secret authentication only covers Graph-based sections (Tenant, Identity, Licensing, Intune, Security, Collaboration, Hybrid, Inventory, SOC2). Email and Purview sections require certificate-based auth. Power BI supports client secret via service principal.

## Managed Identity

For workloads running on Azure (VMs, App Service, Azure Functions, Azure Automation), use managed identity to authenticate without credentials. The Azure resource must have a system- or user-assigned managed identity with appropriate permissions.

```powershell
Invoke-M365Assessment -ManagedIdentity
```

Managed identity is supported for Graph and Exchange Online. Purview and Power BI do not support managed identity and will fall back to browser-based login with a warning.

## Non-Interactive / Headless Mode

For CI/CD pipelines, scheduled tasks, or any environment without an interactive console, add `-NonInteractive` to suppress module installation prompts and script-unblock dialogs. This is independent of the authentication method — combine it with certificate auth, managed identity, or device code flow.

```powershell
# Scheduled task with certificate auth — no prompts
Invoke-M365Assessment -TenantId 'contoso.onmicrosoft.com' `
    -ClientId '00000000-0000-0000-0000-000000000000' `
    -CertificateThumbprint 'ABC123DEF456' `
    -NonInteractive

# Azure VM with managed identity — no prompts
Invoke-M365Assessment -ManagedIdentity -NonInteractive
```

If required modules are missing, the script logs the exact install commands and exits with an error instead of hanging on a prompt. Optional module issues (e.g., MicrosoftPowerBIMgmt) cause the affected section to be skipped with a warning.

> **Tip:** `-NonInteractive` is also activated automatically when `[Environment]::UserInteractive` is `$false`, such as in non-interactive service accounts or container environments.

## Pre-Existing Connections

If you have already connected to the required services (e.g., via `Connect-MgGraph` and `Connect-ExchangeOnline`), skip the connection step entirely:

```powershell
Invoke-M365Assessment -SkipConnection
```

This is useful when:
- You need custom scopes or connection parameters
- You are running multiple assessments in the same session
- Your environment requires a specific authentication flow not covered above

## Cloud Environments

> Per-section support varies by sovereign cloud (mostly affecting Defender + Intune in DoD). See [`SOVEREIGN-CLOUDS.md`](../reference/SOVEREIGN-CLOUDS.md) for the full Tested/Expected/Partial/Unsupported matrix.


Use `-M365Environment` for government or sovereign cloud tenants:

```powershell
# GCC High
Invoke-M365Assessment -TenantId 'contoso.onmicrosoft.us' -M365Environment gcchigh

# DoD
Invoke-M365Assessment -TenantId 'contoso.onmicrosoft.mil' -M365Environment dod
```

| Value | Environment |
|-------|------------|
| `commercial` | Microsoft 365 Commercial (default) |
| `gcc` | Government Community Cloud |
| `gcchigh` | GCC High |
| `dod` | Department of Defense |

## Capability Matrix

Not all sections work with all authentication methods. This matrix shows what works where.

### Auth Method Support

| Section | Interactive | Device Code | App-Only (Cert) | Client Secret | Managed Identity | Notes |
|---------|:-----------:|:-----------:|:----------------:|:-------------:|:----------------:|-------|
| Tenant | Yes | Yes | Yes | Yes | Yes | |
| Identity | Yes | Yes | Yes | Yes | Yes | |
| Licensing | Yes | Yes | Yes | Yes | Yes | |
| Email | Yes | Yes | Yes | No | Yes | EXO requires Exchange Admin or Global Reader role for app-only. Client secret not supported for EXO. |
| Intune | Yes | Yes | Yes | Yes | Yes | Falls back to Review on 403 |
| Security | Yes | Yes | Yes | Partial | Yes | DLP/Purview: no device code, managed identity, or client secret (falls back to browser) |
| Collaboration | Yes | Yes | **Partial** | Yes | Yes | Graph Teams APIs reject app-only tokens. With a certificate, the Teams security checks are read through Teams PowerShell instead: install the optional `MicrosoftTeams` module and give the app the Global Reader or Teams Administrator role. Without the module they are Skipped. The Teams Access report and the chat resource-specific consent check still need delegated auth. A client secret cannot open Teams PowerShell. |
| PowerBI | Yes | No | Yes | Yes | No | Requires MicrosoftPowerBIMgmt module. App-only (certificate or client secret) also needs a one-time Fabric setting in each tenant: see [Power BI and Fabric setup](POWER-BI-SETUP.md) |
| Hybrid | Yes | Yes | Yes | Yes | Yes | |
| Inventory | Yes | Yes | Yes | Yes | Yes | |
| ActiveDirectory | Yes | Yes | N/A | N/A | N/A | Runs locally via RSAT -- no cloud auth needed |
| SOC2 | Yes | Yes | Yes | Partial | Yes | Purview collectors: no device code, managed identity, or client secret |

### License Requirements

| Section/Collector | Minimum License | Behavior Without License |
|-------------------|----------------|------------------------|
| All default sections | E3 | Full functionality |
| Teams Security Config | E3 + Teams | Skips with warning if no Teams licenses detected |
| Defender Security Config | E3 + Defender P1 | Gracefully skips checks when Defender cmdlets unavailable |
| PIM checks (Entra) | E5 or Entra P2 | Falls back to Review status with manual verification steps |
| Intune Security Config | E3 + Intune | Falls back to Review on permission errors |
| DLP Policies | E3 + Purview | Skippable with `-SkipDLP` to avoid Purview connection |

### Platform Requirements

| Requirement | Sections Affected |
|-------------|-------------------|
| **RSAT or domain controller** | ActiveDirectory only |
| **PowerShell 7.x** | All sections (Windows, macOS, Linux) |

### Service Connections

Each section connects to one or more M365 services. If a service connection fails, only its dependent collectors are skipped -- not the entire assessment.

| Service | Sections | Auth Methods |
|---------|----------|-------------|
| Microsoft Graph | Tenant, Identity, Licensing, Intune, Security, Collaboration, Hybrid, Inventory, SOC2 | Interactive, device code, certificate, client secret (SecureString), managed identity |
| Exchange Online | Email, Security, Inventory | Interactive, device code, certificate, managed identity. **Client secret not supported.** |
| Purview | Security (DLP only), SOC2 | Interactive, certificate. **No device code, managed identity, or client secret.** |
| Power BI | PowerBI | Interactive, certificate, client secret (SecureString). **No device code or managed identity.** |
