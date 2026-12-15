package dev.daysidestation.dayside.cap.mediaservice.shell;

import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.drawable.Drawable;
import android.view.MotionEvent;
import android.view.VelocityTracker;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;

/**
 * A row that follows the finger sideways (RowSwipe's rules): the hint under it ("Open ›", "‹ Up to course"), a
 * commit past 30 % or on a fling, else a spring back. Until the drag is claimed the row's own touch runs untouched,
 * so a tap still arms and a hold still opens.
 */
final class RowDrag implements View.OnTouchListener {
    interface Done {
        void drill(RowSwipe.Drill d);
    }

    private final String downHint, upHint;
    private final int ink;
    private final float textPx;
    private final Done done;
    private float x0, y0;
    private boolean claimed;
    private VelocityTracker speed;
    private Hint hint;

    RowDrag(String downHint, String upHint, int ink, float textPx, Done done) {
        this.downHint = downHint;
        this.upHint = upHint;
        this.ink = ink;
        this.textPx = textPx;
        this.done = done;
    }

    @Override public boolean onTouch(View row, MotionEvent e) {
        if (speed == null) speed = VelocityTracker.obtain();
        speed.addMovement(e);
        ViewConfiguration vc = ViewConfiguration.get(row.getContext());
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                x0 = e.getRawX();
                y0 = e.getRawY();
                claimed = false;
                return false;
            case MotionEvent.ACTION_MOVE: {
                float dx = e.getRawX() - x0, dy = e.getRawY() - y0;
                if (!claimed && RowSwipe.claims(dx, dy, vc.getScaledTouchSlop())) {
                    claimed = true;
                    row.setPressed(false);
                    row.cancelLongPress();
                    if (row.getParent() != null) row.getParent().requestDisallowInterceptTouchEvent(true);
                }
                if (!claimed) return false;
                row.setTranslationX(dx);
                showHint(row, dx < 0 ? downHint : upHint, dx < 0);
                return true;
            }
            case MotionEvent.ACTION_UP:
            case MotionEvent.ACTION_CANCEL: {
                boolean was = claimed;
                claimed = false;
                float dx = e.getRawX() - x0;
                speed.computeCurrentVelocity(1000);
                float vx = speed.getXVelocity();
                speed.recycle();
                speed = null;
                if (!was) return false;
                RowSwipe.Drill d = e.getActionMasked() == MotionEvent.ACTION_UP
                        ? RowSwipe.decide(dx, row.getWidth(), vx, vc.getScaledMinimumFlingVelocity() * 4f) : RowSwipe.Drill.NONE;
                if (d == RowSwipe.Drill.NONE) {
                    row.animate().translationX(0).setDuration(180).withEndAction(() -> clearHint(row)).start();
                } else {
                    float to = d == RowSwipe.Drill.DOWN ? -row.getWidth() : row.getWidth();
                    row.animate().translationX(to).setDuration(120).withEndAction(() -> {
                        done.drill(d);
                        row.setTranslationX(0);
                        clearHint(row);
                    }).start();
                }
                return true;
            }
            default:
                return claimed;
        }
    }

    private void showHint(View row, String words, boolean atEnd) {
        if (!(row.getParent() instanceof ViewGroup)) return;
        ViewGroup parent = (ViewGroup) row.getParent();
        if (hint == null) {
            hint = new Hint(ink, textPx);
            parent.getOverlay().add(hint);
        }
        hint.setBounds(row.getLeft(), row.getTop(), row.getRight(), row.getBottom());
        hint.say(words, atEnd);
    }

    private void clearHint(View row) {
        if (hint != null && row.getParent() instanceof ViewGroup) ((ViewGroup) row.getParent()).getOverlay().remove(hint);
        hint = null;
    }

    /** The words under the row, at the edge the row uncovers. Drawn in the list's overlay. */
    private static final class Hint extends Drawable {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private String words = "";
        private boolean atEnd;

        Hint(int ink, float textPx) {
            paint.setColor(ink);
            paint.setTextSize(textPx);
        }

        void say(String w, boolean end) {
            words = w;
            atEnd = end;
            invalidateSelf();
        }

        @Override public void draw(Canvas c) {
            android.graphics.Rect b = getBounds();
            float pad = paint.getTextSize();
            float y = b.centerY() - (paint.descent() + paint.ascent()) / 2;
            float w = paint.measureText(words);
            c.drawText(words, atEnd ? b.right - pad - w : b.left + pad, y, paint);
        }

        @Override public void setAlpha(int a) { paint.setAlpha(a); }
        @Override public void setColorFilter(ColorFilter f) { paint.setColorFilter(f); }
        @Override public int getOpacity() { return PixelFormat.TRANSLUCENT; }
    }
}
