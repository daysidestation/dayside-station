package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

/** A canon text's edition rides on its level's id, kept per volume (spec 2026-12-15). */
public class TextEditionTest {
    @Test public void theEditionRidesOnTheLastSegment() {
        assertEquals("esv", TextEdition.of("text:scripture/ot/genesis@esv"));
        assertNull(TextEdition.of("text:scripture/ot/genesis"));
        assertNull(TextEdition.of("text:scripture@x/ot"));
        assertEquals("text:scripture/ot/genesis", TextEdition.strip("text:scripture/ot/genesis@esv"));
        assertEquals("text:scripture/ot/genesis@kjv", TextEdition.with("text:scripture/ot/genesis@esv", "kjv"));
        assertEquals("text:scripture/ot", TextEdition.with("text:scripture/ot", "Bad Id"));
    }

    @Test public void aChoiceCoversTheVolumeAndEveryBookInIt() {
        assertEquals("text:scripture/bom", TextEdition.scopeOf("text:scripture/bom"));
        assertEquals("text:scripture/bom", TextEdition.scopeOf("text:scripture/bom/alma@readers"));
        assertEquals("text:plays/tragedies", TextEdition.scopeOf("text:plays/tragedies/macbeth"));
        assertNull(TextEdition.scopeOf("text:scripture"));
        assertNull(TextEdition.scopeOf("plex:12"));
    }

    @Test public void onlyATextLibraryPageTakesAnEdition() {
        assertTrue(TextEdition.isText("c:text:scripture/bom"));
        assertFalse(TextEdition.isText("c:readalong:scripture/bom"));
        assertEquals("c:plex:12", TextEdition.opening(null, "c:plex:12"));
        assertEquals("c:text:scripture/bom@esv", TextEdition.opening(null, "c:text:scripture/bom@esv"));
    }
}
