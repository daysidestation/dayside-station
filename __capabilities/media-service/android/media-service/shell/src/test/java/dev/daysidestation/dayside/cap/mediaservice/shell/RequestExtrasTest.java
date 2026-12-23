package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.assertEquals;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import org.junit.Test;

/**
 * Media3 writes a request's metadata to the player's process boundary only when it differs from the empty one, and
 * that comparison leaves the extras out: a request with extras alone arrived with none, so Shuffle played an album from
 * its first track (2026-12-21). RequestExtras gives such a request an address; nothing else may build one.
 */
public class RequestExtrasTest {
    @Test public void onlyRequestExtrasBuildsARequestsMetadata() throws Exception {
        List<String> others = new ArrayList<>();
        File[] files = new File("src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell").listFiles();
        for (File f : files) {
            if (!f.getName().endsWith(".java") || f.getName().equals("RequestExtras.java")) continue;
            if (new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8).contains("RequestMetadata.Builder(")) others.add(f.getName());
        }
        assertEquals(Collections.emptyList(), others);
    }

    @Test public void aRequestWithExtrasAloneIsGivenAnAddress() {
        assertEquals(RequestExtras.ADDRESS, RequestExtras.address(null, null));
        assertEquals("a search already sets it apart", null, RequestExtras.address(null, "snakes"));
        assertEquals("its own address is kept", "https://x/y", RequestExtras.address("https://x/y", null));
    }
}
