<#
.SYNOPSIS
    Evaluates Intune/Endpoint Manager security settings against CIS requirements.
.DESCRIPTION
    Checks device compliance and enrollment configurations for proper security
    posture. Produces pass/fail verdicts via Add-Setting for each control.

    Requires an active Microsoft Graph connection with DeviceManagementConfiguration
    permissions.
.PARAMETER OutputPath
    Optional path to export results as CSV. If not specified, results are returned to the pipeline.
.EXAMPLE
    PS> . .\Common\Connect-Service.ps1
    PS> Connect-Service -Service Graph
    PS> .\Intune\Get-IntuneSecurityConfig.ps1

    Displays Intune security evaluation results.
.EXAMPLE
    PS> .\Intune\Get-IntuneSecurityConfig.ps1 -OutputPath '.\intune-security-config.csv'

    Exports the Intune evaluation to CSV.
.NOTES
    Author:  Daren9m
    Settings checked are aligned with CIS Microsoft 365 Foundations Benchmark v6.0.1 recommendations.
#>
[CmdletBinding()]
param(
    [Parameter()]
    [ValidateNotNullOrEmpty()]
    [string]$OutputPath
)

# Stop on errors: API failures should halt this collector rather than produce partial results.
$ErrorActionPreference = 'Stop'

# Load shared security-config helpers
$_scriptDir = if ($MyInvocation.MyCommand.Path) { Split-Path -Parent $MyInvocation.MyCommand.Path } else { $PSScriptRoot }
. (Join-Path -Path $_scriptDir -ChildPath '..\Common\SecurityConfigHelper.ps1')

$ctx = Initialize-SecurityConfig
$settings = $ctx.Settings


# ------------------------------------------------------------------
# 1. Device Compliance - Non-compliant default (CIS 4.1)
# ------------------------------------------------------------------
try {
    Write-Verbose "Checking device compliance default action..."
    $graphParams = @{
        Method      = 'GET'
        Uri         = '/beta/deviceManagement/settings'
        ErrorAction = 'Stop'
    }
    $complianceSettings = Invoke-MgGraphRequest @graphParams

    # secureByDefault is the "Mark devices with no compliance policy assigned as: Not compliant"
    # toggle (CIS 4.1). The check-in threshold is reported alongside it as a secondary signal.
    $secureByDefault  = $complianceSettings['secureByDefault']
    $markNonCompliant = $complianceSettings['deviceComplianceCheckinThresholdDays']
    $thresholdText    = if ($null -ne $markNonCompliant) { "$markNonCompliant days" } else { 'not reported' }

    if ($null -ne $secureByDefault) {
        $status = if ($secureByDefault -ne $true) { 'Fail' }
                  elseif ($null -ne $markNonCompliant -and [int]$markNonCompliant -gt 30) { 'Warning' }
                  else { 'Pass' }
        $currentValue = if ($secureByDefault -eq $true) { 'Not compliant' } else { 'Compliant' }
        $settingParams = @{
            Category           = 'Device Compliance'
            Setting            = 'Non-Compliant Default Threshold'
            CurrentValue       = "Devices with no policy marked: $currentValue (check-in threshold: $thresholdText)"
            RecommendedValue   = 'Devices without policy marked non-compliant'
            Status             = $status
            CheckId            = 'INTUNE-COMPLIANCE-001'
            Remediation        = 'Intune admin center > Devices > Compliance > Compliance policy settings > Mark devices with no compliance policy assigned as > Not compliant. Keep the compliance status validity period at 30 days or less.'
            # D1 #785 -- structured evidence
            ObservedValue      = "secureByDefault=$secureByDefault; deviceComplianceCheckinThresholdDays=$markNonCompliant"
            ExpectedValue      = 'secureByDefault=True; deviceComplianceCheckinThresholdDays<=30'
            EvidenceSource     = '/deviceManagement/settings'
            CollectionMethod   = 'Direct'
            PermissionRequired = 'DeviceManagementConfiguration.Read.All'
            Confidence         = 1.0
        }
        Add-Setting @settingParams
    }
    else {
        $settingParams = @{
            Category         = 'Device Compliance'
            Setting          = 'Non-Compliant Default Threshold'
            CurrentValue     = "secureByDefault not reported (check-in threshold: $thresholdText)"
            RecommendedValue = 'Devices without policy marked non-compliant'
            Status           = 'Review'
            CheckId          = 'INTUNE-COMPLIANCE-001'
            Remediation      = 'Intune admin center > Devices > Compliance > Compliance policy settings > verify non-compliant default.'
        }
        Add-Setting @settingParams
    }
}
catch {
    if ($_.Exception.Message -match '403|Forbidden|Authorization') {
        $settingParams = @{
            Category         = 'Device Compliance'
            Setting          = 'Non-Compliant Default Threshold'
            CurrentValue     = 'Insufficient permissions or license (Intune required)'
            RecommendedValue = 'Devices without policy marked non-compliant'
            Status           = 'Review'
            CheckId          = 'INTUNE-COMPLIANCE-001'
            Remediation      = 'This check requires Intune license and DeviceManagementConfiguration.Read.All permission.'
        }
        Add-Setting @settingParams
    }
    else {
        Write-Warning "Could not check device compliance settings: $_"
    }
}

# ------------------------------------------------------------------
# 2. Device Enrollment Restrictions (CIS 4.2)
# ------------------------------------------------------------------
try {
    Write-Verbose "Checking device enrollment restrictions..."
    $graphParams = @{
        Method      = 'GET'
        Uri         = '/beta/deviceManagement/deviceEnrollmentConfigurations'
        ErrorAction = 'Stop'
    }
    $enrollConfigs = Invoke-MgGraphRequest @graphParams

    $enrollConfigList = if ($enrollConfigs -and $enrollConfigs['value']) { @($enrollConfigs['value']) } else { @() }
    $platformRestrictions = $enrollConfigList | Where-Object {
        $_['@odata.type'] -eq '#microsoft.graph.deviceEnrollmentPlatformRestrictionsConfiguration'
    }

    if ($platformRestrictions) {
        # Check if personal devices are blocked on major platforms
        $personalBlocked = $true
        foreach ($restriction in $platformRestrictions) {
            $platforms = @('iosRestriction', 'androidRestriction', 'windowsRestriction')
            foreach ($platform in $platforms) {
                $config = $restriction[$platform]
                if ($config -and $config['personalDeviceEnrollmentBlocked'] -ne $true) {
                    $personalBlocked = $false
                }
            }
        }

        $settingParams = @{
            Category         = 'Device Enrollment'
            Setting          = 'Personal Device Enrollment Blocked'
            CurrentValue     = if ($personalBlocked) { 'Blocked on all platforms' } else { 'Allowed on some platforms' }
            RecommendedValue = 'Block personal device enrollment'
            Status           = if ($personalBlocked) { 'Pass' } else { 'Fail' }
            CheckId          = 'INTUNE-ENROLL-001'
            Remediation      = 'Intune admin center > Devices > Enrollment > Device platform restrictions > Edit default policy > Block personally owned devices for each platform.'
        }
        Add-Setting @settingParams
    }
    else {
        $settingParams = @{
            Category         = 'Device Enrollment'
            Setting          = 'Personal Device Enrollment Blocked'
            CurrentValue     = 'No platform restriction policies found'
            RecommendedValue = 'Block personal device enrollment'
            Status           = 'Fail'
            CheckId          = 'INTUNE-ENROLL-001'
            Remediation      = 'Configure device enrollment restrictions. Intune admin center > Devices > Enrollment > Device platform restrictions > Create platform restriction.'
        }
        Add-Setting @settingParams
    }

    # ------------------------------------------------------------------
    # 3. Default device limit restriction (same response as section 2)
    # ------------------------------------------------------------------
    # The default restriction applies to every user and has priority 0;
    # restrictions an administrator adds are numbered from 1.
    $defaultLimit = $enrollConfigList |
        Where-Object { $_['@odata.type'] -eq '#microsoft.graph.deviceEnrollmentLimitConfiguration' } |
        Sort-Object -Property { [int]$_['priority'] } | Select-Object -First 1
    $limitRemediation = 'Intune admin center > Devices > Enrollment > Device limit restrictions > Default > Properties > Device limit: 5 or fewer.'

    if ($defaultLimit -and $null -ne $defaultLimit['limit']) {
        $limit = [int]$defaultLimit['limit']
        $settingParams = @{
            Category           = 'Device Enrollment'
            Setting            = 'Default Device Enrollment Limit'
            CurrentValue       = "$limit devices per user"
            RecommendedValue   = '5 devices per user or fewer'
            Status             = if ($limit -le 5) { 'Pass' } else { 'Warning' }
            CheckId            = 'INTUNE-ENROLLMENT-001'
            Remediation        = $limitRemediation
            ObservedValue      = "limit=$limit"
            ExpectedValue      = 'limit<=5'
            EvidenceSource     = '/deviceManagement/deviceEnrollmentConfigurations'
            CollectionMethod   = 'Direct'
            PermissionRequired = 'DeviceManagementConfiguration.Read.All'
            Confidence         = 1.0
        }
        Add-Setting @settingParams
    }
    else {
        $settingParams = @{
            Category         = 'Device Enrollment'
            Setting          = 'Default Device Enrollment Limit'
            CurrentValue     = 'No device limit restriction returned'
            RecommendedValue = '5 devices per user or fewer'
            Status           = 'Review'
            CheckId          = 'INTUNE-ENROLLMENT-001'
            Remediation      = $limitRemediation
        }
        Add-Setting @settingParams
    }
}
catch {
    if ($_.Exception.Message -match '403|Forbidden|Authorization') {
        $settingParams = @{
            Category         = 'Device Enrollment'
            Setting          = 'Personal Device Enrollment Blocked'
            CurrentValue     = 'Insufficient permissions or license (Intune required)'
            RecommendedValue = 'Block personal device enrollment'
            Status           = 'Review'
            CheckId          = 'INTUNE-ENROLL-001'
            Remediation      = 'This check requires Intune license and DeviceManagementConfiguration.Read.All permission.'
        }
        Add-Setting @settingParams
        $settingParams = @{
            Category         = 'Device Enrollment'
            Setting          = 'Default Device Enrollment Limit'
            CurrentValue     = 'Insufficient permissions or license (Intune required)'
            RecommendedValue = '5 devices per user or fewer'
            Status           = 'Review'
            CheckId          = 'INTUNE-ENROLLMENT-001'
            Remediation      = 'This check requires Intune license and DeviceManagementConfiguration.Read.All permission.'
        }
        Add-Setting @settingParams
    }
    else {
        Write-Warning "Could not check device enrollment restrictions: $_"
    }
}

# Reads every page of an Intune collection. A script block, not a function, so
# nothing is added to the caller's scope when this collector is dot-sourced.
$readIntuneCollection = {
    param([string]$Uri)
    $items = [System.Collections.Generic.List[object]]::new()
    $next = $Uri
    while ($next) {
        $page = Invoke-MgGraphRequest -Method GET -Uri $next -ErrorAction Stop
        if ($page -and $page['value']) { foreach ($item in @($page['value'])) { $items.Add($item) } }
        $next = if ($page) { $page['@odata.nextLink'] } else { $null }
    }
    , $items.ToArray()
}
# A policy counts as assigned when it has at least one assignment. The filter
# keeps a missing or null assignments property from counting as one.
$isAssigned = { param($Policy) @($Policy['assignments'] | Where-Object { $null -ne $_ }).Count -gt 0 }

# ------------------------------------------------------------------
# 4. Windows compliance policy baseline
# ------------------------------------------------------------------
$baselineRecommended = 'An assigned Windows compliance policy that requires BitLocker and Secure Boot'
$baselineRemediation = 'Intune admin center > Devices > Compliance > Create policy > Windows 10 and later > Device Health: require BitLocker and Secure Boot. Assign the policy.'
try {
    Write-Verbose "Checking Windows compliance policies..."
    $compliancePolicies = & $readIntuneCollection '/beta/deviceManagement/deviceCompliancePolicies?$expand=assignments'
    $windowsPolicies = @($compliancePolicies | Where-Object { $_['@odata.type'] -eq '#microsoft.graph.windows10CompliancePolicy' })
    $baselinePolicies = @($windowsPolicies | Where-Object { $_['bitLockerEnabled'] -eq $true -and $_['secureBootEnabled'] -eq $true })
    $assignedBaselines = @($baselinePolicies | Where-Object { & $isAssigned $_ })

    $baselineStatus = 'Fail'
    $baselineValue = 'No Windows compliance policy found'
    if ($assignedBaselines.Count -gt 0) {
        $baselineStatus = 'Pass'
        $baselineValue = "Assigned: $(@($assignedBaselines | ForEach-Object { $_['displayName'] }) -join ', ')"
    }
    elseif ($baselinePolicies.Count -gt 0) {
        $baselineValue = "Not assigned: $(@($baselinePolicies | ForEach-Object { $_['displayName'] }) -join ', ')"
    }
    elseif ($windowsPolicies.Count -gt 0) {
        $baselineValue = "$($windowsPolicies.Count) Windows compliance policies, none requires both BitLocker and Secure Boot"
    }

    $settingParams = @{
        Category           = 'Device Compliance'
        Setting            = 'Windows Compliance Policy Baseline'
        CurrentValue       = $baselineValue
        RecommendedValue   = $baselineRecommended
        Status             = $baselineStatus
        CheckId            = 'INTUNE-SECURITY-001'
        Remediation        = $baselineRemediation
        ObservedValue      = "windowsPolicies=$($windowsPolicies.Count); withBitLockerAndSecureBoot=$($baselinePolicies.Count); assigned=$($assignedBaselines.Count)"
        ExpectedValue      = 'assigned>=1'
        EvidenceSource     = '/deviceManagement/deviceCompliancePolicies'
        CollectionMethod   = 'Direct'
        PermissionRequired = 'DeviceManagementConfiguration.Read.All'
        Confidence         = 1.0
    }
    Add-Setting @settingParams
}
catch {
    if ($_.Exception.Message -match '403|Forbidden|Authorization') {
        $settingParams = @{
            Category         = 'Device Compliance'
            Setting          = 'Windows Compliance Policy Baseline'
            CurrentValue     = 'Insufficient permissions or license (Intune required)'
            RecommendedValue = $baselineRecommended
            Status           = 'Review'
            CheckId          = 'INTUNE-SECURITY-001'
            Remediation      = 'This check requires Intune license and DeviceManagementConfiguration.Read.All permission.'
        }
        Add-Setting @settingParams
    }
    else {
        Write-Warning "Could not check Windows compliance policies: $_"
    }
}

# ------------------------------------------------------------------
# 5. Windows Update ring
# ------------------------------------------------------------------
$ringRecommended = 'An assigned Windows Update ring that defers quality updates 7 days or fewer'
$ringRemediation = 'Intune admin center > Devices > Windows updates > Update rings > Create profile. Set the quality update deferral to 7 days or fewer and assign the ring.'
try {
    Write-Verbose "Checking Windows Update rings..."
    $updateRings = & $readIntuneCollection "/beta/deviceManagement/deviceConfigurations?`$filter=isof('microsoft.graph.windowsUpdateForBusinessConfiguration')&`$expand=assignments"
    # The filter is repeated here so a tenant that ignores it still grades only update rings.
    $updateRings = @($updateRings | Where-Object { $_['@odata.type'] -eq '#microsoft.graph.windowsUpdateForBusinessConfiguration' })
    $assignedRings = @($updateRings | Where-Object { & $isAssigned $_ })
    $promptRings = @($assignedRings | Where-Object { [int]$_['qualityUpdatesDeferralPeriodInDays'] -le 7 })

    $ringStatus = 'Fail'
    $ringValue = 'No Windows Update ring found'
    if ($promptRings.Count -gt 0) {
        $ringStatus = 'Pass'
        $ringValue = "Assigned: $(@($promptRings | ForEach-Object { "$($_['displayName']) (quality deferral $([int]$_['qualityUpdatesDeferralPeriodInDays']) days)" }) -join ', ')"
    }
    elseif ($assignedRings.Count -gt 0) {
        $ringStatus = 'Warning'
        $ringValue = "Assigned rings defer quality updates more than 7 days: $(@($assignedRings | ForEach-Object { "$($_['displayName']) ($([int]$_['qualityUpdatesDeferralPeriodInDays']) days)" }) -join ', ')"
    }
    elseif ($updateRings.Count -gt 0) {
        $ringValue = "Not assigned: $(@($updateRings | ForEach-Object { $_['displayName'] }) -join ', ')"
    }

    $settingParams = @{
        Category           = 'Device Updates'
        Setting            = 'Windows Update Ring'
        CurrentValue       = $ringValue
        RecommendedValue   = $ringRecommended
        Status             = $ringStatus
        CheckId            = 'INTUNE-UPDATE-001'
        Remediation        = $ringRemediation
        ObservedValue      = "updateRings=$($updateRings.Count); assigned=$($assignedRings.Count); assignedWithQualityDeferralAtMost7Days=$($promptRings.Count)"
        ExpectedValue      = 'assignedWithQualityDeferralAtMost7Days>=1'
        EvidenceSource     = '/deviceManagement/deviceConfigurations'
        CollectionMethod   = 'Direct'
        PermissionRequired = 'DeviceManagementConfiguration.Read.All'
        Confidence         = 1.0
    }
    Add-Setting @settingParams
}
catch {
    if ($_.Exception.Message -match '403|Forbidden|Authorization') {
        $settingParams = @{
            Category         = 'Device Updates'
            Setting          = 'Windows Update Ring'
            CurrentValue     = 'Insufficient permissions or license (Intune required)'
            RecommendedValue = $ringRecommended
            Status           = 'Review'
            CheckId          = 'INTUNE-UPDATE-001'
            Remediation      = 'This check requires Intune license and DeviceManagementConfiguration.Read.All permission.'
        }
        Add-Setting @settingParams
    }
    else {
        Write-Warning "Could not check Windows Update rings: $_"
    }
}

# ------------------------------------------------------------------
# Output
# ------------------------------------------------------------------
Export-SecurityConfigReport -Settings $settings -OutputPath $OutputPath -ServiceLabel 'Intune'
