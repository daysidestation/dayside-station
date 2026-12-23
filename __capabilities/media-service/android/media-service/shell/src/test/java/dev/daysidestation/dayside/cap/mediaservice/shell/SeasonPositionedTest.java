package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

import org.junit.Test;

/**
 * Phone 388: a season opened from Continue watching drew at its top, then the scroll to the begun episode moved it
 * (browse.layout-shift "armed row" -97 dp). ux-standard §2.7: the list stays INVISIBLE until it is positioned, and
 * every way the hold ends shows it, so its first visible frame is where it stays.
 */
public class SeasonPositionedTest {
    private static String browse() throws Exception {
        return new String(Files.readAllBytes(Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/BrowseActivity.java")), StandardCharsets.UTF_8);
    }

    private static String body(String src, String signature) {
        int at = src.indexOf(signature);
        assertTrue(signature, at >= 0);
        return src.substring(at, src.indexOf("\n    }\n", at));
    }

    @Test public void aSeasonIsHiddenUntilItsListIsPositioned() throws Exception {
        String src = browse();
        String hold = body(src, "private void holdUntilPositioned()");
        assertTrue("a video season page only", hold.contains("\"season\".equals(kind)") && hold.contains("video()") && hold.contains("detail()"));
        assertTrue(hold.contains("scroller.setVisibility(View.INVISIBLE)"));
        assertTrue("never hidden for long", hold.contains("revealPositioned(\"deadline\"), POSITION_MAX_MS"));
        assertTrue(BrowseActivity.POSITION_MAX_MS <= 1000);
        int built = src.indexOf("scroller = new ScrollView(this);");
        assertTrue("held from the page's first frame", src.indexOf("holdUntilPositioned();", built) > built);
    }

    @Test public void everyEndOfTheHoldShowsTheList() throws Exception {
        String src = browse();
        String place = body(src, "private void placeFocus()");
        int scroll = place.indexOf("scroller.scrollTo(0, y)");
        int reveal = place.indexOf("revealPositioned(");
        assertTrue("shown after the scroll, in the same layout", scroll >= 0 && reveal > scroll);
        assertTrue("the hold stopping shows it", body(src, "private void stopFocus(String why)").contains("revealPositioned("));
        assertTrue("no row to place shows it", src.contains("showFocus(); if (focusLayout == null) revealPositioned(\"no-focus\"); }"));
        assertTrue(body(src, "private void revealPositioned(String why)").contains("scroller.setVisibility(View.VISIBLE)"));
    }

    /** browse.one-season {showId, seasons, retitled, from}: every look is traceable in the log store. */
    @Test public void theOneSeasonLookIsLogged() throws Exception {
        String src = browse();
        String learn = body(src, "private void learnOnlySeason(JSONObject a)");
        assertTrue(learn.contains("oneSeasonEvent(showId, -1, false, \"no-show\")"));
        // A cached about with no show must not end the look: the fresh about (now naming it) asks.
        String noShow = learn.substring(learn.indexOf("if (showId.isEmpty()"), learn.indexOf("seasonAsked = true;"));
        assertFalse("the no-show branch does not mark the look done", noShow.contains("seasonAsked = true"));
        assertTrue(learn.contains("oneSeasonEvent(showId, seasons, stands,"));
        String ev = body(src, "private void oneSeasonEvent(");
        for (String k : new String[] { "\"showId\"", "\"seasons\"", "\"retitled\"", "\"from\"" }) assertTrue(k, ev.contains(k));
        assertTrue(ev.contains("\"browse.one-season\""));
    }
}
