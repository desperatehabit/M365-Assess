<#
.SYNOPSIS
    Remediates POWERBI-SHARING-001: Ensure 'Publish to web' is restricted in Power BI
.DESCRIPTION
    Updates the Fabric tenant setting 'PublishToWeb' ('Publish to web') through the Fabric admin API.
    Publish to web is turned off for the tenant.

    Desired state: PublishToWeb disabled, or enabled only for specific security groups
    Requires: Power BI (Connect-PowerBIServiceAccount) as a Fabric administrator.

    A setting that is already enabled only for specific security groups is compliant
    and is left as it is, unless -AllowedSecurityGroupId names a different set.

    With security groups, the setting counts as restricted only while it allows
    existing embed codes only. Existing public embed codes are not revoked by this
    setting. Review and delete them under Fabric admin portal > Embed codes.

    Triage bucket: Scriptable (Tenant setting).
    Validation status: UNVALIDATED. Not yet hand-tested against a live tenant
    and not registered in Remediate/Get-RemediationCommand.ps1. Run with
    -WhatIf first, then re-run the assessment to confirm the check passes.
.PARAMETER SettingName
    Fabric tenant setting name. Defaults to 'PublishToWeb', the name the Fabric admin API returns
    for 'Publish to web' and the name the Power BI collector reads.
.PARAMETER AllowedSecurityGroupId
    Optional Entra security group object IDs. When supplied, the setting is enabled
    only for these groups (the CIS-acceptable "specific security groups" option)
    instead of being turned off for everyone.
.EXAMPLE
    PS> ./Remediate/Scripts/PowerBI/POWERBI-SHARING-001.ps1 -WhatIf
    Shows what would change without changing anything.
.EXAMPLE
    PS> ./Remediate/Scripts/PowerBI/POWERBI-SHARING-001.ps1
    Applies the change after a confirmation prompt and verifies it.
.OUTPUTS
    PSCustomObject per step: CheckId, Target, Status, Desired, Before, After, Message.
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
[OutputType([PSCustomObject])]
param(
    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$SettingName = 'PublishToWeb',

    [Parameter()]
    [string[]]$AllowedSecurityGroupId = @()
)

$ErrorActionPreference = 'Stop'
. (Join-Path -Path $PSScriptRoot -ChildPath '../Common/RemediationScriptHelper.ps1')
Assert-RemediationConnection -Service 'PowerBI'

$step = @{
    CheckId   = 'POWERBI-SHARING-001'
    Target    = "Fabric tenant setting $SettingName"
    Desired   = 'PublishToWeb disabled, or enabled only for specific security groups'
    GetState  = {
        Get-PowerBITenantSettingState -SettingName $SettingName
    }
    TestState = {
        param($State)
        Test-PowerBITenantSettingRestricted -State $State -AllowedSecurityGroupId $AllowedSecurityGroupId -RequiredProperty @{ CreateP2w = 'false' }
    }
    SetState  = {
        param($State)
        if (@($AllowedSecurityGroupId).Count -gt 0) {
            Set-PowerBITenantSettingState -SettingName $SettingName -Enabled $true -EnabledSecurityGroupIds $AllowedSecurityGroupId
        }
        else {
            Set-PowerBITenantSettingState -SettingName $SettingName -Enabled $false
        }
    }
}
Invoke-RemediationStep -Cmdlet $PSCmdlet @step
