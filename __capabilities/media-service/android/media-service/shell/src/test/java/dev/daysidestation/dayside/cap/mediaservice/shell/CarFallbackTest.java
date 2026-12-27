package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.shellkit.FailureWords;
import dev.daysidestation.dayside.shellkit.FailureWords.Cause;

import org.junit.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/** What a car's list shows when home did not answer it: never an empty list, never a hang. */
public class CarFallbackTest {
    private static final List<BrowseAnswer.Entry> SAVED = Collections.singletonList(
            new BrowseAnswer.Entry("c:plex:1", "Album", "Artist", "https://home.example/a.jpg", true, true));

    @Test public void theLastPageThisProcessShowedComesFirst() {
        assertEquals(CarFallback.Source.MEMORY, CarFallback.choose("unreachable", Cause.HOME_SLOW, 0, true, true));
        assertEquals("a later page too", CarFallback.Source.MEMORY, CarFallback.choose("unreachable", Cause.HOME_SLOW, 2, true, false));
    }

    @Test public void thenTheSavedFirstPageThenTheNotice() {
        assertEquals(CarFallback.Source.DISK, CarFallback.choose("unreachable", Cause.OFFLINE, 0, false, true));
        assertEquals(CarFallback.Source.NOTICE, CarFallback.choose("unreachable", Cause.OFFLINE, 0, false, false));
        assertEquals("a deadline with nothing saved", CarFallback.Source.NOTICE, CarFallback.choose("", Cause.HOME_SLOW, 0, false, false));
    }

    @Test public void aLaterPageWithNothingKnownIsAnError() {
        assertEquals(CarFallback.Source.ERROR, CarFallback.choose("unreachable", Cause.HOME_SLOW, 1, false, true));
    }

    @Test public void failuresHomesAbsenceDoesNotExplainAreErrors() {
        for (String code : Arrays.asList("bad_request", "not_configured", "not an answer", "not_found")) {
            assertEquals(code, CarFallback.Source.ERROR, CarFallback.choose(code, CarFallback.cause(code, "", true), 0, false, true));
        }
    }

    @Test public void aRefusedPhoneIsTold() {
        Cause refused = CarFallback.cause("backend_refused", "refused", true);
        assertEquals(Cause.REFUSED, refused);
        assertEquals("Access denied", CarFallback.TITLE_REFUSED);
        assertEquals("not an old list", CarFallback.Source.NOTICE, CarFallback.choose("backend_refused", refused, 0, false, true));
        assertEquals(CarFallback.TITLE_REFUSED, CarFallback.notice("recent", refused, false).title);
    }

    @Test public void theCauseIsTheReasonElseTheCodeAndTheNetwork() {
        assertEquals(Cause.OFFLINE, CarFallback.cause("unreachable", "unreachable", false));
        assertEquals(Cause.HOME_SLOW, CarFallback.cause("unreachable", "timeout", true));
        assertEquals(Cause.HOME_SLOW, CarFallback.cause("backend_refused", "", true));
        assertEquals("a call that ran out of time", Cause.HOME_SLOW, CarFallback.cause("", "", true));
        assertEquals("home was asked, so never starting", Cause.HOME_SLOW, CarFallback.cause("starting", "", true));
    }

    @Test public void theNoticeIsABrowsableRetryOfItsLevel() {
        BrowseAnswer.Entry n = CarFallback.notice("recent", Cause.OFFLINE, false);
        assertEquals(CarFallback.TITLE_UNREACHABLE, n.title);
        assertEquals("Offline · tap to try again", n.subtitle);
        assertTrue(n.browsable);
        assertFalse(n.playable);
        assertEquals("recent", CarFallback.target(n.id));
        assertEquals("Home isn't answering · tap to try again", CarFallback.notice("recent", Cause.HOME_SLOW, false).subtitle);
    }

    @Test public void aRetryOfARetryAsksTheSameLevel() {
        String twice = CarFallback.retryId(CarFallback.retryId("c:plex:5"));
        assertEquals("retry:c:plex:5", twice);
        assertEquals("c:plex:5", CarFallback.target(twice));
        assertEquals("an id that is no retry", "recent", CarFallback.target("recent"));
        assertEquals(NodeItems.ROOT, CarFallback.target("retry:"));
    }

    @Test public void aSavedTabLeadsWithTheNotice() {
        List<BrowseAnswer.Entry> shown = CarFallback.entries(CarFallback.Source.DISK, "recent", 0, Cause.OFFLINE, null, SAVED);
        assertEquals(2, shown.size());
        assertEquals("Offline · showing the last saved list", shown.get(0).subtitle);
        assertTrue(CarFallback.isRetry(shown.get(0).id));
        assertEquals("c:plex:1", shown.get(1).id);
        assertEquals("the artwork address is served", "https://home.example/a.jpg", shown.get(1).artUrl);
    }

    @Test public void theRootsTabsAreServedBare() {
        List<BrowseAnswer.Entry> shown = CarFallback.entries(CarFallback.Source.DISK, NodeItems.ROOT, 0, Cause.OFFLINE, null, SAVED);
        assertEquals("a notice would take a tab", SAVED, shown);
    }

    @Test public void aLaterPageFromMemoryHasNoNotice() {
        assertEquals(SAVED, CarFallback.entries(CarFallback.Source.MEMORY, "recent", 1, Cause.HOME_SLOW, SAVED, null));
        assertEquals(2, CarFallback.entries(CarFallback.Source.MEMORY, "recent", 0, Cause.HOME_SLOW, SAVED, null).size());
    }

    @Test public void theNoticeAloneWhenNothingIsSavedAndNothingForAnError() {
        List<BrowseAnswer.Entry> shown = CarFallback.entries(CarFallback.Source.NOTICE, "recent", 0, Cause.HOME_SLOW, null, null);
        assertEquals(1, shown.size());
        assertEquals(CarFallback.TITLE_UNREACHABLE, shown.get(0).title);
        assertNull(CarFallback.entries(CarFallback.Source.ERROR, "recent", 0, Cause.HOME_SLOW, null, null));
    }

    @Test public void aFailedAnswerCarriesThePayloadsReason() {
        try {
            BrowseAnswer.parse("{\"ok\":false,\"error\":\"unreachable\",\"reason\":\"timeout\"}");
            fail();
        } catch (BrowseAnswer.Failed failed) {
            assertEquals("unreachable", failed.getMessage());
            assertEquals("timeout", failed.reason);
            assertEquals(Cause.HOME_SLOW, CarFallback.cause(failed.getMessage(), failed.reason, true));
        }
        try {
            BrowseAnswer.parse("{\"ok\":false}");
            fail();
        } catch (BrowseAnswer.Failed failed) {
            assertEquals("", failed.reason);
        }
    }

    @Test public void theWordsAgreeWithThePhones() {
        // The car's "Home isn't answering" is the phone's (FailureWords), not a second wording.
        assertTrue(CarFallback.notice("recent", Cause.HOME_SLOW, true).subtitle.startsWith(FailureWords.HOME_SLOW));
    }
}
