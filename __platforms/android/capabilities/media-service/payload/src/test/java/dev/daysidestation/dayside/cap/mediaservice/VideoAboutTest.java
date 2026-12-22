package dev.daysidestation.dayside.cap.mediaservice;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class VideoAboutTest {
    /** What GET /api/v1/info/plex/<id> really returns: identity, duration, thumbnail, metadata; no watch state at all. */
    private static JSONObject info(String type) throws Exception {
        return new JSONObject("{\"contentId\":\"plex:101\",\"id\":\"plex:101\",\"source\":\"plex\",\"type\":\"" + type + "\",\"title\":\"Sample\","
                + "\"duration\":6120,\"thumbnail\":\"/api/v1/proxy/plex/library/metadata/101/thumb/1\","
                + "\"metadata\":{\"type\":\"" + type + "\",\"summary\":\"A plot.\",\"year\":2011}}");
    }

    @Test public void anInfoAnswerWithNoWatchStateSaysNothingAboutIt() throws Exception {
        JSONObject about = VideoAbout.of(info("movie"), null);
        assertFalse("not known is not false: the row the page came from decides", about.has("watched"));
        assertFalse(about.has("resumeSec"));
        assertEquals("A plot.", about.getString("summary"));
    }

    @Test public void watchStateThatIsThereIsReported() throws Exception {
        JSONObject i = info("movie").put("watchProgress", 95);
        assertTrue(VideoAbout.of(i, null).getBoolean("watched"));
        JSONObject part = info("movie");
        part.getJSONObject("metadata").put("watchSeconds", 900);
        JSONObject about = VideoAbout.of(part, null);
        assertFalse(about.getBoolean("watched"));
        assertEquals(900, about.getLong("resumeSec"));
    }

    @Test public void aShowsSeasonCountIsTheMetadatasNeverItsChildCount() throws Exception {
        JSONObject show = info("show");
        show.getJSONObject("metadata").put("childCount", 62).put("seasonCount", 3);
        JSONObject about = VideoAbout.of(show, null);
        assertEquals(3, about.getInt("seasons"));
        assertFalse("62 is the episodes", about.has("children"));
        JSONObject noSeasons = info("show");
        noSeasons.getJSONObject("metadata").put("childCount", 62);
        assertFalse(VideoAbout.of(noSeasons, null).has("seasons"));
    }

    @Test public void aSeasonsChildCountIsItsEpisodes() throws Exception {
        JSONObject season = info("season");
        season.getJSONObject("metadata").put("childCount", 12);
        assertEquals(12, VideoAbout.of(season, null).getInt("children"));
    }

    /** An episode's page names its place in its series: home's block, the one the player's series line is made of. */
    @Test public void anEpisodeSaysItsPlaceInItsSeries() throws Exception {
        JSONObject ep = info("episode");
        ep.getJSONObject("metadata").put("grandparentTitle", "Sample Courses").put("series", new JSONObject(
                "{\"title\":\"Sample Courses\",\"season\":{\"number\":5,\"title\":\"Talking With Kids\"},\"episode\":{\"number\":2,\"of\":31}}"));
        JSONObject about = VideoAbout.of(ep, null);
        JSONObject series = about.getJSONObject("series");
        assertEquals("Sample Courses", series.getString("title"));
        assertEquals(31, series.getJSONObject("episode").getInt("of"));
        assertEquals("Talking With Kids", series.getJSONObject("season").getString("title"));
        assertEquals("Sample Courses", about.getString("show"));
        assertFalse("the block says the season", about.has("season"));
        assertFalse("a film has none", VideoAbout.of(info("movie"), null).has("series"));
        assertFalse(VideoAbout.of(info("movie"), null).has("show"));
    }

    /** An episode with no number has no series block, and its page still names its show and season. */
    @Test public void anEpisodeWithNoNumberStillNamesItsShowAndSeason() throws Exception {
        JSONObject ep = info("episode");
        ep.getJSONObject("metadata").put("grandparentTitle", "Sample Show").put("parentIndex", 2);
        JSONObject about = VideoAbout.of(ep, null);
        assertFalse(about.has("series"));
        assertEquals("Sample Show", about.getString("show"));
        assertEquals(2, about.getInt("season"));
    }

    /** An episode's page lists its season's episodes and links to the season: home's parent and grandparent ids, as content ids. */
    @Test public void anEpisodeNamesItsSeasonAndShowById() throws Exception {
        JSONObject ep = info("episode");
        ep.getJSONObject("metadata").put("parentId", "643859").put("grandparentId", "226458").put("parentTitle", "Talking With Kids");
        JSONObject about = VideoAbout.of(ep, null);
        assertEquals("plex:643859", about.getString("seasonId"));
        assertEquals("plex:226458", about.getString("showId"));
        assertEquals("Talking With Kids", about.getString("seasonTitle"));
    }

    /** A season's page names its show by id: a swipe up from its rows opens the show (phone 370). */
    @Test public void aSeasonNamesItsShowById() throws Exception {
        JSONObject season = info("season");
        season.getJSONObject("metadata").put("parentId", "226458").put("parentTitle", "Sample Courses");
        JSONObject about = VideoAbout.of(season, null);
        assertEquals("plex:226458", about.getString("showId"));
        assertEquals("Sample Courses", about.getString("show"));
    }

    @Test public void anIdThatIsNotOneIsLeftOut() throws Exception {
        JSONObject ep = info("episode");
        ep.getJSONObject("metadata").put("parentId", "a|b").put("grandparentId", "");
        JSONObject about = VideoAbout.of(ep, null);
        assertFalse(about.has("seasonId"));
        assertFalse(about.has("showId"));
        assertFalse("a film has no season", VideoAbout.of(info("movie").put("metadata", new JSONObject("{\"type\":\"movie\",\"parentId\":\"9\"}")), null).has("seasonId"));
    }

    /** A season's page names its show in the bar; a landscape backdrop, when home sends one, is its hero. */
    @Test public void aSeasonNamesItsShowAndItsBackdropWhenThereIsOne() throws Exception {
        JSONObject season = info("season");
        season.getJSONObject("metadata").put("parentTitle", "Sample Courses");
        JSONObject about = VideoAbout.of(season, null);
        assertEquals("Sample Courses", about.getString("show"));
        assertFalse("the info answer has no art today: nothing to say", about.has("backdrop"));
    }

    /** Plex's lastViewedAt (epoch seconds), when the info answer carries it, is the day it was watched. */
    @Test public void lastViewedAtIsTheDayItWasWatched() throws Exception {
        assertEquals("2026-12-10", VideoAbout.day(1796968125L, java.time.ZoneId.of("America/Los_Angeles")));
        assertEquals("", VideoAbout.day(0, java.time.ZoneId.of("UTC")));
        JSONObject ep = info("episode");
        assertFalse("the info answer has none today", VideoAbout.of(ep, null).has("watchedAt"));
    }

    /** Phone 387: Now playing's info block takes the credits and a clip's channel when home's answer carries them. */
    @Test public void creditsAndAClipsChannel() throws Exception {
        JSONObject film = new JSONObject().put("title", "A Film").put("type", "movie").put("metadata", new JSONObject().put("type", "movie")
                .put("Director", new org.json.JSONArray().put(new JSONObject().put("tag", "A Director")))
                .put("Role", new org.json.JSONArray().put(new JSONObject().put("tag", "One")).put(new JSONObject().put("tag", "Two"))
                        .put(new JSONObject().put("tag", "Three")).put(new JSONObject().put("tag", "Four"))));
        JSONObject a = VideoAbout.of(film, null);
        assertEquals("A Director", a.getString("director"));
        assertEquals(3, a.getJSONArray("cast").length());
        JSONObject clip = new JSONObject().put("title", "How to").put("metadata", new JSONObject().put("channel", "A Channel").put("uploadDate", "2021-03-03T10:00:00Z"));
        JSONObject c = VideoAbout.of(clip, null);
        assertEquals("A Channel", c.getString("channel"));
        assertEquals("2021-03-03", c.getString("uploaded"));
        JSONObject none = VideoAbout.of(new JSONObject().put("title", "Bare").put("metadata", new JSONObject()), null);
        assertFalse(none.has("director") || none.has("cast") || none.has("channel") || none.has("uploaded"));
    }

    /** Phone 388: a season's info names its show by parentRatingKey (or its relations tree), never parentId. */
    @Test public void aSeasonFindsItsShowByItsRatingKey() throws Exception {
        JSONObject season = new JSONObject("{\"id\":\"plex:663033\",\"source\":\"plex\",\"type\":\"season\",\"title\":\"Season 1\","
                + "\"metadata\":{\"type\":\"season\",\"parentTitle\":\"Ambient\",\"parentType\":\"show\",\"parentRatingKey\":\"663032\"}}");
        JSONObject about = VideoAbout.of(season, null);
        assertEquals("plex:663032", about.getString("showId"));
        assertEquals("Ambient", about.getString("show"));
        JSONObject tree = new JSONObject("{\"id\":\"plex:663033\",\"source\":\"plex\",\"type\":\"season\",\"metadata\":{\"type\":\"season\","
                + "\"parentTitle\":\"Ambient\",\"relations\":{\"tree\":[{\"role\":\"parent\",\"kind\":\"show\",\"id\":\"plex:663032\"}]}}}");
        assertEquals("plex:663032", VideoAbout.of(tree, null).getString("showId"));
    }

    /** A page carries home's words, relations and shape; home's {@code art} object is never read as a backdrop. */
    @Test public void aPageCarriesHomesWords() throws Exception {
        JSONObject about = VideoAbout.of(MediaBlockTest.described(info("season"), MediaBlockTest.DESCRIBED_COURSE), null);
        assertEquals("lesson", MediaBlockTest.unit(about));
        assertEquals("landscape", about.getJSONObject("media").getString("shape"));
        assertFalse(about.has("backdrop"));
        assertFalse("home sent none", VideoAbout.of(info("season"), null).has("media"));
    }
}
