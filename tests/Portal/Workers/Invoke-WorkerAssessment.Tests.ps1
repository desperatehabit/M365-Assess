BeforeAll {
    $script:repoRoot = (Resolve-Path -Path (Join-Path -Path $PSScriptRoot -ChildPath '../../..')).Path
    $script:workerManifest = Join-Path -Path $script:repoRoot -ChildPath 'portal/workers/M365Portal.Workers/M365Portal.Workers.psd1'
    $script:stubTenantId = '00000000-0000-0000-0000-000000000001'

    Import-Module -Name $script:workerManifest -Force

    $script:scratchRoots = @()

    function script:New-WorkerScratch {
        $root = Join-Path -Path ([System.IO.Path]::GetTempPath()) -ChildPath ("m365-worker-options-{0}" -f [guid]::NewGuid().ToString('N'))
        New-Item -Path $root -ItemType Directory -Force | Out-Null
        $script:scratchRoots += $root
        return $root
    }

    function script:New-OptionContextFile {
        param(
            [Parameter(Mandatory)]
            [string]$Directory,

            [Parameter(Mandatory)]
            [hashtable]$Options,

            [Parameter()]
            [hashtable]$SharePointAdmin
        )

        $contextFile = Join-Path -Path $Directory -ChildPath 'context.json'
        $context = [ordered]@{
            SchemaVersion = 1
            Tenant        = @{
                TenantId      = $script:stubTenantId
                DefaultDomain = 'contoso.example'
            }
            Auth          = @{
                Method         = 'Certificate'
                ClientId       = 'app-id'
                M365Environment = 'commercial'
            }
            Scope         = @{ Sections = @('Identity', 'Email') }
            Output        = @{ OutputFolder = (Join-Path -Path $Directory -ChildPath 'assessment') }
            Options       = $Options
        }
        if ($SharePointAdmin) { $context['SharePointAdmin'] = $SharePointAdmin }
        $context | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $contextFile -Encoding UTF8
        return $contextFile
    }

    function script:New-ArgumentProbe {
        param(
            [Parameter(Mandatory)]
            [string]$Directory
        )

        $probe = Join-Path -Path $Directory -ChildPath 'argument-probe.ps1'
        @'
param(
    [string]$OutputFolder = '',
    [switch]$SkipPurview,
    [switch]$QuickScan,
    [switch]$Redact,
    [switch]$EvidencePackage,
    [switch]$AutoBaseline,
    [string]$BaselineRoot = '',
    [string]$SharePointAdminClientId = '',
    [string]$SharePointAdminCertificateThumbprint = '',
    [switch]$NonInteractive,
    [Parameter(ValueFromRemainingArguments = $true)]
    $Remaining
)
$ErrorActionPreference = 'Stop'
New-Item -Path $OutputFolder -ItemType Directory -Force | Out-Null
[ordered]@{
    SkipPurview     = ($PSBoundParameters.ContainsKey('SkipPurview') -and [bool]$SkipPurview)
    QuickScan       = ($PSBoundParameters.ContainsKey('QuickScan') -and [bool]$QuickScan)
    Redact          = ($PSBoundParameters.ContainsKey('Redact') -and [bool]$Redact)
    EvidencePackage = ($PSBoundParameters.ContainsKey('EvidencePackage') -and [bool]$EvidencePackage)
    AutoBaseline    = ($PSBoundParameters.ContainsKey('AutoBaseline') -and [bool]$AutoBaseline)
    BaselineRoot    = $BaselineRoot
    SharePointAdminClientId              = $SharePointAdminClientId
    SharePointAdminCertificateThumbprint = $SharePointAdminCertificateThumbprint
    SharePointAdminBound                 = $PSBoundParameters.ContainsKey('SharePointAdminClientId')
    NonInteractive  = ($PSBoundParameters.ContainsKey('NonInteractive') -and [bool]$NonInteractive)
} | ConvertTo-Json | Set-Content -Path (Join-Path -Path $OutputFolder -ChildPath 'probe.json') -Encoding UTF8
'@ | Set-Content -Path $probe -Encoding UTF8
        return $probe
    }
}

AfterAll {
    Remove-Module -Name 'M365Portal.Workers' -ErrorAction SilentlyContinue
    foreach ($root in $script:scratchRoots) {
        Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue
    }
}

Describe 'Invoke-WorkerAssessment run options (T-0927)' {

    It 'rehydrates the Options block the portal wrote into context.json' {
        $scratch = New-WorkerScratch
        $contextFile = New-OptionContextFile -Directory $scratch -Options @{
            QuickScan   = $false
            SkipPurview = $true
            Redact      = $false
            Evidence    = $true
        }

        $ctx = Read-WorkerRunContext -ContextFile $contextFile

        $ctx.Options['SkipPurview'] | Should -BeTrue
        $ctx.Options['Evidence'] | Should -BeTrue
        $ctx.Options['Redact'] | Should -BeFalse
        $ctx.Options['QuickScan'] | Should -BeFalse
    }

    It 'maps skipPurview to -SkipPurview so the assessment never connects to Purview' {
        $scratch = New-WorkerScratch
        $contextFile = New-OptionContextFile -Directory $scratch -Options @{
            QuickScan   = $false
            SkipPurview = $true
            Redact      = $false
            Evidence    = $true
        }
        $probe = New-ArgumentProbe -Directory $scratch
        $output = Join-Path -Path $scratch -ChildPath 'tenant'
        $ctx = Read-WorkerRunContext -ContextFile $contextFile

        Invoke-WorkerAssessment -Context $ctx -OutputFolder $output -AssessmentScript $probe

        $seen = Get-Content -LiteralPath (Join-Path -Path $output -ChildPath 'probe.json') -Raw | ConvertFrom-Json -AsHashtable
        $seen['SkipPurview'] | Should -BeTrue
        $seen['EvidencePackage'] | Should -BeTrue
        $seen['Redact'] | Should -BeFalse
        $seen['QuickScan'] | Should -BeFalse
        $seen['NonInteractive'] | Should -BeTrue
    }

    It 'maps autoBaseline to -AutoBaseline with the per-tenant -BaselineRoot' {
        $scratch = New-WorkerScratch
        $baselineRoot = Join-Path -Path $scratch -ChildPath 'baselines/t-a'
        $contextFile = New-OptionContextFile -Directory $scratch -Options @{
            QuickScan    = $false
            SkipPurview  = $false
            Redact       = $false
            Evidence     = $false
            AutoBaseline = $true
            BaselineRoot = $baselineRoot
        }
        $probe = New-ArgumentProbe -Directory $scratch
        $output = Join-Path -Path $scratch -ChildPath 'tenant'
        $ctx = Read-WorkerRunContext -ContextFile $contextFile

        Invoke-WorkerAssessment -Context $ctx -OutputFolder $output -AssessmentScript $probe

        $seen = Get-Content -LiteralPath (Join-Path -Path $output -ChildPath 'probe.json') -Raw | ConvertFrom-Json -AsHashtable
        $seen['AutoBaseline'] | Should -BeTrue
        $seen['BaselineRoot'] | Should -Be $baselineRoot
        Test-Path -LiteralPath $baselineRoot -PathType Container | Should -BeTrue
    }

    It 'maps quickScan and redact onto their assessment switches' {
        $scratch = New-WorkerScratch
        $contextFile = New-OptionContextFile -Directory $scratch -Options @{
            QuickScan   = $true
            SkipPurview = $false
            Redact      = $true
            Evidence    = $false
        }
        $probe = New-ArgumentProbe -Directory $scratch
        $output = Join-Path -Path $scratch -ChildPath 'tenant'
        $ctx = Read-WorkerRunContext -ContextFile $contextFile

        Invoke-WorkerAssessment -Context $ctx -OutputFolder $output -AssessmentScript $probe

        $seen = Get-Content -LiteralPath (Join-Path -Path $output -ChildPath 'probe.json') -Raw | ConvertFrom-Json -AsHashtable
        $seen['QuickScan'] | Should -BeTrue
        $seen['Redact'] | Should -BeTrue
        $seen['SkipPurview'] | Should -BeFalse
        $seen['EvidencePackage'] | Should -BeFalse
    }

    It 'leaves every option switch off when the run chose none' {
        $scratch = New-WorkerScratch
        $contextFile = New-OptionContextFile -Directory $scratch -Options @{
            QuickScan   = $false
            SkipPurview = $false
            Redact      = $false
            Evidence    = $false
        }
        $probe = New-ArgumentProbe -Directory $scratch
        $output = Join-Path -Path $scratch -ChildPath 'tenant'
        $ctx = Read-WorkerRunContext -ContextFile $contextFile

        Invoke-WorkerAssessment -Context $ctx -OutputFolder $output -AssessmentScript $probe

        $seen = Get-Content -LiteralPath (Join-Path -Path $output -ChildPath 'probe.json') -Raw | ConvertFrom-Json -AsHashtable
        $seen['SkipPurview'] | Should -BeFalse
        $seen['QuickScan'] | Should -BeFalse
        $seen['Redact'] | Should -BeFalse
        $seen['EvidencePackage'] | Should -BeFalse
        $seen['AutoBaseline'] | Should -BeFalse
    }
}

Describe 'Invoke-WorkerAssessment SharePoint admin app (T-0988)' {

    It 'names the app that may read the SharePoint admin site, with its certificate' {
        $scratch = New-WorkerScratch
        $contextFile = New-OptionContextFile -Directory $scratch -Options @{ QuickScan = $false } -SharePointAdmin @{
            ClientId              = 'operator-app'
            CertificateThumbprint = 'OPERATORCERT'
        }
        $probe = New-ArgumentProbe -Directory $scratch
        $output = Join-Path -Path $scratch -ChildPath 'tenant'
        $ctx = Read-WorkerRunContext -ContextFile $contextFile

        Invoke-WorkerAssessment -Context $ctx -OutputFolder $output -AssessmentScript $probe

        $seen = Get-Content -LiteralPath (Join-Path -Path $output -ChildPath 'probe.json') -Raw | ConvertFrom-Json -AsHashtable
        $seen['SharePointAdminClientId'] | Should -Be 'operator-app'
        $seen['SharePointAdminCertificateThumbprint'] | Should -Be 'OPERATORCERT'
    }

    It 'does not name one when the context carries none' {
        $scratch = New-WorkerScratch
        $contextFile = New-OptionContextFile -Directory $scratch -Options @{ QuickScan = $false }
        $probe = New-ArgumentProbe -Directory $scratch
        $output = Join-Path -Path $scratch -ChildPath 'tenant'
        $ctx = Read-WorkerRunContext -ContextFile $contextFile

        Invoke-WorkerAssessment -Context $ctx -OutputFolder $output -AssessmentScript $probe

        $seen = Get-Content -LiteralPath (Join-Path -Path $output -ChildPath 'probe.json') -Raw | ConvertFrom-Json -AsHashtable
        $seen['SharePointAdminBound'] | Should -BeFalse
    }

    It 'does not name one without a certificate: the read could not sign in' {
        $scratch = New-WorkerScratch
        $contextFile = New-OptionContextFile -Directory $scratch -Options @{ QuickScan = $false } -SharePointAdmin @{
            ClientId = 'operator-app'
        }
        $probe = New-ArgumentProbe -Directory $scratch
        $output = Join-Path -Path $scratch -ChildPath 'tenant'
        $ctx = Read-WorkerRunContext -ContextFile $contextFile

        Invoke-WorkerAssessment -Context $ctx -OutputFolder $output -AssessmentScript $probe

        $seen = Get-Content -LiteralPath (Join-Path -Path $output -ChildPath 'probe.json') -Raw | ConvertFrom-Json -AsHashtable
        $seen['SharePointAdminBound'] | Should -BeFalse
    }

    It 'reads the block a verify job carries, whose keys are camelCase' {
        $scratch = New-WorkerScratch
        $probe = New-ArgumentProbe -Directory $scratch
        $output = Join-Path -Path $scratch -ChildPath 'tenant'
        $ctx = [pscustomobject]@{
            Tenant          = [pscustomobject]@{ TenantId = $script:stubTenantId; DefaultDomain = $null; InitialDomain = $null }
            Scope           = [pscustomobject]@{ Sections = @('Collaboration'); QuickScan = $false }
            Auth            = [pscustomobject]@{
                M365Environment = 'commercial'; ClientId = 'reader-app'; CertificateThumbprint = 'READERCERT'; Certificate = $null
                CertificatePath = $null; CertificatePassword = $null; ClientSecret = $null; UserPrincipalName = $null
                ManagedIdentity = $null; UseDeviceCode = $null
            }
            Options         = $null
            SharePointAdmin = @{ clientId = 'operator-app'; certificateThumbprint = 'OPERATORCERT' }
        }

        Invoke-WorkerAssessment -Context $ctx -OutputFolder $output -AssessmentScript $probe

        $seen = Get-Content -LiteralPath (Join-Path -Path $output -ChildPath 'probe.json') -Raw | ConvertFrom-Json -AsHashtable
        $seen['SharePointAdminClientId'] | Should -Be 'operator-app'
        $seen['SharePointAdminCertificateThumbprint'] | Should -Be 'OPERATORCERT'
    }
}
