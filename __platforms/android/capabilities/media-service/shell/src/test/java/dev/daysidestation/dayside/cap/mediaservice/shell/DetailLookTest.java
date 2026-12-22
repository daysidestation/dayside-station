package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.shellkit.CoverColor;
import dev.daysidestation.dayside.shellkit.ThemeColors;

import org.junit.Test;

public class DetailLookTest {
    private static final int DARK_BG = 0xff121a18, LIGHT_BG = 0xfff6f8f7, GOLD = 0xffd4a020, MINT = 0xff4fd1a0;

    /** The play fill is dark and quiet, never the bright accent, and its glyph reads (4.5:1). */
    @Test public void thePlayFillIsQuietAndItsGlyphReads() {
        for (int bg : new int[] { DARK_BG, LIGHT_BG }) {
            for (int cover : new int[] { GOLD, MINT, CoverColor.NONE }) {
                boolean dark = bg == DARK_BG;
                int fill = DetailLook.playFill(bg, cover, dark);
                assertTrue(ThemeColors.contrast(fill, 0xffffffff) >= 7.0);
                assertTrue(ThemeColors.contrast(fill, DetailLook.playGlyph(fill)) >= 4.5);
                assertNotEquals(MINT, fill);
            }
        }
        // It takes the cover's hue: a gold cover gives a warm fill (red over blue).
        int warm = DetailLook.playFill(DARK_BG, GOLD, true);
        assertTrue(((warm >> 16) & 0xff) > (warm & 0xff));
    }

    @Test public void theGradientStartsInTheCoversColourAndEndsInThePage() {
        assertEquals(DARK_BG, DetailLook.gradientTop(DARK_BG, CoverColor.NONE, true));
        int top = DetailLook.gradientTop(DARK_BG, GOLD, true), mid = DetailLook.gradientMiddle(DARK_BG, GOLD, true);
        assertNotEquals(DARK_BG, top);
        // Quieter by the middle stop: closer to the page.
        assertTrue(ThemeColors.contrast(mid, DARK_BG) < ThemeColors.contrast(top, DARK_BG));
        // Light pages stay light enough for ink.
        assertTrue(ThemeColors.luminance(DetailLook.gradientTop(LIGHT_BG, GOLD, false)) > 0.5);
    }

    @Test public void theCountLine() {
        assertEquals("13 tracks · 1 h 3 min", DetailLook.countLine("album", HomeWords.ALBUM.words(), 13, 3780));
        assertEquals("5 chapters · 3 h 2 min", DetailLook.countLine("book", HomeWords.BOOK.words(), 5, 10_920));
        assertEquals("1 chapter · 42 min", DetailLook.countLine("book", HomeWords.BOOK.words(), 1, 2520));
        assertEquals("12 talks", DetailLook.countLine("series", HomeWords.TALKS.words(), 12, 0));
        assertEquals("", DetailLook.countLine("album", HomeWords.ALBUM.words(), 0, 100));
    }

    /** The units are the page's: an author's page counts books, a course's season lessons, a show of courses courses. */
    @Test public void theCountIsInThePagesOwnUnits() {
        assertEquals("9\u00A0albums", DetailLook.countLine("artist", HomeWords.ARTIST.words(), 9, 0));
        assertEquals("12\u00A0books", DetailLook.countLine("author", HomeWords.AUTHOR.words(), 12, 0));
        assertEquals("3\u00A0series", DetailLook.countLine("artist", HomeWords.SPEAKER.words(), 3, 0));
        assertEquals("31\u00A0lessons", DetailLook.countLine("season", HomeWords.COURSE.words(), 31, 0));
        assertEquals("5\u00A0courses", DetailLook.countLine("show", HomeWords.COURSES.words(), 5, 0));
    }

    @Test public void aCompactRowsLengthAndWords() {
        assertEquals("4:46", DetailLook.rowLength("album", 286));
        assertEquals("9 min", DetailLook.rowLength("book", 527));
        assertEquals("", DetailLook.rowLength("album", 0));
        assertEquals("Track 3, Workin' Them Angels, 4 minutes 46 seconds", DetailLook.rowSpoken(HomeWords.ALBUM.words(), "album", 3, "Workin' Them Angels", 286));
        assertEquals("Chapter 2, Act II, 1 hour 12 minutes", DetailLook.rowSpoken(HomeWords.BOOK.words(), "book", 2, "Act II", 4310));
        assertEquals("Track 1, Hope, 2 minutes", DetailLook.rowSpoken(HomeWords.ALBUM.words(), "album", 1, "Hope", 120));
        assertEquals("Track 4, Intro", DetailLook.rowSpoken(dev.daysidestation.dayside.shellkit.Lexicon.DEFAULT, "playlist", 4, "Intro", 0));
        assertEquals("Talk 4, Intro", DetailLook.rowSpoken(HomeWords.TALKS.words(), "series", 4, "Intro", 0));
    }

    /** As many whole summary lines as fit beside the portrait under the facts, with More's line kept. */
    @Test public void theSummaryFitsBesideThePortrait() {
        // 132 dp portrait at 2.625x = 347 px; facts 50 px; More 50 px; 57 px lines: 4 lines.
        assertEquals(4, DetailLook.summaryLines(347, 50, 50, 57));
        assertEquals(0, DetailLook.summaryLines(100, 60, 50, 57));
        assertEquals(0, DetailLook.summaryLines(347, 50, 50, 0));
    }

    @Test public void moreOpensTheRestBelow() {
        String s = "William Shakespeare was an English playwright. He is widely regarded as the greatest writer.";
        assertEquals("He is widely regarded as the greatest writer.", DetailLook.rest(s, 47));
        assertEquals(s, DetailLook.rest(s, 0));
        assertEquals("", DetailLook.rest(s, s.length()));
        assertEquals("", DetailLook.rest(null, 3));
    }

    @Test public void everyHeaderSlotHasItsHeightBeforeTheAnswer() {
        DetailLook.Slots s = DetailLook.slots("book", /*hasCachedAbout*/ false);
        assertEquals(1, s.bylineLines);
        assertEquals(1, s.keepLines);
        assertTrue(s.rowsReserved >= 8);    // placeholder rows until the first page
    }

    @Test public void aCachedPageHasNoPlaceholders() {
        DetailLook.Slots s = DetailLook.slots("album", true);
        assertEquals(1, s.bylineLines);
        assertEquals(1, s.keepLines);
        assertEquals(0, s.rowsReserved);
    }

    @Test public void aPersonsPageHasNoByLineOrKeepLine() {
        DetailLook.Slots s = DetailLook.slots("author", false);
        assertEquals(0, s.bylineLines);
        assertEquals(0, s.keepLines);
    }

    @Test public void aShowCountsSeasonsAndASeasonCountsEpisodes() {
        assertEquals("3" + RowLine.NB + "seasons", DetailLook.countLine("show", HomeWords.SHOW.words(), 3, 0));
        assertEquals("1" + RowLine.NB + "season", DetailLook.countLine("show", HomeWords.SHOW.words(), 1, 0));
        assertEquals("12" + RowLine.NB + "episodes \u00b7 8 h 20 min", DetailLook.countLine("season", HomeWords.SEASON.words(), 12, 30_000));
        assertEquals("1" + RowLine.NB + "episode", DetailLook.countLine("season", HomeWords.SEASON.words(), 1, 0));
    }

    /** On a film's or episode's page the Play disc is the app's accent, which must stand apart from the page and carry a readable glyph. */
    @Test public void aVideoPagesPlayDiscStandsApartFromThePage() {
        int primary = 0xff2e7d32;
        for (int bg : new int[] { DARK_BG, 0xff000000, 0xffffffff }) {
            int fill = DetailLook.videoPlayFill(primary, bg);
            assertTrue("against " + Integer.toHexString(bg), ThemeColors.contrast(fill, bg) >= 3.0);
            assertTrue(ThemeColors.contrast(fill, DetailLook.playGlyph(fill)) >= 4.5);
        }
        assertEquals("an accent that already stands apart is kept", primary, DetailLook.videoPlayFill(primary, 0xffffffff));
    }

    @Test public void aTextPageCountsItsTalksPoemsAndChapters() {
        assertEquals("33\u00A0talks · 6 h 10 min", DetailLook.countLine("talk", HomeWords.TALKS.words(), 33, 22200));
        assertEquals("1\u00A0poem", DetailLook.countLine("poem", HomeWords.POEMS.words(), 1, 0));
        assertEquals("63\u00A0chapters", DetailLook.countLine("chapter", HomeWords.SCRIPTURE.words(), 63, 0));
    }
}
