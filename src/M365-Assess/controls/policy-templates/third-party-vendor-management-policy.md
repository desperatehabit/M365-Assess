# Third-Party and Vendor Management Policy

- **Organization:** {{clientName}}
- **Microsoft 365 tenant:** {{m365TenantDomain}}
- **Policy owner:** {{securityOfficer}}
- **Effective date:** {{effectiveDate}}
- **Review cycle:** At least every {{reviewCadence}}

## 1. Purpose

This policy sets how {{clientName}} chooses, contracts with, monitors and parts from the outside organizations it relies on. A weakness at a provider can expose {{clientName}} information as surely as a weakness of its own. Its aim is that providers protect that information to a standard {{clientName}} has checked and agreed in writing.

## 2. Scope

This policy applies to every outside organization that:

- Stores, processes, transmits or can reach {{clientName}} information that is not public; or
- Provides or administers a system that {{clientName}} depends on, including its managed service provider, cloud and software-as-a-service providers, and anyone with administrative access to the Microsoft 365 tenant {{m365TenantDomain}}; or
- Has unescorted physical access to {{clientName}} premises.

These organizations are called service providers in this policy. Subcontractors of a service provider are in scope through the service provider's contract.

## 3. Roles & Responsibilities

- **Executive leadership:** Approves the use of Critical service providers and accepts any risk that remains.
- **Security Officer ({{securityOfficer}}):** Owns this policy, keeps the service provider inventory, carries out or reviews security assessments, and decides on exceptions.
- **Relationship owners:** A named person inside {{clientName}} for each service provider, who starts the assessment, manages the contract and performance, and reports changes and concerns.
- **Legal or contract adviser:** Makes sure the required security and privacy terms are in each contract.
- **IT team or managed service provider:** Sets up and removes service provider access and monitors its use.

## 4. Policy Statements

### 4.1 Inventory

- {{clientName}} shall keep an inventory of all service providers. Each entry shall show the service provided, the relationship owner, the information the provider can reach, its classification, the contract dates, and the date of the last security review.
- The inventory shall be reviewed and updated at least once a year and when a provider is added, changed or removed.

### 4.2 Classification

- Each service provider shall be classified by the sensitivity and volume of information it handles, its level of access, and how much the business depends on it:
- Critical: handles Restricted or regulated information, has administrative access to {{clientName}} systems, or its failure would stop essential work.
- Important: handles Confidential information or supports a significant business process.
- Standard: handles only Internal or Public information and is easily replaced.
- The classification decides the depth of assessment and the frequency of review.

### 4.3 Assessment before engagement

- Before a service provider is engaged or given access, its security shall be assessed to a depth that matches its classification.
- For Critical and Important providers the assessment shall look at independent evidence where it exists, such as a current SOC 2 report, an ISO 27001 certificate, a payment card attestation of compliance, or a government authorization, together with the provider's answers to a security questionnaire.
- The assessment shall confirm where {{clientName}} information will be stored, who the provider's own subcontractors are, and how the provider handles incidents.
- Risks found shall be recorded in the risk register and resolved, reduced by contract or safeguards, or accepted, before the engagement begins.

### 4.4 Contracts

- A written agreement shall be in place before a service provider receives non-public information or access. It shall include, as far as they apply:
- A duty to keep the information confidential and to use it only to provide the service.
- The security safeguards the provider must maintain, including encryption, access control and multi-factor authentication for access to {{clientName}} information.
- A duty to report a security incident that affects {{clientName}} promptly, and within a stated time.
- A duty to place the same obligations on its subcontractors.
- A right for {{clientName}} to receive evidence of the provider's security, or to audit it.
- Return or secure destruction of {{clientName}} information when the agreement ends.
- Where the provider will create, receive, keep or send protected health information for {{clientName}}, a business associate agreement that meets the HIPAA rules shall be signed before any such information is shared.
- Where the provider handles payment card data or could affect its security, the agreement shall state which payment card security requirements the provider is responsible for, and the provider shall acknowledge that responsibility in writing.
- Where a government contract requires its security terms to flow down, they shall be included.

### 4.5 Access

- Service providers shall be given only the access the service needs, through their own named accounts, with multi-factor authentication, for the term of the engagement.
- Service provider access shall be logged and shall be included in access reviews under the Access Control Policy.

### 4.6 Ongoing monitoring

- Critical service providers shall be reviewed at least once every 12 months. Important service providers shall be reviewed at least once every 24 months. The review shall look at fresh assurance evidence, incidents, changes to the service and performance against the contract.
- The compliance status of service providers that handle payment card data shall be checked at least once every 12 months.
- The relationship owner shall tell the Security Officer about any incident, change of ownership, change of subcontractor or change of data location at a service provider.
- A significant change to a service shall trigger a fresh assessment.

### 4.7 Ending the relationship

- When an engagement ends, all service provider accounts and access shall be removed by the end date, credentials the provider knew shall be changed, {{clientName}} equipment shall be recovered, and the provider shall confirm in writing that {{clientName}} information has been returned or destroyed.
- The inventory shall be updated and the records of the engagement kept.

### 4.8 Records

- Assessments, contracts, business associate agreements, review records and confirmations of data destruction shall be retained for the term of the engagement plus six years, or longer where a law or contract requires it.

## 5. Enforcement & Exceptions

- The Security Officer shall check compliance by reconciling the inventory against contracts, payment records and system accounts.
- Engaging a service provider, or giving one access to non-public information, without the assessment and agreement this policy requires is a violation and may lead to disciplinary action, up to and including termination of employment or contract.
- An exception must be requested in writing, state the business reason and the compensating safeguards, be approved by the Security Officer, and carry an expiry date no more than 12 months away. An exception for a Critical service provider also needs approval from executive leadership.
- Exceptions shall be recorded in the exception register and reviewed at each policy review.

## 6. Review Cycle

- This policy shall be reviewed at least every {{reviewCadence}}.
- It shall also be reviewed after an incident that involved a service provider, when a Critical provider is added or replaced, or when a law, regulation or contract changes what is required.
- The Security Officer shall record each review, including reviews that result in no change.

## 7. Revision History & Approval

### Revision history

- Version 1.0, {{effectiveDate}}: Initial adoption. Prepared by {{securityOfficer}}.

### Approval

- Approved by (name and title):
- Signature:
- Date approved:
