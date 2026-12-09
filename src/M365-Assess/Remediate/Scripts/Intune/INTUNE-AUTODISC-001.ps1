<#
.SYNOPSIS
    Remediates INTUNE-AUTODISC-001: Ensure automated device discovery and enrollment is configured
.DESCRIPTION
    Turns on Windows automatic MDM enrollment into Intune for all users, or the groups you name
    (Entra ID > Mobility (MDM and WIP) > Microsoft Intune > MDM user scope).

    Desired state: Intune MDM user scope = All or Selected
    Requires: Microsoft Graph (Connect-MgGraph); Graph scopes: Policy.ReadWrite.MobilityManagement.

    Uses the Graph beta mobileDeviceManagementPolicies endpoint (Intune app ID
    0000000a-0000-0000-c000-000000000000). A scope that is already All is left alone, because
    it already covers the groups you name.

    Delegated sign-in only. Microsoft Graph does not serve this policy to an app-only
    (certificate or secret) connection, so the script reports Failed there without calling
    Graph. Sign in as a Cloud Device Administrator or Intune Administrator. The assessment
    check reads this policy under the same condition: with an app-only connection it sees
    only Autopilot profiles and can stay at Warning after the change.

    Triage bucket: Scriptable (Tenant setting (beta API)).
    Validation status: UNVALIDATED. Not yet hand-tested against a live tenant
    and not registered in Remediate/Get-RemediationCommand.ps1. Run with
    -WhatIf first, then re-run the assessment to confirm the check passes.
.PARAMETER GroupId
    Groups to scope enrollment to. Omit for All users.
.EXAMPLE
    PS> ./Remediate/Scripts/Intune/INTUNE-AUTODISC-001.ps1 -WhatIf
    Shows what would change without changing anything.
.EXAMPLE
    PS> ./Remediate/Scripts/Intune/INTUNE-AUTODISC-001.ps1
    Applies the change after a confirmation prompt and verifies it.
.OUTPUTS
    PSCustomObject per step: CheckId, Target, Status, Desired, Before, After, Message.
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
[OutputType([PSCustomObject])]
param(
    [Parameter()]
    [string[]]$GroupId
)

$ErrorActionPreference = 'Stop'
. (Join-Path -Path $PSScriptRoot -ChildPath '../Common/RemediationScriptHelper.ps1')
Assert-RemediationConnection -Service 'Graph' -GraphScope 'Policy.ReadWrite.MobilityManagement'

$intuneMdm = '/beta/policies/mobileDeviceManagementPolicies/0000000a-0000-0000-c000-000000000000'
$groupIds = @($GroupId | Where-Object { $_ })
$wanted = if ($groupIds.Count -gt 0) { 'selected' } else { 'all' }
# Graph answers 401 to every call on this policy from an app-only connection.
$appOnly = "$((Get-MgContext).AuthType)" -eq 'AppOnly'

$step = @{
    CheckId   = 'INTUNE-AUTODISC-001'
    Target    = 'Intune MDM user scope'
    Desired   = "$wanted"
    GetState  = {
        if ($appOnly) {
            throw 'Microsoft Graph serves the MDM user scope to delegated sign-ins only, and this session is app-only. Run Connect-MgGraph -Scopes Policy.ReadWrite.MobilityManagement as a Cloud Device Administrator or Intune Administrator, then run the script again.'
        }
        $policy = Get-RemediationGraphObject -Uri $intuneMdm
        $included = @()
        if ($groupIds.Count -gt 0) {
            $included = @((Get-RemediationGraphObject -Uri "$intuneMdm/includedGroups")['value'] |
                    Where-Object { $null -ne $_ } | ForEach-Object { [string]$_['id'] })
        }
        @{ id = $policy['id']; displayName = $policy['displayName']; appliesTo = $policy['appliesTo']; includedGroupIds = $included }
    }
    TestState = {
        param($State)
        if ($null -eq $State) { return $false }
        # A scope of All already enrolls the users in the named groups.
        if ($State['appliesTo'] -eq 'all') { return $true }
        $wanted -eq 'selected' -and $State['appliesTo'] -eq 'selected' -and
        @($groupIds | Where-Object { $State['includedGroupIds'] -notcontains $_ }).Count -eq 0
    }
    SetState  = {
        param($State)
        if ($State['appliesTo'] -ne $wanted) {
            Set-RemediationGraphObject -Uri $intuneMdm -Body @{ appliesTo = $wanted }
        }
        # Adding a group that is already included is refused, so add only the missing ones.
        foreach ($g in @($groupIds | Where-Object { $State['includedGroupIds'] -notcontains $_ })) {
            Set-RemediationGraphObject -Uri "$intuneMdm/includedGroups/`$ref" -Method POST -Body @{ '@odata.id' = "https://graph.microsoft.com/beta/groups/$g" }
        }
    }
}
Invoke-RemediationStep -Cmdlet $PSCmdlet @step
