package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.MediaFacts;
import dev.daysidestation.dayside.shellkit.ShowContext;
import dev.daysidestation.dayside.shellkit.ShareRef;
import dev.daysidestation.dayside.shellkit.SeriesLine;

import dev.daysidestation.dayside.shellkit.ScreenSnapshot;

import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;

import androidx.media3.common.C;
import androidx.media3.common.DeviceInfo;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.SimpleBasePlayer;
import androidx.media3.common.Timeline;

import com.google.common.collect.ImmutableList;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.common.util.concurrent.SettableFuture;

import org.json.JSONObject;

import java.util.List;
import java.util.concurrent.Executor;

/**
 * A screen's session (the living-room TV, the office) as a Media3 Player, so the same
 * controller, notification and lock-screen card that drive this phone's own playback
 * drive a screen. The adapter pattern of the benchmark (ops:docs/_wip/audits/
 * 2026-11-25-player-benchmark-jellyfin-navidrome.md): Media3's Player interface is the
 * one player contract, and the commands it makes available are what the screen can do.
 *
 * The screen owns its session. What this player shows is the screen's last answer, with
 * the position carried forward while it plays; a command is sent, and its future
 * completes only once the screen's session has been read again, so the controls settle
 * on what the screen did rather than on what was asked. A command the screen did not
 * confirm is reported on the status line, never shown as done.
 *
 * Main thread only, like every Player. The network is the payload's (Link, on io).
 */
final class ScreenPlayer extends SimpleBasePlayer {
    private static final String TAG = "Dayside-Media";
    /** How long a refused command's line stays up before the screen's own line returns. */
    private static final long COMMAND_LINE_MS = 8000;
    /**
     * Failed reads in a row that keep the last good answer on show (greyed: no commands)
     * before it is replaced. One VPN blip must not empty the remote, drop the notification
     * and let the service stop while the TV plays on.
     */
    static final int MISS_LIMIT = 3;
    /** ...and for at least this long, so a 1 s watch poll does not use up MISS_LIMIT in 3 s. */
    static final long MISS_KEEP_MS = 20_000;
    /** A command still waiting this long is not sent: a late pause or skip is worse than none. */
    static final long STALE_COMMAND_MS = 5000;

    /** The payload's screen ops. Called on io, never on the main thread. */
    interface Link {
        JSONObject session(String device) throws Exception;
        JSONObject command(JSONObject request) throws Exception;
        /** The target's advertised capabilities as home's screen list said them (JSON), "" for none. Cheap: read on the main thread. */
        default String capabilities(String device) { return ""; }
    }

    /** The line under the controls changed ("Office Screen is off", "Paused by Phone"). */
    interface Status { void changed(String line); }

    private final Handler main;
    private final Executor reads;
    /** One command at a time, in tap order. Separate from reads, so a slow read never delays a tap. */
    private final Executor commandsOut;
    /** Per kind (play/pause, volume), the newest command; an older one still waiting is dropped. */
    private final java.util.concurrent.ConcurrentHashMap<String, Long> newest = new java.util.concurrent.ConcurrentHashMap<>();
    private final java.util.concurrent.atomic.AtomicLong sequence = new java.util.concurrent.atomic.AtomicLong();
    private final Link link;
    private final Status status;

    private String device;
    private String name = "";
    /** Where the screen is, as a sentence says it ("in office"; ScreenSnapshot.place), "" until the screens list says. */
    private String place = "";
    private String sessionId = "", dispatchId = "";
    private ScreenSnapshot snap = ScreenSnapshot.unreachable();
    /** The document open on the screen, read with {@link #snap}; null when none is. */
    private DeviceSurface.Reading document;
    /** The screens of a device with several, in one line ("TV on, Desk off"), read with {@link #snap}; else "". */
    private String screens = "";
    /** What is open on a screen that plays nothing ("Piano · Solo · Measures 3–4 of 9"), read with {@link #snap}; else "". */
    private String doing = "";
    /** What the app on the screen offers to have done, as it came; "" for nothing. */
    private String controls = "", shownControls = "";
    private long snapAt;
    /** The screen says it plays but its position has not moved between two answers. */
    private boolean stalled;
    /** A screen that reports position 0 for what it plays is carried forward, not frozen (RemoteProgress). */
    private RemoteProgress progress = new RemoteProgress();
    private final RemotePlace spot = new RemotePlace();
    /** A seek sent to the screen that it has not finished: the bar stays at the target meanwhile (PendingSeek). */
    private PendingSeek pendingSeek = new PendingSeek();
    /** The other controls' intents against what the screen reports (Intent; the UI shows the intent, the screen owns the outcome). */
    private final Intent<Boolean> playIntent = PlayerIntents.playPause(SystemClock::elapsedRealtime);
    private final Intent<Float> speedIntent = PlayerIntents.speed(SystemClock::elapsedRealtime);
    private final Intent<Integer> volumeIntent = PlayerIntents.volume(SystemClock::elapsedRealtime);
    private final Intent<String> itemIntent = PlayerIntents.item(SystemClock::elapsedRealtime);
    private final Intent<String> queueIntent = PlayerIntents.queueEdit(SystemClock::elapsedRealtime);
    /** While a seek is held (and for the timeout line after it) the state and status are re-read every second. */
    private final Runnable seekTick = new Runnable() {
        @Override public void run() {
            invalidateState();
            publishStatus();
            if (anyGap()) main.postDelayed(this, 500);
        }
    };

    private boolean anyGap() {
        long now = SystemClock.elapsedRealtime();
        return pendingSeek.open(now) || !intentLine().isEmpty() || playIntent.isOpen() || volumeIntent.isOpen() || speedIntent.isOpen() || itemIntent.isOpen() || queueIntent.isOpen();
    }

    /** A control was used: re-read the state and status now and every half second while a gap is open (the cue appears after 300 ms). */
    private void tickIntents() {
        main.removeCallbacks(seekTick);
        main.postDelayed(seekTick, 350);
    }

    private void askItem(int index) {
        if (index < 0 || index >= snap.entries.size()) return;
        ScreenSnapshot.Entry e = snap.entries.get(index);
        itemIntent.ask(PlayerIntents.pack(e.queueItemId, e.title));
        tickIntents();
    }
    private long generation;
    private final PositionDrift.Samples samples = new PositionDrift.Samples();
    private boolean reading;
    private String commandLine = "";
    private long commandLineAt;
    /** When the workout's lock last refused a play (elapsed ms), 0 for never: the next play inside PLAY_ANYWAY_MS asks to override. */
    private long governedAt;
    private String shownLine;
    /** Failed reads in a row; while 1..MISS_LIMIT-1 the last good answer stays, without commands. */
    private int misses;
    private long firstMissAt;
    private String missLine = "";

    ScreenPlayer(Looper looper, Executor reads, Executor commands, Link link, Status status) {
        super(looper);
        this.main = new Handler(looper);
        this.reads = reads;
        this.commandsOut = commands;
        this.link = link;
        this.status = status;
    }

    /** Points the player at a screen. The previous screen's answers still in flight are dropped. */
    void setScreen(String device, String name) { setScreen(device, name, null, 0); }

    /**
     * As above, starting from what the screen was last seen doing ({@code seed}, read at
     * {@code seedAt} on the elapsed clock: the picker's check or the remote's last read),
     * shown greyed (no commands) until this screen's first read, instead of nothing.
     */
    void setScreen(String device, String name, ScreenSnapshot seed, long seedAt) {
        if (device != null && device.equals(this.device)) {
            // The same screen, perhaps with its real name now (the list loaded after the pick).
            if (name != null && !name.isEmpty() && !name.equals(device) && !name.equals(this.name)) {
                this.name = name;
                invalidateState();
                shownLine = null;
                publishStatus();
            }
            refresh();
            return;
        }
        generation++;
        samples.advance();
        pendingSeek = new PendingSeek();
        progress = new RemoteProgress();
        stalled = false;
        askedSong = null;
        this.device = device;
        this.name = name == null || name.isEmpty() ? String.valueOf(device) : name;
        boolean seeded = seed != null && !seed.failed();
        sessionId = dispatchId = "";
        snap = seeded ? seed : ScreenSnapshot.unreachable();
        document = null;
        screens = controls = doing = "";
        snapAt = seeded ? seedAt : SystemClock.elapsedRealtime();
        unconfirmed = seeded;
        reading = false;
        commandLine = "";
        misses = 0;
        missLine = "";
        Log.i(TAG, "remote screen " + device);
        invalidateState();
        // Not the previous screen's line: say what is happening until this one answers.
        shownLine = null;
        shownLocked = lockedWords();
        shownContext = contextWords();
        String line = seeded ? "Checking " + this.name + "…" : "Connecting to " + this.name + "…";
        status.changed(line);
        shownLine = line;
        refresh();
    }

    /** The screen's short name and preposition (devices.yml, from the screens list): its status line names it so. */
    void setPlace(String shortName, String preposition) {
        String now = ScreenSnapshot.place(name, shortName, preposition);
        if (now.equals(place)) return;
        place = now;
        shownLine = null;
        if (device != null) publishStatus();
    }

    /** The shown answer is a remembered one, not yet read from the screen: shown greyed, no commands. */
    private boolean unconfirmed;

    String device() { return device; }

    /** The shown answer was read from the screen (not a remembered stand-in, not the placeholder before the first read). */
    boolean answered() { return device != null && !unconfirmed && !snap.failed(); }

    String screenName() { return name; }

    ScreenSnapshot snapshot() { return snap; }

    /** Reads the screen's session once; a read already in flight is not doubled. */
    void refresh() {
        if (device == null || reading) return;
        reading = true;
        final long sampleGeneration = samples.generation();
        final long gen = generation;
        final String target = device;
        reads.execute(() -> {
            long observedMs = SystemClock.elapsedRealtime();
            Answer answer = read(target);
            main.post(() -> {
                if (gen != generation) return;
                reading = false;
                if (samples.accept(sampleGeneration, observedMs)) apply(answer);
            });
        });
    }

    /** One read of the screen: its session, and the document open on it (null for none). */
    private static final class Answer {
        final ScreenSnapshot snapshot;
        final DeviceSurface.Reading document;
        final String screens, controls, doing, session, dispatch;
        Answer(ScreenSnapshot snapshot, DeviceSurface.Reading document, String screens, String controls, String doing, JSONObject raw) {
            this.dispatch = MoveSource.dispatchOf(raw);
            this.session = raw == null ? "" : raw.optString("sessionId");
            this.snapshot = snapshot;
            this.document = document;
            this.screens = screens;
            this.controls = controls;
            this.doing = doing;
        }
    }

    private Answer read(String target) {
        try {
            JSONObject reply = link.session(target);
            return new Answer(ScreenSnapshot.parse(reply), readingOf(reply), reply.optString("screens", ""),
                    reply.optJSONObject("controls") == null ? "" : reply.optJSONObject("controls").toString(), reply.optString("doing", ""), reply.optJSONObject("snapshot"));
        } catch (dev.daysidestation.dayside.api.PayloadPort.NotReadyException starting) {
            return new Answer(ScreenSnapshot.unreachable("Starting up…"), null, "", "", "", null);
        } catch (Exception unreachable) {
            return new Answer(ScreenSnapshot.unreachable(), null, "", "", "", null);
        }
    }

    /** The document a session answer says is open: only a screen that is on (200) shows one. */
    static DeviceSurface.Reading readingOf(JSONObject reply) {
        return reply == null || reply.optInt("status", 0) != 200 ? null : DeviceSurface.Reading.of(reply.optJSONObject("snapshot"));
    }

    private void apply(Answer read) {
        ScreenSnapshot answer = read.snapshot;
        if (unconfirmed) {
            // The remembered answer was a stand-in: whatever the screen says now replaces it.
            unconfirmed = false;
            snap = ScreenSnapshot.unreachable();
        }
        if (answer.failed()) {
            if (misses == 0) firstMissAt = SystemClock.elapsedRealtime();
            misses++;
            missLine = answer.statusLine(name);
            reportIntents(snap, SystemClock.elapsedRealtime(), true);
            boolean keep = misses < MISS_LIMIT || SystemClock.elapsedRealtime() - firstMissAt < MISS_KEEP_MS;
            if (keep && !snap.failed() && snap.reach != ScreenSnapshot.Reach.NOT_ON && device != null) {
                // Keep showing what the screen last said; commands wait until it answers again.
                pendingSeek.onSnapshot(spot.ms(), snap.state, SystemClock.elapsedRealtime(), false);
                Log.w(TAG, "remote read failed " + misses + "/" + MISS_LIMIT + ", keeping the last answer");
                invalidateState();
                publishStatus();
                return;
            }
        } else {
            misses = 0;
            missLine = "";
        }
        ScreenSnapshot.Entry before = snap.currentEntry(), now = answer.currentEntry();
        // The same snapshot read again (a speaker's, between its heartbeats) is no news of the position: re-based on
        // it, the bar went back to the old position and stood there as "stalled" until the next heartbeat jumped it on.
        boolean repeat = ScreenSnapshot.sameReport(snap, answer);
        if (!sessionId.equals(read.session) || !dispatchId.equals(read.dispatch) || (before == null ? now != null : now == null
                || !before.queueItemId.equals(now.queueItemId) || !before.contentId.equals(now.contentId))) {
            sessionId = read.session;
            dispatchId = read.dispatch;
            samples.advance();
            pendingSeek = new PendingSeek();
            progress = new RemoteProgress();
            spot.newItem();
            repeat = false;
        }
        long nowMs = SystemClock.elapsedRealtime();
        if (!repeat) spot.onAnswer(answer.positionGiven, answer.positionMs, progress.positionAt(nowMs, spot.ms(), snapAt, before == null ? 0 : before.durationMs));
        snap = answer;
        document = read.document;
        screens = read.screens;
        controls = read.controls;
        doing = read.doing;
        if (!repeat) snapAt = nowMs;
        reportIntents(answer, nowMs, false);
        if (!repeat) {
            progress.onAnswer(now == null ? "" : now.queueItemId, "playing".equals(answer.state) && answer.online(), spot.ms(), snapAt);
            stalled = "playing".equals(answer.state) && !progress.moving();
        }
        pendingSeek.onSnapshot(spot.ms(), answer.state, nowMs, moving());
        invalidateState();
        publishStatus();
    }

    /** Whether the share on the screen is one this phone started (it has the hand-off's art and by-line). */
    private boolean startedHere() {
        ScreenSnapshot.Entry e = snap.currentEntry();
        return e != null && ScreenShareHint.of(e) != null;
    }

    /** Feeds an answer (or the loss of contact) to each control's intent. */
    private void reportIntents(ScreenSnapshot answer, long at, boolean lost) {
        boolean buffering = "buffering".equals(answer.state) || "loading".equals(answer.state) || "stalled".equals(answer.state);
        String by = overriddenBy(answer);
        ScreenSnapshot.Entry e = answer.currentEntry();
        playIntent.report(ScreenCommands.playWhenReady(answer), at, buffering, lost, by);
        if (answer.rate > 0) speedIntent.report(answer.rate, at, false, lost, by);
        if (answer.volume >= 0) volumeIntent.report(answer.volume, at, false, lost, by);
        itemIntent.report(e == null ? "" : PlayerIntents.pack(e.queueItemId, e.title), at, buffering, lost, by);
        queueIntent.report(queueOrder(answer), at, false, lost, by);
    }

    private static String queueOrder(ScreenSnapshot s) {
        String[] ids = new String[s.entries.size()];
        for (int i = 0; i < ids.length; i++) ids[i] = s.entries.get(i).queueItemId;
        return PlayerIntents.order(ids);
    }

    /** The entries as the queue should read now: in the order a pending edit asked for (a moved row in its new place, a removed one gone), else the screen's. */
    private java.util.List<ScreenSnapshot.Entry> shownEntries() {
        if (askedSong != null) {
            // Next on a picture's own music: the song asked for stands in for the one the screen still reports.
            boolean waiting = itemIntent.isOpen() && itemIntent.intent().equals(PlayerIntents.pack(askedSong.queueItemId, askedSong.title));
            if (waiting && !snap.songs.isEmpty()) return java.util.Collections.singletonList(askedSong);
            if (!waiting) askedSong = null;
        }
        String actual = queueOrder(snap);
        String shown = queueIntent.shown(actual);
        if (shown.equals(actual)) return snap.entries;
        java.util.Map<String, ScreenSnapshot.Entry> byId = new java.util.LinkedHashMap<>();
        for (ScreenSnapshot.Entry e : snap.entries) byId.put(e.queueItemId, e);
        java.util.List<ScreenSnapshot.Entry> out = new java.util.ArrayList<>();
        for (String id : shown.isEmpty() ? new String[0] : shown.split(",")) { ScreenSnapshot.Entry e = byId.remove(id); if (e != null) out.add(e); }
        return out.isEmpty() && !shown.isEmpty() ? snap.entries : out;
    }

    /** Who changed it when the screen's note says someone else did ("Paused by the TV remote"); "" when it was this phone or nobody. */
    static String overriddenBy(ScreenSnapshot s) {
        String note = s.note == null ? "" : s.note;
        boolean someoneElse = ("paused".equals(s.noteKind) || "stopped".equals(s.noteKind) || "replaced".equals(s.noteKind))
                && !note.isEmpty() && !note.toLowerCase(java.util.Locale.ROOT).contains("phone");
        if (!someoneElse) return "";
        int by = note.toLowerCase(java.util.Locale.ROOT).indexOf(" by ");
        return by < 0 ? note : note.substring(by + 4);
    }

    /** The words of whichever control has a gap open now: seek first, then play, volume, item. */
    private String intentLine() {
        long now = SystemClock.elapsedRealtime();
        String line = pendingSeek.line(now);
        if (line.isEmpty()) line = playIntent.line(name);
        if (line.isEmpty()) line = volumeIntent.line(name);
        if (line.isEmpty()) line = speedIntent.line(name);
        if (line.isEmpty()) line = itemIntent.line(name);
        if (line.isEmpty()) line = queueIntent.line(name);
        return line;
    }

    /** What the screen is doing now (idle, off, …): the player shows a different stage for each. */
    // A held snapshot preserves the item, but its reach (including IDLE) is stale.
    ScreenSnapshot.Reach reach() { return misses > 0 ? ScreenSnapshot.Reach.UNREACHABLE : snap.reach; }

    /** The controls the target refuses (config.locked), as a comma list for the session extras; "" for none. */
    String lockedWords() { return lockedWords(snap.locked); }

    static String lockedWords(java.util.Set<String> locked) {
        java.util.List<String> sorted = new java.util.ArrayList<>(locked);
        java.util.Collections.sort(sorted);
        return String.join(",", sorted);
    }

    /** The current item's show and season (ShowContext.encode) for the session extras; "" for none. */
    String contextWords() { return snap.context.encode(); }

    /** The rate this phone last asked for, and the queue item it asked on ("" for none). */
    private float askedRate = -1f;
    private String askedOn = "";

    /**
     * The screen's rate as it reports it (never the intent the player shows), the rate this phone asked for on the
     * item playing now (-1 for none: another item, or never asked) and whether that change is still on its way:
     * SpeedChip.encode, for the session extras. The speed chip shows the actual rate and says when it differs.
     */
    String rateWords() {
        ScreenSnapshot.Entry on = snap.currentEntry();
        boolean sameItem = on != null && !askedOn.isEmpty() && askedOn.equals(on.queueItemId);
        return SpeedChip.encode(snap.rate, sameItem ? askedRate : -1f, speedIntent.isOpen());
    }

    /** The rate report last published with the line. */
    private String shownRate = "";

    /** The screen's picture as it reports it, for the session extras: "fit,fullscreen" (DisplayReport.decode). */
    String displayWords() { return DisplayReport.encode(snap.fit, snap.fullscreen); }

    /** The picture report last published with the line. */
    private String shownDisplay = "";

    /** The document open on the screen, for the session extras; "" for none (DeviceSurface.Reading.decode). */
    String readingWords() { return DeviceSurface.Reading.encode(document); }

    /** The document last published with the line. */
    private String shownDocument = "";
    String screensWords() { return screens; }

    String doingWords() { return doing; }
    String controlsWords() { return controls; }

    /** The screens last published with the line. */
    private String shownScreens = "", shownDoing = "";
    /** Whether Play anyway was on offer when the line was last published. */
    private boolean shownOffer;

    /** The context last published with the line. */
    private String shownContext = "";
    private boolean shownNextSong;

    /** The locked list last published with the line: a change is published even when the line is the same. */
    private String shownLocked;
    /** The reach last published with the line. */
    private String shownReach = "";

    private void publishStatus() {
        String line = unconfirmed ? "Checking " + name + "…"
                : misses > 0 && !missLine.isEmpty() ? missLine
                : !intentLine().isEmpty() ? intentLine()
                : !commandLine.isEmpty() && SystemClock.elapsedRealtime() - commandLineAt < COMMAND_LINE_MS
                ? commandLine : snap.statusLine(name, startedHere(), place);
        boolean offer = playAnywayOffered(), nextSong = nextSongOffered();
        String locked = lockedWords(), reach = reach().name(), context = contextWords(), rate = rateWords(), display = displayWords(), open = readingWords();
        // The reach rides with the line (Now playing's header reads it): a ready screen's line is the same
        // before and after its first answer, so a change of reach alone is published too. So does the item's
        // show and season (View season / View show), which change with the item and not the line.
        if (line.equals(shownLine) && locked.equals(shownLocked) && reach.equals(shownReach) && context.equals(shownContext)
                && rate.equals(shownRate) && display.equals(shownDisplay) && open.equals(shownDocument) && screens.equals(shownScreens) && doing.equals(shownDoing) && controls.equals(shownControls) && offer == shownOffer && nextSong == shownNextSong) return;
        shownNextSong = nextSong;
        shownRate = rate;
        shownDisplay = display;
        shownDocument = open;
        shownScreens = screens;
        shownDoing = doing;
        shownControls = controls;
        shownOffer = offer;
        shownLine = line;
        shownLocked = locked;
        shownReach = reach;
        shownContext = context;
        status.changed(line);
    }

    // ── the state Media3 reads ───────────────────────────────────────────────

    @Override protected State getState() {
        State.Builder b = new State.Builder()
                .setAvailableCommands(commands())
                .setDeviceInfo(new DeviceInfo(DeviceInfo.PLAYBACK_TYPE_REMOTE, 0, 100))
                .setDeviceVolume(volumeIntent.shown(Math.max(0, snap.volume)))
                .setPlaybackParameters(new androidx.media3.common.PlaybackParameters(speedIntent.shown(snap.rate > 0 ? snap.rate : 1f)))
                .setShuffleModeEnabled(snap.shuffle)
                .setRepeatMode(ScreenCommands.repeatMode(snap.repeat))
                .setSeekBackIncrementMs(CarControls.SEEK_STEP_MS)
                .setSeekForwardIncrementMs(CarControls.SEEK_STEP_MS)
                .setMaxSeekToPreviousPositionMs(previousWithinMs(placeRead()))
                .setPlayWhenReady(playIntent.shown(ScreenCommands.playWhenReady(snap)), Player.PLAY_WHEN_READY_CHANGE_REASON_REMOTE)
                .setPlaybackState(ScreenCommands.playbackState(snap));
        if ("error".equals(snap.state) && snap.online()) {
            b.setPlayerError(new PlaybackException(name + " could not play this", null,
                    PlaybackException.ERROR_CODE_REMOTE_ERROR));
        }
        if (!snap.entries.isEmpty()) {
            ImmutableList.Builder<MediaItemData> playlist = ImmutableList.builder();
            java.util.List<ScreenSnapshot.Entry> shownList = shownEntries();
            for (ScreenSnapshot.Entry e : shownList) playlist.add(item(e));
            b.setPlaylist(playlist.build());
            b.setCurrentMediaItemIndex(Math.max(0, shownIndex()));
            b.setContentPositionMs(position());
        }
        return b.build();
    }

    /** The item to show as current: the one asked for while a next or previous is open, else the screen's. */
    private int shownIndex() {
        ScreenSnapshot.Entry e = snap.currentEntry();
        String actual = e == null ? "" : PlayerIntents.pack(e.queueItemId, e.title);
        String shown = itemIntent.shown(actual);
        String id = shown.indexOf('|') < 0 ? shown : shown.substring(0, shown.indexOf('|'));
        java.util.List<ScreenSnapshot.Entry> list = shownEntries();
        for (int i = 0; i < list.size(); i++) if (list.get(i).queueItemId.equals(id)) return i;
        return snap.current;
    }

    private MediaItemData item(ScreenSnapshot.Entry e) {
        // The item's own line and collection when the screen reports them (itemCredits.mjs: "Hymn 10", "Hymns"), as
        // the phone's own player shows them; else, for audio, the screen's name as before.
        String by = e.video ? ScreenShareHint.byline(e, name) : !e.artist.isEmpty() ? e.artist : name;
        MediaMetadata.Builder meta = new MediaMetadata.Builder()
                .setTitle(e.title).setArtist(by).setDisplayTitle(e.title);
        if (!e.album.isEmpty()) meta.setAlbumTitle(e.album);
        java.util.Map<String, Object> said = itemExtras(e);
        said.put(MoveSource.SESSION, sessionId);
        said.put(MoveSource.DISPATCH, dispatchId);
        said.put(MoveSource.OCCURRENCE, e.queueItemId);
        if (e == askedSong) said.put(NodeItems.EXTRA_COMING_SONG, true);
        if (e == snap.currentEntry()) {
            if (!placeRead()) {
                said.put(NodeItems.EXTRA_PLACE_UNREAD, true);
                if (e.durationMs > 0) said.put(NodeItems.EXTRA_UNPLACED_LENGTH_MS, e.durationMs);
            }
            if (snap.volume < 0) said.put(NodeItems.EXTRA_VOLUME_UNREAD, true);
        }
        if (!said.isEmpty()) {
            android.os.Bundle extras = new android.os.Bundle();
            for (java.util.Map.Entry<String, Object> x : said.entrySet()) {
                Object v = x.getValue();
                if (v instanceof Boolean) extras.putBoolean(x.getKey(), (Boolean) v);
                else if (v instanceof Long) extras.putLong(x.getKey(), (Long) v);
                else if (v instanceof Integer) extras.putInt(x.getKey(), (Integer) v);
                else if (v instanceof Float) extras.putFloat(x.getKey(), (Float) v);
                else extras.putString(x.getKey(), String.valueOf(v));
            }
            meta.setExtras(extras);
        }
        meta.setStation(onScreen(device, stamp(e)));
        String art = ScreenShareHint.art(e);
        if (art.startsWith("https://")) meta.setArtworkUri(Uri.parse(art));
        MediaItem media = new MediaItem.Builder().setMediaId(e.mediaId()).setMediaMetadata(meta.build()).build();
        // No length while the place is not read: the system's card would draw a bar from 0:00.
        boolean timed = e.durationMs > 0 && (e != snap.currentEntry() || placeRead());
        return new MediaItemData.Builder(e.queueItemId)
                .setMediaItem(media)
                .setDurationUs(timed ? e.durationMs * 1000 : C.TIME_UNSET)
                .setIsSeekable(timed)
                .build();
    }

    /** A row's extras: what the screen says of its item beyond its title and art. Empty for none. Pure. */
    static java.util.Map<String, Object> itemExtras(ScreenSnapshot.Entry e) {
        // A text item carries its kind (and a talk its picture) as the phone's own queue does: Now playing shows
        // its text following the screen, and the preloader warms that text (spec 7.7).
        java.util.Map<String, Object> x = e.video ? new java.util.LinkedHashMap<>() : textExtras(e);
        // A video says so (Now playing then shows its poster, not music's controls); a share this phone started keeps its own art.
        if (e.video) {
            x.put(NodeItems.EXTRA_VIDEO, true);
            if (!e.backdrop.isEmpty()) x.put(NodeItems.EXTRA_BACKDROP, e.backdrop);
            // The share the screen says the item carries (currentItem.share): Now playing follows a share by it, never by the id alone.
            if (e.share != null) {
                if (!e.share.jobId.isEmpty()) x.put(ShareRef.EXTRA_JOB, e.share.jobId);
                if (e.share.playlist()) {
                    x.put(ShareRef.EXTRA_PLAYLIST, e.share.playlistId);
                    x.put(ShareRef.EXTRA_INDEX, e.share.index);
                }
                // The screen's own provisional frame (currentItem.share.upgrade): the phone's HD mark mirrors it exactly.
                if (e.share.upgrade) {
                    x.put(ShareRef.EXTRA_UPGRADE, true);
                    x.put(ShareRef.EXTRA_UPGRADE_PROGRESS, e.share.upgradeProgress);
                }
            }
        }
        // Its place in its series (currentItem.series): the remote's context block says it as the phone does.
        if (!e.series.isEmpty()) x.put(SeriesLine.EXTRA, e.series);
        String facts = factsExtra(e);
        if (facts != null) x.put(MediaFacts.EXTRA, facts);
        return x;
    }

    /** A screen item's text extras ({@link TextFields}): its kind, and the picture for a talk; empty for anything else. Pure. */
    static java.util.Map<String, Object> textExtras(ScreenSnapshot.Entry e) {
        java.util.Map<String, Object> x = new java.util.LinkedHashMap<>();
        if (e == null || e.textKind.isEmpty()) return x;
        x.put(TextFields.EXTRA_TEXT, e.textKind);
        if (e.picture) x.put(TextFields.EXTRA_PICTURE, true);
        return x;
    }

    /** What home says the item is, as its extra: read as the phone's own item's is (NodeItems.media). Null for nothing said; written out once per entry (MediaFacts.encode). Pure. */
    static String factsExtra(ScreenSnapshot.Entry e) { return e.media == MediaFacts.NONE ? null : e.media.encode(); }

    /**
     * What an item's extras say that can change while it plays, as a compared metadata value nothing draws; null for
     * none. Media3 compares metadata without its extras, so an item whose only change is its share's upgrade (the
     * screen's swap dropping it, or its progress) or home's words (they can come after the item) would reach no
     * controller. The two parts stand side by side, so neither hides a change of the other. Pure.
     */
    static String stamp(ScreenSnapshot.Entry e) {
        String upgrade = upgradeStamp(e.share), facts = factsExtra(e);
        if (facts == null) return upgrade;
        String said = "facts:" + Integer.toHexString(facts.hashCode());
        return upgrade == null ? said : upgrade + " " + said;
    }

    /**
     * The stamp with the screen the item was read from in front. Two screens can hold the same item (a Move's source
     * and its target), and a controller sees the last screen's item until this one's is read. Pure.
     */
    static String onScreen(String device, String stamp) {
        return "on:" + device + (stamp == null ? "" : " " + stamp);
    }

    /** Whether an item's stamp ({@link #onScreen}) says it was read from this screen. Pure. */
    static boolean isOn(CharSequence station, String device) {
        String on = "on:" + device, s = station == null ? "" : station.toString();
        return s.equals(on) || s.startsWith(on + " ");
    }

    /** A share's upgrade as a compared metadata value: null with none, else its whole percent (or "?" when unknown). Pure. */
    static String upgradeStamp(ShareRef share) {
        if (share == null || !share.upgrade) return null;
        return "hd:" + (share.upgradeProgress < 0 ? "?" : String.valueOf(Math.round(share.upgradeProgress * 100)));
    }

    /** The screen's position carried forward while it plays; capped at the item's length. */
    private boolean moving() {
        return misses == 0 && "playing".equals(snap.state) && snap.online() && !stalled;
    }

    /** Whether where the item is is known: said by the screen, or asked for here a moment ago. */
    private boolean placeRead() { return spot.known() || pendingSeek.held(SystemClock.elapsedRealtime()); }

    /** Previous goes to the item before up to this far in, else it starts this one again: always, when the place is not read. Pure. */
    static long previousWithinMs(boolean placeRead) { return placeRead ? C.DEFAULT_MAX_SEEK_TO_PREVIOUS_POSITION_MS : -1; }

    /** What may be asked now: no place on the bar while the item's own is not read. Pure. */
    static java.util.Set<Integer> offeredAt(java.util.Set<Integer> commands, boolean placeRead) {
        if (placeRead) return commands;
        java.util.Set<Integer> c = new java.util.LinkedHashSet<>(commands);
        c.remove(COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM);
        return c;
    }

    private PositionSupplier position() {
        // Carried forward only while the screen's own reports move (or it says 0 while playing); a screen
        // stuck at one position is shown stuck, not ticking up and snapping back at every answer.
        boolean moving = moving();
        ScreenSnapshot.Entry current = snap.currentEntry();
        long nowMs = SystemClock.elapsedRealtime();
        if (pendingSeek.held(nowMs)) {
            long at = pendingSeek.shown(spot.ms(), nowMs);
            // Arrived without proof (the screen's clock is not trusted): the target, then on from it while it plays.
            return pendingSeek.unconfirmed(nowMs) && moving
                    ? PositionSupplier.getExtrapolating(at, 1f) : PositionSupplier.getConstant(at);
        }
        long at = progress.positionAt(nowMs, spot.ms(), snapAt, current == null ? 0 : current.durationMs);
        return moving && spot.known() ? PositionSupplier.getExtrapolating(at, 1f) : PositionSupplier.getConstant(at);
    }

    /** What this target's command handler advertised (home's screen list, kept by Now playing); null when it said none. */
    private DeviceSurface.Capabilities capabilities() {
        return device == null ? null : DeviceSurface.Capabilities.parse(link.capabilities(device));
    }

    /** What the screen can be asked now: the declared capabilities of this target. */
    private Commands commands() {
        // While reads are failing, the last answer is shown but nothing is offered to send.
        Commands.Builder c = new Commands.Builder();
        for (int command : offeredAt(commandsFor(snap, device != null && misses == 0 && !unconfirmed, capabilities()), placeRead())) c.add(command);
        return c.build();
    }

    /** Every command that acts on what plays; the device's volume is not one. */
    private static final java.util.Set<Integer> TRANSPORT = java.util.Collections.unmodifiableSet(new java.util.HashSet<>(java.util.Arrays.asList(
            COMMAND_PLAY_PAUSE, COMMAND_STOP, COMMAND_SEEK_TO_NEXT, COMMAND_SEEK_TO_NEXT_MEDIA_ITEM, COMMAND_SEEK_TO_PREVIOUS,
            COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM, COMMAND_SEEK_BACK, COMMAND_SEEK_FORWARD, COMMAND_SEEK_TO_MEDIA_ITEM,
            COMMAND_SEEK_TO_DEFAULT_POSITION, COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM, COMMAND_SET_SPEED_AND_PITCH,
            COMMAND_CHANGE_MEDIA_ITEMS, COMMAND_SET_SHUFFLE_MODE, COMMAND_SET_REPEAT_MODE)));

    /**
     * What the screen can be asked now, as Player.COMMAND_ values (plain ints: Media3's Commands is backed by an
     * Android class a JVM test cannot read). {@code sendable}: a target is set and its reads are good.
     */
    static java.util.Set<Integer> commandsFor(ScreenSnapshot snap, boolean sendable) {
        return commandsFor(snap, sendable, null);
    }

    /**
     * As above, narrowed to what the target's command handler advertised ({@code caps}, home's screen list; null when
     * it said none: today's guess). Capabilities only take away, never add (protocol step 4: the phone never offers a
     * control outside them). Each Media3 command is the word its tap sends: Next is {@code skipNext}, a queue tap
     * {@code jump}, an edit {@code remove}/{@code clear}/{@code reorder}, shuffle and repeat their config settings.
     */
    static java.util.Set<Integer> commandsFor(ScreenSnapshot snap, boolean sendable, DeviceSurface.Capabilities caps) {
        java.util.Set<Integer> c = guessedCommands(snap, sendable);
        boolean hasPrevious = snap.current > 0;
        boolean playing = ScreenCommands.playWhenReady(snap);
        // What plays says what it takes now: a narrower list than the screen's own.
        // One that may be paused may be played: the list follows the state a moment later, and the button must not go dead.
        if (!snap.takes("pause") && !snap.takes("play")) c.remove(COMMAND_PLAY_PAUSE);
        if (!snap.takes("skipNext")) c.removeAll(java.util.Arrays.asList(COMMAND_SEEK_TO_NEXT, COMMAND_SEEK_TO_NEXT_MEDIA_ITEM));
        if (!snap.takes("skipPrev")) {
            c.remove(COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM);
            if (hasPrevious) c.remove(COMMAND_SEEK_TO_PREVIOUS);
        }
        // An empty list: nothing may be done to it, the controls with no word of their own included.
        if (snap.actions != null && snap.actions.isEmpty()) c.removeAll(TRANSPORT);
        if (caps == null) return c;
        java.util.Set<Integer> kept = new java.util.LinkedHashSet<>();
        for (int command : c) if (advertised(command, caps, hasPrevious, playing)) kept.add(command);
        return kept;
    }

    /** What is on can be played or paused: false for an open magazine. A lost connection changes nothing here. */
    boolean takesPlayPause() { return snap.takes("play") || snap.takes("pause"); }

    /**
     * Next for a picture's own music (ScreenSnapshot.songs): its songs are not in the queue, and Media3 drops a
     * Next with no next item, so it is never one of {@link #commandsFor}'s; Now playing and the mini player send it
     * with {@link #nextSong}. False when the queue has its own Next.
     */
    static boolean offersNextSong(ScreenSnapshot snap, boolean sendable, DeviceSurface.Capabilities caps) {
        return sendable && snap.online() && !snap.entries.isEmpty() && snap.songs.size() > 1
                && !TransportRow.hasNext(snap.current, snap.entries.size(), snap.repeat)
                && snap.takes("skipNext") && (caps == null || caps.has("transport", "skipNext"));
    }

    boolean nextSongOffered() { return offersNextSong(snap, device != null && misses == 0 && !unconfirmed, capabilities()); }

    /** The song asked for with Next, shown at once as a queue's next item is, until the screen reports it. */
    private ScreenSnapshot.Entry askedSong;

    void nextSong() {
        if (!nextSongOffered()) return;
        ScreenSnapshot.Entry shown = itemIntent.isOpen() && askedSong != null ? askedSong : snap.currentEntry();
        ScreenSnapshot.Entry next = songAfter(snap.songs, shown);
        if (next != null) {
            askedSong = next;
            itemIntent.ask(PlayerIntents.pack(next.queueItemId, next.title));
            pendingSeek.begin(0, SystemClock.elapsedRealtime());
            tickIntents();
        }
        send(ScreenCommands.nextSong(device), null);
        // Not a Media3 command, so nothing redraws by itself.
        invalidateState();
        publishStatus();
    }

    /** The song after {@code shown}, so a second press goes on from the first; null past the songs the screen named. Pure. */
    static ScreenSnapshot.Entry songAfter(java.util.List<ScreenSnapshot.Entry> songs, ScreenSnapshot.Entry shown) {
        for (int i = 0; shown != null && i + 1 < songs.size(); i++) if (songs.get(i).contentId.equals(shown.contentId)) return songs.get(i + 1);
        return null;
    }

    /** Whether the target advertised the word this Media3 command sends; commands that send nothing are always kept. */
    private static boolean advertised(int command, DeviceSurface.Capabilities caps, boolean hasPrevious, boolean playing) {
        switch (command) {
            case COMMAND_PLAY_PAUSE: return caps.has("transport", playing ? "pause" : "play");
            case COMMAND_STOP: return caps.has("transport", "stop");
            case COMMAND_SEEK_TO_NEXT: case COMMAND_SEEK_TO_NEXT_MEDIA_ITEM: return caps.has("transport", "skipNext");
            case COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM: return caps.has("transport", "skipPrev");
            // Previous restarts the item or skips back (Media3 picks by position): both words unless nothing is before it.
            case COMMAND_SEEK_TO_PREVIOUS: return caps.has("transport", "seekAbs") && (!hasPrevious || caps.has("transport", "skipPrev"));
            case COMMAND_SEEK_BACK: case COMMAND_SEEK_FORWARD: return caps.has("transport", "seekRel");
            case COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM: case COMMAND_SEEK_TO_DEFAULT_POSITION: return caps.has("transport", "seekAbs");
            case COMMAND_SET_SPEED_AND_PITCH: return caps.has("transport", "rate");
            case COMMAND_SEEK_TO_MEDIA_ITEM: return caps.has("queue", "jump");
            case COMMAND_CHANGE_MEDIA_ITEMS:
                return caps.has("queue", "remove") || caps.has("queue", "clear") || caps.has("queue", "reorder");
            case COMMAND_SET_SHUFFLE_MODE: return caps.has("config", "shuffle");
            case COMMAND_SET_REPEAT_MODE: return caps.has("config", "repeat");
            case COMMAND_SET_DEVICE_VOLUME: case COMMAND_ADJUST_DEVICE_VOLUME:
            case COMMAND_SET_DEVICE_VOLUME_WITH_FLAGS: case COMMAND_ADJUST_DEVICE_VOLUME_WITH_FLAGS:
                return caps.has("config", "volume");
            default: return true;
        }
    }

    private static java.util.Set<Integer> guessedCommands(ScreenSnapshot snap, boolean sendable) {
        java.util.Set<Integer> c = new java.util.LinkedHashSet<>(java.util.Arrays.asList(
                COMMAND_GET_CURRENT_MEDIA_ITEM, COMMAND_GET_TIMELINE, COMMAND_GET_METADATA, COMMAND_GET_DEVICE_VOLUME));
        if (!sendable || !snap.online()) return c;
        // A volume the screen did not report is not guessed: a key press would set it from 0.
        if (snap.volume >= 0) {
            c.addAll(java.util.Arrays.asList(COMMAND_SET_DEVICE_VOLUME, COMMAND_ADJUST_DEVICE_VOLUME,
                    COMMAND_SET_DEVICE_VOLUME_WITH_FLAGS, COMMAND_ADJUST_DEVICE_VOLUME_WITH_FLAGS));
        }
        if (snap.entries.isEmpty()) return c;
        // Speed unless the screen cannot take it (a live stream, an embed, config.locked "rate"). A snapshot without
        // its rate still offers it (phone 381: the 1× slot on the living room TV took no tap); the chip says 1× then.
        if (!snap.rateLocked && !snap.locks("rate")) c.add(COMMAND_SET_SPEED_AND_PITCH);
        c.addAll(java.util.Arrays.asList(COMMAND_PLAY_PAUSE, COMMAND_STOP, COMMAND_SEEK_TO_PREVIOUS, COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM,
                COMMAND_SEEK_BACK, COMMAND_SEEK_FORWARD, COMMAND_SEEK_TO_MEDIA_ITEM, COMMAND_SEEK_TO_DEFAULT_POSITION));
        // A control the target says it cannot take (a hub speaker's config.locked) is not offered; a tap on a
        // queue entry still jumps (COMMAND_SEEK_TO_MEDIA_ITEM above), only editing the queue is gone.
        if (!snap.locks("queueEdit")) c.add(COMMAND_CHANGE_MEDIA_ITEMS);
        if (!snap.locks("shuffle")) c.add(COMMAND_SET_SHUFFLE_MODE);
        if (!snap.locks("repeat")) c.add(COMMAND_SET_REPEAT_MODE);
        ScreenSnapshot.Entry current = snap.currentEntry();
        // Next only when something follows the current item (a share is a one-item queue): never a live button that does nothing.
        if (TransportRow.hasNext(snap.current, snap.entries.size(), snap.repeat)) {
            c.add(COMMAND_SEEK_TO_NEXT);
            c.add(COMMAND_SEEK_TO_NEXT_MEDIA_ITEM);
        }
        if (current != null && current.durationMs > 0) c.add(COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM);
        return c;
    }

    // ── what Media3 asks of it ───────────────────────────────────────────────

    @Override protected ListenableFuture<?> handleSetPlayWhenReady(boolean playWhenReady) {
        playIntent.ask(playWhenReady);
        tickIntents();
        // Play anyway: a play pressed again right after the workout's lock refused one asks home to lift it. The
        // screen decides: it asks for a fingerprint at its own reader and plays only on a match.
        if (playWhenReady && playAnywayArmed(governedAt, SystemClock.elapsedRealtime())) {
            governedAt = 0;
            commandLine = "Touch the fingerprint reader at " + name + " to play anyway";
            commandLineAt = SystemClock.elapsedRealtime();
            return send(ScreenCommands.playAnyway(device), "play-anyway");
        }
        return send(ScreenCommands.playWhenReady(device, playWhenReady), "play-pause");
    }

    @Override protected ListenableFuture<?> handlePrepare() {
        refresh();
        return Futures.immediateVoidFuture();
    }

    @Override protected ListenableFuture<?> handleStop() {
        return send(ScreenCommands.stop(device));
    }

    @Override protected ListenableFuture<?> handleRelease() {
        generation++;
        samples.advance();
        device = null;
        return Futures.immediateVoidFuture();
    }

    @Override protected ListenableFuture<?> handleSeek(int mediaItemIndex, long positionMs, int seekCommand) {
        samples.advance();
        // Next and previous: the new item is shown at once ("Starting <title>…") until the screen reports it.
        int cur = snap.current;
        int asked = -1;
        if (seekCommand == COMMAND_SEEK_TO_NEXT || seekCommand == COMMAND_SEEK_TO_NEXT_MEDIA_ITEM) asked = cur + 1;
        else if (seekCommand == COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM || (seekCommand == COMMAND_SEEK_TO_PREVIOUS && mediaItemIndex != cur)) asked = cur - 1;
        else if (seekCommand == COMMAND_SEEK_TO_MEDIA_ITEM && mediaItemIndex != cur) asked = mediaItemIndex;
        if (asked >= 0) {
            askItem(asked);
            // The new item is shown from its start, not at the old item's place against the new length.
            pendingSeek.begin(0, SystemClock.elapsedRealtime());
        }
        // A seek within the item: the bar stays at the target until the screen has really moved there.
        if ((seekCommand == COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM || (seekCommand == COMMAND_SEEK_TO_MEDIA_ITEM && mediaItemIndex == getCurrentMediaItemIndex()))
                && positionMs >= 0) {
            pendingSeek.begin(positionMs, SystemClock.elapsedRealtime());
            tickIntents();
            publishStatus();
        }
        return send(ScreenCommands.seek(device, shownIds(), getCurrentMediaItemIndex(), mediaItemIndex, positionMs, seekCommand));
    }

    @Override protected ListenableFuture<?> handleRemoveMediaItems(int fromIndex, int toIndex) {
        queueIntent.ask(PlayerIntents.order(PlayerIntents.afterRemove(shownIds(), fromIndex, toIndex)));
        tickIntents();
        return sendAll(ScreenCommands.remove(device, shownIds(), fromIndex, toIndex));
    }

    @Override protected ListenableFuture<?> handleMoveMediaItems(int fromIndex, int toIndex, int newIndex) {
        queueIntent.ask(PlayerIntents.order(PlayerIntents.afterMove(shownIds(), fromIndex, toIndex, newIndex)));
        tickIntents();
        return send(ScreenCommands.move(device, shownIds(), fromIndex, toIndex, newIndex));
    }

    @Override protected ListenableFuture<?> handleSetShuffleModeEnabled(boolean enabled) {
        return send(ScreenCommands.shuffle(device, enabled));
    }

    @Override protected ListenableFuture<?> handleSetRepeatMode(int repeatMode) {
        return send(ScreenCommands.repeat(device, repeatMode));
    }

    @Override protected ListenableFuture<?> handleSetPlaybackParameters(androidx.media3.common.PlaybackParameters parameters) {
        speedIntent.ask(parameters.speed);
        // The rate this phone asked for on this item: the speed chip's measure until the item changes.
        ScreenSnapshot.Entry on = snap.currentEntry();
        askedRate = parameters.speed;
        askedOn = on == null ? "" : on.queueItemId;
        tickIntents();
        return send(ScreenCommands.rate(device, parameters.speed), "speed");
    }

    @Override protected ListenableFuture<?> handleSetDeviceVolume(int deviceVolume, int flags) {
        volumeIntent.ask(deviceVolume);
        tickIntents();
        return send(ScreenCommands.volume(device, deviceVolume), "volume");
    }

    @Override protected ListenableFuture<?> handleIncreaseDeviceVolume(int flags) {
        volumeIntent.ask(Math.min(100, getDeviceVolume() + ScreenCommands.VOLUME_STEP));
        tickIntents();
        // From what is shown (it already carries earlier presses), not the last answer.
        return send(ScreenCommands.volume(device, getDeviceVolume() + ScreenCommands.VOLUME_STEP), "volume");
    }

    @Override protected ListenableFuture<?> handleDecreaseDeviceVolume(int flags) {
        volumeIntent.ask(Math.max(0, getDeviceVolume() - ScreenCommands.VOLUME_STEP));
        tickIntents();
        return send(ScreenCommands.volume(device, getDeviceVolume() - ScreenCommands.VOLUME_STEP), "volume");
    }

    /**
     * The queue ids in the order the controller shows them: the list a tapped index means.
     * Media3 calls a handler before it applies its placeholder, so this is what the person
     * saw, not the latest answer (which may have moved) nor an earlier one.
     */
    private List<String> shownIds() {
        Timeline timeline = getCurrentTimeline();
        List<String> ids = new java.util.ArrayList<>(timeline.getWindowCount());
        Timeline.Window window = new Timeline.Window();
        for (int i = 0; i < timeline.getWindowCount(); i++) ids.add(String.valueOf(timeline.getWindow(i, window).uid));
        return ids;
    }

    private ListenableFuture<?> sendAll(List<JSONObject> requests) {
        if (requests.isEmpty()) return Futures.immediateVoidFuture();
        ListenableFuture<?> last = null;
        for (JSONObject r : requests) last = send(r);
        return last;
    }

    /**
     * One command, then one read of the session; the future completes on the main thread
     * with the screen's answer applied. A reply for a screen no longer targeted is dropped.
     */
    private ListenableFuture<?> send(JSONObject request) {
        return send(request, null);
    }

    /**
     * @param kind commands of one kind supersede each other (play/pause, volume): of several
     *             still waiting, only the newest is sent. Null: every one is sent, in order.
     */
    private ListenableFuture<?> send(JSONObject request, String kind) {
        if (request == null || device == null) return Futures.immediateVoidFuture();
        SettableFuture<Void> done = SettableFuture.create();
        final long gen = generation;
        final String target = device;
        final long sampleGeneration = samples.generation();
        final String what = request.optString("command") + " " + request.optString("action", request.optString("queueOp", ""));
        final long mine = sequence.incrementAndGet();
        final long queuedAt = SystemClock.elapsedRealtime();
        if (kind != null) newest.put(kind, mine);
        commandsOut.execute(() -> {
            boolean superseded = kind != null && newest.getOrDefault(kind, mine) != mine;
            boolean stale = SystemClock.elapsedRealtime() - queuedAt > STALE_COMMAND_MS;
            if (superseded || stale) {
                Log.i(TAG, "remote command " + what.trim() + " not sent: " + (superseded ? "superseded" : "waited too long"));
                main.post(() -> {
                    if (stale && !superseded && gen == generation) {
                        commandLine = "Too slow to send; try again";
                        commandLineAt = SystemClock.elapsedRealtime();
                        publishStatus();
                    }
                    done.set(null);
                });
                return;
            }
            JSONObject reply;
            try {
                reply = link.command(request);
            } catch (Exception unreachable) {
                reply = null;
            }
            JSONObject answered = reply;
            long answeredAt = SystemClock.elapsedRealtime();
            main.post(() -> { if (gen == generation && sampleGeneration == samples.generation()) { noteCommand(what, answered); acknowledge(request, answered); } });
            // The read is the reads' work: the next tap's command goes out meanwhile.
            settle(CommandSettle.of(request), gen, sampleGeneration, target, answeredAt, done);
        });
        return done;
    }

    /**
     * Reads the screen until it shows the command done or CommandSettle's deadline passes;
     * the button keeps its new state (Media3's placeholder) until then.
     */
    private void settle(CommandSettle want, long gen, long sampleGeneration, String target, long answeredAt, SettableFuture<Void> done) {
        reads.execute(() -> {
            long observedMs = SystemClock.elapsedRealtime();
            Answer after = read(target);
            main.post(() -> {
                if (gen != generation || sampleGeneration != samples.generation()) { done.set(null); return; }
                if (want.again(after.snapshot, SystemClock.elapsedRealtime() - answeredAt)) {
                    main.postDelayed(() -> settle(want, gen, sampleGeneration, target, answeredAt, done), CommandSettle.READ_EVERY_MS);
                    return;
                }
                // Settled (or out of time). The answer is taken first (invalidateState waits while
                // the command is pending); ending the future then shows it in place of the placeholder.
                if (samples.accept(sampleGeneration, observedMs)) apply(after);
                done.set(null);
            });
        });
    }

    /** The screen took the command: its control's intent now expects the screen to move (Intent.acknowledged). */
    private void acknowledge(JSONObject request, JSONObject reply) {
        if (!ScreenCommands.acked(reply)) return;
        switch (ScreenCommands.controlOf(request)) {
            case "play": playIntent.acknowledged(); break;
            case "volume": volumeIntent.acknowledged(); break;
            case "speed": speedIntent.acknowledged(); break;
            case "item": itemIntent.acknowledged(); break;
            case "seek": pendingSeek.intent(SystemClock.elapsedRealtime()).acknowledged(); break;
            case "queue": queueIntent.acknowledged(); break;
            default: break;
        }
    }

    private void noteCommand(String what, JSONObject reply) {
        String line = commandLine(reply, name);
        if (isGoverned(reply)) governedAt = SystemClock.elapsedRealtime();
        Log.i(TAG, "remote command " + what.trim() + " -> "
                + (reply == null ? "unreachable" : reply.optInt("status", 0) + " " + reply.optString("code", "")).trim());
        if (line.isEmpty()) return;
        commandLine = line;
        commandLineAt = SystemClock.elapsedRealtime();
    }

    /** How long after the workout's lock refused a play a second play asks to play anyway. */
    static final long PLAY_ANYWAY_MS = 20_000;

    /** The screen refused a play because the workout has the video locked (its ack code GOVERNED, home's 502). */
    static boolean isGoverned(JSONObject reply) {
        return reply != null && "GOVERNED".equals(reply.optString("code", ""));
    }

    /** "1" while a button for Play anyway should be offered (the same window as the second press), else "". */
    static String playAnywayOffer(long governedAt, long now) {
        return playAnywayArmed(governedAt, now) ? "1" : "";
    }

    /** What the service publishes beside the status line: whether Play anyway is on offer right now. */
    boolean playAnywayOffered() {
        return playAnywayArmed(governedAt, SystemClock.elapsedRealtime());
    }

    /** A play now is a Play anyway: the lock refused one {@code governedAt} ago (0: never) and not too long ago. */
    static boolean playAnywayArmed(long governedAt, long now) {
        return governedAt > 0 && now - governedAt <= PLAY_ANYWAY_MS;
    }

    /** What the status line says about one command's answer; empty when it was done. */
    static String commandLine(JSONObject reply, String screen) {
        if (reply == null || "unreachable".equals(reply.optString("error"))) return "Can't reach home";
        String code = reply.optString("code", "");
        if (isGoverned(reply)) return "The workout has the video locked. Press play again to play anyway";
        // Speed: a live stream or an embedded page cannot change; a screen with nothing playing says so.
        if ("RATE_UNSUPPORTED".equals(code)) {
            String why = reply.optString("message", "");
            return why.isEmpty() ? "Playback speed cannot change on this item" : why;
        }
        if ("PLAYBACK_OWNER_UNAVAILABLE".equals(code)) return screen + " isn\u2019t playing anything";
        // The backend's own sentence for a person (sentence(): a message, or a hub speaker's refusal), when it gave one.
        String said = sentence(reply);
        if (!reply.optBoolean("ok", false)) return said.isEmpty() ? "Could not send that to " + screen : said;
        // Done, with what the screen says of it, if anything.
        if (reply.optBoolean("accepted", false)) return clean(reply.optString("note", ""));
        if ("no_answer".equals(code)) return screen + " did not answer in time; it may still happen";
        int status = reply.optInt("status", 0);
        if (status == 409 && "IDEMPOTENCY_CONFLICT".equals(code)) return "";
        if (status == 409 && !refusedWhy(code, screen).isEmpty()) return refusedWhy(code, screen);
        // DEVICE_NOT_FOUND is a screen not heard from; any other 404 is a route this
        // backend does not have yet (a newer phone than server).
        if (status == 404) return "DEVICE_NOT_FOUND".equals(code) ? screen + " is not on" : "Home needs an update for this";
        if (!said.isEmpty()) return said;
        if (status == 409) return screen + " is off";
        return "Not confirmed by " + screen;
    }

    /**
     * Why home refused a command at once (409 with one of the shared error codes), in words; "" for any other code.
     * NO_RECEIVER: the screen is on but nothing is mounted to hear commands, so home answers without waiting.
     */
    static String refusedWhy(String code, String screen) {
        if ("NO_RECEIVER".equals(code)) return screen + " can't hear commands right now. Open the app there.";
        if ("DEVICE_OFFLINE".equals(code)) return screen + " is off";
        if ("DEVICE_REFUSED".equals(code)) return screen + " refused it";
        return "";
    }

    /** Longest server sentence shown on the status line. */
    static final int SENTENCE_MAX = 200;

    /**
     * The reply's sentence for a person, or "". Only words written for a person count: the
     * reply's {@code message} (any status), or its {@code error} when the code is UNSUPPORTED (a hub
     * speaker's 422 says why in a sentence), a load carries a {@code refusal} (a speaker's refused
     * load explains itself) or the code is one of the house's rules for games ({@link #isGameRule}). Any other {@code error} is a technical string ("Timeout waiting for ack",
     * "publish failed", a raw exception message) and is never shown.
     */
    static String sentence(JSONObject reply) {
        if (reply == null) return "";
        String message = clean(reply.optString("message", ""));
        if (!message.isEmpty()) return message;
        String code = reply.optString("code", "");
        boolean human = "UNSUPPORTED".equals(code) || isGameRule(code) || !clean(reply.optString("refusal", "")).isEmpty();
        String error = human ? clean(reply.optString("error", "")) : "";
        // A code standing in for words ("UNSUPPORTED") is not a sentence.
        return error.matches("[A-Z0-9_]*") ? "" : error;
    }

    private static final java.util.Set<String> GAME_RULES = new java.util.HashSet<>(java.util.Arrays.asList(
            "PLAYER_UNKNOWN", "BAD_START", "PLAYER_NOT_YOURS", "GAME_OWNED", "GAME_OPENING", "PLAY_TIME_NEEDED",
            "NOT_ELIGIBLE", "OUTSIDE_SCHEDULE", "SCHEDULE_UNREADABLE"));

    /** Why home did not open a game there, for this player or at this hour (deviceLoad.mjs LOAD_REFUSALS). */
    static boolean isGameRule(String code) {
        return GAME_RULES.contains(code) || code.startsWith("SUPERVISION_");
    }

    private static String clean(String s) {
        String t = s == null ? "" : s.trim();
        if ("null".equals(t)) return "";
        return t.length() > SENTENCE_MAX ? t.substring(0, SENTENCE_MAX) : t;
    }
}
