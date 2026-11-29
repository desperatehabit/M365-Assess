"use client";

import React, { type ReactElement } from "react";

// Power BI needs a setting in each tenant's Fabric admin portal before an app
// registration can read or change tenant settings. No API permission or consent
// grants it, so onboarding cannot do it; the operator is shown the steps instead
// (T-0977). The same steps, with troubleshooting, are in docs/user/POWER-BI-SETUP.md.

export const READER_APP_NAME = "M365-Assess-Reader";
export const OPERATOR_APP_NAME = "M365-Assess-Operator";
export const READERS_GROUP_NAME = "M365-Assess-Readers";
export const OPERATORS_GROUP_NAME = "M365-Assess-Operators";
export const READ_ONLY_SETTING = "Service principals can access read-only admin APIs";
export const UPDATE_SETTING = "Service principals can access admin APIs used for updates";
export const POWER_BI_SETUP_DOC = "docs/user/POWER-BI-SETUP.md";

/** Fabric admin portal tenant settings, per Microsoft 365 cloud. */
export function fabricTenantSettingsUrl(environment?: string | null): string {
  switch ((environment ?? "commercial").toLowerCase()) {
    case "gcc":
      return "https://app.powerbigov.us/admin-portal/tenantSettings";
    case "gcchigh":
      return "https://app.high.powerbigov.us/admin-portal/tenantSettings";
    case "dod":
      return "https://app.mil.powerbigov.us/admin-portal/tenantSettings";
    default:
      return "https://app.fabric.microsoft.com/admin-portal/tenantSettings";
  }
}

export interface PowerBiSetupGuideProps {
  /** Whether the tenant has the operator app (portal write access). */
  readonly hasOperator: boolean;
  /** The tenant's Microsoft 365 cloud, for the Fabric portal link. */
  readonly environment?: string | null;
  /** Start with the steps showing. Collapsed by default. */
  readonly defaultOpen?: boolean;
  readonly testId?: string;
}

const listStyle: React.CSSProperties = { margin: "6px 0 0", paddingLeft: "20px", lineHeight: 1.6 };
const stepTitleStyle: React.CSSProperties = { margin: "12px 0 0", fontWeight: 600 };

export function PowerBiSetupGuide({
  hasOperator,
  environment,
  defaultOpen = false,
  testId = "power-bi-setup-guide",
}: PowerBiSetupGuideProps): ReactElement {
  const fabricUrl = fabricTenantSettingsUrl(environment);
  return (
    <details open={defaultOpen} data-testid={testId} style={{ fontSize: "14px" }}>
      <summary style={{ cursor: "pointer", fontWeight: 600 }}>
        Power BI needs one manual step in this tenant
      </summary>

      <p style={{ margin: "8px 0 0" }}>
        Until a Fabric or Global Administrator does this, every Power BI finding is{" "}
        <strong>Review</strong> with &quot;Access denied (HTTP 403)&quot;
        {hasOperator ? ", and Power BI remediation fails" : ""}. No consent grants it, so
        onboarding cannot. It takes about five minutes, once per tenant. Skip it if the tenant
        does not use Power BI.
      </p>

      <p style={stepTitleStyle}>1. Create the security group{hasOperator ? "s" : ""}</p>
      <ol style={listStyle} data-testid={`${testId}-groups`}>
        <li>
          In the{" "}
          <a href="https://entra.microsoft.com" target="_blank" rel="noreferrer">
            Entra admin center
          </a>
          , go to <strong>Groups &gt; All groups &gt; New group</strong>.
        </li>
        <li>
          Create a <strong>Security</strong> group named <code>{READERS_GROUP_NAME}</code> and add{" "}
          <code>{READER_APP_NAME}</code>
          {hasOperator ? (
            <>
              {" "}
              and <code>{OPERATOR_APP_NAME}</code>
            </>
          ) : null}{" "}
          as {hasOperator ? "members" : "a member"}. Search by name: apps appear in the member
          picker.
        </li>
        {hasOperator ? (
          <li data-testid={`${testId}-operators-group`}>
            Create a second <strong>Security</strong> group named{" "}
            <code>{OPERATORS_GROUP_NAME}</code> and add only <code>{OPERATOR_APP_NAME}</code>.
          </li>
        ) : null}
      </ol>

      <p style={stepTitleStyle}>2. Allow the group{hasOperator ? "s" : ""} in Fabric</p>
      <ol style={listStyle} data-testid={`${testId}-settings`}>
        <li>
          Open{" "}
          <a href={fabricUrl} target="_blank" rel="noreferrer" data-testid={`${testId}-fabric-link`}>
            Fabric admin portal &gt; Tenant settings
          </a>{" "}
          and scroll to <strong>Admin API settings</strong>.
        </li>
        <li>
          Open <strong>{READ_ONLY_SETTING}</strong>. Set it to <strong>Enabled</strong>, choose{" "}
          <strong>Specific security groups</strong>, add <code>{READERS_GROUP_NAME}</code>, and
          select <strong>Apply</strong>.
        </li>
        {hasOperator ? (
          <li data-testid={`${testId}-update-setting`}>
            Open <strong>{UPDATE_SETTING}</strong>. Set it to <strong>Enabled</strong>, choose{" "}
            <strong>Specific security groups</strong>, add <code>{OPERATORS_GROUP_NAME}</code>,
            and select <strong>Apply</strong>.
          </li>
        ) : null}
      </ol>

      <p style={stepTitleStyle}>3. Wait, then check</p>
      <ol style={listStyle}>
        <li>Fabric can take up to 15 minutes to apply the change.</li>
        <li>
          Open this tenant&apos;s <strong>Access</strong> tab and select{" "}
          <strong>Check Power BI access</strong>. It reads the settings as each app and changes
          nothing.
        </li>
      </ol>

      {!hasOperator ? (
        <p style={{ margin: "12px 0 0" }} data-testid={`${testId}-no-operator-note`}>
          If you add portal write access later, come back to this: remediation needs a second
          group and the setting <strong>{UPDATE_SETTING}</strong>.
        </p>
      ) : null}

      <p style={{ margin: "12px 0 0" }}>
        Troubleshooting and the reason for two settings: <code>{POWER_BI_SETUP_DOC}</code>.
      </p>
    </details>
  );
}
