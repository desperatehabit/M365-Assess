# Test-PowerBiAccess.ps1 - Power BI / Fabric access check for a tenant (T-0978).
#
# Power BI tenant settings are served by the Fabric admin API, which each tenant
# opens to an app registration by hand (docs/user/POWER-BI-SETUP.md). This check
# tells the operator whether that has been done:
#
#   - can the reader app read the tenant settings (the assessment needs this);
#   - can the operator app read them (remediation reads before it changes);
#   - may the operator app change them. That is worked out from the settings
#     themselves ("Service principals can access admin APIs used for updates":
#     on or off, and for which security groups) plus the app's group membership.
#     Nothing is ever changed to find out.
#
# Read-only against the tenant. It does not touch the tenant's connection state:
# a tenant that has not set up Power BI is not a tenant with a broken connection.

$script:PowerBiAccessWorkerDirectory = $PSScriptRoot
. (Join-Path -Path $script:PowerBiAccessWorkerDirectory -ChildPath 'Resolve-TenantCredential.ps1')

$script:FabricTenantSettingsUri = 'https://api.fabric.microsoft.com/v1/admin/tenantsettings'
$script:PowerBiReadOnlySettingTitle = 'Service principals can access read-only admin APIs'
$script:PowerBiUpdateSettingTitle = 'Service principals can access admin APIs used for updates'
$script:PowerBiSetupDoc = 'docs/user/POWER-BI-SETUP.md'

function Get-PowerBiAccessConnectScript {
    # portal/workers/M365Portal.Workers -> repo root -> src/M365-Assess/Common/Connect-Service.ps1
    $repoRoot = Split-Path -Path (Split-Path -Path (Split-Path -Path $script:PowerBiAccessWorkerDirectory -Parent) -Parent) -Parent
    return Join-Path -Path $repoRoot -ChildPath 'src/M365-Assess/Common/Connect-Service.ps1'
}

function Read-FabricTenantSetting {
    <#
    .SYNOPSIS
        Signs in to Power BI as one app and reads the Fabric tenant settings.
    .DESCRIPTION
        Connects with the resolved app credential through Connect-Service, pages
        through the Fabric admin tenant settings, and signs out again. Throws
        whatever the service returns; the caller turns that into a result.
    .PARAMETER Auth
        Auth hashtable from Resolve-TenantCredential.
    .PARAMETER TenantId
        Tenant to sign in to.
    .PARAMETER ConnectScript
        Path to Connect-Service.ps1.
    .EXAMPLE
        Read-FabricTenantSetting -Auth $auth -TenantId $tenantId -ConnectScript $path
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [Parameter(Mandatory)]
        [System.Collections.IDictionary]$Auth,

        [Parameter(Mandatory)]
        [string]$TenantId,

        [Parameter(Mandatory)]
        [string]$ConnectScript
    )

    $connectParams = @{ Service = 'PowerBI'; TenantId = $TenantId }
    foreach ($key in @('ClientId', 'CertificateThumbprint', 'Certificate', 'CertificatePath', 'CertificatePassword', 'ClientSecret', 'M365Environment')) {
        if ($null -ne $Auth[$key] -and [string]$Auth[$key] -ne '') { $connectParams[$key] = $Auth[$key] }
    }
    $connected = & $ConnectScript @connectParams
    if ($connected -eq $false) { throw 'Connect-Service returned false for Power BI.' }

    try {
        $settings = [System.Collections.Generic.List[object]]::new()
        $nextUri = $script:FabricTenantSettingsUri
        $pageCount = 0
        while ($nextUri -and $pageCount -lt 100) {
            $pageCount++
            $page = Invoke-PowerBIRestMethod -Url $nextUri -Method Get -WarningAction SilentlyContinue -ErrorAction Stop | ConvertFrom-Json
            # Fabric returns { value: [...] }; the older Power BI shape is { tenantSettings: [...] }.
            $pageSettings = if ($page.PSObject.Properties['value']) { $page.value }
                elseif ($page.PSObject.Properties['tenantSettings']) { $page.tenantSettings }
                else { @() }
            foreach ($setting in @($pageSettings)) { $settings.Add($setting) }
            $nextUri = if ($page.PSObject.Properties['continuationUri']) { [string]$page.continuationUri } else { '' }
        }
        return , $settings.ToArray()
    }
    finally {
        if (Get-Command -Name 'Disconnect-PowerBIServiceAccount' -ErrorAction SilentlyContinue) {
            try { $null = Disconnect-PowerBIServiceAccount -ErrorAction SilentlyContinue } catch { Write-Verbose "Power BI sign-out failed: $($_.Exception.Message)" }
        }
    }
}

function Test-PowerBiGroupMembership {
    <#
    .SYNOPSIS
        Says whether an app's service principal is in any of the given groups.
    .DESCRIPTION
        Looks the service principal up by app id and asks Graph which of the
        groups it belongs to, nested membership included. Uses the Graph
        session the entrypoint opened as the reader app, which may read the
        directory; the operator app is not given that. Returns $null when it
        cannot be determined.
    .PARAMETER ClientId
        App (client) id of the app registration.
    .PARAMETER GroupId
        Object ids of the security groups a Fabric setting allows.
    .EXAMPLE
        Test-PowerBiGroupMembership -ClientId $operatorClientId -GroupId $groupIds
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter(Mandatory)]
        [string]$ClientId,

        [Parameter(Mandatory)]
        [string[]]$GroupId
    )

    try {
        $lookup = Invoke-MgGraphRequest -Method GET -Uri "/v1.0/servicePrincipals?`$filter=appId eq '$ClientId'&`$select=id" -OutputType HashTable -ErrorAction Stop
        $servicePrincipal = @($lookup['value']) | Select-Object -First 1
        if ($null -eq $servicePrincipal) { return $null }
        $body = @{ groupIds = @($GroupId) } | ConvertTo-Json -Depth 3
        $result = Invoke-MgGraphRequest -Method POST -Uri "/v1.0/servicePrincipals/$($servicePrincipal['id'])/checkMemberGroups" -Body $body -ContentType 'application/json' -OutputType HashTable -ErrorAction Stop
        return (@($result['value']).Count -gt 0)
    }
    catch {
        Write-Verbose "Group membership could not be read: $($_.Exception.Message)"
        return $null
    }
}

function ConvertTo-PowerBiAccessError {
    <#
    .SYNOPSIS
        Turns a Fabric read failure into a message the operator can act on.
    .PARAMETER Message
        The raw error text.
    .PARAMETER AppName
        The app the sign-in was for, used in the message.
    .EXAMPLE
        ConvertTo-PowerBiAccessError -Message $_.Exception.Message -AppName 'M365-Assess-Reader'
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter()]
        [string]$Message,

        [Parameter(Mandatory)]
        [string]$AppName
    )

    if ($Message -match '(^|\D)(401|403)(\D|$)|Forbidden|Unauthorized') {
        return "Fabric refused the request (access denied). Turn on '$($script:PowerBiReadOnlySettingTitle)' in the Fabric admin portal for a security group that contains $AppName, then wait up to 15 minutes. Steps: $($script:PowerBiSetupDoc)."
    }
    if ($Message -match '(^|\D)404(\D|$)') {
        return 'The Fabric admin API was not found (HTTP 404). Power BI is not available in this cloud or tenant, so there is nothing to set up.'
    }
    return "Could not read the Fabric tenant settings: $Message"
}

function Get-PowerBiAdminApiSetting {
    <#
    .SYNOPSIS
        Finds one of the two Admin API settings in a Fabric tenant settings list.
    .DESCRIPTION
        Matches on the setting's title, which is what the Fabric admin portal
        shows and what the setup steps name. Returns whether it is on and the
        security groups it is limited to.
    .PARAMETER Setting
        The tenant settings returned by the Fabric admin API.
    .PARAMETER Title
        The setting's title.
    .EXAMPLE
        Get-PowerBiAdminApiSetting -Setting $settings -Title 'Service principals can access read-only admin APIs'
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter()]
        [AllowNull()]
        [AllowEmptyCollection()]
        [object[]]$Setting,

        [Parameter(Mandatory)]
        [string]$Title
    )

    $match = $null
    foreach ($item in @($Setting)) {
        if ($null -eq $item) { continue }
        $itemTitle = if ($item.PSObject.Properties['title']) { [string]$item.title } else { '' }
        if ($itemTitle -and $itemTitle.Trim() -ieq $Title) { $match = $item; break }
    }
    if ($null -eq $match) {
        return [ordered]@{ title = $Title; found = $false; enabled = $false; groups = @() }
    }

    $enabled = $false
    if ($match.PSObject.Properties['enabled']) { $enabled = [bool]$match.enabled }
    elseif ($match.PSObject.Properties['isEnabled']) { $enabled = [bool]$match.isEnabled }

    $groups = @()
    if ($match.PSObject.Properties['enabledSecurityGroups'] -and $null -ne $match.enabledSecurityGroups) {
        $groups = @($match.enabledSecurityGroups | Where-Object { $null -ne $_ } | ForEach-Object {
                [ordered]@{
                    id   = if ($_.PSObject.Properties['graphId']) { [string]$_.graphId } else { '' }
                    name = if ($_.PSObject.Properties['name']) { [string]$_.name } else { '' }
                }
            })
    }
    return [ordered]@{ title = $Title; found = $true; enabled = $enabled; groups = $groups }
}

function Test-PowerBiAccess {
    <#
    .SYNOPSIS
        Checks whether a tenant has opened its Fabric admin API to the portal's apps.
    .DESCRIPTION
        Reads the Fabric tenant settings as the reader app and, when the tenant
        has one, as the operator app. From the settings it reports whether the
        operator app may change them. Read-only: nothing in the tenant changes.
    .PARAMETER TenantId
        Tenant to check.
    .PARAMETER ReaderCredentialRef
        Credential reference of the reader app.
    .PARAMETER ReaderCredentialRecord
        Credential record of the reader app.
    .PARAMETER OperatorCredentialRef
        Credential reference of the operator app. Omit when the tenant has none.
    .PARAMETER OperatorCredentialRecord
        Credential record of the operator app.
    .PARAMETER CredentialStore
        Secret lookup for client-secret and PFX credentials.
    .PARAMETER ConnectScript
        Path to Connect-Service.ps1; defaults to the module's copy.
    .PARAMETER ReadSettings
        Test seam: scriptblock (auth, purpose) returning the tenant settings, or throwing.
    .PARAMETER TestMembership
        Test seam: scriptblock (clientId, groupIds) returning $true, $false, or $null.
    .OUTPUTS
        [pscustomobject] with tenantId, testedAt, ready, summary, reader, operator, and settings.
    .EXAMPLE
        Test-PowerBiAccess -TenantId $id -ReaderCredentialRef $ref -ReaderCredentialRecord $record
    #>
    [Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSAvoidUsingPlainTextForPassword', 'ReaderCredentialRef',
        Justification = 'A credential reference (tenants/<id>/credential), not secret material.')]
    [Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSAvoidUsingPlainTextForPassword', 'ReaderCredentialRecord',
        Justification = 'The credential row (client id, thumbprint, secret reference); it never carries secret material.')]
    [Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSAvoidUsingPlainTextForPassword', 'OperatorCredentialRef',
        Justification = 'A credential reference (tenants/<id>/operator-credential), not secret material.')]
    [Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSAvoidUsingPlainTextForPassword', 'OperatorCredentialRecord',
        Justification = 'The credential row (client id, thumbprint, secret reference); it never carries secret material.')]
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$TenantId,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$ReaderCredentialRef,

        [Parameter(Mandatory)]
        [object]$ReaderCredentialRecord,

        [Parameter()]
        [string]$OperatorCredentialRef,

        [Parameter()]
        [object]$OperatorCredentialRecord,

        [Parameter()]
        [scriptblock]$CredentialStore,

        [Parameter()]
        [string]$ConnectScript = '',

        [Parameter()]
        [scriptblock]$ReadSettings,

        [Parameter()]
        [scriptblock]$TestMembership
    )

    if (-not $ConnectScript) { $ConnectScript = Get-PowerBiAccessConnectScript }
    $testedAt = (Get-Date).ToUniversalTime().ToString('o')
    $hasOperator = (-not [string]::IsNullOrWhiteSpace($OperatorCredentialRef)) -and ($null -ne $OperatorCredentialRecord)

    $apps = @(
        @{ Purpose = 'reader'; Name = 'M365-Assess-Reader'; Ref = $ReaderCredentialRef; Record = $ReaderCredentialRecord }
    )
    if ($hasOperator) {
        $apps += @{ Purpose = 'operator'; Name = 'M365-Assess-Operator'; Ref = $OperatorCredentialRef; Record = $OperatorCredentialRecord }
    }

    $settings = $null
    $results = @{}
    foreach ($app in $apps) {
        $entry = [ordered]@{ clientId = ''; canRead = $false; error = $null }
        $auth = $null
        try {
            $resolveParams = @{
                TenantId         = $TenantId
                CredentialRef    = [string]$app.Ref
                CredentialRecord = $app.Record
                Purpose          = [string]$app.Purpose
            }
            if ($CredentialStore) { $resolveParams['CredentialStore'] = $CredentialStore }
            $auth = Resolve-TenantCredential @resolveParams
            $entry.clientId = [string]$auth.ClientId

            # Assigned without @(): the reader returns its list as one object, and
            # wrapping that would nest it.
            if ($ReadSettings) {
                $read = & $ReadSettings $auth $app.Purpose
            }
            else {
                $read = Read-FabricTenantSetting -Auth $auth -TenantId $TenantId -ConnectScript $ConnectScript
            }
            $entry.canRead = $true
            if ($null -eq $settings) { $settings = @($read) }
        }
        catch {
            $raw = $_.Exception.Message
            if ($null -ne $auth -and (Get-Command -Name 'Protect-WorkerSecret' -ErrorAction SilentlyContinue)) {
                $raw = Protect-WorkerSecret -Message $raw -Secrets @($auth.ClientSecret, $auth.CertificatePassword)
            }
            $entry.error = ConvertTo-PowerBiAccessError -Message $raw -AppName $app.Name
        }
        $results[$app.Purpose] = $entry
    }

    $settingsSummary = $null
    $operatorResult = $null
    if ($hasOperator) {
        $operatorResult = $results['operator']
        $operatorResult['canUpdate'] = 'unknown'
        $operatorResult['updateDetail'] = 'The tenant settings could not be read, so whether changes are allowed is not known.'
    }

    if ($null -ne $settings) {
        $readOnly = Get-PowerBiAdminApiSetting -Setting $settings -Title $script:PowerBiReadOnlySettingTitle
        $update = Get-PowerBiAdminApiSetting -Setting $settings -Title $script:PowerBiUpdateSettingTitle
        $settingsSummary = [ordered]@{ readOnly = $readOnly; update = $update }

        if ($hasOperator) {
            if (-not $update.found) {
                $operatorResult.canUpdate = 'unknown'
                $operatorResult.updateDetail = "The setting '$($script:PowerBiUpdateSettingTitle)' was not in the tenant's settings list, so this cannot be checked here. The first Power BI remediation will confirm it."
            }
            elseif (-not $update.enabled) {
                $operatorResult.canUpdate = 'no'
                $operatorResult.updateDetail = "'$($script:PowerBiUpdateSettingTitle)' is off. Turn it on for a security group that contains M365-Assess-Operator. Steps: $($script:PowerBiSetupDoc)."
            }
            elseif (@($update.groups).Count -eq 0) {
                $operatorResult.canUpdate = 'yes'
                $operatorResult.updateDetail = "'$($script:PowerBiUpdateSettingTitle)' is on for the entire organization."
            }
            else {
                $groupIds = @($update.groups | ForEach-Object { [string]$_.id } | Where-Object { $_ })
                $groupNames = (@($update.groups | ForEach-Object { [string]$_.name } | Where-Object { $_ }) -join ', ')
                $member = $null
                if ($groupIds.Count -gt 0 -and $operatorResult.clientId) {
                    if ($TestMembership) {
                        $member = & $TestMembership $operatorResult.clientId $groupIds
                    }
                    else {
                        $member = Test-PowerBiGroupMembership -ClientId $operatorResult.clientId -GroupId $groupIds
                    }
                }
                if ($member -eq $true) {
                    $operatorResult.canUpdate = 'yes'
                    $operatorResult.updateDetail = "M365-Assess-Operator is in a group the setting allows ($groupNames)."
                }
                elseif ($member -eq $false) {
                    $operatorResult.canUpdate = 'no'
                    $operatorResult.updateDetail = "'$($script:PowerBiUpdateSettingTitle)' is on for $groupNames, and M365-Assess-Operator is not a member. Add it to that group. Steps: $($script:PowerBiSetupDoc)."
                }
                else {
                    $operatorResult.canUpdate = 'unknown'
                    $operatorResult.updateDetail = "'$($script:PowerBiUpdateSettingTitle)' is on for $groupNames, but the app's group membership could not be read. The first Power BI remediation will confirm it."
                }
            }
        }
    }

    $reader = $results['reader']
    $ready = [bool]$reader.canRead
    if ($hasOperator) {
        $ready = $ready -and [bool]$operatorResult.canRead -and ($operatorResult.canUpdate -eq 'yes')
    }

    $summary = if ($ready) {
        if ($hasOperator) { 'Power BI is set up: the assessment can read the tenant settings and remediation can change them.' }
        else { 'Power BI is set up for assessment: the reader app can read the tenant settings.' }
    }
    elseif (-not $reader.canRead) {
        'Power BI is not set up: the reader app cannot read the tenant settings, so Power BI findings will be Review.'
    }
    elseif ($hasOperator -and -not $operatorResult.canRead) {
        'Assessment works, remediation does not: the operator app cannot read the tenant settings.'
    }
    elseif ($hasOperator -and $operatorResult.canUpdate -eq 'no') {
        'Assessment works, remediation does not: the operator app may not change tenant settings.'
    }
    else {
        'Assessment works. Whether remediation may change tenant settings could not be confirmed.'
    }

    return [pscustomobject]@{
        tenantId = $TenantId
        testedAt = $testedAt
        ready    = $ready
        summary  = $summary
        reader   = [pscustomobject]$reader
        operator = if ($hasOperator) { [pscustomobject]$operatorResult } else { $null }
        settings = $settingsSummary
    }
}
