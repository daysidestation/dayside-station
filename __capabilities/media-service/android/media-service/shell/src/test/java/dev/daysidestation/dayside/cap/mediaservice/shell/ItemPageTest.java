package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.SeriesLine;

import dev.daysidestation.dayside.shellkit.PlayButton;

import dev.daysidestation.dayside.shellkit.PlayWords;
import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

public class ItemPageTest {
    private static final String DOT = " · ";
    /** A fact's own words never wrap apart: bound with no-break spaces. */
    private static String nb(String words) { return words.replace(' ', '\u00A0'); }

    // ── the measures ──

    @Test public void theTypeScaleIsFourSizes() {
        assertEquals(Arrays.asList(12, 13, 15, 22), ItemPage.typeScale());
    }

    @Test public void everyTappableElementIsAtLeast48dpAndThePrimaryIsTheTallest() {
        assertTrue(ItemPage.TARGET_DP >= 48);
        assertTrue(ItemPage.PRIMARY_DP >= 48);
        assertTrue("a course row is a full list row", ItemPage.ROW_DP >= 56);
        assertTrue(ItemPage.PRIMARY_DP > ItemPage.TARGET_DP);
    }

    @Test public void everySpaceIsOnThe4dpGrid() {
        for (int dp : new int[] { ItemPage.MARGIN_DP, ItemPage.GAP_IN_GROUP_DP, ItemPage.GAP_BETWEEN_GROUPS_DP, ItemPage.GAP_BUTTONS_DP,
                ItemPage.TARGET_DP, ItemPage.PRIMARY_DP, ItemPage.PROGRESS_DP, ItemPage.THUMB_RADIUS_DP, ItemPage.POSTER_W_DP }) {
            assertEquals(dp + " dp", 0, dp % 4);
        }
    }

    @Test public void thePageSitsAtOne20dpMarginWhateverTheWindowGives() {
        assertEquals(4, ItemPage.insetDp(16));
        assertEquals(0, ItemPage.insetDp(24));
        assertEquals(20, ItemPage.insetDp(0));
    }

    // ── the art ──

    @Test public void aStillIsFullWidthAt16by9() {
        assertArrayEquals(new int[] { 352, 198 }, ItemPage.artSize(352, 1920, 1080));
        assertArrayEquals("before the picture: a still's shape", new int[] { 352, 198 }, ItemPage.artSize(352, 0, 0));
    }

    @Test public void theHeroRunsEdgeToEdge() {
        assertEquals(20, ItemPage.bleedDp(16));
        assertEquals(24, ItemPage.bleedDp(24));
    }

    @Test public void aPortraitPictureIsAPosterBesideTheWords() {
        assertTrue(ItemPage.poster(1000, 1500));
        assertFalse(ItemPage.poster(720, 405));
        assertFalse("not known yet: a still", ItemPage.poster(0, 0));
    }

    @Test public void aPosterKeepsItsShapeAndGivesUpWidthNotHeight() {
        int[] size = ItemPage.artSize(352, 1000, 1500);
        assertEquals(ItemPage.ART_MAX_HEIGHT_DP, size[1]);
        assertEquals(240, size[0]);
        assertEquals(1000 / 1500f, size[0] / (float) size[1], 0.01f);
    }

    @Test public void theProgressLineIsThePlaceOverTheLengthAndNothingWhenWatched() {
        assertEquals(0.5f, ItemPage.progress(960, 1920, false), 0.001f);
        assertEquals(0f, ItemPage.progress(960, 1920, true), 0f);
        assertEquals(0f, ItemPage.progress(0, 1920, false), 0f);
        assertEquals(0f, ItemPage.progress(960, 0, false), 0f);
        assertEquals(1f, ItemPage.progress(3000, 1920, false), 0f);
    }

    // ── the facts line ──

    private static final String TODAY = "2026-12-11";

    @Test public void theFactsLineIsLengthThenYear() {
        assertEquals(nb("32 min") + DOT + "2023", ItemPage.facts(1925, 0, false, "", TODAY, "2023", ""));
    }

    @Test public void aBegunItemSaysWhatIsLeftAndKeepsItsYear() {
        assertEquals(nb("18 min left") + DOT + "2023", ItemPage.facts(1925, 860, false, "", TODAY, "2023", ""));
    }

    @Test public void aWatchedItemSaysWhenItWasWatchedInPlaceOfItsLengthAndYear() {
        assertEquals(nb("Watched Dec 3"), ItemPage.facts(1925, 0, true, "2026-12-03", TODAY, "2023", ""));
        assertEquals("a place on a watched item is not said", nb("Watched Dec 3"), ItemPage.facts(1925, 860, true, "2026-12-03 21:49:21", TODAY, "2023", ""));
        assertEquals(nb("Watched Dec 3, 2025"), ItemPage.facts(1925, 0, true, "2025-12-03", TODAY, "2023", ""));
        assertEquals("no date known: the word alone", "Watched", ItemPage.facts(1925, 0, true, "", TODAY, "2023", ""));
    }

    @Test public void aWatchedDateIsSaidAsAMonthAndDay() {
        assertEquals("Watched Jan 15", ItemPage.watched("2026-01-15", TODAY));
        assertEquals("Watched", ItemPage.watched("not a date", TODAY));
        assertEquals("Watched", ItemPage.watched(null, TODAY));
    }

    @Test public void aFilmAddsItsContentRatingAndAMissingFieldIsLeftOut() {
        assertEquals(nb("1 h 42 min") + DOT + "2011" + DOT + "PG", ItemPage.facts(6120, 0, false, "", TODAY, "2011", "PG"));
        assertEquals("2011", ItemPage.facts(0, 0, false, "", TODAY, "2011", null));
        assertEquals("", ItemPage.facts(0, 0, false, "", TODAY, "0", ""));
    }

    @Test public void aClockSaysMinutesAndSecondsAndHoursOnlyWhenThereAreSome() {
        assertEquals("14:20", ItemPage.clock(860));
        assertEquals("0:05", ItemPage.clock(5));
        assertEquals("1:02:03", ItemPage.clock(3723));
    }

    // ── the primary button ──

    @Test public void notBegunIsPlayWithItsLength() {
        ItemPage.Button b = ItemPage.primary(false, false, 0, 1925, 1f, "Ep");
        assertEquals(ItemPage.Primary.PLAY, b.does);
        assertEquals("Play", b.head);
        assertEquals("32 min", b.time);
        assertEquals("", b.speed);
        assertEquals("Play Ep, 32 minutes", b.spoken);
    }

    /** A next episode without a season opens its own page: the same rule as on a season's. */
    @Test public void aNextEpisodeOnItsOwnPageStartsAtItsBeginning() {
        ItemPage.Button next = ItemPage.primary(false, false, 1617, 1925, 1f, "Ep", true);
        assertEquals("Play", next.head);
        assertEquals("32 min", next.time);
        assertEquals(0, next.startAtMs());
        assertEquals("a resume starts where home says", -1, ItemPage.primary(false, false, 1617, 1925, 1f, "Ep", false).startAtMs());
        assertEquals("one watched again starts at 0", 0, ItemPage.primary(false, true, 0, 1925, 1f, "Ep", false).startAtMs());
        assertEquals("one the player holds is opened, not started", ItemPage.Primary.OPEN_PLAYER, ItemPage.primary(true, false, 1617, 1925, 1f, "Ep", true).does);
    }

    @Test public void begunIsResumeWithWhatIsLeft() {
        ItemPage.Button b = ItemPage.primary(false, false, 1617, 1925, 1f, "Ep");
        assertEquals(ItemPage.Primary.RESUME, b.does);
        assertEquals("the episode page says just Resume", "Resume", b.head);
        assertEquals("5 min left", b.time);
        assertEquals("5 min", b.timeShort);
        assertEquals("Resume Ep, 5 minutes left", b.spoken);
    }

    @Test public void watchedIsPlayAgainEvenWithAPlace() {
        ItemPage.Button b = ItemPage.primary(false, true, 860, 1925, 1f, "Ep");
        assertEquals(ItemPage.Primary.PLAY_AGAIN, b.does);
        assertEquals("Play again", b.head);
        assertEquals("32 min", b.time);
    }

    @Test public void theMiniPlayersOwnItemIsOpenPlayerWithNoSpeed() {
        ItemPage.Button b = ItemPage.primary(true, false, 860, 1925, 2f, "Ep");
        assertEquals(ItemPage.Primary.OPEN_PLAYER, b.does);
        assertEquals("Open player", b.head);
        assertEquals("", b.speed);
        assertEquals("", b.time);
    }

    @Test public void aRememberedSpeedOtherThan1xIsSaidOnTheButton() {
        ItemPage.Button b = ItemPage.primary(false, false, 1617, 1925, 2f, "Ep");
        assertEquals("2×", b.speed);
        assertEquals("the speed is PlayButton's to say", "Resume Ep, 5 minutes left", b.spoken);
        assertEquals("1.25×", ItemPage.primary(false, false, 0, 0, 1.25f, "Ep").speed);
        assertEquals("at 1.25 times", PlayWords.spokenSpeed(1.25f));
        assertEquals("1×: nothing to say", "", ItemPage.primary(false, false, 0, 0, 1f, "Ep").speed);
        assertEquals("not known yet", "", ItemPage.primary(false, false, 0, 0, -1f, "Ep").speed);
    }

    // ── the episode line and the list's words ──

    private static SeriesLine course() throws Exception {
        return SeriesLine.parse(new JSONObject("{\"title\":\"Finlayson-Fife Courses\",\"season\":{\"number\":5,\"title\":\"How to Talk to Kids\",\"of\":5},"
                + "\"episode\":{\"number\":12,\"of\":31}}"));
    }

    @Test public void theEpisodeLineIsThePlaceAndTheSeasonApart() throws Exception {
        assertArrayEquals(new String[] { "Lesson 12 of 31", "How to Talk to Kids" }, ItemPage.episodeLine(course(), HomeWords.COURSE.words()));
        assertArrayEquals(new String[] { "", "" }, ItemPage.episodeLine(null, HomeWords.SHOW.words()));
    }

    /** An episode's own collection is its show: the list is headed by what the episode is directly in. */
    @Test public void theListIsHeadedByWhatHomeSaysTheEpisodeIsIn() throws Exception {
        assertEquals("In this course", ItemPage.listHeading(HomeWords.COURSE.parentWords()));
        JSONObject episode = HomeWords.block(HomeWords.SHOW).put("relations", new JSONObject("{\"tree\":[{\"role\":\"parent\",\"kind\":\"season\",\"id\":\"plex:20\"}]}"));
        assertEquals("In this season", ItemPage.listHeading(dev.daysidestation.dayside.shellkit.MediaFacts.of(episode).parentWords()));
        assertEquals("from its row, which has no tree", "In this season", ItemPage.listHeading(HomeWords.SHOW.parentWords()));
        assertEquals("In this collection", ItemPage.listHeading(dev.daysidestation.dayside.shellkit.Lexicon.DEFAULT));
    }

    @Test public void seeAllCountsTheSeasonWhenKnown() {
        assertEquals("See all 31", ItemPage.seeAll(31));
        assertEquals("See all", ItemPage.seeAll(0));
    }

    @Test public void aRowsTextIsItsNumberAndTitleOnly() {
        assertEquals("12. The Goal", ItemPage.rowTitle(12, "The Goal"));
        assertEquals("The Goal", ItemPage.rowTitle(0, "The Goal"));
    }

    @Test public void aRowsLengthOrStateIsABadgeOnItsStill() {
        assertEquals("32 min", ItemPage.badge(1925, 0, false));
        assertEquals("18 min left", ItemPage.badge(1925, 860, false));
        assertEquals("watched: a check and its length", "\u2713 32 min", ItemPage.badge(1925, 860, true));
        assertEquals("\u2713", ItemPage.badge(0, 0, true));
        assertEquals("nothing to say: no badge", "", ItemPage.badge(0, 0, false));
    }

    @Test public void talkBackReadsTheRowsTitleThenItsStateInWords() {
        assertEquals("12. The Goal, 5 minutes left", ItemPage.rowSpoken("12. The Goal", 1925, 1617, false));
        assertEquals("12. The Goal, 32 minutes", ItemPage.rowSpoken("12. The Goal", 1925, 0, false));
        assertEquals("12. The Goal, watched, 32 minutes", ItemPage.rowSpoken("12. The Goal", 1925, 0, true));
        assertEquals("1. Intro, 1 hour 2 minutes", ItemPage.rowSpoken("1. Intro", 3720, 0, false));
        assertEquals("1. Intro, 1 minute", ItemPage.rowSpoken("1. Intro", 50, 0, false));
        assertEquals("1. Intro", ItemPage.rowSpoken("1. Intro", 0, 0, false));
    }

    @Test public void aRowIsItsStillAndItsPadding() {
        assertEquals(ItemPage.THUMB_H_DP + 2 * ItemPage.ROW_PAD_DP, ItemPage.ROW_DP);
        assertEquals(16f / 9f, ItemPage.THUMB_W_DP / (float) ItemPage.THUMB_H_DP, 0.01f);
        assertEquals(12, ItemPage.BADGE_SP);
        assertEquals(4, ItemPage.BADGE_INSET_DP);
    }

    // ── the neighbour window ──

    private static List<String> ids(int n) {
        List<String> out = new ArrayList<>();
        for (int i = 1; i <= n; i++) out.add("plex:" + i);
        return out;
    }

    @Test public void theWindowIsTwoBeforeAndFiveAfter() {
        ItemPage.Window w = ItemPage.window(ids(31), "plex:12");
        assertEquals(9, w.from);       // episodes 10 and 11
        assertEquals(17, w.to);        // up to episode 17
        assertEquals(11, w.current);
        assertTrue(w.shows());
    }

    @Test public void atTheStartTheRoomBeforeGoesAfter() {
        ItemPage.Window w = ItemPage.window(ids(31), "plex:1");
        assertEquals(0, w.from);
        assertEquals(8, w.to);
        assertEquals(0, w.current);
    }

    @Test public void atTheEndTheRoomAfterGoesBefore() {
        ItemPage.Window w = ItemPage.window(ids(31), "plex:30");
        assertEquals(31, w.to);
        assertEquals(23, w.from);
        assertEquals(29, w.current);
    }

    @Test public void aShortSeasonShowsAllOfIt() {
        ItemPage.Window w = ItemPage.window(ids(4), "plex:2");
        assertEquals(0, w.from);
        assertEquals(4, w.to);
    }

    @Test public void noWindowWhenThisOneIsNotThereOrAlone() {
        assertFalse(ItemPage.window(ids(31), "plex:99").shows());
        assertFalse(ItemPage.window(ids(1), "plex:1").shows());
        assertFalse(ItemPage.window(null, "plex:1").shows());
        assertFalse(ItemPage.window(ids(3), "").shows());
    }

    @Test public void aRowsNumberIsItsEpisodeFact() throws Exception {
        assertEquals(12, ItemPage.episodeOf(new JSONObject().put("episode", 12)));
        assertEquals(0, ItemPage.episodeOf(new JSONObject()));
    }

    // ── the season page ──

    private static ItemPage.Episode ep(int n, long dur, long resume, boolean watched, String lastPlayed) {
        return new ItemPage.Episode(n, dur, resume, watched, lastPlayed);
    }

    @Test public void aSeasonsFactsAreItsCountLengthAndWatched() {
        assertEquals(nb("31 episodes") + DOT + nb("11 h 7 min") + DOT + nb("12 watched"), ItemPage.seasonFacts(31, 40020, 12));
        assertEquals(nb("1 episode") + DOT + nb("32 min"), ItemPage.seasonFacts(1, 1925, 0));
        assertEquals("", ItemPage.seasonFacts(0, 0, 0));
    }

    @Test public void aSeasonWithOneBegunSaysResumeThatEpisodeAndWhatIsLeft() {
        List<ItemPage.Episode> eps = Arrays.asList(ep(11, 1036, 0, true, ""), ep(12, 1925, 860, false, "2026-12-10 21:00:00"), ep(13, 900, 0, false, ""));
        ItemPage.SeasonButton b = ItemPage.seasonPrimary(eps, 1f);
        assertEquals("Resume", b.head);
        assertEquals("Resume 12", b.headLong);
        assertEquals("18 min left", b.time);
        assertEquals("18 min", b.timeShort);
        assertEquals(1, b.index);
        assertFalse(b.fromStart);
        assertEquals("", b.speed);
    }

    @Test public void ofSeveralBegunTheLastPlayedIsResumed() {
        List<ItemPage.Episode> eps = Arrays.asList(ep(9, 2900, 444, false, "2026-12-01 10:00:00"), ep(12, 1925, 860, false, "2026-12-10 21:00:00"));
        assertEquals(1, ItemPage.seasonPrimary(eps, 1f).index);
    }

    @Test public void nothingBegunPlaysTheFirstUnwatched() {
        List<ItemPage.Episode> eps = Arrays.asList(ep(1, 120, 0, true, ""), ep(2, 360, 0, false, ""), ep(3, 240, 0, false, ""));
        ItemPage.SeasonButton b = ItemPage.seasonPrimary(eps, 2f);
        assertEquals("Play", b.head);
        assertEquals("Play 2", b.headLong);
        assertEquals("6 min", b.time);
        assertEquals(1, b.index);
        assertEquals("2×", b.speed);
    }

    @Test public void allWatchedStartsOverFromTheFirst() {
        List<ItemPage.Episode> eps = Arrays.asList(ep(1, 120, 0, true, ""), ep(2, 360, 0, true, ""));
        ItemPage.SeasonButton b = ItemPage.seasonPrimary(eps, 1f);
        assertEquals("Start over", b.head);
        assertEquals(0, b.index);
        assertTrue(b.fromStart);
    }

    @Test public void anEpisodeWithNoNumberIsCountedByItsPlace() {
        List<ItemPage.Episode> eps = Arrays.asList(ep(0, 120, 0, true, ""), ep(0, 360, 0, false, ""));
        assertEquals("Play 2", ItemPage.seasonPrimary(eps, 1f).headLong);
    }

    @Test public void noEpisodesYetIsPlainPlay() {
        ItemPage.SeasonButton b = ItemPage.seasonPrimary(new ArrayList<>(), 1f);
        assertEquals("Play", b.head);
        assertEquals(-1, b.index);
    }

    @Test public void aRowsProgressIsItsPlaceOverItsLength() {
        assertEquals(0.5f, ItemPage.progress(960, 1920, false), 0.001f);
    }

    // ── no space wasted (2026-12-11: "space wastage!") ──

    @Test public void aFactsLineOnlyWrapsBetweenFacts() {
        String line = ItemPage.seasonFacts(31, 40020, 4);
        for (String fact : line.split(" \u00B7 ")) assertFalse(fact + " breaks inside", fact.contains(" "));
    }

    @Test public void thePosterIs96by144AndStartsJust8dpUnderTheBar() {
        assertEquals(96, ItemPage.POSTER_W_DP);
        assertEquals(144, ItemPage.POSTER_H_DP);
        assertEquals(8, ItemPage.TOP_GAP_DP);
    }

    @Test public void theHeaderBlockIsThePosterThenTheButtonAtMost230dp() {
        assertEquals(8 + 144 + 16 + 52, ItemPage.headerBlockDp(true, 1, 1));
        assertEquals("a long title and facts still beside the poster", 8 + 144 + 16 + 52, ItemPage.headerBlockDp(true, 2, 2));
        assertTrue(ItemPage.headerBlockDp(true, ItemPage.TITLE_LINES, 2) <= 230);
    }

    @Test public void withNoPosterTheWordsAndTheButtonStack() {
        assertEquals(8 + 28 + 4 + 18 + 16 + 52, ItemPage.headerBlockDp(false, 1, 1));
    }

    @Test public void theDescriptionFillsTheRoomBesideThePoster() {
        // Beside a 144 dp poster: a title line (28), its gap (4), a facts line (18), the description's gap (8): 86 dp left, four 20 dp lines.
        assertEquals(4, ItemPage.besideLines(144, 28 + 4 + 18 + 8, 20));
        assertEquals("a two-line title leaves two", 2, ItemPage.besideLines(144, 56 + 4 + 18 + 8, 20));
        assertEquals("no room: none", 0, ItemPage.besideLines(100, 120, 20));
        // The spare height under the lines is shared between them, so the last ends at the poster's foot.
        assertEquals(4.5f, ItemPage.besideSpread(98, 4, 20), 0.001f);
        assertEquals("no spare: none", 0f, ItemPage.besideSpread(80, 4, 20), 0f);
        assertEquals("never a whole line", 19f / 4, ItemPage.besideSpread(119, 4, 20), 0.001f);
        assertEquals("no lines: none", 0f, ItemPage.besideSpread(98, 0, 20), 0f);
        assertEquals("no line height known yet", 0, ItemPage.besideLines(144, 50, 0));
    }

    // ── the scroll to the resumed episode ──

    @Test public void theResumedRowSitsAThirdDownTheViewport() {
        // Row at 1400 px in the column, a 1800 px viewport: scrolled to 800, the row's top at 600 (a third).
        assertEquals(800, ItemPage.scrollTarget(1400, 1800, 5000));
    }

    @Test public void theScrollNeverPassesEitherEnd() {
        assertEquals("a row already in the first third: no scroll", 0, ItemPage.scrollTarget(400, 1800, 5000));
        assertEquals("near the end: as far as the page goes", 1200, ItemPage.scrollTarget(3000, 1800, 1200));
        assertEquals("no room to scroll", 0, ItemPage.scrollTarget(1400, 1800, 0));
    }

    @Test public void noGapBetweenSectionsIsOver16dp() {
        for (int gap : ItemPage.sectionGapsDp()) assertTrue(gap + " dp", gap <= 16);
        assertEquals("the list follows the description at the group gap", 16, ItemPage.LIST_GAP_DP);
        assertTrue("the Episodes label to the first row's still", ItemPage.LABEL_TO_ROW_DP <= 8);
    }

    @Test public void theDescriptionIsTwoLinesAndItsTextBlockIsTheMoreTarget() {
        assertEquals(2, ItemPage.DESCRIPTION_LINES);
        assertTrue(ItemPage.DESCRIPTION_LINES * ItemPage.DESCRIPTION_LINE_DP + 2 * ItemPage.DESCRIPTION_PAD_DP >= ItemPage.TARGET_DP);
    }

    @Test public void theEpisodesLabelAddsAtMost24dp() {
        assertTrue(ItemPage.LIST_LABEL_DP <= 24);
    }

    @Test public void collapsedTheDescriptionEndsInAnInlineMore() {
        assertEquals("Shaping their children\u2019s… More", ItemPage.collapsed("Shaping their children\u2019s healthy development", 31));
        assertEquals("a cut never splits a word", "Shaping… More", ItemPage.collapsed("Shaping their children", 14));
        assertEquals("fits whole: no More", "Short.", ItemPage.collapsed("Short.", 40));
    }

    // ── the season page's two regions ──

    @Test public void theListOpensWithTheRowBeforeHalfShownAndTheTargetWhole() {
        // Rows 186 px tall (62 dp at 3x); the target's top at 2046 px: the row before cut at its middle.
        assertEquals(2046 - 93, ItemPage.listScroll(2046, 186, 1, 5000));
        assertEquals("the first episode: no offset", 0, ItemPage.listScroll(0, 186, 0, 5000));
        assertEquals("never past the end", 1200, ItemPage.listScroll(2046, 186, 1, 1200));
    }

    @Test public void thePanelIsThePosterTheButtonAndTheListHeader() {
        assertEquals(8 + 144 + 16 + 52 + 16 + 22 + 2 + 1, ItemPage.panelDp());
        assertTrue("the list header with its line is at most 32 dp", ItemPage.LIST_HEADER_ROW_DP + ItemPage.LIST_LINE_DP <= ItemPage.LIST_HEADER_DP);
    }

    @Test public void onA411By915PhoneTheListShowsAtLeastThreeRows() {
        assertTrue(ItemPage.listViewportDp(915) >= 3 * ItemPage.ROW_DP);
        assertTrue("seasons too", ItemPage.listViewportDp(915) >= 3 * ItemPage.SEASON_ROW_DP);
    }

    @Test public void aSeasonRowsOpenNamesWhatItOpens() {
        assertEquals("Open season", ItemPage.openSeasonWords(HomeWords.SEASON.words()));
        assertEquals("Open course", ItemPage.openSeasonWords(HomeWords.COURSE.words()));
        assertEquals("Open season", ItemPage.openSeasonWords(dev.daysidestation.dayside.shellkit.Lexicon.DEFAULT));
    }

    /** A season may be shuffled only once home has said what it is, and that it does not play in order. */
    @Test public void aSeasonOffersShuffleOnlyByHomesWord() throws Exception {
        assertFalse("no words yet", ItemPage.seasonShuffles(dev.daysidestation.dayside.shellkit.Lexicon.DEFAULT));
        assertFalse("a course", ItemPage.seasonShuffles(HomeWords.COURSE.words()));
        assertTrue("a show's season", ItemPage.seasonShuffles(HomeWords.SEASON.words()));
        assertFalse("home is not sure it is one: it may be a course", ItemPage.seasonShuffles(unsureSeason()));
        assertTrue("home does not know its kind, and says so", ItemPage.seasonShuffles(
                HomeWords.facts("unknown", "collection", "collections", "track", "tracks", "", false).words()));
        String browse = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/BrowseActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        int at = browse.indexOf("private void seasonHeader()");
        String header = browse.substring(at, browse.indexOf("\n    }\n", at));
        assertTrue("both the menu and the button", header.contains("boolean mayShuffle = season ? ItemPage.seasonShuffles(pageWords()) : ItemPage.showShuffles(pageWords());")
                && header.contains("actionRow(R.drawable.dayside_np_play, w, true, mayShuffle,")
                && header.contains("mayShuffle ? java.util.Collections.singletonList(MediaKind.Action.SHUFFLE_ON)") && header.contains("actionRow(glyph, b, true, mayShuffle,"));
    }

    private static dev.daysidestation.dayside.shellkit.Lexicon.Words unsureSeason() throws Exception {
        org.json.JSONObject block = HomeWords.block(HomeWords.SEASON);
        block.getJSONObject("terms").put("unsure", true);
        return dev.daysidestation.dayside.shellkit.MediaFacts.of(block).words();
    }

    /** A show may be shuffled unless home says it plays in order: home would play a course in order whatever was asked. */
    @Test public void aCoursesShowOffersNoShuffle() throws Exception {
        assertFalse(ItemPage.showShuffles(HomeWords.COURSES.words()));
        assertFalse(ItemPage.showShuffles(HomeWords.COURSE.words()));
        assertTrue(ItemPage.showShuffles(HomeWords.SHOW.words()));
        assertTrue("before home has said", ItemPage.showShuffles(dev.daysidestation.dayside.shellkit.Lexicon.DEFAULT));
    }

    // ── the list header ──

    private static List<ItemPage.Episode> eps(ItemPage.Episode... e) { return Arrays.asList(e); }

    @Test public void theHeaderSaysCountsAndTimeLeft() {
        ItemPage.Progress p = ItemPage.progress(eps(ep(1, 600, 0, true, ""), ep(2, 1200, 300, false, "x"), ep(3, 1800, 0, false, "")), 0);
        assertEquals("3 episodes", ItemPage.countWords(p.count, HomeWords.SEASON.words()));
        assertEquals(900 + 1800, p.leftSec);
        assertEquals(Arrays.asList(nb("1 watched") + DOT + nb("1 in progress") + DOT + nb("45 min left"), nb("1 watched") + DOT + nb("45 min left"), nb("1 watched")),
                Arrays.asList(ItemPage.summaries(p)));
    }

    @Test public void zeroPartsAreLeftOutAllWatchedAndNotStarted() {
        assertEquals(Arrays.asList("All watched"), Arrays.asList(ItemPage.summaries(ItemPage.progress(eps(ep(1, 600, 0, true, "")), 0))));
        assertEquals(Arrays.asList("Not started" + DOT + nb("40 min"), "Not started"),
                Arrays.asList(ItemPage.summaries(ItemPage.progress(eps(ep(1, 600, 0, false, ""), ep(2, 1800, 0, false, "")), 0))));
        assertEquals("only in progress", nb("1 in progress") + DOT + nb("5 min left"),
                ItemPage.summaries(ItemPage.progress(eps(ep(1, 600, 300, false, "x")), 0))[0]);
        assertEquals("31 episodes", ItemPage.countWords(ItemPage.progress(eps(ep(1, 600, 0, false, "")), 31).count, HomeWords.SEASON.words()));
        assertEquals("31 lessons", ItemPage.countWords(31, HomeWords.COURSE.words()));
        assertEquals("nothing until home says what they are", "", ItemPage.countWords(31, dev.daysidestation.dayside.shellkit.Lexicon.DEFAULT));
    }

    @Test public void whenShortInProgressGoesThenTheTimeLeft() {
        String[] all = ItemPage.summaries(ItemPage.progress(eps(ep(1, 600, 0, true, ""), ep(2, 1200, 300, false, "x"), ep(3, 1800, 0, false, "")), 0));
        java.util.function.ToDoubleFunction<String> w = s -> 6 * s.length();
        assertEquals(all[0], ItemPage.summaryFor(all, 1000, w));
        assertEquals(all[1], ItemPage.summaryFor(all, 6 * all[1].length(), w));
        assertEquals(all[2], ItemPage.summaryFor(all, 10, w));
    }

    @Test public void thePanelFactsAreTheLengthAndYearOnly() {
        assertEquals(nb("11 h 7 min"), ItemPage.seasonLength(40020, 0));
        assertEquals(nb("11 h 7 min") + DOT + "2019", ItemPage.seasonLength(40020, 2019));
    }

    @Test public void theProgressLineSharesAreWatchedAndInProgress() {
        ItemPage.Progress p = ItemPage.progress(eps(ep(1, 600, 0, true, ""), ep(2, 1200, 300, false, "x"), ep(3, 1800, 0, false, ""), ep(4, 60, 0, false, "")), 0);
        assertEquals(0.25f, p.watchedShare(), 0.001f);
        assertEquals(0.25f, p.inProgressShare(), 0.001f);
    }

    // ── a row: a fixed box, the title then its description, cut by lines ──

    /**
     * phone 370: every row is the picture's height and its padding, armed or not, whatever its words. The title takes
     * two lines at most; the description fills the lines left in the box. Nothing grows the row.
     */
    @Test public void aRowIsOneHeightWhateverItsWordsOrArming() {
        assertEquals(54 + 2 * 4, ItemPage.rowHeightDp(false));
        assertEquals(66 + 2 * 4, ItemPage.rowHeightDp(true));
        for (boolean poster : new boolean[] { false, true }) {
            for (int titleLines : new int[] { 1, 2, 6 }) {
                ItemPage.RowFit f = ItemPage.RowFit.of(poster, titleLines, 18, 16);
                assertEquals("one word or forty: the row's height", ItemPage.rowHeightDp(poster), f.heightDp);
                assertTrue(f.titleLines <= 2);
                assertTrue("the words stay inside the box",
                        f.titleLines * 18 + f.descriptionLines * 16 <= ItemPage.rowHeightDp(poster) - 2 * ItemPage.ROW_PAD_DP);
            }
        }
        ItemPage.RowFit one = ItemPage.RowFit.of(false, 1, 18, 16);
        assertEquals(1, one.titleLines);
        assertEquals("a one-line title leaves two description lines", 2, one.descriptionLines);
        ItemPage.RowFit forty = ItemPage.RowFit.of(false, 6, 18, 16);
        assertEquals(2, forty.titleLines);
        assertEquals(1, forty.descriptionLines);
        assertEquals("a season's taller box", 3, ItemPage.RowFit.of(true, 1, 18, 16).descriptionLines);
        assertEquals(0, ItemPage.descriptionLines(30, 36, 16));
        assertEquals(0, ItemPage.descriptionLines(54, 18, 0));
    }

    /** The armed row is the same row: no Details line, no lines let loose; a › at its end opens it. */
    @Test public void armingIsNoLayoutChange() throws Exception {
        String src = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/BrowseActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        int at = src.indexOf("private View mediaRow(");
        String row = src.substring(at, src.indexOf("\n    }\n", at));
        assertTrue(row.contains("ItemPage.rowHeightDp(poster)"));
        assertFalse("no Details line under the armed row", row.contains("detailsLink"));
        assertFalse("no row grows when armed", row.contains("if (!open)"));
        assertEquals("›", ItemPage.OPEN_GLYPH);
    }

    @Test public void talkBackReadsTheNumberTitleStateAndDescription() {
        assertEquals("Episode 12, The Goal, 5 minutes left. An intro.", ItemPage.rowSpokenFull(HomeWords.SHOW.words(), 12, "The Goal", 1925, 1617, false, "An intro."));
        assertEquals("Lesson 12, The Goal, 5 minutes left", ItemPage.rowSpokenFull(HomeWords.COURSE.words(), 12, "The Goal", 1925, 1617, false, ""));
        assertEquals("Episode 3, Title, 4 minutes", ItemPage.rowSpokenFull(HomeWords.SHOW.words(), 3, "Title", 240, 0, false, ""));
        assertEquals("Title, watched, 4 minutes", ItemPage.rowSpokenFull(HomeWords.SHOW.words(), 0, "Title", 240, 0, true, ""));
    }

    @Test public void aSeasonRowsBadgeIsItsEpisodes() {
        assertEquals("8 ep", ItemPage.seasonBadge(8, false));
        assertEquals("\u2713 8 ep", ItemPage.seasonBadge(8, true));
        assertEquals("", ItemPage.seasonBadge(0, false));
        assertEquals(66 + 8, ItemPage.SEASON_ROW_DP);
        assertEquals(2f / 3f, ItemPage.POSTER_ROW_W_DP / (float) ItemPage.POSTER_ROW_H_DP, 0.01f);
    }

    // ── arming ──

    @Test public void onOpenTheArmedRowIsTheButtonsOwn() {
        List<String> ids = Arrays.asList("a", "b", "c");
        assertEquals(1, ItemPage.armedIndex(ids, "", 1));
        assertEquals("a tap moves it", 2, ItemPage.armedIndex(ids, "c", 1));
        assertEquals("not kept: a new page view arms the button's own", 1, ItemPage.armedIndex(ids, null, 1));
        assertEquals("an armed row no longer listed", 1, ItemPage.armedIndex(ids, "z", 1));
    }

    @Test public void theButtonNamesTheArmedRow() {
        ItemPage.SeasonButton fresh = ItemPage.armed(ep(3, 240, 0, false, ""), 2, 1f);
        assertEquals("Play 3", fresh.headLong);
        assertEquals("4 min", fresh.time);
        assertFalse(fresh.fromStart);
        ItemPage.SeasonButton begun = ItemPage.armed(ep(3, 240, 120, false, "x"), 2, 1f);
        assertEquals("Resume 3", begun.headLong);
        assertEquals("2 min left", begun.time);
        ItemPage.SeasonButton watched = ItemPage.armed(ep(3, 240, 0, true, ""), 2, 1f);
        assertEquals("Play again 3", watched.headLong);
        assertTrue("from the start", watched.fromStart);
        assertEquals(2, watched.index);
    }

    /** An "Up next" card's episode starts at its beginning, whatever old place its row still holds. */
    @Test public void aNextEpisodeFromACardStartsAtItsBeginning() {
        ItemPage.SeasonButton next = ItemPage.upNext(ep(3, 240, 120, false, "x"), 2, 1f);
        assertEquals("Play 3", next.headLong);
        assertEquals("4 min", next.time);
        assertEquals(0, next.startAtMs());
        assertFalse("not said as a second time", next.fromStart);
        assertEquals("a resume starts where home says", -1, ItemPage.armed(ep(3, 240, 120, false, "x"), 2, 1f).startAtMs());
        assertEquals("one watched again starts at 0", 0, ItemPage.armed(ep(3, 240, 0, true, ""), 2, 1f).startAtMs());
        assertEquals("watched since the card was drawn", "Play again 3", ItemPage.upNext(ep(3, 240, 0, true, ""), 2, 1f).headLong);
    }

    @Test public void aShowsButtonNamesTheArmedSeason() {
        assertEquals("Play How to Talk to Kids", ItemPage.seasonOfShow("How to Talk to Kids").headLong);
    }

    @Test public void backReadsWhereItGoes() {
        assertEquals("Back to How to Talk to Kids", ItemPage.backSpoken("How to Talk to Kids"));
        assertEquals("Back", ItemPage.backSpoken(null));
    }

    // ── no layout shift ──

    @Test public void theListReservesTheTappedRowsCountElseSix() {
        assertEquals(31, ItemPage.reservedRows(31));
        assertEquals(6, ItemPage.reservedRows(0));
        assertEquals("a bound on a bad count", 200, ItemPage.reservedRows(4000));
    }

    @Test public void thePanelIsTheSameHeightBeforeAndAfterTheData() {
        // Every part of the panel is a fixed slot: the 2:3 poster box, one facts line, the 52 dp button, the header row.
        // Before the data (one title line, no facts) and after it (two and one): the same height beside a poster.
        assertEquals(ItemPage.headerBlockDp(true, 1, 0), ItemPage.headerBlockDp(true, 2, 1));
        assertEquals(ItemPage.POSTER_W_DP * 3 / 2, ItemPage.POSTER_H_DP);
    }

    @Test public void aShowsHeaderCountsSeasons() {
        assertEquals("5 seasons", ItemPage.seasonCountWords(5, HomeWords.SHOW.words()));
        assertEquals("1 season", ItemPage.seasonCountWords(1, HomeWords.SHOW.words()));
        assertEquals("a show of courses, never its lessons", "5 courses", ItemPage.seasonCountWords(5, HomeWords.COURSES.words()));
        assertEquals("before home's words", "5 seasons", ItemPage.seasonCountWords(5, dev.daysidestation.dayside.shellkit.Lexicon.DEFAULT));
        assertEquals("Seasons", ItemPage.seasonsHeading(HomeWords.SHOW.words()));
        assertEquals("Courses", ItemPage.seasonsHeading(HomeWords.COURSES.words()));
        assertEquals("2 finished", ItemPage.showSummary(2, 5));
        assertEquals("All watched", ItemPage.showSummary(5, 5));
        assertEquals("", ItemPage.showSummary(0, 5));
    }

    // ── a show's page from its seasons' household counts (home 2026-12-11) ──

    private static ItemPage.SeasonCounts counts(int eps, int watched, int started, long left) throws Exception {
        return ItemPage.SeasonCounts.of(new JSONObject().put("episodes", eps).put("watchedEpisodes", watched)
                .put("startedEpisodes", started).put("leftSec", left));
    }

    @Test public void theShowHeaderSaysStartedFinishedAndTimeLeft() throws Exception {
        List<ItemPage.SeasonCounts> s = Arrays.asList(counts(8, 8, 0, 0), counts(10, 3, 1, 50_000), counts(6, 0, 1, 40_000), counts(5, 0, 0, 21_600));
        assertEquals("2\u00A0started · 1\u00A0finished · 31\u00A0h\u00A0left", ItemPage.showProgress(s));
        assertEquals("All watched", ItemPage.showProgress(Arrays.asList(counts(8, 8, 0, 0), counts(2, 2, 0, 0))));
        assertEquals("Not started · 6\u00A0h", ItemPage.showProgress(Arrays.asList(counts(5, 0, 0, 21_600))));
        // No counts (an older home): null, and the older words stand.
        assertNull(ItemPage.showProgress(Arrays.asList(ItemPage.SeasonCounts.of(new JSONObject()))));
    }

    @Test public void aWholeWatchedSeasonIsCheckedAndItsLineIsItsShare() throws Exception {
        ItemPage.SeasonCounts done = counts(8, 8, 0, 0), half = counts(8, 4, 1, 3600);
        assertTrue(done.finished());
        assertEquals("\u2713 8 ep", ItemPage.seasonBadge(done.episodes, done.finished()));
        assertEquals("8 ep", ItemPage.seasonBadge(half.episodes, half.finished()));
        assertEquals(0.5f, half.share(), 0.001f);
        assertFalse(ItemPage.SeasonCounts.of(null).known);
    }

    @Test public void theShowButtonResumesTheSeasonUnderWay() throws Exception {
        // An episode under way in season 3: that one, even past a begun season 2.
        List<ItemPage.SeasonCounts> s = Arrays.asList(counts(8, 8, 0, 0), counts(10, 3, 0, 5000), counts(6, 2, 1, 4000));
        assertEquals(2, ItemPage.resumeSeason(s));
        assertEquals("Resume Season 3 · Ep 3", ItemPage.showSeason("Season 3", s.get(2)).head);
        // None under way: the first begun, then the first not finished.
        assertEquals(1, ItemPage.resumeSeason(Arrays.asList(counts(8, 8, 0, 0), counts(10, 3, 0, 5000), counts(6, 0, 0, 4000))));
        assertEquals(1, ItemPage.resumeSeason(Arrays.asList(counts(8, 8, 0, 0), counts(10, 0, 0, 5000))));
        assertEquals(-1, ItemPage.resumeSeason(Arrays.asList(counts(8, 8, 0, 0))));
        assertEquals(-1, ItemPage.resumeSeason(Arrays.asList(ItemPage.SeasonCounts.of(new JSONObject()))));
        assertEquals("Play Season 2", ItemPage.showSeason("Season 2", counts(10, 0, 0, 5000)).head);
    }

    @Test public void aPosterSaysItsLengthOrWhatIsLeft() {
        assertEquals("1 h 42 min", ItemPage.posterBadge("movie", 6120, 0, false, 0));
        assertEquals("1 h 7 min left", ItemPage.posterBadge("movie", 6120, 2100, false, 0));
        assertEquals("\u2713 1 h 42 min", ItemPage.posterBadge("movie", 6120, 0, true, 0));
        assertEquals("75 ep", ItemPage.posterBadge("show", 0, 0, false, 75));
        assertEquals("", ItemPage.posterBadge("movie", 0, 0, false, 0));
    }
}
