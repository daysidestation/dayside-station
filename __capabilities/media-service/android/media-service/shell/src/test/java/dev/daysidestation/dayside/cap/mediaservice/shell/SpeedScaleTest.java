package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.util.HashMap;
import java.util.Map;

import org.junit.Test;

/** Phone 386: 0.5× to 3× on a log track, 1× at about 39 %, labels on the notches, every link takes the range. */
public class SpeedScaleTest {
    @Test public void theMappingRoundTripsEveryStop() {
        for (int i = 0; i < SpeedScale.STOPS.length; i++) {
            float s = SpeedScale.STOPS[i];
            assertEquals(s, SpeedScale.rateAt(SpeedScale.fraction(s)), 0.0001f);
            assertEquals(i, SpeedScale.nearest(s));
        }
        assertEquals(0f, SpeedScale.fraction(0.5f), 0f);
        assertEquals(1f, SpeedScale.fraction(3f), 0.0001f);
    }

    @Test public void oneTimesSitsLeftOfCentre() {
        assertEquals(0.387f, SpeedScale.fraction(1f), 0.005f);
        assertEquals("equal ratios, equal steps", SpeedScale.fraction(2f) - SpeedScale.fraction(1f),
                SpeedScale.fraction(1f) - SpeedScale.fraction(0.5f), 0.0001f);
        assertEquals("the heavier tick is 1×", 2, SpeedScale.normal());
    }

    @Test public void itSnapsToTheNearestStopByRatio() {
        assertEquals("1.1 is nearer 1 than 1.25", 2, SpeedScale.nearest(1.1f));
        assertEquals("1.15 is nearer 1.25", 3, SpeedScale.nearest(1.15f));
        assertEquals("2.2 is nearer 2", 6, SpeedScale.nearest(2.2f));
        assertEquals("2.3 is nearer 2.5", 7, SpeedScale.nearest(2.3f));
        assertEquals("below the scale: its end", 0, SpeedScale.nearest(0.25f));
        assertEquals(8, SpeedScale.nearest(4f));
        // A drag on the track lands on the stop nearest the finger's place.
        float[] at = SpeedScale.positions();
        assertEquals(2, dev.daysidestation.dayside.shellkit.NotchSlider.Rules.indexAt(12 + 0.40f * 976, at, at.length, 1000, 12));
        assertEquals(12 + Math.round(976 * at[2]), dev.daysidestation.dayside.shellkit.NotchSlider.Rules.xOf(2, at, at.length, 1000, 12));
    }

    @Test public void theLabels() {
        assertArrayEquals(new String[] { "0.5×", null, "1×", null, "1.5×", null, "2×", null, "3×" }, SpeedScale.labels());
        assertEquals("the chip says it compactly", "0.75×", LongForm.speedLabel(0.75f));
        assertEquals("2.5×", LongForm.speedLabel(2.5f));
    }

    /** A speed of 0.5 and of 3 is kept and given back as it was, and sent to a screen as it is. */
    @Test public void halfAndThreeAreSavedAndRestored() {
        Map<String, Float> kept = new HashMap<>();
        LongForm.SpeedMemory memory = new LongForm.SpeedMemory() {
            @Override public float get(String key, float fallback) { return kept.getOrDefault(key, fallback); }
            @Override public void put(String key, float speed) { kept.put(key, speed); }
        };
        LongForm.remember("plex:1", 0.5f, memory);
        assertEquals(0.5f, LongForm.speedFor(true, "plex:1", memory), 0f);
        LongForm.remember("plex:2", 3f, memory);
        assertEquals(3f, LongForm.speedFor(true, "plex:2", memory), 0f);
        LongForm.rememberVideo("plex:3", 0.5f, memory);
        assertEquals(0.5f, LongForm.speedForVideo("plex:3", memory), 0f);
        assertEquals(0.5, ScreenCommands.screenSpeed(0.5f), 0);
        assertEquals(3.0, ScreenCommands.screenSpeed(3f), 0);
        assertEquals(0.75f, LongForm.clampSpeed(0.75f), 0f);
        assertEquals(2.5f, LongForm.clampSpeed(2.5f), 0f);
    }
}
