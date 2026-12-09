# Audit Logging and Monitoring Policy

- **Organization:** {{clientName}}
- **Microsoft 365 tenant:** {{m365TenantDomain}}
- **Policy owner:** {{securityOfficer}}
- **Effective date:** {{effectiveDate}}
- **Review cycle:** At least every {{reviewCadence}}

## 1. Purpose

This policy sets what {{clientName}} systems must record, how long the records are kept, who may see them, and how they are reviewed. Its aim is that unusual or unauthorized activity is noticed, and that after an event the organization can work out what happened and who did it.

## 2. Scope

This policy applies to every system that stores, processes or transmits {{clientName}} information or that protects those systems. The log sources in scope include:

- The Microsoft 365 tenant {{m365TenantDomain}}: sign-in, directory, mailbox, file and administrative activity.
- Servers, workstations and mobile devices.
- The perimeter firewall platform: {{firewallVendor}}
- The switching and wireless platform: {{networkWirelessVendor}}
- The virtualization platform: {{hypervisor}}
- Security tools, backup systems, remote access services and line-of-business applications.

## 3. Roles & Responsibilities

- **Security Officer ({{securityOfficer}}):** Owns this policy, approves the list of events to be logged, makes sure reviews happen, and decides on exceptions.
- **IT team or managed service provider:** Turns logging on, sends logs to central storage, protects them, reviews them, and raises anything suspicious under the Incident Response Plan.
- **System owners:** Make sure new systems meet this policy before they go into use.
- **All workforce members:** Do not interfere with logging and report signs that a system is being misused.

## 4. Policy Statements

### 4.1 Logging process

- {{clientName}} shall maintain a documented audit log process that states which systems log, which events they log, where the logs go, how long they are kept and who reviews them.
- The list of logged events shall be reviewed at least once a year and after a significant incident, and updated where it proved inadequate.

### 4.2 Events to be logged

- Systems shall record, at a minimum:
- Successful and failed sign-ins and sign-outs.
- Creation, change, disabling and deletion of accounts, groups and roles.
- Use of administrative privileges and changes to security settings.
- Access to information classified as Confidential or Restricted, where the system can record it.
- Changes to system configuration, installed software and scheduled tasks.
- Starting, stopping and clearing of logs, and failures of the logging service.
- Security tool alerts, firewall decisions and remote access sessions.

### 4.3 Content of log records

- Each record shall show what happened, when it happened, where it came from, which account or process did it, and whether it succeeded.
- Records shall let an action be traced to one person or service.
- Logs shall not hold passwords, full payment card numbers or other secrets.

### 4.4 Time

- All systems shall take their time from an approved, common time source so that records from different systems can be lined up.

### 4.5 Central collection and retention

- Logs from the systems in scope shall be sent to central storage that the administrators of the source systems cannot alter.
- Logs shall be retained for at least 12 months, with at least the most recent three months available for immediate search. A longer period applies where a law, regulation or contract requires it.
- Records of security reviews and investigations shall be retained for at least six years.
- Storage shall be sized and monitored so that logging does not stop for lack of space.

### 4.6 Protecting logs

- Only people who need logs for their job shall be able to read them.
- The ability to change log settings or delete logs shall be limited to a small, named group of administrators, and their use of it shall itself be logged.
- Logs shall be protected from change and shall be included in backups.

### 4.7 Review and alerting

- Alerts shall be set up for events that need prompt attention, including use of emergency access accounts, repeated failed sign-ins, sign-ins from unexpected places, changes to administrative roles, disabling of security controls and failure of logging.
- Alerts shall be triaged every business day.
- Logs from systems that hold Confidential or Restricted information, and from security tools, shall be reviewed at least once a week. Automated analysis counts as review if a person looks at what it flags.
- Information from different log sources shall be brought together when an event is investigated.
- A summary of findings from log review shall be given to the Security Officer at least once a month.

### 4.8 Logging failures

- A failure of logging on a system in scope shall raise an alert to IT.
- The failure shall be looked into within one business day and fixed as a priority. If it cannot be fixed promptly, the Security Officer shall be told and shall decide on interim measures.

### 4.9 Service providers

- Where a service provider runs a system for {{clientName}}, the contract or the service settings shall give {{clientName}} access to the security logs it needs for the period this policy requires.

## 5. Enforcement & Exceptions

- The Security Officer shall check compliance through configuration reviews and by sampling log review records.
- Turning off logging, changing or deleting logs without approval, or ignoring an alert assigned to you is a violation of this policy and may lead to disciplinary action, up to and including termination of employment or contract.
- An exception must be requested in writing, state the business reason and the compensating safeguards, be approved by the Security Officer, and carry an expiry date no more than 12 months away.
- Exceptions shall be recorded in the exception register and reviewed at each policy review.

## 6. Review Cycle

- This policy shall be reviewed at least every {{reviewCadence}}.
- It shall also be reviewed when a new kind of system is brought into scope, after an incident where logs were missing or inadequate, or when a law, regulation or contract changes what is required.
- The Security Officer shall record each review, including reviews that result in no change.

## 7. Revision History & Approval

### Revision history

- Version 1.0, {{effectiveDate}}: Initial adoption. Prepared by {{securityOfficer}}.

### Approval

- Approved by (name and title):
- Signature:
- Date approved:
