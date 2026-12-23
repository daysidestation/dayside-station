package dev.daysidestation.dayside.cap.notifications;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.api.PayloadPort;
import dev.daysidestation.dayside.core.CoreRuntime;
import dev.daysidestation.dayside.core.SpecialPermissions;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.spi.DeviceKeys;
import dev.daysidestation.dayside.core.spi.LocationStatus;
import dev.daysidestation.dayside.core.testing.TestCore;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.util.Arrays;

public class PrivacyRouteTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    private CoreRuntime core;
    private SpecialPermissionLinkTest.FakePlatform platform;
    private NotificationsCapability cap;

    @Before public void setUp() throws Exception {
        core = TestCore.create(tmp.newFolder());
        core.services().provide(SpecialPermissions.class, new SpecialPermissions(Arrays.asList(
                new SpecialPermissions.Entry("battery", "batteryUnrestricted", "Unrestricted battery", "In Doze.",
                        "Keeps alerts on time.", "Nothing leaves the phone.", false, java.util.Collections.<String>emptyList(), "push-receiver"),
                new SpecialPermissions.Entry("nfc", "nfcOn", "NFC", "Read stickers.",
                        "Tap a sticker.", "Your home server only.", true, java.util.Collections.<String>emptyList(), "nfc-tap"))));
        platform = new SpecialPermissionLinkTest.FakePlatform();
        platform.granted.add("nfcOn");
        cap = new NotificationsCapability(new SpecialPermissionLinkTest.FakeSink(), platform);
        core.add(cap);
        core.prepare(new JSONObject());
        core.settings().set(Backend.BASE_URL, "https://home.example:3111");
    }

    @After public void tearDown() { cap.stop(); }

    private void provideLocationAndKeys() throws Exception {
        core.services().provide(LocationStatus.class, () -> {
            try { return new JSONObject().put("ok", true).put("state", "refused").put("detail", "not_allowed").put("waiting", 4); }
            catch (Exception e) { throw new IllegalStateException(e); }
        });
        core.services().provide(DeviceKeys.class, () -> {
            try {
                return new JSONArray().put(new JSONObject().put("purpose", "device").put("keyId", "k-dev").put("status", "active"))
                        .put(new JSONObject().put("purpose", "biometric").put("keyId", "k-bio").put("status", "pending"));
            } catch (Exception e) { throw new IllegalStateException(e); }
        });
    }

    @Test public void listsEveryEntryWithItsUseDestinationSwitchAndGrant() throws Exception {
        provideLocationAndKeys();
        JSONObject p = TestCore.get(core, "/privacy");
        assertEquals(200, p.getInt("_status"));
        assertTrue(p.getBoolean("ok"));
        assertEquals("https://home.example:3111", p.getString("server"));
        JSONArray entries = p.getJSONArray("entries");
        assertEquals(2, entries.length());
        JSONObject battery = entries.getJSONObject(0);
        assertEquals("battery", battery.getString("id"));
        assertEquals("Unrestricted battery", battery.getString("label"));
        assertEquals("Keeps alerts on time.", battery.getString("uses"));
        assertEquals("Nothing leaves the phone.", battery.getString("sendsTo"));
        assertFalse(battery.getBoolean("switchable"));
        assertTrue("a feature without a switch is on", battery.getBoolean("on"));
        assertFalse(battery.getBoolean("granted"));
        assertEquals("push-receiver", battery.getString("capability"));
        assertEquals("the page's Android settings button opens this check's screen", "batteryUnrestricted", battery.getString("check"));
        JSONObject nfc = entries.getJSONObject(1);
        assertTrue(nfc.getBoolean("switchable"));
        assertTrue(nfc.getBoolean("on"));
        assertTrue(nfc.getBoolean("granted"));

        JSONObject location = p.getJSONObject("location");
        assertEquals("refused", location.getString("state"));
        assertEquals("not_allowed", location.getString("detail"));
        assertEquals("only the state and its detail", 2, location.length());
        JSONArray keys = p.getJSONArray("keys");
        assertEquals(2, keys.length());
        assertEquals("biometric", keys.getJSONObject(1).getString("purpose"));
        assertEquals("pending", keys.getJSONObject(1).getString("status"));
        assertEquals("k-bio", keys.getJSONObject(1).getString("keyId"));
    }

    @Test public void withoutLocationOrKeysThoseAreNullAndEmpty() throws Exception {
        JSONObject p = TestCore.get(core, "/privacy");
        assertTrue(p.isNull("location"));
        assertEquals(0, p.getJSONArray("keys").length());
    }

    @Test public void withNoBackendTheServerIsEmpty() throws Exception {
        core.settings().reset(Backend.BASE_URL);
        assertEquals("", TestCore.get(core, "/privacy").getString("server"));
    }

    @Test public void postFlipsTheSwitchAndTheNextListShowsIt() throws Exception {
        JSONObject r = TestCore.call(core, "POST", "/privacy", null, "{\"id\":\"nfc\",\"on\":false}");
        assertEquals(200, r.getInt("_status"));
        assertFalse(r.getBoolean("on"));
        assertEquals(Boolean.FALSE, core.settings().get("feature.nfc.on"));
        JSONObject nfc = TestCore.get(core, "/privacy").getJSONArray("entries").getJSONObject(1);
        assertFalse(nfc.getBoolean("on"));
        TestCore.call(core, "POST", "/privacy", null, "{\"id\":\"nfc\",\"on\":true}");
        assertTrue(TestCore.get(core, "/privacy").getJSONArray("entries").getJSONObject(1).getBoolean("on"));
    }

    @Test public void postOnAnEntryWithoutASwitchIs400() throws Exception {
        assertEquals(400, TestCore.call(core, "POST", "/privacy", null, "{\"id\":\"battery\",\"on\":false}").getInt("_status"));
    }

    @Test public void postOnAnUnknownIdOrWithoutOnIs400() throws Exception {
        assertEquals(400, TestCore.call(core, "POST", "/privacy", null, "{\"id\":\"telepathy\",\"on\":false}").getInt("_status"));
        assertEquals(400, TestCore.call(core, "POST", "/privacy", null, "{\"id\":\"nfc\"}").getInt("_status"));
        assertEquals(Boolean.TRUE, core.settings().get("feature.nfc.on"));
    }

    @Test public void thePortAnswersTheSameAsTheRoutes() throws Exception {
        cap.start();
        PayloadPort port = PayloadPort.named(NotificationsCapability.PRIVACY_PORT);
        JSONObject listed = new JSONObject(port.call("{\"op\":\"get\"}", 1000));
        assertEquals(2, listed.getJSONArray("entries").length());
        JSONObject set = new JSONObject(port.call("{\"op\":\"set\",\"id\":\"nfc\",\"on\":false}", 1000));
        assertTrue(set.getBoolean("ok"));
        assertEquals(Boolean.FALSE, core.settings().get("feature.nfc.on"));
        JSONObject refused = new JSONObject(port.call("{\"op\":\"set\",\"id\":\"battery\",\"on\":false}", 1000));
        assertFalse(refused.getBoolean("ok"));
    }
}
