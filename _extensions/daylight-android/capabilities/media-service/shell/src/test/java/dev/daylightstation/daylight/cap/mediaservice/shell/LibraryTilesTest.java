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
        assertEquals("VIDEO", LibraryTiles.glyph("film"));
        assertEquals("BOOK", LibraryTiles.glyph("book"));
        assertEquals("a course is a book of lessons", "BOOK", LibraryTiles.glyph("course"));
        assertEquals("HYMN", LibraryTiles.glyph("songs"));
        assertEquals("ALBUM", LibraryTiles.glyph(null));
        // Every glyph is one CoverGlyph has.
        for (String k : new String[] { "film", "book", "songs", "collection", "music", null }) {
            dev.daylightstation.daylight.shellkit.CoverGlyph.Kind.valueOf(LibraryTiles.glyph(k));
        }
    }

    @Test public void shelfArtIsCroppedToItsEmblem() {
        int w = 100, h = 100, bg = 0xff121a18, ink = 0xffe0d0b0;
        int[] px = new int[w * h];
        java.util.Arrays.fill(px, bg);
        // An emblem 40 x 30 at (30, 20).
        for (int y = 20; y < 50; y++) for (int x = 30; x < 70; x++) px[y * w + x] = ink;
        int[] box = LibraryTiles.emblemBox(px, w, h);
        // 40 wide plus 6 % each side: a 45 px square centred on the emblem (50, 35), inside the art.
        assertArrayEquals(new int[] { 28, 13, 73, 58 }, box);
        assertNull("art with nothing on it", LibraryTiles.emblemBox(new int[w * h], w, h));
        java.util.Arrays.fill(px, ink);
        px[0] = bg;
        assertNull("an emblem that already fills the art", LibraryTiles.emblemBox(px, w, h));
        // Near the edge: the square slides back inside the picture.
        java.util.Arrays.fill(px, bg);
        for (int y = 0; y < 10; y++) for (int x = 85; x < 100; x++) px[y * w + x] = ink;
        px[0] = bg;
        int[] edge = LibraryTiles.emblemBox(px, w, h);
        assertTrue(edge[2] <= w && edge[0] >= 0 && edge[1] >= 0 && edge[3] <= h);
        assertEquals(edge[2] - edge[0], edge[3] - edge[1]);
    }

    @Test public void rowsAreBalancedAndSpacedAround() {
        assertArrayEquals(new int[] { 3, 3 }, LibraryTiles.rowCounts(6, 4));
        assertArrayEquals(new int[] { 4, 3 }, LibraryTiles.rowCounts(7, 4));
        assertArrayEquals(new int[] { 3, 2 }, LibraryTiles.rowCounts(5, 4));
        assertArrayEquals(new int[] { 4, 4 }, LibraryTiles.rowCounts(8, 4));
        assertArrayEquals(new int[] { 3, 3, 3 }, LibraryTiles.rowCounts(9, 4));
        assertArrayEquals(new int[] { 2 }, LibraryTiles.rowCounts(2, 4));
        assertEquals(0, LibraryTiles.rowCounts(0, 4).length);
        // Four 80 px tiles across 360: 5 px at each edge, 10 between.
        assertArrayEquals(new int[] { 5, 95, 185, 275 }, LibraryTiles.rowStarts(4, 80, 360));
        // Two across 360: centred with equal room around each.
        assertArrayEquals(new int[] { 50, 230 }, LibraryTiles.rowStarts(2, 80, 360));
    }
}
