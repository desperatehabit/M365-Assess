BeforeAll {
    . "$PSScriptRoot/../../src/M365-Assess/Common/Resolve-TenantLicenses.ps1"
}

Describe 'Resolve-TenantLicenses' {
    Context 'when tenant has licensed SKUs with provisioned plans' {
        BeforeAll {
            Mock Get-MgSubscribedSku {
                return @(
                    [PSCustomObject]@{
                        SkuPartNumber = 'SPE_E5'
                        ServicePlans  = @(
                            [PSCustomObject]@{ ServicePlanName = 'AAD_PREMIUM_P2'; ProvisioningStatus = 'Success' }
                            [PSCustomObject]@{ ServicePlanName = 'INTUNE_A'; ProvisioningStatus = 'Success' }
                            [PSCustomObject]@{ ServicePlanName = 'DISABLED_PLAN'; ProvisioningStatus = 'Disabled' }
                        )
                    }
                    [PSCustomObject]@{
                        SkuPartNumber = 'EMS'
                        ServicePlans  = @(
                            [PSCustomObject]@{ ServicePlanName = 'MFA_PREMIUM'; ProvisioningStatus = 'Success' }
                        )
                    }
                )
            }
            $script:result = Resolve-TenantLicenses
        }

        It 'should return a hashtable' {
            $result | Should -BeOfType [hashtable]
        }

        It 'should contain ActiveServicePlans key' {
            $result.ContainsKey('ActiveServicePlans') | Should -Be $true
        }

        It 'should contain SkuPartNumbers key' {
            $result.ContainsKey('SkuPartNumbers') | Should -Be $true
        }

        It 'should include plans with Success provisioning status' {
            $result.ActiveServicePlans.Contains('AAD_PREMIUM_P2') | Should -Be $true
            $result.ActiveServicePlans.Contains('INTUNE_A') | Should -Be $true
            $result.ActiveServicePlans.Contains('MFA_PREMIUM') | Should -Be $true
        }

        It 'should exclude plans with non-Success provisioning status' {
            $result.ActiveServicePlans.Contains('DISABLED_PLAN') | Should -Be $false
        }

        It 'should include SKU part numbers' {
            $result.SkuPartNumbers.Contains('SPE_E5') | Should -Be $true
            $result.SkuPartNumbers.Contains('EMS') | Should -Be $true
        }
    }

    Context 'when case-insensitive lookup is used' {
        BeforeAll {
            Mock Get-MgSubscribedSku {
                return @(
                    [PSCustomObject]@{
                        SkuPartNumber = 'SPE_E5'
                        ServicePlans  = @(
                            [PSCustomObject]@{ ServicePlanName = 'AAD_PREMIUM_P2'; ProvisioningStatus = 'Success' }
                        )
                    }
                )
            }
            $script:result = Resolve-TenantLicenses
        }

        It 'should find plan using mixed case lookup' {
            $result.ActiveServicePlans.Contains('aad_premium_p2') | Should -Be $true
        }

        It 'should find SKU using mixed case lookup' {
            $result.SkuPartNumbers.Contains('spe_e5') | Should -Be $true
        }
    }

    Context 'when Get-MgSubscribedSku throws an exception' {
        BeforeAll {
            Mock Get-MgSubscribedSku { throw 'Graph connection error' }
            $script:result = Resolve-TenantLicenses
        }

        It 'should not throw -- returns empty result instead' {
            # The function should have returned without throwing
            $result | Should -Not -BeNullOrEmpty
        }

        It 'should return hashtable with ActiveServicePlans key' {
            $result.ContainsKey('ActiveServicePlans') | Should -Be $true
        }

        It 'should return empty ActiveServicePlans HashSet on exception' {
            $result.ActiveServicePlans.Count | Should -Be 0
        }

        It 'should return empty SkuPartNumbers HashSet on exception' {
            $result.SkuPartNumbers.Count | Should -Be 0
        }
    }

    Context 'when tenant has no licensed SKUs' {
        BeforeAll {
            Mock Get-MgSubscribedSku { return @() }
            $script:result = Resolve-TenantLicenses
        }

        It 'should return hashtable' {
            $result | Should -BeOfType [hashtable]
        }

        It 'should return empty ActiveServicePlans' {
            $result.ActiveServicePlans.Count | Should -Be 0
        }

        It 'should return empty SkuPartNumbers' {
            $result.SkuPartNumbers.Count | Should -Be 0
        }
    }

    Context 'when tenant has unassigned or suspended user SKUs' {
        BeforeAll {
            Mock Get-MgSubscribedSku {
                return @(
                    [PSCustomObject]@{
                        SkuPartNumber    = 'SPB'
                        CapabilityStatus = 'Enabled'
                        ConsumedUnits    = 30
                        AppliesTo        = 'User'
                        ServicePlans     = @(
                            [PSCustomObject]@{ ServicePlanName = 'AAD_PREMIUM'; ProvisioningStatus = 'Success' }
                            [PSCustomObject]@{ ServicePlanName = 'ATP_ENTERPRISE'; ProvisioningStatus = 'Success' }
                        )
                    }
                    [PSCustomObject]@{
                        SkuPartNumber    = 'AAD_PREMIUM_P2'
                        CapabilityStatus = 'Enabled'
                        ConsumedUnits    = 0
                        AppliesTo        = 'User'
                        ServicePlans     = @(
                            [PSCustomObject]@{ ServicePlanName = 'AAD_PREMIUM_P2'; ProvisioningStatus = 'Success' }
                        )
                    }
                    [PSCustomObject]@{
                        SkuPartNumber    = 'THREAT_INTELLIGENCE'
                        CapabilityStatus = 'Enabled'
                        ConsumedUnits    = 0
                        AppliesTo        = 'User'
                        ServicePlans     = @(
                            [PSCustomObject]@{ ServicePlanName = 'THREAT_INTELLIGENCE'; ProvisioningStatus = 'Success' }
                        )
                    }
                    [PSCustomObject]@{
                        SkuPartNumber    = 'SHAREPOINTSTORAGE'
                        CapabilityStatus = 'Enabled'
                        ConsumedUnits    = 0
                        AppliesTo        = 'Company'
                        ServicePlans     = @(
                            [PSCustomObject]@{ ServicePlanName = 'SHAREPOINTSTORAGE'; ProvisioningStatus = 'Success' }
                        )
                    }
                    [PSCustomObject]@{
                        SkuPartNumber    = 'SPE_E5'
                        CapabilityStatus = 'Suspended'
                        ConsumedUnits    = 5
                        AppliesTo        = 'User'
                        ServicePlans     = @(
                            [PSCustomObject]@{ ServicePlanName = 'LOCKBOX_ENTERPRISE'; ProvisioningStatus = 'Success' }
                        )
                    }
                )
            }
            $script:result = Resolve-TenantLicenses
        }

        It 'should exclude service plans from user SKUs with 0 consumed units' {
            $result.ActiveServicePlans.Contains('AAD_PREMIUM_P2') | Should -Be $false
            $result.ActiveServicePlans.Contains('THREAT_INTELLIGENCE') | Should -Be $false
        }

        It 'should record skipped unassigned SKUs in UnassignedSkus' {
            $result.UnassignedSkus.Contains('AAD_PREMIUM_P2') | Should -Be $true
            $result.UnassignedSkus.Contains('THREAT_INTELLIGENCE') | Should -Be $true
        }

        It 'should retain assigned active SKUs and company-scoped SKUs' {
            $result.ActiveServicePlans.Contains('AAD_PREMIUM') | Should -Be $true
            $result.ActiveServicePlans.Contains('ATP_ENTERPRISE') | Should -Be $true
            $result.ActiveServicePlans.Contains('SHAREPOINTSTORAGE') | Should -Be $true
        }

        It 'should exclude suspended SKUs' {
            $result.ActiveServicePlans.Contains('LOCKBOX_ENTERPRISE') | Should -Be $false
        }
    }
}

Describe 'Test-PowerBILicensed' {
    It 'returns false when resolved licenses contain no Power BI or Fabric plans or SKUs' {
        $plans = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
        $null = $plans.Add('AAD_PREMIUM')
        $null = $plans.Add('EXCHANGE_S_STANDARD')
        $skus = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
        $null = $skus.Add('SPB')

        Test-PowerBILicensed -TenantLicenses @{ ActiveServicePlans = $plans; SkuPartNumbers = $skus } | Should -Be $false
    }

    It 'returns true when BI_AZURE_P2 service plan is active' {
        $plans = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
        $null = $plans.Add('BI_AZURE_P2')
        $skus = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
        $null = $skus.Add('SPE_E5')

        Test-PowerBILicensed -TenantLicenses @{ ActiveServicePlans = $plans; SkuPartNumbers = $skus } | Should -Be $true
    }

    It 'returns true when FABRIC_FREE or POWER_BI_STANDARD SKU is present' {
        $plans = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
        $null = $plans.Add('AAD_PREMIUM')
        $skus = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
        $null = $skus.Add('FABRIC_FREE')

        Test-PowerBILicensed -TenantLicenses @{ ActiveServicePlans = $plans; SkuPartNumbers = $skus } | Should -Be $true
    }

    It 'fails open (returns true) when TenantLicenses is null or empty' {
        Test-PowerBILicensed -TenantLicenses $null | Should -Be $true
        $empty = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
        Test-PowerBILicensed -TenantLicenses @{ ActiveServicePlans = $empty; SkuPartNumbers = $empty } | Should -Be $true
    }
}
