package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import org.junit.Test;

/** A title's section (phone 370): a prefix its season's episodes share becomes the section; the rest is the title. */
public class TitlePartsTest {
    private static final List<String> SEASON = Arrays.asList(
            "The Goal of Sexual Integration - Introduction",
            "The Goal of Sexual Integration - Why Talking to Kids About Sex Is Challenging",
            "The Goal of Sexual Integration - What Sexual Integration Is and Why Does It Matter",
            "Talking About Bodies - The Early Years",
            "Talking About Bodies - Puberty",
            "Questions & Answers - Live Session");

    @Test public void aSharedPrefixIsTheSection() {
        TitleParts p = TitleParts.split(SEASON.get(1), SEASON);
        assertEquals("The Goal of Sexual Integration", p.section);
        assertEquals("Why Talking to Kids About Sex Is Challenging", p.title);
        assertTrue(p.split());
        assertEquals("Puberty", TitleParts.split("Talking About Bodies - Puberty", SEASON).title);
    }

    @Test public void aPrefixOnlyThisTitleHasIsNoSection() {
        TitleParts p = TitleParts.split("Questions & Answers - Live Session", SEASON);
        assertFalse(p.split());
        assertEquals("", p.section);
        assertEquals("Questions & Answers - Live Session", p.title);
    }

    @Test public void noSiblingsNoSplit() {
        assertFalse(TitleParts.split(SEASON.get(1), Collections.emptyList()).split());
        assertFalse(TitleParts.split(SEASON.get(1), null).split());
        assertFalse("itself only", TitleParts.split(SEASON.get(1), Collections.singletonList(SEASON.get(1))).split());
    }

    @Test public void aColonSplitsToo() {
        List<String> s = Arrays.asList("Module 1: Foundations", "Module 1: Practice", "Module 2: Review");
        TitleParts p = TitleParts.split("Module 1: Practice", s);
        assertEquals("Module 1", p.section);
        assertEquals("Practice", p.title);
        assertFalse(TitleParts.split("Module 2: Review", s).split());
    }

    /** A " - " in the middle of a title that nothing else shares stays where it is. */
    @Test public void anUnsharedDashInTheMiddleStays() {
        List<String> s = Arrays.asList("Rock - Paper - Scissors", "Paper Planes", "Rocks and Stones");
        assertEquals("Rock - Paper - Scissors", TitleParts.split("Rock - Paper - Scissors", s).title);
        assertFalse(TitleParts.split("Rock - Paper - Scissors", s).split());
        assertEquals("", TitleParts.split("", s).title);
    }

    /** A classical movement (phone 371): "<work>: II. Romance" splits on its own; "Song: Remix" needs a sibling. */
    @Test public void aMovementSplitsFromItsWork() {
        TitleParts p = TitleParts.split("Piano Concerto No. 1 in E Minor, Op. 11: II. Romance. Larghetto", Collections.emptyList());
        assertEquals("Piano Concerto No. 1 in E Minor, Op. 11", p.section);
        assertEquals("II. Romance. Larghetto", p.title);
        assertEquals("Symphony No. 5", TitleParts.split("Symphony No. 5: 1. Allegro con brio", null).section);
        assertEquals("IV. Finale", TitleParts.split("Quartet in D: IV. Finale", null).title);
        assertFalse(TitleParts.split("Song: Remix", Collections.emptyList()).split());
        assertFalse("a word that looks Roman is not a movement", TitleParts.split("Live: I Will Survive", null).split());
        assertTrue("a sibling shares it", TitleParts.split("Song: Remix", Arrays.asList("Song: Remix", "Song: Acoustic")).split());
    }
}
