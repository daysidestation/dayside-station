# Parent-locked areas on the shared piano kiosk

Choosing a profile on the piano kiosk is free: anyone can pick anyone, parents included, and
the pick persists like any other. Some *areas* are parent-locked instead. A parent unlocks an
area for whoever is selected, with a shared or personal OTP or by approving on their own
phone, and State Gates decides through entitlements.

| Area | Who it applies to | Entitlement | Gate |
|---|---|---|---|
| `games` | A parent profile's Games (a child's Games stay on schoolwork, `piano.games`) | `piano.parent-games` | `parent.games-unlocked` |
| `curfew` | The evening curfew, for whoever is selected, child or parent | `piano.curfew-lift` | `parent.curfew-lifted` |
| `karaoke` | Karaoke past the household gate (`piano.karaoke`, everyone finished schoolwork), on a parent profile only | `piano.parent-karaoke` | `parent.karaoke-unlocked` |
| `recorder` | Starting a [recording of the room](../piano/room-recordings.md), for whoever is selected, child or parent | `piano.parent-recorder` | `parent.recorder-unlocked` |

Lifting the curfew for a child opens their tiles and cards again; it never bypasses their
schoolwork gate. Karaoke is the one household-wide gate a parent can step past: it normally
opens only when every enrolled learner has finished (`school.all-learners-complete`), which
stays shut on a holiday while any one child still owes scripture. On a parent profile the
closed tile (and the closed Singalong card) offers the parent code, and the unlock opens karaoke
on that kiosk for the unlock's life. The household gate itself is untouched. Everything else on a parent profile (courses, music, sheet music, studio,
composer, playalong, exercises) needs no code.

## The gate

| Piece | Id | Meaning |
|---|---|---|
| Publishers | `parent-code`, `parent-phone` | Made inside State Gates composition; only `ParentUnlocks` holds their principals |
| Claim types | `parent-unlock.games`, `parent-unlock.curfew`, `parent-unlock.karaoke`, `parent-unlock.recorder` | Boolean, subject `learner` (the selected user), period `interval`, accepted from both publishers |
| Period | `parent-unlock:<deviceId>` | One per kiosk, `startsAt: 0, endsAt: null`; the assertion's `validUntil` ends it |
| Gates | `parent.games-unlocked`, `parent.curfew-lifted`, `parent.karaoke-unlocked`, `parent.recorder-unlocked` | `any` of the area's claim from either publisher |
| Entitlements | `piano.parent-games`, `piano.curfew-lift`, `piano.parent-karaoke`, `piano.parent-recorder` | `fail_closed` |

One unlock per kiosk, for one user: a parent's unlock opens `games`, `curfew` and `karaoke`, anyone
else's `curfew` only. `recorder` is asked for by itself and a yes to it opens nothing else. It lasts five minutes, renewed while the kiosk is used, never past an
hour. Lock (`false` on every area, both publishers) comes from the kiosk's Lock button, five
minutes without a touch, key or note, choosing another user, or a new unlock for another user.

## Who proves it

The selected user may be a child, so the proof is about a parent being at the kiosk, not about
the selected profile.

- **The code** can come from an authenticator app or a physical OTP card. Either can
  belong to a user or a household role. A shared code establishes its configured role without naming an actor.
  A personal credential identifies its owner, whose current eligibility the server checks against the required role.
  The claim still carries `parent-code:totp` for the selected subject. See
  [OTP credentials and parent access](otp-credentials.md) for configuration and scope.
  Replay checks are per credential. Three consecutive wrong codes lock every kiosk in the
  household for 30 seconds. Further failures double the delay up to one hour.
- **The phone** names the parent. The kiosk asks a chosen parent (`approverId`); the approvals
  request's subject is that parent, so only they can decide it, with the device-trust biometric
  key, on their own phone (The phone, below: no setup). The request records the kiosk, the selected user and the areas,
  works once and expires with the approval (10 minutes), whether or not the kiosk's pad is still
  open: approving later unlocks that kiosk for the user who asked, and the kiosk picks it up from
  its status. A phone approval also clears the code lockout.
- **The phone is never blocked**: not by the code lockout (that stops digits only), not by an
  outstanding request, not by one that ran out. There is one outstanding ask per parent per
  kiosk. The same ask again is the same request. A pending ask is never re-bound: a different
  user or area withdraws it (approvals `withdraw`, the card is dismissed) and raises a new one,
  at most every 15 s, so switching users cannot spam a phone.
- **The card names who and what**: the request's item is "Unlock Games for Sam on the piano",
  "Open Karaoke for Sam on the piano", "Allow recording the room for Sam on the piano" or "Lift the curfew for Sam on the piano", and a self-approved card shows exactly that.
- **A lockout asks the phones by itself** (a wrong code alone does not): every parent with a
  phone of their own that can approve gets the approval, under the same rules, so a parent need not walk to the piano.
- **A code already used** in its 30 s step is answered `used` ("wait for the next code") and
  counts toward no lockout.
- **The hour cap**: renewing never passes an hour from the last proof; a fresh code or phone
  approval starts a new hour. Two minutes before the cap the kiosk shows "Unlocked time ends in
  m:ss" with "Keep unlocked" (the pad again). Locks are logged as what they are:
  `piano.parent-unlock.{idle,cap,expired}-lock`.

For the phone and Games profile checks, a parent is a household member whose profile has `type: owner` or a `parent`/`guardian` role.

| Call | Answers |
|---|---|
| `GET /api/v1/state-gates/parent-unlock?deviceId=` | `{parents, configured, idleMs, lockedOutUntil, lockedOutForMs, phones: {parentId: ready\|none}}`, and with `deviceId` that kiosk's `unlock` (`{subjectId, areas, validUntil, validForMs}` or null) and outstanding `asks` (`[{approverId, expiresAt, subjectId, areas}]`). The kiosk follows this as the one truth, every 3 s while its pad is open, every 15 s otherwise |
| `POST /api/v1/state-gates/parent-unlock {subjectId, deviceId, areas, code}` | `{ok: true, validUntil, areas, capUntil, capForMs}`, `{ok: false, reason: wrong\|used\|locked, lockedOutUntil?, lockedOutForMs?}`; 403 `NOT_A_MEMBER`, `NOT_A_PARENT` (`games` for a non-parent); 503 `PARENT_CODE_UNAVAILABLE` |
| `POST .../parent-unlock/renew {deviceId}` | Extends the kiosk's unlock; `{ok: false, reason: expired}` otherwise |
| `POST .../parent-unlock/lock {deviceId, subjectId?, areas?, reason?}` | Publishes `false` for everything open (and what the kiosk names, for a server that restarted) |
| `POST .../parent-unlock/phone {subjectId, deviceId, areas, approverId}` | `{ok: true, requestId, expiresAt}` or `{ok: false, reason: no-phone\|just-asked\|already-open\|limit}`; 403 `NOT_A_PARENT`; 503 when the phone method is not wired |
| `GET .../parent-unlock/phone/:requestId?deviceId=` | `{state: pending\|open\|refused\|expired}`, only to the kiosk that asked |

Logs: `state-gates.parent-unlock.{opened, wrong, refused-locked, not-configured, locked, phone-asked, phone-refused (`not-their-phone`, `not-the-parent`, `mismatch`, `used`, `expired`, ...), ...}`.

## The phone

Approvals type `parent.presence` in `household/state-gates/approvals.yml`: `approvers: subject`,
`tier: high` (the biometric key), `grant: handoff`, entitlement `piano.parent-unlock`,
`expires_after: PT10M`, one open request per parent (the default `open_per_subject: 1`). The
backend hands a verified decision to `ParentUnlocks.phoneApproved`, which checks the request is
its own, pending, in time, for that kiosk, decided by the asked parent with the biometric key, and
that the key that signed is, at that moment, an unlock key of a phone the parent owns.

**Which phone counts. No setup step.** A phone counts for a parent when the household device file
(`devices.yml`) names them its `owner:` and device trust holds a key for it that is `active`,
confirmed by the owner (`confirmedBy` set), `purpose: biometric` and `userAuth:
biometric-per-use` (the fingerprint on every signature). The domain rule is `isParentPhoneKey`;
the backend passes `devicesOwnedBy(userId)` (the device file) and `keysOf(deviceId)` (device
trust's `listKeys`, summaries without key material). Status says `ready` for such a parent and
`none` otherwise. Never counted: a pending or revoked key, a key that is not per-use, the device
(non-biometric) key, a device with no owner, another person's device. A key revoked between the
ask and the answer is refused (`not-their-phone`) and the parent's phone stops being offered; a
newly confirmed key works at once. With the phone method on and no parent able to approve, the pad
says "No phone can approve unlocks. Use the parent code." and offers the code only. Without
the approvals type no phone is offered and nothing is said.

**Delivery.** Approvals sends one card per approver device that has an active biometric key
(`tier: high`), to that device only (`recipient.deviceId`), over the app's push link
(`deliveryRequired: push-android`, never Home Assistant), with a nonce issued for that device.
The phone signs an `approval:decide` statement with its biometric key; device trust verifies it
(key active and biometric, nonce, freshness, signature) and names the device's owner, and the
handoff above then checks the key is the phone's unlock key.

## The kiosk

`ParentUnlockProvider` (inside the piano user provider) holds the unlock in memory (a reload
locks) and draws the pad. `ParentAreaGate` wraps the Games route element, which covers every way
in: the tile, a home shortcut, a deep link or launch command, a reload inside a game, and
choosing a parent while already in Games. Locked, nothing of the area is mounted; Cancel goes
home. Under curfew the home caption carries a "Parent unlock" button. Lock is drawn only while
something is unlocked; it locks everything and goes home. Idle re-locks in place.
