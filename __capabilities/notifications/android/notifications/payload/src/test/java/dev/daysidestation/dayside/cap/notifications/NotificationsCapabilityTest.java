package dev.daysidestation.dayside.cap.notifications;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.core.CoreRuntime;
import dev.daysidestation.dayside.core.LinkEffect;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.spi.LinkHandler;
import dev.daysidestation.dayside.core.spi.LinkKeySource;
import dev.daysidestation.dayside.core.testing.FakeContext;
import dev.daysidestation.dayside.core.testing.FakeShell;
import dev.daysidestation.dayside.core.testing.TestCore;

import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public class NotificationsCapabilityTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private File dir;
    private CoreRuntime core;
    private NotificationsCapability cap;
    private String key;
    private final List<String> seen = new ArrayList<>();
    private final List<Boolean> keyedSeen = new ArrayList<>();
    private final PayloadPort port = PayloadPort.named(PayloadPort.LINKS);

    private LinkHandler handler(final String kind, final JSONObject answer) {
        return new LinkHandler() {
            @Override public String kind() { return kind; }
            @Override public JSONObject handle(String arg, Map<String, String> query) {
                seen.add(kind + " " + arg + " " + query);
                if ("nope".equals(arg)) throw new IllegalArgumentException("unknown thing 'nope'");
                if ("boom".equals(arg)) throw new IllegalStateException("broke");
                return answer;
            }
            @Override public JSONObject handle(String arg, Map<String, String> query, boolean keyed) throws Exception {
                keyedSeen.add(keyed);
                return handle(arg, query);
            }
        };
    }

    @Before public void setUp() throws Exception {
        dir = tmp.newFolder();
        core = TestCore.create(dir);
        cap = new NotificationsCapability();
        core.add(cap);
        core.services().provide(LinkHandler.class, handler("open", LinkEffect.toast("opened")));
        core.services().provide(LinkHandler.class, handler("action", LinkEffect.none()));
        core.prepare(new JSONObject());
        core.settings().set(Backend.BASE_URL, "https://kiosk.example");
        key = core.services().find(LinkKeySource.class).installKey();
    }

    @After public void tearDown() { cap.stop(); TestCore.releaseMainThread(); }

    private JSONObject link(String uri) throws Exception {
        return TestCore.call(core, "POST", "/link", null, new JSONObject().put("uri", uri).toString());
    }

    @Test public void dispatchesALinkToTheCapabilityThatOwnsItsKind() throws Exception {
        JSONObject r = link("dayside://open?path=/library");
        assertEquals(200, r.getInt("_status"));
        assertEquals("opened", r.getString("message"));
        assertEquals("[open  {path=/library}]", seen.toString());
    }

    @Test public void aKeyedLinkWithoutTheKeyIsRefusedAndNeverDispatched() throws Exception {
        JSONObject r = link("dayside://action/lights-off");
        assertEquals(403, r.getInt("_status"));
        assertEquals("forbidden", r.getString("error"));
        assertFalse(r.getBoolean("ok"));
        assertTrue(seen.isEmpty());
        assertEquals(403, link("dayside://action/lights-off#k=" + key.replace(key.charAt(0), 'x')).getInt("_status"));
        assertTrue(seen.isEmpty());
        assertEquals(200, link("dayside://action/lights-off#k=" + key).getInt("_status"));
        assertEquals("[action lights-off {}]", seen.toString());
    }

    @Test public void theHandlerIsToldWhetherTheLinkCarriedThisInstallsKey() throws Exception {
        link("dayside://open?path=/library");
        link("dayside://open?path=/library#k=" + key);
        link("dayside://open?path=/library#k=" + key.replace(key.charAt(0), 'x'));
        link("https://kiosk.example/library");
        link("dayside://action/lights-off#k=" + key);
        assertEquals("[false, true, false, false, true]", keyedSeen.toString());
        assertEquals("the key itself is never handed on", -1, seen.toString().indexOf(key));
    }

    @Test public void aKindNoCapabilityOwnsIsAMessageNotAnError() throws Exception {
        // A media link starts playback, so it is refused without this install's key.
        assertEquals(403, link("dayside://media/play?id=plex:1").getInt("_status"));
        JSONObject r = link("dayside://media/play?id=plex:1#k=" + key);
        assertEquals(200, r.getInt("_status"));
        assertEquals("toast", r.getString("effect"));
        assertEquals("Not available on this device", r.getString("message"));
    }

    @Test public void aMalformedLinkIsABadRequest() throws Exception {
        assertEquals(400, link("https://evil.example/").getInt("_status"));
        assertEquals(400, link("intent://x#Intent;end").getInt("_status"));
        assertEquals(400, TestCore.call(core, "POST", "/link", null, "{}").getInt("_status"));
        assertEquals(400, TestCore.call(core, "POST", "/link", null, "not json").getInt("_status"));
        assertTrue(seen.isEmpty());
    }

    @Test public void aLinkThatNamesSomethingUnknownIsRefused() throws Exception {
        JSONObject r = link("dayside://action/nope#k=" + key);
        assertEquals(400, r.getInt("_status"));
        assertEquals("bad_link", r.getString("error"));
        assertFalse(r.getBoolean("ok"));
    }

    @Test public void aHandlerThatBreaksIsAnAnswerNotACrash() throws Exception {
        JSONObject r = link("dayside://action/boom#k=" + key);
        assertEquals(500, r.getInt("_status"));
        assertEquals("failed", r.getString("error"));
    }

    @Test public void aLinkOfTheHouseholdSiteOpensItsPath() throws Exception {
        assertEquals(200, link("https://kiosk.example/media/channels?x=1").getInt("_status"));
        assertEquals("[open  {path=/media/channels?x=1}]", seen.toString());
    }

    @Test public void anExtraOriginCanBeAllowedBySetting() throws Exception {
        assertEquals(400, link("https://home.example/feed").getInt("_status"));
        core.settings().set("links.origins", "https://home.example, https://other.example");
        assertEquals(200, link("https://home.example/feed").getInt("_status"));
        try {
            core.settings().set("links.origins", "https://home.example, not-an-origin");
            fail("accepted a list with a part that has no origin");
        } catch (RuntimeException expected) {
            assertTrue(expected.getMessage(), expected.getMessage().contains("links.origins"));
        }
    }

    @Test public void everyRefusalIsLoggedWithoutTheLink() throws Exception {
        FakeShell shell = (FakeShell) core.shell();
        link("dayside://action/lights-off#k=wrong-key-wrong-key-wrong-key-wrong");
        link("https://evil.example/steal#k=" + key);
        String notes = shell.notes.toString();
        assertTrue(notes, notes.contains("LINK refused"));
        assertFalse(notes, notes.contains("evil.example"));
        assertFalse(notes, notes.contains(key));
        assertFalse(notes, notes.contains("wrong-key"));
    }

    @Test public void aFloodOfRefusedLinksDoesNotFloodTheLog() throws Exception {
        FakeShell shell = (FakeShell) core.shell();
        for (int i = 0; i < 200; i++) link("https://evil.example/" + i);
        assertTrue("wrote " + shell.notes.size() + " notes", shell.notes.size() <= 5);
    }

    @Test public void theKeyIsNotServedByAnyRoute() {
        for (String route : core.router().routes()) assertFalse(route, route.contains("key"));
    }

    @Test public void namesItself() {
        assertEquals("notifications", new NotificationsCapability().name());
    }

    // ── the port the installed link activity calls ────────────────────────────

    @Test public void startAttachesThePortAndStopDetachesItTwice() throws Exception {
        CoreRuntime withContext = TestCore.createWithContext(tmp.newFolder(), new FakeContext(tmp.newFolder()));
        NotificationsCapability started = new NotificationsCapability();
        withContext.add(started);
        withContext.services().provide(LinkHandler.class, handler("open", LinkEffect.front()));
        withContext.prepare(new JSONObject());
        withContext.settings().set(Backend.BASE_URL, "https://kiosk.example");
        started.start();
        try {
            assertTrue(port.ready());
            JSONObject answer = new JSONObject(port.call("{\"uri\":\"dayside://open?path=/feed\"}", 0));
            assertTrue(answer.getBoolean("ok"));
            assertEquals("front", answer.getString("effect"));
            JSONObject refused = new JSONObject(port.call("{\"uri\":\"https://evil.example/\"}", 0));
            assertFalse(refused.getBoolean("ok"));
            assertEquals("bad_link", refused.getString("error"));
            assertFalse("the port's answer carries no HTTP status", refused.has("_status"));
            assertFalse(new JSONObject(port.call("garbage", 0)).getBoolean("ok"));
        } finally {
            started.stop();
        }
        assertFalse(port.ready());
        started.stop();
        assertFalse(port.ready());
    }

    @Test public void aPayloadThatStopsLateDoesNotDetachItsSuccessor() throws Exception {
        NotificationsCapability next = new NotificationsCapability();
        CoreRuntime second = TestCore.create(tmp.newFolder());
        second.add(next);
        second.prepare(new JSONObject());
        cap.start();
        next.start();       // a swap: the new payload starts before the old one stops
        cap.stop();
        try {
            assertTrue(port.ready());
        } finally {
            next.stop();
        }
        assertFalse(port.ready());
    }

    // ── the key is made once and kept for the life of the install ─────

    /** A capability on its own core and clock: {@code now[0]} is its wall clock. */
    private NotificationsCapability onClock(File payloads, long[] now) throws Exception {
        CoreRuntime other = TestCore.create(payloads);
        NotificationsCapability c = new NotificationsCapability();
        c.clock = () -> now[0];
        other.add(c);
        other.services().provide(LinkHandler.class, handler("action", LinkEffect.none()));
        other.prepare(new JSONObject());
        return c;
    }

    private static int status(NotificationsCapability c, String uri) {
        return c.handle(uri).status;
    }

    @Test public void restartsAndDaysKeepTheKeySoPinnedShortcutsKeepWorking() throws Exception {
        final long[] now = { 1_000_000_000L };
        File payloads = tmp.newFolder();
        NotificationsCapability c = onClock(payloads, now);
        c.start();
        String first = c.installKey();
        c.stop();
        // Background jobs restart the payload many times a day, for weeks: the key stays.
        for (int i = 0; i < 96 * 30; i++) {
            now[0] += 15 * 60_000L;
            NotificationsCapability again = onClock(payloads, now);
            again.start();
            assertEquals("start " + i, first, again.installKey());
            again.stop();
        }
        // A cold start: the tap reaches a payload that has not run start() yet.
        NotificationsCapability cold = onClock(payloads, now);
        assertEquals(200, status(cold, "dayside://action/lights-off#k=" + first));
        assertEquals(first, cold.installKey());
    }

    @Test public void aClockSetBackKeepsTheKey() throws Exception {
        final long[] now = { 5_000_000_000L };
        File payloads = tmp.newFolder();
        NotificationsCapability c = onClock(payloads, now);
        c.start();
        String first = c.installKey();
        c.stop();
        now[0] -= 60 * 60_000L;
        NotificationsCapability back = onClock(payloads, now);
        back.start();
        assertEquals(first, back.installKey());
        back.stop();
    }

    @Test public void aKeyInTheQueryIsRefusedAndNeverLogged() throws Exception {
        FakeShell shell = (FakeShell) core.shell();
        assertEquals(403, link("dayside://action/lights-off?k=" + key).getInt("_status"));
        assertTrue(seen.isEmpty());
        assertFalse(shell.notes.toString(), shell.notes.toString().contains(key));
    }
    /** Capture starts from a keyed link or not at all: an input link from a page or another app never reaches its handler. */
    @Test public void anInputLinkWithoutTheKeyIsRefusedAndNeverReachesTheCaptureScreens() throws Exception {
        core.services().provide(LinkHandler.class, handler("input", LinkEffect.none()));
        core.services().provide(LinkHandler.class, handler("memo", LinkEffect.none()));
        for (String uri : new String[] { "dayside://input/voice?to=journal", "dayside://input/text?to=journal-note",
                "dayside://input/photo?to=meal-photo", "dayside://input/photo?to=meal-photo&k=" + key,
                "dayside://input/photo?to=meal-photo#k=" + key.replace(key.charAt(0), 'x'), "dayside://memo/new",
                "dayside://input/discard", "dayside://input/queue" }) {
            JSONObject r = link(uri);
            assertEquals(uri.replace(key, "KEY"), 403, r.getInt("_status"));
            assertEquals("forbidden", r.getString("error"));
        }
        assertTrue("nothing was dispatched", seen.isEmpty());
        assertEquals(200, link("dayside://input/photo?to=meal-photo#k=" + key).getInt("_status"));
        assertEquals("[input photo {to=meal-photo}]", seen.toString());
        assertEquals("[true]", keyedSeen.toString());
    }

    @Test public void aNoticeMayOpenAnInputLinkAndIsGivenTheKeyForIt() throws Exception {
        Notice n = Notice.of("input-queue", dev.daysidestation.dayside.core.spi.LocalNotices.UPLOADS, "Quick inputs", "1 input waiting to upload (Journal 1)",
                "dayside://input/queue", "Discard", "dayside://input/discard", key);
        assertEquals("dayside://input/queue#k=" + key, n.uri);
        assertEquals("dayside://input/discard#k=" + key, n.actionUri);
    }
}
