BeforeDiscovery {
    # Nothing needed at discovery time
}

Describe 'Invoke-M365Assessment - section prerequisite (T-0949)' {
    BeforeAll {
        $prereqPath = [System.IO.Path]::GetFullPath("$PSScriptRoot/../src/M365-Assess/Invoke-M365Assessment.ps1")
        $prereqAst = [System.Management.Automation.Language.Parser]::ParseFile($prereqPath, [ref]$null, [ref]$null)
        $script:prereqContent = Get-Content -LiteralPath $prereqPath -Raw
        foreach ($name in @('Get-SectionPrerequisiteFailure', 'Add-SectionPrerequisiteSkip')) {
            $node = $prereqAst.FindAll(
                {
                    param($node)
                    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name
                },
                $true
            ) | Select-Object -First 1
            $node | Should -Not -BeNullOrEmpty -Because "the orchestrator must define $name"
            . ([scriptblock]::Create($node.Extent.Text))
        }

        function Write-AssessmentLog { param($Level, $Message, $Detail, $Section, $Collector) }
        function Show-CollectorResult { param($Label, $Status, $Items, $DurationSeconds, $ErrorMessage) }
        function Get-RecommendedAction { param($ErrorMessage) 'Install RSAT' }

        $script:adCollectors = @(
            @{ Name = '23-AD-Domain-Report'; Label = 'AD Domain & Forest' }
            @{ Name = '24-AD-DC-Health'; Label = 'AD DC Health' }
            @{ Name = '25-AD-Replication'; Label = 'AD Replication' }
            @{ Name = '26-AD-Security'; Label = 'AD Security' }
        )
    }

    It 'reports the missing ActiveDirectory module' {
        Mock Get-Module { $null }
        Get-SectionPrerequisiteFailure -Section 'ActiveDirectory' | Should -Match 'ActiveDirectory module is not installed'
    }

    It 'returns nothing when the module is available, or for other sections' {
        Mock Get-Module { [PSCustomObject]@{ Name = 'ActiveDirectory' } }
        Get-SectionPrerequisiteFailure -Section 'ActiveDirectory' | Should -BeNullOrEmpty
        Get-SectionPrerequisiteFailure -Section 'Identity' | Should -BeNullOrEmpty
    }

    It 'records one issue for the section and a Skipped row per collector' {
        $summary = [System.Collections.Generic.List[PSCustomObject]]::new()
        $issues = [System.Collections.Generic.List[PSCustomObject]]::new()
        Add-SectionPrerequisiteSkip -Section 'ActiveDirectory' -Collectors $script:adCollectors -Reason 'The ActiveDirectory module is not installed.' -SummaryResults $summary -IssueList $issues

        $issues.Count | Should -Be 1
        $issues[0].Severity | Should -Be 'WARNING'
        $issues[0].Section | Should -Be 'ActiveDirectory'
        $issues[0].Description | Should -Be 'Prerequisite not met'
        $summary.Count | Should -Be 4
        @($summary | Where-Object { $_.Status -eq 'Skipped' }).Count | Should -Be 4
        $summary[0].FileName | Should -Be '23-AD-Domain-Report.csv'
    }

    It 'checks the prerequisite before running the section''s collectors' {
        $checkIndex = $script:prereqContent.IndexOf('$prerequisiteFailure = Get-SectionPrerequisiteFailure -Section $sectionName')
        $loopIndex = $script:prereqContent.IndexOf('foreach ($collector in $collectors) {' + [Environment]::NewLine + '        # Per-collector service requirement')
        if ($loopIndex -lt 0) { $loopIndex = $script:prereqContent.IndexOf('# Per-collector service requirement') }
        $checkIndex | Should -BeGreaterThan 0
        $checkIndex | Should -BeLessThan $loopIndex
        $script:prereqContent | Should -Match 'Add-SectionPrerequisiteSkip -Section \$sectionName [^\r\n]*-IssueList \$ctx\.Issues'
    }
}

BeforeAll {
    $script:scriptPath = "$PSScriptRoot/../src/M365-Assess/Invoke-M365Assessment.ps1"
    # Normalize to absolute path
    $script:scriptPath = [System.IO.Path]::GetFullPath($script:scriptPath)
    $script:ast = [System.Management.Automation.Language.Parser]::ParseFile(
        $script:scriptPath, [ref]$null, [ref]$null
    )
}

Describe 'Invoke-M365Assessment - syntax and structure' {
    It 'script file exists' {
        Test-Path -Path $script:scriptPath | Should -Be $true
    }

    It 'parses without syntax errors' {
        $errors = $null
        [System.Management.Automation.Language.Parser]::ParseFile(
            $script:scriptPath, [ref]$null, [ref]$errors
        ) | Out-Null
        $errors | Should -BeNullOrEmpty
    }

    It 'has comment-based help with .SYNOPSIS' {
        $scriptContent = Get-Content -Path $script:scriptPath -Raw
        $scriptContent | Should -Match '\.SYNOPSIS'
    }

    It 'has comment-based help with .DESCRIPTION' {
        $scriptContent = Get-Content -Path $script:scriptPath -Raw
        $scriptContent | Should -Match '\.DESCRIPTION'
    }

    It 'has a -DryRun switch parameter' {
        $paramBlock = $script:ast.FindAll(
            { param($node) $node -is [System.Management.Automation.Language.ParameterAst] },
            $true
        )
        $dryRunParam = $paramBlock | Where-Object { $_.Name.VariablePath.UserPath -eq 'DryRun' }
        $dryRunParam | Should -Not -BeNullOrEmpty
    }

    It 'has a -SkipConnection switch parameter' {
        $paramBlock = $script:ast.FindAll(
            { param($node) $node -is [System.Management.Automation.Language.ParameterAst] },
            $true
        )
        $param = $paramBlock | Where-Object { $_.Name.VariablePath.UserPath -eq 'SkipConnection' }
        $param | Should -Not -BeNullOrEmpty
    }

    It 'has a -HeadlineFramework parameter (#963)' {
        $paramBlock = $script:ast.FindAll(
            { param($node) $node -is [System.Management.Automation.Language.ParameterAst] },
            $true
        )
        $param = $paramBlock | Where-Object { $_.Name.VariablePath.UserPath -eq 'HeadlineFramework' }
        $param | Should -Not -BeNullOrEmpty
    }

    It 'validates -HeadlineFramework ids via Import-FrameworkDefinitions (#963)' {
        $scriptContent = Get-Content -Path $script:scriptPath -Raw
        $scriptContent | Should -Match 'Unknown -HeadlineFramework'
        $scriptContent | Should -Match 'Import-FrameworkDefinitions'
    }

    It 'has a -TenantId parameter' {
        $paramBlock = $script:ast.FindAll(
            { param($node) $node -is [System.Management.Automation.Language.ParameterAst] },
            $true
        )
        $param = $paramBlock | Where-Object { $_.Name.VariablePath.UserPath -eq 'TenantId' }
        $param | Should -Not -BeNullOrEmpty
    }

    It 'has a -Section parameter' {
        $paramBlock = $script:ast.FindAll(
            { param($node) $node -is [System.Management.Automation.Language.ParameterAst] },
            $true
        )
        $param = $paramBlock | Where-Object { $_.Name.VariablePath.UserPath -eq 'Section' }
        $param | Should -Not -BeNullOrEmpty
    }

    It 'has a -OutputFolder parameter' {
        $paramBlock = $script:ast.FindAll(
            { param($node) $node -is [System.Management.Automation.Language.ParameterAst] },
            $true
        )
        $param = $paramBlock | Where-Object { $_.Name.VariablePath.UserPath -eq 'OutputFolder' }
        $param | Should -Not -BeNullOrEmpty
    }

    It 'has a -NonInteractive switch parameter' {
        $paramBlock = $script:ast.FindAll(
            { param($node) $node -is [System.Management.Automation.Language.ParameterAst] },
            $true
        )
        $param = $paramBlock | Where-Object { $_.Name.VariablePath.UserPath -eq 'NonInteractive' }
        $param | Should -Not -BeNullOrEmpty
    }

    # Issue #809: -SaveBaseline is a switch (was [string]). PowerShell parameter
    # binding does not allow a single non-switch param to accept both `-X` (no value)
    # and `-X 'foo'` (string value). The two-param shape is the cleanest fix:
    #   -SaveBaseline                       -> auto label 'manual-<timestamp>'
    #   -SaveBaseline -BaselineLabel 'foo'  -> custom label 'foo'
    It '-SaveBaseline is declared as [switch]' {
        $paramBlock = $script:ast.FindAll(
            { param($node) $node -is [System.Management.Automation.Language.ParameterAst] },
            $true
        )
        $param = $paramBlock | Where-Object { $_.Name.VariablePath.UserPath -eq 'SaveBaseline' }
        $param | Should -Not -BeNullOrEmpty
        $typeAttr = $param.Attributes | Where-Object { $_ -is [System.Management.Automation.Language.TypeConstraintAst] }
        $typeAttr.TypeName.Name | Should -Be 'switch' -Because '-SaveBaseline must be a switch so it accepts the bare-flag form'
    }

    It '-BaselineLabel is declared as [string]' {
        $paramBlock = $script:ast.FindAll(
            { param($node) $node -is [System.Management.Automation.Language.ParameterAst] },
            $true
        )
        $param = $paramBlock | Where-Object { $_.Name.VariablePath.UserPath -eq 'BaselineLabel' }
        $param | Should -Not -BeNullOrEmpty -Because 'a separate -BaselineLabel param carries the optional custom label'
        $typeAttr = $param.Attributes | Where-Object { $_ -is [System.Management.Automation.Language.TypeConstraintAst] }
        $typeAttr.TypeName.Name | Should -Be 'string'
    }

    It 'requires PowerShell 7.0 or higher' {
        $scriptContent = Get-Content -Path $script:scriptPath -Raw
        $scriptContent | Should -Match '#Requires -Version 7'
    }
}

Describe 'Invoke-M365Assessment - parameter validation' {
    It 'DryRun is a switch type parameter' {
        $paramBlock = $script:ast.FindAll(
            { param($node) $node -is [System.Management.Automation.Language.ParameterAst] },
            $true
        )
        $dryRunParam = $paramBlock | Where-Object { $_.Name.VariablePath.UserPath -eq 'DryRun' }
        $dryRunParam | Should -Not -BeNullOrEmpty
        # Switch parameters have a [switch] type constraint or no type (defaults to object)
        $typeConstraints = $dryRunParam.Attributes | Where-Object { $_ -is [System.Management.Automation.Language.TypeConstraintAst] }
        if ($typeConstraints) {
            $typeNames = $typeConstraints | ForEach-Object { $_.TypeName.Name }
            $typeNames | Should -Contain 'switch'
        }
    }

    It 'NonInteractive is a switch type parameter' {
        $paramBlock = $script:ast.FindAll(
            { param($node) $node -is [System.Management.Automation.Language.ParameterAst] },
            $true
        )
        $param = $paramBlock | Where-Object { $_.Name.VariablePath.UserPath -eq 'NonInteractive' }
        $param | Should -Not -BeNullOrEmpty
        $typeConstraints = $param.Attributes | Where-Object { $_ -is [System.Management.Automation.Language.TypeConstraintAst] }
        if ($typeConstraints) {
            $typeNames = $typeConstraints | ForEach-Object { $_.TypeName.Name }
            $typeNames | Should -Contain 'switch'
        }
    }
}

Describe 'Invoke-M365Assessment - RunContext (T-0003)' {
    BeforeAll {
        $script:functionAst = $script:ast.FindAll(
            {
                param($node)
                $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
                    $node.Name -eq 'Invoke-M365Assessment'
            },
            $true
        ) | Select-Object -First 1

        $script:ctxParamsAssign = $script:functionAst.FindAll(
            {
                param($node)
                $node -is [System.Management.Automation.Language.AssignmentStatementAst] -and
                    $node.Left -is [System.Management.Automation.Language.VariableExpressionAst] -and
                    $node.Left.VariablePath.UserPath -eq 'ctxParams'
            },
            $true
        ) | Select-Object -First 1

        $script:content = Get-Content -Path $script:scriptPath -Raw

        . "$PSScriptRoot/../src/M365-Assess/Common/RunContext.ps1"
    }

    It 'builds exactly one RunContext per run' {
        $calls = $script:functionAst.FindAll(
            {
                param($node)
                $node -is [System.Management.Automation.Language.CommandAst] -and
                    $node.GetCommandName() -eq 'New-RunContext'
            },
            $true
        )
        $calls.Count | Should -Be 1 -Because 'one context per invocation is the T-0003 contract'
    }

    It 'threads the context into Connect-RequiredService' {
        $calls = $script:functionAst.FindAll(
            {
                param($node)
                $node -is [System.Management.Automation.Language.CommandAst] -and
                    $node.GetCommandName() -eq 'Connect-RequiredService'
            },
            $true
        )
        $calls.Count | Should -BeGreaterThan 0
        foreach ($call in $calls) {
            $paramNames = @($call.CommandElements |
                Where-Object { $_ -is [System.Management.Automation.Language.CommandParameterAst] } |
                ForEach-Object { $_.ParameterName })
            $paramNames | Should -Contain 'Context'
        }
    }

    It 'builds the context from the CLI parameters' {
        $script:ctxParamsAssign | Should -Not -BeNullOrEmpty
        $hashtable = $script:ctxParamsAssign.Right.FindAll(
            { param($node) $node -is [System.Management.Automation.Language.HashtableAst] },
            $true
        ) | Select-Object -First 1
        $keys = @($hashtable.KeyValuePairs | ForEach-Object { $_.Item1.Value })
        foreach ($key in @('TenantId', 'Auth', 'Sections', 'OutputFolder', 'Timestamp', 'GraphScopes', 'SectionScopeMap')) {
            $keys | Should -Contain $key
        }
    }

    It 'adopts the context assessment folder for CLI output layout' {
        $script:content | Should -Match '\$assessmentFolder\s*=\s*\$ctx\.Output\.AssessmentFolder'
        $script:content | Should -Match '\$ctx\.Output\.LogFilePath'
    }

    It 'derives the historical assessment folder and domain prefix' {
        $ctxParams = @{
            TenantId     = 'contoso.onmicrosoft.com'
            Timestamp    = '20260101_120000'
            OutputFolder = '.\M365-Assessment'
            Sections     = @('Tenant', 'Identity')
        }
        $ctx = New-RunContext @ctxParams
        $ctx.Output.DomainPrefix | Should -Be 'contoso'
        $ctx.Output.AssessmentFolder | Should -Match 'Assessment_20260101_120000_contoso$'
        $ctx.Output.LogFileName | Should -Be '_Assessment-Log_contoso.txt'
    }

    It 'routes service and issue state through the context' {
        $script:content | Should -Not -Match '\$connectedServices'
        $script:content | Should -Not -Match '\$failedServices'
        $script:content | Should -Not -Match '\$issues\.'
    }

    It 'preserves the default section set and dispatch order' {
        $sectionParam = $script:functionAst.FindAll(
            {
                param($node)
                $node -is [System.Management.Automation.Language.ParameterAst] -and
                    $node.Name.VariablePath.UserPath -eq 'Section'
            },
            $true
        ) | Select-Object -First 1
        $defaultSections = @($sectionParam.DefaultValue.SafeGetValue())
        $defaultSections | Should -Be @('Tenant', 'Identity', 'Licensing', 'Email', 'Intune', 'Security', 'Collaboration', 'PowerBI', 'Hybrid')

        $orderAssign = $script:functionAst.FindAll(
            {
                param($node)
                $node -is [System.Management.Automation.Language.AssignmentStatementAst] -and
                    $node.Left -is [System.Management.Automation.Language.VariableExpressionAst] -and
                    $node.Left.VariablePath.UserPath -eq 'sectionOrder'
            },
            $true
        ) | Select-Object -First 1
        $orderArray = $orderAssign.Right.FindAll(
            { param($node) $node -is [System.Management.Automation.Language.ArrayLiteralAst] },
            $true
        ) | Select-Object -First 1
        $dispatchOrder = @($orderArray.Elements | ForEach-Object { $_.Value })
        $dispatchOrder | Should -Be @('Tenant', 'Identity', 'Licensing', 'Email', 'Intune',
            'Inventory', 'Security', 'Collaboration', 'PowerBI', 'Hybrid',
            'ActiveDirectory', 'SOC2', 'ValueOpportunity')
    }
}

Describe 'Invoke-M365Assessment - collector status (T-0937)' {
    BeforeAll {
        $script:content = Get-Content -Path $script:scriptPath -Raw

        # Load the orchestrator's collector-status helpers the same way the
        # Get-RedactedText test does, without running the assessment.
        foreach ($name in @('Get-CollectorOutcome', 'Write-CollectorOutcome')) {
            $node = $script:ast.FindAll(
                {
                    param($node)
                    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
                        $node.Name -eq $name
                },
                $true
            ) | Select-Object -First 1
            $node | Should -Not -BeNullOrEmpty -Because "the orchestrator must define $name"
            . ([scriptblock]::Create($node.Extent.Text))
        }

        function Write-AssessmentLog {
            param($Level, $Message, $Detail, $Section, $Collector)
        }
        function Get-RecommendedAction { param($ErrorMessage) 'fix it' }
    }

    It 'normalizes a Complete collector outcome' {
        $input = [PSCustomObject]@{ PSTypeName = 'M365Assess.CollectorOutcome'; Outcome = 'Complete'; Reason = '' }
        (Get-CollectorOutcome -CollectorOutput @($input)).Status | Should -Be 'Complete'
    }

    It 'accepts Partial, Skipped and Failed as collector statuses' {
        foreach ($status in @('Partial', 'Skipped', 'Failed')) {
            $input = [PSCustomObject]@{ PSTypeName = 'M365Assess.CollectorOutcome'; Outcome = $status; Reason = 'the reason' }
            $outcome = Get-CollectorOutcome -CollectorOutput @($input)
            $outcome.Status | Should -Be $status
            $outcome.Reason | Should -Be 'the reason'
        }
    }

    It 'ignores an outcome with an unknown status' {
        $input = [PSCustomObject]@{ PSTypeName = 'M365Assess.CollectorOutcome'; Outcome = 'MostlyFine'; Reason = 'x' }
        Get-CollectorOutcome -CollectorOutput @($input) | Should -BeNullOrEmpty
    }

    It 'returns null when the collector reported no outcome' {
        Get-CollectorOutcome -CollectorOutput @([PSCustomObject]@{ Setting = 'x'; Status = 'Pass' }) |
            Should -BeNullOrEmpty
    }

    It 'records a Failed outcome as an ERROR issue and others as WARNING' {
        $issues = [System.Collections.Generic.List[PSCustomObject]]::new()
        Write-CollectorOutcome -Status 'Failed' -Reason 'API unavailable' -Section 'PowerBI' -Collector 'Power BI Security Config' -IssueList $issues
        Write-CollectorOutcome -Status 'Skipped' -Reason 'app-only not supported' -Section 'Collaboration' -Collector 'Teams Security Config' -IssueList $issues

        $issues.Count | Should -Be 2
        $issues[0].Severity | Should -Be 'ERROR'
        $issues[0].ErrorMessage | Should -Be 'API unavailable'
        $issues[1].Severity | Should -Be 'WARNING'
        $issues[1].Collector | Should -Be 'Teams Security Config'
    }

    It 'passes the run issue list to Write-CollectorOutcome as -IssueList at every call site' {
        $calls = @([regex]::Matches($script:content, '(?m)^\s*Write-CollectorOutcome\s+[^\r\n]*'))
        $calls.Count | Should -BeGreaterThan 0 -Because 'the orchestrator must record non-Complete collector outcomes'
        foreach ($call in $calls) {
            $call.Value | Should -Match '-IssueList \$ctx\.Issues' `
                -Because 'the helper parameter is -IssueList; -Issues binds to nothing and throws'
            $call.Value | Should -Not -Match '\s-Issues\s'
        }
    }

    It 'applies a collector outcome over the row-count inference' {
        $script:content | Should -Match 'if \(\$collectorOutcome -and \$collectorOutcome\.Status -ne ''Complete''\)'
        $script:content | Should -Match '\$status = \$collectorOutcome\.Status'
        $script:content | Should -Match 'Get-CollectorOutcome -CollectorOutput \$rawOutput'
    }

    It 'keeps the typed outcome object out of the exported section rows' {
        $script:content | Should -Match "TypeNames -contains 'M365Assess\.CollectorOutcome'"
        $script:content | Should -Match '\$results = @\(\$rawOutput \| Where-Object \{'
    }

    It 'reads a child-process collector outcome from the CSV sidecar' {
        $script:content | Should -Match '\$childOutcomePath = "\$childCsvPath\.status\.json"'
        $script:content | Should -Match 'Remove-Item -LiteralPath \$childOutcomePath'
    }

    It 'documents the summary status vocabulary in the CSV header' {
        $script:content | Should -Match 'Status: Complete \| Partial \| Skipped \| Failed'
    }
}

Describe 'Invoke-M365Assessment - PowerBI child process credential handling (T-0005)' {
    BeforeAll {
        $script:content = Get-Content -Path $script:scriptPath -Raw
        $script:functionAst = $script:ast.FindAll(
            {
                param($node)
                $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
                    $node.Name -eq 'Invoke-M365Assessment'
            },
            $true
        ) | Select-Object -First 1
    }

    It 'does not serialize a plaintext secret into the generated child script' {
        $script:content | Should -Not -Match "ConvertTo-SecureString\s+'\$" `
            -Because 'the secret must never be embedded as a literal in the temp script'
        $script:content | Should -Not -Match 'plainSecret'
    }

    It 'passes the secret to the child through an environment variable' {
        $script:content | Should -Match '\$env:M365ASSESS_PBI_SECRET\s*=\s*\$childSecretPlain'
        $script:content | Should -Match 'ConvertTo-SecureString `\$env:M365ASSESS_PBI_SECRET -AsPlainText'
    }

    It 'has no literal secret in the ClientSecret script line' {
        $secretLine = @($script:content -split "`n" |
            Where-Object { $_ -match 'connectParams\[.ClientSecret.\]' })
        $secretLine | Should -Not -BeNullOrEmpty
        foreach ($line in $secretLine) {
            $line | Should -Not -Match "ConvertTo-SecureString\s+'[^']" `
                -Because 'the ClientSecret script line must read from the environment, not a literal'
            $line | Should -Match '\$env:M365ASSESS_PBI_SECRET'
        }
    }

    It 'scrubs and removes temp artifacts in a finally block' {
        $finallyBlocks = $script:functionAst.FindAll(
            {
                param($node)
                $node -is [System.Management.Automation.Language.TryStatementAst] -and
                    $null -ne $node.Finally
            },
            $true
        )
        $cleanup = @($finallyBlocks | ForEach-Object { $_.Finally.Extent.Text } |
            Where-Object { $_ -match 'childScriptFile' })
        $cleanup | Should -Not -BeNullOrEmpty -Because 'the temp script must be cleaned up on every exit path'
        foreach ($block in $cleanup) {
            $block | Should -Match 'Remove-Item'
        }
    }

    It 'redacts the secret from child stderr before logging' {
        $script:content | Should -Match 'Get-RedactedText -Text \$childStderrContent -Secret \$childSecretPlain'
        $script:content | Should -Match 'Get-RedactedText -Text \$errDetail -Secret \$childSecretPlain'
    }

    It 'defines Get-RedactedText helper that masks a supplied secret' {
        $script:content | Should -Match 'function Get-RedactedText'
        $helperAst = $script:ast.FindAll(
            {
                param($node)
                $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
                    $node.Name -eq 'Get-RedactedText'
            },
            $true
        ) | Select-Object -First 1
        $helperAst | Should -Not -BeNullOrEmpty
        $helperBlock = [scriptblock]::Create($helperAst.Extent.Text)
        . $helperBlock
        $redacted = Get-RedactedText -Text 'failed with abc-123-secret in message' -Secret 'abc-123-secret'
        $redacted | Should -Not -Match 'abc-123-secret'
        $redacted | Should -Match '<redacted>'
    }
}

Describe 'Invoke-M365Assessment - -BaselineRoot (portal AutoBaseline)' {
    # The portal gives every run its own output folder, so AutoBaseline snapshots need
    # one stable folder per tenant for the next run to find the previous one.

    It '-BaselineRoot is declared as [string]' {
        $param = $script:ast.FindAll(
            { param($node) $node -is [System.Management.Automation.Language.ParameterAst] },
            $true
        ) | Where-Object { $_.Name.VariablePath.UserPath -eq 'BaselineRoot' }
        $param | Should -Not -BeNullOrEmpty
        $typeAttr = $param.Attributes | Where-Object { $_ -is [System.Management.Automation.Language.TypeConstraintAst] }
        $typeAttr.TypeName.Name | Should -Be 'string'
    }

    It 'routes every baseline path through the baseline root, never the output folder directly' {
        $source = Get-Content -LiteralPath $script:scriptPath -Raw
        $source | Should -Not -Match "Join-Path\s+(-Path\s+)?\`$OutputFolder\s+(-ChildPath\s+)?'Baselines'"
        foreach ($call in 'Export-AssessmentBaseline', 'Resolve-BaselineFolder') {
            $calls = $script:ast.FindAll({
                    param($node)
                    $node -is [System.Management.Automation.Language.CommandAst] -and $node.GetCommandName() -eq $call
                }, $true)
            $calls.Count | Should -BeGreaterThan 0
            foreach ($c in $calls) {
                $c.Extent.Text | Should -Match '-OutputFolder \$baselineParent' -Because "$call must receive the baseline root"
            }
        }
    }

    It '-ListBaselines reads snapshots from -BaselineRoot instead of the run output folder' {
        $root = Join-Path -Path ([System.IO.Path]::GetTempPath()) -ChildPath ("baseline-root-" + [guid]::NewGuid())
        try {
            $snapshot = Join-Path -Path $root -ChildPath 'Baselines/auto_2026-11-24T10-00-00_contoso.onmicrosoft.com'
            New-Item -ItemType Directory -Path $snapshot -Force | Out-Null
            @{
                Label             = 'auto_2026-11-24T10-00-00'
                SavedAt           = '2026-11-24T10:00:00Z'
                RegistryVersion   = '1'
                AssessmentVersion = '2.14.0'
                CheckCount        = 3
                TenantId          = 'contoso.onmicrosoft.com'
            } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path -Path $snapshot -ChildPath 'manifest.json')
            $runOutput = Join-Path -Path $root -ChildPath 'runs/run-1'

            Import-Module -Name (Join-Path -Path (Split-Path -Parent $script:scriptPath) -ChildPath 'M365-Assess.psd1') -Force
            $listed = Invoke-M365Assessment -ListBaselines -TenantId 'contoso.onmicrosoft.com' -BaselineRoot $root -OutputFolder $runOutput -NonInteractive *>&1 | Out-String -Width 200
            $default = Invoke-M365Assessment -ListBaselines -TenantId 'contoso.onmicrosoft.com' -OutputFolder $runOutput -NonInteractive *>&1 | Out-String -Width 200

            $listed | Should -Match 'auto_2026-11-24T10-00-00'
            $default | Should -Match 'No baselines found'
        }
        finally {
            Remove-Module -Name 'M365-Assess' -ErrorAction SilentlyContinue
            Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

Describe 'Invoke-M365Assessment - section progress hook (T-0943)' {
    BeforeAll {
        $script:content = Get-Content -Path $script:scriptPath -Raw
        foreach ($name in @('Send-AssessmentProgress', 'Get-SectionProgressStatus')) {
            $node = $script:ast.FindAll(
                {
                    param($node)
                    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and
                        $node.Name -eq $name
                },
                $true
            ) | Select-Object -First 1
            $node | Should -Not -BeNullOrEmpty -Because "the orchestrator must define $name"
            . ([scriptblock]::Create($node.Extent.Text))
        }
    }

    AfterEach {
        Remove-Item -Path 'Function:\Invoke-M365AssessProgressHook' -ErrorAction SilentlyContinue
    }

    AfterAll {
        Remove-Item -Path 'Function:\Send-AssessmentProgress' -ErrorAction SilentlyContinue
        Remove-Item -Path 'Function:\Get-SectionProgressStatus' -ErrorAction SilentlyContinue
    }

    It 'does nothing when no host hook is defined' {
        { Send-AssessmentProgress -EventName 'SectionStarted' -Section 'Identity' } | Should -Not -Throw
    }

    It 'passes events to a host hook' {
        $script:hookCalls = [System.Collections.Generic.List[string]]::new()
        function Invoke-M365AssessProgressHook {
            param($EventName, $Section, $Status, $Sections)
            $script:hookCalls.Add("$EventName|$Section|$Status|$($Sections -join ',')")
        }
        Send-AssessmentProgress -EventName 'AssessmentStarted' -Sections @('Tenant', 'Identity')
        Send-AssessmentProgress -EventName 'SectionStarted' -Section 'Tenant'
        Send-AssessmentProgress -EventName 'SectionCompleted' -Section 'Tenant' -Status 'succeeded'

        $script:hookCalls | Should -Be @(
            'AssessmentStarted|||Tenant,Identity',
            'SectionStarted|Tenant||',
            'SectionCompleted|Tenant|succeeded|'
        )
    }

    It 'never lets a failing hook stop the assessment' {
        function Invoke-M365AssessProgressHook { param($EventName, $Section, $Status, $Sections) throw 'hook broke' }
        { Send-AssessmentProgress -EventName 'SectionStarted' -Section 'Email' } | Should -Not -Throw
    }

    It 'summarises a section from its collector rows' {
        $rows = @(
            [PSCustomObject]@{ Section = 'Identity'; Status = 'Complete' }
            [PSCustomObject]@{ Section = 'Identity'; Status = 'Skipped' }
            [PSCustomObject]@{ Section = 'Email'; Status = 'Complete' }
            [PSCustomObject]@{ Section = 'Email'; Status = 'Failed' }
            [PSCustomObject]@{ Section = 'PowerBI'; Status = 'Skipped' }
        )
        Get-SectionProgressStatus -SummaryResults $rows -Section 'Identity' | Should -Be 'succeeded'
        Get-SectionProgressStatus -SummaryResults $rows -Section 'Email' | Should -Be 'failed'
        Get-SectionProgressStatus -SummaryResults $rows -Section 'PowerBI' | Should -Be 'skipped'
        Get-SectionProgressStatus -SummaryResults $rows -Section 'Tenant' | Should -Be 'succeeded'
        Get-SectionProgressStatus -SummaryResults @() -Section 'Tenant' | Should -Be 'succeeded'
    }

    It 'announces the sections, then starts and closes each one in the section loop' {
        $script:content | Should -Match "Send-AssessmentProgress -EventName 'AssessmentStarted' -Sections @\(\`$Section\)"
        $script:content | Should -Match "Send-AssessmentProgress -EventName 'SectionStarted' -Section \`$sectionName"
        # One close at the top of the loop for the previous section, one after the loop.
        @([regex]::Matches($script:content, "Send-AssessmentProgress -EventName 'SectionCompleted' -Section \`$progressSection")).Count | Should -Be 2
    }
}
