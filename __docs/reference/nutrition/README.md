# Nutrition — scan-enriched food logging

How a weight on the kitchen scale becomes a net-weighted, density-classified nutrition
entry, using a laminated QR sheet on the refrigerator instead of a tare button. The page also
owns what Nutribot does with [quick inputs](#quick-input-intake) and its
[direct-input routes](#direct-input-routes).

The 72-hour review of these entries is in [Nutrition cleanup](../health/nutrition-cleanup.md).
What a person sees and corrects in the app is in
[Health, Scale measurements](../health/README.md#scale-measurements).

---

## The problem

The BLE kitchen scale and the BLE barcode scanner share an ATOM Lite and an event bus but
nothing else. The scale reports a **gross** weight, and a weight alone says nothing about
calories. Getting a true net weight means tare gymnastics or decanting food into a second
container, so in practice it doesn't happen — and the one fact a scale is good at, a precise
gram measurement, never survives to the entry.

## The flow

```
    fridge sheet                      kitchen scale
  ┌──────────────┐                 ┌────────────────┐
  │ dl:<kcal/100g>  density        │ BLE scale      │
  │ ct:<grams>      container      └───────┬────────┘
  │ rs:<verb>       control                │ BLE notify
  └──────┬───────┘                         ▼
         │ scanned                  ATOM Lite relay          [__platforms/esp32/targets/kitchen-relay]
         ▼                                 │ WS { source:'food-scale', grams, unit, stable }
   ATOM Lite relay ──WS──▶  WebSocketEventBus (/ws)
         │                                 │
         ▼                                 ▼
   createBarcodeRelay()             createFoodScaleRelay()
         │                                 │ event bus topic 'food-scale'
         ▼                                 ▼
   ScanIngressCoordinator           ScaleObservationService
         │ routeNutribotScan               │ one placement per food put on the pan
         ▼                                 │
   ApplyScanToComposition  ──────▶  append an observation row  (observations.yml)
                                           │
                                           ▼
                                    ScaleCapture: computeNet → computeNutrition
                                           │
                                           ▼
                                    FoodLogReview.reconcileCapture → food log entry
```

| Part | File |
|---|---|
| Scale messages from the relay | `__app_modules/wellness/health/server/application/hardware/foodScaleRelay.mjs` |
| Placements and evidence | `__app_modules/wellness/health/server/application/nutrition/ScaleObservationService.mjs`, started by `startHealthScaleObservation` in `server/composition/app-runtime.mjs` |
| Evidence to food entry | `ScaleCapture.mjs` in the same folder |
| Scan routing | `__backend/src/3_applications/scan/ScanIngressCoordinator.mjs`, `__app_modules/wellness/nutribot/server/application/lib/routeNutribotScan.mjs` |
| Applying a scan | `ApplyScanToComposition.mjs` in `server/application/nutrition/usecases/` |
| Observation ledger | `YamlObservationStore.mjs` in `server/adapters/persistence/yaml/` |
| Pair, re-pair, dismiss | `ObservationPairingService.mjs` |

The scale path sends no chat message. The entry shows in the Health app and in the person's
receipts. `ObservationService.mjs` in the same folder is the older version that asked its
questions in the chat; nothing starts it.

**The code decides where a scan goes.** A code in the nutrition grammar goes to the
composition whatever the reader's own route is. A bare product barcode goes to the product
lookup and is logged as food by its UPC. The reader's configured `route` settles only a code
that names no owner.

---

## The scan grammar

`__app_modules/wellness/health/server/domain/nutrition/services/ScanVocabularyService.mjs` is the **single owner**
of the grammar. Both the parser and the PDF sheet generator import it, so the printed page
cannot drift from the parser.

| Code | Meaning |
|------|---------|
| `dl:<n>` | caloric density in kcal per 100 g, 1–2000 (`dl:140` is 1.4 kcal/g) |
| `ct:<n>` | container tare in grams, 0–9999 (`ct:0` means no container) |
| `rs:clear` | discard the food in progress — parses to `{kind:'reset'}` |
| `rs:undo` | take back the most recent reading or scan |
| `rs:done` | the sequence is complete; process it now |

**A code carries the quantity, not a row number.** Inserting a density between two existing
rows would otherwise renumber every card after it and point printed codes at the wrong
calories. The config table is still needed for the label and macros: a value with no matching
row is refused (`UNKNOWN_DENSITY_LEVEL`, `UNKNOWN_CONTAINER`) and nothing is recorded, so an
orphaned card never becomes a wrong number.

**`clear` parses to kind `reset`, not `clear`.** `ApplyScanToComposition` switches on
`parsed.kind === 'reset'`, and renaming the kind to match the verb would disable a printed
control code.

### What each control code does

- **`rs:clear`** cancels the placement, dismisses its observations and discards its entry. The
  pan is then ignored until it is emptied.
- **`rs:undo`** dismisses the last observation of the placement and recomputes the entry. It is
  one deep: a second undo in a row does nothing. Rescanning already fixes a *wrong* value;
  undo is for taking a value back to empty. It still works after a restart.
- **`rs:done`** ends the placement and writes the entry at once. The food may still be on the
  pan, so its weight is remembered and not filed a second time.

All three answer `ok: true` when they found nothing to act on. `ok: false` is a refusal.

**Every kind is matched explicitly.** `ApplyScanToComposition` has no fall-through arm. A kind
the grammar produces with no handler is refused by name (`UNHANDLED_SCAN_KIND`), still
`handled: true` so it cannot leak into the product lookup.

**A refusal goes to the phone.** The fridge has no display, so the head of household gets a
push, "Food scale: scan not used", with the reason (`tellRefusal` in `ScaleObservationService`).
The same reason is sent at most once a minute. A push that could not be delivered logs
`nutrition.scale.refusal_not_delivered`. With no head of household there is no scale service and
no push: look at the `applyScan.*` and `observation.service.*` lines.

**Case-sensitive throughout.** `DL:140` and `RS:clear` return `null`.

**The encoders validate and throw.** `encodeDensity`, `encodeContainer` and `encodeControl`
reject anything `parseScan` would decline. A code that encodes but does not parse would be
found only after the sheet is printed and laminated, so failing when the PDF is made is the
cheap option.

**Namespace.** Content barcodes use a colon grammar too (`<command>:<arg>` and
`<screen>:<command>`). Never name a screen `dl`, `ct` or `rs`.

---

## The math

`__app_modules/wellness/health/server/domain/nutrition/services/ScanNutritionService.mjs`.

```
net_g  = max(0, gross_g − (container ? container.grams : 0))
kcal   = round(net_g × level.kcal_per_g)
fat_g     = kcal × fat_pct/100     ÷ 9
carb_g    = kcal × carb_pct/100    ÷ 4
protein_g = kcal × protein_pct/100 ÷ 4
```

**Macros are stored as percent of calories, not grams.** They must sum to 100, which makes the
hand-authored density table self-validating — a typo fails a schema check instead of producing
a level whose macros don't reconcile with its own calorie count.

**Macro grams derive from the *rounded* calorie figure**, so stored macros reconcile against
the stored total rather than an intermediate nobody can see. `fat_g × 9 + carb_g × 4 +
protein_g × 4 === calories` is a pinned invariant. Rounding inside this module breaks it —
round at the storage boundary instead.

**Why net is clamped.** `gross < tare` is reachable whenever a container is scanned
against a nearly-empty dish, and the tare ladder rounds to the nearest 20 g, so the tare can
exceed the gross by a few grams legitimately. A negative net clamps to zero and sets
`clamped: true`; without it a 0 kcal entry would be counted with nothing to say why.

**Strict finite numbers, no coercion.** Every numeric input must be a finite `number` or
`ValidationError` is thrown — numeric strings included. Both upstream layers already coerce
(the scale path guards with `Number.isFinite`, `scaleConfig.mjs` coerces at config
load), so a string arriving in the domain is a defect. The rejected alternative,
`Number(x) || 0`, let `computeNet(NaN, …)` return `netG: NaN` — which JSON-serializes to
`null` with `clamped: false`, asserting the entry is fine.

A throw **fails safe**: the scale path catches it, keeps the calories where it can, and logs
what it left out. It never takes the relay down.

### Colours

A food's colour is its calories per gram: below 1.0 is green, below 2.4 is
yellow, anything denser is orange. Vegetables, fruits, salads and leafy foods
are always green (`CalorieColorService.mjs`).

### Error codes

| Code | Means | Remediation |
|------|-------|-------------|
| `INVALID_DENSITY_LEVEL` | a scanned level is out of range (`ScanVocabularyService`) | rescan |
| `MALFORMED_DENSITY_LEVEL` | the config table row is malformed (`ScanNutritionService`) | fix the YAML |
| `INVALID_GROSS_WEIGHT` / `INVALID_NET_WEIGHT` | non-finite weight | upstream defect |
| `INVALID_CONTAINER_TARE` | container is not an object, or `grams` unusable | fix the container row |
| `INVALID_MACROS` / `INVALID_KCAL_PER_G` / `INVALID_PER_100G` | density row fields | fix the YAML |

The first two are deliberately distinct: one means "rescan," the other "fix config," and a
caller branching on `err.code` must be able to tell them apart.

`macros` and `per_100g` are treated asymmetrically on purpose. A blank `per_100g` field
(`fiber_g:` with no value, which YAML parses as `null`) is tolerated as absent — a missing
secondary nutrient cannot fabricate calories. A blank `macros` field throws, because a zeroed
macro split *can* produce a plausible-looking wrong entry.

---

## Placements

One food put on the pan is one **placement**. It has an ID, which is also the ID of its food
log, and collects the evidence for one entry: the weight, the density and the container, in
any order. A placement is saved to disk before its first observation, so a restart continues
the same food and the same resting load. If the weight changed while the server was off, a new
placement starts (`nutrition.scale.recovered_load_changed`).

- **The last value of each kind wins.** Rescanning a density keeps both rows and uses the later one.
- **Scans made before a weight belong to the food about to be placed.**
- **Nothing carries over.** The next food on the pan starts a new placement and never inherits
  the previous density or tare. Without that, a second food weighed a few minutes later would
  be logged with a bowl and a density that belong to the first.
- **Evidence ages against the latest input.** A row counts when it is within 15 minutes of the
  newest one. An input more than 15 minutes after the last starts a new placement.
- **The pan going back to its resting load ends the placement.**

**Raw scale frames write nothing.** The firmware repeats its reading while the scale rests.
Only a stable weight that rises clearly above the resting load, or differs from the last one by
more than the dedup delta, appends a row. Two readings are treated as not food and logged as
`scaleNutribot.suppressed`: a weight equal to the configured storage weight, and a heavy jump
right after several quick placements. Pressing the scale's button records the live weight anyway.

## When the entry counts

Every new observation updates the same food entry.

| Evidence | Entry |
|---|---|
| Weight in grams and a density | Counted at once, with `settled: false` and a 72-hour review |
| Weight, no density | Kept pending and not counted until someone gives the density |
| A unit other than grams | Nothing is written (`non-gram-or-missing-weight`) |
| Gross weight at or above `containers.threshold_g` (150) and no container named | Counted, marked as unknown tare, and held for a person: the 72-hour clock never settles it |

A later weight or tare corrects the counted entry; it does not add a second one. After 25
seconds with no new input (`commit_quiet_sec`, never less than 5) the batch of evidence is
closed. That does not end the review.

Macros come from the density row. If the row's macros cannot be used, the calories are kept and
only the split is left out (`nutrition.scale.macros_skipped`). Fiber, sugar and sodium come from
`per_100g`; cholesterol stays unknown.

A failed write is retried after 30 seconds with the same IDs, so a retry cannot add the food twice.

---

## The observation ledger

Every scale signal is a durable row: `lifelog/nutrition/observations.yml` under the user's
data directory, with per-month cold archives in `lifelog/nutrition/archives/observations/`. A
row carries its kind (`weight` / `density` / `container`), its value and unit, the scale it came
from, its placement, a local timestamp, and a lifecycle status.

That lifecycle — `open | consumed | dismissed` — is a **separate field on a separate record**
from a food-log entry's `status`.

- `open` — not yet part of an entry, and a candidate for pairing.
- `consumed` — folded into a food-log entry, and pointing at it by that entry's item uuid.
- `dismissed` — set aside by `rs:clear`, `rs:undo` or a person in the day view. Dismissed rows
  are kept: they are the evidence someone needs when asking why a weight never showed up.

**A value is checked against its kind before the row is written.** A weight must be a finite
number, a density level one in the table, a container id a non-empty string. `NaN` is the case
that matters: it is not `null`, so it would look like a complete reading and file an entry whose
grams serialise to `null`.

**An open row is never archived, at any age.** Multi-row updates are all-or-nothing: an entry
consumes up to three rows, and two of them flipping while a third stayed open is a mismatch
nothing downstream could detect.

The day view reads these rows with `GET /api/v1/health/nutrition/observations` and acts on them
with `POST …/observations/:id/pair` and `…/dismiss`.

### Log events

| Event | Says |
|---|---|
| `observation.service.ready` | the scale path is wired and listening |
| `observation.service.skipped` / `.wireFailed` | it is not wired: there is no head of household, or the wiring threw. Fridge scans are refused while this holds |
| `nutriscan.config.invalid` | the density or container table is malformed; fridge scans are off, everything else runs |
| `nutriscan.macros.backfilled` | a density row had no `macros`, so the default for its level is used |
| `observation.appended` | a signal became a row |
| `nutrition.scale.placement_started` / `.placement_ended` | a food was put down, or lifted or marked done |
| `nutrition.scale.projected` / `.reconciled` | the entry was written, and what is still missing (`reason`) |
| `nutrition.scale.reconcile_failed` / `.recovery_failed` | the entry could not be written; it is retried |
| `observation.paired` / `.dismissed` | a person acted on a signal in the day view |
| `scaleNutribot.suppressed` | a placement was judged not to be food |
| `applyScan.*` | what a fridge-sheet code did, or why it was refused |

---

## Quick-input intake

A recording, a typed meal or a meal photo captured in the phone app reaches Nutribot over HTTP. The routes, headers, answers, device binding, daily allowance and retry rules are the shared quick-input intake: [`__docs/reference/core/quick-input.md`](../core/quick-input.md). This section is what Nutribot does with an input.

| Route | Input | Joins |
|---|---|---|
| `POST {app_host}/api/v1/nutribot/voice` | audio | `NutribotInputRouter.handleVoice` → `LogFoodFromVoice` → `LogFoodFromText` |
| `POST {app_host}/api/v1/nutribot/text` | `text/plain` | `NutribotInputRouter.handleText` → `LogFoodFromText` |
| `POST {app_host}/api/v1/nutribot/photo` | image | `NutribotInputRouter.handleImage` → `LogFoodFromImage` |

Each input becomes the event a Telegram message of that kind becomes and goes to `NutribotInputRouter`, the point where Telegram and the web capture already meet. From there the path is the existing one: the meal is logged, stamped unsettled, committed through the accept path and given its receipt. There is no response context, so the status message, the receipt with its Undo/Edit buttons and "I couldn't identify any food" all go to the user's Nutribot conversation in Telegram. The HTTP answer only says what happened to the input. The handlers are in `application/services/nutribotQuickInputs.mjs`.

Because it is the Telegram path, an open flow in the chat takes what comes next: a quick text or recording sent within 30 minutes of tapping Revise on an earlier log revises that log, as a Telegram message would.

### Seams added for an uploaded input

- **A photo as bytes.** `LogFoodFromImage` accepts `imageData.buffer`. The bytes are the source for the chat photo, the model and the photo store; nothing is downloaded and no file id is resolved. Such an image has nothing to fetch again, so a failed analysis offers no 🔄 Retry button. `NutribotInputRouter.handleImage` passes `payload.imageBuffer` through.
- **A recording as bytes** needed no seam: the voice path already takes `{ buffer, mimeType }` in place of a Telegram file id.
- **Outcome codes.** A no-food result carries `code: 'NO_FOOD'` and an empty transcription `code: 'EMPTY_TRANSCRIPTION'`, beside the `error` text they already had.

### What each outcome answers

| What Nutribot made of it | Answer |
|---|---|
| A meal was logged, or an open flow took the input | `200`, `duplicate: false` |
| No food found in the text, the transcript or the photo (`NO_FOOD`) | `422 unusable_input` |
| The bytes are not the image type they say | `422 unusable_input`, before any model is asked |
| No words in the recording (`EMPTY_TRANSCRIPTION`) | `422 empty_transcription` |
| Transcription is not configured (`VOICE_UNAVAILABLE`), or the AI gateway is off | `503 unavailable` |
| The transcriber could not be reached (`TRANSCRIBE_FAILED`), any other refusal, or a thrown error | `500 processing_failed`; may be retried |

### The day and meal an input belongs to

A meal photographed at lunch and uploaded at night belongs to lunch. When `X-Dayside-Recorded-At` is believed, the event carries `date` (the local date it was captured) and `bucket` (the meal for the local hour it was captured, by `getMealTimeFromHour`). These are the inputs the web capture already sends: `date` is the day the log is written to (for text and voice, the day the parse treats as today, so a date the words name still wins), and `bucket` sets the meal unless the words name one. The log's `createdAt` stays the time it was processed.

With no believable captured time neither is sent, and the input is filed as a Telegram message is: today, by the clock.

### Once per input

Nutribot has no id of its own for an uploaded input, so the ledger alone (`users/<username>/apps/nutribot/quick_input_ledger.yml`) records that an input was processed. It is noted the moment the router returns. If the router throws after the meal was saved and before it returns, the retry logs the meal a second time; the capture path is written not to throw once the meal is saved (delivery failures are caught), so this needs a store failure at that moment. A second receipt in the chat is the sign, and Undo removes it.

A failed attempt sends its own message to the chat (for example "I couldn't reach the transcriber"), so an input retried through an outage leaves one such message per attempt, up to the day's attempts.

### `/text` answers two shapes

`/api/v1/nutribot/text` already answered another shape of request: `text` in a JSON body, a form or the query string. It still does, as one of the [direct-input routes](#direct-input-routes). A `POST` whose body is JSON or a form is always the earlier shape. Any other `POST` that names a device or an input id, or whose body is `text/plain`, is a quick input. So on this one path a JSON or form body sent by a quick-input client is answered by the earlier route (and its guard), where the other quick-input routes answer `415`.

### Nutrient values: unknown is not zero

A food's nutrients are a map of name to number. A nutrient nobody stated is
unknown, and it is held as `null` (or left out of the map), never as 0. A 0
always means someone stated zero.

- The one list of nutrients is `NUTRIENTS` in
  `__app_modules/wellness/health/portable/contracts/health/nutrients.mjs`: key,
  unit, label. `NUTRIENT_KEYS`, `MACRO_KEYS` and `MICRO_KEYS` are derived from
  it; nothing else declares them.
- The core eight (calories, protein, carbs, fat, fiber, sugar, sodium,
  cholesterol) each have their own field on a food row. Calories and the three
  macros default to 0. The other four stay `null` until stated.
- Any other nutrient (potassium, calcium, and so on) is kept in the row's
  `nutrients` map. A name that is not on the list is still kept if it is a plain
  name with a number. `FoodItem.nutrients` gives everything the food states;
  `FoodItem.extraNutrients` gives the part outside the core eight.
- Rows written before this stored 0 for a nutrient nobody stated. Files are not
  rewritten. On read, `readStoredMicros` treats a stored 0 as unknown unless the
  row has provenance for that nutrient, a `microsSource`, or the person edited
  the field. A group row (a dish header) keeps its zeros.
- Day totals add only numbers, so an unknown adds nothing. The coverage figure
  beside each total says how many of the day's foods stated that nutrient.

### Quick-input config

Device binding, on the device's entry in the household devices file:

```yaml
devices:
  <device key>:
    quick_input:
      nutribot: [<username>, ...]
```

Daily allowance, in the nutribot app config (defaults shown). The three kinds count against the same day:

```yaml
quick_input:
  daily_inputs: 60
  daily_megabytes: 200
```

At the defaults one user's day is at most 60 inputs and 240 attempts. With no retries that is 60 food-detection requests (chat for text and voice, vision for a photo) and, for recordings, 60 transcriptions. The ceiling with retries is in the [shared page](../core/quick-input.md#daily-allowance-and-what-a-day-can-cost).

### What is logged

The capture use cases log what was typed or said by its length, the model's answer by its length, and an image by its byte count; a `data:` URL is never logged. This holds for Telegram and web captures too. The parsed result is still logged as before: item labels, grams and colors in `logText.parsed`, and density findings. Those are derived from the input and name the foods in it.

---

## Direct-input routes

Three older routes log food from a plain HTTP request, by any method, and can call paid models on the way (`/upc` classifies and estimates with a model, `/image` reads the photo with one, `/text` parses with one):

| Route | Takes | Runs |
|---|---|---|
| `/api/v1/nutribot/upc` | `upc` in the query or a JSON body; a bare 8 to 14 digit query key | `LogFoodFromUPC` |
| `/api/v1/nutribot/image` | `img_url` | `LogFoodFromImage` |
| `/api/v1/nutribot/text` (earlier shape) | `text`, optional `date` | `LogFoodFromText` |

To send a photo by URL, use `/image` with an `X-Dayside-Device` header from a device bound for Nutribot.

Each sits behind one guard (`api/handlers/directInputGuard.mjs`, rules in `application/services/NutribotDirectInput.mjs`). Answers to a request it lets through are unchanged: `{ok: true, result, durationMs}`.

### Who may call

A request is refused unless it is one of these:

| Caller | Must present | Acts for |
|---|---|---|
| A household device | `X-Dayside-Device: fleet:<device key>`, with the device bound for Nutribot (`quick_input.nutribot` on its entry in the devices file) | The user it names (`user`, or `member`), who must be in the device's list. Naming a user is required |
| A signed-in user of the web app | A valid session (cookie or bearer token), the app's own origin, and the `X-Dayside-Device` header the app sends on every call | Themselves only |
| Anyone, on a route the household has opened | Nothing. Only where `direct_input.allow_unbound.<route>` lists users | A listed user it names; the first listed when it names none |

There is no fallback to the head of household on any of them.

Always refused, whoever the caller is:

- A request whose `Origin` is not this app's own, and every `OPTIONS` (`403 cross_origin`). The paths are off the app-wide CORS handler, so no answer carries an `Access-Control-Allow-*` header.
- A request a browser marks as coming from another site (`Sec-Fetch-Site: cross-site` or `same-site`). A `GET` carries no `Origin`, so this is what stops a link or an image tag on another page from logging food, on an opened route too. A session cookie alone is not enough for the same reason: it rides along on such a request, and a custom header cannot.
- A body declared over 64 KB (`413 too_large`), before it is read.

| Status | `error` | When |
|---|---|---|
| 400 | `user_required` | A bound device named no user |
| 400 | `invalid_input_id` | `X-Dayside-Input-Id` sent and malformed |
| 403 | `cross_origin` | Another origin or site; any preflight |
| 403 | `device_not_allowed` | None of the three callers above |
| 404 | `unknown_user` | The user has no Nutribot conversation |
| 413 | `too_large` | Body over 64 KB (`maxBytes` in the answer) |
| 429 | `daily_limit` | The user's Nutribot day is used up (`limit`, `retryAfterSeconds`, and a `Retry-After` header) |
| 503 | `unavailable` | No ledger to count in |

All carry `ok: false` and a `message`. The handlers' own refusals (`Missing required parameter: upc`, a barcode that is not a food code) are as before.

### The day, and once per id

These routes count against the same per-user Nutribot day as the quick inputs (`quick_input.daily_inputs`, `daily_megabytes`, and the attempts cap), checked before the operation runs. Each request is one input.

A caller that sends `X-Dayside-Input-Id` is processed once for that id on that route, and a repeat answers `{ok: true, duplicate: true}`. A caller that sends none (the barcode app) is not deduplicated: there is nothing to tell a repeat from a second scan.

### Opening a route to a caller that cannot send a header

One documented caller cannot name a device: the barcode scanning app (`GET /upc`, see `runbooks/binary-eye-nutribot-upc-scanning.md`). It keeps working only where the household opens the route, in the nutribot app config:

```yaml
direct_input:
  allow_unbound:
    upc: [<username>, ...]       # the barcode app
```

Off unless set, per route; `image` and `text` can be opened the same way and have no known caller that needs it. An opened route takes a request from anything that can reach it, for the listed users only: on `/upc` that is any device on the household network or VPN. The cross-site refusals and the daily allowance still apply, so the exposure is bounded by the user's day (60 inputs, 240 attempts at the defaults). Closing it means a caller that can send `X-Dayside-Device`, or putting the route behind the phone app's quick inputs and leaving the setting out.

### What is logged

`nutribot.direct.admitted` (`route`, `via`: `device`, `session` or `unbound`, `username`, `deviceId`) and `nutribot.direct.rejected` (`route`, `reason`, `status`). The handlers log a typed meal by its length, and an image by the start of its web address.

---

## Scale and sheet config

Everything lives in the `nutribot:` block of `data/household/hardware/scales.yml`, and the
printed sheet is generated from the same tables the parser reads. Schema:
[`__platforms/esp32/targets/kitchen-relay/config.example.yml`](../../../__platforms/esp32/targets/kitchen-relay/config.example.yml).

```yaml
- level: 9
  label: "Oil"
  emoji: "🫒"
  kcal_per_g: 8.5
  macros:   { fat_pct: 98, carb_pct: 1, protein_pct: 1 }
  per_100g: { fiber_g: 0, sugar_g: 0, sodium_mg: 2 }
```

`kcal_per_g` must rise strictly from one density row to the next. **Config is cached at
startup:** a change to a container or density needs a backend restart. A changed value also
needs a new card, because the old card still carries the old number.

**Make the tare table a ladder, not an inventory.** Weigh the vessels, round to the nearest
20 g, and give one card to every group that lands on the same number. Rounding costs at most
10 g against the measurement, under 7% of the 150 g minimum gross weight and inside the spread
between two bowls of the same kind. Rungs far enough apart mean that picking the neighbouring
card by mistake changes little.

### Printing the sheet

`GET /api/v1/sheets/:id.pdf` serves the PDF, and `npm run sheet` makes one locally. The layout
and renderer belong to `__capabilities/printable-sheets/`; the density and container cards come
from `NutritionSheetProviders.mjs`. Foods on the sheet are plain labels: there is no food code.
Print one page and scan it in kitchen light before laminating.

---

## Known limits

- **One person.** The scale path is wired to the head of household; every scale entry belongs
  to them, whoever is cooking.
- **An entry with no density stays uncounted** until someone answers it in Health's Needs review
  or scans a density for the same placement.
- **At most 20 uncounted placements per scale are rechecked** at each new placement and at
  startup. Older ones keep the entry they already wrote.
- **There is no memo step and no food code** in the grammar.

---

## Web app surface

The Health app writes to the same food log. A scale entry and an entry typed, spoken,
photographed or scanned land in the same day, are summed by the same `BudgetService`, and show in
the same Today log. An open Today page picks up a scale entry on its next refresh (every 15
seconds, or when the page gets focus).

## Related

- [Barcode scanning](../barcode-scanning/README.md) — how a scan reaches the server and who
  takes it.
- [`__platforms/esp32/targets/kitchen-relay/README.md`](../../../__platforms/esp32/targets/kitchen-relay/README.md)
  — firmware, flashing, scale protocol and the tuning knobs.
