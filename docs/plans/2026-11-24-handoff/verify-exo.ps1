# Independent read-only verification of EXO / Defender / Purview findings (app-only certificate).
param([Parameter(Mandatory)][string]$ClientId, [Parameter(Mandatory)][string]$Organization, [Parameter(Mandatory)][string]$Thumbprint)
$ErrorActionPreference = 'Stop'
function Out([string]$Key, $Value) { '{0,-30} {1}' -f $Key, (($Value | ConvertTo-Json -Depth 4 -Compress) -replace '\s+', ' ') }
function Try-Get([string]$Key, [scriptblock]$Block) {
    try { Out $Key (& $Block) } catch { Out $Key ("ERROR: " + ($_.Exception.Message -split "`n")[0]) }
}

Connect-ExchangeOnline -AppId $ClientId -CertificateThumbprint $Thumbprint -Organization $Organization -ShowBanner:$false
Try-Get 'audit.UALIngestion(EXO)' { (Get-AdminAuditLogConfig).UnifiedAuditLogIngestionEnabled }
Try-Get 'org' { Get-OrganizationConfig | Select-Object AuditDisabled, OAuth2ClientProfileEnabled, CustomerLockBoxEnabled, MailTipsAllTipsEnabled, MailTipsExternalRecipientsTipsEnabled, MailTipsGroupMetricsEnabled, MailTipsLargeAudienceThreshold }
Try-Get 'transport.SmtpAuthDisabled' { (Get-TransportConfig).SmtpClientAuthenticationDisabled }
Try-Get 'externalInOutlook' { (Get-ExternalInOutlook).Enabled }
Try-Get 'remoteDomain.Default.AutoFwd' { (Get-RemoteDomain -Identity Default).AutoForwardEnabled }
Try-Get 'outbound.Default' { Get-HostedOutboundSpamFilterPolicy -Identity Default | Select-Object AutoForwardingMode, BccSuspiciousOutboundMail, NotifyOutboundSpam }
Try-Get 'antiphish.Default' { Get-AntiPhishPolicy | Where-Object IsDefault | Select-Object PhishThresholdLevel, EnableMailboxIntelligenceProtection, EnableTargetedUserProtection, EnableTargetedDomainsProtection, HonorDmarcPolicy, EnableSpoofIntelligence, EnableFirstContactSafetyTips }
Try-Get 'antispam.Default' { Get-HostedContentFilterPolicy -Identity Default | Select-Object BulkThreshold, SpamAction, HighConfidenceSpamAction, HighConfidencePhishAction, PhishSpamAction, ZapEnabled, SpamZapEnabled, PhishZapEnabled, @{n = 'AllowedSenderDomains'; e = { @($_.AllowedSenderDomains).Count } } }
Try-Get 'malware.Default' { Get-MalwareFilterPolicy -Identity Default | Select-Object EnableFileFilter, ZapEnabled, EnableInternalSenderAdminNotifications, @{n = 'FileTypes'; e = { @($_.FileTypes).Count } }, @{n = 'Missing'; e = { $ft = @($_.FileTypes); @('dmg', 'js', 'jse', 'ps1', 'rgs', 'vhd') | Where-Object { $_ -notin $ft } } } }
Try-Get 'safeAttach' { Get-SafeAttachmentPolicy | Select-Object Name, Enable, Action, Redirect }
Try-Get 'atpO365.SPO/OD/Teams' { (Get-AtpPolicyForO365).EnableATPForSPOTeamsODB }
Try-Get 'safeLinks' { Get-SafeLinksPolicy | Select-Object Name, ScanUrls, TrackClicks, EnableForInternalSenders, DeliverMessageAfterScan }
Try-Get 'presetRules.EOP' { @(Get-EOPProtectionPolicyRule).Count }
Try-Get 'presetRules.ATP' { @(Get-ATPProtectionPolicyRule).Count }
Try-Get 'owa.AdditionalStorage' { Get-OwaMailboxPolicy | Select-Object Name, AdditionalStorageProvidersAvailable }
Try-Get 'sharingPolicy' { Get-SharingPolicy | Where-Object Default | Select-Object Name, Enabled, Domains }
Try-Get 'roleAssignPolicy.addins' { (Get-RoleAssignmentPolicy | Where-Object IsDefault).AssignedRoles | Where-Object { $_ -match 'My.*Apps|MyMarketplaceApps|MyCustomApps|MyReadWriteMailboxApps' } }
Try-Get 'inboundConnectors' { @(Get-InboundConnector).Count }
Try-Get 'transportRules' { @(Get-TransportRule).Count }
Try-Get 'mailboxes' { Get-EXOMailbox -ResultSize Unlimited -PropertySets Minimum, Audit | Group-Object RecipientTypeDetails | ForEach-Object { "$($_.Name)=$($_.Count)" } }
Try-Get 'mailboxAuditEnabled' { Get-EXOMailbox -ResultSize Unlimited -PropertySets Audit | Select-Object AuditEnabled }
Disconnect-ExchangeOnline -Confirm:$false

Connect-IPPSSession -AppId $ClientId -CertificateThumbprint $Thumbprint -Organization $Organization -ShowBanner:$false
Try-Get 'audit.UALIngestion(IPPS)' { (Get-AdminAuditLogConfig).UnifiedAuditLogIngestionEnabled }
Try-Get 'retentionPolicies' { @(Get-RetentionCompliancePolicy) | Select-Object Name, Enabled, Mode }
Try-Get 'dlpPolicies' { @(Get-DlpCompliancePolicy) | Select-Object Name, Mode, @{n = 'Teams'; e = { [bool]$_.TeamsLocation } } }
Try-Get 'labelPolicies' { @(Get-LabelPolicy).Count }
Try-Get 'autoLabelPolicies' { @(Get-AutoSensitivityLabelPolicy).Count }
Try-Get 'alertPolicies' { $a = @(Get-ProtectionAlert); "$(@($a | Where-Object { -not $_.Disabled }).Count) enabled of $($a.Count)" }
Try-Get 'commsCompliance' { @(Get-SupervisoryReviewPolicyV2).Count }
Disconnect-ExchangeOnline -Confirm:$false
