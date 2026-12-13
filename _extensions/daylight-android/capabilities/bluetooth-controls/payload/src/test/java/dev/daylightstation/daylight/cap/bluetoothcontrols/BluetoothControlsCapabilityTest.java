package dev.daylightstation.daylight.cap.bluetoothcontrols;

import static org.junit.Assert.*;

import dev.daylightstation.daylight.core.CoreRuntime;
import dev.daylightstation.daylight.core.spi.PairingDialogExemption;
import dev.daylightstation.daylight.core.testing.TestCore;

import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class BluetoothControlsCapabilityTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    @Test public void registersEveryActionAndAnswersUnavailableBeforeStart() throws Exception {
        CoreRuntime core = TestCore.create(tmp.newFolder());
        new BluetoothControlsCapability().register(core);

        assertEquals("roles", core.settings().get("bluetooth.mode"));
        assertEquals(Boolean.FALSE, core.settings().get("bluetooth.systemPairingDialog"));
        for (String action : new String[] { "scan", "scan/stop", "pair", "unpair", "connect", "disconnect", "pairing", "power" }) {
            assertTrue(action, core.router().routes().contains("POST /bluetooth/" + action));
        }
        JSONObject state = TestCore.get(core, "/bluetooth");
        assertEquals(200, state.getInt("_status"));
        assertEquals("unavailable", state.getString("code"));
        assertEquals("unavailable", TestCore.call(core, "POST", "/bluetooth/scan", null, "{}").getString("code"));
        assertEquals(405, TestCore.get(core, "/bluetooth/scan").getInt("_status"));
        assertFalse("no pairing is in flight", core.services().find(PairingDialogExemption.class).allowed());
    }

    @Test public void theLinkRoutesRefuseWhileAnotherOwnerHoldsTheRepairLease() throws Exception {
        CoreRuntime core = TestCore.create(tmp.newFolder());
        new BluetoothControlsCapability().register(core);
        final org.json.JSONObject[] held = { null };
        final java.util.List<String> asked = new java.util.ArrayList<>();
        core.services().provide(dev.daylightstation.daylight.core.spi.RepairLeaseGate.class, (owner, force, route) -> {
            asked.add(route + " lease=" + owner + " force=" + force);
            if (held[0] == null || "doctor-person".equals(owner) || force) return null;
            return held[0];
        });
        assertEquals("no lease: as before", "unavailable", TestCore.call(core, "POST", "/bluetooth/pair", null, "{}").getString("code"));
        held[0] = new JSONObject("{\"ok\":false,\"code\":\"busy\",\"lease\":{\"owner\":\"backend-link\"}}");
        for (String action : new String[] { "power", "pair", "unpair", "connect", "disconnect" }) {
            JSONObject busy = TestCore.call(core, "POST", "/bluetooth/" + action, null, "{}");
            assertEquals(action, 409, busy.getInt("_status"));
            assertEquals(action, "busy", busy.getString("code"));
        }
        for (String action : new String[] { "scan", "scan/stop", "pairing" }) {
            assertEquals(action + " is not guarded", "unavailable", TestCore.call(core, "POST", "/bluetooth/" + action, null, "{}").getString("code"));
        }
        java.util.Map<String, String> asOwner = java.util.Collections.singletonMap("lease", "doctor-person");
        assertEquals("the holder passes", "unavailable", TestCore.call(core, "POST", "/bluetooth/pair", asOwner, "{}").getString("code"));
        java.util.Map<String, String> forced = java.util.Collections.singletonMap("force", "1");
        assertEquals("force passes", "unavailable", TestCore.call(core, "POST", "/bluetooth/pair", forced, "{}").getString("code"));
        assertTrue(asked.contains("/bluetooth/pair lease=doctor-person force=false"));
        assertTrue(asked.contains("/bluetooth/pair lease=null force=true"));
    }

    @Test public void startWithoutAnAndroidContextLeavesTheControlsUnavailableAndStopTwiceIsSafe() throws Exception {
        CoreRuntime core = TestCore.create(tmp.newFolder());
        BluetoothControlsCapability cap = new BluetoothControlsCapability();
        cap.register(core);
        cap.start();
        assertEquals("unavailable", TestCore.get(core, "/bluetooth").getString("code"));
        cap.stop();
        cap.stop();
    }

    @Test public void aModeOutsideTheTwoIsRefusedWhenSet() throws Exception {
        CoreRuntime core = TestCore.create(tmp.newFolder());
        core.add(new BluetoothControlsCapability());
        core.prepare(new JSONObject());
        JSONObject refused = TestCore.call(core, "POST", "/settings", null, "{\"key\":\"bluetooth.mode\",\"value\":\"gamepads\"}");
        assertEquals(400, refused.getInt("_status"));
        assertEquals("invalid_setting", refused.getString("error"));
        assertEquals("roles", core.settings().get("bluetooth.mode"));
        assertEquals(200, TestCore.call(core, "POST", "/settings", null, "{\"key\":\"bluetooth.mode\",\"value\":\"gamepad\"}").getInt("_status"));
    }

    @Test public void anUnusableModeLeavesThePayloadUpAndIsReportedInStatus() throws Exception {
        CoreRuntime core = TestCore.create(tmp.newFolder());
        BluetoothControlsCapability cap = new BluetoothControlsCapability();
        core.add(cap);
        core.prepare(new JSONObject());
        cap.startIn("gamepads", null);    // must not throw: a throw here takes the control port down
        JSONObject bt = TestCore.get(core, "/status").getJSONObject("bluetooth");
        assertFalse(bt.getBoolean("available"));
        assertTrue(bt.getString("error"), bt.getString("error").contains("gamepads"));
        JSONObject state = TestCore.get(core, "/bluetooth");
        assertEquals("unavailable", state.getString("code"));
        cap.stop();
        assertTrue(TestCore.get(core, "/status").getJSONObject("bluetooth").isNull("error"));
    }
}
