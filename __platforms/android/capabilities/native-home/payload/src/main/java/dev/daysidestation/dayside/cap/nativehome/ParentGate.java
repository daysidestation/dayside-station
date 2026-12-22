package dev.daysidestation.dayside.cap.nativehome;

import org.json.JSONObject;

/**
 * The parent code's gate: whether a code opens the parent menu, how many wrong codes came in a
 * row, and until when it refuses every code. Kept as JSON (state/parent-gate.json) so a restart
 * neither forgets a lockout nor lets a used code in again. Never holds a code or the secret.
 *
 * Three wrong codes in a row are free; each one after that locks the pad, for 30 s, then 1, 2,
 * 4... minutes, at most an hour. A right code ends the run.
 */
final class ParentGate {
    enum Result { OPEN, WRONG, LOCKED, NOT_SET_UP }

    static final int FREE_TRIES = 3;
    static final long FIRST_LOCKOUT_MS = 30_000;
    static final long MAX_LOCKOUT_MS = 60L * 60 * 1000;

    int failures;
    long lockedOutUntilMs;
    long lastUsedStep = Long.MIN_VALUE;

    /** How long the pad is refused after this many wrong codes in a row; 0 while they are free. */
    static long lockoutAfter(int failures) {
        if (failures < FREE_TRIES) return 0;
        long ms = FIRST_LOCKOUT_MS;
        for (int i = FREE_TRIES; i < failures && ms < MAX_LOCKOUT_MS; i++) ms *= 2;
        return Math.min(ms, MAX_LOCKOUT_MS);
    }

    /** One code. {@code key} null or empty: the gate is not set up and opens for nothing. */
    synchronized Result attempt(byte[] key, String code, long nowMs) {
        if (key == null || key.length == 0) return Result.NOT_SET_UP;
        if (nowMs < lockedOutUntilMs) return Result.LOCKED;
        long step = Totp.match(key, code, nowMs, lastUsedStep);
        if (step >= 0) {
            lastUsedStep = step;
            failures = 0;
            lockedOutUntilMs = 0;
            return Result.OPEN;
        }
        failures++;
        long wait = lockoutAfter(failures);
        if (wait > 0) lockedOutUntilMs = nowMs + wait;
        return Result.WRONG;
    }

    synchronized JSONObject toJson() {
        try {
            return new JSONObject().put("failures", failures).put("lockedOutUntilMs", lockedOutUntilMs)
                    .put("lastUsedStep", lastUsedStep);
        } catch (org.json.JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    static ParentGate fromJson(JSONObject o) {
        ParentGate g = new ParentGate();
        if (o == null) return g;
        g.failures = Math.max(0, o.optInt("failures", 0));
        g.lockedOutUntilMs = Math.max(0, o.optLong("lockedOutUntilMs", 0));
        g.lastUsedStep = o.optLong("lastUsedStep", Long.MIN_VALUE);
        return g;
    }
}
