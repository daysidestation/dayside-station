package dev.daysidestation.dayside.cap.mediaservice;

import dev.daysidestation.dayside.core.backend.Backend;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The phone's Library page as shelves (phone 395): home's GET /api/v1/library answer read into what the page
 * draws. Each shelf becomes a tile ({@code id} "c:shelf:&lt;key&gt;", the level its tap opens, and the level's kind;
 * a shelf that is one songbook opens the songbook itself, "c:singalong:hymn", as an album);
 * its art and covers are made absolute (https only, as every cover); a word or art home leaves null (the "Other"
 * group's tiles) is "" or absent. Household lists are ordinary shelves in the groups. Pure.
 */
final class LibraryShelves {
    private LibraryShelves() { }

    /** The content id a shelf's level is browsed by (MediaServiceCapability reads it through libraryShelf). */
    static final String SHELF = "shelf:";
    /** The most covers a tile's mosaic takes. */
    static final int COVERS = 4;

    /** "shelf:films" for the key "films". */
    static String contentId(String key) { return SHELF + key; }

    /** The shelf key of a "shelf:" content id ("shelf:movies/genres" is "movies"), or null for any other id. */
    static String keyOf(String contentId) {
        if (contentId == null || !contentId.startsWith(SHELF) || contentId.length() == SHELF.length()) return null;
        String rest = contentId.substring(SHELF.length());
        int slash = rest.indexOf('/');
        return slash < 0 ? rest : slash == 0 ? null : rest.substring(0, slash);
    }

    /** The panel of a shelf's content id ("shelf:movies/genres" is "genres"), or null for the shelf itself (home's first panel). */
    static String panelOf(String contentId) {
        if (keyOf(contentId) == null) return null;
        String rest = contentId.substring(SHELF.length());
        int slash = rest.indexOf('/');
        return slash < 0 || slash == rest.length() - 1 ? null : rest.substring(slash + 1);
    }

    /** "shelf:movies/genres": one panel of a shelf, browsed as its own level. */
    static String panelId(String key, String panel) { return SHELF + key + "/" + panel; }

    /**
     * A shelf answer's panels (a Plex library: Collections 188, Movies 3652, Genres 35, Decades 14) as the phone's tabs:
     * {@code [{id: "c:shelf:<key>/<panel>", key, title, count}]}, in home's order; null when home sends fewer than two.
     */
    static JSONArray panels(JSONObject answer, String key) throws JSONException {
        JSONArray in = answer == null ? null : answer.optJSONArray("panels");
        JSONArray out = new JSONArray();
        for (int i = 0; in != null && i < in.length(); i++) {
            JSONObject p = in.optJSONObject(i);
            if (p == null) continue;
            String k = Json.str(p, "key"), title = Json.str(p, "title");
            if (k.isEmpty() || title.isEmpty() || k.contains("/") || !ContentId.valid(panelId(key, k))) continue;
            JSONObject tab = new JSONObject().put("id", MediaId.container(panelId(key, k))).put("key", k).put("title", title);
            if (p.opt("count") instanceof Number) tab.put("count", p.optInt("count"));
            out.put(tab);
        }
        return out.length() < 2 ? null : out;
    }

    /** The level words after the first (what a shelf's rows hold below them); an empty array when none. */
    static JSONArray tail(JSONArray words) {
        JSONArray out = new JSONArray();
        for (int i = 1; words != null && i < words.length(); i++) out.put(words.opt(i));
        return out;
    }

    /** The shelf route's query: "page=2&take=50" on a whole page, else "skip=..&take=.." (home reads both). */
    static String pageQuery(int take, int skip) {
        take = Math.max(1, take);
        skip = Math.max(0, skip);
        return skip % take == 0 ? "page=" + (skip / take + 1) + "&take=" + take : "skip=" + skip + "&take=" + take;
    }

    /**
     * The phone page a shelf's kind opens: films and clips as Movies, shows as Shows (the video levels), books
     * and talks and courses as theirs, anything else (music, songs, poems, none) as a plain library level.
     */
    static String pageKind(String kind) {
        if (kind == null) return "library";
        switch (kind) {
            case "film": case "clip": return "library-movies";
            case "show": return "library-shows";
            case "book": return "library-books";
            case "talks": case "course": case "sessions": return "library-talks";
            default: return "library";
        }
    }

    /** Home's answer as {groups:[{title, shelves:[tile]}]}; a group with no tile left is dropped. */
    static JSONObject parse(JSONObject answer, Backend backend) throws JSONException {
        JSONArray groups = new JSONArray();
        JSONArray in = answer == null ? null : answer.optJSONArray("groups");
        for (int g = 0; in != null && g < in.length(); g++) {
            JSONObject group = in.optJSONObject(g);
            if (group == null) continue;
            JSONArray tiles = new JSONArray();
            JSONArray shelves = group.optJSONArray("shelves");
            for (int i = 0; shelves != null && i < shelves.length(); i++) {
                JSONObject tile = tile(shelves.optJSONObject(i), backend);
                if (tile != null) tiles.put(tile);
            }
            if (tiles.length() > 0) groups.put(new JSONObject().put("title", Json.str(group, "title")).put("shelves", tiles));
        }
        return new JSONObject().put("groups", groups);
    }

    /** How many tiles the groups hold, for browse.library. */
    static int count(JSONArray groups) {
        int n = 0;
        for (int g = 0; groups != null && g < groups.length(); g++) {
            JSONArray s = groups.optJSONObject(g) == null ? null : groups.optJSONObject(g).optJSONArray("shelves");
            n += s == null ? 0 : s.length();
        }
        return n;
    }

    private static JSONObject tile(JSONObject shelf, Backend backend) throws JSONException {
        String key = Json.str(shelf, "key"), title = Json.str(shelf, "title");
        if (key.isEmpty() || title.isEmpty() || !ContentId.valid(contentId(key))) return null;
        String kind = Json.str(shelf, "kind");
        // A shelf that is one songbook (home's "opens": "singalong:hymn") opens that songbook as an album:
        // one cover over its numbered songs, the Hymn number field, its songs sung along to.
        String opens = Json.str(shelf, "opens");
        boolean opensOwn = !opens.isEmpty() && ContentId.valid(opens);
        boolean songbook = opensOwn && opens.startsWith("singalong:");
        // A poem book uses the same queue and Keep target as a series opened from the text library.
        boolean poemBook = opensOwn && opens.startsWith("text:poem/");
        String page = songbook ? "album" : poemBook ? "series" : pageKind(kind);
        // A shelf that is one text collection ("text:scripture") opens that collection's own level, whose rows the
        // text route says open or play: as a shelf level its volumes were dropped and the page was empty.
        JSONObject t = new JSONObject().put("key", key).put("id", MediaId.container(opensOwn ? opens : contentId(key))).put("title", title)
                .put("word", Json.str(shelf, "word")).put("kind", kind).put("pageKind", page);
        String art = absolute(backend, Json.str(shelf, "art"));
        if (art != null) t.put("art", art);
        JSONArray covers = new JSONArray();
        JSONArray in = shelf.optJSONArray("covers");
        for (int i = 0; in != null && i < in.length() && covers.length() < COVERS; i++) {
            String c = absolute(backend, in.optString(i, ""));
            if (c != null) covers.put(c);
        }
        t.put("covers", covers);
        if (shelf.has("count") && !shelf.isNull("count")) t.put("count", shelf.optInt("count"));
        return t;
    }

    private static String absolute(Backend backend, String ref) {
        if (ref == null || ref.isEmpty()) return null;
        if (backend == null) return ref.startsWith("https://") ? ref : null;
        return BrowseTree.art(backend, ref);
    }
}
