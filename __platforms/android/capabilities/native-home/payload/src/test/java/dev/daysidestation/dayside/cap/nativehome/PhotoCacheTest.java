package dev.daysidestation.dayside.cap.nativehome;

import static org.junit.Assert.*;

import dev.daysidestation.dayside.core.CoreRuntime;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.backend.Http;
import dev.daysidestation.dayside.core.testing.TestCore;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public class PhotoCacheTest {
    @Rule public TemporaryFolder tmp = new TemporaryFolder();

    static final class FakeHttp implements Http {
        final Map<String, Reply> answers = new java.util.HashMap<>();
        final List<String> asked = new ArrayList<>();
        boolean down;
        @Override public Reply get(String url) throws IOException {
            asked.add(url);
            if (down) throw new IOException("no route");
            Reply r = answers.get(url);
            return r == null ? new Reply(404, "{}") : r;
        }
        @Override public Reply postJson(String url, String json) { throw new UnsupportedOperationException(); }
        @Override public Reply postFile(String url, String type, File f, Map<String, String> h) { throw new UnsupportedOperationException(); }
    }

    static final class FakeFetch implements PhotoCache.Fetch {
        final List<String> fetched = new ArrayList<>();
        @Override public int to(String url, File dest, long limit) throws IOException {
            fetched.add(url);
            if (url.contains("missing")) return 404;
            Files.write(dest.toPath(), ("image of " + url).getBytes());
            return 200;
        }
    }

    static String answer(String... thumbnails) throws Exception {
        JSONArray items = new JSONArray();
        for (String t : thumbnails) items.put(new JSONObject().put("thumbnail", t));
        return new JSONObject().put("items", items).toString();
    }

    private Backend backend;
    private FakeHttp http;
    private FakeFetch fetch;
    private PhotoCache cache;
    private int px = 400;
    private static final String Q = "https://home.example/api/v1/queue/query:a-photos?limit=40";

    @Before public void setUp() throws Exception {
        CoreRuntime core = TestCore.create(tmp.newFolder());
        backend = Backend.from(core.settings(), "tablet", false);
        core.settings().set(Backend.BASE_URL, "https://home.example");
        http = new FakeHttp();
        fetch = new FakeFetch();
        cache = new PhotoCache(tmp.newFolder("panels"), http, fetch, PhotoCache.COPY, () -> px);
    }

    @Test public void aBatchIsTheQuerysThumbnailsMadeAbsoluteAgainstTheBackend() throws Exception {
        http.answers.put(Q, new Http.Reply(200, answer("/api/v1/proxy/immich/assets/1/thumbnail",
                "https://elsewhere.example/x.jpg", "/api/v1/proxy/immich/assets/missing/thumbnail",
                "/api/v1/proxy/immich/assets/2/thumbnail")));
        assertTrue(cache.due("a-photos", 1000));
        assertEquals(2, cache.refresh(backend, "a-photos", 1000));
        assertEquals("the preview first; the missing one falls back to its thumbnail; another origin never",
                java.util.Arrays.asList(
                        "https://home.example/api/v1/proxy/immich/assets/1/thumbnail?size=preview",
                        "https://home.example/api/v1/proxy/immich/assets/missing/thumbnail?size=preview",
                        "https://home.example/api/v1/proxy/immich/assets/missing/thumbnail",
                        "https://home.example/api/v1/proxy/immich/assets/2/thumbnail?size=preview"), fetch.fetched);
        assertEquals(2, cache.photos("a-photos").size());
        assertEquals(1000, cache.fetchedAt("a-photos"));
        assertFalse(cache.due("a-photos", 1000 + PhotoCache.REFRESH_MS - 1));
        assertTrue(cache.due("a-photos", 1000 + PhotoCache.REFRESH_MS));
    }

    @Test public void aFailedRefreshKeepsTheLastBatchForOfflineUse() throws Exception {
        http.answers.put(Q, new Http.Reply(200, answer("/api/v1/proxy/immich/assets/1/thumbnail")));
        cache.refresh(backend, "a-photos", 1000);
        http.down = true;
        try { cache.refresh(backend, "a-photos", 2000); fail(); } catch (IOException expected) { }
        http.down = false;
        http.answers.put(Q, new Http.Reply(200, answer()));
        try { cache.refresh(backend, "a-photos", 3000); fail(); } catch (IOException expected) { assertEquals("the query has no photos", expected.getMessage()); }
        assertEquals(1, cache.photos("a-photos").size());
        assertEquals(1000, cache.fetchedAt("a-photos"));
    }

    @Test public void aBatchIsCappedAndQueriesNoLongerListedAreDropped() throws Exception {
        String[] many = new String[60];
        for (int i = 0; i < many.length; i++) many[i] = "/api/v1/proxy/immich/assets/" + i + "/thumbnail";
        http.answers.put(Q, new Http.Reply(200, answer(many)));
        assertEquals(PhotoCache.MAX_PHOTOS, cache.refresh(backend, "a-photos", 1000));
        cache.keepOnly(java.util.Collections.singletonList("b-photos"));
        assertTrue(cache.photos("a-photos").isEmpty());
    }

    @Test public void aFailedRefreshIsTriedAgainSoonThenLessOften() {
        assertEquals(60_000, PhotoCache.retryAfterMs(1));
        assertEquals(120_000, PhotoCache.retryAfterMs(2));
        assertEquals(480_000, PhotoCache.retryAfterMs(4));
        assertEquals(600_000, PhotoCache.retryAfterMs(5));
        assertEquals(600_000, PhotoCache.retryAfterMs(50));
    }

    @Test public void aBatchIsMadeAgainWhenThePanelSizeChangesAndKeepsNoDownload() throws Exception {
        http.answers.put(Q, new Http.Reply(200, answer("/api/v1/proxy/immich/assets/1/thumbnail")));
        cache.refresh(backend, "a-photos", 1000);
        assertEquals(400, cache.madeForPx("a-photos"));
        assertFalse(cache.due("a-photos", 2000));
        px = 360;
        assertTrue(cache.due("a-photos", 2000));
        java.io.File[] left = new java.io.File(cache.photos("a-photos").get(0)).getParentFile().listFiles((d, n) -> n.endsWith(".tmp"));
        assertEquals(0, left.length);
    }

    @Test public void aPreviewThatDoesNotDecodeFallsBackToTheThumbnail() throws Exception {
        http.answers.put(Q, new Http.Reply(200, answer("/api/v1/proxy/immich/assets/1/thumbnail")));
        PhotoCache picky = new PhotoCache(tmp.newFolder("picky"), http, fetch,
                (in, out, size) -> !read(in).contains("preview") && PhotoCache.COPY.to(in, out, size),
                () -> px);
        assertEquals(1, picky.refresh(backend, "a-photos", 1000));
        assertEquals(2, fetch.fetched.size());
    }

    @Test public void theDecodeSampleKeepsTheShortSideAtLeastThePanel() {
        assertEquals(2, SquareJpeg.sampleSize(2160, 1440, 400));
        assertEquals(1, SquareJpeg.sampleSize(375, 250, 400));
        assertEquals(1, SquareJpeg.sampleSize(1440, 799, 400));
        assertEquals(4, SquareJpeg.sampleSize(1920, 1600, 400));
    }

    private static String read(java.io.File f) {
        try { return new String(java.nio.file.Files.readAllBytes(f.toPath())); } catch (IOException e) { return ""; }
    }
}
