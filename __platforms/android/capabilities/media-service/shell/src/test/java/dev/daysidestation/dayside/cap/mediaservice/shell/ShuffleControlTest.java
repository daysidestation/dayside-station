package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class ShuffleControlTest {
    @Test public void aScreensShowQueueShufflesBesideSpeed() {
        ShuffleControl c = ShuffleControl.of(false, true, true, true, 52, false, true);
        assertEquals(ShuffleControl.Slot.BESIDE_SPEED, c.slot);
        assertTrue(c.works);
        assertEquals("Shuffle, on", c.description(true, "Living Room TV"));
        assertEquals("", c.refusal("Living Room TV"));
    }

    @Test public void oneItemOnAScreenIsShownButUnavailable() {
        ShuffleControl c = ShuffleControl.of(false, true, true, true, 1, false, true);
        assertEquals("never missing", ShuffleControl.Slot.BESIDE_SPEED, c.slot);
        assertFalse(c.works);
        assertEquals(ShuffleControl.Why.ONE_ITEM, c.why);
        assertTrue(c.description(false, "Living Room TV").contains("not available"));
        assertFalse(c.refusal("Living Room TV").isEmpty());
        assertEquals("music on a screen too", ShuffleControl.Why.ONE_ITEM, ShuffleControl.of(false, true, false, true, 1, false, true).why);
    }

    @Test public void thisPhoneAndSpeakersKeepTheirRules() {
        assertEquals("a video here has speed, no shuffle", ShuffleControl.Slot.NONE, ShuffleControl.of(false, false, true, true, 9, false, true).slot);
        ShuffleControl music = ShuffleControl.of(false, false, false, true, 1, false, true);
        assertEquals(ShuffleControl.Slot.SHUFFLE, music.slot);
        assertTrue("one track here still toggles", music.works);
        ShuffleControl hub = ShuffleControl.of(false, false, false, true, 9, true, false);
        assertEquals(ShuffleControl.Why.LOCKED, hub.why);
        assertFalse(hub.works);
        assertFalse("nothing loaded", ShuffleControl.of(false, true, true, false, 0, false, true).works);
    }

    /** A course or a show (an item with a show or series context) is watched in order: no shuffle, here or on a screen. */
    @Test public void anEpisodeIsNeverShuffled() {
        ShuffleControl screen = ShuffleControl.of(true, true, true, true, 31, false, true);
        assertEquals(ShuffleControl.Slot.NONE, screen.slot);
        assertFalse(screen.works);
        assertEquals(ShuffleControl.Slot.NONE, ShuffleControl.of(true, false, true, true, 31, false, true).slot);
        assertEquals("music without one still shuffles", ShuffleControl.Slot.SHUFFLE, ShuffleControl.of(false, false, false, true, 9, false, true).slot);
    }
}
