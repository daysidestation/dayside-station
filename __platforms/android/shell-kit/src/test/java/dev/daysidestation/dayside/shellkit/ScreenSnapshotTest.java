package dev.daysidestation.dayside.shellkit;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Test;

public class ScreenSnapshotTest {
    /** The office screen's session as the backend served it on 2026-11-25 (a shared video), trimmed. */
    private static final String LIVE = "{\"ok\":true,\"status\":200,\"snapshot\":{\"sessionId\":\"98ca314f\",\"state\":\"playing\","
            + "\"currentItem\":{\"contentId\":\"share:s28f795b9c0c1\",\"format\":\"video\",\"title\":\"Me at the zoo\","
            + "\"thumbnail\":\"https://home.example/api/v1/display/share:s28f795b9c0c1\",\"duration\":19},"
            + "\"position\":7.5,\"queue\":{\"items\":[{\"id\":\"share:s28f795b9c0c1\",\"title\":\"Shared video\",\"duration\":null,"
            + "\"contentId\":\"share:s28f795b9c0c1\",\"queueItemId\":\"vJNqi2BKe2\",\"priority\":\"queue\"}],"
            + "\"currentIndex\":0,\"upNextCount\":0},"
            + "\"config\":{\"shuffle\":false,\"repeat\":\"off\",\"shader\":\"default\",\"volume\":100,\"playbackRate\":1},"
            + "\"controls\":{\"notes\":[{\"id\":\"n1\",\"kind\":\"replaced\",\"at\":\"2026-11-26T03:22:32.965Z\",\"label\":\"Replaced by Automation\"},"
            + "{\"id\":\"n2\",\"kind\":\"stopped\",\"at\":\"2026-11-26T02:20:24.019Z\",\"label\":\"Stopped by another device\"}]}}}";

    @Test public void theLiveSnapshotReadsAsOneEntryPlayingWithItsRealTitle() throws Exception {
        ScreenSnapshot s = ScreenSnapshot.parse(new JSONObject(LIVE));
        assertEquals(ScreenSnapshot.Reach.PLAYING_OR_PAUSED, s.reach);
        assertEquals("playing", s.state);
        assertEquals(1, s.entries.size());
        assertEquals(0, s.current);
        ScreenSnapshot.Entry e = s.currentEntry();
        assertEquals("vJNqi2BKe2", e.queueItemId);
        // The queue entry still says "Shared video"; the current item has the fetched title.
        assertEquals("Me at the zoo", e.title);
        assertEquals(19_000, e.durationMs);
        assertEquals(7_500, s.positionMs);
        assertEquals(100, s.volume);
        assertEquals("off", s.repeat);
        assertEquals("Replaced by Automation", s.note);
        assertTrue(s.online());
        assertEquals("a note is history while the screen plays", "", s.statusLine("Office"));
    }

    @Test public void anOffScreenKeepsItsLastItemButIsNotOnline() throws Exception {
        ScreenSnapshot s = ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":503,\"lastSeenAt\":\"t\","
                + "\"snapshot\":{\"state\":\"paused\",\"currentItem\":{\"contentId\":\"plex:1\",\"title\":\"A film\"},"
                + "\"queue\":{\"items\":[],\"currentIndex\":-1}}}"));
        assertEquals(ScreenSnapshot.Reach.OFF, s.reach);
        assertFalse(s.online());
        assertEquals("A film", s.currentEntry().title);
        assertEquals("Office is off", s.statusLine("Office"));
    }

    @Test public void idleNotOnAndUnreachableEachSayWhatTheyAre() throws Exception {
        assertEquals("idle says nothing", "", ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":204}")).statusLine("Office"));
        assertEquals("Office is not on", ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":404}")).statusLine("Office"));
        assertEquals("Can't reach home", ScreenSnapshot.parse(new JSONObject("{\"ok\":false,\"error\":\"unreachable\"}")).statusLine("Office"));
        assertEquals("Can't reach home", ScreenSnapshot.parse(null).statusLine("Office"));
    }

    /** The same content twice is two entries, told apart by queueItemId. */
    @Test public void duplicateContentIsTwoEntries() throws Exception {
        ScreenSnapshot s = ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"paused\","
                + "\"currentItem\":{\"contentId\":\"plex:9\",\"title\":\"Song\"},\"position\":0,"
                + "\"queue\":{\"currentIndex\":1,\"items\":[{\"queueItemId\":\"a\",\"contentId\":\"plex:9\",\"title\":\"Song\"},"
                + "{\"queueItemId\":\"b\",\"contentId\":\"plex:9\",\"title\":\"Song\"},{\"queueItemId\":\"\",\"contentId\":\"plex:3\"}]}}}"));
        assertEquals(2, s.entries.size());
        assertEquals(1, s.current);
        assertEquals("b", s.currentEntry().queueItemId);
    }

    /** A screen playing something outside its queue (a direct load) still shows it. */
    @Test public void aCurrentItemOutsideTheQueueIsShownFirst() throws Exception {
        ScreenSnapshot s = ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"playing\","
                + "\"currentItem\":{\"contentId\":\"plex:5\",\"title\":\"Brief\"},\"position\":3,"
                + "\"queue\":{\"currentIndex\":-1,\"items\":[{\"queueItemId\":\"q1\",\"contentId\":\"plex:6\",\"title\":\"Next\"}]}}}"));
        assertEquals(2, s.entries.size());
        assertEquals(0, s.current);
        assertEquals("Brief", s.currentEntry().title);
    }

    @Test public void aPausedScreenSaysWhoPausedIt() throws Exception {
        ScreenSnapshot s = ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"paused\","
                + "\"currentItem\":{\"contentId\":\"plex:1\",\"title\":\"A\"},\"position\":1,"
                + "\"controls\":{\"notes\":[{\"label\":\"Paused by Phone\",\"at\":\"2026-11-26T06:37:00Z\"}]}}}"));
        assertEquals("Paused by Phone", s.statusLine("Office"));
    }

    @Test public void aStopIsHistoryOnceSomethingElseIsOn() throws Exception {
        ScreenSnapshot s = ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"paused\","
                + "\"currentItem\":{\"contentId\":\"komga:1\",\"title\":\"A magazine\"},\"position\":0,"
                + "\"controls\":{\"notes\":[{\"kind\":\"stopped\",\"label\":\"Stopped by another device\",\"at\":\"2026-11-26T06:37:00Z\"}]}}}"));
        assertEquals("", s.statusLine("Office"));
    }

    /**
     * Phone 369: "Paused from this phone" sat over the play button of the office TV's view. A remote view
     * never says "this phone": a pause from here says nothing (the play button already shows it), any other
     * names the device as PlaceLabel says it ("Paused in office").
     */
    @Test public void aPauseFromThisPhoneSaysNothingAndAnyOtherNamesTheDevice() {
        assertEquals("", ScreenSnapshot.pausedWords("Paused by Phone", "paused", "in office"));
        assertEquals("Paused in office", ScreenSnapshot.pausedWords("Paused by the TV remote", "paused", "in office"));
        assertEquals("Paused", ScreenSnapshot.pausedWords("Paused by the TV remote", "paused", ""));
        assertEquals("Shared from this phone", ScreenSnapshot.pausedWords("Shared from this phone", "replaced", "in office"));
        assertEquals("", ScreenSnapshot.pausedWords("", "paused", "in office"));
        for (String said : new String[] { ScreenSnapshot.pausedWords("Paused by Phone", "paused", "in office"),
                ScreenSnapshot.pausedWords("Paused by the TV remote", "paused", "in office") }) {
            assertFalse(said, said.contains("this phone"));
        }
    }

    /** The place comes from the screens list (short name and preposition), else the name's guess, "on". */
    @Test public void theStatusLinePlaceIsPlaceLabels() {
        assertEquals("in office", ScreenSnapshot.place("Office Screen", "Office", "in"));
        assertEquals("on den", ScreenSnapshot.place("Den TV", "", ""));
    }

    /** The player's playlist refuses a repeated id; the parser never hands it one. */
    @Test public void aRepeatedQueueItemIdIsOneEntry() throws Exception {
        ScreenSnapshot s = ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"playing\","
                + "\"currentItem\":{\"contentId\":\"plex:1\",\"queueItemId\":\"a\",\"title\":\"One\"},\"position\":0,"
                + "\"queue\":{\"currentIndex\":-1,\"items\":[{\"queueItemId\":\"a\",\"contentId\":\"plex:1\"},"
                + "{\"queueItemId\":\"a\",\"contentId\":\"plex:1\"},{\"queueItemId\":\"b\",\"contentId\":\"plex:2\"}]}}}"));
        assertEquals(2, s.entries.size());
        java.util.Set<String> ids = new java.util.HashSet<>();
        for (ScreenSnapshot.Entry e : s.entries) assertTrue(e.queueItemId, ids.add(e.queueItemId));
        // currentIndex was -1 but the current item names its entry: that one, not a copy.
        assertEquals(0, s.current);
        assertEquals("a", s.currentEntry().queueItemId);
    }

    @Test public void aBackendFailureIsAFailureNotAScreenState() throws Exception {
        ScreenSnapshot err = ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":500}"));
        assertTrue(err.failed());
        assertFalse(err.online());
        assertEquals("Home could not answer for Office", err.statusLine("Office"));
        assertTrue(ScreenSnapshot.unreachable().failed());
        assertEquals("Dayside is starting", ScreenSnapshot.unreachable("Dayside is starting").statusLine("Office"));
        assertFalse(ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":503}")).failed());
    }

    /** The office screen's session for a share started from the phone (2026-11-28): position 0 while playing, a routine origin. */
    private static final String SHARE_NOW = "{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"playing\",\"position\":0,"
            + "\"currentItem\":{\"contentId\":\"share:sd640c2fb5e34\",\"format\":\"video\",\"title\":\"A Song (Official Video) (4K Remaster)\","
            + "\"thumbnail\":\"https://home.example/api/v1/share/jobs/sd640c2fb5e34/thumbnail\",\"duration\":213,"
            + "\"contentTimeline\":{\"expectedEndSeconds\":213}},"
            + "\"queue\":{\"items\":[{\"contentId\":\"share:sd640c2fb5e34\",\"queueItemId\":\"q1\",\"title\":\"Shared video\"}],\"currentIndex\":0},"
            + "\"meta\":{\"origin\":{\"kind\":\"routine\",\"name\":\"Automation\"}},"
            + "\"config\":{\"shuffle\":false,\"repeat\":\"off\",\"volume\":40},"
            + "\"controls\":{\"notes\":[{\"kind\":\"replaced\",\"at\":\"2026-11-28T10:00:00Z\",\"label\":\"Replaced by Automation\"}]}}}";

    @Test public void aRemoteShareIsAVideoWhateverItsFormatCalledItself() throws Exception {
        ScreenSnapshot.Entry e = ScreenSnapshot.parse(new JSONObject(SHARE_NOW)).currentEntry();
        assertTrue(e.video);
        assertEquals("video", e.format);
        for (String format : new String[] { "hls_video", "dash_video" }) {
            JSONObject r = new JSONObject(SHARE_NOW);
            r.getJSONObject("snapshot").getJSONObject("currentItem").put("format", format);
            assertTrue(format, ScreenSnapshot.parse(r).currentEntry().video);
        }
        JSONObject music = new JSONObject(SHARE_NOW);
        music.getJSONObject("snapshot").getJSONObject("currentItem").put("format", "audio").put("contentId", "plex:5");
        music.getJSONObject("snapshot").getJSONObject("queue").getJSONArray("items").getJSONObject(0).put("contentId", "plex:5");
        assertFalse(ScreenSnapshot.parse(music).currentEntry().video);
    }

    @Test public void aSharedItemIsAVideoEvenWithNoFormat() throws Exception {
        JSONObject r = new JSONObject(SHARE_NOW);
        r.getJSONObject("snapshot").getJSONObject("currentItem").remove("format");
        assertTrue(ScreenSnapshot.parse(r).currentEntry().video);
    }

    @Test public void aChannelAndProviderThatTheSnapshotCarriesAreRead() throws Exception {
        JSONObject r = new JSONObject(SHARE_NOW);
        r.getJSONObject("snapshot").getJSONObject("currentItem").put("channel", "A Channel").put("provider", "youtube");
        ScreenSnapshot.Entry e = ScreenSnapshot.parse(r).currentEntry();
        assertEquals("A Channel", e.channel);
        assertEquals("youtube", e.provider);
        assertEquals("", ScreenSnapshot.parse(new JSONObject(SHARE_NOW)).currentEntry().channel);
    }

    @Test public void theReplacedNoteOfAShareReadsAsTheShareNotAnInternalName() throws Exception {
        ScreenSnapshot s = ScreenSnapshot.parse(new JSONObject(SHARE_NOW));
        assertEquals("replaced", s.noteKind);
        assertEquals("routine", s.originKind);
        assertEquals("Shared from this phone", ScreenSnapshot.noteWords(s.note, s.noteKind, s.currentEntry(), true));
        assertEquals("a share from another phone", "Shared from a phone", ScreenSnapshot.noteWords(s.note, s.noteKind, s.currentEntry(), false));
        assertEquals("with the sharer's name", "Shared from Sam\u2019s phone", ScreenSnapshot.noteWords(s.note, s.noteKind, s.currentEntry(), false, "Sam"));
        assertFalse(ScreenSnapshot.noteWords(s.note, s.noteKind, s.currentEntry(), false).contains("Automation"));
        assertEquals("another note is its own label", "Paused by Phone", ScreenSnapshot.noteWords("Paused by Phone", "paused", s.currentEntry(), true));
        ScreenSnapshot.Entry music = new ScreenSnapshot.Entry("q", "plex:5", "A song", "", 1000);
        assertEquals("a replaced note on music is left as the backend words it", "Replaced by Automation", ScreenSnapshot.noteWords("Replaced by Automation", "replaced", music, true));
    }

    @Test public void aShareOriginsNameIsRead() throws Exception {
        JSONObject r = new JSONObject(SHARE_NOW);
        r.getJSONObject("snapshot").getJSONObject("meta").put("origin", new JSONObject().put("kind", "share").put("name", "Sam"));
        ScreenSnapshot s = ScreenSnapshot.parse(r);
        assertEquals("share", s.originKind);
        assertEquals("Sam", s.originName);
        assertEquals("Shared from Sam\u2019s phone", s.noteLine(false));
        assertEquals("Shared from this phone", s.noteLine(true));
    }

    @Test public void theScreensFitAndFullscreenAreReadWhenItReportsThem() throws Exception {
        ScreenSnapshot with = ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"playing\","
                + "\"position\":1,\"config\":{\"fit\":\"zoom\",\"fullscreen\":true}}}"));
        assertEquals("zoom", with.fit);
        assertEquals(1, with.fullscreen);
        ScreenSnapshot off = ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"playing\","
                + "\"position\":1,\"config\":{\"fit\":\"stretch\",\"fullscreen\":false}}}"));
        assertEquals("an unknown fit is not said", "", off.fit);
        assertEquals(0, off.fullscreen);
        ScreenSnapshot none = ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"playing\","
                + "\"position\":1,\"config\":{}}}"));
        assertEquals("", none.fit);
        assertEquals(-1, none.fullscreen);
    }

    @Test public void theScreensPlaybackRateIsReadWhenItCarriesOne() throws Exception {
        ScreenSnapshot with = ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"playing\","
                + "\"currentItem\":{\"contentId\":\"plex:1\",\"title\":\"A\"},\"position\":1,\"config\":{\"playbackRate\":1.25}}}"));
        assertEquals(1.25f, with.rate, 0.001f);
        ScreenSnapshot without = ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"playing\","
                + "\"currentItem\":{\"contentId\":\"plex:1\",\"title\":\"A\"},\"position\":1}}"));
        assertTrue("no rate: speed is not offered", without.rate < 0);
    }

    @Test public void aLiveItemOrAnEmbedLocksTheSpeed() throws Exception {
        ScreenSnapshot live = ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"playing\","
                + "\"currentItem\":{\"contentId\":\"plex-live:x\",\"title\":\"A\",\"isLive\":true},\"position\":1,\"config\":{\"playbackRate\":1}}}"));
        assertTrue(live.rateLocked);
        ScreenSnapshot film = ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"playing\","
                + "\"currentItem\":{\"contentId\":\"plex:1\",\"title\":\"A\"},\"position\":1,\"config\":{\"playbackRate\":1}}}"));
        assertFalse(film.rateLocked);
    }

    /** The screen's current item carries its place in its series (currentItem.series): the remote says it as the phone does. */
    @Test public void theCurrentItemsSeriesBlockIsKept() throws Exception {
        ScreenSnapshot s = ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"playing\","
                + "\"currentItem\":{\"contentId\":\"plex:11\",\"title\":\"Lesson\",\"format\":\"hls_video\","
                + "\"series\":{\"title\":\"Sample Courses\",\"season\":{\"number\":5,\"title\":\"Talking With Kids\"},\"episode\":{\"number\":11,\"of\":31}}},"
                + "\"queue\":{\"items\":[{\"queueItemId\":\"q1\",\"contentId\":\"plex:11\"},{\"queueItemId\":\"q2\",\"contentId\":\"plex:12\"}],\"currentIndex\":0}}}"));
        SeriesLine line = SeriesLine.parse(s.currentEntry().series);
        assertEquals("Lesson 11 of 31 · Talking With Kids", line.line(Lexicon.of(new JSONObject("{\"unit\":\"lesson\"}"))));
        assertEquals("Sample Courses", line.title);
        assertEquals("the next item says nothing it was not told", "", s.entries.get(1).series);
    }

    @Test public void anItemsLineAndCollectionComeFromItsCredits() throws Exception {
        JSONObject snap = new JSONObject().put("state", "playing")
                .put("currentItem", new JSONObject().put("contentId", "singalong:hymn/10").put("format", "singalong")
                        .put("title", "Come Sing to the Lord").put("artist", "Hymn 10").put("album", "Hymns"));
        ScreenSnapshot parsed = ScreenSnapshot.parse(new JSONObject().put("ok", true).put("status", 200).put("snapshot", snap));
        assertEquals("Hymn 10", parsed.entries.get(0).artist);
        assertEquals("Hymns", parsed.entries.get(0).album);
    }

    private static ScreenSnapshot playing(String current, String queue) throws Exception {
        return ScreenSnapshot.parse(new JSONObject("{\"ok\":true,\"status\":200,\"snapshot\":{\"state\":\"playing\",\"currentItem\":" + current + queue + "}}"));
    }

    /** What home says an item is: the payload's block ("media"), on a queue item and on one that is in no queue. */
    @Test public void anItemSaysWhatHomeSaysItIsOnBothPaths() throws Exception {
        String block = "\"media\":" + MediaFactsTest.BLOCK;
        String row = "\"media\":{\"terms\":{\"kind\":\"music\",\"unit\":\"track\",\"ordinal\":\"Track 4 of 12\"},\"shape\":\"square\"}";
        ScreenSnapshot s = playing("{\"contentId\":\"plex:1\"," + block + "}",
                ",\"queue\":{\"currentIndex\":0,\"items\":[{\"queueItemId\":\"q1\",\"contentId\":\"plex:1\"},{\"queueItemId\":\"q2\",\"contentId\":\"plex:2\"," + row + "}]}");
        assertEquals("Track 3 of 12", s.currentEntry().media.words().place);
        assertEquals("Ada Quill", s.currentEntry().media.relations().personLine());
        assertEquals("Track 4 of 12", s.entries.get(1).media.words().place);
        assertEquals("square", s.entries.get(1).media.shape());
        assertEquals("this album", playing("{\"contentId\":\"plex:1\"," + block + "}", "").currentEntry().media.words().thisCollection());
        // A screen that says it on its queue item alone.
        assertTrue(playing("{\"contentId\":\"plex:1\"}", ",\"queue\":{\"currentIndex\":0,\"items\":[{\"queueItemId\":\"q1\",\"contentId\":\"plex:1\"," + block + "}]}")
                .currentEntry().media.hasWords());
    }

    @Test public void anItemHomeSaidNothingOfHasNoWords() throws Exception {
        for (String media : new String[] { "", ",\"media\":null", ",\"media\":\"x\"", ",\"media\":[]", ",\"media\":{}" }) {
            assertSame(media, MediaFacts.NONE, playing("{\"contentId\":\"plex:1\"" + media + "}", "").currentEntry().media);
        }
    }

    /** The numbers beside volumeKnown and positionKnown false stand in for what was not read (reported.mjs). */
    @Test public void aStandInNumberIsNeitherAVolumeNorAPlace() throws Exception {
        ScreenSnapshot s = ScreenSnapshot.parse(new JSONObject(LIVE.replace("\"position\":7.5", "\"position\":0,\"positionKnown\":false")
                .replace("\"volume\":100", "\"volume\":50,\"volumeKnown\":false")));
        assertEquals(-1, s.volume);
        assertFalse(s.positionGiven);
        ScreenSnapshot read = ScreenSnapshot.parse(new JSONObject(LIVE.replace("\"position\":7.5", "\"position\":0,\"positionKnown\":true")
                .replace("\"volume\":100", "\"volume\":50,\"volumeKnown\":true")));
        assertEquals(50, read.volume);
        assertTrue(read.positionGiven);
    }

    @Test public void aPlaceSaidAfterNoneIsNews() throws Exception {
        String stamped = LIVE.replace("\"position\":7.5", "\"position\":0,\"meta\":{\"updatedAt\":\"t1\"}");
        ScreenSnapshot unread = ScreenSnapshot.parse(new JSONObject(stamped.replace("\"position\":0", "\"position\":0,\"positionKnown\":false")));
        ScreenSnapshot read = ScreenSnapshot.parse(new JSONObject(stamped));
        assertTrue(ScreenSnapshot.sameReport(read, read));
        assertFalse(ScreenSnapshot.sameReport(unread, read));
    }
}
