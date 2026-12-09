# System Maintenance Policy

- **Organization:** {{clientName}}
- **Microsoft 365 tenant:** {{m365TenantDomain}}
- **Policy owner:** {{securityOfficer}}
- **Effective date:** {{effectiveDate}}
- **Review cycle:** At least every {{reviewCadence}}

## 1. Purpose

This policy sets how {{clientName}} systems are maintained and repaired, and who may do that work. Maintenance needs deep access to systems. Its aim is that the work is done on time, by authorized people, with approved tools, and without exposing information.

## 2. Scope

This policy applies to planned and unplanned maintenance, repair and diagnostic work, on site or remote, on:

- Workstations, laptops and mobile devices, managed through: {{endpointManagement}}
- Servers, storage and the virtualization platform: {{hypervisor}}
- The perimeter firewall platform: {{firewallVendor}}
- The switching and wireless platform: {{networkWirelessVendor}}
- Printers, phone systems, physical security systems and other equipment that connects to the network.
- The administrative settings of the Microsoft 365 tenant {{m365TenantDomain}}.

It applies to workforce members and to vendors and service providers who carry out the work.

## 3. Roles & Responsibilities

- **Security Officer ({{securityOfficer}}):** Owns this policy, approves who may carry out maintenance and which remote maintenance tools may be used, and decides on exceptions.
- **IT team or managed service provider:** Plans and carries out maintenance, keeps the maintenance records, and supervises outside personnel.
- **System owners:** Agree maintenance windows and confirm the system works after the work.
- **Vendors and service providers:** Follow this policy while working on {{clientName}} systems.

## 4. Policy Statements

### 4.1 Routine maintenance

- Systems shall be maintained in line with the manufacturer's or vendor's guidance and the needs of the business.
- Planned maintenance shall be scheduled in agreed windows and announced in advance to the people it affects.
- Maintenance that changes a production system shall follow the change process in the Configuration and Change Management Policy.
- A record shall be kept of each maintenance activity on servers, network equipment and security systems. It shall show the date, the system, what was done, who did it and who approved it.

### 4.2 Supported versions

- The versions of operating systems, firmware and software in use shall be checked against vendor support status at least once a month.
- Network equipment, hypervisors and security appliances shall run a version the vendor still supports and still issues security fixes for.
- Equipment that has reached the end of vendor support shall be scheduled for replacement. Until it is replaced it shall be recorded as an exception with compensating safeguards.

### 4.3 Maintenance personnel

- Only people authorized by the Security Officer shall carry out maintenance. A list of authorized personnel and organizations shall be kept.
- Outside personnel who do not hold the access authorization needed for a system shall be escorted and supervised, for the whole time, by an authorized person who understands the work well enough to spot improper actions.
- Outside personnel shall be given only the access the task needs, for only as long as it takes.

### 4.4 Maintenance tools

- Only tools approved by the Security Officer shall be used for maintenance and diagnostics.
- Media that holds diagnostic or test programs shall be scanned for malicious code before it is used on a {{clientName}} system.
- Tools brought in by outside personnel shall be inspected before use, and shall not leave with {{clientName}} information on them.

### 4.5 Remote maintenance

- Remote maintenance shall use only approved tools and approved access paths.
- Remote maintenance sessions shall be encrypted and shall require multi-factor authentication.
- A remote maintenance session by a vendor shall be opened only for a specific, approved task, shall be watched or recorded where the tool allows it, and shall be closed when the task ends.
- Remote maintenance sessions shall be logged, and the logs reviewed as the Audit Logging and Monitoring Policy requires.

### 4.6 Equipment sent off site

- Before equipment leaves {{clientName}} control for repair or return, the information on it shall be removed in line with the Media Protection and Disposal Policy. Where that is not possible, the storage media shall be removed and kept.
- The removal and return of equipment shall be approved and recorded.
- Equipment that comes back from repair shall be checked before it is reconnected to the network.

### 4.7 After maintenance

- After maintenance, the security settings of the system shall be checked to confirm they are still in place and working.
- Temporary accounts, access and firewall rules created for the work shall be removed.

### 4.8 Physical security components

- Repairs and changes to physical security components of the premises, such as doors, locks, walls, alarm systems and cameras, shall be recorded with the date, the work done and who did it.

### 4.9 Records

- Maintenance records shall be retained for at least three years, or longer where a law or contract requires it.

## 5. Enforcement & Exceptions

- The Security Officer shall check compliance through review of maintenance records and remote access logs.
- Carrying out unauthorized maintenance, using unapproved tools, or leaving outside personnel unsupervised is a violation of this policy and may lead to disciplinary action, up to and including termination of employment or contract.
- An exception must be requested in writing, state the business reason and the compensating safeguards, be approved by the Security Officer, and carry an expiry date no more than 12 months away.
- Exceptions shall be recorded in the exception register and reviewed at each policy review.

## 6. Review Cycle

- This policy shall be reviewed at least every {{reviewCadence}}.
- It shall also be reviewed when a maintenance provider or remote maintenance tool changes, after an incident linked to maintenance, or when a law, regulation or contract changes what is required.
- The Security Officer shall record each review, including reviews that result in no change.

## 7. Revision History & Approval

### Revision history

- Version 1.0, {{effectiveDate}}: Initial adoption. Prepared by {{securityOfficer}}.

### Approval

- Approved by (name and title):
- Signature:
- Date approved:
