package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.*;

import org.junit.Test;

/** The speed notches' captions: on the notches' x, all of them when they fit, the ends when they would crowd. */
public class NotchCaptionsTest {
    @Test public void theCaptionsLineUpWithTheNotches() {
        int width = 264 * 3, inset = NotchSlider.INSET_DP * 3;
        int[] at = NotchCaptions.Rules.centres(5, width, inset);
        for (int i = 0; i < 5; i++) assertEquals("caption " + i, NotchSlider.Rules.xOf(i, 5, width, inset), at[i]);
    }

    /** A 360 dp phone: the slider is about 264 dp (60 dp a notch), so "1.25×" at the caption size fits: all five. */
    @Test public void allFiveFitOnA360dpPhone() {
        int d = 3;
        float[] widths = { 14 * d, 30 * d, 24 * d, 30 * d, 14 * d };
        boolean[] shown = NotchCaptions.Rules.shown(widths, 264 * d, NotchSlider.INSET_DP * d, 4 * d);
        for (boolean s : shown) assertTrue(s);
    }

    /** Crowded (a narrow slider): only 1× and 2×, under the first and last notch. */
    @Test public void crowdedKeepsTheEnds() {
        int d = 3;
        float[] widths = { 14 * d, 30 * d, 24 * d, 30 * d, 14 * d };
        boolean[] shown = NotchCaptions.Rules.shown(widths, 140 * d, NotchSlider.INSET_DP * d, 4 * d);
        assertArrayEquals(new boolean[] { true, false, false, false, true }, shown);
    }
}
