package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.util.Arrays;

import org.junit.Test;

/** The quality words: labels and the reason line (the control is QualityControl). */
public class QualityRowsTest {
    static ContextQuality.Answer answer(String q, String source, boolean capped, String... options) {
        return new ContextQuality.Answer(q, source, "down", Arrays.asList(options), null, "", capped);
    }

    @Test public void theLabels() {
        assertEquals("Auto", QualityRows.label("auto"));
        assertEquals("Auto", QualityRows.label(null));
        assertEquals("720p", QualityRows.label("720"));
        assertEquals("Audio only", QualityRows.label("audio"));
        assertEquals("stepped down: slow connection", QualityRows.STEPPED);
    }

    @Test public void theReasonComesFromTheSource_aCeilingFirst() {
        assertEquals("set for this course", QualityRows.reason(answer("480", "remembered", false), HomeWords.COURSE.words()));
        assertEquals("set for this course", QualityRows.reason(answer("480", "rememberedDefault", false), HomeWords.COURSE.words()));
        assertEquals("set for this album", QualityRows.reason(answer("480", "remembered", false), HomeWords.ALBUM.words()));
        assertEquals("household setting for this show", QualityRows.reason(answer("480", "collection", false), HomeWords.SHOW.words()));
        assertEquals("cellular limit", QualityRows.reason(answer("720", "class", true), HomeWords.COURSE.words()));
        assertEquals("", QualityRows.reason(answer("auto", "class", false), HomeWords.COURSE.words()));
        assertEquals("720p · cellular limit", QualityRows.summary(answer("720", "class", true), "720", HomeWords.SHOW.words()));
        assertEquals("Auto", QualityRows.summary(answer("auto", "class", false), "auto", HomeWords.SHOW.words()));
    }
}
