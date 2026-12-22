# Feature switches

Admin > Household > Features turns an app off for the whole household and back on.

A switch and a permission answer different questions. The switch says whether the app is on here; a permission says whether this person may use it. Both must say yes. Turning an app on never grants anything, and grants are kept while it is off.

## What "off" does

| Part | Behavior |
|---|---|
| API | Every call under the app's paths gets `404 {"code": "feature_off"}`, after sign-in and permission checks |
| Pages | The page shows "Turned off" and comes back by itself within a minute of being turned on |
| Screens | The app does not open from a menu or a launch |
| Scheduled jobs | The jobs listed on the page do not start. A `jobs.yml` job that came due meanwhile runs once when the app is back on; missed reminders and digests are skipped. **Run now** in the Scheduler still works |
| Admin menu | The app's own Admin pages are hidden |

An open page notices at its next API call or page change. Data is never deleted. Work inside the server that does not use the HTTP API, such as MQTT and WebSocket input, continues. So does upkeep that protects saved data: retention sweeps, workout sync and Economy's weekly payouts.

## Where it lives

- The list of apps and what each covers: [featureCatalog.mjs](../../../__backend/src/5_composition/featureCatalog.mjs). Adding an app or a smaller part of one is one entry there. A deeper API path, such as `economy/awards`, can have its own switch, and is also off whenever the whole app is.
- The household's choices: `household/features.yml`. No file means everything is on. If the file cannot be read, the server keeps the last known switches, or everything on after a restart, and Admin refuses to change it.

Sign-in, playback, devices, notifications and supervision have no switch, because other apps depend on them.
