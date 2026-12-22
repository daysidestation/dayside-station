package dev.daysidestation.dayside.shellkit;

import org.json.JSONObject;

import java.util.EnumMap;
import java.util.Locale;
import java.util.Map;

/**
 * The words for what a collection and its items are called: every screen that names a collection ("this show",
 * "Kept for this poem collection"), counts its items ("74 poems"), places one ("Poem 70 of 74") or says it plays
 * in order asks here. The words are home's: it sends them with each item and container, and
 * {@link #of(JSONObject)} reads them; what it sent none for says {@link #DEFAULT}. The table of {@link Kind}s and
 * {@link #classify} serve the callers that do not read home's words yet; new code does not use them. In that
 * table an unknown kind is "collection" / "item", never "course". Pure.
 */
public final class Lexicon {
    private Lexicon() { }

    /** The kinds of collection the app knows. */
    public enum Kind { SHOW, SEASON, COURSE, ALBUM, ARTIST, PLAYLIST, AUDIOBOOK, POEMS, SCRIPTURE, TALKS, HYMNS, READALONG, MUSIC, SESSIONS, UNKNOWN }

    /** The kind home gives a course: its show holds courses, not seasons. */
    public static final String COURSE = "course";

    /** One kind's words. */
    public static final class Words {
        /** The media kind home resolved ("poems"), "unknown" in the default row; "" for a row of the {@link Kind} table. */
        public final String kind;
        /** The collection ("poem collection") and its plural; its unit ("poem") and plural. */
        public final String collection, collections, unit, units;
        /** What an item is directly in, or a show's rows are ("season", "course"); "" when home did not say. */
        public final String parent;
        /** It plays in order (courses, books, a poem collection, a talk series); else it may shuffle. */
        public final boolean inOrder;
        /**
         * What home wrote to place the item, by its kind: a position ("Lesson 2 of 31", "S1 E3"), a film's year and
         * length ("1999 · 2h 16m"), a clip's date ("Jul 4, 2024"); "" for a container, or when home gave none. For a
         * position whatever the kind, use {@link #ordinal}.
         */
        public final String place;

        /** A row of the {@link Kind} table: words with no kind or place from home. */
        Words(String collection, String collections, String unit, String units, boolean inOrder) {
            this("", collection, collections, unit, units, "", inOrder, "");
        }

        Words(String kind, String collection, String collections, String unit, String units, String parent, boolean inOrder, String place) {
            this.kind = kind;
            this.collection = collection;
            this.collections = collections;
            this.unit = unit;
            this.units = units;
            this.parent = parent;
            this.inOrder = inOrder;
            this.place = place;
        }

        /** "this poem collection". */
        public String thisCollection() { return "this " + collection; }

        /** "In this season". */
        public String inThis() { return "In " + thisCollection(); }

        /** "Open the show". */
        public String openThe() { return "Open the " + collection; }

        /** "Kept for this poem collection" ({@code verb} "Kept"), "Saved for this show". */
        public String scoped(String verb) { return verb + " for " + thisCollection(); }

        /** "Remembered for this poem" ({@code verb} "Remembered"): one item, by its unit ("this item" for {@link Kind#UNKNOWN}). */
        public String scopedItem(String verb) { return verb + " for this " + unit; }

        /** "Poem 70 of 74"; "Poem 70" with no count; {@link Kind#UNKNOWN}'s bare place, "3 of 12", with no noun. */
        public String ordinal(int n, int of) {
            String number = n + (of > 0 ? " of " + of : "");
            return bare ? number : capital(unit) + " " + number;
        }

        /** "Open this lesson": an item's own page, by its label. */
        public String openThis() { return "Open this " + unit; }

        /** "Up to the course": a row's way up to its collection. */
        public String upTo() { return "Up to the " + collection; }

        /** {@link Kind#UNKNOWN}: its place says no noun ("3 of 12"). */
        private boolean bare;

        /** "1 poem", "74 poems". */
        public String count(int n) { return n + " " + unitFor(n); }

        /** The unit for {@code n} of them: "poem", "poems". */
        public String unitFor(int n) { return n == 1 ? unit : units; }

        /** Every word is the same, whatever the item's place: what a screen wrote with these it need not write again. */
        public boolean sameAs(Words o) {
            return kind.equals(o.kind) && collection.equals(o.collection) && collections.equals(o.collections)
                    && unit.equals(o.unit) && units.equals(o.units) && parent.equals(o.parent) && inOrder == o.inOrder;
        }

        /** "1 series", "3 albums". */
        public String collectionCount(int n) { return n + " " + (n == 1 ? collection : collections); }

        /** "Courses play in order" for a kind that does; "" for one that may shuffle. */
        public String inOrderNote() { return inOrder ? capital(collections) + " play in order" : ""; }
    }

    /**
     * The one default row, for what home sent no words for. Its words have three copies, changed together: the
     * {@code unknown} row of the server's __capabilities/content-catalog/server/domain/media/mediaTerms.mjs, this
     * one, and the payload's {@code BrowseTree.DEFAULT_UNIT} (its unit only).
     */
    public static final Words DEFAULT = new Words("unknown", "collection", "collections", "track", "tracks", "", false, "");

    /** The words home sent ({@code terms}); a word it did not send is {@link #DEFAULT}'s, and null is DEFAULT. */
    public static Words of(JSONObject terms) {
        if (terms == null) return DEFAULT;
        return new Words(word(terms, "kind", DEFAULT.kind),
                word(terms, "collection", DEFAULT.collection), word(terms, "collections", DEFAULT.collections),
                word(terms, "unit", DEFAULT.unit), word(terms, "units", DEFAULT.units),
                word(terms, "parent", ""), terms.optBoolean("inOrder", false), word(terms, "ordinal", ""));
    }

    /**
     * One word; {@code missing} for an absent, empty or null one, or a value that is not text (a number, an object).
     * Android's optString would read a JSON null as "null" and a 5 as "5".
     */
    private static String word(JSONObject terms, String key, String missing) {
        Object v = terms.opt(key);
        return v instanceof String && !((String) v).isEmpty() ? (String) v : missing;
    }

    private static final Map<Kind, Words> WORDS = new EnumMap<>(Kind.class);

    static {
        WORDS.put(Kind.SHOW, new Words("show", "shows", "episode", "episodes", false));
        WORDS.put(Kind.SEASON, new Words("season", "seasons", "episode", "episodes", false));
        // A named season is a course: its items are lessons ("Lesson 2 of 31", owner 2026-12-11).
        WORDS.put(Kind.COURSE, new Words("course", "courses", "lesson", "lessons", true));
        WORDS.put(Kind.ALBUM, new Words("album", "albums", "track", "tracks", false));
        WORDS.put(Kind.ARTIST, new Words("artist", "artists", "album", "albums", false));
        WORDS.put(Kind.PLAYLIST, new Words("playlist", "playlists", "track", "tracks", false));
        WORDS.put(Kind.AUDIOBOOK, new Words("book", "books", "chapter", "chapters", true));
        WORDS.put(Kind.POEMS, new Words("poem collection", "poem collections", "poem", "poems", true));
        WORDS.put(Kind.SCRIPTURE, new Words("book", "books", "chapter", "chapters", true));
        WORDS.put(Kind.TALKS, new Words("series", "series", "talk", "talks", true));
        WORDS.put(Kind.HYMNS, new Words("hymnbook", "hymnbooks", "hymn", "hymns", false));
        WORDS.put(Kind.READALONG, new Words("collection", "collections", "reading", "readings", true));
        WORDS.put(Kind.MUSIC, new Words("library", "libraries", "track", "tracks", false));
        // Fitness, slow TV and other collections of sessions.
        WORDS.put(Kind.SESSIONS, new Words("collection", "collections", "session", "sessions", true));
        Words unknown = new Words("collection", "collections", "item", "items", false);
        unknown.bare = true;
        WORDS.put(Kind.UNKNOWN, unknown);
    }

    /** A kind's words; null is unknown. */
    public static Words of(Kind k) { return WORDS.get(k == null ? Kind.UNKNOWN : k); }

    /** The words for {@link #classify}'s kind. */
    public static Words of(String kind, String textKind, String contentId) { return of(classify(kind, textKind, contentId)); }

    /**
     * The kind from what the app knows: the item's or collection's {@code textKind} (poem, scripture, talk, hymn)
     * first, then its id's shape (text:poem/…, text:scripture/…, text:talk/…, readalong:poetry/…, readalong:…),
     * then the library kind (Browse's level kind: show, season, album, artist, playlist, book, series, music);
     * else unknown.
     */
    public static Kind classify(String kind, String textKind, String contentId, String librarySection) {
        Kind k = classify(kind, textKind, contentId);
        // Until home says each library's kind (library_kinds, pending), the Fitness section's items are sessions.
        if (k == Kind.UNKNOWN && "fitness".equals(lower(librarySection))) return Kind.SESSIONS;
        return k;
    }

    public static Kind classify(String kind, String textKind, String contentId) {
        switch (lower(textKind)) {
            case "poem": return Kind.POEMS;
            case "scripture": return Kind.SCRIPTURE;
            case "talk": return Kind.TALKS;
            case "hymn": return Kind.HYMNS;
            default: break;
        }
        String id = lower(contentId);
        if (id.startsWith("c:") || id.startsWith("p:")) id = id.substring(2);
        if (id.startsWith("text:poem/") || id.startsWith("readalong:poetry/") || id.startsWith("readalong:poem/")) return Kind.POEMS;
        if (id.startsWith("text:scripture/")) return Kind.SCRIPTURE;
        if (id.startsWith("text:talk/")) return Kind.TALKS;
        if (id.startsWith("text:hymn/")) return Kind.HYMNS;
        if (id.startsWith("readalong:")) return Kind.READALONG;
        switch (lower(kind)) {
            case "show": case "library-shows": return Kind.SHOW;
            case "season": return Kind.SEASON;
            case "course": return Kind.COURSE;
            case "album": return Kind.ALBUM;
            case "artist": return Kind.ARTIST;
            case "playlist": case "station": return Kind.PLAYLIST;
            case "book": case "audiobook": case "author": return Kind.AUDIOBOOK;
            case "scripture-book": return Kind.SCRIPTURE;
            case "series": case "speaker": case "talk-speaker": return Kind.TALKS;
            case "music": case "track": return Kind.MUSIC;
            case "fitness": case "session": case "slow-tv": return Kind.SESSIONS;
            default: return Kind.UNKNOWN;
        }
    }

    /** A season's kind from its title: a named one ("How to Talk to Kids") is a course; "Season 2", "Specials" or none a season. */
    public static Kind season(String seasonTitle) {
        String s = seasonTitle == null ? "" : seasonTitle.trim();
        boolean named = !s.isEmpty() && !s.matches("(?i)season\\s*\\d+") && !"Specials".equalsIgnoreCase(s);
        return named ? Kind.COURSE : Kind.SEASON;
    }

    private static String lower(String s) { return s == null ? "" : s.trim().toLowerCase(Locale.ROOT); }

    private static String capital(String s) { return s.isEmpty() ? s : Character.toUpperCase(s.charAt(0)) + s.substring(1); }
}
