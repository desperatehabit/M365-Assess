# Connect-WorkerTenant.ps1 - feature worker tenant sign-in (T-0826).
#
# Feature workers run in their own pwsh child and call Microsoft Graph (and, for a few,
# Exchange Online) against one tenant. The BFF puts a `credential` block in the job file:
# the credential reference and the non-secret credential row, never material. This
# resolves it inside the child with Resolve-TenantCredential (T-0011), connects each
# requested service through the module's Common/Connect-Service.ps1, and returns a session
# that Disconnect-WorkerTenant closes. Errors are coded (worker.credential_*,
# worker.connect_failed) and scrubbed of secret material.

$script:ConnectWorkerDirectory = $PSScriptRoot
. (Join-Path -Path $script:ConnectWorkerDirectory -ChildPath 'Resolve-TenantCredential.ps1')
. (Join-Path -Path $script:ConnectWorkerDirectory -ChildPath 'Resolve-ModuleRoot.ps1')

function Get-DefaultConnectServiceScript {
    return Resolve-M365AssessModulePath -RelativePath 'Common/Connect-Service.ps1'
}

function Read-WorkerCredentialBlock {
    <#
    .SYNOPSIS
        Reads the tenant id and credential block from a feature job file.
    .PARAMETER JobFile
        Path to the job envelope JSON.
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$JobFile
    )

    if (-not (Test-Path -LiteralPath $JobFile)) {
        throw "job envelope not found at '$JobFile' (code: worker.job_missing)"
    }
    $job = Get-Content -LiteralPath $JobFile -Raw | ConvertFrom-Json
    $tenantId = [string]$job.tenantId
    if (-not $tenantId) {
        throw "job envelope is missing 'tenantId' (code: worker.credential_missing)"
    }
    $credential = $job.credential
    if (-not $credential -or -not $credential.credentialRef -or -not $credential.record) {
        throw "job envelope for tenant '$tenantId' carries no credential block; the worker will not run unauthenticated (code: worker.credential_missing)"
    }
    $purpose = [string]$credential.purpose
    if (-not $purpose -and $credential.record.purpose) {
        $purpose = [string]$credential.record.purpose
    }
    # T-0964: the BFF carries the tenant's stored initial (*.onmicrosoft.*) domain in the
    # credential block. Exchange Online and Purview app-only sign-in need it as
    # -Organization; without it Connect-Service has to look it up through Graph.
    # Anything that is not shaped like a domain (a GUID, an empty string) is ignored.
    $initialDomain = ''
    $candidates = @(
        $(if ($credential.PSObject.Properties['initialDomain']) { $credential.initialDomain }),
        $(if ($job.PSObject.Properties['initialDomain']) { $job.initialDomain })
    )
    foreach ($candidate in $candidates) {
        if (Test-WorkerDomainValue -Value ([string]$candidate)) {
            $initialDomain = ([string]$candidate).Trim()
            break
        }
    }
    return @{
        TenantId      = $tenantId
        CredentialRef = [string]$credential.credentialRef
        Record        = $credential.record
        Purpose       = $purpose
        InitialDomain = $initialDomain
    }
}

function Test-WorkerDomainValue {
    <#
    .SYNOPSIS
        Returns $true when a value is shaped like a DNS domain name (never a tenant GUID).
    .PARAMETER Value
        The value to test.
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter()]
        [AllowEmptyString()]
        [AllowNull()]
        [string]$Value
    )

    if ([string]::IsNullOrWhiteSpace($Value)) { return $false }
    return $Value.Trim() -match '^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$'
}

function Connect-WorkerTeamsSession {
    <#
    .SYNOPSIS
        Opens an app-only MicrosoftTeams session for a voice worker.
    .DESCRIPTION
        The MicrosoftTeams module is not part of Connect-Service. Voice cmdlets
        (*-Cs*) only exist in that session, so Connect-WorkerTenant opens it here
        with the same certificate the worker resolved. Certificate-thumbprint auth
        is Windows-only; pass a certificate object for portable workers.
    .PARAMETER Auth
        Resolved auth hashtable from Resolve-TenantCredential.
    .PARAMETER TenantId
        Tenant the job targets.
    .PARAMETER TeamsConnect
        Test seam: replaces Connect-MicrosoftTeams. Receives the parameter hashtable.
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [hashtable]$Auth,

        [Parameter(Mandatory)]
        [string]$TenantId,

        [scriptblock]$TeamsConnect
    )

    $params = @{
        ApplicationId = [string]$Auth.ClientId
        TenantId      = $TenantId
    }
    if ($Auth.CertificateThumbprint) {
        $params['CertificateThumbprint'] = [string]$Auth.CertificateThumbprint
    }
    elseif ($Auth.Certificate) {
        $params['Certificate'] = $Auth.Certificate
    }
    else {
        throw "Teams app-only auth requires a certificate (code: worker.credential_invalid)."
    }

    # Connect-MicrosoftTeams writes its context object to the pipeline. Left alone it
    # becomes part of Connect-WorkerTenant's return value, so the caller gets an array
    # instead of the session (T-0976). Discard it.
    if ($TeamsConnect) {
        $null = & $TeamsConnect $params
        return
    }
    if (-not (Get-Module -Name MicrosoftTeams -ListAvailable)) {
        throw "Required module 'MicrosoftTeams' is not installed. Run: Install-Module -Name MicrosoftTeams -Scope CurrentUser (code: worker.connect_failed)"
    }
    $null = Connect-MicrosoftTeams @params
}

function Connect-WorkerSharePointSession {
    <#
    .SYNOPSIS
        Opens an app-only SharePoint Online management session for a worker.
    .DESCRIPTION
        Tenant-level SharePoint settings (Get-SPOTenant / Set-SPOTenant) live in
        the SharePoint Online Management Shell, which is not part of
        Connect-Service. The admin URL is derived from the tenant's root site,
        read through the Graph session Connect-WorkerTenant opens first. The
        app needs the SharePoint API's Sites.FullControl.All application
        permission; Graph's permission of the same name is not enough.
    .PARAMETER Auth
        Resolved auth hashtable from Resolve-TenantCredential.
    .PARAMETER TenantId
        Tenant the job targets.
    .PARAMETER SharePointConnect
        Test seam: replaces Connect-SPOService. Receives the parameter hashtable.
    .PARAMETER RootSiteUrl
        Test seam: the tenant's root site URL instead of reading it from Graph.
    .PARAMETER CertificateLookup
        Test seam: scriptblock (thumbprint) returning the certificate instead of
        reading the certificate stores.
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [hashtable]$Auth,

        [Parameter(Mandatory)]
        [string]$TenantId,

        [scriptblock]$SharePointConnect,

        [string]$RootSiteUrl = '',

        [scriptblock]$CertificateLookup
    )

    if (-not $RootSiteUrl) {
        $root = Invoke-MgGraphRequest -Method GET -Uri '/v1.0/sites/root?$select=webUrl' -ErrorAction Stop
        $RootSiteUrl = [string]$root['webUrl']
    }
    $rootUri = [uri]$RootSiteUrl
    $hostParts = $rootUri.Host.Split('.', 2)
    if ($hostParts.Count -ne 2) {
        throw "Cannot derive the SharePoint admin URL from root site '$RootSiteUrl' (code: worker.connect_failed)."
    }
    $adminUrl = "https://$($hostParts[0])-admin.$($hostParts[1])"

    $params = @{
        Url      = $adminUrl
        ClientId = [string]$Auth.ClientId
        TenantId = $TenantId
    }
    if ($Auth.CertificateThumbprint) {
        # Connect-SPOService -CertificateThumbprint does not find a certificate in the
        # current user's store (seen live with module 16.0.27814: "No certificate was
        # found matching the specified parameters"). Load it here and pass the object.
        $thumbprint = [string]$Auth.CertificateThumbprint
        $certificate = $null
        if ($CertificateLookup) {
            $certificate = & $CertificateLookup $thumbprint
        }
        else {
            foreach ($store in 'Cert:\CurrentUser\My', 'Cert:\LocalMachine\My') {
                $candidate = Get-Item -LiteralPath (Join-Path -Path $store -ChildPath $thumbprint) -ErrorAction SilentlyContinue
                if ($null -ne $candidate) { $certificate = $candidate; break }
            }
        }
        if ($null -eq $certificate) {
            throw "Certificate $thumbprint was not found in the current user or local machine store (code: worker.credential_invalid)."
        }
        $params['Certificate'] = $certificate
    }
    elseif ($Auth.Certificate) {
        $params['Certificate'] = $Auth.Certificate
    }
    elseif ($Auth.CertificatePath) {
        $params['CertificatePath'] = [string]$Auth.CertificatePath
        if ($Auth.CertificatePassword) { $params['CertificatePassword'] = $Auth.CertificatePassword }
    }
    else {
        throw "SharePoint app-only auth requires a certificate (code: worker.credential_invalid)."
    }

    if ($SharePointConnect) {
        $null = & $SharePointConnect $params
        return
    }
    if (-not (Get-Module -Name Microsoft.Online.SharePoint.PowerShell -ListAvailable)) {
        throw "Required module 'Microsoft.Online.SharePoint.PowerShell' is not installed. Run: Install-Module -Name Microsoft.Online.SharePoint.PowerShell -Scope CurrentUser (code: worker.connect_failed)"
    }
    Import-Module -Name Microsoft.Online.SharePoint.PowerShell -DisableNameChecking -WarningAction SilentlyContinue -ErrorAction Stop
    $null = Connect-SPOService @params
}

function Get-WorkerPoolState {
    <#
    .SYNOPSIS
        Returns the process-wide pooled session state used by worker-host.ps1.
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param()

    $existing = Get-Variable -Name 'M365WorkerPoolState' -Scope Global -ValueOnly -ErrorAction SilentlyContinue
    if ($null -eq $existing) {
        $global:M365WorkerPoolState = @{
            SessionKey     = ''
            Services       = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
            FailedServices = @{}
            ConnectedAt    = [DateTimeOffset]::MinValue
        }
        $existing = $global:M365WorkerPoolState
    }
    return $existing
}

function Close-WorkerServiceList {
    [CmdletBinding()]
    param(
        [Parameter()]
        [string[]]$Services = @()
    )

    foreach ($svc in @($Services)) {
        try {
            if ($svc -eq 'Graph' -and (Get-Command -Name 'Disconnect-MgGraph' -ErrorAction SilentlyContinue)) {
                $null = Disconnect-MgGraph -ErrorAction SilentlyContinue
            }
            elseif ($svc -in @('ExchangeOnline', 'Purview') -and (Get-Command -Name 'Disconnect-ExchangeOnline' -ErrorAction SilentlyContinue)) {
                Disconnect-ExchangeOnline -Confirm:$false -ErrorAction SilentlyContinue
            }
            elseif ($svc -eq 'Teams' -and (Get-Command -Name 'Disconnect-MicrosoftTeams' -ErrorAction SilentlyContinue)) {
                Disconnect-MicrosoftTeams -Confirm:$false -ErrorAction SilentlyContinue
            }
            elseif ($svc -eq 'SharePoint' -and (Get-Command -Name 'Disconnect-SPOService' -ErrorAction SilentlyContinue)) {
                Disconnect-SPOService -ErrorAction SilentlyContinue
            }
            elseif ($svc -eq 'PowerBI' -and (Get-Command -Name 'Disconnect-PowerBIServiceAccount' -ErrorAction SilentlyContinue)) {
                $null = Disconnect-PowerBIServiceAccount -ErrorAction SilentlyContinue
            }
        }
        catch {
            Write-Verbose "Disconnect of $svc failed: $($_.Exception.Message)"
        }
    }
}

function Reset-WorkerTenantPoolSession {
    <#
    .SYNOPSIS
        Disconnects all pooled services in this warm worker host and resets pool state.
    #>
    [CmdletBinding()]
    param()

    $pool = Get-WorkerPoolState
    if ($pool.Services.Count -gt 0) {
        Close-WorkerServiceList -Services @($pool.Services)
    }
    $pool.SessionKey = ''
    $pool.Services.Clear()
    $pool.FailedServices.Clear()
    $pool.ConnectedAt = [DateTimeOffset]::MinValue
}

function Connect-WorkerTenant {
    <#
    .SYNOPSIS
        Signs a feature worker in to its tenant from the job file's credential block.
    .DESCRIPTION
        Resolves the credential inside this process, connects each service in order, and
        returns a session for Disconnect-WorkerTenant. If a later service fails, services
        already connected are disconnected before the error is thrown; with
        -ContinueOnError the failure is recorded on the session's Errors table instead
        and the remaining services are still connected.
    .PARAMETER JobFile
        Path to the job envelope JSON (tenantId plus credential { credentialRef, record,
        initialDomain }). When the block carries the tenant's initial domain, Exchange
        Online and Purview use it as -Organization (T-0964); otherwise Connect-Service
        resolves it through the Graph session.
    .PARAMETER Service
        Services to connect: Graph (default), ExchangeOnline, Purview
        (Security & Compliance), PowerBI, Teams (MicrosoftTeams module) and/or
        SharePoint (SharePoint Online Management Shell).
    .PARAMETER ContinueOnError
        Record a service that fails to connect in the session's Errors table
        (service name to message) and carry on, instead of throwing.
    .PARAMETER SharePointConnect
        Test seam: replaces Connect-SPOService.
    .PARAMETER SharePointRootSiteUrl
        Test seam: the root site URL the SharePoint admin URL is derived from.
    .PARAMETER SharePointCertificateLookup
        Test seam: scriptblock (thumbprint) returning the certificate for SharePoint.
    .PARAMETER CredentialStore
        Secret lookup for client-secret and PFX credentials (T-0827). Certificate-thumbprint
        credentials need none.
    .PARAMETER ConnectScript
        Path to Connect-Service.ps1; defaults to the module's copy. Tests pass a stub.
    .EXAMPLE
        $session = Connect-WorkerTenant -JobFile $JobFile -Service Graph
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$JobFile,

        [ValidateSet('Graph', 'ExchangeOnline', 'Purview', 'PowerBI', 'Teams', 'SharePoint')]
        [string[]]$Service = @('Graph'),

        [scriptblock]$CredentialStore,

        [string]$ConnectScript = '',

        [scriptblock]$TeamsConnect,

        [switch]$ContinueOnError,

        [scriptblock]$SharePointConnect,

        [string]$SharePointRootSiteUrl = '',

        [scriptblock]$SharePointCertificateLookup
    )

    $block = Read-WorkerCredentialBlock -JobFile $JobFile
    $resolveParams = @{
        TenantId         = $block.TenantId
        CredentialRef    = $block.CredentialRef
        CredentialRecord = $block.Record
        # The resolver's secret-auth check speaks assessment sections; 'Email' is the one
        # that needs Exchange Online. Purview and Teams are also certificate-only for
        # app-only use, so they trip the same client-secret rejection. So is SharePoint.
        Sections         = @(if ($Service -contains 'ExchangeOnline' -or $Service -contains 'Purview' -or $Service -contains 'Teams' -or $Service -contains 'SharePoint') { 'Email' })
    }
    if ($block.Purpose) { $resolveParams['Purpose'] = [string]$block.Purpose }
    if ($CredentialStore) { $resolveParams['CredentialStore'] = $CredentialStore }
    $auth = Resolve-TenantCredential @resolveParams

    if (-not $ConnectScript) { $ConnectScript = Get-DefaultConnectServiceScript }
    if (-not (Test-Path -LiteralPath $ConnectScript -PathType Leaf)) {
        throw "Connect-Service script not found at '$ConnectScript' (code: worker.connect_failed)"
    }

    $session = [pscustomobject]@{
        TenantId      = $block.TenantId
        InitialDomain = $block.InitialDomain
        Services      = [System.Collections.Generic.List[string]]::new()
        Errors        = @{}
    }
    $isPooled = ((Get-Variable -Name 'M365WorkerHostMode' -Scope Global -ValueOnly -ErrorAction SilentlyContinue) -eq $true)
    $pool = $null
    if ($isPooled) {
        $pool = Get-WorkerPoolState
        $sessionKey = "{0}|{1}|{2}|{3}|{4}" -f $block.TenantId, $block.Purpose, [string]$auth['ClientId'], [string]$auth['CertificateThumbprint'], [string]$auth['M365Environment']
        $sessionExpired = ($pool.ConnectedAt -ne [DateTimeOffset]::MinValue) -and (([DateTimeOffset]::UtcNow - $pool.ConnectedAt).TotalMinutes -ge 45)
        if ($pool.SessionKey -and ($pool.SessionKey -ne $sessionKey -or $sessionExpired)) {
            Reset-WorkerTenantPoolSession
        }
        $pool.SessionKey = $sessionKey
        if ($pool.ConnectedAt -eq [DateTimeOffset]::MinValue) {
            $pool.ConnectedAt = [DateTimeOffset]::UtcNow
        }
        $session | Add-Member -NotePropertyName Pooled -NotePropertyValue $true -Force
    }

    # App-only Exchange Online / Purview sign-in needs the tenant's initial (*.onmicrosoft.*)
    # domain, which Connect-Service resolves through Graph. An EXO-only worker (mailboxes,
    # filters, permissions) must therefore connect Graph first; the extra session is tracked
    # and closed by Disconnect-WorkerTenant.
    # SharePoint needs Graph first as well: the admin URL comes from the root site.
    # SharePoint and Teams both require Microsoft.Identity.Client 4.82.0.0 while
    # ExchangeOnlineManagement ships an older MSAL (4.66.1.0). Once ExchangeOnline
    # or Purview loads into the default AppDomain, Connect-SPOService and
    # Connect-MicrosoftTeams fail with an MSAL assembly version conflict. Connecting
    # Graph -> SharePoint -> Teams BEFORE ExchangeOnline/Purview binds 4.82.0.0 first,
    # which satisfies ExchangeOnlineManagement cleanly.
    $orderedServices = @()
    if ($Service -contains 'Graph' -or $Service -contains 'ExchangeOnline' -or $Service -contains 'Purview' -or $Service -contains 'SharePoint') {
        $orderedServices += 'Graph'
    }
    if ($Service -contains 'SharePoint' -and ($Service -contains 'ExchangeOnline' -or $Service -contains 'Purview')) {
        $orderedServices += 'SharePoint'
    }
    if ($Service -contains 'Teams' -and ($Service -contains 'ExchangeOnline' -or $Service -contains 'Purview')) {
        $orderedServices += 'Teams'
    }
    foreach ($svc in $Service) { if ($orderedServices -notcontains $svc) { $orderedServices += $svc } }

    foreach ($svc in $orderedServices) {
        if ($isPooled -and $pool.Services.Contains($svc)) {
            $session.Services.Add($svc)
            continue
        }
        if ($isPooled -and $ContinueOnError -and $pool.FailedServices.ContainsKey($svc)) {
            $cachedFailure = $pool.FailedServices[$svc]
            if ([DateTimeOffset]::UtcNow -lt $cachedFailure.ExpiresAt) {
                $session.Errors[$svc] = $cachedFailure.Message
                continue
            }
            $pool.FailedServices.Remove($svc)
        }

        $connectParams = @{ Service = $svc; TenantId = $block.TenantId }
        # Exchange Online and Purview take the tenant's initial domain as -Organization.
        # Connect-Service uses -TenantId as-is when it already is that domain, so pass the
        # stored one (T-0964). Without it, Connect-Service still resolves it through the
        # Graph session connected above.
        if ($block.InitialDomain -and $svc -in @('ExchangeOnline', 'Purview')) {
            $connectParams['TenantId'] = $block.InitialDomain
        }
        foreach ($key in @('ClientId', 'CertificateThumbprint', 'Certificate', 'CertificatePath', 'CertificatePassword', 'ClientSecret', 'M365Environment')) {
            if ($null -ne $auth[$key] -and [string]$auth[$key] -ne '') { $connectParams[$key] = $auth[$key] }
        }
        try {
            if ($svc -eq 'Teams') {
                # MicrosoftTeams is not part of Connect-Service; connect it app-only
                # here so voice workers get a *-Cs* session in this child process.
                Connect-WorkerTeamsSession -Auth $auth -TenantId $block.TenantId -TeamsConnect $TeamsConnect
                $connected = $true
            }
            elseif ($svc -eq 'SharePoint') {
                Connect-WorkerSharePointSession -Auth $auth -TenantId $block.TenantId -SharePointConnect $SharePointConnect -RootSiteUrl $SharePointRootSiteUrl -CertificateLookup $SharePointCertificateLookup
                $connected = $true
            }
            else {
                $connected = & $ConnectScript @connectParams
            }
            if ($connected -eq $false) { throw "Connect-Service returned false" }
            $session.Services.Add($svc)
            if ($isPooled) {
                $null = $pool.Services.Add($svc)
                $pool.FailedServices.Remove($svc)
            }
        }
        catch {
            # Indexers, not dot access: a certificate credential has no ClientSecret key,
            # and under strict mode $auth.ClientSecret throws here and replaces the real
            # connection error with "property cannot be found" (T-0983).
            $message = Protect-WorkerSecret -Message $_.Exception.Message -Secrets @($auth['ClientSecret'], $auth['CertificatePassword'])
            if ($ContinueOnError) {
                $errText = "Failed to connect $svc (code: worker.connect_failed): $message"
                $session.Errors[$svc] = $errText
                if ($isPooled) {
                    $pool.FailedServices[$svc] = @{
                        Message   = $errText
                        ExpiresAt = [DateTimeOffset]::UtcNow.AddMinutes(5)
                    }
                }
                continue
            }
            if ($isPooled) {
                Reset-WorkerTenantPoolSession
            }
            else {
                Disconnect-WorkerTenant -Session $session
            }
            throw "Failed to connect $svc for tenant '$($block.TenantId)' (code: worker.connect_failed): $message"
        }
    }
    return $session
}

function Disconnect-WorkerTenant {
    <#
    .SYNOPSIS
        Closes the services a Connect-WorkerTenant session opened. Safe to call with $null.
    .PARAMETER Session
        The session Connect-WorkerTenant returned, or $null when no connection was made.
    #>
    [CmdletBinding()]
    param(
        [AllowNull()]
        [object]$Session
    )

    if ($null -eq $Session) { return }
    if ($Session.PSObject.Properties['Pooled'] -and $Session.Pooled -eq $true) {
        return
    }
    Close-WorkerServiceList -Services @($Session.Services)
    $Session.Services.Clear()
}
