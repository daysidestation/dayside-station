package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.TargetPicker;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import org.junit.Test;

/**
 * The device tile is the one pattern for a device with its status (owner, phone 375: "should be a standard
 * pattern"). shell-kit's DeviceTile draws it and DeviceTileModel decides it. Two rules over every shell's main code:
 * no "Nothing playing" (an idle device says nothing), and no device-kind icon outside DeviceTile's one map, so a
 * device row cannot be hand-built beside it.
 */
public class DeviceTileGuardTest {
    private static final String[] ROOTS = {
            "src/main", "../../../../widgets/android/widgets/shell/src/main", "../../../../quick-input/android/quick-input/shell/src/main",
            "../../../../notifications/android/notifications/shell/src/main", "../../../../../__platforms/android/shell-kit/src/main" };
    private static final Pattern LITERAL = Pattern.compile("\"(?:[^\"\\\\\\n]|\\\\.)*\"");
    private static final Pattern NOTHING = Pattern.compile("(?i)nothing playing");
    private static final Pattern KIND_ICON = Pattern.compile(
            "R\\.drawable\\.(dayside_ic_(tv|desktop|tablet|speaker|headphones)|dayside_np_(tv|speaker|headphones|tablet)|ic_share_(tv|speaker|tablet))\\b");
    /** DeviceTile holds the map; CoverGlyph's device glyph is a cover, not a row; Direct Share's are system shortcut icons. */
    private static final List<String> MAY_NAME_KINDS = Arrays.asList("DeviceTile.java", "CoverGlyph.java", "DirectSharePublisher.java");

    private interface Check { void line(Path file, int n, String line, List<String> found); }

    private static List<String> scan(Check check) throws Exception {
        List<String> found = new ArrayList<>();
        for (String root : ROOTS) {
            Path dir = Paths.get(root);
            assertTrue("no such tree: " + dir.toAbsolutePath(), Files.isDirectory(dir));
            try (Stream<Path> files = Files.walk(dir)) {
                for (Path p : (Iterable<Path>) files.filter(f -> f.toString().endsWith(".java"))::iterator) {
                    List<String> lines = Files.readAllLines(p, StandardCharsets.UTF_8);
                    for (int i = 0; i < lines.size(); i++) {
                        String code = lines.get(i).trim();
                        if (code.startsWith("//") || code.startsWith("*") || code.startsWith("/*")) continue;
                        check.line(p, i + 1, lines.get(i), found);
                    }
                }
            }
        }
        return found;
    }

    @Test public void noNothingPlaying() throws Exception {
        List<String> found = scan((p, n, line, out) -> {
            Matcher m = LITERAL.matcher(line);
            while (m.find()) if (NOTHING.matcher(m.group()).find()) out.add(p.getFileName() + ":" + n + " " + m.group());
        });
        assertTrue("an idle device says nothing (DeviceTileModel.idle): " + found, found.isEmpty());
    }

    @Test public void noDeviceRowBesideDeviceTile() throws Exception {
        List<String> found = scan((p, n, line, out) -> {
            if (MAY_NAME_KINDS.contains(p.getFileName().toString())) return;
            if (KIND_ICON.matcher(line).find()) out.add(p.getFileName() + ":" + n + " " + line.trim());
        });
        assertTrue("a device's icon comes from DeviceTile.icon, and its row is a DeviceTile: " + found, found.isEmpty());
    }

    /** The lists that show devices build DeviceTile. */
    @Test public void theListsUseTheTile() throws Exception {
        String picker = new String(Files.readAllBytes(Paths.get("../../../../../__platforms/android/shell-kit/src/main/java/dev/daysidestation/dayside/shellkit/TargetPicker.java")), StandardCharsets.UTF_8);
        assertTrue(picker.contains("new DeviceTile(a, base, DeviceTile.Size.ROW"));
        assertTrue("sheet.frame logs the tiles' heights", picker.contains(".put(\"tileFrames\", frames(list))"));
        String home = new String(Files.readAllBytes(Paths.get("../../../../widgets/android/widgets/shell/src/main/java/dev/daysidestation/dayside/cap/widgets/shell/PhoneHomeActivity.java")), StandardCharsets.UTF_8);
        assertEquals("players, fleet and intake tiles", 3, count(home, "new dev.daysidestation.dayside.shellkit.DeviceTile("));
        String share = new String(Files.readAllBytes(Paths.get("../../../../quick-input/android/quick-input/shell/src/main/java/dev/daysidestation/dayside/cap/quickinput/shell/ShareActivity.java")), StandardCharsets.UTF_8);
        assertTrue(share.contains("new dev.daysidestation.dayside.shellkit.DeviceTile("));
    }

    private static int count(String s, String what) {
        int n = 0;
        for (int at = s.indexOf(what); at >= 0; at = s.indexOf(what, at + 1)) n++;
        return n;
    }
}
