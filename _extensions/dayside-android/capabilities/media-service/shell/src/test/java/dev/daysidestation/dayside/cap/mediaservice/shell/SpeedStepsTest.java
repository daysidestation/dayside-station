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
        assertEquals("Remembered for this track", SpeedSteps.scopeLine(SpeedSteps.Scope.VIDEO, null));
        assertEquals("", SpeedSteps.scopeLine(SpeedSteps.Scope.NONE, HomeWords.POEMS.words()));
    }
}
