<#
.SYNOPSIS
    Worker entrypoint for EPIC-030 Purview writes (T-0999).
.DESCRIPTION
    Reads the `remediation` apply job the BFF queued for a Purview change (DLP policy,
    sensitivity label, label publishing policy, sensitive information type, retention
    policy or compliance-template deploy), signs in to Security & Compliance PowerShell
    with the job's operator credential and the tenant's initial domain, and runs the
    matching IPPS cmdlets through Invoke-PurviewPolicyWrite.

    Writes `purview-write.json` (the steps and whether they were applied) and the
    standard result envelope (`result.json`) to -OutputFolder. The job succeeds only when
    every cmdlet ran, or when a dry run was planned; the BFF records the change as
    applied, dry run or failed from these files. Any failure, including sign-in, fails
    the job.
.PARAMETER JobFile
    Path to the job envelope JSON the BFF wrote for this change.
.PARAMETER OutputFolder
    Folder that receives purview-write.json and result.json.
.EXAMPLE
    PS> pwsh -NoProfile -NonInteractive -File portal/workers/set-purview-policy.ps1 -JobFile './remediation/tenant-a/job-1/job.json' -OutputFolder './remediation/tenant-a/job-1'
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateNotNullOrEmpty()]
    [string]$JobFile,

    [Parameter(Mandatory)]
    [ValidateNotNullOrEmpty()]
    [string]$OutputFolder
)

$ErrorActionPreference = 'Stop'

Import-Module (Join-Path -Path $PSScriptRoot -ChildPath 'M365Portal.Workers/M365Portal.Workers.psd1') -Force
. (Join-Path -Path $PSScriptRoot -ChildPath 'M365Portal.Workers/Set-PurviewPolicy.ps1')
. (Join-Path -Path $PSScriptRoot -ChildPath 'M365Portal.Workers/Connect-WorkerTenant.ps1')

$startedAt = [DateTime]::UtcNow.ToString('o')
$null = New-Item -Path $OutputFolder -ItemType Directory -Force

# The envelope ids are read on their own first, so a malformed change request still
# produces a failed result envelope the BFF can attach to the job.
$envelope = Get-Content -LiteralPath $JobFile -Raw -Encoding UTF8 | ConvertFrom-Json -AsHashtable
$ids = @{
    JobId         = [string]$envelope['jobId']
    TenantId      = [string]$envelope['tenantId']
    RunId         = [string]$envelope['runId']
    RequestId     = [string]$envelope['requestId']
    CorrelationId = [string]$envelope['correlationId']
}
$payload = if ($envelope['payload'] -is [System.Collections.IDictionary]) { $envelope['payload'] } else { @{} }
$outputFile = Join-Path -Path $OutputFolder -ChildPath 'purview-write.json'

$tenantSession = $null
try {
    $job = Read-PurviewWriteJob -Path $JobFile
    # A dry run still signs in: it proves the credential and reads what the steps need.
    $tenantSession = Connect-WorkerTenant -JobFile $JobFile -Service Purview
    $outcome = Invoke-PurviewPolicyWrite -Request $job.Request
    $outcome | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $outputFile -Encoding UTF8

    $null = Write-WorkerResult -OutputFolder $OutputFolder -JobId $ids.JobId -JobType 'remediation' -TenantId $ids.TenantId -RunId $ids.RunId -RequestId $ids.RequestId -CorrelationId $ids.CorrelationId -Status 'succeeded' -ExitCode 0 -ArtifactRefs @('purview-write.json') -StartedAt $startedAt -FinishedAt ([DateTime]::UtcNow.ToString('o'))
}
catch {
    $message = $_.Exception.Message
    [ordered]@{
        area    = [string]$payload['area']
        action  = [string]$payload['action']
        dryRun  = $payload['dryRun'] -eq $true
        applied = $false
        error   = $message
    } | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $outputFile -Encoding UTF8

    $null = Write-WorkerResult -OutputFolder $OutputFolder -JobId $ids.JobId -JobType 'remediation' -TenantId $ids.TenantId -RunId $ids.RunId -RequestId $ids.RequestId -CorrelationId $ids.CorrelationId -Status 'failed' -ExitCode 1 -ArtifactRefs @('purview-write.json') -StartedAt $startedAt -FinishedAt ([DateTime]::UtcNow.ToString('o')) -ErrorCode 'purview.write_failed' -ErrorMessage $message
    throw
}
finally {
    Disconnect-WorkerTenant -Session $tenantSession
}
