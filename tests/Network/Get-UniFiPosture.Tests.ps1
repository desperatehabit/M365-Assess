#Requires -Modules Pester
<#
.SYNOPSIS
    Tests for Network/Get-UniFiPosture.ps1 (EPIC-047).
.DESCRIPTION
    Grading is tested from the synthetic site data in tests/Fixtures/Network. The live
    paths are tested with Invoke-RestMethod mocked to answer from the same fixture, so
    every request the collector would send is seen and checked. Nothing here reaches a
    real controller.

    Variables the mock reads are named $mock* and are plain (not $script:) variables:
    the mock body runs beneath the collector script, where $script: is the collector's
    own scope and a short name could collide with one of the collector's variables.
#>

Describe 'Get-UniFiPosture' {
    BeforeAll {
        $script:collector = Join-Path -Path $PSScriptRoot -ChildPath '../../src/M365-Assess/Network/Get-UniFiPosture.ps1'
        $script:fixturePath = Join-Path -Path $PSScriptRoot -ChildPath '../Fixtures/Network/unifi-sites-synthetic.json'

        function Get-TestSiteData {
            # A fresh, editable copy of the synthetic site data.
            Get-Content -Path $script:fixturePath -Raw | ConvertFrom-Json -AsHashtable
        }
        function Get-TestFact {
            param([Parameter(Mandatory)]$Report, [Parameter(Mandatory)][string]$CheckId, [string]$Device)
            $Report.facts | Where-Object { $_.checkId -eq $CheckId -and (-not $Device -or $_.deviceExternalId -eq $Device) }
        }
        function Get-TestWifiFact {
            # The Wi-Fi result is the same on every access point; return the first.
            param([Parameter(Mandatory)]$Data, [Parameter(Mandatory)][string]$CheckId)
            $report = & $script:collector -InputObject $Data
            Get-TestFact -Report $report -CheckId $CheckId | Select-Object -First 1
        }
        function ConvertTo-TestSecureString {
            param([Parameter(Mandatory)][string]$Text)
            ConvertTo-SecureString -String $Text -AsPlainText -Force
        }
    }

    Context 'the synthetic site' {
        BeforeAll {
            $script:report = & $script:collector -InputPath $script:fixturePath
            $script:reportJson = $script:report | ConvertTo-Json -Depth 20
        }

        It 'reports the adopted devices in the portal fleet-device shape' {
            $script:report.collectorKind | Should -Be 'unifi'
            $script:report.collectedAt | Should -Be '2026-12-01T12:00:00.000Z'
            $script:report.devices.externalId | Should -Be @(
                'unifi:00:00:5e:00:53:10', 'unifi:00:00:5e:00:53:11', 'unifi:00:00:5e:00:53:12', 'unifi:00:00:5e:00:53:13')
            $accessPoint = $script:report.devices[0]
            $accessPoint.source | Should -Be 'network-collector'
            $accessPoint.kind | Should -Be 'wireless'
            $accessPoint.platform | Should -Be 'unifi'
            $accessPoint.hostname | Should -Be 'AP-Lobby'
            $accessPoint.serial | Should -Be '00005E005310'
            $accessPoint.macAddress | Should -Be '00:00:5e:00:53:10'
            $accessPoint.osName | Should -Be 'UniFi'
            $accessPoint.osVersion | Should -Be '6.6.77.15402'
            $accessPoint.vendor | Should -Be 'Ubiquiti'
            $accessPoint.model | Should -Be 'U6LR'
            $accessPoint.ipAddress | Should -Be '192.0.2.21'
            $accessPoint.lastSeenAt | Should -Be '2026-12-01T12:00:00.000Z'
        }

        It 'reports switches and gateways as network devices' {
            $script:report.devices[2].kind | Should -Be 'network'
            $script:report.devices[3].kind | Should -Be 'network'
        }

        It 'names a device that has no name after its model and MAC address' {
            $script:report.devices[3].hostname | Should -Be 'UXGPRO-005313'
        }

        It 'leaves out a device that is not adopted' {
            $script:report.devices.externalId | Should -Not -Contain 'unifi:00:00:5e:00:53:14'
        }

        It 'grades firmware as <Grade> for <Device>' -ForEach @(
            @{ Device = 'unifi:00:00:5e:00:53:10'; Grade = 'pass'; Summary = 'Running firmware 6.6.77.15402; the controller offers no newer version' }
            @{ Device = 'unifi:00:00:5e:00:53:11'; Grade = 'fail'; Summary = 'Running firmware 4.0.69.10871; the controller offers 4.0.80.10875' }
            @{ Device = 'unifi:00:00:5e:00:53:12'; Grade = 'fail'; Summary = 'The controller marks model US24P250 as end of life or unsupported (running firmware 7.1.26.15869)' }
            @{ Device = 'unifi:00:00:5e:00:53:13'; Grade = 'review'; Summary = 'Running firmware 4.1.13.16999; the controller did not say whether newer firmware is available' }
        ) {
            $fact = Get-TestFact -Report $script:report -CheckId 'NET-FW-PATCH-001' -Device $Device
            $fact.status | Should -Be $Grade
            $fact.summary | Should -Be $Summary
            $fact.factKind | Should -Be 'firmware'
            $fact.raw.gradedFrom | Should -Be 'controller'
        }

        It 'fails corporate Wi-Fi on every access point for a short pre-shared key' {
            $facts = @(Get-TestFact -Report $script:report -CheckId 'WIFI-CORP-001')
            $facts.deviceExternalId | Should -Be @('unifi:00:00:5e:00:53:10', 'unifi:00:00:5e:00:53:11')
            foreach ($fact in $facts) {
                $fact.status | Should -Be 'fail'
                $fact.factKind | Should -Be 'wireless-encryption'
                $fact.summary | Should -Be "'Synth-Staff-PSK' uses a pre-shared key shorter than 20 characters"
                $fact.currentValue | Should -Be 'Synth-Corp: WPA2-Enterprise; Synth-Staff-PSK: WPA2-Personal'
            }
        }

        It 'ignores a disabled SSID' {
            $fact = Get-TestFact -Report $script:report -CheckId 'WIFI-CORP-001' | Select-Object -First 1
            $fact.raw.ssids.name | Should -Not -Contain 'Synth-Old-Open'
        }

        It 'passes guest Wi-Fi that is on its own VLAN with isolation' {
            $facts = @(Get-TestFact -Report $script:report -CheckId 'WIFI-GUEST-001')
            $facts.Count | Should -Be 2
            foreach ($fact in $facts) {
                $fact.status | Should -Be 'pass'
                $fact.factKind | Should -Be 'custom'
                $fact.currentValue | Should -Be 'Synth-Guest: VLAN 40, client isolation on'
            }
        }

        It 'emits one fact per device and check, and one finding per check' {
            $script:report.facts.Count | Should -Be 8
            $byCheck = @{}
            foreach ($finding in $script:report.findings) { $byCheck[$finding.checkId] = $finding }
            $byCheck.Keys | Sort-Object | Should -Be @('NET-FW-PATCH-001', 'WIFI-CORP-001', 'WIFI-GUEST-001')
            $byCheck['NET-FW-PATCH-001'].status | Should -Be 'Fail'
            $byCheck['NET-FW-PATCH-001'].evidence.failingDevices | Should -Be 2
            $byCheck['WIFI-CORP-001'].status | Should -Be 'Fail'
            $byCheck['WIFI-GUEST-001'].status | Should -Be 'Pass'
        }

        It 'never copies a passphrase, key or any x_ field into the report' {
            $script:reportJson | Should -Not -Match 'SYNTHETIC-SECRET'
            $script:reportJson | Should -Not -Match 'x_passphrase|x_iapp_key|x_authkey|x_wan_password|private_preshared_keys'
        }

        It 'writes the report to -OutputPath' {
            $path = Join-Path -Path $TestDrive -ChildPath 'unifi-report.json'
            $null = & $script:collector -InputPath $script:fixturePath -OutputPath $path
            $text = Get-Content -Path $path -Raw
            $text | Should -Not -Match 'SYNTHETIC-SECRET'
            $loaded = $text | ConvertFrom-Json
            $loaded.schemaVersion | Should -Be '1.0.0'
            $loaded.devices.Count | Should -Be 4
            $loaded.facts.Count | Should -Be 8
        }
    }

    Context 'corporate SSID grading' {
        BeforeEach {
            $data = Get-TestSiteData
            # Leave one corporate SSID to vary; drop the pre-shared-key one.
            $data.sites[0].wlans = @($data.sites[0].wlans | Where-Object { $_.name -ne 'Synth-Staff-PSK' })
            $corporate = $data.sites[0].wlans | Where-Object { $_.name -eq 'Synth-Corp' }
        }

        It 'passes when every corporate SSID is WPA2-Enterprise' {
            $fact = Get-TestWifiFact -Data $data -CheckId 'WIFI-CORP-001'
            $fact.status | Should -Be 'pass'
            $fact.summary | Should -Be 'All 1 corporate SSID(s) use WPA2-Enterprise or WPA3-Enterprise'
        }

        It 'labels WPA3-Enterprise and the WPA2/WPA3 transition mode' {
            $corporate.wpa3_support = $true
            (Get-TestWifiFact -Data $data -CheckId 'WIFI-CORP-001').currentValue | Should -Be 'Synth-Corp: WPA3-Enterprise'
            $corporate.wpa3_transition = $true
            $fact = Get-TestWifiFact -Data $data -CheckId 'WIFI-CORP-001'
            $fact.currentValue | Should -Be 'Synth-Corp: WPA2/WPA3-Enterprise'
            $fact.status | Should -Be 'pass'
        }

        It 'fails an SSID with security <Security> and WPA mode <WpaMode>' -ForEach @(
            @{ Security = 'open'; WpaMode = ''; Note = 'has no encryption' }
            @{ Security = 'wep'; WpaMode = ''; Note = 'uses WEP' }
            @{ Security = 'wpapsk'; WpaMode = 'auto'; Note = 'allows WPA1' }
            @{ Security = 'wpapsk'; WpaMode = 'wpa1'; Note = 'allows WPA1' }
        ) {
            $corporate.security = $Security
            $corporate.wpa_mode = $WpaMode
            $corporate.x_passphrase = 'SYNTHETIC-SECRET-a-long-enough-passphrase'
            $fact = Get-TestWifiFact -Data $data -CheckId 'WIFI-CORP-001'
            $fact.status | Should -Be 'fail'
            $fact.summary | Should -Be "'Synth-Corp' $Note"
        }

        It 'reviews, and does not pass, a long pre-shared key' {
            $corporate.security = 'wpapsk'
            $corporate.x_passphrase = 'SYNTHETIC-SECRET-a-long-enough-passphrase'
            $fact = Get-TestWifiFact -Data $data -CheckId 'WIFI-CORP-001'
            $fact.status | Should -Be 'review'
            $fact.summary | Should -Match 'confirm it is rotated when staff leave'
            $fact.raw.ssids[0].keyLengthAccepted | Should -BeTrue
        }

        It 'measures the pre-shared key against -MinimumPskLength' {
            $corporate.security = 'wpapsk'
            $corporate.x_passphrase = 'SYNTHETIC-SECRET-s'
            $atLimit = & $script:collector -InputObject $data -MinimumPskLength 18
            (Get-TestFact -Report $atLimit -CheckId 'WIFI-CORP-001' | Select-Object -First 1).status | Should -Be 'review'
            $overLimit = & $script:collector -InputObject $data -MinimumPskLength 19
            (Get-TestFact -Report $overLimit -CheckId 'WIFI-CORP-001' | Select-Object -First 1).status | Should -Be 'fail'
        }

        It 'reviews per-user pre-shared keys without measuring the shared key' {
            $corporate.security = 'wpapsk'
            $corporate.x_passphrase = 'short'
            $corporate.private_preshared_keys_enabled = $true
            $fact = Get-TestWifiFact -Data $data -CheckId 'WIFI-CORP-001'
            $fact.status | Should -Be 'review'
            $fact.summary | Should -Match 'per-user pre-shared keys'
        }

        It 'reviews a security type it does not recognise' {
            $corporate.security = 'something-new'
            $fact = Get-TestWifiFact -Data $data -CheckId 'WIFI-CORP-001'
            $fact.status | Should -Be 'review'
            $fact.currentValue | Should -Be 'Synth-Corp: something-new'
        }

        It 'passes with a note when the site has no corporate SSID' {
            $data.sites[0].wlans = @($data.sites[0].wlans | Where-Object { $_.name -eq 'Synth-Guest' })
            $fact = Get-TestWifiFact -Data $data -CheckId 'WIFI-CORP-001'
            $fact.status | Should -Be 'pass'
            $fact.summary | Should -Be 'No corporate SSID is enabled'
        }
    }

    Context 'guest SSID grading' {
        BeforeEach {
            $data = Get-TestSiteData
            $guest = $data.sites[0].wlans | Where-Object { $_.name -eq 'Synth-Guest' }
            $guestNetwork = $data.sites[0].networks | Where-Object { $_.name -eq 'Guest' }
        }

        It 'fails a guest SSID that shares its network with a corporate SSID' {
            $guest.networkconf_id = 'synthnet0001'
            $fact = Get-TestWifiFact -Data $data -CheckId 'WIFI-GUEST-001'
            $fact.status | Should -Be 'fail'
            $fact.summary | Should -Be "'Synth-Guest' shares its network with a corporate SSID"
            $fact.raw.ssids[0].sharedWithCorporateSsid | Should -BeTrue
        }

        It 'fails a guest SSID that is not on a VLAN' {
            $guestNetwork.vlan_enabled = $false
            $fact = Get-TestWifiFact -Data $data -CheckId 'WIFI-GUEST-001'
            $fact.status | Should -Be 'fail'
            $fact.summary | Should -Be "'Synth-Guest' is not on a dedicated VLAN"
            $fact.currentValue | Should -Be 'Synth-Guest: no VLAN, client isolation on'
        }

        It 'fails a guest network whose SSID has client isolation off' {
            $guest.is_guest = $false
            $guest.l2_isolation = $false
            $fact = Get-TestWifiFact -Data $data -CheckId 'WIFI-GUEST-001'
            $fact.status | Should -Be 'fail'
            $fact.summary | Should -Be "'Synth-Guest' is on VLAN 40 but client isolation is off"
        }

        It 'reviews a guest SSID on a VLAN whose network is not marked isolated' {
            $guestNetwork.purpose = 'corporate'
            $fact = Get-TestWifiFact -Data $data -CheckId 'WIFI-GUEST-001'
            $fact.status | Should -Be 'review'
            $fact.summary | Should -Match 'confirm firewall rules block it from corporate networks'
        }

        It 'passes a guest SSID on a corporate-purpose VLAN that has network isolation on' {
            $guestNetwork.purpose = 'corporate'
            $guestNetwork.network_isolation_enabled = $true
            (Get-TestWifiFact -Data $data -CheckId 'WIFI-GUEST-001').status | Should -Be 'pass'
        }

        It 'reviews a guest SSID when the network configuration was not read' {
            $data.sites[0].Remove('networks')
            $fact = Get-TestWifiFact -Data $data -CheckId 'WIFI-GUEST-001'
            $fact.status | Should -Be 'review'
            $fact.summary | Should -Match 'the network configuration was not read'
        }

        It 'passes with a note when the site has no guest SSID' {
            $data.sites[0].wlans = @($data.sites[0].wlans | Where-Object { $_.name -ne 'Synth-Guest' })
            $fact = Get-TestWifiFact -Data $data -CheckId 'WIFI-GUEST-001'
            $fact.status | Should -Be 'pass'
            $fact.summary | Should -Be 'No guest SSID is enabled'
        }
    }

    Context 'incomplete site data' {
        BeforeEach {
            $data = Get-TestSiteData
        }

        It 'reviews both Wi-Fi checks when the WLAN configuration was not read' {
            $data.sites[0].Remove('wlans')
            $report = & $script:collector -InputObject $data
            (Get-TestFact -Report $report -CheckId 'WIFI-CORP-001').status | Sort-Object -Unique | Should -Be 'review'
            (Get-TestFact -Report $report -CheckId 'WIFI-GUEST-001').status | Sort-Object -Unique | Should -Be 'review'
        }

        It 'warns and reports no Wi-Fi facts when SSIDs are enabled but no access point is adopted' {
            $data.sites[0].devices = @($data.sites[0].devices | Where-Object { $_.type -ne 'uap' })
            $report = & $script:collector -InputObject $data
            $report.devices.Count | Should -Be 2
            $report.facts.checkId | Sort-Object -Unique | Should -Be 'NET-FW-PATCH-001'
            $report.warnings | Should -Be @("Site 'default': 3 SSID(s) are enabled but no access point is adopted, so the Wi-Fi checks were not reported.")
        }

        It 'skips a device with no usable MAC address and says so' {
            $data.sites[0].devices[2].mac = 'not-a-mac'
            $report = & $script:collector -InputObject $data
            $report.devices.Count | Should -Be 3
            $report.warnings | Should -Contain "Site 'default': a device without a valid MAC address was skipped."
        }

        It 'returns an empty report for a site with nothing in it' {
            $report = & $script:collector -InputObject @{ collectedAt = '2026-12-01T12:00:00Z'; sites = @(@{ name = 'empty' }) }
            $report.devices.Count | Should -Be 0
            $report.facts.Count | Should -Be 0
            $report.findings.Count | Should -Be 0
        }

        It 'rejects data that has no sites list' {
            { & $script:collector -InputObject @{ devices = @() } } | Should -Throw '*no sites list*'
        }
    }

    Context 'firmware reference' {
        BeforeEach {
            $data = Get-TestSiteData
        }

        It 'grades from a matching reference row in preference to the controller' {
            $reference = @{ vendor = 'ubiquiti'; model = 'U6LR'; latestVersion = '6.7.10'; verifiedAt = '2026-11-20T00:00:00Z' }
            $report = & $script:collector -InputObject $data -FirmwareReference $reference
            $fact = Get-TestFact -Report $report -CheckId 'NET-FW-PATCH-001' -Device 'unifi:00:00:5e:00:53:10'
            $fact.status | Should -Be 'fail' -Because 'the controller offered no update, but the reference lists a newer version'
            $fact.raw.gradedFrom | Should -Be 'firmware-reference'
            $fact.raw.latestVersion | Should -Be '6.7.10'
            # A model with no reference row is still graded from the controller.
            (Get-TestFact -Report $report -CheckId 'NET-FW-PATCH-001' -Device 'unifi:00:00:5e:00:53:11').raw.gradedFrom | Should -Be 'controller'
        }

        It 'reviews, and does not pass, from a reference that has gone stale' {
            $reference = @{ vendor = 'Ubiquiti'; model = 'U6LR'; latestVersion = '6.6.77'; verifiedAt = '2026-06-01T00:00:00Z' }
            $report = & $script:collector -InputObject $data -FirmwareReference $reference
            (Get-TestFact -Report $report -CheckId 'NET-FW-PATCH-001' -Device 'unifi:00:00:5e:00:53:10').status | Should -Be 'review'
        }

        It 'keeps the end-of-life failure even when a reference row says the version is current' {
            $reference = @{ vendor = 'Ubiquiti'; model = 'US24P250'; latestVersion = '7.1.26'; verifiedAt = '2026-11-20T00:00:00Z' }
            $report = & $script:collector -InputObject $data -FirmwareReference $reference
            $fact = Get-TestFact -Report $report -CheckId 'NET-FW-PATCH-001' -Device 'unifi:00:00:5e:00:53:12'
            $fact.status | Should -Be 'fail'
            $fact.raw.gradedFrom | Should -Be 'controller'
        }
    }

    Context 'reading a live controller' {
        BeforeEach {
            $mockCalls = [System.Collections.Generic.List[object]]::new()
            $mockSites = @{ default = (Get-TestSiteData).sites[0] }
            $mockFailures = @{}
            $mockResultCode = @{}
            $mockCsrfToken = $null

            Mock Invoke-RestMethod {
                $requestPath = ([uri]$Uri).AbsolutePath
                $mockCalls.Add([pscustomobject]@{
                        Method     = "$Method"
                        Uri        = "$Uri"
                        Path       = $requestPath
                        Headers    = $Headers
                        Body       = $Body
                        HasSession = $null -ne $WebSession
                        SkipCert   = [bool]$SkipCertificateCheck
                    })
                if ($mockFailures.ContainsKey($requestPath)) { throw $mockFailures[$requestPath] }

                if ($requestPath -match '/api/(auth/)?login$') {
                    if ($mockCsrfToken) {
                        # Stand in for -ResponseHeadersVariable, which a mock does not honour:
                        # find the caller's variable and fill it.
                        foreach ($depth in 1..15) {
                            try {
                                $null = Get-Variable -Name $ResponseHeadersVariable -Scope $depth -ErrorAction Stop
                                Set-Variable -Name $ResponseHeadersVariable -Scope $depth -Value @{ 'x-csrf-token' = @($mockCsrfToken) }
                                break
                            }
                            catch { continue }
                        }
                    }
                    return [pscustomobject]@{ meta = [pscustomobject]@{ rc = 'ok' } }
                }
                if ($requestPath -match '/api/(auth/)?logout$') { return $null }

                if ($requestPath -notmatch '/api/s/(?<site>[^/]+)/(?<section>stat/device|rest/wlanconf|rest/networkconf)$') {
                    throw "Unexpected request path $requestPath"
                }
                $section = @{ 'stat/device' = 'devices'; 'rest/wlanconf' = 'wlans'; 'rest/networkconf' = 'networks' }[$Matches['section']]
                $resultCode = 'ok'
                if ($mockResultCode.ContainsKey($requestPath)) { $resultCode = $mockResultCode[$requestPath] }
                $payload = @{ meta = @{ rc = $resultCode }; data = @($mockSites[$Matches['site']][$section]) }
                # Round-trip through JSON so the collector reads PSCustomObjects, as it does live.
                $payload | ConvertTo-Json -Depth 20 | ConvertFrom-Json
            }

            $apiKey = ConvertTo-TestSecureString -Text 'SYNTHETIC-SECRET-api-key'
            $credential = [pscredential]::new('reader', (ConvertTo-TestSecureString -Text 'SYNTHETIC-SECRET-password'))
        }

        Context 'with an API key' {
            It 'sends three GET requests per site under /proxy/network with the key in X-API-KEY' {
                $report = & $script:collector -ControllerUrl 'https://unifi.example.com' -ApiKey $apiKey
                $mockCalls.Uri | Should -Be @(
                    'https://unifi.example.com/proxy/network/api/s/default/stat/device'
                    'https://unifi.example.com/proxy/network/api/s/default/rest/wlanconf'
                    'https://unifi.example.com/proxy/network/api/s/default/rest/networkconf')
                foreach ($call in $mockCalls) {
                    $call.Method | Should -Be 'Get'
                    $call.Body | Should -BeNullOrEmpty
                    $call.Headers['X-API-KEY'] | Should -Be 'SYNTHETIC-SECRET-api-key'
                    $call.HasSession | Should -BeFalse
                    $call.SkipCert | Should -BeFalse
                }
                $report.devices.Count | Should -Be 4
                $report.facts.Count | Should -Be 8
            }

            It 'grades live data the same as the saved fixture' {
                $live = & $script:collector -ControllerUrl 'https://unifi.example.com' -ApiKey $apiKey
                $saved = & $script:collector -InputPath $script:fixturePath
                foreach ($fact in $saved.facts) {
                    $match = Get-TestFact -Report $live -CheckId $fact.checkId -Device $fact.deviceExternalId
                    $match.status | Should -Be $fact.status
                    $match.summary | Should -Be $fact.summary
                }
            }

            It 'uses no path prefix and keeps the port for a self-hosted controller' {
                $null = & $script:collector -ControllerUrl 'https://192.0.2.5:8443' -ApiKey $apiKey -ControllerType Classic
                $mockCalls[0].Uri | Should -Be 'https://192.0.2.5:8443/api/s/default/stat/device'
            }

            It 'ignores any path on the controller address' {
                $null = & $script:collector -ControllerUrl 'https://unifi.example.com/network/default/dashboard' -ApiKey $apiKey
                $mockCalls[0].Uri | Should -Be 'https://unifi.example.com/proxy/network/api/s/default/stat/device'
            }

            It 'reads every site it is given' {
                $mockSites['branch-2'] = @{ name = 'branch-2'; devices = @(); wlans = @(); networks = @() }
                $report = & $script:collector -ControllerUrl 'https://unifi.example.com' -ApiKey $apiKey -Site 'default', 'branch-2'
                $mockCalls.Count | Should -Be 6
                $mockCalls[3].Path | Should -Be '/proxy/network/api/s/branch-2/stat/device'
                $report.devices.Count | Should -Be 4
            }

            It 'passes -SkipCertificateCheck through only when asked' {
                $null = & $script:collector -ControllerUrl 'https://unifi.example.com' -ApiKey $apiKey -SkipCertificateCheck
                $mockCalls.SkipCert | Sort-Object -Unique | Should -Be $true
            }

            It 'refuses an http address before sending anything' {
                { & $script:collector -ControllerUrl 'http://unifi.example.com' -ApiKey $apiKey } | Should -Throw '*Only https addresses are supported*'
                $mockCalls.Count | Should -Be 0
            }

            It 'refuses a site name that could change the request path' -ForEach @(
                @{ Name = '../../api/auth/login' }
                @{ Name = 'default?x=1' }
                @{ Name = 'a b' }
            ) {
                { & $script:collector -ControllerUrl 'https://unifi.example.com' -ApiKey $apiKey -Site $Name } | Should -Throw
                $mockCalls.Count | Should -Be 0
            }

            It 'skips a site whose device list cannot be read, with a warning that carries no secret' {
                $mockFailures['/proxy/network/api/s/default/stat/device'] = 'refused: X-API-KEY SYNTHETIC-SECRET-api-key is not valid'
                $report = & $script:collector -ControllerUrl 'https://unifi.example.com' -ApiKey $apiKey
                $report.devices.Count | Should -Be 0
                $mockCalls.Count | Should -Be 1 -Because 'the WLAN and network lists are not read for a site that is skipped'
                $report.warnings.Count | Should -Be 1
                $report.warnings[0] | Should -BeLike "Site 'default': devices could not be read. GET https://unifi.example.com/proxy/network/api/s/default/stat/device failed*"
                ($report | ConvertTo-Json -Depth 20) | Should -Not -Match 'SYNTHETIC-SECRET'
            }

            It 'reports the HTTP status when the controller refuses the key' {
                $response = [System.Net.Http.HttpResponseMessage]::new([System.Net.HttpStatusCode]::Unauthorized)
                $mockFailures['/proxy/network/api/s/default/stat/device'] = [Microsoft.PowerShell.Commands.HttpResponseException]::new('Unauthorized', $response)
                $report = & $script:collector -ControllerUrl 'https://unifi.example.com' -ApiKey $apiKey
                $report.warnings[0] | Should -Match 'failed with HTTP 401'
            }

            It 'still reports devices, with Wi-Fi as review, when the WLAN list cannot be read' {
                $mockFailures['/proxy/network/api/s/default/rest/wlanconf'] = 'timeout'
                $report = & $script:collector -ControllerUrl 'https://unifi.example.com' -ApiKey $apiKey
                $report.devices.Count | Should -Be 4
                (Get-TestFact -Report $report -CheckId 'WIFI-CORP-001').status | Sort-Object -Unique | Should -Be 'review'
                (Get-TestFact -Report $report -CheckId 'NET-FW-PATCH-001').Count | Should -Be 4
                $report.warnings[0] | Should -BeLike "Site 'default': wlans could not be read.*"
            }

            It 'treats a controller result code other than ok as a failed read' {
                $mockResultCode['/proxy/network/api/s/default/rest/networkconf'] = 'error'
                $report = & $script:collector -ControllerUrl 'https://unifi.example.com' -ApiKey $apiKey
                $report.warnings[0] | Should -Be "Site 'default': networks could not be read. The controller answered 'error' for rest/networkconf."
            }

            It 'never writes the API key into the report' {
                $report = & $script:collector -ControllerUrl 'https://unifi.example.com' -ApiKey $apiKey
                ($report | ConvertTo-Json -Depth 20) | Should -Not -Match 'SYNTHETIC-SECRET'
            }
        }

        Context 'with a local account' {
            It 'signs in, reads with the session, and signs out, on a UniFi OS console' {
                $report = & $script:collector -ControllerUrl 'https://unifi.example.com' -Credential $credential
                $mockCalls.Count | Should -Be 5
                $mockCalls[0].Method | Should -Be 'Post'
                $mockCalls[0].Uri | Should -Be 'https://unifi.example.com/api/auth/login'
                $signInBody = $mockCalls[0].Body | ConvertFrom-Json
                $signInBody.username | Should -Be 'reader'
                $signInBody.password | Should -Be 'SYNTHETIC-SECRET-password'
                foreach ($call in $mockCalls[1..3]) {
                    $call.Method | Should -Be 'Get'
                    $call.HasSession | Should -BeTrue
                    $call.Headers.ContainsKey('X-API-KEY') | Should -BeFalse
                }
                $mockCalls[4].Method | Should -Be 'Post'
                $mockCalls[4].Uri | Should -Be 'https://unifi.example.com/api/auth/logout'
                $mockCalls[4].Body | Should -BeNullOrEmpty
                $report.devices.Count | Should -Be 4
            }

            It 'uses the self-hosted sign-in and sign-out paths for a Classic controller' {
                $null = & $script:collector -ControllerUrl 'https://192.0.2.5:8443' -Credential $credential -ControllerType Classic
                $mockCalls[0].Uri | Should -Be 'https://192.0.2.5:8443/api/login'
                $mockCalls[1].Uri | Should -Be 'https://192.0.2.5:8443/api/s/default/stat/device'
                $mockCalls[4].Uri | Should -Be 'https://192.0.2.5:8443/api/logout'
            }

            It 'sends back the CSRF token the console returned at sign-in' {
                $mockCsrfToken = 'synthetic-csrf-token'
                $null = & $script:collector -ControllerUrl 'https://unifi.example.com' -Credential $credential
                foreach ($call in $mockCalls[1..4]) {
                    $call.Headers['X-CSRF-Token'] | Should -Be 'synthetic-csrf-token'
                }
            }

            It 'sends only the sign-in and sign-out requests as anything other than GET' {
                $null = & $script:collector -ControllerUrl 'https://unifi.example.com' -Credential $credential
                $other = @($mockCalls | Where-Object { $_.Method -ne 'Get' })
                $other.Path | Should -Be @('/api/auth/login', '/api/auth/logout')
            }

            It 'signs out even when the site could not be read' {
                $mockFailures['/proxy/network/api/s/default/stat/device'] = 'server error'
                $report = & $script:collector -ControllerUrl 'https://unifi.example.com' -Credential $credential
                $mockCalls[-1].Path | Should -Be '/api/auth/logout'
                $report.devices.Count | Should -Be 0
            }

            It 'still returns the report, with a warning, when sign-out fails' {
                $mockFailures['/api/auth/logout'] = 'gone'
                $report = & $script:collector -ControllerUrl 'https://unifi.example.com' -Credential $credential
                $report.devices.Count | Should -Be 4
                $report.warnings | Should -Contain 'The controller session could not be signed out; it will expire on its own.'
            }

            It 'stops, without reading anything, when sign-in fails, and does not repeat the password' {
                $mockFailures['/api/auth/login'] = 'bad password SYNTHETIC-SECRET-password'
                $failure = $null
                try { $null = & $script:collector -ControllerUrl 'https://unifi.example.com' -Credential $credential }
                catch { $failure = $_.Exception.Message }
                $failure | Should -BeLike 'POST https://unifi.example.com/api/auth/login failed*'
                $failure | Should -Not -Match 'SYNTHETIC-SECRET'
                $mockCalls.Count | Should -Be 1
            }

            It 'never writes the password into the report' {
                $report = & $script:collector -ControllerUrl 'https://unifi.example.com' -Credential $credential
                ($report | ConvertTo-Json -Depth 20) | Should -Not -Match 'SYNTHETIC-SECRET'
            }
        }
    }
}
