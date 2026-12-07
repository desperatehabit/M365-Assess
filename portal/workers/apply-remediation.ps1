# apply-remediation.ps1 — worker entrypoint for EPIC-006 gated apply (T-0108).
#
# Reads a `remediation` job envelope carrying { planId, actionIds, dryRun,
# continueOnFailure, reason, actor }, loads the plan artifact written by
# plan-remediation.ps1, applies the selected actions through
# Invoke-RemediationApply, and writes `remediation-apply.json` plus the standard
# result envelope (`result.json`).
#
# dryRun defaults to true: an apply job that omits the flag does not write.
#
# The worker connects only the services the eligible actions need (each
# binding names its own: Graph, ExchangeOnline, Purview, SharePoint, Teams,
# PowerBI). A service that cannot be connected fails the actions that need it
# and leaves the rest of the batch to run. `payload.parameters` carries
# per-tenant inputs for script bindings, keyed by action id or check id.

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string] $JobFile,

    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string] $OutputFolder,

    [Parameter()]
    [string] $PlanFile = ''
)

$ErrorActionPreference = 'Stop'

Import-Module (Join-Path -Path $PSScriptRoot -ChildPath 'M365Portal.Workers/M365Portal.Workers.psd1') -Force
. (Join-Path -Path $PSScriptRoot -ChildPath 'M365Portal.Workers/Invoke-RemediationApply.ps1')
. (Join-Path -Path $PSScriptRoot -ChildPath 'M365Portal.Workers/Connect-WorkerTenant.ps1')

function Get-ApplyRemediationService {
    <#
    .SYNOPSIS
        Lists the services the job's eligible actions need, before signing in.
    .DESCRIPTION
        Reads the job and plan files without validating them (the main body
        does that and reports errors properly). Graph is always included: it
        carries the credential check and resolves the tenant's domain for the
        other services. Actions the validation gate will skip need nothing.
    .PARAMETER Job
        The job envelope.
    .PARAMETER Plan
        The plan artifact written by plan-remediation.ps1.
    .OUTPUTS
        [PSCustomObject] with Connect (services to sign in to) and Unsupported
        (services no worker connection exists for).
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory)][string]$Job,
        [Parameter(Mandatory)][string]$Plan
    )

    $connect = [System.Collections.Generic.List[string]]::new()
    $connect.Add('Graph')
    $unsupported = [System.Collections.Generic.List[string]]::new()
    $supported = @('Graph', 'ExchangeOnline', 'Purview', 'SharePoint', 'Teams', 'PowerBI')
    try {
        $jobData = Get-Content -LiteralPath $Job -Raw | ConvertFrom-Json -AsHashtable
        $planData = Get-Content -LiteralPath $Plan -Raw | ConvertFrom-Json
        $selected = @($planData.Actions)
        $wanted = @()
        if ($jobData['payload'] -is [System.Collections.IDictionary] -and $jobData['payload'].Contains('actionIds')) {
            $wanted = @($jobData['payload']['actionIds'])
        }
        if ($wanted.Count -gt 0) { $selected = @($selected | Where-Object { $wanted -contains [string]$_.id }) }

        foreach ($planAction in $selected) {
            $planCheckId = [string]$planAction.checkId
            if (-not $planCheckId) { continue }
            if (-not (Test-RemediationApplyEligibility -CheckId $planCheckId).Eligible) { continue }
            foreach ($service in @((Get-RemediationCommand -CheckId $planCheckId).Services)) {
                if ($supported -contains $service) {
                    if (-not $connect.Contains($service)) { $connect.Add($service) }
                }
                elseif (-not $unsupported.Contains($service)) { $unsupported.Add($service) }
            }
        }
    }
    catch {
        Write-Verbose "Could not pre-read the job or plan to choose services; connecting Graph only: $($_.Exception.Message)"
    }
    [PSCustomObject]@{ Connect = $connect.ToArray(); Unsupported = $unsupported.ToArray() }
}

$servicePlanFile = if ($PlanFile) { $PlanFile } else { Join-Path -Path $OutputFolder -ChildPath 'remediation-plan.json' }
$requiredServices = Get-ApplyRemediationService -Job $JobFile -Plan $servicePlanFile

# Sign in to the job's tenant (T-0826). Direct-parameter runs manage their own session.
# -ContinueOnError: a service that will not connect is recorded on the session and fails
# only the actions that need it.
$tenantSession = $null
if ($JobFile) {
    $tenantSession = Connect-WorkerTenant -JobFile $JobFile -Service $requiredServices.Connect -ContinueOnError
}
$serviceErrors = @{}
if ($null -ne $tenantSession -and $null -ne $tenantSession.PSObject.Properties['Errors']) {
    foreach ($failedService in @($tenantSession.Errors.Keys)) { $serviceErrors[$failedService] = [string]$tenantSession.Errors[$failedService] }
}
foreach ($unsupportedService in $requiredServices.Unsupported) {
    $serviceErrors[$unsupportedService] = 'the portal worker has no connection for this service'
}

# The licence gate needs the tenant's active service plans (T-0976). When they cannot be
# read the list stays empty, which the executor treats as unknown and does not block on.
$tenantServicePlans = @()
if ($null -ne $tenantSession) {
    $readPlans = Get-RemediationTenantServicePlan
    if ($null -ne $readPlans) { $tenantServicePlans = @($readPlans) }
}
try {
    function Get-ApplyRemediationJob {
        param([Parameter(Mandatory = $true)][string] $Path)

        $raw = Get-Content -LiteralPath $Path -Raw
        $job = $raw | ConvertFrom-Json -AsHashtable

        if ($job['schemaVersion'] -ne 'v1') {
            throw "apply-remediation.invalid_envelope: unsupported schemaVersion '$($job['schemaVersion'])'"
        }
        if ($job['jobType'] -ne 'remediation') {
            throw "apply-remediation.invalid_envelope: expected jobType 'remediation', got '$($job['jobType'])'"
        }
        foreach ($required in @('jobId', 'tenantId', 'runId', 'requestId', 'correlationId')) {
            if ([string]::IsNullOrWhiteSpace([string]$job[$required])) {
                throw "apply-remediation.invalid_envelope: missing '$required'"
            }
        }
        return $job
    }

    function Get-JobPayloadValue {
        param(
            [Parameter(Mandatory = $true)] $Job,
            [Parameter(Mandatory = $true)][string] $Name,
            $Default = $null
        )
        $payload = $Job['payload']
        if ($payload -is [System.Collections.IDictionary] -and $payload.Contains($Name)) {
            return $payload[$Name]
        }
        return $Default
    }

    $startedAt = [DateTime]::UtcNow.ToString('o')
    $job = Get-ApplyRemediationJob -Path $JobFile

    $tenantId = [string]$job['tenantId']
    $planId = [string](Get-JobPayloadValue -Job $job -Name 'planId' -Default '')
    $dryRun = [bool](Get-JobPayloadValue -Job $job -Name 'dryRun' -Default $true)
    $continueOnFailure = [bool](Get-JobPayloadValue -Job $job -Name 'continueOnFailure' -Default $false)
    $actor = [string](Get-JobPayloadValue -Job $job -Name 'actor' -Default '')
    $actionIds = @(Get-JobPayloadValue -Job $job -Name 'actionIds' -Default @())
    $actionParameters = Get-JobPayloadValue -Job $job -Name 'parameters' -Default @{}
    if ($actionParameters -isnot [System.Collections.IDictionary]) { $actionParameters = @{} }

    # The checks that may be applied to this tenant (T-0987). $null means the job carried
    # no list (an older portal) and the gate falls back to the host's allowlist file; a
    # list, even an empty one, is the whole answer.
    $tenantAllowlist = $null
    if ($job['payload'] -is [System.Collections.IDictionary] -and $job['payload'].Contains('allowlist')) {
        $tenantAllowlist = [string[]]@($job['payload']['allowlist'] | Where-Object { $_ } | ForEach-Object { [string]$_ })
    }

    # The portal sends the caller's apply right and tenant scope; without it the gate
    # rejects every action (rbac-denied). Same shape the plan worker rebuilds.
    $callerContext = $null
    $caller = Get-JobPayloadValue -Job $job -Name 'caller' -Default $null
    if ($caller -is [System.Collections.IDictionary]) {
        $scope = $caller['tenantScope']
        $callerContext = @{
            Permissions = if ([bool]$caller['canApply']) { @('remediation.apply') } else { @() }
            TenantScope = @{
                All       = ($scope -is [System.Collections.IDictionary]) -and [bool]$scope['all']
                TenantIds = if ($scope -is [System.Collections.IDictionary]) { @($scope['tenantIds'] | Where-Object { $_ } | ForEach-Object { [string]$_ }) } else { @() }
            }
        }
    }

    $resolvedPlanFile = if ($PlanFile) {
        $PlanFile
    }
    else {
        Join-Path -Path $OutputFolder -ChildPath 'remediation-plan.json'
    }

    try {
        $plan = Get-Content -LiteralPath $resolvedPlanFile -Raw | ConvertFrom-Json
        if (-not $planId) { $planId = [string]$plan.Plan.id }

        $actions = @($plan.Actions)
        if ($actionIds.Count -gt 0) {
            $actions = @($actions | Where-Object { $actionIds -contains [string]$_.id })
        }

        $applyParams = @{
            Actions            = $actions
            PlanId             = $planId
            TenantId           = $tenantId
            DryRun             = $dryRun
            ContinueOnFailure  = $continueOnFailure
            Actor              = $actor
            CorrelationId      = [string]$job['correlationId']
            CallerContext      = $callerContext
            TenantServicePlans = $tenantServicePlans
            ActionParameters   = $actionParameters
            ServiceErrors      = $serviceErrors
        }
        if ($null -ne $tenantAllowlist) { $applyParams['AllowlistCheckIds'] = $tenantAllowlist }
        $applyResult = Invoke-RemediationApply @applyParams

        New-Item -Path $OutputFolder -ItemType Directory -Force | Out-Null
        $applyResult | ConvertTo-Json -Depth 12 | Set-Content -LiteralPath (Join-Path -Path $OutputFolder -ChildPath 'remediation-apply.json') -Encoding UTF8

        $finishedAt = [DateTime]::UtcNow.ToString('o')
        $status = if ($applyResult.Summary.failed -gt 0) { 'failed' } else { 'succeeded' }
        $exitCode = if ($status -eq 'succeeded') { 0 } else { 1 }
        $applyErrorMessage = ''
        if ($status -eq 'failed') {
            $actionCheckById = @{}
            foreach ($planAction in @($actions)) {
                $planActionId = if ($planAction -is [System.Collections.IDictionary] -and $planAction.Contains('id')) {
                    [string]$planAction['id']
                }
                elseif ($planAction.PSObject.Properties['id']) {
                    [string]$planAction.id
                }
                else { '' }
                $planCheckId = if ($planAction -is [System.Collections.IDictionary] -and $planAction.Contains('checkId')) {
                    [string]$planAction['checkId']
                }
                elseif ($planAction.PSObject.Properties['checkId']) {
                    [string]$planAction.checkId
                }
                else { '' }
                if ($planActionId -and $planCheckId) {
                    $actionCheckById[$planActionId] = $planCheckId
                }
            }
            $failedParts = @(
                $applyResult.Results |
                    Where-Object { $_.state -eq 'failed' } |
                    ForEach-Object {
                        $rawCheckId = if ($_ -is [System.Collections.IDictionary] -and $_.Contains('checkId')) {
                            [string]$_['checkId']
                        }
                        elseif ($_.PSObject.Properties['checkId']) {
                            [string]$_.checkId
                        }
                        else { '' }
                        if (-not $rawCheckId) {
                            $resActionId = if ($_ -is [System.Collections.IDictionary] -and $_.Contains('actionId')) {
                                [string]$_['actionId']
                            }
                            elseif ($_.PSObject.Properties['actionId']) {
                                [string]$_.actionId
                            }
                            else { '' }
                            if ($resActionId -and $actionCheckById.ContainsKey($resActionId)) {
                                $rawCheckId = $actionCheckById[$resActionId]
                            }
                        }
                        $baseId = $rawCheckId -replace '\.\d+$', ''
                        $errText = if ($_ -is [System.Collections.IDictionary] -and $_.Contains('error')) {
                            [string]$_['error']
                        }
                        elseif ($_.PSObject.Properties['error']) {
                            [string]$_.error
                        }
                        else { '' }
                        if ($baseId -and $errText) { "${baseId}: $errText" }
                        elseif ($errText) { $errText }
                        elseif ($baseId) { "${baseId}: failed" }
                    } |
                    Where-Object { $_ }
            )
            $applyErrorMessage = if ($failedParts.Count -gt 0) { $failedParts -join ' | ' } else { 'one or more remediation actions failed' }
        }
        $null = Write-WorkerResult `
            -OutputFolder $OutputFolder `
            -JobId ([string]$job['jobId']) `
            -JobType 'remediation' `
            -TenantId $tenantId `
            -RunId ([string]$job['runId']) `
            -RequestId ([string]$job['requestId']) `
            -CorrelationId ([string]$job['correlationId']) `
            -Status $status `
            -ExitCode $exitCode `
            -ArtifactRefs @('remediation-apply.json') `
            -StartedAt $startedAt `
            -FinishedAt $finishedAt `
            -ErrorCode $(if ($status -eq 'failed') { 'remediation.apply_failed' } else { '' }) `
            -ErrorMessage $applyErrorMessage
    }
    catch {
        $finishedAt = [DateTime]::UtcNow.ToString('o')
        $null = Write-WorkerResult `
            -OutputFolder $OutputFolder `
            -JobId ([string]$job['jobId']) `
            -JobType 'remediation' `
            -TenantId $tenantId `
            -RunId ([string]$job['runId']) `
            -RequestId ([string]$job['requestId']) `
            -CorrelationId ([string]$job['correlationId']) `
            -Status 'failed' `
            -ExitCode 1 `
            -StartedAt $startedAt `
            -FinishedAt $finishedAt `
            -ErrorCode 'remediation.apply_failed' `
            -ErrorMessage $_.Exception.Message
        throw
    }
}
finally {
    Disconnect-WorkerTenant -Session $tenantSession
}
