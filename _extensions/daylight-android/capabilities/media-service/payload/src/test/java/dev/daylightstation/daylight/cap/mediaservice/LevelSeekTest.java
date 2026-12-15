package dev.daylightstation.daylight.cap.mediaservice;

import static org.junit.Assert.*;

import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** The A–Z rail's and the scoped search's seek over a title-ordered level (2026-12-15). */
public class LevelSeekTest {
    private static final List<String> TITLES = Arrays.asList("'High Sign'", "7th Heaven", "The A-Team", "Abe", "Bambi",
            "The Birds", "Casablanca", "Émile", "Jaws", "Jim Keith", "Jim Knight", "Tolkien", "Zelig");

    private final List<Integer> reads = new ArrayList<>();

    private LevelSeek.Probe probe() {
        return skip -> { reads.add(skip); return skip < TITLES.size() ? TITLES.get(skip) : null; };
    }

    @Test public void aLetterLandsOnItsFirstTitle() throws Exception {
        assertEquals(2, LevelSeek.lowerBound("a", TITLES.size(), probe()));
        assertEquals("the birds sorts under B", 4, LevelSeek.lowerBound("b", TITLES.size(), probe()));
        assertEquals("an accent folds", 7, LevelSeek.lowerBound("e", TITLES.size(), probe()));
        assertEquals(12, LevelSeek.lowerBound("z", TITLES.size(), probe()));
    }

    @Test public void aLetterWithNoTitlesLandsOnTheNextAndPastTheEndIsTheEnd() throws Exception {
        assertEquals("no D: Émile", 7, LevelSeek.lowerBound("d", TITLES.size(), probe()));
        assertEquals(TITLES.size(), LevelSeek.lowerBound("zz", TITLES.size(), probe()));
    }

    @Test public void aPrefixLandsOnItsFirstTitle() throws Exception {
        assertEquals(10, LevelSeek.lowerBound("Jim Kn", TITLES.size(), probe()));
        assertEquals(11, LevelSeek.lowerBound("tolk", TITLES.size(), probe()));
    }

    @Test public void theStartNeedsNoReadAndAReadIsAboutLogN() throws Exception {
        assertEquals(0, LevelSeek.lowerBound("#", TITLES.size(), probe()));
        assertEquals(0, LevelSeek.lowerBound("", TITLES.size(), probe()));
        assertTrue(reads.isEmpty());
        LevelSeek.lowerBound("m", 11077, skip -> { reads.add(skip); return "m"; });
        assertTrue("about 14 reads for 11,077 titles: " + reads.size(), reads.size() <= 15);
    }

    @Test public void keysAreHomesSortTitles() {
        assertEquals("a-team", LevelSeek.key("The A-Team"));
        assertEquals("abyss", LevelSeek.key("An Abyss"));
        assertEquals("midsummer", LevelSeek.key("A Midsummer"));
        assertEquals("emile", LevelSeek.key("Émile"));
    }
}
