#Requires -Modules Pester
<#
.SYNOPSIS
    Guards the global stub cleanup convention in the Pester suite (T-0906).
.DESCRIPTION
    A test that declares `function global:Name` leaves that function behind for every
    test file that runs after it in the same session, unless the file removes it.
    T-0906 cleaned up every such stub; this suite keeps new test files from bringing
    the leak back.

    For every test file under tests/ it checks that:

      - each `function global:Name` has a `Remove-Item -Path 'Function:\Name'` in the
        same file,
      - no removal uses the `function:global:Name` or `Function:\global:Name` forms,
        which the Function provider accepts and silently ignores.

    A file that removes its stubs through a variable instead of a literal name is
    listed in $script:variableDrivenCleanup with the reason.
#>

BeforeDiscovery {
    $testsRoot = (Resolve-Path (Join-Path -Path $PSScriptRoot -ChildPath '..')).Path

    # Files that remove their stubs through a variable. Each entry names the stubs the
    # literal-name check cannot see and the text that proves the loop is still there.
    $variableDrivenCleanup = @{
        # Stubs only the commands that are absent, so it must not remove a real one.
        'Smoke/Cross-Platform.Tests.ps1' = @{
            Stubs = @('Connect-ExchangeOnline', 'Invoke-MgGraphRequest')
            Proof = 'Remove-Item -Path "Function:\$commandName"'
        }
    }

    $stubFiles = foreach ($file in Get-ChildItem -LiteralPath $testsRoot -Recurse -Filter '*.ps1' -File) {
        $tokens = $null
        $errors = $null
        $ast = [System.Management.Automation.Language.Parser]::ParseFile($file.FullName, [ref]$tokens, [ref]$errors)
        $stubs = @($ast.FindAll({
                    param($node)
                    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -like 'global:*'
                }, $true) | ForEach-Object { $_.Name.Substring('global:'.Length) } | Sort-Object -Unique)
        $text = Get-Content -LiteralPath $file.FullName -Raw
        $relative = $file.FullName.Substring($testsRoot.Length + 1).Replace('\', '/')
        $badRemovals = @([regex]::Matches($text, '(?im)^.*Remove-Item.*function:\\?global:.*$') | ForEach-Object { $_.Value.Trim() })
        if ($stubs.Count -eq 0 -and $badRemovals.Count -eq 0) { continue }
        $exception = $variableDrivenCleanup[$relative]
        @{
            Name        = $relative
            Stubs       = $stubs
            Text        = $text
            BadRemovals = $badRemovals
            Exception   = $exception
        }
    }
    $stubFiles = @($stubFiles)
}

Describe 'Global stub cleanup in test files (T-0906)' {
    It 'finds the test files that declare global stubs (<Count> found)' -ForEach @(@{ Count = $stubFiles.Count }) {
        # A parser or path change that finds nothing would make every check below pass.
        $Count | Should -BeGreaterThan 100
    }

    It '<Name> removes every global stub it declares' -ForEach $stubFiles {
        $excused = @()
        if ($Exception) {
            $Text | Should -Match ([regex]::Escape($Exception.Proof)) -Because 'the variable-driven cleanup this file is excused for must still be there'
            $excused = @($Exception.Stubs)
        }
        $leaked = @($Stubs | Where-Object {
                $_ -notin $excused -and $Text -notmatch ('(?i)Function:\\' + [regex]::Escape($_) + '(?![A-Za-z0-9_-])')
            })
        $leaked | Should -BeNullOrEmpty -Because "each stub needs Remove-Item -Path 'Function:\<Name>' -ErrorAction SilentlyContinue in an AfterAll block"
    }

    It '<Name> does not use a removal form the Function provider ignores' -ForEach $stubFiles {
        $BadRemovals | Should -BeNullOrEmpty -Because "'function:global:Name' is a silent no-op; use 'Function:\Name'"
    }
}
