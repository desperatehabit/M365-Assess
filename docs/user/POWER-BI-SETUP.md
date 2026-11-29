# Power BI and Fabric setup

The Power BI checks (CIS Microsoft 365 section 9, twelve recommendations) read the tenant
settings in the Fabric admin portal. Microsoft does not let an app registration read or change
those settings until a Fabric administrator allows it **in that tenant**. No API permission or
admin consent grants this, so onboarding cannot do it for you.

Do this once per tenant that uses Power BI. It takes about five minutes, plus up to
15 minutes for Fabric to apply the change.

> Signing in interactively as a Fabric administrator needs none of this. It applies to
> certificate (app-only) runs, which is how the portal always runs.

## What you need

- A **Fabric Administrator** or **Global Administrator** in the tenant.
- The tenant already onboarded, so its app registrations exist:
  - `M365-Assess-Reader`: runs the assessment. Read-only.
  - `M365-Assess-Operator`: runs remediation. Only exists if you enabled portal write access.

## Step 1: create the security groups

Fabric grants these settings to security groups, not to apps directly.

1. Open the [Entra admin center](https://entra.microsoft.com) and go to
   **Groups > All groups > New group**.
2. Create a group:
   - **Group type:** Security
   - **Group name:** `M365-Assess-Readers`
   - **Members:** search for `M365-Assess-Reader` and add it. If the tenant has an
     `M365-Assess-Operator` app, add that too: remediation reads a setting before changing it.
3. If the tenant has an operator app, create a second Security group named
   `M365-Assess-Operators` and add only `M365-Assess-Operator`.

Apps appear in the member picker when you search by name. Two groups keep the read-only app
unable to change Fabric settings.

## Step 2: allow the groups in Fabric

1. Open the Fabric admin portal tenant settings:
   `https://app.fabric.microsoft.com/admin-portal/tenantSettings`
   (GCC: `https://app.powerbigov.us/admin-portal/tenantSettings`;
   GCC High: `https://app.high.powerbigov.us/admin-portal/tenantSettings`).
2. Scroll to **Admin API settings**.
3. Open **Service principals can access read-only admin APIs**:
   - Set it to **Enabled**.
   - Choose **Specific security groups** and add `M365-Assess-Readers`.
   - Select **Apply**.
4. Only if the tenant has an operator app, open
   **Service principals can access admin APIs used for updates**:
   - Set it to **Enabled**.
   - Choose **Specific security groups** and add `M365-Assess-Operators`.
   - Select **Apply**.

## Step 3: wait, then check

Fabric can take up to 15 minutes to apply a tenant setting.

**In the portal:** open the tenant, go to the **Access** tab, and select
**Check Power BI access**. It signs in to Power BI as each app, reads the tenant settings, and
reports:

- whether the assessment app can read them;
- whether the remediation app can read them;
- whether the remediation app may change them. That is worked out from the update setting and
  the app's group membership.

The check changes nothing in the tenant, and a "not set up" result does not mark the tenant's
connection as failing.

**Without the portal:**

- **Assessment:** run an assessment that includes the **PowerBI** section. The Power BI
  findings should show Pass, Fail or Warning. Before this setup every one of them is
  **Review** with "Access denied (HTTP 403)".
- **Remediation:** the first Power BI remediation you apply confirms the update setting. If
  it is missing, the action fails with a message that names it.

## If it still fails

| Symptom | Cause | Fix |
|---|---|---|
| Still "Access denied (HTTP 403)" after 15 minutes | The app is not a member of the group named in the setting, or the setting was saved for the whole organization without the group | Check the group's members and the setting's **Specific security groups** list |
| 403 only for this app, other apps work | The app holds an admin-consented **Power BI Service** API permission. Microsoft refuses the read-only admin APIs to such an app | In Entra, open the app registration's **API permissions** and remove every Power BI Service permission. The assessment needs none |
| A remediation fails with 401 or 403, the assessment works | Only the read-only setting is on | Do step 2.4 |
| "Fabric admin API endpoint not found (HTTP 404)" | Power BI is not available in this cloud (for example DoD) | Nothing to set up; the Power BI section has no data there |

## Why two settings

| Fabric tenant setting | Allows | Used by |
|---|---|---|
| Service principals can access read-only admin APIs | Reading tenant settings | Assessment, and remediation before it changes a setting |
| Service principals can access admin APIs used for updates | Changing tenant settings | Remediation only |

## Related

- [Authentication](AUTHENTICATION.md): which sections work with which sign-in method.
- [GCC High setup](GCC-HIGH-SETUP.md): Power BI in sovereign clouds.
- Microsoft: [Enable service principal authentication for admin APIs](https://learn.microsoft.com/fabric/admin/enable-service-principal-admin-apis).
