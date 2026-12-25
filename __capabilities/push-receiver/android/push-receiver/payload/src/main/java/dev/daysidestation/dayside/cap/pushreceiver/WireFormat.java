package dev.daysidestation.dayside.cap.pushreceiver;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.regex.Pattern;

/**
 * The push link's frames, both ways. Pure. The backend's side is
 * __backend/src/1_adapters/notification/AndroidPushBusListener.mjs (push.hello, push.challenge) and
 * AndroidAppPushAdapter.mjs (push.notification, push.cancel, push.dismiss, push.ack).
 *
 *   phone → home  {"type":"push.hello","username","deviceId","installId","token","helloEverySec","caps","economy","app",
 *                  "proof"?: {"keyId","nonceId","signedAt","signature"}}
 *                 {"type":"push.ack","id","rendered","requested","reason"}
 *   home → phone  {"type":"push.notification","notification":{...}}
 *                 {"type":"push.cancel","id"}
 *                 {"type":"push.dismiss","tag"}
 *                 {"type":"push.challenge","id","nonce","expiresAt"}  (a device with an active
 *                  device key: answer with a hello carrying a proof over the nonce)
 *
 * Anything else on the socket (the bus's own frames) is ignored.
 */
final class WireFormat {
    static final String HELLO = "push.hello";
    static final String ACK = "push.ack";
    static final String NOTIFICATION = "push.notification";
    static final String CANCEL = "push.cancel";
    static final String DISMISS = "push.dismiss";
    static final String CHALLENGE = "push.challenge";
    static final String REFUSED = "push.refused";
    /** A challenge nonce: base64url, as device trust issues it. */
    private static final Pattern NONCE = Pattern.compile("[A-Za-z0-9_-]{16,128}");
    /** A notification id or a tag: what the backend makes, and nothing a log line could be steered by. */
    private static final Pattern ID = Pattern.compile("[A-Za-z0-9_.:-]{1,120}");
    private static final int MAX_FRAME = 64 * 1024;

    private WireFormat() { }

    /** What one hello says. toString() leaves the token out, so a stray log line cannot carry it. */
    static final class Hello {
        final String username;
        final String deviceId;
        final String installId;
        final String token;
        final int helloEverySec;
        final JSONObject caps;
        final boolean economy;
        final String app;

        Hello(String username, String deviceId, String installId, String token, int helloEverySec,
              JSONObject caps, boolean economy, String app) {
            this.username = username;
            this.deviceId = deviceId;
            this.installId = installId;
            this.token = token == null ? "" : token;
            this.helloEverySec = helloEverySec;
            this.caps = caps == null ? new JSONObject() : caps;
            this.economy = economy;
            this.app = app;
        }

        @Override public String toString() {
            return "hello " + deviceId + " every " + helloEverySec + "s";
        }
    }

    static String hello(Hello h) {
        return hello(h, null);
    }

    /** The hello with a device-key proof (from {@link HelloProver}), or without one when null. */
    static String hello(Hello h, JSONObject proof) {
        try {
            JSONObject o = new JSONObject()
                    .put("type", HELLO)
                    .put("username", h.username)
                    .put("deviceId", h.deviceId)
                    .put("installId", h.installId)
                    .put("token", h.token)
                    .put("helloEverySec", h.helloEverySec)
                    .put("caps", h.caps)
                    .put("economy", h.economy)
                    .put("app", h.app == null ? JSONObject.NULL : h.app);
            if (proof != null) o.put("proof", proof);
            return o.toString();
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** @param reason null, or one of device_max, fsi_not_granted, notifications_off, economy, dnd */
    static String ack(String id, String rendered, String requested, String reason) {
        try {
            return new JSONObject()
                    .put("type", ACK)
                    .put("id", id)
                    .put("rendered", rendered)
                    .put("requested", requested == null ? JSONObject.NULL : requested)
                    .put("reason", reason == null ? JSONObject.NULL : reason)
                    .toString();
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** One frame from home, checked. */
    static final class Incoming {
        final String type;
        /** The notification id (NOTIFICATION, CANCEL), or the tag (DISMISS). */
        final String key;
        /** NOTIFICATION only. */
        final JSONObject notification;
        /** CHALLENGE only: the nonce to sign; key is the challenge id. */
        final String nonce;

        private Incoming(String type, String key, JSONObject notification) {
            this(type, key, notification, null);
        }

        private Incoming(String type, String key, JSONObject notification, String nonce) {
            this.type = type;
            this.key = key;
            this.notification = notification;
            this.nonce = nonce;
        }
    }

    /** Null for anything that is not one of the five frames, or is malformed. */
    static Incoming parse(String text) {
        if (text == null || text.length() > MAX_FRAME) return null;
        JSONObject o;
        try { o = new JSONObject(text); } catch (JSONException notJson) { return null; }
        String type = o.optString("type", "");
        switch (type) {
            case NOTIFICATION: {
                JSONObject n = o.optJSONObject("notification");
                String id = n == null ? "" : n.optString("id", "");
                return n != null && ID.matcher(id).matches() ? new Incoming(type, id, n) : null;
            }
            case CANCEL: {
                String id = o.optString("id", "");
                return ID.matcher(id).matches() ? new Incoming(type, id, null) : null;
            }
            case DISMISS: {
                String tag = o.optString("tag", "");
                return ID.matcher(tag).matches() ? new Incoming(type, tag, null) : null;
            }
            case CHALLENGE: {
                String id = o.optString("id", "");
                String nonce = o.optString("nonce", "");
                return ID.matcher(id).matches() && NONCE.matcher(nonce).matches() ? new Incoming(type, id, null, nonce) : null;
            }
            case REFUSED:
                return new Incoming(type, o.optString("code", ""), null);
            default:
                return null;
        }
    }
}
