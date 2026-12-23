package dev.daysidestation.dayside.cap.mediaservice;

import org.json.JSONArray;
import org.json.JSONObject;

/** Native view of the device contract. Session ids are display data only. */
final class DeviceActivities {
    final JSONObject primary;
    final boolean stale;
    private final JSONArray activities;

    static DeviceActivities read(JSONObject page) {
        return new DeviceActivities(page);
    }

    private DeviceActivities(JSONObject page) {
        stale = page.optBoolean("stale") || (page.optJSONObject("status") != null
                && !page.optJSONObject("status").optBoolean("reachable", true));
        JSONArray rows = page.optInt("version") == 1 ? page.optJSONArray("activities") : null;
        activities = ActivityRows.accept(rows);
        primary = ActivityRows.selectPrimary(activities);
    }

    static DeviceActivities nativeSession(String device, JSONObject sample, long at) throws Exception {
        JSONArray rows = new JSONArray();
        if (sample.optBoolean("car")) {
            rows.put(new JSONObject().put("id","car-"+sample.getString("instanceId"))
                    .put("schema","navigation.browse").put("version",1).put("focused",true)
                    .put("label","Car actions").put("primary",true)
                    .put("payload",new JSONObject().put("collectionId","car-actions")));
        }
        if (!sample.optString("window").isEmpty()) {
            boolean home = "clock".equals(sample.optString("window"));
            rows.put(new JSONObject().put("id","window-"+sample.getString("instanceId")+"-"+sample.getString("window"))
                    .put("schema",home ? "scene.display" : "app.running").put("version",1)
                    .put("foreground",true).put("primary",rows.length()==0).put("label",home ? "Clock" : "Dayside")
                    .put("payload",new JSONObject().put(home ? "sceneId" : "appId",home ? "clock" : "dayside")));
        }
        if (sample.has("contentId")) {
            String session = sample.getString("sessionId");
            String title = sample.optString("title", "");
            JSONObject item = new JSONObject().put("contentId",sample.getString("contentId"))
                    .put("format",sample.getString("format"));
            if (!title.isEmpty()) item.put("title",title);
            if (sample.has("duration")) item.put("duration",sample.getDouble("duration"));
            JSONObject payload = new JSONObject().put("sessionId",session).put("state",sample.getString("state"))
                    .put("currentItem",item).put("position",sample.getDouble("position"))
                    .put("queue",new JSONObject().put("items",new JSONArray()).put("currentIndex",-1).put("upNextCount",0))
                    .put("config",new JSONObject().put("shuffle",sample.getBoolean("shuffle"))
                            .put("repeat",sample.getString("repeat")).put("volume",sample.getInt("volume")).put("shader",JSONObject.NULL))
                    .put("meta",new JSONObject().put("ownerId",device).put("updatedAt",java.time.Instant.ofEpochMilli(at).toString()));
            rows.put(new JSONObject().put("id",session).put("schema","media.playback").put("version",1)
                    .put("label",title.isEmpty() ? "Playback" : title).put("primary",true).put("payload",payload));
        }
        return read(new JSONObject().put("version",1).put("activities",rows));
    }

    JSONObject report(long observedAt) throws Exception {
        return new JSONObject().put("mode","full").put("observedAt",observedAt).put("activities",activities);
    }

    String summary() {
        return primary == null ? "" : (stale ? "Last seen · " : "") + render(primary,false,0);
    }

    // Drop volatile measurements on the phone even if the next read stalls.
    long measurementsExpireAt(long now) {
        long expiry = Long.MAX_VALUE;
        for (int i = 0; i < activities.length(); i++) {
            JSONObject row = activities.optJSONObject(i);
            if (row == null || row.optInt("version") != 1 || !"fitness.workout".equals(row.optString("schema"))) continue;
            JSONObject p = row.optJSONObject("payload");
            JSONArray riders = p == null ? null : p.optJSONArray("participants");
            for (int k = 0; riders != null && k < riders.length(); k++) {
                JSONObject rider = riders.optJSONObject(k);
                long at = rider == null ? -1 : rider.optLong("sampledAt",-1);
                if (at >= 0 && at <= now && now - at < 10000) expiry = Math.min(expiry,at+10000);
            }
        }
        return expiry;
    }

    String lines(long now) {
        StringBuilder text = new StringBuilder();
        for (int i = 0; i < activities.length(); i++) {
            JSONObject row = activities.optJSONObject(i);
            if (row == null) continue;
            if (text.length() > 0) text.append("\n\n");
            text.append(render(row,true,now));
        }
        return text.toString();
    }

    private String render(JSONObject row, boolean detail, long now) {
        String label = row.optString("label","Activity");
        JSONObject p = row.optJSONObject("payload");
        if (p == null || row.optInt("version") != 1) return label;
        StringBuilder out = new StringBuilder(label);
        switch (row.optString("schema")) {
            case "media.playback":
                JSONObject item = p.optJSONObject("currentItem");
                if (item != null) append(out,item.optString("title"));
                append(out,p.optString("state"));
                if (detail) {
                    append(out,p.optString("sessionId"));
                    metric(out,p,"position","s");
                }
                break;
            case "fitness.workout":
                append(out,p.optString("exercise"));
                if (detail && !stale) participants(out,row,p.optJSONArray("participants"),now);
                break;
            case "app.running": append(out,p.optString("appId")); break;
            case "piano.studio": if (p.optBoolean("recording")) append(out,"Recording"); break;
            case "agenda.session": append(out,p.optString("step")); break;
            case "game.session":
            case "media.slideshow":
            case "art.display":
                append(out,p.optString("title"));
                append(out,p.optString("phase"));
                break;
            default: return label;
        }
        JSONArray progress = row.optJSONArray("progress");
        for (int i = 0; progress != null && i < progress.length(); i++) {
            JSONObject step = progress.optJSONObject(i);
            if (step == null || !(step.opt("current") instanceof Number) || (!detail && !step.optBoolean("preferred"))) continue;
            append(out,step.optString("current") + (step.has("total") ? "/" + step.optString("total") : "") + " " + step.optString("unit"));
        }
        return out.toString();
    }

    private static void participants(StringBuilder out, JSONObject row, JSONArray riders, long now) {
        JSONObject audience = row.optJSONObject("audience");
        JSONArray people = audience == null ? null : audience.optJSONArray("people");
        for (int i = 0; riders != null && i < riders.length(); i++) {
            JSONObject rider = riders.optJSONObject(i);
            if (rider == null) continue;
            long at = rider.optLong("sampledAt",-1);
            if (at < 0 || at > now || now - at >= 10000) continue;
            out.append("\n");
            for (int k = 0; people != null && k < people.length(); k++) {
                JSONObject person = people.optJSONObject(k);
                if (person != null && !person.optBoolean("guest") && person.has("id")
                        && person.optString("id").equals(rider.optString("personId"))) out.append(person.optString("name",""));
            }
            metric(out,rider,"cadenceRpm","RPM");
            metric(out,rider,"heartRateBpm","bpm");
            metric(out,rider,"rings","rings");
        }
    }

    private static void metric(StringBuilder out, JSONObject obj, String key, String unit) {
        if (obj.opt(key) instanceof Number) append(out,obj.optString(key) + " " + unit);
    }

    private static void append(StringBuilder out, String value) {
        if (value.isEmpty() || value.contentEquals(out)) return;
        if (out.length() > 0 && out.charAt(out.length()-1) != '\n') out.append(" · ");
        out.append(value);
    }
}
