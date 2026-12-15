package dev.daylightstation.daylight.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

/** Searching one level (owner, 2026-12-15: "enter hymns and songs, search for something, then see results"). */
public class LevelSearchTest {
    private static JSONObject row(String title) throws Exception { return new JSONObject().put("id", "c:x:" + title.hashCode()).put("title", title); }

    @Test public void theWayALevelIsSearched() {
        assertEquals("all loaded: the rows on screen", LevelSearch.Way.LOADED, LevelSearch.way(false, -1, true));
        assertEquals("a songbook of 412: read whole", LevelSearch.Way.WHOLE, LevelSearch.way(true, 412, false));
        assertEquals(LevelSearch.Way.WHOLE, LevelSearch.way(true, 1000, true));
        assertEquals("11,000 authors in title order: by a title's start", LevelSearch.Way.PREFIX, LevelSearch.way(true, 11077, true));
        assertEquals("long and not in title order: what can be read", LevelSearch.Way.WHOLE, LevelSearch.way(true, 5000, false));
        assertEquals("size not said, in title order", LevelSearch.Way.PREFIX, LevelSearch.way(true, -1, true));
    }

    @Test public void wordsMatchAnywhereInAnyOrderAccentsAndAmpersandsFolded() throws Exception {
        assertTrue(LevelSearch.matches(row("Come, Come, Ye Saints"), "saints come"));
        assertTrue(LevelSearch.matches(row("Snakes & Arrows"), "snakes and arrows"));
        assertTrue(LevelSearch.matches(row("Émile"), "emil"));
        assertFalse(LevelSearch.matches(row("Abide with Me"), "saints"));
        List<JSONObject> rows = new ArrayList<>();
        rows.add(row("Abide with Me"));
        rows.add(new JSONObject().put("id", "m:50|singalong:hymn").put("title", "More (51 to 100 of 412)"));
        rows.add(row("Abide with Me Tis Eventide"));
        assertEquals("a More row never matches", 2, LevelSearch.found(rows, "abide").size());
    }

    @Test public void aTitlesStartAsItSorts() throws Exception {
        assertTrue(LevelSearch.startsWith(row("J. R. R. Tolkien"), "j. r"));
        assertTrue(LevelSearch.startsWith(row("The Hobbit"), "hobb"));
        assertFalse(LevelSearch.startsWith(row("Tolkien"), "olk"));
        assertFalse(LevelSearch.startsWith(row("Tolkien"), ""));
    }

    @Test public void aNumberIsASongbooksNumber() {
        assertTrue(LevelSearch.isNumber("245"));
        assertTrue(LevelSearch.isNumber(" 12 "));
        assertFalse(LevelSearch.isNumber("12a"));
        assertFalse(LevelSearch.isNumber(""));
        assertFalse(LevelSearch.isNumber("123456"));
    }

    @Test public void theStatusWords() {
        assertEquals("12 found", LevelSearch.words(12, "abide", LevelSearch.Way.WHOLE));
        assertEquals("Nothing here matches “xyz”", LevelSearch.words(0, " xyz ", LevelSearch.Way.WHOLE));
        assertEquals("No title starts with “qq”", LevelSearch.words(0, "qq", LevelSearch.Way.PREFIX));
    }
}
