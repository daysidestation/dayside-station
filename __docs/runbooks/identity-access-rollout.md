# Household access rollout

See the [IAM reference](../reference/iam/README.md) for scope boundaries and enforcement evidence.

Keep each surface in observation until the owner has approved its policy and the installed preview reports readiness. A passing synthetic suite does not establish installed coverage.

## Before enforcement: warnings

Run [warning mode](../reference/iam/warning-mode.md) for at least a week first. It
changes no answers and logs every request that enforcement would refuse.

```sh
node tools/cli/iam-rollout.mjs mode status      # off, warn or enforce, and the switches as saved
node tools/cli/iam-rollout.mjs mode warn        # or: mode off
node tools/cli/iam-rollout.mjs report --since 3d
```

The [access mode](../reference/iam/access-mode.md) command switches only between `off` and `warn`.
`mode enforce` sets nothing: it prints what the procedure below still needs. Read the report
until every remaining kind is one to refuse, and check [what is pending](../reference/iam/pending.md).

## Prepare the rehearsal

1. Use a temporary two-household installation. Give people in different households overlapping names and separate accounts. Record the installed build digest and the expected household for each HTTPS origin.
2. Configure scoped sessions under `iam.households.<id>.sessions` in the external auth configuration. For an approved rehearsal set `iam.factors.enabled` to true, use an absolute private `directory` outside the synced data tree, and map each exact HTTPS origin to its own hostname in `iam.factors.origins`. The SQLite database contains verifier material including TOTP secrets. Restrict it to the service account.
3. The optional local operator requires `DAYSIDE_LOCAL_OPERATOR_ENABLED=1`, a numeric loopback HTTP origin with an explicit port in `DAYSIDE_OPERATOR_URL`, and an owner-only key file outside synced storage in `DAYSIDE_OPERATOR_KEY_FILE`. Never proxy this listener. Configure `DAYSIDE_LOGSTORE` and `DAYSIDE_ACCESS_EVIDENCE` for observed traffic and caller registration.
4. Use the CLI on the operator host. Keep one-use claims out of logs and tickets. Verify enrollment and subsequent sign-in for the intended adult. Try a different household and confirm no protected effect. Rehearse lost-factor recovery with a disposable owner, checking that older sessions lose access across households. Recovery invalidates the existing factor. The current implementation stores one factor per account, so a passkey for one RP ID cannot cover another.

## Preview and verify

Run the read-only preview separately for each household and surface. Substitute the actual household ID and repeat for `finance-household`.

```sh
node tools/cli/identity-access.cli.mjs preview --household example --surface admin
```

Exit code 2 means the preview found blockers. Exit code 1 means the request failed. Inspect the household's private `auth/access-acceptance` record, the mounted operation inventory and seven complete days of ingress observations. Resolve every unmapped host, unknown caller, credential gap, membership conflict and missing rehearsal. An empty runtime capture cannot authorize promotion.

The acceptance record uses schema `household-access-acceptance/v1`. Each decision includes a choice and revision. Record the browser owner and surface rehearsal outcomes against the installed source digest. When the owner requires a second factor, the matching `factor-admin` or `factor-finance` rehearsal also needs the owner person ID, current factor revision, origin map and timestamp in milliseconds. Rehearse again after a build, factor or mapping change. This implementation expires factor evidence after seven days.

## F6 installed acceptance

### Reproduce the synthetic preflight

On a disposable Linux host with Node 24, project dependencies, Playwright Chromium, OpenSSL, Python 3 and libseccomp.so.2, reserve loopback ports 23113 through 23116. Run from the repository root without a local `.env` file. Include the release’s built `frontend/dist` to exercise static mounting.

```sh
node scripts/access/rehearse-installed.mjs
```

The harness creates and removes a private starter installation with two adult owners who have matching display names. It restricts server listeners to loopback, denies outbound connections and submits real operator commands and anonymous Chromium requests. It compares data snapshots, probes recovery and rollback, then restarts the server to recheck the owner and policy revision. The JSON includes separate fixture results for meal capture, visiting child credit, shared TV and piano, offline recovery, revoked delivery and policy rollback.

For a scenario-only check, append `--verify-scenarios`. Exit 0 in that mode requires all nine [installed scenarios](../reference/iam/enforcement.md#what-passed) and the component checks. The harness publishes a temporary build-matched baseline only inside its disposable tree after coverage passes.

Without that flag, expect exit 2 on this fresh installation. It has no seven-day observation history or verified release. Exit 1 means the harness failed to finish. Check `unverified` before interpreting any fixture results. HTTP 503 means the installed handler could not be exercised. The temporary baseline cannot authorize production or retire the bridge.

### Check an installed build

Use the running image and the same external configuration for every command. Set `SINCE` and `UNTIL` to the complete seven-day UTC observation window. Keep raw captures in a private scratch directory outside synced storage. Run each step separately and retain its exit code.

```sh
umask 077
BUILD=$(node tools/cli/iam-rollout.mjs build)
node tools/cli/identity-access.cli.mjs surface-inventory > "$PRIVATE/mounted.json"
node scripts/access/check-surface-coverage.mjs --inventory "$PRIVATE/mounted.json" --source-check > "$PRIVATE/coverage.json"
node tools/cli/identity-access.cli.mjs inventory --build "$BUILD" --since "$SINCE" --until "$UNTIL" --evidence "$DAYSIDE_ACCESS_EVIDENCE" > "$PRIVATE/release.json"
```

An installation with one household installs its route rules only once `iam.release_revision` is set. Without it, the coverage check lists every route as pending. In the rehearsal copy, set it to any placeholder such as `capture` and restart: no release matches, so the application answers 503 while the operator commands still work. Replace it with the published revision afterwards.

The inventory's `coverage` lists each uncovered interval in `gaps` (UTC milliseconds, `start` inclusive and `end` exclusive) and their total in `missingMs`. Overlapping writer windows count once. To inspect a gap, rerun the inventory against an archived log store with the same UTC bounds and evidence, then read the result.

```sh
node tools/cli/identity-access.cli.mjs inventory --log-store "$ARCHIVED_LOGSTORE" --since "$SINCE" --until "$UNTIL" --evidence "$DAYSIDE_ACCESS_EVIDENCE" > "$PRIVATE/archive.json"
jq '.coverage | {gaps, missingMs, missingActivities, reasons}' "$PRIVATE/archive.json"
```

Reconcile the original writer windows against the live store and rerun the release inventory over seven complete days. A single uncovered millisecond blocks promotion.

Stop promotion unless both the coverage check and release inventory exit zero. Record their actual results in each household’s private acceptance record under `rehearsals.release-inventory`. Use `sourceCheckExitCode` for coverage, `exitCode` for inventory, `build` for the running image digest and `sourceDigest` for the baked source digest from preview. Mark `passed` true only after both succeed on that build. A missing source digest blocks activation.

Repeat the following read-only check even when promotion is blocked. It returns redacted inventory selectors and one preview per household and surface. Missing observations count as opaque. Exit 2 means at least one gate remains closed. Set `DAYSIDE_DATA_PATH` to the absolute path of the quiescent rehearsal data tree. The check compares content and filesystem metadata before and after each preview. The `previewWrites` count measures changed entries, including directory changes. It cannot detect external effects. An unreadable snapshot or symlink produces a null count and blocks readiness.

```sh
node tools/cli/identity-access.cli.mjs inventory --build "$BUILD" --since "$SINCE" --until "$UNTIL" --evidence "$DAYSIDE_ACCESS_EVIDENCE" --household default,east --surface admin,finance-household
```

Before retiring the bridge, compare both evaluators on the same synthetic workload under load. Capture one Telegram meal twice and verify one personal record. Confirm the shared TV opens without adult login, the visiting child receives only the agreed activity credit and the idle piano refreshes. Revoke the station and subscriptions and check queued and retained deliveries. Exercise sole-owner recovery with independent offline proof. Record denied effects and protected reads, the on/off/on results, restart persistence and release digest. A refusal before an operation reaches its handler leaves the positive case unverified.

## Propose the first policies

Ordinary household permissions reach administrators and owners by default. Sensitive ones never do: money, health, child records, cameras, location, approvals and outside services. Until a policy grants those, enforcement refuses them to everyone, and an administrator cannot place in a role an action they do not hold. Print a proposal from the running installation:

```bash
node tools/cli/identity-access.cli.mjs starter-policy
```

The command writes nothing. Its output has three parts:

- `household` gives owners and administrators every household action. Members keep only their personal records until an administrator assigns them a role.
- `installation` gives the installation owner the installation settings.
- `omitted` lists actions that need a separate decision, such as acting as another person or opening a personal record outside the foundation set.

Review each part with the household before saving it, and settle these callers before enforcement:

- E-ink panels send no credential.
- Trigger routes accept only device and service credentials.
- Home Assistant pairing does not read saved grants.
- File the device contract review before enforcing with contracts on. Until then meeting approvals, triggers and phone tags are refused.

## Controlled activation and rollback

Only after installed acceptance and authorization, use the preview's current revision and source digest with the same household and surface. Recheck the intended adult, an unauthorized caller and a different household after restart. Inspect the backing data and downstream effects. Keep claims, cookies, keys and authenticator secrets out of the evidence.

```sh
node tools/cli/identity-access.cli.mjs activate --household example --surface admin --revision "$REVISION" --source-digest "$DIGEST"
node tools/cli/identity-access.cli.mjs preview --household example --surface admin
```

If access must be withdrawn, use the latest revision from a fresh preview. Rollback closes the affected operation. Verify that anonymous requests remain refused and the other household is unchanged.

```sh
node tools/cli/identity-access.cli.mjs rollback --household example --surface admin --revision "$LATEST_REVISION"
```

## Rehearse a mixed installation

Enabling scoped sessions on even one household changes the shared listener. Map every browser host explicitly before switching. In this mode a private proxy address no longer supplies roles or a screen identity. A legacy household can still sign in with its own cookie. Verify that an unmapped host receives 404 and that a session from another household cannot identify the caller.

The scoped WebSocket endpoint requires an exact HTTPS Origin matching a mapped host, a current scoped session, active adult membership and permission to read the caller's own session. Existing connections lose delivery on revocation. Subscriptions express interest only. The server checks each delivery against the current resource grant. Legacy raw broadcasts, replay, wildcard subscriptions and client commands are unavailable on the scoped listener. Check all clients that rely on these before rollout.

A house with one household can leave live connections as they were while HTTP is enforced. See
[the live switch](../reference/iam/live-updates.md#a-switch-of-their-own).

For MQTT, use the household integration's broker URL, namespace `households/<household-id>` and `auth_ref`. Keep the broker username, password and enrolled service credential in household auth storage. Confirm the broker restricts that user to the household namespace before setting `broker_acl_enforced`. Verify both connect and subscribe grants. The server discards retained and duplicate messages. Use synthetic messages to confirm that the same local topic in two households cannot cross the namespace boundary.

The currently supported broker deliveries are vibration, rider selection and party buzzers. Confirm the receiver has the matching read grant. Repeat after removing the grant, revoking the session and rotating the service credential. Expect no further protected delivery. The legacy ambience controller remains unavailable in scoped mode. Keep promotion blocked for any required unsupported operation.

The Android Devices playing count requires a payload that sends the provisioned phone credential to the pinned HTTPS origin and an owner-bound device enrollment with `device.read` for resource type `fleet` and the household ID. Update the payload and verify the grant, then rehearse the count with the real phone and after revocation. See the [phone reference](../reference/android/phone.md).

The scoped station content-trim PUT accepts the current HttpOnly station cookie at the pinned HTTPS origin, with explicit device control and household trim grants in both credential and household policy. Provision these grants and rehearse the allowed, refused and revoked operations on the actual kiosk before enabling scoped enforcement for installations using this control. The remaining mixer routes retain their own requirements, and browser account trim controls still need separately reviewed authority. See the [scoped station rollout](../reference/audio-mix.md#scoped-station-rollout).

## Live browser policy for a single household using existing sign-in

To restore the previous access rules on the next request, run this on the Docker host.

```sh
sudo docker exec -u node dayside-station node tools/cli/iam-rollout.mjs off
```

Use `status` to read the stored setting and `on` to enable the policy again. The command atomically replaces the dedicated `data/system/auth/iam-rollout.yml` file and changes only its `enabled` field. A separate `live` field controls [live connections](../reference/iam/live-updates.md#a-switch-of-their-own), and `warn` controls [warning mode](../reference/iam/warning-mode.md). Do not remove the file to disable the policy. An installation without a file starts with the previous rules. Once the running process has seen a setting, missing or invalid configuration causes it to refuse protected requests until corrected.

The single-household policy applies to Admin, Finance and Cost, invitation issuance, and session administration. It requires a signed session with a live matching username, household, roster entry and adult profile. The owner must be the household head with an owner profile and sysadmin role. Adult administrators also have access. Adult parents can enter Finance. Network roles alone do not satisfy this check. Existing permission checks still run. Installations provisioned for scoped authentication use their own cutover controls.

Check `GET /api/v1/auth/context` without credentials. With the policy on, expect `browserAccess.signedIn` to be false and `browserAccess.apps` to be empty. With it off, expect the field to be absent. Verify a signed-in owner can open Admin and Finance. Reload an already open browser tab to refresh its displayed status. The server checks protected requests immediately. The switch preserves credentials and sessions, leaves requests already handed to application code alone, and does not change WebSocket or MQTT delivery. Turning it off restores prior network-based permissions.

### Router policy inventory

Run `node scripts/access/rehearse-installed.mjs` in the isolated Linux test checkout with a built frontend. Read `coverage` and `pendingByPolicy` together. A zero count for `unclassified` means every captured operation has a declaration. Promotion still requires verified enforcement, a complete inventory, successful installed scenarios and a compatible baseline. Check `scenariosPassed` independently from production promotion readiness.

- Exact catalog registrations take precedence. The assembled Express route and method select the inherited rule in `__backend/src/5_composition/access/routerPolicies.mjs`. Keep narrower exceptions ahead of family defaults. Check GET and implicit HEAD for side effects when adding a route.
- Unknown families remain unclassified. A route with an assigned policy that still needs a caller or resource adapter appears in `pendingEnforcement`. Either condition blocks publication. A verified constant refusal counts as unavailable only when the mounted handler matches the refusal marker.
- For a mapped app the first check only previews the current grant. The terminal handler rechecks the session and authorization before reading or consuming a single-use permission. Existing personal and station guards retain the verified subject or station context. Generic installation-bound handlers are restricted to the primary household.
- CLI and job declarations live in `workloadPolicies.mjs`. Local shell access alone does not establish operator authentication. A scheduled job needs the installed delegated dispatcher. Unavailable scheduler or broker evidence remains opaque.

For a pending policy, bind verified caller and owner evidence at the real dispatch point, test an allowed request and a wrong-owner or revoked request, and repeat the installed inventory. Do not add a grant to clear an inventory warning.
