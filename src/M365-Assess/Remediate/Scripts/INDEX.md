# Remediation script index

257 scripts: 127 for checks triaged **Scriptable** and 130 parameterized templates for **Needs decision** checks. Checks without a script are listed in [`coverage.json`](coverage.json).

All scripts are unvalidated (see [README](README.md)). Run with `-WhatIf` first.

| Collector | Check | Name | Bucket | Connects to | Required parameters |
|---|---|---|---|---|---|
| CAEvaluator | [`CA-DEVICE-001`](CAEvaluator/CA-DEVICE-001.ps1) | Sign-in needs a compliant or managed device | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| CAEvaluator | [`CA-DEVICE-002`](CAEvaluator/CA-DEVICE-002.ps1) | Registering security info needs a managed device | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| CAEvaluator | [`CA-DEVICECODE-001`](CAEvaluator/CA-DEVICECODE-001.ps1) | Device code flow sign-ins are blocked | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| CAEvaluator | [`CA-FALLBACK-001`](CAEvaluator/CA-FALLBACK-001.ps1) | CA policies have no valid include target (applies to nobody) | Needs decision | Microsoft Graph | `-Action` |
| CAEvaluator | [`CA-INTUNE-001`](CAEvaluator/CA-INTUNE-001.ps1) | Intune enrollment forces a fresh sign-in every time | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| CAEvaluator | [`CA-LEGACYAUTH-001`](CAEvaluator/CA-LEGACYAUTH-001.ps1) | Conditional Access blocks legacy authentication protocols | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| CAEvaluator | [`CA-MFA-ADMIN-001`](CAEvaluator/CA-MFA-ADMIN-001.ps1) | MFA is required for every admin role | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| CAEvaluator | [`CA-MFA-ALL-001`](CAEvaluator/CA-MFA-ALL-001.ps1) | MFA is required for every user | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| CAEvaluator | [`CA-NAMEDLOC-001`](CAEvaluator/CA-NAMEDLOC-001.ps1) | Trusted IP-based named locations susceptible to spoofing | Needs decision | Microsoft Graph | `-NamedLocationId` |
| CAEvaluator | [`CA-NAMEDLOC-002`](CAEvaluator/CA-NAMEDLOC-002.ps1) | CA policies reference stale or deleted named locations | Needs decision | Microsoft Graph | — |
| CAEvaluator | [`CA-PHISHRES-001`](CAEvaluator/CA-PHISHRES-001.ps1) | Admins must sign in with phishing-resistant MFA | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| CAEvaluator | [`CA-REMOTEDEVICE-001`](CAEvaluator/CA-REMOTEDEVICE-001.ps1) | Ensure Remote Access Enforces Device Compliance via Conditional Access | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| CAEvaluator | [`CA-REPORTONLY-001`](CAEvaluator/CA-REPORTONLY-001.ps1) | Conditional Access policies in report-only mode | Needs decision | Microsoft Graph | `-PolicyId`, `-Action` |
| CAEvaluator | [`CA-RISKPOLICY-001`](CAEvaluator/CA-RISKPOLICY-001.ps1) | CA policy combines sign-in risk and user risk (anti-pattern) | Needs decision | Microsoft Graph | `-PolicyId` |
| CAEvaluator | [`CA-ROLECOVERAGE-001`](CAEvaluator/CA-ROLECOVERAGE-001.ps1) | CA policies targeting directory roles miss active Tier-0 roles | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| CAEvaluator | [`CA-SESSION-001`](CAEvaluator/CA-SESSION-001.ps1) | Persistent browser sessions allowed without device compliance | Needs decision | Microsoft Graph | `-Action` |
| CAEvaluator | [`CA-SIGNIN-FREQ-001`](CAEvaluator/CA-SIGNIN-FREQ-001.ps1) | Admin sessions have sign-in frequency set and no persistent browser | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| CAEvaluator | [`CA-SIGNINRISK-001`](CAEvaluator/CA-SIGNINRISK-001.ps1) | A Conditional Access policy acts on sign-in risk | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| CAEvaluator | [`CA-SIGNINRISK-002`](CAEvaluator/CA-SIGNINRISK-002.ps1) | Sign-ins at medium or high risk are blocked | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| CAEvaluator | [`CA-STALEREF-001`](CAEvaluator/CA-STALEREF-001.ps1) | CA policies reference deleted or invalid groups | Needs decision | Microsoft Graph | — |
| CAEvaluator | [`CA-USERRISK-001`](CAEvaluator/CA-USERRISK-001.ps1) | A Conditional Access policy acts on user risk | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| CAEvaluator | [`ENTRA-CA-SESSIONFREQ-001`](CAEvaluator/ENTRA-CA-SESSIONFREQ-001.ps1) | Ensure Conditional Access Enforces Session Sign-In Frequency | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| CAEvaluator | [`ENTRA-SESSIONAUTH-001`](CAEvaluator/ENTRA-SESSIONAUTH-001.ps1) | Ensure Legacy Authentication Protocols are Blocked to Protect Session Authenticity | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| Compliance | [`COMPLIANCE-ALERTPOLICY-001`](Compliance/COMPLIANCE-ALERTPOLICY-001.ps1) | Security Alert Policies Configuration | Scriptable | Security & Compliance PowerShell | — |
| Compliance | [`COMPLIANCE-AUDIT-001`](Compliance/COMPLIANCE-AUDIT-001.ps1) | Unified audit logging (audit log search) is on | Scriptable | Exchange Online | — |
| Compliance | [`COMPLIANCE-COMMS-001`](Compliance/COMPLIANCE-COMMS-001.ps1) | Ensure Communication Compliance Policies are Enabled | Needs decision | Security & Compliance PowerShell | `-Reviewer`, `-MonitoredGroup` |
| Compliance | [`COMPLIANCE-DLP-001`](Compliance/COMPLIANCE-DLP-001.ps1) | Data loss prevention policies are active | Needs decision | Security & Compliance PowerShell | `-SensitiveInformationType` |
| Compliance | [`COMPLIANCE-DLP-002`](Compliance/COMPLIANCE-DLP-002.ps1) | Data loss prevention covers Teams | Needs decision | Security & Compliance PowerShell | `-SensitiveInformationType` |
| Compliance | [`COMPLIANCE-DLP-003`](Compliance/COMPLIANCE-DLP-003.ps1) | Ensure DLP Policies Cover Exchange and SharePoint/OneDrive | Needs decision | Security & Compliance PowerShell | `-SensitiveInformationType` |
| Compliance | [`COMPLIANCE-LABELS-001`](Compliance/COMPLIANCE-LABELS-001.ps1) | Sensitivity label policies have been published | Needs decision | Security & Compliance PowerShell | `-LabelName` |
| Compliance | [`COMPLIANCE-LABELS-002`](Compliance/COMPLIANCE-LABELS-002.ps1) | Ensure Auto-Sensitivity Labeling Policies are Configured | Needs decision | Security & Compliance PowerShell | `-LabelName`, `-SensitiveInformationType` |
| Compliance | [`PURVIEW-AUDIT-001`](Compliance/PURVIEW-AUDIT-001.ps1) | Unified Audit Logging Enabled | Scriptable | Exchange Online | — |
| Compliance | [`PURVIEW-RETENTION-001`](Compliance/PURVIEW-RETENTION-001.ps1) | Data Retention Policies | Needs decision | Security & Compliance PowerShell | `-RetentionDays` |
| DNS | [`DNS-DKIM-001`](DNS/DNS-DKIM-001.ps1) | Every Exchange Online domain signs mail with DKIM | Needs decision | Exchange Online | — |
| Defender | [`DEFENDER-ANTIMALWARE-001`](Defender/DEFENDER-ANTIMALWARE-001.ps1) | Anti-malware blocks common risky attachment types | Scriptable | Exchange Online | — |
| Defender | [`DEFENDER-ANTIMALWARE-002`](Defender/DEFENDER-ANTIMALWARE-002.ps1) | Admins get alerts when an internal sender sends malware | Scriptable | Exchange Online | `-AdminAddress` |
| Defender | [`DEFENDER-ANTIPHISH-001`](Defender/DEFENDER-ANTIPHISH-001.ps1) | Anti-phishing protection is configured through a policy | Scriptable | Exchange Online | — |
| Defender | [`DEFENDER-ANTISPAM-001`](Defender/DEFENDER-ANTISPAM-001.ps1) | Outbound spam policy alerts administrators | Scriptable | Exchange Online | — |
| Defender | [`DEFENDER-ANTISPAM-002`](Defender/DEFENDER-ANTISPAM-002.ps1) | No allowed sender domains in inbound anti-spam policies | Needs decision | Exchange Online | — |
| Defender | [`DEFENDER-MALWARE-002`](Defender/DEFENDER-MALWARE-002.ps1) | Attachment filtering covers a broad list of file types | Scriptable | Exchange Online | — |
| Defender | [`DEFENDER-OUTBOUND-001`](Defender/DEFENDER-OUTBOUND-001.ps1) | Outbound anti-spam sending limits are set | Scriptable | Exchange Online | `-NotifyAddress` |
| Defender | [`DEFENDER-PRIORITY-001`](Defender/DEFENDER-PRIORITY-001.ps1) | Priority account protection is switched on and set up | Needs decision | Exchange Online | — |
| Defender | [`DEFENDER-PRIORITY-002`](Defender/DEFENDER-PRIORITY-002.ps1) | Priority accounts get the Strict preset security policy | Needs decision | Exchange Online | `-PriorityGroup` |
| Defender | [`DEFENDER-REALTIMESCAN-001`](Defender/DEFENDER-REALTIMESCAN-001.ps1) | Ensure Defender Antivirus real-time protection is enabled | Needs decision | Microsoft Graph | `-AssignToGroupId`, `-AssignToAllDevices` |
| Defender | [`DEFENDER-SAFEATTACH-001`](Defender/DEFENDER-SAFEATTACH-001.ps1) | Safe Attachments scanning is applied through an active policy | Scriptable | Exchange Online | — |
| Defender | [`DEFENDER-SAFEATTACH-002`](Defender/DEFENDER-SAFEATTACH-002.ps1) | Safe Attachments protects SharePoint, OneDrive and Teams | Scriptable | Exchange Online | — |
| Defender | [`DEFENDER-SAFELINKS-001`](Defender/DEFENDER-SAFELINKS-001.ps1) | Safe Links covers Office desktop and web apps | Scriptable | Exchange Online | — |
| Defender | [`DEFENDER-ZAP-001`](Defender/DEFENDER-ZAP-001.ps1) | Teams has zero-hour auto purge switched on | Scriptable | Exchange Online | — |
| EntApp | [`ENTRA-APPREG-002`](EntApp/ENTRA-APPREG-002.ps1) | Apps with localhost redirect URIs in production | Needs decision | Microsoft Graph | `-ApplicationObjectId` |
| EntApp | [`ENTRA-APPREG-003`](EntApp/ENTRA-APPREG-003.ps1) | Apps with HTTP (non-HTTPS) redirect URIs | Needs decision | Microsoft Graph | `-ApplicationObjectId` |
| EntApp | [`ENTRA-APPREG-004`](EntApp/ENTRA-APPREG-004.ps1) | Apps with wildcard redirect URIs (open redirect risk) | Needs decision | Microsoft Graph | `-ApplicationObjectId` |
| EntApp | [`ENTRA-ENTAPP-001`](EntApp/ENTRA-ENTAPP-001.ps1) | Enabled apps with client credentials (secrets or certificates) | Needs decision | Microsoft Graph | `-ApplicationObjectId` |
| EntApp | [`ENTRA-ENTAPP-002`](EntApp/ENTRA-ENTAPP-002.ps1) | Inactive apps with credentials (no sign-in > 90 days) | Needs decision | Microsoft Graph | `-ApplicationObjectId` |
| EntApp | [`ENTRA-ENTAPP-003`](EntApp/ENTRA-ENTAPP-003.ps1) | Foreign apps with dangerous application permissions | Needs decision | Microsoft Graph | `-ServicePrincipalId`, `-Permission` |
| EntApp | [`ENTRA-ENTAPP-004`](EntApp/ENTRA-ENTAPP-004.ps1) | Foreign apps with dangerous delegated permissions | Needs decision | Microsoft Graph | `-ServicePrincipalId`, `-Permission` |
| EntApp | [`ENTRA-ENTAPP-005`](EntApp/ENTRA-ENTAPP-005.ps1) | Foreign apps with Entra directory roles | Needs decision | Microsoft Graph | `-ServicePrincipalId` |
| EntApp | [`ENTRA-ENTAPP-006`](EntApp/ENTRA-ENTAPP-006.ps1) | Apps with excessive permission count (>10 application permissions) | Needs decision | Microsoft Graph | `-ServicePrincipalId`, `-Permission` |
| EntApp | [`ENTRA-ENTAPP-007`](EntApp/ENTRA-ENTAPP-007.ps1) | App instance property lock not enabled | Scriptable | Microsoft Graph | — |
| EntApp | [`ENTRA-ENTAPP-008`](EntApp/ENTRA-ENTAPP-008.ps1) | Managed identities with dangerous application permissions | Needs decision | Microsoft Graph | `-ServicePrincipalId`, `-Permission` |
| EntApp | [`ENTRA-ENTAPP-009`](EntApp/ENTRA-ENTAPP-009.ps1) | Managed identities with Entra directory roles | Needs decision | Microsoft Graph | `-ServicePrincipalId` |
| EntApp | [`ENTRA-ENTAPP-010`](EntApp/ENTRA-ENTAPP-010.ps1) | Internal apps with Tier 0 application permissions (Global Admin escalation paths) | Needs decision | Microsoft Graph | `-ServicePrincipalId`, `-Permission` |
| EntApp | [`ENTRA-ENTAPP-011`](EntApp/ENTRA-ENTAPP-011.ps1) | Foreign apps with Tier 1 data access permissions (Mail, Files, Sites) | Needs decision | Microsoft Graph | `-ServicePrincipalId`, `-Permission` |
| EntApp | [`ENTRA-ENTAPP-012`](EntApp/ENTRA-ENTAPP-012.ps1) | Apps using client secrets instead of certificates | Needs decision | Microsoft Graph | `-ApplicationObjectId`, `-CertificatePath` |
| EntApp | [`ENTRA-ENTAPP-013`](EntApp/ENTRA-ENTAPP-013.ps1) | Apps with expired credentials still present | Needs decision | Microsoft Graph | — |
| EntApp | [`ENTRA-ENTAPP-014`](EntApp/ENTRA-ENTAPP-014.ps1) | Apps with both secret and certificate credentials (dual credential types) | Needs decision | Microsoft Graph | `-ApplicationObjectId` |
| EntApp | [`ENTRA-ENTAPP-015`](EntApp/ENTRA-ENTAPP-015.ps1) | Service principals with client secret and permanent privileged directory role | Needs decision | Microsoft Graph | `-ServicePrincipalId`, `-Action` |
| EntApp | [`ENTRA-ENTAPP-016`](EntApp/ENTRA-ENTAPP-016.ps1) | Tier 0 permission apps with owners assigned (owner can impersonate) | Needs decision | Microsoft Graph | `-ApplicationObjectId` |
| EntApp | [`ENTRA-ENTAPP-017`](EntApp/ENTRA-ENTAPP-017.ps1) | Apps with directory roles that have owners assigned | Needs decision | Microsoft Graph | `-ApplicationObjectId` |
| EntApp | [`ENTRA-ENTAPP-018`](EntApp/ENTRA-ENTAPP-018.ps1) | Credentialed apps with no owners (orphaned) | Needs decision | Microsoft Graph | `-OwnerId` |
| EntApp | [`ENTRA-ENTAPP-019`](EntApp/ENTRA-ENTAPP-019.ps1) | Tier 0 apps with no sign-in activity (unused privileged permissions) | Needs decision | Microsoft Graph | `-ServicePrincipalId`, `-Permission` |
| EntApp | [`ENTRA-ENTAPP-021`](EntApp/ENTRA-ENTAPP-021.ps1) | Multi-tenant app registrations (AzureADMultipleOrgs) | Needs decision | Microsoft Graph | `-ApplicationObjectId` |
| Entra | [`ENTRA-ADMIN-001`](Entra/ENTRA-ADMIN-001.ps1) | Global Administrator count stays in the two-to-four range | Needs decision | Microsoft Graph | — |
| Entra | [`ENTRA-ADMIN-004`](Entra/ENTRA-ADMIN-004.ps1) | Ensure all Global Administrators use phishing-resistant MFA | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| Entra | [`ENTRA-APPREG-001`](Entra/ENTRA-APPREG-001.ps1) | Users Can Register Applications | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-APPS-001`](Entra/ENTRA-APPS-001.ps1) | Users cannot register third-party integrated apps | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-APPS-003`](Entra/ENTRA-APPS-003.ps1) | Ensure legacy MSOL and Azure AD PowerShell module access is blocked | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-AUTHMETHOD-001`](Entra/ENTRA-AUTHMETHOD-001.ps1) | Weak sign-in methods such as SMS and voice are switched off | Needs decision | Microsoft Graph | — |
| Entra | [`ENTRA-AUTHMETHOD-002`](Entra/ENTRA-AUTHMETHOD-002.ps1) | Email one-time passcode sign-in is switched off | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-AUTHMETHOD-003`](Entra/ENTRA-AUTHMETHOD-003.ps1) | Authenticator push shows number matching and context to stop MFA fatigue | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-AUTHMETHOD-004`](Entra/ENTRA-AUTHMETHOD-004.ps1) | System-preferred MFA is switched on | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-AUTHMETHOD-005`](Entra/ENTRA-AUTHMETHOD-005.ps1) | Ensure authentication methods policy is fully migrated to the converged policy | Needs decision | Microsoft Graph | — |
| Entra | [`ENTRA-AUTHMETHOD-006`](Entra/ENTRA-AUTHMETHOD-006.ps1) | Ensure suspicious activity reporting is enabled for MFA prompts | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-AUTHMETHOD-007`](Entra/ENTRA-AUTHMETHOD-007.ps1) | Ensure Temporary Access Pass authentication method is enabled | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-AUTHMETHOD-008`](Entra/ENTRA-AUTHMETHOD-008.ps1) | Ensure Temporary Access Pass is configured as single-use only | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-BREAKGLASS-002`](Entra/ENTRA-BREAKGLASS-002.ps1) | Break-glass account sign-ins raise alerts | Needs decision | Azure Resource Manager | `-WorkspaceResourceId` |
| Entra | [`ENTRA-CA-001`](Entra/ENTRA-CA-001.ps1) | Conditional Access blocks legacy authentication protocols | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| Entra | [`ENTRA-CLOUDADMIN-002`](Entra/ENTRA-CLOUDADMIN-002.ps1) | Admin accounts carry licenses with minimal app access | Needs decision | Microsoft Graph | `-SkuId` |
| Entra | [`ENTRA-CONSENT-001`](Entra/ENTRA-CONSENT-001.ps1) | Users cannot grant apps consent to company data | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-CONSENT-002`](Entra/ENTRA-CONSENT-002.ps1) | Admin consent request workflow is switched on | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-CONSENT-003`](Entra/ENTRA-CONSENT-003.ps1) | User consent restricted to verified publishers only | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-CONSENT-004`](Entra/ENTRA-CONSENT-004.ps1) | Tenant-wide admin consent grants to third-party apps | Needs decision | Microsoft Graph | `-ServicePrincipalId` |
| Entra | [`ENTRA-CONSENT-005`](Entra/ENTRA-CONSENT-005.ps1) | Ensure admin consent request has designated reviewers configured | Needs decision | Microsoft Graph | `-ReviewerId` |
| Entra | [`ENTRA-CONSENT-006`](Entra/ENTRA-CONSENT-006.ps1) | Ensure admin consent request sends email notifications to reviewers | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-DEVICE-001`](Entra/ENTRA-DEVICE-001.ps1) | Entra device join is limited to selected users | Scriptable | Microsoft Graph | `-AllowedGroupId` |
| Entra | [`ENTRA-DEVICE-002`](Entra/ENTRA-DEVICE-002.ps1) | Each user may register only a limited number of devices | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-DEVICE-003`](Entra/ENTRA-DEVICE-003.ps1) | Global Administrators do not become local admins on Entra join | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-DEVICE-004`](Entra/ENTRA-DEVICE-004.ps1) | Local admin rights granted at Entra join are limited | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-DEVICE-005`](Entra/ENTRA-DEVICE-005.ps1) | Windows LAPS is switched on in Entra | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-DEVICE-006`](Entra/ENTRA-DEVICE-006.ps1) | Users cannot read BitLocker recovery keys for their devices | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-DISABLED-001`](Entra/ENTRA-DISABLED-001.ps1) | Disabled Member Account Count | Needs decision | Microsoft Graph | `-InactiveDays` |
| Entra | [`ENTRA-GROUP-001`](Entra/ENTRA-GROUP-001.ps1) | Security group creation is limited to admins | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-GROUP-002`](Entra/ENTRA-GROUP-002.ps1) | A dynamic group collects all guest users | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-GROUP-003`](Entra/ENTRA-GROUP-003.ps1) | Only approved, managed groups are public | Needs decision | Microsoft Graph | `-Action` |
| Entra | [`ENTRA-GROUP-004`](Entra/ENTRA-GROUP-004.ps1) | Dynamic groups with user-controllable membership rules in privileged contexts | Needs decision | Microsoft Graph | `-GroupId` |
| Entra | [`ENTRA-GROUP-005`](Entra/ENTRA-GROUP-005.ps1) | Sensitive groups not protected with role-assignable flag | Needs decision | Microsoft Graph | `-SourceGroupId` |
| Entra | [`ENTRA-GUEST-004`](Entra/ENTRA-GUEST-004.ps1) | B2B invitations are limited to an allow list of domains | Needs decision | Microsoft Graph | `-AllowedDomain` |
| Entra | [`ENTRA-HYBRID-002`](Entra/ENTRA-HYBRID-002.ps1) | On-premises synced users holding Tier-0/1 Entra roles | Needs decision | Microsoft Graph | `-ConfirmReplacementAccounts` |
| Entra | [`ENTRA-MFA-001`](Entra/ENTRA-MFA-001.ps1) | Every member user is registered for MFA | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-MFA-002`](Entra/ENTRA-MFA-002.ps1) | Percentage of users without MFA method registered | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-ORGSETTING-001`](Entra/ENTRA-ORGSETTING-001.ps1) | Users cannot add apps and services they own | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-ORGSETTING-002`](Entra/ENTRA-ORGSETTING-002.ps1) | Forms internal phishing protection is switched on | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-ORGSETTING-004`](Entra/ENTRA-ORGSETTING-004.ps1) | Only selected staff may use shared Bookings pages | Scriptable | Exchange Online | — |
| Entra | [`ENTRA-PASSWORD-001`](Entra/ENTRA-PASSWORD-001.ps1) | Password expiry is switched off (never expire) | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-PASSWORD-002`](Entra/ENTRA-PASSWORD-002.ps1) | A tenant-specific banned password list is in use | Needs decision | Microsoft Graph | `-BannedTerm` |
| Entra | [`ENTRA-PASSWORD-003`](Entra/ENTRA-PASSWORD-003.ps1) | Smart Lockout Threshold | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-PASSWORD-004`](Entra/ENTRA-PASSWORD-004.ps1) | Custom Banned Password Count | Needs decision | Microsoft Graph | `-BannedTerm` |
| Entra | [`ENTRA-PERUSER-001`](Entra/ENTRA-PERUSER-001.ps1) | Legacy per-user MFA is switched off | Needs decision | Microsoft Graph | `-ConfirmCaEnforcesMfa` |
| Entra | [`ENTRA-PIM-001`](Entra/ENTRA-PIM-001.ps1) | Privileged roles are assigned through PIM | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| Entra | [`ENTRA-PIM-002`](Entra/ENTRA-PIM-002.ps1) | Guest access is checked by recurring access reviews | Needs decision | Microsoft Graph | `-FallbackReviewerId` |
| Entra | [`ENTRA-PIM-003`](Entra/ENTRA-PIM-003.ps1) | Privileged role holders are checked by recurring access reviews | Needs decision | Microsoft Graph | `-ReviewerId` |
| Entra | [`ENTRA-PIM-004`](Entra/ENTRA-PIM-004.ps1) | Activating Global Administrator needs approval | Needs decision | Microsoft Graph | `-ApproverGroupId` |
| Entra | [`ENTRA-PIM-005`](Entra/ENTRA-PIM-005.ps1) | Activating Privileged Role Administrator needs approval | Needs decision | Microsoft Graph | `-ApproverGroupId` |
| Entra | [`ENTRA-PIM-006`](Entra/ENTRA-PIM-006.ps1) | Tier-0 role activation duration exceeds 4 hours | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-PIM-007`](Entra/ENTRA-PIM-007.ps1) | Justification not required on Tier-0 role activation | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-PIM-008`](Entra/ENTRA-PIM-008.ps1) | MFA not required on Tier-0 role activation | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-PIM-009`](Entra/ENTRA-PIM-009.ps1) | Permanent eligible assignments allowed for Tier-0 roles | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-PIM-010`](Entra/ENTRA-PIM-010.ps1) | No admin notification on Tier-0 role activation | Scriptable | Microsoft Graph | `-NotifyAddress` |
| Entra | [`ENTRA-PRIVREMOTE-001`](Entra/ENTRA-PRIVREMOTE-001.ps1) | Ensure privileged commands require PIM activation for remote access | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| Entra | [`ENTRA-SESSION-001`](Entra/ENTRA-SESSION-001.ps1) | The 'Stay signed in?' prompt is not shown | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-SSPR-001`](Entra/ENTRA-SSPR-001.ps1) | Ensure MFA Registration Campaign is enabled to nudge users toward stronger methods | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-SSPR-002`](Entra/ENTRA-SSPR-002.ps1) | SSPR enabled for admin accounts | Needs decision | Microsoft Graph | — |
| Entra | [`ENTRA-TENANT-001`](Entra/ENTRA-TENANT-001.ps1) | Non-admin users are blocked from creating tenants | Scriptable | Microsoft Graph | — |
| Entra | [`ENTRA-TOU-001`](Entra/ENTRA-TOU-001.ps1) | Ensure Terms of Use agreement policy is configured | Needs decision | Microsoft Graph | `-PdfPath` |
| ExchangeOnline | [`EXO-ADDINS-001`](ExchangeOnline/EXO-ADDINS-001.ps1) | Users cannot install Outlook add-ins themselves | Scriptable | Exchange Online | — |
| ExchangeOnline | [`EXO-ANTIPHISH-001`](ExchangeOnline/EXO-ANTIPHISH-001.ps1) | Anti-Phishing Policy Configuration | Scriptable | Exchange Online | — |
| ExchangeOnline | [`EXO-ANTISPAM-001`](ExchangeOnline/EXO-ANTISPAM-001.ps1) | Anti-Spam Policy Configuration | Scriptable | Exchange Online | — |
| ExchangeOnline | [`EXO-AUDIT-001`](ExchangeOnline/EXO-AUDIT-001.ps1) | Mailbox auditing is on tenant-wide (AuditDisabled = False) | Scriptable | Exchange Online | — |
| ExchangeOnline | [`EXO-AUDIT-002`](ExchangeOnline/EXO-AUDIT-002.ps1) | No mailbox has AuditBypassEnabled set | Scriptable | Exchange Online | — |
| ExchangeOnline | [`EXO-AUDIT-003`](ExchangeOnline/EXO-AUDIT-003.ps1) | Mailbox audit actions are configured for each logon type | Scriptable | Exchange Online | — |
| ExchangeOnline | [`EXO-AUTH-001`](ExchangeOnline/EXO-AUTH-001.ps1) | Exchange Online uses modern authentication | Scriptable | Exchange Online | — |
| ExchangeOnline | [`EXO-AUTH-002`](ExchangeOnline/EXO-AUTH-002.ps1) | SMTP AUTH client submission is switched off | Needs decision | Exchange Online | — |
| ExchangeOnline | [`EXO-CONNFILTER-001`](ExchangeOnline/EXO-CONNFILTER-001.ps1) | No IP addresses are allow-listed in the connection filter | Needs decision | Exchange Online | — |
| ExchangeOnline | [`EXO-CONNFILTER-002`](ExchangeOnline/EXO-CONNFILTER-002.ps1) | The connection filter's Microsoft safe list is not used | Scriptable | Exchange Online | — |
| ExchangeOnline | [`EXO-DIRECTSEND-001`](ExchangeOnline/EXO-DIRECTSEND-001.ps1) | Ensure Direct Send is not allowed for unauthorized relay | Needs decision | Exchange Online | `-Action` |
| ExchangeOnline | [`EXO-DKIM-001`](ExchangeOnline/EXO-DKIM-001.ps1) | DKIM Signing Configuration | Needs decision | Exchange Online | — |
| ExchangeOnline | [`EXO-EXTTAG-001`](ExchangeOnline/EXO-EXTTAG-001.ps1) | Mail from outside the organization is tagged as external | Scriptable | Exchange Online | — |
| ExchangeOnline | [`EXO-FORWARD-001`](ExchangeOnline/EXO-FORWARD-001.ps1) | Every route for automatic mail forwarding is blocked | Scriptable | Exchange Online | — |
| ExchangeOnline | [`EXO-LOCKBOX-001`](ExchangeOnline/EXO-LOCKBOX-001.ps1) | Customer Lockbox is switched on | Scriptable | Exchange Online | — |
| ExchangeOnline | [`EXO-MAILTIPS-001`](ExchangeOnline/EXO-MAILTIPS-001.ps1) | MailTips are shown to users | Scriptable | Exchange Online | — |
| ExchangeOnline | [`EXO-MALWARE-001`](ExchangeOnline/EXO-MALWARE-001.ps1) | Malware Filter Policy Configuration | Scriptable | Exchange Online | — |
| ExchangeOnline | [`EXO-OWA-001`](ExchangeOnline/EXO-OWA-001.ps1) | Outlook on the web blocks extra storage providers | Scriptable | Exchange Online | — |
| ExchangeOnline | [`EXO-SHAREDMBX-001`](ExchangeOnline/EXO-SHAREDMBX-001.ps1) | Shared mailbox accounts have sign-in blocked | Scriptable | Exchange Online, Microsoft Graph | — |
| ExchangeOnline | [`EXO-SHARING-001`](ExchangeOnline/EXO-SHARING-001.ps1) | Calendars cannot be shared externally | Scriptable | Exchange Online | — |
| ExchangeOnline | [`EXO-TRANSPORT-001`](ExchangeOnline/EXO-TRANSPORT-001.ps1) | Transport rules do not bypass filtering for specific domains | Needs decision | Exchange Online | `-Action` |
| ExchangeOnline | [`EXO-TRANSPORT-002`](ExchangeOnline/EXO-TRANSPORT-002.ps1) | Transport Rule Configuration for External Forwarding | Needs decision | Exchange Online | — |
| Forms | [`FORMS-CONFIG-001`](Forms/FORMS-CONFIG-001.ps1) | Ensure external users cannot respond to Microsoft Forms | Scriptable | Microsoft Graph | — |
| Forms | [`FORMS-CONFIG-002`](Forms/FORMS-CONFIG-002.ps1) | Ensure external users cannot collaborate on Microsoft Forms | Scriptable | Microsoft Graph | — |
| Forms | [`FORMS-CONFIG-003`](Forms/FORMS-CONFIG-003.ps1) | Ensure external users cannot view form results | Scriptable | Microsoft Graph | — |
| Forms | [`FORMS-CONFIG-004`](Forms/FORMS-CONFIG-004.ps1) | Ensure Microsoft Forms phishing protection is enabled | Scriptable | Microsoft Graph | — |
| Forms | [`FORMS-CONFIG-005`](Forms/FORMS-CONFIG-005.ps1) | Ensure respondent identity recording is enabled by default | Scriptable | Microsoft Graph | — |
| Forms | [`FORMS-CONFIG-006`](Forms/FORMS-CONFIG-006.ps1) | Ensure Bing image and video search is disabled in Forms | Scriptable | Microsoft Graph | — |
| Intune | [`INTUNE-APPCONTROL-001`](Intune/INTUNE-APPCONTROL-001.ps1) | Ensure application control policies restrict unauthorized software | Needs decision | Microsoft Graph | `-AssignToGroupId`, `-AssignToAll` |
| Intune | [`INTUNE-AUTODISC-001`](Intune/INTUNE-AUTODISC-001.ps1) | Ensure automated device discovery and enrollment is configured | Scriptable | Microsoft Graph | — |
| Intune | [`INTUNE-COMPLIANCE-001`](Intune/INTUNE-COMPLIANCE-001.ps1) | Devices with no compliance policy count as non-compliant | Scriptable | Microsoft Graph | — |
| Intune | [`INTUNE-ENCRYPTION-001`](Intune/INTUNE-ENCRYPTION-001.ps1) | Device Encryption Policy | Needs decision | Microsoft Graph | `-AssignToGroupId`, `-AssignToAll` |
| Intune | [`INTUNE-ENROLL-001`](Intune/INTUNE-ENROLL-001.ps1) | Personal devices cannot enroll by default | Needs decision | Microsoft Graph | — |
| Intune | [`INTUNE-ENROLLMENT-001`](Intune/INTUNE-ENROLLMENT-001.ps1) | Device Enrollment Restrictions | Needs decision | Microsoft Graph | — |
| Intune | [`INTUNE-FIPS-001`](Intune/INTUNE-FIPS-001.ps1) | Ensure FIPS-validated cryptography is enforced on managed devices | Needs decision | Microsoft Graph | `-AssignToGroupId`, `-AssignToAll` |
| Intune | [`INTUNE-FIREWALL-001`](Intune/INTUNE-FIREWALL-001.ps1) | Ensure Windows Firewall Is Enabled with Inbound Traffic Blocked by Default on Managed Devices | Needs decision | Microsoft Graph | `-AssignToGroupId`, `-AssignToAll` |
| Intune | [`INTUNE-INVENTORY-001`](Intune/INTUNE-INVENTORY-001.ps1) | Ensure Intune serves as authoritative device inventory with categories | Needs decision | Microsoft Graph | `-CategoryName` |
| Intune | [`INTUNE-MOBILECODE-001`](Intune/INTUNE-MOBILECODE-001.ps1) | Ensure PowerShell Execution Policy Restricts Script Execution on Managed Devices | Needs decision | Microsoft Graph | `-AssignToGroupId`, `-AssignToAll` |
| Intune | [`INTUNE-MOBILEENCRYPT-001`](Intune/INTUNE-MOBILEENCRYPT-001.ps1) | Ensure mobile device compliance policies require encryption | Needs decision | Microsoft Graph | — |
| Intune | [`INTUNE-PORTSTORAGE-001`](Intune/INTUNE-PORTSTORAGE-001.ps1) | Ensure portable storage devices are restricted on external systems | Needs decision | Microsoft Graph | `-AssignToGroupId`, `-AssignToAll` |
| Intune | [`INTUNE-REMOTEVPN-001`](Intune/INTUNE-REMOTEVPN-001.ps1) | Ensure Always-On VPN Is Configured for Managed Remote Devices | Needs decision | Microsoft Graph | `-ServerAddress`, `-ConnectionType`, `-AssignToGroupId`, `-AssignToAll` |
| Intune | [`INTUNE-REMOVABLEMEDIA-001`](Intune/INTUNE-REMOVABLEMEDIA-001.ps1) | Ensure Removable Media Use is Blocked on Managed Devices | Needs decision | Microsoft Graph | `-AssignToGroupId`, `-AssignToAll` |
| Intune | [`INTUNE-SECURITY-001`](Intune/INTUNE-SECURITY-001.ps1) | Device Compliance Policy Baseline | Needs decision | Microsoft Graph | `-AssignToGroupId`, `-AssignToAll` |
| Intune | [`INTUNE-UPDATE-001`](Intune/INTUNE-UPDATE-001.ps1) | Windows Update Ring Configuration | Needs decision | Microsoft Graph | `-AssignToGroupId`, `-AssignToAll` |
| Intune | [`INTUNE-VPNCONFIG-001`](Intune/INTUNE-VPNCONFIG-001.ps1) | Ensure VPN Split Tunneling is Prevented on Managed Devices | Needs decision | Microsoft Graph | `-ServerAddress`, `-ConnectionType`, `-AssignToGroupId`, `-AssignToAll` |
| Intune | [`INTUNE-WIFI-001`](Intune/INTUNE-WIFI-001.ps1) | Ensure WiFi Enterprise Authentication and Encryption on Managed Devices | Needs decision | Microsoft Graph | `-Ssid`, `-RadiusServerName`, `-RootCertificateProfileId`, `-ClientCertificateProfileId`, `-AssignToGroupId`, `-AssignToAll` |
| PowerBI | [`PBI-API-001`](PowerBI/PBI-API-001.ps1) | Power BI API access by service principals is limited | Scriptable | Power BI | — |
| PowerBI | [`PBI-AUTH-001`](PowerBI/PBI-AUTH-001.ps1) | Power BI ResourceKey authentication is blocked | Scriptable | Power BI | — |
| PowerBI | [`PBI-CONTENT-001`](PowerBI/PBI-CONTENT-001.ps1) | Power BI guest content access is limited | Scriptable | Power BI | — |
| PowerBI | [`PBI-GUEST-001`](PowerBI/PBI-GUEST-001.ps1) | Power BI guest access is limited | Scriptable | Power BI | — |
| PowerBI | [`PBI-INVITE-001`](PowerBI/PBI-INVITE-001.ps1) | Power BI external invitations are limited | Scriptable | Power BI | — |
| PowerBI | [`PBI-LABELS-001`](PowerBI/PBI-LABELS-001.ps1) | Power BI users can apply sensitivity labels | Scriptable | Power BI | — |
| PowerBI | [`PBI-LINK-001`](PowerBI/PBI-LINK-001.ps1) | Power BI shareable links are limited | Scriptable | Power BI | — |
| PowerBI | [`PBI-PROFILE-001`](PowerBI/PBI-PROFILE-001.ps1) | Power BI profile creation by service principals is blocked | Scriptable | Power BI | — |
| PowerBI | [`PBI-PUBLISH-001`](PowerBI/PBI-PUBLISH-001.ps1) | Power BI Publish to web is limited | Scriptable | Power BI | — |
| PowerBI | [`PBI-SCRIPT-001`](PowerBI/PBI-SCRIPT-001.ps1) | Power BI R and Python visuals are switched off | Scriptable | Power BI | — |
| PowerBI | [`PBI-SHARING-001`](PowerBI/PBI-SHARING-001.ps1) | Power BI external data sharing is limited | Scriptable | Power BI | — |
| PowerBI | [`PBI-TENANT-001`](PowerBI/PBI-TENANT-001.ps1) | Power BI External Sharing Configuration | Scriptable | Power BI | — |
| PowerBI | [`PBI-TENANT-002`](PowerBI/PBI-TENANT-002.ps1) | Power BI Publish to Web Configuration | Scriptable | Power BI | — |
| PowerBI | [`PBI-TENANT-003`](PowerBI/PBI-TENANT-003.ps1) | Power BI Guest Access Configuration | Scriptable | Power BI | — |
| PowerBI | [`POWERBI-AUTH-001`](PowerBI/POWERBI-AUTH-001.ps1) | Power BI ResourceKey authentication is blocked | Scriptable | Power BI | — |
| PowerBI | [`POWERBI-AUTH-002`](PowerBI/POWERBI-AUTH-002.ps1) | Power BI API access by service principals is limited | Scriptable | Power BI | — |
| PowerBI | [`POWERBI-AUTH-003`](PowerBI/POWERBI-AUTH-003.ps1) | Power BI profile creation by service principals is blocked | Scriptable | Power BI | — |
| PowerBI | [`POWERBI-GUEST-001`](PowerBI/POWERBI-GUEST-001.ps1) | Power BI guest access is limited | Scriptable | Power BI | — |
| PowerBI | [`POWERBI-GUEST-002`](PowerBI/POWERBI-GUEST-002.ps1) | Power BI external invitations are limited | Scriptable | Power BI | — |
| PowerBI | [`POWERBI-GUEST-003`](PowerBI/POWERBI-GUEST-003.ps1) | Power BI guest content access is limited | Scriptable | Power BI | — |
| PowerBI | [`POWERBI-INFOPROT-001`](PowerBI/POWERBI-INFOPROT-001.ps1) | Power BI users can apply sensitivity labels | Scriptable | Power BI | — |
| PowerBI | [`POWERBI-SERVICEPRINCIPAL-001`](PowerBI/POWERBI-SERVICEPRINCIPAL-001.ps1) | Power BI service principals cannot create workspaces, connections or pipelines | Scriptable | Power BI | — |
| PowerBI | [`POWERBI-SHARING-001`](PowerBI/POWERBI-SHARING-001.ps1) | Power BI Publish to web is limited | Scriptable | Power BI | — |
| PowerBI | [`POWERBI-SHARING-002`](PowerBI/POWERBI-SHARING-002.ps1) | Power BI R and Python visuals are switched off | Scriptable | Power BI | — |
| PowerBI | [`POWERBI-SHARING-003`](PowerBI/POWERBI-SHARING-003.ps1) | Power BI shareable links are limited | Scriptable | Power BI | — |
| PowerBI | [`POWERBI-SHARING-004`](PowerBI/POWERBI-SHARING-004.ps1) | Power BI external data sharing is limited | Scriptable | Power BI | — |
| PurviewRetention | [`PURVIEW-RETENTION-002`](PurviewRetention/PURVIEW-RETENTION-002.ps1) | Ensure Exchange is covered by a retention policy | Needs decision | Security & Compliance PowerShell | `-RetentionDays` |
| PurviewRetention | [`PURVIEW-RETENTION-003`](PurviewRetention/PURVIEW-RETENTION-003.ps1) | Ensure Teams is covered by a retention policy | Needs decision | Security & Compliance PowerShell | `-RetentionDays` |
| PurviewRetention | [`PURVIEW-RETENTION-004`](PurviewRetention/PURVIEW-RETENTION-004.ps1) | Ensure SharePoint/OneDrive is covered by a retention policy | Needs decision | Security & Compliance PowerShell | `-RetentionDays` |
| PurviewRetention | [`PURVIEW-RETENTION-005`](PurviewRetention/PURVIEW-RETENTION-005.ps1) | Ensure all retention policies are in Enforce mode | Needs decision | Security & Compliance PowerShell | — |
| SharePoint | [`SPO-ACCESS-001`](SharePoint/SPO-ACCESS-001.ps1) | Conditional Access policy coverage for SharePoint | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| SharePoint | [`SPO-ACCESS-002`](SharePoint/SPO-ACCESS-002.ps1) | Unmanaged device sync restriction | Needs decision | SharePoint Online | `-DomainGuid` |
| SharePoint | [`SPO-AUTH-001`](SharePoint/SPO-AUTH-001.ps1) | SharePoint apps must use modern authentication | Scriptable | SharePoint Online | — |
| SharePoint | [`SPO-B2B-001`](SharePoint/SPO-B2B-001.ps1) | SharePoint and OneDrive use Entra B2B for external users | Scriptable | SharePoint Online | — |
| SharePoint | [`SPO-CUIACCESS-001`](SharePoint/SPO-CUIACCESS-001.ps1) | Ensure SharePoint External Sharing Restricts Access to CUI on Digital Media | Needs decision | SharePoint Online | `-SharingLevel` |
| SharePoint | [`SPO-LOOP-001`](SharePoint/SPO-LOOP-001.ps1) | Loop Components Enabled | Needs decision | SharePoint Online | — |
| SharePoint | [`SPO-LOOP-002`](SharePoint/SPO-LOOP-002.ps1) | OneDrive Loop Sharing | Scriptable | SharePoint Online | — |
| SharePoint | [`SPO-MALWARE-002`](SharePoint/SPO-MALWARE-002.ps1) | Files flagged as infected in SharePoint cannot be downloaded | Scriptable | SharePoint Online | — |
| SharePoint | [`SPO-OD-001`](SharePoint/SPO-OD-001.ps1) | OneDrive external sharing is limited | Scriptable | SharePoint Online | — |
| SharePoint | [`SPO-SCRIPT-001`](SharePoint/SPO-SCRIPT-001.ps1) | Ensure custom script execution is restricted on personal sites | Scriptable | SharePoint Online | — |
| SharePoint | [`SPO-SCRIPT-002`](SharePoint/SPO-SCRIPT-002.ps1) | Ensure custom script execution is restricted on site collections | Scriptable | SharePoint Online | — |
| SharePoint | [`SPO-SESSION-001`](SharePoint/SPO-SESSION-001.ps1) | Unmanaged-device sessions time out after at most 3 idle hours | Scriptable | Microsoft Graph | — |
| SharePoint | [`SPO-SHARING-002`](SharePoint/SPO-SHARING-002.ps1) | SharePoint guests cannot reshare items owned by others | Scriptable | SharePoint Online | — |
| SharePoint | [`SPO-SHARING-003`](SharePoint/SPO-SHARING-003.ps1) | Ensure SharePoint external sharing is managed through domain whitelist/blacklists | Needs decision | SharePoint Online | `-AllowedDomain`, `-BlockedDomain` |
| SharePoint | [`SPO-SHARING-005`](SharePoint/SPO-SHARING-005.ps1) | Guest access to sites and OneDrive lapses after a set time | Scriptable | SharePoint Online | — |
| SharePoint | [`SPO-SHARING-006`](SharePoint/SPO-SHARING-006.ps1) | Verification-code reauthentication interval is limited | Scriptable | SharePoint Online | — |
| SharePoint | [`SPO-SHARING-008`](SharePoint/SPO-SHARING-008.ps1) | Only chosen security groups may share externally | Needs decision | SharePoint Online | `-SecurityGroupId` |
| SharePoint | [`SPO-SITE-001`](SharePoint/SPO-SITE-001.ps1) | Site sharing level within tenant policy | Needs decision | SharePoint Online | — |
| SharePoint | [`SPO-SITE-002`](SharePoint/SPO-SITE-002.ps1) | Sensitive sites have restricted external sharing | Needs decision | SharePoint Online | `-SharingLevel` |
| SharePoint | [`SPO-SYNC-001`](SharePoint/SPO-SYNC-001.ps1) | Unmanaged devices cannot sync OneDrive | Needs decision | SharePoint Online | `-DomainGuid` |
| SharePoint | [`SPO-SYNC-002`](SharePoint/SPO-SYNC-002.ps1) | Mac Sync App Enabled | Needs decision | SharePoint Online | — |
| SharePoint | [`SPO-VERSIONING-001`](SharePoint/SPO-VERSIONING-001.ps1) | Version history configuration | Scriptable | SharePoint Online | — |
| StrykerReadiness | [`CA-EXCLUSION-001`](StrykerReadiness/CA-EXCLUSION-001.ps1) | Privileged admins excluded from Conditional Access policies | Needs decision | Microsoft Graph | `-BreakGlassAccountId` |
| StrykerReadiness | [`ENTRA-APPS-002`](StrykerReadiness/ENTRA-APPS-002.ps1) | App registrations with dangerous Intune write permissions | Needs decision | Microsoft Graph | `-ServicePrincipalId` |
| StrykerReadiness | [`ENTRA-ROLEGROUP-001`](StrykerReadiness/ENTRA-ROLEGROUP-001.ps1) | Unprotected groups in privileged role assignments | Needs decision | Microsoft Graph | `-GroupId` |
| StrykerReadiness | [`ENTRA-STALEADMIN-001`](StrykerReadiness/ENTRA-STALEADMIN-001.ps1) | Admin accounts inactive for more than 90 days | Needs decision | Microsoft Graph | `-BreakGlassAccountId`, `-Action` |
| StrykerReadiness | [`ENTRA-SYNCADMIN-001`](StrykerReadiness/ENTRA-SYNCADMIN-001.ps1) | On-premises synced admin accounts (compromise path) | Needs decision | Microsoft Graph | `-ConfirmReplacementAccounts` |
| StrykerReadiness | [`INTUNE-MAA-001`](StrykerReadiness/INTUNE-MAA-001.ps1) | Multi-Admin Approval not enabled for destructive operations | Needs decision | Microsoft Graph | `-ApproverGroupId` |
| StrykerReadiness | [`INTUNE-RBAC-001`](StrykerReadiness/INTUNE-RBAC-001.ps1) | RBAC role assignments without scope tags | Needs decision | Microsoft Graph | `-RoleAssignmentId`, `-ScopeGroupId` |
| Teams | [`TEAMS-APPS-001`](Teams/TEAMS-APPS-001.ps1) | Chat Resource-Specific Consent Enabled | Scriptable | Microsoft Graph | — |
| Teams | [`TEAMS-APPS-002`](Teams/TEAMS-APPS-002.ps1) | Teams app permission policies are set up | Needs decision | Microsoft Teams | — |
| Teams | [`TEAMS-CLIENT-001`](Teams/TEAMS-CLIENT-001.ps1) | Teams file sharing allows only approved cloud storage | Needs decision | Microsoft Teams | — |
| Teams | [`TEAMS-CLIENT-002`](Teams/TEAMS-CLIENT-002.ps1) | Sending email to Teams channel addresses is blocked | Scriptable | Microsoft Teams | — |
| Teams | [`TEAMS-EXTACCESS-001`](Teams/TEAMS-EXTACCESS-001.ps1) | Teams chat with unmanaged personal accounts is switched off | Scriptable | Microsoft Teams | — |
| Teams | [`TEAMS-EXTACCESS-002`](Teams/TEAMS-EXTACCESS-002.ps1) | External Teams users cannot start chats with staff | Scriptable | Microsoft Teams | — |
| Teams | [`TEAMS-EXTACCESS-003`](Teams/TEAMS-EXTACCESS-003.ps1) | Teams external access is limited to allowed domains | Needs decision | Microsoft Teams | `-AllowedDomain`, `-DisableFederation` |
| Teams | [`TEAMS-EXTACCESS-004`](Teams/TEAMS-EXTACCESS-004.ps1) | Teams chat with consumer Skype accounts is switched off | Scriptable | Microsoft Teams | — |
| Teams | [`TEAMS-GUEST-001`](Teams/TEAMS-GUEST-001.ps1) | Guest Access to Teams | Needs decision | Microsoft Teams | `-Mode` |
| Teams | [`TEAMS-MEETING-001`](Teams/TEAMS-MEETING-001.ps1) | Anonymous people cannot join meetings | Scriptable | Microsoft Teams | — |
| Teams | [`TEAMS-MEETING-002`](Teams/TEAMS-MEETING-002.ps1) | Meetings cannot be started by anonymous or dial-in participants | Scriptable | Microsoft Teams | — |
| Teams | [`TEAMS-MEETING-003`](Teams/TEAMS-MEETING-003.ps1) | Only people in the organization skip the meeting lobby | Scriptable | Microsoft Teams | — |
| Teams | [`TEAMS-MEETING-004`](Teams/TEAMS-MEETING-004.ps1) | Dial-in callers wait in the meeting lobby | Scriptable | Microsoft Teams | — |
| Teams | [`TEAMS-MEETING-005`](Teams/TEAMS-MEETING-005.ps1) | External meeting participants cannot share or request screen control | Scriptable | Microsoft Teams | — |
| Teams | [`TEAMS-MEETING-006`](Teams/TEAMS-MEETING-006.ps1) | Anonymous meeting participants cannot use chat | Scriptable | Microsoft Teams | — |
| Teams | [`TEAMS-MEETING-007`](Teams/TEAMS-MEETING-007.ps1) | Presenting is limited to organizers and co-organizers | Scriptable | Microsoft Teams | — |
| Teams | [`TEAMS-MEETING-008`](Teams/TEAMS-MEETING-008.ps1) | Chat in meetings with external participants is switched off | Scriptable | Microsoft Teams | — |
| Teams | [`TEAMS-MEETING-009`](Teams/TEAMS-MEETING-009.ps1) | Meetings are not recorded by default | Scriptable | Microsoft Teams | — |
| Teams | [`TEAMS-REPORTING-001`](Teams/TEAMS-REPORTING-001.ps1) | Staff can flag security concerns from Teams | Scriptable | Microsoft Teams | — |
