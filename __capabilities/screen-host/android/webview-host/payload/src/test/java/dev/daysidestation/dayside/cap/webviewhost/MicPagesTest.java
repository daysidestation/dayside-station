package dev.daysidestation.dayside.cap.webviewhost;

import org.junit.Test;
import static org.junit.Assert.*;

public class MicPagesTest {
    private static final String HOME = "https://home.test";
    private static final String PAGES = "/screen/den?open=visit/, /kid/";

    private static boolean allows(String loaded, String page) {
        return MicPages.allows(PAGES, HOME + "/screen/den", HOME + loaded, HOME + page, HOME, false);
    }

    @Test public void thePageACallOpenedMayListenAfterItCleansItsAddress() {
        assertTrue(allows("/screen/den?open=visit/den", "/screen/den"));
        // As the station writes it.
        assertTrue(allows("/screen/den?open=visit%2Fden", "/screen/den"));
    }

    @Test public void theSamePageOpenedForAnythingElseMayNot() {
        assertFalse(allows("/screen/den", "/screen/den"));
        assertFalse(allows("/screen/den?open=app", "/screen/den"));
        assertFalse(allows("/screen/den?play=x&open=visit/den", "/screen/den"));
        // The page cannot give itself the right by changing its own address.
        assertFalse(allows("/screen/den", "/screen/den?open=visit/den"));
    }

    @Test public void aListedPageMayAndAnotherPageItWentToMayNot() {
        assertTrue(allows("/kid/robin", "/kid/robin"));
        assertFalse(allows("/kid/robin", "/kid/sam"));
        assertFalse(allows("/kid/robin", "/library"));
        assertFalse(allows("/kids", "/kids"));
        assertFalse(allows("/kid/../library", "/kid/../library"));
    }

    @Test public void onlyTheStationsOwnHttpsPagesMayAndNothingWithoutAList() {
        String call = HOME + "/kid/robin";
        assertTrue(MicPages.allows(PAGES, HOME, call, call, HOME, false));
        assertFalse(MicPages.allows(PAGES, HOME, call, call, HOME, true));
        assertFalse(MicPages.allows(PAGES, HOME, call, call, "https://other.test", false));
        assertFalse(MicPages.allows(PAGES, HOME, "https://other.test/kid/robin", "https://other.test/kid/robin", HOME, false));
        assertFalse(MicPages.allows(PAGES, "http://home.test", "http://home.test/kid/a", "http://home.test/kid/a", "http://home.test", false));
        for (String none : new String[] { "", " , ", null }) assertFalse(MicPages.allows(none, HOME, call, call, HOME, false));
        assertFalse(MicPages.allows(PAGES, HOME, null, call, HOME, false));
        assertFalse(MicPages.allows(PAGES, HOME, call, null, HOME, false));
    }

    @Test public void anEntryIsAPathOnTheStationAndNotTheWholeSite() {
        assertNull(MicPages.problem(""));
        assertNull(MicPages.problem(PAGES));
        for (String bad : new String[] { "/", "kid/", "https://home.test/kid/", "//other.test/", "/kid/,/" })
            assertNotNull(bad, MicPages.problem(bad));
    }

    @Test public void aRequestThatAlsoWantsTheCameraIsNotOneForTheMicrophone() {
        String audio = android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE, video = android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE;
        assertTrue(CallCapturePolicy.microphoneOnly(new String[] { audio }));
        for (String[] other : new String[][] { {}, { video }, { audio, video } }) assertFalse(CallCapturePolicy.microphoneOnly(other));
    }
}
