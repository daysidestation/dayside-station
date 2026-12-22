package dev.daysidestation.dayside.cap.pushreceiver.shell;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class ApprovalUnlockTest {
    private static final String P = "APPROVAL_apr-0123456789abcdef_";

    @Test public void aDenyNeverAsksForTheUnlock() {
        assertFalse(ApprovalActivity.unlocksFirst(P + "DENY", "low", true));
        assertFalse(ApprovalActivity.unlocksFirst(P + "DENY", "high", true));
    }

    @Test public void aHighTierApprovalAsksForTheFingerprintOverTheLockScreenInstead() {
        for (String action : new String[] { "APPROVE", "P_15m", "TERMS" }) {
            assertFalse(ApprovalActivity.unlocksFirst(P + action, "high", true));
        }
    }

    @Test public void aLowTierApprovalUnlocksWhenTheRequestSaysSo() {
        assertTrue(ApprovalActivity.unlocksFirst(P + "APPROVE", "low", true));
        assertTrue(ApprovalActivity.unlocksFirst(P + "P_15m", "low", true));
        assertFalse(ApprovalActivity.unlocksFirst(P + "APPROVE", "low", false));
    }
}
