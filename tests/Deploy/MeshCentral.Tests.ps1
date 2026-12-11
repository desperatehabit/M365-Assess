# Guards for the self-hosted MeshCentral deployment stack (deploy/meshcentral, ADR-0021).
#
# Offline and deterministic: nothing here needs Docker, a network, a MeshCentral server or
# an installed MeshAgent. The compose file is read with a small strict reader for the YAML
# subset it uses, so the test does not depend on a YAML module being installed.

BeforeDiscovery {
    $repoRoot = (Resolve-Path -Path "$PSScriptRoot/../..").Path
    $deployRoot = Join-Path -Path $repoRoot -ChildPath 'deploy/meshcentral'

    # The files git would track: everything except what deploy/meshcentral/.gitignore excludes.
    $trackedFiles = @(
        Get-ChildItem -Path $deployRoot -Recurse -File -Force | Where-Object {
            $relative = [System.IO.Path]::GetRelativePath($deployRoot, $_.FullName).Replace('\', '/')
            $ignored = ($_.Name -eq '.env') -or
                (($_.Name -like '.env.*') -and ($_.Name -ne '.env.example')) -or
                ($relative -match '(^|/)rendered/') -or
                ($_.Extension -in @('.exe', '.intunewin', '.msh'))
            -not $ignored
        }
    )
    $trackedFiles += Get-Item -LiteralPath $PSCommandPath

    $committedFiles = @(
        $trackedFiles | ForEach-Object {
            @{
                Name     = [System.IO.Path]::GetRelativePath($repoRoot, $_.FullName).Replace('\', '/')
                FullName = $_.FullName
            }
        }
    )

    $deployScripts = @(
        $trackedFiles | Where-Object { ($_.Extension -eq '.ps1') -and ($_.FullName -ne $PSCommandPath) } | ForEach-Object {
            $relative = [System.IO.Path]::GetRelativePath($repoRoot, $_.FullName).Replace('\', '/')
            @{
                Name       = $relative
                FullName   = $_.FullName
                IsEndpoint = ($relative -match '/(intune|rmm)/')
            }
        }
    )
    $endpointScripts = @($deployScripts | Where-Object { $_.IsEndpoint })
    $toolingScripts = @($deployScripts | Where-Object { -not $_.IsEndpoint })
    $installScripts = @($deployScripts | Where-Object { $_.Name -match '/(Install|Deploy)-MeshAgent\.ps1$' })
}

BeforeAll {
    $script:repoRoot = (Resolve-Path -Path "$PSScriptRoot/../..").Path
    $script:deployRoot = Join-Path -Path $script:repoRoot -ChildPath 'deploy/meshcentral'

    function Get-DeployText {
        param([Parameter(Mandatory)][string]$RelativePath)
        Get-Content -LiteralPath (Join-Path -Path $script:deployRoot -ChildPath $RelativePath) -Raw
    }

    function Get-ScriptSyntax {
        param([Parameter(Mandatory)][string]$Path)
        $tokens = $null
        $errors = $null
        $ast = [System.Management.Automation.Language.Parser]::ParseFile($Path, [ref]$tokens, [ref]$errors)
        [pscustomobject]@{ Ast = $ast; Tokens = $tokens; Errors = $errors }
    }

    function Get-ScriptFunction {
        param([Parameter(Mandatory)][string]$Path)
        $syntax = Get-ScriptSyntax -Path $Path
        @($syntax.Ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $true))
    }

    function Get-ScriptFunctionText {
        param(
            [Parameter(Mandatory)][string]$Path,
            [Parameter(Mandatory)][string[]]$Name
        )
        $functions = Get-ScriptFunction -Path $Path
        $text = foreach ($functionName in $Name) {
            $match = @($functions | Where-Object { $_.Name -eq $functionName })
            if ($match.Count -ne 1) {
                throw "Expected exactly one function $functionName in $Path, found $($match.Count)."
            }
            $match[0].Extent.Text
        }
        $text -join [System.Environment]::NewLine
    }

    function Get-HelpProblem {
        # Returns what is missing from a script's or a function's comment-based help.
        param(
            [Parameter(Mandatory)]$Ast,
            [Parameter(Mandatory)][string]$Label
        )
        $problems = [System.Collections.Generic.List[string]]::new()
        $paramBlock = $null
        if ($Ast -is [System.Management.Automation.Language.FunctionDefinitionAst]) {
            $paramBlock = $Ast.Body.ParamBlock
        }
        else {
            $paramBlock = $Ast.ParamBlock
        }

        if ($null -eq $paramBlock) {
            $problems.Add("$Label has no param() block")
        }
        elseif (-not @($paramBlock.Attributes | Where-Object { $_.TypeName.Name -eq 'CmdletBinding' })) {
            $problems.Add("$Label has no [CmdletBinding()]")
        }

        $help = $Ast.GetHelpContent()
        if ($null -eq $help) {
            $problems.Add("$Label has no comment-based help")
            return $problems
        }
        if ([string]::IsNullOrWhiteSpace($help.Synopsis)) { $problems.Add("$Label has no .SYNOPSIS") }
        if ([string]::IsNullOrWhiteSpace($help.Description)) { $problems.Add("$Label has no .DESCRIPTION") }
        if (@($help.Examples | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }).Count -eq 0) {
            $problems.Add("$Label has no .EXAMPLE")
        }
        if ($null -ne $paramBlock) {
            foreach ($parameter in $paramBlock.Parameters) {
                $parameterName = $parameter.Name.VariablePath.UserPath
                $documented = $help.Parameters.Keys | Where-Object { $_ -eq $parameterName }
                if ((-not $documented) -or [string]::IsNullOrWhiteSpace($help.Parameters[@($documented)[0]])) {
                    $problems.Add("$Label has no .PARAMETER $parameterName")
                }
            }
        }
        return $problems
    }

    function ConvertFrom-SimpleYamlScalar {
        param(
            [Parameter(Mandatory)][string]$Text,
            [Parameter(Mandatory)][int]$Number
        )
        if ($Text.StartsWith('[')) {
            # A flow sequence of quoted strings is also valid JSON.
            return , @($Text | ConvertFrom-Json)
        }
        $quotes = @([char]34, [char]39)
        if (($Text.Length -ge 2) -and ($Text[0] -eq $Text[$Text.Length - 1]) -and ($Text[0] -in $quotes)) {
            return $Text.Substring(1, $Text.Length - 2)
        }
        if ($Text[0] -in $quotes) { throw "Line ${Number}: unbalanced quote" }
        if ($Text -match '\s#') { throw "Line ${Number}: trailing comments are not supported" }
        if ($Text -match '^[{|>&*!]') { throw "Line ${Number}: unsupported YAML construct" }
        if ($Text -in @('true', 'false')) { return ($Text -eq 'true') }
        if ($Text -match '^\d+$') { return [int]$Text }
        return $Text
    }

    function Read-SimpleYamlBlock {
        param(
            [Parameter(Mandatory)][System.Collections.Generic.List[object]]$Lines,
            [Parameter(Mandatory)][hashtable]$Position,
            [Parameter(Mandatory)][int]$Indent
        )
        $keyPattern = '^(?<key>[A-Za-z0-9_.-]+):(?:\s+(?<value>.+))?$'
        $first = $Lines[$Position.Index]
        if ($first.Indent -ne $Indent) { throw "Line $($first.Number): expected an indent of $Indent" }

        if ($first.Text.StartsWith('- ')) {
            $list = [System.Collections.Generic.List[object]]::new()
            while (($Position.Index -lt $Lines.Count) -and ($Lines[$Position.Index].Indent -eq $Indent)) {
                $line = $Lines[$Position.Index]
                if (-not $line.Text.StartsWith('- ')) { throw "Line $($line.Number): expected a list item" }
                $rest = $line.Text.Substring(2).Trim()
                if ($rest -match $keyPattern) {
                    # A mapping that starts on the dash line: read the rest as a block two columns in.
                    $Lines[$Position.Index] = [pscustomobject]@{ Number = $line.Number; Indent = $Indent + 2; Text = $rest }
                    $list.Add((Read-SimpleYamlBlock -Lines $Lines -Position $Position -Indent ($Indent + 2)))
                }
                else {
                    $list.Add((ConvertFrom-SimpleYamlScalar -Text $rest -Number $line.Number))
                    $Position.Index++
                }
            }
            if (($Position.Index -lt $Lines.Count) -and ($Lines[$Position.Index].Indent -gt $Indent)) {
                throw "Line $($Lines[$Position.Index].Number): unexpected indentation"
            }
            return , $list.ToArray()
        }

        $map = [ordered]@{}
        while (($Position.Index -lt $Lines.Count) -and ($Lines[$Position.Index].Indent -eq $Indent)) {
            $line = $Lines[$Position.Index]
            $match = [regex]::Match($line.Text, $keyPattern)
            if (-not $match.Success) { throw "Line $($line.Number): expected 'key:' or 'key: value'" }
            $key = $match.Groups['key'].Value
            if ($map.Contains($key)) { throw "Line $($line.Number): duplicate key '$key'" }
            $Position.Index++
            if ($match.Groups['value'].Success) {
                $map[$key] = ConvertFrom-SimpleYamlScalar -Text $match.Groups['value'].Value.Trim() -Number $line.Number
            }
            elseif (($Position.Index -lt $Lines.Count) -and ($Lines[$Position.Index].Indent -gt $Indent)) {
                $map[$key] = Read-SimpleYamlBlock -Lines $Lines -Position $Position -Indent $Lines[$Position.Index].Indent
            }
            else {
                $map[$key] = $null
            }
        }
        if (($Position.Index -lt $Lines.Count) -and ($Lines[$Position.Index].Indent -gt $Indent)) {
            throw "Line $($Lines[$Position.Index].Number): unexpected indentation"
        }
        return $map
    }

    function ConvertFrom-SimpleYaml {
        # Reads block-style YAML: nested mappings, lists, plain and quoted scalars, and
        # single-line flow sequences. Anything else is an error, which keeps the compose
        # file inside a subset that every YAML parser reads the same way.
        param([Parameter(Mandatory)][string]$Text)

        $lines = [System.Collections.Generic.List[object]]::new()
        $number = 0
        foreach ($raw in [regex]::Split($Text, '\r?\n')) {
            $number++
            if ($raw.Contains([char]9)) { throw "Line ${number}: tab character" }
            if ($raw -match '^\s*(#.*)?$') { continue }
            $indent = $raw.Length - $raw.TrimStart(' ').Length
            if (($indent % 2) -ne 0) { throw "Line ${number}: indentation is not a multiple of two" }
            $lines.Add([pscustomobject]@{ Number = $number; Indent = $indent; Text = $raw.Trim() })
        }
        if ($lines.Count -eq 0) { throw 'The document is empty' }
        $position = @{ Index = 0 }
        $result = Read-SimpleYamlBlock -Lines $lines -Position $position -Indent 0
        if ($position.Index -ne $lines.Count) {
            throw "Line $($lines[$position.Index].Number): unexpected indentation"
        }
        return $result
    }

    function Get-EnvExampleValue {
        # NAME=value assignments of .env.example, in file order.
        $values = [ordered]@{}
        foreach ($line in ((Get-DeployText -RelativePath '.env.example') -split '\r?\n')) {
            if ($line -match '^\s*(#.*)?$') { continue }
            if ($line -notmatch '^([A-Z][A-Z0-9_]*)=(.*)$') { throw "Not a NAME=value line: $line" }
            $values[$Matches[1]] = $Matches[2]
        }
        return $values
    }

    function Test-ReservedAddress {
        # True for loopback, RFC 1918 private and RFC 5737 documentation IPv4 addresses.
        param([Parameter(Mandatory)][string]$Address)
        $octets = @($Address.Split('.') | ForEach-Object { [int]$_ })
        if (@($octets | Where-Object { $_ -gt 255 }).Count -gt 0) { return $false }
        if ($octets[0] -eq 127) { return $true }
        if ($octets[0] -eq 10) { return $true }
        if (($octets[0] -eq 172) -and ($octets[1] -ge 16) -and ($octets[1] -le 31)) { return $true }
        if (($octets[0] -eq 192) -and ($octets[1] -eq 168)) { return $true }
        if (($octets[0] -eq 192) -and ($octets[1] -eq 0) -and ($octets[2] -eq 2)) { return $true }
        if (($octets[0] -eq 198) -and ($octets[1] -eq 51) -and ($octets[2] -eq 100)) { return $true }
        if (($octets[0] -eq 203) -and ($octets[1] -eq 0) -and ($octets[2] -eq 113)) { return $true }
        return $false
    }

    function Find-SecretLookingLiteral {
        # Returns a description of every literal that looks like a real secret. The literal
        # itself is never returned in full, so a real leak is not repeated in a test log.
        param(
            [Parameter(Mandatory)][AllowEmptyString()][string]$Text,
            [Parameter()][string[]]$AllowedLiteral = @()
        )
        $findings = [System.Collections.Generic.List[string]]::new()
        $lineNumber = 0
        foreach ($line in ($Text -split '\r?\n')) {
            $lineNumber++
            if ($line -match '-----BEGIN [A-Z ]*PRIVATE KEY-----') {
                $findings.Add("line ${lineNumber}: private key block")
            }
            if ($line -cmatch 'eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}') {
                $findings.Add("line ${lineNumber}: JSON web token")
            }
            # Long unbroken runs of hex or base64-like characters. A run made of one repeated
            # character (a placeholder such as 64 zeros) is not a secret.
            foreach ($match in [regex]::Matches($line, '[A-Za-z0-9+@$=]{32,}')) {
                $value = $match.Value
                if ($AllowedLiteral -ccontains $value) { continue }
                $distinct = @($value.ToCharArray() | Sort-Object -Unique -CaseSensitive).Count
                if ($distinct -le 2) { continue }
                $isHex = $value -match '^[0-9A-Fa-f]+$'
                $classes = 0
                if ($value -cmatch '[a-z]') { $classes++ }
                if ($value -cmatch '[A-Z]') { $classes++ }
                if ($value -match '[0-9]') { $classes++ }
                if ($isHex -or ($classes -ge 3)) {
                    $findings.Add("line ${lineNumber}: $($value.Length)-character literal starting '$($value.Substring(0, 4))'")
                }
            }
        }
        return $findings
    }
}

Describe 'MeshCentral deployment: file set' {
    It 'has <_>' -ForEach @(
        'docker-compose.yml'
        'config.json.template'
        '.env.example'
        '.gitignore'
        'README.md'
        'New-MeshCentralSecret.ps1'
        'New-MeshCentralConfig.ps1'
        'Export-MeshSessionRecording.ps1'
        'reverse-proxy/nginx-meshcentral.conf.example'
        'intune/Install-MeshAgent.ps1'
        'intune/Test-MeshAgent.ps1'
        'intune/Uninstall-MeshAgent.ps1'
        'intune/README.md'
        'rmm/Deploy-MeshAgent.ps1'
        'rmm/deploy-meshagent-linux.sh'
        'rmm/README.md'
    ) {
        Join-Path -Path $script:deployRoot -ChildPath $_ | Should -Exist
    }

    It 'git-ignores the files that hold secrets, and keeps the placeholder file' {
        $ignore = @((Get-DeployText -RelativePath '.gitignore') -split '\r?\n' | ForEach-Object { $_.Trim() })
        $ignore | Should -Contain '.env'
        $ignore | Should -Contain 'rendered/'
        $ignore | Should -Contain '!.env.example'
    }

    It 'does not ship a .env or a rendered configuration among the tracked files' -ForEach @(, $committedFiles) {
        $names = @($_ | ForEach-Object { $_.Name })
        $names | Where-Object { $_ -match '(^|/)\.env$' } | Should -BeNullOrEmpty
        $names | Where-Object { $_ -match '/rendered/' } | Should -BeNullOrEmpty
    }
}

Describe 'MeshCentral deployment: docker-compose.yml' {
    BeforeAll {
        $script:composeText = Get-DeployText -RelativePath 'docker-compose.yml'
        $script:compose = ConvertFrom-SimpleYaml -Text $script:composeText
        $script:service = $script:compose['services']['meshcentral']
        $script:imageLines = @(
            $script:composeText -split '\r?\n' |
                Where-Object { $_ -match '^\s*image:\s*(\S+)\s*$' } |
                ForEach-Object { ($_ -replace '^\s*image:\s*', '').Trim().Trim([char]34, [char]39) }
        )
    }

    It 'parses, with only the expected top-level keys' {
        $script:compose | Should -Not -BeNullOrEmpty
        @($script:compose.Keys) | Sort-Object | Should -Be @('name', 'networks', 'services', 'volumes')
        @($script:compose['services'].Keys) | Should -Be @('meshcentral')
    }

    It 'the YAML reader rejects malformed input' {
        { ConvertFrom-SimpleYaml -Text "services:`n   bad: 1" } | Should -Throw
        { ConvertFrom-SimpleYaml -Text "a: 1`na: 2" } | Should -Throw
        { ConvertFrom-SimpleYaml -Text "a:`n  - x`n    y: 1" } | Should -Throw
    }

    It 'pins every image by explicit tag and by digest, never latest' {
        $script:imageLines.Count | Should -BeGreaterThan 0
        $script:imageLines.Count | Should -Be @($script:compose['services'].Values | Where-Object { $_.Contains('image') }).Count
        foreach ($image in $script:imageLines) {
            $image | Should -Match '^[a-z0-9./-]+:[A-Za-z0-9][A-Za-z0-9._-]*@sha256:[0-9a-f]{64}$'
            $image | Should -Not -Match ':latest(@|$)'
            $image | Should -Not -Match '\$\{'
        }
        $script:service['image'] | Should -Be $script:imageLines[0]
    }

    It 'every service has an image and none is built from source' {
        foreach ($name in $script:compose['services'].Keys) {
            $script:compose['services'][$name].Contains('image') | Should -BeTrue -Because "service $name must use a pinned image"
            $script:compose['services'][$name].Contains('build') | Should -BeFalse
        }
    }

    It 'puts no secret in the container environment' {
        $names = @($script:service['environment'].Keys)
        $names | Where-Object { $_ -match 'KEY|PASSWORD|PASSWD|SECRET|TOKEN' } | Should -BeNullOrEmpty
        $script:service.Contains('env_file') | Should -BeFalse
    }

    It 'turns the image''s own configuration rewriting off' {
        $script:service['environment']['DYNAMIC_CONFIG'] | Should -Be 'false'
    }

    It 'publishes the plain-HTTP listener on loopback by default' {
        $ports = @($script:service['ports'])
        $ports.Count | Should -Be 1
        $ports[0] | Should -Match '^\$\{MESHCENTRAL_BIND_ADDRESS:-127\.0\.0\.1\}:'
        $ports[0] | Should -Match ':4430$'
    }

    It 'mounts the rendered configuration read-only' {
        $config = @($script:service['volumes'] | Where-Object {
                ($_ -is [System.Collections.IDictionary]) -and ($_['source'] -eq './rendered/config.json')
            })
        $config.Count | Should -Be 1
        $config[0]['read_only'] | Should -BeTrue
        $config[0]['target'] | Should -Be '/opt/meshcentral/meshcentral-data/config.json'
    }

    It 'mounts the recordings folder from a required host path' {
        $recordings = @($script:service['volumes'] | Where-Object {
                ($_ -is [System.Collections.IDictionary]) -and ($_['target'] -eq '/opt/meshcentral/meshcentral-recordings')
            })
        $recordings.Count | Should -Be 1
        $recordings[0]['source'] | Should -Match '^\$\{MESHCENTRAL_RECORDINGS_DIR:\?'
    }

    It 'is hardened: no privilege escalation, all capabilities dropped, not privileged' {
        @($script:service['security_opt']) | Should -Contain 'no-new-privileges:true'
        @($script:service['cap_drop']) | Should -Contain 'ALL'
        $script:service.Contains('privileged') | Should -BeFalse
        $script:service.Contains('network_mode') | Should -BeFalse
        $script:service['restart'] | Should -Be 'unless-stopped'
        $script:service.Contains('healthcheck') | Should -BeTrue
    }

    It 'defines every variable it references in .env.example' {
        $defined = @((Get-EnvExampleValue).Keys)
        $referenced = @([regex]::Matches($script:composeText, '\$\{([A-Z][A-Z0-9_]*)') | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique)
        $referenced.Count | Should -BeGreaterThan 0
        foreach ($name in $referenced) {
            $defined | Should -Contain $name
        }
    }
}

Describe 'MeshCentral deployment: config.json.template' {
    BeforeAll {
        $script:templateText = Get-DeployText -RelativePath 'config.json.template'
        $script:template = $script:templateText | ConvertFrom-Json -AsHashtable -Depth 64
        $script:settings = $script:template['settings']
        $script:domain = $script:template['domains']['']
    }

    It 'parses as JSON with settings and the default domain' {
        $script:settings | Should -Not -BeNullOrEmpty
        $script:domain | Should -Not -BeNullOrEmpty
    }

    It 'pins the schema reference to the same version as the image' {
        $image = (ConvertFrom-SimpleYaml -Text (Get-DeployText -RelativePath 'docker-compose.yml'))['services']['meshcentral']['image']
        $tag = [regex]::Match($image, ':([^:@]+)@').Groups[1].Value
        $script:template['$schema'] | Should -Be "https://raw.githubusercontent.com/Ylianst/MeshCentral/$tag/meshcentral-config-schema.json"
    }

    It 'holds a placeholder, not a value, for <_>' -ForEach @(
        'settings.sessionKey'
        'settings.LoginCookieEncryptionKey'
        'settings.autoBackup.zipPassword'
    ) {
        $node = $script:template
        foreach ($part in $_.Split('.')) { $node = $node[$part] }
        $node | Should -Match '^\$\{[A-Z][A-Z0-9_]*\}$'
    }

    It 'defines every placeholder in .env.example' {
        $defined = @((Get-EnvExampleValue).Keys)
        $referenced = @([regex]::Matches($script:templateText, '\$\{([A-Z][A-Z0-9_]*)(\|[a-z]+)?\}') | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique)
        $referenced.Count | Should -BeGreaterThan 0
        foreach ($name in $referenced) {
            $defined | Should -Contain $name
        }
    }

    It 'has no underscore-prefixed keys, which the upstream schema rejects' {
        [regex]::Matches($script:templateText, '"_[A-Za-z0-9]*"\s*:').Count | Should -Be 0
    }

    It 'is ready for a TLS reverse proxy' {
        $script:settings['tlsOffload'] | Should -Be '${MESHCENTRAL_TRUSTED_PROXY}'
        $script:settings['port'] | Should -Be 4430
        $script:settings['aliasPort'] | Should -Be 443
        $script:settings['redirPort'] | Should -Be 0
        $script:settings['sessionSecure'] | Should -BeTrue
        $script:domain['certUrl'] | Should -Be 'https://${MESHCENTRAL_HOSTNAME}:443/'
    }

    It 'enables the portal login-token handoff and limits framing to the portal origin' {
        $script:settings['allowLoginToken'] | Should -BeTrue
        $script:settings['LoginCookieEncryptionKey'] | Should -Be '${MESHCENTRAL_LOGIN_COOKIE_ENCRYPTION_KEY}'
        @($script:settings['allowedFramingOrigins']) | Should -Be @('${PORTAL_ORIGIN}')
        $script:settings.ContainsKey('allowFraming') | Should -BeFalse
        $script:domain.ContainsKey('allowFraming') | Should -BeFalse
    }

    It 'closes self-service account creation, sharing and self-update' {
        $script:domain['newAccounts'] | Should -BeFalse
        $script:domain['guestDeviceSharing'] | Should -BeFalse
        $script:domain['agentInviteCodes'] | Should -BeFalse
        $script:settings['selfUpdate'] | Should -BeFalse
        $script:settings['plugins']['enabled'] | Should -BeFalse
    }

    It 'notifies the user in every session and never auto-accepts a consent prompt' {
        $flags = $script:domain['userConsentFlags']
        $flags['desktopnotify'] | Should -BeTrue
        $flags['terminalnotify'] | Should -BeTrue
        $flags['filenotify'] | Should -BeTrue
        $flags['desktopprivacybar'] | Should -BeTrue
        $script:domain['consentMessages']['autoAcceptOnTimeout'] | Should -BeFalse
    }

    It 'records every session type for every user and group into the mounted folder' {
        $recording = $script:domain['sessionRecording']
        $recording['filepath'] | Should -Be '/opt/meshcentral/meshcentral-recordings'
        foreach ($protocol in @(1, 2, 5)) {
            @($recording['protocols']) | Should -Contain $protocol
        }
        $recording['onlySelectedUsers'] | Should -BeFalse
        $recording['onlySelectedUserGroups'] | Should -BeFalse
        $recording['onlySelectedDeviceGroups'] | Should -BeFalse
        $recording['maxRecordingDays'] | Should -Be '${MESHCENTRAL_RECORDING_STAGING_DAYS|int}'
    }

    It 'writes backups to the mounted folder with a password placeholder' {
        $script:settings['autoBackup']['backupPath'] | Should -Be '/opt/meshcentral/meshcentral-backups'
    }
}

Describe 'MeshCentral deployment: .env.example' {
    BeforeAll {
        $script:envExample = Get-EnvExampleValue
    }

    It 'leaves every secret as the CHANGE_ME placeholder' {
        $secretNames = @($script:envExample.Keys | Where-Object { $_ -match 'KEY|PASSWORD|PASSWD|SECRET|TOKEN' })
        $secretNames.Count | Should -Be 3
        foreach ($name in $secretNames) {
            $script:envExample[$name] | Should -Be 'CHANGE_ME' -Because "$name must not carry a value"
        }
    }

    It 'covers the secrets that New-MeshCentralSecret.ps1 generates' {
        $secretScript = Get-DeployText -RelativePath 'New-MeshCentralSecret.ps1'
        foreach ($name in @($script:envExample.Keys | Where-Object { $script:envExample[$_] -eq 'CHANGE_ME' })) {
            $secretScript | Should -Match ([regex]::Escape($name))
        }
    }

    It 'uses example.com for host names and origins' {
        $script:envExample['MESHCENTRAL_HOSTNAME'] | Should -Match '(^|\.)example\.com$'
        $script:envExample['PORTAL_ORIGIN'] | Should -Match '^https://([a-z0-9-]+\.)*example\.com$'
    }

    It 'uses only loopback or private addresses' {
        $addresses = @(
            $script:envExample.Values | ForEach-Object {
                [regex]::Matches($_, '\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b') | ForEach-Object { $_.Value }
            }
        )
        $addresses.Count | Should -BeGreaterThan 0
        foreach ($address in $addresses) {
            Test-ReservedAddress -Address $address | Should -BeTrue -Because "$address must be loopback, private or a documentation address"
        }
    }

    It 'has no empty values' {
        foreach ($name in $script:envExample.Keys) {
            $script:envExample[$name] | Should -Not -BeNullOrEmpty -Because "$name needs a placeholder"
        }
    }
}

Describe 'MeshCentral deployment: committed file <Name>' -ForEach $committedFiles {
    BeforeAll {
        $script:fileText = Get-Content -LiteralPath $FullName -Raw
        if ($null -eq $script:fileText) { $script:fileText = '' }
        # The image digest is a public content address, not a secret.
        $composeText = Get-DeployText -RelativePath 'docker-compose.yml'
        $script:allowedLiterals = @([regex]::Matches($composeText, '@sha256:([0-9a-f]{64})') | ForEach-Object { $_.Groups[1].Value })
    }

    It 'contains no secret-looking literal' {
        $findings = @(Find-SecretLookingLiteral -Text $script:fileText -AllowedLiteral $script:allowedLiterals)
        $findings | Should -BeNullOrEmpty -Because 'secrets come from .env or the environment, never from a tracked file'
    }

    It 'assigns only placeholders to secret-named variables' {
        # Shell-style NAME=value assignments, in every file type except PowerShell (where
        # an assignment's right-hand side is an expression, not a literal).
        if ($FullName -like '*.ps1') {
            Set-ItResult -Skipped -Because 'PowerShell assignments are covered by the literal scan'
            return
        }
        $pattern = '(?m)^\s*(?:export\s+)?([A-Z][A-Z0-9_]*(?:KEY|PASSWORD|PASSWD|SECRET|TOKEN)[A-Z0-9_]*)=(\S*)'
        foreach ($match in [regex]::Matches($script:fileText, $pattern)) {
            $value = $match.Groups[2].Value.Trim([char]34, [char]39)
            $isPlaceholder = ($value -eq '') -or ($value -eq 'CHANGE_ME') -or ($value -match '^<') -or ($value -match '^\$')
            $isPlaceholder | Should -BeTrue -Because "$($match.Groups[1].Value) must be a placeholder"
        }
    }

    It 'names no real host: URLs point at example.com, loopback or public project references' {
        $publicReferences = @(
            'github.com'
            'raw.githubusercontent.com'
            'ghcr.io'
            'docs.meshcentral.com'
        )
        foreach ($match in [regex]::Matches($script:fileText, '\b(?:https?|wss?)://([A-Za-z0-9.-]+)')) {
            $hostName = $match.Groups[1].Value.TrimEnd('.').ToLowerInvariant()
            if ($hostName -notmatch '\.') { continue }
            $allowed = ($hostName -eq 'example.com') -or $hostName.EndsWith('.example.com') -or
                ($hostName -eq '127.0.0.1') -or ($publicReferences -contains $hostName)
            $allowed | Should -BeTrue -Because "$hostName is not a placeholder or a public project reference"
        }
    }

    It 'contains no e-mail address or UPN outside example.com' {
        foreach ($match in [regex]::Matches($script:fileText, '[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}')) {
            $match.Value | Should -Match '@([a-z0-9-]+\.)*example\.com$'
        }
    }

    It 'contains only loopback, private or documentation IPv4 addresses' {
        foreach ($match in [regex]::Matches($script:fileText, '(?<![\d.])\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}(?![\d.])')) {
            Test-ReservedAddress -Address $match.Value | Should -BeTrue -Because "$($match.Value) must not be a routable address"
        }
    }

    It 'carries no AI-tooling reference' {
        $words = @(('cl' + 'aude'), ('anth' + 'ropic'), ('co-authored' + '-by'))
        foreach ($word in $words) {
            $script:fileText | Should -Not -Match ([regex]::Escape($word))
        }
    }
}

Describe 'MeshCentral deployment: script <Name>' -ForEach $deployScripts {
    BeforeAll {
        $script:syntax = Get-ScriptSyntax -Path $FullName
        $script:scriptText = Get-Content -LiteralPath $FullName -Raw
        $script:commands = @($script:syntax.Ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.CommandAst] }, $true))
    }

    It 'parses without errors' {
        $script:syntax.Errors | Should -BeNullOrEmpty
    }

    It 'has complete comment-based help and [CmdletBinding()]' {
        Get-HelpProblem -Ast $script:syntax.Ast -Label 'The script' | Should -BeNullOrEmpty
    }

    It 'documents every function with complete help and [CmdletBinding()]' {
        $problems = foreach ($function in (Get-ScriptFunction -Path $FullName)) {
            Get-HelpProblem -Ast $function -Label "Function $($function.Name)"
        }
        $problems | Should -BeNullOrEmpty
    }

    It 'uses no backtick line continuation' {
        $continuations = @($script:syntax.Tokens | Where-Object { $_.Kind -eq [System.Management.Automation.Language.TokenKind]::LineContinuation })
        $continuations | Should -BeNullOrEmpty
    }

    It 'uses no aliases' {
        $aliases = @(
            '%', '?', 'ac', 'cat', 'cd', 'chdir', 'clc', 'clear', 'cli', 'clp', 'cls', 'clv', 'compare', 'copy', 'cp',
            'cpi', 'cpp', 'curl', 'del', 'diff', 'dir', 'echo', 'epcsv', 'erase', 'fl', 'foreach', 'ft', 'fw', 'gal',
            'gc', 'gci', 'gcm', 'gdr', 'gi', 'gl', 'gm', 'gmo', 'gp', 'gps', 'gpv', 'group', 'gsv', 'gv', 'gwmi', 'h',
            'history', 'icm', 'iex', 'ii', 'ipcsv', 'ipmo', 'irm', 'iwmi', 'iwr', 'kill', 'ls', 'man', 'md', 'measure',
            'mi', 'mount', 'move', 'mp', 'mv', 'nal', 'ndr', 'ni', 'nmo', 'nv', 'ogv', 'oh', 'popd', 'ps', 'pushd',
            'pwd', 'r', 'rd', 'rdr', 'ren', 'ri', 'rm', 'rmdir', 'rmo', 'rni', 'rnp', 'rp', 'rv', 'rvpa', 'rwmi',
            'sal', 'saps', 'sasv', 'sc', 'select', 'set', 'si', 'sl', 'sleep', 'sls', 'sort', 'sp', 'spps', 'spsv',
            'start', 'sv', 'swmi', 'tee', 'type', 'wget', 'where', 'write'
        )
        $used = @($script:commands | ForEach-Object { $_.GetCommandName() } | Where-Object { $_ -and ($aliases -contains $_) } | Sort-Object -Unique)
        $used | Should -BeNullOrEmpty
    }

    It 'passes arguments to cmdlets and functions by name, not by position' {
        $positional = foreach ($command in $script:commands) {
            $name = $command.GetCommandName()
            if ((-not $name) -or ($name -notmatch '^[A-Za-z]+-[A-Za-z]+$')) { continue }
            $expectsValue = $false
            foreach ($element in @($command.CommandElements | Select-Object -Skip 1)) {
                if ($element -is [System.Management.Automation.Language.CommandParameterAst]) {
                    $expectsValue = ($null -eq $element.Argument)
                    continue
                }
                $isSplat = ($element -is [System.Management.Automation.Language.VariableExpressionAst]) -and $element.Splatted
                if ((-not $isSplat) -and (-not $expectsValue)) {
                    "line $($command.Extent.StartLineNumber): $name"
                }
                $expectsValue = $false
            }
        }
        $positional | Should -BeNullOrEmpty
    }

    It 'uses no global variables and no Invoke-Expression' {
        $globals = @($script:syntax.Ast.FindAll({
                    param($node)
                    ($node -is [System.Management.Automation.Language.VariableExpressionAst]) -and $node.VariablePath.IsGlobal
                }, $true))
        $globals | Should -BeNullOrEmpty
        @($script:commands | Where-Object { $_.GetCommandName() -in @('Invoke-Expression', 'iex') }) | Should -BeNullOrEmpty
    }

    It 'never turns certificate validation off' {
        $script:scriptText | Should -Not -Match 'SkipCertificateCheck'
        $script:scriptText | Should -Not -Match 'ServerCertificateValidationCallback'
        $script:scriptText | Should -Not -Match 'TrustAllCertsPolicy'
    }
}

Describe 'MeshCentral deployment: operator tooling script <Name>' -ForEach $toolingScripts {
    It 'declares that it needs PowerShell 7' {
        (Get-ScriptSyntax -Path $FullName).Ast.ScriptRequirements.RequiredPSVersion.Major | Should -Be 7
    }
}

Describe 'MeshCentral deployment: endpoint script <Name>' -ForEach $endpointScripts {
    BeforeAll {
        $script:syntax = Get-ScriptSyntax -Path $FullName
        $script:scriptText = Get-Content -LiteralPath $FullName -Raw
    }

    It 'does not require PowerShell 6 or later' {
        $requirements = $script:syntax.Ast.ScriptRequirements
        if ($null -ne $requirements -and $null -ne $requirements.RequiredPSVersion) {
            $requirements.RequiredPSVersion.Major | Should -BeLessThan 6
        }
    }

    It 'says in its help that it is Windows PowerShell 5.1 compatible' {
        $script:syntax.Ast.GetHelpContent().Description | Should -Match 'Windows PowerShell 5\.1'
    }

    It 'uses no PowerShell 7 syntax' {
        $newSyntax = @($script:syntax.Ast.FindAll({
                    param($node)
                    ($node -is [System.Management.Automation.Language.TernaryExpressionAst]) -or
                    ($node -is [System.Management.Automation.Language.PipelineChainAst])
                }, $true))
        $newSyntax | Should -BeNullOrEmpty
        $newTokens = @($script:syntax.Tokens | Where-Object { [string]$_.Kind -in @('QuestionQuestion', 'QuestionQuestionEquals', 'QuestionDot', 'QuestionLBracket') })
        $newTokens | Should -BeNullOrEmpty
    }

    It 'uses no command, parameter or API that Windows PowerShell 5.1 lacks: <_>' -ForEach @(
        '\$IsWindows\b'
        '\$IsLinux\b'
        '\$IsMacOS\b'
        '-AsHashtable\b'
        '-Parallel\b'
        '-SslProtocol\b'
        '-NoEnumerate\b'
        'utf8NoBOM'
        '::ToHexString\('
        '::FromHexString\('
        'RandomNumberGenerator\]::(GetBytes|Fill|GetInt32)\('
        '\bRemove-Service\b'
        '\bJoin-String\b'
        '\bTest-Json\b'
        '\bGet-Error\b'
        '\bpwsh\b'
    ) {
        # Comment-based help is prose; only the code is checked.
        $code = [regex]::Replace($script:scriptText, '(?s)<#.*?#>', '')
        $code | Should -Not -Match $_
    }
}

Describe 'MeshCentral deployment: install script <Name>' -ForEach $installScripts {
    BeforeAll {
        $script:syntax = Get-ScriptSyntax -Path $FullName
        $script:scriptText = Get-Content -LiteralPath $FullName -Raw
        $functionExtents = @(Get-ScriptFunction -Path $FullName | ForEach-Object { $_.Extent })
        # Statements of the script body, outside every function definition.
        $script:mainNodes = @($script:syntax.Ast.FindAll({ param($node) $true }, $true) | Where-Object {
                $offset = $_.Extent.StartOffset
                -not @($functionExtents | Where-Object { ($offset -ge $_.StartOffset) -and ($offset -lt $_.EndOffset) })
            })
    }

    It 'can check both a SHA-256 hash and an Authenticode signer' {
        $script:scriptText | Should -Match 'Get-FileHash\b.*-Algorithm SHA256'
        $script:scriptText | Should -Match 'Get-AuthenticodeSignature\b'
    }

    It 'verifies the installer before the only place that runs it' {
        $verification = @($script:mainNodes | Where-Object {
                ($_ -is [System.Management.Automation.Language.CommandAst]) -and ($_.GetCommandName() -eq 'Test-MeshInstallerTrust')
            })
        $verification.Count | Should -Be 1
        $installArgument = @($script:mainNodes | Where-Object {
                ($_ -is [System.Management.Automation.Language.StringConstantExpressionAst]) -and ($_.Value -eq '-fullinstall')
            })
        $installArgument.Count | Should -Be 1
        $verification[0].Extent.StartOffset | Should -BeLessThan $installArgument[0].Extent.StartOffset

        # A failed verification throws, so the install below it is never reached.
        $guard = $verification[0].Parent
        while (($null -ne $guard) -and ($guard -isnot [System.Management.Automation.Language.IfStatementAst])) { $guard = $guard.Parent }
        $guard | Should -Not -BeNullOrEmpty
        @($guard.Clauses[0].Item2.FindAll({ param($node) $node -is [System.Management.Automation.Language.ThrowStatementAst] }, $true)).Count | Should -BeGreaterThan 0
    }

    It 'refuses to install when neither a hash nor a signer is pinned' {
        $script:scriptText | Should -Match 'Refusing to install'
    }

    It 'downloads over TLS 1.2 without following redirects' {
        $script:scriptText | Should -Match 'SecurityProtocolType\]::Tls12'
        $script:scriptText | Should -Match 'MaximumRedirection\s*=\s*0'
        [regex]::Replace($script:scriptText, '(?s)<#.*?#>', '') | Should -Not -Match 'http://'
    }

    It 'takes the server URL and the device group as parameters, with no literal default' {
        foreach ($parameter in $script:syntax.Ast.ParamBlock.Parameters) {
            $name = $parameter.Name.VariablePath.UserPath
            if ($name -notin @('ServerUrl', 'MeshGroupId', 'ExpectedSha256', 'ExpectedSignerThumbprint')) { continue }
            if ($null -eq $parameter.DefaultValue) { continue }
            $parameter.DefaultValue.Extent.Text | Should -Match '^\$env:[A-Z_0-9]+$' -Because "$name may default to an environment variable only"
        }
        @($script:syntax.Ast.ParamBlock.Parameters | ForEach-Object { $_.Name.VariablePath.UserPath }) | Should -Contain 'ServerUrl'
        @($script:syntax.Ast.ParamBlock.Parameters | ForEach-Object { $_.Name.VariablePath.UserPath }) | Should -Contain 'MeshGroupId'
    }

    It 'is idempotent: an installed agent is left alone unless -Force is given' {
        $script:scriptText | Should -Match '\$state\.Installed -and \$sameServer -and \(-not \$Force\)'
    }
}

Describe 'MeshCentral deployment: Intune detection and uninstall scripts' {
    It 'the detection script signals through exit code and output, as an Intune detection rule needs' {
        $text = Get-DeployText -RelativePath 'intune/Test-MeshAgent.ps1'
        $text | Should -Match '(?m)^\s*exit 0\s*$'
        $text | Should -Match '(?m)^\s*exit 1\s*$'
        $text | Should -Match 'Write-Output'
    }

    It 'the detection script exits 1 with no output when the service does not exist' -Skip:(-not $IsWindows) {
        $scriptPath = Join-Path -Path $script:deployRoot -ChildPath 'intune/Test-MeshAgent.ps1'
        $output = & pwsh -NoProfile -NonInteractive -File $scriptPath -ServiceName 'No Such MeshAgent Service 0'
        $LASTEXITCODE | Should -Be 1
        $output | Should -BeNullOrEmpty
    }

    It 'the uninstall script uses the agent''s own uninstaller' {
        Get-DeployText -RelativePath 'intune/Uninstall-MeshAgent.ps1' | Should -Match '-fulluninstall'
    }

    It 'the uninstall script exits 0 when there is nothing to remove' -Skip:(-not $IsWindows) {
        $scriptPath = Join-Path -Path $script:deployRoot -ChildPath 'intune/Uninstall-MeshAgent.ps1'
        $logPath = Join-Path -Path $TestDrive -ChildPath 'uninstall.log'
        $null = & pwsh -NoProfile -NonInteractive -File $scriptPath -ServiceName 'No Such MeshAgent Service 0' -LogPath $logPath
        $LASTEXITCODE | Should -Be 0
    }

    It 'the install script exits 1 and runs nothing when no hash or signer is pinned' -Skip:(-not $IsWindows) {
        $scriptPath = Join-Path -Path $script:deployRoot -ChildPath 'intune/Install-MeshAgent.ps1'
        $logPath = Join-Path -Path $TestDrive -ChildPath 'install.log'
        $marker = Join-Path -Path $TestDrive -ChildPath 'ran.txt'
        $fakeInstaller = Join-Path -Path $TestDrive -ChildPath 'fake-installer.cmd'
        Set-Content -LiteralPath $fakeInstaller -Value "@echo ran> `"$marker`""
        $null = & pwsh -NoProfile -NonInteractive -File $scriptPath -InstallerPath $fakeInstaller -ServiceName 'No Such MeshAgent Service 0' -LogPath $logPath 3>$null
        $LASTEXITCODE | Should -Be 1
        $marker | Should -Not -Exist
        Get-Content -LiteralPath $logPath -Raw | Should -Match 'FAILED'
    }
}

Describe 'MeshCentral deployment: helper functions shared between the endpoint scripts' {
    It 'are textually identical to the copies in intune/Install-MeshAgent.ps1' {
        $canonicalPath = Join-Path -Path $script:deployRoot -ChildPath 'intune/Install-MeshAgent.ps1'
        $canonical = @{}
        foreach ($function in (Get-ScriptFunction -Path $canonicalPath)) {
            $canonical[$function.Name] = $function.Extent.Text -replace '\r\n', "`n"
        }
        $compared = 0
        foreach ($relative in @('intune/Test-MeshAgent.ps1', 'intune/Uninstall-MeshAgent.ps1', 'rmm/Deploy-MeshAgent.ps1')) {
            foreach ($function in (Get-ScriptFunction -Path (Join-Path -Path $script:deployRoot -ChildPath $relative))) {
                $canonical.ContainsKey($function.Name) | Should -BeTrue -Because "$relative defines $($function.Name), which must come from Install-MeshAgent.ps1"
                ($function.Extent.Text -replace '\r\n', "`n") | Should -BeExactly $canonical[$function.Name] -Because "$($function.Name) in $relative must match Install-MeshAgent.ps1"
                $compared++
            }
        }
        $compared | Should -BeGreaterThan 0
    }
}

Describe 'MeshCentral deployment: installer verification (Test-MeshInstallerTrust)' {
    BeforeAll {
        $installPath = Join-Path -Path $script:deployRoot -ChildPath 'intune/Install-MeshAgent.ps1'
        . ([scriptblock]::Create((Get-ScriptFunctionText -Path $installPath -Name 'Test-MeshInstallerTrust', 'Get-MeshInstallerUri', 'Get-MeshAgentArchitectureId')))

        $script:installer = Join-Path -Path $TestDrive -ChildPath 'installer.bin'
        Set-Content -LiteralPath $script:installer -Value 'not a real installer' -NoNewline
        $script:installerHash = (Get-FileHash -LiteralPath $script:installer -Algorithm SHA256).Hash
        $script:wrongHash = '0' * 64
    }

    It 'accepts a file whose SHA-256 matches, in either letter case' {
        Test-MeshInstallerTrust -Path $script:installer -ExpectedSha256 $script:installerHash.ToUpperInvariant() | Should -BeTrue
        Test-MeshInstallerTrust -Path $script:installer -ExpectedSha256 $script:installerHash.ToLowerInvariant() | Should -BeTrue
    }

    It 'rejects a file whose SHA-256 differs' {
        Test-MeshInstallerTrust -Path $script:installer -ExpectedSha256 $script:wrongHash -WarningAction SilentlyContinue | Should -BeFalse
    }

    It 'rejects when no hash and no signer are supplied' {
        Test-MeshInstallerTrust -Path $script:installer -WarningAction SilentlyContinue | Should -BeFalse
    }

    It 'rejects a malformed hash' {
        Test-MeshInstallerTrust -Path $script:installer -ExpectedSha256 'abc123' -WarningAction SilentlyContinue | Should -BeFalse
    }

    It 'rejects a missing file' {
        $missing = Join-Path -Path $TestDrive -ChildPath 'missing.bin'
        Test-MeshInstallerTrust -Path $missing -ExpectedSha256 $script:wrongHash -WarningAction SilentlyContinue | Should -BeFalse
    }

    It 'rejects an unsigned file when a signer is pinned, even if the hash matches' -Skip:(-not $IsWindows) {
        $trust = @{
            Path                     = $script:installer
            ExpectedSha256           = $script:installerHash
            ExpectedSignerThumbprint = '0' * 40
            WarningAction            = 'SilentlyContinue'
        }
        Test-MeshInstallerTrust @trust | Should -BeFalse
    }

    It 'builds the device-group download URL and strips the mesh// prefix' {
        $groupId = 'A' * 64
        Get-MeshInstallerUri -ServerUrl 'https://mesh.example.com/' -MeshGroupId "mesh//$groupId" -AgentId 4 |
            Should -Be "https://mesh.example.com/meshagents?id=4&meshid=$groupId"
    }

    It 'percent-encodes the @ and $ characters of a device group ID' {
        $groupId = '@$' + ('A' * 62)
        Get-MeshInstallerUri -ServerUrl 'https://mesh.example.com' -MeshGroupId $groupId -AgentId 43 |
            Should -Be ('https://mesh.example.com/meshagents?id=43&meshid=%40%24' + ('A' * 62))
    }

    It 'rejects <Case>' -ForEach @(
        @{ Case = 'a plain http server URL'; Url = 'http://mesh.example.com'; Group = ('A' * 64) }
        @{ Case = 'a server URL with credentials'; Url = 'https://user:pw@mesh.example.com'; Group = ('A' * 64) }
        @{ Case = 'a server URL with a query string'; Url = 'https://mesh.example.com/?x=1'; Group = ('A' * 64) }
        @{ Case = 'a device group ID of the wrong length'; Url = 'https://mesh.example.com'; Group = ('A' * 63) }
        @{ Case = 'a device group ID with other characters'; Url = 'https://mesh.example.com'; Group = (('A' * 63) + '&') }
    ) {
        { Get-MeshInstallerUri -ServerUrl $Url -MeshGroupId $Group -AgentId 4 } | Should -Throw
    }

    It 'maps <Architecture> to MeshCentral agent ID <AgentId>' -ForEach @(
        @{ Architecture = 'AMD64'; AgentId = 4 }
        @{ Architecture = 'ARM64'; AgentId = 43 }
        @{ Architecture = 'x86'; AgentId = 3 }
    ) {
        $saved = @{ Native = $env:PROCESSOR_ARCHITEW6432; Process = $env:PROCESSOR_ARCHITECTURE }
        try {
            $env:PROCESSOR_ARCHITEW6432 = $null
            $env:PROCESSOR_ARCHITECTURE = $Architecture
            Get-MeshAgentArchitectureId | Should -Be $AgentId
        }
        finally {
            $env:PROCESSOR_ARCHITEW6432 = $saved.Native
            $env:PROCESSOR_ARCHITECTURE = $saved.Process
        }
    }

    It 'uses the native architecture from a 32-bit host process' {
        $saved = @{ Native = $env:PROCESSOR_ARCHITEW6432; Process = $env:PROCESSOR_ARCHITECTURE }
        try {
            $env:PROCESSOR_ARCHITEW6432 = 'AMD64'
            $env:PROCESSOR_ARCHITECTURE = 'x86'
            Get-MeshAgentArchitectureId | Should -Be 4
        }
        finally {
            $env:PROCESSOR_ARCHITEW6432 = $saved.Native
            $env:PROCESSOR_ARCHITECTURE = $saved.Process
        }
    }
}

Describe 'MeshCentral deployment: Linux RMM template' {
    BeforeAll {
        $script:shellText = Get-DeployText -RelativePath 'rmm/deploy-meshagent-linux.sh'
        $script:shellCode = @($script:shellText -split '\r?\n' | Where-Object { $_ -notmatch '^\s*#' }) -join "`n"
    }

    It 'has LF line endings and a bash shebang' {
        $script:shellText | Should -Not -Match "`r"
        $script:shellText | Should -Match '^#!/usr/bin/env bash'
    }

    It 'stops on errors' {
        $script:shellCode | Should -Match '(?m)^set -euo pipefail$'
    }

    It 'takes the server, device group and hash from the environment, and requires all three' {
        foreach ($name in @('MESH_SERVER_URL', 'MESH_GROUP_ID', 'MESH_AGENT_SHA256')) {
            $script:shellCode | Should -Match ('\$\{' + $name + ':-\}')
        }
        $script:shellCode | Should -Match 'MESH_AGENT_SHA256 is not set; refusing'
    }

    It 'downloads over HTTPS only, with no redirects and no http fallback' {
        $script:shellCode | Should -Match "--proto '=https'"
        $script:shellCode | Should -Match '--tlsv1\.2'
        $script:shellCode | Should -Match '--max-redirs 0'
        $script:shellCode | Should -Not -Match 'http://'
        $script:shellCode | Should -Not -Match '(--insecure|\s-k\s|--no-check-certificate)'
    }

    It 'verifies the SHA-256 before the binary is made executable or run' {
        $verify = $script:shellCode.IndexOf('sha256sum meshagent')
        $mismatch = $script:shellCode.IndexOf('SHA-256 mismatch')
        $chmod = $script:shellCode.IndexOf('chmod 755 meshagent')
        $run = $script:shellCode.IndexOf('./meshagent -fullinstall')
        $verify | Should -BeGreaterThan -1
        $mismatch | Should -BeGreaterThan $verify
        $chmod | Should -BeGreaterThan $mismatch
        $run | Should -BeGreaterThan $chmod
    }
}

Describe 'MeshCentral deployment: secret generation and configuration rendering' {
    BeforeAll {
        $script:secretScript = Join-Path -Path $script:deployRoot -ChildPath 'New-MeshCentralSecret.ps1'
        $script:configScript = Join-Path -Path $script:deployRoot -ChildPath 'New-MeshCentralConfig.ps1'
        $script:exampleFile = Join-Path -Path $script:deployRoot -ChildPath '.env.example'
        $script:templateFile = Join-Path -Path $script:deployRoot -ChildPath 'config.json.template'

        # A process environment variable overrides the file, so isolate the test from the caller's environment.
        $script:variableNames = @((Get-EnvExampleValue).Keys)
        $script:savedEnvironment = @{}
        foreach ($name in $script:variableNames) {
            $script:savedEnvironment[$name] = [System.Environment]::GetEnvironmentVariable($name)
            [System.Environment]::SetEnvironmentVariable($name, $null)
        }

        $script:workFolder = Join-Path -Path $TestDrive -ChildPath 'render'
        $null = New-Item -Path $script:workFolder -ItemType Directory
        $script:envFile = Join-Path -Path $script:workFolder -ChildPath '.env'
        $script:outputFile = Join-Path -Path $script:workFolder -ChildPath 'rendered/config.json'

        function Get-TestEnvValue {
            param([Parameter(Mandatory)][string]$Name)
            $line = @(Get-Content -LiteralPath $script:envFile | Where-Object { $_ -like "$Name=*" })[-1]
            $line.Substring($Name.Length + 1)
        }
    }

    AfterAll {
        foreach ($name in $script:variableNames) {
            [System.Environment]::SetEnvironmentVariable($name, $script:savedEnvironment[$name])
        }
    }

    It 'refuses to render while the secrets are still CHANGE_ME, and names them' {
        $render = @{
            TemplatePath = $script:templateFile
            EnvFile      = $script:exampleFile
            OutputPath   = $script:outputFile
        }
        $failure = { & $script:configScript @render } | Should -Throw -PassThru
        foreach ($name in @('MESHCENTRAL_SESSION_KEY', 'MESHCENTRAL_LOGIN_COOKIE_ENCRYPTION_KEY', 'MESHCENTRAL_BACKUP_ZIP_PASSWORD')) {
            $failure.Exception.Message | Should -Match $name
        }
        $script:outputFile | Should -Not -Exist
    }

    It 'creates .env from the example and generates the three secrets, reporting names only' {
        $result = & $script:secretScript -EnvFile $script:envFile -ExampleFile $script:exampleFile
        $script:envFile | Should -Exist
        @($result.Generated) | Sort-Object | Should -Be @('MESHCENTRAL_BACKUP_ZIP_PASSWORD', 'MESHCENTRAL_LOGIN_COOKIE_ENCRYPTION_KEY', 'MESHCENTRAL_SESSION_KEY')
        @($result.Unchanged).Count | Should -Be 0

        Get-TestEnvValue -Name 'MESHCENTRAL_LOGIN_COOKIE_ENCRYPTION_KEY' | Should -Match '^[0-9a-f]{160}$'
        Get-TestEnvValue -Name 'MESHCENTRAL_SESSION_KEY' | Should -Match '^[0-9a-f]{96}$'
        Get-TestEnvValue -Name 'MESHCENTRAL_BACKUP_ZIP_PASSWORD' | Should -Match '^[0-9a-f]{64}$'

        $printed = $result | Out-String
        $printed | Should -Not -Match '[0-9a-f]{32,}'
        Get-Content -LiteralPath $script:exampleFile -Raw | Should -Match 'MESHCENTRAL_SESSION_KEY=CHANGE_ME'
    }

    It 'is idempotent: a second run changes nothing' {
        $before = Get-Content -LiteralPath $script:envFile -Raw
        $result = & $script:secretScript -EnvFile $script:envFile -ExampleFile $script:exampleFile
        @($result.Generated).Count | Should -Be 0
        @($result.Unchanged).Count | Should -Be 3
        Get-Content -LiteralPath $script:envFile -Raw | Should -BeExactly $before
    }

    It 'emits the portal key as the first 64 hex characters of the login-token key' {
        $portalKey = & $script:secretScript -EnvFile $script:envFile -EmitPortalTokenKey
        $portalKey | Should -Match '^[0-9a-f]{64}$'
        (Get-TestEnvValue -Name 'MESHCENTRAL_LOGIN_COOKIE_ENCRYPTION_KEY').Substring(0, 64) | Should -BeExactly $portalKey
    }

    It 'renders a configuration with every placeholder resolved' {
        $render = @{
            TemplatePath = $script:templateFile
            EnvFile      = $script:envFile
            OutputPath   = $script:outputFile
        }
        $result = & $script:configScript @render
        $script:outputFile | Should -Exist
        $result.Variables | Should -Contain 'PORTAL_ORIGIN'

        $text = Get-Content -LiteralPath $script:outputFile -Raw
        $text | Should -Not -Match '\$\{'
        $text | Should -Not -Match 'CHANGE_ME'
        $config = $text | ConvertFrom-Json -AsHashtable -Depth 64

        $config['settings']['cert'] | Should -Be 'mesh.example.com'
        $config['settings']['tlsOffload'] | Should -Be '172.30.250.1'
        @($config['settings']['allowedFramingOrigins']) | Should -Be @('https://portal.example.com')
        $config['settings']['LoginCookieEncryptionKey'] | Should -BeExactly (Get-TestEnvValue -Name 'MESHCENTRAL_LOGIN_COOKIE_ENCRYPTION_KEY')
        $config['settings']['sessionKey'] | Should -BeExactly (Get-TestEnvValue -Name 'MESHCENTRAL_SESSION_KEY')
        $config['domains']['']['certUrl'] | Should -Be 'https://mesh.example.com:443/'
        $days = $config['domains']['']['sessionRecording']['maxRecordingDays']
        $days | Should -Be 30
        ($days -is [int]) -or ($days -is [long]) | Should -BeTrue -Because 'MeshCentral expects a number, not a string'
    }

    It 'lets a process environment variable override the file, and validates it' {
        $render = @{
            TemplatePath = $script:templateFile
            EnvFile      = $script:envFile
            OutputPath   = (Join-Path -Path $script:workFolder -ChildPath 'override/config.json')
        }
        try {
            $env:PORTAL_ORIGIN = 'https://other.example.com'
            $null = & $script:configScript @render
            $config = Get-Content -LiteralPath $render.OutputPath -Raw | ConvertFrom-Json -AsHashtable -Depth 64
            @($config['settings']['allowedFramingOrigins']) | Should -Be @('https://other.example.com')

            $env:PORTAL_ORIGIN = 'http://portal.example.com/'
            { & $script:configScript @render } | Should -Throw -ExpectedMessage '*PORTAL_ORIGIN must be an https:// origin*'
        }
        finally {
            $env:PORTAL_ORIGIN = $null
        }
    }

    It 'rejects a malformed login-token key without printing it' {
        $badEnv = Join-Path -Path $script:workFolder -ChildPath 'bad.env'
        $badValue = 'not-a-hex-key-value'
        $lines = Get-Content -LiteralPath $script:envFile | ForEach-Object {
            if ($_ -like 'MESHCENTRAL_LOGIN_COOKIE_ENCRYPTION_KEY=*') { "MESHCENTRAL_LOGIN_COOKIE_ENCRYPTION_KEY=$badValue" } else { $_ }
        }
        Set-Content -LiteralPath $badEnv -Value $lines
        $render = @{
            TemplatePath = $script:templateFile
            EnvFile      = $badEnv
            OutputPath   = (Join-Path -Path $script:workFolder -ChildPath 'bad/config.json')
        }
        $failure = { & $script:configScript @render } | Should -Throw -PassThru
        $failure.Exception.Message | Should -Match 'MESHCENTRAL_LOGIN_COOKIE_ENCRYPTION_KEY must be exactly 160 hex characters'
        $failure.Exception.Message | Should -Not -Match $badValue
        $render.OutputPath | Should -Not -Exist
    }
}

Describe 'MeshCentral deployment: session recording export hook' {
    BeforeAll {
        $script:exportScript = Join-Path -Path $script:deployRoot -ChildPath 'Export-MeshSessionRecording.ps1'
        . ([scriptblock]::Create((Get-ScriptFunctionText -Path $script:exportScript -Name 'ConvertTo-MeshNodeIdHex', 'Get-MeshRecordingStartTime')))

        function New-TestRecording {
            # Writes a file shaped like a MeshCentral .mcrec: a 16-byte block header (type 1,
            # flags, size, time; big-endian) followed by the JSON metadata block.
            param(
                [Parameter(Mandatory)][string]$Path,
                [Parameter(Mandatory)][string]$NodeId,
                [Parameter()][int]$PayloadBytes = 64
            )
            $metadata = [ordered]@{
                magic      = 'MeshCentralRelaySession'
                ver        = 1
                userid     = 'user//portal-broker'
                username   = 'portal-broker'
                protocol   = 2
                nodeid     = $NodeId
                devicename = 'WS01'
            } | ConvertTo-Json -Compress
            $block = [System.Text.Encoding]::UTF8.GetBytes($metadata)
            $header = [byte[]]::new(16)
            $header[1] = 1
            $header[4] = [byte](($block.Length -shr 24) -band 0xFF)
            $header[5] = [byte](($block.Length -shr 16) -band 0xFF)
            $header[6] = [byte](($block.Length -shr 8) -band 0xFF)
            $header[7] = [byte]($block.Length -band 0xFF)
            $payload = [byte[]]::new($PayloadBytes)
            [System.IO.File]::WriteAllBytes($Path, [byte[]]($header + $block + $payload))
        }

        $script:savedToken = $env:MESH_TEST_PORTAL_TOKEN
        $script:savedClientSecret = $env:MESH_TEST_PORTAL_CLIENT_SECRET
    }

    AfterAll {
        $env:MESH_TEST_PORTAL_TOKEN = $script:savedToken
        $env:MESH_TEST_PORTAL_CLIENT_SECRET = $script:savedClientSecret
    }

    Context 'node IDs and file names' {
        It 'converts a node ID to 96 hex characters' {
            ConvertTo-MeshNodeIdHex -NodeId ('node//' + ('A' * 64)) | Should -BeExactly ('0' * 96)
        }

        It 'maps the @ and $ of MeshCentral''s base64 form' {
            $hex = ConvertTo-MeshNodeIdHex -NodeId ('@$' + ('A' * 62))
            $hex | Should -BeExactly ('fbf0' + ('0' * 92))
        }

        It 'returns nothing for a value that is not a 48-byte node ID' {
            ConvertTo-MeshNodeIdHex -NodeId 'node//short' | Should -BeNullOrEmpty
            ConvertTo-MeshNodeIdHex -NodeId '' | Should -BeNullOrEmpty
        }

        It 'reads the UTC start time from a recording file name' {
            $started = Get-MeshRecordingStartTime -Name 'relaysession-2026-01-02-03-04-05-user-WS01.mcrec'
            $started | Should -Be ([datetime]::new(2026, 1, 2, 3, 4, 5, [System.DateTimeKind]::Utc))
            $started.Kind | Should -Be ([System.DateTimeKind]::Utc)
            Get-MeshRecordingStartTime -Name 'notes.mcrec' | Should -BeNullOrEmpty
        }
    }

    Context 'list mode' {
        BeforeAll {
            $script:listFolder = Join-Path -Path $TestDrive -ChildPath 'list'
            $null = New-Item -Path (Join-Path -Path $script:listFolder -ChildPath 'archived') -ItemType Directory -Force

            $finished = Join-Path -Path $script:listFolder -ChildPath 'relaysession-2026-01-02-03-04-05-user-WS01.mcrec'
            New-TestRecording -Path $finished -NodeId ('node//' + ('A' * 64))
            (Get-Item -LiteralPath $finished).LastWriteTimeUtc = [datetime]::UtcNow.AddHours(-1)

            New-TestRecording -Path (Join-Path -Path $script:listFolder -ChildPath 'relaysession-2026-01-02-04-00-00-user-WS02.mcrec') -NodeId ('node//' + ('A' * 64))
            Set-Content -LiteralPath (Join-Path -Path $script:listFolder -ChildPath 'relaysession-2026-01-02-05-00-00-broken.mcrec') -Value 'not a recording'
            Set-Content -LiteralPath (Join-Path -Path $script:listFolder -ChildPath 'readme.txt') -Value 'ignored'
            New-TestRecording -Path (Join-Path -Path $script:listFolder -ChildPath 'archived/relaysession-2025-12-31-00-00-00-old.mcrec') -NodeId ('node//' + ('A' * 64))

            $script:listed = @(& $script:exportScript -RecordingsPath $script:listFolder)
        }

        It 'lists only the top-level .mcrec files' {
            $script:listed.Count | Should -Be 3
            $script:listed.Name | Should -Not -Contain 'readme.txt'
            $script:listed.Name | Should -Not -Contain 'relaysession-2025-12-31-00-00-00-old.mcrec'
        }

        It 'reads the device, user, protocol and start time of a recording' {
            $item = $script:listed | Where-Object { $_.Name -like '*WS01.mcrec' }
            $item.HasValidHeader | Should -BeTrue
            $item.NodeId | Should -Be ('node//' + ('A' * 64))
            $item.NodeIdHex | Should -BeExactly ('0' * 96)
            $item.UserId | Should -Be 'user//portal-broker'
            $item.Protocol | Should -Be 2
            $item.DeviceName | Should -Be 'WS01'
            $item.StartedUtc | Should -Be ([datetime]::new(2026, 1, 2, 3, 4, 5, [System.DateTimeKind]::Utc))
            $item.ExceedsPortalLimit | Should -BeFalse
        }

        It 'marks a recording complete only after it has been idle for the minimum age' {
            ($script:listed | Where-Object { $_.Name -like '*WS01.mcrec' }).IsComplete | Should -BeTrue
            ($script:listed | Where-Object { $_.Name -like '*WS02.mcrec' }).IsComplete | Should -BeFalse
        }

        It 'reports a file without a recording header instead of failing' {
            $item = $script:listed | Where-Object { $_.Name -like '*broken.mcrec' }
            $item.HasValidHeader | Should -BeFalse
            $item.NodeIdHex | Should -BeNullOrEmpty
        }

        It 'fails when the folder does not exist' {
            { & $script:exportScript -RecordingsPath (Join-Path -Path $TestDrive -ChildPath 'no-such-folder') } | Should -Throw -ExpectedMessage 'Recordings folder not found*'
        }
    }

    Context 'archive mode' {
        BeforeEach {
            $script:archiveFolder = Join-Path -Path $TestDrive -ChildPath ('archive-' + [guid]::NewGuid().ToString('N'))
            $null = New-Item -Path $script:archiveFolder -ItemType Directory
            $script:recording = Join-Path -Path $script:archiveFolder -ChildPath 'relaysession-2026-01-02-03-04-05-user-WS01.mcrec'
            New-TestRecording -Path $script:recording -NodeId ('node//' + ('A' * 64))
            $script:recordingHash = (Get-FileHash -LiteralPath $script:recording -Algorithm SHA256).Hash.ToLowerInvariant()

            $env:MESH_TEST_PORTAL_TOKEN = 'test-token'
            $env:MESH_TEST_PORTAL_CLIENT_SECRET = $null
            $script:archive = @{
                Path                            = $script:recording
                PortalBaseUrl                   = 'https://portal.example.com/'
                TenantId                        = 'tenant-1'
                SessionId                       = 'session 1'
                TokenEnvironmentVariable        = 'MESH_TEST_PORTAL_TOKEN'
                ClientSecretEnvironmentVariable = 'MESH_TEST_PORTAL_CLIENT_SECRET'
            }
            $script:captured = [hashtable]::Synchronized(@{})
        }

        It 'uploads the recording with its SHA-256, then moves it to the archived folder' {
            $box = $script:captured
            Mock -CommandName Invoke-RestMethod -MockWith ({
                param($Uri, $Method, $Headers, $ContentType, $Body)
                $parsedBody = $Body | ConvertFrom-Json
                $box['Request'] = @{ Uri = $Uri; Method = $Method; Headers = $Headers; ContentType = $ContentType; Body = $parsedBody }
                [pscustomobject]@{ sha256 = $parsedBody.expectedSha256; artifactId = 'artifact-1'; sizeBytes = 1 }
            }.GetNewClosure())

            $result = & $script:exportScript @script:archive -DurationSeconds 90

            Should -Invoke -CommandName Invoke-RestMethod -Times 1 -Exactly
            $req = $script:captured['Request']
            $req.Uri.AbsoluteUri | Should -Be 'https://portal.example.com/v1/tenants/tenant-1/remote-control/sessions/session%201/recording'
            [string]$req.Method | Should -Be 'Post'
            $req.ContentType | Should -Be 'application/json'
            $req.Headers['Authorization'] | Should -BeExactly 'Bearer test-token'
            $req.Headers.ContainsKey('X-Client-Secret') | Should -BeFalse
            $req.Body.filename | Should -Be 'relaysession-2026-01-02-03-04-05-user-WS01.mcrec'
            $req.Body.expectedSha256 | Should -BeExactly $script:recordingHash
            $req.Body.durationSeconds | Should -Be 90
            $uploaded = [System.Convert]::FromBase64String($req.Body.contentBase64)
            $stream = [System.IO.MemoryStream]::new($uploaded)
            (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash.ToLowerInvariant() | Should -BeExactly $script:recordingHash

            $result.ArtifactId | Should -Be 'artifact-1'
            $result.Sha256 | Should -BeExactly $script:recordingHash
            $script:recording | Should -Not -Exist
            $result.ArchivedTo | Should -Exist
            Split-Path -Path (Split-Path -Path $result.ArchivedTo -Parent) -Leaf | Should -Be 'archived'
            ($result | Out-String) | Should -Not -Match 'test-token'
        }

        It 'sends the client secret header when its environment variable is set' {
            $box = $script:captured
            Mock -CommandName Invoke-RestMethod -MockWith ({
                param($Headers, $Body)
                $parsedBody = $Body | ConvertFrom-Json
                $box['Request'] = @{ Headers = $Headers; Body = $parsedBody }
                [pscustomobject]@{ sha256 = $parsedBody.expectedSha256; artifactId = 'artifact-2' }
            }.GetNewClosure())
            $env:MESH_TEST_PORTAL_CLIENT_SECRET = 'test-client-value'
            $null = & $script:exportScript @script:archive -KeepInPlace
            $script:captured['Request'].Headers['X-Client-Secret'] | Should -BeExactly 'test-client-value'
            $script:recording | Should -Exist -Because '-KeepInPlace leaves the file where it is'
        }

        It 'leaves the file in place when the portal reports a different SHA-256' {
            Mock -CommandName Invoke-RestMethod -MockWith { [pscustomobject]@{ sha256 = ('0' * 64); artifactId = 'artifact-3' } }
            { & $script:exportScript @script:archive } | Should -Throw -ExpectedMessage '*did not confirm the SHA-256*'
            $script:recording | Should -Exist
        }

        It 'leaves the file in place when the portal''s answer has no SHA-256' {
            Mock -CommandName Invoke-RestMethod -MockWith { [pscustomobject]@{ ok = $true } }
            { & $script:exportScript @script:archive } | Should -Throw -ExpectedMessage '*did not confirm the SHA-256*'
            $script:recording | Should -Exist
        }

        It 'refuses a portal URL that is not https and sends nothing' {
            Mock -CommandName Invoke-RestMethod -MockWith { throw 'must not be called' }
            $script:archive.PortalBaseUrl = 'http://portal.example.com'
            { & $script:exportScript @script:archive } | Should -Throw -ExpectedMessage '*https*'
            Should -Invoke -CommandName Invoke-RestMethod -Times 0 -Exactly
        }

        It 'refuses to run without a token in the environment and sends nothing' {
            Mock -CommandName Invoke-RestMethod -MockWith { throw 'must not be called' }
            $env:MESH_TEST_PORTAL_TOKEN = $null
            { & $script:exportScript @script:archive } | Should -Throw -ExpectedMessage '*MESH_TEST_PORTAL_TOKEN is not set*'
            Should -Invoke -CommandName Invoke-RestMethod -Times 0 -Exactly
        }

        It 'refuses a recording above the portal''s 50 MB limit and sends nothing' {
            Mock -CommandName Invoke-RestMethod -MockWith { throw 'must not be called' }
            $stream = [System.IO.File]::Open($script:recording, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Write)
            try { $stream.SetLength((50 * 1024 * 1024) + 1) } finally { $stream.Dispose() }
            { & $script:exportScript @script:archive } | Should -Throw -ExpectedMessage '*accepts at most*'
            Should -Invoke -CommandName Invoke-RestMethod -Times 0 -Exactly
            $script:recording | Should -Exist
        }

        It 'has no token parameter: the token can only come from the environment' {
            $parameters = @((Get-ScriptSyntax -Path $script:exportScript).Ast.ParamBlock.Parameters | ForEach-Object { $_.Name.VariablePath.UserPath })
            $parameters | Where-Object { $_ -match '^(Token|AccessToken|BearerToken|ClientSecret|Password)$' } | Should -BeNullOrEmpty
        }
    }
}

Describe 'MeshCentral deployment: documentation' {
    It 'the runbook covers <_>' -ForEach @(
        'Prerequisites'
        'First start'
        'TLS reverse proxy'
        'Portal login-token handoff'
        'Device-group model'
        'Session recording'
        'Backup'
        'Upgrade'
        'Hardening checklist'
        'What was not verified'
    ) {
        Get-DeployText -RelativePath 'README.md' | Should -Match ('(?m)^##\s+' + [regex]::Escape($_))
    }

    It 'the runbook explains how to pin the image by digest' {
        $readme = Get-DeployText -RelativePath 'README.md'
        $readme | Should -Match 'imagetools inspect'
        $readme | Should -Match '@sha256:<digest>'
    }

    It 'the runbook says that the stack was not started' {
        Get-DeployText -RelativePath 'README.md' | Should -Match 'has not been started'
    }

    It 'ADR 0021 carries the operational defaults addendum and links to the deployment folder' {
        $adrPath = Join-Path -Path $script:repoRoot -ChildPath 'docs/adr/0021-remote-control-via-embedded-meshcentral.md'
        $adr = Get-Content -LiteralPath $adrPath -Raw
        $adr | Should -Match '(?m)^## Addendum .* Operational defaults \(2026-12-11\)'
        $adr | Should -Match '\.\./\.\./deploy/meshcentral/README\.md'
        Join-Path -Path (Split-Path -Path $adrPath -Parent) -ChildPath '../../deploy/meshcentral/README.md' | Should -Exist
    }
}
