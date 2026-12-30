package dev.daysidestation.dayside.cap.mediaservice.shell;

import dev.daysidestation.dayside.api.MediaPartition;
import dev.daysidestation.dayside.shellkit.MediaHistory;
import dev.daysidestation.dayside.shellkit.ShowContext;
import dev.daysidestation.dayside.shellkit.ShareRef;
import dev.daysidestation.dayside.shellkit.TextIds;
import dev.daysidestation.dayside.shellkit.Lexicon;
import dev.daysidestation.dayside.shellkit.MediaFacts;
import dev.daysidestation.dayside.shellkit.SeriesLine;

import dev.daysidestation.dayside.shellkit.PlayButton;
import dev.daysidestation.dayside.shellkit.WhereChip;
import dev.daysidestation.dayside.shellkit.TargetPicker;
import dev.daysidestation.dayside.shellkit.ScreenMemory;
import dev.daysidestation.dayside.shellkit.ScreenSnapshot;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.TextUtils;
import android.util.Log;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.common.Timeline;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionCommand;
import androidx.media3.session.SessionToken;

import com.google.common.util.concurrent.ListenableFuture;

import dev.daysidestation.dayside.shellkit.Buttons;
import dev.daysidestation.dayside.shellkit.CoverColor;
import dev.daysidestation.dayside.shellkit.CoverFace;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.DaysideTheme.Type;
import dev.daysidestation.dayside.shellkit.ListItem;
import dev.daysidestation.dayside.shellkit.NowPlayingNote;
import dev.daysidestation.dayside.shellkit.ShareHandoff;
import dev.daysidestation.dayside.shellkit.PayloadReady;
import dev.daysidestation.dayside.shellkit.PlaylistArtwork;
import dev.daysidestation.dayside.shellkit.Motion;
import dev.daysidestation.dayside.shellkit.Relations;
import dev.daysidestation.dayside.shellkit.Space;
import dev.daysidestation.dayside.shellkit.ThemeColors;
import dev.daysidestation.dayside.shellkit.UiTelemetry;
import dev.daysidestation.dayside.shellkit.WindowClass;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Now playing: one player screen for this phone's own playback and for a screen's
 * session. Both are Media3 sessions behind one MediaController (DaysideMediaService for
 * the phone, RemoteControlService for a screen), so the screen below is the same either
 * way. A control is shown or enabled only when the target's player makes its command
 * available: what a target can do is declared there, never guessed here.
 *
 * Layout, after Plexamp (ops:docs/superpowers/specs/2026-11-26-phone-player-parity-design.md):
 * the device header (close, the target with what it is doing, then search, or for a screen the D-pad
 * toggle); the stage, which holds the cover (swipe it to skip), the lyrics or the queue in its place and
 * takes whatever height is left; the names (a sleeve centred, an episode's context block at the start);
 * the audio quality; Vol − / Vol + while a screen's D-pad is up; the status line; then the control zone:
 * the player face (the track's loudness as the seek bar, one row of times under it; one transport row
 * (previous, a large play in a disc of the app's accent, next; long items put back and forward 10 s at
 * its edges); one bottom row) or, for a screen, the D-pad face in the same box. Sizes and gaps are
 * NowPlayingFrame's.
 * The page and the status bar take a subtle tint of the cover's colour (at most 12 %, NowPlayingFrame.pageColor);
 * the controls keep the app's own colours. A remote target's volume is also the hardware keys. The status line shows only when
 * something is not right, a press was answered, or a sleep timer is set.
 *
 * Not exported. Opened by this app only: the setup screen, a "player:" one-tap action
 * (through the payload's media/now-playing link) and both media notifications.
 */
public class NowPlayingActivity extends Activity {
    private final MediaHistory history = new MediaHistory();
    private static final String TAG = "Dayside-Media";
    static final String EXTRA_TARGET = "target";
    static final String LOCAL = "local";
    /** Open on the D-pad face of the control zone (a screen target only): the phone home's remote rows. */
    static final String EXTRA_PAD = "pad";
    /**
     * Resume on this phone from a Continue row left on a screen (the D move, from the phone home): the
     * ids the row is (its part, its book), comma-joined. Once the screen's session answers with one of
     * them, it moves here (Act.PULL: the screen paused, this phone at its place).
     */
    static final String EXTRA_PULL = "np.pull";
    /** How long an asked pull waits for the screen's session to answer. */
    private static final long PULL_WAIT_MS = 8000;
    static final String PREFS = "dayside.nowplaying";
    private static final int WAVE_SAMPLES = TrackDetail.WAVE_SAMPLES;

    private enum Stage { ART, LYRICS, QUEUE, TEXT }

    private static final class Screen {
        final String id, name, type;
        /** devices.yml short_name ("Piano"), what a chip says; "" for none. */
        String shortName = "";
        /** devices.yml preposition ("in" / "on"; "" for none, said "on"). */
        String preposition = "";
        /** Home's screen list on it: its power kind ("device", "screen", "" none), its hardware volume steps; null: not said. */
        final String power;
        final Boolean volume;
        /** Home's screen list on its picture controls, as a comma list ("fit,fullscreen"; "" none); null: not said. */
        String controls;
        /** Its sound-mix advertisement as JSON (audio-mix §6c); "" when it has none, null when the list did not say. */
        String mix;
        /** What its command handler says it takes (home's `capabilities`, as JSON); "" when it said none, null when the list did not say. */
        String caps;
        Screen(String id, String name, String type, String power, Boolean volume) {
            this.id = id; this.name = name; this.type = type; this.power = power; this.volume = volume;
        }
    }

    /** The registry's device type as an icon: a picker row says what kind of thing it plays on. */
    static int iconFor(String type, String name) { return TargetPicker.iconFor(type, name); }

    private int targetIcon(String id) {
        if (LOCAL.equals(id)) return R.drawable.dayside_np_phone;
        for (Screen s : screens) if (s.id.equals(id)) return iconFor(s.type, s.name);
        return iconFor(prefs().getString("type:" + id, ""), nameOf(id));
    }

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable ticker = this::tickPosition;
    private final Runnable clearVolumeLine = () -> { volumeLine = ""; render(); };
    private ExecutorService io;
    /** "The reading is here" posts, apart from io (share polling must not hold an anchor back). */
    private ExecutorService anchorIo;
    /** Artwork on its own thread: a slow screens list must not hold a cover back. */
    private ExecutorService artIo;
    /** The waveform and lyrics: never behind a screen poll or a cover. */
    private ExecutorService detailIo;
    private final Runnable reconnect = this::connect;
    /** While on screen with no controller, connect again after this long (doubling to 15 s). */
    private long reconnectMs = 1000;
    private boolean started;
    private String connectionLine = "";
    private final PayloadMedia media = new PayloadMedia();
    private final List<Screen> screens = new ArrayList<>();
    private String screensProblem = "";
    private volatile String target = LOCAL;
    private String targetName = "This phone";
    private ListenableFuture<MediaController> pending;
    private MediaController controller;
    private String remoteStatus = "";
    /** The screens of a device with several ("TV on, Desk off"): said where the status line has nothing else. Only words. */
    private String remoteScreens = "";
    /** What is open on a screen that plays nothing (RemoteControlService.EXTRA_DOING): said before its screens. */
    private String remoteDoing = "";
    /** What the app on the screen offers to have done (RemoteControlService.EXTRA_CONTROLS). */
    private List<DeviceSurface.AppControl> remoteControls = java.util.Collections.emptyList();
    /** The screen's reach as its session last said (IDLE, OFF, NOT_ON, …); empty for this phone. */
    private String remoteReach = "";
    /** The service's extras that came before the controller was ours (see onExtrasChanged). */
    private Bundle earlyExtras;

    /** The remote service's line, reach and lock state, and a refused start. */
    static final class SpeakerStatus {
        static String line(String reach, String status) {
            return "UNREACHABLE".equals(reach) || "ERROR".equals(reach) ? "Reconnecting…" : status;
        }
    }

    private void applyExtras(Bundle extras) {
        long refusedAt = extras.getLong(Starting.EXTRA_REFUSED_AT, -1);
        if (starting != null && starting.speaker == null && refusedAt >= starting.askedAt) {
            starting.fail(refusedAt, extras.getString(Starting.EXTRA_REFUSED_WHY, ""),
                    dev.daysidestation.dayside.shellkit.FailureWords.networkValidated(this));
        }
        remoteStatus = extras.getString(RemoteControlService.EXTRA_STATUS, "");
        remoteScreens = extras.getString(RemoteControlService.EXTRA_SCREENS, "");
        remoteDoing = extras.getString(RemoteControlService.EXTRA_DOING, "");
        remoteControls = DeviceSurface.AppControl.decode(extras.getString(RemoteControlService.EXTRA_CONTROLS, ""));
        remoteReach = extras.getString(RemoteControlService.EXTRA_REACH, "");
        if (remote() && speakerTarget(typeOf(target), target))
            remoteStatus = SpeakerStatus.line(remoteReach, remoteStatus);
        remoteLocked = extras.getString(RemoteControlService.EXTRA_LOCKED, "");
        remoteNextSong = extras.getBoolean(RemoteControlService.EXTRA_NEXT_SONG, false);
        remoteContext = ShowContext.decode(extras.getString(RemoteControlService.EXTRA_CONTEXT, ""));
        remoteRate = SpeedChip.decode(extras.getString(RemoteControlService.EXTRA_RATE, ""));
        remoteDisplay = DisplayReport.decode(extras.getString(RemoteControlService.EXTRA_DISPLAY, ""));
        remoteReading = DeviceSurface.Reading.decode(extras.getString(RemoteControlService.EXTRA_READING, ""));
        boolean offer = offersPlayAnyway(extras.getString(RemoteControlService.EXTRA_PLAY_ANYWAY, ""));
        if (offer && !playAnywayShown) offerPlayAnyway();
        playAnywayShown = offer;
        render();
    }
    /** The screen's rate report (RemoteControlService.EXTRA_RATE, SpeedChip.decode): actual, asked on this item, pending. */
    private float[] remoteRate = SpeedChip.decode("");
    /** The rate home remembers for the screen's item's course, and the item it was asked for (-1: none or not yet). */
    private float rememberedRate = -1f;
    private String rememberedFor = "";
    /** Home's whole settings answer for {@link #rememberedFor} (the speed picker's remembered line); null for none. */
    private ContextSpeed.Answer rememberedAnswer;
    /** Home has answered (or failed to) for {@link #rememberedFor}. */
    private boolean rememberedAnswered;

    /** The rate the target actually plays at: this phone's player, or what the screen reports (-1 when it has not). */
    private float actualRate() {
        MediaController c = controller;
        if (remote()) return remoteRate[0];
        return c == null ? 1f : c.getPlaybackParameters().speed;
    }

    /** What home said the current item is (NodeItems.media), read once an item: a render asks for it many times. */
    private MediaFacts mediaNow() {
        MediaController c = controller;
        MediaItem item = c == null || c.getMediaItemCount() == 0 ? null : c.getCurrentMediaItem();
        if (!remote()) item = QueueController.known(item);
        if (item != mediaOf) { mediaRead = NodeItems.media(item); mediaOf = item; }
        return mediaRead;
    }
    /** The queue learned more of the item playing (a list that came after its track): no player event says so. */
    private void drawLearned() {
        MediaController c = controller;
        if (remote() || c == null || starting != null || namesMeta == null) return;
        MediaItem item = c.getMediaItemCount() == 0 ? null : c.getCurrentMediaItem();
        QueueController q = QueueController.live();
        // At a change of track the queue is ahead of this controller: the old track's own copy would be drawn without
        // what the queue knew of it. The controller's own event draws the new one.
        if (item == null || q == null || !QueueModel.nowIs(q.model().nowEntry(), item.mediaId)) return;
        if (namesMedia != mediaNow()) render();
    }
    private final Runnable queueLearned = this::drawLearned;
    /** The queue {@link #queueLearned} listens to; null for none. */
    private QueueController heardQueue;

    private void hearQueue(QueueController q) {
        if (heardQueue == q) return;
        if (heardQueue != null) heardQueue.unlisten(queueLearned);
        heardQueue = q;
        if (q != null) q.listen(queueLearned);
    }

    private MediaItem mediaOf;
    private MediaFacts mediaRead = MediaFacts.NONE;

    /**
     * What the current item and its collection are called, for the sentences that name them ("2× is saved for this
     * show", "Remembered for this poem collection").
     */
    private Lexicon.Words lexiconNow() { return mediaNow().words(); }

    /** The speed chip's state now (SpeedChip). {@code item}: an item with speed is loaded. */
    private SpeedChip speedChip(boolean item) {
        if (!remote() || !item) return SpeedChip.of(actualRate(), -1f, -1f, false, remote() ? targetName : "This phone", lexiconNow());
        MediaController c = controller;
        MediaItem now = c == null ? null : c.getCurrentMediaItem();
        askRemembered(now == null ? "" : now.mediaId, "", false);
        return SpeedChip.of(remoteRate[0], remoteRate[1], rememberedRate, remoteRate[2] > 0, targetName, lexiconNow());
    }

    /**
     * Asks home, once per item (again when {@code fresh}), the rate it remembers for the item's course (the playback
     * settings layer): the screen's chip, and the speed picker's remembered line on either target.
     */
    private void askRemembered(String contentId, String listId, boolean fresh) {
        if (contentId == null || (!fresh && contentId.equals(rememberedFor))) return;
        if (!contentId.equals(rememberedFor)) { rememberedRate = -1f; rememberedAnswer = null; }
        rememberedFor = contentId;
        rememberedAnswered = false;
        if (contentId.isEmpty() || isRequest(contentId) || io == null) { rememberedAnswered = true; return; }
        final String asked = contentId, list = listId == null ? "" : listId;
        io.execute(() -> {
            ContextSpeed.Answer a = new PayloadSettings(media).resolve(new ContextSpeed.Item(asked, list, "", true, true));
            main.post(() -> {
                if (!asked.equals(rememberedFor)) return;
                rememberedAnswered = true;
                rememberedAnswer = a;
                if (a != null) rememberedRate = a.rate;
                render();
            });
        });
    }

    /** The open speed picker's two lines: what the target plays at, what home remembers for the course. */
    /** The speed control: "2×" in the bottom row's one style, amber only when the target plays at another rate. */
    private void paintSpeedChip(SpeedChip chip) {
        if (!chip.label.contentEquals(speedButton.getText())) speedButton.setText(chip.label);
        speedWarn = chip.warn;
        paintChip(speedButton, chip.warn);
        speedButton.setContentDescription(chip.description);
    }

    /** The amber line under the times when the rate is not the wanted one, with its retry; gone otherwise. */
    private void showSpeedLine(SpeedChip chip) {
        if (speedLine == null) return;
        if (chip == null || !chip.warn) { speedLine.setVisibility(View.GONE); return; }
        final float rate = chip.retryRate;
        android.text.SpannableStringBuilder b = new android.text.SpannableStringBuilder(chip.line).append(' ');
        int from = b.length();
        b.append(chip.retry);
        b.setSpan(new android.text.style.UnderlineSpan(), from, b.length(), android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        b.setSpan(new android.text.style.StyleSpan(android.graphics.Typeface.BOLD), from, b.length(), android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        if (!TextUtils.equals(speedLine.getText(), b)) speedLine.setText(b);
        speedLine.setTextColor(theme.attention);
        speedLine.setContentDescription(chip.line + " " + chip.retry);
        speedLine.setOnClickListener(v -> retrySpeed(rate));
        speedLine.setVisibility(View.VISIBLE);
    }

    /** Retry 2×: the wanted rate sent again, as the speed sheet sends it. */
    private void retrySpeed(float rate) {
        MediaController c = controller;
        if (c == null || !can(Player.COMMAND_SET_SPEED_AND_PITCH)) return;
        note("player.speed-retry", "speed", rate, "target", remote() ? "screen" : "local");
        c.setPlaybackSpeed(rate);
        main.postDelayed(this::render, 150);
    }

    /** The screen's current item's show and season (RemoteControlService.EXTRA_CONTEXT): View season / View show. */
    private ShowContext remoteContext = ShowContext.NONE;
    /** The target's refused controls (RemoteControlService.EXTRA_LOCKED); "" for a screen. */
    private String remoteLocked = "";
    /** The screen's picture has more songs of its own (RemoteControlService.EXTRA_NEXT_SONG). */
    private boolean remoteNextSong;
    /** Over the stage while the screen has nothing to play: what to start there, or a way out. */
    private ScrollView startBox;
    private LinearLayout startList;
    private String startShownFor = "";
    /** What was just tapped, shown until the player has it (Starting); null when nothing is starting. */
    private volatile Starting starting;
    /** A start that failed: its line stays under the real state, tappable to retry, until it is old. */
    private Starting failedStart;
    /** How long a failed start's line stays under the real state. */
    private static final long FAILED_LINE_MS = 20_000;
    /**
     * Drawn while there is no controller (FirstFrame): the mini player's entry on open, a
     * screen's remembered answer on a switch, the last state while reconnecting. Null once
     * a controller answers.
     */
    private FirstFrame frame;
    /** The last state drawn from a controller, kept for a reconnect. */
    private NowPlayingNote.Entry lastDrawn;
    /** An item this screen was opened to start on this phone (Starting.EXTRA_PLAY); sent once a controller connects. */
    private String playId;
    private boolean playShuffle;
    /** With playId: it plays as video (Starting.EXTRA_VIDEO) and, when playAt is 0 or more, from that place in ms. */
    private boolean playVideo;
    private long playAt = -1;
    /** With playId: it is loaded at its place and left paused (a text item handed back from a paused screen). */
    private boolean playPaused;
    /** A screen's last answer from the picker (ScreenMemory's encoding), sent with the TARGET command. */
    private String pickedSnapshot;
    /** The status line shows the sleep timer: it is refreshed with the clock. */
    private boolean statusIsSleep;
    /** The lyrics of a new track are being fetched: the lyrics stage stays, saying so. */
    private boolean lyricsLoading;
    /** The detail id wanted now, read by the detail threads to drop stale work. */
    private volatile String detailWant = "";
    /** Screen starts: a 30 s command must not hold the screens list or a cover. */
    private ExecutorService startIo;
    /** Now playing is on screen showing a start: a play service's failure toast would contradict it. */
    private static volatile boolean startShown;

    static boolean showingStart() { return startShown; }
    /** When the player's current item or playlist last changed (elapsed ms; {@link Starting#itemChanged}), to tell a new item from the one before the tap. */
    private long itemChangedAt = -1;
    /** When the controller connected (elapsed ms): what it saw from then on, it saw at that time or later. */
    private long connectedAt = -1;
    private String volumeLine = "";
    private String shownArtwork;

    private DaysideTheme base, theme;
    private int coverAccent = CoverColor.NONE;
    private Stage stage = Stage.ART;
    private final PositionClock clock = new PositionClock();
    private String clockItem = "";
    private TrackDetail.TimeDisplay timeDisplay = TrackDetail.TimeDisplay.REMAINING;
    /** The content id whose waveform, quality and lyrics are loaded (or loading). */
    private String detailFor = "";
    private String quality = "";
    private TrackDetail.Lyrics lyrics = TrackDetail.Lyrics.NONE;

    private FrameLayout root;
    /** The context block: the course, the title and the episode line (or a sleeve's, a book's lines). */
    private LinearLayout block;
    private TextView title, artistLine, albumLine, qualityLine, status, elapsed, remaining, queueHeading;
    /** The video quality badge beside the remaining time (QualityBadge): "240p", "480p ↓"; gone at the best. */
    private TextView qualityBadge;
    /** The playing item's metadata the name lines were drawn from; null when nothing plays. */
    private MediaMetadata namesMeta;
    /** The playing episode's place in its series (from the item itself, never the session's display words), or null. */
    private SeriesLine namesSeries;
    /** What home said the item in the name lines is: the playing one, or the one a screen that is off had. */
    private MediaFacts namesMedia = MediaFacts.NONE;
    /** The playing item's own artist: the session shows an episode's series line in its artist field. */
    private String namesBy = "";
    /** Who the person line names, when it is home's makers; empty when it is the item's own by-line. */
    private List<Relations.Target> namesPeople = java.util.Collections.emptyList();
    /** What the context line names, when it says where the item was started from; null when it names the album. */
    private Relations.Target namesSource;
    /** The playing item's show and season: this phone's from its item, a screen's from its snapshot. */
    private ShowContext namesContext = ShowContext.NONE;
    /** What the screen last reported playing (ScreenOff.Place), with its names: its off state shows them. */
    private ScreenOff.Place screenPlace;
    private MediaMetadata placeMeta;
    private SeriesLine placeSeries;
    private MediaFacts placeMedia = MediaFacts.NONE;
    private ShowContext placeContext = ShowContext.NONE;
    /** Resume on this phone / Choose device, in place of the transport while the screen is off (ScreenOff). */
    private LinearLayout offActions;
    private TextView offResume, offChoose;
    /** The current chapter's title, the long-form title line ("" without chapters). */
    private String chapterName = "";
    /** Where the by-line row sits: {@link #BY_ABOVE} (an episode's course), under the title (music) or under the book line. */
    private int byLinePlace = BY_UNDER_TITLE;
    private static final int BY_ABOVE = 0, BY_UNDER_TITLE = 1, BY_UNDER_ALBUM = 2, BY_MUSIC = 3;
    /** Music's work over a movement's title ("PIANO CONCERTO NO. 1 IN E MINOR, OP. 11", phone 371); GONE elsewhere. */
    private TextView workLine;
    /** Music's album by itself, for its context line's tap ("" for none). */
    private String namesAlbum = "";
    /** "Chapter 4 of 12 · 9 min left in chapter" for a chaptered book; reserved (blank) for other long items. */
    private TextView chapterLine;
    /** The current item's chapters (none for music, or a book without any). */
    private Chapters chapters = Chapters.NONE;
    /**
     * A long item's chapters are still being asked for: the chapter line and the rail keep their place meanwhile
     * (nothing jumps when they land). Answered with none, the place goes (no blank row under the names).
     */
    private boolean chaptersPending;
    private int listedChapter = -1;
    private ImageView art, lyricsCover;
    /** On the cover when the track has lyrics: says so, and opens them. */
    private TextView lyricsBadge;
    private AspectFrame artFrame;
    // The video stage (VideoStage has the states): the picture in the cover's box, the cover as its poster.
    private final VideoStage videoStage = new VideoStage();
    private android.view.SurfaceView videoSurface;
    private android.widget.ProgressBar videoSpinner;
    private LinearLayout videoError;
    /** The error overlay's words and its Try again; the words become "Fixing this video… · m:ss" while home repairs the source. */
    private TextView errorWords, errorRetry;
    private String lastHealNotice = "";
    /** The controller the surface is attached to (a surface binds to one at a time), or null. */
    private MediaController surfaceOn;
    /** The surface the picture is on (the cover's or a talk's docked one); null when none is attached. */
    private android.view.SurfaceView surfaceView;
    /** A talk's picture docked in Watch and read (TalkPicture), and its mode (TalkStage: chosen; talkShown() is what shows). */
    private TalkPicture talkPicture;
    /** In two panes, a talk in Read has its cover above the deck where the picture would be (spec 7.2). */
    private ImageView sideCover;
    private TalkStage.Mode talkMode = TalkStage.Mode.BOTH;
    /** Show picture, beside Aa in Read (spec 7.2). */
    private ImageButton pictureButton;
    /** The picture wish last sent to the service on {@link #pictureSentTo} (TalkStage.ACTION_PICTURE); resent to a new controller. */
    private boolean pictureSent;
    private MediaController pictureSentTo;
    /** When Show picture asked for the picture (elapsedRealtime), until its first frame; -1 otherwise (text.picture firstFrameMs). */
    private long pictureAskedAt = -1;
    /** The talk whose picture could not be decoded: its track stays off and its sound goes on until Try again (TalkStage.keepsSound). */
    private String pictureFailedFor = "";
    // Fullscreen, rotation and picture-in-picture (VideoLayout and VideoLifecycle have the rules).
    private static final String VIDEO_BACKGROUND_KEY = "videoBackground";
    private LinearLayout col, topBar;
    private View blackout;
    private ImageButton fullscreenButton;
    /** The stage's corner radius (px) while it is the portrait cover frame; 0 over the whole window. */
    private float videoCorner;
    private FullscreenLayer fsLayer;
    private boolean fsActive;
    /** The first applyLayout has run: the surface is attached once, where the window wants it (VideoLayout.surfaceMayAttach). */
    private boolean layoutApplied;
    private VideoLayout.Mode layoutMode = VideoLayout.Mode.PORTRAIT_STAGE;
    /** The person asked for fullscreen (the corner button); the window follows when it has turned. */
    private boolean fullscreenFlag;
    private VideoLayout.Request orientationAsked = VideoLayout.Request.NONE;
    private boolean touching;
    private boolean inPip, resumedNow, overlayShown = true, hidePosted;
    private String pipKey = "";
    private final Runnable hideOverlay = () -> {
        hidePosted = false;
        if (!layoutMode.overlaysControls()) return;
        if (touching) { armAutoHide(false); return; }
        setOverlayShown(false);
    };
    /** The poster has faded away because the first frame came. */
    private boolean posterGone;
    /** The controls are dimmed so the picture has the page (a tap on the picture toggles it). */
    private boolean controlsDim;
    private LinearLayout transport, bottom;
    /** The header's view switcher (A: which device's session this phone shows) and the bottom row's WHERE (D: where it plays). */
    private WhereChip viewChip;
    /** Music's icon row: WHERE as its device's icon (the row has no room for a chip's words). */
    private ImageButton whereButton;
    private WaveformBar wave;
    private LyricsView lyricsView;
    /** The text stage of a text item (TextStage: header, the reading view, the compact transport). */
    private TextStage textStage;
    /** The item a tap's start just landed on and the position it landed at (a resume when far enough in); null after loadDetail. */
    private String landedId;
    private long landedAtMs = -1;
    /** Recreated with the text stage up (saved state): the first item opens on the text (TextStage.Rules.reopening). */
    private boolean reopenText;
    /** The text held across a recreate of this screen (not a process death): drawn again without asking home. */
    private RetainedText retainedText;
    /** When the item last stopped playing (elapsedRealtime), -1 while playing or never seen playing (ReadingLifecycle). */
    private long pausedAtMs = -1;
    private boolean wasPlaying;
    /** The keep-screen-on flag as last set, so the tick sets the window only on a change (null: not set yet). */
    private Boolean screenOnSet;

    /** What a recreate keeps of the drawn text: the item, its text and where it came from, and the place in it. */
    private static final class RetainedText {
        final String id;
        final TextModel model;
        final String from;
        final ReadingLayout.Anchor place;
        /** The reader had scrolled away (held): held again after the restore. */
        final boolean held;
        RetainedText(String id, TextModel model, String from, ReadingLayout.Anchor place, boolean held) {
            this.id = id; this.model = model; this.from = from; this.place = place; this.held = held;
        }
    }
    /** In lyrics' slot for a text item: opens the text stage (an open book). */
    private ImageButton textButton;
    /** Right of the top bar, on the text stage only: the text size sheet. */
    private TextView aaButton;
    /** The cover's badge says Text (a text item) rather than Lyrics. */
    private boolean badgeIsText;
    private ScrollView queueScroll;
    private LinearLayout queueBox;
    private ImageButton chaptersBack;
    private LinearLayout queueList;
    /** This phone's queue in sections, or a screen's queue (QueueStage). */
    private QueueStage queueStage;
    private ImageButton playPause, prev, next, leftEdge, rightEdge;
    private ImageButton queueButton, lyricsButton, shuffleButton, moreButton, repeatButton;
    /** The device header (DeviceSurface): search on the target, and Switch (the target picker). */
    /** Under the context block while a screen's D-pad is up: Vol − and Vol + (buildDeviceBox). */
    private LinearLayout deviceBox;
    private ImageButton volumeDownButton, volumeUpButton;
    /** The remote's top row: Fit, the volume pill, Fullscreen, each where the screen takes it (DeviceSurface.picture). */
    private LinearLayout pictureRow;
    private TextView fitKey;
    private ImageButton fullscreenKey;
    /** The screen's picture as it last reported it (RemoteControlService.EXTRA_DISPLAY). */
    private DisplayReport remoteDisplay = DisplayReport.decode("");
    /** The document open on the screen (RemoteControlService.EXTRA_READING); null for none, and then no reading face. */
    private DeviceSurface.Reading remoteReading;
    /** What this phone last set a screen's fullscreen to, shown until the screen reports its own. */
    private final java.util.Map<String, Boolean> fullscreenByScreen = new java.util.concurrent.ConcurrentHashMap<>();
    /** The header's D-pad toggle ("D-pad", or "Player" while the pad is up), in search's place for a screen. */
    private ImageButton padToggle;
    private TextView leftEdgeNumber, rightEdgeNumber, clearButton;
    /** In the shuffle slot for long items: the speed ("1.2×"); music has no speed. */
    private TextView speedButton;
    /** The speed's last warning, to repaint it when it moves between the chip row and the icon row. */
    private boolean speedWarn;
    /** The amber line under the times when the target plays at another rate than the wanted one (SpeedChip). */
    private TextView speedLine;
    private FrameLayout leftEdgeBox, rightEdgeBox;
    private FrameLayout stageBox;
    private LinearLayout player, pad, readingFace;
    /** Under the stage: the names, the status line and the control zone (gone while the queue is open). */
    private LinearLayout deck;
    /**
     * The control zone, last in the deck: the player face (seek row, transport, icon row) and, for a screen, the
     * D-pad face and the reading face in the same box. A face that is not up is INVISIBLE, so the zone keeps the tallest face's height
     * and the rail and switch under it never move (DeviceSurface.faces).
     */
    private FrameLayout controlZone;
    private LinearLayout playerFace, seekRow;
    /**
     * The supporting pane of a wide window (EXPANDED and up, the cover stage): the deck, or the
     * queue's strip, beside the stage instead of under it (NowPlayingPanes). Empty otherwise.
     */
    private LinearLayout side;
    /** The stage and the deck side by side (NowPlayingPanes.twoPane). */
    private boolean twoPane;
    /** The queue's strip: progress, the item, play/pause, next, and the queue button to close it. */
    private LinearLayout strip;
    private android.widget.ProgressBar stripProgress;
    private ImageView stripCover;
    private TextView stripTitle, stripBy;
    private ImageButton stripPlay, stripNext, stripQueue;
    private boolean padShown;
    /** The pad was opened by the zone itself (a bare deck, DeviceSurface.autoFace), not by the person. */
    private boolean padAuto;
    /** The last render's bare deck, for DeviceSurface.autoFace (a change of bareness only). */
    private boolean wasBare;
    /**
     * The D-pad as a drawer (owner, 2026-12-16): up by default; a swipe down tucks it into a handle at the foot
     * of the page (a screen with nothing on it gives the room to its start panel; with something playing, the
     * player's controls come back), and a swipe up on the handle, or a tap, brings it up again.
     */
    private boolean padTucked;
    private LinearLayout padHandle;
    private float drawerY, drawerX;
    private boolean drawerArmed, drawerDragging, drawerFromHandle;
    /** D-pad and rail presses: one at a time, in order, apart from the player's reads and commands. */
    private ExecutorService padIo;
    /** A magazine's page pictures, three at a time. */
    private ExecutorService pageIo;
    /** The power button: home may take a minute to confirm a TV is on, and the pad must not wait behind it. */
    private ExecutorService powerIo;
    /** A press still waiting this long is not sent: a late OK on a menu is worse than none (R5). */
    private static final long PAD_STALE_MS = 2000;
    private static final long PAD_REPEAT_FIRST_MS = 400, PAD_REPEAT_MS = 150;
    private final List<View> padSurfaces = new ArrayList<>();
    private TextView okKey;

    @Override protected void attachBaseContext(Context base) {
        super.attachBaseContext(DaysideTheme.wrap(base));
    }

    /** A locked tablet's Lock, or a child's End and lock, among the top bar's actions (shell-kit LockControl). */
    private TextView lockAction;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        dev.daysidestation.dayside.shellkit.LockControl.ownSlot(getClass().getName());
        // A sheet over what was there: it rises on open and falls back down on close. Opened by a tap on the mini
        // player it grows out of that bar instead (MiniMorph, run once laid out: maximizeFromMini).
        maximizeFrom = getIntent() == null ? null : getIntent().getIntArrayExtra(dev.daysidestation.dayside.shellkit.MiniPlayer.EXTRA_FROM_MINI);
        if (maximizeFrom != null && maximizeFrom.length != 12) maximizeFrom = null;
        if (maximizeFrom != null) overridePendingTransition(0, 0);
        else overridePendingTransition(R.anim.dayside_np_rise, R.anim.dayside_np_hold);
        // The window is translucent from its first frame (Theme.Dayside.NowPlaying), so it can grow out of the bar
        // with the page below showing; it turns opaque once open (openSettled).
        dismissSeeThrough = android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R;
        dev.daysidestation.dayside.shellkit.PlaylistArtwork.useKept(new java.io.File(MediaPartition.files(getFilesDir()), "kept-art"));
        UiTelemetry.install(this);
        io = executor("Dayside-nowplaying");
        anchorIo = executor("Dayside-nowplaying-anchor");
        padIo = executor("Dayside-nowplaying-pad");
        pageIo = java.util.concurrent.Executors.newFixedThreadPool(3, r -> {
            Thread t = new Thread(r, "Dayside-nowplaying-pages");
            t.setDaemon(true);
            return t;
        });
        powerIo = executor("Dayside-nowplaying-power");
        artIo = executor("Dayside-nowplaying-art");
        // The waveform, chapters, lyrics and a text item's text are asked at the same time, never in a row.
        detailIo = Executors.newFixedThreadPool(4, r -> {
            Thread t = new Thread(r, "Dayside-nowplaying-detail");
            t.setDaemon(true);
            return t;
        });
        startIo = executor("Dayside-nowplaying-start");
        base = DaysideTheme.of(this);
        theme = base;
        timeDisplay = TrackDetail.TimeDisplay.of(prefs().getString("time", ""));
        ScreenShareHint.persistTo(new java.io.File(MediaPartition.files(getFilesDir()), "share-hints.json"));
        buildViews();
        Object kept = getLastNonConfigurationInstance();
        if (kept instanceof RetainedText) retainedText = (RetainedText) kept;
        chooseInitialTarget(getIntent(), saved);
        // A start this screen was opened for runs once: not again on a rotation, a recreation
        // after the process was stopped, or a reopen from Recents.
        boolean fromHistory = getIntent() != null
                && (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
        if (saved == null && !fromHistory) { if (!takeShare(getIntent())) takeStarting(getIntent()); }
        else if (saved != null) { starting = Starting.restore(saved); restoredSpeaker = starting; restoreShare(saved); }
        else stripShare(getIntent());
        // The first frame: what the mini player (or a screen's last answer, openingFrame) already showed.
        if (starting == null) starting = fromNote(target);
        if (starting == null) frame = openingFrame(target);
        loadScreens();
        // Opened as a screen's remote (the phone home's Devices tab): the pad, at once.
        if (saved == null && getIntent() != null && getIntent().getBooleanExtra(EXTRA_PAD, false) && padHere()) showPad(true);
        if (saved == null) openPickerAsked(getIntent());
        if (saved == null) openIntakeMoveAsked(getIntent());
        if (saved == null) takePullAsked(getIntent());
        render();
        openStageAsked(getIntent());
        Log.i(TAG, "now playing opened, target " + targetCategory(target) + (frame != null ? ", first frame from " + frame.why : ""));
    }

    /**
     * Opened while the mini player shows a start that has not landed (tapped elsewhere, then
     * the bar tapped): Now playing shows that start too, never what played before it.
     */
    private static Starting fromNote(String target) {
        NowPlayingNote.Entry e = NowPlayingNote.forTarget(target);
        long now = SystemClock.elapsedRealtime();
        if (e == null || !e.starting || !dev.daysidestation.dayside.shellkit.MiniPlayerState.shown(e, "", now)) return null;
        String title = NowPlayingNote.STARTING_TITLE.equals(e.title) ? "" : e.title;
        return new Starting(target, "", title, e.artist, e.artworkUrl, e.reportedAt);
    }

    /** What to draw before the controller answers for {@code id}: the mini player's entry, else a screen's last answer. */
    private FirstFrame openingFrame(String id) {
        // This target's own entry, not whichever is newer (a screen's note never seeds this phone).
        FirstFrame f = FirstFrame.seed(NowPlayingNote.forTarget(id), id);
        if (f != null || LOCAL.equals(id)) return f;
        ScreenMemory.Record r = ScreenMemory.decode(pickedSnapshot);
        if (r == null || !ScreenMemory.fresh(r.at, System.currentTimeMillis())) r = ScreenMemory.recall(this, id);
        return r == null ? null : FirstFrame.screen(r.snapshot(), id,
                r.elapsedAt(System.currentTimeMillis(), SystemClock.elapsedRealtime()));
    }

    /** A named event for the household log store (UiTelemetry: on disk first, sent when online). */
    private void note(String name, Object... kv) {
        JSONObject d = new JSONObject();
        try {
            for (int i = 0; i + 1 < kv.length; i += 2) d.put((String) kv[i], kv[i + 1]);
            d.put("target", remote() ? "screen" : "local");
        } catch (Exception ignored) { }
        UiTelemetry.event("NowPlaying", name, d);
    }

    private static ExecutorService executor(String name) {
        return Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, name);
            t.setDaemon(true);
            return t;
        });
    }

    /** Set while the window is being replaced by the full screen: the stop that follows is not "the window was closed". */
    private boolean leavingPip;

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // The app was opened again while this floats in the picture-in-picture window: the window goes and the
        // full screen takes its place (a new instance on the same intent), the video playing on.
        if (intent != null && VideoLifecycle.reopenLeavesPip(inPip || isInPictureInPictureModeSafe())) {
            note("player.pip-left", "why", "reopened");
            leavingPip = true;
            Intent again = new Intent(intent).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            finish();
            try { startActivity(again); } catch (RuntimeException refused) { Log.w(TAG, "now playing: reopen failed: " + refused.getClass().getSimpleName()); }
            return;
        }
        setIntent(intent);
        String asked = intent == null ? "" : dev.daysidestation.dayside.shellkit.ScreenAliases.now(this, intent.getStringExtra(EXTRA_TARGET));
        if (asked != null && !asked.isEmpty() && !asked.equals(target)) switchTo(asked, namedIn(intent, asked), null);
        else if (controller == null && pending == null && started) connect();
        if (!takeShare(intent)) takeStarting(intent);
        if (intent != null && intent.getBooleanExtra(EXTRA_PAD, false) && padHere()) showPad(true);
        openStageAsked(intent);
        openPickerAsked(intent);
        openIntakeMoveAsked(intent);
        takePullAsked(intent);
        if (queueStage != null) queueStage.onResume();
    }

    /** The mini player's Play on…: Now playing opens with the target picker up. */
    private void openPickerAsked(Intent intent) {
        if (intent == null || !intent.getBooleanExtra(dev.daysidestation.dayside.shellkit.MiniPlayer.EXTRA_PICKER, false)) return;
        intent.removeExtra(dev.daysidestation.dayside.shellkit.MiniPlayer.EXTRA_PICKER);
        main.post(() -> { if (hasSession()) moveTo(); else openTargets(); });
    }

    /**
     * The Devices tab's Move to… for a phone playing to home (audio intake): the picker, screens only (not this
     * phone, not a hub speaker: the hub is where the phone already plays), the one it shows on checked. A pick
     * asks home to load it there (the payload's intake-move, which clears the screen it was on); done, Now playing
     * follows it to that screen.
     */
    private void openIntakeMoveAsked(Intent intent) {
        String source = intent == null ? null : intent.getStringExtra(dev.daysidestation.dayside.shellkit.MiniPlayer.EXTRA_INTAKE_MOVE);
        if (source == null || source.isEmpty()) return;
        String name = intent.getStringExtra(dev.daysidestation.dayside.shellkit.MiniPlayer.EXTRA_INTAKE_NAME);
        String on = dev.daysidestation.dayside.shellkit.ScreenAliases.now(this, intent.getStringExtra(EXTRA_TARGET));
        intent.removeExtra(dev.daysidestation.dayside.shellkit.MiniPlayer.EXTRA_INTAKE_MOVE);
        intent.removeExtra(dev.daysidestation.dayside.shellkit.MiniPlayer.EXTRA_INTAKE_NAME);
        main.post(() -> moveIntake(source, name == null || name.isEmpty() ? "the phone" : name, on == null ? "" : on));
    }

    private void moveIntake(String source, String sourceName, String on) {
        if (screens.isEmpty() || !screensProblem.isEmpty()) loadScreens();
        List<TargetPicker.Target> all = new ArrayList<>();
        for (Screen s : screens) all.add(new TargetPicker.Target(s.id, s.name, s.type));
        if (screens.isEmpty()) all.addAll(TargetPicker.cachedScreens(getSharedPreferences("dayside.home", MODE_PRIVATE).getString("screens", "")));
        List<TargetPicker.Target> targets = new ArrayList<>();
        for (TargetPicker.Target tg : all) if (!speakerTarget(tg.type, tg.id)) targets.add(tg);
        note("intake.move.open", "source", source);
        TargetPicker.show(this, base, "Move " + sourceName + " to", targets, on, screens.isEmpty() ? "" : screensProblem, media, main,
                (id, label, snapshot) -> {
                    if (id.equals(on)) return;
                    note("intake.move", "source", source, "to", id);
                    io.execute(() -> {
                        JSONObject reply;
                        try { reply = new JSONObject(media.intakeMove(source, id, 4000)); }
                        catch (Exception unreachable) { reply = null; }
                        JSONObject r = reply;
                        main.post(() -> intakeMoved(source, id, label, snapshot, r));
                    });
                });
    }

    private void intakeMoved(String source, String id, String label, String snapshot, JSONObject reply) {
        boolean done = reply != null && reply.optBoolean("accepted", false);
        int status = reply == null ? -1 : reply.optInt("status", 0);
        note("intake.move.answer", "source", source, "to", id, "status", status, "accepted", done);
        if (isFinishing()) return;
        if (done) {
            // The header names where it plays now; nothing to say.
            switchTo(id, label, snapshot);
        } else if (status == 404 || status == 503) {
            snack("Home can't move a phone to a screen yet");
        } else if (reply == null || !reply.optBoolean("ok", false)) {
            snack("Couldn't reach home");
        } else {
            snack("Couldn't move it to " + label);
        }
    }

    /** A book page's Chapters: Now playing opens on its chapter list. */
    static final String EXTRA_STAGE = "np.stage";

    private void openStageAsked(Intent intent) {
        if (intent != null && "chapters".equals(intent.getStringExtra(EXTRA_STAGE))) {
            intent.removeExtra(EXTRA_STAGE);
            setStage(Stage.QUEUE);
            note("player.open-chapters");
        }
    }

    /** The target chosen here outlives a rotation; the opening intent's does not override it. */
    @Override protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putString(EXTRA_TARGET, target);
        // A Move's frame is its own (MoveState, not saved): a recreated Now playing shows what the target really has.
        if (starting != null && !moveHolds()) starting.save(out);
        saveShare(out);
        out.putString("stage", stage.name());
    }

    @Override protected void onRestoreInstanceState(Bundle saved) {
        super.onRestoreInstanceState(saved);
        String s = saved.getString("stage", "");
        Stage want = Stage.ART;
        for (Stage st : Stage.values()) if (st.name().equals(s)) want = st;
        // The text stage comes back as it was, Loading until the item is here, never the cover first
        // (the text is drawn again from what this screen held, or asked again after a process death).
        reopenText = want == Stage.TEXT;
        if (reopenText) textStage.reading().setLoading(TextWords.LOADING);
        // Through setStage, so the stage's views (and the queue's strip) match it after a rotation.
        stage = Stage.ART;
        if (want != Stage.ART) setStage(want);
    }

    /** A recreate (not a process death) keeps the drawn text: it is not asked of home again. */
    @Override public Object onRetainNonConfigurationInstance() {
        if (textStage == null || !textStage.hasText()) return null;
        return new RetainedText(textStage.id(), textStage.model(), textStage.from(),
                stage == Stage.TEXT ? textStage.reading().anchor() : null, !textStage.reading().following());
    }

    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        // The bars come back after a dialog or a swipe: out again while the picture has the window.
        if (hasFocus && layoutMode.immersive()) hideSystemBars(true);
    }

    @Override protected void onResume() {
        super.onResume();
        resumedNow = true;
        // Back to a reading paused while away: the pause moment stays what it was (or none), never a fresh minute.
        boolean playingNow = active(controller);
        pausedAtMs = ReadingLifecycle.pausedAt(false, playingNow, pausedAtMs, SystemClock.elapsedRealtime());
        wasPlaying = playingNow;
        applyLayout();
    }

    @Override protected void onPause() {
        resumedNow = false;
        super.onPause();
        updateKeepScreenOn();
    }

    @Override protected void onStart() {
        super.onStart();
        started = true;
        registerPipReceiver();
        reconnectMs = 1000;
        connect();
        main.post(ticker);
        if (screens.isEmpty() || !screensProblem.isEmpty()) loadScreens();
        if (queueStage != null) queueStage.onResume();
        resumeShare();
    }

    @Override protected void onStop() {
        // Stopped while in the picture-in-picture window and never resumed: the window was closed.
        if (!leavingPip && VideoLifecycle.pausesOnPipClosed(inPip || isInPictureInPictureModeSafe(), isVideo(), resumedNow) && can(Player.COMMAND_PLAY_PAUSE)) {
            controller.pause();
            note("player.pip-closed");
        }
        // `pause`: a screen lock or a call stops a playing video here too (not when it is in the small window).
        if (VideoLifecycle.pausesOnStop(videoBackground(), active(controller), filmShown(), inPip || isInPictureInPictureModeSafe())
                && can(Player.COMMAND_PLAY_PAUSE)) {
            controller.pause();
            note("player.stop-paused");
        }
        started = false;
        startShown = false;
        // A text drawn with no sound yet is said now: a process killed in the background never reaches onDestroy.
        if (textStage != null) textStage.stopped();
        pauseShare();
        // Left before the controller connected (Back at once after a tap): the start still goes out.
        // A shared video that turned ready as the person left is not played behind their back.
        if (playId != null && ShareRun.isShareRequest(playId)) playId = null;
        if (playId != null && !remote()) handOff(playId, playShuffle, playVideo, playAt, playPaused);
        playId = null;
        playVideo = false;
        playAt = -1;
        playPaused = false;
        main.removeCallbacks(ticker);
        main.removeCallbacks(reconnect);
        disconnect();
        updateKeepScreenOn();
        unregisterPipReceiver();
        super.onStop();
    }

    @Override public void finish() {
        // Closed while the tapped item still starts: the mini player below shows it, "Starting…".
        if (starting != null && !starting.isShare()) {
            NowPlayingNote.starting(starting.target, targetName, starting.title, starting.subtitle, starting.art, SystemClock.elapsedRealtime(),
                    starting.mediaId);
        }
        super.finish();
        // Collapsed into the mini player already (MiniMorph): nothing more to animate.
        if (morphedOut) overridePendingTransition(0, 0);
        else overridePendingTransition(R.anim.dayside_np_hold, R.anim.dayside_np_fall);
    }

    @Override protected void onDestroy() {
        cancelSpeakerTimers();
        main.removeCallbacks(sharePoll);
        main.removeCallbacks(hideOverlay);
        if (guardOff != null) { guardOff.run(); guardOff = null; }
        for (ExecutorService e : new ExecutorService[] { io, artIo, padIo, pageIo, powerIo, detailIo, startIo }) if (e != null) e.shutdownNow();
        // An anchor on its way still reaches the payload (it keeps it if home is away): not interrupted.
        if (anchorIo != null) anchorIo.shutdown();
        if (textStage != null) textStage.release();
        super.onDestroy();
    }

    /** Back leaves the lyrics or the queue for the cover before it leaves the screen. */
    @Override public void onBackPressed() {
        if (VideoLayout.backExitsFullscreen(layoutMode)) { toggleFullscreen(); return; }
        // The D-pad is a face of the control zone, not a panel over it: Back leaves the screen as from the player.
        // Back only goes to the cover: it is not remembered as the person's choice of stage.
        if (pagesUp() && pageRemote.back()) return;
        if (stage != Stage.ART) { setStage(Stage.ART); return; }
        note("player.dismiss", "how", "back");
        keepWatching();
        super.onBackPressed();
    }

    /** Closes Now playing (it falls to the mini player), saying how: swipe, chevron or back. */
    private void dismiss(String how) {
        Log.i(TAG, "now playing dismissed by " + how);
        note("player.dismiss", "how", how);
        keepWatching();
        finish();
    }

    /**
     * Put away while a screen or speaker has something loaded: it joins the watch list
     * (WatchList), so it stays as its own mini player rail beside this phone's and any others.
     */
    private void keepWatching() {
        if (!remote() || target == null || target.isEmpty()) return;
        if (dev.daysidestation.dayside.shellkit.NowPlayingNote.forTarget(target) == null) return;
        dev.daysidestation.dayside.shellkit.WatchList.add(this, target, targetName);
        note("player.watch", "target", "screen");
    }

    // ── swipe down to close ──────────────────────────────────────────────────

    private DismissGesture dismissRule;
    private android.view.VelocityTracker dismissVelocity;
    private float dismissX, dismissY;
    private boolean dismissArmed, dismissDragging, dismissSeeThrough;
    /** The status bar's tint (the header's top color), put back when a drag springs back. */
    private int statusTop = android.graphics.Color.BLACK;

    /**
     * Swipe down anywhere on the screen closes it (DismissGesture has the rules): the sheet
     * follows the finger and, let go far enough or flicked, falls to the mini player;
     * otherwise it springs back. Seen here, before any view, so the cover, the title and
     * empty space all take it; the view that had the touch is sent a cancel once the
     * drag is a dismiss.
     */
    @Override public boolean dispatchTouchEvent(MotionEvent e) {
        // Any touch while the controls are over the picture keeps them up a little longer.
        int act = e.getActionMasked();
        if (act == MotionEvent.ACTION_DOWN) { touching = true; lastTouchAt = SystemClock.elapsedRealtime(); }
        else if (act == MotionEvent.ACTION_UP || act == MotionEvent.ACTION_CANCEL) touching = false;
        // Every touch event keeps the controls up (a seek drag over 3 s must not hide them under the finger).
        if (layoutMode.overlaysControls() && overlayShown) armAutoHide(true);
        boolean mine = false;
        try { mine = dismissTouch(e); } catch (RuntimeException never) { /* the gesture never breaks the screen */ }
        // Sideways on the control zone's background flips its face (ZoneSwipe); never while the close drag has it.
        if (!mine) try { mine = drawerTouch(e); } catch (RuntimeException never) { /* nor the drawer's */ }
        if (!mine) try { mine = zoneTouch(e); } catch (RuntimeException never) { /* nor does this one */ }
        return mine || super.dispatchTouchEvent(e);
    }

    // ── the D-pad drawer: down to tuck it, up (or a tap on the handle) to bring it back ──

    private boolean drawerTouch(MotionEvent e) {
        if (pad == null || padHandle == null || root == null) return false;
        int action = e.getActionMasked();
        float slop = android.view.ViewConfiguration.get(this).getScaledTouchSlop();
        if (action == MotionEvent.ACTION_DOWN) {
            drawerX = e.getRawX();
            drawerY = e.getRawY();
            drawerDragging = false;
            boolean onPad = pad.isShown() && within(pad, drawerX, drawerY);
            boolean onHandle = padHandle.isShown() && within(padHandle, drawerX, drawerY);
            drawerArmed = onPad || onHandle;
            drawerFromHandle = onHandle;
            return false;
        }
        if (!drawerArmed) return false;
        float dx = e.getRawX() - drawerX, dy = e.getRawY() - drawerY;
        switch (action) {
            case MotionEvent.ACTION_MOVE:
                if (!drawerDragging) {
                    if (Math.abs(dy) < slop * 2 || Math.abs(dy) < Math.abs(dx) * 1.5f) {
                        if (Math.abs(dx) > slop * 2) drawerArmed = false;
                        return false;
                    }
                    // Down on the pad, up on the handle; the other way is not the drawer's.
                    if (drawerFromHandle ? dy > 0 : dy < 0) { drawerArmed = false; return false; }
                    drawerDragging = true;
                    MotionEvent cancel = MotionEvent.obtain(e);
                    cancel.setAction(MotionEvent.ACTION_CANCEL);
                    super.dispatchTouchEvent(cancel);
                    cancel.recycle();
                }
                if (!drawerFromHandle) {
                    float down = Math.max(0f, dy);
                    pad.setTranslationY(down);
                    pad.setAlpha(Math.max(0.2f, 1f - down / Math.max(1f, pad.getHeight())));
                }
                return true;
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL: {
                drawerArmed = false;
                if (!drawerDragging) return false;
                drawerDragging = false;
                boolean done = action == MotionEvent.ACTION_UP && Math.abs(dy) > dp(40);
                if (drawerFromHandle) { if (done) untuckPad(); }
                else if (done) tuckPad();
                else pad.animate().translationY(0f).alpha(1f).setDuration(FACE_MS).start();
                return true;
            }
            default:
                return drawerDragging;
        }
    }

    private static boolean within(View v, float rawX, float rawY) {
        int[] at = new int[2];
        v.getLocationOnScreen(at);
        return rawX >= at[0] && rawX < at[0] + v.getWidth() && rawY >= at[1] && rawY < at[1] + v.getHeight();
    }

    /** Tucks the D-pad: with nothing loaded into the handle; with something on, back to the player's controls. */
    private void tuckPad() {
        tick(pad);
        note("device.pad-drawer", "to", "down", "bare", wasBare);
        pad.animate().translationY(pad.getHeight()).alpha(0f).setDuration(FACE_MS).withEndAction(() -> {
            pad.setTranslationY(0f);
            pad.setAlpha(1f);
            if (wasBare) { padTucked = true; applyDrawer(); }
            else showPad(false);
        }).start();
    }

    private void untuckPad() {
        tick(padHandle);
        note("device.pad-drawer", "to", "up");
        padTucked = false;
        if (!padShown) showPad(true);
        applyDrawer();
    }

    /** The drawer as it stands: the zone, or the handle in its place. */
    private void applyDrawer() {
        if (controlZone == null || padHandle == null) return;
        boolean tucked = padTucked && padShown && remote() && wasBare && !readingUp();
        int zone = tucked ? View.GONE : View.VISIBLE, handle = tucked ? View.VISIBLE : View.GONE;
        if (controlZone.getVisibility() != zone) controlZone.setVisibility(zone);
        if (padHandle.getVisibility() != handle) padHandle.setVisibility(handle);
    }

    /** The tucked drawer's handle: a grip and "Remote", 48 dp; a tap or a swipe up opens it. */
    private LinearLayout buildPadHandle() {
        LinearLayout h = new LinearLayout(this);
        h.setOrientation(LinearLayout.VERTICAL);
        h.setGravity(Gravity.CENTER);
        h.setMinimumHeight(dp(48));
        h.addView(grip(), gripLp());
        TextView word = theme.text(this, "Remote", DaysideTheme.Type.LABEL, theme.inkMuted, false);
        word.setPadding(0, dp(4), 0, 0);
        word.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams wordLp = new LinearLayout.LayoutParams(-2, -2);
        wordLp.gravity = Gravity.CENTER_HORIZONTAL;
        h.addView(word, wordLp);
        h.setBackground(theme.pressable(DaysideTheme.round(0x00000000, dp(12))));
        h.setContentDescription("Remote, tucked away. Double-tap to show it");
        h.setTag(R.id.dayside_np_own_drag, Boolean.TRUE);
        h.setOnClickListener(v -> untuckPad());
        UiTelemetry.tag(h, "device.pad-handle");
        h.setVisibility(View.GONE);
        return h;
    }

    /** The drawer's grip: a short rounded bar. */
    private View grip() {
        View g = new View(this);
        g.setBackground(DaysideTheme.round(theme.inkMuted, dp(2)));
        g.setAlpha(0.6f);
        g.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        return g;
    }

    private LinearLayout.LayoutParams gripLp() {
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(32), dp(4));
        lp.gravity = Gravity.CENTER_HORIZONTAL;
        return lp;
    }

    // ── swipe sideways on the control zone ───────────────────────────────────

    private ZoneSwipe zoneRule;
    private float zoneX, zoneY;
    private boolean zoneArmed, zoneSwiping;

    /**
     * A sideways swipe on the zone's own background flips between the player and the D-pad (ZoneSwipe has the
     * rules), an accelerator for the switch. Seen here, beside the swipe down to close: that one lets go of any
     * drag that goes sideways, and this one of any that goes down, so they never both take a drag.
     */
    private boolean zoneTouch(MotionEvent e) {
        if (controlZone == null || root == null) return false;
        if (zoneRule == null) {
            zoneRule = new ZoneSwipe(getResources().getDisplayMetrics().density,
                    android.view.ViewConfiguration.get(this).getScaledTouchSlop());
        }
        int action = e.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            zoneX = e.getRawX();
            zoneY = e.getRawY();
            zoneSwiping = false;
            zoneArmed = zoneMayStart((int) zoneX, (int) zoneY);
            return false;
        }
        if (!zoneArmed) return false;
        if (dismissDragging) { zoneArmed = false; return false; }
        float dx = e.getRawX() - zoneX, dy = e.getRawY() - zoneY;
        switch (action) {
            case MotionEvent.ACTION_POINTER_DOWN:
                if (!zoneSwiping) zoneArmed = false;
                return zoneSwiping;
            case MotionEvent.ACTION_MOVE:
                if (!zoneSwiping) {
                    ZoneSwipe.Move m = zoneRule.decide(dx, dy);
                    if (m == ZoneSwipe.Move.NOT_MINE) { zoneArmed = false; return false; }
                    if (m == ZoneSwipe.Move.UNDECIDED) return false;
                    zoneSwiping = true;
                    // Whatever had the touch lets go of it.
                    MotionEvent cancel = MotionEvent.obtain(e);
                    cancel.setAction(MotionEvent.ACTION_CANCEL);
                    super.dispatchTouchEvent(cancel);
                    cancel.recycle();
                }
                return true;
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL: {
                zoneArmed = false;
                if (!zoneSwiping) return false;
                zoneSwiping = false;
                Boolean to = action == MotionEvent.ACTION_UP ? zoneRule.flipTo(dx, dy, padShown) : null;
                if (to != null) {
                    tick(controlZone);
                    note("device.pad-swipe", "to", to ? "pad" : "player");
                    showPad(to);
                }
                return true;
            }
            default:
                return zoneSwiping;
        }
    }

    /** Whether a touch here may become a sideways flip: on the zone of a target with a D-pad, off every key and control. */
    private boolean zoneMayStart(int x, int y) {
        boolean twoFaces = remote() && deck.isShown() && zoneControls().pad && !readingUp();
        if (!twoFaces) return false;
        List<View> under = viewsAt(root, x, y, new ArrayList<>());
        boolean onZone = under.contains(controlZone), onControl = false;
        for (View v : under) {
            if (v == controlZone || v == playerFace || v == pad) continue;
            if (v.isClickable() || v.isLongClickable() || v.getTag(R.id.dayside_np_own_drag) != null) onControl = true;
        }
        return ZoneSwipe.mayStart(true, onZone, onControl, dismissDragging);
    }

    private boolean dismissTouch(MotionEvent e) {
        if (root == null) return false;
        if (dismissRule == null) {
            dismissRule = new DismissGesture(getResources().getDisplayMetrics().density,
                    android.view.ViewConfiguration.get(this).getScaledTouchSlop());
        }
        int action = e.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            dismissX = e.getRawX();
            dismissY = e.getRawY();
            dismissDragging = false;
            dismissArmed = dismissMayStart((int) dismissX, (int) dismissY);
            if (dismissVelocity != null) dismissVelocity.clear(); else dismissVelocity = android.view.VelocityTracker.obtain();
        }
        if (!dismissArmed) return false;
        if (dismissVelocity != null) dismissVelocity.addMovement(e);
        float dx = e.getRawX() - dismissX, dy = e.getRawY() - dismissY;
        switch (action) {
            case MotionEvent.ACTION_POINTER_DOWN:
                if (!dismissDragging) dismissArmed = false;
                return dismissDragging;
            case MotionEvent.ACTION_MOVE:
                if (!dismissDragging) {
                    DismissGesture.Move m = dismissRule.decide(dx, dy);
                    if (m == DismissGesture.Move.NOT_MINE) { dismissArmed = false; return false; }
                    if (m == DismissGesture.Move.UNDECIDED) return false;
                    dismissDragging = true;
                    // The view that had the touch (the cover's skip, a row) lets go of it.
                    MotionEvent cancel = MotionEvent.obtain(e);
                    cancel.setAction(MotionEvent.ACTION_CANCEL);
                    super.dispatchTouchEvent(cancel);
                    cancel.recycle();
                    root.animate().cancel();
                    seeThrough(true);
                    // The page collapses into the mini player under the finger (MiniMorph); where it cannot (no
                    // layout yet), the sheet slides as before.
                    morphWay = MiniMorph.Direction.MINIMIZE;
                    beginMorph(null);
                    morphStartedAt = SystemClock.elapsedRealtime();
                }
                if (morphLayer != null) showMorph(morph.progress(DismissGesture.offset(dy)));
                else root.setTranslationY(DismissGesture.offset(dy));
                return true;
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL: {
                dismissArmed = false;
                if (!dismissDragging) return false;
                dismissDragging = false;
                float vy = 0;
                if (dismissVelocity != null) { dismissVelocity.computeCurrentVelocity(1000); vy = dismissVelocity.getYVelocity(); }
                if (morphLayer != null) {
                    // Past 30 % of the way, or a fast fling down, completes it; otherwise it springs back.
                    boolean done = action == MotionEvent.ACTION_UP && MiniMorph.completes(morphP, vy);
                    if (done) tick(root);
                    runMorph(done ? 1f : 0f, "minimize", morphStartedAt);
                    return true;
                }
                if (action == MotionEvent.ACTION_UP && dismissRule.closes(dx, dy, root.getHeight(), vy)) {
                    tick(root);
                    dismiss("swipe");
                } else {
                    root.animate().translationY(0).setDuration(200)
                            .setInterpolator(new android.view.animation.DecelerateInterpolator())
                            .withEndAction(() -> seeThrough(false)).start();
                }
                return true;
            }
            default:
                return dismissDragging;
        }
    }

    /** Whether a touch at this point may become a swipe down to close. */
    private boolean dismissMayStart(int x, int y) {
        if (pagesUp() && pageRemote.ownsDrag()) return false;
        // A video fills the window (landscape, fullscreen, picture-in-picture): a drag there is not a close.
        if (!layoutMode.allowsDismissSwipe()) return false;
        boolean ownDrag = false, scrolledList = false;
        for (View v : viewsAt(root, x, y, new ArrayList<>())) {
            if (v.getTag(R.id.dayside_np_own_drag) != null) ownDrag = true;
            if (v.canScrollVertically(-1)) scrolledList = true;
        }
        boolean listStage = stage != Stage.ART;
        boolean atTop;
        if (stage == Stage.LYRICS) atTop = !lyricsView.canScrollVertically(-1);
        else if (stage == Stage.QUEUE) atTop = chapterList() ? !queueScroll.canScrollVertically(-1) : queueStage.atTop();
        else if (stage == Stage.TEXT) atTop = textStage.atTop();
        else atTop = true;
        return DismissGesture.mayStart(listStage, atTop, ownDrag, scrolledList);
    }

    /** Every shown view under the point, outermost first. */
    private static List<View> viewsAt(View v, int x, int y, List<View> out) {
        if (v == null || !v.isShown()) return out;
        android.graphics.Rect r = new android.graphics.Rect();
        if (!v.getGlobalVisibleRect(r) || !r.contains(x, y)) return out;
        out.add(v);
        if (v instanceof ViewGroup) {
            ViewGroup g = (ViewGroup) v;
            for (int i = g.getChildCount() - 1; i >= 0; i--) {
                int before = out.size();
                viewsAt(g.getChildAt(i), x, y, out);
                if (out.size() > before) break;
            }
        }
        return out;
    }

    // ── minimize / maximize (MiniMorph) ─────────────────────────────────────

    /** The mini bar's bounds this was opened from (a tap on it): it grows out of them once laid out. */
    private int[] maximizeFrom;
    private MiniMorph morph;
    private MorphLayer morphLayer;
    private android.animation.ValueAnimator morphRun;
    /** Where the morph is (0: the full player, 1: the mini bar); when the gesture or run began. */
    private float morphP;
    private long morphStartedAt;
    /** Collapsed into the mini player: finish() adds no animation of its own. */
    private boolean morphedOut;

    /** The system's animator duration scale (developer options, Remove animations): 0 turns every morph into a cut. */
    private float animatorScale() {
        try { return android.provider.Settings.Global.getFloat(getContentResolver(), android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 1f); }
        catch (RuntimeException unreadable) { return 1f; }
    }

    /**
     * Builds the morph between this page and the mini bar ({@code bar}, else the rail last drawn for this target,
     * else where a rail would be): the cover (the stage's, its box for a video), the title and the page. False where
     * it cannot (not laid out, a video filling the window).
     */
    private boolean beginMorph(int[] bar) {
        if (morphLayer != null) return true;
        FrameLayout host = findViewById(android.R.id.content);
        if (host == null || root == null || root.getWidth() == 0 || title == null || art == null) return false;
        if (!layoutMode.allowsDismissSwipe()) return false;
        int[] hostAt = new int[2];
        host.getLocationOnScreen(hostAt);
        float density = getResources().getDisplayMetrics().density;
        int[] b = bar != null ? bar : dev.daysidestation.dayside.shellkit.MiniBounds.of(target);
        if (b == null) b = MiniMorph.estimatedBar(host.getWidth(), hostAt[1] + host.getHeight(), density);
        View coverView = art.isShown() && art.getWidth() > 0 ? art : stageBox;
        if (coverView == null || coverView.getWidth() == 0) return false;
        MiniMorph.Box page = new MiniMorph.Box(hostAt[0], hostAt[1], hostAt[0] + host.getWidth(), hostAt[1] + host.getHeight());
        morph = new MiniMorph(screenBox(coverView), MiniMorph.Box.of(b, 4), page, MiniMorph.Box.of(b, 0),
                0f,
                dp(dev.daysidestation.dayside.shellkit.MiniBounds.COVER_CORNER_DP), dp(dev.daysidestation.dayside.shellkit.MiniBounds.BAR_CORNER_DP), dp(24));
        try {
            int tile = base == null ? android.graphics.Color.DKGRAY : base.tile;
            morphLayer = new MorphLayer(host, root, coverView, coverView == art ? art.getDrawable() : null, statusTop, dev.daysidestation.dayside.shellkit.MiniBounds.fill(target, tile), tile, dp(6), morph);
        } catch (RuntimeException refused) {
            Log.i(TAG, "now playing: no morph (" + refused.getClass().getSimpleName() + ")");
            morph = null;
            return false;
        }
        return true;
    }

    private static MiniMorph.Box screenBox(View v) {
        int[] at = new int[2];
        v.getLocationOnScreen(at);
        return new MiniMorph.Box(at[0], at[1], at[0] + v.getWidth(), at[1] + v.getHeight());
    }

    /** Which way the morph runs: the swipe down and its spring back, or the open from a tap on the mini player. */
    private MiniMorph.Direction morphWay = MiniMorph.Direction.MINIMIZE;

    private void showMorph(float p) {
        morphP = MiniMorph.clamp(p);
        if (morphLayer != null) morphLayer.show(morphP, morphWay);
    }

    /**
     * Runs the morph from where it is to {@code to} (1: into the mini bar, then closes; 0: back to the full player),
     * eased, its share of {@link MiniMorph#FULL_MS} at the animator scale (0: at once). Logs np.transition.
     */
    private void runMorph(float to, String direction, long since) {
        if (morphRun != null) morphRun.cancel();
        final float from = morphP;
        long ms = MiniMorph.duration(from, to, animatorScale());
        final boolean minimize = "minimize".equals(direction);
        morphWay = minimize ? MiniMorph.Direction.MINIMIZE : MiniMorph.Direction.MAXIMIZE;
        Runnable done = () -> {
            morphRun = null;
            showMorph(to);
            boolean completed = minimize ? to >= 1f : to <= 0f;
            note("np.transition", "direction", direction, "ms", SystemClock.elapsedRealtime() - since,
                    "outcome", completed ? "completed" : "cancelled");
            if (to >= 1f) {
                // The bar beneath is in the same place: close without a further animation.
                morphedOut = true;
                dismiss("swipe");
                return;
            }
            if (morphLayer != null) { morphLayer.end(); morphLayer = null; }
            morph = null;
            seeThrough(false);
        };
        if (ms == 0) { done.run(); return; }
        morphRun = android.animation.ValueAnimator.ofFloat(0f, 1f);
        morphRun.setDuration(ms);
        morphRun.setInterpolator(MiniMorph::eased);
        morphRun.addUpdateListener(a -> showMorph(from + (to - from) * (float) a.getAnimatedValue()));
        morphRun.addListener(new android.animation.AnimatorListenerAdapter() {
            private boolean cancelled;
            @Override public void onAnimationCancel(android.animation.Animator a) { cancelled = true; }
            @Override public void onAnimationEnd(android.animation.Animator a) { if (!cancelled) done.run(); }
        });
        morphRun.start();
    }

    /**
     * Opened by a tap on the mini player: the exact reverse of the swipe down, from the bar's bounds to the full
     * page, before the first frame is drawn (so the bar never jumps). At animator scale 0, or where the morph cannot
     * be built, it is simply open.
     */
    private void maximizeFromMini() {
        int[] bar = maximizeFrom;
        maximizeFrom = null;
        if (bar == null || root == null) { openSettled(); return; }
        root.getViewTreeObserver().addOnPreDrawListener(new android.view.ViewTreeObserver.OnPreDrawListener() {
            @Override public boolean onPreDraw() {
                root.getViewTreeObserver().removeOnPreDrawListener(this);
                long at = SystemClock.elapsedRealtime();
                if (animatorScale() <= 0f || !beginMorph(bar)) {
                    note("np.transition", "direction", "maximize", "ms", 0, "outcome", "completed");
                    openSettled();
                    return true;
                }
                morphWay = MiniMorph.Direction.MAXIMIZE;
                showMorph(1f);
                runMorph(0f, "maximize", at);
                return true;
            }
        });
    }

    /** Open and still: the window turns opaque (the page below stops drawing) after the rise, or at once after a morph. */
    private void openSettled() {
        if (root == null) return;
        root.postDelayed(() -> { if (!dismissDragging && morphLayer == null) seeThrough(false); }, 300);
    }

    /**
     * While the sheet is dragged the screen below shows through (Android 11+: the window
     * turns translucent and its own background clear; the page keeps its own). Before 11 the
     * sheet moves over the page color. Undone when it springs back.
     */
    private void seeThrough(boolean on) {
        // The window paints the status bar in the header's tint (applyTheme). Left painted, it stays at the
        // top while the sheet moves down: a strip of the header trailing the drag. Clear while dragged.
        getWindow().setStatusBarColor(on ? android.graphics.Color.TRANSPARENT : statusTop);
        if (on == dismissSeeThrough || android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.R) return;
        dismissSeeThrough = on;
        try {
            if (on) getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(android.graphics.Color.TRANSPARENT));
            setTranslucent(on);
            if (!on) getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(base == null ? android.graphics.Color.BLACK : base.background));
        } catch (RuntimeException refused) {
            Log.i(TAG, "now playing: no see-through drag (" + refused.getClass().getSimpleName() + ")");
        }
    }

    /**
     * Lost or never got the player (the service was killed, a bind failed on a cold start):
     * say so and try again while the screen is open, rather than sit on disabled controls.
     */
    private void lostPlayer(String why) {
        connectionLine = why;
        render();
        if (!started) return;
        main.removeCallbacks(reconnect);
        main.postDelayed(reconnect, reconnectMs);
        Log.w(TAG, "now playing: " + why + ", again in " + reconnectMs + " ms");
        reconnectMs = Math.min(15_000, reconnectMs * 2);
    }

    // ── targets ──────────────────────────────────────────────────────────────

    private SharedPreferences prefs() { return getSharedPreferences(PREFS, MODE_PRIVATE); }

    /** The seek bar's span for an item with chapters: Chapter (default) or Whole book, remembered (§12d). */
    private BarScope.Mode barMode() { return BarScope.mode(prefs().getString(BarScope.PREF, null)); }

    private BarScope.Span barSpan(long position, long duration) {
        if (chapters.isEmpty()) return BarScope.span(duration, null, null, position, BarScope.Mode.BOOK);
        return BarScope.span(duration, chapters.starts, chapters.ends, position, barMode());
    }

    /** The times either side of the bar: the chapter's elapsed and remaining in chapter mode, the file's otherwise. */
    private void setTimes(long position, long duration, float speed) {
        BarScope.Span s = barSpan(position, duration);
        long at = s.chapterMode ? Math.max(0, position - s.startMs) : position;
        long length = s.chapterMode ? s.lengthMs() : duration;
        showTimes(PlayTimes.of(at, length, speed));
        renderQualityBadge();
    }

    /** One row under the bar: "1:06" in ink on the left; "−2:31 at 2×" muted on the right, the rate dimmer still. */
    private void showTimes(PlayTimes t) {
        CharSequence right = timeWords(t.leftWords(), t.rateWords());
        if (!TextUtils.equals(elapsed.getText(), t.elapsed)) elapsed.setText(t.elapsed);
        if (!TextUtils.equals(remaining.getText(), right)) remaining.setText(right);
        seekRow.setContentDescription(t.spoken());
    }

    /** "−2:31" then "at 2×" at half the muted ink's strength; the whole line takes the muted ink (applyTheme). */
    private CharSequence timeWords(String time, String rate) {
        android.text.SpannableStringBuilder b = new android.text.SpannableStringBuilder(time);
        if (rate.isEmpty()) return b;
        if (b.length() > 0) b.append('\u00a0');
        int from = b.length();
        b.append(rate);
        b.setSpan(new android.text.style.ForegroundColorSpan(DaysideTheme.withAlpha(theme.inkMuted, 0x99)), from, b.length(), android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return b;
    }

    /** The badge's words for this phone's video now ("" at its best, or for anything else). */
    private String qualityBadgeText() {
        MediaController c = controller;
        if (c == null || remote() || !isVideo()) return "";
        ContextQuality q = DaysideMediaService.qualityNow();
        ContextQuality.Answer a = q == null ? null : q.answer();
        if (a == null) return "";
        androidx.media3.common.VideoSize size = c.getVideoSize();
        String delivered = QualityBadge.delivered(NodeItems.quality(c.getCurrentMediaItem()), size.width, size.height);
        return QualityBadge.text(delivered, a.best, q.steppedDown(), a.capped && delivered.equals(q.decided()));
    }

    private void renderQualityBadge() {
        if (qualityBadge == null) return;
        renderQualitySlot();
        promptStepDown();
        String text = qualityBadgeText();
        if (!text.contentEquals(qualityBadge.getText())) qualityBadge.setText(text);
        qualityBadge.setVisibility(text.isEmpty() ? View.GONE : View.VISIBLE);
        qualityBadge.setContentDescription(text.isEmpty() ? null : "Quality " + text + ". Change quality");
    }

    private void chooseBarMode() {
        BarScope.Mode now = barMode();
        dev.daysidestation.dayside.shellkit.ItemSheet.of(this, "NowPlaying").heading("Progress bar", "What the seek bar spans in a book with chapters")
                .row(now == BarScope.Mode.CHAPTER ? dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_check : dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_chapters,
                        "Chapter", "The current chapter, its time either side", () -> setBarMode(BarScope.Mode.CHAPTER))
                .row(now == BarScope.Mode.BOOK ? dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_check : dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_progress_bar,
                        "Whole book", "The whole book, the current chapter marked", () -> setBarMode(BarScope.Mode.BOOK))
                .show();
    }

    private void setBarMode(BarScope.Mode m) {
        prefs().edit().putString(BarScope.PREF, BarScope.saved(m)).apply();
        note("player.progress-bar", "mode", BarScope.saved(m));
        tickPosition();
    }

    private void chooseInitialTarget(Intent intent, Bundle saved) {
        String asked = saved != null ? saved.getString(EXTRA_TARGET) : null;
        if (asked == null || asked.isEmpty()) asked = intent == null ? null : intent.getStringExtra(EXTRA_TARGET);
        if (asked == null || asked.isEmpty()) asked = prefs().getString(EXTRA_TARGET, LOCAL);
        asked = dev.daysidestation.dayside.shellkit.ScreenAliases.now(this, asked);
        target = asked;
        targetName = LOCAL.equals(asked) ? "This phone" : namedIn(intent, asked);
    }

    /** The name the opening screen passed for {@code id} (Starting.EXTRA_TARGET_NAME), else the one known here. */
    private String namedIn(Intent intent, String id) {
        String named = intent == null ? null : intent.getStringExtra(Starting.EXTRA_TARGET_NAME);
        if (named != null && !named.trim().isEmpty() && id.equals(intent.getStringExtra(EXTRA_TARGET))) {
            if (!LOCAL.equals(id)) prefs().edit().putString("name:" + id, named.trim()).apply();
            return named.trim();
        }
        return nameOf(id);
    }

    private String nameOf(String id) {
        if (LOCAL.equals(id)) return "This phone";
        for (Screen s : screens) if (s.id.equals(id)) return s.name;
        return prefs().getString("name:" + id, id);
    }

    /** @param snapshot the screen's answer the picker read (ScreenMemory's encoding), or null */
    private void switchTo(String id, String name, String snapshot) {
        Log.i(TAG, "now playing target " + targetCategory(id));
        closeSpeedSheet();
        // The Sound sheet shows the screen it opened on: another target closes it.
        if (soundSheet != null) { soundSheet.dismiss(); soundSheet = null; }
        speakerLevel = -1;
        if (!id.equals(target)) targetIntent.ask(name);
        note("player.target", "to", targetCategory(id));
        disconnect();
        target = id;
        padTucked = false;
        targetName = name;
        prefs().edit().putString(EXTRA_TARGET, id).putString("name:" + id, name).apply();
        setIntent(new Intent(getIntent()).putExtra(EXTRA_TARGET, id));
        main.removeCallbacks(reconnect);
        reconnectMs = 1000;
        connectionLine = "";
        remoteStatus = "";
        remoteScreens = "";
        remoteDoing = "";
        remoteReach = "";
        remoteLocked = "";
        remoteNextSong = false;
        remoteDisplay = DisplayReport.decode("");
        remoteReading = null;
        remoteRate = SpeedChip.decode("");
        rememberedFor = "";
        rememberedRate = -1f;
        rememberedAnswer = null;
        rememberedAnswered = false;
        remoteContext = ShowContext.NONE;
        earlyExtras = null;
        shownArtwork = null;
        // A pad the zone opened for the last target (a bare deck) does not carry over; one the person chose does.
        // The zone opens it again for this target if it is bare.
        if (padShown && padAuto) showPad(false);
        padAuto = false;
        wasBare = false;
        resetPosition();
        pickedSnapshot = snapshot;
        // From the first frame, what that target is playing (the picker's answer, the mini player's entry).
        ScreenMemory.Record picked = ScreenMemory.decode(snapshot);
        frame = picked != null && !LOCAL.equals(id)
                ? FirstFrame.screen(picked.snapshot(), id, picked.elapsedAt(System.currentTimeMillis(), SystemClock.elapsedRealtime()))
                : null;
        if (frame == null) frame = openingFrame(id);
        renderTargets();
        render();
        connect();
    }

    private void loadScreens() {
        io.execute(() -> {
            List<Screen> found = new ArrayList<>();
            String problem = "", list = null;
            try {
                JSONObject reply = new JSONObject(media.screens(6000));
                JSONArray items = reply.optJSONArray("items");
                if (items != null && items.length() > 0) list = items.toString();
                for (int i = 0; items != null && i < items.length(); i++) {
                    JSONObject s = items.getJSONObject(i);
                    // wakeable is there whenever home's screen list was read for it: then power and volume are said too.
                    boolean said = s.has("wakeable");
                    found.add(new Screen(s.getString("id"), s.optString("name", s.getString("id")), s.optString("type", ""),
                            said ? s.optString("power", "") : null, said ? s.optBoolean("volume", false) : null));
                    found.get(found.size() - 1).shortName = s.optString("shortName", "");
                    found.get(found.size() - 1).preposition = s.optString("preposition", "");
                    found.get(found.size() - 1).controls = said ? pictureControls(s.optJSONArray("controls")) : null;
                    // The screen list reads each screen's mix; a screen without one keeps the volume it had.
                    JSONObject mix = s.optJSONObject("mix");
                    found.get(found.size() - 1).mix = mix != null ? mix.toString() : (reply.optBoolean("ok", false) ? "" : null);
                    // What the screen's receiver advertised; "" for none (the phone then keeps its type guess).
                    JSONObject advertised = s.optJSONObject("capabilities");
                    found.get(found.size() - 1).caps = advertised != null ? advertised.toString() : (said ? "" : null);
                }
                if (!reply.optBoolean("ok", false)) problem = "Screens unavailable";
            } catch (Exception unavailable) {
                problem = "Can't reach home";
            }
            String p = problem, fresh = list;
            main.post(() -> {
                screens.clear();
                screens.addAll(found);
                SharedPreferences.Editor e = prefs().edit();
                for (Screen sc : found) {
                    e.putString("type:" + sc.id, sc.type);
                    // What the rail offers, kept so it is drawn at once on the next open; left as it was when home's list did not answer.
                    if (sc.power != null) e.putString("power:" + sc.id, DeviceSurface.powerKnown(sc.power) ? sc.power : "");
                    if (sc.volume != null) e.putBoolean("volume:" + sc.id, sc.volume);
                    if (sc.controls != null) e.putString("controls:" + sc.id, sc.controls);
                    if (sc.mix != null) e.putString("mix:" + sc.id, sc.mix);
                    if (sc.caps != null) e.putString("caps:" + sc.id, sc.caps);
                    // A screen asleep says nothing; what it last said still tells whether it can be moved to.
                    if (sc.caps != null && !sc.caps.isEmpty()) e.putString("capsSaid:" + sc.id, sc.caps);
                }
                e.apply();
                screensProblem = p;
                dev.daysidestation.dayside.shellkit.ScreenAliases.save(this, fresh);
                String merged = dev.daysidestation.dayside.shellkit.ScreenAliases.now(this, target);
                if (!merged.equals(target)) {
                    switchTo(merged, nameOf(merged), null);
                    return;
                }
                if (!LOCAL.equals(target)) {
                    String named = nameOf(target);
                    // The pick was sent before the names were known: send it again, named.
                    if (!named.equals(targetName) && controller != null && controller.isConnected()) {
                        targetName = named;
                        Bundle args = new Bundle();
                        args.putString(RemoteControlService.EXTRA_DEVICE, target);
                        args.putString(RemoteControlService.EXTRA_NAME, named);
                        controller.sendCustomCommand(new SessionCommand(RemoteControlService.TARGET, Bundle.EMPTY), args);
                    }
                    targetName = named;
                }
                renderTargets();
                render();
            });
        });
    }

    // ── the controller ───────────────────────────────────────────────────────

    private boolean remote() { return !LOCAL.equals(target); }

    /**
     * The D-pad for this target: a remote one that takes input. A speaker is known by its locked "input" once its
     * session answers, and by its registry type before then (an idle speaker's answer carries no config).
     */
    private boolean padHere() {
        return padOffered(remote(), remoteLocked) && !speakerTarget(prefs().getString("type:" + target, ""), target);
    }

    /** This phone's player error, by cause: home unreachable (it retries) or the item itself. */
    private static String errorLine() {
        String why = PlaybackRecovery.statusNow();
        return why.isEmpty() ? PlaybackRecovery.WONT_PLAY : why;
    }

    /** After a contained Media3 failure (MainLoopGuard): drop this controller and build a new one. */
    private Runnable guardOff;

    private void connect() {
        if (guardOff == null) guardOff = MainLoopGuard.onContained(() -> {
            if (isFinishing() || isDestroyed()) return;
            disconnect();
            connect();
        });
        if (pending != null || controller != null) return;
        Class<?> service = remote() ? RemoteControlService.class : DaysideMediaService.class;
        final String forTarget = target;
        try {
            SessionToken token = new SessionToken(this, new ComponentName(this, service));
            pending = new MediaController.Builder(this, token)
                    .setListener(new MediaController.Listener() {
                        @Override public void onExtrasChanged(MediaController c, Bundle extras) {
                            // The service sends its extras on connect, before the future hands us the controller:
                            // kept, and applied once it is ours (else the reach waits for a change that may never come).
                            if (c != controller) {
                                if (controller == null) earlyExtras = extras;
                                return;
                            }
                            applyExtras(extras);
                        }
                        @Override public void onDisconnected(MediaController c) {
                            if (c == controller) {
                                controller = null;
                                if (surfaceOn == c) surfaceOn = null;   // the controller is gone with its surface binding
                                // The last state stays on screen, greyed, rather than "Nothing playing".
                                frame = FirstFrame.lost(lastDrawn);
                                lostPlayer("Reconnecting…");
                            }
                        }
                    })
                    .buildAsync();
            final ListenableFuture<MediaController> mine = pending;
            mine.addListener(() -> {
                if (mine != pending) return;
                pending = null;
                try {
                    MediaController c = mine.get();
                    if (!forTarget.equals(target) || isFinishing()) { c.release(); return; }
                    controller = c;
                    if (earlyExtras != null) { Bundle early = earlyExtras; earlyExtras = null; applyExtras(early); }
                    connectedAt = SystemClock.elapsedRealtime();
                    frame = null;
                    connectionLine = "";
                    reconnectMs = 1000;
                    final String connectedTo = idOf(c.getCurrentMediaItem());
                    c.addListener(new Player.Listener() {
                        /** The item held at the last events and its place, and why the timeline changed in these (-1: it did not). */
                        private String heldId = connectedTo;
                        private int heldIndex = c.getCurrentMediaItemIndex();
                        private int timelineReason = -1;
                        @Override public void onTimelineChanged(androidx.media3.common.Timeline timeline, int reason) {
                            if (timelineReason != Player.TIMELINE_CHANGE_REASON_PLAYLIST_CHANGED) timelineReason = reason;
                        }
                        @Override public void onEvents(Player player, Player.Events events) {
                            String now = idOf(player.getCurrentMediaItem());
                            if (Starting.itemChanged(timelineReason, heldId, now)) itemChangedAt = SystemClock.elapsedRealtime();
                            heldId = now;
                            heldIndex = player.getCurrentMediaItemIndex();
                            timelineReason = -1;
                            render();
                        }
                        @Override public void onRenderedFirstFrame() { videoStage.onFirstFrame(); pictureFirstFrame(); trimFromFrame(); render(); }
                        @Override public void onPlaybackStateChanged(int state) {
                            videoStage.onBuffering(state == Player.STATE_BUFFERING);
                            if (state == Player.STATE_READY) videoStage.onReady();
                            render();
                        }
                        @Override public void onIsPlayingChanged(boolean isPlaying) { if (isPlaying) videoStage.onPlaying(); render(); }
                        @Override public void onMediaItemTransition(MediaItem item, int reason) {
                            // Raised for the same item's new words too: those are only drawn.
                            if (Starting.moved(remote() ? -1 : timelineReason, heldId, heldIndex, idOf(item), c.getCurrentMediaItemIndex())) { closeSpeedSheet(); videoStage.onTransition(); }
                            render();
                        }
                        @Override public void onPlayerError(androidx.media3.common.PlaybackException error) { videoStage.onError(); talkPictureError(error); render(); }
                        @Override public void onVideoSizeChanged(androidx.media3.common.VideoSize size) { if (size.width > 0 && size.height > 0) videoStage.onSize(); render(); }
                    });
                    // Every connect: a fresh controller has no surface (a rotation or onStart builds a new one).
                    syncVideoSurface();
                    hearQueue(remote() ? null : QueueController.live());
                    if (remote()) {
                        Bundle args = new Bundle();
                        args.putString(RemoteControlService.EXTRA_DEVICE, target);
                        args.putString(RemoteControlService.EXTRA_NAME, targetName);
                        // In this process only (RemoteControlService is not exported and has no process of its own): no size limit.
                        if (pickedSnapshot != null) args.putString(RemoteControlService.EXTRA_SNAPSHOT, pickedSnapshot);
                        pickedSnapshot = null;
                        c.sendCustomCommand(new SessionCommand(RemoteControlService.TARGET, Bundle.EMPTY), args);
                        watch(c, true);
                    }
                    playPending();
                    render();
                } catch (Exception failed) {
                    Log.w(TAG, "now playing: no media controller: " + failed.getClass().getSimpleName());
                    lostPlayer("Could not reach the player; trying again");
                }
            }, main::post);
        } catch (RuntimeException failed) {
            Log.w(TAG, "now playing: could not reach the media service: " + failed.getClass().getSimpleName());
            pending = null;
            lostPlayer("Could not reach the player; trying again");
        }
    }

    private static String idOf(MediaItem item) { return item == null ? "" : item.mediaId; }

    private void watch(MediaController c, boolean on) {
        Bundle args = new Bundle();
        args.putBoolean(RemoteControlService.EXTRA_ON, on);
        c.sendCustomCommand(new SessionCommand(RemoteControlService.WATCH, Bundle.EMPTY), args);
    }

    private void disconnect() {
        hearQueue(null);
        if (pending != null) { MediaController.releaseFuture(pending); pending = null; }
        MediaController c = controller;
        controller = null;
        if (c == null) return;
        // Detach the picture first: a surface must never stay attached to a released controller.
        detachVideoSurface(c);
        // A talk heard with this screen gone decodes sound only (spec 7.3): the service turns its video track off.
        sendPictureWanted(c, false);
        // Releasing the controller does not stop anything: the session keeps its player.
        if (remote() && c.isConnected()) watch(c, false);
        c.release();
    }

    /**
     * Attaches the picture to this phone's controller when a video is current, and takes it off
     * when it is not (spike A0: setVideoSurfaceView through the queue player works as is; a
     * surface binds to one controller at a time). A screen target never attaches. Idempotent:
     * called after every connect and from every render.
     */
    private void syncVideoSurface() {
        MediaController c = controller;
        MediaItem item = c == null || c.getMediaItemCount() == 0 ? null : c.getCurrentMediaItem();
        // A talk's picture is wanted only in its picture stages here (TalkStage.wantsSurface); a film as always.
        boolean talk = isTalk(item);
        TalkStage.Mode shown = talk ? talkShown(item) : TalkStage.Mode.READ;
        boolean picture = talk && TalkStage.wantsSurface(shown, stage == Stage.TEXT);
        // A video at Audio only plays its sound with the art: no surface, so no small window and no fullscreen.
        boolean film = NodeItems.isVideo(item) && !VideoFields.audioOnly(NodeItems.quality(item));
        videoStage.setItem(item != null && (film || picture), remote(), item == null ? "" : item.mediaId);
        // Watch and read draws on the docked picture's own surface; fullscreen (Watch) and a film on the cover's.
        android.view.SurfaceView target = talk && shown == TalkStage.Mode.BOTH ? talkPicture.surface() : videoSurface;
        boolean want = VideoLayout.surfaceMayAttach(layoutApplied, videoStage.wantsSurface() && c != null && c.isConnected() && c.isCommandAvailable(Player.COMMAND_SET_VIDEO_SURFACE));
        if (want) {
            if (surfaceOn != c || surfaceView != target) {
                detachVideoSurface(surfaceOn);
                try {
                    c.setVideoSurfaceView(target);
                    surfaceOn = c;
                    surfaceView = target;
                    videoStage.surfaceAttached(SystemClock.elapsedRealtime());
                    note("player.video-surface", "attached", true);
                } catch (RuntimeException refused) {
                    Log.w(TAG, "now playing: video surface refused: " + refused.getClass().getSimpleName());
                }
            }
        } else if (surfaceOn != null) {
            detachVideoSurface(surfaceOn);
        }
        syncVideoTrack(c);
    }

    /** Takes the picture off {@code c} (a no-op for null or a controller it is not on). */
    private void detachVideoSurface(MediaController c) {
        if (c == null || surfaceOn != c) return;
        android.view.SurfaceView view = surfaceView != null ? surfaceView : videoSurface;
        surfaceOn = null;
        surfaceView = null;
        try {
            c.clearVideoSurfaceView(view);
        } catch (RuntimeException gone) {
            Log.w(TAG, "now playing: video surface clear failed: " + gone.getClass().getSimpleName());
        }
        note("player.video-surface", "attached", false);
    }

    /**
     * Tells the service whether a talk's picture is wanted here (TalkStage.pictureWanted: a picture stage shows it on
     * an attached surface, and it has not failed). The service owns the video track (TalkStage.serviceTrackOn: off for
     * a talk unless wanted, on for anything else). Sent after every attach or detach when the wish changed, and again
     * to every new controller; never to a screen.
     */
    private void syncVideoTrack(MediaController c) {
        if (c == null || remote() || !c.isConnected()) return;
        MediaItem item = c.getMediaItemCount() == 0 ? null : c.getCurrentMediaItem();
        boolean talk = isTalk(item);
        boolean wanted = talk && TalkStage.pictureWanted(talkShown(item), surfaceOn == c, pictureFailed(item));
        sendPictureWanted(c, wanted);
    }

    private void sendPictureWanted(MediaController c, boolean on) {
        if (c == null || remote() || !c.isConnected()) return;
        if (pictureSentTo == c && pictureSent == on) return;
        boolean first = pictureSentTo != c;
        pictureSentTo = c;
        pictureSent = on;
        Bundle args = new Bundle();
        args.putBoolean(TalkStage.ARG_ON, on);
        try {
            c.sendCustomCommand(new SessionCommand(TalkStage.ACTION_PICTURE, Bundle.EMPTY), args);
        } catch (RuntimeException refused) {
            Log.w(TAG, "now playing: picture wish not sent: " + refused.getClass().getSimpleName());
            pictureSentTo = null;
            return;
        }
        if (!first || on) {
            note("player.talk-video-track", "on", on);
            Log.i(TAG, "now playing: a talk's picture " + (on ? "wanted" : "not wanted"));
        }
    }


    // ── a conference talk's picture (spec 7) ───────────────────────────────────

    /** A conference talk: home's text kind {@code talk} (its stream may be the mp4 or the sound alone). */
    private static boolean isTalk(MediaItem item) { return TalkStage.TALK.equals(NodeItems.textKind(item)); }

    private MediaItem currentItem() {
        MediaController c = controller;
        return c == null || c.getMediaItemCount() == 0 ? null : c.getCurrentMediaItem();
    }

    /** The talk's mode as it shows: Read wherever no picture can be shown here (TalkStage.effective). */
    private TalkStage.Mode talkShown(MediaItem item) {
        return TalkStage.effective(talkMode, remote(), NodeItems.hasPicture(item));
    }

    /** A talk in Watch: its picture fullscreen on the cover stage's layout. */
    private boolean watchingTalk() {
        MediaItem item = currentItem();
        return isTalk(item) && talkShown(item) == TalkStage.Mode.WATCH;
    }

    /** A film's picture is up: the small window, leaving and the video screen-on rule are for it, never for a talk's (spec 7.1). */
    private boolean filmShown() {
        MediaItem item = currentItem();
        return TalkStage.film(videoStage.state() != VideoStage.State.HIDDEN, NodeItems.textKind(item), NodeItems.hasPicture(item));
    }

    /** {@code player.stage}'s word: a talk's text stage is text+picture or text, its fullscreen picture-full (spec 14.1). */
    private String stageWord(Stage s) {
        MediaItem item = currentItem();
        if (isTalk(item)) {
            TalkStage.Mode shown = talkShown(item);
            if (s == Stage.TEXT) return TalkStage.stageWord(shown == TalkStage.Mode.WATCH ? TalkStage.Mode.BOTH : shown);
            if (s == Stage.ART && shown == TalkStage.Mode.WATCH) return TalkStage.stageWord(TalkStage.Mode.WATCH);
        }
        return s.name().toLowerCase(Locale.ROOT);
    }

    /**
     * Each render: a talk's mode follows the window. Watch and read on the text stage goes to Watch
     * when a phone turns to landscape (not in two panes); Watch comes back to Watch and read when it is
     * upright with no fullscreen asked (Exit fullscreen, Back, or turned back), or when no picture can
     * show any more (kept, a screen, the sound alone: the text, spec 7.7).
     */
    private void settleTalk() {
        MediaItem item = currentItem();
        if (!isTalk(item)) return;
        if (talkMode == TalkStage.Mode.WATCH && talkShown(item) != TalkStage.Mode.WATCH) {
            talkMode = TalkStage.Mode.BOTH;
            if (stage == Stage.ART) setStage(Stage.TEXT);
            return;
        }
        TalkStage.Mode next = talkMode;
        if (talkMode == TalkStage.Mode.BOTH && stage == Stage.TEXT && talkShown(item) == TalkStage.Mode.BOTH) {
            // Two panes win (spec 5.2): at 840 dp and wider a turn keeps the text in the main pane, the picture beside it.
            boolean wide = WindowClass.of(getResources().getConfiguration().screenWidthDp).atLeast(WindowClass.EXPANDED);
            next = TalkStage.onRotate(talkMode, isLandscape(), wide);
        } else if (talkMode == TalkStage.Mode.WATCH) {
            next = TalkStage.settle(talkMode, isLandscape(), fullscreenFlag);
        }
        if (next != talkMode) enterTalkMode(next, next == TalkStage.Mode.WATCH ? "fullscreen" : "exit");
    }

    /** Moves a talk to {@code next} (Watch on the cover stage's fullscreen layout, else the text stage) and says so. */
    private void enterTalkMode(TalkStage.Mode next, String action) {
        talkMode = next;
        Stage want = next == TalkStage.Mode.WATCH ? Stage.ART : Stage.TEXT;
        if (stage != want) setStage(want);
        else noteTalkStage();
        note("text.picture", "action", action);
        render();
    }

    private void noteTalkStage() {
        String word = stageWord(stage);
        Log.i(TAG, "now playing stage " + word);
        note("player.stage", "to", word);
        syncPictureButton();
    }

    /** Hide picture: Read, remembered for talks; the surface goes and the video track with it at the next render. */
    private void hidePicture() {
        talkMode = TalkStage.Mode.READ;
        pictureAskedAt = -1;
        rememberTalk();
        note("text.picture", "action", "hide");
        noteTalkStage();
        render();
    }

    /**
     * Show picture: Watch and read, remembered. Over the sound alone (the rendition, a kept copy's too)
     * the service swaps the same item to its mp4 in place, at the same place, the queue untouched;
     * offline the words say the picture needs home (spec 12).
     */
    private void showPicture() {
        MediaController c = controller;
        MediaItem item = currentItem();
        if (c == null || !isTalk(item) || remote()) return;
        TalkStage.Show what = TalkStage.onShowPicture(online(), NodeItems.hasPicture(item));
        if (what == TalkStage.Show.NEEDS_HOME) {
            snack(TextWords.PICTURE_OFFLINE);
            Log.i(TAG, "now playing: show picture offline on the sound alone");
            return;
        }
        if (what == TalkStage.Show.SWAP) {
            String why = DaysideMediaService.showTalkPicture(item.mediaId);
            if (!why.isEmpty()) {
                Log.w(TAG, "now playing: show picture: no swap (" + why + ")");
                note("player.talk-picture-swap", "why", why);
                return;
            }
        }
        talkMode = TalkStage.Mode.BOTH;
        rememberTalk();
        pictureAskedAt = SystemClock.elapsedRealtime();
        noteTalkStage();
        render();
    }

    /** Whether the phone has a network now (Show picture over the sound alone needs home). */
    private boolean online() {
        android.net.ConnectivityManager cm = getSystemService(android.net.ConnectivityManager.class);
        if (cm == null) return true;
        android.net.Network n = cm.getActiveNetwork();
        android.net.NetworkCapabilities caps = n == null ? null : cm.getNetworkCapabilities(n);
        return caps != null && caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET);
    }

    /** The picture's Fullscreen icon: Watch, asking the window to turn when it is upright. */
    private void pictureFullscreen() {
        talkMode = TalkStage.Mode.WATCH;
        // The request first: the render setStage makes must see fullscreen asked, or Watch would settle straight back.
        if (!isLandscape() && !fullscreenFlag) toggleFullscreen();
        enterTalkMode(TalkStage.Mode.WATCH, "fullscreen");
    }

    /** {@code stage.text.talk}: both or read (never watch). */
    private void rememberTalk() {
        getSharedPreferences(TextPrefs.PREFS, MODE_PRIVATE).edit()
                .putString(TextPrefs.stageKey(TalkStage.TALK), TalkStage.remembered(talkMode)).apply();
    }

    private boolean pictureFailed(MediaItem item) {
        return item != null && !pictureFailedFor.isEmpty() && pictureFailedFor.equals(item.mediaId);
    }

    /**
     * A player error while a talk's picture shows: a decoder's, once per item, gives the picture up
     * (its track off) and plays the sound on from where it was; the picture's place says
     * "Couldn't play the picture · Try again" (spec 12).
     */
    private void talkPictureError(androidx.media3.common.PlaybackException error) {
        MediaController c = controller;
        MediaItem item = currentItem();
        if (c == null || !c.isConnected() || remote() || !isTalk(item)) return;
        boolean shown = surfaceOn == c && talkShown(item) != TalkStage.Mode.READ;
        if (!TalkStage.keepsSound(error.errorCode, shown, pictureFailed(item))) return;
        // The service owns the recovery (track off, then prepare): this screen only asks for it.
        if (!DaysideMediaService.recoverTalkPicture(item.mediaId)) return;
        pictureFailedFor = item.mediaId;
        pictureAskedAt = -1;
        Log.w(TAG, "now playing: a talk's picture failed (" + error.getErrorCodeName() + "); the sound goes on");
        note("player.talk-picture-error", "code", error.getErrorCodeName());
        syncVideoTrack(c);
    }

    /** The first frame after Show picture: {@code text.picture} with how long it took (spec 15: 1 s). */
    private void pictureFirstFrame() {
        if (pictureAskedAt < 0) return;
        long ms = SystemClock.elapsedRealtime() - pictureAskedAt;
        pictureAskedAt = -1;
        note("text.picture", "action", "show", "firstFrameMs", ms);
        Log.i(TAG, "now playing: picture first frame in " + ms + " ms");
    }

    // ── the baked-in border: a course recorded as a window on a grey card (FrameTrim) ──

    /** The item whose window is decided (from its thumbnail or its first decoded frame); "" for none yet. */
    private String trimFor = "";
    /** How it was decided: "thumb", "frame" or "none". */
    private String trimFrom = "";

    /** The item changed: its window is not known yet (the poster and the surface take the whole frame until it is). */
    private void resetTrim(String mediaId) {
        if (mediaId.equals(trimFor)) return;
        trimFor = mediaId;
        trimFrom = "";
        artFrame.setWindow(null);
    }

    /**
     * Reads a still of this item (its thumbnail) for a baked-in border: found, the poster is drawn cropped to the
     * window and the live surface is laid out so the window fills the box. {@code from}: "thumb" or "frame".
     */
    private Bitmap trimWith(Bitmap b, String from) {
        if (b == null || remote() || !isVideo()) return b;
        final int w = 160, h = 90;
        Bitmap small = Bitmap.createScaledBitmap(b, w, h, true);
        int[] px = new int[w * h];
        small.getPixels(px, 0, w, 0, 0, w, h);
        int[] box = FrameTrim.inner(px, w, h);
        if (trimFrom.isEmpty() || box != null) {
            trimFrom = box == null ? "none" : from;
            artFrame.setWindow(FrameTrim.share(box, w, h));
            artFrame.post(this::logTrim);
        }
        if (box == null) return b;
        int[] r = FrameTrim.scale(box, w, h, b.getWidth(), b.getHeight());
        return Bitmap.createBitmap(b, r[0], r[1], r[2], r[3]);
    }

    /** The first decoded frame, when the thumbnail showed no border: read once off the surface (PixelCopy). */
    private void trimFromFrame() {
        if (remote() || !isVideo() || !"none".equals(trimFrom) && !trimFrom.isEmpty()) return;
        if (videoSurface.getVisibility() != View.VISIBLE || videoSurface.getHolder().getSurface() == null
                || !videoSurface.getHolder().getSurface().isValid()) return;
        String forId = trimFor;
        Bitmap copy = Bitmap.createBitmap(320, 180, Bitmap.Config.ARGB_8888);
        try {
            android.view.PixelCopy.request(videoSurface, copy, result -> {
                if (result != android.view.PixelCopy.SUCCESS || !forId.equals(trimFor) || isDestroyed()) return;
                trimFrom = "";
                trimWith(copy, "frame");
            }, main);
        } catch (RuntimeException refused) {
            Log.w(TAG, "np.frame-trim: the frame could not be read: " + refused.getClass().getSimpleName());
        }
    }

    /** np.frame-trim: the window found (in shares of the frame) and where the surface went in the box (dp). */
    private void logTrim() {
        float[] w = artFrame.window();
        float d = getResources().getDisplayMetrics().density;
        int[] r = artFrame.surfaceRect;
        String rect = w == null ? "none" : String.format(Locale.US, "%.3f,%.3f,%.3f,%.3f", w[0], w[1], w[2], w[3]);
        String surface = Math.round(r[0] / d) + "," + Math.round(r[1] / d) + " " + Math.round(r[2] / d) + "x" + Math.round(r[3] / d);
        Log.i(TAG, "np.frame-trim " + trimFrom + " window " + rect + " box " + Math.round(artFrame.getWidth() / d) + "x"
                + Math.round(artFrame.getHeight() / d) + "dp surface " + surface + "dp");
        note("np.frame-trim", "from", trimFrom, "window", rect, "surfaceDp", surface,
                "boxDp", Math.round(artFrame.getWidth() / d) + "x" + Math.round(artFrame.getHeight() / d));
    }

    /** Show picture sits beside Aa on a talk's text stage in Read, on this phone. */
    private void syncPictureButton() {
        if (pictureButton == null) return;
        MediaItem item = currentItem();
        boolean show = stage == Stage.TEXT && isTalk(item) && !remote() && talkShown(item) == TalkStage.Mode.READ;
        pictureButton.setVisibility(show ? View.VISIBLE : View.GONE);
    }

    /** The docked picture in Watch and read: in the text stage in one column, above the deck in two panes. */
    private void renderTalkPicture(VideoStage.State state, androidx.media3.common.VideoSize size) {
        if (talkPicture == null) return;
        MediaItem item = currentItem();
        boolean docked = isTalk(item) && stage == Stage.TEXT && talkShown(item) == TalkStage.Mode.BOTH;
        talkPicture.setVisibility(docked ? View.VISIBLE : View.GONE);
        textStage.showDock(docked && !twoPane);
        syncPictureButton();
        boolean cover = twoPane && isTalk(item) && stage == Stage.TEXT && talkShown(item) == TalkStage.Mode.READ;
        if (sideCover != null) {
            if (cover && sideCover.getDrawable() != art.getDrawable()) sideCover.setImageDrawable(art.getDrawable());
            sideCover.setVisibility(cover ? View.VISIBLE : View.GONE);
        }
        if (!docked) return;
        talkPicture.setRatio(VideoStage.frameRatio(size.width, size.height, size.pixelWidthHeightRatio));
        talkPicture.setPoster(art.getDrawable());
        talkPicture.render(state);
    }

    /** Puts the docked picture where the panes want it; its surface is taken off first (it attaches again on the render). */
    private void placeTalkPicture() {
        if (talkPicture == null) return;
        ViewGroup want = twoPane ? side : textStage.dock();
        if (talkPicture.getParent() == want) return;
        if (surfaceView == talkPicture.surface()) detachVideoSurface(surfaceOn);
        if (talkPicture.getParent() != null) ((ViewGroup) talkPicture.getParent()).removeView(talkPicture);
        if (twoPane) {
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-1, -2);
            lp.bottomMargin = dp(Space.M);
            side.addView(talkPicture, 0, lp);
            if (sideCover.getParent() == null) {
                LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(-1, -2);
                clp.bottomMargin = dp(Space.M);
                side.addView(sideCover, 1, clp);
            }
        } else {
            textStage.dock().addView(talkPicture, new FrameLayout.LayoutParams(-1, -2));
        }
    }

    /** The stage's view for the state: the picture's shape, the poster, the wait and the error. Main thread. */
    /** The small window must not keep a stale frame once playback stopped or ended or the item is not a video. */
    private void closePipWhenNothingToShow() {
        MediaController c = controller;
        if (!(inPip || isInPictureInPictureModeSafe()) || c == null || !c.isConnected() || leavingPip) return;
        if (VideoLifecycle.keepsPip(isVideo(), c.getPlaybackState(), c.getPlayerError() != null, !VideoHeal.notice().isEmpty())) return;
        note("player.pip-left", "why", "nothing-to-show");
        finish();
    }

    /** A video's art once its bitmap is measured (width over height, raw); 0 until then: the resolver's art shape. */
    private float remoteArtWh;
    private boolean remoteArtBackdrop;
    /**
     * What home says of the art in the box ({@link MediaShape#ofHome}), NONE when it does not. Decided when the art
     * is asked for and held for as long as its picture shows: neither the picture nor facts that come later change it.
     */
    private MediaShape.Shape homeShape = MediaShape.Shape.NONE;

    /** {@link #homeShape} for the item whose art is drawn now; NONE while a start is shown (the player still holds the item before it). */
    private MediaShape.Shape homeShapeNow(boolean hasItem) {
        MediaController c = controller;
        if (!hasItem || starting != null || c == null || c.getMediaItemCount() == 0) return MediaShape.Shape.NONE;
        return MediaShape.ofHome(mediaNow(), isVideo(), remoteArtBackdrop);
    }

    /** The picture's width over height for its box; 0 where home gave the shape: the box is then that shape's own. */
    private float boxArtWh() { return homeShape != MediaShape.Shape.NONE ? 0f : remoteArtWh; }

    /** The item's art: a video's landscape backdrop when it has one (ArtFrame.pick), else its cover. */
    private Uri pickArt(androidx.media3.common.MediaMetadata meta) { return pickArt(meta, isVideo()); }

    private Uri pickArt(androidx.media3.common.MediaMetadata meta, boolean video) {
        String backdrop = meta.extras == null ? "" : meta.extras.getString(NodeItems.EXTRA_BACKDROP, "");
        remoteArtBackdrop = backdrop != null && backdrop.startsWith("https://");
        String url = ArtFrame.pick(video, backdrop, meta.artworkUri == null ? "" : meta.artworkUri.toString());
        return url == null || url.isEmpty() ? null : Uri.parse(url);
    }

    /**
     * The presentation (Presentation, the owner's MECE table): every layout path asks this and nothing else for
     * what the stage is. Idle: the start panel is up. The art's shape: a moving picture here its own; this phone's
     * video before it plays the landscape box its picture will fill; else the shape home gave the art, else its measured one.
     */
    private Presentation presentation() {
        boolean idle = !startShownFor.isEmpty() && stage == Stage.ART;
        return Presentation.of(artShape(), kindShape(), remote() ? Presentation.Place.SCREEN : Presentation.Place.PHONE, idle);
    }

    /** The size of the picture of the item shown; unknown while a start is shown or the player still gives the last video's. */
    private androidx.media3.common.VideoSize pictureSize(MediaController c) {
        return c == null || starting != null || videoStage.sizeStale() ? androidx.media3.common.VideoSize.UNKNOWN : c.getVideoSize();
    }

    private MediaShape.Shape artShape() {
        if (!isVideo()) return glyphShown ? MediaShape.Shape.NONE : MediaShape.Shape.SQUARE;
        MediaController c = controller;
        if (!remote() && videoStage.state() != VideoStage.State.HIDDEN) {
            // A live picture keeps its own shape: portrait is vertical, anything else the landscape box (cropped to it).
            androidx.media3.common.VideoSize size = pictureSize(c);
            float wh = size.width > 0 && size.height > 0 ? size.width * size.pixelWidthHeightRatio / size.height : 0f;
            return wh > 0 && wh < 1f ? MediaShape.Shape.VERTICAL : MediaShape.Shape.LANDSCAPE;
        }
        if (!remote() && !audioOnlyHere()) return MediaShape.Shape.LANDSCAPE;
        if (!(remoteArtWh > 0)) return MediaShape.Shape.NONE;
        return homeShape != MediaShape.Shape.NONE ? homeShape : MediaShape.bucket(remoteArtWh, false);
    }

    /** The item's own shape before its art is known: home's word for it; without one, a film with no backdrop is its poster; other video landscape. */
    private MediaShape.Shape kindShape() {
        if (!isVideo()) return MediaShape.Shape.SQUARE;
        if (homeShape != MediaShape.Shape.NONE) return homeShape;
        MediaController c = controller;
        MediaItem item = c == null ? null : c.getCurrentMediaItem();
        boolean film = item != null && item.mediaId != null && shareOf(item) == null;
        return ArtFrame.placeholder(true, remoteArtBackdrop, film) > 1f ? MediaShape.Shape.TALL : MediaShape.Shape.LANDSCAPE;
    }

    private void renderVideoStage() {
        VideoStage.State state = videoStage.state();
        // A screen's video has no surface here: its poster in the picture's 16:9 frame, never music's square cover.
        boolean remoteVideo = remote() && isVideo();
        boolean video = state != VideoStage.State.HIDDEN || remoteVideo;
        MediaController c = controller;
        androidx.media3.common.VideoSize size = c == null ? androidx.media3.common.VideoSize.UNKNOWN : c.getVideoSize();
        if (c != null) videoStage.onTick(c.isPlaying(), size.width > 0 && size.height > 0, SystemClock.elapsedRealtime());
        state = videoStage.state();
        // A talk's picture that could not be decoded says so while its sound goes on.
        if (state != VideoStage.State.HIDDEN && pictureFailed(c == null ? null : c.getCurrentMediaItem())) state = VideoStage.State.ERROR;
        // Gone while the error overlay is up: nothing of the picture shows round the overlay's corners.
        videoSurface.setVisibility(VideoErrors.surfaceShows(state) ? View.VISIBLE : View.GONE);
        // A video at Audio only here: its art at its own shape (measured, 16:9 until then), not music's square.
        boolean artOnly = !video && audioOnlyHere();
        // The box's shape is the presentation's; a live picture keeps its own.
        androidx.media3.common.VideoSize own = pictureSize(c);
        artFrame.setRatio(video && !remoteVideo ? VideoStage.frameRatio(own.width, own.height, own.pixelWidthHeightRatio)
                : presentation().boxRatio(boxArtWh()));
        // A live picture keeps its shape; a drawn one (cover, still, poster) is cropped to the full-bleed box.
        artFrame.setLive(state != VideoStage.State.HIDDEN && !remoteVideo);
        placeMedia();
        videoSpinner.setVisibility(state == VideoStage.State.BUFFERING ? View.VISIBLE : View.GONE);
        // While home repairs a refused source the overlay says so, with the time and no Try again (VideoErrorLadder).
        // No m:ss clock in the words: nothing re-renders the stage while a heal is waiting, so it would sit frozen.
        String heal = FullscreenPill.withoutClock(VideoHeal.notice());
        lastHealNotice = heal;
        boolean healing = !heal.isEmpty() && video && !remoteVideo;
        errorWords.setText(healing ? heal : isTalk(c == null ? null : c.getCurrentMediaItem()) ? TextWords.PICTURE_ERROR : "Couldn\u2019t play this video");
        errorRetry.setVisibility(healing ? View.GONE : View.VISIBLE);
        videoError.setVisibility(state == VideoStage.State.ERROR || healing ? View.VISIBLE : View.GONE);
        boolean gone = videoStage.hidesPoster();
        if (gone && !posterGone) {
            posterGone = true;
            art.animate().cancel();
            art.animate().alpha(0f).setDuration(220).start();
        } else if (!gone && posterGone) {
            posterGone = false;
            art.animate().cancel();
            art.setAlpha(1f);
        }
        renderTalkPicture(state, size);
        if (!video && controlsDim) setControlsDim(false);
        artFrame.setContentDescription(video && !remoteVideo ? "Video. Tap to dim or show the controls"
                : "Cover. Tap for lyrics; swipe left for next, right for previous");
    }

    /** Try again on the error: ask the player to prepare the same item again. */
    private void retryVideo() {
        MediaController c = controller;
        if (c == null || !c.isConnected()) return;
        // A talk's picture given up while its sound went on: the track again, nothing else restarted.
        if (pictureFailed(c.getCurrentMediaItem())) {
            DaysideMediaService.retryTalkPicture(pictureFailedFor);
            pictureFailedFor = "";
            note("player.video-retry", "talk", true);
            videoStage.tryAgain();
            render();
            return;
        }
        note("player.video-retry");
        videoStage.tryAgain();
        c.prepare();
        c.play();
        render();
    }

    /** Dims the deck (its controls stay in place and live) so the picture has the page, or brings it back. */
    private void setControlsDim(boolean dim) {
        controlsDim = dim;
        deck.animate().cancel();
        deck.animate().alpha(dim ? 0.3f : 1f).setDuration(160).start();
        note("player.video-controls", "dim", dim);
    }

    // ── fullscreen, rotation and picture-in-picture ────────────────────────────

    private boolean isLandscape() {
        return getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
    }

    private boolean isInPictureInPictureModeSafe() {
        try { return android.os.Build.VERSION.SDK_INT >= 26 && isInPictureInPictureMode(); } catch (RuntimeException e) { return false; }
    }

    private int[] videoSize() {
        MediaController c = controller;
        androidx.media3.common.VideoSize size = c == null ? androidx.media3.common.VideoSize.UNKNOWN : c.getVideoSize();
        return new int[] { size.width, size.height };
    }

    /** A rotation does not recreate this screen (the manifest says so): the layout follows, and the theme if the system's changed. */
    @Override public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        // The text reflows: back to the same block and the same fraction into it, not the same pixel (a following view goes to the mark).
        ReadingLayout.Anchor place = stage == Stage.TEXT && textStage.hasText() ? textStage.reading().anchor() : null;
        base = DaysideTheme.of(this);
        theme = base;
        applyTheme();
        note("player.configuration", "landscape", isLandscape());
        applyLayout();
        applyPanes();
        if (place != null) textStage.reading().restore(place);
        // The render settles a talk's mode for the turned window (settleTalk: Watch and read <-> Watch).
        render();
    }

    /**
     * The window's arrangement (NowPlayingPanes): one column up to MEDIUM, no wider than 720 dp and
     * centred between the window class's margins; from EXPANDED up the stage and the deck side by
     * side. Only for the cover stage: fullscreen, the small window and the controls over a picture
     * keep the column as applyMode sets it. Moves only the deck and the strip, between the column
     * and the supporting pane; called from applyMode (before its own layout of the deck) and on
     * every configuration change, so a resize that keeps the mode re-arranges too.
     */
    private void applyPanes() {
        if (root == null || side == null) return;
        Configuration cfg = getResources().getConfiguration();
        int windowDp = cfg.screenWidthDp;
        WindowClass wc = WindowClass.of(windowDp);
        boolean portraitStage = layoutMode == VideoLayout.Mode.PORTRAIT_STAGE && !inPip;
        boolean want = NowPlayingPanes.twoPane(wc, portraitStage);
        int sideDp = NowPlayingPanes.sideDp(windowDp, wc, want);
        if (portraitStage) col.setPadding(dp(sideDp), dp(Space.XS), dp(sideDp), dp(Space.M));
        if (want != twoPane) {
            twoPane = want;
            note("player.panes", "two", want, "windowDp", windowDp, "class", wc.name().toLowerCase(Locale.ROOT));
            LinearLayout.LayoutParams stripLp = (LinearLayout.LayoutParams) strip.getLayoutParams();
            ((ViewGroup) deck.getParent()).removeView(deck);
            ((ViewGroup) strip.getParent()).removeView(strip);
            if (want) {
                player.setOrientation(LinearLayout.HORIZONTAL);
                player.setGravity(Gravity.CENTER_VERTICAL);
                stageBox.setLayoutParams(new LinearLayout.LayoutParams(0, -1, 1));
                side.addView(deck, new LinearLayout.LayoutParams(-1, -2));
                side.addView(strip, stripLp);
                player.addView(side, new LinearLayout.LayoutParams(0, -1));
            } else {
                player.removeView(side);
                player.setOrientation(LinearLayout.VERTICAL);
                player.setGravity(Gravity.NO_GRAVITY);
                stageBox.setLayoutParams(new LinearLayout.LayoutParams(-1, 0, 1));
                player.addView(deck, new LinearLayout.LayoutParams(-1, -2));
                player.addView(strip, stripLp);
            }
            if (!layoutMode.hidesAllChrome()) {
                QueueChrome chrome = QueueChrome.of(stage == Stage.QUEUE, stage == Stage.TEXT, twoPane);
                deck.setVisibility(chrome.deck ? View.VISIBLE : View.GONE);
                strip.setVisibility(chrome.strip ? View.VISIBLE : View.GONE);
                topBar.setVisibility(chrome.header ? View.VISIBLE : View.GONE);
            }
            // Two panes put the deck back beside the text: the status line goes with it (placeStatus); one column, under the times.
            leftoverUnder = null;
        leftoverMode = -1;
            render();
        }
        // The text has the main pane in two panes (no header or compact transport of its own then).
        textStage.setTwoPane(twoPane);
        // A talk's picture sits above the deck in the supporting pane there, under the header in one column.
        placeTalkPicture();
        if (twoPane) {
            // The supporting pane a column wide, the class's gutter between it and the stage.
            LinearLayout.LayoutParams slp = (LinearLayout.LayoutParams) side.getLayoutParams();
            int width = dp(NowPlayingPanes.supportingDp(windowDp - 2 * sideDp)), gap = dp(wc.gutterDp());
            if (slp.width != width || slp.getMarginStart() != gap) {
                slp.width = width;
                slp.setMarginStart(gap);
                side.setLayoutParams(slp);
            }
        }
    }

    /** Picks the stage's geometry for the window and applies it when it changed. Main thread; every render. */
    private void applyLayout() {
        if (root == null) return;
        VideoStage.State vs = videoStage.state();
        boolean picture = VideoLayout.pictureShown(inPip, vs, stage == Stage.ART, padShown);
        // The fullscreen request ends with the video (or with a screen taking over), judged only from a live controller:
        // between connections the stage reads HIDDEN for a moment and that must not drop the request.
        if (fullscreenFlag && vs == VideoStage.State.HIDDEN && !inPip && controller != null && controller.isConnected()) endFullscreenRequest();
        if (orientationAsked != VideoLayout.Request.NONE && VideoLayout.releaseRequest(orientationAsked, isLandscape())) {
            orientationAsked = VideoLayout.Request.NONE;
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        }
        int[] size = videoSize();
        VideoLayout.Mode m = VideoLayout.of(picture ? MediaKind.VIDEO : MediaKind.MUSIC, isLandscape(), fullscreenFlag, inPip, size[0], size[1]);
        if (m != layoutMode) {
            frameSeen.clear();
            layoutMode = m;
            applyMode();
        }
        if (layoutMode == VideoLayout.Mode.LANDSCAPE_FULL) compactDeck();
        if (!layoutApplied) { layoutApplied = true; syncVideoSurface(); }
        syncFullscreenButton(vs);
        syncFullscreenLayer();
        syncOverlay();
        updateKeepScreenOn();
        updatePipParams();
    }

    /**
     * True fullscreen: the picture's surface moves into the edge-to-edge layer (FullscreenLayer), the portrait
     * column steps aside, and the window may extend under a cutout (Fill) while Fit keeps clear of it.
     */
    private void setFullscreenLayer(boolean on) {
        if (on == fsActive) return;
        fsActive = on;
        detachVideoSurface(surfaceOn);
        if (on) {
            artFrame.removeView(videoSurface);
            artFrame.removeView(videoSpinner);
            fsLayer.adopt(videoSurface, videoSpinner);
        } else {
            ((ViewGroup) videoSurface.getParent()).removeView(videoSurface);
            ((ViewGroup) videoSpinner.getParent()).removeView(videoSpinner);
            artFrame.addView(videoSurface, 0, new FrameLayout.LayoutParams(-1, -1));
            artFrame.addView(videoSpinner, new FrameLayout.LayoutParams(dp(40), dp(40), Gravity.CENTER));
        }
        // The HD mark goes with the picture: in the fullscreen layer, over its own controls' layer; back in the frame after.
        if (upgradeMark != null) {
            ((ViewGroup) upgradeMark.getParent()).removeView(upgradeMark);
            FrameLayout.LayoutParams ml = new FrameLayout.LayoutParams(-2, dp(Space.L), Gravity.BOTTOM | Gravity.START);
            if (on) fsLayer.addView(upgradeMark, ml); else artFrame.addView(upgradeMark, ml);
        }
        // The layer resets the surface's scale (FullscreenLayer.adopt): an inset picture is laid again in its new frame.
        insetHeight = -1;
        col.setVisibility(on ? View.GONE : View.VISIBLE);
        fsLayer.setActive(on);
        // Under the cutout, over the bars' places, black behind (phone 390: the theme's green down the cutout side).
        FullscreenWindow.apply(getWindow(), on);
        syncVideoSurface();
    }

    /** Each render while fullscreen: the item's words, the decoded size and the status pill. */
    private void syncFullscreenLayer() {
        if (!fsActive || controller == null) return;
        MediaController c = controller;
        MediaItem item = c.getCurrentMediaItem();
        if (item != null) {
            CharSequence t = item.mediaMetadata.title, by = item.mediaMetadata.artist;
            // An episode says where it sits in its series, then the series (SeriesLine).
            SeriesLine series = NodeItems.series(item);
            String sub = by == null ? "" : by.toString();
            if (series != null) sub = series.withBy(series.title.isEmpty() ? sub : series.title, mediaNow().words());
            fsLayer.setItem(item.mediaId == null ? "" : item.mediaId, t == null ? "" : t.toString(), sub, Autoplay.keyOf(item));
        }
        fsLayer.setVideoSize(c.getVideoSize());
        // While home repairs a refused source or a decoder is swapped, the pill says so (the error overlay sits in the hidden column).
        String heal = VideoHeal.notice();
        CharSequence line = FullscreenPill.text(heal, videoStage.state() == VideoStage.State.ERROR, status == null ? "" : status.getText().toString());
        fsLayer.setStatus(line);
    }

    private void applyMode() {
        VideoLayout.Mode m = layoutMode;
        note("player.video-layout", "mode", m.name().toLowerCase(Locale.ROOT));
        boolean full = m != VideoLayout.Mode.PORTRAIT_STAGE;
        // One column or two panes first: the deck is back in the column before it is laid over a picture.
        applyPanes();
        hideSystemBars(m.immersive());
        blackout.setVisibility(full ? View.VISIBLE : View.GONE);
        setFullscreenLayer(m == VideoLayout.Mode.LANDSCAPE_FULL && !remote());
        topBar.setVisibility(m.hidesAllChrome() || !QueueChrome.of(stage == Stage.QUEUE, stage == Stage.TEXT, twoPane).header
                ? View.GONE : View.VISIBLE);
        if (m.hidesAllChrome()) { deck.setVisibility(View.GONE); strip.setVisibility(View.GONE); }
        else {
            QueueChrome chrome = QueueChrome.of(stage == Stage.QUEUE, stage == Stage.TEXT, twoPane);
            deck.setVisibility(chrome.deck ? View.VISIBLE : View.GONE);
            strip.setVisibility(chrome.strip ? View.VISIBLE : View.GONE);
        }
        // The cover stage's margins are the window class's (applyPanes); over a picture 24 dp, none in the small window.
        if (full) {
            int inset = m == VideoLayout.Mode.PIP ? 0 : dp(Space.XL);
            col.setPadding(inset, 0, inset, 0);
        }
        // The deck over the bottom of the picture: its own height pulled back out of the stage's.
        LinearLayout.LayoutParams dlp = (LinearLayout.LayoutParams) deck.getLayoutParams();
        LinearLayout.LayoutParams tlp = (LinearLayout.LayoutParams) topBar.getLayoutParams();
        LinearLayout.LayoutParams plp = (LinearLayout.LayoutParams) player.getLayoutParams();
        boolean over = m.overlaysControls();
        plp.height = 0;
        plp.weight = 1;
        dlp.topMargin = over ? -Math.max(0, deck.getHeight()) : 0;
        plp.topMargin = over ? -dp(48) : 0;
        if (over) {
            // The stage and deck get the whole column (a negative margin adds nothing to a weighted share).
            int whole = VideoLayout.overlaidPlayerHeight(col.getHeight(), col.getPaddingTop(), col.getPaddingBottom());
            if (whole > 0) { plp.height = whole; plp.weight = 0; }
        }
        deck.setLayoutParams(dlp);
        player.setLayoutParams(plp);
        topBar.setLayoutParams(tlp);
        ((LinearLayout.LayoutParams) seekRow.getLayoutParams()).topMargin = over ? dp(Space.XS) : dp(NowPlayingFrame.GAP_STATUS_DP);
        ((LinearLayout.LayoutParams) transport.getLayoutParams()).topMargin = over ? 0 : dp(NowPlayingFrame.GAP_IN_GROUP_DP);
        ((LinearLayout.LayoutParams) bottom.getLayoutParams()).topMargin = over ? 0 : dp(NowPlayingFrame.GAP_BETWEEN_GROUPS_DP);
        restyleOverlay();
        overlayShown = true;
        for (View v : new View[] { deck, topBar, fullscreenButton }) { v.animate().cancel(); v.setAlpha(1f); }
        // The deck's own height is not known in the new window until it has been laid out once (deckFit): no flash before.
        if (over) { deckFitted = false; deck.setAlpha(0f); }
        if (!m.hidesAllChrome() && QueueChrome.of(stage == Stage.QUEUE, stage == Stage.TEXT, twoPane).deck) deck.setVisibility(View.VISIBLE);
        if (!over) main.removeCallbacks(hideOverlay);
        hidePosted = false;
        artFrame.setBackground(null);
        artFrame.invalidateOutline();
        applyTheme();
        render();
    }

    /**
     * Over the picture (fullscreen) the deck and the top bar sit on a dark scrim: their ink is
     * white with a soft shadow whatever the theme (VideoLayout.overlayInk), and the lone icons
     * (close, the fullscreen button) get a soft dark glow behind them so no frame hides them.
     * Outside it the theme's colors stand (applyTheme and render set them).
     */
    private void applyOverlayInk() {
        if (deck == null) return;
        boolean over = layoutMode.overlaysControls();
        int ink = VideoLayout.overlayInk(layoutMode, theme.ink), muted = VideoLayout.overlayMuted(layoutMode, theme.inkMuted);
        // The speed chip keeps its own fixed pill (paintSpeedChip): never re-inked over the picture.
        TextView[] texts = { elapsed, remaining, title, artistLine, albumLine, chapterLine, qualityLine, status, viewChip.name };
        for (TextView t : texts) {
            if (t == null) continue;
            if (over) {
                t.setTextColor(t == title ? ink : muted);
                t.setShadowLayer(dp(3), 0, dp(1), 0xcc000000);
            } else t.setShadowLayer(0, 0, 0, 0);
        }
        ImageButton[] icons = { prev, next, leftEdge, rightEdge, queueButton, lyricsButton, textButton, shuffleButton, moreButton, repeatButton, whereButton };
        if (over) for (ImageButton b : icons) if (b != null) b.setImageTintList(ColorStateList.valueOf(ink));
        viewChip.ink(over ? ink : theme.ink);
        if (over && leftEdgeNumber != null) { leftEdgeNumber.setTextColor(ink); rightEdgeNumber.setTextColor(ink); }
        // A soft dark glow (no pill) behind the lone icons, so they read over any frame.
        android.graphics.drawable.Drawable glow = over ? glow() : null;
        moreButton.setBackground(glow != null ? glow : theme.pressable(DaysideTheme.round(0x00000000, dp(24))));
        if (fullscreenButton != null) fullscreenButton.setBackground(fullscreenBacking());
        syncErrorInset();
    }

    private final View.OnLayoutChangeListener errInset = (v, l, t, r, b, ol, ot, or, ob) -> syncErrorInset();

    /** The fullscreen button's backing: a dark translucent disc (black at 45 %), so it reads on a light frame. */
    private android.graphics.drawable.Drawable fullscreenBacking() {
        GradientDrawable g = new GradientDrawable();
        g.setShape(GradientDrawable.OVAL);
        g.setColor(NowPlayingFrame.FULLSCREEN_BACKING);
        return theme == null ? g : theme.pressable(g);
    }

    private android.graphics.drawable.Drawable glow() {
        GradientDrawable g = new GradientDrawable();
        g.setShape(GradientDrawable.OVAL);
        g.setGradientType(GradientDrawable.RADIAL_GRADIENT);
        g.setGradientRadius(dp(30));
        g.setColors(new int[] { 0x80000000, 0x40000000, 0x00000000 });
        return g;
    }

    /** The error overlay's message and Try again stay clear of the deck laid over the bottom of the stage. */
    private void syncErrorInset() {
        int inset = VideoLayout.errorBottomInset(layoutMode, deck.getHeight());
        if (videoError.getPaddingBottom() != inset) videoError.setPadding(0, 0, 0, inset);
    }

    /** The fade behind the overlaid deck and top bar, in the page's colors (again on a theme or uiMode change). */
    private void restyleOverlay() {
        boolean over = layoutMode.overlaysControls();
        // A dark scrim over the picture whatever the theme: the ink over it is light (applyOverlayInk).
        int fade = 0xd8000000;
        deck.setBackground(over ? new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[] { 0x00000000, fade, fade }) : null);
        // The art to the context block: one group's gap (over a picture, the scrim's own room).
        deck.setPadding(0, over ? dp(24) : dp(NowPlayingFrame.GAP_IN_GROUP_DP), 0, 0);
        topBar.setBackground(over ? new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[] { fade, 0x00000000 }) : null);
    }

    private boolean deckFitted = true;

    /** Fullscreen: the lines under the title and the status give way; the seek bar, title, transport and icons stay. */
    private void compactDeck() {
        for (TextView v : new TextView[] { artistLine, albumLine, workLine, chapterLine, qualityLine, status }) v.setVisibility(View.GONE);
        // The deck's own height is what it pulls back out of the stage: keep it exact after any change.
        deck.removeOnLayoutChangeListener(deckFit);
        deck.removeOnLayoutChangeListener(errInset);
        deck.addOnLayoutChangeListener(errInset);
        deck.addOnLayoutChangeListener(deckFit);
        LinearLayout.LayoutParams dlp = (LinearLayout.LayoutParams) deck.getLayoutParams();
        if (deck.getHeight() > 0 && dlp.topMargin != -deck.getHeight()) deckFit.onLayoutChange(deck, 0, 0, 0, 0, 0, 0, 0, 0);
    }

    /** The column was laid out in a new size while the controls overlay the picture: the player's height follows it. */
    private final View.OnLayoutChangeListener colFit = (v, l, t, r, b, ol, ot, or, ob) -> {
        if (!layoutMode.overlaysControls()) return;
        LinearLayout.LayoutParams plp = (LinearLayout.LayoutParams) player.getLayoutParams();
        int whole = VideoLayout.overlaidPlayerHeight(col.getHeight(), col.getPaddingTop(), col.getPaddingBottom());
        if (whole > 0 && (plp.height != whole || plp.weight != 0)) {
            plp.height = whole;
            plp.weight = 0;
            main.post(() -> player.setLayoutParams(plp));
        }
    };

    private final View.OnLayoutChangeListener deckFit = (v, l, t, r, b, ol, ot, or, ob) -> {
        if (!layoutMode.overlaysControls() || deck.getHeight() <= 0) return;
        LinearLayout.LayoutParams lp = (LinearLayout.LayoutParams) deck.getLayoutParams();
        if (lp.topMargin == -deck.getHeight()) { revealDeck(); return; }
        lp.topMargin = -deck.getHeight();
        main.post(() -> { deck.setLayoutParams(lp); revealDeck(); });
    };

    /** The deck is where it belongs: show it (it was held at alpha 0 until its first fit). */
    private void revealDeck() {
        if (deckFitted) return;
        deckFitted = true;
        if (overlayShown) deck.setAlpha(1f);
    }

    /** The corner button: only over a picture that is (or is about to be) there, in the window it is useful in. */
    private void syncFullscreenButton(VideoStage.State vs) {
        boolean show = VideoLayout.showsFullscreenButton(layoutMode, fullscreenFlag, vs, stage == Stage.ART);
        fullscreenButton.setVisibility(show ? View.VISIBLE : View.GONE);
        boolean out = layoutMode == VideoLayout.Mode.LANDSCAPE_FULL;
        fullscreenButton.setImageResource(out ? R.drawable.dayside_np_fullscreen_exit : R.drawable.dayside_np_fullscreen);
        fullscreenButton.setContentDescription(out ? "Exit fullscreen" : "Fullscreen");
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) fullscreenButton.getLayoutParams();
        int gravity = out ? Gravity.TOP | Gravity.END : Gravity.BOTTOM | Gravity.END;
        int top = out ? dp(56) : 0;
        if (lp.gravity != gravity || lp.topMargin != top) {
            lp.gravity = gravity;
            lp.topMargin = top;
            fullscreenButton.setLayoutParams(lp);
        }
    }

    private void toggleFullscreen() {
        int[] size = videoSize();
        VideoLayout.Toggle t = VideoLayout.toggle(isLandscape(), fullscreenFlag, size[0], size[1]);
        note("player.fullscreen", "action", t.name().toLowerCase(Locale.ROOT));
        switch (t) {
            case ENTER_LANDSCAPE:
                fullscreenFlag = true;
                orientationAsked = VideoLayout.Request.LANDSCAPE;
                setRequestedOrientation(FullscreenOrientation.onEnter(size[0], size[1]) == FullscreenOrientation.Lock.SENSOR_LANDSCAPE
                        ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                break;
            case EXIT_LANDSCAPE:
                fullscreenFlag = false;
                orientationAsked = VideoLayout.Request.PORTRAIT;
                setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
                break;
            case ENTER_PORTRAIT_FULL: fullscreenFlag = true; break;
            default: fullscreenFlag = false;
        }
        applyLayout();
    }

    /** The video is gone: the landscape lock goes with it (a request is set a moment ago never; here it is long held). */
    private void endFullscreenRequest() {
        fullscreenFlag = false;
        if (orientationAsked == VideoLayout.Request.LANDSCAPE) {
            orientationAsked = VideoLayout.Request.NONE;
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        }
    }

    /** The system bars out of the way while the picture has the window, back when it does not. */
    @SuppressWarnings("deprecation")
    private void hideSystemBars(boolean on) {
        Window w = getWindow();
        // The cutout is FullscreenWindow's: the picture's window covers it, and the layer pads its controls clear of it.
        if (android.os.Build.VERSION.SDK_INT >= 30) {
            android.view.WindowInsetsController ic = w.getInsetsController();
            if (ic == null) return;
            if (on) {
                ic.setSystemBarsBehavior(android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                ic.hide(android.view.WindowInsets.Type.systemBars());
            } else {
                ic.show(android.view.WindowInsets.Type.systemBars());
            }
        } else {
            View decor = w.getDecorView();
            int hide = View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN;
            int flags = decor.getSystemUiVisibility();
            decor.setSystemUiVisibility(on ? flags | hide : flags & ~hide);
        }
    }

    /** The overlaid controls: shown at once (a pause, a tap), hidden by themselves 3 s after the last touch while playing. */
    private void setOverlayShown(boolean on) {
        overlayShown = on;
        for (View v : new View[] { deck, topBar, fullscreenButton }) {
            v.animate().cancel();
            if (on) {
                v.setVisibility(v == fullscreenButton ? (videoStage.state() == VideoStage.State.HIDDEN ? View.GONE : View.VISIBLE) : View.VISIBLE);
                v.animate().alpha(1f).setDuration(160).start();
            } else {
                v.animate().alpha(0f).setDuration(200).withEndAction(() -> { if (!overlayShown) v.setVisibility(View.INVISIBLE); }).start();
            }
        }
        if (!on) main.removeCallbacks(hideOverlay);
        hidePosted = false;
        note("player.video-controls", "shown", on);
    }

    private boolean touchExploring() {
        android.view.accessibility.AccessibilityManager am = (android.view.accessibility.AccessibilityManager) getSystemService(Context.ACCESSIBILITY_SERVICE);
        return am != null && am.isTouchExplorationEnabled();
    }

    private void armAutoHide(boolean reset) {
        if (reset) { main.removeCallbacks(hideOverlay); hidePosted = false; }
        if (hidePosted || !overlayShown || !VideoLayout.autoHides(layoutMode, active(controller), touchExploring(), touching)) return;
        hidePosted = true;
        main.postDelayed(hideOverlay, VideoLayout.AUTO_HIDE_MS);
    }

    /** Called every render: a pause brings the controls back and keeps them; playing arms the hide. */
    private void syncOverlay() {
        if (!layoutMode.overlaysControls()) return;
        boolean playing = active(controller);
        if (!playing) {
            main.removeCallbacks(hideOverlay);
            hidePosted = false;
            if (!overlayShown) setOverlayShown(true);
        } else {
            armAutoHide(false);
        }
    }

    /** The screen stays awake while a video plays in view (in front or in the small window), and sleeps otherwise. */
    private void updateKeepScreenOn() {
        boolean inView = started && (resumedNow || inPip);
        boolean playing = active(controller);
        boolean video = VideoLifecycle.keepsScreenOn(playing, filmShown(), inView);
        // The text in view and playing, and a minute after a pause (ReadingLifecycle; spec 5.10): one decision with the video's.
        // A talk's picture (docked or fullscreen) is a reading stage: never the video rule (spec 7.1).
        boolean textInView = (stage == Stage.TEXT || watchingTalk()) && started && resumedNow && !inPip;
        boolean on = ReadingLifecycle.screenOn(video, textInView, playing, pausedAtMs, SystemClock.elapsedRealtime());
        if (screenOnSet != null && screenOnSet == on) return;
        screenOnSet = on;
        if (on) getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    private boolean pipAllowed() {
        return PipParams.allowed(android.os.Build.VERSION.SDK_INT, getPackageManager().hasSystemFeature(android.content.pm.PackageManager.FEATURE_PICTURE_IN_PICTURE));
    }

    private String videoBackground() { return VideoLifecycle.setting(getSharedPreferences(CrossfadeEngine.PREFS, MODE_PRIVATE).getString(VIDEO_BACKGROUND_KEY, "")); }

    /** The home screen button, recents or a swipe up while a video plays: float it, pause it, or let the sound go on. */
    @Override protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        VideoLifecycle.Leave what = VideoLifecycle.onLeave(videoBackground(), active(controller), filmShown(), pipAllowed());
        note("player.leave", "does", what.name().toLowerCase(Locale.ROOT));
        if (what == VideoLifecycle.Leave.PAUSE && can(Player.COMMAND_PLAY_PAUSE)) controller.pause();
        else if (what == VideoLifecycle.Leave.PIP && !isInPictureInPictureModeSafe()) enterPip();
    }

    private void enterPip() {
        if (android.os.Build.VERSION.SDK_INT < 26) return;
        if (stage != Stage.ART) setStage(Stage.ART);
        if (padShown) showPad(false);
        try {
            if (!enterPictureInPictureMode(pipParams())) Log.i(TAG, "now playing: picture-in-picture refused");
        } catch (RuntimeException refused) {
            Log.w(TAG, "now playing: picture-in-picture failed: " + refused.getClass().getSimpleName());
        }
    }

    @Override public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        inPip = isInPictureInPictureMode;
        note("player.pip", "in", inPip);
        if (inPip) {
            // Android 12's auto-enter does not pass through enterPip(): whichever way it was entered, the window shows the picture.
            dev.daysidestation.dayside.shellkit.BottomSheet.dismissAll(this);
            if (padShown) showPad(false);
            if (stage != Stage.ART) setStage(Stage.ART);
        }
        applyLayout();
        render();
    }

    /** What the PiP window's play/pause sends: handled by the receiver registered while this screen is started (not exported). */
    private static final String ACTION_PIP = "dev.daysidestation.dayside.cap.mediaservice.shell.PIP_PLAY_PAUSE";

    private final android.content.BroadcastReceiver pipReceiver = new android.content.BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (intent == null || !ACTION_PIP.equals(intent.getAction())) return;
            // Before Android 13 this receiver is exported: only the window's own action (it carries this process's token) counts.
            if (!PipToken.accepts(PipToken.current(), intent.getStringExtra(PipToken.EXTRA))) return;
            MediaController c = controller;
            if (c == null || !c.isConnected()) return;
            try {
                if (active(c)) c.pause();
                else { if (c.getPlaybackState() == Player.STATE_IDLE) c.prepare(); c.play(); }
                note("player.pip-action");
            } catch (RuntimeException ignored) { /* the window's button does nothing this time */ }
        }
    };
    private boolean pipReceiverOn;

    private void registerPipReceiver() {
        if (pipReceiverOn || android.os.Build.VERSION.SDK_INT < 26) return;
        android.content.IntentFilter f = new android.content.IntentFilter(ACTION_PIP);
        if (android.os.Build.VERSION.SDK_INT >= 33) registerReceiver(pipReceiver, f, Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(pipReceiver, f);
        pipReceiverOn = true;
    }

    private void unregisterPipReceiver() {
        if (!pipReceiverOn) return;
        pipReceiverOn = false;
        try { unregisterReceiver(pipReceiver); } catch (RuntimeException gone) { /* already */ }
    }

    private boolean pipArmedNow() {
        return PipParams.autoEnterArmed(videoBackground(), active(controller), filmShown(),
                stage == Stage.ART, padShown, pipAllowed(), android.os.Build.VERSION.SDK_INT);
    }

    private android.app.PictureInPictureParams pipParams() {
        int[] size = videoSize();
        MediaController c = controller;
        float par = c == null ? 1f : c.getVideoSize().pixelWidthHeightRatio;
        int[] r = PipParams.ratio(size[0], size[1], par);
        boolean playing = active(c);
        android.app.PictureInPictureParams.Builder b = new android.app.PictureInPictureParams.Builder()
                .setAspectRatio(new android.util.Rational(r[0], r[1]));
        List<android.app.RemoteAction> actions = new ArrayList<>();
        try {
            // A broadcast to this screen's own receiver (alive while it is in the window): no service to start in time.
            android.app.PendingIntent pi = android.app.PendingIntent.getBroadcast(this, 41,
                    new Intent(ACTION_PIP).setPackage(getPackageName()).putExtra(PipToken.EXTRA, PipToken.current()),
                    android.app.PendingIntent.FLAG_IMMUTABLE | android.app.PendingIntent.FLAG_UPDATE_CURRENT);
            String label = PipParams.actionLabel(playing);
            actions.add(new android.app.RemoteAction(android.graphics.drawable.Icon.createWithResource(this,
                    playing ? R.drawable.dayside_np_pause : R.drawable.dayside_np_play), label, label, pi));
        } catch (RuntimeException none) { /* the window still shows the picture */ }
        b.setActions(actions);
        if (android.os.Build.VERSION.SDK_INT >= 31) b.setAutoEnterEnabled(pipArmedNow());
        // The window's own words (Android 13+, its menu): the title, and an episode's place in its series.
        MediaItem item = c == null ? null : c.getCurrentMediaItem();
        if (android.os.Build.VERSION.SDK_INT >= 33 && item != null) {
            CharSequence t = item.mediaMetadata.title;
            if (t != null) b.setTitle(t);
            SeriesLine series = NodeItems.series(item);
            if (series != null) b.setSubtitle(series.withBy(series.title, mediaNow().words()));
        }
        return b.build();
    }

    private boolean pipArmed;

    /**
     * Keeps the window's shape, its play/pause and Android 12's auto-enter in step with the player.
     * Fresh params go out whenever the arming changes, so a video that stopped (or a stage or D-pad
     * that would be the window) never leaves auto-enter armed.
     */
    private void updatePipParams() {
        if (android.os.Build.VERSION.SDK_INT < 26 || !pipAllowed()) return;
        boolean video = filmShown();
        boolean armed = pipArmedNow();
        if (!video && !inPip && !armed && !pipArmed) return;
        int[] size = videoSize();
        MediaItem current = controller == null ? null : controller.getCurrentMediaItem();
        String key = size[0] + "x" + size[1] + "|" + active(controller) + "|" + armed + "|" + video
                + "|" + (current == null ? "" : current.mediaId);
        if (key.equals(pipKey)) return;
        pipKey = key;
        pipArmed = armed;
        try { setPictureInPictureParams(pipParams()); } catch (RuntimeException ignored) { /* the next render tries again */ }
    }

    private boolean can(int command) {
        return controller != null && controller.isConnected() && controller.isCommandAvailable(command);
    }

    // ── what it shows ────────────────────────────────────────────────────────

    /**
     * Long items (talks, courses, films, a share) seek; music shuffles. The same rule as the
     * phone's session and the car (CarControls.longForm: from a household list, or 20 minutes
     * or more), so this screen and the notification agree. A screen's item with no length
     * (a live stream, a share still being fetched) counts as long.
     */
    private boolean longForm() {
        MediaController c = controller;
        // A start the tap described: its face until it lands, whatever the player still holds (phone 378).
        Starting s = starting;
        if (s != null && s.faceKnown) return s.longFace();
        // Before the player connects, the first frame's entry says it (phone 375: a poem's first frame was music's).
        if (c == null || c.getMediaItemCount() == 0) return frame != null && frame.longForm(remote());
        long d = NodeItems.lengthMs(c.getCurrentMediaItem(), c.getDuration());
        if (remote() && d == C.TIME_UNSET) return !NodeItems.isComingSong(c.getCurrentMediaItem());
        // A video is never long-form audio: it is the third kind (see kind()). Home's text kind
        // decides before the list and length rule, as the session does (a hymn is music).
        MediaItem item = c.getCurrentMediaItem();
        return CarControls.longForm(isVideo(), NodeItems.textKind(item), NodeItems.listId(item), d);
    }

    /** Whether the item playing is a video (the payload's flag, never its length). */
    private boolean isVideo() {
        MediaController c = controller;
        Starting s = starting;
        if (s != null && s.faceKnown) return s.video;
        if (c == null || c.getMediaItemCount() == 0) return frame != null && frame.video();
        return NodeItems.isVideo(c.getCurrentMediaItem());
    }

    /** "video", "spoken" or "music": what the controls and the keep row follow. */
    private String kind() { return MediaKind.faceOf(isVideo(), showEpisode(), longForm()); }

    /** The item is an episode of a show or a course (it names its show): its face is never music's, whatever its stream. */
    private boolean showEpisode() {
        MediaController c = controller;
        return c != null && c.getMediaItemCount() > 0 && NodeItems.context(c.getCurrentMediaItem()).hasShow();
    }

    /** A video playing as its sound alone on this phone (Audio only): its art shows, at its own shape, under the header. */
    private boolean audioOnlyHere() {
        MediaController c = controller;
        MediaItem item = c == null || c.getMediaItemCount() == 0 ? null : c.getCurrentMediaItem();
        return !remote() && NodeItems.isVideo(item) && VideoFields.audioOnly(NodeItems.quality(item));
    }

    /**
     * Next for a long item on this phone: the session withholds track skips there (a car's
     * skip becomes a 10 s jump), and offers the next item as its NEXT_TRACK command.
     */
    private boolean nextByCommand() {
        return !remote() && longForm() && controller != null && !can(Player.COMMAND_SEEK_TO_NEXT)
                && controller.isSessionCommandAvailable(new SessionCommand(CarControls.NEXT_ACTION, Bundle.EMPTY));
    }

    /** As nextByCommand, for Previous (phone 377: a poem with nine before it had Previous dimmed). */
    private boolean previousByCommand() {
        return !remote() && longForm() && controller != null && !can(Player.COMMAND_SEEK_TO_PREVIOUS)
                && controller.isSessionCommandAvailable(new SessionCommand(CarControls.PREV_ACTION, Bundle.EMPTY));
    }

    /** Previous works: it restarts the item, or goes to the one before it. */
    private boolean canSkipPrevious() {
        return can(Player.COMMAND_SEEK_TO_PREVIOUS) || previousByCommand();
    }

    private boolean canSkipNext() {
        MediaController c = controller;
        return c != null && c.getMediaItemCount() > 0
                && (can(Player.COMMAND_SEEK_TO_NEXT) || (nextByCommand() && c.hasNextMediaItem()) || (remote() && remoteNextSong));
    }

    private void skipNext() {
        if (controller == null) return;
        if (chapterSkip(true)) return;
        if (nextByCommand()) controller.sendCustomCommand(new SessionCommand(CarControls.NEXT_ACTION, Bundle.EMPTY), Bundle.EMPTY);
        else if (remote() && remoteNextSong) controller.sendCustomCommand(new SessionCommand(RemoteControlService.NEXT_SONG, Bundle.EMPTY), Bundle.EMPTY);
        else controller.seekToNext();
    }

    // ── a shared video (the share sheet's hand-off) ──────────────────────────────

    /** The run of the share this screen was opened for; null when none. */
    private ShareRun share;
    private final Runnable sharePoll = this::pollShare;
    private boolean shareAsked;
    private String shareMoveName = "";

    private static final String SAVED_SHARE = "share.";

    private static void stripShare(Intent intent) {
        if (intent == null) return;
        for (String name : new String[] { ShareHandoff.EXTRA_SHARE_JOB, ShareHandoff.EXTRA_SHARE_TARGET, ShareHandoff.EXTRA_SHARE_TITLE,
                ShareHandoff.EXTRA_SHARE_ART, ShareHandoff.EXTRA_SHARE_CHANNEL, ShareHandoff.EXTRA_SHARE_DURATION_SEC,
                ShareHandoff.EXTRA_SHARE_CONTENT_ID }) intent.removeExtra(name);
    }

    /**
     * The share sheet's hand-off, once: the extras are checked (ShareStart), removed so a
     * reopen does not redo it, and the Starting frame, with the video's own title and cover,
     * is up at once. False when the intent carries no share (or a forged one).
     */
    private boolean takeShare(Intent intent) {
        if (intent == null || !intent.hasExtra(ShareHandoff.EXTRA_SHARE_JOB)) return false;
        ShareStart s = ShareStart.of(intent.getStringExtra(ShareHandoff.EXTRA_SHARE_JOB), intent.getStringExtra(ShareHandoff.EXTRA_SHARE_TARGET),
                intent.getStringExtra(ShareHandoff.EXTRA_SHARE_TITLE), intent.getStringExtra(ShareHandoff.EXTRA_SHARE_ART),
                intent.getStringExtra(ShareHandoff.EXTRA_SHARE_CHANNEL), intent.getIntExtra(ShareHandoff.EXTRA_SHARE_DURATION_SEC, 0),
                intent.getStringExtra(ShareHandoff.EXTRA_SHARE_CONTENT_ID));
        stripShare(intent);
        if (s == null) {
            note("share.refused");
            return false;
        }
        note("share.taken", "to", s.onThisPhone() ? "phone" : "screen", "contentId", s.canonicalId);
        beginShare(s);
        return true;
    }

    private void beginShare(ShareStart s) {
        // What this phone knows of its share goes to the screen's own view of it: the cover and "channel · Provider".
        if (!s.onThisPhone()) ScreenShareHint.put(s.contentId(), s.art, s.channel);
        if (!s.onThisPhone()) shareIntent.ask(true);
        main.removeCallbacks(sharePoll);
        shareAsked = false;
        // A play of the previous share still waiting for the controller must not start under this one.
        playId = ShareRun.supersede(playId);
        if (playId == null) { playVideo = false; playAt = -1; playPaused = false; }
        long now = SystemClock.elapsedRealtime();
        share = new ShareRun(s, now);
        if (!s.target.equals(target)) switchTo(s.target, nameOf(s.target), null);
        showShareStart(now);
        pollShare();
    }

    /** The Starting frame for the share as it stands: the video's face, the live line, never the previous item. */
    private void showShareStart(long now) {
        ShareRun run = share;
        if (run == null) return;
        Starting s = Starting.share(target, now, run.mediaId(), run.title(), run.channel(), run.art());
        s.shareMatch = run.match();
        s.previousFromNote(NowPlayingNote.forTarget(target));
        s.live(run.line(targetName));
        failedStart = null;
        starting = s;
        frame = null;
        NowPlayingNote.starting(target, targetName, s.title, s.subtitle, s.art, now, run.mediaId(), s.line(now, ""));
        render();
    }

    private void pollShare() {
        final ShareRun run = share;
        if (run == null || !run.polling() || !started || shareAsked || io == null) return;
        final String job = run.jobId();
        // Read on the main thread: heldContentId() asks the MediaController, which throws off it (every playlist poll
        // threw "wrong thread" on the io thread, read as "Can't reach home", and the hand-off gave up).
        final String held = run.isPlaylist() ? heldContentId() : "";
        // A playlist is followed by the item the screen's session says it is on (currentItem.share.playlist.index) and the
        // video's own id it shows; the legacy id goes too, for an older payload.
        ShareRef heldShare = run.isPlaylist() ? heldShare() : null;
        final int heldIndex = heldShare != null && run.jobId().equals(heldShare.playlistId) ? heldShare.index : -1;
        final String shownId = heldIndex >= 0 && !held.startsWith("share:") ? held : "";
        shareAsked = true;
        io.execute(() -> {
            JSONObject reply = null;
            try { reply = new JSONObject(media.shareStatus(job, held, heldIndex, shownId, 6000)); }
            catch (Exception unreachable) { Log.w(TAG, "share status " + job + ": " + unreachable); /* the run counts it */ }
            if (reply != null && !"ok".equals(reply.optString("result", ""))) Log.w(TAG, "share status " + job + ": " + reply.optString("result", "?"));
            final JSONObject answer = reply;
            main.post(() -> onShareReply(run, job, answer));
        });
    }

    private void onShareReply(ShareRun run, String job, JSONObject reply) {
        shareAsked = false;
        if (share != run || !run.jobId().equals(job) || !started) return;
        ShareRun.Step step = run.onReply(reply, SystemClock.elapsedRealtime(), heldContentId());
        ShareUnavailable.note(reply);
        // What the status knew of the video (a title, a cover) fills a frame that lacked it.
        Starting s = starting;
        // The status may name the share's own id: the frame lands on the screen's video under it from now on.
        if (s != null && s.isShare()) s.shareMatch = run.match();
        if (s != null && s.isShare() && !s.shareFailed()) {
            if (!run.title().equals(s.title) || (s.art.isEmpty() && !run.art().isEmpty())) showShareStart(s.askedAt);
            s = starting;
            if (s != null) s.live(run.liveWords(targetName));
        }
        switch (step.act) {
            case PLAY_HERE:
                note("share.play-here", "state", run.state().kind.name());
                refreshShareNote();
                playId = run.mediaId();
                playShuffle = false;
                playVideo = false;
                playAt = -1;
                playPaused = false;
                playPending();
                break;
            case SCREEN_PLAYING:
                note("share.screen-handed");
                run.onScreenHandOver();
                if (starting != null && starting.isShare()) starting = null;
                NowPlayingNote.abandonStart(target, run.mediaId());
                break;
            case FAILED:
                note("share.failed", "code", run.failureCode());
                showShareFailure(run.failureWords(targetName), run.actions());
                break;
            default:
                refreshShareNote();
        }
        // Said once on ready and once on a failure, never on progress.
        String said = run.takeAnnouncement(targetName);
        if (!said.isEmpty() && root != null) root.announceForAccessibility(said);
        render();
        if (step.delayMs >= 0 && run.polling()) main.postDelayed(sharePoll, step.delayMs);
    }

    /** The content id the controller's player holds now ("" for none): a video already in it is never played again. */
    private String heldContentId() {
        MediaController c = controller;
        MediaItem item = c == null || !c.isConnected() || c.getMediaItemCount() == 0 ? null : c.getCurrentMediaItem();
        return item == null ? "" : item.mediaId;
    }

    private void refreshShareNote() {
        Starting s = starting;
        if (share == null || s == null || !s.isShare() || s.shareFailed()) return;
        NowPlayingNote.starting(target, targetName, s.title, s.subtitle, s.art, SystemClock.elapsedRealtime(), share.mediaId(), s.line(0, ""));
    }

    /** The share cannot go on: the frame keeps the video and says why, with the ways on; the bar is not left "Starting…". */
    private void showShareFailure(String words, ShareWords.Actions actions) {
        ShareRun run = share;
        if (run == null) return;
        if (starting == null || !starting.isShare()) {
            Starting s = Starting.share(target, SystemClock.elapsedRealtime(), run.mediaId(), run.title(), run.channel(), run.art());
            s.shareMatch = run.match();
            starting = s;
            frame = null;
        }
        starting.shareFailed(words, actions);
        startShownFor = "";
        NowPlayingNote.abandonStart(target, run.mediaId());
    }

    private void showShareFailureRows(Starting s) {
        startList.addView(startHeading(s.shareWords()));
        ShareWords.Actions actions = s.shareActions();
        if (actions == ShareWords.Actions.RETRY_OR_MOVE) {
            startList.addView(startRow(0, "Try again", s.title, "share.retry", () -> retryShare(null), s.art));
            startList.addView(startRow(R.drawable.dayside_np_cast, "Play on another", "Pick this phone or a screen", "share.move", this::openTargets, null));
        } else if (actions == ShareWords.Actions.CHECK_AGAIN) {
            startList.addView(startRow(0, "Check again", s.title, "share.check", this::checkShareAgain, s.art));
        } else {
            startList.addView(startHeading(ShareWords.SHARE_AGAIN));
        }
    }

    /** Home was silent or the fetch slow: ask again, with fresh budgets (no retry call). */
    private void checkShareAgain() {
        if (share == null) return;
        share.checkAgain(SystemClock.elapsedRealtime());
        note("share.check-again");
        startShownFor = "";
        showShareStart(SystemClock.elapsedRealtime());
        pollShare();
    }

    /**
     * Try the share again: on its own target ({@code to} null) or another ("phone" or a screen).
     * A failed job answers a new job (poll that one); a live job is reused. Words for every refusal.
     */
    private void retryShare(String to) {
        final ShareRun run = share;
        if (run == null || io == null) return;
        final String job = run.jobId();
        note("share.retry", "move", to != null);
        if (starting != null && starting.isShare()) {
            starting.shareRetrying();
            starting.live("Trying again…");
            startShownFor = "";
        }
        render();
        io.execute(() -> {
            JSONObject reply;
            try { reply = new JSONObject(media.shareRetry(job, to, 8000)); }
            catch (Exception unreachable) { reply = null; }
            final JSONObject answer = reply;
            main.post(() -> onRetryReply(run, answer));
        });
    }

    private void onRetryReply(ShareRun run, JSONObject reply) {
        if (share != run) return;
        String result = reply == null || !reply.optBoolean("ok", false) ? ShareWords.UNREACHABLE : reply.optString("result", "error");
        // A reply with no target keeps the run's own.
        String newTarget = reply == null ? null : ShareStart.targetOr(reply.optString("target", ""), run.target());
        String newJob = reply == null ? "" : reply.optString("jobId", "");
        if ("ok".equals(result) && newJob.matches("s[0-9a-f]{12}") && newTarget != null) {
            long now = SystemClock.elapsedRealtime();
            String was = target;
            run.retried(newJob, newTarget, now, reply.optBoolean("reused", false));
            if (!newTarget.equals(was)) {
                String name = !shareMoveName.isEmpty() ? shareMoveName : nameOf(newTarget);
                switchTo(newTarget, name, null);
            }
            shareMoveName = "";
            showShareStart(now);
            if (started) pollShare();
            return;
        }
        shareMoveName = "";
        boolean stale = "gone".equals(result);
        if ("unsupported".equals(result)) ShareWords.noteRetryUnsupported();
        // No retry route (this server): just the frame and where to go from here; never actions that answer "Can't retry from here".
        String words = "unsupported".equals(result) ? ShareWords.SHARE_AGAIN : ShareWords.retryProblem(result);
        showShareFailure(words, stale || !ShareWords.retryKeepsMove(result) ? ShareWords.Actions.NONE : ShareWords.Actions.RETRY_OR_MOVE);
        render();
        if (ShareWords.retryOpensPicker(result)) openTargets();
    }

    /** Leaving: stop asking and take the bar's "Starting…" away. The share goes on where it is, and is not cancelled. */
    private void pauseShare() {
        main.removeCallbacks(sharePoll);
        shareAsked = false;
        // The bar's "Starting…" goes whenever the share has not landed (also a play asked for but never made).
        Starting s = starting;
        if (share != null && s != null && s.isShare() && !s.shareFailed() && share.onStop()) NowPlayingNote.abandonStart(target, share.mediaId());
    }

    /** Back: ask again at once, with a fresh error streak, and put the bar's line back. */
    private void resumeShare() {
        if (share == null) return;
        // A play that was asked for while the controller was not there never happened: ask again.
        share.replayHere();
        if (!share.polling()) return;
        share.returned();
        if (starting != null && starting.isShare() && !starting.shareFailed()) refreshShareNote();
        pollShare();
    }

    private void saveShare(Bundle out) {
        // Only a share still on its way is saved: a landed, handed-over or failed one is not replayed by a recreation.
        // (A failed share's frame is not restored: its bar entry is already gone and the person can share again.)
        if (share == null || !share.savable()) return;
        out.putString(SAVED_SHARE + "job", share.jobId());
        out.putString(SAVED_SHARE + "target", share.onThisPhone() ? "phone" : share.target());
        out.putString(SAVED_SHARE + "title", share.savedTitle());
        out.putString(SAVED_SHARE + "art", share.art());
        out.putString(SAVED_SHARE + "channel", share.channel());
        out.putString(SAVED_SHARE + "contentId", share.canonicalId());
    }

    private void restoreShare(Bundle saved) {
        ShareStart s = ShareStart.of(saved.getString(SAVED_SHARE + "job"), saved.getString(SAVED_SHARE + "target"),
                saved.getString(SAVED_SHARE + "title"), saved.getString(SAVED_SHARE + "art"), saved.getString(SAVED_SHARE + "channel"), 0,
                saved.getString(SAVED_SHARE + "contentId"));
        if (s == null || !s.target.equals(target)) return;
        share = ShareRun.restore(s, SystemClock.elapsedRealtime());
        if (starting == null || !starting.isShare()) showShareStart(SystemClock.elapsedRealtime());
        else { starting.shareMatch = share.match(); starting.live(share.line(targetName)); }
    }

    /** Shows what an opening intent says was just tapped, from the first frame (see Starting). */
    private void takeStarting(Intent intent) {
        Starting s = Starting.from(intent, target, SystemClock.elapsedRealtime());
        if (s == null) return;
        // No previous item from the tapping screen: the bar's entry, before this start replaces it.
        if (!intent.hasExtra(Starting.EXTRA_PREVIOUS)) s.previousFromNote(NowPlayingNote.forTarget(s.target));
        // The mini player switches to the tapped item at once too, never the previous one (NowPlayingNote holds it).
        // A start that asks first (a speaker widget) is noted only once it is sent (startUnlessBusy).
        if (!(remote() && intent.getBooleanExtra(Starting.EXTRA_ASK_IF_BUSY, false)))
            NowPlayingNote.starting(s.target, targetName, s.title, s.subtitle, s.art, s.askedAt, s.mediaId);
        boolean play = intent.getBooleanExtra(Starting.EXTRA_PLAY, false);
        boolean shuffle = intent.getBooleanExtra(Starting.EXTRA_SHUFFLE, false);
        // A verse or paragraph from search: the text opens there once it comes (openAtSearchBlock).
        searchBlock = Starting.block(intent.hasExtra(Starting.EXTRA_BLOCK), intent.getIntExtra(Starting.EXTRA_BLOCK, -1));
        searchBlockFor = searchBlock < 0 ? "" : TextIds.leafCanonical(s.tappedId());
        // The hit's item already up with its text: no new text answer will arm it, so it is armed now.
        boolean upNow = searchBlock >= 0 && !textStage.id().isEmpty() && TextIds.leafCanonical(textStage.id()).equals(searchBlockFor);
        searchBlockShown = TextStage.Rules.searchBlockNow(upNow, textStage.hasText());
        searchBlockSeen = upNow;
        s.video = Starting.playsAsVideo(intent.getBooleanExtra(Starting.EXTRA_VIDEO, false), shuffle);
        frame = null;
        if (play && remote()) {
            // Play on a screen: the load is sent from here, and this screen shows it starting there.
            String[] load = Starting.screenLoad(s.mediaId);
            if (load != null && "queue".equals(load[0]) && intent.getBooleanExtra(Starting.EXTRA_ASK_IF_BUSY, false)) {
                note("player.starting", "how", "screen-if-free");
                startUnlessBusy(load[1], shuffle, s.title, s.art, s.longForm);
                return;
            }
            if (load != null) {
                note("player.starting", "how", "screen");
                // Play from the start (EXTRA_AT 0) or a chosen place rides the load; absent, home's place stands.
                screenStartAtMs = Starting.playAt(intent.hasExtra(Starting.EXTRA_AT), intent.getLongExtra(Starting.EXTRA_AT, -1));
                startOnScreen(load, shuffle, s.title, s.art, s.longForm);
                return;
            }
        }
        // One budget for the whole start (PlayBudget): a payload still starting has longer.
        s.giveUpMs = PlayBudget.giveUpMs(PayloadReady.now(PayloadMedia.PORT).ready());
        starting = s;
        note("player.starting", "how", play ? "here" : "opened");
        main.postDelayed(this::render, Starting.SLOW_MS + 50);
        main.postDelayed(this::render, s.giveUpMs + 50);
        if (play && !s.mediaId.isEmpty() && !remote()) {
            playId = s.mediaId;
            playShuffle = shuffle;
            // Continue watching's resume and Play from the start: the flag and the place come with the tap.
            playVideo = Starting.playsAsVideo(intent.getBooleanExtra(Starting.EXTRA_VIDEO, false), shuffle);
            playAt = Starting.playAt(intent.hasExtra(Starting.EXTRA_AT), intent.getLongExtra(Starting.EXTRA_AT, -1));
            playPaused = false;
            playPending();
        }
        render();
    }

    /**
     * Starts what this screen was opened to play, on its own controller, once (H3: no
     * second screen over this one). Waits for the controller when it is not connected yet.
     */
    private void playPending() {
        MediaController c = controller;
        if (playId == null || remote() || c == null || !c.isConnected()) return;
        String id = playId;
        boolean shuffle = playShuffle;
        boolean video = playVideo;
        long at = playAt;
        boolean paused = playPaused;
        playId = null;
        playVideo = false;
        playAt = -1;
        playPaused = false;
        // What the player holds before this screen's own request is, by definition, the previous item.
        if (starting != null) {
            MediaItem held = c.getCurrentMediaItem();
            starting.notePrevious(held == null || isRequest(held.mediaId) ? "" : held.mediaId, starting.askedAt);
        }
        // The shared video goes to the player now: its run is done (a recreation does not replay it).
        if (share != null) share.onPlayIssued(id);
        Log.i(TAG, "now playing: starting the tapped item here" + (shuffle ? ", shuffled" : ""));
        note("player.play-here", "shuffle", shuffle, "video", video);
        if (at >= 0) c.setMediaItem(playRequest(id, shuffle, video), at);
        else c.setMediaItem(playRequest(id, shuffle, video));
        c.prepare();
        if (paused) c.pause();
        else c.play();
    }

    /**
     * Sends a start on a controller of its own, for a screen closed before its controller
     * connected: the tap is never dropped because the person went Back at once.
     */
    private void handOff(String id, boolean shuffle, boolean video, long at, boolean paused) {
        Log.i(TAG, "now playing closed before connecting: the start goes out anyway");
        try {
            Context app = getApplicationContext();
            ListenableFuture<MediaController> f = new MediaController.Builder(app,
                    new SessionToken(app, new ComponentName(app, DaysideMediaService.class))).buildAsync();
            f.addListener(() -> {
                try {
                    MediaController c = f.get();
                    if (at >= 0) c.setMediaItem(playRequest(id, shuffle, video), at);
                    else c.setMediaItem(playRequest(id, shuffle, video));
                    c.prepare();
                    if (paused) c.pause();
                    else c.play();
                    // The commands are sent; releasing the controller does not stop the session's player.
                    main.postDelayed(c::release, 2000);
                } catch (Exception failed) {
                    Log.w(TAG, "start hand-off failed: " + failed.getClass().getSimpleName());
                }
            }, main::post);
        } catch (RuntimeException failed) {
            Log.w(TAG, "start hand-off failed: " + failed.getClass().getSimpleName());
        }
    }

    /**
     * A play request for {@code mediaId}. A shuffled list is asked of home shuffled (the
     * session reads the flag), never by shuffling the queue that is there first.
     */
    static MediaItem playRequest(String mediaId, boolean shuffle) { return playRequest(mediaId, shuffle, false); }

    /** {@code video}: a Movies or Shows page's play, resolved as video (LibraryCallback.EXTRA_VIDEO); a video is never shuffled. */
    static MediaItem playRequest(String mediaId, boolean shuffle, boolean video) {
        MediaItem item = new MediaItem.Builder().setMediaId(mediaId).build();
        if (!shuffle && !video) return item;
        Bundle extras = new Bundle();
        if (shuffle && !video) extras.putBoolean(LibraryCallback.EXTRA_SHUFFLE, true);
        if (video) extras.putBoolean(LibraryCallback.EXTRA_VIDEO, true);
        return RequestExtras.put(item, extras);
    }

    /** What a screen still holds while a start on it has not landed: its current item's title, "" for none. */
    private static String playingThere(MediaController c, MediaMetadata meta) {
        if (c == null || !c.isConnected() || c.getMediaItemCount() == 0) return "";
        MediaItem current = c.getCurrentMediaItem();
        if (current == null || isRequest(current.mediaId)) return "";
        CharSequence t = meta.title != null ? meta.title : meta.displayTitle;
        return t == null ? "" : t.toString().trim();
    }

    /** Connected after the change, playing, and long enough after the tap: playing is the only sign the start landed. */
    private boolean playingAWhile(MediaController c) {
        return starting != null && itemChangedAt < 0 && c.isPlaying() && SystemClock.elapsedRealtime() - starting.askedAt > 1500;
    }

    /**
     * Whether the player now holds what was tapped: its item changed after the tap, or its
     * title, album or artist is the tapped title (the same thing tapped again, or an item that
     * arrived before this screen connected). Something already playing before the tap stays
     * behind the starting item until then.
     */
    private boolean startedNow(MediaController c, MediaMetadata meta) {
        MediaItem current = c.getCurrentMediaItem();
        String currentId = current == null ? "" : current.mediaId;
        if (starting.speaker != null) {
            String item = starting.speaker.confirmedItem;
            return starting.phase(SystemClock.elapsedRealtime()) != Starting.Phase.FAILED
                    && !item.isEmpty() && item.equals(BrowseActivity.contentIdOf(currentId)) && c.isPlaying()
                    && ScreenPlayer.isOn(current.mediaMetadata.station, starting.target);
        }
        boolean request = current != null && isRequest(current.mediaId);
        boolean nameMatches = false;
        if (!starting.title.isEmpty()) {
            for (CharSequence m : new CharSequence[] { meta.title, meta.albumTitle, meta.artist, meta.displayTitle }) {
                if (m != null && m.toString().trim().equalsIgnoreCase(starting.title)) nameMatches = true;
            }
        }
        // Connected after the change with nothing to match by name (a playlist's first track): playing is enough,
        // unless it is still the item that played before the tap (Starting.landed).
        boolean playingAWhile = playingAWhile(c);
        return starting.landed(currentId, NodeItems.listId(current), request, itemChangedAt >= starting.askedAt,
                nameMatches, playingAWhile, starting.reloadedSinceAnswer(Math.max(connectedAt, itemChangedAt)), shareOf(current));
    }

    /**
     * Notes what the player held when the start was tapped (Starting.previous), when this
     * controller saw its current item before the tap: connected before it, with no change
     * since. A controller that connected after the tap does not know (Starting.notePrevious).
     */
    private void notePrevious(MediaController c) {
        if (starting == null || starting.previous != null || c == null || !c.isConnected()) return;
        MediaItem current = c.getCurrentMediaItem();
        starting.notePrevious(current == null || isRequest(current.mediaId) ? "" : current.mediaId,
                Math.max(connectedAt, itemChangedAt));
    }

    /** A media id of the tree ("c:plex:1", "p:plex:2|plex:1"), as a play request names it; a played item has a content id. */
    static boolean isRequest(String mediaId) {
        return mediaId != null && mediaId.length() > 2 && mediaId.charAt(1) == ':';
    }

    /**
     * The speed a book will play at, for the Starting frame: home's last answer for its list or book
     * (SettingsCache), else this phone's memory from before the layer (per book, then the default).
     */
    private float startSpeed(Starting s) {
        String list = s.mediaId.startsWith("c:") ? contentOf(s.mediaId) : "";
        SettingsCache home = SettingsCache.get(this);
        for (String key : new String[] { LongForm.speedKey(list, null), LongForm.speedKey(null, s.title) }) {
            Float known = key.isEmpty() ? null : home.get(key);
            if (known != null) return LongForm.clampSpeed(known);
        }
        SharedPreferences p = getSharedPreferences(LongFormPolicy.PREFS, MODE_PRIVATE);
        float fallback = p.getFloat(LongForm.DEFAULT_KEY, 1f);
        String byAlbum = LongForm.speedKey(null, s.title);
        if (!byAlbum.isEmpty()) fallback = p.getFloat("speed:" + byAlbum, fallback);
        String byList = LongForm.speedKey(list, null);
        return LongForm.clampSpeed(byList.isEmpty() ? fallback : p.getFloat("speed:" + byList, fallback));
    }

    private void retryStarting() {
        Starting s = starting != null ? starting : failedStart;
        if (s == null || controller == null || s.mediaId.isEmpty()) return;
        failedStart = null;
        note("player.start-retry");
        starting = new Starting(s.target, s.mediaId, s.title, s.subtitle, s.art, SystemClock.elapsedRealtime());
        starting.giveUpMs = PlayBudget.giveUpMs(PayloadReady.now(PayloadMedia.PORT).ready());
        starting.longForm = s.longForm;
        starting.video = s.video;
        controller.setMediaItem(playRequest(s.mediaId, false, s.video));
        controller.prepare();
        controller.play();
        main.postDelayed(this::render, Starting.SLOW_MS + 50);
        main.postDelayed(this::render, starting.giveUpMs + 50);
        render();
    }

    /**
     * A share on a screen has not landed while the screen shows its own intro: the job must be ready and the
     * screen's position moving (ScreenShareLanding). Anything else lands as before.
     */
    private boolean screenShareMayLand(MediaController c, long nowMs) {
        if (starting == null || !starting.isShare() || share == null || share.onThisPhone() || !remote()) return true;
        // The share's landing is an intent (landed = the job ready and the screen's position moving): the Starting frame stays while it is open.
        shareIntent.report(ScreenShareLanding.landed(true, share.state().kind, Math.max(0, c.getCurrentPosition()), share.readyFor(nowMs)),
                nowMs, false, false, "");
        return !shareIntent.isOpen();
    }

    /** The new target reports an item: the Play on… switch has arrived. */
    private void reportTargetArrived(MediaController c, boolean hasItem, long nowMs) {
        if (c != null && hasItem) targetIntent.report(targetName, nowMs, false, false, "");
    }

    /**
     * Every caller renders through the guard: a render asked for from inside a render (a listener the render itself
     * set off, tickPosition) is posted, never run inline (RenderLoop). render -> tickPosition -> render used to
     * recurse until the stack overflowed.
     */
    private final RenderLoop renderLoop = new RenderLoop(new RenderLoop.Poster() {
        @Override public void post(Runnable r) { main.post(r); }
        @Override public void postDelayed(Runnable r, long ms) { main.postDelayed(r, ms); }
    }, () -> { renderNow(); placeStatus(); placeLeftover(); paintThen(); });

    private void render() { renderLoop.render(); }

    /**
     * The status line where the frame puts it (NowPlayingFrame.statusPlace, phone 369): over the leftover's foot
     * with the deck under the stage; with the text stage up in one column, its own transport is at the stage's
     * foot, so the line is the compact transport's, under the times, and the overlay is gone. After every render
     * (which sets the overlay's words) and every change of stage or panes.
     */
    /** An episode's leftover, under its block; 0 elsewhere (NowPlayingFrame.rows, phone 370). */
    private FrameLayout leftoverBelow;

    /**
     * An episode on the player face in one column: the leftover moves from over the block to under it, so the
     * context line is 12 dp under the media (phone 370), and the status line lies over the leftover's foot there,
     * 8 dp over the bar. Every other face and stage keeps the leftover above the block.
     *
     * <p>Weights only, one layout pass: the stage wraps the media at its own shape, the deck takes the rest, and in
     * it the spacer under the block takes what the deck's rows leave. Nothing is measured (phone 371: reading the
     * views' places and sizing the spacer in px fed back through the stage's weight and shook every frame). It sets
     * params only when {@code under} flips, so a call from every render is a no-op.
     */
    private void placeLeftover() {
        if (leftoverBelow == null || block == null || status == null || stageBox == null || deck == null) return;
        // Video, one column: the leftover under the words, by weights (phone 371). Audio, one column (phone 372): a
        // fixed stack, no leftover anywhere in it; the cover's square is what the deck leaves (AspectFrame's
        // reserve, this measure pass), and past the width cap the player centres, so the slack is split above the
        // cover and under the deck, never between lines.
        // The mode is the presentation's (Presentation): 1 landscape, 2 cover or vertical, 4 poster, 3 the shelf.
        boolean one = stage == Stage.ART && oneColumn() && deck.getParent() == player;
        Presentation pres = presentation();
        boolean shelf = one && pres.stageFills();
        boolean audio = one && pres.stacked();
        boolean poster = audio && pres.layout == Presentation.Layout.POSTER;
        int mode = !one ? 0 : shelf ? 3 : poster ? 4 : audio ? 2 : 1;
        if (!pres.describe().equals(presentedAs)) {
            // A new case: its first settled frame is logged again (np.frame with its layout, shape, place and state).
            presentedAs = pres.describe();
            frameLogged = false;
        }
        if (leftoverMode == mode) return;
        frameSeen.clear();
        leftoverMode = mode;
        boolean under = mode == 1;
        leftoverUnder = under;
        coverFits = audio;
        player.setGravity(audio ? Gravity.CENTER_VERTICAL : Gravity.TOP);
        if (deck.getParent() == player) {
            // The shelf: the history fills what the remote leaves (and scrolls), the deck wraps the remote.
            stageBox.setLayoutParams(one && !shelf ? new LinearLayout.LayoutParams(-1, -2, 0) : new LinearLayout.LayoutParams(-1, 0, 1));
            deck.setLayoutParams(under ? new LinearLayout.LayoutParams(-1, 0, 1) : new LinearLayout.LayoutParams(-1, -2));
        }
        // A poster's leftover holds its description's reserved lines over the status slot (fitDescription).
        leftoverBelow.setLayoutParams(under ? new LinearLayout.LayoutParams(-1, 0, 1)
                : new LinearLayout.LayoutParams(-1, poster ? -2 : audio ? dp(NowPlayingFrame.MUSIC_OVER_BAR_DP) : 0, 0));
        LinearLayout.LayoutParams blockLp = new LinearLayout.LayoutParams(-1, -2);
        // Audio: the deck's own top padding (16 dp) is the cover-to-context gap; no margin on top of it (phone 374's
        // settled frame had 32 dp there).
        blockLp.topMargin = under ? dp(NowPlayingFrame.GAP_UNDER_MEDIA_DP) : audio ? Math.max(0, dp(NowPlayingFrame.MUSIC_UNDER_COVER_DP) - deck.getPaddingTop()) : 0;
        block.setLayoutParams(blockLp);
        // A poster's description sits over the status slot in its leftover (fitDescription reserves its lines).
        FrameLayout.LayoutParams descLp = new FrameLayout.LayoutParams(-1, -2, Gravity.TOP | Gravity.START);
        descLp.topMargin = dp(8);
        descLp.bottomMargin = poster ? dp(NowPlayingFrame.MUSIC_OVER_BAR_DP) : 0;
        description.setLayoutParams(descLp);
        block.setGravity(under ? Gravity.TOP : Gravity.BOTTOM | (audio ? Gravity.CENTER_HORIZONTAL : Gravity.START));
        ViewGroup home = under || audio ? leftoverBelow : stageBox;
        if (status.getParent() != home) ((ViewGroup) status.getParent()).removeView(status);
        // Audio: the status line in the 20 dp between the artist and the bar, centred (a poster's at the leftover's
        // foot, under its description); else over the leftover's foot.
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(-1, -2, poster ? Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL
                : audio ? Gravity.CENTER : Gravity.BOTTOM | Gravity.START);
        lp.bottomMargin = audio ? 0 : dp(NowPlayingFrame.GAP_BLOCK_BAR_DP);
        if (status.getParent() == null) home.addView(status, lp); else status.setLayoutParams(lp);
        status.setGravity(audio ? Gravity.CENTER : Gravity.START | Gravity.CENTER_VERTICAL);
        keepLineClear();
        // Audio: the 20 dp status slot is the whole artist-to-bar gap; the seek row adds none (it added 8).
        LinearLayout.LayoutParams sl = (LinearLayout.LayoutParams) seekRow.getLayoutParams();
        int seekTop = dp(NowPlayingFrame.seekMarginDp(audio, layoutMode.overlaysControls(), Space.XS));
        if (sl.topMargin != seekTop) { sl.topMargin = seekTop; seekRow.setLayoutParams(sl); }
        placeMedia();
        fitDescription();
    }

    /** Audio in one column: the player sizes the cover from the deck's real height (fitCover). */
    private boolean coverFits;

    /**
     * Audio in one column (phone 373), in the player's own measure pass: the deck is measured as it will be laid
     * out (no weights in it, so its height is its content's), and the cover's side is min(the width cap, the
     * player's height less the deck and the 12 dp under the header). The stage is set to exactly that box, so no
     * other child of the stage adds height and no slack is left while the width cap is not reached; past it the
     * player centres the two. Real measured heights, no estimate, nothing read after layout.
     */
    private void fitCover(LinearLayout p, int w, int h) {
        if (artFrame == null || stageBox == null || deck == null) return;
        LinearLayout.LayoutParams stageLp = (LinearLayout.LayoutParams) stageBox.getLayoutParams();
        if (!coverFits || deck.getParent() != p || View.MeasureSpec.getMode(h) == View.MeasureSpec.UNSPECIFIED) {
            artFrame.setSideQuiet(0);
            if (stageLp != null && stageLp.height > 0) stageLp.height = -2;
            return;
        }
        int height = View.MeasureSpec.getSize(h) - p.getPaddingTop() - p.getPaddingBottom();
        int width = View.MeasureSpec.getSize(w) - p.getPaddingLeft() - p.getPaddingRight();
        LinearLayout.LayoutParams dl = (LinearLayout.LayoutParams) deck.getLayoutParams();
        deck.measure(View.MeasureSpec.makeMeasureSpec(Math.max(0, width - dl.leftMargin - dl.rightMargin), View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(Math.max(0, height), View.MeasureSpec.AT_MOST));
        int deckH = deck.getMeasuredHeight() + dl.topMargin + dl.bottomMargin;
        int top = dp(NowPlayingFrame.GAP_UNDER_MEDIA_DP);
        // The box's height: what the deck leaves, at the presentation's shape (Presentation.stackHeight).
        int sideNow = Presentation.stackHeight(width + col.getPaddingLeft() + col.getPaddingRight(), dp(MediaShape.INSET_DP), height, deckH, top,
                presentation().boxRatio(boxArtWh()));
        artFrame.setSideQuiet(Math.max(1, sideNow));
        if (stageLp != null) stageLp.height = Math.max(0, sideNow) + top;
    }

    /** placeLeftover's last mode: 0 elsewhere, 1 landscape, 2 cover or vertical, 3 the shelf, 4 poster; -1 none yet. */
    private int leftoverMode = -1;
    /** The presentation last laid out (Presentation.describe). */
    private String presentedAs = "";

    /** The episode's description in the leftover (phone 371): home's about summary, asked once per item. */
    private TextView description;
    private String descriptionText = "", descriptionFor = "";

    /**
     * The description's lines: what fits the leftover's height (its weight's) over the status line's reserved slot
     * (its line and the 8 dp to the bar, kept even when it says nothing) and 8 dp under the title; under two lines
     * it is GONE inside the box. It sets the description's lines only, never the box's size.
     */
    private void fitDescription() {
        if (description == null || leftoverBelow == null || status == null) return;
        // A poster (Presentation.POSTER): the description's lines are reserved from the first frame, centred under
        // the block, over the status slot; the poster takes what is left, so nothing moves when the words arrive.
        boolean poster = leftoverMode == 4;
        description.setGravity(poster ? Gravity.CENTER_HORIZONTAL : Gravity.START);
        if (poster) {
            if (!TextUtils.equals(description.getText(), descriptionText)) description.setText(descriptionText);
            if (description.getMaxLines() != NowPlayingFrame.POSTER_DESCRIPTION_LINES) description.setLines(NowPlayingFrame.POSTER_DESCRIPTION_LINES);
            if (description.getVisibility() != View.VISIBLE) description.setVisibility(View.VISIBLE);
            return;
        }
        if (description.getMinLines() > 0) description.setMinLines(0);
        // A film or an episode in one column: the info block, fitted to the room measured (TitleInfoBlock, phone 387);
        // the description is its, so this one stays for a poster.
        if (description.getVisibility() != View.GONE) description.setVisibility(View.GONE);
        if (infoBlock != null) fitInfo(NowPlayingFrame.informs(detailFace, Boolean.TRUE.equals(leftoverUnder)));
    }

    /** A video's info block in one column (TitleInfoBlock) and the about it says (askDescription's). */
    private TitleInfoBlock infoBlock;
    private JSONObject aboutNow;

    /**
     * The info block's words and what fits: the leftover's height less the status slot and the 8 dp under the title
     * (measured: the leftover's height is its weight's, so the bar stays at the bottom). GONE when {@code on} is false.
     */
    private void fitInfo(boolean on) {
        if (!on) { infoBlock.fit(0); return; }
        MediaController c = controller;
        String next = "";
        if (c != null && detailFace == NowPlayingFrame.Face.EPISODE && c.getNextMediaItemIndex() != androidx.media3.common.C.INDEX_UNSET) {
            MediaItem n = c.getMediaItemAt(c.getNextMediaItemIndex());
            SeriesLine s = NodeItems.series(n);
            next = TitleInfo.upNext(s == null ? 0 : s.episode(), n.mediaMetadata.title == null ? "" : n.mediaMetadata.title.toString());
        }
        // A film's poster: the about's, else the playing item's artwork (the browse page's thumbnail).
        MediaItem now = c == null ? null : c.getCurrentMediaItem();
        String artwork = now == null || now.mediaMetadata.artworkUri == null ? "" : now.mediaMetadata.artworkUri.toString();
        infoBlock.bind(TitleInfo.of(aboutNow, detailFace == NowPlayingFrame.Face.EPISODE, descriptionFor, next, artwork));
        // Measured after layout: no room yet means a second look once the leftover has its height (phone 387: 3 lines in 380 px).
        if (leftoverBelow.getHeight() == 0) { leftoverBelow.post(() -> { if (leftoverBelow.getHeight() > 0) fitDescription(); }); return; }
        infoBlock.fit(leftoverBelow.getHeight() - status.getLineHeight() - dp(NowPlayingFrame.GAP_BLOCK_BAR_DP));
        String url = infoBlock.posterUrl();
        if (!url.isEmpty() && !url.equals(posterAsked)) {
            posterAsked = url;
            Bitmap seen = PlaylistArtwork.cached(url, 512);
            if (seen != null) infoBlock.poster(url, seen);
            else detailIo.execute(() -> {
                Bitmap b = PlaylistArtwork.load(url, 512);
                if (b != null) main.post(() -> { if (!isFinishing()) infoBlock.poster(url, b); });
            });
        }
    }

    private String posterAsked = "";

    /**
     * Play through, or stop after this (Autoplay), on the Next button: a long press flips it, and while it is off
     * the button wears a struck-through Next. On this phone only (a screen's player cannot be told to stop after
     * an item) and only when something follows. A tap on Next still skips either way.
     */
    private void paintThen() {
        if (next == null) return;
        MediaController c = controller;
        MediaItem now = c == null || c.getMediaItemCount() == 0 ? null : c.getCurrentMediaItem();
        int nextAt = c == null ? androidx.media3.common.C.INDEX_UNSET : c.getNextMediaItemIndex();
        boolean can = now != null && Autoplay.shown(remote(), nextAt != androidx.media3.common.C.INDEX_UNSET);
        boolean off = can && !Autoplay.onFor(Autoplay.prefs(this), now);
        int glyph = off ? R.drawable.dayside_np_next_off : R.drawable.dayside_np_next;
        if (!Integer.valueOf(glyph).equals(next.getTag(R.id.dayside_np_next_glyph))) {
            next.setImageResource(glyph);
            next.setTag(R.id.dayside_np_next_glyph, glyph);
        }
        next.setLongClickable(can);
        next.setContentDescription(off ? "Next. Stops after this; hold to play through" : can ? "Next. Hold to stop after this" : "Next");
    }

    /** Next held: flip play-through for this item's collection, and say which it is now. */
    private boolean nextHeld() {
        MediaController c = controller;
        MediaItem now = c == null || c.getMediaItemCount() == 0 ? null : c.getCurrentMediaItem();
        if (now == null || remote() || c.getNextMediaItemIndex() == androidx.media3.common.C.INDEX_UNSET) return false;
        next.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS);
        boolean on = !Autoplay.onFor(Autoplay.prefs(this), now);
        thenFlipped(on);
        return true;
    }

    /** The row flipped: kept for the item's collection; the service applies it to the item playing now. */
    private void thenFlipped(boolean on) {
        MediaController c = controller;
        MediaItem now = c == null || c.getMediaItemCount() == 0 ? null : c.getCurrentMediaItem();
        String scope = Autoplay.keyOf(now);
        Autoplay.prefs(this).edit().putString(scope, on ? "on" : "off").apply();
        note("np.autoplay", "on", on, "scope", scope, "from", "next-hold");
        // One line in the player's own status slot: what it does now, and that it is kept for the collection.
        sayBriefly((on ? "Plays through" : "Stops after this") + " · " + lexiconNow().scoped(SpeedSteps.VERB).toLowerCase(java.util.Locale.ROOT), 3000);
        paintThen();
    }

    /** A film's year (its metadata) and rating (home's about: its content rating, "PG"); the film line's halves. */
    private int filmYear;
    private String filmRating = "";

    /** The film line, "2020 · PG"; its place kept (INVISIBLE) while it has nothing to say. */
    private void paintFilmLine() {
        if (detailFace != NowPlayingFrame.Face.MOVIE) return;
        String line = NowPlayingFrame.movieLine(filmYear, filmRating);
        if (!TextUtils.equals(albumLine.getText(), line)) albumLine.setText(line);
        int v = line.isEmpty() ? View.INVISIBLE : View.VISIBLE;
        if (albumLine.getVisibility() != v) albumLine.setVisibility(v);
    }

    /**
     * Asks home once for the playing video's about (the payload's video about): its summary for the description and,
     * for a film, its content rating for the film line. Nothing shows when it has none.
     */
    private void askDescription(String cid) {
        if (cid == null || cid.isEmpty() || cid.equals(descriptionFor)) return;
        descriptionFor = cid;
        descriptionText = "";
        aboutNow = null;
        filmRating = "";
        fitDescription();
        detailIo.execute(() -> {
            String got = "", rated = "";
            JSONObject aboutOf = null;
            int year = 0;
            try {
                JSONObject about = new JSONObject(media.aboutVideo(cid, 4000)).optJSONObject("about");
                aboutOf = about;
                got = about == null ? "" : about.optString("summary", "").trim().replaceAll("\\s+", " ");
                rated = about == null ? "" : about.optString("contentRating", "").trim();
                year = about == null ? 0 : about.optInt("year", 0);
            } catch (Exception none) { /* no description: nothing shows */ }
            final String words = got, rating = rated;
            final int y = year;
            final JSONObject heard = aboutOf;
            main.post(() -> {
                if (isFinishing() || !cid.equals(descriptionFor)) return;
                descriptionText = words;
                aboutNow = heard;
                filmRating = rating;
                if (filmYear <= 0 && y > 0) filmYear = y;
                paintFilmLine();
                fitDescription();
            });
        });
    }

    /** The playing episode's own page (not its season's): its id within its season, as a season page opens it. */
    private void openEpisodePage() {
        if (descriptionFor.isEmpty()) return;
        String season = namesContext == null ? "" : namesContext.seasonId;
        String id = "p:" + descriptionFor + (season.isEmpty() ? "" : "|" + season);
        CharSequence name = title == null ? "" : title.getText();
        // A film's own page too (its info block's description, phone 387).
        String level = detailFace == NowPlayingFrame.Face.MOVIE ? "movie" : "episode";
        note("player.view-context", "level", level, "target", remote() ? "screen" : "local");
        if (remote()) BrowseActivity.openOn(this, id, level, name.toString(), "", target, targetName);
        else BrowseActivity.open(this, "level", id, level, name.toString(), "", "");
    }

    /** A second measure of the context line is posted (once per Now playing). */
    private boolean contextRemeasure;

    /** The context line's room, in px: its own width once laid out, else the window's width inside the page margins. */
    private float contextWidth() {
        int w = artistLine.getWidth() - artistLine.getPaddingLeft() - artistLine.getPaddingRight();
        if (w > 0) return w;
        return getResources().getDisplayMetrics().widthPixels - 2f * dp(NowPlayingFrame.MARGIN_DP);
    }

    /** What placeLeftover last set (null: not yet, or the panes reset the params). */
    private Boolean leftoverUnder;

    private void placeStatus() {
        if (status == null || textStage == null) return;
        boolean underTimes = NowPlayingFrame.statusPlace(stage == Stage.TEXT && !twoPane) == NowPlayingFrame.Place.UNDER_TEXT_TIMES;
        boolean speaking = status.getVisibility() == View.VISIBLE && status.getText().length() > 0;
        textStage.transport().setStatus(underTimes && speaking ? status.getText() : "", status.getCurrentTextColor());
        if (underTimes && status.getVisibility() != View.GONE) status.setVisibility(View.GONE);
    }

    private void renderNow() {
        pullIfAsked();
        scheduleStageCheck();
        MediaController c = controller;
        MediaMetadata meta = c == null ? MediaMetadata.EMPTY : c.getMediaMetadata();
        boolean hasItem = c != null && c.getMediaItemCount() > 0;
        long nowMs = SystemClock.elapsedRealtime();
        if (starting != null && !starting.target.equals(target)) starting = null;
        notePrevious(c);
        moveCheck();
        if (speakerTimer != starting) {
            cancelSpeakerTimers();
            if (starting != null && starting.speaker != null) watchSpeaker(starting);
        }
        // A Move in progress lands by its own rule (MoveState: the same item, playing, near the handed-off start).
        if (starting != null && !moveHolds() && hasItem && !starting.shareFailed() && startedNow(c, meta) && screenShareMayLand(c, nowMs)) {
            if (starting.speaker != null) {
                note("player.started", "dispatchId", starting.speaker.dispatch, "ms", nowMs - starting.askedAt);
                cancelSpeakerTimers();
            } else note("player.started", "ms", nowMs - starting.askedAt);
            // Where the tapped item starts (home's resume position): a text item far enough in opens with the resume line.
            landedId = c.getCurrentMediaItem() == null ? null : c.getCurrentMediaItem().mediaId;
            // Found only by "playing a while": the position is time played, not the start (no resume line).
            landedAtMs = TextStage.Rules.landedStartMs(Math.max(0, c.getCurrentPosition()), playingAWhile(c));
            // The shared video has landed: its run is done (no replay on a recreation, no more polling).
            if (starting.isShare() && share != null) { share.onLanded(); main.removeCallbacks(sharePoll); }
            starting = null;
        }
        // A player error fails the start only once it has stood a while (Starting.ERROR_GRACE_MS): the service repairs most.
        if (starting != null && !moveHolds() && !starting.isShare() && starting.speaker == null && c != null
                && starting.playerError(c.getPlayerError() != null, nowMs)) main.postDelayed(this::render, Starting.ERROR_GRACE_MS + 50);
        if (starting != null && !moveHolds() && starting.phase(nowMs) == Starting.Phase.FAILED) {
            // Back to what is really there (the old item, a screen's start panel), with the failure said under it.
            note("player.start-failed", "ms", nowMs - starting.askedAt);
            cancelSpeakerTimers();
            failedStart = starting;
            starting = null;
            final Starting gone = failedStart;
            if (gone.speaker == null) main.postDelayed(() -> { if (failedStart == gone) { failedStart = null; render(); } }, FAILED_LINE_MS);
        }
        if (failedStart != null && !failedStart.target.equals(target)) failedStart = null;
        final Starting begun = starting;
        startShown = started && begun != null;
        if (begun != null) {
            namesPeople = java.util.Collections.emptyList();
            namesSource = null;
            // The tapped item, from the first frame: its name, who by, its cover, and how starting is going.
            // Laid out exactly as the playing frame is (every line keeps its place), so nothing moves when it lands.
            // A book's frame is a book's from the first draw (StartFrame): title, the book line kept,
            // the author under it; speed and ±10 s in the row, no shuffle, repeat or lyrics.
            boolean book = begun.longForm;
            StartFrame sf = StartFrame.of(book, begun.title, begun.subtitle);
            placeByLine(sf.byBelow ? BY_UNDER_ALBUM : BY_UNDER_TITLE);
            title.setText(sf.title);
            title.setTextColor(begun.title.isEmpty() ? theme.inkMuted : theme.ink);
            show(artistLine, sf.by);
            show(albumLine, null);
            showStart(begun.shareFailed() ? "share-failed" : "");
            statusIsSleep = false;
            String line = begun.shareFailed() ? begun.shareWords() : begun.title.isEmpty() && begun.phase(nowMs) == Starting.Phase.STARTING ? ""
                    : begun.line(nowMs, remote() ? targetName : "", remote() ? playingThere(c, meta) : "");
            if (begun.speaker != null && begun.speaker.reconnecting) line = "Reconnecting…";
            status.setTextColor(begun.shareFailed() ? theme.attention : theme.inkMuted);
            status.setText(line);
            status.setVisibility(line.isEmpty() ? View.INVISIBLE : View.VISIBLE);
            status.setContentDescription(line);
            // What still plays until the new item lands can be paused; nothing else acts on the old item.
            // The tapped item has not landed: the button is between play and pause (the ring), never Play or Pause.
            boolean playingOld = active(c);
            drawPlayPause(playingOld, PlayCue.between("", true, false));
            enable(playPause, playingOld);
            enable(prev, false);
            enable(next, false);
            for (View v : new View[] { shuffleButton, repeatButton, queueButton, lyricsButton, textButton, speedButton, leftEdgeBox, rightEdgeBox }) enable(v, false);
            textButton.setVisibility(View.GONE);
            leftEdgeBox.setVisibility(sf.jumps ? View.VISIBLE : View.INVISIBLE);
            rightEdgeBox.setVisibility(sf.jumps ? View.VISIBLE : View.INVISIBLE);
            shuffleButton.setVisibility(sf.controls.shuffle ? View.VISIBLE : View.GONE);
            speedButton.setVisibility(sf.controls.speed ? View.VISIBLE : View.GONE);
            if (sf.controls.speed) paintSpeedChip(SpeedChip.of(startSpeed(begun), -1f, -1f, false, targetName, lexiconNow()));
            showSpeedLine(null);
            repeatButton.setVisibility(sf.controls.repeat ? View.VISIBLE : View.GONE);
            placeShuffle(ShuffleControl.Slot.SHUFFLE);
            setLinks(null);
            lyricsButton.setVisibility(sf.controls.lyrics && begun.textKind.isEmpty() ? View.VISIBLE : View.GONE);
            // A tapped text item opens on its stage at once (spec 5.7: the row's header and Loading, never
            // the cover first, and the text stage stays up when it was already); anything else on the cover.
            if (!begun.textKind.isEmpty()) {
                String saved = getSharedPreferences(TextPrefs.PREFS, MODE_PRIVATE).getString(TextPrefs.stageKey(begun.textKind), null);
                Stage want = TextStage.Rules.onStart(begun.textKind, saved) == TextStage.Open.TEXT ? Stage.TEXT : Stage.ART;
                textStage.starting(begun.target + "|" + begun.mediaId + "|" + begun.askedAt, begun.textKind, sf.title, sf.by);
                if (stage != want) setStage(want);
                textButton.setVisibility(View.VISIBLE);
                float speed = sf.controls.speed ? startSpeed(begun) : 1f;
                textStage.transport().update(playingOld, playingOld, false, false, false, false, false,
                        LongForm.speedLabel(speed), Math.abs(speed - 1f) > 0.001f);
            } else if (stage != Stage.ART) setStage(Stage.ART);
            qualityLine.setText("");
            qualityLine.setVisibility(View.GONE);
            lyricsBadge.setVisibility(View.GONE);
            // The chapter line is reserved only for a long item, as the playing frame does (music has none).
            if (chapterLine != null) { chapterLine.setText(""); chapterLine.setVisibility(begun.longForm && !remote() ? View.INVISIBLE : View.GONE); }
            if (rail != null) rail.setVisibility(begun.longForm && !remote() ? View.INVISIBLE : View.GONE);
            wave.setVisibility(View.VISIBLE);
            wave.setSamples(null);
            wave.setMarks(null, -1, 0);
            detailFor = "";   // the old item's detail loads again if it turns out to stay
            // A start from the idle panel (this phone's or a speaker's: that panel hid the title, the seek row and the
            // transport); the start shows them again, with the ring. A screen's player face never hid them.
            title.setVisibility(View.VISIBLE);
            showPlayerRows(true);
            renderArtwork(begun.art.isEmpty() ? null : Uri.parse(begun.art), true);
            if (moveHolds()) paintMove(move);
            else paintStatusLinks(null);
            renderTargets();
            tickPosition();
            return;
        }
        paintStatusLinks(null);
        if (c == null && frame != null) { renderFrame(); return; }
        CharSequence name = meta.title != null ? meta.title : meta.displayTitle;
        boolean idleScreen = remote() && !hasItem && "IDLE".equals(remoteReach);
        boolean offScreen = remote() && !hasItem && ("OFF".equals(remoteReach) || "NOT_ON".equals(remoteReach));
        if (remote() && hasItem && !ScreenOff.off(remoteReach)) keepScreenPlace(c, meta);
        // Off with what was on it known: its names stay, and Resume on this phone / Choose device replace the transport.
        boolean screenOff = ScreenOff.showsActions(remote(), remoteReach, screenPlace, target);
        // This phone with nothing loaded: a place to start something, as a screen's start panel is.
        boolean idleHere = !remote() && c != null && c.isConnected() && !hasItem;
        if (hasItem) lastDrawn = NowPlayingNotes.entry(target, targetName, c);
        showStart(idleScreen ? "idle" : offScreen && !screenOff ? "off" : idleHere ? "here" : "");
        // Nothing loaded and the start panel up: the title says what is (not) happening. The empty seek row, the
        // transport and icon row (nothing to press) and a status that repeats the title give their height to the panel.
        boolean bareDeck = !hasItem && !screenOff && (idleScreen || offScreen || idleHere) && starting == null;
        // An idle screen: the header already says Ready and the panel is the invitation; no title line.
        title.setVisibility(bareDeck && idleScreen ? View.GONE : View.VISIBLE);
        title.setTextColor(hasItem ? theme.ink : theme.inkMuted);
        if (hasItem) {
            namesMeta = meta;
            MediaItem own = c == null ? null : c.getCurrentMediaItem();
            // The same context block on this phone and on a screen (the screen's snapshot carries the series block).
            namesSeries = own == null ? null : NodeItems.series(own);
            namesMedia = mediaNow();
            namesContext = remote() ? remoteContext : NodeItems.context(own);
            namesBy = own == null || (remote() && isVideo()) ? ""
                    : TitleLines.artist(own.mediaMetadata.artist, remote() ? targetName : null);
            renderNames();
        } else if (screenOff) {
            namesMeta = placeMeta;
            namesSeries = placeSeries;
            namesMedia = placeMedia;
            namesContext = placeContext;
            namesBy = "";
            renderNames();
        } else {
            namesMeta = null;
            namesMedia = MediaFacts.NONE;
            namesPeople = java.util.Collections.emptyList();
            namesSource = null;
            namesContext = ShowContext.NONE;
            // Idle says nothing (phone 375): the screen's name is in the header, its start panel below.
            setNameLine(offScreen ? targetName + " is off" : "", false);
            show(artistLine, null);
            show(albumLine, null);
            setLinks(null);
        }

        String line;
        if (!volumeLine.isEmpty()) line = volumeLine;
        else if (c == null) line = pending != null ? "Connecting…" : connectionLine;
        else if (remote()) line = screenOff && remoteStatus.isEmpty() ? ScreenOff.line(targetName) : remoteStatus;
        // A video's error is said once, on its stage (the overlay); music and the rest keep the line.
        else line = c.getPlayerError() != null ? VideoErrors.lineBelow(videoStage.state(), errorLine()) : "";
        if (failedStart != null) line = failedStart.failedLine(remote() ? targetName : "");
        // Local gaps (a seek on this phone) and a target switch speak here; a screen's own are in remoteStatus.
        reportTargetArrived(c, hasItem, nowMs);
        String gap = !remote() ? localSeek.line("This phone") : "";
        if (gap.isEmpty()) gap = targetIntent.line(targetName);
        if (!gap.isEmpty() && c != null && volumeLine.isEmpty() && failedStart == null) line = gap;
        if (failedStart != null && failedStart.canRetrySpeaker()) line += " · Retry";
        seekCue(remote() ? remoteStatus : gap);
        statusIsSleep = false;
        if (line.isEmpty() && !remote()) { line = SleepTimer.describeNow(); statusIsSleep = !line.isEmpty(); }
        // Kept, offline, its text never fetched (readalong spec 6.2): "Offline · the text was not kept yet".
        if (line.isEmpty() && !remote() && hasItem && textStage.notKept() && textStage.id().equals(c.getCurrentMediaItem().mediaId)) {
            line = TextStage.Rules.statusLine(true);
        }
        String about = remote() && c != null ? DeviceSurface.aboutLine(hasItem, remoteDoing, remoteScreens) : "";
        boolean screensSaid = line.isEmpty() && !about.isEmpty();
        if (screensSaid) line = about;
        // A kept track says where it plays from (the spec's offline mark).
        boolean offlineMark = false;
        if (line.isEmpty() && !remote() && hasItem && fromPhone(c.getCurrentMediaItem())) {
            line = KeepLabels.playingFromPhone(this, c.getCurrentMediaItem().mediaId);
            offlineMark = true;
        }
        boolean failure = failedStart != null || (!remote() && c != null && c.getPlayerError() != null);
        status.setTextColor(failure ? theme.attention : theme.inkMuted);
        status.setText(offlineMark ? withPhoneGlyph(line) : line);
        // One line, always reserved; a long message shrinks to fit rather than adding a line.
        status.setVisibility(line.isEmpty() ? View.INVISIBLE : View.VISIBLE);
        status.setContentDescription(line);
        // A failure or a volume change still speaks on a bare deck; the idle state itself is the title's.
        boolean quietStatus = bareDeck && failedStart == null && volumeLine.isEmpty() && !screensSaid;
        if (quietStatus) status.setVisibility(View.GONE);
        // A screen's zone keeps its height with nothing loaded: the D-pad opens in it (DeviceSurface.autoFace), and
        // a pad it opened by itself goes back to the player when something loads. This phone and a speaker have no
        // pad: their empty seek row, transport and icon row (nothing to press) give their height to the panel.
        DeviceSurface.Kind zoneKind = deviceKind();
        Boolean autoPad = DeviceSurface.autoFace(zoneKind, wasBare, bareDeck, padShown, padAuto);
        // Something loading, or the screen going bare, opens the drawer again: up is its default.
        if (wasBare != bareDeck) padTucked = false;
        wasBare = bareDeck;
        applyDrawer();
        if (autoPad != null) {
            showPad(autoPad, true);
            padAuto = autoPad;
        }
        showPlayerRows(!bareDeck || zoneKind == DeviceSurface.Kind.SCREEN);
        showOffActions(screenOff);

        boolean playing = active(c);
        drawPlayPause(playing, PlayCue.between(remote() ? remoteStatus : "", false, bufferingToPlay(c)));
        enable(playPause, hasItem && can(Player.COMMAND_PLAY_PAUSE));
        enable(prev, hasItem && canSkipPrevious());
        // A chaptered book: Next goes to the next chapter (the last chapter falls back to the queue's rule).
        MediaController cc = controller;
        boolean chapterNext = !chapters.isEmpty() && cc != null && !NodeItems.placeUnread(cc.getCurrentMediaItem())
                && chapters.nextStart(cc.getCurrentPosition()) >= 0;
        boolean hasNext = canSkipNext() || chapterNext;
        // Nothing after it in the queue: Next is dimmed, never a hole (phone 371): the transport stays symmetric.
        // Previous stays: it restarts the item.
        enable(next, NowPlayingFrame.nextEnabled(hasNext));
        next.setVisibility(NowPlayingFrame.nextShown(hasNext) ? View.VISIBLE : View.INVISIBLE);
        if (isVideo()) next.setContentDescription(TransportRow.forVideo(canSkipNext(), remote()).nextDescription);

        // Spoken word and video seek (±30 s, speed); music shuffles. The kind decides, not the length.
        MediaKind.Controls set = MediaKind.controls(kind());
        // Audio (phone 374): the kind picks the ±skips (NowPlayingFrame.audioJumps); video keeps its kind's.
        boolean jumps = hasItem && !isVideo() ? NowPlayingFrame.audioJumps(audioKindNow()) : set.jumps;
        leftEdgeBox.setVisibility(jumps ? View.VISIBLE : View.INVISIBLE);
        rightEdgeBox.setVisibility(jumps ? View.VISIBLE : View.INVISIBLE);
        enable(leftEdgeBox, jumps && can(Player.COMMAND_SEEK_BACK));
        enable(rightEdgeBox, jumps && can(Player.COMMAND_SEEK_FORWARD));
        // A screen that says nothing may be done to what it plays: no transport at all, not a row of dead buttons.
        boolean pressable = !(hasItem && remote() && locks(remoteLocked, "transport"));
        playPause.setVisibility(pressable ? View.VISIBLE : View.INVISIBLE);
        prev.setVisibility(pressable ? View.VISIBLE : View.INVISIBLE);
        if (!pressable) for (View v : new View[] { next, leftEdgeBox, rightEdgeBox }) v.setVisibility(View.INVISIBLE);

        boolean shuffled = c != null && c.getShuffleModeEnabled();
        int mode = c == null ? Player.REPEAT_MODE_OFF : c.getRepeatMode();
        // Where shuffle sits and whether it works (ShuffleControl): a screen's video keeps it beside speed, and a
        // screen with one item queued shows it dimmed; the state is the screen's own (its snapshot's config.shuffle).
        ShuffleControl sc = shuffleControl(hasItem, jumps);
        toggle(shuffleButton, shuffled, sc.works, sc.description(shuffled, targetName));
        if (sc.why != ShuffleControl.Why.NONE) {
            // Dimmed as unavailable, but a tap still answers (shuffleTapped says why).
            shuffleButton.setEnabled(true);
        }
        placeShuffle(sc.slot);
        // Long items trade shuffle for speed; music never shows one (the session puts a music item back
        // to its decided speed, 1x unless home says otherwise, whoever asks: LongFormPolicy).
        shuffleButton.setVisibility(sc.slot == ShuffleControl.Slot.NONE ? View.GONE : View.VISIBLE);
        speedButton.setVisibility(jumps ? View.VISIBLE : View.GONE);
        boolean speedOk = jumps && can(Player.COMMAND_SET_SPEED_AND_PITCH);
        // The chip says the rate the target actually plays at; amber, with a line and a retry, when it is not the one
        // asked for on this item or remembered for the course (SpeedChip).
        SpeedChip chip = speedChip(hasItem && jumps);
        paintSpeedChip(chip);
        if (!speedOk && remote()) speedButton.setContentDescription(chip.description + ". Can\u2019t change on " + targetName);
        enable(speedButton, speedOk);
        // On a screen's view the slot always takes a tap (phone 381: a dimmed 1× took none and said nothing):
        // the sheet opens, or the status line says why it cannot.
        if (remote() && jumps && hasItem) speedButton.setEnabled(true);
        showSpeedLine(hasItem && jumps ? chip : null);
        repeatButton.setImageResource(mode == Player.REPEAT_MODE_ONE ? R.drawable.dayside_np_repeat_one : R.drawable.dayside_np_repeat);
        toggle(repeatButton, mode != Player.REPEAT_MODE_OFF, hasItem && can(Player.COMMAND_SET_REPEAT_MODE),
                mode == Player.REPEAT_MODE_ONE ? "Repeat one" : mode == Player.REPEAT_MODE_ALL ? "Repeat all" : "Repeat, off");
        boolean chapterList = chapterList();
        toggle(queueButton, stage == Stage.QUEUE, hasItem, stage == Stage.QUEUE ? (chapterList ? "Hide the chapters" : "Hide the queue")
                : chapterList ? "Chapters" : "Queue");
        toggle(lyricsButton, stage == Stage.LYRICS, hasItem && (!lyrics.isEmpty() || (lyricsLoading && stage == Stage.LYRICS)),
                lyrics.isEmpty() ? "No lyrics" : stage == Stage.LYRICS ? "Hide the lyrics" : "Lyrics");
        // Lyrics to be had read as ink, not the muted grey of a toggle that is off.
        if (stage != Stage.LYRICS && !lyrics.isEmpty()) lyricsButton.setImageTintList(ColorStateList.valueOf(theme.ink));
        // A text item (home's textKind): the Text button in lyrics' slot and a Text badge on the cover (spec 5.1);
        // their state is drawn after loadDetail below, once the text stage holds this item.
        String textKind = hasItem ? NodeItems.textKind(c.getCurrentMediaItem()) : "";
        boolean textItem = !textKind.isEmpty();
        renderQualitySlot();
        boolean lyricsBadgeShown = hasItem && !textItem && Chrome.showsLyrics(kind()) && !lyrics.isEmpty() && !jumps;
        // A book, a talk, a course or a video: no repeat and no lyrics; speed, ±30 s and sleep stay.
        repeatButton.setVisibility(set.repeat ? View.VISIBLE : View.GONE);
        lyricsButton.setVisibility(set.lyrics && !textItem ? View.VISIBLE : View.GONE);
        // The header's More: search is always in it, so it is always live.
        moreButton.setImageTintList(ColorStateList.valueOf(theme.ink));
        enable(moreButton, true);
        // The lyrics stay up across a track change while the next track's are fetched; only "none" goes back to the cover.
        if (stage == Stage.LYRICS && ((lyrics.isEmpty() && !lyricsLoading) || !set.lyrics)) setStage(Stage.ART);
        // A non-text item after a text item (a Plex track in a mixed playlist): the cover, no snackbar (spec 5.8).
        // Recreated with the text up and the player not connected yet: the text stage waits (Loading) for its item.
        boolean awaitingItem = reopenText && c == null;
        if (reopenText && c != null && !hasItem) reopenText = false;
        if (stage == Stage.TEXT && !textItem && !awaitingItem) setStage(Stage.ART);
        if (!hasItem && stage != Stage.ART && !awaitingItem) setStage(Stage.ART);

        loadDetail(hasItem ? c.getCurrentMediaItem() : null);
        // After loadDetail: the stage holds this item's state (a new item's header never shows the last text's title).
        // loadDetail (just above) has opened this item on the text stage: its state is this item's from the first render.
        boolean textHere = textItem && textStage.id().equals(c.getCurrentMediaItem().mediaId);
        boolean textNone = textHere && textStage.phase() == TextStage.Phase.NONE;
        toggle(textButton, stage == Stage.TEXT, hasItem && textItem && !textNone, TextWords.TEXT);
        if (textNone) textButton.setAlpha(0.38f);
        else if (stage != Stage.TEXT && textHere && textStage.hasText()) textButton.setImageTintList(ColorStateList.valueOf(theme.ink));
        textButton.setVisibility(textItem ? View.VISIBLE : View.GONE);
        // A song's words are lyrics: on a hymnbook's song the open book read as "the hymnbook" (owner, 2026-12-16).
        boolean sung = "hymn".equals(NodeItems.textKind(controller == null ? null : controller.getCurrentMediaItem()));
        if (sung != textButtonSung) {
            textButtonSung = sung;
            textButton.setImageResource(sung ? R.drawable.dayside_np_lyrics : R.drawable.dayside_np_text);
        }
        rowTextItem = textItem;
        paintIconRow(hasItem, textItem);
        if (textItem != badgeIsText) {
            badgeIsText = textItem;
            lyricsBadge.setCompoundDrawablesRelativeWithIntrinsicBounds(textItem ? R.drawable.dayside_np_text : R.drawable.dayside_np_lyrics, 0, 0, 0);
            lyricsBadge.setContentDescription(textItem ? "Show the text" : "Show the lyrics");
            UiTelemetry.tag(lyricsBadge, textItem ? "cover.text-badge" : "cover.lyrics-badge");
        }
        lyricsBadge.setText(textItem ? TextWords.TEXT : lyrics.synced ? "Lyrics" : "Lyrics (text)");
        boolean textBadgeShown = textHere && textStage.hasText();
        // No pill over the art (phone 374): Text is its icon-row slot, lyrics a ⋮ row.
        lyricsBadge.setVisibility(View.GONE);
        if (textItem) {
            textStage.setHeader(meta.title != null ? meta.title : meta.displayTitle, meta.artist != null ? meta.artist : meta.albumTitle);
            float sp = c.getPlaybackParameters().speed;
            textStage.transport().update(playing, hasItem && can(Player.COMMAND_PLAY_PAUSE), hasItem && canSkipPrevious(),
                    canSkipNext() || chapterNext, jumps && can(Player.COMMAND_SEEK_BACK), jumps && can(Player.COMMAND_SEEK_FORWARD),
                    speedOk, LongForm.speedLabel(sp), Math.abs(sp - 1f) > 0.001f);
        }
        if (!posterGone) art.setAlpha(1f);
        renderArtwork(hasItem ? pickArt(meta) : screenOff && !screenPlace.art.isEmpty() ? Uri.parse(screenPlace.art) : null,
                hasItem || screenOff);
        settleTalk();
        syncVideoSurface();
        renderVideoStage();
        closePipWhenNothingToShow();
        applyLayout();
        renderTargets();
        if (stage == Stage.QUEUE) fillQueue();
        tickPosition();
        applyOverlayInk();
    }

    /**
     * The first frame before a controller answers (FirstFrame): what was already shown for
     * this target, greyed when it is not live (reconnecting, a screen's remembered answer),
     * every control off, and a line saying what it waits for. Laid out as the playing frame.
     */
    private void renderFrame() {
        FirstFrame f = frame;
        NowPlayingNote.Entry e = f.entry;
        boolean live = f.why == FirstFrame.Why.CONNECTING;
        title.setText(e.title);
        title.setTextColor(live ? theme.ink : theme.inkMuted);
        namesPeople = java.util.Collections.emptyList();
        namesSource = null;
        // A film's first frame is its face already: no cast line, its year and length to come under the title.
        placeByLine(BY_UNDER_TITLE);
        show(artistLine, e.video ? null : TitleLines.artist(e.artist, remote() ? targetName : null));
        if (e.video) artistLine.setVisibility(View.GONE);
        show(albumLine, null);
        showStart("");
        statusIsSleep = false;
        String line = f.statusLine(remote() ? targetName : "", !remote());
        status.setText(line);
        status.setVisibility(line.isEmpty() ? View.INVISIBLE : View.VISIBLE);
        status.setContentDescription(line);
        drawPlayPause(e.playing, false);
        enable(playPause, false);
        enable(prev, false);
        enable(next, false);
        for (View v : new View[] { shuffleButton, repeatButton, queueButton, lyricsButton, speedButton, leftEdgeBox, rightEdgeBox }) enable(v, false);
        setLinks(null);
        moreButton.setImageTintList(ColorStateList.valueOf(theme.ink));
        enable(moreButton, true);
        lyricsBadge.setVisibility(View.GONE);
        boolean longItem = e.durationMs >= FirstTap.LONG_MS;
        if (chapterLine != null && chapters.isEmpty()) chapterLine.setVisibility(longItem && !remote() ? View.INVISIBLE : View.GONE);
        if (rail != null && chapters.isEmpty()) rail.setVisibility(longItem && !remote() ? View.INVISIBLE : View.GONE);
        wave.setVisibility(View.VISIBLE);
        art.setAlpha(live ? 1f : 0.6f);
        renderArtwork(e.artworkUrl.isEmpty() ? null : Uri.parse(e.artworkUrl), true);
        // The idle deck may still have its video margins and a weighted stage.
        // Size the artwork and control slots on the opening frame too.
        reserveBlock(faceNow());
        placeLeftover();
        renderTargets();
        tickPosition();
    }

    /**
     * Sets a line that may be empty. Its space is kept either way (INVISIBLE, never GONE):
     * details arrive after the first draw, and the screen must not move when they do.
     */
    private static void show(TextView v, CharSequence text) {
        v.setText(TextUtils.isEmpty(text) ? "" : text);
        v.setVisibility(TextUtils.isEmpty(text) ? View.INVISIBLE : View.VISIBLE);
    }

    /**
     * The name lines (TitleLines): music as a sleeve (artist, title, album (year)); a book, talk
     * or course as a book (chapter or part, then the book, then the author, the author's line
     * moved under the book's). A line equal to another is dropped.
     */
    private void renderNames() {
        MediaMetadata meta = namesMeta;
        if (meta == null) return;
        boolean book = longForm();
        CharSequence name = meta.title != null ? meta.title : meta.displayTitle;
        Integer y = meta.releaseYear != null ? meta.releaseYear : meta.recordingYear;
        String by = remote() && isVideo() ? "" : TitleLines.artist(meta.artist, remote() ? targetName : null);
        String album = meta.albumTitle == null ? "" : meta.albumTitle.toString();
        // An episode: the series line ("Episode 2 of 31 · Talking With Kids") where the album would be, the
        // series under it. Both from the item: the session's artist carries the series line for the lock screen.
        SeriesLine series = namesSeries;
        ContextBlock block = ContextBlock.of(series, namesContext, by, namesMedia);
        NowPlayingFrame.Face face = NowPlayingFrame.face(isVideo(), block.episode(), book);
        // An episode's section: the words before " - " its season's other episodes share (TitleParts, phone 370).
        TitleParts parts = block.episode() ? TitleParts.split(name == null ? "" : name.toString(), siblingTitles()) : null;
        namesSection = parts == null ? "" : parts.section;
        styleDetail(face);
        namesPeople = java.util.Collections.emptyList();
        namesSource = null;
        if (block.episode()) {
            // An episode, here or on a screen (phone 370): parent to child. "How to Talk to Kids · Episode 2 of 31 ›"
            // (muted, taps up to the parent), the section when there is one, then the title. No grandparent here.
            placeByLine(BY_ABOVE);
            workLine.setVisibility(View.GONE);
            setNameLine(parts.title, true);
            boolean opens = block.contextTap() != ContextBlock.Opens.NONE;
            // Show · season · episode (phone 381): the short "S1 E2 of 11" when it fits the line, else the long form
            // with the show's name ellipsized (ContextBlock.contextLine(Measure…)).
            String mark = opens ? ContextBlock.MARK : "";
            String said = block.contextLine(artistLine.getPaint()::measureText, contextWidth(), mark);
            show(artistLine, said.isEmpty() ? "" : said + mark);
            // Measured against the window until the line is laid out; once, it is measured again against itself.
            if (artistLine.getWidth() == 0 && !contextRemeasure) {
                contextRemeasure = true;
                artistLine.post(() -> { if (artistLine.getWidth() > 0 && namesMeta != null) renderNames(); });
            }
            albumLine.setText(parts.section);
            albumLine.setVisibility(parts.split() ? View.VISIBLE : View.GONE);
            setLinks(block);
            MediaItem playing = controller == null ? null : controller.getCurrentMediaItem();
            askDescription(playing == null ? "" : BrowseActivity.contentIdOf(playing.mediaId));
            return;
        }
        if (albumLine.getVisibility() == View.GONE) albumLine.setVisibility(View.INVISIBLE);
        // Who made it is home's to say, and with no maker named the line is empty: the item's own artist may be its
        // album's owner. A text item's line says its place in its book or its recording, and stays.
        Relations relations = namesMedia.relations();
        boolean withText = controller != null && !NodeItems.textKind(controller.getCurrentMediaItem()).isEmpty();
        if (relations.known() && !withText && face != NowPlayingFrame.Face.MOVIE) {
            namesPeople = relations.people();
            by = relations.personLine();
        }
        if (face == NowPlayingFrame.Face.SPOKEN) {
            // Spoken word (phone 374): the same stack as music. The book or collection, the section (a poem's
            // remedy), the part or item, the author.
            TitleLines l = TitleLines.of(true, chapterName, name == null ? "" : name.toString(), album, by, 0);
            boolean poems = NowPlayingFrame.audioKind(face, namesMedia.words().kind) == NowPlayingFrame.AudioKind.POEMS;
            // A poem's remedy (its section in the book) is not shown: the book over the title says where it is.
            namesSection = "";
            namesAlbum = l.album;
            placeByLine(BY_MUSIC);
            setNameLine(l.title, false);
            show(albumLine, l.album);
            workLine.setText(namesSection);
            workLine.setVisibility(namesSection.isEmpty() ? View.GONE : View.VISIBLE);
            show(artistLine, poems ? "" : l.by);
            setLinks(null);
            reserveBlock(face);
            return;
        }
        if (face == NowPlayingFrame.Face.MUSIC) {
            // A track (phone 371), parent to child: "Album · Track 3 of 12" (muted, taps to the album), a classical
            // work over its movement (TitleParts), the title, then the artist (taps to the artist). No format line.
            TitleParts tp = TitleParts.split(name == null ? "" : name.toString(), siblingTitles());
            namesSection = tp.section;
            namesAlbum = album.trim();
            // Home's place for it, never the file's own track tag (an mp3's ID3 "Track 1", read by the player). A song
            // with its book's text (a hymn) says its place on its own line ("Hymn 140"), so not here.
            String place = withText ? "" : NowPlayingFrame.musicPlace(namesMedia.words());
            // Started from a list: the line says the list, and the album is under Go to.
            namesSource = withText ? null : relations.source();
            placeByLine(BY_MUSIC);
            setNameLine(tp.title.isEmpty() ? namesAlbum : tp.title, false);
            show(albumLine, namesSource != null ? relations.sourceLine() : NowPlayingFrame.musicContext(namesAlbum, place));
            workLine.setText(tp.section);
            workLine.setVisibility(tp.split() ? View.VISIBLE : View.GONE);
            // The artist is not said twice: only where the line over the title is the album's.
            String byLine = namesSource == null && TitleLines.same(by.trim(), namesAlbum) ? "" : by.trim();
            MediaItem playingNow = controller == null ? null : controller.getCurrentMediaItem();
            String recording = NodeItems.recording(playingNow);
            if (!NodeItems.textKind(playingNow).isEmpty() && !byLine.isEmpty()) {
                // A songbook song: one line under the title says the book and the number and opens the book
                // ("Hymn 1027 · Conference"); "Hymns" over the title said the same and went to the same place.
                // The recording is said in words: an underline here reads as a link (owner, 2026-12-16).
                albumLine.setText("");
                albumLine.setVisibility(View.GONE);
                show(artistLine, recording.isEmpty() ? byLine : byLine + " · " + recording);
                artistLine.setContentDescription(recording.isEmpty() ? null : byLine + RecordingMark.spoken(recording));
                setLinks(null);
                reserveBlock(face);
                return;
            }
            show(artistLine, byLine);
            artistLine.setContentDescription(null);
            setLinks(null);
            reserveBlock(face);
            return;
        }
        namesAlbum = "";
        workLine.setVisibility(View.GONE);
        if (face == NowPlayingFrame.Face.MOVIE) {
            // A film: its title, then "2020 · PG" (meta, muted; never its length, the times say it), the description
            // under it (askDescription: home's about, which also gives the rating). The line keeps its place while
            // the rating is asked for, so nothing moves when it lands.
            MediaController c = controller;
            placeByLine(BY_UNDER_TITLE);
            setNameLine(name == null ? "" : name, true);
            artistLine.setText("");
            artistLine.setVisibility(View.GONE);
            // The item's year, else the year its about gave (phone 391: "1954" came from the about; a redraw after
            // full screen set it back to the item's none, and the line stood empty in its kept place).
            MediaItem shown = c == null ? null : c.getCurrentMediaItem();
            boolean aboutIsThis = shown != null && BrowseActivity.contentIdOf(shown.mediaId).equals(descriptionFor);
            filmYear = NowPlayingFrame.filmYear(y == null ? 0 : y, aboutIsThis && aboutNow != null ? aboutNow.optInt("year", 0) : 0);
            paintFilmLine();
            setLinks(null);
            lineTarget(albumLine, false);
            albumLine.setClickable(false);
            MediaItem playing = c == null ? null : c.getCurrentMediaItem();
            askDescription(playing == null ? "" : BrowseActivity.contentIdOf(playing.mediaId));
            return;
        }
        TitleLines l = TitleLines.of(book, book ? chapterName : "", name == null ? "" : name.toString(),
                album, by, y == null ? 0 : y);
        // Music: title, artist, album (year); a book: the part, the book, the author.
        placeByLine(book ? BY_UNDER_ALBUM : BY_UNDER_TITLE);
        setNameLine(l.title, false);
        show(albumLine, l.album);
        show(artistLine, l.by);
        setLinks(null);
        // A book whose part and book share a name shows no book line, but keeps its place: the
        // Starting frame reserved it, and collapsing it when the item landed moved the cover
        // and every line under it (2026-11-27, Inferno).
    }

    /** An episode's section shown now ("" for none): the block reserves its line only when there is one. */
    private String namesSection = "";

    /** The titles of what is queued (this season, as the screen or this phone has it): TitleParts' siblings. */
    private List<String> siblingTitles() {
        List<String> out = new ArrayList<>();
        MediaController c = controller;
        if (c == null) return out;
        for (int i = 0, n = Math.min(c.getMediaItemCount(), 300); i < n; i++) {
            CharSequence t = c.getMediaItemAt(i).mediaMetadata.title;
            if (t != null) out.add(t.toString());
        }
        return out;
    }

    /** The episode whose course and season lines open pages (ContextBlock), or null: a sleeve's lines look up by name. */
    private ContextBlock links;

    /**
     * The name lines as touch targets: an episode's course and episode lines when they open a page, a sleeve's
     * artist and album on this phone (lookupLine), and on a screen too when home said who or what they are. A tappable line is a 48 dp row; a plain one is its text's height.
     */
    private void setLinks(ContextBlock b) {
        // A line left from an item whose lines opened pages (shown while the next one starts) loses its mark:
        // with no block to decide its tap, a " ›" there would promise a page it cannot open.
        if (b == null && links != null) {
            for (TextView line : new TextView[] { artistLine, albumLine }) {
                String plain = ContextBlock.unmarked(line.getText());
                if (!plain.contentEquals(line.getText())) line.setText(plain);
            }
        }
        links = b;
        // An episode's context line taps up to the parent it names; its section line is words only (phone 370).
        ContextBlock.Opens up = b == null ? ContextBlock.Opens.NONE : b.contextTap();
        boolean course = b != null ? up != ContextBlock.Opens.NONE : (!remote() || !namesPeople.isEmpty()) && !TextUtils.isEmpty(artistLine.getText());
        boolean season = b == null && (!remote() || namesSource != null) && !TextUtils.isEmpty(albumLine.getText());
        lineTarget(artistLine, course);
        lineTarget(albumLine, season);
        artistLine.setContentDescription(up != ContextBlock.Opens.NONE ? b.contextLine() + ". Open " + b.opensName()
                : b == null ? GoTo.sayPeople(artistLine.getText().toString(), namesPeople.size()) : null);
        albumLine.setContentDescription(b == null ? GoTo.saySource(namesSource) : null);
    }

    private void lineTarget(TextView line, boolean tappable) {
        // Music's lines are a fixed, tight stack (phone 372): tappable at their text's height.
        int h = tappable && isVideo() ? dp(NowPlayingFrame.TARGET_DP) : 0;
        if (line.getMinHeight() != h) line.setMinHeight(h);
        line.setClickable(tappable);
    }

    /** The face whose detail size the album line has (a film's year and length are meta, 13 sp). */
    private NowPlayingFrame.Face detailFace;

    /**
     * The face now: the names' face once they are drawn, else the queue item's own (its text kind and length,
     * phone 374: the first draw called a poem music and then moved when the names arrived).
     */
    private NowPlayingFrame.Face faceNow() {
        return detailFace != null ? detailFace : NowPlayingFrame.face(isVideo(), false, longForm());
    }

    private void styleDetail(NowPlayingFrame.Face face) {
        if (face != detailFace && theme != null) {
            detailFace = face;
            styleFaceLines(face);
        }
        reserveBlock(face);
    }

    /**
     * The lines around the title for a face. An episode (phone 370): the context line 14 sp muted on one line, the
     * section 12 sp caps in the accent (the owner's call over the muted-only rule). Elsewhere the by-line 15 sp
     * muted and the detail line at its face's size.
     */
    private void styleFaceLines(NowPlayingFrame.Face face) {
        if (theme == null) return;
        boolean episode = face == NowPlayingFrame.Face.EPISODE;
        if (face == NowPlayingFrame.Face.MUSIC || face == NowPlayingFrame.Face.SPOKEN) {
            // Music (phone 371): the context 14 sp muted on one line, the work 12 sp caps accent, the artist 16 sp.
            npStyle(albumLine, NowPlayingFrame.CONTEXT_SP, theme.inkMuted, false);
            albumLine.setAllCaps(false);
            albumLine.setLetterSpacing(0f);
            albumLine.setSingleLine(true);
            albumLine.setEllipsize(TextUtils.TruncateAt.END);
            npStyle(artistLine, NowPlayingFrame.ARTIST_SP, theme.inkMuted, false);
            artistLine.setSingleLine(true);
            artistLine.setEllipsize(TextUtils.TruncateAt.END);
            styleWork();
            return;
        }
        styleWork();
        npStyle(artistLine, episode ? NowPlayingFrame.CONTEXT_SP : NowPlayingFrame.SECONDARY_SP, theme.inkMuted, false);
        artistLine.setSingleLine(episode);
        artistLine.setEllipsize(episode ? TextUtils.TruncateAt.END : null);
        if (episode) {
            npStyle(albumLine, NowPlayingFrame.SECTION_SP, theme.primary, true);
            albumLine.setAllCaps(true);
            albumLine.setLetterSpacing(0.06f);
            albumLine.setSingleLine(true);
            albumLine.setEllipsize(TextUtils.TruncateAt.END);
        } else {
            npStyle(albumLine, NowPlayingFrame.detailSp(face), theme.inkMuted, false);
            albumLine.setAllCaps(false);
            albumLine.setLetterSpacing(0f);
        }
    }

    /** Music's lines centred with their fixed gaps (phone 372); every other face's start-aligned, no gaps. */
    /**
     * The audio stack (phone 374): every item without a moving picture, whatever its kind, is centred with the same
     * gaps by place (context, 4, section, 2, title, 4, person), whichever line holds which words. Video's is
     * start-aligned with no gaps.
     */
    private void alignBlock(boolean audio) {
        int g = audio ? Gravity.CENTER_HORIZONTAL | Gravity.CENTER_VERTICAL : Gravity.START | Gravity.CENTER_VERTICAL;
        int[] gaps = { 0, NowPlayingFrame.MUSIC_GAP_WORK_DP, NowPlayingFrame.MUSIC_GAP_TITLE_DP, NowPlayingFrame.MUSIC_GAP_ARTIST_DP };
        for (int i = 0; i < block.getChildCount(); i++) {
            TextView t = (TextView) block.getChildAt(i);
            if (t.getGravity() != g) t.setGravity(g);
            int a = audio ? View.TEXT_ALIGNMENT_CENTER : View.TEXT_ALIGNMENT_GRAVITY;
            if (t.getTextAlignment() != a) t.setTextAlignment(a);
            LinearLayout.LayoutParams lp = (LinearLayout.LayoutParams) t.getLayoutParams();
            int top = audio && i < gaps.length ? dp(gaps[i]) : 0;
            if (lp != null && lp.topMargin != top) { lp.topMargin = top; t.setLayoutParams(lp); }
        }
        // Audio's title keeps its two lines, the words at their top: one line or two, nothing under or over it moves.
        // With no line over the title (a songbook's song: its book is in the line under it), the box's empty second
        // line only parted the title from that line (owner, 2026-12-16); the block's foot holds the rows still.
        int titleLines = audio && albumLine != null && albumLine.getVisibility() == View.GONE ? 1 : NowPlayingFrame.titleBoxLines(audio);
        if (title.getMinLines() != titleLines) title.setMinLines(titleLines);
        if (audio && title.getGravity() != (Gravity.CENTER_HORIZONTAL | Gravity.TOP)) title.setGravity(Gravity.CENTER_HORIZONTAL | Gravity.TOP);
    }

    /** The audio kind now (NowPlayingFrame.AudioKind): from the face and home's kind; it picks slots and words only. */
    private NowPlayingFrame.AudioKind audioKindNow() {
        return NowPlayingFrame.audioKind(faceNow(), mediaNow().words().kind);
    }

    private void styleWork() {
        npStyle(workLine, NowPlayingFrame.SECTION_SP, theme.primary, true);
        workLine.setAllCaps(true);
        workLine.setLetterSpacing(0.06f);
        workLine.setSingleLine(true);
        workLine.setEllipsize(TextUtils.TruncateAt.END);
    }

    /** The block's reserved height for a face (NowPlayingFrame.blockPx): the title's most lines, a link's 48 dp. */
    private void reserveBlock(NowPlayingFrame.Face face) {
        if (block == null) return;
        boolean audio = !isVideo();
        alignBlock(audio);
        if (audio) {
            // Every audio kind (phone 374): every line's real height by place, from the first frame; a late or
            // absent line never moves anything.
            // By role, never by which view holds it or whether it is styled yet (phone 374's first draw reserved
            // 101 dp with the lines still in the old order, then 111): real TextView metrics at each role's style.
            int h = NowPlayingFrame.musicStackPx(roleLineHeight(NowPlayingFrame.CONTEXT_SP, false), roleLineHeight(NowPlayingFrame.SECTION_SP, true),
                    roleLineHeight(NowPlayingFrame.TITLE_SP, true), roleLineHeight(NowPlayingFrame.ARTIST_SP, false),
                    getResources().getDisplayMetrics().density);
            if (block.getMinimumHeight() != h) block.setMinimumHeight(h);
            return;
        }
        ContextBlock b = face == NowPlayingFrame.Face.EPISODE ? ContextBlock.of(namesSeries, namesContext, namesBy, namesMedia) : null;
        int lines = NowPlayingFrame.TITLE_LINES;
        int h = NowPlayingFrame.blockPx(face, lines, title.getLineHeight(), artistLine.getLineHeight(), dp(NowPlayingFrame.TARGET_DP),
                b != null ? b.contextTap() != ContextBlock.Opens.NONE : face == NowPlayingFrame.Face.MUSIC && !remote(),
                namesSection.isEmpty() ? 0 : (face == NowPlayingFrame.Face.MUSIC ? workLine : albumLine).getLineHeight());
        if (block.getMinimumHeight() != h) block.setMinimumHeight(h);
    }

    /** The title, set only when it changed: two lines at most with an ellipsis for every kind (phone 371). */
    private void setNameLine(CharSequence text, boolean episode) {
        if (title.getMaxLines() != NowPlayingFrame.TITLE_LINES) title.setMaxLines(NowPlayingFrame.TITLE_LINES);
        if (!TextUtils.equals(title.getText(), text)) title.setText(text);
    }

    /** The by-line row: an episode's course above the title, music's artist under it, a book's author under the book. */
    private void placeByLine(int place) {
        if (artistLine.getVisibility() == View.GONE) artistLine.setVisibility(View.INVISIBLE);
        if (byLinePlace == place) return;
        byLinePlace = place;
        ViewGroup box = (ViewGroup) artistLine.getParent();
        if (box == null) return;
        // An episode reads parent to child (phone 370): the context, the section, then the title.
        View[] order = place == BY_ABOVE ? new View[] { artistLine, albumLine, title, workLine }
                : place == BY_MUSIC ? new View[] { albumLine, workLine, title, artistLine }
                : place == BY_UNDER_TITLE ? new View[] { title, artistLine, albumLine, workLine } : new View[] { title, albumLine, artistLine, workLine };
        for (View v : order) box.removeView(v);
        for (View v : order) box.addView(v);
    }

    /**
     * "Playing from this phone" with the on-this-phone glyph before it, in the line's own muted
     * colour (an image span, so the line stays centred and shrinks to fit as before).
     */
    private CharSequence withPhoneGlyph(String line) {
        android.graphics.drawable.Drawable d = getDrawable(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_on_phone).mutate();
        int size = Math.round(status.getTextSize() * 1.1f);
        d.setBounds(0, 0, size, size);
        d.setTint(theme.inkMuted);
        android.text.SpannableStringBuilder b = new android.text.SpannableStringBuilder("\u00A0 ").append(line);
        b.setSpan(new android.text.style.ImageSpan(d, android.os.Build.VERSION.SDK_INT >= 29 ? android.text.style.DynamicDrawableSpan.ALIGN_CENTER : android.text.style.DynamicDrawableSpan.ALIGN_BASELINE), 0, 1, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return b;
    }

    /** The format (MP3 · 320 kbps · 44.1 kHz) is a technical fact: in ⋮'s details, never in the stack (phone 371). */
    private void showQuality() {
        qualityLine.setText("");
        qualityLine.setVisibility(View.GONE);
    }

    /** "All Eyez On Me (1996)", the album alone, or the year alone. */
    private static String albumLine(MediaMetadata meta) {
        String album = meta.albumTitle == null ? "" : meta.albumTitle.toString();
        Integer year = meta.releaseYear != null ? meta.releaseYear : meta.recordingYear;
        if (year == null || year <= 0) return album;
        return album.isEmpty() ? String.valueOf(year) : album + " (" + year + ")";
    }

    /**
     * Whether play/pause should read "pause": the player means to play AND holds something
     * loaded. A stopped player keeps playWhenReady, so that alone would show pause on a
     * stopped screen.
     */
    /** Asked to play and waiting on data (a video loading, a stream filling): the button is between play and pause. */
    private static boolean bufferingToPlay(Player c) {
        return c != null && c.getPlayWhenReady() && c.getPlaybackState() == Player.STATE_BUFFERING;
    }

    private static boolean active(Player c) {
        if (c == null || !c.getPlayWhenReady()) return false;
        int state = c.getPlaybackState();
        return state == Player.STATE_READY || state == Player.STATE_BUFFERING;
    }

    /** A row icon that says its state by tint: the accent when on, muted ink when off. */
    private void toggle(ImageButton b, boolean on, boolean enabled, String description) {
        b.setImageTintList(ColorStateList.valueOf(on ? theme.primary : theme.inkMuted));
        b.setContentDescription(description);
        b.setSelected(on);
        enable(b, enabled);
    }

    // ── a share's HD upgrade (ShareUpgrade): the mark, the inset, the swap ─────────

    private final ShareUpgrade upgrade = new ShareUpgrade();
    private boolean upgradeAsked;
    /** The media service is moving this phone's share to its file (SeamlessUpgrade): the mark and the inset stay until it says. */
    private boolean upgradeExpandPending;
    private boolean insetShown, insetBackdrop;
    private int insetHeight = -1;
    private LinearLayout upgradeMark;
    private TextView upgradeWords;
    private android.widget.ProgressBar upgradeBar;

    /** The "HD" mark: a small dark pill (the words and a thin bar), at the bottom-start corner of the picture's frame. */
    private void buildUpgradeMark() {
        upgradeMark = new LinearLayout(this);
        upgradeMark.setOrientation(LinearLayout.HORIZONTAL);
        upgradeMark.setGravity(Gravity.CENTER_VERTICAL);
        upgradeMark.setPadding(dp(Space.S), 0, dp(Space.S), 0);
        upgradeMark.setBackground(DaysideTheme.round(0xb3000000, dp(Space.S)));
        upgradeMark.setVisibility(View.GONE);
        upgradeMark.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
        UiTelemetry.tag(upgradeMark, "video.hd-upgrade");
        upgradeWords = new TextView(this);
        upgradeWords.setTextColor(0xffffffff);
        upgradeWords.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 12);
        upgradeWords.setTypeface(android.graphics.Typeface.create("sans-serif-condensed", android.graphics.Typeface.BOLD));
        upgradeWords.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        upgradeMark.addView(upgradeWords, new LinearLayout.LayoutParams(-2, -2));
        upgradeBar = new android.widget.ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        upgradeBar.setMax(100);
        upgradeBar.setProgressTintList(ColorStateList.valueOf(0xffffffff));
        upgradeBar.setProgressBackgroundTintList(ColorStateList.valueOf(0x66ffffff));
        upgradeBar.setIndeterminateTintList(ColorStateList.valueOf(0xffffffff));
        upgradeBar.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        LinearLayout.LayoutParams bl = new LinearLayout.LayoutParams(dp(32), dp(Space.XS));
        bl.setMarginStart(dp(Space.S));
        upgradeMark.addView(upgradeBar, bl);
        artFrame.addView(upgradeMark, new FrameLayout.LayoutParams(-2, dp(Space.L), Gravity.BOTTOM | Gravity.START));
    }

    /**
     * Follows the share the player holds while its HD file downloads: asks its job every few seconds, shows the mark,
     * insets this phone's own picture, reloads it on the file when ready (the swap) and lets the frame grow back. Every
     * tick; one question at a time; nothing is sent to a screen.
     */
    private void updateUpgrade(MediaController c) {
        if (upgradeMark == null) return;
        long now = SystemClock.elapsedRealtime();
        MediaItem cur = c == null || !c.isConnected() || c.getMediaItemCount() == 0 ? null : c.getCurrentMediaItem();
        // While starting, nothing provisional is on screen yet: the Starting frame has the share.
        ShareRef ref = cur == null || starting != null ? null : shareOf(cur);
        onUpgrade(upgrade.watch(ref, !remote(), now), now);
        // Mirroring a screen: the mark is what the screen's session says it shows (currentItem.share.upgrade).
        if (remote()) onUpgrade(upgrade.onScreen(ref, now), now);
        if (!upgradeAsked && io != null && upgrade.mayAsk(now)) {
            final ShareRef r = upgrade.ref();
            final String key = upgrade.key();
            final String id = r.statusId();
            final int index = r.playlist() ? r.index : -1;
            final String held = r.playlist() ? r.playlistId + ":" + r.index : "";
            final String shown = r.playlist() && cur != null && !cur.mediaId.startsWith("share:") && !isRequest(cur.mediaId) ? cur.mediaId : "";
            upgradeAsked = true;
            io.execute(() -> {
                JSONObject reply = null;
                try { reply = new JSONObject(media.shareStatus(id, held, index, shown, 6000)); } catch (Exception unreachable) { /* asked again in a while */ }
                final JSONObject answer = reply;
                main.post(() -> {
                    upgradeAsked = false;
                    ShareUnavailable.note(answer);
                    long at = SystemClock.elapsedRealtime();
                    if (key.equals(upgrade.key())) onUpgrade(upgrade.onReply(answer, at), at);
                    drawUpgrade();
                });
            });
        }
        drawUpgrade();
    }

    private void onUpgrade(ShareUpgrade.Event e, long now) {
        switch (e) {
            case SHOWN:
                note("share.upgrade.shown", "item", upgrade.key(), "percent", upgrade.percent(), "inset", upgrade.inset());
                break;
            case SWAP:
                swapShareToFile(now);
                break;
            case CLEARED:
                upgradeExpandPending = false;
                note("share.upgrade.cleared", "item", upgrade.key(), "reason", upgrade.clearReason(), "shownMs", upgrade.shownForMs());
                break;
            default:
                break;
        }
    }

    /**
     * The share's file is ready while this phone plays the stream: the media service moves to it seamlessly
     * (SeamlessUpgrade: the file prepared in a second, muted player while the stream plays on, then the picture and the
     * sound handed over at the same place, with no new item, no stall and no spinner). A paused share stays paused. The
     * frame grows back as the file takes over; a file not ready in time leaves the stream and the mark, and the swap is
     * tried again later.
     */
    private void swapShareToFile(long now) {
        MediaController c = controller;
        MediaItem cur = c == null || !c.isConnected() || c.getMediaItemCount() == 0 ? null : c.getCurrentMediaItem();
        ShareRef ref = shareOf(cur);
        if (remote() || cur == null || ref == null || ref.playlist() || isRequest(cur.mediaId)) {
            note("share.upgrade.swap-skipped", "item", upgrade.key(), "why", cur == null ? "no-item" : "not-a-share");
            onUpgrade(upgrade.swapped(now), now);
            return;
        }
        final String key = upgrade.key();
        upgradeExpandPending = true;
        DaysideMediaService.upgradeShare(cur.mediaId, outcome -> {
            long at = SystemClock.elapsedRealtime();
            upgradeExpandPending = false;
            if (!key.equals(upgrade.key())) return;
            if (outcome.ok) {
                note("share.upgrade.swap", "item", key, "how", outcome.how, "gapMs", outcome.gapMs, "jumpMs", outcome.jumpMs,
                        "positionMs", outcome.positionMs, "paused", outcome.paused, "preparedMs", outcome.waitedMs);
                onUpgrade(upgrade.swapped(at), at);
            } else {
                note("share.upgrade.swap-skipped", "item", key, "why", outcome.why, "retryMs", ShareUpgrade.RETRY_MS, "waitedMs", outcome.waitedMs);
                upgrade.swapFailed(at);
            }
            drawUpgrade();
        });
    }

    /** The mark's words and bar, its place, and the picture's inset (this phone only), as the upgrade stands. */
    private void drawUpgrade() {
        if (upgradeMark == null) return;
        // Through the swap's reload the player briefly holds a request, not a video: the mark and the inset stay.
        // Under the error overlay the mark is not drawn (the swap still comes, and plays the file).
        // The small window is the picture alone: no mark, no inset there.
        boolean show = upgrade.showing() && (isVideo() || upgradeExpandPending) && videoError.getVisibility() != View.VISIBLE
                && !(inPip || isInPictureInPictureModeSafe());
        if (show) {
            String words = upgrade.words();
            if (!words.contentEquals(upgradeWords.getText())) upgradeWords.setText(words);
            int p = upgrade.percent();
            upgradeBar.setIndeterminate(p < 0);
            if (p >= 0) upgradeBar.setProgress(p);
            upgradeMark.setContentDescription(upgrade.description());
        }
        if (show != (upgradeMark.getVisibility() == View.VISIBLE)) {
            upgradeMark.animate().cancel();
            if (show) {
                upgradeMark.setAlpha(0f);
                upgradeMark.setVisibility(View.VISIBLE);
                upgradeMark.animate().alpha(1f).setDuration(Motion.SHORT_MS).start();
            } else {
                upgradeMark.animate().alpha(0f).setDuration(UpgradeInset.EXPAND_MS)
                        .withEndAction(() -> { upgradeMark.setVisibility(View.GONE); upgradeMark.setAlpha(1f); }).start();
            }
        }
        boolean inset = show && upgrade.inset() && !remote();
        int h = videoSurface.getHeight(), w = videoSurface.getWidth();
        if (inset != insetShown) {
            insetShown = inset;
            insetHeight = h;
            videoSurface.animate().cancel();
            videoSurface.animate().scaleX(inset ? UpgradeInset.SCALE : 1f).scaleY(inset ? UpgradeInset.SCALE : 1f)
                    .translationY(UpgradeInset.translationY(h, inset))
                    .setDuration(inset ? Motion.MOVE_MS : UpgradeInset.EXPAND_MS).setInterpolator(Motion.standard()).start();
        } else if (inset && h != insetHeight) {
            // The window changed under an inset picture (a rotation, fullscreen): the same inset in the new frame.
            insetHeight = h;
            videoSurface.setScaleX(UpgradeInset.SCALE);
            videoSurface.setScaleY(UpgradeInset.SCALE);
            videoSurface.setTranslationY(UpgradeInset.translationY(h, true));
        }
        // On dark behind the inset picture (fullscreen is black already); a layout pass may clear it, so it is checked each time.
        if (inset && (!insetBackdrop || artFrame.getBackground() == null)) {
            insetBackdrop = true;
            artFrame.setBackgroundColor(0xff000000);
        } else if (!inset && insetBackdrop) {
            insetBackdrop = false;
            artFrame.setBackground(null);
        }
        // The mark in the margin under the inset picture; over the corner of a screen's poster otherwise.
        ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) upgradeMark.getLayoutParams();
        int start = inset ? Math.max(dp(Space.XS), UpgradeInset.sideMargin(w)) : dp(Space.S);
        int bottom = inset ? Math.max(dp(2), (UpgradeInset.bottomMargin(h) - dp(Space.L)) / 2) : dp(Space.S);
        if (lp.getMarginStart() != start || lp.bottomMargin != bottom) {
            lp.setMarginStart(start);
            lp.bottomMargin = bottom;
            upgradeMark.setLayoutParams(lp);
        }
    }

    /** The display-only frame for a playlist item that is not playing yet (ItemStartingFrame): it only reads, never sends. */
    private final ItemStartingFrame itemFrame = new ItemStartingFrame();
    private boolean itemAsked;
    private long itemAskedAt;

    /**
     * The share the player's current item carries: a screen's item names it in its metadata (ScreenPlayer, from
     * {@code currentItem.share}); an item under a legacy id ("share:<job>", "share:pl-<id>:<i>") in its id. Null for none.
     */
    static ShareRef shareOf(MediaItem item) {
        if (item == null) return null;
        android.os.Bundle x = item.mediaMetadata.extras;
        if (x != null) {
            ShareRef s = ShareRef.of(x.getString(ShareRef.EXTRA_JOB), x.getString(ShareRef.EXTRA_PLAYLIST), x.getInt(ShareRef.EXTRA_INDEX, -1));
            if (s != null) return s.withUpgrade(x.getBoolean(ShareRef.EXTRA_UPGRADE, false), x.getFloat(ShareRef.EXTRA_UPGRADE_PROGRESS, -1f));
        }
        return ShareRef.ofLegacy(item.mediaId);
    }

    /** The share the controller's current item carries (shareOf), or null. Main thread. */
    private ShareRef heldShare() {
        MediaController c = controller;
        MediaItem item = c == null || !c.isConnected() || c.getMediaItemCount() == 0 ? null : c.getCurrentMediaItem();
        return shareOf(item);
    }

    private void updateItemFrame(MediaController c) {
        if (c == null || c.getMediaItemCount() == 0 || c.getCurrentMediaItem() == null) { itemFrame.onPlayer(null, false, false, 0); return; }
        boolean was = itemFrame.active();
        MediaItem current = c.getCurrentMediaItem();
        ShareRef held = shareOf(current);
        // A screen's playlist item is the video's own id with its share as metadata; an older one shows a legacy id.
        String shown = held != null && held.playlist() && !current.mediaId.startsWith("share:")
                ? current.mediaId : ItemStartingFrame.contentIdOf(current.mediaId);
        boolean active = itemFrame.onPlayer(shown, held, c.isPlaying(),
                c.getPlaybackState() == Player.STATE_BUFFERING, Math.max(0, c.getCurrentPosition()));
        if (!active) { itemAsked = false; return; }
        long now = SystemClock.elapsedRealtime();
        // Ask for the item's job about once a second, one question at a time; nothing is sent to the player or the screen.
        if (!itemAsked && io != null && now - itemAskedAt >= 1000 && itemFrame.mayAsk(now)) {
            itemAsked = true;
            itemAskedAt = now;
            final String playlist = itemFrame.pollPlaylist(), heldId = itemFrame.heldContentId(), shownId = itemFrame.shownContentId();
            final int heldIndex = itemFrame.heldIndex();
            io.execute(() -> {
                JSONObject reply = null;
                try { reply = new JSONObject(media.shareStatus(playlist, heldId, heldIndex, shownId, 6000)); } catch (Exception unreachable) { /* the frame keeps its words */ }
                final JSONObject answer = reply;
                main.post(() -> {
                    itemAsked = false;
                    ShareUnavailable.note(answer);
                    if (heldId.equals(itemFrame.heldContentId())) itemFrame.onReply(answer, SystemClock.elapsedRealtime());
                });
            });
        }
        String words = itemFrame.words(remote() ? targetName : "this phone");
        if (!words.isEmpty()) {
            status.setText(words);
            status.setContentDescription(words);
            status.setVisibility(View.VISIBLE);
        }
        wave.setFraction(itemFrame.fraction(), "");
        if (!was) note("player.item-starting", "held", itemFrame.heldContentId());
    }

    private void tickPosition() {
        main.removeCallbacks(ticker);
        updateItemFrame(controller);
        updateUpgrade(controller);
        if (!FullscreenPill.withoutClock(VideoHeal.notice()).equals(lastHealNotice)) renderVideoStage();
        MediaController c = controller;
        // Landing is the render's job, on the next frame: only when it would land (a share still waiting on its landing
        // intent keeps the Starting frame and the 200 ms tick below, never a render per tick).
        if (moveHolds()) {
            MoveState m = move;
            // The target answered the hand-off (or the clock ran out): the render's move check acts on it.
            if (m.untilTimeout() == 0 && m.moving()) { renderLoop.postRender(); return; }
            checkLateStart(m);
            // The place the phone already had, held still (the target has not started it yet).
            long d = m.durationMs, at = d > 0 ? Math.min(m.startMs, d) : m.startMs;
            wave.setEnabled(false);
            wave.setDurationMs(d);
            wave.setFraction(d > 0 ? at / (float) d : 0f, clock(at) + (d > 0 ? " of " + clock(d) : ""));
            showTimes(PlayTimes.of(at, d, 1f));
            main.postDelayed(ticker, 200);
            return;
        }
        if (starting != null && c != null && c.getMediaItemCount() > 0 && startedNow(c, c.getMediaMetadata())
                && screenShareMayLand(c, SystemClock.elapsedRealtime())) { renderLoop.postRender(); return; }
        if (starting != null) {
            // Nothing of the old item's time shows under the new title.
            wave.setEnabled(false);
            // A share's bar follows the job's fetch (the screen's intro shows the same fraction).
            wave.setFraction(starting.isShare() && share != null ? share.fraction() : 0f, "");
            elapsed.setText("");
            remaining.setText("");
            main.postDelayed(ticker, 200);
            return;
        }
        if (c == null && frame != null) {
            // The first frame's place: carried forward while it is the mini player's live entry.
            long now = SystemClock.elapsedRealtime();
            float f = frame.fractionAt(now);
            long at = frame.positionAt(now), d = frame.entry.durationMs;
            wave.setEnabled(false);
            wave.setDurationMs(d > 0 ? d : 0);
            wave.setFraction(Math.max(0f, f), at < 0 ? PlayTimes.of(at, d, 1f).spoken() : clock(at) + (d > 0 ? " of " + clock(d) : ""));
            showTimes(PlayTimes.of(at, d, 1f));
            if (frame.why == FirstFrame.Why.CONNECTING && frame.entry.playing) main.postDelayed(ticker, 200);
            return;
        }
        // A sleep timer's line counts down with the clock, not only when the player says something.
        if (statusIsSleep) {
            String sleep = SleepTimer.describeNow();
            if (sleep.isEmpty()) renderLoop.postRender();
            else if (!sleep.contentEquals(status.getText())) { status.setText(sleep); status.setContentDescription(sleep); }
        }
        long duration = c == null ? C.TIME_UNSET : NodeItems.lengthMs(c.getCurrentMediaItem(), c.getDuration());
        boolean known = duration != C.TIME_UNSET && duration > 0;
        boolean any = c != null && c.getMediaItemCount() > 0;
        String item = any && c.getCurrentMediaItem() != null ? c.getCurrentMediaItem().mediaId : "";
        if (!item.equals(clockItem)) { resetPosition(); clockItem = item; }
        long now = SystemClock.elapsedRealtime();
        boolean compare = c != null && remote() && clock.known();
        long estimate = compare ? clock.at(now) : 0;
        if (c != null) clock.report(Math.max(0, c.getCurrentPosition()), c.isPlaying(), now);
        long position = clock.at(now);
        measureDrift(compare, estimate, c, position, now);
        // A seek on this phone holds its place until the stream has caught up (an HLS seek may briefly report the old place).
        if (!remote() && c != null) {
            localSeek.report(Math.max(0, c.getCurrentPosition()), now, c.getPlaybackState() == Player.STATE_BUFFERING, false, "");
            if (localSeek.isOpen()) position = localSeek.intent();
        }
        if (known) position = Math.min(position, duration);
        // A screen that has not said where it is: a dash, never 0:00 counting on. The bar takes no press until it has.
        boolean placed = !any || !NodeItems.placeUnread(c.getCurrentMediaItem());
        wave.setEnabled(known && can(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM));
        wave.setDurationMs(known ? duration : 0);
        wave.setVisibility(any ? View.VISIBLE : View.INVISIBLE);
        if (!wave.scrubbing()) {
            wave.setFraction(known && placed ? position / (float) duration : 0f, !placed ? PlayTimes.of(-1, 0, 1f).spoken()
                    : clock(position) + (known ? " of " + clock(duration) : ""));
            if (!any) { elapsed.setText(""); remaining.setText(""); }
            else if (!placed) showTimes(PlayTimes.of(-1, known ? duration : 0, 1f));
            else if (!known) showTimes(PlayTimes.of(position, 0, 1f));
            else setTimes(position, duration, actualRate());
        }
        if (stage == Stage.LYRICS) lyricsView.setPosition(position);
        // The text's mark from the same clock (it never waits for a player report); paused, it stays put.
        textStage.tick(item, position, known ? duration : 0, c != null && c.isPlaying(), stage == Stage.TEXT, now);
        if (searchBlock >= 0) playSearchBlock();
        // The pause moment the reading's screen-on minute counts from; the minute runs out on a paused tick (1 s).
        boolean playingNow = active(c);
        pausedAtMs = ReadingLifecycle.pausedAt(wasPlaying, playingNow, pausedAtMs, now);
        wasPlaying = playingNow;
        updateKeepScreenOn();
        if (stage == Stage.TEXT) textStage.transport().setProgress(placed ? position : 0, known ? duration : 0, !any ? "" : placed ? clock(position) : PlayTimes.NO_PLACE,
                any && known && placed ? timeDisplay.right(position, duration, c.getPlaybackParameters().speed) : "");
        renderChapters(placed ? position : -1, known ? duration : 0, c == null ? 1f : c.getPlaybackParameters().speed);
        renderStrip(placed ? position : 0, known ? duration : 0);
        if (c != null && c.isPlaying()) main.postDelayed(ticker, stage == Stage.LYRICS || stage == Stage.TEXT ? 100 : 200);
        else if (c != null) main.postDelayed(ticker, 1000);
    }

    // ── the track's waveform, quality and lyrics ─────────────────────────────

    /**
     * The track's waveform and quality, its chapters and its lyrics: asked at the same time
     * (one after another, a song waited on a chapters call it never needed), each dropped
     * before it is sent when the track has changed meanwhile. A song under 20 minutes is not
     * asked for chapters. The lyrics stage stays up across a track change, saying it is
     * loading, and goes back to the cover only when the new track has none.
     */
    private void loadDetail(MediaItem item) {
        String id = item == null ? "" : item.mediaId;
        if (id == null || id.indexOf(':') <= 0 || isRequest(id)) id = "";
        if (id.equals(detailFor)) return;
        // The queue moved on (an item was here and no start was tapped: a start clears detailFor), or an item opened.
        final boolean advance = !detailFor.isEmpty();
        final String before = detailFor;
        detailFor = id;
        detailWant = id;
        // A text item has its text in lyrics' place: its lyrics are never asked for.
        final String textKind = id.isEmpty() ? "" : NodeItems.textKind(item);
        // Between items (phone 374): the bar keeps its frame and the last peaks, dimmed, at the start; one swap
        // when this item's peaks land (WaveformBar.hold). Never a flat line and back on every skip.
        wave.hold();
        quality = "";
        showQuality();
        lyrics = TrackDetail.Lyrics.NONE;
        // A video has no waveform, quality line, lyrics or (yet) chapters: none of them is asked for.
        final boolean startingVideo = starting != null && starting.video;
        final boolean asksDetail = Chrome.asksDetail(kind(), startingVideo);
        final boolean asksChapters = Chrome.asksChapters(kind(), startingVideo);
        lyricsLoading = !id.isEmpty() && asksDetail && textKind.isEmpty();
        if (lyricsLoading && stage == Stage.LYRICS) lyricsView.setLoading("Loading lyrics…");
        else lyricsView.setLyrics(lyrics);
        chapters = Chapters.NONE;
        chaptersPending = false;
        listedChapter = -1;
        // A text item's stage and its text (spec 5.6 to 5.8): asked now, with the rest, only on an open or a change.
        final boolean fromTextStage = advance && stage == Stage.TEXT;
        long startAt = !id.isEmpty() && id.equals(landedId) ? landedAtMs : -1;
        landedId = null;
        landedAtMs = -1;
        // When home heard that place (the payload's lastPlayedAt): text.resume's hours away.
        textStage.open(id, textKind, SystemClock.elapsedRealtime(), startAt, startAt >= 0 ? NodeItems.lastPlayedAtMs(item) : 0);
        if (!id.isEmpty()) openTextStage(textKind, advance);
        RetainedText held = retainedText;
        retainedText = null;
        if (held != null && held.id.equals(id) && !textKind.isEmpty()) {
            // The same item across a recreate of this screen: its text again from memory, at the same place.
            if (textStage.adopt(id, held.model, held.from, SystemClock.elapsedRealtime()) != null) {
                if (held.held) textStage.reading().holdAgain();
                if (held.place != null) textStage.reading().restore(held.place);
            }
            Log.i(TAG, "now playing detail: text held across a recreate");
        } else if (TextStage.Rules.asks(id, before, textKind)) askText(id, fromTextStage);
        if (id.isEmpty()) { wave.setSamples(null); return; }
        final String forId = id;
        final long started = SystemClock.elapsedRealtime();
        MediaController mc0 = controller;
        long knownMs = NodeItems.durationMs(item, mc0 == null ? C.TIME_UNSET : NodeItems.lengthMs(item, mc0.getDuration()));
        boolean askChapters = asksChapters && !(knownMs > 0 && knownMs < FirstTap.LONG_MS);
        chaptersPending = askChapters && asksDetail;
        if (!asksDetail) { wave.setSamples(null); return; }
        // A talk has no waveform asked (its stage is the picture or the text; DetailWarm skips it too).
        if (!Chrome.asksLevels(kind(), startingVideo, NodeItems.hasPicture(item), textKind)) wave.setSamples(null);
        else detail(forId, () -> {
            final boolean[] cached = { false };
            JSONObject levels = ask(() -> cachedAnswer(media.trackLevels(forId, WAVE_SAMPLES, 8000), cached));
            main.post(() -> {
                if (!forId.equals(detailFor)) return;
                wave.setSamples(TrackDetail.samples(levels));
                quality = TrackDetail.quality(levels);
                showQuality();
                // "(cached)": the preloader asked ahead and the payload answered from memory (DetailCache).
                Log.i(TAG, "now playing detail: waveform in " + (SystemClock.elapsedRealtime() - started) + " ms"
                        + (cached[0] ? " (cached)" : ""));
            });
        });
        // A long item's chapters (spec: ops:docs/superpowers/specs/2026-11-26-phone-audiobook-chapters.md).
        if (askChapters) detail(forId, () -> {
            JSONObject marks = ask(() -> media.trackChapters(forId, 10000));
            main.post(() -> {
                if (!forId.equals(detailFor)) return;
                chaptersPending = false;
                MediaController mc = controller;
                long fileMs = mc == null || mc.getDuration() == C.TIME_UNSET ? 0 : mc.getDuration();
                chapters = marks == null ? Chapters.NONE : Chapters.parse(marks, fileMs);
                if (chapters.isEmpty()) { render(); return; }
                JSONObject body = marks.optJSONObject("chapters");
                note("player.chapters", "count", chapters.count(), "provider", body == null ? "" : body.optString("provider"));
                Log.i(TAG, "now playing detail: " + chapters.count() + " chapters");
                if (stage == Stage.QUEUE) fillQueue();
                render();
                tickPosition();
            });
        });
        if (textKind.isEmpty()) detail(forId, () -> {
            final boolean[] cached = { false };
            JSONObject words = ask(() -> cachedAnswer(media.trackLyrics(forId, 10000), cached));
            main.post(() -> {
                if (!forId.equals(detailFor)) return;
                lyrics = TrackDetail.lyrics(words);
                lyricsLoading = false;
                lyricsView.setLyrics(lyrics);
                Log.i(TAG, "now playing detail: lyrics " + (lyrics.isEmpty() ? "none" : lyrics.synced ? "synced" : "plain")
                        + " in " + (SystemClock.elapsedRealtime() - started) + " ms" + (cached[0] ? " (cached)" : ""));
                note("player.detail", "lyrics", lyrics.isEmpty() ? "none" : lyrics.synced ? "synced" : "plain",
                        "chapters", askChapters, "ms", SystemClock.elapsedRealtime() - started, "cached", cached[0]);
                render();
            });
        });
    }

    /** The stage a text item opens on (TextStage.Rules.opening); only ever from the cover to the text, or back. */
    private void openTextStage(String textKind, boolean advance) {
        String saved = textKind.isEmpty() ? null : getSharedPreferences(TextPrefs.PREFS, MODE_PRIVATE).getString(TextPrefs.stageKey(textKind), null);
        boolean reopen = reopenText;
        reopenText = false;
        TextStage.Open open = reopen ? TextStage.Rules.reopening(textKind, saved, true) : TextStage.Rules.opening(textKind, saved, advance);
        // A talk opens in Watch and read or Read (spec 7.2); the next talk of a queue keeps the mode that is up.
        if (TalkStage.TALK.equals(textKind) && (reopen || !advance)) {
            MediaController c = controller;
            MediaItem item = c == null ? null : c.getCurrentMediaItem();
            talkMode = TextStage.Rules.talkOpening(saved, item != null && fromPhone(item), remote());
        }
        switch (open) {
            case TEXT:
                if (stage == Stage.ART) setStage(Stage.TEXT);
                break;
            case COVER:
                if (stage == Stage.TEXT) setStage(Stage.ART);
                break;
            default:
                break;
        }
    }

    /** {@code fromTextStage}: the text stage was up from the previous item (none then says so once). */
    private boolean textFromTextStage;

    /**
     * A verse or paragraph found by search (Starting.EXTRA_BLOCK, spec 10.3): the block the text
     * opens at and plays from once the text of {@link #searchBlockFor} is there; -1 for none.
     * Taken once; a text that does not come drops it.
     */
    private int searchBlock = -1;
    private String searchBlockFor = "";
    /** Armed: the search hit's text is up, so the block plays once its start is known (TextStage.Rules.searchBlockStep). */
    private boolean searchBlockShown;
    /** The search hit's item has been up since the tap: another item after it drops the block. */
    private boolean searchBlockSeen;

    /** Asks for {@code forId}'s text (track-text); the answer is TextStage's. Never on a rotation or a stage switch. */
    private void askText(String forId, boolean fromTextStage) {
        textFromTextStage = fromTextStage;
        final long opened = SystemClock.elapsedRealtime();
        detail(forId, () -> {
            TextStage.Answer answer;
            long parseMs = 0;
            try {
                String reply = media.trackText(forId, 10_000);
                long t0 = SystemClock.elapsedRealtime();
                answer = TextStage.Rules.read(reply);
                parseMs = SystemClock.elapsedRealtime() - t0;
            } catch (Exception unavailable) {
                answer = TextStage.Answer.failed(TextStage.Rules.failWhy(unavailable));
            }
            final TextStage.Answer a = answer;
            final long parsed = parseMs;
            main.post(() -> onTextAnswer(forId, a, parsed, opened));
        });
    }

    private void onTextAnswer(String forId, TextStage.Answer a, long parseMs, long opened) {
        if (!forId.equals(detailFor) || isFinishing()) return;
        long now = SystemClock.elapsedRealtime();
        TextStage.Show show = textStage.onAnswer(forId, a, textFromTextStage, parseMs, now);
        if (show == null) return;
        String word = textStage.detailWord();
        Log.i(TAG, "now playing detail: text " + word);
        note("player.detail", "text", word, "ms", now - opened);
        if (show == TextStage.Show.COVER || show == TextStage.Show.COVER_WITH_SNACK) {
            if (stage == Stage.TEXT) {
                setStage(Stage.ART);
                if (show == TextStage.Show.COVER_WITH_SNACK) snack(TextWords.NONE);
            }
        }
        // A queued anchor home refused: TextStage dropped this phone's anchors for the item; the timing is home's again.
        if (a.anchorRefused && show == TextStage.Show.TEXT) snack(TextWords.ANCHOR_REFUSED);
        render();
        openAtSearchBlock(forId, show);
    }

    /** The search hit's item has its text (or has none: the block is dropped). */
    private void openAtSearchBlock(String forId, TextStage.Show show) {
        if (searchBlock < 0 || !TextIds.leafCanonical(forId).equals(searchBlockFor)) return;
        if (show != TextStage.Show.TEXT) { searchBlock = -1; return; }
        searchBlockShown = true;
        playSearchBlock();
    }

    /**
     * The search hit's block, once its item's text is up and the blocks' starts are known (they
     * need the item's duration): played from its start, washed in the accent, with the seek
     * snackbar whose Undo goes back to where the item started (spec 10.3). Once.
     */
    private void playSearchBlock() {
        if (searchBlock < 0) return;
        String now = textStage.id().isEmpty() ? "" : TextIds.leafCanonical(textStage.id());
        if (!now.isEmpty() && now.equals(searchBlockFor)) searchBlockSeen = true;
        switch (TextStage.Rules.searchBlockStep(searchBlockShown, searchBlockSeen, now, searchBlockFor, textStage.starts() != null, starting != null)) {
            case DROP:
                searchBlock = -1;
                searchBlockShown = searchBlockSeen = false;
                return;
            case PLAY: {
                int block = searchBlock;
                searchBlock = -1;
                searchBlockShown = searchBlockSeen = false;
                if (playFromBlock(block)) textStage.reading().wash(block);
                return;
            }
            default:
                return;
        }
    }

    // ── touch on the text (spec 5.4, 4.4) ─────────────────────────────────────

    /**
     * A tap on a timed block (or Play from here): plays from its start, on this phone or the
     * screen (an absolute seek, P16), with a tick. Nothing is said: the text shows where it plays.
     */
    private boolean playFromBlock(int block) {
        MediaController c = controller;
        TextModel m = textStage.model();
        long to = TextStage.Rules.seekTarget(textStage.starts(), block);
        String words = TextStage.Rules.seekWords(m, block, textStage.hasLocalAnchors());
        if (c == null || m == null || to < 0 || words == null || !can(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)) return false;
        final String item = textStage.id();
        final String kind = textStage.kind();
        final String timing = textStage.timingWord();
        final int pct = TextStage.Rules.blockPct(block, m.blocks.size());
        final String where = TextStage.Rules.seekTargetWord(remote());
        seekText(c, to);
        textStage.reading().performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
        note("text.seek", "kind", kind, "timing", timing, "blockPct", pct, "target", where, "undone", false);
        Log.i(TAG, "text seek block " + block + " (" + pct + "%) on " + where);
        return true;
    }

    /** A seek from the text: held on this phone until the stream catches up, and the text follows again. */
    private void seekText(MediaController c, long ms) {
        if (!remote()) localSeek.ask(ms);
        c.seekTo(ms);
        resetPosition();
        textStage.follow("seek");
        tickPosition();
    }

    /** Press and hold on a timed block: a sheet titled with its name (spec 5.4). */
    private void blockSheet(int block) {
        TextModel m = textStage.model();
        String title = m == null ? null : m.sheetTitle(block);
        if (title == null || TextStage.Rules.seekTarget(textStage.starts(), block) < 0) return;
        dev.daysidestation.dayside.shellkit.ItemSheet.of(this, "NowPlaying")
                .heading(title, null)
                .row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_play, TextWords.PLAY_FROM_HERE, () -> playFromBlock(block))
                .row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_flag, TextWords.READING_IS_HERE, () -> readingHere(block))
                .row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_copy, TextWords.COPY, () -> copyBlock(block))
                .show();
    }

    /** Copy: the block's words and where they are from, to the clipboard. */
    private void copyBlock(int block) {
        TextModel m = textStage.model();
        String text = m == null ? null : m.copyText(block);
        android.content.ClipboardManager clip = (android.content.ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        if (text == null || text.isEmpty() || clip == null) { snack(TextWords.COPY_FAILED); return; }
        String label = m.sheetTitle(block);
        try {
            clip.setPrimaryClip(android.content.ClipData.newPlainText(label == null ? TextWords.COPY : label, text));
        } catch (SecurityException denied) {
            Log.w(TAG, "text copy: the clipboard refused (" + denied.getClass().getSimpleName() + ")");
            snack(TextWords.COPY_FAILED);
            return;
        }
        // Android 13 and later confirm a copy themselves.
        if (android.os.Build.VERSION.SDK_INT < 33) snack(TextWords.COPIED);
        note("text.copy", "kind", textStage.kind());
    }

    /**
     * The reading is here (spec 4.4): the anchor applies here at once (the mark moves now), then
     * is posted on the worker. An anchor out of order with the known ones is refused here and
     * never posted. Home's answer decides the words, and a refusal takes the anchor back.
     */
    private void readingHere(int block) {
        TextStage.Made made = textStage.makeAnchor(block);
        if (made == null) return;
        if (!made.accepted) {
            snack(TextWords.ANCHOR_REFUSED);
            note("text.anchor.result", "result", "refused", "why", "order", "local", true);
            Log.i(TAG, "text anchor block " + block + " refused here (out of order)");
            return;
        }
        Log.i(TAG, "text anchor block " + block + " delta " + made.deltaMs);
        Runnable post = () -> {
            TextStage.AnchorReply r;
            try {
                r = TextStage.Rules.anchorReply(media.textAnchor(made.id, made.block, made.positionMs, made.rev, 10_000));
            } catch (dev.daysidestation.dayside.api.PayloadPort.NotReadyException absent) {
                // The request never reached a payload (none attached in time, or the wait was interrupted): nothing will send it
                r = TextStage.Rules.anchorAbsent();
            } catch (Exception unanswered) {
                r = TextStage.Rules.anchorReply(null);   // the payload may still have it: it waits, never refused here
            }
            final TextStage.AnchorReply answer = r;
            main.post(() -> onAnchorReply(made, answer));
        };
        try {
            anchorIo.execute(post);
        } catch (java.util.concurrent.RejectedExecutionException closing) {
            Thread t = new Thread(post, "Dayside-nowplaying-anchor");
            t.setDaemon(true);
            t.start();
        }
    }

    private void onAnchorReply(TextStage.Made made, TextStage.AnchorReply r) {
        textStage.onAnchorReply(made, r);
        note("text.anchor", "kind", made.kind, "deltaMs", made.deltaMs, "sent", r.sent());
        if (r.kind == TextStage.AnchorReply.Kind.NOW) note("text.anchor.result", "result", "ok");
        else if (r.kind == TextStage.AnchorReply.Kind.REFUSED) note("text.anchor.result", "result", "refused", "why", r.why);
        Log.i(TAG, "text anchor block " + made.block + " " + r.kind.name().toLowerCase(java.util.Locale.ROOT) + (r.why.isEmpty() ? "" : " (" + r.why + ")"));
        if (!isFinishing() && r.words() != null) snack(r.words());
    }

    /** The ids of an asked pull (EXTRA_PULL), "" for none, and when it was asked (elapsed ms). */
    private String pullIds = "";
    private long pullAskedAt;

    /** A Continue row's Resume on this phone: the pull waits for the screen's session (pullIfAsked). */
    private void takePullAsked(Intent intent) {
        String ids = intent == null ? null : intent.getStringExtra(EXTRA_PULL);
        if (ids == null || ids.isEmpty()) return;
        intent.removeExtra(EXTRA_PULL);
        if (!remote()) return;
        pullIds = ids;
        pullAskedAt = SystemClock.elapsedRealtime();
        note("device.pull-asked", "from", target);
        main.postDelayed(this::render, PULL_WAIT_MS + 50);
    }

    /** Carries out an asked pull once the screen has the row's item; gives up after PULL_WAIT_MS. */
    private void pullIfAsked() {
        if (pullIds.isEmpty()) return;
        MediaController c = controller;
        boolean session = remote() && c != null && c.isConnected() && c.getMediaItemCount() > 0;
        if (session) {
            MediaItem own = c.getCurrentMediaItem();
            String ids = pullIds;
            pullIds = "";
            if (!NowPlayingFrame.pullMatches(ids, own == null ? "" : BrowseActivity.contentIdOf(own.mediaId))) {
                note("device.pull-other", "from", target);
                snack(targetName + " is playing something else now");
                return;
            }
            DeviceSurface.Act act = DeviceSurface.act(DeviceSurface.Picker.MOVE, target, true, LOCAL);
            if (act == DeviceSurface.Act.PULL) main.post(() -> move(act, LOCAL, "This phone", null));
            return;
        }
        if (SystemClock.elapsedRealtime() - pullAskedAt > PULL_WAIT_MS) {
            pullIds = "";
            note("device.pull-timeout", "from", target);
            snack("Couldn't bring it here from " + targetName);
        }
    }

    /** A short line over the bottom of the screen (shell-kit Snack). */
    private void snack(String words) {
        View host = findViewById(android.R.id.content);
        if (host instanceof FrameLayout && !isFinishing()) dev.daysidestation.dayside.shellkit.Snack.show((FrameLayout) host, theme, words, null, null, 4000);
    }

    /**
     * A stage the person chose ({@code how}: button, badge, cover): for a text item a switch
     * between the text and the cover is remembered for its kind (TextPrefs, stage.text.<kind>).
     */
    private void chooseStage(Stage s, String how) {
        MediaItem item = controller == null ? null : controller.getCurrentMediaItem();
        String kind = NodeItems.textKind(item);
        if (TextStage.Rules.savesChoice(how) && !kind.isEmpty() && (s == Stage.TEXT || (s == Stage.ART && stage == Stage.TEXT))) {
            getSharedPreferences(TextPrefs.PREFS, MODE_PRIVATE).edit()
                    .putString(TextPrefs.stageKey(kind), TextStage.Rules.savedWord(kind, s == Stage.TEXT, talkMode)).apply();
        }
        setStage(s);
    }

    /** One detail question on its own thread, not sent at all when its track is no longer the one shown. */
    private void detail(String forId, Runnable work) {
        try {
            detailIo.execute(() -> { if (forId.equals(detailWant)) work.run(); });
        } catch (java.util.concurrent.RejectedExecutionException closing) { /* the screen is closing */ }
    }

    private interface Call { String run() throws Exception; }

    /** {@code reply} as it came, noting in {@code flag} whether the payload answered it from memory. */
    private static String cachedAnswer(String reply, boolean[] flag) {
        try { flag[0] = new JSONObject(reply).optBoolean("cached", false); } catch (Exception unreadable) { /* not cached */ }
        return reply;
    }

    /** A payload answer, or null when it failed or had none. Missing detail is never an error on screen. */
    private static JSONObject ask(Call call) {
        try {
            JSONObject reply = new JSONObject(call.run());
            return reply.optBoolean("ok", false) && !reply.optBoolean("none", false) ? reply : null;
        } catch (Exception unavailable) {
            Log.i(TAG, "now playing detail unavailable: " + unavailable.getClass().getSimpleName());
            return null;
        }
    }

    // ── the cover ────────────────────────────────────────────────────────────

    /**
     * The picture, in its own shape, its color on the page, and a soft copy of it behind
     * everything. With none, the box says so plainly: a note for an item that has no art,
     * and the target's icon when nothing plays.
     */
    private void renderArtwork(Uri uri, boolean hasItem) {
        boolean video = hasItem && isVideo();
        // A text item with no cover shows the open book (its glyph), not a music note.
        boolean textItem = hasItem && !NodeItems.textKind(controller == null ? null : controller.getCurrentMediaItem()).isEmpty();
        String key = (uri == null ? "" : uri.toString()) + "|" + hasItem + "|" + target + "|" + video + "|" + textItem + "|" + audioOnlyHere();
        MediaShape.Shape says = homeShapeNow(hasItem);
        if (key.equals(shownArtwork)) {
            homeShape = MediaShape.held(homeShape, says, !glyphShown);
            return;
        }
        shownArtwork = key;
        homeShape = says;
        MediaItem now = controller == null ? null : controller.getCurrentMediaItem();
        resetTrim(now == null ? "" : now.mediaId);
        String url = uri == null ? "" : uri.toString();
        remoteArtWh = 0f;
        // A cover a list or the Play tab just showed is in memory: it draws in this frame (a
        // smaller copy first when that is all there is), and the full size replaces it.
        Bitmap seen = url.isEmpty() ? null : PlaylistArtwork.cachedAny(url, 900);
        if (seen != null) showArtwork(seen);
        else placeholder(!hasItem ? targetIcon(target)
                : CoverFace.forItem(video, false) == CoverFace.Face.VIDEO_GLYPH ? dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_video
                : textItem ? R.drawable.dayside_np_text
                : R.drawable.dayside_np_note);
        if (uri == null) { setAccent(CoverColor.NONE); return; }
        if (seen != null && PlaylistArtwork.cached(url, 900) == seen) return;
        artIo.execute(() -> {
            Bitmap bitmap = PlaylistArtwork.load(url, 900);
            main.post(() -> {
                if (!key.equals(shownArtwork) || bitmap == null) return;
                showArtwork(bitmap);
            });
        });
    }

    /** The cover in the box, its color on the page and its soft copy behind. Main thread. */
    private void showArtwork(Bitmap bitmap) {
        Bitmap small = Bitmap.createScaledBitmap(bitmap, 32, 32, true);
        int[] px = new int[32 * 32];
        small.getPixels(px, 0, 32, 0, 0, 32, 32);
        int accent = CoverColor.of(px);
        art.setImageTintList(null);
        glyphShown = false;
        art.setPadding(0, 0, 0, 0);
        // The box has the media's own shape (a cover square from the first draw, a video's art measured: ArtFrame)
        // and the picture fills it, cropped to it, so nothing letterboxes; no card or fill behind it (full bleed).
        boolean pictureArt = isVideo();
        // A video's still fills its box unless home gave the box another shape or the still is wider than it; a cover is
        // fitted inside its square, never cropped. What is fitted and leaves room has a blurred fill beside it (phone 371).
        float wh = bitmap.getHeight() > 0 ? bitmap.getWidth() / (float) bitmap.getHeight() : 0f;
        boolean artBox = pictureArt && (remote() || audioOnlyHere());
        if (artBox && wh > 0) {
            remoteArtWh = wh;
            homeShape = MediaShape.settled(homeShape, wh);
        }
        // Only where no moving picture shares the box: the fill lies over the video's surface.
        boolean other = artBox && (MediaShape.disagrees(homeShape, wh) || MediaShape.wider(boxArtWh(), wh));
        art.setScaleType(pictureArt && !other ? ImageView.ScaleType.CENTER_CROP : ImageView.ScaleType.FIT_CENTER);
        boolean fill = pictureArt ? other : MediaShape.fitWithFill(1f, wh);
        artFill.setImageBitmap(fill ? android.graphics.Bitmap.createScaledBitmap(bitmap, 8, 8, true) : null);
        artFill.setVisibility(fill ? View.VISIBLE : View.GONE);
        if (artBox && wh > 0) {
            artFrame.setRatio(presentation().boxRatio(boxArtWh()));
            placeLeftover();
        } else if (!artBox && (starting != null || videoStage.state() == VideoStage.State.HIDDEN)) {
            // A picture in memory is drawn before anything else shapes the box: a video's start stood in a square one.
            artFrame.setRatio(presentation().boxRatio(boxArtWh()));
        }
        // A course's still with a baked-in border: the poster drawn as its window, and the surface cropped to match.
        art.setImageBitmap(pictureArt && !remote() ? trimWith(bitmap, "thumb") : bitmap);
        textStage.transport().setCover(new android.graphics.drawable.BitmapDrawable(getResources(), bitmap));
        setAccent(accent);
    }

    private void placeholder(int icon) {
        textStage.transport().setCover(null);
        artFill.setImageBitmap(null);
        artFill.setVisibility(View.GONE);
        art.setScaleType(ImageView.ScaleType.FIT_CENTER);
        art.setImageResource(icon);
        art.setImageTintList(ColorStateList.valueOf(theme.inkMuted));
        glyphShown = true;
        padGlyph();
        // No art: the kind's box (Presentation), its glyph in it.
        artFrame.setRatio(presentation().boxRatio(0f));
    }

    /** The blurred fill behind a cover that is not square (MediaShape.fitWithFill) or a still of another shape than its box (disagrees) or wider than it (wider). */
    private ImageView artFill;

    /** A stand-in glyph is in the box (not a picture): it is sized to the box, see {@link #padGlyph}. */
    private boolean glyphShown;

    /**
     * The stand-in glyph at {@link #GLYPH_SHARE} of the box's shorter side, centred: the same
     * weight in a square cover's box and a film poster's narrow one (a fixed padding left a
     * speck in the narrow one). Again whenever the box changes size.
     */
    private void padGlyph() {
        if (!glyphShown) return;
        int w = art.getWidth(), h = art.getHeight();
        if (w == 0 || h == 0) return;   // the layout listener sizes it once the box is laid out
        int glyph = Math.round(Math.min(w, h) * GLYPH_SHARE);
        int px = Math.max(0, (w - glyph) / 2), py = Math.max(0, (h - glyph) / 2);
        if (art.getPaddingLeft() == px && art.getPaddingTop() == py) return;
        art.setPadding(px, py, px, py);
        // ImageView fits its drawable only when its frame or drawable changes, never its padding: set again,
        // the glyph is fitted inside the new padding (else it keeps the full box's scale, pushed off its corner).
        android.graphics.drawable.Drawable glyphDrawable = art.getDrawable();
        art.setImageDrawable(null);
        art.setImageDrawable(glyphDrawable);
    }

    private static final float GLYPH_SHARE = 0.4f;

    /** The cover's colour: a subtle tint of the page and the status bar only (applyTheme), never of a control. */
    private void setAccent(int accent) {
        if (accent == coverAccent) return;
        coverAccent = accent;
        applyTheme();
    }

    // ── the stage: cover, lyrics or queue ────────────────────────────────────

    /**
     * Opens the page a line names: the playing track's album or artist, found from the track's
     * own ids (its info's albumId and artistId). Without them, the search on that name.
     */
    private void lookupLine(TextView line, String kindAsked) {
        if (remote() || line.getVisibility() != View.VISIBLE) return;
        String words = line == albumLine && !namesAlbum.isEmpty() ? namesAlbum
                : String.valueOf(line.getText()).replaceAll("\\s*\\(\\d{4}\\)\\s*$", "").trim();
        MediaItem item = controller == null ? null : controller.getCurrentMediaItem();
        // While a tapped item starts, the lines are its own and the player still holds the one before it.
        Starting begun = starting;
        String cid = begun != null ? BrowseActivity.contentIdOf(begun.mediaId) : item == null ? "" : BrowseActivity.contentIdOf(item.mediaId);
        // A song with its book's text (a hymn): both lines name its book ("Hymns", "Hymn 140"), so both open the
        // book, and a name is never searched (a search on "Hymns" found some other album).
        final boolean book = !(begun != null ? begun.textKind : NodeItems.textKind(item)).isEmpty();
        final String kind = book ? "albums" : kindAsked;
        note("player.lookup", "kind", kind, "book", book);
        if (cid.isEmpty() || io == null) { if (begun == null && !words.isEmpty() && !book) BrowseActivity.search(this, words, kind); return; }
        io.execute(() -> {
            JSONObject page = null, artist = null;
            String type = "";
            try {
                JSONObject answer = new JSONObject(media.parents(cid, 6000));
                type = answer.optString("type", "");
                JSONObject parents = answer.optJSONObject("parents");
                page = parents == null ? null : parents.optJSONObject("albums".equals(kind) ? "album" : "artist");
                artist = parents == null ? null : parents.optJSONObject("artist");
            } catch (Exception unreachable) { /* the search on the name instead */ }
            JSONObject p = page;
            final boolean search = !words.isEmpty() && !book && (begun == null || Starting.lineSearches(type));
            // The album's page pages through its artist's albums (the parent's children).
            String pagesIn = "albums".equals(kind) && artist != null ? artist.optString("id", null) : null;
            main.post(() -> {
                if (isFinishing()) return;
                if (p != null && !p.optString("id").isEmpty()) {
                    BrowseActivity.open(this, "level", p.optString("id"), p.optString("kind"), p.optString("title"), "", "", pagesIn);
                } else if (search) {
                    BrowseActivity.search(this, words, kind);
                }
            });
        });
    }

    /** Whether the Text button shows the lyrics glyph (a song's words) rather than the open book. */
    private boolean textButtonSung;

    /** The line a press in the block's gaps is meant for, while it is pressed; null for none. */
    private TextView pressedLine;

    /** A press within LINE_SLOP_DP of the artist or album line: that line's tap. */
    private boolean nearLineTouch(View v, android.view.MotionEvent e) {
        switch (e.getActionMasked()) {
            case android.view.MotionEvent.ACTION_DOWN:
                pressedLine = nearLine(e.getY());
                return pressedLine != null;
            case android.view.MotionEvent.ACTION_UP:
                TextView line = pressedLine;
                pressedLine = null;
                if (line != null && line == nearLine(e.getY())) line.performClick();
                return line != null;
            case android.view.MotionEvent.ACTION_CANCEL:
                pressedLine = null;
                return false;
            default:
                return pressedLine != null;
        }
    }

    private static final int LINE_SLOP_DP = 12;

    private TextView nearLine(float y) {
        float slop = dp(LINE_SLOP_DP);
        for (TextView line : new TextView[] { albumLine, artistLine }) {
            if (line == null || line.getVisibility() != View.VISIBLE || !line.hasOnClickListeners() || line.getParent() != block) continue;
            if (y >= line.getTop() - slop && y <= line.getBottom() + slop) return line;
        }
        return null;
    }

    private void setStage(Stage s) {
        if (stage == s) return;
        stage = s;
        if (s == Stage.LYRICS) lyricsCover.setImageDrawable(art.getDrawable());
        applyStage();
        aaButton.setVisibility(s == Stage.TEXT ? View.VISIBLE : View.GONE);
        syncPictureButton();
        // The queue has the whole stage: the deck gives way to the strip, and comes back when it closes
        // (in two panes the deck stays beside it). The text in one column has its own compact transport.
        QueueChrome chrome = QueueChrome.of(s == Stage.QUEUE, s == Stage.TEXT, twoPane);
        deck.setVisibility(chrome.deck ? View.VISIBLE : View.GONE);
        strip.setVisibility(chrome.strip ? View.VISIBLE : View.GONE);
        if (!layoutMode.hidesAllChrome()) topBar.setVisibility(chrome.header ? View.VISIBLE : View.GONE);
        // The D-pad face is in the deck: a stage that takes the deck away puts it back to the player.
        if (!chrome.deck && padShown) showPad(false);
        if (s == Stage.QUEUE) {
            fillQueue();
            scrollQueueToCurrent();
        }
        String word = stageWord(s);
        Log.i(TAG, "now playing stage " + word);
        note("player.stage", "to", word);
        updateKeepScreenOn();
        render();
    }

    /**
     * The one place that says which stage views are up (spec: one owner for the stage). The start panel
     * (an idle or off screen, this phone with nothing loaded) takes the cover's place; a stage the owner
     * opened (the queue, the lyrics, the text) is shown instead of it, never over it. setStage and
     * showStart both end here, so neither can leave the other's view up.
     */
    private void applyStage() {
        boolean panel = !startShownFor.isEmpty() && stage == Stage.ART;
        crossfade(artFrame, stage == Stage.ART && !panel);
        crossfade(lyricsView, stage == Stage.LYRICS);
        crossfade(lyricsCover, stage == Stage.LYRICS);
        crossfade(queueBox, stage == Stage.QUEUE);
        crossfade(textStage.view(), stage == Stage.TEXT);
        crossfade(startBox, panel);
        // Nothing loaded: no title or artist to keep room for, so the start panel has that room (owner, 2026-12-16).
        if (block != null) block.setVisibility(panel ? View.GONE : View.VISIBLE);
        keepLineClear();
        paintPadToggle();
    }

    /**
     * A screen's start panel ends above the status line, which lies over the stage's foot. The room is kept whether
     * the line speaks or not, so nothing moves when it does.
     */
    private void keepLineClear() {
        if (startBox == null || status == null) return;
        int foot = remote() && status.getParent() == stageBox
                ? status.getLineHeight() + 2 * dp(NowPlayingFrame.GAP_BLOCK_BAR_DP) : 0;
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) startBox.getLayoutParams();
        if (lp.bottomMargin == foot) return;
        lp.bottomMargin = foot;
        startBox.setLayoutParams(lp);
    }

    // ── the stage's own check: two views up at once, or one drawn outside the stage (StageWatch) ──

    private final StageWatch stageWatch = new StageWatch();
    private boolean stageCheckPosted;
    private final Runnable stageCheck = () -> { stageCheckPosted = false; checkStage(); };

    /** After a render, once its fades have run: one check at a time, never one per frame. */
    private void scheduleStageCheck() {
        if (stageCheckPosted || stageBox == null) return;
        stageCheckPosted = true;
        main.postDelayed(stageCheck, 400);
    }

    private String stageName(View v) {
        if (v == artFrame) return "artFrame";
        if (v == lyricsView) return "lyricsView";
        if (v == lyricsCover) return "lyricsCover";
        if (v == queueBox) return "queueBox";
        if (v == startBox) return "startBox";
        if (textStage != null && v == textStage.view()) return "textStage";
        return v.getClass().getSimpleName();
    }

    /**
     * Logs player.stage.conflict when more than one stage view is up (lyrics with their small cover are one),
     * and player.stage.overflow when a stage view draws outside the stage (its lists may reach into the page
     * margin, no further). Each with what decided the stage and the last fades with their callers.
     */
    private void checkStage() {
        if (stageBox == null || isFinishing() || stageBox.getWidth() == 0) return;
        long now = SystemClock.elapsedRealtime();
        View[] views = { artFrame, lyricsView, lyricsCover, queueBox, textStage.view(), startBox };
        List<String> on = new ArrayList<>();
        JSONArray detail = new JSONArray();
        // The lists reach into the page margin by a flat item's padding; the full-bleed media to the window's edges.
        int inset = Math.max(dp(ListItem.FLAT_INSET_DP), Math.max(col.getPaddingLeft(), col.getPaddingRight()));
        int[] allowed = { -inset, 0, stageBox.getWidth() + inset, stageBox.getHeight() };
        MediaController c = controller;
        boolean hasItem = c != null && c.getMediaItemCount() > 0;
        for (View v : views) {
            if (v.getVisibility() != View.VISIBLE || v.getAlpha() <= 0.05f) continue;
            String name = stageName(v);
            on.add(name);
            int[] drawn = drawnRect(v);
            try {
                detail.put(new JSONObject().put("view", name).put("alpha", Math.round(v.getAlpha() * 100) / 100.0)
                        .put("bounds", v.getLeft() + "," + v.getTop() + "," + v.getRight() + "," + v.getBottom())
                        .put("drawn", drawn[0] + "," + drawn[1] + "," + drawn[2] + "," + drawn[3]));
            } catch (Exception ignored) { }
            int over = StageWatch.overflow(drawn, allowed);
            if (over > dp(2) && stageWatch.reportOverflow(name + "@" + target, now)) {
                note("player.stage.overflow", "view", name, "overflowPx", over, "side", StageWatch.side(drawn, allowed),
                        "drawn", drawn[0] + "," + drawn[1] + "," + drawn[2] + "," + drawn[3],
                        "stageBox", "0,0," + stageBox.getWidth() + "," + stageBox.getHeight(),
                        "stage", stageWord(stage), "device", target, "remoteReach", remoteReach, "hasItem", hasItem,
                        "startShownFor", startShownFor, "recent", stageWatch.recent());
            }
        }
        java.util.Collections.sort(on);
        if (!StageWatch.conflicts(on)) { stageWatch.clear(); return; }
        String views0 = TextUtils.join(",", on);
        if (!stageWatch.reportConflict(views0 + "@" + target, now)) return;
        note("player.stage.conflict", "views", views0, "detail", detail.toString(), "stage", stageWord(stage),
                "device", target, "remoteReach", remoteReach, "hasItem", hasItem, "starting", starting != null,
                "startShownFor", startShownFor, "recent", stageWatch.recent());
    }

    /**
     * Where a stage view draws, in the stage's coordinates ({left, top, right, bottom}): its own box when it clips
     * to it, else its box and its children's (a scroll view's list, moved by its scroll). The stage does not clip
     * its children, so that union is what reaches the screen. Translation (a swipe on the cover) is left out.
     */
    private static int[] drawnRect(View v) {
        int l = v.getLeft(), t = v.getTop(), r = v.getRight(), b = v.getBottom();
        if (!v.getClipToOutline() && v.getClipBounds() == null && v instanceof ViewGroup) {
            ViewGroup g = (ViewGroup) v;
            int dx = v.getLeft() - v.getScrollX(), dy = v.getTop() - v.getScrollY();
            for (int i = 0; i < g.getChildCount(); i++) {
                View k = g.getChildAt(i);
                if (k.getVisibility() != View.VISIBLE) continue;
                l = Math.min(l, k.getLeft() + dx);
                t = Math.min(t, k.getTop() + dy);
                r = Math.max(r, k.getRight() + dx);
                b = Math.max(b, k.getBottom() + dy);
            }
        }
        return new int[] { l, t, r, b };
    }

    // ── a screen's position against what was drawn (player.position.drift) ──

    private final PositionDrift drift = new PositionDrift();

    private void resetPosition() {
        clock.reset();
        drift.forget();
    }

    /**
     * For a screen or a speaker, each tick: the clock's estimate before the player's report against the report,
     * and whether the drawn position stepped back. One summary per PositionDrift.WINDOW_MS while it plays.
     */
    private void measureDrift(boolean compare, long estimate, MediaController c, long shown, long now) {
        if (!compare || !c.isPlaying()) { drift.forget(); return; }
        drift.sample(estimate, Math.max(0, c.getCurrentPosition()), shown, true, now);
        PositionDrift.Summary d = drift.take(now);
        if (d == null) return;
        note("player.position.drift", "windowMs", d.windowMs, "ticks", d.ticks, "landings", d.landings,
                "meanAbsMs", d.meanAbsMs, "maxAbsMs", d.maxAbsMs, "snaps", d.snaps, "behind", d.behind,
                "backward", d.backward, "maxBackMs", d.maxBackMs, "speaker", speakerTarget(prefs().getString("type:" + target, ""), target));
    }

    /** What each stage view was last asked to be (shown or hidden): a repeated ask is not a new fade. */
    private final java.util.IdentityHashMap<View, Boolean> fadeWant = new java.util.IdentityHashMap<>();

    /** Shows or hides a stage view with a short fade, so cover and lyrics swap without a jump. */
    private void crossfade(View v, boolean show) {
        Boolean was = fadeWant.get(v);
        if (was == null) was = v.getVisibility() == View.VISIBLE;
        if (was == show) return;
        fadeWant.put(v, show);
        stageWatch.changed(stageName(v), show, SystemClock.elapsedRealtime());
        v.animate().cancel();
        if (show) {
            if (v.getVisibility() != View.VISIBLE) { v.setAlpha(0f); v.setVisibility(View.VISIBLE); }
            v.animate().alpha(1f).setDuration(180).start();
        } else if (v.getVisibility() == View.VISIBLE) {
            v.animate().alpha(0f).setDuration(120).withEndAction(() -> { v.setVisibility(View.GONE); v.setAlpha(1f); }).start();
        }
    }

    private void fillQueue() {
        // Chapters of a single-file book use the old list; the queue is QueueStage's.
        boolean chaptersShown = chapterList();
        ((View) queueHeading.getParent()).setVisibility(chaptersShown ? View.VISIBLE : View.GONE);
        queueScroll.setVisibility(chaptersShown ? View.VISIBLE : View.GONE);
        queueStage.view().setVisibility(chaptersShown ? View.GONE : View.VISIBLE);
        if (chaptersShown) { queueList.removeAllViews(); clearButton.setVisibility(View.GONE); fillChapters(); return; }
        queueStage.fill(controller, remote());
    }

    private void scrollQueueToCurrent() {
        if (!chapterList()) { queueStage.scrollToNow(); return; }
        int current = chapterList() && controller != null ? chapters.indexAt(controller.getCurrentPosition())
                : controller == null ? 0 : controller.getCurrentMediaItemIndex();
        queueScroll.post(() -> {
            View row = queueList.getChildAt(Math.max(0, current - 1));
            if (row != null) queueScroll.scrollTo(0, row.getTop());
        });
    }

    // ── chapters ─────────────────────────────────────────────────────────────

    /** A single-file book with chapters: the queue's place shows its chapters instead. */
    private boolean chapterList() {
        MediaController c = controller;
        return !chapters.isEmpty() && c != null && c.getMediaItemCount() == 1;
    }

    /** Next / Previous by chapter for a chaptered book; false when there is no chapter to go to. */
    private boolean chapterSkip(boolean forward) {
        MediaController c = controller;
        if (chapters.isEmpty() || c == null || !can(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM) || NodeItems.placeUnread(c.getCurrentMediaItem())) return false;
        long pos = c.getCurrentPosition();
        long target = forward ? chapters.nextStart(pos) : chapters.previousTarget(pos);
        if (target < 0) return false;
        c.seekTo(target);
        Log.i(TAG, "chapter " + (forward ? "next" : "previous") + ": " + (chapters.indexAt(pos) + 1) + " -> " + (chapters.indexAt(target) + 1));
        note(forward ? "chapter.next" : "chapter.prev", "to", chapters.indexAt(target) + 1);
        return true;
    }

    private ChapterRailView rail;

    /** A tap on the chapter rail: that chapter's start, with a tick (the view gave it). */
    private void railTo(int chapter) {
        MediaController c = controller;
        if (c == null || chapter < 0 || chapter >= chapters.count() || !can(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)) return;
        note("player.chapter-rail", "to", chapter, "of", chapters.count());
        c.seekTo(chapters.starts[chapter]);
        resetPosition();
        tickPosition();
    }

    /** The rail keeps its place for any long item on this phone (nothing jumps), drawn only in chapter mode. */
    private void railFor(boolean chapterMode, int at) {
        if (rail == null) return;
        if (chapterMode && !chapters.isEmpty()) {
            rail.setState(chapters.count(), at);
            rail.setVisibility(View.VISIBLE);
        } else {
            rail.setVisibility(chapterPlaceKept() ? View.INVISIBLE : View.GONE);
        }
    }

    /** A long item on this phone whose chapters are still being asked for keeps the line's and the rail's place. */
    private boolean chapterPlaceKept() { return longForm() && chaptersPending; }

    /** The chapter line and the seek bar's ticks; the line is reserved while the chapters are asked for. */
    private void renderChapters(long position, long durationMs, float speed) {
        if (chapterLine == null) return;
        if (chapters.isEmpty() || position < 0) {
            railFor(false, -1);
            if (!chapterName.isEmpty()) { chapterName = ""; renderNames(); }
            chapterLine.setText("");
            chapterLine.setVisibility(chapterPlaceKept() ? View.INVISIBLE : View.GONE);
            wave.setMarks(null, -1, 0);
            wave.setSpan(0f, 1f, null);
            return;
        }
        // The bar's span (§12d): the current chapter by default, or the whole book (⋮ Progress bar).
        BarScope.Mode mode = barMode();
        BarScope.Span span = barSpan(position, durationMs);
        if (durationMs > 0) {
            float[] band = !span.chapterMode && span.chapter >= 0
                    ? new float[] { chapters.starts[span.chapter] / (float) durationMs, Math.min(1f, chapters.ends[span.chapter] / (float) durationMs) } : null;
            wave.setSpan(span.startFraction(durationMs), span.endFraction(durationMs), band);
        }
        String line = span.chapterMode ? BarScope.line(BarScope.word(chapters.titles), span, position, durationMs, speed) : chapters.line(position, speed);
        if (!line.contentEquals(chapterLine.getText())) {
            chapterLine.setText(line);
            chapterLine.setContentDescription(line + ". Opens the chapters");
        }
        chapterLine.setVisibility(View.VISIBLE);
        // The title line takes a chapter's own name; a bare number ("Chapter 4") is already the chapter line's.
        String nowChapter = chapters.nameOf(chapters.indexAt(position));
        if (!nowChapter.equals(chapterName)) { chapterName = nowChapter; renderNames(); }
        // The mini player's second line on every screen: the chapter, while this book plays.
        NowPlayingNote.detail(target, chapters.subtitle(position));
        int at = chapters.indexAt(position);
        railFor(span.chapterMode, at);
        float[] notches = BarScope.notches(chapters.marks(durationMs), wave.getWidth() - wave.getPaddingLeft() - wave.getPaddingRight(),
                getResources().getDisplayMetrics().density, mode);
        wave.setMarks(notches, notches.length == 0 ? -1 : at - 1, theme.inkMuted);
        if (stage == Stage.QUEUE && chapterList() && at != listedChapter) fillQueue();
    }

    /** The chapter list: number, name, length; the current one marked; a tap goes to its start. */
    private void fillChapters() {
        MediaController c = controller;
        int current = c == null ? 0 : chapters.indexAt(c.getCurrentPosition());
        listedChapter = current;
        clearButton.setVisibility(View.GONE);
        queueHeading.setText("Chapters · " + chapters.count());
        for (int i = 0; i < chapters.count(); i++) {
            final int index = i;
            boolean now = i == current;
            // A flat one-line ListItem: the number leading, the name, the length trailing; a numbered
            // list stays at 48 dp a line (as Browse's parts do), the current one in the accent.
            TextView num = theme.text(this, String.valueOf(i + 1), Type.LABEL, now ? theme.primary : theme.inkMuted, now);
            num.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
            String name = chapters.nameOf(i);
            ListItem row = new ListItem(this, theme).leading(num, 32).headline(name.isEmpty() ? "Chapter " + (i + 1) : name)
                    .trailing(theme.text(this, chapters.lengthOf(i), Type.LABEL, theme.inkMuted, false));
            theme.style(row.headlineView(), Type.BODY, now ? theme.primary : theme.ink, now);
            row.setMinimumHeight(dp(48));
            row.describe((now ? "Playing: " : "Go to ") + (name.isEmpty() ? "chapter " + (i + 1) : name));
            UiTelemetry.tag(row, "chapters.row");
            row.setOnClickListener(v -> {
                if (controller == null) return;
                controller.seekTo(chapters.starts[index]);
                note("chapters.row", "to", index + 1);
                resetPosition();
            });
            queueList.addView(row, new LinearLayout.LayoutParams(-1, -2));
        }
    }

    // ── an idle or off screen: what to start there, or a way out ─────────────

    /**
     * A screen with nothing on it is a place to start something, not a status to read:
     * Continue listening and your playlists, each started there with one tap (its own menu is
     * the D-pad under the transport). An off screen offers this phone instead. "" hides it.
     */
    /** The start panel's shelf for {@link #shelfFor} (kept while the target stays). */
    private DeviceShelf shelf;
    private String shelfFor = "";

    private void showStart(String mode) {
        String key = mode.isEmpty() ? "" : mode + ":" + target;
        // Same panel as shown: its rows stand, but the stage is still applied (a stage change since may have hidden it).
        if (key.equals(startShownFor)) { applyStage(); return; }
        startShownFor = key;
        boolean on = !mode.isEmpty();
        // Nothing is loaded: there are no lyrics or text to keep open, so the panel takes the stage.
        if (on && (stage == Stage.LYRICS || stage == Stage.TEXT)) setStage(Stage.ART);
        applyStage();
        if (!on) return;
        startList.removeAllViews();
        note("player.start-panel", "mode", mode);
        if (mode.equals("share-failed") && starting != null) {
            showShareFailureRows(starting);
            return;
        }
        if (mode.equals("off")) {
            startList.addView(startRow(R.drawable.dayside_np_cast, "Play on this phone instead",
                    "Pick another player, or turn " + targetName + " on", "start.local", () -> switchTo(LOCAL, "This phone", null), null));
            startList.addView(startRow(R.drawable.dayside_np_cast, "Play on another screen", null, "start.targets", this::openTargets, null));
            return;
        }
        boolean here = mode.equals("here");
        // A screen's own shelf first: what is pinned to it, then what was played on it (home's, every phone's).
        if (mode.equals("idle")) {
            if (shelf == null || !target.equals(shelfFor)) {
                shelfFor = target;
                shelf = new DeviceShelf(this, theme, media, io, target,
                        (mediaId, title, art) -> {
                            String[] load = Starting.screenLoad(mediaId);
                            if (load != null) startOnScreen(load, false, title, art, false);
                        });
            }
            if (shelf.view().getParent() instanceof ViewGroup) ((ViewGroup) shelf.view().getParent()).removeView(shelf.view());
            startList.addView(shelf.view());
            shelf.refresh();
        }
        dev.daysidestation.dayside.shellkit.DrivingRadioSettings radio = new dev.daysidestation.dayside.shellkit.DrivingRadioSettings(this, history);
        if (here) {
            // This phone, nothing loaded: what played last first, one tap to carry on.
            String[] last = radio.last();
            if (last != null && !last[0].isEmpty()) {
                String what = last[1].isEmpty() ? "what played last" : last[1];
                // A video with no cover shows the video glyph (CoverFace), never a blank tile.
                int glyph = CoverFace.forItem(radio.lastWasVideo(), !last[3].isEmpty()) == CoverFace.Face.VIDEO_GLYPH
                        ? dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_video : 0;
                startList.addView(startRow(glyph, "Resume " + what, last[2], "start.resume",
                        () -> playHereNow(last[0], false, last[1], last[2], last[3], radio.lastWasLong()), last[3]));
            }
        }
        String cached = history.home(this).getString("continue", "");
        try {
            JSONArray items = cached.isEmpty() ? new JSONArray() : new JSONArray(cached);
            if (items.length() > 0) startList.addView(startHeading("Continue listening"));
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item == null) continue;
                String mediaId = item.optString("id"), id = contentOf(mediaId), title = item.optString("title");
                if (id.isEmpty()) continue;
                startList.addView(startRow(0, title, item.optString("subtitle"), "start.continue",
                        () -> {
                            // Continue listening is long audio only: a book's frame from the first draw.
                            if (here) playHereNow(mediaId, false, title, item.optString("subtitle"), item.optString("art"), true);
                            else startOnScreen(new String[] { "play", id, "" }, false, title, item.optString("art"), true);
                        }, item.optString("art")));
            }
        } catch (Exception unreadable) { /* the Play tab fills this cache; without it the list is shorter */ }
        java.util.List<dev.daysidestation.dayside.shellkit.DrivingRadioSettings.Staple> mine = radio.staged();
        if (!mine.isEmpty()) startList.addView(startHeading("Your playlists"));
        for (dev.daysidestation.dayside.shellkit.DrivingRadioSettings.Staple p : mine) {
            String id = contentOf(p.id);
            startList.addView(startRow(0, p.title, null, "start.playlist",
                    () -> {
                        if (here) playHereNow("c:" + id, true, p.title, "", p.art, false);
                        else startOnScreen(new String[] { "queue", id, "" }, true, p.title, p.art, false);
                    }, p.art));
        }
        if (here) {
            startList.addView(startHeading("Or"));
            startList.addView(startRow(R.drawable.dayside_np_cast, "Play on a screen", "Pick one of the household's screens",
                    "start.targets", this::openTargets, null));
        }
        // A screen's own menu is the D-pad under the transport, and search is the header's: no row for either here.
    }

    /** The start panel's covers: a two-line item's 56 dp image (M3; Browse's rows). */
    private static final int START_COVER_DP = 56;

    private static String contentOf(String mediaId) {
        return mediaId != null && mediaId.startsWith("c:") ? mediaId.substring(2) : mediaId == null ? "" : mediaId;
    }

    /** A section heading over the start panel's rows, its words over the rows' words. */
    private TextView startHeading(String words) {
        TextView h = theme.text(this, words, Type.LABEL, theme.inkMuted, true);
        h.setPaddingRelative(dp(ListItem.FLAT_INSET_DP), dp(Space.L), dp(ListItem.FLAT_INSET_DP), dp(Space.XS));
        if (android.os.Build.VERSION.SDK_INT >= 28) h.setAccessibilityHeading(true);   // API 28+; minSdk is 26
        return h;
    }

    /** A start panel row: M3's two-line list item with a 56 dp cover (or the action's icon on a tile). */
    private View startRow(int icon, String title, String sub, String tag, Runnable tap, String art) {
        ImageView cover = new ImageView(this);
        cover.setScaleType(icon != 0 ? ImageView.ScaleType.CENTER_INSIDE : ImageView.ScaleType.CENTER_CROP);
        cover.setClipToOutline(true);
        cover.setBackground(theme.round(theme.surfaceVariant, DaysideTheme.Radius.SMALL));
        if (icon != 0) {
            cover.setImageResource(icon);
            cover.setImageTintList(ColorStateList.valueOf(theme.ink));
            cover.setPadding(dp(Space.L), dp(Space.L), dp(Space.L), dp(Space.L));
        }
        ListItem row = new ListItem(this, theme).leading(cover, START_COVER_DP).headline(title);
        Bitmap seenCover = art == null || art.isEmpty() ? null : PlaylistArtwork.cached(art, 144);
        if (seenCover != null) cover.setImageBitmap(seenCover);
        else if (art != null && !art.isEmpty() && io != null) io.execute(() -> {
            Bitmap b = dev.daysidestation.dayside.shellkit.PlaylistArtwork.load(art, 144);
            if (b != null) main.post(() -> cover.setImageBitmap(b));
        });
        if (!TextUtils.isEmpty(sub)) row.supporting(sub, 1);
        row.describe(title);
        UiTelemetry.tag(row, tag);
        row.setOnClickListener(v -> tap.run());
        return row;
    }

    /** One tap starts it on this phone, from the idle panel: shown as starting at once, played on this controller. */
    private void playHereNow(String mediaId, boolean shuffle, String title, String subtitle, String art, boolean longForm) {
        if (remote() || mediaId == null || mediaId.isEmpty()) return;
        note("player.start", "how", "here");
        Starting s = new Starting(LOCAL, mediaId, title, subtitle, art, SystemClock.elapsedRealtime());
        s.longForm = longForm;
        s.giveUpMs = PlayBudget.giveUpMs(PayloadReady.now(PayloadMedia.PORT).ready());
        starting = s;
        main.postDelayed(this::render, Starting.SLOW_MS + 50);
        main.postDelayed(this::render, s.giveUpMs + 50);
        playId = mediaId;
        playShuffle = shuffle;
        playVideo = false;
        playAt = -1;
        playPaused = false;
        playPending();
        render();
    }

    /** How long the start waits for home to name an episode's show (EpisodeContext); without an answer it goes as it was. */
    private static final long CONTEXT_WAIT_MS = 3_000;

    /**
     * One tap starts it on the screen (the web's Play on); the player then follows what the screen does.
     * {@code load} is {how, content id, start item} (Starting.screenLoad). One Plex item is first asked of home
     * for its show (EpisodeContext): an episode goes as its show's queue started at itself, never alone.
     */
    private Starting speakerTimer, restoredSpeaker;

    private void cancelSpeakerTimers() {
        if (speakerTimer != null) main.removeCallbacksAndMessages(speakerTimer);
        speakerTimer = null;
    }

    private boolean currentSpeaker(Starting mine) {
        return !isDestroyed() && !isFinishing() && mine == starting && target.equals(mine.target)
                && mine.phase(SystemClock.elapsedRealtime()) != Starting.Phase.FAILED;
    }

    private void watchSpeaker(Starting mine) {
        speakerTimer = mine;
        long elapsed = SystemClock.elapsedRealtime() - mine.askedAt;
        long now = SystemClock.uptimeMillis();
        if (elapsed < Starting.SLOW_MS) main.postAtTime(this::render, mine, now + Starting.SLOW_MS - elapsed);
        main.postAtTime(this::render, mine, now + Math.max(0, mine.giveUpMs - elapsed));
        // On creation the command response starts polling. A restored tap already owns its id.
        if (mine == restoredSpeaker) {
            restoredSpeaker = null;
            pollSpeaker(mine);
        }
    }

    private long loadBudget(Starting mine) {
        if (mine.speaker == null) return PlayBudget.SCREEN_MS;
        Starting owner = starting;
        if (isDestroyed() || isFinishing() || owner != mine || !mine.target.equals(target)) return 0;
        return mine.speaker.remaining(owner.speaker, mine.askedAt, SystemClock.elapsedRealtime());
    }

    private void pollSpeaker(Starting mine) {
        if (!currentSpeaker(mine)) return;
        startIo.execute(() -> {
            JSONObject answer = null;
            long remaining = loadBudget(mine);
            if (remaining == 0) return;
            try { answer = media.screenStartStatus(mine.target, Math.min(2000, remaining)); }
            catch (Exception unavailable) { /* The original tap's deadline still applies. */ }
            JSONObject status = answer;
            main.post(() -> {
                if (!currentSpeaker(mine)) return;
                boolean wasReconnecting = mine.speaker.reconnecting;
                StartEvidence.Result result = mine.speaker.observe(status);
                if (result == StartEvidence.Result.WAIT) {
                    if (wasReconnecting != mine.speaker.reconnecting) render();
                    main.postAtTime(() -> pollSpeaker(mine), mine, SystemClock.uptimeMillis() + StartEvidence.POLL_MS);
                    return;
                }
                if (result == StartEvidence.Result.FAILED) mine.fail();
                else note("player.progress-received", "dispatchId", mine.speaker.dispatch, "ms", SystemClock.elapsedRealtime() - mine.askedAt);
                render();
            });
        });
    }

    /** The place a start on a screen asked for, in ms (-1: none); consumed by the next startOnScreen. */
    private long screenStartAtMs = -1;

    private void startOnScreen(String[] load, boolean shuffle, String title, String art, boolean longForm) {
        startOnScreen(load, shuffle, title, art, longForm, -1, 0f, false);
    }

    /** As above, started at {@code atMs} (-1: from the item's own start or resume) at {@code rate}, held if {@code paused}. */
    private void startOnScreen(String[] load, boolean shuffle, String title, String art, boolean longForm,
                               long atMs, float rate, boolean paused) {
        startOnScreen(load, shuffle, title, art, longForm, atMs, rate, paused, "");
    }

    /** As above, for a Move ({@code moveId}, MoveState): the id rides the load, and the Move takes the answer. */
    private void startOnScreen(String[] load, boolean shuffle, String title, String art, boolean longForm,
                               long atMs, float rate, boolean paused, String moveId) {
        startOnScreen(load, shuffle, title, art, longForm, atMs, rate, paused, moveId, "", "");
    }

    /** As above, with the Move's source ({@code moveFrom}, {@code moveFromName}: a screen's id and name) on the load. */
    private void startOnScreen(String[] load, boolean shuffle, String title, String art, boolean longForm,
                               long atMs, float rate, boolean paused, String moveId, String moveFrom, String moveFromName) {
        final String device = target, name = targetName;
        // A Play from the start / chosen place from Browse (Starting.EXTRA_AT), read once; a Move or resume sets none.
        final long startAt = screenStartAtMs;
        screenStartAtMs = -1;
        // "Replace it?": a start that is not a Move asks home what the screen is showing before it interrupts it
        // (never a hub speaker: its own start already asks). The person's yes sends it again with replaceOk.
        final boolean replaceYes = replaceConfirmedNext;
        replaceConfirmedNext = false;
        final boolean asks = moveId.isEmpty() && !speakerTarget(prefs().getString("type:" + device, ""), device);
        final Starting mine = new Starting(device, "", title, "", art, SystemClock.elapsedRealtime());
        mine.longForm = longForm;
        // One budget: the command's wait and the Starting give-up are the same number, so
        // the answer (or its absence) is in before the screen says it failed.
        if (moveId.isEmpty() && !asks) mine.speaker = new StartEvidence(load, shuffle, startAt);
        mine.giveUpMs = mine.speaker == null ? PlayBudget.SCREEN_MS + 1_000 : PlayBudget.SCREEN_MS;
        failedStart = null;
        starting = mine;
        frame = null;
        if (mine.speaker == null) {
            main.postDelayed(this::render, Starting.SLOW_MS + 50);
            main.postDelayed(this::render, mine.giveUpMs + 50);
        }
        render();
        MoveSource source = moveFrom.isEmpty() || move == null ? null : move.source;
        note("player.start", "how", load[0], "start", !EpisodeContext.item(load).isEmpty(), "shuffle", shuffle);
        startIo.execute(() -> {
            String line;
            boolean unsupported = false;
            try {
                long remaining = loadBudget(mine);
                if (remaining == 0) return;
                if (!moveId.isEmpty() && (starting != mine || !device.equals(target))) return;
                java.util.function.BooleanSupplier current = () -> starting == mine && device.equals(target)
                        && !isFinishing() && !isDestroyed();
                String[] sent = load;
                if (EpisodeContext.asks(load)) {
                    try {
                        JSONObject parents = new JSONObject(media.parents(EpisodeContext.item(load), Math.min(CONTEXT_WAIT_MS, remaining))).optJSONObject("parents");
                        sent = EpisodeContext.inShow(load, parents);
                    } catch (Exception unanswered) {
                        Log.w(TAG, "start on screen: no show context (" + unanswered.getClass().getSimpleName() + "), sent as asked");
                    }
                    if (sent != load) Log.i(TAG, "start on screen: an episode goes in its show's queue " + sent[1] + " from " + sent[2]);
                }
                JSONObject request = ScreenCommands.load(device, sent[0], sent[1], shuffle, sent[2]);
                if (!moveFrom.isEmpty()) {
                    if (source == null || !source.pause(current)) {
                        JSONObject refused = new JSONObject().put("accepted", false).put("code", "pause_failed");
                        main.post(() -> moveAnswered(moveId, 1, device, name, refused));
                        return;
                    }
                    main.post(() -> {
                        if (move != null && move.source == source) {
                            move.startMs = source.positionMs();
                            note("move.source-paused", "moveId", moveId, "ok", true);
                        }
                    });
                } else if (atMs >= 0) request = ScreenCommands.handedOff(request, atMs, rate, paused);
                else if (startAt >= 0) request = ScreenCommands.startingAt(request, startAt);
                request = ScreenCommands.moveLoad(request, moveId, moveFrom, moveFromName, title, art);
                if (asks) request = replaceYes ? ScreenCommands.replaceConfirmed(request) : ScreenCommands.askingIfBusy(request);
                // A Move from another screen takes its volume and picture fit along (not from this phone: its
                // volume is its own, and it has no fit).
                if (!moveId.isEmpty() && !moveFrom.isEmpty()) {
                    request = ScreenCommands.carried(request, carriedVolume, fitByScreen.get(moveFrom));
                }
                if (!moveId.isEmpty()) {
                    // Try again sends this very load again, with the same id.
                    final JSONObject built = request;
                    main.post(() -> { if (move != null && move.moveId.equals(moveId)) moveRequest = built; });
                }
                if (mine.speaker != null) request.put("speakerDispatchId", mine.speaker.dispatch);
                remaining = loadBudget(mine);
                if (remaining == 0) return;
                if (!moveId.isEmpty() && (starting != mine || !device.equals(target))) return;
                JSONObject reply = source == null ? new JSONObject(media.screenCommand(request, remaining))
                        : source.send(request, rate, current);
                if (!moveId.isEmpty()) {
                    main.post(() -> moveAnswered(moveId, 1, device, name, reply));
                    return;
                }
                boolean ok = reply.optBoolean("accepted", false);
                if (mine.speaker != null && ok) {
                    main.post(() -> {
                        if (!currentSpeaker(mine)) return;
                        if (!mine.speaker.dispatch.equals(reply.optString("commandId"))) { mine.fail(); render(); return; }
                        note("player.accepted", "dispatchId", mine.speaker.dispatch, "ms", SystemClock.elapsedRealtime() - mine.askedAt);
                        pollSpeaker(mine);
                    });
                    return;
                }
                line = startLine(reply, name);
                unsupported = "unsupported-source".equals(reply.optString("refusal"));
                if (isBusy(reply)) {
                    // Home did not replace it: say what is showing and let the person decide.
                    final String busyLine = line;
                    main.post(() -> offerReplace(busyLine, device, mine, () -> {
                        replaceConfirmedNext = true;
                        screenStartAtMs = startAt;
                        startOnScreen(load, shuffle, title, art, longForm, atMs, rate, paused, moveId, moveFrom, moveFromName);
                    }));
                }
                if (!ok) Log.w(TAG, "start on screen refused " + reply.optInt("status") + " " + reply.optString("code")
                        + (reply.optString("refusal", "").isEmpty() ? "" : " " + reply.optString("refusal")));
            } catch (Exception failed) {
                line = "Can't reach home";
                Log.w(TAG, "start on screen failed", failed);
                if (!moveId.isEmpty()) {
                    main.post(() -> moveAnswered(moveId, 1, device, name, null));
                    return;
                }
            }
            String said = line;
            boolean permanent = unsupported;
            main.post(() -> {
                if (!device.equals(target)) return;
                if (mine.speaker != null) {
                    if (currentSpeaker(mine)) { mine.refuseSpeaker(said, permanent); render(); }
                    return;
                }
                if (starting != mine) return;
                if (!said.isEmpty() && starting == mine) starting = null;   // refused: say why instead of "Starting…"
                volumeLine = said;
                render();
                if (!said.isEmpty()) main.postDelayed(() -> { if (said.equals(volumeLine)) { volumeLine = ""; render(); } }, 6000);
            });
        });
    }

    /** The next start on a screen is the answer yes to "Replace it?" (consumed by startOnScreen). */
    private boolean replaceConfirmedNext;

    static final String PLAY_ANYWAY_ACTION = "Play anyway";

    /** The remote service says the lock's refusal can be answered with Play anyway. */
    static boolean offersPlayAnyway(String extra) { return "1".equals(extra); }

    /** The offer is already up (an extras update that repeats it does not raise it again). */
    private boolean playAnywayShown;

    /**
     * The workout's lock refused a play: say so on a button. A tap is the second press of play the line
     * already asks for (ScreenPlayer sends the override); the screen then asks for a fingerprint at its own reader.
     */
    private void offerPlayAnyway() {
        View host = findViewById(android.R.id.content);
        if (!(host instanceof FrameLayout) || isFinishing() || isDestroyed() || !remote()) return;
        final String device = target;
        note("player.play-anyway-offered");
        dev.daysidestation.dayside.shellkit.Snack.show((FrameLayout) host, theme, "The workout has the video locked", PLAY_ANYWAY_ACTION, () -> {
            MediaController c = controller;
            if (isFinishing() || isDestroyed() || c == null || !device.equals(target)) return;
            note("player.play-anyway-taken");
            c.play();
        }, ScreenPlayer.PLAY_ANYWAY_MS);
    }

    /** "Garage is showing X" with a "Replace it?" action; a tap sends the same start again with the yes. */
    private void offerReplace(String line, String device, Starting mine, Runnable replace) {
        View host = findViewById(android.R.id.content);
        if (!(host instanceof FrameLayout) || isFinishing() || isDestroyed() || !device.equals(target)) return;
        note("player.replace-offered");
        dev.daysidestation.dayside.shellkit.Snack.show((FrameLayout) host, theme, line, "Replace it?", () -> {
            if (isFinishing() || isDestroyed() || !device.equals(target)) return;
            note("player.replace-taken");
            replace.run();
        }, SpeakerBusy.OFFER_MS);
    }

    /** The source screen's volume (0 to 100) a relayed Move takes along; -1 when it did not report one. */
    private volatile int carriedVolume = -1;

    /** The Starting frame of a hand-off in flight (QueueVerbs.handOff), or null. */
    private Starting handOffStart;

    /**
     * This phone's item was handed to {@code device}: until the screen reports an item, Now playing shows that
     * item starting there, never the idle start panel ("Play something on …") over a cast in flight (audit
     * 2026-12-07, Cause C). Lands as any start on a screen does; gives up after the command's own budget.
     */
    private void startHandOff(String device, QueueVerbs.Handed handed, String snapshot) {
        startHandOff(device, handed, snapshot, false);
    }

    /** As above; {@code longItem}: the handed item is long (a book, a talk), so its frame is a long item's from the first draw. */
    private void startHandOff(String device, QueueVerbs.Handed handed, String snapshot, boolean longItem) {
        Starting s = new Starting(device, "", handed.title, handed.subtitle, handed.art, SystemClock.elapsedRealtime());
        s.giveUpMs = PlayBudget.SCREEN_MS + 1_000;
        s.longForm = longItem;
        // What the screen held when it was picked is not the hand-off landing (a screen that was already playing).
        // (The same item handed again is left out: it would never count as landed.)
        ScreenMemory.Record picked = ScreenMemory.decode(snapshot);
        ScreenSnapshot held = picked == null ? null : picked.snapshot();
        ScreenSnapshot.Entry was = held == null ? null : held.currentEntry();
        boolean same = was != null && !handed.title.isEmpty() && handed.title.equalsIgnoreCase(was.title);
        if (was != null && !same) s.previousAtTap(was.mediaId());
        starting = s;
        handOffStart = s;
        frame = null;
        note("player.start", "how", "handoff");
        main.postDelayed(this::render, Starting.SLOW_MS + 50);
        main.postDelayed(this::render, s.giveUpMs + 50);
        render();
    }

    /** The screen answered the hand-off (null: home not reached): a refusal says why instead of "Starting…". */
    private void handOffAnswered(String device, String name, JSONObject reply) {
        if (isFinishing() || !device.equals(target)) return;
        String said = reply == null ? "Can't reach home" : startLine(reply, name);
        Starting mine = handOffStart;
        handOffStart = null;
        if (said.isEmpty()) return;
        if (mine != null && starting == mine) starting = null;
        volumeLine = said;
        render();
        main.postDelayed(() -> { if (said.equals(volumeLine)) { volumeLine = ""; render(); } }, 6000);
    }

    // ── a Move in progress (MoveState) ─────────────────────────────────────────

    /** How a Move's line names this phone as its source: "Back to this phone". */
    static final String THIS_PHONE_IN_LINE = "this phone";

    /** The Move in progress, or null: from the tap until the target plays it, or Back. */
    private MoveState move;
    private Runnable restorePhone;
    /** The hand-off as sent (Try again sends it again, its moveId on it); null until built. */
    private JSONObject moveRequest;
    /** The Starting frame the Move holds (the handed item's names, cover and place); null with no Move. */
    private Starting moveStart;
    /** The thin indeterminate bar on the deck's top edge while a Move is on its way. */
    private android.widget.ProgressBar moveBar;
    /** The status line carries the timed-out Move's two links (LinkMovementMethod on it). */
    private boolean statusLinks;

    /** A Move starts: its state from the tap, its 20 s from the send. */
    private void beginMove(String moveId, String from, String fromName, String to, String toName,
                           String contentId, long atMs, long durationMs, boolean paused) {
        resetPosition();
        move = new MoveState(moveId, from, fromName, to, toName, contentId, atMs, durationMs, paused, SystemClock::elapsedRealtime);
        moveRequest = null;
        move.sending();
        main.postDelayed(this::render, MoveState.TIMEOUT_MS + 50);
    }

    /** The Starting frame just made is the Move's: its own clock never fails it (the Move's 20 s does). */
    private void holdForMove() {
        if (move == null || starting == null) { dropMove("no frame"); return; }
        moveStart = starting;
        moveStart.giveUpMs = Starting.SHARE_NO_BUDGET_MS;
        render();
    }

    /** A Move owns Now playing's frame: on its way or timed out, on its target, over its own Starting frame. */
    private boolean moveHolds() {
        MoveState m = move;
        return m != null && m.holdsFrame() && moveStart != null && starting == moveStart && m.targetId.equals(target);
    }

    /** The Move is over without a landing (another view picked, another start made): its frame goes, nothing is sent. */
    private void dropMove(String why) {
        MoveState m = move;
        if (m == null) return;
        Log.i(TAG, "move " + m.moveId + " dropped: " + why);
        move = null;
        restorePhone = null;
        moveRequest = null;
        moveStart = null;
    }

    /** Each render: the Move lands, times out, or goes (the view or the start changed under it). */
    private void moveCheck() {
        MoveState m = move;
        if (m != null) {
            if (!target.equals(m.viewTarget())) dropMove("the view went to " + targetCategory(target));
            else if (moveStart != null && starting != moveStart) dropMove("another start");
        }
        m = move;
        if (m != null && m.tick()) noteMoveTimeout(m);
        if (moveBar != null) moveBar.setVisibility(moveHolds() && move.moving() ? View.VISIBLE : View.INVISIBLE);
    }

    private MoveState pollingMove;
    private long nextMovePoll;

    // The controller may still show an occupied target's seed or a read from before dispatch.
    // Only home can correlate a start with the move and this particular load attempt.
    private void checkLateStart(MoveState m) {
        if (!started || !m.canPollStatus() || pollingMove != null || SystemClock.elapsedRealtime() < nextMovePoll) return;
        pollingMove = m;
        int attempt = m.attempts();
        io.execute(() -> {
            JSONObject result = null;
            try { result = media.screenStartStatus(m.targetId, PlayBudget.SCREEN_MS); }
            catch (Exception unavailable) { /* Keep the recovery actions available. */ }
            JSONObject status = result;
            main.post(() -> {
                pollingMove = null;
                nextMovePoll = SystemClock.elapsedRealtime() + 2_000;
                if (!started || isFinishing() || move != m || !moveHolds() || attempt != m.attempts() || status == null) return;
                if (!status.optBoolean("stale") && m.reportStart(status.optString("moveId"), status.optString("dispatchId"), status.optString("phase"))) {
                    finishMove(m, -1);
                    render();
                }
            });
        });
    }

    private void finishMove(MoveState m, long positionMs) {
        note("move.confirmed", "moveId", m.moveId, "ms", m.confirmedMs(), "attempt", m.attempts(),
                "atMs", positionMs);
        if (starting == moveStart) starting = null;
        handOffStart = null;
        move = null;
        restorePhone = null;
        moveRequest = null;
        moveStart = null;
    }

    private void noteMoveTimeout(MoveState m) {
        note("move.timeout", "moveId", m.moveId, "ms", m.sinceTap(), "why", m.why(), "attempt", m.attempts());
    }

    /** An explicit refusal can release our pause. An uncertain reply may still land. */
    private void moveAnswered(String moveId, int attempt, String device, String name, JSONObject reply) {
        MoveState m = move;
        if (isFinishing() || isDestroyed() || m == null || !m.targetId.equals(device) || !m.acceptsReply(moveId, attempt)) return;
        handOffStart = null;
        boolean ok = reply != null && reply.optBoolean("accepted", false);
        String code = reply == null ? "unreachable" : reply.optString("code", "");
        note("move.sent", "moveId", m.moveId, "accepted", ok, "code", code, "attempt", m.attempts(), "ms", m.sinceTap());
        if (!ok) Log.w(TAG, "Move was not accepted");
        if (m.sent(ok, code.isEmpty() ? "refused" : code, reply == null ? "" : reply.optString("commandId")) && !ok) {
            noteMoveTimeout(m);
            if (reply != null && Boolean.FALSE.equals(reply.opt("accepted")) && !m.canPollStatus() && moveHolds()) {
                m.handleRefusal(restorePhone, this::backFromMove, this::snack);
                return;
            }
        }
        render();
    }

    /** Try again: the same hand-off, the same moveId, a new 20 s. */
    private void retryMove() {
        MoveState m = move;
        JSONObject request = moveRequest;
        if (m == null || request == null || !moveHolds() || !m.retry()) return;
        int attempt = m.attempts();
        note("move.retry", "moveId", m.moveId, "attempt", m.attempts());
        String device = m.targetId, name = m.targetName, moveId = m.moveId;
        Starting owner = starting;
        startIo.execute(() -> {
            JSONObject reply;
            try {
                if (m.source != null && !m.source.stillPaused()) {
                    reply = new JSONObject().put("accepted", false).put("code", "pause_failed");
                } else {
                    if (starting != owner || !device.equals(target) || isFinishing() || isDestroyed()) return;
                    reply = new JSONObject(media.screenCommand(request, PlayBudget.SCREEN_MS));
                }
            }
            catch (Exception failed) { reply = null; Log.w(TAG, "move " + moveId + ": try again failed: " + failed.getClass().getSimpleName()); }
            JSONObject answer = reply;
            main.post(() -> moveAnswered(moveId, attempt, device, name, answer));
        });
        main.postDelayed(this::render, MoveState.TIMEOUT_MS + 50);
        render();
    }

    /** An unconfirmed destination may already be audible. Back changes the view only. */
    private void backFromMove() {
        MoveState m = move;
        if (m == null || !moveHolds() || !m.back()) return;
        note("move.back", "moveId", m.moveId, "ms", m.sinceTap());
        if (starting == moveStart) starting = null;
        handOffStart = null;
        move = null;
        restorePhone = null;
        moveRequest = null;
        moveStart = null;
        switchTo(m.sourceId, LOCAL.equals(m.sourceId) ? "This phone" : m.sourceName, null);
    }

    /**
     * The Move's frame over the Starting frame: the reserved status line says "Moving to Tablet…" (or the timeout's
     * two ways out), the play button is the ring and disabled, and every other control stays put, disabled.
     */
    private void paintMove(MoveState m) {
        String line = m.line();
        boolean failed = m.phase() == MoveState.Phase.TIMED_OUT;
        status.setTextColor(failed ? theme.attention : theme.inkMuted);
        status.setVisibility(View.VISIBLE);
        status.setContentDescription(line);
        if (failed) {
            android.text.SpannableString text = new android.text.SpannableString(line);
            link(text, line, MoveState.TRY_AGAIN, this::retryMove);
            link(text, line, MoveState.backLabel(m.sourceName), this::backFromMove);
            paintStatusLinks(text);
        } else {
            paintStatusLinks(null);
            status.setText(line);
        }
        drawPlayPause(false, m.moving());
        enable(playPause, false);
    }

    /** One tappable part of the status line (a ClickableSpan in the accent, underlined). */
    private void link(android.text.SpannableString text, String line, String part, Runnable action) {
        int at = line.lastIndexOf(part);
        if (at < 0) return;
        text.setSpan(new android.text.style.ClickableSpan() {
            @Override public void onClick(View widget) { action.run(); }
            @Override public void updateDrawState(android.text.TextPaint ds) {
                ds.setColor(theme.primary);
                ds.setUnderlineText(true);
            }
        }, at, at + part.length(), android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
    }

    /** The status line with links ({@code text}) or plain (null): its tap to retry a failed start keeps working. */
    private void paintStatusLinks(CharSequence text) {
        if (text != null) {
            status.setText(text);
            if (!statusLinks) {
                status.setMovementMethod(android.text.method.LinkMovementMethod.getInstance());
                statusLinks = true;
            }
            return;
        }
        if (!statusLinks) return;
        status.setMovementMethod(null);
        // setMovementMethod(null) makes the view unclickable: its own tap (retry a failed start) comes back.
        status.setClickable(true);
        statusLinks = false;
    }

    /** The widget start being checked or offered (SpeakerBusy.Gate): a second tap of it sends nothing more. */
    private final SpeakerBusy.Gate speakerStart = new SpeakerBusy.Gate();
    /** The offer on show for the held start (shows it again), or null. */
    private Runnable speakerOffer;
    /** The offer went untaken for its time: the next tap is a new start. */
    private final Runnable speakerOfferExpired = () -> {
        speakerOffer = null;
        speakerStart.done();
        Log.i(TAG, "start on speaker: offer expired untaken");
    };

    /**
     * A playlist widget's start on a speaker (SpeakerBusy): the list shows starting ("Checking
     * Bedroom Bulb Speaker…") while the speaker's session is read, for at most SpeakerBusy.READ_MS.
     * A free speaker gets the start; a busy one, or a read that did not answer, gets nothing
     * sent and an offer to start it anyway; home unreachable says so. Nothing is sent when this
     * screen closed, stopped or moved to another target while reading. The read and the load
     * are two requests, so a start from elsewhere in between is replaced like any Play on.
     */
    private void startUnlessBusy(String listId, boolean shuffle, String title, String art, boolean longForm) {
        final String device = target, name = targetName;
        long now = SystemClock.elapsedRealtime();
        if (!speakerStart.admit(device, listId, now)) {
            // The same tap again: its offer comes back to the front; while still checking, nothing more.
            if (speakerOffer != null) speakerOffer.run();
            note("player.start-repeat", "offer", speakerOffer != null);
            Log.i(TAG, "start on speaker " + device + ": repeat tap" + (speakerOffer != null ? ", offer shown again" : " dropped"));
            return;
        }
        speakerOffer = null;
        main.removeCallbacks(speakerOfferExpired);
        final Starting checking = new Starting(device, "", title, "", art, now);
        checking.longForm = longForm;
        checking.live(SpeakerBusy.checking(name));
        checking.giveUpMs = SpeakerBusy.READ_MS + 1_000;
        starting = checking;
        frame = null;
        render();
        startIo.execute(() -> {
            ScreenSnapshot snap = null;
            try {
                snap = ScreenSnapshot.parse(new JSONObject(media.screenSession(device, SpeakerBusy.READ_MS)));
            } catch (Exception unread) {
                Log.w(TAG, "start on speaker " + device + ": session read failed: " + unread.getClass().getSimpleName());
            }
            SpeakerBusy.Decision decision = SpeakerBusy.decide(snap);
            Log.i(TAG, "start on speaker " + device + ": " + decision);
            main.post(() -> {
                if (starting == checking) starting = null;
                if (!SpeakerBusy.mayAct(isFinishing() || isDestroyed(), started, device, target)) {
                    speakerStart.done();
                    Log.i(TAG, "start on speaker " + device + ": not sent, the screen closed while checking");
                    return;
                }
                java.util.concurrent.atomic.AtomicBoolean sent = new java.util.concurrent.atomic.AtomicBoolean();
                Runnable send = () -> {
                    if (!sent.compareAndSet(false, true)) return;
                    main.removeCallbacks(speakerOfferExpired);
                    speakerOffer = null;
                    speakerStart.done();
                    NowPlayingNote.starting(device, name, title, "", art, SystemClock.elapsedRealtime(), "c:" + listId);
                    startOnScreen(new String[] { "queue", listId, "" }, shuffle, title, art, longForm);
                };
                switch (decision) {
                    case SEND:
                        send.run();
                        return;
                    case UNREACHABLE:
                        speakerStart.done();
                        volumeLine = "Can't reach home";
                        render();
                        main.removeCallbacks(clearVolumeLine);
                        main.postDelayed(clearVolumeLine, 6000);
                        return;
                    default: {
                        note("player.start-offered", "why", decision == SpeakerBusy.Decision.OFFER_BUSY ? "busy" : "unchecked");
                        render();
                        View host = findViewById(android.R.id.content);
                        if (!(host instanceof FrameLayout)) { speakerStart.done(); return; }
                        speakerStart.hold();
                        // Shown now, and again (its time restarted) when the same widget is tapped while it is up.
                        speakerOffer = () -> {
                            dev.daysidestation.dayside.shellkit.Snack.show((FrameLayout) host, theme, SpeakerBusy.line(decision, name),
                                    SpeakerBusy.action(decision, title), () -> {
                                        if (!SpeakerBusy.mayAct(isFinishing() || isDestroyed(), started, device, target)) {
                                            speakerOfferExpired.run();
                                            return;
                                        }
                                        note("player.start-offer-taken");
                                        send.run();
                                    }, SpeakerBusy.OFFER_MS);
                            main.removeCallbacks(speakerOfferExpired);
                            main.postDelayed(speakerOfferExpired, SpeakerBusy.OFFER_MS + 300);
                        };
                        speakerOffer.run();
                    }
                }
            });
        });
    }

    /**
     * What a start on a screen says when it did not take: "" when accepted; the load's own sentence when the
     * backend gave one (a hub speaker's refusal says why); else "has not answered yet" or "could not start it".
     */
    static String startLine(JSONObject reply, String name) {
        if (reply.optBoolean("accepted", false)) return "";
        if (isBusy(reply)) {
            JSONObject showing = reply.optJSONObject("showing");
            String title = showing == null ? "" : showing.optString("title", "").trim();
            return name + " is showing " + (title.isEmpty() || "null".equals(title) ? "something" : title);
        }
        if ("no_answer".equals(reply.optString("code"))) return name + " has not answered yet";
        String said = ScreenPlayer.sentence(reply);
        if (!said.isEmpty()) return said;
        String why = ScreenPlayer.refusedWhy(reply.optString("code", ""), name);
        return why.isEmpty() ? name + " could not start it" : why;
    }

    /** Home asked back instead of replacing: the screen is showing something (409 SCREEN_BUSY). */
    static boolean isBusy(JSONObject reply) {
        return reply != null && !reply.optBoolean("accepted", false) && "SCREEN_BUSY".equals(reply.optString("code", ""));
    }

    // ── targets, menus ───────────────────────────────────────────────────────

    /** What the target is (DeviceSurface.Kind): this phone, a screen that takes the D-pad, or a speaker. */
    private DeviceSurface.Kind deviceKind() {
        return DeviceSurface.kind(remote(), padOffered(remote(), remoteLocked), speakerTarget(prefs().getString("type:" + target, ""), target));
    }

    /** The device shown has a session: an item, playing or paused (no session: no WHERE and nothing of HOW). */
    private boolean hasSession() {
        MediaController c = controller;
        return c != null && c.isConnected() && c.getMediaItemCount() > 0;
    }

    /**
     * The header's view switcher and the bottom row's WHERE, both the device shown (which hosts the session shown):
     * its kind's icon and short name. The state ("Paused") is not said beside the name: the play button shows it.
     */
    private void renderTargets() {
        String name = remote() ? targetName : "This phone";
        String id = remote() ? target : LOCAL;
        List<TargetPicker.Target> known = knownTargets();
        String chip = NowPlayingFrame.chipName(id, name, TargetPicker.shortNameOf(known, id));
        String whereSaid = NowPlayingFrame.whereSpoken(id, name, TargetPicker.shortNameOf(known, id), TargetPicker.prepositionOf(known, id));
        int icon = targetIcon(target);
        MediaController c = controller;
        boolean connected = c != null && c.isConnected();
        boolean hasItem = connected && c.getMediaItemCount() > 0;
        DeviceSurface.Kind kind = deviceKind();
        String doing = hasItem && starting == null && remoteReading != null ? remoteReading.pageSaid()
                : remote() && connected && !hasItem && starting == null && !remoteDoing.isEmpty() ? remoteDoing
                : DeviceSurface.reachLine(kind, remoteReach, connected, hasItem, active(c), starting != null);
        viewChip.set(icon, chip, NowPlayingFrame.viewSpoken(id, name) + ", " + doing);
        // Move (phone 374): the cast icon on every view, this phone's included; a tap opens Move to….
        whereButton.setImageResource(R.drawable.dayside_np_cast);
        whereButton.setContentDescription("Move to another device. " + whereSaid);
        // No session: nothing to move, so no WHERE. Nor for what says it cannot go to another screen.
        boolean where = hasItem && movable();
        int w = where ? View.VISIBLE : View.INVISIBLE;
        if (whereButton.getVisibility() != w) whereButton.setVisibility(w);
        paintIconRow(hasItem, rowTextItem);
        renderDevice(kind);
        applyRemoteArt(kind);
    }

    /** The screens home listed, as picker rows (for their short names): the last list, else the phone home's cached one. */
    private List<TargetPicker.Target> knownTargets() {
        List<TargetPicker.Target> out = new ArrayList<>();
        for (Screen sc : screens) out.add(new TargetPicker.Target(sc.id, sc.name, sc.type, sc.shortName, sc.preposition));
        if (out.isEmpty()) out.addAll(TargetPicker.cachedScreens(getSharedPreferences("dayside.home", MODE_PRIVATE).getString("screens", "")));
        return out;
    }

    /**
     * A screen's art: full bleed like every kind's media, no taller than {@link NowPlayingFrame#REMOTE_ART_MAX_DP}
     * (cropped to that rail). Only in one column with the cover up; the queue, the text and two panes keep the stage.
     */
    private void applyRemoteArt(DeviceSurface.Kind kind) {
        boolean on = kind == DeviceSurface.Kind.SCREEN && stage == Stage.ART && fullBleed();
        artFrame.setMaxHeight(on ? dp(NowPlayingFrame.REMOTE_ART_MAX_DP) : 0);
    }

    /**
     * Full bleed (the window's width, square corners) is video's alone (MediaShape, phone 371): live video or its
     * still, in one column. A cover, a poster or a placeholder is inset with rounded corners, whatever the layout.
     */
    private boolean fullBleed() {
        return oneColumn() && presentation().bleed();
    }

    /** One column, the portrait stage: the media straight under the header, the words under it. */
    private boolean oneColumn() {
        return layoutMode == VideoLayout.Mode.PORTRAIT_STAGE && !twoPane && !inPip;
    }

    /**
     * The deck's rows in one column, px at {@code width}, the leftover aside (it takes what is left) but its status
     * slot kept: what the media must leave (NowPlayingFrame.mediaRoom; phone 389, the bottom row cut off under a 4:3
     * cartoon). Measured in the stage's own measure pass, from content alone: no weights read back, nothing shakes.
     */
    private int deckNeed(int width) {
        if (deck == null || player == null || deck.getParent() != player || !Boolean.TRUE.equals(leftoverUnder)) return 0;
        int inner = Math.max(0, width - deck.getPaddingLeft() - deck.getPaddingRight());
        int need = deck.getPaddingTop() + deck.getPaddingBottom() + player.getPaddingBottom();
        for (int i = 0; i < deck.getChildCount(); i++) {
            View v = deck.getChildAt(i);
            if (v == leftoverBelow || v.getVisibility() == View.GONE) continue;
            ViewGroup.MarginLayoutParams lp = (ViewGroup.MarginLayoutParams) v.getLayoutParams();
            int w = Math.max(0, inner - lp.leftMargin - lp.rightMargin);
            v.measure(View.MeasureSpec.makeMeasureSpec(w, lp.width == ViewGroup.LayoutParams.MATCH_PARENT ? View.MeasureSpec.EXACTLY : View.MeasureSpec.AT_MOST),
                    View.MeasureSpec.makeMeasureSpec(0, View.MeasureSpec.UNSPECIFIED));
            need += v.getMeasuredHeight() + lp.topMargin + lp.bottomMargin;
        }
        // The leftover keeps at least its status slot (the line and its 8 dp over the bar).
        if (status != null) need += status.getLineHeight() + dp(NowPlayingFrame.GAP_BLOCK_BAR_DP);
        return need;
    }

    /**
     * The media's box in the stage: in one column full bleed (out over the page margin to the window's edges,
     * square corners) and straight under the header; the stage keeps the height the deck leaves, so the deck sits on
     * the bottom of the screen (thumb reach) and the leftover is between the media and the title. Elsewhere centred.
     */
    private void placeMedia() {
        if (artFrame == null) return;
        boolean bleed = fullBleed();
        artFrame.setBleed(bleed);
        FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) artFrame.getLayoutParams();
        int gravity = VideoLayout.frameGravity(bleed);
        // Inset (a cover, phone 371): 16 dp from the window's edges, the page's margin or not.
        int inset = oneColumn() ? dp(MediaShape.INSET_DP) : 0;
        int start = bleed ? -col.getPaddingLeft() : oneColumn() ? inset - col.getPaddingLeft() : 0;
        int end = bleed ? -col.getPaddingRight() : oneColumn() ? inset - col.getPaddingRight() : 0;
        // Audio in one column (phone 372): 12 dp under the header, centred across.
        int top = !bleed && oneColumn() ? dp(NowPlayingFrame.GAP_UNDER_MEDIA_DP) : 0;
        if (!bleed && oneColumn()) gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
        if (lp.gravity != gravity || lp.leftMargin != start || lp.rightMargin != end || lp.topMargin != top) {
            lp.gravity = gravity;
            lp.leftMargin = start;
            lp.rightMargin = end;
            lp.topMargin = top;
            artFrame.setLayoutParams(lp);
        }
        artFrame.invalidateOutline();
    }

    /** The toggle names the face it switches to; Vol − / Vol + come up with the pad (the volume keys work in Player). */
    private void paintPadToggle() {
        if (padToggle == null || theme == null) return;
        int glyph = NowPlayingFrame.padToggle(padShown);
        if (!Integer.valueOf(glyph).equals(padToggle.getTag(R.id.dayside_np_pad_glyph))) {
            padToggle.setImageResource(glyph);
            padToggle.setTag(R.id.dayside_np_pad_glyph, glyph);
        }
        // One D-pad toggle (the owner's stop/home hierarchy): the D-pad filled in the accent while it shows, outlined
        // in ink when not; never the play mark. TalkBack: "Remote, on" / "Remote, off".
        padToggle.setImageTintList(ColorStateList.valueOf(padShown ? theme.primary : theme.ink));
        padToggle.setBackground(theme.pressable(DaysideTheme.round(0x00000000, dp(24))));
        padToggle.setContentDescription(NowPlayingFrame.padToggleSaid(padShown));
        if (homeKey != null) styleHomeKey(homeKey);
        if (deviceBox != null && volumeDownButton != null) {
            boolean chrome = !layoutMode.hidesAllChrome() && !layoutMode.overlaysControls();
            boolean vol = chrome && NowPlayingFrame.volumeButtons(zoneControls().volume, padShown);
            deviceBox.setVisibility(vol ? View.VISIBLE : View.GONE);
            DeviceSurface.Picture picture = pictureNow();
            paintPictureKeys(picture, padShown);
            if (pictureRow != null) {
                boolean any = vol || fitKey.getVisibility() == View.VISIBLE || fullscreenKey.getVisibility() == View.VISIBLE;
                pictureRow.setVisibility(any ? View.VISIBLE : View.GONE);
            }
        }
    }

    /** What the target offers (DeviceSurface.controls): its kind, and what home's screen list said of it. */
    private DeviceSurface.Controls zoneControls() {
        return DeviceSurface.controls(deviceKind(), powerOf(target), homeVolume(target), mixAdvertOf(target), capabilitiesOf(target)).forDocument(remoteReading);
    }

    /** What the screen's command handler said it takes, as home's screen list last said it (kept across opens); null when it said none. */
    private DeviceSurface.Capabilities capabilitiesOf(String id) {
        return DeviceSurface.Capabilities.parse(prefs().getString("caps:" + id, ""));
    }

    /** The D-pad's keys, only those the screen advertised (DeviceSurface.padKeys); every key when it said nothing. */
    private void paintPadKeys() {
        DeviceSurface.PadKeys keys = DeviceSurface.padKeys(deviceKind(), remote() ? capabilitiesOf(target) : null);
        int arrows = keys.arrows ? View.VISIBLE : View.INVISIBLE;
        for (View k : ringKeys) k.setVisibility(arrows);
        if (okKey != null) okKey.setVisibility(keys.ok ? View.VISIBLE : View.INVISIBLE);
        if (padRing != null) padRing.setVisibility(keys.arrows || keys.ok ? View.VISIBLE : View.INVISIBLE);
        if (backKey != null) backKey.setVisibility(keys.back ? View.VISIBLE : View.INVISIBLE);
        if (homeKey != null) homeKey.setVisibility(keys.home ? View.VISIBLE : View.INVISIBLE);
    }

    /** The screen's sound-mix advertisement, as home's screen list last said it (kept across opens); null for none. */
    private DeviceSurface.MixAdvert mixAdvertOf(String id) {
        String said = prefs().getString("mix:" + id, "");
        if (said.isEmpty()) return null;
        try { return DeviceSurface.mixAdvert(new JSONObject(said)); } catch (Exception unreadable) { return null; }
    }

    /** The screen list's power kind for a player ("device", "screen"; "" when none or not said), kept across opens. */
    private String powerOf(String id) { return prefs().getString("power:" + id, ""); }

    /** Home's picture controls for a player as a comma list ("fit,fullscreen"), kept across opens; null when never said. */
    private String pictureControlsOf(String id) {
        SharedPreferences p = prefs();
        return p.contains("controls:" + id) ? p.getString("controls:" + id, "") : null;
    }

    /** The screen list's {@code controls} as a comma list; null when the list leaves it out (an older home). */
    static String pictureControls(org.json.JSONArray list) {
        if (list == null) return null;
        java.util.List<String> words = new java.util.ArrayList<>();
        for (int i = 0; i < list.length(); i++) {
            String w = list.optString(i, "");
            if ((w.equals("fit") || w.equals("fullscreen")) && !words.contains(w)) words.add(w);
        }
        return String.join(",", words);
    }

    /** The target's picture controls beside the volume pill (DeviceSurface.picture). */
    private DeviceSurface.Picture pictureNow() {
        return DeviceSurface.picture(deviceKind(), remote() ? pictureControlsOf(target) : null);
    }

    /** The fit the screen has: its own report, else what this phone last set there ("" when neither). */
    private String fitShown() {
        if (!remoteDisplay.fit.isEmpty()) return remoteDisplay.fit;
        String mine = fitByScreen.get(target);
        return mine == null ? "" : mine;
    }

    /** The screen's fullscreen: its own report, else what this phone last set there (false when neither). */
    private boolean fullscreenShown() {
        if (remoteDisplay.fullscreen >= 0) return remoteDisplay.fullscreen == 1;
        return Boolean.TRUE.equals(fullscreenByScreen.get(target));
    }

    /** The screen list says home steps this player's hardware volume. */
    private boolean homeVolume(String id) { return prefs().getBoolean("volume:" + id, false); }

    /**
     * The device's own controls: the header's D-pad toggle for a screen (in search's place), Vol − / Vol + under
     * the context block while the pad is up, and which faces the control zone holds.
     */
    private void renderDevice(DeviceSurface.Kind kind) {
        DeviceSurface.Controls controls = DeviceSurface.controls(kind, powerOf(target), homeVolume(target), mixAdvertOf(target), remote() ? capabilitiesOf(target) : null)
                .forDocument(remote() ? remoteReading : null);
        paintPadKeys();
        boolean chrome = !layoutMode.hidesAllChrome() && !layoutMode.overlaysControls();
        if (!controls.pad && padShown) showPad(false);
        // A screen's D-pad toggle in the header, beside More (search is More's on every device).
        // Not while a document has the zone: there is no other face to switch to until it closes.
        boolean toggle = controls.pad && chrome && !readingUp();
        padToggle.setVisibility(toggle ? View.VISIBLE : View.GONE);
        // Power is ⋮'s "Turn off <screen>…" (it asks first), never a bare button. Vol − / Vol + only with the pad up.
        paintPadToggle();
        // A speaker's volume is its session's: pressable once its player offers it, as the volume keys are.
        boolean volumeLive = controls.volumePath != DeviceSurface.VolumePath.SESSION || can(Player.COMMAND_SET_DEVICE_VOLUME_WITH_FLAGS);
        if (volumeDownButton.isEnabled() != volumeLive) { enable(volumeDownButton, volumeLive); enable(volumeUpButton, volumeLive); }
        String name = targetName;
        volumeDownButton.setContentDescription("Volume down, " + name);
        volumeUpButton.setContentDescription("Volume up, " + name);
        paintReading(controls.reading);
        syncFaces(false);
        syncPages();
    }

    /** The header's search: on a screen or speaker it is scoped to it (a result tapped there plays on it). */
    private void openSearch() {
        note("device.search", "scoped", DeviceSurface.scopedSearch(deviceKind()));
        if (DeviceSurface.scopedSearch(deviceKind())) BrowseActivity.searchOn(this, target, targetName);
        else BrowseActivity.search(this, "", "");
    }

    /** The picker's rows: this phone, then every screen and speaker home lists (or the phone home's last list). */
    private List<TargetPicker.Target> pickerTargets() {
        if (screens.isEmpty() || !screensProblem.isEmpty()) loadScreens();
        List<TargetPicker.Target> targets = new ArrayList<>();
        targets.add(new TargetPicker.Target(LOCAL, "This phone", ""));
        // Not loaded yet: the screens the phone home last saw; each row's own check tells if it is there.
        targets.addAll(knownTargets());
        return targets;
    }

    /** This phone's tile: what plays here, as a screen's tile says it (DeviceTile); null when nothing does. */
    private dev.daysidestation.dayside.shellkit.DeviceTileModel.NowPlaying phoneNow() {
        QueueController q = QueueController.live();
        QueueModel.Entry<MediaItem> now = q == null ? null : q.model().nowEntry();
        if (now == null) return null;
        MediaMetadata m = now.item.mediaMetadata;
        CharSequence t = m.title != null ? m.title : m.displayTitle;
        String art = m.artworkUri == null ? "" : m.artworkUri.toString();
        return new dev.daysidestation.dayside.shellkit.DeviceTileModel.NowPlaying(art.startsWith("https://") ? art : "",
                t == null ? "" : t.toString(), q.position(), q.duration(), q.isPlaying(), SystemClock.elapsedRealtime(), q.speed());
    }

    /**
     * The header's view switcher (A): the picker grouped This phone / Screens / Speakers, each row saying what plays
     * there. A pick only changes what this phone shows (DeviceSurface.Picker.VIEW): nothing moves, nothing stops,
     * nothing is asked.
     */
    private void openTargets() {
        note("device.view-open");
        TargetPicker.show(this, base, new TargetPicker.Purpose(NowPlayingFrame.VIEW_HEADING, "Show"), pickerTargets(), target,
                screens.isEmpty() ? "" : screensProblem, phoneNow(), media, main,
                (id, label, snapshot) -> {
                    // After a failed share the pick is where to try it again, not a switch of this screen.
                    if (starting != null && starting.shareFailed() && share != null) {
                        shareMoveName = label;
                        retryShare(LOCAL.equals(id) ? "phone" : id);
                        return;
                    }
                    if (DeviceSurface.act(DeviceSurface.Picker.VIEW, target, hasSession(), id) != DeviceSurface.Act.SHOW) return;
                    note("device.view", "to", LOCAL.equals(id) ? "local" : id);
                    switchTo(id, label, snapshot);
                });
    }

    /**
     * The bottom row's WHERE (D), "Move to…": a pick moves the session shown (its item, place, speed and quality;
     * the source stops) and the view follows it (DeviceSurface.Picker.MOVE). Asks first only when the move would
     * take a busy hub speaker from whoever uses it (DeviceSurface.moveAsks, SpeakerBusy's rule).
     */
    private void moveTo() {
        if (!hasSession()) { openTargets(); return; }
        note("device.move-open");
        // Whole queue / Just this <item> (phone 374): one shot, Whole queue on every open; only for a list of more
        // than one item played here (QueueVerbs.scopeChoice).
        moveJustItem = false;
        TargetPicker.Purpose purpose = new TargetPicker.Purpose(NowPlayingFrame.MOVE_HEADING, "Move to");
        List<TargetPicker.Target> takers = new ArrayList<>();
        for (TargetPicker.Target t : pickerTargets()) {
            // The screen it plays on stays in the list, marked, whatever it takes.
            if (t.id.equals(target) || LOCAL.equals(t.id) || DeviceSurface.takesMove(DeviceSurface.Capabilities.parse(prefs().getString("capsSaid:" + t.id, "")))) takers.add(t);
        }
        QueueController live = QueueController.live();
        MediaController mc = controller;
        if (!remote() && live != null && mc != null && QueueVerbs.scopeChoice(live.model().sourceId(),
                QueueVerbs.ahead(mc.getMediaItemCount(), mc.getCurrentMediaItemIndex())))
            purpose.withExtra(scopeToggle());
        TargetPicker.show(this, base, purpose, takers, target,
                screens.isEmpty() ? "" : screensProblem, phoneNow(), media, main, (id, label, snapshot) -> {
                    DeviceSurface.Act act = DeviceSurface.act(DeviceSurface.Picker.MOVE, target, hasSession(), id);
                    if (act == DeviceSurface.Act.NONE) return;
                    ScreenMemory.Record held = ScreenMemory.decode(snapshot);
                    boolean toSpeaker = speakerTarget(typeOf(id), id);
                    SpeakerBusy.Decision there = toSpeaker ? SpeakerBusy.decide(held == null ? null : held.snapshot()) : SpeakerBusy.Decision.SEND;
                    MediaController source = controller;
                    if (source == null || source.getCurrentMediaItem() == null) return;
                    String item = source.getCurrentMediaItem().mediaId;
                    int index = source.getCurrentMediaItemIndex();
                    MoveState.Offer go = new MoveState.Offer(() -> {
                        if (source != controller || !source.isConnected() || !movable() || isFinishing() || isDestroyed()
                                || source.getCurrentMediaItem() == null || source.getCurrentMediaItemIndex() != index
                                || !item.equals(source.getCurrentMediaItem().mediaId) || moveHolds()) return;
                        move(act, id, label, snapshot);
                    });
                    if (!DeviceSurface.moveAsks(toSpeaker, there)) { go.run(); return; }
                    note("device.move-asked", "to", targetCategory(id));
                    View host = findViewById(android.R.id.content);
                    if (!(host instanceof FrameLayout)) return;
                    dev.daysidestation.dayside.shellkit.Snack.show((FrameLayout) host, theme, DeviceSurface.moveAsksLine(label),
                            DeviceSurface.MOVE_ANYWAY, go, SpeakerBusy.OFFER_MS);
                    main.postDelayed(go::cancel, SpeakerBusy.OFFER_MS);
                });
    }

    /** Move to…'s scope, one shot: false is Whole queue (the default), true is Just this <item>. */
    private boolean moveJustItem;

    /** The two-option toggle over Move to…'s devices: "Whole queue" / "Just this <item>" (the Lexicon's word). */
    private View scopeToggle() {
        LinearLayout row = new LinearLayout(this);
        row.setPaddingRelative(dp(20), dp(4), dp(20), dp(8));
        TextView whole = new TextView(this), one = new TextView(this);
        whole.setText("Whole queue");
        one.setText(SpeedSteps.justThis(isVideo(), lexiconNow()));
        TextView[] both = { whole, one };
        Runnable paint = () -> {
            for (TextView t : both) {
                boolean on = (t == one) == moveJustItem;
                t.setSelected(on);
                t.setTextColor(on ? theme.onPrimary : theme.ink);
                t.setBackground(DaysideTheme.round(on ? theme.primary : theme.surfaceVariant, dp(18)));
                t.setContentDescription(t.getText() + (on ? ", selected" : ""));
            }
        };
        for (TextView t : both) {
            t.setGravity(Gravity.CENTER);
            t.setMinHeight(dp(40));
            t.setMaxLines(1);
            t.setEllipsize(TextUtils.TruncateAt.END);
            t.setPaddingRelative(dp(12), 0, dp(12), 0);
            t.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, NowPlayingFrame.SECONDARY_SP);
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, -2, 1);
            if (t == one) lp.setMarginStart(dp(8));
            row.addView(t, lp);
            t.setOnClickListener(v -> { moveJustItem = v == one; paint.run(); });
        }
        UiTelemetry.tag(whole, "move.scope-queue");
        UiTelemetry.tag(one, "move.scope-item");
        paint.run();
        return row;
    }

    /** A device's registry type ("speaker", "shield-tv"; "" for this phone or one not known). */
    private String targetCategory(String id) {
        return LOCAL.equals(id) ? "local" : speakerTarget(typeOf(id), id) ? "speaker" : "screen";
    }

    private String typeOf(String id) {
        for (Screen sc : screens) if (sc.id.equals(id)) return sc.type;
        return prefs().getString("type:" + id, "");
    }

    /** Carries out a move (DeviceSurface.Act): the session goes to {@code id} and the view follows it. */
    private void move(DeviceSurface.Act act, String id, String label, String snapshot) {
        MediaController c = controller;
        if (c == null || !c.isConnected() || c.getMediaItemCount() == 0) return;
        note("device.move", "act", act.name().toLowerCase(Locale.ROOT), "to", targetCategory(id));
        switch (act) {
            case HAND_OFF: {
                // This phone to a screen: the screen gets the source where it was here, at its speed; this phone pauses.
                boolean justItem = moveJustItem;
                moveJustItem = false;
                boolean longItem = longForm();
                String moveId = MoveState.newId();
                note("move.tap", "moveId", moveId, "act", "hand_off");
                QueueController phone = QueueController.live();
                if (phone == null || phone.model().nowEntry() == null || !can(Player.COMMAND_PLAY_PAUSE)) return;
                if (speakerTarget(typeOf(id), id)) {
                    String now = phone.model().nowEntry().item.mediaId;
                    String queue = justItem ? "" : QueueVerbs.wholeList(phone.model().sourceId(), now, phone.model().ahead());
                    String refusal = StartEvidence.moveRefusal(BrowseActivity.contentIdOf(now), queue);
                    if (!refusal.isEmpty()) { snack(refusal); return; }
                }
                Object entry = phone.model().nowEntry();
                int revision = phone.model().rev();
                QueueVerbs.Handed handed = QueueVerbs.handOff(this, id, media, justItem, moveId,
                        reply -> main.post(() -> moveAnswered(moveId, 1, id, label, reply)));
                if (handed == null) { snack("Could not move playback"); return; }
                note("move.source-paused", "moveId", moveId, "from", "local", "ok", true);
                // The view goes to the target at once, in this same turn: the header never shows the source again.
                switchTo(id, label, snapshot);
                beginMove(moveId, LOCAL, THIS_PHONE_IN_LINE, id, label, handed.contentId, handed.positionMs, handed.durationMs, handed.paused);
                restorePhone = () -> {
                    MoveState m = move;
                    if (m != null && m.mayRestore(phone == QueueController.live() && phone.model().nowEntry() == entry
                            && phone.model().rev() == revision && Math.abs(phone.position() - handed.positionMs) < 500,
                            phone.canResumeMove())) phone.play();
                };
                moveRequest = handed.request;
                startHandOff(id, handed, snapshot, longItem);
                holdForMove();
                return;
            }
            case PULL: {
                // A screen to this phone: a text item by the hand-back (the screen pauses first); anything else as
                // Resume on this phone, from the screen's place now, the screen paused.
                Runnable back = handBack();
                if (back != null) { switchTo(LOCAL, "This phone", null); back.run(); return; }
                MediaItem own = c.getCurrentMediaItem();
                keepScreenPlace(c, c.getMediaMetadata());
                ScreenOff.Place p = screenPlace;
                if (own == null || p == null) return;
                String from = target;
                boolean paused = !c.getPlayWhenReady();
                if (!paused && !can(Player.COMMAND_PLAY_PAUSE)) return;
                boolean video = ScreenOff.resumesAsVideo(p, placeContext);
                String moveId = MoveState.newId();
                MoveSource source = moveSource(own, from, moveId, LOCAL, "This phone", paused);
                io.execute(() -> {
                    boolean took = source.pause(() -> from.equals(target) && !isFinishing() && !isDestroyed());
                    main.post(() -> {
                        if (isFinishing() || isDestroyed() || controller != c || !from.equals(target)
                                || c.getCurrentMediaItem() == null || !own.mediaId.equals(c.getCurrentMediaItem().mediaId)) return;
                        if (!took) { snack("Could not pause playback"); return; }
                        switchTo(LOCAL, "This phone", null);
                        playHereAt(p.playId(), p.title, p.art, p.longForm, p.textKind, source.positionMs(), paused, video);
                    });
                });
                return;
            }
            case RELAY: {
                // A screen to another: a load there at the place and speed (an episode in its show's queue), the source paused.
                MediaItem own = c.getCurrentMediaItem();
                String content = own == null ? "" : BrowseActivity.contentIdOf(own.mediaId);
                if (content.isEmpty()) return;
                if (speakerTarget(typeOf(id), id)) {
                    String refusal = StartEvidence.moveRefusal(content, "");
                    if (!refusal.isEmpty()) { snack(refusal); return; }
                }
                MediaMetadata m = c.getMediaMetadata();
                String title = m.title == null ? "" : m.title.toString();
                String art = m.artworkUri == null ? "" : m.artworkUri.toString();
                long at = c.getCurrentPosition();
                long duration = Math.max(0, NodeItems.lengthMs(c.getCurrentMediaItem(), c.getDuration()));
                float rate = actualRate();
                boolean paused = !c.getPlayWhenReady();
                boolean longItem = longForm();
                String from = target, fromName = targetName;
                String moveId = MoveState.newId();
                carriedVolume = NodeItems.volumeUnread(own) ? -1 : c.getDeviceVolume();
                note("move.tap", "moveId", moveId, "act", "relay");
                // The view goes to the target at once, in this same turn: the header never shows the source again.
                switchTo(id, label, snapshot);
                beginMove(moveId, from, fromName, id, label, TextIds.leafCanonical(content), at, duration, paused);
                move.source = moveSource(own, from, moveId, id, label, paused);
                if (fitByScreen.get(from) != null) fitByScreen.put(id, fitByScreen.get(from));
                startOnScreen(new String[] { "play", content, "" }, false, title, art, longItem, at, rate, paused, moveId, from, fromName);
                holdForMove();
                return;
            }
            default:
        }
    }

    private MoveSource moveSource(MediaItem own, String device, String moveId, String toId, String toName, boolean paused) {
        Bundle extras = own.mediaMetadata.extras;
        String session = extras == null ? "" : extras.getString(MoveSource.SESSION, "");
        String occurrence = extras == null ? "" : extras.getString(MoveSource.OCCURRENCE, "");
        String dispatch = extras == null ? "" : extras.getString(MoveSource.DISPATCH, "");
        return new MoveSource(moveId, device, toId, toName, session, occurrence, dispatch, own.mediaId, paused, new MoveSource.Link() {
            public long now() { return SystemClock.elapsedRealtime(); }
            public void waitForReport() throws InterruptedException { Thread.sleep(200); }
            public JSONObject read() throws Exception {
                return new JSONObject(media.screenSession(device, SpeakerBusy.READ_MS));
            }
            public JSONObject command(JSONObject request) throws Exception {
                return new JSONObject(media.screenCommand(request, PlayBudget.SCREEN_MS));
            }
        });
    }

    /**
     * Read before leaving a screen for This phone: when the screen has a text item, the hand-back that plays it
     * here at the screen's position (a talk in Watch and read, TalkStage.opening with no screen; spec 7.7). A
     * playing screen is paused first, as a move to a screen pauses this phone, and the phone starts only once the
     * screen took the pause; refused or unanswered (a speaker another phone controls), nothing starts here and the
     * screen's own sentence says why. A paused screen's item starts here paused at its place. Null for anything else.
     */
    private Runnable handBack() {
        MediaController c = controller;
        MediaItem item = c == null || !c.isConnected() || c.getMediaItemCount() == 0 ? null : c.getCurrentMediaItem();
        String kind = NodeItems.textKind(item);
        String playIdHere = TextStage.Rules.handBackId(item == null ? null : item.mediaId, kind);
        if (playIdHere == null) return null;
        long duration = Math.max(0, NodeItems.lengthMs(item, c.getDuration()));
        final long at = NodeItems.placeUnread(item) ? -1 : TextStage.Rules.handBackAt(c.getCurrentPosition(), duration);
        final boolean screenPlays = c.getPlayWhenReady();
        final boolean canPause = can(Player.COMMAND_PLAY_PAUSE);
        final String device = target, name = targetName;
        MediaMetadata meta = item.mediaMetadata;
        final String title = meta.title == null ? "" : meta.title.toString();
        final String art = meta.artworkUri == null ? "" : meta.artworkUri.toString();
        final boolean longForm = CarControls.longForm(false, kind, "", duration);
        Log.i(TAG, "hand back a " + kind + " from " + device + " at " + at + " ms" + (screenPlays ? "" : ", paused"));
        return () -> {
            if (!screenPlays) {
                note("player.hand-back", "kind", kind, "atMs", at, "screenPlayed", false, "result", "started");
                playHereAt(playIdHere, title, art, longForm, kind, at, true);
                return;
            }
            if (!canPause) {
                handBackRefused(kind, at, "Could not send that to " + name);
                return;
            }
            // The pause may take up to PlayBudget.SCREEN_MS: a start the person makes here meanwhile (a new Starting
            // or a waiting playId: a tap in Now playing or in browse) stands. Known limit: a real recreate (font,
            // locale, density, process death) inside that window drops the ack, leaving the screen paused and
            // nothing playing here; one tap recovers.
            final long madeThen = Starting.made();
            final String playIdThen = playId;
            io.execute(() -> {
                JSONObject reply;
                try {
                    reply = new JSONObject(media.screenCommand(ScreenCommands.playWhenReady(device, false), PlayBudget.SCREEN_MS));
                } catch (Exception failed) {
                    Log.w(TAG, "hand back: pausing " + device + " failed: " + failed.getClass().getSimpleName());
                    reply = null;
                }
                String refusal = TextStage.Rules.handBackRefusal(reply, name);
                main.post(() -> {
                    // Gone meanwhile, or the person picked a screen again: nothing starts here.
                    if (remote() || isFinishing() || isDestroyed()) {
                        Log.i(TAG, "hand back: not started, this screen moved on while " + device + " answered");
                        return;
                    }
                    if (refusal != null) { handBackRefused(kind, at, refusal); return; }
                    if (!TextStage.Rules.handBackStands(madeThen, playIdThen, Starting.made(), playId)) {
                        note("player.hand-back", "kind", kind, "atMs", at, "screenPlayed", true, "screenPaused", "taken", "result", "superseded");
                        Log.i(TAG, "hand back: not started, a start was made here while " + device + " answered");
                        return;
                    }
                    note("player.hand-back", "kind", kind, "atMs", at, "screenPlayed", true, "screenPaused", "taken", "result", "started");
                    playHereAt(playIdHere, title, art, longForm, kind, at, false);
                });
            });
        };
    }

    /** The screen did not take the hand-back's pause: nothing starts here, and its own words say why. */
    private void handBackRefused(String kind, long at, String words) {
        note("player.hand-back", "kind", kind, "atMs", at, "screenPlayed", true, "screenPaused", "refused", "result", "refused");
        Log.i(TAG, "hand back refused: not started here");
        snack(words);
    }

    /** {@link #playHereNow} at a place: a text item handed back from a screen, opened on its text stage; {@code paused}: left paused there. */
    private void playHereAt(String mediaId, String title, String art, boolean longForm, String textKind, long at, boolean paused) {
        playHereAt(mediaId, title, art, longForm, textKind, at, paused, false);
    }

    /** As above; {@code video}: resolved as a video (Resume on this phone from an off screen). */
    private void playHereAt(String mediaId, String title, String art, boolean longForm, String textKind, long at, boolean paused,
                            boolean video) {
        if (remote() || mediaId == null || mediaId.isEmpty()) return;
        note("player.start", "how", "hand-back");
        Starting s = new Starting(LOCAL, mediaId, title, "", art, SystemClock.elapsedRealtime()).withTextKind(textKind);
        s.longForm = longForm;
        s.giveUpMs = PlayBudget.giveUpMs(PayloadReady.now(PayloadMedia.PORT).ready());
        starting = s;
        main.postDelayed(this::render, Starting.SLOW_MS + 50);
        main.postDelayed(this::render, s.giveUpMs + 50);
        playId = mediaId;
        playShuffle = false;
        playVideo = video;
        playAt = at;
        playPaused = paused;
        playPending();
        render();
    }

    /** Keeps what the screen reports playing, its place, and its names: its off state shows them (ScreenOff). */
    private void keepScreenPlace(MediaController c, MediaMetadata meta) {
        MediaItem own = c.getCurrentMediaItem();
        if (own == null || own.mediaId.isEmpty() || isRequest(own.mediaId)) return;
        CharSequence name = meta == null ? null : meta.title != null ? meta.title : meta.displayTitle;
        Uri artUri = meta == null ? null : meta.artworkUri;
        screenPlace = new ScreenOff.Place(target, own.mediaId, name == null ? "" : name.toString(),
                artUri == null ? "" : artUri.toString(), NodeItems.isVideo(own), longForm(), NodeItems.textKind(own),
                NodeItems.placeUnread(own) ? -1 : c.getCurrentPosition());
        placeMeta = meta;
        placeSeries = NodeItems.series(own);
        placeMedia = NodeItems.media(own);
        placeContext = remoteContext;
    }

    /** Resume on this phone / Choose device in place of the seek row, transport and chips while the screen is off. */
    private void showOffActions(boolean on) {
        if (offActions == null) return;
        if (on) {
            showPlayerRows(false);
            // The pad drives the screen, which is off: the actions take the zone.
            if (padShown) { padAuto = false; showPad(false); }
            int words = ThemeColors.readableOn(theme.ink);
            npStyle(offResume, NowPlayingFrame.SECONDARY_SP, words, true);
            offResume.setBackground(theme.pressable(DaysideTheme.round(theme.ink, dp(12))));
            npStyle(offChoose, NowPlayingFrame.SECONDARY_SP, theme.ink, true);
            offChoose.setBackground(theme.pressable(DaysideTheme.round(theme.surfaceVariant, dp(12))));
        }
        int v = on ? View.VISIBLE : View.GONE;
        if (offActions.getVisibility() != v) offActions.setVisibility(v);
    }

    /**
     * Resume on this phone, from a screen that is off: the item here at the screen's last reported place. Its speed
     * is the course's (the session's ContextSpeed), never the screen's rate: a screen that declined 2x must not save
     * 1x over it. A text item goes as the hand-back's (its leaf).
     */
    private void resumeHere() {
        ScreenOff.Place p = screenPlace;
        if (p == null || !remote()) return;
        note("player.resume-here", "from", p.target, "atMs", p.positionMs);
        switchTo(LOCAL, "This phone", null);
        playHereAt(p.playId(), p.title, p.art, p.longForm, p.textKind, p.positionMs, false, ScreenOff.resumesAsVideo(p, placeContext));
    }

    /** ⋮: the item sheet (D17), headed by what plays now. */
    private void openMore() {
        boolean any = controller != null && controller.getMediaItemCount() > 0;
        MediaItem current = controller == null ? null : controller.getCurrentMediaItem();
        androidx.media3.common.MediaMetadata md = controller == null ? null : controller.getMediaMetadata();
        String name = md != null && md.title != null ? md.title.toString() : "";
        // A screen that plays nothing is headed by what is open on it, or by its own name.
        boolean screenOnly = remote() && !any;
        if (screenOnly) name = remoteDoing.isEmpty() ? targetName : remoteDoing;
        String by = md != null && md.artist != null ? md.artist.toString() : "";
        String cover = md != null && md.artworkUri != null ? md.artworkUri.toString() : "";
        org.json.JSONObject kept = !remote() && current != null && !current.mediaId.isEmpty() ? KeepStore.get(this).keptHolding(current.mediaId) : null;
        dev.daysidestation.dayside.shellkit.ItemSheet sheet = dev.daysidestation.dayside.shellkit.ItemSheet.of(this, "NowPlaying")
                .item(cover, screenOnly ? dev.daysidestation.dayside.shellkit.CoverGlyph.Kind.DEVICE : CoverFace.glyphKind(isVideo(), longForm() ? dev.daysidestation.dayside.shellkit.CoverGlyph.Kind.BOOK : dev.daysidestation.dayside.shellkit.CoverGlyph.Kind.TRACK),
                        name, remote() ? dev.daysidestation.dayside.shellkit.PlaceLabel.of(targetName,
                                TargetPicker.shortNameOf(knownTargets(), target), TargetPicker.prepositionOf(knownTargets(), target)) : by, kept == null ? "" : dev.daysidestation.dayside.shellkit.KeptIndex.describeNow(kept));
        // Every action for the device shown, in the owner's order (phone 381, header vs ⋮; NowPlayingFrame.moreRows):
        // Stop and go home, power and volume on a screen, quality, captions, search, then what it plays, this
        // phone's own rows, and Clear queue. Showing another device is the header's; Move is the bottom row's.
        boolean episode = any && ContextBlock.of(namesSeries, namesContext, "", namesMedia).episode();
        if (any && !quality.isEmpty() && Chrome.showsQuality(kind()))
            sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_tune, "Format", quality, () -> { });
        ContextQuality q = remote() || !isVideo() ? null : DaysideMediaService.qualityNow();
        ContextQuality.Answer qa = q == null ? null : q.answer();
        boolean qualityInRow = qualityButton != null && qualityButton.getVisibility() == View.VISIBLE;
        DeviceSurface.Controls controls = remote() ? zoneControls() : null;
        NowPlayingFrame.More m = new NowPlayingFrame.More();
        m.screen = remote();
        m.power = controls != null && controls.power;
        m.volume = controls != null && controls.volume;
        // Picture stays ⋮'s row only where home's screen list does not say (an older home); else it is beside the volume.
        m.picture = remote() && isVideo() && pictureNow().fitInMore;
        m.quality = qa != null && qa.choosable() && !qualityInRow;
        m.captions = any && hasCaptions();
        m.session = any;
        m.episode = episode;
        m.iconRow = !isVideo();
        m.repeatInMore = m.iconRow && !NowPlayingFrame.audioSlots(audioKindNow(), any && !NodeItems.textKind(controller == null ? null : controller.getCurrentMediaItem()).isEmpty()).contains("repeat");
        m.lyrics = !lyrics.isEmpty();
        MediaFacts facts = any ? mediaNow() : MediaFacts.NONE;
        boolean onlySeason = OneSeason.onlySeason(NodeItems.series(current));
        List<Relations.Target> goTo = GoTo.list(facts.relations(), onlySeason);
        String contentId = current == null ? "" : BrowseActivity.contentIdOf(current.mediaId);
        m.goTo = !goTo.isEmpty();
        m.clearable = can(Player.COMMAND_CHANGE_MEDIA_ITEMS);
        String shortName = TargetPicker.shortNameOf(knownTargets(), target);
        note("player.more-open", "device", remote() ? target : "local");
        // What the app on the screen offers comes first: it is about what is on now.
        if (remote()) for (DeviceSurface.AppControl c : remoteControls)
            sheet.row(c.icon(), c.row(), "", () -> { if (c.confirm) confirmControl(c); else control(c, false); });
        for (String row : NowPlayingFrame.moreRows(m)) {
            switch (row) {
                case "stop-home":
                    if (!stopLocked()) sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_stop,
                            speakerStop() ? "Stop on " + shortName : NowPlayingFrame.stopHomeRow(shortName), () -> goHome(null, "more"));
                    break;
                case "power": {
                    // "Turn off Office Screen…" asks first, naming it; an off one is turned on without asking.
                    String reach = remoteReach;
                    sheet.row(R.drawable.dayside_np_power, DeviceSurface.powerRow(targetName, reach), "", () -> {
                        if (DeviceSurface.powerAsks(reach)) confirmPowerOff(); else powerTapped(null);
                    });
                    break;
                }
                case "volume-down":
                    sheet.row(R.drawable.dayside_np_volume_down, "Volume down", () -> volumeTapped(null, false));
                    break;
                case "volume-up":
                    sheet.row(R.drawable.dayside_np_volume_up, "Volume up", () -> volumeTapped(null, true));
                    break;
                case "picture":
                    // How the picture meets that screen: each tap goes to the next (Fit, Zoom, Fill) and is kept for the
                    // screen, so a Move carries it to the next one.
                    sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_tune, "Picture",
                            NowPlayingFrame.fitWord(fitByScreen.get(target)), this::cycleFit);
                    break;
                case "quality":
                    sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_tune, "Quality", QualityRows.summary(qa, q.decided(), lexiconNow()), this::chooseQuality);
                    break;
                case "captions":
                    sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_tune, "Captions", captionsOn() ? "On" : "Off", this::toggleCaptions);
                    break;
                case "search":
                    sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_search,
                            remote() ? "Search on " + targetName : "Search", remote() ? "Plays there" : "", this::openSearch);
                    if (stage == Stage.TEXT) sheet.row(R.drawable.dayside_np_text, "Text size", "", () -> textStage.showSizes(null));
                    break;
                case "shuffle": {
                    ShuffleControl sc = shuffleControl(true, MediaKind.controls(kind()).jumps);
                    boolean on = controller.getShuffleModeEnabled();
                    if (sc.slot != ShuffleControl.Slot.NONE)
                        sheet.row(R.drawable.dayside_np_shuffle, "Shuffle", sc.works ? (on ? "On" : "Off") : sc.refusal(targetName), this::shuffleTapped);
                    break;
                }
                case "repeat": {
                    if (!can(Player.COMMAND_SET_REPEAT_MODE)) break;
                    int mode = controller.getRepeatMode();
                    sheet.row(R.drawable.dayside_np_repeat, "Repeat", mode == Player.REPEAT_MODE_ONE ? "One"
                            : mode == Player.REPEAT_MODE_ALL ? "All" : "Off", this::cycleRepeat);
                    break;
                }
                case "lyrics":
                    sheet.row(R.drawable.dayside_np_lyrics, stage == Stage.LYRICS ? "Hide the lyrics" : "Lyrics",
                            () -> setStage(stage == Stage.LYRICS ? Stage.ART : Stage.LYRICS));
                    break;
                case "go-to":
                    GoTo.rows(sheet, goTo, to -> openTarget(to, facts, contentId, onlySeason));
                    break;
                case "phone":
                    phoneRows(sheet, any, current, kept);
                    break;
                case "clear-queue":
                    sheet.destructive(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_clear_all, "Clear queue", this::confirmClear);
                    break;
                default:
            }
        }
        if (kept != null) sheet.destructive(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_delete, "Remove from this phone", () -> {
            note("download.remove.tap");
            KeepStore.get(this).remove(kept.optString("contentId"), this::say);
        });
        sheet.show();
    }

    /** ⋮'s rows for this phone's own player: sleep timer, text size, progress bar, keep, crossfade. */
    private void phoneRows(dev.daysidestation.dayside.shellkit.ItemSheet sheet, boolean any, MediaItem current, org.json.JSONObject kept) {
        if (!remote() && (any || SleepTimer.isSet())) sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_timer, "Sleep timer", SleepTimer.isSet() ? SleepTimer.describeNow() : "", this::chooseSleep);
        if (!chapters.isEmpty()) sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_progress_bar, "Progress bar",
                barMode() == BarScope.Mode.BOOK ? "Whole book" : "Chapter", this::chooseBarMode);
        // Keep on this phone: the collection now playing (its list, or the track's album).
        // A video is never kept (it streams from home): no Keep row, and nothing that says why.
        if (!remote() && current != null && !current.mediaId.isEmpty() && MediaKind.keepable(kind())) {
            if (kept == null) sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_download, "Keep on this phone", () -> keepHere(current));
            else {
                if (dev.daysidestation.dayside.shellkit.KeptIndex.retryable(kept)) sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_replay, "Retry", () -> {
                    note("download.retry.tap");
                    KeepStore.get(this).retry(kept.optString("contentId"), this::say);
                });
                sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_on_phone, "On this phone", dev.daysidestation.dayside.shellkit.KeptIndex.describeNow(kept), () -> DownloadsActivity.open(this));
            }
        }
        // Crossfade between songs: this phone's player only (a screen decides its own).
        if (!remote() && MediaKind.controls(kind()).crossfade)
            sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_tune, "Crossfade", crossfadeLabel(crossfadeSeconds()), this::chooseCrossfade);
    }

    /** The item has captions to choose (a text track), and the player takes a track choice. */
    private boolean hasCaptions() {
        MediaController c = controller;
        return c != null && can(Player.COMMAND_SET_TRACK_SELECTION_PARAMETERS) && can(Player.COMMAND_GET_TRACKS)
                && c.getCurrentTracks().containsType(C.TRACK_TYPE_TEXT);
    }

    private boolean captionsOn() {
        MediaController c = controller;
        return c != null && !c.getTrackSelectionParameters().disabledTrackTypes.contains(C.TRACK_TYPE_TEXT)
                && c.getCurrentTracks().isTypeSelected(C.TRACK_TYPE_TEXT);
    }

    /** Captions on or off: the text tracks, enabled (the player picks one) or disabled. */
    private void toggleCaptions() {
        MediaController c = controller;
        if (c == null) return;
        boolean on = !captionsOn();
        note("player.captions", "on", on);
        c.setTrackSelectionParameters(c.getTrackSelectionParameters().buildUpon()
                .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !on)
                .setPreferredTextLanguage(on ? java.util.Locale.getDefault().getLanguage() : null).build());
    }

    /** Keeps the collection {@code item} belongs to: its household list when it came from one, its album otherwise. */
    private void keepHere(MediaItem item) {
        if (item == null || !KeepRules.mayKeep(NodeItems.isVideo(item))) return;
        String list = NodeItems.listId(item);
        String id = list.contains(":") ? "c:" + list : "p:" + item.mediaId;
        note("download.keep.tap", "fromList", !list.isEmpty());
        CharSequence named = item.mediaMetadata.albumTitle != null ? item.mediaMetadata.albumTitle : item.mediaMetadata.title;
        // A chapter, a talk, a poem or a hymn: the item or its book, conference or collection (readalong spec 6.1, 12).
        String textKind = NodeItems.textKind(item);
        if (!textKind.isEmpty()) {
            String title = item.mediaMetadata.title == null ? "" : item.mediaMetadata.title.toString();
            String album = item.mediaMetadata.albumTitle == null ? "" : item.mediaMetadata.albumTitle.toString();
            Uri art = item.mediaMetadata.artworkUri;
            KeepFlow.chooseText(this, item.mediaId, title, textKind, KeepChoices.textWhole(textKind, item.mediaId, list),
                    KeepChoices.textWholeName(textKind, title, album), list, art == null ? "" : art.toString());
            return;
        }
        if (longForm()) { KeepFlow.start(this, id, named == null ? "" : named.toString()); return; }
        // Music: this track, or its album (or the playlist it plays from), and mobile data this time when held to Wi-Fi.
        CharSequence track = item.mediaMetadata.title;
        Uri cover = item.mediaMetadata.artworkUri;
        KeepFlow.choose(this, "p:" + item.mediaId, track == null ? "" : track.toString(), named == null ? "" : named.toString(),
                "track", list.contains(":") ? list : "", cover == null ? "" : cover.toString());
    }


    private void say(String line) {
        if (isFinishing() || isDestroyed()) return;
        QueueSnackbar.show(this, line, null);
    }

    /**
     * The speed for long items in the speed sheet (D19) over the speed button: it applies as
     * it moves. At its top, "Playing at 2×" (the target's actual rate) and what home remembers
     * for the course, asked afresh on each open. On this phone the session posts the speed to
     * home as this collection's choice once it rests (ContextSpeed.QUIET_MS) or when the sheet
     * closes (ContextSpeed.ACTION_SETTLE), and keeps it on this phone only when home did not
     * save it; on a screen the speed picked is posted as the course's choice when the sheet
     * closes (ContextSpeed.record, the book page's path). Music stays at its decided speed.
     */
    /**
     * The speed slot: the speed sheet. On a screen that cannot take a speed (a live stream, an embed, a locked rate)
     * the tap still answers: the status line says so (never a dead slot).
     */
    private void speedTapped() {
        if (controller == null) return;
        if (remote() && !can(Player.COMMAND_SET_SPEED_AND_PITCH)) {
            note("player.speed-refused", "why", "not-offered");
            say("Speed can\u2019t change on " + targetName);
            return;
        }
        chooseSpeed();
    }

    private void chooseSpeed() {
        if (controller == null) return;
        closeSpeedSheet();
        MediaItem item = controller.getCurrentMediaItem();
        final String contentId = item == null ? "" : item.mediaId;
        askRemembered(contentId, remote() || item == null ? "" : NodeItems.listId(item), true);
        float opened = remote() ? remoteRate[0] : controller.getPlaybackParameters().speed;
        final float[] picked = { -1f };
        // The one speed control (SpeedControl, as the playback options sheet's), with one scope line from the lexicon.
        String scope = remote() ? (contentId.isEmpty() ? "" : SpeedSteps.screenLine(isVideo(), lexiconNow())) : SpeedSteps.scopeLine(speedScope(), lexiconNow());
        SpeedControl.Sheet sheet = SpeedControl.sheet(this, speedButton, opened > 0 ? opened : 1f, scope, s -> {
            if (controller == null) return;
            controller.setPlaybackSpeed(s);
            picked[0] = s;
            note("player.speed", "speed", s);
            main.postDelayed(this::render, 150);
        });
        speedSheet = sheet;
        sheet.onClose(() -> {
            if (speedSheet == sheet) speedSheet = null;
            settleSpeed(contentId, picked[0]);
        });
    }

    /**
     * The speed sheet closed: this phone's session posts the speed chosen in it now. On a screen the rate picked
     * there is posted to home for the course (ContextSpeed.record; the screen keeps no memory of its own, and
     * nothing is kept on this phone for it: the item has no local key).
     */
    private void settleSpeed(String contentId, float picked) {
        MediaController c = controller;
        if (c == null) return;
        if (!remote()) {
            SessionCommand settle = new SessionCommand(ContextSpeed.ACTION_SETTLE, Bundle.EMPTY);
            if (c.isSessionCommandAvailable(settle)) c.sendCustomCommand(settle, Bundle.EMPTY);
            return;
        }
        if (picked <= 0 || contentId.isEmpty() || isRequest(contentId) || io == null) return;
        final android.content.Context app = getApplicationContext();
        final float rate = LongForm.clampSpeed(picked);
        io.execute(() -> {
            ContextSpeed.Saved saved = ContextSpeed.record(new ContextSpeed.Item(contentId, "", "", true, true), rate,
                    new PayloadSettings(media), SettingsCache.get(app),
                    new PrefsSpeedMemory(app.getSharedPreferences(LongFormPolicy.PREFS, MODE_PRIVATE)));
            main.post(() -> {
                note("player.speed-remembered", "speed", rate, "saved", saved.toString());
                if (!saved.saved() || !contentId.equals(rememberedFor)) return;
                rememberedRate = rate;
                rememberedAnswer = new ContextSpeed.Answer(rate, "remembered", "", "");
                rememberedAnswered = true;
                render();
            });
        });
    }

        /** What the session remembers the speed for: nothing on a screen (it keeps no speed memory), else the video or the book. */
    private SpeedSteps.Scope speedScope() {
        if (remote()) return SpeedSteps.Scope.NONE;
        if (isVideo()) return SpeedSteps.Scope.VIDEO;
        return longForm() ? SpeedSteps.Scope.BOOK : SpeedSteps.Scope.NONE;
    }

    /**
     * An open speed sheet shows the speed of the player and item it opened on; when either changes
     * (another target, the next item) it closes rather than show a value that is no longer playing.
     */
    private void closeSpeedSheet() {
        SpeedControl.Sheet s = speedSheet;
        speedSheet = null;
        if (s != null) s.dismiss();
    }

    /** The speed sheet open now, if any (closed when the player or item changes). */
    private SpeedControl.Sheet speedSheet;

    private static final int[] SLEEP_MINUTES = { 0, 15, 30, 45, 60, SleepTimer.END_OF_ITEM };

    /** Pause later: in N minutes or at the end of this item. Set in the phone's session, so it holds with the screen closed. */
    private int crossfadeSeconds() {
        android.content.SharedPreferences p = getSharedPreferences(CrossfadeEngine.PREFS, MODE_PRIVATE);
        Integer chosen = p.contains(CrossfadeEngine.KEY_CHOSEN) ? p.getInt(CrossfadeEngine.KEY_CHOSEN, Crossfade.DEFAULT_SEC) : null;
        Integer deviceDefault = p.contains(CrossfadeEngine.KEY_DEFAULT) ? p.getInt(CrossfadeEngine.KEY_DEFAULT, Crossfade.DEFAULT_SEC) : null;
        return Crossfade.seconds(chosen, deviceDefault);
    }

    private static String crossfadeLabel(int seconds) {
        return seconds <= 0 ? "Off" : seconds + " s";
    }

    /** Off or a length; kept on this phone and wins over the household default. Songs only, never books. */
    private void chooseCrossfade() {
        // A choice among lengths is a sheet (the design system: a bottom sheet on a phone, a dialog
        // on a wide window), the chosen one checked as the Progress bar sheet does.
        int now = crossfadeSeconds();
        dev.daysidestation.dayside.shellkit.ItemSheet sheet = dev.daysidestation.dayside.shellkit.ItemSheet.of(this, "NowPlaying")
                .heading("Crossfade between songs", "Kept on this phone");
        for (int choice : Crossfade.CHOICES) {
            final int sec = choice;
            sheet.row(sec == now ? dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_check : dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_tune,
                    crossfadeLabel(sec), sec == now ? "Chosen" : null, () -> {
                        getSharedPreferences(CrossfadeEngine.PREFS, MODE_PRIVATE).edit().putInt(CrossfadeEngine.KEY_CHOSEN, sec).apply();
                        note("player.crossfade", "seconds", sec);
                    });
        }
        sheet.show();
    }

    /** Once per automatic step down: "Auto switched to 480p" with Keep 720p, for 6 s (StepDownPrompt). */
    private final StepDownPrompt stepDownPrompt = new StepDownPrompt();

    /** This phone's video stepped down a moment ago: the short message over the transport, its Keep the sheet's. */
    private void promptStepDown() {
        MediaController c = controller;
        if (c == null || remote() || !isVideo()) return;
        ContextQuality q = DaysideMediaService.qualityNow();
        MediaItem item = c.getCurrentMediaItem();
        if (q == null || item == null) return;
        java.util.List<Long> steps = q.stepsAt();
        long ago = steps.isEmpty() ? Long.MAX_VALUE : SystemClock.elapsedRealtime() - steps.get(steps.size() - 1);
        String to = ContextQuality.qualityId(q.playing());
        StepDownPrompt.Shown shown = stepDownPrompt.check(item.mediaId, q.steppedDown(), steps.size(), ago,
                to == null ? "" : to, q.keepLabelQuality());
        if (shown == null) return;
        note("player.quality-stepped", "to", to, "keep", q.keepLabelQuality());
        QueueSnackbar.show(this, shown.words, shown.action, "quality.keep", () -> sendQuality(QualityRows.KEEP));
    }

    /** A quality choice for this phone's session (ContextQuality.ACTION_CHOOSE): a rung, Auto, Audio only, or Keep. */
    private void sendQuality(String id) {
        Bundle args = new Bundle();
        args.putString(ContextQuality.ARG_QUALITY, id);
        SessionCommand choose = new SessionCommand(ContextQuality.ACTION_CHOOSE, Bundle.EMPTY);
        MediaController now = controller;
        if (now != null && now.isSessionCommandAvailable(choose)) now.sendCustomCommand(choose, args);
        note("player.quality", "quality", id);
        main.postDelayed(this::render, 300);
    }

    /**
     * The quality sheet: the one quality control (QualityControl: Auto, the rungs the video announced, Audio only).
     * A change applies now (a swap in place) and is posted to home as this collection's choice
     * (ContextQuality.ACTION_CHOOSE).
     */
    private void chooseQuality() {
        ContextQuality q = DaysideMediaService.qualityNow();
        ContextQuality.Answer a = q == null ? null : q.answer();
        MediaController c = controller;
        if (a == null || c == null || remote()) return;
        boolean stepped = q.steppedDown();
        String why = stepped ? QualityRows.STEPPED : QualityRows.reason(a, lexiconNow());
        // The one quality control (QualityControl, as the playback options sheet's): one line saying why it plays at
        // what it plays, else what keeps the choice, from the lexicon.
        QualityControl.sheet(this, why.isEmpty() ? lexiconNow().scoped(SpeedSteps.VERB) : "Now: " + why, a.options, q.decided(), q.playing(), this::sendQuality);
    }

    private void chooseSleep() {
        boolean chaptered = !remote() && !chapters.isEmpty() && controller != null;
        String[] labels = chaptered
                ? new String[] { "Off", "15 minutes", "30 minutes", "45 minutes", "1 hour", "End of chapter", "At the end of this" }
                : new String[] { "Off", "15 minutes", "30 minutes", "45 minutes", "1 hour", "At the end of this" };
        new AlertDialog.Builder(this, DaysideTheme.alert())
                .setTitle("Sleep timer")
                .setItems(labels, (d, which) -> {
                    if (controller == null) return;
                    Bundle args = new Bundle();
                    int minutes;
                    if (chaptered && which == 5) {
                        minutes = SleepTimer.END_OF_CHAPTER;
                        args.putLong(SleepTimer.ARG_AT_MS, chapters.endAt(controller.getCurrentPosition()));
                        note("sleep.end-of-chapter", "chapter", chapters.indexAt(controller.getCurrentPosition()) + 1);
                    } else {
                        minutes = SLEEP_MINUTES[chaptered && which == 6 ? 5 : which];
                    }
                    args.putInt(SleepTimer.ARG_MINUTES, minutes);
                    controller.sendCustomCommand(new SessionCommand(SleepTimer.ACTION, Bundle.EMPTY), args);
                    note("player.sleep", "minutes", minutes);
                    main.postDelayed(this::render, 200);
                })
                .show();
    }

    private boolean speakerStop() { return remote() && speakerTarget(typeOf(target), target); }

    private boolean stopLocked() { return locks(remoteLocked, speakerStop() ? "transport" : "input"); }

    /** Pill, sheet and pad share one command. The watched session reports idle after Stop. */
    private void goHome(View v, String from) {
        if (!remote() || stopLocked()) return;
        if (v != null) tick(v);
        note("device.stop-home", "from", from);
        String action = NowPlayingFrame.stopAction(speakerStop());
        if (NowPlayingFrame.HOME_INPUT.equals(action)) press(NowPlayingFrame.HOME_INPUT, null);
        else send("transport", action, null, null);
    }

    /** The paused stop pill (a screen's player view): shown only while paused, in its reserved slot under the transport. */
    private void renderStopHome() {
        if (stopHome == null) return;
        MediaController c = controller;
        boolean screenPlayer = remote() && c != null && c.getMediaItemCount() > 0 && startShownFor.isEmpty();
        boolean paused = c != null && !c.getPlayWhenReady();
        int v = NowPlayingFrame.stopHomeVisibility(screenPlayer, paused && !stopLocked());
        int slot = v == View.GONE ? View.GONE : View.VISIBLE;
        if (stopSlot.getVisibility() != slot) stopSlot.setVisibility(slot);
        if (stopHome.getVisibility() != v) stopHome.setVisibility(v);
        String label = speakerStop() ? "Stop" : NowPlayingFrame.STOP_HOME;
        if (!label.contentEquals(stopHome.getText())) stopHome.setText(label);
        stopHome.setContentDescription(label + " on " + targetName);
    }

    private FrameLayout stopSlot;
    private TextView stopHome;

    private void cycleRepeat() {
        int m = controller.getRepeatMode();
        controller.setRepeatMode(m == Player.REPEAT_MODE_OFF ? Player.REPEAT_MODE_ALL
                : m == Player.REPEAT_MODE_ALL ? Player.REPEAT_MODE_ONE : Player.REPEAT_MODE_OFF);
    }

    /** "Turn off Office Screen? Playback stops there." Cancel dismisses; Turn off sends home the power command. */
    private void confirmPowerOff() {
        final String device = target, name = targetName;
        note("device.power-ask", "target", device);
        new AlertDialog.Builder(this, DaysideTheme.alert())
                .setTitle("Turn off " + name + "?")
                .setMessage(DeviceSurface.powerOffAsk(name))
                .setPositiveButton("Turn off", (d, w) -> {
                    if (!device.equals(target)) return;
                    // The resume point: where the screen was when it was turned off.
                    MediaController c = controller;
                    if (c != null && c.getMediaItemCount() > 0) keepScreenPlace(c, c.getMediaMetadata());
                    powerTapped(null);
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    /** "End workout on Garage?" for a control its app says to ask about. */
    private void confirmControl(DeviceSurface.AppControl c) {
        final String device = target;
        new AlertDialog.Builder(this, DaysideTheme.alert())
                .setMessage(c.question(targetName))
                .setPositiveButton(c.label, (d, w) -> { if (device.equals(target)) control(c, true); })
                .setNegativeButton("Cancel", null)
                .show();
    }

    private void control(DeviceSurface.AppControl c, boolean confirmed) {
        try {
            sendWith("activity", c.id, new JSONObject().put("activityId", c.activityId).put("confirmed", confirmed), c.id, c.waitMs());
        } catch (org.json.JSONException impossible) { throw new IllegalStateException(impossible); }
    }

    private void confirmClear() {
        if (controller == null) return;
        new AlertDialog.Builder(this, DaysideTheme.alert())
                .setMessage(remote() ? "Clear the queue on " + targetName + "?" : "Clear the queue?")
                .setPositiveButton("Clear", (d, w) -> {
                    if (controller != null) controller.clearMediaItems();
                    setStage(Stage.ART);
                })
                .setNegativeButton("Cancel", null)
                .show();
    }

    /**
     * While a screen is the target, the volume keys set its volume (Jellyfin hides its
     * slider where there are physical keys). On this phone they stay the phone's.
     * Which volume (DeviceSurface.keyVolumePath): a screen whose mix says output steps its
     * hardware (home's step, as the rail's Vol ±), one that says master steps its Master,
     * anything else its session volume, as before.
     */
    @Override public boolean onKeyDown(int keyCode, KeyEvent event) {
        boolean up = keyCode == KeyEvent.KEYCODE_VOLUME_UP, down = keyCode == KeyEvent.KEYCODE_VOLUME_DOWN;
        if ((up || down) && remote()) {
            boolean unread = controller != null && NodeItems.volumeUnread(controller.getCurrentMediaItem());
            switch (DeviceSurface.keyVolumePath(deviceKind(), homeVolume(target), mixAdvertOf(target), unread)) {
                case HOME_STEP:
                case MIX_MASTER:
                    // volumeTapped follows zoneControls(), whose path is the same for these two.
                    volumeTapped(null, up);
                    return true;
                case SESSION:
                    if (stepSessionVolume(up)) return true;
                    break;
                default:
                    break;
            }
        }
        return super.onKeyDown(keyCode, event);
    }

    /**
     * One volume step through the target's session (the volume keys, and a speaker's rail buttons): false when
     * the target is this phone or its player does not offer volume.
     */
    private boolean stepSessionVolume(boolean up) {
        if (!remote() || !can(Player.COMMAND_SET_DEVICE_VOLUME_WITH_FLAGS)) return false;
        // The level is worked out from the one before and set outright, so what the line
        // says, the player's placeholder and what the screen is asked for are one number.
        int level = Math.max(0, Math.min(100, controller.getDeviceVolume() + (up ? 1 : -1) * ScreenCommands.VOLUME_STEP));
        controller.setDeviceVolume(level, 0);
        volumeLine = "Volume " + level + " " + TargetPicker.placeOf(knownTargets(), target, targetName);
        main.removeCallbacks(clearVolumeLine);
        main.postDelayed(clearVolumeLine, 1500);
        render();
        return true;
    }

    // ── the D-pad: the phone as a TV remote for a screen-framework screen ─────

    /**
     * The person's switch between the player and the D-pad (the switch, a swipe on the zone, a remote row's
     * EXTRA_PAD): the face that is up. A pad the person chose is never put away by the zone itself.
     */
    private void showPad(boolean on) {
        padAuto = false;
        if (on) padTucked = false;
        showPad(on, false);
    }

    /**
     * Switches the control zone between the player face and the D-pad face (DeviceSurface): one box, the two
     * faces crossfading in it, so nothing outside the zone moves. {@code auto}: the zone did it (a bare deck).
     */
    private void showPad(boolean on, boolean auto) {
        boolean want = on && remote() && zoneControls().pad;
        // The queue and the text stage take the deck away: the pad comes up over the cover.
        if (want && (stage == Stage.QUEUE || stage == Stage.TEXT)) setStage(Stage.ART);
        boolean was = padShown;
        padShown = want;
        syncFaces(was != padShown);
        // The toggle names the other face; the volume buttons follow the pad.
        paintPadToggle();
        if (was != padShown) {
            note("device.pad", "open", padShown, "auto", auto);
            Log.i(TAG, "now playing pad " + (padShown ? "shown" : "hidden") + (auto ? " by the zone" : "") + " for " + target);
            render();
        }
    }

    /** One crossfade between the faces, the same both ways. */
    private static final long FACE_MS = 120;
    /** The visibility each face was last sent to (-1: not yet), so a render never restarts a running fade. */
    private int playerWant = -1, padWant = -1, readingWant = -1;

    /** The control zone is on the page, not laid over a picture in fullscreen or left out of a small window. */
    private boolean zoneOnPage() { return !layoutMode.hidesAllChrome() && !layoutMode.overlaysControls(); }

    /** A document is open on the screen and has the zone (DeviceSurface.face). */
    private boolean readingUp() {
        return remote() && zoneOnPage() && DeviceSurface.face(zoneControls(), padShown, remoteReading) == DeviceSurface.Face.READING;
    }

    /**
     * The zone's faces as DeviceSurface.faces says: one not up is INVISIBLE (a screen), one the target does not
     * have GONE (or the controls laid over a picture). {@code animate}: crossfade, else set at once. The reading
     * face always crossfades: it comes and goes with the document, not with a tap here.
     */
    private void syncFaces(boolean animate) {
        if (controlZone == null) return;
        boolean here = remote() && zoneOnPage();
        DeviceSurface.Controls controls = zoneControls();
        int[] vis = DeviceSurface.faces(here && controls.pad, padShown, here && (controls.reading.any() || readingUp()), readingUp());
        boolean document = readingWant != -1 && (readingWant == View.VISIBLE) != (vis[2] == View.VISIBLE);
        playerWant = fade(playerFace, playerWant, vis[0], animate || document);
        padWant = fade(pad, padWant, vis[1], animate || document);
        readingWant = fade(readingFace, readingWant, vis[2], animate || document);
        applyDrawer();
    }

    private int fade(View face, int was, int want, boolean animate) {
        if (was == want) return want;
        face.animate().cancel();
        if (want == View.VISIBLE) {
            face.setVisibility(View.VISIBLE);
            if (animate) face.animate().alpha(1f).setDuration(FACE_MS).start();
            else face.setAlpha(1f);
        } else if (animate && was == View.VISIBLE) {
            face.animate().alpha(0f).setDuration(FACE_MS).withEndAction(() -> {
                if ((face == pad ? padWant : face == readingFace ? readingWant : playerWant) == want) face.setVisibility(want);
            }).start();
        } else {
            face.setAlpha(0f);
            face.setVisibility(want);
        }
        return want;
    }

    /** The player face's rows: shown, or GONE (a bare deck on this phone or a speaker, which have no pad). */
    private void showPlayerRows(boolean on) {
        int v = on ? View.VISIBLE : View.GONE;
        for (View row : new View[] { seekRow, transport }) if (row.getVisibility() != v) row.setVisibility(v);
        if (bottom.getVisibility() != v) bottom.setVisibility(v);
    }

    /** The speed slot: the rate ("2×") as its glyph, one line, centred. */
    private TextView chip(String tag) {
        TextView v = new TextView(this);
        v.setGravity(Gravity.CENTER);
        v.setSingleLine(true);
        v.setEllipsize(TextUtils.TruncateAt.END);
        v.setAllCaps(false);
        v.setPadding(dp(Space.S), 0, dp(Space.S), 0);
        UiTelemetry.tag(v, tag);
        return v;
    }

    /** The icon row's speed (phone 374): an icon slot like its neighbours, the rate ("2×") as the glyph; amber for a warning. */
    private void paintChip(TextView v, boolean warn) {
        if (theme == null || v == null) return;
        npStyle(v, NowPlayingFrame.SPEED_GLYPH_SP, warn ? theme.attention : theme.ink, true);
        v.setCompoundDrawablesRelative(null, null, null, null);
        v.setPadding(0, 0, 0, 0);
        v.setBackground(null);
    }

    /**
     * Quality, the icon row's slot (NowPlayingFrame.videoSlots): this phone's video, when its quality can change.
     * A screen does not report it, and auto alone is no choice (ContextQuality.Answer.choosable): no slot, never an
     * empty sheet. A step down tints it amber.
     */
    private void renderQualitySlot() {
        if (qualityButton == null) return;
        MediaController c = controller;
        QualityChip chip = null;
        if (c != null && isVideo() && !remote()) {
            ContextQuality q = DaysideMediaService.qualityNow();
            ContextQuality.Answer a = q == null ? null : q.answer();
            androidx.media3.common.VideoSize size = c.getVideoSize();
            String delivered = QualityBadge.delivered(NodeItems.quality(c.getCurrentMediaItem()), size.width, size.height);
            chip = QualityChip.of(true, a != null && a.choosable(), q == null ? "" : q.decided(), delivered, q != null && q.steppedDown(), "This phone");
        }
        boolean shown = chip != null && chip.shown;
        vis(qualitySlot, shown);
        if (!shown || theme == null) return;
        qualityButton.setImageTintList(ColorStateList.valueOf(chip.warn ? theme.attention : theme.ink));
        qualityButton.setContentDescription(chip.description);
    }

    /**
     * The remote's volume: one framed pill, "− 🔊 +", centred directly above the D-pad (part of the remote cluster;
     * the owner's portal report: no lone icons at the screen's edges). The same control on the idle view and the
     * playing view's pad. In Player the hardware volume keys set the target's volume. Built once; paintPadToggle
     * shows it.
     */
    private LinearLayout buildDeviceBox() {
        LinearLayout box = new LinearLayout(this);
        box.setGravity(Gravity.CENTER_VERTICAL);
        volumeDownButton = railButton(R.drawable.dayside_np_minus, "Volume down", "device.volume-down", v -> volumeTapped(v, false));
        volumeUpButton = railButton(R.drawable.dayside_np_plus, "Volume up", "device.volume-up", v -> volumeTapped(v, true));
        // A long press on either opens the screen's channels (the Sound sheet); a tap stays one step. A consumed long
        // click is never also a click, so the release does nothing.
        volumeDownButton.setOnLongClickListener(this::volumeHeld);
        volumeUpButton.setOnLongClickListener(this::volumeHeld);
        volumeMark = new ImageView(this);
        volumeMark.setImageResource(R.drawable.dayside_np_volume_up);
        volumeMark.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        box.addView(volumeDownButton, new LinearLayout.LayoutParams(dp(NowPlayingFrame.TARGET_DP), dp(NowPlayingFrame.TARGET_DP)));
        box.addView(volumeMark, new LinearLayout.LayoutParams(dp(20), dp(20)));
        box.addView(volumeUpButton, new LinearLayout.LayoutParams(dp(NowPlayingFrame.TARGET_DP), dp(NowPlayingFrame.TARGET_DP)));
        box.setPadding(dp(Space.XS), 0, dp(Space.XS), 0);
        box.setVisibility(View.GONE);
        return box;
    }

    /**
     * The remote's top row: Fit (says the screen's fit: Fit, Zoom, Fill; a tap goes to the next), the volume pill,
     * Fullscreen (the screen player's own; the exit mark while it is on). Each shows only where home's screen list says
     * the screen takes it, and says what the screen reports.
     */
    private LinearLayout buildPictureRow() {
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        fitKey = new TextView(this);
        fitKey.setGravity(Gravity.CENTER);
        fitKey.setMinWidth(dp(64));
        fitKey.setPadding(dp(Space.S), 0, dp(Space.S), 0);
        fitKey.setOnClickListener(v -> { tick(v); cycleFit(); });
        UiTelemetry.tag(fitKey, "device.fit");
        fullscreenKey = railButton(R.drawable.dayside_np_fullscreen, "Fullscreen", "device.fullscreen", this::fullscreenTapped);
        LinearLayout.LayoutParams side = new LinearLayout.LayoutParams(-2, dp(NowPlayingFrame.TARGET_DP));
        side.setMarginEnd(dp(Space.S));
        row.addView(fitKey, side);
        row.addView(deviceBox, new LinearLayout.LayoutParams(-2, -2));
        LinearLayout.LayoutParams after = new LinearLayout.LayoutParams(dp(NowPlayingFrame.TARGET_DP), dp(NowPlayingFrame.TARGET_DP));
        after.setMarginStart(dp(Space.S));
        row.addView(fullscreenKey, after);
        fitKey.setVisibility(View.GONE);
        fullscreenKey.setVisibility(View.GONE);
        pictureRow = row;
        return row;
    }

    /** Fit and Fullscreen as the screen has them: the word, the mark and what TalkBack says. */
    private void paintPictureKeys(DeviceSurface.Picture picture, boolean padUp) {
        if (fitKey == null || fullscreenKey == null) return;
        boolean chrome = !layoutMode.hidesAllChrome() && !layoutMode.overlaysControls();
        // Only with a video on the screen (owner, 2026-12-16: Fit over an idle screen's D-pad was wasted room).
        boolean video = startShownFor.isEmpty() && isVideo();
        boolean fit = chrome && padUp && video && picture.fit, full = chrome && padUp && video && picture.fullscreen;
        vis(fitKey, fit);
        vis(fullscreenKey, full);
        if (fit) {
            String word = NowPlayingFrame.fitWord(fitShown());
            if (!word.contentEquals(fitKey.getText())) fitKey.setText(word);
            fitKey.setContentDescription("Picture, " + word + ", on " + targetName);
        }
        if (full) {
            boolean on = fullscreenShown();
            int glyph = on ? R.drawable.dayside_np_fullscreen_exit : R.drawable.dayside_np_fullscreen;
            if (!Integer.valueOf(glyph).equals(fullscreenKey.getTag(R.id.dayside_np_pad_glyph))) {
                fullscreenKey.setImageResource(glyph);
                fullscreenKey.setTag(R.id.dayside_np_pad_glyph, glyph);
            }
            if (theme != null) fullscreenKey.setImageTintList(ColorStateList.valueOf(on ? theme.primary : theme.ink));
            fullscreenKey.setContentDescription(on ? "Fullscreen on " + targetName + ", on" : "Fullscreen on " + targetName + ", off");
        }
    }

    /** Fullscreen: the screen player's own, to the other state from what the screen has now. */
    private void fullscreenTapped(View v) {
        if (!remote()) return;
        if (v != null) tick(v);
        final String device = target, name = targetName;
        final boolean next = !fullscreenShown();
        note("device.fullscreen", "to", next ? "on" : "off");
        padIo.execute(() -> {
            JSONObject reply;
            try {
                reply = new JSONObject(media.screenCommand(ScreenCommands.fullscreen(device, next), 4000));
            } catch (Exception unreachable) {
                reply = null;
            }
            final JSONObject answered = reply;
            main.post(() -> {
                boolean ok = answered != null && answered.optBoolean("accepted", false);
                if (ok) fullscreenByScreen.put(device, next);
                if (!device.equals(target)) return;
                sayBriefly(answered == null ? "Can't reach home"
                        : DeviceSurface.fullscreenLine(name, ok, next, answered.optString("error", "")), ok ? 1500 : 4000);
                paintPadToggle();
            });
        });
    }

    /** The speaker mark between − and + in the volume pill (not a control of its own). */
    private ImageView volumeMark;

    /** A rail button: works with or without a controller (the rail, like the pad, may be the only way to reach it). */
    private ImageButton railButton(int icon, String description, String tag, View.OnClickListener action) {
        ImageButton b = new ImageButton(this);
        b.setImageResource(icon);
        b.setScaleType(ImageView.ScaleType.FIT_CENTER);
        b.setPadding(dp(12), dp(12), dp(12), dp(12));
        b.setBackground(null);
        b.setContentDescription(description);
        b.setOnClickListener(action);
        UiTelemetry.tag(b, tag);
        return b;
    }

    /** Power: home turns the target on when off and off when on, from its real state (screen-power). Never guessed here. */
    private void powerTapped(View v) {
        final String how = powerOf(target);
        if (!remote() || !DeviceSurface.powerKnown(how)) return;
        if (v != null) tick(v);
        final String device = target, name = targetName;
        note("device.power", "how", how);
        sayBriefly(DeviceSurface.powerAsking(name), POWER_WAIT_MS);
        powerIo.execute(() -> {
            JSONObject reply;
            try {
                reply = new JSONObject(media.screenPower(device, how, 4000));
            } catch (Exception unreachable) {
                reply = null;
            }
            final JSONObject answered = reply;
            Log.i(TAG, "remote power " + device + " (" + how + ") -> " + (answered == null ? "unreachable"
                    : (answered.optInt("status", 0) + " " + answered.optString("code", "")).trim()));
            main.post(() -> {
                if (!device.equals(target)) return;
                String line = answered == null ? "Can't reach home"
                        : !answered.optBoolean("ok", false) ? "Couldn't switch " + name
                        : DeviceSurface.powerLine(name, answered.optBoolean("accepted", false),
                                answered.has("on") ? answered.optBoolean("on") : null,
                                answered.optString("code", ""), answered.optString("error", ""));
                sayBriefly(line, 4000);
            });
        });
    }

    /** The power line waits this long for home at most; home's answer replaces it. */
    private static final long POWER_WAIT_MS = 90_000;

    /** Where a big jump of the seek bar came from, to take it back: -1 none; good until {@link #jumpUndoUntil}. */
    private long jumpUndoMs = -1;
    private long jumpUndoUntil;
    /** A jump this far (or a tenth of the item, if more) is offered an Undo. */
    private static final long JUMP_UNDO_MIN_MS = 120_000;
    private static final long JUMP_UNDO_FOR_MS = 8_000;

    /**
     * A sideways swipe that starts on the seek bar scrubs to wherever the finger ends: on 2026-12-12 one swipe took a
     * film from 38% to 0 on the tablet, and the place it had was gone. A jump of two minutes or a tenth of the item,
     * whichever is more, says where it landed and offers Undo (a tap on the line) for a few seconds.
     */
    private void offerJumpUndo(long from, long to, long duration) {
        if (from < 0 || Math.abs(to - from) < Math.max(JUMP_UNDO_MIN_MS, duration / 10)) return;
        jumpUndoMs = from;
        jumpUndoUntil = SystemClock.elapsedRealtime() + JUMP_UNDO_FOR_MS;
        note("player.scrub-undo-offered", "fromSec", from / 1000, "toSec", to / 1000);
        sayBriefly("Jumped to " + jumpClock(to) + " · Tap to undo", JUMP_UNDO_FOR_MS);
    }

    private void undoJump() {
        MediaController c = controller;
        long back = jumpUndoMs;
        jumpUndoMs = -1;
        jumpUndoUntil = 0;
        if (c == null || back < 0 || !can(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)) return;
        note("player.scrub-undo", "toSec", back / 1000);
        if (!remote()) localSeek.ask(back);
        c.seekTo(back);
        resetPosition();
        textStage.follow("seek");
        sayBriefly("Back at " + jumpClock(back), 3000);
    }

    /** 5:07 or 1:39:06. */
    static String jumpClock(long ms) {
        long total = Math.max(0, ms / 1000);
        long h = total / 3600, m = (total % 3600) / 60, sec = total % 60;
        return h > 0 ? String.format(java.util.Locale.ROOT, "%d:%02d:%02d", h, m, sec)
                : String.format(java.util.Locale.ROOT, "%d:%02d", m, sec);
    }

    /** The picture fit this phone last set on each screen (fit, zoom, fill); a screen it never set is not in it. */
    private final java.util.Map<String, String> fitByScreen = new java.util.concurrent.ConcurrentHashMap<>();

    /** ⋮'s Picture row: the screen's next fit (home's `fit` setting), kept here so a Move carries it on. */
    private void cycleFit() {
        if (!remote()) return;
        final String device = target, name = targetName;
        final String next = NowPlayingFrame.nextFit(device.equals(target) ? fitShown() : fitByScreen.get(device));
        note("device.fit", "to", next);
        padIo.execute(() -> {
            JSONObject reply;
            try {
                reply = new JSONObject(media.screenCommand(ScreenCommands.fit(device, next), 4000));
            } catch (Exception unreachable) {
                reply = null;
            }
            final JSONObject answered = reply;
            main.post(() -> {
                boolean ok = answered != null && answered.optBoolean("accepted", false);
                if (ok) fitByScreen.put(device, next);
                if (!device.equals(target)) return;
                sayBriefly(answered == null ? "Can't reach home" : ok ? name + ": " + NowPlayingFrame.fitWord(next)
                        : name + " did not take it", ok ? 1500 : 4000);
                paintPadToggle();
            });
        });
    }

    /**
     * Vol − / Vol +: a screen's hardware level through home (screen-volume, one step from what it reports), a
     * speaker's through its session, exactly as the volume keys do (stepSessionVolume).
     */
    private void volumeTapped(View v, boolean up) {
        DeviceSurface.Controls controls = zoneControls();
        if (controls.volumePath == DeviceSurface.VolumePath.SESSION) {
            if (stepSessionVolume(up)) tick(v);
            return;
        }
        if (controls.volumePath == DeviceSurface.VolumePath.MIX_MASTER) {
            if (!remote()) return;
            tick(v);
            mixPress(ScreenCommands.mixStep(target, "master", up), "master");
            return;
        }
        if (controls.volumePath != DeviceSurface.VolumePath.HOME_STEP || !remote()) return;
        tick(v);
        final String device = target, name = targetName;
        note("device.volume", "up", up);
        padIo.execute(() -> {
            JSONObject reply;
            try {
                reply = new JSONObject(media.screenVolume(device, up, 4000));
            } catch (Exception unreachable) {
                reply = null;
            }
            final JSONObject answered = reply;
            main.post(() -> {
                if (!device.equals(target)) return;
                if (answered == null) { sayBriefly("Can't reach home", 4000); return; }
                boolean ok = answered.optBoolean("ok", false) && answered.optBoolean("accepted", false);
                sayBriefly(DeviceSurface.volumeLine(name, ok, answered.optInt("level", -1), answered.optString("error", "")), ok ? 1500 : 4000);
            });
        });
    }

    /**
     * One change to the target screen's sound mix (screen-command "mix": a step or a mute on one channel), sent on
     * the pad's own thread in order. The answer is said on the status line, and in the Sound sheet when it is open:
     * the level it landed on, or why not ("Locked on this screen"). The sheet then reads the mix again.
     */
    private void mixPress(JSONObject request, String channel) {
        final String device = target, name = targetName;
        note("device.mix", "channel", channel, "step", request.optInt("step", 0), "mute", request.optBoolean("toggleMute", false));
        padIo.execute(() -> {
            JSONObject reply;
            try {
                reply = new JSONObject(media.screenCommand(request, 6000));
            } catch (Exception unreachable) {
                reply = null;
            }
            final JSONObject answered = reply;
            main.post(() -> {
                if (!device.equals(target)) return;
                String line;
                if (answered == null) line = "Can't reach home";
                else {
                    boolean ok = answered.optBoolean("ok", false) && answered.optBoolean("accepted", false);
                    JSONObject applied = answered.optJSONObject("appliedAs");
                    line = DeviceSurface.mixLine(name, channel, ok, applied == null ? -1 : applied.optInt("level", -1),
                            applied != null && applied.optBoolean("muted", false), answered.optString("code", ""), answered.optString("error", ""));
                    if (!ok) note("device.mix-refused", "channel", channel, "code", answered.optString("code", ""));
                }
                boolean fine = answered != null && answered.optBoolean("accepted", false);
                SoundSheet open = soundSheet;
                if (open != null && open.showing()) { open.say(fine ? "" : line); readMix(open); }
                else sayBriefly(line, fine ? 1500 : 4000);
            });
        });
    }

    /** The Sound sheet open now (null when none); closed when the target changes. */
    private SoundSheet soundSheet;

    /** A long press on the volume control: the Sound sheet on a screen with a mix; elsewhere not taken. */
    private boolean volumeHeld(View v) {
        if (!remote() || !DeviceSurface.soundOnHold(deviceKind(), mixAdvertOf(target))) return false;
        note("device.volume-held");
        openSound();
        return true;
    }

    /** The Sound sheet: the target screen's channels, read from home, each with −/+ and a mute (SoundSheet). */
    private void openSound() {
        if (!remote()) return;
        note("device.sound-open");
        if (soundSheet != null) soundSheet.dismiss();
        final String device = target;
        SoundSheet sheet = SoundSheet.open(this, new SoundSheet.Actions() {
            @Override public void step(String channel, boolean up) {
                if (!device.equals(target)) return;
                if (SoundSheet.SPEAKER.equals(channel)) { speakerStep(up); return; }
                mixPress(ScreenCommands.mixStep(device, channel, up), channel);
            }
            @Override public void toggleMute(String channel) {
                if (!device.equals(target) || SoundSheet.SPEAKER.equals(channel)) return;
                mixPress(ScreenCommands.mixMute(device, channel), channel);
            }
        });
        soundSheet = sheet;
        sheet.onClose(() -> { if (soundSheet == sheet) soundSheet = null; });
        readMix(sheet);
    }

    /** The Speaker's level as home's hardware step last answered it (-1 unknown), for the Sound sheet's Speaker row. */
    private int speakerLevel = -1;

    /** The Speaker row's −/+: home's hardware step, as the rail's Vol ± on an output screen (screen-volume). */
    private void speakerStep(boolean up) {
        final String device = target, name = targetName;
        note("device.volume", "up", up, "from", "sound");
        padIo.execute(() -> {
            JSONObject reply;
            try { reply = new JSONObject(media.screenVolume(device, up, 4000)); } catch (Exception unreachable) { reply = null; }
            final JSONObject answered = reply;
            main.post(() -> {
                SoundSheet open = soundSheet;
                if (!device.equals(target) || open == null) return;
                if (answered == null) { open.say("Can't reach home"); return; }
                boolean ok = answered.optBoolean("ok", false) && answered.optBoolean("accepted", false);
                if (ok && answered.has("level")) speakerLevel = answered.optInt("level", -1);
                open.say(ok ? "" : DeviceSurface.volumeLine(name, false, -1, answered.optString("error", "")));
                readMix(open);
            });
        });
    }

    /** Reads the target screen's mix and draws it in {@code sheet} (the rows only; the status line is kept). */
    private void readMix(SoundSheet sheet) {
        final String device = target;
        padIo.execute(() -> {
            JSONObject view = null;
            boolean reached = true;
            try {
                JSONObject reply = new JSONObject(media.screenMix(device, 4000));
                view = reply.optJSONObject("mix");
            } catch (Exception unreachable) {
                reached = false;
            }
            final JSONObject read = view;
            final boolean ok = reached;
            main.post(() -> {
                if (!device.equals(target) || soundSheet != sheet || !sheet.showing()) return;
                if (!ok) { sheet.say("Can't reach home"); return; }
                sheet.show(SoundSheet.rows(read, speakerLevel));
            });
        });
    }

    /** A line on the status line for a while (a press's answer); a newer one replaces it. */
    private void sayBriefly(String line, long ms) {
        if (pagesUp()) pageRemote.say(line);
        final String said = line;
        volumeLine = said;
        render();
        main.postDelayed(() -> { if (said.equals(volumeLine)) { volumeLine = ""; render(); } }, ms);
    }

    /**
     * One press to the target screen. Sent on the pad's own thread, in order; a press
     * that waited over PAD_STALE_MS is dropped. Never retried. The answer is the screen's
     * own: delivered (200), off (409), no answer (502).
     */
    private void press(String action, String direction) { send("input", action, "direction", direction); }

    /** One change to the document open on the screen, sent and answered as a D-pad press is. */
    private void read(String action, String key, String value) { send("reading", action, key, value); }

    private void send(String command, String action, String key, String value) {
        try {
            JSONObject more = new JSONObject();
            if (value != null) more.put(key, value);
            sendWith(command, action, more, value, 4000);
        } catch (org.json.JSONException impossible) { throw new IllegalStateException(impossible); }
    }

    /** {@code more}: what the action takes besides its name. {@code said}: the same for the log, null for nothing. */
    private void sendWith(String command, String action, JSONObject more, String said, long waitMs) {
        if (!remote()) return;
        final String device = target, name = targetName;
        final long queuedAt = SystemClock.elapsedRealtime();
        final String what = command + " " + action + (said == null ? "" : " " + said);
        padIo.execute(() -> {
            if (SystemClock.elapsedRealtime() - queuedAt > PAD_STALE_MS) {
                Log.i(TAG, "remote " + what + " not sent: waited too long");
                main.post(() -> padLine("Too slow to send; try again"));
                return;
            }
            JSONObject reply;
            try {
                JSONObject request = new JSONObject().put("op", "screen-command").put("device", device)
                        .put("command", command).put("action", action);
                for (java.util.Iterator<String> keys = more.keys(); keys.hasNext();) { String key = keys.next(); request.put(key, more.get(key)); }
                reply = new JSONObject(media.screenCommand(request, waitMs));
            } catch (Exception unreachable) {
                reply = null;
            }
            JSONObject answered = reply;
            Log.i(TAG, "remote " + what + " -> " + (answered == null ? "unreachable"
                    : (answered.optInt("status", 0) + " " + answered.optString("code", "")).trim()));
            note("remote." + command, "action", action, more.has("direction") ? "direction" : "to", said == null ? "" : said,
                    "status", answered == null ? 0 : answered.optInt("status", 0));
            main.post(() -> {
                if (!device.equals(target)) return;
                if ("transport".equals(command) && "stop".equals(action) && answered != null
                        && answered.optBoolean("retryable", answered.optInt("status") == 422)) {
                    View host = findViewById(android.R.id.content);
                    if (host instanceof FrameLayout && !isFinishing()) {
                        dev.daysidestation.dayside.shellkit.Snack.show((FrameLayout) host, theme, "Could not stop " + name,
                                "Retry", () -> {
                                    if (device.equals(target) && speakerStop()) goHome(null, "retry");
                                }, 5000);
                    }
                    return;
                }
                String line = ScreenPlayer.commandLine(answered, name);
                if (!line.isEmpty()) padLine(line.startsWith("Not confirmed") ? name + " did not respond" : line);
            });
        });
    }

    /** A press's answer, on the status line (the one line that says what the target did). */
    private void padLine(String line) {
        sayBriefly(line, 4000);
    }

    /**
     * The queue's strip (Plexamp, Spotify): a thin progress line, the cover and name of what
     * plays (a tap closes the queue), play/pause, next, and the queue button lit to close it.
     * The queue list fills everything between the top bar and this row.
     */
    private LinearLayout buildStrip() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        stripProgress = new android.widget.ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        stripProgress.setMax(1000);
        stripProgress.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        box.addView(stripProgress, new LinearLayout.LayoutParams(-1, dp(3)));
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setMinimumHeight(dp(64));
        stripCover = new ImageView(this);
        stripCover.setScaleType(ImageView.ScaleType.CENTER_CROP);
        stripCover.setClipToOutline(true);
        stripCover.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        row.addView(stripCover, new LinearLayout.LayoutParams(dp(44), dp(44)));
        LinearLayout words = new LinearLayout(this);
        words.setOrientation(LinearLayout.VERTICAL);
        words.setPaddingRelative(dp(12), 0, dp(8), 0);
        stripTitle = new TextView(this);
        stripTitle.setMaxLines(1);
        stripTitle.setEllipsize(TextUtils.TruncateAt.END);
        words.addView(stripTitle);
        stripBy = new TextView(this);
        stripBy.setMaxLines(1);
        stripBy.setEllipsize(TextUtils.TruncateAt.END);
        words.addView(stripBy);
        words.setOnClickListener(v -> setStage(Stage.ART));
        words.setContentDescription("Show the player");
        UiTelemetry.tag(words, "queue.strip-item");
        row.addView(words, new LinearLayout.LayoutParams(0, dp(56), 1));
        stripPlay = icon(R.drawable.dayside_np_play, "Play", 0, () -> playPause.performClick());
        stripNext = icon(R.drawable.dayside_np_next, "Next", 0, () -> next.performClick());
        stripQueue = icon(R.drawable.dayside_np_queue, "Hide the queue", 0, () -> setStage(Stage.ART));
        UiTelemetry.tag(stripPlay, "queue.strip-play");
        UiTelemetry.tag(stripNext, "queue.strip-next");
        UiTelemetry.tag(stripQueue, "queue.strip-close");
        for (ImageButton b : new ImageButton[] { stripPlay, stripNext, stripQueue }) row.addView(b, new LinearLayout.LayoutParams(dp(48), dp(48)));
        box.addView(row);
        return box;
    }

    /** The strip's words, button and progress, from the full player's own (drawn by render and the ticker). */
    private void renderStrip(long position, long duration) {
        if (strip == null || strip.getVisibility() != View.VISIBLE) return;
        QueueChrome.Line line = QueueChrome.line(title.getText(), longForm() ? albumLine.getText() : artistLine.getText());
        if (!TextUtils.equals(stripTitle.getText(), line.title)) stripTitle.setText(line.title);
        if (!TextUtils.equals(stripBy.getText(), line.by)) stripBy.setText(line.by);
        boolean pauses = String.valueOf(playPause.getContentDescription()).endsWith("Pause");
        stripPlay.setImageResource(pauses ? R.drawable.dayside_np_pause : R.drawable.dayside_np_play);
        stripPlay.setContentDescription(pauses ? "Pause" : "Play");
        enable(stripPlay, playPause.isEnabled());
        enable(stripNext, next.isEnabled());
        stripProgress.setProgress(QueueChrome.permille(position, duration));
        if (stripCover.getDrawable() != art.getDrawable()) stripCover.setImageDrawable(art.getDrawable());
    }

    /**
     * The pad, the control zone's other face: the arrows round OK, centred, Back beside the ring on the left (a TV
     * remote's place for it). A press's answer is said on the status line. Every key is one the screen's input
     * route takes (ScreenRemote).
     */
    private LinearLayout buildPad() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);
        box.setPadding(0, dp(Space.XS), 0, 0);
        // The drawer's grip on top: a swipe down here tucks the remote away (drawerTouch).
        LinearLayout.LayoutParams gripAt = gripLp();
        gripAt.bottomMargin = dp(Space.S);
        box.addView(grip(), gripAt);
        // The remote cluster, top down: the volume pill, centred, then the ring with Back and Home either side.
        // Fit and Fullscreen either side of the pill, where the screen takes them.
        LinearLayout.LayoutParams volLp = new LinearLayout.LayoutParams(-2, -2);
        volLp.bottomMargin = dp(Space.M);
        box.addView(buildPictureRow(), volLp);
        int ring = Math.min(dp(184), getResources().getDisplayMetrics().widthPixels - dp(176));
        int arrow = ring * 30 / 100;

        // One ring, as on a TV remote: the four arrows on its rim, OK in the middle.
        android.widget.FrameLayout wheel = new android.widget.FrameLayout(this);
        padRing = wheel;
        int[][] at = { { Gravity.TOP | Gravity.CENTER_HORIZONTAL, 180 }, { Gravity.START | Gravity.CENTER_VERTICAL, 90 },
                { Gravity.END | Gravity.CENTER_VERTICAL, -90 }, { Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL, 0 } };
        String[] names = { "Up", "Left", "Right", "Down" };
        String[] dirs = { "up", "left", "right", "down" };
        for (int i = 0; i < 4; i++) {
            View k = padKey(R.drawable.dayside_np_expand, at[i][1], names[i], "navigate", dirs[i]);
            padSurfaces.remove(k);
            ringKeys.add(k);
            wheel.addView(k, new android.widget.FrameLayout.LayoutParams(arrow, arrow, at[i][0]));
        }
        int ok = ring * 40 / 100;
        wheel.addView(okKey(), new android.widget.FrameLayout.LayoutParams(ok, ok, Gravity.CENTER));

        // Back outside the ring on the left, where a remote keeps it; Home the same size on the right, so the ring
        // is centred. The switch under the rail is the way back to the player.
        LinearLayout keys = new LinearLayout(this);
        keys.setGravity(Gravity.CENTER_VERTICAL);
        int side = dp(52);
        LinearLayout.LayoutParams sideLp = new LinearLayout.LayoutParams(side, side);
        keys.addView(backPadKey(), sideLp);
        LinearLayout.LayoutParams wheelLp = new LinearLayout.LayoutParams(ring, ring);
        wheelLp.setMargins(dp(Space.L), 0, dp(Space.L), 0);
        keys.addView(wheel, wheelLp);
        keys.addView(homePadKey(), new LinearLayout.LayoutParams(side, side));
        box.addView(keys, new LinearLayout.LayoutParams(-2, -2));
        return box;
    }

    /** The ring behind the arrows, and the arrows on it (drawn flat on the ring, not as keys of their own). */
    private View padRing;
    private final List<View> ringKeys = new ArrayList<>();

    /** A direction: pressed on touch-down, repeated while held (R6), like a gamepad's D-pad. */
    private View padKey(int icon, float rotation, String description, String action, String direction) {
        ImageButton b = new ImageButton(this);
        b.setImageResource(icon);
        b.setRotation(rotation);
        b.setScaleType(ImageView.ScaleType.FIT_CENTER);
        b.setPadding(dp(16), dp(16), dp(16), dp(16));
        b.setContentDescription(description);
        padSurfaces.add(b);
        hold(b, () -> { press(action, direction); return () -> press(action, direction); });
        return b;
    }

    /**
     * A key that acts on touch-down. {@code pressed} does it and gives what to do again while the key is held;
     * null for once a touch.
     */
    @android.annotation.SuppressLint("ClickableViewAccessibility")
    private void hold(View b, java.util.function.Supplier<Runnable> pressed) {
        final Runnable[] repeat = new Runnable[1], again = new Runnable[1];
        repeat[0] = () -> { again[0].run(); main.postDelayed(repeat[0], PAD_REPEAT_MS); };
        b.setOnTouchListener((v, e) -> {
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    v.setPressed(true);
                    tick(v);
                    again[0] = pressed.get();
                    if (again[0] != null) main.postDelayed(repeat[0], PAD_REPEAT_FIRST_MS);
                    return true;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    v.setPressed(false);
                    main.removeCallbacks(repeat[0]);
                    return true;
                default:
                    return true;
            }
        });
        // TalkBack and switch access activate with a click, not a touch.
        b.setOnClickListener(v -> pressed.get());
    }

    // ── a magazine's pages on this phone, the screen following (PageRemote) ───

    private PageRemote pageRemote;
    /** The document whose pages were asked for, and what came; null while asked and for one that has no pictures. */
    private String pagesAsked = "";
    private PageBook pagesBook;

    private boolean pagesUp() { return pageRemote != null && pageRemote.getVisibility() == View.VISIBLE; }

    /**
     * The pages take the whole screen while one is open that the screen lets this phone show and whose pictures are
     * here. Until then, and on a screen that cannot follow, the reading face stands as it was.
     */
    private void syncPages() {
        if (pageRemote == null) return;
        DeviceSurface.Reading open = remote() ? remoteReading : null;
        boolean follows = open != null && open.follows() && !isInPictureInPictureMode();
        if (follows && !open.contentId.equals(pagesAsked)) askPages(open.contentId);
        boolean up = follows && pagesBook != null && pagesBook.contentId.equals(open.contentId);
        if (up) {
            pageRemote.open(pagesBook);
            pageRemote.show(open, targetName);
        }
        if (up == pagesUp()) return;
        pageRemote.setVisibility(up ? View.VISIBLE : View.GONE);
        col.setVisibility(up ? View.INVISIBLE : View.VISIBLE);
        if (!up) pageRemote.open(null);
        note("device.pages", "open", up);
    }

    private void askPages(String contentId) {
        pagesAsked = contentId;
        pagesBook = null;
        pageIo.execute(() -> {
            PageBook book = null;
            boolean answered = false;
            try {
                JSONObject reply = new JSONObject(media.documentPages(contentId, 8000));
                answered = reply.optJSONArray("pages") != null;
                book = PageBook.parse(contentId, reply);
            } catch (Exception unread) { Log.i(TAG, "document pages not read: " + unread.getClass().getSimpleName()); }
            final PageBook got = book;
            final boolean known = answered;
            main.post(() -> {
                if (!contentId.equals(pagesAsked)) return;
                pagesBook = got;
                // Not reached: asked again while it is still open.
                if (!known) main.postDelayed(() -> { if (contentId.equals(pagesAsked) && pagesBook == null) { pagesAsked = ""; render(); } }, 5000);
                render();
            });
        });
    }

    private final class PageHost implements PageRemote.Host {
        @Override public void close() { read("close", null, null); }
        @Override public void devices() { openTargets(); }
        @Override public void more() { openMore(); }
        @Override public void note(String name, Object... kv) { NowPlayingActivity.this.note(name, kv); }
        @Override public void later(Runnable run, long ms) { main.postDelayed(run, ms); }
        @Override public void refused() { pageRemote.refused(); }

        @Override public void page(int page, PageLink.Answer answer) {
            try { send(new JSONObject().put("action", "goTo").put("page", page), true, answer); }
            catch (org.json.JSONException impossible) { throw new IllegalStateException(impossible); }
        }

        @Override public void view(int page, float zoom, float x, float y, PageLink.Answer answer) {
            try { send(new JSONObject().put("action", "view").put("page", page).put("zoom", (double) zoom).put("x", (double) x).put("y", (double) y), false, answer); }
            catch (org.json.JSONException impossible) { throw new IllegalStateException(impossible); }
        }

        /** {@code say}: a failure is worth a line. A view that failed is followed by another, or by the screen's own word. */
        private void send(JSONObject request, boolean say, PageLink.Answer answer) throws org.json.JSONException {
            final String device = target, name = targetName;
            request.put("op", "screen-command").put("device", device).put("command", "reading");
            if (padIo.isShutdown()) return;
            padIo.execute(() -> {
                JSONObject reply;
                try { reply = new JSONObject(media.screenCommand(request, 4000)); } catch (Exception unreachable) { reply = null; }
                final JSONObject answered = reply;
                main.post(() -> {
                    boolean ok = answered != null && answered.optInt("status", 0) == 200;
                    answer.came(ok);
                    if (ok || !say || !device.equals(target)) return;
                    String line = ScreenPlayer.commandLine(answered, name);
                    padLine(line.isEmpty() || line.startsWith("Not confirmed") ? name + " did not respond" : line);
                });
            });
        }
    }

    // ── the reading face: a document open on the screen ──────────────────────

    private TextView readingPage, readingZoomLine, readingFit;
    private LinearLayout readingZoomBox;
    private ImageButton readingPrev, readingNext, readingOut, readingIn, readingClose;
    private View readingRing;
    /** The ring's arrows, in the order of RING_DIRS. */
    private final List<ImageButton> readingArrows = new ArrayList<>();
    private static final String[] RING_DIRS = { "up", "left", "right", "down" };

    /**
     * The zone's third face. On top: Fit, the zoom pill (out, the zoom now, in) and Close. Under it the two tall
     * page keys, the largest targets here, with the ring between them and the page number in its middle. The ring's
     * arrows pan or turn the page (DeviceSurface.ringPress). No taller than the player face, so a screen's zone is
     * as tall as it was before it had this face.
     */
    private LinearLayout buildReading() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER_HORIZONTAL);
        int target = dp(NowPlayingFrame.TARGET_DP);

        LinearLayout top = new LinearLayout(this);
        top.setGravity(Gravity.CENTER_VERTICAL);
        readingFit = new TextView(this);
        readingFit.setGravity(Gravity.CENTER);
        readingFit.setSingleLine(true);
        readingFit.setEllipsize(TextUtils.TruncateAt.END);
        readingFit.setPadding(dp(Space.S), 0, dp(Space.S), 0);
        readingFit.setOnClickListener(v -> {
            if (remoteReading == null) return;
            tick(v);
            read("fit", "to", remoteReading.nextFit());
        });
        UiTelemetry.tag(readingFit, "device.reading.fit");
        FrameLayout fitSide = new FrameLayout(this), closeSide = new FrameLayout(this);
        fitSide.addView(readingFit, new FrameLayout.LayoutParams(-2, target, Gravity.START));
        readingOut = railButton(R.drawable.dayside_np_minus, "Zoom out", "device.reading.zoom-out", v -> { tick(v); read("zoom", "to", "out"); });
        readingIn = railButton(R.drawable.dayside_np_plus, "Zoom in", "device.reading.zoom-in", v -> { tick(v); read("zoom", "to", "in"); });
        readingZoomLine = new TextView(this);
        readingZoomLine.setGravity(Gravity.CENTER);
        readingZoomLine.setSingleLine(true);
        readingZoomBox = new LinearLayout(this);
        readingZoomBox.setGravity(Gravity.CENTER_VERTICAL);
        readingZoomBox.addView(readingOut, new LinearLayout.LayoutParams(target, target));
        readingZoomBox.addView(readingZoomLine, new LinearLayout.LayoutParams(dp(44), -2));
        readingZoomBox.addView(readingIn, new LinearLayout.LayoutParams(target, target));
        readingClose = railButton(R.drawable.dayside_np_remove, "Close document", "device.reading.close", v -> { tick(v); read("close", null, null); });
        closeSide.addView(readingClose, new FrameLayout.LayoutParams(target, target, Gravity.END));
        // Equal sides, so the zoom pill is over the ring whatever the Fit key's word.
        top.addView(fitSide, new LinearLayout.LayoutParams(0, target, 1));
        top.addView(readingZoomBox, new LinearLayout.LayoutParams(-2, target));
        top.addView(closeSide, new LinearLayout.LayoutParams(0, target, 1));
        LinearLayout.LayoutParams topLp = new LinearLayout.LayoutParams(-1, target);
        topLp.bottomMargin = dp(Space.M);
        box.addView(top, topLp);

        // The ring is the D-pad's size and its arrows are in the same places.
        int ring = Math.min(dp(184), getResources().getDisplayMetrics().widthPixels - dp(176));
        int arrow = ring * 30 / 100;
        FrameLayout wheel = new FrameLayout(this);
        readingRing = wheel;
        int[][] at = { { Gravity.TOP | Gravity.CENTER_HORIZONTAL, 180 }, { Gravity.START | Gravity.CENTER_VERTICAL, 90 },
                { Gravity.END | Gravity.CENTER_VERTICAL, -90 }, { Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL, 0 } };
        for (int i = 0; i < RING_DIRS.length; i++) {
            final String direction = RING_DIRS[i];
            ImageButton b = new ImageButton(this);
            b.setImageResource(R.drawable.dayside_np_expand);
            b.setRotation(at[i][1]);
            b.setScaleType(ImageView.ScaleType.FIT_CENTER);
            b.setPadding(dp(16), dp(16), dp(16), dp(16));
            hold(b, () -> readingArrow(direction));
            UiTelemetry.tag(b, "device.reading.ring-" + direction);
            readingArrows.add(b);
            wheel.addView(b, new FrameLayout.LayoutParams(arrow, arrow, at[i][0]));
        }
        readingPage = new TextView(this);
        readingPage.setGravity(Gravity.CENTER);
        readingPage.setMaxLines(1);
        readingPage.setFontFeatureSettings("tnum");
        wheel.addView(readingPage, new FrameLayout.LayoutParams(ring * 40 / 100, ring * 40 / 100, Gravity.CENTER));

        LinearLayout pages = new LinearLayout(this);
        pages.setGravity(Gravity.CENTER_VERTICAL);
        readingPrev = pageKey(R.drawable.dayside_np_page_previous, "Previous page", "device.reading.previous", "prev");
        readingNext = pageKey(R.drawable.dayside_np_page_next, "Next page", "device.reading.next", "next");
        pages.addView(readingPrev, new LinearLayout.LayoutParams(0, ring, 1));
        LinearLayout.LayoutParams wheelLp = new LinearLayout.LayoutParams(ring, ring);
        wheelLp.setMargins(dp(Space.S), 0, dp(Space.S), 0);
        pages.addView(wheel, wheelLp);
        pages.addView(readingNext, new LinearLayout.LayoutParams(0, ring, 1));
        box.addView(pages, new LinearLayout.LayoutParams(-1, -2));
        return box;
    }

    /** Previous or Next page: a key like the pad's (padSurfaces styles it), one press, one page. */
    private ImageButton pageKey(int icon, String description, String tag, String to) {
        ImageButton b = new ImageButton(this);
        b.setImageResource(icon);
        b.setScaleType(ImageView.ScaleType.CENTER);
        b.setContentDescription(description);
        b.setOnClickListener(v -> { tick(v); read("turn", "to", to); });
        UiTelemetry.tag(b, tag);
        padSurfaces.add(b);
        return b;
    }

    /**
     * An arrow of the reading ring. What it does is settled at the touch: a held pan goes on panning, and a page
     * turn is one page however long the key is held.
     */
    private Runnable readingArrow(String direction) {
        if (remoteReading == null) return null;
        String[] p = DeviceSurface.ringPress(direction, remoteReading, zoneControls().reading);
        if (p == null) return null;
        read(p[0], p[1], p[2]);
        return "pan".equals(p[0]) ? () -> read(p[0], p[1], p[2]) : null;
    }

    /** The reading face as the document stands: its page and zoom, and only the keys the screen takes. */
    private void paintReading(DeviceSurface.ReadingKeys keys) {
        if (readingFace == null || remoteReading == null) return;
        DeviceSurface.Reading open = remoteReading;
        if (!open.pageLine().contentEquals(readingPage.getText())) readingPage.setText(open.pageLine());
        readingPage.setContentDescription(open.pageSaid());
        readingPrev.setVisibility(keys.turn ? View.VISIBLE : View.INVISIBLE);
        readingNext.setVisibility(keys.turn ? View.VISIBLE : View.INVISIBLE);
        readingZoomBox.setVisibility(keys.zoom ? View.VISIBLE : View.INVISIBLE);
        if (!open.zoomLine().contentEquals(readingZoomLine.getText())) readingZoomLine.setText(open.zoomLine());
        vis(readingFit, keys.fit);
        String fit = "Fit " + open.nextFit();
        if (!fit.contentEquals(readingFit.getText())) readingFit.setText(fit);
        readingFit.setContentDescription(open.fitSaid());
        vis(readingClose, keys.close);
        for (int i = 0; i < RING_DIRS.length; i++) {
            String[] p = DeviceSurface.ringPress(RING_DIRS[i], open, keys);
            ImageButton arrow = readingArrows.get(i);
            arrow.setVisibility(p == null ? View.INVISIBLE : View.VISIBLE);
            if (p != null) arrow.setContentDescription(DeviceSurface.ringSaid(p));
        }
    }

    /** Back: a key like the arrows (padSurfaces styles it), one press, no repeat. */
    private View backPadKey() {
        ImageButton b = new ImageButton(this);
        b.setImageResource(R.drawable.dayside_np_back);
        b.setScaleType(ImageView.ScaleType.FIT_CENTER);
        b.setPadding(dp(18), dp(18), dp(18), dp(18));
        b.setContentDescription("Back");
        padSurfaces.add(b);
        backKey = b;
        b.setOnClickListener(v -> { tick(v); press("escape", null); });
        return b;
    }

    private void styleHomeKey(ImageButton b) {
        boolean speaker = speakerStop();
        b.setImageResource(speaker ? dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_stop : R.drawable.dayside_np_home);
        b.setContentDescription((speaker ? "Stop on " : "Home on ") + TargetPicker.shortNameOf(knownTargets(), target));
    }

    private View homePadKey() {
        ImageButton b = new ImageButton(this);
        styleHomeKey(b);
        b.setScaleType(ImageView.ScaleType.FIT_CENTER);
        b.setPadding(dp(18), dp(18), dp(18), dp(18));
        UiTelemetry.tag(b, "device.pad.home");
        padSurfaces.add(b);
        homeKey = b;
        b.setOnClickListener(v -> goHome(v, "pad"));
        return b;
    }

    private ImageButton homeKey, backKey;

    private View okKey() {
        okKey = new TextView(this);
        okKey.setText("OK");
        okKey.setGravity(Gravity.CENTER);
        okKey.setContentDescription("OK");
        okKey.setClickable(true);
        okKey.setFocusable(true);
        okKey.setOnClickListener(v -> { tick(v); press("select", null); });
        return okKey;
    }

    private static void tick(View v) {
        if (v == null) return;   // a sheet's row: the sheet gave its own feedback
        v.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
    }

    // ── layout ───────────────────────────────────────────────────────────────

    private void buildViews() {
        root = new FrameLayout(this);

        // No outer scroll: the stage takes the height the rows below leave, so lyrics and a
        // long queue scroll inside it and the transport never leaves the screen.
        blackout = new View(this);
        blackout.setBackgroundColor(0xff000000);
        blackout.setVisibility(View.GONE);
        root.addView(blackout, new FrameLayout.LayoutParams(-1, -1));
        col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        // The window class's margins, the column centred past 720 dp, or two panes (applyPanes, below).
        col.setPadding(dp(NowPlayingFrame.MARGIN_DP), dp(Space.XS), dp(NowPlayingFrame.MARGIN_DP), dp(Space.M));
        root.addView(col, new FrameLayout.LayoutParams(-1, -1));
        fsLayer = new FullscreenLayer(this, new FullscreenLayer.Host() {
            @Override public MediaController controller() { return controller; }
            @Override public void exit() { if (layoutMode == VideoLayout.Mode.LANDSCAPE_FULL) toggleFullscreen(); }
            @Override public void openSettings() { openMore(); }
            @Override public void openTargets() { if (hasSession()) moveTo(); else NowPlayingActivity.this.openTargets(); }
            @Override public boolean touchExploration() { return touchExploring(); }
            @Override public boolean sheetOpen() { return dev.daysidestation.dayside.shellkit.BottomSheet.anyOpen(NowPlayingActivity.this); }
            @Override public void note(String event, Object... kv) { NowPlayingActivity.this.note(event, kv); }
            @Override public String scopeWords() { return lexiconNow().scoped(SpeedSteps.VERB); }
            @Override public String qualityBadge() { return qualityBadgeText(); }
            @Override public void openQuality() { chooseQuality(); }
        });
        root.addView(fsLayer, new FrameLayout.LayoutParams(-1, -1));

        // Top: the header, a flat row (NowPlayingFrame.header): the view switcher at the margin ("This phone ▾",
        // "Office ▾": which device's session this shows, A), then the text stage's Aa and picture, a screen's D-pad
        // toggle, and More (⋮). No close (the swipe down and Back close it), no search icon (More's), no state word.
        LinearLayout top = new LinearLayout(this);
        topBar = top;
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setMinimumHeight(dp(NowPlayingFrame.TARGET_DP));
        viewChip = WhereChip.build(this, base, base.ink, null, "device.view");
        viewChip.name.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, NowPlayingFrame.SECONDARY_SP);
        viewChip.root.setOnClickListener(v -> openTargets());
        LinearLayout.LayoutParams viewLp = new LinearLayout.LayoutParams(-2, dp(NowPlayingFrame.TARGET_DP));
        // Its icon on the page's 20 dp margin: the chip's own padding reaches back into the margin.
        viewLp.setMarginStart(-dp(PlayButton.CHIP_PAD_DP));
        top.addView(viewChip.root, viewLp);
        top.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1));
        // Aa: the text size, on the text stage only (spec 5.5).
        aaButton = new TextView(this);
        aaButton.setText("Aa");
        aaButton.setGravity(Gravity.CENTER);
        aaButton.setContentDescription("Text size");
        aaButton.setVisibility(View.GONE);
        aaButton.setOnClickListener(v -> textStage.showSizes(v));
        UiTelemetry.tag(aaButton, "text.aa");
        top.addView(aaButton, new LinearLayout.LayoutParams(dp(48), dp(48)));
        // Show picture: a talk's text stage in Read (spec 7.2), beside Aa.
        pictureButton = icon(R.drawable.dayside_np_picture_show, TextWords.SHOW_PICTURE, 0, this::showPicture);
        pictureButton.setVisibility(View.GONE);
        top.addView(pictureButton, top.indexOfChild(aaButton), new LinearLayout.LayoutParams(dp(48), dp(48)));
        // A screen's D-pad toggle: an icon of the face it switches to (the D-pad, or the player's play mark).
        padToggle = new ImageButton(this);
        padToggle.setScaleType(ImageView.ScaleType.FIT_CENTER);
        padToggle.setPadding(dp(12), dp(12), dp(12), dp(12));
        padToggle.setImageResource(NowPlayingFrame.padToggle(false));
        padToggle.setVisibility(View.GONE);
        padToggle.setOnClickListener(v -> { tick(v); showPad(!padShown); });
        UiTelemetry.tag(padToggle, "device.pad-toggle");
        LinearLayout.LayoutParams toggleLp = new LinearLayout.LayoutParams(dp(NowPlayingFrame.TARGET_DP), dp(NowPlayingFrame.TARGET_DP));
        toggleLp.setMarginStart(dp(NowPlayingFrame.TARGET_GAP_DP));
        top.addView(padToggle, toggleLp);
        // More (⋮): HOW's shuffle and repeat, search on the device shown, a screen's Turn off, and the rest.
        moreButton = icon(R.drawable.dayside_np_more, "More", 0, this::openMore);
        moreButton.setOnClickListener(v -> openMore());
        moreButton.setContentDescription("More options");
        moreButton.setTooltipText("More options");
        UiTelemetry.tag(moreButton, "player.more");
        top.addView(moreButton, new LinearLayout.LayoutParams(dp(NowPlayingFrame.TARGET_DP), dp(NowPlayingFrame.TARGET_DP)));
        // A locked tablet, open: its Lock (or a child's End and lock) is one of the bar's actions.
        lockAction = (TextView) dev.daysidestation.dayside.shellkit.LockControl.barAction(this, dev.daysidestation.dayside.shellkit.DaysideTheme.of(this).ink);
        top.addView(lockAction, new LinearLayout.LayoutParams(-2, dp(48)));
        col.addView(top);
        // The top bar and the deck are drawn over the picture in fullscreen: nothing clips them, and they sit above it.
        col.addOnLayoutChangeListener(colFit);
        col.setClipChildren(false);
        col.setClipToPadding(false);
        top.setElevation(dp(2));

        // The player: the stage, the deck (or the queue's strip), and the device's own controls under them.
        player = new LinearLayout(this) {
            @Override protected void onMeasure(int w, int h) {
                fitCover(this, w, h);
                super.onMeasure(w, h);
            }
        };
        player.setOrientation(LinearLayout.VERTICAL);
        col.addView(player, new LinearLayout.LayoutParams(-1, 0, 1));

        // The stage: the cover (swipe to skip), the lyrics or the queue. Its lists reach into the page
        // margin by a flat list item's padding (ListItem.FLAT_INSET_DP), so their words line up with
        // the deck while a row's ripple runs to the window's edge on a phone: nothing clips them.
        stageBox = new FrameLayout(this);
        stageBox.setClipChildren(false);
        stageBox.setMinimumHeight(dp(96));
        artFrame = new AspectFrame(this);
        artFrame.setDeckNeed(this::deckNeed);
        // The frame is clipped to its rounded corners, so the surface behind the cover never shows a square corner.
        artFrame.setClipToOutline(true);
        artFrame.setOutlineProvider(new android.view.ViewOutlineProvider() {
            @Override public void getOutline(View v, android.graphics.Outline outline) {
                // Full bleed: square corners. In two panes the media keeps the page's rounded corner.
                outline.setRoundRect(0, 0, v.getWidth(), v.getHeight(), layoutMode == VideoLayout.Mode.PORTRAIT_STAGE && !fullBleed() ? videoCorner : 0f);
            }
        });
        art = new ImageView(this);
        art.setScaleType(ImageView.ScaleType.CENTER_CROP);
        // The stand-in glyph follows the box's size (a poster frame lands after the first draw).
        art.addOnLayoutChangeListener((v, l, t, r, b, ol, ot, or, ob) -> { if (r - l != or - ol || b - t != ob - ot) padGlyph(); });
        art.setClipToOutline(true);
        art.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        // The picture, under the cover (the poster): a SurfaceView, never a TextureView. It is gone
        // until a video is current here; the cover fades away when the first frame is drawn.
        videoSurface = new android.view.SurfaceView(this);
        videoSurface.setVisibility(View.GONE);
        artFrame.addView(videoSurface, new FrameLayout.LayoutParams(-1, -1));
        artFrame.setSurface(videoSurface);
        // A cover that is not its box's shape: itself, shrunk to 8 px and stretched, as a blurred fill behind it.
        artFill = new ImageView(this);
        artFill.setScaleType(ImageView.ScaleType.CENTER_CROP);
        artFill.setAlpha(0.55f);
        artFill.setVisibility(View.GONE);
        artFrame.addView(artFill, new FrameLayout.LayoutParams(-1, -1));
        artFrame.addView(art, new FrameLayout.LayoutParams(-1, -1));
        videoSpinner = new android.widget.ProgressBar(this);
        videoSpinner.setIndeterminate(true);
        videoSpinner.setIndeterminateTintList(ColorStateList.valueOf(0xffffffff));
        videoSpinner.setVisibility(View.GONE);
        artFrame.addView(videoSpinner, new FrameLayout.LayoutParams(dp(40), dp(40), Gravity.CENTER));
        videoError = new LinearLayout(this);
        videoError.setOrientation(LinearLayout.VERTICAL);
        videoError.setGravity(Gravity.CENTER);
        videoError.setBackgroundColor(0xb0000000);
        videoError.setVisibility(View.GONE);
        errorWords = new TextView(this);
        errorWords.setText("Couldn\u2019t play this video");
        errorWords.setTextColor(0xffffffff);
        errorWords.setGravity(Gravity.CENTER);
        errorWords.setPadding(dp(Space.L), 0, dp(Space.L), 0);
        videoError.addView(errorWords);
        // A text button (Buttons.text), white over the picture's dark overlay (applyTheme).
        errorRetry = Buttons.text(this, "Try again");
        errorRetry.setMinWidth(dp(96));
        errorRetry.setContentDescription("Try playing this video again");
        errorRetry.setOnClickListener(v -> retryVideo());
        UiTelemetry.tag(errorRetry, "video.retry");
        videoError.addView(errorRetry);
        artFrame.addView(videoError, new FrameLayout.LayoutParams(-1, -1));
        fullscreenButton = icon(R.drawable.dayside_np_fullscreen, "Fullscreen", 0xffffffff, this::toggleFullscreen);
        fullscreenButton.setVisibility(View.GONE);
        UiTelemetry.tag(fullscreenButton, "video.fullscreen");
        // 48 dp on a dark translucent disc (black at 45 %), so it reads on a light frame; 8 dp in from the corner.
        int fs = dp(NowPlayingFrame.FULLSCREEN_DP);
        FrameLayout.LayoutParams fsLp = new FrameLayout.LayoutParams(fs, fs, Gravity.BOTTOM | Gravity.END);
        int fsInset = dp(NowPlayingFrame.FULLSCREEN_INSET_DP);
        fsLp.setMargins(0, 0, fsInset, fsInset);
        artFrame.addView(fullscreenButton, fsLp);
        lyricsBadge = new TextView(this);
        lyricsBadge.setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.dayside_np_lyrics, 0, 0, 0);
        lyricsBadge.setGravity(Gravity.CENTER_VERTICAL);
        lyricsBadge.setPadding(dp(Space.M), dp(Space.S), dp(Space.L), dp(Space.S));
        lyricsBadge.setCompoundDrawablePadding(dp(Space.S));
        lyricsBadge.setVisibility(View.GONE);
        lyricsBadge.setContentDescription("Show the lyrics");
        lyricsBadge.setOnClickListener(v -> { if (badgeIsText) chooseStage(Stage.TEXT, "badge"); else setStage(Stage.LYRICS); });
        UiTelemetry.tag(lyricsBadge, "cover.lyrics-badge");
        FrameLayout.LayoutParams badgeLp = new FrameLayout.LayoutParams(-2, dp(36), Gravity.BOTTOM | Gravity.END);
        badgeLp.setMargins(0, 0, dp(Space.M), dp(Space.M));
        artFrame.addView(lyricsBadge, badgeLp);
        buildUpgradeMark();
        swipeToSkip(artFrame);
        stageBox.addView(artFrame, new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER));
        lyricsView = new LyricsView(this);
        lyricsView.setSeek(ms -> {
            if (can(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)) { controller.seekTo(ms); resetPosition(); note("player.lyrics-seek"); }
        });
        lyricsView.setVisibility(View.GONE);
        clipToOwnBounds(lyricsView);
        stageBox.addView(lyricsView, new FrameLayout.LayoutParams(-1, -1));
        // In the lyrics, a small cover in the corner goes back to the cover.
        lyricsCover = new ImageView(this);
        lyricsCover.setScaleType(ImageView.ScaleType.CENTER_CROP);
        lyricsCover.setClipToOutline(true);
        lyricsCover.setElevation(dp(4));
        lyricsCover.setVisibility(View.GONE);
        lyricsCover.setContentDescription("Show the cover");
        lyricsCover.setOnClickListener(v -> setStage(Stage.ART));
        UiTelemetry.tag(lyricsCover, "lyrics.cover");
        FrameLayout.LayoutParams thumbLp = new FrameLayout.LayoutParams(dp(52), dp(52), Gravity.TOP | Gravity.END);
        thumbLp.setMargins(0, dp(Space.XS), 0, 0);
        stageBox.addView(lyricsCover, thumbLp);
        queueBox = new LinearLayout(this);
        queueBox.setOrientation(LinearLayout.VERTICAL);
        LinearLayout head = new LinearLayout(this);
        head.setGravity(Gravity.CENTER_VERTICAL);
        // The heading's words over the rows' words; Clear's words end at the page margin.
        head.setPaddingRelative(dp(ListItem.FLAT_INSET_DP - Space.M), 0, dp(ListItem.FLAT_INSET_DP - Space.M), 0);
        // ‹ back to the player: the chapter list, like the queue, is the page while open (the player's header gives way).
        chaptersBack = new ImageButton(this);
        chaptersBack.setImageResource(R.drawable.dayside_np_back);
        chaptersBack.setContentDescription("Back to Now playing");
        UiTelemetry.tag(chaptersBack, "chapters.back");
        chaptersBack.setOnClickListener(v -> setStage(Stage.ART));
        head.addView(chaptersBack, new LinearLayout.LayoutParams(dp(48), dp(48)));
        queueHeading = new TextView(this);
        if (android.os.Build.VERSION.SDK_INT >= 28) queueHeading.setAccessibilityHeading(true);   // API 28+; minSdk is 26
        head.addView(queueHeading, new LinearLayout.LayoutParams(0, -2, 1));
        clearButton = Buttons.text(this, "Clear");
        clearButton.setOnClickListener(v -> confirmClear());
        head.addView(clearButton);
        queueBox.addView(head);
        queueScroll = new ScrollView(this);
        queueScroll.setVerticalScrollBarEnabled(false);
        queueList = new LinearLayout(this);
        queueList.setOrientation(LinearLayout.VERTICAL);
        queueScroll.addView(queueList);
        queueBox.addView(queueScroll, new LinearLayout.LayoutParams(-1, 0, 1));
        queueStage = new QueueStage(this, () -> theme);
        queueStage.onClose(() -> setStage(Stage.ART));
        queueStage.onGoTo((to, item) -> openTarget(to, NodeItems.media(item), BrowseActivity.contentIdOf(item.mediaId), OneSeason.onlySeason(NodeItems.series(item))));
        queueBox.addView(queueStage.view(), new LinearLayout.LayoutParams(-1, 0, 1));
        queueBox.setVisibility(View.GONE);
        clipToOwnBounds(queueBox);
        stageBox.addView(queueBox, intoMargin());
        // The text stage of a text item: its header, the text and (one column) the compact transport.
        textStage = new TextStage(this, new TextStage.Host() {
            @Override public void askText(String id) { if (id.equals(detailFor)) NowPlayingActivity.this.askText(id, textFromTextStage); }
            @Override public void note(String name, Object... kv) { NowPlayingActivity.this.note(name, kv); }
            @Override public void onBlockTap(int block) { playFromBlock(block); }
            @Override public void onBlockHold(int block, View anchor) { blockSheet(block); }
            @Override public void onReadingHere(int block) { readingHere(block); }
            @Override public boolean playWhenReady() { MediaController c = controller; return c == null || c.getPlayWhenReady(); }
        }, compactControls());
        textStage.view().setVisibility(View.GONE);
        stageBox.addView(textStage.view(), new FrameLayout.LayoutParams(-1, -1));
        // A talk's picture in Watch and read (TalkPicture): docked in the text stage, beside it in two panes (placeTalkPicture).
        talkPicture = new TalkPicture(this, new TalkPicture.Host() {
            @Override public void onHide() { if (controller != null) hidePicture(); }
            @Override public void onFullscreen() { if (controller != null) pictureFullscreen(); }
            @Override public void onTapPicture() { if (controller != null) playPauseTapped(); }
            @Override public void onTryAgain() { retryVideo(); }
        });
        talkPicture.setVisibility(View.GONE);
        textStage.dock().addView(talkPicture, new FrameLayout.LayoutParams(-1, -2));
        sideCover = new ImageView(this);
        sideCover.setAdjustViewBounds(true);
        sideCover.setMaxHeight(dp(240));
        sideCover.setScaleType(ImageView.ScaleType.FIT_CENTER);
        sideCover.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        sideCover.setVisibility(View.GONE);
        startBox = new ScrollView(this);
        startBox.setVerticalScrollBarEnabled(false);
        startList = new LinearLayout(this);
        startList.setOrientation(LinearLayout.VERTICAL);
        startBox.addView(startList);
        startBox.setVisibility(View.GONE);
        clipToOwnBounds(startBox);
        stageBox.addView(startBox, intoMargin());
        player.addView(stageBox, new LinearLayout.LayoutParams(-1, 0, 1));

        // Under the stage, the player's deck: the names and the status line, then the control zone (the seek
        // bar, transport and icon row, or a screen's D-pad in the same box). The queue takes the whole stage:
        // the deck gives way to a one-row strip (QueueChrome).
        deck = new LinearLayout(this);
        deck.setOrientation(LinearLayout.VERTICAL);
        deck.setClipChildren(false);
        player.addView(deck, new LinearLayout.LayoutParams(-1, -2));
        // A Move on its way (MoveState): a thin indeterminate bar on the deck's top edge. It takes no height (its
        // bottom margin gives its own back) and only turns VISIBLE / INVISIBLE, so nothing moves when it shows.
        moveBar = new android.widget.ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        moveBar.setIndeterminate(true);
        moveBar.setIndeterminateTintList(ColorStateList.valueOf(theme.primary));
        moveBar.setVisibility(View.INVISIBLE);
        moveBar.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        UiTelemetry.tag(moveBar, "move.bar");
        LinearLayout.LayoutParams moveBarLp = new LinearLayout.LayoutParams(-1, dp(NowPlayingFrame.MOVE_BAR_DP));
        moveBarLp.bottomMargin = -dp(NowPlayingFrame.MOVE_BAR_DP);
        deck.addView(moveBar, moveBarLp);
        // The supporting pane of a wide window: the deck (or the strip) moves into it (applyPanes).
        side = new LinearLayout(this);
        side.setOrientation(LinearLayout.VERTICAL);
        side.setGravity(Gravity.CENTER_VERTICAL);
        side.setClipChildren(false);
        side.setClipToPadding(false);
        deck.setElevation(dp(2));
        player.setClipChildren(false);
        player.setClipToPadding(false);
        // The control zone: the player face and, for a screen, the D-pad and reading faces over it (DeviceSurface.faces).
        controlZone = new FrameLayout(this);
        controlZone.setClipChildren(false);
        playerFace = new LinearLayout(this);
        playerFace.setOrientation(LinearLayout.VERTICAL);
        playerFace.setClipChildren(false);
        // The seek bar is the track's loudness with faint round-time ticks (WaveformBar), then one row of times: "1:06"
        // on the left in media time, "−2:31 at 2×" on the right at the rate the target plays at (PlayTimes).
        seekRow = new LinearLayout(this);
        seekRow.setOrientation(LinearLayout.VERTICAL);
        // The bar's time scale is drawn above it, over the status line's row (WaveformBar.onMeasure): never clipped.
        seekRow.setClipChildren(false);
        elapsed = new TextView(this);
        elapsed.setMinHeight(dp(24));
        elapsed.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        remaining = new TextView(this);
        remaining.setMinHeight(dp(24));
        remaining.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
        wave = new WaveformBar(this);
        wave.setTag(R.id.dayside_np_own_drag, Boolean.TRUE);
        // 36 dp of bars and 6 dp above and below: a 48 dp target.
        wave.setPadding(0, dp(6), 0, dp(6));
        wave.setListener(new WaveformBar.Listener() {
            @Override public void onScrub(float fraction, boolean done) {
                MediaController c = controller;
                if (c == null) return;
                long d = c.getDuration();
                if (d == C.TIME_UNSET || d <= 0) return;
                long to = (long) (fraction * d);
                setTimes(to, d, actualRate());
                // The time scale is drawn over the status line's row while the bar is touched: the line steps aside.
                status.setAlpha(wave.scrubbing() ? 0f : 1f);
                if (done && can(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)) {
                    final long from = c.getCurrentPosition();
                    note("player.scrub", "fromPct", Math.round(100f * from / d), "toPct", Math.round(100f * fraction));
                    if (!remote()) localSeek.ask(to);
                    c.seekTo(to);
                    resetPosition();
                    textStage.follow("seek");
                    offerJumpUndo(from, to, d);
                }
            }
            @Override public void onStep(int direction) {
                if (controller == null) return;
                if (direction > 0 && can(Player.COMMAND_SEEK_FORWARD)) controller.seekForward();
                else if (direction < 0 && can(Player.COMMAND_SEEK_BACK)) controller.seekBack();
                resetPosition();
            }
        });
        // Its own height: the bars, the axis under them, and the time scale's band above for an item of 10 min or more.
        seekRow.addView(wave, new LinearLayout.LayoutParams(-1, -2));
        LinearLayout times = new LinearLayout(this);
        times.setGravity(Gravity.CENTER_VERTICAL);
        times.addView(elapsed, new LinearLayout.LayoutParams(0, -2, 1));
        // The quality badge: says when a video plays below its best; a tap opens the Quality sheet.
        qualityBadge = new TextView(this);
        qualityBadge.setMinHeight(dp(24));
        qualityBadge.setGravity(Gravity.CENTER_VERTICAL);
        qualityBadge.setPadding(dp(Space.S), 0, dp(Space.S), 0);
        qualityBadge.setVisibility(View.GONE);
        qualityBadge.setOnClickListener(v -> chooseQuality());
        times.addView(qualityBadge);
        times.addView(remaining, new LinearLayout.LayoutParams(0, -2, 1));
        seekRow.addView(times, new LinearLayout.LayoutParams(-1, -2));
        // "Office Screen is playing at 1×. 2× is saved for this course. Retry 2×" (SpeedChip): a tap retries.
        speedLine = new TextView(this);
        speedLine.setMinHeight(dp(48));
        speedLine.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        speedLine.setVisibility(View.GONE);
        UiTelemetry.tag(speedLine, "player.speed-retry");
        seekRow.addView(speedLine, new LinearLayout.LayoutParams(-1, -2));
        LinearLayout.LayoutParams seekLp = new LinearLayout.LayoutParams(-1, -2);
        seekLp.topMargin = dp(NowPlayingFrame.GAP_STATUS_DP);
        playerFace.addView(seekRow, seekLp);
        // Under a chapter-scoped bar, one segment per chapter (ChapterRail); a tap goes there.
        rail = new ChapterRailView(this);
        rail.setTag(R.id.dayside_np_own_drag, Boolean.TRUE);
        rail.setPadding(0, 0, 0, 0);
        rail.setVisibility(View.GONE);
        rail.setListener(this::railTo);
        UiTelemetry.tag(rail, "chapters.rail");
        // The bar runs the deck's full width (the times are under it now), and so does the rail.
        playerFace.addView(rail, new LinearLayout.LayoutParams(-1, dp(24)));

        // The context block, start-aligned at the page margin like every line here: the title first, then music's
        // artist and album (year), a film's year and length, a book's book and author (an episode's course goes above).
        artistLine = line();
        title = line();
        // Two lines at most with an ellipsis, never a marquee (phone 371).
        title.setSingleLine(false);
        title.setMaxLines(NowPlayingFrame.TITLE_LINES);
        title.setEllipsize(TextUtils.TruncateAt.END);
        // The block keeps its most lines' height from the first frame (NowPlayingFrame.blockPx), its words on its
        // foot: what a short title leaves joins the leftover above the course line, and nothing moves when it lands.
        block = new LinearLayout(this);
        block.setOrientation(LinearLayout.VERTICAL);
        block.setGravity(Gravity.BOTTOM);
        block.addView(title);
        block.addView(artistLine);
        albumLine = line();
        block.addView(albumLine);
        workLine = line();
        workLine.setVisibility(View.GONE);
        UiTelemetry.tag(workLine, "player.work");
        block.addView(workLine);
        deck.addView(block, new LinearLayout.LayoutParams(-1, -2));
        // The artist and the album open their pages (by name: a search led by that kind).
        // An episode's course line opens the show's page and its episode line the season's (ContextBlock).
        artistLine.setOnClickListener(v -> tapLine(ContextBlock.Line.COURSE, artistLine, "artists"));
        albumLine.setOnClickListener(v -> tapLine(ContextBlock.Line.EPISODE, albumLine, "albums"));
        // A line is one short row of small text: a press just above or below it is its press too (owner,
        // 2026-12-16: "barely large enough to press"). The block only hears what missed every line.
        block.setOnTouchListener(this::nearLineTouch);
        UiTelemetry.tag(artistLine, "player.artist");
        UiTelemetry.tag(albumLine, "player.album");
        // The volume pill: the remote cluster's, over the D-pad (buildPad).
        deviceBox = buildDeviceBox();
        chapterLine = line();
        chapterLine.setPadding(0, dp(Space.XS), 0, 0);
        chapterLine.setVisibility(View.GONE);
        chapterLine.setOnClickListener(v -> { if (!chapters.isEmpty()) { note("chapters.open", "from", "line"); setStage(Stage.QUEUE); } });
        UiTelemetry.tag(chapterLine, "chapters.open");
        deck.addView(chapterLine);
        qualityLine = line();
        qualityLine.setPadding(0, dp(Space.S), 0, 0);
        // Never shown (the quality is in the chip row or ⋮); GONE from the start: VISIBLE and empty, it took 26 dp
        // of the cover's room on phone 375's first frame until the first render hid it.
        qualityLine.setVisibility(View.GONE);
        deck.addView(qualityLine);
        status = line();
        // A failed start's line is its retry (this phone only).
        status.setOnClickListener(v -> {
            if (jumpUndoUntil > SystemClock.elapsedRealtime()) undoJump();
            else if (failedStart != null && failedStart.canRetrySpeaker() && target.equals(failedStart.target)) {
                StartEvidence retry = failedStart.speaker;
                screenStartAtMs = retry.atMs;
                startOnScreen(retry.load, retry.shuffle, failedStart.title, failedStart.art, failedStart.longForm);
            } else if (failedStart != null && !remote()) retryStarting();
        });
        status.setMaxLines(1);
        status.setEllipsize(TextUtils.TruncateAt.END);
        // Over the foot of the leftover, not a row of the stack (NowPlayingFrame.rows): it speaks without moving
        // anything, and leaves no band between the block and the bar (phone 366: about 70 dp of nothing there).
        FrameLayout.LayoutParams statusLp = new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM | Gravity.START);
        statusLp.bottomMargin = dp(NowPlayingFrame.GAP_BLOCK_BAR_DP);
        status.setElevation(dp(1));
        stageBox.addView(status, statusLp);

        // One transport row: (back 10) previous, play, next (forward 10).
        transport = new LinearLayout(this);
        transport.setGravity(Gravity.CENTER);
        leftEdgeBox = edgeBox(true);
        rightEdgeBox = edgeBox(false);
        prev = icon(R.drawable.dayside_np_previous, "Previous", 0, this::previousTapped);
        playPause = icon(R.drawable.dayside_np_play, "Play", 0, this::playPauseTapped);
        playPause.setPadding(dp(Space.XL), dp(Space.XL), dp(Space.XL), dp(Space.XL));
        next = icon(R.drawable.dayside_np_next, "Next", 0, this::nextTapped);
        // Hold Next: stop after this, or play through again (paintThen shows which).
        next.setOnLongClickListener(v -> nextHeld());
        // The transport's taps by what they do, whatever the words say (phone 377: TransportRow.tapControl).
        UiTelemetry.tag(prev, TransportRow.PREV);
        UiTelemetry.tag(next, TransportRow.NEXT);
        UiTelemetry.tag(playPause, TransportRow.tapControl(false));
        prev.setPadding(dp(Space.M), dp(Space.M), dp(Space.M), dp(Space.M));
        next.setPadding(dp(Space.M), dp(Space.M), dp(Space.M), dp(Space.M));
        // Only the play disc is a fixed size; the others share what is left, so the row fits
        // any width (a 411 dp phone spilled the ±10 buttons off both edges).
        // ±10, previous and next: even shares, 56 dp tall (NowPlayingFrame.TRANSPORT_DP); play the one large disc.
        transport.addView(leftEdgeBox, new LinearLayout.LayoutParams(0, dp(NowPlayingFrame.TRANSPORT_DP), 1));
        transport.addView(prev, new LinearLayout.LayoutParams(0, dp(NowPlayingFrame.TRANSPORT_DP), 1));
        LinearLayout.LayoutParams discLp = new LinearLayout.LayoutParams(dp(NowPlayingFrame.PLAY_DP), dp(NowPlayingFrame.PLAY_DP));
        discLp.setMarginStart(dp(NowPlayingFrame.TARGET_GAP_DP));
        discLp.setMarginEnd(dp(NowPlayingFrame.TARGET_GAP_DP));
        transport.addView(playPause, discLp);
        transport.addView(next, new LinearLayout.LayoutParams(0, dp(NowPlayingFrame.TRANSPORT_DP), 1));
        transport.addView(rightEdgeBox, new LinearLayout.LayoutParams(0, dp(NowPlayingFrame.TRANSPORT_DP), 1));
        LinearLayout.LayoutParams transportLp = new LinearLayout.LayoutParams(-1, -2);
        transportLp.topMargin = dp(NowPlayingFrame.GAP_IN_GROUP_DP);
        playerFace.addView(transport, transportLp);
        // A screen's paused Stop and go home: an outlined pill, ink, centred in its own reserved slot under the
        // transport (never in a transport button's place); it comes and goes with the pause, nothing moves.
        stopSlot = new FrameLayout(this);
        stopSlot.setVisibility(View.GONE);
        stopHome = new TextView(this);
        stopHome.setText(NowPlayingFrame.STOP_HOME);
        stopHome.setGravity(Gravity.CENTER);
        stopHome.setMinHeight(dp(NowPlayingFrame.TARGET_DP));
        stopHome.setPadding(dp(Space.L), 0, dp(Space.L), 0);
        stopHome.setCompoundDrawablePadding(dp(Space.S));
        stopHome.setVisibility(View.INVISIBLE);
        stopHome.setOnClickListener(v -> goHome(v, "paused-pill"));
        UiTelemetry.tag(stopHome, "stop-home");
        stopSlot.addView(stopHome, new FrameLayout.LayoutParams(-2, dp(NowPlayingFrame.TARGET_DP), Gravity.CENTER));
        LinearLayout.LayoutParams stopLp = new LinearLayout.LayoutParams(-1, dp(NowPlayingFrame.TARGET_DP));
        stopLp.topMargin = dp(NowPlayingFrame.GAP_IN_GROUP_DP);
        playerFace.addView(stopSlot, stopLp);

        // One row of icons: queue, lyrics, shuffle, more, repeat, output.
        bottom = new LinearLayout(this);
        bottom.setGravity(Gravity.CENTER_VERTICAL);
        queueButton = icon(R.drawable.dayside_np_queue, "Queue", 0, () -> setStage(stage == Stage.QUEUE ? Stage.ART : Stage.QUEUE));
        lyricsButton = icon(R.drawable.dayside_np_lyrics, "Lyrics", 0, () -> setStage(stage == Stage.LYRICS ? Stage.ART : Stage.LYRICS));
        textButton = icon(R.drawable.dayside_np_text, TextWords.TEXT, 0, () -> chooseStage(stage == Stage.TEXT ? Stage.ART : Stage.TEXT, "button"));
        textButton.setVisibility(View.GONE);
        UiTelemetry.tag(textButton, "player.text");
        shuffleButton = icon(R.drawable.dayside_np_shuffle, "Shuffle", 0, this::shuffleTapped);
        // WHERE on music's icon row: the device's icon; a tap moves the session (Move to…).
        whereButton = icon(R.drawable.dayside_np_phone, "Playing on this phone. Move to another device", 0, this::moveTo);
        whereButton.setOnClickListener(v -> moveTo());
        UiTelemetry.tag(whereButton, "player.where");
        speedButton = chip("speed");
        speedButton.setVisibility(View.GONE);
        speedButton.setOnClickListener(v -> speedTapped());
        repeatButton = icon(R.drawable.dayside_np_repeat, "Repeat", 0, this::cycleRepeat);
        UiTelemetry.tag(shuffleButton, "player.shuffle");
        // Video's quality (NowPlayingFrame.videoSlots): a bare slot like the rest; a tap opens the quality sheet.
        qualityButton = icon(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_tune, "Quality", 0, this::chooseQuality);
        UiTelemetry.tag(qualityButton, "player.quality");
        // Music's row (phone 371, NowPlayingFrame.iconRow): Queue · Shuffle · Repeat, then Lyrics only when there are
        // lyrics, or a screen's Move; at most four. Shuffle and repeat that are on carry a dot under them.
        for (ImageButton b : new ImageButton[] { queueButton, shuffleButton, qualityButton, repeatButton, lyricsButton, whereButton }) {
            FrameLayout slot = new FrameLayout(this);
            slot.addView(b, new FrameLayout.LayoutParams(dp(48), dp(48), Gravity.CENTER));
            if (b == shuffleButton) { slot.addView(speedButton, new FrameLayout.LayoutParams(dp(48), dp(48), Gravity.CENTER)); shuffleSlot = slot; }
            if (b == lyricsButton) { slot.addView(textButton, new FrameLayout.LayoutParams(dp(48), dp(48), Gravity.CENTER)); lyricsSlot = slot; }
            if (b == whereButton) whereSlot = slot;
            if (b == qualityButton) { qualitySlot = slot; slot.setVisibility(View.GONE); }
            if (b == shuffleButton || b == repeatButton) {
                View dot = new View(this);
                dot.setVisibility(View.GONE);
                FrameLayout.LayoutParams dl = new FrameLayout.LayoutParams(dp(4), dp(4), Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
                dl.bottomMargin = dp(1);
                slot.addView(dot, dl);
                if (b == shuffleButton) shuffleDot = dot; else repeatDot = dot;
            }
            bottom.addView(slot, new LinearLayout.LayoutParams(0, dp(52), 1));
        }
        LinearLayout.LayoutParams bottomLp = new LinearLayout.LayoutParams(-1, -2);
        bottomLp.topMargin = dp(NowPlayingFrame.GAP_BETWEEN_GROUPS_DP);
        playerFace.addView(bottom, bottomLp);
        // A screen that is off (ScreenOff): its two actions take the transport's place.
        offActions = new LinearLayout(this);
        offActions.setGravity(Gravity.CENTER_VERTICAL);
        offResume = new TextView(this);
        offResume.setGravity(Gravity.CENTER);
        offResume.setText(ScreenOff.RESUME);
        offResume.setOnClickListener(v -> resumeHere());
        UiTelemetry.tag(offResume, "player.resume-here");
        offChoose = new TextView(this);
        offChoose.setGravity(Gravity.CENTER);
        offChoose.setText(ScreenOff.CHOOSE);
        offChoose.setOnClickListener(v -> openTargets());
        UiTelemetry.tag(offChoose, "player.choose-device");
        LinearLayout.LayoutParams resumeLp = new LinearLayout.LayoutParams(0, dp(56), 1);
        resumeLp.setMarginEnd(dp(Space.S));
        offActions.addView(offResume, resumeLp);
        offActions.addView(offChoose, new LinearLayout.LayoutParams(0, dp(56), 1));
        offActions.setVisibility(View.GONE);
        LinearLayout.LayoutParams offLp = new LinearLayout.LayoutParams(-1, -2);
        offLp.topMargin = dp(Space.M);
        playerFace.addView(offActions, offLp);
        controlZone.addView(playerFace, new FrameLayout.LayoutParams(-1, -2, Gravity.TOP));
        pad = buildPad();
        pad.setTag(R.id.dayside_np_own_drag, Boolean.TRUE);
        pad.setVisibility(View.GONE);
        controlZone.addView(pad, new FrameLayout.LayoutParams(-1, -2, Gravity.CENTER));
        readingFace = buildReading();
        // A finger that slides off a held arrow never drags the page closed.
        readingFace.setTag(R.id.dayside_np_own_drag, Boolean.TRUE);
        readingFace.setVisibility(View.GONE);
        controlZone.addView(readingFace, new FrameLayout.LayoutParams(-1, -2, Gravity.CENTER));
        // An episode's leftover (phone 370): under its block, so the context line sits 12 dp under the media.
        leftoverBelow = new FrameLayout(this) {
            // Its height is its weight's, never its content's: the description's lines follow it (fitDescription).
            @Override protected void onSizeChanged(int w, int h, int ow, int oh) {
                super.onSizeChanged(w, h, ow, oh);
                if (h != oh) post(NowPlayingActivity.this::fitDescription);
            }
        };
        leftoverBelow.setClipChildren(false);
        deck.addView(leftoverBelow, new LinearLayout.LayoutParams(-1, 0));
        // An episode's description at the leftover's top, 8 dp under the title (phone 371); a tap opens the episode's page.
        description = line();
        description.setEllipsize(TextUtils.TruncateAt.END);
        description.setVisibility(View.GONE);
        description.setOnClickListener(v -> openEpisodePage());
        UiTelemetry.tag(description, "player.description");
        FrameLayout.LayoutParams descLp = new FrameLayout.LayoutParams(-1, -2, Gravity.TOP | Gravity.START);
        descLp.topMargin = dp(8);
        leftoverBelow.addView(description, descLp);
        // A video's info block in the same place (TitleInfoBlock, phone 387): the poster, description, credits, up next.
        infoBlock = new TitleInfoBlock(this, new TitleInfoBlock.Actions() {
            @Override public void openPage() { openEpisodePage(); }
            @Override public void playNext() { note("player.up-next"); skipNext(); }
            @Override public void openQueue() { note("player.up-next-queue"); setStage(Stage.QUEUE); }
        });
        // No gap of its own over it: the title block's spacing only (phone 387).
        leftoverBelow.addView(infoBlock, new FrameLayout.LayoutParams(-1, -2, Gravity.TOP | Gravity.START));
        deck.addView(controlZone, new LinearLayout.LayoutParams(-1, -2));
        padHandle = buildPadHandle();
        deck.addView(padHandle, new LinearLayout.LayoutParams(-1, -2));

        strip = buildStrip();
        strip.setVisibility(View.GONE);
        LinearLayout.LayoutParams stripLp = new LinearLayout.LayoutParams(-1, -2);
        stripLp.topMargin = dp(Space.S);
        player.addView(strip, stripLp);

        setContentView(root);
        // Over everything, only while the phone shows a magazine's pages itself (syncPages).
        pageRemote = new PageRemote(this, base, pageIo, new PageHost());
        pageRemote.setVisibility(View.GONE);
        root.addView(pageRemote, new FrameLayout.LayoutParams(-1, -1));
        // The bottom row stays above the navigation bar (phone 389): padded by the part of the page under it.
        dev.daysidestation.dayside.shellkit.NavClearance.apply(root, root.getPaddingBottom());
        applyPanes();
        applyTheme();
        render();
        watchFrame();
        maximizeFromMini();
    }

    // ── the frame: where each part of Now playing is (np.frame), and any move nobody asked for (np.layout-shift) ──

    /** Each part's top and height (dp) as last seen: a change with no touch in the last second is a layout shift. */
    private final java.util.HashMap<String, int[]> frameSeen = new java.util.HashMap<>();
    private boolean frameLogged;
    private long lastTouchAt;

    /** Where every named part is now, in dp from the top of the screen: {top, height}; only shown parts. */
    private java.util.LinkedHashMap<String, int[]> frameNow() {
        java.util.LinkedHashMap<String, View> parts = new java.util.LinkedHashMap<>();
        parts.put("header", topBar);
        // An audio item's cover (phone 371): "cover top+size" and "cover square" in the line, not "media".
        parts.put(presentation().bleed() ? "media" : "cover", artFrame);
        // The text stage and its own transport (phone 369's frame named only the media and the status there).
        if (textStage != null) {
            parts.put("text", textStage.view());
            parts.put("text transport", textStage.transport());
        }
        parts.put("block", block);
        if (detailFace == NowPlayingFrame.Face.EPISODE) {
            parts.put("context", artistLine);
            if (albumLine.getVisibility() == View.VISIBLE) parts.put("section", albumLine);
            parts.put("title", title);
            if (description != null && description.getVisibility() == View.VISIBLE) parts.put("description", description);
            if (infoBlock != null && infoBlock.getVisibility() == View.VISIBLE) parts.put("info", infoBlock);
        } else if (detailFace == NowPlayingFrame.Face.MUSIC) {
            parts.put("context", albumLine);
            if (workLine.getVisibility() == View.VISIBLE) parts.put("work", workLine);
            parts.put("title", title);
            parts.put("artist", artistLine);
        }
        parts.put("status", status);
        parts.put("bar", wave);
        parts.put("transport", transport);
        parts.put("bottom row", bottom);
        float d = getResources().getDisplayMetrics().density;
        int[] at = new int[2];
        java.util.LinkedHashMap<String, int[]> out = new java.util.LinkedHashMap<>();
        for (java.util.Map.Entry<String, View> e : parts.entrySet()) {
            View v = e.getValue();
            if (v == null || !v.isAttachedToWindow() || !v.isShown()) continue;
            // A stage view on its way out (crossfade) is not part of the frame: the media under a text stage fading in.
            if (Boolean.FALSE.equals(fadeWant.get(v))) continue;
            v.getLocationOnScreen(at);
            out.put(e.getKey(), new int[] { Math.round(at[1] / d), Math.round(v.getHeight() / d) });
        }
        return out;
    }

    private void logFrame(String when) {
        StringBuilder line = new StringBuilder("np.frame ").append(when).append(' ').append(kind());
        JSONObject ev = new JSONObject();
        for (java.util.Map.Entry<String, int[]> e : frameNow().entrySet()) {
            line.append(" | ").append(e.getKey()).append(' ').append(e.getValue()[0]).append('+').append(e.getValue()[1]);
            try { ev.put(e.getKey(), e.getValue()[0] + "+" + e.getValue()[1]); } catch (org.json.JSONException ignored) { }
        }
        Presentation shown = presentation();
        line.append(" | ").append(shown.describe());
        try { ev.put("layout", shown.layout.name()).put("shape", shown.shape.name()).put("place", shown.place.name().toLowerCase(java.util.Locale.ROOT))
                .put("state", shown.idle ? "idle" : "playing"); } catch (org.json.JSONException ignored) { }
        if (artFrame != null && artFrame.isShown() && !shown.bleed()) {
            boolean square = Math.abs(artFrame.getWidth() - artFrame.getHeight()) <= 1;
            line.append(" | cover square ").append(square);
            try { ev.put("cover square", square); } catch (org.json.JSONException ignored) { }
        }
        if (description != null && description.getVisibility() == View.VISIBLE) {
            line.append(" | description lines ").append(description.getMaxLines());
            try { ev.put("description lines", description.getMaxLines()); } catch (org.json.JSONException ignored) { }
        }
        Log.i(TAG, line.toString());
        try { UiTelemetry.event("NowPlaying", "np.frame", ev.put("when", when).put("kind", kind())); } catch (org.json.JSONException ignored) { }
    }

    /**
     * On every layout: the frame once at the first draw with an item, and an np.layout-shift line for any part whose
     * top or height moved with no touch in the last second (the measure to drive to zero: final geometry on the
     * first frame, placeholders, never blank space that fills in later).
     */
    private void watchFrame() {
        root.getViewTreeObserver().addOnGlobalLayoutListener(() -> {
            if (isFinishing() || layoutMode != VideoLayout.Mode.PORTRAIT_STAGE || dismissDragging) { frameSeen.clear(); return; }
            boolean item = (controller != null && controller.getMediaItemCount() > 0) || starting != null || frame != null;
            if (!item) { frameSeen.clear(); return; }
            java.util.LinkedHashMap<String, int[]> now = frameNow();
            if (!frameLogged) {
                frameLogged = true;
                frameSeen.putAll(now);
                logFrame("first-draw");
                // And once it has settled (the item landed, its detail answered): the two should match.
                root.postDelayed(() -> { if (!isFinishing() && !dismissDragging) logFrame("settled"); }, 2000);
                return;
            }
            boolean byTouch = SystemClock.elapsedRealtime() - lastTouchAt < 1000;
            for (java.util.Map.Entry<String, int[]> e : now.entrySet()) {
                int[] was = frameSeen.get(e.getKey()), is = e.getValue();
                frameSeen.put(e.getKey(), is);
                if (was == null || (was[0] == is[0] && was[1] == is[1]) || byTouch || "status".equals(e.getKey())) continue;
                Log.i(TAG, "np.layout-shift " + e.getKey() + " top " + (is[0] - was[0]) + "dp height " + (is[1] - was[1]) + "dp");
                note("np.layout-shift", "element", e.getKey(), "topDp", is[0] - was[0], "heightDp", is[1] - was[1], "kind", kind());
            }
        });
    }

    /**
     * A stage list is clipped to its own box. The stage itself is not clipped (its lists reach into the page
     * margin, the small cover's shadow), and a child is clipped to its bounds only by a parent that clips, so a
     * scrolled list drew its rows far below the stage, over the deck (2026-12-07: the idle start panel over
     * "Play something on" and the transport). Clipping the list to its outline keeps the stage open for the rest.
     */
    private static void clipToOwnBounds(View v) {
        v.setOutlineProvider(android.view.ViewOutlineProvider.BOUNDS);
        v.setClipToOutline(true);
    }

    /** A stage list's place: the stage's, widened into the page margin by a flat list item's padding. */
    private FrameLayout.LayoutParams intoMargin() {
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(-1, -1);
        lp.setMarginStart(-dp(ListItem.FLAT_INSET_DP));
        lp.setMarginEnd(-dp(ListItem.FLAT_INSET_DP));
        return lp;
    }

    // The transport's handlers: the deck's row and the text stage's compact transport run the same ones.

    private void playPauseTapped() {
        if (starting != null) { if (active(controller)) controller.pause(); return; }
        if (active(controller)) controller.pause();
        else { if (controller.getPlaybackState() == Player.STATE_IDLE) controller.prepare(); controller.play(); }
    }

    private void previousTapped() {
        if (!chapterSkip(false)) {
            if (previousByCommand()) controller.sendCustomCommand(new SessionCommand(CarControls.PREV_ACTION, Bundle.EMPTY), Bundle.EMPTY);
            else controller.seekToPrevious();
        }
        resetPosition();
    }

    private void nextTapped() {
        skipNext();
        resetPosition();
    }

    /** ±10 s; the text follows the reading again (spec 5.3). */
    private void jump(boolean forward) {
        if (forward) controller.seekForward(); else controller.seekBack();
        resetPosition();
        textStage.follow("seek");
    }

    /** The compact transport's buttons: the deck's handlers, behind the same guard as the deck's icons. */
    private CompactTransport.Host compactControls() {
        return new CompactTransport.Host() {
            @Override public void playPause() { guarded(NowPlayingActivity.this::playPauseTapped); }
            @Override public void back10() { if (can(Player.COMMAND_SEEK_BACK)) guarded(() -> jump(false)); }
            @Override public void forward10() { if (can(Player.COMMAND_SEEK_FORWARD)) guarded(() -> jump(true)); }
            @Override public void previous() { guarded(NowPlayingActivity.this::previousTapped); }
            @Override public void next() { guarded(NowPlayingActivity.this::nextTapped); }
            @Override public void speed(View anchor) { if (controller != null) chooseSpeed(); }
            @Override public void cover() { chooseStage(Stage.ART, "cover"); }
            @Override public void seekTo(long ms) {
                MediaController c = controller;
                if (c == null || !can(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM)) return;
                if (!remote()) localSeek.ask(ms);
                c.seekTo(ms);
                resetPosition();
                note("player.scrub", "from", "text");
                textStage.follow("seek");
            }
        };
    }

    private void guarded(Runnable action) {
        if (controller == null) return;
        try { action.run(); } catch (RuntimeException e) { Log.w(TAG, "now playing: " + e.getClass().getSimpleName()); }
    }

    /** Back and forward 10 s for long items: the icon with "10" over it. */
    private FrameLayout edgeBox(boolean left) {
        FrameLayout box = new FrameLayout(this);
        ImageButton b = icon(left ? R.drawable.dayside_np_replay : R.drawable.dayside_np_forward,
                left ? "Back 10 seconds" : "Forward 10 seconds", 0, () -> jump(!left));
        box.addView(b, new FrameLayout.LayoutParams(-1, -1));
        TextView number = new TextView(this);
        number.setText("10");
        number.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        FrameLayout.LayoutParams nLp = new FrameLayout.LayoutParams(-2, -2, Gravity.CENTER);
        nLp.topMargin = dp(2);
        box.addView(number, nLp);
        UiTelemetry.tag(b, left ? TransportRow.BACK : TransportRow.FORWARD);
        if (left) { leftEdge = b; leftEdgeNumber = number; } else { rightEdge = b; rightEdgeNumber = number; }
        return box;
    }

    /**
     * Swipe the cover sideways to skip, as in Plexamp: it follows the finger, and past a
     * quarter of its width (or a quick flick) it leaves and the next or previous item
     * comes. A tick on a skip. Otherwise it springs back.
     */
    @android.annotation.SuppressLint("ClickableViewAccessibility")
    private void swipeToSkip(View v) {
        final float[] downX = new float[1];
        final long[] downAt = new long[1];
        v.setOnTouchListener((view, e) -> {
            // A video's picture does not skip on a swipe (Chrome.swipeSkips): a tap dims or shows the controls.
            if (videoStage.state() != VideoStage.State.HIDDEN && !Chrome.swipeSkips(MediaKind.VIDEO)) {
                switch (e.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        downX[0] = e.getRawX();
                        downAt[0] = e.getEventTime();
                        return true;
                    case MotionEvent.ACTION_UP:
                        if (Math.abs(e.getRawX() - downX[0]) < dp(8) && e.getEventTime() - downAt[0] < 400) {
                            view.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
                            if (layoutMode.overlaysControls()) { setOverlayShown(!overlayShown); armAutoHide(true); }
                            else setControlsDim(!controlsDim);
                        }
                        return true;
                    default:
                        return true;
                }
            }
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    downX[0] = e.getRawX();
                    downAt[0] = e.getEventTime();
                    view.animate().cancel();
                    return true;
                case MotionEvent.ACTION_MOVE:
                    float dx = e.getRawX() - downX[0];
                    if (Math.abs(dx) > dp(8)) view.getParent().requestDisallowInterceptTouchEvent(true);
                    view.setTranslationX(dx);
                    view.setAlpha(1f - Math.min(0.5f, Math.abs(dx) / (view.getWidth() * 2f)));
                    return true;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    float moved = e.getRawX() - downX[0];
                    long ms = Math.max(1, e.getEventTime() - downAt[0]);
                    boolean flick = Math.abs(moved) > dp(48) && Math.abs(moved) / ms > 0.6f;
                    boolean far = Math.abs(moved) > view.getWidth() / 4f;
                    boolean forward = moved < 0;
                    if (e.getActionMasked() == MotionEvent.ACTION_UP && Math.abs(moved) < dp(8) && ms < 400) {
                        view.animate().translationX(0).alpha(1f).setDuration(120).start();
                        // A tap, not a swipe: the cover turns to the lyrics when there are some.
                        if (!lyrics.isEmpty()) { view.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY); setStage(Stage.LYRICS); }
                        return true;
                    }
                    boolean allowed = forward ? canSkipNext() : canSkipPrevious();
                    if (e.getActionMasked() == MotionEvent.ACTION_UP && (flick || far) && allowed && controller != null) {
                        view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
                        note("player.swipe-skip", "direction", forward ? "next" : "previous");
                        float out = (forward ? -1 : 1) * view.getWidth();
                        // The cover that slides in is the next (or previous) item's, never the old one again.
                        final MediaItem incoming = incomingItem(forward);
                        view.animate().translationX(out).alpha(0f).setDuration(160).withEndAction(() -> {
                            if (controller == null) return;
                            if (forward) skipNext(); else controller.seekToPrevious();
                            resetPosition();
                            if (incoming != null) showIncoming(incoming);
                            view.setTranslationX(-out * 0.35f);
                            view.animate().translationX(0).alpha(1f).setDuration(220).start();
                        }).start();
                    } else {
                        view.animate().translationX(0).alpha(1f).setDuration(200).start();
                    }
                    return true;
                default:
                    return true;
            }
        });
        v.setContentDescription("Cover. Tap for lyrics; swipe left for next, right for previous");
        UiTelemetry.tag(v, "cover");
        v.setClickable(true);
    }

    /**
     * The item a swipe goes to; null when the swipe stays on this one (a chapter, a restart).
     */
    private MediaItem incomingItem(boolean forward) {
        MediaController c = controller;
        if (c == null || !chapters.isEmpty()) return null;
        int to = forward ? c.getNextMediaItemIndex() : c.getPreviousMediaItemIndex();
        // Previous past 3 s restarts this item (Media3's rule): the same cover stays.
        if (!forward && c.getCurrentPosition() > 3000) return null;
        if (to == C.INDEX_UNSET || to < 0 || to >= c.getMediaItemCount()) return null;
        return c.getMediaItemAt(to);
    }

    /**
     * Draws the incoming item's cover from memory (or a neutral box) before the player says it moved, in that item's
     * own box. When the player does not move after all, the next render draws its item and box again.
     */
    private void showIncoming(MediaItem item) {
        boolean video = NodeItems.isVideo(item);
        Uri uri = pickArt(item.mediaMetadata, video);
        remoteArtWh = 0f;
        homeShape = MediaShape.ofHome(NodeItems.media(item), video, remoteArtBackdrop);
        String url = uri == null ? "" : uri.toString();
        Bitmap seen = url.isEmpty() ? null : PlaylistArtwork.cachedAny(url, 900);
        if (seen != null) showArtwork(seen); else placeholder(R.drawable.dayside_np_note);
        // render() decides again from the player, loading the full size if only a smaller copy was in memory.
        shownArtwork = null;
    }

    /** Every color on the screen, from the theme (the cover's, when it has one). */
    private void applyTheme() {
        DaysideTheme t = theme;
        // The page and the status bar take at most 12 % of the cover's colour (NowPlayingFrame.pageColor); no
        // control does: the theme is the app's own, and the play disc is the app's accent.
        int top = NowPlayingFrame.pageColor(t.background, coverAccent, t.dark);
        root.setBackgroundColor(top);
        Window w = getWindow();
        statusTop = top;
        // Mid-drag the status bar stays clear (seeThrough); it takes the new tint when the sheet settles.
        if (!dismissDragging) w.setStatusBarColor(top);
        w.setNavigationBarColor(top);
        View decor = w.getDecorView();
        int flags = decor.getSystemUiVisibility();
        flags = t.dark ? flags & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR : flags | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        decor.setSystemUiVisibility(flags);

        restyleOverlay();
        // Fully opaque over the cover and the poster (nothing shows through); the media's box clips its corners.
        videoError.setBackgroundColor(0xff000000 | ThemeColors.mix(t.background, 0xff000000, 0.6));
        videoCorner = t.radius(DaysideTheme.Radius.MEDIUM);
        artFrame.invalidateOutline();
        t.style(lyricsBadge, Type.LABEL, 0xffffffff, true);
        lyricsBadge.setBackground(t.pressable(DaysideTheme.round(0xa0000000, dp(18))));
        lyricsBadge.setCompoundDrawableTintList(ColorStateList.valueOf(0xffffffff));
        // Over the picture's dark overlay, whatever the theme: white words in the theme's roles.
        t.style(errorWords, Type.BODY, 0xffffffff, false);
        t.style(errorRetry, Type.LABEL, 0xffffffff, true);
        errorRetry.setBackground(t.pressable(null));
        lyricsCover.setBackground(t.round(t.tile, DaysideTheme.Radius.SMALL));
        // The view switcher: a flat chip on the page (no pill), the WHERE chip the bottom row's one fill.
        viewChip.ink(t.ink);
        viewChip.root.setBackground(t.pressable(DaysideTheme.round(0x00000000, dp(24))));
        moreButton.setImageTintList(ColorStateList.valueOf(t.ink));
        if (lockAction != null) {
            lockAction.setTextColor(t.ink);
            lockAction.setCompoundDrawableTintList(ColorStateList.valueOf(t.ink));
        }
        paintPadToggle();
        npStyle(elapsed, NowPlayingFrame.TIMES_SP, t.ink, false);
        npStyle(remaining, NowPlayingFrame.TIMES_SP, t.inkMuted, false);
        if (qualityBadge != null) npStyle(qualityBadge, NowPlayingFrame.LABEL_SP, t.primary, true);
        elapsed.setFontFeatureSettings("tnum");
        remaining.setFontFeatureSettings("tnum");
        // Played in ink, the rest the line's grey: never the cover's accent, so the line reads on any cover.
        wave.setColors(t.ink, t.trackBuffered);
        wave.setScaleColor(t.inkMuted);
        npStyle(title, NowPlayingFrame.TITLE_SP, t.ink, true);
        styleFaceLines(faceNow());
        // Reserved from the first frame with the face it will have (phone 373: a 128 dp guess shrank to 111).
        reserveBlock(faceNow());
        if (description != null) npStyle(description, NowPlayingFrame.SECONDARY_SP, t.inkMuted, false);
        if (infoBlock != null) infoBlock.style(t);
        if (chapterLine != null) npStyle(chapterLine, NowPlayingFrame.META_SP, t.ink, false);
        if (rail != null) rail.setColors(t.ink, t.primary);
        npStyle(qualityLine, NowPlayingFrame.META_SP, t.inkMuted, false);
        qualityLine.setLetterSpacing(0.04f);
        // Status lines are muted (rule 4: the accent is not a text colour); a failure keeps attention.
        npStyle(status, NowPlayingFrame.META_SP, t.inkMuted, false);
        // The text stage: on the page itself, the app's accent for the mark.
        textStage.setTheme(base, t, top);
        t.style(aaButton, Type.LABEL, t.ink, true);
        if (pictureButton != null) pictureButton.setImageTintList(ColorStateList.valueOf(t.ink));
        aaButton.setBackground(t.pressable(DaysideTheme.round(0x00000000, dp(24))));
        // The big button: one fixed colour, the app's accent, with the ink that reads on it (NowPlayingFrame.disc).
        int disc = NowPlayingFrame.disc(t.colors);
        playPause.setBackground(DaysideTheme.round(disc, dp(NowPlayingFrame.PLAY_DP / 2)));
        discInk = NowPlayingFrame.discInk(t.colors);
        playPause.setImageTintList(ColorStateList.valueOf(discInk));
        for (ImageButton b : new ImageButton[] { prev, next, leftEdge, rightEdge }) {
            b.setImageTintList(ColorStateList.valueOf(t.ink));
            b.setBackground(t.pressable(null));
        }
        t.style(stripTitle, Type.BODY, t.ink, true);
        t.style(stripBy, Type.LABEL, t.inkMuted, false);
        stripCover.setBackground(t.round(t.tile, DaysideTheme.Radius.SMALL));
        for (ImageButton b : new ImageButton[] { stripPlay, stripNext }) {
            b.setImageTintList(ColorStateList.valueOf(t.ink));
            b.setBackground(t.pressable(null));
        }
        stripQueue.setImageTintList(ColorStateList.valueOf(t.primary));
        stripQueue.setBackground(t.pressable(null));
        stripProgress.setProgressTintList(ColorStateList.valueOf(t.primary));
        stripProgress.setProgressBackgroundTintList(ColorStateList.valueOf(t.trackBuffered));
        for (TextView n : new TextView[] { leftEdgeNumber, rightEdgeNumber }) {
            npStyle(n, NowPlayingFrame.LABEL_SP, t.ink, true);
        }
        for (ImageButton b : new ImageButton[] { queueButton, lyricsButton, textButton, shuffleButton, qualityButton, moreButton, repeatButton, whereButton }) {
            b.setBackground(t.pressable(DaysideTheme.round(0x00000000, dp(24))));
        }
        // The row's icons that render() does not tint through toggle(): their vector is black.
        whereButton.setImageTintList(ColorStateList.valueOf(t.inkMuted));
        t.style(queueHeading, Type.TITLE, t.ink, true);
        chaptersBack.setImageTintList(ColorStateList.valueOf(t.ink));
        chaptersBack.setBackground(t.pressable(null));
        npStyle(speedLine, NowPlayingFrame.META_SP, t.attention, false);
        // A text button: ink, never the accent (Buttons.text).
        t.style(clearButton, Type.LABEL, t.ink, true);
        clearButton.setBackground(t.pressable(null));
        lyricsView.setTheme(t);
        // The pad.
        for (View k : padSurfaces) {
            k.setBackground(t.pressable(DaysideTheme.round(t.surfaceVariant, dp(48))));
            ((ImageButton) k).setImageTintList(ColorStateList.valueOf(t.ink));
        }
        if (padRing != null) {
            android.graphics.drawable.GradientDrawable ringDisc = new android.graphics.drawable.GradientDrawable();
            ringDisc.setShape(android.graphics.drawable.GradientDrawable.OVAL);
            ringDisc.setColor(t.surfaceVariant);
            padRing.setBackground(ringDisc);
            readingRing.setBackground(ringDisc.getConstantState().newDrawable().mutate());
        }
        List<View> arrows = new ArrayList<>(ringKeys);
        arrows.addAll(readingArrows);
        for (View k : arrows) {
            k.setBackground(t.pressable(DaysideTheme.round(0x00000000, dp(48))));
            ((ImageButton) k).setImageTintList(ColorStateList.valueOf(t.ink));
        }
        if (okKey != null) {
            t.style(okKey, Type.TITLE, t.onPrimary, true);
            okKey.setBackground(t.pressable(DaysideTheme.round(t.primary, dp(48))));
        }
        if (pageRemote != null) pageRemote.style(t);
        // The reading face: the remote cluster's outlines, the page number in the ring's middle.
        if (readingFace != null) {
            npStyle(readingPage, NowPlayingFrame.SECONDARY_SP, t.ink, true);
            readingPage.setAutoSizeTextTypeUniformWithConfiguration(9, NowPlayingFrame.SECONDARY_SP, 1, android.util.TypedValue.COMPLEX_UNIT_SP);
            npStyle(readingZoomLine, NowPlayingFrame.META_SP, t.ink, false);
            npStyle(readingFit, NowPlayingFrame.LABEL_SP, t.ink, true);
            for (View v : new View[] { readingFit, readingClose, readingZoomBox }) {
                android.graphics.drawable.GradientDrawable outline = DaysideTheme.round(0x00000000, dp(NowPlayingFrame.TARGET_DP / 2));
                outline.setStroke(dp(1), t.inkMuted);
                v.setBackground(v == readingZoomBox ? outline : t.pressable(outline));
            }
            readingClose.setImageTintList(ColorStateList.valueOf(t.ink));
        }
        // The rail: plain icons on the page, like the icon row's.
        for (ImageButton b : new ImageButton[] { volumeDownButton, volumeUpButton, readingOut, readingIn }) {
            if (b == null) continue;
            b.setImageTintList(ColorStateList.valueOf(t.ink));
            b.setBackground(t.pressable(DaysideTheme.round(0x00000000, dp(24))));
        }
        if (volumeMark != null) volumeMark.setImageTintList(ColorStateList.valueOf(t.inkMuted));
        // Fit and Fullscreen: the pill's outline, so the row reads as one remote cluster.
        if (fitKey != null) {
            npStyle(fitKey, NowPlayingFrame.LABEL_SP, t.ink, true);
            android.graphics.drawable.GradientDrawable outline = DaysideTheme.round(0x00000000, dp(NowPlayingFrame.TARGET_DP / 2));
            outline.setStroke(dp(1), t.inkMuted);
            fitKey.setBackground(t.pressable(outline));
        }
        if (fullscreenKey != null) {
            android.graphics.drawable.GradientDrawable outline = DaysideTheme.round(0x00000000, dp(NowPlayingFrame.TARGET_DP / 2));
            outline.setStroke(dp(1), t.inkMuted);
            fullscreenKey.setBackground(t.pressable(outline));
            fullscreenKey.setImageTintList(ColorStateList.valueOf(fullscreenShown() ? t.primary : t.ink));
        }
        if (stopHome != null) {
            // Normal ink, no fill, an outline: never red, never the accent.
            npStyle(stopHome, NowPlayingFrame.LABEL_SP, t.ink, false);
            android.graphics.drawable.Drawable sq = getDrawable(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_stop);
            if (sq != null) { sq = sq.mutate(); sq.setTint(t.ink); sq.setBounds(0, 0, dp(18), dp(18)); }
            stopHome.setCompoundDrawablesRelative(sq, null, null, null);
            android.graphics.drawable.GradientDrawable outline = DaysideTheme.round(0x00000000, dp(NowPlayingFrame.TARGET_DP / 2));
            outline.setStroke(dp(1), t.inkMuted);
            stopHome.setBackground(t.pressable(outline));
        }
        // The pill's frame: an outline in the page's quiet line colour, fully round.
        if (deviceBox != null) {
            android.graphics.drawable.GradientDrawable pill = DaysideTheme.round(0x00000000, dp(NowPlayingFrame.TARGET_DP / 2 + Space.XS));
            pill.setStroke(dp(1), t.inkMuted);
            deviceBox.setBackground(pill);
        }
        if (stage == Stage.QUEUE) fillQueue();
        // Every state retints its icons from the new theme, the first frame and Starting too.
        if (title != null) render();
    }

    /** Now playing's type scale (NowPlayingFrame): a size from it, the color, the weight. */
    /** A scratch line for roleLineHeight: the real line height of a style, whatever the block's lines hold now. */
    private TextView metricsLine;

    private int roleLineHeight(int sp, boolean bold) {
        if (metricsLine == null) metricsLine = new TextView(this);
        npStyle(metricsLine, sp, 0, bold);
        return metricsLine.getLineHeight();
    }

    private void npStyle(TextView v, int sp, int color, boolean bold) {
        v.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, sp);
        v.setTextColor(color);
        v.setTypeface(theme.face(bold));
    }

    /** A line of the deck: start-aligned at the page margin (nothing on Now playing is a centred text block). */
    private TextView line() {
        TextView t = new TextView(this);
        t.setGravity(Gravity.START | Gravity.CENTER_VERTICAL);
        t.setMaxLines(1);
        t.setEllipsize(TextUtils.TruncateAt.END);
        return t;
    }

    /** An icon button whose action runs only while a controller is connected. Tinted by applyTheme or render. */
    private ImageButton icon(int drawable, String description, int tint, Runnable action) {
        ImageButton b = new ImageButton(this);
        b.setImageResource(drawable);
        if (tint != 0) b.setImageTintList(ColorStateList.valueOf(tint));
        b.setScaleType(ImageView.ScaleType.FIT_CENTER);
        b.setPadding(dp(12), dp(12), dp(12), dp(12));
        b.setBackground(null);
        b.setContentDescription(description);
        b.setOnClickListener(v -> {
            if (controller == null) return;
            try { action.run(); } catch (RuntimeException e) { Log.w(TAG, "now playing: " + e.getClass().getSimpleName()); }
        });
        return b;
    }

    /** The intents of the controls this screen owns (the screen player holds the screen's own): a seek here, the target switch, a share's landing. */
    private final dev.daysidestation.dayside.cap.mediaservice.shell.Intent<Long> localSeek = PlayerIntents.seek(SystemClock::elapsedRealtime);
    private final dev.daysidestation.dayside.cap.mediaservice.shell.Intent<String> targetIntent = PlayerIntents.target(SystemClock::elapsedRealtime);
    private final dev.daysidestation.dayside.cap.mediaservice.shell.Intent<Boolean> shareIntent = PlayerIntents.shareLanding(SystemClock::elapsedRealtime, () -> share == null ? "" : share.line(targetName));
    private String lastSeekLine = "";
    private android.animation.ValueAnimator playRing;
    private android.graphics.drawable.RotateDrawable ring;

    /** The big button's color for its glyph and ring (applyTheme): readable on the disc. */
    private int discInk = 0xffffffff;

    /**
     * The big button, the one place it is drawn: Pause or Play, or, between them (PlayCue.between),
     * no glyph and a dashed ring turning in the glyph's place.
     */
    private void drawPlayPause(boolean playing, boolean between) {
        UiTelemetry.tag(playPause, TransportRow.tapControl(playing));
        if (between) {
            playPause.setImageDrawable(null);
            playPause.setContentDescription(playing ? "Loading. Pause" : "Loading");
        } else {
            playPause.setImageResource(playing ? R.drawable.dayside_np_pause : R.drawable.dayside_np_play);
            playPause.setContentDescription(playing ? "Pause" : "Play");
        }
        playCue(between);
    }

    /** The play/pause button's ring: a dashed circle that turns while the button is between play and pause. */
    private void playCue(boolean spin) {
        if (spin && playRing == null) {
            android.graphics.drawable.GradientDrawable dash = new android.graphics.drawable.GradientDrawable();
            dash.setShape(android.graphics.drawable.GradientDrawable.OVAL);
            dash.setStroke(dp(3), discInk, dp(6), dp(6));
            dash.setColor(0);
            ring = new android.graphics.drawable.RotateDrawable();
            ring.setDrawable(dash);
            ring.setFromDegrees(0);
            ring.setToDegrees(360);
            playPause.setForeground(ring);
            playRing = android.animation.ValueAnimator.ofInt(0, 10000);
            playRing.setDuration(1200);
            playRing.setRepeatCount(android.animation.ValueAnimator.INFINITE);
            playRing.setInterpolator(new android.view.animation.LinearInterpolator());
            playRing.addUpdateListener(a -> { if (ring != null) ring.setLevel((Integer) a.getAnimatedValue()); });
            playRing.start();
        } else if (!spin && playRing != null) {
            playRing.cancel();
            playRing = null;
            ring = null;
            playPause.setForeground(null);
        }
    }
    private android.animation.ObjectAnimator seekPulse;

    /** A seek held on a screen (PendingSeek): the elapsed time pulses softly and TalkBack hears the target once. */
    private void seekCue(String line) {
        boolean seeking = SeekCue.seeking(line);
        if (seeking && seekPulse == null) {
            seekPulse = android.animation.ObjectAnimator.ofFloat(elapsed, View.ALPHA, 1f, 0.35f);
            seekPulse.setDuration(600);
            seekPulse.setRepeatMode(android.animation.ValueAnimator.REVERSE);
            seekPulse.setRepeatCount(android.animation.ValueAnimator.INFINITE);
            seekPulse.start();
        } else if (!seeking && seekPulse != null) {
            seekPulse.cancel();
            seekPulse = null;
            elapsed.setAlpha(1f);
        }
        String say = SeekCue.announcement(lastSeekLine, line);
        lastSeekLine = line == null ? "" : line;
        if (say != null) wave.announceForAccessibility(say);
    }

    private static void enable(View v, boolean on) {
        v.setEnabled(on);
        v.setAlpha(on ? 1f : 0.3f);
        if (v instanceof ViewGroup) for (int i = 0; i < ((ViewGroup) v).getChildCount(); i++) ((ViewGroup) v).getChildAt(i).setEnabled(on);
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    /**
     * The D-pad is offered for a remote target that takes input: a hub speaker locks "input" (config.locked), a
     * screen does not send the list.
     */
    /** The target refuses {@code control} (its config.locked, as the session's comma list). */
    static boolean locks(String lockedWords, String control) {
        if (lockedWords == null || lockedWords.isEmpty()) return false;
        for (String w : lockedWords.split(",")) if (control.equals(w.trim())) return true;
        return false;
    }

    /**
     * Shuffle on a target that refuses it (a hub speaker: it cannot reshuffle what it plays): the button stays,
     * dimmed, and a tap says why and what works instead, never a dead button with no reason.
     */
    /** False for what a screen says would be lost by moving it (ScreenSnapshot.actions without "move"). */
    private boolean movable() { return !(remote() && locks(remoteLocked, "move")); }

    private boolean shuffleRefused() { return remote() && locks(remoteLocked, "shuffle"); }

    /** The icon row's shuffle and lyrics slots: shuffle moves to lyrics' slot beside speed on a screen's video. */
    private FrameLayout shuffleSlot, lyricsSlot, whereSlot, qualitySlot;
    /** Video's quality slot (renderQualitySlot). */
    private ImageButton qualityButton;
    private View shuffleDot, repeatDot;
    private boolean rowTextItem;

    /**
     * Music's icon row (NowPlayingFrame.iconRow): Lyrics' slot only with lyrics (or a text item's Text), the device
     * only on a screen's view without them; the shown ones share the row evenly. Shuffle and repeat that are on
     * carry a dot.
     */
    private void paintIconRow(boolean hasItem, boolean textItem) {
        if (lyricsSlot == null || whereSlot == null) return;
        renderStopHome();
        if (!isVideo()) {
            // Every audio kind (phone 374): the kind's slots, Move always (NowPlayingFrame.audioSlots).
            java.util.List<String> row = NowPlayingFrame.audioSlots(audioKindNow(), textItem);
            placeShuffle(ShuffleControl.Slot.SHUFFLE);
            boolean sh = row.contains("shuffle"), sp = row.contains("speed"), tx = row.contains("text");
            shuffleButton.setVisibility(sh ? View.VISIBLE : View.GONE);
            speedButton.setVisibility(sp ? View.VISIBLE : View.GONE);
            vis(shuffleSlot, sh || sp);
            vis((View) repeatButton.getParent(), row.contains("repeat"));
            lyricsButton.setVisibility(View.GONE);
            textButton.setVisibility(tx ? View.VISIBLE : View.GONE);
            vis(lyricsSlot, tx);
            vis(whereSlot, movable() && row.contains("move"));
            whereButton.setVisibility(View.VISIBLE);
            paintDot(shuffleDot, shuffleButton);
            paintDot(repeatDot, repeatButton);
            return;
        }
        // Video (the chip row is gone): Queue · speed · Quality · Move, bare slots (NowPlayingFrame.videoSlots).
        boolean jumps = MediaKind.controls(kind()).jumps;
        java.util.List<String> row = NowPlayingFrame.videoSlots(jumps, qualitySlot != null && qualitySlot.getVisibility() == View.VISIBLE);
        placeShuffle(ShuffleControl.Slot.SHUFFLE);
        shuffleButton.setVisibility(View.GONE);
        speedButton.setVisibility(row.contains("speed") ? View.VISIBLE : View.GONE);
        vis(shuffleSlot, row.contains("speed"));
        vis((View) repeatButton.getParent(), false);
        vis(lyricsSlot, false);
        vis(whereSlot, hasItem && movable() && row.contains("move"));
        whereButton.setVisibility(View.VISIBLE);
        paintDot(shuffleDot, shuffleButton);
        paintDot(repeatDot, repeatButton);
    }

    private static void vis(View v, boolean on) {
        int want = on ? View.VISIBLE : View.GONE;
        if (v != null && v.getVisibility() != want) v.setVisibility(want);
    }

    private void paintDot(View dot, ImageButton b) {
        if (dot == null || theme == null) return;
        boolean on = b.isSelected() && b.getVisibility() == View.VISIBLE && b.getParent() == dot.getParent();
        dot.setBackground(DaysideTheme.round(theme.primary, dp(2)));
        int v = on ? View.VISIBLE : View.GONE;
        if (dot.getVisibility() != v) dot.setVisibility(v);
    }

    /** Puts the shuffle button in its slot (ShuffleControl.Slot); NONE leaves it where it is (it is hidden). */
    private void placeShuffle(ShuffleControl.Slot slot) {
        FrameLayout want = slot == ShuffleControl.Slot.BESIDE_SPEED ? lyricsSlot : slot == ShuffleControl.Slot.SHUFFLE ? shuffleSlot : null;
        if (want == null || shuffleButton.getParent() == want) return;
        ((ViewGroup) shuffleButton.getParent()).removeView(shuffleButton);
        want.addView(shuffleButton, new FrameLayout.LayoutParams(dp(48), dp(48), Gravity.CENTER));
    }

    /**
     * A tap on a line of the context block: an episode's course or season line opens its page by the block's own
     * rule (ContextBlock.tap, the same rule that drew its mark); a sleeve's lines open the makers and the source home
     * named, else look the artist or album up by name.
     */
    private void tapLine(ContextBlock.Line line, TextView view, String lookupKind) {
        ContextBlock b = links;
        if (b == null) {
            if (line == ContextBlock.Line.COURSE && !namesPeople.isEmpty()) openPeople();
            else if (line == ContextBlock.Line.EPISODE && namesSource != null) openTarget(namesSource, namesMedia, "", false);
            else lookupLine(view, lookupKind);
            return;
        }
        // An episode's lines: the context (the by-line's place) goes up to its parent; the section opens nothing.
        switch (line == ContextBlock.Line.COURSE ? b.contextTap() : ContextBlock.Opens.NONE) {
            case SHOW: openContext(false); return;
            case SEASON: openContext(true); return;
            default: note("player.line-tap", "line", line.name().toLowerCase(Locale.ROOT), "opens", "none");
        }
    }

    /** The person line's tap: its one maker, or a sheet of them, each a full row (a name in a line of text is too small to press). */
    private void openPeople() {
        List<Relations.Target> people = namesPeople;
        MediaFacts media = namesMedia;
        if (people.size() == 1) { openTarget(people.get(0), media, "", false); return; }
        CharSequence name = title.getText();
        dev.daysidestation.dayside.shellkit.ItemSheet sheet = dev.daysidestation.dayside.shellkit.ItemSheet.of(this, "NowPlaying").heading(name == null ? "" : name.toString(), "");
        for (Relations.Target p : people) sheet.row(dev.daysidestation.dayside.shellkit.R.drawable.dayside_ic_person, p.title, () -> openTarget(p, media, "", false));
        sheet.show();
    }

    /** Opens a place an item leads to (GoTo): on a screen it is scoped to the screen, as openContext's pages are. Playback goes on. */
    private void openTarget(Relations.Target to, MediaFacts media, String contentId, boolean onlySeason) {
        note("player.go-to", "kind", to.kind, "opens", to.id.isEmpty() ? "search" : "page", "target", remote() ? "screen" : "local");
        GoTo.open(this, to, media, contentId, onlySeason, remote() ? target : "", remote() ? targetName : "");
    }

    /**
     * Opens the season's or the show's page. On a screen it is scoped to the screen (its Play and Shuffle play
     * there); on this phone it is the library's own page. Playback goes on either way.
     */
    private void openContext(boolean season) {
        ShowContext ctx = namesContext;
        String id = season ? ctx.seasonId : ctx.showId;
        if (id.isEmpty()) return;
        String name = season ? ctx.seasonTitle : ctx.showTitle;
        // A show's only season stands for the show (OneSeason): titled by it, nothing to go up to.
        boolean only = season && OneSeason.onlySeason(namesSeries);
        note("player.view-context", "level", season ? "season" : "show", "target", remote() ? "screen" : "local", "onlySeason", only);
        if (season) {
            BrowseActivity.openSeason(this, ShowContext.page(id), ctx.showTitle, ctx.seasonTitle, only,
                    remote() ? target : "", remote() ? targetName : "", PageWords.container(namesMedia, id));
            return;
        }
        if (remote()) BrowseActivity.openOn(this, ShowContext.page(id), season ? "season" : "show",
                name, season ? ctx.showTitle : "", target, targetName);
        else BrowseActivity.open(this, "level", ShowContext.page(id), season ? "season" : "show", name, season ? ctx.showTitle : "", "");
    }

    /** Shuffle's place and state for what is loaded now (ShuffleControl). */
    private ShuffleControl shuffleControl(boolean hasItem, boolean jumps) {
        MediaController c = controller;
        // An episode (a show or series context, here or on a screen) is watched in order: no shuffle.
        boolean episode = hasItem && ContextBlock.of(namesSeries, namesContext, "", namesMedia).episode();
        return ShuffleControl.of(episode, deviceKind() == DeviceSurface.Kind.SCREEN, jumps, hasItem,
                c == null ? 0 : c.getMediaItemCount(), shuffleRefused(), can(Player.COMMAND_SET_SHUFFLE_MODE));
    }

    private void shuffleTapped() {
        MediaController c = controller;
        boolean hasItem = c != null && c.getCurrentMediaItem() != null;
        ShuffleControl sc = shuffleControl(hasItem, MediaKind.controls(kind()).jumps);
        if (sc.works) {
            boolean on = !c.getShuffleModeEnabled();
            note("player.shuffle", "on", on, "target", remote() ? "screen" : "local", "items", c.getMediaItemCount());
            c.setShuffleModeEnabled(on);
            return;
        }
        String said = sc.refusal(targetName);
        if (said.isEmpty()) return;
        note("player.shuffle-refused", "why", sc.why == ShuffleControl.Why.ONE_ITEM ? "one-item" : "locked");
        volumeLine = said;
        render();
        main.postDelayed(() -> { if (said.equals(volumeLine)) { volumeLine = ""; render(); } }, 6000);
    }

    static boolean padOffered(boolean remote, String lockedWords) {
        if (!remote) return false;
        if (lockedWords == null || lockedWords.isEmpty()) return true;
        for (String w : lockedWords.split(",")) if ("input".equals(w.trim())) return false;
        return true;
    }

    /** A hub speaker: its registry type says so, or its id has the speakers' shared prefix (before the list arrives). */
    static boolean speakerTarget(String type, String id) {
        return "speaker".equals(type) || (id != null && id.startsWith("speaker-"));
    }

    static String clock(long ms) {
        long s = Math.max(0, ms) / 1000;
        long h = s / 3600, m = (s % 3600) / 60, sec = s % 60;
        return h > 0 ? String.format(Locale.US, "%d:%02d:%02d", h, m, sec) : String.format(Locale.US, "%d:%02d", m, sec);
    }

    /**
     * The cover's box: as large as the stage allows, in the picture's shape (square, or
     * 16:9 for a video's still), centred.
     */
    private static final class AspectFrame extends FrameLayout {
        private float ratio = 1f;

        AspectFrame(Context c) { super(c); }

        /** The tallest it may be in px (a screen's art), 0 for no cap: the width follows, so the shape holds. */
        private int maxHeight;

        void setMaxHeight(int px) {
            if (px == maxHeight) return;
            maxHeight = px;
            requestLayout();
        }

        void setRatio(float r) {
            if (r == ratio) return;
            ratio = r;
            requestLayout();
        }

        /** Full bleed (one column): the whole width, the picture cropped to its box (NowPlayingFrame.mediaBox). */
        private boolean bleed;
        /** A live video's surface is in the box: it keeps its shape (never cropped or stretched). */
        private boolean live;

        void setBleed(boolean on) { if (on != bleed) { bleed = on; requestLayout(); } }

        /** What the deck under it needs at a width, px (one column); null: nothing reserved. */
        private java.util.function.IntUnaryOperator deckNeed;

        void setDeckNeed(java.util.function.IntUnaryOperator need) { deckNeed = need; }

        /** Audio in one column (phone 373): the side its player decided this measure pass (fitCover), 0 for none. */
        private int side;

        void setSideQuiet(int px) { side = px; }

        void setLive(boolean on) { if (on != live) { live = on; requestLayout(); } }

        /** The live picture's surface: laid out larger than the box so the picture covers it (FrameTrim.cover). */
        private View surface;
        /** The picture inside a baked-in border, as shares of the frame (FrameTrim.share); null for the whole frame. */
        private float[] window;
        /** The surface's place in the box as last laid out, {left, top, width, height}. */
        final int[] surfaceRect = new int[4];

        void setSurface(View v) { surface = v; requestLayout(); }

        void setWindow(float[] w) {
            if (java.util.Arrays.equals(w, window)) return;
            window = w;
            requestLayout();
        }

        float[] window() { return window; }

        private boolean cropping() { return bleed && live && surface != null && surface.getParent() == this; }

        @Override protected void onLayout(boolean changed, int l, int t, int r, int b) {
            super.onLayout(changed, l, t, r, b);
            if (!cropping()) {
                if (android.os.Build.VERSION.SDK_INT >= 33 && surface != null) surface.setClipBounds(null);
                return;
            }
            int w = r - l, h = b - t;
            int[] at = FrameTrim.cover(w, h, ratio, window);
            System.arraycopy(at, 0, surfaceRect, 0, 4);
            surface.measure(MeasureSpec.makeMeasureSpec(at[2], MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(at[3], MeasureSpec.EXACTLY));
            surface.layout(at[0], at[1], at[0] + at[2], at[1] + at[3]);
            // The box clips the picture (its outline, and from Android 13 the surface's own clip bounds).
            if (android.os.Build.VERSION.SDK_INT >= 33) surface.setClipBounds(new android.graphics.Rect(-at[0], -at[1], -at[0] + w, -at[1] + h));
        }

        @Override protected void onMeasure(int w, int h) {
            int maxW = MeasureSpec.getSize(w), maxH = MeasureSpec.getSize(h);
            if (MeasureSpec.getMode(h) == MeasureSpec.UNSPECIFIED) maxH = Math.round(maxW * ratio);
            int width, height;
            if (bleed) {
                // One column: the deck's rows first, the media in what they leave (NowPlayingFrame.mediaRoom).
                if (deckNeed != null && MeasureSpec.getMode(h) != MeasureSpec.UNSPECIFIED) {
                    maxH = NowPlayingFrame.mediaRoom(maxH, deckNeed.applyAsInt(maxW), Math.round(96 * getResources().getDisplayMetrics().density));
                }
                int[] box = NowPlayingFrame.mediaBox(maxW, maxH, ratio, maxHeight);
                width = box[0];
                height = box[1];
            } else {
                if (maxHeight > 0) maxH = Math.min(maxH, maxHeight);
                if (side > 0) maxH = Math.min(maxH, side);
                width = Math.min(maxW, Math.round(maxH / ratio));
                height = Math.round(width * ratio);
            }
            super.onMeasure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY));
        }
    }

    private String fromPhoneFor = "";
    private boolean fromPhone;

    /** Whether the current track plays from its kept copy; looked up once per track, off the main thread. */
    private boolean fromPhone(MediaItem item) {
        String id = item == null ? "" : item.mediaId;
        if (!id.equals(fromPhoneFor)) {
            fromPhoneFor = id;
            fromPhone = false;
            if (!id.isEmpty() && io != null) io.execute(() -> {
                boolean here;
                try { here = KeepStore.get(this).playsFromPhone(id); } catch (RuntimeException e) { here = false; }
                boolean answer = here;
                main.post(() -> { if (id.equals(fromPhoneFor) && answer != fromPhone) { fromPhone = answer; render(); } });
            });
        }
        return fromPhone;
    }
}
