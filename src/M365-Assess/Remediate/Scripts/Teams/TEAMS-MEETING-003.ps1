<#
.SYNOPSIS
    Remediates TEAMS-MEETING-003: Only people in the organization skip the meeting lobby
.DESCRIPTION
    Updates the Global Teams meeting policy.
    Only people in the organization (excluding guests) bypass the lobby. Stricter existing values are kept.

    Desired state: AutoAdmittedUsers = 'EveryoneInCompanyExcludingGuests'
    Requires: Microsoft Teams (Connect-MicrosoftTeams).

    Changes the Global (org-wide default) policy only. Users assigned a custom policy keep
    that policy; review custom policies with Get-CsTeamsMeetingPolicy.

    Triage bucket: Scriptable (Tenant setting).
    Validation status: UNVALIDATED. Not yet hand-tested against a live tenant
    and not registered in Remediate/Get-RemediationCommand.ps1. Run with
    -WhatIf first, then re-run the assessment to confirm the check passes.
.EXAMPLE
    PS> ./Remediate/Scripts/Teams/TEAMS-MEETING-003.ps1 -WhatIf
    Shows what would change without changing anything.
.EXAMPLE
    PS> ./Remediate/Scripts/Teams/TEAMS-MEETING-003.ps1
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
    CheckId   = 'TEAMS-MEETING-003'
    Target    = 'Teams meeting policy Global'
    Desired   = 'AutoAdmittedUsers = ''EveryoneInCompanyExcludingGuests'''
    GetState  = {
        Get-CsTeamsMeetingPolicy -Identity Global
    }
    TestState = {
        param($State)
        @('EveryoneInCompanyExcludingGuests', 'EveryoneInSameAndFederatedCompany', 'OrganizerOnly', 'InvitedUsers') -contains $State.AutoAdmittedUsers
    }
    SetState  = {
        param($State)
        $settings = @{
            AutoAdmittedUsers = 'EveryoneInCompanyExcludingGuests'
        }
        Set-CsTeamsMeetingPolicy -Identity Global @settings
    }
}
Invoke-RemediationStep -Cmdlet $PSCmdlet @step
