#Requires -Module Pester

BeforeAll {
    $workerLib = Join-Path -Path $PSScriptRoot -ChildPath '../../../portal/workers/M365Portal.Workers/Resolve-DirectoryObjects.ps1'
    . $workerLib

    if (-not (Get-Command -Name Invoke-MgGraphRequest -ErrorAction SilentlyContinue)) {
        function global:Invoke-MgGraphRequest {
            param([string]$Method, [string]$Uri, [object]$Body, [string]$ContentType)
            throw "Invoke-MgGraphRequest should be mocked in unit tests"
        }
    }
}

Describe 'Resolve-DirectoryObjects' {
    It 'returns empty items without calling Graph when no valid GUIDs are supplied' {
        Mock Invoke-MgGraphRequest { throw "Should not call Graph" }

        $result = Resolve-DirectoryObject -TenantId 'tenant-1' -Ids @('All', 'None', 'not-a-guid', '')
        $result.tenantId | Should -Be 'tenant-1'
        @($result.items).Count | Should -Be 0
    }

    It 'resolves users, groups, and service principals via directoryObjects/getByIds' {
        $userId = '11111111-1111-1111-1111-111111111111'
        $groupId = '22222222-2222-2222-2222-222222222222'

        Mock Invoke-MgGraphRequest {
            return @{
                value = @(
                    @{
                        '@odata.type'     = '#microsoft.graph.user'
                        id                = $userId
                        displayName       = 'Alice Breakglass'
                        userPrincipalName = 'alice@contoso.com'
                    }
                    @{
                        '@odata.type' = '#microsoft.graph.group'
                        id            = $groupId
                        displayName   = 'IT Admins'
                        mail          = 'it-admins@contoso.com'
                    }
                )
            }
        } -ParameterFilter { $Method -eq 'POST' -and $Uri -eq '/v1.0/directoryObjects/getByIds' }

        $result = Resolve-DirectoryObject -TenantId 'tenant-1' -Ids @($userId, $groupId, $userId)
        @($result.items).Count | Should -Be 2
        $result.items[0].displayName | Should -Be 'Alice Breakglass'
        $result.items[0].type | Should -Be 'user'
        $result.items[0].subtitle | Should -Be 'alice@contoso.com'
        $result.items[1].displayName | Should -Be 'IT Admins'
        $result.items[1].type | Should -Be 'group'
        $result.items[1].subtitle | Should -Be 'it-admins@contoso.com'
    }

    It 'falls back to servicePrincipals appId lookup and namedLocations for unresolved GUIDs' {
        $appId = '33333333-3333-3333-3333-333333333333'
        $locId = '44444444-4444-4444-4444-444444444444'

        Mock Invoke-MgGraphRequest {
            return @{ value = @() }
        } -ParameterFilter { $Method -eq 'POST' -and $Uri -eq '/v1.0/directoryObjects/getByIds' }

        Mock Invoke-MgGraphRequest {
            return @{
                value = @(
                    @{
                        id          = 'sp-obj-1'
                        appId       = $appId
                        displayName = 'Contoso HR App'
                    }
                )
            }
        } -ParameterFilter { $Method -eq 'GET' -and $Uri -like '/v1.0/servicePrincipals*' }

        Mock Invoke-MgGraphRequest {
            return @{
                value = @(
                    @{
                        id          = $locId
                        displayName = 'HQ Office IPs'
                    }
                )
            }
        } -ParameterFilter { $Method -eq 'GET' -and $Uri -like '/v1.0/identity/conditionalAccess/namedLocations*' }

        $result = Resolve-DirectoryObject -TenantId 'tenant-1' -Ids @($appId, $locId) -IncludeNamedLocations
        @($result.items).Count | Should -Be 2
        $result.items[0].id | Should -Be $appId
        $result.items[0].type | Should -Be 'application'
        $result.items[0].displayName | Should -Be 'Contoso HR App'
        $result.items[1].id | Should -Be $locId
        $result.items[1].type | Should -Be 'namedLocation'
        $result.items[1].displayName | Should -Be 'HQ Office IPs'
    }
}

AfterAll {
    Remove-Item -Path 'Function:\Invoke-MgGraphRequest' -ErrorAction SilentlyContinue
}
