package dev.daysidestation.dayside.core.owner;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.UnsupportedException;
import dev.daysidestation.dayside.core.testing.FakeDevicePolicy;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

public class OwnerPolicyTest {
    /** The HOME alias (HomeHost.HOME_ALIAS). */
    private static final class HomeAlias { static final String NAME = "dev.daysidestation.dayside.cap.lockdown.shell.KioskHome"; }
    private static final String OWN = "dev.daysidestation.dayside.portal";
    private static final List<String> HIDE = Arrays.asList("com.android.chrome", "com.android.systemui");
    private static final Set<String> LOCK_TASK = new TreeSet<>(Arrays.asList(OWN, "com.example.game"));

    @Test public void applyThenReleaseLeavesTheDeviceAsItWas() {
        FakeDevicePolicy device = new FakeDevicePolicy();
        String before = device.state();
        OwnerPolicy policy = new OwnerPolicy(device, OWN);

        assertNull(policy.apply(LOCK_TASK, HomeAlias.NAME, true, HIDE));
        assertNotEquals("apply changed the device", before, device.state());
        assertEquals(Collections.singleton(OWN + "/" + HomeAlias.NAME), device.preferredHome);
        assertTrue(device.statusBarDisabled);
        assertTrue(device.keyguardDisabled);
        assertEquals(4, device.restrictions.size());
        assertEquals(new TreeSet<>(HIDE), device.hidden);

        assertNull(policy.release(HIDE));
        assertTrue("a release brings back no lock screen", device.keyguardDisabled);
        device.keyguardDisabled = false;
        assertEquals("release undid every other policy apply set", before, device.state());
        assertTrue("the persistent preferred HOME is cleared", device.calls.contains("clearPersistentPreferredActivities " + OWN));
    }

    @Test public void applyingTwiceIsStillFullyReleased() {
        // The watcher re-applies every five seconds.
        FakeDevicePolicy device = new FakeDevicePolicy();
        String before = device.state();
        OwnerPolicy policy = new OwnerPolicy(device, OWN);
        policy.apply(LOCK_TASK, HomeAlias.NAME, true, HIDE);
        policy.apply(Collections.singleton(OWN), HomeAlias.NAME, true, HIDE);
        assertNull(policy.release(HIDE));
        device.keyguardDisabled = false;
        assertEquals(before, device.state());
    }

    @Test public void theKeyguardGoesOffWithoutTheRestOfTheOwnerPolicy() {
        FakeDevicePolicy device = new FakeDevicePolicy();
        assertNull(new OwnerPolicy(device, OWN).keyguardOff());
        assertEquals(Collections.singletonList("setKeyguardDisabled true"), device.calls);
        FakeDevicePolicy other = new FakeDevicePolicy();
        other.owner = false;
        assertNull(new OwnerPolicy(other, OWN).keyguardOff());
        assertTrue(other.calls.isEmpty());
    }

    @Test public void relaxIsForAnUnlockWindowAndKeepsTheRest() {
        FakeDevicePolicy device = new FakeDevicePolicy();
        OwnerPolicy policy = new OwnerPolicy(device, OWN);
        policy.apply(LOCK_TASK, HomeAlias.NAME, true, HIDE);
        assertNull(policy.relax());
        assertTrue(device.lockTaskPackages.isEmpty());
        assertFalse(device.statusBarDisabled);
        assertEquals("the home preference stays through an unlock", 1, device.preferredHome.size());
        assertEquals(4, device.restrictions.size());
        assertEquals(2, device.hidden.size());
    }

    @Test public void withTheHomeAliasDisabledNoHomePreferenceIsSet() {
        FakeDevicePolicy device = new FakeDevicePolicy();
        new OwnerPolicy(device, OWN).apply(LOCK_TASK, null, false, Collections.emptyList());
        assertTrue(device.preferredHome.isEmpty());
        assertTrue(device.restrictions.isEmpty());
    }

    @Test public void aReleaseStepThatFailsDoesNotStopTheOthers() {
        FakeDevicePolicy device = new FakeDevicePolicy() {
            @Override public boolean setStatusBarDisabled(boolean disabled) {
                if (!disabled) throw new SecurityException("refused");
                return super.setStatusBarDisabled(disabled);
            }
        };
        OwnerPolicy policy = new OwnerPolicy(device, OWN);
        policy.apply(LOCK_TASK, HomeAlias.NAME, true, HIDE);
        String failed = policy.release(HIDE);
        assertEquals("could not enable the status bar (SecurityException)", failed);
        assertTrue("the steps after it still ran", device.restrictions.isEmpty());
        assertTrue(device.hidden.isEmpty());
        assertTrue(device.preferredHome.isEmpty());
    }

    @Test public void anAppThatIsNotOwnerAppliesAndReleasesNothing() {
        FakeDevicePolicy device = new FakeDevicePolicy();
        device.owner = false;
        OwnerPolicy policy = new OwnerPolicy(device, OWN);
        assertEquals("not device owner", policy.apply(LOCK_TASK, HomeAlias.NAME, true, HIDE));
        assertEquals("not device owner", policy.release(HIDE));
        assertNull(policy.relax());
        assertTrue(device.calls.isEmpty());
    }

    @Test public void transferNeedsOwnershipAndApi28() {
        FakeDevicePolicy device = new FakeDevicePolicy();
        OwnerPolicy policy = new OwnerPolicy(device, OWN);
        policy.transferOwnership("net.kckern.portalkeys", "net.kckern.portalkeys.PortalAdminReceiver");
        assertEquals("net.kckern.portalkeys/net.kckern.portalkeys.PortalAdminReceiver", device.transferredTo);
        assertFalse(device.owner);
        try { policy.transferOwnership("a.b", "a.b.C"); fail(); } catch (UnsupportedException expected) { }

        FakeDevicePolicy old = new FakeDevicePolicy();
        old.sdk = 27;
        try { new OwnerPolicy(old, OWN).transferOwnership("a.b", "a.b.C"); fail(); }
        catch (UnsupportedException e) { assertTrue(e.getMessage().contains("API 28")); }
        assertNull(old.transferredTo);
    }

    @Test public void uninstallLiftsABlockLeftByAPreviousOwnerAndTheRestriction() {
        FakeDevicePolicy device = new FakeDevicePolicy();
        device.installed.add("de.ozerov.fully");
        device.uninstallBlocked.add("de.ozerov.fully");
        device.restrictions.add("no_control_apps");
        assertNull(new OwnerPolicy(device, OWN).uninstall("de.ozerov.fully"));
        assertFalse(device.installed.contains("de.ozerov.fully"));
    }

    @Test public void uninstallRefusesThisAppAndWorksOnlyAsOwner() {
        FakeDevicePolicy device = new FakeDevicePolicy();
        device.installed.add(OWN);
        device.installed.add("com.example.junk");
        OwnerPolicy policy = new OwnerPolicy(device, OWN);
        assertEquals("this app does not uninstall itself", policy.uninstall(OWN));
        assertEquals("not installed", policy.uninstall("com.example.absent"));
        device.owner = false;
        assertEquals("device owner required", policy.uninstall("com.example.junk"));
        assertTrue(device.installed.contains("com.example.junk"));
    }

    @Test public void uninstallReportsWhatTheInstallerSaid() {
        FakeDevicePolicy device = new FakeDevicePolicy();
        device.installed.add("com.example.junk");
        device.uninstallAnswer = "status 1: DELETE_FAILED_INTERNAL_ERROR";
        assertEquals("status 1: DELETE_FAILED_INTERNAL_ERROR", new OwnerPolicy(device, OWN).uninstall("com.example.junk"));
    }
}
