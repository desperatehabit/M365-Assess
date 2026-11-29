# Shared helpers for the per-check remediation scripts under Remediate/Scripts.
#
# Each script is a script binding in the gated apply path: Get-RemediationCommand
# resolves a check to its script and Invoke-RemediationAction runs it by path
# with bound parameters, once the check is approved in the validation matrix
# (EPIC-006 SPEC.md section 4.5) and allowlisted. An operator can also run a
# script by hand. Every script follows the same contract:
#
#   1. Assert the required service connection exists (no connecting here).
#   2. Read the current state.
#   3. If already compliant, report and stop.
#   4. Ask ShouldProcess (-WhatIf / -Confirm). ConfirmImpact is High, so the
#      operator is prompted unless -Confirm:$false is passed.
#   5. Apply the minimal change.
#   6. Re-read the state and verify the change took.
#
# Each run returns one PSCustomObject per remediation step with CheckId,
# Target, Status, Desired, Before, After, Message, and Evidence. Status is one of:
#   AlreadyCompliant | WhatIf | Applied | VerifyFailed | Failed
#
# Before and After are the raw objects the service returned. Evidence holds
# only the properties the step compared (Paths, Before, After), which is what
# the gated executor records; it is $null when the step's comparison did not
# go through Test-RemediationProperty.

# Property paths Test-RemediationProperty compared during the current step.
$script:RemediationComparedPaths = @()

function Assert-RemediationConnection {
    <#
    .SYNOPSIS
        Throws if the session is not connected to the required service.
    .DESCRIPTION
        Checks for an existing connection only. Scripts never connect on the
        operator's behalf: the operator connects with the least-privileged
        account suitable for the change, then runs the script.
    .PARAMETER Service
        One or more services the script needs.
    .PARAMETER GraphScope
        Microsoft Graph scopes the change needs. When the current delegated
        context does not list them, a warning is written (a broader scope
        may still grant the change).
    .EXAMPLE
        Assert-RemediationConnection -Service Graph -GraphScope 'Policy.ReadWrite.Authorization'
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateSet('Graph', 'ExchangeOnline', 'SecurityCompliance', 'SharePoint', 'Teams', 'PowerBI', 'Azure')]
        [string[]]$Service,

        [Parameter()]
        [string[]]$GraphScope = @()
    )

    foreach ($svc in $Service) {
        switch ($svc) {
            'Graph' {
                $context = $null
                if (Get-Command -Name Get-MgContext -ErrorAction SilentlyContinue) {
                    $context = Get-MgContext
                }
                if ($null -eq $context) {
                    throw 'Not connected to Microsoft Graph. Run Connect-MgGraph with the scopes listed in this script''s help first.'
                }
                $granted = @($context.Scopes)
                if ($GraphScope.Count -gt 0 -and $granted.Count -gt 0) {
                    $missing = @($GraphScope | Where-Object { $granted -notcontains $_ })
                    if ($missing.Count -gt 0) {
                        # A broader scope (e.g. Directory.ReadWrite.All) can also grant
                        # the change, so warn rather than stop; Graph returns 403 if not.
                        Write-Warning "Microsoft Graph context does not list scope(s): $($missing -join ', '). If the change fails with 403, reconnect with Connect-MgGraph -Scopes $($GraphScope -join ',')."
                    }
                }
            }
            'ExchangeOnline' {
                $connected = $false
                if (Get-Command -Name Get-ConnectionInformation -ErrorAction SilentlyContinue) {
                    $connected = @(Get-ConnectionInformation | Where-Object { $_.State -eq 'Connected' -and -not $_.IsEopSession }).Count -gt 0
                }
                if (-not $connected) {
                    throw 'Not connected to Exchange Online. Run Connect-ExchangeOnline first.'
                }
            }
            'SecurityCompliance' {
                $connected = $false
                if (Get-Command -Name Get-ConnectionInformation -ErrorAction SilentlyContinue) {
                    $connected = @(Get-ConnectionInformation | Where-Object { $_.State -eq 'Connected' -and $_.IsEopSession }).Count -gt 0
                }
                if (-not $connected) {
                    throw 'Not connected to Security & Compliance PowerShell. Run Connect-IPPSSession first.'
                }
            }
            'SharePoint' {
                if (-not (Get-Command -Name Get-SPOTenant -ErrorAction SilentlyContinue)) {
                    throw 'SharePoint Online Management Shell is not loaded. Run Connect-SPOService first.'
                }
                try { $null = Get-SPOTenant -ErrorAction Stop }
                catch { throw "Not connected to SharePoint Online: $($_.Exception.Message). Run Connect-SPOService first." }
            }
            'Teams' {
                if (-not (Get-Command -Name Get-CsTenant -ErrorAction SilentlyContinue)) {
                    throw 'MicrosoftTeams module is not loaded. Run Connect-MicrosoftTeams first.'
                }
                try { $null = Get-CsTenant -ErrorAction Stop }
                catch { throw "Not connected to Microsoft Teams: $($_.Exception.Message). Run Connect-MicrosoftTeams first." }
            }
            'Azure' {
                $context = $null
                if (Get-Command -Name Get-AzContext -ErrorAction SilentlyContinue) {
                    $context = Get-AzContext
                }
                if ($null -eq $context) {
                    throw 'Not connected to Azure. Run Connect-AzAccount (Az.Accounts) first.'
                }
            }
            'PowerBI' {
                if (-not (Get-Command -Name Get-PowerBIAccessToken -ErrorAction SilentlyContinue)) {
                    throw 'MicrosoftPowerBIMgmt module is not loaded. Run Connect-PowerBIServiceAccount first.'
                }
                try { $null = Get-PowerBIAccessToken -ErrorAction Stop -WarningAction SilentlyContinue }
                catch { throw "Not connected to Power BI: $($_.Exception.Message). Run Connect-PowerBIServiceAccount first." }
            }
        }
    }
}

function Invoke-RemediationStep {
    <#
    .SYNOPSIS
        Runs one read / compare / confirm / apply / verify remediation step.
    .DESCRIPTION
        The caller passes its own $PSCmdlet so -WhatIf and -Confirm on the
        script apply to the change. GetState and SetState talk to the tenant;
        TestState is a pure comparison that receives the state object and
        returns $true when it is compliant.
    .PARAMETER Cmdlet
        The calling script's $PSCmdlet.
    .PARAMETER CheckId
        Registry check id the step remediates.
    .PARAMETER Target
        Human-readable name of what is changed (shown in -WhatIf output).
    .PARAMETER Desired
        Human-readable description of the compliant state.
    .PARAMETER GetState
        Returns the current state.
    .PARAMETER TestState
        Receives the state as its first argument and returns $true when it is compliant.
    .PARAMETER SetState
        Applies the change. Receives the before-state as its first argument.
    .PARAMETER SkipVerify
        Skip the post-apply comparison (for changes whose effect is not
        readable right away, such as asynchronous provisioning). The step
        still reports the re-read state.
    .EXAMPLE
        Invoke-RemediationStep -Cmdlet $PSCmdlet -CheckId 'X-001' -Target 'Setting' -Desired 'On' -GetState { Get-Thing } -TestState { param($s) $s.On } -SetState { Set-Thing -On $true }
    #>
    [Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSShouldProcess', '', Justification = 'ShouldProcess is called on the calling script''s $PSCmdlet so its -WhatIf/-Confirm apply.')]
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory)]
        [System.Management.Automation.PSCmdlet]$Cmdlet,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$CheckId,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Target,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Desired,

        [Parameter(Mandatory)]
        [scriptblock]$GetState,

        [Parameter(Mandatory)]
        [scriptblock]$TestState,

        [Parameter(Mandatory)]
        [scriptblock]$SetState,

        [Parameter()]
        [switch]$SkipVerify
    )

    $result = [PSCustomObject]@{
        CheckId  = $CheckId
        Target   = $Target
        Status   = $null
        Desired  = $Desired
        Before   = $null
        After    = $null
        Message  = $null
        Evidence = $null
    }

    try {
        $before = & $GetState
        $result.Before = $before
    }
    catch {
        $result.Status = 'Failed'
        $result.Message = "Could not read current state: $(Get-RemediationErrorText -ErrorRecord $_)"
        return $result
    }

    # A comparison that throws (for example a nested property missing from
    # the tenant's response) means the state is not in the desired shape.
    $compliant = $false
    $script:RemediationComparedPaths = @()
    try { $compliant = [bool](& $TestState $before) }
    catch { Write-Verbose "State comparison failed, treating as not compliant: $($_.Exception.Message)" }

    # Record just the properties the comparison looked at, so the evidence is the
    # setting that changed and not the whole object the service returned.
    $comparedPaths = @($script:RemediationComparedPaths | Select-Object -Unique)
    if ($comparedPaths.Count -gt 0) {
        $result.Evidence = [ordered]@{
            Paths  = $comparedPaths
            Before = (Get-RemediationPropertySet -State $before -Path $comparedPaths)
            After  = $null
        }
    }

    if ($compliant) {
        $result.Status = 'AlreadyCompliant'
        $result.Message = 'No change needed.'
        return $result
    }

    if (-not $Cmdlet.ShouldProcess($Target, "Set to: $Desired")) {
        $result.Status = 'WhatIf'
        $result.Message = 'Change not applied (WhatIf or declined).'
        return $result
    }

    $enabledCustomization = $false
    try {
        $null = & $SetState $before
    }
    catch {
        $applyError = $_
        # Exchange Online refuses changes to default policies in a tenant that has never
        # been customized ("you first need to run the command: Enable-OrganizationCustomization").
        # It is a one-time, one-way tenant switch Microsoft requires before such a change, so
        # the step turns it on and tries once more. The result says so.
        if ($applyError.Exception.Message -match 'Enable-OrganizationCustomization' -and
            (Get-Command -Name Enable-OrganizationCustomization -ErrorAction SilentlyContinue)) {
            try {
                Enable-OrganizationCustomization -ErrorAction Stop
                $enabledCustomization = $true
                $null = & $SetState $before
                $applyError = $null
            }
            catch {
                $applyError = $_
            }
        }
        if ($null -ne $applyError) {
            $result.Status = 'Failed'
            $result.Message = "Apply failed: $(Get-RemediationErrorText -ErrorRecord $applyError)"
            if ($enabledCustomization) {
                $result.Message += ' Organization customization was just enabled for this tenant (required before default Exchange policies can be changed); Exchange can take up to an hour to accept such changes. Run this again later.'
            }
            return $result
        }
    }

    # Re-read and compare. Microsoft Graph and the policy services often return the old
    # value for a few seconds after accepting a change, so a re-read that is still not
    # compliant is repeated after each wait in Get-RemediationVerifyWait before the step
    # is reported as VerifyFailed. A re-read that throws is not retried.
    $verified = $false
    $waited = 0
    $waits = @(Get-RemediationVerifyWait)
    for ($attempt = 0; ; $attempt++) {
        try {
            $after = & $GetState
            $result.After = $after
            if ($null -ne $result.Evidence) {
                $result.Evidence.After = Get-RemediationPropertySet -State $after -Path $comparedPaths
            }
        }
        catch {
            $result.Status = 'VerifyFailed'
            $result.Message = "Applied, but could not re-read state: $(Get-RemediationErrorText -ErrorRecord $_)"
            return $result
        }

        try { $verified = [bool](& $TestState $after) }
        catch { Write-Verbose "Post-apply comparison failed: $($_.Exception.Message)" }

        if ($SkipVerify.IsPresent) { break }
        if ($verified) {
            # One read showing the change is not every copy of the directory showing it. A
            # change made straight after this one can be applied to a copy that has not
            # caught up, and then overwrite this one (seen live: T-0976). So the change has
            # to hold on two more reads before the step is done; a read that shows the old
            # value again sends the step back to waiting.
            $held = $true
            foreach ($confirmWait in @(Get-RemediationVerifyWait | Select-Object -First 2)) {
                if ($confirmWait -gt 0) { Start-Sleep -Seconds $confirmWait }
                $waited += $confirmWait
                $confirmed = $false
                try {
                    $recheck = & $GetState
                    $confirmed = [bool](& $TestState $recheck)
                }
                catch { Write-Verbose "Confirming re-read failed: $($_.Exception.Message)" }
                if (-not $confirmed) { $held = $false; break }
            }
            if ($held) { break }
            $verified = $false
        }
        if ($attempt -ge $waits.Count) { break }
        if ($waits[$attempt] -gt 0) { Start-Sleep -Seconds $waits[$attempt] }
        $waited += $waits[$attempt]
    }

    if ($SkipVerify.IsPresent -or $verified) {
        $result.Status = 'Applied'
        $result.Message = if ($SkipVerify.IsPresent) { 'Applied; verification skipped (change may take time to show).' }
                          else { 'Applied and verified.' }
        if ($enabledCustomization) {
            $result.Message += ' Organization customization was enabled first (one-time; required before default Exchange policies can be changed).'
        }
    }
    else {
        $result.Status = 'VerifyFailed'
        $result.Message = "Applied, but the re-read state is still not compliant$(if ($waited -gt 0) { " after $waited seconds" }). Changes can take a few minutes to replicate; re-run the assessment check to confirm."
    }
    $result
}

function Get-RemediationErrorText {
    <#
    .SYNOPSIS
        Returns an error's message with the service's own explanation added.
    .DESCRIPTION
        Microsoft Graph reports a refused request as "Response status code does not
        indicate success: BadRequest", and puts the reason (an error code and a
        sentence) in the response body, which PowerShell keeps in ErrorDetails. This
        returns both, so a failed step says why. The body is trimmed to its code and
        message, or to 400 characters when it is not the usual JSON shape.
    .PARAMETER ErrorRecord
        The error record caught from the failed call.
    .EXAMPLE
        try { ... } catch { Get-RemediationErrorText -ErrorRecord $_ }
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [System.Management.Automation.ErrorRecord]$ErrorRecord
    )

    $message = [string]$ErrorRecord.Exception.Message
    $details = $ErrorRecord.ErrorDetails
    if ($null -eq $details -or [string]::IsNullOrWhiteSpace([string]$details.Message)) { return $message }

    $body = [string]$details.Message
    $reason = ''
    # Invoke-MgGraphRequest puts the whole response there: the status line and headers,
    # then the JSON body. Only the body's error object explains the refusal.
    $json = if ($body -match '(?s)(\{\s*"error"\s*:.*\})\s*$') { $Matches[1] } else { $body }
    try {
        $parsed = $json | ConvertFrom-Json -ErrorAction Stop
        $graphError = if ($null -ne $parsed.PSObject.Properties['error']) { $parsed.error } else { $null }
        if ($null -ne $graphError) {
            $code = if ($null -ne $graphError.PSObject.Properties['code']) { [string]$graphError.code } else { '' }
            $text = if ($null -ne $graphError.PSObject.Properties['message']) { [string]$graphError.message } else { '' }
            $reason = (@($code, $text) | Where-Object { $_ }) -join ': '
        }
    }
    catch {
        $reason = ''
    }
    if (-not $reason) {
        $reason = ($body -replace '\s+', ' ').Trim()
        if ($reason.Length -gt 400) { $reason = $reason.Substring(0, 400) }
    }
    if (-not $reason -or $message.Contains($reason)) { return $message }
    "$message ($reason)"
}

function Get-RemediationVerifyWait {
    <#
    .SYNOPSIS
        Returns the waits, in seconds, between re-reads when verifying a change.
    .DESCRIPTION
        After a change is accepted, the step re-reads the state. When it still shows the
        old value the step waits and re-reads again, once per entry returned here, before
        it reports VerifyFailed. The default (3, 7, 15, 30) allows about a minute.
        Set the environment variable M365ASSESS_REMEDIATION_VERIFY_WAITS to a comma-separated
        list of seconds to change it; an empty list or 'none' re-reads once, with no wait.
    .EXAMPLE
        Get-RemediationVerifyWait
    #>
    [CmdletBinding()]
    [OutputType([int[]])]
    param()

    $configured = $env:M365ASSESS_REMEDIATION_VERIFY_WAITS
    if ($null -eq $configured) { return @(3, 7, 15, 30) }
    $waits = [System.Collections.Generic.List[int]]::new()
    foreach ($part in ([string]$configured -split ',')) {
        $seconds = 0
        if ([int]::TryParse($part.Trim(), [ref]$seconds) -and $seconds -ge 0) { $waits.Add($seconds) }
    }
    $waits.ToArray()
}

$script:FabricTenantSettingsUri = 'https://api.fabric.microsoft.com/v1/admin/tenantsettings'
# Fabric limits the tenant-settings calls to 25 a minute. A throttled call is
# retried after this many seconds, up to FabricRetryLimit attempts in total.
$script:FabricRetryDelaySeconds = 30
$script:FabricRetryLimit = 5

function Invoke-FabricAdminRequest {
    <#
    .SYNOPSIS
        Calls the Fabric admin API, waiting and retrying when Fabric throttles.
    .DESCRIPTION
        Wraps Invoke-PowerBIRestMethod. Fabric answers 429 once the tenant-settings
        limit (25 requests a minute) is reached; that call is retried after
        $script:FabricRetryDelaySeconds. Any other failure is thrown unchanged.
    .PARAMETER Url
        Absolute Fabric admin API URL.
    .PARAMETER Method
        HTTP method: Get or Post.
    .PARAMETER Body
        JSON request body, for Post.
    .EXAMPLE
        Invoke-FabricAdminRequest -Url 'https://api.fabric.microsoft.com/v1/admin/tenantsettings' -Method Get
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Url,

        [Parameter(Mandatory)]
        [ValidateSet('Get', 'Post')]
        [string]$Method,

        [Parameter()]
        [string]$Body
    )

    $request = @{ Url = $Url; Method = $Method; WarningAction = 'SilentlyContinue'; ErrorAction = 'Stop' }
    if ($Body) {
        $request['Body'] = $Body
        $request['ContentType'] = 'application/json'
    }
    for ($attempt = 1; ; $attempt++) {
        try {
            return Invoke-PowerBIRestMethod @request
        }
        catch {
            $throttled = $_.Exception.Message -match '(^|\D)429(\D|$)|Too Many Requests'
            if (-not $throttled -or $attempt -ge $script:FabricRetryLimit) { throw }
            Start-Sleep -Seconds $script:FabricRetryDelaySeconds
        }
    }
}

function Get-PowerBITenantSettingState {
    <#
    .SYNOPSIS
        Returns one Power BI / Fabric tenant setting object.
    .DESCRIPTION
        Reads the Fabric admin API tenant-settings list, the endpoint the Power BI
        collector reads, following its paging until the named setting is found.
        Throws when the setting is not in the list.
    .PARAMETER SettingName
        Fabric tenant setting name (e.g. 'PublishToWeb').
    .EXAMPLE
        Get-PowerBITenantSettingState -SettingName 'PublishToWeb'
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$SettingName
    )

    # Fabric pages the list (continuationUri). The legacy Power BI path
    # (admin/tenantSettings) returns 404 on tenants that only expose the Fabric
    # admin surface, so this reads the endpoint the collector reads.
    $nextUri = $script:FabricTenantSettingsUri
    $pageCount = 0
    while ($nextUri -and $pageCount -lt 100) {
        $pageCount++
        $page = Invoke-FabricAdminRequest -Url $nextUri -Method Get | ConvertFrom-Json
        $pageSettings = if ($page.PSObject.Properties['value']) { $page.value }
                        elseif ($page.PSObject.Properties['tenantSettings']) { $page.tenantSettings }
                        else { @() }
        $setting = @($pageSettings) | Where-Object { $_.settingName -eq $SettingName } | Select-Object -First 1
        if ($null -ne $setting) { return $setting }
        $nextUri = if ($page.PSObject.Properties['continuationUri']) { [string]$page.continuationUri } else { '' }
    }
    throw "Tenant setting '$SettingName' was not returned by $script:FabricTenantSettingsUri. List the names with ((Invoke-PowerBIRestMethod -Url '$script:FabricTenantSettingsUri' -Method Get | ConvertFrom-Json).value.settingName) and re-run with -SettingName."
}

function Set-PowerBITenantSettingState {
    <#
    .SYNOPSIS
        Updates one Power BI / Fabric tenant setting.
    .DESCRIPTION
        Calls the Fabric admin API Tenants - Update Tenant Setting
        (POST /v1/admin/tenantsettings/{name}/update). The caller's
        Invoke-RemediationStep owns ShouldProcess. Only the enabled flag
        is changed unless a security group list is supplied, so an existing
        group scoping is kept when the setting stays enabled.
    .PARAMETER SettingName
        Fabric tenant setting name.
    .PARAMETER Enabled
        Desired enabled state.
    .PARAMETER EnabledSecurityGroupIds
        Optional Entra security group object IDs to scope an enabled setting to.
    .EXAMPLE
        Set-PowerBITenantSettingState -SettingName 'PublishToWeb' -Enabled $false
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$SettingName,

        [Parameter(Mandatory)]
        [bool]$Enabled,

        [Parameter()]
        [string[]]$EnabledSecurityGroupIds = @()
    )

    $body = @{ enabled = $Enabled }
    if ($Enabled -and $EnabledSecurityGroupIds.Count -gt 0) {
        $body['enabledSecurityGroups'] = @($EnabledSecurityGroupIds | ForEach-Object { @{ graphId = $_ } })
    }
    $url = "$script:FabricTenantSettingsUri/$SettingName/update"
    try {
        Invoke-FabricAdminRequest -Url $url -Method Post -Body ($body | ConvertTo-Json -Depth 5) | Out-Null
    }
    catch {
        # Changing a Fabric tenant setting app-only is its own per-tenant switch, separate
        # from the read-only one the assessment needs. Say which, instead of a bare 403.
        if ($_.Exception.Message -match '(^|\D)(401|403)(\D|$)|Forbidden|Unauthorized') {
            throw "Fabric refused the change to '$SettingName' ($($_.Exception.Message)). An app registration can change tenant settings only after a Fabric administrator turns on 'Service principals can access admin APIs used for updates' in the Fabric admin portal for a security group that contains the app. If this app can change other Fabric tenant settings, Fabric does not let an app change this one: a Fabric administrator must change it in the Fabric admin portal. See docs/user/POWER-BI-SETUP.md."
        }
        throw
    }
}

function Get-PowerBITenantSettingGroupId {
    <#
    .SYNOPSIS
        Returns the security group object IDs a Fabric tenant setting is enabled for.
    .DESCRIPTION
        Fabric leaves enabledSecurityGroups off a setting that applies to the entire
        organization, so the property is read only when present.
    .PARAMETER State
        Tenant setting object from Get-PowerBITenantSettingState.
    .EXAMPLE
        Get-PowerBITenantSettingGroupId -State $state
    #>
    [CmdletBinding()]
    [OutputType([string[]])]
    param(
        [Parameter(Mandatory)]
        [AllowNull()]
        [object]$State
    )

    if ($null -eq $State -or -not $State.PSObject.Properties['enabledSecurityGroups']) { return @() }
    @($State.enabledSecurityGroups | Where-Object { $_ } | ForEach-Object { [string]$_.graphId } | Where-Object { $_ })
}

function Test-PowerBITenantSettingRestricted {
    <#
    .SYNOPSIS
        Tests whether a Fabric tenant setting is restricted the way CIS accepts.
    .DESCRIPTION
        CIS treats a setting as restricted when it is disabled, or enabled only for
        specific security groups. With -AllowedSecurityGroupId the setting must be
        enabled for those groups and no others. -RequiredProperty adds conditions
        on the setting's properties that must hold while it is enabled (for example
        'Publish to web' must not allow new embed codes).
    .PARAMETER State
        Tenant setting object from Get-PowerBITenantSettingState.
    .PARAMETER AllowedSecurityGroupId
        Entra security group object IDs the setting may be enabled for.
    .PARAMETER RequiredProperty
        Property name to required value, checked only while the setting is enabled.
    .EXAMPLE
        Test-PowerBITenantSettingRestricted -State $state
    .EXAMPLE
        Test-PowerBITenantSettingRestricted -State $state -RequiredProperty @{ CreateP2w = 'false' }
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter(Mandatory)]
        [AllowNull()]
        [object]$State,

        [Parameter()]
        [AllowNull()]
        [string[]]$AllowedSecurityGroupId = @(),

        [Parameter()]
        [hashtable]$RequiredProperty = @{}
    )

    if ($null -eq $State) { return $false }
    $allowed = @($AllowedSecurityGroupId | Where-Object { $_ })
    $current = @(Get-PowerBITenantSettingGroupId -State $State)
    $enabled = $State.enabled -eq $true

    if ($allowed.Count -gt 0) {
        if (-not $enabled -or $current.Count -eq 0) { return $false }
        if (@($current | Where-Object { $allowed -notcontains $_ }).Count -gt 0) { return $false }
    }
    elseif (-not $enabled) {
        return $true
    }
    elseif ($current.Count -eq 0) {
        return $false
    }

    foreach ($name in $RequiredProperty.Keys) {
        $property = $null
        if ($State.PSObject.Properties['properties']) {
            $property = @($State.properties | Where-Object { $_.name -eq $name }) | Select-Object -First 1
        }
        if ($null -eq $property -or [string]$property.value -ne [string]$RequiredProperty[$name]) { return $false }
    }
    $true
}

function Get-RemediationGraphObject {
    <#
    .SYNOPSIS
        GETs a Microsoft Graph resource as a hashtable.
    .PARAMETER Uri
        Relative Graph URI including the version segment, e.g. '/v1.0/policies/authorizationPolicy'.
    .EXAMPLE
        Get-RemediationGraphObject -Uri '/beta/admin/forms/settings'
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Uri
    )

    Invoke-MgGraphRequest -Method GET -Uri $Uri -OutputType HashTable -ErrorAction Stop
}

function Set-RemediationGraphObject {
    <#
    .SYNOPSIS
        Writes a JSON body to a Microsoft Graph resource (PATCH by default).
    .PARAMETER Uri
        Relative Graph URI including the version segment.
    .PARAMETER Body
        Properties to send. Nested hashtables are serialized as JSON objects.
    .PARAMETER Method
        PATCH (default), POST, or PUT.
    .EXAMPLE
        Set-RemediationGraphObject -Uri '/beta/admin/forms/settings' -Body @{ isInOrgFormsPhishingScanEnabled = $true }
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Uri,

        [Parameter(Mandatory)]
        [hashtable]$Body,

        [Parameter()]
        [ValidateSet('PATCH', 'POST', 'PUT')]
        [string]$Method = 'PATCH'
    )

    Invoke-MgGraphRequest -Method $Method -Uri $Uri -Body ($Body | ConvertTo-Json -Depth 20) -ContentType 'application/json' -ErrorAction Stop
}

function Get-RemediationPropertyValue {
    <#
    .SYNOPSIS
        Reads one property from a state object by dotted path.
    .PARAMETER State
        Object (hashtable or PSObject) to read.
    .PARAMETER Path
        Property name, or a dotted path into nested hashtables / objects.
    .EXAMPLE
        Get-RemediationPropertyValue -State $policy -Path 'defaultUserRolePermissions.allowedToCreateApps'
    #>
    [CmdletBinding()]
    [OutputType([object])]
    param(
        [Parameter()]
        [object]$State,

        [Parameter(Mandatory)]
        [string]$Path
    )

    $value = $State
    foreach ($segment in $Path.Split('.')) {
        if ($null -eq $value) { break }
        if ($value -is [System.Collections.IDictionary]) { $value = $value[$segment] }
        else { $value = $value.$segment }
    }
    $value
}

function Get-RemediationPropertySet {
    <#
    .SYNOPSIS
        Reads the named properties from a state object into an ordered table.
    .DESCRIPTION
        Used to record remediation evidence: the before and after values of
        exactly the properties a step compared.
    .PARAMETER State
        Object (hashtable or PSObject) to read. $null yields $null.
    .PARAMETER Path
        Property paths to read.
    .EXAMPLE
        Get-RemediationPropertySet -State (Get-OrganizationConfig) -Path 'MailTipsAllTipsEnabled'
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter()]
        [object]$State,

        [Parameter(Mandatory)]
        [string[]]$Path
    )

    if ($null -eq $State) { return $null }
    $set = [ordered]@{}
    foreach ($item in ($Path | Sort-Object)) {
        $set[$item] = Get-RemediationPropertyValue -State $State -Path $item
    }
    $set
}

function Test-RemediationProperty {
    <#
    .SYNOPSIS
        Returns $true when every expected property on an object has the expected value.
    .DESCRIPTION
        Keys may be dotted paths into nested hashtables / objects
        ('defaultUserRolePermissions.allowedToCreateApps'). Array values are
        compared as unordered sets. String comparison is case-insensitive.
    .PARAMETER State
        Object (hashtable or PSObject) to inspect.
    .PARAMETER Expected
        Map of property path to expected value.
    .EXAMPLE
        Test-RemediationProperty -State $s -Expected @{ isInOrgFormsPhishingScanEnabled = $true }
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter()]
        [object]$State,

        [Parameter(Mandatory)]
        [hashtable]$Expected
    )

    $script:RemediationComparedPaths = @($script:RemediationComparedPaths) + @($Expected.Keys)
    if ($null -eq $State) { return $false }
    foreach ($path in $Expected.Keys) {
        $value = Get-RemediationPropertyValue -State $State -Path $path
        $want = $Expected[$path]
        if ($want -is [array]) {
            $have = @($value | ForEach-Object { "$_" } | Sort-Object)
            $need = @($want | ForEach-Object { "$_" } | Sort-Object)
            if (($have -join "`n") -ne ($need -join "`n")) { return $false }
        }
        elseif ($null -eq $want) {
            if ($null -ne $value) { return $false }
        }
        elseif ($null -eq $value) {
            return $false
        }
        elseif ($want -is [bool]) {
            if ($value -isnot [bool] -or $value -ne $want) { return $false }
        }
        elseif ("$value" -ne "$want") {
            return $false
        }
    }
    $true
}

function Get-RemediationCaPolicy {
    <#
    .SYNOPSIS
        Returns the Conditional Access policy with the given display name, or $null.
    .PARAMETER DisplayName
        Exact display name of the policy.
    .EXAMPLE
        Get-RemediationCaPolicy -DisplayName 'M365-Assess - Require MFA for admins'
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$DisplayName
    )

    $escaped = $DisplayName.Replace("'", "''")
    $uri = "/v1.0/identity/conditionalAccess/policies?`$filter=displayName eq '$escaped'"
    $read = {
        $response = Invoke-MgGraphRequest -Method GET -Uri $uri -OutputType HashTable -ErrorAction Stop
        @($response['value']) | Where-Object { $null -ne $_ -and $_['displayName'] -eq $DisplayName } | Select-Object -First 1
    }
    $policy = & $read
    # Graph can leave a policy out of this list for a few seconds after it is created, and
    # it does not refuse a second policy with the same name. A run that follows a create too
    # closely would add a duplicate (seen live, T-0976), so "not found" is checked again
    # after the first two verify waits before it is believed.
    foreach ($wait in @(Get-RemediationVerifyWait | Select-Object -First 2)) {
        if ($null -ne $policy) { break }
        if ($wait -gt 0) { Start-Sleep -Seconds $wait }
        $policy = & $read
    }
    $policy
}

function Set-RemediationCaPolicy {
    <#
    .SYNOPSIS
        Creates a Conditional Access policy, or updates the existing one with the same display name.
    .PARAMETER Existing
        The current policy (from Get-RemediationCaPolicy), or $null to create.
    .PARAMETER Policy
        Full policy body (displayName, state, conditions, grantControls / sessionControls).
    .EXAMPLE
        Set-RemediationCaPolicy -Existing $current -Policy $policy
    #>
    [CmdletBinding()]
    param(
        [Parameter()]
        [object]$Existing,

        [Parameter(Mandatory)]
        [hashtable]$Policy
    )

    $json = $Policy | ConvertTo-Json -Depth 20
    if ($null -eq $Existing) {
        Invoke-MgGraphRequest -Method POST -Uri '/v1.0/identity/conditionalAccess/policies' -Body $json -ContentType 'application/json' -ErrorAction Stop | Out-Null
    }
    else {
        Invoke-MgGraphRequest -Method PATCH -Uri "/v1.0/identity/conditionalAccess/policies/$($Existing['id'])" -Body $json -ContentType 'application/json' -ErrorAction Stop | Out-Null
    }
}

function Test-RemediationCaPolicy {
    <#
    .SYNOPSIS
        Returns $true when a Conditional Access policy exists with the wanted state and settings.
    .DESCRIPTION
        Compares the state, then every leaf value of the desired policy's
        conditions, grantControls, and sessionControls (arrays as sets).
    .PARAMETER State
        Current policy (hashtable) or $null.
    .PARAMETER Policy
        Desired policy body.
    .EXAMPLE
        Test-RemediationCaPolicy -State $current -Policy $policy
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter()]
        [object]$State,

        [Parameter(Mandatory)]
        [hashtable]$Policy
    )

    if ($null -eq $State) { return $false }
    $expected = @{ state = $Policy['state'] }
    $stack = [System.Collections.Generic.Stack[object]]::new()
    foreach ($root in @('conditions', 'grantControls', 'sessionControls')) {
        if ($Policy[$root] -is [System.Collections.IDictionary]) { $stack.Push(@($root, $Policy[$root])) }
    }
    while ($stack.Count -gt 0) {
        $item = $stack.Pop()
        foreach ($key in $item[1].Keys) {
            $value = $item[1][$key]
            $path = "$($item[0]).$key"
            if ($value -is [System.Collections.IDictionary]) { $stack.Push(@($path, $value)) }
            else { $expected[$path] = $value }
        }
    }
    Test-RemediationProperty -State $State -Expected $expected
}

function Get-RemediationPimRule {
    <#
    .SYNOPSIS
        Returns one PIM role management policy rule for a directory role.
    .PARAMETER RoleDefinitionId
        Entra role template / definition ID.
    .PARAMETER RuleId
        Rule ID, e.g. 'Expiration_EndUser_Assignment' or 'Approval_EndUser_Assignment'.
    .EXAMPLE
        Get-RemediationPimRule -RoleDefinitionId '62e90394-69f5-4237-9190-012177145e10' -RuleId 'Enablement_EndUser_Assignment'
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$RoleDefinitionId,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$RuleId
    )

    $filter = "scopeId eq '/' and scopeType eq 'DirectoryRole' and roleDefinitionId eq '$RoleDefinitionId'"
    $assignment = @((Invoke-MgGraphRequest -Method GET -Uri "/v1.0/policies/roleManagementPolicyAssignments?`$filter=$filter" -OutputType HashTable -ErrorAction Stop)['value']) | Select-Object -First 1
    if ($null -eq $assignment) {
        throw "No PIM policy assignment found for role $RoleDefinitionId. PIM requires Entra ID P2."
    }
    $rule = Invoke-MgGraphRequest -Method GET -Uri "/v1.0/policies/roleManagementPolicies/$($assignment['policyId'])/rules/$RuleId" -OutputType HashTable -ErrorAction Stop
    $rule['policyId'] = $assignment['policyId']
    $rule
}

function Set-RemediationPimRule {
    <#
    .SYNOPSIS
        Replaces one PIM role management policy rule.
    .PARAMETER Current
        The rule as returned by Get-RemediationPimRule (supplies policyId, id, and @odata.type).
    .PARAMETER Changes
        Properties to set on the rule (merged over the current rule).
    .EXAMPLE
        Set-RemediationPimRule -Current $rule -Changes @{ maximumDuration = 'PT4H' }
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [hashtable]$Current,

        [Parameter(Mandatory)]
        [hashtable]$Changes
    )

    $body = @{}
    foreach ($key in $Current.Keys) {
        if ($key -notin @('policyId', '@odata.context')) { $body[$key] = $Current[$key] }
    }
    foreach ($key in $Changes.Keys) { $body[$key] = $Changes[$key] }
    Invoke-MgGraphRequest -Method PATCH -Uri "/v1.0/policies/roleManagementPolicies/$($Current['policyId'])/rules/$($Current['id'])" -Body ($body | ConvertTo-Json -Depth 20) -ContentType 'application/json' -ErrorAction Stop | Out-Null
}

function Get-RemediationDirectorySetting {
    <#
    .SYNOPSIS
        Returns the tenant directory setting created from a template as a name/value hashtable, or $null.
    .PARAMETER TemplateId
        Directory setting template ID (e.g. Password Rule Settings 5cf42378-d67d-4f36-ba46-e8b86229381d).
    .EXAMPLE
        Get-RemediationDirectorySetting -TemplateId '5cf42378-d67d-4f36-ba46-e8b86229381d'
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$TemplateId
    )

    $setting = @((Invoke-MgGraphRequest -Method GET -Uri '/v1.0/groupSettings' -OutputType HashTable -ErrorAction Stop)['value']) |
        Where-Object { $null -ne $_ -and $_['templateId'] -eq $TemplateId } | Select-Object -First 1
    if ($null -eq $setting) { return $null }
    $values = @{ '_id' = $setting['id'] }
    foreach ($pair in @($setting['values'])) { $values[$pair['name']] = $pair['value'] }
    $values
}

function Set-RemediationDirectorySetting {
    <#
    .SYNOPSIS
        Updates values on a tenant directory setting, creating it from its template if needed.
    .DESCRIPTION
        When the setting does not exist yet it is created with the template's
        default values, overridden by -Values.
    .PARAMETER TemplateId
        Directory setting template ID.
    .PARAMETER Values
        Setting name to string value.
    .EXAMPLE
        Set-RemediationDirectorySetting -TemplateId '5cf42378-d67d-4f36-ba46-e8b86229381d' -Values @{ LockoutThreshold = '10' }
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$TemplateId,

        [Parameter(Mandatory)]
        [hashtable]$Values
    )

    $current = Get-RemediationDirectorySetting -TemplateId $TemplateId
    if ($null -eq $current) {
        $template = Invoke-MgGraphRequest -Method GET -Uri "/v1.0/groupSettingTemplates/$TemplateId" -OutputType HashTable -ErrorAction Stop
        $merged = @{}
        foreach ($v in @($template['values'])) { $merged[$v['name']] = "$($v['defaultValue'])" }
        foreach ($k in $Values.Keys) { $merged[$k] = "$($Values[$k])" }
        $body = @{ templateId = $TemplateId; values = @($merged.Keys | ForEach-Object { @{ name = $_; value = $merged[$_] } }) }
        Invoke-MgGraphRequest -Method POST -Uri '/v1.0/groupSettings' -Body ($body | ConvertTo-Json -Depth 5) -ContentType 'application/json' -ErrorAction Stop | Out-Null
    }
    else {
        $merged = @{}
        foreach ($k in $current.Keys) { if ($k -ne '_id') { $merged[$k] = "$($current[$k])" } }
        foreach ($k in $Values.Keys) { $merged[$k] = "$($Values[$k])" }
        $body = @{ values = @($merged.Keys | ForEach-Object { @{ name = $_; value = $merged[$_] } }) }
        Invoke-MgGraphRequest -Method PATCH -Uri "/v1.0/groupSettings/$($current['_id'])" -Body ($body | ConvertTo-Json -Depth 5) -ContentType 'application/json' -ErrorAction Stop | Out-Null
    }
}

function Get-RemediationApplication {
    <#
    .SYNOPSIS
        Returns app registrations (all, or the listed object IDs) as hashtables.
    .PARAMETER ObjectId
        Application object IDs. Omit to page through every app registration.
    .EXAMPLE
        Get-RemediationApplication -ObjectId '00000000-0000-0000-0000-000000000001'
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter()]
        [string[]]$ObjectId
    )

    $select = 'id,appId,displayName,signInAudience,web,spa,publicClient,passwordCredentials,keyCredentials'
    $ids = @($ObjectId | Where-Object { $_ })
    if ($ids.Count -gt 0) {
        foreach ($id in $ids) {
            Invoke-MgGraphRequest -Method GET -Uri "/v1.0/applications/$id`?`$select=$select" -OutputType HashTable -ErrorAction Stop
        }
        return
    }
    $uri = "/v1.0/applications?`$select=$select&`$top=999"
    while ($uri) {
        $page = Invoke-MgGraphRequest -Method GET -Uri $uri -OutputType HashTable -ErrorAction Stop
        @($page['value']) | Where-Object { $null -ne $_ }
        $uri = $page['@odata.nextLink']
    }
}

function Remove-RemediationAppCredential {
    <#
    .SYNOPSIS
        Removes client secrets and/or certificates from an app registration or service principal.
    .DESCRIPTION
        Secrets are removed with removePassword (one call per key). Certificates
        are removed by writing back keyCredentials without them, which needs no
        proof-of-possession token.
    .PARAMETER ObjectId
        Object ID of the application (or service principal with -ServicePrincipal).
    .PARAMETER SecretKeyId
        keyIds of client secrets to remove.
    .PARAMETER CertificateKeyId
        keyIds of certificates to remove.
    .PARAMETER ServicePrincipal
        Target a service principal instead of an application.
    .EXAMPLE
        Remove-RemediationAppCredential -ObjectId $app['id'] -SecretKeyId $keyId
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$ObjectId,

        [Parameter()]
        [string[]]$SecretKeyId = @(),

        [Parameter()]
        [string[]]$CertificateKeyId = @(),

        [Parameter()]
        [switch]$ServicePrincipal
    )

    $collection = if ($ServicePrincipal.IsPresent) { 'servicePrincipals' } else { 'applications' }
    foreach ($keyId in @($SecretKeyId | Where-Object { $_ })) {
        Invoke-MgGraphRequest -Method POST -Uri "/v1.0/$collection/$ObjectId/removePassword" -Body (@{ keyId = $keyId } | ConvertTo-Json) -ContentType 'application/json' -ErrorAction Stop | Out-Null
    }
    $certs = @($CertificateKeyId | Where-Object { $_ })
    if ($certs.Count -gt 0) {
        $current = Invoke-MgGraphRequest -Method GET -Uri "/v1.0/$collection/$ObjectId`?`$select=keyCredentials" -OutputType HashTable -ErrorAction Stop
        $keep = @($current['keyCredentials'] | Where-Object { $null -ne $_ -and $certs -notcontains "$($_['keyId'])" })
        Invoke-MgGraphRequest -Method PATCH -Uri "/v1.0/$collection/$ObjectId" -Body (@{ keyCredentials = $keep } | ConvertTo-Json -Depth 10) -ContentType 'application/json' -ErrorAction Stop | Out-Null
    }
}
