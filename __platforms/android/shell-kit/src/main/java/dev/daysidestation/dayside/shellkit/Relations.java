package dev.daysidestation.dayside.shellkit;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Pattern;

/**
 * What an item is part of, who made it and where it was started from, as home said it ({@code relations}: tree,
 * credits, source). The person line is the item's own makers; whoever owns its container is only under "Go to".
 * Every label is a word a person would use, home's own where it sent one; a kind that is none is never shown: the
 * thing's title is. Read through {@link MediaFacts#relations}. Pure.
 */
public final class Relations {
    /** Somewhere an item leads: a page, or with no {@link #id} a search on {@link #title}. */
    public static final class Target {
        /** The row's words: "View album", "Composer: Ada Quill"; a source's are its line. */
        public final String label;
        /** The content id of its page; "" for none. */
        public final String id;
        /** Home's kind for it ("album", "season", "collection"); "" when it is a person with no page, or home named none. */
        public final String kind;
        public final String title;
        /** The item is directly in it. */
        public final boolean parent;
        /** What its page is to the phone ("album", "book", "series", "author"): {@link #kind}, by what home calls the item. */
        public final String page;

        Target(String label, String id, String kind, String title, boolean parent, String page) {
            this.label = label;
            this.id = id;
            this.kind = kind;
            this.title = title;
            this.parent = parent;
            this.page = page;
        }
    }

    public static final Relations NONE = new Relations(Collections.emptyList(), Collections.emptyList(), null, "", "", false);

    /** A content id: a source, a colon, its own id. A bar parts the halves of a media id, so none holds one. */
    private static final Pattern ID = Pattern.compile("[a-z][a-z0-9_-]{0,31}:[^|]+");
    /** The sources of texts: home's text library lists what the others hold, under ids of its own. */
    private static final Pattern TEXT_ID = Pattern.compile("(?:text|readalong|singalong|talk):.+");
    /** What parts the names of a maker line. */
    private static final Pattern BETWEEN_NAMES = Pattern.compile("\\s+&\\s+|\\s*;\\s*");

    private final List<Target> people, goTo;
    private final Target source;
    private final String sourceLine, showTitle;
    private final boolean known;

    private Relations(List<Target> people, List<Target> goTo, Target source, String sourceLine, String showTitle, boolean known) {
        this.people = Collections.unmodifiableList(people);
        this.goTo = Collections.unmodifiableList(goTo);
        this.source = source;
        this.sourceLine = sourceLine;
        this.showTitle = showTitle;
        this.known = known;
    }

    static Relations of(MediaFacts facts) {
        JSONObject r = facts.relationsJson();
        if (r == null) return NONE;
        String itemKind = facts.words().kind;
        List<Target> nodes = new ArrayList<>(), goTo = new ArrayList<>(), people = new ArrayList<>();
        String parentId = "", parentTitle = "", showTitle = "";
        Target artist = null;
        boolean known = false;
        for (JSONObject n : objects(r.optJSONArray("tree"))) {
            known = true;
            String id = id(n), kind = text(n, "kind"), title = text(n, "title");
            boolean parent = "parent".equals(text(n, "role"));
            if (parent && parentId.isEmpty() && parentTitle.isEmpty()) { parentId = id; parentTitle = title; }
            if ("show".equals(kind)) showTitle = title;
            if ("artist".equals(kind) && artist == null) artist = new Target(title, id, kind, title, parent, page(kind, itemKind));
            String noun = noun(kind, parent, facts);
            if (noun.isEmpty()) noun = title;
            if (id.isEmpty() || noun.isEmpty() || holds(nodes, id)) continue;
            nodes.add(new Target("View " + noun, id, kind, title, parent, page(kind, itemKind)));
        }
        goTo.addAll(nodes);
        String makerLabel = "";
        for (JSONObject c : objects(r.optJSONArray("credits"))) {
            String name = text(c, "name"), id = id(c), label = text(c, "label");
            if (name.isEmpty()) continue;
            known = true;
            Target node = find(nodes, id);
            String kind = node == null ? "" : node.kind;
            boolean maker = "maker".equals(text(c, "role"));
            if (maker && makerLabel.isEmpty()) makerLabel = label;
            Target t = new Target(labelled(label, name), id, kind, name, node != null && node.parent, page(kind, itemKind));
            if (maker) { if (!named(people, name)) people.add(t); }
            else if (node == null && !offered(goTo, t.label)) goTo.add(t);
        }
        if (oneArtist(people, artist)) {
            Target one = new Target(labelled(makerLabel, artist.title), artist.id, artist.kind, artist.title, artist.parent, artist.page);
            people = new ArrayList<>(Collections.singletonList(one));
        }
        Target source = null;
        String line = "";
        JSONObject s = r.optJSONObject("source");
        if (s != null) {
            String id = id(s), title = text(s, "title"), kind = text(s, "kind");
            // A text collection has two ids (home's text library's and its own source's) and one title. Elsewhere a
            // shared title says nothing: an album is often named like its artist.
            boolean isParent = id.equals(parentId)
                    || (TEXT_ID.matcher(id).matches() && TEXT_ID.matcher(parentId).matches() && title.equalsIgnoreCase(parentTitle));
            if (!id.isEmpty() && !title.isEmpty() && !isParent) {
                line = "From " + title;
                int n = s.optInt("ordinal", 0), of = s.optInt("count", 0);
                if (n > 0 && of >= n) line += " \u00B7 " + n + " of " + of;
                source = new Target(line, id, kind, title, false, page(kind, itemKind));
            }
        }
        return new Relations(people, goTo, source, line, showTitle, known);
    }

    /** Home said what it is part of or who made it. Where it was started from alone says neither. */
    public boolean known() { return known; }

    /** Its makers, each once: the person line. Never its container's owner. */
    public List<Target> people() { return people; }

    /** The person line: "Ada Quill & Mara Fenwick"; "" for none. */
    public String personLine() {
        StringBuilder b = new StringBuilder();
        for (Target p : people) b.append(b.length() == 0 ? "" : " & ").append(p.title);
        return b.toString();
    }

    /** "Go to": the containers that have a page, nearest first, then the credits that are not makers. A place is there once. */
    public List<Target> goTo() { return goTo; }

    /** Where it was started from, when that has a page and a title and is not what the item is directly in; else null. */
    public Target source() { return source; }

    /** "From Sunday Piano · 3 of 40": its place in the source as it was started; "" when {@link #source} is null. */
    public String sourceLine() { return sourceLine; }

    /** The title of the show it is in, for its season's page; "" for none. */
    public String showTitle() { return showTitle; }

    /** The word for a container on a "View …" row; "" when there is none a person would know (its title is said). */
    private static String noun(String kind, boolean parent, MediaFacts facts) {
        Lexicon.Words w = facts.words();
        boolean unsaid = "unknown".equals(w.kind);
        switch (kind) {
            case "show": case "book": return kind;
            // Home calls some seasons by a word of their own.
            case "season": return parent && !w.parent.isEmpty() ? facts.parentWords().collection : kind;
            case "artist": return unsaid || "music".equals(w.kind) ? kind : "";
            case "album": return parent && !unsaid ? w.collection : kind;
            case "collection": return parent && facts.hasWords() ? w.collection : "";
            default: return "";
        }
    }

    /** What the page of a container of {@code kind} is, where the item is of {@code itemKind}: a talk's album is a series. */
    private static String page(String kind, String itemKind) {
        boolean book = "book".equals(itemKind), talks = "talks".equals(itemKind);
        switch (kind) {
            case "album": return book ? "book" : talks ? "series" : kind;
            case "artist": return book ? "author" : talks ? "speaker" : kind;
            case "collection":
                if ("hymns".equals(itemKind) || "songs".equals(itemKind)) return "album";
                return talks || "poems".equals(itemKind) ? "series" : kind;
            default: return kind;
        }
    }

    private static List<JSONObject> objects(JSONArray a) {
        List<JSONObject> out = new ArrayList<>();
        for (int i = 0; a != null && i < a.length(); i++) if (a.optJSONObject(i) != null) out.add(a.optJSONObject(i));
        return out;
    }

    private static String text(JSONObject o, String key) {
        Object v = o.opt(key);
        return v instanceof String ? ((String) v).trim() : "";
    }

    /** An id a page can be opened by; "" for anything else (a photo library's own id for a person). */
    private static String id(JSONObject o) {
        String v = text(o, "id");
        return ID.matcher(v).matches() ? v : "";
    }

    private static Target find(List<Target> in, String id) {
        for (Target t : in) if (!id.isEmpty() && t.id.equals(id)) return t;
        return null;
    }

    private static boolean holds(List<Target> in, String id) { return find(in, id) != null; }

    private static boolean named(List<Target> in, String name) {
        for (Target t : in) if (t.title.equalsIgnoreCase(name)) return true;
        return false;
    }

    private static String labelled(String label, String name) { return label.isEmpty() ? name : label + ": " + name; }

    /** The makers, none with a page, are the pieces of the one artist's own name ("Quill & Vale" sent as Quill and Vale). */
    private static boolean oneArtist(List<Target> people, Target artist) {
        if (artist == null || people.size() < 2) return false;
        String[] pieces = BETWEEN_NAMES.split(artist.title);
        if (pieces.length != people.size()) return false;
        for (int i = 0; i < pieces.length; i++) {
            if (!people.get(i).id.isEmpty() || !people.get(i).title.equalsIgnoreCase(pieces[i].trim())) return false;
        }
        return true;
    }

    private static boolean offered(List<Target> in, String label) {
        for (Target t : in) if (t.label.equals(label)) return true;
        return false;
    }
}
