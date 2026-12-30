package dev.daysidestation.dayside.cap.mediaservice;

import org.json.JSONArray;
import org.json.JSONObject;

/** Native view of the device contract. Session ids are display data only. */
final class DeviceActivities {
    final JSONObject primary;
    final boolean stale;
    private final JSONArray activities;
    /** The device's screens in one line ("TV on, Desk off"); "" for a device that names none. */
    final String screens;

    static DeviceActivities read(JSONObject page) {
        return new DeviceActivities(page);
    }

    private DeviceActivities(JSONObject page) {
        stale = page.optBoolean("stale") || (page.optJSONObject("status") != null
                && !page.optJSONObject("status").optBoolean("reachable", true));
        screens = screens(page.optJSONObject("status"));
        JSONArray rows = page.optInt("version") == 1 ? page.optJSONArray("activities") : null;
        activities = putOn(ActivityRows.accept(rows));
        primary = ActivityRows.selectPrimary(activities);
    }

    private static String screens(JSONObject status) {
        JSONArray listed = status == null ? null : status.optJSONArray("screens");
        StringBuilder out = new StringBuilder();
        for (int i = 0; listed != null && i < listed.length(); i++) {
            JSONObject screen = listed.optJSONObject(i);
            if (screen == null || !(screen.opt("name") instanceof String) || screen.optString("name").trim().isEmpty()) continue;
            String power = screen.optString("power");
            if (out.length() > 0) out.append(", ");
            out.append(screen.optString("name").trim()).append("on".equals(power) ? " on" : "off".equals(power) ? " off"
                    : "no-picture".equals(power) ? " has no picture" : "");
        }
        return out.toString();
    }

    /**
     * The rows without the screen's own page: that is where it rests, and nothing a person has put on
     * ({@code isScreenItself}, shared/contracts/device-activity/registry.mjs). Alone, it leaves nothing open.
     */
    private static JSONArray putOn(JSONArray rows) {
        JSONArray kept = new JSONArray();
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i), p = row.optJSONObject("payload");
            if (!"app.running".equals(row.optString("schema")) || !"screen".equals(p.optString("appId"))) kept.put(row);
        }
        return kept;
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

    /** Whether something plays on it now: a player that is on, whatever is in front of it. Paused is not playing. */
    boolean playing() {
        for (int i = 0; !stale && i < activities.length(); i++) {
            JSONObject row = activities.optJSONObject(i);
            if (!playback(row)) continue;
            String state = row.optJSONObject("payload").optString("state");
            if ("playing".equals(state) || "buffering".equals(state)) return true;
        }
        return false;
    }

    /**
     * What a device's card draws of the same activity: {title, picture, state, and how far it is}. Something timed gives
     * {position, duration, rate} to move on from; anything else with a total gives {fraction, place} as they stand.
     * Null when nothing is on, or what is known is old: the words of {@link #summary} are all there is then.
     */
    JSONObject card() throws Exception {
        if (primary == null || stale) return null;
        JSONObject out = new JSONObject(), p = primary.optJSONObject("payload"), step = ActivityProgress.of(primary);
        JSONObject item = p == null ? null : p.optJSONObject("currentItem");
        String picture = item == null ? "" : item.optString("thumbnail");
        if (picture.isEmpty() && p != null) picture = p.optString("cover");
        if (!picture.isEmpty()) out.put("picture",picture);
        boolean plays = playback(primary);
        if (plays) out.put("state",p.optString("state"));
        double current = step == null ? Double.NaN : step.optDouble("current"), total = step == null ? Double.NaN : step.optDouble("total");
        if (plays && current >= 0) {
            out.put("position",current).put("rate",step.optDouble("rate",1));
            if (total > 0) out.put("duration",total);
        } else if (current >= 0 && total > 0) {
            out.put("fraction",Math.min(1,step.optDouble("to",current)/total)).put("place",ActivityProgress.place(step));
        }
        return out.put("title",plays || out.has("fraction") ? title(primary,0) : summary());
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

    /** The player that only holds a slideshow's pictures or an open document: worked, never listed (isPlayerOfAnother, registry.mjs). */
    private boolean playerOfAnother(JSONObject row) {
        if (!"media.playback".equals(row.optString("schema"))) return false;
        JSONObject shared = context(row,"sharedSession"), p = row.optJSONObject("payload");
        if (shared != null && "visual".equals(shared.optString("role"))) return true;
        JSONObject item = p == null ? null : p.optJSONObject("currentItem");
        String id = item == null ? "" : item.optString("contentId");
        if (id.isEmpty() || item.optDouble("duration",0) > 0) return false;
        for (int i = 0; i < activities.length(); i++) {
            JSONObject other = activities.optJSONObject(i), work = other == null ? null : other.optJSONObject("payload");
            if (work != null && "reading.session".equals(other.optString("schema"))
                    && (id.equals(work.optString("workId")) || id.equals(work.optString("contentId")))) return true;
        }
        return false;
    }

    String lines(long now) {
        StringBuilder text = new StringBuilder();
        for (int i = 0; i < activities.length(); i++) {
            JSONObject row = activities.optJSONObject(i);
            if (row == null || playerOfAnother(row)) continue;
            if (text.length() > 0) text.append("\n\n");
            text.append(render(row,true,now));
        }
        return text.toString();
    }

    /** What an activity is, in a few words, as every other viewer says it (title.mjs). A kind from a later version gives its label. */
    static String title(JSONObject row, long now) {
        String label = row.optString("label","Activity");
        JSONObject p = row.optJSONObject("payload");
        if (p == null || row.optInt("version") != 1) return label;
        StringBuilder out = new StringBuilder();
        switch (row.optString("schema")) {
            case "media.playback":
                JSONObject item = p.optJSONObject("currentItem");
                if (item != null) append(out,item.optString("title",item.optString("contentId")));
                break;
            case "piano.practice":
                append(out,p.optString("instrument"));
                append(out,p.optString("voice"));
                append(out,p.optString("exercise"));
                if (p.optBoolean("performing")) append(out,"Performing");
                break;
            case "piano.studio":
                append(out,"Studio");
                if (p.optBoolean("recording")) append(out,"Recording");
                break;
            case "fitness.workout":
                append(out,"Workout");
                int riders = riders(p,now);
                if (!p.optString("exercise").isEmpty()) append(out,p.optString("exercise"));
                else if (riders >= 0) append(out,riders + (riders == 1 ? " rider" : " riders"));
                break;
            case "call.session":
                append(out,label);
                append(out,p.optString("phase"));
                if (p.optBoolean("audio")) append(out,"Audio");
                if (p.optBoolean("video")) append(out,"Video");
                break;
            case "scene.display":
                append(out,label);
                if (p.optBoolean("paused")) append(out,"Paused");
                break;
            case "agenda.session": append(out,label); append(out,p.optString("step")); break;
            case "reading.session": case "game.session": case "media.slideshow": append(out,p.optString("title")); break;
            case "art.display":
                append(out,p.optString("title",label));
                append(out,p.optString("artist"));
                break;
            default: break;
        }
        return out.length() == 0 ? label : out.toString();
    }

    /** How many ride: the count home gives, else those measured in the last ten seconds; -1 when neither is said. */
    private static int riders(JSONObject p, long now) {
        if (p.has("riderCount")) return p.optInt("riderCount");
        JSONArray all = p.optJSONArray("participants");
        if (all == null) return -1;
        int count = 0;
        for (int i = 0; i < all.length(); i++) if (sampled(all.optJSONObject(i),now)) count++;
        return count;
    }

    private static boolean sampled(JSONObject rider, long now) {
        long at = rider == null ? -1 : rider.optLong("sampledAt",-1);
        return at >= 0 && at <= now && now - at < 10000;
    }

    /** What stands below the title: its state, how far it is, and the part of it that is on (activityLine.js). */
    static String line(JSONObject row) {
        StringBuilder out = new StringBuilder();
        if (playback(row)) append(out,row.optJSONObject("payload").optString("state"));
        step(out,ActivityProgress.of(row));
        return out.toString();
    }

    /** What comes after it, by name; "" when it does not say. */
    static String next(JSONObject row) {
        JSONObject after = playback(row) ? row.optJSONObject("payload").optJSONObject("upNext") : null, step = ActivityProgress.of(row);
        String title = after == null ? "" : after.optString("title");
        return title.isEmpty() && step != null ? step.optString("next") : title;
    }

    private static boolean playback(JSONObject row) {
        return row.optInt("version") == 1 && "media.playback".equals(row.optString("schema"));
    }

    private static void step(StringBuilder out, JSONObject progress) {
        if (progress == null) return;
        append(out,ActivityProgress.words(progress));
        append(out,progress.optString("label"));
    }

    private String render(JSONObject row, boolean detail, long now) {
        StringBuilder out = new StringBuilder(title(row,now));
        if (!detail || row.optInt("version") != 1 || !"fitness.workout".equals(row.optString("schema"))) {
            append(out,line(row));
        } else {
            // Station sends one progress for each row, a workout included. An older station may send several: each is said.
            JSONArray all = row.optJSONArray("progress");
            for (int i = 0; all != null && i < all.length(); i++) step(out,all.optJSONObject(i));
            if (!stale) participants(out,row,row.optJSONObject("payload").optJSONArray("participants"),now);
        }
        String next = detail ? next(row) : "";
        return next.isEmpty() ? out.toString() : out + "\nUp next · " + next;
    }

    /**
     * The document open on the screen as its remote works it: {page, to? (the last page showing), pageCount?, zoom, x?, y?, fit, layout, actions, contentId, title?, cover?}, from the
     * reading row's one progress, its {@code view} and its own {@code controlTarget}. Null when none is open, the page is an old one, or the
     * row gives no pages or no view (a read-along, which a remote cannot turn). Empty {@code actions}: they may see it and not work it.
     */
    JSONObject document() throws Exception {
        if (stale) return null;
        JSONObject open = null;
        for (int i = 0; i < activities.length(); i++) {
            JSONObject row = activities.optJSONObject(i);
            if (row.optInt("version") != 1 || !"reading.session".equals(row.optString("schema")) || context(row, "view") == null) continue;
            if (open == null || row == primary) open = row;
        }
        if (open == null) return null;
        JSONObject step = ActivityProgress.of(open), view = context(open, "view");
        int page = step == null || !"pages".equals(step.optString("unit")) ? 0 : step.optInt("current", 0);
        if (page < 1) return null;
        JSONObject out = new JSONObject().put("page", page).put("zoom", view.getDouble("zoom"))
                .put("fit", view.getString("fit")).put("layout", view.getString("layout"));
        for (String side : new String[] { "x", "y" }) if (view.has(side)) out.put(side, view.getDouble(side));
        if (step.has("total")) out.put("pageCount", step.getInt("total"));
        if (step.optInt("to", 0) > page) out.put("to", step.getInt("to"));
        JSONObject work = open.getJSONObject("payload");
        out.put("contentId", work.optString("contentId", work.optString("workId")));
        if (work.has("title")) out.put("title", work.getString("title"));
        if (work.has("cover")) out.put("cover", work.getString("cover"));
        // A page says its view and its controls together, so a view alone means home left the controls out: this
        // person may not work the screen.
        JSONArray actions = actions(open);
        return out.put("actions", actions == null ? new JSONArray() : actions);
    }

    /**
     * What a player's buttons may do now (offeredActions, activityActions.js): the session that is on says so itself, also
     * under a slideshow or behind a score; else what is on says it. An open document has its own ({@link #document}).
     * Null when nothing says.
     */
    JSONArray playbackActions(String sessionId) {
        for (int i = 0; i < activities.length(); i++) {
            JSONObject row = activities.optJSONObject(i);
            if (playback(row) && row.optJSONObject("payload").optString("sessionId").equals(sessionId)) return actions(row);
        }
        return primary == null || "reading.session".equals(primary.optString("schema")) && primary.optInt("version") == 1 ? null : actions(primary);
    }

    /** What the app that is on offers to have done to it: {activityId, items}. Null when it offers nothing, or the page is an old one. */
    JSONObject controls() {
        JSONObject offered = stale ? null : context(primary, "controls");
        return offered != null && primary.optString("id").equals(offered.optString("activityId")) ? offered : null;
    }

    private static JSONObject context(JSONObject row, String schema) {
        JSONArray contexts = row == null ? null : row.optJSONArray("contexts");
        for (int i = 0; contexts != null && i < contexts.length(); i++) {
            JSONObject c = contexts.optJSONObject(i);
            if (schema.equals(c.optString("schema"))) return c.optJSONObject("payload");
        }
        return null;
    }

    private static JSONArray actions(JSONObject row) {
        JSONArray contexts = row == null ? null : row.optJSONArray("contexts");
        for (int i = 0; contexts != null && i < contexts.length(); i++) {
            JSONObject c = contexts.optJSONObject(i), p = c.optJSONObject("payload");
            if ("controlTarget".equals(c.optString("schema")) && row.optString("id").equals(p.optString("activityId"))) {
                return p.optJSONArray("actions");
            }
        }
        return null;
    }

    private static void participants(StringBuilder out, JSONObject row, JSONArray riders, long now) {
        JSONObject audience = row.optJSONObject("audience");
        JSONArray people = audience == null ? null : audience.optJSONArray("people");
        for (int i = 0; riders != null && i < riders.length(); i++) {
            JSONObject rider = riders.optJSONObject(i);
            if (!sampled(rider,now)) continue;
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
