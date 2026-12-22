package dev.daysidestation.dayside.cap.quickinput;

import dev.daysidestation.dayside.cap.quickinput.shell.ZoomInvite;
import dev.daysidestation.dayside.core.Replies;
import dev.daysidestation.dayside.core.backend.Http;
import org.json.JSONArray;
import org.json.JSONObject;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.function.BooleanSupplier;

/** One online operation. Never pass a response body or transport exception to the shell. */
final class MeetingClient {
    private final Http http;
    private final String origin;
    private final Map<String,String> headers = new HashMap<>();
    private final BooleanSupplier current;

    MeetingClient(Http http, String origin, String deviceHeader, String credential, BooleanSupplier current) {
        this.http = http;
        this.origin = origin;
        this.current = current;
        headers.put("Authorization", "Bearer " + credential);
        headers.put("X-Dayside-Device", deviceHeader);
        headers.put("Cache-Control", "no-store");
    }

    private String endpoint(String deviceId) {
        if (!origin.startsWith("https://") || !deviceId.matches("[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}")) {
            throw new IllegalArgumentException();
        }
        return origin + "/api/v1/device/" + deviceId + "/meetings/zoom";
    }

    boolean available(String deviceId, boolean off) {
        try {
            if (!current.getAsBoolean()) return false;
            Http.Reply reply = http.get(endpoint(deviceId), headers);
            JSONObject body = new JSONObject(reply.body);
            return reply.ok() && Boolean.TRUE.equals(body.opt("available"))
                    && (!off || Boolean.TRUE.equals(body.opt("wakeable")));
        } catch (Exception unavailable) { return false; }
    }

    JSONObject targets(ShareDirectory directory) throws Exception {
        Map<String,String> devices = new HashMap<>();
        ShareDestinations.Result list = directory.load(devices);
        if (!"live".equals(list.source)) return Replies.err("offline");
        JSONArray rows = new JSONArray();
        for (ShareDestinations.Dest item : list.items) {
            String device = devices.get(item.target);
            if (device == null || item.group == ShareDestinations.Group.PHONE) continue;
            if (available(device, item.group == ShareDestinations.Group.OFF)) {
                rows.put(item.toJson().put("deviceId", device));
            }
        }
        return current.getAsBoolean() ? Replies.ok().put("destinations", rows) : Replies.err("account_unavailable");
    }

    JSONObject join(String deviceId, String url, String id) throws Exception {
        JSONObject post = new JSONObject().put("url", url).put("dispatchId", id);
        if (!ZoomInvite.direct(url) || !id.matches("(?i)[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}")
                || post.toString().getBytes(StandardCharsets.UTF_8).length > 4096) {
            return Replies.ok().put("status", "invalid");
        }
        if (!current.getAsBoolean()) return Replies.err("account_unavailable");
        try {
            Http.Reply reply = http.postJson(endpoint(deviceId), post.toString(), headers);
            if (!current.getAsBoolean()) return Replies.err("account_unavailable");
            JSONObject body = new JSONObject(reply.body);
            String status = body.optString("status");
            Object observed = body.opt("observedInFront");
            if (reply.ok() && "launched".equals(status) && id.equals(body.opt("dispatchId"))
                    && (Boolean.TRUE.equals(observed) || observed == JSONObject.NULL)) {
                return Replies.ok().put("status", status).put("observedInFront", observed);
            }
            if (!reply.ok() && status.matches("invalid|forbidden|busy|conflict|not_installed|not_allowed|refused|unavailable|unsupported")) {
                return Replies.ok().put("status", status);
            }
        } catch (Exception uncertain) { /* Never repeat a POST. */ }
        return Replies.ok().put("status", "unconfirmed");
    }
}
