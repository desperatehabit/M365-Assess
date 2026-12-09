<#
.SYNOPSIS
    Remediates INTUNE-APPCONTROL-001: Ensure application control policies restrict unauthorized software
.DESCRIPTION
    Creates and assigns a Windows Defender Application Control profile allowing only Windows
    components and Store apps (optionally reputable apps through the Intelligent Security Graph).

    Desired state: Intune policy "M365-Assess - Application control" exists with the required settings and is assigned
    Requires: Microsoft Graph (Connect-MgGraph); Graph scopes: DeviceManagementConfiguration.ReadWrite.All.

    Defaults to audit mode. Review CodeIntegrity events (Event Viewer > Applications and Services
    > Microsoft > Windows > CodeIntegrity) before switching to an enforce mode.
    Matched by display name: an existing policy with -ProfileName is updated and re-assigned.

    Triage bucket: Needs decision (Policy template (Intune)).
    Validation status: UNVALIDATED. Not yet hand-tested against a live tenant
    and not registered in Remediate/Get-RemediationCommand.ps1. Run with
    -WhatIf first, then re-run the assessment to confirm the check passes.
.PARAMETER ProfileName
    Display name of the Intune policy to create or update.
.PARAMETER Mode
    Application control mode. Defaults to audit (log only) so you can review blocks first.
.PARAMETER AssignToGroupId
    Entra group object IDs to assign the policy to.
.PARAMETER AssignToAll
    Assign to all devices (configuration profiles) or all users (compliance policies).
.EXAMPLE
    PS> ./Remediate/Scripts/Intune/INTUNE-APPCONTROL-001.ps1 -AssignToGroupId '00000000-0000-0000-0000-000000000001' -WhatIf
    Shows what would change without changing anything.
.EXAMPLE
    PS> ./Remediate/Scripts/Intune/INTUNE-APPCONTROL-001.ps1 -AssignToGroupId '00000000-0000-0000-0000-000000000001'
    Applies the change after a confirmation prompt and verifies it.
.OUTPUTS
    PSCustomObject per step: CheckId, Target, Status, Desired, Before, After, Message.
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
[OutputType([PSCustomObject])]
param(
    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$ProfileName = 'M365-Assess - Application control',

    [Parameter()]
    [ValidateSet('auditComponentsAndStoreApps', 'enforceComponentsAndStoreApps', 'auditComponentsStoreAppsAndSmartlocker', 'enforceComponentsStoreAppsAndSmartlocker')]
    [string]$Mode = 'auditComponentsAndStoreApps',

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
$profileBody = @{ appLockerApplicationControl = $Mode }
$profileBody['@odata.type'] = '#microsoft.graph.windows10EndpointProtectionConfiguration'
$profileBody['displayName'] = $ProfileName
$profileBody['description'] = 'Created by M365-Assess remediation INTUNE-APPCONTROL-001'

$nameFilter = [uri]::EscapeDataString("displayName eq '$($ProfileName.Replace("'", "''"))'")

$step = @{
    CheckId   = 'INTUNE-APPCONTROL-001'
    Target    = "Intune policy $ProfileName"
    Desired   = 'Exists, configured, assigned'
    GetState  = {
        @((Invoke-MgGraphRequest -Method GET -Uri "/beta/deviceManagement/deviceConfigurations?`$filter=$nameFilter&`$expand=assignments" -OutputType HashTable)['value']) |
            Where-Object { $null -ne $_ -and $_['displayName'] -eq $ProfileName } | Select-Object -First 1
    }
    TestState = {
        param($State)
        $null -ne $State -and @($State['assignments'] | Where-Object { $null -ne $_ }).Count -gt 0 -and ($State['appLockerApplicationControl'] -eq $Mode)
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
