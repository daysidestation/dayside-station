package dev.daysidestation.dayside.cap.quickinput.shell;

import static org.junit.Assert.*;

import org.junit.Test;

import java.nio.charset.StandardCharsets;

public class ShareActivityTest {
    @Test public void takesTheSharedTextOrElseTheSubject() {
        assertEquals("Look https://example.com/v", ShareActivity.sharedText("Look https://example.com/v", "Title"));
        assertEquals("Title https://example.com/v", ShareActivity.sharedText("  ", "Title https://example.com/v"));
    }

    @Test public void nothingSharedIsNothingToSend() {
        assertNull(ShareActivity.sharedText(null, null));
        assertNull(ShareActivity.sharedText(" \n ", ""));
    }

    @Test public void keepsTheStartOfTextOverTheIntakesLimit() {
        StringBuilder big = new StringBuilder("https://example.com/v ");
        while (big.length() < 40_000) big.append("word ");
        String kept = ShareActivity.sharedText(big.toString(), null);
        assertNotNull(kept);
        assertTrue(kept.startsWith("https://example.com/v"));
        assertTrue(kept.getBytes(StandardCharsets.UTF_8).length <= TextDraft.MAX_BYTES);
    }

    @Test public void previewsTheFirstLineShort() {
        assertEquals("A title", ShareActivity.preview("A title\nhttps://example.com/v"));
        StringBuilder longLine = new StringBuilder();
        while (longLine.length() < 200) longLine.append('x');
        assertEquals(80, ShareActivity.preview(longLine.toString()).length());
    }

    private static final String LIVE = "{\"ok\":true,\"source\":\"live\",\"destinations\":["
            + "{\"id\":\"phone\",\"target\":\"phone\",\"label\":\"This phone\",\"type\":\"\",\"group\":\"phone\",\"preselected\":false},"
            + "{\"id\":\"share-screen-a\",\"target\":\"screen-a\",\"label\":\"Screen A\",\"type\":\"shield-tv\",\"group\":\"available\",\"preselected\":false},"
            + "{\"id\":\"share-screen-b\",\"target\":\"screen-b\",\"label\":\"Screen B\",\"type\":\"shield-tv\",\"group\":\"available\",\"preselected\":true},"
            + "{\"id\":\"share-screen-c\",\"target\":\"screen-c\",\"label\":\"Screen C\",\"type\":\"\",\"group\":\"off\",\"preselected\":false}]}";

    @Test public void theLiveListKeepsEveryDestinationWithItsGroupAndPreselection() {
        java.util.List<ShareActivity.Target> all = ShareActivity.destinations(LIVE);
        assertEquals(4, all.size());
        assertEquals(ShareActivity.Group.PHONE, all.get(0).group);
        assertEquals(ShareActivity.Group.OFF, all.get(3).group);
        assertTrue(all.get(2).preselected);
        assertFalse(all.get(1).preselected);
        assertEquals("shield-tv", all.get(1).type);
    }

    @Test public void everyDestinationIsOfferedThePhoneFirstAndThePreselectedOneChosenByTheState() {
        java.util.List<ShareActivity.Target> offered = ShareActivity.destinations(LIVE);
        assertEquals("phone", offered.get(0).id);
        assertEquals("share-screen-c", offered.get(3).id);
        ShareSheetState s = new ShareSheetState(() -> 0, 3500);
        s.destinationsLoaded(offered, "live");
        assertEquals("share-screen-b", s.chosen().id);
    }

    @Test public void theFirstVersionsAnswerIsStillRead() {
        java.util.List<ShareActivity.Target> old = ShareActivity.destinations(
                "{\"ok\":true,\"targets\":[{\"id\":\"share-office-tv\",\"label\":\"Office\"},{\"id\":\"share\",\"label\":\"Share\"}]}");
        assertEquals(2, old.size());
        assertEquals("share-office-tv", old.get(0).id);
        assertEquals(ShareActivity.Group.AVAILABLE, old.get(0).group);
    }

    @Test public void theAnswersSourceIsRead() {
        assertEquals("live", ShareActivity.sourceOf(LIVE));
        assertEquals("cache", ShareActivity.sourceOf("{\"ok\":true,\"source\":\"cache\",\"destinations\":[]}"));
        assertEquals("the first version had no source: take it as kept", "cache", ShareActivity.sourceOf("{\"ok\":true,\"targets\":[]}"));
    }

    @Test public void theOffCountIsTheOffRows() {
        assertEquals(1, ShareActivity.offCount(ShareActivity.destinations(LIVE)));
    }

    @Test public void thePrimaryActionNamesWhereItPlays() {
        assertEquals("Play on Screen A", ShareActivity.playLabel(new ShareActivity.Target("share-screen-a", "Screen A")));
        assertEquals("Play on this phone", ShareActivity.playLabel(new ShareActivity.Target("phone", "This phone", ShareActivity.Group.PHONE, "", false)));
    }

    /** The device file's default share line is the default screen: never "Play on Share". */
    @Test public void theDefaultScreenIsNotCalledShare() {
        assertEquals("Play on the default screen", ShareActivity.playLabel(new ShareActivity.Target("share", "Default screen", ShareActivity.Group.AVAILABLE, "", true)));
        assertEquals("Play on the default screen", ShareActivity.playLabel(new ShareActivity.Target("share", "Share", ShareActivity.Group.AVAILABLE, "", true)));
        assertEquals("Default screen", ShareActivity.fallbackList().get(1).label);
    }

    @Test public void aLengthReadsAsAClock() {
        assertEquals("0:09", ShareActivity.duration(9));
        assertEquals("12:34", ShareActivity.duration(754));
        assertEquals("1:02:03", ShareActivity.duration(3723));
        assertEquals("", ShareActivity.duration(-1));
        assertEquals("", ShareActivity.duration(0));
    }

    @Test public void aFailureIsPlainWords() {
        assertEquals("That link is too old to play", ShareActivity.failureWords("stale"));
        assertEquals("That isn\u2019t a video link", ShareActivity.failureWords("no_video"));
        assertEquals("That isn\u2019t a video link", ShareActivity.failureWords("unusable"));
        assertEquals("This phone isn\u2019t supported by the server yet", ShareActivity.failureWords("phone_unsupported"));
        assertEquals("This phone needs a connection to play it", ShareActivity.failureWords("needs_connection"));
        assertEquals("Couldn\u2019t send that. Try again.", ShareActivity.failureWords("surprise"));
        assertFalse(ShareActivity.failureWords("stale").contains("Dayside"));
    }

    @Test public void theSecondLineOfThePreviewIsChannelAndLength() {
        assertEquals("A channel \u00b7 12:34", ShareActivity.byline("A channel", 754));
        assertEquals("A channel", ShareActivity.byline("A channel", -1));
        assertEquals("12:34", ShareActivity.byline(null, 754));
        assertEquals("", ShareActivity.byline(null, -1));
    }

    @Test public void aRefusalOrGarbageIsNoDestination() {
        assertTrue(ShareActivity.destinations("{\"ok\":false,\"error\":\"account_unavailable\"}").isEmpty());
        assertTrue(ShareActivity.destinations("nope").isEmpty());
        assertTrue(ShareActivity.destinations("{\"ok\":true,\"destinations\":[{\"id\":\"BAD ID\",\"label\":\"x\",\"group\":\"available\"}]}").isEmpty());
    }

    @Test public void aPictureOfTwelveMillionPixelsOrMoreIsRefused() {
        assertFalse(ShareActivity.thumbnailTooBig(1280, 720));
        assertFalse(ShareActivity.thumbnailTooBig(3000, 4000));
        assertTrue("a thin tall one is as big as a wide one", ShareActivity.thumbnailTooBig(480, 40_000));
        assertTrue(ShareActivity.thumbnailTooBig(4000, 3001));
        assertTrue("a picture that did not decode has no size", ShareActivity.thumbnailTooBig(0, 0));
        assertTrue(ShareActivity.thumbnailTooBig(-1, 100));
    }

    @Test public void aTallPictureIsSampledByItsHeightToo() {
        assertEquals(1, ShareActivity.thumbnailSample(480, 270));
        assertEquals(2, ShareActivity.thumbnailSample(960, 540));
        assertEquals("a tall one is sampled down by its height", 4, ShareActivity.thumbnailSample(200, 2000));
    }

    /** What the phone hands the Now playing of a share: the channel, and the provider after it. */
    @Test public void theHandoffsBylineIsChannelThenProvider() {
        assertEquals("A Channel \u00b7 YouTube", ShareActivity.handoffChannel("A Channel", "youtube"));
        assertEquals("YouTube", ShareActivity.handoffChannel("", "youtube"));
        assertEquals("A Channel", ShareActivity.handoffChannel("A Channel", null));
        assertEquals("", ShareActivity.handoffChannel(null, null));
    }

    @Test public void theSharesActivityLabelIsHomePlayAndItsHeaderTheQuestion() throws Exception {
        String manifest = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get("src/main/AndroidManifest.xml")), java.nio.charset.StandardCharsets.UTF_8);
        int at = manifest.indexOf("shell.ShareActivity\"");
        String tag = manifest.substring(at, manifest.indexOf(">", at));
        assertTrue(tag, tag.contains("android:label=\"@string/share_target_label\""));
        assertFalse(tag.contains("appLabel"));
        String strings = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get("src/main/res/values/share_strings.xml")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue("the second line of the share sheet", strings.contains("name=\"share_target_label\">HomePlay<"));
        assertTrue("the header inside the sheet is the question", strings.contains("name=\"share_header\">Play on\u2026<"));
        assertFalse(strings.toLowerCase().contains("dayside"));
    }

    @Test public void theHandoffCoverIsThePreviewsThenTheLinksOwnThenNone() {
        ShareAnswers.Preview p = new ShareAnswers.Preview("T", "C", "https://h/p.jpg", 10);
        assertEquals("https://h/p.jpg", ShareActivity.Finish.cover(p, "https://youtu.be/dQw4w9WgXcQ"));
        assertEquals("https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg", ShareActivity.Finish.cover(null, "https://youtu.be/dQw4w9WgXcQ"));
        assertEquals("a preview with no picture falls to the link", "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg",
                ShareActivity.Finish.cover(new ShareAnswers.Preview("T", null, null, -1), "https://youtu.be/dQw4w9WgXcQ"));
        assertNull(ShareActivity.Finish.cover(null, "https://example.com/x"));
    }

    @Test public void meetingNeedsConfirmationEvenFromShortcutAndCannotRepeatAcrossRotation() throws Exception {
        String link = "https://zoom.us/j/123456789?pwd=synthetic";
        ShareSheetState.Meeting meeting = ShareActivity.meeting(new String(new char[40000]).replace('\0','a') + " " + link, null);
        java.util.List<String> operations = new java.util.ArrayList<>();
        ShareSheetState.Meeting.Port port = request -> {
            operations.add(request.getString("op"));
            if ("meeting-targets".equals(request.getString("op"))) {
                assertFalse(request.toString().contains("pwd="));
                return LIVE.replace("screen-b\",\"label", "screen-b\",\"deviceId\":\"tv\",\"label");
            }
            assertEquals(link, request.getString("url"));
            assertEquals("tv", request.getString("deviceId"));
            java.util.UUID.fromString(request.getString("dispatchId"));
            throw new java.io.IOException(link);
        };
        meeting.load("owner", "send:share-missing", port).run();
        assertNull(meeting.state.chosen());
        assertFalse(meeting.begin("owner"));
        assertTrue(meeting.state.choose("share-screen-b"));
        java.util.List<Runnable> work = new java.util.ArrayList<>();
        assertTrue(meeting.submit("owner", port, work::add));
        java.util.concurrent.CompletableFuture<Void> pending = meeting.pending;
        assertFalse(meeting.submit("owner", port, work::add));
        assertSame(pending, meeting.pending);
        assertEquals(1, work.size());
        work.get(0).run();
        pending.get();
        assertEquals(java.util.Arrays.asList("meeting-targets", "meeting-join"), operations);
        assertEquals("Couldn’t confirm Zoom opened", meeting.message);
        assertFalse(meeting.begin("owner"));
    }

    @Test public void meetingStopsOnChangedOwnerOrUnsupportedInput() {
        ShareSheetState.Meeting meeting = ShareActivity.meeting(null, "https://zoom.us/w/123456789");
        meeting.load("owner", null, request -> LIVE.replace("screen-b\",\"label", "screen-b\",\"deviceId\":\"tv\",\"label")).run();
        assertFalse(meeting.begin("other"));
        assertFalse(meeting.begin("owner"));
        assertNotNull(ShareActivity.meeting("https://zoom.us/my/example", null).message);
        assertNull(ShareActivity.meeting("https://youtu.be/example", null));
        assertTrue(ShareSheetState.Meeting.feedback("conflict", false, "TV").contains("conflict"));
    }

    @Test public void dismissedMeetingIgnoresLateSuccessAndDoesNotRememberRoom() {
        ShareSheetState.Meeting meeting = ShareActivity.meeting("https://zoom.us/j/123456789", null);
        meeting.load("owner", null, request -> LIVE.replace("screen-b\",\"label", "screen-b\",\"deviceId\":\"tv\",\"label")).run();
        assertTrue(meeting.begin("owner"));
        meeting.dispatch(request -> {
            assertEquals("meeting-join", request.getString("op"));
            meeting.dismiss();
            return "{\"ok\":true,\"status\":\"launched\",\"observedInFront\":true}";
        });
        assertNull(meeting.message);
        assertEquals("Launch sent to TV", ShareSheetState.Meeting.feedback("launched", false, "TV"));
        assertEquals("Zoom opened on TV", ShareSheetState.Meeting.feedback("launched", true, "TV"));
    }

    @Test public void rotationDuringDiscoveryCannotRebindTheInvitation() {
        ShareSheetState.Meeting retained = ShareActivity.meeting("https://zoom.us/j/123456789", null);
        Runnable late = retained.load("first", null, request -> {
            // Recreation starts a new load before this call returns.
            retained.load("second", null, unexpected -> {
                fail("New owner must not receive the first owner’s discovery");
                return "{}";
            }).run();
            return LIVE.replace("screen-b\",\"label", "screen-b\",\"deviceId\":\"tv\",\"label");
        });
        late.run();
        assertEquals("first", retained.owner);
        assertEquals("Account changed. Share again.", retained.message);
        assertNull(retained.state.chosen());
        assertFalse(retained.begin("second"));
        assertFalse(retained.begin("first"));
    }
}
