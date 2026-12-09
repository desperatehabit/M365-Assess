# System and Communications Protection Policy

- **Organization:** {{clientName}}
- **Microsoft 365 tenant:** {{m365TenantDomain}}
- **Policy owner:** {{securityOfficer}}
- **Effective date:** {{effectiveDate}}
- **Review cycle:** At least every {{reviewCadence}}

## 1. Purpose

This policy sets how {{clientName}} protects its networks and the information that moves across them. Its aim is that traffic is allowed only where the business needs it, that sensitive information is encrypted when it travels or rests, and that the design of the network limits how far an attacker can go.

## 2. Scope

This policy applies to:

- All wired and wireless networks that {{clientName}} owns or operates, and the connections between them and the internet, cloud services and third parties.
- The perimeter firewall platform: {{firewallVendor}}
- The switching and wireless platform: {{networkWirelessVendor}}
- Remote access services, email and collaboration services in the Microsoft 365 tenant {{m365TenantDomain}}, and any system that sends or stores sensitive information.
- The use of encryption, and the keys and certificates it depends on.

## 3. Roles & Responsibilities

- **Security Officer ({{securityOfficer}}):** Owns this policy, approves the network architecture and the firewall rule standard, approves the encryption methods that may be used, and decides on exceptions.
- **IT team or managed service provider:** Designs, configures and monitors networks and encryption in line with this policy, keeps the diagrams current, and reviews firewall rules.
- **System owners:** State what network access their systems need and why.
- **All workforce members:** Connect only approved devices to {{clientName}} networks and use approved methods to send sensitive information.

## 4. Policy Statements

### 4.1 Network architecture

- {{clientName}} shall maintain a documented network architecture that applies secure design principles: separation of networks by purpose and sensitivity, least privilege between them, and more than one layer of defence.
- A current network diagram shall be kept that shows all connections to the internet, cloud services, remote sites and third parties, the security zones, and where sensitive information is stored and flows.
- The diagram shall be reviewed at least once a year and updated when the network changes.

### 4.2 Boundary protection

- Every connection between a {{clientName}} network and an outside network shall pass through a firewall or equivalent control that {{clientName}} manages.
- Firewalls shall deny all traffic by default and allow only traffic that has a recorded business need and an owner.
- Inbound connections from the internet shall be allowed only to systems that must be public, and those systems shall sit on a network that is separated from internal systems.
- Outbound traffic shall be limited to what the business needs, and known malicious destinations shall be blocked.
- Firewall rules shall be reviewed at least every six months. Rules that are no longer needed shall be removed.
- Changes to firewall and network configuration shall follow the Configuration and Change Management Policy.

### 4.3 Segmentation

- Networks shall be divided so that, at a minimum, these are separate from one another: workstations, servers, management interfaces of network and virtualization equipment, guest wireless, and devices that cannot be managed, such as printers, phones and building systems.
- Systems that hold regulated information shall be on networks reachable only by the users and systems that need them.
- Administrative interfaces shall be reachable only from the management network or through an approved, authenticated path.

### 4.4 Wireless networks

- Each wireless network shall be authorized by the Security Officer before it is put into use. Unauthorized wireless access points are not allowed, and the network shall be checked for them at least every three months.
- Corporate wireless networks shall use WPA3, or WPA2 where a device cannot support WPA3, with authentication of each user or device through the enterprise mode where the platform supports it.
- Guest wireless shall be separated from all internal networks and shall give access to the internet only.
- Default names, passwords and administrative settings on wireless equipment shall be changed before use.

### 4.5 Remote access

- Remote access to internal networks shall use an approved, encrypted service that requires multi-factor authentication.
- A device connected to the internal network by remote access shall not at the same time connect to other networks in a way that bypasses {{clientName}} security controls, unless the Security Officer has approved the configuration.
- Idle remote access and administrative sessions shall end after a period set by the Security Officer, and no longer than 30 minutes for administrative sessions.

### 4.6 Encryption in transit

- Sensitive information shall be encrypted whenever it travels over a network that {{clientName}} does not control, including the internet and wireless networks.
- Only current, secure versions of encryption protocols shall be used. Protocols and cipher suites with known weaknesses shall be turned off.
- Administrative access to systems and network equipment shall use encrypted protocols only.
- Email that carries Restricted information shall be sent with message-level encryption, or by an approved secure file transfer method.

### 4.7 Encryption at rest

- Sensitive information shall be encrypted where it is stored: on laptops and mobile devices, on removable media, in backups, and in servers and cloud services that hold it.

### 4.8 Cryptographic standards and keys

- Encryption shall use published, widely reviewed algorithms at key lengths currently considered strong.
- Where a regulation or contract requires validated cryptography, such as FIPS-validated modules for Controlled Unclassified Information, only validated modules shall be used to protect that information.
- Keys and certificates shall be generated, stored, distributed, rotated and retired under a documented procedure. Private keys shall be stored so that only authorized people and services can use them.
- An inventory of certificates and their expiry dates shall be kept, and certificates shall be renewed before they expire.

### 4.9 Information transfer

- {{clientName}} information shall be exchanged with third parties only by approved methods, under an agreement that covers its protection where the information is Confidential or Restricted.

### 4.10 Collaboration devices and voice

- Cameras, microphones and screen sharing in meeting rooms shall not be capable of being turned on remotely without a visible sign to the people present.
- Internet telephony services shall be configured securely and their administrative access controlled like any other system.

## 5. Enforcement & Exceptions

- The Security Officer shall check compliance through firewall rule reviews, configuration reports, scans for unauthorized devices and review of diagrams.
- Connecting an unauthorized network device, bypassing the firewall or remote access controls, or sending sensitive information by an unapproved method is a violation of this policy and may lead to disciplinary action, up to and including termination of employment or contract.
- An exception must be requested in writing, state the business reason and the compensating safeguards, be approved by the Security Officer, and carry an expiry date no more than 12 months away.
- Exceptions shall be recorded in the exception register and reviewed at each policy review.

## 6. Review Cycle

- This policy shall be reviewed at least every {{reviewCadence}}.
- It shall also be reviewed when the network architecture changes, when an encryption method in use is found to be weak, after a network security incident, or when a law, regulation or contract changes what is required.
- The Security Officer shall record each review, including reviews that result in no change.

## 7. Revision History & Approval

### Revision history

- Version 1.0, {{effectiveDate}}: Initial adoption. Prepared by {{securityOfficer}}.

### Approval

- Approved by (name and title):
- Signature:
- Date approved:
