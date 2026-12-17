# Identity and access management

**Deployment status on December 16, 2026** — Build `984df49375` was serving the single-household browser policy. Scoped multi-household enforcement remains blocked. See [live policy and rollback](browser-policy.md) for the production checks and [enforcement evidence](enforcement.md) for the two-household rehearsal.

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

A child visiting another home keeps their home membership. The design lets the host authorize a particular activity for a limited time. The host keeps the shared event and the child keeps personal credit. A guest seat, participation grant and household membership have different effects. The installed visiting-child scenario still needs verification.

## Where decisions happen

1. [Household identity](../../../__capabilities/household-identity/server/) supplies identity and relationship contracts. Resolve the request's household, the caller's home and the resource owner separately.
2. [IAM](../../../__capabilities/iam/server/) covers authentication and access management together. The backend [AccessService](../../../__backend/src/3_applications/auth/AccessService.mjs) loads current membership and policy for the requested action.
3. [AccessPolicy](../../../__backend/src/2_domains/access/services/AccessPolicy.mjs) checks scope, caller kind, evidence, authority and grants. An app entry grant alone cannot authorize a different action.
4. [Authorization](../../../__capabilities/authorization/server/) coordinates additional evaluators where required. For example, a parent exception can satisfy a particular State Gate. The action still needs IAM permission. A personal meal tracker has no inherent dependency on State Gates.
5. The server checks the authorized data projection or command target at dispatch. A browser menu is only a presentation choice.

## Find the right reference

- [HTTP enforcement and verification results](enforcement.md) explains how to interpret the inventory and test a route.
- [Devices and shared screens](devices.md) covers station identity and credential changes.
- [CLI and scheduled work](workloads.md) covers non-browser authority.
- [Rollout and rollback runbook](../../runbooks/identity-access-rollout.md) gives commands for operators.
- [Household IAM design](../../superpowers/specs/2026-12-16-household-iam-design.md) records the wider model and proposed migration.
