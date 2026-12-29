package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;

public class SearchRowsTest {
    @Test public void aLateEmptyAnswerCannotReplaceANewerClip() {
        String shown = "";
        if (SearchRows.current(2, 2)) shown = "files:video/clips/boats.mp4";
        if (SearchRows.current(1, 2)) shown = "";
        assertEquals("files:video/clips/boats.mp4", shown);
    }

    @Test public void newRowsAreInsertedWhereTheyGoAndShownRowsStay() {
        // Lists drawn first; Plex's Movies arrive below Hymns; a second hymn joins its group.
        int[] adds = SearchRows.inserts(
                Arrays.asList("h|lists", "r|lists|c:watchlist:a", "h|hymns", "r|hymns|p:1"),
                Arrays.asList("h|lists", "r|lists|c:watchlist:a", "h|hymns", "r|hymns|p:1", "r|hymns|p:2", "h|movies", "r|movies|p:9"));
        assertArrayEquals(new int[] { 4, 5, 6 }, adds);
    }

    @Test public void theFirstStateIsAllInserts() {
        assertArrayEquals(new int[] { 0, 1 }, SearchRows.inserts(Collections.emptyList(), Arrays.asList("h|lists", "r|lists|x")));
    }

    @Test public void nothingNewIsNoInserts() {
        assertArrayEquals(new int[0], SearchRows.inserts(Arrays.asList("a", "b"), Arrays.asList("a", "b")));
    }

    @Test public void aRowGoneOrMovedIsDrawnAgainWhole() {
        assertNull(SearchRows.inserts(Arrays.asList("a", "b"), Arrays.asList("a")));
        assertNull(SearchRows.inserts(Arrays.asList("a", "b"), Arrays.asList("b", "a")));
        assertNull(SearchRows.inserts(Arrays.asList("a"), Arrays.asList("a", "x", "x")));
    }

    @Test public void aGroupShowsThreeRowsUntilSeeAllAndTheTopResultsAreWhole() {
        assertEquals(3, SearchRows.shown("albums", 12, false));
        assertEquals(12, SearchRows.shown("albums", 12, true));
        assertEquals(3, SearchRows.shown("albums", 4, false));
        assertEquals(2, SearchRows.shown("albums", 2, false));
        assertEquals(5, SearchRows.shown("top", 5, false));
    }
}
