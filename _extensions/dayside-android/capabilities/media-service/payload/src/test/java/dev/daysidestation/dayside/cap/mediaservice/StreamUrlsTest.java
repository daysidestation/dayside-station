package dev.daysidestation.dayside.cap.mediaservice;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.CoreRuntime;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.testing.TestCore;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class StreamUrlsTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private Backend backend;

    @Before public void setUp() throws Exception {
        CoreRuntime core = TestCore.create(tmp.newFolder());
        backend = Backend.from(core);
        core.settings().set(Backend.BASE_URL, "https://kiosk.example");
    }

    @Test public void asksByContentIdQualityAndSession() {
        assertEquals("https://kiosk.example/api/v1/stream/plex:41?quality=720&session=dayside-phone",
                StreamUrls.forQuality(backend, "plex:41", "720", "dayside-phone", null));
    }

    @Test public void namesAStreamSessionWhenGiven() {
        assertEquals("https://kiosk.example/api/v1/stream/plex:41?quality=240&session=s&streamSession=abcd-1234-efgh",
                StreamUrls.forQuality(backend, "plex:41", "240", "s", "abcd-1234-efgh"));
    }

    @Test public void anIdWithSlashesAndSpacesIsOneSegment() {
        assertEquals("https://kiosk.example/api/v1/stream/files:video%2Fa%20b.mp4?quality=audio",
                StreamUrls.forQuality(backend, "files:video/a b.mp4", "audio", "", ""));
    }

    @Test public void noQualityIsAuto() {
        assertEquals("https://kiosk.example/api/v1/stream/plex:7?quality=auto",
                StreamUrls.forQuality(backend, "plex:7", null, null, null));
    }

    @Test public void anItemOffersQualitiesWhenItAnnouncedARung() {
        assertTrue(StreamUrls.hasRung(java.util.Arrays.asList("auto", "720", "480", "audio")));
        assertFalse(StreamUrls.hasRung(java.util.Arrays.asList("auto", "audio")));
        assertFalse(StreamUrls.hasRung(null));
    }

    @Test public void tellsAStreamRequestFromAFileUnderTheSameRoute() {
        assertTrue(StreamUrls.isStreamRequest("https://kiosk.example/api/v1/stream/plex:41?start=300"));
        assertTrue(StreamUrls.isStreamRequest("/api/v1/stream/plex%3A41"));
        assertFalse(StreamUrls.isStreamRequest("/api/v1/stream/readalong/talks/1.mp3"));
        assertFalse(StreamUrls.isStreamRequest("/api/v1/proxy/plex/library/parts/9/1/file.mp4"));
        assertFalse(StreamUrls.isStreamRequest(null));
    }
}
