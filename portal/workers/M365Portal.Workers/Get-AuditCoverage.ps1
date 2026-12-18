# Get-AuditCoverage.ps1 — EPIC-032 audit search coverage worker (SPEC §3.3, §4.2, §5, §6, §11.3; T-0624).
#
# Computes a tenant's audit search coverage live: whether unified audit log
# ingestion is enabled (Get-AdminAuditLogConfig on the tenant's Purview session),
# the last audit-search instant from portal search history, and the gaps that
# follow. A tenant with ingestion disabled carries a COMPLIANCE-AUDIT-001 gap
# that references the run-results finding (when the caller supplies one) and
# links to the EPIC-006 audit-enablement remediation. Read-only: only Get-
# cmdlets are issued against the tenant and nothing is written.

$script:AuditCoverageCheckId = 'COMPLIANCE-AUDIT-001'

function Read-AuditCoverageJob {
    <#
    .SYNOPSIS
        Reads the coverage job envelope's tenant and portal-side inputs.
    .DESCRIPTION
        The envelope carries the mandatory tenantId plus the portal-computed
        lastSearchAt (newest saved-search run instant) and an optional run-
        results finding reference for the coverage gap.
    .PARAMETER Path
        Path to the job envelope JSON.
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Path
    )

    if (-not (Test-Path -LiteralPath $Path)) {
        throw "job envelope not found at '$Path'"
    }

    $json = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
    if (-not $json.tenantId) {
        throw "job envelope '$Path' is missing mandatory 'tenantId'"
    }

    $lastSearchAt = ''
    if ($null -ne $json.lastSearchAt) {
        $value = $json.lastSearchAt
        # ConvertFrom-Json turns ISO date strings into DateTime; round-trip them.
        if ($value -is [datetime]) {
            $lastSearchAt = $value.ToUniversalTime().ToString('o')
        }
        else {
            $lastSearchAt = "$value".Trim()
        }
    }

    return @{
        TenantId     = [string]$json.tenantId
        LastSearchAt = $lastSearchAt
        Finding     = if ($json.finding) { $json.finding } else { $null }
    }
}

function Get-AuditCoverage {
    <#
    .SYNOPSIS
        Computes the tenant's audit search coverage live.
    .DESCRIPTION
        Reads Get-AdminAuditLogConfig on the connected Purview session to decide
        whether unified audit log ingestion is enabled, carries the portal's
        last-search instant through, and compiles the gaps: a tenant with
        ingestion disabled yields one COMPLIANCE-AUDIT-001 gap referencing the
        run-results finding (when supplied) and linking to the EPIC-006
        audit-enablement remediation. Only Get- cmdlets are issued.
    .PARAMETER TenantId
        Tenant the coverage belongs to. Carried through to the result envelope.
    .PARAMETER LastSearchAt
        Newest saved-search run instant from portal search history; empty when none.
    .PARAMETER Finding
        Optional run-results finding reference (id, runId, checkId) the gap links to.
    .EXAMPLE
        PS> Get-AuditCoverage -TenantId 'tenant-a' -LastSearchAt '2026-09-20T10:00:00Z'
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$TenantId,

        [Parameter()]
        [string]$LastSearchAt = '',

        [Parameter()]
        [object]$Finding = $null
    )

    $auditEnabled = $false
    try {
        $auditConfig = Get-AdminAuditLogConfig -ErrorAction Stop
        if ($auditConfig -and $null -ne $auditConfig.UnifiedAuditLogIngestionEnabled) {
            $flag = $auditConfig.UnifiedAuditLogIngestionEnabled
            if ($flag -is [bool]) {
                $auditEnabled = $flag
            }
            else {
                $auditEnabled = ([string]$flag).Trim().Equals('True', [System.StringComparison]::OrdinalIgnoreCase)
            }
        }
    }
    catch {
        throw "Could not read unified audit log configuration for tenant '$TenantId': $_"
    }

    $gaps = @()
    if (-not $auditEnabled) {
        $gap = [ordered]@{
            checkId     = $script:AuditCoverageCheckId
            title       = 'Microsoft 365 audit log search is disabled'
            description = 'Unified audit log ingestion is disabled for this tenant, so audit events are not recorded and audit-log searches return nothing.'
            remediation = 'Enable unified audit log ingestion (EPIC-006): run Set-AdminAuditLogConfig -UnifiedAuditLogIngestionEnabled $true in Exchange Online PowerShell, or in Microsoft Purview (https://purview.microsoft.com) > Solutions > Audit select "Start recording user and admin activity" (banner only appears when disabled).'
            findingId   = $null
            runId       = $null
        }
        if ($Finding) {
            $gap['findingId'] = [string]$Finding.id
            $gap['runId'] = [string]$Finding.runId
        }
        $gaps += [pscustomobject]$gap
    }

    return [pscustomobject]@{
        tenantId     = $TenantId
        auditEnabled = $auditEnabled
        lastSearchAt = if ($LastSearchAt.Trim().Length -gt 0) { $LastSearchAt } else { $null }
        gaps         = @($gaps)
    }
}

function Connect-WorkerPurview {
    <#
    .SYNOPSIS
        Signs a feature worker in to its tenant for Exchange Online (audit log configuration).
    .DESCRIPTION
        Delegates to Connect-WorkerTenant -Service ExchangeOnline (T-0964). That connects
        Microsoft Graph first and passes the tenant's initial (*.onmicrosoft.*) domain as
        -Organization: the stored domain from the job's credential block when the BFF sent
        one, otherwise the one Connect-Service resolves through that Graph session.

        This used to connect ExchangeOnline on its own with the tenant GUID, so the initial
        domain could only be resolved when the host already held a Graph session from an
        earlier job, and its Disconnect-MgGraph in a pooled host dropped the session the
        pool still counted as connected. Connect-WorkerTenant tracks both in the pool.
    .PARAMETER JobFile
        Path to the job envelope JSON (tenantId plus credential { credentialRef, record }).
    .PARAMETER CredentialStore
        Secret lookup for client-secret and PFX credentials (T-0827). Certificate-thumbprint
        credentials need none.
    .PARAMETER ConnectScript
        Path to Connect-Service.ps1; defaults to the module's copy. Tests pass a stub.
    .EXAMPLE
        $session = Connect-WorkerPurview -JobFile $JobFile
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$JobFile,

        [scriptblock]$CredentialStore,

        [string]$ConnectScript = ''
    )

    $connectParams = @{ JobFile = $JobFile; Service = @('ExchangeOnline') }
    if ($CredentialStore) { $connectParams['CredentialStore'] = $CredentialStore }
    if ($ConnectScript) { $connectParams['ConnectScript'] = $ConnectScript }
    return Connect-WorkerTenant @connectParams
}

function Disconnect-WorkerPurview {
    <#
    .SYNOPSIS
        Closes the session Connect-WorkerPurview opened. Safe to call with $null.
    .DESCRIPTION
        Delegates to Disconnect-WorkerTenant, which leaves a pooled host's sessions in
        place for the next job and closes them in a one-shot worker.
    .PARAMETER Session
        The session Connect-WorkerPurview returned, or $null when no connection was made.
    #>
    [CmdletBinding()]
    param(
        [AllowNull()]
        [object]$Session
    )

    Disconnect-WorkerTenant -Session $Session
}
