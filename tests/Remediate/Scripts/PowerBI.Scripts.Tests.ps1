# Remediation steps wait and re-read when a change has not shown yet. Tests use
# zero-second waits so the retries still run without slowing the suite.
$env:M365ASSESS_REMEDIATION_VERIFY_WAITS = '0,0'

BeforeDiscovery {
    $moduleRoot = (Resolve-Path (Join-Path $PSScriptRoot '../../../src/M365-Assess')).Path
    $script:pbiCases = @(Get-ChildItem -Path (Join-Path $moduleRoot 'Remediate/Scripts/PowerBI') -Filter '*.ps1' |
            ForEach-Object { @{ Path = $_.FullName; CheckId = $_.BaseName } })
}

BeforeAll {
    # In-memory Fabric tenant: settingName -> @{ enabled; groups }. The fakes
    # below run from inside the remediation scripts, where $script: would
    # point at the remediation script, so they reach the store unqualified
    # and tests mutate it in place via Set-FakeTenant.
    $FakeFabricTenant = @{}

    function Set-FakeTenant {
        param([hashtable]$State = @{})
        $FakeFabricTenant.Clear()
        foreach ($k in $State.Keys) { $FakeFabricTenant[$k] = $State[$k] }
    }

    function Get-PowerBIAccessToken { 'fake-token' }

    function Invoke-PowerBIRestMethod {
        param($Url, $Method, $Body, $ContentType)
        if ($Method -eq 'Get') {
            # The Fabric shape: { value: [...] }; enabledSecurityGroups is left off a
            # setting that applies to the entire organization.
            $list = foreach ($name in $FakeFabricTenant.Keys) {
                $item = [ordered]@{ settingName = $name; enabled = $FakeFabricTenant[$name].enabled }
                $groups = @($FakeFabricTenant[$name].groups | Where-Object { $_ })
                if ($groups.Count -gt 0) { $item['enabledSecurityGroups'] = @($groups | ForEach-Object { @{ graphId = $_ } }) }
                if ($FakeFabricTenant[$name].ContainsKey('properties')) { $item['properties'] = @($FakeFabricTenant[$name].properties) }
                $item
            }
            return (@{ value = @($list) } | ConvertTo-Json -Depth 6)
        }
        if ($Url -match '/tenantsettings/([^/]+)/update$') {
            $b = $Body | ConvertFrom-Json
            $FakeFabricTenant[$Matches[1]] = @{ enabled = [bool]$b.enabled; groups = @($b.enabledSecurityGroups.graphId | Where-Object { $_ }) }
            return
        }
        throw "unexpected call $Method $Url"
    }

    function Get-DefaultSettingName {
        param([string]$Path)
        $ast = [System.Management.Automation.Language.Parser]::ParseFile($Path, [ref]$null, [ref]$null)
        ($ast.ParamBlock.Parameters | Where-Object { $_.Name.VariablePath.UserPath -eq 'SettingName' }).DefaultValue.Value
    }
}

Describe 'Power BI script <CheckId> against a simulated tenant' -ForEach $script:pbiCases {
    BeforeAll {
        $script:settingName = Get-DefaultSettingName -Path $Path
    }

    It 'treats exactly one of enabled/disabled as compliant under -WhatIf' {
        Set-FakeTenant -State @{ $script:settingName = @{ enabled = $true; groups = @() } }
        $whenOn = (& $Path -WhatIf).Status
        Set-FakeTenant -State @{ $script:settingName = @{ enabled = $false; groups = @() } }
        $whenOff = (& $Path -WhatIf).Status
        @($whenOn, $whenOff) | Sort-Object | Should -Be @('AlreadyCompliant', 'WhatIf')
    }

    It 'applies and verifies the change from the non-compliant state' {
        Set-FakeTenant -State @{ $script:settingName = @{ enabled = $true; groups = @() } }
        if ((& $Path -WhatIf).Status -eq 'AlreadyCompliant') {
            Set-FakeTenant -State @{ $script:settingName = @{ enabled = $false; groups = @() } }
        }
        $result = & $Path -Confirm:$false
        $result.Status | Should -Be 'Applied'
        (& $Path -WhatIf).Status | Should -Be 'AlreadyCompliant'
    }

    It 'reports Failed (not a throw) when the setting is missing from the tenant' {
        Set-FakeTenant -State @{}
        $result = & $Path -WhatIf
        $result.Status | Should -Be 'Failed'
        $result.Message | Should -Match 'was not returned'
    }
}

Describe 'Power BI group-scoped restriction' {
    It 'keeps the setting enabled for the given groups and verifies membership' {
        $path = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '../../../src/M365-Assess')).Path 'Remediate/Scripts/PowerBI/POWERBI-AUTH-002.ps1'
        Set-FakeTenant -State @{ ServicePrincipalAccessPermissionAPIs = @{ enabled = $true; groups = @() } }
        $result = & $path -AllowedSecurityGroupId 'group-1' -Confirm:$false
        $result.Status | Should -Be 'Applied'
        $FakeFabricTenant.ServicePrincipalAccessPermissionAPIs.enabled | Should -BeTrue
        $FakeFabricTenant.ServicePrincipalAccessPermissionAPIs.groups | Should -Be @('group-1')
    }

    It 'leaves a setting that is already enabled only for security groups as it is (T-0979)' {
        $path = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '../../../src/M365-Assess')).Path 'Remediate/Scripts/PowerBI/POWERBI-AUTH-002.ps1'
        Set-FakeTenant -State @{ ServicePrincipalAccessPermissionAPIs = @{ enabled = $true; groups = @('group-1') } }
        (& $path -Confirm:$false).Status | Should -Be 'AlreadyCompliant'
        $FakeFabricTenant.ServicePrincipalAccessPermissionAPIs.enabled | Should -BeTrue
    }

    It 'turns off Publish to web when its groups can still create new embed codes (T-0979)' {
        $path = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '../../../src/M365-Assess')).Path 'Remediate/Scripts/PowerBI/POWERBI-SHARING-001.ps1'
        $newCodes = @(@{ name = 'CreateP2w'; value = 'true'; type = 'Boolean' })
        Set-FakeTenant -State @{ PublishToWeb = @{ enabled = $true; groups = @('group-1'); properties = $newCodes } }
        (& $path -Confirm:$false).Status | Should -Be 'Applied'
        $FakeFabricTenant.PublishToWeb.enabled | Should -BeFalse
    }

    It 'leaves Publish to web alone when its groups may use existing embed codes only (T-0979)' {
        $path = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '../../../src/M365-Assess')).Path 'Remediate/Scripts/PowerBI/POWERBI-SHARING-001.ps1'
        $existingOnly = @(@{ name = 'CreateP2w'; value = 'false'; type = 'Boolean' })
        Set-FakeTenant -State @{ PublishToWeb = @{ enabled = $true; groups = @('group-1'); properties = $existingOnly } }
        (& $path -Confirm:$false).Status | Should -Be 'AlreadyCompliant'
    }
}

Describe 'Power BI scripts use the setting names the Fabric admin API returns (T-0979)' {
    It 'maps <CheckId> to <Expected>' -ForEach @(
        @{ CheckId = 'POWERBI-GUEST-001'; Expected = 'AllowGuestUserToAccessSharedContent' }
        @{ CheckId = 'POWERBI-GUEST-002'; Expected = 'ExternalSharingV2' }
        @{ CheckId = 'POWERBI-GUEST-003'; Expected = 'ElevatedGuestsTenant' }
        @{ CheckId = 'POWERBI-SHARING-001'; Expected = 'PublishToWeb' }
        @{ CheckId = 'POWERBI-SHARING-002'; Expected = 'RScriptVisual' }
        @{ CheckId = 'POWERBI-INFOPROT-001'; Expected = 'EimInformationProtectionEdit' }
        @{ CheckId = 'POWERBI-SHARING-003'; Expected = 'ShareLinkToEntireOrg' }
        @{ CheckId = 'POWERBI-SHARING-004'; Expected = 'EnableDatasetInPlaceSharing' }
        @{ CheckId = 'POWERBI-AUTH-001'; Expected = 'BlockResourceKeyAuthentication' }
        @{ CheckId = 'POWERBI-AUTH-002'; Expected = 'ServicePrincipalAccessPermissionAPIs' }
        @{ CheckId = 'POWERBI-AUTH-003'; Expected = 'AllowServicePrincipalsCreateAndUseProfiles' }
        @{ CheckId = 'POWERBI-SERVICEPRINCIPAL-001'; Expected = 'ServicePrincipalAccessGlobalAPIs' }
    ) {
        $path = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '../../../src/M365-Assess')).Path "Remediate/Scripts/PowerBI/$CheckId.ps1"
        Get-DefaultSettingName -Path $path | Should -Be $Expected
    }

    It 'reads the same setting in the collector and in the script for every POWERBI check' {
        $moduleRoot = (Resolve-Path (Join-Path $PSScriptRoot '../../../src/M365-Assess')).Path
        $collector = Get-Content -LiteralPath (Join-Path $moduleRoot 'PowerBI/Get-PowerBISecurityConfig.ps1') -Raw
        $pairs = [regex]::Matches($collector, "CheckId = '(POWERBI-[A-Z]+-\d{3})'[^}]*?Name = '([A-Za-z0-9]+)'")
        $pairs.Count | Should -Be 12
        foreach ($pair in $pairs) {
            $script = Join-Path $moduleRoot "Remediate/Scripts/PowerBI/$($pair.Groups[1].Value).ps1"
            Get-DefaultSettingName -Path $script | Should -Be $pair.Groups[2].Value -Because $pair.Groups[1].Value
        }
    }
}
