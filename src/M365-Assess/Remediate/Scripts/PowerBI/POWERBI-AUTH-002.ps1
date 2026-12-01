<#
.SYNOPSIS
    Remediates POWERBI-AUTH-002: Ensure access to APIs by Service Principals is restricted in Power BI
.DESCRIPTION
    Updates the Fabric tenant setting 'ServicePrincipalAccessPermissionAPIs' ('Service principals can call Fabric public APIs') through the Fabric admin API.
    Service principals can no longer call Fabric public APIs unless re-enabled for a group.

    Desired state: ServicePrincipalAccessPermissionAPIs disabled, or enabled only for specific security groups
    Requires: Power BI (Connect-PowerBIServiceAccount) as a Fabric administrator.

    A setting that is already enabled only for specific security groups is compliant
    and is left as it is, unless -AllowedSecurityGroupId names a different set.

    This does not affect the Fabric admin APIs the assessment and remediation use:
    those have their own tenant settings (docs/user/POWER-BI-SETUP.md).

    Triage bucket: Scriptable (Tenant setting).
    Validation status: UNVALIDATED. Not yet hand-tested against a live tenant
    and not registered in Remediate/Get-RemediationCommand.ps1. Run with
    -WhatIf first, then re-run the assessment to confirm the check passes.
.PARAMETER SettingName
    Fabric tenant setting name. Defaults to 'ServicePrincipalAccessPermissionAPIs', the name the Fabric admin API returns
    for 'Service principals can call Fabric public APIs' and the name the Power BI collector reads.
.PARAMETER AllowedSecurityGroupId
    Optional Entra security group object IDs. When supplied, the setting is enabled
    only for these groups (the CIS-acceptable "specific security groups" option)
    instead of being turned off for everyone.
.EXAMPLE
    PS> ./Remediate/Scripts/PowerBI/POWERBI-AUTH-002.ps1 -WhatIf
    Shows what would change without changing anything.
.EXAMPLE
    PS> ./Remediate/Scripts/PowerBI/POWERBI-AUTH-002.ps1
    Applies the change after a confirmation prompt and verifies it.
.OUTPUTS
    PSCustomObject per step: CheckId, Target, Status, Desired, Before, After, Message.
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
[OutputType([PSCustomObject])]
param(
    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$SettingName = 'ServicePrincipalAccessPermissionAPIs',

    [Parameter()]
    [string[]]$AllowedSecurityGroupId = @()
)

$ErrorActionPreference = 'Stop'
. (Join-Path -Path $PSScriptRoot -ChildPath '../Common/RemediationScriptHelper.ps1')
Assert-RemediationConnection -Service 'PowerBI'

$step = @{
    CheckId   = 'POWERBI-AUTH-002'
    Target    = "Fabric tenant setting $SettingName"
    Desired   = 'ServicePrincipalAccessPermissionAPIs disabled, or enabled only for specific security groups'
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
