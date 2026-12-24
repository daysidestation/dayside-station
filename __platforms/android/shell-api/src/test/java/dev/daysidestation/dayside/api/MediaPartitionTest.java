package dev.daysidestation.dayside.api;

import static dev.daysidestation.dayside.api.MediaPartition.active;
import static dev.daysidestation.dayside.api.MediaPartition.applyPhoneBinding;
import static dev.daysidestation.dayside.api.MediaPartition.dispatch;
import static dev.daysidestation.dayside.api.MediaPartition.generation;
import static dev.daysidestation.dayside.api.MediaPartition.matches;
import static dev.daysidestation.dayside.api.MediaPartition.suffix;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.File;
import org.junit.Test;

/** An unpaired legacy phone keeps the one shared store and stays able to send; a paired one is its owner's, by lease. */
public class MediaPartitionTest {
    private static final String OWNER = "ab".repeat(32);

    @Test public void anUnpairedPhoneIsActiveOnTheSharedStoreAndAPairedOneOnItsOwnersPartition() {
        MediaPartition.pinPhone("", 0);
        assertFalse("no owner, no lease: nothing may be sent", MediaPartition.active());

        long before = MediaPartition.generation();
        assertTrue(MediaPartition.unenrolled());
        assertTrue(MediaPartition.active());
        assertEquals("", MediaPartition.suffix());
        assertEquals(new File("root"), MediaPartition.files(new File("root")));
        assertTrue("a binding change ends the old generation", MediaPartition.generation() > before);
        assertFalse("already unenrolled: no change", MediaPartition.unenrolled());

        MediaPartition.pinPhone(OWNER, System.currentTimeMillis() + 60_000);
        assertTrue(MediaPartition.matches(OWNER));
        assertEquals("_" + OWNER, MediaPartition.suffix());

        assertTrue("a credential forgotten: back to the shared store", MediaPartition.unenrolled());
        assertTrue(MediaPartition.active());
        assertFalse(MediaPartition.matches(OWNER));
    }

    @Test public void onlyAPhoneWithNothingPairedIsOnTheSharedStore() {
        applyPhoneBinding(false, false, "", 0);
        assertTrue("built-in sign-in: what waited may be sent without asking for a binding", MediaPartition.shared());
        applyPhoneBinding(true, false, "", 0);
        assertFalse("pairing required and not paired", MediaPartition.shared());
        applyPhoneBinding(false, true, OWNER, System.currentTimeMillis() + 60_000);
        assertFalse("paired: its owner's partition", MediaPartition.shared());
        applyPhoneBinding(false, true, OWNER, 0);
        assertFalse("paired with a lapsed lease", MediaPartition.shared());
    }

    @Test public void missingCredentialUsesSharedOnlyForLegacy() {
        applyPhoneBinding(false, false, "", 0);
        assertTrue(active());
        assertEquals("", suffix());
        long previous = generation();
        applyPhoneBinding(true, false, OWNER, Long.MAX_VALUE);
        assertFalse(active());
        assertFalse(dispatch(previous, () -> { throw new AssertionError(); }));
        applyPhoneBinding(true, false, "", 0);
        assertFalse(active());
    }
    @Test public void brokenLeaseNeverFallsThroughToLegacy() {
        for (boolean required : new boolean[]{false, true}) {
            applyPhoneBinding(required, true, OWNER, 0);
            assertFalse(active());
            applyPhoneBinding(required, true, "bad", Long.MAX_VALUE);
            assertFalse(active());
        }
    }
    @Test public void rotationKeepsWorkersButRebindAndForgetStopThem() {
        applyPhoneBinding(true, true, OWNER, Long.MAX_VALUE - 1);
        long first = generation();
        assertFalse(applyPhoneBinding(true, true, OWNER, Long.MAX_VALUE));
        assertEquals(first, generation());
        assertEquals("_" + OWNER, suffix());
        String other = "cd".repeat(32);
        applyPhoneBinding(true, true, other, Long.MAX_VALUE);
        assertTrue(matches(other));
        assertFalse(dispatch(first, () -> { throw new AssertionError(); }));
        long second = generation();
        applyPhoneBinding(true, false, "", 0);
        assertFalse(active());
        assertFalse(dispatch(second, () -> { throw new AssertionError(); }));
    }
}
