package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.MediaFacts;
import dev.daysidestation.dayside.shellkit.ShowContext;
import dev.daysidestation.dayside.shellkit.SeriesLine;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class ContextBlockTest {
    private static final String SERIES = "{\"title\":\"Sample Courses\",\"season\":{\"number\":5,\"title\":\"Talking With Kids\",\"of\":5},"
            + "\"episode\":{\"number\":10,\"of\":31}}";

    private static ShowContext ctx(String json) throws Exception { return ShowContext.of(new JSONObject(json)); }

    /** The course over the title, then "Lesson 10 of 31 · Talking With Kids"; the course and the season open their pages. */
    @Test public void anEpisodeSaysItsCourseAndItsPlaceAndBothLevelsOpen() throws Exception {
        ContextBlock b = ContextBlock.of(SeriesLine.parse(SERIES),
                ctx("{\"showId\":\"plex:800\",\"seasonId\":\"plex:801\",\"showTitle\":\"Sample Courses\",\"seasonTitle\":\"Talking With Kids\"}"), "", HomeWords.COURSE);
        assertEquals("Sample Courses", b.course);
        assertEquals("Lesson 10 of 31", b.place);
        assertEquals("Talking With Kids", b.detail);
        assertEquals("Lesson 10 of 31 · Talking With Kids", b.episodeLine());
        assertTrue(b.courseOpens);
        assertTrue(b.seasonOpens);
    }

    /** A line opens only a level whose id the item names: one that could open nothing is plain text. */
    @Test public void aLineOpensOnlyWithItsId() throws Exception {
        ContextBlock b = ContextBlock.of(SeriesLine.parse(SERIES), ctx("{\"showId\":\"plex:800\"}"), "", HomeWords.COURSE);
        assertTrue(b.courseOpens);
        assertFalse(b.seasonOpens);
        ContextBlock none = ContextBlock.of(SeriesLine.parse(SERIES), ShowContext.NONE, "", HomeWords.COURSE);
        assertFalse(none.courseOpens);
        assertFalse(none.seasonOpens);
        assertTrue("the place alone still makes it an episode", none.episode());
    }

    /** A season the series line does not name is named by its own title; with neither there is nothing to tap. */
    @Test public void theSeasonWordsComeFromTheSeriesOrTheSeasonTitle() throws Exception {
        ContextBlock b = ContextBlock.of(SeriesLine.parse("{\"season\":{\"number\":2},\"episode\":{\"number\":4}}"),
                ctx("{\"showId\":\"plex:800\",\"seasonId\":\"plex:801\"}"), "", HomeWords.COURSE);
        assertEquals("Season 2", b.detail);
        assertTrue(b.seasonOpens);
        assertEquals("", b.course);
        assertFalse("no course words, nothing to tap", b.courseOpens);
        ContextBlock titled = ContextBlock.of(null, ctx("{\"seasonId\":\"plex:801\",\"seasonTitle\":\"Year One\"}"), "", HomeWords.COURSE);
        assertEquals("Year One", titled.episodeLine());
        assertTrue(titled.seasonOpens);
    }

    /** No series block: the course is the show's title or the by-line, and there is no place line. */
    @Test public void withoutASeriesTheCourseComesFromTheShowOrTheByLine() throws Exception {
        ContextBlock b = ContextBlock.of(null, ctx("{\"showId\":\"plex:800\",\"showTitle\":\"A Show\"}"), "Someone", HomeWords.COURSE);
        assertEquals("A Show", b.course);
        assertEquals("", b.place);
        assertEquals("", b.detail);
        assertEquals("Someone", ContextBlock.of(null, ShowContext.NONE, "Someone", HomeWords.COURSE).course);
        assertFalse(ContextBlock.of(null, ShowContext.NONE, "Someone", HomeWords.COURSE).episode());
        assertTrue(b.episode());
    }

    /**
     * Every line that shows › opens a page (phone 366: the course and season chevrons were reported dead).
     * The mark and the tap read one rule (ContextBlock.tap), and the activity's two handlers go through it to
     * openContext; a line left over from the last item loses its mark while no block decides its taps.
     */
    @Test public void everyMarkedLineNavigates() throws Exception {
        String[] contexts = { "{\"showId\":\"plex:800\",\"seasonId\":\"plex:801\",\"showTitle\":\"Sample Courses\",\"seasonTitle\":\"Talking With Kids\"}",
                "{\"showId\":\"plex:800\"}", "{\"seasonId\":\"plex:801\",\"seasonTitle\":\"Year One\"}", "{}" };
        String[] series = { SERIES, null, "{\"season\":{\"number\":2},\"episode\":{\"number\":4}}" };
        int marked = 0;
        for (String c : contexts) for (String sr : series) for (String by : new String[] { "", "Someone" }) {
            ShowContext ctx = c.equals("{}") ? ShowContext.NONE : ctx(c);
            ContextBlock b = ContextBlock.of(sr == null ? null : SeriesLine.parse(sr), ctx, by, HomeWords.COURSE);
            for (ContextBlock.Line line : ContextBlock.Line.values()) {
                if (!b.marked(line)) { assertEquals(ContextBlock.Opens.NONE, b.tap(line)); continue; }
                marked++;
                ContextBlock.Opens to = b.tap(line);
                assertEquals(line == ContextBlock.Line.COURSE ? ContextBlock.Opens.SHOW : ContextBlock.Opens.SEASON, to);
                // The page it opens has an id to open.
                assertFalse(c + " " + line, (to == ContextBlock.Opens.SHOW ? ctx.showId : ctx.seasonId).isEmpty());
            }
        }
        assertTrue("the fixtures mark some lines", marked > 4);
        assertEquals("Finlayson-Fife Courses", ContextBlock.unmarked("Finlayson-Fife Courses" + ContextBlock.MARK));
        assertEquals("Episode 12 of 31", ContextBlock.unmarked("Episode 12 of 31"));
    }

    /** The activity's handlers: each line's click goes through the block's tap to openContext, never to nothing. */
    @Test public void theHandlersOpenThePages() throws Exception {
        String src = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(src.contains("artistLine.setOnClickListener(v -> tapLine(ContextBlock.Line.COURSE, artistLine, \"artists\"))"));
        assertTrue(src.contains("albumLine.setOnClickListener(v -> tapLine(ContextBlock.Line.EPISODE, albumLine, \"albums\"))"));
        assertTrue("the context line's tap and mark are the block's", src.contains("b.contextTap()") && src.contains("block.contextTap()"));
        assertTrue(src.contains("case SHOW: openContext(false)") && src.contains("case SEASON: openContext(true)"));
        assertFalse("no hand-made mark", src.contains("b.append(\" \\u203a\")"));
    }

    /** phone 381: the show first, then the season and the episode; it taps to the season (phone 386), else the show. */
    @Test public void theContextLineIsTheShowThenTheSeasonThenThePlace() throws Exception {
        ContextBlock b = ContextBlock.of(SeriesLine.parse(SERIES),
                ctx("{\"showId\":\"plex:800\",\"seasonId\":\"plex:801\",\"showTitle\":\"Sample Courses\",\"seasonTitle\":\"Talking With Kids\"}"), "", HomeWords.COURSE);
        assertEquals("Sample Courses · Talking With Kids · Lesson 10 of 31", b.contextLine());
        assertNull("a course's lesson has no short form", b.compactLine());
        assertEquals("Talking With Kids", b.opensName());
        assertEquals("phone 386: the current season, not the show", ContextBlock.Opens.SEASON, b.contextTap());
        ContextBlock noSeason = ContextBlock.of(null, ctx("{\"showId\":\"plex:800\",\"showTitle\":\"A Show\"}"), "", HomeWords.COURSE);
        assertEquals("A Show", noSeason.contextLine());
        assertEquals(ContextBlock.Opens.SHOW, noSeason.contextTap());
        ContextBlock seasonOnly = ContextBlock.of(null, ctx("{\"seasonId\":\"plex:801\",\"seasonTitle\":\"Year One\"}"), "", HomeWords.COURSE);
        assertEquals("Year One", seasonOnly.contextLine());
        assertEquals("no show: the season", ContextBlock.Opens.SEASON, seasonOnly.contextTap());
        assertEquals(ContextBlock.Opens.NONE, ContextBlock.of(null, ctx("{}"), "Someone", HomeWords.COURSE).contextTap());
    }

    /** The living room TV's "Log Fireplace" (phone 381): its screen session, as the backend sends it. */
    private static final String AMBIENT = "{\"contentId\":\"plex:663035\",\"title\":\"Log Fireplace\",\"showTitle\":\"Ambient\","
            + "\"seasonTitle\":\"Season 1\",\"showId\":\"plex:663032\",\"seasonId\":\"plex:663033\","
            + "\"series\":{\"title\":\"Ambient\",\"season\":{\"number\":1,\"title\":\"Season 1\",\"of\":1},\"episode\":{\"number\":2,\"of\":11}}}";

    private static ContextBlock ambient() throws Exception {
        JSONObject item = new JSONObject(AMBIENT);
        return ContextBlock.of(SeriesLine.parse(item.getJSONObject("series")), ShowContext.of(item), "", HomeWords.SHOW);
    }

    /** A character a unit: wide enough for the short form, or for nothing but a cut show name. */
    private static final ContextBlock.Measure CHARS = t -> t.length();

    @Test public void theShowLeadsAndASeasonByNumberCollapses() throws Exception {
        ContextBlock b = ambient();
        assertEquals("Ambient · Season 1 · Episode 2 of 11", b.contextLine());
        assertEquals("Ambient · S1 E2 of 11", b.compactLine());
        assertEquals("the short form when it fits", "Ambient · S1 E2 of 11", b.contextLine(CHARS, 40, ContextBlock.MARK));
        assertEquals("exactly fits, the mark too", "Ambient · S1 E2 of 11", b.contextLine(CHARS, 23, ContextBlock.MARK));
        assertEquals("phone 386: tapping it opens the season (the show's only one)", ContextBlock.Opens.SEASON, b.contextTap());
        assertEquals("the page a tap opens, by its name", "Season 1", b.opensName());
    }

    /** The words are home's, whatever the season is titled: a named season of a show has episodes, a numbered one of a course lessons. */
    @Test public void theUnitIsHomesNotTheSeasonsTitle() throws Exception {
        ShowContext c = ctx("{\"showId\":\"plex:800\",\"seasonId\":\"plex:801\",\"showTitle\":\"A Show\"}");
        ContextBlock named = ContextBlock.of(SeriesLine.parse(SERIES), c, "", HomeWords.SHOW);
        assertEquals("Episode 10 of 31", named.place);
        assertNull("a season's own name is never dropped for its number", named.compactLine());
        String numbered = "{\"season\":{\"number\":2},\"episode\":{\"number\":4}}";
        ContextBlock lesson = ContextBlock.of(SeriesLine.parse(numbered), c, "", HomeWords.COURSE);
        assertEquals("Lesson 4", lesson.place);
        assertNull("only a show's episode is an E", lesson.compactLine());
        ContextBlock unsaid = ContextBlock.of(SeriesLine.parse(numbered), c, "", MediaFacts.NONE);
        assertEquals("Track 4", unsaid.place);
        assertNull(unsaid.compactLine());
        assertEquals("A Show", ContextBlock.of(null, ctx("{\"showId\":\"plex:800\",\"showTitle\":\"A Show\"}"), "", HomeWords.SHOW).opensName());
        assertEquals("", ContextBlock.of(null, ShowContext.NONE, "Someone", HomeWords.SHOW).opensName());
    }

    @Test public void tooNarrowTheLongFormEllipsizesTheShowOnly() throws Exception {
        JSONObject item = new JSONObject(AMBIENT.replace("\"showTitle\":\"Ambient\"", "\"showTitle\":\"Ambient Fireplaces of the World\"")
                .replace("\"title\":\"Ambient\"", "\"title\":\"Ambient Fireplaces of the World\""));
        ContextBlock b = ContextBlock.of(SeriesLine.parse(item.getJSONObject("series")), ShowContext.of(item), "", HomeWords.SHOW);
        String line = b.contextLine(CHARS, 40, ContextBlock.MARK);
        assertTrue(line, line.endsWith(" · Season 1 · Episode 2 of 11"));
        assertTrue(line, line.startsWith("Ambient") && line.contains(ContextBlock.ELLIPSIS));
        assertTrue("fits with its mark", (line + ContextBlock.MARK).length() <= 40);
        assertEquals("always one character of the show", "A" + ContextBlock.ELLIPSIS + " · Season 1 · Episode 2 of 11", b.contextLine(CHARS, 5, ""));
    }

    @Test public void theSameOnThisPhoneFromTheServersRelations() throws Exception {
        // The phone's own episode: no showId fields, the relations tree names its season and show.
        JSONObject item = new JSONObject("{\"contentId\":\"plex:663035\",\"relations\":{\"tree\":["
                + "{\"role\":\"parent\",\"kind\":\"season\",\"id\":\"plex:663033\",\"title\":\"Season 1\"},"
                + "{\"role\":\"grandparent\",\"kind\":\"show\",\"id\":\"plex:663032\",\"title\":\"Ambient\"}]}}");
        ShowContext c = ShowContext.of(item);
        assertEquals("plex:663032", c.showId);
        assertEquals("Ambient", c.showTitle);
        assertEquals("plex:663033", c.seasonId);
        ContextBlock b = ContextBlock.of(SeriesLine.parse("{\"season\":{\"number\":1},\"episode\":{\"number\":2,\"of\":11}}"), c, "", HomeWords.SHOW);
        assertEquals("Ambient · Season 1 · Episode 2 of 11", b.contextLine());
        assertEquals("Ambient · S1 E2 of 11", b.compactLine());
        // Music's tree (album, artist) is no show.
        assertSame(ShowContext.NONE, ShowContext.of(new JSONObject("{\"relations\":{\"tree\":[{\"role\":\"parent\",\"kind\":\"album\",\"id\":\"plex:2\"},"
                + "{\"role\":\"grandparent\",\"kind\":\"artist\",\"id\":\"plex:1\"}]}}")));
    }

    /** The activity draws the measured line with its mark, from the block. */
    @Test public void theActivityMeasuresTheLine() throws Exception {
        String src = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(src.contains("block.contextLine(artistLine.getPaint()::measureText, contextWidth(), mark)"));
    }
}
