package dev.daysidestation.dayside.cap.nativehome;

import org.json.JSONObject;

/**
 * The tablet's one session at a time: what home started (a game or a video, for someone,
 * for so long), and how much of it is used. Pure; the capability persists {@link #toJson()}.
 *
 * Revisions are newer-wins. Every start and end carries home's `rev`. A start is taken only
 * when its rev is newer than the last end's and than the running session's (the same rev as
 * the running session is a retry and answers that session); an end ends the running session
 * when its rev is at least that session's. So a start that arrives after the end that
 * cancelled it is ignored, whatever order the network delivered them in.
 *
 * Time is consumed time, counted on the elapsed clock while the app runs, and written to
 * disk at least once a minute: a reboot neither extends a session nor loses it (at most the
 * last minute's count is redone). The session ends here when its time is used up.
 */
final class SessionBook {
    static final long MAX_DURATION_MS = 12L * 60 * 60 * 1000;
    static final long MIN_LEFT_MS = 60_000L;
    /** A child's own space on the tablet (kid space): the child's shelves, timed. Its ref is the child. */
    static final String SPACE = "space";
    static final int MAX_TEXT = 200;

    static final class Refused extends Exception {
        final String code;
        Refused(String code, String message) { super(message); this.code = code; }
    }

    static final class Session {
        final long rev;
        final String forWhom, kind, ref, title, reason, startedAt;
        final long durationMs;
        long consumedMs;

        Session(long rev, String forWhom, String kind, String ref, String title, long durationMs, String reason,
                String startedAt, long consumedMs) {
            this.rev = rev;
            this.forWhom = forWhom;
            this.kind = kind;
            this.ref = ref;
            this.title = title;
            this.durationMs = durationMs;
            this.reason = reason;
            this.startedAt = startedAt;
            this.consumedMs = consumedMs;
        }

        long remainingMs() { return Math.max(0, durationMs - consumedMs); }

        JSONObject toJson() throws Exception {
            return new JSONObject().put("rev", rev).put("for", forWhom)
                    .put("experience", new JSONObject().put("kind", kind).put("ref", ref).put("title", title))
                    .put("durationMs", durationMs).put("remainingMs", remainingMs())
                    .put("startedAt", startedAt).put("reason", reason);
        }
    }

    private long lastEndRev = Long.MIN_VALUE;
    private Session active;
    /** The elapsed-clock reading consumed time was last added at, or -1 while nothing runs. */
    private long countedAt = -1;

    Session active() { return active; }

    long lastEndRev() { return lastEndRev; }

    /**
     * Take a start from home. Returns the new session, or the running one for a retry of its
     * start; throws for a body that is not a session or a rev that is not newer.
     */
    synchronized Session start(JSONObject body, long elapsedNow, String wallNow) throws Refused {
        if (body == null) throw new Refused("bad_request", "body needs rev, for, experience and durationMs");
        if (!(body.opt("rev") instanceof Number)) throw new Refused("bad_request", "'rev' must be a number");
        long rev = ((Number) body.opt("rev")).longValue();
        String forWhom = text(body.opt("for"), "for", true);
        JSONObject x = body.optJSONObject("experience");
        if (x == null) throw new Refused("bad_request", "'experience' must be {kind, ref, title?}");
        String kind = text(x.opt("kind"), "experience.kind", true);
        if (!"game".equals(kind) && !"video".equals(kind) && !SPACE.equals(kind)) throw new Refused("bad_request", "experience.kind must be game, video or space");
        String ref = text(x.opt("ref"), "experience.ref", true);
        if ("game".equals(kind) && !ref.matches("[A-Za-z0-9_-]{1,96}")) throw new Refused("bad_request", "a game's ref is its library id");
        if (SPACE.equals(kind) && !ref.equals(forWhom)) throw new Refused("bad_request", "a space's ref is the child it is for");
        if ("video".equals(kind) && !ref.matches("[a-z][a-z0-9_-]{0,31}:[^\\s]{1,160}")) throw new Refused("bad_request", "a video's ref is <source>:<id>");
        String title = text(x.opt("title"), "experience.title", false);
        if (title.isEmpty()) title = ref;
        if (!(body.opt("durationMs") instanceof Number)) throw new Refused("bad_request", "'durationMs' must be a number");
        long durationMs = ((Number) body.opt("durationMs")).longValue();
        if (durationMs <= 0 || durationMs > MAX_DURATION_MS) throw new Refused("bad_request", "'durationMs' must be more than 0 and at most 12 hours");
        String reason = text(body.opt("reason"), "reason", false);

        if (active != null && rev == active.rev) return active;
        if (rev <= lastEndRev) throw new Refused("stale_revision", "rev " + rev + " is not newer than the last end (" + lastEndRev + ")");
        if (active != null && rev < active.rev) throw new Refused("stale_revision", "rev " + rev + " is older than the running session's (" + active.rev + ")");
        active = new Session(rev, forWhom, kind, ref, title, durationMs, reason, wallNow, 0);
        countedAt = elapsedNow;
        return active;
    }

    /** End the running session for this rev. Returns the session it ended, or null when none did. */
    synchronized Session end(long rev) {
        if (rev > lastEndRev) lastEndRev = rev;
        Session s = active;
        if (s == null || rev < s.rev) return null;
        active = null;
        countedAt = -1;
        return s;
    }

    /**
     * More or less time for the running session: at most 12 hours in all, and never less than
     * what is used plus a minute. Returns it, or null when none runs.
     */
    synchronized Session adjust(long deltaMs) {
        Session s = active;
        if (s == null || deltaMs == 0) return null;
        long total = Math.max(s.consumedMs + MIN_LEFT_MS, Math.min(MAX_DURATION_MS, s.durationMs + deltaMs));
        active = new Session(s.rev, s.forWhom, s.kind, s.ref, s.title, total, s.reason, s.startedAt, s.consumedMs);
        return active;
    }

    /** The running session's time ran out: it ends as if home had ended it at its own rev. */
    synchronized Session expire() {
        Session s = active;
        if (s == null) return null;
        return end(s.rev);
    }

    /** Add the elapsed time since the last count. True when the running session's time is used up. */
    /** The running session's time left at this moment (between ticks too), or 0 when none runs. */
    synchronized long remainingAt(long elapsedNow) {
        Session s = active;
        if (s == null) return 0;
        long since = countedAt >= 0 && elapsedNow > countedAt ? elapsedNow - countedAt : 0;
        return Math.max(0, s.durationMs - s.consumedMs - since);
    }

    synchronized boolean tick(long elapsedNow) {
        Session s = active;
        if (s == null) return false;
        if (countedAt >= 0 && elapsedNow > countedAt) s.consumedMs += elapsedNow - countedAt;
        countedAt = elapsedNow;
        return s.consumedMs >= s.durationMs;
    }

    synchronized JSONObject toJson() throws Exception {
        JSONObject o = new JSONObject();
        if (lastEndRev != Long.MIN_VALUE) o.put("lastEndRev", lastEndRev);
        Session s = active;
        if (s != null) {
            o.put("active", s.toJson().put("consumedMs", s.consumedMs));
        }
        return o;
    }

    /** What the file held; a running session goes on counting from elapsedNow. Anything unreadable is dropped. */
    static SessionBook fromJson(String text, long elapsedNow) {
        SessionBook b = new SessionBook();
        try {
            if (text == null || text.isEmpty()) return b;
            JSONObject o = new JSONObject(text);
            if (o.has("lastEndRev")) b.lastEndRev = o.getLong("lastEndRev");
            JSONObject a = o.optJSONObject("active");
            if (a != null) {
                JSONObject x = a.getJSONObject("experience");
                b.active = new Session(a.getLong("rev"), a.getString("for"), x.getString("kind"), x.getString("ref"),
                        x.optString("title", x.getString("ref")), a.getLong("durationMs"), a.optString("reason", ""),
                        a.optString("startedAt", ""), Math.max(0, a.optLong("consumedMs", 0)));
                b.countedAt = elapsedNow;
            }
        } catch (Exception unreadable) {
            return new SessionBook();
        }
        return b;
    }

    private static String text(Object v, String name, boolean required) throws Refused {
        if (v == null || v == JSONObject.NULL) {
            if (required) throw new Refused("bad_request", "'" + name + "' is required");
            return "";
        }
        if (!(v instanceof String)) throw new Refused("bad_request", "'" + name + "' must be text");
        String s = ((String) v).trim();
        if (required && s.isEmpty()) throw new Refused("bad_request", "'" + name + "' is required");
        if (s.length() > MAX_TEXT) throw new Refused("bad_request", "'" + name + "' is longer than " + MAX_TEXT + " characters");
        return s;
    }
}
