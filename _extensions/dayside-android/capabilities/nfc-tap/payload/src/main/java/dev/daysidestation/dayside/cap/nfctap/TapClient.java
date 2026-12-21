package dev.daysidestation.dayside.cap.nfctap;

import dev.daysidestation.dayside.core.backend.Http;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Supplier;

/**
 * Sends one sticker tap home and reads the answer:
 *
 *   POST /api/v1/device/<id>/nfc/taps  {tapId, uid, at, lockState, proof}
 *     200 {ok, status, label?, response}       shown as it is
 *     428 {code: CONFIRMATION_REQUIRED, challenge}  signed with the biometric key
 *                                                  (Prover) and sent once more with proof
 *     401 the token, or a refused proof
 *
 * A tap that home did not answer (no connection, a timeout) is sent once more with the same
 * tapId, which home answers once, so a lost reply never fires a sticker twice. A tap that
 * carries a proof is never sent again: its nonce is single-use. The bearer is the inbox
 * token, which no log line holds; a line names the uid's last four characters and the
 * outcome.
 */
final class TapClient {
    /** Signs the `nfc:tap` statement for a challenge: the proof object, or null when not confirmed. */
    /**
     * Answers the proof, or null when it was not confirmed, or {@link #declined} when the
     * phone refused to ask with a reason the person should read.
     */
    interface Prover {
        JSONObject prove(String tapId, JSONObject challenge);
    }

    /** What happened to a tap. {@code response} is the card to show, never null. */
    static final class Outcome {
        final String status;
        final JSONObject response;
        final int httpStatus;
        /** Home's whole answer, or null when there was none (not reached, not JSON). */
        final JSONObject json;

        Outcome(String status, JSONObject response, int httpStatus) {
            this(status, response, httpStatus, null);
        }

        Outcome(String status, JSONObject response, int httpStatus, JSONObject json) {
            this.status = status;
            this.response = response;
            this.httpStatus = httpStatus;
            this.json = json;
        }
    }

    static final String PATH = "/api/v1/device/%s/nfc/taps";
    static final String ADMIN_PATH = "/api/v1/device/%s/nfc/admin";

    private final Http http;
    private final Function<String, String> url;
    private final Supplier<String> deviceId;
    private final Supplier<String> token;
    private final Supplier<String> now;
    private final Consumer<String> log;

    TapClient(Http http, Function<String, String> url, Supplier<String> deviceId, Supplier<String> token,
              Supplier<String> now, Consumer<String> log) {
        this.http = http;
        this.url = url;
        this.deviceId = deviceId;
        this.token = token;
        this.now = now;
        this.log = log;
    }

    Outcome send(String uid, String tapId, String lockState, Prover prover) {
        String path = String.format(java.util.Locale.ROOT, PATH, deviceId.get());
        Http.Reply reply;
        try {
            reply = post(path, body(uid, tapId, lockState, null), true);
        } catch (IOException unreachable) {
            log.accept("tap " + tail(uid) + " not sent: " + unreachable.getClass().getSimpleName());
            return new Outcome("unreachable", card("Home not reached", "The sticker did nothing."), 0);
        }
        if (reply.status == 428) {
            JSONObject challenge = challengeOf(reply);
            if (challenge == null || prover == null) return refused(uid, "no_challenge", "Needs a fingerprint", 428);
            JSONObject proof = prover.prove(tapId, challenge);
            if (proof == null) return refused(uid, "not_confirmed", "Not confirmed", 428);
            if (proof.has(DECLINED)) {
                log.accept("tap " + tail(uid) + " -> declined");
                return new Outcome("declined", card("Needs a fingerprint", proof.optString(DECLINED)), 428);
            }
            try {
                reply = post(path, body(uid, tapId, lockState, proof), false);
            } catch (IOException unreachable) {
                log.accept("tap " + tail(uid) + " proof not sent: " + unreachable.getClass().getSimpleName());
                return new Outcome("unreachable", card("Home not reached", "The sticker did nothing."), 0);
            }
        }
        return read(uid, reply);
    }

    private Http.Reply post(String path, String body, boolean retry) throws IOException {
        try {
            return http.postJson(url.apply(path), body, headers());
        } catch (IOException first) {
            if (!retry) throw first;
            return http.postJson(url.apply(path), body, headers());
        }
    }

    private Outcome read(String uid, Http.Reply reply) {
        JSONObject json = parse(reply.body);
        if (reply.status == 401) {
            String code = json == null ? "" : json.optString("code", "");
            log.accept("tap " + tail(uid) + " refused (401 " + code + ")");
            return new Outcome("unauthorized", json != null && json.optJSONObject("response") != null
                    ? json.optJSONObject("response") : card("Home refused this phone", null), 401);
        }
        if (!reply.ok() || json == null) {
            log.accept("tap " + tail(uid) + " failed (" + reply.status + ")");
            return new Outcome("failed", card("The sticker did not work", null), reply.status);
        }
        String status = json.optString("status", json.optBoolean("ok", false) ? "triggered" : "failed");
        JSONObject response = json.optJSONObject("response");
        log.accept("tap " + tail(uid) + " -> " + status + " (" + reply.status + ")");
        return new Outcome(status, response != null ? response : card(json.optString("label", "Sticker"), null), reply.status, json);
    }

    /**
     * An admin phone changes a tag's mapping:
     *
     *   POST /api/v1/device/&lt;id&gt;/nfc/admin  {requestId, op: map|remove, uid, contentId?, lockState, proof}
     *     200 {status: mapped|removed|UNLOCK_REQUIRED|UNKNOWN_TAG|STICKER_TAG|FAILED, admin?, response}
     *     428 CONFIRMATION_REQUIRED, challenge   signed (Prover, the subject is the change) and sent once more
     *     401 the token or a refused proof; 403 NOT_ADMIN
     *
     * Retried once with the same requestId when home was not reached (home answers a repeated
     * requestId from memory); a request that carries a proof is never sent twice.
     */
    Outcome admin(String op, String uid, String contentId, String requestId, String lockState, Prover prover) {
        String path = String.format(java.util.Locale.ROOT, ADMIN_PATH, deviceId.get());
        Http.Reply reply;
        try {
            reply = post(path, adminBody(op, uid, contentId, requestId, lockState, null), true);
        } catch (IOException unreachable) {
            log.accept("admin " + op + " " + tail(uid) + " not sent: " + unreachable.getClass().getSimpleName());
            return new Outcome("unreachable", card("Home not reached", "Nothing was changed."), 0);
        }
        if (reply.status == 428) {
            JSONObject challenge = challengeOf(reply);
            if (challenge == null || prover == null) return refused(uid, "no_challenge", "Needs a fingerprint", 428);
            JSONObject proof = prover.prove(requestId, challenge);
            if (proof == null) return refused(uid, "not_confirmed", "Not confirmed", 428);
            if (proof.has(DECLINED)) {
                log.accept("admin " + op + " " + tail(uid) + " -> declined");
                return new Outcome("declined", card("Needs a fingerprint", proof.optString(DECLINED)), 428);
            }
            try {
                reply = post(path, adminBody(op, uid, contentId, requestId, lockState, proof), false);
            } catch (IOException unreachable) {
                log.accept("admin " + op + " " + tail(uid) + " proof not sent: " + unreachable.getClass().getSimpleName());
                return new Outcome("unreachable", card("Home not reached", "Nothing was changed."), 0);
            }
        }
        JSONObject json = parse(reply.body);
        if (reply.status == 403) {
            log.accept("admin " + op + " " + tail(uid) + " refused (403 not an admin phone)");
            return new Outcome("NOT_ADMIN", card("This phone cannot change tags", null), 403, json);
        }
        if (reply.status == 401) {
            String code = json == null ? "" : json.optString("code", "");
            log.accept("admin " + op + " " + tail(uid) + " refused (401 " + code + ")");
            return new Outcome("unauthorized", json != null && json.optJSONObject("response") != null
                    ? json.optJSONObject("response") : card("Home refused this phone", null), 401, json);
        }
        if (!reply.ok() || json == null) {
            log.accept("admin " + op + " " + tail(uid) + " failed (" + reply.status + ")");
            return new Outcome("failed", card("Could not change the tag", null), reply.status);
        }
        String status = json.optString("status", "failed");
        JSONObject response = json.optJSONObject("response");
        log.accept("admin " + op + " " + tail(uid) + " -> " + status + " (" + reply.status + ")");
        return new Outcome(status, response != null ? response : card(status, null), reply.status, json);
    }

    /** Only a revision-bound Run can select the taps route here. Reads never sign. */
    JSONObject managerPost(JSONObject body, String subject, Prover prover) throws JSONException {
        boolean run = body.has("runRevision");
        String path = String.format(java.util.Locale.ROOT, run ? PATH : ADMIN_PATH, deviceId.get());
        Http.Reply reply;
        try {
            reply = post(path, body.toString(), true);
            if (reply.status == 428) {
                JSONObject challenge = challengeOf(reply);
                if (subject == null || challenge == null || !subject.equals(challenge.opt("subject"))) {
                    return failure("denied");
                }
                JSONObject proof = prover.prove(subject, challenge);
                if (proof == null || proof.has(DECLINED)) {
                    JSONObject result = failure("not_confirmed");
                    if (proof != null) result.put("message", proof.optString(DECLINED));
                    return result;
                }
                reply = post(path, body.put("proof", proof).toString(), false);
            }
        } catch (IOException unreachable) {
            return failure("unavailable");
        }
        switch (reply.status) {
            case 401: case 403: case 428: return failure("denied");
            case 404: case 405: case 501: return failure("unsupported");
            case 409: return failure("conflict").put("refreshRequired", true);
            case 400: return failure("invalid");
        }
        JSONObject json = parse(reply.body);
        if (!reply.ok() || json == null) return failure("unavailable");
        if ("UNLOCK_REQUIRED".equals(json.optString("status"))) return failure("UNLOCK_REQUIRED");
        if (!Boolean.TRUE.equals(json.opt("ok"))) return failure("denied");
        return json;
    }

    static JSONObject failure(String status) throws JSONException {
        return new JSONObject().put("ok", false).put("status", status);
    }

    JSONObject withAbsoluteArt(JSONObject admin) {
        if (admin == null) return null;
        absoluteThumb(admin);
        absoluteThumb(admin.optJSONObject("mapping"));
        for (String key : new String[]{"tags", "people"}) {
            org.json.JSONArray rows = admin.optJSONArray(key);
            if (rows != null) for (int i = 0; i < rows.length(); i++) absoluteThumb(rows.optJSONObject(i));
        }
        return admin;
    }

    private void absoluteThumb(JSONObject item) {
        if (item == null) return;
        String thumb = item.optString("thumb", "");
        if (thumb.startsWith("/") && !thumb.startsWith("//")) {
            try { item.put("thumb", url.apply(thumb)); } catch (JSONException ignored) { }
        }
    }

    private String adminBody(String op, String uid, String contentId, String requestId, String lockState, JSONObject proof) {
        try {
            JSONObject b = new JSONObject()
                    .put("requestId", requestId)
                    .put("op", op)
                    .put("uid", uid)
                    .put("lockState", lockState)
                    .put("proof", proof == null ? JSONObject.NULL : proof);
            if (contentId != null) b.put("contentId", contentId);
            return b.toString();
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private Outcome refused(String uid, String status, String title, int httpStatus) {
        log.accept("tap " + tail(uid) + " -> " + status);
        return new Outcome(status, card(title, null), httpStatus);
    }

    private String body(String uid, String tapId, String lockState, JSONObject proof) {
        try {
            return new JSONObject()
                    .put("tapId", tapId)
                    .put("uid", uid)
                    .put("at", now.get())
                    .put("lockState", lockState)
                    .put("proof", proof == null ? JSONObject.NULL : proof)
                    .toString();
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private Map<String, String> headers() {
        Map<String, String> h = new HashMap<>();
        String t = token.get();
        if (t != null && !t.isEmpty()) h.put("Authorization", "Bearer " + t);
        return h;
    }

    private static JSONObject challengeOf(Http.Reply reply) {
        JSONObject json = parse(reply.body);
        JSONObject c = json == null ? null : json.optJSONObject("challenge");
        if (c == null || c.optString("id", "").isEmpty() || c.optString("nonce", "").isEmpty()) return null;
        return c;
    }

    private static JSONObject parse(String text) {
        try {
            return text == null || text.isEmpty() ? null : new JSONObject(text);
        } catch (JSONException notJson) {
            return null;
        }
    }

    /** A short heads-up card made here, for an outcome home did not describe. */
    static final String DECLINED = "declined";

    /** A Prover's answer when the phone refused to ask: the card says why. */
    static JSONObject declined(String text) {
        try {
            return new JSONObject().put(DECLINED, text);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    static JSONObject card(String title, String body) {
        try {
            JSONObject c = new JSONObject().put("attention", "heads-up").put("title", title).put("timeoutSec", 4);
            if (body != null) c.put("body", body);
            return c;
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** The last four characters of a uid, for a log line. */
    static String tail(String uid) {
        if (uid == null) return "?";
        return uid.length() <= 4 ? "?" : "…" + uid.substring(uid.length() - 4);
    }
}
