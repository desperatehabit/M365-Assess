# Incident Response Plan

- **Organization:** {{clientName}}
- **Microsoft 365 tenant:** {{m365TenantDomain}}
- **Plan owner:** {{securityOfficer}}
- **Effective date:** {{effectiveDate}}
- **Review cycle:** At least every {{reviewCadence}}

## 1. Purpose

This plan sets out how {{clientName}} prepares for, detects, contains and recovers from security incidents, and who it must tell. Its aim is to limit harm, restore normal work quickly, meet notification duties on time, and learn from each incident.

A security event is anything observed that might affect the security of information or systems. A security incident is an event, or a series of events, that has harmed or is likely to harm the confidentiality, integrity or availability of {{clientName}} information or systems.

## 2. Scope

This plan applies to:

- All suspected and confirmed security incidents that involve {{clientName}} information or systems, wherever they are, including the Microsoft 365 tenant {{m365TenantDomain}}, managed devices, servers, networks and systems run by service providers.
- All workforce members, and third parties who work on {{clientName}} systems or hold its information.

## 3. Roles & Responsibilities

- **Executive leadership:** Approves this plan, makes decisions that carry significant business, legal or financial weight during an incident, and approves external statements.
- **Incident Response Lead ({{securityOfficer}}):** Manages incident handling from start to finish. Declares an incident, sets its severity, directs the response, keeps the incident record, and reports to leadership. A named deputy acts when the lead is unavailable.
- **IT team or managed service provider:** Investigates, contains, removes the cause, restores systems, and preserves evidence as directed by the lead.
- **Legal and privacy advisers:** Advise on notification duties, contracts, evidence and contact with regulators and law enforcement.
- **Communications contact:** Prepares messages to staff, clients and the public as approved by leadership.
- **All workforce members:** Report anything suspicious at once and follow instructions from the response team.

## 4. Policy Statements

### 4.1 Preparation

- {{clientName}} shall name one person to manage incident handling and at least one deputy. Where a service provider carries out the technical response, a named person inside {{clientName}} shall still oversee it.
- A contact list shall be kept for everyone who may need to be told about an incident: the response team, leadership, legal counsel, the cyber insurance carrier, key service providers, law enforcement and the regulators that apply. The list shall be checked at least once a year and kept where it can be reached if normal systems are down.
- The response team shall have the access, tools and authority it needs before an incident happens, including a way to communicate that does not depend on the systems most likely to be affected.
- Members of the response team shall be trained in their duties under this plan.

### 4.2 Reporting

- Every workforce member shall report a suspected incident as soon as they notice it, and no later than the end of the same working day, through the reporting channel published to staff.
- Reports shall say what was seen, when, on which system or account, and what, if anything, has been done since.
- Nobody shall be disciplined for reporting in good faith, including when the report is about their own mistake.
- Service providers shall be required by contract to report incidents that affect {{clientName}} promptly.

### 4.3 Triage and severity

- Each report shall be assessed within one business day, and within one hour where it suggests active harm.
- The lead shall give each incident one of these severities and review it as facts emerge:
- Critical: widespread outage, active attacker in the environment, ransomware, or confirmed exposure of regulated or highly sensitive information.
- High: a compromised privileged account, likely exposure of sensitive information, or malware on several systems.
- Medium: a single compromised standard account or device with no sign of spread or data exposure.
- Low: a blocked attempt or a policy breach with no harm.
- Critical and High incidents shall be reported to executive leadership at once.

### 4.4 Containment

- The first priority is to stop the harm from growing. Actions may include disabling accounts, revoking sessions, isolating devices, blocking addresses and taking a system offline.
- Before a system is wiped or rebuilt, the response team shall decide what evidence to keep and shall keep it.

### 4.5 Investigation and evidence

- The response team shall establish what happened, how, when, which systems, accounts and information were affected, and whether the cause is still present.
- Logs, images and other evidence shall be collected and stored so that they cannot be altered, with a record of who handled them and when.
- An incident record shall be kept from the first report. It shall hold the timeline, the decisions made and by whom, the actions taken, and the evidence gathered.

### 4.6 Eradication and recovery

- The cause shall be removed before systems are returned to use. This includes closing the weakness that was used, removing malicious code and access, and changing credentials that may have been exposed.
- Systems shall be restored from known-good sources and checked before they go back into service.
- Restored systems shall be watched closely for signs that the problem has returned.

### 4.7 Notification

- The lead, with legal advice, shall decide for each incident whether anyone outside {{clientName}} must be told, and by when. Duties to consider include laws on breach of personal or health information, payment card rules, government contract clauses, client contracts and the cyber insurance policy.
- Where a deadline applies, the clock starts when the incident is discovered. The lead shall record the deadline and track it.
- Notices shall be accurate, shall be approved by executive leadership, and shall be kept with the incident record.
- Law enforcement shall be contacted where a crime is suspected and leadership agrees.

### 4.8 Lessons learned

- A review shall be held within 30 days of closing any Critical or High incident. It shall record what happened, what worked, what did not, and the actions to prevent a repeat.
- Each action shall have an owner and a due date and shall be tracked to completion.
- This plan, related policies and training shall be updated where the review shows they fell short.

### 4.9 Testing

- This plan shall be tested at least once a year with an exercise that walks the response team through a realistic scenario.
- The result of the exercise, and the improvements it leads to, shall be recorded.

### 4.10 Records

- Incident records shall be retained for at least six years, or longer where a law or contract requires it.

## 5. Enforcement & Exceptions

- The Security Officer shall check compliance through review of incident records and exercise results.
- Failing to report a suspected incident, hiding one, or destroying evidence is a violation of this plan and may lead to disciplinary action, up to and including termination of employment or contract.
- A departure from this plan during an incident may be made by the Incident Response Lead where the situation calls for it. The reason shall be written in the incident record.
- Any standing exception must be requested in writing, be approved by the Security Officer, and carry an expiry date no more than 12 months away.

## 6. Review Cycle

- This plan shall be reviewed at least every {{reviewCadence}}.
- It shall also be reviewed after each exercise, after each Critical or High incident, and when key people, service providers, systems or notification duties change.
- The Security Officer shall record each review, including reviews that result in no change.

## 7. Revision History & Approval

### Revision history

- Version 1.0, {{effectiveDate}}: Initial adoption. Prepared by {{securityOfficer}}.

### Approval

- Approved by (name and title):
- Signature:
- Date approved:
