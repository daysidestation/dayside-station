package dev.daysidestation.dayside.shellkit;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.VelocityTracker;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;

/**
 * Tabs over pages that swipe (design system): a fixed strip of equal-width names with an
 * underline that follows the finger, over pages laid side by side. A sideways drag moves the
 * pages with the finger and lets go onto the nearer page, or the next one on a fling; a tap on
 * a name slides there. Each page scrolls on its own, so the strip never scrolls away. No
 * androidx: the strip and the pager are plain views.
 */
public final class SwipeTabs extends LinearLayout {
    /** Told when the settled page changes (after a drag, a fling or a tap). */
    public interface Listener { void onPage(int index); }

    private final DaysideTheme t;
    private final Strip strip;
    private final Pager pager;
    private final List<TextView> names = new ArrayList<>();
    private Listener listener;

    public SwipeTabs(Context context, DaysideTheme theme) {
        super(context);
        t = theme;
        setOrientation(VERTICAL);
        strip = new Strip(context);
        addView(strip, new LayoutParams(-1, dp(48)));
        View rule = new View(context);
        rule.setBackgroundColor(t.outline);
        addView(rule, new LayoutParams(-1, Math.max(1, dp(1) / 2)));
        pager = new Pager(context);
        addView(pager, new LayoutParams(-1, 0, 1));
    }

    public SwipeTabs listener(Listener l) { listener = l; return this; }

    /** Adds a page under a name. Pages are kept for the life of the view. */
    public SwipeTabs add(String name, View page) {
        final int index = names.size();
        TextView label = t.text(getContext(), name, DaysideTheme.Type.LABEL, t.inkMuted, true);
        label.setGravity(Gravity.CENTER);
        label.setSingleLine(true);
        label.setBackground(t.pressable(null));
        label.setOnClickListener(v -> select(index, true));
        label.setAccessibilityDelegate(new AccessibilityDelegate() {
            @Override public void onInitializeAccessibilityNodeInfo(View host, AccessibilityNodeInfo info) {
                super.onInitializeAccessibilityNodeInfo(host, info);
                info.setSelected(index == pager.current);
                info.setClassName("android.widget.TabWidget");
            }
        });
        names.add(label);
        strip.addView(label, new LayoutParams(0, -1, 1));
        pager.addView(page);
        paintNames();
        return this;
    }

    public int current() { return pager.current; }

    /** The page the last touch started on: a swipe past either end belongs to whatever holds the tabs. */
    public int pageAtDown() { return pager.atDown; }

    public int count() { return names.size(); }

    public void select(int index, boolean animate) {
        if (index < 0 || index >= names.size()) return;
        pager.settle(index, animate);
    }

    private void moved(float position) {
        strip.position = position;
        strip.invalidate();
    }

    private void settled(int index) {
        paintNames();
        if (listener != null) listener.onPage(index);
        names.get(index).announceForAccessibility(names.get(index).getText());
    }

    private void paintNames() {
        for (int i = 0; i < names.size(); i++) names.get(i).setTextColor(i == pager.current ? t.ink : t.inkMuted);
    }

    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    /** The names, and under them an underline that sits at the pager's position (a fraction while dragging). */
    private final class Strip extends LinearLayout {
        float position;
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final RectF bar = new RectF();

        Strip(Context c) {
            super(c);
            setWillNotDraw(false);
            setOrientation(HORIZONTAL);
        }

        @Override protected void dispatchDraw(Canvas canvas) {
            super.dispatchDraw(canvas);
            int n = getChildCount();
            if (n == 0) return;
            float cell = getWidth() / (float) n;
            // The underline is as wide as the name above it, not the whole cell (a tab, not a slider).
            int a = Math.max(0, Math.min(n - 1, (int) Math.floor(position)));
            int b = Math.min(n - 1, a + 1);
            float f = position - a;
            float wa = textWidth(a), wb = textWidth(b);
            float w = wa + (wb - wa) * f + dp(16);
            float centre = cell * (position + 0.5f);
            float h = dp(3);
            bar.set(centre - w / 2, getHeight() - h, centre + w / 2, getHeight());
            paint.setColor(t.primary);
            canvas.drawRoundRect(bar, h, h, paint);
        }

        private float textWidth(int i) {
            TextView v = (TextView) getChildAt(i);
            return v.getPaint().measureText(v.getText().toString());
        }
    }

    /** The pages side by side, one screen wide each, moved by a sideways drag. */
    private final class Pager extends ViewGroup {
        int current, atDown;
        private float offset;          // pages scrolled, 0..count-1
        private float downX, downY, lastX;
        private boolean dragging;
        private VelocityTracker velocity;
        private ValueAnimator settle;
        private final int slop = ViewConfiguration.get(getContext()).getScaledTouchSlop();
        private final int flingMin = ViewConfiguration.get(getContext()).getScaledMinimumFlingVelocity() * 4;

        Pager(Context c) { super(c); }

        @Override protected void onMeasure(int w, int h) {
            int width = MeasureSpec.getSize(w), height = MeasureSpec.getSize(h);
            for (int i = 0; i < getChildCount(); i++) {
                getChildAt(i).measure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
                        MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY));
            }
            setMeasuredDimension(width, height);
        }

        @Override protected void onLayout(boolean changed, int l, int t, int r, int b) {
            int width = r - l;
            for (int i = 0; i < getChildCount(); i++) getChildAt(i).layout(i * width, 0, (i + 1) * width, b - t);
            apply();
        }

        private void apply() {
            setScrollX(Math.round(offset * getWidth()));
            moved(offset);
        }

        @Override public boolean onInterceptTouchEvent(MotionEvent e) {
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    downX = lastX = e.getX();
                    downY = e.getY();
                    atDown = current;
                    dragging = false;
                    if (settle != null && settle.isRunning()) { settle.cancel(); dragging = true; startTracking(e); return true; }
                    return false;
                case MotionEvent.ACTION_MOVE:
                    float dx = e.getX() - downX, dy = e.getY() - downY;
                    if (!dragging && Math.abs(dx) > slop && Math.abs(dx) > Math.abs(dy) * 1.5f && canMove(dx)) {
                        dragging = true;
                        lastX = e.getX();
                        getParent().requestDisallowInterceptTouchEvent(true);
                        startTracking(e);
                        return true;
                    }
                    return false;
                default:
                    return false;
            }
        }

        /** Whether a drag this way has a page to go to; past either end the drag is not the pager's. */
        private boolean canMove(float dx) {
            return dx < 0 ? current < getChildCount() - 1 : current > 0;
        }

        private void startTracking(MotionEvent e) {
            if (velocity == null) velocity = VelocityTracker.obtain();
            velocity.clear();
            velocity.addMovement(e);
        }

        @android.annotation.SuppressLint("ClickableViewAccessibility")
        @Override public boolean onTouchEvent(MotionEvent e) {
            if (!dragging) return e.getActionMasked() == MotionEvent.ACTION_DOWN;
            if (velocity != null) velocity.addMovement(e);
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_MOVE: {
                    float dx = e.getX() - lastX;
                    lastX = e.getX();
                    offset = Math.max(0, Math.min(getChildCount() - 1, offset - dx / Math.max(1, getWidth())));
                    apply();
                    return true;
                }
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL: {
                    float vx = 0;
                    if (velocity != null) { velocity.computeCurrentVelocity(1000); vx = velocity.getXVelocity(); }
                    int target = Math.round(offset);
                    if (Math.abs(vx) > flingMin) target = vx < 0 ? (int) Math.floor(offset) + 1 : (int) Math.ceil(offset) - 1;
                    target = Math.max(0, Math.min(getChildCount() - 1, target));
                    dragging = false;
                    settle(target, true);
                    return true;
                }
                default:
                    return true;
            }
        }

        void settle(int target, boolean animate) {
            if (settle != null) settle.cancel();
            boolean changed = target != current;
            current = target;
            if (!animate || getWidth() == 0) {
                offset = target;
                apply();
                if (changed) settled(target);
                return;
            }
            settle = ValueAnimator.ofFloat(offset, target);
            settle.setDuration(Motion.MOVE_MS);
            settle.setInterpolator(Motion.standard());
            settle.addUpdateListener(a -> { offset = (float) a.getAnimatedValue(); apply(); });
            settle.start();
            if (changed) settled(target);
            else paintNames();
        }
    }
}
