package dev.daysidestation.dayside.cap.mediaservice.shell;

import org.junit.Test;
import static org.junit.Assert.*;

public class StartEvidenceTest {
    @Test public void restartDuringPlayback() throws Exception {
        StartEvidence tap = new StartEvidence(new String[]{"play", "plex:3", ""}, false, 0, "B");
        assertEquals(StartEvidence.Result.WAIT, tap.observe(null));
        assertTrue(tap.reconnecting);
        org.json.JSONObject status = new org.json.JSONObject().put("dispatchId", "B").put("phase", "delivered");
        assertEquals(StartEvidence.Result.WAIT, tap.observe(status.put("stale", true)));
        assertTrue(tap.reconnecting);
        assertEquals(StartEvidence.Result.WAIT, tap.observe(status.put("stale", false)));
        assertFalse(tap.reconnecting);
        assertEquals("B", tap.dispatch);
        assertEquals("Reconnecting…", NowPlayingActivity.SpeakerStatus.line("ERROR", ""));
        assertEquals("Reconnecting…", NowPlayingActivity.SpeakerStatus.line("UNREACHABLE", ""));
        assertEquals("Paused", NowPlayingActivity.SpeakerStatus.line("PLAYING_OR_PAUSED", "Paused"));
    }

    @Test public void stalePlayer() {
        assertFalse(StartEvidence.matches("B","A",true,true,false,true));
        assertFalse(StartEvidence.matches("", "", true, true, false, true));
        assertFalse(StartEvidence.matches("B", "B", true, false, false, true));
        assertFalse(StartEvidence.matches("B", "B", true, true, true, true));
        assertFalse(StartEvidence.matches("B", "B", true, true, false, false));
        assertFalse(StartEvidence.matches("B", "B", false, true, false, true));
        assertTrue(StartEvidence.matches("B", "B", true, true, false, true));
    }

    @Test public void onlyCurrentAttemptAndItemCanLand() throws Exception {
        StartEvidence start = new StartEvidence(new String[]{"queue", "plex:1", "plex:2"}, true, 500, "B");
        org.json.JSONObject status = new org.json.JSONObject().put("dispatchId", "A").put("phase", "failed");
        assertEquals(StartEvidence.Result.WAIT, start.observe(status));
        status.put("dispatchId", "B");
        assertEquals(StartEvidence.Result.FAILED, start.observe(status));
        status.put("phase", "delivered");
        assertEquals(StartEvidence.Result.WAIT, start.observe(status));
        status.put("phase", "started").put("stepStatus", "confirmed").put("contentId", "plex:2");
        assertEquals(StartEvidence.Result.WAIT, start.observe(status));
        status.put("speaker", new org.json.JSONObject().put("advancing", true).put("outputLive", true).put("paused", false));
        assertEquals(StartEvidence.Result.WAIT, start.observe(status.put("stale", true)));
        assertEquals(StartEvidence.Result.FAILED, start.observe(status.put("stale", false).put("contentId", "plex:3")));
        assertEquals(StartEvidence.Result.STARTED, start.observe(status.put("contentId", "plex:2")));
        assertEquals("plex:2", start.confirmedItem);
    }

    @Test public void supersededOrExpiredBeforeDispatch() {
        StartEvidence tap = new StartEvidence(new String[]{"play", "plex:3", ""}, false, 0);
        assertEquals(29000, tap.remaining(tap, 1000, 2000));
        assertEquals(25, tap.remaining(tap, 1000, 30975));
        assertEquals(0, tap.remaining(tap, 1000, 31000));
        assertEquals(0, tap.remaining(null, 1000, 1100));
        StartEvidence retry = new StartEvidence(tap.load, false, 0);
        assertNotEquals(tap.dispatch, retry.dispatch);
        assertEquals(0, tap.remaining(retry, 1000, 2000));
    }

    @Test public void rotationBeforeReplyAndSyntheticPolling() throws Exception {
        StartEvidence before = new StartEvidence(new String[]{"play", "plex:3", ""}, false, 0);
        assertFalse(before.dispatch.isEmpty());
        long[] delays = new long[20];
        for (int n = 0; n < delays.length; n++) {
            StartEvidence after = new StartEvidence(before.load, false, 0, before.dispatch);
            long firstProgress = 1 + n * 53L;
            long stationObserved = ((firstProgress + 499) / 500) * 500;
            long phoneConfirmed = 0;
            for (long poll = 0; poll < 3000; poll += StartEvidence.POLL_MS) {
                org.json.JSONObject report = new org.json.JSONObject().put("dispatchId", before.dispatch)
                        .put("phase", "delivered");
                if (poll >= stationObserved) report.put("phase", "started").put("stepStatus", "confirmed")
                        .put("contentId", "plex:3").put("speaker", new org.json.JSONObject()
                        .put("advancing", true).put("paused", false).put("outputLive", true));
                if (after.observe(report) == StartEvidence.Result.STARTED) { phoneConfirmed = poll; break; }
            }
            assertTrue(phoneConfirmed >= firstProgress);
            delays[n] = phoneConfirmed - firstProgress;
        }
        java.util.Arrays.sort(delays);
        assertTrue(delays[18] < 2000);
        System.out.println("Synthetic polling progress-to-phone p95 ms " + delays[18] + " max " + delays[19]);
    }
}
