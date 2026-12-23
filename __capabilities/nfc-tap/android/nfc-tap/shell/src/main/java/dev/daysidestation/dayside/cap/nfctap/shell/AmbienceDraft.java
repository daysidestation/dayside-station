package dev.daysidestation.dayside.cap.nfctap.shell;

import java.util.LinkedHashMap;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class AmbienceDraft {
    final JSONArray rooms;
    String room = "", level = "", theme = "";

    AmbienceDraft(JSONArray rooms, JSONObject saved) {
        this.rooms = rooms;
        if (saved != null && "ambience".equals(saved.optString("action"))) {
            room = saved.optString("target");
            level = saved.optString("level");
            theme = saved.optString("theme");
        }
    }

    void selectRoom(String id) {
        if (!room.equals(id)) { room = id; level = ""; theme = ""; }
    }

    void selectLevel(String id) {
        if (!level.equals(id)) { level = id; theme = ""; }
    }

    void selectTheme(String id) { theme = id; }

    private static JSONObject find(JSONArray list, String id) {
        for (int i = 0; list != null && i < list.length(); i++) {
            JSONObject item = list.optJSONObject(i);
            if (item != null && id.equals(item.optString("id"))) return item;
        }
        return new JSONObject();
    }

    private static Map<String,String> options(JSONArray list) {
        Map<String,String> names = new LinkedHashMap<>();
        for (int i = 0; list != null && i < list.length(); i++) {
            JSONObject item = list.optJSONObject(i);
            if (item == null) continue;
            String id = item.optString("id");
            if (!id.isEmpty()) names.put(id, item.optString("label", Character.toUpperCase(id.charAt(0)) + id.substring(1)));
        }
        return names;
    }

    Map<String,String> roomOptions() { return options(rooms); }
    private JSONArray levels() { return find(rooms, room).optJSONArray("levels"); }
    Map<String,String> levelOptions() { return options(levels()); }
    Map<String,String> themeOptions() {
        Map<String,String> themes = new LinkedHashMap<>();
        JSONObject selected = find(levels(), level);
        if (selected.has("id") && selected.optBoolean("automatic", true)) themes.put("", "Automatic");
        themes.putAll(options(selected.optJSONArray("themes")));
        return themes;
    }

    String summary() {
        return "Ambience · " + roomOptions().getOrDefault(room, "Unavailable room") + " · "
                + levelOptions().getOrDefault(level, "Unavailable level") + " · "
                + themeOptions().getOrDefault(theme, "Unavailable theme");
    }

    JSONObject fields() throws JSONException {
        if (!roomOptions().containsKey(room)) throw new IllegalArgumentException("Choose a room.");
        if (!levelOptions().containsKey(level)) throw new IllegalArgumentException("Choose a level.");
        if (!themeOptions().containsKey(theme)) throw new IllegalArgumentException("Choose a theme.");
        JSONObject fields = new JSONObject().put("action","ambience").put("target",room).put("level",level);
        if (!theme.isEmpty()) fields.put("theme",theme);
        return fields;
    }
}
