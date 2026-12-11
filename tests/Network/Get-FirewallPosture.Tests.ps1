#Requires -Modules Pester
<#
.SYNOPSIS
    Tests for Network/Get-FirewallPosture.ps1 (EPIC-047).
.DESCRIPTION
    The offline readers are tested from synthetic FortiGate backups and a synthetic
    SonicWall settings export in tests/Fixtures/Network. The live readers are tested
    with Invoke-RestMethod mocked to answer from synthetic API responses, so every
    request the collector would send is seen and checked. Nothing here reaches a real
    firewall.

    Variables the mock reads are named $mock* and are plain (not $script:) variables:
    the mock body runs beneath the collector script, where $script: is the collector's
    own scope and a short name could collide with one of the collector's variables.
#>

Describe 'Get-FirewallPosture' {
    BeforeAll {
        $script:collector = Join-Path -Path $PSScriptRoot -ChildPath '../../src/M365-Assess/Network/Get-FirewallPosture.ps1'
        $fixtureRoot = Join-Path -Path $PSScriptRoot -ChildPath '../Fixtures/Network'
        $script:fortiGateBackup = Join-Path -Path $fixtureRoot -ChildPath 'fortigate-backup-synthetic.conf'
        $script:fortiGateMultiVdom = Join-Path -Path $fixtureRoot -ChildPath 'fortigate-backup-multivdom-synthetic.conf'
        $script:fortiGateApi = Join-Path -Path $fixtureRoot -ChildPath 'fortigate-api-synthetic.json'
        $script:sonicWallApi = Join-Path -Path $fixtureRoot -ChildPath 'sonicwall-api-synthetic.json'
        $script:sonicWallSettings = Join-Path -Path $fixtureRoot -ChildPath 'sonicwall-settings-synthetic.exp.txt'
        $script:exportedAt = [datetime]::new(2026, 12, 1, 12, 0, 0, [System.DateTimeKind]::Utc)

        function Get-TestFact {
            param([Parameter(Mandatory)]$Report, [Parameter(Mandatory)][string]$CheckId)
            $Report.facts | Where-Object { $_.checkId -eq $CheckId }
        }
        function New-TestSonicWallExport {
            # A real .exp is base64 of key=value pairs joined by &, ending in &&. The
            # fixture keeps the pairs readable, one per line; this encodes them.
            param([Parameter(Mandatory)][string]$Name, [string[]]$Line)
            if (-not $Line) { $Line = Get-Content -Path $script:sonicWallSettings | Where-Object { $_.Trim() } }
            $joined = ($Line -join '&') + '&&'
            $path = Join-Path -Path $TestDrive -ChildPath $Name
            [System.IO.File]::WriteAllText($path, [System.Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($joined)))
            $path
        }
        function New-TestConfigFile {
            param([Parameter(Mandatory)][string]$Name, [Parameter(Mandatory)][string]$Text)
            $path = Join-Path -Path $TestDrive -ChildPath $Name
            [System.IO.File]::WriteAllText($path, $Text)
            $path
        }
        function Get-TestApiResponse {
            # path -> response, as fresh editable objects.
            param([Parameter(Mandatory)][string]$Path)
            $responses = @{}
            $content = Get-Content -Path $Path -Raw | ConvertFrom-Json
            foreach ($property in $content.PSObject.Properties) { $responses[$property.Name] = $property.Value }
            $responses
        }
        function New-TestHttpFailure {
            param([Parameter(Mandatory)][System.Net.HttpStatusCode]$StatusCode)
            $response = [System.Net.Http.HttpResponseMessage]::new($StatusCode)
            [Microsoft.PowerShell.Commands.HttpResponseException]::new('synthetic failure', $response)
        }
        function ConvertTo-TestSecureString {
            param([Parameter(Mandatory)][string]$Text)
            ConvertTo-SecureString -String $Text -AsPlainText -Force
        }
        function ConvertFrom-TestSecureString {
            param([Parameter(Mandatory)][securestring]$SecureString)
            [pscredential]::new('unused', $SecureString).GetNetworkCredential().Password
        }
    }

    Context 'a FortiGate configuration backup' {
        BeforeAll {
            $script:report = & $script:collector -InputPath $script:fortiGateBackup -ExportedAt $script:exportedAt
        }

        It 'reports the firewall in the portal fleet-device shape' {
            $script:report.collectorKind | Should -Be 'fortigate'
            $script:report.collectedAt | Should -Be '2026-12-01T12:00:00.000Z'
            $script:report.devices.Count | Should -Be 1
            $device = $script:report.devices[0]
            $device.externalId | Should -Be 'fortigate:fw-synth-hq'
            $device.source | Should -Be 'network-collector'
            $device.kind | Should -Be 'network'
            $device.platform | Should -Be 'fortigate'
            $device.hostname | Should -Be 'fw-synth-hq'
            $device.vendor | Should -Be 'Fortinet'
            $device.model | Should -Be 'FGT60F'
            $device.osName | Should -Be 'FortiOS'
            $device.osVersion | Should -Be '7.2.8'
            $device.lastSeenAt | Should -Be '2026-12-01T12:00:00.000Z'
        }

        It 'fails WAN management for HTTPS and SSH on a WAN interface' {
            $fact = Get-TestFact -Report $script:report -CheckId 'NET-WANMGMT-001'
            $fact.status | Should -Be 'fail'
            $fact.factKind | Should -Be 'management-exposure'
            $fact.summary | Should -Be 'Management services are enabled on WAN interface(s) wan1 (HTTPS, SSH)'
            $fact.raw.wanInterfaces.name | Should -Be @('wan1', 'wan2')
            $fact.raw.readFrom | Should -Be 'config-export'
        }

        It 'fails administrator MFA and counts accounts without naming them' {
            $fact = Get-TestFact -Report $script:report -CheckId 'NET-MFA-001'
            $fact.status | Should -Be 'fail'
            $fact.summary | Should -Be '1 of 3 administrator account(s) sign in without a second factor'
            $fact.currentValue | Should -Be '1/3 administrator account(s) with a second factor'
            $fact.raw.accountsRemoteAuth | Should -Be 1
            ($script:report | ConvertTo-Json -Depth 20) | Should -Not -Match 'synthadmin|synthoperator|synthremote'
        }

        It 'reviews FIPS mode, because a backup lists only non-default settings' {
            $fact = Get-TestFact -Report $script:report -CheckId 'NET-FIPS-001'
            $fact.status | Should -Be 'review'
            $script:report.warnings | Should -Contain 'fw-synth-hq: The backup does not state the FIPS-CC mode.'
        }

        It 'reviews firmware, because a backup cannot say whether newer firmware exists' {
            $fact = Get-TestFact -Report $script:report -CheckId 'NET-FW-PATCH-001'
            $fact.status | Should -Be 'review'
            $fact.factKind | Should -Be 'firmware'
            $fact.currentValue | Should -Be 'FortiOS 7.2.8'
            $fact.raw.firmwareBuild | Should -Be '1639'
            $fact.raw.gradedFrom | Should -Be 'none'
        }

        It 'emits one fact and one finding per check' {
            $script:report.facts.checkId | Should -Be @('NET-WANMGMT-001', 'NET-MFA-001', 'NET-FIPS-001', 'NET-FW-PATCH-001')
            $script:report.findings.Count | Should -Be 4
        }

        It 'never copies a password, key, token serial or shared secret out of the backup' {
            ($script:report | ConvertTo-Json -Depth 20) | Should -Not -Match 'SYNTHETIC-SECRET|PRIVATE KEY|CERTIFICATE'
        }

        It 'is not fooled by a set line inside a multi-line private key' {
            $script:report.devices[0].hostname | Should -Not -Match 'not-a-real-setting'
        }

        It 'dates the data from the file when -ExportedAt is not given' {
            $copy = New-TestConfigFile -Name 'dated.conf' -Text (Get-Content -Path $script:fortiGateBackup -Raw)
            (Get-Item -LiteralPath $copy).LastWriteTimeUtc = [datetime]::new(2026, 11, 15, 8, 30, 0, [System.DateTimeKind]::Utc)
            $report = & $script:collector -InputPath $copy
            $report.collectedAt | Should -Be '2026-11-15T08:30:00.000Z'
        }
    }

    Context 'a multi-VDOM FortiGate backup' {
        BeforeAll {
            $script:report = & $script:collector -InputPath $script:fortiGateMultiVdom -ExportedAt $script:exportedAt
        }

        It 'reads settings from inside the config global wrapper' {
            $script:report.devices[0].hostname | Should -Be 'fw-synth-dc'
            $script:report.devices[0].model | Should -Be 'FG6H1F'
            $script:report.devices[0].osVersion | Should -Be '7.4.8'
        }

        It 'warns when a WAN interface answers ping only' {
            $fact = Get-TestFact -Report $script:report -CheckId 'NET-WANMGMT-001'
            $fact.status | Should -Be 'warning'
            $fact.summary | Should -Be 'No management service is enabled on a WAN interface, but ping is answered on port1'
            $fact.raw.administratorsLimitedToTrustedHosts | Should -BeTrue
        }

        It 'passes administrator MFA when every account has a second factor' {
            $fact = Get-TestFact -Report $script:report -CheckId 'NET-MFA-001'
            $fact.status | Should -Be 'pass'
            $fact.summary | Should -Be 'All 2 administrator account(s) sign in with a second factor'
        }

        It 'passes FIPS mode when the backup states it is enabled' {
            (Get-TestFact -Report $script:report -CheckId 'NET-FIPS-001').status | Should -Be 'pass'
            $script:report.warnings.Count | Should -Be 0
        }
    }

    Context 'FortiGate backup edge cases' {
        It 'treats an interface with no role as WAN only when it has a factory WAN name' {
            $text = @(
                '#config-version=FGT40F-7.2.8-FW-build1639-240313:opmode=0:vdom=0:user=x'
                'config system global', '    set hostname "fw-synth-edge"', 'end'
                'config system interface'
                '    edit "wan"', '        set allowaccess https', '    next'
                '    edit "port5"', '        set allowaccess ssh', '    next'
                'end'
            ) -join "`n"
            $report = & $script:collector -InputPath (New-TestConfigFile -Name 'norole.conf' -Text $text) -ExportedAt $script:exportedAt
            $fact = Get-TestFact -Report $report -CheckId 'NET-WANMGMT-001'
            $fact.status | Should -Be 'fail'
            $fact.summary | Should -Be 'Management services are enabled on WAN interface(s) wan (HTTPS)'
        }

        It 'reviews WAN management when no interface can be identified as WAN' {
            $text = @(
                '#config-version=FGT40F-7.2.8-FW-build1639-240313:opmode=0:vdom=0:user=x'
                'config system global', '    set hostname "fw-synth-edge"', 'end'
                'config system interface'
                '    edit "port5"', '        set allowaccess https', '        set role undefined', '    next'
                'end'
            ) -join "`n"
            $report = & $script:collector -InputPath (New-TestConfigFile -Name 'nowan.conf' -Text $text) -ExportedAt $script:exportedAt
            $fact = Get-TestFact -Report $report -CheckId 'NET-WANMGMT-001'
            $fact.status | Should -Be 'review'
            $fact.summary | Should -Be 'None of the 1 interface(s) could be identified as a WAN interface'
        }

        It 'passes WAN management when no service is allowed on the WAN interface' {
            $text = @(
                '#config-version=FGT40F-7.2.8-FW-build1639-240313:opmode=0:vdom=0:user=x'
                'config system global', '    set hostname "fw-synth-edge"', 'end'
                'config system interface'
                '    edit "wan1"', '        set role wan', '    next'
                '    edit "lan"', '        set allowaccess ping https ssh', '        set role lan', '    next'
                'end'
            ) -join "`r`n"
            $report = & $script:collector -InputPath (New-TestConfigFile -Name 'clean.conf' -Text $text) -ExportedAt $script:exportedAt
            $fact = Get-TestFact -Report $report -CheckId 'NET-WANMGMT-001'
            $fact.status | Should -Be 'pass'
            $fact.summary | Should -Be 'No management service is enabled on the 1 WAN interface(s)'
        }

        It 'counts management allowed on a secondary address of a WAN interface' {
            $text = @(
                '#config-version=FGT40F-7.2.8-FW-build1639-240313:opmode=0:vdom=0:user=x'
                'config system global', '    set hostname "fw-synth-edge"', 'end'
                'config system interface'
                '    edit "wan1"', '        set role wan'
                '        config secondaryip', '            edit 1', '                set allowaccess snmp', '            next', '        end'
                '    next'
                'end'
            ) -join "`n"
            $report = & $script:collector -InputPath (New-TestConfigFile -Name 'secondary.conf' -Text $text) -ExportedAt $script:exportedAt
            (Get-TestFact -Report $report -CheckId 'NET-WANMGMT-001').summary | Should -Be 'Management services are enabled on WAN interface(s) wan1 (SNMP)'
        }

        It 'reviews, and does not fail, exposed management when every administrator is limited to trusted hosts' {
            $text = (Get-Content -Path $script:fortiGateMultiVdom -Raw) -replace 'set allowaccess ping\r?\n(\s+)set type physical\r?\n(\s+)set role wan', "set allowaccess ping https`n`$1set type physical`n`$2set role wan"
            $report = & $script:collector -InputPath (New-TestConfigFile -Name 'trusted.conf' -Text $text) -ExportedAt $script:exportedAt
            $fact = Get-TestFact -Report $report -CheckId 'NET-WANMGMT-001'
            $fact.status | Should -Be 'review'
            $fact.summary | Should -Match 'every administrator is limited to trusted hosts; confirm those hosts are your management addresses'
        }

        It 'reviews the checks whose section is missing from the backup' {
            $text = @(
                '#config-version=FGT40F-7.2.8-FW-build1639-240313:opmode=0:vdom=0:user=x'
                'config system global', '    set hostname "fw-synth-edge"', 'end'
            ) -join "`n"
            $report = & $script:collector -InputPath (New-TestConfigFile -Name 'sparse.conf' -Text $text) -ExportedAt $script:exportedAt
            (Get-TestFact -Report $report -CheckId 'NET-WANMGMT-001').summary | Should -Be 'The interface list could not be read, so WAN management exposure was not checked'
            (Get-TestFact -Report $report -CheckId 'NET-MFA-001').status | Should -Be 'review'
            $report.facts.status | Sort-Object -Unique | Should -Be 'review'
            $report.warnings | Should -Contain 'fw-synth-edge: The backup has no system interface section.'
        }

        It 'fails FIPS mode when the backup states it is disabled' {
            $text = @(
                '#config-version=FGT40F-7.2.8-FW-build1639-240313:opmode=0:vdom=0:user=x'
                'config system global', '    set hostname "fw-synth-edge"', 'end'
                'config system fips-cc', '    set status disable', 'end'
            ) -join "`n"
            $report = & $script:collector -InputPath (New-TestConfigFile -Name 'nofips.conf' -Text $text) -ExportedAt $script:exportedAt
            (Get-TestFact -Report $report -CheckId 'NET-FIPS-001').status | Should -Be 'fail'
        }

        It 'still identifies the firewall by host name when the version header is missing' {
            $text = "config system global`n    set hostname `"fw-synth-nohdr`"`nend`n"
            $report = & $script:collector -InputPath (New-TestConfigFile -Name 'noheader.conf' -Text $text) -ExportedAt $script:exportedAt
            $report.devices[0].externalId | Should -Be 'fortigate:fw-synth-nohdr'
            (Get-TestFact -Report $report -CheckId 'NET-FW-PATCH-001').currentValue | Should -Be 'Firmware version unknown'
            $report.warnings | Should -Contain 'fw-synth-nohdr: The backup has no #config-version header, so the model and firmware version are unknown.'
        }
    }

    Context 'a SonicWall settings export' {
        BeforeAll {
            $script:exportPath = New-TestSonicWallExport -Name 'settings.exp'
            $script:report = & $script:collector -InputPath $script:exportPath -ExportedAt $script:exportedAt
        }

        It 'reports the firewall in the portal fleet-device shape' {
            $script:report.collectorKind | Should -Be 'sonicwall'
            $device = $script:report.devices[0]
            $device.externalId | Should -Be 'sonicwall:fw-synth-exp'
            $device.platform | Should -Be 'sonicwall'
            $device.vendor | Should -Be 'SonicWall'
            $device.model | Should -Be 'TZ 470'
            $device.serial | Should -Be 'SYNTH0000002'
            $device.osName | Should -Be 'SonicOS'
            $device.osVersion | Should -Be '7.1.2-7019'
        }

        It 'finds WAN interfaces by zone type, not zone name' {
            $fact = Get-TestFact -Report $script:report -CheckId 'NET-WANMGMT-001'
            $fact.raw.wanInterfaces.name | Should -Be @('X1', 'X2')
            $fact.raw.wanInterfaces[1].zone | Should -Be 'Uplink B'
            $fact.status | Should -Be 'warning'
            $fact.summary | Should -Be 'No management service is enabled on a WAN interface, but ping is answered on X1'
        }

        It 'reviews administrator MFA, because only the built-in admin is in the export' {
            $fact = Get-TestFact -Report $script:report -CheckId 'NET-MFA-001'
            $fact.status | Should -Be 'review'
            $fact.summary | Should -Be 'The 1 administrator account(s) that could be read use a second factor, but not every account could be read'
        }

        It 'reviews FIPS mode and firmware, which an export does not record' {
            (Get-TestFact -Report $script:report -CheckId 'NET-FIPS-001').status | Should -Be 'review'
            (Get-TestFact -Report $script:report -CheckId 'NET-FW-PATCH-001').status | Should -Be 'review'
            $script:report.warnings | Should -Contain 'fw-synth-exp: A settings export does not record FIPS mode.'
        }

        It 'never copies a password, seed or shared secret out of the export' {
            ($script:report | ConvertTo-Json -Depth 20) | Should -Not -Match 'SYNTHETIC-SECRET'
        }

        It 'fails administrator MFA when the built-in admin has no one-time password' {
            $lines = Get-Content -Path $script:sonicWallSettings | Where-Object { $_.Trim() } | ForEach-Object { $_ -replace '^adminOtpReq=on$', 'adminOtpReq=off' }
            $report = & $script:collector -InputPath (New-TestSonicWallExport -Name 'no-otp.exp' -Line $lines) -ExportedAt $script:exportedAt
            (Get-TestFact -Report $report -CheckId 'NET-MFA-001').status | Should -Be 'fail'
        }

        It 'fails WAN management when HTTPS management is on for a WAN-type zone' {
            $lines = Get-Content -Path $script:sonicWallSettings | Where-Object { $_.Trim() } | ForEach-Object { $_ -replace '^iface_https_mgmt_2=0$', 'iface_https_mgmt_2=1' }
            $report = & $script:collector -InputPath (New-TestSonicWallExport -Name 'wan-https.exp' -Line $lines) -ExportedAt $script:exportedAt
            $fact = Get-TestFact -Report $report -CheckId 'NET-WANMGMT-001'
            $fact.status | Should -Be 'fail'
            $fact.summary | Should -Be 'Management services are enabled on WAN interface(s) X2 (HTTPS)'
        }

        It 'falls back to the zone name WAN when the export has no zone table' {
            $lines = Get-Content -Path $script:sonicWallSettings | Where-Object { $_.Trim() -and $_ -notmatch '^zoneObj' }
            $report = & $script:collector -InputPath (New-TestSonicWallExport -Name 'no-zones.exp' -Line $lines) -ExportedAt $script:exportedAt
            (Get-TestFact -Report $report -CheckId 'NET-WANMGMT-001').raw.wanInterfaces.name | Should -Be @('X1')
        }

        It 'rejects a file that is not a settings export' {
            $notBase64 = New-TestConfigFile -Name 'garbage.exp' -Text 'this is ~ not base64 !'
            { & $script:collector -InputPath $notBase64 -Format SonicWallExport } | Should -Throw '*not base64 text*'
            $wrongContent = New-TestSonicWallExport -Name 'other.exp' -Line 'something=else', 'another=thing'
            { & $script:collector -InputPath $wrongContent } | Should -Throw '*none of the expected SonicWall settings*'
        }

        It 'says so when it is handed a zip archive instead of the export inside it' {
            $zipped = Join-Path -Path $TestDrive -ChildPath 'export.zip.exp'
            [System.IO.File]::WriteAllBytes($zipped, [byte[]](0x50, 0x4B, 0x03, 0x04, 0x00, 0x00))
            { & $script:collector -InputPath $zipped } | Should -Throw '*zip archive*'
        }
    }

    Context 'input handling' {
        It 'works out the format of each file' {
            $export = New-TestSonicWallExport -Name 'auto.exp'
            (& $script:collector -InputPath $export -ExportedAt $script:exportedAt).collectorKind | Should -Be 'sonicwall'
            (& $script:collector -InputPath $script:fortiGateBackup -ExportedAt $script:exportedAt).collectorKind | Should -Be 'fortigate'
        }

        It 'reports several firewalls of one vendor together' {
            $report = & $script:collector -InputPath $script:fortiGateBackup, $script:fortiGateMultiVdom -ExportedAt $script:exportedAt
            $report.devices.externalId | Should -Be @('fortigate:fw-synth-hq', 'fortigate:fw-synth-dc')
            $report.facts.Count | Should -Be 8
            $report.findings.Count | Should -Be 4
            ($report.findings | Where-Object { $_.checkId -eq 'NET-MFA-001' }).evidence.deviceCount | Should -Be 2
        }

        It 'refuses to mix vendors in one report' {
            $export = New-TestSonicWallExport -Name 'mixed.exp'
            { & $script:collector -InputPath $script:fortiGateBackup, $export } | Should -Throw '*One report holds one vendor*'
        }

        It 'rejects a file it cannot recognise, a missing file, and empty input' {
            $unknown = New-TestConfigFile -Name 'unknown.txt' -Text 'hello: world ~'
            { & $script:collector -InputPath $unknown } | Should -Throw '*was not recognised*'
            { & $script:collector -InputPath (Join-Path -Path $TestDrive -ChildPath 'absent.conf') } | Should -Throw '*File not found*'
            { & $script:collector -InputObject @() } | Should -Throw '*no firewall data*'
        }

        It 'rejects a snapshot with an unsupported vendor' {
            { & $script:collector -InputObject @{ vendor = 'other'; collectedAt = '2026-12-01T12:00:00Z'; hostname = 'x' } } | Should -Throw '*unsupported vendor*'
        }

        It 'grades from a firmware reference row, matching vendor and model' {
            $reference = @{ vendor = 'Fortinet'; model = 'FGT60F'; latestVersion = '7.2.11'; verifiedAt = '2026-11-20T00:00:00Z' }
            $report = & $script:collector -InputPath $script:fortiGateBackup -ExportedAt $script:exportedAt -FirmwareReference $reference
            $fact = Get-TestFact -Report $report -CheckId 'NET-FW-PATCH-001'
            $fact.status | Should -Be 'fail'
            $fact.raw.gradedFrom | Should -Be 'firmware-reference'
            $fact.raw.latestVersion | Should -Be '7.2.11'

            $reference.latestVersion = '7.2.8'
            $current = & $script:collector -InputPath $script:fortiGateBackup -ExportedAt $script:exportedAt -FirmwareReference $reference
            (Get-TestFact -Report $current -CheckId 'NET-FW-PATCH-001').status | Should -Be 'pass'
        }

        It 'fails firmware for a model that is past its end of support' {
            $reference = @{ vendor = 'SonicWall'; model = 'TZ 470'; latestVersion = '7.1.2-7019'; endOfSupportAt = '2026-06-30T00:00:00Z'; verifiedAt = '2026-11-20T00:00:00Z' }
            $report = & $script:collector -InputPath (New-TestSonicWallExport -Name 'eos.exp') -ExportedAt $script:exportedAt -FirmwareReference $reference
            $fact = Get-TestFact -Report $report -CheckId 'NET-FW-PATCH-001'
            $fact.status | Should -Be 'fail'
            $fact.summary | Should -Be 'SonicWall TZ 470 reached end of support on 2026-06-30'
        }

        It 'writes the report to -OutputPath' {
            $path = Join-Path -Path $TestDrive -ChildPath 'firewall-report.json'
            $null = & $script:collector -InputPath $script:fortiGateBackup -ExportedAt $script:exportedAt -OutputPath $path
            $text = Get-Content -Path $path -Raw
            $text | Should -Not -Match 'SYNTHETIC-SECRET'
            $loaded = $text | ConvertFrom-Json
            $loaded.schemaVersion | Should -Be '1.0.0'
            $loaded.facts.Count | Should -Be 4
        }
    }

    Context 'reading a live firewall' {
        BeforeEach {
            $mockCalls = [System.Collections.Generic.List[object]]::new()
            $mockResponses = @{}
            $mockFailures = @{}

            Mock Invoke-RestMethod {
                $requestPath = ([uri]$Uri).AbsolutePath
                $verb = "$Method".ToUpperInvariant()
                $mockCalls.Add([pscustomobject]@{
                        Method         = $verb
                        Uri            = "$Uri"
                        Path           = $requestPath
                        Headers        = $Headers
                        Body           = $Body
                        Authentication = "$Authentication"
                        Token          = $Token
                        Credential     = $Credential
                        HasSession     = $null -ne $WebSession
                        SkipCert       = [bool]$SkipCertificateCheck
                    })
                $failure = $mockFailures["$verb $requestPath"]
                if ($failure) { throw $failure }
                if ($verb -eq 'DELETE') { return [pscustomobject]@{ status = [pscustomobject]@{ success = $true } } }
                if (-not $mockResponses.ContainsKey($requestPath)) { throw "Unexpected request $verb $requestPath" }
                $mockResponses[$requestPath]
            }
        }

        Context 'FortiGate REST API' {
            BeforeEach {
                $mockResponses = Get-TestApiResponse -Path $script:fortiGateApi
                $apiToken = ConvertTo-TestSecureString -Text 'SYNTHETIC-SECRET-api-token'
            }

            It 'sends five GET requests with the token as a bearer token, and nothing else' {
                $null = & $script:collector -Uri 'https://fw.example.com:8443/ng/system/dashboard' -ApiToken $apiToken
                $mockCalls.Uri | Should -Be @(
                    'https://fw.example.com:8443/api/v2/monitor/system/status'
                    'https://fw.example.com:8443/api/v2/cmdb/system/interface'
                    'https://fw.example.com:8443/api/v2/cmdb/system/admin'
                    'https://fw.example.com:8443/api/v2/cmdb/system/fips-cc'
                    'https://fw.example.com:8443/api/v2/monitor/system/firmware')
                foreach ($call in $mockCalls) {
                    $call.Method | Should -Be 'GET'
                    $call.Body | Should -BeNullOrEmpty
                    $call.Authentication | Should -Be 'Bearer'
                    ConvertFrom-TestSecureString -SecureString $call.Token | Should -Be 'SYNTHETIC-SECRET-api-token'
                    $call.Uri | Should -Not -Match 'access_token|SYNTHETIC-SECRET' -Because 'the token must never be put in the address'
                    $call.SkipCert | Should -BeFalse
                }
            }

            It 'reports the firewall with its serial number, model and firmware' {
                $report = & $script:collector -Uri 'https://fw.example.com' -ApiToken $apiToken
                $report.collectorKind | Should -Be 'fortigate'
                $device = $report.devices[0]
                $device.externalId | Should -Be 'fortigate:fw-synth-hq'
                $device.serial | Should -Be 'FGT60FSYNTH00001'
                $device.model | Should -Be 'FortiGate 60F'
                $device.osVersion | Should -Be '7.2.8'
                $device.ipAddress | Should -BeNullOrEmpty
            }

            It 'records the management address when the firewall was addressed by IP' {
                $report = & $script:collector -Uri 'https://192.0.2.1' -ApiToken $apiToken
                $report.devices[0].ipAddress | Should -Be '192.0.2.1'
            }

            It 'finds HTTPS on a secondary WAN address, and reviews it because every administrator has trusted hosts' {
                $report = & $script:collector -Uri 'https://fw.example.com' -ApiToken $apiToken
                $fact = Get-TestFact -Report $report -CheckId 'NET-WANMGMT-001'
                $fact.status | Should -Be 'review'
                $fact.currentValue | Should -Be 'Management enabled on WAN: wan2 (HTTPS)'
                $fact.raw.readFrom | Should -Be 'api'
            }

            It 'fails WAN management when an administrator can sign in from anywhere' {
                $mockResponses['/api/v2/cmdb/system/admin'].results[1].trusthost1 = '0.0.0.0 0.0.0.0'
                $report = & $script:collector -Uri 'https://fw.example.com' -ApiToken $apiToken
                (Get-TestFact -Report $report -CheckId 'NET-WANMGMT-001').status | Should -Be 'fail'
            }

            It 'passes administrator MFA, fails FIPS mode, and fails firmware from FortiGuard' {
                $report = & $script:collector -Uri 'https://fw.example.com' -ApiToken $apiToken
                (Get-TestFact -Report $report -CheckId 'NET-MFA-001').status | Should -Be 'pass'
                (Get-TestFact -Report $report -CheckId 'NET-FIPS-001').status | Should -Be 'fail'
                $firmware = Get-TestFact -Report $report -CheckId 'NET-FW-PATCH-001'
                $firmware.status | Should -Be 'fail'
                $firmware.summary | Should -Be 'Running FortiOS 7.2.8; 7.2.11 is available' -Because 'only patches of the running 7.2 release count, and the newest one is offered'
                $firmware.raw.gradedFrom | Should -Be 'device'
            }

            It 'passes firmware when FortiGuard lists nothing newer in the running release' {
                $results = $mockResponses['/api/v2/monitor/system/firmware'].results
                $results.available = @($results.available | Where-Object { $_.minor -ne 2 })
                $report = & $script:collector -Uri 'https://fw.example.com' -ApiToken $apiToken
                (Get-TestFact -Report $report -CheckId 'NET-FW-PATCH-001').status | Should -Be 'pass'
            }

            It 'reviews firmware when FortiGuard lists no images at all' {
                $mockResponses['/api/v2/monitor/system/firmware'].results.available = @()
                $report = & $script:collector -Uri 'https://fw.example.com' -ApiToken $apiToken
                (Get-TestFact -Report $report -CheckId 'NET-FW-PATCH-001').status | Should -Be 'review'
                ($report.warnings -join "`n") | Should -Match 'FortiGuard listed no firmware images'
            }

            It 'matches a firmware reference written for the platform code as well as the model name' {
                $reference = @{ vendor = 'Fortinet'; model = 'FGT60F'; latestVersion = '7.2.8'; verifiedAt = ([datetime]::UtcNow.AddDays(-5).ToString('o')) }
                $report = & $script:collector -Uri 'https://fw.example.com' -ApiToken $apiToken -FirmwareReference $reference
                $fact = Get-TestFact -Report $report -CheckId 'NET-FW-PATCH-001'
                $fact.status | Should -Be 'pass' -Because 'the reference takes precedence over the FortiGuard answer'
                $fact.raw.gradedFrom | Should -Be 'firmware-reference'
            }

            It 'reviews administrator MFA when the API administrator cannot list accounts' {
                $mockResponses['/api/v2/cmdb/system/admin'].results = @()
                $report = & $script:collector -Uri 'https://fw.example.com' -ApiToken $apiToken
                (Get-TestFact -Report $report -CheckId 'NET-MFA-001').status | Should -Be 'review'
                $report.warnings | Should -Contain 'fw-synth-hq: The API administrator cannot list administrator accounts. Only a super_admin profile can.'
            }

            It 'reviews a check whose endpoint cannot be read and still reports the rest' {
                $mockFailures['GET /api/v2/cmdb/system/interface'] = New-TestHttpFailure -StatusCode Forbidden
                $mockFailures['GET /api/v2/cmdb/system/fips-cc'] = New-TestHttpFailure -StatusCode NotFound
                $report = & $script:collector -Uri 'https://fw.example.com' -ApiToken $apiToken
                (Get-TestFact -Report $report -CheckId 'NET-WANMGMT-001').status | Should -Be 'review'
                (Get-TestFact -Report $report -CheckId 'NET-FIPS-001').status | Should -Be 'review'
                (Get-TestFact -Report $report -CheckId 'NET-MFA-001').status | Should -Be 'pass'
                ($report.warnings -join "`n") | Should -Match 'Interfaces could not be read\. GET https://fw\.example\.com/api/v2/cmdb/system/interface failed with HTTP 403'
                ($report.warnings -join "`n") | Should -Match 'FIPS-CC mode could not be read\..*HTTP 404'
            }

            It 'stops when the firewall will not identify itself, without repeating the token' {
                $mockFailures['GET /api/v2/monitor/system/status'] = 'rejected token SYNTHETIC-SECRET-api-token'
                $failure = $null
                try { $null = & $script:collector -Uri 'https://fw.example.com' -ApiToken $apiToken }
                catch { $failure = $_.Exception.Message }
                $failure | Should -BeLike 'GET https://fw.example.com/api/v2/monitor/system/status failed*'
                $failure | Should -Not -Match 'SYNTHETIC-SECRET'
                $mockCalls.Count | Should -Be 1
            }

            It 'refuses an http address before sending anything' {
                { & $script:collector -Uri 'http://fw.example.com' -ApiToken $apiToken } | Should -Throw '*Only https addresses are supported*'
                $mockCalls.Count | Should -Be 0
            }

            It 'never writes the token, a password hash or an account name into the report' {
                $report = & $script:collector -Uri 'https://fw.example.com' -ApiToken $apiToken
                ($report | ConvertTo-Json -Depth 20) | Should -Not -Match 'SYNTHETIC-SECRET|synthadmin|synthoperator'
            }

            It 'returns a secret-free snapshot that grades the same offline' {
                $path = Join-Path -Path $TestDrive -ChildPath 'fortigate-snapshot.json'
                $snapshots = @(& $script:collector -Uri 'https://fw.example.com' -ApiToken $apiToken -SnapshotOnly -OutputPath $path)
                $snapshots.Count | Should -Be 1
                $snapshots[0].vendor | Should -Be 'fortigate'
                $snapshots[0].administrators.total | Should -Be 2
                $text = Get-Content -Path $path -Raw
                $text | Should -Not -Match 'SYNTHETIC-SECRET|synthadmin'

                $live = & $script:collector -Uri 'https://fw.example.com' -ApiToken $apiToken
                $offline = & $script:collector -InputPath $path
                foreach ($fact in $live.facts) {
                    $match = Get-TestFact -Report $offline -CheckId $fact.checkId
                    $match.status | Should -Be $fact.status -Because "$($fact.checkId) must grade the same from a saved snapshot"
                    $match.summary | Should -Be $fact.summary
                }
            }
        }

        Context 'SonicOS API' {
            BeforeEach {
                $mockResponses = Get-TestApiResponse -Path $script:sonicWallApi
                $credential = [pscredential]::new('synth-reader', (ConvertTo-TestSecureString -Text 'SYNTHETIC-SECRET-password'))
            }

            It 'signs in without pre-empting anyone, reads with GET, and signs out' {
                $null = & $script:collector -Uri 'https://192.0.2.1' -Credential $credential
                $mockCalls[0].Method | Should -Be 'POST'
                $mockCalls[0].Uri | Should -Be 'https://192.0.2.1/api/sonicos/auth'
                $mockCalls[0].Authentication | Should -Be 'Basic'
                $mockCalls[0].Credential.UserName | Should -Be 'synth-reader'
                ($mockCalls[0].Body | ConvertFrom-Json).override | Should -BeFalse
                $mockCalls[0].Body | Should -Not -Match 'SYNTHETIC-SECRET' -Because 'the password travels in the Authorization header, not the body'

                $reads = @($mockCalls | Select-Object -Skip 1 | Select-Object -SkipLast 1)
                $reads.Method | Sort-Object -Unique | Should -Be 'GET'
                $reads.Path | Should -Be @(
                    '/api/sonicos/version', '/api/sonicos/zones', '/api/sonicos/interfaces/ipv4', '/api/sonicos/fips'
                    '/api/sonicos/administration/global', '/api/sonicos/user/local/groups', '/api/sonicos/user/local/users'
                    '/api/sonicos/reporting/firmware-update')
                $reads.HasSession | Sort-Object -Unique | Should -Be $true
                @($reads | Where-Object { $null -ne $_.Credential }).Count | Should -Be 0 -Because 'the credential is sent once, at sign-in'

                $mockCalls[-1].Method | Should -Be 'DELETE'
                $mockCalls[-1].Path | Should -Be '/api/sonicos/auth'
            }

            It 'never asks for configuration mode or starts a management session' {
                $null = & $script:collector -Uri 'https://192.0.2.1' -Credential $credential
                $mockCalls.Path | Should -Not -Contain '/api/sonicos/config-mode'
                $mockCalls.Path | Should -Not -Contain '/api/sonicos/start-management'
                @($mockCalls | Where-Object { $_.Method -notin @('GET') }).Path | Should -Be @('/api/sonicos/auth', '/api/sonicos/auth')
            }

            It 'reports the firewall with its name, model, serial number and firmware' {
                $report = & $script:collector -Uri 'https://192.0.2.1' -Credential $credential
                $report.collectorKind | Should -Be 'sonicwall'
                $device = $report.devices[0]
                $device.externalId | Should -Be 'sonicwall:fw-synth-branch'
                $device.model | Should -Be 'TZ 370'
                $device.serial | Should -Be 'SYNTH0000001'
                $device.osVersion | Should -Be '7.0.1-5145'
                $device.ipAddress | Should -Be '192.0.2.1'
            }

            It 'fails WAN management for HTTPS on an untrusted-zone interface' {
                $report = & $script:collector -Uri 'https://192.0.2.1' -Credential $credential
                $fact = Get-TestFact -Report $report -CheckId 'NET-WANMGMT-001'
                $fact.status | Should -Be 'fail'
                $fact.summary | Should -Be 'Management services are enabled on WAN interface(s) X1 (HTTPS)'
                $fact.raw.wanInterfaces.name | Should -Be @('X1', 'X2') -Because 'X2 is in an untrusted zone that is not named WAN'
            }

            It 'counts the built-in admin and local users in administrator groups, with group one-time passwords' {
                $report = & $script:collector -Uri 'https://192.0.2.1' -Credential $credential
                $fact = Get-TestFact -Report $report -CheckId 'NET-MFA-001'
                $fact.status | Should -Be 'fail'
                $fact.summary | Should -Be '1 of 4 administrator account(s) sign in without a second factor'
                $fact.raw.accountsWithMfa | Should -Be 3
                $fact.raw.allAccountsRead | Should -BeTrue
            }

            It 'passes FIPS mode and fails firmware when the firewall offers a newer build' {
                $report = & $script:collector -Uri 'https://192.0.2.1' -Credential $credential
                (Get-TestFact -Report $report -CheckId 'NET-FIPS-001').status | Should -Be 'pass'
                $firmware = Get-TestFact -Report $report -CheckId 'NET-FW-PATCH-001'
                $firmware.status | Should -Be 'fail'
                $firmware.summary | Should -Be 'Running SonicOS 7.0.1-5145; 7.0.1-5161 is available'
            }

            It 'passes firmware when the firewall reports its build is current' {
                $mockResponses['/api/sonicos/reporting/firmware-update'] = [pscustomobject]@{ current_status = 'Firmware is up to date' }
                $report = & $script:collector -Uri 'https://192.0.2.1' -Credential $credential
                (Get-TestFact -Report $report -CheckId 'NET-FW-PATCH-001').status | Should -Be 'pass'
            }

            It 'reviews firmware on SonicOS 6.5, which has no update check' {
                $mockFailures['GET /api/sonicos/reporting/firmware-update'] = New-TestHttpFailure -StatusCode NotFound
                $report = & $script:collector -Uri 'https://192.0.2.1' -Credential $credential
                (Get-TestFact -Report $report -CheckId 'NET-FW-PATCH-001').status | Should -Be 'review'
                ($report.warnings -join "`n") | Should -Match 'did not report whether newer firmware is available'
            }

            It 'reads FIPS mode given as an object' {
                $mockResponses['/api/sonicos/fips'] = [pscustomobject]@{ fips = [pscustomobject]@{ enable = $false } }
                $report = & $script:collector -Uri 'https://192.0.2.1' -Credential $credential
                (Get-TestFact -Report $report -CheckId 'NET-FIPS-001').status | Should -Be 'fail'
            }

            It 'falls back to the zone name WAN when zones cannot be read' {
                $mockFailures['GET /api/sonicos/zones'] = New-TestHttpFailure -StatusCode Forbidden
                $report = & $script:collector -Uri 'https://192.0.2.1' -Credential $credential
                (Get-TestFact -Report $report -CheckId 'NET-WANMGMT-001').raw.wanInterfaces.name | Should -Be @('X1')
                ($report.warnings -join "`n") | Should -Match 'Zones could not be read'
            }

            It 'reviews administrator MFA when local users cannot be read and the built-in admin has a second factor' {
                $mockFailures['GET /api/sonicos/user/local/users'] = New-TestHttpFailure -StatusCode Forbidden
                $report = & $script:collector -Uri 'https://192.0.2.1' -Credential $credential
                $fact = Get-TestFact -Report $report -CheckId 'NET-MFA-001'
                $fact.status | Should -Be 'review'
                $fact.raw.allAccountsRead | Should -BeFalse
                ($report.warnings -join "`n") | Should -Match 'only the built-in admin account was checked'
            }

            It 'signs out even when the first read fails, and explains the likely cause' {
                $mockFailures['GET /api/sonicos/version'] = New-TestHttpFailure -StatusCode Forbidden
                $failure = $null
                try { $null = & $script:collector -Uri 'https://192.0.2.1' -Credential $credential }
                catch { $failure = $_.Exception.Message }
                $failure | Should -Match 'HTTP 403'
                $failure | Should -Match 'signed in but could not read management data'
                $mockCalls[-1].Method | Should -Be 'DELETE'
                $mockCalls.Count | Should -Be 3
            }

            It 'still returns the report, with a warning, when sign-out fails' {
                $mockFailures['DELETE /api/sonicos/auth'] = 'gone'
                $report = & $script:collector -Uri 'https://192.0.2.1' -Credential $credential
                $report.devices.Count | Should -Be 1
                $report.warnings | Should -Contain 'fw-synth-branch: The SonicOS API session could not be signed out; it ends on the inactivity timer.'
            }

            It 'stops, without reading anything, when sign-in fails, and does not repeat the password' {
                $mockFailures['POST /api/sonicos/auth'] = 'bad credentials SYNTHETIC-SECRET-password'
                $failure = $null
                try { $null = & $script:collector -Uri 'https://192.0.2.1' -Credential $credential }
                catch { $failure = $_.Exception.Message }
                $failure | Should -BeLike 'POST https://192.0.2.1/api/sonicos/auth failed*'
                $failure | Should -Not -Match 'SYNTHETIC-SECRET'
                $mockCalls.Count | Should -Be 1
            }

            It 'names the firewall after its model and serial number when it has no name' {
                $mockResponses['/api/sonicos/administration/global'].administration.firewall_name = ''
                $report = & $script:collector -Uri 'https://192.0.2.1' -Credential $credential
                $report.devices[0].hostname | Should -Be 'TZ370-SYNTH0000001'
            }

            It 'never writes the password, a password hash or an account name into the report or snapshot' {
                $report = & $script:collector -Uri 'https://192.0.2.1' -Credential $credential
                ($report | ConvertTo-Json -Depth 20) | Should -Not -Match 'SYNTHETIC-SECRET|synth-admin|synth-reader|synth-readonly'
                $snapshots = @(& $script:collector -Uri 'https://192.0.2.1' -Credential $credential -SnapshotOnly)
                ($snapshots | ConvertTo-Json -Depth 20) | Should -Not -Match 'SYNTHETIC-SECRET|synth-admin|synth-reader|synth-readonly'
            }
        }
    }
}
