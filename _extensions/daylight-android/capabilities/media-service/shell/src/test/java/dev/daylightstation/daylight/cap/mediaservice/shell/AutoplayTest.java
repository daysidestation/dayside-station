package dev.daylightstation.daylight.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

import org.junit.Test;

/**
 * Phone 389, the owner: Three Little Pigs ran on into E37 "Old King Cole". Play through, or stop after this: one row on
 * Now playing, kept per collection, and off means the player stops on the item's last frame, the queue unmoved.
 */
public class AutoplayTest {
    private static final String SRC = "src/main/java/dev/daylightstation/daylight/cap/mediaservice/shell/";

    private static String src(String f) throws Exception { return new String(Files.readAllBytes(Paths.get(SRC + f)), StandardCharsets.UTF_8); }

    @Test public void onForShowsPlaylistsAndAudioOffForFilms() {
        assertEquals(Autoplay.Kind.SHOW, Autoplay.kind(true, true, ""));
        assertEquals(Autoplay.Kind.PLAYLIST, Autoplay.kind(true, false, "list-1"));
        assertEquals(Autoplay.Kind.FILM, Autoplay.kind(true, false, ""));
        assertEquals(Autoplay.Kind.AUDIO, Autoplay.kind(false, true, ""));
        assertTrue(Autoplay.on(null, Autoplay.Kind.SHOW));
        assertTrue(Autoplay.on(null, Autoplay.Kind.PLAYLIST));
        assertTrue(Autoplay.on(null, Autoplay.Kind.AUDIO));
        assertFalse(Autoplay.on(null, Autoplay.Kind.FILM));
        assertFalse("kept off", Autoplay.on("off", Autoplay.Kind.SHOW));
        assertTrue("kept on", Autoplay.on("on", Autoplay.Kind.FILM));
    }

    @Test public void keptPerCollection() {
        assertEquals("list:l1", Autoplay.key(Autoplay.Kind.SHOW, "l1", "plex:9", ""));
        assertEquals("show:plex:9", Autoplay.key(Autoplay.Kind.SHOW, "", "plex:9", "Season 1"));
        assertEquals(Autoplay.FILMS, Autoplay.key(Autoplay.Kind.FILM, "", "", "Home Alone"));
        assertEquals("album:kind of blue", Autoplay.key(Autoplay.Kind.AUDIO, "", "", "Kind of Blue"));
        assertEquals("never empty: a choice always has a place", "kind:audio", Autoplay.key(Autoplay.Kind.AUDIO, "", "", ""));
    }

    @Test public void theRowSaysWhatComesNext() {
        assertEquals("E38 · Old King Cole", Autoplay.next(38, "Old King Cole"));
        assertEquals("Old King Cole", Autoplay.next(0, "Old King Cole"));
        assertFalse("a screen cannot be told: no switch that does nothing", Autoplay.shown(true, true));
        assertFalse("nothing next: it stops either way", Autoplay.shown(false, false));
        assertTrue(Autoplay.shown(false, true));
    }

    @Test public void offStopsOnTheLastFrameAndTheQueueStays() throws Exception {
        assertTrue(Autoplay.pauseAtEnd(false, false));
        assertTrue("the sleep timer's end of this", Autoplay.pauseAtEnd(true, true));
        assertFalse(Autoplay.pauseAtEnd(false, true));
        String svc = src("DaylightMediaService.java");
        assertTrue("ExoPlayer's own pause at the end: no skip to the next and pause there",
                svc.contains("player.setPauseAtEndOfMediaItems(pause)"));
        assertTrue("the sleep timer shares it", svc.contains("callback.sleep.setPauseAtEndSink(on -> { sleepEndOfItem = on; applyPauseAtEnd(\"sleep\"); })"));
        assertTrue("every item, and every change of the choice", svc.contains("onMediaItemTransition(MediaItem item, int reason) { applyPauseAtEnd(\"item\"); }")
                && svc.contains("registerOnSharedPreferenceChangeListener(autoplayChanged)"));
        assertTrue(svc.contains("\"media.ended\"") && svc.contains(".put(\"advanced\", false)"));
        assertTrue("no crossfade into the next", src("CrossfadeEngine.java").contains("if (main.getPauseAtEndOfMediaItems()) { releaseTail(); return; }"));
    }

    @Test public void autoplayIsHeldOnNext() throws Exception {
        String np = src("NowPlayingActivity.java");
        assertTrue("a long press on Next flips it", np.contains("next.setOnLongClickListener(v -> nextHeld());"));
        assertTrue("off wears a struck-through Next", np.contains("R.drawable.daylight_np_next_off"));
        assertTrue("logged", np.contains("note(\"np.autoplay\", \"on\", on, \"scope\", scope, \"from\", \"next-hold\")"));
        assertFalse("no row of its own on the deck", np.contains("ThenRow"));
    }

    /** Phone 389: a 4:3 cartoon took the height and the bottom row ran past the window. The media gives way. */
    @Test public void theMediaLeavesTheDeckItsRoom() throws Exception {
        assertEquals(1400, NowPlayingFrame.mediaRoom(2000, 600, 288));
        assertEquals("never under its floor", 288, NowPlayingFrame.mediaRoom(800, 700, 288));
        assertEquals("no bound stays none", 0, NowPlayingFrame.mediaRoom(0, 600, 288));
        String np = src("NowPlayingActivity.java");
        assertTrue(np.contains("artFrame.setDeckNeed(this::deckNeed);"));
        assertTrue(np.contains("NavClearance.apply(root, root.getPaddingBottom())"));
        assertTrue(src("BrowseActivity.java").contains("NavClearance.apply(page, page.getPaddingBottom())"));
    }
}
