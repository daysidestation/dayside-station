package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.ScreenSnapshot;

import static org.junit.Assert.*;

import org.junit.Test;

public class ScreenShareHintTest {
    @Test public void aShareThisPhoneStartedKeepsItsPreviewArtAndByline() {
        ScreenShareHint.clearForTests();
        ScreenShareHint.put("share:s0123456789ab", "https://home.example/api/v1/share/jobs/s0123456789ab/thumbnail", "A Channel \u00b7 YouTube");
        ScreenShareHint h = ScreenShareHint.of("share:s0123456789ab");
        assertEquals("A Channel \u00b7 YouTube", h.byline);
        assertEquals("https://home.example/api/v1/share/jobs/s0123456789ab/thumbnail", h.art);
        assertNull(ScreenShareHint.of("share:sffffffffffff"));
        assertNull(ScreenShareHint.of("plex:5"));
    }

    @Test public void theBylineIsTheSnapshotsWordsFirstThenTheHintThenTheScreen() {
        ScreenShareHint.clearForTests();
        ScreenShareHint.put("share:s0123456789ab", "", "Hinted");
        ScreenSnapshot.Entry withChannel = new ScreenSnapshot.Entry("q", "share:s0123456789ab", "T", "", 1000, "video", "Real Channel", "youtube");
        ScreenSnapshot.Entry bare = new ScreenSnapshot.Entry("q", "share:s0123456789ab", "T", "", 1000, "video", "", "");
        assertEquals("Real Channel \u00b7 YouTube", ScreenShareHint.byline(withChannel, "Office"));
        assertEquals("Hinted", ScreenShareHint.byline(bare, "Office"));
        ScreenSnapshot.Entry other = new ScreenSnapshot.Entry("q", "share:sffffffffffff", "T", "", 1000, "video", "", "");
        assertEquals("the screen's name stands when nothing else is known", "Office", ScreenShareHint.byline(other, "Office"));
    }

    @Test public void theHintsArtBeatsASnapshotThumbnailThatMayNotLoad() {
        ScreenShareHint.clearForTests();
        ScreenShareHint.put("share:s0123456789ab", "https://home.example/a.jpg", "x");
        ScreenSnapshot.Entry e = new ScreenSnapshot.Entry("q", "share:s0123456789ab", "T", "https://home.example/api/v1/share/jobs/s0123456789ab/thumbnail", 1000, "video", "", "");
        assertEquals("https://home.example/a.jpg", ScreenShareHint.art(e));
        ScreenSnapshot.Entry plain = new ScreenSnapshot.Entry("q", "plex:5", "T", "https://home.example/t.jpg", 1000, "audio", "", "");
        assertEquals("https://home.example/t.jpg", ScreenShareHint.art(plain));
    }

    /**
     * Phone 378: Office playing youtube:V-pMq-Grr0A showed the glyph. A screen's absolute third-party thumbnail (YouTube's
     * i.ytimg.com still) is the item's art, end to end: the snapshot keeps it, a hint that is not an address does not
     * shadow it, and the loader takes it (an https ytimg still, with its fallbacks).
     */
    @Test public void aScreensExternalThumbnailIsItsArt() throws Exception {
        ScreenShareHint.clearForTests();
        String yt = "https://i.ytimg.com/vi/V-pMq-Grr0A/maxresdefault.jpg";
        ScreenSnapshot snap = ScreenSnapshot.parse(new org.json.JSONObject("{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"paused\","
                + "\"currentItem\":{\"contentId\":\"youtube:V-pMq-Grr0A\",\"format\":\"video\",\"thumbnail\":\"" + yt + "\","
                + "\"queueItemId\":\"q1\",\"title\":\"First Presidency\u2019s Christmas Devotional 2026\"},"
                + "\"queue\":{\"currentIndex\":0,\"items\":[{\"queueItemId\":\"q1\",\"contentId\":\"youtube:V-pMq-Grr0A\",\"thumbnail\":\"" + yt + "\"}]}}}"));
        ScreenSnapshot.Entry e = snap.entries.get(0);
        assertEquals(yt, ScreenShareHint.art(e));
        assertTrue(dev.daysidestation.dayside.shellkit.YoutubeThumb.isYtimg(yt));
        assertEquals(yt, dev.daysidestation.dayside.shellkit.YoutubeThumb.candidates(yt).get(0));
        // A shared one whose hint is not an address (a page, a path): the snapshot's still, never the glyph.
        ScreenShareHint.put("share:s0123456789ab", "/api/v1/share/jobs/s0123456789ab/thumbnail", "x");
        ScreenSnapshot.Entry shared = new ScreenSnapshot.Entry("q", "share:s0123456789ab", "T", yt, 1000, "video", "", "");
        assertEquals(yt, ScreenShareHint.art(shared));
    }

    @Test public void aProviderIsNamedAsTheWorldKnowsIt() {
        assertEquals("YouTube", ScreenShareHint.providerName("youtube"));
        assertEquals("Vimeo", ScreenShareHint.providerName("vimeo"));
        assertEquals("Odysee", ScreenShareHint.providerName("odysee"));
        assertEquals("", ScreenShareHint.providerName(""));
        assertEquals("", ScreenShareHint.providerName(null));
    }

    @Test public void theHintIsKeyedByTheSharesContentIdAndSurvivesARestart() throws Exception {
        java.io.File f = java.io.File.createTempFile("hints", ".json");
        f.deleteOnExit();
        ScreenShareHint.clearForTests();
        ScreenShareHint.persistTo(f);
        ShareStart s = ShareStart.of("s0123456789ab", "office", "T", "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg", "C", 10);
        ScreenShareHint.put(s.contentId(), s.art, s.channel);
        assertEquals("share:s0123456789ab", s.contentId());
        // The screen's queue entry names the same id: the hint is found by it, never by another job's.
        ScreenSnapshot.Entry mine = new ScreenSnapshot.Entry("q1", "share:s0123456789ab", "T", "", -1);
        ScreenSnapshot.Entry other = new ScreenSnapshot.Entry("q2", "share:s999999999999", "T", "", -1);
        assertEquals("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg", ScreenShareHint.art(mine));
        assertEquals("", ScreenShareHint.art(other));
        // A new process: memory empty, the file read back.
        ScreenShareHint.clearForTests();
        ScreenShareHint.persistTo(f);
        assertEquals("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg", ScreenShareHint.art(mine));
        assertEquals("C", ScreenShareHint.byline(mine, "Office"));
        ScreenShareHint.clearForTests();
    }

    @Test public void thePersistedHintsAreCappedAtTwenty() throws Exception {
        java.io.File f = java.io.File.createTempFile("hints", ".json");
        f.deleteOnExit();
        ScreenShareHint.clearForTests();
        ScreenShareHint.persistTo(f);
        for (int i = 0; i < 25; i++) ScreenShareHint.put("share:s" + String.format("%012x", i), "https://h/" + i, "c");
        ScreenShareHint.clearForTests();
        ScreenShareHint.persistTo(f);
        assertNull(ScreenShareHint.of("share:s" + String.format("%012x", 0)));
        assertNotNull(ScreenShareHint.of("share:s" + String.format("%012x", 24)));
        ScreenShareHint.clearForTests();
    }
}
