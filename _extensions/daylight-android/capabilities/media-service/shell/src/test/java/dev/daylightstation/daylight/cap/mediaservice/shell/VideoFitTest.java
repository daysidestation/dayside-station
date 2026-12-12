package dev.daylightstation.daylight.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

import org.junit.Test;

/**
 * Phone 390: a 4:3 newsreel in landscape full screen showed at its portrait size, pinned top left, with the cutout
 * side unpainted. Fit, Fill and Original on the S24's 2340 x 1080 and in portrait; never a stretch.
 */
public class VideoFitTest {
    private static final int W = 2340, H = 1080, PW = 1080, PH = 2340;

    private static float aspect(VideoFit.Box b) { return b.width / (float) b.height; }

    @Test public void fitShowsTheWholePictureCentred() {
        VideoFit.Box a = VideoFit.place(VideoFit.Mode.FIT, W, H, 1440, 1080, 1f, 0);        // 4:3
        assertEquals(1440, a.width); assertEquals(1080, a.height); assertEquals(450, a.left); assertEquals(0, a.top);
        VideoFit.Box b = VideoFit.place(VideoFit.Mode.FIT, W, H, 1920, 1080, 1f, 0);        // 16:9
        assertEquals(1920, b.width); assertEquals(210, b.left);
        VideoFit.Box c = VideoFit.place(VideoFit.Mode.FIT, W, H, 1920, 803, 1f, 0);         // 2.39:1
        assertEquals(2340, c.width); assertEquals(0, c.left);
        assertEquals((H - c.height) / 2f, c.top, 1);
        VideoFit.Box p = VideoFit.place(VideoFit.Mode.FIT, PW, PH, 1440, 1080, 1f, 0);      // portrait
        assertEquals(1080, p.width); assertEquals(810, p.height); assertEquals(765, p.top);
        for (VideoFit.Box x : new VideoFit.Box[] { a, b, p }) assertTrue(x.width <= (x == p ? PW : W) && x.height <= (x == p ? PH : H));
    }

    @Test public void fillCoversAndCrops() {
        VideoFit.Box a = VideoFit.place(VideoFit.Mode.FILL, W, H, 1440, 1080, 1f, 0);
        assertEquals(2340, a.width); assertEquals(1755, a.height); assertEquals(0, a.left); assertEquals(-338, a.top, 1);
        VideoFit.Box c = VideoFit.place(VideoFit.Mode.FILL, W, H, 1920, 803, 1f, 0);
        assertEquals(1080, c.height); assertTrue(c.width > W); assertEquals(0, c.top);
        VideoFit.Box p = VideoFit.place(VideoFit.Mode.FILL, PW, PH, 1920, 1080, 1f, 0);
        assertEquals(2340, p.height); assertTrue(p.width >= PW);
        assertEquals("never a stretch", 4f / 3f, aspect(a), 0.01);
        assertEquals(1920f / 803f, aspect(c), 0.01);
    }

    @Test public void originalIsTheVideosOwnSize() {
        VideoFit.Box small = VideoFit.place(VideoFit.Mode.ORIGINAL, W, H, 640, 480, 1f, 0);
        assertEquals(640, small.width); assertEquals(480, small.height); assertEquals(850, small.left); assertEquals(300, small.top);
        VideoFit.Box big = VideoFit.place(VideoFit.Mode.ORIGINAL, PW, PH, 1920, 1080, 1f, 0);
        assertEquals("larger than the window: it crops", 1920, big.width);
        assertTrue(VideoFit.cropped(big, PW, PH)[0]);
        VideoFit.Box anamorphic = VideoFit.place(VideoFit.Mode.ORIGINAL, W, H, 720, 576, 16f / 15f, 0);
        assertEquals(768, anamorphic.width);
    }

    @Test public void panIsClampedToThePicturesEdges() {
        VideoFit.Box fill = VideoFit.place(VideoFit.Mode.FILL, W, H, 1440, 1080, 1f, 0);    // 4:3 Fill crops vertically only
        boolean[] cut = VideoFit.cropped(fill, W, H);
        assertFalse(cut[0]); assertTrue(cut[1]);
        VideoFit.Box up = VideoFit.pan(fill, W, H, 500, 10_000);
        assertEquals("no horizontal pan: nothing cropped", fill.left, up.left);
        assertEquals("the top edge stops at the window's top", 0, up.top);
        VideoFit.Box down = VideoFit.pan(fill, W, H, 0, -10_000);
        assertEquals(H - fill.height, down.top);
        VideoFit.Box some = VideoFit.pan(fill, W, H, 0, 100);
        assertEquals(fill.top + 100, some.top);
        assertArrayEquals(new int[] { 0, 100 }, VideoFit.offset(fill, some));
        VideoFit.Box fit = VideoFit.place(VideoFit.Mode.FIT, W, H, 1440, 1080, 1f, 0);
        VideoFit.Box still = VideoFit.pan(fit, W, H, 300, 300);
        assertEquals("Fit never pans", fit.left, still.left);
        assertEquals(fit.top, still.top);
    }

    @Test public void theModesCycleAndPinch() {
        assertEquals(VideoFit.Mode.FILL, VideoFit.next(VideoFit.Mode.FIT));
        assertEquals(VideoFit.Mode.ORIGINAL, VideoFit.next(VideoFit.Mode.FILL));
        assertEquals(VideoFit.Mode.FIT, VideoFit.next(VideoFit.Mode.ORIGINAL));
        assertEquals(VideoFit.Mode.FILL, VideoFit.afterPinch(VideoFit.Mode.FIT, 1.2f));
        assertEquals(VideoFit.Mode.FIT, VideoFit.afterPinch(VideoFit.Mode.ORIGINAL, 0.8f));
        assertEquals(VideoFit.Mode.FIT, VideoFit.afterPinch(VideoFit.Mode.FIT, 1.02f));
        assertEquals("Fit", VideoFit.name(VideoFit.Mode.FIT));
        assertEquals("Fill", VideoFit.name(VideoFit.Mode.FILL));
        assertEquals("Original", VideoFit.name(VideoFit.Mode.ORIGINAL));
        assertEquals(VideoFit.Mode.ORIGINAL, VideoFit.parse("ORIGINAL"));
        assertEquals("the default", VideoFit.Mode.FIT, VideoFit.parse(null));
    }

    /** Remembered per collection or show: the play-through scope. */
    @Test public void keptPerCollection() {
        assertEquals("fit.show:plex:9", VideoFit.prefKey(Autoplay.key(Autoplay.Kind.SHOW, "", "plex:9", "")));
        assertEquals("fit.list:l1", VideoFit.prefKey(Autoplay.key(Autoplay.Kind.PLAYLIST, "l1", "", "")));
        assertEquals("fit.kind:video", VideoFit.prefKey(""));
    }

    /** The cause of phone 390: the portrait frame's clip and scale stayed on the surface after it moved. */
    @Test public void fullScreenAppliesItsBoxToTheSurface() throws Exception {
        String src = new String(Files.readAllBytes(Paths.get(
                "src/main/java/dev/daylightstation/daylight/cap/mediaservice/shell/FullscreenLayer.java")), StandardCharsets.UTF_8);
        int at = src.indexOf("void adopt(View surface, View spinner)");
        String adopt = src.substring(at, src.indexOf("\n    }\n", at));
        assertTrue("the portrait crop's clip goes", adopt.contains("surface.setClipBounds(null)"));
        assertTrue(adopt.contains("surface.setScaleX(1f)") && adopt.contains("surface.setTranslationY(0f)"));
        int lay = src.indexOf("private void layoutPicture()");
        String layout = src.substring(lay, src.indexOf("\n    }\n", lay));
        assertTrue("the computed box is the picture's", layout.contains("lp.width = b.width; lp.height = b.height; lp.leftMargin = b.left; lp.topMargin = b.top;"));
        assertTrue("the whole window, cutout side too", layout.contains("VideoFit.surfaceFor(VideoFit.pan(centred(w, h), w, h, panX, panY), lit)"));
        String np = new String(Files.readAllBytes(Paths.get(
                "src/main/java/dev/daylightstation/daylight/cap/mediaservice/shell/NowPlayingActivity.java")), StandardCharsets.UTF_8);
        assertTrue("drawn under the cutout, black behind", np.contains("FullscreenWindow.apply(getWindow(), on)"));
    }
}
