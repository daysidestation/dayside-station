package dev.daylightstation.daylight.cap.mediaservice;

import dev.daylightstation.daylight.core.backend.Backend;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The phone's Library page as shelves (phone 395): home's GET /api/v1/library answer read into what the page
 * draws. Each shelf becomes a tile ({@code id} "c:shelf:&lt;key&gt;", the level its tap opens, and the level's kind);
 * its art and covers are made absolute (https only, as every cover); a word or art home leaves null (the "Other"
 * group's tiles) is "" or absent. Each list becomes a chip opening its own container. Pure.
 */
final class LibraryShelves {
    private LibraryShelves() { }

    /** The content id a shelf's level is browsed by (MediaServiceCapability reads it through libraryShelf). */
    static final String SHELF = "shelf:";
    /** The most covers a tile's mosaic takes. */
    static final int COVERS = 4;

    /** "shelf:films" for the key "films". */
    static String contentId(String key) { return SHELF + key; }

    /** The shelf key of a "shelf:" content id, or null for any other id. */
    static String keyOf(String contentId) {
        return contentId != null && contentId.startsWith(SHELF) && contentId.length() > SHELF.length() ? contentId.substring(SHELF.length()) : null;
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

    /** Home's answer as {groups:[{title, shelves:[tile]}], lists:[chip]}; a group with no tile left is dropped. */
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
        JSONArray lists = new JSONArray();
        JSONArray listsIn = answer == null ? null : answer.optJSONArray("lists");
        for (int i = 0; listsIn != null && i < listsIn.length(); i++) {
            JSONObject l = listsIn.optJSONObject(i);
            String id = Json.str(l, "id"), title = Json.str(l, "title");
            if (id.isEmpty() || title.isEmpty() || !ContentId.valid(id)) continue;
            lists.put(new JSONObject().put("id", MediaId.container(id)).put("contentId", id).put("title", title).put("icon", Json.str(l, "icon")));
        }
        return new JSONObject().put("groups", groups).put("lists", lists);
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
        JSONObject t = new JSONObject().put("key", key).put("id", MediaId.container(contentId(key))).put("title", title)
                .put("word", Json.str(shelf, "word")).put("kind", kind).put("pageKind", pageKind(kind.isEmpty() ? null : kind));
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
