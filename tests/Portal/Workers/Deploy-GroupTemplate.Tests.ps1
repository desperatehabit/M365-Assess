BeforeAll {
    $script:repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '../../..')).Path
    $script:worker = Join-Path $script:repoRoot 'portal/workers/M365Portal.Workers/Deploy-GroupTemplate.ps1'
    $script:entrypoint = Join-Path $script:repoRoot 'portal/workers/deploy-group-template.ps1'

    function global:Invoke-MgGraphRequest {
        param($Method, $Uri, $Body)
    }
    function global:New-DistributionGroup {
        [CmdletBinding()]
        param($Name, $DisplayName, $Alias, $Type, $Description, $RequireSenderAuthenticationEnabled, $Confirm)
    }
    function global:Set-DistributionGroup {
        [CmdletBinding()]
        param($Identity, $ManagedBy, [switch]$BypassSecurityGroupManagerCheck, $Confirm)
    }
    function global:Add-DistributionGroupMember {
        [CmdletBinding()]
        param($Identity, $Member, [switch]$BypassSecurityGroupManagerCheck, $Confirm)
    }

    . $script:worker
}

Describe 'Deploy-GroupTemplate worker (T-0266)' {

    Context 'the worker files' {
        It 'ships the worker functions and the entrypoint' {
            Test-Path -LiteralPath $script:worker | Should -BeTrue
            Test-Path -LiteralPath $script:entrypoint | Should -BeTrue
            (Get-Command Invoke-DeployGroupTemplate -CommandType Function) | Should -Not -BeNullOrEmpty
            (Get-Command Resolve-GroupTemplateName -CommandType Function) | Should -Not -BeNullOrEmpty
            (Get-Command Read-DeployGroupTemplateJob -CommandType Function) | Should -Not -BeNullOrEmpty
        }
    }

    Context 'Template name resolution and variables' {
        It 'resolves prefix, suffix, and variable tokens' {
            $naming = @{
                prefix = 'GRP-'
                suffix = '-Team'
                pattern = '{prefix}{department}-{name}{suffix}'
                conflictBehavior = 'block'
            }
            $vars = @{ department = 'Finance' }
            $res = Resolve-GroupTemplateName -BaseName 'Standard' -Naming $naming -Variables $vars
            $res.ResolvedName | Should -Be 'GRP-Finance-Standard-Team'
            $res.ConflictBehavior | Should -Be 'block'
        }
    }

    Context 'Deploy planning and execution' {
        BeforeEach {
            Mock Invoke-MgGraphRequest {
                param($Method, $Uri, $Body)
                if ($Method -eq 'GET' -and $Uri -like '*displayName eq*Existing*') {
                    return @{ value = @(@{ id = 'grp-old'; displayName = 'Existing Group' }) }
                }
                if ($Method -eq 'GET' -and $Uri -like '*displayName eq*') {
                    return @{ value = @() }
                }
                if ($Method -eq 'POST' -and $Uri -like '*/groups') {
                    return @{ id = 'grp-deployed-1'; displayName = 'Deployed Group' }
                }
                if ($Method -eq 'POST' -and $Uri -like '*/owners*') {
                    return @{}
                }
                if ($Method -eq 'POST' -and $Uri -like '*/members*') {
                    if ($Body -match 'bad-user') {
                        throw "User bad-user not found"
                    }
                    return @{}
                }
            }
        }

        It 'DryRun returns resolved plan and detects name conflict' {
            $template = @{
                id = 'tpl-1'
                name = 'Existing Group'
                groupType = 'security'
                naming = @{ conflictBehavior = 'block' }
            }
            $plan = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $true
            $plan.valid | Should -BeFalse
            $plan.conflict | Should -BeTrue
            $plan.conflictError | Should -Match 'Name conflict'
        }

        It 'DryRun returns valid plan when no conflict exists' {
            $template = @{
                id = 'tpl-2'
                name = 'Unique Group'
                groupType = 'security'
                owners = @('owner-1')
                members = @('member-1')
            }
            $plan = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $true
            $plan.valid | Should -BeTrue
            $plan.conflict | Should -BeFalse
            $plan.targetName | Should -Be 'Unique Group'
        }

        It 'applies deployment, creates group, adds owners and members, and records deployment' {
            $template = @{
                id = 'tpl-3'
                name = 'Unique Group'
                groupType = 'security'
                owners = @('owner-1')
                members = @('member-1')
            }
            $res = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $false -CreatedBy 'admin@example.com'
            $res.success | Should -BeTrue
            $res.deployment | Should -Not -BeNullOrEmpty
            $res.deployment.state | Should -Be 'succeeded'
            $res.deployment.results.Count | Should -Be 3
            $res.auditEvent.action | Should -Be 'group-template.deploy'
        }

        It 'reports partial failure when member add fails' {
            $template = @{
                id = 'tpl-4'
                name = 'Unique Group'
                groupType = 'security'
                owners = @('owner-1')
                members = @('bad-user')
            }
            $res = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $false
            $res.deployment.state | Should -Be 'partial'
            $memberStep = $res.deployment.results | Where-Object { $_.step -eq 'addMember' }
            $memberStep.status | Should -Be 'failed'
            $memberStep.error | Should -Match 'bad-user'
        }

        It 'waits for a new group to reach Graph before adding its owners and members' {
            $script:ownerAttempts = 0
            Mock Start-Sleep { }
            Mock Invoke-MgGraphRequest {
                param($Method, $Uri, $Body)
                if ($Method -eq 'GET' -and $Uri -like '*displayName eq*') { return @{ value = @() } }
                if ($Method -eq 'GET') { return @{ id = 'u-1' } }
                if ($Uri -like '*/groups') { return @{ id = 'grp-deployed-1' } }
                if ($Uri -like '*/owners*') {
                    $script:ownerAttempts++
                    if ($script:ownerAttempts -le 2) {
                        throw 'Response status code does not indicate success: NotFound (Not Found).'
                    }
                }
                return $null
            }
            $template = @{ id = 'tpl-17'; name = 'Unique Group'; groupType = 'security'; owners = @('owner-1'); members = @('member-1') }
            $res = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $false

            $res.deployment.state | Should -Be 'succeeded'
            $script:ownerAttempts | Should -Be 3
            Should -Invoke Start-Sleep -Times 2 -Exactly
        }

        It 'fails a principal that is not in the tenant at once, without waiting' {
            Mock Start-Sleep { }
            Mock Invoke-MgGraphRequest {
                param($Method, $Uri, $Body)
                if ($Method -eq 'GET' -and $Uri -like '*displayName eq*') { return @{ value = @() } }
                if ($Method -eq 'GET' -and $Uri -like '*/users/gone*') {
                    throw 'Response status code does not indicate success: NotFound (Not Found).'
                }
                if ($Method -eq 'GET') { return @{ id = 'u-1' } }
                if ($Uri -like '*/groups') { return @{ id = 'grp-deployed-1' } }
                return $null
            }
            $template = @{ id = 'tpl-18'; name = 'Unique Group'; groupType = 'security'; members = @('member-1', 'gone@example.com') }
            $res = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $false

            $res.deployment.state | Should -Be 'partial'
            $failed = @($res.deployment.results | Where-Object -FilterScript { $_.status -eq 'failed' })
            $failed.Count | Should -Be 1
            $failed[0].error | Should -Be "'gone@example.com' was not found in this tenant."
            Should -Invoke Start-Sleep -Times 0 -Exactly
            Should -Invoke Invoke-MgGraphRequest -Times 1 -Exactly -ParameterFilter { $Uri -like '*/members*' }
        }

        It 'reports the reason for a failed step, not the whole HTTP response' {
            Mock Invoke-MgGraphRequest {
                param($Method, $Uri, $Body)
                if ($Method -eq 'GET') { return @{ value = @() } }
                $record = [System.Management.Automation.ErrorRecord]::new(
                    [System.Exception]::new('Response status code does not indicate success: Forbidden (Forbidden).'),
                    'GraphError',
                    [System.Management.Automation.ErrorCategory]::InvalidOperation,
                    $null
                )
                $record.ErrorDetails = [System.Management.Automation.ErrorDetails]::new(
                    "POST https://graph.microsoft.com/v1.0/groups`nHTTP/2.0 403 Forbidden`nrequest-id: 0`n`n" +
                    '{"error":{"code":"Authorization_RequestDenied","message":"Insufficient privileges to complete the operation."}}'
                )
                throw $record
            }
            $template = @{ id = 'tpl-19'; name = 'Unique Group'; groupType = 'security' }
            $res = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $false

            $res.deployment.state | Should -Be 'failed'
            $res.deployment.results[0].error |
                Should -Be 'Response status code does not indicate success: Forbidden (Forbidden). Authorization_RequestDenied: Insufficient privileges to complete the operation.'
        }

        It 'creates a Microsoft 365 group through Graph as a mail-enabled Unified group' {
            $template = @{ id = 'tpl-5'; name = 'Unique Group'; groupType = 'm365' }
            $res = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $false
            $res.deployment.state | Should -Be 'succeeded'
            Should -Invoke Invoke-MgGraphRequest -Times 1 -Exactly -ParameterFilter {
                $Method -eq 'POST' -and $Uri -like '*/groups' -and
                ($Body | ConvertFrom-Json).mailEnabled -eq $true -and
                ($Body | ConvertFrom-Json).groupTypes -contains 'Unified'
            }
        }

        It 'does not ask Graph for a mail-enabled group when the type is security' {
            $template = @{ id = 'tpl-6'; name = 'Unique Group'; groupType = 'security' }
            $null = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $false
            Should -Invoke Invoke-MgGraphRequest -Times 1 -Exactly -ParameterFilter {
                $Method -eq 'POST' -and $Uri -like '*/groups' -and
                ($Body | ConvertFrom-Json).mailEnabled -eq $false -and
                ($Body | ConvertFrom-Json).securityEnabled -eq $true
            }
        }
    }

    Context 'Dynamic group templates' {
        BeforeEach {
            Mock Invoke-MgGraphRequest {
                param($Method, $Uri, $Body)
                if ($Method -eq 'GET' -and $Uri -like '*displayName eq*') {
                    return @{ value = @() }
                }
                if ($Method -eq 'GET') {
                    return @{ id = 'u-1'; mail = $null }
                }
                if ($Method -eq 'POST' -and $Uri -like '*/groups') {
                    return @{ id = 'grp-dyn-1' }
                }
                if ($Uri -like '*/members*') {
                    throw 'Graph refuses to add a member to a dynamic group'
                }
                return @{}
            }
        }

        It 'creates a dynamic group from the rule in the template settings' {
            $template = @{
                id        = 'tpl-13'
                name      = 'Sales'
                groupType = 'dynamic'
                owners    = @('owner-1')
                settings  = @{ dynamicRule = ' (user.department -eq "Sales") ' }
            }
            $res = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $false

            $res.deployment.state | Should -Be 'succeeded'
            $res.plan.diff | Should -Contain 'Set dynamic membership rule: (user.department -eq "Sales")'
            Should -Invoke Invoke-MgGraphRequest -Times 1 -Exactly -ParameterFilter {
                $Method -eq 'POST' -and $Uri -like '*/groups' -and
                ($Body | ConvertFrom-Json).groupTypes -contains 'DynamicMembership' -and
                ($Body | ConvertFrom-Json).membershipRule -eq '(user.department -eq "Sales")' -and
                ($Body | ConvertFrom-Json).membershipRuleProcessingState -eq 'On' -and
                ($Body | ConvertFrom-Json).mailEnabled -eq $false
            }
            Should -Invoke Invoke-MgGraphRequest -Times 1 -Exactly -ParameterFilter { $Uri -like '*/owners*' }
        }

        It 'does not try to add members to a dynamic group, and says so' {
            $template = @{
                id        = 'tpl-14'
                name      = 'Sales'
                groupType = 'dynamic'
                members   = @('member-1', 'member-2')
                settings  = @{ dynamicRule = '(user.department -eq "Sales")' }
            }
            $plan = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $true
            $plan.valid | Should -BeTrue
            $plan.warnings.Count | Should -Be 1
            $plan.warnings[0] | Should -Match 'will not be added'
            ($plan.diff -join "`n") | Should -Not -Match 'initial member'

            $res = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $false
            $res.deployment.state | Should -Be 'succeeded'
            $skipped = @($res.deployment.results | Where-Object -FilterScript { $_.status -eq 'skipped' })
            $skipped.Count | Should -Be 2
            $skipped[0].reason | Should -Match 'from its rule'
            Should -Invoke Invoke-MgGraphRequest -Times 0 -Exactly -ParameterFilter { $Uri -like '*/members*' }
        }

        It 'blocks a dynamic template that has no rule instead of creating a plain security group' {
            $template = @{ id = 'tpl-15'; name = 'Sales'; groupType = 'dynamic' }
            $plan = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $true
            $plan.valid | Should -BeFalse
            $plan.error | Should -Match 'no membership rule'
            $plan.conflict | Should -BeFalse

            { Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $false } |
                Should -Throw -ExpectedMessage 'ValidationFailed:*no membership rule*'
            Should -Invoke Invoke-MgGraphRequest -Times 0 -Exactly -ParameterFilter { $Method -eq 'POST' }
        }

        It 'blocks a dynamic template whose rule is not valid' {
            $template = @{ id = 'tpl-16'; name = 'Sales'; groupType = 'dynamic'; settings = @{ dynamicRule = 'user.department' } }
            $plan = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $true
            $plan.valid | Should -BeFalse
            $plan.error | Should -Match 'parentheses'
        }
    }

    Context 'Distribution group templates' {
        BeforeEach {
            Mock Invoke-MgGraphRequest {
                param($Method, $Uri, $Body)
                if ($Method -eq 'GET') {
                    return @{ value = @() }
                }
                throw 'Graph cannot create or change a distribution group'
            }
            Mock New-DistributionGroup {
                return [pscustomobject]@{
                    ExternalDirectoryObjectId = 'grp-exo-1'
                    DisplayName               = $DisplayName
                    PrimarySmtpAddress        = "$Alias@example.com"
                    Alias                     = $Alias
                }
            }
            Mock Set-DistributionGroup { }
            Mock Add-DistributionGroupMember {
                if ($Member -eq 'bad-user') {
                    throw "Couldn't find object ""bad-user""."
                }
            }
        }

        It 'creates the group, its owners and its members through Exchange Online, not Graph' {
            $template = @{
                id        = 'tpl-7'
                name      = 'All Staff'
                groupType = 'distribution'
                owners    = @('owner-1')
                members   = @('member-1', 'member-2')
            }
            $res = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $false

            $res.success | Should -BeTrue
            $res.deployment.state | Should -Be 'succeeded'
            $res.deployment.results.Count | Should -Be 4
            ($res.deployment.results | Where-Object -FilterScript { $_.step -eq 'createGroup' }).groupId | Should -Be 'grp-exo-1'
            $res.auditEvent.targetId | Should -Be 'grp-exo-1'

            Should -Invoke New-DistributionGroup -Times 1 -Exactly -ParameterFilter {
                $Name -eq 'All Staff' -and $Alias -eq 'AllStaff' -and $Type -eq 'Distribution' -and
                $RequireSenderAuthenticationEnabled -eq $true
            }
            Should -Invoke Set-DistributionGroup -Times 1 -Exactly -ParameterFilter {
                $Identity -eq 'grp-exo-1' -and $ManagedBy.Add -eq 'owner-1' -and $BypassSecurityGroupManagerCheck
            }
            Should -Invoke Add-DistributionGroupMember -Times 2 -Exactly -ParameterFilter {
                $Identity -eq 'grp-exo-1' -and $BypassSecurityGroupManagerCheck
            }
            Should -Invoke Invoke-MgGraphRequest -Times 0 -Exactly -ParameterFilter { $Method -ne 'GET' }
        }

        It 'reports a member Exchange Online rejects as a partial deployment' {
            $template = @{
                id        = 'tpl-8'
                name      = 'All Staff'
                groupType = 'distribution'
                members   = @('member-1', 'bad-user')
            }
            $res = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $false

            $res.deployment.state | Should -Be 'partial'
            $failed = @($res.deployment.results | Where-Object -FilterScript { $_.status -eq 'failed' })
            $failed.Count | Should -Be 1
            $failed[0].memberId | Should -Be 'bad-user'
            $failed[0].error | Should -Match 'bad-user'
        }

        It 'fails the deployment with the reason when Exchange Online is not connected' {
            Mock Get-Command { return $null } -ParameterFilter { $Name -eq 'New-DistributionGroup' }
            $template = @{ id = 'tpl-9'; name = 'All Staff'; groupType = 'distribution'; members = @('member-1') }
            $res = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $false

            $res.success | Should -BeFalse
            $res.deployment.state | Should -Be 'failed'
            $res.deployment.results.Count | Should -Be 1
            $res.deployment.results[0].error | Should -Match 'ExchangeUnavailable'
            Should -Invoke Add-DistributionGroupMember -Times 0 -Exactly
        }

        It 'lets the template open the group to senders outside the organization' {
            $template = @{
                id        = 'tpl-11'
                name      = 'Enquiries'
                groupType = 'distribution'
                settings  = @{ deliveryManagement = $false }
            }
            $plan = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $true
            $plan.diff | Should -Contain 'Accept mail from senders outside the organization'

            $null = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $false
            Should -Invoke New-DistributionGroup -Times 1 -Exactly -ParameterFilter {
                $RequireSenderAuthenticationEnabled -eq $false
            }
        }

        It 'warns in the plan about owners and members Exchange Online will not accept' {
            Mock Invoke-MgGraphRequest {
                param($Method, $Uri, $Body)
                if ($Uri -like '*/users/has-mailbox*') { return @{ id = 'u-1'; mail = 'has-mailbox@example.com' } }
                if ($Uri -like '*/users/no-mailbox*') { return @{ id = 'u-2'; mail = $null } }
                if ($Uri -like '*/users/*') { throw 'Response status code does not indicate success: NotFound (Not Found).' }
                return @{ value = @() }
            }
            $template = @{
                id        = 'tpl-12'
                name      = 'All Staff'
                groupType = 'distribution'
                owners    = @('has-mailbox')
                members   = @('has-mailbox', 'no-mailbox', 'gone@example.com')
            }
            $plan = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $true

            $plan.valid | Should -BeTrue
            $plan.warnings.Count | Should -Be 2
            ($plan.warnings -join "`n") | Should -Match "'no-mailbox' has no mailbox or mail address"
            ($plan.warnings -join "`n") | Should -Match "'gone@example.com' was not found in this tenant"
            # Each principal is looked up once, although one is both owner and member.
            Should -Invoke Invoke-MgGraphRequest -Times 3 -Exactly -ParameterFilter { $Uri -like '*/users/*' }
        }

        It 'plans a distribution deploy without touching Exchange Online' {
            $template = @{ id = 'tpl-10'; name = 'All Staff'; groupType = 'distribution' }
            $plan = Invoke-DeployGroupTemplate -TenantId 'tenant-test' -Template $template -DryRun $true
            $plan.valid | Should -BeTrue
            $plan.groupType | Should -Be 'distribution'
            Should -Invoke New-DistributionGroup -Times 0 -Exactly
        }
    }
}

AfterAll {
    Remove-Item -Path 'Function:\Invoke-MgGraphRequest' -ErrorAction SilentlyContinue
    Remove-Item -Path 'Function:\New-DistributionGroup' -ErrorAction SilentlyContinue
    Remove-Item -Path 'Function:\Set-DistributionGroup' -ErrorAction SilentlyContinue
    Remove-Item -Path 'Function:\Add-DistributionGroupMember' -ErrorAction SilentlyContinue
}
