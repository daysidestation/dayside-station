# Harvester health and reconnect

What happens when a harvester (Withings, FitnessSyncer, Todoist, ...) stops
working, how the household finds out, and how to reconnect Withings without a
shell.

## A failed harvest is a failure everywhere

A harvester returns a result object. A result with `status: 'error'` (for example
`reason: 'auth_failed'`) counts as a failure in every caller:

| Caller | What it does with an error result |
|---|---|
| Scheduler (`HarvesterJobExecutor`) | Throws, so the run is recorded as `failed` with the reason in `data/system/scheduling/cron-runtime.yml` |
| `POST` / `GET /api/v1/harvest/:serviceId` | Answers `502 {ok: false, harvester, message, data, requestId}`. Bearer tokens, `token=` and `key=` values are redacted from `message` and `data` |
| Harvester health monitor | Counts it toward the failure threshold (below) |

A `skipped` result (cooldown, open circuit breaker, dev mode, token refresh
disabled) is neither a success nor a failure.

The scheduler stamps the end time when the work finishes, so `duration_ms` in
`cron-runtime.yml` is the real run time, in whole seconds. The Admin scheduler
page reads that same file (see `__docs/reference/admin/scheduler.md`).

## Health monitor

`HarvesterHealthMonitor` (`__backend/src/3_applications/harvester/`) listens to
every harvest result through `HarvesterService.onResult` and keeps one record per
service in `data/household/harvester-health.yml` (`status`, `failures`,
`lastSuccessAt`, `lastError`, `latestDate`, `updatedAt`).

| Transition | When | Push |
|---|---|---|
| `failing` | 3 failures in a row | `⚠️ <Name> stopped syncing`, with a plain reason (sign-in expired, service could not be reached, rate limit reached). For Withings sign-in failures it adds "Reconnect it in Admin, Integrations, Withings." |
| `stale` | A harvest succeeds but the newest entry is older than the service's limit, counted in household-local days. Withings: 7 days | `⚠️ No new <Name> data`, naming the day of the newest entry |
| `recovered` | A success after `failing` or `stale` | `✅ <Name> syncing again` (low importance, alert once) |

- Pushes go through the notification service to the head of household: the
  Station Android app when it is connected, otherwise Home Assistant `notify`.
  They use the **Household alerts** channel and the tag
  `harvester-health-<serviceId>`, so each new state replaces the last card.
  A push that throws, or that no channel delivered, is logged as
  `harvester.health.push_failed`.
- The monitor records and pushes only in the copy that owns the data: the
  container, or a process with `DAYSIDE_TOKEN_WRITER=true`. Elsewhere it logs
  `harvester.health.disabled_non_production` once, and `GET /api/v1/harvest` still reads the state.
- Strava is skipped: `StravaSyncHealth` already watches it
  (`__docs/reference/fitness/webhook-enrichment.md`).
- The threshold (3) must stay at or below the harvesters' circuit-breaker
  `maxFailures`. Once the breaker opens, harvests return `skipped`, which the
  monitor ignores.
- `GET /api/v1/harvest` returns the monitor's state under `health`, with
  `lastError` redacted.

To clear a stuck state by hand, delete the service's entry from
`harvester-health.yml`; the next harvest starts it fresh.

A result may decide staleness itself. `staleOverride: true|false` replaces the
day rule, and `latestAt` (an ISO instant) is stored beside `latestDate` for the
push copy. The phone location watch below reports this way.

## Phone location watch

A phone that stops sending positions looks the same as a phone sitting at home,
so a stopped tracking app can go unnoticed for days. The
location capability (`__capabilities/location/server`, use case
`LocationSourceWatch`) checks every 15 minutes, in the same copy that owns the
data, and reports to this monitor with one entry per person: `location-<user>`.

- It checks each household user whose location store answers. A user with no
  store account set up is skipped and never recorded.
- It reads the newest stored point of the last 48 hours and a witness: the
  Home Assistant companion app's tracker for the same phone, named in the user
  profile as `identities.homeassistant.device_tracker`. The witness "moved" when
  its state changed or its position moved more than 100 m; battery updates do
  not count.
- A gap is: no point for 3 hours while the witness moved more than 30 minutes
  after the last point; or no point for 24 hours, witness or not. A user with no
  witness gets only the 24-hour rule until the phone sends hourly heartbeats.
- The push reads "⚠️ Phone location for <name> stopped reporting. Last point
  3:12 PM." (the day as well when it was not today), and "✅ Phone location for
  <name> is reporting again." when points resume. The name is the profile's
  `display_name`.
- A location store that refuses its credential is a failure. Three in a row push
  "Phone location for <name> stopped syncing: sign-in expired". Any other store
  outage is skipped until the next check.

## Rotating refresh tokens

Withings, Strava and FitnessSyncer issue a new refresh token on every refresh and
invalidate the old one. If two processes refresh the same account, the one whose
token is not saved breaks the other. So:

- Only a process that is allowed to rotate tokens **and** has a writable auth
  store refreshes. "Allowed" means it runs in the container (`/.dockerenv`
  exists) or sets `DAYSIDE_TOKEN_WRITER=true`.
- Anywhere else (a dev checkout, a CLI on a laptop) these harvests return
  `skipped` with `reason: 'token_refresh_disabled'`.
- The fitness app's Strava activity-access gateway saves the rotated token too,
  so an on-demand activity fetch does not strand the stored one.
- Live harvester tests for these providers are skipped outside the container
  (`__docs/ai-context/testing.md`).

Set `DAYSIDE_TOKEN_WRITER=true` only when no other copy (the server) is
refreshing the same account.

## Reconnect Withings

When the Withings refresh token is dead (revoked, expired, or invalidated by
another process), reconnect from the browser:

1. Admin → Integrations → Withings → **Reconnect Withings**.
2. Sign in at Withings and allow access.
3. Withings returns to the callback, the server exchanges the code at once
   (Withings codes expire in about 30 seconds), saves the tokens for the head of
   household and starts a harvest. The page reads "Withings connected".

Routes (admin-only, under `/api/v1/admin/oauth`):

| Route | Does |
|---|---|
| `GET /withings/connect[?user=<username>]` | Creates a one-time state (10 min) and redirects to Withings. `user` defaults to the head of household and must be a household member |
| `GET /withings/callback` | Checks the state, exchanges the code, saves the grant, resets the harvester's auth, starts a harvest |

Setup:

- The callback URL, `https://<public host>/api/v1/admin/oauth/withings/callback`,
  must be registered as a redirect URI in the Withings developer app.
- By default the server builds the callback from the request's host and
  `X-Forwarded-Proto`. When the browser-facing host differs from what the server
  sees (a proxy that rewrites `Host`), set it explicitly in the system auth
  `withings.yml`:

  ```yaml
  connect_redirect_uri: https://{env.domain}/api/v1/admin/oauth/withings/callback
  ```

- The routes are only mounted when the Withings `client_id` and `client_secret`
  are configured; otherwise the log shows `oauth.withings.disabled`.

## Log events

- `harvester.health.pushed` (info), `harvester.health.push_failed`,
  `harvester.health.store_failed`, `harvester.health.record_failed`,
  (all warn), `harvester.health.disabled_non_production` (info)
- `location.watch.started`, `location.watch.disabled`, `location.watch.gap`,
  `location.watch.store_unavailable` (info), `location.watch.users_failed`, `location.watch.check_failed`,
  `location.store.auth_failed` (warn)
- `harvest.failed` (warn): an API-triggered harvest answered 502
- `oauth.withings.connected` (info), `oauth.withings.exchange_failed`,
  `oauth.withings.save_failed` (error), `oauth.withings.first_harvest_failed` (warn)
