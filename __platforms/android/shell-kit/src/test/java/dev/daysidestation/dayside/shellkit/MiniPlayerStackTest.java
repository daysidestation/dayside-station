package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;

import java.util.Arrays;
import java.util.Collections;

import org.junit.Test;

public class MiniPlayerStackTest {
    @Test public void thisPhoneOnTopThenEachLoadedWatchedPlayer() {
        assertEquals(Arrays.asList("local", "green", "office"),
                MiniPlayerStack.targets(true, Arrays.asList("green", "bedroom", "office"), id -> !id.equals("bedroom")));
        assertEquals("nothing on the phone: the watched ones alone", Arrays.asList("green"),
                MiniPlayerStack.targets(false, Collections.singletonList("green"), id -> true));
    }

    @Test public void noUpperLimit() {
        assertEquals(6, MiniPlayerStack.targets(true, Arrays.asList("a", "b", "c", "d", "e"), id -> true).size());
    }

    @Test public void railsFoldIntoAnAccordionPastTheShare() {
        assertArrayEquals("they fit", new boolean[] { false, false, false }, MiniPlayerStack.compact(3, 100, 300, 0));
        assertArrayEquals("too tall: all but the open one", new boolean[] { true, false, true, true },
                MiniPlayerStack.compact(4, 100, 300, 1));
        assertArrayEquals("an open index past the end keeps the last", new boolean[] { true, true, false },
                MiniPlayerStack.compact(3, 200, 300, 9));
    }
}
