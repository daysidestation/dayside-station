package dev.daysidestation.dayside.cap.mediaservice.shell;

import androidx.media3.common.C;

import dev.daysidestation.dayside.api.PayloadPort;

import org.json.JSONArray;
import org.json.JSONObject;
import dev.daysidestation.dayside.shellkit.UiTelemetry;

import java.util.Collections;
import java.util.List;

/**
 * The installed media service's three questions to the payload, over the "media"
 * PayloadPort: in process, as JSON text. No Android types, and no media knowledge:
 * what a level holds, what an id plays and when progress is reported are the
 * payload's answers.
 */
final class PayloadMedia implements dev.daysidestation.dayside.shellkit.TargetPicker.Sessions {
    /**
     * Whether the phone is on a metered link now (the service sets it from KeepStore): the settings GET names the
     * network, and home's settings layer applies its metered ceiling.
     */
    static volatile java.util.function.BooleanSupplier meteredLink = () -> false;

    /**
     * Whether a talk started now asks for its sound alone (the service sets it: the remembered
     * talk stage is Read, TalkStage.asksRendition). Read at every resolve, so it changes only at
     * the next start of a talk, never mid-talk (spec 7.5).
     */
    static volatile java.util.function.BooleanSupplier talkAudio = () -> false;

    /** The payload's media-service capability attaches to a port of this name. */
    static final String PORT = "media";

    private final PayloadPort port = PayloadPort.named(PORT);

    /** @throws PayloadPort.NotReadyException when no payload attached within the wait */
    String browse(String parent, int page, int pageSize, long waitMs) throws Exception {
        return browse(parent, page, pageSize, waitMs, null);
    }

    /** {@code videoKind}: a Movies or Shows level (library-movies, library-shows, show, season), read as video; null for audio. */
    String browse(String parent, int page, int pageSize, long waitMs, String videoKind) throws Exception {
        JSONObject request = new JSONObject().put("op", "browse").put("parent", parent).put("page", page).put("pageSize", pageSize);
        if (videoKind != null && !videoKind.isEmpty()) request.put("kind", videoKind);
        return port.call(request.toString(), waitMs);
    }

    /** Where a title-ordered level ({@code parent}, "c:&lt;id&gt;") reaches {@code prefix} (a letter, or the start of a title): {skip, total}. */
    String seek(String parent, String prefix, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "seek").put("parent", parent).put("prefix", prefix == null ? "" : prefix).toString(), waitMs);
    }

    TrackAnswer resolveShortcut(String mediaId, long waitMs) throws Exception {
        return resolveShortcut(mediaId, false, waitMs);
    }

    TrackAnswer resolveShortcut(String mediaId, boolean shuffle, long waitMs) throws Exception {
        return resolveShortcut(mediaId, shuffle, false, waitMs);
    }

    /** {@code soundOnly}: for a car (Driving Radio): a talk is its sound alone, as {@link #resolve} says. */
    TrackAnswer resolveShortcut(String mediaId, boolean shuffle, boolean soundOnly, long waitMs) throws Exception {
        return TrackAnswer.parse(resolve(Collections.singletonList(mediaId), C.INDEX_UNSET, false, shuffle, false, soundOnly, waitMs));
    }

    String resolve(List<String> mediaIds, int startIndex, boolean explicitPosition, long waitMs) throws Exception {
        return resolve(mediaIds, startIndex, explicitPosition, false, waitMs);
    }

    String resolve(List<String> mediaIds, int startIndex, boolean explicitPosition, boolean shuffle, long waitMs) throws Exception {
        return resolve(mediaIds, startIndex, explicitPosition, shuffle, false, waitMs);
    }

    /** {@code video}: the caller says "play this as video" (a Movies or Shows page): the payload asks for the unfiltered queue directly. */
    String resolve(List<String> mediaIds, int startIndex, boolean explicitPosition, boolean shuffle, boolean video, long waitMs) throws Exception {
        return resolve(mediaIds, startIndex, explicitPosition, shuffle, video, false, waitMs);
    }

    /**
     * {@code soundOnly}: a car asked (readalong spec 7.4): every talk in the answer is its sound
     * alone (the payload's {@code talkAudio}: the {@code ?stream=audio} rendition, kept under the
     * content id's own cache key), whatever the phone's remembered talk stage. A car never shows
     * a picture, so it never fetches one.
     */
    String resolve(List<String> mediaIds, int startIndex, boolean explicitPosition, boolean shuffle, boolean video,
                   boolean soundOnly, long waitMs) throws Exception {
        JSONObject request = new JSONObject().put("op", "resolve").put("ids", new JSONArray(mediaIds));
        if (startIndex >= 0) request.put("startIndex", startIndex);
        if (explicitPosition) request.put("explicitPosition", true);
        if (shuffle) request.put("shuffle", true);
        if (video) request.put("video", true);
        if (soundOnly || talkAudio.getAsBoolean()) request.put("talkAudio", true);
        return port.call(request.toString(), waitMs);
    }

    /** The phone's search: results grouped by kind (music, books, talks, and for the phone Movies and Shows); offline, what is kept (audio only). */
    String lookup(String query, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "lookup").put("surface", "phone").put("query", query == null ? "" : query).toString(), waitMs);
    }

    /** Rows of a group asked for: three are shown, the rest behind See all. */
    private static final int SEARCH_PER_GROUP = 30;

    /**
     * The phone's search drawn as home's sources answer: the first state as soon as anything has
     * arrived, with {searchId, seq, done}. A payload that does not stream answers once, without
     * a searchId (done).
     */
    String lookupStream(String query, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "lookup").put("surface", "phone").put("query", query == null ? "" : query)
                .put("perGroup", SEARCH_PER_GROUP).put("stream", true).toString(), waitMs);
    }

    /** The next state of search {@code searchId} after {@code seq}: waits up to {@code pollMs} for a change. */
    String lookupNext(String query, int searchId, int seq, long pollMs, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "lookup").put("surface", "phone").put("query", query == null ? "" : query)
                .put("stream", true).put("searchId", searchId).put("after", seq).put("wait", pollMs).toString(), waitMs);
    }

    /** Lets search {@code searchId} go: the payload drops its connection and home stops its sources. */
    void lookupCancel(int searchId) {
        try { port.call(new JSONObject().put("op", "lookup-cancel").put("searchId", searchId).toString(), 0); }
        catch (Exception olderOrNotUp) { /* an older payload ends it when the next search starts */ }
    }

    /** Asks home to check (and repair) a media file: {ok, state: readable|unreadable|missing|unknown}. */
    String mediaSourceCheck(String contentId, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "media-source-check").put("contentId", contentId).toString(), waitMs);
    }

    /**
     * Home's playback settings for an item (the settings layer): {ok, rate, rateSource, collectionKey,
     * contentClass, ...}; {ok:false} when home has no answer (404 from a home without the route).
     */
    String playbackSettings(String contentId, String listId, long waitMs) throws Exception {
        JSONObject request = new JSONObject().put("op", "playback-settings").put("contentId", contentId);
        if (listId != null && !listId.isEmpty()) request.put("listId", listId);
        if (meteredLink.getAsBoolean()) request.put("metered", true);
        return port.call(request.toString(), waitMs);
    }

    /** Posts an explicit speed choice ({@code scope} collection or class): {ok, saved, reason}. */
    String playbackChoice(String contentId, String listId, String scope, float rate, long waitMs) throws Exception {
        JSONObject request = new JSONObject().put("op", "playback-choice").put("contentId", contentId)
                .put("scope", scope).put("rate", Math.round(rate * 100.0) / 100.0);
        if (listId != null && !listId.isEmpty()) request.put("listId", listId);
        return port.call(request.toString(), waitMs);
    }

    /** Posts an explicit quality choice ({@code scope} collection): {ok, saved, reason}. */
    String playbackQualityChoice(String contentId, String listId, String scope, String quality, long waitMs) throws Exception {
        JSONObject request = new JSONObject().put("op", "playback-choice").put("contentId", contentId)
                .put("scope", scope).put("quality", quality);
        if (listId != null && !listId.isEmpty()) request.put("listId", listId);
        return port.call(request.toString(), waitMs);
    }

    /**
     * Asks home for an automatic quality step for the video playing (op quality-step): {ok, action, to?, direction?,
     * reason}. {@code steps} are this play's earlier steps' times. Nothing is remembered.
     */
    String qualityStep(String contentId, String autoAdjust, String resolved, String current, JSONObject evidence,
                       java.util.List<Long> steps, long waitMs) throws Exception {
        JSONArray taken = new JSONArray();
        for (Long at : steps) taken.put(new JSONObject().put("atMs", at));
        JSONObject request = new JSONObject().put("op", "quality-step").put("contentId", contentId).put("autoAdjust", autoAdjust)
                .put("resolved", resolved).put("current", current).put("evidence", evidence).put("steps", taken);
        return port.call(request.toString(), waitMs);
    }

    /** Releases a stream session the player left (spec S4): home ends the stream and answers 410 for it. */
    String streamRelease(String streamSession, String contentId, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "stream-release").put("streamSession", streamSession)
                .put("contentId", contentId == null ? "" : contentId).toString(), waitMs);
    }

    /** A track's album and artist as library pages: {parents:{album?, artist?}}. */
    String parents(String contentId, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "parents").put("id", contentId).toString(), waitMs);
    }

    /** The household's progress for these items: {progress:{contentId:{playhead, duration, finished}}}. */
    String progress(java.util.List<String> contentIds, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "progress").put("ids", new org.json.JSONArray(contentIds)).toString(), waitMs);
    }

    /** Marks these items finished (or not) for the household. */
    /** Save as playlist: {ok, id: "menu:<name>", title, count}. Items are {id: content id, title}. */
    String savePlaylist(String title, JSONArray items, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "save-playlist").put("title", title).put("items", items).toString(), waitMs);
    }

    String markFinished(java.util.List<String> contentIds, boolean finished, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "mark-finished").put("ids", new org.json.JSONArray(contentIds))
                .put("finished", finished).toString(), waitMs);
    }

    /**
     * An author's, speaker's or artist's header: {about:{portrait?, summary?, countries,
     * genres, styles, children, totalSec, books:{id:{seconds, playedSec, started, finished}},
     * continue?}}. {@code books}: an author or a speaker (their books' lengths and progress).
     */
    String about(String contentId, boolean books, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "about").put("id", contentId).put("books", books).toString(), waitMs);
    }

    /** A film's, show's, season's or episode's page header: {about:{title, summary?, year?, runtime?, rating?, art?, resumeSec?, watched…}}. */
    String aboutVideo(String contentId, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "about").put("id", contentId).put("video", true).toString(), waitMs);
    }

    /** The library's first level: the audio libraries and the household's list sources. */
    String library(long waitMs) throws Exception {
        // Shelves when home has them (phone 395); the payload answers the old rows when it does not.
        return port.call(new JSONObject().put("op", "library").put("surface", "phone").put("shelves", true).toString(), waitMs);
    }

    /** A car's voice search. The query goes to the payload as it came; the payload cuts and cleans it. */
    String search(String query, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "search").put("query", query == null ? "" : query).toString(), waitMs);
    }

    /**
     * A tap on a widget or a tile handed the play service an action id. The payload
     * answers with the media id of that action's content, or refuses.
     */
    String playlistSources(long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "playlistSources").toString(), waitMs);
    }

    String playlists(String source, int cursor, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "playlists").put("source", source)
                .put("cursor", String.valueOf(cursor)).toString(), waitMs);
    }

    String action(String actionId, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "action").put("action", actionId).toString(), waitMs);
    }

    /**
     * The player's position. Progress is advisory: with no payload, or one that throws,
     * the event is dropped and the next carries a later position.
     *
     * @return whether a payload took it
     */
    boolean event(String id, String title, String listId, long positionMs, long durationMs, String state) {
        return event(id, title, listId, positionMs, durationMs, state, 1f);
    }

    /** @param rate the playback speed (1 for normal), sent with the report so home counts listened time at it */
    boolean event(String id, String title, String listId, long positionMs, long durationMs, String state, float rate) {
        try {
            port.call(new JSONObject().put("op", "event").put("id", id).put("title", title).put("listId", listId)
                    .put("positionMs", positionMs).put("durationMs", durationMs).put("state", state)
                    .put("rate", (double) rate).toString(), 0);
            return true;
        } catch (Throwable dropped) {
            return false;
        }
    }

    boolean observe(JSONObject sample) throws Exception {
        String reply = port.call(sample.put("op","native-observation").toString(),1000);
        return new JSONObject(reply).optBoolean("resample");
    }

    /** The player's household rules: {ok, crossfadeSec} (media.crossfadeSec). */
    String playerRules(long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "playerRules").toString(), waitMs);
    }

    /** The screens this phone can be a remote for: {ok, items:[{id, name}]}. */
    @Override public String screens(long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "screens").toString(), waitMs);
    }

    /** A shared video's job: {ok, result:"ok", job} | {ok, result:"gone"} | {ok, result:"error"}; a 502 when home is not reached. */
    String shareStatus(String jobId, long waitMs) throws Exception { return shareStatus(jobId, "", waitMs); }

    /** Ask home to play one item of a playlist share (creates that item's job and the next): {ok, result:"ok"|"refused"}. */
    String shareItemPlay(String contentId, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "share-item-play").put("contentId", contentId).toString(), waitMs);
    }

    /** {@code held}: the content id the target's player holds, so a playlist follows the item the screen is on. */
    String shareStatus(String jobId, String held, long waitMs) throws Exception { return shareStatus(jobId, held, -1, "", waitMs); }

    /**
     * As above, for a playlist followed by the screen's session: {@code heldIndex} is the item's
     * {@code currentItem.share.playlist.index} (-1 unknown), {@code heldContentId} the video's own id the screen shows
     * ("" unknown). {@code held} is the legacy id, for an older payload.
     */
    String shareStatus(String jobId, String held, int heldIndex, String heldContentId, long waitMs) throws Exception {
        JSONObject req = new JSONObject().put("op", "share-status").put("jobId", jobId);
        if (held != null && !held.isEmpty()) req.put("held", held);
        if (heldIndex >= 0) req.put("heldIndex", heldIndex);
        if (heldContentId != null && !heldContentId.isEmpty()) req.put("heldContentId", heldContentId);
        return port.call(req.toString(), waitMs);
    }

    /**
     * Try a share again (target "phone" or a screen's id; null keeps the job's own):
     * {ok, result:"ok", jobId, target, reused, previousJobId} or {ok, result:"gone"|"unsupported"|"refused"|"busy"|"error"}.
     */
    String shareRetry(String jobId, String target, long waitMs) throws Exception {
        JSONObject r = new JSONObject().put("op", "share-retry").put("jobId", jobId);
        if (target != null && !target.isEmpty()) r.put("target", target);
        return port.call(r.toString(), waitMs);
    }

    /**
     * Loads a phone playing to home (audio intake) on a screen, clearing the one it was on:
     * {ok, status, accepted, code?}. A 404 is home without the route yet (or the phone gone).
     */
    String intakeMove(String source, String screen, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "intake-move").put("source", source).put("screen", screen).toString(), waitMs);
    }

    /** What one screen is doing now: {ok, status, snapshot?, lastSeenAt?}. */
    JSONObject screenStartStatus(String device, long waitMs) throws Exception {
        String request = new JSONObject().put("op", "screen-start-status").put("device", device).toString();
        return new JSONObject(port.call(request, waitMs)).optJSONObject("status");
    }

    @Override public String screenSession(String device, long waitMs) throws Exception {
        long at = android.os.SystemClock.elapsedRealtime();
        try {
            String answer = port.call(new JSONObject().put("op", "screen-session").put("device", device).toString(), waitMs);
            noteSession(device, answer, android.os.SystemClock.elapsedRealtime() - at);
            return answer;
        } catch (Exception failed) {
            UiTelemetry.transition(OBSERVE, "remote.session", "session:" + device, "unreachable",
                    "device", device, "error", failed.getClass().getSimpleName());
            throw failed;
        }
    }

    /** The screen the phone reads, recorded when what it says changes (status, state, item), never on every poll. */
    private static void noteSession(String device, String answer, long ms) {
        try {
            JSONObject r = new JSONObject(answer);
            JSONObject snap = r.optJSONObject("snapshot");
            JSONObject item = snap == null ? null : snap.optJSONObject("currentItem");
            // A deploy restart reads "restarting", not a server error: the folded 500 hides the proxy's 502.
            String state = r.optBoolean("restarting", false) ? "restarting:" + r.optInt("backendStatus", 0)
                    : r.optInt("status", 0) + (snap == null ? "" : ":" + snap.optString("state", ""));
            UiTelemetry.transition(OBSERVE, "remote.session", "session:" + device, state,
                    "device", device, "item", item == null ? null : item.optString("contentId", null), "ms", ms);
        } catch (Exception unreadable) {
            UiTelemetry.transition(OBSERVE, "remote.session", "session:" + device, "unreadable", "device", device);
        }
    }

    /** Where cross-device events are recorded (the log's context.component). */
    static final String OBSERVE = "Remote";

    /** A player's shelf: {ok, pinned:[…], played:[…]} (ShelfTiles reads it). */
    String screenShelf(String device, long waitMs) throws Exception {
        UiTelemetry.note(OBSERVE, "remote.shelf.read", "device", device);
        return port.call(new JSONObject().put("op", "screen-shelf").put("device", device).put("limit", ShelfTiles.MAX).toString(), waitMs);
    }

    /** Pins {@code item} to a player, or takes the pin off: {ok, pinned}. */
    String screenPin(String device, JSONObject item, boolean on, long waitMs) throws Exception {
        String answer = null;
        try {
            answer = port.call(new JSONObject().put("op", "screen-pin").put("device", device).put("item", item).put("on", on).toString(), waitMs);
            return answer;
        } finally {
            UiTelemetry.note(OBSERVE, on ? "remote.pin" : "remote.unpin", "device", device,
                    "id", item == null ? null : item.optString("id", null), "kind", item == null ? null : item.optString("kind", null),
                    "ok", answer != null && answer.contains("\"ok\":true"));
        }
    }

    /** The pages of a document as pictures (DocumentPages in the payload); no pages when it has none. */
    String documentPages(String contentId, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "document-pages").put("contentId", contentId).toString(), waitMs);
    }

    /** One command to a screen (built by ScreenCommands): {ok, status, accepted, commandId, code?, error?}. */
    String screenCommand(JSONObject request, long waitMs) throws Exception {
        long at = android.os.SystemClock.elapsedRealtime();
        String device = request.optString("device"), kind = request.optString("command"), control = ScreenCommands.controlOf(request);
        try {
            String answer = port.call(request.toString(), waitMs);
            JSONObject r = new JSONObject(answer);
            // A finger moving over a page sends many a second: only one that failed is worth a line.
            if ("reading".equals(kind) && "view".equals(request.optString("action")) && r.optInt("status", 0) == 200) return answer;
            // Every command to another device, with what became of it: the one record of remote control.
            UiTelemetry.note(OBSERVE, "remote.command", "device", device, "command", kind, "control", control,
                    "action", request.optString("action", request.optString("queueOp", "")),
                    "status", r.optInt("status", 0), "accepted", r.optBoolean("accepted", false),
                    "code", r.optString("code", null), "ms", android.os.SystemClock.elapsedRealtime() - at);
            return answer;
        } catch (Exception failed) {
            UiTelemetry.note(OBSERVE, "remote.command.failed", "device", device, "command", kind, "control", control,
                    "error", failed.getClass().getSimpleName(), "ms", android.os.SystemClock.elapsedRealtime() - at);
            throw failed;
        }
    }

    /**
     * The rail's power button on a screen: home toggles it ({@code power}: the screen list's "device" or
     * "screen"). {ok, status, accepted, on?, code?, error?}.
     */
    String screenPower(String device, String power, long waitMs) throws Exception {
        return railCall(new JSONObject().put("op", "screen-power").put("device", device).put("power", power), "power", waitMs);
    }

    /** A screen's sound mix as home holds it: {ok, status, mix?} (mix: levels, locks, step, advertisement). */
    String screenMix(String device, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "screen-mix").put("device", device).toString(), waitMs);
    }

    /** The rail's Vol + / Vol − on a screen whose hardware level home steps. {ok, status, accepted, level?, error?}. */
    String screenVolume(String device, boolean up, long waitMs) throws Exception {
        return railCall(new JSONObject().put("op", "screen-volume").put("device", device).put("step", up ? "up" : "down"),
                up ? "volume-up" : "volume-down", waitMs);
    }

    /** A rail press, recorded as the one record of remote control is (remote.command), with what became of it. */
    private String railCall(JSONObject request, String control, long waitMs) throws Exception {
        long at = android.os.SystemClock.elapsedRealtime();
        String device = request.optString("device");
        try {
            String answer = port.call(request.toString(), waitMs);
            JSONObject r = new JSONObject(answer);
            UiTelemetry.note(OBSERVE, "remote.command", "device", device, "command", request.optString("op"), "control", control,
                    "status", r.optInt("status", 0), "accepted", r.optBoolean("accepted", false),
                    "code", r.optString("code", null), "ms", android.os.SystemClock.elapsedRealtime() - at);
            return answer;
        } catch (Exception failed) {
            UiTelemetry.note(OBSERVE, "remote.command.failed", "device", device, "command", request.optString("op"), "control", control,
                    "error", failed.getClass().getSimpleName(), "ms", android.os.SystemClock.elapsedRealtime() - at);
            throw failed;
        }
    }

    /** One track's loudness curve and quality: {ok, levels:{samples, quality}} or {ok, none:true}. */
    String trackLevels(String contentId, int samples, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "track-levels").put("id", contentId).put("samples", samples).toString(), waitMs);
    }

    /** One track's lyrics: {ok, lyrics:{synced, lines:[{ms,text}]}} or {ok, none:true}. */
    /** "Keep on this phone": the collection a play belongs to, resolved and kept; its tracks to download. */
    String keep(String mediaId, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "keep").put("id", mediaId).toString(), waitMs);
    }

    /** keep with a mode: preview (nothing saved), keep, refresh (an existing keep, never revived). */
    String keepMode(String mediaId, String mode, long waitMs) throws Exception {
        // A keep id may carry the one-track mark (KeepChoices): asked as its track, scoped to it.
        java.util.List<String> only = KeepChoices.onlyOf(mediaId);
        JSONObject r = new JSONObject().put("op", "keep").put("id", KeepChoices.baseId(mediaId)).put("mode", mode);
        if (!only.isEmpty()) r.put("only", new JSONArray(only));
        return port.call(r.toString(), waitMs);
    }

    /**
     * Kept automatically while listening (spec §3.10): the collection {@code mediaId} belongs
     * to, limited to {@code only} (empty: all of it). Never turns a manual keep automatic.
     */
    String keepAuto(String mediaId, List<String> only, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "keep").put("id", mediaId).put("mode", "keep").put("auto", true)
                .put("only", new JSONArray(only)).toString(), waitMs);
    }

    // ── keeping an artist or an author (spec §3.11) ──

    /** What "Keep all…" would keep: {ok, group, units:[{contentId, title, kind, tracks, finished, started, held, overCap}], totalTracks, cap, withinCap}. */
    String groupPreview(String groupId, String kind, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "group-preview").put("id", groupId).put("kind", kind == null ? "" : kind).toString(), waitMs);
    }

    /** A following group's new units since it was kept (empty when it does not follow). */
    String groupNew(String groupId, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "group-new").put("id", groupId).toString(), waitMs);
    }

    /** The group's record after a choice: {ok, group, orphaned, left, new}. */
    String groupSave(JSONObject group, List<String> chosen, List<String> listed, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "group-save").put("group", group).put("chosen", new JSONArray(chosen))
                .put("listed", new JSONArray(listed)).toString(), waitMs);
    }

    /** "Remove all of <name>": {ok, orphaned, units}. */
    String groupRemove(String groupId, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "group-remove").put("id", groupId).toString(), waitMs);
    }

    /** One unit kept in a group. */
    String keepUnit(String unitId, String groupId, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "keep").put("id", "c:" + unitId).put("mode", "keep").put("group", groupId).toString(), waitMs);
    }

    /** A unit leaves its group: {ok, orphaned, stays}. */
    String unkeepFromGroup(String unitId, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "unkeep").put("id", unitId).put("from", "group").toString(), waitMs);
    }

    /** The kept books home says are finished: {ok, finished:[contentId]}. */
    String keptFinished(long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "kept-finished").toString(), waitMs);
    }

    /** media.downloadCapMb and media.downloadOnCellular, as the payload holds them. */
    String downloadRules(long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "downloadRules").toString(), waitMs);
    }

    /** The collections kept on this phone, with their tracks. */
    String kept(long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "kept").toString(), waitMs);
    }

    /** Forget a kept collection; the answer names the tracks no other kept collection holds. */
    String unkeep(String contentId, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "unkeep").put("id", contentId).toString(), waitMs);
    }

    /** Puts back kept collections the payload lost (from the shell's mirror): {ok, restored}. */
    String keptRestore(org.json.JSONArray items, long waitMs) throws Exception {
        return keptRestore(items, new JSONArray(), waitMs);
    }

    String keptRestore(org.json.JSONArray items, org.json.JSONArray groups, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "kept-restore").put("items", items).put("groups", groups).toString(), waitMs);
    }

    /** The background job's inbox check with the app closed: {ok, status: checked|off|unauthorized|not served|unreachable}. */
    String inboxOnce(long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "inbox-once").toString(), waitMs);
    }

    /** The whole kept list with each one's state, for the web (through the inbox). */
    String keepsReport(org.json.JSONArray items, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "keeps-report").put("items", items).toString(), waitMs);
    }

    String trackLyrics(String contentId, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "track-lyrics").put("id", contentId).toString(), waitMs);
    }

    /** One track's chapters: {ok, chapters:{chapters:[{startMs,endMs,title}], durationMs, provider}} or {ok, none:true}. */
    String trackChapters(String contentId, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "track-chapters").put("id", contentId).toString(), waitMs);
    }

    /**
     * One track's text (readalong): {ok, text, etag, from: kept|warm|network}, or {ok, none:true}
     * (with routeMissing for a home older than the route); anchorRefused when a waiting anchor
     * for it was refused by home.
     */
    String trackText(String contentId, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "track-text").put("id", contentId).toString(), waitMs);
    }

    /**
     * The preloader's warm of an item ahead: the payload fetches and keeps the text as for
     * {@link #trackText}, but leaves anything said once (anchorRefused) for the item's real open.
     */
    String warmTrackText(String contentId, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "track-text").put("id", contentId).put("warm", true).toString(), waitMs);
    }

    /** "The reading is here": {ok, sent:"now", timing}, {ok, sent:"queued"} or {ok:false, refused:true, why}. */
    String textAnchor(String contentId, int block, long positionMs, String rev, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "text-anchor").put("id", contentId).put("block", block)
                .put("positionMs", positionMs).put("rev", rev).toString(), waitMs);
    }

    /** One level of the text library ({@code path} is a text: id without its prefix): home's answer with ok. */
    String textBrowse(String path, long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "text-browse").put("path", path).toString(), waitMs);
    }

    /** The text library's first level: {ok, items:[{id, title, kind, count}]}. */
    String textCollections(long waitMs) throws Exception {
        return port.call(new JSONObject().put("op", "text-collections").toString(), waitMs);
    }

    /** Waits for a payload to attach. True as soon as one has. */
    boolean awaitReady(long waitMs) {
        return port.awaitReady(waitMs);
    }
}
