package dev.daylightstation.daylight.cap.midibridge;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.Arrays;
import java.util.List;
import java.util.function.LongSupplier;

/**
 * The repair lease: one per tablet, in memory. While someone holds it, the routes that
 * change the Bluetooth link refuse callers that do not hold it, so a person's fix, the
 * doctor's automatic fix and the backend's ladders do not fight over the radio.
 *
 * With no lease held every route works as it always has: a caller that knows nothing
 * of leases is not affected.
 */
final class RepairLease {
    static final String DOCTOR_AUTO = "doctor-auto";
    static final String DOCTOR_PERSON = "doctor-person";
    static final String BACKEND_LINK = "backend-link";
    static final String BACKEND_SPEAKER = "backend-speaker";
    static final List<String> OWNERS = Arrays.asList(DOCTOR_AUTO, DOCTOR_PERSON, BACKEND_LINK, BACKEND_SPEAKER);

    static final long TTL_MIN_MS = 1_000L;
    static final long TTL_MAX_MS = 600_000L;
    static final long TTL_DEFAULT_MS = 120_000L;

    /** Event name for the log and the sink. */
    static final String EVENT = "piano.link.lease";

    /** The lease as held. */
    static final class Held {
        final String owner;
        final String rung;
        final long startedAt;
        final long expiresAt;

        Held(String owner, String rung, long startedAt, long expiresAt) {
            this.owner = owner;
            this.rung = rung;
            this.startedAt = startedAt;
            this.expiresAt = expiresAt;
        }

        JSONObject toJson() {
            try {
                return new JSONObject().put("owner", owner).put("rung", rung == null ? JSONObject.NULL : rung)
                        .put("startedAt", startedAt).put("expiresAt", expiresAt);
            } catch (JSONException e) { throw new IllegalStateException(e); }
        }
    }

    /** What a request to take the lease came to. */
    static final class Taken {
        final boolean ok;
        final Held lease;
        /** The owner whose lease a doctor-person request pre-empted, or null. */
        final String preempted;

        Taken(boolean ok, Held lease, String preempted) {
            this.ok = ok;
            this.lease = lease;
            this.preempted = preempted;
        }
    }

    private final LongSupplier clock;
    private final PianoDoctor.Sink sink;
    private Held held;

    RepairLease(LongSupplier clock, PianoDoctor.Sink sink) {
        this.clock = clock;
        this.sink = sink;
    }

    static boolean validOwner(String owner) { return owner != null && OWNERS.contains(owner); }

    static long clampTtl(long ttlMs) { return Math.max(TTL_MIN_MS, Math.min(TTL_MAX_MS, ttlMs)); }

    /** Take or extend the lease for {@code owner}. Refused when another owner holds it, unless the owner is doctor-person. */
    synchronized Taken take(String owner, long ttlMs, String rung) {
        if (!validOwner(owner)) throw new IllegalArgumentException("owner must be one of " + OWNERS);
        long now = clock.getAsLong();
        expireIfDue(now);
        long ttl = clampTtl(ttlMs);
        Held h = held;
        if (h == null) {
            held = new Held(owner, rung, now, now + ttl);
            emit("taken", owner, rung, owner, "info");
            return new Taken(true, held, null);
        }
        if (h.owner.equals(owner)) {
            held = new Held(owner, rung != null ? rung : h.rung, h.startedAt, now + ttl);
            emit("extended", owner, held.rung, owner, "info");
            return new Taken(true, held, null);
        }
        if (DOCTOR_PERSON.equals(owner)) {
            held = new Held(owner, rung, now, now + ttl);
            emit("preempted", h.owner, h.rung, owner, "warn");
            return new Taken(true, held, h.owner);
        }
        emit("refused", h.owner, h.rung, owner, "warn");
        return new Taken(false, h, null);
    }

    /** Release if {@code owner} holds it. */
    synchronized boolean release(String owner) {
        expireIfDue(clock.getAsLong());
        Held h = held;
        if (h == null || !h.owner.equals(owner)) return false;
        held = null;
        emit("released", owner, h.rung, owner, "info");
        return true;
    }

    /** The lease now, or null when free or expired. */
    synchronized Held current() {
        expireIfDue(clock.getAsLong());
        return held;
    }

    synchronized boolean heldBy(String owner) {
        Held h = current();
        return h != null && h.owner.equals(owner);
    }

    /** The lease for GET /doctor: its JSON, or JSONObject.NULL. */
    Object json() {
        Held h = current();
        return h == null ? JSONObject.NULL : h.toJson();
    }

    /**
     * Whether a guarded route may run. Null when it may: no lease is held, the caller
     * names the holder in {@code as}, or {@code force} overrides (logged). Otherwise the
     * refusal body, {"ok":false,"code":"busy","lease":{…}}, for a 409.
     */
    synchronized JSONObject refusal(String as, boolean force, String route) {
        Held h = current();
        if (h == null || h.owner.equals(as)) return null;
        if (force) {
            emit("forced", h.owner, h.rung, as == null || as.isEmpty() ? "force" : as, "warn", route);
            return null;
        }
        emit("refused", h.owner, h.rung, as == null || as.isEmpty() ? "none" : as, "warn", route);
        try {
            return new JSONObject().put("ok", false).put("code", "busy").put("lease", h.toJson());
        } catch (JSONException e) { throw new IllegalStateException(e); }
    }

    private void expireIfDue(long now) {
        Held h = held;
        if (h != null && now >= h.expiresAt) {
            held = null;
            emit("expired", h.owner, h.rung, "clock", "info");
        }
    }

    private void emit(String action, String owner, String rung, String by, String level) {
        emit(action, owner, rung, by, level, null);
    }

    private void emit(String action, String owner, String rung, String by, String level, String route) {
        try {
            JSONObject d = new JSONObject().put("action", action).put("owner", owner)
                    .put("rung", rung == null ? JSONObject.NULL : rung).put("by", by);
            if (route != null) d.put("route", route);
            sink.emit(EVENT, level, d);
        } catch (JSONException e) { throw new IllegalStateException(e); }
        catch (RuntimeException ignored) { }
    }
}
