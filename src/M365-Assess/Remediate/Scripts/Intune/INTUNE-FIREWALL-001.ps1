<#
.SYNOPSIS
    Remediates INTUNE-FIREWALL-001: Ensure Windows Firewall Is Enabled with Inbound Traffic Blocked by Default on Managed Devices
.DESCRIPTION
    Creates and assigns an Endpoint security firewall policy (Windows Firewall template) that turns
    the firewall on and blocks inbound traffic by default on the domain, private, and public profiles.

    Desired state: Intune policy "M365-Assess - Windows Firewall" exists with the required settings and is assigned
    Requires: Microsoft Graph (Connect-MgGraph); Graph scopes: DeviceManagementConfiguration.ReadWrite.All.

    Once the policy applies, an inbound connection that no firewall rule allows is dropped. Assign
    it to a pilot group first and confirm remote management, RMM agents, and line-of-business
    listeners have allow rules. Outbound traffic stays at the Windows default (allowed).
    Matched by display name: an existing policy with -ProfileName is updated and re-assigned.
    Settings an administrator added to it are kept; only the three profile switches and their
    default inbound action are set. A policy with that name that is not an Endpoint security
    firewall policy is left alone and reported as a failure, because the assessment only reads
    Endpoint security firewall policies.

    Triage bucket: Needs decision (Policy template (Intune)).
    Validation status: UNVALIDATED. Not yet validated against a live tenant (its
    remediation-matrix.csv row is not-started). Run with -WhatIf first, then re-run
    the assessment to confirm the check passes.
.PARAMETER ProfileName
    Display name of the Intune policy to create or update.
.PARAMETER AssignToGroupId
    Entra group object IDs to assign the policy to.
.PARAMETER AssignToAll
    Assign to all devices (configuration profiles) or all users (compliance policies).
.EXAMPLE
    PS> ./Remediate/Scripts/Intune/INTUNE-FIREWALL-001.ps1 -AssignToGroupId '00000000-0000-0000-0000-000000000001' -WhatIf
    Shows what would change without changing anything.
.EXAMPLE
    PS> ./Remediate/Scripts/Intune/INTUNE-FIREWALL-001.ps1 -AssignToGroupId '00000000-0000-0000-0000-000000000001'
    Applies the change after a confirmation prompt and verifies it.
.OUTPUTS
    PSCustomObject per step: CheckId, Target, Status, Desired, Before, After, Message.
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
[OutputType([PSCustomObject])]
param(
    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$ProfileName = 'M365-Assess - Windows Firewall',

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

# Endpoint security > Firewall > "Windows Firewall" template, and the setting templates of its
# three profile switches. These ids are the same in every tenant; they were read from
# /beta/deviceManagement/configurationPolicyTemplates('<id>')/settingTemplates.
$templateFamily = 'endpointSecurityFirewall'
$templateId = '6078910e-d808-4a9f-a51d-1b8a7bacb7c0_1'
$firewallProfiles = [ordered]@{
    domain  = @{ InstanceTemplateId = '7714c373-a19a-4b64-ba6d-2e9db04a7684'; ValueTemplateId = '120c5dbe-0c88-46f0-b897-2c996d3e5277' }
    private = @{ InstanceTemplateId = '1c14f914-69bb-49f8-af5b-e29173a6ee95'; ValueTemplateId = '9d55dfae-d55f-4f2a-af03-9a9524f61e76' }
    public  = @{ InstanceTemplateId = 'e2714734-708e-4286-8ae9-d56821e306a3'; ValueTemplateId = 'c38694c7-51a4-4a35-8f64-b10866a04776' }
}
$settingType = '#microsoft.graph.deviceManagementConfigurationSetting'
$choiceInstanceType = '#microsoft.graph.deviceManagementConfigurationChoiceSettingInstance'
$choiceValueType = '#microsoft.graph.deviceManagementConfigurationChoiceSettingValue'

# Builds one profile's setting: Enable Firewall = True with Default Inbound Action = Block as
# its child. $KeepChildren carries the profile's other child settings from an existing policy.
$newProfileSetting = {
    param([string]$FirewallProfile, [object[]]$KeepChildren = @())
    $prefix = "vendor_msft_firewall_mdmstore_$($FirewallProfile)profile"
    $inbound = @{
        '@odata.type'       = $choiceInstanceType
        settingDefinitionId = "$($prefix)_defaultinboundaction"
        choiceSettingValue  = @{ '@odata.type' = $choiceValueType; value = "$($prefix)_defaultinboundaction_1"; children = @() }
    }
    @{
        '@odata.type'   = $settingType
        settingInstance = @{
            '@odata.type'                    = $choiceInstanceType
            settingDefinitionId              = "$($prefix)_enablefirewall"
            settingInstanceTemplateReference = @{ settingInstanceTemplateId = $firewallProfiles[$FirewallProfile]['InstanceTemplateId'] }
            choiceSettingValue               = @{
                '@odata.type'                 = $choiceValueType
                value                         = "$($prefix)_enablefirewall_true"
                settingValueTemplateReference = @{ settingValueTemplateId = $firewallProfiles[$FirewallProfile]['ValueTemplateId'] }
                children                      = @($KeepChildren) + @($inbound)
            }
        }
    }
}

$nameFilter = [uri]::EscapeDataString("name eq '$($ProfileName.Replace("'", "''"))'")

$step = @{
    CheckId   = 'INTUNE-FIREWALL-001'
    Target    = "Intune policy $ProfileName"
    Desired   = 'Exists, configured, assigned'
    GetState  = {
        @((Invoke-MgGraphRequest -Method GET -Uri "/beta/deviceManagement/configurationPolicies?`$filter=$nameFilter&`$expand=assignments,settings" -OutputType HashTable)['value']) |
            Where-Object { $null -ne $_ -and $_['name'] -eq $ProfileName } | Select-Object -First 1
    }
    TestState = {
        param($State)
        if ($null -eq $State) { return $false }
        # The assessment only counts Endpoint security firewall policies that are assigned.
        $family = if ($State['templateReference']) { [string]$State['templateReference']['templateFamily'] } else { '' }
        if ($family -ne $templateFamily) { return $false }
        if (@($State['assignments'] | Where-Object { $null -ne $_ }).Count -eq 0) { return $false }
        $settingsText = ([string](ConvertTo-Json -InputObject @($State['settings']) -Depth 30 -Compress)).ToLowerInvariant()
        @($firewallProfiles.Keys | Where-Object {
                -not ($settingsText.Contains("mdmstore_$($_)profile_enablefirewall_true") -and $settingsText.Contains("mdmstore_$($_)profile_defaultinboundaction_1"))
            }).Count -eq 0
    }
    SetState  = {
        param($State)
        $policyBody = @{
            name              = $ProfileName
            description       = 'Created by M365-Assess remediation INTUNE-FIREWALL-001'
            platforms         = 'windows10'
            technologies      = 'mdm,microsoftSense'
            templateReference = @{ templateId = $templateId }
        }
        if ($null -eq $State) {
            $policyBody['settings'] = @($firewallProfiles.Keys | ForEach-Object { & $newProfileSetting -FirewallProfile $_ })
            $policyId = (Invoke-MgGraphRequest -Method POST -Uri '/beta/deviceManagement/configurationPolicies' -Body ($policyBody | ConvertTo-Json -Depth 30) -ContentType 'application/json' -OutputType HashTable)['id']
        }
        else {
            $family = if ($State['templateReference']) { [string]$State['templateReference']['templateFamily'] } else { '' }
            if ($family -ne $templateFamily) {
                throw "An Intune policy named '$ProfileName' exists but is not an Endpoint security firewall policy, so the assessment would not count it. Rename it, or run this script with a different -ProfileName."
            }
            # A settings change replaces the policy's whole settings list (PUT), so carry over
            # everything that is not one of the three profile switches or their inbound action.
            $existing = @($State['settings'] | Where-Object { $null -ne $_ -and $null -ne $_['settingInstance'] })
            $merged = [System.Collections.Generic.List[object]]::new()
            $ownedIds = @($firewallProfiles.Keys | ForEach-Object { "vendor_msft_firewall_mdmstore_$($_)profile_enablefirewall" })
            foreach ($setting in $existing) {
                if ($ownedIds -notcontains [string]$setting['settingInstance']['settingDefinitionId']) {
                    $merged.Add(@{ '@odata.type' = $settingType; settingInstance = $setting['settingInstance'] })
                }
            }
            foreach ($fwProfile in $firewallProfiles.Keys) {
                $prefix = "vendor_msft_firewall_mdmstore_$($fwProfile)profile"
                $current = $existing | Where-Object { [string]$_['settingInstance']['settingDefinitionId'] -eq "$($prefix)_enablefirewall" } | Select-Object -First 1
                $keep = @()
                if ($null -ne $current -and $current['settingInstance']['choiceSettingValue']) {
                    $keep = @($current['settingInstance']['choiceSettingValue']['children'] |
                            Where-Object { $null -ne $_ -and [string]$_['settingDefinitionId'] -ne "$($prefix)_defaultinboundaction" })
                }
                $merged.Add((& $newProfileSetting -FirewallProfile $fwProfile -KeepChildren $keep))
            }
            $policyBody['settings'] = $merged.ToArray()
            if ($State['description']) { $policyBody['description'] = $State['description'] }
            if ($State['roleScopeTagIds']) { $policyBody['roleScopeTagIds'] = @($State['roleScopeTagIds']) }
            $policyId = $State['id']
            Invoke-MgGraphRequest -Method PUT -Uri "/beta/deviceManagement/configurationPolicies('$policyId')" -Body ($policyBody | ConvertTo-Json -Depth 30) -ContentType 'application/json' | Out-Null
        }
        Invoke-MgGraphRequest -Method POST -Uri "/beta/deviceManagement/configurationPolicies('$policyId')/assign" -Body (@{ assignments = @($targets) } | ConvertTo-Json -Depth 10) -ContentType 'application/json' | Out-Null
    }
}
Invoke-RemediationStep -Cmdlet $PSCmdlet @step
