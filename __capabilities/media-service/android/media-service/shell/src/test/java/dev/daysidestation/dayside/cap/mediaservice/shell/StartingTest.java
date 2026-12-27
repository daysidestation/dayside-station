package dev.daysidestation.dayside.cap.mediaservice.shell;

import androidx.media3.common.Player;

import org.junit.Test;

import static org.junit.Assert.*;

public class StartingTest {
    @org.junit.Before public void forgetAnswers() { Starting.clearForTests(); }

    @Test public void startingThenSlowThenFailedWithRetryOnThisPhone() {
        Starting s = new Starting("local", "c:plex:1", "The Book", "The Author", "", 1_000);
        assertEquals(Starting.Phase.STARTING, s.phase(1_000));
        assertEquals("Starting…", s.line(1_000, ""));
        assertFalse(s.retryable(1_000));
        assertEquals(Starting.Phase.SLOW, s.phase(1_000 + Starting.SLOW_MS));
        assertEquals("Still starting… home is slow", s.line(1_000 + Starting.SLOW_MS, ""));
        assertEquals(Starting.Phase.FAILED, s.phase(1_000 + Starting.GIVE_UP_MS));
        assertTrue(s.retryable(1_000 + Starting.GIVE_UP_MS));
        assertEquals("Couldn't start The Book · tap to try again", s.failedLine(""));
    }

    @Test public void aRefusalFailsAtOnce() {
        Starting s = new Starting("local", "c:plex:1", "The Book", null, null, 0);
        s.fail();
        assertEquals(Starting.Phase.FAILED, s.phase(1));
        assertEquals("", s.subtitle);
    }

    /** 2026-12-11: the error at 2060 ms was repaired (a fresh stream session) and the sound began 160 ms later. */
    @Test public void aPlayerErrorTheServiceRepairsNeverFailsTheStart() {
        Starting s = new Starting("local", "p:plex:9|plex:8", "Remedy", "", "", 0);
        assertTrue("newly seen: the caller draws again when the grace ends", s.playerError(true, 2_060));
        assertFalse("already standing", s.playerError(true, 2_100));
        assertEquals(Starting.Phase.STARTING, s.phase(2_220));
        assertFalse(s.playerError(false, 2_220));
        // Long after the grace would have ended: the cleared error is forgotten.
        assertNotEquals(Starting.Phase.FAILED, s.phase(2_060 + Starting.ERROR_GRACE_MS + 1_000));
    }

    @Test public void aPlayerErrorThatStandsFailsTheStartAfterTheGrace() {
        Starting s = new Starting("local", "c:plex:1", "The Book", "", "", 0);
        s.playerError(true, 1_000);
        assertEquals(Starting.Phase.STARTING, s.phase(1_000 + Starting.ERROR_GRACE_MS - 1));
        assertEquals(Starting.Phase.FAILED, s.phase(1_000 + Starting.ERROR_GRACE_MS));
        assertTrue(s.retryable(1_000 + Starting.ERROR_GRACE_MS));
        // A second error after one cleared starts its own grace.
        Starting t = new Starting("local", "c:plex:1", "The Book", "", "", 0);
        t.playerError(true, 1_000);
        t.playerError(false, 2_000);
        t.playerError(true, 5_000);
        assertNotEquals(Starting.Phase.FAILED, t.phase(1_000 + Starting.ERROR_GRACE_MS));
        assertEquals(Starting.Phase.FAILED, t.phase(5_000 + Starting.ERROR_GRACE_MS));
    }

    @Test public void theGraceNeverOutlastsTheBudget() {
        Starting s = new Starting("local", "c:plex:1", "The Book", "", "", 0);
        s.playerError(true, Starting.GIVE_UP_MS - 100);
        assertEquals(Starting.Phase.FAILED, s.phase(Starting.GIVE_UP_MS));
    }

    /** 2026-12-11 21:45: a spoken series' track drew music's frame first; the tap's page kind sets the face (EXTRA_LONG). */
    @Test public void aSeriesPagesTapDrawsTheSpokenFaceFromTheFirstFrame() {
        assertTrue(MediaKind.spoken("series"));
        Starting s = new Starting("local", "p:plex:9|plex:8", "Remedy", "", "", 0);
        s.faceKnown = true;
        s.longForm = MediaKind.spoken("series");
        assertTrue(s.longFace());
        assertEquals("spoken", MediaKind.faceOf(false, false, s.longFace()));
    }

    @Test public void aScreenNamesItselfAndANoIdStartCannotRetry() {
        Starting s = new Starting("office-tv", "", "Morning", "", "", 0);
        assertEquals("Starting on Office…", s.line(0, "Office"));
        assertEquals("Office didn't start Morning", s.failedLine("Office"));
        assertEquals("Couldn't start Morning", s.failedLine(""));
        assertFalse(s.retryable(Starting.GIVE_UP_MS));
    }

    @org.junit.Test public void aRefusedStartSaysWhy() {
        org.junit.Assert.assertEquals("home isn't answering", Starting.whyWords("unreachable", true));
        org.junit.Assert.assertEquals("offline", Starting.whyWords("unreachable", false));
        org.junit.Assert.assertEquals("home does not have it", Starting.whyWords("not_found", true));
        assertEquals("home didn't return the item", Starting.whyWords("backend_refused", true));
        org.junit.Assert.assertEquals("", Starting.whyWords("", true));
    }

    private static PlayFailure startFailure(int status, String answer, String host) throws Exception {
        String json = new org.json.JSONObject().put("ok", false).put("error", "backend_refused")
                .put("reason", status == 401 || status == 403 ? "refused" : "home-error")
                .put("status", status).put("answer", answer).put("host", host).toString();
        try { TrackAnswer.parse(json); throw new AssertionError("failed play accepted"); }
        catch (BrowseAnswer.Failed failure) { return PlayFailure.from(failure); }
    }

    @Test public void onlyAnAccessAnswerCanSayAccessWasDenied() throws Exception {
        assertEquals("401 · Sign-in required · station.example", startFailure(401, "api", "station.example").line(true, false));
        assertEquals("403 · Access denied · station.example", startFailure(403, "api", "station.example").line(true, false));
        assertEquals("403 · Check VPN · station.example", startFailure(403, "other", "station.example").line(true, false));
        assertEquals("429 · Too many requests · station.example", startFailure(429, "api", "station.example").line(true, false));
        for (int code : new int[]{500, 502}) {
            assertEquals(code + " · Service error · station.example", startFailure(code, "api", "station.example").line(true, false));
        }
        PlayFailure lost = PlayFailure.from(new BrowseAnswer.Failed("unreachable", "unreachable"));
        assertEquals("Offline", lost.line(false, false));
        assertEquals("Can't reach home", lost.line(true, false));
    }

    @Test public void theFailedStartKeepsItsOwnDetailOutOfOtherStartsAndTelemetry() throws Exception {
        PlayFailure fail = startFailure(403, "other", "station.example");
        Starting.noteFailure(871, fail);
        Starting s = Starting.bare("local", "p:plex:34", 700);
        s.fail(871, "backend_refused", true);
        assertEquals("403 · Check VPN · Retry · station.example", s.failedLine(""));
        s.fail(873, "backend_refused", true);
        assertFalse(s.failedLine("").contains("station.example"));
        String log = java.util.Arrays.toString(fail.fields(true));
        assertTrue(log, log.contains("403") && log.contains("other"));
        assertFalse(log, log.contains("station.example"));
        for (String secret : new String[]{"user@station.example", "station.example/private", "station.example?token", "host\nline"}) {
            assertFalse(startFailure(403, "other", secret).line(true, false).contains(secret));
        }
    }

    @Test public void aLongTitleCannotPushTheRecoveryActionOffTheStatusLine() throws Exception {
        PlayFailure detail = startFailure(429, "api", "station.example");
        Starting.noteFailure(900, detail);
        Starting s = new Starting("local", "p:plex:99", "A song with a very long name that no phone can show", "", "", 740);
        s.fail(900, "backend_refused", true);
        assertEquals("429 · Too many requests · Retry · station.example", s.failedLine(""));
        assertFalse(s.failedLine("").contains(s.title));
        assertTrue(s.retryable(901));
    }

    @Test public void aNewPayloadCannotWriteFreeTextIntoTheLogOrSession() throws Exception {
        PlayFailure bad = PlayFailure.from(new BrowseAnswer.Failed("private field", "private reason"));
        assertEquals("", bad.code);
        assertFalse(java.util.Arrays.toString(bad.fields(true)).contains("private"));
        assertFalse(PlayFailure.from(new BrowseAnswer.Failed("backend_refused", "home-error")).line(true, false).contains("refused"));
    }

    @Test public void whileStartingTheOldItemIsNeverShown() {
        Starting s = new Starting("local", "c:plex:2", "X", "by X", "artX", 0);
        assertTrue(s.suppresses("p:plex:1"));          // Y, the previous item
        assertFalse(s.suppresses("p:plex:2|c:plex:2")); // X's own item
        assertTrue(s.suppresses("plex:1"));
        assertFalse(s.suppresses("plex:2"));
    }

    @Test public void aStartWithNoTitleStillSuppresses() {
        Starting s = Starting.bare("local", "c:plex:2", 0); // tapped from somewhere with no title
        assertEquals("Starting…", s.line(0, ""));
        assertTrue(s.suppresses("p:plex:1"));
    }

    @Test public void aTappedTrackIsItselfNotAnotherTrackOfItsAlbum() {
        Starting s = new Starting("local", "p:plex:20|plex:9", "Track 3", "", "", 0);
        assertFalse(s.suppresses("plex:20"));
        assertTrue("track 1 of the same album is not the tapped track", s.suppresses("plex:21|plex:9"));
    }

    @Test public void thePreviousItemPlayingOnIsNeverTheNewOne() {
        Starting s = new Starting("local", "p:plex:20|plex:9", "Track 3", "", "", 0);
        s.notePrevious("plex:1", 0);
        // Still Y: playing for a while, even a change event, never counts.
        assertFalse(s.landed("plex:1", "", false, true, false, true));
        // Our own request, not the item yet.
        assertFalse(s.landed("p:plex:20|plex:9", "", true, true, true, true));
        // X itself: at once.
        assertTrue(s.landed("plex:20", "plex:9", false, false, false, false));
        // A first track of a tapped playlist (unknown id), after a change: landed.
        Starting list = new Starting("local", "c:plex:50", "Mix", "", "", 0);
        list.notePrevious("plex:1", 0);
        assertTrue(list.landed("plex:77", "plex:50", false, false, false, false));
        assertTrue(list.landed("plex:77", "", false, true, false, false));
        assertFalse(list.landed("plex:1", "", false, true, true, true));
    }

    @Test public void thePreviousItemIsTheFirstOneSeen() {
        Starting s = Starting.bare("local", "c:plex:2", 0);
        s.notePrevious("plex:1", 0);
        s.notePrevious("plex:2", 0);
        assertEquals("plex:1", s.previous);
    }

    @Test public void anItemFirstSeenAfterTheTapIsNotThePreviousOne() {
        // A kept album resolves at once: the player has X before Now playing's controller connects.
        Starting s = new Starting("local", "c:plex:50", "Mix", "", "", 1_000);
        s.notePrevious("plex:77", 1_200);
        assertNull(s.previous);
        assertTrue("playing a while is enough", s.landed("plex:77", "", false, false, false, true));
        Starting fromNote = new Starting("local", "", "Mix", "", "", 1_000);
        fromNote.notePrevious("plex:77", 1_200);
        assertTrue(fromNote.landed("plex:77", "", false, false, true, true));
    }

    @Test public void thePreviousItemPassedAtTheTapIsNeverLanded() {
        Starting s = new Starting("local", "c:plex:50", "Mix", "", "", 1_000);
        s.previousAtTap("p:plex:9");
        s.notePrevious("plex:77", 0); // the tap's answer wins
        assertEquals("plex:9", s.previous);
        assertFalse(s.landed("plex:9", "", false, true, true, true));
        assertTrue(s.landed("plex:77", "", false, false, false, true));
        Starting nothing = new Starting("local", "c:plex:50", "Mix", "", "", 1_000);
        nothing.previousAtTap("");
        assertEquals("nothing was playing at the tap", "", nothing.previous);
        assertTrue(nothing.landed("plex:77", "", false, false, false, true));
    }

    private static dev.daysidestation.dayside.shellkit.NowPlayingNote.Entry note(String id, boolean starting) {
        return new dev.daysidestation.dayside.shellkit.NowPlayingNote.Entry("local", "This phone", "Y", "", "", true, false, 0, -1, 0,
                null, starting, "", id);
    }

    @Test public void theTappingScreenSaysWhatPlayedAtTheTap() {
        // Its own connected controller first; a request still resolving is not an item.
        assertEquals("plex:9", Starting.previousAt(true, "plex:9", note("plex:1", false)));
        assertNull("a request still resolving: not known", Starting.previousAt(true, "c:plex:4", null));
        assertEquals("", Starting.previousAt(true, null, note("plex:1", false)));
        // Not connected yet: the mini player's last report, made before the tap.
        assertEquals("plex:1", Starting.previousAt(false, null, note("plex:1", false)));
        assertEquals("nothing loaded", "", Starting.previousAt(false, null, null));
        // Another start in flight, or a report with no id: not known.
        assertNull(Starting.previousAt(false, null, note("", true)));
        assertNull(Starting.previousAt(false, null, note("", false)));
    }

    @Test public void ofReadsThePreviousExtraAsFromPassesIt() {
        // Starting.from(Intent) reads its extras into Starting.of (Android's Intent is not available to JVM tests).
        Starting s = Starting.of("local", 1_000, "c:plex:50", "Mix", "", "", /*play*/ false, /*longForm*/ false, "p:plex:9");
        assertEquals("plex:9", s.previous);
        assertFalse(s.landed("plex:9", "", false, true, true, true));
        Starting none = Starting.of("local", 1_000, "c:plex:50", "Mix", "", "", /*play*/ false, /*longForm*/ false, "");
        assertEquals("", none.previous);
        Starting absent = Starting.of("local", 1_000, "c:plex:50", "Mix", "", "", /*play*/ false, /*longForm*/ false, null);
        assertNull("no extra: not known", absent.previous);
        assertNull("nothing to show", Starting.of("local", 0, null, "  ", null, null, /*play*/ false, /*longForm*/ false, null));
        assertTrue(Starting.of("local", 0, "c:plex:1", "Book", "", "", /*play*/ true, /*longForm*/ true, null).longForm);
    }

    @Test public void withNoPreviousFromTheTapTheMiniPlayersReportIsIt() {
        // A launcher that sets no starting.previous: the bar's report, read before the start replaced it.
        Starting s = new Starting("local", "c:plex:50", "Mix", "", "", 1_000);
        s.previousFromNote(note("plex:1", false));
        assertEquals("plex:1", s.previous);
        // The old track still plays at 2 s (a slow resolve): not landed.
        assertFalse(s.landed("plex:1", "", false, false, false, true));
        assertTrue(s.landed("plex:77", "", false, false, false, true));
        // A start already showing on the bar: not known, so the timestamp rule stands.
        Starting t = new Starting("local", "c:plex:50", "Mix", "", "", 1_000);
        t.previousFromNote(note("", true));
        assertNull(t.previous);
        // The tap's own answer is never replaced.
        Starting u = new Starting("local", "c:plex:50", "Mix", "", "", 1_000);
        u.previousAtTap("plex:9");
        u.previousFromNote(note("plex:1", false));
        assertEquals("plex:9", u.previous);
    }

    @Test public void reTappingThePlayingAlbumLandsOnceThePlayerReloadedIt() {
        Starting s = new Starting("local", "c:plex:50", "The Album", "", "", 1_000);
        s.previousAtTap("plex:77"); // its track was playing, and the player reloads that same track
        assertFalse("not answered yet", s.landed("plex:77", "", false, true, true, true, s.reloadedSinceAnswer(1_100)));
        Starting.answered("c:plex:50", 1_200);
        assertFalse("seen before the answer", s.landed("plex:77", "", false, true, true, true, s.reloadedSinceAnswer(1_150)));
        assertTrue("seen after it", s.landed("plex:77", "", false, true, false, false, s.reloadedSinceAnswer(1_250)));
        assertFalse("never our own request", s.landed("c:plex:50", "", true, true, false, false, s.reloadedSinceAnswer(1_250)));
    }

    @Test public void aStartWithNoIdOrOnAScreenIsNeverReloadedByAnAnswer() {
        Starting.answered("", 1_200);
        Starting noId = new Starting("local", "", "Mix", "", "", 1_000); // a start from the bar, known by title only
        assertFalse(noId.reloadedSinceAnswer(1_250));
        Starting.answered("c:plex:50", 1_200);
        Starting screen = new Starting("office-tv", "c:plex:50", "The Album", "", "", 1_000);
        assertFalse("this phone's answer is not a screen's", screen.reloadedSinceAnswer(1_250));
    }

    @Test public void theAnswerToATapCountsOnlyForThatTapAndAfterIt() {
        Starting.answered("c:plex:50", 1_200);
        Starting s = new Starting("local", "c:plex:50", "The Album", "", "", 1_000);
        assertTrue("seen after the answer", s.reloadedSinceAnswer(1_250));
        assertFalse("seen before it", s.reloadedSinceAnswer(1_100));
        Starting other = new Starting("local", "c:plex:60", "Another", "", "", 1_000);
        assertFalse(other.reloadedSinceAnswer(1_250));
        Starting later = new Starting("local", "c:plex:50", "The Album", "", "", 1_300);
        assertFalse("an answer to an earlier tap", later.reloadedSinceAnswer(1_400));
    }

    // ── a share's start ──────────────────────────────────────────────────────────

    @Test public void aPlaylistShareLandsOnAnyOfItsItems() {
        // The start is the playlist; the screen holds an item of it. Exact match only, it never landed (48 s, live).
        Starting s = Starting.share("office-tv", 5_000, "p:share:pl-0a1b2c3d", "A list", "", "");
        assertFalse(s.suppresses("share:pl-0a1b2c3d:0"));
        assertFalse(s.suppresses("share:pl-0a1b2c3d:12"));
        assertTrue("another playlist's item", s.suppresses("share:pl-ffffffff:0"));
        assertTrue("a prefix that is not an item", s.suppresses("share:pl-0a1b2c3d0"));
        assertTrue(s.landed("share:pl-0a1b2c3d:0", "", false, false, false, false));
    }

    @Test public void aShareStartCarriesTheVideoAndItsLiveLine() {
        Starting s = Starting.share("local", 5_000, "p:share:s0123456789ab", "A clip", "A channel", "https://x.example/t.jpg");
        assertTrue(s.isShare());
        assertEquals("A clip", s.title);
        assertEquals("the channel is the by-line", "A channel", s.subtitle);
        assertEquals("share:s0123456789ab", s.tappedId());
        assertEquals("Starting…", s.line(5_000, ""));
        s.live("Fetching 40%");
        assertEquals("Fetching 40%", s.line(5_000, ""));
        assertEquals("Fetching 40%", s.line(5_000, "Office"));
    }

    @Test public void aShareStartIsNeverGivenUpOnByTheClock() {
        Starting s = Starting.share("local", 0, "p:share:s0123456789ab", "A clip", "", "");
        assertEquals("a long fetch is not a slow start", Starting.Phase.STARTING, s.phase(30 * 60_000L));
        s.fail();
        assertEquals(Starting.Phase.FAILED, s.phase(1));
    }

    @Test public void aShareStartLandsWhenThePlayerHoldsThatShare() {
        Starting s = Starting.share("local", 0, "p:share:s0123456789ab", "A clip", "", "");
        s.previousAtTap("plex:5");
        assertFalse("the previous item is not it", s.landed("plex:5", "", false, false, false, true));
        assertTrue(s.landed("share:s0123456789ab", "", false, false, false, false));
    }

    @Test public void aFailedShareStartKeepsTheWordsAndNeverRetriesAsAPlayRequest() {
        Starting s = Starting.share("local", 0, "p:share:s0123456789ab", "A clip", "", "");
        s.shareFailed("That didn't play", ShareWords.Actions.RETRY_OR_MOVE);
        assertTrue(s.shareFailed());
        assertEquals("That didn't play", s.shareWords());
        assertEquals(ShareWords.Actions.RETRY_OR_MOVE, s.shareActions());
        assertEquals("A clip", s.title);
        assertNotEquals("a share failure is not the player's failed phase", Starting.Phase.FAILED, s.phase(1));
    }

    /** The Play tab (another capability) sets these by name: the names are a contract, and the decisions behind them are pure. */
    @Test public void theVideoAndPlaceExtrasAreTheNamesTheHomeTabSets() {
        assertEquals("starting.video", Starting.EXTRA_VIDEO);
        assertEquals("starting.at", Starting.EXTRA_AT);
        assertEquals("starting.play", Starting.EXTRA_PLAY);
    }

    /** The NFC tag admin screen (shell-kit's NowPlayingStart) starts a play with these names: they are Now playing's own. */
    @Test public void theNowPlayingStartKeysAreNowPlayingsOwn() {
        assertEquals(NowPlayingActivity.class.getName(), dev.daysidestation.dayside.shellkit.NowPlayingStart.NOW_PLAYING);
        assertEquals(NowPlayingActivity.EXTRA_TARGET, dev.daysidestation.dayside.shellkit.NowPlayingStart.EXTRA_TARGET);
        assertEquals(Starting.EXTRA_TARGET_NAME, dev.daysidestation.dayside.shellkit.NowPlayingStart.EXTRA_TARGET_NAME);
        assertEquals(Starting.EXTRA_ID, dev.daysidestation.dayside.shellkit.NowPlayingStart.EXTRA_ID);
        assertEquals(Starting.EXTRA_TITLE, dev.daysidestation.dayside.shellkit.NowPlayingStart.EXTRA_TITLE);
        assertEquals(Starting.EXTRA_SUBTITLE, dev.daysidestation.dayside.shellkit.NowPlayingStart.EXTRA_SUBTITLE);
        assertEquals(Starting.EXTRA_ART, dev.daysidestation.dayside.shellkit.NowPlayingStart.EXTRA_ART);
        assertEquals(Starting.EXTRA_PLAY, dev.daysidestation.dayside.shellkit.NowPlayingStart.EXTRA_PLAY);
        assertEquals(Starting.EXTRA_SHUFFLE, dev.daysidestation.dayside.shellkit.NowPlayingStart.EXTRA_SHUFFLE);
        assertEquals(Starting.EXTRA_LONG, dev.daysidestation.dayside.shellkit.NowPlayingStart.EXTRA_LONG);
        assertEquals(NowPlayingActivity.LOCAL, dev.daysidestation.dayside.shellkit.TargetPicker.LOCAL);
    }

    @Test public void aVideoTapIsVideoAndNeverShuffledAndAZeroPlaceIsKept() {
        assertTrue(Starting.playsAsVideo(true, false));
        assertFalse("a video is never shuffled", Starting.playsAsVideo(true, true));
        assertFalse(Starting.playsAsVideo(false, false));
        assertEquals("from the start is 0, not absent", 0, Starting.playAt(true, 0));
        assertEquals(90_000, Starting.playAt(true, 90_000));
        assertEquals("absent means where home says", -1, Starting.playAt(false, 0));
        assertEquals(-1, Starting.playAt(true, -5));
    }

    /** A verse found by search carries its block; block 0 is a block, absent or negative is none. */
    @Test public void aSearchHitCarriesItsBlock() {
        assertEquals(0, Starting.block(true, 0));
        assertEquals(24, Starting.block(true, 24));
        assertEquals(-1, Starting.block(false, 24));
        assertEquals(-1, Starting.block(true, -1));
    }

    /** Two requests for one start: a failure of the earlier one must not show once the later one was answered. */
    @Test public void aRefusalStandsOnlyWhenNothingAnsweredTheSameStartSince() {
        assertTrue("nothing answered: it stands", Starting.refusalStands("c:plex:1", 1_000, false));
        Starting.answered("p:plex:7|plex:3", 2_000);
        assertFalse("the same start was answered after this request began", Starting.refusalStands("p:plex:7|plex:3", 1_000, false));
        assertFalse("also by its bare content id", Starting.refusalStands("p:plex:7", 1_000, false));
        assertTrue("another start's answer says nothing", Starting.refusalStands("c:plex:9", 1_000, false));
        assertTrue("an answer from before this request began does not hide its failure", Starting.refusalStands("p:plex:7|plex:3", 3_000, false));
        assertFalse("the player already holds that item", Starting.refusalStands("c:plex:9", 1_000, true));
    }

    @Test public void aTappedTextItemCarriesItsTextKind() {
        Starting s = Starting.of("local", 1_000, "p:readalong:scripture/bom/sebom/1", "Alma 32", "Book of Mormon", "", true, true, null)
                .withTextKind("scripture");
        assertEquals("scripture", s.textKind);
        assertEquals("", Starting.of("local", 1_000, "p:plex:1", "Song", "", "", true, false, null).textKind);
        assertEquals("only home's four kinds", "", Starting.of("local", 1_000, "p:plex:1", "Song", "", "", true, false, null).withTextKind("album").textKind);
        assertEquals("", Starting.of("local", 1_000, "p:plex:1", "Song", "", "", true, false, null).withTextKind(null).textKind);
    }

    /** Phone 378: a poem started from its page draws a reading's frame first, never music's; a video is never long-form. */
    @Test public void theTapsFaceIsTheFirstFrames() {
        Starting poem = new Starting("local", "p:readalong:poetry/remedy/70|text:poem/remedy", "Failing and Flying", "", "", 0).withTextKind("poem");
        assertTrue(poem.longFace());
        Starting book = new Starting("local", "p:plex:502", "Part", "", "", 0);
        book.longForm = true;
        assertTrue(book.longFace());
        Starting song = new Starting("local", "p:plex:9", "Song", "", "", 0);
        assertFalse(song.longFace());
        Starting film = new Starting("local", "p:plex:7", "Film", "", "", 0);
        film.longForm = true;
        film.video = true;
        assertFalse(film.longFace());
    }

    /** A by-line names an artist only on a track or an album; a playlist's or a show's says something else. */
    @Test public void aStartingItemsLineIsSearchedOnlyForATrackOrAnAlbum() {
        assertTrue(Starting.lineSearches("track"));
        assertTrue(Starting.lineSearches("album"));
        for (String other : new String[] { "playlist", "artist", "show", "collection", "", null }) assertFalse(other, Starting.lineSearches(other));
    }

    // ── what counts as the player's item changing ──────────────────────────────

    private static final int NO_TIMELINE = -1;

    /** The same item with new words, art or length is the same item, whatever event the controller raises for it. */
    @Test public void lateWordsOrALengthAreNoChangeOfItem() {
        assertFalse(Starting.itemChanged(Player.TIMELINE_CHANGE_REASON_SOURCE_UPDATE, "plex:1", "plex:1"));
        assertFalse("a transition the controller raises for new metadata", Starting.itemChanged(NO_TIMELINE, "plex:1", "plex:1"));
    }

    @Test public void anotherItemOrAnotherPlaylistIsAChange() {
        assertTrue(Starting.itemChanged(NO_TIMELINE, "plex:1", "plex:2"));
        assertTrue("even when the events say only the source", Starting.itemChanged(Player.TIMELINE_CHANGE_REASON_SOURCE_UPDATE, "plex:1", "plex:2"));
        assertTrue("the same track loaded again", Starting.itemChanged(Player.TIMELINE_CHANGE_REASON_PLAYLIST_CHANGED, "plex:1", "plex:1"));
        assertTrue(Starting.itemChanged(NO_TIMELINE, "", "plex:1"));
        assertTrue(Starting.itemChanged(NO_TIMELINE, "plex:1", ""));
        assertFalse(Starting.itemChanged(NO_TIMELINE, "", ""));
    }

    /** Two quick starts on a screen: the item before is not known, and the old one's words come after the tap. */
    @Test public void lateWordsNeverEndAStartWhoseItemBeforeIsUnknown() {
        Starting s = new Starting("office", "c:plex:50", "Mix", "", "", 1_000);
        assertNull(s.previous);
        boolean words = Starting.itemChanged(Player.TIMELINE_CHANGE_REASON_SOURCE_UPDATE, "plex:9", "plex:9");
        assertFalse(s.landed("plex:9", "", false, words, false, false));
        boolean next = Starting.itemChanged(NO_TIMELINE, "plex:9", "plex:77");
        assertTrue(s.landed("plex:77", "", false, next, false, false));
    }

    /** Now playing stamps a change by that rule only, never by the events alone. */
    @Test public void nowPlayingAsksTheRule() throws Exception {
        String np = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(np.contains("if (Starting.itemChanged(timelineReason, heldId, now)) itemChangedAt = SystemClock.elapsedRealtime();"));
        assertEquals("one place stamps it", 2, np.split("itemChangedAt = SystemClock", -1).length);
        assertFalse(np.contains("Player.EVENT_TIMELINE_CHANGED"));
    }

    // ── what ends the item on the stage ───────────────────────────────────────

    /** Words that come late raise an item transition for the same item in the same place: it closes nothing. */
    @Test public void lateWordsAreNoMove() {
        assertFalse(Starting.moved(NO_TIMELINE, "plex:1", 3, "plex:1", 3));
        assertFalse(Starting.moved(Player.TIMELINE_CHANGE_REASON_SOURCE_UPDATE, "plex:1", 3, "plex:1", 3));
    }

    @Test public void anotherItemOrTheSameOneAgainIsAMove() {
        assertTrue(Starting.moved(NO_TIMELINE, "plex:1", 3, "plex:2", 4));
        assertTrue("the same track twice in a row", Starting.moved(NO_TIMELINE, "plex:1", 3, "plex:1", 4));
        assertTrue("the same item loaded again", Starting.moved(Player.TIMELINE_CHANGE_REASON_PLAYLIST_CHANGED, "plex:1", 0, "plex:1", 0));
    }

    @Test public void nowPlayingEndsAnItemOnlyOnAMove() throws Exception {
        String np = new String(java.nio.file.Files.readAllBytes(java.nio.file.Paths.get(
                "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/NowPlayingActivity.java")), java.nio.charset.StandardCharsets.UTF_8);
        assertTrue(np.contains("if (Starting.moved(remote() ? -1 : timelineReason, heldId, heldIndex, idOf(item), c.getCurrentMediaItemIndex())) { closeSpeedSheet(); videoStage.onTransition(); }"));
        assertEquals("one place", 2, np.split("videoStage.onTransition\\(\\)", -1).length);
    }
}
