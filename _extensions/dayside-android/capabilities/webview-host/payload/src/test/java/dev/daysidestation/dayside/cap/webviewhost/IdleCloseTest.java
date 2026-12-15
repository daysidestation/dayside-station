package dev.daysidestation.dayside.cap.webviewhost;

import static org.junit.Assert.*;

import org.junit.Test;

public class IdleCloseTest {
    @Test public void closesOnlyAfterTheQuietTimeWithNoSound() {
        assertFalse("0 never closes: every kiosk's default", IdleClose.due(1_000_000, 0, 0, false));
        assertFalse(IdleClose.due(100_000, 41_000, 60, false));
        assertTrue(IdleClose.due(101_000, 41_000, 60, false));
        assertFalse("a cast still playing keeps the window", IdleClose.due(1_000_000, 0, 60, true));
    }

    /** 2026-12-11: a move silenced the tablet while its new video loaded; the window closed mid-move. */
    @Test public void mediaPlayingOrStartingNeverCloses() {
        assertFalse(IdleClose.due(1_000_000, 0, 60, false, IdleClose.Media.STARTING, -1));
        assertFalse(IdleClose.due(1_000_000, 0, 60, false, IdleClose.Media.PLAYING, -1));
        assertTrue(IdleClose.due(1_000_000, 0, 60, false, IdleClose.Media.NONE, -1));
    }

    @Test public void aMoveInProgressHoldsTheWindowForAWhile() {
        long now = 1_000_000;
        assertFalse(IdleClose.due(now, 0, 60, false, IdleClose.Media.NONE, now - 30_000));
        assertFalse(IdleClose.due(now, 0, 60, false, IdleClose.Media.NONE, now - IdleClose.MOVE_HOLD_MAX_MS + 1));
        assertTrue("a move never said ended holds no longer than its cap",
                IdleClose.due(now, 0, 60, false, IdleClose.Media.NONE, now - IdleClose.MOVE_HOLD_MAX_MS));
        assertTrue("ended", IdleClose.due(now, 0, 60, false, IdleClose.Media.NONE, -1));
    }

    @Test public void theProbesAnswer() {
        assertEquals(IdleClose.Media.STARTING, IdleClose.media("{\"playing\":0,\"starting\":1}"));
        assertEquals("starting wins over playing", IdleClose.Media.STARTING, IdleClose.media("{\"playing\":1,\"starting\":1}"));
        assertEquals(IdleClose.Media.PLAYING, IdleClose.media("{\"playing\":2,\"starting\":0}"));
        assertEquals(IdleClose.Media.NONE, IdleClose.media("{\"playing\":0,\"starting\":0}"));
        assertEquals("a page with no answer", IdleClose.Media.NONE, IdleClose.media("null"));
        assertEquals(IdleClose.Media.NONE, IdleClose.media(null));
        // The probe counts loading and seeking as starting, and looks into same-origin frames.
        assertTrue(IdleClose.PROBE.contains("e.seeking"));
        assertTrue(IdleClose.PROBE.contains("e.readyState>=3"));
        assertTrue(IdleClose.PROBE.contains("e.networkState===2"));
        assertTrue(IdleClose.PROBE.contains("contentDocument"));
    }

    @Test public void thePagesKinds() {
        assertEquals(IdleClose.Page.COMMAND, IdleClose.page("command"));
        assertEquals(IdleClose.Page.MOVE, IdleClose.page("move"));
        assertEquals(IdleClose.Page.MEDIA, IdleClose.page("media"));
        assertNull(IdleClose.page("close"));
        assertNull(IdleClose.page(null));
    }

    /** The window asks the page before it closes, and a page's activity resets its clock. */
    @Test public void theSessionAsksThePageBeforeClosing() throws Exception {
        String src = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/webviewhost/KioskSession.java")), java.nio.charset.StandardCharsets.UTF_8);
        int probe = src.indexOf("web.evaluateJavascript(IdleClose.PROBE");
        int close = src.indexOf("closeWindow(\"idle \" + quietSec");
        assertTrue(probe > 0 && close > probe);
        assertTrue(src.contains("@Override public void activity(IdleClose.Page kind, boolean on) { pageActivity(kind, on); }"));
        String shim = BridgeScript.shim("k", "1", "tablet");
        assertTrue(shim.contains("activity:function(k,on)"));
    }
}
