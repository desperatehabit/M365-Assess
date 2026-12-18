BeforeAll {
    $script:repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
    $script:workersDir = Join-Path $script:repoRoot 'portal/workers'
    . (Join-Path $script:workersDir 'M365Portal.Workers/Set-PurviewPolicy.ps1')

    # Stand-ins for the Security & Compliance cmdlets, so Get-Command finds them and
    # Pester can mock them. Each takes the parameters the worker passes.
    $stubs = @{
        'New-DlpCompliancePolicy'            = @('Name', 'Mode', 'ExchangeLocation', 'SharePointLocation', 'OneDriveLocation', 'TeamsLocation', 'Comment')
        'Set-DlpCompliancePolicy'            = @('Identity', 'Mode', 'NewName', 'AddExchangeLocation', 'RemoveExchangeLocation', 'AddSharePointLocation', 'RemoveSharePointLocation', 'AddOneDriveLocation', 'RemoveOneDriveLocation', 'AddTeamsLocation', 'RemoveTeamsLocation', 'Comment')
        'Remove-DlpCompliancePolicy'         = @('Identity', 'Confirm')
        'New-Label'                          = @('Name', 'DisplayName', 'Tooltip', 'ContentType', 'EncryptionEnabled', 'EncryptionProtectionType', 'EncryptionTemplateId', 'EncryptionRightsDefinitions', 'EncryptionContentExpiredOnDateInDaysOrNever', 'EncryptionOfflineAccessDays', 'ApplyContentMarkingHeaderEnabled', 'ApplyContentMarkingHeaderText', 'ApplyContentMarkingFooterEnabled', 'ApplyContentMarkingFooterText', 'ApplyWaterMarkingEnabled', 'ApplyWaterMarkingText')
        'Set-Label'                          = @('Identity', 'DisplayName', 'ContentType', 'Priority', 'EncryptionEnabled', 'EncryptionProtectionType', 'EncryptionRightsDefinitions', 'EncryptionContentExpiredOnDateInDaysOrNever', 'EncryptionOfflineAccessDays', 'ApplyContentMarkingHeaderEnabled', 'ApplyContentMarkingHeaderText', 'ApplyContentMarkingFooterEnabled', 'ApplyContentMarkingFooterText', 'ApplyWaterMarkingEnabled', 'ApplyWaterMarkingText')
        'Remove-Label'                       = @('Identity', 'Confirm')
        'Get-LabelPolicy'                    = @('Identity')
        'Set-LabelPolicy'                    = @('Identity', 'AddLabels')
        'New-LabelPolicy'                    = @('Name', 'Labels', 'ExchangeLocation')
        'New-DlpSensitiveInformationType'    = @('Name', 'Description', 'FileData')
        'Set-DlpSensitiveInformationType'    = @('Identity', 'Name', 'Description')
        'Remove-DlpSensitiveInformationType' = @('Identity', 'Confirm')
        'New-RetentionCompliancePolicy'      = @('Name', 'Enabled', 'ExchangeLocation', 'SharePointLocation', 'OneDriveLocation', 'TeamsChannelLocation', 'TeamsChatLocation')
        'Set-RetentionCompliancePolicy'      = @('Identity', 'Enabled', 'AddExchangeLocation', 'RemoveExchangeLocation', 'AddSharePointLocation', 'RemoveSharePointLocation', 'AddOneDriveLocation', 'RemoveOneDriveLocation', 'AddTeamsChannelLocation', 'RemoveTeamsChannelLocation', 'AddTeamsChatLocation', 'RemoveTeamsChatLocation')
        'Remove-RetentionCompliancePolicy'   = @('Identity', 'Confirm')
        'Get-RetentionComplianceRule'        = @('Policy')
        'New-RetentionComplianceRule'        = @('Name', 'Policy', 'RetentionDuration', 'RetentionComplianceAction')
        'Set-RetentionComplianceRule'        = @('Identity', 'RetentionDuration', 'RetentionComplianceAction')
    }
    $script:stubNames = @($stubs.Keys)
    foreach ($name in $stubs.Keys) {
        $paramText = ($stubs[$name] | ForEach-Object { '$' + $_ }) -join ', '
        Set-Item -Path "function:global:$name" -Value ([scriptblock]::Create("[CmdletBinding()] param($paramText)"))
    }

    function New-WriteRequest {
        param(
            [string]$Area,
            [string]$Action,
            [hashtable]$Settings = @{},
            [hashtable]$Before = $null,
            [string]$PolicyId = '',
            [string]$PolicyName = '',
            [bool]$DryRun = $false,
            [hashtable]$Extra = @{}
        )
        $payload = @{
            area       = $Area
            action     = $Action
            policyId   = $PolicyId
            policyName = $PolicyName
            settings   = $Settings
            before     = $Before
            dryRun     = $DryRun
            planId     = 'plan-1'
            changeId   = 'change-1'
            actor      = 'user-1'
        }
        foreach ($key in $Extra.Keys) { $payload[$key] = $Extra[$key] }
        return ConvertTo-PurviewWriteRequest -Payload $payload
    }

    function Register-PurviewWriteMock {
        foreach ($name in $script:stubNames) {
            Mock -CommandName $name -MockWith { }
        }
    }
}

AfterAll {
    foreach ($name in $script:stubNames) {
        Remove-Item -Path "function:global:$name" -ErrorAction SilentlyContinue
    }
}

Describe 'Read-PurviewWriteJob (T-0999)' {
    It 'reads the envelope ids and the change request, with dryRun only when asked for' {
        $path = Join-Path $TestDrive 'job.json'
        @{
            schemaVersion = 'v1'; jobId = 'job-1'; tenantId = 'tenant-a'; runId = 'plan-1'; requestId = 'req-1'; correlationId = 'corr-1'
            payload       = @{ area = 'DLP'; action = 'Create'; policyName = 'ZZ'; settings = @{ name = 'ZZ' }; planId = 'plan-1'; changeId = 'change-1'; dryRun = $true }
        } | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $path
        $job = Read-PurviewWriteJob -Path $path
        $job.JobId | Should -Be 'job-1'
        $job.TenantId | Should -Be 'tenant-a'
        $job.Request.Area | Should -Be 'dlp'
        $job.Request.Action | Should -Be 'create'
        $job.Request.PlanId | Should -Be 'plan-1'
        $job.Request.ChangeId | Should -Be 'change-1'
        $job.Request.DryRun | Should -BeTrue
        # Without the flag the job is a real write.
        (ConvertTo-PurviewWriteRequest -Payload @{ area = 'dlp'; action = 'delete' }).DryRun | Should -BeFalse
    }

    It 'refuses a missing file, a bad schema and missing ids' {
        { Read-PurviewWriteJob -Path (Join-Path $TestDrive 'missing.json') } | Should -Throw '*not found*'
        $bad = Join-Path $TestDrive 'bad.json'
        @{ schemaVersion = 'v2'; jobId = 'j' } | ConvertTo-Json | Set-Content -LiteralPath $bad
        { Read-PurviewWriteJob -Path $bad } | Should -Throw '*schemaVersion*'
        $noIds = Join-Path $TestDrive 'noids.json'
        @{ schemaVersion = 'v1'; jobId = 'j'; payload = @{} } | ConvertTo-Json | Set-Content -LiteralPath $noIds
        { Read-PurviewWriteJob -Path $noIds } | Should -Throw '*missing required field*'
    }

    It 'refuses an unsupported area or action' {
        { ConvertTo-PurviewWriteRequest -Payload @{ area = 'safelinks'; action = 'create' } } | Should -Throw '*purview.write_unsupported*'
        { ConvertTo-PurviewWriteRequest -Payload @{ area = 'dlp'; action = 'rename-all' } } | Should -Throw '*purview.write_unsupported*'
    }
}

Describe 'Invoke-PurviewPolicyWrite dry run (T-0999)' {
    BeforeEach { Register-PurviewWriteMock }

    It 'plans the steps for every area without calling a write cmdlet' {
        $requests = @(
            (New-WriteRequest -Area 'dlp' -Action 'create' -Settings @{ name = 'ZZ'; locations = @('Exchange') } -DryRun $true),
            (New-WriteRequest -Area 'retention' -Action 'create' -Settings @{ name = 'ZZ'; enabled = $false; locations = @('Exchange'); retentionPeriod = '365'; disposition = 'Delete' } -DryRun $true),
            (New-WriteRequest -Area 'label' -Action 'delete' -PolicyId 'label-1' -DryRun $true),
            (New-WriteRequest -Area 'sit' -Action 'edit' -PolicyId 'sit-1' -Settings @{ description = 'new' } -DryRun $true)
        )
        foreach ($request in $requests) {
            $outcome = Invoke-PurviewPolicyWrite -Request $request
            $outcome.dryRun | Should -BeTrue
            $outcome.applied | Should -BeFalse
            $outcome.planId | Should -Be 'plan-1'
            @($outcome.steps).Count | Should -BeGreaterThan 0
            @($outcome.steps | ForEach-Object { $_.status }) | Should -Not -Contain 'applied'
        }
        foreach ($name in $script:stubNames) {
            Should -Invoke -CommandName $name -Times 0 -Exactly
        }
    }

    It 'treats the -DryRun switch as a dry run even when the request did not ask' {
        $request = New-WriteRequest -Area 'dlp' -Action 'delete' -PolicyId 'dlp-1'
        $outcome = Invoke-PurviewPolicyWrite -Request $request -DryRun
        $outcome.applied | Should -BeFalse
        Should -Invoke -CommandName Remove-DlpCompliancePolicy -Times 0 -Exactly
    }
}

Describe 'Invoke-PurviewPolicyWrite DLP (T-0999)' {
    BeforeEach { Register-PurviewWriteMock }

    It 'creates a policy with New-DlpCompliancePolicy, the mode and the locations' {
        $request = New-WriteRequest -Area 'dlp' -Action 'create' -Settings @{ name = 'ZZ-Test'; mode = 'testwithoutnotifications'; locations = @('Exchange', 'Teams') }
        $outcome = Invoke-PurviewPolicyWrite -Request $request
        $outcome.applied | Should -BeTrue
        $outcome.dryRun | Should -BeFalse
        Should -Invoke -CommandName New-DlpCompliancePolicy -Times 1 -Exactly -ParameterFilter {
            $Name -eq 'ZZ-Test' -and $Mode -eq 'TestWithoutNotifications' -and $ExchangeLocation -eq 'All' -and $TeamsLocation -eq 'All' -and $null -eq $SharePointLocation
        }
    }

    It 'creates an enabled policy when no mode is given' {
        Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'dlp' -Action 'create' -Settings @{ name = 'ZZ' }) | Out-Null
        Should -Invoke -CommandName New-DlpCompliancePolicy -Times 1 -Exactly -ParameterFilter { $Mode -eq 'Enable' }
    }

    It 'edits with Set-DlpCompliancePolicy: mode, rename and location changes' {
        $edit = @{
            Area     = 'dlp'
            Action   = 'edit'
            PolicyId = 'dlp-1'
            Before   = @{ name = 'Old'; enabled = $true; locations = @('Exchange') }
            Settings = @{ name = 'New'; enabled = $false; locations = @('SharePoint') }
        }
        $request = New-WriteRequest @edit
        Invoke-PurviewPolicyWrite -Request $request | Out-Null
        Should -Invoke -CommandName Set-DlpCompliancePolicy -Times 1 -Exactly -ParameterFilter {
            $Identity -eq 'dlp-1' -and $Mode -eq 'Disable' -and $NewName -eq 'New' -and
            $AddSharePointLocation -eq 'All' -and $RemoveExchangeLocation -eq 'All'
        }
    }

    It 'enables and disables through -Mode' {
        Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'dlp' -Action 'disable' -PolicyId 'dlp-1' -Settings @{ enabled = $false }) | Out-Null
        Should -Invoke -CommandName Set-DlpCompliancePolicy -Times 1 -Exactly -ParameterFilter { $Identity -eq 'dlp-1' -and $Mode -eq 'Disable' }
        Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'dlp' -Action 'enable' -PolicyId 'dlp-1') | Out-Null
        Should -Invoke -CommandName Set-DlpCompliancePolicy -Times 1 -Exactly -ParameterFilter { $Mode -eq 'Enable' }
    }

    It 'deletes with Remove-DlpCompliancePolicy without a prompt' {
        Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'dlp' -Action 'delete' -PolicyId 'dlp-1') | Out-Null
        Should -Invoke -CommandName Remove-DlpCompliancePolicy -Times 1 -Exactly -ParameterFilter { $Identity -eq 'dlp-1' -and $Confirm -eq $false }
    }

    It 'refuses an edit that changes nothing, an unknown mode and an unsupported location' {
        { Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'dlp' -Action 'edit' -PolicyId 'dlp-1' -Before @{ name = 'A' } -Settings @{ name = 'A' }) } |
            Should -Throw '*purview.write_invalid*'
        { Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'dlp' -Action 'create' -Settings @{ name = 'A'; mode = 'Audit' }) } |
            Should -Throw '*purview.write_invalid*'
        { Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'dlp' -Action 'create' -Settings @{ name = 'A'; locations = @('Endpoint') }) } |
            Should -Throw '*purview.write_unsupported*'
        Should -Invoke -CommandName New-DlpCompliancePolicy -Times 0 -Exactly
        Should -Invoke -CommandName Set-DlpCompliancePolicy -Times 0 -Exactly
    }
}

Describe 'Invoke-PurviewPolicyWrite retention (T-0999)' {
    BeforeEach { Register-PurviewWriteMock }

    It 'creates the policy and its rule' {
        $request = New-WriteRequest -Area 'retention' -Action 'create' -Settings @{ name = 'Keep 7y'; enabled = $false; locations = @('Exchange', 'Teams'); retentionPeriod = '2555 days'; disposition = 'keepanddelete' }
        Invoke-PurviewPolicyWrite -Request $request | Out-Null
        Should -Invoke -CommandName New-RetentionCompliancePolicy -Times 1 -Exactly -ParameterFilter {
            $Name -eq 'Keep 7y' -and $Enabled -eq $false -and $ExchangeLocation -eq 'All' -and $TeamsChannelLocation -eq 'All' -and $TeamsChatLocation -eq 'All'
        }
        Should -Invoke -CommandName New-RetentionComplianceRule -Times 1 -Exactly -ParameterFilter {
            $Name -eq 'Keep 7y rule' -and $Policy -eq 'Keep 7y' -and $RetentionDuration -eq '2555' -and $RetentionComplianceAction -eq 'KeepAndDelete'
        }
    }

    It 'creates a policy without a rule when no retention settings are given' {
        Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'retention' -Action 'create' -Settings @{ name = 'Bare'; locations = @('Exchange') }) | Out-Null
        Should -Invoke -CommandName New-RetentionCompliancePolicy -Times 1 -Exactly -ParameterFilter { $Enabled -eq $true }
        Should -Invoke -CommandName New-RetentionComplianceRule -Times 0 -Exactly
    }

    It 'disables with Set-RetentionCompliancePolicy -Enabled $false' {
        Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'retention' -Action 'disable' -PolicyId 'ret-1') | Out-Null
        Should -Invoke -CommandName Set-RetentionCompliancePolicy -Times 1 -Exactly -ParameterFilter { $Identity -eq 'ret-1' -and $Enabled -eq $false }
    }

    It 'updates the existing rule when the period changes, found through the resolver' {
        $edit = @{
            Area     = 'retention'
            Action   = 'edit'
            PolicyId = 'ret-1'
            Before   = @{ name = 'R'; retentionPeriod = '365'; disposition = 'Delete' }
            Settings = @{ name = 'R'; retentionPeriod = 'Unlimited'; disposition = 'Delete' }
        }
        $request = New-WriteRequest @edit
        $resolver = { param($policy) [pscustomobject]@{ Identity = "$policy-rule"; Name = 'rule' } }
        Invoke-PurviewPolicyWrite -Request $request -Resolver $resolver | Out-Null
        Should -Invoke -CommandName Set-RetentionComplianceRule -Times 1 -Exactly -ParameterFilter {
            $Identity -eq 'ret-1-rule' -and $RetentionDuration -eq 'Unlimited' -and $RetentionComplianceAction -eq 'Delete'
        }
        Should -Invoke -CommandName Set-RetentionCompliancePolicy -Times 0 -Exactly
    }

    It 'adds a rule when the policy has none' {
        $request = New-WriteRequest -Area 'retention' -Action 'edit' -PolicyId 'ret-1' -Before @{ retentionPeriod = '365' } -Settings @{ retentionPeriod = '730' }
        Invoke-PurviewPolicyWrite -Request $request -Resolver { param($policy) @() } | Out-Null
        Should -Invoke -CommandName New-RetentionComplianceRule -Times 1 -Exactly -ParameterFilter {
            $Policy -eq 'ret-1' -and $RetentionDuration -eq '730' -and $RetentionComplianceAction -eq 'Keep'
        }
    }

    It 'refuses a rename and deletes with Remove-RetentionCompliancePolicy' {
        { Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'retention' -Action 'edit' -PolicyId 'ret-1' -Before @{ name = 'A' } -Settings @{ name = 'B' }) } |
            Should -Throw '*purview.write_unsupported*'
        Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'retention' -Action 'delete' -PolicyId 'ret-1') | Out-Null
        Should -Invoke -CommandName Remove-RetentionCompliancePolicy -Times 1 -Exactly -ParameterFilter { $Identity -eq 'ret-1' -and $Confirm -eq $false }
    }
}

Describe 'Invoke-PurviewPolicyWrite sensitivity labels (T-0999)' {
    BeforeEach { Register-PurviewWriteMock }

    It 'creates a label with New-Label, then sets its priority' {
        $request = New-WriteRequest -Area 'label' -Action 'create' -Settings @{ name = 'Confidential'; scope = @('File', 'Email'); priority = 3; marking = @('header'); encryption = @{ enabled = $true; protectionType = 'Template'; templateId = 'tpl-1' } }
        $outcome = Invoke-PurviewPolicyWrite -Request $request
        @($outcome.steps).Count | Should -Be 2
        Should -Invoke -CommandName New-Label -Times 1 -Exactly -ParameterFilter {
            $Name -eq 'Confidential' -and $DisplayName -eq 'Confidential' -and $Tooltip -eq 'Confidential' -and $ContentType -eq 'File,Email' -and
            $EncryptionEnabled -eq $true -and $EncryptionTemplateId -eq 'tpl-1' -and $ApplyContentMarkingHeaderEnabled -eq $true -and $ApplyContentMarkingHeaderText -eq 'Confidential'
        }
        Should -Invoke -CommandName Set-Label -Times 1 -Exactly -ParameterFilter { $Identity -eq 'Confidential' -and $Priority -eq 3 }
    }

    It 'edits with Set-Label and refuses a state change or a template change' {
        $request = New-WriteRequest -Area 'label' -Action 'edit' -PolicyId 'label-1' -Before @{ name = 'A'; priority = 1; marking = @('footer') } -Settings @{ name = 'B'; priority = 2; marking = @() }
        Invoke-PurviewPolicyWrite -Request $request | Out-Null
        Should -Invoke -CommandName Set-Label -Times 1 -Exactly -ParameterFilter {
            $Identity -eq 'label-1' -and $DisplayName -eq 'B' -and $Priority -eq 2 -and $ApplyContentMarkingFooterEnabled -eq $false
        }
        { Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'label' -Action 'edit' -PolicyId 'label-1' -Before @{ state = 'enabled' } -Settings @{ state = 'disabled' }) } |
            Should -Throw '*purview.write_unsupported*'
        { Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'label' -Action 'edit' -PolicyId 'label-1' -Before @{ encryption = $null } -Settings @{ encryption = @{ templateId = 'tpl-2' } }) } |
            Should -Throw '*purview.write_unsupported*'
    }

    It 'publishes into an existing policy with Set-LabelPolicy -AddLabels' {
        $request = New-WriteRequest -Area 'label' -Action 'publish' -PolicyId 'label-1' -Extra @{ publishingPolicyId = 'policy-1' }
        Invoke-PurviewPolicyWrite -Request $request -Resolver { param($policy) [pscustomobject]@{ Name = $policy } } | Out-Null
        Should -Invoke -CommandName Set-LabelPolicy -Times 1 -Exactly -ParameterFilter { $Identity -eq 'policy-1' -and $AddLabels -eq 'label-1' }
        Should -Invoke -CommandName New-LabelPolicy -Times 0 -Exactly
    }

    It 'creates the publishing policy by name when it does not exist' {
        $request = New-WriteRequest -Area 'label' -Action 'publish' -PolicyId 'label-1' -Extra @{ publishingPolicyName = 'Everyone' }
        Invoke-PurviewPolicyWrite -Request $request -Resolver { param($policy) $null } | Out-Null
        Should -Invoke -CommandName New-LabelPolicy -Times 1 -Exactly -ParameterFilter { $Name -eq 'Everyone' -and $Labels -eq 'label-1' -and $ExchangeLocation -eq 'All' }
    }

    It 'deletes with Remove-Label' {
        Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'label' -Action 'delete' -PolicyId 'label-1') | Out-Null
        Should -Invoke -CommandName Remove-Label -Times 1 -Exactly -ParameterFilter { $Identity -eq 'label-1' -and $Confirm -eq $false }
    }
}

Describe 'Invoke-PurviewPolicyWrite sensitive information types (T-0999)' {
    BeforeEach { Register-PurviewWriteMock }

    It 'creates a fingerprint type from base64 file data, never echoing the bytes' {
        $data = [System.Convert]::ToBase64String([byte[]](1, 2, 3, 4))
        $outcome = Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'sit' -Action 'create' -Settings @{ name = 'Contract form'; fileData = $data })
        Should -Invoke -CommandName New-DlpSensitiveInformationType -Times 1 -Exactly -ParameterFilter {
            $Name -eq 'Contract form' -and $Description -eq 'Contract form' -and $FileData.Length -eq 4
        }
        $outcome.steps[0].parameters['FileData'] | Should -Be '<4 bytes>'
    }

    It 'refuses a create without file data, and a confidence change' {
        { Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'sit' -Action 'create' -Settings @{ name = 'X'; patternConfidence = 85 }) } |
            Should -Throw '*purview.write_unsupported*'
        { Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'sit' -Action 'edit' -PolicyId 'sit-1' -Before @{ patternConfidence = 75 } -Settings @{ patternConfidence = 85 }) } |
            Should -Throw '*purview.write_unsupported*'
        Should -Invoke -CommandName New-DlpSensitiveInformationType -Times 0 -Exactly
    }

    It 'edits with Set-DlpSensitiveInformationType and deletes with Remove-DlpSensitiveInformationType' {
        Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'sit' -Action 'edit' -PolicyId 'sit-1' -Before @{ name = 'A' } -Settings @{ name = 'B'; description = 'd' }) | Out-Null
        Should -Invoke -CommandName Set-DlpSensitiveInformationType -Times 1 -Exactly -ParameterFilter { $Identity -eq 'sit-1' -and $Name -eq 'B' -and $Description -eq 'd' }
        Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'sit' -Action 'delete' -PolicyId 'sit-1') | Out-Null
        Should -Invoke -CommandName Remove-DlpSensitiveInformationType -Times 1 -Exactly -ParameterFilter { $Identity -eq 'sit-1' -and $Confirm -eq $false }
    }
}

Describe 'Invoke-PurviewPolicyWrite failures (T-0999)' {
    BeforeEach { Register-PurviewWriteMock }

    It 'propagates a failing cmdlet with the step and the cmdlet error' {
        Mock -CommandName Remove-DlpCompliancePolicy -MockWith { throw "The policy 'missing' wasn't found." }
        { Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'dlp' -Action 'delete' -PolicyId 'missing') } |
            Should -Throw "*Delete DLP policy 'missing' failed: The policy 'missing' wasn't found.*purview.write_failed*"
    }

    It 'stops at the failing step and does not run the steps after it' {
        Mock -CommandName New-RetentionCompliancePolicy -MockWith { throw 'name in use' }
        $request = New-WriteRequest -Area 'retention' -Action 'create' -Settings @{ name = 'Dup'; retentionPeriod = '30' }
        { Invoke-PurviewPolicyWrite -Request $request } | Should -Throw '*name in use*'
        Should -Invoke -CommandName New-RetentionComplianceRule -Times 0 -Exactly
    }

    It 'fails when the Security & Compliance session is not connected' {
        Mock -CommandName Get-Command -ParameterFilter { $Name -eq 'Remove-Label' } -MockWith { $null }
        { Invoke-PurviewPolicyWrite -Request (New-WriteRequest -Area 'label' -Action 'delete' -PolicyId 'label-1') } |
            Should -Throw '*not connected*purview.write_failed*'
        Should -Invoke -CommandName Remove-Label -Times 0 -Exactly
    }
}

Describe 'set-purview-policy.ps1 entrypoint (T-0999)' {
    It 'connects Purview with the job file and always disconnects' {
        $source = Get-Content -LiteralPath (Join-Path $script:workersDir 'set-purview-policy.ps1') -Raw
        $source | Should -Match 'Connect-WorkerTenant -JobFile \$JobFile -Service Purview'
        $source | Should -Match 'finally \{\s+[^}]*Disconnect-WorkerTenant -Session'
        $source | Should -Match 'Invoke-PurviewPolicyWrite'
        $source | Should -Match 'purview-write\.json'
    }
}
