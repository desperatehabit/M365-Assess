<#
.SYNOPSIS
    Collects Power BI security and tenant configuration settings.
.DESCRIPTION
    Queries Fabric tenant settings for security-relevant configuration including
    guest access, external sharing, publish to web, sensitivity labels, and service
    principal restrictions. Returns a structured inventory of settings with current
    values and CIS benchmark recommendations.

    Requires the MicrosoftPowerBIMgmt PowerShell module.
    Uses Invoke-PowerBIRestMethod against the Fabric admin API tenant-settings
    endpoint (https://api.fabric.microsoft.com/v1/admin/tenantsettings). The caller
    must be a Fabric administrator, or an app registration in a security group
    that the tenant's 'Service principals can access read-only admin APIs'
    setting allows. That setting is a per-tenant step no consent can grant:
    see docs/user/POWER-BI-SETUP.md.
.PARAMETER OutputPath
    Optional path to export results as CSV. If not specified, results are returned to the pipeline.
.PARAMETER NotLicensed
    Emit all 12 Power BI checks as NotLicensed without connecting to Power BI or
    calling the Fabric admin API. Used when the tenant has no Power BI or
    Microsoft Fabric licenses.
.EXAMPLE
    PS> . .\Common\Connect-Service.ps1
    PS> Connect-Service -Service PowerBI
    PS> .\PowerBI\Get-PowerBISecurityConfig.ps1

    Displays Power BI security configuration settings.
.EXAMPLE
    PS> .\PowerBI\Get-PowerBISecurityConfig.ps1 -OutputPath '.\powerbi-security-config.csv'

    Exports the security configuration to CSV.
.NOTES
    Author:  Daren9m
    Settings checked are aligned with CIS Microsoft 365 Foundations Benchmark v6.0.1 recommendations.
#>
[CmdletBinding()]
param(
    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$OutputPath,

    [Parameter()]
    [switch]$NotLicensed
)

# Stop on errors: API failures should halt this collector rather than produce partial results.
$ErrorActionPreference = 'Stop'

# Verify Power BI connection by attempting to get an access token (skipped when NotLicensed)
if (-not $NotLicensed) {
    try {
        Get-PowerBIAccessToken -ErrorAction Stop -WarningAction SilentlyContinue | Out-Null
    }
    catch {
        Write-Error "Power BI connection check failed: $($_.Exception.Message). Ensure you have run Connect-PowerBIServiceAccount."
        return
    }
}

# Load shared security-config helpers
$_scriptDir = if ($MyInvocation.MyCommand.Path) { Split-Path -Parent $MyInvocation.MyCommand.Path } else { $PSScriptRoot }
. (Join-Path -Path $_scriptDir -ChildPath '..\Common\SecurityConfigHelper.ps1')

$ctx = Initialize-SecurityConfig
$settings = $ctx.Settings

# T-0937: the collector reports its own outcome when the tenant-settings call
# fails, so the orchestrator records Failed (with the reason) instead of Complete
# from the placeholder rows the sentinel writes.
$collectorOutcome = $null


# ─── Retrieve all tenant settings ────────────────────────────────
# Tenant settings are served by the Fabric admin API. The legacy Power BI
# admin/tenantSettings path returns 404 on tenants that only expose the Fabric
# admin surface, so call the documented Fabric endpoint directly.
$fabricTenantSettingsUri = 'https://api.fabric.microsoft.com/v1/admin/tenantsettings'
$script:settingsError = $null
$allSettings = [System.Collections.Generic.List[object]]::new()
if (-not $NotLicensed) {
    try {
        # Fabric pages the response (continuationUri) at a 25 requests/minute limit.
        $nextUri = $fabricTenantSettingsUri
        $pageCount = 0
        while ($nextUri -and $pageCount -lt 100) {
            $pageCount++
            $page = Invoke-PowerBIRestMethod -Url $nextUri -Method Get -WarningAction SilentlyContinue | ConvertFrom-Json

            # Fabric returns { value: [...] } with an 'enabled' flag. Keep the older
            # Power BI shape ({ tenantSettings: [...] } with 'isEnabled') as a
            # fallback so cached/proxied responses still parse.
            $pageSettings = if ($page.PSObject.Properties['value']) { $page.value }
                            elseif ($page.PSObject.Properties['tenantSettings']) { $page.tenantSettings }
                            else { @() }
            foreach ($setting in @($pageSettings)) { $allSettings.Add($setting) }

            $nextUri = if ($page.PSObject.Properties['continuationUri']) { [string]$page.continuationUri } else { '' }
        }
    }
    catch {
        $errMsg = $_.Exception.Message
        $statusCode = $null
        if ($_.Exception.PSObject.Properties['Response'] -and $_.Exception.Response) {
            try { $statusCode = [int]$_.Exception.Response.StatusCode } catch { $statusCode = $null }
        }
        if (-not $statusCode) {
            if ($errMsg -match '(^|\D)401(\D|$)') { $statusCode = 401 }
            elseif ($errMsg -match '(^|\D)403(\D|$)') { $statusCode = 403 }
            elseif ($errMsg -match '(^|\D)404(\D|$)') { $statusCode = 404 }
        }

        if ($statusCode -eq 401 -or $statusCode -eq 403) {
            # A 401/403 is about who is calling, not where. Name the role and scope.
            $script:settingsError = "Access denied (HTTP $statusCode) calling $fabricTenantSettingsUri. An app registration can read Power BI tenant settings only after a Fabric administrator turns on 'Service principals can access read-only admin APIs' in the Fabric admin portal for a security group that contains the app. A signed-in user must be a Fabric administrator. This is a per-tenant setup step, not a missing endpoint: see docs/user/POWER-BI-SETUP.md."
        }
        elseif ($statusCode -eq 404) {
            # A 404 is about the endpoint, so do not send the operator to the role page.
            $script:settingsError = "Fabric admin API endpoint not found (HTTP 404) at $fabricTenantSettingsUri -- the endpoint or API version is not available in this cloud or tenant. This is an endpoint or API problem, not a Power BI role problem."
        }
        else {
            $script:settingsError = "Could not retrieve Power BI tenant settings from $fabricTenantSettingsUri`: $errMsg"
        }
        Write-Warning $script:settingsError
        $allSettings = @()

        # Sentinel Warning entry so the report shows a visible failure instead of
        # silently producing Review status for all CIS 9.x checks. It carries a real
        # CheckId (registered in controls/local-extensions.json) so it survives the
        # CheckId filter in Build-SectionHtml and Export-ComplianceMatrix and the CSV,
        # HTML, JSON and XLSX row counts stay aligned (T-0930).
        $sentinelParams = @{
            Category         = 'Power BI'
            Setting          = 'Power BI Tenant Settings'
            CurrentValue     = "Could not verify -- $($script:settingsError)"
            RecommendedValue = 'Verify settings in Fabric Admin Portal > Tenant settings'
            Status           = 'Warning'
            CheckId          = 'POWERBI-COLLECTOR-000'
            Remediation      = "Fabric admin portal > Tenant settings > Admin API settings > 'Service principals can access read-only admin APIs': enable it for a security group that contains the assessment app (M365-Assess-Reader). A signed-in user must be a Fabric administrator. Steps: docs/user/POWER-BI-SETUP.md."
        }
        Add-Setting @sentinelParams

        # T-0937: no tenant settings were retrieved, so the collector Failed. The
        # placeholder rows must not make the summary read Complete.
        $collectorOutcome = [PSCustomObject]@{
            PSTypeName = 'M365Assess.CollectorOutcome'
            Outcome    = 'Failed'
            Reason     = $script:settingsError
        }
    }
}

# Helper: look up a setting by settingName and return the setting object
function Get-TenantSettingRecord {
    param([string]$SettingName)
    if (-not $allSettings) { return $null }
    @($allSettings | Where-Object { $_.settingName -eq $SettingName }) | Select-Object -First 1
}

# Helper: evaluate one tenant setting against the state CIS asks for.
#   Restricted  disabled, or enabled only for specific security groups
#   Disabled    disabled
#   Enabled     enabled
# -RequiredProperty adds conditions on the setting's properties that must hold
# while a Restricted setting is enabled for security groups.
function Get-TenantSettingEvaluation {
    param(
        [string]$SettingName,
        [ValidateSet('Restricted', 'Disabled', 'Enabled')]
        [string]$Rule,
        [hashtable]$RequiredProperty = @{},
        [string]$PropertyFailText = ''
    )

    $record = Get-TenantSettingRecord -SettingName $SettingName
    $enabled = $null
    if ($record) {
        # Fabric uses 'enabled'; the legacy Power BI admin API used 'isEnabled'.
        if ($record.PSObject.Properties['enabled'] -and $null -ne $record.enabled) { $enabled = [bool]$record.enabled }
        elseif ($record.PSObject.Properties['isEnabled'] -and $null -ne $record.isEnabled) { $enabled = [bool]$record.isEnabled }
    }
    if ($null -eq $enabled) {
        $missing = if ($script:settingsError) { $script:settingsError }
                   else { "Not found: the tenant did not return the setting '$SettingName' (verify in the Fabric admin portal)" }
        return @{ Status = 'Review'; CurrentValue = $missing }
    }

    $groups = @()
    if ($record.PSObject.Properties['enabledSecurityGroups']) { $groups = @($record.enabledSecurityGroups | Where-Object { $_ }) }

    if (-not $enabled) {
        $current = 'Disabled'
    }
    elseif ($groups.Count -gt 0) {
        $names = @($groups | ForEach-Object { if ($_.PSObject.Properties['name'] -and $_.name) { [string]$_.name } else { [string]$_.graphId } })
        $current = "Enabled for $($groups.Count) security group$(if ($groups.Count -ne 1) { 's' }): $($names -join ', ')"
    }
    elseif ($Rule -eq 'Restricted') {
        $current = 'Enabled for the entire organization'
    }
    else {
        $current = 'Enabled'
    }

    $status = switch ($Rule) {
        'Enabled' { if ($enabled) { 'Pass' } else { 'Fail' } }
        'Disabled' { if ($enabled) { 'Fail' } else { 'Pass' } }
        default {
            if (-not $enabled) { 'Pass' }
            elseif ($groups.Count -eq 0) { 'Fail' }
            else {
                $propertiesHold = $true
                foreach ($name in $RequiredProperty.Keys) {
                    $property = $null
                    if ($record.PSObject.Properties['properties']) {
                        $property = @($record.properties | Where-Object { $_.name -eq $name }) | Select-Object -First 1
                    }
                    if ($null -eq $property -or [string]$property.value -ne [string]$RequiredProperty[$name]) { $propertiesHold = $false }
                }
                if ($propertiesHold) { 'Pass' }
                else {
                    if ($PropertyFailText) { $current = "$current; $PropertyFailText" }
                    'Fail'
                }
            }
        }
    }
    @{ Status = $status; CurrentValue = $current }
}

# ─── CIS 9.1.1 - 9.1.12 ──────────────────────────────────────────
# One Fabric tenant setting per recommendation. Name is the settingName the
# Fabric admin API returns; Title is what the Fabric admin portal shows. A
# setting the tenant does not return reports Review, never a guess.
$restricted = 'Disabled, or enabled only for specific security groups'
$cisChecks = @(
    @{ CheckId = 'POWERBI-GUEST-001'; Category = 'Power BI - Guest Access'; Setting = 'Guest User Access Restricted'
        Name = 'AllowGuestUserToAccessSharedContent'; Rule = 'Restricted'
        Group = 'Export and sharing settings'; Title = 'Guest users can access Microsoft Fabric' }
    @{ CheckId = 'POWERBI-GUEST-002'; Category = 'Power BI - Guest Access'; Setting = 'External User Invitations Restricted'
        Name = 'ExternalSharingV2'; Rule = 'Restricted'
        Group = 'Export and sharing settings'; Title = 'Users can invite guest users to collaborate through item sharing and permissions' }
    @{ CheckId = 'POWERBI-GUEST-003'; Category = 'Power BI - Guest Access'; Setting = 'Guest Access to Content Restricted'
        Name = 'ElevatedGuestsTenant'; Rule = 'Restricted'
        Group = 'Export and sharing settings'; Title = 'Guest users can browse and access Fabric content' }
    @{ CheckId = 'POWERBI-SHARING-001'; Category = 'Power BI - Sharing'; Setting = 'Publish to Web Restricted'
        Name = 'PublishToWeb'; Rule = 'Restricted'
        Group = 'Export and sharing settings'; Title = 'Publish to web'
        RequiredProperty = @{ CreateP2w = 'false' }; PropertyFailText = 'new embed codes can be created'
        Recommended = 'Disabled, or enabled only for specific security groups with "Only allow existing codes"' }
    @{ CheckId = 'POWERBI-SHARING-002'; Category = 'Power BI - Sharing'; Setting = 'R and Python Visuals Disabled'
        Name = 'RScriptVisual'; Rule = 'Disabled'
        Group = 'R and Python visuals settings'; Title = 'Interact with and share R and Python visuals' }
    @{ CheckId = 'POWERBI-INFOPROT-001'; Category = 'Power BI - Information Protection'; Setting = 'Sensitivity Labels Enabled'
        Name = 'EimInformationProtectionEdit'; Rule = 'Enabled'
        Group = 'Information protection'; Title = 'Allow users to apply sensitivity labels for content' }
    @{ CheckId = 'POWERBI-SHARING-003'; Category = 'Power BI - Sharing'; Setting = 'Shareable Links Restricted'
        Name = 'ShareLinkToEntireOrg'; Rule = 'Restricted'
        Group = 'Export and sharing settings'; Title = 'Allow shareable links to grant access to everyone in your organization' }
    @{ CheckId = 'POWERBI-SHARING-004'; Category = 'Power BI - Sharing'; Setting = 'External Data Sharing Restricted'
        Name = 'EnableDatasetInPlaceSharing'; Rule = 'Restricted'
        Group = 'Export and sharing settings'; Title = 'Allow specific users to turn on external data sharing' }
    @{ CheckId = 'POWERBI-AUTH-001'; Category = 'Power BI - Authentication'; Setting = 'Block ResourceKey Authentication'
        Name = 'BlockResourceKeyAuthentication'; Rule = 'Enabled'
        Group = 'Developer settings'; Title = 'Block ResourceKey Authentication' }
    @{ CheckId = 'POWERBI-AUTH-002'; Category = 'Power BI - Authentication'; Setting = 'Service Principal API Access Restricted'
        Name = 'ServicePrincipalAccessPermissionAPIs'; Rule = 'Restricted'
        Group = 'Developer settings'; Title = 'Service principals can call Fabric public APIs' }
    @{ CheckId = 'POWERBI-AUTH-003'; Category = 'Power BI - Authentication'; Setting = 'Service Principal Profiles Restricted'
        Name = 'AllowServicePrincipalsCreateAndUseProfiles'; Rule = 'Restricted'
        Group = 'Developer settings'; Title = 'Allow service principals to create and use profiles' }
    @{ CheckId = 'POWERBI-SERVICEPRINCIPAL-001'; Category = 'Power BI - Authentication'
        Setting = 'Service Principals Restricted from Creating Workspaces, Connections, and Pipelines'
        Name = 'ServicePrincipalAccessGlobalAPIs'; Rule = 'Restricted'
        Group = 'Developer settings'; Title = 'Service principals can create workspaces, connections, and deployment pipelines' }
)

foreach ($check in $cisChecks) {
    $recommended = if ($check.ContainsKey('Recommended')) { $check.Recommended }
                   elseif ($check.Rule -eq 'Restricted') { $restricted }
                   else { $check.Rule }

    if ($NotLicensed) {
        $evaluation = @{
            Status       = 'NotLicensed'
            CurrentValue = 'No Power BI or Microsoft Fabric license detected in tenant (requires Power BI Free/Pro/PPU or Microsoft Fabric)'
        }
    }
    else {
        $evaluationParams = @{ SettingName = $check.Name; Rule = $check.Rule }
        if ($check.ContainsKey('RequiredProperty')) {
            $evaluationParams['RequiredProperty'] = $check.RequiredProperty
            $evaluationParams['PropertyFailText'] = $check.PropertyFailText
        }
        $evaluation = Get-TenantSettingEvaluation @evaluationParams
    }

    $settingParams = @{
        Category         = $check.Category
        Setting          = $check.Setting
        CurrentValue     = $evaluation.CurrentValue
        RecommendedValue = $recommended
        Status           = $evaluation.Status
        CheckId          = $check.CheckId
        Remediation      = "Fabric admin portal > Tenant settings > $($check.Group) > $($check.Title) > $recommended"
    }
    Add-Setting @settingParams
}

# ─── Output ──────────────────────────────────────────────────────
Export-SecurityConfigReport -Settings $settings -OutputPath $OutputPath -ServiceLabel 'Power BI'

# T-0937: emit the outcome for an in-process run, and write it beside the CSV for
# an isolated child-process run (the orchestrator reads and removes that file).
if ($collectorOutcome) {
    if ($OutputPath) {
        $collectorOutcome | ConvertTo-Json -Compress | Set-Content -LiteralPath "$OutputPath.status.json" -Encoding UTF8
    }
    $collectorOutcome
}
