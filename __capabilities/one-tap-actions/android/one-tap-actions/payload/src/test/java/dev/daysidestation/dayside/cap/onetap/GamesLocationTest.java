package dev.daysidestation.dayside.cap.onetap;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.util.Arrays;
import java.util.Collections;

import org.junit.Test;

public class GamesLocationTest {
    private static final File INTERNAL = new File("/storage/emulated/0/Android/data/p/files");
    private static final File CARD = new File("/storage/9C33-6BBD/Android/data/p/files");

    @Test public void internalByDefault() {
        GamesLocation.Choice c = GamesLocation.resolve("internal", 29, INTERNAL, Collections.singletonList(CARD));
        assertEquals(INTERNAL, c.dir);
        assertNull(c.fallback);
    }

    @Test public void sdcardUpToAndroid10WhenACardIsMounted() {
        GamesLocation.Choice c = GamesLocation.resolve("sdcard", 29, INTERNAL, Collections.singletonList(CARD));
        assertEquals(CARD, c.dir);
        assertNull(c.fallback);
    }

    @Test public void sdcardWithNoCardFallsBackAndSaysWhy() {
        GamesLocation.Choice c = GamesLocation.resolve("sdcard", 29, INTERNAL, Collections.<File>emptyList());
        assertEquals(INTERNAL, c.dir);
        assertTrue(c.fallback.contains("no SD card"));
    }

    @Test public void sdcardFromAndroid11FallsBackBecauseRetroArchCannotReadIt() {
        GamesLocation.Choice c = GamesLocation.resolve("sdcard", 30, INTERNAL, Arrays.asList(CARD));
        assertEquals(INTERNAL, c.dir);
        assertTrue(c.fallback.contains("Android 11"));
    }

    @Test public void theFirstCardIsUsedAndNullsAreSkipped() {
        File second = new File("/storage/AAAA-BBBB/Android/data/p/files");
        GamesLocation.Choice c = GamesLocation.resolve("sdcard", 28, INTERNAL, Arrays.asList(null, CARD, second));
        assertEquals(CARD, c.dir);
    }

    @Test public void onlyTheTwoValuesAreAccepted() {
        assertNull(GamesLocation.problem("internal"));
        assertNull(GamesLocation.problem("sdcard"));
        assertTrue(GamesLocation.problem("usb").contains("internal"));
        assertTrue(GamesLocation.problem(null) != null);
    }
}
