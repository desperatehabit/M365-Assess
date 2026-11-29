BeforeAll {
    $script:moduleRoot = (Resolve-Path (Join-Path $PSScriptRoot '../../../src/M365-Assess')).Path
    . (Join-Path $script:moduleRoot 'Remediate/Scripts/Common/RemediationScriptHelper.ps1')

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
