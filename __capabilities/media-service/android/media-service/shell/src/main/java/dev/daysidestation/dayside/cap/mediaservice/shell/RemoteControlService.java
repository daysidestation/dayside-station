package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.shellkit.ShowContext;

import dev.daysidestation.dayside.shellkit.TargetPicker;
import dev.daysidestation.dayside.shellkit.ScreenMemory;
import dev.daysidestation.dayside.shellkit.ScreenSnapshot;

import android.app.PendingIntent;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;

import androidx.media3.common.Player;

import dev.daysidestation.dayside.shellkit.NowPlayingNote;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;
import androidx.media3.session.SessionCommand;
import androidx.media3.session.SessionCommands;
import androidx.media3.session.SessionResult;

import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;

import dev.daysidestation.dayside.shellkit.ShellStart;

import org.json.JSONObject;

import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The phone as a remote for one screen. A second Media3 session beside the phone's own
 * (DaysideMediaService), holding a ScreenPlayer: the Now playing screen, the media
 * notification and the lock-screen card drive the screen through it, and the phone's
 * volume keys set the screen's volume while it is the active session.
 *
 * Not exported: only this app binds it (the Now playing screen) and the system reads it
 * through the notification. The screen is chosen with the TARGET custom command and
 * remembered, so a tap on the notification after the app was closed finds it again.
 *
 * It reads the screen's session every second while the Now playing screen is on view
 * (WATCH), every five seconds while the screen plays, and every fifteen otherwise. After
 * ten minutes of a screen not playing and nobody watching it stops reading and stops
 * itself (it then ends once nothing is bound). Choosing a screen in the app also starts
 * it, so a paused screen keeps its notification after the app is closed. Host, do not decide: what a command means and which
 * screens exist are the payload's (ScreenRemote).
 *
 * <p>It also reads every watched player (WatchList) beside the one it holds, each with its own
 * ScreenPlayer and no session, so each has a live mini player rail with working buttons.
 */
public class RemoteControlService extends MediaSessionService {
    private static final String TAG = "Dayside-Media";
    static final String SESSION_ID = "screen-remote";
    static final String TARGET = "dev.daysidestation.dayside.remote.TARGET";
    static final String WATCH = "dev.daysidestation.dayside.remote.WATCH";
    static final String EXTRA_DEVICE = "device";
    static final String EXTRA_NAME = "name";
    static final String EXTRA_ON = "on";
    /** With TARGET: the screen's last known answer (ScreenMemory's encoding), shown until the first read. */
    static final String EXTRA_SNAPSHOT = "snapshot";
    /** Session extra: the line under the controls. */
    static final String EXTRA_STATUS = "status";
    /** Session extra: the screen's reach (IDLE, OFF, NOT_ON, …), so an idle screen can offer a start. */
    static final String EXTRA_REACH = "reach";
    /** Session extra: the controls the target refuses (config.locked, comma list: "input,queueEdit,…"); "" for a screen. */
    static final String EXTRA_LOCKED = "locked";
    /** Session extra: the current item's show and season (ShowContext.encode); "" when the screen names none. */
    static final String EXTRA_CONTEXT = "context";
    /** Session extra: the screen's actual rate, the rate this phone asked for on its item, and a pending change (SpeedChip.encode). */
    static final String EXTRA_RATE = "rate";
    /** Session extra: the screen's picture as it reports it, fit and fullscreen (DisplayReport.encode). */
    static final String EXTRA_DISPLAY = "display";
    /** Session extra: the document open on the screen (DeviceSurface.Reading.encode); "" when none is. */
    static final String EXTRA_READING = "reading";
    /** Session extra: the screens of a device with several, in one line; "" for any other. */
    static final String EXTRA_SCREENS = "screens";
    /** What is open on a screen that plays nothing, in the words of its card on the Devices tab; "" for nothing. */
    static final String EXTRA_DOING = "doing";
    /** Session extra: what the app on the screen offers to have done (DeviceSurface.AppControls); "" for nothing. */
    static final String EXTRA_CONTROLS = "controls";
    /** "1" while the screen's lock refusal can be answered with Play anyway (a button on Now playing), else "". */
    static final String EXTRA_PLAY_ANYWAY = "playAnyway";

    /** Session extra, true while the screen's picture has more songs of its own: Next then goes as {@link #NEXT_SONG}. */
    static final String EXTRA_NEXT_SONG = "nextSong";
    static final String NEXT_SONG = "dev.daysidestation.dayside.remote.NEXT_SONG";

    static String playAnywayExtraValue(boolean offered) { return offered ? "1" : ""; }
    static final String PREFS = dev.daysidestation.dayside.shellkit.ScreenMemory.PREFS;
    private static final long WAIT_MS = 4000;
    private static final long WATCHED_MS = 1000, PLAYING_MS = 5000, RESTING_MS = 15000;
    private static final long REST_AFTER_MS = 10 * 60_000;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable tick = this::tick;
    private final Set<MediaSession.ControllerInfo> watchers = new HashSet<>();
    private ExecutorService io;
    private ExecutorService commandIo;
    private ScreenPlayer player;
    private MediaSession session;
    private SharedPreferences prefs;
    private final Bundle extras = new Bundle();
    private long activeAt;
    private boolean resting;
    /** A tick is posted. Handler.hasCallbacks is API 29; the phone's floor is 26. */
    private boolean ticking;

    @Override
    public void onCreate() {
        super.onCreate();
        ShellStart.ensure(this);
        io = Executors.newFixedThreadPool(2, r -> {
            Thread t = new Thread(r, "Dayside-remote-io");
            t.setDaemon(true);
            return t;
        });
        // Commands one at a time, in order, on their own thread: a slow read never holds a tap.
        commandIo = Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, "Dayside-remote-commands");
            t.setDaemon(true);
            return t;
        });
        PayloadMedia media = new PayloadMedia();
        link = new ScreenPlayer.Link() {
            @Override public JSONObject session(String device) throws Exception {
                JSONObject reply = new JSONObject(media.screenSession(device, WAIT_MS));
                ScreenMemory.remember(RemoteControlService.this, device, reply);
                return reply;
            }
            @Override public JSONObject command(JSONObject request) throws Exception {
                return new JSONObject(media.screenCommand(request, WAIT_MS));
            }
            @Override public String capabilities(String device) {
                return getSharedPreferences(NowPlayingActivity.PREFS, MODE_PRIVATE).getString("caps:" + device, "");
            }
        };
        player = new ScreenPlayer(Looper.getMainLooper(), io, commandIo, link, line -> {
            extras.putString(EXTRA_STATUS, line);
            extras.putString(EXTRA_REACH, player == null ? "" : player.reach().name());
            extras.putString(EXTRA_LOCKED, player == null ? "" : player.lockedWords());
            extras.putString(EXTRA_CONTEXT, player == null ? "" : player.contextWords());
            extras.putString(EXTRA_RATE, player == null ? "" : player.rateWords());
            extras.putString(EXTRA_DISPLAY, player == null ? "" : player.displayWords());
            extras.putString(EXTRA_READING, player == null ? "" : player.readingWords());
            extras.putString(EXTRA_SCREENS, player == null ? "" : player.screensWords());
            extras.putString(EXTRA_DOING, player == null ? "" : player.doingWords());
            extras.putString(EXTRA_CONTROLS, player == null ? "" : player.controlsWords());
            extras.putString(EXTRA_PLAY_ANYWAY, playAnywayExtraValue(player != null && player.playAnywayOffered()));
            extras.putBoolean(EXTRA_NEXT_SONG, player != null && player.nextSongOffered());
            if (session != null) session.setSessionExtras(new Bundle(extras));
        });
        player.addListener(new Player.Listener() {
            @Override public void onEvents(Player p, Player.Events events) {
                if (p.getPlayWhenReady()) markActive();
                note(p);
                // The screen's next items: their covers in memory, so its Next and queue view draw at once (the screen preloads its own media).
                if (events.containsAny(Player.EVENT_TIMELINE_CHANGED, Player.EVENT_MEDIA_ITEM_TRANSITION)) {
                    Preloader.get(RemoteControlService.this).screenAhead(p);
                }
            }
        });

        session = new MediaSession.Builder(this, player)
                .setId(SESSION_ID)
                .setCallback(new Callback())
                .setSessionActivity(nowPlaying(null))
                .build();

        // Media3 starts the foreground itself when the screen plays; from the background
        // Android 12+ may refuse that (a poll is not a tap). Media3 catches it and says so here.
        setListener(new Listener() {
            @Override public void onForegroundServiceStartNotAllowedException() {
                foreground = false;
                refusedAt = SystemClock.elapsedRealtime();
                Log.w(TAG, "Android refused the remote's foreground start; the notification shows when the app is next open");
                try {
                    dev.daysidestation.dayside.shellkit.UiTelemetry.event(RemoteControlService.this, "Remote", "remote.foreground-refused",
                            new JSONObject().put("target", "screen"));
                } catch (Exception ignored) {
                    // Telemetry never stops the remote.
                }
            }
        });

        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String device = prefs.getString(EXTRA_DEVICE, null);
        if (device != null) target(device, prefs.getString(EXTRA_NAME, device), null);
        dev.daysidestation.dayside.shellkit.WatchList.listen(watchChanged);
        syncWatched();
        Log.i(TAG, "remote service created");
    }

    private PendingIntent nowPlaying(String device) {
        Intent open = new Intent(this, NowPlayingActivity.class)
                .putExtra(NowPlayingActivity.EXTRA_TARGET, device == null ? "" : device)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(this, 1, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private void target(String asked, String name, String snapshot) {
        String device = dev.daysidestation.dayside.shellkit.ScreenAliases.now(this, asked);
        // What the screen was last seen doing (the picker's check, or this remote's last read):
        // shown greyed until the first read, rather than "Nothing playing".
        ScreenMemory.Record seed = ScreenMemory.decode(snapshot);
        if (seed == null || !ScreenMemory.fresh(seed.at, System.currentTimeMillis())) seed = ScreenMemory.recall(this, device);
        if (seed != null && !device.equals(player.device())) {
            Log.i(TAG, "remote screen " + device + ": from its answer " + (System.currentTimeMillis() - seed.at) / 1000 + " s old");
            player.setScreen(device, name, seed.snapshot(), seed.elapsedAt(System.currentTimeMillis(), SystemClock.elapsedRealtime()));
        } else {
            player.setScreen(device, name);
        }
        // Its place for the status line ("Paused in office"): the short name and preposition the screens list carries.
        java.util.List<TargetPicker.Target> known = TargetPicker.cachedScreens(
                getSharedPreferences("dayside.home", MODE_PRIVATE).getString("screens", ""));
        player.setPlace(TargetPicker.shortNameOf(known, device), TargetPicker.prepositionOf(known, device));
        // Started as well as bound: the remote outlives the Now playing screen, so a paused TV
        // keeps its notification. Allowed here: TARGET comes from this app's open screen.
        // From a cold restart in the background Android may refuse; then it lives while bound.
        try {
            startService(new Intent(this, RemoteControlService.class));
        } catch (RuntimeException backgroundStartRefused) {
            Log.i(TAG, "remote not started (background): bound only");
        }
        prefs.edit().putString(EXTRA_DEVICE, device).putString(EXTRA_NAME, name).apply();
        session.setSessionActivity(nowPlaying(device));
        syncWatched();
        markActive();
    }

    private void markActive() {
        activeAt = SystemClock.elapsedRealtime();
        if (resting) {
            resting = false;
            Log.i(TAG, "remote reading again");
            schedule(0);
        } else if (!ticking) {
            schedule(0);
        }
    }

    private void schedule(long delayMs) {
        main.removeCallbacks(tick);
        ticking = true;
        main.postDelayed(tick, delayMs);
    }

    private void tick() {
        ticking = false;
        if (player == null || player.device() == null) return;
        boolean watched = !watchers.isEmpty();
        boolean playing = player.getPlayWhenReady();
        for (ScreenPlayer w : watchedPlayers.values()) playing |= w.getPlayWhenReady();
        if (!watched && !playing && SystemClock.elapsedRealtime() - activeAt > REST_AFTER_MS) {
            resting = true;
            Log.i(TAG, "remote resting: screen not playing and nobody watching");
            // No longer kept on its own: it ends once nothing is bound (the notification goes too).
            stopSelf();
            return;
        }
        player.refresh();
        for (ScreenPlayer w : watchedPlayers.values()) w.refresh();
        String device = player.device();
        if (device != null) speakerCards(device);
        schedule(watched ? WATCHED_MS : playing ? PLAYING_MS : RESTING_MS);
    }

    private final class Callback implements MediaSession.Callback {
        @Override public MediaSession.ConnectionResult onConnect(MediaSession s, MediaSession.ControllerInfo controller) {
            SessionCommands.Builder commands = MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS.buildUpon();
            // Only this app picks the screen or says it is watching; the system's controls
            // (notification, lock screen) get the player commands alone.
            if (getPackageName().equals(controller.getPackageName())) {
                commands.add(new SessionCommand(TARGET, Bundle.EMPTY)).add(new SessionCommand(WATCH, Bundle.EMPTY))
                        .add(new SessionCommand(NEXT_SONG, Bundle.EMPTY));
            }
            return MediaSession.ConnectionResult.accept(commands.build(), MediaSession.ConnectionResult.DEFAULT_PLAYER_COMMANDS);
        }

        @Override public void onPostConnect(MediaSession s, MediaSession.ControllerInfo controller) {
            s.setSessionExtras(controller, new Bundle(extras));
        }

        @Override public void onDisconnected(MediaSession s, MediaSession.ControllerInfo controller) {
            watchers.remove(controller);
        }

        @Override public ListenableFuture<SessionResult> onCustomCommand(MediaSession s, MediaSession.ControllerInfo controller,
                SessionCommand command, Bundle args) {
            if (TARGET.equals(command.customAction)) {
                String device = args.getString(EXTRA_DEVICE, "");
                // A registry device id, or a browser open as a screen (/screen/adhoc).
                if (!device.matches("[a-z0-9][a-z0-9-]{0,63}") && !device.matches("browser:[A-Za-z0-9_-]{4,64}")) {
                    return Futures.immediateFuture(new SessionResult(SessionResult.RESULT_ERROR_BAD_VALUE));
                }
                target(device, args.getString(EXTRA_NAME, device), args.getString(EXTRA_SNAPSHOT, null));
            } else if (NEXT_SONG.equals(command.customAction)) {
                player.nextSong();
            } else if (WATCH.equals(command.customAction)) {
                if (args.getBoolean(EXTRA_ON, false)) { watchers.add(controller); markActive(); }
                else watchers.remove(controller);
                schedule(0);
            } else {
                return Futures.immediateFuture(new SessionResult(SessionResult.RESULT_ERROR_NOT_SUPPORTED));
            }
            return Futures.immediateFuture(new SessionResult(SessionResult.RESULT_SUCCESS));
        }
    }

    @Override
    public MediaSession onGetSession(MediaSession.ControllerInfo controllerInfo) {
        return session;
    }

    /** The app was swiped away: keep the remote while the screen plays, otherwise go. */
    @Override
    public void onTaskRemoved(Intent rootIntent) {
        if (player == null || !player.getPlayWhenReady()) stopSelf();
    }

    private ScreenPlayer.Link link;
    /** A reader for each watched player other than the one the session holds (WatchList), by device id. */
    private final java.util.Map<String, ScreenPlayer> watchedPlayers = new java.util.HashMap<>();
    private final dev.daysidestation.dayside.shellkit.WatchList.Listener watchChanged = () -> main.post(this::syncWatched);

    /**
     * One reader per watched player, each telling NowPlayingNote what it plays (its mini player
     * rail); the session's own screen is read by the session's player, never twice. Readers for
     * players no longer watched go, and their entry with them.
     */
    private void syncWatched() {
        if (player == null || link == null) return;
        // Home may have said that the screen this remote holds has another id now (ScreenAliases): the remote follows it.
        String held = player.device(), now = dev.daysidestation.dayside.shellkit.ScreenAliases.now(this, held);
        if (held != null && !held.equals(now)) {
            target(now, prefs.getString(EXTRA_NAME, now), null);
            return;
        }
        java.util.Map<String, String> want = new java.util.LinkedHashMap<>();
        for (dev.daysidestation.dayside.shellkit.WatchList.Watched w : dev.daysidestation.dayside.shellkit.WatchList.all(this)) {
            if (!w.id.equals(player.device())) want.put(w.id, w.name);
        }
        for (java.util.Iterator<java.util.Map.Entry<String, ScreenPlayer>> it = watchedPlayers.entrySet().iterator(); it.hasNext(); ) {
            java.util.Map.Entry<String, ScreenPlayer> e = it.next();
            if (want.containsKey(e.getKey())) continue;
            e.getValue().release();
            it.remove();
            if (!e.getKey().equals(player.device())) NowPlayingNote.update(e.getKey(), "", "", false, SystemClock.elapsedRealtime());
        }
        for (java.util.Map.Entry<String, String> w : want.entrySet()) {
            if (watchedPlayers.containsKey(w.getKey())) continue;
            final String id = w.getKey(), name = w.getValue();
            ScreenPlayer reader = new ScreenPlayer(Looper.getMainLooper(), io, commandIo, link, line -> { });
            ScreenMemory.Record seed = ScreenMemory.recall(this, id);
            if (seed != null) reader.setScreen(id, name, seed.snapshot(), seed.elapsedAt(System.currentTimeMillis(), SystemClock.elapsedRealtime()));
            else reader.setScreen(id, name);
            reader.addListener(new Player.Listener() {
                @Override public void onEvents(Player p, Player.Events events) {
                    if (p.getPlayWhenReady()) markActive();
                    NowPlayingNote.report(NowPlayingNotes.entry(id, name, p));
                }
            });
            watchedPlayers.put(id, reader);
            reader.refresh();
        }
        if (!watchedPlayers.isEmpty()) markActive();
    }

    /** The device the home's "Playing on" strip was last told about. */
    private String noted;

    /** Tells the home's "Playing on" strip what this screen plays (in process only). */
    private void note(Player p) {
        String device = prefs == null ? null : prefs.getString(EXTRA_DEVICE, null);
        if (device == null) return;
        // The screen left behind goes from the strip, unless it is watched: then its own reader keeps it (syncWatched).
        if (noted != null && !noted.equals(device) && !watchedPlayers.containsKey(noted)) {
            NowPlayingNote.update(noted, "", "", false, SystemClock.elapsedRealtime());
        }
        noted = device;
        NowPlayingNote.report(NowPlayingNotes.entry(device, prefs.getString(EXTRA_NAME, device), p));
        speakerCards(device);
    }

    /**
     * A speaker widget's card follows what this remote reads: one that says it plays on this
     * speaker goes plain once a real read says the speaker stopped (idle, ended, stopped,
     * error, off, not on; SpeakerStart.stopped), never on the stand-in before the first read;
     * while it plays the card's time is kept fresh (SpeakerWidgetState.stillPlaying).
     */
    private void speakerCards(String device) {
        if (player == null || !device.equals(player.device()) || !player.answered()) return;
        ScreenSnapshot snap = player.snapshot();
        if (SpeakerStart.stopped(snap)) {
            if (!device.equals(stoppedNoted)) dev.daysidestation.dayside.shellkit.SpeakerWidgetState.stoppedOn(this, device);
            stoppedNoted = device;
        } else {
            stoppedNoted = null;
            if (SpeakerStart.playing(snap)) dev.daysidestation.dayside.shellkit.SpeakerWidgetState.stillPlaying(this, device);
        }
    }

    /** The device last told to the speaker widgets as stopped (once per stop, not per event). */
    private String stoppedNoted;

    /** Whether this remote holds the foreground state now (its notification is up). Read by SpeakerStartService, in process. */
    private static volatile boolean foreground;
    /** When Android last refused its foreground start (elapsedRealtime; 0 never). */
    private static volatile long refusedAt;

    static boolean inForeground() { return foreground; }

    static long refusedAt() { return refusedAt; }

    /**
     * Media3 1.1.1 moves this service into the foreground when the screen plays, by calling
     * startForegroundService on itself; from Android 12 that can be refused while the app is
     * in the background, which the Listener above hears (and clears the flag). As in
     * DaysideMediaService.
     */
    @Override
    public void onUpdateNotification(MediaSession session, boolean startInForegroundRequired) {
        foreground = startInForegroundRequired;
        super.onUpdateNotification(session, startInForegroundRequired);
    }

    @Override
    public void onDestroy() {
        main.removeCallbacksAndMessages(null);
        if (noted != null) NowPlayingNote.update(noted, "", "", false, SystemClock.elapsedRealtime());
        dev.daysidestation.dayside.shellkit.WatchList.unlisten(watchChanged);
        for (java.util.Map.Entry<String, ScreenPlayer> e : watchedPlayers.entrySet()) {
            e.getValue().release();
            NowPlayingNote.update(e.getKey(), "", "", false, SystemClock.elapsedRealtime());
        }
        watchedPlayers.clear();
        foreground = false;
        if (session != null) { session.release(); session = null; }
        if (player != null) { player.release(); player = null; }
        if (io != null) { io.shutdown(); io = null; }
        if (commandIo != null) { commandIo.shutdown(); commandIo = null; }
        clearListener();
        Log.i(TAG, "remote service destroyed");
        super.onDestroy();
    }
}
