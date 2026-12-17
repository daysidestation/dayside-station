package dev.daysidestation.dayside.api;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.File;
import org.junit.Test;

/** An unpaired phone keeps the one shared store and stays able to send; a paired one is its owner's, by lease. */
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
}
