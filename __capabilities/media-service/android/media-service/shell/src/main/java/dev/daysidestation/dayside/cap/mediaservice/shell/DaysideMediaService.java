package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.SeriesLine;

import dev.daysidestation.dayside.shellkit.AndroidPackageFacts;

import android.app.PendingIntent;
import android.content.Intent;
import android.graphics.Bitmap;
import android.net.Uri;
import android.util.Log;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import java.util.List;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.ForwardingPlayer;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.Timeline;
import androidx.media3.exoplayer.ExoPlayer;
import dev.daysidestation.dayside.shellkit.DrivingRadioSettings;
import androidx.media3.session.MediaLibraryService;
import androidx.media3.session.MediaSession;

import dev.daysidestation.dayside.shellkit.ShellStart;
import dev.daysidestation.dayside.shellkit.SurfaceCache;
import dev.daysidestation.dayside.shellkit.PlaylistWidgetState;
import dev.daysidestation.dayside.shellkit.PlaylistArtwork;
import dev.daysidestation.dayside.shellkit.PlaylistWidgetState.Phase;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The installed half of native playback. Android creates it by class name when a
 * car, the system's media controls or a headset button binds it, which can happen in
 * a process with no payload. It owns only what Media3 needs in the installed package
 * (the player, the session, the media notification, the foreground state) and asks
 * the payload for everything else through PayloadMedia.
 *
 * Rule for editing this file: host, do not decide. What may be browsed, what an id
 * plays and when progress is reported are the payload's; who may connect is
 * ControllerPolicy's.
 *
 * Cold start: onCreate asks for the shell service, which loads the payload. Android
 * may refuse that from the background; the callbacks then answer with their fallback
 * (LibraryCallback) and nothing here throws.
 */
public class DaysideMediaService extends MediaLibraryService {
    private static final String TAG = "Dayside-Media";

    // The non-exported start service and this Media3 service share the app process and main looper.
    private static DaysideMediaService current;
    static {
        dev.daysidestation.dayside.api.MediaPartition.onChange(() -> {
            DaysideMediaService service = current;
            if (service == null) return;
            if (service.player != null) {
                service.player.stop();
                service.player.clearMediaItems();
            }
            service.stopSelf();
        });
    }

    private ExoPlayer player;
    private PayloadMedia media;
    private PlayStart.Attempt shortcutOwner;
    private String displayedPlaylist;
    private PlayStart.Attempt artworkOwner;
    private Uri artworkUri;
    private MediaLibrarySession session;
    private LibraryCallback callback;
    private LongFormPolicy longFormPolicy;
    /** The quality each video plays at, from home's settings layer (ContextQuality). Main thread. */
    private ContextQuality quality;
    /** Whether delivery keeps up with the video playing (DeliveryWatch), for home's automatic step. Main thread. */
    private final DeliveryWatch delivery = new DeliveryWatch();
    /** A step ask is on its way: one at a time. Main thread. */
    private boolean stepAsking;
    private final Runnable deliveryTick = new Runnable() {
        @Override public void run() {
            watchDelivery();
            if (current == DaysideMediaService.this) widgetUpdates.postDelayed(this, DeliveryWatch.SAMPLE_EVERY_MS);
        }
    };
    /** The session's start step backs from home's place, so a pause before one is not stepped back again (ResumeStepBack). */
    final ResumeStepBack.Ledger stepBacks = new ResumeStepBack.Ledger();
    /** The queue in regions (QueueController): the one writer of the player's list. */
    private QueueController queue;
    private volatile float levelVolume = 1f, fadeVolume = 1f, crossfadeGain = 1f;
    private CrossfadeEngine crossfade;
    private final java.util.Map<String, Float> levels = new java.util.concurrent.ConcurrentHashMap<>();

    private void applyVolume() {
        // Loudness level x the sleep timer's fade x the crossfade's (or a skip's) ramp.
        if (player != null) player.setVolume(levelVolume * fadeVolume * crossfadeGain);
        // A share's HD file presenting in the main player's place (SeamlessUpgrade) plays at the same level.
        Player presenting = seamless == null ? null : seamless.presenter();
        if (presenting != null) presenting.setVolume(levelVolume * fadeVolume * crossfadeGain);
    }

    /** A share's seamless move to its HD file (SeamlessUpgrade); null before the player is made. */
    private SeamlessUpgrade seamless;

    /** The level for this item from its Plex gain (track levels route), kept per item. */
    // ── chapters (ops:docs/superpowers/specs/2026-11-26-phone-audiobook-chapters.md §4.5) ──

    private volatile Chapters chapters = Chapters.NONE;
    private volatile String chaptersFor = "";
    private int publishedChapter = -1;
    private Player sessionPlayerRef;
    private final java.util.List<Player.Listener> sessionListeners = new java.util.concurrent.CopyOnWriteArrayList<>();
    private final Runnable chapterTick = this::chapterTick;

    /** A long item's chapters, asked of the payload (home, else the kept copy); none for music. */
    private void loadChapters(MediaItem item) {
        widgetUpdates.removeCallbacks(chapterTick);
        boolean had = !chapters.isEmpty();
        chapters = Chapters.NONE;
        chaptersFor = "";
        publishedChapter = -1;
        if (had) emitMetadata();
        String id = item == null ? null : item.mediaId;
        ExecutorService pool = io;
        if (id == null || id.indexOf(':') <= 0 || pool == null) return;
        long fileMs = NodeItems.durationMs(item, androidx.media3.common.C.TIME_UNSET);
        if (fileMs > 0 && fileMs < 20 * 60_000L) return;
        pool.execute(() -> {
            Chapters found;
            try {
                found = Chapters.parse(new org.json.JSONObject(media.trackChapters(id, 8000)), Math.max(0, fileMs));
            } catch (Exception none) { found = Chapters.NONE; }
            Chapters got = found;
            widgetUpdates.post(() -> {
                MediaItem now = player == null ? null : player.getCurrentMediaItem();
                if (now == null || !id.equals(now.mediaId) || got.isEmpty()) return;
                chapters = got;
                chaptersFor = id;
                Log.i(TAG, "chapters: " + got.count() + " for the current item");
                chapterTick();
            });
        });
    }

    /** Re-publishes the subtitle when the position crosses into another chapter. */
    private void chapterTick() {
        Chapters c = chapters;
        if (c.isEmpty() || player == null) return;
        int i = c.indexAt(player.getCurrentPosition());
        if (i != publishedChapter) { publishedChapter = i; emitMetadata(); announceCommands(); }
        widgetUpdates.postDelayed(chapterTick, 2000);
    }

    /** The session player's commands as last announced to the session's listeners. */
    private Player.Commands announcedCommands;
    private final android.os.Handler commandsAnnouncer = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable announceCommands = this::announceCommands;

    /**
     * Tells the session's listeners (and through them every controller) the session player's
     * commands. Run after each item, timeline or state change, always: the wrapped player's own
     * commands event reaches the session unfiltered, so ours is repeated as the last word.
     */
    private void announceCommands() {
        Player sp = sessionPlayerRef;
        if (sp == null) return;
        Player.Commands now = sp.getAvailableCommands();
        if (!now.equals(announcedCommands)) {
            Log.i(TAG, "session commands: track skips " + (now.contains(Player.COMMAND_SEEK_TO_NEXT) ? "on" : "off"));
        }
        announcedCommands = now;
        Player.Events events = new Player.Events(new androidx.media3.common.FlagSet.Builder().add(Player.EVENT_AVAILABLE_COMMANDS_CHANGED).build());
        for (Player.Listener l : sessionListeners) {
            l.onAvailableCommandsChanged(now);
            l.onEvents(sp, events);
        }
    }

    private void emitMetadata() {
        Player sp = sessionPlayerRef;
        if (sp == null) return;
        MediaMetadata m = sp.getMediaMetadata();
        Player.Events events = new Player.Events(new androidx.media3.common.FlagSet.Builder().add(Player.EVENT_MEDIA_METADATA_CHANGED).build());
        for (Player.Listener l : sessionListeners) {
            l.onMediaMetadataChanged(m);
            l.onEvents(sp, events);
        }
    }

    /**
     * The loudness level for the current item. Asked ahead for the next item at every
     * transition (prefetch), so a new track starts at its own level rather than at full
     * volume and then dropping. An item not known yet keeps the level that is playing
     * until its answer comes (closer than 100 %), and full volume when there is none.
     */
    private void level(MediaItem item) {
        String id = item == null ? null : item.mediaId;
        // A talk's level is not asked (its mp4 or its sound alone): full volume, as for an item with none.
        if (id == null || id.indexOf(':') <= 0 || !Chrome.asksLevel(NodeItems.hasPicture(item), NodeItems.textKind(item))) {
            levelVolume = 1f; applyVolume(); return;
        }
        Float known = levels.get(id);
        if (known != null) { levelVolume = known; applyVolume(); return; }
        fetchLevel(id, true);
    }

    /**
     * The window ahead, prepared now (Preloader): the next items' covers, the start of their
     * sound (whole songs), and their loudness levels, so Next and a natural change need no
     * round trip. Recomputed at every change of item, queue, shuffle or repeat; what fell out
     * of the window is cancelled.
     */
    private void prefetchNext() {
        ExoPlayer p = player;
        if (p == null || preloader == null) return;
        preSwapNext(p);
        preloader.plan(p, this::prefetchNext);
        // Levels for the tracks ahead (one small ask each, remembered per item).
        if (p.getCurrentMediaItemIndex() < 0) return;
        for (int next : PreloadPlan.order(p.getCurrentMediaItemIndex(), Preloader.nextOf(p),
                Math.max(1, preloader.limits().musicCount), p.getMediaItemCount())) {
            MediaItem item = p.getMediaItemAt(next);
            if (item.mediaId != null && item.mediaId.indexOf(':') > 0 && !levels.containsKey(item.mediaId)
                    && Chrome.asksLevel(NodeItems.hasPicture(item), NodeItems.textKind(item))) fetchLevel(item.mediaId, false);
        }
    }

    /** The queue's preloader (one per process; the screen remote uses its covers). */
    private Preloader preloader;
    /** Hit or miss and tap to sound, per transition (PreloadMeter). Main thread. */
    private final PreloadMeter meter = new PreloadMeter();

    private final java.util.Set<String> levelsAsked = java.util.concurrent.ConcurrentHashMap.newKeySet();

    private void fetchLevel(String id, boolean current) {
        ExecutorService pool = io;
        if (pool == null || !levelsAsked.add(id)) return;
        try {
            pool.execute(() -> {
                float v = 1f;
                try {
                    org.json.JSONObject reply = new org.json.JSONObject(media.trackLevels(id, TrackDetail.WAVE_SAMPLES, 5000));
                    org.json.JSONObject q = reply.optJSONObject("levels") == null ? null : reply.optJSONObject("levels").optJSONObject("quality");
                    if (q != null && q.has("gainDb")) v = LongForm.levelFor(q.optDouble("gainDb", Double.NaN));
                } catch (Exception unknown) { /* no analysis: full volume */ }
                float level = v;
                levels.put(id, level);
                levelsAsked.remove(id);
                new android.os.Handler(android.os.Looper.getMainLooper()).post(() -> {
                    MediaItem now = player == null ? null : player.getCurrentMediaItem();
                    if (now != null && id.equals(now.mediaId)) {
                        levelVolume = level;
                        applyVolume();
                        Log.i(TAG, "loudness level " + Math.round(level * 100) + "%" + (current ? "" : " (asked ahead)"));
                    }
                });
            });
        } catch (RuntimeException stopping) {
            levelsAsked.remove(id);
        }
    }
    /** Now playing has a talk's picture on a surface (TalkStage.ACTION_PICTURE). Main thread. */
    private boolean pictureWanted;
    /** The talk whose picture could not be decoded: its track stays off and its sound plays on (recoverTalkPicture). */
    private String pictureFailedFor = "";
    /** The item the last transition arrived at (TalkStage.isSwap). Main thread. */
    private String transitionedFrom = "";
    /** A talk is being swapped to its picture: the playlist change it makes is not a new queue. Main thread. */
    private boolean swapping;

    /**
     * The player's video track (TalkStage.serviceTrackOn): off for a talk unless its picture is wanted,
     * on for every other item. Set only when it differs; logged on every change. Main thread.
     */
    private void applyVideoTrack(String why) {
        ExoPlayer p = player;
        if (p == null) return;
        MediaItem item = p.getCurrentMediaItem();
        boolean talk = item != null && (NodeItems.hasPicture(item) || TalkStage.TALK.equals(NodeItems.textKind(item)));
        String id = item == null ? "" : item.mediaId;
        if (!pictureFailedFor.isEmpty() && !pictureFailedFor.equals(id)) pictureFailedFor = "";
        boolean on = TalkStage.serviceTrackOn(talk, pictureWanted, !pictureFailedFor.isEmpty());
        androidx.media3.common.TrackSelectionParameters now = p.getTrackSelectionParameters();
        if (now.disabledTrackTypes.contains(C.TRACK_TYPE_VIDEO) != on) return;
        p.setTrackSelectionParameters(now.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_VIDEO, !on).build());
        Log.i(TAG, "video track " + (on ? "on" : "off") + " (" + why + (talk ? ", a talk" : "") + ")");
    }

    /**
     * Show picture over a talk's sound alone (its rendition, a kept copy's too): the same item as its mp4, swapped in
     * place in the queue (QueueController.replaceNow) at the place it was, so the queue stays as it is. The mp4's
     * address is the rendition's without {@code stream=audio} (TalkStage.pictureUrl), its cache key its own. Returns
     * "" when swapped, else why not. Main thread.
     */
    static String showTalkPicture(String mediaId) {
        DaysideMediaService service = current;
        if (service == null || service.player == null || service.queue == null) return "no-service";
        return service.swapToPicture(mediaId);
    }

    private String swapToPicture(String mediaId) {
        ExoPlayer m = player;
        MediaItem cur = m.getCurrentMediaItem();
        if (cur == null || mediaId == null || !mediaId.equals(cur.mediaId)) return "moved";
        if (NodeItems.hasPicture(cur)) return "already";
        if (seamless != null && seamless.busy()) return "busy";
        MediaItem.LocalConfiguration lc = cur.localConfiguration;
        String mp4 = lc == null ? "" : TalkStage.pictureUrl(lc.uri.toString());
        if (mp4.isEmpty()) return "no-rendition";
        android.os.Bundle extras = cur.mediaMetadata.extras == null ? new android.os.Bundle() : new android.os.Bundle(cur.mediaMetadata.extras);
        extras.putBoolean(TextFields.EXTRA_PICTURE, true);
        MediaItem item = cur.buildUpon().setUri(Uri.parse(mp4)).setMimeType(androidx.media3.common.MimeTypes.VIDEO_MP4)
                .setCustomCacheKey(TalkStage.cacheKey(KeepStore.playKey(mediaId), true))
                .setMediaMetadata(cur.mediaMetadata.buildUpon().setExtras(extras).build())
                .build();
        long at = Math.max(0, m.getCurrentPosition());
        boolean swapped;
        swapping = true;
        try { swapped = queue.replaceNow(item, at); } finally { swapping = false; }
        if (!swapped) return "moved";
        Log.i(TAG, "talk: the sound alone swapped for its picture at " + at / 1000 + " s");
        return "";
    }

    /** This phone's quality policy for the item playing (Now playing reads its answer and pick), or null. Main thread. */
    static ContextQuality qualityNow() {
        DaysideMediaService service = current;
        return service == null ? null : service.quality;
    }

    /**
     * The quality policy's view of a video that can be asked for at a quality; null for anything else (its quality
     * is the answer's own). Keyed as the speed policy keys a video ("video:" + its collection).
     */
    private static ContextSpeed.Item qualityItem(MediaItem m) {
        if (m == null || !NodeItems.hasQualities(m) || NowPlayingActivity.isRequest(m.mediaId)) return null;
        CharSequence album = m.mediaMetadata.albumTitle;
        String key = LongForm.speedKey(NodeItems.listId(m), album == null ? null : album.toString());
        return new ContextSpeed.Item(m.mediaId, NodeItems.listId(m), key.isEmpty() ? "" : "video:" + key,
                NodeItems.longFormKind(m), true);
    }

    /**
     * Plays the current video at {@code q} from {@code at} (ContextQuality.Swap): the same item at its quality
     * request, swapped in place (QueueController.replaceNow) as a talk's picture is. Its old stream session is
     * released; the new one is the ledger's. Not while a share's HD file is taking over. Main thread.
     */
    private void swapQuality(String q, long at) {
        ExoPlayer p = player;
        MediaItem cur = p == null ? null : p.getCurrentMediaItem();
        if (cur == null || queue == null || (seamless != null && seamless.busy())) return;
        ContextQuality.Answer a = quality == null ? null : quality.answer();
        MediaItem item = NodeItems.atQuality(cur, q, a == null ? null : a.formats.get(q));
        if (item == null) return;
        String old = NodeItems.streamSession(cur);
        boolean swapped;
        swapping = true;
        try { swapped = queue.replaceNow(item, at); } finally { swapping = false; }
        if (!swapped) return;
        if (!old.isEmpty()) releaseStreams(java.util.Collections.singletonList(new StreamSessions.Released(cur.mediaId, old)), false);
        streamSessions.observe(item.mediaId, NodeItems.streamSession(item));
        Log.i(TAG, "quality: " + q + " at " + at / 1000 + " s");
    }

    /**
     * Every {@link DeliveryWatch#SAMPLE_EVERY_MS} while a video that can change quality plays: a sample of the buffer
     * ahead, and when the watch says so, an ask for home's step (autoAdjust down or both; a step back up only after a
     * step down, under both). Main thread.
     */
    private void watchDelivery() {
        ExoPlayer p = player;
        ContextQuality q = quality;
        MediaItem item = p == null ? null : p.getCurrentMediaItem();
        if (q == null || item == null || !NodeItems.hasQualities(item) || VideoFields.audioOnly(NodeItems.quality(item))) return;
        long now = SystemClock.elapsedRealtime();
        delivery.sample(now, p.isPlaying(), p.getTotalBufferedDuration() / 1000.0, p.getBufferedPosition() / 1000.0);
        String mode = q.autoAdjust();
        if ("off".equals(mode) || stepAsking) return;
        boolean down = delivery.shouldAsk(now);
        boolean up = !down && "both".equals(mode) && q.steppedDown() && delivery.upAskDue(now);
        if (down || up) askStep(item, q, mode, now);
    }

    /** Asks home for one automatic step (op quality-step) off the main thread; a step applies if the item still plays. */
    private void askStep(MediaItem item, ContextQuality q, String mode, long now) {
        androidx.media3.common.VideoSize size = player.getVideoSize();
        final String from = QualityBadge.delivered(NodeItems.quality(item), size.width, size.height);
        if (from.isEmpty() || ContextQuality.AUDIO.equals(from)) return;
        final org.json.JSONObject evidence = delivery.body(now);
        final String resolved = q.decided(), id = item.mediaId;
        final java.util.List<Long> steps = q.stepsAt();
        ExecutorService work = speedWork;
        if (work == null) return;
        stepAsking = true;
        try {
            work.execute(() -> {
                org.json.JSONObject answer = null;
                try { answer = new org.json.JSONObject(media.qualityStep(id, mode, resolved, from, evidence, steps, PayloadSettings.WAIT_MS)); }
                catch (Exception noAnswer) { /* hold: the next ask tries again */ }
                final org.json.JSONObject a = answer;
                widgetUpdates.post(() -> {
                    stepAsking = false;
                    MediaItem now2 = player == null ? null : player.getCurrentMediaItem();
                    if (a == null || !a.optBoolean("ok", false) || now2 == null || !id.equals(now2.mediaId)) return;
                    if (!"step".equals(a.optString("action"))) {
                        Log.i(TAG, "quality: home holds at " + from + " (" + a.optString("reason") + ")");
                        return;
                    }
                    Log.i(TAG, "quality: home steps " + a.optString("direction") + " " + from + " -> " + a.optString("to") + " (" + a.optString("reason") + ")");
                    q.autoStep(a.optString("to"), a.optString("direction"), SystemClock.elapsedRealtime(), from);
                });
            });
        } catch (java.util.concurrent.RejectedExecutionException stopping) {
            stepAsking = false;
        }
    }

    /**
     * The next video starts at its collection's cached quality: swapped in the queue ahead of time, so it usually
     * needs no swap when it starts. Home's answer still follows at its start. Main thread.
     */
    private void preSwapNext(ExoPlayer p) {
        if (quality == null || queue == null || p.getCurrentMediaItemIndex() < 0) return;
        int next = p.getNextMediaItemIndex();
        if (next == C.INDEX_UNSET) return;
        MediaItem item = p.getMediaItemAt(next);
        ContextSpeed.Item it = qualityItem(item);
        if (it == null) return;
        String want = quality.cachedFor(it);
        if (want.equals(NodeItems.quality(item))) return;
        MediaItem swapped = NodeItems.atQuality(item, want, null);
        if (swapped == null) return;
        swapping = true;
        try { queue.replaceAt(next, swapped); } finally { swapping = false; }
    }

    /**
     * A talk's picture could not be decoded (Now playing saw the decoder error while it showed): the service gives the
     * picture up for that item (its video track off) and prepares again, so the sound plays on from where it was.
     * Once per item; false when it is not the item playing, not a picture, or already given up. Main thread.
     */
    static boolean recoverTalkPicture(String mediaId) {
        DaysideMediaService service = current;
        return service != null && service.recoverPicture(mediaId);
    }

    private boolean recoverPicture(String mediaId) {
        ExoPlayer p = player;
        MediaItem cur = p == null ? null : p.getCurrentMediaItem();
        if (cur == null || mediaId == null || !mediaId.equals(cur.mediaId) || !NodeItems.hasPicture(cur)
                || mediaId.equals(pictureFailedFor)) return false;
        pictureFailedFor = mediaId;
        applyVideoTrack("picture-failed");
        p.prepare();
        Log.w(TAG, "talk: the picture failed; the sound plays on");
        return true;
    }

    /** Try again on a talk's failed picture: its video track may come back (when Now playing wants it). Main thread. */
    static void retryTalkPicture(String mediaId) {
        DaysideMediaService service = current;
        if (service == null || mediaId == null || !mediaId.equals(service.pictureFailedFor)) return;
        service.pictureFailedFor = "";
        service.applyVideoTrack("picture-retry");
    }

    /** The layout the car was last given; null before the first. */
    private Boolean carLongForm;
    private PlaybackEvents events;
    private ExecutorService io;
    /** ContextSpeed's own single thread (LongFormPolicy): home's speed answers and choices, in order. */
    private ExecutorService speedWork;

    /**
     * An item of a YouTube playlist share has been reached: ask home to play it, which creates its job and the next item's
     * (the queue's media route is read-only and 404s until a job is ready). Fire and forget; the player's own retries and the
     * item frame cover the wait.
     */
    private void warmPlaylistItem(MediaItem item) {
        final String content = ItemStartingFrame.contentIdOf(item == null ? "" : item.mediaId);
        final ExecutorService pool = io;
        if (content.isEmpty() || pool == null) return;
        try {
            pool.execute(() -> { try { media.shareItemPlay(content, 8000); } catch (Exception home) { /* the retries cover it */ } });
        } catch (RuntimeException closing) { /* stopping */ }
    }
    private DrivingRadio radio;
    private android.content.SharedPreferences radioPrefs;

    // ── play through, or stop after this (Autoplay, phone 389) ──
    private android.content.SharedPreferences autoplayPrefs;
    private boolean sleepEndOfItem, autoplayOn = true;
    /** A choice changed on Now playing: the item playing now takes it at once. */
    private final android.content.SharedPreferences.OnSharedPreferenceChangeListener autoplayChanged = (p, key) -> applyPauseAtEnd("choice");
    private final Player.Listener autoplayWatch = new Player.Listener() {
        @Override public void onMediaItemTransition(MediaItem item, int reason) { applyPauseAtEnd("item"); }
        @Override public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
            if (playWhenReady || reason != Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM || autoplayOn) return;
            // Stopped on the item's last frame; the queue did not move.
            MediaItem now = player == null ? null : player.getCurrentMediaItem();
            try {
                dev.daysidestation.dayside.shellkit.UiTelemetry.event(DaysideMediaService.this, "Media", "media.ended",
                        new org.json.JSONObject().put("advanced", false).put("why", sleepEndOfItem ? "sleep" : "autoplay-off")
                                .put("scope", Autoplay.keyOf(now)));
            } catch (org.json.JSONException ignored) { }
        }
    };

    private void applyPauseAtEnd(String why) {
        if (player == null) return;
        MediaItem now = player.getCurrentMediaItem();
        autoplayOn = Autoplay.onFor(autoplayPrefs, now);
        boolean pause = Autoplay.pauseAtEnd(sleepEndOfItem, autoplayOn);
        if (player.getPauseAtEndOfMediaItems() != pause) {
            player.setPauseAtEndOfMediaItems(pause);
            Log.i(TAG, "autoplay: pause at end " + pause + " (" + why + ", scope " + Autoplay.keyOf(now) + ")");
        }
    }
    private final android.content.SharedPreferences.OnSharedPreferenceChangeListener driveChanged = (prefs, key) -> {
        if (session != null && DrivingRadioSettings.affectsDrive(key)) {
            cancelRadioHandoff();
            if (callback != null) callback.childrenChanged(session, DrivingRadio.DRIVE);
        }
    };
    /** A keep saved, ready or removed: browsers subscribed to the kept list and the root are told (R4). */
    private final java.util.function.Consumer<String> keptChanged = change -> {
        MediaLibrarySession s = session;
        LibraryCallback c = callback;
        if (s == null || c == null) return;
        for (String node : KeptChanges.nodes(change)) {
            try {
                c.childrenChanged(s, node);
                Log.i(TAG, "library: children changed " + node + " (" + change + ")");
            } catch (RuntimeException released) { /* the session is going */ }
        }
    };
    private final ExecutorService activitySender = Executors.newSingleThreadExecutor();
    private NativeActivityObserver activityObserver;
    private final Runnable activityTick = new Runnable() {
        @Override public void run() {
            if (current != DaysideMediaService.this) return;
            activityObserver.sample();
            widgetUpdates.postDelayed(this,5000);
        }
    };

    private final Handler widgetUpdates = new Handler(Looper.getMainLooper());
    private final Runnable widgetTick = this::publishPlaylistProgress;
    private int widgetTrackNumber;
    private long handoffGeneration;
    /** Skip or hold after a playback error (H2): see PlaybackRecovery. Main thread only. */
    private final PlaybackRecovery recovery = new PlaybackRecovery();
    /** A video's errors: repair waits, one software-decoder retry, bounded (VideoErrorLadder). */
    private final VideoErrorLadder videoLadder = new VideoErrorLadder(SystemClock::elapsedRealtime);
    /** The next retry prefers software decoders (set by a decoder error, cleared with the item). */
    private volatile boolean preferSoftwareDecoders;
    private final Runnable retryVideo = this::retryVideoNow;
    /** The stream sessions of the items played (spec S4), released when their item is left, ends or the player stops. */
    private final StreamSessions.Ledger streamSessions = new StreamSessions.Ledger();
    private MediaItem heldItem;
    private final Runnable retryHeld = this::retryHeld;

    /** A streamed item home could not serve: stay on it and prepare again with backoff. */
    private void holdForHome(MediaItem failed) {
        heldItem = failed;
        widgetUpdates.removeCallbacks(retryHeld);
        long wait = recovery.nextRetryMs();
        Log.i(TAG, (PlaybackRecovery.HOME_REFUSED.equals(PlaybackRecovery.statusNow()) ? "home refused the item" : "lost connection to home")
                + ": retrying in " + wait + " ms at " + player.getCurrentPosition() + " ms");
        widgetUpdates.postDelayed(retryHeld, wait);
    }

    /** Another network, or the same one again: a held item does not wait for its turn. */
    private final android.net.ConnectivityManager.NetworkCallback networkBack = new android.net.ConnectivityManager.NetworkCallback() {
        @Override public void onAvailable(android.net.Network network) {
            widgetUpdates.post(() -> {
                if (heldItem == null || player == null || player.getPlayerError() == null) return;
                widgetUpdates.removeCallbacks(retryHeld);
                widgetUpdates.postDelayed(retryHeld, 1500);
            });
        }
    };

    /** Prepares the held item again where it was; playWhenReady survives the error, so it plays on if it was playing. */
    private void retryHeld() {
        ExoPlayer p = player;
        MediaItem held = heldItem;
        if (current != this || p == null || held == null || p.getCurrentMediaItem() != held
                || p.getPlayerError() == null || (seamless != null && seamless.presenter() != null)) return;
        p.prepare();
    }

    /** The HTTP status behind an IO_BAD_HTTP_STATUS error, or -1. */
    /** The response headers of the HTTP error behind {@code error}, or null. */
    private static java.util.Map<String, java.util.List<String>> httpHeaders(PlaybackException error) {
        for (Throwable t = error.getCause(); t != null; t = t.getCause()) {
            if (t instanceof androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException) {
                return ((androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException) t).headerFields;
            }
        }
        return null;
    }

    /**
     * A video failed: wait for home to repair a refused source (the web player's "Fixing this video…"),
     * retry a stream or decoder error once or twice, then leave the plain error with Try again. The
     * player keeps its place through the retries.
     */
    private void onVideoError(MediaItem failed, PlaybackException error) {
        int status = httpStatus(error);
        VideoErrorLadder.Decision d = videoLadder.onError(error.errorCode, status, VideoErrorLadder.retryAfterMs(httpHeaders(error)));
        Log.w(TAG, "video error " + error.getErrorCodeName() + (status > 0 ? " (HTTP " + status + ")" : "") + " -> " + d.action
                + (d.check ? ", checking the file" : "") + (d.software ? ", software decoders" : ""));
        if (d.action == VideoErrorLadder.Action.GIVE_UP) return;   // the stage shows the error and Try again
        if (d.action == VideoErrorLadder.Action.REMINT) { remint(failed); return; }
        if (d.check) {
            final String id = failed.mediaId;
            io.execute(() -> {
                try { media.mediaSourceCheck(id, 8000); } catch (Exception cannot) { /* the wait goes on */ }
            });
        }
        if (d.software) preferSoftwareDecoders = true;
        widgetUpdates.removeCallbacks(retryVideo);
        widgetUpdates.postDelayed(retryVideo, d.delayMs);
    }

    /** Media3's reason a play-when-ready changed, as a word for player.play. */
    static String playReason(int reason) {
        switch (reason) {
            case Player.PLAY_WHEN_READY_CHANGE_REASON_USER_REQUEST: return "request";
            case Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_FOCUS_LOSS: return "audio-focus";
            case Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY: return "noisy";
            case Player.PLAY_WHEN_READY_CHANGE_REASON_REMOTE: return "remote";
            case Player.PLAY_WHEN_READY_CHANGE_REASON_END_OF_MEDIA_ITEM: return "end-of-item";
            default: return String.valueOf(reason);
        }
    }

    private void retryVideoNow() {
        MediaItem cur = player.getCurrentMediaItem();
        // A share's HD file presents in this player's place (SeamlessUpgrade): the stream is not retried under it.
        if (seamless != null && seamless.presenter() != null) return;
        if (cur == null || !PlaybackRecovery.videoPath(NodeItems.isVideo(cur), NodeItems.hasQualities(cur), NodeItems.quality(cur))
                || player.getPlayerError() == null) return;
        Log.i(TAG, "video: preparing again at " + player.getCurrentPosition() + " ms");
        // Prepared again as it was: a restored, paused item stays paused (phone 391: this play() started
        // Godzilla on its own, 17 s after the queue came back paused, once home had repaired its file).
        player.prepare();
        if (PlaySource.retryPlays(player.getPlayWhenReady())) { PlaySource.mark(PlaySource.RECOVERY); player.play(); }
    }

    /**
     * Releases stream sessions (spec S4): home ends each stream and answers 410 for it from now on. With
     * {@code refresh}, every released item still in the queue (not the one playing) takes a fresh session
     * in place, so a return to it builds a new source and home mints a new stream at once.
     */
    private void releaseStreams(java.util.List<StreamSessions.Released> released, boolean refresh) {
        if (released.isEmpty()) return;
        ExecutorService work = io;
        for (StreamSessions.Released r : released) {
            if (work == null) break;
            work.execute(() -> {
                try { media.streamRelease(r.sessionId, r.itemId, 5000); Log.i(TAG, "stream: released the session of " + r.itemId); }
                catch (Exception bestEffort) { /* the source's own timeout ends it */ }
            });
        }
        if (refresh) widgetUpdates.post(() -> refreshReleased(released));
    }

    /** Main thread: each released item still queued names a new stream session. */
    private void refreshReleased(java.util.List<StreamSessions.Released> released) {
        ExoPlayer p = player;
        if (current != this || p == null || queue == null) return;
        java.util.Set<String> gone = new java.util.HashSet<>();
        for (StreamSessions.Released r : released) gone.add(r.sessionId);
        int now = p.getCurrentMediaItemIndex();
        for (int i = 0; i < p.getMediaItemCount(); i++) {
            if (i == now) continue;
            MediaItem item = p.getMediaItemAt(i);
            if (!gone.contains(NodeItems.streamSession(item))) continue;
            MediaItem fresh = NodeItems.withFreshStreamSession(item);
            if (fresh == null) continue;
            swapping = true;
            try { queue.replaceAt(i, fresh); } finally { swapping = false; }
        }
    }

    /**
     * Home answered 410 for the item's stream session (released, spec S4): the item plays on from its place
     * with a new session, at once. Main thread.
     */
    private void remint(MediaItem failed) {
        MediaItem fresh = NodeItems.withFreshStreamSession(failed);
        if (fresh == null) return;
        widgetUpdates.post(() -> {
            ExoPlayer p = player;
            if (current != this || p == null || p.getCurrentMediaItem() != failed) return;
            long at = Math.max(0, p.getCurrentPosition());
            boolean swapped;
            swapping = true;
            try { swapped = queue.replaceNow(fresh, at); } finally { swapping = false; }
            if (!swapped) return;
            streamSessions.observe(fresh.mediaId, NodeItems.streamSession(fresh));
            Log.i(TAG, "stream: the session was released, asking again at " + at / 1000 + " s");
            if (p.getPlayerError() != null) p.prepare();
        });
    }

    private static int httpStatus(PlaybackException error) {
        for (Throwable t = error.getCause(); t != null; t = t.getCause()) {
            if (t instanceof androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException) {
                return ((androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException) t).responseCode;
            }
        }
        return -1;
    }
    private boolean playedQueue;

    @Override
    public void onCreate() {
        super.onCreate();
        ShellStart.ensure(this);
        dev.daysidestation.dayside.shellkit.LostCover.whenLost(STOP_WHEN_LOST);
        try { getSystemService(android.net.ConnectivityManager.class).registerDefaultNetworkCallback(networkBack); }
        catch (RuntimeException notWatched) { Log.w(TAG, "network not watched: a held item waits for its next try"); }
        // The notification's second line is the artist; for a chaptered book it leads with
        // the chapter ("Chapter 4 of 12 · The Return · Boethius"), as the session subtitle does.
        setMediaNotificationProvider(new androidx.media3.session.DefaultMediaNotificationProvider(this) {
            @Override protected CharSequence getNotificationContentText(MediaMetadata m) {
                CharSequence chapter = Chapters.notificationLine(m.subtitle, m.artist);
                return chapter != null ? chapter : super.getNotificationContentText(m);
            }
        });
        io = Executors.newFixedThreadPool(2, r -> {
            Thread t = new Thread(r, "Dayside-media-io");
            t.setDaemon(true);
            return t;
        });
        // The speed policy's own thread: home's answers and the listener's choices in the order made,
        // never queued behind (or reordered by) the shared io pool.
        speedWork = Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, "Dayside-media-speed");
            t.setDaemon(true);
            return t;
        });
        media = new PayloadMedia();
        radio = new DrivingRadio(new DrivingRadioSettings(this), media);

        // Audio focus and "headphones unplugged" are the player's: it pauses for a call,
        // ducks for a prompt and stops when the output goes away. The wake mode holds the
        // CPU and the network while playing with the screen off.
        // A playlist item's media request is held until its job is ready (PlaylistItemGate): only those addresses pass through it.
        final PlaylistItemGate playlistGate = new PlaylistItemGate(new PlaylistItemGate.Ops() {
            @Override public String play(String contentId) throws Exception { return media.shareItemPlay(contentId, 8000); }
            @Override public String status(String playlistId, String held) throws Exception { return media.shareStatus(playlistId, held, 6000); }
        }, android.os.SystemClock::elapsedRealtime, Thread::sleep);
        androidx.media3.datasource.DataSource.Factory source = new androidx.media3.datasource.ResolvingDataSource.Factory(playbackSource(), spec -> {
            java.net.URI uri;
            try { uri = java.net.URI.create(spec.uri.toString()); } catch (IllegalArgumentException odd) { return spec; }
            if (!PlaylistItemGate.isItemMedia(uri)) return spec;
            java.net.URI open = playlistGate.resolve(uri);
            return open.equals(uri) ? spec : spec.withUri(android.net.Uri.parse(open.toString()));
        });
        // Software decoders first for the one retry a decoder error gets (VideoErrorLadder), else the platform's order.
        androidx.media3.exoplayer.DefaultRenderersFactory renderers = new androidx.media3.exoplayer.DefaultRenderersFactory(this)
                .setEnableDecoderFallback(true)
                .setMediaCodecSelector((mimeType, requiresSecureDecoder, requiresTunnelingDecoder) -> DecoderPreference.ordered(
                        androidx.media3.exoplayer.mediacodec.MediaCodecSelector.DEFAULT.getDecoderInfos(mimeType, requiresSecureDecoder, requiresTunnelingDecoder),
                        info -> info.softwareOnly, preferSoftwareDecoders));
        VideoHeal.publish(videoLadder);
        preloader = Preloader.get(this);
        PayloadMedia.meteredLink = () -> {
            try { return KeepStore.get(this).meteredNow(); } catch (RuntimeException noStore) { return false; }
        };
        // A talk whose picture the person hid starts as its sound alone (spec 7.5).
        PayloadMedia.talkAudio = () -> TalkStage.asksRendition(getSharedPreferences(TextPrefs.PREFS, MODE_PRIVATE)
                .getString(TextPrefs.stageKey(TalkStage.TALK), null));
        player = new ExoPlayer.Builder(this, renderers)
                .setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MUSIC).build(), true)
                .setHandleAudioBecomingNoisy(true)
                .setWakeMode(C.WAKE_MODE_NETWORK)
                .setSeekBackIncrementMs(CarControls.SEEK_STEP_MS)
                .setSeekForwardIncrementMs(CarControls.SEEK_STEP_MS)
                // Tracks kept on this phone play from the download cache, with no network.
                .setMediaSourceFactory(new androidx.media3.exoplayer.source.DefaultMediaSourceFactory(source))
                .build();

        // Crossfade between songs (music only, this phone only): a private tail player plays
        // the outgoing song's last seconds; this player stays the one truth. See CrossfadeEngine.
        crossfade = new CrossfadeEngine(this, player, source, new CrossfadeEngine.Mix() {
            @Override public float levelOf(MediaItem item) {
                Float known = item == null ? null : levels.get(item.mediaId);
                return known == null ? 1f : known;
            }
            @Override public float sleepFade() { return fadeVolume; }
            @Override public void incomingGain(float gain) { crossfadeGain = gain; applyVolume(); }
        }, (item, durationMs) -> { if (events != null) events.finishedByFade(item, durationMs); });
        io.execute(() -> {
            try {
                org.json.JSONObject rules = new org.json.JSONObject(media.playerRules(5000));
                if (rules.optBoolean("ok", false)) Preloader.remember(this, rules);
                if (rules.optBoolean("ok", false) && rules.has("crossfadeSec")) {
                    CrossfadeEngine.rememberDefault(this, rules.optInt("crossfadeSec", Crossfade.DEFAULT_SEC));
                }
                // What leaving Now playing does to a playing video (media.videoBackground); Now playing reads it.
                if (rules.optBoolean("ok", false) && rules.has("videoBackground")) {
                    getSharedPreferences(CrossfadeEngine.PREFS, MODE_PRIVATE).edit()
                            .putString("videoBackground", VideoLifecycle.setting(rules.optString("videoBackground"))).apply();
                }
            } catch (Exception keepLast) { /* the last default stays */ }
        });

        // Each item's speed from home's playback settings layer, and a short step back on resume.
        final PayloadSettings settingsLayer = new PayloadSettings(media);
        final java.util.concurrent.Executor onSpeedWork = r -> {
            ExecutorService one = speedWork;
            try { if (one != null) one.execute(r); } catch (java.util.concurrent.RejectedExecutionException stopping) { /* the service is going */ }
        };
        longFormPolicy = new LongFormPolicy(player, this::longForm, () -> NodeItems.isVideo(player.getCurrentMediaItem()), () -> {
                    MediaItem item = player.getCurrentMediaItem();
                    if (item == null) return "";
                    CharSequence album = item.mediaMetadata.albumTitle;
                    return LongForm.speedKey(NodeItems.listId(item), album == null ? null : album.toString());
                },
                settingsLayer, SettingsCache.get(this), new PrefsSpeedMemory(getSharedPreferences(LongFormPolicy.PREFS, MODE_PRIVATE)),
                onSpeedWork, widgetUpdates::post, (ms, r) -> widgetUpdates.postDelayed(r, ms),
                SystemClock::elapsedRealtime, stepBacks);
        player.addListener(longFormPolicy);
        // Each video's quality from the same layer (one GET per item serves both), applied by a swap in place.
        quality = new ContextQuality(settingsLayer.quality(), SettingsCache.get(this).qualities(), this::swapQuality,
                new ContextQuality.Playing() {
                    @Override public String quality() { return NodeItems.quality(player.getCurrentMediaItem()); }
                    @Override public long positionMs() { return Math.max(0, player.getCurrentPosition()); }
                }, onSpeedWork, widgetUpdates::post);
        // The evidence for home's automatic quality step (DeliveryWatch), from the player's own events.
        player.addListener(new Player.Listener() {
            @Override public void onMediaItemTransition(MediaItem item, int reason) { delivery.onItem(SystemClock.elapsedRealtime()); }

            @Override public void onPlaybackStateChanged(int state) {
                long now = SystemClock.elapsedRealtime();
                if (state == Player.STATE_READY) delivery.onReady(now);
                else if (state == Player.STATE_BUFFERING) delivery.onBuffering(now, player.getPlayWhenReady(),
                        player.getTotalBufferedDuration() / 1000.0, player.getBufferedPosition() / 1000.0);
            }

            @Override public void onPositionDiscontinuity(Player.PositionInfo from, Player.PositionInfo to, int reason) {
                if (reason == Player.DISCONTINUITY_REASON_SEEK) delivery.onSeek(SystemClock.elapsedRealtime());
            }

            @Override public void onPlaybackParametersChanged(androidx.media3.common.PlaybackParameters p) { delivery.setPlaybackRate(p.speed); }
        });
        widgetUpdates.postDelayed(deliveryTick, DeliveryWatch.SAMPLE_EVERY_MS);
        // Kept automatically while you listen (spec §3.10): see AutoKeeper.
        player.addListener(new AutoKeeper(this, player));
        // Loudness levelling: each track at its Plex gain (never above full), times the
        // sleep timer's fade; the two meet here so neither undoes the other.
        player.addListener(new Player.Listener() {
            @Override public void onMediaItemTransition(MediaItem item, int reason) {
                String arrivedId = item == null ? "" : item.mediaId;
                String before = transitionedFrom;
                transitionedFrom = arrivedId;
                // A talk swapped to its picture (Show picture) is the same item playing on: only its video track follows.
                if (TalkStage.isSwap(reason == Player.MEDIA_ITEM_TRANSITION_REASON_PLAYLIST_CHANGED, before, arrivedId)) {
                    applyVideoTrack("swap");
                    return;
                }
                quality.onItem(qualityItem(item));
                // A new item starts the ladder over; the sessions of what was left are stopped.
                videoLadder.reset();
                preferSoftwareDecoders = false;
                widgetUpdates.removeCallbacks(retryVideo);
                releaseStreams(streamSessions.leaving(item == null ? "" : item.mediaId), true);
                if (item != null) streamSessions.observe(item.mediaId, NodeItems.streamSession(item));
                applyVideoTrack("item");
                audioKind(item);
                level(item);
                loadChapters(item);
                recovery.moved();
                // Measured from the tap (or the natural change) to sound: how ready the item was now.
                final String arrived = item == null ? "" : item.mediaId;
                boolean natural = reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO || reason == Player.MEDIA_ITEM_TRANSITION_REASON_REPEAT;
                // A natural change that keeps playing never turns isPlaying false: it is settled after a short watch (gapless, or a gap if it buffered).
                boolean sounding = player.isPlaying() && player.getPlaybackState() == Player.STATE_READY;
                meter.transition(arrived, natural, preloader.readiness(item), Preloader.coverReady(item), sounding, SystemClock.elapsedRealtime());
                if (natural && sounding) widgetUpdates.postDelayed(() -> {
                    PreloadMeter.Record settled = meter.settle(arrived, SystemClock.elapsedRealtime());
                    if (settled != null && current == DaysideMediaService.this)
                        Preloader.report(DaysideMediaService.this, Preloader.kindOf(player.getCurrentMediaItem()), settled);
                }, PreloadMeter.AUTO_WATCH_MS);
                // Not sounding five seconds after a change: what the player is waiting on goes to the log (phone,
                // 2026-12-15: a Next after Shuffle sat 16 s with no stream asked for, and the phone's log was gone).
                widgetUpdates.postDelayed(() -> {
                    if (current != DaysideMediaService.this || player.getCurrentMediaItem() != item || player.isPlaying()) return;
                    androidx.media3.common.PlaybackException err = player.getPlayerError();
                    try {
                        dev.daysidestation.dayside.shellkit.UiTelemetry.event(DaysideMediaService.this, "Media", "media.not-sounding",
                                new org.json.JSONObject().put("item", arrived).put("reason", reason)
                                        .put("playWhenReady", player.getPlayWhenReady()).put("state", player.getPlaybackState())
                                        .put("suppression", player.getPlaybackSuppressionReason())
                                        .put("ready", String.valueOf(preloader.readiness(item)))
                                        .put("error", err == null ? "" : err.getErrorCodeName()));
                    } catch (org.json.JSONException ignored) { }
                }, 5000);
                preloader.itemChanged();
                prefetchNext();
                warmPlaylistItem(item);
            }

            @Override public void onShuffleModeEnabledChanged(boolean on) { prefetchNext(); }

            @Override public void onRepeatModeChanged(int mode) { prefetchNext(); }

            @Override public void onPlaybackStateChanged(int state) {
                preloader.playing(player.isPlaying(), state);
                if (state == Player.STATE_BUFFERING) meter.buffering(SystemClock.elapsedRealtime());
                if (state == Player.STATE_ENDED) releaseStreams(streamSessions.all(), true);
            }

            @Override public void onTimelineChanged(Timeline timeline, int reason) {
                // A queue that arrived after its first track (a first tap) has a next item now.
                if (reason == Player.TIMELINE_CHANGE_REASON_PLAYLIST_CHANGED) prefetchNext();
                // A new queue: its first item's quality (a swap in place is the same item, and changes nothing).
                if (reason == Player.TIMELINE_CHANGE_REASON_PLAYLIST_CHANGED && !swapping) quality.onItem(qualityItem(player.getCurrentMediaItem()));
            }
        });
        player.addListener(new Player.Listener() {
            @Override public void onEvents(Player player, Player.Events events) {
                // While a share's HD file presents in this player's place, the bar follows that (presenting, below).
                if (seamless != null && seamless.presenter() != null) return;
                publishPlaylistState();
                refreshCarLayout();
                dev.daysidestation.dayside.shellkit.NowPlayingNote.report(NowPlayingNotes.entry("local", "This phone", player));
            }

            @Override public void onTimelineChanged(androidx.media3.common.Timeline timeline, int reason) {
                if (reason == Player.TIMELINE_CHANGE_REASON_PLAYLIST_CHANGED && !swapping) {
                    cancelRadioHandoff();
                    playedQueue = false;
                }
            }


            @Override public void onPlayerError(PlaybackException error) {
                // The stream's player, paused under a share's HD file that presents in its place: nothing to repair.
                if (seamless != null && seamless.presenter() != null) return;
                MediaItem failed = player.getCurrentMediaItem();
                // A video at any quality (Audio only too) is a video's error: never music's HOLD (phone 361).
                if (failed != null && PlaybackRecovery.videoPath(NodeItems.isVideo(failed), NodeItems.hasQualities(failed),
                        NodeItems.quality(failed))) { onVideoError(failed, error); return; }
                if (skipDamagedKept(failed, error)) return;
                // A released stream session (spec S4) is a fresh stream, for audio as for video.
                if (failed != null && PlaybackRecovery.isReleased(error.errorCode, httpStatus(error), !NodeItems.streamSession(failed).isEmpty())) {
                    remint(failed);
                    return;
                }
                // Every sound: a song's address names no stream kind, and until 2026-12-27 a check for one here left
                // songs without any recovery.
                if (failed == null || failed.localConfiguration == null) return;
                int kept;
                try { kept = KeepStore.get(DaysideMediaService.this).where(failed.mediaId); }
                catch (RuntimeException broken) { kept = PlaybackRecovery.NOT_KEPT; }
                PlaybackRecovery.Action action = recovery.onError(error.errorCode, httpStatus(error), kept,
                        player.getPlayWhenReady(), player.hasNextMediaItem());
                Log.w(TAG, "player error " + error.getErrorCodeName() + " -> " + action
                        + (action == PlaybackRecovery.Action.SKIP ? " (" + recovery.skips() + " in a row)" : ""));
                if (action == PlaybackRecovery.Action.HOLD) { holdForHome(failed); return; }
                if (action != PlaybackRecovery.Action.SKIP) return;
                widgetUpdates.post(() -> {
                    if (current != DaysideMediaService.this || player.getCurrentMediaItem() != failed
                            || player.getPlayerError() != error || !player.getPlayWhenReady()
                            || !player.hasNextMediaItem()) return;
                    player.seekToNextMediaItem();
                    player.prepare();
                    PlaySource.mark(PlaySource.RECOVERY);
                    player.play();
                });
            }

            @Override public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
                if (!playWhenReady) { cancelRadioHandoff(); return; }
                // Every turn to playing says who asked (PlaySource): player.play {from, pkg, reason}.
                String[] by = PlaySource.take();
                MediaItem item = player.getCurrentMediaItem();
                Log.i(TAG, "player.play from=" + by[0] + " pkg=" + by[1] + " reason=" + reason);
                try {
                    dev.daysidestation.dayside.shellkit.UiTelemetry.event(DaysideMediaService.this, "Media", "player.play",
                            new org.json.JSONObject().put("from", by[0]).put("pkg", by[1]).put("reason", playReason(reason))
                                    .put("kind", item != null && NodeItems.isVideo(item) ? "video" : "audio")
                                    .put("posMs", player.getCurrentPosition()).put("durMs", player.getDuration()));
                } catch (org.json.JSONException ignored) { }
            }

            @Override public void onIsPlayingChanged(boolean playing) {
                if (playing) videoLadder.onPlaying(); else videoLadder.onNotPlaying();
                preloader.playing(playing, player.getPlaybackState());
                if (playing) {
                    MediaItem now = player.getCurrentMediaItem();
                    PreloadMeter.Record measured = meter.playing(now == null ? "" : now.mediaId, SystemClock.elapsedRealtime());
                    if (measured != null) Preloader.report(DaysideMediaService.this, Preloader.kindOf(now), measured);
                    // The moment sound starts, for the tap-to-sound budget (compare with the tap's own log line).
                    Log.i(TAG, "playing " + (player.getCurrentMediaItem() == null ? "" : player.getCurrentMediaItem().mediaId)
                            + " at " + SystemClock.elapsedRealtime());
                    recovery.played();
                    widgetUpdates.removeCallbacks(retryHeld);
                    // Playing makes the app foreground: bring the shell (and its inbox long poll)
                    // back if Android stopped it while the app sat in the background.
                    ShellStart.ensure(DaysideMediaService.this);
                    playedQueue = true;
                    radio.remember(player.getCurrentMediaItem());
                }
                PlayStart.Attempt attempt = shortcutOwner;
                if (playing && attempt != null && ownsPlaylist(attempt)) {
                    attempt.recordPlaying(SystemClock.elapsedRealtime());
                }
            }
        });

        // A talk decodes sound only until Now playing wants its picture (spec 7.1); the service owns the default.
        applyVideoTrack("built");
        queue = new QueueController(this, player, queueHost(), io);
        Player sessionPlayer = new QueuePlayer(player, queue) {
            private MediaItem wordsOf;
            private dev.daysidestation.dayside.shellkit.Lexicon.Words words;

            /** Home's words for {@code item}, read once an item: the session asks for its metadata often. */
            private dev.daysidestation.dayside.shellkit.Lexicon.Words wordsFor(MediaItem item) {
                if (item != wordsOf || words == null) { words = NodeItems.media(item).words(); wordsOf = item; }
                return words;
            }

            // A chaptered book: the subtitle names the chapter (notification, lock screen, car).
            // An episode: the subtitle and the artist say where it sits in its series, "Episode 2 of 31 ·
            // Talking With Kids · Sample Courses" (SeriesLine): the car reads the subtitle, the notification
            // and the lock screen the artist. Now playing reads the item's own words, never these.
            @Override public MediaMetadata getMediaMetadata() {
                MediaMetadata base = super.getMediaMetadata();
                Chapters c = chapters;
                MediaItem cur = player.getCurrentMediaItem();
                if (!c.isEmpty() && cur != null && chaptersFor.equals(cur.mediaId)) {
                    return base.buildUpon().setSubtitle(c.subtitle(player.getCurrentPosition())).build();
                }
                SeriesLine series = showsStarting() ? null : NodeItems.series(cur);
                if (series == null) return base;
                CharSequence by = cur.mediaMetadata.artist;
                String line = series.withBy(series.title.isEmpty() ? (by == null ? "" : by.toString()) : series.title, wordsFor(cur));
                return base.buildUpon().setSubtitle(line).setArtist(line).build();
            }

            @Override public void addListener(Player.Listener listener) {
                super.addListener(listener);
                sessionListeners.add(listener);
            }

            // A new source (a controller's play): its start is measured from here (PreloadMeter.newSource).
            @Override public void setMediaItems(java.util.List<androidx.media3.common.MediaItem> items, int startIndex, long startPositionMs) {
                meter.newSource(SystemClock.elapsedRealtime());
                super.setMediaItems(items, startIndex, startPositionMs);
            }
            @Override public void setMediaItems(java.util.List<androidx.media3.common.MediaItem> items, boolean resetPosition) {
                meter.newSource(SystemClock.elapsedRealtime());
                super.setMediaItems(items, resetPosition);
            }

            @Override public void removeListener(Player.Listener listener) {
                super.removeListener(listener);
                sessionListeners.remove(listener);
            }

            @Override public long getDuration() {
                return NodeItems.durationMs(player.getCurrentMediaItem(), super.getDuration());
            }

            @Override public long getContentDuration() {
                return NodeItems.durationMs(player.getCurrentMediaItem(), super.getContentDuration());
            }

            // Long-form withholds track skips so a car puts back/forward 10s beside play,
            // and a steering-wheel skip becomes a 10s jump. See CarControls.
            @Override public Player.Commands getAvailableCommands() {
                Player.Commands all = super.getAvailableCommands();
                // A video offers Next only when something follows it (notification, lock screen, Now playing).
                if (videoNow() && !TransportRow.advertisesNext(true, player.hasNextMediaItem())) {
                    all = all.buildUpon().remove(Player.COMMAND_SEEK_TO_NEXT).remove(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM).build();
                }
                if (!chapters.isEmpty() && all.contains(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)) {
                    Player.Commands.Builder commands = all.buildUpon().add(Player.COMMAND_SEEK_TO_PREVIOUS);
                    if (chapters.nextStart(player.getCurrentPosition()) >= 0) commands.add(Player.COMMAND_SEEK_TO_NEXT);
                    return commands.build();
                }
                return longForm() ? CarControls.withoutTrackSkips(all) : all;
            }

            @Override public boolean isCommandAvailable(int command) {
                if (videoNow() && (command == Player.COMMAND_SEEK_TO_NEXT || command == Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
                        && !player.hasNextMediaItem()) return false;
                if (!chapters.isEmpty() && CarControls.isTrackSkip(command)) return getAvailableCommands().contains(command);
                return !(longForm() && CarControls.isTrackSkip(command)) && super.isCommandAvailable(command);
            }

            // A music skip is a cut with a 150 ms fade-out (never a crossfade); see CrossfadeEngine.cut.
            @Override public void seekToNext() { if (!skip("next", true)) crossfade.cut(() -> super.seekToNext(), videoNow()); }
            @Override public void seekToNextMediaItem() { if (!skip("next-item", true)) crossfade.cut(() -> super.seekToNextMediaItem(), videoNow()); }
            @Override public void seekToPrevious() { if (!skip("previous", false)) crossfade.cut(() -> super.seekToPrevious(), videoNow()); }
            @Override public void seekToPreviousMediaItem() { if (!skip("previous-item", false)) crossfade.cut(() -> super.seekToPreviousMediaItem(), videoNow()); }
            // A queue row tapped: measured from the tap like Next (PreloadMeter).
            @Override public void seekTo(int mediaItemIndex, long positionMs) {
                if (mediaItemIndex != player.getCurrentMediaItemIndex()) meter.tap("row", SystemClock.elapsedRealtime());
                super.seekTo(mediaItemIndex, positionMs);
            }
            @Override public void seekBack() { Log.i(TAG, "transport back-10"); super.seekBack(); }
            @Override public void seekForward() { Log.i(TAG, "transport forward-10"); super.seekForward(); }

            /** True when a skip was turned into a 10s jump. Every skip is logged: it is how a car's wheel buttons show up. */
            private boolean skip(String kind, boolean forward) {
                if (!chapters.isEmpty()) {
                    long position = player.getCurrentPosition();
                    long to = forward ? chapters.nextStart(position) : chapters.previousTarget(position);
                    if (to < 0) return false;
                    player.seekTo(to);
                    return true;
                }
                boolean jump = longForm();
                if (!jump) meter.tap(kind, SystemClock.elapsedRealtime());
                Log.i(TAG, "transport " + kind + (jump ? (forward ? " -> forward-10" : " -> back-10") : " -> track"));
                if (!jump) return false;
                if (forward) player.seekForward(); else player.seekBack();
                return true;
            }
        };
        sessionPlayerRef = sessionPlayer;
        CarControls.onSkip = how -> meter.tap(how, SystemClock.elapsedRealtime());
        // The session player's commands follow the item (long-form withholds track skips, a
        // video offers Next only when something follows), so a change is announced: the wrapped
        // player never says so, and a controller that connected over another item would keep its
        // old commands (Now playing's Next then went out as a skip the session refused, silently).
        player.addListener(new Player.Listener() {
            @Override public void onEvents(Player p, Player.Events events) {
                if (events.containsAny(Player.EVENT_MEDIA_ITEM_TRANSITION, Player.EVENT_TIMELINE_CHANGED,
                        Player.EVENT_PLAYBACK_STATE_CHANGED, Player.EVENT_AVAILABLE_COMMANDS_CHANGED)) {
                    // After this dispatch: the wrapped player's own (unfiltered) commands event
                    // reaches the session in it, and ours must be the last word.
                    commandsAnnouncer.removeCallbacks(announceCommands);
                    commandsAnnouncer.post(announceCommands);
                }
            }
        });
        final QueuePlayer queuePlayer = (QueuePlayer) sessionPlayer;
        final androidx.media3.exoplayer.RenderersFactory upgradeRenderers = renderers;
        final androidx.media3.datasource.DataSource.Factory upgradeSource = source;
        seamless = new SeamlessUpgrade(new SeamlessUpgrade.Host() {
            private final Player.Listener note = new Player.Listener() {
                @Override public void onEvents(Player p, Player.Events events) {
                    publishPlaylistState();
                    dev.daysidestation.dayside.shellkit.NowPlayingNote.report(NowPlayingNotes.entry("local", "This phone", queuePlayer));
                }
            };
            private Player watched;

            @Override public ExoPlayer main() { return player; }
            @Override public QueuePlayer session() { return queuePlayer; }
            @Override public ExoPlayer newPlayer() {
                return new ExoPlayer.Builder(DaysideMediaService.this, upgradeRenderers)
                        .setMediaSourceFactory(new androidx.media3.exoplayer.source.DefaultMediaSourceFactory(upgradeSource))
                        .setSeekBackIncrementMs(CarControls.SEEK_STEP_MS)
                        .setSeekForwardIncrementMs(CarControls.SEEK_STEP_MS)
                        .build();
            }
            @Override public List<MediaItem> resolve(String mediaId) throws Exception {
                return NodeItems.tracks(media.resolveShortcut(mediaId, false, 8000).tracks);
            }
            @Override public java.util.concurrent.Executor io() { return io; }
            @Override public float volume() { return levelVolume * fadeVolume * crossfadeGain; }
            @Override public void presenting(Player presenter) {
                if (watched != null) watched.removeListener(note);
                watched = presenter;
                if (presenter != null) {
                    presenter.addListener(note);
                    // The file plays: whatever the stream's player said went wrong (and any retry of it) is over.
                    recovery.played();
                    videoLadder.reset();
                    widgetUpdates.removeCallbacks(retryVideo);
                    widgetUpdates.removeCallbacks(retryHeld);
                }
                dev.daysidestation.dayside.shellkit.NowPlayingNote.report(NowPlayingNotes.entry("local", "This phone", queuePlayer));
            }
        });
        callback = new LibraryCallback(media, io, getPackageName(), new AndroidPackageFacts(getPackageManager()),
                () -> SurfaceCache.get(this, ControllerPins.KEY), DaysideMediaService::stopPlayback)
                .withDrivingRadio(radio, this::cancelRadioHandoff)
                .withStepBacks(stepBacks)
                // The car's last good root and tabs, so a car finds the library with home away.
                .withBrowseStore(new CarBrowseStore(new java.io.File(getNoBackupFilesDir(), CarBrowseStore.FILE)), this);
        callback.sleep.setFadeSink(v -> { fadeVolume = v; applyVolume(); });
        // onCustomCommand is on the main thread: the wish is applied before anything after it (a prepare) runs.
        callback.pictureWanted = on -> { pictureWanted = on; applyVideoTrack("wish"); };
        // Now playing's speed sheet closed: its last speed is posted now rather than after the quiet period.
        callback.speedSettled = () -> { if (longFormPolicy != null) longFormPolicy.settleChoice(); };
        callback.qualityChosen = q -> {
            if (quality == null) return;
            if (QualityRows.KEEP.equals(q)) { quality.keep(); Log.i(TAG, "quality: kept for this video (auto-adjust off)"); }
            else quality.pick(q);
        };
        // "At the end of this": ExoPlayer pauses at the item's end, before the next one makes a sound.
        // The sleep timer's "end of this" and play-through off (Autoplay) share the player's one pause at the end.
        callback.sleep.setPauseAtEndSink(on -> { sleepEndOfItem = on; applyPauseAtEnd("sleep"); });
        autoplayPrefs = Autoplay.prefs(this);
        autoplayPrefs.registerOnSharedPreferenceChangeListener(autoplayChanged);
        player.addListener(autoplayWatch);
        MediaLibrarySession.Builder builder = new MediaLibrarySession.Builder(this, sessionPlayer, callback);
        builder.setCustomLayout(CarControls.layout(false));
        // A tap on the media notification opens the Now playing screen on this phone's
        // playback. Nothing from a controller is in the intent.
        Intent open = new Intent(this, NowPlayingActivity.class)
                .putExtra(NowPlayingActivity.EXTRA_TARGET, NowPlayingActivity.LOCAL)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        builder.setSessionActivity(PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        session = builder.build();
        radioPrefs = getSharedPreferences(DrivingRadioSettings.PLAYLIST_PREFS, MODE_PRIVATE);
        radioPrefs.registerOnSharedPreferenceChangeListener(driveChanged);
        try { KeepStore.get(this).addKeptListener(keptChanged); } catch (RuntimeException noStore) { Log.w(TAG, "kept changes not watched"); }

        setListener(new Listener() {
            @Override public void onForegroundServiceStartNotAllowedException() {
                foreground = false;
                Log.w(TAG, "Android refused the media service's foreground start");
            }
        });

        events = new PlaybackEvents(player, media, io);
        events.suppressWhen(() -> ProgressGuard.suppressed((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0,
                getSharedPreferences(CrossfadeEngine.PREFS, MODE_PRIVATE).getBoolean(ProgressGuard.PREF, false),
                new java.io.File(getFilesDir(), ProgressGuard.FILE).exists()));
        events.attach();
        current = this;
        activityObserver = new NativeActivityObserver(sessionPlayerRef, java.util.UUID.randomUUID().toString(),
                () -> java.util.UUID.randomUUID().toString(), SystemClock::elapsedRealtime,
                sample -> activitySender.execute(() -> {
                    try {
                        if (media.observe(sample)) widgetUpdates.postDelayed(() -> {
                            if (current == DaysideMediaService.this) activityObserver.sample();
                        }, 1);
                    } catch (Exception unavailable) { /* The next tick samples again. */ }
                }));
        player.addListener(activityObserver);
        widgetUpdates.post(activityTick);
        MainLoopGuard.install(this);
        queue.restore();
        Log.i(TAG, "media service created");
    }

    /**
     * Resolve through the same payload as car and phone browsing. The attempt is checked on the
     * player's thread before changing anything, so a late lookup cannot prepare or play a queue.
     */
    static void playShortcut(PlayStart.Attempt attempt, String mediaId, Runnable failed) {
        DaysideMediaService service = current;
        if (service == null) { failed.run(); return; }
        service.io.execute(() -> {
            TrackAnswer tracks;
            try {
                // The port wait is what is left of the start's one budget (PlayBudget), not a timer of its own.
                tracks = service.media.resolveShortcut(mediaId, attempt.shuffle,
                        Math.max(1000, attempt.left(SystemClock.elapsedRealtime())));
            } catch (Exception failure) {
                tracks = null;
            }
            TrackAnswer answer = tracks;
            new Handler(Looper.getMainLooper()).post(() -> {
                if (current != service || !attempt.canApply(SystemClock.elapsedRealtime())) return;
                if (answer == null) { failed.run(); return; }
                try {
                    List<MediaItem> items = NodeItems.tracks(answer.tracks);
                    items.set(answer.startIndex, items.get(answer.startIndex).buildUpon().setTag(attempt).build());
                    service.shortcutOwner = attempt;
                    ExoPlayer player = service.player;
                    player.pause();
                    // A new source through the queue: what you queued stays (QueueController).
                    // Home's place, stepped back by the time away (ResumeStepBack, spec 5.9).
                    long at = ResumeStepBack.start(answer, service.stepBacks, System.currentTimeMillis(), SystemClock.elapsedRealtime());
                    service.queue.newSource(items, answer.startIndex, at > 0 ? at : C.TIME_UNSET);
                    player.prepare();
                    PlaySource.mark(PlaySource.SHORTCUT);
                    player.play();
                } catch (RuntimeException failure) {
                    failed.run();
                }
            });
        });
    }

    private void cancelRadioHandoff() {
        handoffGeneration++;
    }

    /**
     * A share playing here from its stream moves to its HD file seamlessly (SeamlessUpgrade): no stall, no spinner, no
     * new item. {@code done} is told once, on the main thread. Main thread.
     */
    static void upgradeShare(String mediaId, SeamlessUpgrade.Done done) {
        DaysideMediaService service = current;
        if (service == null || service.seamless == null) {
            done.done(new SeamlessUpgrade.Outcome(false, "none", "no-service", -1, 0, 0, false, 0));
            return;
        }
        service.seamless.start(mediaId, done);
    }

    /** One object, so a service made again does not add another. */
    private static final Runnable STOP_WHEN_LOST = DaysideMediaService::stopPlayback;

    static void stopPlayback() {
        PlayActionService.cancelCurrentStart();
        DaysideMediaService service = current;
        if (service != null) service.stopPlayer();
    }

    /** Stop keeps the queue (spec §7): it comes back paused; only Clear removes it. */
    private void stopPlayer() {
        cancelRadioHandoff();
        releaseStreams(streamSessions.all(), true);
        if (seamless != null) seamless.leave();
        player.pause();
        player.stop();
        shortcutOwner = null;
        publishPlaylistState();
    }

    /** Whether what is playing is long-form audio (talks, scripture, courses). See CarControls. */
    private boolean longForm() {
        MediaItem item = player.getCurrentMediaItem();
        return item != null && CarControls.longForm(NodeItems.isVideo(item), NodeItems.textKind(item), NodeItems.listId(item),
                NodeItems.durationMs(item, player.getDuration()));
    }

    /** Whether the item playing shows a picture: no fade on a skip, and a skip is a real next item. */
    private boolean videoNow() { return NodeItems.isVideo(player.getCurrentMediaItem()); }

    /** The content type the player's audio attributes carry now (focus handling stays on). */
    private int audioContentType = C.AUDIO_CONTENT_TYPE_MUSIC;

    /** A film is a movie to the audio system, everything else music; set only when it changes. */
    private void audioKind(MediaItem item) {
        boolean video = NodeItems.isVideo(item);
        if (!AudioKind.changes(audioContentType, video)) return;
        audioContentType = AudioKind.contentTypeFor(video);
        player.setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(audioContentType).build(), true);
        Log.i(TAG, "audio content type " + (video ? "movie" : "music"));
    }

    /**
     * Sets the car's buttons for what is playing. A new custom layout also makes the
     * legacy session the car reads recompute its actions, so the slots beside play
     * follow the item.
     */
    private void refreshCarLayout() {
        if (session == null) return;
        boolean now = longForm();
        if (carLongForm != null && carLongForm == now) return;
        carLongForm = now;
        session.setCustomLayout(CarControls.layout(now));
        Log.i(TAG, "transport layout " + (now ? "long-form" : "music"));
    }

    private boolean ownsPlaylist(PlayStart.Attempt attempt) {
        // The queue keeps the tag of the source a start put there, whatever came before it.
        return shortcutOwner == attempt && player.getMediaItemCount() > 0 && queue.model().sourceTag() == attempt;
    }

    private void publishPlaylistState() {
        PlayStart.Attempt owner = shortcutOwner;
        String playlist = owner != null && ownsPlaylist(owner) ? owner.playlist : null;
        if (displayedPlaylist != null && !displayedPlaylist.equals(playlist))
            PlaylistWidgetState.show(this, displayedPlaylist, Phase.READY);
        displayedPlaylist = playlist;
        if (playlist == null) {
            widgetUpdates.removeCallbacks(widgetTick);
            PlaylistWidgetState.progress(this, null, null);
            updateTrackArtwork(null, null);
            return;
        }
        Phase phase;
        if (player.getPlayerError() != null) phase = Phase.FAILED;
        else if (player.getPlaybackState() == Player.STATE_ENDED) phase = Phase.READY;
        else if (player.isPlaying()) phase = Phase.PLAYING;
        else if (player.getPlayWhenReady()) phase = Phase.STARTING;
        else if (owner.played()) phase = Phase.PAUSED;
        else phase = Phase.STARTING;
        if (phase == Phase.PLAYING || phase == Phase.PAUSED)
            updateTrackArtwork(owner, player.getMediaMetadata().artworkUri);
        else if (phase == Phase.READY || phase == Phase.FAILED) updateTrackArtwork(null, null);
        widgetTrackNumber = phase == Phase.PLAYING || phase == Phase.PAUSED
                ? playlistTrackNumber() : 0;
        publishPlaylistProgress();
        PlaylistWidgetState.show(this, playlist, phase);
    }

    private int playlistTrackNumber() {
        if (!player.getShuffleModeEnabled()) return player.getCurrentMediaItemIndex() + 1;

        Timeline timeline = player.getCurrentTimeline();
        int playingIndex = player.getCurrentMediaItemIndex();
        int index = timeline.getFirstWindowIndex(true);
        for (int track = 1; track <= timeline.getWindowCount(); track++) {
            if (index == playingIndex) return track;
            if (index == C.INDEX_UNSET) break;
            index = timeline.getNextWindowIndex(index, Player.REPEAT_MODE_OFF, true);
        }
        return 0;
    }

    private void publishPlaylistProgress() {
        widgetUpdates.removeCallbacks(widgetTick);
        if (displayedPlaylist == null || widgetTrackNumber == 0) {
            PlaylistWidgetState.progress(this, null, null);
            return;
        }
        PlaylistWidgetState.progress(this, displayedPlaylist, new PlaylistWidgetState.Progress(
                player.getCurrentPosition(), NodeItems.durationMs(player.getCurrentMediaItem(), player.getDuration()),
                widgetTrackNumber, player.getMediaItemCount()));
        if (player.isPlaying()) widgetUpdates.postDelayed(widgetTick, 2000);
    }

    private void updateTrackArtwork(PlayStart.Attempt owner, Uri uri) {
        if (owner == artworkOwner && java.util.Objects.equals(uri, artworkUri)) return;
        artworkOwner = owner;
        artworkUri = uri;
        PlaylistWidgetState.trackArtwork(this, null, null);
        if (owner == null || uri == null) return;
        io.execute(() -> {
            Bitmap bitmap = PlaylistArtwork.load(uri.toString(), 240);
            if (bitmap == null) return;
            new Handler(Looper.getMainLooper()).post(() -> {
                if (current == this && artworkOwner == owner && uri.equals(artworkUri) && ownsPlaylist(owner))
                    PlaylistWidgetState.trackArtwork(this, owner.playlist, bitmap);
            });
        });
    }

    static void controlPlaylist(String playlist, PlaylistWidgetState.Tap command) {
        DaysideMediaService service = current;
        PlayStart.Attempt owner = service == null ? null : service.shortcutOwner;
        if (owner == null || !playlist.equals(owner.playlist) || !service.ownsPlaylist(owner)) return;
        if (command == PlaylistWidgetState.Tap.PAUSE) service.player.pause();
        else { PlaySource.mark(PlaySource.WIDGET); service.player.play(); }
        service.publishPlaylistState();
    }

    static boolean shortcutPlaying(PlayStart.Attempt attempt) {
        DaysideMediaService service = current;
        return service != null && service.ownsPlaylist(attempt) && service.player.isPlaying();
    }

    static boolean shortcutFailed(PlayStart.Attempt attempt) {
        DaysideMediaService service = current;
        return service != null && service.ownsPlaylist(attempt) && service.player.getPlayerError() != null;
    }

    static void stopShortcut(PlayStart.Attempt attempt) {
        DaysideMediaService service = current;
        if (service != null && service.ownsPlaylist(attempt)) {
            service.stopPlayer();
        }
    }

    /** What the queue borrows: the car's presence, Driving Radio, and the payload to resolve an added id. */
    private QueueController.Host queueHost() {
        return new QueueController.Host() {
            @Override public boolean carConnected() {
                return session != null && session.getConnectedControllers().stream().anyMatch(DrivingRadio::isCar);
            }
            @Override public boolean radioAvailable() { return radio.enabled(); }
            @Override public List<MediaItem> radio() throws Exception { return NodeItems.tracks(radio.resolve().tracks); }
            @Override public List<MediaItem> resolve(String mediaId) throws Exception {
                // A track adds alone (its list's other rows stay out); a container adds whole.
                String id = FirstTap.alone(mediaId);
                TrackAnswer answer = TrackAnswer.parse(media.resolve(java.util.Collections.singletonList(id),
                        C.INDEX_UNSET, false, false, 8000));
                // Home answers a track with its whole list: only the track asked for is added.
                List<String> ids = new java.util.ArrayList<>();
                for (TrackAnswer.Track t : answer.tracks) ids.add(t.id);
                int only = FirstTap.onlyTrack(mediaId, ids, answer.startIndex);
                return NodeItems.tracks(only < 0 ? answer.tracks : answer.tracks.subList(only, only + 1));
            }
        };
    }

    /** Whether the media service holds the foreground state now. Read by PlayActionService, in process. */
    private static volatile boolean foreground;

    static boolean inForeground() { return foreground; }

    /**
     * Media3 1.1.1 moves this service into the foreground when the player starts, by
     * calling startForegroundService on itself. From Android 12 that start can be refused
     * while the app is in the background. Media3 catches the refusal itself (read from its
     * bytecode: MediaSessionService.onUpdateNotificationInternal) and tells the Listener
     * set in onCreate, which clears the flag. A play service started by a tap keeps its
     * own foreground state while the audio plays when the flag is false (PlayStart).
     */
    @Override
    public void onUpdateNotification(MediaSession session, boolean startInForegroundRequired) {
        foreground = startInForegroundRequired;
        super.onUpdateNotification(session, startInForegroundRequired);
    }

    @Override
    public MediaLibrarySession onGetSession(MediaSession.ControllerInfo controllerInfo) {
        return session;
    }

    /** The app was swiped away: keep playing if something is playing, otherwise go. */
    @Override
    public void onTaskRemoved(Intent rootIntent) {
        ExoPlayer p = player;
        if (p == null || !p.getPlayWhenReady() || p.getMediaItemCount() == 0) stopSelf();
    }

    /**
     * A start while running (a browse screen's wake, MiniPlayerState.wake): the item it holds is
     * reported again, so a screen whose note was cleared shows the bar for it, paused or playing.
     */
    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        int result = super.onStartCommand(intent, flags, startId);
        ExoPlayer p = player;
        if (p != null && p.getMediaItemCount() > 0) {
            dev.daysidestation.dayside.shellkit.NowPlayingNote.report(NowPlayingNotes.entry("local", "This phone", p));
        }
        return result;
    }

    @Override
    public void onDestroy() {
        if (radioPrefs != null) radioPrefs.unregisterOnSharedPreferenceChangeListener(driveChanged);
        if (autoplayPrefs != null) autoplayPrefs.unregisterOnSharedPreferenceChangeListener(autoplayChanged);
        widgetUpdates.removeCallbacks(activityTick);
        if (current == this) {
            current = null;
            player.removeListener(activityObserver);
            activityObserver.exit();
        }
        activitySender.shutdown();
        try { KeepStore.get(this).removeKeptListener(keptChanged); } catch (RuntimeException noStore) { /* never watched */ }
        widgetUpdates.removeCallbacks(widgetTick);
        widgetUpdates.removeCallbacks(retryHeld);
        try { getSystemService(android.net.ConnectivityManager.class).unregisterNetworkCallback(networkBack); }
        catch (RuntimeException neverWatched) { /* nothing to end */ }
        recovery.release();
        PlaylistWidgetState.progress(this, null, null);
        PlaylistWidgetState.show(this, displayedPlaylist, Phase.READY);
        updateTrackArtwork(null, null);
        clearListener();
        if (crossfade != null) { crossfade.release(); crossfade = null; }
        if (preloader != null) preloader.stop();
        if (queue != null) queue.release();
        if (events != null) { events.detach(); events = null; }
        if (callback != null) { callback.sleep.release(); callback = null; }
        dev.daysidestation.dayside.shellkit.NowPlayingNote.update("local", "", "", false, android.os.SystemClock.elapsedRealtime());
        if (seamless != null) { seamless.leave(); seamless = null; }
        commandsAnnouncer.removeCallbacks(announceCommands);
        CarControls.onSkip = null;
        if (session != null) { session.release(); session = null; }
        if (player != null) { player.release(); player = null; }
        // A choice still waiting for the quiet period is posted before the speed thread stops taking work.
        if (longFormPolicy != null) longFormPolicy.settleChoice();
        widgetUpdates.removeCallbacks(deliveryTick);
        if (speedWork != null) { speedWork.shutdown(); speedWork = null; }
        if (io != null) { releaseStreams(streamSessions.all(), false); io.shutdown(); io = null; }
        foreground = false;
        Log.i(TAG, "media service destroyed");
        super.onDestroy();
    }

    /**
     * The kept copy first; if the download store cannot open (a broken cache, a full disk), the
     * player still streams: a keep failure never stops playback.
     */
    private androidx.media3.datasource.DataSource.Factory playbackSource() {
        // Kept copy, then what the preloader prepared (its own bounded cache), then the network.
        Preloader pre = Preloader.get(this);
        androidx.media3.datasource.DataSource.Factory ahead = pre.readThrough(pre.network());
        try {
            return KeepStore.get(this).playback(ahead);
        } catch (RuntimeException broken) {
            android.util.Log.w("Dayside-Media", "keep: the download store did not open; streaming only ("
                    + broken.getClass().getSimpleName() + ")");
            return ahead;
        }
    }

    /**
     * A kept track that fails to play (a parse error, a source error on a file read from the
     * phone) is marked Damaged and fetched again; playback skips to the next part at once,
     * never looping on it.
     */
    private boolean skipDamagedKept(MediaItem failed, PlaybackException error) {
        if (failed == null || failed.mediaId == null || failed.mediaId.isEmpty()) return false;
        int code = error.errorCode;
        boolean fileProblem = (code >= PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED
                && code <= PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED)
                || code == PlaybackException.ERROR_CODE_IO_READ_POSITION_OUT_OF_RANGE
                || code == PlaybackException.ERROR_CODE_DECODING_FAILED;
        KeepStore store;
        try { store = KeepStore.get(this); } catch (RuntimeException broken) { return false; }
        if (!fileProblem || !store.isKept(failed.mediaId)) return false;
        store.markDamaged(failed.mediaId);
        widgetUpdates.post(() -> {
            if (current != DaysideMediaService.this || player.getCurrentMediaItem() != failed) return;
            if (player.hasNextMediaItem()) {
                player.seekToNextMediaItem();
                player.prepare();
                PlaySource.mark(PlaySource.RECOVERY);
                player.play();
            }
        });
        return true;
    }
}
