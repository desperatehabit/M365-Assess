#Requires -Modules Pester
<#
.SYNOPSIS
    Read-only and convention guardrails for the Network collectors (EPIC-047).
.DESCRIPTION
    The network and hypervisor collectors promise to change nothing on the devices they
    read. The collector suites prove that by watching every request a run sends; this
    suite proves it from the source, so a new code path cannot quietly add a write:

      - the repo's read-only scan (scripts/Test-CollectorReadOnly.ps1) is clean,
      - device HTTP is sent from exactly two helper functions, one GET-only and one
        limited to fixed sign-in and sign-out paths,
      - the script sent to a Hyper-V host calls only read commands,
      - the portal sender can only POST to the portal's two fleet routes, and no
        collector calls it.

    It also pins the repo conventions the collectors must keep (help on every function,
    no line continuations, no status literals that the emission audit counts).
#>

Describe 'Network collectors read-only guardrails' {
    BeforeAll {
        $script:repoRoot = (Resolve-Path (Join-Path -Path $PSScriptRoot -ChildPath '../..')).Path
        $script:networkRoot = Join-Path -Path $script:repoRoot -ChildPath 'src/M365-Assess/Network'
        . (Join-Path -Path $script:repoRoot -ChildPath 'scripts/Test-CollectorReadOnly.ps1')

        $script:parsed = @{}
        foreach ($file in Get-ChildItem -LiteralPath $script:networkRoot -Filter '*.ps1' -File) {
            $tokens = $null
            $errors = $null
            $ast = [System.Management.Automation.Language.Parser]::ParseFile($file.FullName, [ref]$tokens, [ref]$errors)
            $script:parsed[$file.Name] = [pscustomobject]@{
                Name   = $file.Name
                Path   = $file.FullName
                Ast    = $ast
                Tokens = $tokens
                Errors = $errors
                Text   = Get-Content -LiteralPath $file.FullName -Raw
            }
        }

        function Get-TestCommand {
            # Every command call in a syntax tree, with the function it sits in.
            param([Parameter(Mandatory)]$Ast)
            $Ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.CommandAst] }, $true) | ForEach-Object {
                $owner = $_.Parent
                while ($owner -and $owner -isnot [System.Management.Automation.Language.FunctionDefinitionAst]) { $owner = $owner.Parent }
                $ownerName = $null
                if ($owner) { $ownerName = $owner.Name }
                [pscustomobject]@{ Name = $_.GetCommandName(); Function = $ownerName; Ast = $_ }
            }
        }
        function Get-TestParameterValue {
            # The constant value given to a named parameter of one command call.
            param([Parameter(Mandatory)]$CommandAst, [Parameter(Mandatory)][string]$Name)
            $elements = $CommandAst.CommandElements
            for ($index = 1; $index -lt $elements.Count - 1; $index++) {
                $element = $elements[$index]
                if ($element -is [System.Management.Automation.Language.CommandParameterAst] -and $element.ParameterName -eq $Name) {
                    return $elements[$index + 1].Extent.Text
                }
            }
        }
    }

    It 'has the five expected scripts and they all parse' {
        $script:parsed.Keys | Sort-Object | Should -Be @(
            'Get-FirewallPosture.ps1', 'Get-HyperVPosture.ps1', 'Get-UniFiPosture.ps1', 'NetworkPostureHelper.ps1',
            'Send-NetworkPostureReport.ps1')
        foreach ($file in $script:parsed.Values) {
            $file.Errors.Count | Should -Be 0 -Because "$($file.Name) must parse"
        }
    }

    It 'passes the repo read-only scan' {
        $violations = @(Test-CollectorReadOnly -Path $script:networkRoot)
        $detail = ($violations | ForEach-Object { "$($_.Cmdlet) at $($_.File):$($_.Line)" }) -join '; '
        $violations.Count | Should -Be 0 -Because "the Network collectors must not call a mutating cmdlet ($detail)"
    }

    Context 'HTTP requests' {
        It 'sends HTTP only from the two helper functions and the portal sender' {
            foreach ($file in $script:parsed.Values) {
                $senders = @(Get-TestCommand -Ast $file.Ast | Where-Object { $_.Name -in @('Invoke-RestMethod', 'Invoke-WebRequest') })
                if ($file.Name -eq 'NetworkPostureHelper.ps1') {
                    $senders.Name | Sort-Object -Unique | Should -Be 'Invoke-RestMethod'
                    $senders.Function | Sort-Object | Should -Be @('Invoke-NetworkPostureRestGet', 'Invoke-NetworkPostureSessionRequest')
                }
                elseif ($file.Name -eq 'Send-NetworkPostureReport.ps1') {
                    $senders.Name | Should -Be @('Invoke-RestMethod')
                    $senders.Function | Should -Be @('Invoke-NetworkPosturePortalPost')
                }
                else {
                    $senders.Count | Should -Be 0 -Because "$($file.Name) must read devices through the helper"
                }
            }
        }

        It 'has no other way to reach the network or run generated code' {
            foreach ($file in $script:parsed.Values) {
                $names = @(Get-TestCommand -Ast $file.Ast | ForEach-Object { $_.Name })
                foreach ($forbidden in @('Invoke-Expression', 'Start-Process', 'Start-Job', 'Invoke-CimMethod', 'Invoke-WmiMethod', 'Send-MailMessage', 'curl', 'wget', 'iwr', 'irm', 'iex')) {
                    $names | Should -Not -Contain $forbidden -Because "$($file.Name) must not call $forbidden"
                }
                $file.Text | Should -Not -Match 'HttpClient|WebClient|HttpWebRequest|TcpClient|Sockets\.' -Because "$($file.Name) must not open its own connections"
            }
        }

        It 'gives the GET helper no way to send another method or a body' {
            $helper = $script:parsed['NetworkPostureHelper.ps1'].Ast
            $function = $helper.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Invoke-NetworkPostureRestGet' }, $true)
            $parameters = $function.Body.ParamBlock.Parameters.Name.VariablePath.UserPath
            $parameters | Should -Not -Contain 'Method'
            $parameters | Should -Not -Contain 'Body'
            $parameters | Should -Not -Contain 'InFile'
            $function.Extent.Text | Should -Match "Method\s+=\s+'Get'"
            $function.Extent.Text | Should -Not -Match "(?i)'(Post|Put|Patch|Delete)'"
        }

        It 'limits the session helper to Post and Delete on five fixed sign-in and sign-out paths' {
            $helper = $script:parsed['NetworkPostureHelper.ps1'].Ast
            $function = $helper.Find({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Invoke-NetworkPostureSessionRequest' }, $true)
            $method = $function.Body.ParamBlock.Parameters | Where-Object { $_.Name.VariablePath.UserPath -eq 'Method' }
            $validateSet = $method.Attributes | Where-Object { $_.TypeName.Name -eq 'ValidateSet' }
            $validateSet.PositionalArguments.Value | Should -Be @('Post', 'Delete')

            $assignment = $function.Find({
                    param($node)
                    $node -is [System.Management.Automation.Language.AssignmentStatementAst] -and $node.Left.Extent.Text -eq '$sessionPaths'
                }, $true)
            $paths = $assignment.Right.FindAll({ param($node) $node -is [System.Management.Automation.Language.StringConstantExpressionAst] }, $true).Value
            $paths | Sort-Object | Should -Be @('/api/auth/login', '/api/auth/logout', '/api/login', '/api/logout', '/api/sonicos/auth')
        }

        It 'calls the session helper only to sign in and sign out: <File>' -ForEach @(
            @{ File = 'Get-UniFiPosture.ps1'; Methods = @('Post', 'Post') }
            @{ File = 'Get-FirewallPosture.ps1'; Methods = @('Post', 'Delete') }
            @{ File = 'Get-HyperVPosture.ps1'; Methods = @() }
            @{ File = 'Send-NetworkPostureReport.ps1'; Methods = @() }
        ) {
            $calls = @(Get-TestCommand -Ast $script:parsed[$File].Ast | Where-Object { $_.Name -eq 'Invoke-NetworkPostureSessionRequest' })
            $calls.Count | Should -Be $Methods.Count
            $used = @($calls | ForEach-Object { Get-TestParameterValue -CommandAst $_.Ast -Name 'Method' })
            $used | Should -Be $Methods
            foreach ($call in $calls) {
                $target = Get-TestParameterValue -CommandAst $call.Ast -Name 'Uri'
                $target | Should -Match '(\$signInPath|\$signOutPath|/auth)"$' -Because 'the address must be a sign-in or sign-out path'
            }
        }

        It 'never writes a key, token or password to a stream' {
            foreach ($file in $script:parsed.Values) {
                $writers = @(Get-TestCommand -Ast $file.Ast | Where-Object { $_.Name -in @('Write-Host', 'Write-Verbose', 'Write-Debug', 'Write-Information', 'Write-Output', 'Write-Warning', 'Write-Error') })
                foreach ($writer in $writers) {
                    $writer.Ast.Extent.Text | Should -Not -Match '(?i)ApiKey|ApiToken|AccessToken|ClientSecret|Credential|Password|passphrase|\$Token|\$Headers' -Because "$($file.Name) must not print credentials"
                }
            }
        }
    }

    Context 'the portal sender' {
        BeforeAll {
            $script:senderFile = $script:parsed['Send-NetworkPostureReport.ps1']
            $script:portalPost = $script:senderFile.Ast.Find({
                    param($node)
                    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Invoke-NetworkPosturePortalPost'
                }, $true)
        }

        It 'can only POST, and only to the fleet device and device fact routes' {
            $script:portalPost | Should -Not -BeNullOrEmpty
            $parameters = $script:portalPost.Body.ParamBlock.Parameters.Name.VariablePath.UserPath
            $parameters | Should -Not -Contain 'Method'
            $script:portalPost.Extent.Text | Should -Match "Method\s+=\s+'Post'"
            $script:portalPost.Extent.Text | Should -Not -Match "(?i)'(Put|Patch|Delete)'"
            $script:portalPost.Extent.Text | Should -Match ([regex]::Escape("'^/v1/tenants/[A-Za-z0-9._%-]+/fleet-devices(/[A-Za-z0-9._%-]+/facts)?`$'"))
        }

        It 'never reads a device: it does not call the GET or session helpers, or remoting' {
            $names = @(Get-TestCommand -Ast $script:senderFile.Ast | ForEach-Object { $_.Name })
            foreach ($name in @('Invoke-NetworkPostureRestGet', 'Invoke-NetworkPostureSessionRequest', 'Invoke-Command', 'Get-CimInstance')) {
                $names | Should -Not -Contain $name
            }
        }

        It 'is never called by a collector or the helper' {
            # Help text may name the portal route a report row is shaped for, so this looks at
            # code only: the commands a file calls and the strings it builds.
            foreach ($name in @('Get-FirewallPosture.ps1', 'Get-HyperVPosture.ps1', 'Get-UniFiPosture.ps1', 'NetworkPostureHelper.ps1')) {
                $ast = $script:parsed[$name].Ast
                $called = @(Get-TestCommand -Ast $ast | ForEach-Object { $_.Name })
                $called | Should -Not -Contain 'Invoke-NetworkPosturePortalPost' -Because "$name reads devices and must not send to the portal"
                @($called | Where-Object { $_ -match 'Send-NetworkPostureReport' }).Count | Should -Be 0 -Because "$name must not run the sender"
                $strings = @($ast.FindAll({
                            param($node)
                            $node -is [System.Management.Automation.Language.StringConstantExpressionAst] -or
                            $node -is [System.Management.Automation.Language.ExpandableStringExpressionAst]
                        }, $true) | ForEach-Object { $_.Extent.Text })
                @($strings | Where-Object { $_ -match 'Send-NetworkPostureReport|/v1/tenants' }).Count |
                    Should -Be 0 -Because "$name must not build a portal address or a path to the sender"
            }
        }

        It 'supports -WhatIf' {
            $binding = $script:senderFile.Ast.ParamBlock.Attributes | Where-Object { $_.TypeName.Name -eq 'CmdletBinding' }
            $binding.NamedArguments.ArgumentName | Should -Contain 'SupportsShouldProcess'
            $script:senderFile.Text | Should -Match '\$PSCmdlet\.ShouldProcess\('
        }
    }

    Context 'the Hyper-V host script' {
        BeforeAll {
            $hyperV = $script:parsed['Get-HyperVPosture.ps1'].Ast
            $assignment = $hyperV.Find({
                    param($node)
                    $node -is [System.Management.Automation.Language.AssignmentStatementAst] -and $node.Left.Extent.Text -eq '$script:HyperVSnapshotScript'
                }, $false)
            $script:hostScript = $assignment.Right.Find({ param($node) $node -is [System.Management.Automation.Language.ScriptBlockExpressionAst] }, $true)
        }

        It 'calls only read commands on the host' {
            $script:hostScript | Should -Not -BeNullOrEmpty
            $allowed = @('Confirm-SecureBootUEFI', 'ForEach-Object', 'Get-BitLockerVolume', 'Get-CimInstance', 'Get-Command', 'Get-HotFix',
                'Get-ItemProperty', 'Get-NetFirewallProfile', 'Get-Tpm', 'Get-VM', 'Get-VMFirmware', 'Get-VMSecurity',
                'Get-WindowsFeature', 'Read-HostSection', 'Select-Object', 'Sort-Object', 'Where-Object')
            $commands = @(Get-TestCommand -Ast $script:hostScript | ForEach-Object { $_.Name } | Where-Object { $_ } | Sort-Object -Unique)
            $commands.Count | Should -BeGreaterThan 5
            foreach ($command in $commands) {
                $command | Should -BeIn $allowed -Because 'the script sent to a Hyper-V host must stay read-only'
            }
        }

        It 'invokes no command by a computed name' {
            $computed = @($script:hostScript.FindAll({ param($node) $node -is [System.Management.Automation.Language.CommandAst] }, $true) |
                    Where-Object { -not $_.GetCommandName() -and $_.InvocationOperator -ne 'Ampersand' })
            $computed.Count | Should -Be 0
        }

        It 'never asks BitLocker for a recovery password or key' {
            $script:hostScript.Extent.Text | Should -Not -Match '(?i)RecoveryPassword\b(?!'')|KeyProtectorId|ExternalKey|manage-bde'
            $script:hostScript.Extent.Text | Should -Match 'KeyProtectorType'
        }

        It 'is the only script the collector runs remotely' {
            $remote = @(Get-TestCommand -Ast $script:parsed['Get-HyperVPosture.ps1'].Ast | Where-Object { $_.Name -eq 'Invoke-Command' })
            $remote.Count | Should -Be 1
            $script:parsed['Get-HyperVPosture.ps1'].Text | Should -Match 'ScriptBlock\s+=\s+\$script:HyperVSnapshotScript'
            foreach ($name in @('Get-UniFiPosture.ps1', 'Get-FirewallPosture.ps1', 'NetworkPostureHelper.ps1', 'Send-NetworkPostureReport.ps1')) {
                @(Get-TestCommand -Ast $script:parsed[$name].Ast | Where-Object { $_.Name -eq 'Invoke-Command' }).Count | Should -Be 0
            }
        }
    }

    Context 'local side effects' {
        It 'writes a file only through Export-NetworkPostureReport' {
            foreach ($file in $script:parsed.Values) {
                $writers = @(Get-TestCommand -Ast $file.Ast | Where-Object {
                        $_.Name -in @('Set-Content', 'Add-Content', 'Out-File', 'New-Item', 'Remove-Item', 'Copy-Item', 'Move-Item', 'Export-Csv', 'Export-Clixml', 'Set-ItemProperty')
                    })
                $writers.Count | Should -Be 0 -Because "$($file.Name) must not write files or registry values itself"
                $direct = [regex]::Matches($file.Text, '\[System\.IO\.File\]::(Write|Append|Delete|Move|Copy)\w*').Count
                $expected = 0
                if ($file.Name -eq 'NetworkPostureHelper.ps1') { $expected = 1 }
                $direct | Should -Be $expected
            }
        }
    }

    Context 'repo conventions' {
        It 'gives every function help with a synopsis and an example, and CmdletBinding: <_>' -ForEach @(
            'Get-FirewallPosture.ps1', 'Get-HyperVPosture.ps1', 'Get-UniFiPosture.ps1', 'NetworkPostureHelper.ps1',
            'Send-NetworkPostureReport.ps1'
        ) {
            $scriptHelp = $script:parsed[$_].Ast.GetHelpContent()
            $scriptHelp.Synopsis | Should -Not -BeNullOrEmpty -Because "$_ needs a script synopsis"
            $scriptHelp.Description | Should -Not -BeNullOrEmpty -Because "$_ needs a script description"
            $scriptHelp.Examples.Count | Should -BeGreaterThan 0 -Because "$_ needs a script example"

            $functions = @($script:parsed[$_].Ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $false))
            $functions.Count | Should -BeGreaterThan 3
            foreach ($function in $functions) {
                $help = $function.GetHelpContent()
                $help | Should -Not -BeNullOrEmpty -Because "$($function.Name) needs comment-based help"
                $help.Synopsis | Should -Not -BeNullOrEmpty -Because "$($function.Name) needs a synopsis"
                $help.Description | Should -Not -BeNullOrEmpty -Because "$($function.Name) needs a description"
                $help.Examples.Count | Should -BeGreaterThan 0 -Because "$($function.Name) needs an example"
                $function.Body.ParamBlock.Attributes.TypeName.Name | Should -Contain 'CmdletBinding' -Because "$($function.Name) needs [CmdletBinding()]"
                foreach ($parameter in $function.Body.ParamBlock.Parameters) {
                    $parameterName = $parameter.Name.VariablePath.UserPath
                    $help.Parameters.ContainsKey($parameterName.ToUpperInvariant()) | Should -BeTrue -Because "$($function.Name) -$parameterName needs a .PARAMETER entry"
                }
            }
        }

        It 'assigns no if expression (T-0950)' {
            foreach ($file in $script:parsed.Values) {
                $file.Text | Should -Not -Match '=\s*if\s*\(' -Because "$($file.Name) must assign in branches, not assign an if expression"
            }
        }

        It 'uses no backtick line continuation, global variable or alias-style shorthand' {
            foreach ($file in $script:parsed.Values) {
                @($file.Tokens | Where-Object { $_.Kind -eq 'LineContinuation' }).Count | Should -Be 0 -Because "$($file.Name) must use splatting"
                $file.Text | Should -Not -Match '\$global:' -Because "$($file.Name) must not use global variables"
                $names = @(Get-TestCommand -Ast $file.Ast | ForEach-Object { $_.Name })
                foreach ($alias in @('%', '?', 'select', 'where', 'foreach', 'gci', 'gc', 'ft', 'fl', 'echo', 'sort')) {
                    $names | Should -Not -Contain $alias -Because "$($file.Name) must use full cmdlet names"
                }
            }
        }

        It 'never assigns a review, unknown or skipped status literal the emission audit would count' {
            # tests/Behavior/Status-Emission-Audit.Tests.ps1 counts this pattern across the
            # module to track M365 collector emissions. These collectors grade with -Status
            # parameters and $needsReview, so they must add nothing to its totals.
            foreach ($file in $script:parsed.Values) {
                $file.Text | Should -Not -Match "(?i)Status\s*=\s*'(Review|Unknown|Skipped)'" -Because "$($file.Name) must not move the emission ceilings"
            }
        }

    }
}
