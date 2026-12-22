package dev.daysidestation.dayside.shellkit;

import org.json.JSONObject;

/**
 * The words for what a collection and its items are called: every screen that names a collection ("this show",
 * "Kept for this poem collection"), counts its items ("74 poems"), places one ("Poem 70 of 74") or says it plays
 * in order asks here. The words are home's: it sends them with each item and container, and
 * {@link #of(JSONObject)} reads them; what it sent none for says {@link #DEFAULT}. Nothing here works out what an
 * item is. Pure.
 */
public final class Lexicon {
    private Lexicon() { }

    /** The kind home gives a course: its show holds courses, not seasons. */
    public static final String COURSE = "course";

    /** One kind's words. */
    public static final class Words {
        /** The media kind home resolved ("poems"), "unknown" in the default row. */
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

        /** "Kept for this poem collection" ({@code verb} "Kept"), "Saved for this show". */
        public String scoped(String verb) { return verb + " for " + thisCollection(); }

        /** "Remembered for this poem" ({@code verb} "Remembered"): one item, by its unit. */
        public String scopedItem(String verb) { return verb + " for this " + unit; }

        /** "Poem 70 of 74"; "Poem 70" with no count. */
        public String ordinal(int n, int of) {
            return capital(unit) + " " + n + (of > 0 ? " of " + of : "");
        }

        /** "Open this lesson": an item's own page, by its label. */
        public String openThis() { return "Open this " + unit; }

        /** "Up to the course": a row's way up to its collection. */
        public String upTo() { return "Up to the " + collection; }

        /** "1 poem", "74 poems". */
        public String count(int n) { return n + " " + unitFor(n); }

        /** The unit for {@code n} of them: "poem", "poems". */
        public String unitFor(int n) { return n == 1 ? unit : units; }

        /** Home sent these: {@link #DEFAULT} is what the phone says before it does, and nothing may be decided by it. */
        public boolean said() { return this != DEFAULT; }

        /** Every word is the same, whatever the item's place: what a screen wrote with these it need not write again. */
        public boolean sameAs(Words o) {
            return said() == o.said() && kind.equals(o.kind) && collection.equals(o.collection) && collections.equals(o.collections)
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

    private static String capital(String s) { return s.isEmpty() ? s : Character.toUpperCase(s.charAt(0)) + s.substring(1); }
}
