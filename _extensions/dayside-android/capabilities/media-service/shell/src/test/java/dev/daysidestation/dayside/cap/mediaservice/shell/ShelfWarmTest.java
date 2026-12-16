package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Before;
import org.junit.Test;

/** The Library's shelves, warm: a first page asked for ahead stands in for a few minutes. */
public class ShelfWarmTest {
    @Before public void empty() { ShelfWarm.clear(); }

    @Test public void aWarmPageStandsInUntilItIsStale() {
        String k = ShelfWarm.key("c:shelf:movies", "library-movies");
        ShelfWarm.put(k, "{\"ok\":true,\"items\":[]}", 1000);
        assertEquals("{\"ok\":true,\"items\":[]}", ShelfWarm.fresh(k, 1000 + ShelfWarm.FRESH_MS));
        assertNull(ShelfWarm.fresh(k, 1001 + ShelfWarm.FRESH_MS));
        assertNull(ShelfWarm.fresh(k, 1002));   // gone once stale
    }

    @Test public void onlyAnAnswerWithRowsIsKeptAndTheOldestGoFirst() {
        ShelfWarm.put("a|", "{\"ok\":false}", 1);
        assertNull(ShelfWarm.fresh("a|", 1));
        for (int i = 0; i <= ShelfWarm.MAX; i++) ShelfWarm.put("s" + i + "|", "{\"items\":[]}", 1);
        assertNull(ShelfWarm.fresh("s0|", 1));
        assertEquals("{\"items\":[]}", ShelfWarm.fresh("s" + ShelfWarm.MAX + "|", 1));
    }

    @Test public void videoShelvesAskAsVideo() {
        assertEquals("library-shows", ShelfWarm.videoKind("library-shows"));
        assertNull(ShelfWarm.videoKind("library"));
        assertNull(ShelfWarm.videoKind(null));
    }
}
