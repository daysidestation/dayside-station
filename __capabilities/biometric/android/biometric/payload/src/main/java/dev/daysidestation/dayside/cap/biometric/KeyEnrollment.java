package dev.daysidestation.dayside.cap.biometric;

import dev.daysidestation.dayside.core.backend.Http;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Supplier;

/**
 * Enrolls this phone's keys with the backend's device trust and keeps track of what
 * the backend says about them:
 *
 *   POST /api/v1/device-trust/devices/<id>/challenges {"context":"enroll"}  -> {id, nonce}
 *   (a new Keystore key, attested with the nonce)
 *   POST /api/v1/device-trust/devices/<id>/keys {keyId, purpose, challengeId, publicKey, attestationChain}
 *        202 pending | 400 ATTESTATION_INVALID {reason} | 409 KEY_EXISTS
 *   GET  /api/v1/device-trust/devices/<id>/keys  -> {keys: [{keyId, status}, ...]}
 *
 * Every call carries the inbox token as its bearer (and X-Dayside-Device, added by
 * BackendHttp). A key the backend lists as revoked, or does not list, is enrolled
 * again; a pending one waits for the owner. A 400 is remembered as refused and not
 * tried again until the next start. Log lines name the purpose, the key id and the
 * outcome, never key material or the token.
 */
final class KeyEnrollment {
    static final String BASE = "/api/v1/device-trust/devices/";

    private final Http http;
    private final Function<String, String> url;
    private final Supplier<String> deviceId;
    private final Supplier<String> token;
    private final Keys keys;
    private final KeyState state;
    private final Consumer<String> log;
    private final Supplier<String> keyIdSuffix;
    /** Purposes refused since this payload started: a refusal is retried once per start. */
    private final java.util.Set<String> refusedHere = new java.util.HashSet<>();

    KeyEnrollment(Http http, Function<String, String> url, Supplier<String> deviceId, Supplier<String> token,
                  Keys keys, KeyState state, Consumer<String> log, Supplier<String> keyIdSuffix) {
        this.http = http;
        this.url = url;
        this.deviceId = deviceId;
        this.token = token;
        this.keys = keys;
        this.state = state;
        this.log = log;
        this.keyIdSuffix = keyIdSuffix;
    }

    /** The outcome of one purpose's pass, for tests and the status route. */
    enum Outcome { UNCHANGED, ENROLLED_PENDING, REFUSED, KEY_EXISTS, UNREACHABLE, ERROR }

    /**
     * Brings the keys up to date. `biometricReady` false skips the biometric key (no
     * strong biometric enrolled, or no hardware), `unlockReady` false the unlock key (no
     * screen lock, or an installed app without it). Never throws.
     */
    synchronized Map<String, Outcome> run(boolean biometricReady, boolean unlockReady) {
        Map<String, Outcome> out = new HashMap<>();
        Map<String, String> listed;
        try {
            listed = listed();
        } catch (IOException unreachable) {
            log.accept("device trust not reached: " + unreachable.getClass().getSimpleName());
            out.put(KeyState.DEVICE, Outcome.UNREACHABLE);
            out.put(KeyState.BIOMETRIC, Outcome.UNREACHABLE);
            out.put(KeyState.UNLOCK, Outcome.UNREACHABLE);
            return out;
        }
        out.put(KeyState.DEVICE, pass(KeyState.DEVICE, Keys.DEVICE_ALIAS, Keys.Asks.NOTHING, listed));
        out.put(KeyState.BIOMETRIC, biometricReady
                ? pass(KeyState.BIOMETRIC, Keys.BIOMETRIC_ALIAS, Keys.Asks.FINGER, listed)
                : Outcome.UNCHANGED);
        out.put(KeyState.UNLOCK, unlockReady
                ? pass(KeyState.UNLOCK, Keys.UNLOCK_ALIAS, Keys.Asks.FINGER_OR_SCREEN_LOCK, listed)
                : Outcome.UNCHANGED);
        return out;
    }

    private Outcome pass(String purpose, String alias, Keys.Asks asks, Map<String, String> listed) {
        KeyState.Entry entry = state.get(purpose);
        boolean usable = entry != null && keys.exists(alias) && !keys.invalidated(alias);
        if (usable) {
            String status = listed.get(entry.keyId);
            if (status != null && !status.equals("revoked")) {
                if (!status.equals(entry.status)) {
                    state.put(purpose, entry.keyId, status, null);
                    log.accept(purpose + " key " + entry.keyId + " is " + status);
                }
                return Outcome.UNCHANGED;
            }
            if ("refused".equals(entry.status) && refusedHere.contains(purpose)) return Outcome.UNCHANGED;
            log.accept(purpose + " key " + entry.keyId + (status == null ? " is not known at home" : " was revoked") + ": enrolling a new one");
        } else if (entry != null && keys.exists(alias)) {
            log.accept(purpose + " key " + entry.keyId + " was invalidated: enrolling a new one");
        }
        return enroll(purpose, alias, asks);
    }

    /** Enrolls a new key for the purpose now (also after the prompt found the key invalidated). */
    synchronized Outcome enroll(String purpose, String alias, Keys.Asks asks) {
        String keyId = purpose + "-" + LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss")) + "-" + keyIdSuffix.get();
        try {
            Http.Reply challenge = http.postJson(url.apply(BASE + deviceId.get() + "/challenges"), "{\"context\":\"enroll\"}", headers());
            if (!challenge.ok()) {
                log.accept(purpose + " enrollment: challenge refused (" + challenge.status + ")");
                return Outcome.ERROR;
            }
            JSONObject c = new JSONObject(challenge.body);
            byte[] nonce = Base64.getUrlDecoder().decode(c.getString("nonce"));
            Keys.Generated made = keys.generate(alias, asks, nonce);
            JSONArray chain = new JSONArray();
            for (byte[] cert : made.chain) chain.put(Base64.getEncoder().encodeToString(cert));
            String body = new JSONObject()
                    .put("keyId", keyId)
                    .put("purpose", purpose)
                    .put("challengeId", c.getString("id"))
                    .put("publicKey", Base64.getUrlEncoder().withoutPadding().encodeToString(made.publicKeySpki))
                    .put("attestationChain", chain)
                    .toString();
            Http.Reply reply = http.postJson(url.apply(BASE + deviceId.get() + "/keys"), body, headers());
            if (reply.status == 202) {
                state.put(purpose, keyId, "pending", null);
                log.accept(purpose + " key " + keyId + " enrolled: waiting for the owner");
                return Outcome.ENROLLED_PENDING;
            }
            if (reply.status == 409) {
                log.accept(purpose + " key " + keyId + ": KEY_EXISTS");
                return Outcome.KEY_EXISTS;
            }
            String reason = reasonOf(reply.body);
            state.put(purpose, keyId, "refused", reason);
            refusedHere.add(purpose);
            log.accept(purpose + " key " + keyId + " refused (" + reply.status + "): " + reason);
            return Outcome.REFUSED;
        } catch (IOException unreachable) {
            log.accept(purpose + " enrollment: home not reached (" + unreachable.getClass().getSimpleName() + ")");
            return Outcome.UNREACHABLE;
        } catch (Exception failed) {
            log.accept(purpose + " enrollment failed: " + failed.getClass().getSimpleName());
            return Outcome.ERROR;
        }
    }

    /** keyId -> status of this device's keys at home. */
    private Map<String, String> listed() throws IOException {
        Map<String, String> out = new HashMap<>();
        Http.Reply reply = http.get(url.apply(BASE + deviceId.get() + "/keys"), headers());
        if (!reply.ok()) throw new IOException("keys answered " + reply.status);
        try {
            JSONArray list = new JSONObject(reply.body).optJSONArray("keys");
            for (int i = 0; list != null && i < list.length(); i++) {
                JSONObject k = list.getJSONObject(i);
                out.put(k.getString("keyId"), k.optString("status", "pending"));
            }
        } catch (JSONException malformed) {
            throw new IOException("keys answer unreadable");
        }
        return out;
    }

    private Map<String, String> headers() {
        Map<String, String> h = new HashMap<>();
        h.put("Authorization", "Bearer " + token.get());
        return h;
    }

    private static String reasonOf(String body) {
        try {
            JSONObject o = new JSONObject(body);
            String reason = o.optString("reason", "");
            return reason.isEmpty() ? o.optString("code", "unknown") : reason;
        } catch (JSONException notJson) {
            return "unknown";
        }
    }
}
