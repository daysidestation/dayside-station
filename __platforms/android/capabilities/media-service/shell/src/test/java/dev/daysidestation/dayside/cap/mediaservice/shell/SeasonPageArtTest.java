package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

import org.json.JSONObject;
import org.junit.Test;

/**
 * Phone 390, Silly Symphony's season page: every episode row an empty box, no description, and "Season 1"
 * before the show's name.
 */
public class SeasonPageArtTest {
    private static String src(String file) throws Exception {
        return new String(Files.readAllBytes(Paths.get("src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/" + file)),
                StandardCharsets.UTF_8);
    }

    @Test public void aPosterInAStillSlotIsFittedWhole() {
        assertTrue("the show's 680 x 1000 poster", EpisodeRow.portrait(680, 1000));
        assertFalse("a still", EpisodeRow.portrait(1280, 720));
        assertFalse("a square cover is cropped as a still is", EpisodeRow.portrait(512, 512));
        assertFalse("not yet decoded", EpisodeRow.portrait(0, 0));
    }

    @Test public void bothListsDrawTheStillByTheSlotsRule() throws Exception {
        String browse = src("BrowseActivity.java");
        assertTrue(browse.contains("else loadStill(thumb, n.optString(\"artUrl\", \"\"));"));
        assertTrue("a missing still takes the page's cover", browse.contains("countRowArt(\"missing\""));
        assertTrue(src("QueueStage.java").contains("if (still) EpisodeRow.show(into, b);"));
        String row = src("EpisodeRow.java");
        assertTrue(row.contains("ImageView.ScaleType.FIT_CENTER : ImageView.ScaleType.CENTER_CROP"));
    }

    @Test public void eachRowIsCountedOncePerKind() {
        RowArt art = new RowArt();
        art.add("portrait", "u1");
        art.add("portrait", "u2");
        art.add("portrait", "u1");   // the page redrawn
        art.add("missing", "row@3");
        assertEquals(Integer.valueOf(2), art.counts().get("portrait"));
        assertEquals(Integer.valueOf(1), art.counts().get("missing"));
        assertNull(art.counts().get("shared"));
    }

    @Test public void theSeasonsDescriptionElseTheShows() throws Exception {
        JSONObject show = new JSONObject().put("summary", "Silly Symphony is a series of 75 animated musical short films.");
        assertEquals(show.getString("summary"), ItemPage.summary(new JSONObject().put("summary", "  "), show));
        assertEquals("Its own", ItemPage.summary(new JSONObject().put("summary", "Its own"), show));
        assertEquals("", ItemPage.summary(new JSONObject(), null));
        assertEquals(show.getString("summary"), ItemPage.summary(null, show));
        assertTrue("every summary site reads the page's", src("BrowseActivity.java").contains("final String summary = pageSummary();"));
    }

    @Test public void theKeptShowTitlesTheSeasonOnItsFirstDraw() throws Exception {
        long now = 1_000_000_000L;
        String stored = OneSeason.keepShow("Silly Symphony", "plex:452894", "/art", now);
        JSONObject k = OneSeason.keptShow(stored, now + 60_000);
        assertEquals("Silly Symphony", k.getString("show"));
        assertEquals("plex:452894", k.getString("showId"));
        assertNull("too old", OneSeason.keptShow(stored, now + OneSeason.KEEP_MS));
        assertNull(OneSeason.keptShow(OneSeason.keepShow(" ", "x", "", now), now));
        assertNull(OneSeason.keptShow("not json", now));
        String browse = src("BrowseActivity.java");
        int create = browse.indexOf("protected void onCreate(Bundle saved)");
        int known = browse.indexOf("knownShow();", create), drawn = browse.indexOf("page = new LinearLayout(this);", create);
        assertTrue("the title is settled before the page is built", known > create && known < drawn);
        assertTrue("an unknown one is held", browse.contains("if (titleHeld) name.setVisibility(View.INVISIBLE);"));
    }
}
