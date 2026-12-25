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

## Ending it

The device token now opens everything its owner can open, so keep the app file private. For a lost
phone, do both:

- Change the device's token at home. Without this the app signs itself in again.
- End its session in the list of signed-in devices.

Removing `owner:` from the device also stops new sessions.

## Limits

- An emulator running the phone's build is never signed in.
- In a household on scoped sign-in ([IAM](../iam/README.md)) the owner must be an active adult whose account has a
  password. The session is marked as coming from a device, so Admin and anything else that needs a strong sign-in
  still asks for a passkey or a code. A strong session the phone already holds is kept.
- Owners count only in the installation's own household, whose `devices.yml` names them.
- Links that open in another app on the phone, such as Chrome, use that app's own session.
