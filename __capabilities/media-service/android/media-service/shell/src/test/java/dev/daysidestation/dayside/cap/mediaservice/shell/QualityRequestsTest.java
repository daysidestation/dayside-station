package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.junit.Test;

/** Where a video plays at a quality (playback context plan 2, Task 15). */
public class QualityRequestsTest {
    static final String REQUEST = "https://home.example/api/v1/stream/plex:41?quality=auto&session=dayside-phone";
    static final String FILE = "https://home.example/api/v1/proxy/plex/library/parts/41/1/file.mp4";

    @Test public void aRungIsTheRequestAtThatQuality_namingANewSession() {
        QualityRequests.Plan p = QualityRequests.plan(FILE, false, null, REQUEST, "240p", "hls", "s-1");
        assertEquals("https://home.example/api/v1/stream/plex:41?quality=240&session=dayside-phone", p.request);
        assertEquals(p.request + "&streamSession=s-1", p.url);
        assertEquals("s-1", p.session);
        assertEquals(QualityRequests.HLS, p.mime);
    }

    @Test public void audioOnlyIsAQualityToo_andDashIsNamed() {
        assertTrue(QualityRequests.plan(FILE, false, null, REQUEST, "audio", null, "s").request.contains("quality=audio"));
        assertEquals(QualityRequests.DASH, QualityRequests.plan(FILE, false, null, REQUEST, "480", "dash", "s").mime);
    }

    @Test public void autoIsTheAnswersOwnAddress() {
        QualityRequests.Plan file = QualityRequests.plan(FILE, false, "video/mp4", REQUEST, "auto", null, "s");
        assertEquals(FILE, file.url);
        assertNull(file.request);
        assertNull(file.session);
        assertEquals("video/mp4", file.mime);
        String stream = "https://home.example/api/v1/stream/plex:41?session=dayside-phone";
        QualityRequests.Plan s = QualityRequests.plan(stream, true, QualityRequests.HLS, REQUEST, "auto", null, "s-2");
        assertEquals(stream + "&streamSession=s-2", s.url);
        assertEquals(stream, s.request);
    }

    @Test public void anItemWithNoQualityRequestCannot() {
        assertNull(QualityRequests.plan(FILE, false, null, "", "240", "hls", "s"));
        assertNull(QualityRequests.plan(FILE, false, null, REQUEST, "123", "hls", "s"));
    }

    @Test public void theQualityValueIsReplacedOrAdded_andNothingElseMoves() {
        assertEquals("/s/a?x=1&quality=720&y=2", QualityRequests.withQuality("/s/a?x=1&quality=auto&y=2", "720"));
        assertEquals("/s/a?quality=720", QualityRequests.withQuality("/s/a", "720"));
        assertEquals("/s/a?quality=720&x=1", QualityRequests.withQuality("/s/a?x=1", "720"));
    }
    /** Defence in depth (phone 361): a neutral request at a rung or Audio only, or a Plex transcode, is never progressive. */
    @Test public void aStreamAddressSaysItsOwnMime_whenNothingElseDoes() {
        assertEquals(QualityRequests.HLS, QualityRequests.mimeForUrl(
                "https://home.example/api/v1/stream/plex:41?quality=audio&session=dayside-phone&streamSession=s"));
        assertEquals(QualityRequests.HLS, QualityRequests.mimeForUrl("https://home.example/api/v1/stream/plex%3A41?quality=720"));
        assertEquals(QualityRequests.DASH, QualityRequests.mimeForUrl("https://home.example/api/v1/stream/plex:41?quality=480&format=dash"));
        assertEquals(QualityRequests.HLS, QualityRequests.mimeForUrl(
                "https://home.example/api/v1/proxy/plex/video/:/transcode/universal/start.m3u8?path=%2Flibrary%2Fmetadata%2F41&protocol=hls"));
        assertEquals(QualityRequests.DASH, QualityRequests.mimeForUrl(
                "https://home.example/api/v1/proxy/plex/video/:/transcode/universal/start.mpd?path=%2Flibrary%2Fmetadata%2F41"));
    }

    @Test public void anAddressThatMayBeAFileSaysNothing() {
        // "auto" may answer the file itself (direct play): the player infers it.
        assertNull(QualityRequests.mimeForUrl("https://home.example/api/v1/stream/plex:41?quality=auto&session=dayside-phone"));
        assertNull(QualityRequests.mimeForUrl("https://home.example/api/v1/stream/plex:41?session=dayside-phone"));
        assertNull(QualityRequests.mimeForUrl(FILE));
        assertNull("a singalong file under /api/v1/stream is not the neutral route",
                QualityRequests.mimeForUrl("https://home.example/api/v1/stream/singalong/hymn/12?quality=720"));
        assertNull("an audio rendition is an mp3", QualityRequests.mimeForUrl("https://home.example/api/v1/proxy/audio/plex/41?stream=audio"));
        assertNull(QualityRequests.mimeForUrl(null));
    }

    @Test public void autoWithNoAnswerMimeFallsBackToTheAddress() {
        String transcode = "https://home.example/api/v1/proxy/plex/video/:/transcode/universal/start.m3u8?path=x";
        assertEquals(QualityRequests.HLS, QualityRequests.plan(transcode, false, null, REQUEST, "auto", null, "s").mime);
        assertNull(QualityRequests.plan(FILE, false, null, REQUEST, "auto", null, "s").mime);
    }
}
