package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** Phone 387: about 380 px of nothing between "Home Alone / 1990" and the bar. The info block fills it. */
public class TitleInfoTest {
    private static final int ROW = 84, UP = 144, LINE = 60;   // px at 3x: 28 dp, 48 dp, 20 dp lines

    private static JSONObject film() throws Exception {
        return new JSONObject().put("kind", "movie").put("summary", "Kevin is left behind.  When burglars come,\\n he is ready.")
                .put("art", "https://home.example/art/1.jpg").put("director", "A Director")
                .put("cast", new JSONArray().put("One Actor").put("Two Actor").put("Three Actor"));
    }

    @Test public void aFilm() throws Exception {
        TitleInfo i = TitleInfo.of(film(), false, "plex:101", "");
        assertEquals(TitleInfo.Kind.MOVIE, i.kind);
        assertEquals("https://home.example/art/1.jpg", i.poster);
        assertEquals("Kevin is left behind. When burglars come,\\n he is ready.", i.description);
        assertEquals("Directed by A Director · One Actor, Two Actor, Three Actor", i.credits);
        assertEquals("", i.upNext);
        assertEquals("", i.meta);
    }

    @Test public void anEpisode() throws Exception {
        String next = TitleInfo.upNext(3, "Forest Cabin Fireplace");
        assertEquals("Up next · E3 Forest Cabin Fireplace", next);
        assertEquals("Up next · Forest Cabin Fireplace", TitleInfo.upNext(0, "Forest Cabin Fireplace"));
        assertEquals("", TitleInfo.upNext(3, " "));
        TitleInfo i = TitleInfo.of(new JSONObject().put("kind", "episode").put("summary", "A log fire."), true, "plex:663035", next);
        assertEquals(TitleInfo.Kind.EPISODE, i.kind);
        assertEquals("A log fire.", i.description);
        assertEquals(next, i.upNext);
        assertEquals("no poster for an episode: its still is the video", "", i.poster);
    }

    @Test public void aClip() throws Exception {
        TitleInfo i = TitleInfo.of(new JSONObject().put("channel", "A Channel").put("uploaded", "2021-03-03").put("summary", "How to."), false, "youtube:abc", "");
        assertEquals(TitleInfo.Kind.CLIP, i.kind);
        assertEquals("A Channel · Mar 3, 2021", i.meta);
        assertEquals("How to.", i.description);
        assertEquals("youtube by its id alone", TitleInfo.Kind.CLIP, TitleInfo.of(null, false, "youtube:abc", "").kind);
        assertEquals("", TitleInfo.day("someday"));
    }

    @Test public void littleToSayTakesNoRoom() throws Exception {
        TitleInfo nothing = TitleInfo.of(new JSONObject().put("kind", "movie").put("year", "1990"), false, "plex:101", "");
        assertTrue(nothing.empty());
        assertFalse(TitleInfo.fit(nothing, 1140, ROW, UP, LINE).any());
        assertFalse("before the about lands", TitleInfo.fit(TitleInfo.of(null, false, "plex:101", ""), 1140, ROW, UP, LINE).any());
        assertFalse("no room", TitleInfo.fit(TitleInfo.of(film(), false, "plex:101", ""), 0, ROW, UP, LINE).any());
        // A film's poster is required: with nothing else to say it still shows.
        TitleInfo posterOnly = TitleInfo.of(new JSONObject().put("art", "https://home.example/a.jpg"), false, "plex:101", "");
        assertTrue(TitleInfo.fit(posterOnly, 1140, ROW, UP, LINE).poster());
    }

    @Test public void theDescriptionTakesTheLinesThatFitTheMeasuredRoom() throws Exception {
        TitleInfo f = TitleInfo.of(film(), false, "plex:101", "");
        // ~380 dp at 3x: credits one row, then the lines that fit, capped.
        TitleInfo.Fit big = TitleInfo.fit(f, 1140, ROW, UP, LINE);
        assertTrue(big.credits);
        assertTrue(big.poster());
        assertEquals(TitleInfo.MAX_LINES, big.lines);
        TitleInfo.Fit mid = TitleInfo.fit(f, ROW + 4 * LINE + 10, ROW, UP, LINE);
        assertEquals(4, mid.lines);
        TitleInfo.Fit tight = TitleInfo.fit(f, ROW + LINE + 10, ROW, UP, LINE);
        assertEquals("one line is no description", 0, tight.lines);
        assertFalse("under three lines of room: no poster", tight.poster());
        TitleInfo ep = TitleInfo.of(new JSONObject().put("summary", "A log fire."), true, "plex:1", TitleInfo.upNext(3, "Next"));
        TitleInfo.Fit e = TitleInfo.fit(ep, UP + 3 * LINE, ROW, UP, LINE);
        assertTrue(e.upNext);
        assertEquals(3, e.lines);
    }

    /**
     * Phone 387, the owner: "Home Alone was missing the poster too." About 380 px of room: the poster stands beside the
     * description, 2:3 and the block's full height, and the words take every line that fits beside it.
     */
    @Test public void aFilmWithAbout380PxOfRoomShowsItsPoster() throws Exception {
        TitleInfo f = TitleInfo.of(film(), false, "plex:101", "");
        TitleInfo.Fit fit = TitleInfo.fit(f, 380, ROW, UP, LINE);
        assertTrue(fit.poster());
        assertEquals("the block's full height", 380, fit.posterPx);
        assertTrue(fit.credits);
        assertEquals("every line that fits beside it", (380 - ROW) / LINE, fit.lines);
        TitleInfo noCredits = TitleInfo.of(new JSONObject().put("summary", "Kevin is left behind.").put("art", "https://home.example/a.jpg"), false, "plex:101", "");
        TitleInfo.Fit three = TitleInfo.fit(noCredits, 3 * LINE, ROW, UP, LINE);
        assertTrue("three lines of room are enough", three.poster());
        assertFalse("under that it goes", TitleInfo.fit(noCredits, 3 * LINE - 1, ROW, UP, LINE).poster());
        assertFalse("an episode has none", TitleInfo.fit(TitleInfo.of(film(), true, "plex:1", ""), 380, ROW, UP, LINE).poster());
    }

    /** A Plex film's about with no art still has its poster: the playing item's artwork, the browse page's thumbnail. */
    @Test public void thePosterReachesNowPlaying() throws Exception {
        JSONObject noArt = new JSONObject().put("summary", "Kevin is left behind.");
        assertEquals("https://home.example/thumb/655107", TitleInfo.of(noArt, false, "plex:655107", "", "https://home.example/thumb/655107").poster);
        assertEquals("https://home.example/art/1.jpg", TitleInfo.of(film(), false, "plex:101", "", "https://home.example/thumb/1").poster);
        String src = new String(Files.readAllBytes(Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")), StandardCharsets.UTF_8);
        int fit = src.indexOf("private void fitInfo(boolean on)");
        String fitBody = src.substring(fit, src.indexOf("\n    }\n", fit));
        assertTrue("the item's artwork is passed", fitBody.contains("artworkUri"));
    }

    /** The bar stays anchored at the bottom: the leftover's height is its weight's, and the block reads it, never sets it. */
    @Test public void theBarStaysAtTheBottom() throws Exception {
        String src = new String(Files.readAllBytes(Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")), StandardCharsets.UTF_8);
        int at = src.indexOf("private void placeLeftover()");
        String body = src.substring(at, src.indexOf("\n    }\n", at));
        assertTrue(body.contains("deck.setLayoutParams(under ? new LinearLayout.LayoutParams(-1, 0, 1)"));
        assertTrue(body.contains("leftoverBelow.setLayoutParams(under ? new LinearLayout.LayoutParams(-1, 0, 1)"));
        int fit = src.indexOf("private void fitInfo(boolean on)");
        String fitBody = src.substring(fit, src.indexOf("\n    }\n", fit));
        assertTrue("measured room", fitBody.contains("infoBlock.fit(leftoverBelow.getHeight() - status.getLineHeight()"));
        assertFalse("never sizes the leftover", fitBody.contains("setLayoutParams"));
        assertTrue("a film or an episode, one column", NowPlayingFrame.informs(NowPlayingFrame.Face.MOVIE, true));
        assertFalse("music keeps its stack", NowPlayingFrame.informs(NowPlayingFrame.Face.MUSIC, true));
        assertFalse("two panes or landscape: unchanged", NowPlayingFrame.informs(NowPlayingFrame.Face.MOVIE, false));
    }
}
