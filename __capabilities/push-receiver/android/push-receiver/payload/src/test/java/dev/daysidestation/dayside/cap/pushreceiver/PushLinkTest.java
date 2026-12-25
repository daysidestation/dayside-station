package dev.daysidestation.dayside.cap.pushreceiver;

import static org.junit.Assert.*;

import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

public class PushLinkTest {
    static final String TOKEN = "inbox-token-that-must-never-be-logged";

    /** Virtual time: post runs at once, schedule waits for advance(). */
    static final class ManualScheduler implements PushLink.Scheduler {
        static final class Task { long at; Runnable run; boolean cancelled; }
        final List<Task> tasks = new ArrayList<>();
        long now;

        @Override public Runnable schedule(Runnable task, long delayMs) {
            Task t = new Task();
            t.at = now + delayMs;
            t.run = task;
            tasks.add(t);
            return () -> t.cancelled = true;
        }

        @Override public void post(Runnable task) { task.run(); }

        List<Long> pendingDelays() {
            List<Long> out = new ArrayList<>();
            for (Task t : tasks) if (!t.cancelled) out.add(t.at - now);
            return out;
        }

        void advance(long ms) {
            long until = now + ms;
            while (true) {
                Task next = null;
                for (Task t : tasks) if (!t.cancelled && t.at <= until && (next == null || t.at < next.at)) next = t;
                if (next == null) break;
                tasks.remove(next);
                now = next.at;
                next.run.run();
            }
            now = until;
            for (Iterator<Task> i = tasks.iterator(); i.hasNext(); ) if (i.next().cancelled) i.remove();
        }
    }

    static final class FakeSocket implements PushLink.Connection {
        final List<String> sent = new ArrayList<>();
        PushLink.Events events;
        boolean closed;
        boolean accept = true;
        @Override public boolean send(String text) { if (!accept || closed) return false; sent.add(text); return true; }
        @Override public void close() { closed = true; }
    }

    static final class FakeTransport implements PushLink.Transport {
        final List<FakeSocket> sockets = new ArrayList<>();
        final List<String> urls = new ArrayList<>();
        @Override public PushLink.Connection open(String url, PushLink.Events events) {
            FakeSocket s = new FakeSocket();
            s.events = events;
            sockets.add(s);
            urls.add(url);
            return s;
        }
        FakeSocket last() { return sockets.get(sockets.size() - 1); }
    }

    static class FakeRenderer implements PushRenderer {
        final List<String> calls = new ArrayList<>();
        boolean show = true;
        @Override public Result post(JSONObject n) {
            calls.add("post " + n.optString("id"));
            return show ? new Result(true, "heads-up", "heads-up", null) : Result.notShown("heads-up", "notifications_off");
        }
        @Override public void cancel(String id) { calls.add("cancel " + id); }
        @Override public void dismiss(String tag) { calls.add("dismiss " + tag); }
        @Override public void outcome(String tag, String notificationId, String text) { calls.add("outcome " + tag + " " + text); }
        @Override public void restore(String tag) { calls.add("restore " + tag); }
    }

    private ManualScheduler clock;
    private FakeTransport transport;
    private FakeRenderer renderer;
    private final List<String> log = new ArrayList<>();
    private boolean visible = true;
    private PushLink link;
    /** Interleaved record of renderer calls and frames sent, to check the order. */
    private final List<String> order = new ArrayList<>();

    @Before public void setUp() {
        clock = new ManualScheduler();
        transport = new FakeTransport();
        renderer = new FakeRenderer() {
            @Override public Result post(JSONObject n) {
                order.add("shown with " + transport.last().sent.size() + " sent");
                return super.post(n);
            }
        };
        link = new PushLink(transport, clock, () -> "wss://home.example/ws", this::hello, renderer, log::add, () -> 0.5);
    }

    @Test public void aHelloRefusedAsLostMarksTheDeviceLostAndAnyOtherRefusalDoesNot() {
        try {
            link.start();
            transport.last().events.opened();
            transport.last().events.message("{\"type\":\"push.refused\",\"code\":\"busy\"}");
            assertFalse(dev.daysidestation.dayside.core.backend.DeviceLost.lost());
            transport.last().events.message("{\"type\":\"push.refused\",\"code\":\"device_lost\"}");
            assertTrue(dev.daysidestation.dayside.core.backend.DeviceLost.lost());
        } finally {
            dev.daysidestation.dayside.core.backend.DeviceLost.found();
        }
    }

    private WireFormat.Hello hello() {
        JSONObject caps = new JSONObject();
        return new WireFormat.Hello("kim", "phone", "00000000-0000-0000-0000-000000000000", TOKEN,
                visible ? 30 : 240, caps, false, "p-test+1");
    }

    private FakeSocket connect() {
        link.start();
        FakeSocket s = transport.last();
        s.events.opened();
        return s;
    }

    @Test public void saysHelloOnOpenWithTheTokenAndTheIntervalThenEveryInterval() throws Exception {
        FakeSocket s = connect();
        assertEquals("wss://home.example/ws", transport.urls.get(0));
        assertEquals(1, s.sent.size());
        JSONObject h = new JSONObject(s.sent.get(0));
        assertEquals("push.hello", h.getString("type"));
        assertEquals("kim", h.getString("username"));
        assertEquals("phone", h.getString("deviceId"));
        assertEquals(TOKEN, h.getString("token"));
        assertEquals(30, h.getInt("helloEverySec"));
        assertFalse(h.getBoolean("economy"));
        clock.advance(29_999);
        assertEquals(1, s.sent.size());
        clock.advance(1);
        assertEquals(2, s.sent.size());
    }

    @Test public void theIntervalSwitchesWhenTheAppLeavesTheScreen() throws Exception {
        FakeSocket s = connect();
        visible = false;
        link.visibilityChanged();
        assertEquals("a hello at once, with the background interval", 2, s.sent.size());
        assertEquals(240, new JSONObject(s.sent.get(1)).getInt("helloEverySec"));
        assertEquals(240, link.helloEverySec());
        clock.advance(30_000);
        assertEquals("the foreground timer was replaced", 2, s.sent.size());
        clock.advance(210_000);
        assertEquals(3, s.sent.size());
        visible = true;
        link.visibilityChanged();
        assertEquals(30, new JSONObject(s.sent.get(3)).getInt("helloEverySec"));
    }

    @Test public void aLoweredPushIsAckedWithWhatWasAskedAndWhy() throws Exception {
        renderer = new FakeRenderer() {
            @Override public Result post(JSONObject n) {
                return new Result(true, "heads-up", "full-screen", "fsi_not_granted");
            }
        };
        link = new PushLink(transport, clock, () -> "wss://home.example/ws", this::hello, renderer, log::add, () -> 0.5);
        FakeSocket s = connect();
        s.sent.clear();
        s.events.message(new JSONObject().put("type", "push.notification")
                .put("notification", new JSONObject().put("id", "n2")).toString());
        JSONObject ack = new JSONObject(s.sent.get(0));
        assertEquals("heads-up", ack.getString("rendered"));
        assertEquals("full-screen", ack.getString("requested"));
        assertEquals("fsi_not_granted", ack.getString("reason"));
        assertTrue(log.contains("push n2 shown heads-up (asked full-screen: fsi_not_granted)"));
    }

    @Test public void acksAfterTheNotificationIsShown() throws Exception {
        FakeSocket s = connect();
        s.sent.clear();
        s.events.message(new JSONObject().put("type", "push.notification")
                .put("notification", new JSONObject().put("id", "n1").put("title", "T")).toString());
        assertEquals("nothing was sent before the renderer showed it", java.util.Arrays.asList("shown with 0 sent"), order);
        assertEquals(1, s.sent.size());
        JSONObject ack = new JSONObject(s.sent.get(0));
        assertEquals("push.ack", ack.getString("type"));
        assertEquals("n1", ack.getString("id"));
        assertEquals("heads-up", ack.getString("rendered"));
        assertEquals("heads-up", ack.getString("requested"));
        assertTrue(ack.isNull("reason"));
        assertEquals(1, link.shown());
    }

    @Test public void aNotificationThatShowedNothingIsNotAcked() throws Exception {
        FakeSocket s = connect();
        s.sent.clear();
        renderer.show = false;
        s.events.message(new JSONObject().put("type", "push.notification")
                .put("notification", new JSONObject().put("id", "n2")).toString());
        assertTrue(s.sent.isEmpty());
        assertTrue(log.toString(), log.get(log.size() - 1).contains("notifications_off"));
    }

    @Test public void cancelRemovesAndDismissRemovesByTag() throws Exception {
        FakeSocket s = connect();
        s.events.message(new JSONObject().put("type", "push.cancel").put("id", "n1").toString());
        s.events.message(new JSONObject().put("type", "push.dismiss").put("tag", "approval-7").toString());
        List<String> calls = renderer.calls;
        assertEquals(java.util.Arrays.asList("cancel n1", "dismiss approval-7"), calls);
    }

    @Test public void ignoresOtherFramesAndMalformedOnes() throws Exception {
        FakeSocket s = connect();
        s.sent.clear();
        s.events.message("{\"type\":\"heartbeat\"}");
        s.events.message("not json");
        s.events.message(new JSONObject().put("type", "push.notification").put("notification", new JSONObject().put("id", "bad id with spaces")).toString());
        s.events.message(new JSONObject().put("type", "push.dismiss").put("tag", "").toString());
        assertTrue(renderer.calls.isEmpty());
        assertTrue(s.sent.isEmpty());
    }

    @Test public void reconnectsWithABackoffThatDoublesAndIsCappedAtFiveMinutes() {
        link.start();
        List<Long> delays = new ArrayList<>();
        for (int i = 0; i < 12; i++) {
            transport.last().events.closed("gone");
            delays.add(clock.pendingDelays().get(0));
            clock.advance(delays.get(i));
        }
        // random 0.5: three quarters of the doubled delay.
        assertEquals(1_500L, (long) delays.get(0));
        assertEquals(3_000L, (long) delays.get(1));
        assertEquals(6_000L, (long) delays.get(2));
        for (long d : delays) assertTrue("never past five minutes: " + d, d <= PushLink.BACKOFF_CAP_MS);
        assertEquals(225_000L, (long) delays.get(11));
        assertEquals(13, transport.sockets.size());
        assertEquals(12, link.failures());
    }

    @Test public void theJitterStaysInTheUpperHalfOfTheDelay() {
        assertEquals(PushLink.BACKOFF_CAP_MS / 2, PushLink.backoffMs(30, 0.0));
        assertEquals(PushLink.BACKOFF_CAP_MS, PushLink.backoffMs(30, 1.0));
        assertEquals(1_000L, PushLink.backoffMs(1, 0.0));
        assertEquals(2_000L, PushLink.backoffMs(1, 1.0));
    }

    @Test public void aSuccessfulOpenResetsTheBackoff() {
        link.start();
        transport.last().events.closed("gone");
        clock.advance(10_000);
        transport.last().events.closed("gone");
        clock.advance(10_000);
        transport.last().events.opened();
        assertEquals(0, link.failures());
        transport.last().events.closed("gone");
        assertEquals(java.util.Collections.singletonList(1_500L), clock.pendingDelays());
    }

    @Test public void aFailedHelloDropsTheSocketAndReconnects() {
        link.start();
        FakeSocket s = transport.last();
        s.accept = false;
        s.events.opened();
        assertTrue(s.closed);
        clock.advance(2_000);
        assertEquals(2, transport.sockets.size());
    }

    @Test public void stopClosesTheSocketAndNothingRunsAfter() {
        FakeSocket s = connect();
        link.stop();
        assertTrue(s.closed);
        assertFalse(link.connected());
        // A late callback from the closed socket changes nothing.
        s.events.closed("late");
        clock.advance(3_600_000);
        assertEquals(1, transport.sockets.size());
        assertEquals(1, s.sent.size());
    }

    @Test public void theTokenNeverAppearsInALogLine() throws Exception {
        FakeSocket s = connect();
        visible = false;
        link.visibilityChanged();
        s.events.message(new JSONObject().put("type", "push.notification").put("notification", new JSONObject().put("id", "n1")).toString());
        s.events.closed("gone");
        clock.advance(10_000);
        link.stop();
        assertFalse(log.isEmpty());
        for (String line : log) assertFalse(line, line.contains(TOKEN));
        assertFalse(hello().toString().contains(TOKEN));
        assertFalse(link.describe().toString().contains(TOKEN));
    }

    // ── device trust ─────────────────────────────────────────────────────────

    private static final String NONCE = "bm9uY2Utbm9uY2Utbm9uY2Utbm9uY2U";
    private static final String SIGNATURE = "MEUCIQ-signature-bytes-never-logged";

    private PushLink provedLink(List<String> asked) {
        return new PushLink(transport, clock, () -> "wss://home.example/ws", this::hello, renderer, log::add, () -> 0.5,
                (deviceId, challengeId, nonce) -> {
                    asked.add(deviceId + " " + challengeId + " " + nonce);
                    try {
                        return new JSONObject().put("keyId", "device-1").put("nonceId", challengeId)
                                .put("signedAt", "2026-12-08T10:00:00-08:00").put("signature", SIGNATURE);
                    } catch (org.json.JSONException impossible) {
                        throw new IllegalStateException(impossible);
                    }
                });
    }

    private static String challenge(String id) {
        return "{\"type\":\"push.challenge\",\"id\":\"" + id + "\",\"nonce\":\"" + NONCE + "\",\"expiresAt\":\"2026-12-08T10:02:00Z\"}";
    }

    @Test public void answersAChallengeWithOneSignedHelloAndThenSaysHelloWithoutAProof() throws Exception {
        List<String> asked = new ArrayList<>();
        link = provedLink(asked);
        FakeSocket s = connect();
        assertFalse(new JSONObject(s.sent.get(0)).has("proof"));

        s.events.message(challenge("c-abc"));
        assertEquals(1, asked.size());
        assertEquals("phone c-abc " + NONCE, asked.get(0));
        JSONObject signed = new JSONObject(s.sent.get(1));
        assertEquals("push.hello", signed.getString("type"));
        assertEquals(TOKEN, signed.getString("token"));
        JSONObject proof = signed.getJSONObject("proof");
        assertEquals("device-1", proof.getString("keyId"));
        assertEquals("c-abc", proof.getString("nonceId"));
        assertEquals(SIGNATURE, proof.getString("signature"));
        assertEquals(1, link.proofsSent());

        // The signed hello restarts the interval; the next one carries no proof.
        clock.advance(30_000);
        assertEquals(3, s.sent.size());
        assertFalse(new JSONObject(s.sent.get(2)).has("proof"));
        for (String line : log) {
            assertFalse(line, line.contains(SIGNATURE));
            assertFalse(line, line.contains(NONCE));
        }
        assertFalse(link.describe().toString().contains(SIGNATURE));
    }

    @Test public void answersAtMostThreeChallengesPerSocket() {
        List<String> asked = new ArrayList<>();
        link = provedLink(asked);
        FakeSocket s = connect();
        for (int i = 0; i < 6; i++) s.events.message(challenge("c-" + i));
        assertEquals(3, asked.size());
        assertEquals(1, log.stream().filter(l -> l.contains("keeps refusing")).count());

        // A new socket may answer again.
        s.events.closed("gone");
        clock.advance(PushLink.BACKOFF_CAP_MS);
        transport.last().events.opened();
        transport.last().events.message(challenge("c-new"));
        assertEquals(4, asked.size());
    }

    @Test public void aPhoneWithoutADeviceKeyLeavesTheChallengeUnansweredButStillSaysHello() throws Exception {
        link = new PushLink(transport, clock, () -> "wss://home.example/ws", this::hello, renderer, log::add, () -> 0.5,
                (deviceId, challengeId, nonce) -> null);
        FakeSocket s = connect();
        s.events.message(challenge("c-1"));
        assertEquals(2, s.sent.size());
        assertFalse(new JSONObject(s.sent.get(1)).has("proof"));
        assertTrue(log.stream().anyMatch(l -> l.contains("no device key")));
    }

    @Test public void aLinkWithoutAProverIgnoresChallenges() {
        FakeSocket s = connect();
        s.events.message(challenge("c-1"));
        assertEquals(1, s.sent.size());
    }
}
