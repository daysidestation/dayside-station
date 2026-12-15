package dev.daysidestation.dayside.cap.biometric;

import dev.daysidestation.dayside.core.spi.IdentityConfirmation;

import org.json.JSONException;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

/**
 * IdentityConfirmation over the two Keystore keys.
 *
 * DEVICE signs the statement at once with the device key (enrolled, pending or active:
 * the backend decides whether it counts). STRONG asks for a Class 3 biometric through the
 * shell's ConfirmActivity, which signs with the biometric key inside the prompt's
 * CryptoObject; it needs an active key, so nobody is asked for a finger the backend would
 * turn down. A STRONG request without a statement is a biometric check with no proof.
 * While the person has the fingerprint switched off (setting feature.biometric.on), every
 * STRONG request is answered UNAVAILABLE (SWITCHED_OFF) without a prompt; DEVICE is not
 * affected. The switch is read again when the prompt begins and when it reports, so a
 * request made just before the switch-off ends the same way and its signature is dropped.
 *
 * The activity reaches back through the payload port `identity` (JSON, see {@link #handle}):
 *   {"op":"begin","id"}                         -> {"ok", "alias"?, "statement"?, "title", "subtitle"}
 *   {"op":"result","id","outcome":"succeeded","signature"?}
 *   {"op":"result","id","outcome":"error","code":<BiometricPrompt error code>}
 *   {"op":"result","id","outcome":"invalidated"}
 * A request with no result in two minutes is answered CANCELLED.
 */
final class Signer implements IdentityConfirmation {
    /** What the phone's biometrics can do now. */
    interface Platform {
        int READY = 0;
        int NONE_ENROLLED = 1;
        int NO_HARDWARE = 2;

        int strongBiometric();
    }

    /** Starts the shell's ConfirmActivity for a request id; false when it could not. */
    interface Prompt {
        boolean start(String id);
    }

    interface Timer {
        /** Runs the task after the delay. */
        void after(long delayMs, Runnable task);
    }

    static final long PROMPT_TIMEOUT_MS = 120_000L;

    // BiometricPrompt error codes (android.hardware.biometrics.BiometricPrompt), as numbers
    // so this class stays plain Java.
    static final int ERROR_HW_UNAVAILABLE = 1;
    static final int ERROR_TIMEOUT = 3;
    static final int ERROR_CANCELED = 5;
    static final int ERROR_LOCKOUT = 7;
    static final int ERROR_LOCKOUT_PERMANENT = 9;
    static final int ERROR_USER_CANCELED = 10;
    static final int ERROR_NO_BIOMETRICS = 11;
    static final int ERROR_HW_NOT_PRESENT = 12;
    static final int ERROR_NEGATIVE_BUTTON = 13;

    private static final class Pending {
        final Request request;
        final String alias;
        final String keyId;
        final Consumer<Result> done;

        Pending(Request request, String alias, String keyId, Consumer<Result> done) {
            this.request = request;
            this.alias = alias;
            this.keyId = keyId;
            this.done = done;
        }
    }

    private final Keys keys;
    private final KeyState state;
    private final Platform platform;
    private final Prompt prompt;
    private final Timer timer;
    private final Runnable onBiometricInvalidated;
    /** The person's fingerprint switch, read at each request. */
    private final BooleanSupplier switchedOn;
    private final Consumer<String> log;
    private final Map<String, Pending> pending = new ConcurrentHashMap<>();

    Signer(Keys keys, KeyState state, Platform platform, Prompt prompt, Timer timer,
           Runnable onBiometricInvalidated, BooleanSupplier switchedOn, Consumer<String> log) {
        this.keys = keys;
        this.state = state;
        this.platform = platform;
        this.prompt = prompt;
        this.timer = timer;
        this.onBiometricInvalidated = onBiometricInvalidated;
        this.switchedOn = switchedOn;
        this.log = log;
    }

    @Override public String keyId(Strength strength) {
        KeyState.Entry e = state.get(purpose(strength));
        if (e == null || "revoked".equals(e.status) || "refused".equals(e.status)) return null;
        return keys.exists(alias(strength)) ? e.keyId : null;
    }

    @Override public Status availability(Strength strength) {
        return unavailableReason(strength) == null ? Status.CONFIRMED : Status.UNAVAILABLE;
    }

    @Override public String unavailableReason(Strength strength) {
        if (strength == Strength.STRONG) {
            if (!switchedOn.getAsBoolean()) return SWITCHED_OFF;
            int bio = platform.strongBiometric();
            if (bio == Platform.NO_HARDWARE) return NO_HARDWARE;
            if (bio == Platform.NONE_ENROLLED) return NONE_ENROLLED;
        }
        KeyState.Entry e = state.get(purpose(strength));
        String alias = alias(strength);
        if (e != null && keys.exists(alias) && keys.invalidated(alias)) return KEY_INVALIDATED;
        if (e == null || !keys.exists(alias)) return KEY_NOT_ACTIVE;
        if (strength == Strength.STRONG && !"active".equals(e.status)) return KEY_NOT_ACTIVE;
        if (strength == Strength.DEVICE && ("revoked".equals(e.status) || "refused".equals(e.status))) return KEY_NOT_ACTIVE;
        return null;
    }

    @Override public void confirm(Request request, Consumer<Result> done) {
        if (request == null || done == null) throw new IllegalArgumentException("confirm needs a request and a callback");
        Strength strength = request.strength == null ? Strength.STRONG : request.strength;
        if (strength == Strength.DEVICE) {
            done.accept(signWithDeviceKey(request));
            return;
        }
        if (!switchedOn.getAsBoolean()) {
            done.accept(switchedOff(request));
            return;
        }
        boolean proof = request.statement != null;
        int bio = platform.strongBiometric();
        if (bio != Platform.READY) {
            done.accept(Result.of(Status.UNAVAILABLE, null, null, bio == Platform.NO_HARDWARE ? NO_HARDWARE : NONE_ENROLLED));
            return;
        }
        String keyId = null;
        if (proof) {
            String why = unavailableReason(Strength.STRONG);
            if (why != null) {
                if (KEY_INVALIDATED.equals(why)) onBiometricInvalidated.run();
                done.accept(Result.of(Status.UNAVAILABLE, null, null, why));
                return;
            }
            keyId = state.get(KeyState.BIOMETRIC).keyId;
        }
        String id = UUID.randomUUID().toString();
        pending.put(id, new Pending(request, proof ? Keys.BIOMETRIC_ALIAS : null, keyId, done));
        boolean started;
        try {
            started = prompt.start(id);
        } catch (RuntimeException | LinkageError refused) {
            started = false;
        }
        if (!started) {
            finish(id, Result.of(Status.FAILED, null, null, null));
            return;
        }
        timer.after(PROMPT_TIMEOUT_MS, () -> finish(id, Result.of(Status.CANCELLED, null, null, null)));
    }

    private Result switchedOff(Request request) {
        log.accept(request.context + " refused: fingerprint switched off");
        return Result.of(Status.UNAVAILABLE, null, null, SWITCHED_OFF);
    }

    private Result signWithDeviceKey(Request request) {
        if (request.statement == null) return Result.of(Status.FAILED, null, null, null);
        String why = unavailableReason(Strength.DEVICE);
        if (why != null) return Result.of(Status.UNAVAILABLE, null, null, why);
        String keyId = state.get(KeyState.DEVICE).keyId;
        try {
            byte[] der = keys.sign(Keys.DEVICE_ALIAS, request.statement.getBytes(StandardCharsets.UTF_8));
            return Result.of(Status.CONFIRMED, keyId, Base64.getUrlEncoder().withoutPadding().encodeToString(der), null);
        } catch (Exception failed) {
            log.accept("device key did not sign (" + request.context + "): " + failed.getClass().getSimpleName());
            return Result.of(Status.FAILED, keyId, null, null);
        }
    }

    /** The `identity` port's handler. */
    String handle(String requestText) throws JSONException {
        JSONObject in = new JSONObject(requestText);
        String id = in.optString("id", "");
        Pending p = pending.get(id);
        switch (in.optString("op", "")) {
            case "begin": {
                if (p == null) return new JSONObject().put("ok", false).toString();
                // Switched off between the request and the prompt: no prompt is shown.
                if (!switchedOn.getAsBoolean()) {
                    finish(id, switchedOff(p.request));
                    return new JSONObject().put("ok", false).toString();
                }
                JSONObject out = new JSONObject().put("ok", true)
                        .put("title", "Confirm it's you")
                        .put("subtitle", p.request.reason == null ? "" : p.request.reason);
                if (p.alias != null) out.put("alias", p.alias).put("statement", p.request.statement);
                return out.toString();
            }
            case "result": {
                if (p == null) return new JSONObject().put("ok", false).toString();
                // Switched off while the prompt was open: whatever it signed is not passed on.
                if (!switchedOn.getAsBoolean()) {
                    finish(id, switchedOff(p.request));
                    return new JSONObject().put("ok", true).toString();
                }
                Result r = fromReport(in, p.keyId, p.alias != null);
                if (KEY_INVALIDATED.equals(r.unavailableReason)) onBiometricInvalidated.run();
                finish(id, r);
                return new JSONObject().put("ok", true).toString();
            }
            default:
                return new JSONObject().put("ok", false).toString();
        }
    }

    /** What the prompt's report means. */
    static Result fromReport(JSONObject report, String keyId, boolean proof) {
        switch (report.optString("outcome", "")) {
            case "succeeded": {
                String signature = report.optString("signature", "");
                if (proof && signature.isEmpty()) return Result.of(Status.FAILED, keyId, null, null);
                return Result.of(Status.CONFIRMED, proof ? keyId : null, proof ? signature : null, null);
            }
            case "invalidated":
                return Result.of(Status.UNAVAILABLE, null, null, KEY_INVALIDATED);
            case "error":
                return fromErrorCode(report.optInt("code", -1));
            default:
                return Result.of(Status.FAILED, null, null, null);
        }
    }

    static Result fromErrorCode(int code) {
        switch (code) {
            case ERROR_HW_UNAVAILABLE:
            case ERROR_HW_NOT_PRESENT:
                return Result.of(Status.UNAVAILABLE, null, null, NO_HARDWARE);
            case ERROR_NO_BIOMETRICS:
                return Result.of(Status.UNAVAILABLE, null, null, NONE_ENROLLED);
            case ERROR_CANCELED:
            case ERROR_USER_CANCELED:
            case ERROR_NEGATIVE_BUTTON:
            case ERROR_TIMEOUT:
                return Result.of(Status.CANCELLED, null, null, null);
            case ERROR_LOCKOUT:
            case ERROR_LOCKOUT_PERMANENT:
            default:
                return Result.of(Status.FAILED, null, null, null);
        }
    }

    private void finish(String id, Result r) {
        Pending p = pending.remove(id);
        if (p == null) return;
        log.accept("confirm " + (p.request.context == null ? "local" : p.request.context) + ": " + r);
        try {
            p.done.accept(r);
        } catch (RuntimeException ignored) {
            // A caller's own failure is its own.
        }
    }

    private static String purpose(Strength strength) {
        return strength == Strength.DEVICE ? KeyState.DEVICE : KeyState.BIOMETRIC;
    }

    private static String alias(Strength strength) {
        return strength == Strength.DEVICE ? Keys.DEVICE_ALIAS : Keys.BIOMETRIC_ALIAS;
    }
}
