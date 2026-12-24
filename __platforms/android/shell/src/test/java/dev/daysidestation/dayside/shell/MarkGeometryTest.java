package dev.daysidestation.dayside.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.Test;

/**
 * Where the mark lands in each icon, measured from the drawing: the sun's ray tips, the earth's edge, and the outer
 * group that places them. The drawings come from __docs/assets/branding/construction/export_icons.py.
 */
public class MarkGeometryTest {
    /** Every launcher mask shows at least this circle of the 108 dp layer; anything past it may be cut. */
    static final double SAFE_RADIUS_DP = 33;
    static final String NUMBER = "(-?[0-9.]+)";
    static final Pattern PLACED = Pattern.compile("<group android:translateX=\"" + NUMBER + "\" android:translateY=\""
            + NUMBER + "\" android:scaleX=\"" + NUMBER + "\" android:scaleY=\"" + NUMBER + "\"");
    /** A ray's far corner. The rays turn about the centre, so its distance is the sun's radius. */
    static final Pattern RAY = Pattern.compile("pathData=\"M[0-9.]+,0 L[0-9.]+,0 L" + NUMBER + "," + NUMBER + " ");
    /** The first arc below the horizon is the earth's outer edge. */
    static final Pattern EARTH = Pattern.compile("pathData=\"M-[0-9.]+,[0-9.]+ A" + NUMBER + ",");

    /** Edges of the mark in dp from the icon's top left corner. */
    static final class Mark {
        final double centreX, centreY, sun, earth;

        Mark(String dir, String file) throws Exception {
            String xml = new String(Files.readAllBytes(Paths.get(dir, file)), "UTF-8");
            Matcher placed = find(PLACED, xml, file + " has an outer group");
            Matcher ray = find(RAY, xml, file + " has rays");
            Matcher ground = find(EARTH, xml, file + " has an earth");
            double scale = number(placed, 3);
            assertEquals(file + " is not stretched", scale, number(placed, 4), 0);
            centreX = number(placed, 1);
            centreY = number(placed, 2);
            sun = Math.hypot(number(ray, 1), number(ray, 2)) * scale;
            earth = number(ground, 1) * scale;
        }

        private static Matcher find(Pattern pattern, String xml, String what) {
            Matcher m = pattern.matcher(xml);
            assertTrue(what, m.find());
            return m;
        }

        private static double number(Matcher m, int group) { return Double.parseDouble(m.group(group)); }
    }

    @Test public void theLauncherIconStaysInsideTheSafeCircle() throws Exception {
        for (String file : new String[] {"ic_dayside_mark.xml", "ic_dayside_mark_monochrome.xml"}) {
            Mark mark = new Mark("src/main/res/drawable", file);
            assertEquals(file + " centred (x)", 54, mark.centreX, 0);
            assertEquals(file + " centred (y)", 54, mark.centreY, 0);
            double radius = Math.max(mark.sun, mark.earth);
            assertTrue(file + ": radius " + radius + " dp", radius <= SAFE_RADIUS_DP + 1e-9);
            assertTrue(file + " fills the circle: radius " + radius + " dp", radius > SAFE_RADIUS_DP - 1);
        }
    }

    /** One tone shows less earth than sun, so this one is centred by its edges, not by its horizon. */
    @Test public void theSmallIconFillsItsCanvasAndSitsInTheMiddle() throws Exception {
        Mark mark = new Mark("../shell-kit/src/main/res/drawable", "ic_dayside_small.xml");
        double top = mark.centreY - mark.sun, bottom = 24 - (mark.centreY + mark.earth);
        assertEquals("centred (x)", 12, mark.centreX, 0);
        assertEquals("centred (y)", top, bottom, 0.01);
        assertEquals("22 dp wide", 22, 2 * mark.sun, 0.01);
        assertTrue("nothing cut: " + top + " dp above", top >= 1);
    }
}
