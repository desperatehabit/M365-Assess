BeforeAll {
    $script:moduleRoot = (Resolve-Path (Join-Path $PSScriptRoot '../../../src/M365-Assess')).Path
    . (Join-Path $script:moduleRoot 'Remediate/Scripts/Common/RemediationScriptHelper.ps1')

    # Verify re-reads after a wait when a change has not shown yet (T-0976). Two
    # zero-second waits keep the retries in play without slowing the suite.
    $script:previousVerifyWaits = $env:M365ASSESS_REMEDIATION_VERIFY_WAITS
    $env:M365ASSESS_REMEDIATION_VERIFY_WAITS = '0,0'

    # A minimal SupportsShouldProcess wrapper so Invoke-RemediationStep gets a
    # real $PSCmdlet whose -WhatIf / -Confirm behave like a script's.
    function Invoke-TestStep {
        [Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSShouldProcess', '', Justification = 'ShouldProcess is called by Invoke-RemediationStep on this $PSCmdlet.')]
        [CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
        param(
            [hashtable]$Step
        )
        Invoke-RemediationStep -Cmdlet $PSCmdlet @Step
    }

    function New-TestStep {
        param(
            [hashtable]$Store,
            [object]$Desired = $true
        )
        @{
            CheckId   = 'TEST-001'
            Target    = 'Test setting'
            Desired   = "Enabled = $Desired"
            GetState  = { [PSCustomObject]@{ Enabled = $Store.Enabled } }.GetNewClosure()
            TestState = { param($State) $State.Enabled -eq $true }
            SetState  = { param($State) $Store.Enabled = $true; $Store.SetCount++ }.GetNewClosure()
        }
    }
}

AfterAll {
    $env:M365ASSESS_REMEDIATION_VERIFY_WAITS = $script:previousVerifyWaits
}

Describe 'Invoke-RemediationStep verify waits for a change to show (T-0976)' {
    It 'verifies a change that only shows on a later re-read' {
        # Graph accepts a change and returns the old value for a few seconds.
        $store = @{ Enabled = $false; SetCount = 0; Reads = 0; ShowsAfterRead = 3 }
        $step = New-TestStep -Store $store
        $step.GetState = {
            $Store.Reads++
            [PSCustomObject]@{ Enabled = ($Store.SetCount -gt 0 -and $Store.Reads -ge $Store.ShowsAfterRead) }
        }.GetNewClosure()
        $step.SetState = { param($State) $Store.SetCount++ }.GetNewClosure()

        $result = Invoke-TestStep -Step $step -Confirm:$false
        $result.Status | Should -Be 'Applied'
        $result.After.Enabled | Should -BeTrue
        $store.SetCount | Should -Be 1
        # One read before the change, one stale re-read, the one that shows it, and two
        # more that confirm it held.
        $store.Reads | Should -Be 5
    }

    It 'does not accept a change that shows once and then reads as the old value again' {
        # A directory copy that has not caught up answers the next read.
        $store = @{ SetCount = 0; Reads = 0 }
        $step = New-TestStep -Store $store
        $step.GetState = {
            $Store.Reads++
            # Read 2 shows the change; every other read shows the old value.
            [PSCustomObject]@{ Enabled = ($Store.Reads -eq 2) }
        }.GetNewClosure()
        $step.SetState = { param($State) $Store.SetCount++ }.GetNewClosure()

        $result = Invoke-TestStep -Step $step -Confirm:$false
        $result.Status | Should -Be 'VerifyFailed'
        $store.SetCount | Should -Be 1
    }

    It 'reports VerifyFailed only after every wait has passed' {
        $store = @{ Enabled = $false; SetCount = 0; Reads = 0 }
        $step = New-TestStep -Store $store
        $step.GetState = { $Store.Reads++; [PSCustomObject]@{ Enabled = $false } }.GetNewClosure()
        $step.SetState = { param($State) $Store.SetCount++ }.GetNewClosure()

        $result = Invoke-TestStep -Step $step -Confirm:$false
        $result.Status | Should -Be 'VerifyFailed'
        $store.SetCount | Should -Be 1 -Because 'the change is applied once, however many times it is re-read'
        # One read before, one re-read, and one more after each of the two waits.
        $store.Reads | Should -Be 4
    }

    It 'does not wait when verification is skipped' {
        $store = @{ Enabled = $false; SetCount = 0; Reads = 0 }
        $step = New-TestStep -Store $store
        $step.GetState = { $Store.Reads++; [PSCustomObject]@{ Enabled = $false } }.GetNewClosure()
        $step.SetState = { param($State) $Store.SetCount++ }.GetNewClosure()
        $step.SkipVerify = $true

        (Invoke-TestStep -Step $step -Confirm:$false).Status | Should -Be 'Applied'
        $store.Reads | Should -Be 2
    }

    It 'reads its waits from the environment, and allows about a minute by default' {
        $saved = $env:M365ASSESS_REMEDIATION_VERIFY_WAITS
        try {
            $env:M365ASSESS_REMEDIATION_VERIFY_WAITS = $null
            @(Get-RemediationVerifyWait) | Should -Be @(3, 7, 15, 30)
            $env:M365ASSESS_REMEDIATION_VERIFY_WAITS = '2, 5'
            @(Get-RemediationVerifyWait) | Should -Be @(2, 5)
            $env:M365ASSESS_REMEDIATION_VERIFY_WAITS = 'none'
            @(Get-RemediationVerifyWait) | Should -BeNullOrEmpty
        }
        finally { $env:M365ASSESS_REMEDIATION_VERIFY_WAITS = $saved }
    }
}

Describe 'Get-RemediationCaPolicy looks again before believing a policy is absent (T-0976)' {
    It 'returns a policy that only shows on the second look' {
        $script:caReads = 0
        function Invoke-MgGraphRequest {
            param($Method, $Uri, $OutputType)
            $script:caReads++
            if ($script:caReads -lt 2) { return @{ value = @() } }
            @{ value = @(@{ id = 'p1'; displayName = 'M365-Assess - Block device code flow' }) }
        }
        (Get-RemediationCaPolicy -DisplayName 'M365-Assess - Block device code flow')['id'] | Should -Be 'p1'
        $script:caReads | Should -Be 2
    }

    It 'reports a policy as absent after looking three times' {
        $script:caReads = 0
        function Invoke-MgGraphRequest { param($Method, $Uri, $OutputType) $script:caReads++; @{ value = @() } }
        Get-RemediationCaPolicy -DisplayName 'M365-Assess - Nothing here' | Should -BeNullOrEmpty
        $script:caReads | Should -Be 3
    }

    It 'looks once when the policy is there' {
        $script:caReads = 0
        function Invoke-MgGraphRequest {
            param($Method, $Uri, $OutputType)
            $script:caReads++
            @{ value = @(@{ id = 'p1'; displayName = 'Existing' }) }
        }
        (Get-RemediationCaPolicy -DisplayName 'Existing')['id'] | Should -Be 'p1'
        $script:caReads | Should -Be 1
    }
}

Describe 'Get-RemediationErrorText (T-0976)' {
    BeforeAll {
        function New-TestError {
            param([string]$Message, [string]$Body)
            $record = [System.Management.Automation.ErrorRecord]::new(
                [System.Exception]::new($Message), 'TestError', [System.Management.Automation.ErrorCategory]::InvalidOperation, $null)
            if ($Body) { $record.ErrorDetails = [System.Management.Automation.ErrorDetails]::new($Body) }
            $record
        }
    }

    It 'adds the Graph error code and message to a bare status line' {
        $body = '{"error":{"code":"BadRequest","message":"1011: The role id is not valid.","innerError":{"date":"2026-11-29"}}}'
        Get-RemediationErrorText -ErrorRecord (New-TestError -Message 'Response status code does not indicate success: BadRequest (Bad Request).' -Body $body) |
            Should -Be 'Response status code does not indicate success: BadRequest (Bad Request). (BadRequest: 1011: The role id is not valid.)'
    }

    It 'finds the error object after the status line and headers Invoke-MgGraphRequest includes' {
        $body = "POST https://graph.microsoft.com/v1.0/identity/conditionalAccess/policies`nHTTP/2.0 400 Bad Request`nrequest-id: abc`nx-ms-ags-diagnostic: {`"ServerInfo`":{`"DataCenter`":`"East US`"}}`n`n{`"error`":{`"code`":`"BadRequest`",`"message`":`"1032: ConditionalActionPolicy validation failed due to InvalidConditionsForSignInFrequency.`"}}"
        Get-RemediationErrorText -ErrorRecord (New-TestError -Message 'Response status code does not indicate success: BadRequest (Bad Request).' -Body $body) |
            Should -BeLike '*(BadRequest: 1032: ConditionalActionPolicy validation failed due to InvalidConditionsForSignInFrequency.)'
    }

    It 'returns the message alone when there is no response body' {
        Get-RemediationErrorText -ErrorRecord (New-TestError -Message 'Access denied') | Should -Be 'Access denied'
    }

    It 'trims a body that is not the usual shape' {
        $text = Get-RemediationErrorText -ErrorRecord (New-TestError -Message 'Failed' -Body ('x' * 900))
        $text.Length | Should -BeLessThan 420
        $text | Should -BeLike 'Failed (xxx*'
    }

    It 'puts the reason into a failed step message' {
        $store = @{ Enabled = $false; SetCount = 0 }
        $step = New-TestStep -Store $store
        $step.SetState = {
            param($State)
            $record = [System.Management.Automation.ErrorRecord]::new(
                [System.Exception]::new('Response status code does not indicate success: BadRequest (Bad Request).'), 'Graph', [System.Management.Automation.ErrorCategory]::InvalidOperation, $null)
            $record.ErrorDetails = [System.Management.Automation.ErrorDetails]::new('{"error":{"code":"BadRequest","message":"Policy contains invalid users."}}')
            throw $record
        }
        $result = Invoke-TestStep -Step $step -Confirm:$false
        $result.Status | Should -Be 'Failed'
        $result.Message | Should -BeLike 'Apply failed:*Policy contains invalid users.*'
    }
}

Describe 'Invoke-RemediationStep' {
    It 'reports AlreadyCompliant and does not write when the state is compliant' {
        $store = @{ Enabled = $true; SetCount = 0 }
        $result = Invoke-TestStep -Step (New-TestStep -Store $store) -Confirm:$false
        $result.Status | Should -Be 'AlreadyCompliant'
        $store.SetCount | Should -Be 0
    }

    It 'reports WhatIf and does not write under -WhatIf' {
        $store = @{ Enabled = $false; SetCount = 0 }
        $result = Invoke-TestStep -Step (New-TestStep -Store $store) -WhatIf
        $result.Status | Should -Be 'WhatIf'
        $result.Before.Enabled | Should -Be $false
        $store.SetCount | Should -Be 0
    }

    It 'applies, re-reads, and verifies when confirmed' {
        $store = @{ Enabled = $false; SetCount = 0 }
        $result = Invoke-TestStep -Step (New-TestStep -Store $store) -Confirm:$false
        $result.Status | Should -Be 'Applied'
        $result.Before.Enabled | Should -Be $false
        $result.After.Enabled | Should -Be $true
        $store.SetCount | Should -Be 1
    }

    It 'reports VerifyFailed when the change does not stick' {
        $store = @{ Enabled = $false; SetCount = 0 }
        $step = New-TestStep -Store $store
        $step.SetState = { param($State) $Store.SetCount++ }.GetNewClosure()
        $result = Invoke-TestStep -Step $step -Confirm:$false
        $result.Status | Should -Be 'VerifyFailed'
    }

    It 'reports Applied with -SkipVerify even when the re-read is not yet compliant' {
        $store = @{ Enabled = $false; SetCount = 0 }
        $step = New-TestStep -Store $store
        $step.SetState = { param($State) $Store.SetCount++ }.GetNewClosure()
        $step.SkipVerify = $true
        $result = Invoke-TestStep -Step $step -Confirm:$false
        $result.Status | Should -Be 'Applied'
        $result.Message | Should -Match 'verification skipped'
    }

    It 'reports Failed when the read throws, without writing' {
        $store = @{ Enabled = $false; SetCount = 0 }
        $step = New-TestStep -Store $store
        $step.GetState = { throw 'read boom' }
        $result = Invoke-TestStep -Step $step -Confirm:$false
        $result.Status | Should -Be 'Failed'
        $result.Message | Should -Match 'read boom'
        $store.SetCount | Should -Be 0
    }

    It 'reports Failed when the apply throws' {
        $store = @{ Enabled = $false; SetCount = 0 }
        $step = New-TestStep -Store $store
        $step.SetState = { param($State) throw 'write boom' }
        $result = Invoke-TestStep -Step $step -Confirm:$false
        $result.Status | Should -Be 'Failed'
        $result.Message | Should -Match 'write boom'
    }

    It 'passes the before-state to SetState' {
        $store = @{ Enabled = $false; SetCount = 0; Seen = $null }
        $step = New-TestStep -Store $store
        $step.SetState = { param($State) $Store.Seen = $State; $Store.Enabled = $true }.GetNewClosure()
        $null = Invoke-TestStep -Step $step -Confirm:$false
        $store.Seen.Enabled | Should -Be $false
    }
}

Describe 'Invoke-RemediationStep organization customization (T-0976)' {
    BeforeEach {
        $script:hydration = @{ Enabled = $false; EnableCalls = 0; SetCalls = 0; Value = 'off' }
        function Enable-OrganizationCustomization {
            [Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSUseShouldProcessForStateChangingFunctions', '', Justification = 'Test stand-in.')]
            param()
            $script:hydration.EnableCalls++
            $script:hydration.Enabled = $true
        }
        $script:hydrationStep = @{
            CheckId   = 'X-001'
            Target    = 'Default policy'
            Desired   = 'on'
            GetState  = { $script:hydration.Value }
            TestState = { param($State) $State -eq 'on' }
            SetState  = {
                param($State)
                $script:hydration.SetCalls++
                if (-not $script:hydration.Enabled) {
                    throw "The command you tried to run isn't currently allowed in your organization. To run this command, you first need to run the command: Enable-OrganizationCustomization."
                }
                $script:hydration.Value = 'on'
            }
        }
    }

    AfterEach {
        Remove-Item -Path 'Function:\Enable-OrganizationCustomization' -ErrorAction SilentlyContinue
    }

    It 'enables organization customization once, retries the change, and says so' {
        $result = & {
            [CmdletBinding(SupportsShouldProcess)] param()
            Invoke-RemediationStep -Cmdlet $PSCmdlet @script:hydrationStep
        } -Confirm:$false

        $result.Status | Should -Be 'Applied'
        $result.Message | Should -Match 'Organization customization was enabled first'
        $script:hydration.EnableCalls | Should -Be 1
        $script:hydration.SetCalls | Should -Be 2
    }

    It 'does not enable it on a dry run' {
        $result = & {
            [CmdletBinding(SupportsShouldProcess)] param()
            Invoke-RemediationStep -Cmdlet $PSCmdlet @script:hydrationStep
        } -WhatIf
        $result.Status | Should -Be 'WhatIf'
        $script:hydration.EnableCalls | Should -Be 0
    }

    It 'reports the wait when the change is still refused after enabling' {
        $step = $script:hydrationStep.Clone()
        $step['SetState'] = {
            param($State)
            throw "you first need to run the command: Enable-OrganizationCustomization."
        }
        $result = & {
            [CmdletBinding(SupportsShouldProcess)] param()
            Invoke-RemediationStep -Cmdlet $PSCmdlet @step
        } -Confirm:$false

        $result.Status | Should -Be 'Failed'
        $result.Message | Should -Match 'was just enabled for this tenant'
        $result.Message | Should -Match 'Run this again later'
        $script:hydration.EnableCalls | Should -Be 1
    }

    It 'leaves any other apply error alone' {
        $step = $script:hydrationStep.Clone()
        $step['SetState'] = { param($State) throw 'Access denied' }
        $result = & {
            [CmdletBinding(SupportsShouldProcess)] param()
            Invoke-RemediationStep -Cmdlet $PSCmdlet @step
        } -Confirm:$false

        $result.Status | Should -Be 'Failed'
        $result.Message | Should -Be 'Apply failed: Access denied'
        $script:hydration.EnableCalls | Should -Be 0
    }
}

Describe 'Invoke-RemediationStep evidence (T-0973)' {
    It 'records only the properties the comparison looked at, before and after' {
        $store = @{ Name = 'First Organization'; MailTipsAllTipsEnabled = $false; Other = 'unrelated'; Nested = @{ Flag = $false; Noise = 1 } }
        $step = @{
            CheckId   = 'X-001'
            Target    = 'Org config'
            Desired   = 'on'
            GetState  = { [PSCustomObject]@{ Name = $store.Name; MailTipsAllTipsEnabled = $store.MailTipsAllTipsEnabled; Other = $store.Other; Nested = @{ Flag = $store.Nested.Flag; Noise = 1 } } }
            TestState = { param($State) Test-RemediationProperty -State $State -Expected @{ MailTipsAllTipsEnabled = $true; 'Nested.Flag' = $true } }
            SetState  = { param($State) $store.MailTipsAllTipsEnabled = $true; $store.Nested.Flag = $true }
        }
        $result = & {
            [CmdletBinding(SupportsShouldProcess)] param()
            Invoke-RemediationStep -Cmdlet $PSCmdlet @step
        } -Confirm:$false

        $result.Status | Should -Be 'Applied'
        @($result.Evidence.Paths | Sort-Object) | Should -Be @('MailTipsAllTipsEnabled', 'Nested.Flag')
        $result.Evidence.Before['MailTipsAllTipsEnabled'] | Should -BeFalse
        $result.Evidence.Before['Nested.Flag'] | Should -BeFalse
        $result.Evidence.After['MailTipsAllTipsEnabled'] | Should -BeTrue
        $result.Evidence.After['Nested.Flag'] | Should -BeTrue
        $result.Evidence.Before.Keys | Should -Not -Contain 'Other'
        # The raw objects are still returned for an operator running the script by hand.
        $result.Before.Other | Should -Be 'unrelated'
    }

    It 'leaves Evidence empty when the comparison does not use Test-RemediationProperty' {
        $step = @{
            CheckId   = 'X-001'
            Target    = 'Thing'
            Desired   = 'on'
            GetState  = { 'off' }
            TestState = { param($State) $State -eq 'on' }
            SetState  = { param($State) }
        }
        $result = & {
            [CmdletBinding(SupportsShouldProcess)] param()
            Invoke-RemediationStep -Cmdlet $PSCmdlet @step
        } -WhatIf
        $result.Status | Should -Be 'WhatIf'
        $result.Evidence | Should -BeNullOrEmpty
    }

    It 'does not carry compared paths over from an earlier step' {
        $first = @{
            CheckId = 'X-001'; Target = 'A'; Desired = 'on'
            GetState = { @{ a = $false } }
            TestState = { param($State) Test-RemediationProperty -State $State -Expected @{ a = $true } }
            SetState = { param($State) }
        }
        $second = @{
            CheckId = 'X-001'; Target = 'B'; Desired = 'on'
            GetState = { @{ b = $false } }
            TestState = { param($State) Test-RemediationProperty -State $State -Expected @{ b = $true } }
            SetState = { param($State) }
        }
        $results = & {
            [CmdletBinding(SupportsShouldProcess)] param()
            Invoke-RemediationStep -Cmdlet $PSCmdlet @first
            Invoke-RemediationStep -Cmdlet $PSCmdlet @second
        } -WhatIf
        @($results[1].Evidence.Paths) | Should -Be @('b')
    }
}

Describe 'Assert-RemediationConnection' {
    It 'throws when Microsoft Graph is not connected' {
        function Get-MgContext { $null }
        { Assert-RemediationConnection -Service Graph } | Should -Throw '*Connect-MgGraph*'
    }

    It 'warns when a required Graph scope is missing from a delegated context' {
        function Get-MgContext { [PSCustomObject]@{ Scopes = @('User.Read') } }
        Assert-RemediationConnection -Service Graph -GraphScope 'Policy.ReadWrite.Authorization' -WarningVariable warn -WarningAction SilentlyContinue
        "$warn" | Should -Match 'Policy.ReadWrite.Authorization'
    }

    It 'passes when the Graph context has the scope' {
        function Get-MgContext { [PSCustomObject]@{ Scopes = @('Policy.ReadWrite.Authorization') } }
        { Assert-RemediationConnection -Service Graph -GraphScope 'Policy.ReadWrite.Authorization' } | Should -Not -Throw
    }

    It 'passes for app-only Graph contexts that expose no scopes' {
        function Get-MgContext { [PSCustomObject]@{ Scopes = @() } }
        { Assert-RemediationConnection -Service Graph -GraphScope 'Policy.ReadWrite.Authorization' } | Should -Not -Throw
    }

    It 'distinguishes Exchange Online from Security & Compliance sessions' {
        function Get-ConnectionInformation { [PSCustomObject]@{ State = 'Connected'; IsEopSession = $true } }
        { Assert-RemediationConnection -Service SecurityCompliance } | Should -Not -Throw
        { Assert-RemediationConnection -Service ExchangeOnline } | Should -Throw '*Connect-ExchangeOnline*'
    }
}

Describe 'Test-RemediationProperty' {
    It 'matches flat and dotted paths' {
        $state = @{ a = $true; nested = @{ b = 'X' } }
        Test-RemediationProperty -State $state -Expected @{ a = $true; 'nested.b' = 'x' } | Should -BeTrue
        Test-RemediationProperty -State $state -Expected @{ 'nested.b' = 'y' } | Should -BeFalse
    }

    It 'does not treat a missing property as false' {
        Test-RemediationProperty -State @{} -Expected @{ a = $false } | Should -BeFalse
    }

    It 'requires a real boolean for boolean expectations' {
        Test-RemediationProperty -State @{ a = 'False' } -Expected @{ a = $false } | Should -BeFalse
    }

    It 'compares arrays as unordered sets' {
        Test-RemediationProperty -State @{ a = @('y', 'x') } -Expected @{ a = @('x', 'y') } | Should -BeTrue
        Test-RemediationProperty -State @{ a = @('x') } -Expected @{ a = @('x', 'y') } | Should -BeFalse
    }

    It 'works on PSObjects' {
        Test-RemediationProperty -State ([PSCustomObject]@{ a = 1 }) -Expected @{ a = 1 } | Should -BeTrue
    }
}

Describe 'Power BI tenant setting helpers' {
    BeforeEach {
        $script:pbiCalls = [System.Collections.Generic.List[object]]::new()
        function Invoke-PowerBIRestMethod {
            param($Url, $Method, $Body, $ContentType)
            $script:pbiCalls.Add([PSCustomObject]@{ Url = $Url; Method = $Method; Body = $Body })
            '{"tenantSettings":[{"settingName":"PublishToWeb","enabled":true}]}'
        }
    }

    It 'returns the named setting' {
        (Get-PowerBITenantSettingState -SettingName 'PublishToWeb').enabled | Should -Be $true
    }

    It 'reads the Fabric admin endpoint, not the legacy Power BI path (T-0976)' {
        $null = Get-PowerBITenantSettingState -SettingName 'PublishToWeb'
        $script:pbiCalls[-1].Url | Should -Be 'https://api.fabric.microsoft.com/v1/admin/tenantsettings'
    }

    It 'reads the Fabric response shape and follows its paging (T-0976)' {
        function Invoke-PowerBIRestMethod {
            param($Url, $Method, $Body, $ContentType)
            $script:pbiCalls.Add([PSCustomObject]@{ Url = $Url; Method = $Method; Body = $Body })
            if ($Url -like '*continuationToken=abc') { return '{"value":[{"settingName":"SecondPage","enabled":false}]}' }
            '{"value":[{"settingName":"FirstPage","enabled":true}],"continuationUri":"https://api.fabric.microsoft.com/v1/admin/tenantsettings?continuationToken=abc"}'
        }
        (Get-PowerBITenantSettingState -SettingName 'SecondPage').enabled | Should -Be $false
        $script:pbiCalls.Count | Should -Be 2
    }

    It 'waits and retries when Fabric throttles a read (T-0976)' {
        $script:FabricRetryDelaySeconds = 0
        $script:throttleCount = 0
        function Invoke-PowerBIRestMethod {
            param($Url, $Method, $Body, $ContentType)
            $script:throttleCount++
            if ($script:throttleCount -lt 3) { throw 'Response status code does not indicate success: 429 (Too Many Requests).' }
            '{"value":[{"settingName":"PublishToWeb","enabled":true}]}'
        }
        (Get-PowerBITenantSettingState -SettingName 'PublishToWeb').enabled | Should -Be $true
        $script:throttleCount | Should -Be 3
    }

    It 'gives up on a read that stays throttled (T-0976)' {
        $script:FabricRetryDelaySeconds = 0
        $script:throttleCount = 0
        function Invoke-PowerBIRestMethod {
            param($Url, $Method, $Body, $ContentType)
            $script:throttleCount++
            throw 'Response status code does not indicate success: 429 (Too Many Requests).'
        }
        { Get-PowerBITenantSettingState -SettingName 'PublishToWeb' } | Should -Throw '*429*'
        $script:throttleCount | Should -Be 5
    }

    It 'throws a clear error for an unknown setting name' {
        { Get-PowerBITenantSettingState -SettingName 'Nope' } | Should -Throw "*'Nope' was not returned*"
    }

    It 'treats disabled, and enabled only for groups, as restricted (T-0979)' {
        $group = @([PSCustomObject]@{ graphId = 'g1' })
        Test-PowerBITenantSettingRestricted -State ([PSCustomObject]@{ enabled = $false }) | Should -BeTrue
        Test-PowerBITenantSettingRestricted -State ([PSCustomObject]@{ enabled = $true }) | Should -BeFalse
        Test-PowerBITenantSettingRestricted -State ([PSCustomObject]@{ enabled = $true; enabledSecurityGroups = $group }) | Should -BeTrue
        Test-PowerBITenantSettingRestricted -State $null | Should -BeFalse
    }

    It 'requires exactly the allowed groups when they are named (T-0979)' {
        $state = [PSCustomObject]@{ enabled = $true; enabledSecurityGroups = @([PSCustomObject]@{ graphId = 'g1' }) }
        Test-PowerBITenantSettingRestricted -State $state -AllowedSecurityGroupId 'g1', 'g2' | Should -BeTrue
        Test-PowerBITenantSettingRestricted -State $state -AllowedSecurityGroupId 'g2' | Should -BeFalse
        Test-PowerBITenantSettingRestricted -State ([PSCustomObject]@{ enabled = $false }) -AllowedSecurityGroupId 'g1' | Should -BeFalse
    }

    It 'checks a required property only while the setting is enabled (T-0979)' {
        $group = @([PSCustomObject]@{ graphId = 'g1' })
        $newCodes = [PSCustomObject]@{ enabled = $true; enabledSecurityGroups = $group; properties = @([PSCustomObject]@{ name = 'CreateP2w'; value = 'true' }) }
        $existing = [PSCustomObject]@{ enabled = $true; enabledSecurityGroups = $group; properties = @([PSCustomObject]@{ name = 'CreateP2w'; value = 'false' }) }
        Test-PowerBITenantSettingRestricted -State $newCodes -RequiredProperty @{ CreateP2w = 'false' } | Should -BeFalse
        Test-PowerBITenantSettingRestricted -State $existing -RequiredProperty @{ CreateP2w = 'false' } | Should -BeTrue
        Test-PowerBITenantSettingRestricted -State ([PSCustomObject]@{ enabled = $false }) -RequiredProperty @{ CreateP2w = 'false' } | Should -BeTrue
    }

    It 'works under strict mode on a setting with no group list (T-0979)' {
        Set-StrictMode -Version Latest
        try {
            Get-PowerBITenantSettingGroupId -State ([PSCustomObject]@{ enabled = $true }) | Should -BeNullOrEmpty
            Test-PowerBITenantSettingRestricted -State ([PSCustomObject]@{ enabled = $true }) | Should -BeFalse
        }
        finally { Set-StrictMode -Off }
    }

    It 'posts enabled=false to the Fabric update endpoint' {
        Set-PowerBITenantSettingState -SettingName 'PublishToWeb' -Enabled $false
        $call = $script:pbiCalls[-1]
        $call.Method | Should -Be 'Post'
        $call.Url | Should -Be 'https://api.fabric.microsoft.com/v1/admin/tenantsettings/PublishToWeb/update'
        ($call.Body | ConvertFrom-Json).enabled | Should -Be $false
    }

    It 'includes security groups only when enabling' {
        Set-PowerBITenantSettingState -SettingName 'PublishToWeb' -Enabled $true -EnabledSecurityGroupIds 'g1'
        (($script:pbiCalls[-1].Body | ConvertFrom-Json).enabledSecurityGroups.graphId) | Should -Be 'g1'
    }

    It 'names the Fabric update setting when the change is refused (T-0977)' {
        function Invoke-PowerBIRestMethod { throw 'Response status code does not indicate success: 403 (Forbidden).' }
        { Set-PowerBITenantSettingState -SettingName 'PublishToWeb' -Enabled $false } |
            Should -Throw "*Service principals can access admin APIs used for updates*docs/user/POWER-BI-SETUP.md*"
    }

    It 'passes any other update failure through unchanged (T-0977)' {
        function Invoke-PowerBIRestMethod { throw 'The setting name is not valid.' }
        { Set-PowerBITenantSettingState -SettingName 'Nope' -Enabled $false } |
            Should -Throw 'The setting name is not valid.'
    }
}

Describe 'Live-validation script regressions (T-0976)' {
    It 'SPO-SHARING-008 sets WhoCanShareAuthenticatedGuestAllowList on Set-SPOTenant' {
        $fakeState = @{ Tenant = [PSCustomObject]@{ WhoCanShareAuthenticatedGuestAllowList = @() } }
        function Get-SPOTenant { $fakeState['Tenant'] }
        function Set-SPOTenant {
            param([guid[]]$WhoCanShareAuthenticatedGuestAllowList)
            $fakeState['Tenant'] = [PSCustomObject]@{ WhoCanShareAuthenticatedGuestAllowList = @($WhoCanShareAuthenticatedGuestAllowList) }
        }
        $gid = [guid]'11111111-2222-3333-4444-555555555555'
        $scriptPath = Join-Path $script:moduleRoot 'Remediate/Scripts/SharePoint/SPO-SHARING-008.ps1'
        $first = & $scriptPath -SecurityGroupId $gid -Confirm:$false
        $first.Status | Should -Be 'Applied'
        $second = & $scriptPath -SecurityGroupId $gid -Confirm:$false
        $second.Status | Should -Be 'AlreadyCompliant'
    }

    It 'ENTRA-GROUP-002 creates the dynamic guest group when none exist instead of reporting AlreadyCompliant' {
        $fakeState = @{ Groups = @() }
        function Get-MgContext { [PSCustomObject]@{ Scopes = @('Group.ReadWrite.All') } }
        function Invoke-MgGraphRequest {
            param($Method, $Uri, $Body, $ContentType, $OutputType)
            if ($Method -eq 'GET') { return @{ value = @($fakeState['Groups']) } }
            if ($Method -eq 'POST') {
                $obj = $Body | ConvertFrom-Json -AsHashtable
                $obj['id'] = 'group-1'
                $fakeState['Groups'] = @($obj)
                return $obj
            }
        }
        $scriptPath = Join-Path $script:moduleRoot 'Remediate/Scripts/Entra/ENTRA-GROUP-002.ps1'
        $first = & $scriptPath -Confirm:$false
        $first.Status | Should -Be 'Applied'
        $fakeState['Groups'].Count | Should -Be 1
        $second = & $scriptPath -Confirm:$false
        $second.Status | Should -Be 'AlreadyCompliant'
    }

    It 'INTUNE-SECURITY-001 serializes assignments as a JSON array for a single group' {
        $fakeState = @{ Policies = @(); AssignBody = $null }
        function Get-MgContext { [PSCustomObject]@{ Scopes = @('DeviceManagementConfiguration.ReadWrite.All') } }
        function Invoke-MgGraphRequest {
            param($Method, $Uri, $Body, $ContentType, $OutputType)
            if ($Method -eq 'GET') { return @{ value = @($fakeState['Policies']) } }
            if ($Method -eq 'POST' -and $Uri -match '/assign$') {
                $fakeState['AssignBody'] = $Body
                $parsed = $Body | ConvertFrom-Json -AsHashtable
                $fakeState['Policies'][0]['assignments'] = @($parsed['assignments'])
                return @{}
            }
            if ($Method -eq 'POST') {
                $obj = $Body | ConvertFrom-Json -AsHashtable
                $obj['id'] = 'policy-1'
                $obj['assignments'] = @()
                $fakeState['Policies'] = @($obj)
                return $obj
            }
        }
        $scriptPath = Join-Path $script:moduleRoot 'Remediate/Scripts/Intune/INTUNE-SECURITY-001.ps1'
        $first = & $scriptPath -AssignToGroupId '11111111-2222-3333-4444-555555555555' -Confirm:$false
        $first.Status | Should -Be 'Applied'
        $fakeState['AssignBody'] | Should -Match '"assignments"\s*:\s*\['
        $second = & $scriptPath -AssignToGroupId '11111111-2222-3333-4444-555555555555' -Confirm:$false
        $second.Status | Should -Be 'AlreadyCompliant'
    }
}
