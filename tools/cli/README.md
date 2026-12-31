# dscli — Dayside Station CLI

Single-binary CLI exposing Dayside Station skills and services as composable shell subcommands. Built for AI coding agents, shell users, and ad-hoc automation. JSON-first output. No backend startup needed for most commands (direct-import application services).

See `ops:docs/superpowers/specs/2026-05-02-dscli-design.md` for the full design.

## Usage

```bash
# Top-level help
dscli --help
dscli <subcommand> --help

# System
dscli system health
dscli system config devices

# Home Assistant
dscli ha state light.office_main
dscli ha list-devices --domain light --area office
dscli ha list-areas
dscli ha resolve "office main"

# Content
dscli content search "workout playlist" --take 5
dscli content resolve plex:642120
dscli content list-libraries

# Memory
dscli memory get notes
dscli memory list

# Finance
dscli finance accounts
dscli finance balance Fidelity
dscli finance transactions --from 2026-04-01 --to 2026-04-30 --tag Groceries
dscli finance accounts --direct  # bypass app server, hit Buxfer directly

# Concierge agent inspection (read-only)
dscli concierge satellites
dscli concierge transcripts --days 3
dscli concierge transcripts --satellite office
dscli concierge transcript <id>

# Devices: __docs/reference/devices/audit.md and commands.md
dscli device status                      # how each one is, and what is wrong
dscli device logs den-tv --lines 50
dscli device screenshot den-tv --out den.jpg
dscli device reload den-tv --allow-write # refused while somebody is using it
dscli device list --role relay
dscli device peripherals
dscli device audit                       # our build, trusted, and whose is it?

# Starter Library packs (ids go before the flags)
dscli packs list
dscli packs preview music films          # credits, size and the reviewId

# Write commands (require --allow-write per invocation)
dscli packs install music films --review REVIEW_ID --allow-write
dscli packs disable music --allow-write
dscli ha toggle "office main" on --allow-write
dscli ha call-service light turn_on light.office_main --data '{"brightness":128}' --allow-write
dscli memory write notes "remember to call dad" --allow-write
dscli memory delete notes --allow-write
dscli finance refresh --allow-write
dscli system reload --allow-write
dscli system reload --app concierge --allow-write
dscli content play plex:642120 --to livingroom-tv --shader dark --allow-write

# Plex or Immich (the token or key comes from standard input)
dscli connections status plex
dscli connections connect plex --url http://plex:32400 --allow-write < token-file
dscli connections disconnect plex --allow-write
```

All commands return JSON to stdout on success (exit 0) and a JSON error envelope to stderr on failure (exit 1+). Pipe to `jq` for reshaping.

## Life interviews

Claude or Codex can conduct an interview with `dscli life`. Run from the installed checkout with `node tools/cli/dscli.mjs life --help` if the shell has no `dscli` command.

### Start with one question

Ask the interviewer to read the next topic, ask one question, and show you what it proposes to save. It should use your wording and leave any inference unrecorded until you confirm it.

```sh
dscli life context interview
dscli life context interview goals
dscli life context sources
```

The first command selects the first gap in purpose, values, beliefs and goals. A named topic reopens it with the existing answers. The result contains a question, the current records for this topic and a suggested save command. Once those topics all have answers, use `context briefing` or choose another topic. No interview transcript is stored automatically.

### Set up access

- Use the same explicit installation data root as the server. Supply the person's ID with `DSCLI_USER_ID` or `--user`. This is the person identifier in the account membership.
- On a scoped installation, each `cli.life.<action>` needs its own [delegated CLI binding and person-specific grant](../../__docs/reference/iam/workloads.md). The private operator listener checks the command, household, data root and person. Scoped commands reject a backend override.
- For live records, inject the account's current bearer token from the station's scoped `POST /api/v1/auth/token` sign-in through `DSCLI_SESSION_TOKEN`. Keep credentials out of prompts, command arguments and repository files. The CLI checks `GET /api/v1/auth/me` before every operation. The signed-in person must match the command and the household must match the scoped binding. Source permissions still apply. The normal backend is `http://localhost:3111`. Only loopback may use plain HTTP.
- Local document conversions and `context sources` need no account token. The installed CLI guard still runs. They use only supplied text and portable code. They never open a path, follow links or upload a file.

### Read context and save an answer

Use the smallest relevant read. Each command prints one JSON result. Write commands take JSON on standard input and require `--allow-write` every time. These examples use synthetic answers. For real interviews, supply input through a private pipe. A write audit records the command, topic and outcome only.

```sh
dscli life context goals
dscli life plan goal --allow-write <<'JSON'
{"name":"Walk after lunch","why":"Get outside","tracking":{"source":"manual","focus":"pending","days":[1,3,5]}}
JSON
dscli life context goals
```

Use the returned goal ID with `plan patch goalTracking`. Supply `{ "goalId": "...", "date": "2026-12-28", "done": true }` to check in or `false` to undo. Send `goalId` and `tracking` together to change [the source or focus days](../../__docs/reference/life/goal-tracking.md). Read back the goal to verify it. Use `plan transition ID` with a state from the goal's `validTransitions`.

| Intent | Read | Write |
| --- | --- | --- |
| Purpose, values and beliefs | `context plan`, `context beliefs` | `plan purpose` sets `statement`. `plan value` appends a name and description. `plan belief` takes `if_hypothesis` and `then_outcome`. `plan evidence ID` adds evidence. |
| Goals and priorities | `context now`, `context goals`, `context goal ID`, `context drift` | `plan goal`, `plan transition ID`, `plan patch goalTracking` |
| Check-ins | `context cadence`, `context schedule`, `context ceremony TYPE` | `plan ceremony TYPE` with `enabled`, then `plan complete TYPE` with the responses |
| Lifelog and photographs | `log day DATE`, `log range START END`, `log location DATE`, `photos search` with `date` or `text`, `photos albums` | The source owns each record. Photo search returns metadata. |
| Journal | `journal` returns Journalist Markdown | `record` with `text`. Reuse the same `inputId`, `recordedAt` in epoch milliseconds and text after an uncertain result. |
| Private reflection | `reviews list`, `reviews due`, `reviews load` with `id` | `reflect create`, `save`, `moments`, `seal` or `followup` |

To revise a collection with `plan patch`, read the current plan first. The sections `goals`, `values`, `beliefs`, `qualities`, `rules` and `anti_goals` take the **entire replacement array**. Prefer the single-record commands above. Confirm the full change before replacing a collection.

For a [review](../../__docs/reference/life/review.md), start with `{ "question": "What made this week different?", "period": { "start": "2026-12-21", "end": "2026-12-28", "zone": "UTC" } }`. The end date is exclusive. Load with the returned `id`. Save the current `id` and `revision` with the changed section, such as `memory` containing an array of recollections. Use the latest revision for every subsequent step. On a 409, reload and reconcile changes. Ask for an explicit decision before sealing. The [review access runbook](../../__docs/runbooks/life-review-access.md) explains how to retain access on enforcing installations.

### Bring local stories and workbooks

Use `context read-book` with `{"module":"portrait"}` to get the existing interview prompts, field template and an empty list. The other modules are `patterns`, `vision`, `projects`, `practices`, `experiments` and `commitments`. Include `markdown` to reopen a workbook. Pass `module` and `entries` to `plan write-book`. Each entry is an array of revisions, newest first. Preserve earlier revisions.

```sh
dscli life context read-book <<'JSON'
{"module":"projects"}
JSON
dscli life reflect write-story --allow-write <<'JSON'
{"title":"A teacher","body":"We first met in the workshop.","reference":{"type":"People","name":"Lee","key":"People/lee"}}
JSON
```

Both file writers return a `markdown` field. Save that field to a new private file to keep the work and reopen it in Life. Use `reviews read-story` with `{markdown,path?}` or `{files:[{path,text}]}` to read selected Markdown and YAML and build the Atlas index. For a chapter, use `title`, `body`, optional dates and comma-separated `people`, `places` and `themes`. Use `related` for links to Volume Zero profiles. A profile uses `reference` as shown above. Keep the source files until you have checked the result.

## Write commands and policy

State-changing commands require the `--allow-write` flag on every invocation. Without it the command exits 2 with `{error: 'allow_write_required', command, message}`. This is a deliberate friction surface — agents and humans must explicitly opt into mutation per command.

Each successful write is appended as a JSON line to `data/household/cli-transcripts/YYYY-MM-DD.ndjson` (or `/tmp/dscli-cli-transcripts/` when the data path is unwritable, e.g. on dev hosts where the volume is Docker-owned). Sensitive arg keys (`token`, `password`, `apiKey`, `authorization`) are redacted in the audit entry.

```bash
# Read — works without --allow-write
dscli ha state light.office_main

# Write — needs --allow-write
dscli ha toggle light.office_main on --allow-write

# Inspect today's audit log
cat data/household/cli-transcripts/$(date -u +%Y-%m-%d).ndjson | jq .
# (or /tmp/dscli-cli-transcripts/ if running outside the container)
```

The CLI satellite identity (`id: cli`) lives in `data/household/config/concierge.yml.satellites`. Adjust `scopes_allowed` there to grant or revoke access; the CLI inherits whatever's listed.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Success, JSON to stdout |
| 1 | Operation failed (not found, denied) |
| 2 | Usage error (unknown subcommand, missing arg) |
| 3 | Config error (missing auth, dataDir not set) |
| 4 | Backend not reachable (only for commands that need the running backend) |

## Environment

| Variable | Purpose |
|---|---|
| `DAYSIDE_BASE_PATH` | Path containing `data/` and `media/` (required for service-backed commands) |
| `DSCLI_BACKEND_URL` | Override backend base URL for `system health` etc. (default `http://localhost:3111`) |
| `BUXFER_EMAIL` / `BUXFER_PASSWORD` | Used by `dscli finance --direct` when set (no docker exec needed) |

## Installation

### Inside the project (dev/local)

```bash
node tools/cli/dscli.mjs <subcommand> ...
# OR after npm install:
npx dscli <subcommand> ...
```

### Host-wide (prod host with Docker)

If `dscli` should be callable from anywhere on the host (and the data volume isn't readable as the current user — typical on the prod host), install the wrapper that exec's into the container:

```bash
sudo sh tools/cli/scripts/install-host-wrapper.sh
dscli --help
```

The wrapper is a one-line `exec sudo docker exec -i dayside-station node /usr/src/app/cli/dscli.mjs "$@"`. It assumes `docker exec dayside-station` is sudo-allowed (see `/etc/sudoers.d/claude` on prod hosts).

## Concierge transcripts

The concierge agent writes one JSON transcript per request to `{mediaDir}/logs/concierge/YYYY-MM-DD/{satellite}/{ts}-{reqid}.json`. Inspect them with:

```bash
# List recent transcripts (default last 7 days)
dscli concierge transcripts --days 3 --satellite office | jq '.transcripts[].id'

# Dump one (recursive scan finds the most recent matching id)
dscli concierge transcript <id> | jq .
```

The full `concierge ask` (streaming agent invocation from the shell) is intentionally deferred — it requires `DAYSIDE_BRAIN_TOKEN_<ID>` env vars to be provisioned for each satellite identity. Once those are in place, the streaming command can be added with the same Bearer-auth path the voice satellites use.

## Adding a new command

1. Create `tools/cli/commands/<name>.mjs` exporting `default { name, description, requiresBackend, run(args, deps) }`.
2. Add the name to `KNOWN_SUBCOMMANDS` in `tools/cli/dscli.mjs`.
3. If the command needs an application service, add a memoized factory to `tools/cli/_bootstrap.mjs` and expose it via the `deps` bag in `tools/cli/dscli.mjs`.
4. Add `tests/unit/cli/commands/<name>.test.mjs` following the `system.test.mjs` pattern (in-process, fake deps).

## Existing CLI tools

### Gaming artifacts

`gaming-artifacts.cli.mjs verify GAME_ID` is the read-only mounted-artifact
gate. It validates the rules/content ownership split, invokes the declared rule
module's definition validator, and prints stable rules, content, and composed
definition hashes. It resolves the data root from `DAYSIDE_DATA_PATH`, then
`DAYSIDE_BASE_PATH/data`, or accepts `--data-dir DIR`.

### Scripture

Scripture work has two distinct sources. Choose deliberately:

1. **Dayside Station readalong corpus** — authoritative text for content
   authoring in this repository. For the NIrV, read the chapter YAML directly
   from:

   ```text
   {dataDir}/content/readalong/scripture/{ot,nt}/nirv/
   ```

   Filenames are `<first-verse-id>-<book-slug>-<chapter>.yml`; for example,
   `17656-isaiah-1.yml`. Each row contains the canonical `verse_id`, printed
   verse number, formatting metadata, and exact translation text. Do not write
   a prompt or correct answer from memory: open this file and copy the
   answer-bearing phrase from its `text` field.

2. **Scripture database client** — the reusable lookup/search design in the
   sibling BoMOnlineWorkspace checkout:

   ```text
   ../BoMOnlineWorkspace/cli/scripture-client.mjs
   ```

   This is a MySQL-backed module, not a Dayside Station runtime dependency. It
   is the reference implementation for a general scripture client: reference
   parsing through `scripture-guide`, verse-id lookup, translation selection,
   text search, reference detection, and output sanitization.

#### Reading exact NIrV text

Set the data root once, then resolve the chapter by filename rather than
assuming its leading verse id:

```bash
SCRIPTURE_ROOT="$DAYSIDE_BASE_PATH/data/content/readalong/scripture"
rg --files "$SCRIPTURE_ROOT/ot/nirv" | rg '/[0-9]+-isaiah-1\.yml$'
sed -n '1,120p' "$SCRIPTURE_ROOT/ot/nirv/17656-isaiah-1.yml"
```

The corpus preserves editorial layout markers such as `§`, `¶`, `▼`, and
`/_`. They are useful to renderers but are not part of an answer. Strip them
only for comparison or display; never silently paraphrase the underlying
words.

For course worksheets, the correct answer must be a contiguous phrase in the
cited verse or verse range. Distractors are authored, but must:

- be plausible members of the answer's category;
- not occur anywhere in that lesson's assigned reading;
- not repeat another answer or distractor in the lesson; and
- never encode a fixed answer position, because worksheet issuance shuffles
  choices.

#### Using the database client reference

The reference client exports functions rather than a command-line dispatcher:

| Export | Purpose |
|---|---|
| `lookup({ ref, version })` | Resolve an English reference and return verses |
| `lookupIds({ verseIds, version })` | Fetch canonical verse ids directly |
| `search({ query, version, book, volume })` | Search translation text |
| `detect(text)` | Find scripture references embedded in prose |
| `listVersions({ lang, volume })` | Inspect available translations |
| `closeConnection()` | Close the cached MySQL connection |

It reads `MYSQL_HOST`, `MYSQL_PORT2`/`MYSQL_PORT`,
`MYSQL_USER2`/`MYSQL_USER`, `MYSQL_PASSWORD2`/`MYSQL_PASSWORD`, and optionally
`SCRIPTURE_DB` (default `scripture.guide`). Example:

```js
import {
  lookup,
  search,
  closeConnection,
} from '../../BoMOnlineWorkspace/cli/scripture-client.mjs';

const passage = await lookup({ ref: 'Isaiah 1:16-18', version: 'NIRV' });
const matches = await search({ query: 'new heart', version: 'NIRV', book: 'Ezekiel' });
await closeConnection();
```

Use the database client for discovery and cross-version searches. Use the
checked-in/YAML readalong corpus as the final authority when authoring
Dayside Station content, so validation is reproducible without a database.

#### Printed-page tools

The NIrV text does not contain physical page numbers. Those belong to the
specific *NIrV Adventure Bible for Early Readers* printing. The live index is
the one the Come Follow Me course names in `reader.page_index`:

```text
{basePath}/media/school/scripture/come-follow-me-ot-2026/bible/nirv-adventure-bible-for-early-readers/mapping/2014-inferred/page-index.yml
```

The tools fall back to the legacy
`{dataDir}/content/school/scripture/nirv-adventure-early-readers/page-index.yml`
when the live index is absent.

The Book of Mormon, D&C and Pearl of Great Price have their own observed index,
parsed from the 2013 English triple combination's running heads:
`{basePath}/media/school/scripture/triple-combination/english-2013/page-index.yml`.
Its three page sequences (`section: bom|dc|pgp`) are independent, so always
cite the section with the page.

Available commands:

```bash
# Resolve references found in prose to printed pages
node tools/cli/bible-lesson-pages.mjs "Isaiah 1:16-18 and Isaiah 2:2-4"

# Verify the complete physical page index against the NIrV corpus
NIRV_CORPUS="$DAYSIDE_BASE_PATH/data/content/readalong/scripture" \
  node tools/cli/bible-page-index-verify.mjs --verbose

# Typeset a printable chapter-to-page index
node tools/cli/bible-page-index-pdf.mjs /tmp/nirv-page-index.pdf
```

Override the default edition index with `PAGE_INDEX=/path/to/page-index.yml`.

#### Inferred edition index

When a physical printing has a table of contents but no complete scan,
`bible-page-infer` builds a separately identified, confidence-aware page index
from the NIrV corpus and the legacy scanned edition. It never overwrites the
observed edition index.

```bash
# Build the inferred 2014 Early Readers index and its density report
node tools/cli/bible-page-infer.mjs estimate
node tools/cli/bible-page-infer.mjs analyze

# Validate coverage, physical anchors, and the independent Mark holdout
node tools/cli/bible-page-infer.mjs validate

# Apply paper-verified chapter anchors later (checks.yml contains
# `anchors: [{ ref: 'Isaiah 40:1', page: 873 }]`)
node tools/cli/bible-page-infer.mjs calibrate --anchors checks.yml

# Preview or apply a course locator migration
node tools/cli/bible-page-infer.mjs rewrite-course --index /path/to/page-index.yml
node tools/cli/bible-page-infer.mjs rewrite-course --index /path/to/page-index.yml --apply
```

The generated index carries `observed`, `inferred-high`,
`inferred-medium`, or `inferred-low` evidence. Learner worksheets keep the
ordinary `Page N` wording; the evidence is retained in source metadata for
adult review.

#### Worksheet authoring check

Course lessons use the worksheet pipeline:

```bash
DATA_DIR="$DAYSIDE_BASE_PATH/data"

node tools/cli/school.mjs worksheet validate \
  scripture/come-follow-me-ot-2026/<lesson-slug> \
  --data-dir "$DATA_DIR"

node tools/cli/school.mjs worksheet issue \
  scripture/come-follow-me-ot-2026/<lesson-slug> \
  --data-dir "$DATA_DIR" --profile lower --seed review

node tools/cli/school.mjs worksheet render \
  scripture/come-follow-me-ot-2026/<lesson-slug> \
  --data-dir "$DATA_DIR" --profile upper --seed review \
  --learner preview --learner-name Preview --out /tmp/scripture-review.pdf
```

`validate` proves the schema can issue both learner profiles. It does **not**
prove that questions are faithful, answers are extractive, or distractors are
pedagogically sound; those require a source-text audit and human review.

#### Decoy audit

`node tools/cli/school.mjs decoys audit <subject/course>` is the read-only release
gate for answer/decoy *format* cues. It treats one question (not each of its
decoys) as the paired observation and reports every answer that is at least 25%
longer or shorter than every decoy. Character counts use learner-visible text:
TeX authoring syntax such as `\\times` and fraction braces is normalized before
measurement. A course passes when the absolute mean paired difference is at
most one word and five visible characters, neither unique-correct-length-extreme
rate exceeds 40%, and all banks parse. Deterministic two-sided sign-permutation
values remain diagnostic: with large banks, trivial and educationally harmless
differences otherwise become statistically significant. This audit cannot judge
substance or plausibility; source-text review and independent author review do
that. Run with `--trials 200000` before approval; `all` defaults to 20,000 for
faster discovery. `decoys verify <subject/course>` also checks that the staged
`decoy-audit.yml` fingerprint matches the live choice pools.

### `tools/cli/gaming-assets.cli.mjs`

Private game-art audit and preview tool for `media/games/_common`. It inventories PNG source facts and hashes, validates curated YAML manifests, renders categorized contact-sheet PNGs, creates frame-animation GIFs, and renders small YAML composition previews without starting the frontend.

```bash
npm run gaming:assets -- inventory --out /tmp/gaming-inventory.yml
npm run gaming:assets -- sheet --out /tmp/gaming-sheet.png --source sprites/Cute_Fantasy/Tiles
npm run gaming:assets -- frames --source assets/default/actors/npcs/premade/farmer-bob.png --cell 16x32 --out /tmp/farmer-grid.png
npm run gaming:assets -- organize-plan --source sprites --target assets --out /tmp/gaming-organization.yml
npm run gaming:assets -- validate --manifest /path/to/pack.yml
```

`sprites/` is retained as raw vendor provenance; `organize-apply` creates a collision-checked canonical `assets/` tree rather than renaming it. See [gaming-assets/README.md](gaming-assets/README.md) for the catalog format, animation, composition-preview, migration, and safety details.

`tools/cli/buxfer.cli.mjs` is the original Buxfer-direct CLI; it stays as-is for now and will eventually be folded into `dscli finance --direct`.

### `tools/cli/fitness.cli.mjs`

One entry point for every fitness session and Strava operation. It replaced thirteen
standalone scripts (`heal-fitness-sessions.cli.mjs`, `merge-fitness-sessions.cli.mjs`,
`strava.cli.mjs`, the `backfill-*` family, …) that each carried their own bootstrap, their
own argv parser, and — three times over — their own copy of the Strava OAuth refresh logic.

```bash
node tools/cli/fitness.cli.mjs                          # groups and commands
node tools/cli/fitness.cli.mjs <group>                  # one group's commands
node tools/cli/fitness.cli.mjs <group> <cmd> --help     # full usage for one command
```

| Group | Covers |
|-------|--------|
| `session` | surgery on stored session YAML: `scan`, `heal`, `merge`, `split`, `reconstruct` |
| `media` | linking sessions to what was playing: `enrich-plex`, `backfill-memory`, `backfill-primary` |
| `strava` | API CRUD (`me`, `list`, `get`, `update`, `delete`, `create`, `streams`, `token`, `refresh`) plus reconciliation (`match-home`, `backfill-calories`, `backfill-enrichment`, `push`) |

A bare command name works when it is unique across groups, so `fitness.cli.mjs heal …` and
`fitness.cli.mjs session heal …` are equivalent.

**Every mutating command is dry-run by default** — pass `--write` or `--apply` (per the
command's own help) to commit. `session merge` is the exception worth knowing: it writes and
deletes source files, so preview it with `--dry-run` first.

Commands live in `cli/lib/fitness/`, one module per operation, each exporting
`{ spec, run(argv, ctx) }`. To add one:

1. Create `cli/lib/fitness/<name>.mjs` with a `spec` (`name`, `summary`, `usage`, `details`)
   and an `async run(argv, ctx)`.
2. Register it in the `GROUPS` map in `tools/cli/fitness.cli.mjs`.
3. Parse flags with `parseArgs` from `./argv.mjs`; take paths and YAML helpers from `ctx`
   (never re-derive `baseDir` or call `dotenv.config()`); throw `CliError` instead of
   calling `process.exit()`.
4. Keep module import **side-effect free** — the dispatcher imports every module just to
   build help text, so all work belongs inside `run()`.

### `tools/cli/compare-queries.cli.mjs`

Whether a household's own files still answer the same: each display's shelf, by the query model and by the reader it is to
replace; and with `--save` before a change and `--against` after it, each saved query's queue and menu tile. It only reads,
and starts no server.

```
DAYSIDE_BASE_PATH=... node tools/cli/compare-queries.cli.mjs [--date YYYY-MM-DD] [--only <name>] [--json] [--save <file>] [--against <file>]
```

Away from the server, set `DAYSIDE_ENV` to the machine's name in `services.yml`. The exit code is 1 when anything differs.
See [Saved queries](../../__docs/reference/content/queries.md).

### `tools/cli/concert-index.cli.mjs`

Evidence for where the music and the talk are inside each native chapter of a concert video. It names nothing and writes no sidecar: the evidence is for a person or agent to judge.

```
concert-index: where the music and the talk are inside a concert video

  chapters <media> [--out chapters.json]
      List the file's native chapter markers as [{index, start, end, title}].
  classify <media> --out <dir> [--python <bin>]
      Score every second for music, speech, applause and the like (PANNs);
      write <dir>/events.json. Runs audio-events.py with uv, or with <bin>.
  evidence --chapters <chapters.json> --classified <dir> [--srt <file>] [--out evidence.json]
      Inside each chapter: the music span, its performances, speech runs
      (before/between/after the music) and long gaps, with subtitle text.
      --chapters takes the chapters output or any [{title, start, end}] list.
  clips <media> --at 120,305.5 [--pad 6] --out <dir>
      Cut a 360p review clip centred on each boundary.
```

Typical run: `chapters`, then `classify` where the media lives, then `evidence` from their output. `classify` needs [uv](https://docs.astral.sh/uv/) (the script declares its own dependencies), or `--python` pointing at an interpreter with `panns_inference`, `torch` and `numpy` installed. The first run downloads the model checkpoint.

## Piano tablet Bluetooth controls

The piano tablet's Bluetooth roles (the MIDI link and the speaker) are served by the
Dayside Station Android app's `bluetooth-controls` capability. Use the generic device
CLI against its routes (`GET /bluetooth`, `POST /bluetooth/{scan, scan/stop, pair,
unpair, connect, disconnect, pairing, power}`; see `__docs/reference/android/README.md`):

```bash
node tools/cli/dayside-device.cli.mjs piano get /bluetooth
node tools/cli/dayside-device.cli.mjs piano post /bluetooth/scan '{"durationMs":12000}'
node tools/cli/dayside-device.cli.mjs piano post /bluetooth/connect '{"address":"AA:BB:CC:DD:EE:FF","profile":"midi"}'
```

An accepted request reports acceptance; read `GET /bluetooth` for the observed bonding
and connection state.

