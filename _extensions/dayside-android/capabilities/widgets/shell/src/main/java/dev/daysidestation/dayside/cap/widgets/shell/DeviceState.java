package dev.daysidestation.dayside.cap.widgets.shell;

import org.json.JSONObject;

/**
 * One state per player on the Devices tab, from its session answer and whether home can wake
 * it (the screen list's {@code wakeable}: the device has power control in devices.yml). Pure.
 *
 * <ul>
 * <li>PLAYING / PAUSED: something is loaded.</li>
 * <li>READY: it answers and nothing is loaded.</li>
 * <li>ASLEEP: it does not answer, and home can wake it (a TV's power script, a kiosk's own app).
 *     It reads "Ready": a send wakes it, so to the person holding the phone it is ready.</li>
 * <li>OFF: it does not answer and home cannot wake it (a Bluetooth speaker, the game tablet):
 *     someone has to turn it on where it is.</li>
 * <li>UNKNOWN: no answer yet, or one that says nothing (an error, the network).</li>
 * </ul>
 *
 * <p>UNKNOWN is about the check, never the player: the phone, the network or home failed. So it
 * never replaces a state already shown ({@link #after}); a backend restart does not repaint every
 * tile as not answering.</p>
 */
enum DeviceState {
    PLAYING, PAUSED, READY, ASLEEP, OFF, UNKNOWN;

    /**
     * {@code status}: the payload's screen-session answer (200 a session, 204 nothing loaded,
     * 503 not answering, 404 never seen; 0 for no answer). {@code wakeable}: null when not known.
     */
    static DeviceState of(int status, JSONObject snapshot, Boolean wakeable) {
        JSONObject item = snapshot == null ? null : snapshot.optJSONObject("currentItem");
        if (status == 200 && item != null) return "playing".equals(snapshot.optString("state")) ? PLAYING : PAUSED;
        if (status == 200 || status == 204) return READY;
        if (status == 503 || status == 404) return wakeable == null ? UNKNOWN : wakeable ? ASLEEP : OFF;
        return UNKNOWN;
    }

    /** What a tile shows after a fresh check: a failed check keeps what was already shown. */
    static DeviceState after(DeviceState shown, DeviceState fresh) {
        return fresh == UNKNOWN && shown != null && shown != UNKNOWN ? shown : fresh;
    }

    /**
     * The tile's line when nothing is loaded: "" for nothing to say (phone 375: an idle device is blank, READY and
     * ASLEEP alike, since a send wakes it), and "" for PLAYING and PAUSED, which say what plays.
     */
    String word() {
        switch (this) {
            case OFF: return "Off";
            case UNKNOWN: return "Status unavailable";
            default: return "";
        }
    }

    /** Off players go last on the list, and are dimmed. */
    int rank() { return this == OFF ? 2 : this == UNKNOWN ? 1 : 0; }

    boolean dimmed() { return this == OFF; }
}
