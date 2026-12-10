<#
.SYNOPSIS
    Worker entrypoint for Phase 6B live Intune baseline drift & per-device readback (EPIC-044).
.DESCRIPTION
    Reads a T-0007 job envelope from -JobFile (or parameters directly), fetches live Intune
    policies from Microsoft Graph using the tenant reader credential, runs Track D
    Compare-IntuneBaselineDrift.ps1, optionally collects per-device policy statuses, and
    emits JSON on stdout.
.PARAMETER JobFile
    Path to the job envelope JSON written by the supervisor.
#>
[CmdletBinding(DefaultParameterSetName = 'ByJobFile')]
param(
    [Parameter(Mandatory, ParameterSetName = 'ByJobFile')]
    [ValidateNotNullOrEmpty()]
    [string]$JobFile,

    [Parameter(Mandatory, ParameterSetName = 'ByParams')]
    [ValidateNotNullOrEmpty()]
    [string]$TenantId,

    [Parameter(Mandatory, ParameterSetName = 'ByParams')]
    [ValidateNotNullOrEmpty()]
    [string]$BaselinePackageJson,

    [Parameter(ParameterSetName = 'ByParams')]
    [ValidateSet('Name', 'BestOverlap')]
    [string]$MatchBy = 'Name',

    [Parameter(ParameterSetName = 'ByParams')]
    [bool]$IncludeDevices = $true
)

$ErrorActionPreference = 'Stop'

. (Join-Path -Path $PSScriptRoot -ChildPath 'M365Portal.Workers/Sync-IntuneBaselineDrift.ps1')
. (Join-Path -Path $PSScriptRoot -ChildPath 'M365Portal.Workers/Connect-WorkerTenant.ps1')

$tenantSession = $null
if ($JobFile) {
    $tenantSession = Connect-WorkerTenant -JobFile $JobFile -Service Graph
}
try {
    $policyMap = @{}
    $checkIdMap = @{}
    if ($PSCmdlet.ParameterSetName -eq 'ByJobFile') {
        $job = Read-SyncIntuneBaselineDriftJob -Path $JobFile
        $TenantId            = $job['TenantId']
        $BaselinePackageJson = $job['BaselinePackageJson']
        $MatchBy             = $job['MatchBy']
        $policyMap           = $job['PolicyMap']
        $checkIdMap          = $job['CheckIdMap']
        $IncludeDevices      = [bool]$job['IncludeDevices']
    }

    $result = Invoke-SyncIntuneBaselineDrift `
        -TenantId $TenantId `
        -BaselinePackageJson $BaselinePackageJson `
        -MatchBy $MatchBy `
        -PolicyMap $policyMap `
        -CheckIdMap $checkIdMap `
        -IncludeDevices $IncludeDevices

    $result | ConvertTo-Json -Depth 30 -Compress
}
finally {
    Disconnect-WorkerTenant -Session $tenantSession
}
