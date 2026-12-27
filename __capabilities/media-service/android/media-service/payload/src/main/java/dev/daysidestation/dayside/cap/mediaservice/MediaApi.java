package dev.daysidestation.dayside.cap.mediaservice;

import org.json.JSONObject;

/** The backend calls the media service makes. An interface so tests can fake it. */
interface MediaApi {
    /** A request the backend answered with a status that is not 2xx. The message is the route and the status, never an id. */
    final class Refused extends java.io.IOException {
        final int status;
        /** For the phone's own failed-start line only. No path, query, response text or headers. */
        final String answer;
        final String host;
        /**
         * A 404 that is not home's own "not_found" answer: the route itself is not there (a
         * home older than it). Only the text route tells the two apart.
         */
        final boolean routeMissing;
        /** Home's reason for a refusal when it gave one (the anchor route's 409 {why}), else "". */
        final String why;
        /**
         * Worth sending again later: home was not well (5xx), or it did not accept who was asking (401, 403), which
         * says nothing about the report itself. Any other 4xx is a refusal of the report: it will never be taken.
         */
        boolean later() { return status >= 500 || status == 401 || status == 403; }
        Refused(String route, int status) { this(route, status, false, ""); }
        Refused(String route, int status, boolean routeMissing, String why) {
            this(route, status, routeMissing, why, "", "");
        }
        Refused(String route, int status, String answer, String host) {
            this(route, status, false, "", answer, host);
        }
        private Refused(String route, int status, boolean routeMissing, String why, String answer, String host) {
            super(route + " answered " + status);
            this.answer = answer;
            this.host = host;
            this.status = status;
            this.routeMissing = routeMissing;
            this.why = why == null ? "" : why;
        }
    }

    /**
     * The text route's answer. {@code text} is the body as home sent it (null when home said
     * 304: what the caller holds is current); {@code etag} is home's ETag, which changes when
     * the text or its timing changes ({@code text.rev} follows the text only), so a cached or
     * kept text is revalidated by it.
     */
    final class TextReply {
        final JSONObject text;
        final String etag;
        final boolean notModified;
        TextReply(JSONObject text, String etag, boolean notModified) {
            this.text = text;
            this.etag = etag == null ? "" : etag;
            this.notModified = notModified;
        }
    }

    JSONObject rootList() throws Exception;
    /**
     * GET /api/v1/list/&lt;source&gt;/&lt;id&gt;/expand: a container's real children. Without
     * {@code expand} the list route wraps a season or a playlist as one show item, itself
     * (list.mjs, kept for the TV menus); the phone and the car never want that.
     */
    JSONObject list(String contentId, int take, int skip) throws Exception;
    JSONObject recent(int limit) throws Exception;
    JSONObject audioSources() throws Exception;
    JSONObject audioLists(String source, int cursor) throws Exception;

    /** One page of a list source's playlists, {@code take} at a time (home caps it; 0 for home's own page size). */
    default JSONObject audioLists(String source, int cursor, int take) throws Exception { return audioLists(source, cursor); }
    JSONObject queue(String contentId) throws Exception;
    default JSONObject queue(String contentId, boolean shuffle) throws Exception {
        return queue(contentId);
    }
    /**
     * The queue with no profile: video items too (a show's episodes, a mixed folder). Asked only
     * when the audio-only queue held nothing to play, so music and books resolve exactly as before.
     */
    default JSONObject queueUnfiltered(String contentId, boolean shuffle) throws Exception {
        return queue(contentId, shuffle);
    }
    JSONObject play(String contentId, boolean resume) throws Exception;
    /** GET /api/v1/content/query/search?text=&take=. text is already cut and cleaned (BrowseTree.searchText). */
    JSONObject search(String text, int take) throws Exception;
    /** POST /api/v1/play/log; the backend's answer (empty when it sent none). */
    JSONObject log(JSONObject body) throws Exception;
    /**
     * GET /api/v1/track/levels/<source>/<id>?samples=N: the loudness curve (0..1 per sample)
     * and audio quality of one track, or null when the backend has neither (204).
     */
    default JSONObject levels(String contentId, int samples) throws Exception { return null; }
    /** GET /api/v1/track/lyrics/<source>/<id>: {synced, lines:[{ms,text}], provider}, or null for none (204). */
    default JSONObject lyrics(String contentId) throws Exception { return null; }

    /** GET /api/v1/track/chapters/<source>/<id>: {chapters:[{startMs,endMs,title}], durationMs, provider}, or null for none (204). */
    default JSONObject chapters(String contentId) throws Exception { return null; }
    /** GET /api/v1/info/<source>/<id>: an item's details (a track's albumId is in its metadata). */
    default JSONObject info(String contentId) throws Exception { return null; }
    /** The Plex libraries (the list endpoint's top level): the library browser's first level. */
    default JSONObject libraries() throws Exception { return null; }
    /** Marks an item finished (or not) for the household: the web's "mark watched". */
    default void markWatched(String contentId, boolean watched) throws Exception { }
    /**
     * GET /api/v1/queue/catalog/audio-libraries?profile=audio-only: the audio libraries and
     * what each holds, {items:[{id, title, sectionId, kind}]}. A home older than the route
     * answers 404 (Refused).
     */
    default JSONObject audioLibraries() throws Exception { throw new Refused("audio libraries", 404); }
    /**
     * Continue listening's hide: POST /api/v1/media/household/continue/hide {contentId}, or
     * (hidden false, Undo) DELETE /api/v1/media/household/continue/hide/<contentId>.
     */
    default void hideContinue(String contentId, boolean hidden) throws Exception { throw new Refused("continue hide", 404); }
    /**
     * POST /api/v1/media/household/playlists: a queue saved as a household list, items in
     * order ({id, title}). The backend's answer ({ok, id: "menu:<name>", title, count}).
     */
    default JSONObject savePlaylist(String title, org.json.JSONArray items) throws Exception { throw new Refused("playlists", 501); }
    /**
     * GET /api/v1/media/household/continue?limit=N: Continue listening, one truth for the
     * phone, the car and the web (lookup spec §13): one row per book or series, heard for at
     * least the household's minimum. {items:[{contentId, playContentId, title, byline,
     * thumbnail, partTitle, partIndex, partCount, playhead, duration, remainingSec,
     * listenedSec, lastPlayed, legacy}], reviewCount, minListenedMin}. A home older than the
     * route answers 404 (Refused).
     */
    default JSONObject continueListening(int limit) throws Exception { throw new Refused("continue", 404); }
    /**
     * GET /api/v1/media/household/carry-on?limit=N: what this household left unfinished on any
     * device, video and long audio mixed ({items:[{contentId, type, title, playhead, duration,
     * percent, lastPlayed, thumbnail, parentTitle, parentIndex, grandparentTitle, itemIndex,
     * parentId, finished, completedAt, reason, spots}], nowOn}); a next-episode offer has reason
     * "next-episode". Continue watching keeps the movies and episodes (ContinueWatching). A home
     * older than the route answers 404 (Refused).
     */
    default JSONObject carryOn(int limit) throws Exception { throw new Refused("carry-on", 404); }
    /**
     * GET /api/v1/library?surface=phone: the Library page as shelves ({groups:[{title, shelves:[{key, title, word,
     * kind, art, covers, count}]}]}). A home older than the route answers 404 (Refused): the phone draws the old
     * library rows.
     */
    default JSONObject librarySurface(String surface) throws Exception { throw new Refused("library", 404); }
    /**
     * GET /api/v1/library/shelf/&lt;key&gt;?page=&amp;take= (page from 1; skip=&amp;take= when the skip is not a whole
     * page): a shelf's contents across its sources, in the list route's item format. A shelf in panels (a Plex
     * library: Collections, Movies, Genres, Decades) also answers {@code panels:[{key, title, count}]}, and
     * {@code &amp;panel=<key>} pages that panel ({@code panel} null: home's first).
     */
    default JSONObject libraryShelf(String key, String panel, int take, int skip) throws Exception { throw new Refused("shelf", 404); }
    /**
     * POST /api/v1/media-source/check {contentId}: asks home whether a media file is readable and, if
     * not, to repair it (ops:docs media-source-healing). {state: readable|unreadable|missing|unknown, steps}.
     */
    default JSONObject mediaSourceCheck(String contentId) throws Exception { throw new Refused("media-source check", 404); }

    /**
     * POST /api/v1/stream/release {streamSessionId, contentId?}: the player left an item, so its stream session
     * is released (spec S4); home ends the stream at its source and answers 410 for any later fetch of it.
     */
    default void releaseStream(String streamSessionId, String contentId) throws Exception { throw new Refused("stream release", 404); }

    /**
     * The playback settings layer's answer for an item ({@code path}: PlaybackSettingsApi.query). A home
     * without the route answers 404 (Refused).
     */
    default JSONObject playbackSettings(String path) throws Exception { throw new Refused("playback settings", 404); }

    /** Posts an explicit choice (PlaybackSettingsApi.choiceBody): {saved, reason?}. A home without the route answers 404. */
    default JSONObject playbackChoice(JSONObject body) throws Exception { throw new Refused("playback choice", 404); }

    /** Asks home for an automatic quality step (PlaybackSettingsApi.stepBody): {action, to?, direction?, reason}. A home without the route answers 404. */
    default JSONObject qualityStep(JSONObject body) throws Exception { throw new Refused("quality step", 404); }

    /** GET /api/v1/media/household/continue/review: the older entries (no listened time) still to decide. */
    default JSONObject continueReview() throws Exception { throw new Refused("continue review", 404); }
    /**
     * POST /api/v1/media/household/continue/review {contentId, decision} or {all:true,
     * decision:"clear"}: keep or clear an older entry. Answers {decided:[ids], decision}.
     */
    default JSONObject decideContinueReview(String contentId, boolean all, String decision) throws Exception {
        throw new Refused("continue review", 404);
    }

    /**
     * GET /api/v1/share/jobs/<id>: a shared video's job, whatever the status (a 404 says
     * {state:"gone"}). Not thrown on a non-2xx; only a transport failure throws.
     */
    default ShareReply shareStatus(String jobId) throws Exception { throw new Refused("share", 404); }

    /** GET /api/v1/share/playlists/<pl-id>: a YouTube playlist share (its items and their jobs), or 404 {state:'gone'}. */
    default ShareReply sharePlaylist(String playlistId) throws Exception { throw new Refused("share", 404); }

    /** POST /api/v1/share/jobs/<id>/retry {target?}: the new (or same) job, or why not. Same contract as {@link #shareStatus}. */
    default ShareReply shareRetry(String jobId, String target) throws Exception { throw new Refused("share retry", 404); }

    /**
     * GET /api/v1/text/item/&lt;source&gt;/&lt;id&gt;: the text answer, null for none (204). A
     * Refused(404) says in {@code routeMissing} whether home's 404 was its own "not_found"
     * (an unknown item) or anything else (a home older than the route).
     */
    default JSONObject text(String contentId) throws Exception {
        TextReply r = text(contentId, null);
        return r == null ? null : r.text;
    }

    /** The text with If-None-Match {@code etag} (null or "" sends none): 304 is {@code notModified}; null for none (204). */
    default TextReply text(String contentId, String etag) throws Exception { throw new Refused("text", 404, true, ""); }

    /**
     * POST /api/v1/text/anchors/&lt;source&gt;/&lt;id&gt; {block, positionMs, rev}: {timing}, plus
     * {@code etag} (home's new ETag for the text) when home sent one. Refused(409) with
     * {@code why} when home refused it.
     */
    default JSONObject textAnchor(String contentId, JSONObject body) throws Exception { throw new Refused("text-anchor", 404, true, ""); }

    /** GET /api/v1/text/browse/&lt;path&gt;: one level of the text library. */
    default JSONObject textBrowse(String path) throws Exception { throw new Refused("text-browse", 404, true, ""); }

    /** GET /api/v1/queue/catalog/text-collections?profile=audio-only: the text library's first level. */
    default JSONObject textCollections() throws Exception { throw new Refused("text-collections", 404, true, ""); }

    /**
     * The text sources' search (readalong plan P10): the search route with
     * source=readalong,singalong,local,text and hymns only. Asked beside {@link #search}.
     */
    default JSONObject searchText(String text, int take) throws Exception { return new JSONObject().put("items", new org.json.JSONArray()); }

    /**
     * The phone's search as home streams it (GET /api/v1/content/query/search/stream): every
     * source the phone lists (StreamedSearch.SOURCES) in one request, read line by line as
     * server-sent events. Closing the lines drops the connection, and home stops the sources
     * still running. Null: this client does not stream (the two searches above stand in).
     *
     * @throws Refused the route answered with a status that is not 2xx
     */
    default dev.daysidestation.dayside.core.backend.Http.Lines searchStream(String text, int take) throws Exception { return null; }
}
