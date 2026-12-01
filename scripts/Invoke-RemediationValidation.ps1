<#
.SYNOPSIS
    Validates remediation bindings against a live tenant and records the result.
.DESCRIPTION
    EPIC-006 SPEC.md section 4.5: a check may run through the gated apply path
    only after it has been validated against a real tenant. This script does
    that for a list of checks, signed in the way the portal's apply worker
    signs in (a job envelope carrying the tenant's operator credential block).

    For each check it connects the services the binding needs, then runs
    Test-RemediationCommand: the remediation runs twice through the gated
    executor. The first run must apply and verify; the second must report
    already-compliant. A check whose tenant state is already compliant proves
    nothing and is reported as such.

    THIS CHANGES THE TENANT. Use a test tenant. Nothing is validated with
    -WhatIf semantics: the point is to prove the real change.

    With -Record, each validated check is marked 'approved' in
    docs/portal-specs/02-controls/remediation-matrix.csv. Without it nothing in
    the repository changes.
.PARAMETER JobFile
    Worker job envelope (JSON) with tenantId and a credential block
    ({ credentialRef, purpose, record }), as the BFF writes for a write job.
.PARAMETER CheckId
    Registry check ids to validate (sub-number suffix optional).
.PARAMETER ParametersFile
    JSON file mapping a registry check id to the inputs its script needs, for
    example { "CA-LEGACYAUTH-001": { "BreakGlassAccountId": ["<object id>"] } }.
.PARAMETER Record
    Mark each validated check 'approved' in the validation matrix.
.PARAMETER Ticket
    Ticket id written to the matrix row with -Record.
.PARAMETER OutFile
    Path for the full validation records (JSON).
.EXAMPLE
    PS> ./scripts/Invoke-RemediationValidation.ps1 -JobFile ./operator-job.json -CheckId 'EXO-MAILTIPS-001','EXO-EXTTAG-001'

    Validates two Exchange Online checks and prints one line per check.
.EXAMPLE
    PS> ./scripts/Invoke-RemediationValidation.ps1 -JobFile ./operator-job.json -CheckId 'CA-LEGACYAUTH-001' -ParametersFile ./inputs.json -Record -Ticket 'T-0976'

    Validates a check that needs a break-glass account id and records it as approved.
#>
[CmdletBinding()]
[OutputType([PSCustomObject])]
param(
    [Parameter(Mandatory)]
    [ValidateNotNullOrEmpty()]
    [string]$JobFile,

    [Parameter(Mandatory)]
    [ValidateNotNullOrEmpty()]
    [string[]]$CheckId,

    [Parameter()]
    [string]$ParametersFile,

    [Parameter()]
    [switch]$Record,

    [Parameter()]
    [string]$Ticket,

    [Parameter()]
    [string]$OutFile
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Path $PSScriptRoot -Parent
$workers = Join-Path -Path $repoRoot -ChildPath 'portal/workers'
Import-Module -Name (Join-Path -Path $workers -ChildPath 'M365Portal.Workers/M365Portal.Workers.psd1') -Force
. (Join-Path -Path $workers -ChildPath 'M365Portal.Workers/Invoke-RemediationApply.ps1')
. (Join-Path -Path $workers -ChildPath 'M365Portal.Workers/Connect-WorkerTenant.ps1')

# `pwsh -File` passes 'A,B,C' as one string, so accept a comma-separated list too.
$CheckId = @($CheckId | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })

$inputs = @{}
if ($ParametersFile) {
    $inputs = Get-Content -LiteralPath $ParametersFile -Raw | ConvertFrom-Json -AsHashtable
}

# Connect once, to the union of what the checks need. A service that will not
# connect fails only the checks that need it.
$connectable = @('Graph', 'ExchangeOnline', 'Purview', 'SharePoint', 'Teams', 'PowerBI')
$bindings = @{}
$services = [System.Collections.Generic.List[string]]::new()
$services.Add('Graph')
foreach ($id in $CheckId) {
    $key = $id -replace '\.\d+$', ''
    $bindings[$key] = Get-RemediationCommand -CheckId $key
    foreach ($service in @($bindings[$key].Services)) {
        if ($connectable -contains $service -and -not $services.Contains($service)) { $services.Add($service) }
    }
}

$caller = @{ Permissions = @('remediation.apply'); TenantScope = @{ All = $true; TenantIds = @() } }
$session = Connect-WorkerTenant -JobFile $JobFile -Service $services.ToArray() -ContinueOnError
$records = [System.Collections.Generic.List[object]]::new()
try {
    # The licence gate needs the tenant's active service plans. When they cannot be
    # read (the identity lacks Organization.Read.All) the gate is not evaluated.
    $tenantPlans = Get-RemediationTenantServicePlan
    if ($null -eq $tenantPlans) {
        Write-Host 'Tenant service plans could not be read; the licence gate is not evaluated.'
    }
    foreach ($id in $CheckId) {
        $key = $id -replace '\.\d+$', ''
        $binding = $bindings[$key]

        $blocked = $null
        foreach ($service in @($binding.Services)) {
            if ($session.Errors.ContainsKey($service)) { $blocked = "service-unavailable: $($session.Errors[$service])" }
            elseif ($connectable -notcontains $service) { $blocked = "service-unavailable: no worker connection for $service" }
        }

        $summary = [ordered]@{
            CheckId    = $key
            Binding    = [string]$binding.Kind
            Services   = @($binding.Services) -join '+'
            Validated  = $false
            SpecStatus = 'not-started'
            Reason     = $blocked
            FirstRun   = $null
            SecondRun  = $null
            Steps      = @()
            Before     = $null
            After      = $null
            Recorded   = $false
        }

        if (-not $blocked) {
            $params = @{
                CheckId           = $key
                TenantId          = $session.TenantId
                CallerContext     = $caller
                AllowlistCheckIds = @($key)
                Actor             = 'remediation-validation'
            }
            if ($inputs.ContainsKey($key)) { $params['ActionParameters'] = $inputs[$key] }
            if ($null -ne $tenantPlans -and @($tenantPlans).Count -gt 0) { $params['TenantServicePlans'] = @($tenantPlans) }
            try {
                $result = Test-RemediationCommand @params
                $summary.Validated = [bool]$result.Validated
                $summary.SpecStatus = [string]$result.SpecStatus
                $summary.Reason = $result.Reason
                if ($null -ne $result.FirstRun) {
                    $summary.FirstRun = "$($result.FirstRun.State)$(if ($result.FirstRun.Reason) { ": $($result.FirstRun.Reason)" })"
                    $summary.Before = $result.FirstRun.Before
                    $summary.After = $result.FirstRun.After
                    if ($null -ne $result.FirstRun.PSObject.Properties['Steps']) { $summary.Steps = @($result.FirstRun.Steps) }
                }
                if ($null -ne $result.SecondRun) {
                    $summary.SecondRun = "$($result.SecondRun.State)$(if ($result.SecondRun.Reason) { ": $($result.SecondRun.Reason)" })"
                }
            }
            catch {
                $summary.Reason = "harness-error: $($_.Exception.Message)"
            }
        }

        if ($Record -and $summary.Validated) {
            $statusParams = @{ CheckId = $key; SpecStatus = 'approved' }
            if ($Ticket) { $statusParams['Ticket'] = $Ticket }
            $null = Set-RemediationValidationStatus @statusParams -WarningAction SilentlyContinue
            $summary.Recorded = $true
        }

        $records.Add([PSCustomObject]$summary)
        $line = '{0,-30} {1,-9} {2,-12} {3}' -f $key, $(if ($summary.Validated) { 'VALIDATED' } else { 'no' }), $summary.SpecStatus, $summary.Reason
        Write-Host $line
    }
}
finally {
    Disconnect-WorkerTenant -Session $session
}

if ($OutFile) {
    $records | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $OutFile -Encoding UTF8
}
$records
