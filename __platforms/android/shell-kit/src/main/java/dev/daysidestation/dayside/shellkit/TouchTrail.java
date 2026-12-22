package dev.daysidestation.dayside.shellkit;

import org.json.JSONObject;

/**
 * One screen's touches, from finger down to finger up, as UiTelemetry records them. Pure: the
 * caller says what is under the finger. A touch that starts on a secret part of the screen
 * (a code pad, a password field) gives nothing back: no event, no label, no direction.
 */
final class TouchTrail {
    /** What one touch leaves in the log. */
    static final class Event {
        final String name;
        final JSONObject data;

        Event(String name, JSONObject data) {
            this.name = name;
            this.data = data;
        }
    }

    private final int slop;
    private float downX, downY;
    private String control;
    private boolean secret, down;

    TouchTrail(int slop) { this.slop = slop; }

    /** The finger went down on {@code control} (its telemetry label), in a secret part or not. */
    void down(float x, float y, String control, boolean secret) {
        this.downX = x;
        this.downY = y;
        this.secret = secret;
        this.control = secret ? null : control;
        this.down = true;
    }

    /** The finger came up: the tap or swipe to record, or null for none. */
    Event up(float x, float y) {
        boolean was = down, hidden = secret;
        String c = control;
        down = false;
        secret = false;
        control = null;
        if (!was || hidden) return null;
        float dx = x - downX, dy = y - downY;
        boolean tap = Math.abs(dx) < slop && Math.abs(dy) < slop;
        JSONObject d = new JSONObject();
        try {
            d.put("control", c == null ? "(none)" : c);
            if (!tap) d.put("direction", Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : (dy < 0 ? "up" : "down"));
        } catch (Exception ignored) { }
        return new Event(tap ? "ui.tap" : "ui.swipe", d);
    }
}
