#Requires -Modules Pester
<#
.SYNOPSIS
    Tests for Network/Send-NetworkPostureReport.ps1 (EPIC-047).
.DESCRIPTION
    Invoke-RestMethod is mocked, so every request the script would send to the portal is
    seen and checked. Nothing here reaches a real portal.

    Variables the mock reads are named $mock* and are plain (not $script:) variables:
    the mock body runs beneath the script under test, where $script: is that script's
    own scope and a short name could collide with one of its variables.
#>

Describe 'Send-NetworkPostureReport' {
    BeforeAll {
        $networkRoot = Join-Path -Path $PSScriptRoot -ChildPath '../../src/M365-Assess/Network'
        $script:sender = Join-Path -Path $networkRoot -ChildPath 'Send-NetworkPostureReport.ps1'
        $script:uniFiCollector = Join-Path -Path $networkRoot -ChildPath 'Get-UniFiPosture.ps1'
        $script:hyperVCollector = Join-Path -Path $networkRoot -ChildPath 'Get-HyperVPosture.ps1'
        $script:uniFiFixture = Join-Path -Path $PSScriptRoot -ChildPath '../Fixtures/Network/unifi-sites-synthetic.json'
        $script:hyperVFixture = Join-Path -Path $PSScriptRoot -ChildPath '../Fixtures/Network/hyperv-snapshot-healthy.json'

        function Get-TestReport {
            # A fresh UniFi report: 4 devices, 8 facts (2 access points carry 3 facts each).
            & $script:uniFiCollector -InputPath $script:uniFiFixture
        }
        function ConvertTo-TestSecureString {
            param([Parameter(Mandatory)][string]$Text)
            ConvertTo-SecureString -String $Text -AsPlainText -Force
        }
        function ConvertFrom-TestSecureString {
            param([Parameter(Mandatory)][securestring]$SecureString)
            [pscredential]::new('unused', $SecureString).GetNetworkCredential().Password
        }
        function New-TestPortalFailure {
            # An error shaped like the one Invoke-RestMethod raises for a portal 4xx:
            # an HTTP status on the exception and the portal's JSON error body in ErrorDetails.
            param([Parameter(Mandatory)][System.Net.HttpStatusCode]$StatusCode, [string]$Code, [string]$Message = 'refused')
            $response = [System.Net.Http.HttpResponseMessage]::new($StatusCode)
            $exception = [Microsoft.PowerShell.Commands.HttpResponseException]::new('synthetic failure', $response)
            $record = [System.Management.Automation.ErrorRecord]::new($exception, 'WebCmdletWebResponseException', 'InvalidOperation', $null)
            if ($Code) {
                $body = @{ code = $Code; message = $Message; correlationId = '00000000-0000-0000-0000-000000000000' } | ConvertTo-Json -Compress
                $record.ErrorDetails = [System.Management.Automation.ErrorDetails]::new($body)
            }
            $record
        }
    }

    BeforeEach {
        $mockCalls = [System.Collections.Generic.List[object]]::new()
        $mockFailures = @{}
        $mockDeviceIds = @{}
        $mockOmitId = $false

        Mock Invoke-RestMethod {
            $requestPath = ([uri]$Uri).AbsolutePath
            $parsedBody = $Body | ConvertFrom-Json -AsHashtable
            $mockCalls.Add([pscustomobject]@{
                    Method         = "$Method".ToUpperInvariant()
                    Uri            = "$Uri"
                    Path           = $requestPath
                    Headers        = $Headers
                    Body           = $parsedBody
                    RawBody        = $Body
                    ContentType    = $ContentType
                    Authentication = "$Authentication"
                    Token          = $Token
                    AllowPlain     = [bool]$AllowUnencryptedAuthentication
                })
            $failureKey = $requestPath
            if ($requestPath -notmatch '/facts$') { $failureKey = $parsedBody.externalId }
            elseif ($mockFailures.ContainsKey("$requestPath $($parsedBody.checkId)")) { $failureKey = "$requestPath $($parsedBody.checkId)" }
            if ($mockFailures.ContainsKey($failureKey)) { throw $mockFailures[$failureKey] }

            if ($requestPath -match '/facts$') { return [pscustomobject]@{ id = 'fact-0001'; checkId = $parsedBody.checkId } }
            if ($mockOmitId) { return [pscustomobject]@{ hostname = $parsedBody.hostname } }
            $deviceId = '11111111-1111-1111-1111-{0:d12}' -f ($mockDeviceIds.Count + 1)
            $mockDeviceIds[$parsedBody.externalId] = $deviceId
            [pscustomobject]@{ id = $deviceId; hostname = $parsedBody.hostname; source = $parsedBody.source }
        }

        $token = ConvertTo-TestSecureString -Text 'SYNTHETIC-SECRET-access-token'
        $common = @{
            PortalUrl   = 'https://portal.example.com'
            TenantId    = 'tenant-01'
            AccessToken = $token
        }
    }

    Context 'sending a report' {
        It 'posts each device, then that device''s facts to the id the portal returned' {
            $result = & $script:sender @common -InputObject (Get-TestReport)
            $mockCalls.Count | Should -Be 12
            $mockCalls.Method | Sort-Object -Unique | Should -Be 'POST'

            $mockCalls[0].Uri | Should -Be 'https://portal.example.com/v1/tenants/tenant-01/fleet-devices'
            $mockCalls[0].Body.externalId | Should -Be 'unifi:00:00:5e:00:53:10'
            $firstDeviceId = $mockDeviceIds['unifi:00:00:5e:00:53:10']
            foreach ($call in $mockCalls[1..3]) {
                $call.Uri | Should -Be "https://portal.example.com/v1/tenants/tenant-01/fleet-devices/$firstDeviceId/facts"
            }
            $mockCalls[1..3].Body.checkId | Sort-Object | Should -Be @('NET-FW-PATCH-001', 'WIFI-CORP-001', 'WIFI-GUEST-001')
            $mockCalls[4].Path | Should -Be '/v1/tenants/tenant-01/fleet-devices'

            $result.sent | Should -BeTrue
            $result.devicesSent | Should -Be 4
            $result.factsSent | Should -Be 8
            $result.failures.Count | Should -Be 0
            $result.devices[0].deviceId | Should -Be $firstDeviceId
            $result.devices[0].factsSent | Should -Be 3
            $result.collectorKinds | Should -Be @('unifi')
        }

        It 'sends the device in the portal fleet-device body shape, without empty fields' {
            $null = & $script:sender @common -InputObject (Get-TestReport)
            $device = $mockCalls[0].Body
            $device.source | Should -Be 'network-collector'
            $device.kind | Should -Be 'wireless'
            $device.platform | Should -Be 'unifi'
            $device.hostname | Should -Be 'AP-Lobby'
            $device.macAddress | Should -Be '00:00:5e:00:53:10'
            $device.osVersion | Should -Be '6.6.77.15402'
            # The mock parses the body, which turns timestamp text into a date; check the text sent.
            $mockCalls[0].RawBody | Should -Match '"lastSeenAt":"2026-12-01T12:00:00\.000Z"'
            $mockCalls[0].ContentType | Should -Match '^application/json'
            foreach ($key in $device.Keys) { $device[$key] | Should -Not -BeNullOrEmpty -Because "$key must be left out when it has no value" }
        }

        It 'sends the fact in the portal device-fact body shape' {
            $null = & $script:sender @common -InputObject (Get-TestReport)
            $fact = $mockCalls[1].Body
            $fact.Keys | Should -Not -Contain 'deviceExternalId'
            $fact.factKind | Should -Be 'firmware'
            $fact.checkId | Should -Be 'NET-FW-PATCH-001'
            $fact.status | Should -Be 'pass'
            $fact.source | Should -Be 'network-collector'
            $mockCalls[1].RawBody | Should -Match '"observedAt":"2026-12-01T12:00:00\.000Z"'
            $fact.summary | Should -Not -BeNullOrEmpty
            $fact.raw.model | Should -Be 'U6LR'
        }

        It 'does not send findings, which the portal derives from facts' {
            $null = & $script:sender @common -InputObject (Get-TestReport)
            @($mockCalls | Where-Object { $_.Path -notmatch '/fleet-devices(/[^/]+/facts)?$' }).Count | Should -Be 0
            @($mockCalls | Where-Object { $_.Body.ContainsKey('severity') -or $_.Body.ContainsKey('evidence') }).Count | Should -Be 0
        }

        It 'reads saved report files and sends a device that is in two reports once' {
            $uniFiPath = Join-Path -Path $TestDrive -ChildPath 'unifi.json'
            $hyperVPath = Join-Path -Path $TestDrive -ChildPath 'hyperv.json'
            $null = & $script:uniFiCollector -InputPath $script:uniFiFixture -OutputPath $uniFiPath
            $null = & $script:hyperVCollector -InputPath $script:hyperVFixture -OutputPath $hyperVPath
            $result = & $script:sender @common -InputPath $uniFiPath, $hyperVPath, $hyperVPath
            $result.collectorKinds | Should -Be @('unifi', 'hyper-v')
            $result.devicesSent | Should -Be 5
            @($mockCalls | Where-Object { $_.Body.externalId -eq 'hyper-v:hv-synth-01' }).Count | Should -Be 1
        }

        It 'sends nothing with -WhatIf and reports what it would have sent' {
            $result = & $script:sender @common -InputObject (Get-TestReport) -WhatIf
            $mockCalls.Count | Should -Be 0
            $result.sent | Should -BeFalse
            $result.devicesInInput | Should -Be 4
            $result.factsInInput | Should -Be 8
            $result.devicesSent | Should -Be 0
        }
    }

    Context 'authentication and addressing' {
        It 'sends the access token as a bearer token and never in the address or body' {
            $null = & $script:sender @common -InputObject (Get-TestReport)
            foreach ($call in $mockCalls) {
                $call.Authentication | Should -Be 'Bearer'
                ConvertFrom-TestSecureString -SecureString $call.Token | Should -Be 'SYNTHETIC-SECRET-access-token'
                $call.Uri | Should -Not -Match 'SYNTHETIC-SECRET'
                $call.RawBody | Should -Not -Match 'SYNTHETIC-SECRET'
                $call.Headers.ContainsKey('X-Client-Secret') | Should -BeFalse
                $call.AllowPlain | Should -BeFalse
            }
        }

        It 'sends an API client secret in the X-Client-Secret header when one is given' {
            $secret = ConvertTo-TestSecureString -Text 'SYNTHETIC-SECRET-client-secret'
            $null = & $script:sender @common -ClientSecret $secret -InputObject (Get-TestReport)
            $mockCalls.Count | Should -Be 12
            foreach ($call in $mockCalls) { $call.Headers['X-Client-Secret'] | Should -Be 'SYNTHETIC-SECRET-client-secret' }
        }

        It 'ignores any path on the portal address and keeps its port' {
            $null = & $script:sender -PortalUrl 'https://portal.example.com:8443/devices/all' -TenantId 'tenant-01' -AccessToken $token -InputObject (Get-TestReport)
            $mockCalls[0].Uri | Should -Be 'https://portal.example.com:8443/v1/tenants/tenant-01/fleet-devices'
        }

        It 'refuses plain http to anything but this computer' {
            { & $script:sender -PortalUrl 'http://portal.example.com' -TenantId 'tenant-01' -AccessToken $token -InputObject (Get-TestReport) } |
                Should -Throw '*Only https addresses are supported*'
            $mockCalls.Count | Should -Be 0
        }

        It 'accepts plain http for a portal on <Address>' -ForEach @(
            @{ Address = 'http://localhost:8787' }
            @{ Address = 'http://127.0.0.1:8787' }
            @{ Address = 'http://[::1]:8787' }
        ) {
            $result = & $script:sender -PortalUrl $Address -TenantId 'tenant-01' -AccessToken $token -InputObject (Get-TestReport)
            $result.devicesSent | Should -Be 4
            $mockCalls[0].Uri | Should -Be "$Address/v1/tenants/tenant-01/fleet-devices"
            $mockCalls.AllowPlain | Sort-Object -Unique | Should -Be $true
        }

        It 'refuses credentials in the portal address' {
            { & $script:sender -PortalUrl 'https://user:pass@portal.example.com' -TenantId 'tenant-01' -AccessToken $token -InputObject (Get-TestReport) } |
                Should -Throw '*Do not put credentials in the*address*'
            $mockCalls.Count | Should -Be 0
        }

        It 'refuses a tenant id that could change the request path: <Id>' -ForEach @(
            @{ Id = 'tenant/../../admin' }
            @{ Id = 'tenant?x=1' }
            @{ Id = '' }
            @{ Id = '../tenant' }
        ) {
            { & $script:sender -PortalUrl 'https://portal.example.com' -TenantId $Id -AccessToken $token -InputObject (Get-TestReport) } | Should -Throw
            $mockCalls.Count | Should -Be 0
        }
    }

    Context 'when the portal refuses a request' {
        It 'reports a refused device, skips its facts, and still sends the rest' {
            $mockFailures['unifi:00:00:5e:00:53:10'] = New-TestPortalFailure -StatusCode Forbidden -Code 'auth.forbidden' -Message 'token SYNTHETIC-SECRET-access-token lacks Endpoint.Fleet.ReadWrite'
            $result = & $script:sender @common -InputObject (Get-TestReport) 3> $null
            $result.devicesSent | Should -Be 3
            $result.factsSent | Should -Be 5
            $result.failures.Count | Should -Be 1
            $failure = $result.failures[0]
            $failure.externalId | Should -Be 'unifi:00:00:5e:00:53:10'
            $failure.reason | Should -Match 'its 3 fact\(s\) were not sent'
            $failure.reason | Should -Match 'POST https://portal\.example\.com/v1/tenants/tenant-01/fleet-devices failed with HTTP 403'
            $failure.reason | Should -Match 'Portal error code: auth\.forbidden\.'
            $failure.reason | Should -Not -Match 'SYNTHETIC-SECRET|lacks' -Because 'the portal message text is never repeated'
        }

        It 'reports a refused fact and still sends the others' {
            $null = & $script:sender @common -InputObject (Get-TestReport)
            $deviceId = $mockDeviceIds['unifi:00:00:5e:00:53:10']
            $mockCalls.Clear()
            $mockDeviceIds.Clear()
            $mockFailures["/v1/tenants/tenant-01/fleet-devices/$deviceId/facts WIFI-CORP-001"] = New-TestPortalFailure -StatusCode BadRequest -Code 'request.validation_failed'
            $result = & $script:sender @common -InputObject (Get-TestReport) 3> $null
            $result.devicesSent | Should -Be 4
            $result.factsSent | Should -Be 7
            $result.failures.Count | Should -Be 1
            $result.failures[0].checkId | Should -Be 'WIFI-CORP-001'
            $result.failures[0].reason | Should -Match 'HTTP 400.*request\.validation_failed'
            $result.devices[0].factsSent | Should -Be 2
        }

        It 'reports a failure that has no HTTP status by its type only' {
            $mockFailures['unifi:00:00:5e:00:53:13'] = 'connection reset while sending SYNTHETIC-SECRET-access-token'
            $result = & $script:sender @common -InputObject (Get-TestReport) 3> $null
            $result.failures.Count | Should -Be 1
            $result.failures[0].reason | Should -Not -Match 'SYNTHETIC-SECRET|connection reset'
        }

        It 'treats a response with no device id as a failure' {
            $mockOmitId = $true
            $result = & $script:sender @common -InputObject (Get-TestReport) 3> $null
            $result.devicesSent | Should -Be 0
            $result.failures.Count | Should -Be 4
            $result.failures[0].reason | Should -Match 'did not return a usable device id'
            $mockCalls.Count | Should -Be 4
        }

        It 'writes one warning per failure and never the token' {
            $mockFailures['unifi:00:00:5e:00:53:10'] = New-TestPortalFailure -StatusCode Forbidden -Code 'auth.forbidden'
            $result = & $script:sender @common -InputObject (Get-TestReport) -WarningVariable warnings 3> $null
            $warnings.Count | Should -Be 1
            "$($warnings[0])" | Should -BeLike 'unifi:00:00:5e:00:53:10: The device was not accepted*'
            ($result | ConvertTo-Json -Depth 10) | Should -Not -Match 'SYNTHETIC-SECRET'
            "$warnings" | Should -Not -Match 'SYNTHETIC-SECRET'
        }
    }

    Context 'checking rows before they are sent' {
        BeforeEach {
            $report = Get-TestReport | ConvertTo-Json -Depth 20 | ConvertFrom-Json -AsHashtable
        }

        It 'does not send a device the portal would reject, or its facts' {
            $report.devices[0].kind = 'toaster'
            $result = & $script:sender @common -InputObject $report 3> $null
            $result.devicesSent | Should -Be 3
            $mockCalls.Body.externalId | Should -Not -Contain 'unifi:00:00:5e:00:53:10'
            @($result.failures | Where-Object { $_.externalId -eq 'unifi:00:00:5e:00:53:10' }).Count | Should -Be 4
            $result.failures[0].reason | Should -BeLike 'The device row is not valid and was not sent.*'
        }

        It 'does not send a fact for a check outside the network posture catalog' {
            $report.facts[0].checkId = 'ENTRA-MFA-001'
            $result = & $script:sender @common -InputObject $report 3> $null
            $result.factsSent | Should -Be 7
            $result.failures.Count | Should -Be 1
            $result.failures[0].reason | Should -Match 'not in the network posture check catalog'
            @($mockCalls | Where-Object { $_.Body.checkId -eq 'ENTRA-MFA-001' }).Count | Should -Be 0
        }

        It 'does not send a fact with a status or fact kind the portal does not accept' {
            $report.facts[0].status = 'excellent'
            $report.facts[1].factKind = 'vibes'
            $result = & $script:sender @common -InputObject $report 3> $null
            $result.factsSent | Should -Be 6
            $result.failures.Count | Should -Be 2
        }

        It 'does not send a fact that names a device missing from the report' {
            $report.facts[0].deviceExternalId = 'unifi:ff:ff:ff:ff:ff:ff'
            $result = & $script:sender @common -InputObject $report 3> $null
            $result.failures.Count | Should -Be 1
            $result.failures[0].reason | Should -Match 'names a device that is not in the report'
        }

        It 'filters secret-named fields out of fact detail again before sending' {
            $report.facts[0].raw.x_passphrase = 'SYNTHETIC-SECRET-added-by-hand'
            $report.facts[0].raw.nested = @{ password = 'SYNTHETIC-SECRET-nested'; kept = 'visible' }
            $null = & $script:sender @common -InputObject $report
            ($mockCalls.RawBody -join "`n") | Should -Not -Match 'SYNTHETIC-SECRET'
            $mockCalls[1].Body.raw.nested.kept | Should -Be 'visible'
        }

        It 'cuts text to the portal field limits' {
            $report.facts[0].summary = 'x' * 5000
            $report.devices[0].model = 'm' * 900
            $null = & $script:sender @common -InputObject $report
            $mockCalls[0].Body.model.Length | Should -BeLessOrEqual 200
            $mockCalls[1].Body.summary.Length | Should -BeLessOrEqual 1000
        }

        It 'rejects a report with another major schema version' {
            $report.schemaVersion = '2.0.0'
            { & $script:sender @common -InputObject $report } | Should -Throw "*schemaVersion '2.0.0'*"
            $mockCalls.Count | Should -Be 0
        }

        It 'rejects a collector snapshot, which is not a report' {
            $snapshot = Get-Content -Path $script:hyperVFixture -Raw | ConvertFrom-Json -AsHashtable
            { & $script:sender @common -InputObject $snapshot } | Should -Throw
            $mockCalls.Count | Should -Be 0
        }

        It 'rejects a missing file' {
            { & $script:sender @common -InputPath (Join-Path -Path $TestDrive -ChildPath 'absent.json') } | Should -Throw '*File not found*'
        }
    }
}
