# Configuration and Change Management Policy

- **Organization:** {{clientName}}
- **Microsoft 365 tenant:** {{m365TenantDomain}}
- **Policy owner:** {{securityOfficer}}
- **Effective date:** {{effectiveDate}}
- **Review cycle:** At least every {{reviewCadence}}

## 1. Purpose

This policy sets how {{clientName}} knows what technology it has, how that technology must be configured, and how changes to it are approved. Its aim is that every system starts from a secure, documented baseline and stays there.

## 2. Scope

This policy applies to all hardware, software, cloud services and network equipment that {{clientName}} owns, leases or administers, including:

- The Microsoft 365 tenant: {{m365TenantDomain}}
- Workstations, laptops and mobile devices, managed through: {{endpointManagement}}
- Servers, and the virtualization platform: {{hypervisor}}
- The perimeter firewall platform: {{firewallVendor}}
- The switching and wireless platform: {{networkWirelessVendor}}
- Line-of-business applications and the services that support them.

## 3. Roles & Responsibilities

- **Security Officer ({{securityOfficer}}):** Owns this policy, approves the baseline standard for each kind of system, approves deviations from a baseline, and reviews the security impact of significant changes.
- **IT team or managed service provider:** Keeps the inventories, builds systems to the baselines, checks for drift, and carries out changes through the change process.
- **Change approver:** A person named by the Security Officer who approves or rejects each normal change. The approver shall not be the person making the change.
- **System owners:** Request changes, confirm that a change has been tested, and accept the system back into use.
- **All workforce members:** Do not install software or alter the configuration of a system unless authorized.

## 4. Policy Statements

### 4.1 Asset inventory

- {{clientName}} shall keep an inventory of every hardware asset that can store or process its information. Each entry shall show the owner, location, type, operating system and whether the asset is approved.
- {{clientName}} shall keep an inventory of installed and licensed software and of the cloud services it uses. Each entry shall show the publisher, version, business purpose and whether the software is still supported by its vendor.
- Both inventories shall be reviewed and reconciled at least every six months.
- An asset or software title that is found and is not in the inventory shall be removed, isolated or approved and added, within ten business days.
- Software that its vendor no longer supports shall be replaced. Where that is not yet possible, it shall be recorded as an exception with compensating safeguards.

### 4.2 Baseline configurations

- Each kind of system shall have a documented baseline configuration that it is built to and checked against.
- {{clientName}} names the following as its required configuration standards:
- For operating systems, cloud services, browsers and common server software: the current CIS Benchmark for that product, at the Level 1 profile as a minimum.
- For systems that must meet United States Department of Defense requirements, or where a contract calls for it: the current DoD Security Technical Implementation Guide (STIG) for that product.
- For the Microsoft 365 tenant: the CIS Microsoft 365 Foundations Benchmark.
- For network equipment and hypervisors: the vendor's hardening guide together with the CIS Benchmark or STIG where one exists.
- Where a CIS Benchmark and a STIG both apply and differ, the stricter setting applies unless the Security Officer records a decision otherwise.
- Each deviation from a required setting shall be recorded with the reason and the compensating safeguards, and approved by the Security Officer.
- Baselines shall be reviewed at least once a year and when the standard they are based on is updated.

### 4.3 Least functionality

- Systems shall be set up to provide only the functions the business needs. Services, ports, protocols, features and accounts that are not needed shall be turned off or removed.
- Default accounts and passwords shall be changed or disabled before a system is put into use.
- Only approved software may be installed. Users shall not have rights to install software unless the Security Officer has approved it for their role.

### 4.4 Monitoring for drift

- Managed systems shall be checked against their baselines continuously where the management tools allow it, and at least once a month otherwise.
- A setting found out of line with its baseline shall be corrected, or approved as a deviation, within 30 days. Settings whose drift exposes the system to attack shall be corrected within seven days.

### 4.5 Change control

- Every change to a production system shall be recorded before it is made. The record shall state what will change, why, when, who will do it, how it was tested, the effect on security, and how it will be backed out if it fails.
- Changes are handled in three classes:
- Standard changes are routine, low risk and pre-approved as a type by the Security Officer, such as applying a tested monthly patch.
- Normal changes need approval from the change approver before work begins.
- Emergency changes may be made at once to restore service or stop an attack. They shall be recorded and reviewed by the change approver within two business days.
- Changes shall be tested before they reach production wherever a test is practical.
- Only authorized administrators shall be able to make changes to production systems, and their changes shall be logged.
- After a significant change, the system shall be checked to confirm that its security settings and its entries in the inventories and network diagrams are still correct.

### 4.6 Security impact

- The security effect of a change shall be considered before the change is approved.
- A change that adds a new system, opens the network to new traffic, alters authentication, or moves sensitive information shall be reviewed by the Security Officer.

### 4.7 Records

- Baselines, deviation approvals, inventories and change records shall be retained for at least three years, or longer where a law or contract requires it.

## 5. Enforcement & Exceptions

- The Security Officer shall check compliance through inventory reconciliation, baseline compliance reports and review of change records.
- Making an unapproved change, installing unapproved software, or connecting an unapproved device is a violation of this policy and may lead to disciplinary action, up to and including termination of employment or contract.
- An exception must be requested in writing, state the business reason and the compensating safeguards, be approved by the Security Officer, and carry an expiry date no more than 12 months away.
- Exceptions shall be recorded in the exception register and reviewed at each policy review.

## 6. Review Cycle

- This policy shall be reviewed at least every {{reviewCadence}}.
- It shall also be reviewed when a new platform is adopted, after an incident or outage caused by a change or a weak configuration, or when a law, regulation or contract changes what is required.
- The Security Officer shall record each review, including reviews that result in no change.

## 7. Revision History & Approval

### Revision history

- Version 1.0, {{effectiveDate}}: Initial adoption. Prepared by {{securityOfficer}}.

### Approval

- Approved by (name and title):
- Signature:
- Date approved:
