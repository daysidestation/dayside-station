package dev.daylightstation.daylight.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

import org.junit.Test;

/** Phone 391: Godzilla played by itself after the queue came back paused; every play now says who asked. */
public class PlaySourceTest {
    private static String src(String f) throws Exception {
        return new String(Files.readAllBytes(Paths.get("src/main/java/dev/daylightstation/daylight/cap/mediaservice/shell/" + f)), StandardCharsets.UTF_8);
    }

    @Test public void aRetryKeepsPausedPaused() throws Exception {
        assertFalse(PlaySource.retryPlays(false));
        assertTrue(PlaySource.retryPlays(true));
        String svc = src("DaylightMediaService.java");
        int at = svc.indexOf("private void retryVideoNow()");
        String retry = svc.substring(at, svc.indexOf("\n    }\n", at));
        assertTrue(retry.contains("if (PlaySource.retryPlays(player.getPlayWhenReady()))"));
        assertFalse("no unconditional play", retry.contains("player.prepare();\n        player.play();"));
    }

    @Test public void restoringNeverPlays() throws Exception {
        String q = src("QueueController.java");
        int at = q.indexOf("void restore()");
        String restore = q.substring(at, q.indexOf("\n    }\n", at));
        assertTrue(restore.contains("player.setPlayWhenReady(false);"));
        assertFalse(restore.contains(".play()"));
    }

    @Test public void controllersAreNamed() {
        assertEquals("ui", PlaySource.ofController("dev.app", "dev.app", false));
        assertEquals("notification", PlaySource.ofController("com.android.systemui", "dev.app", false));
        assertEquals("media-button", PlaySource.ofController("com.android.bluetooth", "dev.app", false));
        assertEquals("car", PlaySource.ofController("com.google.android.projection.gearhead", "dev.app", true));
        assertEquals("other", PlaySource.ofController("com.example", "dev.app", false));
        assertEquals("unknown", PlaySource.ofController(null, "dev.app", false));
    }

    @Test public void aMarkIsTakenOnce() {
        PlaySource.mark(PlaySource.REMOTE, "x");
        assertArrayEquals(new String[] { "remote", "x" }, PlaySource.take());
        assertArrayEquals("an unmarked play is unknown", new String[] { "unknown", "" }, PlaySource.take());
    }

    @Test public void everyPlayIsLogged() throws Exception {
        String svc = src("DaylightMediaService.java");
        assertTrue(svc.contains("\"player.play\""));
        assertTrue(src("LibraryCallback.java").contains("PlaySource.mark(PlaySource.ofController("));
    }
}
