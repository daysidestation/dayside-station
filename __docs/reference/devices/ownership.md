# Who a device belongs to

Every device is one of two kinds. The household's `devices.yml` decides which, on the server.

| Kind | `devices.yml` | Examples | Who its pages are signed in as |
|---|---|---|---|
| Owned by a person | `owner: <username>` | A parent's phone | That person, on every page. No sign-in form |
| Owned by the household | no `owner` | TV, piano tablet, game tablet, wall panel | Nobody. It can do what a household screen may do ([shared screens](../iam/shared-screens.md)) |

An app page on an owned device should never show a sign-in form. If one does, it is a fault in the
device's setup or in this page's subject, not a step for the person to do.

A page whose session ends while it is open stays as it is (`frontend/src/lib/phoneSignIn.js`, for every page inside
`PhoneServiceAuth`):

- A refused read waits while the page asks home, eight times in 95 seconds, whether the app has signed the phone in again.
  The app renews at most once a minute. All refused reads share that one effort. Then they are asked once more, with no reload.
  A refused change is not sent twice; what was typed stays. A change made while the phone is not signed in looks first
  who it is by now. When home does not answer that, the change is not sent and fails like any lost connection.
- Each request of a page in the phone app says whose page it is (`X-Dayside-Person`, the URI-encoded `sub`). When somebody
  else is signed in by then (the app renewed as the owner after a visitor's session ended), home refuses a POST, PUT,
  PATCH or DELETE before anything is done: 409, code `other_person`
  (`__backend/src/4_api/middleware/statedPerson.mjs`). The page starts over and sends nothing more. The header only
  refuses: it signs nobody in and gives no right. A request without it is decided as before.
  With nobody signed in, routes that need a person take the head of household. So the same change is then refused
  with 401, code `signed_out`, unless the page is the head's own (or the request is one of `/api/v1/auth/*`).
- The first press of somebody other than the head of household after their session ended is refused and not sent again by
  itself: they press once more. Two saves nobody presses for are kept and go out once the same person is signed in again:
  the place in what plays (only the last of each title, `recordPlaybackProgress.js`) and a game's save (it stays in its
  journal and goes ahead of the next one, `checkpointSession.js`). Anything else a page saves by itself in that gap is lost,
  and so is a place kept by a page that is closed first, or by one outside `PhoneServiceAuth`, which waits for no renewal.
- A sign-in typed on the phone that is over is dropped on every page, also those without `PhoneServiceAuth`
  (`typedSignInRefused`, asked by `frontend/src/lib/api.mjs`): as a page loads, or at the first request home refuses for it. Where
  the cookie is the same person's the page goes on. Otherwise the page starts over as whoever the cookie says, or as nobody,
  and then sends no name. A sign-in that still works, or that home could not be asked about, stays.
- A request that brings its own `Authorization`, such as Director's play and pause with the take's controller token, is not
  sent as the page's person: it names nobody, and a refusal of it changes nothing about the page's sign-in.
- If nobody is signed in by then, a notice beside the page says "Couldn’t sign this phone in", with **Retry**. Coming
  back to the page tries again too. Closing the app and opening it again asks for a new session with the phone's own
  credential. If home refuses that credential, an administrator pairs the phone again from a trusted computer
  ([Android](../android/README.md#local-provisioning)) or installs a build with a new one.
- The page cannot ask the app to renew now: the bridge has no call for it.
- **Sign in** is in the notice only where somebody had typed a sign-in on that phone, or where the phone has no owner. The
  page asks that once (`GET /api/v1/auth/context?device=<id>` answers `deviceOwned`, never whose, and only at home or to
  somebody signed in; a phone that gets no answer waits as an owned one does). Without an owner it does
  not wait: the notice says "Nobody is signed in on this phone."
- Pages that show a sign-in form in a browser (Notes, Life's Review and Triage, Showtime, Share, a game on its own page)
  show none here. A refused read keeps the page and starts again once the phone is signed in. A refused save says "This phone
  isn’t signed in yet. Try again.", keeps what was typed or chosen, and goes out once more when somebody presses the button
  again. Sign-ins somebody chooses stay: another admin in Showtime, **Switch account** in Health.
- A sign-in somebody typed is kept while it works. When it ran out or was ended, the phone's own takes its place: for the
  same person the page goes on; for another person it starts over, and nothing typed in it is sent.
- A refusal under a session that is good is not about signing in. After a refused change the page looks once, unless it
  knew less than a minute ago, so the first press is told the right reason too. `DaysideAPI` reports it as a 403, so the page says
  "not allowed", with no notice.

## How an owned device signs in

1. The device's build names its person (`identity.user`, the `phone_user` placeholder) and carries the
   device's own token. See [the phone app](../android/phone.md).
2. Before the first page of each app start, the app sends that token to
   `POST /api/v1/auth/device-session` with `X-Dayside-Device: fleet:<id>`, over HTTPS only.
3. The server checks the token for that device and reads `owner:`. It answers with an ordinary session
   cookie for the owner. The name in the build is never trusted: only `devices.yml` decides.
4. Pages learn who that is from `user` in `GET /api/v1/auth/context`, also with scoped sign-in, so `getUser()` answers
   with no token in the page.

The first page waits up to 5 seconds for the answer, and only when the app holds no session. A session
that still works is kept. One that was ended is replaced at the next app start.

The app's own requests from its background part (lists, what is playing, capture, photos) carry the same session cookie
(`OwnerCookie` in core), only to home's own HTTPS address, and a write also names that address as its `Origin`. Requests
in the device's name (commands, keeps, taps, location, keys, the app log) send the device's token and no session. A read
answered `401` gets one new session, at most once a minute, and is asked again; a write is not sent twice. The installed
screens' own downloads (streams, saved music, artwork) get the cookie from the process's cookie handler. Android asks it
about every address, so a redirect away from home carries nothing.

### A computer signs in with its pairing

A person's own computer has no token of its own. It is [paired](../core/prepared-builds.md) as a household screen, and
sends the five-minute session of that pairing to the same address, in place of the device token. The server then reads
`owner:` from the device list, for each request:

- The pairing decides which device it is. A header that names another one gets nothing.
- The device's `type` must be `browser` or `computer`. A paired TV, tablet or wall panel stands in a room for everybody,
  so it signs nobody in even when somebody writes `owner:` in its row.
- `type` and `owner:` are enough to pair it. It needs no `content_control` or `fleet: true`: those list it as a screen to
  play on, which a browser extension is not.
- A program that keeps its own sign-in, such as the Mac app, sends `{"token": true}` and gets the token in the answer
  and no cookie. It keeps the token in the Keychain.

Whoever can use that computer's account can then do what its owner can. Give `owner:` only to a computer one person uses.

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

In the app the page calls `dayside.confirmOwner(json)` with what the first request answered, and hears
`dayside:confirmed` (`OwnerConfirm` in `webview-host`). The app signs only `admin:unlock` for its own device, from the
page that is showing, while the phone is unlocked, and writes the prompt's words itself. With "Fingerprint" switched off
on the phone's Privacy page it asks for the screen lock alone. An app from before this has neither the key nor the call,
and Admin offers a code instead.

## Ending it

The device token now opens everything its owner can open, so keep the app file private.

**A lost phone:** open it in Admin, Household, Devices, and press "Mark as lost"
(`PUT /api/v1/device-trust/devices/<id>/lost`). From that moment:

- its own token gets `403 {"code": "device_lost"}` on every route it uses, and the app wipes what it holds on that
  answer. Only the right token hears it; any other gets the usual refusal;
- its push connection is told `push.refused {code: "device_lost"}` at its next hello and gets no more messages;
- nothing it signs is accepted, and the sessions it opened end.

It stays that way until somebody presses "I found it". Sessions opened before a session carried its device (December
2026) do not end by themselves: end those in the list of signed-in devices.

**What the app does on `device_lost`** (core's `DeviceLost`, `LostDevice` in `webview-host`). Only that code, and only on
a 403 or `push.refused`; any other refusal changes nothing.

- One page covers every window, from the first frame after a restart: "This phone was signed out at home." It takes every
  touch and cannot be screenshotted (`LostCover` in shell-kit). Playback stops.
- The session cookie, the shown notifications, the WebView's cached files, and the copies of photos, song lists and held
  messages are removed.
- The push link closes and the app's calls to home stop. Whatever waits to be uploaded stays, and goes out once the
  phone is found.
- It survives a restart. The app asks home again at each start and when somebody opens it (at most every 30 seconds), so
  after "I found it" opening the app is enough.

It keeps its keys, music and books kept for offline listening, and what a page stored for itself (a game's saves). Home
screen widgets keep their last picture until they next refresh. A phone that is offline has not heard yet, and shows
everything until it does.

**Another owner, or none:** the sessions a device opened end as soon as its row no longer names that person.

**A computer's pairing:** removing it, or pairing another installation under the same name, ends the sessions it opened.
Changing which areas it may show does not.

The server asks all of this each time it reads a session, so it also holds for a change made by the pairing command.

## Limits

- An emulator running the phone's build is never signed in.
- In a household on scoped sign-in ([IAM](../iam/README.md)) the owner must be an active adult whose account has a
  password. The session is marked as coming from a device, so Admin and anything else that needs a strong sign-in
  still asks for the phone's lock, a passkey or a code. A strong session the phone already holds is kept.
- Owners count only in the installation's own household, whose `devices.yml` names them.
- Links that open in another app on the phone, such as Chrome, use that app's own session.
