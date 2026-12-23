package dev.daysidestation.dayside.cap.quickinput;

import dev.daysidestation.dayside.core.backend.Http;
import org.json.JSONObject;
import org.junit.Test;
import java.util.Map;
import static org.junit.Assert.*;

public class MeetingClientTest {
    @Test public void sendsOnlyToResolvedFleetDeviceAndValidatesReceipt() throws Exception {
        String id = java.util.UUID.randomUUID().toString();
        String link = "https://zoom.us/w/123456789?pwd=synthetic";
        java.util.concurrent.atomic.AtomicInteger posts = new java.util.concurrent.atomic.AtomicInteger();
        Http fake = new Http() {
            public Reply get(String url) {
                assertEquals("https://home.example/api/v1/share/targets", url);
                return new Reply(200, "{\"phone\":true,\"targets\":[{\"id\":\"alias\",\"device\":\"fleet-tv\"},{\"id\":\"unknown\"}]}");
            }
            public Reply postJson(String url, String body) { throw new AssertionError(); }
            public Reply postFile(String u, String t, java.io.File f, Map<String,String> h) { throw new AssertionError(); }
            public Reply get(String url, Map<String,String> headers) {
                assertEquals("https://home.example/api/v1/device/fleet-tv/meetings/zoom", url);
                assertEquals("Bearer test", headers.get("Authorization"));
                assertEquals("fleet:phone", headers.get("X-Dayside-Device"));
                return new Reply(200, "{\"available\":true,\"wakeable\":true}");
            }
            public Reply postJson(String url, String body, Map<String,String> headers) {
                get(url, headers);
                if (posts.incrementAndGet() == 3) return new Reply(409, "{\"status\":\"conflict\",\"url\":\"pwd=synthetic\"}");
                try {
                    JSONObject post = new JSONObject(body);
                    assertEquals(2, post.length());
                    assertEquals(link, post.getString("url"));
                    return new Reply(200, new JSONObject().put("dispatchId", id).put("status","launched")
                            .put("observedInFront",true).toString());
                } catch (org.json.JSONException invalid) { throw new AssertionError(invalid); }
            }
        };
        MeetingClient client = new MeetingClient(fake, "https://home.example", "fleet:phone", "test", () -> true);
        ShareDirectory directory = new ShareDirectory(fake, path -> "https://home.example" + path, request -> {
            if ("screens".equals(new JSONObject(request).getString("op"))) {
                return "{\"ok\":true,\"items\":[{\"id\":\"fleet-tv\"}]}";
            }
            assertEquals("fleet-tv", new JSONObject(request).getString("device"));
            return "{\"ok\":true}";
        }, null, () -> 0L, () -> null);
        org.json.JSONArray rooms = client.targets(directory).getJSONArray("destinations");
        assertEquals(1, rooms.length());
        assertEquals("share-alias", rooms.getJSONObject(0).getString("id"));
        assertEquals("available", rooms.getJSONObject(0).getString("group"));
        assertEquals("fleet-tv", rooms.getJSONObject(0).getString("deviceId"));
        assertTrue(client.available("fleet-tv", true));
        assertFalse(client.available("../tv", false));
        assertEquals("launched", client.join("fleet-tv", link, id).getString("status"));
        assertEquals("unconfirmed", client.join("fleet-tv", link, java.util.UUID.randomUUID().toString()).getString("status"));
        JSONObject conflict = client.join("fleet-tv", link, id);
        assertEquals("conflict", conflict.getString("status"));
        assertFalse(conflict.toString().contains("pwd="));
        assertEquals("invalid", client.join("fleet-tv", "https://zoom.us/my/host", id).getString("status"));
        MeetingClient changed = new MeetingClient(fake, "https://home.example", "fleet:phone", "test", () -> false);
        assertFalse(changed.join("fleet-tv", link, id).getBoolean("ok"));
        assertEquals(3, posts.get());
    }
}
