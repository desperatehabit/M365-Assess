# Get-GroupUsage.ps1 — EPIC-014 Group usage report (SPEC §3.5, §6, §11.3; T-0270).
#
# Read-only worker handler: computes group activity, inactive groups, ownerless groups,
# and guest counts. Never writes or modifies groups.
#
# T-1001 (MOCK-04):
#   - No synthetic membership history. membershipGrowth is always empty: the portal
#     keeps no membership snapshots to build a real series from.
#   - "Inactive" uses a real activity signal only: the Microsoft 365 groups activity
#     report (reports/getOffice365GroupsActivityDetail). Creation or renewal dates are
#     never treated as activity. Groups the report does not cover (security and
#     distribution groups, concealed names) have no activity date and are not counted
#     as inactive. When the report cannot be read, activitySource is 'unavailable' and
#     inactiveGroupsCount is $null rather than 0.
#   - The Graph group read follows @odata.nextLink, so tenants with more than one page
#     of groups are read in full.

function Read-GroupUsageJob {
    <#
    .SYNOPSIS
        Parses a job envelope JSON for Get-GroupUsage.
    #>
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

    $threshold = 90
    if ($null -ne $json.inactiveDaysThreshold -and [string]$json.inactiveDaysThreshold -ne '') {
        $threshold = [int]$json.inactiveDaysThreshold
    }

    return @{
        TenantId              = [string]$json.tenantId
        InactiveDaysThreshold = $threshold
    }
}

function Calculate-GroupUsage {
    <#
    .SYNOPSIS
        Calculates group metrics from a list of group objects. Pure function, testable in isolation.
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [string]$TenantId,

        [Parameter()]
        [int]$InactiveDaysThreshold = 90,

        [Parameter()]
        [object[]]$Groups = @(),

        [Parameter()]
        [datetime]$ReferenceDate = (Get-Date),

        # Where lastActivityDate came from. 'unavailable' means no activity signal was
        # read, so no group is classified as inactive and the count is $null.
        [Parameter()]
        [string]$ActivitySource = ''
    )

    if ([string]::IsNullOrWhiteSpace($ActivitySource)) {
        $hasActivity = @($Groups | Where-Object { $_.lastActivityDate }).Count -gt 0
        $ActivitySource = if ($hasActivity) { 'provided' } else { 'unavailable' }
    }
    $activityKnown = $ActivitySource -ne 'unavailable'

    $ownerless = [System.Collections.Generic.List[object]]::new()
    $inactive = [System.Collections.Generic.List[object]]::new()
    $guestGroups = [System.Collections.Generic.List[object]]::new()

    $totalMembers = 0
    $totalGuests = 0

    foreach ($g in $Groups) {
        $id = if ($g.id) { [string]$g.id } else { '' }
        $displayName = if ($g.displayName) { [string]$g.displayName } elseif ($g.name) { [string]$g.name } else { '' }
        $mail = if ($g.mail) { [string]$g.mail } else { '' }
        $groupType = if ($g.groupType) { [string]$g.groupType } elseif ($g.type) { [string]$g.type } else { 'security' }

        $mCount = 0
        if ($null -ne $g.membershipCount) { $mCount = [int]$g.membershipCount }
        elseif ($null -ne $g.membersCount) { $mCount = [int]$g.membersCount }
        elseif ($g.members -is [System.Collections.IEnumerable] -and $g.members -isnot [string]) {
            $mCount = @($g.members).Count
        }

        $oCount = 0
        if ($null -ne $g.ownerCount) { $oCount = [int]$g.ownerCount }
        elseif ($null -ne $g.ownersCount) { $oCount = [int]$g.ownersCount }
        elseif ($g.owners -is [System.Collections.IEnumerable] -and $g.owners -isnot [string]) {
            $oCount = @($g.owners).Count
        }

        $gCount = 0
        if ($null -ne $g.guestCount) { $gCount = [int]$g.guestCount }
        elseif ($null -ne $g.guestsCount) { $gCount = [int]$g.guestsCount }
        elseif ($g.members -is [System.Collections.IEnumerable] -and $g.members -isnot [string]) {
            foreach ($m in $g.members) {
                if ($m.userType -eq 'Guest' -or ($m.userPrincipalName -and $m.userPrincipalName -match '#EXT#')) {
                    $gCount++
                }
            }
        }

        $totalMembers += $mCount
        $totalGuests += $gCount

        # Last activity comes only from a real activity signal (lastActivityDate). Creation
        # and renewal dates are not activity, so they are never used here (T-1001).
        $activityDate = $null
        if ($g.lastActivityDate) {
            try { $activityDate = [datetime]$g.lastActivityDate } catch { $activityDate = $null }
        }

        # Unknown activity is unknown: it is never counted as inactive.
        $daysInactive = if ($activityDate) {
            [math]::Max(0, [int]($ReferenceDate - $activityDate).TotalDays)
        } else {
            $null
        }

        # Check ownerless
        if ($oCount -eq 0) {
            $ownerless.Add([pscustomobject]@{
                id               = $id
                displayName      = $displayName
                mail             = $mail
                groupType        = $groupType
                membersCount     = $mCount
                lastActivityDate = if ($activityDate) { $activityDate.ToString('o') } else { $null }
            })
        }

        # Check inactive (only groups with a real activity date)
        if ($activityKnown -and $null -ne $daysInactive -and $daysInactive -gt $InactiveDaysThreshold) {
            $inactive.Add([pscustomobject]@{
                id               = $id
                displayName      = $displayName
                mail             = $mail
                groupType        = $groupType
                membersCount     = $mCount
                ownersCount      = $oCount
                lastActivityDate = if ($activityDate) { $activityDate.ToString('o') } else { $null }
                daysInactive     = $daysInactive
            })
        }

        # Guest metrics
        if ($gCount -gt 0) {
            $guestGroups.Add([pscustomobject]@{
                id          = $id
                displayName = $displayName
                guestCount  = $gCount
            })
        }
    }

    # No membership history is stored, so there is no growth series to report (T-1001).
    # An empty array is the honest answer; the UI shows "No data".
    $growth = @()

    $sortedGuestGroups = $guestGroups | Sort-Object -Property guestCount -Descending

    return [pscustomobject]@{
        tenantId              = $TenantId
        generatedAt           = $ReferenceDate.ToString('o')
        inactiveDaysThreshold = $InactiveDaysThreshold
        activitySource        = $ActivitySource
        summary               = [pscustomobject]@{
            totalGroups          = @($Groups).Count
            ownerlessGroupsCount = $ownerless.Count
            inactiveGroupsCount  = if ($activityKnown) { $inactive.Count } else { $null }
            totalGuestsCount     = $totalGuests
            totalMembersCount    = $totalMembers
        }
        membershipGrowth      = @($growth)
        ownerlessGroups       = @($ownerless)
        inactiveGroups        = @($inactive)
        guestMetrics          = [pscustomobject]@{
            totalGuests           = $totalGuests
            groupsWithGuestsCount = $guestGroups.Count
            topGuestGroups        = @($sortedGuestGroups | Select-Object -First 10)
        }
    }
}

function Import-GroupActivityReportCsv {
    <#
    .SYNOPSIS
        Downloads a Graph usage report CSV and returns its rows. Read-only GET.
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$Uri
    )

    $tempFile = [System.IO.Path]::GetTempFileName()
    try {
        Invoke-MgGraphRequest -Method GET -Uri $Uri -OutputFilePath $tempFile -ErrorAction Stop
        return @(Import-Csv -Path $tempFile)
    }
    finally {
        Remove-Item -Path $tempFile -Force -ErrorAction SilentlyContinue
    }
}

function Get-GroupUsageGraphGroupList {
    <#
    .SYNOPSIS
        Reads every group from Graph, following @odata.nextLink. Read-only.
    .PARAMETER Invoke
        Graph GET seam: receives -Uri and returns the parsed page. Defaults to Invoke-MgGraphRequest.
    #>
    [CmdletBinding()]
    param(
        [Parameter()]
        [scriptblock]$Invoke = $null
    )

    if (-not $Invoke) {
        $Invoke = {
            param([string]$Uri)
            Invoke-MgGraphRequest -Method GET -Uri $Uri -Headers @{ 'ConsistencyLevel' = 'eventual' } -OutputType PSObject -ErrorAction Stop
        }
    }

    $items = [System.Collections.Generic.List[object]]::new()
    $uri = "https://graph.microsoft.com/v1.0/groups?`$select=id,displayName,mail,groupTypes,securityEnabled,mailEnabled&`$expand=owners(`$select=id),members(`$select=id,userType,userPrincipalName)&`$top=999"
    $pages = 0
    while ($uri) {
        $pages++
        if ($pages -gt 10000) { throw 'group paging did not terminate' }
        $page = & $Invoke -Uri $uri
        foreach ($item in @($page.value)) {
            if ($null -ne $item) { $items.Add($item) }
        }
        $next = $page.'@odata.nextLink'
        $uri = if ($next) { [string]$next } else { $null }
    }
    return , $items.ToArray()
}

function Get-GroupActivityDateMap {
    <#
    .SYNOPSIS
        Reads last-activity dates for Microsoft 365 groups from the groups activity report.
        Returns @{ Source; Dates } where Dates maps group id to its last activity date.
    .PARAMETER ImportReport
        Report seam: receives -Uri and returns CSV rows. Defaults to Import-GroupActivityReportCsv.
    #>
    [CmdletBinding()]
    param(
        [Parameter()]
        [scriptblock]$ImportReport = $null
    )

    if (-not $ImportReport) { $ImportReport = ${function:Import-GroupActivityReportCsv} }

    $dates = @{}
    try {
        $rows = @(& $ImportReport -Uri "/v1.0/reports/getOffice365GroupsActivityDetail(period='D180')")
    }
    catch {
        Write-Verbose "Groups activity report unavailable: $($_.Exception.Message)"
        return @{ Source = 'unavailable'; Dates = $dates }
    }

    foreach ($row in $rows) {
        $groupId = [string]$row.'Group Id'
        $last = [string]$row.'Last Activity Date'
        if ($groupId -and $last) {
            $dates[$groupId.ToLowerInvariant()] = $last
        }
    }
    return @{ Source = 'office365GroupsActivityReport'; Dates = $dates }
}

function Get-GroupUsage {
    <#
    .SYNOPSIS
        Queries groups and calculates the usage report. Read-only operation.
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$TenantId,

        [Parameter()]
        [int]$InactiveDaysThreshold = 90,

        [Parameter()]
        [object[]]$Groups = $null,

        [Parameter()]
        [scriptblock]$Invoke = $null,

        [Parameter()]
        [scriptblock]$ImportReport = $null
    )

    $activitySource = ''
    if ($null -eq $Groups) {
        $items = Get-GroupUsageGraphGroupList -Invoke $Invoke
        $activity = Get-GroupActivityDateMap -ImportReport $ImportReport
        $activitySource = $activity.Source

        $mapped = [System.Collections.Generic.List[object]]::new()
        foreach ($item in $items) {
            $mCount = if ($item.members) { @($item.members).Count } else { 0 }
            $oCount = if ($item.owners) { @($item.owners).Count } else { 0 }
            $gCount = 0
            if ($item.members) {
                foreach ($m in $item.members) {
                    if ($m.userType -eq 'Guest' -or ($m.userPrincipalName -and $m.userPrincipalName -match '#EXT#')) {
                        $gCount++
                    }
                }
            }

            $type = 'security'
            if ($item.groupTypes -contains 'Unified') { $type = 'm365' }
            elseif ($item.mailEnabled -and $item.securityEnabled) { $type = 'mailEnabledSecurity' }
            elseif ($item.mailEnabled) { $type = 'distribution' }

            $groupKey = ([string]$item.id).ToLowerInvariant()
            $mapped.Add([pscustomobject]@{
                id               = $item.id
                displayName      = $item.displayName
                mail             = $item.mail
                groupType        = $type
                membershipCount  = $mCount
                ownerCount       = $oCount
                guestCount       = $gCount
                lastActivityDate = if ($activity.Dates.ContainsKey($groupKey)) { $activity.Dates[$groupKey] } else { $null }
            })
        }
        $Groups = @($mapped)

        # When the tenant conceals user/group names in usage reports, the report's ids do not
        # match directory ids. If no Microsoft 365 group matched, the report gave no usable
        # signal: claim nothing rather than report zero inactive groups.
        $m365Count = @($mapped | Where-Object { $_.groupType -eq 'm365' }).Count
        $matchedCount = @($mapped | Where-Object { $_.lastActivityDate }).Count
        if ($activitySource -ne 'unavailable' -and $m365Count -gt 0 -and $matchedCount -eq 0) {
            $activitySource = 'unavailable'
        }
    }

    return Calculate-GroupUsage -TenantId $TenantId -InactiveDaysThreshold $InactiveDaysThreshold -Groups $Groups -ActivitySource $activitySource
}
