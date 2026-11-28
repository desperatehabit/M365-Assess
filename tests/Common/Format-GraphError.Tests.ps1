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
