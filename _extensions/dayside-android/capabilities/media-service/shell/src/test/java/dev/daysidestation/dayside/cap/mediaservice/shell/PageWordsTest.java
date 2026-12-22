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
        Lexicon.Words w = PageWords.of(null, MediaFacts.NONE, true, item, content, page);
        return w == Lexicon.DEFAULT ? "default" : w.collection + "/" + w.unit;
    }

    @Test public void thePagesOwnBlockThenTheLevelsThenTheArmedItemsParentThenTheDefault() throws Exception {
        JSONObject about = new JSONObject().put("media", new JSONObject("{" + terms("course", "lesson", "course") + "}"));
        MediaFacts level = facts("season", "episode");
        assertEquals("course", PageWords.of(about, level, true, EPISODE, "plex:21", "plex:20").collection);
        assertEquals("season", PageWords.of(new JSONObject().put("year", "1999"), level, true, TRACK, "plex:31", "plex:30").collection);
        assertEquals("album", PageWords.of(null, MediaFacts.NONE, true, TRACK, "plex:31", "plex:30").collection);
        assertSame(Lexicon.DEFAULT, PageWords.of(null, MediaFacts.NONE, false, TRACK, "plex:31", "plex:30"));
        assertSame(Lexicon.DEFAULT, PageWords.of(null, null, true, null, null, null));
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

    /** The page's own facts: its about before its level, and a level's words while the about has none. */
    @Test public void thePagesOwnFacts() throws Exception {
        MediaFacts level = facts("season", "episode");
        assertSame(level, PageWords.own(null, level));
        assertSame(level, PageWords.own(new JSONObject().put("year", "1999"), level));
        assertEquals("course", PageWords.own(new JSONObject().put("media", new JSONObject("{" + terms("course", "lesson", "course") + "}")), level).words().collection);
        assertSame(MediaFacts.NONE, PageWords.own(null, null));
    }

    /** Words that come after the page was drawn (an upgrade, a page never opened) are said: header, count and rows. */
    @Test public void aLateAnswersWordsAreSaidAgain() throws Exception {
        String browse = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/BrowseActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(browse.contains("!(saidWords.sameAs(pageWords()) && saidParent.equals(parentNoun()))) sayWordsAgain();"));
        int at = browse.indexOf("private void sayWordsAgain()");
        String again = browse.substring(at, browse.indexOf("\n    }\n", at));
        assertTrue(again, again.contains("sayCountAgain();") && again.contains("fillHeader();") && again.contains("redrawRows();"));
        assertTrue("a row whose way up changed is drawn again", browse.contains("(video() && detail() ? parentNoun() : \"\")"));
    }

    /** An item's page opens its season's: the season's words go with it, only when the item says it is directly in it. */
    @Test public void aContainersWordsFromTheItemInIt() {
        assertEquals("season", PageWords.container(EPISODE, "plex:20").words().collection);
        assertFalse("its show", PageWords.container(EPISODE, "plex:2").hasWords());
        assertFalse(PageWords.container(MediaFacts.NONE, "plex:20").hasWords());
        assertFalse(PageWords.container(null, "plex:20").hasWords());
    }

    /** Every way to a season's page takes its words along where they are known. */
    @Test public void theRoutesToASeasonCarryItsWords() throws Exception {
        String dir = "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/";
        String browse = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(dir + "BrowseActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        String playing = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(dir + "NowPlayingActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue("a show's one season, from its row", browse.contains("insteadSeason(only.optString(\"id\"), only.optString(\"title\", \"\"), only.optString(\"artUrl\", \"\"), MediaFacts.of(only.optJSONObject(\"media\")), \"answer\")"));
        assertTrue("and kept with the pair, for the next open", browse.contains("LevelFacts.keep(prefs().edit(), only.optString(\"id\"), only).putString(OneSeason.KEY + parent,"));
        assertTrue("an episode's season line and See all", browse.contains("PageWords.container(pageFacts(), seasonId)"));
        assertTrue("an episode's swipe up", browse.contains("PageWords.container(pageFacts(), contentIdOf(up.id))"));
        assertTrue("Now playing's context line", playing.contains("PageWords.container(namesMedia, id)"));
    }
}
