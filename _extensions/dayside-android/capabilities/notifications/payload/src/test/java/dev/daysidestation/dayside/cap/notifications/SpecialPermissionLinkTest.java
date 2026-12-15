package dev.daysidestation.dayside.cap.notifications;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.CoreRuntime;
import dev.daysidestation.dayside.core.SpecialPermissions;
import dev.daysidestation.dayside.core.testing.TestCore;

import org.json.JSONObject;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

public class SpecialPermissionLinkTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    static final class FakeSink implements NotificationsCapability.NoticeSink {
        final List<String> posted = new ArrayList<>();
        final List<Integer> cancelled = new ArrayList<>();
        @Override public void ensureChannels() { }
        @Override public void post(Notice notice) { posted.add(notice.id + " " + notice.uri); }
        @Override public void cancel(int androidId) { cancelled.add(androidId); }
        @Override public String permission() { return "granted"; }
    }

    static final class FakePlatform implements NotificationsCapability.PermissionPlatform {
        final Set<String> granted = new HashSet<>();
        Runnable foreground;
        @Override public boolean granted(String check) { return granted.contains(check); }
        @Override public void watchForeground(Runnable r) { foreground = r; }
        @Override public void unwatchForeground() { foreground = null; }
    }

    private CoreRuntime core;
    private FakeSink sink;
    private FakePlatform platform;
    private NotificationsCapability cap;

    @Before public void setUp() throws Exception {
        core = TestCore.create(tmp.newFolder());
        core.services().provide(SpecialPermissions.class, new SpecialPermissions(Arrays.asList(
                new SpecialPermissions.Entry("full-screen", "fullScreenIntent", "Full-screen alerts", "Over the lock screen.", "", "", false, java.util.Collections.<String>emptyList(), "push-receiver"),
                new SpecialPermissions.Entry("battery", "batteryUnrestricted", "Unrestricted battery", "In Doze.", "", "", false, java.util.Collections.<String>emptyList(), "push-receiver"),
                new SpecialPermissions.Entry("nfc", "nfcOn", "NFC", "Read stickers.", "Tap a sticker.", "Your home server only.", true, java.util.Collections.<String>emptyList(), "nfc-tap"))));
        sink = new FakeSink();
        platform = new FakePlatform();
        cap = new NotificationsCapability(sink, platform);
        core.add(cap);
        core.prepare(new JSONObject());
        cap.start();
    }

    @Test public void theFirstStartShowsOneNoticePerMissingGrant() {
        assertEquals(3, sink.posted.size());
        assertTrue(sink.posted.get(0), sink.posted.get(0).startsWith("perm-full-screen dayside://settings/permission/full-screen"));
    }

    @Test public void comingToTheFrontChecksAgainAndClearsWhatWasGranted() throws Exception {
        platform.granted.add("batteryUnrestricted");
        platform.foreground.run();
        long until = System.currentTimeMillis() + 5_000;
        while (sink.cancelled.isEmpty() && System.currentTimeMillis() < until) Thread.sleep(10);
        assertEquals(Arrays.asList(Notice.androidId("perm-battery")), sink.cancelled);
    }

    @Test public void theLinkOpensPermissionsAndDataAtTheEntryWithoutTheKey() {
        NotificationsCapability.Outcome o = cap.handle("dayside://settings/permission/full-screen");
        assertEquals(200, o.status);
        assertEquals("permissions", o.body.optString("effect"));
        assertEquals("permission/full-screen", o.body.optString("focus"));
    }

    @Test public void theBareLinkLocationAndKeysOpenThePageToo() {
        String[][] cases = { { "dayside://settings", "" }, { "dayside://settings/location", "location" },
                { "dayside://settings/keys", "keys" } };
        for (String[] c : cases) {
            NotificationsCapability.Outcome o = cap.handle(c[0]);
            assertEquals(c[0], 200, o.status);
            assertEquals(c[0], "permissions", o.body.optString("effect"));
            assertEquals(c[0], c[1], o.body.optString("focus"));
        }
    }

    @Test public void theLinkRefusesAnUnknownIdAndAnyOtherSettingsPath() {
        for (String link : new String[] { "dayside://settings/permission/telepathy", "dayside://settings/permission/",
                "dayside://settings/wifi", "dayside://settings/location/extra" }) {
            NotificationsCapability.Outcome o = cap.handle(link);
            assertEquals(link, 400, o.status);
            assertFalse(o.body.optBoolean("ok"));
        }
    }

    @Test public void theStatusRouteNamesEachId() throws Exception {
        JSONObject status = TestCore.call(core, "GET", "/notify/status", null, null);
        JSONObject special = status.getJSONObject("specialPermissions");
        assertFalse(special.getBoolean("full-screen"));
        assertFalse(special.getBoolean("battery"));
        assertFalse(special.getBoolean("nfc"));
    }

    @Test public void aSwitchableFeatureHasASwitchThatIsOnUntilTurnedOff() throws Exception {
        assertEquals(Boolean.TRUE, core.settings().get("feature.nfc.on"));
        try {
            core.settings().get("feature.battery.on");
            fail("only a switchable entry has a switch");
        } catch (dev.daysidestation.dayside.core.SettingsRegistry.UnknownSettingException expected) { }
        core.settings().set("feature.nfc.on", false);
        // Turning it off runs the checks again: its notice goes and its state says off.
        assertTrue(sink.cancelled.toString(), sink.cancelled.contains(Notice.androidId("perm-nfc")));
        JSONObject special = TestCore.call(core, "GET", "/notify/status", null, null).getJSONObject("specialPermissions");
        assertEquals("off", special.getString("nfc"));
        assertFalse(special.getBoolean("battery"));
    }

    @Test public void stopLetsGoOfTheWindowWatch() {
        cap.stop();
        assertNull(platform.foreground);
    }
}
