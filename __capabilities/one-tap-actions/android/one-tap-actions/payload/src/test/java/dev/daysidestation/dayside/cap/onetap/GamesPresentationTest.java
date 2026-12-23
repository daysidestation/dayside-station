package dev.daysidestation.dayside.cap.onetap;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class GamesPresentationTest {
    @Test public void placementIsTabLibraryOrBoth() {
        assertNull(GamesPresentation.placementProblem("tab"));
        assertNull(GamesPresentation.placementProblem("library"));
        assertNull(GamesPresentation.placementProblem("both"));
        assertEquals("must be tab, library or both", GamesPresentation.placementProblem("shelf"));
    }

    @Test public void groupsAreNamedListsOfSystems() {
        assertNull(GamesPresentation.groupsProblem(""));
        assertNull(GamesPresentation.groupsProblem("Handheld=gb,gbc,gba; Console=nes,snes,genesis"));
        assertNotNull(GamesPresentation.groupsProblem("gb,gbc"));
        assertNotNull(GamesPresentation.groupsProblem("Handheld="));
        assertEquals("system gb is in two groups", GamesPresentation.groupsProblem("A=gb; B=gb,nes"));
    }
}
