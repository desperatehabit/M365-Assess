<#
.SYNOPSIS
    Remediates ENTRA-SESSION-001: Ensure the option to remain signed in is hidden
.DESCRIPTION
    Hides the "Stay signed in?" prompt on the Microsoft sign-in page (company branding).

    Desired state: isKeepMeSignedInDisabled = true on default company branding (/beta)
    Requires: Microsoft Graph (Connect-MgGraph); Graph scopes: OrganizationalBranding.ReadWrite.All, Organization.Read.All.

    Applies to the default company branding. If the tenant has no company branding yet, the script
    initializes a minimal default branding localization first so the setting can be enabled.

    Triage bucket: Scriptable (Tenant setting).
    Validation status: UNVALIDATED. Not yet hand-tested against a live tenant
    and not registered in Remediate/Get-RemediationCommand.ps1. Run with
    -WhatIf first, then re-run the assessment to confirm the check passes.
.EXAMPLE
    PS> ./Remediate/Scripts/Entra/ENTRA-SESSION-001.ps1 -WhatIf
    Shows what would change without changing anything.
.EXAMPLE
    PS> ./Remediate/Scripts/Entra/ENTRA-SESSION-001.ps1
    Applies the change after a confirmation prompt and verifies it.
.OUTPUTS
    PSCustomObject per step: CheckId, Target, Status, Desired, Before, After, Message.
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
[OutputType([PSCustomObject])]
param()

$ErrorActionPreference = 'Stop'
. (Join-Path -Path $PSScriptRoot -ChildPath '../Common/RemediationScriptHelper.ps1')
Assert-RemediationConnection -Service 'Graph' -GraphScope 'OrganizationalBranding.ReadWrite.All', 'Organization.Read.All'

$step = @{
    CheckId   = 'ENTRA-SESSION-001'
    Target    = 'Default company branding'
    Desired   = 'KMSI hidden'
    GetState  = {
        $orgId = @((Invoke-MgGraphRequest -Method GET -Uri '/v1.0/organization?$select=id' -OutputType HashTable)['value'])[0]['id']
        # A tenant that has never set company branding answers 404: there is nothing to read yet.
        $branding = @{}
        try {
            $branding = Invoke-MgGraphRequest -Method GET -Uri "/beta/organization/$orgId/branding" -Headers @{ 'Accept-Language' = '0' } -OutputType HashTable
        }
        catch {
            if ($_.Exception.Message -notmatch 'NotFound|Not Found|404') { throw }
        }
        $branding['orgId'] = $orgId
        $branding
    }
    TestState = {
        param($State)
        $null -ne $State -and $State['isKeepMeSignedInDisabled'] -eq $true
    }
    SetState  = {
        param($State)
        $orgId = $State['orgId']
        if (-not $State.ContainsKey('id')) {
            # Creating a minimal localization automatically initializes the default branding (id = 0).
            Invoke-MgGraphRequest -Method POST -Uri "/v1.0/organization/$orgId/branding/localizations" -ContentType 'application/json' -Body (@{ id = 'en-US'; backgroundColor = '#004578' } | ConvertTo-Json) | Out-Null
            # Wait briefly for default branding object to replicate before patching it.
            for ($attempt = 0; $attempt -lt 5; $attempt++) {
                Start-Sleep -Seconds 2
                try {
                    $null = Invoke-MgGraphRequest -Method GET -Uri "/beta/organization/$orgId/branding" -Headers @{ 'Accept-Language' = '0' } -OutputType HashTable
                    break
                }
                catch {
                    if ($_.Exception.Message -notmatch 'NotFound|Not Found|404') { throw }
                }
            }
        }
        Invoke-MgGraphRequest -Method PATCH -Uri "/beta/organization/$orgId/branding" -Headers @{ 'Accept-Language' = '0' } -ContentType 'application/json' -Body (@{ isKeepMeSignedInDisabled = $true } | ConvertTo-Json) | Out-Null
    }
}
Invoke-RemediationStep -Cmdlet $PSCmdlet @step
