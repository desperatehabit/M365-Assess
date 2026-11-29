<#
.SYNOPSIS
    Remediates POWERBI-SHARING-002: Ensure 'Interact with and share R and Python' visuals is 'Disabled' in Power BI
.DESCRIPTION
    Updates the Fabric tenant setting 'RScriptVisual' ('Interact with and share R and Python visuals') through the Fabric admin API.
    R and Python visuals can no longer be created or shared.

    Desired state: RScriptVisual enabled = False
    Requires: Power BI (Connect-PowerBIServiceAccount) as a Fabric administrator.

    Triage bucket: Scriptable (Tenant setting).
    Validation status: UNVALIDATED. Not yet hand-tested against a live tenant
    and not registered in Remediate/Get-RemediationCommand.ps1. Run with
    -WhatIf first, then re-run the assessment to confirm the check passes.
.PARAMETER SettingName
    Fabric tenant setting name. Defaults to 'RScriptVisual', the name the Fabric admin API returns
    for 'Interact with and share R and Python visuals' and the name the Power BI collector reads.
.EXAMPLE
    PS> ./Remediate/Scripts/PowerBI/POWERBI-SHARING-002.ps1 -WhatIf
    Shows what would change without changing anything.
.EXAMPLE
    PS> ./Remediate/Scripts/PowerBI/POWERBI-SHARING-002.ps1
    Applies the change after a confirmation prompt and verifies it.
.OUTPUTS
    PSCustomObject per step: CheckId, Target, Status, Desired, Before, After, Message.
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
[OutputType([PSCustomObject])]
param(
    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$SettingName = 'RScriptVisual'
)

$ErrorActionPreference = 'Stop'
. (Join-Path -Path $PSScriptRoot -ChildPath '../Common/RemediationScriptHelper.ps1')
Assert-RemediationConnection -Service 'PowerBI'

$step = @{
    CheckId   = 'POWERBI-SHARING-002'
    Target    = "Fabric tenant setting $SettingName"
    Desired   = 'RScriptVisual enabled = False'
    GetState  = {
        Get-PowerBITenantSettingState -SettingName $SettingName
    }
    TestState = {
        param($State)
        $State.enabled -eq $false
    }
    SetState  = {
        param($State)
        Set-PowerBITenantSettingState -SettingName $SettingName -Enabled $false
    }
}
Invoke-RemediationStep -Cmdlet $PSCmdlet @step
