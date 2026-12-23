package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;

import org.junit.Test;

/**
 * One speed control and one quality control (phone 376: Now playing's own speed sheet said the value four times
 * with two controls, and its quality sheet was a list apart from the playback options' control). SpeedControl and
 * QualityControl are the only places that build them; every sheet opens those.
 */
public class OneSpeedOneQualityGuardTest {
    private static final String[] ROOTS = { "src/main", "../../../../widgets/android/widgets/shell/src/main", "../../../../../__platforms/android/shell-kit/src/main" };

    private static List<String> find(String what, String... allowed) throws Exception {
        List<String> found = new ArrayList<>();
        for (String root : ROOTS) {
            try (Stream<Path> files = Files.walk(Paths.get(root))) {
                for (Path p : (Iterable<Path>) files.filter(f -> f.toString().endsWith(".java"))::iterator) {
                    String name = p.getFileName().toString();
                    if (java.util.Arrays.asList(allowed).contains(name)) continue;
                    List<String> lines = Files.readAllLines(p, StandardCharsets.UTF_8);
                    for (int i = 0; i < lines.size(); i++) {
                        String code = lines.get(i).trim();
                        if (code.startsWith("//") || code.startsWith("*") || code.startsWith("/*")) continue;
                        if (code.contains(what)) found.add(name + ":" + (i + 1) + " " + code);
                    }
                }
            }
        }
        return found;
    }

    @Test public void oneSpeedControl() throws Exception {
        assertFalse("the old speed sheet is gone", Files.exists(Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/SpeedSheet.java")));
        List<String> notched = find("new dev.daysidestation.dayside.shellkit.NotchSlider(");
        notched.addAll(find("new NotchSlider(", "SpeedControl.java", "QualityControl.java"));
        assertEquals("notched sliders only in SpeedControl and QualityControl", new ArrayList<String>(), notched);
        assertEquals("every speed sheet is SpeedControl's", new ArrayList<String>(), find("SpeedSheet."));
    }

    @Test public void oneQualityControl() throws Exception {
        assertEquals("no quality list beside QualityControl", new ArrayList<String>(), find("QualityRows.rows("));
        String np = new String(Files.readAllBytes(Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")), StandardCharsets.UTF_8);
        assertTrue(np.contains("QualityControl.sheet("));
        assertTrue(np.contains("SpeedControl.sheet("));
        String browse = new String(Files.readAllBytes(Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/BrowseActivity.java")), StandardCharsets.UTF_8);
        assertTrue(browse.contains("new SpeedControl(") && browse.contains("new QualityControl("));
        assertTrue("the book page's Speed too", browse.contains("SpeedControl.sheet("));
    }

    /** The one speed control carries its scale's labels everywhere it is used (phone 386: the browse sheet had none). */
    @Test public void theSpeedNotchesAreCaptioned() throws Exception {
        assertArrayEquals(new String[] { "0.5\u00d7", null, "1\u00d7", null, "1.5\u00d7", null, "2\u00d7", null, "3\u00d7" }, SpeedControl.captionWords());
        String sc = new String(Files.readAllBytes(Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/SpeedControl.java")), StandardCharsets.UTF_8);
        assertTrue(sc.contains(".scale(SpeedScale.positions(), SpeedScale.labels(), SpeedScale.normal())"));
        assertTrue("the value rides the thumb", sc.contains("slider.value(HowSheet.speedValue(rate))"));
        String browse = new String(Files.readAllBytes(Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/BrowseActivity.java")), StandardCharsets.UTF_8);
        assertTrue("the full width under its label", browse.contains("labelled(\"Speed\", speed.view, slider)"));
    }
}
