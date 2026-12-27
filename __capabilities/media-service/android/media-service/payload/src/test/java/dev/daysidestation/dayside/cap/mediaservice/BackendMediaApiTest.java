package dev.daysidestation.dayside.cap.mediaservice;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.CoreRuntime;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.backend.Http;
import dev.daysidestation.dayside.core.testing.TestCore;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public class BackendMediaApiTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();
    private final List<String> gets = new ArrayList<>();
    private int status = 200;
    private String body = "{\"items\":[]}";
    private BackendMediaApi api;

    @Test public void phoneProgressDispatchCarriesBindingAndCurrentCredential() throws Exception {
        CoreRuntime core = TestCore.create(tmp.newFolder());
        Backend backend = Backend.from(core);
        core.settings().set(Backend.BASE_URL, "https://phone.example");
        java.util.List<Map<String, String>> writes = new ArrayList<>();
        Http http = new Http() {
            @Override public Reply get(String url) { throw new AssertionError(); }
            @Override public Reply postJson(String url, String json) { throw new AssertionError("unbound write"); }
            @Override public Reply postJson(String url, String json, Map<String, String> headers) {
                assertEquals("https://phone.example/api/v1/device/phone/offline-progress", url);
                writes.add(headers);
                return new Reply(200, "{}");
            }
            @Override public Reply postFile(String url, String type, File file, Map<String, String> headers) {
                throw new AssertionError();
            }
        };
        String owner = "a".repeat(64);
        java.util.concurrent.atomic.AtomicReference<String> token = new java.util.concurrent.atomic.AtomicReference<>("fixture");
        BackendMediaApi phone = new BackendMediaApi(backend, http, "phone", token::get, () -> 4L, owner);
        phone.log(new org.json.JSONObject());
        assertEquals("Bearer fixture", writes.get(0).get("Authorization"));
        assertEquals(owner, writes.get(0).get("X-Dayside-Partition"));
        assertEquals("4", writes.get(0).get("X-Dayside-Binding-Revision"));
        token.set("");
        try { phone.log(new org.json.JSONObject()); fail("missing credential"); }
        catch (MediaApi.Refused expected) { assertEquals(403, expected.status); }
        assertEquals(1, writes.size());
    }

    @Before public void setUp() throws Exception {
        CoreRuntime core = TestCore.create(tmp.newFolder());
        Backend backend = Backend.from(core);
        core.settings().set(Backend.BASE_URL, "https://kiosk.example");
        api = new BackendMediaApi(backend, new Http() {
            @Override public Reply get(String url) { gets.add(url); return new Reply(status, body); }
            @Override public Reply postJson(String url, String json) { throw new AssertionError("search is a GET"); }
            @Override public Reply postFile(String url, String contentType, File file, Map<String, String> headers) {
                throw new AssertionError("search is a GET");
            }
        });
    }

    /** The route read from the backend: GET /api/v1/content/query/search with text and take. */
    @Test public void aSearchIsOneEncodedQueryParameterOnTheContentQueryRoute() throws Exception {
        api.search("miles & davis/../x?y=1#z", 50);
        assertEquals("https://kiosk.example/api/v1/content/query/search?text=miles+%26+davis%2F..%2Fx%3Fy%3D1%23z&take=50&source=plex", gets.get(0));
    }

    /** Every list is asked with /expand: without it a season or a playlist answers as one item, itself. */
    @Test public void aListIsAlwaysAskedExpanded() throws Exception {
        api.list("plex:696308", 50, 100);
        assertEquals("https://kiosk.example/api/v1/list/plex/696308/expand?take=50&skip=100", gets.get(0));
    }

    /** A genre's level is a Plex path with a query in its last segment: it reaches the list route percent-encoded, not as the route's own query. */
    @Test public void aGenresIdIsEncodedIntoThePath() throws Exception {
        api.list("plex:library/sections/6/all?genre=4493", 50, 0);
        assertEquals("https://kiosk.example/api/v1/list/plex/library/sections/6/all%3Fgenre%3D4493/expand?take=50&skip=0", gets.get(0));
    }

    /** One panel of a shelf is asked by the shelf route's panel; the shelf itself is home's first panel. */
    @Test public void aShelfPanelIsAskedByName() throws Exception {
        api.libraryShelf("movies", "genres", 50, 0);
        api.libraryShelf("movies", null, 50, 50);
        assertEquals("https://kiosk.example/api/v1/library/shelf/movies?page=1&take=50&panel=genres", gets.get(0));
        assertEquals("https://kiosk.example/api/v1/library/shelf/movies?page=2&take=50", gets.get(1));
    }

    @Test public void thePlayRequestDisablesResumeOnlyWhenAsked() throws Exception {
        api.play("plex:99", true);
        api.play("plex:99", false);
        assertEquals("https://kiosk.example/api/v1/play/plex/99", gets.get(0));
        assertEquals("https://kiosk.example/api/v1/play/plex/99?resume=false", gets.get(1));
    }

    @Test public void levelsAndLyricsAreTrackRoutesAndNoneIsNull() throws Exception {
        assertNotNull(api.levels("plex:12", 120));
        assertEquals("https://kiosk.example/api/v1/track/levels/plex/12?samples=120", gets.get(0));
        status = 204;
        body = "";
        assertNull(api.lyrics("plex:12"));
        assertEquals("https://kiosk.example/api/v1/track/lyrics/plex/12", gets.get(1));
        status = 500;
        try { api.lyrics("plex:12"); fail(); } catch (MediaApi.Refused expected) { assertEquals(500, expected.status); }
    }

    @Test public void theSettingsRouteIsAGetOfTheBuiltQueryOnly() throws Exception {
        body = PlaybackSettingsApiTest.ANSWER;
        api.playbackSettings(PlaybackSettingsApi.query("plex:501", null, "unmetered", null));
        assertEquals("https://kiosk.example/api/v1/playback-settings?contentId=plex%3A501&network=unmetered", gets.get(0));
        try { api.playbackSettings("/api/v1/other"); fail(); } catch (IllegalArgumentException expected) { }
        status = 404;
        try { api.playbackSettings(PlaybackSettingsApi.query("plex:501", null, null, null)); fail(); }
        catch (MediaApi.Refused expected) { assertEquals(404, expected.status); }
    }

    @Test public void aPlayFailureCarriesOnlyTheStatusAndAnswerKindAndHost() throws Exception {
        for (int code : new int[]{401, 403, 429, 500, 502}) {
            status = code;
            body = "{\"error\":\"Insufficient permissions\",\"detail\":\"private response\"}";
            try { api.play("plex:908", false); fail(); }
            catch (MediaApi.Refused e) {
                assertEquals(code, e.status);
                assertEquals("api", e.answer);
                assertEquals("kiosk.example", e.host);
                assertFalse(e.toString(), e.toString().contains("private"));
                assertFalse(e.toString(), e.toString().contains("908"));
            }
        }
    }

    @Test public void aForbiddenPageAndAnUnrecognizedObjectDoNotEstablishAStationRefusal() throws Exception {
        status = 403;
        for (String page : new String[]{"<html>Cloudflare</html>", "", "{\"message\":\"unknown\"}"}) {
            body = page;
            try { api.queue("plex:908"); fail(); }
            catch (MediaApi.Refused e) {
                assertEquals(403, e.status);
                assertEquals("other", e.answer);
                assertEquals("kiosk.example", e.host);
            }
        }
    }

    @Test public void aRefusedSearchIsRefused() {
        status = 501;
        try {
            api.search("x", 10);
            fail();
        } catch (Exception e) {
            assertTrue(e instanceof MediaApi.Refused);
            assertFalse("the message names the route, never the query", e.getMessage().contains("x "));
        }
    }

    @Test public void aQueueIsAudioOnlyAndTheVideoQueueSendsNoProfile() throws Exception {
        api.queue("plex:7", false);
        api.queueUnfiltered("plex:7", false);
        api.queueUnfiltered("plex:7", true);
        assertEquals("https://kiosk.example/api/v1/queue/plex/7?profile=audio-only", gets.get(0));
        assertEquals("https://kiosk.example/api/v1/queue/plex/7", gets.get(1));
        assertEquals("https://kiosk.example/api/v1/queue/plex/7?shuffle=true", gets.get(2));
        api.audioSources(); api.rootList(); api.audioLibraries();
        for (int i = 3; i < gets.size(); i++) assertTrue(gets.get(i), gets.get(i).contains("profile=audio-only"));
    }
}
