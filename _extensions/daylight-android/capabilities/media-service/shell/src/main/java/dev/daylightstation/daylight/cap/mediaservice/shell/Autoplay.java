package dev.daylightstation.daylight.cap.mediaservice.shell;

import java.util.Locale;

import androidx.media3.common.MediaItem;

/**
 * Play through, or stop after this (phone 389, the owner: Three Little Pigs ran on into "Old King Cole"). One choice
 * per collection, kept on this phone: a show's episodes, a playlist, an album. Default on for shows, playlists and
 * audio; off for films. Off, the player pauses at the end of the item on its last frame (ExoPlayer's pause at the
 * end of media items): the queue never advances, and Play goes on to the next. Now playing shows it as one row,
 * "Then: E38 · Old King Cole" with a switch, or "Then: stop". Pure, but for {@link #prefs}.
 */
final class Autoplay {
    private Autoplay() { }

    /** Where the choices are kept: scope key → "on" or "off". The service reads them; Now playing writes them. */
    static final String PREFS = "daylight.autoplay";
    /** A film's scope: films have no collection to play through, so one choice serves them all. */
    static final String FILMS = "films";

    enum Kind { FILM, SHOW, PLAYLIST, AUDIO }

    /** A video that is no episode and in no list is a film; an episode a show's; a listed video a playlist's. */
    static Kind kind(boolean video, boolean episode, String listId) {
        if (!video) return Kind.AUDIO;
        if (episode) return Kind.SHOW;
        return listId == null || listId.isEmpty() ? Kind.FILM : Kind.PLAYLIST;
    }

    /** The scope the choice is kept for: the list, else the show (its series), else the album; films share one. */
    static String key(Kind kind, String listId, String show, String album) {
        if (listId != null && !listId.isEmpty()) return "list:" + listId;
        if (show != null && !show.trim().isEmpty()) return "show:" + show.trim().toLowerCase(Locale.ROOT);
        if (kind == Kind.FILM) return FILMS;
        if (album != null && !album.trim().isEmpty()) return "album:" + album.trim().toLowerCase(Locale.ROOT);
        return "kind:" + kind.name().toLowerCase(Locale.ROOT);
    }

    static boolean defaultOn(Kind kind) { return kind != Kind.FILM; }

    /** The choice for a scope: what was kept ("on"/"off"), else the kind's default. */
    static boolean on(String kept, Kind kind) {
        if ("on".equals(kept)) return true;
        if ("off".equals(kept)) return false;
        return defaultOn(kind);
    }

    /** The player pauses at the end of the item for the sleep timer's "end of this", or when play-through is off. */
    static boolean pauseAtEnd(boolean sleepEndOfItem, boolean autoplayOn) { return sleepEndOfItem || !autoplayOn; }

    /** "E38 · Old King Cole"; without a number the title alone. */
    static String next(int episode, String title) {
        String t = title == null ? "" : title.trim();
        if (episode <= 0) return t;
        return t.isEmpty() ? "E" + episode : "E" + episode + ContextBlock.SEPARATOR + t;
    }

    /** The row's words: "Then: E38 · Old King Cole" while on, "Then: stop" while off. */
    static String row(boolean on, String next) {
        return on && next != null && !next.isEmpty() ? "Then: " + next : "Then: stop";
    }

    /**
     * Whether the row shows: on this phone only (a screen's player cannot be told to stop after an item, so no
     * switch that does nothing), and only when something follows (with nothing next, it stops either way).
     */
    static boolean shown(boolean remote, boolean hasNext) { return !remote && hasNext; }

    /** How the row takes its place on the deck: shown, its 48 dp kept empty, or none. */
    enum Slot {
        SHOWN, KEPT, NONE;
        /** Whether the deck gives the row its height (shown, or kept empty). */
        boolean takesRoom() { return this != NONE; }
    }

    /**
     * The row's slot (2026-12-12, phone 397: the row arrived 80 ms after an album's first frame and the cover
     * shrank by its 48 dp). Audio on this phone keeps the slot from the first frame, whatever the queue says
     * (and at an album's last track): the cover is sized once. A video's leftover takes the room instead.
     */
    static Slot slot(boolean remote, boolean video, boolean hasNext) {
        if (shown(remote, hasNext)) return Slot.SHOWN;
        return !remote && !video ? Slot.KEPT : Slot.NONE;
    }

    // ── a queue item ────────────────────────────────────────────────────────

    static Kind kindOf(MediaItem item) {
        return kind(NodeItems.isVideo(item), NodeItems.series(item) != null, NodeItems.listId(item));
    }

    static String keyOf(MediaItem item) {
        if (item == null) return "kind:audio";
        SeriesLine s = NodeItems.series(item);
        ShowContext ctx = NodeItems.context(item);
        String show = ctx != null && !ctx.showId.isEmpty() ? ctx.showId : s == null ? "" : s.title;
        CharSequence album = item.mediaMetadata.albumTitle;
        return key(kindOf(item), NodeItems.listId(item), show, album == null ? "" : album.toString());
    }

    static android.content.SharedPreferences prefs(android.content.Context c) {
        return c.getSharedPreferences(PREFS, android.content.Context.MODE_PRIVATE);
    }

    /** Whether {@code item} plays on into the next, from the kept choices. */
    static boolean onFor(android.content.SharedPreferences prefs, MediaItem item) {
        if (item == null) return true;
        return on(prefs == null ? null : prefs.getString(keyOf(item), null), kindOf(item));
    }
}
