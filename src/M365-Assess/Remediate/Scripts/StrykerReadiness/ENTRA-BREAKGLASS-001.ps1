<#
.SYNOPSIS
    Remediates ENTRA-BREAKGLASS-001: Ensure two emergency access (break-glass) accounts exist
.DESCRIPTION
    Creates standardized cloud-only emergency access (break-glass) accounts on the tenant's
    initial .onmicrosoft.com domain until the tenant has at least two enabled break-glass
    Global Administrators.

    Desired state: At least -AccountCount (default 2) enabled cloud-only break-glass accounts
    holding permanent Global Administrator with DisablePasswordExpiration.
    Requires: Microsoft Graph (Connect-MgGraph); Graph scopes: User.ReadWrite.All,
    RoleManagement.ReadWrite.Directory, Organization.Read.All.

    Each new account is initialized with a cryptographically random 32-character throwaway
    password that is never logged or stored. After running this fix, reset each account's
    password in the Entra admin center, store credentials offline/in your vault, register
    FIDO2 security keys or dedicated MFA, and exclude the accounts from Conditional Access
    policies.

    Triage bucket: Scriptable (Account provisioning).
.PARAMETER AccountCount
    Minimum number of enabled break-glass Global Administrator accounts to ensure exist.
    Defaults to 2 (Microsoft and CIS recommendation).
.PARAMETER AccountPrefix
    UPN prefix for newly created break-glass accounts (e.g. BreakGlass ->
    BreakGlass01@<tenant>.onmicrosoft.com). Must include a standard break-glass keyword
    (BreakGlass or EmergencyAccess) so automated checks detect the accounts.
.PARAMETER DisplayNamePrefix
    Display name prefix for newly created break-glass accounts (e.g. 'Break Glass Admin' ->
    'Break Glass Admin 01').
.EXAMPLE
    PS> ./Remediate/Scripts/StrykerReadiness/ENTRA-BREAKGLASS-001.ps1 -WhatIf
    Shows existing break-glass accounts and how many would be created without changing anything.
.EXAMPLE
    PS> ./Remediate/Scripts/StrykerReadiness/ENTRA-BREAKGLASS-001.ps1
    Creates any missing break-glass Global Administrator accounts and verifies they exist.
.OUTPUTS
    PSCustomObject per step: CheckId, Target, Status, Desired, Before, After, Message.
#>
[CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
[OutputType([PSCustomObject])]
param(
    [Parameter()]
    [ValidateRange(2, 5)]
    [int]$AccountCount = 2,

    [Parameter()]
    [ValidatePattern('^[A-Za-z][A-Za-z0-9._-]{2,32}$')]
    [string]$AccountPrefix = 'BreakGlass',

    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$DisplayNamePrefix = 'Break Glass Admin'
)

$ErrorActionPreference = 'Stop'
. (Join-Path -Path $PSScriptRoot -ChildPath '../Common/RemediationScriptHelper.ps1')
Assert-RemediationConnection -Service 'Graph' -GraphScope 'User.ReadWrite.All', 'RoleManagement.ReadWrite.Directory', 'Organization.Read.All'

$globalAdminRoleId = '62e90394-69f5-4237-9190-012177145e10'
$breakGlassPattern = 'break.?glass|emergency.?access|breakglass|bg.?admin'

function New-BreakGlassInitialPassword {
    $upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
    $lower = 'abcdefghijkmnopqrstuvwxyz'
    $digits = '23456789'
    $symbols = '!@#$%^&*()-_=+'
    $all = $upper + $lower + $digits + $symbols
    $chars = [System.Collections.Generic.List[char]]::new()
    # Guarantee every character class so Entra complexity rules always pass.
    foreach ($pool in @($upper, $lower, $digits, $symbols)) {
        $chars.Add($pool[[System.Security.Cryptography.RandomNumberGenerator]::GetInt32($pool.Length)])
    }
    for ($i = $chars.Count; $i -lt 32; $i++) {
        $chars.Add($all[[System.Security.Cryptography.RandomNumberGenerator]::GetInt32($all.Length)])
    }
    # Fisher-Yates shuffle with CSPRNG.
    for ($i = $chars.Count - 1; $i -gt 0; $i--) {
        $j = [System.Security.Cryptography.RandomNumberGenerator]::GetInt32($i + 1)
        $tmp = $chars[$i]
        $chars[$i] = $chars[$j]
        $chars[$j] = $tmp
    }
    return (-join $chars)
}

$step = @{
    CheckId   = 'ENTRA-BREAKGLASS-001'
    Target    = "Emergency access (break-glass) Global Administrator accounts"
    Desired   = "At least $AccountCount enabled cloud-only break-glass Global Admin accounts (reset passwords in Entra admin center afterwards)"
    GetState  = {
        $org = @((Invoke-MgGraphRequest -Method GET -Uri '/v1.0/organization?$select=verifiedDomains' -OutputType HashTable)['value'])[0]
        $initialEntry = @($org['verifiedDomains'] | Where-Object { $_['isInitial'] -eq $true }) | Select-Object -First 1
        if (-not $initialEntry) {
            $initialEntry = @($org['verifiedDomains'] | Where-Object { "$($_['name'])" -like '*.onmicrosoft.com' }) | Select-Object -First 1
        }
        $initialDomain = if ($initialEntry) { [string]$initialEntry['name'] } else { '' }

        $assignments = @((Invoke-MgGraphRequest -Method GET -Uri "/v1.0/roleManagement/directory/roleAssignments?`$filter=roleDefinitionId eq '$globalAdminRoleId'&`$expand=principal" -OutputType HashTable)['value'])
        $matched = @(foreach ($a in $assignments) {
            if ($null -eq $a -or $null -eq $a['principal']) { continue }
            $p = $a['principal']
            if ($p['@odata.type'] -ne '#microsoft.graph.user') { continue }
            if ($p['accountEnabled'] -eq $false) { continue }
            $dn = [string]$p['displayName']
            $upn = [string]$p['userPrincipalName']
            if ($dn -match $breakGlassPattern -or $upn -match $breakGlassPattern) {
                [PSCustomObject]@{
                    Id                = [string]$p['id']
                    DisplayName       = $dn
                    UserPrincipalName = $upn
                }
            }
        })
        [PSCustomObject]@{
            Count         = $matched.Count
            InitialDomain = [string]$initialDomain
            Accounts      = $matched
        }
    }
    TestState = {
        param($State)
        $null -ne $State -and [int]$State.Count -ge $AccountCount
    }
    SetState  = {
        param($State)
        $initialDomain = [string]$State.InitialDomain
        if ([string]::IsNullOrWhiteSpace($initialDomain)) {
            throw 'Could not resolve the tenant initial .onmicrosoft.com domain.'
        }

        $existingCount = [int]$State.Count
        $needed = $AccountCount - $existingCount
        if ($needed -le 0) { return }

        $existingGaIds = @($State.Accounts | ForEach-Object { $_.Id })
        $created = 0
        for ($index = 1; $index -le 20 -and $created -lt $needed; $index++) {
            $suffix = $index.ToString('00')
            $mailNickname = "$AccountPrefix$suffix"
            $upn = "$mailNickname@$initialDomain"
            $displayName = "$DisplayNamePrefix $suffix"

            # Direct UPN lookup is strongly consistent (avoids duplicate creation on retries).
            $existingUser = $null
            try {
                $existingUser = Invoke-MgGraphRequest -Method GET -Uri "/v1.0/users/$([uri]::EscapeDataString($upn))?`$select=id,accountEnabled,userPrincipalName" -OutputType HashTable -ErrorAction Stop
            }
            catch {
                if ($_.Exception.Message -notmatch 'NotFound|Not Found|404|Request_ResourceNotFound') { throw }
            }

            $userId = $null
            if ($null -ne $existingUser) {
                if ($existingGaIds -contains [string]$existingUser['id']) { continue }
                if ($existingUser['accountEnabled'] -eq $false) { continue }
                $userId = [string]$existingUser['id']
            }
            else {
                $userBody = @{
                    accountEnabled    = $true
                    displayName       = $displayName
                    mailNickname      = $mailNickname
                    userPrincipalName = $upn
                    passwordPolicies  = 'DisablePasswordExpiration'
                    passwordProfile   = @{
                        forceChangePasswordNextSignIn = $false
                        password                      = (New-BreakGlassInitialPassword)
                    }
                }
                $newUser = Invoke-MgGraphRequest -Method POST -Uri '/v1.0/users' -ContentType 'application/json' -Body ($userBody | ConvertTo-Json -Depth 5) -OutputType HashTable
                $userId = [string]$newUser['id']
            }

            if ($userId) {
                $roleBody = @{
                    principalId      = $userId
                    roleDefinitionId = $globalAdminRoleId
                    directoryScopeId = '/'
                } | ConvertTo-Json -Depth 5
                # Newly created users can take a few seconds to replicate to roleManagement.
                $assigned = $false
                for ($attempt = 1; $attempt -le 6; $attempt++) {
                    try {
                        Invoke-MgGraphRequest -Method POST -Uri '/v1.0/roleManagement/directory/roleAssignments' -ContentType 'application/json' -Body $roleBody | Out-Null
                        $assigned = $true
                        break
                    }
                    catch {
                        if ($_.Exception.Message -match 'already exists|Conflict') {
                            $assigned = $true
                            break
                        }
                        if ($attempt -lt 6 -and $_.Exception.Message -match 'NotFound|Not Found|404|Request_ResourceNotFound') {
                            Start-Sleep -Seconds 3
                            continue
                        }
                        throw
                    }
                }
                if ($assigned) { $created++ }
            }
        }

        if ($created -lt $needed) {
            throw "Created only $created of $needed required break-glass account(s)."
        }
    }
}
Invoke-RemediationStep -Cmdlet $PSCmdlet @step
