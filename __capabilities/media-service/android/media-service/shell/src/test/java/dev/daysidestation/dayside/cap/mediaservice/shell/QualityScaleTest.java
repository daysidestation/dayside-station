package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.stream.Stream;

import org.junit.Test;

/**
 * Phone 387: the quality sheet said "Quality" twice and "Auto" twice, one setting over two rows. One scale now, Auto
 * its first stop, the item's own rungs low to high, every stop labelled; one state line; Audio only a chip.
 */
public class QualityScaleTest {
    private static final String SRC = "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/";

    @Test public void autoIsTheFirstStopThenTheItemsRungsLowToHigh() {
        List<String> stops = QualityScale.stops(Arrays.asList("auto", "1080", "720", "480", "audio"));
        assertEquals(Arrays.asList("auto", "480", "720", "1080"), stops);
        assertArrayEquals(new String[] { "Auto", "480p", "720p", "1080p" }, QualityScale.labels(stops));
        assertEquals("only the rungs it has", Arrays.asList("auto", "720"), QualityScale.stops(Arrays.asList("720", "audio")));
        assertTrue("no rung: no control", QualityScale.stops(Arrays.asList("audio")).isEmpty());
    }

    @Test public void theThumbAndAPick() {
        List<String> stops = QualityScale.stops(Arrays.asList("1080", "720", "480"));
        HowSheet.Quality q = HowSheet.Quality.from("auto");
        assertEquals(0, QualityScale.index(stops, q));
        QualityScale.pick(q, stops, 2);
        assertEquals("720", q.stored());
        assertEquals(2, QualityScale.index(stops, q));
        QualityScale.pick(q, stops, 0);
        assertEquals("auto", q.stored());
        assertEquals(3, QualityScale.index(stops, HowSheet.Quality.from("2160")));
        HowSheet.Quality audio = HowSheet.Quality.from("audio");
        QualityScale.pick(audio, stops, 1);
        assertEquals("audio only: the scale is dimmed and takes nothing", "audio", audio.stored());
    }

    /** Phone 387: the state line never repeats the stop's own label. */
    @Test public void oneLineOfState() {
        List<String> stops = java.util.Arrays.asList("auto", "480", "720");
        assertEquals("Auto · playing 480p now", QualityScale.state(HowSheet.Quality.from("auto"), "480", stops));
        assertEquals("Auto · up to 720p", QualityScale.state(HowSheet.Quality.from("auto"), "", stops));
        assertEquals("Stays at this quality", QualityScale.state(HowSheet.Quality.from("720"), "1080", stops));
        assertEquals("No picture, sound only", QualityScale.state(HowSheet.Quality.from("audio"), "1080", stops));
        String[] labels = QualityScale.labels(stops);
        for (String live : new String[] { "", "480" }) {
            for (String stored : new String[] { "auto", "480", "720", "audio" }) {
                String said = QualityScale.state(HowSheet.Quality.from(stored), live, stops);
                for (String l : labels) assertNotEquals(stored + " repeats " + l, l, said);
            }
        }
    }

    @Test public void oneControlNoSwitchNoSecondRow() throws Exception {
        String qc = new String(Files.readAllBytes(Paths.get(SRC + "QualityControl.java")), StandardCharsets.UTF_8);
        assertFalse("no Auto switch", qc.contains("Switch("));
        assertTrue(qc.contains(".scale(null, QualityScale.labels(stops), -1)"));
        assertEquals("\"Quality\" once in the sheet: its title", 1, qc.split("\"Quality\"", -1).length - 1);
        String browse = new String(Files.readAllBytes(Paths.get(SRC + "BrowseActivity.java")), StandardCharsets.UTF_8);
        assertTrue("the options sheet: Shuffle and Audio only as chips", browse.contains("new OptionChip(this, t, \"Shuffle\"")
                && browse.contains("chips.addView(quality.audioChip, lp);"));
        assertFalse("no switch rows left", browse.contains("private LinearLayout howRow("));
    }

    /** One wording for the scope line everywhere: "Remembered for this …" (a sheet said "Kept for this collection"). */
    @Test public void oneScopeWording() throws Exception {
        List<String> off = new ArrayList<>();
        try (Stream<Path> files = Files.list(Paths.get(SRC))) {
            for (Path p : (Iterable<Path>) files::iterator) {
                String s = new String(Files.readAllBytes(p), StandardCharsets.UTF_8);
                for (String bad : new String[] { "scoped(\"Kept\")", "scoped(\"Saved\")", "\"Kept for this", "\"Saved for this" })
                    if (s.contains(bad)) off.add(p.getFileName() + ": " + bad);
            }
        }
        assertEquals(new ArrayList<String>(), off);
        assertEquals("Remembered", SpeedSteps.VERB);
        String np = new String(Files.readAllBytes(Paths.get(SRC + "NowPlayingActivity.java")), StandardCharsets.UTF_8);
        assertTrue(np.contains("QualityControl.sheet(this, why.isEmpty() ? lexiconNow().scoped(SpeedSteps.VERB)"));
    }

    /** Phone 387: Home Alone, 24 min left, read "Play 1 h 43 min" on its page. With its place it says Resume. */
    @Test public void aFilmInProgressSaysResumeAndTheTimeLeft() throws Exception {
        org.json.JSONObject about = new org.json.JSONObject().put("kind", "movie").put("durationSec", 6174).put("resumeSec", 4782).put("watched", false);
        long resume = VideoHeader.resumeSec(about, 0, false);
        assertEquals(4782, resume);
        ItemPage.Button b = ItemPage.primary(false, false, resume, 6174, 1f, "Home Alone");
        assertEquals(ItemPage.Primary.RESUME, b.does);
        assertEquals("Resume", b.head);
        assertEquals("23 min left", b.time);
        ItemPage.Button none = ItemPage.primary(false, false, VideoHeader.resumeSec(new org.json.JSONObject().put("kind", "movie"), 0, false), 6174, 1f, "Home Alone");
        assertEquals("without its place: Play and its length", ItemPage.Primary.PLAY, none.does);
    }
}
