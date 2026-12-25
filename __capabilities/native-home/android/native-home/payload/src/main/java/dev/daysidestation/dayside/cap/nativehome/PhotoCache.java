package dev.daysidestation.dayside.cap.nativehome;

import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.backend.Http;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * The photo panels' light cache: for each saved query, up to MAX_PHOTOS photos on disk
 * (files/.../home-panels/<query>/), taken from GET /api/v1/queue/query:<query>?limit=40.
 * Each is Immich's preview ({@code <thumbnail>?size=preview}, about 1440 px on the short
 * side), downloaded one at a time, centre-cropped and scaled to exactly the panel's square
 * and kept as a JPEG of that size (about 30 KB); the download is deleted at once. When the
 * preview cannot be had, the plain thumbnail (250 px high) is used the same way. A batch
 * records the panel size it was made for and is made again when that changes.
 * The slideshow runs from here, so it goes on with the backend out of reach. A refresh
 * fills a new folder and swaps it in only when at least one photo came, so a failed
 * refresh leaves the last batch. A thumbnail is a backend path (the Immich proxy) made
 * absolute against the backend's origin; one that points anywhere else is skipped.
 */
final class PhotoCache {
    static final int MAX_PHOTOS = 40;
    /** A preview is about 740 KB; a thumbnail about 30 KB. */
    static final long MAX_BYTES = 4_000_000L;
    /** A refresh downloads about 30 MB for 4 x 40 previews: once a day. */
    static final long REFRESH_MS = 24L * 60 * 60 * 1000;
    /** After a failed refresh: 1 minute, doubling to at most 10. */
    static final long RETRY_MIN_MS = 60_000L;
    static final long RETRY_MAX_MS = 10L * 60 * 1000;

    /** How long to wait after this many failures in a row (1 or more). */
    static long retryAfterMs(int failures) {
        long ms = RETRY_MIN_MS;
        for (int i = 1; i < failures && ms < RETRY_MAX_MS; i++) ms *= 2;
        return Math.min(ms, RETRY_MAX_MS);
    }

    /** Downloads one file. Returns the HTTP status; the file is written only on 200. */
    interface Fetch { int to(String url, File dest, long limit) throws IOException; }

    /**
     * Makes {@code out}: the downloaded image centre-cropped and scaled to a {@code px} square,
     * a JPEG. False when the download is not an image that decodes.
     */
    interface Shrink { boolean to(File downloaded, File out, int px); }

    /** For the JVM tests: the download as it is, when it is not empty. */
    static final Shrink COPY = (in, out, px) -> {
        try {
            if (in.length() == 0) return false;
            Files.copy(in.toPath(), out.toPath(), java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            return true;
        } catch (IOException e) {
            return false;
        }
    };

    static final java.util.Map<String, String> NO_CACHE = java.util.Collections.unmodifiableMap(new java.util.HashMap<String, String>() {{
        put("Cache-Control", "no-cache");
        put("Pragma", "no-cache");
    }});

    private final File root;
    private final Http http;
    private final Fetch fetch;
    private final Shrink shrink;
    private final java.util.function.IntSupplier panelPx;

    PhotoCache(File root, Http http, Fetch fetch, Shrink shrink, java.util.function.IntSupplier panelPx) {
        this.root = root;
        this.http = http;
        this.fetch = fetch;
        this.shrink = shrink;
        this.panelPx = panelPx;
    }

    /** The thumbnail URL asking for Immich's preview size. */
    static String preview(String thumbnail) {
        return thumbnail + (thumbnail.contains("?") ? "&" : "?") + "size=preview";
    }

    private File dir(String query) { return new File(root, query); }

    /** The cached photos of a query, as paths; empty when there are none. */
    List<String> photos(String query) {
        File[] files = dir(query).listFiles((d, name) -> name.endsWith(".img"));
        if (files == null) return Collections.emptyList();
        List<String> out = new ArrayList<>();
        for (File f : files) out.add(f.getPath());
        Collections.sort(out);
        return out;
    }

    private JSONObject fetched(String query) {
        try {
            File f = new File(dir(query), "fetched.json");
            if (!f.isFile()) return new JSONObject();
            return new JSONObject(new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    /** When the query's batch was last fetched (ms), or 0. */
    long fetchedAt(String query) { return fetched(query).optLong("atMs", 0); }

    /** The panel size (px) the batch was made for, or 0. */
    int madeForPx(String query) { return fetched(query).optInt("px", 0); }

    /** Whether a refresh is due: no batch, a batch older than REFRESH_MS, or one made for another panel size. */
    boolean due(String query, long nowMs) {
        return photos(query).isEmpty() || nowMs - fetchedAt(query) >= REFRESH_MS || madeForPx(query) != panelPx.getAsInt();
    }

    /**
     * Fetch a new batch. Returns how many photos it holds; throws (and keeps the last
     * batch) when none came.
     */
    int refresh(Backend backend, String query, long nowMs) throws IOException { return refresh(backend, query, nowMs, 0); }

    /**
     * As above. Every request asks proxies for a fresh answer (Cache-Control: no-cache), and
     * a retry ({@code attempt} > 0) also carries its own query parameter, so a proxy that
     * keeps an error answer (a 502 from a restart) cannot hand the same answer back.
     */
    int refresh(Backend backend, String query, long nowMs, int attempt) throws IOException {
        String path = "/api/v1/queue/query:" + query + "?limit=" + MAX_PHOTOS + (attempt > 0 ? "&retry=" + attempt : "");
        Http.Reply r = http.get(backend.url(path), NO_CACHE);
        if (!r.ok()) throw new IOException("the query answered HTTP " + r.status);
        JSONArray items;
        try { items = new JSONObject(r.body).optJSONArray("items"); }
        catch (Exception e) { throw new IOException("the query's answer is not JSON"); }
        if (items == null) items = new JSONArray();
        File fresh = new File(root, query + ".new");
        deleteTree(fresh);
        if (!fresh.mkdirs()) throw new IOException("no folder for the batch");
        int px = panelPx.getAsInt();
        int kept = 0;
        IOException lastFailure = null;
        File download = new File(fresh, "download.tmp");
        for (int i = 0; i < items.length() && kept < MAX_PHOTOS; i++) {
            JSONObject item = items.optJSONObject(i);
            String url = item == null ? null : backend.absolute(item.optString("thumbnail", ""));
            if (url == null) continue;
            File dest = new File(fresh, String.format(java.util.Locale.ROOT, "%02d.img", kept));
            for (String u : new String[] { preview(url), url }) {
                try {
                    int status = fetch.to(u, download, MAX_BYTES);
                    if (status == 200 && shrink.to(download, dest, px)) { kept++; break; }
                    Files.deleteIfExists(dest.toPath());
                } catch (IOException e) {
                    lastFailure = e;
                    Files.deleteIfExists(dest.toPath());
                } finally {
                    Files.deleteIfExists(download.toPath());
                }
            }
        }
        if (kept == 0) {
            deleteTree(fresh);
            if (lastFailure != null) throw lastFailure;
            throw new IOException(items.length() == 0 ? "the query has no photos" : "no photo could be fetched");
        }
        Files.write(new File(fresh, "fetched.json").toPath(),
                atJson(nowMs, px).toString().getBytes(StandardCharsets.UTF_8));
        File old = new File(root, query + ".old");
        deleteTree(old);
        File current = dir(query);
        if (current.exists() && !current.renameTo(old)) deleteTree(current);
        if (!fresh.renameTo(current)) throw new IOException("the batch could not be put in place");
        deleteTree(old);
        return kept;
    }

    /** Remove the batches of queries no longer listed. */
    void keepOnly(List<String> queries) {
        File[] dirs = root.listFiles(File::isDirectory);
        if (dirs == null) return;
        for (File d : dirs) {
            String name = d.getName().replaceAll("\\.(new|old)$", "");
            if (!queries.contains(name)) deleteTree(d);
        }
    }

    static void deleteTree(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    /** Over HttpURLConnection with the device header, as the backend client sends it. No redirects. */
    static final class Over implements Fetch {
        private final dev.daysidestation.dayside.core.backend.BackendHttp.DeviceHeader device;

        Over(dev.daysidestation.dayside.core.backend.BackendHttp.DeviceHeader device) { this.device = device; }

        @Override public int to(String url, File dest, long limit) throws IOException {
            dev.daysidestation.dayside.core.backend.DeviceLost.check();
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(10_000);
            c.setReadTimeout(20_000);
            c.setRequestProperty("X-Dayside-Device", device.value());
            dev.daysidestation.dayside.core.backend.OwnerCookie.on(c);
            for (java.util.Map.Entry<String, String> h : NO_CACHE.entrySet()) c.setRequestProperty(h.getKey(), h.getValue());
            try {
                int status = c.getResponseCode();
                if (status != 200) return status;
                long written = 0;
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(dest)) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        written += n;
                        if (written > limit) throw new IOException("a thumbnail larger than " + limit + " bytes");
                        out.write(buf, 0, n);
                    }
                }
                return 200;
            } finally {
                c.disconnect();
            }
        }
    }

    private static JSONObject atJson(long ms, int px) {
        try { return new JSONObject().put("atMs", ms).put("px", px); }
        catch (org.json.JSONException e) { throw new IllegalStateException(e); }
    }

}
