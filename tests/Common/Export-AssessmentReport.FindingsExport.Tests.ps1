Describe 'Export-AssessmentReport.ps1 - findings export without the Tenant section (T-0989)' {
    BeforeAll {
        $script:reportScript = (Resolve-Path -Path "$PSScriptRoot/../../src/M365-Assess/Common/Export-AssessmentReport.ps1").Path
        $script:folders = @()

        # A run of one section that is not Tenant: a summary and one collector CSV, and
        # no 01-Tenant-Info.csv for the report to read the tenant from.
        function script:New-SectionOnlyFolder {
            $folder = Join-Path -Path ([System.IO.Path]::GetTempPath()) -ChildPath ("m365-report-{0}" -f [guid]::NewGuid().ToString('N'))
            New-Item -Path $folder -ItemType Directory -Force | Out-Null
            $script:folders += $folder
            $summary = [pscustomobject]@{
                Section = 'Collaboration'; Collector = 'SharePoint Security Config'; FileName = '20b-SharePoint-Security-Config.csv'
                Status = 'Complete'; Items = 1; Duration = '00:01'; Error = ''
            }
            @($summary) | Export-Csv -Path (Join-Path -Path $folder -ChildPath '_Assessment-Summary.csv') -Encoding UTF8
            $finding = [pscustomobject]@{
                Category = 'Sharing'; Setting = 'SharePoint External Sharing Level'; CurrentValue = 'Anyone'
                RecommendedValue = 'Existing guests'; Status = 'Fail'; CheckId = 'SPO-SHARING-001.1'; Remediation = 'Restrict it.'
            }
            @($finding) | Export-Csv -Path (Join-Path -Path $folder -ChildPath '20b-SharePoint-Security-Config.csv') -Encoding UTF8
            return $folder
        }

        function script:Read-FindingsExport {
            param([string]$Folder)
            $file = Get-ChildItem -Path $Folder -Filter '_Assessment*.json' |
                Where-Object { $_.Name -notmatch 'Provenance' } |
                Select-Object -First 1
            if (-not $file) { return $null }
            Get-Content -LiteralPath $file.FullName -Raw | ConvertFrom-Json
        }
    }

    AfterAll {
        foreach ($folder in $script:folders) {
            Remove-Item -LiteralPath $folder -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    It 'writes the export with the tenant the caller names' {
        $folder = New-SectionOnlyFolder
        $output = & $script:reportScript -AssessmentFolder $folder -TenantId 'contoso.example' 3>&1

        @($output | Where-Object { "$_" -match 'Bridge JSON export failed' }).Count | Should -Be 0
        $export = Read-FindingsExport -Folder $folder
        $export | Should -Not -BeNullOrEmpty
        $export.tenantId | Should -Be 'contoso.example'
        @($export.findings).Count | Should -Be 1
    }

    It 'still writes the export when the caller names no tenant' {
        $folder = New-SectionOnlyFolder
        $output = & $script:reportScript -AssessmentFolder $folder 3>&1

        @($output | Where-Object { "$_" -match 'Bridge JSON export failed' }).Count | Should -Be 0
        $export = Read-FindingsExport -Folder $folder
        $export | Should -Not -BeNullOrEmpty
        $export.tenantId | Should -Not -BeNullOrEmpty
        @($export.findings).Count | Should -Be 1
    }
}
