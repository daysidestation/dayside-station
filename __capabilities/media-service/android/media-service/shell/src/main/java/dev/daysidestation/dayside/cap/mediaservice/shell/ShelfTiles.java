package dev.daysidestation.dayside.cap.mediaservice.shell;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * A player's shelf as tiles: its pins first, then what was played on it (newest first, a pinned
 * one not twice), at most {@link #MAX} (four across, two rows). Pure: the payload's screen-shelf
 * answer in, tiles out.
 */
final class ShelfTiles {
    static final int COLUMNS = 4, MAX = COLUMNS * 2;

    static final class Tile {
        final String id, kind, title, thumbnail, type;
        final boolean pinned;
        /**
         * What a tap starts, as a media id (Starting.screenLoad reads it): "p:<id>" one item, "c:<id>" a
         * collection's queue, and a show "p:<last episode>|<show>": the show's queue from the episode played
         * here last, so Next and the later seasons follow it.
         */
        final String mediaId;

        Tile(String id, String kind, String title, String thumbnail, String type, boolean pinned, String mediaId) {
            this.id = id; this.kind = kind; this.title = title; this.thumbnail = thumbnail; this.type = type;
            this.pinned = pinned; this.mediaId = mediaId;
        }

        String pinAction() { return pinned ? "Unpin" : "Pin"; }

        /** The pin record home keeps (screen-pin's item). */
        JSONObject item() throws org.json.JSONException {
            JSONObject o = new JSONObject().put("id", id).put("kind", kind).put("title", title);
            if (!thumbnail.isEmpty()) o.put("thumbnail", thumbnail);
            if (!type.isEmpty()) o.put("type", type);
            return o;
        }
    }

    private ShelfTiles() { }

    static List<Tile> of(JSONObject shelf) {
        List<Tile> out = new ArrayList<>();
        if (shelf == null) return out;
        Set<String> seen = new HashSet<>();
        add(out, seen, shelf.optJSONArray("pinned"), true);
        add(out, seen, shelf.optJSONArray("played"), false);
        return out;
    }

    /**
     * A show carries on from the episode played here last, inside the show's queue (never the episode alone);
     * an album or a playlist, or a show with no last episode, plays as a queue; anything else as one item.
     */
    static String mediaId(String id, String kind, String type, String lastContentId) {
        if (!"collection".equals(kind)) return "p:" + id;
        boolean show = "show".equals(type) && lastContentId != null && !lastContentId.isEmpty() && !lastContentId.equals(id);
        return show ? "p:" + lastContentId + "|" + id : "c:" + id;
    }

    private static void add(List<Tile> out, Set<String> seen, JSONArray items, boolean pinned) {
        for (int i = 0; items != null && i < items.length() && out.size() < MAX; i++) {
            JSONObject o = items.optJSONObject(i);
            String id = o == null ? "" : o.optString("id", "");
            String title = o == null ? "" : o.optString("title", "");
            if (id.isEmpty() || title.isEmpty() || !seen.add(id)) continue;
            String kind = "collection".equals(o.optString("kind")) ? "collection" : "item";
            String type = o.optString("type", "");
            out.add(new Tile(id, kind, title, o.optString("thumbnail", ""), type, pinned,
                    mediaId(id, kind, type, o.optString("lastContentId", ""))));
        }
    }
}
