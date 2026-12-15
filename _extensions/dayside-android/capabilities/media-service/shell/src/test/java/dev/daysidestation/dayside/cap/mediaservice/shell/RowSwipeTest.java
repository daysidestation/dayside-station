package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

import dev.daysidestation.dayside.shellkit.Lexicon;

/** A row's horizontal swipe (phone 370): left drills down to the row's page, right drills up to the page's parent. */
public class RowSwipeTest {
    private static final int SLOP = 24, WIDTH = 1000;
    private static final float FLING = 1500;

    /** A drag that is mostly vertical is the list's scroll, never the row's; a mostly horizontal one is the row's. */
    @Test public void theAngleDecidesWhoseDragItIs() {
        assertFalse("under the slop", RowSwipe.claims(20, 0, SLOP));
        assertTrue(RowSwipe.claims(-60, 10, SLOP));
        assertTrue(RowSwipe.claims(60, -30, SLOP));
        assertFalse("steeper than 32°", RowSwipe.claims(60, 40, SLOP));
        assertFalse("straight down", RowSwipe.claims(5, 200, SLOP));
    }

    /** Past 30 % of the row's width, or a fling its way, commits; otherwise it springs back. */
    @Test public void aThresholdOrAFlingCommits() {
        assertEquals(RowSwipe.Drill.DOWN, RowSwipe.decide(-310, WIDTH, 0, FLING));
        assertEquals(RowSwipe.Drill.UP, RowSwipe.decide(310, WIDTH, 0, FLING));
        assertEquals(RowSwipe.Drill.NONE, RowSwipe.decide(-290, WIDTH, 0, FLING));
        assertEquals("a fling left", RowSwipe.Drill.DOWN, RowSwipe.decide(-80, WIDTH, -2000, FLING));
        assertEquals("a fling right", RowSwipe.Drill.UP, RowSwipe.decide(80, WIDTH, 2000, FLING));
        assertEquals("a fling back against the drag", RowSwipe.Drill.NONE, RowSwipe.decide(-80, WIDTH, 2000, FLING));
        assertEquals("a slow drag", RowSwipe.Drill.NONE, RowSwipe.decide(-80, WIDTH, -400, FLING));
    }

    /** Down: a season row opens its season's page, an episode row its episode's page (as a hold or ›). */
    @Test public void downIsTheRowsOwnPage() {
        assertEquals("season", RowSwipe.downKind(true));
        assertEquals("episode", RowSwipe.downKind(false));
    }

    /** Up: the page's parent. Back to it when it opened this page, else opened by its route (a Continue card's page). */
    @Test public void upGoesToTheParentEvenWithNoStack() {
        RowSwipe.Up fromParent = RowSwipe.up("season", "c:plex:1", "c:plex:1", "show", "Finlayson-Fife Courses");
        assertTrue("its parent opened it: back", fromParent.back);
        RowSwipe.Up direct = RowSwipe.up("season", "", "c:plex:1", "show", "Finlayson-Fife Courses");
        assertFalse(direct.back);
        assertEquals("c:plex:1", direct.id);
        assertEquals("show", direct.kind);
        assertEquals("Finlayson-Fife Courses", direct.title);
        RowSwipe.Up fromElsewhere = RowSwipe.up("episode", "c:plex:9", "c:plex:5", "season", "How to Talk to Kids");
        assertFalse("opened from another page: the parent's route", fromElsewhere.back);
        RowSwipe.Up unknown = RowSwipe.up("season", "", "", "show", "");
        assertTrue("no parent known: back is all there is", unknown.back);
        assertNull(unknown.id);
    }

    /** The hint under the row, by the parent's noun from the lexicon. */
    @Test public void theHintSaysWhereItGoes() {
        assertEquals("Open ›", RowSwipe.hint(RowSwipe.Drill.DOWN, Lexicon.of(Lexicon.Kind.SHOW)));
        assertEquals("‹ Up to show", RowSwipe.hint(RowSwipe.Drill.UP, Lexicon.of(Lexicon.Kind.SHOW)));
        assertEquals("‹ Up to course", RowSwipe.hint(RowSwipe.Drill.UP, Lexicon.of(Lexicon.Kind.COURSE)));
        assertEquals("Up to course", RowSwipe.upAction(Lexicon.of(Lexicon.Kind.COURSE)));
        assertEquals("", RowSwipe.hint(RowSwipe.Drill.NONE, Lexicon.of(Lexicon.Kind.SHOW)));
    }

    /** A drag that starts on a list row is the row's; the header and anywhere else page to the neighbours. */
    @Test public void rowsAndTheHeaderSplitTheSwipes() {
        assertEquals(RowSwipe.Owner.ROW, RowSwipe.owner(true, true));
        assertEquals(RowSwipe.Owner.ROW, RowSwipe.owner(true, false));
        assertEquals(RowSwipe.Owner.PAGE, RowSwipe.owner(false, true));
        assertEquals(RowSwipe.Owner.NONE, RowSwipe.owner(false, false));
    }
}
