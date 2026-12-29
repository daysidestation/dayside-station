# Content limits

A permission decides whether a caller may use an API. Content limits decide what that API gives them. Both live on a role, so one assignment covers a person, a group, an account or a screen.

## Limits a role can hold

| Field | Meaning |
| --- | --- |
| `maxRating` | Films and television up to this rating. An unrated film or show is hidden. A season or episode without a rating takes its show's. |
| `libraries` | Only these media-server library IDs. |
| `labels` | Only items with one of these tags. Applies to photos, films and other media, and to nothing else. |
| `blockLabels` | Never an item with one of these tags. This wins over every other field and every other role. |
| `people` | Only photos of these people. |
| `items` | Named exceptions to the rating and library limits. On its own, nothing else is shown. |
| `unrestricted` | Lifts the limits a parent role set, apart from blocked tags. |

A role's own fields replace its parents' fields. Blocked tags add up. Two parents that disagree about a field are refused until the role sets it. A caller who holds several limited roles may see what any one of them allows, minus every blocked tag. A caller with no limited role sees everything their permissions reach.

A photo tag matches by name or full path and includes the tags under it, so `Work` also covers `Work/Office`. Labels on a show or an album cover what is inside it.

## What a limit does not touch

Hymns, scripture, readings, menus, programs and apps carry no rating, library or tag, so no limit hides them. Family photos have no rating, so a rating limit leaves them alone. Outside video without a rating and live television stay hidden under a rating limit.

## Where the decision runs

1. `contentAccessMiddleware` reads the caller's roles once per request. The caller is the signed-in person, or the screen when nobody has signed in on it.
2. `ContentSourceRegistry` wraps every source it holds. Lists, searches, playback queues, neighbors and single items pass the check before they leave the source. A new source or a new screen that reads through the registry needs no code of its own.
   A source does not page a list for a limited caller: the whole list is checked first, so a page and its count hold only what they may see.
3. A menu row that names another source's item is checked as that source would check it.
4. A feature that reads the photo server directly gets its client from `contentRegistry.limitPhotoReads(client)`.
5. Picture, film, subtitle and file links are checked by the item they open. A hidden item answers 404, the same as a missing one. A media-server link that names no known item is refused for a limited caller.

If the policy, a tag or a film record cannot be read, the item is hidden. Scheduled work has no caller and no limit, and its results reach a person through the checks above.

Content limits apply only where the household uses scoped access. They change nothing in a household that has not turned it on.

## Where they are set

An administrator sets a custom role's limits on the role's page in [Admin → Access](administration.md#the-access-view), in `warn` and in `enforce`. The page lists the limits in force and whether each is set on the role or comes from a parent role. In `warn` they are saved with the role and hide nothing until enforcement is on, and [warnings](warning-mode.md) do not judge them.

## Known limits

- A file link works for a limited caller only after they have been shown the item. After a server restart, a player that resumes an old file link must reopen the item.
- Tag and film records are kept for one minute, so a new tag takes up to a minute to hide a photo.
- A picture already saved in a browser stays there until that browser drops it.

## Playback rules

With [enforcement](README.md) on, a household member can play anything their role and
content limits allow. An enrolled screen with the `media` area can too. Nothing needs
to be set up for that.

`auth/media` in the household's data can hold a stricter list. After the first rule for
a person (`<personId>`), a screen (`station:<id>`) or the shared speakers and TVs
(`household:<id>`), only what their rules list will play. Each rule names one exact item
and its operations, so use content limits unless you want a short list of allowed items.
A visitor from another household always needs a rule. A file that cannot be read stops
playback.
