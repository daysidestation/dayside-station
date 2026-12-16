package dev.daysidestation.dayside.shellkit;

import org.json.JSONObject;

import java.util.regex.Pattern;

/**
 * The show and season a screen's current item belongs to, as its session snapshot says
 * ({@code currentItem.showId} / {@code seasonId}, with {@code showTitle} / {@code seasonTitle} when sent).
 * Now playing offers View season and View show from it, whatever queue the screen was started with. The
 * queue items' raw {@code parentId} / {@code grandparentTitle} are never read: an id is the snapshot's own
 * or there is none, and with none there is no button.
 *
 * <p>Pure. It rides from the screen player to Now playing as a session extra
 * ({@link RemoteControlService#EXTRA_CONTEXT}), encoded by {@link #encode} and read by {@link #decode}.
 */
public final class ShowContext {
    public static final ShowContext NONE = new ShowContext("", "", "", "");
    /** The media item extra that carries it on this phone (encoded), as {@link SeriesLine#EXTRA} carries the series. */
    public static final String EXTRA = "showContext";
    /** A content id a browse page opens: a source, a colon, its own id. */
    private static final Pattern ID = Pattern.compile("[a-z][a-z0-9_-]{0,31}:[^\\s?&#|]{1,200}");

    public final String showId, seasonId, showTitle, seasonTitle;

    private ShowContext(String showId, String seasonId, String showTitle, String seasonTitle) {
        this.showId = showId;
        this.seasonId = seasonId;
        this.showTitle = showTitle;
        this.seasonTitle = seasonTitle;
    }

    /** The context of a snapshot's {@code currentItem}; NONE when it names neither id. */
    public static ShowContext of(JSONObject currentItem) {
        if (currentItem == null) return NONE;
        String show = id(currentItem.optString("showId", "")), season = id(currentItem.optString("seasonId", ""));
        String showTitle = words(currentItem.optString("showTitle", "")), seasonTitle = words(currentItem.optString("seasonTitle", ""));
        // The server's relations (media kinds, terms, relations): the tree's season and show where the item's own
        // fields leave them out (a /play, /queue or /list answer; a screen's item that carries them).
        JSONObject seasonNode = tree(currentItem, "season"), showNode = tree(currentItem, "show");
        if (season.isEmpty() && seasonNode != null) season = id(seasonNode.optString("id", ""));
        if (seasonTitle.isEmpty() && seasonNode != null) seasonTitle = words(seasonNode.optString("title", ""));
        if (show.isEmpty() && showNode != null) show = id(showNode.optString("id", ""));
        if (showTitle.isEmpty() && showNode != null) showTitle = words(showNode.optString("title", ""));
        if (show.isEmpty() && season.isEmpty()) return NONE;
        return new ShowContext(show, season, show.isEmpty() ? "" : showTitle, season.isEmpty() ? "" : seasonTitle);
    }

    /**
     * The node of {@code relations.tree} for a level: the season is the parent of kind season, the show the
     * grandparent of kind show (the payload's Series.context reads more kinds for this phone's own items). Null when the tree has none.
     */
    public static JSONObject tree(JSONObject item, String level) {
        JSONObject relations = item == null ? null : item.optJSONObject("relations");
        org.json.JSONArray nodes = relations == null ? null : relations.optJSONArray("tree");
        for (int i = 0; nodes != null && i < nodes.length(); i++) {
            JSONObject n = nodes.optJSONObject(i);
            if (n == null) continue;
            String role = n.optString("role", ""), kind = n.optString("kind", "");
            if ("season".equals(level) && "parent".equals(role) && "season".equals(kind)) return n;
            if ("show".equals(level) && ("grandparent".equals(role) || "parent".equals(role)) && "show".equals(kind)) return n;
        }
        return null;
    }

    public boolean hasShow() { return !showId.isEmpty(); }

    public boolean hasSeason() { return !seasonId.isEmpty(); }

    /** The browse page of the show or the season: a container's media id ("c:plex:59493"). */
    public static String page(String id) { return "c:" + id; }

    /** As a session extra: "" for NONE, else a small JSON object. */
    public String encode() {
        if (this == NONE || (showId.isEmpty() && seasonId.isEmpty())) return "";
        try {
            return new JSONObject().put("showId", showId).put("seasonId", seasonId)
                    .put("showTitle", showTitle).put("seasonTitle", seasonTitle).toString();
        } catch (org.json.JSONException never) {
            return "";
        }
    }

    /** A session extra back to a context; NONE for "", null or anything unreadable. */
    public static ShowContext decode(String encoded) {
        if (encoded == null || encoded.isEmpty()) return NONE;
        try {
            return of(new JSONObject(encoded));
        } catch (org.json.JSONException unreadable) {
            return NONE;
        }
    }

    private static String id(String v) {
        return v != null && ID.matcher(v).matches() ? v : "";
    }

    private static String words(String v) {
        return v == null || "null".equals(v) ? "" : v.trim();
    }

    @Override public boolean equals(Object o) {
        if (!(o instanceof ShowContext)) return false;
        ShowContext c = (ShowContext) o;
        return showId.equals(c.showId) && seasonId.equals(c.seasonId) && showTitle.equals(c.showTitle) && seasonTitle.equals(c.seasonTitle);
    }

    @Override public int hashCode() { return (showId + "|" + seasonId).hashCode(); }
}
