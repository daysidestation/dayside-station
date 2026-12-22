package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.PlayButton;

import static org.junit.Assert.*;

import java.io.File;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import org.junit.BeforeClass;
import org.junit.Test;

/**
 * Phone 387, the owner on Ambient's page (Living Room chip): the button read "Resume 2", a rung skipped. The ladder is
 * "Resume E2 · Log Fireplace" → "Resume E2" → "Resume"; a course's lesson "Play 3 · Title" → "Lesson 3" → "Play".
 * Measured with Roboto Condensed's own widths (the app's sans-serif-condensed) at the S24's density, not a char count.
 */
public class SeasonButtonLadderTest {
    private static final float DP = 3f;
    /** java.awt is off the Android test classpath but in the JVM that runs it: reached by reflection. */
    private static Object head, detail, frc;
    private static Method bounds;

    @BeforeClass public static void fonts() throws Exception {
        System.setProperty("java.awt.headless", "true");
        File dir = new File("../../../../../__backend/assets/fonts/roboto-condensed");
        Class<?> font = Class.forName("java.awt.Font");
        Method create = font.getMethod("createFont", int.class, File.class);
        Method derive = font.getMethod("deriveFont", float.class);
        int truetype = font.getField("TRUETYPE_FONT").getInt(null);
        head = derive.invoke(create.invoke(null, truetype, new File(dir, "RobotoCondensed-SemiBold.ttf")), ItemPage.SECONDARY_SP * DP);
        detail = derive.invoke(create.invoke(null, truetype, new File(dir, "RobotoCondensed-Regular.ttf")), ItemPage.META_SP * DP);
        Class<?> ctx = Class.forName("java.awt.font.FontRenderContext");
        frc = ctx.getConstructor(Class.forName("java.awt.geom.AffineTransform"), boolean.class, boolean.class).newInstance(null, true, true);
        bounds = font.getMethod("getStringBounds", String.class, ctx);
    }

    private static float width(Object f, String s) {
        try {
            Object r = bounds.invoke(f, s, frc);
            return ((Number) r.getClass().getMethod("getWidth").invoke(r)).floatValue();
        } catch (Exception e) { throw new AssertionError(e); }
    }

    private static final PlayButton.Measure REAL = new PlayButton.Measure() {
        @Override public float head(String s) { return width(head, s); }
        @Override public float detail(String s) { return width(detail, s); }
        @Override public float chip(String s) { return width(detail, s); }
    };

    private static ItemPage.SeasonButton ambient() {
        ItemPage.Episode e1 = new ItemPage.Episode(1, 3600, 0, true, "");
        ItemPage.Episode e2 = new ItemPage.Episode(2, 3600, 1200, false, "2026-12-11 07:00:00");
        ItemPage.SeasonButton b = ItemPage.seasonPrimary(Arrays.asList(e1, e2), 1f);
        ItemPage.ladder(b, e2, "Log Fireplace", HomeWords.SEASON.words());
        return b;
    }

    @Test public void theEpisodeKeepsItsE() {
        ItemPage.SeasonButton b = ambient();
        assertEquals("Resume E2 · Log Fireplace", b.headTitled);
        assertEquals("Resume E2", b.headLong);
        assertEquals("Resume", b.head);
    }

    @Test public void aLessonIsSaidAsOne() {
        ItemPage.Episode e3 = new ItemPage.Episode(3, 600, 0, false, "");
        ItemPage.SeasonButton b = ItemPage.seasonPrimary(Arrays.asList(new ItemPage.Episode(1, 600, 0, true, ""),
                new ItemPage.Episode(2, 600, 0, true, ""), e3), 1f);
        ItemPage.ladder(b, e3, "Boundaries", HomeWords.COURSE.words());
        assertEquals("Play 3 · Boundaries", b.headTitled);
        assertEquals("Lesson 3", b.headLong);
        assertEquals("Play", b.head);
    }

    /** As the pill narrows, the head steps down one rung at a time, never skipping "Resume E2". */
    @Test public void noRungIsSkipped() {
        ItemPage.SeasonButton b = ambient();
        String[] chip = PlayButton.chipNames(new PlayButton.Target("living-room", "Living Room", "Living Room", ""));
        List<String> order = Arrays.asList(b.headTitled, b.headLong, b.head);
        List<String> seen = new ArrayList<>();
        int last = 0;
        for (float w = 1400; w >= 500; w -= 2) {
            String h = PlayButton.fit(b, "", chip, w, DP, REAL).head;
            int at = order.indexOf(h);
            assertTrue("a rung of the ladder: " + h, at >= 0);
            assertTrue("never back up a rung at " + w + ": " + h, at >= last);
            last = at;
            if (!seen.contains(h)) seen.add(h);
        }
        assertEquals(order, seen);
    }

    /** The pill beside Ambient's poster on the S24 (~250 dp after the chip): the title goes before the E2 does. */
    @Test public void whenTheTitleDoesNotFitTheEpisodeStays() {
        ItemPage.SeasonButton b = ambient();
        float tooNarrowForTitle = PlayButton.leftFixed(DP) + PlayButton.chipFixed(DP, true) + width(detail, "Living Room")
                + width(head, b.headTitled) - 1;
        PlayButton.Fit f = PlayButton.fit(b, "", new String[] { "Living Room", "" }, tooNarrowForTitle, DP, REAL);
        assertEquals("Resume E2", f.head);
    }

    @Test public void theSeasonPageUsesTheLadder() throws Exception {
        String browse = new String(Files.readAllBytes(Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/BrowseActivity.java")), StandardCharsets.UTF_8);
        assertTrue(browse.contains("ItemPage.ladder(b, list.get(b.index)"));
        assertTrue("home says whether the page plays in order, never its title", browse.contains("inOrder = season && pageWords().inOrder"));
    }
}
