package dev.daysidestation.dayside.shellkit;

import android.view.View;

import java.util.HashMap;
import java.util.Map;

/**
 * Where each mini player rail sits on the screen, for Now playing's minimize/maximize (the cover travels to the
 * rail's cover, the title to its title, the page shrinks into the bar). Each full rail records itself, by its own
 * target, after every layout pass and scroll of its window, so a rail the stack pushed up or down is never stale.
 * Now playing reads its own target's rail; only a target with no rail yet falls back to the last rail recorded.
 * Screen coordinates in px, as {bar, cover, title}, each {left, top, right, bottom}: twelve ints.
 */
public final class MiniBounds {
    private MiniBounds() { }

    /** The mini bar's corner radius and its cover's, in dp (the bar is square-cornered; its cover is rounded 8). */
    public static final int BAR_CORNER_DP = 0, COVER_CORNER_DP = 8;
    /** A rail's height in dp: its 2 dp line, then 8 + 48 + 8 of row (MiniPlayerRail). */
    public static final int RAIL_DP = 66;

    private static final Map<String, int[]> BY_TARGET = new HashMap<>();
    private static final Map<String, Integer> FILL = new HashMap<>();
    private static int[] last;

    /** A full rail's bounds now, on the screen: bar, cover, title (twelve ints); null when it is not shown. */
    static int[] measure(View bar, View cover, View title) {
        if (!bar.isShown() || bar.getWidth() == 0) return null;
        int[] out = new int[12];
        put(out, 0, bar);
        put(out, 4, cover);
        put(out, 8, title);
        return out;
    }

    private static void put(int[] out, int at, View v) {
        int[] xy = new int[2];
        v.getLocationOnScreen(xy);
        out[at] = xy[0];
        out[at + 1] = xy[1];
        out[at + 2] = xy[0] + v.getWidth();
        out[at + 3] = xy[1] + v.getHeight();
    }

    /** Records {@code target}'s rail: its twelve ints and its bar's fill colour. */
    public static synchronized void record(String target, int[] bounds, int fill) {
        if (target == null || target.isEmpty() || bounds == null || bounds.length != 12) return;
        BY_TARGET.put(target, bounds.clone());
        FILL.put(target, fill);
        last = bounds.clone();
    }

    /** The rail of {@code target}, else (a target with no rail yet) the last rail recorded; null when none has drawn. */
    public static synchronized int[] of(String target) {
        int[] mine = target == null ? null : BY_TARGET.get(target);
        int[] r = mine != null ? mine : last;
        return r == null ? null : r.clone();
    }

    /** The fill of {@code target}'s bar, or {@code otherwise}. */
    public static synchronized int fill(String target, int otherwise) {
        Integer f = target == null ? null : FILL.get(target);
        return f == null ? otherwise : f;
    }

    /** Forgets every rail (a test's fresh start). */
    public static synchronized void clear() {
        BY_TARGET.clear();
        FILL.clear();
        last = null;
    }
}
