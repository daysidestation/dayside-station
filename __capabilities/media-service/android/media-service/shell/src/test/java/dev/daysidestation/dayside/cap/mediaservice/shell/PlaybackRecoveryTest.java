package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;

import org.junit.After;
import org.junit.Test;

public class PlaybackRecoveryTest {
    private final PlaybackRecovery r = new PlaybackRecovery();

    @After public void clear() { r.release(); }

    @Test public void lostConnectionHoldsTheItemAndSaysSo() {
        assertEquals(PlaybackRecovery.Action.HOLD,
                r.onError(PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED, -1, false, true, true));
        assertEquals("Lost connection to home · will resume", PlaybackRecovery.statusNow());
        assertEquals(PlaybackRecovery.Action.HOLD,
                r.onError(PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT, -1, false, true, true));
        assertEquals(0, r.skips());
    }

    @Test public void aHomeThatAnswers5xxIsHeldNotSkipped() {
        assertEquals(PlaybackRecovery.Action.HOLD,
                r.onError(PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS, 502, false, true, true));
        assertEquals(PlaybackRecovery.Action.HOLD,
                r.onError(PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS, 503, false, true, true));
        assertTrue(PlaybackRecovery.isNetwork(PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS, 401));
    }

    /** Spec S4: a 410 for a released stream session is a fresh stream, never a skip. */
    @Test public void aReleasedStreamSessionIsMintedAgain() {
        assertEquals(PlaybackRecovery.Action.REMINT,
                r.onError(PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS, 410, false, true, true, true));
        assertEquals(PlaybackRecovery.Action.REMINT,
                r.onError(PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS, 410, false, false, false, true));
        assertEquals("not a skip", 0, r.skips());
        assertEquals("", PlaybackRecovery.statusNow());
    }

    @Test public void anItemHomeDoesNotHaveIsSkipped() {
        assertEquals(PlaybackRecovery.Action.SKIP,
                r.onError(PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS, 404, false, true, true));
        assertEquals("a 410 for an item with no stream session is the item's",
                PlaybackRecovery.Action.SKIP, r.onError(PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS, 410, false, true, true, false));
        assertEquals("This item won't play", PlaybackRecovery.statusNow());
    }

    @Test public void aBadFileIsSkippedAtMostThreeInARowThenStops() {
        int code = PlaybackException.ERROR_CODE_DECODING_FAILED;
        assertEquals(PlaybackRecovery.Action.SKIP, r.onError(code, -1, false, true, true));
        assertEquals(PlaybackRecovery.Action.SKIP, r.onError(PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED, -1, false, true, true));
        assertEquals(PlaybackRecovery.Action.SKIP, r.onError(PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED, -1, false, true, true));
        assertEquals(PlaybackRecovery.Action.STOP, r.onError(code, -1, false, true, true));
        assertEquals("This item won't play · 3 in a row didn't, so playback stopped", PlaybackRecovery.statusNow());
    }

    @Test public void oneItemThatPlaysResetsTheSkipCount() {
        int code = PlaybackException.ERROR_CODE_DECODING_FAILED;
        for (int i = 0; i < PlaybackRecovery.MAX_SKIPS; i++) r.onError(code, -1, false, true, true);
        r.played();
        assertEquals("", PlaybackRecovery.statusNow());
        assertEquals(PlaybackRecovery.Action.SKIP, r.onError(code, -1, false, true, true));
    }

    @Test public void theLastItemOrAPausedItemIsNeverSkippedPast() {
        int code = PlaybackException.ERROR_CODE_DECODING_FAILED;
        assertEquals(PlaybackRecovery.Action.STOP, r.onError(code, -1, false, true, false));
        assertEquals(PlaybackRecovery.Action.STOP, r.onError(code, -1, false, false, true));
        assertEquals("This item won't play", PlaybackRecovery.statusNow());
    }

    @Test public void aKeptFileIsNeverANetworkError() {
        assertEquals(PlaybackRecovery.Action.SKIP,
                r.onError(PlaybackException.ERROR_CODE_IO_UNSPECIFIED, -1, true, true, true));
        assertNotEquals(PlaybackRecovery.LOST, PlaybackRecovery.statusNow());
    }

    @Test public void retriesBackOffThenStayAtThirtySeconds() {
        assertEquals(2_000, r.nextRetryMs());
        assertEquals(5_000, r.nextRetryMs());
        for (int i = 2; i < 30; i++) assertEquals(10_000, r.nextRetryMs());
        assertEquals(30_000, r.nextRetryMs());
        assertEquals(30_000, r.nextRetryMs());
        assertEquals(30_000, r.nextRetryMs());
        r.played();
        assertEquals(2_000, r.nextRetryMs());
    }

    @Test public void movingToAnotherItemRestartsTheRetriesAndClearsTheLostLine() {
        r.onError(PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED, -1, false, true, true);
        r.nextRetryMs();
        r.nextRetryMs();
        r.moved();
        assertEquals(2_000, r.nextRetryMs());
        assertEquals("", PlaybackRecovery.statusNow());
    }

    @Test public void anErrorDoesNotEndTheSleepTimerAStopDoes() {
        assertFalse(PlaybackRecovery.endsSleepTimer(Player.STATE_IDLE, true));
        assertTrue(PlaybackRecovery.endsSleepTimer(Player.STATE_IDLE, false));
        assertTrue(PlaybackRecovery.endsSleepTimer(Player.STATE_ENDED, false));
        assertFalse(PlaybackRecovery.endsSleepTimer(Player.STATE_BUFFERING, false));
        assertFalse(PlaybackRecovery.endsSleepTimer(Player.STATE_READY, false));
    }

    @Test public void aKeptPartNotOnThePhoneYetHoldsAndSaysSo() {
        // Offline, a part of an automatic keep still downloading: never skipped past the place.
        assertEquals(PlaybackRecovery.Action.HOLD, r.onError(PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED, -1,
                PlaybackRecovery.KEPT_NOT_YET, true, true));
        assertEquals("Not on this phone yet: needs a connection", PlaybackRecovery.statusNow());
        r.moved();
        assertEquals("", PlaybackRecovery.statusNow());
        // A copy on the phone that fails is the file's problem: skipped, as before.
        assertEquals(PlaybackRecovery.Action.SKIP, r.onError(PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED, -1,
                PlaybackRecovery.ON_PHONE, true, true));
    }
    /** Phone 361: a 502 home answered is not a lost connection; the line says home could not send it. */
    @Test public void anHttpErrorHomeAnsweredIsNeverLostConnection() {
        for (int status : new int[] { 502, 500, 503, 401, 403, 429 }) {
            assertEquals(PlaybackRecovery.Action.HOLD,
                    r.onError(PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS, status, false, true, true));
            assertEquals("HTTP " + status, PlaybackRecovery.HOME_REFUSED, PlaybackRecovery.statusNow());
            assertNotEquals(PlaybackRecovery.LOST, PlaybackRecovery.statusNow());
        }
        assertEquals("Home couldn't send this · trying again", PlaybackRecovery.HOME_REFUSED);
        r.moved();
        assertEquals("", PlaybackRecovery.statusNow());
        // No answer at all is still a lost connection.
        r.onError(PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED, -1, false, true, true);
        assertEquals(PlaybackRecovery.LOST, PlaybackRecovery.statusNow());
    }

    /** A video at any quality, Audio only included, takes the video error path (onVideoError), never music's HOLD. */
    @Test public void aVideoAtAudioOnlyTakesTheVideoPath() {
        assertTrue(PlaybackRecovery.videoPath(true, false, "audio"));
        assertTrue("its rungs say it is a video", PlaybackRecovery.videoPath(false, true, "auto"));
        assertTrue("it plays at a video quality", PlaybackRecovery.videoPath(false, false, "audio"));
        assertFalse(PlaybackRecovery.videoPath(false, false, "auto"));
        assertFalse(PlaybackRecovery.videoPath(false, false, null));
    }

    /** Away from home a sign-in page, or a refusal, answered in the station's place: the song and its place are held. */
    @Test public void aSignInPageOrARefusalInPlaceOfASongNeverSkipsIt() {
        PlaybackRecovery r = new PlaybackRecovery();
        for (int i = 0; i < 10; i++) {
            assertEquals(PlaybackRecovery.Action.HOLD,
                    r.onError(PlaybackException.ERROR_CODE_IO_INVALID_HTTP_CONTENT_TYPE, -1, false, true, true));
            assertEquals(PlaybackRecovery.LOST, PlaybackRecovery.statusNow());
            for (int status : new int[] { 401, 403 }) assertEquals(PlaybackRecovery.Action.HOLD,
                    r.onError(PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS, status, false, true, true));
        }
        assertEquals(0, r.skips());
        r.release();
    }

    @Test public void aWebPageIsNeverMedia() {
        for (String page : new String[] { "text/html", "text/html; charset=UTF-8", " Text/HTML", "application/xhtml+xml" })
            assertFalse(page, MediaHttp.mayBeMedia(page));
        for (String media : new String[] { null, "", "audio/mpeg", "audio/flac", "video/mp4", "application/octet-stream",
                "application/x-mpegURL", "application/dash+xml", "text/vtt", "image/jpeg" })
            assertTrue(media, MediaHttp.mayBeMedia(media));
    }
}
