package dev.daysidestation.dayside.shell;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

public class CrashLoopGuardTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    @Test public void startsCountUpUntilAHealthyRunClearsThem() throws Exception {
        File dir = tmp.newFolder();
        CrashLoopGuard g = new CrashLoopGuard(dir);
        assertEquals(1, g.recordStart(1));
        assertEquals(2, g.recordStart(2));
        g.markHealthy(3);
        assertEquals("a healthy run starts the count again", 1, g.recordStart(4));
        // The count is on disk: a new process (a new guard) continues it.
        assertEquals(2, new CrashLoopGuard(dir).recordStart(5));
    }

    @Test public void theLimitTripsAtFiveStartsInARow() throws Exception {
        CrashLoopGuard g = new CrashLoopGuard(tmp.newFolder());
        for (int i = 1; i < CrashLoopGuard.LIMIT; i++) assertFalse(CrashLoopGuard.tripped(g.recordStart(i)));
        int starts = g.recordStart(99);
        assertTrue(CrashLoopGuard.tripped(starts));
        g.recordTrip(100, starts, "released");
        JSONObject s = g.status();
        assertEquals(0, s.getInt("starts"));
        assertEquals(5, s.getInt("trippedAfter"));
        assertEquals("released", s.getString("tripOutcome"));
        assertEquals(CrashLoopGuard.LIMIT, s.getInt("limit"));
        assertEquals("after a trip it counts from zero", 1, g.recordStart(101));
    }

    @Test public void anUnreadableCountStartsOver() throws Exception {
        File dir = tmp.newFolder();
        java.nio.file.Files.write(new File(dir, "shell-starts.json").toPath(), "not json".getBytes());
        assertEquals(1, new CrashLoopGuard(dir).recordStart(1));
    }

    /** What the service does at the limit, with the release recorded. */
    @Test public void atTheLimitTheReleaseRunsWithTheHoldFirstAndTheHomeAliasOff() throws Exception {
        final List<String> calls = new ArrayList<>();
        OwnerRelease.Device device = new OwnerRelease.Device() {
            @Override public boolean isOwner() { return true; }
            @Override public boolean setHold(String why) { calls.add("hold " + why); return true; }
            @Override public void clearPreferredHome() { calls.add("home"); }
            @Override public void clearLockTaskPackages() { calls.add("lockTaskPackages"); }
            @Override public void enableStatusBar() { calls.add("statusBar"); }
            @Override public void enableKeyguard() { calls.add("keyguard"); }
            @Override public void stopLockTask() { calls.add("stopLockTask"); }
            @Override public boolean hasNativeHome() { return true; }
            @Override public void disableHomeAlias() { calls.add("alias"); }
        };
        ShellServer.Reply r = OwnerRelease.run(device, "crash loop: 5 starts");
        assertEquals(200, r.status);
        assertEquals(java.util.Arrays.asList("hold crash loop: 5 starts", "home", "alias", "lockTaskPackages", "statusBar",
                "stopLockTask"), calls);
        assertTrue("the native home is the lock screen: the keyguard stays disabled", r.body.contains("keyguard left disabled"));
    }

    @Test public void theFirstStartOfANewInstallIsTheFirstInARow() throws Exception {
        CrashLoopGuard g = new CrashLoopGuard(tmp.newFolder());
        // Five updates sent one after another: each restart is a new install's first.
        for (int i = 1; i <= 6; i++) assertEquals(1, g.recordStart(i * 10, 1000 + i));
        // A build that keeps dying after its install still trips.
        for (int i = 2; i < CrashLoopGuard.LIMIT; i++) assertFalse(CrashLoopGuard.tripped(g.recordStart(100 + i, 1006)));
        assertTrue(CrashLoopGuard.tripped(g.recordStart(200, 1006)));
    }
}
