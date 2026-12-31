# Directing a demo from a real house

**Status: proposed. Nothing on this page is built.** It is for the access review and for the owner's decision.

A parent opens **Admin > Director** in their own house and plays the scenes of a separate [demo household](../../configuration/demo/README.md): set the scene, begin, next, stop, again from the top. The demo is its own server at its own HTTPS address. A house without a demo has no Director, and its addresses answer 404, as now.

Lending a house screen to the demo is a second step. **The present kiosk software cannot do it safely**, see [Lending a screen](#lending-a-screen).

## What the owner would agree to

Pairing the real house with a demo is the owner's decision. In plain words:

- The house's server may ask the demo's server a fixed list of things, for 30 days. Then it needs a new code.
- Whoever may use the Director in the house can replace the whole demo household. What visitors added to the demo is then gone.
- The demo learns that a house is connected, from which network address, and which scenes it plays. It gets no name, account or data of the house.
- Text the demo sends is shown in the house's Admin.
- The house has to use household sign-in with [enforcement](../iam/enforcement.md) on. Without it, a house trusts every device on its network, and that would include the demo's server.
- Either side can end it at any time.
- No screen is lent by this. That would be asked separately.

## 1. Who approves, and the code

| | On the demo | In the house |
| --- | --- | --- |
| Does | Makes a code, shown once | Enters the code for a destination |
| Role | Owner or admin, signed in as a person | Owner or admin, signed in as a person |
| Recent sign-in | Yes, see the open question below | Yes: passkey or authenticator, in the last five minutes |

- **Role.** The check is the one that guards other credentials, in [`workloads.mjs`](../../../__backend/src/5_composition/access/workloads.mjs): an account, a current session, and `owner` or `admin` in this household. Other roles that may use the Director cannot pair. Being on the house network is not enough.
- **Recent sign-in** uses [`requireRecentProof`](../../../__capabilities/iam/server/application/RecentProof.mjs), as Admin's access pages do. It is needed to make a code, to enter one, and to lend a screen. Set, begin, next, stop, again and ending a pairing do not need it.
- **Destination.** The browser sends the id of a destination, never an address. The owner writes the address by hand in `household/auth/demo-director.yml`. Admin's file editor cannot open that folder ([`YamlAdminConfigStore.mjs`](../../../__backend/src/1_adapters/persistence/yaml/YamlAdminConfigStore.mjs), `MASKED_DIRECTORIES`). Only an `https` origin is accepted.
- **The code** follows [`YamlPairingStore.mjs`](../../../__capabilities/home-assistant-bridge/server/adapters/YamlPairingStore.mjs): eight characters without look-alikes, from `node:crypto`, valid ten minutes, used once, stored as a hash. It travels in a request body, never in an address, and no log line has it.

| Code is | Result |
| --- | --- |
| Expired, used, wrong, or there is none | The same answer for all four: 401, "This code does not work. Make a new one on the demo." |
| Guessed at | Five wrong tries in total destroy it, from whatever address they come. The count is stored, so a restart does not reset it. The Home Assistant limit counts per address, which can be forged, so it is not enough here. |
| Replaced | A new code ends the one before. |

A demo has one pairing at a time. A new one replaces the old. If the answer to a correct code is lost, the demo lists a pairing nobody holds the key to. The next pairing replaces it.

**Open question for the access team.** A demo has only password sign-in: a retake refuses a household with separate accounts ([`retakeFolder.mjs`](../../../tools/config/demo/retakeFolder.mjs), `checkAccounts`), and the recent-sign-in check accepts only a passkey or an authenticator. So the check cannot pass on the demo. Proposal: the demo asks for a password sign-in less than five minutes old, read from the session's `createdAt`. It protects made-up data only, and the house's side keeps the full check. The other way is to teach the retake to keep separate accounts first.

## 2. What may be asked, and in which direction

The house asks and the demo answers. This is the whole list:

| House asks | The demo does |
| --- | --- |
| `pair` | Exchanges a code for the credential |
| `moments`, `status`, `scenes` | Lists them, says how the last start went, and whether a scene is ready |
| `start` | Sets a moment or a scene. Again from the top is the same request |
| `begin`, `next`, `stop` | Plays the scene |
| `unpair` | Forgets the house |

The house has one method per row, each with a fixed path and fixed fields. There is no "forward this" method, so another path cannot be reached. The demo's other virtual-device controls are not on the list. The demo checks the credential on each of these routes and accepts it on no others, as [`homeAssistantRouter.mjs`](../../../__capabilities/home-assistant-bridge/server/api/homeAssistantRouter.mjs) does.

**The demo asks the house for nothing, by construction:**

1. The house opens every connection. The demo gets no address to call, and its code has no client for a house.
2. The demo holds no credential the house accepts. It keeps a fingerprint, and no house route takes this kind of credential.
3. The two sides cannot be in one server. The demo's marker file decides ([`isDemoHousehold`](../../../__backend/src/0_system/config/demoHousehold.mjs)): with it, only the answering side is mounted; without it, only the asking side. A house therefore never runs a scene itself.
4. **This is the part that needs a condition.** With enforcement off, a house gives the administrator role to any caller with a private network address ([`networkTrustResolver.mjs`](../../../__backend/src/4_api/middleware/networkTrustResolver.mjs)). A demo server on the same network would need no credential. So the house offers pairing only while enforcement is on, and stops using the link if it is turned off. We also recommend a network rule that keeps the demo's container from opening connections to the house.

**Test `the pairing credential opens nothing in the house`:** takes every operation the house declares in its [API contracts](../api/README.md#inventory-and-verification), and calls each with the real pairing credential as a bearer, as a session cookie and as a device token, from a private and from a public address. It expects a refusal every time, the same as with no credential at all. A public route has to answer exactly as it does to a stranger. A second test runs a full scene against a demo whose outgoing connections are recorded, and expects none.

## 3. What each side keeps

| | House | Demo |
| --- | --- | --- |
| What | The credential, the destination id, when it was made and when it ends | A SHA-256 fingerprint of the credential, a random id, when it was made, when it ends, when last used |
| Where | `household/auth/demo-director-link.yml`, through `setHouseholdAuth` in [`ConfigService.mjs`](../../../__backend/src/0_system/config/ConfigService.mjs), so an encrypted store encrypts it | A file in the folder that stays in place when the household is replaced (`STAYS` in `retakeFolder.mjs`) |
| Form | Readable by the server, because it has to send it. Owner-only file, never in an answer | Hashed. Owner-only file |

- The credential is 32 random bytes from `node:crypto`. It is compared with `timingSafeEqual`.
- The demo's record is not carried from household to household. A copy made while a new household is prepared could bring back a pairing that was ended meanwhile.
- **It lives 30 days and is not renewed.** Renewing without a person would extend it with no recent sign-in. After 30 days the page says so and asks for a new code.
- Both files hold ids and times only. No names.

## 4. Ending it

Owner or admin, on either side, with no recent sign-in.

| | Ended in the house | Ended on the demo |
| --- | --- | --- |
| First | The house deletes its credential and drops requests under way | The demo deletes the fingerprint |
| Then | It tells the demo, once | The house's next request gets 401. It deletes its credential and says "The demo ended this pairing" |
| Other side cannot be reached | The pairing is over all the same, because nobody holds the credential. The page says: "The demo could not be told. It still lists this house until (date). You can remove it there." | Nothing to tell. The house finds out with its next request |

**A request under way.** The demo checks the credential when a request arrives and again just before it acts, as [`createAdminRecheck`](../../../__backend/src/5_composition/starterLibrary.mjs) does. A start that has begun goes on to its end, because half a new household is worse. A running scene goes on too and can be stopped on the demo's own page. When the house dropped a request, the page says that the demo may or may not have done it.

## 5. What comes back into the house

Moments, how the last start went, scenes with their cues, whether each is ready, and the pairing's own dates. The house keeps these in memory only.

**Every answer is untrusted.** The reader follows [`serviceRequest.mjs`](../../../__backend/src/1_adapters/setup/serviceRequest.mjs):

- No redirects, JSON only, 256 KB at most, 8 seconds at most. The demo's own error text is never passed on.
- The house copies known fields into a new object and refuses the answer if one is missing or has the wrong type. Unknown fields are dropped. Lists hold 50 entries at most, a title 120 characters and other texts 500. Control characters are removed.
- The page shows it as React text. No HTML and no links: the address of a page for a scene is text to type on the demo's screen. The house's page therefore opens no windows. It shows a person's name without a picture, because a picture would be looked up among the house's own people.
- **Ready** appears only when the demo says it for this scene, in an answer less than six seconds old from the current pairing. "The demo does not answer", "This is from (time)" and "The pairing has ended" are separate messages.
- **Two tabs.** A start names the last start its page saw, and a cue names its run and step. If the demo has moved on, it answers 409 and the page reads again. A cue is already given only once ([`VirtualHardware.mjs`](../../../__backend/src/3_applications/virtual-hardware/VirtualHardware.mjs), `next`).

**Nothing from the demo is written into the house's data, apart from the pairing and, later, the screen assignment.** The test `directing a demo leaves the house's data as it was` takes a hash of every file in the house's data folder, then pairs, plays a full scene, lets the demo fail in the middle, plays again and ends the pairing. It compares every file, by name play history, coins, school credit and notifications. Only the link file may differ, and later the assignment file. It also records the house's live messages and sent notifications, and expects none. Sign-in is a stand-in in this test, because a real session updates its own "last seen".

## 6. Operations and permissions

House and demo use the same page component and the same addresses. In the demo they act, in the house they ask. All of these are under `/api/v1/admin/director`, declared `installed: when-configured`.

| Operation | Permission | Who |
| --- | --- | --- |
| `GET moments`, `GET status` (exist); `GET scenes`, `GET link` (new) | `admin.director.read` (exists) | As the present Director |
| `POST start` (exists); `POST begin`, `next`, `stop` (new) | `admin.director.write` (exists) | As the present Director |
| `POST link/code` (demo only), `POST link` (house only) | `admin.director.link.grant` (new) | Owner, admin |
| `POST link/end` | `admin.director.link.end` (new) | Owner, admin |
| `POST screens/:id/lend` (not before the kiosk can) | `admin.director.screen.grant` (new) | Owner, admin |
| `GET screens`, `POST screens/:id/return` (same) | `admin.director.read`, `admin.director.write` | As the present Director |

The word `grant` in an id already makes [`strongSignIn.mjs`](../../../__backend/src/5_composition/access/strongSignIn.mjs) ask for a sign-in from the last five minutes. All new permissions are sensitive, so their default roles are empty and an administrator grants them. The handler checks owner or admin again.

On the demo, for the paired house only, under `/api/v1/demo-direction`:

| Operation | Permission | Who |
| --- | --- | --- |
| `GET moments`, `status`, `scenes` | `demo-direction.read` (new) | The pairing credential, no role |
| `POST start`, `begin`, `next`, `stop`, `unpair` | `demo-direction.write` (new) | The pairing credential, no role |
| `POST pair` | `demo-direction.write` | The code, no role |

These follow `home-assistant.read` and `home-assistant.write` in the [bridge's contract](../../../__capabilities/home-assistant-bridge/api.contract.yml): a service caller, no default role, and a saved grant does not open them. Each `GET` also has its `HEAD`.

**Live topics:** none added. The page reads every two seconds, as the demo's Director does now. Lending would only listen, inside the server, to `doorbell`, `fitness.emergency.ceremony`, `fitness.emergency.locked` and the shutdown state.

## Lending a screen

The demo's page would run in the house's kiosk window. What the present software guarantees:

| The demo's page must not | Guaranteed? | Why |
| --- | --- | --- |
| Carry the house's cookies | **No** | The sign-in cookie names no domain ([`auth.mjs`](../../../__backend/src/4_api/v1/routers/auth.mjs)), so it is not sent to the demo, and a page cannot read it. But the kiosk has one cookie store for every page: `KioskSession.java` uses the shared `CookieManager` and no separate profile. A request from the demo's page to the house can carry the house's cookie. |
| Carry the screen's pairing | **Yes for a browser pairing** | The key is in the house address's own browser storage and cannot be copied out ([`stationSession.js`](../../../frontend/src/modules/Station/stationSession.js)). A kiosk built for one station address refuses every other address (`KioskSession.java`, `requireHttp`), so it cannot be lent at all. |
| Reach the native bridge | **Yes, by settings** | The bridge is injected only into `webview.bridgeOrigins`, or the start page's address when that is empty, and each call needs a token and an allowed main page (`KioskSession.java` `buildWebView`, `BridgeDispatcher.java`, `BridgeDispatcherTest.java`). The demo may be added to `webview.allowedOrigins` and never to `bridgeOrigins`. The control port needs its own token, and the microphone checks the page's address (`MicOriginRule.java`). Not yet tried on a device. |
| Call the house's API | **No** | The house refuses another site's fetches, frames and sockets ([`crossSiteGuard.mjs`](../../../__backend/src/0_system/http/middleware/crossSiteGuard.mjs)). It lets a whole-page navigation through, also to `/api`, and does not see the difference on an old WebView that sends no `Sec-Fetch-Site`. The kiosk always allows the start page's address (`NavigationPolicy.java`). So the demo's page can send the screen to any house address, with the house's cookie. |

The Java files are in [`webview-host`](../../../__capabilities/screen-host/android/webview-host/payload/src/main/java/dev/daysidestation/dayside/cap/webviewhost).

**So lending is not possible yet.** The Android kiosk lacks:

1. A separate browser profile for a loan, with its own cookies, storage and service workers, emptied afterwards. The app is built against `androidx.webkit` 1.6.1. Whether a newer one on these tablets offers profiles has to be checked.
2. A loan mode in which the main page may go to the demo's address only. The house's address stays shut until the loan ends.
3. A loan the tablet itself keeps, with an id, an end time and the page to go back to. A restart, a retry, Home, Back and a lost window all have to respect it. Today each of them can open the house's start page.
4. A neutral page of its own, and a way for the house to ask for it.

Three things are missing elsewhere. Only the piano tablet has a rule for "in use" ([`kiosk-idle-check.mjs`](../../../__app_modules/learning/piano/server/composition/kiosk-idle-check.mjs)), and a screen that cannot be judged has to be refused. The doorbell and the gym's emergency lock are shown by the house's own page, which is gone during a loan. The [Linux terminal](../../../__platforms/linux/terminal/README.md) opens its start address only, keeps one profile, and has no network control, so it cannot be lent.

What works already: `POST /kiosk/load` gives each load an id, and `GET /kiosk/status` reports that id with the address, whether it loaded, and whether the kiosk is in front. That is enough to say "arrived" truthfully. `queued: true` is not an arrival.

### The rules for a loan

- One named screen from the private settings, with an end time of two hours at most. One loan per screen, stored before the screen is switched, following [`PianoScreenHoldStore.mjs`](../../../__backend/src/1_adapters/devices/PianoScreenHoldStore.mjs).
- Refused while the screen is in use, or when nobody can tell, and during an emergency lock or a shutdown.
- A doorbell, an emergency lock or a shutdown ends the loan at once and brings the house's page back. A scene never delays them.
- **Return** works without a recent sign-in, and also when the pairing has ended.

| What stops | Today | With the four parts above |
| --- | --- | --- |
| The demo | The last picture stays. If the page is loaded again and fails three times, the kiosk opens the house's page | The house notices, asks for the neutral page and offers Return |
| The house's server | Nobody can bring the screen back until the server runs again | The tablet ends the loan at the end time by its own clock. After a restart the server reads its record and asks the tablet |
| Both | The last picture stays. A restarted tablet tries the house's page | The tablet ends the loan at the end time and tries the house's page until it answers |

**Question for the owner: what should a lent screen do at its end time, and after a failure?** The first idea was that a screen never comes back by itself. An end time changes that. We propose:

- **At the end time: back to the house, by itself.** The time was chosen by a person and shown on the Director's page. A kitchen or piano screen that stays dark until somebody remembers it is worse than a scene cut short. The Director warns five minutes before and offers more time.
- **After a failure: a neutral page** that says "This screen is lent to the demo until (time)", and the house's page at the end time. A sudden switch could put the family's real page in front of a camera.

The other choice is the neutral page in both cases, until somebody presses Return.

## 7. What is left out of the older design

| Left out | Why |
| --- | --- |
| A broker and a private network between the two servers | It assumed a demo with no address of its own. The demo now has one, with HTTPS |
| Pause, resume, retake and one's own moment files with revisions | The demo now has scenes with cues, and again from the top makes a whole new household |
| Separate operator, controller, device and presentation credentials | There is one link, so one credential. A screen gets none |
| A one-use launch link that opens a moment | The house starts moments through the link. Nothing secret goes into an address |
| Moving a real sensor or a filming take into a scene | Scenes use virtual devices only. A start is still refused while a take is open |
| Opening the scene's pages from the house | Text from the demo is never a link |

Kept: a destination that only the private settings can name, one-use codes, no forwarding, no redirects, no "ready" on a queued command, one assignment per screen that survives a restart, and an audit trail of ids and times.
