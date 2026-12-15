package dev.daylightstation.daylight.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

import org.junit.Test;

/** Phone 387: "Ambient" twice, small in the bar and big beside the cover. The bar's title waits for the big one to go. */
public class CollapsingTitleTest {
    @Test public void theBarShowsNoTitleWhileTheBigOneIsOnScreen() {
        // Content starts under the bar at y = 200.
        assertFalse("the big title fully on screen", CollapsingTitle.barShows(true, 600, 200));
        assertFalse("partly under the bar: still on screen", CollapsingTitle.barShows(true, 201, 200));
        assertTrue("scrolled off", CollapsingTitle.barShows(true, 200, 200));
        assertTrue(CollapsingTitle.barShows(true, -40, 200));
        assertTrue("a page without a big title keeps its bar title", CollapsingTitle.barShows(false, 0, 200));
    }

    @Test public void everyBigTitleIsWired() throws Exception {
        String browse = new String(Files.readAllBytes(Paths.get(
                "src/main/java/dev/daylightstation/daylight/cap/mediaservice/shell/BrowseActivity.java")), StandardCharsets.UTF_8);
        // Every page title drawn big registers itself (the item page and the season/show panel).
        int big = browse.split("TextView name = sp\\(t.text\\(this, title, Type.TITLE", -1).length - 1;
        int wired = browse.split("framePart\\(\"title\", name\\);\\n        bigTitle\\(name\\);", -1).length - 1;
        assertEquals(big, wired);
        assertTrue(big >= 2);
        // Both scrollers drive it. It is never blank: beside the big title it names where Back goes
        // (muted), then takes the page's own title; with nowhere named to go back to it starts hidden.
        assertTrue(browse.contains("nextPageIfNear(); collapseTitle(); if (y < oy) earlierPageIfNear(y); });"));
        assertTrue(browse.contains("panel.setOnScrollChangeListener((v, x, y, ox, oy) -> collapseTitle());"));
        assertTrue(browse.contains("barTitleLook(back.isEmpty(), back);"));
        assertTrue(browse.contains("barCourse.setAlpha(back.isEmpty() ? 0f : 1f);"));
        assertTrue(browse.contains("barCourse.setText(own ? title : back);"));
        // The bar never says the course beside the big title any more.
        assertFalse(browse.contains("barCourse.setText(course)"));
    }
}
