package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.*;

import org.junit.Before;
import org.junit.Test;

/** Phone 382: two rails, this phone's then a screen's; the screen's Now playing collapses into the screen's rail. */
public class MiniBoundsTest {
    /** A rail at {@code top} on a 1080-wide screen, 198 px tall: bar, cover, title. */
    static int[] rail(int top) {
        return new int[] { 0, top, 1080, top + 198, 36, top + 30, 168, top + 162, 204, top + 36, 756, top + 102 };
    }

    static final int[] PHONE = rail(1650), SCREEN = rail(1848);

    @Before public void fresh() { MiniBounds.clear(); }

    @Test public void eachTargetGetsItsOwnRailWhicheverRecordedLast() {
        MiniBounds.record("local", PHONE, 0xff112233);
        MiniBounds.record("livingroom-tv", SCREEN, 0xff445566);
        // The phone's rail records again after the screen's (a layout pass): the screen still gets its own.
        MiniBounds.record("local", PHONE, 0xff112233);
        assertArrayEquals("the second rail, not the phone's", SCREEN, MiniBounds.of("livingroom-tv"));
        assertArrayEquals(PHONE, MiniBounds.of("local"));
        assertEquals(0xff445566, MiniBounds.fill("livingroom-tv", 0));
        assertEquals(7, MiniBounds.fill("office-tv", 7));
    }

    @Test public void aRailThatMovedIsReadWhereItIsNow() {
        MiniBounds.record("livingroom-tv", rail(1650), 0);
        // The phone's rail came in above it: the stack pushed it down, and the window's layout pass records it again.
        MiniBounds.record("local", PHONE, 0);
        MiniBounds.record("livingroom-tv", SCREEN, 0);
        assertArrayEquals(SCREEN, MiniBounds.of("livingroom-tv"));
    }

    @Test public void onlyATargetWithNoRailFallsBackToTheLastOne() {
        assertNull(MiniBounds.of("livingroom-tv"));
        MiniBounds.record("local", PHONE, 0);
        assertArrayEquals(PHONE, MiniBounds.of("office-tv"));
        MiniBounds.record("local", null, 0);
        MiniBounds.record("", SCREEN, 0);
        assertArrayEquals("nothing half-recorded", PHONE, MiniBounds.of("office-tv"));
    }

    @Test public void aCopyNeverTheStore() {
        MiniBounds.record("local", PHONE, 0);
        MiniBounds.of("local")[1] = -1;
        assertEquals(1650, MiniBounds.of("local")[1]);
    }

    /** A tap grows Now playing out of the tapped rail, measured at the tap; every layout pass of the window records. */
    @Test public void theTappedRailIsMeasuredAtTheTap() throws Exception {
        String src = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/shellkit/MiniPlayerRail.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(src.contains("int[] from = compact ? null : MiniBounds.measure(bar, cover, title);"));
        assertTrue(src.contains(".putExtra(MiniPlayer.EXTRA_FROM_MINI, from)"));
        assertTrue(src.contains("addOnGlobalLayoutListener(laidOut)"));
        // Phone 384: a tap hides the rail's title at once (Now playing grows with only the art); start brings it back.
        int open = src.indexOf("int[] from = compact ? null");
        assertTrue(src.indexOf("title.setAlpha(0f);", open) > open);
        assertTrue(src.contains("showTitle.run();"));
    }
}
