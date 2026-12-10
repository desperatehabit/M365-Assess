# Sync-IntuneBaselineDrift.ps1 - Phase 6B Live Intune Baseline Drift & Per-Device Readback Worker (EPIC-044).
#
# Read-only worker (uses tenant reader credential). Issues only GET requests via Invoke-MgGraphRequest:
# 1. Pages live Settings Catalog (/beta/deviceManagement/configurationPolicies?$expand=settings),
#    Compliance (/v1.0/deviceManagement/deviceCompliancePolicies), and Device Configuration
#    (/v1.0/deviceManagement/deviceConfigurations) policies from Microsoft Graph.
# 2. Runs src/M365-Assess/Intune/Compare-IntuneBaselineDrift.ps1 against the imported baseline package.
# 3. Optionally reads per-device compliance/configuration status rows for matched live policies so the
#    portal can render device-level pass rates alongside tenant-wide drift findings.

$script:SyncBaselineWorkerDir = $PSScriptRoot

function Get-DefaultBaselineDriftScript {
    $repoRoot = Split-Path -Path (Split-Path -Path (Split-Path -Path $script:SyncBaselineWorkerDir -Parent) -Parent) -Parent
    return Join-Path -Path $repoRoot -ChildPath 'src/M365-Assess/Intune/Compare-IntuneBaselineDrift.ps1'
}

function Read-SyncIntuneBaselineDriftJob {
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

    $json = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json -AsHashtable
    if (-not $json['tenantId']) {
        throw "job envelope '$Path' is missing mandatory 'tenantId'"
    }
    if (-not $json['baselinePackageJson']) {
        throw "job envelope '$Path' is missing mandatory 'baselinePackageJson'"
    }

    $matchBy = if ($json['matchBy'] -eq 'BestOverlap') { 'BestOverlap' } else { 'Name' }
    $policyMap = if ($json['policyMap'] -is [System.Collections.IDictionary]) { $json['policyMap'] } else { @{} }
    $checkIdMap = if ($json['checkIdMap'] -is [System.Collections.IDictionary]) { $json['checkIdMap'] } else { @{} }
    $includeDevices = if ($null -ne $json['includeDevices']) { [bool]$json['includeDevices'] } else { $true }

    return @{
        TenantId            = [string]$json['tenantId']
        BaselinePackageJson = [string]$json['baselinePackageJson']
        MatchBy             = $matchBy
        PolicyMap           = $policyMap
        CheckIdMap          = $checkIdMap
        IncludeDevices      = $includeDevices
    }
}

function Get-BaselineGraphPagedValues {
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [Parameter(Mandatory)]
        [string]$Uri,

        [System.Collections.Generic.List[string]]$Warnings
    )

    $items = [System.Collections.Generic.List[object]]::new()
    $nextUri = $Uri
    $pageCount = 0
    while ($nextUri -and $pageCount -lt 50) {
        $pageCount++
        try {
            $resp = Invoke-MgGraphRequest -Method GET -Uri $nextUri
        }
        catch {
            if ($Warnings) {
                $Warnings.Add("Graph GET '$nextUri' failed: $($_.Exception.Message)")
            }
            break
        }
        if ($null -eq $resp) { break }
        $values = if ($resp -is [System.Collections.IDictionary]) { $resp['value'] } else { $resp.value }
        foreach ($v in @($values)) {
            if ($null -ne $v) { $items.Add($v) }
        }
        $nextLink = if ($resp -is [System.Collections.IDictionary]) { $resp['@odata.nextLink'] } else { $resp.'@odata.nextLink' }
        $nextUri = if ($nextLink) { [string]$nextLink } else { $null }
    }
    return @($items)
}

function Get-BaselinePropertyValue {
    param($Object, [string]$Name)
    if ($null -eq $Object) { return $null }
    if ($Object -is [System.Collections.IDictionary]) {
        if ($Object.Contains($Name)) { return $Object[$Name] }
        return $null
    }
    $prop = $Object.PSObject.Properties[$Name]
    if ($prop) { return $prop.Value }
    return $null
}

function ConvertTo-BaselineDeviceStatus {
    param([string]$GraphStatus)
    $norm = "$GraphStatus".Trim().ToLowerInvariant()
    switch ($norm) {
        'compliant' { return 'pass' }
        'succeeded' { return 'pass' }
        'notapplicable' { return 'not-applicable' }
        'notassigned' { return 'not-applicable' }
        'error' { return 'error' }
        'conflict' { return 'fail' }
        'noncompliant' { return 'fail' }
        'failed' { return 'fail' }
        default { return 'fail' }
    }
}

function Get-BaselinePolicyDeviceStatuses {
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [Parameter(Mandatory)]
        [object[]]$MatchedPolicies,

        [System.Collections.Generic.List[string]]$Warnings
    )

    $byDevice = [ordered]@{}
    $observedAt = (Get-Date).ToUniversalTime().ToString('o')

    foreach ($mp in @($MatchedPolicies)) {
        $liveId = [string](Get-BaselinePropertyValue -Object $mp -Name 'livePolicyId')
        if (-not $liveId) { continue }
        $policyKey = [string](Get-BaselinePropertyValue -Object $mp -Name 'policyKey')
        $policyName = [string](Get-BaselinePropertyValue -Object $mp -Name 'baselinePolicyName')
        $policyType = [string](Get-BaselinePropertyValue -Object $mp -Name 'policyType')
        $escapedId = [uri]::EscapeDataString($liveId)

        $statusUri = switch ($policyType.ToLowerInvariant()) {
            'compliance' { "/v1.0/deviceManagement/deviceCompliancePolicies/$escapedId/deviceStatuses" }
            'deviceconfiguration' { "/v1.0/deviceManagement/deviceConfigurations/$escapedId/deviceStatuses" }
            default { "/beta/deviceManagement/configurationPolicies/$escapedId/deviceStatuses" }
        }

        $rows = @(Get-BaselineGraphPagedValues -Uri $statusUri -Warnings $Warnings)
        foreach ($row in $rows) {
            $deviceId = [string](Get-BaselinePropertyValue -Object $row -Name 'deviceId')
            if (-not $deviceId) {
                $deviceId = [string](Get-BaselinePropertyValue -Object $row -Name 'id')
            }
            if (-not $deviceId) { continue }

            $deviceName = [string](Get-BaselinePropertyValue -Object $row -Name 'deviceDisplayName')
            if (-not $deviceName) { $deviceName = [string](Get-BaselinePropertyValue -Object $row -Name 'deviceName') }
            if (-not $deviceName) { $deviceName = $deviceId }

            $upn = [string](Get-BaselinePropertyValue -Object $row -Name 'userPrincipalName')
            if (-not $upn) { $upn = [string](Get-BaselinePropertyValue -Object $row -Name 'userName') }
            $osVersion = [string](Get-BaselinePropertyValue -Object $row -Name 'platform')
            $rawStatus = [string](Get-BaselinePropertyValue -Object $row -Name 'status')
            $mappedStatus = ConvertTo-BaselineDeviceStatus -GraphStatus $rawStatus
            $reportedAt = [string](Get-BaselinePropertyValue -Object $row -Name 'lastReportedDateTime')
            if (-not $reportedAt) { $reportedAt = $observedAt }

            if (-not $byDevice.Contains($deviceId)) {
                $byDevice[$deviceId] = @{
                    deviceId           = $deviceId
                    deviceName         = $deviceName
                    userPrincipalName  = if ($upn) { $upn } else { $null }
                    osVersion          = if ($osVersion) { $osVersion } else { $null }
                    passCount          = 0
                    failCount          = 0
                    waivedCount        = 0
                    notApplicableCount = 0
                    settings           = [System.Collections.Generic.List[hashtable]]::new()
                    observedAt         = $reportedAt
                }
            }
            $entry = $byDevice[$deviceId]
            switch ($mappedStatus) {
                'pass' { $entry.passCount++ }
                'not-applicable' { $entry.notApplicableCount++ }
                default { $entry.failCount++ }
            }
            $entry.settings.Add(@{
                policyKey        = $policyKey
                settingKey       = "policy:$policyKey"
                checkId          = $null
                status           = $mappedStatus
                currentValue     = if ($rawStatus) { $rawStatus } else { $mappedStatus }
                expectedValue    = 'compliant'
                sourcePolicyName = $policyName
            })
        }
    }

    $results = [System.Collections.Generic.List[pscustomobject]]::new()
    foreach ($entry in $byDevice.Values) {
        $denom = $entry.passCount + $entry.failCount + $entry.waivedCount
        $passRate = if ($denom -gt 0) { [int][math]::Round((($entry.passCount + $entry.waivedCount) / $denom) * 100) } else { 100 }
        $results.Add([pscustomobject]@{
            deviceId           = $entry.deviceId
            deviceName         = $entry.deviceName
            userPrincipalName  = $entry.userPrincipalName
            osVersion          = $entry.osVersion
            passCount          = $entry.passCount
            failCount          = $entry.failCount
            waivedCount        = $entry.waivedCount
            notApplicableCount = $entry.notApplicableCount
            passRate           = $passRate
            settings           = @($entry.settings)
            observedAt         = $entry.observedAt
        })
    }
    return @($results)
}

function Invoke-SyncIntuneBaselineDrift {
    <#
    .SYNOPSIS
        Reads live Intune policies from Graph, runs Track D Compare-IntuneBaselineDrift.ps1,
        and collects per-device policy status rows for matched policies.
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$TenantId,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$BaselinePackageJson,

        [ValidateSet('Name', 'BestOverlap')]
        [string]$MatchBy = 'Name',

        [hashtable]$PolicyMap = @{},

        [hashtable]$CheckIdMap = @{},

        [bool]$IncludeDevices = $true,

        [string]$CompareScriptPath = ''
    )

    $warnings = [System.Collections.Generic.List[string]]::new()
    $baselineObj = $BaselinePackageJson | ConvertFrom-Json -AsHashtable

    # Align policyType values with Compare-IntuneBaselineDrift.ps1 canonical types
    # ('configuration', 'compliance', 'gpo') and merge embedded checkId mappings.
    $mergedCheckIdMap = @{}
    foreach ($pol in @($baselineObj['policies'])) {
        if (-not $pol) { continue }
        $rawType = [string](Get-BaselinePropertyValue -Object $pol -Name 'policyType')
        $lowerType = $rawType.Trim().ToLowerInvariant()
        if ($lowerType -in @('settingscatalog', 'settings-catalog', 'deviceconfiguration', 'device-configuration', 'endpointsecurity', 'endpoint-security')) {
            $pol['policyType'] = 'configuration'
        }
        elseif ($lowerType -eq 'compliance') {
            $pol['policyType'] = 'compliance'
        }
        $polMap = Get-BaselinePropertyValue -Object $pol -Name 'checkIdMap'
        if ($polMap -is [System.Collections.IDictionary]) {
            foreach ($k in $polMap.Keys) {
                if ($polMap[$k]) { $mergedCheckIdMap[[string]$k] = [string]$polMap[$k] }
            }
        }
        foreach ($s in @(Get-BaselinePropertyValue -Object $pol -Name 'settings')) {
            if (-not $s) { continue }
            $cid = [string](Get-BaselinePropertyValue -Object $s -Name 'checkId')
            $sKey = [string](Get-BaselinePropertyValue -Object $s -Name 'settingKey')
            $sDefId = [string](Get-BaselinePropertyValue -Object $s -Name 'settingDefinitionId')
            if ($cid) {
                if ($sKey) { $mergedCheckIdMap[$sKey] = $cid }
                if ($sDefId) { $mergedCheckIdMap[$sDefId] = $cid }
            }
        }
    }
    foreach ($k in $CheckIdMap.Keys) {
        if ($CheckIdMap[$k]) { $mergedCheckIdMap[[string]$k] = [string]$CheckIdMap[$k] }
    }

    # Fetch live Intune policies from Graph (read-only GETs with paging).
    $livePolicies = [System.Collections.Generic.List[object]]::new()
    foreach ($p in @(Get-BaselineGraphPagedValues -Uri '/beta/deviceManagement/configurationPolicies?$expand=settings' -Warnings $warnings)) {
        $livePolicies.Add($p)
    }
    foreach ($p in @(Get-BaselineGraphPagedValues -Uri '/v1.0/deviceManagement/deviceCompliancePolicies' -Warnings $warnings)) {
        $livePolicies.Add($p)
    }
    foreach ($p in @(Get-BaselineGraphPagedValues -Uri '/v1.0/deviceManagement/deviceConfigurations' -Warnings $warnings)) {
        $livePolicies.Add($p)
    }

    $compareScript = if ($CompareScriptPath) { $CompareScriptPath } else { Get-DefaultBaselineDriftScript }
    if (-not (Test-Path -LiteralPath $compareScript)) {
        throw "Compare-IntuneBaselineDrift.ps1 not found at '$compareScript'"
    }

    $compareParams = @{
        Baseline   = $baselineObj
        LivePolicy = @($livePolicies)
        MatchBy    = $MatchBy
    }
    if ($PolicyMap.Count -gt 0) { $compareParams['PolicyMap'] = $PolicyMap }
    if ($mergedCheckIdMap.Count -gt 0) { $compareParams['CheckIdMap'] = $mergedCheckIdMap }

    $compareWarnings = @()
    $driftReport = & $compareScript @compareParams -WarningVariable compareWarnings -WarningAction SilentlyContinue
    foreach ($w in @($compareWarnings)) {
        if ($w) { $warnings.Add([string]$w) }
    }

    $devices = @()
    if ($IncludeDevices -and $driftReport -and $driftReport.policies) {
        $devices = @(Get-BaselinePolicyDeviceStatuses -MatchedPolicies @($driftReport.policies) -Warnings $warnings)
    }

    return [pscustomobject]@{
        tenantId        = $TenantId
        livePolicyCount = $livePolicies.Count
        driftReport     = $driftReport
        devices         = @($devices)
        warnings        = @($warnings)
    }
}
