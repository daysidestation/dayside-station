package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

/** The quality badge (playback context plan 2, Task 18), from the spec's examples. */
public class QualityBadgeTest {
    @Test public void atOrAboveTheBestSaysNothing() {
        assertEquals("", QualityBadge.text("1080", "1080", false, false));
        assertEquals("a 720p item at its best (direct)", "", QualityBadge.text("720", "720", false, false));
        assertEquals("", QualityBadge.text("", "1080", false, false));
        assertEquals("no best announced", "", QualityBadge.text("480", "", false, false));
    }

    @Test public void belowTheBestSaysTheRung() {
        assertEquals("240p", QualityBadge.text("240", "1080", false, false));
        assertEquals("Audio only", QualityBadge.text("audio", "1080", false, false));
    }

    @Test public void anAutomaticStepHasAnArrow_aCeilingSaysCellular() {
        assertEquals("480p ↓", QualityBadge.text("480", "720", true, false));
        assertEquals("720p · cellular", QualityBadge.text("720", "1080", false, true));
    }

    @Test public void theFrameIsMeasuredOnTheLadder() {
        assertEquals("1080", QualityBadge.rungOfFrame(1920, 1080));
        assertEquals("720", QualityBadge.rungOfFrame(1280, 720));
        assertEquals("480", QualityBadge.rungOfFrame(854, 480));
        assertEquals("480", QualityBadge.rungOfFrame(848, 480));
        assertEquals("240", QualityBadge.rungOfFrame(426, 240));
        assertEquals("portrait", "720", QualityBadge.rungOfFrame(720, 1280));
        assertNull(QualityBadge.rungOfFrame(0, 0));
    }

    @Test public void whatPlaysIsAudioByItsTag_elseTheFrame_elseTheTag() {
        assertEquals("audio", QualityBadge.delivered("audio", 0, 0));
        assertEquals("360", QualityBadge.delivered("480", 640, 360));
        assertEquals("480", QualityBadge.delivered("480", 0, 0));
        assertEquals("", QualityBadge.delivered("auto", 0, 0));
    }

    @Test public void aQueueRowIsMarkedOnlyBelowItsBest() {
        java.util.List<String> options = java.util.Arrays.asList("auto", "1080", "720", "480", "audio");
        assertEquals("480p", QualityBadge.queueMark("480", options));
        assertEquals("Audio only", QualityBadge.queueMark("audio", options));
        assertEquals("", QualityBadge.queueMark("1080", options));
        assertEquals("", QualityBadge.queueMark("auto", options));
        assertEquals("", QualityBadge.queueMark(null, java.util.Collections.<String>emptyList()));
    }
}
