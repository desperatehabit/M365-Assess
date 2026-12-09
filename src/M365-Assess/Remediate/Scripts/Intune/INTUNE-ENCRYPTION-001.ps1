<#
.SYNOPSIS
    Remediates INTUNE-ENCRYPTION-001: Device Encryption Policy
.DESCRIPTION
    Creates and assigns an Endpoint security disk encryption policy (BitLocker template): require
    device encryption, use XTS-AES 256 on operating system and fixed drives, and escrow the
    operating system drive's recovery information before BitLocker is turned on.

    Desired state: Intune policy "M365-Assess - BitLocker" exists with the required settings and is assigned
    Requires: Microsoft Graph (Connect-MgGraph); Graph scopes: DeviceManagementConfiguration.ReadWrite.All.

    Devices without a TPM 2.0 are reported as errors in the policy status. Users are prompted to
    start encryption; the policy does not turn on silent encryption.
    Matched by display name: an existing policy with -ProfileName is updated and re-assigned.
    Settings an administrator added to it are kept. A policy with that name that is not an
    Endpoint security disk encryption policy is left alone and reported as a failure, because the
    assessment reads Endpoint security disk encryption policies (or a Windows compliance policy
    that requires BitLocker, which INTUNE-SECURITY-001 creates).

    Triage bucket: Needs decision (Policy template (Intune)).
    Validation status: UNVALIDATED. Not yet hand-tested against a live tenant
    and not registered in Remediate/Get-RemediationCommand.ps1. Run with
    -WhatIf first, then re-run the assessment to confirm the check passes.
.PARAMETER ProfileName
    Display name of the Intune policy to create or update.
.PARAMETER AssignToGroupId
    Entra group object IDs to assign the policy to.
.PARAMETER AssignToAll
    Assign to all devices (configuration profiles) or all users (compliance policies).
.EXAMPLE
    PS> ./Remediate/Scripts/Intune/INTUNE-ENCRYPTION-001.ps1 -AssignToGroupId '00000000-0000-0000-0000-000000000001' -WhatIf
    Shows what would change without changing anything.
.EXAMPLE
    PS> ./Remediate/Scripts/Intune/INTUNE-ENCRYPTION-001.ps1 -AssignToGroupId '00000000-0000-0000-0000-000000000001'
    Applies the change after a confirmation prompt and verifies it.
.OUTPUTS
    PSCustomObject per step: CheckId, Target, Status, Desired, Before, After, Message.
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
[OutputType([PSCustomObject])]
param(
    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$ProfileName = 'M365-Assess - BitLocker',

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

# Endpoint security > Disk encryption > "BitLocker" template and its setting templates. These
# ids are the same in every tenant; they were read from
# /beta/deviceManagement/configurationPolicyTemplates('<id>')/settingTemplates.
$templateFamily = 'endpointSecurityDiskEncryption'
$templateId = '46ddfc50-d10f-4867-b852-9434254b3bff_1'
$settingType = '#microsoft.graph.deviceManagementConfigurationSetting'
$choiceInstanceType = '#microsoft.graph.deviceManagementConfigurationChoiceSettingInstance'
$choiceValueType = '#microsoft.graph.deviceManagementConfigurationChoiceSettingValue'
$bitLocker = 'device_vendor_msft_bitlocker'

# Builds one choice setting. $Children maps a child setting's suffix to its option suffix.
$newChoiceSetting = {
    param([string]$Setting, [string]$Option, [string]$InstanceTemplateId, [string]$ValueTemplateId, [System.Collections.IDictionary]$Children = @{})
    $childInstances = @($Children.Keys | ForEach-Object {
            @{
                '@odata.type'       = $choiceInstanceType
                settingDefinitionId = "$($bitLocker)_$($Setting)_$_"
                choiceSettingValue  = @{ '@odata.type' = $choiceValueType; value = "$($bitLocker)_$($Setting)_$($_)_$($Children[$_])"; children = @() }
            }
        })
    @{
        '@odata.type'   = $settingType
        settingInstance = @{
            '@odata.type'                    = $choiceInstanceType
            settingDefinitionId              = "$($bitLocker)_$Setting"
            settingInstanceTemplateReference = @{ settingInstanceTemplateId = $InstanceTemplateId }
            choiceSettingValue               = @{
                '@odata.type'                 = $choiceValueType
                value                         = "$($bitLocker)_$($Setting)_$Option"
                settingValueTemplateReference = @{ settingValueTemplateId = $ValueTemplateId }
                children                      = $childInstances
            }
        }
    }
}

$policySettings = @(
    # Require Device Encryption = Enabled
    & $newChoiceSetting -Setting 'requiredeviceencryption' -Option '1' -InstanceTemplateId '20ec1f6e-0d7a-4b6f-9a4f-9ed33e69ce51' -ValueTemplateId '86da5fa5-67cf-48d1-8215-8787a9900ae6'
    # Encryption method: XTS-AES 256 (operating system, fixed), AES-CBC 256 (removable, readable on older Windows)
    & $newChoiceSetting -Setting 'encryptionmethodbydrivetype' -Option '1' -InstanceTemplateId 'd1625438-8db8-424f-b605-cf001b7a2f97' -ValueTemplateId '7cd99564-6bd0-42c8-be6a-5d92c6c1faaf' -Children ([ordered]@{
            encryptionmethodwithxtsosdropdown_name  = '7'
            encryptionmethodwithxtsfdvdropdown_name = '7'
            encryptionmethodwithxtsrdvdropdown_name = '4'
        })
    # Operating system drive recovery: no data recovery agent, recovery password and key allowed,
    # save passwords and key packages to the directory, and do not enable BitLocker until saved
    & $newChoiceSetting -Setting 'systemdrivesrecoveryoptions' -Option '1' -InstanceTemplateId '5a350519-4bc6-4443-9c4b-6859a054ff83' -ValueTemplateId '2a756c45-f135-442f-9c01-829a9c9b5407' -Children ([ordered]@{
            osallowdra_name                         = '0'
            osrecoverypasswordusagedropdown_name    = '2'
            osrecoverykeyusagedropdown_name         = '2'
            oshiderecoverypage_name                 = '0'
            osactivedirectorybackup_name            = '1'
            osactivedirectorybackupdropdown_name    = '1'
            osrequireactivedirectorybackup_name     = '1'
        })
)
$ownedIds = @($policySettings | ForEach-Object { $_['settingInstance']['settingDefinitionId'] })

$nameFilter = [uri]::EscapeDataString("name eq '$($ProfileName.Replace("'", "''"))'")

$step = @{
    CheckId   = 'INTUNE-ENCRYPTION-001'
    Target    = "Intune policy $ProfileName"
    Desired   = 'Exists, configured, assigned'
    GetState  = {
        @((Invoke-MgGraphRequest -Method GET -Uri "/beta/deviceManagement/configurationPolicies?`$filter=$nameFilter&`$expand=assignments,settings" -OutputType HashTable)['value']) |
            Where-Object { $null -ne $_ -and $_['name'] -eq $ProfileName } | Select-Object -First 1
    }
    TestState = {
        param($State)
        if ($null -eq $State) { return $false }
        # The assessment counts an assigned Endpoint security disk encryption policy.
        $family = if ($State['templateReference']) { [string]$State['templateReference']['templateFamily'] } else { '' }
        if ($family -ne $templateFamily) { return $false }
        if (@($State['assignments'] | Where-Object { $null -ne $_ }).Count -eq 0) { return $false }
        $settingsText = ([string](ConvertTo-Json -InputObject @($State['settings']) -Depth 30 -Compress)).ToLowerInvariant()
        $settingsText.Contains("$($bitLocker)_requiredeviceencryption_1")
    }
    SetState  = {
        param($State)
        $policyBody = @{
            name              = $ProfileName
            description       = 'Created by M365-Assess remediation INTUNE-ENCRYPTION-001'
            platforms         = 'windows10'
            technologies      = 'mdm'
            templateReference = @{ templateId = $templateId }
            settings          = @($policySettings)
        }
        if ($null -eq $State) {
            $policyId = (Invoke-MgGraphRequest -Method POST -Uri '/beta/deviceManagement/configurationPolicies' -Body ($policyBody | ConvertTo-Json -Depth 30) -ContentType 'application/json' -OutputType HashTable)['id']
        }
        else {
            $family = if ($State['templateReference']) { [string]$State['templateReference']['templateFamily'] } else { '' }
            if ($family -ne $templateFamily) {
                throw "An Intune policy named '$ProfileName' exists but is not an Endpoint security disk encryption policy, so the assessment would not count it. Rename it, or run this script with a different -ProfileName."
            }
            # A settings change replaces the policy's whole settings list (PUT), so carry over
            # the settings this script does not set.
            $kept = @($State['settings'] |
                    Where-Object { $null -ne $_ -and $null -ne $_['settingInstance'] -and $ownedIds -notcontains [string]$_['settingInstance']['settingDefinitionId'] } |
                    ForEach-Object { @{ '@odata.type' = $settingType; settingInstance = $_['settingInstance'] } })
            $policyBody['settings'] = @($kept) + @($policySettings)
            if ($State['description']) { $policyBody['description'] = $State['description'] }
            if ($State['roleScopeTagIds']) { $policyBody['roleScopeTagIds'] = @($State['roleScopeTagIds']) }
            $policyId = $State['id']
            Invoke-MgGraphRequest -Method PUT -Uri "/beta/deviceManagement/configurationPolicies('$policyId')" -Body ($policyBody | ConvertTo-Json -Depth 30) -ContentType 'application/json' | Out-Null
        }
        Invoke-MgGraphRequest -Method POST -Uri "/beta/deviceManagement/configurationPolicies('$policyId')/assign" -Body (@{ assignments = @($targets) } | ConvertTo-Json -Depth 10) -ContentType 'application/json' | Out-Null
    }
}
Invoke-RemediationStep -Cmdlet $PSCmdlet @step
