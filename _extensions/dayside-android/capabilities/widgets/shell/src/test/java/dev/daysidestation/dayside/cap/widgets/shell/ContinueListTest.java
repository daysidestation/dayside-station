package dev.daysidestation.dayside.cap.widgets.shell;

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

    @Test public void cardsPageSixAtATimeNewestFirst() {
        assertEquals(0, ContinueList.pages(0));
        assertEquals(1, ContinueList.pages(1));
        assertEquals(1, ContinueList.pages(6));
        // 7 items: 6 + 1.
        assertEquals(2, ContinueList.pages(7));
        assertArrayEquals(new int[] { 0, 6 }, ContinueList.slice(7, 0));
        assertArrayEquals(new int[] { 6, 7 }, ContinueList.slice(7, 1));
        // 12 items: 6 + 6.
        assertEquals(2, ContinueList.pages(12));
        assertArrayEquals(new int[] { 6, 12 }, ContinueList.slice(12, 1));
        assertEquals(3, ContinueList.pages(13));
        // No cap but paging: what home sends is all shown.
        assertEquals(9, ContinueList.pages(50));
    }

    @Test public void theGridAt360And412Dp() {
        // 360 dp, 16 dp margins: 328 dp of content, 3 cards with two 8 dp gaps: 104 x 59 dp.
        int w360 = ContinueList.cardWidth(328, ContinueList.GAP_DP, ContinueList.CARD_MAX_DP);
        assertEquals(104, w360);
        assertEquals(59, ContinueList.cardHeight(w360));
        assertEquals(0, ContinueList.gridLeft(328, w360, ContinueList.GAP_DP));
        // 412 dp: 380 dp of content, 121 x 68 dp.
        int w412 = ContinueList.cardWidth(380, ContinueList.GAP_DP, ContinueList.CARD_MAX_DP);
        assertEquals(121, w412);
        assertEquals(68, ContinueList.cardHeight(w412));
        // A wide screen keeps 3 columns at 200 dp each and centres them: 616 dp of 760 leaves 72 each side.
        int wide = ContinueList.cardWidth(760, ContinueList.GAP_DP, ContinueList.CARD_MAX_DP);
        assertEquals(200, wide);
        assertEquals(72, ContinueList.gridLeft(760, wide, ContinueList.GAP_DP));
        // Left to right, top row first.
        assertArrayEquals(new int[] { 0, 0 }, ContinueList.cell(0, 0, 104, 59, 8));
        assertArrayEquals(new int[] { 224, 0 }, ContinueList.cell(2, 0, 104, 59, 8));
        assertArrayEquals(new int[] { 0, 67 }, ContinueList.cell(3, 0, 104, 59, 8));
    }

    @Test public void aPageIsAsTallAsTheRowsItsCardsFill() {
        // Three cards or fewer are one row, so the shelf closes up when items are removed; four to six are two.
        assertEquals(59, ContinueList.pageHeight(59, 8, 1));
        assertEquals(59, ContinueList.pageHeight(59, 8, 3));
        assertEquals(2 * 59 + 8, ContinueList.pageHeight(59, 8, 4));
        assertEquals(2 * 59 + 8, ContinueList.pageHeight(59, 8, 6));
        assertEquals("never more than two rows", 2 * 59 + 8, ContinueList.pageHeight(59, 8, 9));
        assertEquals("an empty page is still a row", 59, ContinueList.pageHeight(59, 8, 0));
        assertEquals(126, ContinueList.pageHeight(ContinueList.cardHeight(104), ContinueList.GAP_DP, 6));
    }

    @Test public void dotsOnlyForTwoOrMorePages() {
        assertFalse(ContinueList.dots(0));
        assertFalse(ContinueList.dots(1));
        assertTrue(ContinueList.dots(2));
        assertTrue(ContinueList.dots(5));
        assertEquals("Page 1 of 2", dev.daysidestation.dayside.shellkit.SnapPager.spoken(0, 2));
    }

    @Test public void theTimeLineIsShortAndGoesFirstWhenThereIsNoRoom() throws Exception {
        JSONObject film = new JSONObject().put("leftSec", 2603);
        assertEquals("43m left", ContinueList.timeLine(film, true));
        assertEquals("1h 29m left", ContinueList.timeLine(new JSONObject().put("leftSec", 5399), true));
        assertEquals("Up next", ContinueList.timeLine(new JSONObject().put("upNext", true), true));
        // A poem's own part: 32 s left of it, not the 220 s of the collection.
        JSONObject poem = new JSONObject().put("textKind", "poem").put("partIndex", 71).put("partCount", 74)
                .put("duration", 54).put("playhead", 22).put("remainingSec", 220).put("contentId", "text:poem/sample");
        assertEquals("<1m left", ContinueList.timeLine(poem, false));
        JSONObject book = new JSONObject().put("remainingSec", 5340).put("duration", 3600).put("playhead", 100);
        assertEquals("1h 29m left", ContinueList.timeLine(book, false));
        assertEquals("no length known: no line", "", ContinueList.timeLine(new JSONObject(), false));
        // A 59 dp card at 3 px/dp is 177 px: both lines fit at the default font scale (16 + 15 dp lines)...
        assertTrue(ContinueList.timeFits(177, 48, 45, 24, 18, 9));
        // ...and at a large font scale (1.6) the time line goes, never the title.
        assertFalse(ContinueList.timeFits(177, 77, 72, 24, 18, 9));
        assertTrue(ContinueList.timeFits(177, 77, 0, 24, 18, 9));
    }

    @Test public void theScrimKeepsWhiteWordsReadableOverAWhiteSky() {
        // 35 % at the top, 60 % a third down, 85 % at the foot.
        assertEquals(0.35f, ContinueList.scrimAlpha(0f), 0.001f);
        assertEquals(0.60f, ContinueList.scrimAlpha(0.35f), 0.001f);
        assertEquals(0.85f, ContinueList.scrimAlpha(1f), 0.001f);
        assertEquals(0x59000000, ContinueList.scrimColors()[0]);
        assertEquals(0xD9000000, ContinueList.scrimColors()[2]);
        // Unscrimmed, white on white is 1:1.
        assertEquals(1.0, ContinueList.whiteContrast(1, 0), 0.001);
        // The title's line at 360 dp: a 59 dp card, the bar 3, 4 above it, lines of 15 and 16 dp: it starts 21 dp
        // down (0.356); at 412 dp (68 dp) 0.44; with the time line dropped at a large font scale (a 26 dp title) 0.44.
        float[] tops = {
                ContinueList.titleTop(59, 16, 15, ContinueList.UNDER_DP, ContinueList.BAR_DP),
                ContinueList.titleTop(68, 16, 15, ContinueList.UNDER_DP, ContinueList.BAR_DP),
                ContinueList.titleTop(59, 26, 0, ContinueList.UNDER_DP, ContinueList.BAR_DP) };
        assertEquals(0.356f, tops[0], 0.01f);
        for (float top : tops) {
            // From the title's top to the foot, white words over a white pixel under the scrim are at least 4.5:1.
            for (float f = top; f <= 1f; f += 0.01f) {
                assertTrue("at " + f + ": " + ContinueList.whiteContrast(1, ContinueList.scrimAlpha(f)),
                        ContinueList.whiteContrast(1, ContinueList.scrimAlpha(f)) >= 4.5);
            }
        }
        // 394's shade (clear down to 35 %) left a white sky at 1:1 behind the title.
        assertTrue(ContinueList.whiteContrast(1, 0.0) < 4.5);
    }

    @Test public void talkBackReadsTitleTimeLeftAndShare() throws Exception {
        assertEquals("Godzilla, 43 min left, 55 % watched",
                ContinueList.spoken("Godzilla", new JSONObject().put("leftSec", 2603), true, 0.55f));
        assertEquals("Sample Book, 1 h 29 min left, 30 % listened",
                ContinueList.spoken("Sample Book", new JSONObject().put("remainingSec", 5340).put("duration", 3600), false, 0.3f));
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

    @Test public void theTabHasOneContinue() throws Exception {
        String home = new String(Files.readAllBytes(Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/widgets/shell/PhoneHomeActivity.java")), StandardCharsets.UTF_8);
        assertTrue(home.contains("label(\"Continue\", Type.TITLE, t.ink)"));
        assertFalse(home.contains("label(\"Continue watching\""));
        assertFalse(home.contains("new Shelf(this, t, \"Continue listening\")"));
        assertTrue(home.contains("\"home.continue\""));
        assertTrue(home.contains("\"grid3-paged\""));
        assertFalse("no More row", home.contains("continueMore"));
    }
}
