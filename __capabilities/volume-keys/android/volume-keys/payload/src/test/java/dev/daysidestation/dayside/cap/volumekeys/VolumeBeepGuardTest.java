package dev.daysidestation.dayside.cap.volumekeys;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;

import org.json.JSONObject;
import org.junit.Test;

/** The guard's decisions, over a fake accessibility manager that can hold a stale binding. */
public class VolumeBeepGuardTest {
    private static final String OURS = "dev.daysidestation.dayside.example/";
    private static final String OWN = OURS + "dev.daysidestation.dayside.cap.accessibility.shell.DaysideAccessibilityService";
    private static final String PRESENCE = "com.vendor.presence/.TouchEventAccessibilityService";
    private static final String BEEPER = "com.vendor.device/.accessibility.KeyEventAccessibilityService";
    private static final String CLEAN = PRESENCE + ":" + OWN;

    private static final class FakePlatform implements VolumeBeepGuard.Platform {
        String setting = CLEAN;
        final List<String> bound = new ArrayList<>();
        final List<String> writes = new ArrayList<>();
        final List<Runnable> tasks = new ArrayList<>();
        final List<Long> due = new ArrayList<>();
        long now;
        boolean writable = true;
        /** A binding the manager never lets go of, whatever the setting says. */
        boolean stuck;
        VolumeBeepGuard guard;

        @Override public String enabled() { return setting; }
        @Override public List<String> bound() { return new ArrayList<>(bound); }
        @Override public boolean write(String value) {
            if (!writable) return false;
            // The manager acts on a component leaving the setting, not on one merely missing from it.
            if (!stuck) bound.removeIf(c -> setting.contains(c) && !value.contains(c));
            setting = value;
            writes.add(value);
            return true;
        }
        @Override public void later(Runnable task, long delayMs) { tasks.add(task); due.add(now + delayMs); }

        /** Run everything due up to {@code until}, in order. */
        void advanceTo(long until) {
            while (true) {
                int next = -1;
                for (int i = 0; i < due.size(); i++) if (due.get(i) <= until && (next < 0 || due.get(i) < due.get(next))) next = i;
                if (next < 0) break;
                now = due.remove(next);
                tasks.remove(next).run();
            }
            now = until;
        }
    }

    private static VolumeBeepGuard guard(FakePlatform p) {
        p.guard = new VolumeBeepGuard(p, OURS, note -> { });
        return p.guard;
    }

    @Test public void theBeeperIsTakenOutOfTheSettingAndTheOthersStay() throws Exception {
        FakePlatform p = new FakePlatform();
        p.setting = PRESENCE + ":" + BEEPER + ":" + OWN;
        JSONObject out = guard(p).silence("request");
        assertTrue(out.getBoolean("ok"));
        assertEquals(BEEPER, out.getJSONArray("removed").getString(0));
        assertEquals(CLEAN, p.setting);
    }

    @Test public void aBeeperThatFinishedBindingAfterItsRemovalIsDisconnectedByALaterCheck() {
        FakePlatform p = new FakePlatform();
        p.setting = CLEAN + ":" + BEEPER;
        guard(p).begin();
        assertEquals(CLEAN, p.setting);
        p.bound.add(BEEPER); // the bind that was under way completes

        p.advanceTo(300_000);
        assertTrue("the stale binding is gone", p.bound.isEmpty());
        assertEquals("the setting ends as it was", CLEAN, p.setting);
    }

    @Test public void theEntryIsHeldLongEnoughForAndroidToSeeIt() {
        FakePlatform p = new FakePlatform();
        guard(p).begin();
        p.bound.add(BEEPER);
        p.advanceTo(VolumeBeepGuard.CHECKS_MS[0]);
        assertEquals(CLEAN + ":" + BEEPER, p.setting);
        // Our own write fires the observer; stripping here could merge the two writes into no change.
        p.guard.silence("changed");
        assertEquals(CLEAN + ":" + BEEPER, p.setting);
        p.advanceTo(p.now + VolumeBeepGuard.HOLD_MS);
        assertEquals(CLEAN, p.setting);
        assertTrue(p.bound.isEmpty());
    }

    @Test public void aRequestReportsAndDisconnectsAStaleBinding() throws Exception {
        FakePlatform p = new FakePlatform();
        VolumeBeepGuard g = guard(p);
        p.bound.add(BEEPER);
        JSONObject out = g.silence("request");
        assertEquals(0, out.getJSONArray("removed").length());
        assertEquals(BEEPER, out.getJSONArray("disconnecting").getString(0));
        p.advanceTo(VolumeBeepGuard.HOLD_MS);
        assertTrue(p.bound.isEmpty());
        assertEquals(CLEAN, p.setting);
    }

    @Test public void withNothingToSilenceTheSettingIsNeverWritten() throws Exception {
        FakePlatform p = new FakePlatform();
        p.bound.add(PRESENCE);
        p.bound.add(OWN);
        VolumeBeepGuard g = guard(p);
        g.begin();
        assertFalse(g.silence("request").has("disconnecting"));
        p.advanceTo(300_000);
        assertTrue(p.writes.isEmpty());
    }

    @Test public void aBindingThatWillNotGoIsTriedAFixedNumberOfTimes() {
        FakePlatform p = new FakePlatform();
        p.stuck = true;
        p.bound.add(BEEPER);
        guard(p).begin();
        p.advanceTo(24 * 3_600_000L);
        assertEquals("one put and one removal per check", 2 * VolumeBeepGuard.CHECKS_MS.length, p.writes.size());
        assertEquals(CLEAN, p.setting);
        assertTrue("nothing left scheduled", p.tasks.isEmpty());
    }

    @Test public void stoppingWhileTheEntryIsHeldTakesItOutAndEndsTheChecks() {
        FakePlatform p = new FakePlatform();
        VolumeBeepGuard g = guard(p);
        g.begin();
        p.bound.add(BEEPER);
        p.advanceTo(VolumeBeepGuard.CHECKS_MS[0]);
        g.end();
        assertEquals(CLEAN, p.setting);
        int writes = p.writes.size();
        p.bound.add(BEEPER);
        p.advanceTo(300_000);
        assertEquals(writes, p.writes.size());
    }

    @Test public void anUnreadableOrUnwritableSettingIsLeftAlone() throws Exception {
        FakePlatform p = new FakePlatform();
        p.setting = null;
        p.bound.add(BEEPER);
        VolumeBeepGuard g = guard(p);
        assertFalse(g.silence("request").has("disconnecting"));
        assertTrue(p.writes.isEmpty());

        p.setting = CLEAN;
        p.writable = false;
        assertFalse(g.silence("request").getBoolean("ok"));
        assertEquals(CLEAN, p.setting);
    }
}
