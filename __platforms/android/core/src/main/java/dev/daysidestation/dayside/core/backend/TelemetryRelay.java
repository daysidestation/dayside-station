package dev.daysidestation.dayside.core.backend;

import dev.daysidestation.dayside.api.PayloadPort;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * The payload end of the phone's telemetry: the installed UiTelemetry keeps every event
 * on disk and hands a batch to this port, which posts it to the backend's
 * {@code POST /api/v1/client-log} and answers {ok:true} only when the backend accepted
 * it (2xx). Anything else ({ok:false}: no network, the backend down or too old, no
 * backend configured) leaves the batch on the phone to be sent again later. Holds
 * nothing itself.
 */
public final class TelemetryRelay {
    public static final String PORT = "telemetry";
    /** The usage log's switch id on This device (SpecialPermissions.switchKey). */
    public static final String SWITCH = "usage-log";
    static final int MAX_EVENTS = 200;

    private final PayloadPort port = PayloadPort.named(PORT);
    private final Backend backend;
    private final Http http;
    private final PayloadPort.Handler onCall = this::handle;
    private final java.util.function.BooleanSupplier on;
    private final java.util.function.Supplier<String> credential;

    public TelemetryRelay(Backend backend, Http http) { this(backend, http, () -> true, () -> ""); }

    /** {@code credential}: this device's own, or "": its log speaks for the device, not its owner. {@code on}: the usage log's switch. Off, every batch is answered as taken and dropped: nothing leaves the phone. */
    public TelemetryRelay(Backend backend, Http http, java.util.function.BooleanSupplier on,
                          java.util.function.Supplier<String> credential) {
        this.backend = backend;
        this.http = http;
        this.on = on;
        this.credential = credential;
    }

    public void attach() { port.attach(onCall); }

    public void detach() { port.detach(onCall); }

    /**
     * One event in the shape the installed screens' telemetry keeps (UiTelemetry): for a line
     * the payload itself has to say, such as which identity this install speaks as.
     */
    public static JSONObject event(String name, String level, String component, JSONObject data, long nowMs) throws Exception {
        return new JSONObject()
                .put("id", java.util.UUID.randomUUID().toString())
                .put("event", name)
                .put("level", level)
                .put("ts", new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSXXX", java.util.Locale.US).format(new java.util.Date(nowMs)))
                .put("data", data == null ? new JSONObject() : data)
                .put("context", new JSONObject().put("app", "phone").put("component", component));
    }

    /** Posts events to client-log as the relay does; true when home took them (2xx). */
    public static boolean send(Backend backend, Http http, String credential, JSONArray events) {
        try {
            Http.Reply r = http.postJson(backend.url("/api/v1/client-log"),
                    new JSONObject().put("source", "android").put("events", events).toString(), asDevice(credential));
            return r.ok();
        } catch (Exception notSent) {
            return false;
        }
    }

    private static java.util.Map<String, String> asDevice(String credential) {
        return credential == null || credential.isEmpty() ? java.util.Collections.emptyMap()
                : java.util.Collections.singletonMap("Authorization", "Bearer " + credential);
    }

    String handle(String request) throws Exception {
        JSONObject in = new JSONObject(request);
        JSONArray events = in.optJSONArray("events");
        if (events == null || events.length() == 0) return new JSONObject().put("ok", true).put("accepted", 0).toString();
        if (events.length() > MAX_EVENTS) return new JSONObject().put("ok", false).put("status", 413).toString();
        // Switched off: the phone deletes the batch (ok) and nothing is sent.
        if (!on.getAsBoolean()) return new JSONObject().put("ok", true).put("accepted", 0).put("dropped", events.length()).toString();
        String url;
        try {
            url = backend.url("/api/v1/client-log");
        } catch (RuntimeException notConfigured) {
            return new JSONObject().put("ok", false).put("status", 503).toString();
        }
        try {
            Http.Reply r = http.postJson(url, new JSONObject().put("source", "android").put("events", events).toString(),
                    asDevice(credential.get()));
            JSONObject out = new JSONObject().put("ok", r.ok()).put("status", r.status);
            if (r.ok()) {
                try { out.put("accepted", new JSONObject(r.body).optInt("accepted", events.length())); }
                catch (Exception notJson) { out.put("accepted", events.length()); }
            }
            return out.toString();
        } catch (java.io.IOException offline) {
            return new JSONObject().put("ok", false).put("status", 0).toString();
        }
    }
}
