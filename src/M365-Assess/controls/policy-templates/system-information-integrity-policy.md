# System and Information Integrity Policy

- **Organization:** {{clientName}}
- **Microsoft 365 tenant:** {{m365TenantDomain}}
- **Policy owner:** {{securityOfficer}}
- **Effective date:** {{effectiveDate}}
- **Review cycle:** At least every {{reviewCadence}}

## 1. Purpose

This policy sets how {{clientName}} keeps its systems free of known flaws and malicious code, and how it watches them for signs of attack or misuse. Its aim is that weaknesses are fixed before they are used, and that harmful activity is noticed and acted on quickly.

## 2. Scope

This policy applies to:

- Workstations, laptops and mobile devices, managed through: {{endpointManagement}}
- Servers, virtual machines and the software that runs on them.
- Network and security equipment, including the perimeter firewall platform: {{firewallVendor}}
- Email, collaboration and identity services in the Microsoft 365 tenant {{m365TenantDomain}}.
- Any other system that stores, processes or transmits {{clientName}} information.

## 3. Roles & Responsibilities

- **Security Officer ({{securityOfficer}}):** Owns this policy, sets the time limits for fixing flaws, receives security advisories, reviews monitoring results, and decides on exceptions.
- **IT team or managed service provider:** Applies updates, runs anti-malware and monitoring tools, triages their alerts, and reports status to the Security Officer.
- **System owners:** Agree maintenance windows so that updates can be applied on time.
- **All workforce members:** Let updates install, restart devices when asked, do not disable protective software, and report signs of infection or odd system behaviour at once.

## 4. Policy Statements

### 4.1 Flaw remediation

- {{clientName}} shall maintain a documented process for finding, reporting and correcting flaws in its systems. The process shall cover operating systems, applications, firmware and cloud service settings.
- Security updates shall be installed within these times from release, unless a regulation or contract sets a shorter time:
- Critical, or for a flaw known to be exploited: 14 days.
- High: 30 days.
- All others: 90 days.
- Operating system and application updates shall be applied through automated tools wherever possible.
- Updates shall be tested, in proportion to the risk, before they are rolled out widely.
- An update that cannot be applied in time shall be recorded as an exception with compensating safeguards and a planned date.
- Patch status shall be reported to the Security Officer at least once a month.

### 4.2 Protection against malicious code

- Anti-malware protection shall run on every workstation, laptop and server, and on mobile devices where the platform supports it.
- The protection shall be centrally managed, shall update itself automatically, shall scan files as they are opened, downloaded or run, and shall detect harmful behaviour as well as known signatures.
- A full scan of each device shall run at least once a week, unless the tool provides continuous protection that makes scheduled scans unnecessary.
- Users shall not be able to turn the protection off or change its settings.
- Media and files from outside sources shall be scanned before use. Automatic running of content from removable media shall be turned off.
- A detection shall raise an alert to IT. The device shall be cleaned, rebuilt or isolated, and the cause looked into.

### 4.3 Email and web protection

- Inbound email shall be filtered for malicious attachments, harmful links, spoofed senders and spam before it reaches users.
- {{clientName}} email domains shall publish sender authentication records so that others can detect forged mail that claims to come from them.
- Mechanisms shall be in place to detect phishing and to protect workforce members against it.
- Access to web sites known to be malicious shall be blocked on managed devices.

### 4.4 Security alerts and advisories

- The Security Officer shall receive security alerts and advisories from the vendors of the technology {{clientName}} uses, and from government and industry sources.
- Each advisory that applies shall be assessed and acted on within the time limits in section 4.1.

### 4.5 System monitoring

- Systems shall be monitored to detect attacks, signs of likely attack, and unauthorized use. Monitoring shall cover inbound and outbound network traffic, sign-in activity, endpoint behaviour and changes to security settings.
- Alerts from monitoring tools shall be triaged every business day. Alerts that suggest active harm shall be handled under the Incident Response Plan.
- Monitoring tools shall be tuned at least once a year so that important alerts are not lost among false ones.

### 4.6 Integrity of software and information

- Software shall be obtained only from the vendor or another trusted source, and its integrity checked where the vendor provides a means to do so.
- Unauthorized changes to critical system files, configurations and content shall be detected, by integrity monitoring where a regulation requires it and by configuration drift checks otherwise.
- Information that must not be altered improperly, such as financial records and health records, shall be protected by access controls and audit logs that show who changed it.
- Where it is reasonable to do so, mechanisms shall be used to confirm that sensitive information has not been changed or destroyed without authorization.

### 4.7 Unsupported and unprotected systems

- A system that cannot run anti-malware protection or receive security updates shall be isolated on the network, recorded as an exception, and scheduled for replacement.

### 4.8 Records

- Patch reports, anti-malware reports and records of alerts handled shall be retained for at least 12 months, or longer where a law or contract requires it.

## 5. Enforcement & Exceptions

- The Security Officer shall check compliance through patch and anti-malware coverage reports and by sampling alert handling records.
- Disabling protective software, blocking updates, or ignoring an assigned alert is a violation of this policy and may lead to disciplinary action, up to and including termination of employment or contract.
- An exception must be requested in writing, state the business reason and the compensating safeguards, be approved by the Security Officer, and carry an expiry date no more than 12 months away.
- Exceptions shall be recorded in the exception register and reviewed at each policy review.

## 6. Review Cycle

- This policy shall be reviewed at least every {{reviewCadence}}.
- It shall also be reviewed when protective tools change, after a malware or exploitation incident, or when a law, regulation or contract changes what is required.
- The Security Officer shall record each review, including reviews that result in no change.

## 7. Revision History & Approval

### Revision history

- Version 1.0, {{effectiveDate}}: Initial adoption. Prepared by {{securityOfficer}}.

### Approval

- Approved by (name and title):
- Signature:
- Date approved:
