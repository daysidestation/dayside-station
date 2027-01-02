package dev.daysidestation.dayside.core;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public class InstallCheckPauseTest {
    private static final class Fake implements InstallCheckPause.Device {
        String value, kept;
        boolean refuses;
        final List<String> writes = new ArrayList<>();
        @Override public String read() { return value; }
        @Override public void write(String v) { if (refuses) throw new SecurityException("no"); value = v; writes.add(String.valueOf(v)); }
        @Override public String kept() { return kept; }
        @Override public void keep(String v) { kept = v; }
    }

    private final Fake device = new Fake();
    private final List<String> notes = new ArrayList<>();
    private InstallCheckPause check() { return new InstallCheckPause(device, notes::add); }

    @Test public void itIsOffForTheUpdateAndThenAsItWas() {
        for (String was : new String[] { "1", null }) {
            device.value = was;
            InstallCheckPause check = check();
            check.pause();
            assertEquals("0", device.value);
            assertEquals("paused", check.state());
            check.restore();
            check.restore();
            assertEquals(was, device.value);
            assertEquals("on", check.state());
        }
        assertEquals("[0, 1, 0, null]", device.writes.toString());
    }

    @Test public void anAppThatWasReplacedHalfwayPutsItBackAtItsNextStart() {
        device.value = "1";
        check().pause();
        InstallCheckPause afterTheUpdate = check();
        afterTheUpdate.restore();
        assertEquals("1", device.value);
        assertNull(device.kept);
    }

    @Test public void aSecondPauseKeepsTheFirstValue() {
        device.value = "1";
        InstallCheckPause check = check();
        check.pause();
        check.pause();
        check.restore();
        assertEquals("1", device.value);
    }

    @Test public void oneThatTheHouseholdSwitchedOffStaysOff() {
        device.value = "0";
        InstallCheckPause check = check();
        check.pause();
        check.restore();
        assertEquals("off", check.state());
        assertTrue(device.writes.isEmpty());
    }

    @Test public void whatCannotBeChangedOrPutBackIsSaidAndTriedAgain() {
        device.value = "1";
        device.refuses = true;
        InstallCheckPause check = check();
        check.pause();
        assertEquals("1", device.value);
        assertNull("nothing was changed, so nothing waits", device.kept);
        device.refuses = false;
        check.pause();
        device.refuses = true;
        check.restore();
        assertTrue(notes.get(notes.size() - 1).contains("NOT put back"));
        device.refuses = false;
        check.restore();
        assertEquals("1", device.value);
    }
}
