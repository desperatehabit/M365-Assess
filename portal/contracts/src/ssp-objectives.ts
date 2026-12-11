// NIST SP 800-171A Rev. 2 Assessment Objectives Catalog (320 objectives across 110 CMMC L2 practices).
// Source: Official U.S. Government public-domain dataset from NIST CSRC (sp800-171a-assessment-procedures.csv).
// Every requirement in CMMC 2.0 Level 2 is only MET when all of its 800-171A assessment objectives are MET.

export const SSP_OBJECTIVE_STATUSES = ["met", "not-met", "not-applicable", "not-assessed"] as const;
export type SspObjectiveStatus = (typeof SSP_OBJECTIVE_STATUSES)[number];

export const SSP_OBJECTIVE_STATUS_LABELS: Readonly<Record<SspObjectiveStatus, string>> = Object.freeze({
  met: "Met",
  "not-met": "Not met",
  "not-applicable": "Not applicable",
  "not-assessed": "Not assessed",
});

export function isSspObjectiveStatus(value: unknown): value is SspObjectiveStatus {
  return typeof value === "string" && (SSP_OBJECTIVE_STATUSES as readonly string[]).includes(value);
}

export interface SspAssessmentObjective {
  /** Official NIST SP 800-171A objective ID, e.g. "3.1.1[a]" or "3.4.4" (single-objective practices). */
  readonly id: string;
  /** Parent NIST SP 800-171 Rev. 2 requirement ID, e.g. "3.1.1". */
  readonly practiceId: string;
  /** Sub-objective label shown in compact UI badges, e.g. "[a]". */
  readonly label: string;
  /** Determination statement ("Determine if: <statement>"). */
  readonly statement: string;
}

export interface SspObjectiveResponse {
  readonly tenantId: string;
  readonly objectiveId: string;
  readonly practiceId: string;
  readonly status: SspObjectiveStatus;
  readonly notes: string;
  readonly evidence: readonly string[];
  readonly assessedBy: string | null;
  readonly assessedAt: string | null;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

export type SspObjectiveResponseInput = Omit<SspObjectiveResponse, "tenantId" | "objectiveId" | "practiceId" | "updatedBy" | "updatedAt">;

export interface SspObjectiveView {
  readonly objective: SspAssessmentObjective;
  readonly response: SspObjectiveResponse | null;
  readonly effectiveStatus: SspObjectiveStatus;
}

export interface SspPracticeObjectiveSummary {
  readonly total: number;
  readonly met: number;
  readonly notMet: number;
  readonly notApplicable: number;
  readonly notAssessed: number;
  readonly items: readonly SspObjectiveView[];
}

export interface SspObjectivesOverview {
  readonly total: number;
  readonly met: number;
  readonly notMet: number;
  readonly notApplicable: number;
  readonly notAssessed: number;
  readonly completionPercent: number;
}

function obj(id: string, practiceId: string, label: string, statement: string): SspAssessmentObjective {
  return Object.freeze({ id, practiceId, label, statement });
}

/** All 320 official NIST SP 800-171A Rev. 2 assessment objectives across the 110 CMMC Level 2 practices. */
export const SSP_OBJECTIVES: readonly SspAssessmentObjective[] = Object.freeze([
  obj("3.1.1[a]", "3.1.1", "[a]", "authorized users are identified."),
  obj("3.1.1[b]", "3.1.1", "[b]", "processes acting on behalf of authorized users are identified."),
  obj("3.1.1[c]", "3.1.1", "[c]", "devices (including other systems) authorized to connect to the system are identified."),
  obj("3.1.1[d]", "3.1.1", "[d]", "system access is limited to authorized users."),
  obj("3.1.1[e]", "3.1.1", "[e]", "system access is limited to processes acting on behalf of authorized users."),
  obj("3.1.1[f]", "3.1.1", "[f]", "system access is limited to authorized devices (including other systems)."),
  obj("3.1.2[a]", "3.1.2", "[a]", "the types of transactions and functions that authorized users are permitted to execute are defined"),
  obj("3.1.2[b]", "3.1.2", "[b]", "system access is limited to the defined types of transactions and functions for authorized users."),
  obj("3.1.3[a]", "3.1.3", "[a]", "information flow control policies are defined."),
  obj("3.1.3[b]", "3.1.3", "[b]", "methods and enforcement mechanisms for controlling the flow of CUI are defined."),
  obj("3.1.3[c]", "3.1.3", "[c]", "designated sources and destinations (e.g., networks, individuals, and devices) for CUI within systems and between interconnected systems are identified."),
  obj("3.1.3[d]", "3.1.3", "[d]", "authorizations for controlling the flow of CUI are defined."),
  obj("3.1.3[e]", "3.1.3", "[e]", "approved authorizations for controlling the flow of CUI are enforced."),
  obj("3.1.4[a]", "3.1.4", "[a]", "the duties of individuals requiring separation to reduce the risk of malevolent activity are defined."),
  obj("3.1.4[b]", "3.1.4", "[b]", "organization-defined duties of individuals requiring separation are separated."),
  obj("3.1.4[c]", "3.1.4", "[c]", "separate accounts for individuals whose duties and accesses must be separated to reduce the risk of malevolent activity or collusion are established"),
  obj("3.1.5[a]", "3.1.5", "[a]", "privileged accounts are identified."),
  obj("3.1.5[b]", "3.1.5", "[b]", "access to privileged accounts is authorized in accordance with the principle of least privilege."),
  obj("3.1.5[c]", "3.1.5", "[c]", "security functions are identified."),
  obj("3.1.5[d]", "3.1.5", "[d]", "access to security functions is authorized in accordance with the principle of least privilege."),
  obj("3.1.6[a]", "3.1.6", "[a]", "nonsecurity functions are identified."),
  obj("3.1.6[b]", "3.1.6", "[b]", "users are required to use non-privileged accounts or roles when accessing nonsecurity functions."),
  obj("3.1.7[a]", "3.1.7", "[a]", "privileged functions are defined."),
  obj("3.1.7[b]", "3.1.7", "[b]", "non-privileged users are defined."),
  obj("3.1.7[c]", "3.1.7", "[c]", "non-privileged users are prevented from executing privileged functions."),
  obj("3.1.7[d]", "3.1.7", "[d]", "the execution of privileged functions is captured in audit logs."),
  obj("3.1.8[a]", "3.1.8", "[a]", "the means of limiting unsuccessful logon attempts is defined."),
  obj("3.1.8[b]", "3.1.8", "[b]", "the defined means of limiting unsuccessful logon attempts is implemented."),
  obj("3.1.9[a]", "3.1.9", "[a]", "privacy and security notices required by CUI-specified rules are identified, consistent, and associated with the specific CUI category"),
  obj("3.1.9[b]", "3.1.9", "[b]", "privacy and security notices are displayed."),
  obj("3.1.10[a]", "3.1.10", "[a]", "the period of inactivity after which the system initiates a session lock is defined."),
  obj("3.1.10[b]", "3.1.10", "[b]", "access to the system and viewing of data is prevented by initiating a session lock after the defined period of inactivity."),
  obj("3.1.10[c]", "3.1.10", "[c]", "previously visible information is concealed via a pattern-hiding display after the defined period of inactivity."),
  obj("3.1.11[a]", "3.1.11", "[a]", "conditions requiring a user session to terminate are defined."),
  obj("3.1.11[b]", "3.1.11", "[b]", "a user session is automatically terminated after any of the defined conditions occur."),
  obj("3.1.12[a]", "3.1.12", "[a]", "remote access sessions are permitted."),
  obj("3.1.12[b]", "3.1.12", "[b]", "the types of permitted remote access are identified."),
  obj("3.1.12[c]", "3.1.12", "[c]", "remote access sessions are controlled."),
  obj("3.1.12[d]", "3.1.12", "[d]", "remote access sessions are monitored."),
  obj("3.1.13[a]", "3.1.13", "[a]", "cryptographic mechanisms to protect the confidentiality of remote access sessions are identified."),
  obj("3.1.13[b]", "3.1.13", "[b]", "cryptographic mechanisms to protect the confidentiality of remote access sessions are implemented."),
  obj("3.1.14[a]", "3.1.14", "[a]", "managed access control points are identified and implemented."),
  obj("3.1.14[b]", "3.1.14", "[b]", "remote access is routed through managed network access control points."),
  obj("3.1.15[a]", "3.1.15", "[a]", "privileged commands authorized for remote execution are identified."),
  obj("3.1.15[b]", "3.1.15", "[b]", "security-relevant information authorized to be accessed remotely is identified."),
  obj("3.1.15[c]", "3.1.15", "[c]", "the execution of the identified privileged commands via remote access is authorized."),
  obj("3.1.15[d]", "3.1.15", "[d]", "access to the identified security-relevant information via remote access is authorized."),
  obj("3.1.16[a]", "3.1.16", "[a]", "wireless access points are identified."),
  obj("3.1.16[b]", "3.1.16", "[b]", "wireless access is authorized prior to allowing such connections."),
  obj("3.1.17[a]", "3.1.17", "[a]", "wireless access to the system is protected using encryption."),
  obj("3.1.17[b]", "3.1.17", "[b]", "wireless access to the system is protected using authentication."),
  obj("3.1.18[a]", "3.1.18", "[a]", "mobile devices that process, store, or transmit CUI are identified."),
  obj("3.1.18[b]", "3.1.18", "[b]", "the connection of mobile devices is authorized."),
  obj("3.1.18[c]", "3.1.18", "[c]", "mobile device connections are monitored and logged."),
  obj("3.1.19[a]", "3.1.19", "[a]", "mobile devices and mobile computing platforms that process, store, or transmit CUI are identified."),
  obj("3.1.19[b]", "3.1.19", "[b]", "encryption is employed to protect CUI on identified mobile devices and mobile computing platforms."),
  obj("3.1.20[a]", "3.1.20", "[a]", "connections to external systems are identified."),
  obj("3.1.20[b]", "3.1.20", "[b]", "use of external systems is identified."),
  obj("3.1.20[c]", "3.1.20", "[c]", "connections to external systems are verified."),
  obj("3.1.20[d]", "3.1.20", "[d]", "use of external systems is verified."),
  obj("3.1.20[e]", "3.1.20", "[e]", "connections to external systems are controlled/limited."),
  obj("3.1.20[f]", "3.1.20", "[f]", "use of external systems is controlled/limited."),
  obj("3.1.21[a]", "3.1.21", "[a]", "use of organizational portable storage devices containing CUI on external systems is identified and documented."),
  obj("3.1.21[b]", "3.1.21", "[b]", "limits on the use of organizational portable storage devices containing CUI on external systems are defined."),
  obj("3.1.21[c]", "3.1.21", "[c]", "use of organizational portable storage devices containing CUI on external systems is limited as defined."),
  obj("3.1.22[a]", "3.1.22", "[a]", "individuals authorized to post or process information on publicly accessible systems are identified."),
  obj("3.1.22[b]", "3.1.22", "[b]", "procedures to ensure CUI is not posted or processed on publicly accessible systems are identified."),
  obj("3.1.22[c]", "3.1.22", "[c]", "a review process in in place prior to posting of any content to publicly accessible systems."),
  obj("3.1.22[d]", "3.1.22", "[d]", "content on publicly accessible information systems is reviewed to ensure that it does not include CUI."),
  obj("3.1.22[e]", "3.1.22", "[e]", "mechanisms are in place to remove and address improper posting of CUI."),
  obj("3.2.1[a]", "3.2.1", "[a]", "security risks associated with organizational activities involving CUI are identified."),
  obj("3.2.1[b]", "3.2.1", "[b]", "policies, standards, and procedures related to the security of the system are identified."),
  obj("3.2.1[c]", "3.2.1", "[c]", "managers, systems administrators, and users of the system are made aware of the security risks associated with their activities."),
  obj("3.2.1[d]", "3.2.1", "[d]", "managers, systems administrators, and users of the system are made aware of the applicable policies, standards, and procedures related to the security of the system."),
  obj("3.2.2[a]", "3.2.2", "[a]", "information security-related duties, roles, and responsibilities are defined."),
  obj("3.2.2[b]", "3.2.2", "[b]", "information security-related duties, roles, and responsibilities are assigned to designated personnel."),
  obj("3.2.2[c]", "3.2.2", "[c]", "personnel are adequately trained to carry out their assigned information security-related duties, roles, and responsibilities."),
  obj("3.2.3[a]", "3.2.3", "[a]", "potential indicators associated with insider threats are identified."),
  obj("3.2.3[b]", "3.2.3", "[b]", "security awareness training on recognizing and reporting potential indicators of insider threat is provided to managers and employees."),
  obj("3.3.1[a]", "3.3.1", "[a]", "audit logs needed (i.e., event types to be logged) to enable the monitoring, analysis, investigation, and reporting of unlawful or unauthorized system activity are specified."),
  obj("3.3.1[b]", "3.3.1", "[b]", "the content of audit records needed to support monitoring, analysis, investigation, and reporting of unlawful or unauthorized system activity is defined."),
  obj("3.3.1[c]", "3.3.1", "[c]", "audit records are created (generated)."),
  obj("3.3.1[d]", "3.3.1", "[d]", "audit records, once created, contain the defined content."),
  obj("3.3.1[e]", "3.3.1", "[e]", "retention requirements for audit records are defined."),
  obj("3.3.1[f]", "3.3.1", "[f]", "audit records are retained as defined."),
  obj("3.3.2[a]", "3.3.2", "[a]", "the content of the audit records needed to support the ability to uniquely trace users to their actions is defined."),
  obj("3.3.2[b]", "3.3.2", "[b]", "audit records, once created, contain the defined content."),
  obj("3.3.3[a]", "3.3.3", "[a]", "a process for determining when to review logged events is defined."),
  obj("3.3.3[b]", "3.3.3", "[b]", "event types being logged are reviewed in accordance with the defined review process."),
  obj("3.3.3[c]", "3.3.3", "[c]", "event types being logged are updated based on the review."),
  obj("3.3.4[a]", "3.3.4", "[a]", "personnel or roles to be alerted in the event of an audit logging process failure are identified."),
  obj("3.3.4[b]", "3.3.4", "[b]", "types of audit logging process failures for which alert will be generated are defined."),
  obj("3.3.4[c]", "3.3.4", "[c]", "identified personnel or roles are alerted in the event of an audit logging process failure."),
  obj("3.3.5[a]", "3.3.5", "[a]", "audit record review, analysis, and reporting processes for investigation and response to indications of unlawful, unauthorized, suspicious, or unusual activity are defined."),
  obj("3.3.5[b]", "3.3.5", "[b]", "defined audit record review, analysis, and reporting processes are correlated."),
  obj("3.3.6[a]", "3.3.6", "[a]", "an audit record reduction capability that supports on-demand analysis is provided."),
  obj("3.3.6[b]", "3.3.6", "[b]", "a report generation capability that supports on-demand reporting is provided."),
  obj("3.3.7[a]", "3.3.7", "[a]", "internal system clocks are used to generate time stamps for audit records."),
  obj("3.3.7[b]", "3.3.7", "[b]", "an authoritative source with which to compare and synchronize internal system clocks is specified."),
  obj("3.3.7[c]", "3.3.7", "[c]", "internal system clocks used to generate time stamps for audit records are compared to and synchronized with the specified authoritative time source."),
  obj("3.3.8[a]", "3.3.8", "[a]", "audit information is protected from unauthorized access."),
  obj("3.3.8[b]", "3.3.8", "[b]", "audit information is protected from unauthorized modification."),
  obj("3.3.8[c]", "3.3.8", "[c]", "audit information is protected from unauthorized deletion."),
  obj("3.3.8[d]", "3.3.8", "[d]", "audit logging tools are protected from unauthorized access."),
  obj("3.3.8[e]", "3.3.8", "[e]", "audit logging tools are protected from unauthorized modification."),
  obj("3.3.8[f]", "3.3.8", "[f]", "audit logging tools are protected from unauthorized deletion."),
  obj("3.3.9[a]", "3.3.9", "[a]", "a subset of privileged users granted access to manage audit logging functionality is defined."),
  obj("3.3.9[b]", "3.3.9", "[b]", "management of audit logging functionality is limited to the defined subset of privileged users."),
  obj("3.4.1[a]", "3.4.1", "[a]", "a baseline configuration is established."),
  obj("3.4.1[b]", "3.4.1", "[b]", "the baseline configuration includes hardware, software, firmware, and documentation."),
  obj("3.4.1[c]", "3.4.1", "[c]", "the baseline configuration is maintained (reviewed and updated) throughout the system development life cycle."),
  obj("3.4.1[d]", "3.4.1", "[d]", "a system inventory is established."),
  obj("3.4.1[e]", "3.4.1", "[e]", "the system inventory includes hardware, software, firmware, and documentation."),
  obj("3.4.1[f]", "3.4.1", "[f]", "the inventory is maintained (reviewed and updated) throughout the system development life cycle."),
  obj("3.4.2[a]", "3.4.2", "[a]", "security configuration settings for information technology products employed in the system are established and included in the baseline configuration."),
  obj("3.4.2[b]", "3.4.2", "[b]", "security configuration settings for information technology products employed in the system are enforced."),
  obj("3.4.3[a]", "3.4.3", "[a]", "changes to the system are tracked."),
  obj("3.4.3[b]", "3.4.3", "[b]", "changes to the system are reviewed."),
  obj("3.4.3[c]", "3.4.3", "[c]", "changes to the system are approved or disapproved."),
  obj("3.4.3[d]", "3.4.3", "[d]", "changes to the system are logged."),
  obj("3.4.4", "3.4.4", "[a]", "the security impact of changes to each organizational system is analyzed prior to implementation."),
  obj("3.4.5[a]", "3.4.5", "[a]", "physical access restrictions associated with changes to the system are defined."),
  obj("3.4.5[b]", "3.4.5", "[b]", "physical access restrictions associated with changes to the system are documented."),
  obj("3.4.5[c]", "3.4.5", "[c]", "physical access restrictions associated with changes to the system are approved."),
  obj("3.4.5[d]", "3.4.5", "[d]", "physical access restrictions associated with changes to the system are enforced."),
  obj("3.4.5[e]", "3.4.5", "[e]", "logical access restrictions associated with changes to the system are defined."),
  obj("3.4.5[f]", "3.4.5", "[f]", "logical access restrictions associated with changes to the system are documented."),
  obj("3.4.5[g]", "3.4.5", "[g]", "logical access restrictions associated with changes to the system are approved."),
  obj("3.4.5[h]", "3.4.5", "[h]", "logical access restrictions associated with changes to the system are enforced."),
  obj("3.4.6[a]", "3.4.6", "[a]", "essential system capabilities are defined based on the principle of least functionality."),
  obj("3.4.6[b]", "3.4.6", "[b]", "the system is configured to provide only the defined essential capabilities."),
  obj("3.4.7[a]", "3.4.7", "[a]", "essential programs are defined."),
  obj("3.4.7[b]", "3.4.7", "[b]", "the use of nonessential programs is defined."),
  obj("3.4.7[c]", "3.4.7", "[c]", "the use of nonessential programs is restricted, disabled, or prevented as defined."),
  obj("3.4.7[d]", "3.4.7", "[d]", "essential functions are defined."),
  obj("3.4.7[e]", "3.4.7", "[e]", "the use of nonessential functions is defined."),
  obj("3.4.7[f]", "3.4.7", "[f]", "the use of nonessential functions is restricted, disabled, or prevented as defined."),
  obj("3.4.7[g]", "3.4.7", "[g]", "essential ports are defined."),
  obj("3.4.7[h]", "3.4.7", "[h]", "the use of nonessential ports is defined."),
  obj("3.4.7[i]", "3.4.7", "[i]", "the use of nonessential ports is restricted, disabled, or prevented as defined."),
  obj("3.4.7[j]", "3.4.7", "[j]", "essential protocols are defined."),
  obj("3.4.7[k]", "3.4.7", "[k]", "the use of nonessential protocols is defined."),
  obj("3.4.7[l]", "3.4.7", "[l]", "the use of nonessential protocols is restricted, disabled, or prevented as defined."),
  obj("3.4.7[m]", "3.4.7", "[m]", "essential services are defined."),
  obj("3.4.7[n]", "3.4.7", "[n]", "the use of nonessential services is defined."),
  obj("3.4.7[o]", "3.4.7", "[o]", "the use of nonessential services is restricted, disabled, or prevented as defined."),
  obj("3.4.8[a]", "3.4.8", "[a]", "a policy specifying whether whitelisting or blacklisting is to be implemented is specified."),
  obj("3.4.8[b]", "3.4.8", "[b]", "the software allowed to execute under whitelisting or denied use under blacklisting is specified."),
  obj("3.4.8[c]", "3.4.8", "[c]", "whitelisting to allow the execution of authorized software or blacklisting to prevent the use of unauthorized software is implemented as specified."),
  obj("3.4.9[a]", "3.4.9", "[a]", "a policy for controlling the installation of software by users is established."),
  obj("3.4.9[b]", "3.4.9", "[b]", "installation of software by users is controlled based on the established policy."),
  obj("3.4.9[c]", "3.4.9", "[c]", "installation of software by users is monitored."),
  obj("3.5.1[a]", "3.5.1", "[a]", "system users are identified."),
  obj("3.5.1[b]", "3.5.1", "[b]", "processes acting on behalf of users are identified."),
  obj("3.5.1[c]", "3.5.1", "[c]", "devices accessing the system are identified."),
  obj("3.5.2[a]", "3.5.2", "[a]", "the identity of each user is authenticated or verified as a prerequisite to system access."),
  obj("3.5.2[b]", "3.5.2", "[b]", "the identity of each process acting on behalf of a user is authenticated or verified as a prerequisite to system access."),
  obj("3.5.2[c]", "3.5.2", "[c]", "the identity of each device accessing or connecting to the system is authenticated or verified as a prerequisite to system access."),
  obj("3.5.3[a]", "3.5.3", "[a]", "privileged accounts are identified."),
  obj("3.5.3[b]", "3.5.3", "[b]", "multifactor authentication is implemented for local access to privileged accounts."),
  obj("3.5.3[c]", "3.5.3", "[c]", "multifactor authentication is implemented for network access to privileged accounts."),
  obj("3.5.3[d]", "3.5.3", "[d]", "multifactor authentication is implemented for network access to non-privileged accounts."),
  obj("3.5.4", "3.5.4", "[a]", "replay-resistant authentication mechanisms are implemented for all network account access to privileged and non-privileged accounts."),
  obj("3.5.5[a]", "3.5.5", "[a]", "a period within which identifiers cannot be reused is defined."),
  obj("3.5.5[b]", "3.5.5", "[b]", "reuse of identifiers is prevented within the defined period."),
  obj("3.5.6[a]", "3.5.6", "[a]", "a period of inactivity after which an identifier is disabled is defined."),
  obj("3.5.6[b]", "3.5.6", "[b]", "identifiers are disabled after the defined period of inactivity."),
  obj("3.5.7[a]", "3.5.7", "[a]", "password complexity requirements are defined."),
  obj("3.5.7[b]", "3.5.7", "[b]", "password change of character requirements are defined."),
  obj("3.5.7[c]", "3.5.7", "[c]", "minimum password complexity requirements as defined are enforced when new passwords are created."),
  obj("3.5.7[d]", "3.5.7", "[d]", "minimum password change of character requirements as defined are enforced when new passwords are created."),
  obj("3.5.8[a]", "3.5.8", "[a]", "the number of generations during which a password cannot be reused is specified."),
  obj("3.5.8[b]", "3.5.8", "[b]", "reuse of passwords is prohibited during the specified number of generations."),
  obj("3.5.9", "3.5.9", "[a]", "an immediate change to a permanent password is required when a temporary password is used for system logon."),
  obj("3.5.10[a]", "3.5.10", "[a]", "passwords are cryptographically protected in storage."),
  obj("3.5.10[b]", "3.5.10", "[b]", "passwords are cryptographically protected in transit."),
  obj("3.5.11", "3.5.11", "[a]", "authentication information is obscured during the authentication process."),
  obj("3.6.1[a]", "3.6.1", "[a]", "an operational incident-handling capability is established."),
  obj("3.6.1[b]", "3.6.1", "[b]", "the operational incident-handling capability includes preparation."),
  obj("3.6.1[c]", "3.6.1", "[c]", "the operational incident-handling capability includes detection."),
  obj("3.6.1[d]", "3.6.1", "[d]", "the operational incident-handling capability includes analysis."),
  obj("3.6.1[e]", "3.6.1", "[e]", "the operational incident-handling capability includes containment."),
  obj("3.6.1[f]", "3.6.1", "[f]", "the operational incident-handling capability includes recovery."),
  obj("3.6.1[g]", "3.6.1", "[g]", "the operational incident-handling capability includes user response activities."),
  obj("3.6.2[a]", "3.6.2", "[a]", "incidents are tracked."),
  obj("3.6.2[b]", "3.6.2", "[b]", "incidents are documented."),
  obj("3.6.2[c]", "3.6.2", "[c]", "authorities to whom incidents are to be reported are identified."),
  obj("3.6.2[d]", "3.6.2", "[d]", "organizational officials to whom incidents are to be reported are identified."),
  obj("3.6.2[e]", "3.6.2", "[e]", "identified authorities are notified of incidents."),
  obj("3.6.2[f]", "3.6.2", "[f]", "identified organizational officials are notified of incidents."),
  obj("3.6.3", "3.6.3", "[a]", "the incident response capability is tested."),
  obj("3.7.1", "3.7.1", "[a]", "system maintenance is performed."),
  obj("3.7.2[a]", "3.7.2", "[a]", "tools used to conduct system maintenance are controlled."),
  obj("3.7.2[b]", "3.7.2", "[b]", "techniques used to conduct system maintenance are controlled."),
  obj("3.7.2[c]", "3.7.2", "[c]", "mechanisms used to conduct system maintenance are controlled."),
  obj("3.7.2[d]", "3.7.2", "[d]", "personnel used to conduct system maintenance are controlled."),
  obj("3.7.3", "3.7.3", "[a]", "equipment to be removed from organizational spaces for off-site maintenance is sanitized of any CUI."),
  obj("3.7.4", "3.7.4", "[a]", "media containing diagnostic and test programs are checked for malicious code before being used in organizational systems that process, store, or transmit CUI."),
  obj("3.7.5[a]", "3.7.5", "[a]", "multifactor authentication is required to establish nonlocal maintenance sessions via external network connections."),
  obj("3.7.5[b]", "3.7.5", "[b]", "nonlocal maintenance sessions established via external network connections are terminated when nonlocal maintenance is complete."),
  obj("3.7.6", "3.7.6", "[a]", "maintenance personnel without required access authorization are supervised during maintenance activities."),
  obj("3.8.1[a]", "3.8.1", "[a]", "paper media containing CUI is physically controlled."),
  obj("3.8.1[b]", "3.8.1", "[b]", "digital media containing CUI is physically controlled."),
  obj("3.8.1[c]", "3.8.1", "[c]", "paper media containing CUI is securely stored."),
  obj("3.8.1[d]", "3.8.1", "[d]", "digital media containing CUI is securely stored."),
  obj("3.8.2", "3.8.2", "[a]", "access to CUI on system media is limited to authorized users."),
  obj("3.8.3[a]", "3.8.3", "[a]", "system media containing CUI is sanitized or destroyed before disposal."),
  obj("3.8.3[b]", "3.8.3", "[b]", "system media containing CUI is sanitized before it is released for reuse."),
  obj("3.8.4[a]", "3.8.4", "[a]", "media containing CUI is marked with applicable CUI markings."),
  obj("3.8.4[b]", "3.8.4", "[b]", "media containing CUI is marked with distribution limitations."),
  obj("3.8.5[a]", "3.8.5", "[a]", "access to media containing CUI is controlled."),
  obj("3.8.5[b]", "3.8.5", "[b]", "accountability for media containing CUI is maintained during transport outside of controlled areas."),
  obj("3.8.6", "3.8.6", "[a]", "the confidentiality of CUI stored on digital media is protected during transport using cryptographic mechanisms or alternative physical safeguards."),
  obj("3.8.7", "3.8.7", "[a]", "the use of removable media on system components containing CUI is controlled."),
  obj("3.8.8", "3.8.8", "[a]", "the use of portable storage devices is prohibited when such devices have no identifiable owner."),
  obj("3.8.9", "3.8.9", "[a]", "the confidentiality of backup CUI is protected at storage locations."),
  obj("3.9.1", "3.9.1", "[a]", "individuals are screened prior to authorizing access to organizational systems."),
  obj("3.9.2[a]", "3.9.2", "[a]", "a policy and/or process for terminating system access authorization and any credentials coincident with personnel actions is established."),
  obj("3.9.2[b]", "3.9.2", "[b]", "system access and credentials are terminated consistent with personnel actions such as termination or transfer."),
  obj("3.9.2[c]", "3.9.2", "[c]", "the system is protected during and after personnel transfer actions."),
  obj("3.10.1[a]", "3.10.1", "[a]", "authorized individuals allowed physical access are identified."),
  obj("3.10.1[b]", "3.10.1", "[b]", "physical access to organizational systems is limited to authorized individuals."),
  obj("3.10.1[c]", "3.10.1", "[c]", "physical access to equipment is limited to authorized individuals."),
  obj("3.10.1[d]", "3.10.1", "[d]", "physical access to operating environments is limited to authorized individuals."),
  obj("3.10.2[a]", "3.10.2", "[a]", "the physical facility where that system resides is protected."),
  obj("3.10.2[b]", "3.10.2", "[b]", "the support infrastructure for that system is protected."),
  obj("3.10.2[c]", "3.10.2", "[c]", "the physical facility where that system resides is monitored."),
  obj("3.10.2[d]", "3.10.2", "[d]", "the support infrastructure for that system is monitored."),
  obj("3.10.3[a]", "3.10.3", "[a]", "visitors are escorted."),
  obj("3.10.3[b]", "3.10.3", "[b]", "visitor activity is monitored."),
  obj("3.10.4", "3.10.4", "[a]", "audit logs of physical access are maintained."),
  obj("3.10.5[a]", "3.10.5", "[a]", "physical access devices are identified."),
  obj("3.10.5[b]", "3.10.5", "[b]", "physical access devices are controlled."),
  obj("3.10.5[c]", "3.10.5", "[c]", "physical access devices are managed."),
  obj("3.10.6[a]", "3.10.6", "[a]", "safeguarding measures for CUI are defined for alternate work sites."),
  obj("3.10.6[b]", "3.10.6", "[b]", "safeguarding measures for CUI are enforced for alternate work sites."),
  obj("3.11.1[a]", "3.11.1", "[a]", "the frequency to assess risk to organizational operations, organizational assets, and individuals is defined."),
  obj("3.11.1[b]", "3.11.1", "[b]", "risk to organizational operations, organizational assets, and individuals resulting from the operation of an organizational system that processes, stores, or transmits CUI is assessed with the defined frequency."),
  obj("3.11.2[a]", "3.11.2", "[a]", "the frequency to scan for vulnerabilities in an organizational system and its applications that process, store, or transmit CUI is defined."),
  obj("3.11.2[b]", "3.11.2", "[b]", "vulnerability scans are performed in an organizational system that processes, stores, or transmits CUI with the defined frequency."),
  obj("3.11.2[c]", "3.11.2", "[c]", "vulnerability scans are performed in an application that contains CUI with the defined frequency."),
  obj("3.11.2[d]", "3.11.2", "[d]", "vulnerability scans are performed in an organizational system that processes, stores, or transmits CUI when new vulnerabilities are identified."),
  obj("3.11.2[e]", "3.11.2", "[e]", "vulnerability scans are performed in an application that contains CUI when new vulnerabilities are identified."),
  obj("3.11.3[a]", "3.11.3", "[a]", "vulnerabilities are identified."),
  obj("3.11.3[b]", "3.11.3", "[b]", "vulnerabilities are remediated in accordance with risk assessments."),
  obj("3.12.1[a]", "3.12.1", "[a]", "the frequency of security control assessments is defined."),
  obj("3.12.1[b]", "3.12.1", "[b]", "security controls are assessed with the defined frequency to determine if the controls are effective in their application."),
  obj("3.12.2[a]", "3.12.2", "[a]", "deficiencies and vulnerabilities to be addressed by the plan of action are identified."),
  obj("3.12.2[b]", "3.12.2", "[b]", "a plan of action is developed to correct identified deficiencies and reduce or eliminate identified vulnerabilities."),
  obj("3.12.2[c]", "3.12.2", "[c]", "the plan of action is implemented to correct identified deficiencies and reduce or eliminate identified vulnerabilities."),
  obj("3.12.3", "3.12.3", "[a]", "security controls are monitored on an ongoing basis to ensure the continued effectiveness of those controls."),
  obj("3.12.4[a]", "3.12.4", "[a]", "a system security plan is developed."),
  obj("3.12.4[b]", "3.12.4", "[b]", "the system boundary is described and documented in the system security plan."),
  obj("3.12.4[c]", "3.12.4", "[c]", "the system environment of operation is described and documented in the system security plan."),
  obj("3.12.4[d]", "3.12.4", "[d]", "the security requirements identified and approved by the designated authority as non-applicable are identified."),
  obj("3.12.4[e]", "3.12.4", "[e]", "the method of security requirement implementation is described and documented in the system security plan."),
  obj("3.12.4[f]", "3.12.4", "[f]", "the relationship with or connection to other systems is described and documented in the system security plan."),
  obj("3.12.4[g]", "3.12.4", "[g]", "the frequency to update the system security plan is defined."),
  obj("3.12.4[h]", "3.12.4", "[h]", "system security plan is updated with the defined frequency."),
  obj("3.13.1[a]", "3.13.1", "[a]", "the external system boundary is defined."),
  obj("3.13.1[b]", "3.13.1", "[b]", "key internal system boundaries are defined."),
  obj("3.13.1[c]", "3.13.1", "[c]", "communications are monitored at the external system boundary."),
  obj("3.13.1[d]", "3.13.1", "[d]", "communications are monitored at key internal boundaries."),
  obj("3.13.1[e]", "3.13.1", "[e]", "communications are controlled at the external system boundary."),
  obj("3.13.1[f]", "3.13.1", "[f]", "communications are controlled at key internal boundaries."),
  obj("3.13.1[g]", "3.13.1", "[g]", "communications are protected at the external system boundary."),
  obj("3.13.1[h]", "3.13.1", "[h]", "communications are protected at key internal boundaries."),
  obj("3.13.2[a]", "3.13.2", "[a]", "architectural designs that promote effective information security are identified."),
  obj("3.13.2[b]", "3.13.2", "[b]", "software development techniques that promote effective information security are identified."),
  obj("3.13.2[c]", "3.13.2", "[c]", "systems engineering principles that promote effective information security are identified."),
  obj("3.13.2[d]", "3.13.2", "[d]", "identified architectural designs that promote effective information security are employed."),
  obj("3.13.2[e]", "3.13.2", "[e]", "identified software development techniques that promote effective information security are employed."),
  obj("3.13.2[f]", "3.13.2", "[f]", "identified systems engineering principles that promote effective information security are employed."),
  obj("3.13.3[a]", "3.13.3", "[a]", "user functionality is identified."),
  obj("3.13.3[b]", "3.13.3", "[b]", "system management functionality is identified."),
  obj("3.13.3[c]", "3.13.3", "[c]", "user functionality is separated from system management functionality."),
  obj("3.13.4", "3.13.4", "[a]", "unauthorized and unintended information transfer via shared system resources is prevented."),
  obj("3.13.5[a]", "3.13.5", "[a]", "publicly accessible system components are identified."),
  obj("3.13.5[b]", "3.13.5", "[b]", "subnetworks for publicly accessible system components are physically or logically separated from internal networks."),
  obj("3.13.6[a]", "3.13.6", "[a]", "network communications traffic is denied by default."),
  obj("3.13.6[b]", "3.13.6", "[b]", "network communications traffic is allowed by exception."),
  obj("3.13.7", "3.13.7", "[a]", "remote devices are prevented from simultaneously establishing non-remote connections with the system and communicating via some other connection to resources in external networks (i.e., split tunneling)."),
  obj("3.13.8[a]", "3.13.8", "[a]", "cryptographic mechanisms intended to prevent unauthorized disclosure of CUI are identified."),
  obj("3.13.8[b]", "3.13.8", "[b]", "alternative physical safeguards intended to prevent unauthorized disclosure of CUI are identified."),
  obj("3.13.8[c]", "3.13.8", "[c]", "either cryptographic mechanisms or alternative physical safeguards are implemented to prevent unauthorized disclosure of CUI during transmission."),
  obj("3.13.9[a]", "3.13.9", "[a]", "a period of inactivity to terminate network connections associated with communications sessions is defined."),
  obj("3.13.9[b]", "3.13.9", "[b]", "network connections associated with communications sessions are terminated at the end of the sessions."),
  obj("3.13.9[c]", "3.13.9", "[c]", "network connections associated with communications sessions are terminated after the defined period of inactivity."),
  obj("3.13.10[a]", "3.13.10", "[a]", "cryptographic keys are established whenever cryptography is employed."),
  obj("3.13.10[b]", "3.13.10", "[b]", "cryptographic keys are managed whenever cryptography is employed."),
  obj("3.13.11", "3.13.11", "[a]", "FIPS-validated cryptography is employed to protect the confidentiality of CUI."),
  obj("3.13.12[a]", "3.13.12", "[a]", "collaborative computing devices are identified."),
  obj("3.13.12[b]", "3.13.12", "[b]", "collaborative computing devices provide indication to users of devices in use."),
  obj("3.13.12[c]", "3.13.12", "[c]", "remote activation of collaborative computing devices is prohibited."),
  obj("3.13.13[a]", "3.13.13", "[a]", "use of mobile code is controlled."),
  obj("3.13.13[b]", "3.13.13", "[b]", "use of mobile code is monitored."),
  obj("3.13.14[a]", "3.13.14", "[a]", "use of Voice over Internet Protocol (VoIP) technologies is controlled."),
  obj("3.13.14[b]", "3.13.14", "[b]", "use of Voice over Internet Protocol (VoIP) technologies is monitored."),
  obj("3.13.15", "3.13.15", "[a]", "the authenticity of communications sessions is protected."),
  obj("3.13.16", "3.13.16", "[a]", "the confidentiality of CUI at rest is protected."),
  obj("3.14.1[a]", "3.14.1", "[a]", "the time within which to identify system flaws is specified."),
  obj("3.14.1[b]", "3.14.1", "[b]", "system flaws are identified within the specified time frame."),
  obj("3.14.1[c]", "3.14.1", "[c]", "the time within which to report system flaws is specified."),
  obj("3.14.1[d]", "3.14.1", "[d]", "system flaws are reported within the specified time frame."),
  obj("3.14.1[e]", "3.14.1", "[e]", "the time within which to correct system flaws is specified."),
  obj("3.14.1[f]", "3.14.1", "[f]", "system flaws are corrected within the specified time frame."),
  obj("3.14.2[a]", "3.14.2", "[a]", "designated locations for malicious code protection are identified."),
  obj("3.14.2[b]", "3.14.2", "[b]", "protection from malicious code at designated locations is provided."),
  obj("3.14.3[a]", "3.14.3", "[a]", "response actions to system security alerts and advisories are identified."),
  obj("3.14.3[b]", "3.14.3", "[b]", "system security alerts and advisories are monitored."),
  obj("3.14.3[c]", "3.14.3", "[c]", "actions in response to system security alerts and advisories are taken."),
  obj("3.14.4", "3.14.4", "[a]", "malicious code protection mechanisms are updated when new releases are available."),
  obj("3.14.5[a]", "3.14.5", "[a]", "the frequency for malicious code scans is defined."),
  obj("3.14.5[b]", "3.14.5", "[b]", "malicious code scans are performed with the defined frequency."),
  obj("3.14.5[c]", "3.14.5", "[c]", "real-time malicious code scans of files from external sources as files are downloaded, opened, or executed are performed."),
  obj("3.14.6[a]", "3.14.6", "[a]", "the system is monitored to detect attacks and indicators of potential attacks."),
  obj("3.14.6[b]", "3.14.6", "[b]", "inbound communications traffic is monitored to detect attacks and indicators of potential attacks."),
  obj("3.14.6[c]", "3.14.6", "[c]", "outbound communications traffic is monitored to detect attacks and indicators of potential attacks."),
  obj("3.14.7[a]", "3.14.7", "[a]", "authorized use of the system is defined."),
  obj("3.14.7[b]", "3.14.7", "[b]", "unauthorized use of the system is identified."),
]);

const OBJECTIVES_BY_ID: ReadonlyMap<string, SspAssessmentObjective> = new Map(
  SSP_OBJECTIVES.map((entry) => [entry.id, entry]),
);

const OBJECTIVES_BY_PRACTICE: ReadonlyMap<string, readonly SspAssessmentObjective[]> = (() => {
  const map = new Map<string, SspAssessmentObjective[]>();
  for (const entry of SSP_OBJECTIVES) {
    const list = map.get(entry.practiceId) ?? [];
    list.push(entry);
    map.set(entry.practiceId, list);
  }
  return new Map([...map.entries()].map(([k, v]) => [k, Object.freeze(v)]));
})();

export function getSspObjective(objectiveId: string): SspAssessmentObjective | undefined {
  return OBJECTIVES_BY_ID.get(objectiveId);
}

export function getSspObjectivesForPractice(practiceId: string): readonly SspAssessmentObjective[] {
  return OBJECTIVES_BY_PRACTICE.get(practiceId) ?? [];
}
