BeforeDiscovery {
    # Nothing needed at discovery time
}

Describe 'Get-ExoSecurityConfig' {
    BeforeAll {
        # Stub the progress function so Add-Setting's guard passes
        function global:Update-CheckProgress {
            param($CheckId, $Setting, $Status)
        }

        # Stub EXO cmdlets so Mock can find them
        function Get-OrganizationConfig { }
        function Get-ExternalInOutlook { }
        function Get-RemoteDomain { }
        function Get-OwaMailboxPolicy { }
        function Get-SharingPolicy { }
        function Get-MailboxAuditBypassAssociation { }
        function Get-TransportConfig { }
        function Get-RoleAssignmentPolicy { }
        function Get-HostedConnectionFilterPolicy { }
        function Get-TransportRule { }
        function Get-Mailbox { }
        function Get-InboundConnector { }

        # Mock all Exchange Online cmdlets with realistic data
        Mock Get-OrganizationConfig {
            return [PSCustomObject]@{
                OAuth2ClientProfileEnabled          = $true
                AuditDisabled                       = $false
                CustomerLockBoxEnabled              = $true
                MailTipsAllTipsEnabled               = $true
                MailTipsExternalRecipientsTipsEnabled = $true
                MailTipsGroupMetricsEnabled          = $true
                MailTipsLargeAudienceThreshold       = 25
            }
        }

        Mock Get-ExternalInOutlook {
            return [PSCustomObject]@{ Enabled = $true }
        }

        Mock Get-RemoteDomain {
            return [PSCustomObject]@{ AutoForwardEnabled = $false }
        }

        Mock Get-OwaMailboxPolicy {
            return @([PSCustomObject]@{
                Name                                = 'OwaMailboxPolicy-Default'
                IsDefault                           = $true
                AdditionalStorageProvidersAvailable = $false
                BookingsMailboxCreationEnabled      = $false
            })
        }

        Mock Get-SharingPolicy {
            return @([PSCustomObject]@{
                Default = $true
                Domains = @('contoso.com: CalendarSharingFreeBusySimple')
            })
        }

        Mock Get-MailboxAuditBypassAssociation {
            return @()
        }

        Mock Get-TransportConfig {
            return [PSCustomObject]@{
                SmtpClientAuthenticationDisabled = $true
            }
        }

        Mock Get-RoleAssignmentPolicy {
            return @([PSCustomObject]@{
                Name          = 'Default Role Assignment Policy'
                IsDefault     = $true
                AssignedRoles = @('MyBaseOptions', 'MyContactInformation')
            })
        }

        Mock Get-HostedConnectionFilterPolicy {
            return @([PSCustomObject]@{
                Name           = 'Default'
                IPAllowList    = @()
                EnableSafeList = $false
            })
        }

        Mock Get-TransportRule {
            return @()
        }

        Mock Get-Mailbox {
            return @(
                [PSCustomObject]@{ UserPrincipalName = 'user1@contoso.com'; AuditEnabled = $true }
                [PSCustomObject]@{ UserPrincipalName = 'user2@contoso.com'; AuditEnabled = $true }
            )
        }

        # Mock Get-Command to indicate Get-InboundConnector is available
        Mock Get-Command {
            param($Name, $ErrorAction)
            if ($Name -eq 'Get-InboundConnector') {
                return [PSCustomObject]@{ Name = 'Get-InboundConnector' }
            }
            if ($Name -eq 'Update-CheckProgress') {
                return [PSCustomObject]@{ Name = 'Update-CheckProgress' }
            }
            return $null
        }

        Mock Get-InboundConnector {
            return @([PSCustomObject]@{
                Name                       = 'Partner Connector'
                Enabled                    = $true
                RequireTls                 = $true
                RestrictDomainsToIPAddresses = $true
            })
        }

        Mock Invoke-MgGraphRequest {
            param($Method, $Uri)
            if ($Uri -like '*/subscribedSkus*') {
                return @{ value = @(
                    @{ skuId = '06ebc4ee-1bb5-47dd-8120-11324bc54e06'; skuPartNumber = 'SPE_E5'; capabilityStatus = 'Enabled' }
                )}
            }
            return @{ accountEnabled = $false }
        }

        # Shared mailboxes mock - no shared mailboxes to keep simple
        # The collector calls Get-Mailbox with -RecipientTypeDetails SharedMailbox too
        # We need to handle both calls via parameter filter
        Mock Get-Mailbox -ParameterFilter { $RecipientTypeDetails -eq 'SharedMailbox' } {
            return @()
        }

        Mock Get-Mailbox -ParameterFilter { $RecipientTypeDetails -eq 'UserMailbox' } {
            return @(
                [PSCustomObject]@{ UserPrincipalName = 'user1@contoso.com'; AuditEnabled = $true }
                [PSCustomObject]@{ UserPrincipalName = 'user2@contoso.com'; AuditEnabled = $true }
            )
        }

        # Run the collector by dot-sourcing it
        . "$PSScriptRoot/../../src/M365-Assess/Orchestrator/AssessmentHelpers.ps1"
        . "$PSScriptRoot/../../src/M365-Assess/Exchange-Online/Get-ExoSecurityConfig.ps1"
    }

    It 'Returns a non-empty settings list' {
        $settings.Count | Should -BeGreaterThan 0
    }

    It 'All settings have required properties' {
        foreach ($s in $settings) {
            $s.PSObject.Properties.Name | Should -Contain 'Category'
            $s.PSObject.Properties.Name | Should -Contain 'Setting'
            $s.PSObject.Properties.Name | Should -Contain 'Status'
            $s.PSObject.Properties.Name | Should -Contain 'CurrentValue'
            $s.PSObject.Properties.Name | Should -Contain 'RecommendedValue'
            $s.PSObject.Properties.Name | Should -Contain 'CheckId'
        }
    }

    It 'All Status values are valid' {
        $validStatuses = @('Pass', 'Fail', 'Warning', 'Review', 'Info', 'N/A')
        foreach ($s in $settings) {
            $s.Status | Should -BeIn $validStatuses `
                -Because "Setting '$($s.Setting)' has status '$($s.Status)'"
        }
    }

    It 'All non-empty CheckIds follow naming convention' {
        $withCheckId = $settings | Where-Object { $_.CheckId -and $_.CheckId.Trim() -ne '' }
        $withCheckId.Count | Should -BeGreaterThan 0
        foreach ($s in $withCheckId) {
            $s.CheckId | Should -Match '^[A-Z]+(-[A-Z0-9]+)+-\d{3}(\.\d+)?$' `
                -Because "CheckId '$($s.CheckId)' should follow convention"
        }
    }

    It 'All CheckIds use an expected prefix (EXO- or ENTRA-ORGSETTING-004)' {
        $withCheckId = $settings | Where-Object { $_.CheckId -and $_.CheckId.Trim() -ne '' }
        foreach ($s in $withCheckId) {
            $s.CheckId | Should -Match '^(EXO-|ENTRA-ORGSETTING-004(\.\d+)?$)' `
                -Because "CheckId '$($s.CheckId)' should start with EXO- (or be ENTRA-ORGSETTING-004)"
        }
    }

    It 'Shared Bookings Pages Restricted (CIS 1.3.9) passes when default OWA policy disables Bookings creation' {
        $check = $settings | Where-Object { $_.Setting -eq 'Shared Bookings Pages Restricted' }
        $check | Should -Not -BeNullOrEmpty
        $check.CheckId | Should -BeLike 'ENTRA-ORGSETTING-004*'
        $check.Status | Should -Be 'Pass'
        $check.CurrentValue | Should -Match 'BookingsMailboxCreationEnabled = False'
    }

    It 'Shared Bookings Pages Restricted (CIS 1.3.9) fails when default OWA policy allows Bookings creation' {
        Mock Get-OwaMailboxPolicy {
            return @([PSCustomObject]@{
                Name                                = 'OwaMailboxPolicy-Default'
                IsDefault                           = $true
                AdditionalStorageProvidersAvailable = $false
                BookingsMailboxCreationEnabled      = $true
            })
        }
        $failSettings = & "$PSScriptRoot/../../src/M365-Assess/Exchange-Online/Get-ExoSecurityConfig.ps1"
        $check = $failSettings | Where-Object { $_.Setting -eq 'Shared Bookings Pages Restricted' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Fail'
        $check.CurrentValue | Should -Match 'BookingsMailboxCreationEnabled = True'
    }

    It 'Shared Bookings Pages Restricted (CIS 1.3.9) passes when Bookings is disabled organization-wide' {
        Mock Get-OrganizationConfig {
            return [PSCustomObject]@{
                OAuth2ClientProfileEnabled            = $true
                AuditDisabled                         = $false
                CustomerLockBoxEnabled                = $true
                MailTipsAllTipsEnabled                = $true
                MailTipsExternalRecipientsTipsEnabled = $true
                MailTipsGroupMetricsEnabled           = $true
                MailTipsLargeAudienceThreshold        = 25
                BookingsEnabled                       = $false
            }
        }
        Mock Get-OwaMailboxPolicy {
            return @([PSCustomObject]@{
                Name                                = 'OwaMailboxPolicy-Default'
                IsDefault                           = $true
                AdditionalStorageProvidersAvailable = $false
                BookingsMailboxCreationEnabled      = $true
            })
        }
        $orgDisabledSettings = & "$PSScriptRoot/../../src/M365-Assess/Exchange-Online/Get-ExoSecurityConfig.ps1"
        $check = $orgDisabledSettings | Where-Object { $_.Setting -eq 'Shared Bookings Pages Restricted' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
        $check.CurrentValue | Should -Match 'BookingsEnabled = False'
    }

    It 'Modern authentication check passes' {
        $check = $settings | Where-Object { $_.Setting -eq 'Modern Authentication Enabled' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
    }

    It 'SMTP AUTH disabled check passes' {
        $check = $settings | Where-Object { $_.Setting -like 'SMTP AUTH Disabled*' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
    }

    It 'Auto-forward to external check passes' {
        $check = $settings | Where-Object { $_.Setting -like 'Auto-Forward*' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
    }

    It 'Outlook add-ins check passes when the default policy holds only baseline roles' {
        # MyBaseOptions is a baseline role, not an add-in role
        $check = $settings | Where-Object { $_.Setting -eq 'Outlook Add-ins Allowed (Default Role Assignment Policy)' }
        $check | Should -Not -BeNullOrEmpty
        $check.Status | Should -Be 'Pass'
    }

    Context 'Shared Mailbox Sign-In Blocked (EXO-SHAREDMBX-001)' {
        BeforeEach {
            # The Get-Mailbox stub above declares no parameters, so a ParameterFilter on
            # RecipientTypeDetails never matches; override the default mock instead.
            Mock Get-Mailbox {
                return @(
                    [PSCustomObject]@{ UserPrincipalName = 'shared1@contoso.com' }
                    [PSCustomObject]@{ UserPrincipalName = 'shared2@contoso.com' }
                )
            }
        }

        It 'passes only when every shared mailbox account is read as disabled' {
            Mock Invoke-MgGraphRequest { return @{ accountEnabled = $false } }
            $result = & "$PSScriptRoot/../../src/M365-Assess/Exchange-Online/Get-ExoSecurityConfig.ps1"
            $check = $result | Where-Object { $_.Setting -eq 'Shared Mailbox Sign-In Blocked' }
            $check | Should -Not -BeNullOrEmpty
            $check.Status | Should -Be 'Pass'
            $check.CurrentValue | Should -Be 'All 2 shared mailbox accounts disabled'
        }

        It 'reports Review, not Pass, when the account lookups fail' {
            Mock Invoke-MgGraphRequest { throw 'Insufficient privileges to complete the operation.' }
            $result = & "$PSScriptRoot/../../src/M365-Assess/Exchange-Online/Get-ExoSecurityConfig.ps1"
            $check = $result | Where-Object { $_.Setting -eq 'Shared Mailbox Sign-In Blocked' }
            $check | Should -Not -BeNullOrEmpty
            $check.Status | Should -Be 'Review'
            $check.CurrentValue | Should -Match '2 of 2 shared mailbox accounts could not be verified'
        }

        It 'reports Review when a lookup returns no accountEnabled value' {
            Mock Invoke-MgGraphRequest { return $null }
            Mock Invoke-MgGraphRequest -ParameterFilter { "$Uri" -like '*shared1*' } { return @{ accountEnabled = $false } }
            $result = & "$PSScriptRoot/../../src/M365-Assess/Exchange-Online/Get-ExoSecurityConfig.ps1"
            $check = $result | Where-Object { $_.Setting -eq 'Shared Mailbox Sign-In Blocked' }
            $check.Status | Should -Be 'Review'
            $check.CurrentValue | Should -Match '1 of 2'
        }

        It 'fails when an account is enabled even if another lookup failed' {
            Mock Invoke-MgGraphRequest { throw 'Too many requests' }
            Mock Invoke-MgGraphRequest -ParameterFilter { "$Uri" -like '*shared1*' } { return @{ accountEnabled = $true } }
            $result = & "$PSScriptRoot/../../src/M365-Assess/Exchange-Online/Get-ExoSecurityConfig.ps1"
            $check = $result | Where-Object { $_.Setting -eq 'Shared Mailbox Sign-In Blocked' }
            $check.Status | Should -Be 'Fail'
            $check.CurrentValue | Should -Match '1/2 enabled'
            $check.CurrentValue | Should -Match '1 could not be verified'
        }
    }

    It 'Produces settings across multiple categories' {
        $categories = $settings | Select-Object -ExpandProperty Category -Unique
        $categories.Count | Should -BeGreaterOrEqual 3
    }

    AfterAll {
        Remove-Item Function:\Update-CheckProgress -ErrorAction SilentlyContinue
    }
}
