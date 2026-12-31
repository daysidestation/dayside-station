# What is pending

Check [the candidate revision’s evidence](../api/README.md#inventory-and-verification) for missing declarations, unresolved bindings and untested scenarios. This page tracks the remaining rollout decisions and limitations of the Access view.

## Turning enforcement on

`enforce` is not active, and nothing in Admin or the `mode` command activates it. Activation is the [rollout runbook](../../runbooks/identity-access-rollout.md)'s procedure and a decision for each household. It needs, in order:

1. At least a week in `warn` on the saved policy, with a summary present for the whole period.
2. Every kind in the [report](warning-mode.md#the-report) sorted: fixed in a caller, allowed by a role, an area or a service list, or meant to be refused.
3. One real action tried on each device whose proof only its handler can check (phone tags, pairing codes, meeting approvals), since those are never judged. No `access.station.would_refuse` left in the log store either: a screen or browser extension [pairing from an origin](access-mode.md#writing-a-check-that-follows-the-mode) that `enforce` refuses.
4. A second factor for the owner and each administrator. A password alone does not open the administration area under enforcement.
5. The household's owner recorded as the installation's owner, and the member list imported.
6. Installed acceptance, a release pinned to the tested build, and per-surface cutover.

## Limited access for people outside the household

- **A role gives them nothing.** A household's policy [grants nothing to a caller of another household](permission-matrix.md). Only a [share](../sharing/README.md) opens something to them. No test yet shows an outsider reading what was shared while related records stay hidden.
- **Rewards cannot be opened from outside.** A page that is not at home, with no valid screen key and no sign-in, is refused ([weekly rewards](api-contracts.md#weekly-rewards)). No sign-in page for that case is planned.

## Kept this way

These are choices, not open work.

| Choice | Effect |
| --- | --- |
| Admin, Finance and Instruct keep an entry check of their own | In `off` and `warn` the [live browser policy](browser-policy.md) decides there, beside the saved policy. One saved policy decides every entry only under `enforce`. |
| Changes reach `main` directly | The role and permission differences are read in the workflow's report after the push. |
| A release does not wait for the workflow | A failed Architecture run is news to act on. It does not stop a deployment. |
| An account of another household is not refused at home in `warn` | Its sign-in is ignored, and the page is answered like any other page at home. |

## What CI measures

The [Architecture workflow](../../../.github/workflows/architecture.yml) runs `api-contracts` on pushes to `main` unless [paused](api-contracts.md#deployment-settings). It checks [contract coverage](api-contracts.md#verification-at-merge) and [compares warnings with enforcement](warning-mode.md#what-warnings-cannot-tell-you). The Access view compares the running server's own HTTP routes with the declarations and shows the result as [`unchecked.undeclared`](access-model.md#summary). CI also covers static source changes and the other channels.

## Not measured

- The disposable comparison exercises the account side of meetings. Enrollment,
  pairing and provider proofs still need a real caller. The [warning coverage
  inventory](warning-coverage.md) lists these branches and the checks for the owner.
- Speech and the agenda rules check answer 503 in the disposable installation.
- An installation with two households cannot run on today's checks, so the judge was never measured there.

## Not in the Access view

| Missing | Where it is done instead |
| --- | --- |
| Access panels on a member's or a device's own Admin page | The person's and the screen's page in the Access view |
| Pairing, replacing or unpairing a shared screen | The Screens page, linked from the screen's page |
| A content limit that hides something before `enforce` | Limits are saved in `warn` and apply only under scoped sign-in |
| Renaming a policy group | A group keeps its original ID. To [create a group or change its members and roles](administration.md#managing-policy-groups), open **Access → People → Groups**. |
| A background service's call list, and issuing service keys | Code, and the [workload routes](administration.md#policy-operations) |
| Sending a live request from an API's page | With scoped sign-in, follow the [exact API link in Actions](administration.md#finding-a-decision) when the viewer’s Explorer catalog includes that variant. Sending is a separate step. |
| Giving a role on one device or to a service or agent | [Scoped Assignments](administration.md#assigning-a-role-to-one-phone) lists eligible targets once the contract is installed. |
| An administrator's own roles | Another administrator |

## Limits of the refusals report

- A caller's or a route's "last seen" is computed from the 500 most frequent kinds.
- Leaving a group sends the group as the policy read lists it, which leaves out ids no longer on the member list. The preview names everyone removed.
- The claimed device name, the page that asked and a live topic's name are labels the request chooses, so a caller that varies them can fill the list of 2,000 kinds.
