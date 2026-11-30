# Running a CIS engagement in the portal

This is the sequence for taking a customer tenant through the CIS Microsoft 365 Foundations
Benchmark with the portal: assess, fix what the customer agrees to, record what is left, and
hand over the report. Each step links to the guide for that part.

The aim is usually a better security posture, not full conformance. The report is built for
that: it separates what is in place, what the customer chose not to implement and why, and
what the tenant is not licensed for.

## 1. Onboard the tenant

Add the tenant under **Tenants**. Onboarding creates two apps in the customer's tenant:

| App | Used for | Needed for |
|---|---|---|
| Reader | Every assessment. It can only read | Always |
| Operator | Applying fixes, and one read-only call to the SharePoint admin site | Remediation, and assessing eight SharePoint controls |

The operator app is opt-in. Without it the portal assesses and reports but changes nothing,
and eight SharePoint controls stay as "needs an answer"
(see [AUTHENTICATION.md](AUTHENTICATION.md#sharepoint-settings-microsoft-graph-does-not-return)).

The host that runs the workers needs the `MicrosoftTeams` PowerShell module for the Teams
controls.

## 2. Power BI and Fabric

The 12 Power BI controls need a setting changed in the Fabric admin portal, by hand, once per
tenant. Follow [POWER-BI-SETUP.md](POWER-BI-SETUP.md), then use **Check Power BI access** on
the tenant's Access tab. Skip this if the customer does not use Power BI; record those
controls as not applicable in step 7.

## 3. Take the baseline assessment

Under **Assessments > Runs**, start a **New run** for the tenant with the default sections.
This is the "before". Do it before changing anything.

## 4. Agree what will be fixed

Open **Assessments > CIS benchmark**. It lists all 139 recommendations with the result of
the baseline run. Go through the ones that are not in place with the customer and decide,
for each: fix it, accept the risk, or not applicable. Record the accepted risks and the not
applicable ones now, with the reason (see [CIS-BENCHMARK.md](CIS-BENCHMARK.md)).

Recommendations the tenant is not licensed for are marked as such by the assessment. They need
no decision.

## 5. Apply the fixes

Open **Assessments > Remediation** and **Generate plan**.

1. **Inputs this plan needs.** Some fixes need a value only the customer can give, such as
   the emergency access accounts a Conditional Access policy must leave out. Enter them once;
   they are stored for the tenant.
2. **Fixes allowed for this tenant.** Nothing is applied to a tenant unless it is ticked
   here. Tick the fixes the customer agreed to in step 4. Only fixes that have been validated
   can be applied; the rest are marked and need doing by hand.
3. Apply the allowed fixes. Each is checked against the tenant after it is applied.

Conditional Access policies are created in report-only mode. Turning them on is a decision
for the customer after they have looked at the sign-in impact.

Fixes that have no validated script show their manual steps. Do those in the admin center.

## 6. Assess again

Start another run. A run of only the sections you changed is enough: the worksheet keeps the
latest result for everything else.

## 7. Record what the assessment cannot answer

Back on **CIS benchmark**, filter to **Needs an answer**. These are controls with no API,
or ones the assessment could not decide. Check each by hand and record the result, with a
note of what you looked at and where the evidence is.

Filter to **Decision and assessment disagree** and resolve anything listed.

## 8. Hand over the report

On **CIS benchmark**, check that **Compare against (baseline)** is the run from step 3, then
download the report as Word, or open it as HTML and print to PDF. It contains the summary
before and after, every recommendation by section, what is still open, the accepted risks
with their reasons, the checks made by hand with their evidence, and what is not applicable
or not licensed.

## Afterwards

Accepted risks carry a review date. Run the assessment again on that date and look at the
worksheet: a recorded decision that no longer matches the tenant is flagged.
