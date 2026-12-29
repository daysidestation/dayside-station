package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.*;

import org.junit.Test;

/** The device tile (owner, phone 375): blank when idle, a bar only with a real duration, the same for every list. */
public class DeviceTileModelTest {
    private static DeviceTileModel.NowPlaying now(long pos, long dur, boolean playing, long at) {
        return new DeviceTileModel.NowPlaying("https://home/art.jpg", "Blue in Green", pos, dur, playing, at, 1f);
    }

    @Test public void anIdleTileHasNoSecondLine() {
        DeviceTileModel m = DeviceTileModel.idle("Office TV");
        assertFalse(m.hasSecondLine());
        assertEquals("", m.secondLine());
        assertFalse(m.showsThumbnail());
        assertFalse(m.hasBar());
        assertEquals(-1f, m.fraction(0), 0f);
        assertEquals("", m.trailing(0));
        assertEquals("Office TV", m.spoken());
        assertFalse("an empty status is idle", DeviceTileModel.status("Office TV", "").hasSecondLine());
        assertEquals("Off", DeviceTileModel.status("Garage", "Off").secondLine());
    }

    @Test public void aDocumentSaysItsPageAndIsNeverPaused() {
        assertEquals("Page 91 · Blue in Green", DeviceTileModel.playing("Mac", now(-1, -1, false, 0).onPage(91)).secondLine());
        assertEquals("Mac, Page 91 · Blue in Green", DeviceTileModel.playing("Mac", now(-1, -1, false, 0).onPage(91)).spoken());
    }

    @Test public void anActivityThatDoesNotPlayHasItsPictureAndItsOwnMeasure() {
        DeviceTileModel m = DeviceTileModel.playing("Office", new DeviceTileModel.NowPlaying("https://home/cover.jpg", "August 2010", -1, -1, false, 0, 1f)
                .still(0.82f, "104\u2013105"));
        assertTrue(m.showsThumbnail());
        assertTrue(m.hasBar());
        assertEquals("never paused", "August 2010", m.secondLine());
        assertEquals(0.82f, m.fraction(0), 1e-4);
        assertEquals("it does not move on by itself", 0.82f, m.fraction(60_000), 1e-4);
        assertEquals("104\u2013105", m.trailing(60_000));
        assertFalse("no measure, no bar", DeviceTileModel.playing("Office", now(-1, -1, false, 0).still(-1f, "")).hasBar());
    }

    @Test public void aPlayingTileHasItsThumbnailBarAndTitle() {
        DeviceTileModel m = DeviceTileModel.playing("Office TV", now(60_000, 240_000, true, 1000));
        assertTrue(m.showsThumbnail());
        assertTrue(m.hasBar());
        assertEquals("Blue in Green", m.secondLine());
        assertEquals(0.25f, m.fraction(1000), 1e-4);
        assertEquals("1:00", m.trailing(1000));
        assertEquals("Blue in Green · paused", DeviceTileModel.playing("Office TV", now(60_000, 240_000, false, 0)).secondLine());
    }

    @Test public void theBarFractionIsClampedToZeroToOne() {
        assertEquals(1f, DeviceTileModel.playing("a", now(500_000, 240_000, false, 0)).fraction(0), 0f);
        assertEquals(1f, DeviceTileModel.playing("a", now(230_000, 240_000, true, 0)).fraction(3_600_000), 0f);
        assertEquals(0f, DeviceTileModel.playing("a", now(0, 240_000, true, 5000)).fraction(0), 0f);
    }

    @Test public void aMissingDurationOrPositionGivesNoBar() {
        DeviceTileModel noDuration = DeviceTileModel.playing("a", now(60_000, -1, true, 0));
        assertFalse(noDuration.hasBar());
        assertEquals(-1f, noDuration.fraction(10_000), 0f);
        assertEquals("", noDuration.trailing(10_000));
        assertTrue("the title still shows", noDuration.hasSecondLine());
        assertFalse(DeviceTileModel.playing("a", now(-1, 240_000, true, 0)).hasBar());
        assertFalse(DeviceTileModel.playing("a", now(60_000, 0, true, 0)).hasBar());
    }

    /** No sample time comes with a snapshot: from when the phone received it, and only while playing. */
    @Test public void thePositionMovesOnOnlyWhilePlaying() {
        DeviceTileModel playing = DeviceTileModel.playing("a", now(60_000, 240_000, true, 10_000));
        assertEquals(72_000, playing.positionAt(22_000));
        DeviceTileModel paused = DeviceTileModel.playing("a", now(60_000, 240_000, false, 10_000));
        assertEquals(60_000, paused.positionAt(22_000));
        DeviceTileModel fast = DeviceTileModel.playing("a", new DeviceTileModel.NowPlaying("", "t", 60_000, 240_000, true, 0, 2f));
        assertEquals(80_000, fast.positionAt(10_000));
        assertFalse("no thumbnail: the icon stays", fast.showsThumbnail());
    }

    @Test public void theClockAndTheKinds() {
        assertEquals("0:00", DeviceTileModel.clock(0));
        assertEquals("12:04", DeviceTileModel.clock(724_000));
        assertEquals("1:02:09", DeviceTileModel.clock(3_729_000));
        assertEquals(DeviceTileModel.Kind.HEADPHONES, DeviceTileModel.kind("speaker", "Office Headset"));
        assertEquals(DeviceTileModel.Kind.SPEAKER, DeviceTileModel.kind("speaker", "Kitchen"));
        assertEquals(DeviceTileModel.Kind.TABLET, DeviceTileModel.kind("android-tablet", "Piano"));
        assertEquals(DeviceTileModel.Kind.DESKTOP, DeviceTileModel.kind("linux-pc", "Office"));
        assertEquals(DeviceTileModel.Kind.PHONE, DeviceTileModel.kind("phone", "KC"));
        assertEquals(DeviceTileModel.Kind.TV, DeviceTileModel.kind("shield-tv", "Living room"));
        assertEquals(DeviceTileModel.Kind.TV, DeviceTileModel.kind(null, null));
    }
}
