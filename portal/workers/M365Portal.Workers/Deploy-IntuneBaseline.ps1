# Deploy-IntuneBaseline.ps1 - Phase 6B Live Intune Baseline Staged Ring Worker (EPIC-044).
#
# Supports four actions against Microsoft Graph Intune Settings Catalog, Compliance, and
# Device Configuration endpoints:
#   - preview  (read-only, reader cred): reads live tenant policies and detects name/setting conflicts
#   - deploy   (operator cred): creates baseline policies and assigns ONLY to pilotGroupId
#   - advance  (operator cred): updates assignments to broad (pilot + broad group) or all (allDevices)
#   - rollback (operator cred): restores overwritten policies from their snapshot; unassigns the
#                               policies the deploy created (and deletes them if deletePolicies=true)
#
# Existing policies (T-1000): a baseline policy whose name matches a live policy is created
# ALONGSIDE it by default. It overwrites the live policy only when its policyKey is listed in
# overwritePolicyKeys. Before an overwrite the worker snapshots the full live policy (body,
# settings and assignments); the ring keeps the policy's original assignments and adds the
# ring groups on top; rollback PUT/PATCHes the snapshot body back and re-assigns the original
# assignments. A policy the deploy did not create is never unassigned or deleted.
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
        OverwritePolicyKeys = @(if ($json['overwritePolicyKeys']) { $json['overwritePolicyKeys'] | ForEach-Object { [string]$_ } })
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

# Keys a GET returns that a PUT/PATCH of the same policy must not send back.
$script:BaselineRestoreStripKeys = @(
    'id', 'createdDateTime', 'lastModifiedDateTime', 'version', 'assignments', 'settingCount',
    'isAssigned', 'creationSource', 'priorityMetaData', 'supportsScopeTags', 'scheduledActionsForRule'
)

function ConvertTo-BaselineHashtable {
    <#
    .SYNOPSIS
        Copies a dictionary or PSObject into an ordered hashtable (shallow).
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param($InputObject)

    if ($null -eq $InputObject) { return $null }
    $copy = [ordered]@{}
    if ($InputObject -is [System.Collections.IDictionary]) {
        foreach ($k in $InputObject.Keys) { $copy[[string]$k] = $InputObject[$k] }
    }
    else {
        foreach ($p in $InputObject.PSObject.Properties) { $copy[$p.Name] = $p.Value }
    }
    return $copy
}

function Get-BaselineGraphCollection {
    <#
    .SYNOPSIS
        Reads every page of a Graph collection. Throws on failure (a snapshot must be complete).
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param([Parameter(Mandatory)][string]$Uri)

    $items = [System.Collections.Generic.List[object]]::new()
    $nextUri = $Uri
    $pageCount = 0
    while ($nextUri -and $pageCount -lt 100) {
        $pageCount++
        $resp = Invoke-MgGraphRequest -Method GET -Uri $nextUri
        if ($null -eq $resp) { break }
        foreach ($v in @(Get-BaselineWriteValue -Object $resp -Name 'value')) {
            if ($null -ne $v) { $items.Add($v) }
        }
        $nextLink = Get-BaselineWriteValue -Object $resp -Name '@odata.nextLink'
        $nextUri = if ($nextLink) { [string]$nextLink } else { $null }
    }
    return @($items)
}

function Get-BaselineAssignmentKey {
    <#
    .SYNOPSIS
        Identity of an assignment target (type + group) used to merge assignment lists.
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param($Assignment)

    $target = Get-BaselineWriteValue -Object $Assignment -Name 'target'
    $type = [string](Get-BaselineWriteValue -Object $target -Name '@odata.type')
    $group = [string](Get-BaselineWriteValue -Object $target -Name 'groupId')
    return ('{0}|{1}' -f $type, $group).ToLowerInvariant()
}

function ConvertTo-BaselineAssignmentBody {
    <#
    .SYNOPSIS
        Reduces Graph assignment objects (as read back) to the { target } shape the /assign action accepts.
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param([object[]]$Assignments = @())

    $out = [System.Collections.Generic.List[object]]::new()
    foreach ($a in @($Assignments)) {
        if ($null -eq $a) { continue }
        $target = Get-BaselineWriteValue -Object $a -Name 'target'
        if ($null -eq $target) { continue }
        $out.Add(@{ target = (ConvertTo-BaselineHashtable -InputObject $target) })
    }
    return @($out)
}

function Merge-BaselineAssignment {
    <#
    .SYNOPSIS
        Keeps a policy's original assignments and adds the ring targets that are not already present.
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [object[]]$Original = @(),
        [object[]]$Ring = @()
    )

    $merged = [System.Collections.Generic.List[object]]::new()
    $seen = [System.Collections.Generic.HashSet[string]]::new()
    foreach ($a in @(ConvertTo-BaselineAssignmentBody -Assignments $Original) + @($Ring)) {
        if ($null -eq $a) { continue }
        if ($seen.Add((Get-BaselineAssignmentKey -Assignment $a))) { $merged.Add($a) }
    }
    return @($merged)
}

function Get-BaselinePolicySnapshot {
    <#
    .SYNOPSIS
        Captures the full pre-existing policy (body, settings and assignments) before an overwrite.
    .DESCRIPTION
        Throws when any read fails: an overwrite must not proceed without a complete snapshot,
        because rollback restores exactly what is captured here.
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param(
        [Parameter(Mandatory)][hashtable]$Resource,
        [Parameter(Mandatory)][string]$GraphPolicyId
    )

    $base = "$($Resource.Uri)/$([uri]::EscapeDataString($GraphPolicyId))"
    $raw = Invoke-MgGraphRequest -Method GET -Uri $base
    if ($null -eq $raw) { throw "Graph returned no body for policy '$GraphPolicyId'" }
    $body = ConvertTo-BaselineHashtable -InputObject $raw
    if ($Resource.Uri -like '*configurationPolicies*') {
        $body['settings'] = @(Get-BaselineGraphCollection -Uri "$base/settings")
    }
    $assignments = @(Get-BaselineGraphCollection -Uri "$base/assignments")
    return [pscustomobject]@{
        graphPolicyId = $GraphPolicyId
        capturedAt    = (Get-Date).ToUniversalTime().ToString('o')
        body          = $body
        assignments   = @($assignments)
    }
}

function Build-BaselineRestorePayload {
    <#
    .SYNOPSIS
        Turns a captured policy body back into a PUT (settings catalog) or PATCH payload.
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory)][hashtable]$Resource,
        [Parameter(Mandatory)]$Body
    )

    $source = ConvertTo-BaselineHashtable -InputObject $Body
    $payload = [ordered]@{}
    foreach ($k in @($source.Keys)) {
        $key = [string]$k
        if ($script:BaselineRestoreStripKeys -contains $key) { continue }
        if ($key -like '*@odata.context' -or $key -like '*@odata.nextLink' -or $key -like '*@odata.etag' -or $key -like '*@odata.count') { continue }
        $payload[$key] = $source[$k]
    }

    if ($Resource.Uri -like '*configurationPolicies*') {
        $payload['settings'] = @(foreach ($s in @(Get-BaselineWriteValue -Object $source -Name 'settings')) {
            if ($null -eq $s) { continue }
            @{
                '@odata.type'   = '#microsoft.graph.deviceManagementConfigurationSetting'
                settingInstance = (Get-BaselineWriteValue -Object $s -Name 'settingInstance')
            }
        })
        $templateRef = Get-BaselineWriteValue -Object $source -Name 'templateReference'
        $templateId = [string](Get-BaselineWriteValue -Object $templateRef -Name 'templateId')
        if ($templateId) {
            $payload['templateReference'] = @{ templateId = $templateId }
        }
        elseif ($payload.Contains('templateReference')) {
            $payload.Remove('templateReference')
        }
    }
    return $payload
}

function Restore-BaselinePolicySnapshot {
    <#
    .SYNOPSIS
        Puts an overwritten policy back to its captured settings and assignments.
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [Parameter(Mandatory)][hashtable]$Resource,
        [Parameter(Mandatory)][string]$GraphPolicyId,
        [Parameter(Mandatory)]$Snapshot
    )

    $body = Get-BaselineWriteValue -Object $Snapshot -Name 'body'
    if ($null -eq $body) { throw "snapshot for policy '$GraphPolicyId' has no body" }
    $escapedId = [uri]::EscapeDataString($GraphPolicyId)
    $payload = Build-BaselineRestorePayload -Resource $Resource -Body $body
    $method = if ($Resource.Uri -like '*configurationPolicies*') { 'PUT' } else { 'PATCH' }
    $null = Invoke-MgGraphRequest -Method $method -Uri "$($Resource.Uri)/$escapedId" -Body ($payload | ConvertTo-Json -Depth 64 -Compress)

    $assignments = @(ConvertTo-BaselineAssignmentBody -Assignments @(Get-BaselineWriteValue -Object $Snapshot -Name 'assignments'))
    $assignBody = @{ assignments = @($assignments) } | ConvertTo-Json -Depth 20 -Compress
    $null = Invoke-MgGraphRequest -Method POST -Uri "$($Resource.Uri)/$escapedId/assign" -Body $assignBody
    return @($assignments)
}

function Resolve-BaselineDeployedPolicyOrigin {
    <#
    .SYNOPSIS
        Returns 'created', 'overwritten' or 'unknown' for a deployed policy reference.
    .DESCRIPTION
        Records written before T-1000 have no origin; their pilot-deploy actionTaken still says
        'created' or 'updated', but a ring advance replaced it, so those resolve to 'unknown'.
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param($DeployedPolicy)

    $origin = [string](Get-BaselineWriteValue -Object $DeployedPolicy -Name 'origin')
    if ($origin -eq 'created' -or $origin -eq 'overwritten') { return $origin }
    $actionTaken = [string](Get-BaselineWriteValue -Object $DeployedPolicy -Name 'actionTaken')
    if ($actionTaken -eq 'created' -or $actionTaken -eq 'created-alongside') { return 'created' }
    if ($actionTaken -eq 'updated') { return 'overwritten' }
    return 'unknown'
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

        # Per-policy overwrite choice: only these policyKeys may overwrite a live policy of the
        # same name. Every other match is created alongside the live policy (the default).
        [string[]]$OverwritePolicyKeys = @(),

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
                $willOverwrite = $OverwritePolicyKeys -contains $policyKey
                $conflicts.Add([pscustomobject]@{
                    policyKey          = $policyKey
                    settingKey         = $null
                    existingPolicyName = $liveName
                    severity           = if ($willOverwrite) { 'warning' } else { 'info' }
                    message            = if ($willOverwrite) {
                        "Live policy '$liveName' ($liveId) will be OVERWRITTEN. Its settings and $($liveAssigns.Count) assignment(s) are snapshotted first; it keeps its assignments during the rollout and rollback restores the snapshot."
                    }
                    else {
                        "Live policy '$liveName' ($liveId) already exists and is left unchanged. A new baseline policy with the same name will be created alongside it (choose overwrite for this policy to update it in place)."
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

            $overwriteThis = [bool]($existing -and ($OverwritePolicyKeys -contains $policyKey))
            $existingId = if ($existing) { [string](Get-BaselineWriteValue -Object $existing -Name 'id') } else { $null }
            $payload = Build-BaselineGraphPayload -Policy $pol -Resource $resource

            try {
                $snapshot = $null
                $ringAssignments = @($pilotAssignments)
                if ($overwriteThis) {
                    # Full snapshot first. If it cannot be read the policy is not touched.
                    $snapshot = Get-BaselinePolicySnapshot -Resource $resource -GraphPolicyId $existingId
                    $ringAssignments = @(Merge-BaselineAssignment -Original @($snapshot.assignments) -Ring @($pilotAssignments))
                }
                $beforeSnapshots.Add([pscustomobject]@{
                    policyKey     = $policyKey
                    name          = $policyName
                    policyType    = $policyType
                    graphPolicyId = $existingId
                    origin        = if ($overwriteThis) { 'overwritten' } else { 'created' }
                    before        = if ($overwriteThis) { $snapshot } else { $null }
                })

                $bodyJson = $payload | ConvertTo-Json -Depth 25 -Compress
                $graphId = $null
                if ($overwriteThis) {
                    $graphId = $existingId
                    $method = if ($resource.Uri -like '*configurationPolicies*') { 'PUT' } else { 'PATCH' }
                    $null = Invoke-MgGraphRequest -Method $method -Uri "$($resource.Uri)/$([uri]::EscapeDataString($graphId))" -Body $bodyJson
                    $actionTaken = 'updated'
                }
                else {
                    $created = Invoke-MgGraphRequest -Method POST -Uri $resource.Uri -Body $bodyJson
                    $graphId = [string](Get-BaselineWriteValue -Object $created -Name 'id')
                    if (-not $graphId) { throw "Graph did not return an id for the created policy '$policyName'" }
                    $actionTaken = if ($existing) { 'created-alongside' } else { 'created' }
                }

                $assignBody = @{ assignments = @($ringAssignments) } | ConvertTo-Json -Depth 20 -Compress
                $null = Invoke-MgGraphRequest -Method POST -Uri "$($resource.Uri)/$([uri]::EscapeDataString($graphId))/assign" -Body $assignBody

                $labels = @("group:$PilotGroupId")
                if ($overwriteThis) { $labels += "original:$(@($snapshot.assignments).Count)" }
                $afterSnapshots.Add([pscustomobject]@{
                    policyKey     = $policyKey
                    name          = $policyName
                    graphPolicyId = $graphId
                    stage         = 'pilot'
                    assignments   = @($ringAssignments)
                    payload       = $payload
                })
                $deployed.Add([pscustomobject]@{
                    policyKey          = $policyKey
                    name               = $policyName
                    policyType         = $policyType
                    graphPolicyId      = $graphId
                    status             = 'deployed'
                    actionTaken        = $actionTaken
                    origin             = if ($overwriteThis) { 'overwritten' } else { 'created' }
                    existingPolicyId   = $existingId
                    originalSnapshot   = $snapshot
                    rollbackOutcome    = $null
                    assignments        = @($labels)
                    error              = $null
                })
            }
            catch {
                $hasFailure = $true
                $deployed.Add([pscustomobject]@{
                    policyKey        = $policyKey
                    name             = $policyName
                    policyType       = $policyType
                    graphPolicyId    = $null
                    status           = 'failed'
                    actionTaken      = 'failed'
                    origin           = if ($overwriteThis) { 'overwritten' } else { 'created' }
                    existingPolicyId = $existingId
                    originalSnapshot = $null
                    rollbackOutcome  = $null
                    assignments      = @()
                    error            = $_.Exception.Message
                })
            }
        }

        $selectedKeys = @(foreach ($sp in $selectedPolicies) { [string](Get-BaselineWriteValue -Object $sp -Name 'policyKey') })
        foreach ($k in @($OverwritePolicyKeys | Where-Object { $_ -and $selectedKeys -notcontains $_ })) {
            $warnings.Add("overwritePolicyKeys entry '$k' is not one of the selected baseline policies and was ignored.")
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
            $origin = Resolve-BaselineDeployedPolicyOrigin -DeployedPolicy $dp
            $snapshot = Get-BaselineWriteValue -Object $dp -Name 'originalSnapshot'
            $existingId = Get-BaselineWriteValue -Object $dp -Name 'existingPolicyId'
            if (-not $graphId) { continue }
            $resource = Resolve-BaselinePolicyResource -PolicyType $policyType -Format $policyType
            if (-not $resource) { continue }

            try {
                $escapedId = [uri]::EscapeDataString($graphId)
                $before = Invoke-MgGraphRequest -Method GET -Uri "$($resource.Uri)/$escapedId/assignments"
                $beforeSnapshots.Add([pscustomobject]@{ policyKey = $policyKey; graphPolicyId = $graphId; beforeAssignments = $before })

                # An overwritten policy keeps the client's original assignments at every ring.
                $policyAssignments = @($targetAssignments)
                $labels = @($targetLabels)
                if ($origin -eq 'overwritten' -and $snapshot) {
                    $original = @(Get-BaselineWriteValue -Object $snapshot -Name 'assignments')
                    $policyAssignments = @(Merge-BaselineAssignment -Original $original -Ring @($targetAssignments))
                    $labels += "original:$($original.Count)"
                }

                $assignBody = @{ assignments = @($policyAssignments) } | ConvertTo-Json -Depth 20 -Compress
                $null = Invoke-MgGraphRequest -Method POST -Uri "$($resource.Uri)/$escapedId/assign" -Body $assignBody

                $afterSnapshots.Add([pscustomobject]@{ policyKey = $policyKey; graphPolicyId = $graphId; stage = $Stage; assignments = @($policyAssignments) })
                $updated.Add([pscustomobject]@{
                    policyKey        = $policyKey
                    name             = $name
                    policyType       = $policyType
                    graphPolicyId    = $graphId
                    status           = 'deployed'
                    actionTaken      = "assigned-$Stage"
                    origin           = $origin
                    existingPolicyId = $existingId
                    originalSnapshot = $snapshot
                    rollbackOutcome  = $null
                    assignments      = @($labels)
                    error            = $null
                })
            }
            catch {
                $hasFailure = $true
                $updated.Add([pscustomobject]@{
                    policyKey        = $policyKey
                    name             = $name
                    policyType       = $policyType
                    graphPolicyId    = $graphId
                    status           = 'failed'
                    actionTaken      = 'failed'
                    origin           = $origin
                    existingPolicyId = $existingId
                    originalSnapshot = $snapshot
                    rollbackOutcome  = $null
                    assignments      = @()
                    error            = $_.Exception.Message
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

    # ---- ROLLBACK ----
    # created     -> unassign (and delete when deletePolicies=true)
    # overwritten -> restore the pre-overwrite snapshot (settings + assignments); never unassign or delete
    # overwritten without a snapshot -> left in place for manual review; never unassign or delete
    # unknown (recorded before T-1000, origin lost) -> unassign only; never delete
    $rolledBack = [System.Collections.Generic.List[pscustomobject]]::new()
    $beforeSnapshots = [System.Collections.Generic.List[pscustomobject]]::new()
    $afterSnapshots = [System.Collections.Generic.List[pscustomobject]]::new()
    $hasFailure = $false

    foreach ($dp in @($DeployedPolicies)) {
        $graphId = [string](Get-BaselineWriteValue -Object $dp -Name 'graphPolicyId')
        $policyKey = [string](Get-BaselineWriteValue -Object $dp -Name 'policyKey')
        $name = [string](Get-BaselineWriteValue -Object $dp -Name 'name')
        $policyType = [string](Get-BaselineWriteValue -Object $dp -Name 'policyType')
        $origin = Resolve-BaselineDeployedPolicyOrigin -DeployedPolicy $dp
        $snapshot = Get-BaselineWriteValue -Object $dp -Name 'originalSnapshot'
        $existingId = Get-BaselineWriteValue -Object $dp -Name 'existingPolicyId'
        if (-not $graphId) { continue }
        $resource = Resolve-BaselinePolicyResource -PolicyType $policyType -Format $policyType
        if (-not $resource) { continue }

        try {
            $escapedId = [uri]::EscapeDataString($graphId)
            $before = Invoke-MgGraphRequest -Method GET -Uri "$($resource.Uri)/$escapedId/assignments"
            $beforeSnapshots.Add([pscustomobject]@{ policyKey = $policyKey; graphPolicyId = $graphId; origin = $origin; beforeAssignments = $before })

            $finalAssignments = @()
            $labels = @()
            $note = $null
            if ($origin -eq 'overwritten' -and $snapshot) {
                $finalAssignments = @(Restore-BaselinePolicySnapshot -Resource $resource -GraphPolicyId $graphId -Snapshot $snapshot)
                $outcome = 'restored'
                $labels = @("original:$($finalAssignments.Count)")
            }
            elseif ($origin -eq 'overwritten') {
                $outcome = 'left-in-place'
                $note = "No pre-overwrite snapshot was recorded for '$name'; the policy was left unchanged for manual review."
                $warnings.Add($note)
            }
            else {
                $emptyAssign = @{ assignments = @() } | ConvertTo-Json -Compress
                $null = Invoke-MgGraphRequest -Method POST -Uri "$($resource.Uri)/$escapedId/assign" -Body $emptyAssign
                $outcome = 'unassigned'
                if ($DeletePolicies -and $origin -eq 'created') {
                    $null = Invoke-MgGraphRequest -Method DELETE -Uri "$($resource.Uri)/$escapedId"
                    $outcome = 'deleted'
                }
                elseif ($DeletePolicies) {
                    $note = "'$name' was recorded before origin tracking, so it was unassigned but not deleted."
                    $warnings.Add($note)
                }
            }

            $afterSnapshots.Add([pscustomobject]@{ policyKey = $policyKey; graphPolicyId = $graphId; origin = $origin; actionTaken = $outcome; assignments = @($finalAssignments) })
            $rolledBack.Add([pscustomobject]@{
                policyKey        = $policyKey
                name             = $name
                policyType       = $policyType
                graphPolicyId    = $graphId
                status           = 'rolled-back'
                actionTaken      = $outcome
                origin           = $origin
                existingPolicyId = $existingId
                originalSnapshot = $snapshot
                rollbackOutcome  = $outcome
                assignments      = @($labels)
                error            = $note
            })
        }
        catch {
            $hasFailure = $true
            $rolledBack.Add([pscustomobject]@{
                policyKey        = $policyKey
                name             = $name
                policyType       = $policyType
                graphPolicyId    = $graphId
                status           = 'failed'
                actionTaken      = 'failed'
                origin           = $origin
                existingPolicyId = $existingId
                originalSnapshot = $snapshot
                rollbackOutcome  = 'failed'
                assignments      = @()
                error            = $_.Exception.Message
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
