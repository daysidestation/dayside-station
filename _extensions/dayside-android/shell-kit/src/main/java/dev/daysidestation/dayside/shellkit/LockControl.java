package dev.daysidestation.dayside.shellkit;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.res.ColorStateList;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.lang.ref.WeakReference;
import java.util.Collections;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * The Lock destination of a locked tablet while it is open: for an adult the parent code let
 * in ("Lock"), or for a child's timed session ("End and lock"). It is part of each screen's
 * own navigation, never drawn over a screen:
 *
 * <ul>
 *   <li>a screen with a navigation bar or rail ({@link AdaptiveNav}) shows it as its last
 *       destination, in the same style, pinned to the bottom of a rail;</li>
 *   <li>a screen with its own top bar puts {@link #barAction} among its actions (the player);</li>
 *   <li>any other screen of the app gets a slot of its own ({@link #resumed}): a rail of the
 *       navigation's width down the start edge in a wide window, a bar along the bottom in a
 *       narrow one, with the content made smaller by that much, so nothing sits under it.</li>
 * </ul>
 *
 * A screen that draws it itself says so with {@link #ownSlot}. Back never locks. The payload
 * sets what it is with {@link #show} and takes it away with {@link #hide}.
 */
public final class LockControl {
    private LockControl() { }

    /** What the destination says and does. */
    public static final class Mode {
        public final String label, confirm;
        final Runnable tap;

        /** {@code confirm}: a question asked before the tap counts, or null to act at once. */
        public Mode(String label, String confirm, Runnable tap) {
            this.label = label;
            this.confirm = confirm;
            this.tap = tap;
        }
    }

    static final String SLOT_TAG = "dayside-lock-slot";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static volatile Mode mode;
    private static final Set<String> own = Collections.newSetFromMap(new ConcurrentHashMap<>());
    private static final CopyOnWriteArrayList<Runnable> listeners = new CopyOnWriteArrayList<>();
    private static WeakReference<Activity> front = new WeakReference<>(null);

    /** An Activity that shows the destination in its own navigation or top bar. */
    public static void ownSlot(String activityClass) { if (activityClass != null) own.add(activityClass); }

    public static Mode current() { return mode; }

    public static void show(Mode m) { mode = m; changed(); }

    public static void hide() { mode = null; changed(); }

    /** Main thread: called on every change. */
    public static void listen(Runnable r) { listeners.addIfAbsent(r); }

    public static void unlisten(Runnable r) { listeners.remove(r); }

    private static void changed() {
        MAIN.post(() -> {
            for (Runnable r : listeners) {
                try { r.run(); } catch (RuntimeException never) { /* a screen's redraw never breaks another's */ }
            }
            place(front.get());
        });
    }

    /** The tap: asks first when the mode has a question. */
    public static void act(Activity a) {
        Mode m = mode;
        if (m == null) return;
        if (m.confirm == null) { m.tap.run(); return; }
        new AlertDialog.Builder(a)
                .setMessage(m.confirm)
                .setPositiveButton(m.label, (d, w) -> m.tap.run())
                .setNegativeButton("Not yet", null)
                .show();
    }

    /**
     * For a screen's top bar, among its actions: the lock icon and the label, 48 dp high. It
     * shows and hides itself with the mode.
     */
    public static View barAction(Activity a, int ink) {
        DaysideTheme t = DaysideTheme.of(a);
        TextView b = t.text(a, "", DaysideTheme.Type.LABEL, ink, true);
        b.setGravity(Gravity.CENTER_VERTICAL);
        int ph = Space.px(a, Space.M);
        b.setPadding(ph, 0, ph, 0);
        b.setMinHeight(Space.px(a, 48));
        b.setCompoundDrawablesRelativeWithIntrinsicBounds(R.drawable.dayside_ic_lock, 0, 0, 0);
        b.setCompoundDrawableTintList(ColorStateList.valueOf(ink));
        b.setCompoundDrawablePadding(Space.px(a, Space.S));
        b.setBackground(t.pressable(DaysideTheme.round(0x00000000, Space.px(a, 24))));
        b.setOnClickListener(v -> act(a));
        UiTelemetry.tag(b, "lock.control");
        Runnable paint = () -> {
            Mode m = mode;
            b.setVisibility(m == null ? View.GONE : View.VISIBLE);
            if (m != null) { b.setText(m.label); b.setContentDescription(m.label); }
        };
        paint.run();
        b.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener() {
            @Override public void onViewAttachedToWindow(View v) { listen(paint); paint.run(); }
            @Override public void onViewDetachedFromWindow(View v) { unlisten(paint); }
        });
        return b;
    }

    /** One destination in the navigation's own style: the lock icon over its name, muted. */
    static View destination(Activity a, DaysideTheme t, boolean rail, Mode m) {
        View item = AdaptiveNav.item(a, t, m.label, R.drawable.dayside_ic_lock, false, rail);
        item.setContentDescription(m.label);
        if (item instanceof LinearLayout && ((LinearLayout) item).getChildAt(1) instanceof TextView) {
            ((TextView) ((LinearLayout) item).getChildAt(1)).setMaxLines(2);   // "End and lock" in a rail
        }
        item.setOnClickListener(v -> act(a));
        UiTelemetry.tag(item, "lock.control");
        return item;
    }

    /** Main thread: this Activity came to the front. */
    static void resumed(Activity a) {
        front = new WeakReference<>(a);
        place(a);
    }

    /**
     * The slot of a screen with no navigation of its own: the content frame gives up a rail's
     * width at the start (wide) or a bar's height at the bottom (narrow), and the slot fills it.
     */
    private static void place(Activity a) {
        if (a == null || a.isFinishing() || a.getWindow() == null) return;
        View c = a.findViewById(android.R.id.content);
        if (!(c instanceof FrameLayout)) return;
        FrameLayout content = (FrameLayout) c;
        View old = content.findViewWithTag(SLOT_TAG);
        Mode m = mode;
        if (old != null) content.removeView(old);
        if (m == null || own.contains(a.getClass().getName())) {
            if (old != null) content.setPaddingRelative(0, 0, 0, 0);
            return;
        }
        DaysideTheme t = DaysideTheme.of(a);
        boolean rail = WindowClass.of(a).rail();
        LinearLayout slot = new LinearLayout(a);
        slot.setTag(SLOT_TAG);
        slot.setBackgroundColor(t.surfaceContainer);
        slot.setClickable(true);
        View item = destination(a, t, rail, m);
        FrameLayout.LayoutParams lp;
        if (rail) {
            int w = Space.px(a, WindowClass.RAIL_DP);
            slot.setOrientation(LinearLayout.VERTICAL);
            slot.setGravity(Gravity.CENTER_HORIZONTAL | Gravity.BOTTOM);
            slot.setPadding(0, 0, 0, Space.px(a, Space.L));
            slot.addView(item, new LinearLayout.LayoutParams(Space.px(a, WindowClass.RAIL_DP - Space.S), ViewGroup.LayoutParams.WRAP_CONTENT));
            content.setPaddingRelative(w, 0, 0, 0);
            lp = new FrameLayout.LayoutParams(w, ViewGroup.LayoutParams.MATCH_PARENT, Gravity.START);
            lp.setMarginStart(-w);
        } else {
            int h = Space.px(a, 80);
            slot.setOrientation(LinearLayout.HORIZONTAL);
            slot.setGravity(Gravity.END | Gravity.CENTER_VERTICAL);
            slot.addView(item, new LinearLayout.LayoutParams(Space.px(a, 112), ViewGroup.LayoutParams.WRAP_CONTENT));
            content.setPaddingRelative(0, 0, 0, h);
            lp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, h, Gravity.BOTTOM);
            lp.bottomMargin = -h;
        }
        content.setClipToPadding(false);
        content.addView(slot, lp);
    }
}
