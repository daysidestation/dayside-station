package dev.daysidestation.dayside.cap.mediaservice.shell;

import java.util.Locale;

/**
 * One Move in progress (Now playing → Move to… → a screen or speaker), from the tap until the target plays it
 * (ops 2026-12-11, "move in progress"). A Move from the office screen to the tablet took about 21 s before the
 * video showed, and nothing on any surface said a transfer was happening; slowness is accepted, a frame that
 * does not react is not.
 *
 * <pre>
 *   TAPPED ──sending()──▶ SENDING ──sent(accepted)──▶ WAITING ──report(same item, playing, near start)──▶ CONFIRMED
 *                            │  └─sent(refused)─┐        │
 *                            └──── 20 s ────────┴──▶ TIMED_OUT ──retry()──▶ SENDING (same moveId)
 *                                                        └──back()───▶ BACK (the source resumes, the view goes back)
 * </pre>
 *
 * The source stays paused the whole time, so a Move that never lands loses nothing. Each Move has one id
 * ({@link #moveId}, a UUID) that rides the load to the target and the pause to the source, and every phone event
 * of it carries it, as the screens' own do. Pure: the clock is passed in, so a JVM test drives it.
 */
final class MoveState {
    /** No confirmation this long after the hand-off was sent: the Move timed out (Try again / Back). */
    static final long TIMEOUT_MS = 20_000;
    /** How far from the handed-off start a target's position may be and still be the hand-off playing. */
    static final long NEAR_MS = 5_000;
    /** A start under this (the very top; no startSeconds was sent) is not checked: the target starts it as it would. */
    static final long CHECKED_FROM_MS = 1_000;
    /**
     * The handed item playing on the target, at a place the hand-off does not explain, still lands the Move once this
     * long has passed since the tap: it is playing there, and a Move that says "didn't start" over it is the lie.
     * (A 67 s track handed over at 56 s started at 0 on the tablet; the phone waited for 56 s, timed out, and spun while
     * it played, 2026-12-12.)
     */
    static final long PLAYING_ELSEWHERE_MS = 8_000;

    static final String TRY_AGAIN = "Try again";

    enum Phase { TAPPED, SENDING, WAITING, CONFIRMED, TIMED_OUT, BACK }

    /** Elapsed milliseconds (SystemClock.elapsedRealtime on the phone; a counter in tests). */
    interface Clock { long now(); }

    final String moveId;
    /** Where it came from: this phone ("local") or a screen's id, and the name the line says. */
    final String sourceId, sourceName;
    final String targetId, targetName;
    /** The item handed off, as the target reports it (a content id: "plex:1"), lower-cased. */
    final String contentId;
    /** Where it was handed off (ms) and how long it is (0: not known). */
    long startMs;
    final long durationMs;
    MoveSource source;
    /** The source was paused: the target holds it paused there, and paused counts as landed. */
    final boolean paused;
    final long tappedAt;

    private final Clock clock;
    private Phase phase = Phase.TAPPED;
    private long sentAt;
    private int attempts;
    private String dispatchId = "";
    private static final long STATUS_WINDOW_MS = 60_000;
    private String why = "";
    private long confirmedMs = -1;
    private boolean refusalHandled;

    MoveState(String moveId, String sourceId, String sourceName, String targetId, String targetName,
              String contentId, long startMs, long durationMs, boolean paused, Clock clock) {
        this.moveId = nz(moveId);
        this.sourceId = nz(sourceId);
        this.sourceName = nz(sourceName);
        this.targetId = nz(targetId);
        this.targetName = nz(targetName);
        this.contentId = bare(contentId);
        this.startMs = Math.max(0, startMs);
        this.durationMs = Math.max(0, durationMs);
        this.paused = paused;
        this.clock = clock;
        this.tappedAt = clock.now();
    }

    /** The snackbar can deliver two taps before its dismissal animation finishes. Main thread only. */
    static final class Offer implements Runnable {
        private Runnable send;
        Offer(Runnable send) { this.send = send; }
        void cancel() { send = null; }
        public void run() {
            Runnable action = send;
            cancel();
            if (action != null) action.run();
        }
    }

    // Remote snapshots prove silence but do not identify the pause command. The lane
    // dispatch identifies the load, so only the local queue can prove we own its pause.
    void handleRefusal(Runnable restorePhone, Runnable back, java.util.function.Consumer<String> notice) {
        if (refusalHandled || phase != Phase.TIMED_OUT || uncertain()) return;
        refusalHandled = true;
        boolean local = "local".equals(sourceId);
        if (local && restorePhone != null && mayRestore(true, true)) restorePhone.run();
        back.run();
        String words = "Could not move playback";
        if (!local) {
            words += ". Back on " + sourceName + ".";
            // The source only supplies an offset after it reports a matching pause.
            if (!paused && !"pause_failed".equals(why) && source != null && source.positionMs() >= 0)
                words += " Tap Play to resume.";
        }
        notice.accept(words);
    }

    /** A timeout might still land. A retry also leaves an earlier dispatch in doubt. */
    boolean mayRestore(boolean stillCurrent, boolean authorized) {
        return "local".equals(sourceId) && phase == Phase.TIMED_OUT && !uncertain() && attempts == 1 && !paused
                && stillCurrent && authorized;
    }

    /** A new Move's id: a random UUID, lower case (the payload's MOVE_ID). */
    static String newId() { return java.util.UUID.randomUUID().toString().toLowerCase(Locale.ROOT); }

    Phase phase() { return phase; }
    int attempts() { return attempts; }
    String why() { return why; }

    /** Tap to now, in ms (move.confirmed's {@code ms}). */
    long sinceTap() { return clock.now() - tappedAt; }

    /** Confirmed, ms after the tap; -1 before. */
    long confirmedMs() { return confirmedMs; }

    /** On its way: the line says Moving, the bar runs, the play button is the ring. */
    boolean moving() { return phase == Phase.TAPPED || phase == Phase.SENDING || phase == Phase.WAITING; }

    /** The Move owns Now playing's frame: moving, or timed out with its two ways out. */
    boolean holdsFrame() { return moving() || phase == Phase.TIMED_OUT; }

    /** The hand-off is being sent (the first time, or again with the same id): its 20 s start now. */
    boolean sending() {
        if (phase != Phase.TAPPED) return false;
        phase = Phase.SENDING;
        sentAt = clock.now();
        dispatchId = "";
        attempts++;
        return true;
    }

    /**
     * Home answered the load: accepted, the Move waits for the target to play it; refused (or home not reached),
     * it ends as a timeout does, at once, with {@code why} for the log. False when the answer is stale.
     */
    boolean sent(boolean accepted, String refusal) {
        return sent(accepted, refusal, "");
    }

    boolean acceptsReply(String id, int attempt) {
        return moveId.equals(id) && attempts == attempt && phase == Phase.SENDING;
    }

    // The Move id survives a retry. Only the load's dispatch id identifies that attempt.
    private boolean uncertain() {
        return "timeout".equals(why) || "no_answer".equals(why) || "unreachable".equals(why);
    }

    boolean canPollStatus() {
        return (phase == Phase.WAITING || phase == Phase.TIMED_OUT && uncertain()) && clock.now() - sentAt <= STATUS_WINDOW_MS
                && (attempts == 1 || !dispatchId.isEmpty());
    }

    boolean reportStart(String id, String dispatch, String result) {
        if (!canPollStatus() || moveId.isEmpty() || !moveId.equals(id) || !"started".equals(result)) return false;
        if (!dispatchId.isEmpty() && !dispatchId.equals(dispatch)) return false;
        return confirmed();
    }

    boolean sent(boolean accepted, String refusal, String commandId) {
        if (phase != Phase.SENDING && phase != Phase.WAITING) return false;
        dispatchId = nz(commandId);
        if (accepted) {
            if (phase == Phase.SENDING) phase = Phase.WAITING;
            return true;
        }
        phase = Phase.TIMED_OUT;
        why = refusal == null || refusal.isEmpty() ? "refused" : refusal;
        return true;
    }

    /** The clock ran out with no confirmation: TIMED_OUT. True only on the change (move.timeout is logged once). */
    boolean tick() {
        if (!moving()) return false;
        long since = phase == Phase.TAPPED ? tappedAt : sentAt;
        if (clock.now() - since < TIMEOUT_MS) return false;
        phase = Phase.TIMED_OUT;
        why = "timeout";
        return true;
    }

    /** Ms until the clock runs out (for the one render scheduled then); 0 when it already has or nothing waits. */
    long untilTimeout() {
        if (!moving()) return 0;
        long since = phase == Phase.TAPPED ? tappedAt : sentAt;
        return Math.max(0, TIMEOUT_MS - (clock.now() - since));
    }

    /**
     * What the target's session says now: its item's content id, its state word ("playing", "paused", anything
     * else) and its position. Confirmed when it is the handed item, playing (or paused, when it was handed
     * paused), near the handed-off start. True only on the change. A report after a timeout still lands it: the
     * target was only late.
     */
    boolean report(String reportedContentId, String state, long positionMs) {
        if (!holdsFrame()) return false;
        if (!confirms(reportedContentId, state, positionMs) && !playingElsewhereInIt(reportedContentId, state)) return false;
        return confirmed();
    }

    private boolean confirmed() {
        phase = Phase.CONFIRMED;
        confirmedMs = sinceTap();
        return true;
    }

    /** The handed item, playing, but not where it was handed off: lands the Move only after {@link #PLAYING_ELSEWHERE_MS}. */
    boolean playingElsewhereInIt(String reportedContentId, String state) {
        return !contentId.isEmpty() && contentId.equals(bare(reportedContentId)) && "playing".equals(state)
                && sinceTap() >= PLAYING_ELSEWHERE_MS;
    }

    /** Whether a report is the hand-off playing on the target (pure, the rule {@link #report} applies). */
    boolean confirms(String reportedContentId, String state, long positionMs) {
        if (contentId.isEmpty() || !contentId.equals(bare(reportedContentId))) return false;
        boolean playing = "playing".equals(state);
        if (!playing && !(paused && "paused".equals(state))) return false;
        if (startMs < CHECKED_FROM_MS) return true;
        // Playing since it was handed: it may be ahead by the time it took, never far behind or far ahead.
        long ahead = playing ? Math.max(0, clock.now() - tappedAt) : 0;
        return positionMs >= startMs - NEAR_MS && positionMs <= startMs + ahead + NEAR_MS;
    }

    /** Try again: the same hand-off, the same id, a new 20 s. False unless it timed out. */
    boolean retry() {
        if (phase != Phase.TIMED_OUT) return false;
        phase = Phase.TAPPED;
        why = "";
        return sending();
    }

    /** Back to the source: it resumes at its paused place and the view goes back. False unless it timed out. */
    boolean back() {
        if (phase != Phase.TIMED_OUT) return false;
        phase = Phase.BACK;
        return true;
    }

    /** The device Now playing shows for this Move: the target from the tap on, the source only after Back. */
    String viewTarget() { return phase == Phase.BACK ? sourceId : targetId; }

    /** The reserved status line: "Moving to Tablet…", then "Tablet unconfirmed · Try again · Back to Office". */
    String line() {
        if (moving()) return movingLine(targetName);
        if (phase == Phase.TIMED_OUT && uncertain()) {
            return targetName + " unconfirmed · " + TRY_AGAIN + " · " + backLabel(sourceName);
        }
        if (phase == Phase.TIMED_OUT) return timedOutLine(targetName, sourceName);
        return "";
    }

    static String movingLine(String target) { return "Moving to " + target + "…"; }

    static String backLabel(String source) { return "Back to " + source; }

    static String timedOutLine(String target, String source) {
        return target + " didn't start · " + TRY_AGAIN + " · " + backLabel(source);
    }

    /** "plex:1" from "plex:1", " PLEX:1 " or "p:plex:1|plex:9": the id the target reports, compared as such. */
    static String bare(String id) {
        if (id == null) return "";
        String s = id.trim();
        if (s.length() > 2 && s.charAt(1) == ':' && (s.charAt(0) == 'c' || s.charAt(0) == 'p')) s = s.substring(2);
        int bar = s.indexOf('|');
        if (bar >= 0) s = s.substring(0, bar);
        return s.toLowerCase(Locale.ROOT);
    }

    private static String nz(String s) { return s == null ? "" : s; }
}
