# Contingency, Backup, and Recovery Policy

- **Organization:** {{clientName}}
- **Microsoft 365 tenant:** {{m365TenantDomain}}
- **Policy owner:** {{securityOfficer}}
- **Effective date:** {{effectiveDate}}
- **Review cycle:** At least every {{reviewCadence}}

## 1. Purpose

This policy sets how {{clientName}} prepares for the loss of systems or information and how it gets them back. Its aim is that after a failure, an attack such as ransomware, or a disaster, the organization can keep its essential work going and restore its information within the times the business has agreed.

## 2. Scope

This policy applies to:

- All information that {{clientName}} needs to operate or must keep by law or contract.
- Mailboxes, files and collaboration content in the Microsoft 365 tenant {{m365TenantDomain}}.
- Servers, databases, line-of-business applications and the virtualization platform: {{hypervisor}}
- The configuration of network and security equipment, including the perimeter firewall platform ({{firewallVendor}}) and the switching and wireless platform ({{networkWirelessVendor}}).
- Workstations, to the extent that business information is stored on them.
- Services run by providers, where {{clientName}} depends on them to operate.

## 3. Roles & Responsibilities

- **Executive leadership:** Approves recovery priorities and targets, declares a disaster, and provides resources for recovery.
- **Security Officer ({{securityOfficer}}):** Owns this policy and the contingency plan, makes sure tests happen, and reports results to leadership.
- **IT team or managed service provider:** Runs and monitors backups, protects backup copies, performs restores and tests, and keeps recovery procedures current.
- **Business process owners:** State how long their processes can be down and how much data they can afford to lose, and confirm that restored systems work.
- **All workforce members:** Store business information in approved locations that are backed up, and follow instructions during an outage.

## 4. Policy Statements

### 4.1 Criticality analysis

- {{clientName}} shall identify its business processes, rank them by importance, and record the applications and information each depends on.
- For each critical system, the business process owner and the Security Officer shall agree a recovery time objective, the longest acceptable outage, and a recovery point objective, the greatest acceptable loss of data measured in time.
- The analysis shall be reviewed at least once a year and when the business changes significantly.

### 4.2 Contingency plan

- {{clientName}} shall maintain a written contingency plan that covers:
- The events that would trigger it and who may declare a disaster.
- The roles, responsibilities and contact details of the people who carry it out.
- A data backup plan, as set out in section 4.3.
- A disaster recovery plan: the order in which systems are restored and the steps for each.
- An emergency mode operation plan: how critical business processes continue, and how the security of sensitive information is maintained, while systems are down.
- How people will communicate if normal systems are unavailable.
- How to return to normal operation.
- Copies of the plan shall be kept where they can be reached if the main systems and premises are not available.

### 4.3 Backups

- {{clientName}} shall maintain a documented data recovery process that covers the scope of backups, their priority, and the protection of backup data.
- Backups of in-scope systems shall run automatically, at least once a day or more often where the recovery point objective requires it.
- At least three copies of important information shall exist, on at least two different kinds of storage, with at least one copy off site.
- At least one backup copy shall be offline, immutable, or otherwise isolated so that it cannot be changed or deleted from the production network, including by an attacker who has gained administrative access.
- Cloud services shall be backed up by {{clientName}} or its provider where the service's own retention does not meet the recovery point objective or retention needs.
- Configurations of network equipment, firewalls and hypervisors shall be backed up after each change.
- Backup jobs shall be monitored every business day. A failed job shall be looked into and rerun within one business day.

### 4.4 Protecting backups

- Backups shall be protected to the same level as the information they hold.
- Backups that hold Confidential or Restricted information shall be encrypted in transit and at rest. Encryption keys shall be stored apart from the backups and shall be recoverable in a disaster.
- Access to backup systems and copies shall be limited to named administrators and shall require multi-factor authentication. Accounts used to manage backups shall be separate from general administrative accounts where the platform supports it.
- Offline backup media shall be stored in a secure location. The security of that location shall be reviewed at least once every 12 months.

### 4.5 Retention

- Backups shall be kept for the periods set in the retention schedule, and for at least 90 days. A longer period applies where a law, regulation or contract requires it.

### 4.6 Testing

- Restoring a sample of files or mailboxes shall be tested at least every three months.
- Full recovery of at least one critical system to a working state shall be tested at least once every 12 months, and the time taken compared with its recovery time objective.
- The contingency plan shall be tested at least once every 12 months through a walk-through exercise or a simulated outage.
- Results, problems found and corrective actions shall be recorded, and the plan revised where the test showed it fell short.

### 4.7 Alternate arrangements

- {{clientName}} shall identify how critical work will continue if its main premises or main systems cannot be used, such as remote working or an alternate site.
- A procedure shall exist for physical access to premises to support the restoration of lost data during an emergency.

### 4.8 Recovery

- During recovery, systems shall be restored from backups known to be good, and checked for integrity and for malicious code before they return to use.
- Security safeguards shall be restored together with the system. A system shall not return to production in a weaker state than before unless the Security Officer approves it and records the reason.

### 4.9 Records

- Backup logs shall be retained for at least 12 months. Test records and the contingency plan with its revisions shall be retained for at least six years, or longer where a law or contract requires it.

## 5. Enforcement & Exceptions

- The Security Officer shall check compliance through backup success reports and test records.
- Storing business information where it is not backed up, disabling a backup, or failing to act on a failed backup is a violation of this policy and may lead to disciplinary action, up to and including termination of employment or contract.
- An exception must be requested in writing, state the business reason and the compensating safeguards, be approved by the Security Officer, and carry an expiry date no more than 12 months away.
- Exceptions shall be recorded in the exception register and reviewed at each policy review.

## 6. Review Cycle

- This policy shall be reviewed at least every {{reviewCadence}}.
- It shall also be reviewed after each test, after an event that required recovery, when critical systems or providers change, or when a law, regulation or contract changes what is required.
- The Security Officer shall record each review, including reviews that result in no change.

## 7. Revision History & Approval

### Revision history

- Version 1.0, {{effectiveDate}}: Initial adoption. Prepared by {{securityOfficer}}.

### Approval

- Approved by (name and title):
- Signature:
- Date approved:
