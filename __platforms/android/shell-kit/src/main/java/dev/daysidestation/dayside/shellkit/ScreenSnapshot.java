package dev.daysidestation.dayside.shellkit;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * One answer to "what is this screen doing", as the payload's screen-session op gave
 * it (the backend's SessionSnapshot, __docs/reference/media/media-app-technical.md
 * §9.2). Plain values only, so the player can be built from it on any thread and a
 * JVM test can read a captured live snapshot.
 *
 * The screen owns the session: nothing here is kept between answers. A queue entry is
 * known by its queueItemId, so the same content twice is two entries and a jump or a
 * remove names the one that was tapped.
 */
public final class ScreenSnapshot {
    /** Where the answer stands, from the backend's status. */
    public enum Reach { PLAYING_OR_PAUSED, IDLE, OFF, NOT_ON, UNREACHABLE, ERROR }

    public static final class Entry {
        public final String queueItemId;
        public final String contentId;
        public final String title;
        public final String thumbnail;
        public final long durationMs;
        /** The item's format as the screen says it: video, hls_video, dash_video, audio… or "". */
        public final String format;
        /** A film, an episode or a shared video: it shows a picture, never music's controls. */
        public boolean video;
        /**
         * The share the item carries ({@code currentItem.share}, or the queue item's {@code share}): a shared video plays
         * under its own id, and this says which share brought it. Null for none.
         */
        public ShareRef share;
        /** What the snapshot says about who made it and where it is from; "" when it does not. */
        public final String channel, provider;
        /** The item's landscape art when the snapshot carries it ("backdrop"); "" when it does not. */
        public String backdrop = "";
        /** A playlist item's place (the queue item's {@code playlist:{id,index,count,title}}): count 0 when it is not one. */
        public String playlistId = "", playlistTitle = "";
        public int playlistIndex, playlistCount;
        /**
         * The item's text kind (scripture, talk, poem, hymn) or "". The snapshot carries no {@code textKind},
         * so it is read from the id by home's own rule ({@link TextIds#kindOf}). A text item is never a video
         * here: the phone shows its text following the screen, never a picture (spec 7.7).
         */
        public final String textKind;
        /** A talk: a spoken item with a picture (the screen shows it; the phone does not). */
        public final boolean picture;
        /** The item's place in its series ({@code series}, SeriesLine's JSON) when the snapshot says it; "" otherwise. */
        public String series = "";
        /**
         * The item's line and its collection ({@code artist}: "Hymn 10", a song's artist; {@code album}: "Hymns", an
         * album), as shared/contracts/media/itemCredits.mjs names them; "" when the snapshot does not say.
         */
        public String artist = "", album = "";
        /** What home says the item is ({@code media}, the payload's block): its words and shape, and on the item playing its relations. */
        public MediaFacts media = MediaFacts.NONE;

        /**
         * The id the phone knows this item by: a text item's canonical id (a legacy id on the screen asks its
         * text, and warms it, under the same id as everywhere else), any other item's own id.
         */
        public String mediaId() { return textKind.isEmpty() ? contentId : TextIds.leafCanonical(contentId); }

        public Entry(String queueItemId, String contentId, String title, String thumbnail, long durationMs) {
            this(queueItemId, contentId, title, thumbnail, durationMs, "", "", "");
        }

        public Entry(String queueItemId, String contentId, String title, String thumbnail, long durationMs,
              String format, String channel, String provider) {
            this.queueItemId = queueItemId;
            this.contentId = contentId;
            this.title = title;
            this.thumbnail = thumbnail;
            this.durationMs = durationMs;
            this.format = format == null ? "" : format;
            this.textKind = TextIds.kindOf(contentId);
            this.picture = "talk".equals(textKind);
            this.video = textKind.isEmpty() && (isVideoFormat(this.format) || (contentId != null && contentId.startsWith("share:")));
            this.channel = channel == null ? "" : channel;
            this.provider = provider == null ? "" : provider;
        }

        /** Sets the item's share; a shared video is a video whatever its format says. */
        public void share(ShareRef s) {
            share = s;
            if (s != null) video = true;
        }

        /** The item's share: its metadata, else the share a legacy id names ("share:<job>", "share:pl-<id>:<i>"); null for none. */
        public ShareRef shareOf() { return share != null ? share : ShareRef.ofLegacy(contentId); }
    }

    public final Reach reach;
    /** The screen's own state word: playing, paused, buffering, loading, stalled, ready, ended, error, idle. */
    public final String state;
    public final List<Entry> entries;
    /** Index into entries of what is on screen; -1 when nothing is. */
    public final int current;
    public final long positionMs;
    public final boolean shuffle;
    public final String repeat;
    public final int volume;
    /** The screen's playback rate (1.0 normal) when its snapshot carries one; -1 when it does not (speed is not offered then). */
    public float rate = -1f;
    /** The current item is a live stream or an embedded page: its speed cannot change. */
    public boolean rateLocked;
    /** How the picture meets the screen as it reports it ({@code config.fit}: fit, zoom, fill); "" when it does not say. */
    public String fit = "";
    /** The screen player's own fullscreen as it reports it ({@code config.fullscreen}): 1 on, 0 off, -1 not said. */
    public int fullscreen = -1;
    /**
     * The controls this target says it cannot take ({@code config.locked}: shuffle, repeat, queueEdit, rate,
     * subtitles, input). A hub speaker sends it; a screen does not, and then it is empty.
     */
    public java.util.Set<String> locked = Collections.emptySet();
    /**
     * What plays says can be done to it now ({@code actions}: play, pause, skipNext, skipPrev, move); null when it does
     * not say, empty when nothing may be done (then {@link #locks} "transport"). Only these words narrow anything: a control with no word of its own (seek, volume) is not theirs to name.
     */
    public java.util.Set<String> actions;
    /**
     * The snapshot's own stamp ({@code meta.updatedAt}): when its owner last published it; "" when absent. A
     * hub speaker publishes on a ~10 s heartbeat (HubFleetBridge) while the phone reads every second, so most
     * answers are the same snapshot again, with the same, older position.
     */
    public String updatedAt = "";

    /**
     * Whether {@code answer} is {@code before} read again: the same stamp, state, item and position. It says
     * nothing new about where playback is, so the position is not re-based on it (ScreenPlayer.apply).
     */
    public static boolean sameReport(ScreenSnapshot before, ScreenSnapshot answer) {
        if (before == null || answer == null || answer.updatedAt.isEmpty() || !answer.updatedAt.equals(before.updatedAt)) return false;
        if (answer.positionMs != before.positionMs || answer.positionGiven != before.positionGiven || !answer.state.equals(before.state)) return false;
        Entry a = before.currentEntry(), b = answer.currentEntry();
        return a == null ? b == null : b != null && a.queueItemId.equals(b.queueItemId);
    }

    /** The show and season of the current item ({@code currentItem.showId} / {@code seasonId}); NONE when not said. */
    public ShowContext context = ShowContext.NONE;

    /**
     * A picture's own music, the song playing first ({@code meta.sound.upcoming}): the queue does not list it, and the
     * screen steps through it itself. The web's rule is hasOtherSongs (shared/contracts/media/soundMove.mjs). A player
     * on the screen has its queue, and then this is empty. Each has the id its song has as the current item.
     */
    public List<Entry> songs = Collections.emptyList();

    /** The snapshot named its state (a missing one reads as "idle" in {@link #state}). */
    public boolean stateGiven;
    /** The snapshot said where playback is ({@code position} a number that was read); else {@link #positionMs} is no place. */
    public boolean positionGiven;
    /** The page of the document open there ({@code reading.page}); 0 when none is. */
    public int page;
    /** The newest note the screen shows ("Paused by Phone"), or empty. */
    public final String note;
    /** The newest note's kind ("replaced", "paused"…) and the session's origin kind ("routine", "device"…); "" when absent. */
    public final String noteKind, originKind, originName;
    /** When the screen last reported, for an OFF screen; else empty. */
    public final String lastSeenAt;

    private ScreenSnapshot(Reach reach, String state, List<Entry> entries, int current, long positionMs,
            boolean shuffle, String repeat, int volume, String note, String lastSeenAt) {
        this(reach, state, entries, current, positionMs, shuffle, repeat, volume, note, "", "", "", lastSeenAt);
    }

    private ScreenSnapshot(Reach reach, String state, List<Entry> entries, int current, long positionMs,
            boolean shuffle, String repeat, int volume, String note, String noteKind, String originKind, String originName, String lastSeenAt) {
        this.originName = originName;
        this.noteKind = noteKind;
        this.originKind = originKind;
        this.reach = reach;
        this.state = state;
        this.entries = Collections.unmodifiableList(entries);
        this.current = current;
        this.positionMs = positionMs;
        this.shuffle = shuffle;
        this.repeat = repeat;
        this.volume = volume;
        this.note = note;
        this.lastSeenAt = lastSeenAt;
    }

    public static ScreenSnapshot unreachable() {
        return unreachable("");
    }

    /** @param why the line to show ("Dayside is starting"); empty: "Can't reach home" */
    public static ScreenSnapshot unreachable(String why) {
        return new ScreenSnapshot(Reach.UNREACHABLE, "idle", new ArrayList<>(), -1, 0, false, "off", -1,
                why == null ? "" : why, "");
    }

    /** No answer about the screen at all: the phone, the network or the backend failed, not the screen. */
    public boolean failed() { return reach == Reach.UNREACHABLE || reach == Reach.ERROR; }

    /** @param reply the payload's screen-session answer: {ok, status, snapshot?, lastSeenAt?} */
    public static ScreenSnapshot parse(JSONObject reply) {
        if (reply == null || !reply.optBoolean("ok", false)) return unreachable();
        int status = reply.optInt("status", 0);
        JSONObject snap = reply.optJSONObject("snapshot");
        Reach reach;
        if (status == 200) reach = Reach.PLAYING_OR_PAUSED;
        else if (status == 204) reach = Reach.IDLE;
        else if (status == 503) reach = Reach.OFF;
        else if (status == 404) reach = Reach.NOT_ON;
        else if (status >= 500) return new ScreenSnapshot(Reach.ERROR, "idle", new ArrayList<>(), -1, 0, false, "off", -1, "", "");
        else return unreachable();
        if (snap == null) {
            return new ScreenSnapshot(reach, "idle", new ArrayList<>(), -1, 0, false, "off", -1, "",
                    reply.optString("lastSeenAt", ""));
        }

        JSONObject currentItem = snap.optJSONObject("currentItem");
        JSONObject queue = snap.optJSONObject("queue");
        JSONArray items = queue == null ? null : queue.optJSONArray("items");
        int currentIndex = queue == null ? -1 : queue.optInt("currentIndex", -1);
        List<Entry> entries = new ArrayList<>();
        // One entry per queueItemId: the player's playlist refuses a repeated id (it would
        // throw on the main thread at every answer), so a repeat in a snapshot is dropped.
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (int i = 0; items != null && i < items.length(); i++) {
            JSONObject item = items.optJSONObject(i);
            if (item == null) continue;
            String id = item.optString("queueItemId", "");
            if (id.isEmpty() || !seen.add(id)) continue;
            boolean playing = i == currentIndex && currentItem != null;
            // The current item's own fields are the screen's best word on it (its title comes
            // from the play route); a queue entry may still carry a placeholder title.
            JSONObject best = playing ? currentItem : item;
            Entry made = new Entry(id, item.optString("contentId", best.optString("contentId", "")),
                    title(best, item), best.optString("thumbnail", item.optString("thumbnail", "")),
                    seconds(best.opt("duration"), seconds(item.opt("duration"), -1)),
                    first(best, item, "format"), first(best, item, "channel"), first(best, item, "provider"));
            made.backdrop = first(best, item, "backdrop");
            JSONObject pl = best.optJSONObject("playlist") != null ? best.optJSONObject("playlist") : item.optJSONObject("playlist");
            if (pl != null) {
                made.playlistId = pl.optString("id", "");
                made.playlistTitle = pl.optString("title", "");
                made.playlistIndex = pl.optInt("index", 0);
                made.playlistCount = pl.optInt("count", 0);
            }
            made.share(ShareRef.parse(best.optJSONObject("share") != null ? best.optJSONObject("share") : item.optJSONObject("share")));
            made.series = seriesOf(best.optJSONObject("series") != null ? best : item);
            made.artist = first(best, item, "artist");
            made.album = first(best, item, "album");
            made.media = MediaFacts.of(best.optJSONObject("media") != null ? best.optJSONObject("media") : item.optJSONObject("media"));
            entries.add(made);
            if (playing) currentIndex = entries.size() - 1;
        }
        if (currentIndex >= entries.size()) currentIndex = -1;
        // The queue's index may be missing or off while the current item names its entry.
        if (currentIndex < 0 && currentItem != null && !currentItem.optString("queueItemId", "").isEmpty()) {
            String named = currentItem.optString("queueItemId", "");
            for (int i = 0; i < entries.size(); i++) if (entries.get(i).queueItemId.equals(named)) { currentIndex = i; break; }
        }
        // A screen may play an item that is not in its queue (a brief, a direct load).
        if (currentIndex < 0 && currentItem != null) {
            String id = currentItem.optString("queueItemId", "");
            entries.add(0, id.isEmpty() ? playingNow(currentItem) : outsideQueue(id, currentItem));
            currentIndex = 0;
        }

        JSONObject config = snap.optJSONObject("config");
        // 50 beside volumeKnown false stands in for a level that was not read (shared/contracts/media/reported.mjs).
        int volume = config == null || Boolean.FALSE.equals(config.opt("volumeKnown")) ? -1 : config.optInt("volume", -1);
        ScreenSnapshot parsed = new ScreenSnapshot(reach, snap.optString("state", "idle"), entries, currentIndex,
                Math.max(0, Math.round(snap.optDouble("position", 0) * 1000)),
                config != null && config.optBoolean("shuffle", false),
                config == null ? "off" : config.optString("repeat", "off"),
                volume > 100 ? 100 : volume, newestNote(snap.optJSONObject("controls")),
                newestNoteKind(snap.optJSONObject("controls")), originKind(snap.optJSONObject("meta")), originName(snap.optJSONObject("meta")),
                reply.optString("lastSeenAt", ""));
        // The element's real rate is snapshot.config.playbackRate.
        double rate = config == null ? -1 : config.optDouble("playbackRate", -1);
        JSONObject cur = snap.optJSONObject("currentItem");
        parsed.rateLocked = cur != null && (cur.optBoolean("isLive", false) || cur.optBoolean("embed", false)
                || "embed".equals(cur.optString("format", "")) || "iframe".equals(cur.optString("format", "")));
        JSONObject open = snap.optJSONObject("reading");
        parsed.actions = words(snap.optJSONArray("actions"));
        java.util.Set<String> moved = open == null ? null : words(open.optJSONArray("actions"));
        if (moved == null) moved = parsed.actions;
        parsed.locked = locked(config);
        // Lost on another screen, or nothing may be done to it: the same refusals as a config lock.
        boolean stays = moved != null && !moved.contains("move"), untouchable = parsed.actions != null && parsed.actions.isEmpty();
        if (stays || untouchable) {
            java.util.Set<String> held = new java.util.HashSet<>(parsed.locked);
            if (stays) held.add("move");
            if (untouchable) held.add("transport");
            parsed.locked = Collections.unmodifiableSet(held);
        }
        String fit = config == null ? "" : config.optString("fit", "");
        parsed.fit = fit.equals("fit") || fit.equals("zoom") || fit.equals("fill") ? fit : "";
        Object full = config == null ? null : config.opt("fullscreen");
        parsed.fullscreen = full instanceof Boolean ? ((Boolean) full ? 1 : 0) : -1;
        parsed.context = ShowContext.of(cur);
        JSONObject meta = snap.optJSONObject("meta");
        JSONObject sound = meta == null || meta.optJSONObject("playbackOwner") != null ? null : meta.optJSONObject("sound");
        JSONArray upcoming = sound == null ? null : sound.optJSONArray("upcoming");
        List<Entry> songs = new ArrayList<>();
        for (int i = 0; upcoming != null && i < upcoming.length(); i++) {
            JSONObject song = upcoming.optJSONObject(i);
            if (song == null || song.optString("contentId", "").isEmpty()) continue;
            songs.add(playingNow(song));
        }
        parsed.songs = Collections.unmodifiableList(songs);
        parsed.updatedAt = meta == null ? "" : meta.optString("updatedAt", "");
        parsed.stateGiven = !snap.optString("state", "").isEmpty();
        // An older hub sends a null position, a newer one 0 beside positionKnown false: no bar then, never one at 0 (DeviceTileModel).
        parsed.positionGiven = snap.opt("position") instanceof Number && !Boolean.FALSE.equals(snap.opt("positionKnown"));
        JSONObject reading = snap.optJSONObject("reading");
        parsed.page = reading == null ? 0 : Math.max(0, reading.optInt("page", 0));
        parsed.rate = rate > 0 && !Double.isNaN(rate) && !Double.isInfinite(rate) ? (float) rate : -1f;
        return parsed;
    }

    /** An item that plays with no queue entry of its own, known by its content. */
    private static Entry playingNow(JSONObject item) { return outsideQueue("current:" + item.optString("contentId", ""), item); }

    private static Entry outsideQueue(String id, JSONObject item) {
        Entry made = new Entry(id, item.optString("contentId", ""), title(item, null),
                item.optString("thumbnail", ""), seconds(item.opt("duration"), -1),
                first(item, null, "format"), first(item, null, "channel"), first(item, null, "provider"));
        made.share(ShareRef.parse(item.optJSONObject("share")));
        made.series = seriesOf(item);
        made.artist = first(item, null, "artist");
        made.album = first(item, null, "album");
        made.media = MediaFacts.of(item.optJSONObject("media"));
        return made;
    }

    /** {@code config.locked} as a set of words; absent or not a list of strings: empty. */
    public static java.util.Set<String> locked(JSONObject config) {
        java.util.Set<String> out = words(config == null ? null : config.optJSONArray("locked"));
        return out == null ? Collections.emptySet() : out;
    }

    private static java.util.Set<String> words(JSONArray list) {
        if (list == null) return null;
        java.util.Set<String> out = new java.util.HashSet<>();
        for (int i = 0; i < list.length(); i++) {
            Object v = list.opt(i);
            if (v instanceof String && !((String) v).isEmpty()) out.add((String) v);
        }
        return Collections.unmodifiableSet(out);
    }

    /** The target refuses this control (see {@link #locked}). */
    public boolean locks(String control) { return locked.contains(control); }

    /** What plays takes this action now, or did not say what it takes (see {@link #actions}). */
    public boolean takes(String action) { return actions == null || actions.contains(action); }

    public boolean online() { return reach == Reach.PLAYING_OR_PAUSED || reach == Reach.IDLE; }

    public Entry currentEntry() { return current >= 0 && current < entries.size() ? entries.get(current) : null; }

    /** The line the player shows under the transport when it is not plain playback. */
    public String statusLine(String screenName) { return statusLine(screenName, false); }

    /** {@code startedHere}: this phone started the share on the screen (its note then says so). */
    public String statusLine(String screenName, boolean startedHere) { return statusLine(screenName, startedHere, ""); }

    /** {@code place}: where the screen is, as a sentence says it ("in office"); "" for the guess from its name. */
    public String statusLine(String screenName, boolean startedHere, String place) {
        switch (reach) {
            case OFF: return screenName + " is off";
            case NOT_ON: return screenName + " is not on";
            case UNREACHABLE: return note.isEmpty() ? "Can't reach home" : note;
            case ERROR: return "Home could not answer for " + screenName;
            // Idle says nothing (phone 375: blank when idle, as its device tile is).
            case IDLE: return "";
            // A note says why playback stopped ("Paused by Phone"); while the screen plays it is history. So is a stop once
            // something else is on, such as a magazine, which never plays.
            default: {
                // A skip to the next item of a YouTube playlist whose job is not playing yet: the item and its place.
                String skip = playlistStarting();
                if (!skip.isEmpty()) return skip;
                return "playing".equals(state) || "stopped".equals(noteKind) && currentEntry() != null ? "" : pausedWords(noteLine(startedHere), noteKind,
                        place == null || place.isEmpty() ? place(screenName, "", "") : place);
            }
        }
    }

    /**
     * "Paused by Phone" is the backend's label for who paused it (phone 369, 2026-12-11). The view is the
     * screen's, so it never says "this phone": a pause from this phone says nothing (the play button already
     * shows the pause, and the header names the screen); a pause by anyone else names the screen as
     * PlaceLabel says it, "Paused in office" ({@code place} "in office"; "Paused" with no place).
     */
    public static String pausedWords(String line, String noteKind, String place) {
        if (!"paused".equals(noteKind) || line == null || line.isEmpty()) return line;
        if (line.toLowerCase(java.util.Locale.ROOT).contains("phone")) return "";
        return place == null || place.isEmpty() ? "Paused" : "Paused " + place;
    }

    /** "in office": the screen's place for the middle of a sentence (PlaceLabel; the guess from its name without a short name). */
    public static String place(String name, String shortName, String preposition) {
        return PlaceLabel.inSentence(name, shortName, preposition);
    }

    /**
     * "Starting “Three” · 3 of 24" while the screen has moved on to an item of a playlist and is still loading it
     * (its job is being made: no picture yet); "" otherwise.
     */
    public String playlistStarting() {
        Entry e = currentEntry();
        if (e == null || e.playlistCount <= 0) return "";
        boolean loading = "loading".equals(state) || "buffering".equals(state) || "stalled".equals(state);
        if (!loading) return "";
        String place = (e.playlistIndex + 1) + " of " + e.playlistCount;
        return e.title.isEmpty() ? "Starting \u00b7 " + place : "Starting \u201c" + e.title + "\u201d \u00b7 " + place;
    }

    public static boolean isVideoFormat(String format) {
        return "video".equals(format) || "hls_video".equals(format) || "dash_video".equals(format);
    }

    private static String first(JSONObject best, JSONObject fallback, String key) {
        String v = best == null ? "" : best.optString(key, "");
        if (v.isEmpty() && fallback != null) v = fallback.optString(key, "");
        return v == null || "null".equals(v) ? "" : v;
    }

    /** An item's series block as SeriesLine's JSON; "" when it has none or one with no episode number. */
    private static String seriesOf(JSONObject item) {
        SeriesLine line = item == null ? null : SeriesLine.parse(item.optJSONObject("series"));
        return line == null ? "" : line.json();
    }

    private static String originName(JSONObject meta) {
        JSONObject origin = meta == null ? null : meta.optJSONObject("origin");
        String name = origin == null || !"share".equals(origin.optString("kind", "")) ? "" : origin.optString("name", "");
        return name == null || "null".equals(name) ? "" : name.trim();
    }

    /** The note's words on the phone: see {@link #noteWords}. */
    public String noteLine(boolean startedHere) { return noteWords(note, noteKind, currentEntry(), startedHere, originName); }

    private static String originKind(JSONObject meta) {
        JSONObject origin = meta == null ? null : meta.optJSONObject("origin");
        return origin == null ? "" : origin.optString("kind", "");
    }

    private static String newestNoteKind(JSONObject controls) {
        JSONArray notes = controls == null ? null : controls.optJSONArray("notes");
        String kind = "", at = "";
        for (int i = 0; notes != null && i < notes.length(); i++) {
            JSONObject n = notes.optJSONObject(i);
            if (n == null) continue;
            String when = n.optString("at", "");
            if (kind.isEmpty() || when.compareTo(at) > 0) { kind = n.optString("kind", ""); at = when; }
        }
        return kind;
    }

    /**
     * What a note says on the phone. "Replaced by Automation" names a routine, not a person: for a shared
     * video it is the share ("Shared from this phone" when this phone started it). Any other note is the
     * backend's own label.
     */
    public static String noteWords(String label, String noteKind, Entry current, boolean startedHere) {
        return noteWords(label, noteKind, current, startedHere, "");
    }

    /** {@code sharer}: the name the backend gives for who shared it, when it does. */
    public static String noteWords(String label, String noteKind, Entry current, boolean startedHere, String sharer) {
        if ("replaced".equals(noteKind) && current != null && current.shareOf() != null) {
            if (startedHere) return "Shared from this phone";
            return sharer == null || sharer.isEmpty() ? "Shared from a phone" : "Shared from " + sharer + "\u2019s phone";
        }
        return label;
    }

    private static String title(JSONObject best, JSONObject fallback) {
        String t = best.optString("title", "");
        if (t.isEmpty() && fallback != null) t = fallback.optString("title", "");
        return t.isEmpty() ? best.optString("contentId", "") : t;
    }

    private static long seconds(Object value, long otherwise) {
        if (!(value instanceof Number)) return otherwise;
        double s = ((Number) value).doubleValue();
        return s > 0 && !Double.isInfinite(s) ? Math.round(s * 1000) : otherwise;
    }

    private static String newestNote(JSONObject controls) {
        JSONArray notes = controls == null ? null : controls.optJSONArray("notes");
        String newest = "";
        String at = "";
        for (int i = 0; notes != null && i < notes.length(); i++) {
            JSONObject n = notes.optJSONObject(i);
            if (n == null) continue;
            String when = n.optString("at", "");
            if (newest.isEmpty() || when.compareTo(at) > 0) { newest = n.optString("label", ""); at = when; }
        }
        return newest;
    }
}
