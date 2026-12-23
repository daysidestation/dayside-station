package dev.daysidestation.dayside.cap.nfctap.shell;

import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

final class TagManagerModel {
    static final List<String> LABELS = Arrays.asList("Media", "Person", "Triggers");
    static final String[] KINDS = {"content", "person", "action"};
    String uid;
    private int generation;

    int select(String next) {
        uid = next;
        return ++generation;
    }

    boolean current(int token, String expected) {
        return token == generation && java.util.Objects.equals(uid, expected);
    }

    static JSONObject read(String uid) throws JSONException {
        return new JSONObject().put("op", "manager").put("action", "read").put("uid", uid);
    }

    static String readError(JSONObject answer) {
        String status = answer == null ? "" : text(answer, "status");
        switch (status) {
            case "denied": return "This phone does not have permission to inspect tags.";
            case "unsupported": return "The server does not support the NFC tag manager.";
            case "invalid": return "This tag ID cannot be inspected.";
            case "OFF": return "NFC is switched off in the app.";
            default: return "The NFC tag manager is unavailable. Try again.";
        }
    }

    static String text(JSONObject obj, String field) {
        return obj.isNull(field) ? "" : obj.optString(field, "");
    }

    static List<JSONObject> rows(JSONObject list, String kind, String query) {
        List<JSONObject> result = new ArrayList<>();
        JSONArray tags = list == null ? null : list.optJSONArray("tags");
        String needle = query.trim().toLowerCase(Locale.ROOT);
        for (int i = 0; tags != null && i < tags.length(); ++i) {
            JSONObject tag = tags.optJSONObject(i);
            if (tag == null || !kind.equals(tag.optString("kind")) || text(tag,"uid").isEmpty()) continue;
            String fields = text(tag,"title") + " " + text(tag,"subtitle") + " "
                    + text(tag,"uid") + " " + text(tag,"lastReader");
            if (fields.toLowerCase(Locale.ROOT).contains(needle)) result.add(tag);
        }
        return result;
    }
}
