# OTP credentials and role checks

A credential has an **owner** and an **authenticator**. The owner determines whose authority the credential can establish. The authenticator describes where the six-digit code comes from. A gate decides whether that authority is sufficient for the requested operation.

| Owner in this household | Authenticator | What a valid code establishes | Example gate requiring `parent` |
| --- | --- | --- | --- |
| Role `parent` | Shared 1Password item | The configured role, with no named actor | Allowed |
| Role `coach` | Shared 1Password item | The configured role, with no named actor | Denied |
| User | Personal 1Password item | The enrolled user | Requires current parent authority |
| User | Physical OTP card | The enrolled user | Requires current parent authority |
| Role `parent` | Shared physical OTP card | The configured role, with no named actor | Allowed |
| Role `coach` | Shared physical OTP card | The configured role, with no named actor | Denied |

**Example.** Alex uses a personal code to lift Sam’s curfew. Alex is the actor and Sam is the subject. The server checks that Alex is still a parent. With the shared parent code the subject is still Sam, and the actor is unknown. Selecting Alex’s profile by itself proves nothing.

## Which role does the gate require?

The server reads the household’s private `otp-policy` configuration. The role name is data. A role credential proves its own role. A user credential proves a person, then the gate checks current household membership and the configured role rule. Changing the gate requirement cannot change a credential’s owner.

For example, a household could require a coach for the kiosk code path while retaining its old shared code under the original role.

```yaml
requiredRole: coach
legacyRole: parent
roles:
  coach:
    profileRoles: [coach]
    profileTypes: []
  parent:
    profileRoles: [parent, guardian]
    profileTypes: [owner]
```

The [shipped defaults](../../../__capabilities/state-gates/server/adapters/parent-code/otp-policy.json) apply when the household has no policy. Each supplied top-level field replaces its default. Supplying `roles` replaces the whole mapping. The required role must have a rule. A current household member qualifies through a matching profile role or profile type. An invalid policy, malformed credential list or reported secrets provider outage leaves code entry unavailable. Providers without a health signal rely on their configured data.

In that configuration a coach’s personal code and a shared coach code from either an app or a card work. The legacy parent code cannot satisfy the coach requirement. The current integration governs the six-digit code path. The kiosk’s separate rules for which profiles can use Games and who may approve by phone stay in force.

## Where credentials live

The existing `dayside-android` household secret `placeholders.tablet_totp_secret` continues to provide the shared role credential, bound to `legacyRole`. The shipped configuration uses `parent` for both role settings. Keep its current value. Additional credentials belong in the **private** `otp` household auth service under `credentials`. The following illustrates the schema with deliberately invalid secret placeholders. Never put real seeds in source, NFC tag bindings, browser storage, logs or screenshots.

```yaml
credentials:
  - id: shared-coach-card
    owner: { type: role, id: coach }
    kind: card
    enabled: true
    secret: "<unique private Base32 seed for the shared card>"
  - id: alex-app
    owner: { type: user, id: alex }
    kind: app
    enabled: true
    secret: "<unique private Base32 seed for the app>"
  - id: alex-card
    owner: { type: user, id: alex }
    kind: card
    enabled: true
    secret: "<different private Base32 seed for the card>"
```

The list accepts up to 32 entries in addition to the existing shared code. Every entry needs an explicit `enabled` flag. A disabled entry can omit its seed. The ID `tablet_totp_secret` is reserved. A malformed list or duplicate credential IDs or seeds make the code path unavailable.

Choose `kind` and `owner` independently. Either an app or a card may belong to one user or one role in the household. Use a unique, stable credential ID and a separate secret for each authenticator. To retire a lost card, disable its credential. Leave the person’s app and the shared parent credential alone. Removing a person from the required role prevents their personal codes from authorizing new unlocks. A shared code cannot identify a departing member, so rotate it if they had access.

## Verification and boundaries

- The [parent unlock](parent-unlocks.md) pad takes the same six digits for all eligible credentials. The request names the selected subject and kiosk. The server determines who proved authority. The shipped rule accepts an owner profile or a parent or guardian role.
- Codes use SHA-1 with a 30-second period and one step of clock drift either way. The server rejects ambiguous matches. Replay tracking is per credential across kiosks. The wrong-code limit is shared across the household. These in-memory counters reset on server restart.
- An Android tablet checking its local padlock offline still uses its original shared secret. The server does not copy personal seeds onto tablets. Browser sign-in, biometric approvals and garage fingerprint checks keep their existing policies.
- [1Password](https://support.1password.com/one-time-passwords/) and a [Protectimus Slim NFC](https://www.protectimus.com/token/slim/) use different setup tools. Both can generate a code for the same verification flow. Each authenticator needs its own seed under [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238.html#section-3). A Slim NFC holds one seed, so provisioning it can replace a previous setup.

## NFC registration

The [NFC manager](../nfc/README.md) design separates local ISO-DEP detection from credential setup. A card identifier is never an OTP credential. The proposed enrollment flow starts by selecting a user or household role, provisions a dedicated credential, verifies a code from the card and activates the credential only after verification. Scanning a card does not prove a role, authorize a change or register a credential. In-app card provisioning remains future work.
