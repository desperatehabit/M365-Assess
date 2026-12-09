# Remediation steps wait and re-read when a change has not shown yet. Tests use
# zero-second waits so the retries still run without slowing the suite.
$env:M365ASSESS_REMEDIATION_VERIFY_WAITS = '0,0'

BeforeDiscovery {
    # Scripts that create and assign one device configuration profile
    # (/deviceManagement/deviceConfigurations). AssertBody checks the body the
    # script creates; Drifted is an existing profile's non-compliant setting.
    $script:profileCases = @(
        @{
            CheckId    = 'INTUNE-APPCONTROL-001'
            ODataType  = '#microsoft.graph.windows10EndpointProtectionConfiguration'
            Arguments  = @{}
            Collector  = 'Get-IntuneAppControlConfig.ps1'
            Drifted    = @{ appLockerApplicationControl = 'notConfigured' }
            AssertBody = { param($Body) $Body['appLockerApplicationControl'] | Should -Be 'auditComponentsAndStoreApps' }
        }
        @{
            CheckId    = 'INTUNE-FIPS-001'
            ODataType  = '#microsoft.graph.windows10CustomConfiguration'
            Arguments  = @{}
            Collector  = 'Get-IntuneFipsConfig.ps1'
            Drifted    = @{ omaSettings = @(@{ '@odata.type' = '#microsoft.graph.omaSettingInteger'; displayName = 'AllowFipsAlgorithmPolicy'; omaUri = './Device/Vendor/MSFT/Policy/Config/Cryptography/AllowFipsAlgorithmPolicy'; value = 0 }) }
            AssertBody = {
                param($Body)
                , $Body['omaSettings'] | Should -BeOfType ([array])
                $Body['omaSettings'][0]['@odata.type'] | Should -Be '#microsoft.graph.omaSettingInteger'
                $Body['omaSettings'][0]['omaUri'] | Should -Be './Device/Vendor/MSFT/Policy/Config/Cryptography/AllowFipsAlgorithmPolicy'
                $Body['omaSettings'][0]['value'] | Should -Be 1
            }
        }
        @{
            CheckId    = 'INTUNE-PORTSTORAGE-001'
            ODataType  = '#microsoft.graph.windows10GeneralConfiguration'
            Arguments  = @{}
            Collector  = 'Get-IntunePortStorageConfig.ps1'
            Drifted    = @{ storageBlockRemovableStorage = $false }
            AssertBody = { param($Body) $Body['storageBlockRemovableStorage'] | Should -BeTrue }
        }
        @{
            CheckId    = 'INTUNE-REMOVABLEMEDIA-001'
            ODataType  = '#microsoft.graph.windows10GeneralConfiguration'
            Arguments  = @{}
            Collector  = 'Get-IntuneRemovableMediaConfig.ps1'
            Drifted    = @{ storageBlockRemovableStorage = $false }
            AssertBody = { param($Body) $Body['storageBlockRemovableStorage'] | Should -BeTrue }
        }
        @{
            CheckId    = 'INTUNE-REMOTEVPN-001'
            ODataType  = '#microsoft.graph.windows10VpnConfiguration'
            Arguments  = @{ ServerAddress = 'vpn.contoso.example'; ConnectionType = 'ikEv2'; AuthenticationMethod = 'usernameAndPassword' }
            Collector  = 'Get-IntuneAlwaysOnVpnConfig.ps1'
            Drifted    = @{ enableSplitTunneling = $true; enableAlwaysOn = $false }
            AssertBody = {
                param($Body)
                $Body['enableAlwaysOn'] | Should -BeTrue
                $Body['enableSplitTunneling'] | Should -BeFalse
                $Body['connectionType'] | Should -Be 'ikEv2'
                , $Body['servers'] | Should -BeOfType ([array])
                $Body['servers'][0]['address'] | Should -Be 'vpn.contoso.example'
            }
        }
        @{
            CheckId    = 'INTUNE-VPNCONFIG-001'
            ODataType  = '#microsoft.graph.windows10VpnConfiguration'
            Arguments  = @{ ServerAddress = 'vpn.contoso.example'; ConnectionType = 'ikEv2'; AuthenticationMethod = 'usernameAndPassword' }
            Collector  = 'Get-IntuneVpnSplitTunnelConfig.ps1'
            Drifted    = @{ enableSplitTunneling = $true; enableAlwaysOn = $true }
            AssertBody = {
                param($Body)
                $Body['enableSplitTunneling'] | Should -BeFalse
                $Body['servers'][0]['isDefaultServer'] | Should -BeTrue
            }
        }
        @{
            CheckId    = 'INTUNE-UPDATE-001'
            ODataType  = '#microsoft.graph.windowsUpdateForBusinessConfiguration'
            Arguments  = @{}
            Collector  = 'Get-IntuneSecurityConfig.ps1'
            Drifted    = @{ qualityUpdatesDeferralPeriodInDays = 14 }
            AssertBody = {
                param($Body)
                $Body['qualityUpdatesDeferralPeriodInDays'] | Should -Be 3
                $Body['featureUpdatesDeferralPeriodInDays'] | Should -Be 30
                $Body['installationSchedule']['@odata.type'] | Should -Be '#microsoft.graph.windowsUpdateActiveHoursInstall'
            }
        }
        @{
            CheckId    = 'INTUNE-WIFI-001'
            ODataType  = '#microsoft.graph.windowsWifiEnterpriseEAPConfiguration'
            Arguments  = @{ Ssid = 'CORP'; RadiusServerName = 'radius.contoso.example'; RootCertificateProfileId = 'root-profile-1'; ClientCertificateProfileId = 'client-profile-1' }
            Collector  = 'Get-IntuneWifiEapConfig.ps1'
            Drifted    = @{ wifiSecurityType = 'wpa2Personal'; eapType = 'eapTls' }
            AssertBody = {
                param($Body)
                $Body['wifiSecurityType'] | Should -Be 'wpa2Enterprise'
                $Body['eapType'] | Should -Be 'eapTls'
                $Body['ssid'] | Should -Be 'CORP'
                , $Body['trustedServerCertificateNames'] | Should -BeOfType ([array])
                , $Body['rootCertificatesForServerValidation@odata.bind'] | Should -BeOfType ([array])
                $Body['rootCertificatesForServerValidation@odata.bind'][0] | Should -Be "https://graph.microsoft.com/beta/deviceManagement/deviceConfigurations('root-profile-1')"
                $Body['identityCertificateForClientAuthentication@odata.bind'] | Should -Be "https://graph.microsoft.com/beta/deviceManagement/deviceConfigurations('client-profile-1')"
            }
        }
    )

    # Scripts that create and assign one Settings catalog / Endpoint security
    # policy (/deviceManagement/configurationPolicies), the surface
    # Get-IntuneEndpointHardeningConfig reads. Wanted lists text the created
    # settings must contain (setting option ids, lower case).
    $script:policyCases = @(
        @{
            CheckId      = 'INTUNE-FIREWALL-001'
            Arguments    = @{}
            TemplateId   = '6078910e-d808-4a9f-a51d-1b8a7bacb7c0_1'
            Family       = 'endpointSecurityFirewall'
            Technologies = 'mdm,microsoftSense'
            Wanted       = @(
                'vendor_msft_firewall_mdmstore_domainprofile_enablefirewall_true', 'vendor_msft_firewall_mdmstore_domainprofile_defaultinboundaction_1'
                'vendor_msft_firewall_mdmstore_privateprofile_enablefirewall_true', 'vendor_msft_firewall_mdmstore_privateprofile_defaultinboundaction_1'
                'vendor_msft_firewall_mdmstore_publicprofile_enablefirewall_true', 'vendor_msft_firewall_mdmstore_publicprofile_defaultinboundaction_1'
            )
        }
        @{
            CheckId      = 'INTUNE-ENCRYPTION-001'
            Arguments    = @{}
            TemplateId   = '46ddfc50-d10f-4867-b852-9434254b3bff_1'
            Family       = 'endpointSecurityDiskEncryption'
            Technologies = 'mdm'
            Wanted       = @(
                'device_vendor_msft_bitlocker_requiredeviceencryption_1'
                'device_vendor_msft_bitlocker_encryptionmethodbydrivetype_1'
                'device_vendor_msft_bitlocker_encryptionmethodbydrivetype_encryptionmethodwithxtsosdropdown_name_7'
                'device_vendor_msft_bitlocker_encryptionmethodbydrivetype_encryptionmethodwithxtsfdvdropdown_name_7'
                'device_vendor_msft_bitlocker_encryptionmethodbydrivetype_encryptionmethodwithxtsrdvdropdown_name_4'
                'device_vendor_msft_bitlocker_systemdrivesrecoveryoptions_1'
                'device_vendor_msft_bitlocker_systemdrivesrecoveryoptions_osallowdra_name_0'
                'device_vendor_msft_bitlocker_systemdrivesrecoveryoptions_osrecoverypasswordusagedropdown_name_2'
                'device_vendor_msft_bitlocker_systemdrivesrecoveryoptions_osrecoverykeyusagedropdown_name_2'
                'device_vendor_msft_bitlocker_systemdrivesrecoveryoptions_oshiderecoverypage_name_0'
                'device_vendor_msft_bitlocker_systemdrivesrecoveryoptions_osactivedirectorybackup_name_1'
                'device_vendor_msft_bitlocker_systemdrivesrecoveryoptions_osactivedirectorybackupdropdown_name_1'
                'device_vendor_msft_bitlocker_systemdrivesrecoveryoptions_osrequireactivedirectorybackup_name_1'
            )
        }
        @{
            CheckId      = 'INTUNE-MOBILECODE-001'
            Arguments    = @{}
            TemplateId   = ''
            Family       = 'none'
            Technologies = 'mdm'
            Wanted       = @(
                'device_vendor_msft_policy_config_admx_powershellexecutionpolicy_enablescripts_1'
                'device_vendor_msft_policy_config_admx_powershellexecutionpolicy_enablescripts_executionpolicy_allsigned'
            )
        }
    )

    # The scripts this suite audits. INTUNE-COMPLIANCE-001 was validated live under
    # T-0976 and is left as it is. INTUNE-SECURITY-001 creates a compliance policy,
    # the one resource type that takes scheduledActionsForRule.
    $script:auditedCases = @(
        'INTUNE-APPCONTROL-001', 'INTUNE-AUTODISC-001', 'INTUNE-ENCRYPTION-001', 'INTUNE-ENROLL-001', 'INTUNE-ENROLLMENT-001',
        'INTUNE-FIPS-001', 'INTUNE-FIREWALL-001', 'INTUNE-INVENTORY-001', 'INTUNE-MOBILECODE-001', 'INTUNE-MOBILEENCRYPT-001',
        'INTUNE-PORTSTORAGE-001', 'INTUNE-REMOTEVPN-001', 'INTUNE-REMOVABLEMEDIA-001', 'INTUNE-SECURITY-001', 'INTUNE-UPDATE-001',
        'INTUNE-VPNCONFIG-001', 'INTUNE-WIFI-001'
    ) | ForEach-Object { @{ CheckId = $_; CompliancePolicy = ($_ -eq 'INTUNE-SECURITY-001') } }
}

Describe 'Intune remediation scripts against a simulated tenant' {
    BeforeAll {
        $moduleRoot = (Resolve-Path (Join-Path $PSScriptRoot '../../../src/M365-Assess')).Path
        $intuneScripts = Join-Path $moduleRoot 'Remediate/Scripts/Intune'
        $intuneCollectors = Join-Path $moduleRoot 'Intune'
        $groupA = '11111111-1111-1111-1111-111111111111'
        $groupB = '22222222-2222-2222-2222-222222222222'
        $mdmPolicyUri = '/beta/policies/mobileDeviceManagementPolicies/0000000a-0000-0000-c000-000000000000'

        # In-memory Intune. The fake Invoke-MgGraphRequest below serves it and
        # records every request; a request it does not know throws, so a wrong
        # URI or method fails the step instead of passing silently.
        $FakeIntune = @{
            Collections = @{}
            MdmPolicy   = @{}
            MdmGroups   = [System.Collections.Generic.List[string]]::new()
            Overview    = @{ enrolledDeviceCount = 0 }
            Requests    = [System.Collections.Generic.List[object]]::new()
            Counter     = @{ Next = 0 }
            Options     = @{ OmitAssignments = $false }
        }
        # Template ids Intune resolves to a template family (read live from
        # /beta/deviceManagement/configurationPolicyTemplates).
        $FakeTemplateFamilies = @{
            '6078910e-d808-4a9f-a51d-1b8a7bacb7c0_1' = 'endpointSecurityFirewall'
            '46ddfc50-d10f-4867-b852-9434254b3bff_1' = 'endpointSecurityDiskEncryption'
        }

        function Reset-FakeIntune {
            foreach ($name in 'deviceConfigurations', 'configurationPolicies', 'deviceCompliancePolicies', 'deviceEnrollmentConfigurations', 'deviceCategories') {
                $FakeIntune.Collections[$name] = [System.Collections.Generic.List[object]]::new()
            }
            $FakeIntune.MdmPolicy.Clear()
            $FakeIntune.MdmPolicy['id'] = '0000000a-0000-0000-c000-000000000000'
            $FakeIntune.MdmPolicy['displayName'] = 'Microsoft Intune'
            $FakeIntune.MdmPolicy['appliesTo'] = 'none'
            $FakeIntune.MdmGroups.Clear()
            $FakeIntune.Overview['enrolledDeviceCount'] = 0
            $FakeIntune.Requests.Clear()
            $FakeIntune.Options['OmitAssignments'] = $false
            $FakeIntune.Options['AuthType'] = 'Delegated'
        }

        function Copy-FakeIntuneObject {
            param($InputObject)
            ConvertTo-Json -InputObject $InputObject -Depth 40 | ConvertFrom-Json -AsHashtable
        }

        function Add-FakeIntuneItem {
            param([string]$Collection, [hashtable]$Item)
            if (-not $Item.ContainsKey('id')) {
                $FakeIntune.Counter['Next']++
                $Item['id'] = "$Collection-$($FakeIntune.Counter['Next'])"
            }
            $FakeIntune.Collections[$Collection].Add($Item)
            $Item
        }

        function Get-FakeIntuneWrite {
            @($FakeIntune.Requests | Where-Object { $_.Method -ne 'GET' })
        }

        function New-FakeChoiceSetting {
            param([string]$DefinitionId, [string]$Value, [object[]]$Children = @())
            @{
                id              = '0'
                settingInstance = @{
                    '@odata.type'       = '#microsoft.graph.deviceManagementConfigurationChoiceSettingInstance'
                    settingDefinitionId = $DefinitionId
                    choiceSettingValue  = @{ value = $Value; children = @($Children) }
                }
            }
        }

        function Get-MgContext { [PSCustomObject]@{ Scopes = @(); AuthType = $FakeIntune.Options['AuthType'] } }

        function Invoke-MgGraphRequest {
            param($Method, $Uri, $Body, $ContentType, $OutputType)
            $verb = "$Method".ToUpperInvariant()
            $pathPart, $queryPart = ([string]$Uri) -split '\?', 2
            $path = [uri]::UnescapeDataString($pathPart)
            # Split the query on & before decoding, as a server does: an & that
            # is part of a name must have been sent encoded.
            $nameFilter = $null
            foreach ($part in @("$queryPart" -split '&' | Where-Object { $_ })) {
                $decoded = [uri]::UnescapeDataString($part)
                if ($decoded -match '^\$filter=(?:displayName|name) eq ''(.*)''$') { $nameFilter = $Matches[1].Replace("''", "'") }
            }
            $payload = if ($Body) { $Body | ConvertFrom-Json -AsHashtable } else { $null }
            # The log keeps its own copy of the body: the fake adds server-side
            # properties (id, assignments) to the one it stores.
            $sent = if ($Body) { $Body | ConvertFrom-Json -AsHashtable } else { $null }
            $FakeIntune.Requests.Add([PSCustomObject]@{ Method = $verb; Uri = [string]$Uri; Path = $path; Body = $sent; RawBody = [string]$Body })

            if ($path -eq $mdmPolicyUri) {
                if ($verb -eq 'GET') { return (Copy-FakeIntuneObject -InputObject $FakeIntune.MdmPolicy) }
                if ($verb -eq 'PATCH') { foreach ($key in $payload.Keys) { $FakeIntune.MdmPolicy[$key] = $payload[$key] }; return }
            }
            if ($path -eq "$mdmPolicyUri/includedGroups" -and $verb -eq 'GET') {
                return @{ value = @($FakeIntune.MdmGroups | ForEach-Object { @{ id = $_ } }) }
            }
            if ($path -eq "$mdmPolicyUri/includedGroups/`$ref" -and $verb -eq 'POST') {
                $addedGroup = ([string]$payload['@odata.id'] -split '/')[-1]
                if ($FakeIntune.MdmGroups -contains $addedGroup) { throw 'One or more added object references already exist.' }
                $FakeIntune.MdmGroups.Add($addedGroup)
                return
            }
            if ($verb -eq 'GET' -and $path -eq '/beta/deviceManagement/managedDeviceOverview') { return (Copy-FakeIntuneObject -InputObject $FakeIntune.Overview) }
            if ($verb -eq 'GET' -and $path -eq '/beta/deviceManagement/windowsAutopilotDeploymentProfiles') { return @{ value = @() } }
            if ($verb -eq 'GET' -and $path -eq '/beta/deviceManagement/settings') { return @{ secureByDefault = $true; deviceComplianceCheckinThresholdDays = 30 } }

            if ($path -match '^/beta/deviceManagement/(?<collection>\w+)(?:/(?<id>[^/(]+)|\(''(?<quotedId>[^'']+)''\))?(?:/(?<action>\w+))?$' -and
                $FakeIntune.Collections.ContainsKey($Matches['collection'])) {
                $collection = $Matches['collection']
                $itemId = if ($Matches['id']) { $Matches['id'] } else { $Matches['quotedId'] }
                $action = $Matches['action']
                $list = $FakeIntune.Collections[$collection]
                if (-not $itemId) {
                    if ($verb -eq 'GET') {
                        $copies = @($list | Where-Object { $null -eq $nameFilter -or $_['displayName'] -eq $nameFilter -or $_['name'] -eq $nameFilter } | ForEach-Object {
                                $copy = Copy-FakeIntuneObject -InputObject $_
                                if ($FakeIntune.Options['OmitAssignments']) { $copy.Remove('assignments') }
                                $copy
                            })
                        return @{ value = $copies }
                    }
                    if ($verb -eq 'POST') {
                        $FakeIntune.Counter['Next']++
                        $payload['id'] = "$collection-$($FakeIntune.Counter['Next'])"
                        if ($collection -ne 'deviceCategories') { $payload['assignments'] = @() }
                        if ($collection -eq 'configurationPolicies') {
                            $templateId = if ($payload['templateReference']) { [string]$payload['templateReference']['templateId'] } else { '' }
                            $family = if ($FakeTemplateFamilies.ContainsKey($templateId)) { $FakeTemplateFamilies[$templateId] } else { 'none' }
                            $payload['templateReference'] = @{ templateId = $templateId; templateFamily = $family }
                        }
                        $list.Add($payload)
                        return (Copy-FakeIntuneObject -InputObject $payload)
                    }
                }
                else {
                    $item = $list | Where-Object { $_['id'] -eq $itemId } | Select-Object -First 1
                    if ($null -eq $item) { throw "Fake Intune: no $collection item '$itemId'." }
                    if ($verb -eq 'GET' -and $action -in 'settings', 'assignments') {
                        return @{ value = @($item[$action] | Where-Object { $null -ne $_ } | ForEach-Object { Copy-FakeIntuneObject -InputObject $_ }) }
                    }
                    if ($verb -eq 'POST' -and $action -eq 'assign') { $item['assignments'] = @($payload['assignments']); return }
                    if ($verb -eq 'PATCH' -and -not $action) { foreach ($key in $payload.Keys) { $item[$key] = $payload[$key] }; return }
                    if ($verb -eq 'PUT' -and -not $action -and $collection -eq 'configurationPolicies') {
                        foreach ($key in $payload.Keys) { if ($key -ne 'templateReference') { $item[$key] = $payload[$key] } }
                        return
                    }
                }
            }
            throw "Fake Intune: unexpected request $verb $Uri"
        }

        # Runs a real collector against the fake tenant and returns its rows for one check.
        function Get-FakeCollectorRow {
            param([string]$Collector, [string]$CheckId)
            @(& (Join-Path $intuneCollectors $Collector) -WarningAction SilentlyContinue | Where-Object { $_.CheckId -like "$CheckId*" })
        }
    }

    AfterAll {
        $names = 'Reset-FakeIntune', 'Copy-FakeIntuneObject', 'Add-FakeIntuneItem', 'Get-FakeIntuneWrite', 'New-FakeChoiceSetting',
        'Get-MgContext', 'Invoke-MgGraphRequest', 'Get-FakeCollectorRow', 'Update-CheckProgress'
        foreach ($name in $names) { Remove-Item -Path "Function:\$name" -ErrorAction SilentlyContinue }
    }

    BeforeEach { Reset-FakeIntune }

    Context '<CheckId> (device configuration profile)' -ForEach $script:profileCases {
        BeforeAll {
            $scriptPath = Join-Path $intuneScripts "$CheckId.ps1"
        }

        It 'changes nothing under -WhatIf' {
            $result = & $scriptPath @Arguments -AssignToGroupId $groupA -WhatIf
            $result.Status | Should -Be 'WhatIf' -Because $result.Message
            $result.CheckId | Should -Be $CheckId
            Get-FakeIntuneWrite | Should -HaveCount 0
        }

        It 'creates the profile and assigns it to every group' {
            $result = & $scriptPath @Arguments -AssignToGroupId $groupA, $groupB -Confirm:$false
            $result.Status | Should -Be 'Applied' -Because $result.Message
            foreach ($property in 'CheckId', 'Target', 'Status', 'Desired', 'Before', 'After', 'Message') {
                $result.PSObject.Properties.Name | Should -Contain $property
            }
            $writes = @(Get-FakeIntuneWrite)
            $writes | Should -HaveCount 2
            $writes[0].Method | Should -Be 'POST'
            $writes[0].Path | Should -Be '/beta/deviceManagement/deviceConfigurations'
            $writes[0].Body['@odata.type'] | Should -Be $ODataType
            $writes[0].Body['displayName'] | Should -BeLike 'M365-Assess - *'
            $writes[0].Body['description'] | Should -Be "Created by M365-Assess remediation $CheckId"
            & $AssertBody $writes[0].Body
            $writes[1].Method | Should -Be 'POST'
            $writes[1].Path | Should -Be "/beta/deviceManagement/deviceConfigurations/$($FakeIntune.Collections['deviceConfigurations'][0]['id'])/assign"
            $assigned = @($writes[1].Body['assignments'])
            ($assigned | ForEach-Object { $_['target']['groupId'] }) -join ',' | Should -Be "$groupA,$groupB"
            ($assigned | ForEach-Object { $_['target']['@odata.type'] } | Sort-Object -Unique) | Should -Be '#microsoft.graph.groupAssignmentTarget'
        }

        It 'sends one group as a JSON array, then is compliant on the next run' {
            $first = & $scriptPath @Arguments -AssignToGroupId $groupA -Confirm:$false
            $first.Status | Should -Be 'Applied' -Because $first.Message
            (Get-FakeIntuneWrite)[-1].RawBody | Should -Match '"assignments"\s*:\s*\['
            $FakeIntune.Requests.Clear()

            $second = & $scriptPath @Arguments -AssignToGroupId $groupA -Confirm:$false
            $second.Status | Should -Be 'AlreadyCompliant' -Because $second.Message
            Get-FakeIntuneWrite | Should -HaveCount 0
            $FakeIntune.Collections['deviceConfigurations'] | Should -HaveCount 1
        }

        It 'assigns to all devices with -AssignToAll' {
            $result = & $scriptPath @Arguments -AssignToAll -Confirm:$false
            $result.Status | Should -Be 'Applied' -Because $result.Message
            $assign = (Get-FakeIntuneWrite)[-1]
            $assign.RawBody | Should -Match '"assignments"\s*:\s*\['
            @($assign.Body['assignments']) | Should -HaveCount 1
            $assign.Body['assignments'][0]['target']['@odata.type'] | Should -Be '#microsoft.graph.allDevicesAssignmentTarget'
        }

        It 'updates a drifted profile in place and re-assigns it' {
            $existing = Add-FakeIntuneItem -Collection 'deviceConfigurations' -Item (@{ '@odata.type' = $ODataType; displayName = 'Existing profile'; assignments = @() } + $Drifted)
            $result = & $scriptPath @Arguments -ProfileName 'Existing profile' -AssignToGroupId $groupA -Confirm:$false
            $result.Status | Should -Be 'Applied' -Because $result.Message
            $writes = @(Get-FakeIntuneWrite)
            $writes | Should -HaveCount 2
            $writes[0].Method | Should -Be 'PATCH'
            $writes[0].Path | Should -Be "/beta/deviceManagement/deviceConfigurations/$($existing['id'])"
            $writes[0].Body.Keys | Should -Not -Contain 'scheduledActionsForRule'
            & $AssertBody $writes[0].Body
            $writes[1].Path | Should -Be "/beta/deviceManagement/deviceConfigurations/$($existing['id'])/assign"
            $FakeIntune.Collections['deviceConfigurations'] | Should -HaveCount 1
        }

        It 'does not read a response without an assignments property as assigned' {
            (& $scriptPath @Arguments -AssignToGroupId $groupA -Confirm:$false).Status | Should -Be 'Applied'
            $FakeIntune.Options['OmitAssignments'] = $true
            (& $scriptPath @Arguments -AssignToGroupId $groupA -WhatIf).Status | Should -Be 'WhatIf'
        }

        It 'finds a profile whose name has an apostrophe and an ampersand' {
            $name = "Sales & Ops' laptops"
            (& $scriptPath @Arguments -ProfileName $name -AssignToGroupId $groupA -Confirm:$false).Status | Should -Be 'Applied'
            $FakeIntune.Requests[0].Uri | Should -BeLike '*Sales%20%26%20Ops%27%27%20laptops*'
            (& $scriptPath @Arguments -ProfileName $name -AssignToGroupId $groupA -Confirm:$false).Status | Should -Be 'AlreadyCompliant'
            $FakeIntune.Collections['deviceConfigurations'] | Should -HaveCount 1
        }

        It 'makes the assessment check pass' -Skip:(-not $Collector) {
            (& $scriptPath @Arguments -AssignToGroupId $groupA -Confirm:$false).Status | Should -Be 'Applied'
            $rows = Get-FakeCollectorRow -Collector $Collector -CheckId $CheckId
            $rows | Should -Not -BeNullOrEmpty
            $rows.Status | Should -Not -Contain 'Fail'
            $rows.Status | Should -Contain 'Pass'
        }
    }

    Context '<CheckId> (Settings catalog policy)' -ForEach $script:policyCases {
        BeforeAll {
            $scriptPath = Join-Path $intuneScripts "$CheckId.ps1"
            $unrelated = 'vendor_msft_policy_config_unrelated_setting'
        }

        It 'changes nothing under -WhatIf' {
            $result = & $scriptPath @Arguments -AssignToGroupId $groupA -WhatIf
            $result.Status | Should -Be 'WhatIf' -Because $result.Message
            $result.CheckId | Should -Be $CheckId
            Get-FakeIntuneWrite | Should -HaveCount 0
        }

        It 'creates the policy with the wanted settings and assigns it to every group' {
            $result = & $scriptPath @Arguments -AssignToGroupId $groupA, $groupB -Confirm:$false
            $result.Status | Should -Be 'Applied' -Because $result.Message
            $writes = @(Get-FakeIntuneWrite)
            $writes | Should -HaveCount 2
            $writes[0].Method | Should -Be 'POST'
            $writes[0].Path | Should -Be '/beta/deviceManagement/configurationPolicies'
            $body = $writes[0].Body
            $body['name'] | Should -BeLike 'M365-Assess - *'
            $body['platforms'] | Should -Be 'windows10'
            $body['technologies'] | Should -Be $Technologies
            if ($TemplateId) { $body['templateReference']['templateId'] | Should -Be $TemplateId }
            else { $body.Keys | Should -Not -Contain 'templateReference' }
            $writes[0].RawBody | Should -Match '"settings"\s*:\s*\['
            $text = (ConvertTo-Json -InputObject @($body['settings']) -Depth 30 -Compress).ToLowerInvariant()
            foreach ($option in $Wanted) { $text | Should -BeLike "*`"$option`"*" }
            foreach ($setting in @($body['settings'])) {
                $setting['@odata.type'] | Should -Be '#microsoft.graph.deviceManagementConfigurationSetting'
                $setting['settingInstance']['@odata.type'] | Should -Be '#microsoft.graph.deviceManagementConfigurationChoiceSettingInstance'
                # A choice value under an enabled parent is sent as a child, in an array.
                , $setting['settingInstance']['choiceSettingValue']['children'] | Should -BeOfType ([array])
            }
            $policyId = $FakeIntune.Collections['configurationPolicies'][0]['id']
            $writes[1].Path | Should -Be "/beta/deviceManagement/configurationPolicies('$policyId')/assign"
            (@($writes[1].Body['assignments']) | ForEach-Object { $_['target']['groupId'] }) -join ',' | Should -Be "$groupA,$groupB"
            $FakeIntune.Collections['deviceConfigurations'] | Should -HaveCount 0
        }

        It 'sends one group as a JSON array, then is compliant on the next run' {
            $first = & $scriptPath @Arguments -AssignToGroupId $groupA -Confirm:$false
            $first.Status | Should -Be 'Applied' -Because $first.Message
            (Get-FakeIntuneWrite)[-1].RawBody | Should -Match '"assignments"\s*:\s*\['
            $FakeIntune.Requests.Clear()

            $second = & $scriptPath @Arguments -AssignToGroupId $groupA -Confirm:$false
            $second.Status | Should -Be 'AlreadyCompliant' -Because $second.Message
            Get-FakeIntuneWrite | Should -HaveCount 0
            $FakeIntune.Collections['configurationPolicies'] | Should -HaveCount 1
        }

        It 'assigns to all devices with -AssignToAll' {
            $result = & $scriptPath @Arguments -AssignToAll -Confirm:$false
            $result.Status | Should -Be 'Applied' -Because $result.Message
            $assign = (Get-FakeIntuneWrite)[-1]
            @($assign.Body['assignments']) | Should -HaveCount 1
            $assign.Body['assignments'][0]['target']['@odata.type'] | Should -Be '#microsoft.graph.allDevicesAssignmentTarget'
        }

        It 'updates an existing policy with PUT, keeps its other settings, and re-assigns it' {
            $existing = Add-FakeIntuneItem -Collection 'configurationPolicies' -Item @{
                name              = 'Existing policy'
                description       = 'Owned by the service desk'
                platforms         = 'windows10'
                technologies      = $Technologies
                roleScopeTagIds   = @('5')
                templateReference = @{ templateId = $TemplateId; templateFamily = $Family }
                settings          = @(New-FakeChoiceSetting -DefinitionId $unrelated -Value "$($unrelated)_1")
                assignments       = @(@{ target = @{ '@odata.type' = '#microsoft.graph.groupAssignmentTarget'; groupId = $groupB } })
            }
            $result = & $scriptPath @Arguments -ProfileName 'Existing policy' -AssignToGroupId $groupA -Confirm:$false
            $result.Status | Should -Be 'Applied' -Because $result.Message
            $writes = @(Get-FakeIntuneWrite)
            $writes | Should -HaveCount 2
            $writes[0].Method | Should -Be 'PUT'
            $writes[0].Path | Should -Be "/beta/deviceManagement/configurationPolicies('$($existing['id'])')"
            $body = $writes[0].Body
            $body['name'] | Should -Be 'Existing policy'
            $body['description'] | Should -Be 'Owned by the service desk'
            $body['roleScopeTagIds'] -join ',' | Should -Be '5'
            $text = (ConvertTo-Json -InputObject @($body['settings']) -Depth 30 -Compress).ToLowerInvariant()
            $text | Should -BeLike "*$($unrelated)_1*"
            foreach ($option in $Wanted) { $text | Should -BeLike "*`"$option`"*" }
            # Settings read back from Graph carry an id; only the instance is sent again.
            foreach ($setting in @($body['settings'])) { $setting.Keys | Should -Not -Contain 'id' }
            $writes[1].Path | Should -Be "/beta/deviceManagement/configurationPolicies('$($existing['id'])')/assign"
            $FakeIntune.Collections['configurationPolicies'] | Should -HaveCount 1
        }

        It 'does not read a response without an assignments property as assigned' {
            (& $scriptPath @Arguments -AssignToGroupId $groupA -Confirm:$false).Status | Should -Be 'Applied'
            $FakeIntune.Options['OmitAssignments'] = $true
            (& $scriptPath @Arguments -AssignToGroupId $groupA -WhatIf).Status | Should -Be 'WhatIf'
        }

        It 'finds a policy whose name has an apostrophe and an ampersand' {
            $name = "Sales & Ops' laptops"
            (& $scriptPath @Arguments -ProfileName $name -AssignToGroupId $groupA -Confirm:$false).Status | Should -Be 'Applied'
            $FakeIntune.Requests[0].Uri | Should -BeLike '*Sales%20%26%20Ops%27%27%20laptops*'
            (& $scriptPath @Arguments -ProfileName $name -AssignToGroupId $groupA -Confirm:$false).Status | Should -Be 'AlreadyCompliant'
            $FakeIntune.Collections['configurationPolicies'] | Should -HaveCount 1
        }

        It 'makes the assessment check pass' {
            $before = Get-FakeCollectorRow -Collector 'Get-IntuneEndpointHardeningConfig.ps1' -CheckId $CheckId
            $before.Status | Should -Be 'Fail'
            (& $scriptPath @Arguments -AssignToGroupId $groupA -Confirm:$false).Status | Should -Be 'Applied'
            $after = Get-FakeCollectorRow -Collector 'Get-IntuneEndpointHardeningConfig.ps1' -CheckId $CheckId
            $after.Status | Should -Be 'Pass' -Because $after.CurrentValue
        }
    }

    Context 'INTUNE-FIREWALL-001 specifics' {
        BeforeAll {
            $scriptPath = Join-Path $intuneScripts 'INTUNE-FIREWALL-001.ps1'
            $prefix = 'vendor_msft_firewall_mdmstore'
        }

        It 'sends each profile switch with the template ids Intune publishes and the inbound action as its child' {
            (& $scriptPath -AssignToGroupId $groupA -Confirm:$false).Status | Should -Be 'Applied'
            $settings = @((Get-FakeIntuneWrite)[0].Body['settings'])
            $settings | Should -HaveCount 3
            $expected = @{
                domain  = @('7714c373-a19a-4b64-ba6d-2e9db04a7684', '120c5dbe-0c88-46f0-b897-2c996d3e5277')
                private = @('1c14f914-69bb-49f8-af5b-e29173a6ee95', '9d55dfae-d55f-4f2a-af03-9a9524f61e76')
                public  = @('e2714734-708e-4286-8ae9-d56821e306a3', 'c38694c7-51a4-4a35-8f64-b10866a04776')
            }
            foreach ($fwProfile in $expected.Keys) {
                $instance = ($settings | Where-Object { $_['settingInstance']['settingDefinitionId'] -eq "$($prefix)_$($fwProfile)profile_enablefirewall" })['settingInstance']
                $instance | Should -Not -BeNullOrEmpty
                $instance['settingInstanceTemplateReference']['settingInstanceTemplateId'] | Should -Be $expected[$fwProfile][0]
                $instance['choiceSettingValue']['settingValueTemplateReference']['settingValueTemplateId'] | Should -Be $expected[$fwProfile][1]
                $instance['choiceSettingValue']['value'] | Should -Be "$($prefix)_$($fwProfile)profile_enablefirewall_true"
                $children = @($instance['choiceSettingValue']['children'])
                $children | Should -HaveCount 1
                $children[0]['settingDefinitionId'] | Should -Be "$($prefix)_$($fwProfile)profile_defaultinboundaction"
                $children[0]['choiceSettingValue']['value'] | Should -Be "$($prefix)_$($fwProfile)profile_defaultinboundaction_1"
            }
        }

        It 'fixes a policy that allows inbound traffic and keeps the child settings an administrator added' {
            $logging = New-FakeChoiceSetting -DefinitionId "$($prefix)_domainprofile_enablelogdroppedpackets" -Value "$($prefix)_domainprofile_enablelogdroppedpackets_true"
            $inboundAllow = New-FakeChoiceSetting -DefinitionId "$($prefix)_domainprofile_defaultinboundaction" -Value "$($prefix)_domainprofile_defaultinboundaction_0"
            $domainSetting = New-FakeChoiceSetting -DefinitionId "$($prefix)_domainprofile_enablefirewall" -Value "$($prefix)_domainprofile_enablefirewall_true" -Children @($logging['settingInstance'], $inboundAllow['settingInstance'])
            Add-FakeIntuneItem -Collection 'configurationPolicies' -Item @{
                name              = 'M365-Assess - Windows Firewall'
                platforms         = 'windows10'
                technologies      = 'mdm,microsoftSense'
                templateReference = @{ templateId = '6078910e-d808-4a9f-a51d-1b8a7bacb7c0_1'; templateFamily = 'endpointSecurityFirewall' }
                settings          = @($domainSetting)
                assignments       = @(@{ target = @{ '@odata.type' = '#microsoft.graph.allDevicesAssignmentTarget' } })
            } | Out-Null

            $result = & $scriptPath -AssignToAll -Confirm:$false
            $result.Status | Should -Be 'Applied' -Because $result.Message
            $settings = @((Get-FakeIntuneWrite)[0].Body['settings'])
            $settings | Should -HaveCount 3
            $domain = ($settings | Where-Object { $_['settingInstance']['settingDefinitionId'] -eq "$($prefix)_domainprofile_enablefirewall" })['settingInstance']
            $childValues = @($domain['choiceSettingValue']['children'] | ForEach-Object { $_['choiceSettingValue']['value'] })
            $childValues | Should -HaveCount 2
            $childValues | Should -Contain "$($prefix)_domainprofile_enablelogdroppedpackets_true"
            $childValues | Should -Contain "$($prefix)_domainprofile_defaultinboundaction_1"
            $childValues | Should -Not -Contain "$($prefix)_domainprofile_defaultinboundaction_0"
        }

        It 'refuses to change a same-named policy that is not an Endpoint security firewall policy' {
            Add-FakeIntuneItem -Collection 'configurationPolicies' -Item @{
                name              = 'M365-Assess - Windows Firewall'
                platforms         = 'windows10'
                technologies      = 'mdm'
                templateReference = @{ templateId = ''; templateFamily = 'none' }
                settings          = @()
                assignments       = @()
            } | Out-Null
            $result = & $scriptPath -AssignToGroupId $groupA -Confirm:$false
            $result.Status | Should -Be 'Failed'
            $result.Message | Should -Match 'not an Endpoint security firewall policy'
            Get-FakeIntuneWrite | Should -HaveCount 0
        }

        It 'reports a failed step when Graph refuses the policy' {
            function Invoke-MgGraphRequest {
                param($Method, $Uri, $Body, $ContentType, $OutputType)
                if ($Method -eq 'GET') { return @{ value = @() } }
                throw 'Response status code does not indicate success: BadRequest (Bad Request).'
            }
            $result = & $scriptPath -AssignToGroupId $groupA -Confirm:$false
            $result.Status | Should -Be 'Failed'
            $result.Message | Should -Match '^Apply failed: .*BadRequest'
        }
    }

    Context 'INTUNE-ENCRYPTION-001 and INTUNE-MOBILECODE-001 specifics' {
        It 'INTUNE-ENCRYPTION-001 sends the BitLocker setting template ids Intune publishes' {
            (& (Join-Path $intuneScripts 'INTUNE-ENCRYPTION-001.ps1') -AssignToGroupId $groupA -Confirm:$false).Status | Should -Be 'Applied'
            $settings = @((Get-FakeIntuneWrite)[0].Body['settings'])
            $settings | Should -HaveCount 3
            $expected = @{
                requiredeviceencryption     = @('20ec1f6e-0d7a-4b6f-9a4f-9ed33e69ce51', '86da5fa5-67cf-48d1-8215-8787a9900ae6', 0)
                encryptionmethodbydrivetype = @('d1625438-8db8-424f-b605-cf001b7a2f97', '7cd99564-6bd0-42c8-be6a-5d92c6c1faaf', 3)
                systemdrivesrecoveryoptions = @('5a350519-4bc6-4443-9c4b-6859a054ff83', '2a756c45-f135-442f-9c01-829a9c9b5407', 7)
            }
            foreach ($name in $expected.Keys) {
                $instance = ($settings | Where-Object { $_['settingInstance']['settingDefinitionId'] -eq "device_vendor_msft_bitlocker_$name" })['settingInstance']
                $instance | Should -Not -BeNullOrEmpty
                $instance['settingInstanceTemplateReference']['settingInstanceTemplateId'] | Should -Be $expected[$name][0]
                $instance['choiceSettingValue']['settingValueTemplateReference']['settingValueTemplateId'] | Should -Be $expected[$name][1]
                @($instance['choiceSettingValue']['children']) | Should -HaveCount $expected[$name][2]
            }
        }

        It 'INTUNE-ENCRYPTION-001 refuses to change a same-named policy of another kind' {
            Add-FakeIntuneItem -Collection 'configurationPolicies' -Item @{
                name = 'M365-Assess - BitLocker'; platforms = 'windows10'; technologies = 'mdm'
                templateReference = @{ templateId = ''; templateFamily = 'none' }; settings = @(); assignments = @()
            } | Out-Null
            $result = & (Join-Path $intuneScripts 'INTUNE-ENCRYPTION-001.ps1') -AssignToGroupId $groupA -Confirm:$false
            $result.Status | Should -Be 'Failed'
            $result.Message | Should -Match 'not an Endpoint security disk encryption policy'
            Get-FakeIntuneWrite | Should -HaveCount 0
        }

        It 'INTUNE-MOBILECODE-001 sets the execution policy asked for and replaces a different one' {
            $path = Join-Path $intuneScripts 'INTUNE-MOBILECODE-001.ps1'
            $option = 'device_vendor_msft_policy_config_admx_powershellexecutionpolicy_enablescripts_executionpolicy'
            (& $path -AssignToGroupId $groupA -Confirm:$false).Status | Should -Be 'Applied'
            (Get-FakeIntuneWrite)[0].RawBody | Should -Match "$($option)_allsigned"
            $FakeIntune.Requests.Clear()

            $result = & $path -ExecutionPolicy RemoteSigned -AssignToGroupId $groupA -Confirm:$false
            $result.Status | Should -Be 'Applied' -Because $result.Message
            $writes = @(Get-FakeIntuneWrite)
            $writes[0].Method | Should -Be 'PUT'
            $writes[0].RawBody | Should -Match "$($option)_remotesigned"
            $writes[0].RawBody | Should -Not -Match "$($option)_allsigned"
            @($writes[0].Body['settings']) | Should -HaveCount 1
        }
    }

    Context 'VPN profile parameters (<_>)' -ForEach 'INTUNE-REMOTEVPN-001', 'INTUNE-VPNCONFIG-001' {
        BeforeAll {
            $scriptPath = Join-Path $intuneScripts "$_.ps1"
            $vpn = @{ ServerAddress = 'vpn.contoso.example'; AssignToGroupId = $groupA }
        }

        It 'rejects azureAD, which Windows VPN profiles do not accept' {
            { & $scriptPath @vpn -ConnectionType ikEv2 -AuthenticationMethod azureAD -WhatIf } | Should -Throw
        }

        It 'accepts the SonicWall Mobile Connect connection type' {
            $result = & $scriptPath @vpn -ConnectionType dellSonicWallMobileConnect -AuthenticationMethod usernameAndPassword -Confirm:$false
            $result.Status | Should -Be 'Applied' -Because $result.Message
            (Get-FakeIntuneWrite)[0].Body['connectionType'] | Should -Be 'dellSonicWallMobileConnect'
        }

        It 'binds the identity certificate profile when one is given' {
            $result = & $scriptPath @vpn -ConnectionType ikEv2 -IdentityCertificateProfileId 'cert-profile-1' -Confirm:$false -WarningVariable warnings
            $result.Status | Should -Be 'Applied' -Because $result.Message
            (Get-FakeIntuneWrite)[0].Body['identityCertificate@odata.bind'] | Should -Be "https://graph.microsoft.com/beta/deviceManagement/deviceConfigurations('cert-profile-1')"
            $warnings | Should -HaveCount 0
        }

        It 'warns when certificate authentication has no certificate profile' {
            $null = & $scriptPath @vpn -ConnectionType ikEv2 -WhatIf -WarningVariable warnings -WarningAction SilentlyContinue
            "$warnings" | Should -Match 'IdentityCertificateProfileId'
        }
    }

    Context 'INTUNE-AUTODISC-001 (MDM user scope)' {
        BeforeAll {
            $scriptPath = Join-Path $intuneScripts 'INTUNE-AUTODISC-001.ps1'
        }

        It 'changes nothing under -WhatIf' {
            (& $scriptPath -WhatIf).Status | Should -Be 'WhatIf'
            Get-FakeIntuneWrite | Should -HaveCount 0
        }

        It 'sets the scope to All when no group is named' {
            $result = & $scriptPath -Confirm:$false
            $result.Status | Should -Be 'Applied' -Because $result.Message
            $writes = @(Get-FakeIntuneWrite)
            $writes | Should -HaveCount 1
            $writes[0].Method | Should -Be 'PATCH'
            $writes[0].Path | Should -Be $mdmPolicyUri
            $writes[0].Body['appliesTo'] | Should -Be 'all'
            (& $scriptPath -Confirm:$false).Status | Should -Be 'AlreadyCompliant'
        }

        It 'sets the scope to Selected and includes each group' {
            $result = & $scriptPath -GroupId $groupA, $groupB -Confirm:$false
            $result.Status | Should -Be 'Applied' -Because $result.Message
            $FakeIntune.MdmPolicy['appliesTo'] | Should -Be 'selected'
            $FakeIntune.MdmGroups -join ',' | Should -Be "$groupA,$groupB"
            $refs = @(Get-FakeIntuneWrite | Where-Object { $_.Path -like '*/includedGroups/$ref' })
            $refs | Should -HaveCount 2
            $refs[0].Body['@odata.id'] | Should -Be "https://graph.microsoft.com/beta/groups/$groupA"
            $FakeIntune.Requests.Clear()
            (& $scriptPath -GroupId $groupA, $groupB -Confirm:$false).Status | Should -Be 'AlreadyCompliant'
            Get-FakeIntuneWrite | Should -HaveCount 0
        }

        It 'adds only the group that is missing' {
            $FakeIntune.MdmPolicy['appliesTo'] = 'selected'
            $FakeIntune.MdmGroups.Add($groupA)
            $result = & $scriptPath -GroupId $groupA, $groupB -Confirm:$false
            $result.Status | Should -Be 'Applied' -Because $result.Message
            $writes = @(Get-FakeIntuneWrite)
            $writes | Should -HaveCount 1
            $writes[0].Body['@odata.id'] | Should -BeLike "*$groupB"
        }

        It 'leaves a scope of All alone when groups are named' {
            $FakeIntune.MdmPolicy['appliesTo'] = 'all'
            (& $scriptPath -GroupId $groupA -Confirm:$false).Status | Should -Be 'AlreadyCompliant'
            Get-FakeIntuneWrite | Should -HaveCount 0
        }

        It 'reports Failed without calling Graph on an app-only connection' {
            # Graph serves the mobility policy to delegated sign-ins only.
            $FakeIntune.Options['AuthType'] = 'AppOnly'
            $result = & $scriptPath -Confirm:$false
            $result.Status | Should -Be 'Failed'
            $result.Message | Should -Match 'delegated sign-ins only'
            $FakeIntune.Requests | Should -HaveCount 0
        }

        It 'makes the assessment check pass' {
            $before = Get-FakeCollectorRow -Collector 'Get-IntuneAutoDiscConfig.ps1' -CheckId 'INTUNE-AUTODISC-001'
            $before.Status | Should -Be 'Warning'
            (& $scriptPath -Confirm:$false).Status | Should -Be 'Applied'
            $after = Get-FakeCollectorRow -Collector 'Get-IntuneAutoDiscConfig.ps1' -CheckId 'INTUNE-AUTODISC-001'
            $after.Status | Should -Be 'Pass'
            $after.CurrentValue | Should -Be 'MDM user scope: All'
        }
    }

    Context 'INTUNE-ENROLL-001 (personal device enrollment)' {
        BeforeAll {
            $scriptPath = Join-Path $intuneScripts 'INTUNE-ENROLL-001.ps1'
            $restrictionType = '#microsoft.graph.deviceEnrollmentPlatformRestrictionsConfiguration'
            function New-FakeRestriction {
                param([string]$Id, [int]$Priority)
                $item = @{ '@odata.type' = $restrictionType; id = $Id; priority = $Priority; displayName = $Id }
                foreach ($platform in 'iosRestriction', 'androidRestriction', 'androidForWorkRestriction', 'windowsRestriction', 'macOSRestriction') {
                    $item[$platform] = @{ platformBlocked = $false; personalDeviceEnrollmentBlocked = $false; osMinimumVersion = '10.0' }
                }
                $item
            }
        }

        AfterAll { Remove-Item -Path Function:\New-FakeRestriction -ErrorAction SilentlyContinue }

        It 'changes nothing under -WhatIf' {
            Add-FakeIntuneItem -Collection 'deviceEnrollmentConfigurations' -Item (New-FakeRestriction -Id 'tenant_DefaultPlatformRestrictions' -Priority 0) | Out-Null
            (& $scriptPath -WhatIf).Status | Should -Be 'WhatIf'
            Get-FakeIntuneWrite | Should -HaveCount 0
        }

        It 'blocks personal enrollment on the default restriction and keeps its other settings' {
            Add-FakeIntuneItem -Collection 'deviceEnrollmentConfigurations' -Item @{ '@odata.type' = '#microsoft.graph.deviceEnrollmentLimitConfiguration'; id = 'tenant_DefaultLimit'; priority = 0; limit = 5 } | Out-Null
            Add-FakeIntuneItem -Collection 'deviceEnrollmentConfigurations' -Item (New-FakeRestriction -Id 'tenant_DefaultPlatformRestrictions' -Priority 0) | Out-Null
            $result = & $scriptPath -Confirm:$false
            $result.Status | Should -Be 'Applied' -Because $result.Message
            $writes = @(Get-FakeIntuneWrite)
            $writes | Should -HaveCount 1
            $writes[0].Method | Should -Be 'PATCH'
            $writes[0].Path | Should -Be '/beta/deviceManagement/deviceEnrollmentConfigurations/tenant_DefaultPlatformRestrictions'
            $writes[0].Body['@odata.type'] | Should -Be $restrictionType
            foreach ($platform in 'iosRestriction', 'androidRestriction', 'androidForWorkRestriction', 'windowsRestriction', 'macOSRestriction') {
                $writes[0].Body[$platform]['personalDeviceEnrollmentBlocked'] | Should -BeTrue
                $writes[0].Body[$platform]['osMinimumVersion'] | Should -Be '10.0'
            }
            (& $scriptPath -Confirm:$false).Status | Should -Be 'AlreadyCompliant'
            (Get-FakeCollectorRow -Collector 'Get-IntuneSecurityConfig.ps1' -CheckId 'INTUNE-ENROLL-001').Status | Should -Be 'Pass'
        }

        It 'changes the default restriction (priority 0), wherever it is in the list' {
            Add-FakeIntuneItem -Collection 'deviceEnrollmentConfigurations' -Item (New-FakeRestriction -Id 'custom-restriction' -Priority 1) | Out-Null
            Add-FakeIntuneItem -Collection 'deviceEnrollmentConfigurations' -Item (New-FakeRestriction -Id 'tenant_DefaultPlatformRestrictions' -Priority 0) | Out-Null
            $null = & $scriptPath -Platform windowsRestriction -Confirm:$false
            $writes = @(Get-FakeIntuneWrite)
            $writes[0].Path | Should -BeLike '*/tenant_DefaultPlatformRestrictions'
            $writes[0].Body.Keys | Should -Contain 'windowsRestriction'
            $writes[0].Body.Keys | Should -Not -Contain 'iosRestriction'
        }

        It 'fails with a clear message when Intune returns no platform restriction' {
            $result = & $scriptPath -Confirm:$false
            $result.Status | Should -Be 'Failed'
            $result.Message | Should -Match 'no default device platform restriction'
            Get-FakeIntuneWrite | Should -HaveCount 0
        }
    }

    Context 'INTUNE-ENROLLMENT-001 (device limit)' {
        BeforeAll {
            $scriptPath = Join-Path $intuneScripts 'INTUNE-ENROLLMENT-001.ps1'
            $limitType = '#microsoft.graph.deviceEnrollmentLimitConfiguration'
        }

        It 'lowers the default limit, not a custom restriction listed before it' {
            Add-FakeIntuneItem -Collection 'deviceEnrollmentConfigurations' -Item @{ '@odata.type' = $limitType; id = 'custom-limit'; priority = 1; limit = 3 } | Out-Null
            Add-FakeIntuneItem -Collection 'deviceEnrollmentConfigurations' -Item @{ '@odata.type' = $limitType; id = 'tenant_DefaultLimit'; priority = 0; limit = 15 } | Out-Null
            (& $scriptPath -WhatIf).Status | Should -Be 'WhatIf'
            Get-FakeIntuneWrite | Should -HaveCount 0

            $result = & $scriptPath -Confirm:$false
            $result.Status | Should -Be 'Applied' -Because $result.Message
            $writes = @(Get-FakeIntuneWrite)
            $writes | Should -HaveCount 1
            $writes[0].Method | Should -Be 'PATCH'
            $writes[0].Path | Should -Be '/beta/deviceManagement/deviceEnrollmentConfigurations/tenant_DefaultLimit'
            $writes[0].Body['@odata.type'] | Should -Be $limitType
            $writes[0].Body['limit'] | Should -Be 5
        }

        It 'keeps an existing lower limit' {
            Add-FakeIntuneItem -Collection 'deviceEnrollmentConfigurations' -Item @{ '@odata.type' = $limitType; id = 'tenant_DefaultLimit'; priority = 0; limit = 2 } | Out-Null
            (& $scriptPath -Limit 5 -Confirm:$false).Status | Should -Be 'AlreadyCompliant'
            Get-FakeIntuneWrite | Should -HaveCount 0
        }

        It 'fails with a clear message when Intune returns no limit restriction' {
            $result = & $scriptPath -Confirm:$false
            $result.Status | Should -Be 'Failed'
            $result.Message | Should -Match 'no device limit restriction'
        }

        It 'makes the assessment check pass' {
            Add-FakeIntuneItem -Collection 'deviceEnrollmentConfigurations' -Item @{ '@odata.type' = $limitType; id = 'tenant_DefaultLimit'; priority = 0; limit = 15 } | Out-Null
            $before = Get-FakeCollectorRow -Collector 'Get-IntuneSecurityConfig.ps1' -CheckId 'INTUNE-ENROLLMENT-001'
            $before.Status | Should -Be 'Warning'
            (& $scriptPath -Confirm:$false).Status | Should -Be 'Applied'
            $after = Get-FakeCollectorRow -Collector 'Get-IntuneSecurityConfig.ps1' -CheckId 'INTUNE-ENROLLMENT-001'
            $after.Status | Should -Be 'Pass'
            $after.CurrentValue | Should -Be '5 devices per user'
        }
    }

    Context 'INTUNE-SECURITY-001 (Windows compliance policy)' {
        BeforeAll {
            $scriptPath = Join-Path $intuneScripts 'INTUNE-SECURITY-001.ps1'
            $policyType = '#microsoft.graph.windows10CompliancePolicy'
        }

        It 'changes nothing under -WhatIf' {
            (& $scriptPath -AssignToGroupId $groupA -WhatIf).Status | Should -Be 'WhatIf'
            Get-FakeIntuneWrite | Should -HaveCount 0
        }

        It 'creates the policy with its block action and assigns it, then is compliant' {
            $result = & $scriptPath -AssignToGroupId $groupA -Confirm:$false
            $result.Status | Should -Be 'Applied' -Because $result.Message
            $writes = @(Get-FakeIntuneWrite)
            $writes | Should -HaveCount 2
            $writes[0].Method | Should -Be 'POST'
            $writes[0].Path | Should -Be '/beta/deviceManagement/deviceCompliancePolicies'
            $writes[0].Body['@odata.type'] | Should -Be $policyType
            $writes[0].Body['bitLockerEnabled'] | Should -BeTrue
            $writes[0].Body['secureBootEnabled'] | Should -BeTrue
            # Graph refuses a compliance policy that has no scheduled block action.
            $writes[0].Body['scheduledActionsForRule'][0]['scheduledActionConfigurations'][0]['actionType'] | Should -Be 'block'
            $writes[1].Path | Should -Be "/beta/deviceManagement/deviceCompliancePolicies/$($FakeIntune.Collections['deviceCompliancePolicies'][0]['id'])/assign"
            $writes[1].RawBody | Should -Match '"assignments"\s*:\s*\['
            $writes[1].Body['assignments'][0]['target']['groupId'] | Should -Be $groupA
            $FakeIntune.Requests.Clear()

            (& $scriptPath -AssignToGroupId $groupA -Confirm:$false).Status | Should -Be 'AlreadyCompliant'
            Get-FakeIntuneWrite | Should -HaveCount 0
        }

        It 'assigns to all licensed users with -AssignToAll' {
            (& $scriptPath -AssignToAll -Confirm:$false).Status | Should -Be 'Applied'
            $assign = (Get-FakeIntuneWrite)[-1]
            $assign.RawBody | Should -Match '"assignments"\s*:\s*\['
            @($assign.Body['assignments']) | Should -HaveCount 1
            $assign.Body['assignments'][0]['target']['@odata.type'] | Should -Be '#microsoft.graph.allLicensedUsersAssignmentTarget'
        }

        It 'updates a drifted policy without resending its scheduled actions' {
            $existing = Add-FakeIntuneItem -Collection 'deviceCompliancePolicies' -Item @{ '@odata.type' = $policyType; displayName = 'Existing policy'; bitLockerEnabled = $false; secureBootEnabled = $true; assignments = @() }
            (& $scriptPath -ProfileName 'Existing policy' -AssignToGroupId $groupA -Confirm:$false).Status | Should -Be 'Applied'
            $writes = @(Get-FakeIntuneWrite)
            $writes | Should -HaveCount 2
            $writes[0].Method | Should -Be 'PATCH'
            $writes[0].Path | Should -Be "/beta/deviceManagement/deviceCompliancePolicies/$($existing['id'])"
            $writes[0].Body.Keys | Should -Not -Contain 'scheduledActionsForRule'
            $writes[0].Body['bitLockerEnabled'] | Should -BeTrue
            $FakeIntune.Collections['deviceCompliancePolicies'] | Should -HaveCount 1
        }

        It 'does not read a response without an assignments property as assigned' {
            (& $scriptPath -AssignToGroupId $groupA -Confirm:$false).Status | Should -Be 'Applied'
            $FakeIntune.Options['OmitAssignments'] = $true
            (& $scriptPath -AssignToGroupId $groupA -WhatIf).Status | Should -Be 'WhatIf'
        }

        It 'finds a policy whose name has an apostrophe and an ampersand' {
            $name = "Sales & Ops' laptops"
            (& $scriptPath -ProfileName $name -AssignToGroupId $groupA -Confirm:$false).Status | Should -Be 'Applied'
            $FakeIntune.Requests[0].Uri | Should -BeLike '*Sales%20%26%20Ops%27%27%20laptops*'
            (& $scriptPath -ProfileName $name -AssignToGroupId $groupA -Confirm:$false).Status | Should -Be 'AlreadyCompliant'
            $FakeIntune.Collections['deviceCompliancePolicies'] | Should -HaveCount 1
        }

        It 'makes the assessment check pass' {
            $before = Get-FakeCollectorRow -Collector 'Get-IntuneSecurityConfig.ps1' -CheckId 'INTUNE-SECURITY-001'
            $before.Status | Should -Be 'Fail'
            (& $scriptPath -AssignToGroupId $groupA -Confirm:$false).Status | Should -Be 'Applied'
            $after = Get-FakeCollectorRow -Collector 'Get-IntuneSecurityConfig.ps1' -CheckId 'INTUNE-SECURITY-001'
            $after.Status | Should -Be 'Pass'
        }
    }

    Context 'INTUNE-INVENTORY-001 (device categories)' {
        BeforeAll {
            $scriptPath = Join-Path $intuneScripts 'INTUNE-INVENTORY-001.ps1'
        }

        It 'changes nothing under -WhatIf' {
            (& $scriptPath -CategoryName 'Kiosk' -WhatIf).Status | Should -Be 'WhatIf'
            Get-FakeIntuneWrite | Should -HaveCount 0
        }

        It 'creates only the categories that are missing, then is compliant' {
            Add-FakeIntuneItem -Collection 'deviceCategories' -Item @{ displayName = 'Kiosk' } | Out-Null
            $FakeIntune.Overview['enrolledDeviceCount'] = 3
            $result = & $scriptPath -CategoryName 'Kiosk', 'Corporate laptop' -Confirm:$false
            $result.Status | Should -Be 'Applied' -Because $result.Message
            $writes = @(Get-FakeIntuneWrite)
            $writes | Should -HaveCount 1
            $writes[0].Method | Should -Be 'POST'
            $writes[0].Path | Should -Be '/beta/deviceManagement/deviceCategories'
            $writes[0].Body['displayName'] | Should -Be 'Corporate laptop'
            (& $scriptPath -CategoryName 'Kiosk', 'Corporate laptop' -Confirm:$false).Status | Should -Be 'AlreadyCompliant'
            (Get-FakeCollectorRow -Collector 'Get-IntuneInventoryConfig.ps1' -CheckId 'INTUNE-INVENTORY-001').Status | Should -Be 'Pass'
        }
    }

    Context 'INTUNE-MOBILEENCRYPT-001 (mobile compliance policies)' {
        BeforeAll {
            $scriptPath = Join-Path $intuneScripts 'INTUNE-MOBILEENCRYPT-001.ps1'
            function Add-FakeCompliancePolicy {
                param([string]$Type, [string]$Id, [hashtable]$Settings = @{})
                Add-FakeIntuneItem -Collection 'deviceCompliancePolicies' -Item (@{ '@odata.type' = "#microsoft.graph.$Type"; id = $Id; displayName = $Id; assignments = @() } + $Settings) | Out-Null
            }
        }

        AfterAll { Remove-Item -Path Function:\Add-FakeCompliancePolicy -ErrorAction SilentlyContinue }

        It 'requires encryption on the iOS and Android policies the assessment reads, and nothing else' {
            Add-FakeCompliancePolicy -Type 'iosCompliancePolicy' -Id 'ios-1' -Settings @{ passcodeRequired = $false }
            Add-FakeCompliancePolicy -Type 'androidCompliancePolicy' -Id 'android-1' -Settings @{ storageRequireEncryption = $false }
            Add-FakeCompliancePolicy -Type 'androidDeviceOwnerCompliancePolicy' -Id 'android-2' -Settings @{ storageRequireEncryption = $true }
            Add-FakeCompliancePolicy -Type 'androidForWorkCompliancePolicy' -Id 'legacy-1' -Settings @{ storageRequireEncryption = $false }
            Add-FakeCompliancePolicy -Type 'windows10CompliancePolicy' -Id 'windows-1' -Settings @{ storageRequireEncryption = $false }
            Add-FakeCompliancePolicy -Type 'macOSCompliancePolicy' -Id 'mac-1' -Settings @{ storageRequireEncryption = $false }

            (& $scriptPath -WhatIf).Status | Should -Be 'WhatIf'
            Get-FakeIntuneWrite | Should -HaveCount 0

            $result = & $scriptPath -Confirm:$false
            $result.Status | Should -Be 'Applied' -Because $result.Message
            $writes = @(Get-FakeIntuneWrite)
            ($writes | ForEach-Object { "$($_.Method) $($_.Path)" } | Sort-Object) -join ';' |
                Should -Be 'PATCH /beta/deviceManagement/deviceCompliancePolicies/android-1;PATCH /beta/deviceManagement/deviceCompliancePolicies/ios-1'
            $ios = ($writes | Where-Object { $_.Path -like '*/ios-1' }).Body
            $ios['@odata.type'] | Should -Be '#microsoft.graph.iosCompliancePolicy'
            $ios['passcodeRequired'] | Should -BeTrue
            $android = ($writes | Where-Object { $_.Path -like '*/android-1' }).Body
            $android['@odata.type'] | Should -Be '#microsoft.graph.androidCompliancePolicy'
            $android['storageRequireEncryption'] | Should -BeTrue

            (& $scriptPath -Confirm:$false).Status | Should -Be 'AlreadyCompliant'
            (Get-FakeCollectorRow -Collector 'Get-IntuneMobileEncryptConfig.ps1' -CheckId 'INTUNE-MOBILEENCRYPT-001').Status | Should -Not -Contain 'Fail'
        }

        It 'warns once when a platform has no compliance policy to change' {
            Add-FakeCompliancePolicy -Type 'androidCompliancePolicy' -Id 'android-1' -Settings @{ storageRequireEncryption = $false }
            $result = & $scriptPath -Confirm:$false -WarningVariable warnings -WarningAction SilentlyContinue
            $result.Status | Should -Be 'Applied' -Because $result.Message
            $warnings | Should -HaveCount 1
            "$warnings" | Should -Match 'No iOS compliance policy'
        }
    }
}

Describe 'Intune remediation script <CheckId> coding guards' -ForEach $script:auditedCases {
    BeforeAll {
        $path = Join-Path (Resolve-Path (Join-Path $PSScriptRoot '../../../src/M365-Assess')).Path "Remediate/Scripts/Intune/$CheckId.ps1"
        $text = Get-Content -Path $path -Raw
        $ast = [System.Management.Automation.Language.Parser]::ParseFile($path, [ref]$null, [ref]$null)
    }

    It 'wraps an if that yields a list in @( ) instead of assigning the if (T-0950)' {
        $unrolled = @($ast.FindAll({
                    param($node)
                    $node -is [System.Management.Automation.Language.AssignmentStatementAst] -and
                    $node.Right -is [System.Management.Automation.Language.IfStatementAst] -and
                    $node.Right.Extent.Text -match '\{\s*@\('
                }, $true))
        $unrolled | Should -HaveCount 0 -Because 'write $x = @(if (...) { ... }) so one item stays an array'
    }

    It 'never counts a possibly missing assignments property with @(...).Count' {
        # @($null).Count is 1, so a response without the property would read as assigned.
        $text | Should -Not -Match "@\(\`$State\['assignments'\]\)\.Count"
    }

    It 'does not send properties that belong to another resource type' -Skip:$CompliancePolicy {
        $text | Should -Not -Match 'scheduledActionsForRule'
    }
}
