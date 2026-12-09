# Access Control Policy

- **Organization:** {{clientName}}
- **Microsoft 365 tenant:** {{m365TenantDomain}}
- **Policy owner:** {{securityOfficer}}
- **Effective date:** {{effectiveDate}}
- **Review cycle:** At least every {{reviewCadence}}

## 1. Purpose

This policy sets the rules for who may use {{clientName}} systems and information, how that access is approved, and how it is changed and removed. Its aim is that each person and system has the access needed for the job and no more.

## 2. Scope

This policy applies to:

- Every account that can sign in to a {{clientName}} system: workforce, administrator, service, shared, guest and vendor accounts.
- Every system that holds or processes {{clientName}} information, including the Microsoft 365 tenant {{m365TenantDomain}}, line-of-business applications, servers, network equipment and managed devices.
- Access from inside the office and remote access from any other location.

## 3. Roles & Responsibilities

- **Security Officer ({{securityOfficer}}):** Owns this policy, approves the role definitions, oversees access reviews and decides on exceptions.
- **Information owners:** Decide which roles may use the information they are responsible for and take part in access reviews.
- **Managers:** Request access for their staff, confirm it is still needed at each review, and report role changes and departures on or before the day they happen.
- **IT team or managed service provider:** Creates, changes and removes access only on an approved request, keeps the record of each request, and runs the technical controls that enforce this policy.
- **All workforce members:** Use only their own accounts, use access only for assigned work, and report access they no longer need.

## 4. Policy Statements

### 4.1 Principles

- Access shall be denied unless it has been granted. Nobody has access by default.
- Access shall follow least privilege: the minimum needed to do the assigned work.
- Access shall be granted through roles or groups that match job functions wherever the system allows it. Direct assignment to an individual is the exception and must be recorded.
- Duties that could be misused together shall be split between different people. At a minimum, the person who requests access shall not be the person who approves it, and administrators shall not approve their own privileged access.

### 4.2 Granting access

- Every request for access shall be made in writing through the approved request channel, name the person, the system and the role, and be approved by the person's manager.
- Access to information classified as Confidential or Restricted also needs approval from the information owner.
- Privileged access needs approval from the Security Officer.
- The request and its approval shall be kept for at least one year after the access is removed.

### 4.3 Changing and removing access

- When a person changes role, access from the old role shall be removed within five business days unless the new role needs it.
- When a person leaves, all access shall be disabled by the end of the last working day. For an involuntary departure, access shall be disabled before or at the time the person is told.
- Accounts that have not been used for 90 days shall be disabled, unless the Security Officer has recorded a reason to keep them.
- Vendor and guest access shall have an end date and shall be removed when the engagement ends.

### 4.4 Privileged access

- Administrative rights shall be held only by people whose job requires them, and shall be used only for administrative work.
- Administrators shall have a separate account for administrative work. That account shall not be used for email, web browsing or other day-to-day tasks.
- Standing privileged access shall be kept to a minimum. Where the platform supports it, privileged roles shall be activated only when needed and for a limited time.
- At least two emergency access accounts shall exist for the Microsoft 365 tenant. Their credentials shall be stored securely offline, their use shall raise an alert, and each use shall be reviewed by the Security Officer.

### 4.5 Remote access

- Remote access to internal systems shall be allowed only through methods approved by the Security Officer.
- Remote access sessions shall be encrypted, shall require multi-factor authentication, and shall pass through managed access points. The perimeter platform of record is: {{firewallVendor}}.
- Remote administration of servers and network equipment shall be limited to named administrators and shall be logged.
- Devices used for remote access shall be managed or shall meet the device requirements the Security Officer sets. The endpoint management approach of record is: {{endpointManagement}}.

### 4.6 Shared, service and third-party accounts

- Shared accounts are not allowed unless a system cannot work without one. Each shared account shall have a named owner, a recorded reason, and a way to tell who used it.
- Service accounts shall have a named owner, shall not be used by people to sign in, and shall have only the permissions the service needs.
- Third parties shall be given their own accounts. They shall not use workforce members' accounts.

### 4.7 Emergency access

- A documented procedure shall exist for obtaining necessary access to information during an emergency, such as a system outage or the absence of the usual approver.
- Emergency access shall be recorded and reviewed by the Security Officer within five business days.

### 4.8 Access reviews

- Privileged access shall be reviewed at least every three months.
- All other access to systems holding Confidential or Restricted information shall be reviewed at least every six months.
- Each review shall be carried out by the manager or information owner, shall result in a recorded decision to keep or remove each access, and removals shall be completed within ten business days.

## 5. Enforcement & Exceptions

- The Security Officer shall check compliance through access reviews, account reports and audit logs.
- Using another person's account, sharing credentials, or using access for a purpose outside assigned work is a violation of this policy and may lead to disciplinary action, up to and including termination of employment or contract.
- An exception must be requested in writing, state the business reason and the compensating safeguards, be approved by the Security Officer, and carry an expiry date no more than 12 months away.
- Exceptions shall be recorded in the exception register and reviewed at each policy review.

## 6. Review Cycle

- This policy shall be reviewed at least every {{reviewCadence}}.
- It shall also be reviewed after a significant change to the systems in scope, after an incident involving misuse of access, or when a law, regulation or contract changes what is required.
- The Security Officer shall record each review, including reviews that result in no change.

## 7. Revision History & Approval

### Revision history

- Version 1.0, {{effectiveDate}}: Initial adoption. Prepared by {{securityOfficer}}.

### Approval

- Approved by (name and title):
- Signature:
- Date approved:
