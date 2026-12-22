package dev.daysidestation.dayside.cap.mediaservice;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.CoreRuntime;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.backend.Http;
import dev.daysidestation.dayside.core.testing.TestCore;

import org.json.JSONObject;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/** The text routes as BackendMediaApi asks them (readalong B3). */
public class BackendTextApiTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private final List<String> urls = new ArrayList<>();
    private final List<Map<String, String>> headers = new ArrayList<>();
    private final List<String> posted = new ArrayList<>();
    private int status = 200;
    private String body = "{}";
    private Map<String, String> replyHeaders = Collections.emptyMap();
    private BackendMediaApi api;

    @Before public void setUp() throws Exception {
        CoreRuntime core = TestCore.create(tmp.newFolder());
        Backend backend = Backend.from(core);
        core.settings().set(Backend.BASE_URL, "https://kiosk.example");
        api = new BackendMediaApi(backend, new Http() {
            @Override public Reply get(String url) { return get(url, Collections.<String, String>emptyMap()); }
            @Override public Reply get(String url, Map<String, String> h) {
                urls.add(url);
                headers.add(h);
                return new Reply(status, body, replyHeaders);
            }
            @Override public Reply postJson(String url, String json) {
                urls.add(url);
                posted.add(json);
                return new Reply(status, body, replyHeaders);
            }
            @Override public Reply postFile(String url, String contentType, File file, Map<String, String> h) { throw new AssertionError(); }
        });
    }

    @Test public void theTextIsTheItemRouteWithItsEtag() throws Exception {
        body = "{\"rev\":\"r1\"}";
        replyHeaders = Collections.singletonMap("ETag", "\"e1\"");
        MediaApi.TextReply r = api.text("talk:ldsgc/ldsgc202510/12", null);
        assertEquals("https://kiosk.example/api/v1/text/item/talk/ldsgc/ldsgc202510/12", urls.get(0));
        assertTrue(headers.get(0).isEmpty());
        assertEquals("r1", r.text.getString("rev"));
        assertEquals("\"e1\"", r.etag);
        assertFalse(r.notModified);
    }

    @Test public void aHeldEtagIsRevalidatedAnd304IsNotModified() throws Exception {
        status = 304;
        body = "";
        MediaApi.TextReply r = api.text("readalong:scripture/bom/sebom/34541", "\"e1\"");
        assertEquals("\"e1\"", headers.get(0).get("If-None-Match"));
        assertTrue(r.notModified);
        assertNull(r.text);
    }

    @Test public void noTextIsNull() throws Exception {
        status = 204;
        body = "";
        assertNull(api.text("singalong:hymn/2", null));
    }

    @Test public void homesNotFoundIsAnUnknownItemAndAnyOther404IsAMissingRoute() throws Exception {
        status = 404;
        body = "{\"error\":\"not_found\"}";
        try { api.text("singalong:hymn/2", null); fail(); }
        catch (MediaApi.Refused r) { assertEquals(404, r.status); assertFalse(r.routeMissing); }
        body = "<html>Cannot GET</html>";
        try { api.text("singalong:hymn/2", null); fail(); }
        catch (MediaApi.Refused r) { assertTrue(r.routeMissing); }
        status = 502;
        body = "{\"error\":\"failed\"}";
        try { api.text("singalong:hymn/2", null); fail(); }
        catch (MediaApi.Refused r) { assertEquals(502, r.status); assertFalse(r.routeMissing); }
    }

    @Test public void anAnchorIsPostedAndARefusalSaysWhy() throws Exception {
        body = "{\"timing\":{\"source\":\"anchored\"}}";
        replyHeaders = Collections.singletonMap("ETag", "\"e2\"");
        JSONObject answer = api.textAnchor("talk:ldsgc/ldsgc202510/12", new JSONObject().put("block", 3).put("positionMs", 4000).put("rev", "r1"));
        assertEquals("https://kiosk.example/api/v1/text/anchors/talk/ldsgc/ldsgc202510/12", urls.get(0));
        assertEquals(3, new JSONObject(posted.get(0)).getInt("block"));
        assertEquals("anchored", answer.getJSONObject("timing").getString("source"));
        assertEquals("\"e2\"", answer.getString("etag"));
        status = 409;
        body = "{\"error\":\"refused\",\"why\":\"order\"}";
        try { api.textAnchor("talk:ldsgc/ldsgc202510/12", new JSONObject()); fail(); }
        catch (MediaApi.Refused r) { assertEquals(409, r.status); assertEquals("order", r.why); }
    }

    @Test public void browseAndTheCatalogAreTheirRoutes() throws Exception {
        api.textBrowse("talk/speaker/gary-e-stevenson");
        api.textCollections();
        assertEquals("https://kiosk.example/api/v1/text/browse/talk/speaker/gary-e-stevenson", urls.get(0));
        assertEquals("https://kiosk.example/api/v1/queue/catalog/text-collections?profile=audio-only", urls.get(1));
    }

    @Test public void aBrowsePathIsPlainSegments() {
        for (String bad : new String[] { "", "a//b", "a/../b", "./a", "a?b", "a/b%2F", "/a" }) {
            try { BackendMediaApi.browsePath(bad); fail(bad); } catch (IllegalArgumentException expected) { }
        }
        assertEquals("poem/remedy", BackendMediaApi.browsePath("poem/remedy"));
    }

    @Test public void aCanonLevelsEditionRidesOnItsLastSegment() {
        assertEquals("scripture/bom/alma@sebom", BackendMediaApi.browsePath("scripture/bom/alma@sebom"));
        for (String bad : new String[] { "scripture@esv/bom", "scripture/bom@", "scripture/bom@ESV", "scripture/bom@a/b", "scripture/bom@a?b" }) {
            try { BackendMediaApi.browsePath(bad); fail(bad); } catch (IllegalArgumentException expected) { }
        }
    }

    @Test public void aCanonLevelOffersItsEditionsAndKeepsAUnitTheEditionLacks() throws Exception {
        org.json.JSONObject answer = new org.json.JSONObject("{\"id\":\"text:scripture/bom/alma\",\"title\":\"Alma\",\"kind\":\"book\","
                + "\"edition\":\"sebom\",\"editionScope\":\"text:scripture/bom\","
                + "\"editions\":[{\"id\":\"sebom\",\"title\":\"Study Edition\"},{\"id\":\"plain\",\"title\":\"Plain\",\"textOnly\":true},{\"id\":\"Bad Id\"}],"
                + "\"items\":[{\"id\":\"readalong:scripture/bom/sebom/1\",\"title\":\"Alma 1\",\"kind\":\"scripture\",\"playable\":true,\"browsable\":false,\"chapter\":1},"
                + "{\"id\":\"readalong:scripture/bom/sebom/2\",\"title\":\"Alma 2\",\"kind\":\"scripture\",\"playable\":false,\"browsable\":false,\"unavailable\":true,\"chapter\":2}]}");
        org.json.JSONObject editions = BrowseTree.textEditions(answer);
        assertEquals("sebom", editions.getString("edition"));
        assertEquals("text:scripture/bom", editions.getString("scope"));
        assertEquals(2, editions.getJSONArray("editions").length());
        assertTrue(editions.getJSONArray("editions").getJSONObject(1).optBoolean("textOnly"));
        java.util.List<MediaNode> nodes = BrowseTree.fromTextBrowse(answer).nodes;
        assertEquals(2, nodes.size());
        org.json.JSONObject second = nodes.get(1).toJson();
        assertTrue(second.optBoolean("unavailable"));
        assertFalse(second.optBoolean("playable"));
        assertEquals(2, second.optInt("chapter"));
        // One edition is nothing to switch.
        answer.put("editions", new org.json.JSONArray().put(new org.json.JSONObject().put("id", "sebom")));
        assertNull(BrowseTree.textEditions(answer));
    }

    @Test public void theTextSearchAsksTheTextSourcesAndHymnsOnly() throws Exception {
        body = "{\"items\":[]}";
        api.searchText("faith & seed", 60);
        assertEquals("https://kiosk.example/api/v1/content/query/search?text=faith+%26+seed&take=60"
                + "&source=readalong%2Csingalong%2Clocal%2Ctext&singalong.collection=hymn", urls.get(0));
    }
}
