package dev.daysidestation.dayside.cap.widgets.shell;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashSet;
import java.util.Set;

/**
 * The Devices tab's badge: how many of the players it lists are playing now (paused not counted).
 * Home answers the ids playing; only the ones on the Devices tab count (this phone is not one of
 * them), and with no list kept yet every id home gave counts.
 */
final class PlayingCount {
    private PlayingCount() {}

    /** {@code playing}: home's ids; {@code screensJson}: the Devices tab's kept list ("" for none). */
    static int of(JSONArray playing, String screensJson) {
        return ids(playing, screensJson).size();
    }

    /**
     * The ids that count, in the Devices list's order (home's order with no list kept): the Playing
     * pane's players.
     */
    static java.util.List<String> ids(JSONArray playing, String screensJson) {
        java.util.List<String> out = new java.util.ArrayList<>();
        if (playing == null || playing.length() == 0) return out;
        java.util.List<String> order = new java.util.ArrayList<>();
        Set<String> listed = null;
        try {
            if (screensJson != null && !screensJson.isEmpty()) {
                JSONArray items = new JSONArray(screensJson);
                listed = new HashSet<>();
                for (int i = 0; i < items.length(); i++) {
                    JSONObject sc = items.optJSONObject(i);
                    if (sc != null && !sc.optString("id").isEmpty() && listed.add(sc.optString("id"))) order.add(sc.optString("id"));
                }
            }
        } catch (Exception unreadable) {
            listed = null;
        }
        Set<String> seen = new HashSet<>();
        for (int i = 0; i < playing.length(); i++) {
            String id = playing.optString(i, "");
            if (!id.isEmpty() && (listed == null || listed.contains(id))) seen.add(id);
        }
        if (listed == null) { for (int i = 0; i < playing.length(); i++) { String id = playing.optString(i, ""); if (seen.remove(id)) out.add(id); } return out; }
        for (String id : order) if (seen.contains(id)) out.add(id);
        return out;
    }
}
