# Which requests warnings can judge

**Admin → Access → Warnings → Not covered** counts distinct mounted HTTP methods and paths. A route that accepts both a session and a device credential stays on the list while any caller still needs a check that only the handler can make. Expanding the list can show several commands for one path.

The [request comparison](warning-mode.md#what-warnings-cannot-tell-you) counts examples. It can contain many callers for the same operation. A request stopped before the route runs provides no evidence about its permission. A `public` contract describes the outer dispatcher. Some of those handlers still require a session, enrollment, invitation or approval.

## Checks at the route

The disposable installation at `ec6c4f0bc1` reported **12** self-checking methods and paths, **16** command variants and **0** missing rules. Paths below are relative to `/api/v1`. These are the results to expect with the same features installed.

| Method and path | Count | Permission and remaining proof |
|---|---:|---|
| POST `/admin/household/nfc` | 1 | The activated household adapter selects `nfc.household.read`, `nfc.household.map` or `nfc.household.remove` by `body.op`. Both mutations also require read. The preview checks current membership, the Admin door and the administrator role. |
| GET, HEAD, POST `/device/:deviceId/meetings/zoom` | 3 | The account branch checks `device.meetings.read` or `device.meetings.join` and the grant for that exact device. Device callers still need a verified credential and binding. |
| POST `/device/:deviceId/nfc/admin` | 1 | Phone only. The read, map and remove commands use `nfc.tags.*` permissions. The phone must also prove its enrollment, owner and workload binding. |
| POST `/device/station/pair`, `/redeem`, `/challenge`, `/session` under the same prefix | 4 | Device bootstrap. `device.enrollment.write` cannot prove a pairing request, a live one-use claim, possession of a credential or a valid challenge response. |
| GET, HEAD `/fitness/provider/webhook` | 2 | Provider challenge. The handler verifies a provider-specific challenge. Granting `fitness.provider.read` would not prove it. |
| POST `/fitness/provider/webhook` | 1 | Service only. The verified branch also asks for `fitness.webhook`. Enrollment, subscription, owner and event checks still belong to the provider adapter. |

The household NFC route leaves this count only when the adapter is active and every selector and required action matches the installed contract. Filing a review alone supplies no authorization evidence. With this route covered, **11** remain. The meeting account preview covers only one branch, so all three meeting methods stay listed. The judge never activates a pilot, enrolls a device or dispatches a command.

### Checks for the owner to review

- Keep pairing, phone enrollment, provider verification and signed device requests on their real proof paths. A credential or one-time claim cannot be replaced by a role grant. All 12 methods have contract entries. None is open to unrestricted use.
- Two more phone-only operations deserve a separate check on installations that mount them. `POST /device/:deviceId/offline-binding` checks the owner and phone key. `POST /device/:deviceId/offline-progress` checks `media.offline-progress` while its outer contract names `device.offline.write`. The actions have different jobs. Review the latter mapping with the media owner before treating progress as covered. Neither operation appeared in the 12 above.
- For a role assignment target, an authorized administrator can still receive 403 if the requested role has no assignable permissions on this installation. Warnings use the same role resolver, contract selection and mounted-operation filter. An observed permission can establish eligibility. An incomplete survey leaves it unchecked if a missing route could change the answer.
- The comparison contains two member requests to `GET /auth/sessions` that change from 403 to 200. The scoped handler selects the member's own sessions. The legacy browser door requires management access. Confirm the intended visibility before rollout. A matching status alone says nothing about the records returned.

## Public HTTP declarations

The same installation had **91** public HTTP declarations. The following inventory is separate from the Warnings count.

| Class | Count | Operations |
|---|---:|---|
| Public information | 12 | Health probes, ping, build metadata, sign-in context, setup status and supervision bootstrap. |
| Refusal before authentication | 8 | Journalist and nutrition input preflights. The handler rejects them without reading an entry. |
| Handler with an equivalent permission | 4 | Session list (GET and HEAD), session revocation (DELETE) and invitation creation (POST). The judge reuses the handler's resource and action selection. |
| Handler requiring more proof | 3 | Support request, approval and count. These depend on live participants, recent proof and the pending or approved request. |
| Sign-in, setup and personal proof | 19 | Password sign-in (2), setup, claim and invitation tokens (5), own session state (4), device unlock (1), factor ceremonies (4) and credentials typed by a parent (3). |
| Screen approval workflow | 6 | Meeting approval screen discovery, requests, status and cancellation. Access to the workflow grants no meeting authority. |
| Device or service proof | 39 | Calculator relay (20), supervised screen cookie (15), supervision lease and callback (2), device sign-in (1) and recording controller (1). |

For the four account operations the shared [scoped handler](../../../__backend/src/4_api/v1/routers/scopedSessions.mjs) selects `access.sessions.self` when scope is omitted, `access.sessions.manage` for exactly `scope=household`, and `access.invite.manage` for invitation creation. An invalid scope is a bad request. The judge only explains a decision. It cannot enumerate or revoke sessions or issue an invitation.

## What happened to the 229 unchecked requests

The first comparison at `f41d2d65f6` left 229 requests across 63 method and path pairs without a verdict. These are examples from a disposable installation. Several different callers can exercise a single declared permission.

- **School** counts the three requests that gained a supervised kiosk identity in `5287fd0d13`. That left 226 unchecked requests at `ec6c4f0bc1`.
- **New** counts 12 refusals the judge can now explain independently. Ten requests lacked credentials. Two requested an unavailable role. In the disposable comparison only, the judge sees a sample of a failed request after it reaches its guard. Production warnings still sample successes.
- **Refused** counts 155 requests that returned 401 or 403 under both settings. The response can come from an earlier check. Keep each unchecked until the judge can explain the specific decision.
- **Other 4xx** counts 57 requests that the original server stopped for another reason. Of these, four selected an unknown household. The other 53 hit validation, sample data or state requirements. Fix the input or fixture before drawing a conclusion about access.
- **Opens** counts the two member requests for their own sessions described above. Both require the owner's decision.

Of the 229 examples in this table, **214** remain unchecked (the last three columns). The full comparison also includes three requests from the `device-operator` service. The judge and the enforcing stack agree on the fleet list (allow) and the open arcade sessions (refuse). The finance accounts request is refused before the judge runs, so it adds one unchecked request outside the table.

Across **731** requests, **510** decisions agree, **215** requests are unchecked and **6** returned 503 in the disposable installation. An agreement compares the judge's prediction with the enforcing stack. The route can still answer differently in Warn. For example, the open arcade sessions request returns 200 in Warn and 403 with the enforcing stack.

The permission column shows the installed operation or the actions selected by a command. It records what to check even when the request ended before the guard ran. For example, the literal agenda route and the parameterized route share a read permission. A nutrition POST selects the intake permission. Household NFC uses the command in the body. The session examples in this table omit scope.

| Request under `/api/v1` | Permission or selection | First run | School | New | Refused | Other 4xx | Opens |
|---|---|---:|---:|---:|---:|---:|---:|
| `GET /admin/access/catalog` | `admin.enter` | 8 | – | – | 8 | – | – |
| `POST /admin/access/preview` | `access.policy.write` | 3 | – | – | 2 | 1 | – |
| `GET /admin/access/targets` | `admin.enter` | 7 | – | 2 | 5 | – | – |
| `POST /admin/access/workloads/screens` | `installation.workloads.write` | 7 | – | – | 7 | – | – |
| `GET /admin/art/works` | `admin.art.read` | 3 | – | – | 3 | – | – |
| `PATCH /admin/art/works/sample` | `admin.art.write` | 3 | – | – | 2 | 1 | – |
| `GET /admin/content/agendas/_environment` | `admin.content.read` | 3 | – | – | 3 | – | – |
| `POST /admin/content/agendas/sample/rules/check` | `admin.content.write` | 2 | – | – | 2 | – | – |
| `GET /admin/content/lessons` | `admin.content.read` | 3 | – | – | 3 | – | – |
| `POST /admin/content/lessons/cards/print` | `admin.content.write` | 2 | – | – | 2 | – | – |
| `GET /admin/content/lists` | `admin.content.read` | 3 | – | – | 3 | – | – |
| `GET /admin/economy/corrections` | `admin.economy.read` | 3 | – | – | 3 | – | – |
| `POST /admin/economy/integrity` | `admin.economy.write` | 2 | – | – | 2 | – | – |
| `GET /admin/household/devices` | `installation.devices.read` | 5 | – | – | 5 | – | – |
| `POST /admin/household/nfc` | `nfc.household.map`, `nfc.household.read`, `nfc.household.remove` | 3 | – | – | 2 | 1 | – |
| `GET /admin/people` | `admin.people.read` | 12 | – | – | 11 | 1 | – |
| `POST /admin/people/guests` | `admin.people.write` | 3 | – | – | 2 | 1 | – |
| `GET /admin/recording/overview` | `admin.recording.read` | 3 | – | – | 3 | – | – |
| `POST /admin/recording/renew` | `admin.recording.write` | 3 | – | – | 2 | 1 | – |
| `GET /admin/sheet-music` | `admin.sheet-music.read` | 3 | – | – | 3 | – | – |
| `POST /admin/starter-library/packs/sample-pack/disable` | `admin.starter-library.write` | 2 | – | – | 2 | – | – |
| `POST /approvals/requests` | `approvals.write` | 3 | – | – | – | 3 | – |
| `GET /auth/sessions` | `access.sessions.self` | 9 | – | – | 6 | 1 | 2 |
| `GET /automotive/places` | `automotive.read` | 3 | – | – | 3 | – | – |
| `POST /automotive/places` | `automotive.write` | 2 | – | – | 2 | – | – |
| `GET /calendar/events` | `calendar.read` | 1 | – | – | – | 1 | – |
| `POST /content-filter/jobs/claim` | `content-filter.write` | 1 | – | – | – | 1 | – |
| `PUT /device-trust/devices/sample-phone/lost` | `device.trust.write` | 1 | – | 1 | – | – | – |
| `GET /device-trust/keys` | `device.trust.read` | 1 | – | 1 | – | – | – |
| `GET /device/screen-media/mix` | `device.control.read` | 5 | – | – | – | 5 | – |
| `PUT /device/screen-media/mix` | `device.control.write` | 3 | – | – | – | 3 | – |
| `GET /eink/sample-panel/config` | `eink.read` | 1 | – | – | – | 1 | – |
| `POST /emulator/bt/pair` | `emulator.manage.write` | 1 | – | 1 | – | – | – |
| `GET /emulator/effects` | `emulator.manage.read` | 1 | – | 1 | – | – | – |
| `GET /finance/accounts` | `finance.accounts.read` | 17 | – | – | 16 | 1 | – |
| `GET /finance/memos` | `finance.memos.read` | 5 | – | – | 5 | – | – |
| `POST /finance/memos/1` | `finance.memo.write` | 2 | – | – | 2 | – | – |
| `POST /fitness/kiosk_screenshot` | `fitness.operations.write` | 1 | – | – | – | 1 | – |
| `GET /gaming/assets/sample` | `gaming.read` | 8 | – | – | – | 8 | – |
| `POST /gaming/sessions` | `gaming.write` | 3 | – | – | – | 3 | – |
| `GET /home-assistant/admin/exposure` | `admin.home-assistant.read` | 3 | – | – | 3 | – | – |
| `PUT /home-assistant/admin/exposure` | `admin.home-assistant.write` | 2 | – | – | 2 | – | – |
| `POST /home-dashboard/toggle` | `home.control` | 3 | – | – | – | 3 | – |
| `POST /homeline/calls` | `homeline.write` | 3 | – | – | – | 3 | – |
| `POST /livestream/channels` | `livestream.write` | 2 | – | – | – | 2 | – |
| `GET /location/places` | `location.places.read` | 1 | – | 1 | – | – | – |
| `POST /location/places` | `location.places.write` | 1 | – | 1 | – | – | – |
| `POST /newsreporter/sample-paper/run` | `newsreporter.write` | 3 | – | – | – | 3 | – |
| `POST /nutribot/upc` | `nutrition.intake.write` | 3 | – | 1 | 2 | – | – |
| `POST /play/log` | `play.write` | 1 | – | – | – | 1 | – |
| `POST /school/quiz-requests` | `school.participant.write` | 3 | – | – | 3 | – | – |
| `GET /school/reading/session?location=sample` | `school.read` | 2 | – | – | 2 | – | – |
| `GET /school/roster` | `school.read` | 13 | 1 | – | 12 | – | – |
| `GET /school/status-board/day` | `school.read` | 8 | 1 | – | 7 | – | – |
| `GET /school/teacher/day` | `school.teacher.read` | 7 | 1 | – | 6 | – | – |
| `GET /sheets/sample-sheet.pdf` | `sheets.read` | 5 | – | – | – | 5 | – |
| `GET /showrunner` | `showrunner.read` | 3 | – | – | 3 | – | – |
| `POST /showrunner/end` | `showrunner.write` | 2 | – | – | 2 | – | – |
| `GET /supervision/diagnostics` | `supervision.parent.read` | 4 | – | 1 | 3 | – | – |
| `POST /supervision/stop` | `supervision.parent.write` | 2 | – | 1 | 1 | – | – |
| `POST /triage/run` | `triage.write` | 1 | – | 1 | – | – | – |
| `GET /trigger/sample/state/on` | `trigger.read` | 1 | – | – | – | 1 | – |
| `GET /weekly-review/extent` | `weekly-review.read` | 5 | – | – | – | 5 | – |
| **All requests** | | **229** | **3** | **12** | **155** | **57** | **2** |

## Reviewing a new check

1. Inspect the mounted method, path, selectors and caller kinds. Check the actual guard, including any secondary permissions and the resource it resolves.
2. Reuse a pure selector and the installed permission resolver. If the guard needs a signature, a one-time proof or a state change, keep that branch unchecked until an equivalent read-only check exists.
3. Exercise valid and invalid requests for each caller and selector. Cover missing registrations, inactive pilots, cross-household resources and conditional decisions. Give each comparison request its own ID.
4. Run `npm run access:differential` on a disposable installation. Compare the old and new reports by ID, including both response codes and statuses. Remove a reviewed exception only after an independent verdict agrees with enforcement. Rerun with the shorter list and check for new differences, stale exceptions and changes to callers' responses.
