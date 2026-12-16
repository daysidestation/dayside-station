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
import java.util.Collections;
import java.util.Map;
import java.util.WeakHashMap;

/**
 * The one notice: a one-line pill, "Stopped · Undo", over the bottom of the screen and above everything it must keep
 * clear (the mini rails, the bottom nav, Now playing's controls; NoticeRules). It goes after 4 s, on a swipe sideways
 * or down, on a touch anywhere else, or when the screen is left; each of those keeps what was done (nothing is
 * undone). Only its own bounds take touches: a touch elsewhere reaches the screen beneath (and puts it away). One at
 * a time in the app: a new one replaces it. Logged as notice.show and notice.dismiss {how}.
 */
public final class Notice {
    private Notice() { }

    /** A screen whose own controls sit at the bottom (Now playing): how much of its content's bottom to keep clear, in px. */
    public interface Anchor { int noticeClearance(); }

    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final Map<View, Boolean> KEEP_CLEAR = Collections.synchronizedMap(new WeakHashMap<>());
    private static Shown shown;
    private static final NoticeRules.Slot SLOT = new NoticeRules.Slot((id, how) -> { if (shown != null && shown.id == id) shown.gone(how); });

    /** A view the notice never covers (the bottom nav, the mini player's stack): it sits above whichever is highest. */
    public static void keepClear(View v) { if (v != null) KEEP_CLEAR.put(v, Boolean.TRUE); }

    /** Shows {@code text} with {@code action} (null: none) running {@code then}; {@code screen} names it in the log. */
    public static void show(Activity a, String screen, String text, String action, Runnable then) {
        if (a == null || a.isFinishing() || a.isDestroyed()) return;
        ViewGroup content = a.findViewById(android.R.id.content);
        if (!(content instanceof FrameLayout)) return;
        new Shown(a, (FrameLayout) content, screen, text, action, then);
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
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(-2, Math.round(NoticeRules.HEIGHT_DP * d), Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
            lp.bottomMargin = host.getHeight() - NoticeRules.place(host.getWidth(), clearTop(a, host), host.getWidth(), d)[3];
            if (host.getHeight() == 0) lp.bottomMargin = Math.round((NoticeRules.GAP_DP + 24) * d);
            int side = Math.round(16 * d);
            lp.leftMargin = side;
            lp.rightMargin = side;
            host.addView(pill, lp);
            // Placed again whenever the screen lays out while it shows: a notice shown as a screen opens
            // ("Playing Hymns" on Now playing) is measured before the controls have a size, and sat over them.
            relayout = () -> {
                if (pill.getParent() != host || host.getHeight() == 0) return;
                int margin = host.getHeight() - NoticeRules.place(host.getWidth(), clearTop(a, host), host.getWidth(), d)[3];
                FrameLayout.LayoutParams now = (FrameLayout.LayoutParams) pill.getLayoutParams();
                if (now.bottomMargin != margin) { now.bottomMargin = margin; pill.setLayoutParams(now); }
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

    /** The top of what to keep clear, in the host's px: the registered views shown in this window, and the screen's anchor. */
    private static int clearTop(Activity a, FrameLayout host) {
        int[] hostAt = new int[2];
        host.getLocationInWindow(hostAt);
        int bottom = host.getHeight();
        java.util.List<Integer> tops = new java.util.ArrayList<>();
        synchronized (KEEP_CLEAR) {
            for (View v : KEEP_CLEAR.keySet()) {
                if (v == null || !v.isShown() || v.getHeight() == 0 || v.getRootView() != host.getRootView()) continue;
                int[] at = new int[2];
                v.getLocationInWindow(at);
                tops.add(at[1] - hostAt[1]);
            }
        }
        if (a instanceof Anchor) tops.add(bottom - ((Anchor) a).noticeClearance());
        int[] all = new int[tops.size()];
        for (int i = 0; i < all.length; i++) all[i] = tops.get(i);
        return NoticeRules.keepClearTop(bottom, all);
    }

    /** The pill: a tap reaches its action; a drag sideways or down follows the finger and, far or fast enough, puts it away. */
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
                if (Math.abs(dx) > slop || dy > slop) dragging = true;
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
                    setAlpha(1f - Math.min(0.7f, Math.max(Math.abs(at[0]), at[1]) / (getWidth() + 1f)));
                    return true;
                }
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL: {
                    float vx = 0, vy = 0;
                    if (velocity != null) { velocity.computeCurrentVelocity(1000); vx = velocity.getXVelocity(); vy = velocity.getYVelocity(); }
                    dragging = false;
                    if (e.getActionMasked() == MotionEvent.ACTION_UP && NoticeRules.dismisses(dx, dy, vx, vy, density)) {
                        float[] at = NoticeRules.follow(dx, dy);
                        animate().translationX(at[0] == 0 ? 0 : Math.signum(at[0]) * getWidth()).translationY(at[1] == 0 ? 0 : getHeight() * 2f)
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
