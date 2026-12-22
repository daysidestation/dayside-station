package dev.daysidestation.dayside.cap.quickinput.shell;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.cap.quickinput.shell.CaptureScopeWait.Step;

import org.junit.Test;

public class CaptureScopeWaitTest {
    private static final String ME = "a".repeat(64), OTHER = "b".repeat(64);

    @Test public void theBoundAccountIsReady() {
        assertEquals(Step.READY, CaptureScopeWait.step(ME, ME, true, null, 0, 0, 0));
    }

    @Test public void anotherAccountIsUnavailableAtOnce() {
        assertEquals(Step.UNAVAILABLE, CaptureScopeWait.step(ME, OTHER, true, null, 0, 0, 0));
    }

    @Test public void aColdStartIsWaitedForPastTheOldFiveSeconds() {
        assertEquals("12 s into a cold start: still starting, not unavailable",
                Step.WAIT_STARTING, CaptureScopeWait.step(ME, null, false, null, 12_000, 0, 0));
        assertEquals(Step.UNAVAILABLE, CaptureScopeWait.step(ME, null, false, null, 26_000, 0, 0));
    }

    @Test public void theBindingGetsItsSecondsFromWhenThePayloadCameUp() {
        assertEquals(Step.WAIT_CHECKING, CaptureScopeWait.step(ME, null, true, null, 15_000, 0, 14_000));
        assertEquals(Step.UNAVAILABLE, CaptureScopeWait.step(ME, null, true, null, 19_500, 0, 14_000));
    }

    @Test public void aLoaderFailureSaysSo() {
        assertEquals(Step.FAILED, CaptureScopeWait.step(ME, null, false, "start() threw", 3_000, 0, 0));
    }

    @org.junit.Test public void aHeldDraftSaysItIsKeptAndWhy() {
        org.junit.Assert.assertEquals("Your text is saved on this phone. " + CaptureScopeWait.UNAVAILABLE,
                CaptureScopeWait.heldWords("Your text", ""));
        org.junit.Assert.assertEquals("Your photo is saved on this phone. Could not start.",
                CaptureScopeWait.heldWords("Your photo", "Could not start."));
    }

    @Test public void aColdStartedShortcutOpensTheCameraScreenToWait() {
        assertTrue("nothing bound yet: open and wait", CaptureScope.canOpenCameraSession(ME, null, false));
        assertTrue(CaptureScope.canOpenCameraSession(ME, ME, false));
        assertFalse("another account bound: refused at once", CaptureScope.canOpenCameraSession(ME, OTHER, false));
        assertTrue("a restored request stages its result for its own account",
                CaptureScope.canOpenCameraSession(ME, OTHER, true));
        assertFalse(CaptureScope.canOpenCameraSession("not-a-key", null, false));
        assertFalse(CaptureScope.canOpenCameraSession(null, null, true));
    }

    @Test public void theShutterKeepsAShotWhileThePayloadRestarts() {
        assertEquals(CaptureScopeWait.Shutter.TAKE, CaptureScopeWait.shutter(ME, ME));
        assertEquals("unbound for a moment: take it and wait",
                CaptureScopeWait.Shutter.TAKE_AND_WAIT, CaptureScopeWait.shutter(ME, null));
        assertEquals(CaptureScopeWait.Shutter.REFUSE, CaptureScopeWait.shutter(ME, OTHER));
        assertEquals(CaptureScopeWait.Shutter.REFUSE, CaptureScopeWait.shutter(null, null));
    }

    @Test public void aTakenShotWaitsAsLongAsAColdStartThenIsKept() {
        long window = dev.daysidestation.dayside.api.PayloadStart.WAIT_MS + CaptureScopeWait.BINDING_MS;
        assertTrue(CaptureScopeWait.keepWaiting(null, 1_000, 0));
        assertTrue(CaptureScopeWait.keepWaiting(null, window - 1, 0));
        assertFalse("past the window the shot stays a draft", CaptureScopeWait.keepWaiting(null, window, 0));
        assertFalse("bound again: stop waiting", CaptureScopeWait.keepWaiting(ME, 1_000, 0));
        assertFalse(CaptureScopeWait.keepWaiting(OTHER, 1_000, 0));
    }
}
