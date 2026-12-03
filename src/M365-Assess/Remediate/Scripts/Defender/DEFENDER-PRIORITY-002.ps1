<#
.SYNOPSIS
    Remediates DEFENDER-PRIORITY-002: Ensure Priority accounts have 'Strict protection' presets applied
.DESCRIPTION
    Applies the Strict preset security policy to your priority accounts (executives, finance,
    IT admins) so they get the most aggressive filtering.

    Desired state: Strict preset applied to the chosen recipients
    Requires: Exchange Online (Connect-ExchangeOnline).

    The preset policies (and their rules) are created automatically with Microsoft's Strict
    recommended settings if they do not exist yet. Recipients already assigned are replaced by
    the ones you pass.

    Triage bucket: Needs decision (Needs org-specific values).
    Validation status: UNVALIDATED. Not yet hand-tested against a live tenant
    and not registered in Remediate/Get-RemediationCommand.ps1. Run with
    -WhatIf first, then re-run the assessment to confirm the check passes.
.PARAMETER PriorityUser
    Priority users (email addresses).
.PARAMETER PriorityGroup
    Groups whose members are priority accounts (for example a "Priority Accounts" group).
.EXAMPLE
    PS> ./Remediate/Scripts/Defender/DEFENDER-PRIORITY-002.ps1 -PriorityGroup 'Priority Accounts' -WhatIf
    Shows what would change without changing anything.
.EXAMPLE
    PS> ./Remediate/Scripts/Defender/DEFENDER-PRIORITY-002.ps1 -PriorityGroup 'Priority Accounts'
    Applies the change after a confirmation prompt and verifies it.
.OUTPUTS
    PSCustomObject per step: CheckId, Target, Status, Desired, Before, After, Message.
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
[OutputType([PSCustomObject])]
param(
    [Parameter()]
    [string[]]$PriorityUser,

    [Parameter(Mandatory)]
    [ValidateNotNullOrEmpty()]
    [string[]]$PriorityGroup
)

$ErrorActionPreference = 'Stop'
. (Join-Path -Path $PSScriptRoot -ChildPath '../Common/RemediationScriptHelper.ps1')
Assert-RemediationConnection -Service 'ExchangeOnline'

$scope = @{}
if (@($PriorityUser | Where-Object { $_ }).Count -gt 0) { $scope['SentTo'] = @($PriorityUser) }
if (@($PriorityGroup | Where-Object { $_ }).Count -gt 0) { $scope['SentToMemberOf'] = @($PriorityGroup) }

$step1 = @{
    CheckId   = 'DEFENDER-PRIORITY-002'
    Target    = "EOP strict preset rule"
    Desired   = 'Enabled for chosen recipients'
    GetState  = {
        Get-EOPProtectionPolicyRule -Identity 'Strict Preset Security Policy' -ErrorAction SilentlyContinue
    }
    TestState = {
        param($State)
        $null -ne $State -and $State.State -eq 'Enabled' -and (Test-RemediationProperty -State $State -Expected $scope)
    }
    SetState  = {
        param($State)
        if ($null -eq $State) {
            $cf = Get-HostedContentFilterPolicy -Identity 'Strict Preset Security Policy' -ErrorAction SilentlyContinue
            if ($null -eq $cf) { $cf = New-HostedContentFilterPolicy -Name 'Strict Preset Security Policy' -RecommendedPolicyType Strict }
            $mf = Get-MalwareFilterPolicy -Identity 'Strict Preset Security Policy' -ErrorAction SilentlyContinue
            if ($null -eq $mf) { $mf = New-MalwareFilterPolicy -Name 'Strict Preset Security Policy' -RecommendedPolicyType Strict }
            $ap = Get-AntiPhishPolicy -Identity 'Strict Preset Security Policy' -ErrorAction SilentlyContinue
            if ($null -eq $ap) { $ap = New-AntiPhishPolicy -Name 'Strict Preset Security Policy' -RecommendedPolicyType Strict }
            $null = New-EOPProtectionPolicyRule -Name 'Strict Preset Security Policy' -HostedContentFilterPolicy $cf.Name -MalwareFilterPolicy $mf.Name -AntiPhishPolicy $ap.Name -Enabled $true @scope
            return
        }
        Set-EOPProtectionPolicyRule -Identity 'Strict Preset Security Policy' @scope
        if ($State.State -ne 'Enabled') { Enable-EOPProtectionPolicyRule -Identity 'Strict Preset Security Policy' -Confirm:$false }
    }
}
Invoke-RemediationStep -Cmdlet $PSCmdlet @step1

$step2 = @{
    CheckId   = 'DEFENDER-PRIORITY-002'
    Target    = "Defender for Office 365 strict preset rule"
    Desired   = 'Enabled for chosen recipients (if licensed)'
    GetState  = {
        Get-ATPProtectionPolicyRule -Identity 'Strict Preset Security Policy' -ErrorAction SilentlyContinue
    }
    TestState = {
        param($State)
        if ($null -eq $State) {
            $hasAtp = $null -ne (Get-Command -Name New-SafeAttachmentPolicy -ErrorAction SilentlyContinue)
            return -not $hasAtp
        }
        $State.State -eq 'Enabled' -and (Test-RemediationProperty -State $State -Expected $scope)
    }
    SetState  = {
        param($State)
        if ($null -eq $State) {
            $sa = Get-SafeAttachmentPolicy -Identity 'Strict Preset Security Policy' -ErrorAction SilentlyContinue
            if ($null -eq $sa) { $sa = New-SafeAttachmentPolicy -Name 'Strict Preset Security Policy' -RecommendedPolicyType Strict }
            $sl = Get-SafeLinksPolicy -Identity 'Strict Preset Security Policy' -ErrorAction SilentlyContinue
            if ($null -eq $sl) { $sl = New-SafeLinksPolicy -Name 'Strict Preset Security Policy' -RecommendedPolicyType Strict }
            $null = New-ATPProtectionPolicyRule -Name 'Strict Preset Security Policy' -SafeAttachmentPolicy $sa.Name -SafeLinksPolicy $sl.Name -Enabled $true @scope
            return
        }
        Set-ATPProtectionPolicyRule -Identity 'Strict Preset Security Policy' @scope
        if ($State.State -ne 'Enabled') { Enable-ATPProtectionPolicyRule -Identity 'Strict Preset Security Policy' -Confirm:$false }
    }
}
Invoke-RemediationStep -Cmdlet $PSCmdlet @step2
