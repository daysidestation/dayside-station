package dev.daysidestation.dayside.cap.nfctap.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class TapActivityTest {
    @Test public void thePortIsNamedNfc() {
        assertEquals("nfc", TapActivity.PORT);
    }

    @Test public void aTagIdIsLowerCaseHex() {
        assertEquals("04a1b2c3d4e5f6", TapActivity.hex(new byte[] { 0x04, (byte) 0xA1, (byte) 0xB2, (byte) 0xC3, (byte) 0xD4, (byte) 0xE5, (byte) 0xF6 }));
    }

    @Test public void noIdOrAnImplausibleOneIsNull() {
        assertNull(TapActivity.hex(null));
        assertNull(TapActivity.hex(new byte[0]));
        assertNull(TapActivity.hex(new byte[17]));
    }

    @Test public void anIntentThatIsNotATagDispatchHasNoUid() {
        assertNull(TapActivity.uidOf(null));
    }
}
