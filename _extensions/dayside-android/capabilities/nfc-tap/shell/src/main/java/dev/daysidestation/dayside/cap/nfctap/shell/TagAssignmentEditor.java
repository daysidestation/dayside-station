package dev.daysidestation.dayside.cap.nfctap.shell;

import org.json.JSONException;
import org.json.JSONObject;

/** Project just the selected assignment, even when switching between trigger forms. */
final class TagAssignmentEditor {
    private static final String ENTITY = "[a-zA-Z0-9_]+\\.[a-zA-Z0-9_-]+";

    private static String required(JSONObject fields, String key, int max) {
        Object raw = fields.opt(key);
        if (!(raw instanceof String) || ((String) raw).trim().isEmpty()
                || ((String) raw).length() > max || ((String) raw).matches("(?s).*\\p{Cntrl}.*")) {
            throw new IllegalArgumentException("Enter a valid " + key + ".");
        }
        return ((String) raw).trim();
    }

    private static String content(JSONObject fields) {
        String id = required(fields, "contentId", 80);
        if (!id.matches("[A-Za-z][A-Za-z0-9_-]{0,15}:[^\\s:][^\\s]{0,62}"))
            throw new IllegalArgumentException("Choose media from the library.");
        return id;
    }

    static JSONObject build(String kind, JSONObject fields) throws JSONException {
        JSONObject assignment = new JSONObject();
        if ("content".equals(kind)) return assignment.put("contentId", content(fields));
        if ("person".equals(kind)) return assignment.put("personId", required(fields, "personId", Integer.MAX_VALUE));
        if (!"action".equals(kind)) throw new IllegalArgumentException("Choose an assignment.");
        String action = required(fields, "action", 32);
        JSONObject trigger = new JSONObject().put("action", action);
        switch (action) {
            case "ambience":
                String room = required(fields, "target", 32);
                if (!room.matches("[A-Za-z0-9][A-Za-z0-9_-]{0,31}")) throw new IllegalArgumentException("Choose a room.");
                trigger.put("target", room);
                String level = required(fields, "level", 16);
                if (!level.matches("silent|ambient|active")) throw new IllegalArgumentException("Choose a level.");
                trigger.put("level", level);
                if (fields.has("theme")) {
                    String theme = required(fields, "theme", Integer.MAX_VALUE);
                    if (!theme.matches("[a-z0-9]+(?:-[a-z0-9]+)*")) throw new IllegalArgumentException("Choose a theme.");
                    trigger.put("theme", theme);
                }
                break;
            case "play": case "queue": case "play-next": case "open": case "clear":
                String target = fields.optString("target", "");
                if (!target.matches("[A-Za-z0-9][A-Za-z0-9_-]{0,31}") || !(fields.opt("target") instanceof String))
                    throw new IllegalArgumentException("Choose a room.");
                trigger.put("target", target);
                if ("open".equals(action)) {
                    String path = required(fields, "path", 500);
                    if (!path.startsWith("/")) throw new IllegalArgumentException("Start the path with /.");
                    trigger.put("path", path);
                } else if (!"clear".equals(action)) trigger.put("contentId", content(fields));
                break;
            case "scene":
                String scene = required(fields, "scene", 128);
                trigger.put("scene", scene.contains(".") ? scene : "scene." + scene);
                break;
            case "ha-service":
                for (String key : new String[]{"service", "entity"}) {
                    if ("entity".equals(key) && fields.isNull(key)) continue;
                    String value = required(fields, key, Integer.MAX_VALUE);
                    if (!value.matches(ENTITY)) throw new IllegalArgumentException("Use domain.name for " + key + ".");
                    trigger.put(key, value);
                }
                copyObject(fields, trigger, "data");
                break;
            case "script":
                trigger.put("endpoint", required(fields, "endpoint", 128));
                copyObject(fields, trigger, "params");
                break;
            default: throw new IllegalArgumentException("Choose a supported trigger.");
        }
        return assignment.put("trigger", trigger);
    }

    private static void copyObject(JSONObject fields, JSONObject trigger, String key) throws JSONException {
        if (!fields.has(key)) return;
        if (fields.optJSONObject(key) == null) throw new IllegalArgumentException("Enter a JSON object for " + key + ".");
        trigger.put(key, fields.getJSONObject(key));
    }

    static String label(String action) {
        switch (action) {
            case "ambience": return "Ambience";
            case "play": return "Play now";
            case "play-next": return "Play next";
            case "queue": return "Add to queue";
            case "scene": return "Activate scene";
            case "ha-service": return "Call Home Assistant service";
            case "open": return "Open page";
            case "clear": return "Clear screen";
            case "script": return "Run script";
            default: return action;
        }
    }

    static String summary(JSONObject trigger) {
        String text = label(trigger.optString("action"));
        for (String key : new String[]{"contentId","path","scene","service","endpoint"})
            if (trigger.has(key)) text += " " + trigger.optString(key);
        if (trigger.has("target")) text += " on " + trigger.optString("target");
        if (trigger.has("entity")) text += " for " + trigger.optString("entity");
        for (String key : new String[]{"data","params"})
            if (trigger.has(key)) text += "\nArguments " + trigger.optString(key);
        return text;
    }
}
