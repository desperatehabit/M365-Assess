# Security Assessment and Monitoring Policy

- **Organization:** {{clientName}}
- **Microsoft 365 tenant:** {{m365TenantDomain}}
- **Policy owner:** {{securityOfficer}}
- **Effective date:** {{effectiveDate}}
- **Review cycle:** At least every {{reviewCadence}}

## 1. Purpose

This policy sets how {{clientName}} checks that its security safeguards are in place and working, and how it tracks the fixing of what it finds. Its aim is that leadership has current, evidence-based knowledge of the state of security, not an assumption.

## 2. Scope

This policy applies to:

- All safeguards required by {{clientName}} security policies and by the laws, regulations, contracts and frameworks it has committed to.
- All systems in which those safeguards operate, including the Microsoft 365 tenant {{m365TenantDomain}}, devices, servers, networks and services run by providers.
- Assessments carried out by {{clientName}} staff, by its managed service provider, and by independent assessors.

## 3. Roles & Responsibilities

- **Executive leadership:** Receives assessment results, approves the plan of action, and provides resources to carry it out.
- **Security Officer ({{securityOfficer}}):** Owns this policy, plans and schedules assessments, maintains the system security plan and the plan of action and milestones, and reports results to leadership.
- **IT team or managed service provider:** Runs automated assessments and scans, gathers evidence, and carries out corrective actions.
- **Independent assessors:** Carry out assessments and tests that must be independent, under a written agreement that defines scope and rules.
- **System owners:** Give assessors the access and information they need and own the corrective actions for their systems.

## 4. Policy Statements

### 4.1 Assessment plan

- The Security Officer shall keep a written assessment plan that lists each kind of assessment, its scope, how often it is done and who does it.
- Assessments shall be designed so that they do not disrupt production systems. Tools and accounts used for testing shall be controlled and removed or disabled afterwards.

### 4.2 Control assessments

- The safeguards in each framework {{clientName}} has committed to shall be assessed at least once every 12 months to determine whether they are in place, working as intended and producing the desired result.
- Automated configuration assessments of the Microsoft 365 tenant shall be run at least once a month.
- Each assessment shall produce a written result that shows, for each safeguard, its status and the evidence relied on.

### 4.3 Periodic evaluation

- A technical and non-technical evaluation of how well {{clientName}} meets its security policies and legal duties shall be carried out at least once every 12 months, and again when the environment or operations change in a way that affects the security of sensitive information.

### 4.4 Vulnerability scanning

- Internal systems shall be scanned for vulnerabilities at least once a month, using an authenticated scan where the tool supports it.
- Systems that face the internet shall be scanned at least once a month. Where a regulation requires a scan by an approved outside vendor, that scan shall be done at the interval the regulation sets, and at least every three months.
- Scans shall be repeated after a significant change and to confirm that reported vulnerabilities have been fixed.
- Scan tools shall be kept up to date with the latest vulnerability information.

### 4.5 Penetration testing

- {{clientName}} shall maintain a penetration testing program suited to its size and risk. The program shall define scope, frequency, method, the qualifications required of testers, and how findings are handled.
- An external penetration test shall be carried out at least once every 12 months and after a significant change to internet-facing systems, by qualified testers who are independent of the people who run the systems.
- An internal penetration test shall be carried out at least once every 12 months where a regulation or contract requires it or the risk assessment calls for it.
- Before each test, the scope, timing, rules and emergency contacts shall be agreed in writing.
- Findings shall be rated, assigned an owner, and fixed within the times set in the Risk Assessment and Management Policy. Fixes for serious findings shall be confirmed by a retest.

### 4.6 Plan of action and milestones

- Each weakness found by an assessment, scan, test, audit or incident review shall be recorded in a plan of action and milestones, unless it is fixed at once.
- Each entry shall show the weakness, the safeguard it relates to, the owner, the planned actions, the due dates and the status.
- The plan shall be reviewed and updated at least once a month.
- An entry shall be closed only when evidence shows the safeguard is now in place.

### 4.7 System security plan

- Where a regulation or contract requires one, {{clientName}} shall maintain a system security plan that describes the system boundary, the environment it operates in, how each security requirement is met, and how the system connects to others.
- The system security plan shall be reviewed at least once every 12 months and updated when the system or its safeguards change.

### 4.8 Continuous monitoring

- Between assessments, safeguards shall be monitored on an ongoing basis through security tool alerts, configuration drift reports, log review and tracking of changes.
- A summary of security status, including open plan of action entries and overdue items, shall be reported to executive leadership at least every three months.

### 4.9 Compliance with policy

- Managers shall confirm at least once a year that the work in their area follows the security policies that apply to it.

### 4.10 Records

- Assessment plans, results, test reports, the plan of action and milestones, and system security plans shall be retained for at least six years, or longer where a law or contract requires it.
- Test reports hold details of weaknesses and shall be classified as Confidential or higher.

## 5. Enforcement & Exceptions

- The Security Officer shall check compliance by confirming that assessments happen on schedule and that plan of action entries are closed by their due dates.
- Obstructing an authorized assessment, giving false evidence, or testing systems without authorization is a violation of this policy and may lead to disciplinary action, up to and including termination of employment or contract.
- An exception must be requested in writing, state the business reason and the compensating safeguards, be approved by the Security Officer, and carry an expiry date no more than 12 months away.
- Exceptions shall be recorded in the exception register and reviewed at each policy review.

## 6. Review Cycle

- This policy shall be reviewed at least every {{reviewCadence}}.
- It shall also be reviewed when a framework {{clientName}} has committed to changes, after an assessment shows the program itself fell short, or when a law, regulation or contract changes what is required.
- The Security Officer shall record each review, including reviews that result in no change.

## 7. Revision History & Approval

### Revision history

- Version 1.0, {{effectiveDate}}: Initial adoption. Prepared by {{securityOfficer}}.

### Approval

- Approved by (name and title):
- Signature:
- Date approved:
