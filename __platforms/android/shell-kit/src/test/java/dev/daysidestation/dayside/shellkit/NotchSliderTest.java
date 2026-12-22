package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.*;

import org.junit.Test;

/** The notched slider's value and notch mapping (phone 370): notches evenly across the track, snapping only. */
public class NotchSliderTest {
    /** Five notches on a 360 px view with 30 px kept at each end: 30, 105, 180, 255, 330. */
    @Test public void notchesSitEvenlyAcrossTheTrack() {
        assertEquals(30, NotchSlider.Rules.xOf(0, 5, 360, 30));
        assertEquals(330, NotchSlider.Rules.xOf(4, 5, 360, 30));
        assertEquals(180, NotchSlider.Rules.xOf(2, 5, 360, 30));
        assertEquals("one notch sits in the middle", 180, NotchSlider.Rules.xOf(0, 1, 360, 30));
    }

    /** A touch anywhere snaps to the nearest notch; past either end is the end notch. */
    @Test public void aTouchSnapsToTheNearestNotch() {
        assertEquals(0, NotchSlider.Rules.indexAt(0, 5, 360, 30));
        assertEquals(0, NotchSlider.Rules.indexAt(67, 5, 360, 30));
        assertEquals(1, NotchSlider.Rules.indexAt(68, 5, 360, 30));
        assertEquals(2, NotchSlider.Rules.indexAt(180, 5, 360, 30));
        assertEquals(4, NotchSlider.Rules.indexAt(999, 5, 360, 30));
        assertEquals(0, NotchSlider.Rules.indexAt(100, 1, 360, 30));
        assertEquals(-1, NotchSlider.Rules.indexAt(100, 0, 360, 30));
    }

    /** TalkBack's adjust (and a d-pad) moves one notch, never past the ends. */
    @Test public void aStepMovesOneNotchWithinTheEnds() {
        assertEquals(3, NotchSlider.Rules.step(2, 1, 5));
        assertEquals(4, NotchSlider.Rules.step(4, 1, 5));
        assertEquals(0, NotchSlider.Rules.step(0, -1, 5));
        assertEquals(0, NotchSlider.Rules.step(-1, 1, 0));
    }

    /** Phone 387: the end labels line up with the track's ends, inside the margin, never past them. */
    @Test public void theEndLabelsStayOverTheTrack() {
        int w = 1056, in = 36;   // a 1080 px sheet: the view 12 px in, its track 36 px further (48 px = 16 dp)
        float auto = NotchSlider.Rules.labelX(in, 30, w, in);
        assertEquals(in + 30, auto, 0.01);
        float top = NotchSlider.Rules.labelX(w - in, 40, w, in);
        assertEquals(w - in - 40, top, 0.01);
        assertEquals(500, NotchSlider.Rules.labelX(500, 40, w, in), 0.01);
    }
}
