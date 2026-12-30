package dev.daysidestation.dayside.cap.mediaservice;

import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/** The projected v1 activity contract. Keep in sync with the shared fixtures. */
final class ActivityRows {
    private static boolean text(JSONObject row, String... fields) {
        for (String field : fields) {
            if (!(row.opt(field) instanceof String) || row.optString(field).trim().isEmpty()) return false;
        }
        return true;
    }

    private static boolean number(JSONObject row, String key, double min, boolean integer) {
        if (!(row.opt(key) instanceof Number)) return false;
        double value = row.optDouble(key);
        return Double.isFinite(value) && value >= min && (!integer || (value == Math.floor(value) && value <= 9007199254740991L));
    }

    private static boolean optional(JSONObject row, String fields, String type) {
        for (String key : fields.split(" ")) {
            if (!row.has(key)) continue;
            switch (type) {
                case "ordinal": if (!number(row,key,1,true)) return false; break;
                case "count": if (!number(row,key,0,true)) return false; break;
                case "number": if (!number(row,key,0,false)) return false; break;
                case "boolean": if (!(row.opt(key) instanceof Boolean)) return false; break;
                default: if (!text(row,key)) return false;
            }
        }
        return true;
    }

    private static boolean oneOf(JSONObject row, String key, String choices) {
        return text(row,key) && java.util.Arrays.asList(choices.split(" ")).contains(row.optString(key));
    }

    private static boolean finite(Object value) {
        return value instanceof Number && Double.isFinite(((Number) value).doubleValue());
    }

    private static boolean gameLists(JSONObject p) {
        if (p.has("scores")) {
            JSONArray scores = p.optJSONArray("scores");
            if (scores == null) return false;
            for (int i=0; i<scores.length(); i++) if (!finite(scores.opt(i))) return false;
        }
        return !p.has("participants") || strings(p.optJSONArray("participants"));
    }

    private static boolean playbackOptions(JSONObject config) {
        if (!config.isNull("playbackRate") && !finite(config.opt("playbackRate"))) return false;
        if (config.has("fit") && !oneOf(config,"fit","fit zoom fill")) return false;
        if (!optional(config,"fullscreen","boolean")) return false;
        if (!config.has("locked")) return true;
        JSONArray locked = config.optJSONArray("locked");
        if (locked == null) return false;
        for (int i=0; i<locked.length(); i++) {
            if (!java.util.Arrays.asList("shuffle","repeat","queueEdit","rate","subtitles","input")
                    .contains(locked.opt(i))) return false;
        }
        return true;
    }

    private static boolean playback(JSONObject p) {
        JSONObject item = p.optJSONObject("currentItem"), config = p.optJSONObject("config");
        JSONObject queue = p.optJSONObject("queue"), meta = p.optJSONObject("meta");
        return text(p,"sessionId") && oneOf(p,"state","idle ready loading playing paused buffering stalled ended error")
                && number(p,"position",0,false)
                && optional(p,"hiddenControls muted ducked","boolean")
                && optional(p,"volumePercent","number") && p.optDouble("volumePercent",0) <= 100
                && (p.opt("currentItem") == JSONObject.NULL || (item != null && text(item,"contentId")
                    && oneOf(item,"format","video dash_video hls_video audio singalong readalong readable_paged readable_flow app image composite game")
                    && (item.isNull("duration") || finite(item.opt("duration")))
                    && (item.isNull("title") || text(item,"title"))))
                && meta != null && text(meta,"ownerId","updatedAt")
                && config != null && playbackOptions(config)
                && config.opt("shuffle") instanceof Boolean && oneOf(config,"repeat","off one all")
                && (config.opt("shader") == JSONObject.NULL || text(config,"shader"))
                && number(config,"volume",0,false) && config.optDouble("volume") <= 100
                && queue != null && queue.optJSONArray("items") != null && number(queue,"currentIndex",-1,true)
                && number(queue,"upNextCount",0,true);
    }

    private static boolean workout(JSONObject p) {
        if (!text(p,"sessionId") || !optional(p,"exercise","text") || !optional(p,"riderCount ringsTotal","count")) return false;
        if (!p.has("participants")) return true;
        JSONArray riders = p.optJSONArray("participants");
        if (riders == null) return false;
        for (int i=0;i<riders.length();i++) {
            JSONObject person = riders.optJSONObject(i);
            if (person == null || !text(person,"personId") || !optional(person,"rings sampledAt","count")
                    || !optional(person,"heartRateBpm cadenceRpm","number")) return false;
        }
        return true;
    }

    // Mirror shared/contracts/device-activity/contexts.mjs before reserving any known ID.
    private static boolean progress(JSONArray values) {
        if (values == null) return false;
        Set<String> keys = new HashSet<>();
        int preferred = 0;
        for (int i=0; i<values.length(); i++) {
            JSONObject v = values.optJSONObject(i);
            if (v == null || !text(v,"key","kind","direction","unit") || !keys.add(v.optString("key"))
                    || !number(v,"rate",0,false) || !(v.opt("advancing") instanceof Boolean)
                    || (v.optBoolean("advancing") && v.optDouble("rate") == 0)
                    || !optional(v,"preferred","boolean") || !optional(v,"label next contentId","text")
                    || (v.has("noun") && !oneOf(v,"noun","photo measure verse"))
                    || !optional(v,"sampledAt","count")) return false;
            if (v.optBoolean("preferred") && ++preferred > 1) return false;
            String direction = "up", unit;
            boolean integer = true;
            int min = 0;
            switch (v.optString("kind")) {
                case "sequence": unit = "items"; min = 1; break;
                case "pages": unit = "pages"; min = 1; break;
                case "rounds": unit = "rounds"; min = 1; break;
                case "tasks": unit = "tasks"; break;
                case "goals": unit = "rings"; break;
                case "elapsed": unit = "seconds"; integer = false; break;
                case "allowance": case "countdown": unit = "seconds"; integer = false; direction = "down"; break;
                case "indeterminate": case "continuous":
                    if (!"none".equals(v.opt("unit")) || !"none".equals(v.opt("direction"))
                            || v.has("current") || v.has("total") || v.has("to")) return false;
                    continue;
                default: return false;
            }
            if (!unit.equals(v.opt("unit")) || !direction.equals(v.opt("direction"))
                    || !number(v,"current",min,integer)
                    || (v.has("to") && (!number(v,"to",min,integer) || v.optDouble("current") > v.optDouble("to")))
                    || (v.has("total") && (!number(v,"total",min,integer)
                        || v.optDouble(v.has("to") ? "to" : "current") > v.optDouble("total")))) return false;
        }
        return true;
    }

    private static boolean audience(JSONObject value) {
        JSONArray people = value == null ? null : value.optJSONArray("people");
        if (people == null) return false;
        for (int i=0; i<people.length(); i++) {
            JSONObject p = people.optJSONObject(i);
            if (p == null || !(p.opt("id") instanceof String) || p.optString("id").isEmpty()
                    || !oneOf(p,"role","rider learner player viewer")
                    || (!p.isNull("guest") && !(p.opt("guest") instanceof Boolean))
                    || (!p.isNull("name") && !(p.opt("name") instanceof String))
                    || (p.optBoolean("guest") && p.has("name"))) return false;
        }
        return true;
    }

    private static boolean links(JSONArray values) {
        if (values == null) return false;
        for (int i=0; i<values.length(); i++) {
            JSONObject link = values.optJSONObject(i);
            if (link == null || !text(link,"deviceId") || !optional(link,"expiresAt","count")
                    || !oneOf(link,"kind","interrupts resumes accompanies controls mirrors supersedes transferredFrom")
                    || link.has("sessionId") == link.has("activityId")) return false;
            if (link.has("sessionId")) {
                if (!text(link,"sessionId") || !oneOf(link,"kind","accompanies controls mirrors")) return false;
            } else if (!text(link,"activityId")) return false;
        }
        return true;
    }

    private static boolean strings(JSONArray values) {
        if (values == null) return false;
        for (int i=0; i<values.length(); i++) {
            if (!(values.opt(i) instanceof String) || values.optString(i).trim().isEmpty()) return false;
        }
        return true;
    }

    /** What an app offers to have done, in its own words: this phone knows none of it by name. */
    private static boolean controls(JSONArray items) {
        if (items == null || items.length() == 0) return false;
        for (int i=0; i<items.length(); i++) {
            JSONObject c = items.optJSONObject(i);
            if (c == null || !text(c,"id","label") || !optional(c,"confirm available saves","boolean")
                    || !optional(c,"warning","text")) return false;
        }
        return true;
    }

    private static boolean contextPayload(String schema, String host, JSONObject p) {
        if (p == null) return false;
        boolean media = "media.playback".equals(host), game = "game.session".equals(host);
        switch (schema) {
            case "lifecycle": return oneOf(p,"state","starting active paused waiting interrupted ending ended failed unknown")
                    && text(p,"phase") && number(p,"transitionedAt",0,true);
            case "interruption": return text(p,"activityId","returnTarget","condition");
            case "sharedSession": return text(p,"activityId","sessionId","role");
            case "producer": return text(p,"instanceId","method") && optional(p,"deviceId","text")
                    && strings(p.optJSONArray("authority")) && p.optJSONArray("authority").length() > 0;
            case "outputs": return text(p,"deviceId") && oneOf(p,"kind","audio display") && optional(p,"available","boolean");
            case "controlTarget": return text(p,"activityId") && strings(p.optJSONArray("actions")) && optional(p,"deviceId","text");
            case "controls": return text(p,"activityId") && controls(p.optJSONArray("items"));
            case "origin": return oneOf(p,"kind","local remote scheduled inherited") && optional(p,"dispatchId moveId handoffId","text");
            case "view": return number(p,"zoom",0,false) && p.optDouble("zoom") > 0
                    && oneOf(p,"fit","page width") && oneOf(p,"layout","single double")
                    && optional(p,"x y","number") && p.optDouble("x",0) <= 1 && p.optDouble("y",0) <= 1;
            case "observation": return oneOf(p,"method","direct inferred unknown") && optional(p,"sampledAt","count");
            case "attention": return text(p,"activityId","reason") && optional(p,"deadline","count") && optional(p,"response","text");
            case "completion": return oneOf(p,"kind","natural loop live indefinite dismissal goal budget");
            case "source": return media && text(p,"contentId") && optional(p,"durationSeconds positionSeconds","number")
                    && optional(p,"title artist art description","text");
            case "segment": return media && number(p,"startSeconds",0,false) && number(p,"endSeconds",0,false)
                    && p.optDouble("startSeconds") < p.optDouble("endSeconds") && optional(p,"title description","text");
            case "episode": return media && text(p,"showId") && optional(p,"seasonId","text") && optional(p,"episode","ordinal");
            case "audience": return audience(p);
            case "piano.game": return game && text(p,"gameId") && optional(p,"mode","text");
            case "emulation": return game && oneOf(p,"runtime","RetroArch EmulatorJS") && optional(p,"systemId systemLabel","text");
            case "party": return game && text(p,"sessionId") && optional(p,"role","text");
            default: return false;
        }
    }

    private static JSONObject projectContexts(JSONObject row) {
        if (!row.has("contexts")) return row;
        JSONArray values = row.optJSONArray("contexts");
        if (values == null) return null;
        JSONArray supported = new JSONArray();
        Set<String> seen = new HashSet<>();
        for (int i=0; i<values.length(); i++) {
            JSONObject c = values.optJSONObject(i);
            if (c == null || !number(c,"version",1,true) || c.optLong("version") != 1
                    || !oneOf(c,"schema","lifecycle interruption sharedSession producer outputs controlTarget controls origin view observation "
                            + "attention completion source segment episode audience piano.game emulation party")) continue;
            String schema = c.optString("schema");
            if (!seen.add(schema) && !oneOf(c,"schema","outputs controlTarget attention")) return null;
            if (!contextPayload(schema,row.optString("schema"),c.optJSONObject("payload"))) return null;
            supported.put(c);
        }
        return supported.length() == values.length() ? row : with(row,"contexts",supported);
    }

    private static JSONObject with(JSONObject row, String name, JSONArray value) {
        Map<String,Object> fields = new LinkedHashMap<>();
        java.util.Iterator<String> keys = row.keys();
        while (keys.hasNext()) {
            String key = keys.next();
            fields.put(key,row.opt(key));
        }
        fields.put(name,value);
        return new JSONObject(fields);
    }

    /** The progress this version knows: one counted in a way that came later is left out, as a later context is. */
    private static JSONArray knownProgress(JSONArray values) {
        JSONArray known = new JSONArray();
        for (int i=0; i<values.length(); i++) {
            JSONObject v = values.optJSONObject(i);
            if (v == null || !text(v,"kind") || oneOf(v,"kind","elapsed sequence pages tasks rounds goals allowance countdown "
                    + "indeterminate continuous")) known.put(values.opt(i));
        }
        return known;
    }

    /**
     * An activity of a kind, or a version, this phone has never seen: its name, how far it is and what may be done to it
     * are said the same way by every kind, so they stay. Its payload is not read.
     */
    private static JSONObject unfamiliar(JSONObject row) {
        Map<String,Object> fields = new LinkedHashMap<>();
        for (String key : new String[]{"id","schema","version","label"}) fields.put(key,row.opt(key));
        fields.put("primary",row.optBoolean("primary"));
        fields.put("payload",new JSONObject());
        JSONArray steps = row.optJSONArray("progress"), contexts = row.optJSONArray("contexts"), actions = new JSONArray();
        steps = steps == null ? new JSONArray() : knownProgress(steps);
        if (steps.length() > 0 && progress(steps)) fields.put("progress",steps);
        for (int i=0; contexts != null && i<contexts.length(); i++) {
            JSONObject c = contexts.optJSONObject(i);
            if (c != null && oneOf(c,"schema","controlTarget controls") && number(c,"version",1,true) && c.optLong("version") == 1
                    && contextPayload(c.optString("schema"),row.optString("schema"),c.optJSONObject("payload"))) actions.put(c);
        }
        if (actions.length() > 0) fields.put("contexts",actions);
        return new JSONObject(fields);
    }

    private static JSONObject project(JSONObject row) {
        if (row == null || !text(row,"id","schema","label") || !number(row,"version",1,true)
                || !optional(row,"primary focused foreground","boolean") || !optional(row,"activatedAt","count")
                || !optional(row,"parentId","text")) return null;
        JSONObject p = row.optJSONObject("payload");
        if (p == null) return null;
        if (row.optLong("version") != 1) return unfamiliar(row);
        JSONArray steps = row.optJSONArray("progress");
        if (steps != null) {
            JSONArray known = knownProgress(steps);
            if (known.length() < steps.length()) row = with(row,"progress",known);
        }
        boolean valid;
        switch (row.optString("schema")) {
            case "app.running": valid = text(p,"appId") && optional(p,"mode","text"); break;
            case "art.display": valid = optional(p,"artworkId title artist viewMode","text"); break;
            case "piano.studio": valid = p.opt("recording") instanceof Boolean && optional(p,"elapsedSeconds","number"); break;
            case "piano.practice": valid = text(p,"instrument") && p.opt("performing") instanceof Boolean && optional(p,"voice exercise","text"); break;
            case "game.session": valid = text(p,"gameId","title","phase") && optional(p,"round","ordinal") && gameLists(p)
                    && optional(p,"playSeconds timerSeconds","number") && optional(p,"runId platform systemId systemLabel runtime turn","text"); break;
            case "agenda.session": valid = text(p,"agendaId") && optional(p,"step","text"); break;
            case "learning.session": valid = text(p,"courseId","phase") && optional(p,"checkpoint","ordinal")
                    && optional(p,"contentId waitingReason","text")
                    && optional(p,"accuracyPercent wordsPerMinute cardsPerMinute","number") && p.optDouble("accuracyPercent",0)<=100; break;
            case "reading.session": valid = text(p,"workId") && optional(p,"chapter verse page","ordinal")
                    && optional(p,"contentId narrator title cover","text"); break;
            case "supervision.session": valid = oneOf(p,"state","allowed blocked approval-pending checking") && optional(p,"remainingSeconds","number"); break;
            case "navigation.browse": valid = text(p,"collectionId") && optional(p,"depth","ordinal"); break;
            case "call.session": valid = oneOf(p,"phase","ringing negotiating connected degraded reconnecting ended") && optional(p,"audio video","boolean"); break;
            case "scene.display":
                if (!optional(p,"rotation","text") || !optional(p,"paused","boolean")) return null;
                // fall through to the shared display fields
            case "camera.live":
                valid = text(p,"camera.live".equals(row.optString("schema")) ? "feedId" : "sceneId")
                        && optional(p,"deadline","count") && (!p.has("returnCondition") || oneOf(p,"returnCondition","none dismissed timeout-or-dismiss end-or-dismiss")); break;
            case "media.slideshow": valid = text(p,"queryId") && optional(p,"runId title phase cover","text")
                    && optional(p,"ordinal photoOrdinal","ordinal") && optional(p,"count photoCount","count")
                    && p.optLong("ordinal",0)<=p.optLong("count",Long.MAX_VALUE)
                    && p.optLong("photoOrdinal",0)<=p.optLong("photoCount",Long.MAX_VALUE)
                    && p.optLong("photoCount",0)<=p.optLong("count",Long.MAX_VALUE); break;
            case "fitness.workout": valid = workout(p); break;
            case "media.playback": valid = playback(p); break;
            default: return unfamiliar(row);
        }
        if (!valid || row.optString("id").equals(row.optString("parentId"))
                || (row.has("progress") && !progress(row.optJSONArray("progress")))
                || (row.has("audience") && !audience(row.optJSONObject("audience")))
                || (row.has("links") && !links(row.optJSONArray("links")))) return null;
        return projectContexts(row);
    }

    static JSONArray accept(JSONArray rows) {
        Map<String,JSONObject> valid = new LinkedHashMap<>();
        for (int i=0;rows!=null && i<rows.length();i++) {
            JSONObject row = project(rows.optJSONObject(i));
            if (row != null) valid.putIfAbsent(row.optString("id"),row);
        }
        JSONArray result = new JSONArray();
        for (JSONObject row : valid.values()) {
            Set<String> path = new HashSet<>();
            JSONObject cursor = row;
            while (cursor != null && path.add(cursor.optString("id"))) cursor = valid.get(cursor.optString("parentId"));
            if (cursor != row) result.put(row);
        }
        return result;
    }

    private static int rank(JSONObject row) {
        if (row.optLong("version") != 1) return 0;
        boolean focused = row.optBoolean("focused"), foreground = row.optBoolean("foreground");
        String schema = row.optString("schema");
        if ("app.running".equals(schema)) return focused || foreground ? 1 : 0;
        return focused || ("media.playback".equals(schema) && foreground) ? 2 : 0;
    }

    static JSONObject selectPrimary(JSONArray rows) {
        int claims = 0;
        JSONObject claimed = null, best = null;
        for (int i=0;i<rows.length();i++) {
            JSONObject row = rows.optJSONObject(i);
            if (row.optBoolean("primary")) { claimed = row; claims++; }
            if (best == null || rank(row) > rank(best)) best = row;
            else if (rank(row) == rank(best)) {
                long at = row.optLong("activatedAt",-1), prior = best.optLong("activatedAt",-1);
                boolean focused = row.optBoolean("focused");
                // As the station's registry.mjs: equal starts (its first report after a restart) go to the focused row.
                if (at > prior || (at == prior && (focused != best.optBoolean("focused") ? focused
                        : row.optString("id").compareTo(best.optString("id"))<0))) best = row;
            }
        }
        return claims == 1 ? claimed : best;
    }
}
