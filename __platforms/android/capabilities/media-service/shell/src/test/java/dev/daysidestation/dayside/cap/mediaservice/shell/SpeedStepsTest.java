package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

/** The speed control's one scope line (phone 376): from the lexicon, once; nothing when nothing keeps the speed. */
public class SpeedStepsTest {
    @Test public void thePresetsAreHalfToThree() {
        assertArrayEquals(new float[] { 0.5f, 0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f, 2.5f, 3f }, SpeedSteps.PRESETS, 0f);
    }

    @Test public void theScopeLineIsTheLexicons() {
        assertEquals("Remembered for this poem collection", SpeedSteps.scopeLine(SpeedSteps.Scope.BOOK, HomeWords.POEMS.words()));
        assertEquals("Remembered for this course", SpeedSteps.scopeLine(SpeedSteps.Scope.BOOK, HomeWords.COURSE.words()));
        assertEquals("never \"this book\" for a poem collection", false,
                SpeedSteps.scopeLine(SpeedSteps.Scope.BOOK, HomeWords.POEMS.words()).contains("book"));
        assertEquals("Remembered for this episode", SpeedSteps.scopeLine(SpeedSteps.Scope.VIDEO, HomeWords.SHOW.words()));
        assertEquals("Remembered for this video", SpeedSteps.scopeLine(SpeedSteps.Scope.VIDEO, null));
        assertEquals("", SpeedSteps.scopeLine(SpeedSteps.Scope.NONE, HomeWords.POEMS.words()));
    }

    /** The default row's unit is a track's: a video home gave no word of its own is a video. */
    @Test public void aVideoWithNoWordOfItsOwnIsAVideo() {
        dev.daysidestation.dayside.shellkit.Lexicon.Words none = dev.daysidestation.dayside.shellkit.Lexicon.DEFAULT;
        dev.daysidestation.dayside.shellkit.Lexicon.Words unknown = HomeWords.facts("unknown", "collection", "collections", "track", "tracks", "collection", false).words();
        for (dev.daysidestation.dayside.shellkit.Lexicon.Words w : new dev.daysidestation.dayside.shellkit.Lexicon.Words[] { none, unknown }) {
            assertEquals("Remembered for this video", SpeedSteps.scopeLine(SpeedSteps.Scope.VIDEO, w));
            assertEquals("Just this video", SpeedSteps.justThis(true, w));
            assertEquals("Just this track", SpeedSteps.justThis(false, w));
        }
        assertEquals("Just this episode", SpeedSteps.justThis(true, HomeWords.SHOW.words()));
        assertEquals("a music video is a track", "Just this track", SpeedSteps.justThis(true, HomeWords.ALBUM.words()));
    }

    /** A screen's speed is kept for the item's collection; a video home gave no word of its own is "this video". */
    @Test public void aScreensLineIsTheCollectionsOrThisVideo() {
        dev.daysidestation.dayside.shellkit.Lexicon.Words none = dev.daysidestation.dayside.shellkit.Lexicon.DEFAULT;
        assertEquals("Remembered for this video", SpeedSteps.screenLine(true, none));
        assertEquals("Remembered for this video", SpeedSteps.screenLine(true, null));
        assertEquals("Remembered for this course", SpeedSteps.screenLine(true, HomeWords.COURSE.words()));
        assertEquals("Remembered for this show", SpeedSteps.screenLine(true, HomeWords.SHOW.words()));
        assertEquals("Remembered for this poem collection", SpeedSteps.screenLine(false, HomeWords.POEMS.words()));
        assertEquals("Remembered for this collection", SpeedSteps.screenLine(false, none));
    }

    @Test public void nowPlayingAsksForAScreensLine() throws Exception {
        String np = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(np.contains("SpeedSteps.screenLine(isVideo(), lexiconNow())"));
    }
}
