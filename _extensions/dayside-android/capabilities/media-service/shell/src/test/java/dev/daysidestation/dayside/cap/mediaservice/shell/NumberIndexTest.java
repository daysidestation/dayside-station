package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

/** A songbook's number rail (owner, 2026-12-16): by song, not by number, so a jump in the numbering takes no room. */
public class NumberIndexTest {
    /** A hymnbook numbered 1–341, 1001–1062 and 1201–1209, as the household's is. */
    private static int[] hymnbook() {
        List<Integer> n = new ArrayList<>();
        for (int i = 1; i <= 341; i++) n.add(i);
        for (int i = 1001; i <= 1062; i++) n.add(i);
        for (int i = 1201; i <= 1209; i++) n.add(i);
        int[] a = new int[n.size()];
        for (int i = 0; i < a.length; i++) a[i] = n.get(i);
        return a;
    }

    @Test public void eachRunStartsWithItsFirstNumberAndADivider() {
        List<NumberIndex.Tick> ticks = NumberIndex.ticks(hymnbook(), 20);
        assertTrue(ticks.size() <= 20);
        assertEquals(1, ticks.get(0).number);
        assertFalse(ticks.get(0).runStart);
        NumberIndex.Tick second = null, third = null;
        for (NumberIndex.Tick t : ticks) {
            if (t.number == 1001) second = t;
            if (t.number == 1201) third = t;
        }
        assertNotNull("the 1000s start a run: " + ticks, second);
        assertTrue(second.runStart);
        assertEquals(341, second.rank);
        assertNotNull("the 1200s start a run: " + ticks, third);
        assertEquals(403, third.rank);
    }

    @Test public void theLabelsBetweenAreRoundNumbers() {
        for (NumberIndex.Tick t : NumberIndex.ticks(hymnbook(), 20)) {
            if (t.rank == 0 || t.runStart) continue;
            assertEquals("round: " + t, 0, t.number % 5);
        }
    }

    @Test public void theRailRunsBySongNotByNumber() {
        // The gap between 341 and 1001 is one song's share of the rail, not 660 numbers' worth.
        float h = 1000, pad = 0;
        int n = hymnbook().length;
        float at341 = NumberIndex.yOf(340, h, pad, n), at1001 = NumberIndex.yOf(341, h, pad, n);
        assertTrue(at1001 - at341 < 5);
        assertEquals(341, NumberIndex.rankAt(at1001, h, pad, n));
        assertEquals(0, NumberIndex.rankAt(-50, h, pad, n));
        assertEquals(n - 1, NumberIndex.rankAt(h + 50, h, pad, n));
    }

    @Test public void aSmallRailStillFits() {
        assertTrue(NumberIndex.ticks(hymnbook(), 3).size() <= 3);
    }

    @Test public void onlyANumberedRisingBookOfEnoughSongsHasARail() throws Exception {
        List<JSONObject> rows = new ArrayList<>();
        for (int i = 1; i <= 50; i++) rows.add(new JSONObject().put("id", "p:singalong:hymn/" + i).put("title", "H" + i).put("number", i));
        assertTrue(NumberIndex.usable(NumberIndex.of(rows)));
        assertFalse(NumberIndex.usable(NumberIndex.of(rows.subList(0, 10))));
        rows.get(20).put("number", 1);
        assertFalse(NumberIndex.usable(NumberIndex.of(rows)));
    }
}
