# Independent read-only verification of a run's Graph-based findings.
# Queries raw Graph endpoints (not the collectors) and prints observed values.
param([Parameter(Mandatory)][string]$ClientId, [Parameter(Mandatory)][string]$TenantId, [Parameter(Mandatory)][string]$Thumbprint)
$ErrorActionPreference = 'Stop'
$cert = Get-ChildItem Cert:\CurrentUser\My | Where-Object Thumbprint -eq $Thumbprint | Select-Object -First 1
Connect-MgGraph -TenantId $TenantId -ClientId $ClientId -Certificate $cert -NoWelcome

function G([string]$Uri) {
    try { Invoke-MgGraphRequest -Method GET -Uri $Uri -OutputType PSObject }
    catch { [pscustomobject]@{ __error = ($_.Exception.Message -split "`n")[0] } }
}
function All([string]$Uri) {
    $items = [System.Collections.Generic.List[object]]::new()
    $next = $Uri
    while ($next) {
        $r = G $next
        if ($r.__error) { return $r }
        foreach ($v in @($r.value)) { $items.Add($v) }
        $next = $r.'@odata.nextLink'
    }
    , $items
}
function Out([string]$Key, $Value) { '{0,-28} {1}' -f $Key, (($Value | ConvertTo-Json -Depth 6 -Compress) -replace '\s+', ' ') }

$gaTemplate = '62e90394-69f5-4237-9190-012177145e10'
$praTemplate = 'e8611ab8-c189-46e8-94e1-60213ab1f814'

# --- Admin roles ---------------------------------------------------------------
$gaAssign = All "/v1.0/roleManagement/directory/roleAssignments?`$filter=roleDefinitionId eq '$gaTemplate'&`$expand=principal"
Out 'GA.assignments' (@($gaAssign) | ForEach-Object { [pscustomobject]@{ type = $_.principal.'@odata.type'; upnOrName = if ($_.principal.userPrincipalName) { 'user' } else { $_.principal.displayName } } })
$praAssign = All "/v1.0/roleManagement/directory/roleAssignments?`$filter=roleDefinitionId eq '$praTemplate'"
Out 'PRA.assignments.count' @($praAssign).Count
$gaRole = G "/v1.0/directoryRoles(roleTemplateId='$gaTemplate')/members?`$select=id,userPrincipalName,onPremisesSyncEnabled,accountEnabled"
Out 'GA.directoryRole.members' (@($gaRole.value) | ForEach-Object { [pscustomobject]@{ type = $_.'@odata.type'; synced = $_.onPremisesSyncEnabled; enabled = $_.accountEnabled } })

# --- Users ---------------------------------------------------------------------
$users = All "/v1.0/users?`$select=id,userType,accountEnabled&`$top=999"
Out 'users.members' (@($users | Where-Object userType -eq 'Member').Count)
Out 'users.members.disabled' (@($users | Where-Object { $_.userType -eq 'Member' -and -not $_.accountEnabled }).Count)
Out 'users.guests' (@($users | Where-Object userType -eq 'Guest').Count)

# --- Security defaults, CA, named locations ---------------------------------------
Out 'securityDefaults.isEnabled' (G '/v1.0/policies/identitySecurityDefaultsEnforcementPolicy').isEnabled
$ca = All '/v1.0/identity/conditionalAccess/policies'
Out 'CA.total' @($ca).Count
Out 'CA.enabled' @($ca | Where-Object state -eq 'enabled').Count
Out 'CA.namedLocations' @((All '/v1.0/identity/conditionalAccess/namedLocations')).Count

# --- Authentication methods ----------------------------------------------------
$amp = G '/v1.0/policies/authenticationMethodsPolicy'
Out 'authMethods.states' (@($amp.authenticationMethodConfigurations) | ForEach-Object { "$($_.id)=$($_.state)" })
Out 'authMethods.registrationCampaign' $amp.registrationEnforcement.authenticationMethodsRegistrationCampaign.state
Out 'authMethods.systemPreferred' $amp.systemCredentialPreferences.state
$ma = G '/v1.0/policies/authenticationMethodsPolicy/authenticationMethodConfigurations/MicrosoftAuthenticator'
Out 'authenticator.featureSettings' $ma.featureSettings

# --- Authorization policy, consent ------------------------------------------------
$az = G '/v1.0/policies/authorizationPolicy'
Out 'authz.allowedToCreateApps' $az.defaultUserRolePermissions.allowedToCreateApps
Out 'authz.allowedToCreateSecGroups' $az.defaultUserRolePermissions.allowedToCreateSecurityGroups
Out 'authz.allowedToCreateTenants' $az.defaultUserRolePermissions.allowedToCreateTenants
Out 'authz.allowInvitesFrom' $az.allowInvitesFrom
Out 'authz.guestUserRoleId' $az.guestUserRoleId
Out 'authz.permissionGrantPolicies' $az.defaultUserRolePermissions.permissionGrantPoliciesAssigned
Out 'adminConsentWorkflow.isEnabled' (G '/v1.0/policies/adminConsentRequestPolicy').isEnabled
Out 'oauth2Grants.AllPrincipals' @((All "/v1.0/oauth2PermissionGrants?`$filter=consentType eq 'AllPrincipals'")).Count

# --- Device registration (beta) -------------------------------------------------
$drp = G '/beta/policies/deviceRegistrationPolicy'
Out 'deviceReg' ([pscustomobject]@{ joinType = $drp.azureADJoin.allowedToJoin.'@odata.type'; quota = $drp.userDeviceQuota; gaLocalAdmin = $drp.azureADJoin.localAdmins.enableGlobalAdmins; registeringUsersAdmin = $drp.azureADJoin.localAdmins.registeringUsers.'@odata.type'; laps = $drp.localAdminPassword.isEnabled; err = $drp.__error })

# --- Organization, domains, settings ------------------------------------------------
$org = G '/v1.0/organization?$select=id,onPremisesSyncEnabled,onPremisesLastPasswordSyncDateTime'
Out 'org.onPremisesSyncEnabled' (@($org.value)[0].onPremisesSyncEnabled)
Out 'org.error' $org.__error
$domains = All '/v1.0/domains'
Out 'domains' (@($domains) | ForEach-Object { [pscustomobject]@{ initial = $_.isInitial; verified = $_.isVerified; isOnMicrosoft = ($_.id -like '*.onmicrosoft.com'); authType = $_.authenticationType; passwordValidityDays = $_.passwordValidityPeriodInDays } })
Out 'directorySettings' (@((All '/v1.0/groupSettings')) | ForEach-Object { $_.displayName })
Out 'dynamicGuestGroups' @((All "/v1.0/groups?`$filter=groupTypes/any(c:c eq 'DynamicMembership')&`$select=membershipRule") | Where-Object { $_.membershipRule -match 'guest' }).Count
Out 'termsOfUse.agreements' @((All '/v1.0/identityGovernance/termsOfUse/agreements')).Count

# --- Intune --------------------------------------------------------------------------
$cfg = All '/v1.0/deviceManagement/deviceConfigurations?$select=id'
Out 'intune.deviceConfigurations' (@($cfg) | Group-Object { $_.'@odata.type' } | ForEach-Object { "$($_.Name)=$($_.Count)" })
$cp = All '/v1.0/deviceManagement/deviceCompliancePolicies?$select=id'
Out 'intune.compliancePolicies' (@($cp) | Group-Object { $_.'@odata.type' } | ForEach-Object { "$($_.Name)=$($_.Count)" })
Out 'intune.configPolicies(settingsCatalog)' @((All '/beta/deviceManagement/configurationPolicies?$select=id,name')).Count
Out 'intune.managedDevices' @((All '/v1.0/deviceManagement/managedDevices?$select=id')).Count
Out 'intune.deviceCategories' @((All '/v1.0/deviceManagement/deviceCategories')).Count
$enr = All '/v1.0/deviceManagement/deviceEnrollmentConfigurations'
Out 'intune.enrollmentRestrictions' (@($enr | Where-Object { $_.'@odata.type' -match 'PlatformRestrictions' }) | ForEach-Object { [pscustomobject]@{ type = $_.'@odata.type'; priority = $_.priority; winPersonalBlocked = $_.windowsRestriction.personalDeviceEnrollmentBlocked; iosPersonalBlocked = $_.iosRestriction.personalDeviceEnrollmentBlocked; androidPersonalBlocked = $_.androidRestriction.personalDeviceEnrollmentBlocked; macPersonalBlocked = $_.macOSRestriction.personalDeviceEnrollmentBlocked } })
Out 'intune.MAA.policies' (G '/beta/deviceManagement/operationApprovalPolicies').value.Count
Out 'intune.autopilotProfiles' @((All '/beta/deviceManagement/windowsAutopilotDeploymentProfiles')).Count

# --- SharePoint, Forms, Secure Score ---------------------------------------------------
$spo = G '/v1.0/admin/sharepoint/settings'
Out 'spo' ([pscustomobject]@{ sharing = $spo.sharingCapability; reshare = $spo.isResharingByExternalUsersEnabled; domainMode = $spo.sharingDomainRestrictionMode; unmanagedSyncRestricted = $spo.isUnmanagedSyncAppForTenantRestricted; macSync = $spo.isMacSyncAppEnabled; loop = $spo.isLoopEnabled; legacyAuth = $spo.isLegacyAuthProtocolsEnabled; idle = $spo.idleSessionSignOut.isEnabled; err = $spo.__error })
$forms = G '/beta/admin/forms/settings'
Out 'forms' $forms
$ss = G '/v1.0/security/secureScores?$top=1'
Out 'secureScore' ([pscustomobject]@{ current = @($ss.value)[0].currentScore; max = @($ss.value)[0].maxScore; date = @($ss.value)[0].createdDateTime })

# --- Applications -------------------------------------------------------------------
$apps = All '/v1.0/applications?$select=id,displayName,signInAudience,web,spa,publicClient,passwordCredentials,keyCredentials'
Out 'apps.count' @($apps).Count
Out 'apps.multiTenant' @($apps | Where-Object { $_.signInAudience -ne 'AzureADMyOrg' }).Count
$uris = @($apps | ForEach-Object { @($_.web.redirectUris) + @($_.spa.redirectUris) + @($_.publicClient.redirectUris) } | Where-Object { $_ })
Out 'apps.redirect.localhost' @($uris | Where-Object { $_ -match 'localhost|127\.0\.0\.1' }).Count
Out 'apps.redirect.http' @($uris | Where-Object { $_ -match '^http://' -and $_ -notmatch 'localhost|127\.0\.0\.1' }).Count
Out 'apps.redirect.wildcard' @($uris | Where-Object { $_ -match '\*' }).Count
Out 'apps.withCreds' (@($apps | Where-Object { @($_.passwordCredentials).Count + @($_.keyCredentials).Count -gt 0 }) | ForEach-Object { "$($_.displayName): secrets=$(@($_.passwordCredentials).Count) certs=$(@($_.keyCredentials).Count)" })
Out 'apps.expiredCreds' @($apps | ForEach-Object { @($_.passwordCredentials) + @($_.keyCredentials) } | Where-Object { $_.endDateTime -and ([datetime]$_.endDateTime) -lt (Get-Date) }).Count
