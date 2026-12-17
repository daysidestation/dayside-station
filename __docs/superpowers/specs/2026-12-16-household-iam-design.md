# Household identity, IAM and authorization in Dayside Station

Design for review, 16 December 2026. The agreed direction includes a single IAM capability for authentication and access management, independent policy evaluators, safe live rollback and separate emergency recovery. Detailed migration and operational defaults below are proposals.

## Purpose and constraints

One installation hosts exactly one primary household and zero or more independent secondary households. The primary household sponsors system services and supplies named installation administrators. Its family roster stays meaningful even if it sponsors a hundred independent users. A one-person household needs no devices. Wi-Fi and billing confer no membership or data access. Ordinary shared screens must work without interactive adult sign-in. Preserve existing sign-ins where ownership is provable. Preserve a one-change rollback without a process restart.

The separation applies to application access. It cannot protect plaintext from someone with unrestricted server storage access. Billing automation, an external identity provider, an infrastructure migration and custom role creation are outside this design.

## Approaches

Extending the existing single-household middleware would ship individual checks quickly but duplicate policy and preserve implicit identity assumptions. An external engine would add a deployment dependency without resolving resource ownership. The selected approach is centralized coordination in Dayside with independent evaluators. Migrate one working path at a time using the current services and public capability boundaries. This keeps household workflows available and avoids reimplementing State Gates inside IAM.

## Ownership and interaction

- Expand `__capabilities/household-identity` to own the household registry, immutable person IDs, one home membership per person, guest seats and explicitly scoped participation elsewhere. Participation grants specify host, person, activities, resources and expiry or ongoing status. Revocation removes future access. It never adds the participant to the host roster.
- Create `__capabilities/iam` for accounts, credential verification, sign-in, session issuance and revocation, recovery, roles, grants and the access evaluator. Keep authentication within IAM. Retain secret storage and encryption in backend infrastructure. Map verified external identities by provider, issuer or bot, and stable subject. Reject ambiguous links.
- Create `__capabilities/authorization` to coordinate checks across applications and transports. It owns evaluator contracts, decision composition and audit emission. The backend composition root registers providers through public entry points. Application modules declare operations. Capabilities never import application internals. Use the standard server domain, application, adapters, API, composition and public entry layout.
- The trusted operation registry specifies action, resource resolver, context, allowed caller kinds, proof, data projection or effect target, and required evaluators. Clients cannot omit required checks. Resolve home, acting household and resource owner separately. For cross-household operations require an explicit share or participation grant scoped to that resource and recipient. Check every read and write at the server boundary, including background jobs, Telegram, socket delivery and retained messages. A UI gate only improves presentation.
- Evaluate mandatory boundaries, then IAM. Invoke additional checks only for applicable operations. A missing required evaluator makes the operation unavailable. A denial wins over challenge. A challenge causes no effect until verified and reevaluated. Recheck current session, membership and policy revisions immediately before execution. Constrain reads to the authorized projection. Invalidate pending permissions and subscriptions on revocation.

## Roles, exceptions and data

Use named installation owner and administrator assignments limited to eligible primary adults. Household owner, administrator, guardian and member are distinct from age. A guardian relationship applies only to named dependents. Members cannot elevate their own privileges. Require an eligible successor before removing the last owner. Delegate integration types per household. Installation administrators provision capabilities, choose whether a household can use a shared service or supply its own credentials, and can see operational usage. Household admins manage only their own users, lists, TV menus and delegated integrations. A Plex share grants neither library administration nor access to another household's watch history.

System and household mandatory restrictions always apply. Then use the most specific matching tier in this order: individual, group, role. Deny wins within a tier. No match denies. Access to an app does not imply every action inside it. Keep overrides scoped, attributable and reviewable. No lower tier can override a mandatory boundary.

State Gates owns temporary parent exceptions. IAM checks authority to issue one. Bind it to the dependent, host, action, gate and expiry. Require a reason and record the grant, use, revocation and expiry. It waives only that gate. Content suitability and other conditions still apply. A one-person meal tracker requires neither State Gates nor a household device.

Personal measurements and history follow the person. Hosting households retain the group event and minimal participation record. Use linked records with separate access checks. Ending participation preserves independent history and stops future sharing. Keep guest participation separate from account membership. Shared resource use, curation and administration require different permissions.

## Credential and operational safeguards

Use explicit system, household or user credential lookups. A system bot or AI key may serve an entitled household without exposing the key. Resolve the Telegram sender before any personal action. Never substitute the primary household, its head or a system refresh token for missing personal authorization. Use distinct, scoped service and device identities with rotation and revocation. Bind caches, jobs, files and event streams to stable owner IDs.

Proposed defaults include MFA for privileged administration, recent proof for role changes, sensitive exports and support access, and rate limits on authentication. A named administrator uses an ordinary account for daily work. Support access requires an explicit scoped request, recorded reason, recent proof and a short expiry. Record real and effective actors during impersonation. Prohibit self-issued standing access and secret disclosure. Require independent authorization by the affected adult or their authorized representative before personal data access. Audit privileged grants, changes, decisions, exceptions and recovery without credentials or private payloads. Alert on emergency use and review stale assignments.

Maintain independent installation recovery through a local operator with offline proof and a second factor independent of the ordinary login provider. Permit only time-limited repair of administrator access. Notify administrators, revoke recovery grants after use and rehearse loss of the sole administrator's factor. Recovery grants no household data access.

## Rollout and verification

The December 16 release e38948b8be covers Admin and Finance entry plus invitation issuance and session administration for existing single-household sessions. Its inventory had 53 classified browser entries and 57 outstanding. It is a migration bridge. Its off mode restores previous permissions. It is unsafe as the permanent multi-household fallback. The scoped runtime follows a different branch. Do not mark the remaining work complete on the basis of browser counts.

1. Establish immutable ownership, explicit credential selection and isolated storage before provisioning a secondary household. Map current users and service bindings in a dry run. Hold ambiguous records for resolution without writing or guessing. Ensure all legacy access paths respect isolation, including private-network requests.
2. Preserve one live switch. On enables the candidate policy. Off selects the last verified compatible policy with the same isolation guarantees. Keep session validity, mandatory restrictions, tenant boundaries and revocations outside the switch. Atomically publish versioned snapshots. Missing or invalid snapshots hold affected operations closed. Reevaluate live connections and queued work before further effects. Never undo already committed writes as part of rollback.
3. Reconcile F6 on the Households & Identity list with the actual deployed build. Verify Admin and Finance, then personal apps and messaging, shared kiosks and media, then service and realtime paths. Inventory both browser and server operations. Include explicit public, setup-only, development-only and unavailable classifications. Compare proposed decisions against existing behavior before enabling each group. Keep other groups on verified rules.
4. Rehearse two households with overlapping names, a Telegram-only friend, a visiting participant and an anonymous kiosk. Verify allowed effects and denied requests with no protected reads or writes, including direct API calls, expired exceptions, revoked subscriptions and household switching. Verify the operator can switch on, off and on under load without a restart or broader access. Recheck after restart. Confirm current piano display and refresh behavior. Record build identity and test evidence before retiring older code.

Leave storage schemas, test framework choices, module migration sequence within each group and UI layout to the builder. No additional per-household manual deployment review is proposed.

## Reference

Oracle's [IAM best practices, May 2023, version 2.1](https://docs.oracle.com/en-us/iaas/Content/Resources/Assets/whitepapers/best-practices-for-iam-on-oci.pdf), pages 5–7 and 10–18, inform resource scoping, group permissions, service identities, least privilege, privileged authentication and emergency administration. Dayside's explicit denials and override order are local design choices. OCI uses additive grants. The analogy does not require adopting OCI or creating an identity domain per household.

## Proposed launch rules from the design review

| Actor | Permitted responsibility | Boundary |
|---|---|---|
| Installation owner | Appoint named installation administrators, transfer installation ownership and set provisioning ceilings | No automatic personal record access |
| Installation administrator | Operate shared services, provision households, monitor usage and initiate recovery or support requests | Cannot appoint peers, approve own support requests or change another person's grants |
| Household owner | Appoint household administrators and guardians, approve outgoing shares and transfer ownership | Only inside the household and within installation ceilings |
| Household administrator | Manage ordinary roster entries, lists, menus and delegated integration settings | Cannot grant owner, guardian or peer authority or read personal history by default |
| Guardian | Manage a named dependent's permissions and issue scoped gate exceptions | Personal history requires an explicit domain grant |
| Member, participant or guest | Use entitled functions, own data or a granted activity | No implicit access to other people or household administration |

Bootstrap the first installation owner through local proof and enrollment of a verified primary adult. Preserve the existing owner only after matching account, head and household unambiguously. Provision later households by single-use invitation bound to the intended recipient. A verified Telegram link may establish ordinary personal use. Privileged actions still require stronger enrollment. The installer resolves ownership discrepancies with affected users or guardians through audited relinking. Never silently merge accounts.

An unidentified screen may show only public setup or pairing information. An enrolled station may show the configured shared experience. A tap or card can attribute an ordinary activity, including guest practice. Private history, administration, and exceptional actions require separate verified proof. For a visiting dependent, intersect home and host mandatory restrictions. Only the issuer's authorized guardian or approver can waive an eligible gate in that scope. Both approvals are required when independent gates apply. Hosting alone conveys no guardianship.

First publish a separate verified baseline that preserves today's legitimate household use while removing implicit administrator access and credential fallback. Compare it with the candidate under both allowed and refused workloads. Keep current grants, explicit restrictions, revoked identities, expiration, ownership and mandatory checks live under both versions. Rollback changes evaluator versions only. If an older evaluator cannot represent a current restriction, refuse the affected operation. For a new operation without a safe baseline, off means unavailable. Never reenable the legacy network administrator path. Test that a revocation issued after activation still takes effect after rollback.

## Android device credential lifecycle

Enrollment, rotation, revocation and re-pairing must work without installing an APK, restarting the process or rebooting. Build in device capabilities and public bootstrap configuration only. Keep unique private credentials out of build inputs and artifacts. An existing kiosk whose lifeline accepts a compiled secret needs a one-time shell software migration before it can meet this requirement.

The shell owns durable trust state independently of the replaceable payload. Pair through a single-use claim approved for the target household and station. Generate the station key in Android Keystore and enroll its public key. Use fresh, audience-bound challenges to establish short-lived station sessions. Keep person authentication separate. Give the WebView only its scoped session. Do not expose a generic signing API.

For incoming control, verify controller authority separately from device identity. Both the lifeline and the payload must consult current trust state on each request. Restrict recovery privileges separately. Stage and verify a replacement before an atomic rotation, invalidate existing connections and reject retired credentials immediately on local commit. Require fresh local proof to recover lost trust. Reverting a payload must never revert credentials. Offline devices cannot acknowledge remote changes until reconnected. Mark changes pending until acknowledged and bound offline authority by expiry.
