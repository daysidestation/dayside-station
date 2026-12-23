package dev.daysidestation.dayside.cap.widgets.shell;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * Phones playing to home (the payload's {@code intake} op) as the Speakers pane draws them. Pure.
 * A session: {id, name, transport (playing | paused | stopped | ""), title, artist, screen ("" none)}.
 */
final class IntakeWords {
    private IntakeWords() { }

    /** The sessions in an {@code intake} answer, in its order; one without an id is skipped. */
    static List<JSONObject> sessions(String json) {
        List<JSONObject> out = new ArrayList<>();
        try {
            JSONArray list = json == null || json.isEmpty() ? null : new JSONObject(json).optJSONArray("sessions");
            for (int i = 0; list != null && i < list.length(); i++) {
                JSONObject s = list.optJSONObject(i);
                if (s != null && !s.optString("id").isEmpty()) out.add(s);
            }
        } catch (Exception unreadable) { /* none */ }
        return out;
    }

    static boolean playing(JSONObject s) { return "playing".equals(s.optString("transport")); }

    /**
     * The tile's line, as a player's (DeviceState): the title while playing (drawn in the accent),
     * "Title · paused", "Stopped" or "Connected" with no title; then where it shows, "on Office".
     */
    static String line(JSONObject s, String screenName) {
        String transport = s.optString("transport"), title = s.optString("title").trim();
        String what;
        if ("playing".equals(transport)) what = title.isEmpty() ? "Playing" : title;
        else if ("paused".equals(transport)) what = title.isEmpty() ? "Paused" : title + " · paused";
        else if ("stopped".equals(transport)) what = "Stopped";
        else what = title.isEmpty() ? "Connected" : title;
        return screenName == null || screenName.isEmpty() ? what : what + " · on " + screenName;
    }

    /** A screen's name from the phone home's kept screens list ({id, name} rows), else its id; "" for none. */
    static String screenName(String screenId, String screensJson) {
        if (screenId == null || screenId.isEmpty()) return "";
        try {
            JSONArray items = screensJson == null || screensJson.isEmpty() ? new JSONArray() : new JSONArray(screensJson);
            for (int i = 0; i < items.length(); i++) {
                JSONObject o = items.optJSONObject(i);
                if (o != null && screenId.equals(o.optString("id"))) {
                    String name = o.optString("name").trim();
                    return name.isEmpty() ? screenId : name;
                }
            }
        } catch (Exception unreadable) { /* the id */ }
        return screenId;
    }

    /** What a move or stop answer means to the person: null when it was done. */
    static String refusal(JSONObject reply, String doing) {
        if (reply.optBoolean("accepted", false)) return null;
        int status = reply.optInt("status", 0);
        // 404: home without the route yet; 503: home without intake screens configured.
        if (status == 404 || status == 503) return "Home can't " + doing + " a phone yet";
        if (status == 0) return "Home didn't answer";
        return "Couldn't " + doing + " it";
    }
}
