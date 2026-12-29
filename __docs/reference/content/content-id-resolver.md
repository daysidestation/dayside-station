# ContentIdResolver

`ContentIdResolver` turns a content id into `{ source, localId }`, or `null` when nothing matches.

**Source:** `__capabilities/content-catalog/server/application/ContentIdResolver.mjs`
**Built in:** `createContentQueryContext` (`__capabilities/content-catalog/server/composition/api-context.mjs`)
**Tests:** `tests/isolated/assembly/content/ContentIdResolver.test.mjs`

---

## Order of checks

First match wins. The prefix is compared in lower case.

| Check | Example | Result |
|---|---|---|
| 1. A source has that name | `plex:457385` | `{ source: 'plex', localId: '457385' }` |
| 2. A source answers that prefix, or `content-prefixes.yml` has an alias for it | `media:sfx/intro` | `{ source: 'files', localId: 'sfx/intro' }` |
| | `hymn:166` | `{ source: 'singalong', localId: 'hymn/166' }` |
| | `menu:fhe` | `{ source: 'list', localId: 'menu:fhe' }` |
| 3. A system alias | `singing:hymn/166` | `{ source: 'singalong', localId: 'hymn/166' }` |
| 4. The prefix is a list's name with nothing after it | `fhe:` | as `menu:fhe` |

An id with no colon is looked up among the list names (`fhe` → `menu:fhe`). When a menu, a program and a watchlist share a
name, the menu wins, then the program. The names are read once at startup, so a new list needs a restart before its bare name
works; `menu:<name>` works at once. Any other id with no colon resolves to `null`.

The resolver also accepts `householdAliases`, but the installed composition passes none.

---

## Aliases

**From `data/household/media/content-prefixes.yml`** (`aliases:`), registered as prefixes at startup. A usual file has:

| Alias | Target | Effect |
|---|---|---|
| `hymn` | `singalong:hymn` | `hymn:166` → `singalong:hymn/166` |
| `primary` | `singalong:primary` | `primary:42` → `singalong:primary/42` |
| `scripture` | `readalong:scripture` | `scripture:alma-32` → `readalong:scripture/alma-32` |
| `poem` | `readalong:poetry` | `poem:remedy/01` → `readalong:poetry/remedy/01` |

An alias whose target source is not registered is dropped with a console warning.

**In code** (`LEGACY_CONTENT_ALIASES` in `application/ContentRuntimePolicy.mjs`): `singing` → `singalong` and `narrated` →
`readalong`.

`talk:` is not an alias: it is the local-content adapter's own prefix (it selects a talk from a series or conference).
`readalong:talks/<id>` answers that same `talk:<id>` item, so a talk has one id and one stream. A talk id with no series
folder (`talk:ldsgc202510/26`) answers the talk under its long id (`talk:ldsgc/ldsgc202510/26`). Progress saved under the
short keys is moved once with `node tools/cli/talk-progress-ids.cli.mjs --file <data>/household/media/memory/talk.yml`
(dry run by default, `--apply` keeps a backup in `_backups/` first). Series-less keys (`talk:ldsgc/15`) are left as
they are.

Search has aliases of its own (`music:`, `photos:`). They choose where to search and never name an item.
See `ContentQueryAliasResolver.mjs` in `application/services/`.

---

## A space after the colon

A list value such as `input: 'plex: 457385'` has a space after the colon. The resolver removes it, so both spellings name
the same item.

---

## Bare values in a route

`actionRouteParser.mjs` (`__backend/src/4_api/v1/utils/`) reads the route before the resolver runs. It accepts
`/plex/12345` and `/plex:12345`, and guesses a source for a single bare value:

| Value | Source |
|---|---|
| All digits | `plex` |
| A UUID | `immich` |
| Ends in a file extension | `files` |

Anything else is taken as a source name.
