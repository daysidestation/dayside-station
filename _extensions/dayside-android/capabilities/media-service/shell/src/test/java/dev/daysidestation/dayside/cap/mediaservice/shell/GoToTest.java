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

    private static String source(String file) throws Exception {
        return new String(Files.readAllBytes(Paths.get("src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/" + file)), StandardCharsets.UTF_8);
    }

    /** The sheets draw the same rows, and what they open keeps the screen being controlled. */
    @Test public void bothSheetsUseTheOneList() throws Exception {
        String np = source("NowPlayingActivity.java"), queue = source("QueueStage.java"), goTo = source("GoTo.java");
        assertTrue(np.contains("GoTo.rows(sheet, ") && queue.contains("GoTo.rows(sheet, "));
        assertTrue(np.contains("GoTo.open(this, to, media, onlySeason, remote() ? target : \"\", remote() ? targetName : \"\")"));
        assertFalse("an item that plays is never armed: the armed button would start it again from home's older place", goTo.contains("EXTRA_ARM"));
        assertFalse("Back returns to Now playing", goTo.contains("FLAG_ACTIVITY"));
    }

    /** An item home sent no relations for keeps the rows and the lookups it had. */
    @Test public void withNoRelationsTheOldRowsStay() throws Exception {
        String queue = source("QueueStage.java");
        assertTrue(queue.contains("\"Go to album\", () -> goTo(item, \"albums\")") && queue.contains("\"Go to artist\", () -> goTo(item, \"artists\")"));
        assertTrue(source("NowPlayingActivity.java").contains("else lookupLine(view, lookupKind);"));
    }
}
