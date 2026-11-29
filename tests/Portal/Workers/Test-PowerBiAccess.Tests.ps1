# Test-PowerBiAccess.Tests.ps1
# Pester tests for T-0978: the Power BI / Fabric access check.
# The check reads the Fabric tenant settings as each app and works out, from the
# settings and the operator app's group membership, whether remediation may change
# them. It never changes anything to find out.

BeforeAll {
    $script:repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
    . (Join-Path $script:repoRoot 'portal/workers/M365Portal.Workers/Test-PowerBiAccess.ps1')

    $script:readerRecord = @{ tenantId = 'tenant-a'; authMethod = 'certificate'; clientId = 'reader-app'; thumbprint = 'ABC'; environment = 'commercial' }
    $script:operatorRecord = @{ tenantId = 'tenant-a'; authMethod = 'certificate'; clientId = 'operator-app'; thumbprint = 'ABC'; environment = 'commercial'; purpose = 'operator' }

    function New-TenantSetting {
        param(
            [bool]$ReadOnlyEnabled = $true,
            [object[]]$ReadOnlyGroups = @(),
            [bool]$UpdateEnabled = $true,
            [object[]]$UpdateGroups = @(),
            [switch]$OmitUpdate
        )
        $list = @(
            [pscustomobject]@{ settingName = 'PublishToWeb'; title = 'Publish to web'; enabled = $true }
            [pscustomobject]@{
                settingName = 'ReadOnlyAdminApis'; title = 'Service principals can access read-only admin APIs'
                enabled = $ReadOnlyEnabled; enabledSecurityGroups = $ReadOnlyGroups
            }
        )
        if (-not $OmitUpdate) {
            $list += [pscustomobject]@{
                settingName = 'UpdateAdminApis'; title = 'Service principals can access admin APIs used for updates'
                enabled = $UpdateEnabled; enabledSecurityGroups = $UpdateGroups
            }
        }
        return $list
    }

    function Invoke-Check {
        param(
            [scriptblock]$ReadSettings,
            [scriptblock]$TestMembership,
            [switch]$WithOperator
        )
        $params = @{
            TenantId               = 'tenant-a'
            ReaderCredentialRef    = 'tenants/tenant-a/credential'
            ReaderCredentialRecord = $script:readerRecord
            ReadSettings           = $ReadSettings
        }
        if ($WithOperator) {
            $params['OperatorCredentialRef'] = 'tenants/tenant-a/operator-credential'
            $params['OperatorCredentialRecord'] = $script:operatorRecord
        }
        if ($TestMembership) { $params['TestMembership'] = $TestMembership }
        Test-PowerBiAccess @params
    }
}

Describe 'Test-PowerBiAccess (T-0978)' {

    Context 'a tenant with the reader app only' {
        It 'is ready when the reader app can read the tenant settings' {
            $result = Invoke-Check -ReadSettings { New-TenantSetting }
            $result.ready | Should -BeTrue
            $result.reader.canRead | Should -BeTrue
            $result.reader.clientId | Should -Be 'reader-app'
            $result.reader.error | Should -BeNullOrEmpty
            $result.operator | Should -BeNullOrEmpty
            $result.summary | Should -Match 'set up for assessment'
            $result.settings.readOnly.found | Should -BeTrue
            $result.settings.readOnly.enabled | Should -BeTrue
        }

        It 'is not ready, and says which setting to turn on, when Fabric refuses the reader app' {
            $result = Invoke-Check -ReadSettings { throw 'Response status code does not indicate success: 403 (Forbidden).' }
            $result.ready | Should -BeFalse
            $result.reader.canRead | Should -BeFalse
            $result.reader.error | Should -Match 'Service principals can access read-only admin APIs'
            $result.reader.error | Should -Match 'M365-Assess-Reader'
            $result.reader.error | Should -Match 'docs/user/POWER-BI-SETUP\.md'
            $result.settings | Should -BeNullOrEmpty
            $result.summary | Should -Match 'not set up'
        }

        It 'says there is nothing to set up when the cloud has no Fabric admin API' {
            $result = Invoke-Check -ReadSettings { throw 'Response status code does not indicate success: 404 (Not Found).' }
            $result.reader.error | Should -Match 'not available in this cloud'
        }

        It 'passes any other failure through' {
            $result = Invoke-Check -ReadSettings { throw 'The remote name could not be resolved' }
            $result.reader.error | Should -Be 'Could not read the Fabric tenant settings: The remote name could not be resolved'
        }
    }

    Context 'a tenant with the operator app' {
        It 'is ready when both apps read and the update setting covers the whole organization' {
            $result = Invoke-Check -WithOperator -ReadSettings { New-TenantSetting }
            $result.ready | Should -BeTrue
            $result.operator.canRead | Should -BeTrue
            $result.operator.clientId | Should -Be 'operator-app'
            $result.operator.canUpdate | Should -Be 'yes'
            $result.operator.updateDetail | Should -Match 'entire organization'
            $result.summary | Should -Match 'remediation can change them'
        }

        It 'is ready when the operator app is in a group the update setting allows' {
            $groups = @([pscustomobject]@{ graphId = 'g-ops'; name = 'M365-Assess-Operators' })
            $asked = @{}
            $membership = { param($clientId, $groupIds) $asked['clientId'] = $clientId; $asked['groupIds'] = $groupIds; $true }.GetNewClosure()
            $list = New-TenantSetting -UpdateGroups $groups
            $result = Invoke-Check -WithOperator -ReadSettings { $list }.GetNewClosure() -TestMembership $membership

            $result.ready | Should -BeTrue
            $result.operator.canUpdate | Should -Be 'yes'
            $result.operator.updateDetail | Should -Match 'M365-Assess-Operators'
            $asked['clientId'] | Should -Be 'operator-app'
            $asked['groupIds'] | Should -Be @('g-ops')
        }

        It 'is not ready when the operator app is not in the allowed group' {
            $groups = @([pscustomobject]@{ graphId = 'g-ops'; name = 'M365-Assess-Operators' })
            $list = New-TenantSetting -UpdateGroups $groups
            $result = Invoke-Check -WithOperator -ReadSettings { $list }.GetNewClosure() -TestMembership { $false }
            $result.ready | Should -BeFalse
            $result.operator.canUpdate | Should -Be 'no'
            $result.operator.updateDetail | Should -Match 'is not a member'
            $result.summary | Should -Match 'may not change tenant settings'
        }

        It 'is not ready when the update setting is off' {
            $result = Invoke-Check -WithOperator -ReadSettings { New-TenantSetting -UpdateEnabled $false }
            $result.ready | Should -BeFalse
            $result.reader.canRead | Should -BeTrue
            $result.operator.canUpdate | Should -Be 'no'
            $result.operator.updateDetail | Should -Match 'is off'
        }

        It 'reports unknown, not no, when membership cannot be read' {
            $groups = @([pscustomobject]@{ graphId = 'g-ops'; name = 'M365-Assess-Operators' })
            $list = New-TenantSetting -UpdateGroups $groups
            $result = Invoke-Check -WithOperator -ReadSettings { $list }.GetNewClosure() -TestMembership { $null }
            $result.ready | Should -BeFalse
            $result.operator.canUpdate | Should -Be 'unknown'
            $result.summary | Should -Match 'could not be confirmed'
        }

        It 'reports unknown when the tenant does not list the update setting' {
            $result = Invoke-Check -WithOperator -ReadSettings { New-TenantSetting -OmitUpdate }
            $result.operator.canUpdate | Should -Be 'unknown'
            $result.operator.updateDetail | Should -Match 'was not in the tenant'
        }

        It 'works out update access from the operator read when the reader app is refused' {
            $read = {
                param($auth, $purpose)
                if ($purpose -eq 'reader') { throw '403 (Forbidden)' }
                New-TenantSetting
            }
            $result = Invoke-Check -WithOperator -ReadSettings $read
            $result.ready | Should -BeFalse
            $result.reader.canRead | Should -BeFalse
            $result.operator.canRead | Should -BeTrue
            $result.operator.canUpdate | Should -Be 'yes'
            $result.summary | Should -Match 'reader app cannot read'
        }

        It 'says remediation does not work when only the operator app is refused' {
            $read = {
                param($auth, $purpose)
                if ($purpose -eq 'operator') { throw '403 (Forbidden)' }
                New-TenantSetting
            }
            $result = Invoke-Check -WithOperator -ReadSettings $read
            $result.ready | Should -BeFalse
            $result.operator.canRead | Should -BeFalse
            $result.operator.error | Should -Match 'M365-Assess-Operator'
            $result.summary | Should -Match 'operator app cannot read'
        }
    }

    Context 'never changes the tenant' {
        It 'the worker source makes no Fabric update call and no Graph write' {
            $text = Get-Content -LiteralPath (Join-Path $script:repoRoot 'portal/workers/M365Portal.Workers/Test-PowerBiAccess.ps1') -Raw
            $text | Should -Not -Match 'tenantsettings/[^''"]*/update'
            $text | Should -Not -Match '-Method\s+(Patch|Put|Delete)'
            # The one POST is Graph's checkMemberGroups, which is a query.
            ([regex]::Matches($text, '-Method\s+POST')).Count | Should -Be 1
            $text | Should -Match 'checkMemberGroups'
        }
    }
}

Describe 'Get-PowerBiAdminApiSetting (T-0978)' {
    It 'matches the setting by its portal title and reads its groups' {
        $settings = @(
            [pscustomobject]@{ settingName = 'X'; title = '  Service principals can access read-only admin APIs '; enabled = $true
                enabledSecurityGroups = @([pscustomobject]@{ graphId = 'g1'; name = 'Readers' }) }
        )
        $found = Get-PowerBiAdminApiSetting -Setting $settings -Title 'service principals can access READ-ONLY admin APIs'
        $found.found | Should -BeTrue
        $found.enabled | Should -BeTrue
        $found.groups[0].id | Should -Be 'g1'
        $found.groups[0].name | Should -Be 'Readers'
    }

    It 'reads the older isEnabled flag' {
        $settings = @([pscustomobject]@{ title = 'Service principals can access admin APIs used for updates'; isEnabled = $true })
        (Get-PowerBiAdminApiSetting -Setting $settings -Title 'Service principals can access admin APIs used for updates').enabled | Should -BeTrue
    }

    It 'reports a setting the tenant does not list as not found' {
        $missing = Get-PowerBiAdminApiSetting -Setting @() -Title 'Service principals can access admin APIs used for updates'
        $missing.found | Should -BeFalse
        $missing.enabled | Should -BeFalse
    }
}

Describe 'test-powerbi-access entrypoint (T-0978)' {
    It 'takes -JobFile, reads the reader block and an optional operatorCredential block' {
        $text = Get-Content -LiteralPath (Join-Path $script:repoRoot 'portal/workers/test-powerbi-access.ps1') -Raw
        $text | Should -Match '\$JobFile'
        $text | Should -Match 'Read-WorkerCredentialBlock -JobFile \$JobFile'
        $text | Should -Match 'operatorCredential'
        $text | Should -Match 'Test-PowerBiAccess @checkParams'
        # The Graph session for the membership query is opened and closed by the entrypoint.
        $text | Should -Match 'Connect-WorkerTenant -JobFile \$JobFile -Service Graph'
        $text | Should -Match 'finally \{\s+Disconnect-WorkerTenant -Session'
    }
}
