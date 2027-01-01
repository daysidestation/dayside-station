package dev.daysidestation.dayside.shellkit;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.os.Bundle;
import android.view.HapticFeedbackConstants;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

/**
 * A slider that stops only on its notches (phone 370: the playback options' speed and quality). 48 dp tall, the
 * whole height takes touches; a drag or a tap lands on the nearest notch, with a haptic tick per notch passed.
 * TalkBack reads it as an adjustable control and speaks the value ({@link #spoken}): swipe up or down moves one notch.
 *
 * <p>Disabled it is dimmed and ignores drags, but a tap still reaches {@link Listener#tappedWhileOff} (the quality
 * slider turns Auto off and takes the tapped notch).
 */
public final class NotchSlider extends View {
    /** The mapping between notches and the track. Pure. */
    public static final class Rules {
        private Rules() { }

        /**
         * A label's centre for a notch at {@code x}: over the notch, but never past the track's ends. The first
         * and last labels line up with the track's ends, inside the sheet's 16 dp margin (phone 387: "Auto" began
         * 4 dp from the screen's edge and "720p" ran past the margin).
         */
        public static float labelX(float x, float halfWidth, int width, int inset) {
            float lo = inset + halfWidth, hi = width - inset - halfWidth;
            if (lo > hi) return width / 2f;
            return Math.max(lo, Math.min(hi, x));
        }

        /** Notch {@code i} of {@code count}'s x on a view {@code width} wide, {@code inset} kept at each end. */
        public static int xOf(int i, int count, int width, int inset) {
            if (count <= 1) return width / 2;
            int track = width - 2 * inset;
            return inset + Math.round(track * (float) i / (count - 1));
        }

        /** The notch nearest {@code x}; -1 with no notches. */
        public static int indexAt(float x, int count, int width, int inset) {
            if (count <= 0) return -1;
            if (count == 1) return 0;
            float track = width - 2 * inset;
            float at = (x - inset) / track * (count - 1);
            return Math.max(0, Math.min(count - 1, Math.round(at)));
        }

        /** Notch {@code i}'s x when the notches sit at {@code positions} (0..1 along the track; null: evenly). */
        public static int xOf(int i, float[] positions, int count, int width, int inset) {
            if (positions == null || positions.length != count) return xOf(i, count, width, inset);
            return inset + Math.round((width - 2 * inset) * positions[i]);
        }

        /** The notch nearest {@code x} when the notches sit at {@code positions} (null: evenly). */
        public static int indexAt(float x, float[] positions, int count, int width, int inset) {
            if (positions == null || positions.length != count) return indexAt(x, count, width, inset);
            if (count <= 0) return -1;
            float at = (x - inset) / Math.max(1f, width - 2 * inset);
            int best = 0;
            for (int i = 1; i < count; i++) if (Math.abs(positions[i] - at) < Math.abs(positions[best] - at)) best = i;
            return best;
        }

        /** One notch from {@code index} in {@code direction}, within the ends. */
        public static int step(int index, int direction, int count) {
            if (count <= 0) return 0;
            return Math.max(0, Math.min(count - 1, index + direction));
        }
    }

    public interface Listener {
        /** The thumb settled on {@code index} by a drag, a tap or an adjust. */
        void picked(int index);

        /** A tap on the slider while it is disabled. */
        default void tappedWhileOff(int index) { }
    }

    /** What TalkBack says for a notch: "Speed, 2 times". */
    public interface Spoken {
        String of(int index);
    }

    private final float density;
    private final Paint track = new Paint(Paint.ANTI_ALIAS_FLAG), fill = new Paint(Paint.ANTI_ALIAS_FLAG),
            notch = new Paint(Paint.ANTI_ALIAS_FLAG), thumb = new Paint(Paint.ANTI_ALIAS_FLAG);
    private int count, index;
    private Listener listener;
    private Spoken spoken = i -> String.valueOf(i);
    private boolean dragging;
    /** Where the notches sit (0..1; null: evenly), their labels under the track (null entries: a smaller dot), the heavier one, the value over the thumb. */
    private float[] positions;
    private String[] labels;
    private int heavy = -1;
    private String value;
    private final Paint words = new Paint(Paint.ANTI_ALIAS_FLAG), valueWords = new Paint(Paint.ANTI_ALIAS_FLAG);
    private int ink, muted, accent;

    public NotchSlider(Context context) {
        super(context);
        density = context.getResources().getDisplayMetrics().density;
        DaysideTheme t = DaysideTheme.of(context);
        track.setColor(t.track);
        fill.setColor(t.primary);
        notch.setColor(t.inkMuted);
        thumb.setColor(t.primary);
        ink = t.ink;
        muted = t.inkMuted;
        accent = t.primary;
        words.setTextAlign(Paint.Align.CENTER);
        words.setTextSize(12 * context.getResources().getDisplayMetrics().scaledDensity);
        words.setColor(t.inkMuted);
        valueWords.setTextAlign(Paint.Align.CENTER);
        valueWords.setTextSize(14 * context.getResources().getDisplayMetrics().scaledDensity);
        valueWords.setFakeBoldText(true);
        valueWords.setColor(t.ink);
        setFocusable(true);
        setClickable(true);
        setMinimumHeight(dp(48));
    }

    private int dp(float v) { return Math.round(v * density); }
    /** The track's inset at each end: the first and last notch sit this far in (NotchCaptions lines up with it). */
    public static final int INSET_DP = 12;

    private int inset() { return dp(INSET_DP); }

    public NotchSlider notches(int count, int index) {
        this.count = Math.max(0, count);
        this.index = count == 0 ? 0 : Math.max(0, Math.min(count - 1, index));
        invalidate();
        announceValue();
        return this;
    }

    public NotchSlider onPick(Listener l) { listener = l; return this; }

    /**
     * A scale (the speed control): notches at {@code positions} along the track (0..1), {@code labels} under it (a null
     * entry is a smaller, unlabelled dot), notch {@code heavy} drawn heavier (the "normal" anchor). The slider grows to
     * 72 dp: the value over the thumb ({@link #value}), the track, the labels.
     */
    public NotchSlider scale(float[] positions, String[] labels, int heavy) {
        this.positions = positions;
        this.labels = labels;
        this.heavy = heavy;
        setMinimumHeight(dp(SCALE_DP));
        requestLayout();
        invalidate();
        return this;
    }

    /** The scale's height; without the value row over the thumb ({@link #noValueRow}), the lower. */
    public static final int SCALE_DP = 72, SCALE_LOW_DP = 52;
    private boolean valueRow = true;

    /** A scale whose value is said elsewhere (the quality control's state line): no row over the thumb. */
    public NotchSlider noValueRow() {
        valueRow = false;
        setMinimumHeight(dp(SCALE_LOW_DP));
        requestLayout();
        invalidate();
        return this;
    }

    private int scaleDp() { return valueRow ? SCALE_DP : SCALE_LOW_DP; }

    /** The words over the thumb ("1.25×"), moving with it; null for none. */
    public NotchSlider value(String words) { value = words; invalidate(); return this; }

    private boolean scaled() { return labels != null; }
    public NotchSlider spoken(Spoken s) { spoken = s; announceValue(); return this; }
    public int index() { return index; }
    public int count() { return count; }

    /** Moves the thumb without telling the listener (Auto's live resolution). */
    public void show(int i) {
        if (count == 0 || i < 0) return;
        index = Math.min(count - 1, i);
        invalidate();
        announceValue();
    }

    @Override public void setEnabled(boolean enabled) {
        super.setEnabled(enabled);
        setAlpha(enabled ? 1f : 0.38f);
        announceValue();
    }

    private void announceValue() { if (android.os.Build.VERSION.SDK_INT >= 30) setStateDescription(count == 0 ? "" : spoken.of(index)); }

    @Override protected void onMeasure(int w, int h) {
        setMeasuredDimension(getDefaultSize(getSuggestedMinimumWidth(), w), resolveSize(dp(scaled() ? scaleDp() : 48), h));
    }

    @Override protected void onDraw(Canvas c) {
        if (count == 0) return;
        int w = getWidth(), in = inset();
        // A scale: the value over the thumb (top 24 dp), the track at 36 dp, the labels under it.
        int cy = scaled() ? dp(valueRow ? 36 : 16) : getHeight() / 2;
        float half = dp(2);
        c.drawRoundRect(in, cy - half, w - in, cy + half, half, half, track);
        int tx = Rules.xOf(index, positions, count, w, in);
        c.drawRoundRect(in, cy - half, tx, cy + half, half, half, fill);
        for (int i = 0; i < count; i++) {
            int x = Rules.xOf(i, positions, count, w, in);
            if (!scaled()) { c.drawCircle(x, cy, dp(2.5f), notch); continue; }
            boolean labelled = labels.length == count && labels[i] != null;
            if (i == heavy) c.drawRoundRect(x - dp(1.25f), cy - dp(7), x + dp(1.25f), cy + dp(7), dp(1), dp(1), notch);
            else c.drawCircle(x, cy, dp(labelled ? 3f : 1.75f), notch);
            if (labelled) {
                words.setColor(i == index ? accent : muted);
                words.setFakeBoldText(i == heavy || i == index);
                // The end labels line up with the track's ends.
                float lx = Rules.labelX(x, words.measureText(labels[i]) / 2f, w, in);
                c.drawText(labels[i], lx, cy + dp(26), words);
            }
        }
        c.drawCircle(tx, cy, dp(dragging ? 11 : 9), thumb);
        if (scaled() && valueRow && value != null) {
            c.drawText(value, Rules.labelX(tx, valueWords.measureText(value) / 2f, w, in), cy - dp(16), valueWords);
        }
    }

    @Override public boolean onTouchEvent(MotionEvent e) {
        if (count == 0) return false;
        int at = Rules.indexAt(e.getX(), positions, count, getWidth(), inset());
        if (!isEnabled()) {
            if (e.getActionMasked() == MotionEvent.ACTION_UP && listener != null) listener.tappedWhileOff(at);
            return true;
        }
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                dragging = true;
                getParent().requestDisallowInterceptTouchEvent(true);
                move(at, false);
                return true;
            case MotionEvent.ACTION_MOVE:
                move(at, false);
                return true;
            case MotionEvent.ACTION_UP:
                dragging = false;
                move(at, true);
                return true;
            case MotionEvent.ACTION_CANCEL:
                dragging = false;
                invalidate();
                return true;
            default:
                return true;
        }
    }

    private void move(int to, boolean settle) {
        if (to != index) {
            index = to;
            performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
            announceValue();
            invalidate();
        } else if (settle) {
            invalidate();
        }
        if (settle && listener != null) listener.picked(index);
    }

    @Override public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (isEnabled() && (keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_DPAD_RIGHT)) {
            return adjust(keyCode == KeyEvent.KEYCODE_DPAD_RIGHT ? 1 : -1);
        }
        return super.onKeyDown(keyCode, event);
    }

    private boolean adjust(int direction) {
        int to = Rules.step(index, direction, count);
        if (to == index) return false;
        move(to, true);
        sendAccessibilityEvent(AccessibilityEvent.TYPE_VIEW_SELECTED);
        return true;
    }

    @Override public CharSequence getAccessibilityClassName() { return android.widget.SeekBar.class.getName(); }

    @Override public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info) {
        super.onInitializeAccessibilityNodeInfo(info);
        if (count == 0) return;
        info.setRangeInfo(AccessibilityNodeInfo.RangeInfo.obtain(AccessibilityNodeInfo.RangeInfo.RANGE_TYPE_INT, 0, count - 1, index));
        if (isEnabled() && index > 0) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_BACKWARD);
        if (isEnabled() && index < count - 1) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_FORWARD);
    }

    @Override public boolean performAccessibilityAction(int action, Bundle args) {
        if (action == AccessibilityNodeInfo.ACTION_SCROLL_FORWARD) return adjust(1);
        if (action == AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD) return adjust(-1);
        return super.performAccessibilityAction(action, args);
    }
}
