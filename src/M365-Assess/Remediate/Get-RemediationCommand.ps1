# Typed bindings (EPIC-006 SPEC.md section 11 item 1). Each entry binds a
# registry check to a typed action implemented in Invoke-RemediationAction.ps1
# with fixed, code-reviewed parameters. Services names the worker connections
# the action needs (Connect-WorkerTenant service names).
$script:RemediationTypedCommands = @{
    'ENTRA-SECDEFAULT-001' = @{
        CommandName = 'Set-EntraSecurityDefaultsState'
        Parameters  = @{ IsEnabled = $true }
        Services    = @('Graph')
    }
    'ENTRA-GUEST-001'      = @{
        CommandName = 'Set-EntraGuestUserRole'
        Parameters  = @{ GuestUserRoleId = '2af84b1e-32c8-42b7-82bc-daa82404023b' }
        Services    = @('Graph')
    }
    'ENTRA-GUEST-002'      = @{
        CommandName = 'Set-EntraInvitePolicy'
        Parameters  = @{ AllowInvitesFrom = 'adminsAndGuestInviters' }
        Services    = @('Graph')
    }
    'SPO-SHARING-001'      = @{
        CommandName = 'Set-SpoSharingCapability'
        Parameters  = @{ SharingCapability = 'ExistingExternalUserSharingOnly' }
        Services    = @('SharePoint')
    }
    'SPO-SHARING-004'      = @{
        CommandName = 'Set-SpoDefaultSharingLinkType'
        Parameters  = @{ DefaultSharingLinkType = 'Direct' }
        Services    = @('SharePoint')
    }
    'SPO-SHARING-007'      = @{
        CommandName = 'Set-SpoDefaultLinkPermission'
        Parameters  = @{ DefaultLinkPermission = 'View' }
        Services    = @('SharePoint')
    }
}

# Script bindings (EPIC-006 SPEC.md section 11 item 1, revised): a check with no
# typed binding resolves to its reviewed script file under Remediate/Scripts.
# The file is found by enumerating that folder, never by building a path from
# the check id, and it is run by path with bound parameters, never as a string.
$script:RemediationScriptRoot = Join-Path -Path $PSScriptRoot -ChildPath 'Scripts'
$script:RemediationScriptIndexCache = @{}
$script:RemediationScriptInfoCache = @{}

# Assert-RemediationConnection service names (the script contract) mapped to the
# worker connection names (Connect-WorkerTenant). Azure has no worker connection.
$script:RemediationScriptServiceMap = @{
    'Graph'              = 'Graph'
    'ExchangeOnline'     = 'ExchangeOnline'
    'SecurityCompliance' = 'Purview'
    'SharePoint'         = 'SharePoint'
    'Teams'              = 'Teams'
    'PowerBI'            = 'PowerBI'
    'Azure'              = 'Azure'
}

function Get-RemediationScriptIndex {
    <#
    .SYNOPSIS
        Maps registry check ids to their per-check remediation script files.
    .DESCRIPTION
        Enumerates Remediate/Scripts/<Collector>/<CheckId>.ps1 once per process
        and returns a check id to full path table. The Common folder holds
        shared helpers, not check scripts, and is skipped. Lookups against this
        table are the only way a check id reaches a script path, so a crafted
        id cannot name a file outside the folder.
    .PARAMETER ScriptRoot
        Folder holding the per-collector script folders. Defaults to
        Remediate/Scripts.
    .OUTPUTS
        [hashtable] of check id to script full path.
    .EXAMPLE
        (Get-RemediationScriptIndex)['EXO-ADDINS-001']
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter()]
        [string]$ScriptRoot
    )

    if (-not $ScriptRoot) { $ScriptRoot = $script:RemediationScriptRoot }
    $ScriptRoot = [System.IO.Path]::GetFullPath($ScriptRoot)

    if (-not $script:RemediationScriptIndexCache.ContainsKey($ScriptRoot)) {
        $index = @{}
        if (Test-Path -LiteralPath $ScriptRoot -PathType Container) {
            $folders = Get-ChildItem -LiteralPath $ScriptRoot -Directory | Where-Object { $_.Name -ne 'Common' }
            foreach ($folder in $folders) {
                foreach ($file in (Get-ChildItem -LiteralPath $folder.FullName -Filter '*.ps1' -File)) {
                    $index[$file.BaseName] = $file.FullName
                }
            }
        }
        $script:RemediationScriptIndexCache[$ScriptRoot] = $index
    }
    $script:RemediationScriptIndexCache[$ScriptRoot]
}

function Get-RemediationScriptInfo {
    <#
    .SYNOPSIS
        Reads a remediation script's services, Graph scopes, and parameters.
    .DESCRIPTION
        Parses the script with the PowerShell parser (nothing is executed) and
        returns what the executor needs to run it: the services named on its
        Assert-RemediationConnection call, the Graph scopes it declares, and
        its parameter block (name, type, mandatory, allowed values).
    .PARAMETER Path
        Full path to the remediation script.
    .OUTPUTS
        [PSCustomObject] with Path, Services (worker connection names),
        GraphScopes, and Parameters (Name, Type, Mandatory, ParameterSets,
        IsSwitch, ValidValues). Mandatory means required on every run.
        ParameterSets lists the parameter sets a parameter is mandatory in: a
        script that offers alternatives (an allow list or a block list) needs
        exactly one of those sets supplied, not all of them.
    .EXAMPLE
        Get-RemediationScriptInfo -Path (Get-RemediationScriptIndex)['CA-LEGACYAUTH-001']
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Path
    )

    $Path = [System.IO.Path]::GetFullPath($Path)
    if ($script:RemediationScriptInfoCache.ContainsKey($Path)) {
        return $script:RemediationScriptInfoCache[$Path]
    }

    $tokens = $null
    $parseErrors = $null
    $ast = [System.Management.Automation.Language.Parser]::ParseFile($Path, [ref]$tokens, [ref]$parseErrors)

    $services = [System.Collections.Generic.List[string]]::new()
    $graphScopes = [System.Collections.Generic.List[string]]::new()
    $asserts = $ast.FindAll({
            param($node)
            $node -is [System.Management.Automation.Language.CommandAst] -and
            $node.GetCommandName() -eq 'Assert-RemediationConnection'
        }, $true)
    foreach ($assert in $asserts) {
        $current = $null
        foreach ($element in $assert.CommandElements) {
            if ($element -is [System.Management.Automation.Language.CommandParameterAst]) {
                $current = $element.ParameterName
                continue
            }
            if ($null -eq $current) { continue }
            $values = @($element.FindAll({
                        param($node)
                        $node -is [System.Management.Automation.Language.StringConstantExpressionAst]
                    }, $true) | ForEach-Object { $_.Value })
            foreach ($value in $values) {
                if ($current -eq 'Service') {
                    $mapped = $script:RemediationScriptServiceMap[$value]
                    if ($mapped -and -not $services.Contains($mapped)) { $services.Add($mapped) }
                }
                elseif ($current -eq 'GraphScope') {
                    if (-not $graphScopes.Contains($value)) { $graphScopes.Add($value) }
                }
            }
        }
    }

    $parameters = [System.Collections.Generic.List[object]]::new()
    if ($null -ne $ast.ParamBlock) {
        foreach ($parameter in $ast.ParamBlock.Parameters) {
            $mandatory = $false
            $mandatorySets = [System.Collections.Generic.List[string]]::new()
            $validValues = @()
            foreach ($attribute in $parameter.Attributes) {
                if ($attribute -isnot [System.Management.Automation.Language.AttributeAst]) { continue }
                $attributeName = $attribute.TypeName.Name
                if ($attributeName -eq 'Parameter') {
                    $attributeMandatory = $false
                    $attributeSet = ''
                    foreach ($named in $attribute.NamedArguments) {
                        if ($named.ArgumentName -eq 'Mandatory') {
                            # [Parameter(Mandatory)] and [Parameter(Mandatory = $true)] both count.
                            if ($named.ExpressionOmitted -or $named.Argument.Extent.Text -eq '$true') { $attributeMandatory = $true }
                        }
                        elseif ($named.ArgumentName -eq 'ParameterSetName') {
                            $attributeSet = [string]$named.Argument.Value
                        }
                    }
                    # Mandatory inside a named parameter set is one alternative among
                    # several, not a requirement of every run.
                    if ($attributeMandatory -and $attributeSet) {
                        if (-not $mandatorySets.Contains($attributeSet)) { $mandatorySets.Add($attributeSet) }
                    }
                    elseif ($attributeMandatory) { $mandatory = $true }
                }
                elseif ($attributeName -eq 'ValidateSet') {
                    $validValues = @($attribute.PositionalArguments | ForEach-Object { $_.Value })
                }
            }
            $typeName = [string]$parameter.StaticType.Name
            $parameters.Add([PSCustomObject]@{
                    Name        = $parameter.Name.VariablePath.UserPath
                    Type        = $typeName
                    Mandatory   = $mandatory
                    ParameterSets = $mandatorySets.ToArray()
                    IsSwitch    = ($typeName -eq 'SwitchParameter')
                    ValidValues = $validValues
                }) | Out-Null
        }
    }

    $info = [PSCustomObject]@{
        Path        = $Path
        Services    = $services.ToArray()
        GraphScopes = $graphScopes.ToArray()
        Parameters  = $parameters.ToArray()
    }
    $script:RemediationScriptInfoCache[$Path] = $info
    $info
}

function Get-RemediationCommand {
    <#
    .SYNOPSIS
        Maps a finding CheckId to its command binding.
    .DESCRIPTION
        Command-binding layer per EPIC-006 SPEC.md section 11 item 1 and
        06-remediation.md section 2.2. A check id resolves, in order, to:

          - a typed binding: a typed function name plus fixed parameters from
            the table in this file;
          - a script binding: the check's reviewed script file under
            Remediate/Scripts, found by enumerating that folder;
          - nothing: Kind 'not-implemented', which the executor refuses.

        Registry remediation.powershell.command strings are data and are never
        evaluated. Both lookups are table lookups, so there is no
        string-evaluation path to misuse. A binding only says a check can be
        executed; the validation matrix and the allowlist still decide whether
        it may be.
    .PARAMETER CheckId
        The finding CheckId, with or without the sub-number suffix. The
        trailing .\d+ suffix is stripped to key the binding tables, matching
        Resolve-Remediation.
    .PARAMETER ScriptRoot
        Folder holding the per-check scripts. Defaults to Remediate/Scripts.
        Tests pass a fixture folder.
    .OUTPUTS
        [PSCustomObject] with CheckId, RegistryKey, Kind
        (typed | script | not-implemented), CommandName, Parameters, Services,
        ScriptPath, ParameterInfo, GraphScopes, and Reason.
    .EXAMPLE
        Get-RemediationCommand -CheckId 'SPO-SHARING-001.2'
    .EXAMPLE
        Get-RemediationCommand -CheckId 'EXO-ADDINS-001'
    #>
    [CmdletBinding()]
    [OutputType([PSCustomObject])]
    param(
        [Parameter(Mandatory, ValueFromPipeline, ValueFromPipelineByPropertyName)]
        [ValidateNotNullOrEmpty()]
        [string]$CheckId,

        [Parameter()]
        [string]$ScriptRoot
    )

    process {
        $registryKey = $CheckId -replace '\.\d+$', ''
        $binding = $script:RemediationTypedCommands[$registryKey]

        if ($null -ne $binding) {
            [PSCustomObject]@{
                CheckId       = $CheckId
                RegistryKey   = $registryKey
                Kind          = 'typed'
                CommandName   = $binding.CommandName
                Parameters    = $binding.Parameters.Clone()
                Services      = @($binding.Services)
                ScriptPath    = $null
                ParameterInfo = @()
                GraphScopes   = @()
                Reason        = $null
            }
            return
        }

        $indexParams = @{}
        if ($ScriptRoot) { $indexParams['ScriptRoot'] = $ScriptRoot }
        $scriptIndex = Get-RemediationScriptIndex @indexParams
        if ($scriptIndex.ContainsKey($registryKey)) {
            $scriptPath = [string]$scriptIndex[$registryKey]
            $info = Get-RemediationScriptInfo -Path $scriptPath
            $collector = Split-Path -Path (Split-Path -Path $scriptPath -Parent) -Leaf
            [PSCustomObject]@{
                CheckId       = $CheckId
                RegistryKey   = $registryKey
                Kind          = 'script'
                CommandName   = "Scripts/$collector/$registryKey.ps1"
                Parameters    = @{}
                Services      = @($info.Services)
                ScriptPath    = $scriptPath
                ParameterInfo = @($info.Parameters)
                GraphScopes   = @($info.GraphScopes)
                Reason        = $null
            }
            return
        }

        [PSCustomObject]@{
            CheckId       = $CheckId
            RegistryKey   = $registryKey
            Kind          = 'not-implemented'
            CommandName   = $null
            Parameters    = @{}
            Services      = @()
            ScriptPath    = $null
            ParameterInfo = @()
            GraphScopes   = @()
            Reason        = 'not-implemented'
        }
    }
}
