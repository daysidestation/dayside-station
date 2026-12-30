package dev.daysidestation.dayside.cap.mediaservice.shell;

import static org.junit.Assert.*;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.List;

import org.json.JSONObject;
import org.junit.Test;

/**
 * A Move in progress (ops 2026-12-11): tapped, sending, waiting, then confirmed or timed out, and from a timeout
 * Try again (the same id) or Back. The clock is a counter, so 20 s pass in a line.
 */
public class MoveStateTest {
    private static final class Source implements MoveSource.Link {
        int polls, pauses, resumes, loads, notices;
        long now, pauseAfter = 3200;
        String session = "session", occurrence = "slot", stamp = "2026-12-28T12:00:03.200Z", dispatch = "run";
        String initialStamp = "2026-12-28T12:00:00.000Z";
        boolean unread;
        boolean accepted = true, authorized = true;
        JSONObject destination;
        public long now() { return now; }
        public void waitForReport() { now += 200; }
        public JSONObject read() throws Exception {
            polls++;
            boolean paused = pauses > 0 && now >= pauseAfter;
            JSONObject snapshot = new JSONObject().put("sessionId", session)
                    .put("lane", new JSONObject().put("dispatchId", dispatch))
                    .put("state", paused ? "paused" : "playing")
                    .put("position", unread ? 0 : 10 + Math.min(now, pauseAfter) / 1000.0).put("positionKnown", !unread)
                    .put("meta", new JSONObject().put("updatedAt", paused ? stamp : initialStamp))
                    .put("currentItem", new JSONObject().put("contentId", "clip").put("queueItemId", occurrence));
            if (!authorized) snapshot.put("actions", new org.json.JSONArray());
            return new JSONObject().put("ok", true).put("status", 200).put("snapshot", snapshot);
        }
        public JSONObject command(JSONObject request) throws Exception {
            if ("pause".equals(request.optString("action"))) pauses++;
            else if ("play".equals(request.optString("action"))) resumes++;
            else { loads++; destination = request; }
            return new JSONObject().put("commandId", "accepted-command").put("accepted", destination == null || accepted);
        }
    }

    private MoveSource fixture(Source f) {
        return new MoveSource("move", "source", "target", "Target", "session", "slot", "run", "clip", false, f);
    }

    @Test public void occupiedTransfer() throws Exception {
        assertTrue(DeviceSurface.moveAsks(true, SpeakerBusy.Decision.OFFER_BUSY));
        Source f = new Source();
        MoveSource source = fixture(f);
        MoveState.Offer dismissed = new MoveState.Offer(() -> f.pauses++);
        dismissed.cancel();
        dismissed.run();
        assertEquals(0, f.pauses);
        MoveState.Offer confirm = new MoveState.Offer(() -> {
            try {
                assertTrue(source.pause(() -> true));
                source.send(ScreenCommands.load("target", "play", "clip", false), 1f, () -> true);
            } catch (Exception e) { throw new AssertionError(e); }
        });
        confirm.run();
        confirm.run();
        assertEquals(1, f.pauses);
        assertEquals(1, f.loads);
        assertEquals(0, f.resumes);
        assertEquals(3200, f.now);
        assertEquals(13.2, f.destination.getDouble("startSeconds"), .001);
        assertTrue(f.destination.getBoolean("replace"));
        double afterOneSecond = f.destination.getDouble("startSeconds") + f.destination.getDouble("playbackRate");
        assertEquals(14.2, afterOneSecond, 2);
    }

    @Test public void ignoredPauseNeverStartsTarget() throws Exception {
        Source f = new Source();
        f.pauseAfter = Long.MAX_VALUE;
        MoveSource source = fixture(f);
        assertFalse(source.pause(() -> true));
        assertNull(source.send(new JSONObject(), 1f, () -> true));
        assertEquals(0, f.loads);
    }

    @Test public void onlyANewerPausedObservationCanReleaseTheLoad() throws Exception {
        for (String invalid : new String[]{null, "", "bad", "2026-12-28T11:59:59.999Z",
                "2026-12-28T12:00:00Z", "2026-12-28T14:00:00+02:00"}) {
            Source f = new Source();
            f.stamp = invalid;
            MoveSource source = fixture(f);
            assertFalse(invalid, source.pause(() -> true));
            assertNull(source.send(new JSONObject(), 1f, () -> true));
            assertEquals(0, f.loads);
        }
        Source missing = new Source();
        missing.initialStamp = null;
        assertFalse(fixture(missing).pause(() -> true));
        assertEquals(0, missing.pauses);
    }

    @Test public void anIndependentPauseIsNeverResumedOnRejection() throws Exception {
        Source f = new Source();
        f.accepted = false;
        MoveSource source = fixture(f);
        // The command was accepted, but another controller produced the newer pause.
        // The matching session, occurrence, dispatch and stamp do not prove ownership.
        assertTrue(source.pause(() -> true));
        JSONObject response = source.send(new JSONObject(), 1f, () -> true);
        MoveState m = officeToTablet(10000, false);
        m.source = source;
        m.sending();
        assertTrue(m.sent(response.getBoolean("accepted"), "busy"));
        assertFalse(m.mayRestore(true, true));
        for (int duplicate = 0; duplicate < 2; duplicate++) {
            m.handleRefusal(() -> f.resumes++, () -> assertTrue(m.back()), words -> {
                assertEquals(m.sourceId, m.viewTarget());
                assertTrue(words.contains(m.sourceName));
                assertTrue(words.contains("Tap Play"));
                f.notices++;
            });
        }
        assertEquals(1, f.notices);
        assertEquals(0, f.resumes);
    }

    @Test public void remoteRefusalDoesNotSuggestPlayingWithoutAPauseTransition() {
        for (String scenario : new String[]{"pause_failed", "already_paused", "no_report"}) {
            Source f = new Source();
            boolean paused = "already_paused".equals(scenario);
            MoveState m = officeToTablet(10000, paused);
            m.source = new MoveSource("move", "source", "target", "Target", "session", "slot", "run", "clip", paused, f);
            if (paused) {
                f.pauses = 1;
                f.pauseAfter = 0;
                assertTrue(m.source.pause(() -> true));
            }
            m.sending();
            assertTrue(m.sent(false, "pause_failed".equals(scenario) ? "pause_failed" : "busy"));
            java.util.List<String> notices = new java.util.ArrayList<>();
            m.handleRefusal(null, m::back, notices::add);
            assertEquals(scenario, java.util.Collections.singletonList("Could not move playback. Back on Office."), notices);
        }
    }

    @Test public void retryRequiresTheSamePausedObservation() throws Exception {
        for (String change : new String[]{"session", "occurrence", "stamp", "authority", "dispatch"}) {
            Source f = new Source();
            MoveSource source = fixture(f);
            assertTrue(source.pause(() -> true));
            if ("session".equals(change)) f.session = "later";
            if ("occurrence".equals(change)) f.occurrence = "other";
            if ("dispatch".equals(change)) f.dispatch = "replacement";
            if ("stamp".equals(change)) f.stamp = "2026-12-28T12:00:04.000Z";
            if ("authority".equals(change)) f.authorized = false;
            assertFalse(change, source.stillPaused());
        }
    }

    @Test public void confirmedLocalPauseRestoresOnceOnRefusal() {
        MoveState m = localTransfer();
        m.sending();
        assertTrue(m.sent(false, "busy"));
        Source f = new Source();
        for (int i = 0; i < 2; i++)
            m.handleRefusal(() -> f.resumes++, m::back, words -> f.notices++);
        assertEquals(1, f.resumes);
        assertEquals(1, f.notices);
    }

    private MoveState localTransfer() {
        return new MoveState("move", "local", "This phone", "target", "Target", "clip",
                10000, 60000, false, () -> now);
    }

    @Test public void resumedSourcePreventsRetry() throws Exception {
        Source f = new Source();
        MoveSource source = fixture(f);
        assertTrue(source.pause(() -> true));
        assertTrue(source.stillPaused());
        f.pauseAfter = Long.MAX_VALUE;
        assertFalse(source.stillPaused());
    }

    @Test public void aSeedCannotConfirmTheDestination() {
        MoveState m = officeToTablet(10000, false);
        m.sending();
        m.sent(true, "", "new-dispatch");
        assertTrue(m.canPollStatus());
        assertFalse(m.reportStart(m.moveId, "old-dispatch", "started"));
        assertTrue(m.reportStart(m.moveId, "new-dispatch", "started"));
    }

    @Test public void refusalIsHandledOnceAndOnlyResumesAnAuthorizedCurrentSource() {
        MoveState m = localTransfer();
        m.sending();
        assertTrue(m.sent(false, "busy"));
        assertFalse(m.sent(false, "busy"));
        assertFalse(m.mayRestore(false, true));
        assertFalse(m.mayRestore(true, false));
        assertTrue(m.mayRestore(true, true));
        m.retry();
        m.sent(false, "busy");
        assertFalse(m.mayRestore(true, true));
        MoveState uncertain = localTransfer();
        uncertain.sending();
        uncertain.sent(false, "unreachable");
        assertFalse(uncertain.mayRestore(true, true));
    }

    @Test public void lateStartMustBelongToThisMoveAndAttempt() {
        MoveState m = officeToTablet(0, false);
        m.sending();
        m.sent(true, "", "first");
        now += MoveState.TIMEOUT_MS;
        assertTrue(m.tick());
        assertTrue(m.canPollStatus());
        assertFalse(m.reportStart("other", "first", "started"));
        assertFalse(m.reportStart(m.moveId, "first", "delivered"));
        assertTrue(m.retry());
        assertFalse(m.acceptsReply(m.moveId, 1));
        assertFalse(m.acceptsReply("other", 2));
        assertTrue(m.acceptsReply(m.moveId, 2));
        m.sent(true, "", "second");
        now += MoveState.TIMEOUT_MS;
        assertTrue(m.tick());
        assertFalse(m.reportStart(m.moveId, "first", "started"));
        assertFalse(m.reportStart(m.moveId, "", "started"));
        assertTrue(m.reportStart(m.moveId, "second", "started"));
        assertFalse(m.canPollStatus());
        assertFalse(m.reportStart(m.moveId, "second", "started"));
    }

    @Test public void missingLoadReplyCanStillLandButOnlyForABoundedTime() {
        MoveState m = officeToTablet(0, false);
        m.sending();
        now += MoveState.TIMEOUT_MS;
        m.tick();
        assertTrue(m.canPollStatus());
        now += 41_000;
        assertFalse(m.canPollStatus());
        assertFalse(m.reportStart(m.moveId, "", "started"));
    }

    @Test public void aRefusalDoesNotPollAndBackEndsALateStart() {
        MoveState m = officeToTablet(0, false);
        m.sending();
        m.sent(false, "refused", "one");
        assertFalse(m.canPollStatus());
        assertTrue(m.retry());
        m.sent(false, "no_answer", "two");
        assertTrue(m.canPollStatus());
        assertTrue(m.back());
        assertFalse(m.reportStart(m.moveId, "two", "started"));
    }

    private long now = 1_000_000;
    private final MoveState.Clock clock = () -> now;

    private MoveState officeToTablet(long atMs, boolean paused) {
        return new MoveState("3f2a6c1e-8b4d-4e2a-9c1f-0a1b2c3d4e5f", "office-tv", "Office", "tablet", "Tablet",
                "plex:643870", atMs, 3_600_000, paused, clock);
    }

    @Test public void tappedSendingWaitingConfirmed() {
        MoveState m = officeToTablet(978_400, false);
        assertEquals(MoveState.Phase.TAPPED, m.phase());
        assertTrue(m.moving());
        assertTrue(m.sending());
        assertEquals(MoveState.Phase.SENDING, m.phase());
        assertEquals(1, m.attempts());
        now += 900;
        assertTrue(m.sent(true, ""));
        assertEquals(MoveState.Phase.WAITING, m.phase());
        assertEquals("Moving to Tablet…", m.line());
        now += 12_000;
        assertFalse("still within its 20 s", m.tick());
        assertTrue(m.report("plex:643870", "playing", 980_000));
        assertEquals(MoveState.Phase.CONFIRMED, m.phase());
        assertEquals(12_900, m.confirmedMs());
        assertEquals("the line clears", "", m.line());
        assertFalse(m.holdsFrame());
        assertFalse("confirmed once", m.report("plex:643870", "playing", 981_000));
    }

    @Test public void twentySecondsWithNoConfirmationIsATimeout() {
        MoveState m = officeToTablet(60_000, false);
        m.sending();
        m.sent(true, "");
        now += MoveState.TIMEOUT_MS - 1;
        assertFalse(m.tick());
        assertEquals(1, m.untilTimeout());
        now += 1;
        assertTrue(m.tick());
        assertFalse("logged once", m.tick());
        assertEquals(MoveState.Phase.TIMED_OUT, m.phase());
        assertEquals("timeout", m.why());
        assertTrue("the frame stays, with its two ways out", m.holdsFrame());
        assertFalse(m.moving());
        assertEquals("Tablet unconfirmed · Try again · Back to Office", m.line());
    }

    @Test public void aRefusalEndsItAtOnce() {
        MoveState m = officeToTablet(60_000, false);
        m.sending();
        assertTrue(m.sent(false, "device_offline"));
        assertEquals(MoveState.Phase.TIMED_OUT, m.phase());
        assertEquals("device_offline", m.why());
    }

    @Test public void tryAgainKeepsTheIdAndRestartsTheClock() {
        MoveState m = officeToTablet(60_000, false);
        assertFalse("nothing to retry while moving", m.retry());
        m.sending();
        now += MoveState.TIMEOUT_MS;
        m.tick();
        String id = m.moveId;
        assertTrue(m.retry());
        assertEquals(MoveState.Phase.SENDING, m.phase());
        assertEquals(2, m.attempts());
        assertEquals(id, m.moveId);
        assertEquals("Moving to Tablet…", m.line());
        now += MoveState.TIMEOUT_MS - 1;
        assertFalse("a new 20 s from the retry", m.tick());
        now += 1;
        assertTrue(m.tick());
    }

    @Test public void backGoesToTheSource() {
        MoveState m = officeToTablet(60_000, false);
        m.sending();
        assertFalse("no Back while moving", m.back());
        assertEquals("tablet", m.viewTarget());
        now += MoveState.TIMEOUT_MS;
        m.tick();
        assertEquals("tablet", m.viewTarget());
        assertTrue(m.back());
        assertEquals(MoveState.Phase.BACK, m.phase());
        assertEquals("office-tv", m.viewTarget());
        assertFalse(m.holdsFrame());
        assertFalse("no retry after Back", m.retry());
    }

    @Test public void aLateReportStillLandsATimedOutMove() {
        MoveState m = officeToTablet(60_000, false);
        m.sending();
        now += 21_000;
        m.tick();
        assertTrue(m.report("plex:643870", "playing", 61_000));
        assertEquals(MoveState.Phase.CONFIRMED, m.phase());
        assertEquals(21_000, m.confirmedMs());
    }

    /** The handed item plays on the target at a place the hand-off does not explain: it landed, say so after a moment. */
    @Test public void theHandedItemPlayingElsewhereInItStillLandsTheMove() {
        MoveState m = officeToTablet(978_400, false);
        m.sending();
        m.sent(true, "");
        now += 3_000;
        assertFalse("not at once: it may still be seeking", m.report("plex:643870", "playing", 0));
        assertFalse("another item never lands it", m.report("plex:1", "playing", 978_400));
        now += MoveState.PLAYING_ELSEWHERE_MS;
        assertFalse("another item never lands it", m.report("plex:1", "playing", 978_400));
        assertFalse("not while it only loads", m.report("plex:643870", "buffering", 0));
        assertTrue(m.report("plex:643870", "playing", 0));
        assertEquals(MoveState.Phase.CONFIRMED, m.phase());
    }

    /** Confirmed only by the same content id, playing, near the handed-off start. */
    @Test public void confirmMatchesTheContentIdAndPlaying() {
        MoveState m = officeToTablet(978_400, false);
        m.sending();
        now += 3_000;
        assertFalse("another item", m.confirms("plex:1", "playing", 978_400));
        assertFalse("the item, still loading", m.confirms("plex:643870", "buffering", 978_400));
        assertFalse("the item, paused (it was handed playing)", m.confirms("plex:643870", "paused", 978_400));
        assertFalse("from its top, not from the hand-off", m.confirms("plex:643870", "playing", 0));
        assertFalse("far ahead", m.confirms("plex:643870", "playing", 978_400 + 3_000 + MoveState.NEAR_MS + 1));
        assertTrue(m.confirms("plex:643870", "playing", 978_400));
        assertTrue("a little behind", m.confirms("plex:643870", "playing", 978_400 - MoveState.NEAR_MS));
        assertTrue("ahead by the time it played", m.confirms("plex:643870", "playing", 978_400 + 3_000 + MoveState.NEAR_MS));
        assertTrue("its id as a player shows it", m.confirms("p:PLEX:643870|plex:226458", "playing", 978_400));
    }

    @Test public void aPausedHandOffLandsPaused() {
        MoveState m = officeToTablet(978_400, true);
        m.sending();
        assertTrue(m.confirms("plex:643870", "paused", 978_400));
        assertTrue(m.confirms("plex:643870", "playing", 978_400));
    }

    @Test public void aStartAtTheTopIsNotCheckedForPlace() {
        MoveState m = officeToTablet(0, false);
        m.sending();
        assertTrue("no startSeconds went: wherever the target starts it", m.confirms("plex:643870", "playing", 1_200_000));
    }

    @Test public void eachMoveHasAUuid() {
        String a = MoveState.newId(), b = MoveState.newId();
        assertNotEquals(a, b);
        assertTrue(a.matches("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"));
    }

    /** The id rides both commands: the hand-off load to the target and the pause to the source. */
    @Test public void theMoveIdIsSentOnBothCommands() throws Exception {
        String id = MoveState.newId();
        JSONObject load = ScreenCommands.withMove(ScreenCommands.handedOff(
                ScreenCommands.load("tablet", "play", "plex:643870", false), 978_400, 2f, false), id);
        assertEquals(id, load.getString("moveId"));
        assertEquals("load", load.getString("command"));
        assertEquals(978.4, load.getDouble("startSeconds"), 0);
        JSONObject pause = ScreenCommands.playWhenReady("office-tv", false, id);
        assertEquals(id, pause.getString("moveId"));
        assertEquals("pause", pause.getString("action"));
        assertFalse("no Move, no id", ScreenCommands.playWhenReady("office-tv", false).has("moveId"));
        assertFalse(ScreenCommands.withMove(ScreenCommands.stop("x"), "").has("moveId"));
        // Both moves carry it in the activity: the hand-off (QueueVerbs) and the relay (startOnScreen + pauseScreen).
        String src = activity();
        assertTrue(src.contains("QueueVerbs.handOff(this, id, media, justItem, moveId,"));
        int pauseAt = src.indexOf("!source.pause(current)");
        assertTrue(pauseAt > 0 && src.indexOf("source.send(request, rate, current)", pauseAt) > pauseAt);
        assertTrue(src.contains("request = ScreenCommands.moveLoad(request, moveId, moveFrom, moveFromName, title, art);"));
        assertFalse(src.contains("moveReport(c, m)"));
        String verbs = new String(Files.readAllBytes(Paths.get(SRC + "QueueVerbs.java")), StandardCharsets.UTF_8);
        assertTrue(verbs.contains("ScreenCommands.moveLoad(ScreenCommands.handedOff("));
    }

    /** move.mjs's keys: the source and the item's title and picture on the load; the target on the pause. */
    @Test public void theMoveKeysOfEachCommand() throws Exception {
        String id = MoveState.newId();
        JSONObject load = ScreenCommands.moveLoad(ScreenCommands.load("tablet", "play", "plex:1", false), id,
                "office-tv", "Office", "Lecture 12", "https://home.example/api/v1/display/plex/1");
        assertEquals(id, load.getString("moveId"));
        assertEquals("office-tv", load.getString("moveFrom"));
        assertEquals("Office", load.getString("moveFromName"));
        assertEquals("Lecture 12", load.getString("title"));
        assertEquals("https://home.example/api/v1/display/plex/1", load.getString("thumbnail"));
        JSONObject fromPhone = ScreenCommands.moveLoad(ScreenCommands.load("tablet", "play", "plex:1", false), id, "", "", "", "");
        assertFalse("this phone: the payload names it", fromPhone.has("moveFrom"));
        assertFalse(fromPhone.has("title"));
        assertFalse("no Move: nothing of one", ScreenCommands.moveLoad(ScreenCommands.load("t", "play", "plex:1", false), "", "a", "b", "c", "d").has("moveFrom"));
        JSONObject pause = ScreenCommands.movePause("office-tv", id, "tablet", "Tablet");
        assertEquals("pause", pause.getString("action"));
        assertEquals(id, pause.getString("moveId"));
        assertEquals("tablet", pause.getString("moveTo"));
        assertEquals("Tablet", pause.getString("moveToName"));
    }

    /** Idle and moving lay out the same: the bar is no row and only turns VISIBLE / INVISIBLE; the line is the reserved one. */
    @Test public void movingShiftsNothing() throws Exception {
        for (NowPlayingFrame.Face f : NowPlayingFrame.Face.values()) for (boolean pad : new boolean[] { false, true }) {
            List<String> ids = NowPlayingFrame.ids(NowPlayingFrame.rows(f, pad, false, false));
            assertFalse("the bar is no row of the stack", ids.contains("move"));
            assertTrue("the line speaks in the reserved status row", ids.contains("status"));
        }
        assertTrue(NowPlayingFrame.MOVE_BAR_DP >= 1 && NowPlayingFrame.MOVE_BAR_DP <= 2);
        String src = activity();
        assertTrue("the bar gives its height back", src.contains("moveBarLp.bottomMargin = -dp(NowPlayingFrame.MOVE_BAR_DP);"));
        assertFalse("never GONE: a GONE bar would move the deck when it shows", src.contains("moveBar.setVisibility(View.GONE)"));
        assertTrue(src.contains("moveBar.setVisibility(moveHolds() && move.moving() ? View.VISIBLE : View.INVISIBLE)"));
        // The Move's line takes the status view as it is: never a second line, never a new view.
        String paint = between(src, "private void paintMove(", "private void link(");
        assertFalse(paint.contains("setMaxLines"));
        assertFalse(paint.contains("addView"));
        assertFalse(paint.contains("View.GONE"));
        assertEquals("one line: the status view's own maxLines", 1, count(src, "status.setMaxLines(1);"));
    }

    /** After a Move tap the view is the target's at once, in the same turn: never the old device's header. */
    @Test public void nowPlayingNeverShowsTheSourcesHeaderAfterAMoveTap() throws Exception {
        String src = activity();
        String body = between(src, "private void move(DeviceSurface.Act act,", "private MoveSource moveSource(");
        for (String act : new String[] { "case HAND_OFF:", "case RELAY:" }) {
            String c = between(body, act, "return;\n            }");
            int view = c.indexOf("switchTo(id, label, snapshot);");
            assertTrue(act + " switches the view", view >= 0);
            assertTrue(act + ": the view switches before the Move's frame", view < c.indexOf("beginMove("));
            assertFalse(act + ": the switch is not posted for later", c.contains("main.post(() -> switchTo"));
            assertFalse(act + ": the switch is not delayed", c.contains("postDelayed"));
        }
        // From the tap on, the Move's view is its target; only Back gives the view to the source.
        MoveState m = officeToTablet(1_000, false);
        for (int i = 0; i < 3; i++) {
            assertEquals("tablet", m.viewTarget());
            if (i == 0) m.sending();
            if (i == 1) { now += MoveState.TIMEOUT_MS; m.tick(); }
        }
        m.back();
        assertEquals("office-tv", m.viewTarget());
        // A render with the view anywhere but the Move's target drops the Move: it never draws over another device.
        String check = between(src, "private void moveCheck(", "private void noteMoveTimeout(");
        assertTrue(check.contains("if (!target.equals(m.viewTarget())) dropMove("));
        assertTrue(between(src, "private boolean moveHolds()", "private void dropMove(").contains("m.targetId.equals(target)"));
    }

    @Test public void theExactStrings() {
        assertEquals("Moving to Living Room TV…", MoveState.movingLine("Living Room TV"));
        assertEquals("Tablet didn't start · Try again · Back to this phone",
                MoveState.timedOutLine("Tablet", NowPlayingActivity.THIS_PHONE_IN_LINE));
        assertEquals("Back to Office", MoveState.backLabel("Office"));
    }

    private static final String SRC = "src/main/java/dev/daysidestation/dayside/cap/mediaservice/shell/";

    private static String activity() throws Exception {
        return new String(Files.readAllBytes(Paths.get(SRC + "NowPlayingActivity.java")), StandardCharsets.UTF_8);
    }

    private static String between(String s, String from, String to) {
        int a = s.indexOf(from);
        assertTrue("found: " + from, a >= 0);
        int b = s.indexOf(to, a + from.length());
        assertTrue("found: " + to, b > a);
        return s.substring(a, b);
    }

    private static int count(String s, String part) {
        int n = 0;
        for (int i = s.indexOf(part); i >= 0; i = s.indexOf(part, i + 1)) n++;
        return n;
    }

    /** The target then resumes at the saved place; 0 would lose it. */
    @Test public void aPlaceTheSourceNeverSaidIsNotSent() throws Exception {
        Source f = new Source();
        f.unread = true;
        MoveSource source = fixture(f);
        assertFalse(source.paused());
        assertTrue(source.pause(() -> true));
        assertTrue(source.paused());
        assertEquals(-1, source.positionMs());
        assertTrue(source.stillPaused());
        source.send(ScreenCommands.load("target", "play", "clip", false), 1f, () -> true);
        assertEquals(1, f.loads);
        assertFalse(f.destination.has("startSeconds"));
        assertTrue(f.destination.getBoolean("replace"));
    }
}
