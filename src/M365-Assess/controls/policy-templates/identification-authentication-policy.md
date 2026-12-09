# Identification and Authentication Policy

- **Organization:** {{clientName}}
- **Microsoft 365 tenant:** {{m365TenantDomain}}
- **Policy owner:** {{securityOfficer}}
- **Effective date:** {{effectiveDate}}
- **Review cycle:** At least every {{reviewCadence}}

## 1. Purpose

This policy sets how people, devices and services prove who they are before they are allowed to use {{clientName}} systems. Its aim is that every action on a system can be traced to one identity and that a stolen password alone is not enough to get in.

## 2. Scope

This policy applies to:

- Every account on a {{clientName}} system, including workforce, administrator, service, guest and vendor accounts.
- Every sign-in method: passwords, authenticator apps, security keys, certificates, biometrics, tokens and API keys.
- The Microsoft 365 tenant {{m365TenantDomain}} and every application, server, network device and managed endpoint that authenticates users or services.

## 3. Roles & Responsibilities

- **Security Officer ({{securityOfficer}}):** Owns this policy, approves the authentication methods that may be used, and decides on exceptions.
- **IT team or managed service provider:** Configures systems to enforce this policy, issues and revokes identifiers and authenticators, and keeps the account inventory.
- **Managers:** Confirm the identity of new staff before accounts are issued and report departures on or before the day they happen.
- **All workforce members:** Keep their authenticators secret and under their own control, never share them, and report a lost device or suspected compromise at once.

## 4. Policy Statements

### 4.1 Unique identification

- Every person shall have an account that is theirs alone. Accounts shall not be shared between people.
- Every device and service that connects to {{clientName}} systems shall have its own identity where the technology supports it.
- An account inventory shall be kept that lists each account, its owner, its type and whether it is privileged. The inventory shall be checked at least every three months.
- An identifier that belonged to one person shall not be reissued to another person for at least one year.

### 4.2 Issuing accounts and authenticators

- A person's identity shall be confirmed by their manager or by the hiring process before an account is issued.
- First-time and reset passwords shall be unique, shall be delivered in a way that only the account owner receives them, and shall be changed at first use.
- Before a password is reset or an authentication method is changed, the requester's identity shall be verified by a method that does not rely on the account being reset.

### 4.3 Multi-factor authentication

- Multi-factor authentication shall be required for all sign-ins to the Microsoft 365 tenant and to any system reachable from the internet.
- Multi-factor authentication shall be required for all administrative access, from any location.
- Multi-factor authentication shall be required for all remote access to internal systems.
- Administrators shall use phishing-resistant methods, such as security keys or platform passkeys, wherever the system supports them.
- Text message and voice call codes shall be used only where no stronger method is available, and the Security Officer shall record where they remain in use.

### 4.4 Passwords

- Where a password is used, it shall be at least 14 characters long. A shorter minimum of 12 characters is allowed only where the system cannot accept 14.
- Passwords shall be checked against a list of common and known-compromised passwords where the system supports it.
- Passwords shall be changed at once when compromise is suspected. Routine forced expiry is not required for accounts protected by multi-factor authentication. Where a regulation or contract requires expiry, that requirement applies.
- A new password shall not be the same as any of the last four passwords used on that account, or a larger number where a regulation or contract requires it.
- Each account shall have its own password. A password used for a {{clientName}} account shall not be used anywhere else.
- Passwords shall be stored only in salted, hashed form by systems, and only in the approved password manager by people. They shall not be written down or kept in documents, messages or code.
- Systems shall hide the password while it is typed.

### 4.5 Sign-in protection

- Accounts shall lock, or sign-in attempts shall be slowed, after no more than ten failed attempts in a row.
- Sign-ins that use legacy protocols unable to support multi-factor authentication shall be blocked.
- Systems shall use authentication methods that resist replay of captured credentials for network access to privileged and non-privileged accounts.

### 4.6 Inactive and departed accounts

- Accounts that have not been used for 90 days shall be disabled.
- Accounts of departed workforce members shall be disabled by the end of the last working day and deleted in line with the retention schedule.
- Authenticators issued to a person, such as security keys and tokens, shall be recovered or revoked when the person leaves.

### 4.7 Service accounts and secrets

- Service accounts shall use managed identities or certificates where the platform supports them, in place of passwords.
- Secrets such as API keys and client secrets shall be stored in an approved secrets store, shall have a named owner, and shall be rotated at least once a year and at once when compromise is suspected.
- Default and vendor-supplied credentials shall be changed or disabled before a system is put into use.

## 5. Enforcement & Exceptions

- The Security Officer shall check compliance through account reports, sign-in logs and configuration reviews.
- Sharing an authenticator, bypassing multi-factor authentication, or failing to report a suspected compromise is a violation of this policy and may lead to disciplinary action, up to and including termination of employment or contract.
- An exception must be requested in writing, state the business reason and the compensating safeguards, be approved by the Security Officer, and carry an expiry date no more than 12 months away.
- Exceptions shall be recorded in the exception register and reviewed at each policy review.

## 6. Review Cycle

- This policy shall be reviewed at least every {{reviewCadence}}.
- It shall also be reviewed when authentication technology in use changes, after an incident involving stolen or misused credentials, or when a law, regulation or contract changes what is required.
- The Security Officer shall record each review, including reviews that result in no change.

## 7. Revision History & Approval

### Revision history

- Version 1.0, {{effectiveDate}}: Initial adoption. Prepared by {{securityOfficer}}.

### Approval

- Approved by (name and title):
- Signature:
- Date approved:
