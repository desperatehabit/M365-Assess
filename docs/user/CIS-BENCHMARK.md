# CIS benchmark worksheet and report

The portal turns a tenant's assessments into a CIS Microsoft 365 Foundations Benchmark
(v6.0.1) worksheet: all 139 recommendations, what the assessment found for each, what it
found at an earlier run, and what a person decided where the assessment cannot answer.
From the worksheet you download the report for the customer.

Open it from **Assessments > CIS benchmark** with a tenant selected.

For the whole sequence, from onboarding a tenant to handing over the report, see
[CIS-ENGAGEMENT.md](CIS-ENGAGEMENT.md).

## How each recommendation gets its status

| Status | Meaning |
|---|---|
| Pass | The assessment read the setting from the tenant and it meets the recommendation |
| Attested | A person checked it by hand and recorded that it is in place |
| Fail | A mapped check fails or warns, and none passes. Also: recorded as not implemented |
| Partial | Some of the recommendation's checks pass and some fail or warn |
| Accepted risk | The customer chose not to implement it. The reason is recorded |
| Not applicable | It does not apply to this tenant. The reason is recorded |
| Not licensed | The tenant does not hold the licence the control needs |
| Needs an answer | No result yet: the assessment could not decide, or has not run, and nobody has recorded a decision |

The assessment answers first. A recorded decision is for what the assessment cannot settle.
Where both exist, the recorded decision sets the status, and the worksheet marks the
recommendation **Look again** when the two disagree. For example, a control recorded as
checked by hand that the latest assessment reports as failing.

A Warning counts as not in place: it means the setting is short of what CIS asks for.

## Recording a decision

Open a recommendation to see what the assessment found, then choose:

| Decision | Use it when | Reason |
|---|---|---|
| Implemented (checked by hand) | The control has no API (for example Sway sharing), or the assessment could not decide, and you verified it in the admin center | Optional: say what you checked |
| Not implemented | You checked by hand and it is not in place | Optional |
| Accepted risk | The customer decided not to implement it | Required |
| Not applicable | It does not apply to this tenant | Required |

Add evidence references (a screenshot name, a ticket, a document), an owner, and a date to
look at the decision again. Decisions are stored per tenant with who recorded them and when,
and every change is written to the audit log. **Clear decision** goes back to the
assessment's result.

Recording a decision needs `Compliance.Cis.ReadWrite`. Reading the worksheet and the report
needs `Compliance.Cis.Read`.

## Before and after

The worksheet compares the tenant now with a **baseline** assessment.

- The baseline is the tenant's oldest finished assessment unless you choose another under
  **Compare against (baseline)**. Choose the assessment taken before remediation started.
- **Now** uses the newest result each check has, across every assessment from the baseline
  on. Re-running one section after a fix updates those recommendations and leaves the rest
  as they were.
- The baseline column is the assessment's result only. Decisions apply to now.

Totals count the recommendations that apply: all 139 less the ones that are not licensed or
not applicable.

## The report

**Download report (Word)**, **Open report (HTML)** and **Download CSV** produce the same
content:

1. Summary: how many recommendations apply, how many are in place now and at the baseline,
   and how many were brought into place.
2. Decisions to look at again, when a recorded decision and the latest assessment disagree.
3. Results by benchmark section: each recommendation with its level, baseline result,
   status now, and a note.
4. Still open: what is not in place, with what the assessment found.
5. Accepted risks, with the reason, owner and review date.
6. Checked by hand, with what was checked and the evidence.
7. Not applicable, and not licensed.

The HTML report prints to PDF from the browser. The CSV has one row per recommendation.

## Getting all eight SharePoint settings assessed

Eight SharePoint recommendations are evaluated only when the tenant has an operator
credential; see [AUTHENTICATION.md](AUTHENTICATION.md#sharepoint-settings-microsoft-graph-does-not-return).
Without one they show as Needs an answer and can be recorded by hand.
