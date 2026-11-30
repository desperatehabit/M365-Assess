function Get-SharePointAdminCollectorParameter {
    <#
    .SYNOPSIS
        Reads the SharePoint tenant administration settings for the SharePoint collector.
    .DESCRIPTION
        Eight CIS SharePoint recommendations are settings Microsoft Graph does not return.
        When the caller names an app that may read the SharePoint admin site
        (-SharePointAdminClientId on the assessment), this reads them once and returns
        the parameters to splat onto Get-SharePointSecurityConfig.ps1:

          TenantAdminSettings       the settings, when they were read
          TenantAdminSettingsError  why they were not, when the read was tried and failed

        It never throws: a run without these settings is still a valid run, with those
        eight checks left as Review.

        The app is separate from the one the run signs in with because SharePoint has
        no read-only permission for the tenant administration object: the app needs
        Sites.FullControl.All. In the portal that is the operator app; the reader app
        stays read-only.
    .PARAMETER TenantId
        Tenant ID or domain. When empty, the connected Graph session's tenant is used.
    .PARAMETER ClientId
        Application (client) ID of the app that holds SharePoint Sites.FullControl.All.
    .PARAMETER CertificateThumbprint
        Thumbprint of that app's certificate. When empty, the run's own certificate
        (-Auth) is used.
    .PARAMETER Auth
        The run's sign-in details (RunContext.Auth), for the certificate fallback.
    .PARAMETER M365Environment
        Cloud environment, which decides the sign-in host.
    .PARAMETER ProjectRoot
        Module root, to find Common/Get-SharePointTenantAdminSetting.ps1.
    .EXAMPLE
        Get-SharePointAdminCollectorParameter -TenantId $TenantId -ClientId $appId -CertificateThumbprint $thumbprint -ProjectRoot $projectRoot
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter()]
        [string]$TenantId,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$ClientId,

        [Parameter()]
        [string]$CertificateThumbprint,

        [Parameter()]
        [object]$Auth,

        [Parameter()]
        [string]$M365Environment = 'commercial',

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$ProjectRoot
    )

    try {
        if (-not (Get-Command -Name Get-SharePointTenantAdminSetting -ErrorAction SilentlyContinue)) {
            . (Join-Path -Path $ProjectRoot -ChildPath 'Common/Get-SharePointTenantAdminSetting.ps1')
        }

        $readParams = @{ ClientId = $ClientId }
        if ($CertificateThumbprint) {
            $readParams['CertificateThumbprint'] = $CertificateThumbprint
        }
        elseif ($null -ne $Auth -and $null -ne $Auth.Certificate) {
            $readParams['Certificate'] = $Auth.Certificate
        }
        elseif ($null -ne $Auth -and $Auth.CertificatePath) {
            $readParams['CertificatePath'] = $Auth.CertificatePath
            if ($null -ne $Auth.CertificatePassword) { $readParams['CertificatePassword'] = $Auth.CertificatePassword }
        }
        elseif ($null -ne $Auth -and $Auth.CertificateThumbprint) {
            $readParams['CertificateThumbprint'] = $Auth.CertificateThumbprint
        }
        else {
            throw 'No certificate is available for the SharePoint admin app: pass -SharePointAdminCertificateThumbprint, or run the assessment with a certificate.'
        }

        $tenant = $TenantId
        if (-not $tenant) {
            $graphContext = Get-MgContext
            if ($graphContext) { $tenant = [string]$graphContext.TenantId }
        }
        if (-not $tenant) { throw 'The tenant is not known: pass -TenantId.' }
        $readParams['TenantId'] = $tenant

        $root = Invoke-MgGraphRequest -Method GET -Uri '/v1.0/sites/root?$select=webUrl' -ErrorAction Stop
        $rootUrl = if ($root -is [System.Collections.IDictionary]) { [string]$root['webUrl'] } else { [string]$root.webUrl }
        if (-not $rootUrl) { throw 'Microsoft Graph did not return the root SharePoint site URL.' }
        $readParams['AdminUrl'] = Get-SharePointAdminUrl -RootSiteUrl $rootUrl
        if ($M365Environment -in @('gcchigh', 'dod')) { $readParams['LoginHost'] = 'login.microsoftonline.us' }

        $settings = Get-SharePointTenantAdminSetting @readParams
        if ($null -eq $settings -or $settings.Count -eq 0) { throw 'The SharePoint admin site returned no settings.' }
        return @{ TenantAdminSettings = $settings }
    }
    catch {
        return @{ TenantAdminSettingsError = [string]$_.Exception.Message }
    }
}
