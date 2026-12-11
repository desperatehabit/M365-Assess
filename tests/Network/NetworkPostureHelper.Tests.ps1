#Requires -Modules Pester
<#
.SYNOPSIS
    Tests for Network/NetworkPostureHelper.ps1 (EPIC-047).
.DESCRIPTION
    Covers the value readers, the report builders, the secret filter and the two HTTP
    helpers. Invoke-RestMethod is mocked; nothing here opens a network connection.
#>

BeforeDiscovery {
    $script:portalContractPath = Join-Path -Path $PSScriptRoot -ChildPath '../../portal/contracts/src/fleet-devices.ts'
    $script:portalContractMissing = -not (Test-Path -Path $script:portalContractPath)
}

Describe 'NetworkPostureHelper' {
    BeforeAll {
        $script:moduleRoot = Join-Path -Path $PSScriptRoot -ChildPath '../../src/M365-Assess'
        . (Join-Path -Path $script:moduleRoot -ChildPath 'Network/NetworkPostureHelper.ps1')

        function New-TestDevice {
            param([string]$Id = 'test:one', [string]$Name = 'device-one')
            ConvertTo-NetworkPostureDevice -ExternalId $Id -Hostname $Name -Kind network -Platform fortigate
        }
        function New-TestFact {
            param([string]$Id = 'test:one', [string]$CheckId = 'NET-FIPS-001', [string]$Status = 'pass', [string]$Summary = 'ok')
            ConvertTo-NetworkPostureFact -DeviceExternalId $Id -FactKind custom -CheckId $CheckId -Status $Status -Summary $Summary -ObservedAt '2026-12-01T12:00:00Z'
        }
    }

    Context 'reading values' {
        It 'reads a path from a hashtable whose keys differ in case' {
            $data = '{"Outer":{"inner":{"Leaf":42}}}' | ConvertFrom-Json -AsHashtable
            Get-NetworkPostureValue -InputObject $data -Name 'outer', 'INNER', 'leaf' | Should -Be 42
        }

        It 'reads a path from a PSCustomObject' {
            $data = '{"outer":{"inner":"value"}}' | ConvertFrom-Json
            Get-NetworkPostureValue -InputObject $data -Name 'outer', 'inner' | Should -Be 'value'
        }

        It 'returns $null for a missing step, so a string cast is empty' {
            $data = @{ outer = @{} }
            $value = Get-NetworkPostureValue -InputObject $data -Name 'outer', 'missing', 'deeper'
            $value | Should -BeNullOrEmpty
            ([string]$value).Trim() | Should -Be ''
        }

        It 'returns a list as an array of the right size for <Count> item(s)' -ForEach @(
            @{ Json = '{"items":[]}'; Count = 0 }
            @{ Json = '{"items":["a"]}'; Count = 1 }
            @{ Json = '{"items":["a","b","c"]}'; Count = 3 }
            @{ Json = '{"other":1}'; Count = 0 }
            @{ Json = '{"items":null}'; Count = 0 }
        ) {
            $data = $Json | ConvertFrom-Json -AsHashtable
            @(Get-NetworkPostureList -InputObject $data -Name 'items').Count | Should -Be $Count
        }

        It 'tells an empty list from a missing value' {
            $data = '{"present":[],"absent":null}' | ConvertFrom-Json -AsHashtable
            Test-NetworkPostureValue -InputObject $data -Name 'present' | Should -BeTrue
            Test-NetworkPostureValue -InputObject $data -Name 'absent' | Should -BeFalse
            Test-NetworkPostureValue -InputObject $data -Name 'nowhere' | Should -BeFalse
        }
    }

    Context 'converting values' {
        It 'formats <Value> as <Expected>' -ForEach @(
            @{ Value = '2026-12-09T20:00:00Z'; Expected = '2026-12-09T20:00:00.000Z' }
            @{ Value = '2026-12-09T15:00:00-05:00'; Expected = '2026-12-09T20:00:00.000Z' }
            @{ Value = '2026-12-09'; Expected = '2026-12-09T00:00:00.000Z' }
            @{ Value = 1796126400; Expected = '2026-12-01T12:00:00.000Z' }
            @{ Value = '1796126400000'; Expected = '2026-12-01T12:00:00.000Z' }
        ) {
            ConvertTo-NetworkPostureTimestamp -Value $Value | Should -BeExactly $Expected
        }

        It 'reads a DateTime with no time zone as UTC' {
            $unspecified = [datetime]::new(2026, 12, 9, 20, 0, 0, [System.DateTimeKind]::Unspecified)
            ConvertTo-NetworkPostureTimestamp -Value $unspecified | Should -BeExactly '2026-12-09T20:00:00.000Z'
        }

        It 'returns $null for a value that is not a date' {
            ConvertTo-NetworkPostureTimestamp -Value 'not a date' | Should -BeNullOrEmpty
            ConvertTo-NetworkPostureTimestamp -Value $null | Should -BeNullOrEmpty
        }

        It 'formats the MAC address <Value>' -ForEach @(
            @{ Value = '00-00-5E-00-53-01' }
            @{ Value = '00:00:5e:00:53:01' }
            @{ Value = '0000.5e00.5301' }
            @{ Value = '00005E005301' }
        ) {
            ConvertTo-NetworkPostureMacAddress -Value $Value | Should -BeExactly '00:00:5e:00:53:01'
        }

        It 'returns $null for a MAC address that is not 12 hex digits' {
            ConvertTo-NetworkPostureMacAddress -Value '00:00:5e' | Should -BeNullOrEmpty
        }

        It 'reads the flag <Value> as <Expected>' -ForEach @(
            @{ Value = 'enable'; Expected = $true }
            @{ Value = 'On'; Expected = $true }
            @{ Value = 1; Expected = $true }
            @{ Value = $true; Expected = $true }
            @{ Value = 'disable'; Expected = $false }
            @{ Value = 'off'; Expected = $false }
            @{ Value = '0'; Expected = $false }
        ) {
            ConvertTo-NetworkPostureBoolean -Value $Value | Should -Be $Expected
        }

        It 'returns $null for a value that is not a flag' {
            ConvertTo-NetworkPostureBoolean -Value 'maybe' | Should -BeNullOrEmpty
            ConvertTo-NetworkPostureBoolean -Value $null | Should -BeNullOrEmpty
        }

        It 'shortens long text to the limit and returns $null for blank text' {
            $text = Limit-NetworkPostureText -Text ('x' * 50) -MaxLength 20
            $text.Length | Should -Be 20
            $text | Should -BeLike '*...'
            Limit-NetworkPostureText -Text '   ' -MaxLength 20 | Should -BeNullOrEmpty
        }
    }

    Context 'the secret filter' {
        It 'treats <Name> as a secret name' -ForEach @(
            @{ Name = 'x_passphrase' }, @{ Name = 'x_iapp_key' }, @{ Name = 'password' }, @{ Name = 'passwd' },
            @{ Name = 'psksecret' }, @{ Name = 'private-key' }, @{ Name = 'privateKey' }, @{ Name = 'api-key' },
            @{ Name = 'X-API-KEY' }, @{ Name = 'access_token' }, @{ Name = 'fortitoken' }, @{ Name = 'snmp_Community' },
            @{ Name = 'auth-pwd' }, @{ Name = 'wireguard_client_preshared_key' }, @{ Name = 'private_preshared_keys' },
            @{ Name = 'Cookie' }, @{ Name = 'md5-key' }, @{ Name = 'key' }, @{ Name = 'openvpn_configuration' }
        ) {
            Test-NetworkPostureSecretName -Name $Name | Should -BeTrue
        }

        It 'does not treat <Name> as a secret name' -ForEach @(
            @{ Name = 'name' }, @{ Name = 'keyProtectorTypes' }, @{ Name = 'keyLengthAccepted' }, @{ Name = 'accountsWithMfa' },
            @{ Name = 'sharedWithCorporateSsid' }, @{ Name = 'passingDevices' }, @{ Name = 'firmwareVersion' }
        ) {
            Test-NetworkPostureSecretName -Name $Name | Should -BeFalse
        }

        It 'drops secret-named fields at every depth and keeps the rest' {
            $data = @{
                name   = 'wlan'
                x_passphrase = 'SECRET-ONE'
                nested = [pscustomobject]@{
                    label    = 'kept'
                    password = 'SECRET-TWO'
                    items    = @(@{ id = 1; psksecret = 'SECRET-THREE' })
                }
            }
            $clean = Protect-NetworkPostureData -InputObject $data
            $json = $clean | ConvertTo-Json -Depth 10
            $json | Should -Not -Match 'SECRET'
            $clean.name | Should -Be 'wlan'
            $clean.nested.label | Should -Be 'kept'
            $clean.nested.items[0].id | Should -Be 1
            $clean.nested.items[0].Contains('psksecret') | Should -BeFalse
        }

        It 'redacts a FortiGate encrypted value, a SecureString and a credential' {
            $secure = ConvertTo-SecureString -String 'SECRET-FOUR' -AsPlainText -Force
            $data = @{
                setting    = 'ENC SECRET-FIVE'
                wrapped    = $secure
                account    = [pscredential]::new('user', $secure)
                harmless   = 'ENCODING is fine'
            }
            $clean = Protect-NetworkPostureData -InputObject $data
            $clean.setting | Should -Be '[redacted]'
            $clean.wrapped | Should -Be '[redacted]'
            $clean.account | Should -Be '[redacted]'
            $clean.harmless | Should -Be 'ENCODING is fine'
        }

        It 'keeps a one-item list as a list' {
            $clean = Protect-NetworkPostureData -InputObject @{ items = @('only') }
            , $clean.items | Should -BeOfType [array]
            $clean.items.Count | Should -Be 1
            ($clean | ConvertTo-Json -Compress) | Should -Be '{"items":["only"]}'
        }
    }

    Context 'building a device row' {
        It 'emits the portal fleet-device body with source network-collector' {
            $device = ConvertTo-NetworkPostureDevice -ExternalId 'unifi:00:00:5e:00:53:01' -Hostname ' ap-one ' -Kind wireless -Platform unifi -MacAddress '00-00-5E-00-53-01' -OsVersion '6.6.77' -Vendor 'Ubiquiti' -Model 'U6LR' -LastSeenAt 1796126400
            @($device.Keys) | Should -Be @('externalId', 'source', 'kind', 'platform', 'hostname', 'externalName', 'serial', 'macAddress', 'osName', 'osVersion', 'vendor', 'model', 'ipAddress', 'lastSeenAt')
            $device.source | Should -Be 'network-collector'
            $device.hostname | Should -Be 'ap-one'
            $device.macAddress | Should -Be '00:00:5e:00:53:01'
            $device.lastSeenAt | Should -Be '2026-12-01T12:00:00.000Z'
            $device.serial | Should -BeNullOrEmpty
        }

        It 'keeps every text field within the portal limit' {
            $long = 'y' * 600
            $device = ConvertTo-NetworkPostureDevice -ExternalId $long -Hostname $long -Kind network -Platform other -Serial $long -OsName $long -OsVersion $long -Vendor $long -Model $long -IpAddress $long
            $limit = Get-NetworkPostureLimit
            foreach ($field in 'externalId', 'hostname', 'externalName', 'serial', 'osName', 'osVersion', 'vendor', 'model', 'ipAddress') {
                $device[$field].Length | Should -BeLessOrEqual $limit[$field] -Because "$field has a portal limit"
            }
        }

        It 'rejects a kind or platform the portal does not know' {
            { ConvertTo-NetworkPostureDevice -ExternalId 'a' -Hostname 'a' -Kind 'toaster' -Platform unifi } | Should -Throw
            { ConvertTo-NetworkPostureDevice -ExternalId 'a' -Hostname 'a' -Kind network -Platform 'toaster' } | Should -Throw
        }
    }

    Context 'building a fact row' {
        It 'emits the portal fact shape and defaults the recommended value from the catalog' {
            $fact = New-TestFact
            @($fact.Keys) | Should -Be @('deviceExternalId', 'factKind', 'checkId', 'status', 'summary', 'currentValue', 'recommendedValue', 'source', 'observedAt', 'raw')
            $fact.source | Should -Be 'network-collector'
            $fact.observedAt | Should -Be '2026-12-01T12:00:00.000Z'
            $fact.recommendedValue | Should -Be (Get-NetworkPostureCheckCatalog)['NET-FIPS-001'].RecommendedValue
            $fact.raw | Should -BeOfType [System.Collections.IDictionary]
        }

        It 'rejects a check that is not in the catalog' {
            { New-TestFact -CheckId 'NOT-A-CHECK-001' } | Should -Throw '*not in the network posture check catalog*'
        }

        It 'rejects a fact with no valid observation time' {
            { ConvertTo-NetworkPostureFact -DeviceExternalId 'a' -FactKind custom -CheckId 'NET-FIPS-001' -Status pass -Summary 'ok' -ObservedAt 'never' } |
                Should -Throw '*no valid ObservedAt*'
        }

        It 'removes secrets from raw and keeps summary and values within the portal limits' {
            $fact = ConvertTo-NetworkPostureFact -DeviceExternalId 'a' -FactKind custom -CheckId 'NET-FIPS-001' -Status fail -Summary ('s' * 2000) -CurrentValue ('c' * 2000) -RecommendedValue ('r' * 2000) -ObservedAt (Get-Date) -Raw @{ kept = 1; password = 'SECRET' }
            $fact.summary.Length | Should -Be 1000
            $fact.currentValue.Length | Should -Be 500
            $fact.recommendedValue.Length | Should -Be 500
            $fact.raw.kept | Should -Be 1
            $fact.raw.Contains('password') | Should -BeFalse
        }
    }

    Context 'assembling a report' {
        It 'has the documented top-level shape and survives a JSON round trip' {
            $report = ConvertTo-NetworkPostureReport -CollectorKind fortigate -CollectedAt '2026-12-01T12:00:00Z' -Device (New-TestDevice) -Fact (New-TestFact) -Warning 'something was skipped'
            $report.PSObject.Properties.Name | Should -Be @('schemaVersion', 'collectorKind', 'collectedAt', 'devices', 'facts', 'findings', 'warnings')
            $report.schemaVersion | Should -Be '1.0.0'

            $path = Join-Path -Path $TestDrive -ChildPath 'report.json'
            Export-NetworkPostureReport -InputObject $report -Path $path
            $bytes = [System.IO.File]::ReadAllBytes($path)
            $bytes[0] | Should -Not -Be 0xEF -Because 'the file is written without a byte order mark'
            $loaded = Read-NetworkPostureJsonFile -Path $path
            $loaded.devices[0].externalId | Should -Be 'test:one'
            $loaded.facts[0].checkId | Should -Be 'NET-FIPS-001'
            $loaded.findings[0].status | Should -Be 'Pass'
            $loaded.warnings | Should -Be @('something was skipped')
        }

        It 'emits arrays even for an empty report' {
            $report = ConvertTo-NetworkPostureReport -CollectorKind unifi -CollectedAt (Get-Date)
            $json = $report | ConvertTo-Json -Depth 5 -Compress
            $json | Should -Match '"devices":\[\]'
            $json | Should -Match '"facts":\[\]'
            $json | Should -Match '"findings":\[\]'
            $json | Should -Match '"warnings":\[\]'
        }

        It 'refuses two devices with the same externalId' {
            { ConvertTo-NetworkPostureReport -CollectorKind fortigate -CollectedAt (Get-Date) -Device (New-TestDevice), (New-TestDevice) } |
                Should -Throw '*share the externalId*'
        }

        It 'refuses a fact for a device that is not in the report' {
            { ConvertTo-NetworkPostureReport -CollectorKind fortigate -CollectedAt (Get-Date) -Device (New-TestDevice) -Fact (New-TestFact -Id 'test:other') } |
                Should -Throw '*not in the report*'
        }

        It 'refuses two facts for one device and check, which the portal would collapse' {
            { ConvertTo-NetworkPostureReport -CollectorKind fortigate -CollectedAt (Get-Date) -Device (New-TestDevice) -Fact (New-TestFact), (New-TestFact -Status fail) } |
                Should -Throw '*more than one fact*'
        }
    }

    Context 'rolling facts up to findings' {
        It 'gives <Expected> for device statuses <Statuses>' -ForEach @(
            @{ Statuses = @('pass', 'pass'); Expected = 'Pass' }
            @{ Statuses = @('pass', 'review'); Expected = 'Review' }
            @{ Statuses = @('pass', 'unknown'); Expected = 'Review' }
            @{ Statuses = @('review', 'warning'); Expected = 'Warning' }
            @{ Statuses = @('warning', 'fail', 'pass'); Expected = 'Fail' }
        ) {
            $devices = @()
            $facts = @()
            for ($index = 0; $index -lt $Statuses.Count; $index++) {
                $devices += New-TestDevice -Id "test:$index" -Name "device-$index"
                $facts += New-TestFact -Id "test:$index" -Status $Statuses[$index] -Summary "summary $index"
            }
            $findings = @(Get-NetworkPostureFinding -Fact $facts -Device $devices -CollectorKind fortigate)
            $findings.Count | Should -Be 1
            $findings[0].status | Should -Be $Expected
            $findings[0].evidence.deviceCount | Should -Be $Statuses.Count
        }

        It 'emits one finding per check in the agent check-in finding shape' {
            $devices = (New-TestDevice -Id 'test:a' -Name 'alpha'), (New-TestDevice -Id 'test:b' -Name 'bravo')
            $facts = @(
                New-TestFact -Id 'test:a' -CheckId 'NET-FIPS-001' -Status pass
                New-TestFact -Id 'test:b' -CheckId 'NET-FIPS-001' -Status fail -Summary 'FIPS mode is not enabled'
                New-TestFact -Id 'test:a' -CheckId 'NET-MFA-001' -Status pass
            )
            $findings = @(Get-NetworkPostureFinding -Fact $facts -Device $devices -CollectorKind fortigate)
            $findings.checkId | Should -Be @('NET-FIPS-001', 'NET-MFA-001')
            $fips = $findings[0]
            @($fips.Keys) | Should -Be @('checkId', 'status', 'setting', 'currentValue', 'recommendedValue', 'severity', 'evidence')
            $fips.status | Should -Be 'Fail'
            $fips.severity | Should -Be 'High'
            $fips.currentValue | Should -Be '1/2 device(s) passing, 1 failing (bravo: FIPS mode is not enabled)'
            $fips.evidence.passingDevices | Should -Be 1
            $fips.evidence.failingDevices | Should -Be 1
            $fips.evidence.devices.Count | Should -Be 2
        }

        It 'returns review when there is nothing to combine' {
            Get-NetworkPostureStrictestGrade -Grade @() | Should -Be 'review'
        }
    }

    Context 'comparing firmware versions' {
        It 'compares <Current> with <Reference> as <Expected>' -ForEach @(
            @{ Current = '7.0.1-5050'; Reference = '7.1.3-7015'; Expected = -1 }
            @{ Current = '7.1.3-7015'; Reference = '7.1.3-7015'; Expected = 0 }
            @{ Current = '7.2.10'; Reference = '7.2.8'; Expected = 1 }
            @{ Current = '7.2'; Reference = '7.2.0'; Expected = 0 }
            @{ Current = '6.5.4.15-117n'; Reference = '6.5.4.15-116n'; Expected = 1 }
            @{ Current = '4.0.69.10871'; Reference = '4.0.80.10875'; Expected = -1 }
            @{ Current = 'v7.2.8'; Reference = 'v7.2.11'; Expected = -1 }
        ) {
            Compare-NetworkPostureVersion -Current $Current -Reference $Reference | Should -Be $Expected
        }
    }

    Context 'grading firmware against a reference' {
        BeforeAll {
            $script:asOf = [datetime]::new(2026, 12, 1, 0, 0, 0, [System.DateTimeKind]::Utc)
            $script:references = @(
                @{ vendor = 'SonicWall'; model = 'TZ 470'; latestVersion = '7.1.3-7015'; endOfSupportAt = '2029-12-31'; verifiedAt = '2026-11-15T00:00:00.000Z' }
                @{ vendor = 'SonicWall'; model = 'TZ 300'; latestVersion = '6.5.4.15-117n'; endOfSupportAt = '2026-01-31'; verifiedAt = '2026-11-15T00:00:00.000Z' }
                @{ vendor = 'Fortinet'; model = 'FGT60F'; latestVersion = '7.2.11'; endOfSupportAt = $null; verifiedAt = '2026-06-01T00:00:00.000Z' }
            )
        }

        It 'reviews a device with no matching reference' {
            $result = Resolve-NetworkPostureFirmwareGrade -Vendor 'SonicWall' -Model 'NSa 2700' -Version '7.0.1' -FirmwareReference $script:references -AsOf $script:asOf
            $result.Matched | Should -BeFalse
            $result.Grade | Should -Be 'review'
        }

        It 'fails an outdated version and passes a current one, matching vendor and model without regard to case' {
            $old = Resolve-NetworkPostureFirmwareGrade -Vendor 'sonicwall' -Model 'tz 470' -Version '7.0.1-5050' -FirmwareReference $script:references -AsOf $script:asOf
            $old.Matched | Should -BeTrue
            $old.Grade | Should -Be 'fail'
            $old.LatestVersion | Should -Be '7.1.3-7015'
            $current = Resolve-NetworkPostureFirmwareGrade -Vendor 'SonicWall' -Model 'TZ 470' -Version '7.1.3-7015' -FirmwareReference $script:references -AsOf $script:asOf
            $current.Grade | Should -Be 'pass'
        }

        It 'fails a model that is past its end of support even on the latest version' {
            $result = Resolve-NetworkPostureFirmwareGrade -Vendor 'SonicWall' -Model 'TZ 300' -Version '6.5.4.15-117n' -FirmwareReference $script:references -AsOf $script:asOf
            $result.Grade | Should -Be 'fail'
            $result.Note | Should -Match 'end of support on 2026-01-31'
        }

        It 'reviews, and never passes, against a reference that has not been verified in 90 days' {
            $result = Resolve-NetworkPostureFirmwareGrade -Vendor 'Fortinet' -Model 'FGT60F' -Version '7.2.11' -FirmwareReference $script:references -AsOf $script:asOf
            $result.Matched | Should -BeTrue
            $result.Grade | Should -Be 'review'
        }

        It 'reviews a matched device whose version is unknown' {
            $result = Resolve-NetworkPostureFirmwareGrade -Vendor 'SonicWall' -Model 'TZ 470' -Version '' -FirmwareReference $script:references -AsOf $script:asOf
            $result.Grade | Should -Be 'review'
        }
    }

    Context 'Invoke-NetworkPostureRestGet' {
        BeforeEach {
            Mock Invoke-RestMethod { [pscustomobject]@{ ok = $true } }
        }

        It 'sends a GET and nothing else' {
            $result = Invoke-NetworkPostureRestGet -Uri 'https://fw.example.com/api/v2/monitor/system/status'
            $result.ok | Should -BeTrue
            Should -Invoke Invoke-RestMethod -Times 1 -Exactly -ParameterFilter { "$Method" -eq 'Get' -and $null -eq $Body }
        }

        It 'has no parameter that could choose another method or send a body' {
            $names = (Get-Command -Name Invoke-NetworkPostureRestGet).Parameters.Keys
            $names | Should -Not -Contain 'Method'
            $names | Should -Not -Contain 'Body'
        }

        It 'passes a bearer token as a SecureString, never in the address' {
            $token = ConvertTo-SecureString -String 'SECRET-TOKEN' -AsPlainText -Force
            $null = Invoke-NetworkPostureRestGet -Uri 'https://fw.example.com/api/v2/cmdb/system/admin' -Token $token
            Should -Invoke Invoke-RestMethod -Times 1 -Exactly -ParameterFilter {
                "$Authentication" -eq 'Bearer' -and $Token -is [securestring] -and "$Uri" -notmatch 'SECRET'
            }
        }

        It 'refuses <Uri>' -ForEach @(
            @{ Uri = 'http://fw.example.com/api/v2/monitor/system/status' }
            @{ Uri = 'https://user:pass@fw.example.com/api' }
            @{ Uri = '/api/v2/monitor/system/status' }
        ) {
            { Invoke-NetworkPostureRestGet -Uri $Uri } | Should -Throw
            Should -Invoke Invoke-RestMethod -Times 0 -Exactly
        }

        It 'reports a failure by method, host and path only' {
            Mock Invoke-RestMethod { throw 'server said: bad header X-API-KEY=SECRET-KEY for ?token=SECRET-QUERY' }
            $failure = $null
            try {
                Invoke-NetworkPostureRestGet -Uri 'https://fw.example.com/api/thing?token=SECRET-QUERY' -Headers @{ 'X-API-KEY' = 'SECRET-KEY' }
            }
            catch {
                $failure = $_.Exception.Message
            }
            $failure | Should -BeLike 'GET https://fw.example.com/api/thing failed*'
            $failure | Should -Not -Match 'SECRET'
        }
    }

    Context 'Invoke-NetworkPostureSessionRequest' {
        BeforeEach {
            Mock Invoke-RestMethod { [pscustomobject]@{ ok = $true } }
            $script:session = [Microsoft.PowerShell.Commands.WebRequestSession]::new()
        }

        It 'allows <Method> to the sign-in or sign-out path <Path>' -ForEach @(
            @{ Method = 'Post'; Path = '/api/auth/login' }
            @{ Method = 'Post'; Path = '/api/auth/logout' }
            @{ Method = 'Post'; Path = '/api/login' }
            @{ Method = 'Post'; Path = '/api/logout' }
            @{ Method = 'Post'; Path = '/api/sonicos/auth' }
            @{ Method = 'Delete'; Path = '/api/sonicos/auth' }
        ) {
            $result = Invoke-NetworkPostureSessionRequest -Method $Method -Uri "https://device.example.com$Path" -WebSession $script:session
            $result.Body.ok | Should -BeTrue
            Should -Invoke Invoke-RestMethod -Times 1 -Exactly
        }

        It 'refuses <Method> to <Path>, which is not a sign-in or sign-out path' -ForEach @(
            @{ Method = 'Post'; Path = '/api/sonicos/config-mode' }
            @{ Method = 'Post'; Path = '/api/sonicos/start-management' }
            @{ Method = 'Post'; Path = '/proxy/network/api/s/default/rest/wlanconf' }
            @{ Method = 'Delete'; Path = '/api/sonicos/user/local/users' }
            @{ Method = 'Post'; Path = '/api/v2/cmdb/system/admin' }
            @{ Method = 'Post'; Path = '/api/sonicos/auth/../config-mode' }
        ) {
            { Invoke-NetworkPostureSessionRequest -Method $Method -Uri "https://device.example.com$Path" -WebSession $script:session } |
                Should -Throw
            Should -Invoke Invoke-RestMethod -Times 0 -Exactly
        }

        It 'accepts only Post and Delete' {
            { Invoke-NetworkPostureSessionRequest -Method 'Put' -Uri 'https://device.example.com/api/sonicos/auth' -WebSession $script:session } | Should -Throw
            { Invoke-NetworkPostureSessionRequest -Method 'Patch' -Uri 'https://device.example.com/api/sonicos/auth' -WebSession $script:session } | Should -Throw
        }

        It 'refuses plain http and a query string' {
            { Invoke-NetworkPostureSessionRequest -Method Post -Uri 'http://device.example.com/api/login' -WebSession $script:session } | Should -Throw
            { Invoke-NetworkPostureSessionRequest -Method Post -Uri 'https://device.example.com/api/login?next=/api/x' -WebSession $script:session } | Should -Throw
            Should -Invoke Invoke-RestMethod -Times 0 -Exactly
        }

        It 'sends the body as JSON and the credential as Basic authentication' {
            $credential = [pscredential]::new('reader', (ConvertTo-SecureString -String 'SECRET-PASSWORD' -AsPlainText -Force))
            $null = Invoke-NetworkPostureSessionRequest -Method Post -Uri 'https://device.example.com/api/sonicos/auth' -WebSession $script:session -Credential $credential -Body @{ override = $false }
            Should -Invoke Invoke-RestMethod -Times 1 -Exactly -ParameterFilter {
                "$Authentication" -eq 'Basic' -and $Credential.UserName -eq 'reader' -and
                $Body -eq '{"override":false}' -and $ContentType -eq 'application/json'
            }
        }

        It 'reports a failure without the request body' {
            Mock Invoke-RestMethod { throw 'rejected body {"password":"SECRET-PASSWORD"}' }
            $failure = $null
            try {
                Invoke-NetworkPostureSessionRequest -Method Post -Uri 'https://device.example.com/api/login' -WebSession $script:session -Body @{ username = 'reader'; password = 'SECRET-PASSWORD' }
            }
            catch {
                $failure = $_.Exception.Message
            }
            $failure | Should -BeLike 'POST https://device.example.com/api/login failed*'
            $failure | Should -Not -Match 'SECRET'
        }
    }

    Context 'the check catalog' {
        BeforeAll {
            $catalogPath = Join-Path -Path $script:moduleRoot -ChildPath 'controls/manual-controls.json'
            $script:manualControls = @{}
            foreach ($control in (Get-Content -Path $catalogPath -Raw | ConvertFrom-Json).controls) {
                $script:manualControls[$control.checkId] = $control
            }
        }

        It 'reports only on checks that exist in manual-controls.json, at the same severity' {
            $catalog = Get-NetworkPostureCheckCatalog
            $catalog.Count | Should -BeGreaterThan 0
            foreach ($checkId in $catalog.Keys) {
                $script:manualControls.ContainsKey($checkId) | Should -BeTrue -Because "$checkId must be a control the portal knows"
                $catalog[$checkId].Severity | Should -Be $script:manualControls[$checkId].severity -Because "$checkId severity must match the control catalog"
                $catalog[$checkId].Setting | Should -Not -BeNullOrEmpty
                $catalog[$checkId].RecommendedValue | Should -Not -BeNullOrEmpty
            }
        }

        It 'reports only on network, wireless and hypervisor surfaces' {
            foreach ($checkId in (Get-NetworkPostureCheckCatalog).Keys) {
                $script:manualControls[$checkId].surface | Should -BeIn @('network', 'wireless', 'hypervisor')
            }
        }
    }

    Context 'the portal fleet contract' -Skip:$script:portalContractMissing {
        BeforeAll {
            $contractText = Get-Content -Path (Join-Path -Path $PSScriptRoot -ChildPath '../../portal/contracts/src/fleet-devices.ts') -Raw
            function Get-ContractList {
                param([string]$Name)
                if ($contractText -notmatch "export const $Name = \[([^\]]+)\] as const") { throw "$Name was not found in fleet-devices.ts" }
                @([regex]::Matches($Matches[1], '"([^"]+)"') | ForEach-Object { $_.Groups[1].Value })
            }
            function Get-ValidateSet {
                param([string]$Command, [string]$Parameter)
                @((Get-Command -Name $Command).Parameters[$Parameter].Attributes |
                        Where-Object { $_ -is [System.Management.Automation.ValidateSetAttribute] } |
                        ForEach-Object { $_.ValidValues })
            }
        }

        It 'accepts exactly the portal values for <Parameter>' -ForEach @(
            @{ Command = 'ConvertTo-NetworkPostureDevice'; Parameter = 'Kind'; Contract = 'DEVICE_KINDS' }
            @{ Command = 'ConvertTo-NetworkPostureDevice'; Parameter = 'Platform'; Contract = 'DEVICE_PLATFORMS' }
            @{ Command = 'ConvertTo-NetworkPostureFact'; Parameter = 'FactKind'; Contract = 'DEVICE_FACT_KINDS' }
            @{ Command = 'ConvertTo-NetworkPostureFact'; Parameter = 'Status'; Contract = 'DEVICE_FACT_STATUSES' }
        ) {
            $expected = Get-ContractList -Name $Contract | Sort-Object
            Get-ValidateSet -Command $Command -Parameter $Parameter | Sort-Object | Should -Be $expected
        }

        It 'uses a device source the portal knows' {
            Get-ContractList -Name 'DEVICE_SOURCE_KINDS' | Should -Contain (New-TestDevice).source
        }
    }
}
