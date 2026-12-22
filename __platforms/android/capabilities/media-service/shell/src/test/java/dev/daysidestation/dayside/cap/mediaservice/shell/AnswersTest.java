package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.ShowContext;
import dev.daysidestation.dayside.shellkit.ShareRef;

import static org.junit.Assert.*;

import org.junit.Test;

import java.util.List;

public class AnswersTest {
    @Test public void aBrowseAnswerBecomesEntries() throws Exception {
        List<BrowseAnswer.Entry> entries = BrowseAnswer.parse("{\"ok\":true,\"items\":["
                + "{\"id\":\"c:plex:10\",\"title\":\"Kind of Blue\",\"subtitle\":\"Miles Davis\",\"artUrl\":\"https://kiosk.example/t/10\",\"browsable\":true,\"playable\":false},"
                + "{\"id\":\"p:plex:11|plex:10\",\"title\":\"So What\",\"browsable\":false,\"playable\":true}]}");
        assertEquals(2, entries.size());
        assertEquals("c:plex:10", entries.get(0).id);
        assertEquals("Miles Davis", entries.get(0).subtitle);
        assertEquals("https://kiosk.example/t/10", entries.get(0).artUrl);
        assertTrue(entries.get(0).browsable);
        assertTrue(entries.get(1).playable);
        assertEquals("", entries.get(1).subtitle);
        assertNull(entries.get(1).artUrl);
    }

    @Test public void anImageThatIsNotHttpsIsNeverHandedOn() throws Exception {
        for (String art : new String[] { "http://192.0.2.10/t/10", "content://other.app/x", "file:///sdcard/x.png", "javascript:alert(1)", "" }) {
            List<BrowseAnswer.Entry> entries = BrowseAnswer.parse("{\"ok\":true,\"items\":[{\"id\":\"c:plex:10\",\"title\":\"A\",\"artUrl\":\""
                    + art + "\",\"browsable\":true}]}");
            assertNull(art, entries.get(0).artUrl);
        }
    }

    @Test public void anEntryWithNoIdOrTitleIsLeftOutAndALevelIsBounded() throws Exception {
        assertTrue(BrowseAnswer.parse("{\"ok\":true,\"items\":[{\"title\":\"A\"},{\"id\":\"c:plex:1\"},null,7]}").isEmpty());
        assertTrue(BrowseAnswer.parse("{\"ok\":true}").isEmpty());
        StringBuilder many = new StringBuilder("{\"ok\":true,\"items\":[");
        for (int i = 0; i < BrowseAnswer.MAX_ENTRIES + 20; i++) {
            if (i > 0) many.append(',');
            many.append("{\"id\":\"c:plex:").append(i).append("\",\"title\":\"A\",\"browsable\":true}");
        }
        assertEquals(BrowseAnswer.MAX_ENTRIES, BrowseAnswer.parse(many.append("]}").toString()).size());
    }

    @Test public void aRefusalOrSomethingThatIsNotAnAnswerIsAFailure() {
        for (String bad : new String[] { "{\"ok\":false,\"error\":\"unreachable\"}", "not json", "", null, "[]" }) {
            try { BrowseAnswer.parse(bad); fail("accepted " + bad); } catch (BrowseAnswer.Failed expected) { }
            try { TrackAnswer.parse(bad); fail("accepted " + bad); } catch (BrowseAnswer.Failed expected) { }
        }
    }

    /** The fallback while no payload is loaded: one tab that says so, and nothing under it. */
    @Test public void whileThePayloadIsStartingTheRootHasOneEntryThatSaysSo() {
        List<BrowseAnswer.Entry> root = BrowseAnswer.starting();
        assertEquals(1, root.size());
        assertEquals(BrowseAnswer.STARTING_ID, root.get(0).id);
        assertEquals("Starting up…", root.get(0).title);
        assertTrue("a car shows the root's children as tabs, which are browsable", root.get(0).browsable);
        assertFalse(root.get(0).playable);
    }

    @Test public void aResolveAnswerBecomesTracksAndWhereToStart() throws Exception {
        TrackAnswer answer = TrackAnswer.parse("{\"ok\":true,\"startIndex\":1,\"startPositionMs\":120000,\"tracks\":["
                + "{\"id\":\"plex:11\",\"url\":\"https://kiosk.example/s/11\",\"title\":\"One\",\"durationMs\":100000},"
                + "{\"id\":\"plex:12\",\"url\":\"https://kiosk.example/s/12\",\"title\":\"Two\",\"artist\":\"A\",\"album\":\"B\","
                + "\"artUrl\":\"https://kiosk.example/t/12\",\"listId\":\"list-9\",\"durationMs\":100000}]}");
        assertEquals(2, answer.tracks.size());
        assertEquals(1, answer.startIndex);
        assertEquals(120_000, answer.startPositionMs);
        TrackAnswer.Track two = answer.tracks.get(1);
        assertEquals("plex:12", two.id);
        assertFalse("music unless the payload says long-form", two.longForm);
        assertTrue(TrackAnswer.parse("{\"ok\":true,\"tracks\":[{\"id\":\"plex:21\",\"url\":\"https://kiosk.example/s/21\","
                + "\"title\":\"Chapter 1\",\"durationMs\":480000,\"longForm\":true}]}").tracks.get(0).longForm);
        assertEquals("https://kiosk.example/s/12", two.url);
        assertEquals("A", two.artist);
        assertEquals("B", two.album);
        assertEquals("list-9", two.listId);
        assertEquals(100_000, two.durationMs);
        assertEquals("https://kiosk.example/t/12", two.artUrl);
        assertEquals("no share unless the payload names one", "", two.shareJob);
    }

    @Test public void aTrackAShareBroughtCarriesItsJob() throws Exception {
        TrackAnswer answer = TrackAnswer.parse("{\"ok\":true,\"tracks\":["
                + "{\"id\":\"libby:loan/1/2/part/b\",\"url\":\"https://kiosk.example/s/b\",\"title\":\"Part b\",\"shareJob\":\"s0123456789ab\"},"
                + "{\"id\":\"libby:loan/1/2/part/c\",\"url\":\"https://kiosk.example/s/c\",\"title\":\"Part c\",\"shareJob\":\"../x\"}]}");
        assertEquals("s0123456789ab", answer.tracks.get(0).shareJob);
        assertEquals("a malformed job is none", "", answer.tracks.get(1).shareJob);
        // NodeItems.tracks copies these extras into the item's metadata: the job is what NowPlayingActivity.shareOf reads.
        assertEquals("s0123456789ab", NodeItems.extrasOf(answer.tracks.get(0)).get(ShareRef.EXTRA_JOB));
        assertFalse(NodeItems.extrasOf(answer.tracks.get(1)).containsKey(ShareRef.EXTRA_JOB));
    }

    /** Spec S4: a neutral stream request names a stream session of its own; a direct file names none. */
    @Test public void aStreamRequestNamesItsStreamSessionOnTheItem() throws Exception {
        TrackAnswer answer = TrackAnswer.parse("{\"ok\":true,\"tracks\":["
                + "{\"id\":\"plex:41\",\"url\":\"https://home.example/api/v1/stream/plex:41?session=p\",\"streamRequest\":true},"
                + "{\"id\":\"files:a.mp3\",\"url\":\"https://home.example/api/v1/proxy/media/stream/a.mp3\"}]}");
        TrackAnswer.Track stream = answer.tracks.get(0), file = answer.tracks.get(1);
        assertTrue(stream.streamRequest);
        assertEquals("https://home.example/api/v1/stream/plex:41?session=p&streamSession=s-1", NodeItems.playUrl(stream, "s-1"));
        java.util.Map<String, Object> x = NodeItems.extrasOf(stream, "s-1");
        assertEquals("s-1", x.get(StreamSessions.EXTRA));
        assertEquals("https://home.example/api/v1/stream/plex:41?session=p", x.get(StreamSessions.EXTRA_REQUEST));
        assertFalse(file.streamRequest);
        assertEquals(file.url, NodeItems.playUrl(file, "s-2"));
        assertFalse(NodeItems.extrasOf(file, "s-2").containsKey(StreamSessions.EXTRA));
    }

    /** Plan 2 Task 15: a video that announced rungs carries its quality request, its options, and its answer's own address. */
    @Test public void aVideoCarriesItsQualityRequest() throws Exception {
        TrackAnswer answer = TrackAnswer.parse("{\"ok\":true,\"tracks\":["
                + "{\"id\":\"plex:41\",\"url\":\"https://home.example/api/v1/proxy/plex/library/parts/41/1/file.mp4\",\"video\":true,"
                + "\"qualityRequest\":\"https://home.example/api/v1/stream/plex:41?quality=auto&session=p\",\"qualityOptions\":[\"auto\",\"720\",\"audio\"]},"
                + "{\"id\":\"plex:42\",\"url\":\"https://home.example/a.mp3\",\"qualityRequest\":\"https://home.example/x\"}]}");
        TrackAnswer.Track video = answer.tracks.get(0), song = answer.tracks.get(1);
        assertEquals(java.util.Arrays.asList("auto", "720", "audio"), video.qualityOptions);
        java.util.Map<String, Object> x = NodeItems.extrasOf(video, "s-1");
        assertEquals(video.qualityRequest, x.get(NodeItems.EXTRA_QUALITY_REQUEST));
        assertEquals("auto,720,audio", x.get(NodeItems.EXTRA_QUALITY_OPTIONS));
        assertEquals(video.url, x.get(NodeItems.EXTRA_ANSWER_URL));
        assertEquals("only a video has one", "", song.qualityRequest);
        assertFalse(NodeItems.extrasOf(song, "s-2").containsKey(NodeItems.EXTRA_QUALITY_REQUEST));
    }

    @Test public void aTrackWithoutAWebStreamIsLeftOutAndTheStartIsKeptInRange() throws Exception {
        TrackAnswer answer = TrackAnswer.parse("{\"ok\":true,\"startIndex\":7,\"startPositionMs\":-5,\"tracks\":["
                + "{\"id\":\"plex:11\",\"url\":\"file:///sdcard/a.mp3\",\"title\":\"One\"},"
                + "{\"id\":\"plex:12\",\"url\":\"content://other.app/a\",\"title\":\"Two\"},"
                + "{\"id\":\"\",\"url\":\"https://kiosk.example/s/13\",\"title\":\"Three\"},"
                + "{\"id\":\"plex:14\",\"url\":\"https://kiosk.example/s/14\",\"title\":\"Four\"}]}");
        assertEquals(1, answer.tracks.size());
        assertEquals("plex:14", answer.tracks.get(0).id);
        assertEquals(0, answer.tracks.get(0).durationMs);
        assertEquals(0, answer.startIndex);
        assertEquals(0, answer.startPositionMs);
        try { TrackAnswer.parse("{\"ok\":true,\"tracks\":[]}"); fail("an empty queue is not something to play"); }
        catch (BrowseAnswer.Failed expected) { }
    }

    @Test public void aVideoTrackKeepsItsKindAndMimeAndAnAudioTrackHasNone() throws Exception {
        TrackAnswer a = TrackAnswer.parse("{\"ok\":true,\"tracks\":["
                + "{\"id\":\"plex:30\",\"url\":\"https://kiosk.example/api/v1/stream/plex:30\",\"title\":\"A film\",\"video\":true,"
                + "\"format\":\"hls_video\",\"mime\":\"application/x-mpegURL\"},"
                + "{\"id\":\"plex:31\",\"url\":\"https://kiosk.example/p/file.mp4\",\"video\":true,\"format\":\"video\"},"
                + "{\"id\":\"plex:32\",\"url\":\"https://kiosk.example/s/32\"}]}");
        assertTrue(a.tracks.get(0).video);
        assertEquals("application/x-mpegURL", a.tracks.get(0).mime);
        assertTrue(a.tracks.get(1).video);
        assertNull(a.tracks.get(1).mime);
        assertFalse(a.tracks.get(2).video);
        assertNull(a.tracks.get(2).mime);
    }

    @Test public void aSessionHeadingIsNeverHandedToTheCar() throws Exception {
        String answer = "{\"ok\":true,\"items\":["
                + "{\"id\":\"h:1\",\"title\":\"Saturday Morning\",\"browsable\":false,\"playable\":false,\"kind\":\"section\"},"
                + "{\"id\":\"p:talk:ldsgc/ldsgc202510/1|text:talk/ldsgc/ldsgc202510\",\"title\":\"Talk 1\",\"browsable\":false,\"playable\":true}]}";
        java.util.List<BrowseAnswer.Entry> entries = BrowseAnswer.parse(answer);
        assertEquals(1, entries.size());
        assertEquals("p:talk:ldsgc/ldsgc202510/1|text:talk/ldsgc/ldsgc202510", entries.get(0).id);
    }

    /** An episode's show and season ride on its item (ShowContext.EXTRA): Now playing's chips open them on this phone. */
    @Test public void anEpisodesShowAndSeasonRideOnItsItem() throws Exception {
        TrackAnswer answer = TrackAnswer.parse("{\"ok\":true,\"tracks\":["
                + "{\"id\":\"plex:11\",\"url\":\"https://home.example/s/11\",\"title\":\"Lesson\","
                + "\"context\":{\"showId\":\"plex:800\",\"seasonId\":\"plex:801\",\"showTitle\":\"Sample Courses\",\"seasonTitle\":\"Unit One\"}},"
                + "{\"id\":\"plex:12\",\"url\":\"https://home.example/s/12\",\"title\":\"Song\"}]}");
        ShowContext c = ShowContext.decode((String) NodeItems.extrasOf(answer.tracks.get(0)).get(ShowContext.EXTRA));
        assertEquals("plex:800", c.showId);
        assertEquals("plex:801", c.seasonId);
        assertEquals("Unit One", c.seasonTitle);
        assertFalse(NodeItems.extrasOf(answer.tracks.get(1)).containsKey(ShowContext.EXTRA));
    }
}
