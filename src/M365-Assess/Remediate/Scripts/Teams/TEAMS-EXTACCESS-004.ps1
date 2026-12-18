<#
.SYNOPSIS
    Remediates TEAMS-EXTACCESS-004: Teams chat with consumer Skype accounts is switched off
.DESCRIPTION
    Updates the tenant federation configuration.
    Users can no longer communicate with accounts in trial Teams tenants (tenants with no purchased seats).

    Desired state: ExternalAccessWithTrialTenants = 'Blocked'
    Requires: Microsoft Teams (Connect-MicrosoftTeams).

    Triage bucket: Scriptable (Tenant setting).
    Validation status: UNVALIDATED. Not yet hand-tested against a live tenant
    and not registered in Remediate/Get-RemediationCommand.ps1. Run with
    -WhatIf first, then re-run the assessment to confirm the check passes.
.EXAMPLE
    PS> ./Remediate/Scripts/Teams/TEAMS-EXTACCESS-004.ps1 -WhatIf
    Shows what would change without changing anything.
.EXAMPLE
    PS> ./Remediate/Scripts/Teams/TEAMS-EXTACCESS-004.ps1
    Applies the change after a confirmation prompt and verifies it.
.OUTPUTS
    PSCustomObject per step: CheckId, Target, Status, Desired, Before, After, Message.
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
[OutputType([PSCustomObject])]
param()

$ErrorActionPreference = 'Stop'
. (Join-Path -Path $PSScriptRoot -ChildPath '../Common/RemediationScriptHelper.ps1')
Assert-RemediationConnection -Service 'Teams'

$step = @{
    CheckId   = 'TEAMS-EXTACCESS-004'
    Target    = 'Teams tenant federation configuration'
    Desired   = 'ExternalAccessWithTrialTenants = ''Blocked'''
    GetState  = {
        Get-CsTenantFederationConfiguration -Identity Global
    }
    TestState = {
        param($State)
        Test-RemediationProperty -State $State -Expected @{
            ExternalAccessWithTrialTenants = 'Blocked'
        }
    }
    SetState  = {
        param($State)
        $settings = @{
            ExternalAccessWithTrialTenants = 'Blocked'
        }
        Set-CsTenantFederationConfiguration -Identity Global @settings
    }
}
Invoke-RemediationStep -Cmdlet $PSCmdlet @step
