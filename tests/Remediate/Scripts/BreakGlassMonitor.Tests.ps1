$env:M365ASSESS_REMEDIATION_VERIFY_WAITS = '0,0'

Describe 'ENTRA-BREAKGLASS-002.ps1 (CIS 2.2.1 Defender XDR custom detection)' {
    BeforeAll {
        $script:scriptPath = (Resolve-Path (Join-Path $PSScriptRoot '../../../src/M365-Assess/Remediate/Scripts/Entra/ENTRA-BREAKGLASS-002.ps1')).Path
        $FakeRules = [System.Collections.Generic.List[hashtable]]::new()

        function Get-MgContext { [PSCustomObject]@{ Scopes = @('CustomDetection.ReadWrite.All', 'CustomDetection.Read.All') } }

        function Invoke-MgGraphRequest {
            [CmdletBinding()]
            param($Method, $Uri, $Body, $ContentType, $OutputType)
            if ($Uri -eq '/beta/security/rules/detectionRules' -and $Method -eq 'GET') {
                $list = @($FakeRules | ForEach-Object { $_ | ConvertTo-Json -Depth 20 | ConvertFrom-Json -AsHashtable })
                return @{ value = $list }
            }
            if ($Uri -eq '/beta/security/rules/detectionRules' -and $Method -eq 'POST') {
                $rule = $Body | ConvertFrom-Json -AsHashtable
                $rule['id'] = [guid]::NewGuid().ToString()
                $FakeRules.Add($rule)
                return $rule
            }
            if ($Uri -like '/beta/security/rules/detectionRules/*' -and $Method -eq 'PATCH') {
                $id = ($Uri -split '/')[-1]
                $existing = $FakeRules | Where-Object { $_['id'] -eq $id } | Select-Object -First 1
                $patch = $Body | ConvertFrom-Json -AsHashtable
                foreach ($k in $patch.Keys) { $existing[$k] = $patch[$k] }
                return $existing
            }
            return @{ value = @() }
        }
    }

    BeforeEach {
        $FakeRules.Clear()
    }

    It 'reports WhatIf and makes no writes when no detection rule exists' {
        $result = & $script:scriptPath -BreakGlassUpn @('bg01@contoso.onmicrosoft.com') -WhatIf
        $result.Status | Should -Be 'WhatIf'
        $FakeRules | Should -HaveCount 0
    }

    It 'creates an enabled Defender XDR custom detection rule and is then AlreadyCompliant' {
        $upns = @('bg01@contoso.onmicrosoft.com', 'bg02@contoso.onmicrosoft.com')
        $applied = & $script:scriptPath -BreakGlassUpn $upns -Confirm:$false
        $applied.Status | Should -Be 'Applied' -Because $applied.Message
        $FakeRules | Should -HaveCount 1
        $FakeRules[0]['isEnabled'] | Should -BeTrue
        $FakeRules[0]['queryCondition']['queryText'] | Should -Match 'EntraIdSignInEvents'
        $FakeRules[0]['queryCondition']['queryText'] | Should -Match 'bg01@contoso\.onmicrosoft\.com'
        $FakeRules[0]['queryCondition']['queryText'] | Should -Match 'bg02@contoso\.onmicrosoft\.com'

        $recheck = & $script:scriptPath -BreakGlassUpn $upns -WhatIf
        $recheck.Status | Should -Be 'AlreadyCompliant'
    }

    It 'patches the existing rule in place when a new break-glass UPN is added' {
        $null = & $script:scriptPath -BreakGlassUpn @('bg01@contoso.onmicrosoft.com') -Confirm:$false
        $updated = & $script:scriptPath -BreakGlassUpn @('bg01@contoso.onmicrosoft.com', 'bg02@contoso.onmicrosoft.com') -Confirm:$false
        $updated.Status | Should -Be 'Applied' -Because $updated.Message
        $FakeRules | Should -HaveCount 1
        $FakeRules[0]['queryCondition']['queryText'] | Should -Match 'bg02@contoso\.onmicrosoft\.com'
    }
}
