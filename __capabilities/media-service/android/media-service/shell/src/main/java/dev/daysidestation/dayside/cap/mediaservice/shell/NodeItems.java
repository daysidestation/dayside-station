package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.MediaFacts;
import dev.daysidestation.dayside.shellkit.ShowContext;
import dev.daysidestation.dayside.shellkit.SeriesLine;

import android.net.Uri;
import android.os.Bundle;

import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;

import java.util.ArrayList;
import java.util.List;

/** Parsed answers to Media3 items. No decisions here. */
final class NodeItems {
    static final String ROOT = "root";
    static final String EXTRA_LIST_ID = "listId";
    private static final String EXTRA_DURATION_MS = "durationMs";
    /** Set on a book's part, a talk or a lecture (TrackAnswer.Track.longForm). */
    static final String EXTRA_LONG_FORM = "longForm";
    /** Set on a film, an episode or a clip (TrackAnswer.Track.video): the third kind, never music or spoken. */
    static final String EXTRA_VIDEO = "video";
    /** When home last heard the item's resume position (epoch ms): the resume line's time away (spec 5.9, text.resume). */
    static final String EXTRA_LAST_PLAYED_AT = "lastPlayedAtMs";
    /** A video's landscape art (a backdrop, an episode's still), when the source has one. */
    static final String EXTRA_BACKDROP = "backdrop";
    /** A songbook song's preferred recording label ("Conference"): Now playing marks it. */
    static final String EXTRA_RECORDING = "recording";

    /** The preferred recording's label this item plays ("Conference"), "" for a default recording or anything else. */
    static String recording(MediaItem item) {
        if (item == null || item.mediaMetadata.extras == null) return "";
        String r = item.mediaMetadata.extras.getString(EXTRA_RECORDING);
        return r == null ? "" : r;
    }

    private NodeItems() { }

    static MediaItem root() {
        return new MediaItem.Builder().setMediaId(ROOT)
                .setMediaMetadata(new MediaMetadata.Builder().setTitle("Library").setIsBrowsable(true).setIsPlayable(false).build())
                .build();
    }

    static MediaItem drivingRadio(String today) {
        return drivingRadio(today, "");
    }

    static MediaItem drivingRadio(String today, String art) {
        // The station is what you are choosing, so it leads; the second line says what the tile is.
        String name = today == null || today.isEmpty() ? "Driving Radio" : today;
        MediaMetadata.Builder meta = new MediaMetadata.Builder().setTitle(name)
                .setSubtitle("Driving Radio").setArtist("Driving Radio").setIsBrowsable(false).setIsPlayable(true);
        if (art != null && art.startsWith("https://")) meta.setArtworkUri(Uri.parse(art));
        return new MediaItem.Builder().setMediaId(dev.daysidestation.dayside.shellkit.DrivingRadioSettings.MEDIA_ID)
                .setMediaMetadata(meta.build()).build();
    }

    static MediaItem named(String id, String title, boolean folder) {
        return named(id, title, folder, "");
    }

    /** A named node with a thumbnail (an https address) when one is known. */
    static MediaItem named(String id, String title, boolean folder, String art) {
        return named(id, title, folder, art, "");
    }

    /** A named node with a thumbnail and a second line (a car draws the display subtitle). */
    static MediaItem named(String id, String title, boolean folder, String art, String subtitle) {
        MediaMetadata.Builder meta = new MediaMetadata.Builder().setTitle(title)
                .setIsBrowsable(folder).setIsPlayable(!folder);
        if (subtitle != null && !subtitle.isEmpty()) meta.setSubtitle(subtitle).setArtist(subtitle);
        if (art != null && art.startsWith("https://")) meta.setArtworkUri(Uri.parse(art));
        return new MediaItem.Builder().setMediaId(id).setMediaMetadata(meta.build()).build();
    }

    // Android Auto's content-style hints (androidx.media.utils.MediaConstants). A browsable
    // item's hints say how its children are drawn: 1 is a list, 2 is a grid of tiles.
    static final String STYLE_SUPPORTED = "android.media.browse.CONTENT_STYLE_SUPPORTED";
    private static final String STYLE_PLAYABLE = "android.media.browse.CONTENT_STYLE_PLAYABLE_HINT";
    private static final String STYLE_BROWSABLE = "android.media.browse.CONTENT_STYLE_BROWSABLE_HINT";
    private static final int STYLE_GRID = 2;

    private static Bundle gridChildren() {
        Bundle extras = new Bundle();
        extras.putInt(STYLE_PLAYABLE, STYLE_GRID);
        extras.putInt(STYLE_BROWSABLE, STYLE_GRID);
        return extras;
    }

    static List<MediaItem> nodes(List<BrowseAnswer.Entry> entries) {
        List<MediaItem> out = new ArrayList<>();
        for (BrowseAnswer.Entry e : entries) {
            MediaMetadata.Builder meta = new MediaMetadata.Builder()
                    .setTitle(e.title)
                    .setIsBrowsable(e.browsable)
                    .setIsPlayable(e.playable);
            if (!e.subtitle.isEmpty()) meta.setSubtitle(e.subtitle).setArtist(e.subtitle);
            if (e.artUrl != null) meta.setArtworkUri(Uri.parse(e.artUrl));
            // The Drive tab's staged playlists read as a grid of thumbnails, not a text list.
            if (DrivingRadio.DRIVE.equals(e.id)) meta.setExtras(gridChildren());
            out.add(new MediaItem.Builder().setMediaId(e.id).setMediaMetadata(meta.build()).build());
        }
        return out;
    }

    /** Whether the payload said this item shows a picture. */
    static boolean isVideo(MediaItem item) {
        return item != null && item.mediaMetadata.extras != null && item.mediaMetadata.extras.getBoolean(EXTRA_VIDEO, false);
    }

    /** On a song asked for with Next that the screen has not started: music, though its length is not known yet. */
    static final String EXTRA_COMING_SONG = "comingSong";

    /** On a screen's item when it has not said where it is, or how loud: its player's position and volume are then no reading. */
    static final String EXTRA_PLACE_UNREAD = "placeUnread", EXTRA_VOLUME_UNREAD = "volumeUnread";
    /** Such an item's length, for our own pages: its player gives none, or the system's card would count on from 0:00. */
    static final String EXTRA_UNPLACED_LENGTH_MS = "unplacedLengthMs";

    /** The current item's length to show, the player's own or that of an item whose place is not read. */
    static long lengthMs(MediaItem item, long playerDurationMs) {
        return playerDurationMs > 0 || !placeUnread(item) ? playerDurationMs
                : item.mediaMetadata.extras.getLong(EXTRA_UNPLACED_LENGTH_MS, playerDurationMs);
    }

    static boolean placeUnread(MediaItem item) { return says(item, EXTRA_PLACE_UNREAD); }
    static boolean volumeUnread(MediaItem item) { return says(item, EXTRA_VOLUME_UNREAD); }

    private static boolean says(MediaItem item, String extra) {
        return item != null && item.mediaMetadata.extras != null && item.mediaMetadata.extras.getBoolean(extra, false);
    }

    static boolean isComingSong(MediaItem item) {
        return item != null && item.mediaMetadata.extras != null && item.mediaMetadata.extras.getBoolean(EXTRA_COMING_SONG, false);
    }

    /** Home's text kind for this item ("scripture", "talk", "poem", "hymn"), or "". */
    static String textKind(MediaItem item) {
        if (item == null || item.mediaMetadata.extras == null) return "";
        return TextFields.kind(item.mediaMetadata.extras.getString(TextFields.EXTRA_TEXT));
    }

    /** When home last heard this item's resume position (epoch ms), 0 when not known. */
    static long lastPlayedAtMs(MediaItem item) {
        if (item == null || item.mediaMetadata.extras == null) return 0;
        return Math.max(0, item.mediaMetadata.extras.getLong(EXTRA_LAST_PLAYED_AT, 0));
    }

    /** Whether this item is spoken with a picture (a talk): it is never {@link #isVideo}. */
    static boolean hasPicture(MediaItem item) {
        return item != null && item.mediaMetadata.extras != null && item.mediaMetadata.extras.getBoolean(TextFields.EXTRA_PICTURE, false);
    }

    /** Whether the payload called this item long-form by its kind (a book's part, a talk, a lecture). */
    static boolean longFormKind(MediaItem item) {
        return item != null && item.mediaMetadata.extras != null && item.mediaMetadata.extras.getBoolean(EXTRA_LONG_FORM, false);
    }

    /** The series line of an episode (its place in its series), or null for anything else. */
    static SeriesLine series(MediaItem item) {
        return item == null ? null : series(item.mediaMetadata);
    }

    static SeriesLine series(MediaMetadata meta) {
        if (meta == null || meta.extras == null) return null;
        return SeriesLine.parse(meta.extras.getString(SeriesLine.EXTRA));
    }

    /** An episode's show and season, as its item carries them (ShowContext.EXTRA); NONE for anything else. */
    static ShowContext context(MediaItem item) {
        if (item == null || item.mediaMetadata.extras == null) return ShowContext.NONE;
        return ShowContext.decode(item.mediaMetadata.extras.getString(ShowContext.EXTRA));
    }

    /**
     * What home said the item is, as its item carries it (MediaFacts.EXTRA); NONE when it said nothing.
     * Reads the text each time: ask once per bind and keep the answer.
     */
    static MediaFacts media(MediaItem item) {
        if (item == null || item.mediaMetadata.extras == null) return MediaFacts.NONE;
        return MediaFacts.decode(item.mediaMetadata.extras.getString(MediaFacts.EXTRA));
    }

    /**
     * {@code own} (its address, session and words) with what home said of {@code listed}, where that is as sure
     * ({@link MediaFacts#learned}); {@code own} itself when it says nothing new.
     */
    static MediaItem withFactsOf(MediaItem own, MediaItem listed) {
        MediaFacts had = media(own), now = had.learned(media(listed));
        String facts = now.encode();
        Bundle extras = own.mediaMetadata.extras == null ? new Bundle() : new Bundle(own.mediaMetadata.extras);
        if (now == had || facts.equals(had.encode())) return own;
        extras.putString(MediaFacts.EXTRA, facts);
        return own.buildUpon().setMediaMetadata(own.mediaMetadata.buildUpon().setExtras(extras).build()).build();
    }

    static String listId(MediaItem item) {
        if (item == null || item.mediaMetadata.extras == null) return "";
        String id = item.mediaMetadata.extras.getString(EXTRA_LIST_ID);
        return id == null ? "" : id;
    }

    static long durationMs(MediaItem item, long playerDurationMs) {
        if (playerDurationMs > 0 || item == null || item.mediaMetadata.extras == null) return playerDurationMs;
        // A finite original can supply duration even if the encoded stream has no index.
        long declared = item.mediaMetadata.extras.getLong(EXTRA_DURATION_MS, 0);
        return declared > 0 ? declared : playerDurationMs;
    }

    /** The address the player opens: a stream request names its stream session {@code sessionId} (spec S4). Pure. */
    static String playUrl(TrackAnswer.Track t, String sessionId) {
        return t.streamRequest ? StreamSessions.urlFor(t.url, sessionId) : t.url;
    }

    /** As {@link #extrasOf(TrackAnswer.Track)}, plus a stream request's session and its request. Pure. */
    static java.util.Map<String, Object> extrasOf(TrackAnswer.Track t, String sessionId) {
        java.util.Map<String, Object> x = extrasOf(t);
        if (t.streamRequest) {
            x.put(StreamSessions.EXTRA, sessionId);
            x.put(StreamSessions.EXTRA_REQUEST, t.url);
        }
        if (!t.qualityRequest.isEmpty()) {
            x.put(EXTRA_QUALITY_REQUEST, t.qualityRequest);
            x.put(EXTRA_QUALITY_OPTIONS, String.join(",", t.qualityOptions));
            x.put(EXTRA_ANSWER_URL, t.url);
            x.put(EXTRA_ANSWER_STREAM, t.streamRequest);
            String mime = VideoFields.mimeFor(t);
            if (mime != null) x.put(EXTRA_ANSWER_MIME, mime);
        }
        return x;
    }

    /** The quality the item plays at (ContextQuality's ids); absent is the answer's own address, "auto". */
    static final String EXTRA_QUALITY = "dayside.quality";
    /** A video's neutral quality request (QualityRequests), when it announced rungs. */
    static final String EXTRA_QUALITY_REQUEST = "dayside.qualityRequest";
    /** The quality ids it announced, comma separated. */
    static final String EXTRA_QUALITY_OPTIONS = "dayside.qualityOptions";
    /** The address the queue gave (without a stream session), its MIME, and whether it is a stream request: what "auto" plays. */
    static final String EXTRA_ANSWER_URL = "dayside.answerUrl";
    static final String EXTRA_ANSWER_MIME = "dayside.answerMime";
    static final String EXTRA_ANSWER_STREAM = "dayside.answerStream";

    /** The quality the item plays at ("auto" when it was never swapped). */
    static String quality(MediaItem item) {
        String q = item == null || item.mediaMetadata.extras == null ? null : item.mediaMetadata.extras.getString(EXTRA_QUALITY);
        return q == null || q.isEmpty() ? ContextQuality.AUTO : q;
    }

    /** The item can be asked for at a quality (a video that announced rungs). */
    static boolean hasQualities(MediaItem item) {
        return item != null && item.mediaMetadata.extras != null && !"".equals(item.mediaMetadata.extras.getString(EXTRA_QUALITY_REQUEST, ""));
    }

    /** The quality ids the item announced (empty when none). */
    static java.util.List<String> qualityOptions(MediaItem item) {
        String s = item == null || item.mediaMetadata.extras == null ? "" : item.mediaMetadata.extras.getString(EXTRA_QUALITY_OPTIONS, "");
        return s.isEmpty() ? java.util.Collections.<String>emptyList() : java.util.Arrays.asList(s.split(","));
    }

    /**
     * The same item at {@code quality} (QualityRequests.plan), at a new stream session when it streams by request;
     * null when it cannot be asked for at a quality. {@code format} is the option's ("hls", "dash"), or null.
     */
    static MediaItem atQuality(MediaItem item, String quality, String format) {
        if (!hasQualities(item)) return null;
        Bundle x = item.mediaMetadata.extras;
        QualityRequests.Plan plan = QualityRequests.plan(x.getString(EXTRA_ANSWER_URL, ""), x.getBoolean(EXTRA_ANSWER_STREAM, false),
                x.getString(EXTRA_ANSWER_MIME), x.getString(EXTRA_QUALITY_REQUEST, ""), quality, format, StreamSessions.newId());
        if (plan == null) return null;
        String q = ContextQuality.qualityId(quality);
        Bundle extras = new Bundle(x);
        extras.putString(EXTRA_QUALITY, q);
        if (plan.session != null) {
            extras.putString(StreamSessions.EXTRA, plan.session);
            extras.putString(StreamSessions.EXTRA_REQUEST, plan.request);
        } else {
            extras.remove(StreamSessions.EXTRA);
            extras.remove(StreamSessions.EXTRA_REQUEST);
        }
        String key = TalkStage.cacheKey(KeepStore.playKey(item.mediaId), false);
        // Each quality is its own stream: never one cache entry for two.
        MediaItem.Builder b = item.buildUpon().setUri(plan.url).setMimeType(QualityRequests.orFromUrl(plan.mime, plan.url))
                .setCustomCacheKey(ContextQuality.AUTO.equals(q) ? key : key + "@" + q)
                .setMediaMetadata(item.mediaMetadata.buildUpon().setExtras(extras).build());
        return b.build();
    }

    /** The item's stream session (spec S4), or "" when it names none. */
    static String streamSession(MediaItem item) {
        if (item == null || item.mediaMetadata.extras == null) return "";
        String id = item.mediaMetadata.extras.getString(StreamSessions.EXTRA);
        return id == null ? "" : id;
    }

    /**
     * The same item naming a new stream session, so the player builds a new source and home mints a fresh
     * stream (after the old session was released, spec S4); null when the item names no session.
     */
    static MediaItem withFreshStreamSession(MediaItem item) {
        if (streamSession(item).isEmpty()) return null;
        String request = item.mediaMetadata.extras.getString(StreamSessions.EXTRA_REQUEST);
        if (request == null || request.isEmpty()) return null;
        String id = StreamSessions.newId();
        Bundle extras = new Bundle(item.mediaMetadata.extras);
        extras.putString(StreamSessions.EXTRA, id);
        return item.buildUpon().setUri(StreamSessions.urlFor(request, id))
                .setMediaMetadata(item.mediaMetadata.buildUpon().setExtras(extras).build()).build();
    }

    /** A track's metadata extras (String, Long or Boolean values), in the order they are put. Pure. */
    static java.util.Map<String, Object> extrasOf(TrackAnswer.Track t) {
        java.util.Map<String, Object> x = new java.util.LinkedHashMap<>();
        x.put(EXTRA_LIST_ID, t.listId);
        if (t.durationMs > 0) x.put(EXTRA_DURATION_MS, t.durationMs);
        if (t.longForm) x.put(EXTRA_LONG_FORM, true);
        if (t.video) x.put(EXTRA_VIDEO, true);
        if (!t.textKind.isEmpty()) x.put(TextFields.EXTRA_TEXT, t.textKind);
        if (!t.recording.isEmpty()) x.put(EXTRA_RECORDING, t.recording);
        if (t.picture) x.put(TextFields.EXTRA_PICTURE, true);
        if (t.lastPlayedAtMs > 0) x.put(EXTRA_LAST_PLAYED_AT, t.lastPlayedAtMs);
        // An episode's place in its series: every surface's series line (spec S6).
        if (!t.series.isEmpty()) x.put(SeriesLine.EXTRA, t.series);
        // Its show and season: Now playing's chips open them.
        if (!t.context.isEmpty()) x.put(ShowContext.EXTRA, t.context);
        // Home's words, relations and picture shape.
        if (!t.media.isEmpty()) x.put(MediaFacts.EXTRA, t.media);
        return x;
    }

    static List<MediaItem> tracks(List<TrackAnswer.Track> tracks) {
        List<MediaItem> out = new ArrayList<>();
        for (TrackAnswer.Track t : tracks) {
            Bundle extras = new Bundle();
            String sessionId = StreamSessions.newId();
            for (java.util.Map.Entry<String, Object> e : extrasOf(t, sessionId).entrySet()) {
                Object v = e.getValue();
                if (v instanceof String) extras.putString(e.getKey(), (String) v);
                else if (v instanceof Long) extras.putLong(e.getKey(), (Long) v);
                else if (v instanceof Boolean) extras.putBoolean(e.getKey(), (Boolean) v);
            }
            MediaMetadata.Builder meta = new MediaMetadata.Builder()
                    .setTitle(t.title)
                    .setIsBrowsable(false)
                    .setIsPlayable(true)
                    .setExtras(extras);
            // A car's now-playing card shows the display subtitle, not the artist field:
            // set both, as the browse rows do. The album is the description line.
            if (!t.artist.isEmpty()) meta.setArtist(t.artist).setSubtitle(t.artist);
            else if (!t.album.isEmpty()) meta.setSubtitle(t.album);
            // A video's artist is always the item's own, empty if none: Media3 fills a field the item
            // leaves unset from the file's tags, and a film's file names its cast there (phone 387).
            if (t.video && t.artist.isEmpty()) meta.setArtist("");
            if (!t.album.isEmpty()) meta.setAlbumTitle(t.album).setDescription(t.album);
            if (t.artUrl != null) meta.setArtworkUri(Uri.parse(t.artUrl));
            // The media id is the content id: it is what progress reports are keyed by.
            // The cache key is the content id, not the URL (whose session may differ): a track
            // kept on this phone is found in the download cache however it was resolved.
            // A talk's mp4 has a key of its own (TalkStage.cacheKey): its rendition, what Keep downloads, keeps the content id's.
            MediaItem.Builder item = new MediaItem.Builder().setMediaId(t.id).setUri(playUrl(t, sessionId)).setCustomCacheKey(TalkStage.cacheKey(KeepStore.playKey(t.id), t.picture))
                    .setMediaMetadata(meta.build());
            // Plex HLS has no extension on its URL: the player needs to be told. With no MIME given, a stream
            // address says its own (a rung, Audio only, a transcode): never progressive (phone 361).
            String mime = QualityRequests.orFromUrl(VideoFields.mimeFor(t), t.url);
            if (mime != null) item.setMimeType(mime);
            out.add(item.build());
        }
        return out;
    }
}
