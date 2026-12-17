# Device authentication

A shared display can call Dayside and also receive commands from Dayside. Each direction has separate credentials. If a device is lost, revoke both kinds of access.

## Display calling Dayside

1. Issue a household device credential with station usage and grants for the intended apps. Redeem the one-time claim within five minutes to register the display's public key.
2. Sign a fresh challenge with the device's private key. The challenge expires after 60 seconds and can be used once. A valid proof creates a five-minute station session.
3. Use the dedicated HTTPS station origin and the `__Host-dayside_station` cookie. The server checks the household, current credential version and revocation on each verification. Rotation invalidates the previous session. Pair the replacement key with the fresh claim.

The [room middleware](../../../__backend/src/4_api/middleware/screenIdentityResolver.mjs) rejects mixed person and station identities. A display needs `room.view` for the specific app. Recording piano, fitness or school activity also requires `activity.record` for that app and a matching origin. A display grant alone cannot assign personal credit or open admin pages.

Legacy unscoped screens may be recognized by a local request with a declared `X-Dayside-Device: fleet:<name>` header. Scoped mode disables that shortcut. Sharing Wi-Fi confers no household membership.

See the [credential registry](../../../__backend/src/3_applications/auth/ServiceCredentialRegistry.mjs) and [pairing, replay and revocation tests](../../../tests/isolated/api/access/iamRollout1.test.mjs).

## Dayside controlling Android

The migrated Android shell and matching payload require a one-time installation. **Routine token rotation needs no APK rebuild or reboot.** Keep secrets on the controller and use an authenticated encrypted tunnel to the device's loopback listeners. The listeners use plain HTTP.

- Use the control token in `X-Dayside-Token` for ordinary requests. Reserve the separate recovery token for the lifeline and privileged routes.
- For initial pairing or expired trust, stage both token hashes over authorized local ADB. For routine rotation, use the current recovery token at `POST /trust/stage`.
- Within five minutes, prove both replacement tokens at `POST /trust/commit`. Staging leaves current access intact. A successful commit closes control WebSockets and starts a 30-day lifetime. Confirm acceptance before discarding the old pair.
- Use `POST /trust/revoke` or the local revoke broadcast to clear trust. An offline device retains authority until expiry or acknowledgment. Server-side station revocation alone cannot invalidate local Android tokens.

Follow the [Android authentication runbook](../android/README.md#authentication) for exact headers, recovery and verification. See the [lifeline handler](../../../_extensions/dayside-android/shell/src/main/java/dev/daysidestation/dayside/shell/ShellServer.java) and [controller tests](../../../__backend/src/1_adapters/devices/DaysideAndroidRestClient.test.mjs).

## The phone before it has a credential

A phone gets its owner's media partition only from a paired credential (`ProvisionActivity`, then `POST /api/v1/device/<id>/offline-binding` with a 24-hour lease). Only a household running scoped authentication can issue that credential. Until a credential is paired, the phone stays on the household's one unpartitioned store (`MediaPartition.unenrolled()`) and keeps sending to home: playback progress, and commands to screens such as play, pause, Move, Fit and Fullscreen. That is how it worked before per-owner binding.

Once a credential is paired, the owner's partition and its lease apply. When the lease lapses the phone stops sending until it is renewed. Forgetting the credential returns the phone to the unpartitioned store. Without this rule, a phone on a household with scoped authentication turned off could send nothing to home: `writesHousehold` was false and every command to a screen was refused on the phone before it was sent (2026-12-16).
