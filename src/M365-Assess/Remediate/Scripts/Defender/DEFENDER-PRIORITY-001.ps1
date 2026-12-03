<#
.SYNOPSIS
    Remediates DEFENDER-PRIORITY-001: Ensure Priority account protection is enabled and configured
.DESCRIPTION
    Applies the Standard preset security policy (EOP and, where licensed, Defender for Office 365)
    to all recipients in the domains you choose, as the org-wide protection baseline.

    Desired state: Standard preset applied to the chosen recipients
    Requires: Exchange Online (Connect-ExchangeOnline).

    The preset policies (and their rules) are created automatically with Microsoft's Standard
    recommended settings if they do not exist yet. Recipients already assigned are replaced by
    the ones you pass.

    Triage bucket: Needs decision (Needs org-specific values).
    Validation status: UNVALIDATED. Not yet hand-tested against a live tenant
    and not registered in Remediate/Get-RemediationCommand.ps1. Run with
    -WhatIf first, then re-run the assessment to confirm the check passes.
.PARAMETER RecipientDomain
    Domains the preset covers. Defaults to every accepted domain.
.EXAMPLE
    PS> ./Remediate/Scripts/Defender/DEFENDER-PRIORITY-001.ps1 -WhatIf
    Shows what would change without changing anything.
.EXAMPLE
    PS> ./Remediate/Scripts/Defender/DEFENDER-PRIORITY-001.ps1
    Applies the change after a confirmation prompt and verifies it.
.OUTPUTS
    PSCustomObject per step: CheckId, Target, Status, Desired, Before, After, Message.
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
[OutputType([PSCustomObject])]
param(
    [Parameter()]
    [string[]]$RecipientDomain
)

$ErrorActionPreference = 'Stop'
. (Join-Path -Path $PSScriptRoot -ChildPath '../Common/RemediationScriptHelper.ps1')
Assert-RemediationConnection -Service 'ExchangeOnline'

$domains = if (@($RecipientDomain | Where-Object { $_ }).Count -gt 0) { @($RecipientDomain) } else { @(Get-AcceptedDomain | ForEach-Object { "$($_.DomainName)" }) }
$scope = @{ RecipientDomainIs = $domains }

$step1 = @{
    CheckId   = 'DEFENDER-PRIORITY-001'
    Target    = "EOP standard preset rule"
    Desired   = 'Enabled for chosen recipients'
    GetState  = {
        Get-EOPProtectionPolicyRule -Identity 'Standard Preset Security Policy' -ErrorAction SilentlyContinue
    }
    TestState = {
        param($State)
        $null -ne $State -and $State.State -eq 'Enabled' -and (Test-RemediationProperty -State $State -Expected $scope)
    }
    SetState  = {
        param($State)
        if ($null -eq $State) {
            $cf = Get-HostedContentFilterPolicy -Identity 'Standard Preset Security Policy' -ErrorAction SilentlyContinue
            if ($null -eq $cf) { $cf = New-HostedContentFilterPolicy -Name 'Standard Preset Security Policy' -RecommendedPolicyType Standard }
            $mf = Get-MalwareFilterPolicy -Identity 'Standard Preset Security Policy' -ErrorAction SilentlyContinue
            if ($null -eq $mf) { $mf = New-MalwareFilterPolicy -Name 'Standard Preset Security Policy' -RecommendedPolicyType Standard }
            $ap = Get-AntiPhishPolicy -Identity 'Standard Preset Security Policy' -ErrorAction SilentlyContinue
            if ($null -eq $ap) { $ap = New-AntiPhishPolicy -Name 'Standard Preset Security Policy' -RecommendedPolicyType Standard }
            $null = New-EOPProtectionPolicyRule -Name 'Standard Preset Security Policy' -HostedContentFilterPolicy $cf.Name -MalwareFilterPolicy $mf.Name -AntiPhishPolicy $ap.Name -Enabled $true @scope
            return
        }
        Set-EOPProtectionPolicyRule -Identity 'Standard Preset Security Policy' @scope
        if ($State.State -ne 'Enabled') { Enable-EOPProtectionPolicyRule -Identity 'Standard Preset Security Policy' -Confirm:$false }
    }
}
Invoke-RemediationStep -Cmdlet $PSCmdlet @step1

$step2 = @{
    CheckId   = 'DEFENDER-PRIORITY-001'
    Target    = "Defender for Office 365 standard preset rule"
    Desired   = 'Enabled for chosen recipients (if licensed)'
    GetState  = {
        Get-ATPProtectionPolicyRule -Identity 'Standard Preset Security Policy' -ErrorAction SilentlyContinue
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
            $sa = Get-SafeAttachmentPolicy -Identity 'Standard Preset Security Policy' -ErrorAction SilentlyContinue
            if ($null -eq $sa) { $sa = New-SafeAttachmentPolicy -Name 'Standard Preset Security Policy' -RecommendedPolicyType Standard }
            $sl = Get-SafeLinksPolicy -Identity 'Standard Preset Security Policy' -ErrorAction SilentlyContinue
            if ($null -eq $sl) { $sl = New-SafeLinksPolicy -Name 'Standard Preset Security Policy' -RecommendedPolicyType Standard }
            $null = New-ATPProtectionPolicyRule -Name 'Standard Preset Security Policy' -SafeAttachmentPolicy $sa.Name -SafeLinksPolicy $sl.Name -Enabled $true @scope
            return
        }
        Set-ATPProtectionPolicyRule -Identity 'Standard Preset Security Policy' @scope
        if ($State.State -ne 'Enabled') { Enable-ATPProtectionPolicyRule -Identity 'Standard Preset Security Policy' -Confirm:$false }
    }
}
Invoke-RemediationStep -Cmdlet $PSCmdlet @step2
