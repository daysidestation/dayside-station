package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.*;

import java.util.ArrayList;
import java.util.List;

import org.junit.Test;

/** Phone 385: the notice goes on a swipe and on its time, one at a time, never over the controls, and lets touches through. */
public class NoticeRulesTest {
    private static final float D = 3f;

    @Test public void aSwipeSidewaysOrDownDismissesIt() {
        assertTrue("sideways right", NoticeRules.dismisses(48 * D, 4, 0, 0, D));
        assertTrue("sideways left", NoticeRules.dismisses(-48 * D, 0, 0, 0, D));
        assertTrue("down", NoticeRules.dismisses(0, 24 * D, 0, 0, D));
        assertTrue("a short fling", NoticeRules.dismisses(20, 2, 1200, 0, D));
        assertTrue("a short fling down", NoticeRules.dismisses(2, 20, 0, 1200, D));
        assertFalse("a nudge springs back", NoticeRules.dismisses(30, 0, 100, 0, D));
        assertFalse("up never", NoticeRules.dismisses(0, -200, 0, -3000, D));
        assertArrayEquals("it never follows up over the screen", new float[] { 0f, 0f }, NoticeRules.follow(5, -100), 0f);
    }

    @Test public void theSwipeEndsItOnceSayingHow() {
        List<String> ends = new ArrayList<>();
        NoticeRules.Slot slot = new NoticeRules.Slot((id, how) -> ends.add(id + ":" + how.word()));
        long a = slot.show(0);
        assertTrue(slot.end(a, NoticeRules.How.SWIPE));
        assertFalse("its Undo after the swipe is nothing", slot.end(a, NoticeRules.How.UNDO));
        assertFalse("nor its timer", slot.tick(NoticeRules.SHOW_MS));
        assertEquals(List.of(a + ":swipe"), ends);
    }

    @Test public void itsTimeEndsIt() {
        List<String> ends = new ArrayList<>();
        NoticeRules.Slot slot = new NoticeRules.Slot((id, how) -> ends.add(how.word()));
        assertEquals("about 4 s", 4000, NoticeRules.SHOW_MS);
        slot.show(1000);
        assertFalse(slot.tick(1000 + NoticeRules.SHOW_MS - 1));
        assertTrue(slot.tick(1000 + NoticeRules.SHOW_MS));
        assertEquals(-1, slot.showing());
        assertEquals(List.of("timeout"), ends);
    }

    @Test public void oneAtATime() {
        List<String> ends = new ArrayList<>();
        NoticeRules.Slot slot = new NoticeRules.Slot((id, how) -> ends.add(id + ":" + how.word()));
        long a = slot.show(0), b = slot.show(10);
        assertEquals(b, slot.showing());
        assertEquals(List.of(a + ":replaced"), ends);
        assertFalse("the old one's timer is nothing", slot.end(a, NoticeRules.How.TIMEOUT));
        assertTrue(slot.end(b, NoticeRules.How.NAV));
    }

    /** The S24's home: 1080 x 2340 host, two rails (66 dp each) over the bottom nav (80 dp). */
    @Test public void itNeverCoversTheRailsOrTheNav() {
        int hostH = 2154, w = 1080;
        int[] nav = { 0, hostH - 240, w, hostH };
        int[] phoneRail = { 0, nav[1] - 396, w, nav[1] - 198 }, screenRail = { 0, nav[1] - 198, w, nav[1] };
        int top = NoticeRules.keepClearTop(hostH, screenRail[1], phoneRail[1], nav[1]);
        int[] pill = NoticeRules.place(w, top, 600, D);
        for (int[] r : new int[][] { nav, phoneRail, screenRail }) assertFalse(NoticeRules.intersects(pill, r));
        assertEquals("just above the top rail", phoneRail[1] - 24, pill[3]);
        // No rails: just above the nav.
        int[] alone = NoticeRules.place(w, NoticeRules.keepClearTop(hostH, nav[1]), 600, D);
        assertFalse(NoticeRules.intersects(alone, nav));
        assertEquals(nav[1] - 24, alone[3]);
        // A one-line pill: 40 dp, centred, never the full width.
        assertEquals(120, pill[3] - pill[1]);
        assertEquals(w - pill[2], pill[0]);
        assertTrue(NoticeRules.place(w, top, 5000, D)[0] >= 48);
    }

    /** Now playing: the deck (title, bar, transport, the bottom row queue · 1× · Move) is its anchor's clearance. */
    @Test public void itNeverCoversNowPlayingsControls() {
        int hostH = 2340, w = 1080;
        int[] deck = { 0, 1380, w, hostH }, transport = { 0, 1950, w, 2130 }, bottomRow = { 0, 2160, w, 2316 };
        int[] pill = NoticeRules.place(w, NoticeRules.keepClearTop(hostH, hostH - (hostH - deck[1])), 600, D);
        for (int[] r : new int[][] { deck, transport, bottomRow }) assertFalse(NoticeRules.intersects(pill, r));
        assertTrue("views not shown are ignored", NoticeRules.keepClearTop(hostH, 0, -5, 9999) == hostH);
    }

    @Test public void aTouchOutsideItPassesThrough() throws Exception {
        int[] pill = { 240, 1700, 840, 1820 };
        assertTrue(NoticeRules.on(pill, 500, 1750));
        assertFalse("the transport beside it", NoticeRules.on(pill, 100, 1750));
        assertFalse(NoticeRules.on(pill, 500, 1900));
        // The window's touches always go on to the screen (the wrapper only watches), and the pill wraps its words.
        String src = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/shellkit/Notice.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(src.contains("try { return method.invoke(through, args); }"));
        assertTrue(src.contains("new FrameLayout.LayoutParams(-2, Math.round(NoticeRules.HEIGHT_DP * d)"));
        assertFalse("no full-width catcher", src.contains("LayoutParams(-1, -1"));
    }
}
