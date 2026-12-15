package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.shellkit.Lexicon;
import org.junit.Test;

/** The speed control's one scope line (phone 376): from the lexicon, once; nothing when nothing keeps the speed. */
public class SpeedStepsTest {
    @Test public void thePresetsAreHalfToThree() {
        assertArrayEquals(new float[] { 0.5f, 0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f, 2.5f, 3f }, SpeedSteps.PRESETS, 0f);
    }

    @Test public void theScopeLineIsTheLexicons() {
        assertEquals("Remembered for this poem collection", SpeedSteps.scopeLine(SpeedSteps.Scope.BOOK, Lexicon.of(Lexicon.Kind.POEMS)));
        assertEquals("Remembered for this course", SpeedSteps.scopeLine(SpeedSteps.Scope.BOOK, Lexicon.of(Lexicon.Kind.COURSE)));
        assertEquals("never \"this book\" for a poem collection", false,
                SpeedSteps.scopeLine(SpeedSteps.Scope.BOOK, Lexicon.of(Lexicon.Kind.POEMS)).contains("book"));
        assertEquals("Remembered for this episode", SpeedSteps.scopeLine(SpeedSteps.Scope.VIDEO, Lexicon.of(Lexicon.Kind.SHOW)));
        assertEquals("Remembered for this item", SpeedSteps.scopeLine(SpeedSteps.Scope.VIDEO, null));
        assertEquals("", SpeedSteps.scopeLine(SpeedSteps.Scope.NONE, Lexicon.of(Lexicon.Kind.POEMS)));
    }
}
