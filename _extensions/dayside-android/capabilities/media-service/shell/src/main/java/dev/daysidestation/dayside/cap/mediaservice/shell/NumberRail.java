package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.os.Bundle;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;
import android.view.accessibility.AccessibilityNodeInfo;

import java.util.ArrayList;
import java.util.List;

/**
 * A songbook's numbers as a thin column on the list's right edge, in the A–Z rail's place (NumberIndex has the
 * maths). The rail runs by song: a press or a drag lands on the song under the finger ({@link Listener#onRank}),
 * the labels are round numbers along it, and a short rule marks a jump in the numbering (341 to 1001). TalkBack
 * offers "Jump to 100" and the rest of the labels as actions.
 */
final class NumberRail extends View {
    interface Listener {
        /** The finger is on the {@code rank}th numbered song ({@code done}: it lifted there; -1: cancelled). */
        void onRank(int rank, float y, boolean done);
    }

    private static final int ACTION_BASE = 0x0D1B0000;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint rule = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final int ink, muted, pad, labelGap;
    private int[] nums = new int[0];
    private List<NumberIndex.Tick> ticks = new ArrayList<>();
    private Listener listener;
    private int touched = -1;

    NumberRail(Context c, int ink, int muted) {
        super(c);
        this.ink = ink;
        this.muted = muted;
        float density = getResources().getDisplayMetrics().density;
        pad = Math.round(8 * density);
        labelGap = Math.round(22 * density);
        paint.setTextAlign(Paint.Align.CENTER);
        paint.setTextSize(10 * getResources().getDisplayMetrics().scaledDensity);
        rule.setColor(muted);
        rule.setStrokeWidth(Math.max(1f, density));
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

    int size() { return nums.length; }

    @Override protected void onSizeChanged(int w, int h, int ow, int oh) {
        super.onSizeChanged(w, h, ow, oh);
        retick();
    }

    private void retick() {
        int room = Math.max(2, (getHeight() - 2 * pad) / Math.max(1, labelGap));
        ticks = NumberIndex.ticks(nums, getHeight() == 0 ? 12 : room);
    }

    @Override protected void onDraw(Canvas canvas) {
        int n = nums.length;
        if (n == 0) return;
        float x = getWidth() / 2f, h = getHeight();
        float lastY = -labelGap;
        for (NumberIndex.Tick t : ticks) {
            float y = NumberIndex.yOf(t.rank, h, pad, n);
            if (t.runStart) {
                float ry = y - labelGap / 2f + 2;
                canvas.drawLine(x - getWidth() / 4f, ry, x + getWidth() / 4f, ry, rule);
            }
            if (y - lastY < labelGap * 0.8f) continue;
            boolean near = touched >= 0 && Math.abs(touched - t.rank) <= Math.max(1, n / 40);
            paint.setColor(near ? ink : muted);
            paint.setTypeface(near ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
            canvas.drawText(String.valueOf(t.number), x, y - (paint.descent() + paint.ascent()) / 2f, paint);
            lastY = y;
        }
    }

    @Override public boolean onTouchEvent(MotionEvent e) {
        int n = nums.length;
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                if (getParent() != null) getParent().requestDisallowInterceptTouchEvent(true);
                // fall through
            case MotionEvent.ACTION_MOVE: {
                int i = NumberIndex.rankAt(e.getY(), getHeight(), pad, n);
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
                invalidate();
                performClick();
                return true;
            case MotionEvent.ACTION_CANCEL:
                touched = -1;
                invalidate();
                if (listener != null) listener.onRank(-1, e.getY(), true);
                return true;
            default:
                return true;
        }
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
