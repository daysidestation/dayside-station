package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.util.Arrays;
import java.util.Collections;

import org.junit.Test;

/** Phone 361: a play asked as video that came back with no video is said in the log, by its hop. */
public class TrackAnswerVideoLostTest {
    private static TrackAnswer.Track track(boolean video) {
        TrackAnswer.Track t = new TrackAnswer.Track("plex:1", "https://home.example/api/v1/proxy/audio/plex/1?stream=audio",
                "E1", "", "", null, "", 370_000);
        t.video = video;
        return t;
    }

    @Test public void askedAsVideoAndAnsweredAsSoundIsLost() {
        assertTrue(TrackAnswer.videoLost(true, Arrays.asList(track(false), track(false))));
        assertFalse(TrackAnswer.videoLost(true, Arrays.asList(track(false), track(true))));
        assertFalse("not asked as video", TrackAnswer.videoLost(false, Collections.singletonList(track(false))));
        assertFalse(TrackAnswer.videoLost(true, Collections.<TrackAnswer.Track>emptyList()));
    }
}
