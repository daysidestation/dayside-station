package dev.daylightstation.daylight.shellkit;

import android.animation.ValueAnimator;
import android.content.Context;
import android.view.MotionEvent;
import android.view.VelocityTracker;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

/**
 * Pages side by side, one content width each, moved by a sideways drag that snaps one page at a time (home's
 * Continue grid, phone 393). Made to sit inside a vertical ScrollView: it claims a gesture only once it is
 * clearly sideways ({@link #claims}) and then stops the ScrollView from taking it; a vertical gesture is never
 * claimed, so the page scrolls. As tall as its tallest page. TalkBack: "Page 1 of 2" on each settle, scroll
 * forward and backward actions, and a card focused on another page brings that page in.
 */
public final class SnapPager extends ViewGroup {
    /** A settle on a page: {@code byUser} for a swipe or a TalkBack scroll, false for {@link #show}. */
    public interface OnSettled { void settled(int page, boolean byUser); }

    private int current;
    private float offset, downX, downY, lastX;
    private boolean dragging;
    private VelocityTracker velocity;
    private ValueAnimator settle;
    private OnSettled onSettled;
    private final int slop, flingMin;

    public SnapPager(Context c) {
        super(c);
        slop = ViewConfiguration.get(c).getScaledTouchSlop();
        flingMin = ViewConfiguration.get(c).getScaledMinimumFlingVelocity() * 4;
        setClipChildren(true);
    }

    public void setOnSettled(OnSettled l) { onSettled = l; }

    public int page() { return current; }

    public int pages() { return getChildCount(); }

    /** Straight to {@code page}, with no animation and no "by user" settle. */
    public void show(int page) {
        if (settle != null) settle.cancel();
        current = Math.max(0, Math.min(Math.max(0, getChildCount() - 1), page));
        offset = current;
        apply();
        say(false);
    }

    /**
     * Whether a drag of {@code dx}, {@code dy} px so far is the pager's: past the touch slop sideways, clearly more
     * sideways than down (1.5 times), and with a page that way. Anything else is the page's vertical scroll.
     */
    public static boolean claims(float dx, float dy, int slop, boolean pageThatWay) {
        return pageThatWay && Math.abs(dx) > slop && Math.abs(dx) > Math.abs(dy) * 1.5f;
    }

    @Override protected void onMeasure(int w, int h) {
        int width = MeasureSpec.getSize(w), tallest = 0;
        for (int i = 0; i < getChildCount(); i++) {
            View page = getChildAt(i);
            page.measure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED));
            tallest = Math.max(tallest, page.getMeasuredHeight());
        }
        setMeasuredDimension(width, tallest);
    }

    @Override protected void onLayout(boolean changed, int l, int t, int r, int b) {
        int width = r - l;
        for (int i = 0; i < getChildCount(); i++) getChildAt(i).layout(i * width, 0, (i + 1) * width, b - t);
        apply();
    }

    private void apply() { setScrollX(Math.round(offset * getWidth())); }

    private boolean pageThatWay(float dx) { return dx < 0 ? current < getChildCount() - 1 : current > 0; }

    @Override public boolean onInterceptTouchEvent(MotionEvent e) {
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                downX = lastX = e.getX();
                downY = e.getY();
                dragging = false;
                if (settle != null && settle.isRunning()) { settle.cancel(); dragging = true; track(e); return true; }
                return false;
            case MotionEvent.ACTION_MOVE:
                float dx = e.getX() - downX, dy = e.getY() - downY;
                if (!dragging && claims(dx, dy, slop, pageThatWay(dx))) {
                    dragging = true;
                    lastX = e.getX();
                    if (getParent() != null) getParent().requestDisallowInterceptTouchEvent(true);
                    track(e);
                    return true;
                }
                return false;
            default:
                return false;
        }
    }

    private void track(MotionEvent e) {
        if (velocity == null) velocity = VelocityTracker.obtain();
        velocity.clear();
        velocity.addMovement(e);
    }

    @android.annotation.SuppressLint("ClickableViewAccessibility")
    @Override public boolean onTouchEvent(MotionEvent e) {
        if (!dragging) {
            // A drag starting between cards: the pager takes the down so it sees the move, and claims it by the same rule.
            if (e.getActionMasked() == MotionEvent.ACTION_DOWN) { downX = lastX = e.getX(); downY = e.getY(); return true; }
            if (e.getActionMasked() != MotionEvent.ACTION_MOVE) return false;
            float dx = e.getX() - downX, dy = e.getY() - downY;
            if (!claims(dx, dy, slop, pageThatWay(dx))) return true;
            dragging = true;
            lastX = e.getX();
            if (getParent() != null) getParent().requestDisallowInterceptTouchEvent(true);
            track(e);
            return true;
        }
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
                dragging = false;
                settleOn(target(offset, vx, flingMin, getChildCount()), true);
                return true;
            }
            default:
                return true;
        }
    }

    /** Where a let-go settles: the nearest page, or the next one the fling's way. */
    static int target(float offset, float vx, int flingMin, int pages) {
        int to = Math.round(offset);
        if (Math.abs(vx) > flingMin) to = vx < 0 ? (int) Math.floor(offset) + 1 : (int) Math.ceil(offset) - 1;
        return Math.max(0, Math.min(Math.max(0, pages - 1), to));
    }

    private void settleOn(int target, boolean byUser) {
        if (settle != null) settle.cancel();
        boolean changed = target != current;
        current = target;
        if (getWidth() == 0) { offset = target; apply(); }
        else {
            settle = ValueAnimator.ofFloat(offset, target);
            settle.setDuration(Motion.MOVE_MS);
            settle.setInterpolator(Motion.standard());
            settle.addUpdateListener(a -> { offset = (float) a.getAnimatedValue(); apply(); });
            settle.start();
        }
        if (changed) say(byUser);
    }

    private void say(boolean byUser) {
        if (getChildCount() > 1) {
            String words = spoken(current, getChildCount());
            setContentDescription(words);
            if (byUser) announceForAccessibility(words);
        } else setContentDescription(null);
        if (onSettled != null) onSettled.settled(current, byUser);
    }

    /** "Page 1 of 2". */
    public static String spoken(int page, int pages) { return "Page " + (page + 1) + " of " + pages; }

    /** TalkBack moving to a card on another page brings that page in. */
    @Override public boolean onRequestSendAccessibilityEvent(View child, AccessibilityEvent event) {
        if (event.getEventType() == AccessibilityEvent.TYPE_VIEW_ACCESSIBILITY_FOCUSED) {
            int i = indexOfChild(child);
            if (i >= 0 && i != current) settleOn(i, true);
        }
        return super.onRequestSendAccessibilityEvent(child, event);
    }

    @Override public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info) {
        super.onInitializeAccessibilityNodeInfo(info);
        info.setScrollable(getChildCount() > 1);
        if (current < getChildCount() - 1) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_FORWARD);
        if (current > 0) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_BACKWARD);
    }

    @Override public boolean performAccessibilityAction(int action, android.os.Bundle args) {
        if (action == AccessibilityNodeInfo.ACTION_SCROLL_FORWARD && current < getChildCount() - 1) { settleOn(current + 1, true); return true; }
        if (action == AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD && current > 0) { settleOn(current - 1, true); return true; }
        return super.performAccessibilityAction(action, args);
    }
}
