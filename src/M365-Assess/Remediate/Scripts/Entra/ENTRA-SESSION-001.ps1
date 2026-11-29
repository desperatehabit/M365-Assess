<#
.SYNOPSIS
    Remediates ENTRA-SESSION-001: Ensure the option to remain signed in is hidden
.DESCRIPTION
    Hides the "Stay signed in?" prompt on the Microsoft sign-in page (company branding).

    Desired state: loginPageTextVisibilitySettings.hideKeepMeSignedIn = true
    Requires: Microsoft Graph (Connect-MgGraph); Graph scopes: OrganizationalBranding.ReadWrite.All, Organization.Read.All.

    Applies to the default company branding. A tenant that has never set company branding has
    nothing to change: create it once in the Entra admin center (Company branding > Customize),
    then run this again. The step says so instead of failing with a bare 404.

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
            $branding = Invoke-MgGraphRequest -Method GET -Uri "/v1.0/organization/$orgId/branding" -Headers @{ 'Accept-Language' = '0' } -OutputType HashTable
        }
        catch {
            if ($_.Exception.Message -notmatch 'NotFound|Not Found|404') { throw }
        }
        $branding['orgId'] = $orgId
        $branding
    }
    TestState = {
        param($State)
        $visibility = $State['loginPageTextVisibilitySettings']
        $null -ne $visibility -and $visibility['hideKeepMeSignedIn'] -eq $true
    }
    SetState  = {
        param($State)
        if (-not $State.ContainsKey('id')) {
            throw 'This tenant has no company branding yet. Create it once in the Entra admin center (Company branding > Customize), then run this again.'
        }
        Invoke-MgGraphRequest -Method PATCH -Uri "/v1.0/organization/$($State['orgId'])/branding" -Headers @{ 'Accept-Language' = '0' } -ContentType 'application/json' -Body (@{ loginPageTextVisibilitySettings = @{ hideKeepMeSignedIn = $true } } | ConvertTo-Json -Depth 5) | Out-Null
    }
}
Invoke-RemediationStep -Cmdlet $PSCmdlet @step
