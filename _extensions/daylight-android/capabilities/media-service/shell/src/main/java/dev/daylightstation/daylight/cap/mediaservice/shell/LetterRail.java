package dev.daylightstation.daylight.cap.mediaservice.shell;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.os.Bundle;
import android.view.MotionEvent;
import android.view.View;
import android.view.accessibility.AccessibilityNodeInfo;

/**
 * A long level's A–Z index as a thin column of letters on the list's right edge (owner, 2026-12-15: "a vertical
 * drag slider on the right would probably be better than a hard-to-scroll horizontal bar on the top"). A press or
 * a drag along it lands on the letter under the finger ({@link Listener#onLetter}, {@code done} on lift); letters
 * with no rows to go to are muted. TalkBack offers "Jump to A" and the rest as actions. The letters' maths is
 * {@link LetterIndex}'s.
 */
final class LetterRail extends View {
    interface Listener {
        /** The finger is on {@code index} of LetterIndex.LETTERS ({@code done}: it lifted there). */
        void onLetter(int index, float y, boolean done);
    }

    private static final int ACTION_BASE = 0x0D1A0000;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final int ink, muted, pad;
    private boolean[] on = new boolean[LetterIndex.LETTERS.length()];
    private Listener listener;
    private int touched = -1;

    LetterRail(Context c, int ink, int muted) {
        super(c);
        this.ink = ink;
        this.muted = muted;
        float density = getResources().getDisplayMetrics().density;
        pad = Math.round(8 * density);
        paint.setTextAlign(Paint.Align.CENTER);
        paint.setTextSize(11 * getResources().getDisplayMetrics().scaledDensity);
        setContentDescription("A to Z index");
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_YES);
    }

    void listener(Listener l) { listener = l; }

    /** Which letters lead somewhere (the rest are drawn muted, and still land on the next that does). */
    void letters(boolean[] mask) {
        if (java.util.Arrays.equals(on, mask)) return;
        on = mask.clone();
        invalidate();
    }

    @Override protected void onDraw(Canvas canvas) {
        int n = LetterIndex.LETTERS.length();
        float span = (getHeight() - 2f * pad) / n;
        float x = getWidth() / 2f;
        for (int i = 0; i < n; i++) {
            boolean lit = on[i] || i == touched;
            paint.setColor(lit ? ink : muted);
            paint.setTypeface(i == touched ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
            float y = pad + span * i + span / 2f - (paint.descent() + paint.ascent()) / 2f;
            canvas.drawText(String.valueOf(LetterIndex.LETTERS.charAt(i)), x, y, paint);
        }
    }

    @Override public boolean onTouchEvent(MotionEvent e) {
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                if (getParent() != null) getParent().requestDisallowInterceptTouchEvent(true);
                // fall through
            case MotionEvent.ACTION_MOVE: {
                int i = LetterIndex.indexAt(e.getY(), getHeight(), pad);
                if (i != touched) {
                    touched = i;
                    invalidate();
                    if (e.getActionMasked() == MotionEvent.ACTION_MOVE) performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK);
                    if (listener != null) listener.onLetter(i, e.getY(), false);
                }
                return true;
            }
            case MotionEvent.ACTION_UP:
                if (touched >= 0 && listener != null) listener.onLetter(touched, e.getY(), true);
                touched = -1;
                invalidate();
                performClick();
                return true;
            case MotionEvent.ACTION_CANCEL:
                touched = -1;
                invalidate();
                if (listener != null) listener.onLetter(-1, e.getY(), true);
                return true;
            default:
                return true;
        }
    }

    @Override public boolean performClick() { return super.performClick(); }

    @Override public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info) {
        super.onInitializeAccessibilityNodeInfo(info);
        for (int i = 0; i < on.length; i++) {
            if (!on[i]) continue;
            info.addAction(new AccessibilityNodeInfo.AccessibilityAction(ACTION_BASE + i, "Jump to " + LetterIndex.LETTERS.charAt(i)));
        }
    }

    @Override public boolean performAccessibilityAction(int action, Bundle args) {
        int i = action - ACTION_BASE;
        if (i >= 0 && i < on.length && listener != null) {
            listener.onLetter(i, getHeight() / 2f, true);
            return true;
        }
        return super.performAccessibilityAction(action, args);
    }
}
