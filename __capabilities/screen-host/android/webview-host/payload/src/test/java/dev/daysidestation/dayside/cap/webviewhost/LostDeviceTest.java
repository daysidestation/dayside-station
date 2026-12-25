package dev.daysidestation.dayside.cap.webviewhost;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.backend.DeviceLost;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import org.junit.After;
import org.junit.Test;

public class LostDeviceTest {
    private final List<String> did = new ArrayList<>();
    private long now = 5_000;
    private final LostDevice device = new LostDevice(new LostDevice.App() {
        @Override public void signOut() { did.add("signOut"); }
        @Override public void cover(boolean lost) { did.add("cover " + lost); }
        @Override public void resume() { did.add("resume"); }
        @Override public void ask() { did.add("ask"); }
    }, () -> now);

    @After public void tearDown() { device.stop(); DeviceLost.found(); }

    @Test public void lostSignsOutAndCoversAndFoundOpensAgain() {
        device.start();
        device.opened();
        assertTrue("nothing while it is not lost", did.isEmpty());
        DeviceLost.report();
        DeviceLost.found();
        assertEquals(Arrays.asList("cover true", "signOut", "cover false", "resume"), did);
    }

    @Test public void aLostDeviceAsksAtItsStartAndWhenOpenedButNotConstantly() {
        DeviceLost.report();
        device.start();
        assertEquals(Arrays.asList("cover true", "signOut", "ask"), did);
        did.clear();
        now += LostDevice.ASK_EVERY_MS - 1;
        device.opened();
        assertTrue(did.isEmpty());
        now++;
        device.opened();
        assertEquals(Collections.singletonList("ask"), did);
    }
}
