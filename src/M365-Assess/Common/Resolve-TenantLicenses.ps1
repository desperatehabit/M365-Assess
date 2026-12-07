function Resolve-TenantLicenses {
    <#
    .SYNOPSIS
        Resolves the active service plans for the connected tenant.
    .DESCRIPTION
        Queries Get-MgSubscribedSku and extracts unique ServicePlanName values
        where ProvisioningStatus is 'Success' from active, assigned SKUs.
        User-assignable SKUs with 0 consumed units (unassigned seats) are
        excluded from ActiveServicePlans and recorded in UnassignedSkus so
        unassigned single-seat add-ons do not falsely unlock E5 checks.
        Returns a hashtable with HashSets for O(1) lookup, used by
        Initialize-CheckProgress and Power BI license gating.
    .EXAMPLE
        $licenses = Resolve-TenantLicenses
        $licenses.ActiveServicePlans.Contains('AAD_PREMIUM_P2')
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param()

    $activePlans = [System.Collections.Generic.HashSet[string]]::new(
        [System.StringComparer]::OrdinalIgnoreCase
    )
    $skuPartNumbers = [System.Collections.Generic.HashSet[string]]::new(
        [System.StringComparer]::OrdinalIgnoreCase
    )
    $unassignedSkus = [System.Collections.Generic.HashSet[string]]::new(
        [System.StringComparer]::OrdinalIgnoreCase
    )

    try {
        Write-Verbose "Resolving tenant license service plans..."
        $skus = Get-MgSubscribedSku -All -ErrorAction Stop

        foreach ($sku in $skus) {
            if ($null -eq $sku) { continue }

            $capProp = $sku.PSObject.Properties['CapabilityStatus']
            if ($capProp -and -not [string]::IsNullOrWhiteSpace([string]$capProp.Value)) {
                $capStatus = [string]$capProp.Value
                if ($capStatus -notin @('Enabled', 'Warning')) {
                    Write-Verbose "Skipping inactive SKU '$($sku.SkuPartNumber)' (CapabilityStatus: $capStatus)."
                    continue
                }
            }

            $consumedProp = $sku.PSObject.Properties['ConsumedUnits']
            $appliesToProp = $sku.PSObject.Properties['AppliesTo']
            $appliesTo = if ($appliesToProp) { [string]$appliesToProp.Value } else { '' }
            if ($consumedProp -and $null -ne $consumedProp.Value -and [int]$consumedProp.Value -le 0 -and $appliesTo -ne 'Company') {
                if ($sku.SkuPartNumber) {
                    $null = $unassignedSkus.Add([string]$sku.SkuPartNumber)
                }
                Write-Verbose "Skipping unassigned SKU '$($sku.SkuPartNumber)' (ConsumedUnits: $($consumedProp.Value))."
                continue
            }

            if ($sku.SkuPartNumber) {
                $null = $skuPartNumbers.Add([string]$sku.SkuPartNumber)
            }

            foreach ($plan in $sku.ServicePlans) {
                if ($plan.ProvisioningStatus -eq 'Success') {
                    $null = $activePlans.Add($plan.ServicePlanName)
                }
            }
        }

        Write-Verbose "Resolved $($activePlans.Count) active service plans from $($skuPartNumbers.Count) assigned SKUs ($($unassignedSkus.Count) unassigned SKUs skipped)."
    }
    catch {
        Write-Warning "Could not resolve tenant licenses: $_. License-aware gating disabled."
    }

    return @{
        ActiveServicePlans = $activePlans
        SkuPartNumbers     = $skuPartNumbers
        UnassignedSkus     = $unassignedSkus
    }
}

function Test-PowerBILicensed {
    <#
    .SYNOPSIS
        Determines whether the resolved tenant licenses include Power BI or Microsoft Fabric.
    .DESCRIPTION
        Checks ActiveServicePlans and SkuPartNumbers returned by Resolve-TenantLicenses
        for Power BI (BI_AZURE_*, POWER_BI_*, PBI_*) or Microsoft Fabric (FABRIC_*)
        entitlements. Returns $true (fail-open) when TenantLicenses is null or empty
        so runs without Graph license resolution still evaluate Power BI.
    .PARAMETER TenantLicenses
        Hashtable returned by Resolve-TenantLicenses.
    .EXAMPLE
        $licenses = Resolve-TenantLicenses
        Test-PowerBILicensed -TenantLicenses $licenses
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter()]
        [hashtable]$TenantLicenses
    )

    if (-not $TenantLicenses) {
        return $true
    }

    $plans = $TenantLicenses['ActiveServicePlans']
    $skus = $TenantLicenses['SkuPartNumbers']
    $hasResolvedData = ($plans -and $plans.Count -gt 0) -or ($skus -and $skus.Count -gt 0)
    if (-not $hasResolvedData) {
        return $true
    }

    $powerBiPattern = '^(BI_AZURE_|POWER_BI_|PBI_|FABRIC_)'
    if ($plans) {
        foreach ($plan in $plans) {
            if ($plan -match $powerBiPattern) {
                return $true
            }
        }
    }
    if ($skus) {
        foreach ($sku in $skus) {
            if ($sku -match $powerBiPattern) {
                return $true
            }
        }
    }

    return $false
}
