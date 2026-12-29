# Device trust

Device trust answers one question for the rest of the backend: did this enrolled
device, with a key the owner confirmed, sign this exact statement just now? An
inbox token only says which device is asking (any app on the phone can read it),
so nothing that approves, unlocks or spends may rest on it. A device-trust proof
can carry that weight.

Code: `__capabilities/device-trust/server/` (domain, application, adapters, api,
`composition.mjs`, `public.mjs`), the owner's CLI in `__capabilities/device-trust/cli/`
(run as `tools/cli/device-keys.cli.mjs`), and on the phone the `biometric` capability
(`__capabilities/biometric/android/biometric/`) with core's
`ProofStatement` and `spi/IdentityConfirmation`.

Authorizing a computer over ADB and pairing a kiosk's control credentials are separate from
device keys: see [Pairing a device over ADB](adb-pairing.md).

## The model

| Thing | What it is |
|---|---|
| Device | A household device in `devices.yml` (`phone`, `tablet`). Its calls carry `X-Dayside-Device: fleet:<id>` and its inbox token as the bearer |
| Key | An EC P-256 key made in the device's Android Keystore. The private half never leaves the Keystore; home keeps the public key (SPKI, base64url) and what its attestation said |
| Purpose | `device`: signs without the person (hellos, taps). `biometric`: signs only inside a Class 3 biometric prompt, once per signature, and ends when a fingerprint is added. `unlock`: signs after a finger or the phone's screen lock, once per signature, and only to open Admin (`admin:unlock`). No other key opens Admin |
| Status | `pending` after enrollment, `active` once the owner confirms it, `revoked` after a revoke or when a newer key of the same purpose is confirmed (reason `replaced`) |
| Challenge | A single-use nonce (32 random bytes, base64url) with an id `c-…`, for one device and one context. Kept in memory, at most 32 per device; it expires after 2 minutes (enroll challenges too) |
| Proof | `{keyId, nonceId, signedAt, signature}`: a signature over a proof statement that names the device, key, context, subject, the decision's digest, the nonce and the time |

Keys live in household data, `household/device-trust/keys.yml` under the data
directory, through `YamlDeviceKeyStore` (written atomically):

```yaml
devices:
  phone:
    keys:
      device-20261208-101500-a1b2c3:
        purpose: device
        publicKeySpki: MFkwEwYH...        # public half only
        attestation: { securityLevel: StrongBox, verifiedBoot: true, packageName: dev.daysidestation.dayside.phone, signerDigest: <hex>, userAuth: none }
        status: active
        enrolledAt: 2026-12-08T10:15:00.000-08:00
        confirmedAt: 2026-12-08T10:20:12.000-08:00
        confirmedBy: owner
```

## Enrollment

1. The device asks for a challenge: `POST /api/v1/device-trust/devices/<id>/challenges
   {"context":"enroll"}`, answered `{id, nonce, expiresAt}`.
2. It makes the key with the nonce as the attestation challenge (StrongBox when the
   phone has it, else the TEE) and sends `POST /api/v1/device-trust/devices/<id>/keys
   {keyId, purpose, challengeId, publicKey, attestationChain}`, the chain as base64
   DER, leaf first.
3. Home checks the chain (below), consumes the challenge and stores the key
   `pending`: `202`. A chain that fails is `400 ATTESTATION_INVALID {reason}`; a key id
   already used is `409 KEY_EXISTS`. A challenge that is unknown, used or expired is a
   `400` too (`challenge_unknown`, `challenge_used`, `challenge_expired`).
4. The owner gets a push, "Device key waiting", naming the device and the kind of key.
   Nothing the device signs with the key counts until the owner confirms it.

**Confirming a key.** No page does this yet. On the prod host, list the device's keys, check
that the `pending` one was made when you expected (after an install, say), and confirm it by
its id:

```bash
sudo docker exec dayside-station node tools/cli/device-keys.cli.mjs list phone
sudo docker exec dayside-station node tools/cli/device-keys.cli.mjs confirm phone <keyId> --by <name>
```

The key then lists as `active` and counts at once, with no restart. A key you did not expect:
`revoke` it. An app update installed over the old one keeps the keys, so nothing
needs confirming again. Removing the app or clearing its data destroys them.

The phone enrolls at payload start, and again every 30 minutes while a key waits.
It asks `GET /api/v1/device-trust/devices/<id>/keys` what home thinks of its keys and
enrolls a new one where home has none, has revoked it, or a new fingerprint ended it.
A refused enrollment is tried again on the next start, not before.

## Attestation checks

`AndroidKeyAttestationVerifier` reads the chain and `ProofPolicy.attestationRefusal`
decides. The first that fails is the reason:

| Reason | Check |
|---|---|
| (chain) | Every certificate is signed by the next; the last one's public key is one of the pinned Google roots (the RSA root and the 2025 ECDSA root) |
| `public_key_mismatch` | The leaf's key is the key being enrolled |
| `challenge_mismatch` | The attestation challenge is the enrollment nonce |
| `software_key` | Attested by the TEE or StrongBox, not software |
| `not_a_signing_key` | The key's purposes include sign |
| `no_packages_configured`, `package_not_allowed` | The attested package is in `allowed_packages` |
| `no_signers_configured`, `signer_not_allowed` | One of the attested signing certificate digests is in `allowed_signers` |
| `boot_not_verified` | Verified boot state is Verified |
| `biometric_key_needs_no_auth`, `biometric_key_not_biometric`, `biometric_key_accepts_screen_lock`, `biometric_key_has_timeout` | A biometric key requires user auth, by biometric only, for every use (no timeout) |
| `unlock_key_needs_no_auth`, `unlock_key_has_timeout` | An unlock key requires a finger or the screen lock for every use (no timeout) |

Not checked: certificate dates and Google's revocation list. Revoking a key at home
is the remedy for a device you no longer trust.

The policy is household config, `household/device-trust/config.yml`. With either list
missing or empty, every enrollment is refused:

```yaml
# Packages whose keys may enroll.
allowed_packages:
  - dev.daysidestation.dayside.phone
# SHA-256 of the APK signing certificate, hex (colons and case are ignored).
# apksigner verify --print-certs <apk>  →  "Signer #1 certificate SHA-256 digest"
allowed_signers:
  - "<64 hex characters>"
```

## The statement

Eight UTF-8 lines joined by `\n`, no trailing newline:

```text
dayside-proof/v1
<deviceId>
<keyId>
<context>          approval:decide | nfc:tap | nfc:admin | otp:enroll | otp:assign | push:hello | notification:press | admin:unlock
<subject>          what is decided: a challenge id, a sticker, a notification id
<digest>           base64url SHA-256 of canonical JSON
<nonce>            the challenge's nonce
<signedAt>         ISO-8601 with an offset, e.g. 2026-12-08T10:15:00-08:00
```

Each field is one line of 1 to 200 characters. The digest is of
`{"decision":…,"message":…,"terms":…}` (absent ones `null`) when there is a decision,
else of `{}`. Canonical JSON sorts keys, has no whitespace, escapes strings as
`JSON.stringify` does and holds safe integers only. The signature is DER ECDSA
(SHA256withECDSA) over the statement's bytes, base64url.

Backend (`domain/ProofStatement.mjs`) and phone (`core/ProofStatement.java`) test
against the same fixture, `shared/contracts/fixtures/proof-statement.json`: canonical
JSON cases, four statements, and a signature the phone verifies.

## Verifying a proof

`VerifyDeviceProof` (in the module: `verifyProof({deviceId, context, subject, decision,
proof, needs})`) answers `{ok:true, keyId}` or `{ok:false, code}`, checking in this order:

| Code | Means |
|---|---|
| `PROOF_MISSING` | No proof |
| `DEVICE_LOST` | The device is marked lost |
| `PROOF_MALFORMED` | A field of the wrong shape |
| `KEY_UNKNOWN`, `KEY_WRONG_DEVICE` | No such key, or it is another device's |
| `KEY_NOT_ACTIVE`, `KEY_PURPOSE` | Pending or revoked; or the wrong kind of key: a device key where a biometric one is needed, or anything but an unlock key for `admin:unlock` (and an unlock key for anything else) |
| `NONCE_UNKNOWN`, `NONCE_USED`, `NONCE_MISMATCH`, `NONCE_EXPIRED` | The challenge is consumed here, before the signature is checked, so a failed proof cannot be retried with the same nonce |
| `SIGNED_AT_SKEW` | `signedAt` more than 2 minutes from home's clock |
| `SIGNATURE_INVALID` | The statement home builds does not verify under the key |

Every verdict is logged `device-trust.proof {deviceId, context, subject, ok, code}`.
No key material, signature or token is ever logged.

## Who uses it

| Use | How |
|---|---|
| Push link hello | A device with an active `device` key must prove each connection. An unsigned hello is refused and home sends `push.challenge {id, nonce, expiresAt}`; the phone answers with a hello carrying a `push:hello` proof (subject the challenge id). Later hellos on that connection need none. A device with no active key is accepted on its token |
| Notification press | `POST /api/v1/notifications/actions` needs a `notification:press` proof by the device key (subject the notification id, decision `{decision: actionId, message: reply}`). Without one it is `401 DEVICE_UNAUTHORIZED` |
| Approvals | An `approval:decide` proof (subject the request id) on the notification press. Approving a `high`-tier request needs the `biometric` key; approving a `low` one, and a deny on any tier, need only the `device` key (a biometric key also satisfies it). See [Parent approvals](../state-gates/approvals.md) |
| Stickers | An `nfc:tap` proof by the `biometric` key (subject the tap's id) when the sticker has `require: biometric`. See [Phone stickers](../trigger/schema.md#phone-stickers) |
| OTP cards | `otp:enroll` and `otp:assign` proofs, to add a card or change who may use it. See [OTP cards](../nfc/README.md#otp-cards) |
| Opening Admin | An `admin:unlock` proof by the `unlock` key (subject the browser session's id), sent to `POST /api/v1/auth/device-unlock`. It unlocks that session only. The steps, how long it lasts and what Admin offers without a key: [Admin has its own lock](../devices/ownership.md#admin-has-its-own-lock). The route exists only while scoped sign-in ([IAM](../iam/README.md)) is on, and Admin asks only while it is enforced |
| Phone tag admin | `nfc:admin` proofs: one change (op, uid, content id, request id) per proof |

The Android push carries only open-a-page actions, except on an approval card. That card's
buttons are sent, and a press comes back with a proof against the card's nonce.

## API

All under `/api/v1/device-trust`.

| Route | Who | Answers |
|---|---|---|
| `POST /devices/:id/challenges {context:"enroll"}` | The device (`X-Dayside-Device: fleet:<id>`, inbox token bearer) | `{id, nonce, expiresAt}` |
| `POST /devices/:id/keys` | The device | `202` pending, `400`, `409` |
| `GET /devices/:id/keys` | The device, or the owner | `{keys: [{keyId, purpose, status, attestation summary, dates}], lost}`, no key material. `lost` is the mark (`{at, by}`), or `null` |
| `GET /keys` | Owner | Every device's keys |
| `POST /devices/:id/keys/:keyId/confirm` | Owner | The key, now `active`; an older active key of the same purpose is revoked (`replaced`) |
| `POST /devices/:id/keys/:keyId/revoke {reason?}` | Owner | The key, now `revoked` |
| `PUT /devices/:id/lost {lost: true or false}` | Owner | `{deviceId, lost}`: marks the device lost, or found again |

Owner means a household user with the `admin` or `sysadmin` role. A device route with
another device's header, or without the right token, is `401`.

## CLI

On the prod host, inside the container (the data directory is found as the app finds it;
`--keys <file>` overrides):

```bash
sudo docker exec dayside-station node tools/cli/device-keys.cli.mjs list [device]
sudo docker exec dayside-station node tools/cli/device-keys.cli.mjs confirm <device> <keyId> [--by <name>]
sudo docker exec dayside-station node tools/cli/device-keys.cli.mjs revoke <device> <keyId> [--reason <text>]
sudo docker exec dayside-station node tools/cli/device-keys.cli.mjs lost <device> [--by <name>]
sudo docker exec dayside-station node tools/cli/device-keys.cli.mjs found <device> [--by <name>]
```

`list` prints one line per key: device, key id, purpose, status, security level and
when it last changed.

## Rotation and recovery

- **A new fingerprint.** Android ends the biometric key. The phone notices (at start,
  or when a prompt finds it ended), enrolls a new `biometric` key and it waits for the
  owner. Confirm it; confirming revokes the old one. Until then biometric
  confirmations answer `key_not_active`.
- **The screen lock was removed.** Android ends the unlock key and the biometric key. The
  phone enrolls new ones once it has a screen lock (and a fingerprint) again; confirm them.
  Until then Admin offers a passkey or a code.
- **A new phone or a reinstall.** The Keystore keys are gone. The new install enrolls
  fresh keys; confirm them. Revoke the old phone's keys if they are still `active`.
- **A lost phone.** Mark it lost in Admin, or with `device-keys lost <deviceId>`; `found`
  undoes it. The mark sits beside its keys (`devices.<id>.lost: {at, by}`). While it is
  there no proof by any of its keys is accepted (`DEVICE_LOST`), its token is refused, and
  it gets no push. The sessions it opened end either way. See
  [ownership](../devices/ownership.md#ending-it).
- **A new signing key for the APK.** Add its digest to `allowed_signers` before
  installing; keep the old one until every device has re-enrolled.

## Log events

`device-trust.key.enrolled | refused | exists | invalid-request | confirmed | revoked |
notify-failed`, `device-trust.device.lost {deviceId, lost, by}`, `device-trust.proof`,
`device-trust.caller.refused`, and on the push link `notification.android.hello-refused {reason: proof_required | proof_<code>}` and
`notification.android.hello-proven`.
