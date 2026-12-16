package dev.daysidestation.dayside.shellkit;

import android.app.Activity;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.VelocityTracker;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.view.ViewTreeObserver;
import android.view.Window;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONObject;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;

/**
 * The one notice: a one-line pill, "Stopped · Undo", under the screen's top bar, away from where a thumb presses
 * (NoticeRules.place, the one place that decides; no screen positions it). It goes after 4 s, on a swipe sideways
 * or up, on a touch anywhere else, or when the screen is left; each of those keeps what was done (nothing is
 * undone). Only its own bounds take touches: a touch elsewhere reaches the screen beneath (and puts it away). One at
 * a time in the app: a new one replaces it. Logged as notice.show and notice.dismiss {how}.
 */
public final class Notice {
    private Notice() { }

    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static Shown shown;
    private static final NoticeRules.Slot SLOT = new NoticeRules.Slot((id, how) -> { if (shown != null && shown.id == id) shown.gone(how); });

    /** Shows {@code text} with {@code action} (null: none) running {@code then}; {@code screen} names it in the log. */
    public static void show(Activity a, String screen, String text, String action, Runnable then) {
        if (a == null || a.isFinishing() || a.isDestroyed()) return;
        ViewGroup content = a.findViewById(android.R.id.content);
        if (!(content instanceof FrameLayout)) return;
        new Shown(a, (FrameLayout) content, screen, text, action, then);
    }

    /**
     * The one way to tell the person something in a line, from anywhere (a screen, one that is closing, a service, a
     * tile). Never Android's toast: it sits over the bottom, where the thumb presses, and nothing can move it. A Dayside
     * screen in front shows it under its top bar; with none in front (another app, the home screen) it is a banner at
     * the top of the screen that goes by itself. A screen that says something and closes is waited for briefly, so the
     * line lands on the screen beneath it.
     */
    public static void say(Context context, String text) {
        if (context == null || text == null || text.trim().isEmpty()) return;
        Context app = context.getApplicationContext();
        AppVisibility.visible(app);
        MAIN.post(new Runnable() {
            int tries;
            @Override public void run() {
                Activity a = AppVisibility.front(app);
                if (a != null) {
                    show(a, a.getClass().getSimpleName(), text, null, null);
                    return;
                }
                if (AppVisibility.visible(app) && tries++ < SAY_TRIES) { MAIN.postDelayed(this, SAY_WAIT_MS); return; }
                banner(app, text);
            }
        });
    }

    private static final int SAY_TRIES = 6;
    private static final long SAY_WAIT_MS = 100;
    private static final String BANNER_CHANNEL = "dayside_notice";
    private static final int BANNER_ID = 0x0D5A;

    /** At the top of the screen over another app: a heads-up that goes in NoticeRules' time plus a little; one at a time. */
    private static void banner(Context app, String text) {
        try {
            android.app.NotificationManager nm = app.getSystemService(android.app.NotificationManager.class);
            if (nm == null) return;
            if (android.os.Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(BANNER_CHANNEL) == null) {
                android.app.NotificationChannel ch = new android.app.NotificationChannel(BANNER_CHANNEL, "Short notes",
                        android.app.NotificationManager.IMPORTANCE_HIGH);
                ch.setDescription("A line from Dayside when no Dayside screen is open, such as a widget that could not play");
                ch.setSound(null, null);
                ch.enableVibration(false);
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
            android.app.Notification.Builder b = android.os.Build.VERSION.SDK_INT >= 26
                    ? new android.app.Notification.Builder(app, BANNER_CHANNEL) : new android.app.Notification.Builder(app);
            b.setSmallIcon(R.drawable.ic_dayside_small).setContentTitle(text).setAutoCancel(true)
                    .setCategory(android.app.Notification.CATEGORY_STATUS);
            if (android.os.Build.VERSION.SDK_INT >= 26) b.setTimeoutAfter(NoticeRules.SHOW_MS + 2_000);
            nm.notify(BANNER_ID, b.build());
            UiTelemetry.event("app", "notice.banner", new JSONObject().put("text", text));
        } catch (Exception unsaid) { /* a line is never worth breaking anything */ }
    }

    /** Puts the one showing away (how: nav), from a screen that is leaving. */
    public static void dismiss() { if (shown != null) SLOT.end(shown.id, NoticeRules.How.NAV); }

    private static final class Shown {
        final long id;
        final Activity activity;
        final FrameLayout host;
        final String screen;
        final Pill pill;
        final Window window;
        Window.Callback before, mine;
        final ViewTreeObserver.OnWindowFocusChangeListener focus;
        ViewTreeObserver.OnGlobalLayoutListener relayout;
        final Runnable tick = () -> SLOT.tick(android.os.SystemClock.elapsedRealtime());

        Shown(Activity a, FrameLayout host, String screen, String text, String action, Runnable then) {
            activity = a;
            this.host = host;
            this.screen = screen;
            DaysideTheme t = DaysideTheme.of(a);
            float d = a.getResources().getDisplayMetrics().density;
            id = SLOT.show(android.os.SystemClock.elapsedRealtime());
            shown = this;
            pill = new Pill(a, d);
            pill.setGravity(Gravity.CENTER_VERTICAL);
            int fill = t.dark ? t.surfaceVariant : t.ink, ink = t.dark ? t.ink : t.background;
            pill.setBackground(DaysideTheme.round(fill, NoticeRules.HEIGHT_DP * d / 2));
            pill.setElevation(6 * d);
            pill.setPadding(Math.round(16 * d), 0, Math.round(action == null ? 16 * d : 4 * d), 0);
            TextView said = t.text(a, text, DaysideTheme.Type.BODY, ink, false);
            said.setSingleLine(true);
            said.setEllipsize(TextUtils.TruncateAt.END);
            pill.addView(said, new LinearLayout.LayoutParams(-2, -2, 1));
            if (action != null) {
                TextView dot = t.text(a, " · ", DaysideTheme.Type.BODY, ink, false);
                pill.addView(dot);
                TextView act = t.text(a, action, DaysideTheme.Type.LABEL, t.dark ? t.primary : t.background, true);
                act.setPadding(Math.round(8 * d), 0, Math.round(12 * d), 0);
                act.setGravity(Gravity.CENTER_VERTICAL);
                act.setMinHeight(Math.round(NoticeRules.HEIGHT_DP * d));
                act.setContentDescription(action);
                UiTelemetry.tag(act, "notice.action");
                act.setOnClickListener(v -> { if (SLOT.end(id, NoticeRules.How.UNDO) && then != null) then.run(); });
                pill.addView(act, new LinearLayout.LayoutParams(-2, -1));
            }
            pill.onSwiped = () -> SLOT.end(id, NoticeRules.How.SWIPE);
            // Wrap content: only the pill takes touches; the rest of the bottom is the screen's.
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(-2, Math.round(NoticeRules.HEIGHT_DP * d), Gravity.TOP | Gravity.CENTER_HORIZONTAL);
            lp.topMargin = NoticeRules.place(host.getWidth(), insetTop(host), host.getWidth(), d)[1];
            int side = Math.round(16 * d);
            lp.leftMargin = side;
            lp.rightMargin = side;
            host.addView(pill, lp);
            // Placed again whenever the screen lays out while it shows: one shown as a screen opens is placed before
            // the window's insets are known.
            relayout = () -> {
                if (pill.getParent() != host || host.getHeight() == 0) return;
                int margin = NoticeRules.place(host.getWidth(), insetTop(host), host.getWidth(), d)[1];
                FrameLayout.LayoutParams now = (FrameLayout.LayoutParams) pill.getLayoutParams();
                if (now.topMargin != margin) { now.topMargin = margin; pill.setLayoutParams(now); }
            };
            host.getViewTreeObserver().addOnGlobalLayoutListener(relayout);
            pill.setAlpha(0f);
            pill.animate().alpha(1f).setDuration(120).start();
            pill.announceForAccessibility(action == null ? text : text + ". " + action);
            // A touch anywhere else puts it away and still reaches the screen (never consumed here).
            window = a.getWindow();
            before = window == null ? null : window.getCallback();
            if (before != null) {
                final Window.Callback through = before;
                mine = (Window.Callback) Proxy.newProxyInstance(Window.Callback.class.getClassLoader(), new Class<?>[] { Window.Callback.class },
                        (proxy, method, args) -> {
                            if ("dispatchTouchEvent".equals(method.getName()) && args != null && args[0] instanceof MotionEvent)
                                outside((MotionEvent) args[0]);
                            try { return method.invoke(through, args); }
                            catch (InvocationTargetException e) { throw e.getCause(); }
                        });
                window.setCallback(mine);
            }
            // Leaving the screen (another screen, the home key, a sheet over it) keeps what was done.
            focus = has -> { if (!has) SLOT.end(id, NoticeRules.How.NAV); };
            pill.getViewTreeObserver().addOnWindowFocusChangeListener(focus);
            MAIN.postDelayed(tick, NoticeRules.SHOW_MS);
            log("notice.show", "text", text);
        }

        private void outside(MotionEvent e) {
            if (e.getActionMasked() != MotionEvent.ACTION_DOWN || pill.getParent() == null) return;
            int[] at = new int[2];
            pill.getLocationOnScreen(at);
            int[] r = { at[0], at[1], at[0] + pill.getWidth(), at[1] + pill.getHeight() };
            if (!NoticeRules.on(r, e.getRawX(), e.getRawY())) MAIN.post(() -> SLOT.end(id, NoticeRules.How.TAP));
        }

        /** Gone, saying how: the pill fades (or has slid) away, the window's callback goes back. */
        void gone(NoticeRules.How how) {
            if (shown == this) shown = null;
            MAIN.removeCallbacks(tick);
            if (window != null && mine != null && window.getCallback() == mine) window.setCallback(before);
            try { pill.getViewTreeObserver().removeOnWindowFocusChangeListener(focus); } catch (RuntimeException gone) { /* detached */ }
            try { if (relayout != null) host.getViewTreeObserver().removeOnGlobalLayoutListener(relayout); } catch (RuntimeException gone) { /* detached */ }
            pill.animate().cancel();
            pill.animate().alpha(0f).setDuration(how == NoticeRules.How.REPLACED ? 0 : 150)
                    .withEndAction(() -> { if (pill.getParent() == host) host.removeView(pill); }).start();
            log("notice.dismiss", "how", how.word());
        }

        private void log(String name, String key, String value) {
            try { UiTelemetry.event(screen, name, new JSONObject().put("screen", screen).put(key, value)); }
            catch (Exception ignored) { /* never breaks the screen */ }
        }
    }

    /** How far the status bar reaches into the host, in px: 0 when the host starts below it. */
    private static int insetTop(FrameLayout host) {
        android.view.WindowInsets insets = host.getRootWindowInsets();
        if (insets == null) return 0;
        int[] at = new int[2];
        host.getLocationInWindow(at);
        return Math.max(0, insets.getSystemWindowInsetTop() - at[1]);
    }

    /** The pill: a tap reaches its action; a drag sideways or up follows the finger and, far or fast enough, puts it away. */
    private static final class Pill extends LinearLayout {
        Runnable onSwiped;
        private final float density;
        private final int slop;
        private float downX, downY;
        private boolean dragging;
        private VelocityTracker velocity;

        Pill(Context c, float density) {
            super(c);
            this.density = density;
            slop = ViewConfiguration.get(c).getScaledTouchSlop();
        }

        @Override public boolean onInterceptTouchEvent(MotionEvent e) {
            track(e);
            if (e.getActionMasked() == MotionEvent.ACTION_DOWN) { downX = e.getRawX(); downY = e.getRawY(); dragging = false; }
            else if (e.getActionMasked() == MotionEvent.ACTION_MOVE && !dragging) {
                float dx = e.getRawX() - downX, dy = e.getRawY() - downY;
                if (Math.abs(dx) > slop || -dy > slop) dragging = true;
            }
            return dragging;
        }

        @android.annotation.SuppressLint("ClickableViewAccessibility")
        @Override public boolean onTouchEvent(MotionEvent e) {
            track(e);
            float dx = e.getRawX() - downX, dy = e.getRawY() - downY;
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    downX = e.getRawX(); downY = e.getRawY();
                    return true;
                case MotionEvent.ACTION_MOVE: {
                    float[] at = NoticeRules.follow(dx, dy);
                    setTranslationX(at[0]);
                    setTranslationY(at[1]);
                    setAlpha(1f - Math.min(0.7f, Math.max(Math.abs(at[0]), -at[1]) / (getWidth() + 1f)));
                    return true;
                }
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL: {
                    float vx = 0, vy = 0;
                    if (velocity != null) { velocity.computeCurrentVelocity(1000); vx = velocity.getXVelocity(); vy = velocity.getYVelocity(); }
                    dragging = false;
                    if (e.getActionMasked() == MotionEvent.ACTION_UP && NoticeRules.dismisses(dx, dy, vx, vy, density)) {
                        float[] at = NoticeRules.follow(dx, dy);
                        animate().translationX(at[0] == 0 ? 0 : Math.signum(at[0]) * getWidth()).translationY(at[1] == 0 ? 0 : -getHeight() * 2f)
                                .alpha(0f).setDuration(120).start();
                        if (onSwiped != null) onSwiped.run();
                    } else {
                        animate().translationX(0).translationY(0).alpha(1f).setDuration(150).start();
                    }
                    if (velocity != null) { velocity.recycle(); velocity = null; }
                    return true;
                }
                default:
                    return true;
            }
        }

        private void track(MotionEvent e) {
            if (velocity == null) velocity = VelocityTracker.obtain();
            velocity.addMovement(e);
        }
    }
}
