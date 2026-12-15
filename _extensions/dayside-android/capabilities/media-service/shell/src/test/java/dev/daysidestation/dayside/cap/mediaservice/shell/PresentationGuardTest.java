package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

import org.junit.Test;

/**
 * Every layout path asks the presentation resolver (Presentation); none picks a layout of its own. The SLOP report's
 * cause was the one before it: video's single full-bleed path treated every picture as landscape.
 */
public class PresentationGuardTest {
    private static String source(String name) throws Exception {
        return new String(Files.readAllBytes(Paths.get("src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/" + name)),
                StandardCharsets.UTF_8);
    }

    /** The body of {@code method} in Now playing (from its signature to the next private member). */
    private static String body(String src, String signature) {
        int at = src.indexOf(signature);
        assertTrue("missing: " + signature, at >= 0);
        int end = src.indexOf("\n    private ", at + signature.length());
        return src.substring(at, end < 0 ? src.length() : end);
    }

    @Test public void noLayoutIsPickedOutsideTheResolver() throws Exception {
        String np = source("NowPlayingActivity.java");
        for (String bypass : new String[] { "MediaShape.fullBleed(", "MediaShape.content(", "MediaShape.bucket(", "MediaShape.boxRatio(",
                "ArtFrame.ratio(", "NowPlayingFrame.coverSide(", "chipRow", "chipMode", "useChipRow" }) {
            int n = 0;
            for (int i = np.indexOf(bypass); i >= 0; i = np.indexOf(bypass, i + 1)) n++;
            // The art's shape itself (bucket) is read in exactly one place: the resolver's input.
            int allowed = bypass.equals("MediaShape.bucket(") ? 1 : 0;
            assertEquals("Now playing picks a layout without the resolver: " + bypass, allowed, n);
        }
        assertTrue(body(np, "private MediaShape.Shape artShape()").contains("MediaShape.bucket("));
        // Each place a layout is decided asks it.
        for (String sig : new String[] { "private void placeLeftover()", "private void fitCover(", "private boolean fullBleed()",
                "private void placeholder(int icon)", "private void renderVideoStage()", "private void showArtwork(", "private void logFrame(" }) {
            assertTrue(sig + " decides its layout through the resolver", body(np, sig).contains("presentation()"));
        }
    }

    @Test public void theFrameLogNamesTheCase() throws Exception {
        String log = body(source("NowPlayingActivity.java"), "private void logFrame(");
        for (String field : new String[] { "\"layout\"", "\"shape\"", "\"place\"", "\"state\"" }) assertTrue(field, log.contains(field));
    }
}
