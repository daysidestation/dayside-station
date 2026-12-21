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

## Card enrollment

Enrollment is opt-in for the primary household. It requires the [installed device contracts](../iam/api-contracts.md#deployment-settings) and an enrolled `phone-inbox` credential bound to a current adult admin or owner. Set `otp_admin: true` on that phone in `devices.yml`. Give its credential a resource grant for `otp.cards.enroll` on that device. Grant that same action on the device to both the phone and its owner in household IAM policy. No role grants it by default. The phone owner must have confirmed its active biometric-per-use key.

Use direct HTTPS or set `DAYSIDE_OTP_TLS_PROXY_IP` to the exact socket peer of a dedicated HTTPS terminator. The terminator must replace `X-Forwarded-Proto` and prevent direct traffic from sharing its source address. Disable all request and response body capture, caching and automatic retries on this route, including in the proxy.

The server supports the YAML and encrypted YAML secrets providers. It checks for concurrent changes, then atomically writes the private `otp` document before making the new credential available. Use a single server for each flow and avoid external file edits during enrollment. Infisical and its overlay currently refuse enrollment because they lack a conditional durable write. Existing verification is unchanged.

An enrolled client sends JSON by HTTPS POST to `/api/v1/device/:deviceId/otp/enroll` with the device bearer token and `X-Dayside-Device: fleet:<deviceId>`.

1. Send `{op: "options"}` and choose one of the returned `owners` explicitly. The server offers active household users and roles from the effective OTP policy.
2. Send `{op: "issue", owner: {type, id}, requestId}` with a new UUID. Sign the 428 challenge with the biometric key using context `otp:enroll`, subject `issue:<type>:<id>:<requestId>` and no decision. Submit the same request with the proof once.
3. Program the card using the returned Base32 secret and settings (SHA1, six digits, 30 seconds). The secret cannot be retrieved again. Discard it immediately after writing. If the response is lost, start over with a new request and signature. On write failure or cancellation send `{op: "cancel", enrollmentId}`.
4. Send `{op: "confirm", enrollmentId, code}` with the six digits displayed on the card. Three wrong attempts or 180 seconds end the enrollment. A 422 response reports `attemptsRemaining`. Success consumes the confirmation time step permanently. Wait for the next code before unlocking.

If confirmation returns HTTP 500 with `COMMIT_UNCERTAIN`, the new credential is visible but the server could not confirm that the change will survive a crash. Keep the card secure and do not retry. Have an administrator verify the private credential list before enrolling another card. A failure before replacement leaves the previous document intact and returns HTTP 503.

Scanning a card or mapping an [NFC tag](../nfc/README.md) confers no OTP authority. The server verifies possession of the generated secret through the code. It cannot attest which physical card received it.

## Piano Games

The piano submits six digits to `POST /api/v1/state-gates/parent-unlock` for the selected profile and the Games area. A valid shared app code or eligible personal card code can grant `piano.parent-games` once the server runs the scoped verifier. A server loading only `tablet_totp_secret` accepts the legacy code alone. Test a fresh code after enrollment. A [phone shortcut](../nfc/README.md#otp-cards) is optional and cannot grant Games access.

## Personal credentials from user auth

With a file-backed user secrets provider, a household member's private `users/<username>/auth/otp.yml` may also supply a `credentials` list. Each entry has a globally unique credential ID, `kind`, `enabled` and a private Base32 `secret`. Omit `owner`. The verifier derives the user from the household roster and the file location. Entries that supply their own owner are ignored. Shared role credentials belong in household auth.

For a card programmed with an external writer, stage the entry disabled. Program SHA-1 with six digits and a 30-second interval. Verify the displayed code against the staged secret before enabling the entry. Save the matched 30-second Unix time step as `enrollmentStep` alongside `enabled: true`. The verifier rejects cards without a recorded confirmation step and rejects codes from that step or earlier. Protect the file and its synchronized copies as credentials. Anyone with the seed can generate codes.

## Card assignments

Authorized phones use the enrollment endpoint with `op: assignments` to list verified cards, current assignees and active household choices. An `assign` request carries the card ID, revision, owners and request UUID. A single-use `otp:assign` biometric proof binds the exact edit. A stale revision requires a reload.

The server stores assignments separately in private household `otp-assignments` metadata. It binds an assignment to the original credential source and enrollment. Replacing its secret requires a fresh assignment. No seed is copied. The file provider supports conditional metadata writes. The Infisical overlay supports this only when the assignment service is local and unmapped. The same device and IAM requirements as [card enrollment](#card-enrollment) apply.

A single user proves personal authority. A shared card attributes no individual actor and requires the selected profile to be assigned and every assignee to qualify. A configured role stands alone. This policy governs the six-digit check. [Phone shortcuts](../nfc/README.md#change-who-can-use-a-card) have no authentication authority.

## Phone approval for tablet exit

In the private `household/state-gates/approvals.yml`, clone the `parent.presence` entry
under `request_types` as `tablet.escape`. Give it a label such as “Exit to Android”.
List the tablet device IDs in `requesters` and eligible parent IDs in `subjects`.
Set `approvers: subject`, `tier: high`, `grant: handoff`, `entitlement: tablet.escape`,
`expires_after: PT2M` (120 seconds) and `on_expiry: deny`. Omit `claim_type`.
The existing Approvals notifier requires `push-android` delivery. Configure that
transport on each parent's phone. The notifier sets this requirement automatically.
The tablet offers parents whose eligible phone has a fresh push connection.

The phone asks to exit on the named tablet for five minutes. At decision time the
server rechecks parent membership, device ownership and the confirmed per-use
biometric key that signed the response. Only the requesting tablet can collect
the decision, once, within the original two-minute window. Cancellation and
server restart discard uncollected decisions.
