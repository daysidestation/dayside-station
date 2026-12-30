package dev.daysidestation.dayside.cap.widgets.shell;

import org.json.JSONObject;
import dev.daysidestation.dayside.shellkit.DeviceTileModel;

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

    /** Keep only the legacy card across failed checks. Apply the latest authorization on every render. */
    static final class Card {
        final String name;
        final Boolean wakeable;
        DeviceState state = UNKNOWN;
        boolean usesActivity;
        private JSONObject lastReply;
        private DeviceTileModel legacy;

        Card(String name, Boolean wakeable) {
            this.name = name;
            this.wakeable = wakeable;
            legacy = DeviceTileModel.idle(name);
        }

        /**
         * {@code label} and {@code shown}: what home says the device is doing, in words and as the card draws it
         * (the payload's DeviceActivities.card). Nothing of the session answer mixes in: it may be of the item before.
         */
        DeviceTileModel render(JSONObject reply, String label, JSONObject shown, long receivedAt) {
            if (reply != null && reply != lastReply) {
                lastReply = reply;
                JSONObject snapshot = reply.optJSONObject("snapshot");
                DeviceState fresh = of(reply.optInt("status"),snapshot,wakeable);
                if (after(state,fresh) == fresh) {
                    state = fresh;
                    legacy = state == PLAYING || state == PAUSED
                            ? playback(snapshot,receivedAt) : DeviceTileModel.status(name,state.word());
                }
            }
            usesActivity = !label.isEmpty();
            if (!usesActivity) return legacy;
            if (shown == null) return DeviceTileModel.status(name,label);
            String doing = shown.optString("state");
            DeviceTileModel.NowPlaying now = new DeviceTileModel.NowPlaying(shown.optString("picture"),shown.optString("title",label),
                    ms(shown,"position"),ms(shown,"duration"),"playing".equals(doing),receivedAt,(float) shown.optDouble("rate",1));
            return DeviceTileModel.playing(name,doing.isEmpty()
                    ? now.still((float) shown.optDouble("fraction",-1),shown.optString("place")) : now);
        }

        private static long ms(JSONObject from, String seconds) {
            return from.has(seconds) ? Math.round(from.optDouble(seconds) * 1000) : -1;
        }

        private DeviceTileModel playback(JSONObject snapshot, long receivedAt) {
            JSONObject item = snapshot.optJSONObject("currentItem");
            Object pos = snapshot.opt("position"), dur = item.opt("duration");
            boolean placed = pos instanceof Number && !Boolean.FALSE.equals(snapshot.opt("positionKnown"));
            long positionMs = placed ? Math.round(((Number) pos).doubleValue() * 1000) : -1;
            long durationMs = dur instanceof Number && ((Number) dur).doubleValue() > 0 ? Math.round(((Number) dur).doubleValue() * 1000) : -1;
            JSONObject config = snapshot.optJSONObject("config");
            JSONObject reading = snapshot.optJSONObject("reading");
            float rate = config == null ? 1f : (float) config.optDouble("playbackRate", 1);
            return DeviceTileModel.playing(name,new DeviceTileModel.NowPlaying(item.optString("thumbnail",""),
                    item.optString("title",""),positionMs,durationMs,state == PLAYING,receivedAt,rate)
                    .onPage(reading == null ? 0 : reading.optInt("page",0)));
        }
    }

    /** Off players go last on the list, and are dimmed. */
    int rank() { return this == OFF ? 2 : this == UNKNOWN ? 1 : 0; }

    boolean dimmed() { return this == OFF; }
}
