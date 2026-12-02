# Get-GroupMembership.ps1 - members and owners of one group (EPIC-014 SPEC section 3.1).
#
# Live Graph reads only: membership is never mirrored to disk. The groups list does not
# carry member or owner rows, so the detail drawer asks for them when a group is opened.
# Only GET requests are issued.

function Read-GroupMembershipJob {
    <#
    .SYNOPSIS
        Parses a job envelope JSON for Get-GroupMembership.
    .DESCRIPTION
        Reads the tenant id, group id and optional row limit from the job file the BFF writes.
    .PARAMETER Path
        Path to the job envelope JSON file.
    .EXAMPLE
        Read-GroupMembershipJob -Path './job.json'
    #>
    [CmdletBinding()]
    [OutputType([hashtable])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Path
    )

    if (-not (Test-Path -LiteralPath $Path)) {
        throw "job envelope not found at '$Path'"
    }

    $json = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json
    if (-not $json.tenantId) {
        throw "job envelope '$Path' is missing mandatory 'tenantId'"
    }
    if (-not $json.groupId) {
        throw "job envelope '$Path' is missing mandatory 'groupId'"
    }

    return @{
        TenantId = [string]$json.tenantId
        GroupId  = [string]$json.groupId
        Top      = if ($json.top) { [int]$json.top } else { 200 }
    }
}

function ConvertTo-GroupPrincipal {
    <#
    .SYNOPSIS
        Maps a Graph directory object into a member or owner row.
    .DESCRIPTION
        Keeps the fields the drawer shows and names the kind of object from its OData type,
        so a nested group or a device is not mistaken for a user.
    .PARAMETER Entry
        Raw Microsoft Graph directory object.
    .EXAMPLE
        ConvertTo-GroupPrincipal -Entry $entry
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param(
        [Parameter(Mandatory)]
        [object]$Entry
    )

    $kind = switch -Regex ([string]$Entry.'@odata.type') {
        'user$' { 'user'; break }
        'group$' { 'group'; break }
        'device$' { 'device'; break }
        'servicePrincipal$' { 'servicePrincipal'; break }
        'orgContact$' { 'contact'; break }
        default { 'unknown' }
    }
    $id = if ($Entry.id) { [string]$Entry.id } else { '' }
    $displayName = if ($Entry.displayName) { [string]$Entry.displayName } else { $id }

    return [pscustomobject]@{
        id                = $id
        displayName       = $displayName
        userPrincipalName = if ($Entry.userPrincipalName) { [string]$Entry.userPrincipalName } else { $null }
        mail              = if ($Entry.mail) { [string]$Entry.mail } else { $null }
        type              = $kind
    }
}

function Get-GroupPrincipalList {
    <#
    .SYNOPSIS
        Reads the members or owners of a group, up to a row limit.
    .DESCRIPTION
        Follows Graph paging until the limit is reached. When rows remain beyond the limit the
        total comes from the $count segment, so the drawer can say how many are not shown.
    .PARAMETER GroupId
        Object id of the group.
    .PARAMETER Relationship
        Which relationship to read: members or owners.
    .PARAMETER Top
        Largest number of rows to return.
    .EXAMPLE
        Get-GroupPrincipalList -GroupId $groupId -Relationship 'members' -Top 200
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$GroupId,

        [Parameter(Mandatory)]
        [ValidateSet('members', 'owners')]
        [string]$Relationship,

        [Parameter()]
        [ValidateRange(1, 999)]
        [int]$Top = 200
    )

    $rows = [System.Collections.Generic.List[object]]::new()
    $pageSize = [System.Math]::Min($Top, 999)
    $uri = "/v1.0/groups/$GroupId/$Relationship`?`$select=id,displayName,userPrincipalName,mail&`$top=$pageSize"
    $truncated = $false

    while ($uri) {
        $response = Invoke-MgGraphRequest -Method GET -Uri $uri
        foreach ($entry in @($response.value)) {
            if ($null -eq $entry) { continue }
            if ($rows.Count -ge $Top) {
                $truncated = $true
                break
            }
            $rows.Add((ConvertTo-GroupPrincipal -Entry $entry))
        }
        $uri = if ($response.'@odata.nextLink') { [string]$response.'@odata.nextLink' } else { $null }
        if ($rows.Count -ge $Top) {
            if ($uri) { $truncated = $true }
            break
        }
    }

    $total = $rows.Count
    if ($truncated) {
        try {
            $countParams = @{
                Method  = 'GET'
                Uri     = "/v1.0/groups/$GroupId/$Relationship/`$count"
                Headers = @{ ConsistencyLevel = 'eventual' }
            }
            $total = [int](Invoke-MgGraphRequest @countParams)
        }
        catch {
            # The count is a convenience; the rows already read are still correct.
            Write-Verbose "Could not read the $Relationship count for group '$GroupId': $($_.Exception.Message)"
            $total = $null
        }
    }

    return [pscustomobject]@{
        Items     = @($rows.ToArray())
        Total     = $total
        Truncated = $truncated
    }
}

function Get-GroupMembership {
    <#
    .SYNOPSIS
        Lists the owners and members of one group live from Microsoft Graph.
    .DESCRIPTION
        Returns up to -Top owners and -Top members with display name, sign-in name and mail,
        the total of each, and whether rows were left out.
    .PARAMETER TenantId
        Target tenant identifier.
    .PARAMETER GroupId
        Object id (GUID) of the group.
    .PARAMETER Top
        Largest number of owners and of members to return.
    .EXAMPLE
        Get-GroupMembership -TenantId $tenantId -GroupId $groupId
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$TenantId,

        [Parameter(Mandatory)]
        [ValidatePattern('^[0-9a-fA-F]{8}-([0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$')]
        [string]$GroupId,

        [Parameter()]
        [ValidateRange(1, 999)]
        [int]$Top = 200
    )

    $owners = Get-GroupPrincipalList -GroupId $GroupId -Relationship 'owners' -Top $Top
    $members = Get-GroupPrincipalList -GroupId $GroupId -Relationship 'members' -Top $Top

    return [pscustomobject]@{
        tenantId         = $TenantId
        groupId          = $GroupId
        owners           = @($owners.Items)
        ownerCount       = $owners.Total
        ownersTruncated  = $owners.Truncated
        members          = @($members.Items)
        membershipCount  = $members.Total
        membersTruncated = $members.Truncated
    }
}
