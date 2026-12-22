package dev.daysidestation.dayside.cap.nfctap.shell;

import org.junit.Test;
import static org.junit.Assert.*;

public class OtpReaderTest {
    private boolean intercepting;
    private int releases;
    private final OtpReader reader = new OtpReader(() -> intercepting = true, () -> {
        intercepting = false;
        releases++;
    });

    private int stickerTaps;
    private void tap() {
        if (intercepting) reader.end(); // Unsupported scan.
        else stickerTaps++;
    }

    @Test public void unsupportedScanReturnsNextStickerToNormalDispatchBeforePause() {
        reader.resume();
        assertTrue(intercepting);
        tap();
        assertEquals(0, stickerTaps);
        tap();
        assertEquals("Sticker tap must reach normal dispatch", 1, stickerTaps);
        reader.pause();
        reader.resume();
        assertFalse(intercepting);
        assertEquals(1, releases);
    }

    @Test public void cancelDuringBiometricPauseInvalidatesSessionImmediately() {
        reader.resume();
        reader.pause();
        assertTrue(reader.live());
        reader.end();
        assertFalse(reader.live());
        reader.resume();
        assertFalse(intercepting);
    }
}
