# Device authentication

A shared display can call Dayside and also receive commands from Dayside. Each direction has separate credentials. If a device is lost, revoke both kinds of access.

## Display calling Dayside

1. Issue a household device credential with station usage and grants for the intended apps. Redeem the one-time claim within five minutes to register the display's public key.
2. Sign a fresh challenge with the device's private key. The challenge expires after 60 seconds and can be used once. A valid proof creates a five-minute station session.
3. Use the dedicated HTTPS station origin and the `__Host-dayside_station` cookie. The server checks the household, current credential version and revocation on each verification. Rotation invalidates the previous session. Pair the replacement key with the fresh claim.

The [room middleware](../../../__backend/src/4_api/middleware/screenIdentityResolver.mjs) rejects mixed person and station identities. A display needs `room.view` for the specific app. Recording piano, fitness or school activity also requires `activity.record` for that app and a matching origin. The three `POST /api/v1/{piano,fitness,school}/activity/seat` operations issue temporary seats through that same middleware and are registered against the device-only `activity.record` action. Both grants must target the requested app. Signed reader evidence is checked by the room activity service before personal seats are issued. A display grant alone cannot assign personal credit or open admin pages.

Legacy unscoped screens may be recognized by a local request with a declared `X-Dayside-Device: fleet:<name>` header. Scoped mode disables that shortcut. Sharing Wi-Fi confers no household membership.

See the [credential registry](../../../__backend/src/3_applications/auth/ServiceCredentialRegistry.mjs) and [pairing, replay and revocation tests](../../../tests/isolated/api/access/iamRollout1.test.mjs).

## Dayside controlling Android

The migrated Android shell and matching payload require a one-time installation. **Routine token rotation needs no APK rebuild or reboot.** Keep secrets on the controller and use an authenticated encrypted tunnel to the device's loopback listeners. The listeners use plain HTTP.

- Use the control token in `X-Dayside-Token` for ordinary requests. Reserve the separate recovery token for the lifeline and privileged routes.
- For initial pairing or expired trust, stage both token hashes over authorized local ADB. For routine rotation, use the current recovery token at `POST /trust/stage`; a LAN build also takes a rotation from the network. First pairing and revocation stay local.
- Within five minutes, prove both replacement tokens at `POST /trust/commit`. Staging leaves current access intact. A successful commit closes control WebSockets and starts a 30-day lifetime. Confirm acceptance before discarding the old pair.
- Renew every week from a scheduled job: nothing renews the pair on the device or the server. See [pair and renew](../android/README.md#authentication).
- Use `POST /trust/revoke` or the local revoke broadcast to clear trust. An offline device retains authority until expiry or acknowledgment. Server-side station revocation alone cannot invalidate local Android tokens.

Follow the [Android authentication runbook](../android/README.md#authentication) for exact headers, recovery and verification. See the [lifeline handler](../../../__platforms/android/shell/src/main/java/dev/daysidestation/dayside/shell/ShellServer.java) and [controller tests](../../../__backend/src/1_adapters/devices/DaysideAndroidRestClient.test.mjs).

## A person using a screen as a remote

With enforcement on, someone signed in at `/library` can see the household's screens and
speakers and control them. Their role needs:

| Permission | Allows |
| --- | --- |
| `device.read` | The device list, what is playing, the activity feed |
| `device.write` | Transport, queue, moving playback to another screen |
| `device.control.read` | Volume, sound mix, screen state |
| `device.control.write` | Power, volume, starting something on a screen |

Owners and administrators hold these in the starter policy. Give them to others through
a role. `device.read` includes the device configuration, with network addresses.

What a phone keeps offline is visible and changeable only for an owner or administrator.
A person can never send a device's own reports, such as its presence or activity. Those
need the device's credential.

## What a phone sends by itself

The app asks home for things with no page open. With enforcement on, each request needs one of these:

- **Its own device token**, for what belongs to the phone: commands and their answers, the list of what it keeps, tag
  taps, places, and its logs (`POST /api/v1/client-log`). The route checks the token against the household's entry for
  that device. A wrong token gets 401, and a phone marked lost gets 403 `device_lost`.
- **Its owner's session**, for what the owner sees or does, such as the library, what is playing and games.

A household screen has neither. Its app sends the screen's own pairing with its requests, so they open what the
screen's [areas](shared-screens.md) open, and its logs are filed under the paired name.

A request with only `X-Dayside-Device` names a device and proves nothing. It works until enforcement. Warning mode
reports it as `needs_enrolled_device_or_service`, and stops once the phone shows its token.

## The phone before it has a credential

Before scoped phone UAT, replace older builds with a phone APK built with `phone.bindingRequired: true` under device `defaults`. An unpaired scoped phone blocks shared media, progress and screen commands on every cold start. Forgetting the credential closes the owner partition and leaves the phone blocked across restarts. A legacy build (setting absent or false) uses the shared store before pairing and returns to it after forgetting, including for progress and screen commands.

In either build, a credential at the configured origin requires a valid owner partition and an unexpired server-issued lease on cold start. Pairing obtains the partition through `POST /api/v1/device/<id>/offline-binding`. The lease lasts 30 days, or the `offline_lease_days` set on that phone's entry in `hardware/devices.yml` (one hour to a year; anything else means 30 days). The server reads the setting on each renewal, and the phone attempts refresh every six hours, so a changed setting reaches a phone that is home within six hours. Offline starts retain same-owner downloads within the lease. Expiry blocks protected access and dispatch until renewal. Server-side scope enforcement remains required.

## Tablet escape

The primary household must have the reviewed [device dispatch contracts](api-contracts.md) active. The endpoint fails closed without them. Configure the parent credential and eligible phones in [State Gates](../state-gates/parent-unlocks.md).

1. Add an entry to the household's private `auth/workloads` entries. Give the tablet its own unique `credentialId`, `kind: device`, fleet ID as `id`, `usages: [tablet-escape]` and the active linked owner's `ownerPersonId`.
2. Include a grant with a unique ID, `effect: allow`, `action: tablet.escape.request`, `scope: resource`, `grantee: {kind: device, id: <fleet-id>}` and `resource: {type: device, id: <fleet-id>}`. Activate matching resource grants in household access policy for the device and its owner (`kind: person`, the linked person ID). Give each grant its own ID. The owner binding permits requesting approval. Parent authority is checked separately.
3. Issue the credential through household workload administration with fresh administrator proof. Provision the resulting bearer only in that tablet's secure credential store for the approved HTTPS origin. Never copy a phone token or reuse a station session or remote control secret. Revoke the workload if the tablet is lost.

Send JSON to `POST /api/v1/device/:deviceId/tablet-escape` with `Authorization: Bearer <credential>` and `X-Dayside-Device: fleet:<deviceId>`. Use direct TLS or set `DAYSIDE_OTP_TLS_PROXY_IP` to the trusted peer that replaces `X-Forwarded-Proto` with `https`. Omit Origin and query parameters. Send only `op` and its listed field.

| Operation | Field | Successful HTTP response |
| --- | --- | --- |
| parents | None | `{parents: [{id, name}]}` |
| code | `code` as a string of six ASCII digits | `{ok: true}` or `{ok: false, reason}` |
| ask | `approverId` from parents | `{requestId, expiresAt}` in Unix milliseconds |
| take | `requestId` | `{state}` with pending, approved or closed |
| cancel | `requestId` | `{ok}` |

Only a successful code check or an approved take for the current foreground request permits release. Keep the bearer and code out of logs and saved state. Approvals expire within 120 seconds and can be collected once by the requesting tablet.

## Zoom on a room screen

Enable [IAM contracts](api-contracts.md#deployment-settings) and scoped sessions for the primary household. Zoom can operate before NFC activation. No role receives meeting rights by default.

1. Verify that the approved Android kiosk can open Zoom and allows `us.zoom.videomeetings`. Use a trusted, isolated control network. The server sends the entire invitation, including any passcode, and the control credential over **unencrypted HTTP** to the configured Android endpoint. Keep the feature disabled where others can observe or redirect that traffic.
2. Add the device ID to the existing household Share targets. In the device's `devices.yml` entry, use `content_control.provider: dayside-android`, a stable RFC1918 IPv4 literal for `host`, the configured control port (default 8780), and `auth_ref` pointing at the household Android credentials. Set `content_control.meetings.zoom: true` only after verifying that endpoint.
3. In the household `auth/access` policy's `grants`, activate separate grants for `device.meetings.read` and `device.meetings.join` for each permitted person. Each grant needs a unique ID, `effect: allow`, `scope: resource`, `grantee: {kind: person, id: <person-id>}`, and `resource: {type: device, id: <room-device-id>}`. A current browser session uses those grants.
4. For a phone, also grant both actions to `grantee: {kind: device, id: <phone-id>}` on the **room** in the same policy. Include the two phone grants in the private household `auth/workloads` entry's `grants` before issuing the credential. Use `kind: device`, the phone ID as `id`, a unique `credentialId`, `usages: [phone-inbox]`, and the linked owner's `ownerPersonId`. Preserve its other required grants. Rotation retains existing grants. Provision the issued credential on the phone and in the matching household phone-inbox auth entry. The configured phone owner must match the linked member's storage key.
5. Verify availability with authenticated `GET /api/v1/device/<room-device-id>/meetings/zoom` over HTTPS. A phone supplies its bearer credential and `X-Dayside-Device: fleet:<phone-id>`. Only send a link in the JSON body of a user-confirmed POST. A launch receipt cannot establish admission to the meeting.
6. A browser nobody signed in can ask a parent to open a meeting instead of holding a grant: add the approvals type `meeting.join` ([A browser nobody signed in asks](../state-gates/approvals.md#a-browser-nobody-signed-in-asks-meetingjoin)). It adds no standing grant and does not change the routes above.
