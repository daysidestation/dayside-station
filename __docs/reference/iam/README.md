# Identity and access management

See the [API contributor reference](../api/README.md) for permission design, tested examples and the exit checklist.

An installation runs in one of three [access modes](access-mode.md):

| Mode | A request the access rules would refuse |
| --- | --- |
| `off` | [Nobody at home is refused](warning-mode.md#who-may-refuse) for who they are; outside, today's checks answer. Nothing is logged. |
| `warn` | [Nobody at home is refused](warning-mode.md#who-may-refuse) for who they are. Afterwards the access rules judge it, and a [warning](warning-mode.md) says what they would have refused, and for whom. |
| `enforce` | Refused. |

`off` and `warn` are switched from Admin or the command line and take effect without a restart. `enforce` is entered only through the [activation procedure](../../runbooks/identity-access-rollout.md), a separate decision for each household. In every mode the [live browser policy](browser-policy.md), where it is on, keeps Admin, Finance, Instruct, the sessions list and invitation creation to administrators.

Open **Admin → Access → Actions** (`/admin/access/actions`) to find a permission, API or page. Choose a role to see its sources or select a person, screen or service under **Looking at** to check the saved policy. In Warn, existing checks decide requests. See the [household guide](household-guide.md), [access model](access-model.md#actions-in-admin) and [permission matrix](permission-matrix.md).

On every push to `main`, the [Architecture workflow](../../../.github/workflows/architecture.yml) checks all mounted operations against their owners' `api.contract.yml` files and compares warning decisions with enforcement. For current counts and differences, open that run's `api-contract-coverage` artifact. [API contracts](api-contracts.md#verification-at-merge) records the initial measurement, and [what is pending](pending.md) lists what stands between `warn` and `enforce`.

## Household model

The IAM design supports several households on one installation. The primary household administers the installation and sponsors shared services. Each person has one home household, which can consist of just that person. Sharing a server, Wi-Fi network or subscription creates no membership.

For example, a neighbor can use meal tracking through a secondary household. A shared AI service can process the meal using a system credential. The meal belongs to the neighbor. The primary household's roster stays unchanged, and paying for the service gives its administrators no application permission to read the meal.

## Which identity matters?

| Scope | What it controls | Example | What the server must establish |
| --- | --- | --- | --- |
| System | Installation settings and shared service credentials | Provision an integration | Named installation authority and the required proof for that action |
| Household | A household's roster, resources and delegated settings | Edit a TV watchlist | The acting household, local authority and ownership of the list |
| Person | Private records and personal credentials | Record a meal | The verified person who owns the record and the caller's permission to act for them |

A credential answers who can connect to a service. A grant answers who can perform a particular action on a particular resource. A Telegram bot token authenticates the bot. Recording a meal also requires a verified sender link. An ambiguous link must stop the write.

A secondary household administrator may manage their own lists where supported. That role alone cannot change installation integrations. Some existing handlers are still bound to the primary household. Check the specific operation before promising secondary access.

A child visiting another home keeps their home membership. The design lets the host authorize a particular activity for a limited time. The host keeps the shared event and the child keeps personal credit. A guest seat, participation grant and household membership have different effects. The visiting-child rehearsal verified both receipts, rejected a forged reading and prevented duplicate credit.

## Where decisions happen

1. [Household identity](../../../__capabilities/household-identity/server/) supplies identity and relationship contracts. Resolve the request's household, the caller's home and the resource owner separately.
2. [IAM](../../../__capabilities/iam/server/) covers authentication and access management together. The backend [AccessService](../../../__backend/src/3_applications/auth/AccessService.mjs) loads current membership and policy for the requested action.
3. [AccessPolicy](../../../__backend/src/2_domains/access/services/AccessPolicy.mjs) checks scope, caller kind, evidence, authority and grants. An app entry grant alone cannot authorize a different action.
4. [Authorization](../../../__capabilities/authorization/server/) coordinates additional evaluators where required. For example, a parent exception can satisfy a particular State Gate. The action still needs IAM permission. A personal meal tracker has no inherent dependency on State Gates.
5. The server checks the authorized data projection or command target at dispatch. A browser menu is only a presentation choice.

## Starting a game for someone else

A game keeps its progress under the person who plays it, so starting one for another person is a permission. [gamePlayers.mjs](../../../__backend/src/5_composition/modules/gamePlayers.mjs) gives the one answer:

| Who asks | Whose game they may start |
| --- | --- |
| Any member | Their own |
| Scoped sign-in: a guardian | Their own child's or teen's, by the member list. No role stands in for it |
| Without scoped sign-in: `owner` or `parent` on the profile | Any child's or teen's, by the age class of the member list |

With scoped sign-in a parent therefore needs guardianship of each child, stored on the member list as the role `guardian.<child id>`. Household setup and the import of an older household do not create it today, so until it is assigned a parent can start only their own game.

A child or teen starts only their own game, whatever roles they were given. Another adult's game, a sibling's, and the game of a person whose age is unknown are refused. So is every request when either person is no active member, or when the member list cannot be read. When nobody is signed in, a request from home may name any member until the access rules are enforced ([warning mode](warning-mode.md)); from elsewhere, and under Enforce, it is refused. Without scoped sign-in, one member's unreadable profile leaves that member with their own game and changes nothing for the others; the log names them (`games.member_record_unreadable`). The roles are the `games.start-for-member` row of the [role table](permission-matrix.md#checks-that-ask-a-role-directly).

Whoever this rule lets start a child's game, by role or as a guardian, also counts as a parent for play hours, which [do not bind parents](../gaming/arcade-game-sessions.md#before-a-game-starts). With scoped sign-in the member list's `owner` and `parent` roles count for the play hours too, although they start no child's game. A child or teen never counts, and an adult with none of these is bound.

## Find the right reference

Modes and the Admin view:

- [Access mode](access-mode.md) is one name, `off`, `warn` or `enforce`, for the warning switch and the pinned release: warn and enforce side by side, the command, the Admin routes, and how a new check follows the mode.
- [Warning mode](warning-mode.md) covers what `warn` judges against, the log, the report command, and what warnings cannot tell you.
- [Warning coverage](warning-coverage.md) lists the checks that require a separate proof and shows how to verify new permission mappings.
- [The access model](access-model.md) covers the read-only routes that say who can use what, the refusals report, and the Access view's pages.
- [Household administration](administration.md) covers the Access view's editors, policy preview, publishing and history.
- [Managing household access](household-guide.md) is the step-by-step guide for a household administrator.
- [Live browser policy](browser-policy.md) covers the `enabled` switch that guards Admin and Finance in every mode.
- [Enforcement](enforcement.md) covers what `enforce` is made of and the evidence it needs.
- [What is pending](pending.md) lists the open work.

The rules:

- [Permission matrix](permission-matrix.md) explains patterns, inheritance, the built-in roles and device restrictions.
- [Content limits](content-limits.md) covers limits on which films, shows and photos a role's holders see.
- [Shared screens](shared-screens.md) covers what an enrolled screen shows with nobody signed in.
- [Background services](background-services.md) covers keys for programs that call the station with nobody signed in.
- [Live updates](live-updates.md) lists who may hear each live topic.
- [Devices](devices.md) covers station identity and credential changes.
- [CLI and scheduled work](workloads.md) covers non-browser authority.
- [Sharing with people outside the household](../sharing/README.md) covers guests, relays and contributions.

Contracts, tests and operations:

- [API contracts and rollout](api-contracts.md) covers runtime and CI switches, demo constraints, the latest inventory and the contributor checklist.
- [Test-harness roles](test-harness.md) cover personas, time travel and planted states in installations made of invented data.
- [Decision observability](../../runbooks/iam-observability.md) traces a request from authorization to outcome.
- [Candidate checks](../../runbooks/iam-observability.md#collect-evidence-for-a-candidate) collect contract, upgrade, revocation and recovery results for one installed build.
- [Rollout and rollback runbook](../../runbooks/identity-access-rollout.md) gives commands for operators.
