from gen import emit

# CIS Microsoft 365 section 9.1, one Fabric tenant setting per recommendation.
# The names are the settingName values the Fabric admin API returns
# (GET /v1/admin/tenantsettings); the titles are what the Fabric admin portal shows.
#
# rule:
#   restrict  compliant when disabled, or enabled only for specific security groups
#   disable   compliant only when disabled
#   enable    compliant when enabled
#
# control -> (setting name, portal title, rule, plain-language effect)
SETTINGS = {
    '9.1.1': ('AllowGuestUserToAccessSharedContent', 'Guest users can access Microsoft Fabric', 'restrict',
              'Guest users can no longer access Microsoft Fabric unless the setting is re-enabled for a group.'),
    '9.1.2': ('ExternalSharingV2', 'Users can invite guest users to collaborate through item sharing and permissions', 'restrict',
              'Users can no longer invite guest users through item sharing and permissions.'),
    '9.1.3': ('ElevatedGuestsTenant', 'Guest users can browse and access Fabric content', 'restrict',
              'Guest users can no longer browse Fabric content. Items shared with them directly still open.'),
    '9.1.4': ('PublishToWeb', 'Publish to web', 'restrict',
              'Publish to web is turned off for the tenant.'),
    '9.1.5': ('RScriptVisual', 'Interact with and share R and Python visuals', 'disable',
              'R and Python visuals can no longer be created or shared.'),
    '9.1.6': ('EimInformationProtectionEdit', 'Allow users to apply sensitivity labels for content', 'enable',
              'Users can apply sensitivity labels to Power BI content.'),
    '9.1.7': ('ShareLinkToEntireOrg', 'Allow shareable links to grant access to everyone in your organization', 'restrict',
              'Users can no longer create "people in your organization" links.'),
    '9.1.8': ('EnableDatasetInPlaceSharing', 'Allow specific users to turn on external data sharing', 'restrict',
              'Users can no longer turn on external data sharing for semantic models.'),
    '9.1.9': ('BlockResourceKeyAuthentication', 'Block ResourceKey Authentication', 'enable',
              'Resource-key authentication for streaming datasets is blocked.'),
    '9.1.10': ('ServicePrincipalAccessPermissionAPIs', 'Service principals can call Fabric public APIs', 'restrict',
               'Service principals can no longer call Fabric public APIs unless re-enabled for a group.'),
    '9.1.11': ('AllowServicePrincipalsCreateAndUseProfiles', 'Allow service principals to create and use profiles', 'restrict',
               'Service principals can no longer create and use profiles.'),
    '9.1.12': ('ServicePrincipalAccessGlobalAPIs', 'Service principals can create workspaces, connections, and deployment pipelines', 'restrict',
               'Service principals can no longer create workspaces, connections, or deployment pipelines.'),
}

# checkId -> CIS control. Two or three registry checks map to most controls
# (the POWERBI-* ids the collector emits, and the upstream PBI-* ids).
PBI = {
    'POWERBI-GUEST-001': '9.1.1', 'PBI-GUEST-001': '9.1.1', 'PBI-TENANT-003': '9.1.1',
    'POWERBI-GUEST-002': '9.1.2', 'PBI-INVITE-001': '9.1.2',
    'POWERBI-GUEST-003': '9.1.3', 'PBI-CONTENT-001': '9.1.3',
    'POWERBI-SHARING-001': '9.1.4', 'PBI-PUBLISH-001': '9.1.4', 'PBI-TENANT-002': '9.1.4',
    'POWERBI-SHARING-002': '9.1.5', 'PBI-SCRIPT-001': '9.1.5',
    'POWERBI-INFOPROT-001': '9.1.6', 'PBI-LABELS-001': '9.1.6',
    'POWERBI-SHARING-003': '9.1.7', 'PBI-LINK-001': '9.1.7',
    'POWERBI-SHARING-004': '9.1.8', 'PBI-SHARING-001': '9.1.8', 'PBI-TENANT-001': '9.1.8',
    'POWERBI-AUTH-001': '9.1.9', 'PBI-AUTH-001': '9.1.9',
    'POWERBI-AUTH-002': '9.1.10', 'PBI-API-001': '9.1.10',
    'POWERBI-AUTH-003': '9.1.11', 'PBI-PROFILE-001': '9.1.11',
    'POWERBI-SERVICEPRINCIPAL-001': '9.1.12',
}

GROUP_HELP = ('Optional Entra security group object IDs. When supplied, the setting is enabled\n'
              'only for these groups (the CIS-acceptable "specific security groups" option)\n'
              'instead of being turned off for everyone.')

for cid, control in PBI.items():
    name, title, rule, effect = SETTINGS[control]
    params = [(f"SettingName = '{name}'", "[Parameter()]\n[ValidateNotNullOrEmpty()]\n[string]",
               f"Fabric tenant setting name. Defaults to '{name}', the name the Fabric admin API returns\n"
               f"for '{title}' and the name the Power BI collector reads.")]
    notes = ''
    if rule == 'restrict':
        params.append(('AllowedSecurityGroupId = @()', "[Parameter()]\n[string[]]", GROUP_HELP))
        # 'Publish to web' is restricted only while new embed codes cannot be created.
        required = " -RequiredProperty @{ CreateP2w = 'false' }" if name == 'PublishToWeb' else ''
        test = f'Test-PowerBITenantSettingRestricted -State $State -AllowedSecurityGroupId $AllowedSecurityGroupId{required}'
        setb = ('if (@($AllowedSecurityGroupId).Count -gt 0) {\n'
                '    Set-PowerBITenantSettingState -SettingName $SettingName -Enabled $true -EnabledSecurityGroupIds $AllowedSecurityGroupId\n'
                '}\nelse {\n    Set-PowerBITenantSettingState -SettingName $SettingName -Enabled $false\n}')
        desired = f'{name} disabled, or enabled only for specific security groups'
        notes = ('A setting that is already enabled only for specific security groups is compliant\n'
                 'and is left as it is, unless -AllowedSecurityGroupId names a different set.')
    else:
        enabled = rule == 'enable'
        want = '$true' if enabled else '$false'
        test = f'$State.enabled -eq {want}'
        setb = f'Set-PowerBITenantSettingState -SettingName $SettingName -Enabled {want}'
        desired = f'{name} enabled = {enabled}'
    if control == '9.1.4':
        notes += ('\n\nWith security groups, the setting counts as restricted only while it allows\n'
                  'existing embed codes only. Existing public embed codes are not revoked by this\n'
                  'setting. Review and delete them under Fabric admin portal > Embed codes.')
    if control == '9.1.6':
        notes = ('Labels must also be published to Power BI users from the Microsoft Purview portal.\n\n'
                 'Fabric answered 401 when an app registration changed this setting on a live tenant\n'
                 '(2026-11-29), while the same app changed every other section 9 setting. Run this\n'
                 'script as a signed-in Fabric administrator, or turn the setting on in the Fabric\n'
                 'admin portal.')
    if control == '9.1.10':
        notes += ('\n\nThis does not affect the Fabric admin APIs the assessment and remediation use:\n'
                  'those have their own tenant settings (docs/user/POWER-BI-SETUP.md).')
    emit(cid,
         desc=f"Updates the Fabric tenant setting '{name}' ('{title}') through the Fabric admin API.\n{effect}",
         desired=desired, services=['PowerBI'], params=params, notes=notes,
         steps=[dict(target=f'"Fabric tenant setting $SettingName"', desired=desired,
                     get='Get-PowerBITenantSettingState -SettingName $SettingName',
                     test=test, set=setb)])
print(len(PBI))
