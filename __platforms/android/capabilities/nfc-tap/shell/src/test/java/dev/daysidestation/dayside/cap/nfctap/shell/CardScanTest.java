package dev.daysidestation.dayside.cap.nfctap.shell;

import org.junit.Test;
import static org.junit.Assert.*;

public class CardScanTest {
    @Test public void onlyRecognizedOrExplicitlyRequestedScansOpen() {
        assertFalse(CardScan.show(false, false, false));
        assertTrue(CardScan.show(false, true, false));
        assertTrue(CardScan.show(true, false, false));
        assertFalse(CardScan.show(true, true, true));
    }

    @Test public void noLookupForMissingOrRandomIdentifiers() {
        assertNull(CardScan.key(null));
        assertNull(CardScan.key(new byte[0]));
        assertNull(CardScan.key(new byte[]{8, 1, 2, 3}));
        assertNull(CardScan.key(new byte[20]));
    }

    @Test public void localLookupUsesFullDigest() {
        byte[] id = {4,5,6,7,8,9,10};
        assertEquals(64, CardScan.key(id).length());
        assertEquals(CardScan.key(id), CardScan.key(id.clone()));
        assertNotEquals(CardScan.key(id), CardScan.key(new byte[]{4,5,6,7,8,9,11}));
    }
}
