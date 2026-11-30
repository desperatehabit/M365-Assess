<#
.SYNOPSIS
    Reads the SharePoint tenant settings Microsoft Graph does not return, app-only.
.DESCRIPTION
    Eight CIS SharePoint recommendations (default link type and permission, guest
    expiry, verification-code reauthentication, OneDrive sharing, B2B integration,
    infected-file download, sharing limited to a security group) are settings Graph's
    /admin/sharepoint/settings does not carry. They are on the SharePoint admin site's
    tenant administration object.

    This file reads that object over REST with a certificate (app-only) token, so it
    needs no SharePoint PowerShell module and works on any platform. The app must hold
    the SharePoint application permission Sites.FullControl.All: SharePoint has no
    read-only permission for the tenant administration object. In the portal that is
    the operator app, not the read-only reader app.

    Dot-source it; nothing runs on load.
.EXAMPLE
    PS> . .\Common\Get-SharePointTenantAdminSetting.ps1
    PS> Get-SharePointTenantAdminSetting -TenantId $tenantId -ClientId $appId -CertificateThumbprint $thumbprint -AdminUrl 'https://contoso-admin.sharepoint.com'

    Returns the tenant administration properties as a hashtable.
#>

function Get-AppOnlyCertificate {
    <#
    .SYNOPSIS
        Returns the certificate for app-only sign-in from an object, a file or a thumbprint.
    .DESCRIPTION
        A thumbprint is looked up in the CurrentUser and LocalMachine personal stores,
        which exist on Windows only; pass -Certificate or -CertificatePath elsewhere.
    .PARAMETER Certificate
        Certificate object with its private key.
    .PARAMETER CertificatePath
        Path to a .pfx or .p12 file.
    .PARAMETER CertificatePassword
        Password for -CertificatePath, if it has one.
    .PARAMETER CertificateThumbprint
        Thumbprint of a certificate in the personal store.
    .EXAMPLE
        Get-AppOnlyCertificate -CertificateThumbprint 'ABC123'
    #>
    [CmdletBinding()]
    [OutputType([System.Security.Cryptography.X509Certificates.X509Certificate2])]
    param(
        [Parameter()]
        [System.Security.Cryptography.X509Certificates.X509Certificate2]$Certificate,

        [Parameter()]
        [string]$CertificatePath,

        [Parameter()]
        [securestring]$CertificatePassword,

        [Parameter()]
        [string]$CertificateThumbprint
    )

    if ($Certificate) { return $Certificate }
    if ($CertificatePath) {
        $flags = [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet
        if ($CertificatePassword) {
            return [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($CertificatePath, $CertificatePassword, $flags)
        }
        return [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($CertificatePath, [string]$null, $flags)
    }
    if ($CertificateThumbprint) {
        foreach ($location in 'CurrentUser', 'LocalMachine') {
            $store = [System.Security.Cryptography.X509Certificates.X509Store]::new('My', $location)
            try {
                $store.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadOnly)
                $found = $store.Certificates.Find(
                    [System.Security.Cryptography.X509Certificates.X509FindType]::FindByThumbprint, $CertificateThumbprint, $false)
                if ($found.Count -gt 0) { return $found[0] }
            }
            catch {
                Write-Verbose "Certificate store $location\My could not be read: $($_.Exception.Message)"
            }
            finally {
                $store.Close()
            }
        }
        throw "Certificate with thumbprint '$CertificateThumbprint' was not found in the CurrentUser or LocalMachine personal store."
    }
    throw 'No certificate was supplied: pass -Certificate, -CertificatePath or -CertificateThumbprint.'
}

function Get-AppOnlyCertificateToken {
    <#
    .SYNOPSIS
        Gets an app-only access token for a resource using a certificate.
    .DESCRIPTION
        Signs a client assertion with the certificate's private key and exchanges it at
        the Microsoft identity platform token endpoint (client credentials flow). No
        authentication module is needed.
    .PARAMETER TenantId
        Tenant ID or domain.
    .PARAMETER ClientId
        Application (client) ID.
    .PARAMETER Certificate
        Certificate with its private key.
    .PARAMETER Resource
        Resource the token is for, for example 'https://contoso-admin.sharepoint.com'.
    .PARAMETER LoginHost
        Sign-in host. Defaults to the commercial cloud.
    .EXAMPLE
        Get-AppOnlyCertificateToken -TenantId $tenantId -ClientId $appId -Certificate $certificate -Resource 'https://contoso-admin.sharepoint.com'
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$TenantId,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$ClientId,

        [Parameter(Mandatory)]
        [System.Security.Cryptography.X509Certificates.X509Certificate2]$Certificate,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Resource,

        [Parameter()]
        [string]$LoginHost = 'login.microsoftonline.com'
    )

    $encode = { param([byte[]]$Bytes) [Convert]::ToBase64String($Bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_') }
    $tokenEndpoint = "https://$LoginHost/$TenantId/oauth2/v2.0/token"
    $now = [DateTimeOffset]::UtcNow
    $header = @{ alg = 'RS256'; typ = 'JWT'; x5t = (& $encode $Certificate.GetCertHash()) } | ConvertTo-Json -Compress
    $claims = @{
        aud = $tokenEndpoint
        iss = $ClientId
        sub = $ClientId
        jti = [guid]::NewGuid().ToString()
        nbf = $now.ToUnixTimeSeconds()
        exp = $now.AddMinutes(5).ToUnixTimeSeconds()
    } | ConvertTo-Json -Compress
    $unsigned = (& $encode ([System.Text.Encoding]::UTF8.GetBytes($header))) + '.' + (& $encode ([System.Text.Encoding]::UTF8.GetBytes($claims)))

    $rsa = [System.Security.Cryptography.X509Certificates.RSACertificateExtensions]::GetRSAPrivateKey($Certificate)
    if ($null -eq $rsa) { throw 'The certificate has no RSA private key available to this process.' }
    $signature = $rsa.SignData(
        [System.Text.Encoding]::UTF8.GetBytes($unsigned),
        [System.Security.Cryptography.HashAlgorithmName]::SHA256,
        [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)

    $body = @{
        client_id             = $ClientId
        grant_type            = 'client_credentials'
        scope                 = "$($Resource.TrimEnd('/'))/.default"
        client_assertion_type = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'
        client_assertion      = "$unsigned.$(& $encode $signature)"
    }
    $response = Invoke-RestMethod -Method Post -Uri $tokenEndpoint -Body $body -ErrorAction Stop
    [string]$response.access_token
}

function Get-SharePointAdminUrl {
    <#
    .SYNOPSIS
        Works out the SharePoint admin site URL from the tenant's root site URL.
    .PARAMETER RootSiteUrl
        The tenant's root SharePoint site, for example 'https://contoso.sharepoint.com'.
    .EXAMPLE
        Get-SharePointAdminUrl -RootSiteUrl 'https://contoso.sharepoint.com'
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$RootSiteUrl
    )

    $authority = ([uri]$RootSiteUrl).GetLeftPart([System.UriPartial]::Authority)
    # contoso.sharepoint.com -> contoso-admin.sharepoint.com (also .sharepoint.us and
    # .sharepoint-mil.us in the sovereign clouds).
    if ($authority -notmatch '^https://[^.]+\.sharepoint') {
        throw "'$RootSiteUrl' is not a SharePoint Online root site URL."
    }
    $authority -replace '^(https://[^.]+)\.sharepoint', '$1-admin.sharepoint'
}

function Get-SharePointTenantAdminSetting {
    <#
    .SYNOPSIS
        Returns the SharePoint tenant administration properties as a hashtable.
    .DESCRIPTION
        Calls {admin site}/_api/Microsoft.Online.SharePoint.TenantAdministration.Tenant
        with an app-only certificate token. Read-only. Throws with the reason when the
        app is refused, which is what happens to an app without the SharePoint
        application permission Sites.FullControl.All.
    .PARAMETER TenantId
        Tenant ID or domain.
    .PARAMETER ClientId
        Application (client) ID of an app that holds SharePoint Sites.FullControl.All.
    .PARAMETER AdminUrl
        SharePoint admin site URL, for example 'https://contoso-admin.sharepoint.com'.
    .PARAMETER Certificate
        Certificate object with its private key.
    .PARAMETER CertificatePath
        Path to a .pfx or .p12 file.
    .PARAMETER CertificatePassword
        Password for -CertificatePath, if it has one.
    .PARAMETER CertificateThumbprint
        Thumbprint of a certificate in the personal store (Windows).
    .PARAMETER LoginHost
        Sign-in host. Defaults to the commercial cloud.
    .EXAMPLE
        Get-SharePointTenantAdminSetting -TenantId $tenantId -ClientId $appId -CertificateThumbprint $thumbprint -AdminUrl 'https://contoso-admin.sharepoint.com'
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$TenantId,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$ClientId,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$AdminUrl,

        [Parameter()]
        [System.Security.Cryptography.X509Certificates.X509Certificate2]$Certificate,

        [Parameter()]
        [string]$CertificatePath,

        [Parameter()]
        [securestring]$CertificatePassword,

        [Parameter()]
        [string]$CertificateThumbprint,

        [Parameter()]
        [string]$LoginHost = 'login.microsoftonline.com'
    )

    $certificateParams = @{}
    if ($Certificate) { $certificateParams['Certificate'] = $Certificate }
    if ($CertificatePath) { $certificateParams['CertificatePath'] = $CertificatePath }
    if ($CertificatePassword) { $certificateParams['CertificatePassword'] = $CertificatePassword }
    if ($CertificateThumbprint) { $certificateParams['CertificateThumbprint'] = $CertificateThumbprint }
    $resolved = Get-AppOnlyCertificate @certificateParams

    $admin = $AdminUrl.TrimEnd('/')
    $token = Get-AppOnlyCertificateToken -TenantId $TenantId -ClientId $ClientId -Certificate $resolved -Resource $admin -LoginHost $LoginHost
    $requestParams = @{
        Method      = 'Get'
        Uri         = "$admin/_api/Microsoft.Online.SharePoint.TenantAdministration.Tenant"
        Headers     = @{ Authorization = "Bearer $token"; Accept = 'application/json;odata=nometadata' }
        ErrorAction = 'Stop'
    }
    try {
        $tenant = Invoke-RestMethod @requestParams
    }
    catch {
        $status = ''
        if ($_.Exception.PSObject.Properties['Response'] -and $_.Exception.Response) {
            try { $status = " (HTTP $([int]$_.Exception.Response.StatusCode))" } catch { $status = '' }
        }
        throw "The SharePoint admin site refused the read$status. The app needs the SharePoint application permission Sites.FullControl.All, granted with admin consent. $($_.Exception.Message)"
    }

    $settings = @{}
    foreach ($property in $tenant.PSObject.Properties) { $settings[$property.Name] = $property.Value }
    $settings
}
