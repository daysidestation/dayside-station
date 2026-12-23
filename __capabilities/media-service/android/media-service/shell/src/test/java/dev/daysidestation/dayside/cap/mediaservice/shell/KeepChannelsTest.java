package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertTrue;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import org.junit.Test;

/**
 * The running-download card has its own channel: switching the Downloads notices off (dayside_downloads) must not
 * be able to hide a foreground service's card, so KeepService posts on dayside_downloads_running ("Downloading").
 */
public class KeepChannelsTest {

    private static String source(String name) throws Exception {
        return new String(Files.readAllBytes(Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/" + name)), StandardCharsets.UTF_8);
    }

    @Test public void theRunningCardIsOnItsOwnChannel() throws Exception {
        assertTrue(KeepService.CHANNEL.equals("dayside_downloads_running"));
        String service = source("KeepService.java");
        assertTrue(service.contains("CHANNEL, getString(R.string.dayside_downloads_running_channel)"));
        assertTrue(service.contains("new Notification.Builder(this, CHANNEL)"));
    }

    @Test public void theNoticesStayOnDownloads() throws Exception {
        String store = source("KeepStore.java");
        assertTrue(store.contains("CHANNEL = \"dayside_downloads\";"));
        assertNotEquals("dayside_downloads", KeepService.CHANNEL);
        String strings = new String(Files.readAllBytes(Paths.get("src/main/res/values/dayside_media_strings.xml")), StandardCharsets.UTF_8);
        assertTrue(strings.contains("name=\"dayside_downloads_running_channel\">Downloading<"));
    }
}
