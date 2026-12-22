package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.shellkit.MediaFacts;
import dev.daysidestation.dayside.shellkit.Relations;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.List;

import org.junit.Test;

/** Go to, the person line and the source line: one list (Relations), one way to open it (GoTo), on this phone and on a screen. */
public class GoToTest {
    private static MediaFacts facts(String terms, String tree) {
        return MediaFacts.decode("{\"terms\":{" + terms + "},\"relations\":{\"tree\":[" + tree + "],"
                + "\"credits\":[{\"role\":\"composer\",\"label\":\"Composer\",\"name\":\"Orin Vale\"}]}}");
    }

    private static final MediaFacts LESSON = facts("\"kind\":\"course\",\"collection\":\"course\",\"collections\":\"courses\",\"unit\":\"lesson\",\"units\":\"lessons\",\"parent\":\"course\"",
            "{\"role\":\"parent\",\"kind\":\"season\",\"id\":\"plex:20\",\"title\":\"One\"},{\"role\":\"grandparent\",\"kind\":\"show\",\"id\":\"plex:2\",\"title\":\"A Show\"}");

    /** The page of what the item is directly in opens with its words; the item's words name nothing further away. */
    @Test public void onlyTheParentsPageIsToldItsWords() {
        List<Relations.Target> to = LESSON.relations().goTo();
        assertEquals("course", GoTo.words(to.get(0), LESSON).words().collection);
        assertFalse("a show", GoTo.words(to.get(1), LESSON).hasWords());
        assertFalse("a person", GoTo.words(to.get(2), LESSON).hasWords());
    }

    @Test public void aNameIsSearchedWithItsKindsGroupFirst() {
        assertEquals("artists", GoTo.searchGroup("music"));
        assertEquals("books", GoTo.searchGroup("book"));
        assertEquals("", GoTo.searchGroup("hymns"));
    }

    /** ⋮'s Go to is part of what plays: on this phone and on a screen, and only when the item leads somewhere. */
    @Test public void moreHasGoToOnBoth() {
        for (boolean screen : new boolean[] { false, true }) {
            NowPlayingFrame.More m = new NowPlayingFrame.More();
            m.screen = screen;
            m.session = true;
            assertFalse(NowPlayingFrame.moreRows(m).contains("go-to"));
            m.goTo = true;
            List<String> rows = NowPlayingFrame.moreRows(m);
            assertTrue(rows.indexOf("go-to") > rows.indexOf("search"));
            m.session = false;
            assertFalse("nothing loaded", NowPlayingFrame.moreRows(m).contains("go-to"));
        }
    }

    private static MediaFacts track(String tree, String credits) {
        return MediaFacts.decode("{\"terms\":{\"kind\":\"music\",\"collection\":\"album\",\"parent\":\"album\"},\"relations\":{\"tree\":[" + tree + "],\"credits\":[" + credits + "]}}");
    }

    private static String labels(List<Relations.Target> list) {
        StringBuilder b = new StringBuilder();
        for (Relations.Target t : list) b.append(b.length() == 0 ? "" : ", ").append(t.label);
        return b.toString();
    }

    private static final String ALBUM = "{\"role\":\"parent\",\"kind\":\"album\",\"id\":\"plex:100\",\"title\":\"An Album\"}",
            ARTIST = "{\"role\":\"grandparent\",\"kind\":\"artist\",\"id\":\"plex:99\",\"title\":\"Ada Quill\"}",
            ADA = "{\"role\":\"maker\",\"label\":\"Artist\",\"name\":\"Ada Quill\",\"id\":\"plex:99\"}",
            MARA = "{\"role\":\"maker\",\"label\":\"Artist\",\"name\":\"Mara Fenwick\"}";

    /** A queue row has no person line, so its sheet offers the makers; one whose page is there already is not offered again. */
    @Test public void aQueueRowsSheetOffersTheMakersToo() {
        Relations r = track(ALBUM + "," + ARTIST, ADA + "," + MARA).relations();
        assertEquals("View album, View artist", labels(GoTo.list(r, false)));
        assertEquals("View album, View artist, Artist: Mara Fenwick", labels(GoTo.queueList(r, false)));
        assertEquals("Artist: Mara Fenwick", labels(GoTo.queueList(track("", MARA).relations(), false)));
    }

    /** With nothing to offer, the sheet has the rows it had: an item home sent no relations for, or none that lead anywhere. */
    @Test public void withNothingToOfferTheListIsEmpty() {
        assertTrue(GoTo.queueList(Relations.NONE, false).isEmpty());
        assertTrue(GoTo.queueList(track("{\"role\":\"parent\",\"kind\":\"album\",\"title\":\"An Album\"}", "").relations(), false).isEmpty());
    }

    /** A show's only season stands for the show: both rows would open the one page. */
    @Test public void aShowWithOneSeasonIsOfferedOnce() {
        assertEquals("View course, View show, Composer: Orin Vale", labels(GoTo.list(LESSON.relations(), false)));
        assertEquals("View course, Composer: Orin Vale", labels(GoTo.list(LESSON.relations(), true)));
        Relations noSeason = track("{\"role\":\"grandparent\",\"kind\":\"show\",\"id\":\"plex:2\",\"title\":\"A Show\"}", "").relations();
        assertEquals("the show is the only way there", "View show", labels(GoTo.list(noSeason, true)));
    }

    private static String page(String parentId, String contentId) {
        MediaFacts f = facts("\"kind\":\"poems\",\"collection\":\"poem collection\"", "{\"role\":\"parent\",\"kind\":\"collection\",\"id\":\"" + parentId + "\",\"title\":\"Lamps\"}");
        return GoTo.page(f.relations().goTo().get(0), contentId);
    }

    /** A poem collection and a conference open as the Library opens them; anything else by home's own id. */
    @Test public void aTextCollectionOpensItsLibraryPage() {
        assertEquals("c:text:poem/lamps", page("readalong:poetry/lamps", "readalong:poetry/lamps/04"));
        assertEquals("c:text:talk/ser/ser202510", page("readalong:talks/ser/ser202510", "talk:ser/ser202510/13"));
        assertEquals("c:singalong:old", page("singalong:old", "singalong:old/12"));
        assertEquals("c:plex:20", GoTo.page(LESSON.relations().goTo().get(0), "plex:21"));
        MediaFacts poem = facts("\"kind\":\"poems\",\"collection\":\"poem collection\"", "{\"role\":\"parent\",\"kind\":\"collection\",\"id\":\"readalong:poetry/lamps\",\"title\":\"Lamps\"}");
        assertEquals("the page is still told its words", "poem collection", GoTo.words(poem.relations().goTo().get(0), poem).words().collection);
    }

    @Test public void talkBackSaysWhatATapDoes() {
        assertEquals("Ada Quill & Mara Fenwick. Opens a choice of names", GoTo.sayPeople("Ada Quill & Mara Fenwick", 2));
        assertNull("one name is read as it is", GoTo.sayPeople("Ada Quill", 1));
        Relations.Target source = MediaFacts.decode("{\"relations\":{\"source\":{\"kind\":\"playlist\",\"id\":\"plex:9\",\"title\":\"Sunday\",\"ordinal\":3,\"count\":40}}}").relations().source();
        assertEquals("From Sunday \u00B7 3 of 40. Open Sunday", GoTo.saySource(source));
        assertNull(GoTo.saySource(null));
    }

    private static String source(String file) throws Exception {
        return new String(Files.readAllBytes(Paths.get("src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/" + file)), StandardCharsets.UTF_8);
    }

    /** What the sheets open keeps the screen being controlled, is never armed, and leaves Now playing under it. */
    @Test public void openingKeepsTheScreenAndArmsNothing() throws Exception {
        String goTo = source("GoTo.java");
        assertTrue(source("NowPlayingActivity.java").contains("onlySeason, remote() ? target : \"\", remote() ? targetName : \"\")"));
        assertFalse("the armed button would start a playing item again from home's older place", goTo.contains("EXTRA_ARM"));
        assertFalse("Back returns to Now playing", goTo.contains("FLAG_ACTIVITY"));
    }
}
