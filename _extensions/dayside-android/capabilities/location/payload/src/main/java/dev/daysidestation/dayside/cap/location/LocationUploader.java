package dev.daysidestation.dayside.cap.location;

import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.backend.Http;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.net.SocketTimeoutException;
import java.net.URLEncoder;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.function.Supplier;
import java.util.regex.Pattern;

/**
 * Sends one batch to the household location API and says what the queue does next.
 *
 *   POST /api/v1/location/points?user=<user>
 *   Authorization: Bearer <this phone's device token (the inbox token)>
 *   X-Dayside-Device: fleet:<key>                (added to every request by BackendHttp)
 *   {batchId, deviceId, client, points, events}
 *
 *   200 stored, or a duplicate of a stored batch     DONE: drop the batch
 *   400 invalid_batch                                PARK the batch
 *   413                                              SPLIT it in two
 *   422 invalid_batch with rejected [{id}]           PARK_SOME: those aside, the rest were stored
 *   401 device_token_invalid                         HOLD 5 minutes, say so once
 *   403 device_not_allowed                           HOLD with backoff, say so once
 *   503 store_unconfigured / store_unavailable / ledger_unavailable
 *                                                    WAIT retryAfterSeconds; the queue keeps the batch
 *   no connection, a timeout, any other answer       RETRY with backoff, 5 s to 1 h
 *
 * Nothing about a failure is the batch's fault except a 400 or a 422: a phone can be
 * away from its VPN for days, and the store may not be set up yet (the queue holds
 * about a week at the balanced profile).
 */
final class LocationUploader {
    static final String ROUTE = "/api/v1/location/points";
    private static final Pattern DEVICE = Pattern.compile("fleet:[A-Za-z0-9._-]{1,96}");
    static final long AUTH_WAIT_MS = 5 * 60_000L;
    static final long MIN_WAIT_MS = 60_000L;
    static final long MAX_WAIT_MS = 6 * 3_600_000L;

    enum Outcome { DONE, PARK, SPLIT, PARK_SOME, HOLD_AUTH, NOT_ALLOWED, WAIT, RETRY, BLOCKED }

    static final class Result {
        final Outcome outcome;
        final String detail;
        /** For WAIT and HOLD_AUTH: how long before the next try. */
        final long waitMs;
        /** For PARK_SOME: the ids the backend refused. */
        final Set<String> refused;

        Result(Outcome outcome, String detail) { this(outcome, detail, 0, null); }

        Result(Outcome outcome, String detail, long waitMs, Set<String> refused) {
            this.outcome = outcome;
            this.detail = detail;
            this.waitMs = waitMs;
            this.refused = refused == null ? new HashSet<>() : refused;
        }
    }

    private final Backend backend;
    private final Http http;
    private final Supplier<String> token;

    LocationUploader(Backend backend, Http http, Supplier<String> token) {
        this.backend = backend;
        this.http = http;
        this.token = token;
    }

    /** Why nothing can be sent at all, or null. */
    String blocked() {
        if (backend.user().isEmpty()) return "identity.user is not set";
        if (!DEVICE.matcher(backend.deviceHeader()).matches()) return "identity.device is not fleet:<key>";
        if (!backend.configured()) return "the household site is not set";
        String t = token.get();
        if (t == null || t.isEmpty()) return "this build has no device token";
        return null;
    }

    /** The request body: the batch's points and events without the queue's own fields. */
    static JSONObject body(LocationQueue.Batch batch, String deviceId, JSONObject client) throws JSONException {
        return new JSONObject()
                .put("batchId", batch.batchId)
                .put("deviceId", deviceId)
                .put("client", client)
                .put("points", strip(batch.points))
                .put("events", strip(batch.events));
    }

    private static JSONArray strip(JSONArray in) throws JSONException {
        JSONArray out = new JSONArray();
        for (int i = 0; i < in.length(); i++) {
            JSONObject o = new JSONObject(in.getJSONObject(i).toString());
            o.remove("atMs");
            out.put(o);
        }
        return out;
    }

    Result send(LocationQueue.Batch batch, String deviceId, JSONObject client) {
        String why = blocked();
        if (why != null) return new Result(Outcome.BLOCKED, why);
        String url;
        String body;
        try {
            Backend.SiteUser pair = backend.siteUser();
            url = pair.origin + Backend.checkedPath(ROUTE + "?user=" + URLEncoder.encode(pair.user, "UTF-8").replace("+", "%20"));
            body = body(batch, deviceId, client).toString();
        } catch (IllegalStateException | IllegalArgumentException | java.io.UnsupportedEncodingException | JSONException notConfigured) {
            return new Result(Outcome.BLOCKED, "the household site is not set");
        }
        Map<String, String> headers = new HashMap<>();
        headers.put("Authorization", "Bearer " + token.get());
        Http.Reply reply;
        try {
            reply = http.postJson(url, body, headers);
        } catch (SocketTimeoutException sentAndNotAnswered) {
            // The batch id makes a resend safe: a stored batch answers duplicate.
            return new Result(Outcome.RETRY, "timeout");
        } catch (IOException notReached) {
            return new Result(Outcome.RETRY, "no connection");
        }
        return outcome(reply);
    }

    /** What an answer means for the queue. */
    static Result outcome(Http.Reply reply) {
        int s = reply.status;
        JSONObject answer = json(reply.body);
        String error = answer == null ? null : answer.optString("error", null);
        String detail = "HTTP " + s + (error == null ? "" : " " + error);
        if (s == 200 && answer != null && answer.optBoolean("ok", false)) return new Result(Outcome.DONE, detail);
        if (s == 400 && error != null) return new Result(Outcome.PARK, detail);
        if (s == 413) return new Result(Outcome.SPLIT, detail);
        if (s == 422 && answer != null) {
            Set<String> refused = new HashSet<>();
            JSONArray rejected = answer.optJSONArray("rejected");
            if (rejected != null) {
                for (int i = 0; i < rejected.length(); i++) {
                    JSONObject r = rejected.optJSONObject(i);
                    if (r != null && !r.isNull("id")) refused.add(r.optString("id"));
                }
            }
            return new Result(Outcome.PARK_SOME, detail, 0, refused);
        }
        if (s == 401 && "device_token_invalid".equals(error)) return new Result(Outcome.HOLD_AUTH, detail, AUTH_WAIT_MS, null);
        if (s == 403 && "device_not_allowed".equals(error)) return new Result(Outcome.NOT_ALLOWED, detail);
        if (s == 503) return new Result(Outcome.WAIT, detail, waitMs(reply, answer), null);
        // A proxy's page, a sign-in page, a redirect, a 5xx that is not the API's own.
        return new Result(Outcome.RETRY, detail);
    }

    /** The body's retryAfterSeconds, else Retry-After, between a minute and six hours. */
    static long waitMs(Http.Reply reply, JSONObject answer) {
        long seconds = answer == null ? -1 : answer.optLong("retryAfterSeconds", -1);
        if (seconds <= 0) {
            try {
                String header = reply.header("Retry-After");
                if (header != null) seconds = Long.parseLong(header.trim());
            } catch (NumberFormatException aDate) {
                seconds = -1;
            }
        }
        if (seconds <= 0) return MIN_WAIT_MS;
        return Math.max(MIN_WAIT_MS, Math.min(seconds * 1000L, MAX_WAIT_MS));
    }

    private static JSONObject json(String body) {
        try { return body == null || body.isEmpty() ? null : new JSONObject(body); }
        catch (JSONException notJson) { return null; }
    }
}
