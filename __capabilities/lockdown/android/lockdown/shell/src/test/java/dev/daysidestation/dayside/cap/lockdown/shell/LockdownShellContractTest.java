package dev.daysidestation.dayside.cap.lockdown.shell;

import static org.junit.Assert.*;

import org.junit.Test;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

public class LockdownShellContractTest {
    /** Gradle runs a module's unit tests with the module directory as the working directory. */
    private static String manifest() throws Exception {
        return new String(Files.readAllBytes(new File("src/main/AndroidManifest.xml").toPath()), StandardCharsets.UTF_8)
                .replaceAll("(?s)<!--.*?-->", "");
    }

    @Test public void thisHalfDeclaresPermissionsAndTheEmptyScreensaverOnly() throws Exception {
        String text = manifest();
        // The kiosk Activity is webview-host's and gets its HOME filter from the device
        // manifest; the admin receiver and owner service are device-owner's; the app's one
        // accessibility service is the accessibility capability's.
        for (String tag : new String[] { "<activity", "<activity-alias", "<receiver", "<provider" }) {
            assertFalse(tag, text.contains(tag));
        }
        assertEquals("one service", text.indexOf("<service"), text.lastIndexOf("<service"));
        assertTrue(text.contains("android:name=\"" + NoScreensaver.class.getName() + "\""));
        assertTrue("only the system may bind it", text.contains("android:permission=\"android.permission.BIND_DREAM_SERVICE\""));
        for (String p : new String[] { "SYSTEM_ALERT_WINDOW", "QUERY_ALL_PACKAGES", "REQUEST_DELETE_PACKAGES" }) {
            assertTrue(p, text.contains("android.permission." + p));
        }
    }
}
