package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.*;

import java.util.ArrayList;
import java.util.List;

import org.junit.Test;

/** Phone 385 and 2026-12-16: the notice goes on a swipe and on its time, one at a time, sits under the top bar (never where a thumb presses), and lets touches through. */
public class NoticeRulesTest {
    private static final float D = 3f;

    @Test public void aSwipeSidewaysOrUpDismissesIt() {
        assertTrue("sideways right", NoticeRules.dismisses(48 * D, 4, 0, 0, D));
        assertTrue("sideways left", NoticeRules.dismisses(-48 * D, 0, 0, 0, D));
        assertTrue("up", NoticeRules.dismisses(0, -24 * D, 0, 0, D));
        assertTrue("a short fling", NoticeRules.dismisses(20, 2, 1200, 0, D));
        assertTrue("a short fling up", NoticeRules.dismisses(2, -20, 0, -1200, D));
        assertFalse("a nudge springs back", NoticeRules.dismisses(30, 0, 100, 0, D));
        assertFalse("down never", NoticeRules.dismisses(0, 200, 0, 3000, D));
        assertArrayEquals("it never follows down over the screen", new float[] { 0f, 0f }, NoticeRules.follow(5, 100), 0f);
        assertArrayEquals("it follows up", new float[] { 0f, -100f }, NoticeRules.follow(5, -100), 0f);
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

    /** The S24: 1080 wide, a 63 px status bar. Under the 56 dp bar, clear of every control in the bottom half. */
    @Test public void itSitsUnderTheTopBarAwayFromTheThumb() {
        int hostH = 2340, w = 1080, status = 63;
        int[] pill = NoticeRules.place(w, status, 600, D);
        int[] bar = { 0, status, w, status + 168 };
        assertFalse("not over the top bar", NoticeRules.intersects(pill, bar));
        assertEquals("8 dp under the bar", bar[3] + 24, pill[1]);
        int[] nav = { 0, hostH - 240, w, hostH }, transport = { 0, 1950, w, 2130 }, bottomRow = { 0, 2160, w, 2316 };
        for (int[] r : new int[][] { nav, transport, bottomRow }) assertFalse(NoticeRules.intersects(pill, r));
        assertTrue("in the top fifth of the screen", pill[3] < hostH / 5);
        // A host already below the status bar: no inset; a negative one is none.
        assertEquals(168 + 24, NoticeRules.place(w, 0, 600, D)[1]);
        assertEquals(168 + 24, NoticeRules.place(w, -10, 600, D)[1]);
        // A one-line pill: 40 dp, centred, never the full width.
        assertEquals(120, pill[3] - pill[1]);
        assertEquals(w - pill[2], pill[0]);
        assertTrue(NoticeRules.place(w, status, 5000, D)[0] >= 48);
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

    /**
     * Owner, 2026-12-16: "a single source of truth for the toast placement. It should be on the top." Android's toast
     * sits over the bottom, where a thumb presses, and cannot be moved, so the app never uses it: every line goes through
     * Notice.say or Notice.show, placed only by NoticeRules. The car's own toast (CarToast) is the car's, not the phone's.
     */
    @Test public void noScreenUsesAndroidsToastOrPlacesANotice() throws Exception {
        // The repository: the platform's own modules and every owner's android/ folder.
        java.nio.file.Path root = java.nio.file.Paths.get("../../..").toAbsolutePath().normalize();
        List<String> found = new ArrayList<>();
        int features = 0;
        for (String tree : new String[] { "__platforms/android", "__capabilities", "__app_modules" })
        try (java.util.stream.Stream<java.nio.file.Path> all = java.nio.file.Files.walk(root.resolve(tree))) {
            for (java.nio.file.Path f : (Iterable<java.nio.file.Path>) all::iterator) {
                String path = f.toString();
                if (!path.endsWith(".java") || path.contains("/build/") || path.contains("/src/test/")) continue;
                if (!tree.equals("__platforms/android") && !path.contains("/android/")) continue;
                if (path.contains("/cap/")) features++;
                String src = new String(java.nio.file.Files.readAllBytes(f), java.nio.charset.StandardCharsets.UTF_8);
                for (String banned : new String[] { "Toast.makeText", "noticeClearance", "Notice.keepClear" }) {
                    int at = src.indexOf(banned);
                    while (at >= 0) {
                        boolean car = banned.equals("Toast.makeText") && at >= 3 && src.startsWith("Car", at - 3);
                        if (!car) found.add(root.relativize(f) + ": " + banned);
                        at = src.indexOf(banned, at + 1);
                    }
                }
            }
        }
        assertTrue("the features' sources were read", features > 100);
        assertTrue("say it with Notice.say (placed by NoticeRules, under the top bar): " + found, found.isEmpty());
    }
}
