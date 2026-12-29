# Fitness content scope

The fitness app only opens shows, and only lists menus, from the Plex libraries the household allows. The rule is enforced on the server. The Library app is not governed by it and keeps working for any content.

It exists because a past-session poster once linked to a regular-TV show page on the garage display (2026-12-19). The recap lock covered the PiP video, not the poster link, and the presence gate is about who is home, not what content is in scope.

## Config

Both keys live in the household fitness config under `content_scope`:

```yaml
content_scope:
  show_libraries: [14, 17]   # may open / launch a show from these libraries
  menus: [14]                # may browse a menu or collection from these libraries
```

| Key | Governs | Default when absent |
| --- | --- | --- |
| `show_libraries` | `GET /api/v1/fitness/show/:id` and `/show/:id/playable` | `[plex.library_id]` (the fitness library) |
| `menus` | `GET /api/v1/fitness/menu/:id` | `[plex.library_id]` |

`menus` also accepts `off`, `false` or `[]`, which turns every menu off. The two keys are independent: widening one does not widen the other.

Widening later, for example to let TV content in, is a config edit. No code change.

## What the server does

| Request | In scope | Out of scope |
| --- | --- | --- |
| `GET /show/:id`, `/show/:id/playable` | normal answer | `403 {code: "out_of_scope"}`, logs `fitness.content_scope.denied {showId, library, allowed}` |
| `GET /menu/:id` | the items whose library is allowed | those items are dropped and `fitness.content_scope.menu_filtered {menuId, dropped, kept, allowed}` is logged |
| `GET /menu/:id` with menus off | n/a | `403 {code: "menus_disabled"}`, logs `fitness.content_scope.denied {kind: "menu", reason: "menus_disabled"}` |

Both checks fail closed: an item whose library is unknown counts as out of scope.

The fitness menu (`nav/FitnessMenu.jsx`) reads `/api/v1/fitness/menu/:id`. It used to read the generic `/api/v1/list/plex/:id`, which the Library app still uses and which is not filtered. Like that route, each item says what it is (`terms`, `relations`, `art`), and carries them into the play queue; an item that cannot be described is still listed (`fitness.menu.describe_failed`).

The code is `server/application/contentScope.mjs` (rules), `FitnessConfigService` (`showScopeDenial`, `getMenuLibraries`), and the routes in `server/api/fitness.mjs`. The catalog method is `listCollectionItems` on `IFitnessContentCatalog`.

Workout shows installed from the Starter Library are in scope without being listed, because an administrator installed them. Menus that are switched off stay off. See [starter-library.md](../core/starter-library.md).

## Launch logging

Every fitness navigation logs `fitness-navigate` with `type`, `source` (`menu`, `session-poster`, `suggestion`, or `unknown`), `title`, `rosterSize` and the `target`, so a launch can be traced to what the screen offered and who was working out. The garage kiosk's frontend logs carry `deviceId`.

The presence gate ends each entry with one of:

| Event | Meaning |
| --- | --- |
| `fitness.presence_gate.blocked` | An adult was away; the prompt opened (existing) |
| `fitness.presence_gate.allowed` | The entry went through, with `reason` (`not_required` when the gate did not apply) |
| `fitness.presence_gate.denied` | The prompt was dismissed without a match (`reason: dismissed`) |

See [presence-gate.md](presence-gate.md).

## Piano courses

The piano kiosk reads course lectures from `GET /api/v1/piano/courses/:courseId/playable?userId=<id>`, never from the fitness show route. A guest asks as `userId=guest` (same lectures, no per-user credit). So the course library does not need to be in `show_libraries`; the fitness scope can stay on the fitness library alone.

## Videos from the household's own files

Fitness can show workout videos from the media folder, with no Plex:

```yaml
content_source: files
content:
  library: video/workouts      # inside the media folder
  nav_items:
    - { name: Videos, type: collection, target: { collection_id: video/workouts } }
```

Each folder inside the library is a show and each video in it is an episode, in
name order (`FolderWorkoutContentAdapter`). A show folder may also hold `show.jpg`,
`<video name>.jpg` and a `metadata.yml` with `title`, `summary`, `labels` and
`episodes: { <video name>: { title, summary } }`.

The same scope applies: both keys default to `content.library`, and a folder outside
it is refused. Items carry `metadata.contentLibraryId`; Plex items are still judged by
their section id.
