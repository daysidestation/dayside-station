package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class PlayWordsTest {
    @Test public void aBareActionIsItsOwnHeadAndSaysNothingElse() {
        PlayWords w = PlayWords.of("Play");
        assertEquals("Play", w.head);
        assertEquals("Play", w.headLong);
        assertEquals("", w.time);
        assertEquals("Play", w.spoken);
        assertNull(w.headTitled);
    }

    @Test public void shuffleNamesTheCollection() {
        assertEquals("Shuffle How to Talk to Kids", PlayWords.shuffle("  How to Talk to Kids ").head);
        assertEquals("Shuffle ", PlayWords.shuffle(null).head);
    }

    @Test public void theSpeedIsOnlyNotedWhenItIsNotOne() {
        assertEquals("", PlayWords.speedNote(1f));
        assertEquals("", PlayWords.speedNote(-1f));
        assertEquals("2×", PlayWords.speedNote(2f));
        assertEquals("1.25×", PlayWords.speedNote(1.25f));
        assertEquals("at 1.25 times", PlayWords.spokenSpeed(1.25f));
        assertEquals("", PlayWords.spokenSpeed(1f));
    }

    @Test public void aSpeedIsHeldToTheRangeAndToFiftieths() {
        assertEquals(1f, PlayWords.clampSpeed(Float.NaN), 0f);
        assertEquals(0.5f, PlayWords.clampSpeed(0.1f), 0f);
        assertEquals(3f, PlayWords.clampSpeed(9f), 0f);
        assertEquals(1.25f, PlayWords.clampSpeed(1.26f), 0.0001f);
    }

    @Test public void qualityIdsAreTheLaddersAndLabelsSayThemPlainly() {
        assertEquals("720", PlayQuality.id("720p"));
        assertEquals("audio", PlayQuality.id(" AUDIO "));
        assertNull(PlayQuality.id("huge"));
        assertEquals("Audio only", PlayQuality.label("audio"));
        assertEquals("Auto", PlayQuality.label(null));
        assertEquals("480p", PlayQuality.label("480"));
    }
}
