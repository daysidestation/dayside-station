package dev.daysidestation.dayside.cap.mediaservice.shell;

import java.util.ArrayDeque;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Now playing's watch on its own stage (ops audit 2026-12-07, "detect two things on the stage at once"):
 * the last few stage view fades and who asked for them, and whether a conflict or an overflow seen now
 * is worth a log line. A combination is logged once per screen, at most one line of each kind per
 * GAP_MS, and a conflict only when the same one is seen on two checks in a row (a crossfade has two
 * views up for 180 ms, never across two checks). Pure apart from the stack it reads in
 * {@link #changed(String, boolean, long)}: the caller passes the time.
 */
final class StageWatch {
    static final int RING = 8;
    static final long GAP_MS = 10_000;
    static final int FRAMES = 6;
    private static final String PACKAGE = "dev.daysidestation.dayside";

    private final ArrayDeque<String> recent = new ArrayDeque<>();
    private final Set<String> reported = new HashSet<>();
    private long lastConflictAt = Long.MIN_VALUE / 2, lastOverflowAt = Long.MIN_VALUE / 2;
    private String seenOnce = "";

    /** A stage view was asked to show or hide at {@code at}: noted with the code that asked. */
    void changed(String view, boolean show, long at) {
        note(view, show, at, frames(new Throwable().getStackTrace(), FRAMES));
    }

    void note(String view, boolean show, long at, String frames) {
        recent.addLast(at + " " + view + (show ? " show" : " hide") + (frames.isEmpty() ? "" : " < " + frames));
        while (recent.size() > RING) recent.removeFirst();
    }

    /** The last RING changes, oldest first, one per line. */
    String recent() { return String.join("\n", recent); }

    /**
     * Whether these views up at once are a conflict: more than one, except the lyrics with their small cover.
     * {@code on} is sorted.
     */
    static boolean conflicts(List<String> on) {
        if (on.size() < 2) return false;
        return !(on.size() == 2 && on.contains("lyricsCover") && on.contains("lyricsView"));
    }

    /** A conflict ({@code key}: the views and the target) seen now: true when it is to be logged. */
    boolean reportConflict(String key, long now) {
        boolean twice = key.equals(seenOnce);
        seenOnce = key;
        if (!twice || reported.contains("c:" + key) || now - lastConflictAt < GAP_MS) return false;
        reported.add("c:" + key);
        lastConflictAt = now;
        return true;
    }

    /** No conflict on this check: the next one starts counting again. */
    void clear() { seenOnce = ""; }

    /** An overflow ({@code key}: the view and the target) seen now: true when it is to be logged. */
    boolean reportOverflow(String key, long now) {
        if (reported.contains("o:" + key) || now - lastOverflowAt < GAP_MS) return false;
        reported.add("o:" + key);
        lastOverflowAt = now;
        return true;
    }

    /**
     * Up to {@code max} frames of this app's own code, innermost first, as "Class.method:line" joined by " < ",
     * leaving out this class and the fade itself so the first frame is the code that decided.
     */
    static String frames(StackTraceElement[] stack, int max) {
        StringBuilder out = new StringBuilder();
        int n = 0;
        for (StackTraceElement e : stack) {
            String cls = e.getClassName();
            if (!cls.startsWith(PACKAGE) || cls.endsWith(".StageWatch")) continue;
            if ("crossfade".equals(e.getMethodName())) continue;
            if (n > 0) out.append(" < ");
            String simple = cls.substring(cls.lastIndexOf('.') + 1);
            out.append(simple).append('.').append(e.getMethodName()).append(':').append(e.getLineNumber());
            if (++n >= max) break;
        }
        return out.toString();
    }

    /**
     * How far, in px, a drawn rect reaches outside the allowed one (0 when inside): the largest of the four sides.
     * Rects are {left, top, right, bottom}.
     */
    static int overflow(int[] drawn, int[] allowed) {
        int o = 0;
        o = Math.max(o, allowed[0] - drawn[0]);
        o = Math.max(o, allowed[1] - drawn[1]);
        o = Math.max(o, drawn[2] - allowed[2]);
        o = Math.max(o, drawn[3] - allowed[3]);
        return o;
    }

    /** The side that reaches out furthest: left, top, right, bottom, or "" when none does. */
    static String side(int[] drawn, int[] allowed) {
        int[] by = { allowed[0] - drawn[0], allowed[1] - drawn[1], drawn[2] - allowed[2], drawn[3] - allowed[3] };
        String[] names = { "left", "top", "right", "bottom" };
        int best = -1, most = 0;
        for (int i = 0; i < 4; i++) if (by[i] > most) { most = by[i]; best = i; }
        return best < 0 ? "" : names[best];
    }
}
