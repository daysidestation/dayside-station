package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

/**
 * The presentation resolver's table (the owner's MECE table): one case per art shape and place, every case held to
 * the same deck rules. A phone 412 dp wide (1080 px at 2.625), a 780 dp player, a 16 dp inset, 12 dp under the header.
 */
public class PresentationTest {
    private static final int W = 412, H = 780, INSET = 16, GAP = 12;
    /** A deck: the block, the status slot, the bar, the transport and the icon row. */
    private static final int DECK = 300;

    private static final Presentation.Place[] PLACES = Presentation.Place.values();

    /** Shape into layout: the whole table, both places. */
    @Test public void everyShapeHasOneLayoutInEveryPlace() {
        for (Presentation.Place p : PLACES) {
            assertEquals(Presentation.Layout.LANDSCAPE, Presentation.of(MediaShape.Shape.LANDSCAPE, MediaShape.Shape.LANDSCAPE, p, false).layout);
            assertEquals("a film's poster is a poster, never a 16:9 band", Presentation.Layout.POSTER,
                    Presentation.of(MediaShape.Shape.TALL, MediaShape.Shape.LANDSCAPE, p, false).layout);
            assertEquals(Presentation.Layout.COVER, Presentation.of(MediaShape.Shape.SQUARE, MediaShape.Shape.SQUARE, p, false).layout);
            assertEquals(Presentation.Layout.VERTICAL, Presentation.of(MediaShape.Shape.VERTICAL, MediaShape.Shape.LANDSCAPE, p, false).layout);
            assertEquals("idle: the shelf, whatever was last loaded", Presentation.Layout.SHELF,
                    Presentation.of(MediaShape.Shape.LANDSCAPE, MediaShape.Shape.LANDSCAPE, p, true).layout);
        }
    }

    /** No art: the kind's own shape, with its glyph in the box. */
    @Test public void noArtIsTheKindsShapeWithItsGlyph() {
        Presentation film = Presentation.of(MediaShape.Shape.NONE, MediaShape.Shape.TALL, Presentation.Place.SCREEN, false);
        assertEquals(Presentation.Layout.POSTER, film.layout);
        assertTrue(film.glyph);
        Presentation episode = Presentation.of(MediaShape.Shape.NONE, MediaShape.Shape.LANDSCAPE, Presentation.Place.PHONE, false);
        assertEquals(Presentation.Layout.LANDSCAPE, episode.layout);
        assertTrue(episode.glyph);
        Presentation text = Presentation.of(MediaShape.Shape.NONE, MediaShape.Shape.NONE, Presentation.Place.PHONE, false);
        assertEquals("nothing known: the square with the glyph", Presentation.Layout.COVER, text.layout);
        assertTrue(text.glyph);
        assertFalse(Presentation.of(MediaShape.Shape.SQUARE, MediaShape.Shape.SQUARE, Presentation.Place.PHONE, false).glyph);
    }

    /** The box before the picture and with it: home's shape is the kind's shape first, then the art's, so nothing moves. */
    @Test public void homesShapeIsTheSameBoxBeforeAndAfterThePicture() {
        for (MediaShape.Shape s : new MediaShape.Shape[] { MediaShape.Shape.LANDSCAPE, MediaShape.Shape.TALL, MediaShape.Shape.VERTICAL }) {
            Presentation before = Presentation.of(MediaShape.Shape.NONE, s, Presentation.Place.SCREEN, false);
            Presentation after = Presentation.of(s, s, Presentation.Place.SCREEN, false);
            assertTrue(before.glyph);
            assertFalse(after.glyph);
            assertEquals(before.layout, after.layout);
            assertArrayEquals(before.box(1080, 48, 1900, 900, 36, 0f, 3f), after.box(1080, 48, 1900, 900, 36, 0f, 3f));
        }
    }

    /** Only landscape runs full bleed; the leftover under the block is landscape's alone; the stacked three centre. */
    @Test public void bleedAndStackFollowTheLayout() {
        for (Presentation.Layout l : Presentation.Layout.values()) {
            Presentation p = Presentation.ofLayout(l, Presentation.Place.SCREEN);
            assertEquals(l.name(), l == Presentation.Layout.LANDSCAPE, p.bleed());
            assertEquals(l.name(), l == Presentation.Layout.LANDSCAPE, p.leftoverUnder());
            assertEquals(l.name(), l == Presentation.Layout.POSTER || l == Presentation.Layout.COVER || l == Presentation.Layout.VERTICAL, p.stacked());
            assertEquals(l.name(), l == Presentation.Layout.SHELF, p.stageFills());
        }
    }

    /** Each layout's box shape: landscape its picture's (16:9 to 2.39:1), poster 2:3, cover 1:1, vertical 9:16. */
    @Test public void eachLayoutHasItsBoxShape() {
        Presentation.Place s = Presentation.Place.SCREEN;
        assertEquals(9f / 16f, Presentation.ofLayout(Presentation.Layout.LANDSCAPE, s).boxRatio(0f), 0.001f);
        assertEquals(1f / 2.39f, Presentation.ofLayout(Presentation.Layout.LANDSCAPE, s).boxRatio(3f), 0.001f);
        assertEquals(1.5f, Presentation.ofLayout(Presentation.Layout.POSTER, s).boxRatio(0f), 0.001f);
        assertEquals("a poster box is 2:3 whatever the picture", 1.5f, Presentation.ofLayout(Presentation.Layout.POSTER, s).boxRatio(0.7f), 0.001f);
        assertEquals(1f, Presentation.ofLayout(Presentation.Layout.COVER, s).boxRatio(0.7f), 0.001f);
        assertEquals(16f / 9f, Presentation.ofLayout(Presentation.Layout.VERTICAL, s).boxRatio(0f), 0.001f);
    }

    /**
     * The geometry table: every playing case, both places, under the same rules. The box fits the width inside its
     * margins; nothing overflows; a stacked box takes exactly what the deck leaves (no slack band) until the width caps
     * it; and the box is the same before and after the picture loads (zero first-draw shift).
     */
    @Test public void everyCaseKeepsTheSameDeckRules() {
        for (Presentation.Place place : PLACES) {
            for (Presentation.Layout l : new Presentation.Layout[] { Presentation.Layout.LANDSCAPE, Presentation.Layout.POSTER,
                    Presentation.Layout.COVER, Presentation.Layout.VERTICAL }) {
                Presentation p = Presentation.ofLayout(l, place);
                String c = l + "/" + place;
                int[] box = p.box(W, INSET, H, DECK, GAP, 0f);
                int[] loaded = p.box(W, INSET, H, DECK, GAP, l == Presentation.Layout.LANDSCAPE ? 16f / 9f : 0.66f);
                assertArrayEquals(c + ": the box before the picture is the box after it", box, loaded);
                int room = p.bleed() ? W : W - 2 * INSET;
                assertTrue(c + ": inside the width", box[0] <= room);
                assertTrue(c + ": nothing overflows", box[1] + GAP + DECK <= H);
                int slack = H - box[1] - GAP - DECK;
                if (p.stacked() && box[0] < room) assertEquals(c + ": no slack band", 0, slack, 1);
                // A screen's landscape art is cropped to its rail (aScreensLandscapeArtIsCapped); every other box keeps its shape.
                if (!(p.bleed() && place == Presentation.Place.SCREEN))
                    assertEquals(c + ": the box keeps its shape", p.boxRatio(0f), box[1] / (float) box[0], 0.02f);
            }
        }
    }

    /** A short player: the stacked box shrinks; it never pushes the deck off the screen. */
    @Test public void aShortPlayerShrinksTheBoxNotTheDeck() {
        Presentation poster = Presentation.ofLayout(Presentation.Layout.POSTER, Presentation.Place.SCREEN);
        int[] box = poster.box(W, INSET, 500, DECK, GAP, 0f);
        assertEquals(500 - DECK - GAP, box[1], 1);
        assertEquals(Math.round(box[1] / 1.5f), box[0]);
    }

    /** A screen's landscape art is capped (the remote's art rail); this phone's is not. */
    @Test public void aScreensLandscapeArtIsCapped() {
        int[] screen = Presentation.ofLayout(Presentation.Layout.LANDSCAPE, Presentation.Place.SCREEN).box(W, INSET, H, DECK, GAP, 0f);
        int[] phone = Presentation.ofLayout(Presentation.Layout.LANDSCAPE, Presentation.Place.PHONE).box(W, INSET, H, DECK, GAP, 0f);
        assertEquals(W, screen[0]);
        assertTrue(screen[1] <= NowPlayingFrame.REMOTE_ART_MAX_DP);
        assertEquals(Math.round(W * 9f / 16f), phone[1]);
    }

    /** An idle screen: 0, 1 and 3 rails. No rail is clipped, the area scrolls when it overflows, the volume is the cluster's. */
    @Test public void anIdleScreenStacksItsRailsAboveTheRemote() {
        int cluster = 330;
        for (int[] rails : new int[][] { {}, { 232 }, { 232, 232, 120 } }) {
            Presentation.Idle idle = Presentation.idle(H, cluster, rails);
            String c = rails.length + " rails";
            assertTrue(c + ": volume in the remote cluster", idle.volumeInCluster);
            assertEquals(c + ": no rail clipped", 0, idle.clipped);
            int sum = 0;
            for (int i = 0; i < rails.length; i++) {
                assertEquals(c + ": rail " + i + " at its natural height", rails[i], idle.railHeights[i]);
                sum += rails[i];
            }
            if (rails.length == 0) {
                assertEquals("no history: nothing shown", 0, idle.historyHeight);
                assertFalse(idle.historyShown);
            } else {
                assertTrue(idle.historyShown);
                assertEquals(c + ": the history fills the space above the remote", H - cluster, idle.historyHeight);
                assertEquals(c + ": scrolls only when it overflows", sum > H - cluster, idle.scrolls);
            }
        }
    }

    /** The frame log names the case. */
    @Test public void theFrameLogNamesShapePlaceAndState() {
        assertEquals("layout=POSTER shape=TALL place=screen state=playing",
                Presentation.of(MediaShape.Shape.TALL, MediaShape.Shape.LANDSCAPE, Presentation.Place.SCREEN, false).describe());
        assertEquals("layout=SHELF shape=NONE place=screen state=idle",
                Presentation.of(MediaShape.Shape.NONE, MediaShape.Shape.NONE, Presentation.Place.SCREEN, true).describe());
    }
}
