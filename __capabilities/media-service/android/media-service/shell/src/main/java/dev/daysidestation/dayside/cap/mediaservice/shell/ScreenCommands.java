package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.TextIds;

import dev.daysidestation.dayside.shellkit.ScreenSnapshot;

import androidx.media3.common.Player;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * What a Media3 player call means for a screen: one screen-command request per call,
 * in the payload's vocabulary (ScreenRemote). Pure, so a JVM test reads the mapping
 * without a Looper; ScreenPlayer only sends what is built here.
 *
 * Every request names the queue entry by its queueItemId, never by an index the
 * screen may have moved since: the snapshot the call was made against is passed in.
 */
final class ScreenCommands {
    static final int VOLUME_STEP = 5;
    static final double SEEK_STEP_S = CarControls.SEEK_STEP_MS / 1000.0;

    private ScreenCommands() {}

    static JSONObject playWhenReady(String device, boolean play) {
        return transport(device, play ? "play" : "pause");
    }

    /**
     * Play anyway: a play that asks home to lift the workout's lock. Home passes it to the screen, which asks for a
     * fingerprint at its own reader from a person the household authorised; nothing here lifts anything.
     */
    static JSONObject playAnyway(String device) {
        return with(transport(device, "play"), "override", "governance");
    }

    /** A start that asks home to say what the screen is showing, once, instead of replacing it unasked ("Replace it?"). */
    static JSONObject askingIfBusy(JSONObject load) {
        return with(load, "askIfBusy", true);
    }

    /** The same start after the person said yes to "Replace it?". */
    static JSONObject replaceConfirmed(JSONObject load) {
        return with(askingIfBusy(load), "replaceOk", true);
    }

    /** A Move's pause of its source (or play, for Back): the Move's one id rides it (MoveState). */
    static JSONObject playWhenReady(String device, boolean play, String moveId) {
        return withMove(playWhenReady(device, play), moveId);
    }

    /** A request with a Move's id on it ({@code moveId}; none for "" or null): the payload puts it on the route. */
    static JSONObject withMove(JSONObject request, String moveId) {
        if (moveId == null || moveId.isEmpty()) return request;
        return with(request, "moveId", moveId);
    }

    /**
     * A Move's load on its target (shared/contracts/media/move.mjs): its id, where it comes from (a screen's id and
     * name; both left out for this phone, which the payload names itself), and the item's title and picture, so the
     * target's card has them before the item loads. Empty values are left out.
     */
    static JSONObject moveLoad(JSONObject load, String moveId, String fromId, String fromName, String title, String thumbnail) {
        if (moveId == null || moveId.isEmpty()) return load;
        JSONObject o = withMove(load, moveId);
        o = withSome(o, "moveFrom", fromId);
        o = withSome(o, "moveFromName", fromName);
        o = withSome(o, "title", title);
        return withSome(o, "thumbnail", thumbnail);
    }

    /** A Move's pause of its source screen: its id and where it goes (move.mjs's moveTo, moveToName). */
    static JSONObject movePause(String source, String moveId, String toId, String toName) {
        JSONObject o = playWhenReady(source, false, moveId);
        if (moveId == null || moveId.isEmpty()) return o;
        return withSome(withSome(o, "moveTo", toId), "moveToName", toName);
    }

    private static JSONObject withSome(JSONObject o, String key, String value) {
        return value == null || value.trim().isEmpty() ? o : with(o, key, value.trim());
    }

    static JSONObject stop(String device) {
        return transport(device, "stop");
    }

    /**
     * Play on: the screen loads {@code contentId} as one item ({@code how} "play") or a list ("queue").
     * One text item goes as its canonical id (a talk as {@code talk:<series>/<conf>/<n>}, so the screen
     * gets the video: spec 7.7); any other id, a text container too, goes as it is.
     */
    static JSONObject load(String device, String how, String contentId, boolean shuffle) {
        return load(device, how, contentId, shuffle, null);
    }

    /** A list ("queue") started at {@code startItem}, the item playing at a hand-off; ignored for one item. */
    static JSONObject load(String device, String how, String contentId, boolean shuffle, String startItem) {
        boolean list = "queue".equals(how);
        JSONObject o = with(base(device, "load"), list ? "queue" : "play", TextIds.leafCanonical(contentId));
        if (list && startItem != null && !startItem.isEmpty()) o = with(o, "startItem", TextIds.leafCanonical(startItem));
        return shuffle ? with(o, "shuffle", true) : o;
    }

    /**
     * A speed as a screen is sent it: the settings layer's range (0.5 to 3, {@link LongForm#MIN_SPEED}),
     * on 0.05 steps. One rule for a speed change and a hand-off alike.
     */
    static double screenSpeed(float speed) {
        return Math.round(Math.max(LongForm.MIN_SPEED, Math.min(LongForm.MAX_SPEED, speed)) * 20) / 20.0;
    }

    /**
     * A plain load that starts at {@code positionMs} (0 = Play from the start): only {@code startSeconds}, none of a
     * hand-off's replace, speed or pause. Without it a screen resumes where home says the item was left.
     */
    static JSONObject startingAt(JSONObject load, long positionMs) {
        return positionMs < 0 ? load : with(load, "startSeconds", Math.round(positionMs / 100.0) / 10.0);
    }

    /**
     * A hand-off's load with what the phone was doing: {@code startSeconds}, where it was in the
     * item (tenths; none at the start or when unknown, so the item starts as it would),
     * {@code playbackRate}, its live speed ({@link #screenSpeed}), so a speed set on the phone
     * carries over (1.0 too: the phone's own choice, over any default the screen has),
     * {@code paused} when the phone was paused: the screen holds the item paused there, and
     * {@code replace}: a Move takes the target's queue over (just this item, or the source's queue
     * from it on), never merged in front of what the target had (phone 378: the devotional went in
     * front of the tablet's nine fireplace items).
     */
    static JSONObject handedOff(JSONObject load, long positionMs, float speed, boolean paused) {
        JSONObject o = with(load, "replace", true);
        if (paused) o = with(o, "paused", true);
        if (positionMs > 0) o = with(o, "startSeconds", Math.round(positionMs / 100.0) / 10.0);
        if (Float.isFinite(speed) && speed > 0) {
            o = with(o, "playbackRate", screenSpeed(speed));
        }
        return o;
    }

    /**
     * SimpleBasePlayer turns every seek-like call into (target index, position, the
     * command that asked). The command says what was meant; the index is only used to
     * pick the queue entry for a jump, from the ids as they were shown.
     *
     * @param ids     the queue ids in the order the controller showed them
     * @param current the index of the item shown as playing
     * @return null when the call asks for nothing (a jump to an entry that is gone)
     */
    static JSONObject seek(String device, List<String> ids, int current, int index, long positionMs, int command) {
        switch (command) {
            case Player.COMMAND_SEEK_TO_NEXT:
            case Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM:
                return transport(device, "skipNext");
            case Player.COMMAND_SEEK_TO_PREVIOUS:
                // Media3 has already chosen, as every player does: more than 3 s in (or
                // nothing before), "previous" restarts the item, which arrives as the
                // current index. The same on the phone, the car and here.
                if (index == current) return transport(device, "seekAbs", 0);
                return transport(device, "skipPrev");
            case Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM:
                return transport(device, "skipPrev");
            case Player.COMMAND_SEEK_BACK:
                return transport(device, "seekRel", -SEEK_STEP_S);
            case Player.COMMAND_SEEK_FORWARD:
                return transport(device, "seekRel", SEEK_STEP_S);
            case Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM:
                return transport(device, "seekAbs", seconds(positionMs));
            default:
                if (index == current) return transport(device, "seekAbs", seconds(positionMs));
                if (index < 0 || index >= ids.size()) return null;
                return with(queue(device, "jump"), "queueItemId", ids.get(index));
        }
    }

    /** Removing every entry is a clear; otherwise one remove per entry, by id. */
    static List<JSONObject> remove(String device, List<String> ids, int fromIndex, int toIndex) {
        List<JSONObject> out = new ArrayList<>();
        int from = Math.max(0, fromIndex), to = Math.min(ids.size(), toIndex);
        if (from >= to) return out;
        if (from == 0 && to == ids.size()) {
            out.add(queue(device, "clear"));
            return out;
        }
        for (int i = from; i < to; i++) out.add(with(queue(device, "remove"), "queueItemId", ids.get(i)));
        return out;
    }

    /** The whole new order, by id, the way Media3 describes a move. */
    static JSONObject move(String device, List<String> ids, int fromIndex, int toIndex, int newIndex) {
        List<String> order = new ArrayList<>(ids);
        int from = Math.max(0, fromIndex), to = Math.min(order.size(), toIndex);
        if (from >= to) return null;
        List<String> moved = new ArrayList<>(order.subList(from, to));
        order.subList(from, to).clear();
        order.addAll(Math.max(0, Math.min(order.size(), newIndex)), moved);
        return with(queue(device, "reorder"), "items", new JSONArray(order));
    }

    /** The queue ids of a snapshot, in its order (what a controller shows for it). */
    static List<String> ids(ScreenSnapshot snap) {
        List<String> out = new ArrayList<>();
        for (ScreenSnapshot.Entry e : snap.entries) out.add(e.queueItemId);
        return out;
    }

    static JSONObject shuffle(String device, boolean enabled) {
        return with(base(device, "shuffle"), "enabled", enabled);
    }

    static JSONObject repeat(String device, int mode) {
        String word = mode == Player.REPEAT_MODE_ONE ? "one" : mode == Player.REPEAT_MODE_ALL ? "all" : "off";
        return with(base(device, "repeat"), "mode", word);
    }

    /** Playback speed on the screen: {@code transport} action {@code rate}, {@link #screenSpeed}. */
    static JSONObject rate(String device, float value) {
        return transport(device, "rate", screenSpeed(value));
    }

    /** How the picture meets the screen: {@code fit}, {@code zoom} or {@code fill} (home's `fit` setting). */
    static JSONObject fit(String device, String mode) {
        return with(base(device, "fit"), "mode", mode);
    }

    /** The screen player's own fullscreen, on or off (home's fullscreen setting). */
    static JSONObject fullscreen(String device, boolean on) {
        return with(base(device, "fullscreen"), "on", on);
    }

    /**
     * What a Move carries beside the place: the volume the item was heard at on its source screen (0 to 100; none
     * when the screen did not report one) and how its picture fit that screen (none when this phone never changed it),
     * so it sounds and looks the same where it lands.
     */
    static JSONObject carried(JSONObject load, int volume, String fit) {
        JSONObject o = load;
        if (volume >= 0) o = with(o, "masterVolume", Math.min(100, volume));
        if (fit != null && !fit.isEmpty()) o = with(o, "fit", fit);
        return o;
    }

    static JSONObject volume(String device, int level) {
        return with(base(device, "volume"), "level", Math.max(0, Math.min(100, level)));
    }

    /** One step (up or down the screen's grid) on one channel of the screen's sound mix (audio-mix §6b). */
    static JSONObject mixStep(String device, String channel, boolean up) {
        return with(with(base(device, "mix"), "channel", channel), "step", up ? 1 : -1);
    }

    /** Mute or unmute one channel of the screen's sound mix. */
    static JSONObject mixMute(String device, String channel) {
        return with(with(base(device, "mix"), "channel", channel), "toggleMute", true);
    }

    /** Media3's repeat mode for the screen's word. */
    static int repeatMode(String word) {
        if ("one".equals(word)) return Player.REPEAT_MODE_ONE;
        if ("all".equals(word)) return Player.REPEAT_MODE_ALL;
        return Player.REPEAT_MODE_OFF;
    }

    /** The player state Media3 shows for the screen's state word. */
    static int playbackState(ScreenSnapshot snap) {
        if (!snap.online() || snap.entries.isEmpty()) return Player.STATE_IDLE;
        switch (snap.state) {
            case "playing": case "paused": case "ready": return Player.STATE_READY;
            case "loading": case "buffering": case "stalled": return Player.STATE_BUFFERING;
            case "ended": return Player.STATE_ENDED;
            default: return Player.STATE_IDLE;
        }
    }

    /** Whether the screen means to be playing: what the play/pause button reflects. */
    static boolean playWhenReady(ScreenSnapshot snap) {
        if (!snap.online()) return false;
        switch (snap.state) {
            case "playing": case "loading": case "buffering": case "stalled": return true;
            default: return false;
        }
    }

    /** Which control a command was for ("play", "seek", "item", "volume", "queue"), so its reply can acknowledge that control's intent; "" for others. */
    static String controlOf(JSONObject request) {
        if (request == null) return "";
        String command = request.optString("command", "");
        switch (command) {
            case "volume": return "volume";
            case "mix": return "mix";
            case "fit": return "fit";
            case "fullscreen": return "fullscreen";
            case "queue": return "jump".equals(request.optString("queueOp", "")) ? "item" : "queue";
            case "transport": {
                String action = request.optString("action", "");
                if ("play".equals(action) || "pause".equals(action)) return "play";
                if ("seekAbs".equals(action) || "seekRel".equals(action)) return "seek";
                if ("skipNext".equals(action) || "skipPrev".equals(action)) return "item";
                if ("rate".equals(action)) return "speed";
                return "";
            }
            default: return "";
        }
    }

    /** Whether a command's reply says the screen took it (the backend answers 200 when the screen has acked it). */
    static boolean acked(JSONObject reply) { return reply != null && reply.optBoolean("ok", false) && reply.optInt("status", 0) == 200; }

    /** On to the next song of a picture's own music, which has no queue entry to seek to. */
    static JSONObject nextSong(String device) { return transport(device, "skipNext"); }

    private static JSONObject transport(String device, String action) {
        return with(base(device, "transport"), "action", action);
    }

    private static JSONObject transport(String device, String action, double value) {
        try {
            return transport(device, action).put("value", value);
        } catch (JSONException finite) {
            throw new IllegalArgumentException(finite);
        }
    }

    private static JSONObject queue(String device, String op) {
        // queueOp, not op: op is the port's key, and a queue op there would replace it.
        return with(base(device, "queue"), "queueOp", op);
    }

    private static JSONObject base(String device, String command) {
        try {
            return new JSONObject().put("op", "screen-command").put("device", device).put("command", command);
        } catch (JSONException never) {
            throw new IllegalStateException(never);
        }
    }

    private static JSONObject with(JSONObject o, String key, Object value) {
        try {
            return o.put(key, value);
        } catch (JSONException finite) {
            throw new IllegalArgumentException(finite);
        }
    }

    private static double seconds(long ms) {
        return Math.max(0, ms) / 1000.0;
    }
}
