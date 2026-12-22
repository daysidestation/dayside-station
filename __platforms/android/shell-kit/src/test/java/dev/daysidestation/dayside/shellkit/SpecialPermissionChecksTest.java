package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.*;

import org.junit.Test;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

public class SpecialPermissionChecksTest {
    static final class Fake implements SpecialPermissionChecks.Platform {
        int sdk = 35;
        boolean notifications = true, fullScreen = true, battery = true, biometric = true, location = true;
        Boolean nfc = Boolean.TRUE;
        final Set<String> granted = new HashSet<>();
        @Override public int sdk() { return sdk; }
        @Override public boolean notificationsEnabled() { return notifications; }
        @Override public boolean canUseFullScreenIntent() { return fullScreen; }
        @Override public boolean ignoringBatteryOptimizations() { return battery; }
        @Override public Boolean nfcEnabled() { return nfc; }
        @Override public boolean strongBiometricReady() { return biometric; }
        @Override public boolean granted(String permission) { return granted.contains(permission); }
        @Override public boolean locationEnabled() { return location; }
    }

    private static boolean ok(String check, Fake f) { return SpecialPermissionChecks.granted(check, f); }

    @Test public void theListIsTheBuildsList() {
        // buildSrc SpecialPermissionSpec.CHECKS: the same names in the same order.
        assertEquals(Arrays.asList("postNotifications", "fullScreenIntent", "batteryUnrestricted", "nfcOn",
                "biometricEnrolled", "fineLocation", "backgroundLocation", "activityRecognition", "locationOn",
                "microphone", "camera", "nearbyDevices", "installApps", "appOnly"),
                SpecialPermissionChecks.CHECKS);
    }

    @Test public void notificationsNeedTheSwitchAndFromAndroid13TheGrant() {
        Fake f = new Fake();
        assertFalse(ok("postNotifications", f));
        f.granted.add(SpecialPermissionChecks.POST_NOTIFICATIONS);
        assertTrue(ok("postNotifications", f));
        f.notifications = false;
        assertFalse(ok("postNotifications", f));
        Fake old = new Fake();
        old.sdk = 32;
        assertTrue(ok("postNotifications", old));
    }

    @Test public void fullScreenIsAskedOnlyFromAndroid14() {
        Fake f = new Fake();
        f.fullScreen = false;
        assertFalse(ok("fullScreenIntent", f));
        f.sdk = 33;
        assertTrue(ok("fullScreenIntent", f));
    }

    @Test public void nfcAbsentPassesAndNfcOffFails() {
        Fake f = new Fake();
        f.nfc = null;
        assertTrue(ok("nfcOn", f));
        f.nfc = Boolean.FALSE;
        assertFalse(ok("nfcOn", f));
    }

    @Test public void batteryAndBiometricAndLocationSwitch() {
        Fake f = new Fake();
        assertTrue(ok("batteryUnrestricted", f) && ok("biometricEnrolled", f) && ok("locationOn", f));
        f.battery = false;
        f.biometric = false;
        f.location = false;
        assertFalse(ok("batteryUnrestricted", f));
        assertFalse(ok("biometricEnrolled", f));
        assertFalse(ok("locationOn", f));
    }

    @Test public void locationGrantsFollowAndroidsVersions() {
        Fake f = new Fake();
        assertFalse(ok("fineLocation", f));
        assertFalse(ok("backgroundLocation", f));
        assertFalse(ok("activityRecognition", f));
        f.granted.add(SpecialPermissionChecks.FINE);
        assertTrue(ok("fineLocation", f));
        assertFalse("Allow all the time is its own grant from Android 10", ok("backgroundLocation", f));
        f.granted.add(SpecialPermissionChecks.BACKGROUND);
        f.granted.add(SpecialPermissionChecks.ACTIVITY);
        assertTrue(ok("backgroundLocation", f));
        assertTrue(ok("activityRecognition", f));
        Fake nine = new Fake();
        nine.sdk = 28;
        nine.granted.add(SpecialPermissionChecks.FINE);
        assertTrue(ok("backgroundLocation", nine));
        assertTrue(ok("activityRecognition", nine));
    }

    @Test(expected = IllegalArgumentException.class)
    public void anUnknownCheckIsRefused() {
        SpecialPermissionChecks.granted("telepathy", new Fake());
    }
}
