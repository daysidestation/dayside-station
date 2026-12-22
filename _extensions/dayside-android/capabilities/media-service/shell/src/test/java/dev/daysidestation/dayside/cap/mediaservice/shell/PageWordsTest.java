package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.shellkit.Lexicon;
import dev.daysidestation.dayside.shellkit.MediaFacts;

import org.json.JSONObject;
import org.junit.Test;

public class PageWordsTest {
    private static String terms(String collection, String unit, String parent) {
        return "\"terms\":{\"collection\":\"" + collection + "\",\"collections\":\"" + collection + "s\",\"unit\":\"" + unit + "\",\"units\":\"" + unit
                + "s\",\"parent\":\"" + parent + "\"}";
    }

    private static MediaFacts facts(String collection, String unit) { return MediaFacts.decode("{" + terms(collection, unit, collection) + "}"); }

    private static MediaFacts leaf(String collection, String unit, String parent, String parentKind, String parentId, String grandparentId) {
        return MediaFacts.decode("{" + terms(collection, unit, parent) + ",\"relations\":{\"tree\":[{\"role\":\"parent\",\"kind\":\"" + parentKind
                + "\",\"id\":\"" + parentId + "\"},{\"role\":\"grandparent\",\"kind\":\"x\",\"id\":\"" + grandparentId + "\"}]}}");
    }

    private static final MediaFacts EPISODE = leaf("show", "episode", "season", "season", "plex:20", "plex:2");
    private static final MediaFacts TRACK = leaf("album", "track", "album", "album", "plex:30", "plex:3");

    private static String armed(MediaFacts item, String content, String page) {
        Lexicon.Words w = PageWords.of(MediaFacts.NONE, true, item, content, page);
        return w == Lexicon.DEFAULT ? "default" : w.collection + "/" + w.unit;
    }

    @Test public void thePagesOwnBlockThenTheLevelsThenTheArmedItemsParentThenTheDefault() throws Exception {
        JSONObject about = new JSONObject().put("media", new JSONObject("{" + terms("course", "lesson", "course") + "}"));
        MediaFacts level = facts("season", "episode");
        assertEquals("course", PageWords.of(PageWords.own(about, true, level, true), true, EPISODE, "plex:21", "plex:20").collection);
        assertEquals("season", PageWords.of(PageWords.own(new JSONObject().put("year", "1999"), true, level, true), true, TRACK, "plex:31", "plex:30").collection);
        assertEquals("album", PageWords.of(MediaFacts.NONE, true, TRACK, "plex:31", "plex:30").collection);
        assertSame(Lexicon.DEFAULT, PageWords.of(MediaFacts.NONE, false, TRACK, "plex:31", "plex:30"));
        assertSame(Lexicon.DEFAULT, PageWords.of(MediaFacts.NONE, true, null, null, null));
    }

    @Test public void theArmedItemSpeaksForThePageItIsDirectlyIn() {
        assertEquals("season/episode", armed(EPISODE, "plex:21", "plex:20"));
        assertEquals("album/track", armed(TRACK, "plex:31", "plex:30"));
    }

    /** An artist, a show and a playlist hold it at a distance: its words would name the wrong thing. */
    @Test public void theArmedItemSaysNothingOfAPageFurtherUpOrAPlaylist() {
        assertEquals("the artist", "default", armed(TRACK, "plex:31", "plex:3"));
        assertEquals("the show", "default", armed(EPISODE, "plex:21", "plex:2"));
        assertEquals("a playlist", "default", armed(TRACK, "plex:31", "plex:9"));
        assertEquals("a playlist the card itself names", "default", armed(TRACK, "plex:9", "plex:9"));
        assertEquals("its own page", "default", armed(EPISODE, "plex:21", "plex:21"));
    }

    /** A text page's id ("text:") is in no tree: the card's own content id says the page is what its part is in. */
    @Test public void aTextPageIsKnownByTheCardsContentId() {
        MediaFacts poem = leaf("poem collection", "poem", "poem collection", "collection", "readalong:poetry/sample", "");
        assertEquals("poem collection/poem", armed(poem, "text:poem/sample", "text:poem/sample"));
        assertEquals("default", armed(poem, "text:poem/sample", "text:poem"));
        MediaFacts chapter = leaf("book", "chapter", "book", "collection", "", "");
        assertEquals("in the edition this phone shows", "book/chapter", armed(chapter, "text:scripture/bom/alma", "text:scripture/bom/alma@esv"));
    }

    /** A row's way up is the nearest thing the page is in, by home's word for it; none while home has named none. */
    @Test public void theParentsNounIsHomes() {
        assertEquals("an episode's season", "season", PageWords.parentNoun(EPISODE));
        assertEquals("a lesson's course", "course", PageWords.parentNoun(leaf("collection", "lesson", "course", "season", "plex:20", "plex:2")));
        assertEquals("a season's show", "show", PageWords.parentNoun(leaf("season", "episode", "season", "show", "plex:2", "")));
        assertEquals("", PageWords.parentNoun(facts("season", "episode")));
        assertEquals("", PageWords.parentNoun(MediaFacts.NONE));
    }

    /** An answer from this visit over one kept from an earlier; of two alike, the about first. One with no words never counts. */
    @Test public void thePagesOwnFactsAreTheFreshestThenTheAbouts() throws Exception {
        MediaFacts level = facts("season", "episode");
        JSONObject about = new JSONObject().put("media", new JSONObject("{" + terms("course", "lesson", "course") + "}"));
        assertEquals("both answered", "course", PageWords.own(about, true, level, true).words().collection);
        assertEquals("both kept", "course", PageWords.own(about, false, level, false).words().collection);
        assertEquals("the about answered", "course", PageWords.own(about, true, level, false).words().collection);
        assertSame("the level answered, the about is from an earlier visit", level, PageWords.own(about, false, level, true));
        assertEquals("the level answered with no words", "course", PageWords.own(about, false, MediaFacts.NONE, true).words().collection);
        assertSame("an answered about with none", level, PageWords.own(new JSONObject().put("year", "1999"), true, level, false));
        assertSame(level, PageWords.own(null, false, level, false));
        assertSame(MediaFacts.NONE, PageWords.own(null, false, null, false));
    }

    private static JSONObject about(String collection, boolean unsure) throws Exception {
        JSONObject terms = new JSONObject().put("collection", collection).put("kind", collection);
        if (unsure) terms.put("unsure", true);
        return new JSONObject().put("year", unsure ? "2001" : "1999").put("media", new JSONObject().put("terms", terms));
    }

    private static MediaFacts block(String collection, boolean unsure) throws Exception { return MediaFacts.of(about(collection, unsure).getJSONObject("media")); }

    /** An answer home was not sure of loses to one it was, however old. */
    @Test public void sureWordsGoBeforeUnsureOnes() throws Exception {
        assertEquals("the saved level", "course", PageWords.own(about("season", true), true, block("course", false), false).words().collection);
        assertEquals("the cached about", "course", PageWords.own(about("course", false), false, block("season", true), true).words().collection);
        assertEquals("neither sure: as ever", "season", PageWords.own(about("season", true), true, block("x", true), true).words().collection);
        assertEquals("nothing else known", "season", PageWords.own(null, false, block("season", true), true).words().collection);
        MediaFacts lesson = HomeWords.COURSE;
        assertEquals("the armed item is sure of what it is in", "course", PageWords.of(block("season", true), true, lessonIn(), "plex:21", "plex:20").collection);
        assertEquals("not of another page", "season", PageWords.of(block("season", true), true, lessonIn(), "plex:21", "plex:2").collection);
        assertEquals("nor when the card is not armed", "season", PageWords.of(block("season", true), false, lessonIn(), "plex:21", "plex:20").collection);
        assertTrue(lesson.sure());
    }

    private static MediaFacts lessonIn() { return leaf("course", "lesson", "course", "season", "plex:20", "plex:2"); }

    /** An about keeps the words a sure one had, takes the rest of the new, and is never saved with unsure ones. */
    @Test public void anUnsureAboutKeepsTheSureWords() throws Exception {
        JSONObject had = about("course", false), got = about("season", true);
        JSONObject now = PageWords.aboutAfter(had, got);
        assertEquals("course", MediaFacts.of(now.getJSONObject("media")).words().collection);
        assertEquals("2001", now.getString("year"));
        assertEquals("the answer is not changed", "season", MediaFacts.of(got.getJSONObject("media")).words().collection);
        assertSame(got, PageWords.aboutAfter(null, got));
        assertSame(had, PageWords.aboutAfter(got, had));
        assertSame("nothing sure was known", got, PageWords.aboutAfter(about("x", true), got));
        assertFalse(PageWords.aboutToSave(got).has("media"));
        assertEquals("2001", PageWords.aboutToSave(got).getString("year"));
        assertTrue(got.has("media"));
        assertSame(had, PageWords.aboutToSave(had));
        String browse = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/BrowseActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(browse.contains("prefs().edit().putString(key, PageWords.aboutToSave(a).toString()).apply();"));
    }

    /** Words that come after the page was drawn (an upgrade, a page never opened) are said: header, count and rows. */
    @Test public void aLateAnswersWordsAreSaidAgain() throws Exception {
        String browse = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/BrowseActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(browse.contains("if (!(words.sameAs(pageWords()) && parentNoun.equals(parentNoun()))) sayWordsAgain();"));
        int search = browse.indexOf("home's fresh answer is what the level goes back to when it ends.");
        assertTrue("an answer that lands during a search is said too", browse.substring(search, browse.indexOf("return;", search)).contains("sayIfChanged(saidWords, saidParent);"));
        int at = browse.indexOf("private void sayWordsAgain()");
        String again = browse.substring(at, browse.indexOf("\n    }\n", at));
        assertTrue(again, again.contains("sayCountAgain();") && again.contains("fillHeader();") && again.contains("redrawRows();"));
        assertTrue("a row whose way up changed is drawn again", browse.contains("(detail() ? pageWords().unit + \"|\" + parentNoun() : \"\")"));
    }

    /** An item's page opens its season's: the season's words go with it, only when the item says it is directly in it. */
    @Test public void aContainersWordsFromTheItemInIt() {
        assertEquals("season", PageWords.container(EPISODE, "plex:20").words().collection);
        assertFalse("its show", PageWords.container(EPISODE, "plex:2").hasWords());
        assertFalse(PageWords.container(MediaFacts.NONE, "plex:20").hasWords());
        assertFalse(PageWords.container(null, "plex:20").hasWords());
    }

    /** An item in row form has no tree, and its words still say its course plays in order: no Shuffle on the course's page. */
    @Test public void aCourseFromARowIsNotShuffled() {
        for (MediaFacts lesson : new MediaFacts[] { HomeWords.COURSE, HomeWords.COURSES }) {
            MediaFacts page = PageWords.container(lesson, "plex:20");
            assertEquals("course", page.words().collection);
            assertFalse(ItemPage.seasonShuffles(page.words()));
        }
        assertTrue("a show's season", ItemPage.seasonShuffles(PageWords.container(HomeWords.SHOW, "plex:20").words()));
    }

    /** Every way to a season's page takes its words along where they are known. */
    @Test public void theRoutesToASeasonCarryItsWords() throws Exception {
        String dir = "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/";
        String browse = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(dir + "BrowseActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        String playing = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(dir + "NowPlayingActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue("a show's one season, from its row", browse.contains("insteadSeason(only.optString(\"id\"), only.optString(\"title\", \"\"), only.optString(\"artUrl\", \"\"), MediaFacts.of(only.optJSONObject(\"media\")), \"answer\")"));
        assertFalse("but never saved from it: the season's own answer may say another", browse.contains("LevelFacts.keep(prefs().edit(), only.optString(\"id\"), only)"));
        assertTrue("an episode's season line and See all", browse.contains("PageWords.container(pageFacts(), seasonId)"));
        assertTrue("an episode's swipe up", browse.contains("PageWords.container(pageFacts(), contentIdOf(up.id))"));
        assertTrue("Now playing's context line", playing.contains("PageWords.container(namesMedia, id)"));
    }
}
