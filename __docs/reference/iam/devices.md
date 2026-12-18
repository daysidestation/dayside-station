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

Before scoped phone UAT, replace older builds with a phone APK built with `phone.bindingRequired: true` under device `defaults`. An unpaired scoped phone blocks shared media, progress and screen commands on every cold start. Forgetting the credential closes the owner partition and leaves the phone blocked across restarts. A legacy build (setting absent or false) uses the shared store before pairing and returns to it after forgetting, including for progress and screen commands.

In either build, a credential at the configured origin requires a valid owner partition and an unexpired server-issued lease on cold start. Pairing obtains the partition through `POST /api/v1/device/<id>/offline-binding`. The lease lasts 24 hours and the phone attempts refresh every six hours. Offline starts retain same-owner downloads within the lease. Expiry blocks protected access and dispatch until renewal. Server-side scope enforcement remains required.

A fleet header labels the client for diagnostics. Only a verified station credential identifies a room station. An unpaired browser on an approved network can read a named static layout listed under its household’s `network_access.views`. The layout supports clock widgets and row or column containers. Sharing omits screen data, app grants, actions, subscriptions, and device controls. Changing the policy revision invalidates the old network evidence.

## Pair a browser screen

Open the named screen on the ordinary room origin. **Pair this screen** opens the same screen on the configured HTTPS station origin. Reserve a separate hostname for station HTTPS traffic across all ports. Host-only cookies are shared by HTTPS services on different ports of the same hostname. Enter the one-use claim issued by a household administrator for this screen. The code expires after five minutes. Cancel to dismiss the form. The ordinary room tab can continue to show its approved layout without pairing.

The browser stores its nonextractable signing key in IndexedDB for this origin, household and screen. The server delivers the short-lived session in an HttpOnly cookie. Keep the same browser profile and allow site storage for the station origin.

For manual acceptance, repeat these steps in Firefox and Brave with separate temporary claims and a normal profile in each browser.

1. Pair a screen and open it in a second tab on the station origin. Verify that the protected screen loads in both tabs.
2. Quit the browser, wait more than five minutes, then restart the same profile. Reopen the screen and confirm that the saved key obtains a new session without asking for another claim.
3. Revoke the test credential, then focus each tab. Verify that protected content closes and enrollment is offered again. Confirm the ordinary room view remains accessible.
