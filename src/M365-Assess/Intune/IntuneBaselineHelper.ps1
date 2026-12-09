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
        Live policies arrive as hashtables (Invoke-MgGraphRequest) or PSCustomObjects
        (ConvertFrom-Json). This gives the rest of the helper one shape to work with,
        the same shape ConvertFrom-IntuneBaselineJson produces.

        Both of those readers turn ISO date-time strings into DateTime objects; they are
        rendered back as UTC text here (see ConvertTo-IntuneBaselineDateText).

        Typed Graph SDK model objects (Get-MgBeta* cmdlets) are not supported: they keep
        most of a setting under AdditionalProperties, which this function does not merge.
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
    if ($InputObject -is [datetime] -or $InputObject -is [datetimeoffset]) {
        return ConvertTo-IntuneBaselineDateText -Value $InputObject
    }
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

function Get-IntuneBaselineOrdinalSort {
    <#
    .SYNOPSIS
        Returns a copy of an array sorted by ordinal string keys.
    .DESCRIPTION
        Sort-Object compares strings with the current culture and ignores case, so the
        same values can sort differently on two machines, and two values that differ
        only in case have no fixed order. Everything that feeds a comparison or a hash
        is sorted with this function instead: ordinal, so the order is the same
        everywhere and every distinct key has one position.
    .PARAMETER Items
        The items to sort.
    .PARAMETER Keys
        One sort key per item. Defaults to each item converted to a string.
    .EXAMPLE
        Get-IntuneBaselineOrdinalSort -Items @('b', 'A', 'a')
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [Parameter()]
        [AllowNull()]
        [AllowEmptyCollection()]
        [object[]]$Items,

        [Parameter()]
        [AllowNull()]
        [AllowEmptyCollection()]
        [string[]]$Keys
    )

    if ($null -eq $Items -or $Items.Count -eq 0) { return , @() }
    $sortKeys = [string[]]::new($Items.Count)
    for ($index = 0; $index -lt $Items.Count; $index++) {
        $sortKeys[$index] = if ($null -ne $Keys -and $index -lt $Keys.Count) { [string]$Keys[$index] } else { [string]$Items[$index] }
    }
    $copy = [object[]]::new($Items.Count)
    [array]::Copy($Items, $copy, $Items.Count)
    [array]::Sort([array]$sortKeys, [array]$copy, [System.Collections.IComparer][System.StringComparer]::Ordinal)
    return , $copy
}

function ConvertTo-IntuneBaselineDateText {
    <#
    .SYNOPSIS
        Renders a DateTime or DateTimeOffset as one canonical UTC string.
    .DESCRIPTION
        The form is the one Graph uses: yyyy-MM-ddTHH:mm:ss, a fraction only when there
        is one (trailing zeros removed), and Z. A DateTime with no kind is taken as UTC,
        which is how ConvertTo-IntuneBaselineComparableNode reads a string without an offset.
    .PARAMETER Value
        The DateTime or DateTimeOffset.
    .EXAMPLE
        ConvertTo-IntuneBaselineDateText -Value ([datetime]::UtcNow)
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [object]$Value
    )

    if ($Value -is [datetimeoffset]) { $utc = $Value.UtcDateTime }
    elseif ($Value -isnot [datetime]) { throw 'Value is not a DateTime or DateTimeOffset.' }
    elseif ($Value.Kind -eq [System.DateTimeKind]::Local) { $utc = $Value.ToUniversalTime() }
    else { $utc = $Value }
    $text = $utc.ToString('yyyy-MM-ddTHH:mm:ss.fffffff', [cultureinfo]::InvariantCulture).TrimEnd('0').TrimEnd('.')
    $text + 'Z'
}

function ConvertTo-IntuneBaselineComparableNode {
    <#
    .SYNOPSIS
        Returns a copy of a value in the form used to decide whether two values are equal.
    .DESCRIPTION
        Invoke-MgGraphRequest and ConvertFrom-Json both turn an ISO 8601 date-time string
        into a DateTime, while the importer keeps the string as written. So that the two
        compare equal, a DateTime, a DateTimeOffset, and a string that is nothing but an
        ISO 8601 date-time (yyyy-MM-ddTHH:mm:ss, optional fraction, optional Z or offset)
        all become the same canonical UTC text. A string without an offset is read as UTC.

        Any other string is returned untouched: text that merely starts with a date, or a
        date with no time, stays the string it is. Stored values and hashes never go
        through this function; it is used only at comparison time.
    .PARAMETER Node
        A scalar, array, or dictionary.
    .EXAMPLE
        ConvertTo-IntuneBaselineComparableNode -Node '2026-03-03T00:00:00.000+00:00'
    #>
    [CmdletBinding()]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$Node
    )

    if ($null -eq $Node) { return $null }
    if ($Node -is [string]) {
        $isoDateTime = '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,7})?(Z|[+-][0-9]{2}:[0-9]{2})?$'
        if ($Node.Length -ge 19 -and $Node.Length -le 33 -and $Node -cmatch $isoDateTime) {
            [datetimeoffset]$parsed = [datetimeoffset]::MinValue
            $styles = [System.Globalization.DateTimeStyles]::AssumeUniversal
            if ([datetimeoffset]::TryParse($Node, [cultureinfo]::InvariantCulture, $styles, [ref]$parsed)) {
                return ConvertTo-IntuneBaselineDateText -Value $parsed
            }
        }
        return $Node
    }
    if ($Node -is [datetime] -or $Node -is [datetimeoffset]) { return ConvertTo-IntuneBaselineDateText -Value $Node }
    if ($Node -is [System.Collections.IDictionary]) {
        $map = [ordered]@{}
        foreach ($key in @($Node.Keys)) {
            $map[[string]$key] = ConvertTo-IntuneBaselineComparableNode -Node $Node[$key]
        }
        return $map
    }
    if ($Node -is [array]) {
        $items = [System.Collections.Generic.List[object]]::new()
        foreach ($item in $Node) {
            $items.Add((ConvertTo-IntuneBaselineComparableNode -Node $item))
        }
        return , $items.ToArray()
    }
    return $Node
}

function Test-IntuneBaselineLinkFile {
    <#
    .SYNOPSIS
        Returns $true when a file is a link that could point outside the package.
    .DESCRIPTION
        The reparse-point attribute alone does not mean "link": OneDrive and other cloud
        providers set it on every synced file, including ones that are fully on disk, and
        those must be read. Only a symbolic link, junction, or mount point is a link:
        PowerShell reports those through LinkType and .NET through LinkTarget. A hard
        link is an ordinary file with a second name and is read.

        The reparse tag itself is not inspected (that needs a native call), so a
        name-surrogate tag that neither PowerShell nor .NET recognises as a link is read
        like a normal file.
    .PARAMETER File
        A FileInfo, or any object with Attributes, LinkType, and LinkTarget.
    .EXAMPLE
        Test-IntuneBaselineLinkFile -File (Get-Item -LiteralPath '.\policy.json')
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter(Mandatory)]
        [object]$File
    )

    if (-not ($File.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) { return $false }
    $linkType = [string]$File.LinkType
    if ($linkType -and $linkType -ne 'HardLink') { return $true }
    if ([string]$File.LinkTarget) { return $true }
    return $false
}

function Read-IntuneBaselineXmlDocument {
    <#
    .SYNOPSIS
        Loads XML from untrusted bytes with DTDs off, no resolver, and a nesting limit.
    .DESCRIPTION
        XmlDocument has no depth limit and its InnerText is recursive, so a small file of
        deeply nested elements overflows the stack and ends the process; that cannot be
        caught. The bytes are therefore streamed once through XmlReader first, and the
        load is refused as soon as a node is deeper than the limit. Nothing walks the
        tree before that pass has finished. Throws on malformed XML, a DTD, or nesting
        beyond the limit.
    .PARAMETER Bytes
        The XML file content.
    .PARAMETER MaxDepth
        Deepest node allowed, counting the root element as 0. Group Policy reports stay
        under 12; 64 matches the JSON parser's limit.
    .EXAMPLE
        Read-IntuneBaselineXmlDocument -Bytes ([System.IO.File]::ReadAllBytes($path))
    #>
    [CmdletBinding()]
    [OutputType([System.Xml.XmlDocument])]
    param(
        [Parameter(Mandatory)]
        [AllowEmptyCollection()]
        [byte[]]$Bytes,

        [Parameter()]
        [ValidateRange(1, 1024)]
        [int]$MaxDepth = 64
    )

    $document = [System.Xml.XmlDocument]::new()
    $document.XmlResolver = $null
    foreach ($pass in 'measure', 'load') {
        $readerSettings = [System.Xml.XmlReaderSettings]::new()
        $readerSettings.DtdProcessing = [System.Xml.DtdProcessing]::Prohibit
        $readerSettings.XmlResolver = $null
        $stream = [System.IO.MemoryStream]::new($Bytes, $false)
        try {
            $reader = [System.Xml.XmlReader]::Create($stream, $readerSettings)
            try {
                if ($pass -eq 'measure') {
                    while ($reader.Read()) {
                        if ($reader.Depth -gt $MaxDepth) { throw "XML is nested deeper than $MaxDepth levels." }
                    }
                }
                else {
                    $document.Load($reader)
                }
            }
            finally {
                $reader.Dispose()
            }
        }
        finally {
            $stream.Dispose()
        }
    }
    return , $document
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

function Clear-IntuneBaselineTenantData {
    <#
    .SYNOPSIS
        Returns a copy of a policy body with tenant-specific identifiers and assignments removed.
    .DESCRIPTION
        A baseline has to be portable between tenants, so this drops everything Graph
        stamps on an object in one tenant: ids, timestamps, assignments, scope tags, and
        OData annotations other than @odata.type (so every name@odata.context,
        @odata.navigationLink, @odata.associationLink, @odata.nextLink, and @odata.count
        goes). Values that only resolve inside the source tenant (reusable-setting
        references, secrets, notification templates) are blanked and counted so the
        caller can warn about them.

        Navigation properties that only appear when a caller expands them carry
        per-tenant state (device and user status rows, with device names and UPNs) and
        are removed from the policy object. A custom OMA-URI setting that is encrypted
        loses its value and its secretReferenceValueId, which embeds tenant ids; the
        setting's name is added to Stats['encryptedSettings'].
    .PARAMETER Node
        The policy body (or a nested part of it).
    .PARAMETER Stats
        Hashtable that receives the counts of what was removed.
    .PARAMETER TopLevel
        Set for the policy object itself; top-level-only fields are removed there.
    .EXAMPLE
        $stats = @{}
        $clean = Clear-IntuneBaselineTenantData -Node $policy -Stats $stats -TopLevel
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
    # Expanded navigation properties: per-tenant state, never configuration.
    $tenantState = @(
        'groupAssignments', 'deviceStatuses', 'userStatuses', 'deviceStatusOverview',
        'userStatusOverview', 'deviceSettingStateSummaries'
    )

    if ($Node -is [System.Collections.IDictionary]) {
        $odataType = [string]$Node['@odata.type']
        # Custom OMA-URI settings: an encrypted value only decrypts in the source tenant
        # and secretReferenceValueId is built from tenant and policy ids.
        $isEncrypted = [string]$Node['isEncrypted'] -eq 'True'
        if ($isEncrypted -or [string]$Node['secretReferenceValueId']) {
            $label = [string]$Node['displayName']
            if (-not $label) { $label = [string]$Node['omaUri'] }
            if (-not $label) { $label = 'unnamed setting' }
            if ($Stats['encryptedSettings'] -isnot [System.Collections.IList]) {
                $Stats['encryptedSettings'] = [System.Collections.Generic.List[string]]::new()
            }
            $Stats['encryptedSettings'].Add($label)
        }
        $clean = [ordered]@{}
        foreach ($key in @($Node.Keys)) {
            $name = [string]$key
            $value = $Node[$name]

            if ($name -match '@odata\.' -and $name -ne '@odata.type') { continue }
            if ($anyDepth -contains $name) {
                $Stats['identifiers'] = [int]$Stats['identifiers'] + 1
                continue
            }
            if ($name -eq 'secretReferenceValueId') { continue }
            if ($name -eq 'value' -and $isEncrypted) { continue }
            if ($TopLevel -and $tenantState -contains $name) {
                $Stats['tenantState'] = [int]$Stats['tenantState'] + 1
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
            $clean[$name] = Clear-IntuneBaselineTenantData -Node $value -Stats $Stats
        }
        return $clean
    }
    if ($Node -is [array]) {
        $items = [System.Collections.Generic.List[object]]::new()
        foreach ($item in $Node) {
            $items.Add((Clear-IntuneBaselineTenantData -Node $item -Stats $Stats))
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

function Register-IntuneBaselineSetting {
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
        Register-IntuneBaselineSetting -Map $map -Key 'a' -DefinitionId 'a' -Path 'p' -ValueType 'simple' -Value 1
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

function ConvertTo-IntuneBaselineEntry {
    <#
    .SYNOPSIS
        Builds one flattened Settings Catalog leaf, keyed relative to its parent.
    .PARAMETER Key
        The setting key, relative to the container being flattened.
    .PARAMETER DefinitionId
        The leaf settingDefinitionId.
    .PARAMETER Path
        The JSON path of the value inside the policy body.
    .PARAMETER ValueType
        choice, simple, simpleCollection, choiceCollection, groupCollection, group,
        secret, or reference.
    .PARAMETER Value
        The setting value.
    .EXAMPLE
        ConvertTo-IntuneBaselineEntry -Key 'a' -DefinitionId 'a' -Path 'p' -ValueType 'simple' -Value 1
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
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

    [PSCustomObject]@{
        key                 = $Key
        settingDefinitionId = $DefinitionId
        path                = $Path
        valueType           = $ValueType
        value               = $Value
    }
}

function Get-IntuneBaselineEntrySignature {
    <#
    .SYNOPSIS
        Returns a short content hash of a set of flattened entries.
    .DESCRIPTION
        The hash covers each entry's relative key, value type, and comparable value, in
        ordinal key order, so it does not depend on the order the settings were written
        in. It names a group instance and orders duplicate settings; it is never used to
        decide that two values are equal.
    .PARAMETER Entries
        Entries from Get-IntuneBaselineInstanceEntry or Get-IntuneBaselineChildEntry.
    .EXAMPLE
        Get-IntuneBaselineEntrySignature -Entries $entries
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter()]
        [AllowNull()]
        [AllowEmptyCollection()]
        [object[]]$Entries
    )

    $lines = [System.Collections.Generic.List[string]]::new()
    if ($null -ne $Entries) {
        foreach ($entry in $Entries) {
            if ($null -eq $entry) { continue }
            $valueJson = ConvertTo-IntuneBaselineCanonicalJson -Node (ConvertTo-IntuneBaselineComparableNode -Node $entry.value)
            $lines.Add(('{0}|{1}|{2}' -f $entry.key, $entry.valueType, $valueJson))
        }
    }
    $sorted = [string[]]$lines.ToArray()
    [array]::Sort($sorted, [System.StringComparer]::Ordinal)
    (Get-IntuneBaselineSha256 -Text ($sorted -join "`n")).Substring(0, 12)
}

function Get-IntuneBaselineSiblingEntry {
    <#
    .SYNOPSIS
        Flattens settingInstances that share one parent into leaf entries.
    .DESCRIPTION
        Keys are the lowercase settingDefinitionId path. When the same definition id
        appears more than once under one parent, the copies are told apart by a #2, #3
        suffix handed out in order of their content, not their position, so the same
        settings in a different order get the same keys. If one copy's value changes,
        that order can shift, and the comparer then reports more than one Drifted row.
    .PARAMETER Instance
        The settingInstance nodes.
    .PARAMETER Path
        The JSON path of each instance, in the same order.
    .EXAMPLE
        Get-IntuneBaselineSiblingEntry -Instance $instances -Path $paths
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [Parameter()]
        [AllowNull()]
        [AllowEmptyCollection()]
        [object[]]$Instance,

        [Parameter()]
        [AllowNull()]
        [AllowEmptyCollection()]
        [string[]]$Path
    )

    $result = [System.Collections.Generic.List[object]]::new()
    if ($null -eq $Instance -or $Instance.Count -eq 0) { return , $result.ToArray() }

    $bySegment = [ordered]@{}
    for ($index = 0; $index -lt $Instance.Count; $index++) {
        $entries = Get-IntuneBaselineInstanceEntry -Instance $Instance[$index] -Path $Path[$index]
        $segment = ([string]$Instance[$index]['settingDefinitionId']).ToLowerInvariant()
        if (-not $bySegment.Contains($segment)) {
            $bySegment[$segment] = [System.Collections.Generic.List[object]]::new()
        }
        $bySegment[$segment].Add($entries)
    }

    foreach ($segment in @($bySegment.get_Keys())) {
        $family = $bySegment[$segment]
        if ($family.Count -eq 1) {
            foreach ($entry in $family[0]) { $result.Add($entry) }
            continue
        }
        $signatures = [string[]]@(foreach ($entries in $family) { Get-IntuneBaselineEntrySignature -Entries $entries })
        $ordered = Get-IntuneBaselineOrdinalSort -Items $family.ToArray() -Keys $signatures
        for ($copy = 0; $copy -lt $ordered.Count; $copy++) {
            foreach ($entry in $ordered[$copy]) {
                if ($copy -gt 0) {
                    $entry.key = '{0}#{1}{2}' -f $segment, ($copy + 1), $entry.key.Substring($segment.Length)
                }
                $result.Add($entry)
            }
        }
    }
    return , $result.ToArray()
}

function Get-IntuneBaselineChildEntry {
    <#
    .SYNOPSIS
        Flattens the child settingInstances of a Settings Catalog container value.
    .PARAMETER Children
        The children array of a choice or group value; may be null or empty.
    .PARAMETER Path
        The JSON path of the children array inside the policy body.
    .EXAMPLE
        Get-IntuneBaselineChildEntry -Children $choice['children'] -Path $path
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [Parameter()]
        [AllowNull()]
        [object]$Children,

        [Parameter(Mandatory)]
        [string]$Path
    )

    $instances = [System.Collections.Generic.List[object]]::new()
    $paths = [System.Collections.Generic.List[string]]::new()
    foreach ($child in @($Children)) {
        if ($null -eq $child) { continue }
        if ($child -isnot [System.Collections.IDictionary]) { throw "$Path holds a child that is not an object." }
        $instances.Add($child)
        $paths.Add(('{0}[settingDefinitionId={1}]' -f $Path, [string]$child['settingDefinitionId']))
    }
    $entries = Get-IntuneBaselineSiblingEntry -Instance $instances.ToArray() -Path $paths.ToArray()
    return , $entries
}

function Get-IntuneBaselineInstanceEntry {
    <#
    .SYNOPSIS
        Flattens one Settings Catalog settingInstance (and its children) into leaf entries.
    .DESCRIPTION
        Entry keys are relative to the instance's parent and start with the instance's
        own lowercase settingDefinitionId.

        A group collection's instances have no identity of their own, and Graph does not
        keep their order, so each instance is named by a hash of its content:
        parent[g:<signature>]/child. Two instances with the same content get .2, .3.
        An unchanged instance therefore has the same keys on both sides of a
        comparison; the comparer pairs changed instances (see
        Resolve-IntuneBaselineGroupKey in Compare-IntuneBaselineDrift.ps1). The
        collection itself and an instance with no children get a presence row whose
        value is the marker [configured].
    .PARAMETER Instance
        The settingInstance node.
    .PARAMETER Path
        The JSON path of this instance inside the policy body.
    .EXAMPLE
        Get-IntuneBaselineInstanceEntry -Instance $instance -Path 'settings[0].settingInstance'
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [Parameter(Mandatory)]
        [System.Collections.IDictionary]$Instance,

        [Parameter(Mandatory)]
        [string]$Path
    )

    $definitionId = [string]$Instance['settingDefinitionId']
    if (-not $definitionId) { throw "$Path has no settingDefinitionId." }
    $segment = $definitionId.ToLowerInvariant()
    $entries = [System.Collections.Generic.List[object]]::new()

    if ($Instance['choiceSettingValue'] -is [System.Collections.IDictionary]) {
        $choice = $Instance['choiceSettingValue']
        $add = @{
            Key = $segment; DefinitionId = $definitionId; ValueType = 'choice'
            Path = "$Path.choiceSettingValue.value"; Value = [string]$choice['value']
        }
        $entries.Add((ConvertTo-IntuneBaselineEntry @add))
        $children = Get-IntuneBaselineChildEntry -Children $choice['children'] -Path "$Path.choiceSettingValue.children"
        foreach ($child in $children) {
            $child.key = '{0}/{1}' -f $segment, $child.key
            $entries.Add($child)
        }
    }
    elseif ($Instance['simpleSettingValue'] -is [System.Collections.IDictionary]) {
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
            Key = $segment; DefinitionId = $definitionId
            Path = "$Path.simpleSettingValue.value"; ValueType = $valueType; Value = $value
        }
        $entries.Add((ConvertTo-IntuneBaselineEntry @add))
    }
    elseif ($Instance['simpleSettingCollectionValue'] -is [array]) {
        # Order is not significant; the type marker keeps 1 and "1" in a fixed order.
        $values = [System.Collections.Generic.List[object]]::new()
        $sortKeys = [System.Collections.Generic.List[string]]::new()
        foreach ($item in $Instance['simpleSettingCollectionValue']) {
            $value = $item
            if ($item -is [System.Collections.IDictionary]) { $value = $item['value'] }
            $values.Add($value)
            $marker = 'v'
            if ($value -is [string]) { $marker = 's' }
            $sortKeys.Add(('{0}|{1}' -f [string](ConvertTo-IntuneBaselineComparableNode -Node $value), $marker))
        }
        $sorted = Get-IntuneBaselineOrdinalSort -Items $values.ToArray() -Keys $sortKeys.ToArray()
        $add = @{
            Key = $segment; DefinitionId = $definitionId; ValueType = 'simpleCollection'
            Path = "$Path.simpleSettingCollectionValue"; Value = $sorted
        }
        $entries.Add((ConvertTo-IntuneBaselineEntry @add))
    }
    elseif ($Instance['choiceSettingCollectionValue'] -is [array]) {
        $choices = [System.Collections.Generic.List[object]]::new()
        $choiceValues = [System.Collections.Generic.List[string]]::new()
        foreach ($item in $Instance['choiceSettingCollectionValue']) {
            if ($item -isnot [System.Collections.IDictionary]) { continue }
            $choices.Add($item)
            $choiceValues.Add([string]$item['value'])
        }
        $orderedChoices = Get-IntuneBaselineOrdinalSort -Items $choices.ToArray() -Keys $choiceValues.ToArray()
        $orderedValues = Get-IntuneBaselineOrdinalSort -Items $choiceValues.ToArray()
        $add = @{
            Key = $segment; DefinitionId = $definitionId; ValueType = 'choiceCollection'
            Path = "$Path.choiceSettingCollectionValue"; Value = $orderedValues
        }
        $entries.Add((ConvertTo-IntuneBaselineEntry @add))
        foreach ($choice in $orderedChoices) {
            $choiceKey = '{0}[{1}]' -f $segment, ([string]$choice['value']).ToLowerInvariant()
            $choicePath = '{0}.choiceSettingCollectionValue[value={1}].children' -f $Path, [string]$choice['value']
            $children = Get-IntuneBaselineChildEntry -Children $choice['children'] -Path $choicePath
            foreach ($child in $children) {
                $child.key = '{0}/{1}' -f $choiceKey, $child.key
                $entries.Add($child)
            }
        }
    }
    elseif ($Instance['groupSettingCollectionValue'] -is [array]) {
        $add = @{
            Key = $segment; DefinitionId = $definitionId; ValueType = 'groupCollection'
            Path = "$Path.groupSettingCollectionValue"; Value = '[configured]'
        }
        $entries.Add((ConvertTo-IntuneBaselineEntry @add))

        $groups = [System.Collections.Generic.List[object]]::new()
        $signatures = [System.Collections.Generic.List[string]]::new()
        $index = 0
        foreach ($item in $Instance['groupSettingCollectionValue']) {
            if ($item -is [System.Collections.IDictionary]) {
                $groupPath = '{0}.groupSettingCollectionValue[{1}]' -f $Path, $index
                $children = Get-IntuneBaselineChildEntry -Children $item['children'] -Path "$groupPath.children"
                $signature = Get-IntuneBaselineEntrySignature -Entries $children
                $groups.Add([PSCustomObject]@{ Path = $groupPath; Signature = $signature; Entries = $children })
                $signatures.Add($signature)
            }
            $index++
        }
        $seen = @{}
        foreach ($group in (Get-IntuneBaselineOrdinalSort -Items $groups.ToArray() -Keys $signatures.ToArray())) {
            $seen[$group.Signature] = [int]$seen[$group.Signature] + 1
            $token = $group.Signature
            if ($seen[$group.Signature] -gt 1) { $token = '{0}.{1}' -f $group.Signature, $seen[$group.Signature] }
            $groupKey = '{0}[g:{1}]' -f $segment, $token
            if (@($group.Entries).Count -eq 0) {
                # Without a row of its own an empty instance could go missing unnoticed.
                $add = @{
                    Key = $groupKey; DefinitionId = $definitionId; ValueType = 'group'
                    Path = $group.Path; Value = '[configured]'
                }
                $entries.Add((ConvertTo-IntuneBaselineEntry @add))
                continue
            }
            foreach ($child in $group.Entries) {
                $child.key = '{0}/{1}' -f $groupKey, $child.key
                $entries.Add($child)
            }
        }
    }
    elseif ($Instance['groupSettingValue'] -is [System.Collections.IDictionary]) {
        $children = Get-IntuneBaselineChildEntry -Children $Instance['groupSettingValue']['children'] -Path "$Path.groupSettingValue.children"
        foreach ($child in $children) {
            $child.key = '{0}/{1}' -f $segment, $child.key
            $entries.Add($child)
        }
    }
    else {
        throw "$Path ($definitionId) has no recognised setting value."
    }
    return , $entries.ToArray()
}

function Get-IntuneBaselineSettingList {
    <#
    .SYNOPSIS
        Flattens a cleaned policy body into its leaf settings.
    .PARAMETER Policy
        The policy body, after Clear-IntuneBaselineTenantData.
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
        $instances = [System.Collections.Generic.List[object]]::new()
        $paths = [System.Collections.Generic.List[string]]::new()
        $index = 0
        foreach ($setting in @($Policy['settings'])) {
            if ($setting -isnot [System.Collections.IDictionary] -or
                $setting['settingInstance'] -isnot [System.Collections.IDictionary]) {
                throw "settings[$index] has no settingInstance object."
            }
            $instance = $setting['settingInstance']
            $instances.Add($instance)
            $paths.Add(('settings[settingDefinitionId={0}].settingInstance' -f [string]$instance['settingDefinitionId']))
            $index++
        }
        $entries = Get-IntuneBaselineSiblingEntry -Instance $instances.ToArray() -Path $paths.ToArray()
        foreach ($entry in $entries) {
            $add = @{
                Map = $map; Key = $entry.key; DefinitionId = $entry.settingDefinitionId
                Path = $entry.path; ValueType = $entry.valueType; Value = $entry.value
            }
            Register-IntuneBaselineSetting @add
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
            Register-IntuneBaselineSetting @add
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
            Register-IntuneBaselineSetting @add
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

    $stats = @{
        assignments = 0; identifiers = 0; scopeTags = 0; tenantReferences = 0; secrets = 0; tenantState = 0
        encryptedSettings = [System.Collections.Generic.List[string]]::new()
    }
    $clean = Clear-IntuneBaselineTenantData -Node $Policy -Stats $stats -TopLevel
    $settings = @(Get-IntuneBaselineSettingList -Policy $clean -Format $format)

    $notes = [System.Collections.Generic.List[string]]::new()
    foreach ($label in $stats['encryptedSettings']) {
        $notes.Add("encrypted setting '$label' was imported without its value or secret reference; set the value again before deployment.")
    }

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
            encryptedValues  = $stats['encryptedSettings'].Count
            tenantState      = [int]$stats['tenantState']
        }
        warnings     = $notes.ToArray()
        unsupported  = @()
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

        Other extension content (firewall profiles, legacy audit policy, event log,
        restricted groups, option types this parser does not know) is not read. It is
        counted per extension in the result's 'unsupported' list and 'warnings', so a
        partly imported report is visible.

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
    # What the loops below read. Anything else under an Extension is counted, not
    # imported, so a report that this parser only partly understands says so.
    $readElements = @('Account', 'SecurityOptions', 'UserRightsAssignment', 'AuditSetting', 'Policy', 'RegistrySetting')
    $readOptions = @('DropDownList', 'Numeric', 'EditText', 'CheckBox', 'ListBox')
    $policyMetadata = @('Name', 'State', 'Explain', 'Supported', 'Category', 'Comment', 'Text')
    # Blocked is the extension's "block inheritance" flag, not a setting.
    $extensionMetadata = @('Blocked')
    $dropped = [ordered]@{}
    foreach ($scope in 'Computer', 'User') {
        $scopeNode = $root.SelectSingleNode("*[local-name()='$scope']")
        if ($null -eq $scopeNode) { continue }
        $extension = "*[local-name()='ExtensionData']/*[local-name()='Extension']"
        $prefix = 'gpo/{0}' -f $scope.ToLowerInvariant()

        foreach ($extensionNode in $scopeNode.SelectNodes($extension)) {
            $typeName = [string]$extensionNode.GetAttribute('type', 'http://www.w3.org/2001/XMLSchema-instance')
            $extensionName = ($typeName -split ':')[-1]
            if (-not $extensionName) { $extensionName = 'unnamed extension' }
            $unread = [System.Collections.Generic.List[string]]::new()
            foreach ($child in $extensionNode.ChildNodes) {
                if ($child.NodeType -ne [System.Xml.XmlNodeType]::Element) { continue }
                if ($extensionMetadata -ccontains $child.LocalName) { continue }
                if ($readElements -cnotcontains $child.LocalName) {
                    $unread.Add($child.LocalName)
                    continue
                }
                if ($child.LocalName -cne 'Policy') { continue }
                foreach ($option in $child.ChildNodes) {
                    if ($option.NodeType -ne [System.Xml.XmlNodeType]::Element) { continue }
                    if ($readOptions -ccontains $option.LocalName -or $policyMetadata -ccontains $option.LocalName) { continue }
                    $unread.Add("Policy/$($option.LocalName)")
                }
            }
            if ($unread.Count -eq 0) { continue }
            $dropKey = '{0}|{1}' -f $scope, $extensionName
            if (-not $dropped.Contains($dropKey)) {
                $dropped[$dropKey] = [PSCustomObject]@{
                    scope = $scope; extension = $extensionName; count = 0
                    elements = [System.Collections.Generic.List[string]]::new()
                }
            }
            $dropped[$dropKey].count += $unread.Count
            foreach ($element in $unread) {
                if (-not $dropped[$dropKey].elements.Contains($element)) { $dropped[$dropKey].elements.Add($element) }
            }
        }

        foreach ($node in $scopeNode.SelectNodes("$extension/*[local-name()='Account']")) {
            $settingName = Get-IntuneBaselineXmlChildText -Node $node -Name 'Name'
            if (-not $settingName) { continue }
            $value = Get-IntuneBaselineXmlChildText -Node $node -Name 'SettingNumber'
            if ($null -eq $value) { $value = Get-IntuneBaselineXmlChildText -Node $node -Name 'SettingBoolean' }
            $add = @{ Map = $map; Key = "$prefix/account/$settingName"; Path = "$scope/Account/$settingName"; ValueType = 'gpoAccount'; Value = $value }
            Register-IntuneBaselineSetting @add
        }
        foreach ($node in $scopeNode.SelectNodes("$extension/*[local-name()='SecurityOptions']")) {
            $settingName = Get-IntuneBaselineXmlChildText -Node $node -Name 'KeyName'
            if (-not $settingName) { $settingName = Get-IntuneBaselineXmlChildText -Node $node -Name 'SystemAccessPolicyName' }
            if (-not $settingName) { continue }
            $value = Get-IntuneBaselineXmlChildText -Node $node -Name 'SettingNumber'
            if ($null -eq $value) { $value = Get-IntuneBaselineXmlChildText -Node $node -Name 'SettingString' }
            if ($null -eq $value) {
                $strings = @($node.SelectNodes("*[local-name()='SettingStrings']/*[local-name()='Value']") |
                        ForEach-Object { $_.InnerText })
                $value = Get-IntuneBaselineOrdinalSort -Items $strings
            }
            $add = @{ Map = $map; Key = "$prefix/securityoption/$settingName"; Path = "$scope/SecurityOptions/$settingName"; ValueType = 'gpoSecurityOption'; Value = $value }
            Register-IntuneBaselineSetting @add
        }
        foreach ($node in $scopeNode.SelectNodes("$extension/*[local-name()='UserRightsAssignment']")) {
            $settingName = Get-IntuneBaselineXmlChildText -Node $node -Name 'Name'
            if (-not $settingName) { continue }
            $names = @($node.SelectNodes("*[local-name()='Member']") | ForEach-Object {
                    $sid = Get-IntuneBaselineXmlChildText -Node $_ -Name 'SID'
                    if ($sid) { ConvertTo-IntuneBaselinePortableSid -Sid $sid } else { Get-IntuneBaselineXmlChildText -Node $_ -Name 'Name' }
                } | Where-Object { $_ })
            $members = Get-IntuneBaselineOrdinalSort -Items $names
            $add = @{ Map = $map; Key = "$prefix/userright/$settingName"; Path = "$scope/UserRightsAssignment/$settingName"; ValueType = 'gpoUserRight'; Value = $members }
            Register-IntuneBaselineSetting @add
        }
        foreach ($node in $scopeNode.SelectNodes("$extension/*[local-name()='AuditSetting']")) {
            $settingName = Get-IntuneBaselineXmlChildText -Node $node -Name 'SubcategoryGuid'
            if (-not $settingName) { $settingName = Get-IntuneBaselineXmlChildText -Node $node -Name 'SubcategoryName' }
            if (-not $settingName) { continue }
            $add = @{ Map = $map; Key = "$prefix/audit/$settingName"; Path = "$scope/AuditSetting/$settingName"; ValueType = 'gpoAudit'; Value = (Get-IntuneBaselineXmlChildText -Node $node -Name 'SettingValue') }
            Register-IntuneBaselineSetting @add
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
            Register-IntuneBaselineSetting @add
        }
        foreach ($node in $scopeNode.SelectNodes("$extension/*[local-name()='RegistrySetting']")) {
            $keyPath = Get-IntuneBaselineXmlChildText -Node $node -Name 'KeyPath'
            $valueNode = $node.SelectSingleNode("*[local-name()='Value']")
            if (-not $keyPath -or $null -eq $valueNode) { continue }
            $valueName = Get-IntuneBaselineXmlChildText -Node $valueNode -Name 'Name'
            $value = Get-IntuneBaselineXmlChildText -Node $valueNode -Name 'Number'
            if ($null -eq $value) { $value = Get-IntuneBaselineXmlChildText -Node $valueNode -Name 'String' }
            $add = @{ Map = $map; Key = "$prefix/registry/$keyPath\$valueName"; Path = "$scope/RegistrySetting/$keyPath\$valueName"; ValueType = 'gpoRegistry'; Value = $value }
            Register-IntuneBaselineSetting @add
        }
    }

    $unsupported = [System.Collections.Generic.List[object]]::new()
    $notes = [System.Collections.Generic.List[string]]::new()
    foreach ($drop in $dropped.get_Values()) {
        $elements = Get-IntuneBaselineOrdinalSort -Items $drop.elements.ToArray()
        $unsupported.Add([PSCustomObject]@{
                scope = $drop.scope; extension = $drop.extension; count = $drop.count; elements = $elements
            })
        $notes.Add("Group Policy extension '$($drop.extension)' ($($drop.scope)) holds $($drop.count) item(s) this importer does not read ($($elements -join ', ')); they were not imported.")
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
            encryptedValues  = 0
            tenantState      = 0
        }
        warnings     = $notes.ToArray()
        unsupported  = $unsupported.ToArray()
        contentHash  = Get-IntuneBaselineSha256 -Text (ConvertTo-IntuneBaselineCanonicalJson -Node $body)
    }
}
