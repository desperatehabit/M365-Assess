<#
.SYNOPSIS
    Remediates ENTRA-BREAKGLASS-002: Ensure emergency access account activity is monitored (CIS 2.2.1)
.DESCRIPTION
    Creates or updates an enabled Microsoft Defender XDR custom detection rule via Microsoft Graph
    (/beta/security/rules/detectionRules) that monitors Entra ID sign-ins for every emergency access
    (break-glass) account UPN and raises a High severity alert whenever any of them signs in.

    Desired state: Enabled Defender XDR custom detection rule monitoring all break-glass account sign-ins.
    Requires: Microsoft Graph (Connect-MgGraph); Graph scopes: CustomDetection.ReadWrite.All, CustomDetection.Read.All.

    Requires Microsoft Defender XDR (Microsoft 365 E5 / Defender Suite). The operator app must hold
    CustomDetection.ReadWrite.All (granted via the security write group) and Security Administrator
    or Defender XDR Detection tuning (Manage) RBAC permissions.

    Triage bucket: Scriptable (Defender XDR custom detection).
.PARAMETER BreakGlassUpn
    User principal names of emergency-access (break-glass) accounts to monitor on every sign-in.
    Auto-populated tenant-wide when break-glass accounts are provisioned via CIS 1.1.2 / 1.1.4.
.PARAMETER RuleName
    Display name of the Defender XDR custom detection rule to create or update.
.PARAMETER Period
    How often Defender XDR runs the detection rule (0 = continuous / near-real-time, 1H, 3H, 12H, or 24H).
.EXAMPLE
    PS> ./Remediate/Scripts/Entra/ENTRA-BREAKGLASS-002.ps1 -BreakGlassUpn 'BreakGlass01@contoso.onmicrosoft.com','BreakGlass02@contoso.onmicrosoft.com' -WhatIf
    Shows whether a matching Defender XDR custom detection rule exists or would be created without changing anything.
.EXAMPLE
    PS> ./Remediate/Scripts/Entra/ENTRA-BREAKGLASS-002.ps1 -BreakGlassUpn 'BreakGlass01@contoso.onmicrosoft.com','BreakGlass02@contoso.onmicrosoft.com'
    Creates or updates the Defender XDR custom detection rule and verifies it is enabled.
.OUTPUTS
    PSCustomObject per step: CheckId, Target, Status, Desired, Before, After, Message.
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
[OutputType([PSCustomObject])]
param(
    [Parameter(Mandatory)]
    [ValidateNotNullOrEmpty()]
    [string[]]$BreakGlassUpn,

    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$RuleName = 'M365-Assess - Break-Glass Account Sign-In',

    [Parameter()]
    [ValidateSet('0', '1H', '3H', '12H', '24H')]
    [string]$Period = '1H'
)

$ErrorActionPreference = 'Stop'
. (Join-Path -Path $PSScriptRoot -ChildPath '../Common/RemediationScriptHelper.ps1')
Assert-RemediationConnection -Service 'Graph' -GraphScope 'CustomDetection.ReadWrite.All', 'CustomDetection.Read.All'

$cleanUpns = @($BreakGlassUpn | ForEach-Object { $_.Trim() } | Where-Object { $_ -ne '' } | Select-Object -Unique)
if ($cleanUpns.Count -eq 0) {
    throw 'At least one non-empty BreakGlassUpn is required.'
}

$quotedUpns = ($cleanUpns | ForEach-Object { "'$($_.Replace("'", "''"))'" }) -join ', '
$queryText = "EntraIdSignInEvents`n| where AccountUpn in~ ($quotedUpns)`n| project Timestamp, ReportId, AccountUpn, AccountObjectId, Application, IPAddress, Country, ErrorCode"

$ruleBody = @{
    displayName    = $RuleName
    isEnabled      = $true
    queryCondition = @{
        queryText = $queryText
    }
    schedule       = @{
        period = $Period
    }
    detectionAction = @{
        alertTemplate       = @{
            title              = $RuleName
            description        = 'An emergency access (break-glass) account signed in to Microsoft Entra ID. Verify immediately whether this sign-in is authorized.'
            severity           = 'high'
            category           = 'InitialAccess'
            recommendedActions = 'Confirm with the on-call security team whether emergency access was invoked. If unauthorized, revoke sessions, reset credentials, and investigate.'
            impactedAssets     = @(
                @{
                    '@odata.type' = '#microsoft.graph.security.impactedUserAsset'
                    identifier    = 'accountObjectId'
                }
            )
            mitreTechniques    = @('T1078')
        }
        organizationalScope = $null
        responseActions     = @()
    }
}

$step = @{
    CheckId   = 'ENTRA-BREAKGLASS-002'
    Target    = "Defender XDR custom detection rule '$RuleName'"
    Desired   = "Enabled custom detection monitoring $($cleanUpns.Count) break-glass account(s): $($cleanUpns -join ', ')"
    GetState  = {
        $resp = Invoke-MgGraphRequest -Method GET -Uri '/beta/security/rules/detectionRules' -OutputType HashTable
        $rules = if ($resp -and $resp['value']) { @($resp['value']) } else { @() }

        # Prefer an existing rule with our exact displayName so re-runs update it in place.
        $byName = @($rules | Where-Object { $_ -and [string]$_['displayName'] -eq $RuleName }) | Select-Object -First 1
        if ($null -ne $byName) {
            $q = if ($byName['queryCondition']) { [string]$byName['queryCondition']['queryText'] } else { '' }
            return [PSCustomObject]@{
                Id          = [string]$byName['id']
                DisplayName = [string]$byName['displayName']
                IsEnabled   = ($byName['isEnabled'] -ne $false -and [string]$byName['status'] -ne 'disabled')
                QueryText   = $q
                MatchedAll  = (@($cleanUpns | Where-Object { $q.IndexOf($_, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 }).Count -eq $cleanUpns.Count)
            }
        }

        # Otherwise check whether any already-enabled custom detection covers every break-glass UPN.
        foreach ($r in $rules) {
            if ($null -eq $r) { continue }
            $enabled = ($r['isEnabled'] -ne $false -and [string]$r['status'] -ne 'disabled')
            $q = if ($r['queryCondition']) { [string]$r['queryCondition']['queryText'] } else { '' }
            if ($enabled -and @($cleanUpns | Where-Object { $q.IndexOf($_, [System.StringComparison]::OrdinalIgnoreCase) -ge 0 }).Count -eq $cleanUpns.Count) {
                return [PSCustomObject]@{
                    Id          = [string]$r['id']
                    DisplayName = [string]$r['displayName']
                    IsEnabled   = $true
                    QueryText   = $q
                    MatchedAll  = $true
                }
            }
        }

        return $null
    }
    TestState = {
        param($State)
        $null -ne $State -and $State.IsEnabled -and $State.MatchedAll
    }
    SetState  = {
        param($State)
        if ($null -ne $State -and -not [string]::IsNullOrWhiteSpace($State.Id)) {
            Set-RemediationGraphObject -Uri "/beta/security/rules/detectionRules/$($State.Id)" -Method PATCH -Body $ruleBody
        }
        else {
            Set-RemediationGraphObject -Uri '/beta/security/rules/detectionRules' -Method POST -Body $ruleBody
        }
    }
}
Invoke-RemediationStep -Cmdlet $PSCmdlet @step
