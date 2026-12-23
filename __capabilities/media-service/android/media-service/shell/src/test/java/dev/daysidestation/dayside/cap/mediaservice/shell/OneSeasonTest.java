package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.ShowContext;
import dev.daysidestation.dayside.shellkit.SeriesLine;

import dev.daysidestation.dayside.shellkit.PlayButton;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import org.json.JSONObject;
import org.junit.Test;

/**
 * Phone 386, the owner: "In Plex, if there's only one season, it treats the season as the show. Why not just take
 * me there to start with?" A one-season show opens on its episodes, titled by the show; Back never lands on a page
 * that lists one season; a multi-season show is unchanged, but the context line lands on the current season.
 */
public class OneSeasonTest {
    private static final String SRC = "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/";

    private static String src(String file) throws Exception {
        return new String(Files.readAllBytes(Paths.get(SRC + file)), StandardCharsets.UTF_8);
    }

    private static JSONObject season(String id, String title) throws Exception {
        return new JSONObject().put("id", id).put("kind", "season").put("title", title).put("video", true);
    }

    @Test public void aShowWithOneSeasonIsThatSeason() throws Exception {
        List<JSONObject> one = Arrays.asList(season("c:plex:663033", "Season 1"));
        assertEquals("c:plex:663033", OneSeason.only(one).optString("id"));
        assertNull("two seasons keep the show's page", OneSeason.only(Arrays.asList(season("c:plex:1", "Season 1"), season("c:plex:2", "Season 2"))));
        assertNull("Specials are a second season", OneSeason.only(Arrays.asList(season("c:plex:0", "Specials"), season("c:plex:1", "Season 1"))));
        assertNull("a More row: there may be more", OneSeason.only(Arrays.asList(season("c:plex:1", "Season 1"),
                new JSONObject().put("id", "m:next").put("kind", "more"))));
        assertNull("an episode beside it is not a season-only show", OneSeason.only(Arrays.asList(season("c:plex:1", "Season 1"),
                new JSONObject().put("id", "p:plex:9").put("kind", "episode"))));
        assertNull("nothing yet", OneSeason.only(new ArrayList<>()));
    }

    @Test public void theRouteGoesStraightToTheEpisodes() throws Exception {
        String browse = src("BrowseActivity.java");
        // The answer of a show's page with one season: the page gives way to the season, kept for next time.
        assertTrue(browse.contains("JSONObject only = append || offline ? null : OneSeason.only(rows);"));
        assertTrue(browse.contains("insteadSeason(only.optString(\"id\")"));
        // A show known to have one season never draws: onCreate goes straight on.
        assertTrue(browse.contains("OneSeason.kept(prefs().getString(OneSeason.KEY + parent, null), System.currentTimeMillis())"));
        // Titled by the show; everything the show was opened with rides along (scope, arming, where it came from).
        assertTrue(browse.contains("Intent i = new Intent(getIntent());"));
        assertTrue(browse.contains(".putExtra(\"kind\", \"season\").putExtra(\"title\", title)"));
    }

    @Test public void backSkipsTheShowPage() throws Exception {
        String browse = src("BrowseActivity.java");
        // The show's page finishes as the season opens, without a transition, and forwards its result.
        int at = browse.indexOf("private void insteadSeason(");
        String body = browse.substring(at, browse.indexOf("\n    }\n", at));
        assertTrue(body.contains("Intent.FLAG_ACTIVITY_FORWARD_RESULT"));
        assertTrue(body.contains("finish();"));
        assertTrue(body.contains("overridePendingTransition(0, 0)"));
        // And the season has no Up to a show page that would only send it back.
        assertTrue(browse.contains("String show = onlySeason || about == null ? \"\" : about.optString(\"showId\", \"\");"));
        // A page that gave way in onCreate never attached its mini player.
        assertTrue(browse.contains("if (mini != null) mini.release();"));
    }

    @Test public void keptPairsAreTrustedForAWeek() {
        long now = 1_800_000_000_000L;
        String stored = OneSeason.keep("c:plex:663033", now);
        assertEquals("c:plex:663033", OneSeason.kept(stored, now + 1000));
        assertEquals("a week on, the show is asked again", "", OneSeason.kept(stored, now + OneSeason.KEEP_MS));
        assertEquals("", OneSeason.kept(null, now));
        assertEquals("", OneSeason.kept("garbage", now));
    }

    @Test public void theContextLineLandsOnTheSeason() throws Exception {
        JSONObject one = new JSONObject("{\"title\":\"Ambient\",\"season\":{\"number\":1,\"title\":\"Season 1\",\"of\":1},\"episode\":{\"number\":2,\"of\":11}}");
        JSONObject many = new JSONObject("{\"title\":\"A Show\",\"season\":{\"number\":2,\"title\":\"Season 2\",\"of\":5},\"episode\":{\"number\":4,\"of\":10}}");
        assertTrue(OneSeason.onlySeason(SeriesLine.parse(one)));
        assertFalse(OneSeason.onlySeason(SeriesLine.parse(many)));
        assertFalse("not known: the season's own title", OneSeason.onlySeason(null));
        assertEquals("one season: the show's name", "Ambient", OneSeason.title(true, "Ambient", "Season 1"));
        assertEquals("many: the season's", "Season 2", OneSeason.title(false, "A Show", "Season 2"));
        String np = src("NowPlayingActivity.java");
        assertTrue(np.contains("boolean only = season && OneSeason.onlySeason(namesSeries);"));
        assertTrue(np.contains("BrowseActivity.openSeason(this, ShowContext.page(id), ctx.showTitle, ctx.seasonTitle, only,"));
    }

    @Test public void theButtonNamesTheEpisodeNotTheSeason() {
        ItemPage.Episode e3 = new ItemPage.Episode(3, 3600, 1200, false, "2026-12-11 07:00:00");
        ItemPage.SeasonButton b = ItemPage.seasonPrimary(Arrays.asList(
                new ItemPage.Episode(1, 3600, 0, true, ""), new ItemPage.Episode(2, 3600, 0, true, ""), e3), 1f);
        String titled = ItemPage.titled(b, e3, "Forest Cabin Fireplace", false);
        assertEquals("Resume E3 · Forest Cabin Fireplace", titled);
        assertFalse(titled.contains("Season"));
        assertEquals("a course's lesson by its number", "Resume 3 · Boundaries", ItemPage.titled(b, e3, "Boundaries", true));
        assertNull("no title: the short words", ItemPage.titled(b, e3, "", false));
        // The pill shows it when it fits, and the shorter words when it does not.
        b.headTitled = titled;
        PlayButton.Fit wide = PlayButton.fit(b, "", null, 2000, 1f, chars());
        assertEquals(titled, wide.head);
        PlayButton.Fit narrow = PlayButton.fit(b, "", null, PlayButton.leftFixed(1f) + 12, 1f, chars());
        assertEquals("Resume 3", narrow.head);
    }

    private static PlayButton.Measure chars() {
        return new PlayButton.Measure() {
            @Override public float head(String s) { return s.length(); }
            @Override public float detail(String s) { return s.length(); }
            @Override public float chip(String s) { return s.length(); }
        };
    }

    /**
     * Phone 387: Continue watching opens the episode's season with no word of its show (ContinueRow.page: kind
     * season, no title), and the page said "Season 1". Every route gives the show's name: the season learns it
     * stands for its show from the kept pair or the show's one season, and takes the show's name and art.
     */
    @Test public void theContinueWatchingRouteIsTitledByTheShow() throws Exception {
        assertTrue(OneSeason.standsForShow("c:plex:2", "", 1));
        assertTrue(OneSeason.standsForShow("c:plex:2", "c:plex:2", 0));
        assertFalse(OneSeason.standsForShow("c:plex:2", "", 3));
        assertFalse(OneSeason.standsForShow("c:plex:2", "c:plex:9", 0));
        assertFalse(OneSeason.standsForShow("c:plex:2", "", 0));
        assertEquals("show-portrait", OneSeason.showArt(new JSONObject().put("portrait", "show-portrait").put("art", "a"), "season"));
        assertEquals("show-art", OneSeason.showArt(new JSONObject().put("art", "show-art"), "season"));
        assertEquals("season", OneSeason.showArt(null, "season"));
        String browse = src("BrowseActivity.java");
        int load = browse.indexOf("private void loadAbout()");
        String body = browse.substring(load, browse.indexOf("private boolean seasonAsked", load));
        assertEquals("the cached and the fresh about both teach the page", 2, body.split("learnOnlySeason\\(").length - 1);
        String learn = browse.substring(browse.indexOf("private void learnOnlySeason("));
        learn = learn.substring(0, learn.indexOf("/** A page with no name yet"));
        assertTrue(learn.contains("title = show;"));
        assertTrue(learn.contains("OneSeason.showArt("));
        assertTrue(learn.contains("onlySeason = true;"));
    }
}
