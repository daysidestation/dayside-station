package dev.daylightstation.daylight.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

/** A long level's A–Z rail (owner, 2026-12-15: a vertical drag slider on the right). */
public class LetterIndexTest {
    private static List<JSONObject> rows(String... titles) throws Exception {
        List<JSONObject> out = new ArrayList<>();
        for (int i = 0; i < titles.length; i++) out.add(new JSONObject().put("id", "c:plex:" + i).put("title", titles[i]));
        return out;
    }

    @Test public void aLetterSkipsALeadingArticleAndFoldsAccents() {
        assertEquals('B', LetterIndex.letterOf("The Beatles"));
        assertEquals('T', LetterIndex.letterOf("Thomas More"));
        assertEquals('M', LetterIndex.letterOf("a Midsummer Night"));
        assertEquals('A', LetterIndex.letterOf("An Abyss"));
        assertEquals('E', LetterIndex.letterOf("Émile"));
        assertEquals('#', LetterIndex.letterOf("1984"));
        assertEquals('#', LetterIndex.letterOf("'High Sign'"));
        assertEquals('#', LetterIndex.letterOf(""));
    }

    @Test public void titleOrderIsToldFromTheRows() throws Exception {
        assertTrue(LetterIndex.sorted(rows("7th Heaven", "The A-Team", "Abe", "Bambi", "Émile", "Jaws")));
        assertFalse("a library by date added", LetterIndex.sorted(rows("Zelig", "Abe", "Jaws", "Bambi", "Tolkien", "Casablanca")));
        assertFalse("one letter cannot tell", LetterIndex.sorted(rows("Abe", "Ant", "Axe")));
        List<JSONObject> mostly = new ArrayList<>();
        for (char c = 'A'; c <= 'Z'; c++) for (int i = 0; i < 2; i++) mostly.add(new JSONObject().put("id", "c:x" + c + i).put("title", c + "x"));
        mostly.add(10, new JSONObject().put("id", "c:odd").put("title", "Zed"));
        assertTrue("one title out of place in 53 still reads as title order", LetterIndex.sorted(mostly));
    }

    @Test public void aLettersFirstRow() throws Exception {
        List<JSONObject> r = rows("Abe", "Bambi", "Bob", "Jaws");
        r.add(0, LetterIndex.earlierRow("c:shelf:movies", 100));
        assertEquals(2, LetterIndex.firstAtOrAfter(r, 'B'));
        assertEquals("no C: the next letter's", 4, LetterIndex.firstAtOrAfter(r, 'C'));
        assertEquals(-1, LetterIndex.firstAtOrAfter(r, 'K'));
        assertEquals(-1, LetterIndex.firstUnder(r, 'C'));
        assertEquals(4, LetterIndex.firstUnder(r, 'J'));
        assertEquals(1, LetterIndex.firstContent(r));
        boolean[] on = LetterIndex.present(r);
        assertTrue(on[LetterIndex.LETTERS.indexOf('A')]);
        assertFalse(on[LetterIndex.LETTERS.indexOf('C')]);
    }

    @Test public void theRailsLettersAlongItsHeight() {
        // 27 letters over a 560 px rail with 8 px ends.
        assertEquals(0, LetterIndex.indexAt(0, 560, 8));
        assertEquals(0, LetterIndex.indexAt(10, 560, 8));
        assertEquals(26, LetterIndex.indexAt(559, 560, 8));
        assertEquals(26, LetterIndex.indexAt(900, 560, 8));
        assertEquals(LetterIndex.LETTERS.indexOf('M'), LetterIndex.indexAt(8 + 544f * 13.5f / 27, 560, 8));
    }

    @Test public void pagingFactsFromTheMoreRow() throws Exception {
        assertEquals("m:5000|shelf:audiobooks", LetterIndex.pageId("c:shelf:audiobooks", 5000));
        JSONObject earlier = LetterIndex.earlierRow("c:shelf:audiobooks", 5000);
        assertEquals("m:4950|shelf:audiobooks", earlier.getString("id"));
        assertEquals(4950, earlier.getInt("start"));
        assertEquals("m:0|shelf:audiobooks", LetterIndex.earlierRow("c:shelf:audiobooks", 20).getString("id"));
        List<JSONObject> r = rows("Abe", "Bambi");
        assertFalse("all loaded: the rail is the rows'", LetterIndex.wholeLevel(r, 0));
        assertEquals(-1, LetterIndex.totalOf(r));
        assertFalse(LetterIndex.more(r, 0));
        r.add(new JSONObject().put("id", "m:50|shelf:movies").put("title", "More").put("total", 3652));
        assertEquals(3652, LetterIndex.totalOf(r));
        assertTrue(LetterIndex.more(r, 0));
        assertTrue(LetterIndex.wholeLevel(r, 0));
        assertTrue("a window past the start", LetterIndex.wholeLevel(rows("Abe", "Bambi"), 500));
        assertFalse("not in title order: no whole-level rail", LetterIndex.wholeLevel(rows("Bambi", "Abe", "Zed", "Cat"), 500));
    }
}
