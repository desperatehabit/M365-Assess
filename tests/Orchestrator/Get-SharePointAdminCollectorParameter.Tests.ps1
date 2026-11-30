BeforeAll {
    $script:projectRoot = (Resolve-Path -Path "$PSScriptRoot/../../src/M365-Assess").Path
    . "$script:projectRoot/Common/Get-SharePointTenantAdminSetting.ps1"
    . "$script:projectRoot/Orchestrator/Get-SharePointAdminCollectorParameter.ps1"

    function Invoke-MgGraphRequest { param($Method, $Uri, $ErrorAction) }
    function Get-MgContext { }
}

Describe 'Get-SharePointAdminCollectorParameter' {
    BeforeEach {
        $script:readCall = $null
        Mock Invoke-MgGraphRequest { @{ webUrl = 'https://contoso.sharepoint.com' } }
        Mock Get-MgContext { [pscustomobject]@{ TenantId = 'tenant-from-graph' } }
        Mock Get-SharePointTenantAdminSetting {
            # Captured by name: a mock does not see the caller's $PSBoundParameters.
            $script:readCall = @{
                TenantId              = $TenantId
                ClientId              = $ClientId
                AdminUrl              = $AdminUrl
                CertificateThumbprint = $CertificateThumbprint
                CertificatePath       = $CertificatePath
                CertificatePassword   = $CertificatePassword
                LoginHost             = $LoginHost
            }
            @{ DefaultSharingLinkType = 1 }
        }
        $script:baseParams = @{
            TenantId    = 'tenant-a'
            ClientId    = 'admin-app'
            ProjectRoot = $script:projectRoot
        }
    }

    It 'returns the settings for the collector' {
        $result = Get-SharePointAdminCollectorParameter @script:baseParams -CertificateThumbprint 'ABC'

        $result.Keys | Should -Be @('TenantAdminSettings')
        $result['TenantAdminSettings']['DefaultSharingLinkType'] | Should -Be 1
    }

    It 'reads the admin site of the tenant root site, as the named app' {
        $null = Get-SharePointAdminCollectorParameter @script:baseParams -CertificateThumbprint 'ABC'

        $script:readCall['AdminUrl'] | Should -Be 'https://contoso-admin.sharepoint.com'
        $script:readCall['ClientId'] | Should -Be 'admin-app'
        $script:readCall['TenantId'] | Should -Be 'tenant-a'
        $script:readCall['CertificateThumbprint'] | Should -Be 'ABC'
        $script:readCall['LoginHost'] | Should -BeNullOrEmpty
    }

    It 'uses the certificate the run signed in with when none is named' {
        $auth = [pscustomobject]@{ Certificate = $null; CertificatePath = ''; CertificatePassword = $null; CertificateThumbprint = 'RUNCERT' }
        $null = Get-SharePointAdminCollectorParameter @script:baseParams -Auth $auth

        $script:readCall['CertificateThumbprint'] | Should -Be 'RUNCERT'
    }

    It 'prefers the named certificate over the one the run signed in with' {
        $auth = [pscustomobject]@{ Certificate = $null; CertificatePath = ''; CertificatePassword = $null; CertificateThumbprint = 'RUNCERT' }
        $null = Get-SharePointAdminCollectorParameter @script:baseParams -Auth $auth -CertificateThumbprint 'ADMINCERT'

        $script:readCall['CertificateThumbprint'] | Should -Be 'ADMINCERT'
    }

    It 'passes a certificate file and its password through' {
        $password = [securestring]::new()
        $auth = [pscustomobject]@{ Certificate = $null; CertificatePath = 'C:\certs\run.pfx'; CertificatePassword = $password; CertificateThumbprint = '' }
        $null = Get-SharePointAdminCollectorParameter @script:baseParams -Auth $auth

        $script:readCall['CertificatePath'] | Should -Be 'C:\certs\run.pfx'
        $script:readCall['CertificatePassword'] | Should -BeOfType [securestring]
    }

    It 'signs in at the sovereign host for <Environment>' -ForEach @(
        @{ Environment = 'gcchigh' }, @{ Environment = 'dod' }
    ) {
        $null = Get-SharePointAdminCollectorParameter @script:baseParams -CertificateThumbprint 'ABC' -M365Environment $Environment

        $script:readCall['LoginHost'] | Should -Be 'login.microsoftonline.us'
    }

    It 'takes the tenant from the Graph session when none was given' {
        $params = @{ ClientId = 'admin-app'; ProjectRoot = $script:projectRoot; CertificateThumbprint = 'ABC' }
        $null = Get-SharePointAdminCollectorParameter @params

        $script:readCall['TenantId'] | Should -Be 'tenant-from-graph'
    }

    It 'returns the reason, and does not throw, when there is no certificate' {
        $result = Get-SharePointAdminCollectorParameter @script:baseParams

        $result.Keys | Should -Be @('TenantAdminSettingsError')
        $result['TenantAdminSettingsError'] | Should -Match 'No certificate is available'
        Should -Invoke Get-SharePointTenantAdminSetting -Times 0
    }

    It 'returns the reason, and does not throw, when the admin site refuses the app' {
        Mock Get-SharePointTenantAdminSetting { throw 'The SharePoint admin site refused the read (HTTP 401).' }

        $result = Get-SharePointAdminCollectorParameter @script:baseParams -CertificateThumbprint 'ABC'

        $result.Keys | Should -Be @('TenantAdminSettingsError')
        $result['TenantAdminSettingsError'] | Should -Match 'refused the read \(HTTP 401\)'
    }

    It 'returns the reason when Graph cannot name the root site' {
        Mock Invoke-MgGraphRequest { throw 'Forbidden' }

        $result = Get-SharePointAdminCollectorParameter @script:baseParams -CertificateThumbprint 'ABC'

        $result['TenantAdminSettingsError'] | Should -Match 'Forbidden'
        Should -Invoke Get-SharePointTenantAdminSetting -Times 0
    }

    It 'treats an empty answer as a failed read' {
        Mock Get-SharePointTenantAdminSetting { @{} }

        $result = Get-SharePointAdminCollectorParameter @script:baseParams -CertificateThumbprint 'ABC'

        $result['TenantAdminSettingsError'] | Should -Match 'returned no settings'
    }
}
