# Four CIS controls the collector used to report as Review although Microsoft Graph
# can answer them (T-0991): BitLocker key recovery (5.1.4.6), Forms phishing
# protection (1.3.5), third-party storage (1.3.7) and per-user MFA (5.1.2.1).

BeforeAll {
    function global:Update-CheckProgress {
        param($CheckId, $Setting, $Status)
    }
    function global:Get-MgContext {
        return @{ TenantId = 'test-tenant-id' }
    }

    . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
    . "$PSScriptRoot/../../src/M365-Assess/Common/SecurityConfigHelper.ps1"

    $script:userGroupChecks = "$PSScriptRoot/../../src/M365-Assess/Entra/EntraUserGroupChecks.ps1"
    $script:deviceChecks = "$PSScriptRoot/../../src/M365-Assess/Entra/EntraConditionalAccessChecks.ps1"

    # Runs one check file the way the collector does: shared settings list, Add-Setting,
    # and the authorization policy in scope. Graph answers come from -Graph, a table of
    # URI wildcard to value (a script block is invoked; a thrown error is a refused read).
    function script:Invoke-CheckFile {
        param(
            [Parameter(Mandatory)][string]$Path,
            [Parameter()][hashtable]$AuthPolicy,
            [Parameter()][System.Collections.Specialized.OrderedDictionary]$Graph = ([ordered]@{})
        )

        $script:graphAnswers = $Graph
        $script:graphCalls = [System.Collections.Generic.List[object]]::new()
        Mock Import-Module { }
        Mock Invoke-MgGraphRequest {
            $script:graphCalls.Add([pscustomobject]@{ Method = "$Method"; Uri = "$Uri" })
            foreach ($pattern in $script:graphAnswers.Keys) {
                if ("$Uri" -like $pattern) {
                    $answer = $script:graphAnswers[$pattern]
                    if ($answer -is [scriptblock]) { return (& $answer "$Uri") }
                    return $answer
                }
            }
            return @{ value = @() }
        }

        $ctx = Initialize-SecurityConfig
        $settings = $ctx.Settings
        $checkIdCounter = $ctx.CheckIdCounter
        function Add-Setting {
            param([string]$Category, [string]$Setting, [string]$CurrentValue,
                [string]$RecommendedValue, [string]$Status,
                [string]$CheckId = '', [string]$Remediation = '')
            $addParams = @{
                Settings         = $settings
                CheckIdCounter   = $checkIdCounter
                Category         = $Category
                Setting          = $Setting
                CurrentValue     = $CurrentValue
                RecommendedValue = $RecommendedValue
                Status           = $Status
                CheckId          = $CheckId
                Remediation      = $Remediation
            }
            Add-SecuritySetting @addParams
        }
        $authPolicy = $AuthPolicy
        . $Path 3>$null
        return $settings
    }

    function script:Get-Check {
        param($Settings, [string]$Setting)
        $Settings | Where-Object { $_.Setting -eq $Setting }
    }

    $script:basePolicy = @{
        defaultUserRolePermissions = @{
            permissionGrantPoliciesAssigned = @()
            allowedToCreateApps             = $false
            allowedToCreateSecurityGroups   = $false
            allowedToCreateTenants          = $false
        }
        allowInvitesFrom      = 'adminsAndGuestInviters'
        guestUserRoleId       = '2af84b1e-32c8-42b7-82bc-daa82404023b'
        restrictNonAdminUsers = $true
    }
}

AfterAll {
    Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    Remove-Item Function:\Get-MgContext -ErrorAction SilentlyContinue
}

Describe 'BitLocker key recovery (CIS 5.1.4.6, ENTRA-DEVICE-006)' {
    BeforeAll {
        $script:deviceGraph = [ordered]@{
            '*/beta/policies/deviceRegistrationPolicy' = @{ azureADJoin = @{ localAdmins = @{} }; localAdminPassword = @{ isEnabled = $true } }
        }
        function script:Invoke-BitLockerCheck {
            param($SelfRead, [switch]$NoPolicy, [switch]$NoProperty)
            $policy = $null
            if (-not $NoPolicy) {
                $policy = @{ defaultUserRolePermissions = @{ allowedToCreateApps = $false } }
                if (-not $NoProperty) { $policy['defaultUserRolePermissions']['allowedToReadBitlockerKeysForOwnedDevice'] = $SelfRead }
            }
            $settings = Invoke-CheckFile -Path $script:deviceChecks -AuthPolicy $policy -Graph $script:deviceGraph
            Get-Check -Settings $settings -Setting 'BitLocker Recovery Key Restriction'
        }
    }

    It 'passes when users cannot recover the keys of their own devices' {
        $check = Invoke-BitLockerCheck -SelfRead $false
        $check.Status | Should -Be 'Pass'
        $check.CurrentValue | Should -Be 'Users cannot recover the BitLocker keys of their own devices'
        $check.CheckId | Should -BeLike 'ENTRA-DEVICE-006*'
    }

    It 'fails when users can' {
        $check = Invoke-BitLockerCheck -SelfRead $true
        $check.Status | Should -Be 'Fail'
        $check.CurrentValue | Should -Be 'Users can recover the BitLocker keys of their own devices'
    }

    It 'stays Review when the policy does not carry the setting' {
        (Invoke-BitLockerCheck -NoProperty).Status | Should -Be 'Review'
    }

    It 'stays Review when the authorization policy was not read' {
        (Invoke-BitLockerCheck -NoPolicy).Status | Should -Be 'Review'
    }
}

Describe 'Forms internal phishing protection (CIS 1.3.5, ENTRA-ORGSETTING-002)' {
    BeforeAll {
        function script:Invoke-FormsCheck {
            param($Answer)
            $graph = [ordered]@{ '*/beta/admin/forms/settings' = $Answer }
            $settings = Invoke-CheckFile -Path $script:userGroupChecks -AuthPolicy $script:basePolicy -Graph $graph
            Get-Check -Settings $settings -Setting 'Forms Internal Phishing Protection'
        }
    }

    It 'passes when the scan is on' {
        $check = Invoke-FormsCheck -Answer @{ isInOrgFormsPhishingScanEnabled = $true }
        $check.Status | Should -Be 'Pass'
        $check.CurrentValue | Should -Be 'Enabled'
    }

    It 'fails when the scan is off' {
        $check = Invoke-FormsCheck -Answer @{ isInOrgFormsPhishingScanEnabled = $false }
        $check.Status | Should -Be 'Fail'
        $check.CurrentValue | Should -Be 'Disabled'
    }

    It 'stays Review when the API does not return the setting' {
        $check = Invoke-FormsCheck -Answer @{ isBingImageSearchEnabled = $true }
        $check.Status | Should -Be 'Review'
        $check.CurrentValue | Should -Match 'Not returned'
    }

    It 'stays Review, and says which permission is missing, when the read is refused' {
        $check = Invoke-FormsCheck -Answer { throw 'Forbidden' }
        $check.Status | Should -Be 'Review'
        $check.CurrentValue | Should -Match 'OrgSettings-Forms.Read.All'
    }
}

Describe 'Third-party storage in Microsoft 365 on the web (CIS 1.3.7, ENTRA-ORGSETTING-003)' {
    BeforeAll {
        function script:Invoke-StorageCheck {
            param($Answer)
            $graph = [ordered]@{ '*/v1.0/servicePrincipals?*c1f33bc0-bdb4-4248-ba9b-096807ddb43e*' = $Answer }
            $settings = Invoke-CheckFile -Path $script:userGroupChecks -AuthPolicy $script:basePolicy -Graph $graph
            Get-Check -Settings $settings -Setting 'Third-Party Storage in M365 Web Apps'
        }
    }

    It 'passes when the service principal exists and is disabled' {
        $check = Invoke-StorageCheck -Answer @{ value = @(@{ id = 'sp-1'; accountEnabled = $false }) }
        $check.Status | Should -Be 'Pass'
        $check.CurrentValue | Should -Match '^Restricted'
    }

    It 'fails when the service principal is enabled' {
        $check = Invoke-StorageCheck -Answer @{ value = @(@{ id = 'sp-1'; accountEnabled = $true }) }
        $check.Status | Should -Be 'Fail'
        $check.CurrentValue | Should -Match 'is enabled'
    }

    It 'fails when the service principal does not exist: that is the default, which allows it' {
        $check = Invoke-StorageCheck -Answer @{ value = @() }
        $check.Status | Should -Be 'Fail'
        $check.CurrentValue | Should -Match 'does not exist'
    }

    It 'stays Review when the read is refused' {
        $check = Invoke-StorageCheck -Answer { throw 'Forbidden' }
        $check.Status | Should -Be 'Review'
        $check.CurrentValue | Should -Match 'Application.Read.All'
    }

    It 'asks Graph for the Microsoft 365 on the web application, and only reads' {
        $null = Invoke-StorageCheck -Answer @{ value = @() }
        $call = $script:graphCalls | Where-Object { $_.Uri -like '*servicePrincipals*' }
        $call.Uri | Should -Match "appId%20eq%20%27c1f33bc0-bdb4-4248-ba9b-096807ddb43e%27"
        @($script:graphCalls | Where-Object { $_.Method -ne 'GET' }).Count | Should -Be 0
    }
}

Describe 'Per-user MFA (CIS 5.1.2.1, ENTRA-PERUSER-001)' {
    BeforeAll {
        function script:New-UserPage {
            param([int]$From, [int]$Count, [string]$NextLink)
            $users = @(for ($i = $From; $i -lt $From + $Count; $i++) { @{ id = "u$i"; userPrincipalName = "user$i@contoso.example" } })
            $page = @{ value = $users }
            if ($NextLink) { $page['@odata.nextLink'] = $NextLink }
            return $page
        }

        function script:Invoke-PerUserCheck {
            param([System.Collections.Specialized.OrderedDictionary]$Graph)
            $settings = Invoke-CheckFile -Path $script:userGroupChecks -AuthPolicy $script:basePolicy -Graph $Graph
            Get-Check -Settings $settings -Setting 'Per-user MFA (Legacy)'
        }
    }

    It 'passes when every user is disabled' {
        $check = Invoke-PerUserCheck -Graph ([ordered]@{
                '*/authentication/requirements' = @{ perUserMfaState = 'disabled' }
                '*/v1.0/users?$select=id,userPrincipalName*' = (New-UserPage -From 1 -Count 3)
            })
        $check.Status | Should -Be 'Pass'
        $check.CurrentValue | Should -Be 'Disabled for all 3 users'
    }

    It 'fails and names the users with per-user MFA on' {
        $check = Invoke-PerUserCheck -Graph ([ordered]@{
                '*/users/u2/authentication/requirements' = @{ perUserMfaState = 'enforced' }
                '*/users/u3/authentication/requirements' = @{ perUserMfaState = 'enabled' }
                '*/authentication/requirements' = @{ perUserMfaState = 'disabled' }
                '*/v1.0/users?$select=id,userPrincipalName*' = (New-UserPage -From 1 -Count 4)
            })
        $check.Status | Should -Be 'Fail'
        $check.CurrentValue | Should -Be '2 of 4 users checked have per-user MFA on: user2@contoso.example (enforced), user3@contoso.example (enabled)'
    }

    It 'names at most five users and counts the rest' {
        $check = Invoke-PerUserCheck -Graph ([ordered]@{
                '*/authentication/requirements' = @{ perUserMfaState = 'enabled' }
                '*/v1.0/users?$select=id,userPrincipalName*' = (New-UserPage -From 1 -Count 8)
            })
        $check.Status | Should -Be 'Fail'
        $check.CurrentValue | Should -Match '^8 of 8 users checked have per-user MFA on: '
        $check.CurrentValue | Should -Match '\(and 3 more\)$'
    }

    It 'follows the next page of users' {
        $check = Invoke-PerUserCheck -Graph ([ordered]@{
                '*/authentication/requirements' = @{ perUserMfaState = 'disabled' }
                'https://graph.example/users?page=2' = (New-UserPage -From 3 -Count 2)
                '*/v1.0/users?$select=id,userPrincipalName*' = (New-UserPage -From 1 -Count 2 -NextLink 'https://graph.example/users?page=2')
            })
        $check.Status | Should -Be 'Pass'
        $check.CurrentValue | Should -Be 'Disabled for all 4 users'
    }

    It 'stays Review when some users could not be read' {
        $check = Invoke-PerUserCheck -Graph ([ordered]@{
                '*/users/u2/authentication/requirements' = { throw 'Not found' }
                '*/authentication/requirements' = @{ perUserMfaState = 'disabled' }
                '*/v1.0/users?$select=id,userPrincipalName*' = (New-UserPage -From 1 -Count 3)
            })
        $check.Status | Should -Be 'Review'
        $check.CurrentValue | Should -Be 'Disabled for 2 users; 1 could not be read -- verify those manually'
    }

    It 'gives up after three refused reads in a row at the start, and stays Review' {
        $check = Invoke-PerUserCheck -Graph ([ordered]@{
                '*/authentication/requirements' = { throw 'Forbidden' }
                '*/v1.0/users?$select=id,userPrincipalName*' = (New-UserPage -From 1 -Count 50)
            })
        $check.Status | Should -Be 'Review'
        $check.CurrentValue | Should -Match 'could not be read for any user'
        @($script:graphCalls | Where-Object { $_.Uri -like '*/authentication/requirements' }).Count | Should -Be 3
    }

    It 'checks at most 1,000 users and says the rest were not checked' {
        $check = Invoke-PerUserCheck -Graph ([ordered]@{
                '*/authentication/requirements' = @{ perUserMfaState = 'disabled' }
                'https://graph.example/users?page=2' = (New-UserPage -From 1000 -Count 500)
                '*/v1.0/users?$select=id,userPrincipalName*' = (New-UserPage -From 1 -Count 999 -NextLink 'https://graph.example/users?page=2')
            })
        $check.Status | Should -Be 'Review'
        $check.CurrentValue | Should -Match '^Disabled for the first 1000 users; the tenant has more'
        @($script:graphCalls | Where-Object { $_.Uri -like '*/authentication/requirements' }).Count | Should -Be 1000
    }

    It 'still fails a large tenant when a checked user has per-user MFA on' {
        $check = Invoke-PerUserCheck -Graph ([ordered]@{
                '*/users/u5/authentication/requirements' = @{ perUserMfaState = 'enforced' }
                '*/authentication/requirements' = @{ perUserMfaState = 'disabled' }
                'https://graph.example/users?page=2' = (New-UserPage -From 1000 -Count 500)
                '*/v1.0/users?$select=id,userPrincipalName*' = (New-UserPage -From 1 -Count 999 -NextLink 'https://graph.example/users?page=2')
            })
        $check.Status | Should -Be 'Fail'
    }

    It 'stays Review when no user is returned' {
        $check = Invoke-PerUserCheck -Graph ([ordered]@{})
        $check.Status | Should -Be 'Review'
    }

    It 'only reads' {
        $null = Invoke-PerUserCheck -Graph ([ordered]@{
                '*/authentication/requirements' = @{ perUserMfaState = 'disabled' }
                '*/v1.0/users?$select=id,userPrincipalName*' = (New-UserPage -From 1 -Count 2)
            })
        @($script:graphCalls | Where-Object { $_.Method -ne 'GET' }).Count | Should -Be 0
    }
}
