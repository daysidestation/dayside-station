package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

/** Move to…'s scope (phone 374): Whole queue by default, Just this <item> once; only with a list to choose from. */
public class MoveScopeTest {
    @Test public void theChoiceShowsForAnyQueueOfMoreThanOne() {
        assertTrue(QueueVerbs.scopeChoice("c:plex:100", 12));
        assertTrue(QueueVerbs.scopeChoice("p:plex:5|c:plex:100", 3));
        assertFalse("one item: nothing to choose", QueueVerbs.scopeChoice("c:plex:100", 1));
        // Phone 374: the 74-poem readalong list had a bare source id and showed no toggle.
        assertTrue("any queue of more than one is a list", QueueVerbs.scopeChoice("readalong:poetry/remedy", 74));
        assertTrue(QueueVerbs.scopeChoice("plex:42", 5));
        assertTrue(QueueVerbs.scopeChoice("", 5));
        assertFalse(QueueVerbs.scopeChoice("", 1));
    }

    /** Phone 377: a poem with 9 played before it and nothing after is one item ahead; history is not a list. */
    @Test public void theScopeCountsWhatIsAheadNotHistory() {
        assertEquals(1, QueueVerbs.ahead(10, 9));
        assertEquals(5, QueueVerbs.ahead(14, 9));
        assertEquals(0, QueueVerbs.ahead(0, -1));
        assertEquals("no index: the whole list", 3, QueueVerbs.ahead(3, -1));
        assertFalse(QueueVerbs.scopeChoice("readalong:poetry/remedy/70", QueueVerbs.ahead(10, 9)));
        assertTrue(QueueVerbs.scopeChoice("p:readalong:poetry/remedy/70|text:poem/remedy", QueueVerbs.ahead(14, 9)));
    }

    @Test public void aBareSourceOfManyGoesAsItsOwnList() throws Exception {
        JSONObject whole = QueueVerbs.handOffLoad("tv", "readalong:poetry/remedy", "readalong:poetry/remedy/12", false, false, 74);
        assertEquals("readalong:poetry/remedy", whole.optString("queue"));
        assertTrue(whole.has("startItem"));
        JSONObject one = QueueVerbs.handOffLoad("tv", "readalong:poetry/remedy", "readalong:poetry/remedy/12", false, true, 74);
        assertTrue(one.has("play"));
        assertFalse(one.has("queue"));
        // A source that is the item itself, or none, names no list a screen can load: the item.
        assertTrue(QueueVerbs.handOffLoad("tv", "plex:42", "plex:42", false, false, 5).has("play"));
        assertTrue(QueueVerbs.handOffLoad("tv", "", "plex:42", false, false, 5).has("play"));
        assertTrue("one item stays one item", QueueVerbs.handOffLoad("tv", "plex:9", "plex:42", false, false, 1).has("play"));
    }

    @Test public void eachChoiceBuildsItsCommand() throws Exception {
        JSONObject whole = QueueVerbs.handOffLoad("tv", "c:plex:100", "plex:42", false, false, 12);
        assertEquals("plex:100", whole.optString("queue"));
        assertEquals("plex:42", whole.optString("startItem"));
        assertFalse(whole.has("play"));
        JSONObject one = QueueVerbs.handOffLoad("tv", "c:plex:100", "plex:42", false, true, 12);
        assertEquals("plex:42", one.optString("play"));
        assertFalse(one.has("queue"));
        assertFalse(one.has("startItem"));
        JSONObject single = QueueVerbs.handOffLoad("tv", "plex:42", "plex:42", false, false, 12);
        assertEquals("plex:42", single.optString("play"));
        assertEquals("default", QueueVerbs.scopeWord(false));
        assertEquals("override", QueueVerbs.scopeWord(true));
    }
}
