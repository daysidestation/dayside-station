# Coverage and evidence

[Return to the catalog](README.md)

This is an internal source for messaging and demonstrations. The 20 December 2026 review used repository snapshot `033cd3759f` and a separate read-only inspection of household configuration on the server. A deployment can differ from either. No live calls, scans, workouts, payments, device actions or playback tests were made.

## What the labels mean

- **Configured** means a corresponding definition or setting was present. It does not establish that a particular device is online or the whole experience was exercised.
- **Supported** is the default for examples without an explicit configuration observation. A linked reference or implementation describes the capability. Some require extra hardware, specific providers, authored content or a separately installed component.
- **Household-reported** identifies the user's account of how pieces are used together. Demonstration suggestions are proposals.

## Checks behind the leading examples

| Area | Configuration evidence | What to check before a public demonstration |
| --- | --- | --- |
| Family photos | Three personal queries combine Immich, title cards and ducking. Additional person queries select random photos. | Use consented clips with speech. Verify the remote target, full screen and audible recovery. |
| Programming | 33 menus, 7 programs, 24 shared queries, 3 rotations and 9 watchlists. The lists include timing windows and priority. | Use a test watch history. Show the decision changing with time or progress. |
| Presentation | 29 Christmas, 27 classical, 11 radio and one drama definition outside shared theme folders. The radio files specify heads and station IDs. | Check actual clip boundaries, a station break and the selected TV's rendering performance. |
| Gaming | Four game files bind underground or battle state to lighting effects. | Verify the exact game revision, room binding and return to normal lighting. |
| Fitness | Sensor assignments, personal zones, equipment, governance, audio and game settings are present. Presence gate enabled. Reward episodes disabled. | Confirm live sensors, consent and the rule being shown. Avoid claims about every exercise or provider. |
| Piano | Daily game limit enabled. The optional challenge before each match is disabled. | Distinguish exercise-based moves in the card game from the separate pre-match rule. |
| School | Printing, scan handling, day-off tiers, makeup, books, gratitude and lesson hooks are defined. | Use test learners, sample paper and a known scanner. Check who received credit. |
| Rooms | Seven screen definitions including two e-ink panels. Five Android profiles cover phone, piano, Portal, TV and tablet. There are also handset codes, NFC assignments, a playback hub and an ambience selector. | Confirm the particular surface supports the action. Scheduled ambience requires a caller and stricter conditions than a manual request. |
| Daily life | Configurations include scheduled reporting, household agendas, finance, health, review and task routing. | Check enabled flags, provider permissions and freshness. Substitute fictitious messages, transactions, locations and names. |

## Where the inventory came from

The pass mapped source directories and route declarations, inspected relevant implementations and tests, and read selected references. Links in the examples point to the behavior or its owning code. The review did not exercise endpoints.

| Source area | What was considered |
| --- | --- |
| [Household](../../../__app_modules/household/) | Agenda, Auto, Camera, Concierge, DoNow, Home, HomeBot, Home Line, Screens, Share and Supervision |
| [Media](../../../__app_modules/media/) | Art, Feed, Livestream, Media and NewsReporter |
| [Games](../../../__app_modules/games/) | Arcade, Chess, Emulator and Party Games |
| [Learning](../../../__app_modules/learning/) | Piano and School, including lessons, print, scan and assessment |
| [Wellness](../../../__app_modules/wellness/) | Fitness, Health and NutriBot, including game, suggestion, sensor and history widgets |
| [Personal](../../../__app_modules/personal/) | Calendar, Gratitude, Journalist, Life, Lifelog, Notes, Triage, Weekly Review and Work |
| [Money](../../../__app_modules/money/) | Economy and Finance |
| [API](../../../__backend/src/4_api/v1/routers/) and [shared capabilities](../../../__capabilities/) | Device control, launch, content, playback, screens, authorization, speech, printing, state gates and module-owned services |
| [Extensions](../../../_extensions/) and [screen widgets](../../../frontend/src/composition/screens/widgets/) | Android hosts, panel rendering, artwork, music, menus, playback hub, readers, relays, instruments and peripherals |

The configuration survey covered system services and jobs, household areas, user queries and app settings, content lists, surrounds and emulator settings. It used file and key inventories for breadth and selected settings for detail. It excluded credential stores, backups, historical records and bulk content from the use-case review. It did not validate every file or integration. Some folders contain a mixture of configuration and generated data.

## Keep the claims honest

A service or widget earns an entry when it changes what a person has to do. A notes editor, clock or provider adapter alone is useful background. The stronger example shows what happens when its information is used elsewhere.

Keep unverified work separate. The [watch remote](../integrations/garmin-watch-remote.md) is documented as a spike. The [calculator delivery matrix](../school/ti86-app/delivery-matrix.md) distinguishes partial implementation from hardware proof. The [NFC reference](../nfc/README.md) separates current reader rules from planned management screens.

For each addition, describe the moment, the best reasonable manual alternative, the part someone must keep tending, the choices the household retains and what survives next time. Link the source, record any setup or disabled switch, and give a short demonstration with an observable outcome. Update configuration observations when they change. Keep personal identifiers, private files and live account details out of this directory.
