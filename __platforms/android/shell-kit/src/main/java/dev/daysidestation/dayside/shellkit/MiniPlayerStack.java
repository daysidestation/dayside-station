package dev.daysidestation.dayside.shellkit;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Predicate;

/** The mini player's stack rules (MiniPlayer): which rails, in what order, and which are slim. Pure. */
final class MiniPlayerStack {
    /** How much of the window the rails may take at full height before they fold. */
    static final float MAX_SHARE = 0.30f;

    private MiniPlayerStack() { }

    /**
     * Rails top to bottom: this phone when something is loaded there, then each watched player
     * with something loaded, newest watched first. No upper limit.
     */
    static List<String> targets(boolean localLoaded, List<String> watched, Predicate<String> loaded) {
        List<String> out = new ArrayList<>();
        if (localLoaded) out.add("local");
        for (String id : watched) if (!"local".equals(id) && loaded.test(id) && !out.contains(id)) out.add(id);
        return out;
    }

    /**
     * Which rails are slim (an accordion): none while every rail fits at full height within
     * {@code limitPx}; past it, all but the open one, which stays full.
     */
    static boolean[] compact(int count, int fullPx, int limitPx, int open) {
        boolean[] out = new boolean[count];
        if ((long) count * fullPx <= limitPx) return out;
        int keep = Math.max(0, Math.min(count - 1, open));
        for (int i = 0; i < count; i++) out[i] = i != keep;
        return out;
    }
}
