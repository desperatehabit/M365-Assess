<#
.SYNOPSIS
    Remediates DNS-DKIM-001: Ensure that DKIM is enabled for all Exchange Online Domains
.DESCRIPTION
    Turns on DKIM signing for every authoritative accepted domain. Domains without a DKIM
    configuration get one created (disabled) and the two CNAME records to publish are written as
    warnings; re-run after DNS has propagated to enable signing.

    Desired state: DKIM signing enabled for every authoritative domain
    Requires: Exchange Online (Connect-ExchangeOnline).

    Same remediation as EXO-DKIM-001. Enabling fails until selector1/selector2 CNAMEs resolve in
    public DNS; those domains report VerifyFailed with the records to publish.

    Triage bucket: Needs decision (Split (EXO + DNS)).
    Validation status: UNVALIDATED. Not yet hand-tested against a live tenant
    and not registered in Remediate/Get-RemediationCommand.ps1. Run with
    -WhatIf first, then re-run the assessment to confirm the check passes.
.PARAMETER DomainName
    Domains to enable. Defaults to every authoritative accepted domain.
.EXAMPLE
    PS> ./Remediate/Scripts/DNS/DNS-DKIM-001.ps1 -WhatIf
    Shows what would change without changing anything.
.EXAMPLE
    PS> ./Remediate/Scripts/DNS/DNS-DKIM-001.ps1
    Applies the change after a confirmation prompt and verifies it.
.OUTPUTS
    PSCustomObject per step: CheckId, Target, Status, Desired, Before, After, Message.
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
[OutputType([PSCustomObject])]
param(
    [Parameter()]
    [string[]]$DomainName
)

$ErrorActionPreference = 'Stop'
. (Join-Path -Path $PSScriptRoot -ChildPath '../Common/RemediationScriptHelper.ps1')
Assert-RemediationConnection -Service 'ExchangeOnline'

$targets = if (@($DomainName | Where-Object { $_ }).Count -gt 0) { @($DomainName) } else {
    @(Get-AcceptedDomain | Where-Object { $_.DomainType -eq 'Authoritative' -and "$($_.DomainName)" -notlike '*.onmicrosoft.com' } | ForEach-Object { "$($_.DomainName)" })
}

$step = @{
    CheckId   = 'DNS-DKIM-001'
    Target    = "DKIM signing for: $($targets -join ', ')"
    Desired   = 'Enabled'
    GetState  = {
        $allConfigs = @(Get-DkimSigningConfig -ErrorAction SilentlyContinue)
        @(foreach ($domain in $targets) {
            $config = $allConfigs | Where-Object { $null -ne $_ -and "$($_.Domain)" -eq $domain } | Select-Object -First 1
            if ($null -eq $config) {
                $config = @(Get-DkimSigningConfig -Identity $domain -ErrorAction SilentlyContinue) | Where-Object { $null -ne $_ -and $null -ne $_.PSObject.Properties['Enabled'] } | Select-Object -First 1
            }
            $exists = $null -ne $config
            [PSCustomObject]@{
                Domain         = $domain
                Exists         = $exists
                Enabled        = if ($exists) { [bool]$config.Enabled } else { $false }
                Selector1CNAME = if ($exists) { $config.Selector1CNAME } else { $null }
                Selector2CNAME = if ($exists) { $config.Selector2CNAME } else { $null }
            }
        })
    }
    TestState = {
        param($State)
        @($State | Where-Object { $null -ne $_ -and -not $_.Enabled }).Count -eq 0
    }
    SetState  = {
        param($State)
        $pendingDns = [System.Collections.Generic.List[string]]::new()
        foreach ($domain in @($State | Where-Object { $null -ne $_ -and -not $_.Enabled })) {
            if (-not $domain.Exists) {
                $created = New-DkimSigningConfig -DomainName $domain.Domain -Enabled $false -ErrorAction Stop
                $msg = "$($domain.Domain): DKIM config created (disabled); publish selector1._domainkey CNAME $($created.Selector1CNAME) and selector2._domainkey CNAME $($created.Selector2CNAME) in public DNS, then re-run."
                Write-Warning $msg
                $pendingDns.Add($msg)
                continue
            }
            try {
                Set-DkimSigningConfig -Identity $domain.Domain -Enabled $true -ErrorAction Stop
            }
            catch {
                $reason = Get-RemediationErrorText -ErrorRecord $_
                $cnames = if ($domain.Selector1CNAME -or $domain.Selector2CNAME) {
                    "publish selector1._domainkey CNAME $($domain.Selector1CNAME) and selector2._domainkey CNAME $($domain.Selector2CNAME) in public DNS"
                }
                else {
                    'publish the selector1._domainkey and selector2._domainkey CNAME records in public DNS'
                }
                $msg = "$($domain.Domain): $cnames ($reason)"
                Write-Warning $msg
                $pendingDns.Add($msg)
            }
        }
        if ($pendingDns.Count -gt 0) {
            throw "Public DNS CNAME records required before DKIM can be enabled -- $($pendingDns -join ' | ')"
        }
    }
}
Invoke-RemediationStep -Cmdlet $PSCmdlet @step
