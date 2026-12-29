# Live browser policy and rollback

The live browser policy is `enabled` in the switch record, `system/auth/iam-rollout.yml`. It is not part of the [access mode](access-mode.md): where it is on, it refuses anyone but an administrator at Admin, Finance, Instruct, the sessions list and invitation creation in `off`, in `warn` and in `enforce` alike, and setting the mode never changes it. It has its own command, `iam-rollout.mjs on | off | status`.

## What the single-household switch protects

The [browser middleware](../../../__backend/src/4_api/middleware/liveBrowserAccess.mjs) maps requests under `/api/v1` to the following actions. Existing application permissions still apply.

| Request | Action |
| --- | --- |
| Configured Admin routes, `/admin`, `/pressure-mats`, `/home-assistant/admin`, `/automotive` | `admin.enter` |
| Configured Finance routes, `/finance`, `/cost` | `finance.enter` |
| `POST /auth/invite` | `access.invite.manage` |
| `/auth/sessions` and its subpaths | `access.sessions.manage` |
| `/instruct` | `admin.enter`, then Instruct's own permission for each operation ([parent side](../learning/instruct.md#configuration-and-access)) |

The [live policy](../../../__backend/src/5_composition/access/liveBrowserPolicy.mjs) checks the signed session against the current session store, household roster and adult profile. A network role alone cannot satisfy it. Finance rejects a conflicting household in the query or request body. The context response lists app entry permissions only.

## What a screen may read without a sign-in

Screens never sign in, so the policy refuses their Finance and Admin requests. One exception exists: `GET /finance/data/daytoday`, the current month's budget totals per day (no transactions, no accounts), which draws the finance chart on a screen. A screen gets it only when its entry in the household's `devices.yml` grants it:

```yaml
devices:
  office-tv:
    screen_reads: [finance.daytoday]
```

The screen must also be a declared screen on the house network (`screenIdentityResolver`). Its name is a header, not a credential: any device on that network can claim it. Add a route to `SCREEN_READS` in `liveBrowserAccess.mjs` only if that is acceptable for its data. Without the grant, the widget says "Sign in to see finances".

## Check without changing access

Run on the Docker host. The second command prints only the browser access summary.

```sh
sudo docker exec dayside-station node tools/cli/iam-rollout.mjs status
curl -fsS http://localhost:3111/api/v1/auth/context | node -pe 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).browserAccess'
```

## Disable or restore the single-household browser policy

Turning the policy off restores earlier permissions, including network-based access. Use this command only when that is the intended fallback.

```sh
sudo docker exec dayside-station node tools/cli/iam-rollout.mjs off
```

The next protected request reads the change without a reboot. Repeat the checks above. Expect `Browser policy off` and an absent browser access summary, printed as `undefined`. Reload open tabs to refresh menus. Existing sessions, requests already handed to application code, WebSocket traffic and MQTT delivery are unaffected.

To restore the policy, run the following command and repeat the anonymous check. Verify that an authorized adult can still open the intended app.

```sh
sudo docker exec dayside-station node tools/cli/iam-rollout.mjs on
```

The [CLI](../../../tools/cli/iam-rollout.mjs) atomically writes the boolean `enabled` in `system/auth/iam-rollout.yml` under the data root. Deleting the file after the running process has seen it can cause protected requests to return 503. Restore a valid setting with the CLI.

## How scoped rollback differs

The scoped Finance catalog identifies HTTP operations by their complete mounted method and path, for example `GET /api/v1/finance/accounts` or `GET /api/v1/cost/dashboard`. Its guard is itself mounted at `/api/v1` and matches the remaining path before authorizing the original catalog operation. The `finance` owner label covers both the Finance app and the cost reporting router; their captured registration sources identify the respective declaration roots. Configured Finance aliases without a registered operation remain unavailable in scoped mode.

[Installation rollout](../../../__backend/src/5_composition/access/browserCutover.mjs) requires a verified release when the household count differs from one or a release revision is pinned. Adding a second household before readiness can close public routes with HTTP 503.

On a verified release, the same boolean [selects the candidate or baseline](../../../__backend/src/3_applications/auth/AccessCutover.mjs) for registered operations. An invalid release or an operation missing from the selected list yields no policy. Turning the switch off cannot create a missing baseline. The separate [per-surface rollback command](../../runbooks/identity-access-rollout.md#controlled-activation-and-rollback) closes one household surface using its current revision.

The [two-household rehearsal](enforcement.md#what-passed) checks on/off/on against a disposable baseline: its calendar permission changes on the next request while the same owner session stays valid. An installation needs its own build-matched baseline and observation evidence.
