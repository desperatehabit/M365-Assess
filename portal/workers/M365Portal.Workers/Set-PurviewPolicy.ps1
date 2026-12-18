# Set-PurviewPolicy.ps1 - EPIC-030 Purview write worker (T-0999).
#
# The BFF queues every Purview change (DLP policy, sensitivity label, label publishing
# policy, sensitive information type, retention policy, compliance-template deploy) as a
# `remediation` apply job whose payload carries the area, the action, the target id and
# the desired settings. set-purview-policy.ps1 signs in to Security & Compliance
# PowerShell with the operator credential and the tenant's initial domain, and these
# functions turn the request into the matching IPPS cmdlet calls:
#
#   dlp        New-DlpCompliancePolicy / Set-DlpCompliancePolicy / Remove-DlpCompliancePolicy
#   label      New-Label / Set-Label / Remove-Label
#              publish: Set-LabelPolicy -AddLabels, or New-LabelPolicy
#   sit        New-DlpSensitiveInformationType / Set-DlpSensitiveInformationType /
#              Remove-DlpSensitiveInformationType
#   retention  New-RetentionCompliancePolicy (+ New-RetentionComplianceRule) /
#              Set-RetentionCompliancePolicy (+ Set-/New-RetentionComplianceRule) /
#              Remove-RetentionCompliancePolicy
#
# A template deploy (action 'deploy') is a create with the template's settings. A dry
# run builds the same steps and reads what it needs to, but calls no write cmdlet, and
# reports applied = $false. A setting the cmdlets cannot change throws instead of being
# skipped, so the job fails rather than reporting a change that did not happen.

$script:PurviewWriteAreas = @('dlp', 'label', 'sit', 'retention')
$script:PurviewWriteActions = @('create', 'edit', 'enable', 'disable', 'delete', 'publish', 'deploy')

function Read-PurviewWriteJob {
    <#
    .SYNOPSIS
        Parses the remediation job envelope the BFF wrote for a Purview change.
    .DESCRIPTION
        Returns the envelope ids (for the result envelope) and the change request: area,
        action, target id and name, desired settings, the before state, the dry-run flag
        and the plan and change ids. Throws on an unsupported area or action.
    .PARAMETER Path
        Path to the job envelope JSON.
    .EXAMPLE
        $job = Read-PurviewWriteJob -Path './remediation/tenant-a/job-1/job.json'
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Path
    )

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw "Purview write job file not found: $Path"
    }
    $job = Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json -AsHashtable
    if ($job['schemaVersion'] -ne 'v1') {
        throw "Purview write job has unsupported schemaVersion: $($job['schemaVersion'])"
    }
    foreach ($required in @('jobId', 'tenantId', 'runId', 'requestId', 'correlationId')) {
        if ([string]::IsNullOrWhiteSpace([string]$job[$required])) {
            throw "Purview write job is missing required field: $required"
        }
    }
    $payload = $job['payload']
    if ($payload -isnot [System.Collections.IDictionary]) {
        throw 'Purview write job has no payload'
    }

    $request = ConvertTo-PurviewWriteRequest -Payload $payload
    return @{
        JobId         = [string]$job['jobId']
        TenantId      = [string]$job['tenantId']
        RunId         = [string]$job['runId']
        RequestId     = [string]$job['requestId']
        CorrelationId = [string]$job['correlationId']
        Request       = $request
    }
}

function ConvertTo-PurviewWriteRequest {
    <#
    .SYNOPSIS
        Normalises a job payload into the change request Get-PurviewWriteStep reads.
    .PARAMETER Payload
        The job envelope's payload (a dictionary).
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter(Mandatory)]
        [System.Collections.IDictionary]$Payload
    )

    $area = ([string]$Payload['area']).Trim().ToLowerInvariant()
    if ($area -notin $script:PurviewWriteAreas) {
        throw "Purview write job has unsupported area '$area' (code: purview.write_unsupported)"
    }
    $action = ([string]$Payload['action']).Trim().ToLowerInvariant()
    if ($action -notin $script:PurviewWriteActions) {
        throw "Purview write job has unsupported action '$action' for area '$area' (code: purview.write_unsupported)"
    }

    $settings = @{}
    if ($Payload['settings'] -is [System.Collections.IDictionary]) { $settings = $Payload['settings'] }
    $before = $null
    if ($Payload['before'] -is [System.Collections.IDictionary]) { $before = $Payload['before'] }

    # A dry run must be asked for explicitly; anything else is a real write.
    $dryRun = $Payload['dryRun'] -eq $true

    return @{
        Area                 = $area
        Action               = $action
        PolicyId             = [string]$Payload['policyId']
        PolicyName           = [string]$Payload['policyName']
        Settings             = $settings
        Before               = $before
        DryRun               = $dryRun
        PlanId               = [string]$Payload['planId']
        ChangeId             = [string]$Payload['changeId']
        Actor                = [string]$Payload['actor']
        PublishingPolicyId   = [string]$Payload['publishingPolicyId']
        PublishingPolicyName = [string]$Payload['publishingPolicyName']
    }
}

function New-PurviewWriteStep {
    <#
    .SYNOPSIS
        One cmdlet call in a Purview change.
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param(
        [Parameter(Mandatory)]
        [string]$Cmdlet,

        [Parameter(Mandatory)]
        [System.Collections.IDictionary]$Parameters,

        [Parameter(Mandatory)]
        [string]$Summary
    )

    return [pscustomobject]@{
        Cmdlet     = $Cmdlet
        Parameters = $Parameters
        Summary    = $Summary
    }
}

function Test-PurviewSettingPresent {
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [AllowNull()]
        [System.Collections.IDictionary]$Settings,

        [Parameter(Mandatory)]
        [string]$Name
    )

    return ($null -ne $Settings) -and $Settings.Contains($Name) -and ($null -ne $Settings[$Name])
}

function Test-PurviewSettingChanged {
    <#
    .SYNOPSIS
        True when the desired value is present and differs from the before state.
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [AllowNull()]
        [System.Collections.IDictionary]$Settings,

        [AllowNull()]
        [System.Collections.IDictionary]$Before,

        [Parameter(Mandatory)]
        [string]$Name
    )

    if (-not (Test-PurviewSettingPresent -Settings $Settings -Name $Name)) { return $false }
    if ($null -eq $Before -or -not $Before.Contains($Name)) { return $true }
    $desired = ConvertTo-Json -InputObject $Settings[$Name] -Depth 6 -Compress
    $current = ConvertTo-Json -InputObject $Before[$Name] -Depth 6 -Compress
    return $desired -ne $current
}

function Get-PurviewLocationList {
    [CmdletBinding()]
    [OutputType([string[]])]
    param(
        [AllowNull()]
        [object]$Value
    )

    $list = [System.Collections.Generic.List[string]]::new()
    foreach ($item in @($Value)) {
        $text = ([string]$item).Trim()
        if ($text.Length -gt 0 -and -not $list.Contains($text)) { $list.Add($text) }
    }
    return $list.ToArray()
}

function Resolve-PurviewLocationParameter {
    <#
    .SYNOPSIS
        Maps a portal location name (Exchange, SharePoint, OneDrive, Teams) to the cmdlet
        parameter base names for an area. Throws for a location the area cannot target.
    #>
    [CmdletBinding()]
    [OutputType([string[]])]
    param(
        [Parameter(Mandatory)]
        [ValidateSet('dlp', 'retention')]
        [string]$Area,

        [Parameter(Mandatory)]
        [string]$Location
    )

    $key = $Location.Trim().ToLowerInvariant()
    $map = if ($Area -eq 'dlp') {
        @{
            exchange   = @('ExchangeLocation')
            sharepoint = @('SharePointLocation')
            onedrive   = @('OneDriveLocation')
            teams      = @('TeamsLocation')
        }
    }
    else {
        @{
            exchange   = @('ExchangeLocation')
            sharepoint = @('SharePointLocation')
            onedrive   = @('OneDriveLocation')
            teams      = @('TeamsChannelLocation', 'TeamsChatLocation')
        }
    }
    if (-not $map.ContainsKey($key)) {
        throw "Location '$Location' cannot be set on a $Area policy from the portal (supported: Exchange, SharePoint, OneDrive, Teams) (code: purview.write_unsupported)"
    }
    return $map[$key]
}

function Get-PurviewLocationChangeParameter {
    <#
    .SYNOPSIS
        Add/Remove location parameters for a Set-* cmdlet, from the before and desired lists.
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter(Mandatory)]
        [ValidateSet('dlp', 'retention')]
        [string]$Area,

        [AllowNull()]
        [object]$Before,

        [AllowNull()]
        [object]$Desired
    )

    $current = @(Get-PurviewLocationList -Value $Before | ForEach-Object { $_.ToLowerInvariant() })
    $wanted = @(Get-PurviewLocationList -Value $Desired)
    $wantedKeys = @($wanted | ForEach-Object { $_.ToLowerInvariant() })
    $params = [ordered]@{}
    foreach ($location in $wanted) {
        if ($current -notcontains $location.ToLowerInvariant()) {
            foreach ($name in (Resolve-PurviewLocationParameter -Area $Area -Location $location)) {
                $params["Add$name"] = 'All'
            }
        }
    }
    foreach ($location in @(Get-PurviewLocationList -Value $Before)) {
        if ($wantedKeys -notcontains $location.ToLowerInvariant()) {
            foreach ($name in (Resolve-PurviewLocationParameter -Area $Area -Location $location)) {
                $params["Remove$name"] = 'All'
            }
        }
    }
    return $params
}

function Get-PurviewTargetIdentity {
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [hashtable]$Request
    )

    $identity = $Request.PolicyId
    if ([string]::IsNullOrWhiteSpace($identity)) { $identity = $Request.PolicyName }
    if ([string]::IsNullOrWhiteSpace($identity)) {
        throw "A $($Request.Area) $($Request.Action) needs the target's id (code: purview.write_invalid)"
    }
    return $identity.Trim()
}

function Get-PurviewDesiredName {
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [hashtable]$Request
    )

    $name = ''
    if (Test-PurviewSettingPresent -Settings $Request.Settings -Name 'name') { $name = [string]$Request.Settings['name'] }
    if ([string]::IsNullOrWhiteSpace($name)) { $name = $Request.PolicyName }
    if ([string]::IsNullOrWhiteSpace($name)) {
        throw "A $($Request.Area) create needs a name (code: purview.write_invalid)"
    }
    return $name.Trim()
}

function Resolve-PurviewDlpMode {
    <#
    .SYNOPSIS
        The DLP -Mode for a request: an explicit settings.mode, else Enable/Disable from
        the action or settings.enabled. Returns '' when nothing asks for a mode change.
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [hashtable]$Request,

        [switch]$Create
    )

    $modes = @('Enable', 'Disable', 'TestWithNotifications', 'TestWithoutNotifications')
    if (Test-PurviewSettingPresent -Settings $Request.Settings -Name 'mode') {
        $requested = [string]$Request.Settings['mode']
        $match = $modes | Where-Object { $_ -ieq $requested } | Select-Object -First 1
        if (-not $match) {
            throw "DLP mode '$requested' is not one of $($modes -join ', ') (code: purview.write_invalid)"
        }
        return $match
    }
    if ($Request.Action -eq 'enable') { return 'Enable' }
    if ($Request.Action -eq 'disable') { return 'Disable' }
    if (Test-PurviewSettingPresent -Settings $Request.Settings -Name 'enabled') {
        if ($Create -or (Test-PurviewSettingChanged -Settings $Request.Settings -Before $Request.Before -Name 'enabled')) {
            if ($Request.Settings['enabled'] -eq $true) { return 'Enable' }
            return 'Disable'
        }
    }
    if ($Create) { return 'Enable' }
    return ''
}

function Get-PurviewDlpWriteStep {
    <#
    .SYNOPSIS
        Cmdlet steps for a DLP policy create, edit, enable, disable or delete.
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [Parameter(Mandatory)]
        [hashtable]$Request
    )

    $steps = [System.Collections.Generic.List[object]]::new()
    switch ($Request.Action) {
        { $_ -in @('create', 'deploy') } {
            $name = Get-PurviewDesiredName -Request $Request
            $params = [ordered]@{ Name = $name; Mode = (Resolve-PurviewDlpMode -Request $Request -Create) }
            foreach ($location in @(Get-PurviewLocationList -Value $Request.Settings['locations'])) {
                foreach ($param in (Resolve-PurviewLocationParameter -Area 'dlp' -Location $location)) {
                    $params[$param] = 'All'
                }
            }
            if (Test-PurviewSettingPresent -Settings $Request.Settings -Name 'comment') {
                $params['Comment'] = [string]$Request.Settings['comment']
            }
            $steps.Add((New-PurviewWriteStep -Cmdlet 'New-DlpCompliancePolicy' -Parameters $params -Summary "Create DLP policy '$name'"))
        }
        'delete' {
            $identity = Get-PurviewTargetIdentity -Request $Request
            $steps.Add((New-PurviewWriteStep -Cmdlet 'Remove-DlpCompliancePolicy' -Parameters ([ordered]@{ Identity = $identity; Confirm = $false }) -Summary "Delete DLP policy '$identity'"))
        }
        { $_ -in @('edit', 'enable', 'disable') } {
            $identity = Get-PurviewTargetIdentity -Request $Request
            $params = [ordered]@{ Identity = $identity }
            $mode = Resolve-PurviewDlpMode -Request $Request
            if ($mode) { $params['Mode'] = $mode }
            if (Test-PurviewSettingChanged -Settings $Request.Settings -Before $Request.Before -Name 'name') {
                $params['NewName'] = ([string]$Request.Settings['name']).Trim()
            }
            if (Test-PurviewSettingChanged -Settings $Request.Settings -Before $Request.Before -Name 'locations') {
                $beforeLocations = if ($null -ne $Request.Before) { $Request.Before['locations'] } else { @() }
                $locationParams = Get-PurviewLocationChangeParameter -Area 'dlp' -Before $beforeLocations -Desired $Request.Settings['locations']
                foreach ($key in $locationParams.Keys) { $params[$key] = $locationParams[$key] }
            }
            if (Test-PurviewSettingPresent -Settings $Request.Settings -Name 'comment') {
                $params['Comment'] = [string]$Request.Settings['comment']
            }
            if ($params.Count -le 1) {
                throw "The DLP $($Request.Action) for '$identity' changes nothing the cmdlet can set (code: purview.write_invalid)"
            }
            $steps.Add((New-PurviewWriteStep -Cmdlet 'Set-DlpCompliancePolicy' -Parameters $params -Summary "Update DLP policy '$identity'"))
        }
        default {
            throw "DLP policies do not support '$($Request.Action)' (code: purview.write_unsupported)"
        }
    }
    return $steps.ToArray()
}

function ConvertTo-PurviewRetentionDuration {
    <#
    .SYNOPSIS
        Parses a portal retention period ('365', '365 days', 'Unlimited') into the
        -RetentionDuration value.
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [string]$Value
    )

    $text = $Value.Trim()
    if ($text -ieq 'unlimited') { return 'Unlimited' }
    if ($text -match '^(\d+)(\s*days?)?$') { return [string][int]$Matches[1] }
    if ($text -match '^P(\d+)D$') { return [string][int]$Matches[1] }
    throw "Retention period '$Value' must be a number of days or 'Unlimited' (code: purview.write_invalid)"
}

function ConvertTo-PurviewRetentionAction {
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)]
        [string]$Value
    )

    $actions = @('Keep', 'Delete', 'KeepAndDelete')
    $match = $actions | Where-Object { $_ -ieq $Value.Trim() } | Select-Object -First 1
    if (-not $match) {
        throw "Retention disposition '$Value' is not one of $($actions -join ', ') (code: purview.write_invalid)"
    }
    return $match
}

function Get-PurviewRetentionRuleParameter {
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory)]
        [hashtable]$Request
    )

    $params = [ordered]@{}
    if (Test-PurviewSettingPresent -Settings $Request.Settings -Name 'retentionPeriod') {
        $params['RetentionDuration'] = ConvertTo-PurviewRetentionDuration -Value ([string]$Request.Settings['retentionPeriod'])
    }
    if (Test-PurviewSettingPresent -Settings $Request.Settings -Name 'disposition') {
        $params['RetentionComplianceAction'] = ConvertTo-PurviewRetentionAction -Value ([string]$Request.Settings['disposition'])
    }
    return $params
}

function Get-PurviewRetentionWriteStep {
    <#
    .SYNOPSIS
        Cmdlet steps for a retention policy create, edit, enable, disable or delete.
    .PARAMETER Request
        The change request.
    .PARAMETER Resolver
        Read seam: scriptblock (policyIdentity) returning the policy's retention rules.
        Defaults to Get-RetentionComplianceRule -Policy.
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [Parameter(Mandatory)]
        [hashtable]$Request,

        [scriptblock]$Resolver
    )

    $steps = [System.Collections.Generic.List[object]]::new()
    switch ($Request.Action) {
        { $_ -in @('create', 'deploy') } {
            $name = Get-PurviewDesiredName -Request $Request
            $enabled = $true
            if (Test-PurviewSettingPresent -Settings $Request.Settings -Name 'enabled') { $enabled = $Request.Settings['enabled'] -eq $true }
            $params = [ordered]@{ Name = $name; Enabled = $enabled }
            foreach ($location in @(Get-PurviewLocationList -Value $Request.Settings['locations'])) {
                foreach ($param in (Resolve-PurviewLocationParameter -Area 'retention' -Location $location)) {
                    $params[$param] = 'All'
                }
            }
            $steps.Add((New-PurviewWriteStep -Cmdlet 'New-RetentionCompliancePolicy' -Parameters $params -Summary "Create retention policy '$name'"))
            $ruleParams = Get-PurviewRetentionRuleParameter -Request $Request
            if ($ruleParams.Count -gt 0) {
                $rule = [ordered]@{ Name = "$name rule"; Policy = $name }
                if (-not $ruleParams.Contains('RetentionComplianceAction')) { $rule['RetentionComplianceAction'] = 'Keep' }
                if (-not $ruleParams.Contains('RetentionDuration')) { $rule['RetentionDuration'] = 'Unlimited' }
                foreach ($key in $ruleParams.Keys) { $rule[$key] = $ruleParams[$key] }
                $steps.Add((New-PurviewWriteStep -Cmdlet 'New-RetentionComplianceRule' -Parameters $rule -Summary "Add the retention rule to '$name'"))
            }
        }
        'delete' {
            $identity = Get-PurviewTargetIdentity -Request $Request
            $steps.Add((New-PurviewWriteStep -Cmdlet 'Remove-RetentionCompliancePolicy' -Parameters ([ordered]@{ Identity = $identity; Confirm = $false }) -Summary "Delete retention policy '$identity'"))
        }
        { $_ -in @('edit', 'enable', 'disable') } {
            $identity = Get-PurviewTargetIdentity -Request $Request
            if (Test-PurviewSettingChanged -Settings $Request.Settings -Before $Request.Before -Name 'name') {
                throw "Retention policies cannot be renamed; Set-RetentionCompliancePolicy has no rename (code: purview.write_unsupported)"
            }
            $params = [ordered]@{ Identity = $identity }
            if ($Request.Action -eq 'enable') { $params['Enabled'] = $true }
            elseif ($Request.Action -eq 'disable') { $params['Enabled'] = $false }
            elseif (Test-PurviewSettingChanged -Settings $Request.Settings -Before $Request.Before -Name 'enabled') {
                $params['Enabled'] = $Request.Settings['enabled'] -eq $true
            }
            if (Test-PurviewSettingChanged -Settings $Request.Settings -Before $Request.Before -Name 'locations') {
                $beforeLocations = if ($null -ne $Request.Before) { $Request.Before['locations'] } else { @() }
                $locationParams = Get-PurviewLocationChangeParameter -Area 'retention' -Before $beforeLocations -Desired $Request.Settings['locations']
                foreach ($key in $locationParams.Keys) { $params[$key] = $locationParams[$key] }
            }
            if ($params.Count -gt 1) {
                $steps.Add((New-PurviewWriteStep -Cmdlet 'Set-RetentionCompliancePolicy' -Parameters $params -Summary "Update retention policy '$identity'"))
            }

            $ruleChanged = (Test-PurviewSettingChanged -Settings $Request.Settings -Before $Request.Before -Name 'retentionPeriod') -or
                (Test-PurviewSettingChanged -Settings $Request.Settings -Before $Request.Before -Name 'disposition')
            if ($ruleChanged) {
                $ruleParams = Get-PurviewRetentionRuleParameter -Request $Request
                if (-not $Resolver) {
                    $Resolver = { param($policy) @(Get-RetentionComplianceRule -Policy $policy -ErrorAction Stop) }
                }
                $rules = @(& $Resolver $identity)
                $existing = $rules | Select-Object -First 1
                if ($null -ne $existing) {
                    $ruleIdentity = [string]$existing.Identity
                    if ([string]::IsNullOrWhiteSpace($ruleIdentity)) { $ruleIdentity = [string]$existing.Name }
                    $rule = [ordered]@{ Identity = $ruleIdentity }
                    foreach ($key in $ruleParams.Keys) { $rule[$key] = $ruleParams[$key] }
                    $steps.Add((New-PurviewWriteStep -Cmdlet 'Set-RetentionComplianceRule' -Parameters $rule -Summary "Update the retention rule of '$identity'"))
                }
                else {
                    $rule = [ordered]@{ Policy = $identity }
                    if (-not $ruleParams.Contains('RetentionComplianceAction')) { $rule['RetentionComplianceAction'] = 'Keep' }
                    if (-not $ruleParams.Contains('RetentionDuration')) { $rule['RetentionDuration'] = 'Unlimited' }
                    foreach ($key in $ruleParams.Keys) { $rule[$key] = $ruleParams[$key] }
                    $steps.Add((New-PurviewWriteStep -Cmdlet 'New-RetentionComplianceRule' -Parameters $rule -Summary "Add a retention rule to '$identity'"))
                }
            }
            if ($steps.Count -eq 0) {
                throw "The retention $($Request.Action) for '$identity' changes nothing the cmdlets can set (code: purview.write_invalid)"
            }
        }
        default {
            throw "Retention policies do not support '$($Request.Action)' (code: purview.write_unsupported)"
        }
    }
    return $steps.ToArray()
}

function Add-PurviewLabelEncryptionParameter {
    <#
    .SYNOPSIS
        Adds the label encryption parameters for the encryption settings present.
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [System.Collections.IDictionary]$Parameters,

        [AllowNull()]
        [object]$Encryption,

        [switch]$Create
    )

    if ($null -eq $Encryption) {
        $Parameters['EncryptionEnabled'] = $false
        return
    }
    if ($Encryption -isnot [System.Collections.IDictionary]) {
        throw 'Label encryption settings must be an object (code: purview.write_invalid)'
    }
    if ($Encryption.Contains('enabled') -and $null -ne $Encryption['enabled']) {
        $Parameters['EncryptionEnabled'] = $Encryption['enabled'] -eq $true
    }
    if (-not [string]::IsNullOrWhiteSpace([string]$Encryption['protectionType'])) {
        $Parameters['EncryptionProtectionType'] = [string]$Encryption['protectionType']
    }
    if (-not [string]::IsNullOrWhiteSpace([string]$Encryption['templateId'])) {
        if (-not $Create) {
            throw 'A label encryption template can only be set when the label is created; Set-Label has no -EncryptionTemplateId (code: purview.write_unsupported)'
        }
        $Parameters['EncryptionTemplateId'] = [string]$Encryption['templateId']
    }
    $rights = @(Get-PurviewLocationList -Value $Encryption['rights'])
    if ($rights.Count -gt 0) {
        $Parameters['EncryptionRightsDefinitions'] = $rights -join ';'
    }
    if (-not [string]::IsNullOrWhiteSpace([string]$Encryption['contentExpiration'])) {
        $Parameters['EncryptionContentExpiredOnDateInDaysOrNever'] = [string]$Encryption['contentExpiration']
    }
    if ($Encryption.Contains('offlineAccess') -and $null -ne $Encryption['offlineAccess']) {
        # -1 allows offline access indefinitely; 0 requires a connection every time.
        $Parameters['EncryptionOfflineAccessDays'] = if ($Encryption['offlineAccess'] -eq $true) { -1 } else { 0 }
    }
}

function Add-PurviewLabelMarkingParameter {
    <#
    .SYNOPSIS
        Turns header, footer and watermark marking on or off for a label.
    .DESCRIPTION
        The portal's marking list names which markings are on. A marking that is turned on
        uses settings.markingText when given, else the label's display name.
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [System.Collections.IDictionary]$Parameters,

        [AllowNull()]
        [object]$Before,

        [AllowNull()]
        [object]$Desired,

        [Parameter(Mandatory)]
        [string]$Text
    )

    $current = @(Get-PurviewLocationList -Value $Before | ForEach-Object { $_.ToLowerInvariant() })
    $wanted = @(Get-PurviewLocationList -Value $Desired | ForEach-Object { $_.ToLowerInvariant() })
    $names = @{
        header    = @('ApplyContentMarkingHeaderEnabled', 'ApplyContentMarkingHeaderText')
        footer    = @('ApplyContentMarkingFooterEnabled', 'ApplyContentMarkingFooterText')
        watermark = @('ApplyWaterMarkingEnabled', 'ApplyWaterMarkingText')
    }
    foreach ($marking in $wanted) {
        if (-not $names.ContainsKey($marking)) {
            throw "Label marking '$marking' is not one of header, footer, watermark (code: purview.write_invalid)"
        }
        if ($current -notcontains $marking) {
            $Parameters[$names[$marking][0]] = $true
            $Parameters[$names[$marking][1]] = $Text
        }
    }
    foreach ($marking in $current) {
        if ($wanted -notcontains $marking -and $names.ContainsKey($marking)) {
            $Parameters[$names[$marking][0]] = $false
        }
    }
}

function Get-PurviewLabelWriteStep {
    <#
    .SYNOPSIS
        Cmdlet steps for a sensitivity label create, edit, delete or publish.
    .PARAMETER Request
        The change request.
    .PARAMETER Resolver
        Read seam: scriptblock (policyIdentity) returning the label policy or $null.
        Defaults to Get-LabelPolicy -Identity.
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [Parameter(Mandatory)]
        [hashtable]$Request,

        [scriptblock]$Resolver
    )

    $steps = [System.Collections.Generic.List[object]]::new()
    $settings = $Request.Settings
    switch ($Request.Action) {
        { $_ -in @('create', 'deploy') } {
            $name = Get-PurviewDesiredName -Request $Request
            $tooltip = if (Test-PurviewSettingPresent -Settings $settings -Name 'tooltip') { [string]$settings['tooltip'] } else { $name }
            $params = [ordered]@{ Name = $name; DisplayName = $name; Tooltip = $tooltip }
            $scope = @(Get-PurviewLocationList -Value $settings['scope'])
            if ($scope.Count -gt 0) { $params['ContentType'] = $scope -join ',' }
            if (Test-PurviewSettingPresent -Settings $settings -Name 'encryption') {
                Add-PurviewLabelEncryptionParameter -Parameters $params -Encryption $settings['encryption'] -Create
            }
            if (Test-PurviewSettingPresent -Settings $settings -Name 'marking') {
                $markingText = if (Test-PurviewSettingPresent -Settings $settings -Name 'markingText') { [string]$settings['markingText'] } else { $name }
                Add-PurviewLabelMarkingParameter -Parameters $params -Before @() -Desired $settings['marking'] -Text $markingText
            }
            if ((Test-PurviewSettingPresent -Settings $settings -Name 'state') -and [string]$settings['state'] -eq 'disabled') {
                throw 'A label cannot be created disabled; New-Label has no state parameter (code: purview.write_unsupported)'
            }
            $steps.Add((New-PurviewWriteStep -Cmdlet 'New-Label' -Parameters $params -Summary "Create sensitivity label '$name'"))
            if (Test-PurviewSettingPresent -Settings $settings -Name 'priority') {
                $steps.Add((New-PurviewWriteStep -Cmdlet 'Set-Label' -Parameters ([ordered]@{ Identity = $name; Priority = [int]$settings['priority'] }) -Summary "Set the priority of '$name'"))
            }
        }
        'delete' {
            $identity = Get-PurviewTargetIdentity -Request $Request
            $steps.Add((New-PurviewWriteStep -Cmdlet 'Remove-Label' -Parameters ([ordered]@{ Identity = $identity; Confirm = $false }) -Summary "Delete sensitivity label '$identity'"))
        }
        'edit' {
            $identity = Get-PurviewTargetIdentity -Request $Request
            $before = $Request.Before
            $params = [ordered]@{ Identity = $identity }
            if (Test-PurviewSettingChanged -Settings $settings -Before $before -Name 'name') {
                $params['DisplayName'] = ([string]$settings['name']).Trim()
            }
            if (Test-PurviewSettingChanged -Settings $settings -Before $before -Name 'scope') {
                $params['ContentType'] = @(Get-PurviewLocationList -Value $settings['scope']) -join ','
            }
            if (Test-PurviewSettingChanged -Settings $settings -Before $before -Name 'priority') {
                $params['Priority'] = [int]$settings['priority']
            }
            if (Test-PurviewSettingChanged -Settings $settings -Before $before -Name 'encryption') {
                Add-PurviewLabelEncryptionParameter -Parameters $params -Encryption $settings['encryption']
            }
            if (Test-PurviewSettingChanged -Settings $settings -Before $before -Name 'marking') {
                $labelName = if (Test-PurviewSettingPresent -Settings $settings -Name 'name') { [string]$settings['name'] } else { $Request.PolicyName }
                $markingText = if (Test-PurviewSettingPresent -Settings $settings -Name 'markingText') { [string]$settings['markingText'] } else { $labelName }
                $beforeMarking = if ($null -ne $before) { $before['marking'] } else { @() }
                Add-PurviewLabelMarkingParameter -Parameters $params -Before $beforeMarking -Desired $settings['marking'] -Text $markingText
            }
            if (Test-PurviewSettingChanged -Settings $settings -Before $before -Name 'state') {
                throw 'A label cannot be enabled or disabled through Set-Label; change its publishing policy instead (code: purview.write_unsupported)'
            }
            if ($params.Count -le 1) {
                throw "The label edit for '$identity' changes nothing the cmdlet can set (code: purview.write_invalid)"
            }
            $steps.Add((New-PurviewWriteStep -Cmdlet 'Set-Label' -Parameters $params -Summary "Update sensitivity label '$identity'"))
        }
        'publish' {
            $labelIdentity = Get-PurviewTargetIdentity -Request $Request
            $policyIdentity = $Request.PublishingPolicyId
            if ([string]::IsNullOrWhiteSpace($policyIdentity)) { $policyIdentity = $Request.PublishingPolicyName }
            if ([string]::IsNullOrWhiteSpace($policyIdentity)) {
                throw 'Publishing a label needs a publishing policy id or name (code: purview.write_invalid)'
            }
            if (-not $Resolver) {
                $Resolver = { param($policy) Get-LabelPolicy -Identity $policy -ErrorAction SilentlyContinue }
            }
            $existing = & $Resolver $policyIdentity
            if ($null -ne $existing) {
                $steps.Add((New-PurviewWriteStep -Cmdlet 'Set-LabelPolicy' -Parameters ([ordered]@{ Identity = $policyIdentity; AddLabels = $labelIdentity }) -Summary "Add label '$labelIdentity' to publishing policy '$policyIdentity'"))
            }
            elseif (-not [string]::IsNullOrWhiteSpace($Request.PublishingPolicyName)) {
                $policyName = $Request.PublishingPolicyName.Trim()
                $steps.Add((New-PurviewWriteStep -Cmdlet 'New-LabelPolicy' -Parameters ([ordered]@{ Name = $policyName; Labels = $labelIdentity; ExchangeLocation = 'All' }) -Summary "Create publishing policy '$policyName' with label '$labelIdentity'"))
            }
            else {
                throw "Label publishing policy '$policyIdentity' was not found (code: purview.write_not_found)"
            }
        }
        default {
            throw "Sensitivity labels do not support '$($Request.Action)' (code: purview.write_unsupported)"
        }
    }
    return $steps.ToArray()
}

function Get-PurviewSitWriteStep {
    <#
    .SYNOPSIS
        Cmdlet steps for a sensitive information type create, edit or delete.
    .DESCRIPTION
        New-DlpSensitiveInformationType creates document-fingerprint types and needs the
        document (settings.fileData, base64). Pattern confidence cannot be changed with
        Set-DlpSensitiveInformationType, so a confidence or base-type change fails.
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [Parameter(Mandatory)]
        [hashtable]$Request
    )

    $steps = [System.Collections.Generic.List[object]]::new()
    $settings = $Request.Settings
    switch ($Request.Action) {
        { $_ -in @('create', 'deploy') } {
            $name = Get-PurviewDesiredName -Request $Request
            if (-not (Test-PurviewSettingPresent -Settings $settings -Name 'fileData')) {
                throw "Creating sensitive information type '$name' needs a fingerprint document (fileData); New-DlpSensitiveInformationType cannot build one from a name and confidence alone (code: purview.write_unsupported)"
            }
            try {
                $bytes = [System.Convert]::FromBase64String([string]$settings['fileData'])
            }
            catch {
                throw 'fileData must be base64 (code: purview.write_invalid)'
            }
            $description = if (Test-PurviewSettingPresent -Settings $settings -Name 'description') { [string]$settings['description'] } else { $name }
            $params = [ordered]@{ Name = $name; Description = $description; FileData = $bytes }
            $steps.Add((New-PurviewWriteStep -Cmdlet 'New-DlpSensitiveInformationType' -Parameters $params -Summary "Create sensitive information type '$name'"))
        }
        'delete' {
            $identity = Get-PurviewTargetIdentity -Request $Request
            $steps.Add((New-PurviewWriteStep -Cmdlet 'Remove-DlpSensitiveInformationType' -Parameters ([ordered]@{ Identity = $identity; Confirm = $false }) -Summary "Delete sensitive information type '$identity'"))
        }
        'edit' {
            $identity = Get-PurviewTargetIdentity -Request $Request
            foreach ($field in @('patternConfidence', 'basedOn')) {
                if (Test-PurviewSettingChanged -Settings $settings -Before $Request.Before -Name $field) {
                    throw "Set-DlpSensitiveInformationType cannot change '$field' (code: purview.write_unsupported)"
                }
            }
            $params = [ordered]@{ Identity = $identity }
            if (Test-PurviewSettingChanged -Settings $settings -Before $Request.Before -Name 'name') {
                $params['Name'] = ([string]$settings['name']).Trim()
            }
            if (Test-PurviewSettingPresent -Settings $settings -Name 'description') {
                $params['Description'] = [string]$settings['description']
            }
            if ($params.Count -le 1) {
                throw "The sensitive information type edit for '$identity' changes nothing the cmdlet can set (code: purview.write_invalid)"
            }
            $steps.Add((New-PurviewWriteStep -Cmdlet 'Set-DlpSensitiveInformationType' -Parameters $params -Summary "Update sensitive information type '$identity'"))
        }
        default {
            throw "Sensitive information types do not support '$($Request.Action)' (code: purview.write_unsupported)"
        }
    }
    return $steps.ToArray()
}

function Get-PurviewWriteStep {
    <#
    .SYNOPSIS
        Routes a change request to its area's step builder.
    .PARAMETER Request
        The change request from ConvertTo-PurviewWriteRequest.
    .PARAMETER Resolver
        Read seam passed to the label (publishing policy lookup) and retention (rule
        lookup) builders.
    .EXAMPLE
        $steps = Get-PurviewWriteStep -Request $job.Request
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [Parameter(Mandatory)]
        [hashtable]$Request,

        [scriptblock]$Resolver
    )

    switch ($Request.Area) {
        'dlp' { return Get-PurviewDlpWriteStep -Request $Request }
        'label' {
            $labelParams = @{ Request = $Request }
            if ($Resolver) { $labelParams['Resolver'] = $Resolver }
            return Get-PurviewLabelWriteStep @labelParams
        }
        'sit' { return Get-PurviewSitWriteStep -Request $Request }
        'retention' {
            $retentionParams = @{ Request = $Request }
            if ($Resolver) { $retentionParams['Resolver'] = $Resolver }
            return Get-PurviewRetentionWriteStep @retentionParams
        }
        default { throw "Purview write area '$($Request.Area)' has no handler (code: purview.write_unsupported)" }
    }
}

function ConvertTo-PurviewStepView {
    <#
    .SYNOPSIS
        A step as written to purview-write.json; file content is never echoed.
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory)]
        [object]$Step,

        [Parameter(Mandatory)]
        [string]$Status
    )

    $parameters = [ordered]@{}
    foreach ($key in $Step.Parameters.Keys) {
        $value = $Step.Parameters[$key]
        $parameters[$key] = if ($value -is [byte[]]) { "<$($value.Length) bytes>" } else { $value }
    }
    return [ordered]@{
        cmdlet     = $Step.Cmdlet
        parameters = $parameters
        summary    = $Step.Summary
        status     = $Status
    }
}

function Invoke-PurviewPolicyWrite {
    <#
    .SYNOPSIS
        Builds and runs the IPPS cmdlet calls for one Purview change.
    .DESCRIPTION
        Returns { area, action, dryRun, applied, steps }. A dry run returns the steps with
        status 'planned' and applied = $false without calling any write cmdlet. A failing
        cmdlet throws (code: purview.write_failed) naming the step, after the steps before
        it ran; the caller records the job as failed.
    .PARAMETER Request
        The change request from Read-PurviewWriteJob.
    .PARAMETER DryRun
        Plan only; overrides the request's own flag only when set.
    .PARAMETER Resolver
        Read seam passed to Get-PurviewWriteStep.
    .EXAMPLE
        $outcome = Invoke-PurviewPolicyWrite -Request $job.Request
    #>
    [CmdletBinding()]
    [OutputType([System.Collections.Specialized.OrderedDictionary])]
    param(
        [Parameter(Mandatory)]
        [hashtable]$Request,

        [switch]$DryRun,

        [scriptblock]$Resolver
    )

    $isDryRun = $DryRun.IsPresent -or $Request.DryRun -eq $true
    $stepParams = @{ Request = $Request }
    if ($Resolver) { $stepParams['Resolver'] = $Resolver }
    $steps = @(Get-PurviewWriteStep @stepParams)
    if ($steps.Count -eq 0) {
        throw "The $($Request.Area) $($Request.Action) produced no change (code: purview.write_invalid)"
    }

    $views = [System.Collections.Generic.List[object]]::new()
    if ($isDryRun) {
        foreach ($step in $steps) { $views.Add((ConvertTo-PurviewStepView -Step $step -Status 'planned')) }
        return [ordered]@{
            area    = $Request.Area
            action  = $Request.Action
            planId  = $Request.PlanId
            dryRun  = $true
            applied = $false
            steps   = @($views)
        }
    }

    foreach ($step in $steps) {
        if (-not (Get-Command -Name $step.Cmdlet -ErrorAction SilentlyContinue)) {
            throw "Cmdlet $($step.Cmdlet) is not available; the Purview (Security & Compliance) session is not connected (code: purview.write_failed)"
        }
        $parameters = @{}
        foreach ($key in $step.Parameters.Keys) { $parameters[$key] = $step.Parameters[$key] }
        try {
            $null = & $step.Cmdlet @parameters -ErrorAction Stop
        }
        catch {
            throw "$($step.Summary) failed: $($_.Exception.Message) (code: purview.write_failed)"
        }
        $views.Add((ConvertTo-PurviewStepView -Step $step -Status 'applied'))
    }
    return [ordered]@{
        area    = $Request.Area
        action  = $Request.Action
        planId  = $Request.PlanId
        dryRun  = $false
        applied = $true
        steps   = @($views)
    }
}
