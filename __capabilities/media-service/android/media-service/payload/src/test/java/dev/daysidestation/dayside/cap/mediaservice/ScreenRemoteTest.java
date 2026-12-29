package dev.daysidestation.dayside.cap.mediaservice;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.backend.Http;

import org.json.JSONObject;
import org.junit.Test;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public class ScreenRemoteTest {
    @Test public void startStatusReadsOnlySuccessfulDeviceReplies() throws Exception {
        body = "{\"ok\":true,\"status\":{\"phase\":\"started\"}}";
        assertEquals("started", remote.startStatus("tablet").getJSONObject("status").getString("phase"));
        assertEquals("GET https://home.example/api/v1/device/tablet/start-status", calls.get(0));
        status = 503;
        assertFalse(remote.startStatus("tablet").has("status"));
    }

    private final List<String> calls = new ArrayList<>();
    private int status = 200;
    private String body = "{\"ok\":true}";

    private final Http http = new Http() {
        @Override public Reply get(String url) { calls.add("GET " + url); return new Reply(status, body); }
        @Override public Reply postJson(String url, String json) { calls.add("POST " + url + " " + json); return new Reply(status, body); }
        @Override public Reply putJson(String url, String json) { calls.add("PUT " + url + " " + json); return new Reply(status, body); }
        @Override public Reply postFile(String url, String contentType, File file, Map<String, String> headers) {
            throw new AssertionError("no uploads");
        }
    };

    private final ScreenRemote remote = new ScreenRemote(http, path -> "https://home.example" + path, () -> "Phone", () -> "cmd-1")
            .withAside(followed -> { });

    /** The same rule as the web fleet: content control or fleet: true. Only id and name leave. */
    @Test public void screensAreTheDevicesWithContentControlOrAFleetFlag() throws Exception {
        body = "{\"devices\":{"
                + "\"office-tv\":{\"name\":\"Office Screen\",\"type\":\"linux-pc\",\"content_control\":{\"provider\":\"x\"},\"host\":\"10.0.0.5\"},"
                + "\"garage-tv\":{\"fleet\":true},"
                + "\"phone\":{},"
                + "\"printer\":{\"name\":\"Printer\",\"type\":\"laser-printer\"},"
                + "\"Bad Id\":{\"fleet\":true}}}";
        JSONObject reply = remote.screens();
        assertEquals("GET https://home.example/api/v1/device/config", calls.get(0));
        assertEquals(2, reply.getJSONArray("items").length());
        Map<String, String> names = new java.util.HashMap<>();
        Map<String, String> types = new java.util.HashMap<>();
        for (int i = 0; i < 2; i++) {
            JSONObject item = reply.getJSONArray("items").getJSONObject(i);
            assertEquals(3, item.length());
            names.put(item.getString("id"), item.getString("name"));
            types.put(item.getString("id"), item.getString("type"));
        }
        assertEquals("Office Screen", names.get("office-tv"));
        assertEquals("garage-tv", names.get("garage-tv"));
        assertEquals("linux-pc", types.get("office-tv"));
        assertEquals("", types.get("garage-tv"));
        assertFalse("hosts never leave the payload", reply.toString().contains("10.0.0.5"));
    }

    @Test public void playingUsesTheCurrentCredentialOnlyOnItsExactRequest() throws Exception {
        java.util.concurrent.atomic.AtomicReference<String> token = new java.util.concurrent.atomic.AtomicReference<>("first");
        List<Map<String, String>> headers = new ArrayList<>();
        Http transport = new Http() {
            @Override public Reply get(String url) {
                if (url.contains("/activities")) return new Reply(403, "");   // read as the owner, tested in DeviceActivitiesTest
                calls.add(url);
                headers.add(java.util.Collections.emptyMap());
                return new Reply(200, "{\"devices\": [\"office-tv\"]}");
            }
            @Override public Reply get(String url, Map<String, String> requestHeaders) {
                calls.add(url);
                headers.add(requestHeaders);
                return new Reply(200, "{\"devices\": [\"office-tv\"]}");
            }
            @Override public Reply postJson(String url, String json) { throw new AssertionError(); }
            @Override public Reply putJson(String url, String json) { throw new AssertionError(); }
            @Override public Reply postFile(String url, String contentType, File file, Map<String, String> requestHeaders) {
                throw new AssertionError();
            }
        };
        ScreenRemote phone = new ScreenRemote(transport, path -> "https://home.example" + path, () -> "Phone")
                .withPlayingCredential(requestUrl -> {
                    assertEquals("https://home.example/api/v1/device/playing", requestUrl);
                    return token.get();
                });
        assertEquals("office-tv", phone.playing().getJSONArray("devices").getString(0));
        token.set("rotated");
        phone.playing();
        phone.mix("office-tv");
        token.set("");
        phone.playing();
        assertEquals(java.util.Arrays.asList("https://home.example/api/v1/device/playing", "https://home.example/api/v1/device/playing",
                "https://home.example/api/v1/device/office-tv/mix", "https://home.example/api/v1/device/playing"), calls);
        assertEquals("Bearer first", headers.get(0).get("Authorization"));
        assertEquals("Bearer rotated", headers.get(1).get("Authorization"));
        assertTrue(headers.get(2).isEmpty());
        assertTrue(headers.get(3).isEmpty());
    }

    @Test public void aPlayingScreenAnswersItsSnapshot() throws Exception {
        body = "{\"state\":\"playing\",\"position\":12}";
        JSONObject reply = remote.session("office-tv");
        assertEquals("GET https://home.example/api/v1/device/office-tv/session?view=remote", calls.get(0));
        assertEquals(200, reply.getInt("status"));
        assertEquals("playing", reply.getJSONObject("snapshot").getString("state"));
    }

    @Test public void thePicturesOwnSongsGetTheirCoversTheSameWay() throws Exception {
        body = "{\"state\":\"playing\",\"meta\":{\"sound\":{\"upcoming\":[{\"thumbnail\":\"/api/v1/display/plex/1\"},{\"thumbnail\":\"https://evil.example/x.png\"}]}}}";
        org.json.JSONArray songs = remote.session("office-tv").getJSONObject("snapshot").getJSONObject("meta").getJSONObject("sound").getJSONArray("upcoming");
        assertEquals("https://home.example/api/v1/display/plex/1", songs.getJSONObject(0).getString("thumbnail"));
        assertFalse(songs.getJSONObject(1).has("thumbnail"));
    }

    @Test public void thumbnailsBecomeBackendUrlsAndForeignOnesAreDropped() throws Exception {
        body = "{\"state\":\"playing\",\"currentItem\":{\"thumbnail\":\"/api/v1/display/share:s1\"},"
                + "\"queue\":{\"items\":[{\"thumbnail\":\"https://evil.example/x.png\"},{\"thumbnail\":\"//evil.example/y\"}]}}";
        JSONObject snap = remote.session("office-tv").getJSONObject("snapshot");
        assertEquals("https://home.example/api/v1/display/share:s1", snap.getJSONObject("currentItem").getString("thumbnail"));
        assertFalse(snap.getJSONObject("queue").getJSONArray("items").getJSONObject(0).has("thumbnail"));
        assertFalse(snap.getJSONObject("queue").getJSONArray("items").getJSONObject(1).has("thumbnail"));
    }

    /** Off: the last snapshot it sent comes back as the snapshot, with when it was seen. */
    @Test public void anOffScreenAnswersItsLastKnownSnapshot() throws Exception {
        status = 503;
        body = "{\"offline\":true,\"lastKnown\":{\"state\":\"paused\"},\"lastSeenAt\":\"2026-11-25T20:00:00Z\"}";
        JSONObject reply = remote.session("office-tv");
        assertEquals(503, reply.getInt("status"));
        assertEquals("paused", reply.getJSONObject("snapshot").getString("state"));
        assertEquals("2026-11-25T20:00:00Z", reply.getString("lastSeenAt"));
    }

    @Test public void idleAndNeverSeenAreStatusesNotFailures() throws Exception {
        status = 204; body = "";
        assertFalse(remote.session("office-tv").has("snapshot"));
        status = 404; body = "{\"code\":\"DEVICE_NOT_FOUND\"}";
        assertEquals(404, remote.session("office-tv").getInt("status"));
    }

    /** A backend failure, or a 503 that is not a screen being off, is not "off". */
    @Test public void aBackendFailureIsNotAScreenThatIsOff() throws Exception {
        status = 500; body = "boom";
        assertEquals(500, remote.session("office-tv").getInt("status"));
        status = 503; body = "{\"ok\":false,\"error\":\"sessions not configured\"}";
        JSONObject r = remote.session("office-tv");
        assertEquals(500, r.getInt("status"));
        assertFalse(r.has("snapshot"));
        assertEquals(503, r.getInt("backendStatus"));
        assertTrue(r.getBoolean("restarting"));
    }

    /** A deploy restart's proxy answer keeps its raw status and is marked as a restart; a real 500 is not. */
    @Test public void aProxyAnswerDuringARestartIsMarkedRestarting() throws Exception {
        status = 502; body = "<html>Bad Gateway</html>";
        JSONObject r = remote.session("office-tv");
        assertEquals(500, r.getInt("status"));
        assertEquals(502, r.getInt("backendStatus"));
        assertTrue(r.getBoolean("restarting"));
        status = 500; body = "boom";
        r = remote.session("office-tv");
        assertEquals(500, r.getInt("backendStatus"));
        assertFalse(r.has("restarting"));
    }

    @Test(expected = MediaApi.Refused.class)
    public void anyOtherStatusIsARefusal() throws Exception {
        status = 418;
        remote.session("office-tv");
    }

    @Test public void aCommandSentButNotAnsweredSaysSoAndIsNotRetried() throws Exception {
        ScreenRemote slow = new ScreenRemote(new Http() {
            @Override public Reply get(String url) { throw new AssertionError(); }
            @Override public Reply postJson(String url, String json) throws java.io.IOException {
                calls.add("POST " + url);
                throw new java.net.SocketTimeoutException("read timed out");
            }
            @Override public Reply postFile(String url, String c, File f, Map<String, String> h) { throw new AssertionError(); }
        }, path -> "https://home.example" + path, () -> "Phone", () -> "cmd-9");
        JSONObject r = slow.command(new JSONObject().put("device", "office-tv").put("command", "transport").put("action", "pause"));
        assertTrue(r.getBoolean("ok"));
        assertFalse(r.getBoolean("accepted"));
        assertEquals("no_answer", r.getString("code"));
        assertEquals(1, calls.size());
    }

    @Test(expected = IllegalArgumentException.class)
    public void aDeviceIdIsNeverAPath() throws Exception {
        remote.session("../config");
    }

    @Test public void aSeekIsATransportCommandWithItsIdAndThisDevicesName() throws Exception {
        JSONObject reply = remote.command(new JSONObject().put("device", "office-tv").put("command", "transport")
                .put("action", "seekAbs").put("value", 42.5));
        String call = calls.get(0);
        assertTrue(call, call.startsWith("POST https://home.example/api/v1/device/office-tv/session/transport "));
        JSONObject sent = new JSONObject(call.substring(call.indexOf('{')));
        assertEquals("cmd-1", sent.getString("commandId"));
        assertEquals("seekAbs", sent.getString("action"));
        assertEquals(42.5, sent.getDouble("value"), 0);
        assertEquals("Phone", sent.getJSONObject("origin").getString("name"));
        assertTrue(reply.getBoolean("accepted"));
        assertEquals("cmd-1", reply.getString("commandId"));
    }

    @Test public void pauseSendsNoValue() throws Exception {
        remote.command(new JSONObject().put("device", "office-tv").put("command", "transport").put("action", "pause"));
        assertFalse(calls.get(0).contains("\"value\""));
    }

    @Test public void queueJumpAndRemoveNameTheEntryNotTheContent() throws Exception {
        remote.command(new JSONObject().put("device", "office-tv").put("command", "queue").put("queueOp", "jump").put("queueItemId", "q7"));
        assertTrue(calls.get(0), calls.get(0).startsWith("POST https://home.example/api/v1/device/office-tv/session/queue/jump "));
        assertTrue(calls.get(0).contains("\"queueItemId\":\"q7\""));
        remote.command(new JSONObject().put("device", "office-tv").put("command", "queue").put("queueOp", "clear"));
        assertTrue(calls.get(1).startsWith("POST https://home.example/api/v1/device/office-tv/session/queue/clear "));
    }

    @Test public void aDpadPressPostsToTheScreensInputRoute() throws Exception {
        remote.command(new JSONObject().put("device", "livingroom-tv").put("command", "input").put("action", "navigate").put("direction", "left"));
        remote.command(new JSONObject().put("device", "livingroom-tv").put("command", "input").put("action", "select").put("direction", "up"));
        assertTrue(calls.get(0), calls.get(0).startsWith("POST https://home.example/api/v1/device/livingroom-tv/input "));
        JSONObject first = new JSONObject(calls.get(0).substring(calls.get(0).indexOf('{')));
        assertEquals("navigate", first.getString("action"));
        assertEquals("left", first.getString("direction"));
        assertEquals("Phone", first.getJSONObject("origin").getString("name"));
        assertFalse("only navigate carries a direction", calls.get(1).contains("direction"));
        String[][] bad = { {"action", "navigate"}, {"action", "type"} };
        for (String[] b : bad) {
            try { remote.command(new JSONObject().put("device", "tv").put("command", "input").put(b[0], b[1])); fail(b[1]); }
            catch (IllegalArgumentException expected) { }
        }
        assertEquals(2, calls.size());
    }

    /** Stop and go home sends the Home input; the allow-list refused it once, so no Home press ever left the phone. */
    @Test public void homeIsAnInputTheScreenAccepts() throws Exception {
        remote.command(new JSONObject().put("device", "yellow-room-tablet").put("command", "input").put("action", "home"));
        assertTrue(calls.get(0), calls.get(0).startsWith("POST https://home.example/api/v1/device/yellow-room-tablet/input "));
        assertEquals("home", new JSONObject(calls.get(0).substring(calls.get(0).indexOf('{'))).getString("action"));
        assertFalse("only navigate carries a direction", calls.get(0).contains("direction"));
    }

    @Test public void aReorderSendsTheNewOrderById() throws Exception {
        remote.command(new JSONObject().put("device", "office-tv").put("command", "queue").put("queueOp", "reorder")
                .put("items", new org.json.JSONArray().put("q2").put("q1")));
        assertTrue(calls.get(0), calls.get(0).startsWith("POST https://home.example/api/v1/device/office-tv/session/queue/reorder "));
        assertTrue(calls.get(0).contains("\"items\":[\"q2\",\"q1\"]"));
    }

    @Test public void shuffleRepeatAndVolumeArePuts() throws Exception {
        remote.command(new JSONObject().put("device", "office-tv").put("command", "shuffle").put("enabled", true));
        remote.command(new JSONObject().put("device", "office-tv").put("command", "repeat").put("mode", "all"));
        remote.command(new JSONObject().put("device", "office-tv").put("command", "volume").put("level", 30));
        assertTrue(calls.get(0).startsWith("PUT https://home.example/api/v1/device/office-tv/session/shuffle "));
        assertTrue(calls.get(0).contains("\"enabled\":true"));
        assertTrue(calls.get(1).contains("/session/repeat ") && calls.get(1).contains("\"mode\":\"all\""));
        assertTrue(calls.get(2).contains("/session/volume ") && calls.get(2).contains("\"level\":30"));
    }

    /** The screen did not confirm: handed back with the backend's code, and not sent again. */
    @Test public void anUnconfirmedCommandIsReportedOnce() throws Exception {
        status = 502;
        body = "{\"ok\":false,\"error\":\"no ack\",\"code\":\"DEVICE_REFUSED\"}";
        JSONObject reply = remote.command(new JSONObject().put("device", "office-tv").put("command", "transport").put("action", "play"));
        assertFalse(reply.getBoolean("accepted"));
        assertEquals(502, reply.getInt("status"));
        assertEquals("DEVICE_REFUSED", reply.getString("code"));
        assertEquals(1, calls.size());
    }

    @Test public void unknownKindsActionsAndOpsAreRefusedBeforeSending() throws Exception {
        String[][] bad = {
                {"command", "system"}, {"command", "transport", "action", "goLive"},
                {"command", "queue", "queueOp", "play-now"}, {"command", "repeat", "mode", "sometimes"},
        };
        for (String[] b : bad) {
            JSONObject r = new JSONObject().put("device", "office-tv");
            for (int i = 0; i < b.length; i += 2) r.put(b[i], b[i + 1]);
            try { remote.command(r); fail(r.toString()); } catch (IllegalArgumentException expected) { }
        }
        try { remote.command(new JSONObject().put("device", "office-tv").put("command", "volume").put("level", 101)); fail(); }
        catch (IllegalArgumentException expected) { }
        assertTrue(calls.isEmpty());
    }

    /** A browser open as a screen (/screen/adhoc) is listed while it reports in; a stale or odd one is not. */
    @Test public void liveBrowserScreensJoinTheList() throws Exception {
        long now = java.time.OffsetDateTime.parse("2026-11-26T09:00:00Z").toInstant().toEpochMilli();
        List<String> seen = new ArrayList<>();
        Http byUrl = new Http() {
            @Override public Reply get(String url) {
                seen.add(url);
                if (url.endsWith("/api/v1/device/config")) return new Reply(200, "{\"devices\":{\"office-tv\":{\"fleet\":true}}}");
                return new Reply(200, "{\"screens\":["
                        + "{\"id\":\"browser:abcd1234ef\",\"name\":\"MacBook\",\"type\":\"browser\",\"lastSeen\":\"2026-11-26T08:59:10Z\"},"
                        + "{\"id\":\"browser:stale0001\",\"name\":\"Old tab\",\"lastSeen\":\"2026-11-26T08:40:00Z\"},"
                        + "{\"id\":\"browser:online01\",\"name\":\"\",\"online\":true},"
                        + "{\"id\":\"browser:x\",\"name\":\"Bad\",\"online\":true},"
                        + "{\"id\":\"office-tv\",\"name\":\"Office\",\"online\":true}]}");
            }
            @Override public Reply postJson(String url, String json) { seen.add("POST " + url); return new Reply(200, "{\"ok\":true}"); }
            @Override public Reply postFile(String url, String contentType, File file, Map<String, String> headers) { throw new AssertionError(); }
        };
        ScreenRemote r = new ScreenRemote(byUrl, path -> "https://home.example" + path, () -> "Phone", () -> "cmd-1", () -> now);
        org.json.JSONArray items = r.screens().getJSONArray("items");
        assertEquals(3, items.length());
        assertEquals("office-tv", items.getJSONObject(0).getString("id"));
        assertEquals("browser:abcd1234ef", items.getJSONObject(1).getString("id"));
        assertEquals("MacBook", items.getJSONObject(1).getString("name"));
        assertEquals("browser", items.getJSONObject(1).getString("type"));
        assertEquals("Browser", items.getJSONObject(2).getString("name"));

        // Its session and its D-pad go to the device routes with the colon encoded.
        r.session("browser:abcd1234ef");
        assertTrue(seen.contains("https://home.example/api/v1/device/browser%3Aabcd1234ef/session?view=remote"));
        r.command(new JSONObject().put("device", "browser:abcd1234ef").put("command", "input").put("action", "select"));
        assertTrue(seen.toString(), seen.contains("POST https://home.example/api/v1/device/browser%3Aabcd1234ef/input"));
    }

    /** devices.yml short_name rides along as shortName; a device without one has no shortName. */
    @Test public void aScreensShortNameComesFromItsConfig() throws Exception {
        body = "{\"devices\":{"
                + "\"yellow-room-tablet\":{\"name\":\"Piano Tablet\",\"short_name\":\" Piano \",\"fleet\":true},"
                + "\"office-tv\":{\"name\":\"Office Screen\",\"fleet\":true},"
                + "\"den-tv\":{\"name\":\"Den TV\",\"short_name\":\"\",\"fleet\":true}}}";
        org.json.JSONArray items = remote.screens().getJSONArray("items");
        Map<String, JSONObject> byId = new java.util.HashMap<>();
        for (int i = 0; i < items.length(); i++) byId.put(items.getJSONObject(i).getString("id"), items.getJSONObject(i));
        assertEquals("Piano", byId.get("yellow-room-tablet").getString("shortName"));
        assertFalse(byId.get("office-tv").has("shortName"));
        assertFalse(byId.get("den-tv").has("shortName"));
    }

    /** devices.yml preposition rides along as "in" or "on"; YAML's true is "on"; unset or junk is left out. */
    @Test public void aScreensPrepositionComesFromItsConfig() throws Exception {
        body = "{\"devices\":{"
                + "\"yellow-room-tablet\":{\"name\":\"Piano Tablet\",\"preposition\":true,\"fleet\":true},"
                + "\"office-tv\":{\"name\":\"Office Screen\",\"preposition\":\"in\",\"fleet\":true},"
                + "\"garage-tv\":{\"name\":\"Garage\",\"preposition\":\"under\",\"fleet\":true},"
                + "\"den-tv\":{\"name\":\"Den TV\",\"fleet\":true}}}";
        org.json.JSONArray items = remote.screens().getJSONArray("items");
        Map<String, JSONObject> byId = new java.util.HashMap<>();
        for (int i = 0; i < items.length(); i++) byId.put(items.getJSONObject(i).getString("id"), items.getJSONObject(i));
        assertEquals("on", byId.get("yellow-room-tablet").getString("preposition"));
        assertEquals("in", byId.get("office-tv").getString("preposition"));
        assertFalse(byId.get("garage-tv").has("preposition"));
        assertFalse(byId.get("den-tv").has("preposition"));
    }

    /** Home's screen list says what a screen's command handler takes; the phone carries it as said, or not at all. */
    @Test public void aScreensAdvertisedCapabilitiesRideAlongAsHomeSaidThem() throws Exception {
        Http byUrl = new Http() {
            @Override public Reply get(String url) {
                if (url.endsWith("/api/v1/device/config")) return new Reply(200, "{\"devices\":{\"garage-tv\":{\"fleet\":true},\"office-tv\":{\"fleet\":true},\"den-tv\":{\"fleet\":true}}}");
                if (url.endsWith("/api/v1/media/screens")) return new Reply(200, "{\"screens\":["
                        + "{\"id\":\"fleet:garage-tv\",\"screenId\":\"garage-tv\",\"wakeable\":false,\"capabilities\":{\"transport\":[\"play\",7],\"queue\":[],\"config\":[\"volume\"],\"input\":[\"home\",\"escape\"],\"load\":[\"play-now\"],\"reading\":[\"turn\",\"zoom\",3],\"bogus\":[\"x\"]}},"
                        + "{\"id\":\"fleet:office-tv\",\"screenId\":\"office-tv\",\"wakeable\":false,\"capabilities\":null},"
                        + "{\"id\":\"fleet:den-tv\",\"screenId\":\"den-tv\",\"wakeable\":false}]}");
                return new Reply(404, "");
            }
            @Override public Reply postJson(String url, String json) { throw new AssertionError(); }
            @Override public Reply postFile(String url, String contentType, File file, Map<String, String> headers) { throw new AssertionError(); }
        };
        org.json.JSONArray items = new ScreenRemote(byUrl, path -> "https://home.example" + path, () -> "Phone").screens().getJSONArray("items");
        Map<String, JSONObject> byId = new java.util.HashMap<>();
        for (int i = 0; i < items.length(); i++) byId.put(items.getJSONObject(i).getString("id"), items.getJSONObject(i));
        JSONObject caps = byId.get("garage-tv").getJSONObject("capabilities");
        assertEquals("[\"play\"]", caps.getJSONArray("transport").toString());
        assertEquals(0, caps.getJSONArray("queue").length());
        assertEquals("[\"home\",\"escape\"]", caps.getJSONArray("input").toString());
        assertEquals("[\"play-now\"]", caps.getJSONArray("load").toString());
        assertEquals("the reading words a screen takes", "[\"turn\",\"zoom\"]", caps.getJSONArray("reading").toString());
        assertFalse("an unknown group is dropped", caps.has("bogus"));
        assertFalse("a receiver that said none: no key, the phone keeps its guess", byId.get("office-tv").has("capabilities"));
        assertFalse(byId.get("den-tv").has("capabilities"));
    }

    /** Home merged two screens: one row, with the older ids beside it. */
    @Test public void aScreenThatTookOverAnOlderIdIsListedOnce() throws Exception {
        Http byUrl = new Http() {
            @Override public Reply get(String url) {
                if (url.endsWith("/api/v1/device/config")) return new Reply(200, "{\"devices\":{\"den-tv\":{\"fleet\":true},\"den-monitor\":{\"fleet\":true}}}");
                if (url.endsWith("/api/v1/media/screens")) return new Reply(200, "{\"screens\":[{\"id\":\"fleet:den-tv\",\"screenId\":\"den-tv\","
                        + "\"wakeable\":false,\"aliases\":[\"fleet:den-monitor\",\"browser:abc123\",7,\"bad id\"]}]}");
                return new Reply(404, "");
            }
            @Override public Reply postJson(String url, String json) { throw new AssertionError(); }
            @Override public Reply postFile(String url, String contentType, File file, Map<String, String> headers) { throw new AssertionError(); }
        };
        org.json.JSONArray items = new ScreenRemote(byUrl, path -> "https://home.example" + path, () -> "Phone").screens().getJSONArray("items");
        assertEquals(1, items.length());
        assertEquals("den-tv", items.getJSONObject(0).getString("id"));
        assertTrue(items.getJSONObject(0).getJSONArray("aliases").toString().startsWith("[\"den-monitor\""));
    }

    @Test public void theScreenListStillAnswersWhenTheBrowserListCannot() throws Exception {
        Http half = new Http() {
            @Override public Reply get(String url) {
                if (url.endsWith("/api/v1/device/config")) return new Reply(200, "{\"devices\":{\"office-tv\":{\"fleet\":true}}}");
                return new Reply(500, "nope");
            }
            @Override public Reply postJson(String url, String json) { return new Reply(200, "{}"); }
            @Override public Reply postFile(String url, String contentType, File file, Map<String, String> headers) { throw new AssertionError(); }
        };
        assertEquals(1, new ScreenRemote(half, path -> "https://home.example" + path, () -> "Phone").screens().getJSONArray("items").length());
    }

    /** An idle screen can be started from the phone: the web's load route, play or queue. */
    @Test public void speakerDispatchSurvivesRotationAndValidatesTheId() throws Exception {
        String id = "00000000-1111-2222-3333-444444444444";
        JSONObject request = new JSONObject().put("device", "speaker-test").put("command", "load")
                .put("queue", "plex:1").put("speakerDispatchId", id);
        assertEquals(id, remote.command(request).getString("commandId"));
        assertTrue(calls.get(0).contains("&dispatchId=" + id + "&"));
        try {
            remote.command(request.put("speakerDispatchId", "invalid"));
            fail("invalid dispatch");
        } catch (IllegalArgumentException expected) { assertEquals(1, calls.size()); }
    }

    @Test public void loadStartsAListOrAnItemOnAScreen() throws Exception {
        JSONObject reply = remote.command(new JSONObject().put("device", "office-tv").put("command", "load")
                .put("queue", "plex:440630").put("shuffle", true));
        assertEquals("GET https://home.example/api/v1/device/office-tv/load?queue=plex%3A440630&dispatchId=cmd-1&deferredRetry=0&shuffle=1",
                calls.get(0));
        assertTrue(reply.getBoolean("accepted"));
        remote.command(new JSONObject().put("device", "office-tv").put("command", "load").put("play", "plex:1"));
        assertEquals("GET https://home.example/api/v1/device/office-tv/load?play=plex%3A1&dispatchId=cmd-1&deferredRetry=0", calls.get(1));
    }

    /** A hand-off: the item it was on, where it was, and how fast it played, for the screen to start there. */
    @Test public void aHandOffLoadCarriesThePositionAndSpeed() throws Exception {
        remote.command(new JSONObject().put("device", "office-tv").put("command", "load").put("queue", "plex:226458")
                .put("startItem", "plex:643870").put("startSeconds", 978.4).put("playbackRate", 2.0));
        assertEquals("GET https://home.example/api/v1/device/office-tv/load?queue=plex%3A226458&dispatchId=cmd-1&deferredRetry=0"
                + "&startItem=plex%3A643870&startSeconds=978.4&playbackRate=2", calls.get(0));
        remote.command(new JSONObject().put("device", "office-tv").put("command", "load").put("play", "plex:1")
                .put("startSeconds", 61).put("playbackRate", 1.25));
        assertEquals("GET https://home.example/api/v1/device/office-tv/load?play=plex%3A1&dispatchId=cmd-1&deferredRetry=0"
                + "&startSeconds=61&playbackRate=1.25", calls.get(1));
        remote.command(new JSONObject().put("device", "office-tv").put("command", "load").put("play", "plex:1")
                .put("startSeconds", 61).put("paused", true));
        assertEquals("GET https://home.example/api/v1/device/office-tv/load?play=plex%3A1&dispatchId=cmd-1&deferredRetry=0"
                + "&startSeconds=61&paused=1", calls.get(2));
    }

    /** A Move from a screen takes the volume it was heard at and how its picture fit; both are checked. */
    @Test public void aMoveLoadCarriesTheVolumeAndFit() throws Exception {
        remote.command(new JSONObject().put("device", "tablet").put("command", "load").put("play", "plex:775444")
                .put("startSeconds", 93.1).put("masterVolume", 35).put("fit", "zoom"));
        assertEquals("GET https://home.example/api/v1/device/tablet/load?play=plex%3A775444&dispatchId=cmd-1&deferredRetry=0"
                + "&startSeconds=93.1&masterVolume=35&fit=zoom", calls.get(0));
        for (JSONObject bad : new JSONObject[] {
                new JSONObject().put("device", "tablet").put("command", "load").put("play", "plex:1").put("fit", "stretch"),
                new JSONObject().put("device", "tablet").put("command", "load").put("play", "plex:1").put("masterVolume", 101) }) {
            try { remote.command(bad); fail("accepted " + bad); } catch (IllegalArgumentException expected) { }
        }
    }

    /** The phone's Picture row: PUT /session/fit with the mode. */
    @Test public void fitIsAPutToTheScreensFitRoute() throws Exception {
        remote.command(new JSONObject().put("device", "office-tv").put("command", "fit").put("mode", "fill"));
        assertTrue(calls.get(0), calls.get(0).startsWith("PUT https://home.example/api/v1/device/office-tv/session/fit "));
        assertTrue(calls.get(0).contains("\"mode\":\"fill\""));
        try { remote.command(new JSONObject().put("device", "office-tv").put("command", "fit").put("mode", "stretch")); fail("accepted"); }
        catch (IllegalArgumentException expected) { }
    }

    /** The remote's Fullscreen: PUT /session/fullscreen with on. */
    @Test public void fullscreenIsAPutToTheScreensFullscreenRoute() throws Exception {
        remote.command(new JSONObject().put("device", "garage-tv").put("command", "fullscreen").put("on", true));
        assertTrue(calls.get(0), calls.get(0).startsWith("PUT https://home.example/api/v1/device/garage-tv/session/fullscreen "));
        assertTrue(calls.get(0).contains("\"on\":true"));
    }

    /** Phone 378: a Move to a screen replaces its queue (clearRest), never merges in front of it. */
    @Test public void aMoveToAScreenSendsReplace() throws Exception {
        remote.command(new JSONObject().put("device", "tablet").put("command", "load").put("play", "youtube:V-pMq-Grr0A")
                .put("startSeconds", 1426.3).put("playbackRate", 2.0).put("replace", true));
        assertEquals("GET https://home.example/api/v1/device/tablet/load?play=youtube%3AV-pMq-Grr0A&dispatchId=cmd-1&deferredRetry=0"
                + "&startSeconds=1426.3&playbackRate=2&clearRest=true", calls.get(0));
        remote.command(new JSONObject().put("device", "tablet").put("command", "load").put("play", "plex:1"));
        assertFalse("a plain start is not a replace", calls.get(1).contains("clearRest"));
    }

    /** A Move's one id goes on the hand-off load to the target and the pause to the source (both log it). */
    @Test public void aMoveIdRidesTheLoadAndThePause() throws Exception {
        String id = "3f2a6c1e-8b4d-4e2a-9c1f-0a1b2c3d4e5f";
        remote.command(new JSONObject().put("device", "tablet").put("command", "load").put("play", "plex:1")
                .put("startSeconds", 61).put("replace", true).put("moveId", id));
        assertEquals("GET https://home.example/api/v1/device/tablet/load?play=plex%3A1&dispatchId=cmd-1&deferredRetry=0"
                + "&startSeconds=61&clearRest=true&moveId=" + id + "&moveFromName=Phone", calls.get(0));
        remote.command(new JSONObject().put("device", "office-tv").put("command", "transport").put("action", "pause").put("moveId", id));
        String call = calls.get(1);
        assertTrue(call, call.startsWith("POST https://home.example/api/v1/device/office-tv/session/transport "));
        assertEquals(id, new JSONObject(call.substring(call.indexOf('{'))).getString("moveId"));
        remote.command(new JSONObject().put("device", "office-tv").put("command", "transport").put("action", "pause"));
        assertFalse("no move, no id", calls.get(2).contains("moveId"));
        remote.command(new JSONObject().put("device", "tablet").put("command", "load").put("play", "plex:1"));
        assertFalse(calls.get(3).contains("moveId"));
    }

    /** move.mjs: the target's load names the source and carries the item's title and picture (a path on home). */
    @Test public void aMovesLoadNamesItsSourceAndItsItem() throws Exception {
        String id = "3f2a6c1e-8b4d-4e2a-9c1f-0a1b2c3d4e5f";
        remote.command(new JSONObject().put("device", "tablet").put("command", "load").put("play", "plex:1").put("moveId", id)
                .put("moveFrom", "office-tv").put("moveFromName", "Office Screen").put("title", "Lecture 12 & more")
                .put("thumbnail", "https://home.example/api/v1/display/plex/1"));
        assertEquals("GET https://home.example/api/v1/device/tablet/load?play=plex%3A1&dispatchId=cmd-1&deferredRetry=0"
                + "&moveId=" + id + "&moveFrom=office-tv&moveFromName=Office+Screen&title=Lecture+12+%26+more"
                + "&thumbnail=%2Fapi%2Fv1%2Fdisplay%2Fplex%2F1", calls.get(0));
        // From this phone: no moveFrom sent, so the payload names it (its device id and its remote name).
        ScreenRemote self = new ScreenRemote(http, path -> "https://home.example" + path, () -> "KC's Phone", () -> "cmd-2").withSelf(() -> "phone");
        self.command(new JSONObject().put("device", "tablet").put("command", "load").put("play", "plex:1").put("moveId", id));
        assertTrue(calls.get(1), calls.get(1).endsWith("&moveId=" + id + "&moveFrom=phone&moveFromName=KC%27s+Phone"));
    }

    /** A bad name, id, title or picture is dropped alone (the contract's rule); the move and the command go on. */
    @Test public void aMovesBadKeysAreDroppedAlone() throws Exception {
        String id = "3f2a6c1e-8b4d-4e2a-9c1f-0a1b2c3d4e5f";
        StringBuilder longName = new StringBuilder();
        for (int i = 0; i < 81; i++) longName.append('x');
        StringBuilder longTitle = new StringBuilder();
        for (int i = 0; i < 250; i++) longTitle.append('t');
        for (String thumb : new String[] { "file:///sdcard/a.jpg", "https://evil.example/api/v1/x.png", "//evil.example/api/x",
                "/api/v1/a b.png", "content://media/1", "/elsewhere/x.png" }) {
            calls.clear();
            remote.command(new JSONObject().put("device", "tablet").put("command", "load").put("play", "plex:1").put("moveId", id)
                    .put("moveFrom", "../etc").put("moveFromName", longName.toString()).put("title", longTitle.toString()).put("thumbnail", thumb));
            String call = calls.get(0);
            assertTrue(call, call.contains("&moveId=" + id));
            assertFalse(thumb, call.contains("thumbnail="));
            assertFalse(call.contains("moveFrom="));
            assertFalse(call.contains("moveFromName="));
            assertTrue("a long title is cut to 200", call.contains("&title=" + longTitle.substring(0, 200)) && !call.contains(longTitle.substring(0, 201)));
        }
        calls.clear();
        remote.command(new JSONObject().put("device", "tablet").put("command", "load").put("play", "plex:1").put("moveId", id)
                .put("moveFromName", "Office\nScreen").put("title", "a\u0000b"));
        assertFalse(calls.get(0).contains("moveFromName="));
        assertFalse(calls.get(0).contains("title="));
    }

    /** move.mjs: the source's pause says where the item goes (moveTo, moveToName); bad ones are dropped alone. */
    @Test public void aMovesPauseNamesItsTarget() throws Exception {
        String id = "3f2a6c1e-8b4d-4e2a-9c1f-0a1b2c3d4e5f";
        remote.command(new JSONObject().put("device", "office-tv").put("command", "transport").put("action", "pause")
                .put("moveId", id).put("moveTo", "tablet").put("moveToName", "Tablet"));
        String call = calls.get(0);
        JSONObject sent = new JSONObject(call.substring(call.indexOf('{')));
        assertEquals(id, sent.getString("moveId"));
        assertEquals("tablet", sent.getString("moveTo"));
        assertEquals("Tablet", sent.getString("moveToName"));
        assertFalse("a pause names no source", sent.has("moveFrom"));
        remote.command(new JSONObject().put("device", "office-tv").put("command", "transport").put("action", "pause")
                .put("moveId", id).put("moveTo", "Bad Id").put("moveToName", "T\tab"));
        JSONObject bad = new JSONObject(calls.get(1).substring(calls.get(1).indexOf('{')));
        assertEquals(id, bad.getString("moveId"));
        assertFalse(bad.has("moveTo"));
        assertFalse(bad.has("moveToName"));
        remote.command(new JSONObject().put("device", "office-tv").put("command", "transport").put("action", "pause")
                .put("moveTo", "tablet"));
        assertFalse("no moveId: no move keys", calls.get(2).contains("moveTo"));
    }

    @Test(expected = IllegalArgumentException.class)
    public void aMoveIdThatIsNoUuidIsRefused() throws Exception {
        remote.command(new JSONObject().put("device", "tablet").put("command", "load").put("play", "plex:1").put("moveId", "x&play=y"));
    }

    @Test public void aHandOffPositionOrSpeedOutOfRangeIsRefused() {
        for (JSONObject bad : new JSONObject[] {
                new JSONObject(java.util.Map.of("device", "office-tv", "command", "load", "play", "plex:1", "startSeconds", -1)),
                new JSONObject(java.util.Map.of("device", "office-tv", "command", "load", "play", "plex:1", "startSeconds", "x")),
                new JSONObject(java.util.Map.of("device", "office-tv", "command", "load", "play", "plex:1", "playbackRate", 9)),
                new JSONObject(java.util.Map.of("device", "office-tv", "command", "load", "play", "plex:1", "playbackRate", 0)) }) {
            try { remote.command(bad); fail("accepted " + bad); } catch (Exception expected) { assertTrue(expected instanceof IllegalArgumentException); }
        }
        assertTrue(calls.isEmpty());
    }

    @Test public void aRefusedLoadSaysWhichStepFailed() throws Exception {
        status = 503; body = "{\"ok\":false,\"failedStep\":\"input\",\"error\":\"no keyboard\"}";
        JSONObject reply = remote.command(new JSONObject().put("device", "office-tv").put("command", "load").put("play", "plex:1"));
        assertFalse(reply.getBoolean("accepted"));
        assertEquals("input", reply.getString("code"));
    }

    @Test public void loadTakesOneContentIdOfTheRightShape() {
        for (JSONObject bad : new JSONObject[] {
                new JSONObject(java.util.Map.of("device", "office-tv", "command", "load")),
                new JSONObject(java.util.Map.of("device", "office-tv", "command", "load", "play", "plex:1", "queue", "plex:2")),
                new JSONObject(java.util.Map.of("device", "office-tv", "command", "load", "play", "plex:1&op=x")) }) {
            try { remote.command(bad); fail("accepted " + bad); } catch (Exception expected) { assertTrue(expected instanceof IllegalArgumentException); }
        }
        assertTrue(calls.isEmpty());
    }

    /** The phone is a Play-on target for the web, never for itself. */
    @Test public void theListLeavesOutThisDevice() throws Exception {
        JSONObject reply = new JSONObject().put("items", new org.json.JSONArray()
                .put(new JSONObject().put("id", "phone")).put(new JSONObject().put("id", "office-tv")));
        org.json.JSONArray left = ScreenRemote.without(reply, "phone", "phone").getJSONArray("items");
        assertEquals(1, left.length());
        assertEquals("office-tv", left.getJSONObject(0).getString("id"));
    }

    @Test public void aSpeedChangeIsATransportRateCommandToTheDeviceSession() throws Exception {
        JSONObject reply = remote.command(new JSONObject().put("device", "office-tv").put("command", "transport")
                .put("action", "rate").put("value", 1.5));
        String call = calls.get(0);
        assertTrue(call, call.startsWith("POST https://home.example/api/v1/device/office-tv/session/transport "));
        JSONObject sent = new JSONObject(call.substring(call.indexOf('{')));
        assertEquals("rate", sent.getString("action"));
        assertEquals(1.5, sent.getDouble("value"), 0);
        assertEquals("cmd-1", sent.getString("commandId"));
        assertTrue(reply.getBoolean("accepted"));
    }

    @Test public void aSpeedOutsideTheScreensRangeOrStepIsRefusedBeforeAnyCall() throws Exception {
        // Phone 386: 0.5 to 3 (2.5 and 3 are stops now); 3.05 and 0.25 are not.
        for (double bad : new double[] { 0.25, 3.05, 1.33, Double.NaN }) {
            try {
                remote.command(new JSONObject().put("device", "office-tv").put("command", "transport").put("action", "rate").put("value", bad));
                fail("rate " + bad);
            } catch (IllegalArgumentException | org.json.JSONException expected) { /* refused */ }
        }
        assertTrue(calls.isEmpty());
    }

    @Test public void everyTransportTheRemoteSendsStillGoesOut() throws Exception {
        for (String[] a : new String[][] { { "play", null }, { "pause", null }, { "skipNext", null }, { "skipPrev", null },
                { "seekRel", "10" }, { "seekAbs", "5" } }) {
            JSONObject req = new JSONObject().put("device", "office-tv").put("command", "transport").put("action", a[0]);
            if (a[1] != null) req.put("value", Double.parseDouble(a[1]));
            remote.command(req);
        }
        assertEquals(6, calls.size());
    }

    /** A speaker's refusal says why in a sentence: the reply carries the backend's message and error. */
    @Test public void aRefusedCommandCarriesTheBackendsWords() throws Exception {
        status = 422;
        body = "{\"ok\":false,\"code\":\"UNSUPPORTED\",\"error\":\"Speakers cannot shuffle yet.\",\"message\":\"Shuffle is not available on a speaker.\"}";
        JSONObject reply = remote.command(new JSONObject().put("device", "speaker-grey").put("command", "shuffle").put("enabled", true));
        assertFalse(reply.getBoolean("accepted"));
        assertEquals(422, reply.getInt("status"));
        assertEquals("UNSUPPORTED", reply.getString("code"));
        assertEquals("Speakers cannot shuffle yet.", reply.getString("error"));
        assertEquals("Shuffle is not available on a speaker.", reply.getString("message"));
    }

    /** A speaker's refused load names its refusal and the sentence that explains it. */
    @Test public void aRefusedSpeakerLoadCarriesItsRefusalAndSentence() throws Exception {
        status = 200;
        body = "{\"ok\":false,\"failedStep\":\"load\",\"refusal\":\"HUB_BUSY\",\"error\":\"The speaker hub is busy with another speaker.\"}";
        JSONObject reply = remote.command(new JSONObject().put("device", "speaker-grey").put("command", "load").put("queue", "plex:440630"));
        assertFalse(reply.getBoolean("accepted"));
        assertEquals("load", reply.getString("code"));
        assertEquals("HUB_BUSY", reply.getString("refusal"));
        assertEquals("The speaker hub is busy with another speaker.", reply.getString("error"));
    }

    /** Only strings are carried: a body's other shapes never reach the reply. */
    @Test public void nonStringWordsAreNotCarried() throws Exception {
        status = 422;
        body = "{\"ok\":false,\"code\":\"UNSUPPORTED\",\"message\":{\"x\":1},\"refusal\":3}";
        JSONObject reply = remote.command(new JSONObject().put("device", "speaker-grey").put("command", "transport").put("action", "play"));
        assertFalse(reply.has("message"));
        assertFalse(reply.has("refusal"));
    }

    /** Every backend string carried on a reply is capped at 200 characters. */
    @Test public void backendWordsAreCapped() throws Exception {
        status = 422;
        String longWords = "x ".repeat(300);
        body = new JSONObject().put("ok", false).put("code", "UNSUPPORTED").put("error", longWords)
                .put("message", longWords).put("refusal", longWords).toString();
        JSONObject reply = remote.command(new JSONObject().put("device", "speaker-grey").put("command", "transport").put("action", "play"));
        assertEquals(200, reply.getString("error").length());
        assertEquals(200, reply.getString("message").length());
        assertEquals(200, reply.getString("refusal").length());
        JSONObject load = remote.command(new JSONObject().put("device", "speaker-grey").put("command", "load").put("queue", "plex:1"));
        assertEquals(200, load.getString("error").length());
        assertEquals(200, load.getString("refusal").length());
    }

    /** The power button: home's toggle answers which way it went (/toggle's action, /screen/toggle's screenOn). */
    @Test public void thePowerButtonSaysWhichWayHomeTurnedIt() throws Exception {
        body = "{\"ok\":true,\"verified\":true,\"action\":\"on\"}";
        JSONObject on = remote.power("livingroom-tv", "device");
        assertEquals("GET https://home.example/api/v1/device/livingroom-tv/toggle", calls.get(0));
        assertTrue(on.getBoolean("accepted"));
        assertTrue(on.getBoolean("on"));

        body = "{\"screenOn\":false,\"override\":null,\"result\":{\"ok\":true}}";
        JSONObject off = remote.power("piano-tablet", "screen");
        assertEquals("GET https://home.example/api/v1/device/piano-tablet/screen/toggle", calls.get(1));
        assertTrue(off.getBoolean("accepted"));
        assertFalse(off.getBoolean("on"));
    }

    @Test public void aPowerToggleThatFailedCarriesHomesWords() throws Exception {
        // The power control ran and failed (HA did not answer): 200 with ok:false.
        body = "{\"ok\":false,\"error\":\"Script failed\",\"action\":\"on\"}";
        JSONObject failed = remote.power("livingroom-tv", "device");
        assertFalse(failed.getBoolean("accepted"));
        assertEquals("Script failed", failed.getString("error"));
        // The Dayside app refused the screen change: the inner result's error.
        body = "{\"screenOn\":true,\"result\":{\"ok\":false,\"error\":\"Screen control not supported for this device\"}}";
        assertEquals("Screen control not supported for this device", remote.power("portal", "screen").getString("error"));
        // A video call on it: 409.
        status = 409;
        body = "{\"ok\":false,\"error\":\"Active videocall in progress\",\"code\":\"DEVICE_BUSY\"}";
        JSONObject busy = remote.power("livingroom-tv", "device");
        assertFalse(busy.getBoolean("accepted"));
        assertEquals("DEVICE_BUSY", busy.getString("code"));
    }

    @Test public void aPowerKindOrDeviceHomeDidNotNameIsRefusedBeforeSending() throws Exception {
        for (String how : new String[] { "", "mains", "DEVICE", null }) {
            try { remote.power("livingroom-tv", how); fail(String.valueOf(how)); } catch (IllegalArgumentException expected) { }
        }
        try { remote.power("../x", "device"); fail(); } catch (IllegalArgumentException expected) { }
        assertTrue(calls.isEmpty());
    }

    /** Vol + / Vol −: one hardware step at home, the level it landed on. */
    @Test public void aVolumeStepAsksHomeForOneStepAndSaysTheLevel() throws Exception {
        body = "{\"ok\":true,\"level\":56,\"appliedIndex\":10,\"maxIndex\":18}";
        JSONObject up = remote.volumeStep("portal", true);
        assertEquals("GET https://home.example/api/v1/device/portal/volume/+", calls.get(0));
        assertTrue(up.getBoolean("accepted"));
        assertEquals(56, up.getInt("level"));
        remote.volumeStep("portal", false);
        assertEquals("GET https://home.example/api/v1/device/portal/volume/-", calls.get(1));
        // A level that cannot be read does not step.
        body = "{\"ok\":false,\"error\":\"Volume read not supported\"}";
        JSONObject refused = remote.volumeStep("portal", true);
        assertFalse(refused.getBoolean("accepted"));
        assertFalse(refused.has("level"));
        assertEquals("Volume read not supported", refused.getString("error"));
        // No volume control at all: 400.
        status = 400;
        body = "{\"error\":\"Device does not support volume control\"}";
        assertFalse(remote.volumeStep("office-tv", true).getBoolean("accepted"));
    }

    /** Phone 386: the scale's ends reach the screen. */
    @Test public void halfAndThreeTimesReachTheScreen() throws Exception {
        for (double ok : new double[] { 0.5, 0.75, 2.5, 3.0 }) {
            remote.command(new JSONObject().put("device", "office-tv").put("command", "transport").put("action", "rate").put("value", ok));
        }
        assertEquals(4, calls.size());
    }

    // ── a screen's sound mix (audio-mix §5h, §6b) ──────────────────────────────

    /** One press on one channel: PUT …/session/mix with the commandId; the level the screen landed on comes back. */
    @Test public void aMixStepGoesToTheSessionMixRouteAndAnswersTheLevel() throws Exception {
        body = "{\"ok\":true,\"appliedAs\":{\"channel\":\"master\",\"level\":55,\"muted\":false,\"revision\":4}}";
        JSONObject reply = remote.command(new JSONObject().put("device", "screen-a").put("command", "mix")
                .put("channel", "master").put("step", 1));
        assertTrue(calls.get(0), calls.get(0).startsWith("PUT https://home.example/api/v1/device/screen-a/session/mix "));
        JSONObject sent = new JSONObject(calls.get(0).substring(calls.get(0).indexOf(' ', 4) + 1));
        assertEquals("cmd-1", sent.getString("commandId"));
        assertEquals("master", sent.getString("channel"));
        assertEquals(1, sent.getInt("step"));
        assertFalse(sent.has("level"));
        assertTrue(reply.getBoolean("accepted"));
        assertEquals(55, reply.getJSONObject("appliedAs").getInt("level"));
    }

    @Test public void aMixMuteAndALevelAreSentAsTheyAre() throws Exception {
        remote.command(new JSONObject().put("device", "screen-a").put("command", "mix").put("channel", "music").put("toggleMute", true));
        remote.command(new JSONObject().put("device", "screen-a").put("command", "mix").put("channel", "video").put("level", 60));
        JSONObject mute = new JSONObject(calls.get(0).substring(calls.get(0).indexOf(' ', 4) + 1));
        assertTrue(mute.getBoolean("toggleMute"));
        assertFalse(mute.has("step") || mute.has("level"));
        JSONObject level = new JSONObject(calls.get(1).substring(calls.get(1).indexOf(' ', 4) + 1));
        assertEquals(60, level.getInt("level"));
    }

    /** A refused change says which refusal (MIX_LOCKED…), so the phone can say why. */
    @Test public void aRefusedMixChangeCarriesItsCode() throws Exception {
        status = 502;
        body = "{\"error\":\"Command failed\",\"code\":\"MIX_LOCKED\"}";
        JSONObject reply = remote.command(new JSONObject().put("device", "screen-a").put("command", "mix").put("channel", "master").put("step", -1));
        assertFalse(reply.getBoolean("accepted"));
        assertEquals("MIX_LOCKED", reply.getString("code"));
        assertFalse(reply.has("appliedAs"));
    }

    @Test public void aBadMixValueIsRefusedBeforeSending() throws Exception {
        String[] channels = { "", "loudness", "MASTER" };
        for (String c : channels) {
            try { remote.command(new JSONObject().put("device", "screen-a").put("command", "mix").put("channel", c).put("step", 1)); fail(c); }
            catch (IllegalArgumentException expected) { }
        }
        try { remote.command(new JSONObject().put("device", "screen-a").put("command", "mix").put("channel", "master").put("step", 2)); fail(); }
        catch (IllegalArgumentException expected) { }
        try { remote.command(new JSONObject().put("device", "screen-a").put("command", "mix").put("channel", "master").put("level", 101)); fail(); }
        catch (IllegalArgumentException expected) { }
        try { remote.command(new JSONObject().put("device", "screen-a").put("command", "mix").put("channel", "master")); fail("nothing to change"); }
        catch (IllegalArgumentException expected) { }
        assertTrue(calls.isEmpty());
    }

    /** The screen's mix as home holds it (GET …/mix): its levels, locks and advertisement; 404 is no mix. */
    @Test public void aScreensMixIsReadWhole() throws Exception {
        body = "{\"deviceId\":\"screen-a\",\"revision\":3,\"step\":5,\"locks\":[],\"channels\":{\"master\":{\"level\":70,\"muted\":false}},"
                + "\"advertisement\":{\"channels\":[\"master\"],\"step\":5,\"locks\":[],\"phoneVolume\":\"master\"}}";
        JSONObject reply = remote.mix("screen-a");
        assertEquals("GET https://home.example/api/v1/device/screen-a/mix", calls.get(0));
        assertEquals(200, reply.getInt("status"));
        assertEquals(70, reply.getJSONObject("mix").getJSONObject("channels").getJSONObject("master").getInt("level"));
        status = 404;
        body = "{\"code\":\"DEVICE_NOT_FOUND\"}";
        JSONObject none = remote.mix("screen-a");
        assertEquals(404, none.getInt("status"));
        assertFalse(none.has("mix"));
        try { remote.mix("../x"); fail(); } catch (IllegalArgumentException expected) { }
    }

    /** The screen list carries each screen's mix advertisement, so the phone knows where its volume goes. */
    @Test public void theScreenListCarriesEachScreensMixAdvertisement() throws Exception {
        Http routed = new Http() {
            @Override public Reply get(String url) {
                calls.add("GET " + url);
                if (url.endsWith("/device/config")) return new Reply(200, "{\"devices\":{\"screen-a\":{\"fleet\":true},\"screen-b\":{\"fleet\":true}}}");
                if (url.endsWith("/screen-a/mix")) return new Reply(200, "{\"revision\":1,\"channels\":{},\"advertisement\":"
                        + "{\"channels\":[\"master\",\"video\"],\"step\":5,\"locks\":[],\"phoneVolume\":\"output\"}}");
                if (url.endsWith("/screen-b/mix")) return new Reply(404, "{\"code\":\"DEVICE_NOT_FOUND\"}");
                return new Reply(404, "{}");
            }
            @Override public Reply postJson(String url, String json) { throw new AssertionError(); }
            @Override public Reply putJson(String url, String json) { throw new AssertionError(); }
            @Override public Reply postFile(String url, String contentType, File file, Map<String, String> headers) { throw new AssertionError(); }
        };
        JSONObject reply = new ScreenRemote(routed, path -> "https://home.example" + path, () -> "Phone", () -> "cmd-1").screens();
        Map<String, JSONObject> byId = new java.util.HashMap<>();
        for (int i = 0; i < reply.getJSONArray("items").length(); i++) {
            JSONObject item = reply.getJSONArray("items").getJSONObject(i);
            byId.put(item.getString("id"), item);
        }
        assertEquals("output", byId.get("screen-a").getJSONObject("mix").getString("phoneVolume"));
        assertEquals(2, byId.get("screen-a").getJSONObject("mix").getJSONArray("channels").length());
        assertFalse("no mix, no advertisement", byId.get("screen-b").has("mix"));
    }

    /** One item each of what a screen plays, described as home describes it: terms, relations and art. */
    private static final String[] DESCRIBED = { MediaBlockTest.DESCRIBED_POEM, MediaBlockTest.DESCRIBED_BOOK, MediaBlockTest.DESCRIBED_COURSE,
            MediaBlockTest.DESCRIBED_CHAPTER, MediaBlockTest.DESCRIBED_TALK,
            MediaBlockTest.TRACK.substring(1, MediaBlockTest.TRACK.length() - 1) };

    /** The same block the phone's own queue gives the same item: one mapping (MediaBlock) for both players. */
    @Test public void aScreensItemHasTheBlockThePhonesOwnQueueGivesIt() throws Exception {
        for (String described : DESCRIBED) {
            JSONObject item = MediaBlockTest.described(new JSONObject().put("contentId", "plex:1").put("title", "A"), described);
            body = new JSONObject().put("state", "playing").put("currentItem", item).toString();
            JSONObject seen = remote.session("office-tv").getJSONObject("snapshot").getJSONObject("currentItem");
            assertEquals(MediaBlockTest.sorted(MediaBlock.of(new JSONObject(item.toString()))), MediaBlockTest.sorted(seen.getJSONObject("media")));
            for (String raw : new String[] { "terms", "art" }) assertFalse(raw + " is said once", seen.has(raw));
            assertTrue("the show and season are read from them", seen.has("relations"));
        }
    }

    /** A queue row has its words and shape; the row playing keeps its relations, for a screen whose current item has no block. */
    @Test public void aScreensRowHasTheRowFormAndTheOnePlayingTheWholeBlock() throws Exception {
        JSONObject row = MediaBlockTest.described(new JSONObject().put("contentId", "plex:1"), DESCRIBED[0]);
        body = new JSONObject().put("state", "playing").put("currentItem", new JSONObject().put("contentId", "plex:1"))
                .put("queue", new JSONObject().put("currentIndex", 1).put("items", new org.json.JSONArray()
                        .put(new JSONObject(row.toString())).put(new JSONObject(row.toString())).put(new JSONObject().put("contentId", "plex:3")))).toString();
        JSONObject snap = remote.session("office-tv").getJSONObject("snapshot");
        org.json.JSONArray items = snap.getJSONObject("queue").getJSONArray("items");
        assertFalse(items.getJSONObject(0).getJSONObject("media").has("relations"));
        assertFalse(items.getJSONObject(0).has("relations"));
        assertEquals("square", items.getJSONObject(0).getJSONObject("media").getString("shape"));
        assertTrue(items.getJSONObject(1).getJSONObject("media").has("relations"));
        assertFalse(items.getJSONObject(2).has("media"));
        assertFalse(snap.getJSONObject("currentItem").has("media"));
    }

    @Test public void aBrokenBlockNeverStopsTheAnswer() throws Exception {
        body = "{\"state\":\"playing\",\"currentItem\":{\"contentId\":\"plex:1\",\"terms\":7,\"relations\":[],\"art\":\"x\",\"media\":\"x\"},"
                + "\"queue\":{\"currentIndex\":\"x\",\"items\":[null,{\"terms\":[]}]}}";
        JSONObject current = remote.session("office-tv").getJSONObject("snapshot").getJSONObject("currentItem");
        assertEquals("plex:1", current.getString("contentId"));
        assertFalse(current.has("media"));
    }

    // ── Play anyway and "Replace it?" ────────────────────────────────────────

    /** A play may ask home to lift the workout's lock: the one word, and only on a play. */
    @Test public void aPlayAnywayCarriesOverrideGovernanceOnAPlay() throws Exception {
        remote.command(new JSONObject().put("device", "office-tv").put("command", "transport").put("action", "play").put("override", "governance"));
        JSONObject sent = new JSONObject(calls.get(0).substring(calls.get(0).indexOf('{')));
        assertEquals("play", sent.getString("action"));
        assertEquals("governance", sent.getString("override"));
        remote.command(new JSONObject().put("device", "office-tv").put("command", "transport").put("action", "play"));
        assertFalse(new JSONObject(calls.get(1).substring(calls.get(1).indexOf('{'))).has("override"));
    }

    @Test public void anOverrideOnAnythingButAPlayOrWithAnotherWordIsRefusedBeforeSending() throws Exception {
        String[][] bad = { {"pause", "governance"}, {"play", "everything"}, {"seekAbs", "governance"} };
        for (String[] b : bad) {
            JSONObject r = new JSONObject().put("device", "office-tv").put("command", "transport").put("action", b[0]).put("override", b[1]);
            if (b[0].startsWith("seek")) r.put("value", 3);
            try { remote.command(r); fail(r.toString()); } catch (IllegalArgumentException expected) { }
        }
        assertTrue(calls.isEmpty());
    }

    /** A start that asks first: home answers 409 SCREEN_BUSY with what the screen is showing, and nothing loads. */
    @Test public void aLoadThatAsksIfBusyCarriesTheQuestionAndHandsBackWhatIsShowing() throws Exception {
        status = 409;
        body = "{\"ok\":false,\"error\":\"The screen is showing Forza. Replace it?\",\"code\":\"SCREEN_BUSY\","
                + "\"showing\":{\"title\":\"Forza\",\"state\":\"paused\",\"contentId\":\"plex:7\"}}";
        JSONObject reply = remote.command(new JSONObject().put("device", "office-tv").put("command", "load")
                .put("play", "plex:1").put("askIfBusy", true));
        assertEquals("GET https://home.example/api/v1/device/office-tv/load?play=plex%3A1&dispatchId=cmd-1&deferredRetry=0&ifBusy=ask", calls.get(0));
        assertFalse(reply.getBoolean("accepted"));
        assertEquals("SCREEN_BUSY", reply.getString("code"));
        assertEquals("Forza", reply.getJSONObject("showing").getString("title"));
        assertEquals("paused", reply.getJSONObject("showing").getString("state"));
        assertFalse("no content id of the screen's item goes back", reply.getJSONObject("showing").has("contentId"));
    }

    @Test public void theAnswerReplaceItSendsReplaceOkAndAsksNoMore() throws Exception {
        remote.command(new JSONObject().put("device", "office-tv").put("command", "load")
                .put("play", "plex:1").put("askIfBusy", true).put("replaceOk", true));
        assertEquals("GET https://home.example/api/v1/device/office-tv/load?play=plex%3A1&dispatchId=cmd-1&deferredRetry=0&ifBusy=ask&replaceOk=1", calls.get(0));
    }

    // ── a document on a screen: reading commands and the session's reading block ──

    @Test public void nextBuildsAPostToTheScreensReadingRouteWithItsCommandId() throws Exception {
        JSONObject reply = remote.command(new JSONObject().put("device", "office-tv").put("command", "reading").put("action", "turn").put("to", "next"));
        assertTrue(calls.get(0), calls.get(0).startsWith("POST https://home.example/api/v1/device/office-tv/reading "));
        JSONObject sent = new JSONObject(calls.get(0).substring(calls.get(0).indexOf('{')));
        assertEquals("turn", sent.getString("action"));
        assertEquals("next", sent.getString("to"));
        assertEquals("cmd-1", sent.getString("commandId"));
        assertEquals("the params sit flat beside the id, and nothing else does", 3, sent.length());
        assertTrue(reply.getBoolean("accepted"));
        assertEquals("cmd-1", reply.getString("commandId"));
    }

    @Test public void eachReadingActionCarriesOnlyItsOwnParam() throws Exception {
        String[][] good = { {"turn", "to", "prev"}, {"zoom", "to", "in"}, {"zoom", "to", "out"}, {"zoom", "to", "reset"},
                {"fit", "to", "width"}, {"fit", "to", "page"}, {"layout", "to", "double"}, {"pan", "direction", "down"} };
        for (String[] g : good) {
            calls.clear();
            remote.command(new JSONObject().put("device", "office-tv").put("command", "reading").put("action", g[0])
                    .put(g[1], g[2]).put("page", 4).put("stray", "x"));
            JSONObject sent = new JSONObject(calls.get(0).substring(calls.get(0).indexOf('{')));
            assertEquals(g[0], g[2], sent.getString(g[1]));
            assertEquals(g[0], 3, sent.length());
        }
        calls.clear();
        remote.command(new JSONObject().put("device", "office-tv").put("command", "reading").put("action", "goTo").put("page", 12));
        remote.command(new JSONObject().put("device", "browser:abcd1234ef").put("command", "reading").put("action", "close").put("to", "next"));
        assertEquals(12, new JSONObject(calls.get(0).substring(calls.get(0).indexOf('{'))).getInt("page"));
        assertTrue(calls.get(1), calls.get(1).startsWith("POST https://home.example/api/v1/device/browser%3Aabcd1234ef/reading "));
        assertEquals("close takes nothing", 2, new JSONObject(calls.get(1).substring(calls.get(1).indexOf('{'))).length());
        remote.command(new JSONObject().put("device", "office-tv").put("command", "reading").put("action", "view").put("page", 48)
                .put("zoom", 9.5).put("x", 0.33333).put("y", -1));
        JSONObject view = new JSONObject(calls.get(2).substring(calls.get(2).indexOf('{')));
        assertEquals("held inside the contract", "48 4.0 0.333 0.0", view.getInt("page") + " " + view.getDouble("zoom") + " " + view.getDouble("x") + " " + view.getDouble("y"));
    }

    @Test public void aReadingCommandOutsideTheContractIsRefusedBeforeSending() throws Exception {
        JSONObject[] bad = {
                new JSONObject().put("action", "flip"),
                new JSONObject().put("action", "turn"),
                new JSONObject().put("action", "turn").put("to", "last"),
                new JSONObject().put("action", "zoom").put("to", "page"),
                new JSONObject().put("action", "fit").put("to", "in"),
                new JSONObject().put("action", "pan").put("direction", "north"),
                new JSONObject().put("action", "goTo").put("page", 0),
                new JSONObject().put("action", "goTo").put("page", 1.5),
                new JSONObject().put("action", "goTo"),
                new JSONObject().put("action", "view").put("zoom", 2).put("x", .5).put("y", .5),
                new JSONObject().put("action", "view").put("page", 2).put("x", .5).put("y", .5),
        };
        for (JSONObject b : bad) {
            try { remote.command(b.put("device", "office-tv").put("command", "reading")); fail(b.toString()); }
            catch (IllegalArgumentException expected) { }
        }
        assertEquals(0, calls.size());
    }

    @Test public void aRefusedReadingCommandCarriesHomesCode() throws Exception {
        status = 409; body = "{\"ok\":false,\"code\":\"DEVICE_OFFLINE\",\"error\":\"offline\"}";
        JSONObject reply = remote.command(new JSONObject().put("device", "office-tv").put("command", "reading").put("action", "close"));
        assertFalse(reply.getBoolean("accepted"));
        assertEquals(409, reply.getInt("status"));
        assertEquals("DEVICE_OFFLINE", reply.getString("code"));
    }

    @Test public void aSessionsOwnReadingBlockIsNoDocument() throws Exception {
        body = "{\"state\":\"paused\",\"reading\":{\"page\":126,\"pageCount\":128}}";
        assertFalse(remote.session("office-tv").getJSONObject("snapshot").has("reading"));
    }
}
