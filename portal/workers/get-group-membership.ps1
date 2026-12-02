<#
.SYNOPSIS
    Worker entrypoint for reading one group's owners and members.
.DESCRIPTION
    Reads a job JSON from -JobFile (or direct parameters), lists the group's owners and
    members live from Graph via Get-GroupMembership, and emits them as JSON on stdout.
    The worker is read-only.
.PARAMETER JobFile
    Path to the job envelope JSON written by the supervisor.
.PARAMETER TenantId
    Direct tenant id.
.PARAMETER GroupId
    Object id of the group.
.PARAMETER Top
    Largest number of owners and of members to return.
.EXAMPLE
    PS> .\portal\workers\get-group-membership.ps1 -JobFile .\job.json
    Lists the owners and members of the group named in the job file.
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
    [string]$GroupId = '',

    [Parameter()]
    [ValidateRange(1, 999)]
    [int]$Top = 200
)

$ErrorActionPreference = 'Stop'

. (Join-Path -Path $PSScriptRoot -ChildPath 'M365Portal.Workers/Get-GroupMembership.ps1')
. (Join-Path -Path $PSScriptRoot -ChildPath 'M365Portal.Workers/Connect-WorkerTenant.ps1')

$tenantSession = $null
if ($JobFile) {
    $tenantSession = Connect-WorkerTenant -JobFile $JobFile -Service Graph
}
try {
    if ($PSCmdlet.ParameterSetName -eq 'ByJobFile') {
        $job = Read-GroupMembershipJob -Path $JobFile
        $TenantId = $job['TenantId']
        if (-not $PSBoundParameters.ContainsKey('GroupId')) { $GroupId = $job['GroupId'] }
        if (-not $PSBoundParameters.ContainsKey('Top')) { $Top = $job['Top'] }
    }

    $result = Get-GroupMembership -TenantId $TenantId -GroupId $GroupId -Top $Top
    $result | ConvertTo-Json -Depth 6 -Compress
}
finally {
    Disconnect-WorkerTenant -Session $tenantSession
}
