package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.util.Arrays;
import java.util.Collections;

import org.junit.Test;

/** Now playing's stage check (StageWatch): what is a conflict, when it is logged, and who asked. */
public class StageWatchTest {
    @Test public void oneViewOrTheLyricsWithTheirCoverIsNoConflict() {
        assertFalse(StageWatch.conflicts(Collections.emptyList()));
        assertFalse(StageWatch.conflicts(Collections.singletonList("startBox")));
        assertFalse(StageWatch.conflicts(Arrays.asList("lyricsCover", "lyricsView")));
        assertTrue(StageWatch.conflicts(Arrays.asList("artFrame", "startBox")));
        assertTrue(StageWatch.conflicts(Arrays.asList("lyricsCover", "lyricsView", "startBox")));
        assertTrue(StageWatch.conflicts(Arrays.asList("queueBox", "startBox")));
    }

    @Test public void aConflictIsLoggedOnTheSecondCheckInARowOnlyOnceAndNotMoreThanOncePer10s() {
        StageWatch w = new StageWatch();
        assertFalse("a crossfade is seen once, never logged", w.reportConflict("artFrame,startBox@tv", 0));
        assertTrue(w.reportConflict("artFrame,startBox@tv", 500));
        assertFalse("the same combination again", w.reportConflict("artFrame,startBox@tv", 30_000));
        w.reportConflict("queueBox,startBox@tv", 31_000);
        assertTrue(w.reportConflict("queueBox,startBox@tv", 31_500));
        w.reportConflict("lyricsView,startBox@tv", 32_000);
        assertFalse("within 10 s of the last", w.reportConflict("lyricsView,startBox@tv", 32_500));
    }

    @Test public void aClearCheckBetweenStartsTheCountAgain() {
        StageWatch w = new StageWatch();
        w.reportConflict("a,b@x", 0);
        w.clear();
        assertFalse(w.reportConflict("a,b@x", 500));
        assertTrue(w.reportConflict("a,b@x", 1000));
    }

    @Test public void anOverflowIsLoggedOncePerViewAndTarget() {
        StageWatch w = new StageWatch();
        assertTrue(w.reportOverflow("startBox@tv", 0));
        assertFalse(w.reportOverflow("startBox@tv", 60_000));
        assertFalse("rate limit", w.reportOverflow("queueBox@tv", 5_000));
        assertTrue(w.reportOverflow("queueBox@tv", 20_000));
    }

    @Test public void overflowIsTheFurthestSide() {
        int[] allowed = { -24, 0, 1008, 845 };
        assertEquals(0, StageWatch.overflow(new int[] { -24, 0, 1008, 845 }, allowed));
        assertEquals("", StageWatch.side(new int[] { 0, 0, 100, 100 }, allowed));
        // The idle panel of 2026-12-07: its list drawn about 1000 px below the stage.
        int[] list = { -24, 0, 1008, 1931 };
        assertEquals(1086, StageWatch.overflow(list, allowed));
        assertEquals("bottom", StageWatch.side(list, allowed));
        assertEquals(10, StageWatch.overflow(new int[] { -34, 0, 1008, 845 }, allowed));
        assertEquals("left", StageWatch.side(new int[] { -34, 0, 1008, 845 }, allowed));
    }

    @Test public void theRingKeepsTheLastEightChangesWithTheirCallers() {
        StageWatch w = new StageWatch();
        for (int i = 0; i < 10; i++) w.note("v" + i, i % 2 == 0, i, "NowPlayingActivity.showStart:1");
        String[] lines = w.recent().split("\n");
        assertEquals(StageWatch.RING, lines.length);
        assertEquals("2 v2 show < NowPlayingActivity.showStart:1", lines[0]);
        assertEquals("9 v9 hide < NowPlayingActivity.showStart:1", lines[7]);
    }

    @Test public void framesAreTheAppsOwnTrimmedAndSkipTheFade() {
        StackTraceElement[] stack = {
                new StackTraceElement("dev.daysidestation.dayside.cap.mediaservice.shell.StageWatch", "changed", "StageWatch.java", 10),
                new StackTraceElement("dev.daysidestation.dayside.cap.mediaservice.shell.NowPlayingActivity", "crossfade", "N.java", 20),
                new StackTraceElement("dev.daysidestation.dayside.cap.mediaservice.shell.NowPlayingActivity", "applyStage", "N.java", 30),
                new StackTraceElement("android.view.View", "post", "View.java", 40),
                new StackTraceElement("dev.daysidestation.dayside.cap.mediaservice.shell.NowPlayingActivity", "showStart", "N.java", 50),
        };
        assertEquals("NowPlayingActivity.applyStage:30 < NowPlayingActivity.showStart:50", StageWatch.frames(stack, 6));
        assertEquals("NowPlayingActivity.applyStage:30", StageWatch.frames(stack, 1));
    }
}
