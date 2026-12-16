package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.os.Bundle;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;
import android.view.accessibility.AccessibilityNodeInfo;

import java.util.ArrayList;
import java.util.List;

/**
 * A songbook's numbers as a graded column on the list's right edge, in the A–Z rail's place (NumberIndex has the
 * maths). At rest it is a ruler and nothing more (owner, 2026-12-16: "a graded vertical rail, no numbers until you
 * press it"): short marks along it, longer ones where the labels would be, the longest in ink where the numbering
 * jumps (341 to 1001). A press lays a backdrop behind it and fades the numbers in beside the long marks; they fade
 * out when the finger lifts. The rail runs by song: a press or a drag lands on the song under the finger
 * ({@link Listener#onRank}). It starts where the list starts ({@link #top}), never over the page's header, and a
 * touch above that start is not its own. TalkBack offers "Jump to 100" and the rest of the labels as actions.
 */
final class NumberRail extends View {
    interface Listener {
        /** The finger is on the {@code rank}th numbered song ({@code done}: it lifted there; -1: cancelled). */
        void onRank(int rank, float y, boolean done);
    }

    private static final int ACTION_BASE = 0x0D1B0000;
    /** The marks' least spacing, and the labels' (dp). */
    private static final int MINOR_GAP_DP = 6, LABEL_GAP_DP = 30;
    /** The view is {@link #WIDTH_DP} wide for the numbers when pressed; a press starts only on its right TOUCH_DP. */
    static final int WIDTH_DP = 64, TOUCH_DP = 36;
    private final Paint label = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint mark = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint backdrop = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final int ink, muted;
    private final float density;
    private final int pad, labelGap;
    private int[] nums = new int[0];
    private List<NumberIndex.Tick> ticks = new ArrayList<>();
    private Listener listener;
    private int touched = -1;
    private int top;
    /** 0 at rest, 1 while pressed: the backdrop and the numbers. */
    private float shown;
    private ValueAnimator fade;

    NumberRail(Context c, int ink, int muted, int surface) {
        super(c);
        this.ink = ink;
        this.muted = muted;
        density = getResources().getDisplayMetrics().density;
        pad = Math.round(8 * density);
        labelGap = Math.round(LABEL_GAP_DP * density);
        label.setTextAlign(Paint.Align.RIGHT);
        label.setTextSize(11 * getResources().getDisplayMetrics().scaledDensity);
        label.setFontFeatureSettings("tnum");
        mark.setStrokeCap(Paint.Cap.ROUND);
        backdrop.setColor(surface);
        setContentDescription("Song number index");
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_YES);
    }

    void listener(Listener l) { listener = l; }

    /** The numbered songs' numbers, in list order. */
    void numbers(int[] n) {
        if (java.util.Arrays.equals(nums, n)) return;
        nums = n.clone();
        retick();
        invalidate();
    }

    /** Where the list starts in this view (px): the header above it scrolls off and the rail grows up to the top. */
    void top(int px) {
        int t = Math.max(0, Math.min(px, getHeight()));
        if (t == top) return;
        top = t;
        retick();
        invalidate();
    }

    int size() { return nums.length; }

    @Override protected void onSizeChanged(int w, int h, int ow, int oh) {
        super.onSizeChanged(w, h, ow, oh);
        retick();
    }

    private float span() { return Math.max(1, getHeight() - top); }

    private void retick() {
        int room = Math.max(2, (int) ((span() - 2 * pad) / Math.max(1, labelGap)));
        ticks = NumberIndex.ticks(nums, getHeight() == 0 ? 12 : room);
    }

    private float yOf(int rank) { return top + NumberIndex.yOf(rank, span(), pad, nums.length); }

    @Override protected void onDraw(Canvas canvas) {
        int n = nums.length;
        if (n == 0 || getHeight() - top < 4 * pad) return;
        float w = getWidth(), right = w - 7 * density;
        if (shown > 0) {
            backdrop.setAlpha(Math.round(235 * shown));
            // Wide enough for the numbers beside the marks ("1060"), the view's whole width.
            float r = 14 * density;
            canvas.drawRoundRect(new RectF(0, top, w + r, getHeight()), r, r, backdrop);
        }
        // The ruler: a short mark every few songs, so the marks keep MINOR_GAP_DP apart.
        float usable = span() - 2 * pad;
        int every = Math.max(1, (int) Math.ceil(n * MINOR_GAP_DP * density / Math.max(1f, usable)));
        mark.setColor(muted);
        mark.setAlpha(110);
        mark.setStrokeWidth(Math.max(1f, density));
        for (int i = 0; i < n; i += every) {
            float y = yOf(i);
            canvas.drawLine(right - 4 * density, y, right, y, mark);
        }
        // The long marks where the labels go; the numbering's jumps longest, in ink.
        float lastY = -labelGap;
        for (NumberIndex.Tick t : ticks) {
            float y = yOf(t.rank);
            mark.setStrokeWidth(Math.max(1.5f, 1.5f * density));
            if (t.runStart && t.rank > 0) {
                mark.setColor(ink);
                mark.setAlpha(200);
                canvas.drawLine(right - 12 * density, y, right, y, mark);
            } else {
                mark.setColor(muted);
                mark.setAlpha(190);
                canvas.drawLine(right - 8 * density, y, right, y, mark);
            }
            if (shown <= 0 || y - lastY < labelGap * 0.8f) continue;
            boolean near = touched >= 0 && Math.abs(touched - t.rank) <= Math.max(1, n / 40);
            label.setColor(near ? ink : muted);
            label.setAlpha(Math.round(255 * shown));
            label.setTypeface(near ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
            canvas.drawText(String.valueOf(t.number), right - 15 * density, y - (label.descent() + label.ascent()) / 2f, label);
            lastY = y;
        }
    }

    /** Fades the backdrop and the numbers in (a press) or out (the finger lifted). */
    private void showNumbers(boolean on) {
        float to = on ? 1f : 0f;
        if (fade != null) fade.cancel();
        if (shown == to) return;
        fade = ValueAnimator.ofFloat(shown, to);
        fade.setDuration(on ? 120 : 260);
        if (!on) fade.setStartDelay(400);
        fade.addUpdateListener(a -> { shown = (float) a.getAnimatedValue(); invalidate(); });
        fade.start();
    }

    @Override public boolean onTouchEvent(MotionEvent e) {
        int n = nums.length;
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                // Above the list (the page's header) is not the rail's: its buttons take the touch. Nor is the
                // view's left part, where the numbers show when pressed: a row's length there takes its tap.
                if (e.getY() < top || n == 0 || e.getX() < getWidth() - TOUCH_DP * density) return false;
                if (getParent() != null) getParent().requestDisallowInterceptTouchEvent(true);
                showNumbers(true);
                // fall through
            case MotionEvent.ACTION_MOVE: {
                int i = NumberIndex.rankAt(e.getY() - top, span(), pad, n);
                if (i != touched && i >= 0) {
                    boolean crossed = touched >= 0 && crossesTick(touched, i);
                    touched = i;
                    invalidate();
                    if (crossed) performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
                    if (listener != null) listener.onRank(i, e.getY(), false);
                }
                return true;
            }
            case MotionEvent.ACTION_UP:
                if (touched >= 0 && listener != null) listener.onRank(touched, e.getY(), true);
                touched = -1;
                showNumbers(false);
                invalidate();
                performClick();
                return true;
            case MotionEvent.ACTION_CANCEL:
                touched = -1;
                showNumbers(false);
                invalidate();
                if (listener != null) listener.onRank(-1, e.getY(), true);
                return true;
            default:
                return true;
        }
    }

    @Override protected void onDetachedFromWindow() {
        if (fade != null) fade.cancel();
        super.onDetachedFromWindow();
    }

    private boolean crossesTick(int from, int to) {
        int lo = Math.min(from, to), hi = Math.max(from, to);
        for (NumberIndex.Tick t : ticks) if (t.rank > lo && t.rank <= hi) return true;
        return false;
    }

    /** The number shown for a rank. */
    int numberAt(int rank) { return rank >= 0 && rank < nums.length ? nums[rank] : 0; }

    @Override public boolean performClick() { return super.performClick(); }

    @Override public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info) {
        super.onInitializeAccessibilityNodeInfo(info);
        for (int i = 0; i < ticks.size(); i++) {
            info.addAction(new AccessibilityNodeInfo.AccessibilityAction(ACTION_BASE + i, "Jump to " + ticks.get(i).number));
        }
    }

    @Override public boolean performAccessibilityAction(int action, Bundle args) {
        int i = action - ACTION_BASE;
        if (i >= 0 && i < ticks.size() && listener != null) {
            listener.onRank(ticks.get(i).rank, getHeight() / 2f, true);
            return true;
        }
        return super.performAccessibilityAction(action, args);
    }
}
