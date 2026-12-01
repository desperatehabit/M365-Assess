<#
.SYNOPSIS
    Worker entrypoint for batch Entra directory ID-to-name resolution.
.DESCRIPTION
    Reads a job JSON from -JobFile (or direct parameters), resolves directory
    object IDs, application IDs, and optionally Conditional Access named location
    IDs live via Graph, and emits the resolved items as JSON on stdout. Read-only.
#>
[CmdletBinding(DefaultParameterSetName = 'ByJobFile')]
param(
    [Parameter(Mandatory, ParameterSetName = 'ByJobFile')]
    [ValidateNotNullOrEmpty()]
    [string]$JobFile,

    [Parameter(Mandatory, ParameterSetName = 'ByTenant')]
    [ValidateNotNullOrEmpty()]
    [string]$TenantId,

    [Parameter()]
    [string[]]$Ids = @(),

    [Parameter()]
    [string[]]$Types = @(),

    [Parameter()]
    [switch]$IncludeNamedLocations
)

$ErrorActionPreference = 'Stop'

. (Join-Path -Path $PSScriptRoot -ChildPath 'M365Portal.Workers/Resolve-DirectoryObjects.ps1')
. (Join-Path -Path $PSScriptRoot -ChildPath 'M365Portal.Workers/Connect-WorkerTenant.ps1')

$tenantSession = $null
if ($JobFile) {
    $tenantSession = Connect-WorkerTenant -JobFile $JobFile -Service Graph
}
try {
    if ($PSCmdlet.ParameterSetName -eq 'ByJobFile') {
        $job = Read-DirectoryResolveJob -Path $JobFile
        $TenantId = $job['TenantId']
        if (-not $PSBoundParameters.ContainsKey('Ids')) { $Ids = $job['Ids'] }
        if (-not $PSBoundParameters.ContainsKey('Types')) { $Types = $job['Types'] }
        if (-not $PSBoundParameters.ContainsKey('IncludeNamedLocations') -and $job['IncludeNamedLocations']) {
            $IncludeNamedLocations = $true
        }
    }

    $invokeParams = @{
        TenantId              = $TenantId
        Ids                   = $Ids
        Types                 = $Types
        IncludeNamedLocations = [bool]$IncludeNamedLocations
    }

    $result = Resolve-DirectoryObject @invokeParams
    $result | ConvertTo-Json -Depth 10 -Compress
}
finally {
    Disconnect-WorkerTenant -Session $tenantSession
}
