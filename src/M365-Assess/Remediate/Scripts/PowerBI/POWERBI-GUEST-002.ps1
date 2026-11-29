<#
.SYNOPSIS
    Remediates POWERBI-GUEST-002: Ensure external user invitations are restricted in Power BI
.DESCRIPTION
    Updates the Fabric tenant setting 'ExternalSharingV2' ('Users can invite guest users to collaborate through item sharing and permissions') through the Fabric admin API.
    Users can no longer invite guest users through item sharing and permissions.

    Desired state: ExternalSharingV2 disabled, or enabled only for specific security groups
    Requires: Power BI (Connect-PowerBIServiceAccount) as a Fabric administrator.

    A setting that is already enabled only for specific security groups is compliant
    and is left as it is, unless -AllowedSecurityGroupId names a different set.

    Triage bucket: Scriptable (Tenant setting).
    Validation status: UNVALIDATED. Not yet hand-tested against a live tenant
    and not registered in Remediate/Get-RemediationCommand.ps1. Run with
    -WhatIf first, then re-run the assessment to confirm the check passes.
.PARAMETER SettingName
    Fabric tenant setting name. Defaults to 'ExternalSharingV2', the name the Fabric admin API returns
    for 'Users can invite guest users to collaborate through item sharing and permissions' and the name the Power BI collector reads.
.PARAMETER AllowedSecurityGroupId
    Optional Entra security group object IDs. When supplied, the setting is enabled
    only for these groups (the CIS-acceptable "specific security groups" option)
    instead of being turned off for everyone.
.EXAMPLE
    PS> ./Remediate/Scripts/PowerBI/POWERBI-GUEST-002.ps1 -WhatIf
    Shows what would change without changing anything.
.EXAMPLE
    PS> ./Remediate/Scripts/PowerBI/POWERBI-GUEST-002.ps1
    Applies the change after a confirmation prompt and verifies it.
.OUTPUTS
    PSCustomObject per step: CheckId, Target, Status, Desired, Before, After, Message.
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
[OutputType([PSCustomObject])]
param(
    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$SettingName = 'ExternalSharingV2',

    [Parameter()]
    [string[]]$AllowedSecurityGroupId = @()
)

$ErrorActionPreference = 'Stop'
. (Join-Path -Path $PSScriptRoot -ChildPath '../Common/RemediationScriptHelper.ps1')
Assert-RemediationConnection -Service 'PowerBI'

$step = @{
    CheckId   = 'POWERBI-GUEST-002'
    Target    = "Fabric tenant setting $SettingName"
    Desired   = 'ExternalSharingV2 disabled, or enabled only for specific security groups'
    GetState  = {
        Get-PowerBITenantSettingState -SettingName $SettingName
    }
    TestState = {
        param($State)
        Test-PowerBITenantSettingRestricted -State $State -AllowedSecurityGroupId $AllowedSecurityGroupId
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
