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

    @Test public void onlyWholeRowsAboveTheMiniPlayer() {
        int row = 80, more = 48;
        assertEquals("all fit", 3, ContinueList.fits(300, row, more, 3));
        assertEquals("(500 - 48) / 80 whole rows, then See all", 5, ContinueList.fits(500, row, more, 9));
        assertEquals("never under one", 1, ContinueList.fits(60, row, more, 4));
        assertEquals("not laid out yet", 3, ContinueList.fits(-1, row, more, 6));
        assertEquals(0, ContinueList.fits(500, row, more, 0));
    }

    @Test public void stillsFillTheSlotSquaresAndPostersSitWhole() {
        int w = 114, h = 64;
        assertEquals("16:9 still", 114, ContinueList.coverWidth(w, h, 1920, 1080));
        assertEquals("square audio cover", 64, ContinueList.coverWidth(w, h, 600, 600));
        assertEquals("2:3 poster", 44, ContinueList.coverWidth(w, h, 680, 1000));
        assertEquals("wider than the slot: cropped to it", 114, ContinueList.coverWidth(w, h, 2390, 1000));
        assertEquals("not loaded: the slot", 114, ContinueList.coverWidth(w, h, 0, 0));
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
