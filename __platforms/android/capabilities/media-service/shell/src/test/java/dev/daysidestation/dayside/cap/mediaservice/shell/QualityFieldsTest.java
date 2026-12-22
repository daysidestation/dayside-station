package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

/**
 * A restored item is the same item (phone 361): a video saved while it played at Audio only comes back a video,
 * at Audio only, as HLS, with its quality request, its rungs and a fresh stream session.
 */
public class QualityFieldsTest {
    static final String FILE = "https://home.example/api/v1/proxy/plex/library/parts/41/1/file.mp4";
    static final String REQUEST = "https://home.example/api/v1/stream/plex:41?quality=auto&session=dayside-phone";
    static final String PLAYED = "https://home.example/api/v1/stream/plex:41?quality=audio&session=dayside-phone&streamSession=old";

    /** What the queue's codec writes for an item, then reads back into the track it rebuilds from (QueueState.ITEMS). */
    private static TrackAnswer.Track roundTrip(JSONObject saved) throws Exception {
        JSONObject back = new JSONObject(saved.toString());
        TrackAnswer.Track t = new TrackAnswer.Track("plex:41", QualityFields.answerUrl(back), "Lecture 2", "", "How to Talk to Kids",
                null, "", 370_000);
        VideoFields.read(back, t);
        QualityFields.read(back, t);
        return t;
    }

    private static JSONObject savedAtAudioOnly() throws Exception {
        JSONObject saved = new JSONObject().put("id", "plex:41").put("url", PLAYED);
        // The played address is the Audio only rung's HLS; the answer's own is the file.
        VideoFields.write(saved, true, QualityRequests.HLS);
        QualityFields.write(saved, "audio", REQUEST, "auto,1080,720,audio", FILE, null, false, null);
        return saved;
    }

    @Test public void aVideoAtAudioOnlyComesBackAVideoAtAudioOnly_asHls_withAFreshSession() throws Exception {
        JSONObject saved = savedAtAudioOnly();
        TrackAnswer.Track t = roundTrip(saved);
        assertTrue("still a video", t.video);
        assertEquals("the answer's own address, not the played rung", FILE, t.url);
        assertEquals(REQUEST, t.qualityRequest);
        assertEquals(java.util.Arrays.asList("auto", "1080", "720", "audio"), t.qualityOptions);
        assertEquals("audio", QualityFields.quality(saved));
        assertEquals("hls", QualityFields.format(saved));

        // What the restored item plays: the Audio only rung again, as HLS, never progressive, never the old session.
        QualityRequests.Plan p = QualityRequests.plan(t.url, t.streamRequest, t.mime, t.qualityRequest,
                QualityFields.quality(saved), QualityFields.format(saved), "fresh");
        assertEquals(QualityRequests.HLS, p.mime);
        assertTrue(p.url, p.url.contains("quality=audio"));
        assertTrue(p.url.endsWith("streamSession=fresh"));
        assertFalse(p.url.contains("streamSession=old"));
    }

    @Test public void autoSavesNoQuality_andAStreamRequestComesBackAsItsRequest() throws Exception {
        String stream = "https://home.example/api/v1/stream/plex:41?session=dayside-phone";
        JSONObject saved = new JSONObject().put("id", "plex:41").put("url", stream + "&streamSession=old");
        VideoFields.write(saved, true, QualityRequests.HLS);
        QualityFields.write(saved, "auto", REQUEST, "auto,720", stream, QualityRequests.HLS, true, stream);
        assertFalse(saved.has(QualityFields.QUALITY));
        assertEquals(ContextQuality.AUTO, QualityFields.quality(saved));
        TrackAnswer.Track t = roundTrip(saved);
        assertTrue(t.streamRequest);
        assertEquals(stream, t.url);
        assertEquals(QualityRequests.HLS, t.mime);
        assertEquals("a fresh stream session, never the saved one", stream + "&streamSession=new", NodeItems.playUrl(t, "new"));
    }

    @Test public void aStreamRequestWithNoRungsKeepsItsRequestToo() throws Exception {
        String stream = "https://home.example/api/v1/stream/plex:9?session=dayside-phone";
        JSONObject saved = new JSONObject().put("id", "plex:9").put("url", stream + "&streamSession=old");
        QualityFields.write(saved, "auto", "", "", null, null, false, stream);
        TrackAnswer.Track t = roundTrip(saved);
        assertEquals(stream, t.url);
        assertTrue(t.streamRequest);
    }

    @Test public void aQueueSavedBeforeTheseFieldsPlaysAsItWasSaved() throws Exception {
        JSONObject old = new JSONObject().put("id", "plex:41").put("url", FILE);
        VideoFields.write(old, true, null);
        TrackAnswer.Track t = roundTrip(old);
        assertEquals(FILE, t.url);
        assertTrue(t.video);
        assertFalse(t.streamRequest);
        assertEquals("", t.qualityRequest);
        assertEquals(ContextQuality.AUTO, QualityFields.quality(old));
    }

    @Test public void anAudioTrackSavesNoQualityFields() throws Exception {
        JSONObject song = new JSONObject().put("id", "plex:7").put("url", "https://home.example/a.mp3");
        QualityFields.write(song, "auto", "", "", null, null, false, null);
        assertEquals(2, song.length());
    }
}
