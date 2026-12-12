package dev.daylightstation.daylight.cap.widgets.shell;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.List;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** Phone 391, the owner: one "Continue" for audio and video, newest first, whole rows above the mini player. */
public class ContinueListTest {
    private static JSONObject row(String title, String at) throws Exception {
        JSONObject o = new JSONObject().put("title", title);
        if (at != null) o.put("lastPlayed", at);
        return o;
    }

    @Test public void audioAndVideoNewestFirst() throws Exception {
        JSONArray audio = new JSONArray().put(row("Remedy", "2026-12-12T05:30:00Z")).put(row("Old book", null));
        JSONArray video = new JSONArray()
                .put(row("Godzilla", "2026-12-12T05:22:14Z").put("kind", "movie"))
                .put(row("Ambient", "2026-12-12 06:00:00").put("kind", "episode"));
        List<ContinueList.Row> rows = ContinueList.merge(audio, video, true);
        assertEquals("Ambient", rows.get(0).item.optString("title"));
        assertEquals("Remedy", rows.get(1).item.optString("title"));
        assertEquals("Godzilla", rows.get(2).item.optString("title"));
        assertEquals("no time: last", "Old book", rows.get(3).item.optString("title"));
        assertEquals("audio:2,episode:1,film:1", ContinueList.kinds(rows));
        assertEquals("offline: no video", 2, ContinueList.merge(audio, video, false).size());
    }

    @Test public void theTop3ThenMore() {
        int row = 80, more = 48;
        assertEquals("three of nine", 3, ContinueList.shown(1000, row, more, 9));
        assertEquals("fewer than three: all", 2, ContinueList.shown(1000, row, more, 2));
        assertEquals("three exactly: no more row", 3, ContinueList.shown(240, row, more, 3));
        assertEquals("3 rows and More need 288: two whole rows and More", 2, ContinueList.shown(250, row, more, 5));
        assertEquals("never under one", 1, ContinueList.shown(60, row, more, 4));
        assertEquals("not laid out yet: the cap", 3, ContinueList.shown(-1, row, more, 6));
        assertEquals(0, ContinueList.shown(500, row, more, 0));
        assertEquals("4 more", ContinueList.moreWords(7, 3, false));
        assertEquals("Show fewer", ContinueList.moreWords(7, 3, true));
        assertEquals("nothing past the cap: no row", "", ContinueList.moreWords(3, 3, false));
        assertEquals("", ContinueList.moreWords(3, 3, true));
    }

    @Test public void theTileIsSixteenByNineAndTheGutterFixed() {
        assertEquals(114 / 64f, ContinueList.SLOT_W_DP / (float) ContinueList.SLOT_H_DP, 0.01f);
        assertEquals(16, ContinueList.GUTTER_DP);
        // The 392 screenshot: the tile is 342 x 191 px and rows are 240 px apart, so the S24 runs at 3.0 px per dp:
        // 114 x 64 dp, rows of 80 dp (the 142 x 80 reading divided by 2.4).
        assertEquals(342, Math.round(ContinueList.SLOT_W_DP * 3.0f));
        assertEquals(240, ContinueList.ROW_DP * 3);
    }

    @Test public void thePictureIsPickedInTheOwnersOrder() {
        // An episode's own 16:9 still.
        assertEquals(ContinueList.STILL, ContinueList.pick(720, 405, 0, 0));
        assertEquals("a still wins over the show's art", ContinueList.STILL, ContinueList.pick(640, 360, 1200, 675));
        // A film's poster (Godzilla) and the film's art: the art.
        assertEquals(ContinueList.BACKDROP, ContinueList.pick(680, 1000, 1200, 675));
        // An episode whose "still" came back as the show's 2:3 poster (Silly Symphony): the show's art.
        assertEquals(ContinueList.BACKDROP, ContinueList.pick(680, 1000, 1200, 675));
        // An audiobook's square cover, no art: the cover on its own blur.
        assertEquals(ContinueList.BLURRED, ContinueList.pick(600, 600, 0, 0));
        // Art that came back square (a collage from a proxy fallback) is not landscape: blurred, never stretched.
        assertEquals(ContinueList.BLURRED, ContinueList.pick(680, 1000, 800, 800));
        assertEquals("nothing loaded: the glyph", "", ContinueList.pick(0, 0, 0, 0));
    }

    @Test public void theShapeChecks() {
        assertTrue(ContinueList.landscape(1920, 1080));
        assertTrue(ContinueList.landscape(4, 3));
        assertFalse("square", ContinueList.landscape(600, 600));
        assertFalse("5:4 is not wide enough", ContinueList.landscape(500, 400));
        assertFalse("portrait", ContinueList.landscape(680, 1000));
        assertFalse("unknown", ContinueList.landscape(0, 0));
        // The cover whole on the blurred tile: a square is 64 of 114 wide; a poster 44; a still is the tile.
        assertEquals(64, ContinueList.wholeWidth(114, 64, 600, 600));
        assertEquals(44, ContinueList.wholeWidth(114, 64, 680, 1000));
        assertEquals(114, ContinueList.wholeWidth(114, 64, 2390, 1000));
    }

    @Test public void theBlurSpreadsAndKeepsAFlatColour() {
        int w = 9, h = 5;
        int[] flat = new int[w * h];
        java.util.Arrays.fill(flat, 0xff336699);
        ContinueList.blur(flat, w, h, 2, 3);
        for (int c : flat) assertEquals(0xff336699, c);
        int[] dot = new int[w * h];
        java.util.Arrays.fill(dot, 0xff000000);
        dot[2 * w + 4] = 0xffffffff;
        ContinueList.blur(dot, w, h, 1, 1);
        assertTrue("the light spreads to its neighbour", (dot[2 * w + 5] & 0xff) > 0);
        assertTrue("and dims at its centre", (dot[2 * w + 4] & 0xff) < 0xff);
        assertEquals(java.util.Map.of("backdrop", 2, "blurred", 1),
                ContinueList.artCounts(java.util.Arrays.asList("backdrop", "blurred", "backdrop", "")));
    }

    @Test public void theSecondLineIsCutAtAWord() {
        java.util.function.ToDoubleFunction<String> chars = String::length;
        assertEquals("Poem 71 of 74 · 1 min left", ContinueList.fitAtWord("Poem 71 of 74 · 1 min left", 40, chars));
        assertEquals("Poem 71 of 74 · 1 min…", ContinueList.fitAtWord("Poem 71 of 74 · 1 min left", 24, chars));
        assertEquals("no dangling separator", "Poem 71 of 74…", ContinueList.fitAtWord("Poem 71 of 74 · 1 min left", 16, chars));
        assertEquals("Superca…", ContinueList.fitAtWord("Supercalifragilistic", 8, chars));
    }

    @Test public void theTabHasOneContinue() throws Exception {
        String home = new String(Files.readAllBytes(Paths.get(
                "src/main/java/dev/daylightstation/daylight/cap/widgets/shell/PhoneHomeActivity.java")), StandardCharsets.UTF_8);
        assertTrue(home.contains("label(\"Continue\", Type.TITLE, t.ink)"));
        assertFalse(home.contains("label(\"Continue watching\""));
        assertFalse(home.contains("new Shelf(this, t, \"Continue listening\")"));
        assertTrue(home.contains("\"home.continue\""));
    }
}
