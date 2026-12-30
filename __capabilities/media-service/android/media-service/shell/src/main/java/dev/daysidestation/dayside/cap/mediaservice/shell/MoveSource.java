package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.ScreenSnapshot;
import java.time.Instant;
import java.util.function.BooleanSupplier;
import org.json.JSONObject;

/** One remote occurrence captured at confirmation. All reads and commands run off the UI thread. */
final class MoveSource {
    static final String SESSION = "move.session", OCCURRENCE = "move.occurrence", DISPATCH = "move.dispatch";
    interface Link {
        long now();
        void waitForReport() throws Exception;
        JSONObject read() throws Exception;
        JSONObject command(JSONObject request) throws Exception;
    }

    private final String moveId, from, to, label, session, occurrence, dispatch, content;
    private final boolean alreadyPaused;
    private final Link link;
    private String pauseStamp = "";
    private long position = -1;
    private boolean paused, sent;

    MoveSource(String moveId, String from, String to, String label, String session, String occurrence, String dispatch,
               String content, boolean alreadyPaused, Link link) {
        this.moveId = moveId;
        this.from = from;
        this.to = to;
        this.label = label;
        this.session = session;
        this.occurrence = occurrence;
        this.dispatch = dispatch;
        this.content = content;
        this.alreadyPaused = alreadyPaused;
        this.link = link;
    }

    static String dispatchOf(JSONObject raw) {
        JSONObject lane = raw == null ? null : raw.optJSONObject("lane");
        return lane == null || lane.isNull("dispatchId") ? "" : lane.optString("dispatchId");
    }

    private ScreenSnapshot read() throws Exception {
        JSONObject reply = link.read();
        JSONObject raw = reply.optJSONObject("snapshot");
        if (raw == null || session.isEmpty() || !session.equals(raw.optString("sessionId"))
                || !dispatch.equals(dispatchOf(raw)) || occurrence.isEmpty() || !(raw.optDouble("position", -1) >= 0)) return null;
        ScreenSnapshot snapshot = ScreenSnapshot.parse(reply);
        ScreenSnapshot.Entry item = snapshot.currentEntry();
        return snapshot.online() && item != null && occurrence.equals(item.queueItemId)
                && content.equals(item.mediaId()) && !snapshot.locks("transport") ? snapshot : null;
    }

    /** Where it stands paused; -1 when it did not say, and the target then resumes at the saved place. */
    long positionMs() { return position; }

    /** The source reported the pause this Move waits for. */
    boolean paused() { return paused; }

    private boolean pausedAt(ScreenSnapshot said) {
        position = said.positionGiven ? said.positionMs : -1;
        return paused = true;
    }

    boolean pause(BooleanSupplier current) {
        try {
            if (!current.getAsBoolean()) return false;
            ScreenSnapshot before = read();
            if (before == null || before.locks("move") || !current.getAsBoolean()) return false;
            if (alreadyPaused) {
                if (!"paused".equals(before.state)) return false;
                return pausedAt(before);
            }
            if (!ScreenCommands.playWhenReady(before)) return false;
            // Both timestamps come from the same publisher. No phone wall clock comparison.
            Instant latest = Instant.parse(before.updatedAt);
            if (!link.command(ScreenCommands.movePause(from, moveId, to, label)).optBoolean("accepted")) return false;
            long until = link.now() + 8000;
            while (current.getAsBoolean() && link.now() < until) {
                ScreenSnapshot after = read();
                if (after == null || !current.getAsBoolean()) return false;
                Instant observed = Instant.parse(after.updatedAt);
                if (observed.isAfter(latest)) {
                    latest = observed;
                    if ("paused".equals(after.state)) {
                        pauseStamp = after.updatedAt;
                        return pausedAt(after);
                    }
                }
                link.waitForReport();
            }
        } catch (Exception unavailable) {
            // No positive observation of silence. Do not send the load.
        }
        return false;
    }

    JSONObject send(JSONObject request, float rate, BooleanSupplier current) throws Exception {
        if (!paused || sent || !current.getAsBoolean()) return null;
        sent = true;
        return link.command(ScreenCommands.handedOff(request, position, rate, alreadyPaused));
    }

    boolean stillPaused() throws Exception {
        ScreenSnapshot snapshot = read();
        return snapshot != null && "paused".equals(snapshot.state) && (!snapshot.positionGiven || position < 0 || snapshot.positionMs == position)
                && !snapshot.locks("move") && (alreadyPaused || pauseStamp.equals(snapshot.updatedAt));
    }
}
