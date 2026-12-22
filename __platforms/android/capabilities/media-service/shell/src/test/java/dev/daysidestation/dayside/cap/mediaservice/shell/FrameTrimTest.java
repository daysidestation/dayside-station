package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

public class FrameTrimTest {
    private static final int GREY = 0xff353f48, PICTURE = 0xffb0a090, SLIDE = 0xff122020, WORDS = 0xffe0e0e0;

    /** A w × h still filled with {@code bg}, a {@code fill} rectangle [l, r) × [t, b) in it. */
    private static int[] still(int w, int h, int bg, int fill, int l, int t, int r, int b) {
        int[] px = new int[w * h];
        for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) px[y * w + x] = x >= l && x < r && y >= t && y < b ? fill : bg;
        return px;
    }

    @Test public void aPictureWindowedInAGreyCardIsFound() {
        // The course's thumbnail at 160 × 90: the picture 107 × 60 in the middle.
        int[] box = FrameTrim.inner(still(160, 90, GREY, PICTURE, 27, 15, 134, 75), 160, 90);
        assertArrayEquals(new int[] { 28, 16, 133, 74 }, box);
    }

    @Test public void jpegNoiseInTheBorderIsStillTheBorder() {
        int[] px = still(160, 90, GREY, PICTURE, 27, 15, 134, 75);
        px[3] = 0xff3a4450;
        px[160 * 5 + 10] = 0xff30383f;
        assertNotNull(FrameTrim.inner(px, 160, 90));
    }

    @Test public void aFullBleedStillIsLeftWhole() {
        assertNull(FrameTrim.inner(still(160, 90, PICTURE, PICTURE, 0, 0, 0, 0), 160, 90));
    }

    @Test public void aSlideWithItsWordsOffCentreIsLeftWhole() {
        // A flat background with words up and to the left: not a window.
        assertNull(FrameTrim.inner(still(160, 90, SLIDE, WORDS, 20, 20, 153, 86), 160, 90));
    }

    @Test public void aWindowOfAnotherShapeIsLeftWhole() {
        // Centred, but a wide strip: trimming would crop it to fill a 16:9 box.
        assertNull(FrameTrim.inner(still(160, 90, SLIDE, WORDS, 20, 30, 140, 60), 160, 90));
    }

    @Test public void cornersOfDifferentColoursAreNoFrame() {
        int[] px = still(160, 90, GREY, PICTURE, 27, 15, 134, 75);
        px[0] = 0xffffffff;
        assertNull(FrameTrim.inner(px, 160, 90));
    }

    @Test public void aThinRimIsNotWorthTrimming() {
        assertNull(FrameTrim.inner(still(160, 90, GREY, PICTURE, 2, 1, 158, 89), 160, 90));
    }

    @Test public void theBoxScalesToTheFullPicture() {
        assertArrayEquals(new int[] { 126, 72, 473, 261 }, FrameTrim.scale(new int[] { 28, 16, 133, 74 }, 160, 90, 720, 405));
    }

    /**
     * The live video's crop (phone 366: the lecture plays as a 480 × 270 window inside a 720 × 405 grey card):
     * the window found on the thumbnail, as shares, scaled to cover the full-bleed box, the surface larger than
     * the box and centred on the window, its own shape kept.
     */
    @Test public void theLiveVideoIsCroppedToItsWindow() {
        int[] box = FrameTrim.inner(still(160, 90, GREY, PICTURE, 27, 15, 134, 75), 160, 90);
        float[] window = FrameTrim.share(box, 160, 90);
        // A 1080 px phone, the box 1080 × 608 (16:9).
        int[] s = FrameTrim.cover(1080, 608, 9 / 16f, window);
        System.out.println("np.frame-trim window " + java.util.Arrays.toString(window) + " -> surface " + java.util.Arrays.toString(s));
        float sw = s[2], sh = s[3];
        assertEquals("the frame's shape kept", 9 / 16f, sh / sw, 0.002);
        // The window covers the box: its edges at or past the box's.
        assertTrue(s[0] + window[0] * sw <= 0.5f);
        assertTrue(s[1] + window[1] * sh <= 0.5f);
        assertTrue(s[0] + window[2] * sw >= 1080 - 0.5f);
        assertTrue(s[1] + window[3] * sh >= 608 - 0.5f);
        // And barely past them on one axis: the window's shape is the box's within the trim's own tolerance.
        assertTrue(Math.min(window[2] * sw - window[0] * sw - 1080, window[3] * sh - window[1] * sh - 608) <= 2);
        // About 1.5 times the box: the window was about two thirds of the frame (a pixel in from its soft edge).
        assertEquals(1080 * 1.55f, sw, 1080 * 0.06f);
        assertTrue("the surface reaches past the box's start", s[0] < 0 && s[1] < 0);
    }

    /** No border: the whole frame covers the box (a 16:9 frame in a 16:9 box is the box itself). */
    @Test public void withoutAWindowTheFrameCoversTheBox() {
        assertArrayEquals("a pixel over: 608 is 607.5 rounded up", new int[] { 0, 0, 1081, 608 }, FrameTrim.cover(1080, 608, 9 / 16f, null));
        // A 4:3 frame in a 16:9 box: full width, cropped top and bottom.
        int[] s = FrameTrim.cover(1080, 608, 3 / 4f, null);
        assertEquals(1080, s[2]);
        assertEquals(810, s[3]);
        assertEquals(-101, s[1]);
        assertArrayEquals(new int[] { 0, 0, 0, 0 }, FrameTrim.cover(0, 0, 9 / 16f, null));
    }
}
