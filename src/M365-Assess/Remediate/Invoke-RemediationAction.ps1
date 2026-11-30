function Get-RemediationTypedState {
    <#
    .SYNOPSIS
        Reads current tenant state for a typed remediation command.
    #>
    [Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSAvoidUsingPlainTextForPassword', 'TenantCredential',
        Justification = 'TenantCredential is the auth hashtable from Resolve-TenantCredential (client id plus certificate reference or SecureString secret), never a plain-text password.')]
    [CmdletBinding()]
    [OutputType([object])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$CommandName,

        [Parameter()]
        [hashtable]$Parameters = @{},

        [Parameter()]
        [object]$TenantCredential
    )

    switch ($CommandName) {
        'Set-EntraSecurityDefaultsState' {
            (Get-MgPolicyIdentitySecurityDefaultsEnforcementPolicy).IsEnabled
        }
        'Set-EntraGuestUserRole' {
            (Invoke-MgGraphRequest -Method GET -Uri '/v1.0/policies/authorizationPolicy' -OutputType HashTable)['guestUserRoleId']
        }
        'Set-EntraInvitePolicy' {
            (Invoke-MgGraphRequest -Method GET -Uri '/v1.0/policies/authorizationPolicy' -OutputType HashTable)['allowInvitesFrom']
        }
        'Set-SpoSharingCapability' {
            (Get-SPOTenant).SharingCapability
        }
        'Set-SpoDefaultSharingLinkType' {
            (Get-SPOTenant).DefaultSharingLinkType
        }
        'Set-SpoDefaultLinkPermission' {
            (Get-SPOTenant).DefaultLinkPermission
        }
        default {
            throw [System.NotSupportedException]::new(
                "No state reader for typed command '$CommandName'.")
        }
    }
}

function Invoke-RemediationTypedApply {
    <#
    .SYNOPSIS
        Applies one typed remediation command with bound parameters.
    #>
    [Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSAvoidUsingPlainTextForPassword', 'TenantCredential',
        Justification = 'TenantCredential is the auth hashtable from Resolve-TenantCredential (client id plus certificate reference or SecureString secret), never a plain-text password.')]
    [CmdletBinding()]
    [OutputType([object])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$CommandName,

        [Parameter()]
        [hashtable]$Parameters = @{},

        [Parameter()]
        [object]$TenantCredential
    )

    $expected = $null
    switch ($CommandName) {
        'Set-EntraSecurityDefaultsState' {
            Update-MgPolicyIdentitySecurityDefaultsEnforcementPolicy -IsEnabled ([bool]$Parameters['IsEnabled'])
        }
        'Set-EntraGuestUserRole' {
            $expected = [string]$Parameters['GuestUserRoleId']
            Invoke-MgGraphRequest -Method PATCH -Uri '/v1.0/policies/authorizationPolicy' -ContentType 'application/json' -Body (@{ guestUserRoleId = $expected } | ConvertTo-Json) | Out-Null
        }
        'Set-EntraInvitePolicy' {
            $expected = [string]$Parameters['AllowInvitesFrom']
            Invoke-MgGraphRequest -Method PATCH -Uri '/v1.0/policies/authorizationPolicy' -ContentType 'application/json' -Body (@{ allowInvitesFrom = $expected } | ConvertTo-Json) | Out-Null
        }
        'Set-SpoSharingCapability' {
            Set-SPOTenant -SharingCapability ([string]$Parameters['SharingCapability'])
        }
        'Set-SpoDefaultSharingLinkType' {
            Set-SPOTenant -DefaultSharingLinkType ([string]$Parameters['DefaultSharingLinkType'])
        }
        'Set-SpoDefaultLinkPermission' {
            Set-SPOTenant -DefaultLinkPermission ([string]$Parameters['DefaultLinkPermission'])
        }
        default {
            throw [System.NotSupportedException]::new(
                "No typed apply for command '$CommandName'.")
        }
    }

    $after = Get-RemediationTypedState -CommandName $CommandName -Parameters $Parameters -TenantCredential $TenantCredential
    if ($CommandName -in @('Set-EntraGuestUserRole', 'Set-EntraInvitePolicy') -and $null -ne $expected) {
        $waits = @(3, 7, 15, 30)
        if (-not [string]::IsNullOrWhiteSpace($env:M365ASSESS_REMEDIATION_VERIFY_WAITS)) {
            $waits = @($env:M365ASSESS_REMEDIATION_VERIFY_WAITS -split ',' | ForEach-Object { [int]$_.Trim() })
        }
        for ($attempt = 0; $attempt -le $waits.Count; $attempt++) {
            if ("$after" -eq $expected) {
                $held = $true
                foreach ($confirmWait in @($waits | Select-Object -First 2)) {
                    if ($confirmWait -gt 0) { Start-Sleep -Seconds $confirmWait }
                    $recheck = Get-RemediationTypedState -CommandName $CommandName -Parameters $Parameters -TenantCredential $TenantCredential
                    if ("$recheck" -ne $expected) { $after = $recheck; $held = $false; break }
                }
                if ($held) { break }
            }
            if ($attempt -ge $waits.Count) { break }
            if ($waits[$attempt] -gt 0) { Start-Sleep -Seconds $waits[$attempt] }
            $after = Get-RemediationTypedState -CommandName $CommandName -Parameters $Parameters -TenantCredential $TenantCredential
        }
    }
    $after
}

function ConvertTo-RemediationEvidence {
    <#
    .SYNOPSIS
        Reduces a captured tenant state to a bounded, serializable value.
    .DESCRIPTION
        Script bindings return whatever the service handed back as before and
        after state (Graph hashtables, Exchange objects). Those can be deep
        enough to make the worker's result file huge, so the value is copied
        into plain tables and lists at a fixed depth and capped in size before
        it is recorded.
    .PARAMETER Value
        The state captured by a remediation step.
    .EXAMPLE
        ConvertTo-RemediationEvidence -Value (Get-OrganizationConfig)
    #>
    [CmdletBinding()]
    [OutputType([object])]
    param(
        [Parameter()]
        [object]$Value
    )

    $shaped = ConvertTo-RemediationEvidenceNode -Value $Value -Depth 4
    if ($null -eq $shaped -or $shaped -is [string] -or $shaped -is [ValueType]) { return $shaped }

    try {
        $json = ConvertTo-Json -InputObject $shaped -Depth 8 -Compress -WarningAction SilentlyContinue
        if ($json.Length -gt 65536) {
            return "$($json.Substring(0, 65536))... [truncated, $($json.Length) characters]"
        }
    }
    catch {
        return [string]$Value
    }
    $shaped
}

function ConvertTo-RemediationEvidenceNode {
    <#
    .SYNOPSIS
        Copies a state value into plain tables, lists, and scalars to a fixed depth.
    .DESCRIPTION
        Service objects do not serialize predictably: an Exchange result is a
        wrapped object that ConvertTo-Json reduces to its name, and a Graph
        result is a nested hashtable. Walking the value by hand gives the same
        shape for both. Below the depth limit a value is recorded as its string.
    .PARAMETER Value
        The value to copy.
    .PARAMETER Depth
        Levels of nesting to keep.
    .EXAMPLE
        ConvertTo-RemediationEvidenceNode -Value (Get-ExternalInOutlook) -Depth 4
    #>
    [CmdletBinding()]
    [OutputType([object])]
    param(
        [Parameter()]
        [object]$Value,

        [Parameter()]
        [int]$Depth = 4
    )

    if ($null -eq $Value) { return $null }
    if ($Value -is [string] -or $Value -is [bool] -or $Value -is [int] -or $Value -is [long] -or $Value -is [double] -or $Value -is [decimal]) {
        return $Value
    }
    if ($Value -is [datetime]) { return $Value.ToUniversalTime().ToString('o') }
    if ($Value -is [ValueType]) { return [string]$Value }
    if ($Depth -le 0) { return [string]$Value }

    if ($Value -is [System.Collections.IDictionary]) {
        $table = [ordered]@{}
        foreach ($key in @($Value.Keys | Sort-Object { [string]$_ })) {
            $table[[string]$key] = ConvertTo-RemediationEvidenceNode -Value $Value[$key] -Depth ($Depth - 1)
        }
        return $table
    }
    if ($Value -is [System.Collections.IEnumerable]) {
        $list = [System.Collections.Generic.List[object]]::new()
        foreach ($item in $Value) {
            if ($list.Count -ge 100) { $list.Add('... [more items not recorded]'); break }
            $list.Add((ConvertTo-RemediationEvidenceNode -Value $item -Depth ($Depth - 1)))
        }
        # The unary comma keeps an empty or one-item list a list on the way out.
        return , $list.ToArray()
    }

    $properties = @($Value.PSObject.Properties | Where-Object { $_.MemberType -in @('NoteProperty', 'Property') })
    if ($properties.Count -eq 0) { return [string]$Value }
    $table = [ordered]@{}
    foreach ($property in $properties) {
        $propertyValue = $null
        try { $propertyValue = $property.Value } catch { $propertyValue = "[unreadable: $($_.Exception.Message)]" }
        $table[$property.Name] = ConvertTo-RemediationEvidenceNode -Value $propertyValue -Depth ($Depth - 1)
    }
    $table
}

function Test-RemediationScriptParameter {
    <#
    .SYNOPSIS
        Checks caller-supplied inputs against a script binding's parameters.
    .DESCRIPTION
        A script binding runs with bound parameters only. Every supplied name
        must be one the script declares, every mandatory parameter must have a
        value, and values must be scalars or arrays of scalars. Anything else
        refuses the action before the script is started.
    .PARAMETER ParameterInfo
        Parameter descriptions from Get-RemediationScriptInfo.
    .PARAMETER ActionParameters
        Inputs supplied with the action (per-tenant values such as a
        break-glass account id).
    .OUTPUTS
        [PSCustomObject] with Valid, Reason, and Bound (the hashtable to splat).
    .EXAMPLE
        Test-RemediationScriptParameter -ParameterInfo $binding.ParameterInfo -ActionParameters @{ BreakGlassAccountId = @('...') }
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter()]
        [AllowEmptyCollection()]
        [object[]]$ParameterInfo = @(),

        [Parameter()]
        [System.Collections.IDictionary]$ActionParameters
    )

    $bound = @{}
    $supplied = @(if ($null -ne $ActionParameters) { $ActionParameters.Keys | ForEach-Object { [string]$_ } })
    $declared = @($ParameterInfo | ForEach-Object { [string]$_.Name })

    $unknown = @($supplied | Where-Object { $declared -notcontains $_ })
    if ($unknown.Count -gt 0) {
        return [PSCustomObject]@{ Valid = $false; Reason = "parameters-unknown: $(($unknown | Sort-Object) -join ', ')"; Bound = @{} }
    }

    foreach ($name in $supplied) {
        $value = $ActionParameters[$name]
        $info = $ParameterInfo | Where-Object { [string]$_.Name -eq $name } | Select-Object -First 1
        $items = @($value)
        $nonScalar = @($items | Where-Object { $null -ne $_ -and $_ -isnot [string] -and $_ -isnot [ValueType] })
        if ($nonScalar.Count -gt 0) {
            return [PSCustomObject]@{ Valid = $false; Reason = "parameters-invalid: $name must be a value or a list of values"; Bound = @{} }
        }
        $allowed = @($info.ValidValues)
        if ($allowed.Count -gt 0) {
            $rejected = @($items | Where-Object { $allowed -notcontains [string]$_ })
            if ($rejected.Count -gt 0) {
                return [PSCustomObject]@{ Valid = $false; Reason = "parameters-invalid: $name must be one of $($allowed -join ', ')"; Bound = @{} }
            }
        }
        if ($info.IsSwitch) { $bound[[string]$info.Name] = [bool]$value }
        else { $bound[[string]$info.Name] = $value }
    }

    $missing = @($ParameterInfo | Where-Object {
            $_.Mandatory -and (
                -not $bound.ContainsKey([string]$_.Name) -or
                @($bound[[string]$_.Name] | Where-Object { -not [string]::IsNullOrWhiteSpace([string]$_) }).Count -eq 0
            )
        } | ForEach-Object { [string]$_.Name })
    if ($missing.Count -gt 0) {
        return [PSCustomObject]@{ Valid = $false; Reason = "parameters-missing: $(($missing | Sort-Object) -join ', ')"; Bound = @{} }
    }

    # Alternatives: a script whose parameters are mandatory inside named parameter
    # sets (an allow list or a block list) needs exactly one set supplied.
    $sets = [ordered]@{}
    foreach ($info in $ParameterInfo) {
        if ($null -eq $info.PSObject.Properties['ParameterSets']) { continue }
        foreach ($setName in @($info.ParameterSets)) {
            if (-not $setName) { continue }
            if (-not $sets.Contains($setName)) { $sets[$setName] = [System.Collections.Generic.List[string]]::new() }
            $sets[$setName].Add([string]$info.Name)
        }
    }
    if ($sets.Count -gt 0) {
        $suppliedSets = @($sets.Keys | Where-Object {
                $unbound = @($sets[$_] | Where-Object {
                        -not $bound.ContainsKey($_) -or
                        @($bound[$_] | Where-Object { -not [string]::IsNullOrWhiteSpace([string]$_) -and $_ -ne $false }).Count -eq 0
                    })
                $unbound.Count -eq 0
            })
        $choices = @($sets.Keys | ForEach-Object { $sets[$_] -join ' + ' }) -join ' | '
        if ($suppliedSets.Count -eq 0) {
            return [PSCustomObject]@{ Valid = $false; Reason = "parameters-missing: one of $choices"; Bound = @{} }
        }
        if ($suppliedSets.Count -gt 1) {
            return [PSCustomObject]@{ Valid = $false; Reason = "parameters-invalid: supply only one of $choices"; Bound = @{} }
        }
    }

    [PSCustomObject]@{ Valid = $true; Reason = $null; Bound = $bound }
}

function Invoke-RemediationScriptFile {
    <#
    .SYNOPSIS
        Runs one per-check remediation script by path with bound parameters.
    .DESCRIPTION
        The script is invoked with the call operator and a splatted parameter
        table: no string is evaluated. A dry run passes -WhatIf so the script
        reads state and reports the change it would make; a real run passes
        -Confirm:$false because confirmation was already given to the executor.
    .PARAMETER Path
        Full path to the script, from Get-RemediationCommand.
    .PARAMETER Parameters
        Validated parameters from Test-RemediationScriptParameter.
    .PARAMETER DryRun
        Run the script with -WhatIf.
    .OUTPUTS
        The script's step objects (CheckId, Target, Status, Desired, Before,
        After, Message).
    .EXAMPLE
        Invoke-RemediationScriptFile -Path $binding.ScriptPath -Parameters @{} -DryRun $true
    #>
    [Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSUseShouldProcessForStateChangingFunctions', '',
        Justification = 'Confirmation and -WhatIf are handled by the caller (Invoke-RemediationAction) and passed to the script explicitly.')]
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Path,

        [Parameter()]
        [hashtable]$Parameters = @{},

        [Parameter()]
        [bool]$DryRun = $true
    )

    & $Path @Parameters -WhatIf:$DryRun -Confirm:$false
}

function ConvertTo-RemediationScriptOutcome {
    <#
    .SYNOPSIS
        Folds a script's step results into one executor outcome.
    .DESCRIPTION
        A script reports one object per step with Status AlreadyCompliant,
        WhatIf, Applied, VerifyFailed, or Failed. The executor records one
        state per action: any failed step fails the action (steps that did
        apply stay in the evidence); otherwise a step that changed something
        makes it applied (or dryrun); a script with nothing to change is
        skipped with reason already-compliant.
    .PARAMETER Steps
        Step objects returned by the script.
    .PARAMETER DryRun
        Whether the script ran with -WhatIf.
    .OUTPUTS
        [PSCustomObject] with State, Reason, Before, After, IntendedChange, and Steps.
    .EXAMPLE
        ConvertTo-RemediationScriptOutcome -Steps $steps -DryRun $false
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter()]
        [AllowNull()]
        [AllowEmptyCollection()]
        [object[]]$Steps,

        [Parameter()]
        [bool]$DryRun = $true
    )

    $records = @($Steps | Where-Object { $null -ne $_ -and $null -ne $_.PSObject.Properties['Status'] })
    if ($records.Count -eq 0) {
        return [PSCustomObject]@{
            State = 'failed'; Reason = 'script-returned-no-result'
            Before = $null; After = $null; IntendedChange = $null; Steps = @()
        }
    }

    $summaries = @($records | ForEach-Object {
            [ordered]@{
                target  = [string]$_.Target
                status  = [string]$_.Status
                desired = [string]$_.Desired
                message = [string]$_.Message
            }
        })

    # A step that compared named properties reports just those as Evidence;
    # otherwise the whole before/after object is recorded.
    $evidence = @($records | ForEach-Object {
            $focused = if ($null -ne $_.PSObject.Properties['Evidence']) { $_.Evidence } else { $null }
            if ($null -ne $focused) {
                [PSCustomObject]@{
                    Target = [string]$_.Target
                    Before = ConvertTo-RemediationEvidence -Value $focused['Before']
                    After  = ConvertTo-RemediationEvidence -Value $focused['After']
                }
            }
            else {
                [PSCustomObject]@{
                    Target = [string]$_.Target
                    Before = ConvertTo-RemediationEvidence -Value $_.Before
                    After  = ConvertTo-RemediationEvidence -Value $_.After
                }
            }
        })
    if ($evidence.Count -eq 1) {
        $before = $evidence[0].Before
        $after = $evidence[0].After
    }
    else {
        $before = @($evidence | ForEach-Object { [ordered]@{ target = $_.Target; value = $_.Before } })
        $after = @($evidence | ForEach-Object { [ordered]@{ target = $_.Target; value = $_.After } })
    }

    $failed = @($records | Where-Object { [string]$_.Status -in @('Failed', 'VerifyFailed') })
    $pending = @($records | Where-Object { [string]$_.Status -eq 'WhatIf' })
    $applied = @($records | Where-Object { [string]$_.Status -eq 'Applied' })

    $state = 'skipped'
    $reason = 'already-compliant'
    $intended = $null
    if ($failed.Count -gt 0) {
        $state = 'failed'
        $reason = ($failed | ForEach-Object { "$($_.Target): $($_.Message)" }) -join '; '
    }
    elseif ($DryRun) {
        if ($pending.Count -gt 0) {
            $state = 'dryrun'
            $reason = 'dryrun'
            $intended = @($pending | ForEach-Object { [ordered]@{ target = [string]$_.Target; desired = [string]$_.Desired } })
        }
    }
    elseif ($pending.Count -gt 0) {
        # A real run never passes -WhatIf, so a step that still reports WhatIf did not apply.
        $state = 'failed'
        $reason = ($pending | ForEach-Object { "$($_.Target): change was not applied" }) -join '; '
    }
    elseif ($applied.Count -gt 0) {
        $state = 'applied'
        $reason = $null
    }

    if ($state -ne 'applied' -and $state -ne 'failed') { $after = $null }

    [PSCustomObject]@{
        State          = $state
        Reason         = $reason
        Before         = $before
        After          = $after
        IntendedChange = $intended
        Steps          = $summaries
    }
}

function Invoke-RemediationAction {
    <#
    .SYNOPSIS
        Executes one allowlisted remediation action behind gates with confirmation.
    .DESCRIPTION
        Gated executor contract per EPIC-006 SPEC.md section 8 and
        06-remediation.md sections 2.2, 3.2, and 8. The check id resolves to
        a typed or script command binding via Get-RemediationCommand (table
        lookup; never string evaluation, never Invoke-Expression). A typed
        binding runs a typed function in this file. A script binding runs the
        check's reviewed script under Remediate/Scripts by path with bound
        parameters: with -WhatIf on a dry run, for real otherwise. Unknown
        commands are refused with state 'not-implemented'. Gates evaluate through
        Test-RemediationGate and any non-planned decision stops the action
        before any tenant call. Confirmation is enforced with
        SupportsShouldProcess (ConfirmImpact High): -WhatIf or -DryRun
        reports the intended change without writing, and a real apply
        captures before/after around the typed call. The executor never signs
        in: the caller (the portal worker, or an operator's own session) has
        already connected the services the binding needs. -TenantCredential is
        passed through to typed actions untouched and is never resolved here.
    .PARAMETER CheckId
        The finding CheckId, with or without the sub-number suffix.
    .PARAMETER TenantId
        Target tenant for the action. Compared against the caller scope gate.
    .PARAMETER TenantCredential
        Opaque tenant credential passed through to the typed action.
    .PARAMETER CallerContext
        Caller shape from the BFF (Permissions + TenantScope), passed to the
        gates unchanged.
    .PARAMETER CommandBinding
        Pre-resolved Get-RemediationCommand output. Resolved internally when
        omitted. Accepts caller-supplied bindings so tests can exercise the
        executor without tenant access.
    .PARAMETER LicenseMinimum
        Registry licensing.minimum for the check, passed to the gates.
    .PARAMETER RequiredServicePlans
        Service plan IDs from licensing-overlay.json for the check.
    .PARAMETER TenantServicePlans
        Service plan IDs active in the target tenant.
    .PARAMETER ServiceAvailable
        Whether the backing service for the check section is connected.
    .PARAMETER TenantReadOnly
        Tenant or global read-only flag.
    .PARAMETER RequiredPermission
        Permission the caller must hold. Defaults to remediation.apply.
    .PARAMETER AllowlistPath
        Path to the admin-managed allowlist file. Used unless
        AllowlistCheckIds is supplied.
    .PARAMETER AllowlistCheckIds
        Explicit allowlist membership, forwarded to the gates.
    .PARAMETER Actor
        Optional caller identity recorded on the result.
    .PARAMETER DryRun
        Explicit dry-run switch with the same semantics as -WhatIf: capture
        before, report the intended change, write nothing.
    .PARAMETER ActionParameters
        Per-tenant inputs for a script binding (for example a break-glass
        account id). Names must match the script's declared parameters;
        unknown names and missing mandatory values refuse the action. Ignored
        for typed bindings, whose parameters are fixed.
    .PARAMETER GetState
        Test seam: scriptblock returning current state instead of calling the
        tenant. Production callers omit it.
    .PARAMETER ApplyChange
        Test seam: scriptblock performing the change and returning the
        post-apply state instead of calling the tenant. Never invoked on the
        dry-run path. Production callers omit it.
    .PARAMETER InvokeScript
        Test seam for script bindings: scriptblock (path, parameters, dryRun)
        returning the script's step objects instead of running the file.
        Production callers omit it.
    .OUTPUTS
        [PSCustomObject] with CheckId, RegistryKey, TenantId, State
        (dryrun | applied | skipped | rejected | failed | not-implemented),
        Reason, CommandName, Parameters, Before, After, IntendedChange,
        DryRun, Actor, AppliedAt, and GateDecision. Script bindings also
        return Steps (target, status, desired, message per script step).
    .EXAMPLE
        Invoke-RemediationAction -CheckId 'SPO-SHARING-001.1' -TenantId 'tenant-a' -CallerContext $ctx -AllowlistCheckIds @('SPO-SHARING-001') -WhatIf
    #>
    [Diagnostics.CodeAnalysis.SuppressMessageAttribute('PSAvoidUsingPlainTextForPassword', 'TenantCredential',
        Justification = 'TenantCredential is the auth hashtable from Resolve-TenantCredential (client id plus certificate reference or SecureString secret), never a plain-text password.')]
    [CmdletBinding(SupportsShouldProcess, ConfirmImpact = 'High')]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory, ValueFromPipeline, ValueFromPipelineByPropertyName)]
        [ValidateNotNullOrEmpty()]
        [string]$CheckId,

        [Parameter()]
        [string]$TenantId,

        [Parameter()]
        [object]$TenantCredential,

        [Parameter()]
        [object]$CallerContext,

        [Parameter()]
        [object]$CommandBinding,

        [Parameter()]
        [string]$LicenseMinimum,

        [Parameter()]
        [string[]]$RequiredServicePlans = @(),

        [Parameter()]
        [string[]]$TenantServicePlans = @(),

        [Parameter()]
        [bool]$ServiceAvailable = $true,

        [Parameter()]
        [bool]$TenantReadOnly = $false,

        [Parameter()]
        [string]$RequiredPermission = 'remediation.apply',

        [Parameter()]
        [string]$AllowlistPath,

        [Parameter()]
        [string[]]$AllowlistCheckIds,

        [Parameter()]
        [string]$Actor,

        [Parameter()]
        [switch]$DryRun,

        [Parameter()]
        [System.Collections.IDictionary]$ActionParameters,

        [Parameter()]
        [scriptblock]$GetState,

        [Parameter()]
        [scriptblock]$ApplyChange,

        [Parameter()]
        [scriptblock]$InvokeScript
    )

    process {
        $registryKey = $CheckId -replace '\.\d+$', ''
        $appliedAt = (Get-Date).ToUniversalTime().ToString('o')

        if ($null -eq $CommandBinding) {
            $bindingCommand = Get-Command -Name Get-RemediationCommand -ErrorAction SilentlyContinue
            if ($null -eq $bindingCommand) {
                . (Join-Path -Path $PSScriptRoot -ChildPath 'Get-RemediationCommand.ps1')
            }
            $CommandBinding = Get-RemediationCommand -CheckId $CheckId
        }

        if ($CommandBinding.Kind -notin @('typed', 'script')) {
            [PSCustomObject]@{
                CheckId       = $CheckId
                RegistryKey   = $registryKey
                TenantId      = $TenantId
                State         = 'not-implemented'
                Reason        = 'not-implemented'
                CommandName   = $CommandBinding.CommandName
                Parameters    = $CommandBinding.Parameters
                Before        = $null
                After         = $null
                IntendedChange = $null
                DryRun        = $false
                Actor         = $Actor
                AppliedAt     = $appliedAt
                GateDecision  = $null
            }
            return
        }

        $gateCommand = Get-Command -Name Test-RemediationGate -ErrorAction SilentlyContinue
        if ($null -eq $gateCommand) {
            . (Join-Path -Path $PSScriptRoot -ChildPath 'Test-RemediationGate.ps1')
        }
        $gateParams = @{
            CheckId              = $CheckId
            ServiceAvailable     = $ServiceAvailable
            TenantReadOnly       = $TenantReadOnly
            RequiredPermission   = $RequiredPermission
        }
        if (-not [string]::IsNullOrWhiteSpace($TenantId)) { $gateParams['TenantId'] = $TenantId }
        if ($null -ne $CallerContext) { $gateParams['CallerContext'] = $CallerContext }
        if (-not [string]::IsNullOrWhiteSpace($LicenseMinimum)) { $gateParams['LicenseMinimum'] = $LicenseMinimum }
        if ($RequiredServicePlans.Count -gt 0) { $gateParams['RequiredServicePlans'] = $RequiredServicePlans }
        if ($TenantServicePlans.Count -gt 0) { $gateParams['TenantServicePlans'] = $TenantServicePlans }
        if (-not [string]::IsNullOrWhiteSpace($AllowlistPath)) { $gateParams['AllowlistPath'] = $AllowlistPath }
        if ($null -ne $AllowlistCheckIds) { $gateParams['AllowlistCheckIds'] = $AllowlistCheckIds }
        if (-not [string]::IsNullOrWhiteSpace($Actor)) { $gateParams['Actor'] = $Actor }
        $gateDecision = Test-RemediationGate @gateParams

        if ($gateDecision.Decision -ne 'planned') {
            [PSCustomObject]@{
                CheckId        = $CheckId
                RegistryKey    = $registryKey
                TenantId       = $TenantId
                State          = $gateDecision.Decision
                Reason         = $gateDecision.Reason
                CommandName    = $CommandBinding.CommandName
                Parameters     = $CommandBinding.Parameters
                Before         = $null
                After          = $null
                IntendedChange = $null
                DryRun         = $false
                Actor          = $Actor
                AppliedAt      = $appliedAt
                GateDecision   = $gateDecision
            }
            return
        }

        if ($CommandBinding.Kind -eq 'script') {
            $scriptResult = [ordered]@{
                CheckId        = $CheckId
                RegistryKey    = $registryKey
                TenantId       = $TenantId
                State          = $null
                Reason         = $null
                CommandName    = $CommandBinding.CommandName
                Parameters     = @{}
                Before         = $null
                After          = $null
                IntendedChange = $null
                DryRun         = $false
                Actor          = $Actor
                AppliedAt      = $appliedAt
                GateDecision   = $gateDecision
                Steps          = @()
            }

            $parameterCheck = Test-RemediationScriptParameter -ParameterInfo @($CommandBinding.ParameterInfo) -ActionParameters $ActionParameters
            if (-not $parameterCheck.Valid) {
                $scriptResult.State = 'skipped'
                $scriptResult.Reason = $parameterCheck.Reason
                [PSCustomObject]$scriptResult
                return
            }
            $scriptResult.Parameters = $parameterCheck.Bound

            $scriptTarget = if ([string]::IsNullOrWhiteSpace($TenantId)) { "check $registryKey" } else { "check $registryKey on tenant $TenantId" }
            $scriptDryRun = $DryRun.IsPresent -or -not $PSCmdlet.ShouldProcess($scriptTarget, "Apply remediation $($CommandBinding.CommandName)")
            $scriptResult.DryRun = $scriptDryRun

            try {
                if ($null -ne $InvokeScript) {
                    $steps = @(& $InvokeScript $CommandBinding.ScriptPath $parameterCheck.Bound $scriptDryRun)
                }
                else {
                    $steps = @(Invoke-RemediationScriptFile -Path $CommandBinding.ScriptPath -Parameters $parameterCheck.Bound -DryRun $scriptDryRun)
                }
            }
            catch {
                $scriptResult.State = 'failed'
                $scriptResult.Reason = $_.Exception.Message
                [PSCustomObject]$scriptResult
                return
            }

            $outcome = ConvertTo-RemediationScriptOutcome -Steps $steps -DryRun $scriptDryRun
            $scriptResult.State = $outcome.State
            $scriptResult.Reason = $outcome.Reason
            $scriptResult.Before = $outcome.Before
            $scriptResult.After = $outcome.After
            $scriptResult.IntendedChange = $outcome.IntendedChange
            $scriptResult.Steps = $outcome.Steps
            [PSCustomObject]$scriptResult
            return
        }

        $readParams = @{
            CommandName      = $CommandBinding.CommandName
            Parameters       = $CommandBinding.Parameters
            TenantCredential = $TenantCredential
        }
        if ($null -ne $GetState) {
            $before = & $GetState
        }
        else {
            $before = Get-RemediationTypedState @readParams
        }

        $targetDescription = if ([string]::IsNullOrWhiteSpace($TenantId)) { "check $registryKey" } else { "check $registryKey on tenant $TenantId" }
        $operationDescription = "Apply remediation $($CommandBinding.CommandName)"

        if ($DryRun.IsPresent -or -not $PSCmdlet.ShouldProcess($targetDescription, $operationDescription)) {
            [PSCustomObject]@{
                CheckId        = $CheckId
                RegistryKey    = $registryKey
                TenantId       = $TenantId
                State          = 'dryrun'
                Reason         = 'dryrun'
                CommandName    = $CommandBinding.CommandName
                Parameters     = $CommandBinding.Parameters
                Before         = $before
                After          = $null
                IntendedChange = $CommandBinding.Parameters
                DryRun         = $true
                Actor          = $Actor
                AppliedAt      = $appliedAt
                GateDecision   = $gateDecision
            }
            return
        }

        try {
            if ($null -ne $ApplyChange) {
                $after = & $ApplyChange
            }
            else {
                $after = Invoke-RemediationTypedApply @readParams
            }
        }
        catch {
            [PSCustomObject]@{
                CheckId        = $CheckId
                RegistryKey    = $registryKey
                TenantId       = $TenantId
                State          = 'failed'
                Reason         = $_.Exception.Message
                CommandName    = $CommandBinding.CommandName
                Parameters     = $CommandBinding.Parameters
                Before         = $before
                After          = $null
                IntendedChange = $null
                DryRun         = $false
                Actor          = $Actor
                AppliedAt      = $appliedAt
                GateDecision   = $gateDecision
            }
            return
        }

        [PSCustomObject]@{
            CheckId        = $CheckId
            RegistryKey    = $registryKey
            TenantId       = $TenantId
            State          = 'applied'
            Reason         = $null
            CommandName    = $CommandBinding.CommandName
            Parameters     = $CommandBinding.Parameters
            Before         = $before
            After          = $after
            IntendedChange = $null
            DryRun         = $false
            Actor          = $Actor
            AppliedAt      = $appliedAt
            GateDecision   = $gateDecision
        }
    }
}
