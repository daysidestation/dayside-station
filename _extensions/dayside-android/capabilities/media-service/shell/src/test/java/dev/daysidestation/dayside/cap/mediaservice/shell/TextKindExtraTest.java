package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.shellkit.MediaFacts;

import org.json.JSONObject;
import org.junit.Test;

/** Home's text kind and a talk's picture, from the payload's answer through the saved queue. */
public class TextKindExtraTest {
    private static TrackAnswer.Track track(String id) {
        return new TrackAnswer.Track(id, "https://h/" + id, "x", "", "", null, "", 0);
    }

    @Test public void theAnswerParsesTextKindAndPicture() throws Exception {
        JSONObject reply = new JSONObject("{\"ok\":true,\"tracks\":[{\"id\":\"talk:a/b/1\",\"url\":\"https://h/x.mp4\",\"title\":\"T\",\"durationMs\":1000,"
                + "\"textKind\":\"talk\",\"picture\":true,\"mime\":\"video/mp4\",\"longForm\":true}]}");
        TrackAnswer.Track t = TrackAnswer.parse(reply.toString()).tracks.get(0);
        assertEquals("talk", t.textKind);
        assertTrue(t.picture);
        assertFalse(t.video);
        assertTrue(t.longForm);
        assertEquals("video/mp4", VideoFields.mimeFor(t));
    }

    @Test public void anAnswerWithoutTheFieldsIsPlainAndAnUnknownKindIsDropped() throws Exception {
        JSONObject reply = new JSONObject("{\"ok\":true,\"tracks\":[{\"id\":\"plex:1\",\"url\":\"https://h/1\",\"title\":\"T\"},"
                + "{\"id\":\"plex:2\",\"url\":\"https://h/2\",\"title\":\"T\",\"textKind\":\"comic\",\"mime\":\"video/mp4\"}]}");
        TrackAnswer answer = TrackAnswer.parse(reply.toString());
        for (TrackAnswer.Track t : answer.tracks) {
            assertEquals("", t.textKind);
            assertFalse(t.picture);
            assertNull(VideoFields.mimeFor(t));
        }
    }

    @Test public void theSavedQueueKeepsTextKindAndPicture() throws Exception {
        JSONObject saved = new JSONObject();
        TextFields.write(saved, "hymn", false);
        assertEquals("hymn", saved.getString("tk"));
        assertFalse(saved.has("pc"));
        TrackAnswer.Track back = track("singalong:hymn/5");
        TextFields.read(saved, back);
        assertEquals("hymn", back.textKind);
        assertFalse(back.picture);
    }

    @Test public void aSavedTalkComesBackWithItsPictureAndItsMime() throws Exception {
        JSONObject saved = new JSONObject();
        TextFields.write(saved, "talk", true);
        assertEquals("talk", saved.getString("tk"));
        assertTrue(saved.getBoolean("pc"));
        TrackAnswer.Track back = track("talk:a/b/1");
        TextFields.read(saved, back);
        assertEquals("talk", back.textKind);
        assertTrue(back.picture);
        assertFalse(back.video);
        assertEquals("video/mp4", VideoFields.mimeFor(back));
    }

    @Test public void aPlainSavedItemWritesAndReadsNothing() throws Exception {
        JSONObject saved = new JSONObject();
        TextFields.write(saved, "", false);
        TextFields.write(saved, null, false);
        assertEquals(0, saved.length());
        TrackAnswer.Track back = track("plex:1");
        TextFields.read(new JSONObject("{\"tk\":\"comic\"}"), back);
        assertEquals("", back.textKind);
        assertFalse(back.picture);
        assertNull(back.mime);
    }

    /** Home's words, relations and shape: the answer's block becomes the media item's extra. */
    @Test public void theAnswersMediaBlockIsAnExtra() throws Exception {
        TrackAnswer a = TrackAnswer.parse("{\"ok\":true,\"tracks\":[{\"id\":\"plex:1\",\"url\":\"https://h/1\",\"title\":\"T\","
                + "\"media\":{\"terms\":{\"kind\":\"music\",\"unit\":\"track\"},\"shape\":\"square\"}},"
                + "{\"id\":\"plex:2\",\"url\":\"https://h/2\",\"title\":\"No block\"},"
                + "{\"id\":\"plex:3\",\"url\":\"https://h/3\",\"title\":\"Broken\",\"media\":\"{\"}]}");
        assertEquals("a missing or broken block stops nothing", 3, a.tracks.size());
        MediaFacts f = MediaFacts.decode((String) NodeItems.extrasOf(a.tracks.get(0)).get(MediaFacts.EXTRA));
        assertEquals("music", f.words().kind);
        assertEquals("square", f.shape());
        assertFalse(NodeItems.extrasOf(a.tracks.get(1)).containsKey(MediaFacts.EXTRA));
        assertFalse(NodeItems.extrasOf(a.tracks.get(2)).containsKey(MediaFacts.EXTRA));
        assertSame(MediaFacts.NONE, NodeItems.media(null));
        String items = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NodeItems.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue("a list's copy teaches a queue's entry only what it is sure of (MediaFacts.learned)", items.contains("MediaFacts had = media(own), now = had.learned(media(listed));"));
    }

    @Test public void theSavedQueueKeepsHomesWords() throws Exception {
        String block = "{\"terms\":{\"kind\":\"music\"},\"shape\":\"square\"}";
        JSONObject saved = new JSONObject();
        QueueState.writeMedia(saved, block);
        assertEquals(block, QueueState.readMedia(new JSONObject(saved.toString())));
    }

    @Test public void aSavedItemWithoutABlockHasNoExtra() throws Exception {
        JSONObject saved = new JSONObject();
        QueueState.writeMedia(saved, null);
        QueueState.writeMedia(saved, "");
        assertEquals(0, saved.length());
        TrackAnswer.Track back = track("plex:1");
        back.media = QueueState.readMedia(saved);
        assertFalse(NodeItems.extrasOf(back).containsKey(MediaFacts.EXTRA));
    }

    /** The saved text is handed over as it is: broken text is an extra that reads as nothing. */
    @Test public void aBrokenSavedBlockStopsNothing() throws Exception {
        JSONObject saved = new JSONObject();
        QueueState.writeMedia(saved, "{");
        TrackAnswer.Track back = track("plex:1");
        back.media = QueueState.readMedia(saved);
        assertSame(MediaFacts.NONE, MediaFacts.decode((String) NodeItems.extrasOf(back, "s1").get(MediaFacts.EXTRA)));
    }

    /** Words home was not sure of are not saved; where the item is from and its picture's shape are. */
    @Test public void theSavedQueueDropsUnsureWords() throws Exception {
        JSONObject saved = new JSONObject();
        QueueState.writeMedia(saved, "{\"terms\":{\"kind\":\"show\",\"unsure\":true},\"relations\":{\"tree\":[{\"role\":\"parent\",\"id\":\"plex:20\"}]},\"shape\":\"tall\"}");
        MediaFacts back = MediaFacts.decode(QueueState.readMedia(saved));
        assertFalse(back.hasWords());
        assertEquals("plex:20", back.parentId());
        assertEquals("tall", back.shape());
        JSONObject none = new JSONObject();
        QueueState.writeMedia(none, "{\"terms\":{\"kind\":\"show\",\"unsure\":true}}");
        assertEquals("nothing else to save", 0, none.length());
    }
}
