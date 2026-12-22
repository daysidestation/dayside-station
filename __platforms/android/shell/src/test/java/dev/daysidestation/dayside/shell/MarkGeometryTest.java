package dev.daysidestation.dayside.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.Test;

/** The mark's outermost point (ray tips, water band) is 231 of its 512 units from the centre. */
public class MarkGeometryTest {
    static final double MARK_RADIUS_UNITS = 231;
    static final Pattern OUTER = Pattern.compile(
            "<group android:translateX=\"(-?[0-9.]+)\" android:translateY=\"(-?[0-9.]+)\" android:scaleX=\"([0-9.]+)\"");

    static double[] outer(String dir, String file) throws Exception {
        String xml = new String(Files.readAllBytes(Paths.get(dir, file)), "UTF-8");
        Matcher m = OUTER.matcher(xml);
        assertTrue(file + " has an outer group", m.find());
        return new double[] {Double.parseDouble(m.group(1)), Double.parseDouble(m.group(2)), Double.parseDouble(m.group(3))};
    }

    static void centredWithin(String dir, String file, double canvas, double maxRadiusDp) throws Exception {
        double[] g = outer(dir, file);
        double radius = MARK_RADIUS_UNITS * g[2];
        assertTrue(file + ": radius " + radius + " dp must be under " + maxRadiusDp, radius <= maxRadiusDp);
        assertEquals(file + " centred (x)", canvas / 2, g[0] + 256 * g[2], 0.05);
        assertEquals(file + " centred (y)", canvas / 2, g[1] + 256 * g[2], 0.05);
    }

    /** The adaptive safe circle is 66 dp across; keep 4 dp clear of it. */
    @Test public void themedMarkStaysInsideTheSafeCircle() throws Exception {
        centredWithin("src/main/res/drawable", "ic_dayside_mark_monochrome.xml", 108, 29);
    }

    @Test public void smallIconFillsItsCanvas() throws Exception {
        centredWithin("../shell-kit/src/main/res/drawable", "ic_dayside_small.xml", 24, 11);
    }
}
