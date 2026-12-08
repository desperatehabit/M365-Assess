function Export-AssessmentBridgeJson {
    <#
    .SYNOPSIS
        Writes a structured JSON export of assessment findings for M365-Remediate integration.
    .DESCRIPTION
        Produces _Assessment-<Tenant>.json alongside the HTML and XLSX in the assessment output
        folder. The file contains per-finding structured data, tenant metadata, and domain summary
        counts in a format M365-Remediate can parse to pre-populate its remediation queue.
    .PARAMETER AllFindings
        Array of enriched check rows from Build-SectionHtml (CheckId, Status, RiskSeverity,
        Frameworks, Remediation, CurrentValue, etc.).
    .PARAMETER RegistryData
        Control registry hashtable from Import-ControlRegistry. Used to look up effort ratings.
    .PARAMETER TenantId
        Tenant GUID or domain written to the metadata block.
    .PARAMETER TenantName
        Display name of the tenant.
    .PARAMETER AssessedAt
        ISO 8601 timestamp for when the assessment ran. Defaults to current UTC time.
    .PARAMETER AssessmentVersion
        Semantic version string of M365-Assess that produced this data.
    .PARAMETER RegistryVersion
        Version/date label from registry.json (e.g. '2026-04-20').
    .PARAMETER OutputPath
        Full path for the output JSON file.
    .PARAMETER SensitiveCheckIds
        CheckId patterns (wildcards accepted) whose currentValue should be replaced with
        '[REDACTED]'. Defaults to empty (no redaction).
    .OUTPUTS
        [string] Path of the JSON file written.
    .EXAMPLE
        Export-AssessmentBridgeJson -AllFindings $allCisFindings -RegistryData $controlRegistry `
            -TenantId 'contoso.com' -TenantName 'Contoso' -AssessmentVersion '2.3.0' `
            -RegistryVersion '2026-04-20' -OutputPath 'C:\output\_Assessment-contoso.json'
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [AllowEmptyCollection()]
        [PSCustomObject[]]$AllFindings,

        [Parameter()]
        [hashtable]$RegistryData = @{},

        [Parameter(Mandatory)]
        [string]$TenantId,

        [Parameter()]
        [string]$TenantName = '',

        [Parameter()]
        [string]$AssessedAt = '',

        [Parameter()]
        [string]$AssessmentVersion = '',

        [Parameter()]
        [string]$RegistryVersion = '',

        [Parameter(Mandatory)]
        [string]$OutputPath,

        [Parameter()]
        [string[]]$SensitiveCheckIds = @()
    )

    function Get-BridgeText {
        param([PSCustomObject]$Row, [string]$Name)
        if ($Row.PSObject.Properties[$Name] -and $null -ne $Row.$Name) { [string]$Row.$Name } else { $null }
    }

    $findings = foreach ($f in $AllFindings) {
        $baseCheckId = $f.CheckId -replace '\.\d+$', ''
        $regEntry    = if ($RegistryData.ContainsKey($baseCheckId)) { $RegistryData[$baseCheckId] } else { $null }

        $severity = if ($f.RiskSeverity) { $f.RiskSeverity.ToLower() } else { 'medium' }

        $effort = if ($regEntry) {
            $e = if ($regEntry -is [hashtable]) { $regEntry['effort'] } else { $regEntry.effort }
            if ($e) { $e } else { 'medium' }
        } else { 'medium' }

        $fwSource  = if ($f.PSObject.Properties['Frameworks'] -and $f.Frameworks) { $f.Frameworks } else { $null }
        $frameworks = if ($fwSource -is [hashtable])  { [string[]]($fwSource.Keys) }
                      elseif ($fwSource)               { [string[]]($fwSource.PSObject.Properties.Name) }
                      else                             { [string[]]@() }

        $isSensitive = $SensitiveCheckIds.Count -gt 0 -and
            ($SensitiveCheckIds | Where-Object { $f.CheckId -like $_ }).Count -gt 0

        # Build structured evidence object when the collector recorded any
        # provenance or raw snapshot fields (D1 #785). Redact observed/raw
        # payloads for sensitive checks just like currentValue.
        $evidenceObj = [ordered]@{}
        foreach ($evField in @('ObservedValue', 'ExpectedValue', 'EvidenceSource', 'EvidenceTimestamp', 'CollectionMethod', 'PermissionRequired', 'Confidence', 'Limitations', 'SourceFile')) {
            if ($f.PSObject.Properties[$evField]) {
                $evVal = $f.$evField
                $isEmpty = ($null -eq $evVal) -or ($evVal -is [string] -and [string]::IsNullOrWhiteSpace($evVal))
                if (-not $isEmpty) {
                    $camelKey = ([char]::ToLower($evField[0])) + $evField.Substring(1)
                    if ($isSensitive -and $evField -eq 'ObservedValue') {
                        $evidenceObj[$camelKey] = '[REDACTED]'
                    }
                    elseif ($evField -eq 'Confidence') {
                        $parsedNum = 0.0
                        if ([double]::TryParse([string]$evVal, [System.Globalization.NumberStyles]::Float, [System.Globalization.CultureInfo]::InvariantCulture, [ref]$parsedNum)) {
                            $evidenceObj[$camelKey] = $parsedNum
                        }
                    }
                    else {
                        $evidenceObj[$camelKey] = $evVal
                    }
                }
            }
        }
        if ($f.PSObject.Properties['Evidence'] -and $null -ne $f.Evidence) {
            $rawEv = $f.Evidence
            $isEmptyRaw = ($rawEv -is [string] -and [string]::IsNullOrWhiteSpace($rawEv))
            if (-not $isEmptyRaw) {
                if ($isSensitive) {
                    $evidenceObj['raw'] = '[REDACTED]'
                }
                elseif ($rawEv -is [string]) {
                    $trimmedRaw = $rawEv.Trim()
                    if (($trimmedRaw.StartsWith('{') -and $trimmedRaw.EndsWith('}')) -or ($trimmedRaw.StartsWith('[') -and $trimmedRaw.EndsWith(']'))) {
                        try { $evidenceObj['raw'] = $trimmedRaw | ConvertFrom-Json -ErrorAction Stop }
                        catch { $evidenceObj['raw'] = $rawEv }
                    }
                    else {
                        $evidenceObj['raw'] = $rawEv
                    }
                }
                else {
                    $evidenceObj['raw'] = $rawEv
                }
            }
        }

        # category through collector (and optional evidence) are additive:
        # M365-Remediate ignores them, and the portal stores complete findings.
        $bridgeRow = [ordered]@{
            checkId          = $f.CheckId
            status           = $f.Status
            severity         = $severity
            effort           = $effort
            # @() keeps a single framework an array (the if-expression above unrolls it).
            # Sorted because hashtable key order varies between processes.
            frameworks       = @($frameworks | Sort-Object)
            currentValue     = if ($isSensitive) { '[REDACTED]' } else { $f.CurrentValue }
            remediation      = $f.Remediation
            category         = Get-BridgeText -Row $f -Name 'Category'
            setting          = Get-BridgeText -Row $f -Name 'Setting'
            recommendedValue = Get-BridgeText -Row $f -Name 'RecommendedValue'
            section          = Get-BridgeText -Row $f -Name 'Section'
            collector        = Get-BridgeText -Row $f -Name 'Source'
        }
        if ($evidenceObj.Count -gt 0) {
            $bridgeRow['evidence'] = [PSCustomObject]$evidenceObj
        }
        [PSCustomObject]$bridgeRow
    }

    $domainSummary = [ordered]@{}
    foreach ($f in $AllFindings) {
        $baseId = $f.CheckId -replace '\.\d+$', ''
        $d = switch -Wildcard ($baseId) {
            'CA-*'           { 'Conditional Access';    break }
            'ENTRA-ENTAPP-*' { 'Enterprise Apps';       break }
            'ENTRA-*'        { 'Entra ID';              break }
            'EXO-*'          { 'Exchange Online';       break }
            'DNS-*'          { 'Exchange Online';       break }
            'INTUNE-*'       { 'Intune';                break }
            'DEFENDER-*'     { 'Defender';              break }
            'SPO-*'          { 'SharePoint & OneDrive'; break }
            'TEAMS-*'        { 'Teams';                 break }
            'PURVIEW-*'      { 'Purview / Compliance';  break }
            'DLP-*'          { 'Purview / Compliance';  break }
            'COMPLIANCE-*'   { 'Purview / Compliance';  break }
            default          { 'Other' }
        }
        if (-not $domainSummary.Contains($d)) {
            $domainSummary[$d] = [ordered]@{
                pass = 0; warn = 0; fail = 0; review = 0; info = 0
                skipped = 0; notLicensed = 0; total = 0
            }
        }
        $bucket = $domainSummary[$d]
        $bucket.total++
        switch ($f.Status) {
            'Pass'        { $bucket.pass++ }
            'Warning'     { $bucket.warn++ }
            'Fail'        { $bucket.fail++ }
            'Review'      { $bucket.review++ }
            'Info'        { $bucket.info++ }
            'Skipped'     { $bucket.skipped++ }
            'NotLicensed' { $bucket.notLicensed++ }
        }
    }

    $bridge = [ordered]@{
        schemaVersion     = '1.0'
        assessedAt        = if ($AssessedAt) { $AssessedAt } else { [datetime]::UtcNow.ToString('o') }
        tenantId          = $TenantId
        tenantName        = $TenantName
        assessmentVersion = $AssessmentVersion
        registryVersion   = $RegistryVersion
        findings          = @($findings)
        domainSummary     = $domainSummary
    }

    $json = $bridge | ConvertTo-Json -Depth 10
    $json = $json -replace '"frameworks":\s*null', '"frameworks": []'
    Set-Content -Path $OutputPath -Value $json -Encoding UTF8
    return $OutputPath
}
