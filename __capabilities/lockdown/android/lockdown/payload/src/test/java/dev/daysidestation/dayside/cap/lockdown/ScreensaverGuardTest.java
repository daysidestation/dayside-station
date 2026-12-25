package dev.daysidestation.dayside.cap.lockdown;

import static org.junit.Assert.*;

import org.junit.Test;

import java.util.HashMap;
import java.util.Map;

public class ScreensaverGuardTest {
    private static final String OURS = "app.kiosk/" + ScreensaverGuard.NAME;

    static final class FakeStore implements ScreensaverGuard.Store {
        final Map<String, String> values = new HashMap<>();
        int writes;
        boolean refuse;
        RuntimeException failure;
        @Override public String get(String key) { return values.get(key); }
        @Override public boolean put(String key, String value) {
            writes++;
            if (failure != null) throw failure;
            if (refuse) return false;
            values.put(key, value);
            return true;
        }
    }

    /** What a Portal holds after a factory reset. */
    static FakeStore afterReset() {
        FakeStore s = new FakeStore();
        s.values.put("screensaver_components", "com.example.launcher/.HomeDream");
        s.values.put("screensaver_enabled", "1");
        s.values.put("screensaver_activate_on_sleep", "1");
        s.values.put("screensaver_activate_on_dock", "1");
        return s;
    }

    @Test public void aResetDeviceGetsTheEmptyScreensaverAndEverySwitchOff() {
        FakeStore s = afterReset();
        assertNotNull(new ScreensaverGuard(s, "app.kiosk").enforce());
        assertEquals(OURS, s.values.get("screensaver_components"));
        for (String k : new String[] { "screensaver_enabled", "screensaver_activate_on_sleep", "screensaver_activate_on_dock" }) {
            assertEquals(k, "0", s.values.get(k));
        }
    }

    @Test public void nothingIsWrittenWhileItHolds() {
        FakeStore s = afterReset();
        ScreensaverGuard g = new ScreensaverGuard(s, "app.kiosk");
        g.enforce();
        int writes = s.writes;
        assertNull(g.enforce());
        assertEquals(writes, s.writes);
    }

    @Test public void aScreensaverTheSystemPutBackIsReplacedAgain() {
        FakeStore s = afterReset();
        ScreensaverGuard g = new ScreensaverGuard(s, "app.kiosk");
        g.enforce();
        s.values.put("screensaver_components", "com.example.photos/.Frame");
        assertTrue(g.enforce().contains("com.example.photos/.Frame"));
        assertEquals(OURS, s.values.get("screensaver_components"));
    }

    @Test public void aRefusedOrFailedWriteIsReportedAndTheOthersAreStillTried() {
        FakeStore s = afterReset();
        s.refuse = true;
        assertTrue(new ScreensaverGuard(s, "app.kiosk").enforce().contains("write refused"));
        assertEquals(4, s.writes);
        s.failure = new SecurityException("needs WRITE_SECURE_SETTINGS");
        assertTrue(new ScreensaverGuard(s, "app.kiosk").enforce().contains("needs WRITE_SECURE_SETTINGS"));
        assertEquals(8, s.writes);
    }
}
