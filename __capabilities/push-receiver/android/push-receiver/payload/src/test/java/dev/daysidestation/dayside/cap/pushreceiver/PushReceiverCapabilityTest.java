package dev.daysidestation.dayside.cap.pushreceiver;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.CoreRuntime;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.testing.TestCore;

import org.json.JSONObject;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.util.ArrayList;
import java.util.List;

public class PushReceiverCapabilityTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    static final class FakeDevice implements PushReceiverCapability.Device {
        boolean visible = true;
        boolean interactive = true;
        final List<Boolean> background = new ArrayList<>();
        Runnable onChange;
        @Override public boolean visible() { return visible; }
        @Override public boolean notificationsAllowed() { return true; }
        @Override public boolean fullScreenAllowed() { return false; }
        @Override public void keepInBackground(boolean on) { background.add(on); }
        @Override public boolean interactive() { return interactive; }
        @Override public void watchVisibility(Runnable r) { onChange = r; }
        @Override public void unwatchVisibility() { onChange = null; }
    }

    private CoreRuntime core;
    private FakeDevice device;
    private PushLinkTest.FakeTransport transport;
    private PushLinkTest.ManualScheduler clock;
    private PushReceiverCapability cap;
    private final TestClock time = new TestClock();

    static final class TestClock implements BatteryWatch.Clock {
        long elapsed = 50 * HOUR;
        long wall = 1_800_000_000_000L;
        @Override public long elapsedMs() { return elapsed; }
        @Override public long wallMs() { return wall; }
        void hour() { elapsed += HOUR; wall += HOUR; }
    }

    static final long HOUR = 3_600_000L;

    /** Shows each push at the level AttentionRenderer gives on an open device, economy as the capability says. */
    final class PlanRenderer extends PushLinkTest.FakeRenderer {
        @Override public Result post(JSONObject n) {
            super.post(n);
            AttentionRenderer.Plan p = AttentionRenderer.plan(Attention.of(n),
                    new AttentionRenderer.DeviceState("full-screen", true, true, false, false, cap.economy()));
            return new Result(true, p.rendered, p.requested, p.reason);
        }
    }

    @Before public void setUp() throws Exception {
        core = TestCore.create(tmp.newFolder());
        device = new FakeDevice();
        transport = new PushLinkTest.FakeTransport();
        clock = new PushLinkTest.ManualScheduler();
        cap = new PushReceiverCapability(device, transport, new PlanRenderer(), clock, () -> UidHealthSource.Snapshot.UNKNOWN, time);
        core.add(cap);
        core.prepare(new JSONObject()
                .put(Backend.BASE_URL, "https://home.example")
                .put(Backend.USER, "kim"));
    }

    @Test public void connectsToTheBusAndSaysWhoItIsWithTheIntervalForTheScreen() throws Exception {
        cap.start();
        assertEquals("wss://home.example/ws", transport.urls.get(0));
        transport.last().events.opened();
        JSONObject h = new JSONObject(transport.last().sent.get(0));
        assertEquals("kim", h.getString("username"));
        assertEquals("test", h.getString("deviceId"));
        assertEquals(30, h.getInt("helloEverySec"));
        assertEquals("full-screen", h.getJSONObject("caps").getString("attentionMax"));
        assertFalse(h.getJSONObject("caps").getBoolean("fullScreen"));
        assertTrue(h.getString("installId").matches("[a-f0-9-]{36}"));
        device.visible = false;
        device.onChange.run();
        assertEquals(240, new JSONObject(transport.last().sent.get(1)).getInt("helloEverySec"));
        assertEquals(java.util.Collections.singletonList(true), device.background);
    }

    @Test public void theInstallIdIsKeptAcrossStarts() throws Exception {
        cap.start();
        transport.last().events.opened();
        String first = new JSONObject(transport.last().sent.get(0)).getString("installId");
        cap.stop();
        cap.start();
        transport.last().events.opened();
        assertEquals(first, new JSONObject(transport.last().sent.get(0)).getString("installId"));
    }

    @Test public void backgroundOffStopsTheServiceAndEnabledOffClosesTheLink() throws Exception {
        cap.start();
        transport.last().events.opened();
        core.settings().set(PushSettings.BACKGROUND, false);
        assertEquals(false, device.background.get(device.background.size() - 1));
        assertFalse(transport.last().closed);
        core.settings().set(PushSettings.ENABLED, false);
        assertTrue(transport.last().closed);
    }

    @Test public void noUserMeansNoLink() throws Exception {
        core.settings().set(Backend.USER, "");
        cap.start();
        assertTrue(transport.sockets.isEmpty());
        assertEquals(false, device.background.get(0));
    }

    @Test public void stopClosesTheSocketAndLeavesTheService() throws Exception {
        cap.start();
        transport.last().events.opened();
        cap.stop();
        assertTrue(transport.last().closed);
        assertNull(device.onChange);
        assertEquals(java.util.Collections.singletonList(true), device.background);
    }

    @Test public void theStatusRouteNeverHoldsTheToken() throws Exception {
        cap.start();
        transport.last().events.opened();
        JSONObject status = TestCore.call(core, "GET", "/push/status", null, null);
        assertTrue(status.toString(), status.getJSONObject("link").getBoolean("connected"));
        assertFalse(status.toString().contains("token"));
    }

    private static String push(String id, String level, String category) throws Exception {
        return new JSONObject().put("type", "push.notification").put("notification", new JSONObject()
                .put("id", id).put("title", "Title " + id).put("body", "").put("category", category)
                .put("attention", new JSONObject().put("level", level))).toString();
    }

    private JSONObject lastFrame(String type) throws Exception {
        List<String> sent = transport.last().sent;
        for (int i = sent.size() - 1; i >= 0; i--) {
            JSONObject f = new JSONObject(sent.get(i));
            if (type.equals(f.getString("type"))) return f;
        }
        throw new AssertionError("no " + type);
    }

    /** An hour with the screen off: n pushes, then the clock moves and a hello is due. */
    private void hourOfPushes(int n) throws Exception {
        device.interactive = false;
        for (int i = 0; i < n; i++) transport.last().events.message(push("b" + time.elapsed + "-" + i, "heads-up", "household_alert"));
        time.hour();
        device.onChange.run();
    }

    @Test public void aBurstOfPushesTwoHoursRunningTurnsEconomyOnAndACalmHourTurnsItOff() throws Exception {
        core.settings().set(PushSettings.BUDGET_WAKEUPS, 30);
        cap.start();
        transport.last().events.opened();
        device.visible = false;
        assertFalse(lastFrame("push.hello").getBoolean("economy"));

        hourOfPushes(40);
        JSONObject h = lastFrame("push.hello");
        assertFalse("one hour over is not enough", h.getBoolean("economy"));
        assertEquals(240, h.getInt("helloEverySec"));

        hourOfPushes(40);
        h = lastFrame("push.hello");
        assertTrue(h.getBoolean("economy"));
        assertEquals(900, h.getInt("helloEverySec"));
        assertTrue(cap.economy());

        // A household full-screen push is shown heads-up and acked economy; an approval is not lowered.
        transport.last().events.message(push("alert-1", "full-screen", "household_alert"));
        JSONObject ack = lastFrame("push.ack");
        assertEquals("heads-up", ack.getString("rendered"));
        assertEquals("economy", ack.getString("reason"));
        transport.last().events.message(push("approval-1", "full-screen", "approval"));
        ack = lastFrame("push.ack");
        assertEquals("full-screen", ack.getString("rendered"));
        assertTrue(ack.isNull("reason"));

        JSONObject battery = TestCore.call(core, "GET", "/push/status", null, null).getJSONObject("battery");
        assertTrue(battery.getBoolean("economy"));
        assertEquals("wakeups", battery.getString("over"));
        assertEquals(1, battery.getJSONArray("downgrades").length());
        assertEquals("alert-1", battery.getJSONArray("downgrades").getJSONObject(0).getString("id"));
        assertTrue(battery.getString("headline"), battery.getString("headline").endsWith("1 notification shown smaller"));

        JSONObject port = new JSONObject(dev.daysidestation.dayside.api.PayloadPort.named(PushReceiverCapability.BATTERY_PORT)
                .call("{\"op\":\"status\"}", 1000));
        assertTrue(port.getBoolean("ok"));
        assertTrue(port.getBoolean("economy"));

        hourOfPushes(2);
        h = lastFrame("push.hello");
        assertFalse(h.getBoolean("economy"));
        assertEquals(240, h.getInt("helloEverySec"));
        assertFalse(cap.economy());
    }

    @Test public void pushesWithTheScreenOnAreNotWakeUps() throws Exception {
        cap.start();
        transport.last().events.opened();
        for (int hour = 0; hour < 3; hour++) {
            device.interactive = true;
            for (int i = 0; i < 40; i++) transport.last().events.message(push("s" + hour + "-" + i, "heads-up", "household_alert"));
            time.hour();
            device.onChange.run();
        }
        assertFalse(cap.economy());
    }

    @Test public void economySurvivesARestartOfTheCapability() throws Exception {
        cap.start();
        transport.last().events.opened();
        hourOfPushes(40);
        hourOfPushes(40);
        assertTrue(cap.economy());
        cap.stop();
        cap.start();
        transport.last().events.opened();
        assertTrue(lastFrame("push.hello").getBoolean("economy"));
    }

    @Test public void theBudgetsAreSettings() {
        assertEquals(30, core.settings().get(PushSettings.BUDGET_WAKEUPS));
        assertEquals(10, core.settings().get(PushSettings.BUDGET_WAKE_LOCK));
        assertEquals(20, core.settings().get(PushSettings.BUDGET_CPU));
        assertEquals(60, core.settings().get(PushSettings.BUDGET_SAMPLE_MIN));
    }

    @Test public void withNoAndroidContextNothingStarts() throws Exception {
        CoreRuntime bare = TestCore.create(tmp.newFolder());
        PushReceiverCapability c = new PushReceiverCapability();
        bare.add(c);
        bare.prepare(new JSONObject());
        c.start();
        c.stop();
        assertTrue(TestCore.call(bare, "GET", "/push/status", null, null).isNull("link"));
        assertTrue(TestCore.call(bare, "GET", "/push/status", null, null).isNull("battery"));
    }
}
