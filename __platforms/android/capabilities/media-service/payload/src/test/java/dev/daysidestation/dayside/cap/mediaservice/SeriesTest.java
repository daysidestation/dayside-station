package dev.daysidestation.dayside.cap.mediaservice;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class SeriesTest {
    private static final String BLOCK = "{\"title\":\"Sample Courses\",\"season\":{\"number\":5,\"title\":\"Talking With Kids\",\"of\":5},"
            + "\"episode\":{\"number\":2,\"of\":31}}";

    @Test public void homesSeriesBlockIsTakenAsItIs() throws Exception {
        JSONObject s = Series.of(new JSONObject("{\"type\":\"episode\",\"series\":" + BLOCK + "}"));
        assertEquals("Sample Courses", s.getString("title"));
        assertEquals(5, s.getJSONObject("season").getInt("number"));
        assertEquals("Talking With Kids", s.getJSONObject("season").getString("title"));
        assertEquals(5, s.getJSONObject("season").getInt("of"));
        assertEquals(2, s.getJSONObject("episode").getInt("number"));
        assertEquals(31, s.getJSONObject("episode").getInt("of"));
    }

    @Test public void theBlockInsideMetadataCountsToo() throws Exception {
        JSONObject s = Series.of(new JSONObject("{\"metadata\":{\"type\":\"episode\",\"series\":" + BLOCK + "}}"));
        assertEquals(31, s.getJSONObject("episode").getInt("of"));
    }

    /** Home deploys before the phone: an answer without the block has no line, never one guessed from raw fields. */
    @Test public void anAnswerWithoutTheBlockHasNone() throws Exception {
        JSONObject play = new JSONObject("{\"contentId\":\"plex:1002\",\"title\":\"Lecture 2\",\"grandparentTitle\":\"Sample Courses\","
                + "\"metadata\":{\"type\":\"episode\",\"parentIndex\":5,\"itemIndex\":2,\"grandparentTitle\":\"Sample Courses\"}}");
        assertNull(Series.of(play));
        assertNull(Series.of(new JSONObject("{\"showId\":\"plex:800\",\"showTitle\":\"Sample Courses\",\"parentIndex\":2,\"itemIndex\":7}")));
    }

    @Test public void aSongAFilmAndAnEpisodeWithNoNumberHaveNone() throws Exception {
        assertNull("a track's index is not an episode", Series.of(new JSONObject("{\"metadata\":{\"type\":\"track\",\"parentIndex\":1,\"itemIndex\":3}}")));
        assertNull(Series.of(new JSONObject("{\"metadata\":{\"type\":\"movie\"}}")));
        assertNull(Series.of(new JSONObject("{\"metadata\":{\"type\":\"episode\",\"parentIndex\":1}}")));
        assertNull(Series.of(new JSONObject("{\"series\":{\"title\":\"A Show\"}}")));
        assertNull(Series.of(null));
    }

    @Test public void aCountBelowTheNumberIsDropped() throws Exception {
        JSONObject s = Series.of(new JSONObject("{\"series\":{\"episode\":{\"number\":9,\"of\":4}}}"));
        assertEquals(9, s.getJSONObject("episode").getInt("number"));
        assertFalse(s.getJSONObject("episode").has("of"));
    }

    @Test public void aTrackCarriesItsSeriesToTheShell() throws Exception {
        Track t = new Track("plex:1002", "https://h/s", "Lecture 2", "Sample Courses", "Talking With Kids", null, "", 600_000);
        t.series = Series.of(new JSONObject("{\"series\":" + BLOCK + "}"));
        assertEquals(31, t.toJson().getJSONObject("series").getJSONObject("episode").getInt("of"));
        assertEquals("kept by a copy", 31, t.withId("plex:9").toJson().getJSONObject("series").getJSONObject("episode").getInt("of"));
        assertFalse(new Track("plex:1", "https://h/s", "Song", "", "", null, "", 1).toJson().has("series"));
    }

    /** An episode's show and season (home's showId/seasonId beside it) ride to the shell: Now playing's chips open them. */
    @Test public void anEpisodesShowAndSeasonRideToTheShell() throws Exception {
        JSONObject item = new JSONObject("{\"showId\":\"plex:800\",\"seasonId\":\"plex:801\",\"showTitle\":\"Sample Courses\","
                + "\"seasonTitle\":\"Talking With Kids\",\"series\":" + BLOCK + "}");
        JSONObject c = Series.context(item);
        assertEquals("plex:800", c.getString("showId"));
        assertEquals("plex:801", c.getString("seasonId"));
        assertEquals("Sample Courses", c.getString("showTitle"));
        assertEquals("Talking With Kids", c.getString("seasonTitle"));
        Track t = new Track("plex:1002", "https://h/s", "Lecture 2", "", "", null, "", 600_000);
        t.context = c;
        assertEquals("plex:801", t.toJson().getJSONObject("context").getString("seasonId"));
        assertEquals("kept by a copy", "plex:800", t.withId("plex:9").toJson().getJSONObject("context").getString("showId"));
        assertNull("a song has none", Series.context(new JSONObject("{\"parentTitle\":\"An Album\"}")));
        assertNull(Series.context(null));
        assertFalse(new Track("plex:1", "https://h/s", "Song", "", "", null, "", 1).toJson().has("context"));
    }

    /** phone 381: an episode's show and season from home's relations tree when its own fields leave them out. */
    @Test public void theContextComesFromTheRelationsTree() throws Exception {
        org.json.JSONObject item = new org.json.JSONObject("{\"contentId\":\"plex:663035\",\"relations\":{\"tree\":["
                + "{\"role\":\"parent\",\"kind\":\"season\",\"id\":\"plex:663033\",\"title\":\"Season 1\"},"
                + "{\"role\":\"grandparent\",\"kind\":\"show\",\"id\":\"plex:663032\",\"title\":\"Ambient\"}]}}");
        org.json.JSONObject c = Series.context(item);
        org.junit.Assert.assertEquals("plex:663032", c.getString("showId"));
        org.junit.Assert.assertEquals("Ambient", c.getString("showTitle"));
        org.junit.Assert.assertEquals("plex:663033", c.getString("seasonId"));
        org.junit.Assert.assertEquals("Season 1", c.getString("seasonTitle"));
        // The item's own fields win; the tree only fills what they leave out.
        item.put("showId", "plex:9").put("showTitle", "Own");
        org.junit.Assert.assertEquals("Own", Series.context(item).getString("showTitle"));
        org.junit.Assert.assertNull("an album and an artist are no show", Series.context(new org.json.JSONObject(
                "{\"relations\":{\"tree\":[{\"role\":\"parent\",\"kind\":\"album\",\"id\":\"plex:2\"}]}}")));
    }
}
