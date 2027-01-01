package dev.daysidestation.dayside.cap.nativehome.shell;

import android.app.Activity;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextClock;
import android.widget.TextView;

import dev.daysidestation.dayside.api.HomeController;
import dev.daysidestation.dayside.api.HomeHost;
import dev.daysidestation.dayside.api.KioskSlot;
import dev.daysidestation.dayside.api.ShellComponents;
import dev.daysidestation.dayside.shellkit.DaysideTheme;
import dev.daysidestation.dayside.shellkit.ShellStart;
import dev.daysidestation.dayside.shellkit.Space;
import dev.daysidestation.dayside.shellkit.UiTelemetry;

/**
 * The native home. An Activity must be declared in the installed APK, so this class lives
 * in the shell; what it shows belongs to a payload-side HomeController (native-home).
 * Until one attaches, and whenever one fails, it shows its own screen: the time and one line.
 *
 * It is the device's lock screen (the payload keeps Android's keyguard disabled), and it
 * shows over the keyguard should one be up, so a wake lands here. It does not turn the
 * screen on by itself: a wake is the power button or home's screen-power call, and a home
 * brought to the front at night (a session's end) leaves a dark screen dark. The hardware
 * volume keys do nothing while it is in front: no change and no panel. A cast's window and
 * a session's game or player are other Activities, where the keys work as usual, and
 * remote volume (the control API's /volume) never passes through a key.
 *
 * Rule for editing this file: forward, do not decide. A change here needs a shell install;
 * a change in the controller is a payload swap.
 */
public class HomeActivity extends Activity implements HomeHost {
    private static final String TAG = "Dayside-Home";
    /** A controller that has stayed attached this long is taken to be healthy again. */
    private static final long HEALTHY_AFTER_MS = 60_000L;

    private final Handler main = new Handler(Looper.getMainLooper());
    /** Main thread only. */
    private HomeController current;
    /** The controller that threw and waits to be attached again, and how often it has been tried. */
    private HomeController failed;
    private int retryAttempts;
    private volatile boolean resumed;
    private FrameLayout root;

    private final Runnable retryAttach = () -> {
        HomeController again = failed;
        if (again == null || current != null || isFinishing() || isDestroyed()) return;
        failed = null;
        attachNow(again);
    };
    private final Runnable markHealthy = () -> { if (current != null) retryAttempts = 0; };

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (android.os.Build.VERSION.SDK_INT >= 27) setShowWhenLocked(true);
        else getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        UiTelemetry.install(this);
        // The home draws its own Lock control (the payload's open bar).
        dev.daysidestation.dayside.shellkit.LockControl.ownSlot(getClass().getName());
        root = new FrameLayout(this);
        setContentView(root);
        showFallback("Starting up");
        if (!ShellStart.ensure(this)) showFallback("Could not start the app");
        ShellComponents.publish(COMPONENT, this);
    }

    // ── HomeHost ──────────────────────────────────────────────────────────────

    @Override public Object activity() { return this; }

    @Override public boolean resumed() { return resumed; }

    @Override public void setLockTask(final boolean on) {
        runOnUiThread(() -> {
            try {
                if (on && !lockTaskActive()) startLockTask();
                if (!on && lockTaskActive()) stopLockTask();
            } catch (RuntimeException e) {
                // Not allowlisted, or not this task's to stop: the payload reads lockTaskActive().
                Log.w(TAG, "lock task " + (on ? "start" : "stop") + " refused: " + e);
            }
        });
    }

    @Override public void setKeepScreenOn(final boolean on) {
        runOnUiThread(() -> {
            if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        });
    }

    @Override public boolean lockTaskActive() {
        try {
            android.app.ActivityManager am = (android.app.ActivityManager) getSystemService(ACTIVITY_SERVICE);
            return am != null && am.getLockTaskModeState() != android.app.ActivityManager.LOCK_TASK_MODE_NONE;
        } catch (RuntimeException e) {
            return false;
        }
    }

    @Override public void attach(final HomeController next) {
        runOnUiThread(() -> {
            if (next != failed) { failed = null; retryAttempts = 0; }
            main.removeCallbacks(retryAttach);
            attachNow(next);
        });
    }

    @Override public void detach(final HomeController expected) {
        runOnUiThread(() -> {
            if (failed == expected) { failed = null; main.removeCallbacks(retryAttach); }
            if (current != expected || expected == null) return;
            current = null;
            try { expected.onDetached(); } catch (Throwable t) { Log.w(TAG, "detach threw", t); }
            showFallback("Restarting");
        });
    }

    private void attachNow(HomeController next) {
        if (next == current) return;
        HomeController old = current;
        current = null;
        if (old != null) {
            try { old.onDetached(); } catch (Throwable t) { Log.w(TAG, "detach threw", t); }
        }
        if (next == null || isFinishing() || isDestroyed()) {
            showFallback("Restarting");
            return;
        }
        Object view;
        try {
            view = next.createView(this);
        } catch (Throwable t) {
            fail(next, "createView", t);
            return;
        }
        if (!(view instanceof View)) {
            fail(next, "createView", new IllegalStateException("not a View: " + view));
            return;
        }
        current = next;
        root.removeAllViews();
        root.addView((View) view, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        if (resumed) guard("resume", next::onResumed);
        main.removeCallbacks(markHealthy);
        main.postDelayed(markHealthy, HEALTHY_AFTER_MS);
    }

    // ── lifecycle, forwarded ──────────────────────────────────────────────────

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        immersive();
        HomeController c = current;
        if (c != null) guard("resume", c::onResumed);
    }

    @Override protected void onPause() {
        resumed = false;
        HomeController c = current;
        if (c != null) guard("pause", c::onPaused);
        super.onPause();
    }

    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) immersive();
    }

    /** The locked home: the volume keys are taken here, before the system can change a volume or show its panel. */
    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        if (isVolumeKey(event.getKeyCode())) return true;
        return super.dispatchKeyEvent(event);
    }

    static boolean isVolumeKey(int keyCode) {
        return keyCode == KeyEvent.KEYCODE_VOLUME_UP || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN
                || keyCode == KeyEvent.KEYCODE_VOLUME_MUTE;
    }

    /** Dismiss the parent overlay without leaving Home. */
    @SuppressWarnings("deprecation")
    @Override public void onBackPressed() {
        HomeController c = current;
        if (c != null) guard("back", c::onBack);
    }

    @Override protected void onDestroy() {
        if (ShellComponents.get(COMPONENT) == this) ShellComponents.publish(COMPONENT, null);
        main.removeCallbacks(retryAttach);
        main.removeCallbacks(markHealthy);
        failed = null;
        HomeController old = current;
        current = null;
        if (old != null) {
            try { old.onDetached(); } catch (Throwable t) { Log.w(TAG, "detach threw", t); }
        }
        super.onDestroy();
    }

    // ── helpers ───────────────────────────────────────────────────────────────

    @SuppressWarnings("deprecation")
    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    private void guard(String what, Runnable r) {
        HomeController c = current;
        try { r.run(); } catch (Throwable t) { fail(c, what, t); }
    }

    /** Drop the controller, show the fallback, and try it again later (KioskSlot's back-off). */
    private void fail(HomeController c, String what, Throwable t) {
        Log.e(TAG, "home controller threw in " + what, t);
        if (c != null && c == current) {
            current = null;
            try { c.onDetached(); } catch (Throwable ignored) { }
        }
        showFallback("Something went wrong. Trying again");
        if (c != null) {
            failed = c;
            main.removeCallbacks(retryAttach);
            main.postDelayed(retryAttach, KioskSlot.retryDelayMs(retryAttempts++));
        }
    }

    /** The time and one line, in the design system's tokens. Needs nothing from the payload. */
    private void showFallback(String line) {
        if (root == null) return;
        DaysideTheme theme = DaysideTheme.of(this);
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setGravity(Gravity.CENTER);
        column.setBackgroundColor(theme.background);
        TextClock clock = new TextClock(this);
        clock.setFormat12Hour("h:mm");
        clock.setFormat24Hour("H:mm");
        theme.style(clock, DaysideTheme.Type.NUMERAL, theme.ink, true);
        clock.setGravity(Gravity.CENTER);
        column.addView(clock);
        TextView status = theme.text(this, line, DaysideTheme.Type.BODY, theme.inkMuted, false);
        status.setGravity(Gravity.CENTER);
        status.setPadding(0, Space.px(this, Space.M), 0, 0);
        column.addView(status);
        root.removeAllViews();
        root.addView(column, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
    }
}
