# Reader System

The Reader is a two-column inbox for the FreshRSS subscriptions of one account. It has five views: today's unread picks, all articles, saved, archived, and downloaded. It reads FreshRSS through the Google Reader (GReader) API and keeps read, saved and archived state in the shared Feed workspace.

Cross-mode state, search, offline storage and the full route list belong to [Feed System Architecture](./feed-system-architecture.md).

---

## Files

Paths are under `__app_modules/media/feed/`.

| File | Purpose |
|------|---------|
| `server/adapters/FreshRSSFeedAdapter.mjs` | GReader API wrapper: feeds, categories, items, read and unread marks |
| `server/application/services/FeedReaderService.mjs` | Reader access, missing previews, marking and dismissing |
| `server/application/services/FeedReaderTimelineService.mjs` | The article stream: paging, day windows, feed filters, icons |
| `server/application/services/FeedDailyReader.mjs` | Selects and stores the daily picks |
| `server/application/services/dailyStoryRanking.mjs` | Ranks the candidates for the daily picks |
| `server/api/feed.mjs` | Routes |
| `browser/Reader/Reader.jsx` | Views, loading, grouping, list window |
| `browser/Reader/ReaderSidebar.jsx` | Subscriptions: category and feed filters, priority stars |
| `browser/Reader/ArticleRow.jsx` | One article row and its open state |
| `browser/Reader/ReaderYouTubePlayer.jsx` | Inline player for a YouTube article |
| `browser/Reader/useReaderMenu.jsx` | Context menus on rows, groups, feeds and categories |
| `browser/Reader/ReaderBulkDialog.jsx`, `readerBulk.js` | "Mark all as read/unread" for a feed, a category or everything |
| `browser/Reader/Reader.scss` | Layout, rows, phone drawer |

The adapter takes the account's API key from the `freshrss` user credential. It calls `/api/greader.php/reader/api/0/` on the FreshRSS server: `subscription/list`, `tag/list`, `stream/contents`, `stream/items/contents` and `edit-tag`.

---

## Views

The view is in the URL as `?view=`. With no `view`, the Reader opens **Unread**, or **All** when the URL carries `?feeds=`.

| View | Source | Contents |
|------|--------|----------|
| `unread` | `GET /feed/search?state=unread&mode=reader&daily=1` | Up to 12 daily picks, one group named "Today's picks" |
| `all` | `GET /feed/reader/stream` | The FreshRSS stream, optionally narrowed with `?feeds=` |
| `saved`, `archived` | `GET /feed/search?state=...&mode=reader` | Account history. Saved items stay available after normal history expires |
| `offline` | IndexedDB on this device | Up to 100 downloaded articles |

The Subscriptions sidebar exists only in the `all` view.

### Daily picks

`FeedDailyReader` chooses at most 12 stories per account and local date.

1. It reads up to three pages of 100 items from the reading list. A starred feed with no item in those pages is read separately, up to eight feeds. All reads share a 3.5-second limit.
2. It drops items that are read, archived, muted, undated or dated in the future. An article counts as archived when it is older than the inbox window: 3 days, or 7 days for a starred feed. Saving or restoring it takes it out of that rule.
3. It ranks the rest. A starred feed ranks higher, at most two stories come from one publication, near-identical titles are dropped, and a repeated subject ranks lower. When a decision gateway is configured it also scores news value and chooses the lead story. Without one, or after a failure, the ranking works without those scores.
4. It stores the picks in the account state. During the day it adds stories only while there are fewer than 12, so the list does not change under the reader.

Yesterday's picks return only when there are not enough new stories. The unread badge on the Reader tab counts the picks that are still unread.

---

## Stream endpoint

`GET /api/v1/feed/reader/stream` returns `{ items, continuation, nextCursor, exhausted }`. `nextCursor` equals `continuation`. `exhausted` is true when there is no continuation.

| Param | Default | Description |
|-------|---------|-------------|
| `feeds` | none | Comma-separated feed IDs |
| `count` | 200, or 50 with `feeds` | Items to fetch, 1 to 500 |
| `continuation` | none | Cursor from the previous page |
| `excludeRead` | off | `true` leaves out read items |
| `days` | none | 1 to 30. Without `feeds`, limits the page to this many distinct calendar days |

- One feed ID reads that feed's own stream. Several IDs read the whole reading list and keep the items of those feeds, so a page can hold few items or none and still have a continuation.
- `days` can cut a page in the middle. The cursor then has the form `days:<items already returned>:<FreshRSS cursor>`. The next call reads the same upstream page again and skips what was returned. Treat every cursor as opaque.
- The Reader itself sends `count=100`, or `count=50` with `feeds`. It does not send `days`.

### Item fields

| Field | Source |
|-------|--------|
| `isRead` | A category that ends in `/state/com.google/read` |
| `content` | Sanitized article HTML |
| `preview` | First 200 characters of the text |
| `tags` | Names from the `/label/` categories |
| `iconUrl` | Icon proxy path for the feed, or for the article when the feed has no address |
| `state` | The account's read, saved and archived state |

---

## Loading and position

- Each view and feed filter owns its request. A change cancels the previous one. A request that takes longer than ten seconds becomes an error with Retry; rows already on screen stay.
- Subscriptions and articles have separate errors, so one can fail while the other works. "No feeds found" appears only after a successful read of an empty subscription list.
- An `IntersectionObserver` on the last element loads the next page, with a 200 px margin. In Saved and Archived, taking an article out of the view shifts later pages, so the Reader reads the loaded pages again before it adds one.
- The first search starts an import of FreshRSS history. While it runs, the Reader checks up to five times with growing waits, then leaves Refresh to the reader.
- The list mounts at most 60 rows. Spacers above and below keep the scroll range.
- A snapshot in memory keeps the loaded articles, cursor, view, feeds and scroll offset while the reader visits another Feed mode. The account checkpoint keeps the first visible article and the offset, for the unfiltered `all` view only.
- Articles published after the previous visit are marked "New".
- After queued item actions reach the server, the Reader reloads the pages it had, with the existing rows visible until the answer arrives.

---

## Subscriptions sidebar

Feeds are grouped by their first FreshRSS category, in alphabetical order with "Uncategorized" last. Categories start collapsed.

| Action | Result |
|--------|--------|
| Feed name | Adds or removes that feed from the filter. No modifier key is needed |
| Category name | Adds or removes all its feeds |
| Category arrow | Shows or hides its feeds. The filter does not change |
| "All feeds" | Clears the filter |
| Star | Prioritizes the feed: ranked higher for the daily picks and eligible for 7 days |
| Right-click or the menu key | "Show only this", expand or collapse, "Mark all as read…" and "Mark all as unread…" |

"Mark all" first collects every matching article from the stream, then asks for confirmation. It collects before it changes anything because marking articles during paging moves the cursor and skips some.

A category name is pressed when all its feeds are selected and mixed when some are.

---

## Article rows

A closed row shows the unread dot, icon, feed name, title, preview and time. The feed name is hidden when the list is narrowed to one feed. Times under a day are relative; older ones show the date.

- Opening an unread article marks it read. In Unread the row stays until it is closed.
- An open article shows its sanitized HTML at full length. An article from history without content is fetched from `GET /feed/items/:slug`. A YouTube article gets the inline player.
- Actions: Save, Archive or Restore, Mark read or unread. The More menu and the row's context menu add Create note, Open original and Download for offline reading.
- **Create note** opens a draft in the Notes app with the title, source, link and a short excerpt.
- A group header can collapse its group and mark it read or unread, in requests of at most 200 articles.

State changes go through `PATCH /api/v1/feed/items/state`. A failed request rolls the row back. A change accepted here whose FreshRSS write fails stays in effect with `syncStatus: "pending"` and is retried. See [Feed System Architecture](./feed-system-architecture.md#feeditem-shape) for the queues.

---

## Time groups

`smartGroup(articles, isFiltered)` groups the list. Articles without a valid date go in a last group, "Publication date unknown".

- `all` without a feed filter, and `offline`: always by day.
- With a feed filter, and in Saved and Archived: the first of day, week, month, season, year that averages at least 3 articles per group. If none does, year.

| Level | Label example |
|-------|---------------|
| Day | "Today", "Yesterday", "Fri, Feb 6" |
| Week (starts Monday) | "Week of Feb 9" |
| Month | "February 2026" |
| Season | "Winter 2026". Winter is December to February and takes the year of its January |
| Year | "2026" |

Example: 15 articles on 15 different days average 1.0 per day, about 2.1 per week, 2.5 per month and 7.5 per season, so they are grouped by season.

---

## Phone layout (under 768 px)

- One column. In the `all` view a Subscriptions button in the toolbar opens the sidebar as a drawer. A number on the button shows how many feeds are selected.
- The drawer stays open while feeds are chosen, so several can be picked by touch. Close, Escape or a tap on the backdrop closes it. "Show only this" and "Mark all" close it too.
- The open drawer is a modal dialog: it holds the keyboard focus and returns it to the Subscriptions button.

---

## Other Reader routes

| Method and path | Purpose |
|-----------------|---------|
| `GET /api/v1/feed/reader/feeds` | Subscriptions with categories |
| `GET /api/v1/feed/reader/categories` | Categories |
| `GET /api/v1/feed/reader/items?feed=<id>` | Items of one stream |
| `POST /api/v1/feed/reader/items/mark` | Marks up to 200 `itemIds` with `action` `read` or `unread`, in FreshRSS only. The browser uses `PATCH /api/v1/feed/items/state` |

---

## Tests

- `browser/Reader/Reader.test.jsx` and `ArticleRow.test.jsx`: views, filters, grouping, drawer and row behaviour.
- `tests/live/flow/feed/feed-reader-inbox.runtime.test.mjs`: layout, rows, opening, marking read, sidebar and paging against a running station.
- `tests/live/flow/feed/feed-reader-youtube-render.runtime.test.mjs`: the inline player.
- `tests/live/flow/feed/feed-reader-ai-explained.runtime.test.mjs`: a sparse feed gets coarse groups. It needs a "Tech" category and a feed named "AI Explained" in the account.
