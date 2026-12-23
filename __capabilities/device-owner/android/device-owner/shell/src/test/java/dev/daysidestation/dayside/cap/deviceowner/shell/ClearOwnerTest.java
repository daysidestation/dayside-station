package dev.daysidestation.dayside.cap.deviceowner.shell;

import static org.junit.Assert.*;

import org.junit.Test;

public class ClearOwnerTest {
    private static final class FakeDevice implements ClearOwner.Device {
        boolean owner, clearTakes = true;
        RuntimeException clearThrows;
        int clears;

        @Override public boolean isOwner() { return owner; }
        @Override public void clearDeviceOwnerApp() {
            clears++;
            if (clearThrows != null) throw clearThrows;
            if (clearTakes) owner = false;
        }
    }

    @Test public void anOwnerIsReleased() {
        FakeDevice d = new FakeDevice();
        d.owner = true;
        ClearOwner.Result r = ClearOwner.run(d);
        assertEquals(ClearOwner.RELEASED, r.code);
        assertEquals(-1, r.code);
        assertTrue(r.message.startsWith("released"));
        assertEquals(1, d.clears);
        assertFalse(d.owner);
    }

    @Test public void anAppThatIsNotOwnerChangesNothing() {
        FakeDevice d = new FakeDevice();
        ClearOwner.Result r = ClearOwner.run(d);
        assertEquals(ClearOwner.NOT_OWNER, r.code);
        assertTrue(r.message.startsWith("not_device_owner"));
        assertEquals("clearDeviceOwnerApp is never called for an app that is not owner", 0, d.clears);
    }

    @Test public void whatTheSystemThrowsIsReported() {
        FakeDevice d = new FakeDevice();
        d.owner = true;
        d.clearThrows = new SecurityException("Admin is not the device owner");
        ClearOwner.Result r = ClearOwner.run(d);
        assertEquals(ClearOwner.FAILED, r.code);
        assertTrue(r.message, r.message.contains("SecurityException") && r.message.contains("Admin is not the device owner"));
    }

    @Test public void aClearThatDidNotTakeIsAFailure() {
        FakeDevice d = new FakeDevice();
        d.owner = true;
        d.clearTakes = false;
        ClearOwner.Result r = ClearOwner.run(d);
        assertEquals(ClearOwner.FAILED, r.code);
        assertTrue(r.message.contains("still device owner"));
    }
}
