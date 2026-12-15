package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

/** The media box's shape comes from what is shown, never from the layout mode (phone 371). */
public class MediaShapeTest {
    /** Each kind's default shape, before any picture loads. */
    @Test public void everyKindHasADefaultShape() {
        assertEquals(MediaShape.Shape.LANDSCAPE, MediaShape.defaultShape(MediaShape.Kind.TV_EPISODE));
        assertEquals(MediaShape.Shape.LANDSCAPE, MediaShape.defaultShape(MediaShape.Kind.COURSE_LESSON));
        assertEquals(MediaShape.Shape.LANDSCAPE, MediaShape.defaultShape(MediaShape.Kind.FILM));
        assertEquals(MediaShape.Shape.LANDSCAPE, MediaShape.defaultShape(MediaShape.Kind.CLIP));
        assertEquals(MediaShape.Shape.LANDSCAPE, MediaShape.defaultShape(MediaShape.Kind.SESSION));
        assertEquals(MediaShape.Shape.SQUARE, MediaShape.defaultShape(MediaShape.Kind.TRACK));
        assertEquals(MediaShape.Shape.SQUARE, MediaShape.defaultShape(MediaShape.Kind.AUDIOBOOK));
        assertEquals(MediaShape.Shape.SQUARE, MediaShape.defaultShape(MediaShape.Kind.TALK));
        assertEquals(MediaShape.Shape.NONE, MediaShape.defaultShape(MediaShape.Kind.TEXT));
    }

    /** Width over height into its bucket; a vertical one only for video. */
    @Test public void everyRatioHasABucket() {
        assertEquals(MediaShape.Shape.LANDSCAPE, MediaShape.bucket(16f / 9f, true));
        assertEquals(MediaShape.Shape.LANDSCAPE, MediaShape.bucket(1.3f, false));
        assertEquals(MediaShape.Shape.SQUARE, MediaShape.bucket(1f, false));
        assertEquals(MediaShape.Shape.SQUARE, MediaShape.bucket(1.1f, false));
        assertEquals(MediaShape.Shape.SQUARE, MediaShape.bucket(0.9f, false));
        assertEquals("between square and landscape: the nearer", MediaShape.Shape.SQUARE, MediaShape.bucket(1.15f, false));
        assertEquals(MediaShape.Shape.LANDSCAPE, MediaShape.bucket(1.25f, false));
        assertEquals(MediaShape.Shape.TALL, MediaShape.bucket(2f / 3f, false));
        assertEquals(MediaShape.Shape.TALL, MediaShape.bucket(0.8f, false));
        assertEquals("a tall cover is tall, never vertical video", MediaShape.Shape.TALL, MediaShape.bucket(0.5f, false));
        assertEquals(MediaShape.Shape.VERTICAL, MediaShape.bucket(9f / 16f, true));
        assertEquals(MediaShape.Shape.NONE, MediaShape.bucket(0f, true));
    }

    /** An audio item's box is square (height over width 1); a landscape one is clamped 16:9 to 2.39:1. */
    @Test public void theBoxRatio() {
        assertEquals(1f, MediaShape.boxRatio(MediaShape.Shape.SQUARE, 0f), 0.001f);
        assertEquals(1f, MediaShape.boxRatio(MediaShape.Shape.NONE, 0f), 0.001f);
        assertEquals(9f / 16f, MediaShape.boxRatio(MediaShape.Shape.LANDSCAPE, 0f), 0.001f);
        assertEquals("taller than 16:9 is clamped", 9f / 16f, MediaShape.boxRatio(MediaShape.Shape.LANDSCAPE, 4f / 3f), 0.001f);
        assertEquals("wider than 2.39:1 is clamped", 1f / 2.39f, MediaShape.boxRatio(MediaShape.Shape.LANDSCAPE, 3f), 0.001f);
        assertEquals(1f / 2f, MediaShape.boxRatio(MediaShape.Shape.LANDSCAPE, 2f), 0.001f);
        assertEquals(1.5f, MediaShape.boxRatio(MediaShape.Shape.TALL, 2f / 3f), 0.001f);
        assertTrue(MediaShape.inset(MediaShape.Shape.SQUARE));
        assertTrue(MediaShape.inset(MediaShape.Shape.TALL));
        assertFalse(MediaShape.inset(MediaShape.Shape.LANDSCAPE));
    }

    /** A loaded picture whose shape differs from its box is fitted inside it with a fill; the box never reshapes. */
    @Test public void aMismatchIsFittedWithAFill() {
        assertFalse(MediaShape.fitWithFill(1f, 1f));
        assertFalse(MediaShape.fitWithFill(1f, 1.04f));
        assertTrue("a square cover in a landscape box", MediaShape.fitWithFill(16f / 9f, 1f));
        assertTrue("a tall cover in a square box", MediaShape.fitWithFill(1f, 2f / 3f));
        assertFalse("unknown: nothing to fill", MediaShape.fitWithFill(1f, 0f));
    }

    /** The transport is symmetric: skips on both sides or neither; Next always has its place (dimmed when none). */
    @Test public void theTransportIsSymmetric() {
        for (MediaShape.Kind k : MediaShape.Kind.values()) {
            MediaShape.Transport t = MediaShape.transport(k);
            assertEquals(k.name(), t.back > 0, t.forward > 0);
            assertEquals(k.name() + ": prev and next together", t.prev, t.next);
        }
        assertEquals(0, MediaShape.transport(MediaShape.Kind.TRACK).back);
        assertTrue(MediaShape.transport(MediaShape.Kind.TRACK).next);
        assertEquals(15, MediaShape.transport(MediaShape.Kind.AUDIOBOOK).back);
        assertEquals(30, MediaShape.transport(MediaShape.Kind.AUDIOBOOK).forward);
        assertFalse("a film has no prev or next", MediaShape.transport(MediaShape.Kind.FILM).next);
    }

    /**
     * Phone 372, music on a 360 x 780 dp screen (3.0 px/dp): header ends at 86 dp, the player's foot at 720. The
     * cover takes what the fixed text stack and the deck leave, the text 16 dp under it and 20 dp over the bar.
     */
    @Test public void musicsCoverTakesTheRoom() {
        int d = 3;
        // Roboto's line height is about 1.17 em.
        int context = Math.round(14 * 1.17f * d), work = Math.round(12 * 1.17f * d), title = Math.round(22 * 1.17f * d),
                artist = Math.round(16 * 1.17f * d);
        int stack = NowPlayingFrame.musicStackPx(context, work, title, artist, d);
        assertEquals(context + work + 2 * title + artist + (4 + 2 + 4) * d, stack);
        int deck = NowPlayingFrame.MUSIC_UNDER_COVER_DP * d + stack + NowPlayingFrame.MUSIC_OVER_BAR_DP * d + 248 * d;
        int avail = (720 - 86 - NowPlayingFrame.GAP_UNDER_MEDIA_DP) * d;
        int side = Presentation.stackHeight(360 * d, MediaShape.INSET_DP * d, avail - deck, 0, 0, 1f);
        assertTrue("cover " + side / d + " dp", side >= 225 * d);
        assertEquals(16, NowPlayingFrame.MUSIC_UNDER_COVER_DP);
        assertEquals(20, NowPlayingFrame.MUSIC_OVER_BAR_DP);
        // A tall phone: width-capped at 328 dp, the slack split above the cover and under the deck.
        assertEquals(328 * d, Presentation.stackHeight(360 * d, MediaShape.INSET_DP * d, 2000 * d - deck, 0, 0, 1f));
    }

    /**
     * Phone 373's real frame (dp): header ends 86, the player's foot 720 (634 tall); the deck as measured on the
     * device: the block 111 + its 16 dp margin, the 20 dp status slot, bar to bottom row 248 (450 to 698). The cover
     * is then 227 dp, and with no width cap reached nothing is left for slack above it or under the deck.
     */
    @Test public void phone373sFrameGivesTheCoverItsRoom() {
        int d = 3;
        int player = (720 - 86) * d;
        int deck = (16 + 111 + 20 + 248) * d;
        int side = Presentation.stackHeight(360 * d, MediaShape.INSET_DP * d, player, deck, 12 * d, 1f);
        assertEquals(227 * d, side);
        assertTrue(side >= 225 * d);
        assertEquals("no slack", 0, player - (12 * d + side) - deck);
        // A taller phone: width-capped, the slack split by the player's centring.
        assertEquals(328 * d, Presentation.stackHeight(360 * d, 16 * d, (900 - 86) * d, deck, 12 * d, 1f));
    }
}
