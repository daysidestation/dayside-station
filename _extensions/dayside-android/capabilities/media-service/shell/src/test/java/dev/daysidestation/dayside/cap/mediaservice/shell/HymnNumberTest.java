package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.shellkit.Lexicon;

import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public class HymnNumberTest {
    private static List<JSONObject> hymns(int... numbers) throws Exception {
        List<JSONObject> rows = new ArrayList<>();
        for (int n : numbers) rows.add(new JSONObject().put("id", "p:singalong:hymn/" + n).put("number", n));
        return rows;
    }

    @Test public void theTypedNumberIsTheRowWithThatHymnNumber() throws Exception {
        List<JSONObject> rows = hymns(1, 2, 5, 85, 301);
        assertEquals(2, HymnNumber.indexOf(rows, "5"));
        assertEquals(4, HymnNumber.indexOf(rows, " 301 "));
        assertEquals("a leading zero is the same hymn", 3, HymnNumber.indexOf(rows, "085"));
    }

    @Test public void nothingTypedNotANumberOrNoSuchHymnIsNoRow() throws Exception {
        List<JSONObject> rows = hymns(1, 2, 5);
        assertEquals(-1, HymnNumber.indexOf(rows, ""));
        assertEquals(-1, HymnNumber.indexOf(rows, null));
        assertEquals(-1, HymnNumber.indexOf(rows, "abc"));
        assertEquals(-1, HymnNumber.indexOf(rows, "0"));
        assertEquals(-1, HymnNumber.indexOf(rows, "6"));
        assertEquals(-1, HymnNumber.indexOf(rows, "999999999999"));
    }

    @Test public void aHymnOnAPageNotLoadedYetAsksForTheNextPage() throws Exception {
        List<JSONObject> rows = hymns(1, 2, 3);
        rows.add(new JSONObject().put("id", "m:3|text:hymn").put("title", "More"));
        assertEquals(HymnNumber.LOAD_MORE, HymnNumber.find(rows, "301"));
        assertEquals(1, HymnNumber.find(rows, "2"));
        assertEquals("not a number: nothing to load", -1, HymnNumber.find(rows, "abc"));
        List<JSONObject> gap = hymns(1, 2, 5);
        gap.add(new JSONObject().put("id", "m:3|text:hymn"));
        assertEquals("below the highest loaded: it is not there", -1, HymnNumber.find(gap, "4"));
        assertEquals("no More row: the whole list is here", -1, HymnNumber.find(hymns(1, 2, 3), "301"));
    }

    @Test public void aNumberTypedWhileAPageIsOnItsWayIsKeptForWhenItLands() throws Exception {
        // loadMore took the More row out of the list; the next page has not come yet.
        List<JSONObject> inFlight = hymns(1, 2, 3);
        assertEquals("without the flag it reads as no such hymn", -1, HymnNumber.find(inFlight, "301"));
        assertEquals(HymnNumber.LOAD_MORE, HymnNumber.find(inFlight, "301", true));
        assertEquals("one already loaded is found at once", 2, HymnNumber.find(inFlight, "3", true));
        assertEquals("below the highest loaded: not there, loading or not", -1, HymnNumber.find(hymns(1, 2, 5), "4", true));
        assertEquals(-1, HymnNumber.find(inFlight, "x", true));
    }

    /** Every songbook has the field (2026-12-15): the text Hymns page and the singalong collections, not their songs. */
    @Test public void songbooksAreTheHymnsPageAndTheSingalongCollections() {
        assertTrue(HymnNumber.isSongbook("c:text:hymn"));
        assertTrue(HymnNumber.isSongbook("c:singalong:hymn"));
        assertTrue(HymnNumber.isSongbook("c:singalong:primary"));
        assertTrue(HymnNumber.isSongbook("c:singalong:sacred"));
        assertFalse("a song", HymnNumber.isSongbook("c:singalong:hymn/245"));
        assertFalse(HymnNumber.isSongbook("p:singalong:hymn/245|singalong:hymn"));
        assertFalse(HymnNumber.isSongbook("c:singalong:"));
        assertFalse(HymnNumber.isSongbook("c:plex:1"));
        assertFalse(HymnNumber.isSongbook(null));
    }

    @Test public void aSongbookWithGapsStillFindsTheTypedHymn() throws Exception {
        List<JSONObject> rows = hymns(1, 2, 4, 10);
        rows.add(new JSONObject().put("id", "m:50|singalong:hymn"));
        assertEquals("3 is missing", -1, HymnNumber.find(rows, "3"));
        assertEquals(3, HymnNumber.find(rows, "10"));
        assertEquals("past what is loaded: the next page", HymnNumber.LOAD_MORE, HymnNumber.find(rows, "245"));
    }

    /** A songbook's songs are called what home calls them; before it says, as they always were. */
    @Test public void aSongIsCalledByItsPagesWords() {
        Lexicon.Words hymns = HomeWords.facts("hymns", "hymnbook", "hymnbooks", "hymn", "hymns", "hymnbook", false).words();
        Lexicon.Words songs = HomeWords.facts("songs", "songbook", "songbooks", "song", "songs", "songbook", false).words();
        assertEquals("Hymn 5", HymnNumber.spoken(hymns, 5));
        assertEquals("Song 5", HymnNumber.spoken(songs, 5));
        assertEquals("Hymn 5", HymnNumber.spoken(Lexicon.DEFAULT, 5));
        assertEquals("Hymn number or title", HymnNumber.hint(hymns));
        assertEquals("Song number or title", HymnNumber.hint(songs));
        assertEquals("Hymn number or title", HymnNumber.hint(Lexicon.DEFAULT));
        assertEquals("Find a hymn", HymnNumber.searchName(hymns));
        assertEquals("Find a song", HymnNumber.searchName(songs));
        assertEquals("Find a hymn", HymnNumber.searchName(Lexicon.DEFAULT));
    }
}
