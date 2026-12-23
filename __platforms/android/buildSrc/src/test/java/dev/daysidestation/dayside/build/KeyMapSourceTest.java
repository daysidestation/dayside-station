package dev.daysidestation.dayside.build;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.Test;

public class KeyMapSourceTest {
    private static Map<String, Object> map(Object... kv) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) m.put((String) kv[i], kv[i + 1]);
        return m;
    }

    @Test public void noBlockSetsNothing() {
        assertTrue(KeyMapSource.parse(null, "x.yml").isEmpty());
    }

    @Test public void eachButtonLandsInItsSetting() {
        Map<String, Object> s = KeyMapSource.parse(map(
                "Back", "history-stay", "Home", "reload",
                "MediaRewind", "start", "Menu", "page", "VolumeUp", "page", "MediaPlayPause", "pass"), "x.yml");
        assertEquals("history-stay", s.get("webview.backButton"));
        assertEquals("reload", s.get("webview.homeButton"));
        assertEquals("Menu,VolumeUp", s.get("webview.interceptKeys"));
        assertEquals("MediaRewind=start", s.get("webview.keyActions"));
    }

    @Test public void aBlockWithoutPageOrStartButtonsClearsThoseSettings() {
        Map<String, Object> s = KeyMapSource.parse(map("Back", "reload"), "x.yml");
        assertEquals("", s.get("webview.interceptKeys"));
        assertEquals("", s.get("webview.keyActions"));
        assertTrue(!s.containsKey("webview.homeButton"));
    }

    @Test public void aKeyCodeNamesAnyButton() {
        assertEquals("Key183=start", KeyMapSource.parse(map("Key183", "start"), "x.yml").get("webview.keyActions"));
    }

    @Test public void unknownButtonsAndActionsAreRefused() {
        for (Map<String, Object> bad : new Map[] {
                map("Back", "history-and-more"), map("Home", "start"), map("DpadUp", "page"),
                map("MediaRewind", "reload"), map("Menu", 3) }) {
            try { KeyMapSource.parse(bad, "x.yml"); fail("accepted " + bad); } catch (CatalogException expected) { }
        }
    }

    /** The build's lists are the kiosk's own: KeyRouter's names and back modes, HomePress's modes. */
    @Test public void theListsMatchTheKiosk() throws Exception {
        File dir = projectDir();
        String pkg = "../../__capabilities/screen-host/android/webview-host/payload/src/main/java/dev/daysidestation/dayside/cap/webviewhost/";
        String router = new String(Files.readAllBytes(new File(dir, pkg + "KeyRouter.java").toPath()), StandardCharsets.UTF_8);
        String home = new String(Files.readAllBytes(new File(dir, pkg + "HomePress.java").toPath()), StandardCharsets.UTF_8);
        Set<String> names = new LinkedHashSet<>();
        Matcher m = Pattern.compile("NAMES\\.put\\([A-Z_0-9]+, \"([A-Za-z]+)\"\\)").matcher(router);
        while (m.find()) names.add(m.group(1));
        names.remove("Back");
        assertEquals(names, KeyMapSource.NAMES);
        assertEquals(KeyMapSource.BACK, quoted(router, "BACK_MODES"));
        assertEquals(KeyMapSource.HOME, quoted(home, "MODES"));
    }

    private static Set<String> quoted(String source, String array) {
        Matcher m = Pattern.compile(array + " = \\{([^}]*)\\}").matcher(source);
        assertTrue(array, m.find());
        Set<String> out = new LinkedHashSet<>();
        Matcher q = Pattern.compile("\"([^\"]+)\"").matcher(m.group(1));
        while (q.find()) out.add(q.group(1));
        return out;
    }

    private static File projectDir() {
        File dir = new File("").getAbsoluteFile();
        while (dir != null && !new File(dir, "shell-kit").isDirectory()) dir = dir.getParentFile();
        if (dir == null) throw new IllegalStateException("no project root above " + new File("").getAbsolutePath());
        return dir;
    }
}
