package dev.daysidestation.dayside.cap.mediaservice;

import static org.junit.Assert.*;
import dev.daysidestation.dayside.core.backend.Http;
import java.io.File;
import java.nio.file.Files;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class DeviceActivitiesTest {
    private static JSONObject entry(String schema) throws Exception {
        File f = new File("../../../../../shared/contracts/device-activity/fixtures.json");
        return new JSONObject(new String(Files.readAllBytes(f.toPath()))).getJSONObject("activities").getJSONObject(schema).getJSONObject("valid");
    }

    private static JSONObject card(JSONObject row) throws Exception {
        return DeviceActivities.read(new JSONObject().put("version",1).put("activities",new JSONArray().put(row.put("primary",true)))).card();
    }

    @Test public void aCardTakesItsPictureAndProgressFromTheActivityWhateverIsOn() throws Exception {
        JSONObject reading = entry("reading.session");
        reading.getJSONObject("payload").put("title","August 2010").put("cover","/api/v1/proxy/komga/cover");
        reading.put("progress",new JSONArray().put(new JSONObject().put("key","page").put("kind","pages").put("unit","pages")
                .put("direction","up").put("current",104).put("to",105).put("total",128).put("rate",0).put("advancing",false)));
        JSONObject doc = card(reading);
        assertEquals("August 2010",doc.getString("title"));
        assertEquals("/api/v1/proxy/komga/cover",doc.getString("picture"));
        assertEquals("104\u2013105",doc.getString("place"));
        assertEquals(105/128.0,doc.getDouble("fraction"),1e-6);
        assertFalse("a document neither plays nor pauses",doc.has("state"));

        JSONObject playing = entry("media.playback");
        playing.getJSONObject("payload").put("state","playing").getJSONObject("currentItem").put("title","Flows").put("thumbnail","/api/v1/art");
        playing.put("progress",new JSONArray().put(new JSONObject().put("key","playback").put("kind","elapsed").put("unit","seconds")
                .put("direction","up").put("current",13).put("total",100).put("rate",1.5).put("advancing",true)));
        JSONObject song = card(playing);
        assertEquals("Flows",song.getString("title"));
        assertEquals("/api/v1/art",song.getString("picture"));
        assertEquals("playing",song.getString("state"));
        assertEquals(13,song.getDouble("position"),0);
        assertEquals(100,song.getDouble("duration"),0);
        assertEquals(1.5,song.getDouble("rate"),0);
        assertFalse(song.has("fraction"));
    }

    @Test public void sharedReaderCases() throws Exception {
        File file = new File("../../../../../shared/contracts/device-activity/reader-cases.json");
        JSONArray cases = new JSONArray(new String(Files.readAllBytes(file.toPath())));
        for (int i=0; i<cases.length(); i++) {
            JSONObject c = cases.getJSONObject(i);
            DeviceActivities rows = DeviceActivities.read(c.getJSONObject("snapshot"));
            JSONArray accepted = rows.report(0).getJSONArray("activities");
            JSONArray acceptedIds = new JSONArray(), expectedIds = c.getJSONArray("expectedIds");
            JSONObject labels = c.getJSONObject("labels");
            for (int k=0; k<accepted.length(); k++) {
                JSONObject row = accepted.getJSONObject(k);
                String id = row.getString("id");
                acceptedIds.put(id);
                if (labels.has(id)) {
                    assertEquals(labels.getString(id), row.getString("label"));
                    assertEquals(0, row.getJSONObject("payload").length());
                    assertEquals(6, row.length());
                }
            }
            String expectedPrimaryId = c.isNull("expectedPrimaryId") ? null : c.getString("expectedPrimaryId");
            assertEquals(c.getString("name"), expectedIds.toString(), acceptedIds.toString());
            JSONObject words = c.optJSONObject("progressWords");
            for (int k=0; words != null && k<accepted.length(); k++) {
                JSONObject row = accepted.getJSONObject(k);
                assertEquals(c.getString("name"), words.getString(row.getString("id")), ActivityProgress.words(ActivityProgress.of(row)));
            }
            assertEquals(expectedPrimaryId, rows.primary == null ? null : rows.primary.getString("id"));
        }
    }

    /** The web runs the same cases (tests/unit/deviceActivity/viewers.test.mjs): both must say and offer the same. */
    @Test public void aScreenReadsTheSameHereAndOnTheWeb() throws Exception {
        File file = new File("../../../../../shared/contracts/device-activity/reader-cases.json");
        JSONArray cases = new JSONArray(new String(Files.readAllBytes(file.toPath())));
        int run = 0;
        for (int i=0; i<cases.length(); i++) {
            JSONObject c = cases.getJSONObject(i), says = c.optJSONObject("says");
            if (says == null) continue;
            run++;
            String name = c.getString("name");
            JSONObject page = c.getJSONObject("snapshot"), session = null;
            JSONArray rows = DeviceActivities.read(page).report(0).getJSONArray("activities");
            for (int k=0; k<rows.length(); k++) {
                JSONObject row = rows.getJSONObject(k), said = says.optJSONObject(row.getString("id"));
                if ("media.playback".equals(row.getString("schema"))) session = row.getJSONObject("payload");
                if (said == null) continue;
                if ("media.slideshow".equals(row.getString("schema")) || name.startsWith("every viewer describes a magazine")) {
                    assertFalse("its player is not listed beside it",DeviceActivities.read(page).lines(0).contains("\n\n"));
                }
                assertEquals(name,said.getString("title"),DeviceActivities.title(row,0));
                assertEquals(name,said.getString("line"),DeviceActivities.line(row));
                assertEquals(name,said.optString("next"),DeviceActivities.next(row));
            }
            // What the remote is given: the picture and the buttons, beside the session the screen sends.
            String playing = (session == null ? new JSONObject().put("sessionId","session").put("state","playing") : session).toString();
            java.util.List<Runnable> aside = new java.util.ArrayList<>();
            Wire wire = new Wire() {
                @Override public Reply get(String path) { return new Reply(200,path.contains("/session?") ? playing : page.toString()); }
            };
            ScreenRemote remote = new ScreenRemote(wire,s -> s,() -> "",() -> "id",() -> 0).withAside(aside::add);
            remote.session("device");
            aside.remove(0).run();
            JSONObject shown = remote.session("device").getJSONObject("snapshot"), offered = c.getJSONObject("actions");
            JSONObject reading = shown.optJSONObject("reading");
            assertEquals(name,String.valueOf(offered.optJSONArray("player")),String.valueOf(shown.optJSONArray("actions")));
            assertEquals(name,String.valueOf(offered.optJSONArray("document")),
                    String.valueOf(reading == null ? null : reading.optJSONArray("actions")));
            JSONArray may = c.optJSONArray("controls"), has = new JSONArray();
            JSONObject offer = remote.session("device").optJSONObject("controls");
            JSONArray items = offer == null ? new JSONArray() : offer.getJSONArray("items");
            for (int k=0; k<items.length(); k++) {
                has.put(items.getJSONObject(k).getString("label") + (items.getJSONObject(k).optBoolean("confirm") ? " (asks first)" : ""));
            }
            assertEquals(name,String.valueOf(may == null ? new JSONArray() : may),has.toString());
            JSONObject top = says.getJSONObject(c.getString("expectedPrimaryId"));
            if (!top.isNull("picture")) assertEquals(name,top.getString("picture"),shown.getJSONObject("currentItem").getString("thumbnail"));
        }
        assertTrue(run >= 8);
    }

    @Test public void anOpenDocumentSaysItsPagesAndWhatCanBeDoneToIt() throws Exception {
        File file = new File("../../../../../shared/contracts/device-activity/reader-cases.json");
        JSONArray cases = new JSONArray(new String(Files.readAllBytes(file.toPath())));
        JSONObject page = null;
        for (int i=0; i<cases.length(); i++) {
            if (cases.getJSONObject(i).getString("name").startsWith("an open document")) page = cases.getJSONObject(i).getJSONObject("snapshot");
        }
        DeviceActivities doc = DeviceActivities.read(page);
        assertEquals("August 2010 · Pages 90–91 of 128 · Kaziranga",doc.summary());
        assertTrue(doc.lines(0).contains("\nUp next · Lost Giants"));
        JSONObject open = doc.document();
        assertEquals(90,open.getInt("page"));
        assertEquals(128,open.getInt("pageCount"));
        assertEquals(91,open.getInt("to"));
        assertEquals(1.5,open.getDouble("zoom"),0.001);
        assertEquals("page",open.getString("fit"));
        assertEquals("double",open.getString("layout"));
        assertEquals("[\"turn\",\"zoom\"]",open.getJSONArray("actions").toString());
        assertNull("an old page: nobody knows what is open now",DeviceActivities.read(new JSONObject(page.toString()).put("stale",true)).document());
        page.getJSONArray("activities").getJSONObject(0).getJSONArray("contexts").remove(2);
        assertEquals("a view with no controls: seen, not worked",0,DeviceActivities.read(page).document().getJSONArray("actions").length());
        page.getJSONArray("activities").getJSONObject(0).getJSONArray("contexts").remove(0);
        assertNull("with no view it is not one a remote can work",DeviceActivities.read(page).document());
    }

    @Test public void theRemoteFollowsTheDocumentAndTheActionsBesideItsSession() throws Exception {
        java.util.List<Runnable> aside = new java.util.ArrayList<>();
        java.util.List<String> asked = new java.util.ArrayList<>();
        long[] now = {0}, revision = {3};
        boolean[] refused = {false};
        JSONObject song = entry("media.playback").put("id","music").put("primary",false).put("contexts",new JSONArray()
                .put(new JSONObject().put("schema","controlTarget").put("version",1).put("payload",new JSONObject()
                        .put("activityId","music").put("actions",new JSONArray().put("skipNext")))));
        JSONObject step = new JSONObject().put("key","page").put("kind","pages").put("unit","pages").put("direction","up")
                .put("current",4).put("total",52).put("rate",0).put("advancing",false);
        JSONObject doc = entry("reading.session").put("id","doc").put("progress",new JSONArray().put(step)).put("contexts",new JSONArray()
                .put(new JSONObject().put("schema","view").put("version",1).put("payload",new JSONObject()
                        .put("zoom",1).put("fit","page").put("layout","single")))
                .put(new JSONObject().put("schema","controlTarget").put("version",1).put("payload",new JSONObject()
                        .put("activityId","doc").put("actions",new JSONArray().put("turn")))));
        Wire wire = new Wire() {
            @Override public Reply get(String path) {
                if (path.contains("/session?")) return new Reply(200,"{\"sessionId\":\"music\",\"reading\":{\"page\":9}}");
                asked.add(path.substring(path.indexOf("version=1")));
                return refused[0] ? new Reply(502,"") : new Reply(200,"{\"deviceId\":\"tv\",\"version\":1,\"revision\":" + revision[0]
                        + ",\"activities\":" + new JSONArray().put(doc).put(song) + "}");
            }
        };
        ScreenRemote remote = new ScreenRemote(wire,s -> s,() -> "",() -> "id",() -> now[0]).withAside(aside::add);
        assertFalse("the session does not wait, and its own word is not taken",remote.session("tv").getJSONObject("snapshot").has("reading"));
        remote.session("tv");
        assertEquals("one read at a time",1,aside.size());
        aside.remove(0).run();
        JSONObject seen = remote.session("tv").getJSONObject("snapshot");
        assertEquals(4,seen.getJSONObject("reading").getInt("page"));
        assertEquals("[\"turn\"]",seen.getJSONObject("reading").getJSONArray("actions").toString());
        assertEquals("[\"skipNext\"]",seen.getJSONArray("actions").toString());

        asked.clear();
        step.put("current",5);
        revision[0] = 4;
        aside.remove(0).run();
        assertEquals("the next change is waited for","version=1&since=3",asked.get(0));
        assertEquals(5,remote.session("tv").getJSONObject("snapshot").getJSONObject("reading").getInt("page"));

        asked.clear();
        aside.remove(0).run();
        assertEquals("nothing changed, nothing more is read",java.util.Collections.singletonList("version=1&since=4"),asked);

        refused[0] = true;
        remote.session("tv");
        aside.remove(0).run();
        seen = remote.session("tv").getJSONObject("snapshot");
        assertEquals("after a lost read the last page stands a while",5,seen.getJSONObject("reading").getInt("page"));
        assertEquals("what may be done to what plays stands","[\"skipNext\"]",seen.getJSONArray("actions").toString());
        assertTrue("and is not asked again at once",aside.isEmpty());
        now[0] = ScreenRemote.KEPT_MS;
        assertFalse("but not for long",remote.session("tv").getJSONObject("snapshot").has("actions"));
        asked.clear();
        aside.remove(0).run();
        assertEquals("nothing known: read at once","version=1",asked.get(0));
    }

    @Test public void aDocumentOutlivesALostReadButNotARefusal() throws Exception {
        long[] now = {0};
        int[] status = {200};
        JSONObject step = new JSONObject().put("key","page").put("kind","pages").put("unit","pages").put("direction","up")
                .put("current",106).put("total",128).put("rate",0).put("advancing",false);
        JSONObject doc = entry("reading.session").put("id","doc").put("progress",new JSONArray().put(step)).put("contexts",new JSONArray()
                .put(new JSONObject().put("schema","view").put("version",1).put("payload",new JSONObject()
                        .put("zoom",1).put("fit","page").put("layout","single"))));
        doc.getJSONObject("payload").put("workId","komga:b").put("contentId","komga:b").put("title","August 2010").put("cover","/api/v1/cover?w=800");
        String[] item = {"komga:b"};
        for (int refusal : new int[] {401,403,404,0,502}) {
            java.util.List<Runnable> aside = new java.util.ArrayList<>();
            now[0] = 0;
            status[0] = 200;
            Wire wire = new Wire() {
                @Override public Reply get(String path) {
                    if (path.contains("/session?") && item[0].isEmpty()) return new Reply(204,"");
                    if (path.contains("/session?")) return new Reply(200,"{\"sessionId\":\"s\",\"currentItem\":{\"contentId\":\"" + item[0]
                            + "\",\"thumbnail\":\"/api/v1/small\"}}");
                    if (status[0] == 0) throw new java.io.UncheckedIOException(new java.io.IOException("no network"));
                    return new Reply(status[0],"{\"deviceId\":\"tv\",\"version\":1,\"revision\":3,\"activities\":" + new JSONArray().put(doc) + "}");
                }
            };
            ScreenRemote remote = new ScreenRemote(wire,s -> "https://home" + s,() -> "",() -> "id",() -> now[0]).withAside(aside::add);
            remote.session("tv");
            aside.remove(0).run();
            JSONObject seen = remote.session("tv").getJSONObject("snapshot");
            assertEquals(106,seen.getJSONObject("reading").getInt("page"));
            assertEquals("its cover, large","https://home/api/v1/cover?w=800",seen.getJSONObject("currentItem").getString("thumbnail"));
            assertEquals("a player holds the document itself: still nothing to play",0,
                    remote.session("tv").getJSONObject("snapshot").getJSONArray("actions").length());
            item[0] = "plex:1";
            assertEquals("another item keeps its own picture","https://home/api/v1/small",
                    remote.session("tv").getJSONObject("snapshot").getJSONObject("currentItem").getString("thumbnail"));
            item[0] = "";
            assertEquals(200,remote.session("tv").getInt("status"));
            JSONObject alone = remote.session("tv").getJSONObject("snapshot");
            assertEquals("no player holds it: the activity's own picture","https://home/api/v1/cover?w=800",
                    alone.getJSONObject("currentItem").getString("thumbnail"));
            assertEquals("August 2010",alone.getJSONObject("currentItem").getString("title"));
            assertEquals("and nothing of a player's to press",0,alone.getJSONArray("actions").length());
            item[0] = "komga:b";

            now[0] = 5000;
            status[0] = refusal;
            aside.remove(0).run();
            boolean lost = refusal == 0 || refusal == 502;
            assertEquals("just after " + refusal,lost,remote.session("tv").getJSONObject("snapshot").has("reading"));
            if (!lost) continue;
            now[0] = 5000 + ScreenRemote.UNREAD_MS;
            remote.session("tv");
            aside.remove(0).run();
            now[0] = 5000 + ScreenRemote.KEPT_MS - 1;
            assertTrue("a second loss does not start the time again, nor end it",remote.session("tv").getJSONObject("snapshot").has("reading"));
            now[0]++;
            item[0] = "";
            assertEquals("nothing plays and nothing is open",204,remote.session("tv").getInt("status"));
            item[0] = "komga:b";
            assertFalse("then it goes",remote.session("tv").getJSONObject("snapshot").has("reading"));
        }
    }

    @Test public void versionedRows() throws Exception {
        JSONObject page = new JSONObject().put("version",1).put("activities",new JSONArray());
        assertNull(DeviceActivities.read(page).primary);
        JSONObject a = entry("media.playback"), b = entry("media.playback").put("primary",false).put("id","film");
        b.getJSONObject("payload").put("sessionId","second").getJSONObject("currentItem").put("title","A film");
        JSONObject workout = entry("fitness.workout").put("primary",false);
        JSONArray riders = workout.getJSONObject("payload").getJSONArray("participants");
        riders.getJSONObject(0).put("cadenceRpm",0).put("sampledAt",100000);
        riders.getJSONObject(1).put("cadenceRpm",17).put("sampledAt",90000);
        workout.getJSONObject("audience").getJSONArray("people").getJSONObject(0).put("guest",true);
        page.put("activities",new JSONArray().put(a).put(b).put(workout)).put("stale",true);
        DeviceActivities rows = DeviceActivities.read(page);
        assertTrue(rows.stale);
        assertEquals("music",rows.primary.getJSONObject("payload").getString("sessionId"));
        assertFalse(rows.lines(100000).contains("RPM"));
        rows = DeviceActivities.read(page.put("stale",false));
        assertEquals(110000,rows.measurementsExpireAt(100000));
        assertFalse(rows.lines(110000).contains("RPM"));
        String detail = rows.lines(100000);
        assertTrue(detail.contains("song") && detail.contains("A film"));
        assertFalse("a session's id is nothing to read",detail.contains("music") || detail.contains("second"));
        assertTrue(detail.contains("0 RPM"));
        assertFalse(detail.contains("17 RPM") || detail.contains("rider-a"));
        workout.put("version",2);
        assertFalse(rows.lines(100000).contains("RPM"));
        workout.put("schema","unknown").put("label","Future");
        assertTrue(rows.lines(100000).contains("Future"));
    }

    /** What a screen publishes at rest (ScreenSessionPublishers.jsx). */
    private static JSONObject itself() throws Exception {
        return new JSONObject().put("id","page").put("schema","app.running").put("version",1).put("foreground",true)
                .put("primary",true).put("label","office-monitor")
                .put("payload",new JSONObject().put("appId","screen").put("mode","office-monitor"));
    }

    @Test public void aScreenOnItsOwnPageHasNothingOpen() throws Exception {
        JSONObject page = new JSONObject().put("version",1).put("activities",new JSONArray().put(itself()));
        DeviceActivities resting = DeviceActivities.read(page);
        assertNull(resting.primary);
        assertEquals("",resting.summary());
        assertEquals("",resting.lines(0));
        DeviceActivities piano = DeviceActivities.read(page.put("activities",new JSONArray().put(itself())
                .put(entry("app.running").put("label","Piano").put("primary",false))));
        assertEquals("what is put on is named by its label, never the app's id","Piano",piano.summary());
        assertFalse(piano.lines(0).contains("office"));
    }

    @Test public void theDevicesPageLeavesAScreenAtRestUnlabelled() throws Exception {
        JSONArray pages = new JSONArray()
                .put(new JSONObject().put("deviceId","office").put("version",1).put("activities",new JSONArray().put(itself())))
                .put(new JSONObject().put("deviceId","tv").put("version",1).put("activities",new JSONArray().put(entry("app.running"))));
        Wire wire = new Wire() {
            @Override public Reply get(String path, Map<String,String> headers) { return get(path); }
            @Override public Reply get(String path) {
                try {
                    return new Reply(200,new JSONObject().put("devices",pages).toString());
                } catch (Exception bad) { throw new AssertionError(bad); }
            }
        };
        JSONObject labels = new ScreenRemote(wire,s -> s,() -> "").withActivities(() -> "mobile").playing().getJSONObject("activities");
        assertTrue(labels.has("tv"));
        assertFalse(labels.has("office"));
    }

    @Test public void whatPlaysIsCountedFromTheSameReadAsTheCards() throws Exception {
        JSONArray pages = new JSONArray();
        for (String[] screen : new String[][] {{"tv","playing",""},{"den","buffering",""},{"hall","paused",""},{"attic","playing","stale"},{"mobile","playing",""}}) {
            JSONObject song = entry("media.playback");
            song.getJSONObject("payload").put("state",screen[1]);
            pages.put(new JSONObject().put("deviceId",screen[0]).put("version",1).put("stale",!screen[2].isEmpty()).put("activities",new JSONArray().put(song)));
        }
        pages.put(new JSONObject().put("deviceId","tablet").put("version",1).put("activities",new JSONArray().put(entry("game.session"))));
        java.util.List<String> asked = new java.util.ArrayList<>();
        Wire wire = new Wire() {
            @Override public Reply get(String path) {
                asked.add(path);
                try { return new Reply(200,new JSONObject().put("devices",pages).toString()); }
                catch (Exception bad) { throw new AssertionError(bad); }
            }
        };
        JSONObject reply = new ScreenRemote(wire,s -> s,() -> "").withActivities(() -> "mobile").playing();
        assertEquals("[\"tv\",\"den\"]",reply.getJSONArray("devices").toString());
        assertTrue(reply.getJSONObject("activities").has("tablet") && reply.getJSONObject("cards").has("hall"));
        assertEquals(java.util.Collections.singletonList("/api/v1/device/activities?version=1"),asked);
    }

    @Test public void isolateMalformedRowsAndRecoverPrimary() throws Exception {
        File file = new File("../../../../../shared/contracts/device-activity/fixtures.json");
        JSONObject fixtures = new JSONObject(new String(Files.readAllBytes(file.toPath()))).getJSONObject("activities");
        JSONObject page = new JSONObject().put("version",1);
        java.util.Iterator<String> keys = fixtures.keys();
        while (keys.hasNext()) {
            String schema = keys.next();
            JSONObject pair = fixtures.getJSONObject(schema);
            JSONObject good = pair.getJSONObject("valid");
            JSONArray rows = new JSONArray().put("bad").put(pair.getJSONObject("invalid")).put(good);
            assertSame(schema,good,DeviceActivities.read(page.put("activities",rows)).primary);
        }
        JSONObject app = entry("app.running").put("foreground",true);
        JSONObject music = entry("media.playback").put("foreground",true);
        JSONObject future = entry("art.display").put("version",2).put("label","Future");
        future.getJSONObject("payload").put("title","hidden");
        JSONArray rows = new JSONArray().put(music).put(app).put(future);
        DeviceActivities result = DeviceActivities.read(page.put("activities",rows));
        assertSame(music,result.primary);
        assertTrue(result.lines(0).endsWith("Future"));
        for (JSONObject row : new JSONObject[]{app,music,future}) row.put("primary",false);
        music.put("foreground",false);
        assertSame(app,DeviceActivities.read(page).primary);
        app.put("foreground",false).put("activatedAt",70);
        music.put("activatedAt",70);
        assertSame(app,DeviceActivities.read(page).primary);
        assertSame(music,DeviceActivities.read(page.put("activities",new JSONArray()
                .put(music.put("activatedAt",71)).put(app))).primary);
    }

    @Test public void seedAlreadyResumedWindow() throws Exception {
        String key = "resumed-window";
        assertEquals("",NativeWindows.resumedWindow());
        dev.daysidestation.dayside.api.ShellComponents.publish(key,(java.util.function.Supplier<String>)
                () -> "dev.daysidestation.dayside.cap.nativehome.shell.HomeActivity");
        try {
            JSONObject sample = NativeWindows.sample("cold",NativeWindows.resumedWindow(),100,0);
            assertEquals("clock",sample.getString("window"));
        } finally {
            dev.daysidestation.dayside.api.ShellComponents.publish(key,null);
        }
    }

    @Test public void nativeWindows() throws Exception {
        java.util.concurrent.atomic.AtomicLong time = new java.util.concurrent.atomic.AtomicLong(100);
        java.util.concurrent.BlockingQueue<String> sends = new java.util.concurrent.LinkedBlockingQueue<>();
        Wire live = new Wire() {
            @Override public Reply postJson(String url,String body,Map<String,String> headers) {
                Reply reply = super.postJson(url,body,headers);
                time.addAndGet(100);
                sends.add(body);
                return reply;
            }
        };
        PlayInbox publisher = new PlayInbox(live,s -> s,"mobile","installation","model",() -> "test",s -> {},null,null);
        NativeWindows windows = new NativeWindows(new android.app.Application(),publisher,()->true,
                "window",time::get);
        try {
            android.app.Activity clock = new dev.daysidestation.dayside.cap.nativehome.shell.HomeActivity();
            android.app.Activity input = new dev.daysidestation.dayside.cap.quickinput.shell.TextInputActivity();
            android.app.Activity player = new dev.daysidestation.dayside.cap.mediaservice.shell.NowPlayingActivity();
            android.app.Activity home = new dev.daysidestation.dayside.cap.widgets.shell.PhoneHomeActivity();
            windows.onActivityResumed(clock);
            assertNotNull(sends.poll(2,java.util.concurrent.TimeUnit.SECONDS)); // open
            assertNotNull(sends.poll(2,java.util.concurrent.TimeUnit.SECONDS)); // post-registration sample
            windows.onActivityResumed(input);
            windows.onActivityPaused(clock); // a late pause must not clear the new owner
            assertNotNull(sends.poll(2,java.util.concurrent.TimeUnit.SECONDS));
            windows.onActivityResumed(player);
            assertNotNull(sends.poll(2,java.util.concurrent.TimeUnit.SECONDS));
            windows.onActivityResumed(home);
            assertNotNull(sends.poll(2,java.util.concurrent.TimeUnit.SECONDS));
            windows.onActivityPaused(home);
            assertNotNull(sends.poll(2,java.util.concurrent.TimeUnit.SECONDS));
            File car = new File("../../../../../tests/unit/deviceActivity/car-window.json");
            JSONArray callbacks = new JSONArray(new String(Files.readAllBytes(car.toPath())));
            for (int i=0;i<callbacks.length();i++) {
                windows.car(callbacks.getJSONObject(i));
                assertNotNull(sends.poll(2,java.util.concurrent.TimeUnit.SECONDS));
            }
        } finally { windows.close(); }
        assertNotNull(sends.poll(2,java.util.concurrent.TimeUnit.SECONDS)); // disposal
        Wire wire = live;
        assertEquals("native-ui",wire.requests.getJSONObject(0).getString("slot"));
        assertFalse(wire.requests.toString().contains("quickinput"));
        Files.write(new File("build/window-wire.json").toPath(),wire.requests.toString(2).getBytes());
        File fixture = new File("../../../../../tests/unit/deviceActivity/window-wire.json");
        assertEquals(new String(Files.readAllBytes(fixture.toPath())).trim(),wire.requests.toString(2));
    }

    static class Wire implements Http {
        JSONArray requests = new JSONArray();
        public Reply get(String url) { return new Reply(404,""); }
        public Reply postFile(String url,String type,File file,Map<String,String> headers) {throw new AssertionError();}
        public Reply postJson(String url,String body) {throw new AssertionError();}
        public Reply postJson(String url,String body,Map<String,String> headers) {
            assertEquals("Bearer test",headers.get("Authorization"));
            assertEquals("fleet:mobile",headers.get("X-Dayside-Device"));
            try { requests.put(new JSONObject(body)); } catch (Exception bad) { throw new AssertionError(bad); }
            return new Reply(200,"{\"lease\":\"test\",\"serverTime\":200000}");
        }
    }

    @Test public void remoteMergesActivityOnlyDevicesAndRestartsDetailWithoutPartialResults() throws Exception {
        Wire wire = new Wire() {
            int reads;
            @Override public Reply get(String path, Map<String,String> headers) {
                throw new AssertionError("the owner's session goes with it, never a header of its own");
            }
            @Override public Reply get(String path) {
                try {
                    JSONObject app = entry("app.running");
                    JSONObject page = new JSONObject().put("deviceId","tv").put("version",1).put("revision",3)
                            .put("activities",new JSONArray().put(app));
                    switch (++reads) {
                        case 1: return new Reply(200,new JSONObject().put("devices",new JSONArray().put(page)).toString());
                        case 2: case 4: case 7: return new Reply(200,page.toString());
                        case 3: return new Reply(409,"");
                        case 5: case 8:
                            assertTrue(path.endsWith("view=detail"));
                            return new Reply(200,page.put("cursor","1").toString());
                        case 6:
                            assertTrue(path.endsWith("revision=3&cursor=1"));
                            return new Reply(200,page.put("activities",new JSONArray().put(entry("media.playback"))).toString());
                        case 9: return new Reply(403,"");
                        default: return new Reply(404,"");
                    }
                } catch (Exception bad) { throw new AssertionError(bad); }
            }
        };
        ScreenRemote remote = new ScreenRemote(wire,s -> s,() -> "").withActivities(() -> "mobile");
        JSONObject response = remote.playing();
        assertEquals(0,response.getJSONArray("devices").length());
        assertTrue(response.getJSONObject("activities").getString("tv").contains("Running"));
        String detail = remote.detail("tv").getString("lines");
        assertTrue(detail.contains("Running") && detail.contains("song"));
        assertFalse(remote.detail("tv").has("lines"));
        try { remote.playing(); fail("home said no"); } catch (MediaApi.Refused no) { assertEquals(404,no.status); }
    }

    @Test public void aScreenThatChangesBetweenTheTwoReadsIsReadInOneTry() throws Exception {
        java.util.List<String> asked = new java.util.ArrayList<>();
        Wire wire = new Wire() {
            @Override public Reply get(String path) {
                asked.add(path);
                try {
                    long revision = asked.size() + 2; // every report counts as a change
                    if (path.contains("&revision=") && !path.contains("&cursor=")) return new Reply(409,"");
                    if (path.contains("&cursor=")) {
                        assertTrue(path,path.endsWith("&revision=4&cursor=1")); // the first page's own, not the summary's
                        revision = 4;
                    }
                    JSONObject page = new JSONObject().put("deviceId","tv").put("version",1).put("revision",revision)
                            .put("activities",new JSONArray().put(entry(path.contains("&cursor=") ? "media.playback" : "app.running")));
                    if (path.endsWith("view=detail")) page.put("cursor","1");
                    return new Reply(200,page.toString());
                } catch (Exception bad) { throw new AssertionError(bad); }
            }
        };
        String detail = new ScreenRemote(wire,s -> s,() -> "").withActivities(() -> "mobile").detail("tv").getString("lines");
        assertTrue(detail.contains("Running") && detail.contains("song"));
        assertEquals("summary, first page, second page",3,asked.size());
    }

    @Test public void whatAnAppOffersReachesTheRemoteWhateverKindItIs() throws Exception {
        JSONObject offer = new JSONObject().put("schema","controls").put("version",1).put("payload",new JSONObject().put("activityId","kite")
                .put("items",new JSONArray().put(new JSONObject().put("id","cut").put("label","Cut the line").put("confirm",true).put("saves",true).put("warning","The kite is lost."))));
        JSONObject kite = new JSONObject().put("id","kite").put("schema","kite.flight").put("version",1).put("label","Kite").put("primary",true)
                .put("payload",new JSONObject()).put("contexts",new JSONArray().put(offer));
        java.util.List<String> sent = new java.util.ArrayList<>();
        Wire wire = new Wire() {
            @Override public Reply get(String path) {
                if (path.contains("/session?")) return new Reply(204,"");
                return new Reply(200,"{\"version\":1,\"deviceId\":\"den\",\"revision\":1,\"activities\":" + new JSONArray().put(kite) + "}");
            }
            @Override public Reply postJson(String path, String body) { sent.add(path + " " + body); return new Reply(200,"{\"ok\":true,\"note\":\"It is in the tree\"}"); }
        };
        ScreenRemote remote = new ScreenRemote(wire,s -> s,() -> "",() -> "id-1",() -> 0L).withAside(Runnable::run);
        remote.session("den");
        JSONObject reply = remote.session("den");
        assertEquals("nothing plays",204,reply.getInt("status"));
        assertEquals("Cut the line",reply.getJSONObject("controls").getJSONArray("items").getJSONObject(0).getString("label"));
        assertEquals("The kite is lost.",reply.getJSONObject("controls").getJSONArray("items").getJSONObject(0).getString("warning"));
        JSONObject done = remote.command(new JSONObject().put("device","den").put("command","activity").put("activityId","kite").put("action","cut").put("confirmed",true));
        assertTrue(done.getBoolean("accepted"));
        assertEquals("what the screen says of it","It is in the tree",done.getString("note"));
        assertTrue(sent.get(0),sent.get(0).startsWith("/api/v1/device/den/activity-control "));
        JSONObject body = new JSONObject(sent.get(0).substring(sent.get(0).indexOf(' ') + 1));
        assertEquals("kite cut true",body.getString("activityId") + " " + body.getString("action") + " " + body.getBoolean("confirmed"));
    }

    @Test public void aDeviceWithSeveralScreensSaysThemInOneLine() throws Exception {
        String[] status = {"{\"reachable\":true,\"screens\":[{\"id\":\"tv\",\"name\":\"TV\",\"power\":\"on\",\"role\":\"main\"},"
                + "{\"id\":\"desk\",\"name\":\"Desk\",\"power\":\"no-picture\",\"role\":\"sidecar\"},{\"id\":\"wall\",\"name\":\"Wall\",\"power\":\"unknown\"},{\"id\":\"x\"}]}"};
        int[] session = {204};
        Wire wire = new Wire() {
            @Override public Reply get(String path) {
                if (path.contains("/session?")) return new Reply(session[0],"{\"sessionId\":\"s\"}");
                return new Reply(200,"{\"version\":1,\"deviceId\":\"den\",\"revision\":1,\"activities\":[],\"status\":" + status[0] + "}");
            }
        };
        ScreenRemote remote = new ScreenRemote(wire,s -> s,() -> "").withAside(Runnable::run);
        remote.session("den");
        assertEquals("idle","TV on, Desk has no picture, Wall",remote.session("den").getString("screens"));
        assertEquals("the device is still idle",204,remote.session("den").getInt("status"));
        session[0] = 200;
        assertEquals("playing","TV on, Desk has no picture, Wall",remote.session("den").getString("screens"));

        status[0] = "{\"reachable\":true}";
        remote = new ScreenRemote(wire,s -> s,() -> "").withAside(Runnable::run);
        remote.session("den");
        assertFalse("a device that names none is as before",remote.session("den").has("screens"));
    }

    @Test public void aScreenThatPlaysNothingStillSaysWhatIsOpenOnIt() throws Exception {
        String piano = "{\"id\":\"p\",\"schema\":\"piano.practice\",\"version\":1,\"label\":\"Piano practice\",\"primary\":true,\"focused\":true,"
                + "\"payload\":{\"instrument\":\"Piano\",\"exercise\":\"A small tune\",\"performing\":false}}";
        String[] rows = {piano};
        int[] session = {204};
        Wire wire = new Wire() {
            @Override public Reply get(String path) {
                if (path.contains("/session?")) return new Reply(session[0],"{\"sessionId\":\"s\"}");
                return new Reply(200,"{\"version\":1,\"deviceId\":\"den\",\"revision\":1,\"activities\":[" + rows[0] + "]}");
            }
        };
        ScreenRemote remote = new ScreenRemote(wire,s -> s,() -> "").withAside(Runnable::run);
        remote.session("den");
        assertEquals("the words of its card","Piano · A small tune",remote.session("den").getString("doing"));
        assertEquals("the device still plays nothing",204,remote.session("den").getInt("status"));
        session[0] = 200;
        assertFalse("a player's item says it itself",remote.session("den").has("doing"));

        rows[0] = "";
        session[0] = 204;
        remote = new ScreenRemote(wire,s -> s,() -> "").withAside(Runnable::run);
        remote.session("den");
        assertFalse("nothing is open",remote.session("den").has("doing"));
    }

    @Test public void aForbiddenDeviceIsNotAskedAboutAgainUntilTheSignInChangesOrThePersonComesBack() throws Exception {
        long[] now = {0};
        int[] person = {7};
        String[] body = {"Forbidden"};
        java.util.List<String> asked = new java.util.ArrayList<>();
        Wire wire = new Wire() {
            @Override public Reply get(String path) {
                if (path.contains("/session?")) return new Reply(200,"{\"sessionId\":\"s\"}");
                asked.add(path.substring(0,path.indexOf("/activities")));
                return new Reply(403,body[0]);
            }
        };
        ScreenRemote remote = new ScreenRemote(wire,s -> s,() -> "",() -> "id",() -> now[0])
                .withAside(Runnable::run).withSignIn(address -> person[0]);
        for (int i = 0; i < 30; i++, now[0] += 20_000) remote.session("speaker");
        assertEquals("ten minutes on the Devices page","[/api/v1/device/speaker]",asked.toString());
        remote.session("tv");
        assertEquals("another device is another question",2,asked.size());

        person[0] = 8;
        remote.session("speaker");
        assertEquals("somebody else is signed in",3,asked.size());

        now[0] += ScreenRemote.LEFT_MS;
        remote.session("speaker");
        assertEquals("the person left and came back",4,asked.size());

        asked.clear();
        body[0] = "<html>Cloudflare</html>";
        person[0] = 9;
        now[0] += 20_000;
        for (int i = 0; i < 3; i++, now[0] += 20_000) remote.session("speaker");
        assertEquals("not home's own answer: asked again",3,asked.size());
    }

    @Test public void aForbiddenPublisherPostsNoMoreUntilItsCredentialChanges() throws Exception {
        for (int refusedAt : new int[] {1, 3}) {
            String[] credential = {"one"};
            Wire wire = new Wire() {
                @Override public Reply postJson(String path, String body, Map<String,String> headers) {
                    assertEquals("Bearer " + credential[0],headers.get("Authorization"));
                    try { requests.put(new JSONObject(body)); } catch (Exception bad) { throw new AssertionError(bad); }
                    return requests.length() == refusedAt ? new Reply(403,"Forbidden")
                            : new Reply(200,"{\"lease\":\"test\",\"serverTime\":200000}");
                }
            };
            PlayInbox inbox = new PlayInbox(wire,s -> s,"mobile","installation","model",() -> credential[0],s -> {},null,null);
            JSONObject sample = new JSONObject().put("instanceId","generation").put("sessionId","music")
                    .put("contentId","song").put("format","audio").put("state","playing").put("position",0)
                    .put("shuffle",false).put("repeat","off").put("volume",0);
            for (int t = 100; t < 600_000; t += t < 300 ? 100 : 5000) inbox.observe(sample.put("sample",t),t);
            assertEquals("ten minutes of music",refusedAt,wire.requests.length());
            credential[0] = "two";
            inbox.observe(sample.put("sample",700_000),700_000);
            assertEquals("open",wire.requests.getJSONObject(refusedAt).getString("action"));
        }
    }

    @Test public void refusedReplacementOnlyProbesWithOpenAfterBackoff() throws Exception {
        for (int status : new int[] {401, 403, 404, 405}) {
            Wire wire = new Wire() {
                @Override public Reply postJson(String path, String body, Map<String,String> headers) {
                    Reply accepted = super.postJson(path,body,headers);
                    return requests.length() == 3 ? new Reply(status,"") : accepted;
                }
            };
            PlayInbox inbox = new PlayInbox(wire,s -> s,"mobile","installation","model",() -> "test",s -> {},null,null);
            JSONObject sample = new JSONObject().put("instanceId","generation").put("sessionId","music")
                    .put("contentId","song").put("format","audio").put("state","playing").put("position",0)
                    .put("shuffle",false).put("repeat","off").put("volume",0);
            for (int t : new int[] {100, 200, 300, 5300, 10300}) inbox.observe(sample.put("sample",t),t);
            assertEquals(3,wire.requests.length());
            inbox.observe(sample.put("sample",60300),60300);
            assertEquals("open",wire.requests.getJSONObject(3).getString("action"));
            assertFalse(wire.requests.getJSONObject(3).has("report"));
            inbox.observe(sample.put("sample",60400),60400);
            assertEquals(1,wire.requests.getJSONObject(4).getInt("revision"));
        }
    }

    @Test public void lostLeaseRequiresFreshSampleButConflictRetainsLease() throws Exception {
        Wire wire = new Wire() {
            @Override public Reply postJson(String path, String body, Map<String,String> headers) {
                Reply accepted = super.postJson(path,body,headers);
                switch (requests.length()) {
                    case 2: return new Reply(409,"");
                    case 3: return new Reply(403,"{\"code\":\"ACTIVITY_LEASE_LOST\"}");
                    default: return accepted;
                }
            }
        };
        PlayInbox inbox = new PlayInbox(wire,s -> s,"mobile","installation","model",() -> "test",s -> {},null,null);
        JSONObject sample = new JSONObject().put("instanceId","generation").put("sessionId","music")
                .put("contentId","song").put("format","audio").put("state","playing").put("position",0)
                .put("shuffle",false).put("repeat","off").put("volume",0);
        for (int t = 100; t <= 500; t += 100) inbox.observe(sample.put("sample",t),t);
        assertEquals(2,wire.requests.getJSONObject(2).getInt("revision"));
        assertEquals("open",wire.requests.getJSONObject(3).getString("action"));
        assertEquals(1,wire.requests.getJSONObject(4).getInt("revision"));
        assertEquals(200100,wire.requests.getJSONObject(4).getJSONObject("report").getLong("observedAt"));
    }

    @Test public void capture() throws Exception {
        Wire wire = new Wire();
        PlayInbox inbox = new PlayInbox(wire,s -> s,"mobile","installation","model",() -> "test",s -> {},null,null);
        // Captured through Player.Listener and PayloadMedia by NativeActivityObserverTest.
        File input = new File("../../../../../tests/unit/deviceActivity/phone-samples.json");
        JSONArray samples = new JSONArray(new String(Files.readAllBytes(input.toPath())));
        assertTrue(inbox.observe(samples.getJSONObject(0),100));
        assertEquals(1,wire.requests.length());
        inbox.observe(samples.getJSONObject(1),140);
        inbox.observe(samples.getJSONObject(1),150);
        inbox.observe(samples.getJSONObject(2),170);
        assertEquals(3,wire.requests.length());
        assertEquals(200020,wire.requests.getJSONObject(1).getJSONObject("report").getLong("observedAt"));
        File output = new File("build/phone-wire.json");
        Files.write(output.toPath(),wire.requests.toString(2).getBytes());
        File fixture = new File("../../../../../tests/unit/deviceActivity/phone-wire.json");
        assertEquals(new String(Files.readAllBytes(fixture.toPath())).trim(),wire.requests.toString(2));
    }
}
