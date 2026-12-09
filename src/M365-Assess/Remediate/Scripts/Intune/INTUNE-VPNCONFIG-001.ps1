<#
.SYNOPSIS
    Remediates INTUNE-VPNCONFIG-001: Ensure VPN Split Tunneling is Prevented on Managed Devices
.DESCRIPTION
    Creates and assigns a Windows VPN profile with split tunneling turned off, so all traffic goes
    through the VPN.

    Desired state: Intune policy "M365-Assess - Always-on VPN" exists with the required settings and is assigned
    Requires: Microsoft Graph (Connect-MgGraph); Graph scopes: DeviceManagementConfiguration.ReadWrite.All.

    Certificate authentication needs a SCEP or PKCS certificate profile on the devices: pass its
    id as -IdentityCertificateProfileId so the VPN profile uses it. Without it the profile is
    created but devices have no client certificate to connect with.
    Matched by display name: an existing policy with -ProfileName is updated and re-assigned.

    Triage bucket: Needs decision (Policy template (Intune)).
    Validation status: UNVALIDATED. Not yet hand-tested against a live tenant
    and not registered in Remediate/Get-RemediationCommand.ps1. Run with
    -WhatIf first, then re-run the assessment to confirm the check passes.
.PARAMETER ProfileName
    Display name of the Intune policy to create or update.
.PARAMETER ServerAddress
    VPN server FQDN or IP.
.PARAMETER ConnectionType
    VPN client / protocol.
.PARAMETER AuthenticationMethod
    How devices authenticate to the VPN.
.PARAMETER IdentityCertificateProfileId
    ID of the Intune SCEP or PKCS certificate profile devices authenticate with. Use it with
    certificate authentication.
.PARAMETER AssignToGroupId
    Entra group object IDs to assign the policy to.
.PARAMETER AssignToAll
    Assign to all devices (configuration profiles) or all users (compliance policies).
.EXAMPLE
    PS> ./Remediate/Scripts/Intune/INTUNE-VPNCONFIG-001.ps1 -ServerAddress 'vpn.contoso.com' -ConnectionType ikEv2 -AssignToGroupId '00000000-0000-0000-0000-000000000001' -WhatIf
    Shows what would change without changing anything.
.EXAMPLE
    PS> ./Remediate/Scripts/Intune/INTUNE-VPNCONFIG-001.ps1 -ServerAddress 'vpn.contoso.com' -ConnectionType ikEv2 -AssignToGroupId '00000000-0000-0000-0000-000000000001'
    Applies the change after a confirmation prompt and verifies it.
.OUTPUTS
    PSCustomObject per step: CheckId, Target, Status, Desired, Before, After, Message.
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
[OutputType([PSCustomObject])]
param(
    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$ProfileName = 'M365-Assess - Always-on VPN',

    [Parameter(Mandatory)]
    [ValidateNotNullOrEmpty()]
    [string]$ServerAddress,

    [Parameter(Mandatory)]
    [ValidateSet('ikEv2', 'ciscoAnyConnect', 'paloAltoGlobalProtect', 'f5EdgeClient', 'pulseSecure', 'dellSonicWallMobileConnect', 'checkPointCapsuleVpn', 'citrix', 'microsoftTunnel', 'automatic')]
    [string]$ConnectionType,

    [Parameter()]
    [ValidateSet('certificate', 'usernameAndPassword', 'derivedCredential')]
    [string]$AuthenticationMethod = 'certificate',

    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$IdentityCertificateProfileId,

    [Parameter(Mandatory, ParameterSetName = 'Group')]
    [ValidateNotNullOrEmpty()]
    [string[]]$AssignToGroupId,

    [Parameter(Mandatory, ParameterSetName = 'All')]
    [switch]$AssignToAll
)

$ErrorActionPreference = 'Stop'
. (Join-Path -Path $PSScriptRoot -ChildPath '../Common/RemediationScriptHelper.ps1')
Assert-RemediationConnection -Service 'Graph' -GraphScope 'DeviceManagementConfiguration.ReadWrite.All'

$targets = @(if ($AssignToAll.IsPresent) {
        @{ target = @{ '@odata.type' = '#microsoft.graph.allDevicesAssignmentTarget' } }
    }
    else {
        $AssignToGroupId | ForEach-Object { @{ target = @{ '@odata.type' = '#microsoft.graph.groupAssignmentTarget'; groupId = $_ } } }
    })
$profileBody = @{
    connectionName        = $ProfileName
    connectionType        = $ConnectionType
    servers               = @(@{ address = $ServerAddress; description = $ServerAddress; isDefaultServer = $true })
    authenticationMethod  = $AuthenticationMethod
    enableSplitTunneling  = $false
    enableAlwaysOn        = $true
    rememberUserCredentials = $true
}
$profileBody['@odata.type'] = '#microsoft.graph.windows10VpnConfiguration'
$profileBody['displayName'] = $ProfileName
$profileBody['description'] = 'Created by M365-Assess remediation INTUNE-VPNCONFIG-001'
if ($IdentityCertificateProfileId) {
    $profileBody['identityCertificate@odata.bind'] = "https://graph.microsoft.com/beta/deviceManagement/deviceConfigurations('$IdentityCertificateProfileId')"
}
elseif ($AuthenticationMethod -eq 'certificate') {
    Write-Warning 'Certificate authentication is selected without -IdentityCertificateProfileId: the VPN profile will have no client certificate to connect with.'
}

$nameFilter = [uri]::EscapeDataString("displayName eq '$($ProfileName.Replace("'", "''"))'")

$step = @{
    CheckId   = 'INTUNE-VPNCONFIG-001'
    Target    = "Intune policy $ProfileName"
    Desired   = 'Exists, configured, assigned'
    GetState  = {
        @((Invoke-MgGraphRequest -Method GET -Uri "/beta/deviceManagement/deviceConfigurations?`$filter=$nameFilter&`$expand=assignments" -OutputType HashTable)['value']) |
            Where-Object { $null -ne $_ -and $_['displayName'] -eq $ProfileName } | Select-Object -First 1
    }
    TestState = {
        param($State)
        $null -ne $State -and @($State['assignments'] | Where-Object { $null -ne $_ }).Count -gt 0 -and ($State['enableSplitTunneling'] -eq $false -and $State['enableAlwaysOn'] -eq $true)
    }
    SetState  = {
        param($State)
        $id = if ($null -eq $State) {
            (Invoke-MgGraphRequest -Method POST -Uri '/beta/deviceManagement/deviceConfigurations' -Body ($profileBody | ConvertTo-Json -Depth 20) -ContentType 'application/json' -OutputType HashTable)['id']
        }
        else {
            Invoke-MgGraphRequest -Method PATCH -Uri "/beta/deviceManagement/deviceConfigurations/$($State['id'])" -Body ($profileBody | ConvertTo-Json -Depth 20) -ContentType 'application/json' | Out-Null
            $State['id']
        }
        Invoke-MgGraphRequest -Method POST -Uri "/beta/deviceManagement/deviceConfigurations/$id/assign" -Body (@{ assignments = @($targets) } | ConvertTo-Json -Depth 10) -ContentType 'application/json' | Out-Null
    }
}
Invoke-RemediationStep -Cmdlet $PSCmdlet @step
