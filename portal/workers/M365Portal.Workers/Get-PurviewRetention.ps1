# Get-PurviewRetention.ps1 — EPIC-030 Purview retention policy read (SPEC §3.2, §6; T-0584).
#
# Live Purview reads only: policies are read with Get-RetentionCompliancePolicy and
# Get-RetentionComplianceRule on every call and shaped to the §3.2 columns (name,
# state, locations, retention period, disposition). Filtering and cursor paging
# happen over that single read. Only Get- cmdlets are issued; nothing is written
# to the tenant and nothing is persisted to disk. The caller (child entrypoint)
# runs with the Purview session the supervisor connected after materializing the
# tenant credential in-process; this file never touches secrets.

function Read-PurviewRetentionJob {
    <#
    .SYNOPSIS
        Parses a job envelope JSON for Get-PurviewRetention.
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Path
    )

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "Purview retention job file not found: $Path"
    }
    $job = Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json -AsHashtable
    if ($job['schemaVersion'] -ne 'v1') {
        throw "Purview retention job has unsupported schemaVersion: $($job['schemaVersion'])"
    }
    $tenantId = [string]$job['tenantId']
    if ([string]::IsNullOrWhiteSpace($tenantId)) {
        throw 'Purview retention job is missing required field: tenantId'
    }

    $filters = $job['payload']
    if ($filters -is [System.Collections.IDictionary]) {
        $nested = $filters['filters']
        if ($nested -is [System.Collections.IDictionary]) {
            $filters = $nested
        }
    }
    else {
        $filters = @{}
    }

    return @{
        TenantId = $tenantId
        Search   = [string]$filters['search']
        State    = [string]$filters['state']
        Top      = ConvertFrom-PurviewRetentionJobInt -Value $filters['top'] -Default 100
        Cursor   = [string]$filters['cursor']
    }
}

function ConvertFrom-PurviewRetentionJobInt {
    [CmdletBinding()]
    [OutputType([int])]
    param(
        [Parameter()]
        [object]$Value,

        [Parameter()]
        [int]$Default = 0
    )

    if ($null -eq $Value -or ([string]$Value).Trim().Length -eq 0) {
        return $Default
    }
    $parsed = 0
    if ([int]::TryParse([string]$Value, [ref]$parsed)) {
        return $parsed
    }
    return $Default
}

function ConvertTo-PurviewRetentionCursor {
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [int]$Offset
    )

    $bytes = [System.Text.Encoding]::UTF8.GetBytes("$Offset")
    return ([Convert]::ToBase64String($bytes)).Replace('+', '-').Replace('/', '_').TrimEnd('=')
}

function ConvertFrom-PurviewRetentionCursor {
    [CmdletBinding()]
    [OutputType([int])]
    param(
        [Parameter()]
        [string]$Cursor = ''
    )

    if ([string]::IsNullOrWhiteSpace($Cursor)) {
        return 0
    }
    try {
        $text = $Cursor.Trim().Replace('-', '+').Replace('_', '/')
        $pad = (4 - ($text.Length % 4)) % 4
        $text += ('=' * $pad)
        $decoded = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($text))
        $offset = 0
        if ([int]::TryParse($decoded, [ref]$offset) -and $offset -ge 0) {
            return $offset
        }
    }
    catch {
        Write-Verbose 'Ignoring undecodable Purview retention cursor and starting at the first page.'
    }
    return 0
}

function ConvertTo-PurviewRetentionRow {
    <#
    .SYNOPSIS
        Shapes one Get-RetentionCompliancePolicy record (with its rule) into the §3.2 list row.
    .PARAMETER Policy
        The Get-RetentionCompliancePolicy record.
    .PARAMETER Rule
        The matching Get-RetentionComplianceRule record, or $null when the policy has none.
    .EXAMPLE
        ConvertTo-PurviewRetentionRow -Policy $policy -Rule $rule
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param(
        [Parameter(Mandatory)]
        [object]$Policy,

        [object]$Rule
    )

    $id = [string]$Policy.Identity
    if ($id.Trim().Length -eq 0) {
        $id = [string]$Policy.Name
    }

    $state = 'disabled'
    if ($Policy.Enabled -eq $true) {
        $state = 'enabled'
    }

    $locations = [System.Collections.Generic.List[string]]::new()
    if ($Policy.ExchangeLocation -and @($Policy.ExchangeLocation).Count -gt 0) {
        $locations.Add('Exchange')
    }
    if ($Policy.SharePointLocation -and @($Policy.SharePointLocation).Count -gt 0) {
        $locations.Add('SharePoint')
    }
    if ($Policy.OneDriveLocation -and @($Policy.OneDriveLocation).Count -gt 0) {
        $locations.Add('OneDrive')
    }
    if (($Policy.TeamsChannelLocation -and @($Policy.TeamsChannelLocation).Count -gt 0) -or
        ($Policy.TeamsChatLocation -and @($Policy.TeamsChatLocation).Count -gt 0)) {
        $locations.Add('Teams')
    }

    $retentionPeriod = $null
    $disposition = $null
    if ($null -ne $Rule) {
        $retentionPeriod = [string]$Rule.RetentionDuration
        $disposition = [string]$Rule.RetentionAction
    }

    return [pscustomobject]@{
        id              = $id
        name            = [string]$Policy.Name
        state           = $state
        locations       = @($locations | Select-Object -Unique)
        retentionPeriod = $retentionPeriod
        disposition     = $disposition
    }
}

function Test-PurviewRetentionFilter {
    <#
    .SYNOPSIS
        Applies the list filters to one shaped row.
    .PARAMETER Row
        The ConvertTo-PurviewRetentionRow result.
    .PARAMETER Search
        Case-insensitive substring match against the policy name.
    .PARAMETER State
        Keeps enabled, disabled, or all when empty.
    .EXAMPLE
        Test-PurviewRetentionFilter -Row $row -State 'enabled'
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter(Mandatory)]
        [object]$Row,

        [Parameter()]
        [string]$Search = '',

        [Parameter()]
        [string]$State = ''
    )

    if ($Search.Trim().Length -gt 0) {
        $needle = $Search.Trim().ToLowerInvariant()
        if (-not ([string]$Row.name).ToLowerInvariant().Contains($needle)) {
            return $false
        }
    }
    if ($State.Trim().Length -gt 0 -and [string]$Row.state -ne $State.Trim().ToLowerInvariant()) {
        return $false
    }
    return $true
}

function Get-PurviewRetention {
    <#
    .SYNOPSIS
        Lists tenant Purview retention policies live with §3.2 columns.
    .DESCRIPTION
        Reads Get-RetentionCompliancePolicy and Get-RetentionComplianceRule once, shapes
        the §3.2 rows (name, state, locations, retention period, disposition) ordered
        by name, applies the requested filters, and returns one cursor page. Only
        Get- cmdlets are issued; nothing is written to the tenant and nothing is
        persisted.
    .PARAMETER TenantId
        Tenant the policies belong to. Carried through to the result envelope.
    .PARAMETER Search
        Case-insensitive substring match against the policy name.
    .PARAMETER State
        Filter by policy state: enabled, disabled, or empty for all.
    .PARAMETER Top
        Page size.
    .PARAMETER Cursor
        Opaque page cursor from a previous result. Empty starts at the first page.
    .EXAMPLE
        Get-PurviewRetention -TenantId 'tenant-a' -State 'enabled' -Top 50
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$TenantId,

        [Parameter()]
        [string]$Search = '',

        [Parameter()]
        [ValidateSet('', 'enabled', 'disabled')]
        [string]$State = '',

        [Parameter()]
        [ValidateRange(1, 1000)]
        [int]$Top = 100,

        [Parameter()]
        [string]$Cursor = ''
    )

    $policies = @(Get-RetentionCompliancePolicy -ErrorAction Stop)
    $rules = @(Get-RetentionComplianceRule -ErrorAction Stop)

    $rows = [System.Collections.Generic.List[object]]::new()
    foreach ($policy in $policies) {
        if ($null -eq $policy) {
            continue
        }
        $rule = $null
        foreach ($candidate in $rules) {
            if ($null -eq $candidate) {
                continue
            }
            if ([string]$candidate.Policy -eq [string]$policy.Name -or
                [string]$candidate.Policy -eq [string]$policy.Identity) {
                $rule = $candidate
                break
            }
        }
        $row = ConvertTo-PurviewRetentionRow -Policy $policy -Rule $rule
        if (Test-PurviewRetentionFilter -Row $row -Search $Search -State $State) {
            $rows.Add($row)
        }
    }

    $ordered = @($rows | Sort-Object -Property @{ Expression = { $_.name }; Ascending = $true })
    $offset = ConvertFrom-PurviewRetentionCursor -Cursor $Cursor
    $page = @($ordered | Select-Object -Skip $offset -First $Top)
    $nextOffset = $offset + $page.Count
    $nextCursor = ''
    if ($nextOffset -lt $ordered.Count) {
        $nextCursor = ConvertTo-PurviewRetentionCursor -Offset $nextOffset
    }

    return [pscustomobject]@{
        tenantId    = $TenantId
        items       = $page
        nextCursor  = $nextCursor
        totalCount  = $ordered.Count
        retrievedAt = (Get-Date -Format 'o')
    }
}

function Connect-WorkerPurview {
    <#
    .SYNOPSIS
        Signs a feature worker in to its tenant for Purview (Security & Compliance PowerShell).
    .DESCRIPTION
        Delegates to Connect-WorkerTenant -Service Purview (T-0964). That connects
        Microsoft Graph first and passes the tenant's initial (*.onmicrosoft.*) domain as
        -Organization: the stored domain from the job's credential block when the BFF sent
        one, otherwise the one Connect-Service resolves through that Graph session.

        This used to connect Purview on its own with the tenant GUID, so the initial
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

    $connectParams = @{ JobFile = $JobFile; Service = @('Purview') }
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
