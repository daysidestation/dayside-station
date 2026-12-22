package dev.daysidestation.dayside.cap.mediaservice.shell;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * A songbook's number rail (owner, 2026-12-16: "a number scroll rail for Hymns and Primary Songs, smart about the
 * gap"). The rail runs by row, not by number: a book numbered 1–341, then 1001–1062, then 1201–1209 gives each run
 * the share of the rail its songs take, and the jump between runs takes none (a divider marks it). The labels are
 * round numbers at a step that fits the rail, and each run's first number. Pure.
 */
final class NumberIndex {
    private NumberIndex() { }

    /** A jump between neighbouring numbers wider than this starts a new run. */
    static final int RUN_GAP = 20;
    /** A book of fewer numbered songs has no rail. */
    static final int MIN_ROWS = 40;
    private static final int[] STEPS = { 10, 20, 25, 50, 100, 200, 250, 500, 1000 };

    /** One label on the rail: the number, the rank of the row it lands on, and whether a new run starts there. */
    static final class Tick {
        final int number, rank;
        final boolean runStart;
        Tick(int number, int rank, boolean runStart) { this.number = number; this.rank = rank; this.runStart = runStart; }
        @Override public String toString() { return (runStart ? "|" : "") + number + "@" + rank; }
    }

    /** The numbered rows' numbers, in row order, and where each sits among the rows. */
    static final class Numbers {
        final int[] number, row;
        Numbers(int[] number, int[] row) { this.number = number; this.row = row; }
        int size() { return number.length; }
    }

    static Numbers of(List<JSONObject> rows) {
        List<Integer> n = new ArrayList<>(), at = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) {
            int v = rows.get(i).optInt("number", 0);
            if (v > 0 && LetterIndex.content(rows.get(i))) { n.add(v); at.add(i); }
        }
        int[] a = new int[n.size()], b = new int[n.size()];
        for (int i = 0; i < a.length; i++) { a[i] = n.get(i); b[i] = at.get(i); }
        return new Numbers(a, b);
    }

    /** Whether the rows read in number order (rising), enough of them for a rail. */
    static boolean usable(Numbers ns) {
        if (ns.size() < MIN_ROWS) return false;
        for (int i = 1; i < ns.size(); i++) if (ns.number[i] < ns.number[i - 1]) return false;
        return true;
    }

    /** The labels for a rail that holds at most {@code room} of them: each run's first number, then round numbers. */
    static List<Tick> ticks(int[] nums, int room) {
        List<Tick> out = new ArrayList<>();
        if (nums.length == 0 || room <= 0) return out;
        List<int[]> runs = new ArrayList<>();   // {fromRank, toRank} inclusive
        int start = 0;
        for (int i = 1; i <= nums.length; i++) {
            if (i == nums.length || nums[i] - nums[i - 1] > RUN_GAP) { runs.add(new int[] { start, i - 1 }); start = i; }
        }
        for (int step : STEPS) {
            out.clear();
            for (int r = 0; r < runs.size(); r++) {
                int from = runs.get(r)[0], to = runs.get(r)[1];
                out.add(new Tick(nums[from], from, r > 0));
                int next = (nums[from] / step + 1) * step;
                for (int k = from; k <= to; k++) {
                    if (nums[k] < next) continue;
                    // A round number too close under the run's first label (or the last) is left out.
                    if (k - out.get(out.size() - 1).rank >= Math.max(1, nums.length / (room * 2))) out.add(new Tick(nums[k], k, false));
                    while (next <= nums[k]) next += step;
                }
            }
            if (out.size() <= room) return out;
        }
        // Even the widest step is too many: the runs' first numbers, thinned to fit.
        List<Tick> firsts = new ArrayList<>();
        for (Tick t : out) if (t.rank == 0 || t.runStart) firsts.add(t);
        while (firsts.size() > room) firsts.remove(firsts.size() - 1);
        return firsts;
    }

    /** The rank under a touch {@code y} along a rail {@code height} tall with {@code pad} px at each end, of {@code n} ranks. */
    static int rankAt(float y, float height, float pad, int n) {
        if (n <= 0) return -1;
        float span = Math.max(1f, height - 2 * pad);
        int i = (int) Math.floor((y - pad) / span * n);
        return Math.max(0, Math.min(n - 1, i));
    }

    /** The centre of rank {@code rank}'s place on the rail. */
    static float yOf(int rank, float height, float pad, int n) {
        float span = Math.max(1f, height - 2 * pad);
        return pad + span * (rank + 0.5f) / Math.max(1, n);
    }
}
