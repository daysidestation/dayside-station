# Identity Model

> Installation, household, person and screen: who is who, and where each is decided

---

## The levels

| Level | What it is | Where it is kept |
|---|---|---|
| Installation | One running station. It holds one or more households | `data/system/` |
| Household | The people, devices and settings of one home | `data/household[-{id}]/`; people are listed under `users` in `household.yml` |
| Person | A member of a household | `data/users/{username}/profile.yml` |
| Screen | A TV, tablet or kiosk | The household's `hardware/devices.yml` |

A person needs no password to be part of the household. Household screens can name and credit anyone on the list, such as a young
child. A person signs in only after a profile has been claimed, which sets its password.

What each person may do is decided by roles and grants, not by this page. See the [identity and access docs](../iam/README.md),
above all the [access model](../iam/access-model.md) and [shared screens](../iam/shared-screens.md).

---

## Screens

Screens (TVs, kiosks) never sign in. A screen is identified by its declared device in
`devices.yml` (`content_control` or `fleet: true`) through the `X-Dayside-Device:
fleet:<name>` header on the house network, and acts as the participant id
`screen:<name>`. That identity is not a sign-in: it can show an agenda and start its
activities, never edit. See [participant launch](../content/participant-launch.md)
(Screens and sign-in).

---

## Admin sign-in

Claiming a profile sets its password on the server. If the browser cannot save the session after a successful claim or sign-in, Admin keeps the username and opens the sign-in form. Once site storage is available, the user can sign in with the password they already set.

---

## Verified adult sessions and recovery

A household can require verified sign-in separately for Admin and Finance. The active cutover record holds the decision for each surface. Until cutover the existing access rules apply. A required decision adds a server-side check to the ordinary action grant. The server resolves the current account, household and session, and compares the session’s factor revision with the active account factor. It accepts a verified passkey or password plus authenticator code. An otherwise eligible caller with insufficient proof receives HTTP 403 with `strong_sign_in_required`. Finance operations require separate grants for their actions.

The private operator endpoint handles `factor-enrollment` and `recover-factor` for a named adult with a current account. Recovery invalidates the prior factor and its pending ceremonies and revokes the account’s sessions across households before returning a short-lived claim. Household roles and memberships stay intact. The operator key rotates after issuance. Keep enrollment claims, authenticator material and operator credentials out of logs and tickets.

The separate `recover-owner` command issues a password replacement claim for a current eligible owner. Acceptance checks the owner membership and credential revisions again, changes the password and revokes prior sessions. Replacing a password leaves the account factor requirement in place.
