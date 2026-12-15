package dev.daysidestation.dayside.cap.usbkey;

import static org.junit.Assert.*;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.Rule;
import org.junit.rules.TemporaryFolder;

import dev.daysidestation.dayside.core.CoreRuntime;
import dev.daysidestation.dayside.core.testing.TestCore;

import java.io.File;

public class UsbKeyBookTest {
    @Rule public TemporaryFolder storage = new TemporaryFolder();

    @Test public void syncingRevocationsMergesAndPersistsAcrossRestart() throws Exception {
        File dir = storage.newFolder();
        CoreRuntime core = TestCore.create(dir);
        new UsbKeyCapability().register(core);
        String route = "/usb-key/revoke";
        assertEquals(200, TestCore.call(core, "POST", route, null, "{\"keyIds\":[\"second\"]}").getInt("_status"));
        assertEquals(200, TestCore.call(core, "POST", route, null, "{\"keyIds\":[\"first\"]}").getInt("_status"));
        CoreRuntime restarted = TestCore.create(dir);
        new UsbKeyCapability().register(restarted);
        assertEquals("first,second", restarted.settings().get(UsbKeyCapability.REVOKED));
    }

    private static JSONObject device(int vendor, int product, int... classes) throws Exception {
        JSONArray c = new JSONArray();
        for (int k : classes) c.put(k);
        return new JSONObject().put("vendorId", vendor).put("productId", product).put("deviceClass", 0)
                .put("interfaceClasses", c).put("product", "A key").put("secret", "never kept");
    }

    @Test public void aDeviceIsKeptToItsFactsAndNamedByKind() throws Exception {
        JSONObject key = UsbKeyBook.facts(device(0x1050, 0x0407, 3, 11));
        assertEquals("security-key", key.getString("kind"));
        assertFalse("nothing but the facts", key.has("secret"));
        assertEquals("storage", UsbKeyBook.facts(device(0x0781, 0x5581, 8)).getString("kind"));
        assertEquals("other", UsbKeyBook.facts(device(0x045e, 0x02ea, 3)).getString("kind"));
        assertNull(UsbKeyBook.facts(new JSONObject().put("vendorId", "x")));
        assertNull(UsbKeyBook.facts(null));
    }

    @Test public void theBookKeepsTheLastEventsNewestFirst() throws Exception {
        UsbKeyBook b = new UsbKeyBook();
        JSONObject key = UsbKeyBook.facts(device(0x1050, 1));
        for (int i = 0; i < UsbKeyBook.MAX + 5; i++) b.record(i, i % 2 == 0 ? "attached" : "detached", key);
        JSONArray r = b.recent();
        assertEquals(UsbKeyBook.MAX, r.length());
        assertEquals(UsbKeyBook.MAX + 4, r.getJSONObject(0).getLong("atMs"));
    }

    @Test public void thePortAnswersDoneWhateverItIsSent() throws Exception {
        UsbKeyCapability cap = new UsbKeyCapability();
        assertEquals("{\"effect\":\"done\"}", cap.handle("not json"));
    }
}
