# What is pending

Every mounted operation is declared and no enforcement binding is pending ([API contracts](api-contracts.md#verification-at-merge)). The work below is what remains between `warn` and `enforce`, and what the Access view does not do.

## Turning enforcement on

`enforce` is not active, and nothing in Admin or the `mode` command activates it. Activation is the [rollout runbook](../../runbooks/identity-access-rollout.md)'s procedure and a decision for each household. It needs, in order:

1. At least a week in `warn` on the saved policy, with a summary present for the whole period.
2. Every kind in the [report](warning-mode.md#the-report) sorted: fixed in a caller, allowed by a role, an area or a service list, or meant to be refused.
3. One real action tried on each device whose proof only its handler can check (phone tags, pairing codes, meeting approvals), since those are never judged.
4. A second factor for the owner and each administrator. A password alone does not open the administration area under enforcement.
5. The household's owner recorded as the installation's owner, and the member list imported.
6. Installed acceptance, a release pinned to the tested build, and per-surface cutover.

## Known faults in the enforcing stack

The [differential measurement](warning-mode.md#what-warnings-cannot-tell-you) found two places where enforcement refuses a request it should allow. Warnings report both as allowed. Each is listed in [known.json](../../../scripts/access/differential/known.json) and has to be fixed before activation.

| Fault | Requests affected |
| --- | --- |
| A handler with a role check of its own looks for the older role names and refuses the household owner. | `GET /device-trust/keys`, `PUT /device-trust/devices/:deviceId/lost`, `POST /location/places`, `GET` and `PUT /home-assistant/admin/exposure` (owner); `GET /admin/people` and `GET /admin/content/agendas/_environment` (owner and admin); `GET /admin/recording/overview` answers 404 |
| A paired screen or background service is refused on a route at its router's root, though its list names the route. | `POST /client-log` from every paired screen and the playback hub |

## Checks that do not run yet

- **The `api-contracts` job in CI is off.** `.github/workflows/architecture.yml` skips it until the repository variable `DAYSIDE_IAM_CONTRACTS` is `1`, and it has never run. Until it does, nothing stops a route from merging without a declaration, and `npm run access:differential`, a step of that job, runs only by hand.
- **The inventory behind the published counts is a capture older than the contracts it was compared with.** A fresh capture needs the installed rehearsal. Routes added since then show in a local `npm run api:contracts:check` as declarations with no mounted route until the inventory is recaptured.
- **`unchecked.undeclared` in the access model is always `null`.** Routes missing from the contracts are measured by the contract check, not while the server runs.

## Not measured

- School routes answer 403 to every caller in the disposable installation, on both stacks, so the school service has no judged read or write of its own in the differential measurement. The cause is not known.
- No route whose proof only its handler checks could be sent with invented data.
- Speech and the agenda rules check answer 503 in the disposable installation.
- An installation with two households cannot run on today's checks, so the judge was never measured there.

## Not in the Access view

| Missing | Where it is done instead |
| --- | --- |
| Changing a shared screen's areas | Where the screen is paired; the screen's page shows them read-only |
| Access panels on a member's or a device's own Admin page | The person's and the screen's page in the Access view |
| A role's content limits and whole-service selections | The role editors at `/admin/household/access`, with scoped sign-in; the Access view keeps them untouched |
| Creating or renaming a policy group | The policy operations (`saveGroup`); the view shows a group's role, lets a person leave it and takes a role from it |
| A background service's call list, and issuing service keys | Code, and the [workload routes](administration.md#policy-operations) |
| Sending a live request from an API's page | The API Explorer, linked from the page where the catalog is installed |
| Assigning a permission bound to one device | Possible once its contract is installed |
| An administrator's own roles | Another administrator |

## Limits of the refusals report

- A caller's or a route's "last seen" is computed from the 500 most frequent kinds.
- Leaving a group sends the group as the policy read lists it, which leaves out ids no longer on the member list. The preview names everyone removed.
- The claimed device name, the page that asked and a live topic's name are labels the request chooses, so a caller that varies them can fill the list of 2,000 kinds.
