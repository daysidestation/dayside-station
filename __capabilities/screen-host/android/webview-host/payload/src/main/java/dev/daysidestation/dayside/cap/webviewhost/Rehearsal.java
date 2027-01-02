package dev.daysidestation.dayside.cap.webviewhost;

import org.json.JSONObject;

import java.net.URI;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.Set;

/**
 * The rules of a rehearsal: a page opened only to be looked at (POST /debug/rehearse). What it would save over HTTP is
 * stopped, and so is what it asks of this app, but for what it only reads. Made-up answers take the place of the
 * station's. It is over when somebody uses the device, or after three minutes without a command. Pure, any thread.
 */
final class Rehearsal {
    static final long MOST_MS = 180_000L;
    /** After a person's touch, key or note there is none for this long. */
    static final long THEIRS_MS = 300_000L;
    private static final int MOST_LISTED = 50;
    /** What a page may ask of this app while it is only looked at. What is not named here is refused. */
    private static final Set<String> READS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList("currentPage", "capabilities",
            "volume", "canPinMedia", "pianoSubscribe", "pianoUnsubscribe", "pianoRead", "pianoStatus", "pianoDoctor",
            "portalVolumeSubscribe", "portalVolumeRead", "portalVolumeUnsubscribe",
            "portalKeyboardSubscribe", "portalKeyboardRead", "portalKeyboardUnsubscribe")));

    /** ASKED: its page is not on the way yet. ENDING: the page that follows it is not on the way yet. */
    private enum State { NONE, ASKED, ON, ENDING }

    private State state = State.NONE;
    private String url = "";
    private long until, theirsAt = Long.MIN_VALUE;
    private JSONObject answers = new JSONObject();
    private final Set<String> stopped = new LinkedHashSet<>(), answered = new LinkedHashSet<>();

    /** Why none can begin now, as the device's word, or null. */
    synchronized String refusal(long now) {
        return theirsAt != Long.MIN_VALUE && now - theirsAt < THEIRS_MS ? "child_active" : null;
    }

    synchronized void begin(String url, JSONObject answers, long now) {
        for (java.util.Iterator<String> keys = answers.keys(); keys.hasNext(); ) {
            if (!keys.next().startsWith("/api/")) throw new IllegalArgumentException("each of 'answers' is for a path below /api/");
        }
        // One after another: what the page before still sends is stopped too.
        state = state == State.ON || state == State.ENDING ? State.ON : State.ASKED;
        this.url = url;
        this.answers = answers;
        stopped.clear();
        answered.clear();
        until = now + MOST_MS;
    }

    synchronized boolean active() { return state == State.ASKED || state == State.ON; }

    synchronized boolean isPage(String url) { return active() && this.url.equals(url); }

    synchronized void used(long now) { if (active()) until = now + MOST_MS; }

    synchronized boolean over(long now) { return active() && now >= until; }

    /** Somebody used the device. True when that ends a rehearsal. */
    synchronized boolean person(long now) {
        theirsAt = Math.max(theirsAt, now);
        return active();
    }

    /** Another page is to be loaded. What the rehearsed one sends on its way out is still stopped. */
    synchronized void ending() { state = state == State.ON ? State.ENDING : State.NONE; }

    /** Its page has gone with its window. */
    synchronized void gone() { state = State.NONE; }

    /** The request for a page itself: everything after it belongs to that page. */
    synchronized void pageAsked() {
        if (state == State.ASKED) state = State.ON;
        else if (state == State.ENDING) state = State.NONE;
    }

    /** The made-up answer to a request as JSON text, or null. */
    synchronized String answer(String requested) {
        if (state != State.ON) return null;
        URI at = uri(requested);
        if (at == null || at.getRawPath() == null) return null;
        String path = at.getRawPath(), whole = at.getRawQuery() == null ? path : path + "?" + at.getRawQuery();
        String key = answers.has(whole) ? whole : answers.has(path) ? path : null;
        if (key == null) return null;
        answered.add(key);
        return String.valueOf(answers.opt(key) instanceof String ? JSONObject.quote(answers.optString(key)) : answers.opt(key));
    }

    /** Whether a request is stopped. Asked after {@link #answer}. */
    synchronized boolean stops(String method, String requested) {
        if (state != State.ON && state != State.ENDING || method == null || method.matches("(?i)GET|HEAD|OPTIONS")) return false;
        URI at = uri(requested);
        note(method + " " + (at == null ? "other" : at.getRawPath()));
        return true;
    }

    /** Whether what the page asks of this app is refused. */
    synchronized boolean refuses(String method) {
        if (state != State.ON && state != State.ENDING || READS.contains(method)) return false;
        note("APP " + method);
        return true;
    }

    synchronized JSONObject told() throws Exception {
        return new JSONObject().put("rehearsing", active())
                .put("stopped", new org.json.JSONArray(stopped)).put("answered", new org.json.JSONArray(answered));
    }

    private void note(String what) { if (stopped.size() < MOST_LISTED) stopped.add(what); }

    private static URI uri(String url) {
        try { return URI.create(url); } catch (RuntimeException malformed) { return null; }
    }
}
