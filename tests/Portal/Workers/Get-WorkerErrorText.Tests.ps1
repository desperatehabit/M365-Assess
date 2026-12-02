BeforeAll {
    $script:repoRoot = (Resolve-Path -Path (Join-Path -Path $PSScriptRoot -ChildPath '../../..')).Path
    . (Join-Path -Path $script:repoRoot -ChildPath 'portal/workers/M365Portal.Workers/Get-WorkerErrorText.ps1')

    function script:New-TestErrorRecord {
        param([string]$Message, [string]$Detail)
        $record = [System.Management.Automation.ErrorRecord]::new(
            [System.Exception]::new($Message),
            'TestError',
            [System.Management.Automation.ErrorCategory]::InvalidOperation,
            $null
        )
        if ($Detail) {
            $record.ErrorDetails = [System.Management.Automation.ErrorDetails]::new($Detail)
        }
        return $record
    }
}

Describe 'Get-WorkerErrorText' {
    It 'adds the Graph error code and message from the response body' {
        $body = '{"error":{"code":"Request_BadRequest","message":"Cannot Create a mail-enabled security groups and or distribution list.","innerError":{"date":"2026-01-01T00:00:00"}}}'
        $record = New-TestErrorRecord -Message 'Response status code does not indicate success: BadRequest (Bad Request).' -Detail $body
        $text = Get-WorkerErrorText -ErrorRecord $record
        $text | Should -Be 'Response status code does not indicate success: BadRequest (Bad Request). Request_BadRequest: Cannot Create a mail-enabled security groups and or distribution list.'
    }

    It 'reads the body out of the full response Invoke-MgGraphRequest puts in ErrorDetails' {
        $response = @(
            'POST https://graph.microsoft.com/v1.0/groups'
            'HTTP/2.0 400 Bad Request'
            'request-id: 00000000-0000-0000-0000-000000000000'
            'x-ms-ags-diagnostic: {"ServerInfo":{"DataCenter":"East US"}}'
            'Content-Type: application/json'
            ''
            '{"error":{"code":"Request_BadRequest","message":"Invalid value specified for property ''description'' of resource ''Group''.","details":[{"code":"InvalidLength","message":"The description should be between 1 and 1024 characters.","target":"description"}],"innerError":{"date":"2026-01-01T00:00:00"}}}'
        ) -join "`n"
        $record = New-TestErrorRecord -Message 'Response status code does not indicate success: BadRequest (Bad Request).' -Detail $response
        $text = Get-WorkerErrorText -ErrorRecord $record
        $text | Should -Be "Response status code does not indicate success: BadRequest (Bad Request). Request_BadRequest: Invalid value specified for property 'description' of resource 'Group'. The description should be between 1 and 1024 characters."
    }

    It 'caps a long detail that is not a Graph error body' {
        $record = New-TestErrorRecord -Message 'The operation failed.' -Detail ('x' * 5000)
        (Get-WorkerErrorText -ErrorRecord $record).Length | Should -Be ('The operation failed. '.Length + 600)
    }

    It 'returns the exception message alone when there is no detail' {
        $record = New-TestErrorRecord -Message 'ValidationFailed: displayName is required for create'
        Get-WorkerErrorText -ErrorRecord $record | Should -Be 'ValidationFailed: displayName is required for create'
    }

    It 'flattens a detail that is not a Graph error body to one line' {
        $record = New-TestErrorRecord -Message 'The operation failed.' -Detail "line one`r`n   line two"
        Get-WorkerErrorText -ErrorRecord $record | Should -Be 'The operation failed. line one line two'
    }

    It 'keeps a JSON detail that has no error.message' {
        $record = New-TestErrorRecord -Message 'The operation failed.' -Detail '{"status":"throttled"}'
        Get-WorkerErrorText -ErrorRecord $record | Should -Be 'The operation failed. {"status":"throttled"}'
    }

    It 'does not repeat a detail the message already carries' {
        $record = New-TestErrorRecord -Message 'Access denied.' -Detail 'Access denied.'
        Get-WorkerErrorText -ErrorRecord $record | Should -Be 'Access denied.'
    }
}
