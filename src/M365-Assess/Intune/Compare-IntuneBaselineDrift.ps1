<#
.SYNOPSIS
    Compares a normalised Intune baseline package against live Intune policies and reports drift.
.DESCRIPTION
    Takes the package Import-IntuneBaselinePackage.ps1 produced and the tenant's live
    policies, and classifies every setting as one of:

      Aligned  the live policy carries the baseline value
      Drifted  the live policy carries a different value
      Missing  the setting (or the whole baseline policy) is not deployed
      Extra    the live policy has a setting the baseline does not define

    The live policies are passed in as objects, so this script makes no Graph calls and
    changes nothing. A live policy must be a hashtable or PSCustomObject in Graph's JSON
    shape, which is what Invoke-MgGraphRequest and ConvertFrom-Json return: the raw
    Graph object (a Settings Catalog policy read with $expand=settings, a compliance
    policy, a device configuration profile), the portal worker's
    { id, displayName, body } wrapper, or an already normalised policy from another
    baseline package. Typed Graph SDK model objects (Get-MgBeta* cmdlets) are not
    supported: they keep setting values under AdditionalProperties and are skipped. An
    object that cannot be read is listed in skippedLivePolicies; it does not stop the run.

    Settings are matched by key: the settingDefinitionId path for Settings Catalog
    policies, the property name for compliance and device configuration policies. A
    baseline imported from a Group Policy report is keyed by registry path and policy
    name instead, so it only lines up with another Group Policy-derived policy; compared
    with Intune policies its settings are reported Missing.

    The instances of a group setting collection have no identity, so their keys carry a
    content signature (parent[g:<signature>]/child). An unchanged instance matches
    itself; a changed baseline instance is paired with the live instance that shares the
    most child values, so one changed value is one Drifted row. A live instance with no
    baseline counterpart is reported as Extra rows. Because those keys change with the
    content, map group settings to controls by settingDefinitionId, not by settingKey.

    An ISO 8601 date-time compares equal whether it arrives as a string or as the
    DateTime that Invoke-MgGraphRequest and ConvertFrom-Json make of it.

    Each finding carries the portal's policy-compare vocabulary (path, kind, left,
    right, where left is the baseline and right is the tenant) and the control-finding
    fields (checkId, status, setting, currentValue, recommendedValue, evidence).
    Aligned rows have kind = $null and whole-policy rows have path = $null, so filter
    those out (or use -ExcludeAligned) before treating rows as portal setting diffs.

    Feed the portal's framework rollup from controlFindings, not findings:
    controlFindings has one row per checkId, while findings repeats a checkId on every
    setting mapped to it and the rollup keeps only the first row it sees per check.
.PARAMETER Baseline
    The baseline package object returned by Import-IntuneBaselinePackage.ps1.
.PARAMETER BaselinePath
    Path to a baseline package JSON file written by Import-IntuneBaselinePackage.ps1 -OutputPath.
.PARAMETER LivePolicy
    The tenant's live Intune policies, as objects. An empty collection is valid: every
    baseline setting is then reported Missing.
.PARAMETER MatchBy
    How a baseline policy finds its live counterpart. Name (default) matches on display
    name. BestOverlap also pairs the remaining policies by how many setting keys they share.
.PARAMETER PolicyMap
    Explicit pairing that overrides matching: baseline policyKey or name -> live policy id or name.
    An entry that names a baseline policy or a live policy that does not exist raises a
    warning and is listed in policyMapIssues. A baseline policy whose mapped live policy
    is not found is reported Missing; it is not matched by name instead.
.PARAMETER MinimumOverlap
    For -MatchBy BestOverlap, the share of a baseline policy's setting keys a live policy
    must carry to be paired with it (0.01 to 1).
.PARAMETER CheckIdMap
    Maps a settingKey, settingDefinitionId, or baseline policyKey to a control checkId,
    so findings roll up to a control. The most specific match wins.
.PARAMETER DefaultCheckId
    checkId for findings that -CheckIdMap does not cover.
.PARAMETER ExcludeAligned
    Leave Aligned findings out of the output. Summary counts still include them.
.PARAMETER IncludeUnmatchedLivePolicy
    Report each live policy that matches no baseline policy as one policy-level Extra finding.
.PARAMETER OutputPath
    Optional path to write the drift report as JSON.
.EXAMPLE
    PS> $baseline = .\Intune\Import-IntuneBaselinePackage.ps1 -Path 'C:\Baselines\Windows11-BuildKit-v3.0.1.zip' -SourceKind 'cis-intune-build-kit'
    PS> $page = Invoke-MgGraphRequest -Method GET -Uri '/beta/deviceManagement/configurationPolicies?$expand=settings'
    PS> $live = @($page.value)
    PS> while ($page.'@odata.nextLink') { $page = Invoke-MgGraphRequest -Method GET -Uri $page.'@odata.nextLink'; $live += @($page.value) }
    PS> $drift = .\Intune\Compare-IntuneBaselineDrift.ps1 -Baseline $baseline -LivePolicy $live
    PS> $drift.summary

    Compares a client's Settings Catalog policies with an imported baseline. Graph pages
    its results, so follow @odata.nextLink until it is absent; a policy left on a later
    page would otherwise be reported Missing.
.EXAMPLE
    PS> .\Intune\Compare-IntuneBaselineDrift.ps1 -BaselinePath '.\baseline.json' -LivePolicy $live -MatchBy BestOverlap -ExcludeAligned -OutputPath '.\drift.json'

    Pairs renamed policies by their settings and saves only the findings that need attention.
.EXAMPLE
    PS> .\Intune\Compare-IntuneBaselineDrift.ps1 -Baseline $baseline -LivePolicy $live -DefaultCheckId 'example-baseline-control' | Select-Object -ExpandProperty controlFindings

    Rolls the drift up to one finding per control. 'example-baseline-control' is a
    placeholder; use a checkId from your own control catalog.
#>
[CmdletBinding(DefaultParameterSetName = 'Object')]
[OutputType([PSCustomObject])]
param(
    [Parameter(Mandatory, ParameterSetName = 'Object')]
    [ValidateNotNull()]
    [object]$Baseline,

    [Parameter(Mandatory, ParameterSetName = 'Path')]
    [ValidateNotNullOrEmpty()]
    [string]$BaselinePath,

    [Parameter(Mandatory)]
    [AllowNull()]
    [AllowEmptyCollection()]
    [object[]]$LivePolicy,

    [Parameter()]
    [ValidateSet('Name', 'BestOverlap')]
    [string]$MatchBy = 'Name',

    [Parameter()]
    [hashtable]$PolicyMap = @{},

    [Parameter()]
    [ValidateRange(0.01, 1.0)]
    [double]$MinimumOverlap = 0.6,

    [Parameter()]
    [hashtable]$CheckIdMap = @{},

    [Parameter()]
    [string]$DefaultCheckId = '',

    [Parameter()]
    [switch]$ExcludeAligned,

    [Parameter()]
    [switch]$IncludeUnmatchedLivePolicy,

    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$OutputPath
)

$ErrorActionPreference = 'Stop'

. (Join-Path -Path $PSScriptRoot -ChildPath 'IntuneBaselineHelper.ps1')

function Get-IntuneBaselineNormalName {
    <#
    .SYNOPSIS
        Normalises a policy name for matching: trimmed, single-spaced, lowercase.
    .PARAMETER Name
        The policy display name.
    .EXAMPLE
        Get-IntuneBaselineNormalName -Name '  Example   Policy '
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter()]
        [AllowNull()]
        [AllowEmptyString()]
        [string]$Name
    )

    ("$Name" -replace '\s+', ' ').Trim().ToLowerInvariant()
}

function ConvertTo-IntuneBaselineSettingMap {
    <#
    .SYNOPSIS
        Indexes a policy's normalised settings by settingKey.
    .PARAMETER Settings
        The settings array of a normalised policy (dictionaries or objects).
    .EXAMPLE
        ConvertTo-IntuneBaselineSettingMap -Settings $policy['settings']
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$Settings
    )

    $map = [ordered]@{}
    foreach ($setting in @($Settings).Where({ $null -ne $_ })) {
        $key = [string]$setting.settingKey
        if (-not $key) { continue }
        $map[$key.ToLowerInvariant()] = [PSCustomObject]@{
            settingKey          = $key.ToLowerInvariant()
            settingDefinitionId = $setting.settingDefinitionId
            path                = [string]$setting.path
            valueType           = [string]$setting.valueType
            value               = $setting.value
        }
    }
    $map
}

function Test-IntuneBaselineValueEqual {
    <#
    .SYNOPSIS
        Returns $true when a baseline value and a live value are the same configuration.
    .PARAMETER Expected
        The baseline setting.
    .PARAMETER Observed
        The live setting.
    .EXAMPLE
        Test-IntuneBaselineValueEqual -Expected $baselineSetting -Observed $liveSetting
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter(Mandatory)]
        [object]$Expected,

        [Parameter(Mandatory)]
        [object]$Observed
    )

    # A secret cannot be read back from Graph and a reference only resolves in its own
    # tenant, so presence is all that can be compared.
    $presenceOnly = @('secret', 'reference')
    if ($presenceOnly -contains $Expected.valueType -or $presenceOnly -contains $Observed.valueType) { return $true }

    # Comparable form: an ISO date-time is the same value as a string and as the
    # DateTime that Graph and JSON readers turn it into.
    $left = ConvertTo-IntuneBaselineComparableNode -Node $Expected.value
    $right = ConvertTo-IntuneBaselineComparableNode -Node $Observed.value
    $leftScalar = $null -eq $left -or $left -is [string] -or $left -is [ValueType]
    $rightScalar = $null -eq $right -or $right -is [string] -or $right -is [ValueType]
    if ($leftScalar -and $rightScalar) {
        $leftText = ConvertTo-IntuneBaselineDisplayValue -Value $left
        $rightText = ConvertTo-IntuneBaselineDisplayValue -Value $right
        # Choice option ids are identifiers; Graph does not treat their case as significant.
        if ($Expected.valueType -eq 'choice') { return $leftText -ieq $rightText }
        return $leftText -ceq $rightText
    }
    (ConvertTo-IntuneBaselineCanonicalJson -Node $left) -ceq (ConvertTo-IntuneBaselineCanonicalJson -Node $right)
}

function Get-IntuneBaselineGroupMember {
    <#
    .SYNOPSIS
        Lists the instances of one group setting collection and their settings.
    .PARAMETER Map
        A policy's settings, keyed by settingKey.
    .PARAMETER Prefix
        The collection's key followed by '[g:'.
    .OUTPUTS
        Ordered dictionary: instance token -> (key remainder after the token -> setting).
    .EXAMPLE
        Get-IntuneBaselineGroupMember -Map $policy.settings -Prefix 'example_rules[g:'
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory)]
        [System.Collections.Specialized.OrderedDictionary]$Map,

        [Parameter(Mandatory)]
        [string]$Prefix
    )

    $groups = [ordered]@{}
    foreach ($key in @($Map.get_Keys())) {
        if (-not $key.StartsWith($Prefix, [System.StringComparison]::Ordinal)) { continue }
        $end = $key.IndexOf([char]']', $Prefix.Length)
        if ($end -lt 0) { continue }
        $token = $key.Substring($Prefix.Length, $end - $Prefix.Length)
        if (-not $groups.Contains($token)) { $groups[$token] = [ordered]@{} }
        $groups[$token][$key.Substring($end + 1)] = $Map[$key]
    }
    $groups
}

function Resolve-IntuneBaselineGroupKey {
    <#
    .SYNOPSIS
        Re-keys a live policy's group instances so each lines up with its baseline instance.
    .DESCRIPTION
        A group instance's key holds a signature of its content, so an instance that is
        the same on both sides already has the same keys. An instance that changed has
        a different signature on each side and would otherwise read as one instance
        Missing and another Extra.

        For each collection, the baseline instances and live instances that are left
        without an exact match are paired by how much they share: most child settings
        with an equal value first, then most child keys in common, then ordinal order of
        the two signatures, so the same input always pairs the same way. Instances
        with no child key in common are not paired. A paired live instance takes the
        baseline instance's key, and its children are then compared value by value like
        any other setting.

        Pairing only decides which instance a row is attributed to. It never marks
        anything Aligned: that is still decided per value. When two changed instances
        are equally close the pairing is a best guess, and the rows may be attributed
        to the other instance.

        Collections are handled outermost first, so a collection nested in a re-keyed
        instance is found under its new key.
    .PARAMETER Expected
        The baseline policy's settings, keyed by settingKey.
    .PARAMETER Observed
        The live policy's settings, keyed by settingKey.
    .EXAMPLE
        Resolve-IntuneBaselineGroupKey -Expected $policy.settings -Observed $live.settings
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory)]
        [System.Collections.Specialized.OrderedDictionary]$Expected,

        [Parameter(Mandatory)]
        [System.Collections.Specialized.OrderedDictionary]$Observed
    )

    $containers = [System.Collections.Generic.List[string]]::new()
    $depthKeys = [System.Collections.Generic.List[string]]::new()
    foreach ($setting in $Expected.get_Values()) {
        if ($setting.valueType -ne 'groupCollection') { continue }
        $containers.Add($setting.settingKey)
        $depthKeys.Add(('{0:D6}|{1}' -f $setting.settingKey.Split('/').Count, $setting.settingKey))
    }
    if ($containers.Count -eq 0) { return $Observed }

    $current = $Observed
    foreach ($container in (Get-IntuneBaselineOrdinalSort -Items $containers.ToArray() -Keys $depthKeys.ToArray())) {
        if (-not $current.Contains($container)) { continue }
        $prefix = $container + '[g:'
        $expectedGroups = Get-IntuneBaselineGroupMember -Map $Expected -Prefix $prefix
        $observedGroups = Get-IntuneBaselineGroupMember -Map $current -Prefix $prefix

        $candidates = [System.Collections.Generic.List[object]]::new()
        $rank = [System.Collections.Generic.List[string]]::new()
        foreach ($expectedToken in $expectedGroups.get_Keys()) {
            if ($observedGroups.Contains($expectedToken)) { continue }
            $expectedMembers = $expectedGroups[$expectedToken]
            foreach ($observedToken in $observedGroups.get_Keys()) {
                if ($expectedGroups.Contains($observedToken)) { continue }
                $observedMembers = $observedGroups[$observedToken]
                $sharedKeys = 0
                $sharedValues = 0
                foreach ($member in $expectedMembers.get_Keys()) {
                    if (-not $observedMembers.Contains($member)) { continue }
                    $sharedKeys++
                    if (Test-IntuneBaselineValueEqual -Expected $expectedMembers[$member] -Observed $observedMembers[$member]) { $sharedValues++ }
                }
                if ($sharedKeys -eq 0) { continue }
                $candidates.Add([PSCustomObject]@{ expected = $expectedToken; observed = $observedToken })
                $rank.Add(('{0:D9}|{1:D9}|{2}|{3}' -f (999999999 - $sharedValues), (999999999 - $sharedKeys), $expectedToken, $observedToken))
            }
        }
        if ($candidates.Count -eq 0) { continue }

        $rename = @{}
        $taken = @{}
        foreach ($candidate in (Get-IntuneBaselineOrdinalSort -Items $candidates.ToArray() -Keys $rank.ToArray())) {
            if ($taken.ContainsKey($candidate.expected) -or $rename.ContainsKey($candidate.observed)) { continue }
            $taken[$candidate.expected] = $true
            $rename[$candidate.observed] = $candidate.expected
        }

        $next = [ordered]@{}
        foreach ($key in @($current.get_Keys())) {
            $setting = $current[$key]
            $newKey = $key
            if ($key.StartsWith($prefix, [System.StringComparison]::Ordinal)) {
                $end = $key.IndexOf([char]']', $prefix.Length)
                if ($end -gt 0) {
                    $token = $key.Substring($prefix.Length, $end - $prefix.Length)
                    if ($rename.ContainsKey($token)) { $newKey = $prefix + $rename[$token] + $key.Substring($end) }
                }
            }
            if ($newKey -cne $key) {
                $setting = [PSCustomObject]@{
                    settingKey          = $newKey
                    settingDefinitionId = $setting.settingDefinitionId
                    path                = $setting.path
                    valueType           = $setting.valueType
                    value               = $setting.value
                }
            }
            $next[$newKey] = $setting
        }
        $current = $next
    }
    $current
}

# ------------------------------------------------------------------
# Load and validate the baseline
# ------------------------------------------------------------------
if ($PSCmdlet.ParameterSetName -eq 'Path') {
    if (-not (Test-Path -LiteralPath $BaselinePath -PathType Leaf)) {
        throw "Baseline package file not found: $BaselinePath"
    }
    $baselineNode = ConvertFrom-IntuneBaselineJson -Text (Get-Content -LiteralPath $BaselinePath -Raw -Encoding utf8)
}
else {
    $baselineNode = ConvertTo-IntuneBaselineNode -InputObject $Baseline
}
if ($baselineNode -isnot [System.Collections.IDictionary] -or $baselineNode['policies'] -isnot [array]) {
    throw 'Baseline is not a package produced by Import-IntuneBaselinePackage.ps1 (no policies array).'
}
$baselineSchema = [string]$baselineNode['schemaVersion']
if ($baselineSchema -and $baselineSchema.Split('.')[0] -ne (Get-IntuneBaselineSchemaVersion).Split('.')[0]) {
    throw "Baseline package schema $baselineSchema is not supported by this version (expects $(Get-IntuneBaselineSchemaVersion))."
}

$baselinePolicies = [System.Collections.Generic.List[object]]::new()
foreach ($policy in $baselineNode['policies']) {
    if ($policy -isnot [System.Collections.IDictionary] -or -not [string]$policy['name']) {
        throw 'Baseline package holds a policy without a name.'
    }
    $policyKey = [string]$policy['policyKey']
    if (-not $policyKey) { $policyKey = Get-IntuneBaselinePolicyKey -Name ([string]$policy['name']) }
    $baselinePolicies.Add([PSCustomObject]@{
            policyKey  = $policyKey
            name       = [string]$policy['name']
            policyType = [string]$policy['policyType']
            platform   = [string]$policy['platform']
            settings   = ConvertTo-IntuneBaselineSettingMap -Settings $policy['settings']
        })
}

# ------------------------------------------------------------------
# Normalise the live policies the same way the baseline was normalised
# ------------------------------------------------------------------
$livePolicies = [System.Collections.Generic.List[object]]::new()
$skippedLive = [System.Collections.Generic.List[object]]::new()
$liveIndex = 0
foreach ($raw in @($LivePolicy).Where({ $null -ne $_ })) {
    $label = "LivePolicy[$liveIndex]"
    $liveIndex++
    # One object that cannot be read (too deep, self-referencing, a property getter
    # that throws) is skipped with its reason; the other policies are still compared.
    try {
        $node = ConvertTo-IntuneBaselineNode -InputObject $raw
    }
    catch {
        $skippedLive.Add([PSCustomObject]@{ policy = $label; reason = "unreadable object: $($_.Exception.Message)" })
        continue
    }
    if ($node -isnot [System.Collections.IDictionary]) {
        $skippedLive.Add([PSCustomObject]@{ policy = $label; reason = 'not an object' })
        continue
    }

    $liveId = [string]$node['id']
    $liveName = [string]$node['name']
    if (-not $liveName) { $liveName = [string]$node['displayName'] }
    if ($liveName) { $label = $liveName }

    # Already normalised (a policy from another baseline package).
    $firstSetting = @($node['settings']).Where({ $null -ne $_ }) | Select-Object -First 1
    if ($node['settings'] -is [array] -and $firstSetting -is [System.Collections.IDictionary] -and $firstSetting.Contains('settingKey')) {
        $livePolicies.Add([PSCustomObject]@{
                id         = if ($liveId) { $liveId } else { [string]$node['policyKey'] }
                name       = $liveName
                policyType = [string]$node['policyType']
                platform   = [string]$node['platform']
                settings   = ConvertTo-IntuneBaselineSettingMap -Settings $node['settings']
                matched    = $false
            })
        continue
    }

    # The portal worker wraps the Graph body: { id, displayName, platform, body, assignments }.
    $body = $node
    if ($node['body'] -is [System.Collections.IDictionary] -and -not (Get-IntuneBaselinePolicyFormat -Policy $node)) {
        $body = $node['body']
    }
    try {
        $normalised = ConvertTo-IntuneBaselinePolicy -Policy $body -FallbackName $liveName
    }
    catch {
        $skippedLive.Add([PSCustomObject]@{ policy = $label; reason = $_.Exception.Message })
        continue
    }
    $livePolicies.Add([PSCustomObject]@{
            id         = $liveId
            name       = if ($liveName) { $liveName } else { $normalised['name'] }
            policyType = $normalised['policyType']
            platform   = $normalised['platform']
            settings   = ConvertTo-IntuneBaselineSettingMap -Settings $normalised['settings']
            matched    = $false
        })
}

# ------------------------------------------------------------------
# Pair each baseline policy with a live policy
# ------------------------------------------------------------------
$pairs = @{}   # baseline policyKey -> @{ live; matchedBy }
$policyMapIssues = [System.Collections.Generic.List[object]]::new()
# Baseline policies whose explicit mapping could not be honoured. They are left
# unpaired: the operator named a specific live policy, so pairing with a different one
# by name or overlap would compare against something they did not ask for.
$mapUnresolved = @{}

foreach ($mapKey in @($PolicyMap.Keys)) {
    $named = $baselinePolicies | Where-Object { $_.policyKey -eq [string]$mapKey -or $_.name -eq [string]$mapKey } | Select-Object -First 1
    if (-not $named) {
        $policyMapIssues.Add([PSCustomObject]@{
                baselinePolicy = [string]$mapKey; livePolicy = [string]$PolicyMap[$mapKey]; reason = 'baseline-policy-not-found'
            })
    }
}

foreach ($policy in $baselinePolicies) {
    $mapped = $false
    $target = ''
    if ($PolicyMap.ContainsKey($policy.policyKey)) { $mapped = $true; $target = [string]$PolicyMap[$policy.policyKey] }
    elseif ($PolicyMap.ContainsKey($policy.name)) { $mapped = $true; $target = [string]$PolicyMap[$policy.name] }
    if (-not $mapped) { continue }

    $named = @()
    if ($target) { $named = @($livePolicies | Where-Object { $_.id -eq $target -or $_.name -eq $target }) }
    $live = $named | Where-Object { -not $_.matched } | Select-Object -First 1
    if ($live) {
        $live.matched = $true
        $pairs[$policy.policyKey] = @{ live = $live; matchedBy = 'map' }
        continue
    }
    $reason = 'live-policy-not-found'
    if ($named.Count -gt 0) { $reason = 'live-policy-already-paired' }
    $policyMapIssues.Add([PSCustomObject]@{ baselinePolicy = $policy.policyKey; livePolicy = $target; reason = $reason })
    $mapUnresolved[$policy.policyKey] = $true
}

foreach ($policy in $baselinePolicies) {
    if ($pairs.ContainsKey($policy.policyKey) -or $mapUnresolved.ContainsKey($policy.policyKey)) { continue }
    $wanted = Get-IntuneBaselineNormalName -Name $policy.name
    $live = $livePolicies | Where-Object {
        -not $_.matched -and $_.policyType -eq $policy.policyType -and
        (Get-IntuneBaselineNormalName -Name $_.name) -eq $wanted
    } | Select-Object -First 1
    if ($live) {
        $live.matched = $true
        $pairs[$policy.policyKey] = @{ live = $live; matchedBy = 'name' }
    }
}

if ($MatchBy -eq 'BestOverlap') {
    $candidates = [System.Collections.Generic.List[object]]::new()
    $rank = [System.Collections.Generic.List[string]]::new()
    foreach ($policy in $baselinePolicies) {
        # get_Count()/get_Keys(): a setting key named 'count' or 'keys' would shadow the property.
        $settingTotal = $policy.settings.get_Count()
        if ($pairs.ContainsKey($policy.policyKey) -or $mapUnresolved.ContainsKey($policy.policyKey) -or $settingTotal -eq 0) { continue }
        foreach ($live in $livePolicies) {
            if ($live.matched -or $live.policyType -ne $policy.policyType) { continue }
            $shared = 0
            foreach ($key in $policy.settings.get_Keys()) {
                if ($live.settings.Contains($key)) { $shared++ }
            }
            $score = $shared / $settingTotal
            if ($score -ge $MinimumOverlap) {
                $candidates.Add([PSCustomObject]@{ policy = $policy; live = $live; score = $score })
                # Best score first, then ordinal policy key and live name: the same on every machine.
                $rank.Add(('{0:D7}|{1}|{2}|{3:D9}' -f (1000000 - [int][math]::Round($score * 1000000)), $policy.policyKey, $live.name, $candidates.Count))
            }
        }
    }
    $ranked = Get-IntuneBaselineOrdinalSort -Items $candidates.ToArray() -Keys $rank.ToArray()
    foreach ($candidate in $ranked) {
        if ($candidate.live.matched -or $pairs.ContainsKey($candidate.policy.policyKey)) { continue }
        $candidate.live.matched = $true
        $pairs[$candidate.policy.policyKey] = @{ live = $candidate.live; matchedBy = 'overlap' }
    }
}

# ------------------------------------------------------------------
# Classify every setting
# ------------------------------------------------------------------
$comparedAt = [datetime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ss.fffZ', [cultureinfo]::InvariantCulture)
$baselineSha256 = [string]$baselineNode['sha256']
# A baseline reloaded with ConvertFrom-Json carries importedAt as a DateTime; report it
# in the form the importer wrote, so provenance reads the same either way.
$baselineImportedAt = [string]$baselineNode['importedAt']
[datetimeoffset]$importedAtValue = [datetimeoffset]::MinValue
$assumeUtc = [System.Globalization.DateTimeStyles]::AssumeUniversal
if ($baselineImportedAt -and [datetimeoffset]::TryParse($baselineImportedAt, [cultureinfo]::InvariantCulture, $assumeUtc, [ref]$importedAtValue)) {
    $baselineImportedAt = $importedAtValue.UtcDateTime.ToString('yyyy-MM-ddTHH:mm:ss.fffZ', [cultureinfo]::InvariantCulture)
}
$statusMap = @{ Aligned = 'Pass'; Drifted = 'Fail'; Missing = 'Fail'; Extra = 'Info' }
$kindMap = @{ Aligned = $null; Drifted = 'changed'; Missing = 'removed'; Extra = 'added' }
$collectionMethod = 'Baseline package comparison (Compare-IntuneBaselineDrift)'

function ConvertTo-IntuneBaselineDriftFinding {
    <#
    .SYNOPSIS
        Builds one drift finding in the portal compare and control-finding shape.
    .PARAMETER DriftStatus
        Aligned, Drifted, Missing, or Extra.
    .PARAMETER Scope
        setting, or policy for a whole policy that is missing or unmatched.
    .PARAMETER Policy
        The baseline policy, or $null for an unmatched live policy.
    .PARAMETER Live
        The paired live policy, or $null when the baseline policy is not deployed.
    .PARAMETER Expected
        The baseline setting, when there is one.
    .PARAMETER Observed
        The live setting, when there is one.
    .EXAMPLE
        ConvertTo-IntuneBaselineDriftFinding -DriftStatus 'Drifted' -Scope 'setting' -Policy $policy -Live $live -Expected $a -Observed $b
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory)]
        [ValidateSet('Aligned', 'Drifted', 'Missing', 'Extra')]
        [string]$DriftStatus,

        [Parameter(Mandatory)]
        [ValidateSet('setting', 'policy')]
        [string]$Scope,

        [Parameter()]
        [AllowNull()]
        [object]$Policy,

        [Parameter()]
        [AllowNull()]
        [object]$Live,

        [Parameter()]
        [AllowNull()]
        [object]$Expected,

        [Parameter()]
        [AllowNull()]
        [object]$Observed
    )

    $anySetting = if ($Expected) { $Expected } else { $Observed }
    $anyPolicy = if ($Policy) { $Policy } else { $Live }
    $policyKey = if ($Policy) { $Policy.policyKey } else { $null }
    $settingKey = if ($anySetting) { $anySetting.settingKey } else { $null }
    $definitionId = if ($anySetting) { $anySetting.settingDefinitionId } else { $null }

    $checkId = $DefaultCheckId
    foreach ($candidate in $settingKey, $definitionId, $policyKey) {
        if ($candidate -and $CheckIdMap.ContainsKey([string]$candidate)) {
            $checkId = [string]$CheckIdMap[[string]$candidate]
            break
        }
    }

    $expectedText = if ($Expected) { ConvertTo-IntuneBaselineDisplayValue -Value $Expected.value } else { '' }
    $observedText = if ($Observed) { ConvertTo-IntuneBaselineDisplayValue -Value $Observed.value }
    elseif ($Scope -eq 'policy' -and $DriftStatus -eq 'Extra') { 'Policy present in tenant' }
    elseif ($Live) { 'Not configured' }
    else { 'Policy not deployed' }
    $recommendedText = if ($Expected) { $expectedText }
    elseif ($Scope -eq 'policy' -and $DriftStatus -eq 'Missing') { 'Policy deployed' }
    else { 'Not defined by the baseline' }

    $liveName = if ($Live) { $Live.name } else { $null }
    $remediation = switch ($DriftStatus) {
        'Drifted' { "Set this value in '$liveName' back to the baseline value." }
        'Missing' {
            if ($Live) { "Add this setting to '$liveName' with the baseline value." }
            else { "Deploy the baseline policy '$($Policy.name)' to the tenant." }
        }
        'Extra' { 'Confirm this is intended; the baseline does not define it.' }
        default { '' }
    }
    $presenceOnly = $anySetting -and @('secret', 'reference') -contains $anySetting.valueType
    $settingLabel = if ($Scope -eq 'policy') { $anyPolicy.name }
    else { '{0} / {1}' -f $anyPolicy.name, $(if ($definitionId) { $definitionId } else { $settingKey }) }

    # Plain assignments, not `x = if (...) { $value }`: an `if` used as a value unrolls
    # its output, which turns a one-item collection into its item and an empty one
    # into $null. left/right must keep the shape recommendedValue/currentValue describe.
    $leftValue = $null
    $rightValue = $null
    if ($Expected) { $leftValue = $Expected.value }
    if ($Observed) { $rightValue = $Observed.value }

    [PSCustomObject]@{
        driftStatus         = $DriftStatus
        scope               = $Scope
        policyKey           = $policyKey
        baselinePolicyName  = if ($Policy) { $Policy.name } else { $null }
        livePolicyId        = if ($Live) { $Live.id } else { $null }
        livePolicyName      = $liveName
        policyType          = $anyPolicy.policyType
        platform            = $anyPolicy.platform
        settingKey          = $settingKey
        settingDefinitionId = $definitionId
        # Portal policy-compare vocabulary: left is the baseline, right is the tenant.
        path                = if ($anySetting) { $anySetting.path } else { $null }
        kind                = $kindMap[$DriftStatus]
        left                = $leftValue
        right               = $rightValue
        # Control-finding fields.
        checkId             = $checkId
        status              = $statusMap[$DriftStatus]
        setting             = $settingLabel
        currentValue        = $observedText
        recommendedValue    = $recommendedText
        category            = 'Intune Baseline'
        source              = 'intune'
        collector           = 'IntuneBaselineDrift'
        severity            = $null
        remediationMode     = 'manual'
        remediation         = $remediation
        collectedAt         = $comparedAt
        evidence            = [PSCustomObject]@{
            observedValue    = $observedText
            expectedValue    = $recommendedText
            source           = if ($Live -and $Live.id) { "Intune policy $($Live.id)" } else { 'Intune' }
            timestamp        = $comparedAt
            collectionMethod = $collectionMethod
            limitations      = if ($presenceOnly) { 'Secrets and tenant-specific references cannot be compared by value; only presence is checked.' } else { $null }
            raw              = [PSCustomObject]@{
                baselineSha256 = $baselineSha256
                valueType      = if ($anySetting) { $anySetting.valueType } else { $null }
            }
        }
    }
}

$findings = [System.Collections.Generic.List[object]]::new()
$policyRows = [System.Collections.Generic.List[object]]::new()

foreach ($policy in $baselinePolicies) {
    $counts = @{ Aligned = 0; Drifted = 0; Missing = 0; Extra = 0 }
    $pair = $pairs[$policy.policyKey]
    $live = if ($pair) { $pair.live } else { $null }

    if (-not $live) {
        $findings.Add((ConvertTo-IntuneBaselineDriftFinding -DriftStatus 'Missing' -Scope 'policy' -Policy $policy))
    }
    # Line the live policy's group instances up with the baseline's before matching by key.
    $liveSettings = $null
    if ($live) { $liveSettings = Resolve-IntuneBaselineGroupKey -Expected $policy.settings -Observed $live.settings }

    foreach ($key in @($policy.settings.get_Keys())) {
        $expected = $policy.settings[$key]
        $observed = $null
        if ($null -ne $liveSettings -and $liveSettings.Contains($key)) { $observed = $liveSettings[$key] }
        $driftStatus = if (-not $observed) { 'Missing' }
        elseif (Test-IntuneBaselineValueEqual -Expected $expected -Observed $observed) { 'Aligned' }
        else { 'Drifted' }
        $counts[$driftStatus]++
        $finding = @{ DriftStatus = $driftStatus; Scope = 'setting'; Policy = $policy; Live = $live; Expected = $expected; Observed = $observed }
        $findings.Add((ConvertTo-IntuneBaselineDriftFinding @finding))
    }
    if ($null -ne $liveSettings) {
        foreach ($key in @($liveSettings.get_Keys())) {
            if ($policy.settings.Contains($key)) { continue }
            $counts['Extra']++
            $finding = @{ DriftStatus = 'Extra'; Scope = 'setting'; Policy = $policy; Live = $live; Observed = $liveSettings[$key] }
            $findings.Add((ConvertTo-IntuneBaselineDriftFinding @finding))
        }
    }

    $policyStatus = if (-not $live) { 'Missing' }
    elseif ($counts['Drifted'] + $counts['Missing'] -gt 0) { 'Drifted' }
    else { 'Aligned' }
    $policyRows.Add([PSCustomObject]@{
            policyKey          = $policy.policyKey
            baselinePolicyName = $policy.name
            policyType         = $policy.policyType
            platform           = $policy.platform
            livePolicyId       = if ($live) { $live.id } else { $null }
            livePolicyName     = if ($live) { $live.name } else { $null }
            matchedBy          = if ($pair) { $pair.matchedBy } else { $null }
            status             = $policyStatus
            aligned            = $counts['Aligned']
            drifted            = $counts['Drifted']
            missing            = $counts['Missing']
            extra              = $counts['Extra']
        })
}

$unmatchedLive = @($livePolicies | Where-Object { -not $_.matched })
if ($IncludeUnmatchedLivePolicy) {
    foreach ($live in $unmatchedLive) {
        $findings.Add((ConvertTo-IntuneBaselineDriftFinding -DriftStatus 'Extra' -Scope 'policy' -Live $live))
    }
}

# ------------------------------------------------------------------
# Summaries
# ------------------------------------------------------------------
$settingFindings = @($findings | Where-Object { $_.scope -eq 'setting' })
$total = @{ Aligned = 0; Drifted = 0; Missing = 0; Extra = 0 }
foreach ($finding in $settingFindings) { $total[$finding.driftStatus]++ }
$policiesMissing = @($policyRows | Where-Object { $_.status -eq 'Missing' }).Count

$controlFindings = [System.Collections.Generic.List[object]]::new()
$byCheck = [ordered]@{}
foreach ($finding in $settingFindings) {
    if (-not $finding.checkId) { continue }
    if (-not $byCheck.Contains($finding.checkId)) {
        $byCheck[$finding.checkId] = @{ Aligned = 0; Drifted = 0; Missing = 0; Extra = 0 }
    }
    $byCheck[$finding.checkId][$finding.driftStatus]++
}
foreach ($checkId in $byCheck.Keys) {
    $counts = $byCheck[$checkId]
    $failing = $counts['Drifted'] + $counts['Missing']
    $controlStatus = if ($failing -gt 0) { 'Fail' }
    elseif ($counts['Aligned'] -gt 0) { 'Pass' }
    else { 'Info' }
    $currentValue = '{0} aligned, {1} drifted, {2} missing, {3} extra' -f $counts['Aligned'], $counts['Drifted'], $counts['Missing'], $counts['Extra']
    $controlFindings.Add([PSCustomObject]@{
            checkId          = $checkId
            status           = $controlStatus
            setting          = 'Intune baseline drift'
            currentValue     = $currentValue
            recommendedValue = 'All baseline settings aligned'
            category         = 'Intune Baseline'
            source           = 'intune'
            collector        = 'IntuneBaselineDrift'
            severity         = $null
            remediationMode  = 'manual'
            collectedAt      = $comparedAt
            evidence         = [PSCustomObject]@{
                observedValue    = $currentValue
                expectedValue    = 'All baseline settings aligned'
                source           = 'Intune'
                timestamp        = $comparedAt
                collectionMethod = $collectionMethod
                raw              = [PSCustomObject]@{ baselineSha256 = $baselineSha256 }
            }
        })
}

$outputFindings = @($findings)
if ($ExcludeAligned) { $outputFindings = @($findings | Where-Object { $_.driftStatus -ne 'Aligned' }) }

$report = [PSCustomObject]@{
    schemaVersion       = Get-IntuneBaselineSchemaVersion
    comparedAt          = $comparedAt
    baseline            = [PSCustomObject]@{
        name             = [string]$baselineNode['name']
        sourceKind       = [string]$baselineNode['sourceKind']
        benchmarkVersion = [string]$baselineNode['benchmarkVersion']
        sha256           = $baselineSha256
        importedAt       = $baselineImportedAt
        policyCount      = $baselinePolicies.Count
    }
    matchBy             = $MatchBy
    summary             = [PSCustomObject]@{
        aligned               = $total['Aligned']
        drifted               = $total['Drifted']
        missing               = $total['Missing']
        extra                 = $total['Extra']
        policiesCompared      = $baselinePolicies.Count - $policiesMissing
        policiesMissing       = $policiesMissing
        livePoliciesUnmatched = $unmatchedLive.Count
        identical             = ($total['Drifted'] + $total['Missing'] + $total['Extra']) -eq 0
    }
    policies            = @($policyRows)
    findings            = @($outputFindings)
    controlFindings     = @($controlFindings)
    skippedLivePolicies = @($skippedLive)
    policyMapIssues     = @($policyMapIssues)
}

foreach ($skip in $skippedLive) {
    Write-Warning "Live policy '$($skip.policy)' was not compared: $($skip.reason)"
}
foreach ($issue in $policyMapIssues) {
    if ($issue.reason -eq 'baseline-policy-not-found') {
        Write-Warning "-PolicyMap names baseline policy '$($issue.baselinePolicy)', which is not in the baseline package; the entry was ignored."
    }
    else {
        Write-Warning "-PolicyMap pairs baseline policy '$($issue.baselinePolicy)' with live policy '$($issue.livePolicy)', which could not be used ($($issue.reason)); the baseline policy is reported Missing and was not matched by name."
    }
}
Write-Verbose ("Compared {0} baseline policies: {1} aligned, {2} drifted, {3} missing, {4} extra settings." -f $baselinePolicies.Count, $total['Aligned'], $total['Drifted'], $total['Missing'], $total['Extra'])

if ($OutputPath) {
    $report | ConvertTo-Json -Depth 100 | Set-Content -LiteralPath $OutputPath -Encoding utf8
    Write-Output "Wrote drift report ($($total['Drifted']) drifted, $($total['Missing']) missing, $($total['Extra']) extra) to $OutputPath"
}
else {
    Write-Output $report
}
