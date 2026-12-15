package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

import org.junit.Test;

/** Phones 381 to 384, minimize/maximize: the card's geometry, the text that never travels, release and symmetry. */
public class MiniMorphTest {
    private static final MiniMorph.Direction DOWN = MiniMorph.Direction.MINIMIZE, UP = MiniMorph.Direction.MAXIMIZE;
    // A 1080 x 2340 window; the cover 1000 square under the header (music) or a 16:9 video stage; the bar at the bottom.
    private static final MiniMorph.Box PAGE = new MiniMorph.Box(0, 0, 1080, 2340);
    private static final MiniMorph.Box COVER = new MiniMorph.Box(40, 200, 1040, 1200);
    private static final MiniMorph.Box VIDEO = new MiniMorph.Box(0, 190, 1080, 798);
    private static final int[] BAR = MiniMorph.estimatedBar(1080, 2340, 3f);
    private static final MiniMorph M = morph(COVER, BAR);

    private static MiniMorph morph(MiniMorph.Box cover, int[] bar) {
        return new MiniMorph(cover, MiniMorph.Box.of(bar, 4), PAGE, MiniMorph.Box.of(bar, 0), 0, 24, 0, 72);
    }

    @Test public void theEstimatedBarIsWhereTheRailDrawsIt() {
        assertEquals("66 dp tall at the bottom", 2340 - 198, BAR[1]);
        assertEquals(2340, BAR[3]);
        assertEquals("the cover 12 dp in", 36, BAR[4]);
        assertEquals("44 dp square", 132, BAR[6] - BAR[4]);
        assertEquals(132, BAR[7] - BAR[5]);
    }

    @Test public void atZeroItIsTheFullPlayer() {
        for (MiniMorph.Direction way : MiniMorph.Direction.values()) {
            MiniMorph.Frame f = M.at(0f, way);
            assertTrue(f.cover.near(COVER, 0.01f));
            assertTrue(f.page.near(PAGE, 0.01f));
            assertEquals(1f, f.content, 0f);
            assertEquals(1f, f.reveal, 0f);
            assertEquals(0f, f.miniTitle, 0f);
            assertEquals(0f, f.pageCorner, 0f);
        }
    }

    @Test public void halfwayItIsOnlyTheCardAndTheArt() {
        MiniMorph.Frame f = M.at(0.5f, DOWN);
        MiniMorph.Box bar = MiniMorph.Box.of(BAR, 0), cover = MiniMorph.Box.of(BAR, 4);
        assertEquals((COVER.l + cover.l) / 2, f.cover.l, 0.01f);
        assertEquals((COVER.t + cover.t) / 2, f.cover.t, 0.01f);
        assertEquals((COVER.width() + cover.width()) / 2, f.cover.width(), 0.01f);
        assertEquals((PAGE.t + bar.t) / 2, f.page.t, 0.01f);
        assertEquals("the bottom stays at the bottom", 2340f, f.page.b, 0.01f);
        assertEquals("no text halfway", 0f, f.content, 0f);
        assertEquals(0f, f.miniTitle, 0f);
        assertEquals("the card and the art still show: the screen is never empty", 1f, f.reveal, 0f);
        assertEquals("the corners round most halfway", 72f, f.pageCorner, 0.01f);
        assertEquals(12f, f.coverCorner, 0.01f);
        assertEquals(0.5f, f.fill, 0.0001f);
    }

    @Test public void atOneItIsTheMiniBarAndRevealsTheRealOne() {
        MiniMorph.Frame f = M.at(1f, DOWN);
        assertTrue(f.cover.toString(), f.cover.near(MiniMorph.Box.of(BAR, 4), 0.01f));
        assertTrue(f.page.near(MiniMorph.Box.of(BAR, 0), 0.01f));
        assertEquals(0f, f.content, 0f);
        assertEquals("faded to the real bar beneath, in the same place", 0f, f.reveal, 0f);
        assertEquals("its title with it", 1f, f.miniTitle, 0f);
        assertEquals("the bar's corner", 0f, f.pageCorner, 0.01f);
        assertEquals(24f, f.coverCorner, 0.01f);
        assertEquals("clamped", 0f, M.at(1.7f, DOWN).reveal, 0f);
        assertTrue(M.at(-1f, DOWN).page.near(PAGE, 0.01f));
    }

    /** Phone 384, the owner: "ghost floater text that float up then vanish". No text travels; fades happen in place. */
    @Test public void theTextFadesInPlace() {
        assertEquals("minimize: gone over the first 15 %", 0f, M.at(MiniMorph.TEXT_GONE_MINIMIZE, DOWN).content, 0f);
        assertEquals(0.5f, M.at(MiniMorph.TEXT_GONE_MINIMIZE / 2, DOWN).content, 0.0001f);
        assertEquals("maximize: back over the last 20 % (progress 0.2 to 0)", 0f, M.at(0.2f, UP).content, 0f);
        assertEquals(0.5f, M.at(0.1f, UP).content, 0.0001f);
        assertEquals("the mini title shows once the card has landed", 0f, M.at(MiniMorph.REVEAL_FROM, DOWN).miniTitle, 0f);
        assertEquals(0.5f, M.at((MiniMorph.REVEAL_FROM + 1f) / 2, DOWN).miniTitle, 0.0001f);
        for (float p = 0f; p <= 1f; p += 0.05f) assertEquals("a tap hid it at once", 0f, M.at(p, UP).miniTitle, 0f);
    }

    /** Never two "Log Fireplace": over 1 % steps, both directions, the cover layout and the video layout. */
    @Test public void neverTwoTitles() {
        for (MiniMorph.Box stage : new MiniMorph.Box[] { COVER, VIDEO }) {
            MiniMorph m = morph(stage, BAR);
            for (MiniMorph.Direction way : MiniMorph.Direction.values())
                for (int i = 0; i <= 100; i++) {
                    MiniMorph.Frame f = m.at(i / 100f, way);
                    assertTrue(way + " at " + i + " %", f.titlesShown() <= 1);
                }
        }
    }

    @Test public void theCardStaysOneObjectUntilTheBar() {
        for (float p = 0f; p < MiniMorph.REVEAL_FROM; p += 0.05f) assertEquals("never an empty frame", 1f, M.at(p, DOWN).reveal, 0f);
        assertEquals(1f, M.at(MiniMorph.REVEAL_FROM, DOWN).reveal, 0.0001f);
        assertEquals(0.5f, M.at((MiniMorph.REVEAL_FROM + 1f) / 2, DOWN).reveal, 0.0001f);
    }

    /** Phone 382: this phone's rail then the Living Room TV's; its Now playing ends on the second rail. */
    @Test public void twoRailsTheScreenRailIsTheTarget() {
        dev.daysidestation.dayside.shellkit.MiniBounds.clear();
        int[] phone = { 0, 1650, 1080, 1848, 36, 1680, 168, 1812, 204, 1686, 756, 1752 };
        int[] screen = { 0, 1848, 1080, 2046, 36, 1878, 168, 2010, 204, 1884, 756, 1950 };
        dev.daysidestation.dayside.shellkit.MiniBounds.record("local", phone, 0);
        dev.daysidestation.dayside.shellkit.MiniBounds.record("livingroom-tv", screen, 0);
        dev.daysidestation.dayside.shellkit.MiniBounds.record("local", phone, 0);
        MiniMorph m = morph(VIDEO, dev.daysidestation.dayside.shellkit.MiniBounds.of("livingroom-tv"));
        MiniMorph.Frame end = m.at(1f, DOWN);
        assertEquals("the tile lands on the second rail's cover", 1878f, end.cover.t, 0f);
        assertEquals(1848f, end.page.t, 0f);
        assertEquals(2046f, end.page.b, 0f);
        assertTrue("tapping it grows from the same bounds", m.at(1f, UP).cover.near(MiniMorph.Box.of(screen, 4), 0f));
        dev.daysidestation.dayside.shellkit.MiniBounds.clear();
    }

    @Test public void theDragFollowsTheFinger() {
        float travel = BAR[1];
        assertEquals(0f, M.progress(0), 0f);
        assertEquals(0.5f, M.progress(travel / 2), 0.0001f);
        assertEquals(1f, M.progress(travel * 2), 0f);
        assertEquals("the card's top is under the finger", travel / 2, M.at(M.progress(travel / 2), DOWN).page.t, 0.01f);
    }

    @Test public void releaseThresholds() {
        assertFalse(MiniMorph.completes(0.29f, 0));
        assertTrue(MiniMorph.completes(0.30f, 0));
        assertTrue(MiniMorph.completes(0.9f, 0));
        assertTrue("a fast fling down completes it from anywhere", MiniMorph.completes(0.05f, MiniMorph.FLING_PX_S));
        assertFalse("a slow drift springs back", MiniMorph.completes(0.1f, MiniMorph.FLING_PX_S - 1));
        assertFalse("a fling back up cancels it", MiniMorph.completes(0.8f, -MiniMorph.FLING_PX_S));
    }

    @Test public void reverseSymmetry() {
        for (float p = 0f; p <= 1f; p += 0.1f) {
            assertEquals("the curve is symmetric", 1f - MiniMorph.eased(p), MiniMorph.eased(1f - p), 0.0001f);
            float down = MiniMorph.eased(p), up = 1f - MiniMorph.eased(1f - p);
            assertTrue(M.at(down, DOWN).cover.near(M.at(up, UP).cover, 0.01f));
            assertTrue(M.at(down, DOWN).page.near(M.at(up, UP).page, 0.01f));
        }
        assertEquals("equal distances, equal times", MiniMorph.duration(0f, 1f, 1f), MiniMorph.duration(1f, 0f, 1f));
    }

    @Test public void durationsFollowTheAnimatorScale() {
        assertEquals(MiniMorph.FULL_MS, MiniMorph.duration(0f, 1f, 1f));
        assertEquals("an instant switch at scale 0", 0, MiniMorph.duration(0f, 1f, 0f));
        assertEquals(MiniMorph.FULL_MS * 2, MiniMorph.duration(0f, 1f, 2f));
        assertEquals("a short spring back still animates", MiniMorph.MIN_MS, MiniMorph.duration(0.1f, 0f, 1f));
        assertEquals(0, MiniMorph.duration(1f, 1f, 1f));
    }

    /** The activity runs it, and no text copy travels (MorphLayer copies only the cover). */
    @Test public void theActivityWiresIt() throws Exception {
        String src = new String(Files.readAllBytes(Paths.get("src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")), StandardCharsets.UTF_8);
        assertTrue(src.contains("MiniMorph.completes(morphP, vy)"));
        assertTrue(src.contains("runMorph(0f, \"maximize\", at)"));
        assertTrue(src.contains("note(\"np.transition\", \"direction\", direction, \"ms\""));
        assertTrue(src.contains("Settings.Global.ANIMATOR_DURATION_SCALE"));
        assertTrue(src.contains("if (morphedOut) overridePendingTransition(0, 0);"));
        String layer = new String(Files.readAllBytes(Paths.get("src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/MorphLayer.java")), StandardCharsets.UTF_8);
        assertFalse("no travelling title", layer.contains("TextView"));
    }
}
