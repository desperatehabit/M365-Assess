<#
.SYNOPSIS
    Remediates INTUNE-MOBILECODE-001: Ensure PowerShell Execution Policy Restricts Script Execution on Managed Devices
.DESCRIPTION
    Creates and assigns a Settings catalog policy that enforces a PowerShell execution policy
    (AllSigned or RemoteSigned) through the Turn on Script Execution policy.

    Desired state: Intune policy "M365-Assess - PowerShell execution policy" exists with the required settings and is assigned
    Requires: Microsoft Graph (Connect-MgGraph); Graph scopes: DeviceManagementConfiguration.ReadWrite.All.

    Intune PowerShell scripts and remediations still run (the management extension bypasses the
    policy); unsigned admin scripts run by hand will not.
    Matched by display name: an existing policy with -ProfileName is updated and re-assigned.
    Settings an administrator added to it are kept.

    Triage bucket: Needs decision (Policy template (Intune)).
    Validation status: UNVALIDATED. Not yet hand-tested against a live tenant
    and not registered in Remediate/Get-RemediationCommand.ps1. Run with
    -WhatIf first, then re-run the assessment to confirm the check passes.
.PARAMETER ProfileName
    Display name of the Intune policy to create or update.
.PARAMETER ExecutionPolicy
    PowerShell execution policy to enforce.
.PARAMETER AssignToGroupId
    Entra group object IDs to assign the policy to.
.PARAMETER AssignToAll
    Assign to all devices (configuration profiles) or all users (compliance policies).
.EXAMPLE
    PS> ./Remediate/Scripts/Intune/INTUNE-MOBILECODE-001.ps1 -AssignToGroupId '00000000-0000-0000-0000-000000000001' -WhatIf
    Shows what would change without changing anything.
.EXAMPLE
    PS> ./Remediate/Scripts/Intune/INTUNE-MOBILECODE-001.ps1 -AssignToGroupId '00000000-0000-0000-0000-000000000001'
    Applies the change after a confirmation prompt and verifies it.
.OUTPUTS
    PSCustomObject per step: CheckId, Target, Status, Desired, Before, After, Message.
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
[OutputType([PSCustomObject])]
param(
    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$ProfileName = 'M365-Assess - PowerShell execution policy',

    [Parameter()]
    [ValidateSet('AllSigned', 'RemoteSigned')]
    [string]$ExecutionPolicy = 'AllSigned',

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

# Settings catalog: Administrative Templates > Windows Components > Windows PowerShell >
# Turn on Script Execution, with its Execution Policy choice. The assessment reads Settings
# catalog policies (configurationPolicies), not custom OMA-URI profiles.
$settingType = '#microsoft.graph.deviceManagementConfigurationSetting'
$choiceInstanceType = '#microsoft.graph.deviceManagementConfigurationChoiceSettingInstance'
$choiceValueType = '#microsoft.graph.deviceManagementConfigurationChoiceSettingValue'
$enableScripts = 'device_vendor_msft_policy_config_admx_powershellexecutionpolicy_enablescripts'
$wantedOption = "$($enableScripts)_executionpolicy_$($ExecutionPolicy.ToLowerInvariant())"

$policySetting = @{
    '@odata.type'   = $settingType
    settingInstance = @{
        '@odata.type'       = $choiceInstanceType
        settingDefinitionId = $enableScripts
        choiceSettingValue  = @{
            '@odata.type' = $choiceValueType
            value         = "$($enableScripts)_1"
            children      = @(@{
                    '@odata.type'       = $choiceInstanceType
                    settingDefinitionId = "$($enableScripts)_executionpolicy"
                    choiceSettingValue  = @{ '@odata.type' = $choiceValueType; value = $wantedOption; children = @() }
                })
        }
    }
}

$nameFilter = [uri]::EscapeDataString("name eq '$($ProfileName.Replace("'", "''"))'")

$step = @{
    CheckId   = 'INTUNE-MOBILECODE-001'
    Target    = "Intune policy $ProfileName"
    Desired   = 'Exists, configured, assigned'
    GetState  = {
        @((Invoke-MgGraphRequest -Method GET -Uri "/beta/deviceManagement/configurationPolicies?`$filter=$nameFilter&`$expand=assignments,settings" -OutputType HashTable)['value']) |
            Where-Object { $null -ne $_ -and $_['name'] -eq $ProfileName } | Select-Object -First 1
    }
    TestState = {
        param($State)
        if ($null -eq $State) { return $false }
        if (@($State['assignments'] | Where-Object { $null -ne $_ }).Count -eq 0) { return $false }
        $settingsText = ([string](ConvertTo-Json -InputObject @($State['settings']) -Depth 30 -Compress)).ToLowerInvariant()
        $settingsText.Contains("$($enableScripts)_1") -and $settingsText.Contains($wantedOption)
    }
    SetState  = {
        param($State)
        $policyBody = @{
            name         = $ProfileName
            description  = 'Created by M365-Assess remediation INTUNE-MOBILECODE-001'
            platforms    = 'windows10'
            technologies = 'mdm'
            settings     = @($policySetting)
        }
        if ($null -eq $State) {
            $policyId = (Invoke-MgGraphRequest -Method POST -Uri '/beta/deviceManagement/configurationPolicies' -Body ($policyBody | ConvertTo-Json -Depth 30) -ContentType 'application/json' -OutputType HashTable)['id']
        }
        else {
            # A settings change replaces the policy's whole settings list (PUT), so carry over
            # the settings this script does not set.
            $kept = @($State['settings'] |
                    Where-Object { $null -ne $_ -and $null -ne $_['settingInstance'] -and [string]$_['settingInstance']['settingDefinitionId'] -ne $enableScripts } |
                    ForEach-Object { @{ '@odata.type' = $settingType; settingInstance = $_['settingInstance'] } })
            $policyBody['settings'] = @($kept) + @($policySetting)
            if ($State['description']) { $policyBody['description'] = $State['description'] }
            if ($State['roleScopeTagIds']) { $policyBody['roleScopeTagIds'] = @($State['roleScopeTagIds']) }
            if ($State['templateReference'] -and $State['templateReference']['templateId']) {
                $policyBody['templateReference'] = @{ templateId = $State['templateReference']['templateId'] }
            }
            $policyId = $State['id']
            Invoke-MgGraphRequest -Method PUT -Uri "/beta/deviceManagement/configurationPolicies('$policyId')" -Body ($policyBody | ConvertTo-Json -Depth 30) -ContentType 'application/json' | Out-Null
        }
        Invoke-MgGraphRequest -Method POST -Uri "/beta/deviceManagement/configurationPolicies('$policyId')/assign" -Body (@{ assignments = @($targets) } | ConvertTo-Json -Depth 10) -ContentType 'application/json' | Out-Null
    }
}
Invoke-RemediationStep -Cmdlet $PSCmdlet @step
