# Resolve-DirectoryObjects.ps1 — Batch ID-to-name resolution for Entra directory objects,
# first-party/enterprise appIds, and Conditional Access named locations.
#
# Live Graph reads only: objects are never mirrored to disk.
# Uses POST /v1.0/directoryObjects/getByIds (up to 1000 IDs per request) plus optional
# appId servicePrincipal lookup and CA namedLocations lookup for unresolved GUIDs.

function Read-DirectoryResolveJob {
    <#
    .SYNOPSIS
        Parses a job JSON file for Resolve-DirectoryObjects.
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Path
    )

    if (-not (Test-Path -LiteralPath $Path)) {
        throw "job envelope not found at '$Path'"
    }

    $raw = Get-Content -LiteralPath $Path -Raw
    $json = $raw | ConvertFrom-Json
    if (-not $json.tenantId) {
        throw "job envelope '$Path' is missing mandatory 'tenantId'"
    }

    $ids = @()
    if ($json.ids) {
        foreach ($entry in @($json.ids)) {
            $text = [string]$entry
            if (-not [string]::IsNullOrWhiteSpace($text)) {
                $ids += $text.Trim()
            }
        }
    }

    $types = @()
    if ($json.types) {
        foreach ($t in @($json.types)) {
            $text = [string]$t
            if (-not [string]::IsNullOrWhiteSpace($text)) {
                $types += $text.Trim()
            }
        }
    }

    $includeNamedLocations = $false
    if ($null -ne $json.includeNamedLocations) {
        $includeNamedLocations = [bool]$json.includeNamedLocations
    }

    return @{
        TenantId              = [string]$json.tenantId
        Ids                   = @($ids)
        Types                 = @($types)
        IncludeNamedLocations = $includeNamedLocations
    }
}

function Get-DirectoryObjectField {
    param(
        [object]$Item,
        [string]$Name
    )
    if ($null -eq $Item) { return $null }
    if ($Item -is [System.Collections.IDictionary]) {
        if ($Item.Contains($Name)) { return $Item[$Name] }
        return $null
    }
    $prop = $Item.PSObject.Properties[$Name]
    if ($prop) { return $prop.Value }
    return $null
}

function ConvertTo-DirectoryObjectType {
    param([string]$ODataType)
    if ([string]::IsNullOrWhiteSpace($ODataType)) { return 'unknown' }
    switch ($ODataType.ToLowerInvariant()) {
        '#microsoft.graph.user'                  { return 'user' }
        '#microsoft.graph.group'                 { return 'group' }
        '#microsoft.graph.serviceprincipal'      { return 'servicePrincipal' }
        '#microsoft.graph.application'           { return 'application' }
        '#microsoft.graph.directoryrole'         { return 'role' }
        '#microsoft.graph.directoryroletemplate' { return 'role' }
        '#microsoft.graph.device'                { return 'device' }
        default                                  { return 'unknown' }
    }
}

function ConvertTo-ResolvedDirectoryEntry {
    param(
        [object]$RawObject,
        [string]$OverrideId = '',
        [string]$OverrideType = ''
    )

    $id = if (-not [string]::IsNullOrWhiteSpace($OverrideId)) {
        $OverrideId
    }
    else {
        [string](Get-DirectoryObjectField -Item $RawObject -Name 'id')
    }

    $odataType = [string](Get-DirectoryObjectField -Item $RawObject -Name '@odata.type')
    $type = if (-not [string]::IsNullOrWhiteSpace($OverrideType)) {
        $OverrideType
    }
    else {
        ConvertTo-DirectoryObjectType -ODataType $odataType
    }

    $displayName = [string](Get-DirectoryObjectField -Item $RawObject -Name 'displayName')
    $upn = [string](Get-DirectoryObjectField -Item $RawObject -Name 'userPrincipalName')
    $mail = [string](Get-DirectoryObjectField -Item $RawObject -Name 'mail')
    $appId = [string](Get-DirectoryObjectField -Item $RawObject -Name 'appId')

    if ([string]::IsNullOrWhiteSpace($displayName)) {
        if (-not [string]::IsNullOrWhiteSpace($upn)) { $displayName = $upn }
        elseif (-not [string]::IsNullOrWhiteSpace($mail)) { $displayName = $mail }
        else { $displayName = $id }
    }

    $subtitle = $null
    if ($type -eq 'user' -and -not [string]::IsNullOrWhiteSpace($upn)) {
        $subtitle = $upn
    }
    elseif ($type -eq 'group' -and -not [string]::IsNullOrWhiteSpace($mail)) {
        $subtitle = $mail
    }
    elseif (($type -eq 'application' -or $type -eq 'servicePrincipal') -and -not [string]::IsNullOrWhiteSpace($appId)) {
        $subtitle = "App ID: $appId"
    }

    return [pscustomobject]@{
        id          = $id
        type        = $type
        displayName = $displayName
        subtitle    = $subtitle
        upn         = if ([string]::IsNullOrWhiteSpace($upn)) { $null } else { $upn }
        mail        = if ([string]::IsNullOrWhiteSpace($mail)) { $null } else { $mail }
        appId       = if ([string]::IsNullOrWhiteSpace($appId)) { $null } else { $appId }
    }
}

function Resolve-DirectoryObject {
    <#
    .SYNOPSIS
        Resolves a list of Entra directory object IDs, application IDs, or named location IDs to display names.
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$TenantId,

        [Parameter()]
        [string[]]$Ids = @(),

        [Parameter()]
        [string[]]$Types = @(),

        [Parameter()]
        [switch]$IncludeNamedLocations
    )

    $guidPattern = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    $uniqueIds = New-Object System.Collections.Generic.List[string]
    $seen = @{}
    foreach ($rawId in @($Ids)) {
        if ([string]::IsNullOrWhiteSpace($rawId)) { continue }
        $trimmed = $rawId.Trim()
        if ($trimmed -notmatch $guidPattern) { continue }
        $lower = $trimmed.ToLowerInvariant()
        if (-not $seen.ContainsKey($lower)) {
            $seen[$lower] = $trimmed
            $uniqueIds.Add($trimmed)
        }
    }

    if ($uniqueIds.Count -eq 0) {
        return [pscustomobject]@{
            tenantId = $TenantId
            items    = @()
        }
    }

    $resolvedByLower = @{}

    # Step 1: POST /v1.0/directoryObjects/getByIds (chunks of 1000)
    $chunkSize = 1000
    for ($offset = 0; $offset -lt $uniqueIds.Count; $offset += $chunkSize) {
        $end = [Math]::Min($offset + $chunkSize - 1, $uniqueIds.Count - 1)
        $chunk = @()
        for ($i = $offset; $i -le $end; $i++) {
            $chunk += $uniqueIds[$i]
        }

        $bodyHash = @{ ids = $chunk }
        $graphTypes = @($Types | Where-Object { $_ -in @('user', 'group', 'servicePrincipal', 'application', 'directoryRole', 'device') })
        if ($graphTypes.Count -gt 0) {
            $bodyHash['types'] = $graphTypes
        }

        try {
            $response = Invoke-MgGraphRequest -Method 'POST' -Uri '/v1.0/directoryObjects/getByIds' -Body ($bodyHash | ConvertTo-Json -Depth 5 -Compress) -ContentType 'application/json' -ErrorAction Stop
            $values = Get-DirectoryObjectField -Item $response -Name 'value'
            foreach ($obj in @($values)) {
                if ($null -eq $obj) { continue }
                $entry = ConvertTo-ResolvedDirectoryEntry -RawObject $obj
                if (-not [string]::IsNullOrWhiteSpace($entry.id)) {
                    $resolvedByLower[$entry.id.ToLowerInvariant()] = $entry
                }
            }
        }
        catch {
            Write-Verbose "directoryObjects/getByIds failed: $($_.Exception.Message)"
        }
    }

    # Step 2: Check unresolved GUIDs against servicePrincipals by appId (for CA cloud apps)
    $shouldLookupApps = ($Types.Count -eq 0) -or ($Types -contains 'application') -or ($Types -contains 'servicePrincipal')
    $unresolved = @($uniqueIds | Where-Object { -not $resolvedByLower.ContainsKey($_.ToLowerInvariant()) })
    if ($shouldLookupApps -and $unresolved.Count -gt 0) {
        $appChunkSize = 15
        for ($offset = 0; $offset -lt $unresolved.Count; $offset += $appChunkSize) {
            $end = [Math]::Min($offset + $appChunkSize - 1, $unresolved.Count - 1)
            $appChunk = @()
            for ($i = $offset; $i -le $end; $i++) {
                $appChunk += "'$($unresolved[$i])'"
            }
            $filterExpr = "appId in ($($appChunk -join ','))"
            $uri = "/v1.0/servicePrincipals?`$filter=$([System.Uri]::EscapeDataString($filterExpr))&`$select=id,appId,displayName"
            try {
                $spResponse = Invoke-MgGraphRequest -Method 'GET' -Uri $uri -ErrorAction Stop
                $spValues = Get-DirectoryObjectField -Item $spResponse -Name 'value'
                foreach ($sp in @($spValues)) {
                    if ($null -eq $sp) { continue }
                    $spAppId = [string](Get-DirectoryObjectField -Item $sp -Name 'appId')
                    if (-not [string]::IsNullOrWhiteSpace($spAppId)) {
                        $entry = ConvertTo-ResolvedDirectoryEntry -RawObject $sp -OverrideId $spAppId -OverrideType 'application'
                        $resolvedByLower[$spAppId.ToLowerInvariant()] = $entry
                    }
                }
            }
            catch {
                Write-Verbose "servicePrincipals appId lookup failed: $($_.Exception.Message)"
            }
        }
    }

    # Step 3: Optionally resolve remaining GUIDs against Conditional Access namedLocations
    $unresolved = @($uniqueIds | Where-Object { -not $resolvedByLower.ContainsKey($_.ToLowerInvariant()) })
    if ($IncludeNamedLocations -and $unresolved.Count -gt 0) {
        try {
            $locResponse = Invoke-MgGraphRequest -Method 'GET' -Uri '/v1.0/identity/conditionalAccess/namedLocations?$select=id,displayName' -ErrorAction Stop
            $locValues = Get-DirectoryObjectField -Item $locResponse -Name 'value'
            $unresolvedSet = @{}
            foreach ($u in $unresolved) { $unresolvedSet[$u.ToLowerInvariant()] = $true }
            foreach ($loc in @($locValues)) {
                if ($null -eq $loc) { continue }
                $locId = [string](Get-DirectoryObjectField -Item $loc -Name 'id')
                if (-not [string]::IsNullOrWhiteSpace($locId) -and $unresolvedSet.ContainsKey($locId.ToLowerInvariant())) {
                    $entry = ConvertTo-ResolvedDirectoryEntry -RawObject $loc -OverrideId $locId -OverrideType 'namedLocation'
                    $resolvedByLower[$locId.ToLowerInvariant()] = $entry
                }
            }
        }
        catch {
            Write-Verbose "namedLocations lookup failed: $($_.Exception.Message)"
        }
    }

    $orderedItems = @()
    foreach ($reqId in $uniqueIds) {
        $lower = $reqId.ToLowerInvariant()
        if ($resolvedByLower.ContainsKey($lower)) {
            $orderedItems += $resolvedByLower[$lower]
        }
    }

    return [pscustomobject]@{
        tenantId = $TenantId
        items    = @($orderedItems)
    }
}
