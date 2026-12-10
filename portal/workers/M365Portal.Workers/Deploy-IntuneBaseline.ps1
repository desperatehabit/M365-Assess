# Deploy-IntuneBaseline.ps1 - Phase 6B Live Intune Baseline Staged Ring Worker (EPIC-044).
#
# Supports four actions against Microsoft Graph Intune Settings Catalog, Compliance, and
# Device Configuration endpoints:
#   - preview  (read-only, reader cred): reads live tenant policies and detects name/setting conflicts
#   - deploy   (operator cred): creates/updates baseline policies and assigns ONLY to pilotGroupId
#   - advance  (operator cred): updates assignments to broad (pilot + broad group) or all (allDevices)
#   - rollback (operator cred): unassigns deployed policies (and optionally deletes if deletePolicies=true)
#
# Captures before/after Graph snapshots so the BFF can archive immutable evidence into Evidence Locker.

$script:IntuneBaselineWriteResources = @{
    settingsCatalog     = @{ Uri = '/beta/deviceManagement/configurationPolicies'; NameProperty = 'name'; CompareKind = 'configuration'; Expand = 'settings,assignments' }
    configuration       = @{ Uri = '/beta/deviceManagement/configurationPolicies'; NameProperty = 'name'; CompareKind = 'configuration'; Expand = 'settings,assignments' }
    compliance          = @{ Uri = '/v1.0/deviceManagement/deviceCompliancePolicies'; NameProperty = 'displayName'; CompareKind = 'compliance'; Expand = 'assignments' }
    deviceConfiguration = @{ Uri = '/v1.0/deviceManagement/deviceConfigurations'; NameProperty = 'displayName'; CompareKind = 'configuration'; Expand = 'assignments' }
}

$script:BaselineStripReadOnlyKeys = @(
    'id', 'createdDateTime', 'lastModifiedDateTime', 'modifiedDateTime', 'version',
    'assignments', 'settingCount', 'isAssigned', 'roleScopeTagIds', '@odata.context', '@odata.etag'
)

function Read-DeployIntuneBaselineJob {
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
    $action = if ($json['action']) { [string]$json['action'] } else { '' }
    $validActions = @('preview', 'deploy', 'advance', 'rollback')
    if ($validActions -notcontains $action) {
        throw "job envelope '$Path' has unknown action '$action'; valid: $($validActions -join ', ')"
    }

    return @{
        TenantId            = [string]$json['tenantId']
        Action              = $action
        BaselinePackageJson = if ($json['baselinePackageJson']) { [string]$json['baselinePackageJson'] } else { '{}' }
        Stage               = if ($json['stage']) { [string]$json['stage'] } else { 'pilot' }
        PilotGroupId        = if ($json['pilotGroupId']) { [string]$json['pilotGroupId'] } else { '' }
        BroadGroupId        = if ($json['broadGroupId']) { [string]$json['broadGroupId'] } else { '' }
        PolicyKeys          = @(if ($json['policyKeys']) { $json['policyKeys'] | ForEach-Object { [string]$_ } })
        DeployedPolicies    = @(if ($json['deployedPolicies']) { $json['deployedPolicies'] })
        Overwrite           = [bool]($json['overwrite'] -eq $true)
        DeletePolicies      = [bool]($json['deletePolicies'] -eq $true)
        Actor               = if ($json['actor']) { [string]$json['actor'] } else { 'system' }
    }
}

function Get-BaselineWriteValue {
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

function Resolve-BaselinePolicyResource {
    param([string]$PolicyType, [string]$Format)
    $candidates = @($PolicyType, $Format)
    foreach ($c in $candidates) {
        if (-not $c) { continue }
        $key = $c.Trim()
        if ($script:IntuneBaselineWriteResources.ContainsKey($key)) {
            return $script:IntuneBaselineWriteResources[$key]
        }
        $lower = $key.ToLowerInvariant()
        if ($lower -eq 'settingscatalog' -or $lower -eq 'configuration') {
            return $script:IntuneBaselineWriteResources['settingsCatalog']
        }
        if ($lower -eq 'compliance') {
            return $script:IntuneBaselineWriteResources['compliance']
        }
        if ($lower -eq 'deviceconfiguration' -or $lower -eq 'device-configuration') {
            return $script:IntuneBaselineWriteResources['deviceConfiguration']
        }
    }
    return $null
}

function Get-BaselineLivePoliciesForResource {
    param(
        [Parameter(Mandatory)]
        [hashtable]$Resource,
        [System.Collections.Generic.List[string]]$Warnings
    )

    $items = [System.Collections.Generic.List[object]]::new()
    $nextUri = "$($Resource.Uri)?`$expand=$($Resource.Expand)"
    $pageCount = 0
    while ($nextUri -and $pageCount -lt 50) {
        $pageCount++
        try {
            $resp = Invoke-MgGraphRequest -Method GET -Uri $nextUri
        }
        catch {
            if ($Warnings) { $Warnings.Add("Graph GET '$nextUri' failed: $($_.Exception.Message)") }
            break
        }
        if ($null -eq $resp) { break }
        $vals = Get-BaselineWriteValue -Object $resp -Name 'value'
        foreach ($v in @($vals)) {
            if ($null -ne $v) { $items.Add($v) }
        }
        $nextLink = Get-BaselineWriteValue -Object $resp -Name '@odata.nextLink'
        $nextUri = if ($nextLink) { [string]$nextLink } else { $null }
    }
    return @($items)
}

function Build-BaselineGraphPayload {
    param(
        [Parameter(Mandatory)][hashtable]$Policy,
        [Parameter(Mandatory)][hashtable]$Resource
    )

    $rawJson = Get-BaselineWriteValue -Object $Policy -Name 'policyJson'
    $payload = @{}
    if ($rawJson -is [System.Collections.IDictionary]) {
        foreach ($k in $rawJson.Keys) {
            if ($script:BaselineStripReadOnlyKeys -notcontains $k -and $k -ne 'name' -and $k -ne 'displayName') {
                $payload[[string]$k] = $rawJson[$k]
            }
        }
    }
    $name = [string](Get-BaselineWriteValue -Object $Policy -Name 'name')
    $payload[$Resource.NameProperty] = $name

    $desc = [string](Get-BaselineWriteValue -Object $Policy -Name 'description')
    if ($desc -and -not $payload.ContainsKey('description')) {
        $payload['description'] = $desc
    }

    if ($Resource.NameProperty -eq 'name') {
        if (-not $payload.ContainsKey('platforms')) {
            $plat = [string](Get-BaselineWriteValue -Object $Policy -Name 'platform')
            $payload['platforms'] = if ($plat) { $plat } else { 'windows10' }
        }
        if (-not $payload.ContainsKey('technologies')) {
            $tech = [string](Get-BaselineWriteValue -Object $Policy -Name 'technologies')
            $payload['technologies'] = if ($tech) { $tech } else { 'mdm' }
        }
        if (-not $payload.ContainsKey('settings')) {
            $payload['settings'] = @()
        }
    }
    elseif ($Resource.Uri -like '*deviceCompliancePolicies*' -and -not $payload.ContainsKey('scheduledActionsForRule')) {
        $payload['scheduledActionsForRule'] = @(@{
            ruleName                      = 'PasswordRequired'
            scheduledActionConfigurations = @(@{ actionType = 'block'; gracePeriodHours = 0 })
        })
    }

    return $payload
}

function Build-BaselineRingAssignments {
    param(
        [Parameter(Mandatory)][ValidateSet('pilot', 'broad', 'all', 'none')][string]$Stage,
        [string]$PilotGroupId = '',
        [string]$BroadGroupId = ''
    )

    $assignments = [System.Collections.Generic.List[hashtable]]::new()
    switch ($Stage) {
        'pilot' {
            if (-not $PilotGroupId) { throw "pilotGroupId is required for pilot ring assignment" }
            $assignments.Add(@{
                target = @{
                    '@odata.type' = '#microsoft.graph.groupAssignmentTarget'
                    groupId       = $PilotGroupId
                }
            })
        }
        'broad' {
            if (-not $BroadGroupId) { throw "broadGroupId is required for broad ring assignment" }
            if ($PilotGroupId) {
                $assignments.Add(@{
                    target = @{
                        '@odata.type' = '#microsoft.graph.groupAssignmentTarget'
                        groupId       = $PilotGroupId
                    }
                })
            }
            if ($BroadGroupId -ne $PilotGroupId) {
                $assignments.Add(@{
                    target = @{
                        '@odata.type' = '#microsoft.graph.groupAssignmentTarget'
                        groupId       = $BroadGroupId
                    }
                })
            }
        }
        'all' {
            $assignments.Add(@{
                target = @{
                    '@odata.type' = '#microsoft.graph.allDevicesAssignmentTarget'
                }
            })
        }
        'none' {
            # Empty array unassigns the policy safely during rollback.
        }
    }
    return @($assignments)
}

function Invoke-DeployIntuneBaseline {
    <#
    .SYNOPSIS
        Previews conflicts or executes staged ring deploy / advance / rollback for an Intune baseline package.
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$TenantId,

        [Parameter(Mandatory)]
        [ValidateSet('preview', 'deploy', 'advance', 'rollback')]
        [string]$Action,

        [string]$BaselinePackageJson = '{}',

        [ValidateSet('pilot', 'broad', 'all')]
        [string]$Stage = 'pilot',

        [string]$PilotGroupId = '',

        [string]$BroadGroupId = '',

        [string[]]$PolicyKeys = @(),

        [object[]]$DeployedPolicies = @(),

        [bool]$Overwrite = $false,

        [bool]$DeletePolicies = $false,

        [string]$Actor = 'system'
    )

    $warnings = [System.Collections.Generic.List[string]]::new()
    $pkg = if (-not [string]::IsNullOrWhiteSpace($BaselinePackageJson)) {
        $BaselinePackageJson | ConvertFrom-Json -AsHashtable
    }
    else { @{} }

    $allPkgPolicies = @(Get-BaselineWriteValue -Object $pkg -Name 'policies')
    $selectedPolicies = @(if ($PolicyKeys.Count -gt 0) {
        $allPkgPolicies | Where-Object { $PolicyKeys -contains ([string](Get-BaselineWriteValue -Object $_ -Name 'policyKey')) }
    }
    else {
        $allPkgPolicies
    })

    # ---- PREVIEW (read-only conflict detection + live policy payloads for structural diff) ----
    if ($Action -eq 'preview') {
        $cacheByUri = @{}
        $conflicts = [System.Collections.Generic.List[pscustomobject]]::new()
        $matchedLive = [System.Collections.Generic.List[pscustomobject]]::new()
        $totalLive = 0

        foreach ($pol in $selectedPolicies) {
            if (-not $pol) { continue }
            $policyKey = [string](Get-BaselineWriteValue -Object $pol -Name 'policyKey')
            $policyName = [string](Get-BaselineWriteValue -Object $pol -Name 'name')
            $policyType = [string](Get-BaselineWriteValue -Object $pol -Name 'policyType')
            $format = [string](Get-BaselineWriteValue -Object $pol -Name 'format')
            $resource = Resolve-BaselinePolicyResource -PolicyType $policyType -Format $format

            if (-not $resource) {
                $conflicts.Add([pscustomobject]@{
                    policyKey          = $policyKey
                    settingKey         = $null
                    existingPolicyName = $policyName
                    severity           = 'warning'
                    message            = "Policy format '$format' ($policyType) cannot be deployed directly via Intune Graph API and will be skipped."
                })
                continue
            }

            if (-not $cacheByUri.ContainsKey($resource.Uri)) {
                $liveList = @(Get-BaselineLivePoliciesForResource -Resource $resource -Warnings $warnings)
                $cacheByUri[$resource.Uri] = $liveList
                $totalLive += $liveList.Count
            }

            $existing = $null
            foreach ($lp in @($cacheByUri[$resource.Uri])) {
                $lpName = [string](Get-BaselineWriteValue -Object $lp -Name $resource.NameProperty)
                if ($lpName -and $lpName.Trim().Equals($policyName.Trim(), [System.StringComparison]::OrdinalIgnoreCase)) {
                    $existing = $lp
                    break
                }
            }

            if ($existing) {
                $liveId = [string](Get-BaselineWriteValue -Object $existing -Name 'id')
                $liveName = [string](Get-BaselineWriteValue -Object $existing -Name $resource.NameProperty)
                $liveAssigns = @(Get-BaselineWriteValue -Object $existing -Name 'assignments')
                $conflicts.Add([pscustomobject]@{
                    policyKey          = $policyKey
                    settingKey         = $null
                    existingPolicyName = $liveName
                    severity           = if ($Overwrite) { 'warning' } else { 'conflict' }
                    message            = if ($Overwrite) {
                        "Live policy '$liveName' ($liveId) already exists and will be updated (overwrite enabled)."
                    }
                    else {
                        "Live policy '$liveName' ($liveId) already exists. Enable overwrite or review structural diff before deploying."
                    }
                })
                $matchedLive.Add([pscustomobject]@{
                    policyKey      = $policyKey
                    baselineName   = $policyName
                    livePolicyId   = $liveId
                    livePolicyName = $liveName
                    compareKind    = $resource.CompareKind
                    platform       = [string](Get-BaselineWriteValue -Object $pol -Name 'platform')
                    body           = $existing
                    assignments    = @($liveAssigns)
                })
            }
        }

        $blocking = @($conflicts | Where-Object { $_.severity -eq 'conflict' }).Count
        return [pscustomobject]@{
            success             = $true
            action              = 'preview'
            tenantId            = $TenantId
            livePolicyCount     = $totalLive
            conflicts           = @($conflicts)
            matchedLivePolicies = @($matchedLive)
            canDeploy           = ($blocking -eq 0)
            warnings            = @($warnings)
        }
    }

    # ---- DEPLOY (Pilot ring mandatory first stage) ----
    if ($Action -eq 'deploy') {
        if (-not $PilotGroupId) {
            throw "pilotGroupId is required for live pilot ring deployment"
        }
        $pilotAssignments = @(Build-BaselineRingAssignments -Stage 'pilot' -PilotGroupId $PilotGroupId)
        $cacheByUri = @{}
        $deployed = [System.Collections.Generic.List[pscustomobject]]::new()
        $beforeSnapshots = [System.Collections.Generic.List[pscustomobject]]::new()
        $afterSnapshots = [System.Collections.Generic.List[pscustomobject]]::new()
        $hasFailure = $false

        foreach ($pol in $selectedPolicies) {
            if (-not $pol) { continue }
            $policyKey = [string](Get-BaselineWriteValue -Object $pol -Name 'policyKey')
            $policyName = [string](Get-BaselineWriteValue -Object $pol -Name 'name')
            $policyType = [string](Get-BaselineWriteValue -Object $pol -Name 'policyType')
            $format = [string](Get-BaselineWriteValue -Object $pol -Name 'format')
            $resource = Resolve-BaselinePolicyResource -PolicyType $policyType -Format $format

            if (-not $resource) {
                $warnings.Add("Skipped policy '$policyName' ($policyKey): format '$format' is not supported by Intune Graph write APIs.")
                $deployed.Add([pscustomobject]@{
                    policyKey     = $policyKey
                    name          = $policyName
                    policyType    = $policyType
                    graphPolicyId = $null
                    status        = 'skipped'
                    actionTaken   = 'skipped'
                    assignments   = @()
                    error         = "Unsupported format '$format' for Graph deployment"
                })
                continue
            }

            if (-not $cacheByUri.ContainsKey($resource.Uri)) {
                $cacheByUri[$resource.Uri] = @(Get-BaselineLivePoliciesForResource -Resource $resource -Warnings $warnings)
            }

            $existing = $null
            foreach ($lp in @($cacheByUri[$resource.Uri])) {
                $lpName = [string](Get-BaselineWriteValue -Object $lp -Name $resource.NameProperty)
                if ($lpName -and $lpName.Trim().Equals($policyName.Trim(), [System.StringComparison]::OrdinalIgnoreCase)) {
                    $existing = $lp
                    break
                }
            }

            if ($existing -and -not $Overwrite) {
                $hasFailure = $true
                $deployed.Add([pscustomobject]@{
                    policyKey     = $policyKey
                    name          = $policyName
                    policyType    = $policyType
                    graphPolicyId = [string](Get-BaselineWriteValue -Object $existing -Name 'id')
                    status        = 'conflict'
                    actionTaken   = 'blocked'
                    assignments   = @()
                    error         = "Live policy '$policyName' already exists; enable overwrite to update it."
                })
                continue
            }

            $payload = Build-BaselineGraphPayload -Policy $pol -Resource $resource
            $beforeSnapshots.Add([pscustomobject]@{
                policyKey  = $policyKey
                name       = $policyName
                policyType = $policyType
                before     = $existing
            })

            try {
                $bodyJson = $payload | ConvertTo-Json -Depth 25 -Compress
                $graphId = $null
                $actionTaken = 'created'
                if ($existing) {
                    $graphId = [string](Get-BaselineWriteValue -Object $existing -Name 'id')
                    $method = if ($resource.Uri -like '*configurationPolicies*') { 'PUT' } else { 'PATCH' }
                    $null = Invoke-MgGraphRequest -Method $method -Uri "$($resource.Uri)/$([uri]::EscapeDataString($graphId))" -Body $bodyJson
                    $actionTaken = 'updated'
                }
                else {
                    $created = Invoke-MgGraphRequest -Method POST -Uri $resource.Uri -Body $bodyJson
                    $graphId = [string](Get-BaselineWriteValue -Object $created -Name 'id')
                }

                $assignBody = @{ assignments = @($pilotAssignments) } | ConvertTo-Json -Depth 10 -Compress
                $null = Invoke-MgGraphRequest -Method POST -Uri "$($resource.Uri)/$([uri]::EscapeDataString($graphId))/assign" -Body $assignBody

                $afterSnapshots.Add([pscustomobject]@{
                    policyKey     = $policyKey
                    name          = $policyName
                    graphPolicyId = $graphId
                    stage         = 'pilot'
                    assignments   = @($pilotAssignments)
                    payload       = $payload
                })
                $deployed.Add([pscustomobject]@{
                    policyKey     = $policyKey
                    name          = $policyName
                    policyType    = $policyType
                    graphPolicyId = $graphId
                    status        = 'deployed'
                    actionTaken   = $actionTaken
                    assignments   = @("group:$PilotGroupId")
                    error         = $null
                })
            }
            catch {
                $hasFailure = $true
                $deployed.Add([pscustomobject]@{
                    policyKey     = $policyKey
                    name          = $policyName
                    policyType    = $policyType
                    graphPolicyId = $null
                    status        = 'failed'
                    actionTaken   = 'failed'
                    assignments   = @()
                    error         = $_.Exception.Message
                })
            }
        }

        return [pscustomobject]@{
            success          = (-not $hasFailure)
            action           = 'deploy'
            stage            = 'pilot'
            tenantId         = $TenantId
            actor            = $Actor
            deployedPolicies = @($deployed)
            beforeSnapshots  = @($beforeSnapshots)
            afterSnapshots   = @($afterSnapshots)
            warnings         = @($warnings)
            executedAt       = (Get-Date).ToUniversalTime().ToString('o')
        }
    }

    # ---- ADVANCE (pilot -> broad -> all) ----
    if ($Action -eq 'advance') {
        $targetAssignments = @(Build-BaselineRingAssignments -Stage $Stage -PilotGroupId $PilotGroupId -BroadGroupId $BroadGroupId)
        $targetLabels = @(if ($Stage -eq 'all') {
            'allDevices'
        }
        else {
            @(if ($PilotGroupId) { "group:$PilotGroupId" }) + @(if ($BroadGroupId -and $BroadGroupId -ne $PilotGroupId) { "group:$BroadGroupId" })
        })

        $updated = [System.Collections.Generic.List[pscustomobject]]::new()
        $beforeSnapshots = [System.Collections.Generic.List[pscustomobject]]::new()
        $afterSnapshots = [System.Collections.Generic.List[pscustomobject]]::new()
        $hasFailure = $false

        foreach ($dp in @($DeployedPolicies)) {
            $graphId = [string](Get-BaselineWriteValue -Object $dp -Name 'graphPolicyId')
            $policyKey = [string](Get-BaselineWriteValue -Object $dp -Name 'policyKey')
            $name = [string](Get-BaselineWriteValue -Object $dp -Name 'name')
            $policyType = [string](Get-BaselineWriteValue -Object $dp -Name 'policyType')
            if (-not $graphId) { continue }
            $resource = Resolve-BaselinePolicyResource -PolicyType $policyType -Format $policyType
            if (-not $resource) { continue }

            try {
                $escapedId = [uri]::EscapeDataString($graphId)
                $before = Invoke-MgGraphRequest -Method GET -Uri "$($resource.Uri)/$escapedId/assignments"
                $beforeSnapshots.Add([pscustomobject]@{ policyKey = $policyKey; graphPolicyId = $graphId; beforeAssignments = $before })

                $assignBody = @{ assignments = @($targetAssignments) } | ConvertTo-Json -Depth 10 -Compress
                $null = Invoke-MgGraphRequest -Method POST -Uri "$($resource.Uri)/$escapedId/assign" -Body $assignBody

                $afterSnapshots.Add([pscustomobject]@{ policyKey = $policyKey; graphPolicyId = $graphId; stage = $Stage; assignments = @($targetAssignments) })
                $updated.Add([pscustomobject]@{
                    policyKey     = $policyKey
                    name          = $name
                    policyType    = $policyType
                    graphPolicyId = $graphId
                    status        = 'deployed'
                    actionTaken   = "assigned-$Stage"
                    assignments   = @($targetLabels)
                    error         = $null
                })
            }
            catch {
                $hasFailure = $true
                $updated.Add([pscustomobject]@{
                    policyKey     = $policyKey
                    name          = $name
                    policyType    = $policyType
                    graphPolicyId = $graphId
                    status        = 'failed'
                    actionTaken   = 'failed'
                    assignments   = @()
                    error         = $_.Exception.Message
                })
            }
        }

        return [pscustomobject]@{
            success          = (-not $hasFailure)
            action           = 'advance'
            stage            = $Stage
            tenantId         = $TenantId
            actor            = $Actor
            deployedPolicies = @($updated)
            beforeSnapshots  = @($beforeSnapshots)
            afterSnapshots   = @($afterSnapshots)
            warnings         = @($warnings)
            executedAt       = (Get-Date).ToUniversalTime().ToString('o')
        }
    }

    # ---- ROLLBACK (safely unassign deployed policies; optional delete) ----
    $rolledBack = [System.Collections.Generic.List[pscustomobject]]::new()
    $beforeSnapshots = [System.Collections.Generic.List[pscustomobject]]::new()
    $afterSnapshots = [System.Collections.Generic.List[pscustomobject]]::new()
    $hasFailure = $false

    foreach ($dp in @($DeployedPolicies)) {
        $graphId = [string](Get-BaselineWriteValue -Object $dp -Name 'graphPolicyId')
        $policyKey = [string](Get-BaselineWriteValue -Object $dp -Name 'policyKey')
        $name = [string](Get-BaselineWriteValue -Object $dp -Name 'name')
        $policyType = [string](Get-BaselineWriteValue -Object $dp -Name 'policyType')
        if (-not $graphId) { continue }
        $resource = Resolve-BaselinePolicyResource -PolicyType $policyType -Format $policyType
        if (-not $resource) { continue }

        try {
            $escapedId = [uri]::EscapeDataString($graphId)
            $before = Invoke-MgGraphRequest -Method GET -Uri "$($resource.Uri)/$escapedId/assignments"
            $beforeSnapshots.Add([pscustomobject]@{ policyKey = $policyKey; graphPolicyId = $graphId; beforeAssignments = $before })

            $emptyAssign = @{ assignments = @() } | ConvertTo-Json -Compress
            $null = Invoke-MgGraphRequest -Method POST -Uri "$($resource.Uri)/$escapedId/assign" -Body $emptyAssign
            $actionTaken = 'unassigned'

            if ($DeletePolicies) {
                $null = Invoke-MgGraphRequest -Method DELETE -Uri "$($resource.Uri)/$escapedId"
                $actionTaken = 'deleted'
            }

            $afterSnapshots.Add([pscustomobject]@{ policyKey = $policyKey; graphPolicyId = $graphId; actionTaken = $actionTaken; assignments = @() })
            $rolledBack.Add([pscustomobject]@{
                policyKey     = $policyKey
                name          = $name
                policyType    = $policyType
                graphPolicyId = $graphId
                status        = 'rolled-back'
                actionTaken   = $actionTaken
                assignments   = @()
                error         = $null
            })
        }
        catch {
            $hasFailure = $true
            $rolledBack.Add([pscustomobject]@{
                policyKey     = $policyKey
                name          = $name
                policyType    = $policyType
                graphPolicyId = $graphId
                status        = 'failed'
                actionTaken   = 'failed'
                assignments   = @()
                error         = $_.Exception.Message
            })
        }
    }

    return [pscustomobject]@{
        success          = (-not $hasFailure)
        action           = 'rollback'
        stage            = $Stage
        tenantId         = $TenantId
        actor            = $Actor
        deployedPolicies = @($rolledBack)
        beforeSnapshots  = @($beforeSnapshots)
        afterSnapshots   = @($afterSnapshots)
        warnings         = @($warnings)
        executedAt       = (Get-Date).ToUniversalTime().ToString('o')
    }
}
