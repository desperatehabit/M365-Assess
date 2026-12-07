$env:M365ASSESS_REMEDIATION_VERIFY_WAITS = '0,0'

Describe 'DNS-DKIM-001.ps1 and EXO-DKIM-001.ps1 (DKIM signing)' {
    BeforeAll {
        $script:dnsScript = (Resolve-Path (Join-Path $PSScriptRoot '../../../src/M365-Assess/Remediate/Scripts/DNS/DNS-DKIM-001.ps1')).Path
        $script:exoScript = (Resolve-Path (Join-Path $PSScriptRoot '../../../src/M365-Assess/Remediate/Scripts/ExchangeOnline/EXO-DKIM-001.ps1')).Path
        $FakeState = @{
            Domains        = @()
            Configs        = [System.Collections.Generic.List[hashtable]]::new()
            ThrowOnDomains = @()
        }

        function Get-ConnectionInformation {
            [PSCustomObject]@{ State = 'Connected'; IsEopSession = $false }
        }

        function Get-AcceptedDomain {
            $FakeState.Domains
        }

        function Get-DkimSigningConfig {
            [CmdletBinding()]
            param($Identity)
            if ($Identity) {
                return $FakeState.Configs | Where-Object { $_['Domain'] -eq $Identity } | ForEach-Object { [PSCustomObject]$_ }
            }
            return @($FakeState.Configs | ForEach-Object { [PSCustomObject]$_ })
        }

        function New-DkimSigningConfig {
            [CmdletBinding()]
            param($DomainName, [bool]$Enabled)
            $slug = $DomainName -replace '\.', '-'
            $cfg = @{
                Domain         = $DomainName
                Enabled        = $Enabled
                Selector1CNAME = "selector1-$slug._domainkey.contoso.onmicrosoft.com"
                Selector2CNAME = "selector2-$slug._domainkey.contoso.onmicrosoft.com"
            }
            $FakeState.Configs.Add($cfg)
            [PSCustomObject]$cfg
        }

        function Set-DkimSigningConfig {
            [CmdletBinding()]
            param($Identity, [bool]$Enabled)
            if ($FakeState.ThrowOnDomains -contains $Identity) {
                throw "CNAME record does not exist for $Identity"
            }
            $existing = $FakeState.Configs | Where-Object { $_['Domain'] -eq $Identity } | Select-Object -First 1
            if ($null -eq $existing) { throw "DKIM config not found for $Identity" }
            $existing['Enabled'] = $Enabled
        }
    }

    BeforeEach {
        $FakeState.Domains = @(
            [PSCustomObject]@{ DomainName = 'contoso.com'; DomainType = 'Authoritative' }
            [PSCustomObject]@{ DomainName = 'fabrikam.com'; DomainType = 'Authoritative' }
        )
        $FakeState.Configs.Clear()
        $FakeState.ThrowOnDomains = @()
    }

    It 'fails fast with CNAME instructions when Set-DkimSigningConfig fails due to missing public DNS' {
        $FakeState.Configs.Add(@{
            Domain         = 'contoso.com'
            Enabled        = $true
            Selector1CNAME = 'selector1-contoso-com._domainkey.contoso.onmicrosoft.com'
            Selector2CNAME = 'selector2-contoso-com._domainkey.contoso.onmicrosoft.com'
        })
        $FakeState.Configs.Add(@{
            Domain         = 'fabrikam.com'
            Enabled        = $false
            Selector1CNAME = 'selector1-fabrikam-com._domainkey.contoso.onmicrosoft.com'
            Selector2CNAME = 'selector2-fabrikam-com._domainkey.contoso.onmicrosoft.com'
        })
        $FakeState.ThrowOnDomains = @('fabrikam.com')

        $res = & $script:dnsScript -Confirm:$false -WarningAction SilentlyContinue
        $res.Status | Should -Be 'Failed'
        $res.Message | Should -Match 'Public DNS CNAME records required'
        $res.Message | Should -Match 'fabrikam\.com'
        $res.Message | Should -Match 'selector1-fabrikam-com\._domainkey\.contoso\.onmicrosoft\.com'
        $res.Message | Should -Match 'selector2-fabrikam-com\._domainkey\.contoso\.onmicrosoft\.com'
        $res.Message | Should -Match 'CNAME record does not exist'
    }

    It 'creates a disabled DKIM config and fails fast with the CNAMEs to publish when none exists' {
        $FakeState.Configs.Add(@{
            Domain         = 'contoso.com'
            Enabled        = $true
            Selector1CNAME = 'selector1-contoso-com._domainkey.contoso.onmicrosoft.com'
            Selector2CNAME = 'selector2-contoso-com._domainkey.contoso.onmicrosoft.com'
        })

        $res = & $script:dnsScript -Confirm:$false -WarningAction SilentlyContinue
        $res.Status | Should -Be 'Failed'
        $res.Message | Should -Match 'DKIM config created \(disabled\)'
        $res.Message | Should -Match 'selector1-fabrikam-com\._domainkey\.contoso\.onmicrosoft\.com'
        ($FakeState.Configs | Where-Object { $_['Domain'] -eq 'fabrikam.com' }) | Should -Not -BeNullOrEmpty
    }

    It 'enables DKIM and verifies Applied when public DNS CNAMEs resolve (DNS-DKIM-001 and EXO-DKIM-001)' {
        foreach ($path in @($script:dnsScript, $script:exoScript)) {
            $FakeState.Configs.Clear()
            $FakeState.Configs.Add(@{
                Domain         = 'contoso.com'
                Enabled        = $true
                Selector1CNAME = 'selector1-contoso-com._domainkey.contoso.onmicrosoft.com'
                Selector2CNAME = 'selector2-contoso-com._domainkey.contoso.onmicrosoft.com'
            })
            $FakeState.Configs.Add(@{
                Domain         = 'fabrikam.com'
                Enabled        = $false
                Selector1CNAME = 'selector1-fabrikam-com._domainkey.contoso.onmicrosoft.com'
                Selector2CNAME = 'selector2-fabrikam-com._domainkey.contoso.onmicrosoft.com'
            })

            $res = & $path -Confirm:$false
            $res.Status | Should -Be 'Applied' -Because $res.Message
            ($FakeState.Configs | Where-Object { $_['Domain'] -eq 'fabrikam.com' })['Enabled'] | Should -BeTrue
        }
    }
}
