package dev.daysidestation.dayside.cap.webviewhost;

import org.junit.Test;
import static org.junit.Assert.*;

public class CallCapturePolicyTest {
    @Test public void onlyOriginalPhoneBarcodeLaunchMayFinishAtHome() {
        String home = "https://home.test";
        String scan = home + "/health?capture=barcode";
        assertTrue(CallCapturePolicy.finishesBarcode("phone", home, scan, home + "/health", home, true, false));
        assertFalse(CallCapturePolicy.finishesBarcode("phone", home, home + "/health", scan, home, true, false));
        assertFalse(CallCapturePolicy.finishesBarcode("phone", home, scan, home + "/media", home, true, false));
        assertFalse(CallCapturePolicy.finishesBarcode("phone", home, scan, scan, home, false, false));
        assertFalse(CallCapturePolicy.finishesBarcode("phone", home, scan, scan, home, true, true));
        assertFalse(CallCapturePolicy.finishesBarcode("phone", home, scan, scan, "https://other.test", true, false));
        assertFalse(CallCapturePolicy.finishesBarcode("tablet", home, scan, scan, home, true, false));
    }

    @Test public void theLibraryIsAFirstPageHoweverItWasOpened() {
        String home = "https://home.test";
        assertTrue(CallCapturePolicy.serviceRoot(home + "/library", home + "/library"));
        assertTrue(CallCapturePolicy.serviceRoot(home + "/media", home + "/library"));
        assertFalse(CallCapturePolicy.serviceRoot(home + "/library", home + "/library/history"));
        assertFalse(CallCapturePolicy.serviceRoot(home + "/media", "https://other.test/library"));
    }

    @Test public void backClosesTheLibraryOnlyWhenNothingOnItsPageIsLeftToClose() {
        String home = "https://home.test";
        // Search on Today has an entry of its own at the same address.
        assertFalse(CallCapturePolicy.backCloses(home + "/library", home + "/library", true));
        assertFalse(CallCapturePolicy.backCloses(home + "/media", home + "/library", true));
        assertTrue(CallCapturePolicy.backCloses(home + "/library", home + "/library", false));
        assertFalse(CallCapturePolicy.backCloses(home + "/library", home + "/library/history", false));
        // The other services stand at their first page, whatever was opened before it.
        assertTrue(CallCapturePolicy.backCloses(home + "/health", home + "/health", true));
        assertFalse(CallCapturePolicy.backCloses(null, home + "/library", false));
    }

    @Test public void onlyInternalHttpsCallPageAndMatchingRequesterMayAsk() {
        String home = "https://home.test";
        assertTrue(CallCapturePolicy.allows(home, home + "/call?room=1", home, false));
        assertFalse(CallCapturePolicy.allows(home, home + "/call", home, true));
        assertFalse(CallCapturePolicy.allows(home, home + "/media", home, false));
        assertFalse(CallCapturePolicy.allows(home, home + "/call", "https://elsewhere.test", false));
        assertFalse(CallCapturePolicy.allows(home, "https://elsewhere.test/call", home, false));
        assertFalse(CallCapturePolicy.allows("http://home.test", "http://home.test/call", "http://home.test", false));
    }

    @Test public void theBarcodePageMayAskForTheCameraAndNothingElse() {
        String home = "https://home.test", scan = home + "/health?capture=barcode";
        String audio = android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE, video = android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE;
        assertTrue(CallCapturePolicy.mayAsk(home, scan, home, false, new String[] { video }));
        assertFalse(CallCapturePolicy.mayAsk(home, scan, home, false, new String[] { audio }));
        assertFalse(CallCapturePolicy.mayAsk(home, scan, home, false, new String[] { audio, video }));
        assertTrue(CallCapturePolicy.mayAsk(home, home + "/call", home, false, new String[] { audio, video }));
        assertFalse(CallCapturePolicy.mayAsk(home, home + "/library", home, false, new String[] { audio }));
    }
}
