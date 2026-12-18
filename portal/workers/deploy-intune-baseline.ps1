<#
.SYNOPSIS
    Worker entrypoint for Phase 6B live Intune baseline conflict preview, ring deploy, advance, and rollback (EPIC-044).
.DESCRIPTION
    Reads a T-0007 job envelope from -JobFile (or parameters directly), executes the requested
    action (preview | deploy | advance | rollback) against Microsoft Graph, and emits JSON on stdout.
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
    [ValidateSet('preview', 'deploy', 'advance', 'rollback')]
    [string]$Action,

    [Parameter(ParameterSetName = 'ByParams')]
    [string]$BaselinePackageJson = '{}',

    [Parameter(ParameterSetName = 'ByParams')]
    [ValidateSet('pilot', 'broad', 'all')]
    [string]$Stage = 'pilot',

    [Parameter(ParameterSetName = 'ByParams')]
    [string]$PilotGroupId = '',

    [Parameter(ParameterSetName = 'ByParams')]
    [string]$BroadGroupId = '',

    [Parameter(ParameterSetName = 'ByParams')]
    [string[]]$OverwritePolicyKeys = @(),

    [Parameter(ParameterSetName = 'ByParams')]
    [switch]$DeletePolicies
)

$ErrorActionPreference = 'Stop'

. (Join-Path -Path $PSScriptRoot -ChildPath 'M365Portal.Workers/Deploy-IntuneBaseline.ps1')
. (Join-Path -Path $PSScriptRoot -ChildPath 'M365Portal.Workers/Connect-WorkerTenant.ps1')

$tenantSession = $null
if ($JobFile) {
    $tenantSession = Connect-WorkerTenant -JobFile $JobFile -Service Graph
}
try {
    $policyKeys = @()
    $deployedPolicies = @()
    $actor = 'system'

    if ($PSCmdlet.ParameterSetName -eq 'ByJobFile') {
        $job = Read-DeployIntuneBaselineJob -Path $JobFile
        $TenantId            = $job['TenantId']
        $Action              = $job['Action']
        $BaselinePackageJson = $job['BaselinePackageJson']
        $Stage               = $job['Stage']
        $PilotGroupId        = $job['PilotGroupId']
        $BroadGroupId        = $job['BroadGroupId']
        $policyKeys          = @($job['PolicyKeys'])
        $deployedPolicies    = @($job['DeployedPolicies'])
        $OverwritePolicyKeys = @($job['OverwritePolicyKeys'])
        $DeletePolicies      = [bool]$job['DeletePolicies']
        $actor               = $job['Actor']
    }

    $result = Invoke-DeployIntuneBaseline `
        -TenantId $TenantId `
        -Action $Action `
        -BaselinePackageJson $BaselinePackageJson `
        -Stage $Stage `
        -PilotGroupId $PilotGroupId `
        -BroadGroupId $BroadGroupId `
        -PolicyKeys $policyKeys `
        -DeployedPolicies $deployedPolicies `
        -OverwritePolicyKeys @($OverwritePolicyKeys | Where-Object { $_ }) `
        -DeletePolicies ([bool]$DeletePolicies) `
        -Actor $actor

    $result | ConvertTo-Json -Depth 30 -Compress
}
finally {
    Disconnect-WorkerTenant -Session $tenantSession
}
