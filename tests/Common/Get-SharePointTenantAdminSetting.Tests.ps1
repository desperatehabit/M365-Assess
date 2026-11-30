BeforeAll {
    . "$PSScriptRoot/../../src/M365-Assess/Common/Get-SharePointTenantAdminSetting.ps1"

    # A throwaway self-signed certificate held in memory: nothing is written to a store.
    $rsa = [System.Security.Cryptography.RSA]::Create(2048)
    $request = [System.Security.Cryptography.X509Certificates.CertificateRequest]::new(
        'CN=m365-assess-test', $rsa,
        [System.Security.Cryptography.HashAlgorithmName]::SHA256,
        [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $script:certificate = $request.CreateSelfSigned([DateTimeOffset]::UtcNow.AddDays(-1), [DateTimeOffset]::UtcNow.AddDays(1))

    function script:ConvertFrom-Base64Url {
        param([string]$Value)
        $padded = $Value.Replace('-', '+').Replace('_', '/')
        switch ($padded.Length % 4) { 2 { $padded += '==' } 3 { $padded += '=' } }
        , [Convert]::FromBase64String($padded)
    }
}

Describe 'Get-SharePointAdminUrl' {
    It 'turns <Root> into <Admin>' -ForEach @(
        @{ Root = 'https://contoso.sharepoint.com'; Admin = 'https://contoso-admin.sharepoint.com' }
        @{ Root = 'https://contoso.sharepoint.com/sites/home'; Admin = 'https://contoso-admin.sharepoint.com' }
        @{ Root = 'https://contoso.sharepoint.us/'; Admin = 'https://contoso-admin.sharepoint.us' }
        @{ Root = 'https://contoso.sharepoint-mil.us'; Admin = 'https://contoso-admin.sharepoint-mil.us' }
    ) {
        Get-SharePointAdminUrl -RootSiteUrl $Root | Should -Be $Admin
    }

    It 'refuses a URL that is not a SharePoint Online root site' {
        { Get-SharePointAdminUrl -RootSiteUrl 'https://intranet.contoso.example' } | Should -Throw '*not a SharePoint Online root site URL*'
    }
}

Describe 'Get-AppOnlyCertificate' {
    It 'returns a certificate object unchanged' {
        (Get-AppOnlyCertificate -Certificate $script:certificate).Thumbprint | Should -Be $script:certificate.Thumbprint
    }

    It 'says so when no certificate was supplied' {
        { Get-AppOnlyCertificate } | Should -Throw '*No certificate was supplied*'
    }

    It 'says which thumbprint was not found' {
        { Get-AppOnlyCertificate -CertificateThumbprint '0000000000000000000000000000000000000000' } |
            Should -Throw "*'0000000000000000000000000000000000000000' was not found*"
    }
}

Describe 'Get-AppOnlyCertificateToken' {
    BeforeAll {
        $script:tokenRequest = $null
        Mock Invoke-RestMethod {
            $script:tokenRequest = @{ Method = $Method; Uri = [string]$Uri; Body = $Body }
            [pscustomobject]@{ access_token = 'token-123' }
        }
        $tokenParams = @{
            TenantId    = 'tenant-a'
            ClientId    = 'app-1'
            Certificate = $script:certificate
            Resource    = 'https://contoso-admin.sharepoint.com/'
        }
        $script:token = Get-AppOnlyCertificateToken @tokenParams
        $script:parts = $script:tokenRequest.Body.client_assertion.Split('.')
    }

    It 'returns the access token' {
        $script:token | Should -Be 'token-123'
    }

    It 'asks the tenant token endpoint for the resource default scope' {
        $script:tokenRequest.Uri | Should -Be 'https://login.microsoftonline.com/tenant-a/oauth2/v2.0/token'
        $script:tokenRequest.Body.grant_type | Should -Be 'client_credentials'
        $script:tokenRequest.Body.client_id | Should -Be 'app-1'
        $script:tokenRequest.Body.scope | Should -Be 'https://contoso-admin.sharepoint.com/.default'
    }

    It 'sends a client assertion that names the app and the endpoint' {
        $script:parts.Count | Should -Be 3
        $header = [System.Text.Encoding]::UTF8.GetString((ConvertFrom-Base64Url -Value $script:parts[0])) | ConvertFrom-Json
        $claims = [System.Text.Encoding]::UTF8.GetString((ConvertFrom-Base64Url -Value $script:parts[1])) | ConvertFrom-Json
        $header.alg | Should -Be 'RS256'
        (ConvertFrom-Base64Url -Value $header.x5t) | Should -Be $script:certificate.GetCertHash()
        $claims.iss | Should -Be 'app-1'
        $claims.sub | Should -Be 'app-1'
        $claims.aud | Should -Be 'https://login.microsoftonline.com/tenant-a/oauth2/v2.0/token'
        $claims.exp | Should -BeGreaterThan $claims.nbf
    }

    It 'signs the assertion with the certificate key' {
        $public = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPublicKey($script:certificate)
        $signed = [System.Text.Encoding]::UTF8.GetBytes("$($script:parts[0]).$($script:parts[1])")
        $valid = $public.VerifyData(
            $signed, (ConvertFrom-Base64Url -Value $script:parts[2]),
            [System.Security.Cryptography.HashAlgorithmName]::SHA256,
            [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
        $valid | Should -BeTrue
    }

    It 'uses the sign-in host it is given' {
        $tokenParams = @{
            TenantId    = 'tenant-a'
            ClientId    = 'app-1'
            Certificate = $script:certificate
            Resource    = 'https://contoso-admin.sharepoint.us'
            LoginHost   = 'login.microsoftonline.us'
        }
        $null = Get-AppOnlyCertificateToken @tokenParams
        $script:tokenRequest.Uri | Should -Be 'https://login.microsoftonline.us/tenant-a/oauth2/v2.0/token'
    }
}

Describe 'Get-SharePointTenantAdminSetting' {
    BeforeAll {
        $script:readParams = @{
            TenantId    = 'tenant-a'
            ClientId    = 'app-1'
            Certificate = $script:certificate
            AdminUrl    = 'https://contoso-admin.sharepoint.com/'
        }
    }

    Context 'when the admin site answers' {
        BeforeAll {
            $script:adminRequest = $null
            Mock Invoke-RestMethod {
                if ([string]$Uri -like '*/oauth2/v2.0/token') { return [pscustomobject]@{ access_token = 'token-123' } }
                $script:adminRequest = @{ Method = $Method; Uri = [string]$Uri; Headers = $Headers }
                [pscustomobject]@{ DefaultSharingLinkType = 1; EmailAttestationReAuthDays = 15; GuestSharingGroupAllowListInTenant = '' }
            }
            $script:settings = Get-SharePointTenantAdminSetting @script:readParams
        }

        It 'returns the properties as a hashtable' {
            $script:settings | Should -BeOfType [hashtable]
            $script:settings['DefaultSharingLinkType'] | Should -Be 1
            $script:settings['EmailAttestationReAuthDays'] | Should -Be 15
            $script:settings.ContainsKey('GuestSharingGroupAllowListInTenant') | Should -BeTrue
        }

        It 'reads the tenant administration object with the token, and only reads' {
            $script:adminRequest.Method | Should -Be 'Get'
            $script:adminRequest.Uri | Should -Be 'https://contoso-admin.sharepoint.com/_api/Microsoft.Online.SharePoint.TenantAdministration.Tenant'
            $script:adminRequest.Headers['Authorization'] | Should -Be 'Bearer token-123'
        }
    }

    Context 'when the admin site refuses the app' {
        BeforeAll {
            Mock Invoke-RestMethod {
                if ([string]$Uri -like '*/oauth2/v2.0/token') { return [pscustomobject]@{ access_token = 'token-123' } }
                throw 'Response status code does not indicate success: 401 (Unauthorized).'
            }
        }

        It 'says which permission the app needs' {
            { Get-SharePointTenantAdminSetting @script:readParams } | Should -Throw '*Sites.FullControl.All*401*'
        }
    }
}
