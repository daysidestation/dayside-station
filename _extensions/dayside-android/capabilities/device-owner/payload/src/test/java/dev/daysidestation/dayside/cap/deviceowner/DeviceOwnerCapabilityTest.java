package dev.daysidestation.dayside.cap.deviceowner;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.api.DeviceOwner;
import dev.daysidestation.dayside.core.CoreRuntime;
import dev.daysidestation.dayside.core.UnsupportedException;
import dev.daysidestation.dayside.core.spi.DeviceAdminAccess;
import dev.daysidestation.dayside.core.testing.TestCore;

import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.util.ArrayList;
import java.util.List;

public class DeviceOwnerCapabilityTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private CoreRuntime core;
    private DeviceOwnerCapability cap;

    private static final class FakeDevice implements OwnerDevice {
        boolean admin, owner, feature = true;
        final List<String> calls = new ArrayList<>();
        @Override public boolean adminActive() { return admin; }
        @Override public boolean isOwner() { return owner; }
        @Override public boolean adminFeature() { return feature; }
        @Override public void lockNow() { calls.add("lockNow"); }
        @Override public void reboot() { calls.add("reboot"); }
        String wifiFailure;
        @Override public String saveWifi(String ssid, String psk) { calls.add("wifi " + ssid); return wifiFailure; }
        @Override public List<String> savedWifi() { return java.util.Arrays.asList("Home", "Hotspot"); }
    }

    /** A capability that applies owner policy, as lockdown and native-home do. */
    private static class FakeHolder implements dev.daysidestation.dayside.core.spi.OwnerPolicyHolder {
        final String name;
        String failRelease;
        final List<String> calls;
        FakeHolder(String name, List<String> calls) { this.name = name; this.calls = calls; }
        @Override public String name() { return name; }
        @Override public String releaseOwnerPolicy() { calls.add(name + " release"); return failRelease; }
        @Override public String resumeOwnerPolicy() { calls.add(name + " resume"); return null; }
    }

    @Before public void setUp() throws Exception {
        core = TestCore.create(tmp.newFolder());
        cap = new DeviceOwnerCapability();
        assertEquals("device-owner", cap.name());
        core.add(cap);
        core.prepare(new JSONObject());
    }

    @After public void tearDown() {
        cap.stop();
        TestCore.releaseMainThread();
    }

    private DeviceAdminAccess admin() { return core.services().find(DeviceAdminAccess.class); }

    @Test public void providesDeviceAdminAccessAndItsStatusRoute() {
        assertNotNull(admin());
        assertTrue(core.router().routes().contains("GET /device-owner"));
    }

    @Test public void withNoDevicePolicyServiceNothingIsClaimedAndNothingRuns() {
        // JVM: no Android context, so no device.
        assertFalse(admin().adminActive());
        assertFalse(admin().isOwner());
        assertFalse(admin().adminFeature());
        try {
            admin().reboot();
            fail("expected UnsupportedException");
        } catch (UnsupportedException e) {
            assertEquals("device owner required", e.getMessage());
        }
        try {
            admin().lockNow();
            fail("expected UnsupportedException");
        } catch (UnsupportedException e) {
            assertEquals("device admin required", e.getMessage());
        }
    }

    @Test public void rebootNeedsOwnerAndLockNowNeedsAnActiveAdmin() {
        FakeDevice d = new FakeDevice();
        cap.useDeviceForTest(d);
        d.admin = true;
        admin().lockNow();
        try {
            admin().reboot();
            fail("an admin that is not owner cannot reboot");
        } catch (UnsupportedException e) {
            assertEquals("device owner required", e.getMessage());
        }
        d.owner = true;
        admin().reboot();
        assertEquals(java.util.Arrays.asList("lockNow", "reboot"), d.calls);
    }

    @Test public void statusSaysWhatTheDeviceIsAndHowToSetAndReleaseIt() throws Exception {
        FakeDevice d = new FakeDevice();
        d.admin = true;
        d.owner = true;
        cap.useDeviceForTest(d);
        JSONObject r = TestCore.call(core, "GET", "/device-owner", null, null);
        assertEquals(200, r.getInt("_status"));
        assertTrue(r.getBoolean("ok"));
        assertTrue(r.getBoolean("deviceOwner"));
        assertTrue(r.getBoolean("adminActive"));
        assertTrue(r.getBoolean("adminFeature"));
        assertTrue(r.getString("adminComponent").endsWith("/" + DeviceOwner.ADMIN_RECEIVER));
        assertTrue(r.getString("setCommand").startsWith("adb shell dpm set-device-owner "));
        assertTrue(r.getString("releaseCommand").contains("-a " + DeviceOwner.RELEASE_ACTION + " -n "));
        assertTrue(r.getString("releaseCommand").endsWith("/" + DeviceOwner.RELEASE_RECEIVER));
        assertTrue("nothing was called on the device to answer", d.calls.isEmpty());
    }

    // ── owner policy: release and resume every holder behind one hold ────────

    private java.io.File payloadDir() { return core.shell().payloadDir(); }

    @Test public void releaseSetsTheHoldThenReleasesEveryHolderAndResumeClearsIt() throws Exception {
        FakeDevice d = new FakeDevice();
        d.owner = true;
        cap.useDeviceForTest(d);
        final List<String> calls = new ArrayList<>();
        core.services().provide(dev.daysidestation.dayside.core.spi.OwnerPolicyHolder.class, new FakeHolder("lockdown", calls) {
            @Override public String releaseOwnerPolicy() {
                calls.add("hold set: " + dev.daysidestation.dayside.api.OwnerHold.isSet(payloadDir()));
                return super.releaseOwnerPolicy();
            }
        });
        core.services().provide(dev.daysidestation.dayside.core.spi.OwnerPolicyHolder.class, new FakeHolder("native-home", calls));

        JSONObject r = TestCore.call(core, "POST", "/device-owner/release", null, null);
        assertEquals(200, r.getInt("_status"));
        assertTrue(r.getBoolean("released"));
        assertEquals("released by request", r.getString("ownerHold"));
        assertEquals(java.util.Arrays.asList("hold set: true", "lockdown release", "native-home release"), calls);
        assertEquals("released by request", TestCore.get(core, "/device-owner").getString("ownerHold"));

        calls.clear();
        JSONObject resumed = TestCore.call(core, "POST", "/device-owner/resume", null, null);
        assertEquals(200, resumed.getInt("_status"));
        assertEquals(java.util.Arrays.asList("lockdown resume", "native-home resume"), calls);
        assertTrue(TestCore.get(core, "/device-owner").isNull("ownerHold"));
        assertFalse(dev.daysidestation.dayside.api.OwnerHold.isSet(payloadDir()));
    }

    @Test public void aHolderThatFailsIsReportedAndTheOthersStillRelease() throws Exception {
        FakeDevice d = new FakeDevice();
        d.owner = true;
        cap.useDeviceForTest(d);
        final List<String> calls = new ArrayList<>();
        FakeHolder broken = new FakeHolder("lockdown", calls);
        broken.failRelease = "could not clear the lock-task packages";
        core.services().provide(dev.daysidestation.dayside.core.spi.OwnerPolicyHolder.class, broken);
        core.services().provide(dev.daysidestation.dayside.core.spi.OwnerPolicyHolder.class, new FakeHolder("native-home", calls));
        JSONObject r = TestCore.call(core, "POST", "/device-owner/release", null, null);
        assertEquals(500, r.getInt("_status"));
        assertEquals("release_incomplete", r.getString("error"));
        assertTrue(r.getString("message").startsWith("lockdown: could not clear"));
        assertTrue(calls.contains("native-home release"));
        assertTrue("the hold holds whatever failed", dev.daysidestation.dayside.api.OwnerHold.isSet(payloadDir()));
    }

    @Test public void releaseIsRefusedWhereThisAppIsNotOwnerAndThereIsNoRouteThatClearsOwnership() throws Exception {
        JSONObject r = TestCore.call(core, "POST", "/device-owner/release", null, null);
        assertEquals(409, r.getInt("_status"));
        assertEquals("not_device_owner", r.getString("error"));
        assertFalse(dev.daysidestation.dayside.api.OwnerHold.isSet(payloadDir()));
        for (String route : core.router().routes()) {
            assertFalse("ownership is cleared over adb only: " + route, route.contains("clear") || route.contains("/device-owner/remove"));
        }
    }

    @Test public void fallbackWifiIsSavedAsOwnerAndThePasswordIsNeverReturned() throws Exception {
        FakeDevice d = new FakeDevice();
        cap.useDeviceForTest(d);
        String body = "{\"ssid\":\"Hotspot\",\"psk\":\"correct horse\"}";
        assertEquals("device owner required", 501, TestCore.call(core, "POST", "/device-owner/wifi", null, body).getInt("_status"));
        d.owner = true;
        JSONObject r = TestCore.call(core, "POST", "/device-owner/wifi", null, body);
        assertEquals(200, r.getInt("_status"));
        assertTrue(r.getBoolean("saved"));
        assertFalse(r.toString().contains("correct horse"));
        assertFalse(((dev.daysidestation.dayside.core.testing.FakeShell) core.shell()).notes.toString().contains("correct horse"));
        assertEquals(java.util.Collections.singletonList("wifi Hotspot"), d.calls);
        d.wifiFailure = "the system refused the network";
        JSONObject refused = TestCore.call(core, "POST", "/device-owner/wifi", null, body);
        assertFalse(refused.getBoolean("ok"));
        assertEquals("wifi_not_saved", refused.getString("error"));
        assertEquals(2, TestCore.get(core, "/device-owner/wifi").getJSONArray("saved").length());
    }

    @Test public void aNetworkThatCannotBeWpa2IsRefusedBeforeAnythingIsSaved() {
        assertNull(DeviceOwnerCapability.wifiRefusal("Hotspot", "12345678"));
        assertNull(DeviceOwnerCapability.wifiRefusal("Hotspot", "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"));
        assertNotNull(DeviceOwnerCapability.wifiRefusal("", "12345678"));
        assertNotNull(DeviceOwnerCapability.wifiRefusal("Hotspot", "short"));
        assertNotNull(DeviceOwnerCapability.wifiRefusal("Hotspot", null));
        assertNotNull(DeviceOwnerCapability.wifiRefusal("Hot\"spot", "12345678"));
        assertNotNull(DeviceOwnerCapability.wifiRefusal("123456789012345678901234567890123", "12345678"));
        assertNotNull("64 characters that are not hex", DeviceOwnerCapability.wifiRefusal("Hotspot",
                "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz"));
    }
}
