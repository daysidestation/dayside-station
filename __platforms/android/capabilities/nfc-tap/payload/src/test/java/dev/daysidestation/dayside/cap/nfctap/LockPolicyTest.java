package dev.daysidestation.dayside.cap.nfctap;

import static org.junit.Assert.assertEquals;

import dev.daysidestation.dayside.cap.nfctap.LockPolicy.Action;

import org.junit.Test;

public class LockPolicyTest {
    @Test public void anUnlockedPhoneAlwaysSends() {
        for (String setting : new String[] { "allow", "unlock", "biometric" }) {
            assertEquals(setting, Action.SEND, LockPolicy.decide(setting, "unlocked", true));
            assertEquals(setting, Action.SEND, LockPolicy.decide(setting, "unlocked", false));
        }
    }

    @Test public void allowSendsFromTheLockScreen() {
        assertEquals(Action.SEND, LockPolicy.decide("allow", "locked", false));
    }

    @Test public void unlockAsksForTheLockScreenFirst() {
        assertEquals(Action.UNLOCK_FIRST, LockPolicy.decide("unlock", "locked", true));
    }

    @Test public void biometricAsksForAFingerprintAndFallsBackToUnlockWithoutOne() {
        assertEquals(Action.BIOMETRIC_FIRST, LockPolicy.decide("biometric", "locked", true));
        assertEquals(Action.UNLOCK_FIRST, LockPolicy.decide("biometric", "locked", false));
    }

    @Test public void anUnknownLockStateIsTreatedAsLocked() {
        assertEquals(Action.UNLOCK_FIRST, LockPolicy.decide("unlock", "unknown", true));
        assertEquals(Action.BIOMETRIC_FIRST, LockPolicy.decide("biometric", "", true));
    }

    @Test public void theDefaultIsAllow() {
        assertEquals("allow", LockPolicy.ALLOW);
        assertEquals("nfc.whenLocked", LockPolicy.SETTING);
    }
}
