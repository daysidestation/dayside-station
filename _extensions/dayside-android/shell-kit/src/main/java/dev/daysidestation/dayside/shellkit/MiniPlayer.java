package dev.daysidestation.dayside.shellkit;

import android.app.Activity;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.widget.LinearLayout;

import java.util.ArrayList;
import java.util.List;

/**
 * The one mini player (ops:docs/superpowers/specs/2026-11-26-phone-lookup-and-browse.md §11),
 * at the bottom of every browse screen: the home's tabs, Search, the Library and its levels,
 * every detail page, On this phone. Not on Now playing (it is the expanded player) nor on
 * the capture screens.
 *
 * <p>A stack of rails (MiniPlayerRail), one per player in use: this phone on top, then each
 * watched player (WatchList) that has something loaded, newest first, with no upper limit.
 * What each plays is NowPlayingNote's; which players are watched is WatchList's; the order
 * and folding are MiniPlayerStack's. Past {@link MiniPlayerStack#MAX_SHARE} of the window the
 * rails fold into an accordion: one full, the rest slim lines, and a tap on a slim one opens
 * it in place. The stack takes no room when nothing is loaded.
 *
 * <p>A screen adds {@link #view()} as the last child of its vertical root (so its list ends
 * above the stack) and calls {@link #start()}/{@link #stop()} from onStart/onStop and
 * {@link #release()} from onDestroy.
 */
public final class MiniPlayer {
    static final String NOW_PLAYING = "dev.daysidestation.dayside.cap.mediaservice.shell.NowPlayingActivity";
    /** Reads every watched player (in the media service module): started when the stack shows with a watch list. */
    static final String REMOTE_SERVICE = "dev.daysidestation.dayside.cap.mediaservice.shell.RemoteControlService";

    /** The extra that makes Now playing open its target picker (Play on…); NowPlayingActivity reads it. */
    public static final String EXTRA_PICKER = "np.picker";
    /**
     * The extras that make Now playing open its picker to move a phone playing to home (audio intake) to a
     * screen: the phone's source id and its name. The Devices tab's Speakers sends them; NowPlayingActivity reads them.
     */
    public static final String EXTRA_INTAKE_MOVE = "np.intakeMove";
    public static final String EXTRA_INTAKE_NAME = "np.intakeName";

    /** The rail's bounds Now playing grows out of when opened by a tap on it (MiniBounds' twelve ints). */
    public static final String EXTRA_FROM_MINI = "np.fromMini";

    /** The mini player's view tag: a line drawn over the screen (a keep in progress) sits above it. */
    public static final String VIEW_TAG = "dayside.miniPlayer";

    /** A full rail's height, for the fold rule. */
    private static final int FULL_RAIL_DP = 62;

    private final Activity activity;
    private final String screen;
    private final LinearLayout stack;
    private final List<MiniPlayerRail> rails = new ArrayList<>();
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable sync = this::sync;
    private final NowPlayingNote.Listener noteChanged = () -> post();
    private final WatchList.Listener watchChanged = () -> post();
    private boolean listening;
    /** The accordion's full rail, by target; "" for the top one. */
    private String open = "";

    public static MiniPlayer attach(Activity a, String screen) { return new MiniPlayer(a, screen); }

    private MiniPlayer(Activity a, String screen) {
        activity = a;
        this.screen = screen;
        stack = new LinearLayout(a);
        stack.setOrientation(LinearLayout.VERTICAL);
        stack.setTag(VIEW_TAG);
        // The one notice sits above the rails, never on them (phone 385).
        Notice.keepClear(stack);
    }

    /** The stack, to add as the last child of the screen's vertical root. */
    public View view() { return stack; }

    public void start() {
        if (listening) return;
        listening = true;
        // A paused item the service let go of (stopped in the background) comes back: the rail follows its report.
        if (MiniPlayerState.wake(NowPlayingNote.forTarget("local"), ShellStart.savedQueue(activity))) {
            ShellStart.wakeSavedQueue(activity);
        }
        // Watched players are read by the remote service: after a restart nothing else starts it.
        if (!WatchList.all(activity).isEmpty()) {
            try { activity.startService(new Intent().setClassName(activity, REMOTE_SERVICE)); }
            catch (RuntimeException absentOrRefused) { /* a build without it, or the background: the rails wait */ }
        }
        NowPlayingNote.listen(noteChanged);
        WatchList.listen(watchChanged);
        sync();
        for (MiniPlayerRail r : rails) r.start();
    }

    public void stop() {
        listening = false;
        NowPlayingNote.unlisten(noteChanged);
        WatchList.unlisten(watchChanged);
        main.removeCallbacks(sync);
        for (MiniPlayerRail r : rails) r.stop();
    }

    /** Call from the screen's onDestroy. */
    public void release() {
        stop();
        for (MiniPlayerRail r : rails) r.release();
    }

    private void post() {
        main.removeCallbacks(sync);
        main.post(sync);
    }

    /** Rails to match the players in use, each bound to its target, folded when they would take too much room. */
    private void sync() {
        if (activity.isDestroyed()) return;
        List<String> watched = new ArrayList<>();
        for (WatchList.Watched w : WatchList.all(activity)) watched.add(w.id);
        List<String> targets = MiniPlayerStack.targets(NowPlayingNote.forTarget("local") != null, watched,
                id -> NowPlayingNote.forTarget(id) != null);
        while (rails.size() < targets.size()) {
            MiniPlayerRail r = new MiniPlayerRail(activity, screen);
            rails.add(r);
            stack.addView(r.view(), new LinearLayout.LayoutParams(-1, -2));
            if (listening) r.start();
        }
        while (rails.size() > targets.size()) {
            MiniPlayerRail r = rails.remove(rails.size() - 1);
            r.release();
            stack.removeView(r.view());
        }
        int openIndex = Math.max(0, targets.indexOf(open));
        float density = activity.getResources().getDisplayMetrics().density;
        int limit = Math.round(activity.getResources().getDisplayMetrics().heightPixels * MiniPlayerStack.MAX_SHARE);
        boolean[] slim = MiniPlayerStack.compact(targets.size(), Math.round(FULL_RAIL_DP * density), limit, openIndex);
        int folded = 0;
        for (boolean b : slim) if (b) folded++;
        // Which players have a rail, and how many are folded: recorded when that changes.
        UiTelemetry.transition(screen, "mini.rails", "mini.rails", String.join(",", targets) + "/" + folded,
                "rails", targets.size(), "folded", folded);
        for (int i = 0; i < targets.size(); i++) {
            final String target = targets.get(i);
            MiniPlayerRail r = rails.get(i);
            r.bind(target);
            r.compact(slim[i], () -> { open = target; sync(); });
        }
    }
}
