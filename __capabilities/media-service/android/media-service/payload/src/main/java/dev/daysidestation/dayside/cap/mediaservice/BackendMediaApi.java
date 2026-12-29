package dev.daysidestation.dayside.cap.mediaservice;

import dev.daysidestation.dayside.api.MediaPartition;
import dev.daysidestation.dayside.core.backend.Backend;
import dev.daysidestation.dayside.core.backend.Http;

import org.json.JSONObject;

import java.net.URLEncoder;

/**
 * The endpoints the Media web app uses. Every path is built here from a fixed route
 * and a checked content id; nothing a caller sends is used as a path or a URL.
 */
final class BackendMediaApi implements MediaApi {
    private final Backend backend;
    private final Http http;

    private final String phoneId;
    private final java.util.function.Supplier<String> credential;
    private final java.util.function.LongSupplier revision;
    private final String partition;
    private final long generation = MediaPartition.generation();

    BackendMediaApi(Backend backend, Http http) {
        this(backend, http, null, null, null, "");
    }

    BackendMediaApi(Backend backend, Http http, String phoneId, java.util.function.Supplier<String> credential,
                    java.util.function.LongSupplier revision, String partition) {
        this.phoneId = phoneId;
        this.credential = credential;
        this.revision = revision;
        this.partition = partition;
        this.backend = backend;
        this.http = http;
    }

    static java.util.Map<String,String> activityHeaders(String device, String token) {
        java.util.Map<String,String> headers = new java.util.HashMap<>();
        if (PlayInbox.validDevice(device) && token != null && !token.isEmpty()) {
            headers.put("X-Dayside-Device", "fleet:" + device);
            headers.put("Authorization", "Bearer " + token);
        }
        return headers;
    }

    @Override public JSONObject rootList() throws Exception { return get("audio browse", "/api/v1/queue/catalog/audio-browse?profile=audio-only"); }

    /**
     * Always with {@code /expand}: without it the list route answers a Plex season or a playlist as ONE "show"
     * item, itself (list.mjs's season-as-show and playlist-as-show wrapping, kept for the TV menus), and a level
     * that lists itself drills into itself forever (2026-12-15: Slow TV, show, Season 1, Season 1, ...).
     */
    @Override public JSONObject list(String contentId, int take, int skip) throws Exception {
        return get("list", ContentPath.of("list", contentId) + "/expand?take=" + take + "&skip=" + skip);
    }

    @Override public JSONObject recent(int limit) throws Exception {
        return get("recent", "/api/v1/media/household/recent?limit=" + limit);
    }

    @Override public JSONObject audioSources() throws Exception {
        return get("audio list sources", "/api/v1/queue/catalog/audio-sources?profile=audio-only");
    }

    @Override public JSONObject audioLists(String source, int cursor) throws Exception {
        return get("audio list catalog", "/api/v1/queue/catalog/audio-lists?profile=audio-only&source="
                + ContentPath.encode(source) + "&skip=" + cursor);
    }

    @Override public JSONObject audioLists(String source, int cursor, int take) throws Exception {
        if (take <= 0) return audioLists(source, cursor);
        return get("audio list catalog", "/api/v1/queue/catalog/audio-lists?profile=audio-only&source="
                + ContentPath.encode(source) + "&skip=" + cursor + "&take=" + take);
    }

    @Override public JSONObject queue(String contentId) throws Exception {
        return queue(contentId, false);
    }

    @Override public JSONObject queue(String contentId, boolean shuffle) throws Exception {
        return get("queue", ContentPath.of("queue", contentId) + "?profile=audio-only" + (shuffle ? "&shuffle=true" : ""));
    }

    @Override public JSONObject queueUnfiltered(String contentId, boolean shuffle) throws Exception {
        return get("queue", ContentPath.of("queue", contentId) + (shuffle ? "?shuffle=true" : ""));
    }

    @Override public JSONObject play(String contentId, boolean resume) throws Exception {
        return get("play", ContentPath.of("play", contentId) + (resume ? "" : "?resume=false"));
    }

    /**
     * The content query search route (content-catalog's router, mounted at
     * /api/v1/content). The text is one URL-encoded query parameter; it never becomes a
     * path. No mediaType or capability filter is sent: the route's capability filter
     * would drop playlists and albums, and mediaType is handed to the adapters, not
     * applied to the merged result. What comes back is filtered by BrowseTree.fromSearch.
     * Only Plex is asked (source=plex): unfiltered, the route waits for every source the
     * household has (photos, files, sing-along, Audiobookshelf), 8 s on the real phone
     * against 0.4 s for Plex alone, and none of the others is audio this player lists
     * (Audiobookshelf mirrors the Plex audiobook folders; the list source finds nothing
     * Plex does not).
     */
    @Override public JSONObject search(String text, int take) throws Exception {
        return get("search", "/api/v1/content/query/search?text=" + URLEncoder.encode(text, "UTF-8") + "&take=" + take + "&source=plex");
    }

    /**
     * The text sources' search (readalong plan P10): the same route, asking the scripture,
     * talk, poem and hymn sources and home's words-in-the-text index. Hymns only from the
     * sing-along source (home sends Primary songs otherwise); Lookup.listed drops any that
     * still arrive.
     */
    @Override public JSONObject searchText(String text, int take) throws Exception {
        return get("search", "/api/v1/content/query/search?text=" + URLEncoder.encode(text, "UTF-8") + "&take=" + take
                + "&source=" + URLEncoder.encode(String.join(",", StreamedSearch.TEXT_SOURCES), "UTF-8") + "&singalong.collection=hymn");
    }

    /**
     * One streamed search over Plex, the text sources (hymns only from the sing-along source) and
     * the household's own lists and saved queries. Home starts the lists first and they arrive
     * first ({@code tier: own}); Plex arrives when it answers. Not 2xx: Refused, nothing read.
     */
    @Override public Http.Lines searchStream(String text, int take) throws Exception {
        Http.Lines lines = http.openLines(backend.url("/api/v1/content/query/search/stream?text=" + URLEncoder.encode(text, "UTF-8")
                + "&take=" + take + "&source=" + URLEncoder.encode(String.join(",", StreamedSearch.SOURCES), "UTF-8")
                + "&singalong.collection=hymn"));
        int status = lines.status();
        if (status < 200 || status >= 300) {
            lines.close();
            throw new Refused("search stream", status);
        }
        return lines;
    }

    /**
     * GET the text route, with If-None-Match when a tag is held. 204 is none (null); 304 is
     * "what you hold is current"; a 404 that is not home's own {error:"not_found"} JSON is a
     * home without the route (routeMissing).
     */
    @Override public TextReply text(String contentId, String etag) throws Exception {
        String url = backend.url(ContentPath.of("text/item", ContentId.checked(contentId)));
        Http.Reply r = etag == null || etag.isEmpty() ? http.get(url)
                : http.get(url, java.util.Collections.singletonMap("If-None-Match", etag));
        if (r.status == 304) return new TextReply(null, etag, true);
        if (r.status == 204 || (r.ok() && r.body.trim().isEmpty())) return null;
        if (r.status == 404) throw new Refused("text", 404, !"not_found".equals(errorOf(r.body)), "");
        if (!r.ok()) throw new Refused("text", r.status);
        try {
            return new TextReply(new JSONObject(r.body), r.header("ETag"), false);
        } catch (org.json.JSONException notJson) {
            throw new Refused("text", 502);
        }
    }

    /** POST an anchor. 409 carries home's {why}; the answer is {timing} with home's new ETag as {@code etag}. */
    @Override public JSONObject textAnchor(String contentId, JSONObject body) throws Exception {
        Http.Reply r = http.postJson(backend.url(ContentPath.of("text/anchors", ContentId.checked(contentId))), body.toString());
        if (r.status == 409) {
            JSONObject refusal = parse(r.body);
            throw new Refused("text-anchor", 409, false, refusal == null ? "" : refusal.optString("why", ""));
        }
        if (r.status == 404) throw new Refused("text-anchor", 404, !"not_found".equals(errorOf(r.body)), "");
        if (!r.ok()) throw new Refused("text-anchor", r.status);
        JSONObject answer = parse(r.body);
        if (answer == null) throw new Refused("text-anchor", 502);
        String tag = r.header("ETag");
        if (tag != null && !tag.isEmpty()) answer.put("etag", tag);
        return answer;
    }

    @Override public JSONObject textBrowse(String path) throws Exception {
        return get("text-browse", "/api/v1/text/browse/" + browsePath(path));
    }

    @Override public JSONObject textCollections() throws Exception {
        return get("text-collections", "/api/v1/queue/catalog/text-collections?profile=audio-only");
    }

    /**
     * A text library path ("scripture/bom", "talk/speaker/gary-e-stevenson") as encoded
     * segments. Only plain segments: no empty one, no dot segment, at most eight.
     */
    static String browsePath(String path) {
        if (path == null || path.isEmpty() || path.length() > 200) throw new IllegalArgumentException("text path");
        String[] parts = path.split("/", -1);
        if (parts.length > 8) throw new IllegalArgumentException("text path");
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < parts.length; i++) {
            String p = parts[i];
            // A canon level's edition rides on its last segment ("alma@esv", spec 2026-12-15).
            String edition = null;
            int at = i == parts.length - 1 ? p.indexOf('@') : -1;
            if (at > 0) { edition = p.substring(at + 1); p = p.substring(0, at); }
            if (!p.matches("[A-Za-z0-9][A-Za-z0-9._-]*")) throw new IllegalArgumentException("text path");
            if (edition != null && !edition.matches("[a-z0-9][a-z0-9_-]*")) throw new IllegalArgumentException("text path");
            if (out.length() > 0) out.append('/');
            out.append(ContentPath.encode(p));
            if (edition != null) out.append('@').append(edition);
        }
        return out.toString();
    }

    private static JSONObject parse(String body) {
        try { return body == null || body.trim().isEmpty() ? null : new JSONObject(body); }
        catch (org.json.JSONException notJson) { return null; }
    }

    private static String errorOf(String body) {
        JSONObject o = parse(body);
        return o == null ? "" : o.optString("error", "");
    }

    @Override public JSONObject log(JSONObject body) throws Exception {
        Http.Reply r;
        if (phoneId == null) {
            r = http.postJson(backend.url("/api/v1/play/log"), body.toString());
        } else {
            String token = credential.get();
            long bindingRevision = revision.getAsLong();
            if (generation != MediaPartition.generation() || !MediaPartition.active() || token.isEmpty()
                    || bindingRevision < 1 || !partition.matches("[a-f0-9]{64}")) throw new Refused("offline-progress", 403);
            java.util.Map<String, String> headers = new java.util.HashMap<>();
            headers.put("Authorization", "Bearer " + token);
            headers.put("X-Dayside-Binding-Revision", Long.toString(bindingRevision));
            headers.put("X-Dayside-Partition", partition);
            r = http.postJson(backend.url("/api/v1/device/" + ContentPath.encode(phoneId) + "/offline-progress"),
                    body.toString(), headers);
        }
        if (!r.ok()) throw new Refused("play/log", r.status);
        try { return r.body.isEmpty() ? new JSONObject() : new JSONObject(r.body); }
        catch (org.json.JSONException notJson) { return new JSONObject(); }
    }

    @Override public JSONObject levels(String contentId, int samples) throws Exception {
        return getOrNone("levels", ContentPath.of("track/levels", contentId) + "?samples=" + samples);
    }

    @Override public JSONObject info(String contentId) throws Exception {
        return get("info", ContentPath.of("info", contentId));
    }

    @Override public JSONObject chapters(String contentId) throws Exception {
        return getOrNone("chapters", ContentPath.of("track/chapters", contentId));
    }

    @Override public JSONObject lyrics(String contentId) throws Exception {
        return getOrNone("lyrics", ContentPath.of("track/lyrics", contentId));
    }

    /** get(), with "nothing to give" (204, or an empty 200) as null instead of a failure. */
    private JSONObject getOrNone(String route, String path) throws Exception {
        Http.Reply r = http.get(backend.url(path));
        if (r.status == 204 || (r.ok() && (r.body == null || r.body.trim().isEmpty()))) return null;
        if (!r.ok()) throw new Refused(route, r.status);
        try {
            return new JSONObject(r.body);
        } catch (Exception notJson) {
            throw new Refused(route, 502);
        }
    }

    @Override public void markWatched(String contentId, boolean watched) throws Exception {
        Http.Reply r = http.postJson(backend.url("/api/v1/media/household/watched"),
                new JSONObject().put("contentId", contentId).put("watched", watched).toString());
        if (!r.ok()) throw new Refused("watched", r.status);
    }

    @Override public JSONObject savePlaylist(String title, org.json.JSONArray items) throws Exception {
        Http.Reply r = http.postJson(backend.url("/api/v1/media/household/playlists"),
                new JSONObject().put("title", title).put("items", items).toString());
        if (!r.ok()) throw new Refused("playlists", r.status);
        try { return new JSONObject(r.body); } catch (Exception notJson) { throw new Refused("playlists", 502); }
    }

    @Override public JSONObject libraries() throws Exception { return get("libraries", "/api/v1/list/plex?take=60"); }

    @Override public JSONObject audioLibraries() throws Exception {
        return get("audio libraries", "/api/v1/queue/catalog/audio-libraries?profile=audio-only");
    }

    @Override public void hideContinue(String contentId, boolean hidden) throws Exception {
        ContentId.checked(contentId);
        Http.Reply r = hidden
                ? http.postJson(backend.url("/api/v1/media/household/continue/hide"), new JSONObject().put("contentId", contentId).toString())
                : http.delete(backend.url("/api/v1/media/household/continue/hide/" + ContentPath.encode(contentId)));
        if (!r.ok()) throw new Refused("continue hide", r.status);
    }

    @Override public JSONObject continueListening(int limit) throws Exception {
        return get("continue", "/api/v1/media/household/continue?limit=" + Math.max(1, Math.min(50, limit)));
    }

    @Override public JSONObject librarySurface(String surface) throws Exception {
        return get("library", "/api/v1/library?surface=" + ContentPath.encode(surface == null || surface.isEmpty() ? "phone" : surface));
    }

    @Override public JSONObject libraryShelf(String key, String panel, int take, int skip) throws Exception {
        return get("shelf", "/api/v1/library/shelf/" + ContentPath.encode(key) + "?" + LibraryShelves.pageQuery(take, skip)
                + (panel == null || panel.isEmpty() ? "" : "&panel=" + ContentPath.encode(panel)));
    }

    @Override public JSONObject carryOn(int limit) throws Exception {
        return get("carry-on", "/api/v1/media/household/carry-on?limit=" + Math.max(1, Math.min(100, limit)));
    }

    @Override public JSONObject mediaSourceCheck(String contentId) throws Exception {
        Http.Reply r = http.postJson(backend.url("/api/v1/media-source/check"), new JSONObject().put("contentId", ContentId.checked(contentId)).toString());
        if (!r.ok()) throw new Refused("media-source check", r.status);
        try { return new JSONObject(r.body); } catch (Exception notJson) { throw new Refused("media-source check", 502); }
    }

    @Override public void releaseStream(String streamSessionId, String contentId) throws Exception {
        if (!MediaServiceCapability.isStreamSessionId(streamSessionId)) throw new IllegalArgumentException("streamSession");
        JSONObject body = new JSONObject().put("streamSessionId", streamSessionId);
        if (contentId != null && !contentId.isEmpty()) body.put("contentId", ContentId.checked(contentId));
        Http.Reply r = http.postJson(backend.url("/api/v1/stream/release"), body.toString());
        if (!r.ok()) throw new Refused("stream release", r.status);
    }

    @Override public JSONObject playbackSettings(String path) throws Exception {
        if (path == null || !path.startsWith(PlaybackSettingsApi.ROUTE + "?")) throw new IllegalArgumentException("playback settings path");
        return get("playback settings", path);
    }

    @Override public JSONObject qualityStep(JSONObject body) throws Exception {
        Http.Reply r = http.postJson(backend.url(PlaybackSettingsApi.STEP_ROUTE), body.toString());
        if (!r.ok()) throw new Refused("quality step", r.status);
        JSONObject answer = parse(r.body);
        if (answer == null) throw new Refused("quality step", 502);
        return answer;
    }

    @Override public JSONObject playbackChoice(JSONObject body) throws Exception {
        Http.Reply r = http.postJson(backend.url(PlaybackSettingsApi.CHOICE_ROUTE), body.toString());
        if (!r.ok()) throw new Refused("playback choice", r.status);
        JSONObject answer = parse(r.body);
        if (answer == null) throw new Refused("playback choice", 502);
        return answer;
    }

    @Override public JSONObject continueReview() throws Exception {
        return get("continue review", "/api/v1/media/household/continue/review");
    }

    @Override public JSONObject decideContinueReview(String contentId, boolean all, String decision) throws Exception {
        if (!"keep".equals(decision) && !"clear".equals(decision)) throw new IllegalArgumentException("decision");
        JSONObject body = new JSONObject().put("decision", decision);
        if (all) body.put("all", true); else body.put("contentId", ContentId.checked(contentId));
        Http.Reply r = http.postJson(backend.url("/api/v1/media/household/continue/review"), body.toString());
        if (!r.ok()) throw new Refused("continue review", r.status);
        try { return new JSONObject(r.body); } catch (Exception notJson) { return new JSONObject(); }
    }

    @Override public ShareReply shareStatus(String jobId) throws Exception {
        Http.Reply r = http.get(backend.url("/api/v1/share/jobs/" + ContentPath.encode(jobId)));
        return new ShareReply(r.status, r.body, ShareReply.retryAfterMs(r.header("Retry-After")));
    }

    @Override public ShareReply sharePlaylist(String playlistId) throws Exception {
        Http.Reply r = http.get(backend.url("/api/v1/share/playlists/" + ContentPath.encode(playlistId)));
        return new ShareReply(r.status, r.body, ShareReply.retryAfterMs(r.header("Retry-After")));
    }

    @Override public ShareReply shareRetry(String jobId, String target) throws Exception {
        JSONObject body = new JSONObject();
        if (target != null && !target.isEmpty()) body.put("target", target);
        Http.Reply r = http.postJson(backend.url("/api/v1/share/jobs/" + ContentPath.encode(jobId) + "/retry"), body.toString());
        return new ShareReply(r.status, r.body);
    }

    // An intermediary can return its own 403 page. Only recognise an API-shaped
    // error, never keep its content or claim which machine sent the response.
    private static String answerKind(String body) {
        if (body.length() <= 16384) try {
            JSONObject error = new JSONObject(body);
            if (error.opt("error") instanceof String || error.opt("code") instanceof String) return "api";
        } catch (org.json.JSONException notJson) { /* A challenge page, for example. */ }
        return "other";
    }

    private JSONObject get(String route, String path) throws Exception {
        String url = backend.url(path);
        Http.Reply r = http.get(url);
        if (!r.ok()) throw new Refused(route, r.status, answerKind(r.body), java.net.URI.create(url).getHost());
        try {
            return new JSONObject(r.body);
        } catch (Exception notJson) {
            // A proxy's error page, say. The same as an answer that was refused.
            throw new Refused(route, 502);
        }
    }
}
