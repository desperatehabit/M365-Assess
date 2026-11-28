Describe 'Format-GraphErrorMessage (T-0948)' {
    BeforeAll {
        . "$PSScriptRoot/../../src/M365-Assess/Common/Format-GraphError.ps1"

        # Builds the error record Invoke-MgGraphRequest produces: request line, status line,
        # headers, then the JSON error body, all in one multi-line message.
        function New-GraphErrorRecord {
            param([string]$Message)
            try { throw $Message } catch { return $_ }
        }

        $script:forbiddenText = @(
            'GET https://graph.microsoft.com/v1.0/security/alerts_v2?$top=10'
            'HTTP/1.1 403 Forbidden'
            'Date: Mon, 24 Nov 2026 10:00:00 GMT'
            'Content-Type: application/json'
            ''
            '{"error":{"code":"Forbidden","message":"Missing application roles. API required roles: SecurityAlert.Read.All."}}'
        ) -join "`n"
    }

    It 'names the HTTP status, the Graph message and the request in one line' {
        $record = New-GraphErrorRecord -Message $script:forbiddenText
        $text = Format-GraphErrorMessage -ErrorRecord $record

        $text | Should -Not -Match "`n"
        $text | Should -Match '^403 Forbidden: Missing application roles'
        $text | Should -Match '\[GET https://graph\.microsoft\.com/v1\.0/security/alerts_v2'
    }

    It 'names the required permission on a 403' {
        $record = New-GraphErrorRecord -Message $script:forbiddenText
        $text = Format-GraphErrorMessage -ErrorRecord $record -RequiredPermission 'SecurityAlert.Read.All'

        $text | Should -Match '\(requires the SecurityAlert\.Read\.All application permission\)'
    }

    It 'keeps the Graph error code when it differs from the reason phrase' {
        $text = @(
            'GET https://graph.microsoft.com/v1.0/identityProtection/riskDetections'
            'HTTP/1.1 400 Bad Request'
            ''
            '{"error":{"code":"InvalidRequest","message":"Invalid filter clause"}}'
        ) -join "`n"
        $result = Format-GraphErrorMessage -ErrorRecord (New-GraphErrorRecord -Message $text) -RequiredPermission 'IdentityRiskEvent.Read.All'

        $result | Should -Match '^400 Bad Request: InvalidRequest: Invalid filter clause'
        $result | Should -Not -Match 'requires the'
    }

    It 'reads the Graph body from ErrorDetails when the message has none' {
        $record = New-GraphErrorRecord -Message "GET https://graph.microsoft.com/v1.0/users`nHTTP/1.1 404 Not Found"
        $record.ErrorDetails = [System.Management.Automation.ErrorDetails]::new('{"error":{"code":"Request_ResourceNotFound","message":"Resource does not exist."}}')

        Format-GraphErrorMessage -ErrorRecord $record | Should -Match '^404 Not Found: Request_ResourceNotFound: Resource does not exist\.'
    }

    It 'joins a non-Graph multi-line error into one line' {
        $record = New-GraphErrorRecord -Message "Something failed`nwith more detail"

        Format-GraphErrorMessage -ErrorRecord $record | Should -Be 'Something failed with more detail'
    }

    AfterAll {
        Remove-Item -Path 'Function:\Format-GraphErrorMessage', 'Function:\New-GraphErrorRecord' -ErrorAction SilentlyContinue
    }
}

Describe 'Format-GraphErrorMessage - live Graph SDK error shape (T-0948)' {
    BeforeAll {
        . "$PSScriptRoot/../../src/M365-Assess/Common/Format-GraphError.ps1"

        # The shape captured from Microsoft.Graph.Authentication on the live tenant: a one-line
        # exception message, and ErrorDetails holding the request line, status line, headers
        # (one of them carrying JSON), a blank line, then the JSON error body.
        function New-LiveGraphErrorRecord {
            param([string]$Uri, [string]$Code, [string]$Message)
            $details = @(
                "GET https://graph.microsoft.com$Uri"
                'HTTP/2.0 403 Forbidden'
                'Vary: Accept-Encoding'
                'request-id: 00000000-0000-0000-0000-000000000001'
                'x-ms-ags-diagnostic: {"ServerInfo":{"DataCenter":"East US 2","Slice":"E","Ring":"5"}}'
                'Date: Sat, 28 Nov 2026 19:52:53 GMT'
                ''
                ('{"error":{"code":"' + $Code + '","message":"' + $Message + '","innerError":{"date":"2026-11-28T19:52:53"}}}')
            ) -join "`r`n"
            $exception = [System.Exception]::new('Response status code does not indicate success: Forbidden (Forbidden).')
            $record = [System.Management.Automation.ErrorRecord]::new($exception, 'HttpResponseException', 'InvalidOperation', $null)
            $record.ErrorDetails = [System.Management.Automation.ErrorDetails]::new($details)
            return $record
        }
    }

    It 'reports Graph''s reason and the request, not the generic exception text' {
        $record = New-LiveGraphErrorRecord -Uri '/v1.0/security/alerts_v2?$top=10' -Code 'Unauthorized' -Message 'Unauthorized request - Account is not provisioned.'
        $text = Format-GraphErrorMessage -ErrorRecord $record -RequiredPermission 'SecurityAlert.Read.All'

        $text | Should -Be '403 Forbidden: Unauthorized request - Account is not provisioned. [GET https://graph.microsoft.com/v1.0/security/alerts_v2?$top=10]'
    }

    It 'does not blame a permission when Graph gives another reason for the 403' {
        $record = New-LiveGraphErrorRecord -Uri '/v1.0/security/incidents' -Code 'Unauthorized' -Message 'Unauthorized request - Account is not provisioned.'
        $text = Format-GraphErrorMessage -ErrorRecord $record -RequiredPermission 'SecurityAlert.Read.All'

        $text | Should -Match '^403 Forbidden: Unauthorized request - Account is not provisioned\.'
        $text | Should -Not -Match 'requires the'
    }

    It 'names the permission when Graph says roles are missing' {
        $record = New-LiveGraphErrorRecord -Uri '/v1.0/security/alerts_v2' -Code 'Forbidden' -Message 'Missing application roles. API required roles: SecurityAlert.Read.All.'
        $text = Format-GraphErrorMessage -ErrorRecord $record -RequiredPermission 'SecurityAlert.Read.All'

        $text | Should -Match '^403 Forbidden: Missing application roles'
        $text | Should -Match '\(requires the SecurityAlert\.Read\.All application permission\)'
    }

    It 'is not confused by JSON in a response header' {
        $record = New-LiveGraphErrorRecord -Uri '/v1.0/users' -Code 'Request_ResourceNotFound' -Message 'Resource does not exist.'
        Format-GraphErrorMessage -ErrorRecord $record | Should -Match ': Request_ResourceNotFound: Resource does not exist\.'
    }

    AfterAll {
        Remove-Item -Path 'Function:\Format-GraphErrorMessage', 'Function:\New-LiveGraphErrorRecord' -ErrorAction SilentlyContinue
    }
}
