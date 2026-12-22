package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

import dev.daysidestation.dayside.shellkit.NowPlayingNote;
import org.junit.Test;

/**
 * Phone 375: a poem opened from the mini player drew its first frame as music (cover 201, block 316, a
 * "Connecting…" status), then shifted the cover +26 and the block +25 when the player connected. The first frame
 * is the settled frame: its face from the mini player's entry, no status while connecting here, and no line that
 * the first render hides.
 */
public class FirstFrameFaceTest {
    private static NowPlayingNote.Entry entry(String textKind, boolean video, long durationMs) {
        return new NowPlayingNote.Entry("local", "", "Failing and Flying", "Jack Gilbert", "", false, true,
                51_000, durationMs, 0, null, false, "", "readalong:poetry/x/12", "", video, textKind);
    }

    @Test public void aPoemsFirstFrameIsSpokenLikeItsSettledFrame() {
        FirstFrame poem = FirstFrame.seed(entry("poem", false, 95_000), "local");
        assertNotNull(poem);
        assertTrue("a poem is spoken word, however short, as the connected player says", poem.longForm(false));
        assertFalse("a hymn is music", FirstFrame.seed(entry("hymn", false, 95_000), "local").longForm(false));
        assertFalse(poem.video());
        assertTrue(FirstFrame.seed(entry("", true, 95_000), "local").video());
    }

    @Test public void noStatusWhileConnectingHere() {
        FirstFrame here = FirstFrame.seed(entry("poem", false, 95_000), "local");
        assertEquals("", here.statusLine("", true));
        assertEquals("a screen being checked still says so", "Connecting…", here.statusLine("Office", false));
    }

    @Test public void theActivityDrawsTheFrameAsSettled() throws Exception {
        String src = new String(Files.readAllBytes(Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")), StandardCharsets.UTF_8);
        assertTrue("the face before the player connects", src.contains("return frame != null && frame.longForm(remote());"));
        assertTrue(src.contains("return frame != null && frame.video();"));
        assertTrue(src.contains("f.statusLine(remote() ? targetName : \"\", !remote())"));
        int q = src.indexOf("qualityLine = line();");
        assertTrue("the quality line is GONE from the start", src.substring(q, src.indexOf("deck.addView(qualityLine)", q)).contains("qualityLine.setVisibility(View.GONE)"));
    }
}
