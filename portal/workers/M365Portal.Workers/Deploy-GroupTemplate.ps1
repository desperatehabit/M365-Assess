# Deploy-GroupTemplate.ps1 — EPIC-014 Group template deploy worker (SPEC §4.2, §5, §6, §11.2; T-0266).
#
# Resolves template + variables -> plan (group + owners + members + settings) -> apply, per target,
# with partial failures and name conflicts reported per target.
# Records GroupTemplateDeployment and emits AuditEvents.

# New-ExchangeMailGroup: Microsoft Graph cannot create a distribution group.
. (Join-Path -Path $PSScriptRoot -ChildPath 'Set-Group.ps1')
# A failed step reports the service's reason, not the whole HTTP response.
. (Join-Path -Path $PSScriptRoot -ChildPath 'Get-WorkerErrorText.ps1')

function Resolve-GroupTemplateName {
    param(
        [Parameter(Mandatory)]
        [string]$BaseName,

        [object]$Naming,

        [hashtable]$Variables = @{}
    )

    $prefix = ''
    $suffix = ''
    $pattern = ''
    $conflictBehavior = 'block'

    if ($Naming) {
        if ($Naming.prefix) { $prefix = [string]$Naming.prefix }
        if ($Naming.suffix) { $suffix = [string]$Naming.suffix }
        if ($Naming.pattern) { $pattern = [string]$Naming.pattern }
        if ($Naming.conflictBehavior) { $conflictBehavior = [string]$Naming.conflictBehavior }
    }

    $name = $BaseName
    if (-not [string]::IsNullOrWhiteSpace($pattern)) {
        $name = $pattern
        $name = $name -replace '\{name\}', $BaseName
        $name = $name -replace '\{prefix\}', $prefix
        $name = $name -replace '\{suffix\}', $suffix
    } else {
        $name = "$prefix$BaseName$suffix"
    }

    if ($Variables) {
        foreach ($key in $Variables.Keys) {
            $val = [string]$Variables[$key]
            $name = $name -replace "\{$key\}", $val
        }
    }

    return @{
        ResolvedName     = $name.Trim()
        ConflictBehavior = $conflictBehavior
    }
}

function Get-GroupTemplatePrincipalWarning {
    <#
    .SYNOPSIS
        Says which of a template's owners and members the target tenant will not accept.
    .DESCRIPTION
        Looks each principal up in Microsoft Graph. One that is not in the tenant cannot be
        added to any group; one without a mail address cannot be added to a distribution
        group. A lookup that fails for another reason produces no warning.
    .PARAMETER Principal
        User ids or user principal names from the template.
    .PARAMETER RequireMail
        Whether the group is created in Exchange Online, which takes only mail recipients.
    .EXAMPLE
        Get-GroupTemplatePrincipalWarning -Principal @('lead@contoso.com') -RequireMail $true
    #>
    [CmdletBinding()]
    [OutputType([string[]])]
    param(
        [Parameter()]
        [AllowEmptyCollection()]
        [string[]]$Principal = @(),

        [Parameter()]
        [bool]$RequireMail = $false
    )

    $warnings = [System.Collections.Generic.List[string]]::new()
    $unique = @($Principal | Where-Object -FilterScript { -not [string]::IsNullOrWhiteSpace($_) } | Select-Object -Unique)
    foreach ($id in $unique) {
        $user = $null
        try {
            $encoded = [System.Uri]::EscapeDataString($id)
            $user = Invoke-MgGraphRequest -Method GET -Uri "/v1.0/users/$($encoded)?`$select=id,mail"
        }
        catch {
            if (Test-GraphNotFound -ErrorRecord $_) {
                $warnings.Add("'$id' was not found in this tenant, so it will not be added.")
            }
            continue
        }
        if ($RequireMail -and $user -and [string]::IsNullOrWhiteSpace([string]$user.mail)) {
            $warnings.Add("'$id' has no mailbox or mail address, so Exchange Online will not add it to this group.")
        }
    }
    return @($warnings)
}

function Test-GraphNotFound {
    <#
    .SYNOPSIS
        Says whether an error record is Microsoft Graph answering 404.
    .PARAMETER ErrorRecord
        The error record caught from Invoke-MgGraphRequest.
    .EXAMPLE
        try { Invoke-MgGraphRequest -Method GET -Uri $uri } catch { Test-GraphNotFound -ErrorRecord $_ }
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter(Mandatory)]
        [System.Management.Automation.ErrorRecord]$ErrorRecord
    )

    $detail = if ($ErrorRecord.ErrorDetails) { [string]$ErrorRecord.ErrorDetails.Message } else { '' }
    return [bool]("$($ErrorRecord.Exception.Message) $detail" -match 'NotFound|Request_ResourceNotFound')
}

function Add-GroupTemplatePrincipal {
    <#
    .SYNOPSIS
        Adds one owner or member to a group Microsoft Graph has just created.
    .DESCRIPTION
        A new group is not on every Graph replica for some seconds, and adding to it in that
        time answers 404. Graph gives the same 404 for a user that does not exist, so the
        user is looked up first; once it is known to exist, a 404 means the group has not
        arrived yet and the add is retried.
    .PARAMETER GroupId
        Object id of the group.
    .PARAMETER PrincipalId
        User id or user principal name to add.
    .PARAMETER Relationship
        Whether to add the user as one of the owners or the members.
    .PARAMETER MaxAttempts
        How many times to try while the group is not found.
    .PARAMETER DelaySeconds
        Seconds to wait between attempts.
    .EXAMPLE
        Add-GroupTemplatePrincipal -GroupId 'grp-1' -PrincipalId 'lead@contoso.com' -Relationship 'owners'
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$GroupId,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$PrincipalId,

        [Parameter(Mandatory)]
        [ValidateSet('owners', 'members')]
        [string]$Relationship,

        [Parameter()]
        [ValidateRange(1, 30)]
        [int]$MaxAttempts = 8,

        [Parameter()]
        [ValidateRange(0, 60)]
        [int]$DelaySeconds = 5
    )

    try {
        $encoded = [System.Uri]::EscapeDataString($PrincipalId)
        $null = Invoke-MgGraphRequest -Method GET -Uri "/v1.0/users/$($encoded)?`$select=id"
    }
    catch {
        if (Test-GraphNotFound -ErrorRecord $_) {
            throw "'$PrincipalId' was not found in this tenant."
        }
        throw
    }

    $refBody = @{ '@odata.id' = "https://graph.microsoft.com/v1.0/users/$PrincipalId" } | ConvertTo-Json
    for ($attempt = 1; $attempt -le $MaxAttempts; $attempt++) {
        try {
            $null = Invoke-MgGraphRequest -Method POST -Uri "/v1.0/groups/$GroupId/$Relationship/`$ref" -Body $refBody
            return
        }
        catch {
            if ($attempt -eq $MaxAttempts -or -not (Test-GraphNotFound -ErrorRecord $_)) {
                throw
            }
            Write-Verbose "Adding to $Relationship, attempt $attempt of ${MaxAttempts}: group '$GroupId' is not on this Graph replica yet."
            Start-Sleep -Seconds $DelaySeconds
        }
    }
}

function Read-DeployGroupTemplateJob {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Path
    )

    if (-not (Test-Path -LiteralPath $Path)) {
        throw "job envelope not found at '$Path'"
    }

    $raw = Get-Content -LiteralPath $Path -Raw
    $json = $raw | ConvertFrom-Json
    if (-not $json.tenantId) {
        throw "job envelope '$Path' is missing mandatory 'tenantId'"
    }
    if (-not $json.template) {
        throw "job envelope '$Path' is missing mandatory 'template'"
    }

    $vars = @{}
    if ($json.variables) {
        foreach ($prop in $json.variables.PSObject.Properties) {
            $vars[$prop.Name] = [string]$prop.Value
        }
    }

    return @{
        TenantId  = [string]$json.tenantId
        Template  = $json.template
        Variables = $vars
        CreatedBy = if ($json.createdBy) { [string]$json.createdBy } else { 'system' }
        DryRun    = [bool]($json.dryRun -eq $true)
    }
}

function Invoke-DeployGroupTemplate {
    <#
    .SYNOPSIS
        Plans or applies a group template deployment to a target tenant.
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$TenantId,

        [Parameter(Mandatory)]
        [object]$Template,

        [Parameter()]
        [hashtable]$Variables = @{},

        [Parameter()]
        [string]$CreatedBy = 'system',

        [Parameter()]
        [bool]$DryRun = $false
    )

    $templateId = if ($Template.id) { [string]$Template.id } else { [guid]::NewGuid().ToString() }
    $baseName = if ($Template.name) { [string]$Template.name } else { 'Standard Group' }
    $groupType = if ($Template.groupType) { [string]$Template.groupType } else { 'security' }
    $naming = $Template.naming
    $owners = if ($Template.owners) { @($Template.owners) } else { @() }
    $members = if ($Template.members) { @($Template.members) } else { @() }
    $settings = if ($Template.settings) { $Template.settings } else { @{} }

    # 1. Resolve naming and conflict behavior
    $resolvedNaming = Resolve-GroupTemplateName -BaseName $baseName -Naming $naming -Variables $Variables
    $targetName = $resolvedNaming.ResolvedName
    $conflictBehavior = $resolvedNaming.ConflictBehavior

    # 2. Check for name conflict via Graph
    $hasConflict = $false
    $existing = $null
    try {
        $encodedName = [System.Uri]::EscapeDataString($targetName)
        $query = "/v1.0/groups?`$filter=displayName eq '$encodedName'"
        $check = Invoke-MgGraphRequest -Method GET -Uri $query
        if ($check -and $check.value -and @($check.value).Count -gt 0) {
            $hasConflict = $true
            $existing = @($check.value)[0]
        }
    }
    catch {
        # Graph query error ignored or reported
    }

    $finalName = $targetName
    if ($hasConflict) {
        if ($conflictBehavior -eq 'appendSuffix') {
            $finalName = "$targetName-$(Get-Random -Minimum 1000 -Maximum 9999)"
        }
    }

    # Microsoft Graph answers 400 to creating a distribution or mail-enabled security group,
    # and to changing its owners or members, so all three steps run in Exchange Online.
    $viaExchange = $groupType -in @('distribution', 'mailEnabledSecurity')
    $isDynamic = $groupType -eq 'dynamic'
    # settings.deliveryManagement: only senders inside the organization may mail the group.
    # That is Exchange's own default, so a template without the setting keeps it.
    $requireSenderAuth = -not ($settings.deliveryManagement -eq $false)
    $dynamicRule = if ($isDynamic -and $settings.dynamicRule) { ([string]$settings.dynamicRule).Trim() } else { '' }

    # A dynamic group without a rule would be created as a plain security group.
    $ruleError = $null
    if ($isDynamic) {
        if ([string]::IsNullOrWhiteSpace($dynamicRule)) {
            $ruleError = 'This dynamic template has no membership rule. Edit the template and add one.'
        }
        else {
            $ruleCheck = Test-DynamicRuleSyntax -Rule $dynamicRule
            if (-not $ruleCheck.Valid) {
                $ruleError = [string]$ruleCheck.Message
            }
        }
    }

    $planDiff = [System.Collections.Generic.List[string]]::new()
    $planDiff.Add("Deploy template '$baseName' as '$finalName' ($groupType)")
    if ($hasConflict -and $conflictBehavior -eq 'block') {
        $planDiff.Add("ERROR: Name collision with existing group '$targetName'")
    }
    if ($isDynamic -and $dynamicRule) {
        $planDiff.Add("Set dynamic membership rule: $dynamicRule")
    }
    if ($viaExchange) {
        $planDiff.Add($(if ($requireSenderAuth) {
            'Accept mail only from senders inside the organization'
        } else {
            'Accept mail from senders outside the organization'
        }))
    }
    if ($owners.Count -gt 0) {
        $planDiff.Add("Add $($owners.Count) owner(s)")
    }
    if ($members.Count -gt 0 -and -not $isDynamic) {
        $planDiff.Add("Add $($members.Count) initial member(s)")
    }

    $hasBlockingConflict = $hasConflict -and $conflictBehavior -eq 'block'
    $conflictError = if ($hasBlockingConflict) {
        "Name conflict: group with display name '$targetName' already exists in tenant '$TenantId'."
    } else { $null }
    $isValid = -not $hasBlockingConflict -and -not $ruleError

    # The preview says which owners and members this tenant will not accept, so the
    # operator learns it before the deploy comes back partial.
    $warnings = [System.Collections.Generic.List[string]]::new()
    $skipMembersReason = 'A dynamic group takes its members from its rule.'
    if ($isDynamic -and $members.Count -gt 0) {
        $warnings.Add("The template's $($members.Count) member(s) will not be added. $skipMembersReason")
    }
    if ($DryRun) {
        $toCheck = if ($isDynamic) { @($owners) } else { @($owners) + @($members) }
        foreach ($warning in (Get-GroupTemplatePrincipalWarning -Principal $toCheck -RequireMail $viaExchange)) {
            $warnings.Add($warning)
        }
    }

    $plan = [pscustomobject]@{
        templateId   = $templateId
        tenantId     = $TenantId
        targetName   = $finalName
        groupType    = $groupType
        owners       = @($owners)
        members      = @($members)
        settings     = $settings
        diff         = @($planDiff)
        warnings     = @($warnings)
        valid        = $isValid
        conflict     = $hasConflict
        conflictError = $conflictError
        error        = if ($ruleError) { $ruleError } else { $conflictError }
        dryRun       = $DryRun
    }

    if ($DryRun) {
        return $plan
    }

    if ($ruleError) {
        throw "ValidationFailed: $ruleError"
    }
    if (-not $isValid) {
        throw "ConflictBlocked: $conflictError"
    }

    # 3. Apply deployment live
    $deploymentId = [guid]::NewGuid().ToString()
    $stepResults = [System.Collections.Generic.List[object]]::new()
    $createdGroup = $null
    $hasFailure = $false

    # Step 1: Create Group
    $mailNickname = $finalName -replace '[^a-zA-Z0-9]', ''
    try {
        if ($viaExchange) {
            $mailGroupParams = @{
                DisplayName                        = $finalName
                GroupType                          = $groupType
                MailNickname                       = $mailNickname
                RequireSenderAuthenticationEnabled = $requireSenderAuth
            }
            $createdGroup = New-ExchangeMailGroup @mailGroupParams
        }
        else {
            $body = @{
                displayName     = $finalName
                mailNickname    = $mailNickname
                mailEnabled     = ($groupType -eq 'm365')
                securityEnabled = $true
            }
            if ($groupType -eq 'm365') {
                $body.groupTypes = @('Unified')
            }
            elseif ($isDynamic) {
                $body.groupTypes = @('DynamicMembership')
                $body.membershipRule = $dynamicRule
                $body.membershipRuleProcessingState = 'On'
            }

            $createdGroup = Invoke-MgGraphRequest -Method POST -Uri "/v1.0/groups" -Body ($body | ConvertTo-Json -Depth 5)
        }
        $stepResults.Add(@{
            step    = 'createGroup'
            status  = 'succeeded'
            groupId = [string]$createdGroup.id
        })
    }
    catch {
        $stepResults.Add(@{
            step   = 'createGroup'
            status = 'failed'
            error  = Get-WorkerErrorText -ErrorRecord $_
        })
        $hasFailure = $true
    }

    # Step 2: Add owners
    if ($createdGroup -and $owners.Count -gt 0) {
        foreach ($ownerId in $owners) {
            try {
                if ($viaExchange) {
                    $ownerParams = @{
                        Identity                        = [string]$createdGroup.id
                        ManagedBy                       = @{ Add = [string]$ownerId }
                        BypassSecurityGroupManagerCheck = $true
                        Confirm                         = $false
                        ErrorAction                     = 'Stop'
                    }
                    Set-DistributionGroup @ownerParams
                }
                else {
                    Add-GroupTemplatePrincipal -GroupId ([string]$createdGroup.id) -PrincipalId ([string]$ownerId) -Relationship 'owners'
                }
                $stepResults.Add(@{
                    step    = 'addOwner'
                    ownerId = $ownerId
                    status  = 'succeeded'
                })
            }
            catch {
                $stepResults.Add(@{
                    step    = 'addOwner'
                    ownerId = $ownerId
                    status  = 'failed'
                    error   = Get-WorkerErrorText -ErrorRecord $_
                })
                $hasFailure = $true
            }
        }
    }

    # Step 3: Add members
    if ($createdGroup -and $isDynamic) {
        # Graph refuses to add a member to a dynamic group.
        foreach ($memberId in $members) {
            $stepResults.Add(@{
                step     = 'addMember'
                memberId = $memberId
                status   = 'skipped'
                reason   = $skipMembersReason
            })
        }
    }
    elseif ($createdGroup -and $members.Count -gt 0) {
        foreach ($memberId in $members) {
            try {
                if ($viaExchange) {
                    $memberParams = @{
                        Identity                        = [string]$createdGroup.id
                        Member                          = [string]$memberId
                        BypassSecurityGroupManagerCheck = $true
                        Confirm                         = $false
                        ErrorAction                     = 'Stop'
                    }
                    Add-DistributionGroupMember @memberParams
                }
                else {
                    Add-GroupTemplatePrincipal -GroupId ([string]$createdGroup.id) -PrincipalId ([string]$memberId) -Relationship 'members'
                }
                $stepResults.Add(@{
                    step     = 'addMember'
                    memberId = $memberId
                    status   = 'succeeded'
                })
            }
            catch {
                $stepResults.Add(@{
                    step     = 'addMember'
                    memberId = $memberId
                    status   = 'failed'
                    error    = Get-WorkerErrorText -ErrorRecord $_
                })
                $hasFailure = $true
            }
        }
    }

    $state = if (-not $createdGroup) {
        'failed'
    } elseif ($hasFailure) {
        'partial'
    } else {
        'succeeded'
    }

    $now = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
    $deploymentRecord = [pscustomobject]@{
        id         = $deploymentId
        templateId = $templateId
        tenantId   = $TenantId
        state      = $state
        results    = @($stepResults)
        createdBy  = $CreatedBy
        createdAt  = $now
        updatedAt  = $now
    }

    $auditEvent = @{
        id         = [guid]::NewGuid().ToString()
        tenantId   = $TenantId
        action     = 'group-template.deploy'
        targetId   = if ($createdGroup) { [string]$createdGroup.id } else { $templateId }
        targetName = $finalName
        timestamp  = $now
        state      = $state
    }

    return [pscustomobject]@{
        plan       = $plan
        deployment = $deploymentRecord
        auditEvent = $auditEvent
        success    = ($state -ne 'failed')
    }
}
