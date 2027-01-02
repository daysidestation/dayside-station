package dev.daysidestation.dayside.cap.debugtools;

import android.app.Activity;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.KeyCharacterMap;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;

import dev.daysidestation.dayside.core.MainThread;
import dev.daysidestation.dayside.core.NoteBus;
import dev.daysidestation.dayside.core.OperatorInput;
import dev.daysidestation.dayside.core.Requests;
import dev.daysidestation.dayside.shellkit.UiTelemetry;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * An operator's finger, keyboard and piano: what a test does in place of a person at the device.
 *
 * Touches and keys go to this app's own screen in front and nowhere else. Another app, Android's
 * settings and its dialogs are out of reach, so the lock of a kiosk holds for these as for a child.
 * Notes enter where the piano's own do, so the page, the sound and the screen wake as they would.
 */
final class Hands {
    static final int MAX_GESTURE_MS = 10_000;
    static final int MAX_NOTES = 64;
    static final int MAX_NOTES_MS = 30_000;
    static final int MAX_TEXT = 500;
    private static final int STEP_MS = 16;

    /** The screen in front. Positions are parts of its width and height, 0 to 1. */
    interface Front {
        /** False when none of this app's screens is in front, or the page was asked for and is not there. */
        boolean motion(int action, double x, double y, boolean page, long downAt, long at) throws Exception;
        boolean key(KeyEvent event) throws Exception;
    }

    interface Waiting { void until(long elapsedMs) throws InterruptedException; }

    static final class Refused extends Exception {
        Refused(String code) { super(code); }
    }

    private final Front front;
    private final Waiting waiting;

    Hands() { this(new AppFront(), at -> { long ms = at - SystemClock.uptimeMillis(); if (ms > 0) Thread.sleep(ms); }); }
    Hands(Front front, Waiting waiting) { this.front = front; this.waiting = waiting; }

    // ── finger ────────────────────────────────────────────────────────────────

    /** `{from:{x,y}, to?:{x,y}, ms?, page?}`: a tap, a press held for `ms`, or a swipe that takes `ms`. */
    synchronized void touch(JSONObject body) throws Exception {
        double[] from = point(body, "from");
        double[] to = body.has("to") ? point(body, "to") : from;
        int ms = whole(body, "ms", to == from ? 60 : 300, 1, MAX_GESTURE_MS);
        boolean page = body.optBoolean("page", false);
        long down = SystemClock.uptimeMillis();
        if (!front.motion(MotionEvent.ACTION_DOWN, from[0], from[1], page, down, down)) throw new Refused(page ? "no_page_in_front" : "not_in_front");
        boolean ended = false;
        try {
            if (to != from) {
                for (long at = STEP_MS; at < ms; at += STEP_MS) {
                    waiting.until(down + at);
                    double part = (double) at / ms;
                    if (!front.motion(MotionEvent.ACTION_MOVE, from[0] + (to[0] - from[0]) * part, from[1] + (to[1] - from[1]) * part, page, down, down + at)) {
                        throw new Refused("left_the_front");
                    }
                }
            }
            waiting.until(down + ms);
            ended = front.motion(MotionEvent.ACTION_UP, to[0], to[1], page, down, down + ms);
            if (!ended) throw new Refused("left_the_front");
        } finally {
            // A finger is never left on the glass.
            if (!ended) front.motion(MotionEvent.ACTION_CANCEL, to[0], to[1], page, down, SystemClock.uptimeMillis());
        }
    }

    // ── keyboard ──────────────────────────────────────────────────────────────

    static final Map<String, Integer> KEYS;
    static {
        Map<String, Integer> k = new HashMap<>();
        k.put("enter", KeyEvent.KEYCODE_ENTER);
        k.put("escape", KeyEvent.KEYCODE_ESCAPE);
        k.put("back", KeyEvent.KEYCODE_BACK);
        k.put("tab", KeyEvent.KEYCODE_TAB);
        k.put("space", KeyEvent.KEYCODE_SPACE);
        k.put("backspace", KeyEvent.KEYCODE_DEL);
        k.put("up", KeyEvent.KEYCODE_DPAD_UP);
        k.put("down", KeyEvent.KEYCODE_DPAD_DOWN);
        k.put("left", KeyEvent.KEYCODE_DPAD_LEFT);
        k.put("right", KeyEvent.KEYCODE_DPAD_RIGHT);
        k.put("ok", KeyEvent.KEYCODE_DPAD_CENTER);
        k.put("menu", KeyEvent.KEYCODE_MENU);
        k.put("play-pause", KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE);
        KEYS = Collections.unmodifiableMap(k);
    }

    /** `{key}` is one of {@link #KEYS}; `{text}` is typed as it stands. */
    synchronized void keys(JSONObject body) throws Exception {
        String key = body.optString("key", ""), text = body.optString("text", "");
        if (key.isEmpty() == text.isEmpty()) throw new IllegalArgumentException("body needs 'key' or 'text'");
        List<KeyEvent> events = new ArrayList<>();
        if (!key.isEmpty()) {
            Integer code = KEYS.get(key);
            if (code == null) throw new IllegalArgumentException("'key' must be one of " + new java.util.TreeSet<>(KEYS.keySet()));
            events.add(new KeyEvent(KeyEvent.ACTION_DOWN, code));
            events.add(new KeyEvent(KeyEvent.ACTION_UP, code));
        } else {
            if (text.length() > MAX_TEXT) throw new IllegalArgumentException("'text' is longer than " + MAX_TEXT);
            KeyEvent[] typed = KeyCharacterMap.load(KeyCharacterMap.VIRTUAL_KEYBOARD).getEvents(text.toCharArray());
            if (typed == null) throw new IllegalArgumentException("'text' has a character no key types");
            Collections.addAll(events, typed);
        }
        for (KeyEvent event : events) if (!front.key(event)) throw new Refused("not_in_front");
    }

    // ── piano ─────────────────────────────────────────────────────────────────

    private static final class Edge {
        final long at; final int note; final int velocity;
        Edge(long at, int note, int velocity) { this.at = at; this.note = note; this.velocity = velocity; }
    }

    /** `{notes:[{note, at?, ms?, velocity?}]}`: each from `at` ms on, held for `ms`. Every note is let go, whatever happens. */
    int play(JSONObject body, NoteBus bus) throws Exception {
        JSONArray notes = body.optJSONArray("notes");
        if (notes == null || notes.length() == 0 || notes.length() > MAX_NOTES) throw new IllegalArgumentException("'notes' must be a list of 1 to " + MAX_NOTES);
        List<Edge> edges = new ArrayList<>();
        for (int i = 0; i < notes.length(); i++) {
            JSONObject n = notes.optJSONObject(i);
            if (n == null || !n.has("note")) throw new IllegalArgumentException("each of 'notes' needs a 'note'");
            int note = whole(n, "note", 0, 0, 127);
            int at = whole(n, "at", 0, 0, MAX_NOTES_MS);
            int ms = whole(n, "ms", 300, 1, MAX_NOTES_MS - at);
            edges.add(new Edge(at, note, whole(n, "velocity", 70, 1, 127)));
            edges.add(new Edge(at + ms, note, 0));
        }
        // At one moment a key is let go before it is pressed again.
        edges.sort((a, b) -> a.at != b.at ? Long.compare(a.at, b.at) : Integer.compare(a.velocity, b.velocity));
        synchronized (this) {
            long start = SystemClock.uptimeMillis();
            java.util.Set<Integer> held = new java.util.HashSet<>();
            try {
                for (Edge e : edges) {
                    waiting.until(start + e.at);
                    if (e.velocity > 0) { held.add(e.note); OperatorInput.by(() -> { bus.noteOn(e.note, e.velocity, System.currentTimeMillis()); return null; }); }
                    else { held.remove(e.note); bus.noteOff(e.note, System.currentTimeMillis()); }
                }
            } finally {
                for (int note : held) bus.noteOff(note, System.currentTimeMillis());
            }
        }
        return notes.length();
    }

    // ── reading a request ─────────────────────────────────────────────────────

    private static double[] point(JSONObject body, String key) {
        JSONObject p = body.optJSONObject(key);
        double x = p == null ? Double.NaN : p.optDouble("x"), y = p == null ? Double.NaN : p.optDouble("y");
        if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) throw new IllegalArgumentException("'" + key + "' needs 'x' and 'y' from 0 to 1");
        return new double[] { x, y };
    }

    private static int whole(JSONObject body, String key, int otherwise, int least, int most) {
        if (!body.has(key)) return otherwise;
        Object raw = body.opt(key);
        long value = raw instanceof Integer || raw instanceof Long ? ((Number) raw).longValue() : Long.MIN_VALUE;
        if (value < least || value > most) throw new IllegalArgumentException("'" + key + "' must be a whole number from " + least + " to " + most);
        return (int) value;
    }

    // ── the real screen ───────────────────────────────────────────────────────

    private static final class AppFront implements Front {
        @Override public boolean motion(int action, double x, double y, boolean page, long downAt, long at) throws Exception {
            return MainThread.call(() -> {
                Activity a = UiTelemetry.frontWindow();
                if (a == null) return false;
                View window = a.getWindow().getDecorView(), area = page ? pageIn(window) : window;
                if (area == null || area.getWidth() == 0 || area.getHeight() == 0) return false;
                int[] corner = { 0, 0 };
                if (area != window) area.getLocationInWindow(corner);
                // The last pixel, not the one after it.
                float px = corner[0] + (float) Math.min(x * area.getWidth(), area.getWidth() - 1);
                float py = corner[1] + (float) Math.min(y * area.getHeight(), area.getHeight() - 1);
                MotionEvent event = MotionEvent.obtain(downAt, at, action, px, py, 0);
                event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
                try { OperatorInput.by(() -> a.dispatchTouchEvent(event)); } finally { event.recycle(); }
                return true;
            }, 5_000);
        }

        @Override public boolean key(KeyEvent event) throws Exception {
            return MainThread.call(() -> {
                Activity a = UiTelemetry.frontWindow();
                if (a == null) return false;
                OperatorInput.by(() -> a.dispatchKeyEvent(event));
                return true;
            }, 5_000);
        }

        /** The web page on show. One laid over another is drawn later, so it is looked for from the top. */
        private static View pageIn(View view) {
            if (!view.isShown()) return null;
            if (view instanceof WebView) return view;
            if (!(view instanceof ViewGroup)) return null;
            ViewGroup group = (ViewGroup) view;
            for (int i = group.getChildCount() - 1; i >= 0; i--) {
                View found = pageIn(group.getChildAt(i));
                if (found != null) return found;
            }
            return null;
        }
    }
}
