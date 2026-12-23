package dev.daysidestation.dayside.cap.quickinput.shell;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class ViewfinderCropTest {
    /** A 4:3 preview (1440x1080 turned upright: 1080x1440) on a tall phone screen. */
    @Test public void tallScreenCropsTheSidesAndKeepsTheShape() {
        float[] s = ViewfinderCrop.scales(1080, 2340, 1080, 1440);
        // Shown size is view size times the scale on each axis.
        float shownW = 1080 * s[0], shownH = 2340 * s[1];
        assertEquals(2340, shownH, 0.5);              // covers the height
        assertEquals(1080f / 1440f, shownW / shownH, 0.001); // same shape as the frame
    }

    @Test public void matchingShapeIsUnchanged() {
        float[] s = ViewfinderCrop.scales(1080, 1440, 1080, 1440);
        assertEquals(1f, s[0], 0.0001);
        assertEquals(1f, s[1], 0.0001);
    }

    @Test public void wideViewCropsTopAndBottom() {
        float[] s = ViewfinderCrop.scales(2000, 1000, 1080, 1440);
        float shownW = 2000 * s[0], shownH = 1000 * s[1];
        assertEquals(2000, shownW, 0.5);
        assertEquals(1080f / 1440f, shownW / shownH, 0.001);
    }
}
