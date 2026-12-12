package dev.daylightstation.daylight.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

import org.junit.Test;

/**
 * Phone 391 full screen: Godzilla is a 16:9 file with the 1.37:1 film pillarboxed inside it; Fill cropped the
 * file and its own bars stayed. Also the chip, the labels under the bar and the year line after a round trip.
 */
public class ActiveAreaTest {
    private static String src(String f) throws Exception {
        return new String(Files.readAllBytes(Paths.get("src/main/java/dev/daylightstation/daylight/cap/mediaservice/shell/" + f)), StandardCharsets.UTF_8);
    }

    /** A w x h frame, black but for a grey picture between columns l and r (exclusive). */
    private static int[] pillarboxed(int w, int h, int l, int r, int grey) {
        int[] px = new int[w * h];
        for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
            int v = x >= l && x < r ? grey : 4;
            px[y * w + x] = 0xff000000 | (v << 16) | (v << 8) | v;
        }
        return px;
    }

    @Test public void findsThePictureInsideTheFilesBars() {
        // 160 x 90 copy of a 1920 x 1080 file: 1.37:1 is 123 px wide, so 18 or 19 black columns each side.
        float[] s = ActiveArea.find(pillarboxed(160, 90, 19, 142, 90), 160, 90);
        assertNotNull(s);
        assertEquals(19 / 160f, s[0], 0.001);
        assertEquals(142 / 160f, s[2], 0.001);
        assertEquals(0f, s[1], 0.001);
        assertEquals(1f, s[3], 0.001);
        assertTrue(ActiveArea.cropped(s));
        assertFalse("a full frame has no bars", ActiveArea.cropped(ActiveArea.find(pillarboxed(160, 90, 0, 160, 90), 160, 90)));
    }

    @Test public void aDarkFrameSaysNothing() {
        assertNull("all black", ActiveArea.find(pillarboxed(160, 90, 0, 160, 3), 160, 90));
        assertNull("one lit sliver is a dark scene, not a picture", ActiveArea.find(pillarboxed(160, 90, 70, 90, 120), 160, 90));
    }

    @Test public void twoFramesMustAgree() {
        float[] a = { 0.12f, 0f, 0.88f, 1f }, b = { 0.125f, 0f, 0.885f, 1f }, dark = { 0.3f, 0.1f, 0.8f, 0.9f };
        assertTrue(ActiveArea.agree(a, b));
        assertFalse(ActiveArea.agree(a, dark));
        assertFalse(ActiveArea.agree(a, null));
        assertArrayEquals(new float[] { 0.12f, 0f, 0.885f, 1f }, ActiveArea.union(a, b), 0.0001f);
    }

    /** Fill on the S24's 2340 x 1080 fills the screen with picture, and the surface carries the bars off-screen. */
    @Test public void fillFillsWithPicture() {
        float[] s = { 220 / 1920f, 0f, 1700 / 1920f, 1f };   // the lit 1480 x 1080 of a 1920 x 1080 file
        int[] lit = VideoFit.litSize(1920, 1080, s);
        assertArrayEquals(new int[] { 1480, 1080 }, lit);
        VideoFit.Box pic = VideoFit.place(VideoFit.Mode.FILL, 2340, 1080, lit[0], lit[1], 1f, 0);
        assertEquals("picture edge to edge", 2340, pic.width);
        assertEquals(0, pic.left);
        VideoFit.Box surface = VideoFit.surfaceFor(pic, s);
        assertEquals(Math.round(2340 / (1480 / 1920f)), surface.width);
        assertTrue("the file's bars lie off the screen", surface.left < 0 && surface.left + surface.width > 2340);
        assertEquals(pic.left, surface.left + Math.round(s[0] * surface.width), 1);
        VideoFit.Box fit = VideoFit.place(VideoFit.Mode.FIT, 2340, 1080, lit[0], lit[1], 1f, 0);
        assertEquals("Fit fits the lit picture", 1480, fit.width);
        assertSame("no bars known: the picture box itself", pic, VideoFit.surfaceFor(pic, null));
        assertArrayEquals(new int[] { 1920, 1080 }, VideoFit.litSize(1920, 1080, null));
    }

    @Test public void theFullScreenLayerUsesTheLitPicture() throws Exception {
        String fs = src("FullscreenLayer.java");
        assertTrue(fs.contains("VideoFit.surfaceFor(VideoFit.pan(centred(w, h), w, h, panX, panY), lit)"));
        assertTrue(fs.contains("\"player.active-area\""));
        assertTrue("confirmed on a second frame", fs.contains("ActiveArea.agree(firstLook, s)"));
        assertTrue(fs.contains("android.view.PixelCopy.request("));
    }

    @Test public void theChipCoversNoControlAndSaysFilms() throws Exception {
        String fs = src("FullscreenLayer.java");
        assertFalse("not on the seek bar", fs.contains("addView(chip, new LayoutParams(-2, -2, Gravity.CENTER_HORIZONTAL | Gravity.BOTTOM))"));
        assertTrue(fs.contains("placeChip();"));
        assertTrue(FullscreenLayer.CHIP_MS >= 1000);
        assertEquals("Remembered for films", VideoFit.remembered(Autoplay.FILMS, "Remembered for this collection"));
        assertEquals("Remembered for this show", VideoFit.remembered("show:plex:9", "Remembered for this show"));
        assertFalse("no time labels under the full-screen bar", fs.contains("TimeLabels"));
    }

    /** The film line survives full screen and back: a redraw keeps the about's year when the item has none. */
    @Test public void theYearSurvivesARoundTrip() throws Exception {
        assertEquals(1954, NowPlayingFrame.filmYear(0, 1954));
        assertEquals(1990, NowPlayingFrame.filmYear(1990, 1954));
        assertEquals(0, NowPlayingFrame.filmYear(0, 0));
        String np = src("NowPlayingActivity.java");
        assertTrue(np.contains("filmYear = NowPlayingFrame.filmYear(y == null ? 0 : y,"));
        assertFalse(np.contains("filmYear = y == null ? 0 : y;"));
    }
}
