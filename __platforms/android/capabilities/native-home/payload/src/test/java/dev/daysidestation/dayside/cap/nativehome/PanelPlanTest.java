package dev.daysidestation.dayside.cap.nativehome;

import static org.junit.Assert.*;

import org.junit.Test;

import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Random;
import java.util.Set;

public class PanelPlanTest {
    @Test public void theSettingNamesSavedQueriesOnly() {
        assertEquals(Arrays.asList("a-photos", "b-photos"), PanelPlan.parse(" a-photos, b-photos "));
        assertTrue(PanelPlan.parse("").isEmpty());
        assertNull(PanelPlan.problem("a-photos,b-photos,c-photos,d-photos"));
        assertNotNull(PanelPlan.problem("a-photos,../x"));
        assertNotNull(PanelPlan.problem("a-photos,a-photos"));
        assertNotNull("one panel per corner: at most four", PanelPlan.problem("a,b,c,d,e"));
        assertNotNull("no escapes or other query kinds", PanelPlan.problem("query:a"));
    }

    @Test public void anEntryMayNameWhosePanelItIs() {
        String setting = "kid-a=kid-a-photos, kid-b-photos";
        assertEquals(Arrays.asList("kid-a-photos", "kid-b-photos"), PanelPlan.parse(setting));
        assertEquals(Arrays.asList("kid-a", ""), PanelPlan.people(setting));
        assertNotNull("a person is a user id", PanelPlan.problem("../x=kid-a-photos"));
        assertNotNull(PanelPlan.problem("kid-a="));
        assertNotNull("one query per panel even with people", PanelPlan.problem("a=q,b=q"));
    }

    @Test public void onePanelChangesEveryFifteenSecondsInTurn() {
        long t0 = 1_800_000_000_000L - Math.floorMod(1_800_000_000_000L, 60_000L);
        assertEquals(0, PanelPlan.turn(t0, 4));
        assertEquals(1, PanelPlan.turn(t0 + 15_000, 4));
        assertEquals(2, PanelPlan.turn(t0 + 30_000, 4));
        assertEquals(3, PanelPlan.turn(t0 + 45_000 + 14_999, 4));
        assertEquals("each panel once a minute", 0, PanelPlan.turn(t0 + 60_000, 4));
        assertEquals(15_000, PanelPlan.untilNextTurn(t0));
        assertEquals(1, PanelPlan.untilNextTurn(t0 + 14_999));
        assertEquals(-1, PanelPlan.turn(t0, 0));
    }

    @Test public void eachPanelShowsEveryPhotoOnceBeforeAnyAgainAndNeverTheSameTwiceInARow() {
        PanelPlan.Order o = new PanelPlan.Order(new Random(7));
        List<String> photos = Arrays.asList("p1", "p2", "p3", "p4", "p5");
        String last = null;
        for (int round = 0; round < 20; round++) {
            Set<String> seen = new HashSet<>();
            for (int i = 0; i < photos.size(); i++) {
                String p = o.next(photos);
                assertNotEquals(last, p);
                last = p;
                seen.add(p);
            }
            assertEquals(new HashSet<>(photos), seen);
        }
        assertNull(o.next(java.util.Collections.<String>emptyList()));
        assertEquals("a new batch is taken at once", "q1", o.next(java.util.Collections.singletonList("q1")));
    }
}
