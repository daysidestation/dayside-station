# Identity and access management

**API contracts and enforcement are off by default.** Existing access checks remain active. Every mounted operation is declared: the strict contract check, run by hand on 2026-12-25, found 3,565 mounted operations, 3,565 declarations and no diagnostics, with no allowed gaps (`scripts/access/api-contract-baseline/` holds the 452 reviewed permissions, not exceptions). CI does not run that check yet: the `api-contracts` job in `.github/workflows/architecture.yml` is skipped until the repository variable `DAYSIDE_IAM_CONTRACTS` is `1`. Until then, [reproduce the inventory](api-contracts.md#reproduce-the-inventory) before relying on these figures. Turning enforcement on is a separate decision for each household. See [deployment settings](api-contracts.md#deployment-settings), and use [warning mode](warning-mode.md) first.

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

## Find the right reference

- [API contracts and rollout](api-contracts.md) covers runtime and CI switches, demo constraints, the latest inventory and the contributor checklist.
- [Permission matrix](permission-matrix.md) explains inheritance, service selectors and device restrictions.
- [Test-harness roles](test-harness.md) cover personas, time travel and planted states in installations made of invented data.
- [Household administration](administration.md) covers policy preview, activation and role assignment.
- [The access model](access-model.md) covers the read-only routes that say who can use what, in every mode.
- [Managing household access](household-guide.md) is the step-by-step guide for a household administrator.
- [Content limits](content-limits.md) covers limits on which films, shows and photos a role's holders see.
- [Sharing with people outside the household](../sharing/README.md) covers guests, relays and contributions.
- [Access mode](access-mode.md) is one name, `off`, `warn` or `enforce`, for the warning switch and the pinned release.
- [Warning mode](warning-mode.md) logs what enforcement would refuse, before turning it on.
- [Decision observability](../../runbooks/iam-observability.md) traces a request from authorization to outcome.

- [HTTP enforcement and verification results](enforcement.md) explains how to interpret the inventory and test a route.
- [Devices](devices.md) covers station identity and credential changes.
- [Shared screens](shared-screens.md) covers what an enrolled screen shows with nobody signed in.
- [Live updates](live-updates.md) lists who may hear each live topic.
- [Background services](background-services.md) covers keys for programs that call the station with nobody signed in.
- [CLI and scheduled work](workloads.md) covers non-browser authority.
- [Rollout and rollback runbook](../../runbooks/identity-access-rollout.md) gives commands for operators.
