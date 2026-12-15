package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

import java.util.ArrayList;
import java.util.List;

public class PlaySettingsTest {
    /** Home's settings layer as a list of what was posted. */
    private static final class Fake implements PlaySettings.Client {
        final List<String> posted = new ArrayList<>();

        @Override public ContextSpeed.Saved speed(String scope, float rate) { posted.add("speed " + scope + " " + rate); return ContextSpeed.Saved.SAVED; }

        @Override public ContextSpeed.Saved quality(String scope, String quality) { posted.add("quality " + scope + " " + quality); return ContextSpeed.Saved.SAVED; }

        @Override public void shuffle(boolean on) { posted.add("shuffle " + on); }
    }

    @Test public void aSheetChangeIsRecordedForTheCollectionAndPlaysNothing() {
        Fake home = new Fake();
        PlaySettings ps = new PlaySettings(1f, "auto", home, Runnable::run);
        ps.speed(2f);
        ps.quality("audio");
        ps.shuffle(true);
        assertEquals(java.util.Arrays.asList("speed collection 2.0", "quality collection audio", "shuffle true"), home.posted);
        assertEquals(2f, ps.rate(), 0.001f);
        assertEquals("audio", ps.quality());
        assertTrue(ps.shuffle());
    }

    @Test public void playUsesTheChosenSpeedAndQualityAfterTheyReachedHome() {
        Fake home = new Fake();
        List<Runnable> queued = new ArrayList<>();
        PlaySettings ps = new PlaySettings(1f, "auto", home, queued::add);
        ps.speed(1.5f);
        ps.quality("480");
        String[] started = new String[1];
        ps.play((r, q, sh) -> started[0] = r + " " + q + " " + sh);
        assertNull("nothing runs before the choices", started[0]);
        for (Runnable r : queued) r.run();
        assertEquals(java.util.Arrays.asList("speed collection 1.5", "quality collection 480"), home.posted);
        assertEquals("1.5 480 false", started[0]);
    }

    @Test public void homesAnswerIsShownNeverRecordedBack() {
        Fake home = new Fake();
        PlaySettings ps = new PlaySettings(1f, "auto", home, Runnable::run);
        ps.answered(2f, "720");
        assertEquals(2f, ps.rate(), 0.001f);
        assertEquals("720", ps.quality());
        assertTrue(home.posted.isEmpty());
        ps.speed(2f);
        assertTrue("the same speed again is no choice", home.posted.isEmpty());
    }
}
