$script:RemediationLicensingOverlayPath = Join-Path -Path $PSScriptRoot -ChildPath '../controls/licensing-overlay.json'
$script:RemediationLicensingOverlayCache = @{}

function Get-RemediationRequiredServicePlan {
    <#
    .SYNOPSIS
        Returns the service plans a check needs, from licensing-overlay.json.
    .DESCRIPTION
        The overlay maps each licence-gated check to the service plan names
        that must be active in the tenant (any one of them). A check that is
        not in the overlay runs on every tenant, whatever its registry
        licensing.minimum says: that is the overlay's own rule, and the one
        the assessment applies.
    .PARAMETER CheckId
        The finding CheckId, with or without the sub-number suffix.
    .PARAMETER OverlayPath
        Path to licensing-overlay.json. Defaults to the module's copy.
    .OUTPUTS
        [string[]] of service plan names; empty when the check is not gated.
    .EXAMPLE
        Get-RemediationRequiredServicePlan -CheckId 'ENTRA-PIM-001.1'
    #>
    [CmdletBinding()]
    [OutputType([string[]])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$CheckId,

        [Parameter()]
        [string]$OverlayPath
    )

    $registryKey = $CheckId -replace '\.\d+$', ''
    if (-not $OverlayPath) { $OverlayPath = $script:RemediationLicensingOverlayPath }
    $OverlayPath = [System.IO.Path]::GetFullPath($OverlayPath)

    if (-not $script:RemediationLicensingOverlayCache.ContainsKey($OverlayPath)) {
        $map = @{}
        if (Test-Path -LiteralPath $OverlayPath -PathType Leaf) {
            $raw = Get-Content -LiteralPath $OverlayPath -Raw | ConvertFrom-Json
            if ($null -ne $raw.PSObject.Properties['checks']) {
                foreach ($property in $raw.checks.PSObject.Properties) {
                    $map[$property.Name] = @($property.Value | ForEach-Object { [string]$_ } | Where-Object { $_ })
                }
            }
        }
        $script:RemediationLicensingOverlayCache[$OverlayPath] = $map
    }

    $overlay = $script:RemediationLicensingOverlayCache[$OverlayPath]
    if ($overlay.ContainsKey($registryKey)) { return @($overlay[$registryKey]) }
    return @()
}

function Get-RemediationTenantServicePlan {
    <#
    .SYNOPSIS
        Reads the service plans active in the connected tenant.
    .DESCRIPTION
        Lists the tenant's subscribed SKUs through the existing Microsoft
        Graph session and returns the names of the service plans that are
        provisioned, the same rule Resolve-TenantLicenses uses for the
        assessment. Returns $null when the plans cannot be read (no session,
        or the identity lacks Organization.Read.All): unknown is not the same
        as unlicensed, and the gate does not block on unknown.
    .OUTPUTS
        [string[]] of service plan names, or $null when they cannot be read.
    .EXAMPLE
        $plans = Get-RemediationTenantServicePlan
    #>
    [CmdletBinding()]
    [OutputType([string[]])]
    param()

    try {
        $names = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
        $uri = '/v1.0/subscribedSkus?$select=skuPartNumber,capabilityStatus,consumedUnits,appliesTo,servicePlans'
        $response = Invoke-MgGraphRequest -Method GET -Uri $uri -OutputType HashTable -ErrorAction Stop
        foreach ($sku in @($response['value'])) {
            if ($null -eq $sku) { continue }
            $capStatus = if ($sku -is [System.Collections.IDictionary] -and $sku.Contains('capabilityStatus')) { [string]$sku['capabilityStatus'] } else { '' }
            if (-not [string]::IsNullOrWhiteSpace($capStatus) -and $capStatus -notin @('Enabled', 'Warning')) { continue }
            $appliesTo = if ($sku -is [System.Collections.IDictionary] -and $sku.Contains('appliesTo')) { [string]$sku['appliesTo'] } else { '' }
            if ($sku -is [System.Collections.IDictionary] -and $sku.Contains('consumedUnits') -and $null -ne $sku['consumedUnits'] -and [int]$sku['consumedUnits'] -le 0 -and $appliesTo -ne 'Company') { continue }
            foreach ($plan in @($sku['servicePlans'])) {
                if ([string]$plan['provisioningStatus'] -eq 'Success') { $null = $names.Add([string]$plan['servicePlanName']) }
            }
        }
        return , @($names)
    }
    catch {
        Write-Verbose "Tenant service plans could not be read; the licence gate is not evaluated: $($_.Exception.Message)"
        return $null
    }
}

function Test-RemediationGate {
    <#
    .SYNOPSIS
        Evaluates the six remediation preconditions for one automated action.
    .DESCRIPTION
        Implements EPIC-006 SPEC.md section 4.1 step 5 and section 7 plus
        06-remediation.md section 4: every automated action passes six gates
        and records the unmet reason. RBAC and tenant-scope failures are
        rejections (HTTP 403); the remaining unmet gates are skips with a
        distinct reason. Gates evaluate in rejection-first order
        (RBAC, scope) then license, service, read-only, allowlist.

        The caller context (permissions + tenant scope) is passed in from the
        BFF, which owns the RBAC seam (T-0013); this function only intersects
        and never widens. The CheckId is stripped to the registry key exactly
        like Resolve-Remediation (T-0102). License inputs come from
        licensing-overlay.json / registry licensing.minimum via
        Resolve-Remediation; allowlist membership comes from
        Get-RemediationAllowlist (load-only config).
    .PARAMETER CheckId
        The finding CheckId, with or without the sub-number suffix.
    .PARAMETER TenantId
        Target tenant for the action. Compared against the caller scope.
    .PARAMETER CallerContext
        Caller shape from the BFF: Permissions (string array, must contain
        RequiredPermission) and TenantScope (has All [bool] plus TenantIds
        [string array], mirroring the T-0013 TenantScope).
    .PARAMETER LicenseMinimum
        Registry licensing.minimum for the check (E3, E5, or empty).
    .PARAMETER RequiredServicePlans
        Service plan names the check needs. Omit it to have the gate read them
        from licensing-overlay.json; a check with none there is not
        licence-gated.
    .PARAMETER TenantServicePlans
        Service plan names active in the target tenant
        (Get-RemediationTenantServicePlan). Omit it when they are not known,
        for example while planning without a tenant session: the licence gate
        is then not evaluated, because unknown is not unlicensed. An explicit
        empty list means the tenant has none.
    .PARAMETER ServiceAvailable
        Whether the backing service for the check section is connected.
    .PARAMETER TenantReadOnly
        Tenant or global read-only flag.
    .PARAMETER RequiredPermission
        Permission the caller must hold. Defaults to remediation.apply.
    .PARAMETER AllowlistPath
        Path to the admin-managed allowlist file. Used unless
        AllowlistCheckIds is supplied.
    .PARAMETER AllowlistCheckIds
        Explicit allowlist membership for callers (tests, workers) that
        already resolved the file via Get-RemediationAllowlist.
    .PARAMETER Actor
        Optional caller identity recorded on the audit record.
    .OUTPUTS
        [PSCustomObject] with CheckId, RegistryKey, TenantId, Decision
        (planned, skipped, rejected), Reason, StatusCode, Allowlisted, and
        AuditRecord (every decision, including the allowlist result).
    .EXAMPLE
        Test-RemediationGate -CheckId 'COMPLIANCE-AUDIT-001.1' -TenantId 'tenant-a' -CallerContext @{ Permissions = @('remediation.apply'); TenantScope = @{ All = $true; TenantIds = @() } } -LicenseMinimum 'E3' -AllowlistCheckIds @('COMPLIANCE-AUDIT-001')
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory, ValueFromPipeline, ValueFromPipelineByPropertyName)]
        [ValidateNotNullOrEmpty()]
        [string]$CheckId,

        [Parameter()]
        [string]$TenantId,

        [Parameter()]
        [object]$CallerContext,

        [Parameter()]
        [string]$LicenseMinimum,

        [Parameter()]
        [string[]]$RequiredServicePlans,

        [Parameter()]
        [string[]]$TenantServicePlans,

        [Parameter()]
        [bool]$ServiceAvailable = $true,

        [Parameter()]
        [bool]$TenantReadOnly = $false,

        [Parameter()]
        [string]$RequiredPermission = 'remediation.apply',

        [Parameter()]
        [string]$AllowlistPath,

        [Parameter()]
        [string[]]$AllowlistCheckIds,

        [Parameter()]
        [string]$Actor
    )

    process {
        $registryKey = $CheckId -replace '\.\d+$', ''

        $decision = 'planned'
        $reason = $null
        $statusCode = 200

        $callerPermissions = @()
        $scopeAll = $false
        $scopeTenantIds = @()
        if ($null -ne $CallerContext) {
            $rawPermissions = $CallerContext.Permissions
            if ($null -eq $rawPermissions) { $rawPermissions = $CallerContext.permissions }
            if ($null -ne $rawPermissions) { $callerPermissions = @($rawPermissions | ForEach-Object { [string]$_ }) }
            $scope = $CallerContext.TenantScope
            if ($null -eq $scope) { $scope = $CallerContext.tenantScope }
            if ($null -eq $scope) { $scope = $CallerContext.Scope }
            if ($null -ne $scope) {
                if ($null -ne $scope.All) { $scopeAll = [bool]$scope.All }
                elseif ($null -ne $scope.all) { $scopeAll = [bool]$scope.all }
                $rawIds = $scope.TenantIds
                if ($null -eq $rawIds) { $rawIds = $scope.tenantIds }
                if ($null -ne $rawIds) { $scopeTenantIds = @($rawIds | ForEach-Object { [string]$_ }) }
            }
        }

        if ($callerPermissions -notcontains $RequiredPermission) {
            $decision = 'rejected'
            $reason = 'rbac-denied'
            $statusCode = 403
        }
        elseif (-not [string]::IsNullOrWhiteSpace($TenantId)) {
            $inScope = $scopeAll -or ($scopeTenantIds -contains $TenantId)
            if (-not $inScope) {
                $decision = 'rejected'
                $reason = 'tenant-out-of-scope'
                $statusCode = 403
            }
        }

        if ($decision -eq 'planned') {
            # The plans a check needs come from the overlay unless the caller names them.
            # A check with none there runs on every tenant; registry licensing.minimum
            # alone does not gate it (the overlay's rule, and the assessment's).
            if ($PSBoundParameters.ContainsKey('RequiredServicePlans') -and $null -ne $RequiredServicePlans) {
                $overlayPlans = @($RequiredServicePlans | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
            }
            else {
                $overlayPlans = @(Get-RemediationRequiredServicePlan -CheckId $registryKey)
            }
            # Tenant plans that were not supplied are unknown, not empty: the gate cannot
            # say the tenant is unlicensed, so it does not block. The apply worker and the
            # validation harness read the plans from the tenant and do supply them.
            $tenantPlansKnown = $PSBoundParameters.ContainsKey('TenantServicePlans') -and $null -ne $TenantServicePlans
            if ($tenantPlansKnown -and $overlayPlans.Count -gt 0) {
                $tenantPlans = @($TenantServicePlans | ForEach-Object { [string]$_ })
                $matched = @($overlayPlans | Where-Object { $tenantPlans -contains $_ })
                if ($matched.Count -eq 0) {
                    $decision = 'skipped'
                    $reason = 'license-missing'
                }
            }
        }

        if ($decision -eq 'planned' -and -not $ServiceAvailable) {
            $decision = 'skipped'
            $reason = 'service-unavailable'
        }

        if ($decision -eq 'planned' -and $TenantReadOnly) {
            $decision = 'skipped'
            $reason = 'tenant-readonly'
        }

        $allowlisted = $null
        $allowlistAudit = $null
        if ($decision -eq 'planned' -or $true) {
            if ($null -ne $AllowlistCheckIds) {
                $allowlisted = [bool]($AllowlistCheckIds -contains $registryKey)
            }
            else {
                $allowlistCommand = Get-Command -Name Get-RemediationAllowlist -ErrorAction SilentlyContinue
                if ($null -ne $allowlistCommand) {
                    $allowlistParams = @{ CheckId = $CheckId }
                    if (-not [string]::IsNullOrWhiteSpace($AllowlistPath)) { $allowlistParams['AllowlistPath'] = $AllowlistPath }
                    if (-not [string]::IsNullOrWhiteSpace($Actor)) { $allowlistParams['Actor'] = $Actor }
                    $allowlistResult = Get-RemediationAllowlist @allowlistParams
                    $allowlisted = [bool]$allowlistResult.IsAllowlisted
                    $allowlistAudit = $allowlistResult.AuditRecord
                }
                else {
                    $allowlistScript = Join-Path -Path $PSScriptRoot -ChildPath 'Get-RemediationAllowlist.ps1'
                    if (Test-Path -Path $allowlistScript -PathType Leaf) {
                        . $allowlistScript
                        $allowlistParams = @{ CheckId = $CheckId }
                        if (-not [string]::IsNullOrWhiteSpace($AllowlistPath)) { $allowlistParams['AllowlistPath'] = $AllowlistPath }
                        if (-not [string]::IsNullOrWhiteSpace($Actor)) { $allowlistParams['Actor'] = $Actor }
                        $allowlistResult = Get-RemediationAllowlist @allowlistParams
                        $allowlisted = [bool]$allowlistResult.IsAllowlisted
                        $allowlistAudit = $allowlistResult.AuditRecord
                    }
                }
            }
        }

        if ($decision -eq 'planned' -and $null -ne $allowlisted -and -not $allowlisted) {
            $decision = 'skipped'
            $reason = 'not-allowlisted'
        }

        $auditRecord = [PSCustomObject]@{
            EvaluatedAt     = (Get-Date).ToUniversalTime().ToString('o')
            Actor           = $Actor
            CheckId         = $CheckId
            RegistryKey     = $registryKey
            TenantId        = $TenantId
            Decision        = $decision
            Reason          = $reason
            StatusCode      = $statusCode
            Allowlisted     = $allowlisted
            AllowlistAccess = $allowlistAudit
        }

        [PSCustomObject]@{
            CheckId     = $CheckId
            RegistryKey = $registryKey
            TenantId    = $TenantId
            Decision    = $decision
            Reason      = $reason
            StatusCode  = $statusCode
            Allowlisted = $allowlisted
            AuditRecord = $auditRecord
        }
    }
}
