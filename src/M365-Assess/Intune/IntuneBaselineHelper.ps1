<#
.SYNOPSIS
    Shared helpers for the Intune baseline package importer and drift comparer.
.DESCRIPTION
    Provides the parsing, tenant-data stripping, normalisation, and hashing functions
    used by Import-IntuneBaselinePackage.ps1 and Compare-IntuneBaselineDrift.ps1
    (EPIC-044). Everything here is pure: no Graph calls, no file writes.

    Benchmark content is licensed, so nothing in this file carries benchmark settings
    or prose. The functions only understand the *shape* of the supported exports:

      - Intune Settings Catalog policies (deviceManagementConfigurationPolicy)
      - Endpoint security intents (settingsDelta)
      - Compliance policies and legacy device configuration profiles (flat properties)
      - Group Policy report XML (gpreport.xml), as shipped in GPO baseline packages

    Dot-source this file from a script in the same folder:
        . (Join-Path -Path $PSScriptRoot -ChildPath 'IntuneBaselineHelper.ps1')
#>

function Get-IntuneBaselineSchemaVersion {
    <#
    .SYNOPSIS
        Returns the schema version of the normalised baseline package and drift report.
    .EXAMPLE
        Get-IntuneBaselineSchemaVersion
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param()

    '1.0.0'
}

function Get-IntuneBaselineSha256 {
    <#
    .SYNOPSIS
        Returns the lowercase hex SHA-256 of a byte array or of a UTF-8 string.
    .PARAMETER Bytes
        Bytes to hash.
    .PARAMETER Text
        Text to hash as UTF-8 (no BOM).
    .EXAMPLE
        Get-IntuneBaselineSha256 -Text 'abc'
    #>
    [CmdletBinding(DefaultParameterSetName = 'Bytes')]
    [OutputType([string])]
    param(
        [Parameter(Mandatory, ParameterSetName = 'Bytes')]
        [AllowEmptyCollection()]
        [byte[]]$Bytes,

        [Parameter(Mandatory, ParameterSetName = 'Text')]
        [AllowEmptyString()]
        [string]$Text
    )

    $data = $Bytes
    if ($PSCmdlet.ParameterSetName -eq 'Text') {
        $data = [System.Text.UTF8Encoding]::new($false).GetBytes($Text)
    }
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $hash = $sha.ComputeHash([byte[]]$data)
    }
    finally {
        $sha.Dispose()
    }
    [System.BitConverter]::ToString($hash).Replace('-', '').ToLowerInvariant()
}

function ConvertFrom-IntuneBaselineJsonElement {
    <#
    .SYNOPSIS
        Converts a System.Text.Json element into ordered dictionaries, arrays, and scalars.
    .DESCRIPTION
        ConvertFrom-Json rewrites date-looking strings as DateTime, which would change a
        policy's values and its hash. Walking the JsonElement keeps every string verbatim.
    .PARAMETER Element
        The JSON element to convert.
    .EXAMPLE
        ConvertFrom-IntuneBaselineJsonElement -Element $document.RootElement
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [System.Text.Json.JsonElement]$Element
    )

    $kind = $Element.ValueKind
    if ($kind -eq [System.Text.Json.JsonValueKind]::Object) {
        $map = [ordered]@{}
        foreach ($property in $Element.EnumerateObject()) {
            $map[[string]$property.Name] = ConvertFrom-IntuneBaselineJsonElement -Element $property.Value
        }
        return $map
    }
    if ($kind -eq [System.Text.Json.JsonValueKind]::Array) {
        $items = [System.Collections.Generic.List[object]]::new()
        foreach ($item in $Element.EnumerateArray()) {
            $items.Add((ConvertFrom-IntuneBaselineJsonElement -Element $item))
        }
        return , $items.ToArray()
    }
    if ($kind -eq [System.Text.Json.JsonValueKind]::String) { return $Element.GetString() }
    if ($kind -eq [System.Text.Json.JsonValueKind]::Number) {
        [long]$whole = 0
        if ($Element.TryGetInt64([ref]$whole)) { return $whole }
        return $Element.GetDouble()
    }
    if ($kind -eq [System.Text.Json.JsonValueKind]::True) { return $true }
    if ($kind -eq [System.Text.Json.JsonValueKind]::False) { return $false }
    return $null
}

function ConvertFrom-IntuneBaselineJson {
    <#
    .SYNOPSIS
        Parses JSON text into ordered dictionaries, arrays, and scalars.
    .PARAMETER Text
        The JSON document text.
    .EXAMPLE
        ConvertFrom-IntuneBaselineJson -Text '{"name":"Example"}'
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [AllowEmptyString()]
        [string]$Text
    )

    $options = [System.Text.Json.JsonDocumentOptions]::new()
    $options.AllowTrailingCommas = $true
    $options.CommentHandling = [System.Text.Json.JsonCommentHandling]::Skip
    $options.MaxDepth = 64

    $document = [System.Text.Json.JsonDocument]::Parse($Text, $options)
    try {
        ConvertFrom-IntuneBaselineJsonElement -Element $document.RootElement
    }
    finally {
        $document.Dispose()
    }
}

function ConvertTo-IntuneBaselineNode {
    <#
    .SYNOPSIS
        Normalises any PowerShell object graph into ordered dictionaries, arrays, and scalars.
    .DESCRIPTION
        Live policies arrive as hashtables (Invoke-MgGraphRequest), PSCustomObjects
        (ConvertFrom-Json), or SDK objects. This gives the rest of the helper one shape
        to work with, the same shape ConvertFrom-IntuneBaselineJson produces.
    .PARAMETER InputObject
        The object to normalise.
    .PARAMETER Depth
        Current nesting depth; callers leave this at the default.
    .EXAMPLE
        ConvertTo-IntuneBaselineNode -InputObject $policy
    #>
    [CmdletBinding()]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$InputObject,

        [Parameter()]
        [int]$Depth = 0
    )

    if ($Depth -gt 64) { throw 'Object nesting exceeds 64 levels.' }
    if ($null -eq $InputObject) { return $null }
    if ($InputObject -is [string] -or $InputObject -is [bool]) { return $InputObject }
    if ($InputObject -is [datetime]) { return $InputObject.ToUniversalTime().ToString('o') }
    if ($InputObject -is [datetimeoffset]) { return $InputObject.UtcDateTime.ToString('o') }
    if ($InputObject -is [guid]) { return $InputObject.ToString() }
    if ($InputObject -is [enum]) { return $InputObject.ToString() }
    if ($InputObject -is [char]) { return [string]$InputObject }
    if ($InputObject -is [ValueType]) { return $InputObject }

    if ($InputObject -is [System.Collections.IDictionary]) {
        $map = [ordered]@{}
        foreach ($key in @($InputObject.Keys)) {
            $map[[string]$key] = ConvertTo-IntuneBaselineNode -InputObject $InputObject[$key] -Depth ($Depth + 1)
        }
        return $map
    }
    if ($InputObject -is [System.Collections.IEnumerable]) {
        $items = [System.Collections.Generic.List[object]]::new()
        foreach ($item in $InputObject) {
            $items.Add((ConvertTo-IntuneBaselineNode -InputObject $item -Depth ($Depth + 1)))
        }
        return , $items.ToArray()
    }

    $map = [ordered]@{}
    foreach ($property in $InputObject.PSObject.Properties) {
        if ($property.MemberType -notin 'NoteProperty', 'Property') { continue }
        $map[[string]$property.Name] = ConvertTo-IntuneBaselineNode -InputObject $property.Value -Depth ($Depth + 1)
    }
    return $map
}

function Get-IntuneBaselineSortedNode {
    <#
    .SYNOPSIS
        Returns a copy of a node with every dictionary's keys in ordinal order.
    .PARAMETER Node
        A node produced by ConvertFrom-IntuneBaselineJson or ConvertTo-IntuneBaselineNode.
    .EXAMPLE
        Get-IntuneBaselineSortedNode -Node $policy
    #>
    [CmdletBinding()]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$Node
    )

    if ($Node -is [System.Collections.IDictionary]) {
        $keys = [string[]]@($Node.Keys)
        [array]::Sort($keys, [System.StringComparer]::Ordinal)
        $sorted = [ordered]@{}
        foreach ($key in $keys) {
            $sorted[$key] = Get-IntuneBaselineSortedNode -Node $Node[$key]
        }
        return $sorted
    }
    if ($Node -is [array]) {
        $items = [System.Collections.Generic.List[object]]::new()
        foreach ($item in $Node) {
            $items.Add((Get-IntuneBaselineSortedNode -Node $item))
        }
        return , $items.ToArray()
    }
    return $Node
}

function ConvertTo-IntuneBaselineCanonicalJson {
    <#
    .SYNOPSIS
        Serialises a node to compact JSON with sorted keys, for hashing and value comparison.
    .PARAMETER Node
        The node to serialise.
    .EXAMPLE
        ConvertTo-IntuneBaselineCanonicalJson -Node $policy.policyJson
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$Node
    )

    if ($null -eq $Node) { return 'null' }
    $sorted = Get-IntuneBaselineSortedNode -Node $Node
    ConvertTo-Json -InputObject $sorted -Depth 100 -Compress
}

function ConvertTo-IntuneBaselineDisplayValue {
    <#
    .SYNOPSIS
        Renders a setting value as a short string for finding text.
    .PARAMETER Value
        The setting value.
    .EXAMPLE
        ConvertTo-IntuneBaselineDisplayValue -Value $setting.value
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$Value
    )

    if ($null -eq $Value) { return '' }
    if ($Value -is [string]) { return $Value }
    if ($Value -is [bool]) { return $Value.ToString().ToLowerInvariant() }
    if ($Value -is [ValueType]) { return [string]$Value }
    ConvertTo-IntuneBaselineCanonicalJson -Node $Value
}

function Get-IntuneBaselinePolicyKey {
    <#
    .SYNOPSIS
        Builds a stable, lowercase slug for a policy name.
    .PARAMETER Name
        The policy display name.
    .EXAMPLE
        Get-IntuneBaselinePolicyKey -Name 'Example Baseline - Device Lock'
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter()]
        [AllowEmptyString()]
        [string]$Name
    )

    $slug = ($Name.ToLowerInvariant() -replace '[^a-z0-9]+', '-').Trim('-')
    if ($slug.Length -gt 80) { $slug = $slug.Substring(0, 80).Trim('-') }
    if (-not $slug) { $slug = 'policy' }
    $slug
}

function Remove-IntuneBaselineTenantData {
    <#
    .SYNOPSIS
        Returns a copy of a policy body with tenant-specific identifiers and assignments removed.
    .DESCRIPTION
        A baseline has to be portable between tenants, so this drops everything Graph
        stamps on an object in one tenant: ids, timestamps, assignments, scope tags, and
        OData annotations other than @odata.type. Values that only resolve inside the
        source tenant (reusable-setting references, secrets, notification templates) are
        blanked and counted so the caller can warn about them.
    .PARAMETER Node
        The policy body (or a nested part of it).
    .PARAMETER Stats
        Hashtable that receives the counts of what was removed.
    .PARAMETER TopLevel
        Set for the policy object itself; top-level-only fields are removed there.
    .EXAMPLE
        $stats = @{}
        $clean = Remove-IntuneBaselineTenantData -Node $policy -Stats $stats -TopLevel
    #>
    [CmdletBinding()]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$Node,

        [Parameter(Mandatory)]
        [hashtable]$Stats,

        [Parameter()]
        [switch]$TopLevel
    )

    $anyDepth = @('id', 'createdDateTime', 'lastModifiedDateTime', 'modifiedDateTime')
    $topOnly = @(
        'assignments', 'roleScopeTagIds', 'settingCount', 'creationSource', 'isAssigned',
        'priorityMetaData', 'version', 'supportsScopeTags'
    )

    if ($Node -is [System.Collections.IDictionary]) {
        $odataType = [string]$Node['@odata.type']
        $clean = [ordered]@{}
        foreach ($key in @($Node.Keys)) {
            $name = [string]$key
            $value = $Node[$name]

            if ($name -match '@odata\.' -and $name -ne '@odata.type') { continue }
            if ($anyDepth -contains $name) {
                $Stats['identifiers'] = [int]$Stats['identifiers'] + 1
                continue
            }
            if ($TopLevel -and $topOnly -contains $name) {
                if ($name -eq 'assignments') {
                    $Stats['assignments'] = [int]$Stats['assignments'] + @($value).Where({ $null -ne $_ }).Count
                }
                elseif ($name -eq 'roleScopeTagIds') {
                    $Stats['scopeTags'] = [int]$Stats['scopeTags'] + @($value).Where({ $null -ne $_ }).Count
                }
                continue
            }
            if ($name -eq 'notificationTemplateId') {
                $clean[$name] = '00000000-0000-0000-0000-000000000000'
                $Stats['tenantReferences'] = [int]$Stats['tenantReferences'] + 1
                continue
            }
            if ($name -eq 'notificationMessageCCList') {
                $clean[$name] = @()
                continue
            }
            if ($name -eq 'value' -and $odataType -eq '#microsoft.graph.deviceManagementConfigurationReferenceSettingValue') {
                $clean[$name] = ''
                $Stats['tenantReferences'] = [int]$Stats['tenantReferences'] + 1
                continue
            }
            if ($name -eq 'value' -and $odataType -eq '#microsoft.graph.deviceManagementConfigurationSecretSettingValue') {
                $clean[$name] = ''
                $Stats['secrets'] = [int]$Stats['secrets'] + 1
                continue
            }
            if ($name -eq 'valueState' -and $odataType -eq '#microsoft.graph.deviceManagementConfigurationSecretSettingValue') {
                # An encrypted token only decrypts in the source tenant.
                $clean[$name] = 'notEncrypted'
                continue
            }
            $clean[$name] = Remove-IntuneBaselineTenantData -Node $value -Stats $Stats
        }
        return $clean
    }
    if ($Node -is [array]) {
        $items = [System.Collections.Generic.List[object]]::new()
        foreach ($item in $Node) {
            $items.Add((Remove-IntuneBaselineTenantData -Node $item -Stats $Stats))
        }
        return , $items.ToArray()
    }
    return $Node
}

function Get-IntuneBaselinePolicyFormat {
    <#
    .SYNOPSIS
        Identifies which supported export shape a policy object has.
    .PARAMETER Policy
        The policy node.
    .OUTPUTS
        settingsCatalog, endpointSecurityIntent, compliancePolicy, deviceConfiguration, or
        $null when the object is not a recognised policy.
    .EXAMPLE
        Get-IntuneBaselinePolicyFormat -Policy $node
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$Policy
    )

    if ($Policy -isnot [System.Collections.IDictionary]) { return $null }

    $odataType = [string]$Policy['@odata.type']
    if ($Policy.Contains('settingsDelta') -and $Policy['settingsDelta'] -is [array]) {
        return 'endpointSecurityIntent'
    }
    if ($Policy.Contains('settings') -and $Policy['settings'] -is [array]) {
        $settings = $Policy['settings']
        $hasInstance = @($settings | Where-Object {
                $_ -is [System.Collections.IDictionary] -and $_.Contains('settingInstance')
            }).Count -gt 0
        $looksLikeCatalog = $Policy.Contains('platforms') -and $Policy.Contains('technologies')
        if ($hasInstance -or $looksLikeCatalog -or $odataType -eq '#microsoft.graph.deviceManagementConfigurationPolicy') {
            return 'settingsCatalog'
        }
    }
    if ($odataType -match '^#microsoft\.graph\.[A-Za-z0-9]+CompliancePolicy$') { return 'compliancePolicy' }
    if ($odataType -match '^#microsoft\.graph\.[A-Za-z0-9]+Configuration$') { return 'deviceConfiguration' }
    return $null
}

function Get-IntuneBaselinePlatform {
    <#
    .SYNOPSIS
        Derives the platform label for a policy.
    .PARAMETER Policy
        The policy node.
    .EXAMPLE
        Get-IntuneBaselinePlatform -Policy $node
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [System.Collections.IDictionary]$Policy
    )

    $platforms = [string]$Policy['platforms']
    if ($platforms) { return $platforms }

    $odataType = [string]$Policy['@odata.type']
    switch -Regex ($odataType) {
        'windows81' { return 'windows81' }
        'windows' { return 'windows10' }
        'macOS' { return 'macOS' }
        'ios' { return 'iOS' }
        'android' { return 'android' }
    }
    'unknown'
}

function Add-IntuneBaselineSetting {
    <#
    .SYNOPSIS
        Appends one normalised leaf setting to a list, keeping setting keys unique.
    .PARAMETER Map
        The ordered dictionary (settingKey -> setting) that collects the policy's settings.
    .PARAMETER Key
        The setting key (definition-id path).
    .PARAMETER DefinitionId
        The leaf settingDefinitionId, when the format has one.
    .PARAMETER Path
        The JSON path of the value inside the policy body.
    .PARAMETER ValueType
        choice, simple, simpleCollection, choiceCollection, groupCollection, secret,
        reference, intent, property, or a GPO value type.
    .PARAMETER Value
        The setting value.
    .EXAMPLE
        Add-IntuneBaselineSetting -Map $map -Key 'a' -DefinitionId 'a' -Path 'p' -ValueType 'simple' -Value 1
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [System.Collections.Specialized.OrderedDictionary]$Map,

        [Parameter(Mandatory)]
        [string]$Key,

        [Parameter()]
        [AllowNull()]
        [AllowEmptyString()]
        [string]$DefinitionId,

        [Parameter(Mandatory)]
        [string]$Path,

        [Parameter(Mandatory)]
        [string]$ValueType,

        [Parameter()]
        [AllowNull()]
        [object]$Value
    )

    $unique = $Key.ToLowerInvariant()
    $suffix = 2
    while ($Map.Contains($unique)) {
        $unique = '{0}#{1}' -f $Key.ToLowerInvariant(), $suffix
        $suffix++
    }
    $Map[$unique] = [PSCustomObject]@{
        settingKey          = $unique
        settingDefinitionId = if ($DefinitionId) { $DefinitionId } else { $null }
        path                = $Path
        valueType           = $ValueType
        value               = $Value
    }
}

function Add-IntuneBaselineSettingChild {
    <#
    .SYNOPSIS
        Flattens the child settingInstances of a Settings Catalog container value.
    .PARAMETER Children
        The children array of a choice or group value; may be null or empty.
    .PARAMETER ParentKey
        The setting key of the container.
    .PARAMETER Path
        The JSON path of the children array inside the policy body.
    .PARAMETER Map
        The ordered dictionary that collects the policy's settings.
    .EXAMPLE
        Add-IntuneBaselineSettingChild -Children $choice['children'] -ParentKey $key -Path $path -Map $map
    #>
    [CmdletBinding()]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$Children,

        [Parameter(Mandatory)]
        [string]$ParentKey,

        [Parameter(Mandatory)]
        [string]$Path,

        [Parameter(Mandatory)]
        [System.Collections.Specialized.OrderedDictionary]$Map
    )

    foreach ($child in @($Children).Where({ $null -ne $_ })) {
        if ($child -isnot [System.Collections.IDictionary]) { throw "$Path holds a child that is not an object." }
        $segment = '{0}[settingDefinitionId={1}]' -f $Path, [string]$child['settingDefinitionId']
        Add-IntuneBaselineSettingInstance -Instance $child -ParentKey $ParentKey -Path $segment -Map $Map
    }
}

function Add-IntuneBaselineSettingInstance {
    <#
    .SYNOPSIS
        Flattens one Settings Catalog settingInstance (and its children) into leaf settings.
    .PARAMETER Instance
        The settingInstance node.
    .PARAMETER ParentKey
        The setting key of the parent instance, for child settings.
    .PARAMETER Path
        The JSON path of this instance inside the policy body.
    .PARAMETER Map
        The ordered dictionary that collects the policy's settings.
    .EXAMPLE
        Add-IntuneBaselineSettingInstance -Instance $instance -Path 'settings[0].settingInstance' -Map $map
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [System.Collections.IDictionary]$Instance,

        [Parameter()]
        [AllowEmptyString()]
        [string]$ParentKey = '',

        [Parameter(Mandatory)]
        [string]$Path,

        [Parameter(Mandatory)]
        [System.Collections.Specialized.OrderedDictionary]$Map
    )

    $definitionId = [string]$Instance['settingDefinitionId']
    if (-not $definitionId) { throw "$Path has no settingDefinitionId." }
    $key = if ($ParentKey) { "$ParentKey/$definitionId" } else { $definitionId }

    if ($Instance['choiceSettingValue'] -is [System.Collections.IDictionary]) {
        $choice = $Instance['choiceSettingValue']
        $add = @{
            Map = $Map; Key = $key; DefinitionId = $definitionId; ValueType = 'choice'
            Path = "$Path.choiceSettingValue.value"; Value = [string]$choice['value']
        }
        Add-IntuneBaselineSetting @add
        Add-IntuneBaselineSettingChild -Children $choice['children'] -ParentKey $key -Path "$Path.choiceSettingValue.children" -Map $Map
        return
    }
    if ($Instance['simpleSettingValue'] -is [System.Collections.IDictionary]) {
        $simple = $Instance['simpleSettingValue']
        # Secrets cannot be read back and references only resolve in one tenant, so
        # neither has a value that can be compared; only their presence is recorded.
        $simpleType = [string]$simple['@odata.type']
        $valueType = 'simple'
        $value = $simple['value']
        if ($simpleType -eq '#microsoft.graph.deviceManagementConfigurationSecretSettingValue') {
            $valueType = 'secret'
            $value = '[secret]'
        }
        elseif ($simpleType -eq '#microsoft.graph.deviceManagementConfigurationReferenceSettingValue') {
            $valueType = 'reference'
            $value = '[tenant-reference]'
        }
        $add = @{
            Map = $Map; Key = $key; DefinitionId = $definitionId
            Path = "$Path.simpleSettingValue.value"; ValueType = $valueType; Value = $value
        }
        Add-IntuneBaselineSetting @add
        return
    }
    if ($Instance['simpleSettingCollectionValue'] -is [array]) {
        $values = @($Instance['simpleSettingCollectionValue'] | ForEach-Object {
                if ($_ -is [System.Collections.IDictionary]) { $_['value'] } else { $_ }
            } | Sort-Object -Property { [string]$_ })
        $add = @{
            Map = $Map; Key = $key; DefinitionId = $definitionId; ValueType = 'simpleCollection'
            Path = "$Path.simpleSettingCollectionValue"; Value = $values
        }
        Add-IntuneBaselineSetting @add
        return
    }
    if ($Instance['choiceSettingCollectionValue'] -is [array]) {
        $choices = @($Instance['choiceSettingCollectionValue']).Where({ $_ -is [System.Collections.IDictionary] })
        $values = @($choices | ForEach-Object { [string]$_['value'] } | Sort-Object)
        $add = @{
            Map = $Map; Key = $key; DefinitionId = $definitionId; ValueType = 'choiceCollection'
            Path = "$Path.choiceSettingCollectionValue"; Value = $values
        }
        Add-IntuneBaselineSetting @add
        foreach ($choice in $choices) {
            $choiceKey = '{0}[{1}]' -f $key, [string]$choice['value']
            $choicePath = '{0}.choiceSettingCollectionValue[value={1}].children' -f $Path, [string]$choice['value']
            Add-IntuneBaselineSettingChild -Children $choice['children'] -ParentKey $choiceKey -Path $choicePath -Map $Map
        }
        return
    }
    if ($Instance['groupSettingCollectionValue'] -is [array]) {
        # Order of group instances is not significant in Intune; sort by content so the
        # same configuration always gets the same index.
        $groups = @($Instance['groupSettingCollectionValue']).Where({ $_ -is [System.Collections.IDictionary] })
        $groups = @($groups | Sort-Object -Property { ConvertTo-IntuneBaselineCanonicalJson -Node $_ })
        $add = @{
            Map = $Map; Key = $key; DefinitionId = $definitionId; ValueType = 'groupCollection'
            Path = "$Path.groupSettingCollectionValue"; Value = $groups.Count
        }
        Add-IntuneBaselineSetting @add
        for ($index = 0; $index -lt $groups.Count; $index++) {
            $groupKey = if ($groups.Count -gt 1) { '{0}[{1}]' -f $key, $index } else { $key }
            $groupPath = '{0}.groupSettingCollectionValue[{1}].children' -f $Path, $index
            Add-IntuneBaselineSettingChild -Children $groups[$index]['children'] -ParentKey $groupKey -Path $groupPath -Map $Map
        }
        return
    }
    if ($Instance['groupSettingValue'] -is [System.Collections.IDictionary]) {
        Add-IntuneBaselineSettingChild -Children $Instance['groupSettingValue']['children'] -ParentKey $key -Path "$Path.groupSettingValue.children" -Map $Map
        return
    }
    throw "$Path ($definitionId) has no recognised setting value."
}

function Get-IntuneBaselineSettingList {
    <#
    .SYNOPSIS
        Flattens a cleaned policy body into its leaf settings.
    .PARAMETER Policy
        The policy body, after Remove-IntuneBaselineTenantData.
    .PARAMETER Format
        The policy format from Get-IntuneBaselinePolicyFormat.
    .EXAMPLE
        Get-IntuneBaselineSettingList -Policy $clean -Format 'settingsCatalog'
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [Parameter(Mandatory)]
        [System.Collections.IDictionary]$Policy,

        [Parameter(Mandatory)]
        [ValidateSet('settingsCatalog', 'endpointSecurityIntent', 'compliancePolicy', 'deviceConfiguration')]
        [string]$Format
    )

    $map = [ordered]@{}

    if ($Format -eq 'settingsCatalog') {
        $index = 0
        foreach ($setting in @($Policy['settings'])) {
            if ($setting -isnot [System.Collections.IDictionary] -or
                $setting['settingInstance'] -isnot [System.Collections.IDictionary]) {
                throw "settings[$index] has no settingInstance object."
            }
            $instance = $setting['settingInstance']
            $path = 'settings[settingDefinitionId={0}].settingInstance' -f [string]$instance['settingDefinitionId']
            Add-IntuneBaselineSettingInstance -Instance $instance -Path $path -Map $map
            $index++
        }
    }
    elseif ($Format -eq 'endpointSecurityIntent') {
        $index = 0
        foreach ($delta in @($Policy['settingsDelta'])) {
            if ($delta -isnot [System.Collections.IDictionary] -or -not [string]$delta['definitionId']) {
                throw "settingsDelta[$index] has no definitionId."
            }
            $definitionId = [string]$delta['definitionId']
            $value = $delta['value']
            if ($null -eq $value -and $delta['valueJson'] -is [string]) {
                try { $value = ConvertFrom-IntuneBaselineJson -Text $delta['valueJson'] }
                catch { $value = $delta['valueJson'] }
            }
            $add = @{
                Map = $map; Key = $definitionId; DefinitionId = $definitionId; ValueType = 'intent'
                Path = "settingsDelta[definitionId=$definitionId].value"; Value = $value
            }
            Add-IntuneBaselineSetting @add
            $index++
        }
    }
    else {
        # Flat policies: every configured top-level property is a setting. Null means
        # "not configured" in Graph, so it is not part of the baseline.
        $metadata = @('@odata.type', 'displayName', 'name', 'description', 'scheduledActionsForRule')
        foreach ($name in @($Policy.Keys)) {
            if ($metadata -contains [string]$name) { continue }
            $value = $Policy[[string]$name]
            if ($null -eq $value) { continue }
            $add = @{
                Map = $map; Key = [string]$name; DefinitionId = $null; ValueType = 'property'
                Path = [string]$name; Value = $value
            }
            Add-IntuneBaselineSetting @add
        }
    }

    # Emitted one by one; callers collect with @().
    $map.Values
}

function ConvertTo-IntuneBaselinePolicy {
    <#
    .SYNOPSIS
        Validates one exported policy and returns its normalised, tenant-neutral form.
    .DESCRIPTION
        Used for both sides of a drift comparison: the importer normalises the baseline
        policies with it and the comparer normalises live policies with it, so the two
        are keyed and valued the same way. Throws when the object is not a supported
        policy or fails validation; the message says which part is wrong.
    .PARAMETER Policy
        The policy node (ordered dictionaries and arrays).
    .PARAMETER FallbackName
        Name to use when the policy has neither name nor displayName.
    .EXAMPLE
        ConvertTo-IntuneBaselinePolicy -Policy $node -FallbackName 'example-policy'
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory)]
        [AllowNull()]
        [object]$Policy,

        [Parameter()]
        [string]$FallbackName = ''
    )

    $format = Get-IntuneBaselinePolicyFormat -Policy $Policy
    if (-not $format) { throw 'Not a recognised Intune policy export (no settings, settingsDelta, or supported @odata.type).' }

    $name = [string]$Policy['name']
    if (-not $name) { $name = [string]$Policy['displayName'] }
    if (-not $name) { $name = $FallbackName }
    if (-not $name.Trim()) { throw 'Policy has no name or displayName.' }

    $stats = @{ assignments = 0; identifiers = 0; scopeTags = 0; tenantReferences = 0; secrets = 0 }
    $clean = Remove-IntuneBaselineTenantData -Node $Policy -Stats $stats -TopLevel
    $settings = @(Get-IntuneBaselineSettingList -Policy $clean -Format $format)

    $policyType = if ($format -eq 'compliancePolicy') { 'compliance' } else { 'configuration' }
    [ordered]@{
        name         = $name.Trim()
        description  = [string]$Policy['description']
        platform     = Get-IntuneBaselinePlatform -Policy $Policy
        policyType   = $policyType
        format       = $format
        technologies = [string]$Policy['technologies']
        policyJson   = $clean
        assignments  = @()
        settings     = $settings
        settingCount = $settings.Count
        stripped     = [PSCustomObject]@{
            assignments      = [int]$stats['assignments']
            identifiers      = [int]$stats['identifiers']
            scopeTags        = [int]$stats['scopeTags']
            tenantReferences = [int]$stats['tenantReferences']
            secrets          = [int]$stats['secrets']
        }
        contentHash  = Get-IntuneBaselineSha256 -Text (ConvertTo-IntuneBaselineCanonicalJson -Node $clean)
    }
}

function ConvertTo-IntuneBaselinePortableSid {
    <#
    .SYNOPSIS
        Replaces the domain part of a domain SID so the value is the same in every domain.
    .PARAMETER Sid
        A security identifier string.
    .EXAMPLE
        ConvertTo-IntuneBaselinePortableSid -Sid 'S-1-5-21-1-2-3-512'
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [AllowEmptyString()]
        [string]$Sid
    )

    if ($Sid -match '^S-1-5-21-\d+-\d+-\d+-(\d+)$') { return 'S-1-5-21-<domain>-{0}' -f $Matches[1] }
    $Sid
}

function Get-IntuneBaselineXmlChildText {
    <#
    .SYNOPSIS
        Returns the text of a direct child element, matched by local name, or $null.
    .PARAMETER Node
        The parent XML node.
    .PARAMETER Name
        The child element's local name (namespace prefixes vary between report sections).
    .EXAMPLE
        Get-IntuneBaselineXmlChildText -Node $node -Name 'KeyName'
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter()]
        [AllowNull()]
        [System.Xml.XmlNode]$Node,

        [Parameter(Mandatory)]
        [string]$Name
    )

    if ($null -eq $Node) { return $null }
    $child = $Node.SelectSingleNode("*[local-name()='$Name']")
    if ($null -eq $child) { return $null }
    $child.InnerText
}

function ConvertFrom-IntuneBaselineGpoReport {
    <#
    .SYNOPSIS
        Normalises a Group Policy report (gpreport.xml) into a baseline policy.
    .DESCRIPTION
        Reads the structured settings a GPO report carries: account policy, security
        options, user rights, audit subcategories, administrative-template policies,
        and raw registry values. Only names, keys, states, and values are kept. The
        report's explanatory text, GPO GUID, domain, links, and timestamps are not.

        GPO settings are keyed by registry path and policy name, not by Intune
        settingDefinitionId, so a baseline imported from a GPO report only lines up
        with another GPO-derived policy in a drift comparison.
    .PARAMETER Xml
        The loaded report document.
    .PARAMETER FallbackName
        Name to use when the report has no Name element.
    .EXAMPLE
        ConvertFrom-IntuneBaselineGpoReport -Xml $document -FallbackName 'gpreport'
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory)]
        [System.Xml.XmlDocument]$Xml,

        [Parameter()]
        [string]$FallbackName = ''
    )

    $root = $Xml.DocumentElement
    if ($null -eq $root -or $root.LocalName -ne 'GPO') { throw 'Not a Group Policy report (root element is not GPO).' }

    $name = Get-IntuneBaselineXmlChildText -Node $root -Name 'Name'
    if (-not $name) { $name = $FallbackName }
    if (-not "$name".Trim()) { throw 'Group Policy report has no Name.' }

    $map = [ordered]@{}
    foreach ($scope in 'Computer', 'User') {
        $scopeNode = $root.SelectSingleNode("*[local-name()='$scope']")
        if ($null -eq $scopeNode) { continue }
        $extension = "*[local-name()='ExtensionData']/*[local-name()='Extension']"
        $prefix = 'gpo/{0}' -f $scope.ToLowerInvariant()

        foreach ($node in $scopeNode.SelectNodes("$extension/*[local-name()='Account']")) {
            $settingName = Get-IntuneBaselineXmlChildText -Node $node -Name 'Name'
            if (-not $settingName) { continue }
            $value = Get-IntuneBaselineXmlChildText -Node $node -Name 'SettingNumber'
            if ($null -eq $value) { $value = Get-IntuneBaselineXmlChildText -Node $node -Name 'SettingBoolean' }
            $add = @{ Map = $map; Key = "$prefix/account/$settingName"; Path = "$scope/Account/$settingName"; ValueType = 'gpoAccount'; Value = $value }
            Add-IntuneBaselineSetting @add
        }
        foreach ($node in $scopeNode.SelectNodes("$extension/*[local-name()='SecurityOptions']")) {
            $settingName = Get-IntuneBaselineXmlChildText -Node $node -Name 'KeyName'
            if (-not $settingName) { $settingName = Get-IntuneBaselineXmlChildText -Node $node -Name 'SystemAccessPolicyName' }
            if (-not $settingName) { continue }
            $value = Get-IntuneBaselineXmlChildText -Node $node -Name 'SettingNumber'
            if ($null -eq $value) { $value = Get-IntuneBaselineXmlChildText -Node $node -Name 'SettingString' }
            if ($null -eq $value) {
                $value = @($node.SelectNodes("*[local-name()='SettingStrings']/*[local-name()='Value']") |
                        ForEach-Object { $_.InnerText } | Sort-Object)
            }
            $add = @{ Map = $map; Key = "$prefix/securityoption/$settingName"; Path = "$scope/SecurityOptions/$settingName"; ValueType = 'gpoSecurityOption'; Value = $value }
            Add-IntuneBaselineSetting @add
        }
        foreach ($node in $scopeNode.SelectNodes("$extension/*[local-name()='UserRightsAssignment']")) {
            $settingName = Get-IntuneBaselineXmlChildText -Node $node -Name 'Name'
            if (-not $settingName) { continue }
            $members = @($node.SelectNodes("*[local-name()='Member']") | ForEach-Object {
                    $sid = Get-IntuneBaselineXmlChildText -Node $_ -Name 'SID'
                    if ($sid) { ConvertTo-IntuneBaselinePortableSid -Sid $sid } else { Get-IntuneBaselineXmlChildText -Node $_ -Name 'Name' }
                } | Where-Object { $_ } | Sort-Object)
            $add = @{ Map = $map; Key = "$prefix/userright/$settingName"; Path = "$scope/UserRightsAssignment/$settingName"; ValueType = 'gpoUserRight'; Value = $members }
            Add-IntuneBaselineSetting @add
        }
        foreach ($node in $scopeNode.SelectNodes("$extension/*[local-name()='AuditSetting']")) {
            $settingName = Get-IntuneBaselineXmlChildText -Node $node -Name 'SubcategoryGuid'
            if (-not $settingName) { $settingName = Get-IntuneBaselineXmlChildText -Node $node -Name 'SubcategoryName' }
            if (-not $settingName) { continue }
            $add = @{ Map = $map; Key = "$prefix/audit/$settingName"; Path = "$scope/AuditSetting/$settingName"; ValueType = 'gpoAudit'; Value = (Get-IntuneBaselineXmlChildText -Node $node -Name 'SettingValue') }
            Add-IntuneBaselineSetting @add
        }
        foreach ($node in $scopeNode.SelectNodes("$extension/*[local-name()='Policy']")) {
            $settingName = Get-IntuneBaselineXmlChildText -Node $node -Name 'Name'
            if (-not $settingName) { continue }
            $category = Get-IntuneBaselineXmlChildText -Node $node -Name 'Category'
            # A policy's own value is its State; its typed sub-elements carry the options.
            $value = [ordered]@{ state = (Get-IntuneBaselineXmlChildText -Node $node -Name 'State') }
            foreach ($optionType in 'DropDownList', 'Numeric', 'EditText', 'CheckBox', 'ListBox') {
                foreach ($option in $node.SelectNodes("*[local-name()='$optionType']")) {
                    $optionName = Get-IntuneBaselineXmlChildText -Node $option -Name 'Name'
                    if (-not $optionName) { continue }
                    $optionValue = $option.SelectSingleNode("*[local-name()='Value']")
                    $optionText = if ($null -ne $optionValue -and $optionValue.SelectSingleNode("*[local-name()='Name']")) {
                        Get-IntuneBaselineXmlChildText -Node $optionValue -Name 'Name'
                    }
                    elseif ($null -ne $optionValue) { $optionValue.InnerText }
                    else { Get-IntuneBaselineXmlChildText -Node $option -Name 'State' }
                    $value["option:$optionName"] = $optionText
                }
            }
            $add = @{ Map = $map; Key = "$prefix/policy/$category/$settingName"; Path = "$scope/Policy/$category/$settingName"; ValueType = 'gpoPolicy'; Value = $value }
            Add-IntuneBaselineSetting @add
        }
        foreach ($node in $scopeNode.SelectNodes("$extension/*[local-name()='RegistrySetting']")) {
            $keyPath = Get-IntuneBaselineXmlChildText -Node $node -Name 'KeyPath'
            $valueNode = $node.SelectSingleNode("*[local-name()='Value']")
            if (-not $keyPath -or $null -eq $valueNode) { continue }
            $valueName = Get-IntuneBaselineXmlChildText -Node $valueNode -Name 'Name'
            $value = Get-IntuneBaselineXmlChildText -Node $valueNode -Name 'Number'
            if ($null -eq $value) { $value = Get-IntuneBaselineXmlChildText -Node $valueNode -Name 'String' }
            $add = @{ Map = $map; Key = "$prefix/registry/$keyPath\$valueName"; Path = "$scope/RegistrySetting/$keyPath\$valueName"; ValueType = 'gpoRegistry'; Value = $value }
            Add-IntuneBaselineSetting @add
        }
    }

    $settings = @($map.Values)
    $body = [ordered]@{
        format   = 'gpoReport'
        name     = "$name".Trim()
        settings = @($settings | ForEach-Object {
                [ordered]@{ settingKey = $_.settingKey; valueType = $_.valueType; value = $_.value }
            })
    }
    [ordered]@{
        name         = "$name".Trim()
        description  = ''
        platform     = 'windows10'
        policyType   = 'configuration'
        format       = 'gpoReport'
        technologies = 'groupPolicy'
        policyJson   = $body
        assignments  = @()
        settings     = $settings
        settingCount = $settings.Count
        stripped     = [PSCustomObject]@{
            assignments      = $root.SelectNodes("*[local-name()='LinksTo']").Count
            identifiers      = $root.SelectNodes("*[local-name()='Identifier']").Count
            scopeTags        = 0
            tenantReferences = 0
            secrets          = 0
        }
        contentHash  = Get-IntuneBaselineSha256 -Text (ConvertTo-IntuneBaselineCanonicalJson -Node $body)
    }
}
