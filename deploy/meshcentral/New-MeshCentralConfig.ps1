<#
.SYNOPSIS
    Renders the MeshCentral config.json from config.json.template and the .env file.
.DESCRIPTION
    Reads config.json.template, replaces every placeholder with a value taken from the process
    environment or, failing that, from the .env file, validates the result and writes it to a
    git-ignored file that docker-compose.yml mounts read-only into the container.

    Placeholder forms, always inside a JSON string in the template:
      "${NAME}"        whole value, rendered as a string
      "${NAME|int}"    whole value, rendered as a JSON number
      "${NAME|bool}"   whole value, rendered as a JSON boolean (true or false)
      "text ${NAME}"   embedded, replaced inside the string

    The template is parsed as JSON and the result is serialized as JSON, so a value can never
    break out of its string. Rendering stops with an error that names the variable, and never
    its value, when a variable is missing, still set to CHANGE_ME, or fails validation.

    A process environment variable overrides the same name in the .env file, so a secret
    manager can inject values without them ever being written to .env.

    Runs under PowerShell 7 (pwsh). This is operator tooling, not an endpoint script.
.PARAMETER TemplatePath
    Path of the template. Defaults to config.json.template next to this script.
.PARAMETER EnvFile
    Path of the .env file. Defaults to .env next to this script. The file is optional when
    every variable is supplied through the process environment.
.PARAMETER OutputPath
    Path of the rendered file. Defaults to rendered/config.json next to this script. An
    existing file is replaced.
.EXAMPLE
    PS> pwsh ./deploy/meshcentral/New-MeshCentralConfig.ps1
    Renders deploy/meshcentral/rendered/config.json from the template and .env.
.EXAMPLE
    PS> pwsh ./deploy/meshcentral/New-MeshCentralConfig.ps1 -EnvFile /etc/meshcentral/meshcentral.env -OutputPath /etc/meshcentral/config.json
    Renders the configuration from an .env file kept outside the repository checkout.
#>
#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$TemplatePath = (Join-Path -Path $PSScriptRoot -ChildPath 'config.json.template'),

    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$EnvFile = (Join-Path -Path $PSScriptRoot -ChildPath '.env'),

    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$OutputPath = (Join-Path -Path (Join-Path -Path $PSScriptRoot -ChildPath 'rendered') -ChildPath 'config.json')
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Read-MeshEnvFile {
    <#
    .SYNOPSIS
        Parses a KEY=VALUE .env file into an ordered dictionary.
    .DESCRIPTION
        Blank lines and lines that start with # are skipped. One pair of surrounding single or
        double quotes is removed from a value. Inline comments are not supported: everything
        after the first = is the value.
    .PARAMETER Path
        Path of the .env file.
    .EXAMPLE
        Read-MeshEnvFile -Path './deploy/meshcentral/.env'
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Path
    )

    $result = [ordered]@{}
    foreach ($line in (Get-Content -LiteralPath $Path)) {
        if ($line -match '^\s*(#.*)?$') {
            continue
        }
        $match = [regex]::Match($line, '^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$')
        if (-not $match.Success) {
            continue
        }
        $value = $match.Groups[2].Value.Trim()
        if ($value.Length -ge 2) {
            $first = $value[0]
            $last = $value[$value.Length - 1]
            if (($first -eq $last) -and (($first -eq [char]34) -or ($first -eq [char]39))) {
                $value = $value.Substring(1, $value.Length - 2)
            }
        }
        $result[$match.Groups[1].Value] = $value
    }
    return $result
}

function Get-MeshVariableValue {
    <#
    .SYNOPSIS
        Resolves one variable from the process environment, then from the .env values.
    .DESCRIPTION
        Returns $null when the variable is not set anywhere, is empty, or is still the
        CHANGE_ME placeholder.
    .PARAMETER Name
        Variable name.
    .PARAMETER FileValue
        Values read from the .env file.
    .EXAMPLE
        Get-MeshVariableValue -Name 'MESHCENTRAL_HOSTNAME' -FileValue $fileValues
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Name,

        [Parameter(Mandatory)]
        [AllowEmptyCollection()]
        [System.Collections.IDictionary]$FileValue
    )

    $value = [System.Environment]::GetEnvironmentVariable($Name)
    if ([string]::IsNullOrWhiteSpace($value) -and $FileValue.Contains($Name)) {
        $value = [string]$FileValue[$Name]
    }
    if ([string]::IsNullOrWhiteSpace($value) -or ($value -eq 'CHANGE_ME')) {
        return $null
    }
    return $value
}

function Resolve-MeshTemplateNode {
    <#
    .SYNOPSIS
        Returns a copy of a parsed template node with every placeholder resolved.
    .DESCRIPTION
        Walks dictionaries and arrays recursively. A string that is exactly one placeholder is
        replaced by a typed value; a placeholder embedded in a longer string is replaced in
        place. Names of variables that cannot be resolved or converted are added to Problem.
    .PARAMETER Node
        A value produced by ConvertFrom-Json -AsHashtable.
    .PARAMETER FileValue
        Values read from the .env file.
    .PARAMETER Used
        Collects the names of the variables the template references.
    .PARAMETER Problem
        Collects one message for each variable that could not be resolved.
    .EXAMPLE
        Resolve-MeshTemplateNode -Node $template -FileValue $fileValues -Used $used -Problem $problems
    #>
    [CmdletBinding()]
    [OutputType([object])]
    param(
        [Parameter(Mandatory)]
        [AllowNull()]
        [object]$Node,

        [Parameter(Mandatory)]
        [AllowEmptyCollection()]
        [System.Collections.IDictionary]$FileValue,

        [Parameter(Mandatory)]
        [AllowEmptyCollection()]
        [System.Collections.Generic.HashSet[string]]$Used,

        [Parameter(Mandatory)]
        [AllowEmptyCollection()]
        [System.Collections.Generic.List[string]]$Problem
    )

    if ($null -eq $Node) {
        return $null
    }

    if ($Node -is [System.Collections.IDictionary]) {
        $copy = [ordered]@{}
        foreach ($key in @($Node.Keys)) {
            $copy[[string]$key] = Resolve-MeshTemplateNode -Node $Node[$key] -FileValue $FileValue -Used $Used -Problem $Problem
        }
        return $copy
    }

    if (($Node -is [System.Collections.IEnumerable]) -and ($Node -isnot [string])) {
        $items = [System.Collections.Generic.List[object]]::new()
        foreach ($item in $Node) {
            $items.Add((Resolve-MeshTemplateNode -Node $item -FileValue $FileValue -Used $Used -Problem $Problem))
        }
        # The unary comma keeps a one-element array from being unrolled into a scalar.
        return , $items.ToArray()
    }

    if ($Node -isnot [string]) {
        return $Node
    }

    $whole = [regex]::Match($Node, '^\$\{([A-Z][A-Z0-9_]*)(?:\|(int|bool))?\}$')
    if ($whole.Success) {
        $name = $whole.Groups[1].Value
        $kind = $whole.Groups[2].Value
        [void]$Used.Add($name)
        $value = Get-MeshVariableValue -Name $name -FileValue $FileValue
        if ($null -eq $value) {
            $Problem.Add("$name is not set (or is still CHANGE_ME)")
            return $Node
        }
        if ($kind -eq 'int') {
            $number = 0
            if (-not [int]::TryParse($value, [ref]$number)) {
                $Problem.Add("$name must be a whole number")
                return $Node
            }
            return $number
        }
        if ($kind -eq 'bool') {
            if ($value -notin @('true', 'false')) {
                $Problem.Add("$name must be true or false")
                return $Node
            }
            return ($value -eq 'true')
        }
        return $value
    }

    $text = $Node
    foreach ($match in [regex]::Matches($Node, '\$\{([A-Z][A-Z0-9_]*)\}')) {
        $name = $match.Groups[1].Value
        [void]$Used.Add($name)
        $value = Get-MeshVariableValue -Name $name -FileValue $FileValue
        if ($null -eq $value) {
            $Problem.Add("$name is not set (or is still CHANGE_ME)")
            continue
        }
        $text = $text.Replace($match.Value, $value)
    }
    return $text
}

function Test-MeshVariableRule {
    <#
    .SYNOPSIS
        Returns a problem message when a known variable has an unusable value, otherwise $null.
    .DESCRIPTION
        Checks the shape of the variables this stack understands. The message names the
        variable and the rule; it never contains the value.
    .PARAMETER Name
        Variable name.
    .PARAMETER Value
        Resolved value.
    .EXAMPLE
        Test-MeshVariableRule -Name 'PORTAL_ORIGIN' -Value 'https://portal.example.com'
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Name,

        [Parameter(Mandatory)]
        [AllowEmptyString()]
        [string]$Value
    )

    switch ($Name) {
        'MESHCENTRAL_HOSTNAME' {
            if ($Value -notmatch '^(?=.{1,253}$)([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$') {
                return "$Name must be a DNS host name without a scheme, port or path"
            }
        }
        'PORTAL_ORIGIN' {
            if ($Value -notmatch '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?$') {
                return "$Name must be an https:// origin without a path or trailing slash"
            }
        }
        'MESHCENTRAL_TRUSTED_PROXY' {
            if ($Value -notmatch '^[0-9A-Fa-f:.]+(/[0-9]{1,3})?(\s*,\s*[0-9A-Fa-f:.]+(/[0-9]{1,3})?)*$') {
                return "$Name must be an IP address or a comma-separated list of IP addresses"
            }
        }
        'MESHCENTRAL_LOGIN_COOKIE_ENCRYPTION_KEY' {
            if ($Value -notmatch '^[0-9A-Fa-f]{160}$') {
                return "$Name must be exactly 160 hex characters (80 bytes); run New-MeshCentralSecret.ps1"
            }
        }
        'MESHCENTRAL_SESSION_KEY' {
            if ($Value.Length -lt 32) {
                return "$Name must be at least 32 characters; run New-MeshCentralSecret.ps1"
            }
        }
        'MESHCENTRAL_BACKUP_ZIP_PASSWORD' {
            if ($Value.Length -lt 16) {
                return "$Name must be at least 16 characters; run New-MeshCentralSecret.ps1"
            }
        }
        'MESHCENTRAL_RECORDING_STAGING_DAYS' {
            $days = 0
            if ((-not [int]::TryParse($Value, [ref]$days)) -or ($days -lt 1) -or ($days -gt 3650)) {
                return "$Name must be a whole number of days between 1 and 3650"
            }
        }
    }
    return $null
}

if (-not (Test-Path -LiteralPath $TemplatePath -PathType Leaf)) {
    throw "Template not found: $TemplatePath"
}

$fileValues = [ordered]@{}
if (Test-Path -LiteralPath $EnvFile -PathType Leaf) {
    $fileValues = Read-MeshEnvFile -Path $EnvFile
}
else {
    Write-Verbose -Message "Env file $EnvFile not found; using the process environment only."
}

$template = Get-Content -LiteralPath $TemplatePath -Raw | ConvertFrom-Json -AsHashtable -Depth 64
$used = [System.Collections.Generic.HashSet[string]]::new()
$problems = [System.Collections.Generic.List[string]]::new()

$rendered = Resolve-MeshTemplateNode -Node $template -FileValue $fileValues -Used $used -Problem $problems

foreach ($name in $used) {
    $value = Get-MeshVariableValue -Name $name -FileValue $fileValues
    if ($null -eq $value) {
        continue
    }
    $ruleProblem = Test-MeshVariableRule -Name $name -Value $value
    if ($null -ne $ruleProblem) {
        $problems.Add($ruleProblem)
    }
}

if ($problems.Count -gt 0) {
    $unique = @($problems | Sort-Object -Unique)
    throw ("Cannot render {0}: {1}." -f $TemplatePath, ($unique -join '; '))
}

$json = $rendered | ConvertTo-Json -Depth 64
if ($json -match '\$\{[A-Z][A-Z0-9_]*(\|[a-z]+)?\}') {
    throw "Rendered configuration still contains a placeholder. Check $TemplatePath for an unsupported placeholder form."
}
# Round-trip to prove the output is valid JSON before it replaces the previous file.
$null = $json | ConvertFrom-Json -AsHashtable -Depth 64

$outputDirectory = Split-Path -Path $OutputPath -Parent
if ($outputDirectory -and (-not (Test-Path -LiteralPath $outputDirectory -PathType Container))) {
    $null = New-Item -Path $outputDirectory -ItemType Directory -Force
}
Set-Content -LiteralPath $OutputPath -Value $json -Encoding utf8NoBOM
if (-not $IsWindows) {
    & chmod 600 $OutputPath
}

[pscustomobject]@{
    OutputPath = (Resolve-Path -LiteralPath $OutputPath).Path
    Variables  = @($used | Sort-Object)
}
