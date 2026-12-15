package dev.daysidestation.dayside.cap.mediaservice;

import dev.daysidestation.dayside.core.Replies;
import dev.daysidestation.dayside.core.backend.Http;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.function.Function;
import java.util.regex.Pattern;

/**
 * Phones playing to home: a phone streaming over Bluetooth to the playback hub ("audio intake").
 * The Devices tab lists them on Speakers and offers play / pause, Move to… a screen, and Stop.
 * Routes: GET /api/v1/intake (the sessions), GET /api/v1/intake/<id> (one, with the screen it
 * shows on), POST /api/v1/intake/<id>/command|move|stop.
 *
 * Only named fields leave here, each a string or a number; a path is built only from a fixed
 * route and an id that matches {@link #ID}. Nothing is retried: a command sent twice would be
 * two commands.
 */
final class IntakeRemote {
    /** A source id as the backend's intake router takes it (ID_PATTERN there). */
    static final Pattern ID = Pattern.compile("[a-z0-9-]{1,64}");
    private static final Pattern COMMAND = Pattern.compile("play|pause|next|previous");
    private static final Pattern TRANSPORT = Pattern.compile("playing|paused|stopped");
    /** Longest text carried from a session (a title, a name). */
    static final int TEXT_MAX = 200;

    private final Http http;
    private final Function<String, String> url;

    IntakeRemote(Http http, Function<String, String> url) {
        this.http = http;
        this.url = url;
    }

    /**
     * The phones playing to home now: {ok, sessions:[{id, name, transport, title, artist, album,
     * durationMs, positionMs, screen}]}. {@code screen} is the screen it shows on, or "" for none
     * or not known. When the list does not carry it, each session's own answer is asked; one that
     * fails leaves "" (the list still answers).
     */
    JSONObject sessions() throws Exception {
        Http.Reply r = http.get(url.apply("/api/v1/intake"));
        if (!r.ok()) throw new MediaApi.Refused("intake", r.status);
        JSONArray found = new JSONObject(r.body).optJSONArray("sessions");
        JSONArray out = new JSONArray();
        for (int i = 0; found != null && i < found.length(); i++) {
            JSONObject s = found.optJSONObject(i);
            if (s == null) continue;
            String id = Json.str(s, "sourceId");
            if (!ID.matcher(id).matches()) continue;
            JSONObject track = s.optJSONObject("track");
            if (track == null) track = new JSONObject();
            String transport = Json.str(s, "transport");
            String screen = s.has("screen") ? screenOf(s) : screenOf(id);
            out.put(new JSONObject().put("id", id)
                    .put("name", text(Json.str(s, "sourceName"), id))
                    .put("transport", TRANSPORT.matcher(transport).matches() ? transport : "")
                    .put("title", text(Json.str(track, "title"), ""))
                    .put("artist", text(Json.str(track, "artist"), ""))
                    .put("album", text(Json.str(track, "album"), ""))
                    .put("durationMs", Math.max(0, track.optLong("durationMs", 0)))
                    .put("positionMs", Math.max(0, s.optLong("positionMs", 0)))
                    .put("screen", screen));
        }
        return Replies.ok().put("sessions", out);
    }

    /** One session's screen from its own answer ({ok, session:{screen}}), "" when it cannot be read. */
    private String screenOf(String id) {
        try {
            Http.Reply r = http.get(url.apply("/api/v1/intake/" + id));
            if (!r.ok()) return "";
            JSONObject session = new JSONObject(r.body).optJSONObject("session");
            return session == null ? "" : screenOf(session);
        } catch (Exception unreadable) {
            return "";
        }
    }

    /** A session's {@code screen}: a device id, or "" (null, missing, or not an id). */
    private static String screenOf(JSONObject session) {
        Object v = session.opt("screen");
        return v instanceof String && ScreenRemote.ID.matcher((String) v).matches() ? (String) v : "";
    }

    /** Play, pause, or a step (next / previous: the phone's own skip, home makes it ±15 s). */
    JSONObject command(String source, String command) throws Exception {
        if (command == null || !COMMAND.matcher(command).matches()) throw new IllegalArgumentException("command");
        return send(source, "/command", new JSONObject().put("command", command));
    }

    /** Loads it on {@code screen} (and clears the screen it was on). */
    JSONObject move(String source, String screen) throws Exception {
        if (screen == null || !ScreenRemote.ID.matcher(screen).matches()) throw new IllegalArgumentException("screen");
        return send(source, "/move", new JSONObject().put("screen", screen));
    }

    /** Pauses the phone and clears the screen it shows on. */
    JSONObject stop(String source) throws Exception {
        return send(source, "/stop", new JSONObject());
    }

    /**
     * {ok, status, accepted, code?, error?}. A 404 is handed back as it is (the route not there yet, or the
     * phone gone): the Devices tab says so and asks the list again.
     */
    private JSONObject send(String source, String route, JSONObject body) throws Exception {
        if (source == null || !ID.matcher(source).matches()) throw new IllegalArgumentException("source");
        Http.Reply r;
        try {
            r = http.postJson(url.apply("/api/v1/intake/" + source + route), body.toString());
        } catch (java.net.SocketTimeoutException sentNoAnswer) {
            return Replies.ok().put("status", 0).put("accepted", false).put("code", "no_answer");
        }
        JSONObject reply = Replies.ok().put("status", r.status).put("accepted", r.ok());
        if (!r.ok()) {
            JSONObject answer;
            try { answer = new JSONObject(r.body); } catch (Exception notJson) { answer = new JSONObject(); }
            Object code = answer.opt("code");
            reply.put("code", code instanceof String ? ScreenRemote.capped((String) code) : "");
            reply.put("error", ScreenRemote.capped(Json.str(answer, "error")));
        }
        return reply;
    }

    private static String text(String s, String fallback) {
        String v = s == null ? "" : s.trim();
        if (v.isEmpty()) v = fallback;
        return v.length() > TEXT_MAX ? v.substring(0, TEXT_MAX) : v;
    }
}
