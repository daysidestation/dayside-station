package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.SeriesLine;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class SeriesLineTest {
    private static final String DOT = " · ";

    private static SeriesLine of(String json) throws Exception { return SeriesLine.parse(new JSONObject(json)); }

    /** The incident's course: a named season (the course) inside a show of courses. */
    @Test public void aCoursesLectureSaysItsNumberItsCountAndTheCourse() throws Exception {
        SeriesLine s = of("{\"title\":\"Sample Courses\",\"season\":{\"number\":5,\"title\":\"Talking With Kids\",\"of\":5},"
                + "\"episode\":{\"number\":2,\"of\":31}}");
        assertEquals("Lesson 2 of 31" + DOT + "Talking With Kids", s.line());
        assertEquals("Sample Courses", s.title);
        assertEquals("Lesson 2 of 31" + DOT + "Talking With Kids" + DOT + "Sample Courses", s.withBy("Sample Courses"));
    }

    @Test public void withoutACountTheNumberStillShows() throws Exception {
        assertEquals("Lesson 2" + DOT + "Talking With Kids",
                of("{\"season\":{\"number\":5,\"title\":\"Talking With Kids\"},\"episode\":{\"number\":2}}").line());
    }

    @Test public void aPlainFirstSeasonIsNotNamed() throws Exception {
        assertEquals("Episode 3 of 52", of("{\"title\":\"A Show\",\"season\":{\"number\":1,\"title\":\"Season 1\"},\"episode\":{\"number\":3,\"of\":52}}").line());
        assertEquals("Episode 3", of("{\"episode\":{\"number\":3}}").line());
    }

    @Test public void aLaterSeasonOrOneOfSeveralIsNamedByNumber() throws Exception {
        assertEquals("Episode 12 of 36" + DOT + "Season 2",
                of("{\"season\":{\"number\":2,\"title\":\"Season 2\"},\"episode\":{\"number\":12,\"of\":36}}").line());
        assertEquals("Episode 4" + DOT + "Season 1",
                of("{\"season\":{\"number\":1,\"title\":\"Season 1\",\"of\":3},\"episode\":{\"number\":4}}").line());
    }

    @Test public void specialsAreSaid() throws Exception {
        assertEquals("Episode 1" + DOT + "Specials", of("{\"season\":{\"number\":0},\"episode\":{\"number\":1}}").line());
    }

    @Test public void aSeasonNamedAsItsShowIsNotSaidTwice() throws Exception {
        SeriesLine s = of("{\"title\":\"A Course\",\"season\":{\"number\":1,\"title\":\"A Course\"},\"episode\":{\"number\":2}}");
        assertEquals("Lesson 2", s.line());
        assertEquals("Lesson 2" + DOT + "A Course", s.withBy("A Course"));
        assertEquals("Lesson 2", s.withBy(""));
    }

    @Test public void theByLineIsNotRepeatedWhenTheLineAlreadyEndsWithIt() throws Exception {
        SeriesLine s = of("{\"season\":{\"number\":5,\"title\":\"Talking With Kids\"},\"episode\":{\"number\":2}}");
        assertEquals("Lesson 2" + DOT + "Talking With Kids", s.withBy("talking with kids"));
    }

    @Test public void nothingThatIsNotAnEpisodeHasALine() throws Exception {
        assertNull(of("{\"title\":\"A Show\"}"));
        assertNull(of("{\"episode\":{\"number\":0}}"));
        assertNull(SeriesLine.parse((JSONObject) null));
        assertNull(SeriesLine.parse("not json"));
        assertNull(SeriesLine.parse(""));
    }

    @Test public void itTravelsAsTextAndComesBackTheSame() throws Exception {
        SeriesLine s = of("{\"title\":\"Sample Courses\",\"season\":{\"number\":5,\"title\":\"Talking With Kids\"},\"episode\":{\"number\":2,\"of\":31}}");
        assertEquals(s.line(), SeriesLine.parse(s.json()).line());
    }

    /** The payload's track carries the block; the shell keeps it as the media item's extra. */
    @Test public void aResolvedEpisodeCarriesItsLineIntoTheMediaItem() throws Exception {
        TrackAnswer a = TrackAnswer.parse("{\"ok\":true,\"tracks\":[{\"id\":\"plex:1002\",\"url\":\"https://h/s\",\"title\":\"Lecture 2\","
                + "\"artist\":\"Sample Courses\",\"video\":true,\"series\":{\"title\":\"Sample Courses\",\"episode\":{\"number\":2,\"of\":31}}},"
                + "{\"id\":\"plex:7\",\"url\":\"https://h/f\",\"title\":\"A Film\",\"series\":{\"title\":\"x\"}}]}");
        String extra = (String) NodeItems.extrasOf(a.tracks.get(0)).get(SeriesLine.EXTRA);
        assertEquals("Episode 2 of 31", SeriesLine.parse(extra).line());
        assertFalse("a block with no number is not kept", NodeItems.extrasOf(a.tracks.get(1)).containsKey(SeriesLine.EXTRA));
    }

    /** Now playing draws the place in the accent and the season after it: the two parts of the line. */
    @Test public void theLineSplitsIntoThePlaceAndTheSeason() throws Exception {
        SeriesLine s = of("{\"title\":\"Sample Courses\",\"season\":{\"number\":5,\"title\":\"Talking With Kids\",\"of\":5},"
                + "\"episode\":{\"number\":2,\"of\":31}}");
        assertEquals("Lesson 2 of 31", s.place());
        assertEquals("Talking With Kids", s.season());
        assertEquals("", of("{\"episode\":{\"number\":3}}").season());
    }
}
