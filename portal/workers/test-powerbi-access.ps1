<#
.SYNOPSIS
    Worker entrypoint for the Power BI / Fabric access check (T-0978).
.DESCRIPTION
    Reads a job envelope from -JobFile (tenantId, the reader credential block, and an
    optional operatorCredential block) and runs Test-PowerBiAccess, which signs in to
    Power BI as each app and reads the Fabric tenant settings. Read-only: nothing in
    the tenant changes. Emits the result as JSON on stdout.
.PARAMETER JobFile
    Path to the job envelope JSON written by the BFF.
.EXAMPLE
    PS> ./test-powerbi-access.ps1 -JobFile ./job.json
    Prints the access check result for the job's tenant.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateNotNullOrEmpty()]
    [string]$JobFile
)

$ErrorActionPreference = 'Stop'

. (Join-Path -Path $PSScriptRoot -ChildPath 'M365Portal.Workers/Test-PowerBiAccess.ps1')
. (Join-Path -Path $PSScriptRoot -ChildPath 'M365Portal.Workers/Connect-WorkerTenant.ps1')

# Sign in to Graph as the job's reader app (T-0826). The check uses that session to read
# the operator app's group membership; the Power BI sign-ins happen inside the check, one
# per app.
$tenantSession = Connect-WorkerTenant -JobFile $JobFile -Service Graph
try {
    $block = Read-WorkerCredentialBlock -JobFile $JobFile
    $job = Get-Content -LiteralPath $JobFile -Raw | ConvertFrom-Json

    $checkParams = @{
        TenantId               = $block.TenantId
        ReaderCredentialRef    = $block.CredentialRef
        ReaderCredentialRecord = $block.Record
    }
    $operator = if ($job.PSObject.Properties['operatorCredential']) { $job.operatorCredential } else { $null }
    if ($operator -and $operator.credentialRef -and $operator.record) {
        $checkParams['OperatorCredentialRef'] = [string]$operator.credentialRef
        $checkParams['OperatorCredentialRecord'] = $operator.record
    }

    Test-PowerBiAccess @checkParams | ConvertTo-Json -Depth 8 -Compress
}
finally {
    Disconnect-WorkerTenant -Session $tenantSession
}
