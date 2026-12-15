package dev.daylightstation.daylight.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

/** The Library page's tiles (phone 395). */
public class LibraryTilesTest {
    @Test public void fourColumnsAt360And412Dp() {
        assertEquals(4, LibraryTiles.COLUMNS);
        // 360 dp: 16 dp margins leave 328, three 8 dp gaps: 76 dp tiles (squares).
        assertEquals(76, LibraryTiles.tileWidth(328, LibraryTiles.GAP_DP));
        // 412 dp: 380 of content, 89 dp tiles.
        assertEquals(89, LibraryTiles.tileWidth(380, LibraryTiles.GAP_DP));
        // In px at 3 px/dp the same: 228 and 267 (the art is asked at that width).
        assertEquals(228, LibraryTiles.tileWidth(984, 24));
        assertEquals("https://h/a.png?w=474", LibraryTiles.sized("https://h/a.png", 474));
        assertEquals("https://h/a.png?v=2&w=474", LibraryTiles.sized("https://h/a.png?v=2", 474));
        // Lists: 2 across a phone, up to 4 on a wide page.
        assertEquals(2, LibraryTiles.chipColumns(328));
        assertEquals(2, LibraryTiles.chipColumns(380));
        assertEquals(4, LibraryTiles.chipColumns(1200));
    }

    @Test public void theMosaicHoldsWhatThereIs() {
        assertEquals("no covers: the glyph", 0, LibraryTiles.cells(0).length);
        assertArrayEquals(new float[] { 0, 0, 1, 1 }, LibraryTiles.cells(1)[0], 0f);
        assertEquals(2, LibraryTiles.cells(2).length);
        assertArrayEquals(new float[] { .5f, 0, 1, 1 }, LibraryTiles.cells(2)[1], 0f);
        assertEquals(3, LibraryTiles.cells(3).length);
        assertArrayEquals("three: a full-height left half", new float[] { 0, 0, .5f, 1 }, LibraryTiles.cells(3)[0], 0f);
        assertEquals(4, LibraryTiles.cells(4).length);
        assertArrayEquals(new float[] { .5f, .5f, 1, 1 }, LibraryTiles.cells(4)[3], 0f);
        assertEquals("never more than four", 4, LibraryTiles.cells(9).length);
        // Every cell of every count lies in the square and the cells never overlap in area beyond the square.
        for (int n = 1; n <= 4; n++) {
            float area = 0;
            for (float[] c : LibraryTiles.cells(n)) {
                assertTrue(c[0] >= 0 && c[1] >= 0 && c[2] <= 1 && c[3] <= 1);
                area += (c[2] - c[0]) * (c[3] - c[1]);
            }
            assertEquals("the square is filled", 1f, area, 0.0001f);
        }
    }

    @Test public void eachCoverIsCentreCroppedNeverStretched() {
        // A 2:3 poster into a square quarter: its middle square.
        assertArrayEquals(new int[] { 0, 50, 200, 250 }, LibraryTiles.crop(200, 300, 100, 100));
        // A square cover into a tall half (1:2): its middle half-width strip.
        assertArrayEquals(new int[] { 100, 0, 300, 400 }, LibraryTiles.crop(400, 400, 100, 200));
        // Already the cell's shape: whole.
        assertArrayEquals(new int[] { 0, 0, 160, 90 }, LibraryTiles.crop(160, 90, 320, 180));
    }

    @Test public void wordsAndGlyphs() {
        assertEquals("Movies, Films", LibraryTiles.spoken("Movies", "Films"));
        assertEquals("an Other tile has no word", "Workouts", LibraryTiles.spoken("Workouts", ""));
        assertEquals("VIDEO", LibraryTiles.glyph("film"));
        assertEquals("BOOK", LibraryTiles.glyph("book"));
        assertEquals("a course is a book of lessons", "BOOK", LibraryTiles.glyph("course"));
        assertEquals("HYMN", LibraryTiles.glyph("songs"));
        assertEquals("ALBUM", LibraryTiles.glyph(null));
        // Every glyph is one CoverGlyph has.
        for (String k : new String[] { "film", "book", "songs", "collection", "music", null }) {
            dev.daylightstation.daylight.shellkit.CoverGlyph.Kind.valueOf(LibraryTiles.glyph(k));
        }
        assertEquals("timer", LibraryTiles.icon("schedule"));
        assertEquals("list", LibraryTiles.icon("anything"));
    }
}
