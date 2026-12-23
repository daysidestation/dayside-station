package dev.daysidestation.dayside.cap.mediaservice;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.CoreRuntime;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.backend.Http;
import dev.daysidestation.dayside.core.testing.TestCore;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.IOException;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/** The phone's lookup over home's search stream: drawn as sources answer, never waiting on Plex. */
public class StreamedLookupTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private CoreRuntime core;
    private MediaServiceCapability cap;
    private final StreamingApi api = new StreamingApi();

    /** A stream whose lines the test hands over one by one; closing it ends the reader, as a dropped socket does. */
    static final class ScriptedLines implements Http.Lines {
        final LinkedBlockingQueue<String> lines = new LinkedBlockingQueue<>();
        volatile boolean closed;
        static final String END = "\u0000end";

        @Override public int status() { return 200; }

        @Override public String readLine() throws IOException {
            try {
                while (!closed) {
                    String l = lines.poll(20, TimeUnit.MILLISECONDS);
                    if (l == null) continue;
                    return END.equals(l) ? null : l;
                }
                throw new IOException("closed");
            } catch (InterruptedException e) { throw new IOException(e); }
        }

        @Override public void close() { closed = true; }

        void send(JSONObject event) { lines.add("data: " + event); lines.add(""); }
    }

    static final class StreamingApi extends FakeMediaApi {
        volatile ScriptedLines next;
        volatile int status = 200;
        volatile boolean unreachable;
        volatile String asked;

        @Override public Http.Lines searchStream(String text, int take) throws Exception {
            asked = text;
            if (unreachable) throw new IOException("no route to host");
            if (status != 200) throw new Refused("search stream", status);
            return next;
        }
    }

    @Before public void setUp() throws Exception {
        core = TestCore.create(tmp.newFolder());
        cap = new MediaServiceCapability(api, () -> 0L, x -> { });
        core.add(cap);
        core.prepare(new JSONObject());
        core.settings().set(Backend.BASE_URL, "https://kiosk.example");
    }

    @After public void tearDown() { cap.stop(); TestCore.releaseMainThread(); }

    private JSONObject call(JSONObject request) { return cap.call(request).body; }

    private static JSONObject ask(String q) throws Exception {
        return new JSONObject().put("op", "lookup").put("surface", "phone").put("query", q).put("stream", true);
    }

    private static JSONObject group(JSONObject body, String key) throws Exception {
        JSONArray groups = body.getJSONArray("groups");
        for (int i = 0; i < groups.length(); i++) if (key.equals(groups.getJSONObject(i).getString("key"))) return groups.getJSONObject(i);
        return null;
    }

    private static JSONObject results(String source, String pending, JSONObject... items) throws Exception {
        JSONArray its = new JSONArray();
        for (JSONObject i : items) its.put(i);
        return new JSONObject().put("event", "results").put("source", source).put("items", its)
                .put("pending", new JSONArray(java.util.Arrays.asList(pending.isEmpty() ? new String[0] : pending.split(","))));
    }

    @Test public void theListsComeFirstAndPlexIsAddedBelowWhenItAnswers() throws Exception {
        ScriptedLines s = new ScriptedLines();
        api.next = s;
        s.send(new JSONObject().put("event", "pending").put("sources", new JSONArray().put("list").put("query").put("readalong").put("plex")));
        s.send(results("list", "query,readalong,plex", StreamedSearchTest.watchlist("scriptures2026", "Come, Follow Me 2026", 52)));
        long started = System.nanoTime();
        JSONObject first = call(ask("come follow me"));
        assertTrue("the first answer does not wait on Plex", (System.nanoTime() - started) / 1_000_000 < 2_000);
        assertEquals("come follow me", api.asked);
        assertTrue(first.getBoolean("ok"));
        assertFalse(first.getBoolean("done"));
        assertFalse(first.getBoolean("plexDone"));
        assertEquals("lists", first.getJSONArray("groups").getJSONObject(0).getString("key"));
        assertEquals("Watchlist · 52 items", group(first, "lists").getJSONArray("items").getJSONObject(0).getString("subtitle"));
        int id = first.getInt("searchId");

        s.send(results("query", "readalong,plex"));
        s.send(results("readalong", "plex", StreamedSearchTest.hymn("singalong:hymn/2", "Come, Follow Me")));
        JSONObject next = first;
        for (int i = 0; i < 20 && group(next, "hymns") == null; i++) {
            next = call(ask("come follow me").put("searchId", id).put("after", next.getInt("seq")).put("wait", 1000));
        }
        assertNotNull(group(next, "hymns"));
        assertFalse(next.getBoolean("done"));

        s.send(results("plex", "", StreamedSearchTest.movie("plex:9", "Come Follow Me Movie")));
        s.send(new JSONObject().put("event", "complete"));
        s.lines.add(ScriptedLines.END);
        for (int i = 0; i < 20 && !next.getBoolean("done"); i++) {
            next = call(ask("come follow me").put("searchId", id).put("after", next.getInt("seq")).put("wait", 1000));
        }
        assertTrue(next.getBoolean("done"));
        assertTrue(next.getBoolean("plexDone"));
        // Movies arrived last: below the Hymns already on screen.
        JSONArray groups = next.getJSONArray("groups");
        assertEquals("lists", groups.getJSONObject(0).getString("key"));
        assertEquals("hymns", groups.getJSONObject(1).getString("key"));
        assertEquals("movies", groups.getJSONObject(2).getString("key"));
        assertFalse(next.has("plexLate"));

        // Complete from every source: remembered, no second stream.
        api.next = null;
        JSONObject again = call(ask("come follow me"));
        assertTrue(again.getBoolean("done"));
        assertNotNull(group(again, "movies"));
        assertFalse(again.has("searchId"));
    }

    @Test public void aNewSearchDropsTheOldStream() throws Exception {
        ScriptedLines s = new ScriptedLines();
        api.next = s;
        s.send(results("list", "plex"));
        JSONObject first = call(ask("the star"));
        ScriptedLines t = new ScriptedLines();
        api.next = t;
        t.send(results("list", "plex"));
        call(ask("the stars"));
        assertTrue("the old connection is closed (home aborts its sources)", s.closed);
        JSONObject gone = call(ask("the star").put("searchId", first.getInt("searchId")).put("after", first.getInt("seq")));
        assertTrue(gone.getBoolean("gone"));
        assertTrue(gone.getBoolean("done"));
    }

    @Test public void cancelClosesTheConnection() throws Exception {
        ScriptedLines s = new ScriptedLines();
        api.next = s;
        s.send(results("list", "plex"));
        JSONObject first = call(ask("the star"));
        assertFalse(call(new JSONObject().put("op", "lookup-cancel").put("searchId", first.getInt("searchId") + 99)).getBoolean("cancelled"));
        assertFalse(s.closed);
        assertTrue(call(new JSONObject().put("op", "lookup-cancel").put("searchId", first.getInt("searchId"))).getBoolean("cancelled"));
        assertTrue(s.closed);
    }

    @Test public void plexFailingIsSaidAndNotRemembered() throws Exception {
        ScriptedLines s = new ScriptedLines();
        api.next = s;
        s.send(results("list", "plex", StreamedSearchTest.watchlist("a", "Star list", 3)));
        s.send(new JSONObject().put("event", "source_error").put("source", "plex").put("error", "timeout").put("pending", new JSONArray()));
        s.send(new JSONObject().put("event", "complete"));
        s.lines.add(ScriptedLines.END);
        JSONObject r = call(ask("star").put("stream", false));
        assertTrue(r.getBoolean("plexLate"));
        assertNotNull(group(r, "lists"));
        ScriptedLines again = new ScriptedLines();
        api.next = again;
        again.send(new JSONObject().put("event", "complete"));
        again.lines.add(ScriptedLines.END);
        assertFalse("asked again: not remembered", call(ask("star").put("stream", false)).has("plexLate"));
    }

    @Test public void anOlderShellGetsOneAnswerWithEverySource() throws Exception {
        ScriptedLines s = new ScriptedLines();
        api.next = s;
        s.send(results("list", "plex", StreamedSearchTest.watchlist("a", "Star list", 3)));
        new Thread(() -> {
            try {
                Thread.sleep(100);
                s.send(results("plex", "", StreamedSearchTest.album("plex:3", "Stars")));
                s.send(new JSONObject().put("event", "complete"));
                s.lines.add(ScriptedLines.END);
            } catch (Exception ignored) { }
        }).start();
        JSONObject r = call(new JSONObject().put("op", "lookup").put("surface", "phone").put("query", "star"));
        assertTrue(r.getBoolean("done"));
        assertNotNull(group(r, "lists"));
        assertNotNull(group(r, "albums"));
        assertFalse(r.has("searchId"));
    }

    @Test public void homeUnreachableIsTheOfflineAnswer() throws Exception {
        api.unreachable = true;
        JSONObject r = call(ask("star"));
        assertTrue(r.getBoolean("offline"));
        assertTrue(r.getBoolean("done"));
        assertFalse(r.optString("reason").isEmpty());
    }

    @Test public void aHomeWithoutTheStreamRouteIsAskedTheOldWay() throws Exception {
        api.status = 404;
        api.responses.put("search star 60", "{\"items\":[{\"id\":\"plex:3\",\"title\":\"Stars\",\"itemType\":\"container\","
                + "\"metadata\":{\"type\":\"album\",\"librarySectionTitle\":\"Music\"}}]}");
        JSONObject r = call(ask("star"));
        assertTrue(r.getBoolean("done"));
        assertNotNull(group(r, "albums"));
    }
}
