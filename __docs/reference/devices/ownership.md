# Who a device belongs to

Every device is one of two kinds. The household's `devices.yml` decides which, on the server.

| Kind | `devices.yml` | Examples | Who its pages are signed in as |
|---|---|---|---|
| Owned by a person | `owner: <username>` | A parent's phone | That person, on every page. No sign-in form |
| Owned by the household | no `owner` | TV, piano tablet, game tablet, wall panel | Nobody. It can do what a household screen may do ([shared screens](../iam/shared-screens.md)) |

An app page on an owned device should never show a sign-in form. If one does, it is a fault in the
device's setup or in this page's subject, not a step for the person to do.

## How an owned device signs in

1. The device's build names its person (`identity.user`, the `phone_user` placeholder) and carries the
   device's own token. See [the phone app](../android/phone.md).
2. Before the first page of each app start, the app sends that token to
   `POST /api/v1/auth/device-session` with `X-Dayside-Device: fleet:<id>`, over HTTPS only.
3. The server checks the token for that device and reads `owner:`. It answers with an ordinary session
   cookie for the owner. The name in the build is never trusted: only `devices.yml` decides.
4. Pages learn who that is from `user` in `GET /api/v1/auth/context`, so `getUser()` answers with no
   token in the page.

The first page waits up to 5 seconds for the answer, and only when the app holds no session. A session
that still works is kept. One that was ended is replaced at the next app start.

## Admin has its own lock

Being signed in as the owner does not open Admin. With [IAM](../iam/README.md) enforced, Admin, and Finance where the
house asks for it, also want the owner to unlock the phone: a finger, or the phone's own screen lock. No password.

1. The page asks `POST /api/v1/auth/device-unlock` and gets a challenge for its own session.
2. The phone signs it with its `unlock` key ([device trust](../device-trust/README.md)), which opens Admin and nothing
   else. Anyone who knows the phone's PIN can do this, so the PIN protects Admin too.
3. The page sends the signature as `proof`. That session is unlocked for 15 minutes, and for changes to roles,
   permissions, invitations and exports for 5.

Revoking the phone's key locks Admin again at once. A `409 no_device_lock` means the session is not on an owned device
with a confirmed key; the page then offers a passkey or a code.

Confirm the phone's `unlock` key before IAM is enforced, while Admin still opens without it.

Not finished: the phone app has no `unlock` key yet and cannot sign this challenge.

## Ending it

The device token now opens everything its owner can open, so keep the app file private. For a lost
phone, do both:

- Change the device's token at home. Without this the app signs itself in again.
- End its session in the list of signed-in devices.

Removing `owner:` from the device also stops new sessions.

## Limits

- An emulator running the phone's build is never signed in.
- Links that open in another app on the phone, such as Chrome, use that app's own session.
